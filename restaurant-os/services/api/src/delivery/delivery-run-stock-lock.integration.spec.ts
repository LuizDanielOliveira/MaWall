import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
} from '@prisma/client';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeliveryRunService } from './delivery-run.service';
import type { CollectDeliveryRunDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';

jest.setTimeout(90_000);

const ESTOQUE_INICIAL = 10;

/**
 * R1-4 — DOIS RECOLHIMENTOS COM INGREDIENTES CRUZADOS, AO MESMO TEMPO, CONTRA
 * O POSTGRES DE VERDADE.
 *
 * Corrida 1: parada 1 leva o prato de Y, parada 2 o prato de X. Corrida 2: a
 * ordem inversa (X, depois Y). Cada parada baixa o estoque do SEU pedido na
 * baixa (ON_ITEM_DELIVERED da loja publica). Parada a parada, a corrida 1
 * trava Y e depois quer X; a corrida 2 trava X e depois quer Y — o ciclo que
 * o Postgres resolve matando uma das duas (40P01).
 *
 * O gate congela a corrida 1 na PRIMEIRA escrita de movimento de estoque
 * (depois de ela ja ter travado o ingrediente da parada 1) e deixa a corrida
 * 2 correr inteira nesse intervalo; entao solta. Sem a pre-trava global, a
 * corrida 2 fica esperando Y e a corrida 1, solta, pede X: deadlock
 * deterministico. Com a pre-trava, a corrida 1 ja segura X e Y antes da
 * primeira baixa; a corrida 2 espera em X e passa quando a 1 commita. As duas
 * terminam, e cada item baixa UMA vez.
 */
describe('recolhimentos concorrentes com ingredientes cruzados (integracao)', () => {
  let prismaA: PrismaService;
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
    // Dois pools = duas transacoes de verdade ao mesmo tempo.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Run stock lock tenant',
        slug: `run-stock-lock-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    // O recibo da corrida (Entregas V3 6.1) e so de acrescimo e RESTRICT para
    // a corrida: sai antes dela, pelo atalho que so existe no banco descartavel.
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      const prisma = prismaB;
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'as duas corridas terminam (sem 40P01), cada item baixa UMA vez e o saldo bate com o razao',
    async () => {
      const f = await seed(prismaB, tenantId);
      const gate = createGate();
      // A corrida 1 roda pelo pool A, com o gate na primeira escrita de
      // movimento de estoque; a corrida 2 pelo pool B, sem gate.
      const one = buildServices(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
        prismaA,
      );
      const two = buildServices(prismaB, prismaB);

      const vistaUm = await one.runs.readRun(tenantId, f.branchId, f.runOne);
      const vistaDois = await two.runs.readRun(tenantId, f.branchId, f.runTwo);
      expect(vistaUm.collect.eligible).toBe(true);
      expect(vistaDois.collect.eligible).toBe(true);

      const ladoUm = swallow(
        one.runs.collect(
          tenantId,
          f.branchId,
          f.runOne,
          corpo(vistaUm),
          actor(f),
          `recolhe-um-${randomUUID()}`,
          vistaUm.version,
        ),
      );
      // A corrida 1 ja travou o insumo da parada 1 (e, com a correcao,
      // TODOS os da corrida) e congelou antes de gravar o movimento.
      await gate.hit;

      const ladoDois = swallow(
        two.runs.collect(
          tenantId,
          f.branchId,
          f.runTwo,
          corpo(vistaDois),
          actor(f),
          `recolhe-dois-${randomUUID()}`,
          vistaDois.version,
        ),
      );
      await settledWithin(ladoDois, 1_000);
      gate.release();

      const [resultadoUm, resultadoDois] = await Promise.all([
        ladoUm,
        ladoDois,
      ]);
      expectNoFailure(resultadoUm);
      expectNoFailure(resultadoDois);
      expect(resultadoUm).toMatchObject({
        settlement: 'SETTLED',
        closed: true,
      });
      expect(resultadoDois).toMatchObject({
        settlement: 'SETTLED',
        closed: true,
      });

      // UM movimento de venda por item, nem zero nem dois.
      const movimentos = await prismaB.stockMovement.findMany({
        where: {
          tenantId,
          branchId: f.branchId,
          type: StockMovementType.SALE_CONSUMPTION,
        },
        select: { referenceId: true, ingredientId: true, quantity: true },
      });
      expect(movimentos.map((m) => m.referenceId).sort()).toEqual(
        [...f.orderItemIds].sort(),
      );
      const itens = await prismaB.orderItem.findMany({
        where: { tenantId, branchId: f.branchId },
        select: { stockConsumedAt: true },
      });
      expect(itens).toHaveLength(4);
      expect(itens.every((item) => item.stockConsumedAt !== null)).toBe(true);

      // Cada insumo saiu duas vezes (um prato de cada corrida), e o saldo e o
      // razao contam a mesma historia.
      for (const ingredientId of [f.ingredientX, f.ingredientY]) {
        const ingrediente = await prismaB.ingredient.findFirstOrThrow({
          where: { id: ingredientId, tenantId },
        });
        expect(Number(ingrediente.currentStock)).toBe(ESTOQUE_INICIAL - 2);
        const razao = movimentos
          .filter((m) => m.ingredientId === ingredientId)
          .reduce((soma, m) => soma + Number(m.quantity), 0);
        expect(Number(ingrediente.currentStock)).toBe(ESTOQUE_INICIAL + razao);
      }
    },
  );
});

type Fixture = {
  tenantId: string;
  branchId: string;
  runOne: string;
  runTwo: string;
  ingredientX: string;
  ingredientY: string;
  orderItemIds: string[];
};

function actor(f: Fixture): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: f.tenantId,
    branchId: f.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

function corpo(visto: {
  collect: { summaryVersion: string; expectedCashCents: number | null };
}): CollectDeliveryRunDto {
  return {
    summaryVersion: visto.collect.summaryVersion,
    expectedCashCents: visto.collect.expectedCashCents,
  };
}

function buildServices(runPrisma: PrismaService, prisma: PrismaService) {
  const audit = {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
  const realtime = { emitToBranch: jest.fn(), emitToSession: jest.fn() };
  // O ESTOQUE DE VERDADE: e ele que trava e baixa os ingredientes.
  const stock = new StockService(
    prisma,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({
        allowNegativeStock: true,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      }),
    } as unknown as SettingsService,
  );
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    billsService(prisma),
    new IdempotencyService(prisma),
    undefined,
    undefined,
    stock,
    NOOP_DOMAIN_EVENTS,
  );
  const runs = new DeliveryRunService(
    runPrisma,
    delivery,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    new IdempotencyService(prisma),
  );
  return { delivery, runs };
}

function billsService(prisma: PrismaService) {
  // O fechamento canonico REAL; o ON_BILL_CLOSED nao se aplica aqui (os itens
  // baixam na entrega), entao o estoque dele e um duble inerte.
  return new BillsService(
    prisma,
    {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({}),
    } as unknown as SettingsService,
    {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
    } as unknown as StockService,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
}

/**
 * A filial com dois insumos (X antes de Y na ordem global do estoque), um
 * prato de cada, e duas corridas de duas paradas ENTREGUES e pagas online
 * (nada de dinheiro na porta: o que se prova aqui e o estoque).
 */
async function seed(prisma: PrismaService, tenantId: string): Promise<Fixture> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina das Travas',
      slug: `run-stock-lock-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const [ingredientX, ingredientY] = [randomUUID(), randomUUID()].sort();
  for (const [id, name] of [
    [ingredientX, 'Insumo X'],
    [ingredientY, 'Insumo Y'],
  ] as const) {
    await prisma.ingredient.create({
      data: {
        id,
        tenantId,
        branchId,
        name,
        unit: UnitOfMeasure.UNIT,
        currentStock: new Prisma.Decimal(ESTOQUE_INICIAL),
        minimumStock: new Prisma.Decimal(0),
        averageCostCents: 100,
      },
    });
  }
  const produto = async (ingredientId: string, name: string) => {
    const productId = randomUUID();
    const recipeId = randomUUID();
    await prisma.product.create({
      data: { id: productId, tenantId, branchId, name, priceCents: 3_000 },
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
    return { productId, ingredientId, name };
  };
  const pratoX = await produto(ingredientX, 'Prato de X');
  const pratoY = await produto(ingredientY, 'Prato de Y');

  const dispatchedAt = new Date(Date.now() - 40 * 60_000);
  const entregue = new Date(dispatchedAt.getTime() + 15 * 60_000);
  const orderItemIds: string[] = [];

  const corrida = async (
    pratos: ReadonlyArray<{
      productId: string;
      ingredientId: string;
      name: string;
    }>,
  ) => {
    const courierId = randomUUID();
    const runId = randomUUID();
    await prisma.courier.create({
      data: {
        id: courierId,
        tenantId,
        branchId,
        name: `Entregador ${runId.slice(0, 4)}`,
        status: 'ON_ROUTE',
        isActive: true,
      },
    });
    await prisma.deliveryRun.create({
      data: {
        id: runId,
        tenantId,
        branchId,
        courierId,
        dispatchedAt,
        dispatchedBy: 'operador-despacho',
        changeFundCents: null,
      },
    });
    for (const [index, prato] of pratos.entries()) {
      const orderId = randomUUID();
      const orderItemId = randomUUID();
      await prisma.order.create({
        data: {
          id: orderId,
          tenantId,
          branchId,
          code: `DLV-${randomUUID().slice(0, 8)}`,
          channel: 'DELIVERY',
          origin: 'PUBLIC_LINK',
          status: 'READY',
          createdBy: 'integration-actor',
          subtotalCents: 3_000,
          totalCents: 3_000,
        },
      });
      await prisma.orderItem.create({
        data: {
          id: orderItemId,
          tenantId,
          branchId,
          orderId,
          productId: prato.productId,
          quantity: 1,
          unitPriceCents: 3_000,
          status: OrderItemStatus.READY,
          // Congelado no envio, como no caminho real: a receita e o momento.
          stockTimingSnapshot: 'ON_ITEM_DELIVERED',
          recipeSnapshot: [
            {
              ingredientId: prato.ingredientId,
              ingredientName: prato.name,
              quantityPerUnit: '1',
              unitCostCents: 100,
            },
          ],
        },
      });
      orderItemIds.push(orderItemId);
      await prisma.bill.create({
        data: {
          tenantId,
          branchId,
          orderId,
          channel: 'DELIVERY',
          status: 'PAID',
          subtotalCents: 3_000,
          totalCents: 3_000,
          paidCents: 3_000,
        },
      });
      await prisma.publicOrderTicket.create({
        data: {
          tenantId,
          branchId,
          orderId,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
          channel: 'DELIVERY',
          status: 'ACCEPTED',
          customerName: 'Cliente',
          customerPhone: '11999990000',
          itemsSnapshot: [],
          subtotalCents: 3_000,
          totalCents: 3_000,
          menuEtag: 'etag',
          expiresAt: new Date(Date.now() + 60 * 60_000),
          sourceIpHash: 'hash',
          paymentIntent: 'PIX_ONLINE',
        },
      });
      await prisma.deliveryOrder.create({
        data: {
          tenantId,
          branchId,
          orderId,
          code: `#D-${randomUUID().slice(0, 4)}`,
          customerName: `Cliente ${index + 1}`,
          addressLine: `Rua ${index + 1}, 100`,
          latitude: -23.52,
          longitude: -46.63,
          items: [{ name: prato.name, qty: 1 }],
          totalCents: 3_000,
          courierId,
          runId,
          routeSeq: index + 1,
          distanceMeters: 2_000,
          returnDistanceMeters: index === pratos.length - 1 ? 2_000 : 0,
          dispatchedAt,
          status: 'DELIVERED',
          paymentStatus: 'PREPAID',
          arrivedAt: entregue,
          deliveredAt: entregue,
          courierReportedDeliveredAt: entregue,
          version: 1,
        },
      });
    }
    return runId;
  };

  // A ordem da RUA cruza a ordem global: 1 = Y, X; 2 = X, Y.
  const runOne = await corrida([pratoY, pratoX]);
  const runTwo = await corrida([pratoX, pratoY]);
  return {
    tenantId,
    branchId,
    runOne,
    runTwo,
    ingredientX,
    ingredientY,
    orderItemIds,
  };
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
// Gate de um lado so (o molde de `delivery-run-collect.integration.spec.ts`):
// A congela na primeira chamada do metodo escolhido; B roda ou espera pela
// trava; A nunca espera por B.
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

type GatedDelegate = Record<string, (args: unknown) => Promise<unknown>>;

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
      return (
        handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          maxWait?: number;
          timeout?: number;
          isolationLevel?: Prisma.TransactionIsolationLevel;
        },
      ) =>
        target.$transaction(
          (tx) => handler(gatedTx(tx, gate, model, method)),
          options,
        );
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

function expectNoFailure(result: unknown) {
  if (result instanceof Error) throw result;
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}
