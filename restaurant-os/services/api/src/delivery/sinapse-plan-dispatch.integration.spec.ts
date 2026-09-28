import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma, UnitOfMeasure } from '@prisma/client';
import { Client } from 'pg';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { ArrivalDataService } from '../core-ai/arrival/arrival-data.service';
import {
  ArrivalService,
  SINAPSE_ARRIVAL_MODE_ENV,
} from '../core-ai/arrival/arrival.service';
import type { DecisionRecord } from '../core-ai/arrival/decision-log';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { buildCourierRunView } from './courier-run';
import { DeliveryService } from './delivery.service';
import { SinapsePlanDispatchService } from './sinapse-plan-dispatch.service';

jest.setTimeout(120_000);

/**
 * "DESPACHAR ESTA CORRIDA" CONTRA O POSTGRES DE VERDADE (Entregas V3 8.7).
 *
 * V3-AI08 — a corrida que sai e a APROVADA: entregador, paradas, ordem,
 * plano e geometria medida para exatamente essa ordem; o otimizador nao roda;
 * o portal ve a mesma ordem; o registro liga decisao e corrida. Nada de
 * estoque nem de dinheiro.
 *
 * V3-AI07 — a aplicacao e a atribuicao manual concorrem pelas mesmas
 * invariantes, com duas conexoes de verdade: quem commita primeiro vence, o
 * outro recebe a recusa nomeada, nunca meia composicao, e 50 rodadas de
 * aplicacao contra despacho manual das MESMAS paradas sem nenhum 40P01.
 *
 * PD1-PD5: um gesto; composicao que mudou e parada nao pronta recusam tudo;
 * a atribuicao manual vale (pino); a presenca e a regra de 5.1.
 */
