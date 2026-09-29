import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import {
  AlertSeverity,
  AlertStatus,
  OrderItemStatus,
  Prisma,
  UnitOfMeasure,
} from '@prisma/client';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { AlertsEngineService } from '../operational-alerts/alerts-engine.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeliveryService } from './delivery.service';
import { physicalPendingAlertInput } from './physical-completion-selector';

jest.setTimeout(90_000);

const TIPO = 'DELIVERY_PHYSICAL_EFFECT_PENDING';
const PRECO = 3_000;
const ATIVOS: AlertStatus[] = [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED];

type Scope = { tenantId: string; branchId: string };

type ScanClaim = Scope & {
  scheduledAt: Date;
  ownerToken: string;
  fence: bigint;
  leaseName: string;
  lockIdentity: string;
};

type EngineInternals = {
  claimBranchScan(
    tenantId: string,
    branchId: string,
    scheduledAt: Date,
  ): Promise<ScanClaim | null>;
  checkDeliveryPhysicalEffectsPending(
    ctx: Scope,
    now: Date,
    claim: ScanClaim,
  ): Promise<void>;
};

/**
 * O ALERTA DA ENTREGA COM EFEITO FISICO PENDENTE, NO POSTGRES DE VERDADE.
 *
 * Dois escritores do MESMO alerta: o nucleo da conclusao fisica (na transacao
 * do fato, quando a regra de estoque recusa a baixa) e a varredura do motor de
 * alertas (que acende o legado e fecha o que deixou de pender). O que se prova:
 *
 *   1. a varredura nao gasta o teto de "recentes" com entregas que ja tem
 *      alerta aberto — uma pendencia nova sempre acende;
 *   2. a varredura so fecha o alerta que ELA reconferiu e viu deixar de
 *      pender — nem os abertos alem do teto de leitura, nem os que a
 *      reconferencia cortaria, nem o que o nucleo commitou no meio;
 *   3. o nucleo e a varredura criando o PRIMEIRO alerta da mesma entrega ao
 *      mesmo tempo terminam com UM alerta ativo e NENHUMA transacao desfeita —
 *      em particular a do nucleo, que carrega o fato e a conclusao.
 *
 * O gate e o proxy sao os de `delivery-run-stock-lock.integration.spec.ts`.
 */
