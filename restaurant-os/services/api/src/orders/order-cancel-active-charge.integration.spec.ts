import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PaymentChargeRail,
  PaymentChargeStatus,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { OrdersService } from './orders.service';

jest.setTimeout(30_000);

const ORDER_TOTAL_CENTS = 4_000;

/**
 * CANCELAR PEDIDO ENVIADO COM COBRANCA ONLINE ATIVA (achado CACE-MONEY-04).
 *
 * `applyDiscount` e `registerPaymentInternal` recusam reduzir o total de uma
 * conta com cobranca PENDING/PAID viva. `OrdersService.cancel` reduzia o total
 * pelo outro lado — apagando as linhas da conta — sem olhar cobranca nenhuma:
 * o pedido caia, o total ia a zero e o QR continuava cobravel pelo valor
 * antigo do lado do provedor.
 *
 * Nao existe porta para cancelar um QR no provedor, entao a regra e recusar
 * com o mesmo codigo da conta (`PIX_CHARGE_ACTIVE`) e nao escrever nada.
 *
 * A GUARDA PRECISA CONHECER O VOCABULARIO INTEIRO (02/09/2026). Ela nasceu
 * lendo `['PENDING','PAID']`, quando esses eram todos os estados vivos. O
 * cluster do chargeback acrescentou DISPUTED — que vem de PAID e e o estado
 * que o comentario dela descreve por extenso: o dinheiro entrou e ainda nao
 * virou lancamento (na mediacao o razao nao muda, entao a conta segue com
 * `paidCents: 0`). Sem ele na lista, o cancelamento passava, o estoque
 * voltava e a conta direta era CANCELADA pelo CAS de `paidCents: 0` — e se a
 * casa ganhasse a disputa, a cobranca voltava a PAID apontando para uma conta
 * cancelada. CHARGED_BACK fica de fora de proposito: ali o dinheiro ja saiu e
 * o razao ja recebeu o estorno forcado.
 *
 * A CONTA TEM DOIS ENDERECOS. A de mesa e da sessao (`Bill.tableSessionId`);
 * a de balcao, delivery, link publico e canal/iFood pago na entrega e do
 * PEDIDO (`Bill.orderId`, `tableSessionId` nulo). As duas aceitam reserva de
 * QR pela mesma porta do painel, e ate 02/09/2026 a guarda so enxergava a
 * primeira — os casos "conta DIRETA" abaixo sao a prova do segundo endereco.
 */