describe('Sinapse: despachar a corrida aprovada (integracao, Entregas V3 8.7)', () => {
  let prisma: PrismaService;
  let prismaB: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Sinapse aplicada',
        slug: `sinapse-aplicada-${randomUUID()}`,
      },
    });
    // O tenant liberou o ASSIST (8.3); cada filial pede ASSIST.
    await harness.runInTenant(tenantId, () =>
      prisma.tenantFeatureFlagEvent.create({
        data: {
          tenantId,
          key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED',
          beforeEnabled: false,
          afterEnabled: true,
          revision: 1,
          actorId: 'dono-sinapse',
          reason: 'piloto da Sinapse',
        },
      }),
    );
  });

  afterEach(async () => {
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRunPlanRevision.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.aiDecisionLog.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      // O tenant fica: o livro de flags (8.3) e so de acrescimo, e o banco e
      // descartavel.
    });
  });

  afterAll(async () => {
    await Promise.all([prisma.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  // =======================================================================
  // V3-AI08 — a corrida que sai e a aprovada
  // =======================================================================

  ti(
    'AI08: a corrida aplicada e a aprovada — entregador, ordem, plano e geometria; sem otimizador, sem estoque, e o portal ve a mesma ordem',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, { lat: -23.552, lng: -46.632 });
      const b = await seedStop(prisma, f, { lat: -23.545, lng: -46.625 });
      const c = await seedStop(prisma, f, { lat: -23.558, lng: -46.64 });
      const decision = await decide(prisma, f);
      expect(decision.suggestion).toMatchObject({
        kind: 'DEPART_NOW',
        courierId: f.courierId,
        applicable: true,
      });
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      expect([...approved].sort()).toEqual([a.id, b.id, c.id].sort());

      const estoqueAntes = await stockPicture(prisma, f);
      const { delivery, service, routing } = services(prisma);
      const otimizador = jest.spyOn(delivery, 'optimizeCourierRoute');

      const result = await service.dispatch(
        operador(f),
        decision.decisionId,
        {
          planId: decision.plan.id,
          courierId: f.courierId,
          stopIds: approved,
          changeFundCents: 2_000,
        },
        `aplicar-${randomUUID()}`,
      );

      // A CORRIDA: de onde veio, a ordem aprovada e o digest da resposta.
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: result.runId, tenantId, branchId: f.branchId },
      });
      expect(run).toMatchObject({
        courierId: f.courierId,
        planSource: 'SINAPSE',
        planDecisionId: decision.decisionId,
        planId: decision.plan.id,
        planStopIds: approved,
        planDigest: result.planDigest,
        changeFundCents: 2_000,
      });
      expect(result.stops.map((stop) => stop.id)).toEqual(approved);

      // AS PARADAS: todas nesta corrida, `routeSeq` 1..n na ordem aprovada,
      // e cada perna sai da anterior (a loja na primeira) e chega na parada.
      const rows = await prisma.deliveryOrder.findMany({
        where: { tenantId, branchId: f.branchId, id: { in: approved } },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      approved.forEach((id, index) => {
        const row = byId.get(id)!;
        expect(row).toMatchObject({
          status: 'DISPATCHED',
          courierId: f.courierId,
          runId: result.runId,
          routeSeq: index + 1,
          legFromKind: index === 0 ? 'STORE' : 'STOP',
          legFromDeliveryId: index === 0 ? null : approved[index - 1],
        });
        const from =
          index === 0
            ? [f.origin.lng, f.origin.lat]
            : [
                byId.get(approved[index - 1])!.longitude,
                byId.get(approved[index - 1])!.latitude,
              ];
        expect(row.routeGeometry).toEqual([
          from,
          [row.longitude, row.latitude],
        ]);
      });
      const last = byId.get(approved[approved.length - 1])!;
      expect(last.returnGeometry).toEqual([
        [last.longitude, last.latitude],
        [f.origin.lng, f.origin.lat],
      ]);
      // Uma perna por trecho aprovado, e a volta: nada de reordenar.
      expect(routing.routes).toHaveBeenCalledTimes(approved.length + 1 + 2);

      // O PLANO PUBLICADO (revisao 1) e a mesma sequencia.
      const revisao = await prisma.deliveryRunPlanRevision.findFirstOrThrow({
        where: { tenantId, branchId: f.branchId, runId: result.runId },
      });
      expect(
        (revisao.sequence as Array<{ deliveryId: string }>).map(
          (item) => item.deliveryId,
        ),
      ).toEqual(approved);

      // O OTIMIZADOR NAO RODOU: a ordem e a aprovada, e nao a dele.
      expect(otimizador).not.toHaveBeenCalled();

      // O PORTAL do entregador le a mesma ordem.
      const view = buildCourierRunView({
        courierName: 'Joao',
        origin: { latitude: f.origin.lat, longitude: f.origin.lng },
        deliveries: rows.map((row) => ({ ...row })),
      });
      expect(view.stops.map((stop) => stop.deliveryId)).toEqual(approved);

      // O REGISTRO: o gesto e a corrida que ele virou.
      const record = await decisionRecord(prisma, f, decision.decisionId);
      expect(record.operatorAction).toBe('ACCEPTED');
      expect(record).toMatchObject({
        application: {
          runId: result.runId,
          planDigest: result.planDigest,
          appliedBy: 'operador-integration',
        },
      });

      // O entregador saiu; o estoque nao se mexeu (so a conclusao fisica
      // baixa, e ela e do "Entreguei").
      const courier = await prisma.courier.findFirstOrThrow({
        where: { id: f.courierId, tenantId, branchId: f.branchId },
      });
      expect(courier.status).toBe('ON_ROUTE');
      expect(await stockPicture(prisma, f)).toEqual(estoqueAntes);
    },
  );

  ti(
    'AI08/PD3: parada que deixou de estar pronta depois da decisao — 409 tudo ou nada, nenhuma corrida',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {});
      const b = await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      // O pedido de B voltou para o preparo (a cozinha reabriu a comanda).
      await prisma.order.updateMany({
        where: { id: b.orderId, tenantId, branchId: f.branchId },
        data: { status: 'IN_PREPARATION' },
      });
      const antes = await picture(prisma, f);
      const { service } = services(prisma);

      const recusa = await refused(
        service.dispatch(
          operador(f),
          decision.decisionId,
          {
            planId: decision.plan.id,
            courierId: f.courierId,
            stopIds: approved,
          },
          `aplicar-${randomUUID()}`,
        ),
      );
      expect(recusa.status).toBe(409);
      expect(recusa.body).toMatchObject({
        code: 'SINAPSE_APPLY_CONFLICT',
        conflicts: [{ code: 'ORDER_NOT_READY', stopId: b.id }],
      });
      expect(await picture(prisma, f)).toEqual(antes);
      expect(a.id).toBeDefined();
    },
  );

  ti(
    'AI08: ACCEPTED pela rota antiga nao despacha nada — e o pedido diferente do aprovado e recusado',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);

      // O ACCEPTED legado so registra (compatibilidade, V3-MIG01).
      await arrival(prisma).recordAction(
        tenantId,
        f.branchId,
        decision.decisionId,
        'ACCEPTED',
        undefined,
        'operador-integration',
      );
      expect(
        await prisma.deliveryRun.count({
          where: { tenantId, branchId: f.branchId },
        }),
      ).toBe(0);
      const pendentes = await prisma.deliveryOrder.count({
        where: { tenantId, branchId: f.branchId, status: 'PENDING' },
      });
      expect(pendentes).toBe(2);

      // A ordem invertida nao e o plano aprovado.
      const { service } = services(prisma);
      const recusa = await refused(
        service.dispatch(
          operador(f),
          decision.decisionId,
          {
            planId: decision.plan.id,
            courierId: f.courierId,
            stopIds: [...approved].reverse(),
          },
          `aplicar-${randomUUID()}`,
        ),
      );
      expect(recusa).toMatchObject({
        status: 409,
        body: { code: 'SINAPSE_PLAN_MISMATCH', fields: ['stopIds'] },
      });
    },
  );

  ti(
    'AI08: repetir a mesma chave devolve a mesma resposta e UMA corrida, mesmo com o plano ja vencido',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      const { service, routing } = services(prisma);
      const key = `aplicar-${randomUUID()}`;
      const body = {
        planId: decision.plan.id,
        courierId: f.courierId,
        stopIds: approved,
      };
      const first = await service.dispatch(
        operador(f),
        decision.decisionId,
        body,
        key,
      );
      const medidas = routing.routes.mock.calls.length;
      // O plano vence depois do comando: a repeticao nao pode recusar pelo que
      // o proprio comando fez, nem medir pernas de novo.
      await prisma.aiDecisionLog.updateMany({
        where: { id: decision.decisionId, tenantId, branchId: f.branchId },
        data: { createdAt: new Date(Date.now() - 60 * 60_000) },
      });
      const again = await service.dispatch(
        operador(f),
        decision.decisionId,
        body,
        key,
      );
      expect(again).toEqual(first);
      expect(routing.routes.mock.calls.length).toBe(medidas);
      expect(
        await prisma.deliveryRun.count({
          where: { tenantId, branchId: f.branchId },
        }),
      ).toBe(1);

      // Outra chave para a mesma decisao: uma decisao, uma corrida.
      const outra = await refused(
        service.dispatch(
          operador(f),
          decision.decisionId,
          body,
          `outra-${randomUUID()}`,
        ),
      );
      expect(outra.status).toBe(409);
    },
  );

  // =======================================================================
  // PD5 / PD2 / PD4 / modo
  // =======================================================================

  ti(
    'PD5: a atribuicao manual vale — a parada atribuida a Y nunca vai para a corrida de X',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      // Y esta na rua sem hora de volta: fica fora do plano. Sem o pino, o
      // planejador punha a parada dele na corrida de X.
      const y = await addCourier(prisma, f, 'ON_ROUTE');
      const deY = await seedStop(prisma, f, { courierId: y });
      const livre = await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const deX = decision.plan.runs.find(
        (run) => run.courierId === f.courierId,
      );
      expect(deX?.stops.map((stop) => stop.id)).toEqual([livre.id]);
      expect(
        decision.plan.runs.flatMap((run) =>
          run.courierId === y ? [] : run.stops.map((stop) => stop.id),
        ),
      ).not.toContain(deY.id);
      expect(decision.plan.unassigned.map((stop) => stop.id)).toContain(deY.id);
    },
  );

  ti(
    'PD2: o entregador ganhou parada atribuida depois da decisao — 409 COMPOSITION_CHANGED, nada escrito',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      // Uma terceira entrega, atribuida a mao ao MESMO entregador.
      const extra = await seedStop(prisma, f, { lat: -23.56 });
      const { delivery, service } = services(prisma);
      await delivery.assign(
        tenantId,
        f.branchId,
        extra.id,
        f.courierId,
        'gerente',
      );
      const antes = await picture(prisma, f);

      const recusa = await refused(
        service.dispatch(
          operador(f),
          decision.decisionId,
          {
            planId: decision.plan.id,
            courierId: f.courierId,
            stopIds: approved,
          },
          `aplicar-${randomUUID()}`,
        ),
      );
      expect(recusa.status).toBe(409);
      expect(recusa.body).toMatchObject({ code: 'SINAPSE_APPLY_CONFLICT' });
      expect(
        (
          recusa.body.conflicts as Array<{ code: string; current?: unknown }>
        ).find((item) => item.code === 'COMPOSITION_CHANGED'),
      ).toMatchObject({ current: { extraStopIds: [extra.id] } });
      expect(await picture(prisma, f)).toEqual(antes);
    },
  );

  ti(
    'PD4 (a trava de 5.1): entregador que saiu depois da decisao nao esta presente — 409 COURIER_NOT_PRESENT',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      await seedStop(prisma, f, {});
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      // Outra saida dele, na rua (uma parada DISPATCHED numa corrida aberta).
      const runId = randomUUID();
      await prisma.deliveryRun.create({
        data: {
          id: runId,
          tenantId,
          branchId: f.branchId,
          courierId: f.courierId,
          dispatchedAt: new Date(),
        },
      });
      await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'DISPATCHED',
        runId,
        lat: -23.57,
      });
      const { service } = services(prisma);
      const recusa = await refused(
        service.dispatch(
          operador(f),
          decision.decisionId,
          {
            planId: decision.plan.id,
            courierId: f.courierId,
            stopIds: approved,
          },
          `aplicar-${randomUUID()}`,
        ),
      );
      const corpo = recusa.body as {
        code?: string;
        conflicts?: Array<{ code: string; current?: object }>;
      };
      expect(corpo.code).toBe('SINAPSE_APPLY_CONFLICT');
      const presenca = corpo.conflicts?.find(
        (item) => item.code === 'COURIER_NOT_PRESENT',
      );
      expect(presenca?.current).toMatchObject({ runId, phase: 'ON_ROUTE' });
      expect(
        await prisma.deliveryRun.count({
          where: { tenantId, branchId: f.branchId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'modo: filial que voltou para OBSERVE nao aplica nada — 409 SINAPSE_MODE_NOT_ASSIST',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      await seedStop(prisma, f, {});
      const decision = await decide(prisma, f);
      await prisma.sinapseArrivalBranchConfig.updateMany({
        where: { tenantId, branchId: f.branchId },
        data: { mode: 'OBSERVE' },
      });
      const { service } = services(prisma);
      const recusa = await refused(
        service.dispatch(
          operador(f),
          decision.decisionId,
          {
            planId: decision.plan.id,
            courierId: f.courierId,
            stopIds: decision.plan.runs[0].stops.map((stop) => stop.id),
          },
          `aplicar-${randomUUID()}`,
        ),
      );
      expect(recusa).toMatchObject({
        status: 409,
        body: { code: 'SINAPSE_MODE_NOT_ASSIST', mode: 'OBSERVE' },
      });
    },
  );

  // =======================================================================
  // V3-AI07 — aplicacao x atribuicao manual, com duas conexoes
  // =======================================================================

  ti(
    'AI07 (a): a atribuicao manual de A commita primeiro — a aplicacao recusa e nada muda',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {});
      const b = await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      const y = await addCourier(prisma, f, 'AVAILABLE');
      await services(prismaB).delivery.assign(
        tenantId,
        f.branchId,
        a.id,
        y,
        'gerente',
      );
      const antes = await picture(prisma, f);

      const recusa = await refused(
        services(prisma).service.dispatch(
          operador(f),
          decision.decisionId,
          {
            planId: decision.plan.id,
            courierId: f.courierId,
            stopIds: approved,
          },
          `aplicar-${randomUUID()}`,
        ),
      );
      expect(recusa.status).toBe(409);
      expect(recusa.body.conflicts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'STOP_TAKEN', stopId: a.id }),
        ]),
      );
      const depois = await picture(prisma, f);
      expect(depois).toEqual(antes);
      expect(depois.stops.get(a.id)).toMatchObject({
        status: 'ASSIGNED',
        courierId: y,
      });
      expect(depois.stops.get(b.id)).toMatchObject({
        status: 'PENDING',
        courierId: null,
      });
      expect(depois.courierStatus.get(f.courierId)).toBe('AVAILABLE');
      expect(
        (await decisionRecord(prisma, f, decision.decisionId)).operatorAction,
      ).toBeNull();
    },
  );

  ti(
    'AI07 (b): a aplicacao commita primeiro — a atribuicao manual recebe a recusa de sempre',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      const a = await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      const y = await addCourier(prisma, f, 'AVAILABLE');
      await services(prisma).service.dispatch(
        operador(f),
        decision.decisionId,
        {
          planId: decision.plan.id,
          courierId: f.courierId,
          stopIds: approved,
        },
        `aplicar-${randomUUID()}`,
      );

      const recusa = await refused(
        services(prismaB).delivery.assign(
          tenantId,
          f.branchId,
          a.id,
          y,
          'gerente',
        ),
      );
      expect(recusa.status).toBe(400);
      const row = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: a.id, tenantId, branchId: f.branchId },
      });
      expect(row).toMatchObject({
        status: 'DISPATCHED',
        courierId: f.courierId,
      });
    },
  );

  ti(
    'AI07 (c): duas aplicacoes simultaneas da mesma decisao — exatamente uma sai',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const body = {
        planId: decision.plan.id,
        courierId: f.courierId,
        stopIds: decision.plan.runs[0].stops.map((stop) => stop.id),
      };
      const results = await Promise.allSettled([
        services(prisma).service.dispatch(
          operador(f),
          decision.decisionId,
          body,
          `um-${randomUUID()}`,
        ),
        services(prismaB).service.dispatch(
          operador(f),
          decision.decisionId,
          body,
          `dois-${randomUUID()}`,
        ),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(failed[0].reason).toBeInstanceOf(HttpException);
      expect((failed[0].reason as HttpException).getStatus()).toBe(409);
      expect(
        await prisma.deliveryRun.count({
          where: { tenantId, branchId: f.branchId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'AI07 (d): atribuicao manual de C ao MESMO entregador durante a aplicacao espera a trava dele — C fica na fila, fora da corrida',
    async () => {
      const f = await seedBranch(prisma, tenantId);
      await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const decision = await decide(prisma, f);
      const approved = decision.plan.runs[0].stops.map((stop) => stop.id);
      const c = await seedStop(prisma, f, { lat: -23.56 });

      // A aplicacao para DEPOIS de travar paradas e entregador: a primeira
      // leitura dos pedidos ao parceiro so acontece la dentro.
      const gate = createGate();
      const gated = gateFirstCall(
        prisma,
        'channelDriverRequest',
        ['findMany'],
        gate.waitIfArmed,
      );
      const aplicacao = swallow(
        services(gated).service.dispatch(
          operador(f),
          decision.decisionId,
          {
            planId: decision.plan.id,
            courierId: f.courierId,
            stopIds: approved,
          },
          `aplicar-${randomUUID()}`,
        ),
      );
      await gate.hit;
      // A atribuicao trava C e pede o entregador FOR SHARE: fica esperando.
      const atribuicao = swallow(
        services(prismaB).delivery.assign(
          tenantId,
          f.branchId,
          c.id,
          f.courierId,
          'gerente',
        ),
      );
      await waitForCourierLockWait();
      gate.release();

      const [aplicada, atribuida] = await Promise.all([aplicacao, atribuicao]);
      expect(aplicada).not.toBeInstanceOf(Error);
      expect(atribuida).not.toBeInstanceOf(Error);
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { tenantId, branchId: f.branchId },
      });
      const naCorrida = await prisma.deliveryOrder.findMany({
        where: { tenantId, branchId: f.branchId, runId: run.id },
        select: { id: true },
      });
      expect(naCorrida.map((row) => row.id).sort()).toEqual(
        [...approved].sort(),
      );
      const cRow = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: c.id, tenantId, branchId: f.branchId },
      });
      expect(cRow).toMatchObject({
        status: 'ASSIGNED',
        courierId: f.courierId,
        runId: null,
      });
    },
  );

  ti(
    'AI07 (e): 50 rodadas de aplicacao contra despacho manual das MESMAS paradas — uma corrida por rodada, nenhum 40P01',
    async () => {
      const deadlocks: string[] = [];
      for (let round = 0; round < 50; round += 1) {
        const f = await seedBranch(prisma, tenantId);
        // As duas paradas ja atribuidas a X (os pinos): o despacho manual e a
        // aplicacao disputam exatamente as mesmas linhas.
        const a = await seedStop(prisma, f, { courierId: f.courierId });
        await seedStop(prisma, f, { courierId: f.courierId, lat: -23.545 });
        const decision = await decide(prisma, f);
        expect(decision.suggestion?.applicable).toBe(true);
        const results = await Promise.all([
          swallow(
            services(prisma).service.dispatch(
              operador(f),
              decision.decisionId,
              {
                planId: decision.plan.id,
                courierId: f.courierId,
                stopIds: decision.plan.runs[0].stops.map((stop) => stop.id),
              },
              `aplicar-${randomUUID()}`,
            ),
          ),
          swallow(
            services(prismaB).delivery.dispatch(tenantId, f.branchId, a.id),
          ),
        ]);
        for (const outcome of results) {
          if (
            outcome instanceof Error &&
            /40P01|deadlock/i.test(
              String(outcome.message) +
                JSON.stringify((outcome as { meta?: unknown }).meta ?? {}),
            )
          ) {
            deadlocks.push(`${round}: ${outcome.message}`);
          }
        }
        expect(results.filter((r) => !(r instanceof Error))).toHaveLength(1);
        expect(
          await prisma.deliveryRun.count({
            where: { tenantId, branchId: f.branchId },
          }),
        ).toBe(1);
      }
      expect(deadlocks).toEqual([]);
    },
  );

  // -----------------------------------------------------------------------
  // Apoio
  // -----------------------------------------------------------------------

  function arrival(client: PrismaService) {
    return new ArrivalService(
      client,
      new ArrivalDataService(client),
      assistConfig(),
    );
  }

  async function decide(client: PrismaService, f: Branch) {
    const result = await arrival(client).departures(
      tenantId,
      f.branchId,
      new Date(),
    );
    if (!result.plan || !result.decisionId) {
      throw new Error(`sem plano: ${JSON.stringify(result.missing)}`);
    }
    return {
      decisionId: result.decisionId,
      plan: result.plan,
      suggestion: result.suggestion,
    };
  }

  function services(client: PrismaService) {
    const routing = keyedRouting();
    const delivery = new DeliveryService(
      client,
      routing as never,
      {} as never,
      {} as never,
      {} as never,
      buildAudit() as unknown as AuditLogService,
      realtimeStub,
      {} as never,
      new IdempotencyService(client),
    );
    const service = new SinapsePlanDispatchService(
      client,
      delivery,
      buildAudit() as unknown as AuditLogService,
      assistConfig(),
      new IdempotencyService(client),
    );
    return { delivery, service, routing };
  }
});