describe('alerta da pendencia fisica: nucleo x varredura (integracao, V3)', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let lockObserver: Client;
  let databaseName: string;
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
    // Dois pools = duas transacoes de verdade ao mesmo tempo.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
    // Uma terceira conexao, crua, so para OLHAR `pg_locks`.
    databaseName = disposableDb;
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    lockObserver = new Client({ connectionString: pgUrl.toString() });
    await lockObserver.connect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Alerta da pendencia fisica',
        slug: `pendencia-fisica-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      const prisma = prismaB;
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.kitchenStation.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await lockObserver.end();
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  // -------------------------------------------------------------------------
  // (1) "recentes" nao se enche de pendencia ja alertada
  // -------------------------------------------------------------------------

  ti(
    'vinte e cinco pendencias permanentes ja alertadas nao escondem a pendencia nova: ela acende',
    async () => {
      const w = await seedBranch(prismaB, tenantId);
      const tresHoras = Date.now() - 3 * 60 * 60_000;
      const permanentes = await seedPendingBulk(prismaB, w, {
        count: 25,
        deliveredAt: (index) => new Date(tresHoras - index * 60_000),
        alerted: true,
      });
      const [nova] = await seedPendingBulk(prismaB, w, {
        count: 1,
        deliveredAt: () => new Date(Date.now() - 60 * 60_000),
        alerted: false,
      });

      await scan(prismaB, w);

      await expect(activeAlerts(prismaB, tenantId, [nova])).resolves.toBe(1);
      // As permanentes continuam abertas: ainda pendem.
      await expect(activeAlerts(prismaB, tenantId, permanentes)).resolves.toBe(
        25,
      );
    },
  );

  // -------------------------------------------------------------------------
  // (2) a varredura so fecha o que reconferiu
  // -------------------------------------------------------------------------

  ti(
    'mais de 500 abertos e 501 a reconferir: nenhum alerta de entrega que AINDA pende e fechado — nem o alem do teto de leitura, nem o que a reconferencia cortaria',
    async () => {
      const w = await seedBranch(prismaB, tenantId);
      const quarentaDias = Date.now() - 40 * 24 * 60 * 60_000;
      // 500 entregas fora da janela de 30 dias, ainda pendentes e alertadas:
      // sao os 500 abertos mais antigos — o teto de leitura inteiro.
      const antigas = await seedPendingBulk(prismaB, w, {
        count: 500,
        deliveredAt: (index) => new Date(quarentaDias + index * 1_000),
        alerted: true,
        alertCreatedAt: (index) => new Date(quarentaDias + index * 1_000),
      });
      // A 501a aberta: ainda pendente, com o alerta mais NOVO — fora do teto
      // de leitura dos abertos.
      const [alemDoTeto] = await seedPendingBulk(prismaB, w, {
        count: 1,
        deliveredAt: () => new Date(quarentaDias + 600_000),
        alerted: true,
      });
      // E uma pendencia recente, sem alerta: a varredura a acende nesta
      // passada, e ela leva a reconferencia a 501 entregas — uma alem do teto
      // de uma consulta do seletor.
      const [recente] = await seedPendingBulk(prismaB, w, {
        count: 1,
        deliveredAt: () => new Date(Date.now() - 60 * 60_000),
        alerted: false,
      });

      await scan(prismaB, w);

      await expect(activeAlerts(prismaB, tenantId, [alemDoTeto])).resolves.toBe(
        1,
      );
      await expect(activeAlerts(prismaB, tenantId, [recente])).resolves.toBe(1);
      await expect(activeAlerts(prismaB, tenantId, antigas)).resolves.toBe(500);
    },
  );

  ti(
    'o alerta que o nucleo commita entre a leitura da varredura e o fechamento NAO e fechado',
    async () => {
      const w = await seedBranch(prismaB, tenantId);
      // A varredura tem o que fechar: um alerta de pendencia que sumiu.
      const sumida = randomUUID();
      await createAlert(prismaB, w, sumida, new Date(Date.now() - 60 * 60_000));
      // Entregue ha 30 s: dentro da carencia, sem alerta — a varredura nao a
      // le. O nucleo e que vai alerta-la, no meio da varredura.
      const [fresca] = await seedPendingBulk(prismaB, w, {
        count: 1,
        deliveredAt: () => new Date(Date.now() - 30_000),
        alerted: false,
      });
      const now = new Date();
      const claim = await claimOrThrow(buildEngine(prismaB), w, now);
      const gate = createGate();
      // A varredura congela na PRIMEIRA transacao de efeito — o fechamento,
      // ja com todas as leituras feitas.
      const engine = buildEngine(gatedTransactions(prismaA, gate));
      const varredura = swallow(
        internals(engine).checkDeliveryPhysicalEffectsPending(
          { tenantId, branchId: w.branchId },
          now,
          claim,
        ),
      );
      await gate.hit;

      // O operador reaplica os efeitos da entrega fresca: o nucleo conclui,
      // esbarra no piso e commita o alerta.
      const nucleo = await swallow(
        buildDelivery(prismaB).applyPhysicalEffects(operator(w), fresca),
      );
      expectNoFailure(nucleo);
      await expect(activeAlerts(prismaB, tenantId, [fresca])).resolves.toBe(1);

      gate.release();
      expectNoFailure(await varredura);
      // O alerta commitado no meio sobreviveu; o da pendencia sumida fechou.
      await expect(activeAlerts(prismaB, tenantId, [fresca])).resolves.toBe(1);
      await expect(activeAlerts(prismaB, tenantId, [sumida])).resolves.toBe(0);
    },
  );

  // -------------------------------------------------------------------------
  // (3) o PRIMEIRO alerta criado pelos dois ao mesmo tempo
  // -------------------------------------------------------------------------

  ti(
    'nucleo x varredura criando o primeiro alerta da mesma entrega (o nucleo cria por ultimo): o nucleo NAO e desfeito e sobra UM alerta ativo',
    async () => {
      const w = await seedBranch(prismaB, tenantId);
      const [legada] = await seedPendingBulk(prismaB, w, {
        count: 1,
        deliveredAt: () => new Date(Date.now() - 60 * 60_000),
        alerted: false,
      });
      const gate = createGate();
      // O nucleo congela no INSERT do alerta: ja concluiu, ja viu a falta de
      // saldo e ja leu "nenhum alerta ativo".
      const nucleoSvc = buildDelivery(
        gatedPrisma(prismaA, gate, 'operationalAlert', 'create'),
      );
      const ladoNucleo = swallow(
        nucleoSvc.applyPhysicalEffects(operator(w), legada),
      );
      await gate.hit;

      const now = new Date();
      const engine = buildEngine(prismaB);
      const claim = await claimOrThrow(engine, w, now);
      const ladoVarredura = swallow(
        internals(engine).checkDeliveryPhysicalEffectsPending(
          { tenantId, branchId: w.branchId },
          now,
          claim,
        ),
      );
      // O que a varredura segura ENQUANTO espera a trava da entrega.
      const travasDaVarredura = await locksOfAdvisoryWaiter(
        lockObserver,
        databaseName,
      );
      const varreduraEsperou = await stillPending(ladoVarredura, 500);
      gate.release();

      const [nucleo, varredura] = await Promise.all([
        ladoNucleo,
        ladoVarredura,
      ]);
      // O fato e a conclusao do nucleo ficaram.
      expectNoFailure(nucleo);
      expectNoFailure(varredura);
      await expect(activeAlerts(prismaB, tenantId, [legada])).resolves.toBe(1);
      await expectCoreCommitted(prismaB, tenantId, legada);
      // CONTENCAO DE VERDADE: a varredura ESPEROU a criacao do nucleo...
      expect(varreduraEsperou).toBe(true);
      // ...na trava da entrega, e SEM segurar linha nenhuma: nem xid proprio
      // (nada escrito nem travado FOR UPDATE), nem trava de tabela — so a
      // propria identidade virtual e a trava de transacao que ela espera.
      expect(travasDaVarredura).toEqual([
        { locktype: 'advisory', granted: false },
        { locktype: 'virtualxid', granted: true },
      ]);
    },
  );

  ti(
    'varredura x nucleo na ordem inversa (a varredura cria por ultimo): ninguem falha e sobra UM alerta ativo',
    async () => {
      const w = await seedBranch(prismaB, tenantId);
      const [legada] = await seedPendingBulk(prismaB, w, {
        count: 1,
        deliveredAt: () => new Date(Date.now() - 60 * 60_000),
        alerted: false,
      });
      const now = new Date();
      const gate = createGate();
      // A varredura congela no INSERT do alerta, depois de ler "nenhum ativo".
      const engine = buildEngine(
        gatedPrisma(prismaA, gate, 'operationalAlert', 'create'),
      );
      const claim = await claimOrThrow(engine, w, now);
      const ladoVarredura = swallow(
        internals(engine).checkDeliveryPhysicalEffectsPending(
          { tenantId, branchId: w.branchId },
          now,
          claim,
        ),
      );
      await gate.hit;

      const ladoNucleo = swallow(
        buildDelivery(prismaB).applyPhysicalEffects(operator(w), legada),
      );
      const nucleoEsperou = await stillPending(ladoNucleo, 1_000);
      gate.release();

      const [varredura, nucleo] = await Promise.all([
        ladoVarredura,
        ladoNucleo,
      ]);
      expectNoFailure(nucleo);
      expectNoFailure(varredura);
      await expect(activeAlerts(prismaB, tenantId, [legada])).resolves.toBe(1);
      await expectCoreCommitted(prismaB, tenantId, legada);
      // CONTENCAO DE VERDADE: o nucleo ESPEROU a criacao da varredura.
      expect(nucleoEsperou).toBe(true);
    },
  );

  async function scan(prisma: PrismaService, w: World) {
    const now = new Date();
    const engine = buildEngine(prisma);
    const claim = await claimOrThrow(engine, w, now);
    await internals(engine).checkDeliveryPhysicalEffectsPending(
      { tenantId, branchId: w.branchId },
      now,
      claim,
    );
  }

  async function claimOrThrow(
    engine: AlertsEngineService,
    w: World,
    now: Date,
  ): Promise<ScanClaim> {
    const claim = await internals(engine).claimBranchScan(
      tenantId,
      w.branchId,
      now,
    );
    if (!claim) throw new Error('Expected integration scan claim');
    return claim;
  }
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type World = Scope & {
  stationId: string;
  productId: string;
  ingredientId: string;
};

function internals(engine: AlertsEngineService): EngineInternals {
  return engine as unknown as EngineInternals;
}

function operator(w: World): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

/** Uma filial com um prato cujo unico insumo esta ZERADO (com piso). */
async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina da Pendencia',
      slug: `pendencia-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
  });
  const ingredientId = randomUUID();
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Insumo sem saldo',
      unit: UnitOfMeasure.UNIT,
      currentStock: new Prisma.Decimal(0),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 100,
    },
  });
  const productId = randomUUID();
  const recipeId = randomUUID();
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Prato sem saldo',
      priceCents: PRECO,
    },
  });
  await prisma.recipe.create({
    data: { id: recipeId, tenantId, branchId, productId },
  });
  await prisma.recipeItem.create({
    data: {
      tenantId,
      branchId,
      recipeId,
      ingredientId,
      quantity: new Prisma.Decimal(1),
    },
  });
  return { tenantId, branchId, stationId, productId, ingredientId };
}

