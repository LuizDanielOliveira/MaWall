import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  OrderStatus,
  Prisma,
  UnitOfMeasure,
  WasteReason,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { StockService } from './stock.service';

jest.setTimeout(30_000);

const INITIAL_STOCK = 10;

/**
 * INVARIANTE DE RAZAO: saldo == saldo inicial + soma dos movimentos.
 *
 * Ela vale por construcao — cada caminho grava exatamente o delta que aplicou —
 * e e o unico lado confiavel do sistema: o unique de StockMovement impede
 * movimento duplicado, mas nao impede que duas transacoes leiam o mesmo saldo e
 * a segunda escrita apague a primeira. Quando isso acontece os dois movimentos
 * continuam la, corretos, e so o SALDO mente. Nenhuma checagem do repo compara
 * as duas coisas, entao o furo so aparece na contagem fisica do mes seguinte,
 * com o nome de "quebra de estoque".
 */
describe('StockService concurrent balance writes', () => {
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
    // Duas instancias = dois pools = concorrencia real, nao simulada.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Stock concurrency tenant',
        slug: `stock-concurrency-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // StockMovement.ingredient e RecipeItem.ingredient sao Restrict: a ordem
      // de limpeza e obrigatoria.
      await prismaB.stockMovement.deleteMany({ where: { tenantId } });
      await prismaB.orderItem.deleteMany({ where: { tenantId } });
      await prismaB.order.deleteMany({ where: { tenantId } });
      await prismaB.recipeItem.deleteMany({ where: { tenantId } });
      await prismaB.recipe.deleteMany({ where: { tenantId } });
      await prismaB.product.deleteMany({ where: { tenantId } });
      await prismaB.operationalAlert.deleteMany({ where: { tenantId } });
      await prismaB.wasteRecord.deleteMany({ where: { tenantId } });
      await prismaB.ingredient.deleteMany({ where: { tenantId } });
      await prismaB.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti('duas vendas concorrentes do mesmo insumo baixam as duas', async () => {
    const fixture = await seedIngredient(prismaB, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    const recipe = await seedRecipeAndOrder(prismaB, fixture, [2, 3]);
    const service = stockService(prismaB);
    const gate = createGate();

    // A entra na transacao, LE o saldo e congela um instante antes de escrever.
    const sideA = prismaA.$transaction(async (tx) =>
      service.consumeOrderItems(gatedTx(tx, gate), user, [
        recipe.orderItemIds[0],
      ]),
    );
    await gate.hit;

    // B roda inteiro nesse intervalo.
    const sideB = swallow(
      prismaB.$transaction(async (tx) =>
        service.consumeOrderItems(tx, user, [recipe.orderItemIds[1]]),
      ),
    );
    await settledWithin(sideB, 800);
    gate.release();
    await sideA;
    expectNoFailure(await sideB);

    await expectLedgerMatchesBalance(prismaB, fixture.ingredientId);
  });

  ti('duas saidas manuais concorrentes baixam as duas', async () => {
    const fixture = await seedIngredient(prismaB, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    const gate = createGate();
    const serviceA = stockService(gatedPrisma(prismaA, gate));
    const serviceB = stockService(prismaB);

    const sideA = serviceA.manualOut(user, {
      ingredientId: fixture.ingredientId,
      quantity: 3,
      reason: 'Saida A',
    });
    await gate.hit;

    const sideB = swallow(
      serviceB.manualOut(user, {
        ingredientId: fixture.ingredientId,
        quantity: 4,
        reason: 'Saida B',
      }),
    );
    await settledWithin(sideB, 800);
    gate.release();
    await sideA;
    expectNoFailure(await sideB);

    await expectLedgerMatchesBalance(prismaB, fixture.ingredientId);
  });

  /**
   * Este e o caso que prova por que `decrement` sozinho NAO resolve: `adjust`
   * grava um valor ABSOLUTO decidido a partir da leitura. Nenhuma forma de
   * escrita atomica salva um SET absoluto — so a trava da linha.
   */
  ti('ajuste de inventario nao apaga a saida concorrente', async () => {
    const fixture = await seedIngredient(prismaB, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    const gate = createGate();
    const serviceA = stockService(gatedPrisma(prismaA, gate));
    const serviceB = stockService(prismaB);

    const sideA = serviceA.adjust(user, {
      ingredientId: fixture.ingredientId,
      newQuantity: INITIAL_STOCK,
      reason: 'Contagem do gerente',
    });
    await gate.hit;

    const sideB = swallow(
      serviceB.manualOut(user, {
        ingredientId: fixture.ingredientId,
        quantity: 2,
        reason: 'Saida durante a contagem',
      }),
    );
    await settledWithin(sideB, 800);
    gate.release();
    await sideA;
    expectNoFailure(await sideB);

    await expectLedgerMatchesBalance(prismaB, fixture.ingredientId);
  });

  ti(
    'perda registrada durante uma venda nao apaga a baixa da venda',
    async () => {
      const fixture = await seedIngredient(prismaB, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      const recipe = await seedRecipeAndOrder(prismaB, fixture, [2]);
      const gate = createGate();
      const serviceA = stockService(gatedPrisma(prismaA, gate));
      const serviceB = stockService(prismaB);

      const sideA = serviceA.createWaste(user, {
        ingredientId: fixture.ingredientId,
        quantity: 1,
        reason: WasteReason.SPILLAGE,
      });
      await gate.hit;

      const sideB = swallow(
        prismaB.$transaction(async (tx) =>
          serviceB.consumeOrderItems(tx, user, [recipe.orderItemIds[0]]),
        ),
      );
      await settledWithin(sideB, 800);
      gate.release();
      await sideA;
      expectNoFailure(await sideB);

      await expectLedgerMatchesBalance(prismaB, fixture.ingredientId);
    },
  );

  /**
   * As duas ENTRADAS. Alem do saldo, elas decidem o custo medio ponderado a
   * partir da leitura — um lost update aqui nao mente so na quantidade, mente
   * tambem no custo, que e o numero que vira margem no relatorio do dono.
   */
  ti(
    'recebimento de compra e entrada manual concorrentes somam saldo e custo',
    async () => {
      const fixture = await seedIngredient(prismaB, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      const gate = createGate();
      const gatedPrismaA = gatedPrisma(prismaA, gate);
      const serviceA = stockService(gatedPrismaA);
      const serviceB = stockService(prismaB);

      const sideA = gatedPrismaA.$transaction(async (tx) =>
        serviceA.receivePurchaseItem(tx, user, {
          purchaseOrderId: randomUUID(),
          purchaseOrderItemId: randomUUID(),
          ingredientId: fixture.ingredientId,
          quantity: new Prisma.Decimal(5),
          unitCostCents: 4_000,
        }),
      );
      await gate.hit;

      const sideB = swallow(
        serviceB.manualIn(user, {
          ingredientId: fixture.ingredientId,
          quantity: 5,
          unitCostCents: 5_000,
          reason: 'Entrada durante o recebimento',
        }),
      );
      await settledWithin(sideB, 800);
      gate.release();
      await sideA;
      expectNoFailure(await sideB);

      await expectLedgerMatchesBalance(prismaB, fixture.ingredientId);

      // 10 x 3000 + 5 x 4000 + 5 x 5000 = 75000 em 20 unidades = 3750/un. Os dois
      // arredondamentos intermediarios cabem em um centavo; o lost update cairia
      // em 3333 ou 3667, longe da faixa.
      const ingredient = await prismaB.ingredient.findFirstOrThrow({
        where: { id: fixture.ingredientId },
      });
      expect(ingredient.averageCostCents).toBeGreaterThanOrEqual(3_749);
      expect(ingredient.averageCostCents).toBeLessThanOrEqual(3_751);
    },
  );
});

async function expectLedgerMatchesBalance(
  prisma: PrismaService,
  ingredientId: string,
) {
  const ingredient = await prisma.ingredient.findFirstOrThrow({
    where: { id: ingredientId },
  });
  const ledger = await prisma.stockMovement.aggregate({
    where: { ingredientId },
    _sum: { quantity: true },
  });
  expect(Number(ingredient.currentStock)).toBe(
    INITIAL_STOCK + Number(ledger._sum.quantity ?? 0),
  );
}

// ---------------------------------------------------------------------------
// Gate de um lado so. Uma barreira simetrica ("os dois leem antes de qualquer
// escrita") travaria o teste DEPOIS da correcao, porque B nunca conseguiria
// ler. Aqui so A congela; B roda ou espera pela trava, e A nunca espera por B.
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

/**
 * Congela a transacao entre a LEITURA do saldo e a ESCRITA.
 * Proxy (e nao spread): o client de transacao do Prisma ja e um Proxy e
 * espalhar suas chaves quebra o trap `ownKeys`.
 */
function gatedTx(tx: Prisma.TransactionClient, gate: Gate) {
  // O gate precisa cobrir TODA escrita de saldo, nao uma delas. A baixa de
  // venda passou a decidir pelo proprio UPDATE (`updateMany` com o piso e o
  // escopo no WHERE) e os caminhos administrativos seguem em `update` sobre a
  // linha ja travada. Se o proxy conhecesse so `update`, este spec pararia de
  // congelar o lado A no ponto certo e passaria a travar esperando um gate que
  // nunca arma — um falso vermelho que esconderia a regressao real.
  const GATED_WRITES = new Set(['update', 'updateMany']);
  type IngredientDelegate = Record<string, (args: unknown) => Promise<unknown>>;
  return new Proxy(tx, {
    get(target, property) {
      if (property !== 'ingredient') {
        return Reflect.get(target, property) as unknown;
      }
      const delegate = Reflect.get(target, property) as IngredientDelegate;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (
            typeof innerProperty !== 'string' ||
            !GATED_WRITES.has(innerProperty)
          ) {
            return Reflect.get(inner, innerProperty) as unknown;
          }
          return async (args: unknown) => {
            await gate.waitIfArmed();
            return inner[innerProperty](args);
          };
        },
      });
    },
  });
}

/** Mesmo gate para os metodos que abrem a propria transacao. */
function gatedPrisma(prisma: PrismaService, gate: Gate): PrismaService {
  return {
    $transaction: (
      handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
    ) => prisma.$transaction((tx) => handler(gatedTx(tx, gate))),
  } as unknown as PrismaService;
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

function expectNoFailure(result: unknown) {
  if (result instanceof Error) {
    throw result;
  }
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// ---------------------------------------------------------------------------

async function seedIngredient(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const ingredientId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `stock-concurrency-branch-${randomUUID()}`,
    },
  });
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Carne',
      unit: UnitOfMeasure.KG,
      currentStock: new Prisma.Decimal(INITIAL_STOCK),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 3_000,
    },
  });

  return { tenantId, branchId, ingredientId };
}

async function seedRecipeAndOrder(
  prisma: PrismaService,
  fixture: { tenantId: string; branchId: string; ingredientId: string },
  quantities: number[],
) {
  const { tenantId, branchId, ingredientId } = fixture;
  const productId = randomUUID();
  const recipeId = randomUUID();
  const orderId = randomUUID();

  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Hamburguer',
      priceCents: 2_500,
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
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      status: OrderStatus.SENT,
      createdBy: 'integration-actor',
    },
  });

  const orderItemIds: string[] = [];
  for (const quantity of quantities) {
    const orderItemId = randomUUID();
    await prisma.orderItem.create({
      data: {
        id: orderItemId,
        tenantId,
        branchId,
        orderId,
        productId,
        quantity,
        unitPriceCents: 2_500,
        status: OrderItemStatus.SENT,
      },
    });
    orderItemIds.push(orderItemId);
  }

  return { productId, orderId, orderItemIds };
}

function stockService(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowNegativeStock: true,
      autoMarkProductUnavailableWithoutStock: false,
    }),
  } as unknown as SettingsService;

  return new StockService(prisma, audit, realtime, settings);
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'estoque@mawall.invalid',
    authVersion: 1,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