// ---------------------------------------------------------------------------
// Semeadura
// ---------------------------------------------------------------------------

type Branch = {
  tenantId: string;
  branchId: string;
  courierId: string;
  stationId: string;
  ingredientId: string;
  origin: { lat: number; lng: number };
};

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
): Promise<Branch> {
  const branchId = randomUUID();
  const origin = { lat: -23.55, lng: -46.63 };
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina da Sinapse aplicada',
      slug: `sinapse-aplicada-${randomUUID()}`,
      latitude: origin.lat,
      longitude: origin.lng,
    },
  });
  await prisma.sinapseArrivalBranchConfig.create({
    data: { tenantId, branchId, mode: 'ASSIST' },
  });
  const station = await prisma.kitchenStation.create({
    data: { tenantId, branchId, name: 'Forno' },
    select: { id: true },
  });
  // Um insumo com receita: se a saida baixasse estoque, apareceria aqui.
  const ingredient = await prisma.ingredient.create({
    data: {
      tenantId,
      branchId,
      name: 'Massa',
      unit: UnitOfMeasure.UNIT,
      currentStock: new Prisma.Decimal(50),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 100,
    },
    select: { id: true },
  });
  const f: Branch = {
    tenantId,
    branchId,
    courierId: '',
    stationId: station.id,
    ingredientId: ingredient.id,
    origin,
  };
  f.courierId = await addCourier(prisma, f, 'AVAILABLE');
  return f;
}