/**
 * Entregas que JA ACONTECERAM (DELIVERED, relatadas pelo motoboy) com o
 * pedido da loja publica ainda PRONTO por dentro: pendentes pelo predicado do
 * seletor. Em lote (`createMany`), porque os tetos que este arquivo prova sao
 * de 25 e de 500 linhas.
 */
async function seedPendingBulk(
  prisma: PrismaService,
  w: World,
  options: {
    count: number;
    deliveredAt: (index: number) => Date;
    alerted: boolean;
    alertCreatedAt?: (index: number) => Date;
  },
): Promise<string[]> {
  const { tenantId, branchId } = w;
  const rows = Array.from({ length: options.count }, (_, index) => ({
    index,
    orderId: randomUUID(),
    itemId: randomUUID(),
    billId: randomUUID(),
    deliveryId: randomUUID(),
    code: `#D-${randomUUID().slice(0, 6)}`,
    deliveredAt: options.deliveredAt(index),
  }));
  await prisma.order.createMany({
    data: rows.map((row) => ({
      id: row.orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY' as const,
      origin: 'PUBLIC_LINK' as const,
      status: 'READY' as const,
      createdBy: 'integration-actor',
      subtotalCents: PRECO,
      totalCents: PRECO,
    })),
  });
  await prisma.orderItem.createMany({
    data: rows.map((row) => ({
      id: row.itemId,
      tenantId,
      branchId,
      orderId: row.orderId,
      productId: w.productId,
      kitchenStationId: w.stationId,
      quantity: 1,
      unitPriceCents: PRECO,
      status: OrderItemStatus.READY,
      stockTimingSnapshot: 'ON_ITEM_DELIVERED' as const,
      recipeSnapshot: [
        {
          ingredientId: w.ingredientId,
          ingredientName: 'Insumo sem saldo',
          quantityPerUnit: '1',
          unitCostCents: 100,
        },
      ],
    })),
  });
  await prisma.bill.createMany({
    data: rows.map((row) => ({
      id: row.billId,
      tenantId,
      branchId,
      orderId: row.orderId,
      channel: 'DELIVERY' as const,
      status: 'OPEN' as const,
      subtotalCents: PRECO,
      totalCents: PRECO,
      paidCents: 0,
    })),
  });
  await prisma.deliveryOrder.createMany({
    data: rows.map((row) => ({
      id: row.deliveryId,
      tenantId,
      branchId,
      orderId: row.orderId,
      code: row.code,
      customerName: 'Cliente',
      addressLine: 'Rua Um, 100',
      latitude: -23.52,
      longitude: -46.63,
      items: [{ name: 'Prato sem saldo', qty: 1 }],
      totalCents: PRECO,
      dispatchedAt: new Date(row.deliveredAt.getTime() - 15 * 60_000),
      status: 'DELIVERED' as const,
      paymentStatus: 'PENDING' as const,
      arrivedAt: row.deliveredAt,
      deliveredAt: row.deliveredAt,
      courierReportedDeliveredAt: row.deliveredAt,
      version: 2,
    })),
  });
  if (options.alerted) {
    await prisma.operationalAlert.createMany({
      data: rows.map((row) => {
        const input = physicalPendingAlertInput(
          { tenantId, branchId },
          { deliveryId: row.deliveryId, orderId: row.orderId, code: row.code },
        );
        return {
          tenantId,
          branchId,
          type: input.type,
          severity: input.severity,
          status: AlertStatus.OPEN,
          title: input.title,
          message: input.message,
          entity: input.entity,
          entityId: input.entityId,
          ...(options.alertCreatedAt
            ? { createdAt: options.alertCreatedAt(row.index) }
            : {}),
        };
      }),
    });
  }
  return rows.map((row) => row.deliveryId);
}

