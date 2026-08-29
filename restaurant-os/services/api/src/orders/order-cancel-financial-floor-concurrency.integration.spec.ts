import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderItemStatus,
  OrderStatus,
  PaymentMethod,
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

jest.setTimeout(90_000);

const ORDER_TOTAL_CENTS = 4_000;
const PARTIAL_PAYMENT_CENTS = 2_500;
const SLICE_PAYMENT_CENTS = 1_000;
/**
 * Numero de CONEXOES independentes disputando o mesmo pedido. Cada contendor
 * tem o proprio PrismaService (pool proprio), o proprio OrdersService e o
 * proprio BillsService — a disputa acontece no Postgres, nao dentro de um
 * unico pool serializado pelo cliente.
 */
const CONTENDERS = 6;

/**
 * PAY-FINANCIAL-FLOOR-001 — provas de CONCORRENCIA e REPLAY/IDEMPOTENCIA.
 *
 * O spec sequencial (`order-cancel-financial-floor.integration.spec.ts`)
 * prova que o piso `total >= pago` recusa UM cancelamento. O spec de corrida
 * a dois (`order-cancel-payment-race.integration.spec.ts`) prova a disputa
 * cancel x pagamento com um holder de lock. Este arquivo fecha o que falta
 * para o registro do programa:
 *
 *   CONCORRENCIA — N contendores em conexoes separadas, `Promise.all`, sem
 *   holder artificial: N cancelamentos do mesmo pedido, N cancelamentos contra
 *   uma conta com dinheiro recebido, e uma mistura de pagamentos com chaves
 *   distintas e cancelamentos. Em toda serializacao: no maximo um cancelamento
 *   vence, `total >= pago`, `soma dos lancamentos == pago` e NENHUM
 *   `ExternalPaymentRecord` some.
 *
 *   REPLAY — a mesma chave de idempotencia N vezes (em paralelo e em
 *   sequencia) produz exatamente UM lancamento; a mesma chave com payload
 *   diferente e recusada sem efeito; cancelar um pedido ja cancelado e no-op
 *   (recusado com "Pedido ja cancelado" e o estado — carimbo, eventos,
 *   auditoria — fica identico).
 */