async function addCourier(
  prisma: PrismaService,
  f: Pick<Branch, 'tenantId' | 'branchId'>,
  status: 'AVAILABLE' | 'ON_ROUTE',
): Promise<string> {
  const courier = await prisma.courier.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      name: 'Joao da moto',
      status,
      isActive: true,
    },
    select: { id: true },
  });
  return courier.id;
}

/**
 * Pedido PRONTO (comanda READY com hora, pedido READY: prontidao OBSERVADA),
 * do link publico, com um item de receita e baixa na entrega.
 */
async function seedStop(
  prisma: PrismaService,
  f: Branch,
  options: {
    lat?: number;
    lng?: number;
    courierId?: string;
    status?: 'PENDING' | 'ASSIGNED' | 'DISPATCHED';
    runId?: string;
  },
): Promise<{ id: string; orderId: string }> {
  const product = await prisma.product.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      kitchenStationId: f.stationId,
      name: 'Pizza',
      priceCents: 5_000,
      preparationTimeMinutes: 10,
    },
    select: { id: true },
  });
  const recipe = await prisma.recipe.create({
    data: { tenantId: f.tenantId, branchId: f.branchId, productId: product.id },
    select: { id: true },
  });
  await prisma.recipeItem.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      recipeId: recipe.id,
      ingredientId: f.ingredientId,
      quantity: new Prisma.Decimal(1),
    },
  });
  const now = Date.now();
  const order = await prisma.order.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      channel: 'DELIVERY',
      origin: 'PUBLIC_LINK',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: 5_000,
      totalCents: 5_000,
    },
    select: { id: true },
  });
  await prisma.orderItem.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      orderId: order.id,
      productId: product.id,
      kitchenStationId: f.stationId,
      quantity: 1,
      unitPriceCents: 5_000,
      status: 'READY',
      stockTimingSnapshot: 'ON_ITEM_DELIVERED',
    },
  });
  await prisma.kitchenTicket.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      orderId: order.id,
      kitchenStationId: f.stationId,
      createdAt: new Date(now - 20 * 60_000),
      status: 'READY',
      startedAt: new Date(now - 15 * 60_000),
      readyAt: new Date(now - 3 * 60_000),
    },
  });
  const status = options.status ?? (options.courierId ? 'ASSIGNED' : 'PENDING');
  const delivery = await prisma.deliveryOrder.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      orderId: order.id,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente da parada',
      addressLine: 'Rua das Paradas, 10',
      latitude: options.lat ?? -23.552,
      longitude: options.lng ?? -46.632,
      items: [{ name: 'Pizza', qty: 1 }],
      totalCents: 5_000,
      status,
      courierId: options.courierId ?? null,
      promisedDeadlineAt: new Date(now + 40 * 60_000),
      ...(status === 'DISPATCHED'
        ? { dispatchedAt: new Date(), runId: options.runId ?? null }
        : {}),
    },
    select: { id: true },
  });
  return { id: delivery.id, orderId: order.id };
}