/** Um alerta aberto de uma entrega que nao pende (nem existe). */
async function createAlert(
  prisma: PrismaService,
  w: World,
  deliveryId: string,
  createdAt: Date,
) {
  await prisma.operationalAlert.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      type: TIPO,
      severity: AlertSeverity.CRITICAL,
      status: AlertStatus.OPEN,
      title: 'Entrega concluida com efeito pendente',
      message: 'Pendencia antiga.',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      createdAt,
    },
  });
}

function activeAlerts(
  prisma: PrismaService,
  tenantId: string,
  deliveryIds: string[],
) {
  return prisma.operationalAlert.count({
    where: {
      tenantId,
      type: TIPO,
      entity: 'DeliveryOrder',
      entityId: { in: deliveryIds },
      status: { in: ATIVOS },
    },
  });
}

/** O commit do nucleo: item concluido e a pendencia no journal da entrega. */
async function expectCoreCommitted(
  prisma: PrismaService,
  tenantId: string,
  deliveryId: string,
) {
  const entrega = await prisma.deliveryOrder.findFirstOrThrow({
    where: { id: deliveryId, tenantId },
    select: { orderId: true },
  });
  if (!entrega.orderId) throw new Error('Entrega de fixture sem pedido');
  const item = await prisma.orderItem.findFirstOrThrow({
    where: { tenantId, orderId: entrega.orderId },
    select: { status: true, stockConsumedAt: true },
  });
  expect(item).toEqual({
    status: OrderItemStatus.DELIVERED,
    stockConsumedAt: null,
  });
  await expect(
    prisma.eventStoreEntry.count({
      where: {
        tenantId,
        aggregateType: 'DeliveryOrder',
        aggregateId: deliveryId,
        eventType: 'delivery.physical_effects.pending',
      },
    }),
  ).resolves.toBe(1);
}

