import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { lockDeliveryForUpdate } from '../database/transaction-locks';
import { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { RefundIntentService } from '../payments/refund-intent.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CourierLinkPublicController } from './courier-link-public.controller';
import {
  CourierLinkGuard,
  type CourierRunContext,
  type CourierRunRequest,
} from './courier-link.guard';
import { CourierLinkService } from './courier-link.service';
import { courierIncidentIdempotencyKey } from './delivery-incident';
import { DeliveryIncidentService } from './delivery-incident.service';
import type { DeliveryRunDto } from './delivery-run-collect';
import { DeliveryRunReplanService } from './delivery-run-replan.service';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import type { ReturnLegOutcome } from './run-return-leg';

jest.setTimeout(120_000);

let guardContext: TenantContextService;

/**
 * O REPLANEJAMENTO DA CORRIDA CONTRA O POSTGRES DE VERDADE (Entregas V3 5.5),
 * com os horarios do roteiro: saida 20:00, loja->A 10 min, A->B 6 min, B->C
 * 5 min, volta de C 9 min.
 *
 * Tudo pelo caminho real: o despacho do servico, o "Entreguei" pelo controller
 * publico com o contexto que o guard resolve de um link emitido, o
 * cancelamento, a previa e a aplicacao pelo controller da Central, os dois
 * comandos pelo kernel transacional de idempotencia. O relogio e falso so no
 * `Date`.
 *
 *   - V3-RUN06: cancelar B em loja->A->B->C. A referencia recusa B->C; a
 *     previa e a aplicacao dao a revisao 2 com a perna de C saindo de A (ou do
 *     GPS fresco); B continua na corrida; a revisao 1 guarda B->C; dinheiro e
 *     promessa intactos.
 *   - V3-RUN07: a ultima cancelada (volta de B, incerta desde o cancelamento)
 *     e tudo cancelado na rua (a corrida fica voltando, nenhuma volta
 *     inventada, a presenca fecha o laco).
 *   - V3-RUN08: a previa e a aplicacao sob mudanca concorrente: 409 legivel,
 *     banco identico, nova previa aplica; mesma chave repete; duas aplicacoes
 *     dao uma revisao; "Entreguei" concorrente sem deadlock; rollback forcado
 *     sem aviso.
 *   - V3-INC02 (4.6): a loja corrige o destino da parada pela ocorrencia; o
 *     portal le o endereco novo, a Central acusa "Rota a revisar"
 *     (ADDRESS_CHANGED) e o replanejamento ADDRESS_CORRECTED redesenha as
 *     pernas; a revisao 1 e o fio guardam o destino antigo; dinheiro, distancia
 *     paga e taxa intactos.
 */
describe('replanejamento da corrida (integracao, Entregas V3 5.5)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  guardContext = harness.tenantContext;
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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Replanejamento da corrida',
        slug: `run-replan-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    jest.useRealTimers();
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      // Cancelar na rua abre a custodia da mercadoria (Entregas V3 4.5), e a
      // ocorrencia aponta para a entrega com chave RESTRICT: o fio e a
      // ocorrencia saem antes dela (juncao do inc. 5 com o 4.5).
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
      // V2-C05 (incremento 9): o estorno aponta para a cobranca (RESTRICT) e a
      // parada para o pedido; a conta e o pedido saem depois da parada.
      await prisma.refundIntent.deleteMany({ where: { tenantId } });
      await prisma.paymentReversal.deleteMany({ where: { tenantId } });
      await prisma.cashMovement.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.paymentCharge.deleteMany({ where: { tenantId } });
      await prisma.cashRegister.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.billItem.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.deliveryRunPlanRevision.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.courierDeliveryTrace.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  // =======================================================================
  // V3-RUN06
  // =======================================================================

  ti(
    'V3-RUN06: cancelar B em loja->A->B->C — B->C recusada; previa e aplicacao dao a revisao 2 com C saindo de A, incerta desde a aplicacao; nada de dinheiro muda',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:07');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);
      relogio('20:09');
      await s.controller.cancel(actor(w), b, { reason: 'Cliente desistiu' });

      // A referencia: A as 20:07, proxima C, a perna B->C recusada.
      const antes = await corrida(s.delivery, w, runId);
      expect(antes.progress?.reference).toEqual({
        kind: 'STOP_COMPLETED',
        deliveryId: a,
        at: t('20:07').toISOString(),
      });
      expect(antes.progress?.next).toEqual({ kind: 'STOP', deliveryId: c });
      expect(antes.progress?.activeLeg?.geometry).toBeNull();
      expect(antes.progress?.divergence).toContain('STOP_REMOVED');
      expect(antes.progress?.needsReview).toBe(true);
      const dinheiro = await colunasDeDinheiro(prisma, w, [a, b, c]);
      const registros = await registrosDeDinheiro(prisma, w);
      const portalAntes = await revisaoDoPortal(prisma, w);
      const seqDeC = (await linha(prisma, w, c)).routeSeq;

      relogio('20:10');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'STOP_CANCELLED' },
        `replan.preview.${runId}.1`,
      );
      expect(previa.keep.map((item) => item.deliveryId)).toEqual([c]);
      expect(previa.remove).toEqual([
        {
          deliveryId: b,
          code: (await linha(prisma, w, b)).code,
          reason: 'CANCELLED',
          disposition: 'RETURN_GOODS',
        },
      ]);
      expect(previa.startPoint).toMatchObject({
        kind: 'STOP',
        deliveryId: a,
        at: t('20:07').toISOString(),
      });
      // Depois de A ele ia para B (cancelada): incerto, contado da aplicacao.
      expect(previa.planStartState).toBe('UNCERTAIN');
      expect(previa.legs.map((leg) => [leg.from, leg.to])).toEqual([
        [
          { kind: 'STOP', deliveryId: a },
          { kind: 'STOP', deliveryId: c },
        ],
        [{ kind: 'STOP', deliveryId: c }, { kind: 'STORE' }],
      ]);
      expect(previa.legs.map((leg) => leg.durationSec)).toEqual([420, 540]);
      expect(previa.estimates).toEqual([
        {
          deliveryId: c,
          etaAt: t('20:17').toISOString(),
          promisedAt: null,
          lateSec: null,
        },
      ]);
      expect(previa.returnEtaAt).toBe(t('20:26').toISOString());
      expect(previa.money).toMatchObject({
        priceChanged: false,
        remunerationChanged: false,
      });
      // A previa nao mexe na corrida nem acorda o portal.
      expect((await cabeca(prisma, w, runId)).planRevision).toBe(1);
      expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes);

      const aplicado = await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );
      expect(aplicado).toMatchObject({
        ok: true,
        revision: 2,
        planStartState: 'UNCERTAIN',
        keep: [c],
        remove: [b],
      });

      const head = await cabeca(prisma, w, runId);
      expect(head).toMatchObject({
        planRevision: 2,
        planReason: 'STOP_CANCELLED',
        planStartState: 'UNCERTAIN',
      });
      expect(head.planAppliedAt?.toISOString()).toBe(t('20:10').toISOString());
      const paradaC = await linha(prisma, w, c);
      expect(paradaC).toMatchObject({
        legFromKind: 'STOP',
        legFromDeliveryId: a,
        legPlanRevision: 2,
        routeSource: 'osrm',
        routeDurationSec: 420,
        returnRouteSource: 'osrm',
        returnRouteDurationSec: 540,
      });
      expect(paradaC.routeGeometry).toEqual(geometria(w.a, w.c));
      expect(paradaC.returnGeometry).toEqual(geometria(w.c, w.loja));
      // O portal acorda UMA vez. Em C nenhuma coluna dos gatilhos do 3.1
      // mudou (a sequencia e a volta de 9 min sao as mesmas): quem sobe a
      // revisao e `legPlanRevision`/`planRevision`
      // (`20260928140000_revisao_do_plano_no_portal`).
      expect(paradaC.routeSeq).toBe(seqDeC);
      expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes + 1);
      // B continua na corrida, cancelada.
      expect(await linha(prisma, w, b)).toMatchObject({
        runId,
        status: 'CANCELLED',
      });
      // A revisao 1 guarda B->C; a 2 e a aplicada.
      const revisoes = await prisma.deliveryRunPlanRevision.findMany({
        where: { tenantId, branchId: w.branchId, runId },
        orderBy: { revision: 'asc' },
      });
      expect(revisoes.map((r) => [r.revision, r.state])).toEqual([
        [1, 'APPLIED'],
        [2, 'APPLIED'],
      ]);
      const pernasDa1 = revisoes[0].legs as Array<{
        from: { kind: string; deliveryId?: string };
        to: { kind: string; deliveryId?: string };
      }>;
      expect(pernasDa1).toContainEqual(
        expect.objectContaining({
          from: { kind: 'STOP', deliveryId: b },
          to: { kind: 'STOP', deliveryId: c },
        }),
      );
      // Dinheiro, distancia paga e promessa: intactos.
      expect(await colunasDeDinheiro(prisma, w, [a, b, c])).toEqual(dinheiro);
      // E nenhuma linha de dinheiro do tenant nasceu ou mudou com a previa e
      // a publicacao (V2-C05: o estorno, quando ha, e do cancelamento).
      expect(await registrosDeDinheiro(prisma, w)).toEqual(registros);

      // A referencia do plano novo: a perna de C sai de A, com a rua medida,
      // incerta desde a aplicacao; nada mais a revisar.
      const depois = await corrida(s.delivery, w, runId);
      expect(depois.progress?.reference.kind).toBe('REPLAN_START');
      expect(depois.progress?.activeLeg).toMatchObject({
        toDeliveryId: c,
        from: { kind: 'STOP', deliveryId: a },
        geometry: { deliveryId: c, column: 'route' },
        geometryQuality: 'ROUTED',
        positionState: 'UNCERTAIN',
        startsAt: t('20:10').toISOString(),
        durationSec: 420,
      });
      expect(depois.progress?.divergence).toEqual([]);
      expect(depois.progress?.removed).toEqual([
        {
          deliveryId: b,
          reason: 'CANCELLED',
          visited: false,
          goodsOnBoard: true,
        },
      ]);
      expect(depois.plan).toMatchObject({
        revision: 2,
        reason: 'STOP_CANCELLED',
      });

      // Os avisos, depois do commit: a corrida e a parada tocada.
      expect(s.eventos('delivery.run.updated')).toContainEqual({
        runId,
        version: head.version,
      });
      expect(s.eventos('delivery.updated')).toContainEqual({
        deliveryOrderId: c,
        transition: 'replan',
      });
      expect(s.auditorias('delivery.run.replanned')).toHaveLength(1);
    },
  );

  ti(
    'V3-RUN06 com GPS fresco: a perna de C sai do ponto observado, no plano desde a observacao',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:07');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);
      relogio('20:09');
      await s.controller.cancel(actor(w), b, { reason: 'Cliente desistiu' });
      await prisma.courierRunToken.updateMany({
        where: { tenantId, courierId: w.courierId },
        data: {
          lastLatitude: w.gps.lat,
          lastLongitude: w.gps.lng,
          lastPositionAt: new Date(t('20:09').getTime() + 50_000),
        },
      });

      relogio('20:10');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'STOP_CANCELLED' },
        `replan.preview.${runId}.gps`,
      );
      expect(previa.startPoint).toMatchObject({
        kind: 'POINT',
        at: new Date(t('20:09').getTime() + 50_000).toISOString(),
        ageSec: 10,
        lat: w.gps.lat,
        lng: w.gps.lng,
      });
      expect(previa.planStartState).toBe('ON_PLAN');
      await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );
      expect(await linha(prisma, w, c)).toMatchObject({
        legFromKind: 'POINT',
        legFromDeliveryId: null,
        legPlanRevision: 2,
      });
      const depois = await corrida(s.delivery, w, runId);
      expect(depois.progress?.activeLeg).toMatchObject({
        toDeliveryId: c,
        from: { kind: 'POINT' },
        geometry: { deliveryId: c, column: 'route' },
        positionState: 'ON_PLAN',
        startsAt: new Date(t('20:09').getTime() + 50_000).toISOString(),
      });
    },
  );

  // =======================================================================
  // V3-RUN07
  // =======================================================================

  ti(
    'V3-RUN07 (a): a ultima cancelada — a volta sai de B, incerta desde o cancelamento; C nao foi visitada; o entregador segue na rua',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      const derivacoes = capturaDerivacoes(s.delivery);
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:07');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);
      relogio('20:15');
      await s.portal.delivered(run, b, {}, `courier.delivered.${b}`);
      relogio('20:16');
      await s.controller.cancel(actor(w), c, { reason: 'Cliente desistiu' });
      expect(await derivacoes.ultima()).toBe('DERIVED');

      const agora = await corrida(s.delivery, w, runId);
      expect(agora.progress?.reference).toEqual({
        kind: 'STOP_COMPLETED',
        deliveryId: b,
        at: t('20:15').toISOString(),
      });
      expect(agora.progress?.next).toEqual({ kind: 'RETURN' });
      expect(agora.progress?.activeLeg).toMatchObject({
        kind: 'RETURN',
        from: { kind: 'STOP', deliveryId: b },
        geometry: { deliveryId: b, column: 'return' },
        positionState: 'UNCERTAIN',
        startsAt: t('20:16').toISOString(),
        startsAtBasis: 'PLAN_CHANGED',
      });
      expect(agora.progress?.removed).toEqual([
        {
          deliveryId: c,
          reason: 'CANCELLED',
          visited: false,
          goodsOnBoard: true,
        },
      ]);
      expect((await linha(prisma, w, c)).arrivedAt).toBeNull();
      expect((await linha(prisma, w, b)).returnRouteSource).toBe('osrm');
      expect(
        (
          await prisma.courier.findFirstOrThrow({
            where: { id: w.courierId, tenantId },
          })
        ).status,
      ).toBe('ON_ROUTE');

      // Replanejar agora: so a volta, de B.
      relogio('20:17');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'STOP_CANCELLED' },
        `replan.preview.${runId}.volta`,
      );
      expect(previa.keep).toEqual([]);
      expect(previa.legs.map((leg) => [leg.from, leg.to])).toEqual([
        [{ kind: 'STOP', deliveryId: b }, { kind: 'STORE' }],
      ]);
      expect(previa.remove.map((item) => item.deliveryId)).toEqual([c]);

      // Aplicar sem parada mantida: nenhuma perna carimbada, a volta de B
      // igual a derivada. O portal acorda pela revisao do plano da corrida.
      const portalAntes = await revisaoDoPortal(prisma, w);
      const aplicado = await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );
      expect(aplicado).toMatchObject({ revision: 2, keep: [], remove: [c] });
      expect((await linha(prisma, w, b)).returnRouteDurationSec).toBe(480);
      expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes + 1);
    },
  );

  ti(
    'V3-RUN07 (b): tudo cancelado na rua — corrida voltando com as tiradas, nenhuma volta inventada; a presenca fecha o laco',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      const derivacoes = capturaDerivacoes(s.delivery);
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      relogio('20:05');
      for (const id of [a, b, c]) {
        await s.controller.cancel(actor(w), id, { reason: 'Pedido cancelado' });
      }
      const agora = await corrida(s.delivery, w, runId);
      expect(agora.phase).toBe('RETURNING');
      expect(agora.progress?.next).toEqual({ kind: 'RETURN' });
      expect(agora.progress?.returnEstimate).toEqual({
        fromDeliveryId: null,
        dueAt: null,
        basis: 'UNKNOWN_ORIGIN',
      });
      expect(
        (agora.progress?.removed ?? []).map((item) => [
          item.deliveryId,
          item.goodsOnBoard,
        ]),
      ).toEqual(
        expect.arrayContaining([
          [a, true],
          [b, true],
          [c, true],
        ]),
      );
      if (derivacoes.chamadas > 0) {
        expect(await derivacoes.ultima()).not.toBe('DERIVED');
      }
      for (const id of [a, b, c]) {
        expect((await linha(prisma, w, id)).returnGeometry).toBeNull();
      }
      expect((await cabeca(prisma, w, runId)).returnDueAt).toBeNull();
      expect(
        (
          await prisma.courier.findFirstOrThrow({
            where: { id: w.courierId, tenantId },
          })
        ).status,
      ).toBe('ON_ROUTE');

      // A presenca registrada no despacho seguinte fecha o laco.
      relogio('20:30');
      const d = await criaParada(prisma, w, w.a);
      await s.delivery.assign(w.tenantId, w.branchId, d, w.courierId);
      await s.delivery.dispatch(w.tenantId, w.branchId, d, 0, undefined, null, {
        courierPresent: true,
      });
      const velha = await cabeca(prisma, w, runId);
      expect(velha.returnedAt?.toISOString()).toBe(t('20:30').toISOString());
      const snapshot = await s.delivery.mapSnapshot(
        w.tenantId,
        w.branchId,
        false,
      );
      expect(snapshot.runs.find((r) => r.id === runId)?.phase).not.toBe(
        'RETURNING',
      );
    },
  );

  // =======================================================================
  // V2-C05 (incremento 9): o estorno no dominio certo, em Postgres
  // =======================================================================

  ti(
    'V2-C05: cancelar C (conta paga por Pix integrado) na rua gera UM estorno pelo cancelDelivery; repetir o cancelamento e replanejar nao geram nenhum; o journal executa o estorno uma vez',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const pix = pixProvider();
      const s = build(
        prisma,
        router(w),
        (bills) => new RefundIntentService(prisma, pix as never, bills),
      );
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      const pago = await pagaPorPixIntegrado(prisma, s.bills, w, c);
      expect(
        await prisma.bill.findFirstOrThrow({
          where: { id: pago.billId, tenantId, branchId: w.branchId },
          select: { paidCents: true },
        }),
      ).toEqual({ paidCents: pago.totalCents });
      const run = await courierRun(s.links, w);
      relogio('20:07');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);

      // A LOJA CANCELA C NA RUA: o cancelamento abre o estorno da cobranca
      // paga — no journal de estorno, e nao no caixa nem na entrega.
      relogio('20:09');
      await s.controller.cancel(actor(w), c, { reason: 'Cliente desistiu' });
      const estornos = () =>
        prisma.refundIntent.findMany({
          where: { tenantId, branchId: w.branchId },
          orderBy: { createdAt: 'asc' },
        });
      const [estorno] = await estornos();
      expect(await estornos()).toHaveLength(1);
      expect(estorno).toMatchObject({
        paymentChargeId: pago.chargeId,
        deliveryOrderId: c,
        amountCents: pago.totalCents,
        provider: 'pagseguro',
        status: 'PENDING',
        reason: 'Cliente desistiu',
        createdBy: 'operador-integration',
      });
      const pedidosDeEstorno = () =>
        prisma.outboxEvent.count({
          where: {
            tenantId,
            aggregateType: 'RefundIntent',
            eventType: 'payment.refund.requested',
          },
        });
      expect(await pedidosDeEstorno()).toBe(1);
      expect((await linha(prisma, w, c)).status).toBe('CANCELLED');

      // O MESMO cancelamento de novo (outro toque, outro tablet): nada novo.
      relogio('20:10');
      await s.controller.cancel(actor(w), c, { reason: 'Cliente desistiu' });
      expect(await estornos()).toHaveLength(1);
      expect(await pedidosDeEstorno()).toBe(1);

      // O REPLANEJAMENTO do restante (so B e a volta) nao escreve dinheiro:
      // nenhuma conta, cobranca, estorno, recebimento, reversao ou caixa nasce
      // ou muda entre o retrato de antes da previa e o de depois da aplicacao.
      const registros = await registrosDeDinheiro(prisma, w);
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'STOP_CANCELLED' },
        `replan.preview.${runId}.c05`,
      );
      expect(previa.keep.map((item) => item.deliveryId)).toEqual([b]);
      expect(previa.remove.map((item) => item.deliveryId)).toEqual([c]);
      const aplicado = await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );
      expect(aplicado).toMatchObject({ revision: 2, keep: [b], remove: [c] });
      expect(await registrosDeDinheiro(prisma, w)).toEqual(registros);
      expect(await pedidosDeEstorno()).toBe(1);

      // O JOURNAL executa o estorno: duas passadas, UMA chamada ao PSP, com a
      // chave do intent e o valor pago. (O relogio da suite so anda para a
      // frente: o intent nasceu as 20:09 do dia do roteiro.)
      relogio('20:12');
      const [primeira, segunda] = [
        await s.refunds!.processDue(5),
        await s.refunds!.processDue(5),
      ];
      // A falha, quando houver, mostra o codigo do journal.
      expect({
        primeira,
        erro: (await estornos())[0]?.lastErrorCode ?? null,
      }).toMatchObject({ primeira: { claimed: 1, succeeded: 1 }, erro: null });
      expect(segunda).toMatchObject({ claimed: 0, succeeded: 0 });
      expect(pix.refundPixCharge).toHaveBeenCalledTimes(1);
      const pedidoAoPsp = pix.refundPixCharge.mock.calls[0]?.[0];
      expect(pedidoAoPsp?.amountCents).toBe(pago.totalCents);
      expect(pedidoAoPsp?.idempotencyKey).toBe(`refund-intent:${estorno.id}`);
      const [executado] = await estornos();
      expect(executado).toMatchObject({
        id: estorno.id,
        status: 'SUCCEEDED',
        providerRefundedCents: pago.totalCents,
      });
      expect(await estornos()).toHaveLength(1);
    },
  );

  // =======================================================================
  // V3-RUN08
  // =======================================================================

  ti(
    'V3-RUN08: previa e mudanca concorrente (endereco, desatribuicao, entrega) — 409 STALE legivel, banco identico, nova previa aplica',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:02');

      const casos: Array<{
        nome: string;
        muda: () => Promise<unknown>;
        frase: RegExp;
      }> = [
        {
          nome: 'endereco',
          muda: () =>
            prisma.deliveryOrder.update({
              where: { id: c },
              data: { latitude: w.c.lat + 0.002, version: { increment: 1 } },
            }),
          frase: /O endereço de .* mudou\./,
        },
        {
          nome: 'entregue',
          muda: () => s.portal.delivered(run, a, {}, `courier.delivered.${a}`),
          frase: /foi entregue\./,
        },
        {
          nome: 'desatribuida',
          muda: () => s.delivery.unassign(w.tenantId, w.branchId, c),
          frase: /saiu desta corrida\./,
        },
      ];
      let base = 1;
      for (const caso of casos) {
        const previa = await s.controller.replanPreview(
          actor(w),
          runId,
          { baseRevision: base, reason: 'OPERATOR' },
          `replan.preview.${runId}.${caso.nome}`,
        );
        await caso.muda();
        const antes = await retrato(prisma, w, runId);
        const portalAntes = await revisaoDoPortal(prisma, w);
        const erro = await s.controller
          .replanApply(
            actor(w),
            runId,
            { previewId: previa.previewId, basisHash: previa.basisHash },
            `replan.apply.${previa.previewId}`,
            `"${base}"`,
          )
          .then(
            () => null,
            (error: unknown) => error,
          );
        expect(erro).toMatchObject({
          response: {
            code: 'DELIVERY_RUN_REPLAN_STALE',
            retry: 'PREVIEW_AGAIN',
            current: { planRevision: base },
          },
        });
        const changes = (
          erro as { response: { changes: Array<{ label: string }> } }
        ).response.changes;
        expect(changes.map((change) => change.label).join(' ')).toMatch(
          caso.frase,
        );
        // O banco das paradas e da corrida, byte a byte, e o portal quieto.
        expect(await retrato(prisma, w, runId)).toEqual(antes);
        expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes);
        // E uma previa nova aplica.
        const nova = await s.controller.replanPreview(
          actor(w),
          runId,
          { baseRevision: base, reason: 'OPERATOR' },
          `replan.preview.${runId}.${caso.nome}.nova`,
        );
        const ok = await s.controller.replanApply(
          actor(w),
          runId,
          { previewId: nova.previewId, basisHash: nova.basisHash },
          `replan.apply.${nova.previewId}`,
          `"${base}"`,
        );
        expect(ok.revision).toBe(base + 1);
        base = ok.revision;
      }
      expect(b).toBeDefined();
    },
  );

  ti(
    'V3-RUN08: mesma chave repete o resultado; outra chave na mesma previa e duas aplicacoes em corrida dao UMA revisao',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { runId } = await despachaABC(s.delivery, w);
      relogio('20:02');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'OPERATOR' },
        `replan.preview.${runId}.1`,
      );
      // A mesma chave da previa devolve a mesma previa, sem outra linha.
      const repetida = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'OPERATOR' },
        `replan.preview.${runId}.1`,
      );
      expect(repetida.previewId).toBe(previa.previewId);
      expect(repetida.legs).toEqual(previa.legs);

      const corpo = {
        previewId: previa.previewId,
        basisHash: previa.basisHash,
      };
      const primeira = await s.controller.replanApply(
        actor(w),
        runId,
        corpo,
        'replan.apply.k1',
        '"1"',
      );
      const replay = await s.controller.replanApply(
        actor(w),
        runId,
        corpo,
        'replan.apply.k1',
        '"1"',
      );
      expect(replay).toEqual(primeira);
      await expect(
        s.controller.replanApply(
          actor(w),
          runId,
          corpo,
          'replan.apply.k2',
          '"1"',
        ),
      ).rejects.toMatchObject({
        response: { code: 'DELIVERY_RUN_PLAN_REVISION_CONFLICT' },
      });

      // Duas previas da revisao 2, duas aplicacoes ao mesmo tempo: uma so.
      const [p1, p2] = await Promise.all(
        ['x', 'y'].map((sufixo) =>
          s.controller.replanPreview(
            actor(w),
            runId,
            { baseRevision: 2, reason: 'OPERATOR' },
            `replan.preview.${runId}.${sufixo}`,
          ),
        ),
      );
      const resultados = await Promise.allSettled(
        [p1, p2].map((p) =>
          s.controller.replanApply(
            actor(w),
            runId,
            { previewId: p.previewId, basisHash: p.basisHash },
            `replan.apply.${p.previewId}`,
            '"2"',
          ),
        ),
      );
      expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(
        1,
      );
      const recusa = resultados.find(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      const recusada = recusa?.reason as
        { response?: { code?: string } } | undefined;
      expect(recusada?.response?.code).toMatch(
        /^DELIVERY_RUN_(PLAN_REVISION_CONFLICT|REPLAN_EXPIRED)$/,
      );
      expect((await cabeca(prisma, w, runId)).planRevision).toBe(3);
      expect(
        await prisma.deliveryRunPlanRevision.count({
          where: { tenantId, runId, state: 'APPLIED', revision: 3 },
        }),
      ).toBe(1);
      expect(s.auditorias('delivery.run.replanned')).toHaveLength(2);
    },
  );

  ti(
    'V3-RUN08: "Entreguei" concorrente com a aplicacao termina sem deadlock (coordenacao por trava)',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, c, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:07');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);
      relogio('20:08');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'OPERATOR' },
        `replan.preview.${runId}.lock`,
      );

      // Um terceiro segura C: a aplicacao entra na fila de C primeiro, o
      // "Entreguei" de C depois; soltar deixa os dois seguirem em ordem.
      let soltar!: () => void;
      const solta = new Promise<void>((resolve) => (soltar = resolve));
      let segurou!: () => void;
      const segurando = new Promise<void>((resolve) => (segurou = resolve));
      const segurador = prisma.$transaction(
        async (tx) => {
          await lockDeliveryForUpdate(tx, tenantId, w.branchId, c);
          segurou();
          await solta;
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
      await segurando;
      const aplicacao = s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );
      await esperaTravados(1);
      const entreguei = s.portal.delivered(
        run,
        c,
        {},
        `courier.delivered.${c}`,
      );
      await esperaTravados(2);
      soltar();
      const [aplicado, relato] = await Promise.allSettled([
        aplicacao,
        entreguei,
      ]);
      await segurador;
      expect(aplicado.status).toBe('fulfilled');
      expect(relato.status).toBe('fulfilled');
      expect((await cabeca(prisma, w, runId)).planRevision).toBe(2);
      expect((await linha(prisma, w, c)).status).toBe('DELIVERED');
    },
  );

  /*
   * V3-PER11 (Entregas V3, incremento 7): ROTEIRIZADOR EM CARGA E PLANO
   * OBSOLETO VOLTANDO TARDE. A previa mede as pernas no roteirizador depois
   * de ler a corrida; em carga ele demora. Enquanto ele calcula, nenhuma
   * transacao fica aberta e o "Entreguei" do entregador conclui; quando o
   * roteirizador responde, a previa volta com a base de ANTES do relato — e
   * aplica-la e 409 STALE, sem escrita nenhuma.
   */
  ti(
    'V3-PER11: roteirizador em carga — a previa espera sem transacao aberta, o "Entreguei" conclui no meio, e a previa que volta tarde e recusada sem escrita',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const rota = router(w);
      const s = build(prisma, rota);
      relogio('20:00');
      const { a, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:02');

      // Daqui em diante toda perna pedida ao roteirizador espera o freio.
      let solta!: () => void;
      const freio = new Promise<void>((resolve) => (solta = resolve));
      const responde = rota.routes.getMockImplementation()!;
      const pedidasAntes = rota.routes.mock.calls.length;
      rota.routes.mockImplementation((de: Ponto, para: Ponto) =>
        freio.then(() => responde(de, para)),
      );
      const previa = s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'OPERATOR' },
        `replan.preview.${runId}.carga`,
      );
      await esperaAte(() => rota.routes.mock.calls.length > pedidasAntes);
      expect(await transacoesAbertas()).toBe(0);

      // O comando do entregador nao espera o roteirizador. (Um minuto: a
      // previa segue valida, e a recusa abaixo e pela BASE, nao pelo prazo.)
      relogio('20:03');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);
      expect((await linha(prisma, w, a)).status).toBe('DELIVERED');

      // O roteirizador responde: a previa volta TARDE, com a base de antes.
      solta();
      const velha = await previa;
      expect(velha.baseRevision).toBe(1);
      const antes = await retrato(prisma, w, runId);
      const portalAntes = await revisaoDoPortal(prisma, w);
      const erro = await s.controller
        .replanApply(
          actor(w),
          runId,
          { previewId: velha.previewId, basisHash: velha.basisHash },
          `replan.apply.${velha.previewId}`,
          '"1"',
        )
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(erro).toMatchObject({
        response: { code: 'DELIVERY_RUN_REPLAN_STALE', retry: 'PREVIEW_AGAIN' },
      });
      const changes = (
        erro as { response: { changes: Array<{ label: string }> } }
      ).response.changes;
      expect(changes.map((change) => change.label).join(' ')).toMatch(
        /foi entregue\./,
      );
      expect(await retrato(prisma, w, runId)).toEqual(antes);
      expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes);
      expect((await cabeca(prisma, w, runId)).planRevision).toBe(1);
    },
  );

  ti(
    'V3-RUN08: rollback forcado (falha na trilha) nao deixa nada e nao avisa ninguem; a mesma chave aplica depois',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { runId } = await despachaABC(s.delivery, w);
      relogio('20:02');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'OPERATOR' },
        `replan.preview.${runId}.rollback`,
      );
      const antes = await retrato(prisma, w, runId);
      const portalAntes = await revisaoDoPortal(prisma, w);
      const avisosAntes = s.realtime.emitToBranch.mock.calls.length;
      s.falhaNaTrilha(true);
      await expect(
        s.controller.replanApply(
          actor(w),
          runId,
          { previewId: previa.previewId, basisHash: previa.basisHash },
          'replan.apply.rollback',
          '"1"',
        ),
      ).rejects.toThrow('trilha fora do ar');
      expect(await retrato(prisma, w, runId)).toEqual(antes);
      expect(
        (
          await prisma.deliveryRunPlanRevision.findFirstOrThrow({
            where: { id: previa.previewId, tenantId },
          })
        ).state,
      ).toBe('PREVIEW');
      // Nenhum aviso saiu e o portal nao subiu: o commit nao aconteceu.
      await new Promise((resolve) => setImmediate(resolve));
      expect(s.realtime.emitToBranch.mock.calls.length).toBe(avisosAntes);
      expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes);

      s.falhaNaTrilha(false);
      const ok = await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        'replan.apply.rollback',
        '"1"',
      );
      expect(ok.revision).toBe(2);
      expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes + 1);
    },
  );

  // =======================================================================
  // Entregas V3 5.7: a rota atualizada no portal — aviso, recebido, ciencia
  // =======================================================================

  ti(
    '5.7: o portal ve a rota atualizada (revisao, hora, motivo, sacola a bordo); recebido e ciencia carimbam uma vez, sem subir a revisao do portal nem a versao da corrida',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, b, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      // Na saida (revisao 1), nenhum aviso.
      expect((await s.links.readRun(run)).planUpdate).toBeNull();
      relogio('20:07');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);
      relogio('20:09');
      await s.controller.cancel(actor(w), b, { reason: 'Cliente desistiu' });
      relogio('20:10');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'STOP_CANCELLED' },
        `replan.preview.${runId}.portal`,
      );
      await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );

      const vista = await s.links.readRun(run);
      expect(vista.planUpdate).toEqual({
        runId,
        revision: 2,
        appliedAt: t('20:10').toISOString(),
        reason: 'STOP_CANCELLED',
        ackRequired: true,
        receivedAt: null,
        acknowledgedAt: null,
      });
      expect(vista.run.removedStops?.map((stop) => stop.deliveryId)).toEqual([
        b,
      ]);
      // O aviso nao carrega cliente: so ids, revisao, horas e o motivo.
      expect(JSON.stringify(vista.planUpdate)).not.toMatch(
        /Cliente|Rua das Paradas/,
      );

      const portalAntes = await revisaoDoPortal(prisma, w);
      const versaoAntes = (await cabeca(prisma, w, runId)).version;
      const avisosAntes = s.eventos('delivery.run.updated').length;
      relogio('20:11');
      const recebido = await s.portal.planReceived(
        run,
        { runId, revision: 2 },
        `courier.v2.plan-received.${runId}.2`,
      );
      expect(recebido.command.outcome).toBe('applied');
      expect(recebido.planUpdate?.receivedAt).toBe(t('20:11').toISOString());
      // A mesma chave repete o recibo; outra chave nao muda a hora gravada.
      relogio('20:12');
      const replay = await s.portal.planReceived(
        run,
        { runId, revision: 2 },
        `courier.v2.plan-received.${runId}.2`,
      );
      expect(replay.command.outcome).toBe('replayed');
      const outra = await s.portal.planReceived(
        run,
        { runId, revision: 2 },
        `courier.v2.plan-received.${runId}.2.f5`,
      );
      expect(outra.command.outcome).toBe('already-applied');
      expect(outra.planUpdate?.receivedAt).toBe(t('20:11').toISOString());

      relogio('20:13');
      const ciente = await s.portal.planAck(
        run,
        { runId, revision: 2 },
        `courier.v2.plan-ack.${runId}.2`,
      );
      expect(ciente.command.outcome).toBe('applied');
      expect(ciente.planUpdate).toMatchObject({
        receivedAt: t('20:11').toISOString(),
        acknowledgedAt: t('20:13').toISOString(),
      });
      const linha = await prisma.deliveryRunPlanRevision.findFirstOrThrow({
        where: { tenantId, runId, revision: 2 },
      });
      expect(linha.acknowledgedVia).toBe('PORTAL');

      // Nenhum dos dois sobe a revisao do portal nem a versao da corrida; a
      // central fica sabendo pelo aviso e le os carimbos no instantaneo.
      expect(await revisaoDoPortal(prisma, w)).toBe(portalAntes);
      expect((await cabeca(prisma, w, runId)).version).toBe(versaoAntes);
      expect(s.eventos('delivery.run.updated').length).toBe(avisosAntes + 2);
      expect((await corrida(s.delivery, w, runId)).plan).toMatchObject({
        revision: 2,
        receivedAt: t('20:11').toISOString(),
        acknowledgedAt: t('20:13').toISOString(),
        ackRequired: true,
      });
    },
  );

  ti(
    '5.7: recebido e ciencia de revisao velha ou de corrida que nao e a ativa da credencial: 409 COURIER_PLAN_STALE, nada carimbado',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:02');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'OPERATOR' },
        `replan.preview.${runId}.stale`,
      );
      await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );
      const recusa = (promise: Promise<unknown>) =>
        promise.then(
          () => null,
          (error: unknown) => error,
        );
      // A revisao 1 ja nao esta em vigor.
      expect(
        await recusa(
          s.portal.planAck(
            run,
            { runId, revision: 1 },
            'courier.v2.plan-ack.velha',
          ),
        ),
      ).toMatchObject({ response: { code: 'COURIER_PLAN_STALE' } });
      // Outra corrida (inexistente para esta credencial).
      const alheia = randomUUID();
      expect(
        await recusa(
          s.portal.planReceived(
            run,
            { runId: alheia, revision: 2 },
            'courier.v2.plan-received.alheia',
          ),
        ),
      ).toMatchObject({ response: { code: 'COURIER_PLAN_STALE' } });
      const linha = await prisma.deliveryRunPlanRevision.findFirstOrThrow({
        where: { tenantId, runId, revision: 2 },
      });
      expect(linha.portalReceivedAt).toBeNull();
      expect(linha.portalAcknowledgedAt).toBeNull();
    },
  );

  ti(
    'a previa recusa corrida que nao esta na rua, revisao velha, corrida legada e ordem que nao e das abertas',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      relogio('20:02');
      await expect(
        s.controller.replanPreview(
          actor(w),
          runId,
          { baseRevision: 2, reason: 'OPERATOR' },
          'replan.preview.velha',
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'DELIVERY_RUN_PLAN_REVISION_CONFLICT',
          current: { planRevision: 1 },
        },
      });
      await expect(
        s.controller.replanPreview(
          actor(w),
          `legacy:${w.courierId}@${t('20:00').toISOString()}`,
          { baseRevision: 1, reason: 'OPERATOR' },
          'replan.preview.legado',
        ),
      ).rejects.toMatchObject({ response: { code: 'DELIVERY_RUN_LEGACY' } });
      await expect(
        s.controller.replanPreview(
          actor(w),
          runId,
          { baseRevision: 1, reason: 'OPERATOR', order: [b, a] },
          'replan.preview.ordem',
        ),
      ).rejects.toMatchObject({
        response: { code: 'DELIVERY_RUN_REPLAN_ORDER_INVALID' },
      });
      // Tudo cancelado na rua e a presenca registrada: a corrida sai da rua.
      for (const id of [a, b, c]) {
        await s.controller.cancel(actor(w), id, { reason: 'Pedido cancelado' });
      }
      await prisma.deliveryRun.update({
        where: { id: runId },
        data: { returnedAt: t('20:02') },
      });
      await expect(
        s.controller.replanPreview(
          actor(w),
          runId,
          { baseRevision: 1, reason: 'OPERATOR' },
          'replan.preview.fora',
        ),
      ).rejects.toMatchObject({
        response: { code: 'DELIVERY_RUN_NOT_ACTIVE' },
      });
    },
  );

  // =======================================================================
  // V3-INC02 (Entregas V3 4.6): a correcao do destino
  // =======================================================================

  /** "Endereco errado" relatado pelo portal na parada, como o celular manda. */
  async function relataEnderecoErrado(
    s: ReturnType<typeof build>,
    run: CourierRunContext,
    runId: string,
    deliveryId: string,
  ) {
    const intentId = randomUUID().replaceAll('-', '');
    await s.portal.incident(
      run,
      deliveryId,
      { runId, attempt: 1, intentId, kind: 'WRONG_ADDRESS' } as never,
      courierIncidentIdempotencyKey({
        runId,
        deliveryId,
        attempt: 1,
        intentId,
      }),
    );
    const [incident] = await prisma.deliveryIncident.findMany({
      where: { tenantId, deliveryId, status: { in: ['OPEN', 'IN_REVIEW'] } },
    });
    return incident;
  }

  const NOVO = { lat: -23.537, lng: -46.626 };

  ti(
    'V3-INC02: corrigir o destino de A pela ocorrencia — portal le o endereco novo, a Central acusa ADDRESS_CHANGED, o replanejamento redesenha as pernas; o antigo fica no fio e na revisao 1; dinheiro intacto',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, b, c, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:05');
      const ocorrencia = await relataEnderecoErrado(s, run, runId, a);
      expect(ocorrencia.kind).toBe('WRONG_ADDRESS');

      const antes = await linha(prisma, w, a);
      expect(antes.legTargetLatitude).toBe(w.a.lat);
      const dinheiro = await colunasDeDinheiro(prisma, w, [a, b, c]);
      const registros = await registrosDeDinheiro(prisma, w);
      const portalAntes = await revisaoDoPortal(prisma, w);
      const noPlano = await corrida(s.delivery, w, runId);
      expect(noPlano.progress?.activeLeg?.geometry).toEqual({
        deliveryId: a,
        column: 'route',
      });

      relogio('20:06');
      const corrigido = await s.controller.correctDestination(
        actor(w),
        a,
        {
          address: 'Rua Corrigida, 99',
          neighborhood: 'Vila Nova',
          lat: NOVO.lat,
          lng: NOVO.lng,
          incidentId: ocorrencia.id,
          note: 'Cliente passou o numero certo por telefone',
        },
        `"${antes.version}"`,
      );
      // O recibo HTTP leva so ids, estado e versao: endereco e dado pessoal.
      expect(corrigido).toEqual({
        ok: true,
        deliveryId: a,
        version: antes.version + 1,
        incidentId: ocorrencia.id,
        incidentStatus: 'RESOLVED',
        incidentVersion: expect.any(Number) as number,
      });

      // A parada: o destino novo, a mesma perna planejada (o alvo antigo fica
      // em `legTarget*` e e ele que acusa a divergencia), a mesma sequencia.
      const depois = await linha(prisma, w, a);
      expect(depois).toMatchObject({
        status: 'DISPATCHED',
        runId,
        addressLine: 'Rua Corrigida, 99',
        neighborhood: 'Vila Nova',
        latitude: NOVO.lat,
        longitude: NOVO.lng,
        version: antes.version + 1,
        routeSeq: antes.routeSeq,
        legTargetLatitude: w.a.lat,
        legTargetLongitude: w.a.lng,
      });
      // Distancia cobrada, taxa, repasse e promessa: intactos (§2.5).
      expect(await colunasDeDinheiro(prisma, w, [a, b, c])).toEqual(dinheiro);
      expect(await registrosDeDinheiro(prisma, w)).toEqual(registros);

      // A ocorrencia: resolvida com ADDRESS_CORRECTED; o fio guarda o antes e
      // o depois (texto, sob a retencao do fio) e a observacao.
      const resolvida = await prisma.deliveryIncident.findFirstOrThrow({
        where: { id: ocorrencia.id, tenantId },
        include: { entries: { orderBy: { seq: 'asc' } } },
      });
      expect(resolvida).toMatchObject({
        status: 'RESOLVED',
        resolution: 'ADDRESS_CORRECTED',
        resolvedBy: 'operador-integration',
      });
      const tipos = resolvida.entries.map((entry) => entry.type);
      expect(tipos.slice(-2)).toEqual(['ADDRESS_CORRECTED', 'RESOLVED']);
      const correcao = resolvida.entries.at(-2)!;
      expect(correcao.body).toContain('Rua das Paradas, 10');
      expect(correcao.body).toContain('Rua Corrigida, 99');
      expect(correcao.body).toContain('Cliente passou o numero certo');
      expect(correcao.actor).toBe('operador-integration');
      // Nada de endereco no `data` do fio: a anonimizacao da conta redige o
      // `body`, nao o `data`.
      expect(JSON.stringify(correcao.data ?? {})).not.toMatch(
        /Rua|Vila|-23\.5/u,
      );
      expect(correcao.data).toMatchObject({
        deliveryVersion: antes.version + 1,
      });

      // A trilha: antes e depois (a redacao da trilha cuida do endereco).
      const trilha = s.auditorias('delivery.destination_corrected') as Array<{
        entityId?: string;
        before?: Record<string, unknown>;
        after?: Record<string, unknown>;
        metadata?: Record<string, unknown>;
      }>;
      expect(trilha).toHaveLength(1);
      expect(trilha[0]).toMatchObject({
        entity: 'DeliveryOrder',
        entityId: a,
        before: {
          addressLine: 'Rua das Paradas, 10',
          latitude: w.a.lat,
          longitude: w.a.lng,
        },
        after: {
          addressLine: 'Rua Corrigida, 99',
          latitude: NOVO.lat,
          longitude: NOVO.lng,
        },
        metadata: {
          incidentId: ocorrencia.id,
          runId,
          distanceMeters: antes.distanceMeters,
          deliveryFeeCents: antes.deliveryFeeCents,
        },
      });

      // O portal acorda e le o destino novo, com a ocorrencia resolvida.
      expect(await revisaoDoPortal(prisma, w)).toBeGreaterThan(portalAntes);
      const vista = await s.portal.read(run);
      const paradaA = vista.run.stops.find((stop) => stop.deliveryId === a)!;
      expect(paradaA).toMatchObject({
        address: 'Rua Corrigida, 99',
        neighborhood: 'Vila Nova',
        lat: NOVO.lat,
        lng: NOVO.lng,
      });
      expect(paradaA.incidents).toContainEqual(
        expect.objectContaining({
          id: ocorrencia.id,
          stage: 'RESOLVED',
          resolution: expect.objectContaining({
            code: 'ADDRESS_CORRECTED',
          }) as unknown,
        }),
      );

      // A Central: a perna ate A saiu do mapa (ia para o ponto antigo) e a
      // corrida pede revisao pelo endereco.
      const aRever = await corrida(s.delivery, w, runId);
      expect(aRever.progress?.divergence).toContain('ADDRESS_CHANGED');
      expect(aRever.progress?.needsReview).toBe(true);
      expect(aRever.progress?.activeLeg?.toDeliveryId).toBe(a);
      expect(aRever.progress?.activeLeg?.geometry).toBeNull();

      // Os avisos: a entrega e a ocorrencia.
      expect(s.eventos('delivery.updated')).toContainEqual({
        deliveryOrderId: a,
        transition: 'destination',
      });
      expect(s.eventos('delivery.incident.updated')).toContainEqual(
        expect.objectContaining({
          incidentId: ocorrencia.id,
          deliveryId: a,
          status: 'RESOLVED',
        }),
      );

      // O replanejamento do inc. 5 redesenha a partir do destino novo.
      relogio('20:07');
      const previa = await s.controller.replanPreview(
        actor(w),
        runId,
        { baseRevision: 1, reason: 'ADDRESS_CORRECTED' },
        `replan.preview.${runId}.inc02`,
      );
      expect(previa.keep.map((item) => item.deliveryId)).toEqual([a, b, c]);
      expect(previa.money).toMatchObject({
        priceChanged: false,
        remunerationChanged: false,
      });
      await s.controller.replanApply(
        actor(w),
        runId,
        { previewId: previa.previewId, basisHash: previa.basisHash },
        `replan.apply.${previa.previewId}`,
        '"1"',
      );
      expect(await cabeca(prisma, w, runId)).toMatchObject({
        planRevision: 2,
        planReason: 'ADDRESS_CORRECTED',
      });
      const replanejada = await linha(prisma, w, a);
      expect(replanejada).toMatchObject({
        legTargetLatitude: NOVO.lat,
        legTargetLongitude: NOVO.lng,
        legPlanRevision: 2,
        routeSource: 'osrm',
      });
      expect(replanejada.routeGeometry).toEqual(geometria(w.loja, NOVO));
      expect((await linha(prisma, w, b)).routeGeometry).toEqual(
        geometria(NOVO, w.b),
      );
      const revisto = await corrida(s.delivery, w, runId);
      expect(revisto.progress?.divergence).toEqual([]);
      expect(revisto.progress?.needsReview).toBe(false);
      expect(revisto.progress?.activeLeg?.geometry).toEqual({
        deliveryId: a,
        column: 'route',
      });

      // O HISTORICO ANTERIOR PERMANECE: a revisao 1 ainda leva a perna ate o
      // ponto antigo; o fio da ocorrencia, o endereco antigo.
      const revisoes = await prisma.deliveryRunPlanRevision.findMany({
        where: { tenantId, branchId: w.branchId, runId },
        orderBy: { revision: 'asc' },
      });
      expect(revisoes.map((r) => [r.revision, r.state])).toEqual([
        [1, 'APPLIED'],
        [2, 'APPLIED'],
      ]);
      const pernasDa1 = revisoes[0].legs as Array<{
        to: { kind: string; deliveryId?: string };
        geometry?: [number, number][] | null;
      }>;
      const ateA = pernasDa1.find((leg) => leg.to.deliveryId === a);
      expect(ateA?.geometry?.at(-1)).toEqual([w.a.lng, w.a.lat]);
      // E, de novo, nada de dinheiro.
      expect(await colunasDeDinheiro(prisma, w, [a, b, c])).toEqual(dinheiro);
      expect(await registrosDeDinheiro(prisma, w)).toEqual(registros);
    },
  );

  ti(
    'V3-INC02: a correcao recusa versao velha, parada entregue, ocorrencia de outra parada, ocorrencia encerrada e tipo que nao aceita; recusa nao escreve nada',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma, router(w));
      relogio('20:00');
      const { a, b, runId } = await despachaABC(s.delivery, w);
      const run = await courierRun(s.links, w);
      relogio('20:05');
      const deA = await relataEnderecoErrado(s, run, runId, a);
      const corpo = (incidentId: string) => ({
        address: 'Rua Corrigida, 99',
        neighborhood: 'Vila Nova',
        lat: NOVO.lat,
        lng: NOVO.lng,
        incidentId,
      });
      const versaoDeA = (await linha(prisma, w, a)).version;
      const banco = await retrato(prisma, w, runId);
      const fio = await prisma.deliveryIncidentEntry.count({
        where: { tenantId },
      });

      // Sem If-Match: 428; versao velha: 412 com a versao atual.
      await expect(
        s.controller.correctDestination(actor(w), a, corpo(deA.id), undefined),
      ).rejects.toMatchObject({ status: 428 });
      await expect(
        s.controller.correctDestination(
          actor(w),
          a,
          corpo(deA.id),
          `"${versaoDeA - 1}"`,
        ),
      ).rejects.toMatchObject({
        status: 412,
        response: {
          code: 'DELIVERY_VERSION_MISMATCH',
          currentVersion: versaoDeA,
        },
      });
      // A ocorrencia de A nao corrige B.
      const versaoDeB = (await linha(prisma, w, b)).version;
      await expect(
        s.controller.correctDestination(
          actor(w),
          b,
          corpo(deA.id),
          `"${versaoDeB}"`,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'DELIVERY_DESTINATION_INCIDENT_MISMATCH' },
      });
      // Ocorrencia que nao existe nesta loja: 404.
      await expect(
        s.controller.correctDestination(
          actor(w),
          a,
          corpo(randomUUID()),
          `"${versaoDeA}"`,
        ),
      ).rejects.toMatchObject({ status: 404 });
      // Nada mudou.
      expect(await retrato(prisma, w, runId)).toEqual(banco);
      expect(
        await prisma.deliveryIncidentEntry.count({ where: { tenantId } }),
      ).toBe(fio);
      expect(s.auditorias('delivery.destination_corrected')).toHaveLength(0);

      // Ocorrencia ja encerrada (nova tentativa): a maquina recusa.
      await s.controller.resolveIncident(actor(w), deA.id, {
        action: 'RETRY_NOW',
        expectedVersion: (
          await prisma.deliveryIncident.findFirstOrThrow({
            where: { id: deA.id, tenantId },
          })
        ).version,
      });
      await expect(
        s.controller.correctDestination(
          actor(w),
          a,
          corpo(deA.id),
          `"${versaoDeA}"`,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'DELIVERY_DESTINATION_INCIDENT_CLOSED' },
      });

      // Pendencia de dinheiro nao se resolve corrigindo endereco.
      await prisma.deliveryIncident.updateMany({
        where: { id: deA.id, tenantId },
        data: {
          kind: 'PAYMENT_NOT_RECEIVED',
          status: 'OPEN',
          resolution: null,
          resolvedAt: null,
          resolvedBy: null,
        },
      });
      await expect(
        s.controller.correctDestination(
          actor(w),
          a,
          corpo(deA.id),
          `"${versaoDeA}"`,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'DELIVERY_DESTINATION_INCIDENT_KIND' },
      });

      // Parada que o entregador ja deu por entregue: o destino fechou (a
      // parada vem antes da ocorrencia na conferencia).
      relogio('20:10');
      await s.portal.delivered(run, a, {}, `courier.delivered.${a}`);
      const entregue = await linha(prisma, w, a);
      expect(entregue.courierReportedDeliveredAt).not.toBeNull();
      await expect(
        s.controller.correctDestination(
          actor(w),
          a,
          corpo(deA.id),
          `"${entregue.version}"`,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'DELIVERY_DESTINATION_CLOSED' },
      });
      expect((await linha(prisma, w, a)).addressLine).toBe(
        'Rua das Paradas, 10',
      );
      expect(s.auditorias('delivery.destination_corrected')).toHaveLength(0);
    },
  );
});

// ---------------------------------------------------------------------------
// Relogio
// ---------------------------------------------------------------------------

const DIA = '2026-09-28';
function t(hhmm: string) {
  return new Date(`${DIA}T${hhmm}:00.000Z`);
}
function relogio(hhmm: string) {
  jest.useFakeTimers({
    now: t(hhmm),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
}

// ---------------------------------------------------------------------------
// Mundo e servicos
// ---------------------------------------------------------------------------

type Ponto = { lat: number; lng: number };
type World = {
  tenantId: string;
  branchId: string;
  courierId: string;
  loja: Ponto;
  a: Ponto;
  b: Ponto;
  c: Ponto;
  gps: Ponto;
};

async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina do Replanejamento',
      slug: `run-replan-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const courierId = randomUUID();
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Joao da moto',
      status: 'AVAILABLE',
      isActive: true,
    },
  });
  return {
    tenantId,
    branchId,
    courierId,
    loja: { lat: -23.55, lng: -46.63 },
    // Em linha, cada vez mais longe da loja: o otimizador poe A, B, C.
    a: { lat: -23.54, lng: -46.63 },
    b: { lat: -23.52, lng: -46.63 },
    c: { lat: -23.5, lng: -46.63 },
    gps: { lat: -23.53, lng: -46.631 },
  };
}