/** O que uma aplicacao recusada nao pode ter mudado. */
async function picture(prisma: PrismaService, f: Branch) {
  const scope = { tenantId: f.tenantId, branchId: f.branchId };
  const [stops, runs, couriers, revisions] = await Promise.all([
    prisma.deliveryOrder.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.deliveryRun.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.courier.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.deliveryRunPlanRevision.count({ where: scope }),
  ]);
  return {
    stops: new Map(stops.map((stop) => [stop.id, stop])),
    runs,
    revisions,
    courierStatus: new Map(couriers.map((c) => [c.id, c.status])),
  };
}

/** O estoque da filial: movimentos, saldo e os itens ainda sem baixa. */
async function stockPicture(prisma: PrismaService, f: Branch) {
  const scope = { tenantId: f.tenantId, branchId: f.branchId };
  const [movements, ingredient, items] = await Promise.all([
    prisma.stockMovement.count({ where: scope }),
    prisma.ingredient.findFirstOrThrow({
      where: { id: f.ingredientId, ...scope },
      select: { currentStock: true },
    }),
    prisma.orderItem.findMany({
      where: scope,
      select: { id: true, status: true, stockConsumedAt: true },
      orderBy: { id: 'asc' },
    }),
  ]);
  return {
    movements,
    currentStock: ingredient.currentStock.toString(),
    items,
  };
}