function silentAudit(): AuditLogService {
  return {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  } as unknown as AuditLogService;
}

function silentRealtime(): RealtimeService {
  return {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
}

/** O piso LIGADO: insumo sem saldo vira pendencia, nunca estoque negativo. */
function floorSettings(): SettingsService {
  return {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      enableOperationalAlerts: true,
      allowNegativeStock: false,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      lowStockAlertEnabled: true,
    }),
  } as unknown as SettingsService;
}

/** A Central com o nucleo REAL: estoque, journal e alertas de verdade. */
function buildDelivery(prisma: PrismaService): DeliveryService {
  const audit = silentAudit();
  const realtime = silentRealtime();
  const settings = floorSettings();
  return new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    {} as never,
    undefined,
    undefined,
    undefined,
    new StockService(prisma, audit, realtime, settings),
    new DomainEventsService(prisma, configService('')),
    new OperationalAlertsService(prisma, audit, realtime, settings),
  );
}

/** O motor de alertas REAL, com o servico de alertas de verdade. */
function buildEngine(prisma: PrismaService): AlertsEngineService {
  const audit = silentAudit();
  const realtime = silentRealtime();
  const settings = floorSettings();
  return new AlertsEngineService(
    { get: jest.fn() } as unknown as ConfigService,
    prisma,
    settings,
    new OperationalAlertsService(prisma, audit, realtime, settings),
    audit,
    {} as never,
  );
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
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
// Gate de um lado so (o molde de `delivery-run-stock-lock.integration.spec.ts`)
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
  const hit = new Promise<void>((done) => (resolveHit = done));
  const released = new Promise<void>((done) => (resolveRelease = done));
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

type GatedDelegate = Record<string, (args: unknown) => Promise<unknown>>;
type TransactionHandler = (tx: Prisma.TransactionClient) => Promise<unknown>;
type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

function gatedTx(
  tx: Prisma.TransactionClient,
  gate: Gate,
  model: string,
  method: string,
) {
  return new Proxy(tx, {
    get(target, property) {
      if (property !== model) {
        return Reflect.get(target, property, target) as unknown;
      }
      const delegate = Reflect.get(target, property, target) as GatedDelegate;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (innerProperty !== method) {
            return Reflect.get(inner, innerProperty, inner) as unknown;
          }
          return async (args: unknown) => {
            await gate.waitIfArmed();
            return inner[method](args);
          };
        },
      });
    },
  });
}

