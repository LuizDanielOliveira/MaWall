import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  OrderStatus,
  Prisma,
  UnitOfMeasure,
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

/**
 * PISO DO ESTOQUE (blockSaleWithoutStock).
 *
 * A blindagem "não venda sem lastro" vivia inteira do lado de fora: os pontos
 * de composição (addItem/updateItem/venda direta) LEEM o saldo, aprovam, e a
 * baixa acontece depois, em outra transação, com um `decrement` INCONDICIONAL.
 * Duas vendas da última unidade leem 1, as duas passam, as duas baixam, e o
 * saldo termina em -1 — com a trava LIGADA. O razão fica coerente (dois
 * movimentos, dois deltas); o que quebra é o PISO, e ninguém percebe até a
 * contagem física.
 *
 * Aqui o piso é testado onde ele precisa valer: dentro da transação que escreve.
 */
describe('StockService floor under blockSaleWithoutStock', () => {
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
        name: 'Stock floor tenant',
        slug: `stock-floor-${randomUUID()}`,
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

  ti('a ultima unidade so pode ser vendida uma vez', async () => {
    const scope = await seedBranch(prismaB, tenantId);
    const ingredientId = await seedIngredient(prismaB, scope, { stock: 1 });
    const productId = await seedProduct(prismaB, scope, ingredientId);
    const orderItemIds = await seedOrder(prismaB, scope, [
      { productId, quantity: 1 },
      { productId, quantity: 1 },
    ]);
    const user = actor(scope);
    const service = stockService(prismaB);
    const gate = createGate();

    // A entra na transacao, resolve o item e congela um instante antes de
    // escrever o saldo. Nenhuma trava foi tomada ainda: B corre livre.
    const sideA = swallow(
      prismaA.$transaction(async (tx) =>
        service.consumeOrderItems(gatedTx(tx, gate), user, [orderItemIds[0]]),
      ),
    );
    await gate.hit;

    // B roda inteiro e COMMITA nesse intervalo: a unidade acabou.
    const sideB = swallow(
      prismaB.$transaction(async (tx) =>
        service.consumeOrderItems(tx, user, [orderItemIds[1]]),
      ),
    );
    await settledWithin(sideB, 1_000);
    gate.release();

    const outcomes = [await sideA, await sideB];
    const failures = outcomes.filter(
      (outcome): outcome is Error => outcome instanceof Error,
    );

    expect(failures.map((failure) => failure.message)).toHaveLength(1);
    expect(failures[0]?.message).toContain('Estoque insuficiente');

    const ingredient = await prismaB.ingredient.findFirstOrThrow({
      where: { id: ingredientId },
    });
    expect(Number(ingredient.currentStock)).toBe(0);

    const movements = await prismaB.stockMovement.findMany({
      where: { ingredientId },
    });
    expect(movements).toHaveLength(1);

    const consumed = await prismaB.orderItem.findMany({
      where: { id: { in: orderItemIds }, stockConsumedAt: { not: null } },
      select: { id: true },
    });
    expect(consumed).toHaveLength(1);
  });

  /**
   * Sem corrida nenhuma: o precheck da composicao roda na hora do pedido e a
   * baixa roda no momento configurado (por padrao na ENTREGA). Basta outra
   * venda drenar o saldo no intervalo para o `decrement` incondicional cruzar
   * o zero sozinho.
   */
  ti('baixa sem lastro falha e nao move o saldo', async () => {
    const scope = await seedBranch(prismaB, tenantId);
    const ingredientId = await seedIngredient(prismaB, scope, { stock: 0 });
    const productId = await seedProduct(prismaB, scope, ingredientId);
    const [orderItemId] = await seedOrder(prismaB, scope, [
      { productId, quantity: 1 },
    ]);
    const user = actor(scope);
    const service = stockService(prismaB);

    const failure = await swallow(
      prismaB.$transaction(async (tx) =>
        service.consumeOrderItems(tx, user, [orderItemId]),
      ),
    );

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('Estoque insuficiente');

    const ingredient = await prismaB.ingredient.findFirstOrThrow({
      where: { id: ingredientId },
    });
    expect(Number(ingredient.currentStock)).toBe(0);
    await expect(
      prismaB.stockMovement.count({ where: { ingredientId } }),
    ).resolves.toBe(0);
    const orderItem = await prismaB.orderItem.findFirstOrThrow({
      where: { id: orderItemId },
    });
    expect(orderItem.stockConsumedAt).toBeNull();
  });

  /**
   * A ordem das baixas nao pode depender da ordem do LOTE: dois consumos
   * concorrentes que tocam os mesmos dois ingredientes em ordens opostas se
   * travam em circulo. O lote abaixo pede o ingrediente de id MAIOR primeiro;
   * a escrita tem que sair do menor para o maior.
   */
  ti(
    'baixa os ingredientes em ordem crescente de id, nao na ordem do lote',
    async () => {
      const scope = await seedBranch(prismaB, tenantId);
      const [lowerId, higherId] = [randomUUID(), randomUUID()].sort();
      await seedIngredient(prismaB, scope, {
        id: lowerId,
        stock: 10,
        name: 'Alface',
      });
      await seedIngredient(prismaB, scope, {
        id: higherId,
        stock: 10,
        name: 'Bacon',
      });
      const lowerProductId = await seedProduct(prismaB, scope, lowerId);
      const higherProductId = await seedProduct(prismaB, scope, higherId);
      const orderItemIds = await seedOrder(prismaB, scope, [
        { productId: higherProductId, quantity: 1 },
        { productId: lowerProductId, quantity: 1 },
      ]);
      const user = actor(scope);
      const service = stockService(prismaB);
      const written: string[] = [];

      await prismaB.$transaction(async (tx) =>
        service.consumeOrderItems(recordingTx(tx, written), user, orderItemIds),
      );

      expect(written).toEqual([lowerId, higherId]);
    },
  );

  /**
   * REGRESSAO: com a trava DESLIGADA a filial escolheu conviver com saldo
   * negativo (allowNegativeStock). O piso nao pode vazar para esse caminho.
   */
  ti('sem a trava a filial continua podendo cruzar o zero', async () => {
    const scope = await seedBranch(prismaB, tenantId);
    const ingredientId = await seedIngredient(prismaB, scope, { stock: 1 });
    const productId = await seedProduct(prismaB, scope, ingredientId);
    const orderItemIds = await seedOrder(prismaB, scope, [
      { productId, quantity: 1 },
      { productId, quantity: 1 },
    ]);
    const user = actor(scope);
    const service = stockService(prismaB, {
      allowNegativeStock: true,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
    });

    for (const orderItemId of orderItemIds) {
      await prismaB.$transaction(async (tx) =>
        service.consumeOrderItems(tx, user, [orderItemId]),
      );
    }

    const ingredient = await prismaB.ingredient.findFirstOrThrow({
      where: { id: ingredientId },
    });
    expect(Number(ingredient.currentStock)).toBe(-1);
    await expect(
      prismaB.stockMovement.count({ where: { ingredientId } }),
    ).resolves.toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Gate de um lado so (mesmo molde de stock-concurrency.integration.spec.ts).
// Uma barreira simetrica travaria o teste DEPOIS da correcao, porque o lado
// perdedor precisa ver o COMMIT do vencedor para ser recusado.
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

type IngredientWrite = { where?: { id?: string } };

/**
 * Congela a transacao imediatamente antes da ESCRITA do saldo — condicional
 * (`updateMany`) ou incondicional (`update`), para que o gate valha nos dois
 * lados da correcao.
 */
function gatedTx(tx: Prisma.TransactionClient, gate: Gate) {
  return ingredientProxy(tx, async () => {
    await gate.waitIfArmed();
  });
}

/** Registra a ordem em que os ingredientes foram escritos. */
function recordingTx(tx: Prisma.TransactionClient, written: string[]) {
  return ingredientProxy(tx, (args) => {
    const id = args.where?.id;
    if (id) written.push(id);
    return Promise.resolve();
  });
}

/**
 * Proxy (e nao spread): o client de transacao do Prisma ja e um Proxy e
 * espalhar suas chaves quebra o trap `ownKeys`.
 */
function ingredientProxy(
  tx: Prisma.TransactionClient,
  before: (args: IngredientWrite) => Promise<void>,
) {
  const writeMethods = new Set(['update', 'updateMany']);
  return new Proxy(tx, {
    get(target, property) {
      if (property !== 'ingredient') {
        return Reflect.get(target, property) as unknown;
      }
      const delegate = Reflect.get(target, property) as Record<
        string,
        (args: unknown) => Promise<unknown>
      >;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (
            typeof innerProperty !== 'string' ||
            !writeMethods.has(innerProperty)
          ) {
            return Reflect.get(inner, innerProperty) as unknown;
          }
          const method = inner[innerProperty].bind(inner);
          return async (args: IngredientWrite) => {
            await before(args);
            return method(args);
          };
        },
      });
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// ---------------------------------------------------------------------------

type Scope = { tenantId: string; branchId: string };

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
): Promise<Scope> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `stock-floor-branch-${randomUUID()}`,
    },
  });
  return { tenantId, branchId };
}