describe('OrdersService.cancel com cobranca online ativa na conta', () => {
  let prisma: PrismaService;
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
        requireCancelReason: false,
        allowCancelSentOrderBeforePreparation: true,
      }),
    } as unknown as SettingsService;
    const stock = {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
    } as unknown as StockService;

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
        name: 'Orders active charge tenant',
        slug: `orders-active-charge-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.paymentCharge.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it.each([
    ['PENDING', PaymentChargeStatus.PENDING],
    ['PAID', PaymentChargeStatus.PAID],
    ['DISPUTED', PaymentChargeStatus.DISPUTED],
  ] as const)(
    'cobranca %s na conta recusa o cancelamento com PIX_CHARGE_ACTIVE e nao escreve nada',
    async (_label, status) => {
      await tenantFixture.runInTenant(async () => {
        const fixture = await seedSentOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        const chargeId = await seedCharge(prisma, fixture, status);

        await expect(
          orders.cancel(user, fixture.orderId, {
            reason: 'Cliente desistiu antes do preparo',
          }),
        ).rejects.toMatchObject({
          response: { code: 'PIX_CHARGE_ACTIVE' },
        });

        const [order, bill, billItems, charge] = await Promise.all([
          prisma.order.findUniqueOrThrow({
            where: { id: fixture.orderId },
            include: { items: true },
          }),
          prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }),
          prisma.billItem.count({ where: { billId: fixture.billId } }),
          prisma.paymentCharge.findUniqueOrThrow({ where: { id: chargeId } }),
        ]);
        // A transacao reverteu por inteiro: pedido vivo, linha na conta, total
        // igual ao que o QR cobra, cobranca intacta.
        expect(order.status).toBe(OrderStatus.SENT);
        expect(order.items[0].status).toBe(OrderItemStatus.SENT);
        expect(billItems).toBe(1);
        expect(bill.totalCents).toBe(ORDER_TOTAL_CENTS);
        expect(charge.status).toBe(status);
      });
    },
  );

  ti(
    'cobranca ja fechada (EXPIRED) nao trava: o cancelamento segue e a conta cai',
    async () => {
      const fixture = await seedSentOrder(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      await seedCharge(prisma, fixture, PaymentChargeStatus.EXPIRED);

      const cancelled = await orders.cancel(user, fixture.orderId, {
        reason: 'Cliente desistiu antes do preparo',
      });
      expect(cancelled.status).toBe(OrderStatus.CANCELLED);

      const [bill, billItems] = await Promise.all([
        prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }),
        prisma.billItem.count({ where: { billId: fixture.billId } }),
      ]);
      expect(billItems).toBe(0);
      expect(bill.totalCents).toBe(0);
    },
  );

  ti(
    'intencao armada na maquininha (TERMINAL) recusa com o mesmo codigo e a frase da maquininha',
    async () => {
      // Conservador e correto para dinheiro: a intencao PENDING na maquininha
      // e cobranca viva. So a frase muda — o gesto do operador e concluir ou
      // cancelar na maquininha, nao esperar QR expirar.
      const fixture = await seedSentOrder(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      await seedCharge(
        prisma,
        fixture,
        PaymentChargeStatus.PENDING,
        PaymentChargeRail.TERMINAL,
      );

      await expect(
        orders.cancel(user, fixture.orderId, { reason: 'Cliente desistiu' }),
      ).rejects.toMatchObject({
        response: {
          code: 'PIX_CHARGE_ACTIVE',
          message: expect.stringContaining('maquininha') as unknown,
        },
      });
    },
  );

  it.each([
    ['PENDING', PaymentChargeStatus.PENDING],
    ['PAID', PaymentChargeStatus.PAID],
    ['DISPUTED', PaymentChargeStatus.DISPUTED],
  ] as const)(
    'cobranca %s na conta DIRETA do pedido (Bill.orderId) tambem recusa com PIX_CHARGE_ACTIVE e nao escreve nada',
    async (_label, status) => {
      await tenantFixture.runInTenant(async () => {
        // O cenario da lente: pedido do iFood pago na entrega, materializado
        // com itens SENT e reclassificado a mao (sem vinculo), com QR
        // reservado pelo painel na conta direta.
        const fixture = await seedSentDirectOrder(prisma, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        const chargeId = await seedCharge(prisma, fixture, status);

        await expect(
          orders.cancel(user, fixture.orderId, {
            reason: 'Cliente desistiu antes do preparo',
          }),
        ).rejects.toMatchObject({
          response: { code: 'PIX_CHARGE_ACTIVE' },
        });

        const [order, bill, billItems, charge] = await Promise.all([
          prisma.order.findUniqueOrThrow({
            where: { id: fixture.orderId },
            include: { items: true },
          }),
          prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }),
          prisma.billItem.count({ where: { billId: fixture.billId } }),
          prisma.paymentCharge.findUniqueOrThrow({ where: { id: chargeId } }),
        ]);
        expect(order.status).toBe(OrderStatus.SENT);
        expect(order.items[0].status).toBe(OrderItemStatus.SENT);
        expect(bill.status).toBe(BillStatus.PAYMENT_REQUESTED);
        expect(bill.totalCents).toBe(ORDER_TOTAL_CENTS);
        expect(billItems).toBe(1);
        expect(charge.status).toBe(status);
      });
    },
  );

  ti(
    'conta DIRETA sem cobranca: o pedido cai e a conta e cancelada junto, com as linhas preservadas',
    async () => {
      const fixture = await seedSentDirectOrder(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      const cancelled = await orders.cancel(user, fixture.orderId, {
        reason: 'Cliente desistiu antes do preparo',
      });
      expect(cancelled.status).toBe(OrderStatus.CANCELLED);

      const [bill, billItems] = await Promise.all([
        prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }),
        prisma.billItem.count({ where: { billId: fixture.billId } }),
      ]);
      // Como no CAN do parceiro: a conta a receber de um pedido que nao existe
      // mais nao fica viva para o caixa receber por ela.
      expect(bill.status).toBe(BillStatus.CANCELLED);
      expect(bill.closedBy).toBe('integration-actor');
      expect(bill.closedAt).not.toBeNull();
      // As linhas sao o historico do que foi vendido e cancelado.
      expect(billItems).toBe(1);
    },
  );

  ti(
    'conta DIRETA com pagamento registrado nao deixa cancelar: estorno e decisao humana no caixa',
    async () => {
      const fixture = await seedSentDirectOrder(prisma, tenantId, {
        paidCents: 1_000,
      });
      const user = actor(fixture.tenantId, fixture.branchId);

      await expect(
        orders.cancel(user, fixture.orderId, { reason: 'Cliente desistiu' }),
      ).rejects.toMatchObject({
        response: { code: 'BILL_HAS_PAYMENT' },
      });

      const [order, bill] = await Promise.all([
        prisma.order.findUniqueOrThrow({
          where: { id: fixture.orderId },
          include: { items: true },
        }),
        prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }),
      ]);
      expect(order.status).toBe(OrderStatus.SENT);
      expect(order.items[0].status).toBe(OrderItemStatus.SENT);
      expect(bill.status).toBe(BillStatus.PARTIALLY_PAID);
      expect(bill.paidCents).toBe(1_000);
    },
  );
});

async function seedCharge(
  prisma: PrismaService,
  fixture: { tenantId: string; branchId: string; billId: string },
  status: PaymentChargeStatus,
  rail: PaymentChargeRail = PaymentChargeRail.PIX,
) {
  const created = await prisma.paymentCharge.create({
    data: {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      billId: fixture.billId,
      provider: 'mercadopago',
      providerChargeId: `MP-${randomUUID()}`,
      environment: 'production',
      rail,
      amountCents: ORDER_TOTAL_CENTS,
      status,
      /*
       * DISPUTED VEM DE PAID, e por isso carrega os dois carimbos: o dinheiro
       * entrou (`paidAt`) e depois foi contestado (`disputedAt`). E exatamente
       * o estado que o comentario da guarda descreve — dinheiro que entrou e
       * ainda nao virou lancamento —, porque na mediacao o razao NAO muda: a
       * conta segue com `paidCents: 0`.
       */
      paidAt:
        status === PaymentChargeStatus.PAID ||
        status === PaymentChargeStatus.DISPUTED
          ? new Date()
          : null,
      disputedAt:
        status === PaymentChargeStatus.DISPUTED ? new Date() : undefined,
      createdBy: 'integration-actor',
      expiresAt: new Date(Date.now() + 15 * 60_000),
    },
    select: { id: true },
  });
  return created.id;
}

async function seedSentOrder(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const productId = randomUUID();
  const orderId = randomUUID();
  const orderItemId = randomUUID();
  const billId = randomUUID();
  const sentAt = new Date();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `order-cancel-charge-branch-${randomUUID()}`,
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

  return { tenantId, branchId, orderId, orderItemId, billId };
}

/**
 * Pedido de canal pago na entrega, como `channel-order-materializer.ts` e
 * `channel-bill.ts` o deixam: sem sessao de mesa, itens SENT (o unico escritor
 * que deixa item SENT depois do envio), origem IFOOD SEM vinculo (o caso
 * "reclassificado a mao", cancelavel por aqui) e a conta DIRETA
 * (`Bill.orderId`, `tableSessionId` nulo) a receber.
 */
async function seedSentDirectOrder(
  prisma: PrismaService,
  tenantId: string,
  options: { paidCents?: number } = {},
) {
  const branchId = randomUUID();
  const productId = randomUUID();
  const orderId = randomUUID();
  const orderItemId = randomUUID();
  const billId = randomUUID();
  const sentAt = new Date();
  const paidCents = options.paidCents ?? 0;

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `order-cancel-direct-branch-${randomUUID()}`,
    },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Item de canal',
      priceCents: ORDER_TOTAL_CENTS,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      tableSessionId: null,
      channel: OrderChannel.DELIVERY,
      origin: OrderOrigin.IFOOD,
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
      tableSessionId: null,
      orderId,
      channel: OrderChannel.DELIVERY,
      status:
        paidCents > 0
          ? BillStatus.PARTIALLY_PAID
          : BillStatus.PAYMENT_REQUESTED,
      subtotalCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
      paidCents,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      orderItemId,
      nameSnapshot: 'Item de canal',
      quantity: 1,
      unitPriceCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
    },
  });

  return { tenantId, branchId, orderId, orderItemId, billId };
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
