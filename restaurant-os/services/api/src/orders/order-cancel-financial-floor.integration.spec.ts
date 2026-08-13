import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PaymentMethod,
  StationType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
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

jest.setTimeout(30_000);

const ORDER_TOTAL_CENTS = 4_000;
const PARTIAL_PAYMENT_CENTS = 2_500;

describe('OrdersService cancellation financial floor', () => {
  let prisma: PrismaService;
  let bills: BillsService;
  let orders: OrdersService;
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

    bills = new BillsService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      wallet,
      NOOP_DOMAIN_EVENTS,
      new IdempotencyService(prisma),
    );
    orders = new OrdersService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      NOOP_DOMAIN_EVENTS,
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Orders financial floor tenant',
        slug: `orders-financial-floor-${randomUUID()}`,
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
    await prisma.onModuleDestroy();
  });

  ti(
    'recusa cancelar pedido enviado quando remover seus itens deixaria a conta abaixo do recebido',
    async () => {
      const fixture = await seedSentOrder(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      await bills.requestPayment(user, fixture.billId, {});
      await bills.registerPayment(
        user,
        fixture.billId,
        {
          method: PaymentMethod.CASH,
          amountCents: PARTIAL_PAYMENT_CENTS,
        },
        `partial-payment-${randomUUID()}`,
      );

      const partiallyPaid = await bills.findOne(user, fixture.billId);
      expect(partiallyPaid.status).toBe(BillStatus.PARTIALLY_PAID);
      expect(partiallyPaid.totalCents).toBe(ORDER_TOTAL_CENTS);
      expect(partiallyPaid.paidCents).toBe(PARTIAL_PAYMENT_CENTS);

      await expect(
        orders.cancel(user, fixture.orderId, {
          reason: 'Cliente desistiu antes do preparo',
        }),
      ).rejects.toThrow('abaixo do que ja foi recebido');

      const [order, bill, billItem] = await Promise.all([
        prisma.order.findUniqueOrThrow({
          where: { id: fixture.orderId },
          include: { items: true },
        }),
        prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }),
        prisma.billItem.findUniqueOrThrow({
          where: { id: fixture.billItemId },
        }),
      ]);

      expect(order.status).toBe(OrderStatus.SENT);
      expect(order.items).toHaveLength(1);
      expect(order.items[0].status).toBe(OrderItemStatus.SENT);
      expect(billItem.orderItemId).toBe(fixture.orderItemId);
      expect(bill.totalCents).toBe(ORDER_TOTAL_CENTS);
      expect(bill.paidCents).toBe(PARTIAL_PAYMENT_CENTS);
      expect(bill.status).toBe(BillStatus.PARTIALLY_PAID);
    },
  );

  ti(
    'pagina 101 candidatos de auto-print e congela insert posterior ao asOf',
    async () => {
      const branchId = randomUUID();
      const stationId = randomUUID();
      const asOf = new Date(Date.now() - 1_000);
      const since = new Date(asOf.getTime() - 5 * 60_000);
      const scheduledOrderId = randomUUID();
      const candidates = Array.from({ length: 101 }, (_, index) => ({
        id: index === 0 ? scheduledOrderId : randomUUID(),
        ticketId: randomUUID(),
        ticketCreatedAt: new Date(asOf.getTime() - (101 - index) * 1_000),
      }));
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `auto-print-branch-${randomUUID()}`,
        },
      });
      await prisma.kitchenStation.create({
        data: {
          id: stationId,
          tenantId,
          branchId,
          name: 'Kitchen',
          type: StationType.KITCHEN,
        },
      });
      await prisma.order.createMany({
        data: candidates.map((order, index) => ({
          id: order.id,
          tenantId,
          branchId,
          channel: OrderChannel.DELIVERY,
          origin: OrderOrigin.IFOOD,
          originRef: `candidate-${index}`,
          status: OrderStatus.SENT,
          createdBy: 'integration-actor',
          sentAt:
            order.id === scheduledOrderId
              ? new Date(since.getTime() - 24 * 60 * 60_000)
              : order.ticketCreatedAt,
        })),
      });
      await prisma.kitchenTicket.createMany({
        data: candidates.map((order) => ({
          id: order.ticketId,
          tenantId,
          branchId,
          orderId: order.id,
          kitchenStationId: stationId,
          createdAt: order.ticketCreatedAt,
        })),
      });

      const codec = new OpaqueCursorCodec({
        getOrThrow: () => 'auto-print-database-cursor-secret-32-bytes',
      } as unknown as ConfigService);
      const scope = {
        tenantId,
        branchId,
        resource: 'orders-auto-print-candidates',
        filters: { since: since.toISOString() },
      };
      const firstRequest = codec.prepare({ limit: 100 }, scope, asOf);
      const firstRows = await orders.findAutoPrintCandidatePage(
        actor(tenantId, branchId),
        since,
        firstRequest,
      );
      const firstPage = codec.page(
        firstRows,
        firstRequest,
        ({ cursorPosition }) => cursorPosition,
      );
      expect(firstPage.items).toHaveLength(100);
      expect(firstPage.hasMore).toBe(true);

      const concurrentOrderId = randomUUID();
      const concurrentTicketId = randomUUID();
      await prisma.order.create({
        data: {
          id: concurrentOrderId,
          tenantId,
          branchId,
          channel: OrderChannel.DELIVERY,
          origin: OrderOrigin.IFOOD,
          originRef: 'candidate-concurrent',
          status: OrderStatus.SENT,
          createdBy: 'integration-actor',
          sentAt: new Date(asOf.getTime() + 1),
        },
      });
      await prisma.kitchenTicket.create({
        data: {
          id: concurrentTicketId,
          tenantId,
          branchId,
          orderId: concurrentOrderId,
          kitchenStationId: stationId,
          createdAt: new Date(asOf.getTime() + 1),
        },
      });

      const secondRequest = codec.prepare(
        { limit: 100, cursor: firstPage.nextCursor! },
        scope,
        new Date(),
      );
      const secondRows = await orders.findAutoPrintCandidatePage(
        actor(tenantId, branchId),
        since,
        secondRequest,
      );
      const secondPage = codec.page(
        secondRows,
        secondRequest,
        ({ cursorPosition }) => cursorPosition,
      );
      const all = [...firstPage.items, ...secondPage.items];

      expect(secondPage.items).toHaveLength(1);
      expect(secondPage.hasMore).toBe(false);
      expect(secondPage.asOf).toBe(firstPage.asOf);
      expect(new Set(all.map((item) => item.ticketId)).size).toBe(101);
      expect(all.some((item) => item.ticketId === concurrentTicketId)).toBe(
        false,
      );
      const scheduled = all.find((item) => item.order.id === scheduledOrderId);
      expect(scheduled?.candidateAt).toBe(
        candidates[0].ticketCreatedAt.toISOString(),
      );
    },
  );
});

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
      slug: `order-cancel-floor-branch-${randomUUID()}`,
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
