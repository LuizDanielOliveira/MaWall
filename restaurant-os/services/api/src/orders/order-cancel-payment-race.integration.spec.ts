import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderItemStatus,
  OrderStatus,
  PaymentMethod,
  Prisma,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BillsService } from '../bills/bills.service';
import { OrdersService } from './orders.service';

jest.setTimeout(60_000);

const ORDER_TOTAL_CENTS = 4_000;
const PARTIAL_PAYMENT_CENTS = 2_500;
// Janela para o contendor alcancar o lock da conta e entrar na fila FIFO do
// Postgres antes do proximo passo. Grande o bastante para CI carregado, curta
// o bastante para caber no timeout de 5s das transacoes interativas dos
// servicos (o holder segura o lock por ~2x este valor).
const QUEUE_WINDOW_MS = 600;

/**
 * PAY-FINANCIAL-FLOOR sob concorrencia REAL: cancelamento que zera a conta
 * disputando com pagamento parcial, em conexoes separadas.
 *
 * O que este spec prova (e o teste sequencial nao prova): os dois caminhos
 * convergem no lock canonico da linha da conta ANTES de ler paidCents/total,
 * entao qualquer intercalacao termina em exatamente um vencedor e o piso
 * total >= pago nunca quebra. Sem o lock, a intercalacao "cancel le pago=0,
 * pagamento le total=4000, ambos commitam" deixaria total=0 < pago=2500.
 *
 * Harness: uma terceira conexao segura FOR UPDATE na linha da conta enquanto
 * os dois contendores sao disparados; soltar o lock faz os dois disputarem a
 * fila do Postgres de verdade — sem sleeps disfarcados de sincronizacao.
 */