describe('PAY-FINANCIAL-FLOOR-001: piso financeiro sob concorrencia e replay', () => {
  let prisma: PrismaService;
  let contenders: Array<{
    prisma: PrismaService;
    orders: OrdersService;
    bills: BillsService;
  }>;
  let audit: { create: jest.Mock; createWithin: jest.Mock };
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

    audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    };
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

    contenders = [];
    for (let index = 0; index < CONTENDERS; index += 1) {
      const client = harness.createPrisma(configService(databaseUrl));
      await client.onModuleInit();
      contenders.push({
        prisma: client,
        orders: new OrdersService(
          client,
          audit as unknown as AuditLogService,
          realtime,
          settings,
          stock,
          NOOP_DOMAIN_EVENTS,
        ),
        bills: new BillsService(
          client,
          audit as unknown as AuditLogService,
          realtime,
          settings,
          stock,
          wallet,
          NOOP_DOMAIN_EVENTS,
          new IdempotencyService(client),
        ),
      });
    }
  });

  beforeEach(async () => {
    audit.create.mockClear();
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Financial floor concurrency tenant',
        slug: `floor-concurrency-${randomUUID()}`,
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
    for (const contender of contenders ?? []) {
      await contender.prisma.onModuleDestroy();
    }
    await prisma.onModuleDestroy();
  });

  describe('concorrencia', () => {
    ti(
      'concorrencia: N cancelamentos simultaneos contra conta com dinheiro recebido — todos recusados pelo piso, lancamento intacto',
      async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        const first = contenders[0];

        await first.bills.requestPayment(user, fixture.billId, {});
        await first.bills.registerPayment(
          user,
          fixture.billId,
          { method: PaymentMethod.CASH, amountCents: PARTIAL_PAYMENT_CENTS },
          `partial-${randomUUID()}`,
        );

        const results = await Promise.allSettled(
          contenders.map((contender) =>
            contender.orders.cancel(user, fixture.orderId, {
              reason: 'Cliente desistiu antes do preparo',
            }),
          ),
        );

        // Piso: com dinheiro recebido nenhum cancelamento pode vencer, nao
        // importa quantos cheguem ao mesmo tempo nem em que ordem o Postgres
        // os serialize.
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(0);
        for (const result of results) {
          expect(result.status).toBe('rejected');
          expect((result as PromiseRejectedResult).reason.message).toContain(
            'abaixo do que ja foi recebido',
          );
        }

        const state = await snapshot(prisma, fixture);
        expect(state.order.status).toBe(OrderStatus.SENT);
        expect(state.order.items).toHaveLength(1);
        expect(state.order.items[0].status).toBe(OrderItemStatus.SENT);
        expect(state.billItems).toBe(1);
        expect(state.bill.totalCents).toBe(ORDER_TOTAL_CENTS);
        expect(state.bill.paidCents).toBe(PARTIAL_PAYMENT_CENTS);
        expect(state.bill.status).toBe(BillStatus.PARTIALLY_PAID);
        // Nenhum registro financeiro apagado.
        expect(state.payments).toHaveLength(1);
        expect(state.payments[0].amountCents).toBe(PARTIAL_PAYMENT_CENTS);
        expect(state.cancelEvents).toBe(0);
        expect(cancelAudits(audit)).toBe(0);
      },
    );

    ti(
      'concorrencia: N cancelamentos simultaneos do mesmo pedido sem pagamento — exatamente um vence, os demais recusados, um unico evento',
      async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);

        const results = await Promise.allSettled(
          contenders.map((contender) =>
            contender.orders.cancel(user, fixture.orderId, {
              reason: 'Cliente desistiu antes do preparo',
            }),
          ),
        );

        const fulfilled = results.filter((r) => r.status === 'fulfilled');
        const rejected = results.filter(
          (r): r is PromiseRejectedResult => r.status === 'rejected',
        );
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(CONTENDERS - 1);
        for (const result of rejected) {
          expect(result.reason.message).toBe('Pedido já cancelado');
        }

        const state = await snapshot(prisma, fixture);
        expect(state.order.status).toBe(OrderStatus.CANCELLED);
        expect(state.order.cancelledAt).not.toBeNull();
        expect(state.order.items.every((i) => i.status === 'CANCELLED')).toBe(
          true,
        );
        expect(state.billItems).toBe(0);
        expect(state.bill.totalCents).toBe(0);
        expect(state.bill.paidCents).toBe(0);
        expect(state.payments).toHaveLength(0);
        // Um vencedor => um evento de sessao e uma linha de auditoria. Mais de
        // um significaria que dois cancelamentos commitaram o mesmo pedido.
        expect(state.cancelEvents).toBe(1);
        expect(cancelAudits(audit)).toBe(1);
      },
    );

    ti(
      'concorrencia: pagamentos com chaves distintas x cancelamentos em paralelo — total >= pago, soma dos lancamentos == pago, no maximo um cancelamento vence',
      async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        await contenders[0].bills.requestPayment(user, fixture.billId, {});

        // 3 pagamentos de 1000 (chaves distintas) + 3 cancelamentos, cada um
        // na propria conexao, todos disparados no mesmo tick.
        const paymentContenders = contenders.slice(0, 3);
        const cancelContenders = contenders.slice(3, 6);
        const [paymentResults, cancelResults] = await Promise.all([
          Promise.allSettled(
            paymentContenders.map((contender) =>
              contender.bills.registerPayment(
                user,
                fixture.billId,
                {
                  method: PaymentMethod.CASH,
                  amountCents: SLICE_PAYMENT_CENTS,
                },
                `slice-${randomUUID()}`,
              ),
            ),
          ),
          Promise.allSettled(
            cancelContenders.map((contender) =>
              contender.orders.cancel(user, fixture.orderId, {
                reason: 'Cliente desistiu antes do preparo',
              }),
            ),
          ),
        ]);

        const paymentsWon = paymentResults.filter(
          (r) => r.status === 'fulfilled',
        ).length;
        const cancelsWon = cancelResults.filter(
          (r) => r.status === 'fulfilled',
        ).length;
        expect(cancelsWon).toBeLessThanOrEqual(1);

        const state = await snapshot(prisma, fixture);
        // Os invariantes que valem em QUALQUER serializacao.
        expect(state.bill.totalCents).toBeGreaterThanOrEqual(
          state.bill.paidCents,
        );
        expect(state.payments.reduce((sum, p) => sum + p.amountCents, 0)).toBe(
          state.bill.paidCents,
        );
        expect(state.payments).toHaveLength(paymentsWon);
        expect(state.bill.paidCents).toBe(paymentsWon * SLICE_PAYMENT_CENTS);

        if (cancelsWon === 1) {
          // Cancelamento venceu: so pode ter vencido com ZERO dinheiro na
          // conta, e depois dele nenhum pagamento encontra conta elegivel.
          expect(paymentsWon).toBe(0);
          expect(state.order.status).toBe(OrderStatus.CANCELLED);
          expect(state.bill.totalCents).toBe(0);
          expect(state.cancelEvents).toBe(1);
        } else {
          // Algum pagamento entrou primeiro: o piso recusou TODOS os
          // cancelamentos e o pedido continua de pe.
          expect(paymentsWon).toBeGreaterThanOrEqual(1);
          expect(state.order.status).toBe(OrderStatus.SENT);
          expect(state.billItems).toBe(1);
          expect(state.bill.totalCents).toBe(ORDER_TOTAL_CENTS);
          expect(state.cancelEvents).toBe(0);
          for (const result of cancelResults) {
            expect(result.status).toBe('rejected');
            expect((result as PromiseRejectedResult).reason.message).toContain(
              'abaixo do que ja foi recebido',
            );
          }
        }
        expect(cancelAudits(audit)).toBe(cancelsWon);
      },
    );
  });

  describe('replay', () => {
    ti(
      'replay: a mesma chave de idempotencia N vezes em paralelo registra exatamente um lancamento',
      async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        await contenders[0].bills.requestPayment(user, fixture.billId, {});
        const key = `replay-parallel-${randomUUID()}`;

        const results = await Promise.allSettled(
          contenders.map((contender) =>
            contender.bills.registerPayment(
              user,
              fixture.billId,
              {
                method: PaymentMethod.CASH,
                amountCents: PARTIAL_PAYMENT_CENTS,
              },
              key,
            ),
          ),
        );

        // Cada replica ou devolve a conta (replay/recuperacao do mesmo
        // comando) ou e recusada como "comando em andamento" — nunca registra
        // um segundo pagamento.
        const fulfilled = results.filter((r) => r.status === 'fulfilled');
        expect(fulfilled.length).toBeGreaterThanOrEqual(1);
        for (const result of results) {
          if (result.status === 'rejected') {
            const reason = result.reason as { response?: { code?: string } };
            expect(reason.response?.code).toMatch(
              /^IDEMPOTENCY_(COMMAND_PENDING|OUTCOME_UNKNOWN|COMMAND_NOT_EXECUTABLE)$/,
            );
          } else {
            expect((result.value as { paidCents: number }).paidCents).toBe(
              PARTIAL_PAYMENT_CENTS,
            );
          }
        }

        const state = await snapshot(prisma, fixture);
        expect(state.payments).toHaveLength(1);
        expect(state.payments[0].amountCents).toBe(PARTIAL_PAYMENT_CENTS);
        expect(state.bill.paidCents).toBe(PARTIAL_PAYMENT_CENTS);
        expect(state.bill.totalCents).toBe(ORDER_TOTAL_CENTS);
        expect(state.bill.status).toBe(BillStatus.PARTIALLY_PAID);
        const keys = await prisma.idempotencyKey.findMany({
          where: { tenantId, key },
          select: { status: true },
        });
        expect(keys).toHaveLength(1);
        expect(keys[0].status).toBe('COMPLETED');
      },
    );

    ti(
      'replay: a mesma chave N vezes em sequencia devolve o mesmo recibo e nao duplica o lancamento',
      async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        await contenders[0].bills.requestPayment(user, fixture.billId, {});
        const key = `replay-sequential-${randomUUID()}`;
        const dto = {
          method: PaymentMethod.CASH,
          amountCents: PARTIAL_PAYMENT_CENTS,
        };

        const original = await contenders[0].bills.registerPayment(
          user,
          fixture.billId,
          dto,
          key,
        );
        for (const contender of contenders) {
          const replayed = await contender.bills.registerPayment(
            user,
            fixture.billId,
            dto,
            key,
          );
          expect(replayed.id).toBe(original.id);
          expect(replayed.paidCents).toBe(PARTIAL_PAYMENT_CENTS);
          expect(replayed.totalCents).toBe(ORDER_TOTAL_CENTS);
        }

        const state = await snapshot(prisma, fixture);
        expect(state.payments).toHaveLength(1);
        expect(state.bill.paidCents).toBe(PARTIAL_PAYMENT_CENTS);
      },
    );

    ti(
      'replay: a mesma chave com payload diferente e recusada sem efeito',
      async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        await contenders[0].bills.requestPayment(user, fixture.billId, {});
        const key = `replay-mismatch-${randomUUID()}`;

        await contenders[0].bills.registerPayment(
          user,
          fixture.billId,
          { method: PaymentMethod.CASH, amountCents: PARTIAL_PAYMENT_CENTS },
          key,
        );
        await expect(
          contenders[1].bills.registerPayment(
            user,
            fixture.billId,
            { method: PaymentMethod.CASH, amountCents: SLICE_PAYMENT_CENTS },
            key,
          ),
        ).rejects.toThrow(
          'Chave de idempotencia reutilizada com payload diferente.',
        );

        const state = await snapshot(prisma, fixture);
        expect(state.payments).toHaveLength(1);
        expect(state.bill.paidCents).toBe(PARTIAL_PAYMENT_CENTS);
      },
    );

    ti(
      'replay: cancelar pedido ja cancelado e no-op — recusado e estado, carimbo e eventos identicos',
      async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);

        await contenders[0].orders.cancel(user, fixture.orderId, {
          reason: 'Cliente desistiu antes do preparo',
        });
        const before = await snapshot(prisma, fixture);
        expect(before.order.status).toBe(OrderStatus.CANCELLED);
        expect(before.cancelEvents).toBe(1);
        const auditsBefore = cancelAudits(audit);
        expect(auditsBefore).toBe(1);

        // Replay sequencial e paralelo do mesmo comando sobre o mesmo pedido.
        for (const contender of contenders) {
          await expect(
            contender.orders.cancel(user, fixture.orderId, {
              reason: 'Replay do cancelamento',
            }),
          ).rejects.toThrow('Pedido já cancelado');
        }
        const parallel = await Promise.allSettled(
          contenders.map((contender) =>
            contender.orders.cancel(user, fixture.orderId, {
              reason: 'Replay paralelo do cancelamento',
            }),
          ),
        );
        expect(parallel.every((r) => r.status === 'rejected')).toBe(true);

        const after = await snapshot(prisma, fixture);
        expect(after.order.status).toBe(OrderStatus.CANCELLED);
        expect(after.order.cancelledAt?.toISOString()).toBe(
          before.order.cancelledAt?.toISOString(),
        );
        expect(after.order.cancelReason).toBe(before.order.cancelReason);
        expect(after.order.updatedAt.toISOString()).toBe(
          before.order.updatedAt.toISOString(),
        );
        expect(after.cancelEvents).toBe(before.cancelEvents);
        expect(after.bill).toEqual(before.bill);
        expect(after.payments).toEqual(before.payments);
        expect(cancelAudits(audit)).toBe(auditsBefore);
      },
    );
  });
});

function cancelAudits(audit: { create: jest.Mock }) {
  return audit.create.mock.calls.filter(
    ([entry]) => (entry as { action?: string }).action === 'order.cancelled',
  ).length;
}

async function snapshot(
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof seedSentOrder>>,
) {
  const [order, bill, billItems, payments, cancelEvents] = await Promise.all([
    prisma.order.findUniqueOrThrow({
      where: { id: fixture.orderId },
      include: { items: true },
    }),
    prisma.bill.findUniqueOrThrow({
      where: { id: fixture.billId },
      select: { totalCents: true, paidCents: true, status: true },
    }),
    prisma.billItem.count({
      where: { tenantId: fixture.tenantId, billId: fixture.billId },
    }),
    prisma.externalPaymentRecord.findMany({
      where: { tenantId: fixture.tenantId, billId: fixture.billId },
      select: { id: true, amountCents: true, idempotencyKeyId: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.tableSessionEvent.count({
      where: {
        tenantId: fixture.tenantId,
        tableSessionId: fixture.tableSessionId,
        type: 'order.cancelled',
      },
    }),
  ]);
  return { order, bill, billItems, payments, cancelEvents };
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
      slug: `floor-concurrency-branch-${randomUUID()}`,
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
    tableSessionId,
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