async function seedIngredient(
  prisma: PrismaService,
  scope: Scope,
  options: { id?: string; stock: number; name?: string },
) {
  const id = options.id ?? randomUUID();
  await prisma.ingredient.create({
    data: {
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      name: options.name ?? 'Carne',
      unit: UnitOfMeasure.KG,
      currentStock: new Prisma.Decimal(options.stock),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 3_000,
    },
  });
  return id;
}

async function seedProduct(
  prisma: PrismaService,
  scope: Scope,
  ingredientId: string,
  quantityPerUnit = 1,
) {
  const productId = randomUUID();
  const recipeId = randomUUID();
  await prisma.product.create({
    data: {
      id: productId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      name: `Prato ${productId.slice(0, 8)}`,
      priceCents: 2_500,
    },
  });
  await prisma.recipe.create({
    data: {
      id: recipeId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      productId,
    },
  });
  await prisma.recipeItem.create({
    data: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      recipeId,
      ingredientId,
      quantity: new Prisma.Decimal(quantityPerUnit),
    },
  });
  return productId;
}

async function seedOrder(
  prisma: PrismaService,
  scope: Scope,
  lines: Array<{ productId: string; quantity: number }>,
) {
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: OrderStatus.SENT,
      createdBy: 'integration-actor',
    },
  });

  const orderItemIds: string[] = [];
  for (const line of lines) {
    const orderItemId = randomUUID();
    await prisma.orderItem.create({
      data: {
        id: orderItemId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        productId: line.productId,
        quantity: line.quantity,
        unitPriceCents: 2_500,
        status: OrderItemStatus.SENT,
      },
    });
    orderItemIds.push(orderItemId);
  }

  return orderItemIds;
}

function stockService(
  prisma: PrismaService,
  branchSettings: Record<string, unknown> = {
    // A exclusao mutua e garantida por settings.service: bloquear a venda sem
    // lastro implica NAO permitir saldo negativo.
    allowNegativeStock: false,
    blockSaleWithoutStock: true,
    autoMarkProductUnavailableWithoutStock: false,
  },
) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue(branchSettings),
  } as unknown as SettingsService;

  return new StockService(prisma, audit, realtime, settings);
}

function actor(scope: Scope): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId: scope.tenantId,
    branchId: scope.branchId,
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