async function criaParada(
  prisma: PrismaService,
  w: World,
  ponto: Ponto,
): Promise<string> {
  const id = randomUUID();
  await prisma.deliveryOrder.create({
    data: {
      id,
      tenantId: w.tenantId,
      branchId: w.branchId,
      code: `#R-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente da parada',
      addressLine: 'Rua das Paradas, 10',
      neighborhood: 'Centro',
      latitude: ponto.lat,
      longitude: ponto.lng,
      totalCents: 3_000,
      paymentStatus: 'PAID',
      status: 'PENDING',
    },
  });
  return id;
}

async function despachaABC(delivery: DeliveryService, w: World) {
  const prisma = (delivery as unknown as { prisma: PrismaService }).prisma;
  const ids: string[] = [];
  for (const ponto of [w.a, w.b, w.c]) {
    const id = await criaParada(prisma, w, ponto);
    await delivery.assign(w.tenantId, w.branchId, id, w.courierId);
    ids.push(id);
  }
  const [a, b, c] = ids;
  const despacho = await delivery.dispatch(w.tenantId, w.branchId, a);
  expect(despacho.stops.map((stop) => stop.id)).toEqual([a, b, c]);
  return { a, b, c, runId: despacho.runId as string };
}

function nomeDe(w: World, p: Ponto): string {
  if (p.lat === w.loja.lat && p.lng === w.loja.lng) return 'STORE';
  if (p.lat === w.a.lat) return 'A';
  if (p.lat === w.b.lat) return 'B';
  if (p.lat === w.c.lat) return 'C';
  return 'P';
}

/** Uma perna com vertice do meio proprio: pernas diferentes, pontos diferentes. */
function geometria(de: Ponto, para: Ponto): [number, number][] {
  return [
    [de.lng, de.lat],
    [(de.lng + para.lng) / 2 + 0.001, (de.lat + para.lat) / 2],
    [para.lng, para.lat],
  ];
}

function router(w: World) {
  const tabela: Record<string, number> = {
    STORE_A: 600,
    A_B: 360,
    B_C: 300,
    C_STORE: 540,
    A_C: 420,
    B_STORE: 480,
    A_STORE: 600,
    P_C: 300,
  };
  return {
    routes: jest.fn((de: Ponto, para: Ponto) => {
      const chave = `${nomeDe(w, de)}_${nomeDe(w, para)}`;
      const durationSec = tabela[chave] ?? 300;
      return Promise.resolve([
        {
          geometry: geometria(de, para),
          durationSec,
          distanceMeters: durationSec * 4,
          source: 'osrm',
          liveTraffic: false,
          index: 0,
          label: 'Mais rapida',
          congestion: 'LOW',
          trafficDelaySec: null,
        },
      ]);
    }),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
}

function build(
  prisma: PrismaService,
  routing: ReturnType<typeof router>,
  /**
   * O journal de estorno (V2-C05, incremento 9): sem ele, cancelar uma parada
   * de conta paga e `REFUND_SAGA_UNAVAILABLE`. Os outros casos nao o pedem.
   */
  refundsFor?: (bills: BillsService) => RefundIntentService,
) {
  let falhar = false;
  const trilha: Array<{ action: string }> = [];
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn((_tx: unknown, input: { action: string }) => {
      if (falhar && input.action === 'delivery.run.replanned') {
        return Promise.reject(new Error('trilha fora do ar'));
      }
      trilha.push(input);
      return Promise.resolve(undefined);
    }),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  };
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowNegativeStock: true,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      lowStockAlertEnabled: true,
      // A liquidacao do Pix integrado na conta (V2-C05) passa pelas regras
      // reais de `registerPayment`.
      requireOpenCashRegisterForPayments: false,
      allowPartialPayments: true,
      allowOverpayment: false,
      allowCourtesy: false,
      requireCourtesyReason: true,
      serviceFeePercent: 0,
    }),
    // O estorno executado pelo journal (V2-C05) reverte o pagamento na conta.
    getRegionalization: jest.fn((user: JwtPayload) =>
      Promise.resolve({
        tenantId: user.tenantId,
        branchId: user.branchId,
        timeZone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      }),
    ),
  } as unknown as SettingsService;
  const rt = realtime as unknown as RealtimeService;
  const stock = new StockService(prisma, audit, rt, settings);
  const bills = new BillsService(
    prisma,
    audit,
    rt,
    settings,
    stock,
    // A carteira REAL (V2-C05, incremento 9): o estorno executado pelo journal
    // tranca a entrada da carteira na mesma transacao (`lockEntryForCompensation`).
    new CashWalletService(prisma, audit, rt),
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
  const idempotency = new IdempotencyService(prisma);
  const refunds = refundsFor?.(bills);
  const delivery = new DeliveryService(
    prisma,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    rt,
    bills,
    idempotency,
    refunds,
    undefined,
    stock,
    NOOP_DOMAIN_EVENTS,
  );
  // As ocorrencias (4.5): o relato do portal e a correcao do destino (4.6).
  const incidents = new DeliveryIncidentService(prisma, rt, audit);
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-do-replanejamento',
    }),
    audit,
    rt,
    delivery,
    incidents,
  );
  const portal = new CourierLinkPublicController(
    links,
    new IdempotencyService(prisma),
  );
  const replans = new DeliveryRunReplanService(
    prisma,
    routing as never,
    delivery,
    audit,
    idempotency,
  );
  // Por posicao: depois de `receipts` vem `incidents` (4.5) e
  // `receiptCorrections` (6.5), e so entao `replans` (5.5).
  const controller = new DeliveryController(
    delivery,
    undefined,
    links,
    undefined,
    idempotency,
    undefined,
    incidents,
    undefined,
    replans,
  );
  return {
    delivery,
    links,
    portal,
    controller,
    realtime,
    refunds,
    bills,
    falhaNaTrilha: (value: boolean) => {
      falhar = value;
    },
    auditorias: (action: string) =>
      trilha.filter((entry) => entry.action === action),
    eventos: (event: string) =>
      realtime.emitToBranch.mock.calls
        .filter((call: unknown[]) => call[2] === event)
        .map((call: unknown[]) => call[3]),
  };
}

function actor(w: World): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

async function courierRun(
  links: CourierLinkService,
  w: World,
): Promise<CourierRunContext> {
  const issued = await links.issue(actor(w), w.courierId);
  const token = issued.href.slice(issued.href.lastIndexOf('/') + 1);
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await new CourierLinkGuard(
    (links as unknown as { prisma: PrismaService }).prisma,
    guardContext,
  ).canActivate(context);
  return request.courierRun!;
}

async function corrida(
  delivery: DeliveryService,
  w: World,
  runId: string,
): Promise<DeliveryRunDto> {
  const snapshot = await delivery.mapSnapshot(w.tenantId, w.branchId, false);
  const found = snapshot.runs.find((run) => run.id === runId);
  if (!found) throw new Error('corrida fora do painel');
  return found;
}

function linha(prisma: PrismaService, w: World, id: string) {
  return prisma.deliveryOrder.findFirstOrThrow({
    where: { id, tenantId: w.tenantId, branchId: w.branchId },
  });
}

function cabeca(prisma: PrismaService, w: World, runId: string) {
  return prisma.deliveryRun.findFirstOrThrow({
    where: { id: runId, tenantId: w.tenantId, branchId: w.branchId },
  });
}

/** A revisao do portal do entregador do mundo (0 quando nunca subiu). */
async function revisaoDoPortal(prisma: PrismaService, w: World) {
  const row = await prisma.courierPortalRevision.findFirst({
    where: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      courierId: w.courierId,
    },
    select: { revision: true },
  });
  return row?.revision ?? 0;
}

/** Tudo o que o replanejamento NUNCA escreve, por parada. */
async function colunasDeDinheiro(
  prisma: PrismaService,
  w: World,
  ids: string[],
) {
  return prisma.deliveryOrder.findMany({
    where: { tenantId: w.tenantId, branchId: w.branchId, id: { in: ids } },
    select: {
      id: true,
      distanceMeters: true,
      plannedLegMeters: true,
      returnDistanceMeters: true,
      totalTravelMeters: true,
      deliveryFeeCents: true,
      etaMinutes: true,
      promisedAt: true,
      promisedDeadlineAt: true,
      settledAt: true,
      totalCents: true,
      paymentStatus: true,
    },
    orderBy: { id: 'asc' },
  });
}

/**
 * AS TABELAS DE DINHEIRO do tenant, linha a linha (V2-C05 no 5.8): conta,
 * cobranca, estorno, recebimento externo, reversao e movimento de caixa. O
 * replanejamento nao escreve em nenhuma; o estorno de uma parada cancelada e
 * do `cancelDelivery`, antes dele.
 */
async function registrosDeDinheiro(prisma: PrismaService, w: World) {
  const where = { tenantId: w.tenantId };
  const orderBy = { id: 'asc' } as const;
  const [bills, charges, refunds, external, reversals, cash] =
    await Promise.all([
      prisma.bill.findMany({ where, orderBy }),
      prisma.paymentCharge.findMany({ where, orderBy }),
      prisma.refundIntent.findMany({ where, orderBy }),
      prisma.externalPaymentRecord.findMany({ where, orderBy }),
      prisma.paymentReversal.findMany({ where, orderBy }),
      prisma.cashMovement.findMany({ where, orderBy }),
    ]);
  return { bills, charges, refunds, external, reversals, cash };
}

/**
 * V2-C05: a parada ganha pedido e conta QUITADA por um Pix integrado, pelo
 * MESMO caminho da liquidacao de producao (`PaymentChargesService`): a cobranca
 * PAID do PSP ligada a conta e o `registerPayment` real com a chave
 * `payment-charge:<id>`, no caixa aberto. E o unico pagamento que o
 * cancelamento estorna sozinho; dinheiro na porta e estorno do caixa.
 */
async function pagaPorPixIntegrado(
  prisma: PrismaService,
  bills: BillsService,
  w: World,
  deliveryId: string,
) {
  const parada = await linha(prisma, w, deliveryId);
  const totalCents = parada.totalCents;
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId: w.tenantId,
      branchId: w.branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      origin: 'PUBLIC_LINK',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: totalCents,
      totalCents,
    },
  });
  const bill = await prisma.bill.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      orderId,
      channel: 'DELIVERY',
      status: 'PAYMENT_REQUESTED',
      subtotalCents: totalCents,
      totalCents,
      paidCents: 0,
      items: {
        create: {
          nameSnapshot: 'Pedido da parada',
          quantity: 1,
          unitPriceCents: totalCents,
          totalCents,
        },
      },
    },
    select: { id: true },
  });
  const chargeId = randomUUID();
  await prisma.paymentCharge.create({
    data: {
      id: chargeId,
      tenantId: w.tenantId,
      branchId: w.branchId,
      billId: bill.id,
      provider: 'pagseguro',
      providerChargeId: `ORDE_${randomUUID().replaceAll('-', '')}`,
      environment: 'sandbox',
      amountCents: totalCents,
      status: 'PAID',
      paidAt: new Date(),
      createdBy: 'integration-actor',
    },
  });
  await prisma.cashRegister.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
  // A liquidacao: o ator do sistema, o metodo do trilho e a chave da cobranca.
  await bills.registerPayment(
    {
      sub: 'pagseguro-settlement',
      tenantId: w.tenantId,
      branchId: w.branchId,
      email: 'payments@system',
      authVersion: 1,
    },
    bill.id,
    {
      method: 'PIX_ONLINE',
      amountCents: totalCents,
      note: 'Pix online PagSeguro (fixture)',
    } as never,
    `payment-charge:${chargeId}`,
  );
  await prisma.paymentCharge.updateMany({
    where: { id: chargeId, tenantId: w.tenantId, branchId: w.branchId },
    data: { status: 'SETTLED', settledAt: new Date() },
  });
  await prisma.deliveryOrder.updateMany({
    where: { id: deliveryId, tenantId: w.tenantId, branchId: w.branchId },
    data: { orderId },
  });
  return { orderId, billId: bill.id, chargeId, totalCents };
}

/**
 * O PSP do Pix, dublado com estado (o molde de `refund-delivery-cas`): pago
 * ate o estorno, cancelado depois. Registra cada chamada de estorno.
 */
function pixProvider() {
  let refunded = false;
  return {
    enabled: () => true,
    consultCharge: jest.fn(() =>
      Promise.resolve(
        refunded
          ? {
              paid: false,
              providerStatus: 'CANCELED',
              paidChargeId: null,
              canceledChargeId: 'CANC_C05',
              refundedCents: 3_000,
            }
          : {
              paid: true,
              providerStatus: 'PAID',
              paidChargeId: 'PAID_C05',
              canceledChargeId: null,
              refundedCents: 0,
            },
      ),
    ),
    refundPixCharge: jest.fn<
      Promise<{
        providerRefundId: string;
        refundedCents: number;
        status: string;
      }>,
      [{ amountCents?: number; idempotencyKey?: string }]
    >(() => {
      refunded = true;
      return Promise.resolve({
        providerRefundId: 'CANC_C05',
        refundedCents: 3_000,
        status: 'CANCELED',
      });
    }),
  };
}

/** O retrato inteiro das paradas e da corrida (para "banco identico"). */
async function retrato(prisma: PrismaService, w: World, runId: string) {
  const [stops, run, revisions] = await Promise.all([
    prisma.deliveryOrder.findMany({
      where: { tenantId: w.tenantId, branchId: w.branchId },
      orderBy: { id: 'asc' },
    }),
    cabeca(prisma, w, runId),
    prisma.deliveryRunPlanRevision.findMany({
      where: { tenantId: w.tenantId, runId, state: 'APPLIED' },
      orderBy: { revision: 'asc' },
    }),
  ]);
  return JSON.parse(JSON.stringify({ stops, run, revisions })) as unknown;
}

/**
 * Espera `n` sessoes deste banco esperando trava de linha. Um cliente `pg`
 * proprio, fora do Prisma do teste: a pergunta e sobre o servidor, nao sobre
 * dado de tenant.
 */
async function esperaTravados(n: number) {
  const observer = new Client({ connectionString: process.env.DATABASE_URL });
  await observer.connect();
  try {
    for (let i = 0; i < 400; i += 1) {
      const rows = await observer.query<{ waiting: string }>(`
        SELECT count(*)::text AS waiting
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
      `);
      if (Number(rows.rows[0]?.waiting ?? 0) >= n) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`esperava ${n} sessoes travadas`);
  } finally {
    await observer.end();
  }
}

/**
 * Quantas sessoes DESTE banco estao dentro de uma transacao agora (fora a
 * que pergunta). O teste roda em serie (`--runInBand`): o banco e so dele.
 */
async function transacoesAbertas(): Promise<number> {
  const observer = new Client({ connectionString: process.env.DATABASE_URL });
  await observer.connect();
  try {
    const rows = await observer.query<{ open: string }>(`
      SELECT count(*)::text AS open
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND xact_start IS NOT NULL
    `);
    return Number(rows.rows[0]?.open ?? 0);
  } finally {
    await observer.end();
  }
}

/** Espera a condicao valer sem depender do relogio (o `Date` e falso). */
async function esperaAte(condicao: () => boolean) {
  for (let i = 0; i < 2_000; i += 1) {
    if (condicao()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('a condicao nao chegou');
}

/** A derivacao pos-commit, observada: a promessa de cada chamada. */
function capturaDerivacoes(delivery: DeliveryService) {
  const promessas: Array<Promise<ReturnLegOutcome | 'FAILED'>> = [];
  const original = delivery.returnLeg.ensureWithRetry.bind(delivery.returnLeg);
  jest
    .spyOn(delivery.returnLeg, 'ensureWithRetry')
    .mockImplementation((scope) => {
      const promessa = original(scope);
      promessas.push(promessa);
      return promessa;
    });
  return {
    get chamadas() {
      return promessas.length;
    },
    async ultima() {
      for (let i = 0; i < 50 && promessas.length === 0; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      const ultima = promessas.at(-1);
      if (!ultima) throw new Error('nenhuma derivacao pedida');
      return ultima;
    },
  };
}

function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 6;
      if (key === 'NODE_ENV') return 'test';
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key in extra) return extra[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
