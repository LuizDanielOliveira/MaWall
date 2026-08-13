import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PaymentMethod, StockMovementType } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeliveryService } from './delivery.service';

jest.setTimeout(45_000);

const TOTAL_CENTS = 4_000;
/** Estoque inicial do insumo, em unidades. */
const OPENING_STOCK = 10;
/** Receita: quanto do insumo sai por unidade do produto. */
const RECIPE_QTY = 2;
/** Quantidade pedida. Consumo esperado = RECIPE_QTY * ITEM_QTY. */
const ITEM_QTY = 3;
const EXPECTED_CONSUMPTION = RECIPE_QTY * ITEM_QTY;

/**
 * FECHAR CONTA É UM ATO SÓ — venha ele do salão ou da porta do cliente.
 *
 * A filial escolhe QUANDO o insumo sai do estoque (`stockConsumptionTiming`).
 * Quem escolhe `ON_BILL_CLOSED` só baixa no fechamento da conta — e o
 * fechamento da entrega era um `tx.bill.update` cru, escrito dentro do módulo
 * de delivery, que nunca chamava o gatilho. O resultado não aparecia em lugar
 * nenhum na hora: a conta fechava, o dinheiro entrava, o pedido saía — e o
 * insumo continuava no sistema. A conta só chegava no inventário do fim do mês,
 * como sumiço inexplicável, longe demais da causa para alguém ligar as duas
 * coisas.
 *
 * Por isso o assert que importa aqui é a EXISTÊNCIA e a CONTAGEM de
 * StockMovement — não o estado da conta, que fechava certinho o tempo todo.
 *
 * O espelho do defeito é a baixa DUPLA: o mesmo gatilho disparado duas vezes
 * (retry, replay, segundo fechamento) tem de consumir uma vez só.
 */