/** Congela a primeira chamada de `model.method` dentro de uma transacao. */
function gatedPrisma(
  prisma: PrismaService,
  gate: Gate,
  model: string,
  method: string,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return (handler: TransactionHandler, options?: TransactionOptions) =>
        target.$transaction(
          (tx) => handler(gatedTx(tx, gate, model, method)),
          options,
        );
    },
  });
}

/** Congela a primeira TRANSACAO aberta (antes de abri-la). */
function gatedTransactions(prisma: PrismaService, gate: Gate): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return async (
        handler: TransactionHandler,
        options?: TransactionOptions,
      ) => {
        await gate.waitIfArmed();
        return target.$transaction(handler, options);
      };
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

/** Falha com a mensagem real — e grita se for um 40P01. */
function expectNoFailure(result: unknown) {
  if (result instanceof Error) {
    expect(result.message).not.toMatch(/deadlock|40P01/i);
    throw result;
  }
}

/**
 * As travas do backend que esta ESPERANDO uma trava de transacao (advisory)
 * neste banco — `null` se ninguem chegou a esperar em ~1,5 s. Ordenadas, sem
 * pid nem oid, para a assercao ler o que importa: que tipo de trava e se foi
 * concedida.
 */
async function locksOfAdvisoryWaiter(
  client: Client,
  databaseName: string,
): Promise<Array<{ locktype: string; granted: boolean }> | null> {
  for (let attempt = 0; attempt < 75; attempt += 1) {
    const result = await client.query<{ locktype: string; granted: boolean }>(
      `SELECT l.locktype, l.granted
       FROM pg_locks l
       WHERE l.pid = (
         SELECT w.pid FROM pg_locks w
         WHERE w.locktype = 'advisory'
           AND w.granted = false
           AND w.database = (SELECT oid FROM pg_database WHERE datname = $1)
         LIMIT 1
       )
       ORDER BY l.locktype, l.granted`,
      [databaseName],
    );
    if (result.rows.length > 0) return result.rows;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

/** O outro lado ainda nao terminou depois de `ms`? (contencao de verdade) */
async function stillPending(
  promise: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  const pending = Symbol('pending');
  const result = await Promise.race([
    promise.then(
      () => 'settled',
      () => 'settled',
    ),
    new Promise<symbol>((done) => setTimeout(() => done(pending), ms)),
  ]);
  return result === pending;
}
