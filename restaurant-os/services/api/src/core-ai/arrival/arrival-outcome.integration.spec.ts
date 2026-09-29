import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma, UnitOfMeasure } from '@prisma/client';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/auth.types';
import { BillsService } from '../../bills/bills.service';
import type { CashWalletService } from '../../cash-registers/cash-wallet.service';
import { PrismaService } from '../../database/prisma.service';
import {
  CourierLinkGuard,
  type CourierRunRequest,
} from '../../delivery/courier-link.guard';
import { CourierLinkService } from '../../delivery/courier-link.service';
import { DeliveryRunService } from '../../delivery/delivery-run.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { SinapsePlanDispatchService } from '../../delivery/sinapse-plan-dispatch.service';
import { DomainEventsService } from '../../domain-events/domain-events.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { StockService } from '../../inventory/stock.service';
import { OperationalAlertsService } from '../../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../../realtime/realtime.service';
import type { SettingsService } from '../../settings/settings.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../../testing/tenant-integration-harness';
import { ArrivalDataService } from './arrival-data.service';
import {
  OUTCOME_FINAL_AFTER_MS,
  OUTCOME_MIN_AGE_MS,
  type OutcomeStop,
} from './arrival-outcome';
import {
  ArrivalOutcomeService,
  type ArrivalOutcomeCandidate,
} from './arrival-outcome.service';
import { SINAPSE_ARRIVAL_DECISION_TYPE } from './arrival-plan-application';
import { ArrivalService, SINAPSE_ARRIVAL_MODE_ENV } from './arrival.service';

jest.setTimeout(120_000);

const ORIGIN = 'https://pedir.mawall.test';
const SEGREDO = 'segredo-de-teste-do-resultado-da-sinapse';
const MINUTE = 60_000;

/**
 * O RESULTADO DA SUGESTAO DE SAIDA CONTRA O POSTGRES DE VERDADE (Entregas V3
 * 8.8, V3-AI10).
 *
 * Os fatos nascem pelos comandos canonicos: a aplicacao do plano (8.7), o
 * "Entreguei" e o "Voltei" do link do entregador (a conclusao fisica do
 * incremento 2), o Recolher, a resposta "Agora nao", o cancelamento e o
 * despacho manual. O avaliador le so o banco, e o que ele escreve:
 *
 *  - a entrega pela hora do "Entreguei" (`courier_report`), a volta do
 *    Recolher como teto (`collect_upper_bound`), FINAL quando tudo terminou;
 *  - rodar de novo nao escreve nada (mesma revisao);
 *  - a parada cancelada e ausencia (`CANCELLED`), nunca visita;
 *  - a sugestao ignorada vira NOT_DISPATCHED e, fechada, um fato atrasado
 *    (o despacho manual que veio depois) revisa a linha uma vez;
 *  - dois avaliadores ao mesmo tempo escrevem uma linha so;
 *  - a baixa legada sem relato e `PHYSICAL_TIME_UNKNOWN`;
 *  - decisao fora do escopo (ninguem respondeu, nada saiu) nao ganha linha.
 *
 * O ENUMERADOR de todas as filiais roda em escopo de sistema no job. Aqui o
 * caso inteiro fica no TenantScope da fixture, e o enumerador e trocado pelo
 * mesmo recorte com o tenant literal (o molde de
 * `outcome-feedback.integration.spec.ts`); o escopo do projeto (respondida,
 * aplicada ou em vigor numa saida) e conferido tambem na avaliacao de cada
 * decisao, e e isso que os casos exercitam.
 */