describe('DeliveryService bill close hook', () => {
  let prisma: PrismaService;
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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Delivery close hook tenant',
        slug: `delivery-close-hook-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // O razão financeiro e o razão de estoque não são destrutíveis por efeito
      // colateral: recebimento -> conta, caixa -> filial, movimento -> insumo e
      // evento -> tenant são RESTRICT. A limpeza desce a árvore na mão.
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.cashRegister.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'baixa o insumo do pedido de entrega quando a filial consome no fechamento',
    async () => {
      const fixture = await seedDispatchedDelivery(prisma, tenantId, {
        timing: 'ON_BILL_CLOSED',
        paidCents: 0,
      });
      const { delivery } = buildServices(prisma);

      await delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        { paymentMethod: PaymentMethod.PIX_EXTERNAL },
        actor(fixture),
        `close-hook-${randomUUID()}`,
      );

      const movements = await prisma.stockMovement.findMany({
        where: {
          tenantId: fixture.tenantId,
          type: StockMovementType.SALE_CONSUMPTION,
        },
      });
      expect(movements).toHaveLength(1);
      expect(movements[0].ingredientId).toBe(fixture.ingredientId);
      expect(movements[0].referenceType).toBe('ORDER_ITEM');
      expect(movements[0].referenceId).toBe(fixture.orderItemId);
      expect(Number(movements[0].quantity)).toBe(-EXPECTED_CONSUMPTION);

      const ingredient = await prisma.ingredient.findFirstOrThrow({
        where: { id: fixture.ingredientId },
      });
      expect(Number(ingredient.currentStock)).toBe(
        OPENING_STOCK - EXPECTED_CONSUMPTION,
      );

      const orderItem = await prisma.orderItem.findFirstOrThrow({
        where: { id: fixture.orderItemId },
      });
      expect(orderItem.stockConsumedAt).not.toBeNull();

      const bill = await prisma.bill.findFirstOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.status).toBe('CLOSED');
      expect(bill.paidCents).toBe(TOTAL_CENTS);
    },
  );

  ti(
    'apenda bill.closed no event store e no outbox pela baixa da entrega',
    async () => {
      const fixture = await seedDispatchedDelivery(prisma, tenantId, {
        timing: 'ON_BILL_CLOSED',
        paidCents: 0,
      });
      const { delivery } = buildServices(prisma);

      await delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        { paymentMethod: PaymentMethod.PIX_EXTERNAL },
        actor(fixture),
        `close-event-${randomUUID()}`,
      );

      const events = await prisma.eventStoreEntry.findMany({
        where: { tenantId: fixture.tenantId, eventType: 'bill.closed' },
      });
      expect(events).toHaveLength(1);
      expect(events[0].aggregateType).toBe('Bill');
      expect(events[0].aggregateId).toBe(fixture.billId);
      expect(events[0].metadata).toMatchObject({
        source: 'DeliveryService.completeDelivery',
      });

      // Sem a linha no outbox, a projeção (BillStateView) nunca vê o fechamento.
      const outbox = await prisma.outboxEvent.findMany({
        where: { tenantId: fixture.tenantId, eventType: 'bill.closed' },
      });
      expect(outbox).toHaveLength(1);
      expect(outbox[0].aggregateId).toBe(fixture.billId);
    },
  );

  ti(
    'não baixa duas vezes: replay da mesma chave e segundo fechamento canônico',
    async () => {
      const fixture = await seedDispatchedDelivery(prisma, tenantId, {
        timing: 'ON_BILL_CLOSED',
        paidCents: 0,
      });
      const { delivery, bills } = buildServices(prisma);
      const key = `close-replay-${randomUUID()}`;
      const input = { paymentMethod: PaymentMethod.PIX_EXTERNAL };

      const first = await delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        input,
        actor(fixture),
        key,
      );
      const replay = await delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        input,
        actor(fixture),
        key,
      );
      expect(replay).toEqual(first);

      // O retry de rede não é a única forma de fechar duas vezes. A garantia forte
      // mora no gatilho (stockConsumedAt + unique do movimento), então chamamos o
      // fechamento canônico DE NOVO, direto, e ele também não pode duplicar.
      await prisma.$transaction((tx) =>
        bills.closeBillWithin(tx, actor(fixture), {
          billId: fixture.billId,
          orderId: fixture.orderId,
          tableSessionId: null,
          source: 'test.second-close',
        }),
      );

      const movements = await prisma.stockMovement.findMany({
        where: {
          tenantId: fixture.tenantId,
          type: StockMovementType.SALE_CONSUMPTION,
        },
      });
      expect(movements).toHaveLength(1);

      const ingredient = await prisma.ingredient.findFirstOrThrow({
        where: { id: fixture.ingredientId },
      });
      expect(Number(ingredient.currentStock)).toBe(
        OPENING_STOCK - EXPECTED_CONSUMPTION,
      );
    },
  );

  ti(
    'dispara o gatilho também na entrega já paga, que só fecha a conta',
    async () => {
      const fixture = await seedDispatchedDelivery(prisma, tenantId, {
        timing: 'ON_BILL_CLOSED',
        paidCents: TOTAL_CENTS,
      });
      const { delivery } = buildServices(prisma);

      const result = await delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        {},
        actor(fixture),
        `close-prepaid-${randomUUID()}`,
      );
      expect(result.paymentStatus).toBe('PREPAID');

      // Nenhum recebimento nasce (o dinheiro já entrou), mas o insumo sai.
      await expect(
        prisma.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).resolves.toBe(0);
      const movements = await prisma.stockMovement.findMany({
        where: {
          tenantId: fixture.tenantId,
          type: StockMovementType.SALE_CONSUMPTION,
        },
      });
      expect(movements).toHaveLength(1);
      expect(Number(movements[0].quantity)).toBe(-EXPECTED_CONSUMPTION);
    },
  );

  ti(
    'respeita o momento da filial: quem baixa na entrega do item não baixa de novo na porta',
    async () => {
      const fixture = await seedDispatchedDelivery(prisma, tenantId, {
        timing: 'ON_ITEM_DELIVERED',
        paidCents: 0,
      });
      const { delivery } = buildServices(prisma);

      await delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        { paymentMethod: PaymentMethod.PIX_EXTERNAL },
        actor(fixture),
        `close-timing-${randomUUID()}`,
      );

      await expect(
        prisma.stockMovement.count({
          where: {
            tenantId: fixture.tenantId,
            type: StockMovementType.SALE_CONSUMPTION,
          },
        }),
      ).resolves.toBe(0);
    },
  );

  ti('baixa recusada não fecha a conta nem consome insumo', async () => {
    const fixture = await seedDispatchedDelivery(prisma, tenantId, {
      timing: 'ON_BILL_CLOSED',
      paidCents: 0,
    });
    const { delivery } = buildServices(prisma);

    // Saldo em aberto sem forma de pagamento: a transação inteira reverte.
    await expect(
      delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        {},
        actor(fixture),
        `close-refused-${randomUUID()}`,
      ),
    ).rejects.toThrow(/Informe como o cliente pagou/);

    await expect(
      prisma.stockMovement.count({ where: { tenantId: fixture.tenantId } }),
    ).resolves.toBe(0);
    const bill = await prisma.bill.findFirstOrThrow({
      where: { id: fixture.billId },
    });
    expect(bill.status).toBe('PAYMENT_REQUESTED');
    const deliveryRow = await prisma.deliveryOrder.findFirstOrThrow({
      where: { id: fixture.deliveryId },
    });
    expect(deliveryRow.status).toBe('DISPATCHED');
  });

  /*
   * METADE PIX, METADE DINHEIRO — o caso comum que não tinha representação.
   *
   * O DTO tinha um método escalar e a baixa exigia que ele cobrisse o saldo
   * inteiro. Quem estava na porta fechava a conta por outro caminho, e a
   * entrega ficava inconsistente: a venda aparecia no caixa e a corrida ficava
   * em `awaitingSettlement` para sempre.
   */
  ti(
    'fecha a conta uma vez só com dois recebimentos, e o troco sai só do dinheiro',
    async () => {
      const fixture = await seedDispatchedDelivery(prisma, tenantId, {
        timing: 'ON_BILL_CLOSED',
        paidCents: 0,
      });
      const { delivery } = buildServices(prisma);

      const result = await delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        {
          payments: [
            { method: PaymentMethod.PIX_EXTERNAL, amountCents: 2_500 },
            {
              method: PaymentMethod.CASH,
              amountCents: 1_500,
              tenderedCents: 2_000,
            },
          ],
        },
        actor(fixture),
        `close-split-${randomUUID()}`,
      );
      expect(result.paymentStatus).toBe('PAID_AT_DOOR');
      expect(result.changeCents).toBe(500);

      const payments = await prisma.externalPaymentRecord.findMany({
        where: { tenantId: fixture.tenantId },
        orderBy: { amountCents: 'desc' },
      });
      expect(payments).toHaveLength(2);
      expect(payments.map((payment) => payment.method)).toEqual([
        PaymentMethod.PIX_EXTERNAL,
        PaymentMethod.CASH,
      ]);
      expect(payments.map((payment) => payment.amountCents)).toEqual([
        2_500, 1_500,
      ]);
      expect(payments.map((payment) => payment.changeCents)).toEqual([0, 500]);
      // As duas parcelas entram no MESMO caixa aberto: é o fechamento do turno
      // que precisa somar as duas, e não uma delas ficar fora da gaveta.
      expect(
        new Set(payments.map((payment) => payment.cashRegisterId)).size,
      ).toBe(1);
      /*
       * SÓ UMA parcela carrega a chave de idempotência, e isso é da estrutura:
       * `ExternalPaymentRecord` tem unique [tenantId, branchId, idempotencyKeyId].
       * O que amarra as duas é a transação — ou entram as duas, ou nenhuma.
       */
      expect(
        payments.filter((payment) => payment.idempotencyKeyId !== null),
      ).toHaveLength(1);

      const bill = await prisma.bill.findFirstOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.status).toBe('CLOSED');
      expect(bill.paidCents).toBe(TOTAL_CENTS);

      const deliveryRow = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      // Pagamento dividido não tem UM método: nomear um dos dois na entrega
      // apresentaria como forma de pagamento algo que cobriu metade dela.
      expect(deliveryRow.paymentMethod).toBeNull();
      expect(deliveryRow.amountReceivedCents).toBe(TOTAL_CENTS);
      expect(deliveryRow.changeCents).toBe(500);

      // O gatilho de estoque continua disparando uma vez só.
      const movements = await prisma.stockMovement.findMany({
        where: {
          tenantId: fixture.tenantId,
          type: StockMovementType.SALE_CONSUMPTION,
        },
      });
      expect(movements).toHaveLength(1);
    },
  );

  ti('soma menor que o saldo não grava nada — nem meia baixa', async () => {
    const fixture = await seedDispatchedDelivery(prisma, tenantId, {
      timing: 'ON_BILL_CLOSED',
      paidCents: 0,
    });
    const { delivery } = buildServices(prisma);

    await expect(
      delivery.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        {
          payments: [
            { method: PaymentMethod.PIX_EXTERNAL, amountCents: 2_500 },
            { method: PaymentMethod.CASH, amountCents: 500 },
          ],
        },
        actor(fixture),
        `close-short-${randomUUID()}`,
      ),
    ).rejects.toThrow(/não cobre o saldo/);

    await expect(
      prisma.externalPaymentRecord.count({
        where: { tenantId: fixture.tenantId },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.stockMovement.count({ where: { tenantId: fixture.tenantId } }),
    ).resolves.toBe(0);
    const deliveryRow = await prisma.deliveryOrder.findFirstOrThrow({
      where: { id: fixture.deliveryId },
    });
    expect(deliveryRow.status).toBe('DISPATCHED');
    expect(deliveryRow.settledAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------

type Fixture = Awaited<ReturnType<typeof seedDispatchedDelivery>>;

/**
 * Estoque e evento REAIS. Dublar `consumeOrderItemsAtTiming` aqui provaria
 * apenas que uma função foi chamada; o defeito era o insumo não sair do banco.
 */
function buildServices(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = new SettingsService(prisma, audit, realtime);
  const stock = new StockService(prisma, audit, realtime, settings);
  const domainEvents = new DomainEventsService(
    prisma,
    configService(process.env.DATABASE_URL ?? ''),
  );
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    domainEvents,
    new IdempotencyService(prisma),
  );
  const delivery = new DeliveryService(
    prisma,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    bills,
    new IdempotencyService(prisma),
  );
  return { delivery, bills, stock, audit };
}

function actor(fixture: Fixture): JwtPayload {
  return {
    sub: 'entregador-integration',
    tenantId: fixture.tenantId,
    branchId: fixture.branchId,
    email: 'entregador@mawall.invalid',
    authVersion: 1,
  };
}

async function seedDispatchedDelivery(
  prisma: PrismaService,
  tenantId: string,
  options: { timing: string; paidCents: number },
) {
  const branchId = randomUUID();
  const productId = randomUUID();
  const recipeId = randomUUID();
  const ingredientId = randomUUID();
  const orderId = randomUUID();
  const orderItemId = randomUUID();
  const billId = randomUUID();
  const deliveryId = randomUUID();
  const cashRegisterId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `delivery-close-hook-branch-${randomUUID()}`,
    },
  });
  // O momento da baixa é a configuração que decide o teste inteiro.
  await prisma.branchSettings.create({
    data: { tenantId, branchId, stockConsumptionTiming: options.timing },
  });
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Queijo',
      unit: 'KG',
      currentStock: OPENING_STOCK,
      minimumStock: 0,
      averageCostCents: 1_000,
    },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Pizza da casa',
      priceCents: TOTAL_CENTS,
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
      quantity: RECIPE_QTY,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
    },
  });
  await prisma.orderItem.create({
    data: {
      id: orderItemId,
      tenantId,
      branchId,
      orderId,
      productId,
      quantity: ITEM_QTY,
      unitPriceCents: Math.round(TOTAL_CENTS / ITEM_QTY),
      status: 'DELIVERED',
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      orderId,
      channel: 'DELIVERY',
      status: 'PAYMENT_REQUESTED',
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
      paidCents: options.paidCents,
    },
  });
  await prisma.cashRegister.create({
    data: {
      id: cashRegisterId,
      tenantId,
      branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente da esquina',
      addressLine: 'Rua das Entregas, 100',
      latitude: -23.5,
      longitude: -46.6,
      totalCents: TOTAL_CENTS,
      status: 'DISPATCHED',
      dispatchedAt: new Date(),
    },
  });

  return {
    tenantId,
    branchId,
    productId,
    ingredientId,
    orderId,
    orderItemId,
    billId,
    deliveryId,
    cashRegisterId,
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