describe('Corrida: cancelamento de pedido x pagamento parcial (piso financeiro)', () => {
  let prisma: PrismaService;
  let cancelPrisma: PrismaService;
  let payPrisma: PrismaService;
  let orders: OrdersService;
  let bills: BillsService;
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
    cancelPrisma = harness.createPrisma(configService(databaseUrl));
    payPrisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    await cancelPrisma.onModuleInit();
    await payPrisma.onModuleInit();

    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const settings = {
      ensureBranchSettings: jest.fn().mockResolvedValue({
        blockBillRequestWithPendingProduction: false,
        allowCourtesy: false,
        requireCourtesyReason: true,
        requireOpenCashRegisterForPayments: false,
        allowPartialPayments: true,
        allowOverpayment: false,
        allowDiscounts: true,
        requireDiscountReason: false,
        defaultDiscountLimitPercent: 100,
        serviceFeePercent: 0,
        requireCancelReason: false,
        allowCancelSentOrderBeforePreparation: true,
      }),
    } as unknown as SettingsService;
    const stock = {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
    } as unknown as StockService;
    const wallet = {
      holdWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as CashWalletService;

    orders = new OrdersService(
      cancelPrisma,
      audit,
      realtime,
      settings,
      stock,
      NOOP_DOMAIN_EVENTS,
    );
    bills = new BillsService(
      payPrisma,
      audit,
      realtime,
      settings,
      stock,
      wallet,
      NOOP_DOMAIN_EVENTS,
      new IdempotencyService(payPrisma),
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Race financial floor tenant',
        slug: `cancel-payment-race-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await payPrisma.onModuleDestroy();
    await cancelPrisma.onModuleDestroy();
    await prisma.onModuleDestroy();
  });

  ti(
    'cancelamento primeiro: conta zerada recusa o pagamento que chegou depois',
    async () => {
      // A ordem espelho do spec sequencial existente (pagamento -> cancel
      // recusado pelo piso). Aqui: cancel commita, total vai a zero, e o
      // pagamento parcial que chegou tarde nao encontra saldo a receber.
      const fixture = await seedSentOrder(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await bills.requestPayment(user, fixture.billId, {});
      await orders.cancel(user, fixture.orderId, {
        reason: 'Cliente desistiu antes do preparo',
      });

      // O recalculo dentro do fluxo de pagamento rebaixa a conta zerada para
      // fora da elegibilidade (nem PAYMENT_REQUESTED nem PARTIALLY_PAID), entao
      // a recusa vem da porta de STATUS antes de chegar na porta de saldo. O que
      // o piso exige e a recusa — qual porta recusa e detalhe de implementacao.
      await expect(
        bills.registerPayment(
          user,
          fixture.billId,
          { method: PaymentMethod.CASH, amountCents: PARTIAL_PAYMENT_CENTS },
          `late-payment-${randomUUID()}`,
        ),
      ).rejects.toThrow('Solicite a conta antes de registrar um pagamento.');

      const bill = await prisma.bill.findUniqueOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.totalCents).toBe(0);
      expect(bill.paidCents).toBe(0);
    },
  );

  it.each([
    ['cancelamento entra na fila primeiro', 'cancel-first'],
    ['pagamento entra na fila primeiro', 'payment-first'],
  ])(
    'disputa real pelo lock da conta (%s): um vencedor, piso intacto',
    (_label, order) =>
      tenantFixture.runInTenant(async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        await bills.requestPayment(user, fixture.billId, {});

        // Holder: terceira conexao prende a linha da conta para que os DOIS
        // contendores estejam bloqueados na mesma fila antes da disputa comecar.
        let lockAcquired!: () => void;
        let releaseLock!: () => void;
        const acquired = new Promise<void>((r) => (lockAcquired = r));
        const released = new Promise<void>((r) => (releaseLock = r));
        const holder = prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw(
              Prisma.sql`SELECT "id" FROM "Bill"
              WHERE "id" = ${fixture.billId}
                AND "tenantId" = ${fixture.tenantId}
                AND "branchId" = ${fixture.branchId}
              FOR UPDATE`,
            );
            lockAcquired();
            await released;
          },
          { timeout: 30_000, maxWait: 10_000 },
        );
        await acquired;

        const startCancel = () =>
          orders.cancel(user, fixture.orderId, {
            reason: 'Cliente desistiu antes do preparo',
          });
        const startPayment = () =>
          bills.registerPayment(
            user,
            fixture.billId,
            { method: PaymentMethod.CASH, amountCents: PARTIAL_PAYMENT_CENTS },
            `race-payment-${randomUUID()}`,
          );

        const first = order === 'cancel-first' ? startCancel() : startPayment();
        await sleep(QUEUE_WINDOW_MS);
        const second =
          order === 'cancel-first' ? startPayment() : startCancel();
        await sleep(QUEUE_WINDOW_MS);
        releaseLock();
        await holder;

        const [cancelResult, paymentResult] = await Promise.allSettled(
          order === 'cancel-first' ? [first, second] : [second, first],
        );

        // Nunca os dois: em qualquer serializacao um dos lados le o estado
        // commitado do outro e recusa.
        const successes = [cancelResult, paymentResult].filter(
          (r) => r.status === 'fulfilled',
        ).length;
        expect(successes).toBeLessThanOrEqual(1);
        expect(successes).toBeGreaterThanOrEqual(1); // a disputa nao pode anular ambos

        const [bill, dbOrder] = await Promise.all([
          prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }),
          prisma.order.findUniqueOrThrow({
            where: { id: fixture.orderId },
            include: { items: true },
          }),
        ]);

        // O piso e o invariante inegociavel, vencedor qual for.
        expect(bill.totalCents).toBeGreaterThanOrEqual(bill.paidCents);

        if (cancelResult.status === 'fulfilled') {
          // Cancel venceu: conta zerada, nenhum centavo entrou.
          expect(bill.totalCents).toBe(0);
          expect(bill.paidCents).toBe(0);
          expect(dbOrder.status).toBe(OrderStatus.CANCELLED);
        } else {
          // Pagamento venceu: cancel foi recusado pelo piso e nada dele sobrou.
          expect(bill.totalCents).toBe(ORDER_TOTAL_CENTS);
          expect(bill.paidCents).toBe(PARTIAL_PAYMENT_CENTS);
          expect(bill.status).toBe(BillStatus.PARTIALLY_PAID);
          expect(dbOrder.status).toBe(OrderStatus.SENT);
          expect(dbOrder.items).toHaveLength(1);
          expect(dbOrder.items[0].status).toBe(OrderItemStatus.SENT);
          expect((cancelResult.reason as Error).message).toContain(
            'abaixo do que ja foi recebido',
          );
        }
      }),
  );
});

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function seedSentOrder(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const productId = randomUUID();
  const orderId = randomUUID();
  const orderItemId = randomUUID();
  const billId = randomUUID();
  const billItemId = randomUUID();
  const sentAt = new Date();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `cancel-payment-race-branch-${randomUUID()}`,
    },
  });
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId,
      code: `M-${randomUUID().slice(0, 8)}`,
      capacity: 4,
      status: TableStatus.OCCUPIED,
    },
  });
  await prisma.tableSession.create({
    data: {
      id: tableSessionId,
      tenantId,
      branchId,
      tableId,
      status: TableSessionStatus.OPEN,
      openedBy: 'integration-actor',
    },
  });
  await prisma.restaurantTable.update({
    where: { id: tableId },
    data: { currentSessionId: tableSessionId },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Item enviado',
      priceCents: ORDER_TOTAL_CENTS,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      tableSessionId,
      status: OrderStatus.SENT,
      subtotalCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
      sentAt,
      createdBy: 'integration-actor',
    },
  });
  await prisma.orderItem.create({
    data: {
      id: orderItemId,
      tenantId,
      branchId,
      orderId,
      productId,
      quantity: 1,
      unitPriceCents: ORDER_TOTAL_CENTS,
      status: OrderItemStatus.SENT,
      sentAt,
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      tableSessionId,
      status: BillStatus.OPEN,
      subtotalCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
    },
  });
  await prisma.billItem.create({
    data: {
      id: billItemId,
      tenantId,
      branchId,
      billId,
      orderItemId,
      nameSnapshot: 'Item enviado',
      quantity: 1,
      unitPriceCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
    },
  });

  return {
    tenantId,
    branchId,
    orderId,
    orderItemId,
    billId,
    billItemId,
  };
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'caixa@mawall.invalid',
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