describe('Sinapse: o resultado da sugestao de saida (integracao, Entregas V3 8.8)', () => {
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
        name: 'Resultado da Sinapse',
        slug: `resultado-sinapse-${randomUUID()}`,
      },
    });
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
      await prisma.sinapseArrivalOutcome.deleteMany({ where: { tenantId } });
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRunPlanRevision.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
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
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      // O tenant fica: o livro de flags (8.3) e so de acrescimo, e o banco e
      // descartavel.
    });
  });

  afterAll(async () => {
    await Promise.all([prisma.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'AI10: aplicada, "Entreguei" pelo link, "Voltei" e Recolher — entrega pela hora do relato, volta como teto, FINAL; rodar de novo nao escreve',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ASSIST');
      const a = await seedStop(prisma, f, {});
      const b = await seedStop(prisma, f, { lat: -23.545 });
      const s = services(prisma);
      const decision = await decide(s, f);
      const applied = await s.apply.dispatch(
        operador(f),
        decision.decisionId,
        {
          planId: decision.planId,
          courierId: f.courierId,
          stopIds: decision.stopIds,
        },
        `aplicar-${randomUUID()}`,
      );
      const run = await courierRun(s.links, f);
      const entregueA = new Date();
      await s.links.reportDelivered(run, a.id, entregueA);
      const entregueB = new Date(entregueA.getTime() + 1_000);
      await s.links.reportDelivered(run, b.id, entregueB);
      const voltei = new Date(entregueB.getTime() + 1_000);
      await s.links.reportReturn(run, voltei);
      const visto = await s.runs.readRun(tenantId, f.branchId, applied.runId);
      await s.runs.collect(
        tenantId,
        f.branchId,
        applied.runId,
        {
          summaryVersion: visto.collect.summaryVersion,
          expectedCashCents: visto.collect.expectedCashCents,
        },
        operador(f),
        `recolher-${randomUUID()}`,
        visto.version,
      );

      const now = afterMinAge();
      const first = await scopedOutcomes(prisma, tenantId).evaluatePending(now);
      expect(first).toMatchObject({ written: 1, finalized: 1, failed: 0 });

      const row = await prisma.sinapseArrivalOutcome.findFirstOrThrow({
        where: {
          tenantId,
          branchId: f.branchId,
          decisionId: decision.decisionId,
        },
      });
      expect(row).toMatchObject({
        followed: 'APPLIED',
        runId: applied.runId,
        status: 'FINAL',
        finalReason: 'RUN_COMPLETED',
        revision: 1,
      });
      const stops = row.stops as unknown as OutcomeStop[];
      const stopA = stops.find((item) => item.id === a.id)!;
      expect(stopA).toMatchObject({
        observed: { deliveredAt: entregueA.toISOString() },
        basis: {
          ready: 'ticket',
          departed: 'run',
          delivered: 'courier_report',
        },
        absent: null,
        terminal: true,
      });
      // Sem "Cheguei", a chegada e a porta do "Entreguei" (o link carimba).
      expect(stopA.observed.arrivedAt).toBe(entregueA.toISOString());
      const recolhida = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: applied.runId, tenantId, branchId: f.branchId },
        select: { returnedAt: true, courierReportedReturnAt: true },
      });
      expect(row.run).toMatchObject({
        actual: { runId: applied.runId, courierId: f.courierId },
        return: {
          reportedAt: recolhida.courierReportedReturnAt?.toISOString(),
          reportedBasis: 'reported',
          returnedAt: recolhida.returnedAt?.toISOString(),
          returnedBasis: 'collect_upper_bound',
        },
      });
      // O espelho no registro da decisao: a mesma revisao, so numeros.
      const record = await decisionData(prisma, f, decision.decisionId);
      expect(record.outcome).toMatchObject({
        followed: 'APPLIED',
        revision: 1,
        finalReason: 'RUN_COMPLETED',
        metrics: { stopsDelivered: 2, stopsPhysicalUnknown: 0 },
      });
      expect(record.application).toMatchObject({ runId: applied.runId });

      // DE NOVO: os mesmos fatos, nenhuma escrita.
      const again = await scopedOutcomes(prisma, tenantId).evaluatePending(
        new Date(now.getTime() + MINUTE),
      );
      expect(again).toMatchObject({ written: 0, unchanged: 1, failed: 0 });
      const same = await prisma.sinapseArrivalOutcome.findFirstOrThrow({
        where: {
          tenantId,
          branchId: f.branchId,
          decisionId: decision.decisionId,
        },
      });
      expect(same.revision).toBe(1);
      expect(same.updatedAt).toEqual(row.updatedAt);
      expect(
        await prisma.sinapseArrivalOutcome.count({
          where: { tenantId, branchId: f.branchId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'AI10: "Agora nao" e cancelamento — a cancelada e ausencia, NOT_DISPATCHED fecha em 6 h, e o despacho manual que veio depois revisa uma vez',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ASSIST');
      const a = await seedStop(prisma, f, {});
      const b = await seedStop(prisma, f, { lat: -23.545 });
      const s = services(prisma);
      const decision = await decide(s, f);
      await s.arrival.recordAction(
        tenantId,
        f.branchId,
        decision.decisionId,
        'IGNORED',
        undefined,
        'operador-integration',
      );
      await s.delivery.cancelDelivery(
        tenantId,
        f.branchId,
        b.id,
        { reason: 'cliente desistiu' },
        'operador-integration',
      );
      const outcomes = scopedOutcomes(prisma, tenantId);

      await outcomes.evaluatePending(afterMinAge());
      const open = await outcomeOf(prisma, f, decision.decisionId);
      expect(open).toMatchObject({
        followed: 'NOT_DISPATCHED',
        status: 'OPEN',
        revision: 1,
        finalReason: null,
      });
      const absent = (row: typeof open) =>
        Object.fromEntries(
          (row.stops as unknown as OutcomeStop[]).map((item) => [
            item.id,
            item.absent,
          ]),
        );
      expect(absent(open)).toEqual({
        [a.id]: 'NOT_DISPATCHED',
        [b.id]: 'CANCELLED',
      });

      // Seis horas depois: FINAL, com o motivo.
      const later = new Date(Date.now() + OUTCOME_FINAL_AFTER_MS + MINUTE);
      await outcomes.evaluatePending(later);
      const closed = await outcomeOf(prisma, f, decision.decisionId);
      expect(closed).toMatchObject({
        status: 'FINAL',
        finalReason: 'NOT_DISPATCHED',
        revision: 2,
      });
      expect(closed.finalizedAt).not.toBeNull();
      await outcomes.evaluatePending(later);
      expect((await outcomeOf(prisma, f, decision.decisionId)).revision).toBe(
        2,
      );

      // O FATO ATRASADO: A sai depois, pelo despacho manual, sem B.
      await s.delivery.assign(tenantId, f.branchId, a.id, f.courierId);
      await s.delivery.dispatch(tenantId, f.branchId, a.id);
      await outcomes.evaluatePending(later);
      const revised = await outcomeOf(prisma, f, decision.decisionId);
      expect(revised).toMatchObject({
        followed: 'MANUAL_DIFFERENT',
        status: 'FINAL',
        finalReason: 'WINDOW_ELAPSED',
        revision: 3,
      });
      // A primeira vez que fechou continua sendo a hora do fechamento.
      expect(revised.finalizedAt).toEqual(closed.finalizedAt);
      expect(absent(revised)[b.id]).toBe('CANCELLED');
      await outcomes.evaluatePending(later);
      expect((await outcomeOf(prisma, f, decision.decisionId)).revision).toBe(
        3,
      );
      const record = await decisionData(prisma, f, decision.decisionId);
      expect(record).toMatchObject({
        operatorAction: 'IGNORED',
        outcome: { followed: 'MANUAL_DIFFERENT', revision: 3 },
      });
    },
  );

  ti(
    'AI10: dois avaliadores ao mesmo tempo sobre a mesma decisao — uma linha, uma escrita',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ASSIST');
      await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const s = services(prisma);
      const decision = await decide(s, f);
      await s.apply.dispatch(
        operador(f),
        decision.decisionId,
        {
          planId: decision.planId,
          courierId: f.courierId,
          stopIds: decision.stopIds,
        },
        `aplicar-${randomUUID()}`,
      );
      const now = afterMinAge();
      const [one, two] = await Promise.all([
        scopedOutcomes(prisma, tenantId).evaluatePending(now),
        scopedOutcomes(prismaB, tenantId).evaluatePending(now),
      ]);
      expect(one.failed + two.failed).toBe(0);
      expect(one.written + two.written).toBe(1);
      const rows = await prisma.sinapseArrivalOutcome.findMany({
        where: { tenantId, branchId: f.branchId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        followed: 'APPLIED',
        status: 'OPEN',
        revision: 1,
      });
    },
  );

  ti(
    'AI10: a baixa legada sem "Entreguei" nao vira hora de entrega — PHYSICAL_TIME_UNKNOWN; o Recolher nunca e entrega',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ASSIST');
      const a = await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      const s = services(prisma);
      const decision = await decide(s, f);
      await s.apply.dispatch(
        operador(f),
        decision.decisionId,
        {
          planId: decision.planId,
          courierId: f.courierId,
          stopIds: decision.stopIds,
        },
        `aplicar-${randomUUID()}`,
      );
      // A LINHA COMO A BAIXA ANTIGA A DEIXAVA (legado anterior ao inc. 2):
      // DELIVERED sem relato do entregador, com a hora da baixa em
      // `deliveredAt`, `arrivedAt` e `settledAt`.
      const baixa = new Date();
      await prisma.deliveryOrder.updateMany({
        where: { id: a.id, tenantId, branchId: f.branchId },
        data: {
          status: 'DELIVERED',
          deliveredAt: baixa,
          arrivedAt: baixa,
          settledAt: baixa,
        },
      });
      await scopedOutcomes(prisma, tenantId).evaluatePending(afterMinAge());
      const row = await outcomeOf(prisma, f, decision.decisionId);
      const stopA = (row.stops as unknown as OutcomeStop[]).find(
        (item) => item.id === a.id,
      )!;
      expect(stopA).toMatchObject({
        observed: { deliveredAt: null, arrivedAt: null },
        basis: { delivered: null, arrived: null },
        absent: 'PHYSICAL_TIME_UNKNOWN',
        terminal: true,
        arriveErrorSec: null,
      });
      expect(row.metrics).toMatchObject({
        stopsDelivered: 0,
        stopsPhysicalUnknown: 1,
      });
    },
  );

  ti(
    'AI10 (escopo): em OBSERVE, a decisao EM VIGOR no despacho manual entra; a que ninguem seguiu e nada saiu nao ganha linha',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'OBSERVE');
      const a = await seedStop(prisma, f, {});
      const s = services(prisma, 'OBSERVE');
      // Em OBSERVE a doca nao ve a sugestao, mas a decisao e registrada.
      const observed = await s.arrival.departures(
        tenantId,
        f.branchId,
        new Date(),
      );
      expect(observed.suggestion).toBeNull();
      const quiet = {
        decisionId: await latestDecisionBefore(prisma, f, new Date()),
      };
      // Uma decisao que ninguem respondeu e sem saida nenhuma: fora.
      await s.outcomes.evaluatePending(afterMinAge());
      expect(
        await prisma.sinapseArrivalOutcome.count({
          where: { tenantId, branchId: f.branchId },
        }),
      ).toBe(0);
      // O operador despacha a mesma parada, pelo caminho de sempre, dentro da
      // validade da decisao: ela estava em vigor.
      await s.delivery.assign(tenantId, f.branchId, a.id, f.courierId);
      await s.delivery.dispatch(tenantId, f.branchId, a.id);
      const inForce = await latestDecisionBefore(prisma, f, new Date());
      await scopedOutcomes(prisma, tenantId).evaluatePending(afterMinAge());
      const rows = await prisma.sinapseArrivalOutcome.findMany({
        where: { tenantId, branchId: f.branchId },
        select: { decisionId: true, followed: true, status: true },
      });
      expect(rows).toHaveLength(1);
      const [only] = rows;
      expect(only.decisionId).toBe(inForce);
      expect(['MANUAL_SAME', 'MANUAL_DIFFERENT']).toContain(only.followed);
      expect(only.status).toBe('OPEN');
      // A decisao em vigor e a ultima antes do despacho: a primeira, se
      // houve outra depois dela (o retrato mudou com a atribuicao), fica fora.
      if (inForce !== quiet.decisionId) {
        expect(rows.map((row) => row.decisionId)).not.toContain(
          quiet.decisionId,
        );
      }
    },
  );

  ti(
    'AI10 (leitura): o resumo da filial e so agregado — seguido, erros por base, P80 e ausencias; nenhuma linha, nenhuma outra filial',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ASSIST');
      const other = await seedBranch(prisma, tenantId, 'ASSIST');
      await seedStop(prisma, f, {});
      await seedStop(prisma, f, { lat: -23.545 });
      await seedStop(prisma, other, {});
      const s = services(prisma);
      const decision = await decide(s, f);
      await s.apply.dispatch(
        operador(f),
        decision.decisionId,
        {
          planId: decision.planId,
          courierId: f.courierId,
          stopIds: decision.stopIds,
        },
        `aplicar-${randomUUID()}`,
      );
      const ignored = await decide(s, other);
      await s.arrival.recordAction(
        tenantId,
        other.branchId,
        ignored.decisionId,
        'IGNORED',
        undefined,
        'operador-integration',
      );
      await scopedOutcomes(prisma, tenantId).evaluatePending(afterMinAge());
      const summary = await s.outcomes.summary(tenantId, f.branchId, {});
      expect(summary).toMatchObject({
        decisions: 1,
        final: 0,
        open: 1,
        followed: { APPLIED: 1, NOT_DISPATCHED: 0 },
        stops: { total: 2, deliveredWithPhysicalTime: 0 },
        truncated: false,
      });
      expect(summary.readyErrorByBasis.observed.n).toBe(2);
      // So agregados: nenhum id de decisao, parada ou corrida no corpo.
      const body = JSON.stringify(summary);
      expect(body).not.toContain(decision.decisionId);
      for (const id of decision.stopIds) expect(body).not.toContain(id);
      await expect(
        s.outcomes.summary(tenantId, f.branchId, { from: 'ontem' }),
      ).rejects.toMatchObject({
        response: { code: 'SINAPSE_OUTCOME_RANGE_INVALID' },
      });
      await expect(
        s.outcomes.summary(tenantId, f.branchId, {
          from: '2026-01-01T00:00:00Z',
          to: '2026-03-01T00:00:00Z',
        }),
      ).rejects.toMatchObject({
        response: { code: 'SINAPSE_OUTCOME_RANGE_TOO_WIDE' },
      });
    },
  );

  // -----------------------------------------------------------------------
  // Apoio
  // -----------------------------------------------------------------------

  function afterMinAge() {
    return new Date(Date.now() + OUTCOME_MIN_AGE_MS + MINUTE);
  }

  async function decide(
    s: ReturnType<typeof services>,
    f: Branch,
  ): Promise<{ decisionId: string; planId: string; stopIds: string[] }> {
    const result = await s.arrival.departures(tenantId, f.branchId, new Date());
    if (!result.plan || !result.decisionId || !result.suggestion) {
      throw new Error(`sem plano: ${JSON.stringify(result.missing)}`);
    }
    return {
      decisionId: result.decisionId,
      planId: result.plan.id,
      stopIds: result.suggestion.stopIds,
    };
  }

  function services(
    client: PrismaService,
    mode: 'ASSIST' | 'OBSERVE' = 'ASSIST',
  ) {
    const audit = buildAudit() as unknown as AuditLogService;
    const settings = {
      ensureBranchSettings: jest.fn().mockResolvedValue({
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_ITEM_DELIVERED',
        lowStockAlertEnabled: true,
      }),
    } as unknown as SettingsService;
    const idempotency = new IdempotencyService(client);
    const domainEvents = new DomainEventsService(
      client,
      configService(process.env.DATABASE_URL ?? ''),
    );
    const stock = new StockService(client, audit, realtimeStub, settings);
    const alerts = new OperationalAlertsService(
      client,
      audit,
      realtimeStub,
      settings,
    );
    const bills = new BillsService(
      client,
      audit,
      realtimeStub,
      {
        ensureBranchSettings: jest.fn().mockResolvedValue({}),
      } as unknown as SettingsService,
      stock,
      { holdWithin: jest.fn() } as unknown as CashWalletService,
      domainEvents,
      idempotency,
    );
    const delivery = new DeliveryService(
      client,
      keyedRouting() as never,
      {} as never,
      {} as never,
      {} as never,
      audit,
      realtimeStub,
      bills,
      idempotency,
      undefined,
      undefined,
      stock,
      domainEvents,
      alerts,
    );
    const links = new CourierLinkService(
      client,
      configService(process.env.DATABASE_URL ?? '', {
        PUBLIC_STORE_ORIGIN: ORIGIN,
        PUBLIC_STORE_TOKEN_SECRET: SEGREDO,
      }),
      audit,
      realtimeStub,
      delivery,
    );
    const runs = new DeliveryRunService(
      client,
      delivery,
      audit,
      realtimeStub,
      idempotency,
    );
    const arrival = new ArrivalService(
      client,
      new ArrivalDataService(client),
      modeConfig(mode),
    );
    const apply = new SinapsePlanDispatchService(
      client,
      delivery,
      audit,
      modeConfig(mode),
      idempotency,
    );
    return {
      delivery,
      links,
      runs,
      arrival,
      apply,
      outcomes: scopedOutcomes(client, tenantId),
    };
  }

  async function courierRun(links: CourierLinkService, f: Branch) {
    const issued = await links.issue(operador(f), f.courierId);
    const guard = new CourierLinkGuard(prisma, harness.tenantContext);
    const request = {
      params: { token: issued.href.slice(issued.href.lastIndexOf('/') + 1) },
    } as unknown as CourierRunRequest;
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    await guard.canActivate(context);
    return request.courierRun!;
  }
});