async function decisionRecord(
  prisma: PrismaService,
  f: Branch,
  decisionId: string,
) {
  const row = await prisma.aiDecisionLog.findFirstOrThrow({
    where: { id: decisionId, tenantId: f.tenantId, branchId: f.branchId },
  });
  return row.decisionData as unknown as DecisionRecord & {
    application?: Record<string, unknown>;
  };
}

/**
 * Espera a conexao B estar parada na trava do entregador. Um cliente `pg`
 * proprio, fora do Prisma do teste (a pergunta e sobre o servidor, nao sobre
 * dado de tenant): a sessao esperando trava cuja consulta e a trava
 * compartilhada do entregador.
 */
async function waitForCourierLockWait() {
  const url = new URL(process.env.DATABASE_URL as string);
  url.searchParams.delete('schema');
  const observer = new Client({ connectionString: url.toString() });
  await observer.connect();
  try {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const rows = await observer.query<{ waiting: string }>(`
        SELECT count(*)::text AS waiting
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query LIKE '%FROM "Courier"%FOR SHARE%'
      `);
      if (Number(rows.rows[0]?.waiting ?? 0) >= 1) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('a atribuicao nao chegou a esperar o entregador');
  } finally {
    await observer.end();
  }
}

function operador(f: Branch): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: f.tenantId,
    branchId: f.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

async function refused(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return {
        status: error.getStatus(),
        body: error.getResponse() as Record<string, unknown>,
      };
    }
    throw error;
  }
  throw new Error('esperava recusa');
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

// ---------------------------------------------------------------------------
// Servicos de apoio
// ---------------------------------------------------------------------------

/**
 * O roteirizador de mentira, por trecho: a geometria de cada resposta e o
 * segmento de -> para, entao o teste confere que cada perna saiu da parada
 * anterior (ou da loja) e chegou na propria.
 */
function keyedRouting() {
  return {
    routes: jest.fn(
      (from: { lat: number; lng: number }, to: { lat: number; lng: number }) =>
        Promise.resolve([
          {
            geometry: [
              [from.lng, from.lat],
              [to.lng, to.lat],
            ],
            durationSec: 300,
            distanceMeters: 1_200,
            source: 'mapbox',
            liveTraffic: false,
            index: 0,
            label: 'Mais rapida',
            congestion: 'LOW',
            trafficDelaySec: null,
          },
        ]),
    ),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
}

function buildAudit() {
  return {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
}

const realtimeStub = {
  emitToBranch: jest.fn(),
  emitToSession: jest.fn(),
} as unknown as RealtimeService;

function assistConfig(): ConfigService {
  return {
    get: jest.fn((key: string) =>
      key === SINAPSE_ARRIVAL_MODE_ENV ? 'ASSIST' : undefined,
    ),
  } as unknown as ConfigService;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}

// ---------------------------------------------------------------------------
// Portao de um lado so (o molde de `delivery-run-identity.integration`).
// ---------------------------------------------------------------------------

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((resolve) => (resolveHit = resolve));
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
  return {
    hit,
    async waitIfArmed() {
      if (!armed) return;
      armed = false;
      resolveHit();
      await released;
    },
    release: () => resolveRelease(),
  };
}

type AnyFunction = (...args: unknown[]) => unknown;

function gateFirstCall<T extends object>(
  client: T,
  model: string,
  methods: readonly string[],
  onFirstCall: () => Promise<void>,
): T {
  let armed = true;
  const fire = async () => {
    if (!armed) return;
    armed = false;
    await onFirstCall();
  };
  const wrapDelegate = (delegate: object) =>
    new Proxy(delegate, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (
          typeof property !== 'string' ||
          !methods.includes(property) ||
          typeof value !== 'function'
        ) {
          return value;
        }
        return async (...args: unknown[]) => {
          await fire();
          return (value as AnyFunction).apply(target, args);
        };
      },
    });
  const wrapClient = <C extends object>(inner: C): C =>
    new Proxy(inner, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (property === model && value && typeof value === 'object') {
          return wrapDelegate(value);
        }
        if (property === '$transaction' && typeof value === 'function') {
          return (handler: unknown, options?: unknown) =>
            typeof handler === 'function'
              ? (value as AnyFunction).call(
                  target,
                  (tx: object) => (handler as AnyFunction)(wrapClient(tx)),
                  options,
                )
              : (value as AnyFunction).call(target, handler, options);
        }
        return value;
      },
    });
  return wrapClient(client);
}