/**
 * O enumerador com o tenant literal: o mesmo recorte do job (tipo da decisao,
 * idade minima), sem o OR do escopo — o escopo e conferido por decisao.
 */
function scopedOutcomes(
  client: PrismaService,
  tenantId: string,
): ArrivalOutcomeService {
  const service = new ArrivalOutcomeService(client);
  service.candidates = (now: Date) =>
    client.$queryRaw<ArrivalOutcomeCandidate[]>`
      SELECT "id", "tenantId", "branchId", "createdAt", "decisionData"
      FROM "AiDecisionLog"
      WHERE "tenantId" = ${tenantId}
        AND "decisionType" = ${SINAPSE_ARRIVAL_DECISION_TYPE}
        AND "createdAt" <= ${new Date(now.getTime() - OUTCOME_MIN_AGE_MS)}
      ORDER BY "createdAt" ASC, "id" ASC
      LIMIT 200
    `;
  return service;
}

// ---------------------------------------------------------------------------
// Semeadura
// ---------------------------------------------------------------------------

type Branch = {
  tenantId: string;
  branchId: string;
  courierId: string;
  stationId: string;
  ingredientId: string;
};

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  mode: 'ASSIST' | 'OBSERVE',
): Promise<Branch> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina do Resultado',
      slug: `resultado-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  await prisma.sinapseArrivalBranchConfig.create({
    data: { tenantId, branchId, mode },
  });
  const station = await prisma.kitchenStation.create({
    data: { tenantId, branchId, name: 'Forno' },
    select: { id: true },
  });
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
  const courier = await prisma.courier.create({
    data: {
      tenantId,
      branchId,
      name: 'Joao da moto',
      status: 'AVAILABLE',
      isActive: true,
    },
    select: { id: true },
  });
  return {
    tenantId,
    branchId,
    courierId: courier.id,
    stationId: station.id,
    ingredientId: ingredient.id,
  };
}

/** Pedido PRONTO (comanda READY com hora): prontidao observada. */
async function seedStop(
  prisma: PrismaService,
  f: Branch,
  options: { lat?: number },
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
      createdAt: new Date(now - 20 * MINUTE),
      status: 'READY',
      startedAt: new Date(now - 15 * MINUTE),
      readyAt: new Date(now - 3 * MINUTE),
    },
  });
  const delivery = await prisma.deliveryOrder.create({
    data: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      orderId: order.id,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente da parada',
      addressLine: 'Rua das Paradas, 10',
      latitude: options.lat ?? -23.552,
      longitude: -46.632,
      items: [{ name: 'Pizza', qty: 1 }],
      totalCents: 5_000,
      status: 'PENDING',
      // Pago no link: o Recolher nao tem o que receber.
      paymentStatus: 'PREPAID',
      promisedDeadlineAt: new Date(now + 40 * MINUTE),
    },
    select: { id: true },
  });
  return { id: delivery.id, orderId: order.id };
}

async function outcomeOf(prisma: PrismaService, f: Branch, decisionId: string) {
  return prisma.sinapseArrivalOutcome.findFirstOrThrow({
    where: { tenantId: f.tenantId, branchId: f.branchId, decisionId },
  });
}

async function decisionData(
  prisma: PrismaService,
  f: Branch,
  decisionId: string,
) {
  const row = await prisma.aiDecisionLog.findFirstOrThrow({
    where: { id: decisionId, tenantId: f.tenantId, branchId: f.branchId },
    select: { decisionData: true },
  });
  return row.decisionData as Record<string, unknown> & {
    outcome?: Record<string, unknown>;
    application?: Record<string, unknown>;
  };
}

/** A ultima decisao da filial ate `at`: a que estava em vigor. */
async function latestDecisionBefore(
  prisma: PrismaService,
  f: Branch,
  at: Date,
): Promise<string> {
  const row = await prisma.aiDecisionLog.findFirstOrThrow({
    where: {
      tenantId: f.tenantId,
      branchId: f.branchId,
      decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
      createdAt: { lte: at },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  return row.id;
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

function modeConfig(mode: 'ASSIST' | 'OBSERVE'): ConfigService {
  return {
    get: jest.fn((key: string) =>
      key === SINAPSE_ARRIVAL_MODE_ENV ? mode : undefined,
    ),
  } as unknown as ConfigService;
}

function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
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
