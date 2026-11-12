import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderStatus,
  PaymentMethod,
  StationType,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { OrderAmendService } from '../orders/order-amend.service';
import { OrderCustomerBookService } from '../orders/order-customer-book.service';
import { OrdersService } from '../orders/orders.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BillsService } from './bills.service';

jest.setTimeout(60_000);

/**
 * A CONTA DE UMA ENTREGA CANCELADA — CONTRA O BANCO (revisao do #523, 12/11).
 *
 * O que importa e o que ficou GRAVADO numa transacao so: o "fechar sem
 * receber" cancela o PEDIDO pela porta do cancelamento (comanda, estoque,
 * conta, evento) e recusa quando ha dinheiro no meio do caminho — pagamento,
 * cobranca viva ou DEVOLUCAO EM CURSO. O "receber mesmo assim" tambem recusa
 * com devolucao em curso.
 */
describe('conta de entrega cancelada contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let direct: DirectOrderService;
  let bills: BillsService;
  let tenantId: string;
  let branchId: string;
  let cozinha: string;
  let calabresa: string;
  let refri: string;
  let mussarela: string;
  let realtime: RealtimeService & {
    emitToBranch: jest.Mock;
  };
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    const audit = new AuditLogService(prisma);
    realtime = {
      emitToBranch: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService & { emitToBranch: jest.Mock };
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    const book = new OrderCustomerBookService(prisma, audit, realtime);
    direct = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
      book,
    );
    const orders = new OrdersService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      events,
    );
    const amend = new OrderAmendService(
      prisma,
      direct,
      orders,
      stock,
      events,
      realtime,
      audit,
    );
    bills = new BillsService(
      prisma,
      audit,
      realtime,
      {
        getRegionalization: jest.fn().mockResolvedValue({
          locale: 'pt-BR',
          currency: 'BRL',
          timeZone: 'America/Sao_Paulo',
        }),
        ensureBranchSettings: jest.fn().mockResolvedValue({
          allowCourtesy: false,
          requireCourtesyReason: true,
          requireOpenCashRegisterForPayments: false,
          allowPartialPayments: true,
          allowOverpayment: false,
          serviceFeePercent: 0,
          currencyCode: 'BRL',
          currencyLocale: 'pt-BR',
        }),
      } as unknown as SettingsService,
      stock,
      {
        holdWithin: jest.fn(),
        lockEntryForCompensation: jest.fn().mockResolvedValue(undefined),
      } as unknown as CashWalletService,
      events,
      new IdempotencyService(prisma),
      undefined,
      amend,
    );
  });

  beforeEach(async () => {
    realtime.emitToBranch.mockClear();
    tenantId = randomUUID();
    branchId = randomUUID();
    cozinha = randomUUID();
    calabresa = randomUUID();
    refri = randomUUID();
    mussarela = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Caserita',
          slug: `caserita-${randomUUID()}`,
        },
      });
      // Baixa no envio: o "fechar sem receber" tem estoque para devolver.
      await prismaControl.branchSettings.create({
        data: { ...scope, stockConsumptionTiming: 'ON_ORDER_SENT' },
      });
      await prismaControl.kitchenStation.create({
        data: {
          ...scope,
          id: cozinha,
          name: 'Cozinha',
          type: StationType.KITCHEN,
        },
      });
      await prismaControl.product.createMany({
        data: [
          {
            ...scope,
            id: calabresa,
            kitchenStationId: cozinha,
            name: 'Calabresa',
            priceCents: 4_500,
          },
          {
            ...scope,
            id: refri,
            kitchenStationId: cozinha,
            name: 'Refri',
            priceCents: 800,
          },
        ],
      });
      await prismaControl.ingredient.create({
        data: {
          ...scope,
          id: mussarela,
          name: 'Mussarela',
          unit: 'UNIT',
          currentStock: 10,
        },
      });
      const recipe = await prismaControl.recipe.create({
        data: { ...scope, productId: calabresa },
      });
      await prismaControl.recipeItem.create({
        data: {
          ...scope,
          recipeId: recipe.id,
          ingredientId: mussarela,
          quantity: 1,
        },
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      const dono = { tenantId };
      await prismaControl.refundIntent.deleteMany({ where: dono });
      await prismaControl.paymentReversal.deleteMany({ where: dono });
      await prismaControl.externalPaymentRecord.deleteMany({ where: dono });
      await prismaControl.paymentCharge.deleteMany({ where: dono });
      await prismaControl.publicOrderTicket.deleteMany({ where: dono });
      await prismaControl.idempotencyKey.deleteMany({ where: dono });
      await prismaControl.outboxEvent.deleteMany({ where: dono });
      await prismaControl.eventStoreEntry.deleteMany({ where: dono });
      await prismaControl.stockMovement.deleteMany({ where: dono });
      await prismaControl.deliveryOrder.deleteMany({ where: dono });
      await prismaControl.order.deleteMany({ where: dono });
      await prismaControl.customer.deleteMany({ where: dono });
      await prismaControl.recipeItem.deleteMany({ where: dono });
      await prismaControl.recipe.deleteMany({ where: dono });
      await prismaControl.product.deleteMany({ where: dono });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  const caixa = (): JwtPayload => ({
    sub: randomUUID(),
    tenantId,
    branchId,
    email: 'caixa@caserita.tld',
  });

  /** Pedido de entrega com a corrida JA cancelada pela Central de Rotas. */
  const entregaCancelada = async (
    options: {
      semCorrida?: boolean;
      corrida?: string;
      itens?: Array<{ productId: string; quantity: number }>;
    } = {},
  ) => {
    const { order } = await direct.create(caixa(), {
      channel: OrderChannel.DELIVERY,
      customerName: 'Ranier',
      items: options.itens ?? [{ productId: calabresa, quantity: 1 }],
    });
    const orderId = order!.id;
    const deliveryId = randomUUID();
    await tenantFixture.runInTenant(async () => {
      if (!options.semCorrida) {
        await prismaControl.deliveryOrder.create({
          data: {
            id: deliveryId,
            tenantId,
            branchId,
            orderId,
            code: `#D-${randomUUID().slice(0, 6)}`,
            customerName: 'Ranier',
            addressLine: 'Rua B, 2',
            latitude: -23.5,
            longitude: -47.4,
            items: [{ name: 'Calabresa', qty: 1 }],
            totalCents: 4_500,
            status: options.corrida ?? 'CANCELLED',
            ...((options.corrida ?? 'CANCELLED') === 'CANCELLED'
              ? { cancelledAt: new Date(), cancelReason: 'Cliente sumiu' }
              : {}),
          },
        });
      }
      await prismaControl.bill.updateMany({
        where: { tenantId, branchId, orderId },
        data: { status: BillStatus.PAYMENT_REQUESTED },
      });
    });
    const bill = await tenantFixture.runInTenant(() =>
      prismaControl.bill.findFirstOrThrow({
        where: { tenantId, branchId, orderId },
      }),
    );
    return {
      orderId,
      deliveryId,
      billId: bill.id,
      totalCents: bill.totalCents,
    };
  };

  const lido = (orderId: string) =>
    tenantFixture.runInTenant(() =>
      prismaControl.order.findFirstOrThrow({
        where: { tenantId, branchId, id: orderId },
        include: {
          items: true,
          kitchenTickets: true,
          bill: { include: { payments: true } },
        },
      }),
    );

  const estoque = () =>
    tenantFixture.runInTenant(async () =>
      Number(
        (
          await prismaControl.ingredient.findFirstOrThrow({
            where: { tenantId, branchId, id: mussarela },
          })
        ).currentStock,
      ),
    );

  const devolucaoEmCurso = (input: {
    billId: string;
    deliveryId: string;
    status?: 'PENDING' | 'RETRYING';
  }) =>
    tenantFixture.runInTenant(async () => {
      const chargeId = randomUUID();
      await prismaControl.paymentCharge.create({
        data: {
          id: chargeId,
          tenantId,
          branchId,
          billId: input.billId,
          provider: 'mercadopago',
          providerChargeId: `PIX_${randomUUID().replaceAll('-', '')}`,
          environment: 'sandbox',
          amountCents: 1_000,
          status: 'SETTLED',
          paidAt: new Date(),
          createdBy: 'integration-actor',
        },
      });
      // A devolucao da entrega cancelada nasce com `billId: null`: e pela
      // ENTREGA (e pela cobranca) que a conta a encontra.
      return prismaControl.refundIntent.create({
        data: {
          tenantId,
          branchId,
          paymentChargeId: chargeId,
          billId: null,
          deliveryOrderId: input.deliveryId,
          commandId: `refund:${randomUUID()}`,
          reason: 'Entrega cancelada',
          amountCents: 1_000,
          provider: 'mercadopago',
          status: input.status ?? 'PENDING',
          createdBy: 'integration-actor',
        },
      });
    });

  /** A conta saiu em tempo real com o status CANCELLED. */
  const avisouContaCancelada = (billId: string) =>
    (
      realtime.emitToBranch.mock.calls as Array<
        [
          string,
          string,
          string,
          Record<string, { id?: string; status?: string }>,
        ]
      >
    ).some(
      ([, , evento, corpo]) =>
        evento === 'bill.updated' &&
        corpo.bill?.id === billId &&
        corpo.bill?.status === 'CANCELLED',
    );

  const trilhaDa = (billId: string) =>
    tenantFixture.runInTenant(() =>
      prismaControl.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          action: 'bill.voided_cancelled_delivery',
          entityId: billId,
        },
      }),
    );

  const fecharSemReceber = (billId: string, note?: string) =>
    tenantFixture.runInTenant(() =>
      bills.close(caixa(), billId, { voidCancelledDelivery: true, note }),
    );

  const receberMesmoAssim = (billId: string, amountCents: number) =>
    tenantFixture.runInTenant(() =>
      bills.registerPayment(
        caixa(),
        billId,
        {
          method: PaymentMethod.CASH,
          amountCents,
          tenderedCents: amountCents,
          acknowledgeCancelledDelivery: true,
        },
        `pay-${randomUUID()}`,
      ),
    );

  ti(
    'fechar sem receber cancela o PEDIDO: comanda CANCELADA, estoque de volta, conta e evento',
    async () => {
      const { orderId, billId, totalCents } = await entregaCancelada();
      expect(await estoque()).toBe(9);
      const quem = caixa();

      await tenantFixture.runInTenant(() =>
        bills.close(quem, billId, {
          voidCancelledDelivery: true,
          note: 'Cliente desistiu na porta',
        }),
      );

      const order = await lido(orderId);
      expect(order.status).toBe(OrderStatus.CANCELLED);
      expect(order.cancelReason).toBe('Cliente desistiu na porta');
      expect(order.bill!.status).toBe(BillStatus.CANCELLED);
      expect(
        order.items.every((item) => item.status === OrderItemStatus.CANCELLED),
      ).toBe(true);
      expect(
        order.kitchenTickets.some(
          (ticket) => ticket.changeKind === 'CANCELLATION',
        ),
      ).toBe(true);
      expect(
        order.kitchenTickets.every(
          (ticket) => ticket.status === KitchenTicketStatus.CANCELLED,
        ),
      ).toBe(true);
      // Nada tinha virado prato: o insumo volta.
      expect(await estoque()).toBe(10);

      const trilha = await tenantFixture.runInTenant(() =>
        prismaControl.auditLog.findFirstOrThrow({
          where: {
            tenantId,
            action: 'bill.voided_cancelled_delivery',
            entityId: billId,
          },
        }),
      );
      expect(trilha.userId).toBe(quem.sub);
      expect(trilha.metadata).toMatchObject({
        forgivenCents: totalCents,
        totalCents,
        orderId,
        reason: 'Cliente desistiu na porta',
      });
      const eventos = await tenantFixture.runInTenant(() =>
        prismaControl.eventStoreEntry.findMany({
          where: { tenantId, aggregateId: { in: [billId, orderId] } },
          select: { eventType: true, aggregateId: true },
        }),
      );
      expect(eventos).toEqual(
        expect.arrayContaining([
          { eventType: 'bill.cancelled', aggregateId: billId },
          { eventType: 'order.cancelled', aggregateId: orderId },
        ]),
      );
      // Tempo real: o pedido cancelado e a conta, com o status novo.
      const emitidos = realtime.emitToBranch.mock.calls as Array<
        [string, string, string, Record<string, { status?: string }>]
      >;
      expect(
        emitidos.some(
          ([, , evento, corpo]) =>
            evento === 'bill.updated' && corpo.bill?.status === 'CANCELLED',
        ),
      ).toBe(true);
      expect(
        emitidos.some(
          ([, , evento, corpo]) =>
            evento === 'order.cancelled' && corpo.order?.status === 'CANCELLED',
        ),
      ).toBe(true);

      // REPETIR: "ja estava fechada", sem efeito duplo.
      await expect(fecharSemReceber(billId)).rejects.toMatchObject({
        response: { code: 'BILL_CANCELLED' },
      });
      expect(await estoque()).toBe(10);
      const vezes = await tenantFixture.runInTenant(async () => ({
        trilha: await prismaControl.auditLog.count({
          where: { tenantId, action: 'bill.voided_cancelled_delivery' },
        }),
        conta: await prismaControl.eventStoreEntry.count({
          where: { tenantId, aggregateId: billId, eventType: 'bill.cancelled' },
        }),
        pedido: await prismaControl.eventStoreEntry.count({
          where: {
            tenantId,
            aggregateId: orderId,
            eventType: 'order.cancelled',
          },
        }),
      }));
      expect(vezes).toEqual({ trilha: 1, conta: 1, pedido: 1 });
    },
  );

  ti(
    'prato PRONTO e desperdicio: o pedido cai, o insumo nao volta',
    async () => {
      const { orderId, billId } = await entregaCancelada();
      await tenantFixture.runInTenant(() =>
        prismaControl.orderItem.updateMany({
          where: { tenantId, branchId, orderId },
          data: { status: OrderItemStatus.READY, readyAt: new Date() },
        }),
      );

      await fecharSemReceber(billId);

      const order = await lido(orderId);
      expect(order.status).toBe(OrderStatus.CANCELLED);
      expect(order.cancelReason).toBe(
        'Entrega cancelada: conta fechada sem receber',
      );
      expect(order.bill!.status).toBe(BillStatus.CANCELLED);
      expect(await estoque()).toBe(9);
    },
  );

  ti(
    '(b) pedido ou item ja ENTREGUE (o motoboy tocou "Entreguei", sem acerto): so a conta cai',
    async () => {
      const pedidoEntregue = await entregaCancelada();
      const itemEntregue = await entregaCancelada();
      expect(await estoque()).toBe(8);
      await tenantFixture.runInTenant(async () => {
        await prismaControl.orderItem.updateMany({
          where: {
            tenantId,
            branchId,
            orderId: { in: [pedidoEntregue.orderId, itemEntregue.orderId] },
          },
          data: { status: OrderItemStatus.DELIVERED, deliveredAt: new Date() },
        });
        // So um dos dois pedidos chegou a DELIVERED; no outro, so a praca
        // apertou "Entregar" no item.
        await prismaControl.order.updateMany({
          where: { tenantId, branchId, id: pedidoEntregue.orderId },
          data: { status: OrderStatus.DELIVERED },
        });
      });

      for (const caso of [pedidoEntregue, itemEntregue]) {
        await fecharSemReceber(caso.billId, 'Cliente nao pagou na porta');
        const order = await lido(caso.orderId);
        expect(order.bill!.status).toBe(BillStatus.CANCELLED);
        // A comida saiu: pedido e itens ficam como estavam.
        expect(order.status).not.toBe(OrderStatus.CANCELLED);
        expect(
          order.items.every(
            (item) => item.status === OrderItemStatus.DELIVERED,
          ),
        ).toBe(true);
        const trilha = await trilhaDa(caso.billId);
        expect(trilha.metadata).toMatchObject({
          forgivenCents: caso.totalCents,
          orderLeft: 'DELIVERED',
          orderCancelled: false,
          deliveredItems: 1,
          retiredItems: 0,
          reason: 'Cliente nao pagou na porta',
        });
        expect(avisouContaCancelada(caso.billId)).toBe(true);
      }
      expect((await lido(pedidoEntregue.orderId)).status).toBe(
        OrderStatus.DELIVERED,
      );
      // O insumo nao volta (perda).
      expect(await estoque()).toBe(8);
      const eventos = await tenantFixture.runInTenant(() =>
        prismaControl.eventStoreEntry.count({
          where: { tenantId, eventType: 'bill.cancelled' },
        }),
      );
      expect(eventos).toBe(2);
    },
  );

  ti('(c) pedido ja CANCELADO com a conta aberta: so a conta cai', async () => {
    const { orderId, billId, totalCents } = await entregaCancelada();
    await tenantFixture.runInTenant(() =>
      prismaControl.order.updateMany({
        where: { tenantId, branchId, id: orderId },
        data: { status: OrderStatus.CANCELLED, cancelledAt: new Date() },
      }),
    );

    await fecharSemReceber(billId);

    const order = await lido(orderId);
    expect(order.bill!.status).toBe(BillStatus.CANCELLED);
    expect(order.status).toBe(OrderStatus.CANCELLED);
    expect(await estoque()).toBe(9);
    expect((await trilhaDa(billId)).metadata).toMatchObject({
      forgivenCents: totalCents,
      orderLeft: 'CANCELLED',
      orderCancelled: false,
    });
    expect(avisouContaCancelada(billId)).toBe(true);
  });

  ti(
    '(b) pedido PELA METADE: o entregue fica, o que estava na praca sai (comanda CANCELADA, insumo de volta)',
    async () => {
      const { orderId, billId, totalCents } = await entregaCancelada({
        itens: [
          { productId: refri, quantity: 1 },
          { productId: calabresa, quantity: 1 },
        ],
      });
      expect(await estoque()).toBe(9);
      const [refriItem] = await tenantFixture.runInTenant(() =>
        prismaControl.orderItem.findMany({
          where: { tenantId, branchId, orderId, productId: refri },
        }),
      );
      // O refri saiu entregue na praca; a calabresa ainda esta no forno.
      await tenantFixture.runInTenant(() =>
        prismaControl.orderItem.updateMany({
          where: { tenantId, branchId, id: refriItem.id },
          data: { status: OrderItemStatus.DELIVERED, deliveredAt: new Date() },
        }),
      );
      const cozinhaAntes = (realtime.emitToKitchen as jest.Mock).mock.calls
        .length;

      await fecharSemReceber(billId);

      const order = await lido(orderId);
      expect(order.bill!.status).toBe(BillStatus.CANCELLED);
      const porProduto = new Map(
        order.items.map((item) => [item.productId, item.status]),
      );
      expect(porProduto.get(refri)).toBe(OrderItemStatus.DELIVERED);
      expect(porProduto.get(calabresa)).toBe(OrderItemStatus.CANCELLED);
      // Fora da fila: nenhuma comanda viva, e o aviso RETIRAR saiu na praca
      // (ela ainda tem o refri entregue, entao e retirada, nao cancelamento).
      expect(
        order.kitchenTickets.some((ticket) => ticket.changeKind === 'REMOVAL'),
      ).toBe(true);
      expect(
        order.kitchenTickets.filter(
          (ticket) =>
            ticket.status === KitchenTicketStatus.OPEN ||
            ticket.status === KitchenTicketStatus.IN_PREPARATION,
        ),
      ).toEqual([]);
      expect(order.status).toBe(OrderStatus.DELIVERED);
      // A comanda da praca (refri + calabresa) sobra so com o entregue.
      expect(
        order.kitchenTickets
          .filter((ticket) => ticket.changeKind === null)
          .map((ticket) => ticket.status),
      ).toEqual([KitchenTicketStatus.DELIVERED]);
      // A calabresa nao virou prato: o insumo volta.
      expect(await estoque()).toBe(10);
      expect((await trilhaDa(billId)).metadata).toMatchObject({
        forgivenCents: totalCents,
        orderLeft: 'DELIVERED',
        deliveredItems: 1,
        retiredItems: 1,
      });
      expect(avisouContaCancelada(billId)).toBe(true);
      expect(
        (realtime.emitToKitchen as jest.Mock).mock.calls.length,
      ).toBeGreaterThan(cozinhaAntes);
    },
  );

  ti(
    '(b) duas linhas IGUAIS, uma entregue e outra pronta: a entregue fica, a pronta sai como desperdicio (nas duas posicoes)',
    async () => {
      // A regressao dependia da ordem em que o banco devolve as linhas: a
      // entregue e a PRIMEIRA criada num pedido e a SEGUNDA no outro.
      let estoqueEsperado = 10;
      for (const posicaoEntregue of [0, 1]) {
        const { orderId, billId } = await entregaCancelada({
          itens: [
            { productId: calabresa, quantity: 1 },
            { productId: calabresa, quantity: 1 },
          ],
        });
        estoqueEsperado -= 2;
        expect(await estoque()).toBe(estoqueEsperado);
        const linhas = await tenantFixture.runInTenant(() =>
          prismaControl.orderItem.findMany({
            where: { tenantId, branchId, orderId },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          }),
        );
        expect(linhas).toHaveLength(2);
        const entregue = linhas[posicaoEntregue];
        const pronta = linhas[1 - posicaoEntregue];
        await tenantFixture.runInTenant(async () => {
          await prismaControl.orderItem.updateMany({
            where: { tenantId, branchId, id: entregue.id },
            data: {
              status: OrderItemStatus.DELIVERED,
              deliveredAt: new Date(),
            },
          });
          await prismaControl.orderItem.updateMany({
            where: { tenantId, branchId, id: pronta.id },
            data: { status: OrderItemStatus.READY, readyAt: new Date() },
          });
        });

        await fecharSemReceber(billId);

        const order = await lido(orderId);
        expect(order.bill!.status).toBe(BillStatus.CANCELLED);
        const porId = new Map(
          order.items.map((item) => [item.id, item.status]),
        );
        expect(porId.get(entregue.id)).toBe(OrderItemStatus.DELIVERED);
        expect(porId.get(pronta.id)).toBe(OrderItemStatus.CANCELLED);
        // A pronta ja virou prato: desperdicio, o insumo nao volta.
        expect(await estoque()).toBe(estoqueEsperado);
        expect(order.status).toBe(OrderStatus.DELIVERED);
        expect(
          order.kitchenTickets
            .filter((ticket) => ticket.changeKind === null)
            .map((ticket) => ticket.status),
        ).toEqual([KitchenTicketStatus.DELIVERED]);
        expect((await trilhaDa(billId)).metadata).toMatchObject({
          orderLeft: 'DELIVERED',
          deliveredItems: 1,
          retiredItems: 1,
        });
      }
    },
  );

  ti(
    'iFood VIVO com um item entregue recusa ORDER_EDIT_CHANNEL e nao grava nada',
    async () => {
      const { orderId, billId } = await entregaCancelada({
        itens: [
          { productId: refri, quantity: 1 },
          { productId: calabresa, quantity: 1 },
        ],
      });
      await tenantFixture.runInTenant(async () => {
        await prismaControl.orderItem.updateMany({
          where: { tenantId, branchId, orderId, productId: refri },
          data: { status: OrderItemStatus.DELIVERED, deliveredAt: new Date() },
        });
        await prismaControl.order.updateMany({
          where: { tenantId, branchId, id: orderId },
          data: { origin: 'IFOOD' },
        });
      });
      const antes = await lido(orderId);

      await expect(fecharSemReceber(billId)).rejects.toMatchObject({
        response: { code: 'ORDER_EDIT_CHANNEL' },
      });

      const depois = await lido(orderId);
      expect(depois.bill!.status).toBe(BillStatus.PAYMENT_REQUESTED);
      expect(depois.status).toBe(antes.status);
      expect(depois.items.map((item) => [item.id, item.status]).sort()).toEqual(
        antes.items.map((item) => [item.id, item.status]).sort(),
      );
      expect(depois.kitchenTickets).toHaveLength(antes.kitchenTickets.length);
      expect(await estoque()).toBe(9);
      const trilhas = await tenantFixture.runInTenant(() =>
        prismaControl.auditLog.count({
          where: { tenantId, action: 'bill.voided_cancelled_delivery' },
        }),
      );
      expect(trilhas).toBe(0);
    },
  );

  ti(
    '(b) pedido do iFood ja ENTREGUE: so a conta cai, com sucesso',
    async () => {
      const { orderId, billId } = await entregaCancelada();
      await tenantFixture.runInTenant(async () => {
        await prismaControl.orderItem.updateMany({
          where: { tenantId, branchId, orderId },
          data: { status: OrderItemStatus.DELIVERED, deliveredAt: new Date() },
        });
        await prismaControl.order.updateMany({
          where: { tenantId, branchId, id: orderId },
          data: { origin: 'IFOOD', status: OrderStatus.DELIVERED },
        });
      });

      await fecharSemReceber(billId);

      const order = await lido(orderId);
      expect(order.bill!.status).toBe(BillStatus.CANCELLED);
      expect(order.status).toBe(OrderStatus.DELIVERED);
      expect((await trilhaDa(billId)).metadata).toMatchObject({
        orderLeft: 'DELIVERED',
      });
    },
  );

  ti(
    'cobranca viva que ficou no TICKET do link barra o fechar sem receber',
    async () => {
      const { orderId, billId, totalCents } = await entregaCancelada();
      await tenantFixture.runInTenant(async () => {
        await prismaControl.order.updateMany({
          where: { tenantId, branchId, id: orderId },
          data: { origin: 'PUBLIC_LINK' },
        });
        const ticket = await prismaControl.publicOrderTicket.create({
          data: {
            tenantId,
            branchId,
            orderId,
            status: 'ACCEPTED',
            clientRequestId: randomUUID(),
            trackingTokenHash: randomUUID(),
            channel: OrderChannel.DELIVERY,
            customerName: 'Ranier',
            customerPhone: '+5511999990000',
            paymentIntent: 'PIX_ONLINE',
            itemsSnapshot: [],
            subtotalCents: totalCents,
            totalCents,
            menuEtag: 'etag-1',
            expiresAt: new Date(Date.now() + 3_600_000),
            sourceIpHash: 'ip',
          },
        });
        // O 2o QR ficou no ticket (o aceite so migra PAID/SETTLED).
        await prismaControl.paymentCharge.create({
          data: {
            tenantId,
            branchId,
            publicOrderTicketId: ticket.id,
            provider: 'mercadopago',
            providerChargeId: `PIX_${randomUUID().replaceAll('-', '')}`,
            environment: 'sandbox',
            amountCents: totalCents,
            status: 'PENDING',
            createdBy: 'integration-actor',
          },
        });
      });

      await expect(fecharSemReceber(billId)).rejects.toMatchObject({
        response: { code: 'PIX_CHARGE_ACTIVE' },
      });
      const order = await lido(orderId);
      expect(order.status).not.toBe(OrderStatus.CANCELLED);
      expect(order.bill!.status).toBe(BillStatus.PAYMENT_REQUESTED);
    },
  );

  ti(
    '(d) pedido do link pago por Pix: a devolucao em curso recusa; terminada, o pedido e cancelado de verdade',
    async () => {
      // O roteiro do link: Pix pago e liquidado na conta...
      const { orderId, billId, deliveryId, totalCents } =
        await entregaCancelada({ corrida: 'PENDING' });
      const chargeId = randomUUID();
      await tenantFixture.runInTenant(async () => {
        await prismaControl.order.updateMany({
          where: { tenantId, branchId, id: orderId },
          data: { origin: 'PUBLIC_LINK' },
        });
        await prismaControl.publicOrderTicket.create({
          data: {
            tenantId,
            branchId,
            orderId,
            status: 'ACCEPTED',
            clientRequestId: randomUUID(),
            trackingTokenHash: randomUUID(),
            channel: OrderChannel.DELIVERY,
            customerName: 'Ranier',
            customerPhone: '+5511999990000',
            paymentIntent: 'PIX_ONLINE',
            itemsSnapshot: [],
            subtotalCents: totalCents,
            totalCents,
            menuEtag: 'etag-1',
            expiresAt: new Date(Date.now() + 3_600_000),
            sourceIpHash: 'ip',
          },
        });
        await prismaControl.paymentCharge.create({
          data: {
            id: chargeId,
            tenantId,
            branchId,
            billId,
            provider: 'mercadopago',
            providerChargeId: `PIX_${randomUUID().replaceAll('-', '')}`,
            environment: 'sandbox',
            amountCents: totalCents,
            status: 'SETTLED',
            paidAt: new Date(),
            createdBy: 'integration-actor',
          },
        });
      });
      const sistema: JwtPayload = {
        sub: 'pagseguro-settlement',
        tenantId,
        branchId,
        email: 'payments@system',
      };
      await tenantFixture.runInTenant(() =>
        bills.registerPayment(
          sistema,
          billId,
          { method: PaymentMethod.PIX_ONLINE, amountCents: totalCents },
          `payment-charge:${chargeId}`,
        ),
      );
      // ... a Central cancela a entrega e abre a devolucao (sem cancelar a conta).
      const refund = await tenantFixture.runInTenant(async () => {
        await prismaControl.deliveryOrder.updateMany({
          where: { tenantId, branchId, id: deliveryId },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: 'Cliente sumiu',
          },
        });
        return prismaControl.refundIntent.create({
          data: {
            tenantId,
            branchId,
            paymentChargeId: chargeId,
            billId: null,
            deliveryOrderId: deliveryId,
            commandId: `refund:${randomUUID()}`,
            reason: 'Entrega cancelada',
            amountCents: totalCents,
            provider: 'mercadopago',
            createdBy: 'integration-actor',
          },
        });
      });

      // Contraprova: com a devolucao AINDA em andamento, recusa.
      await expect(fecharSemReceber(billId)).rejects.toMatchObject({
        response: { code: 'BILL_REFUND_IN_PROGRESS' },
      });
      expect((await lido(orderId)).status).not.toBe(OrderStatus.CANCELLED);

      // A devolucao termina: o estorno volta o pago a zero.
      const pagamento = await tenantFixture.runInTenant(() =>
        prismaControl.externalPaymentRecord.findFirstOrThrow({
          where: { tenantId, billId },
        }),
      );
      await tenantFixture.runInTenant(() =>
        bills.reversePayment(
          sistema,
          billId,
          pagamento.id,
          {
            kind: 'REFUND',
            amountCents: totalCents,
            reason: 'Devolucao da entrega cancelada',
            providerReference: `REFUND_${refund.id}`,
          } as never,
          `refund-reversal:${refund.id}`,
        ),
      );
      await tenantFixture.runInTenant(() =>
        prismaControl.refundIntent.updateMany({
          where: { tenantId, id: refund.id },
          data: {
            status: 'SUCCEEDED',
            outcome: 'REFUNDED',
            completedAt: new Date(),
          },
        }),
      );
      expect((await lido(orderId)).bill!.paidCents).toBe(0);

      await fecharSemReceber(billId);

      const order = await lido(orderId);
      expect(order.status).toBe(OrderStatus.CANCELLED);
      expect(order.bill!.status).toBe(BillStatus.CANCELLED);
      expect(await estoque()).toBe(10);
      expect((await trilhaDa(billId)).metadata).toMatchObject({
        forgivenCents: totalCents,
        orderLeft: null,
        orderCancelled: true,
      });
    },
  );

  ti(
    '(e) pedido do iFood vivo recusa, e as guardas de dinheiro falam primeiro',
    async () => {
      const { orderId, billId, deliveryId } = await entregaCancelada();
      await tenantFixture.runInTenant(() =>
        prismaControl.order.updateMany({
          where: { tenantId, branchId, id: orderId },
          data: { origin: 'IFOOD' },
        }),
      );
      await expect(fecharSemReceber(billId)).rejects.toMatchObject({
        response: { code: 'ORDER_EDIT_CHANNEL' },
      });
      const refund = await devolucaoEmCurso({ billId, deliveryId });
      await expect(fecharSemReceber(billId)).rejects.toMatchObject({
        response: { code: 'BILL_REFUND_IN_PROGRESS' },
      });
      void refund;
      const order = await lido(orderId);
      expect(order.status).not.toBe(OrderStatus.CANCELLED);
      expect(order.bill!.status).toBe(BillStatus.PAYMENT_REQUESTED);
      expect(await estoque()).toBe(9);
    },
  );

  ti(
    'devolucao em curso recusa o fechar e o receber; terminada, o receber passa',
    async () => {
      const { orderId, billId, deliveryId, totalCents } =
        await entregaCancelada();
      const refund = await devolucaoEmCurso({ billId, deliveryId });

      await expect(fecharSemReceber(billId)).rejects.toMatchObject({
        response: { code: 'BILL_REFUND_IN_PROGRESS' },
      });
      await expect(receberMesmoAssim(billId, totalCents)).rejects.toMatchObject(
        {
          response: { code: 'BILL_REFUND_IN_PROGRESS' },
        },
      );
      // Nada foi escrito: pedido vivo, conta aberta, sem pagamento.
      let order = await lido(orderId);
      expect(order.status).not.toBe(OrderStatus.CANCELLED);
      expect(order.bill!.status).toBe(BillStatus.PAYMENT_REQUESTED);
      expect(order.bill!.payments).toHaveLength(0);
      expect(await estoque()).toBe(9);

      // DEAD_LETTER ainda e dinheiro no meio do caminho.
      await tenantFixture.runInTenant(() =>
        prismaControl.refundIntent.updateMany({
          where: { tenantId, id: refund.id },
          data: { status: 'DEAD_LETTER', deadLetteredAt: new Date() },
        }),
      );
      await expect(receberMesmoAssim(billId, totalCents)).rejects.toMatchObject(
        {
          response: { code: 'BILL_REFUND_IN_PROGRESS' },
        },
      );

      await tenantFixture.runInTenant(() =>
        prismaControl.refundIntent.updateMany({
          where: { tenantId, id: refund.id },
          data: {
            status: 'SUCCEEDED',
            outcome: 'REFUNDED',
            deadLetteredAt: null,
            completedAt: new Date(),
          },
        }),
      );
      await receberMesmoAssim(billId, totalCents);
      order = await lido(orderId);
      expect(order.bill!.paidCents).toBe(totalCents);
    },
  );

  ti(
    'com dinheiro ou cobranca viva, fechar sem receber recusa sem gravar nada',
    async () => {
      const pago = await entregaCancelada();
      await receberMesmoAssim(pago.billId, 1_000);
      await expect(fecharSemReceber(pago.billId)).rejects.toMatchObject({
        response: { code: 'BILL_HAS_PAYMENT' },
      });
      expect((await lido(pago.orderId)).status).not.toBe(OrderStatus.CANCELLED);

      const comQr = await entregaCancelada();
      await tenantFixture.runInTenant(() =>
        prismaControl.paymentCharge.create({
          data: {
            tenantId,
            branchId,
            billId: comQr.billId,
            provider: 'mercadopago',
            providerChargeId: `PIX_${randomUUID().replaceAll('-', '')}`,
            environment: 'sandbox',
            amountCents: comQr.totalCents,
            status: 'PENDING',
            createdBy: 'integration-actor',
          },
        }),
      );
      await expect(fecharSemReceber(comQr.billId)).rejects.toMatchObject({
        response: { code: 'PIX_CHARGE_ACTIVE' },
      });
      const order = await lido(comQr.orderId);
      expect(order.status).not.toBe(OrderStatus.CANCELLED);
      expect(order.bill!.status).toBe(BillStatus.PAYMENT_REQUESTED);
      expect(await estoque()).toBe(8);
    },
  );

  ti(
    'conta sem entrega, ou com a entrega viva, nao fecha sem receber',
    async () => {
      const semCorrida = await entregaCancelada({ semCorrida: true });
      await expect(fecharSemReceber(semCorrida.billId)).rejects.toMatchObject({
        status: 400,
      });
      const viva = await entregaCancelada({ corrida: 'PENDING' });
      await expect(fecharSemReceber(viva.billId)).rejects.toMatchObject({
        response: { code: 'DELIVERY_NOT_CANCELLED' },
      });
      expect((await lido(viva.orderId)).status).not.toBe(OrderStatus.CANCELLED);
    },
  );

  ti(
    'concorrencia: dois "fechar sem receber" e um "receber" na mesma conta — um so vence, sem deadlock',
    async () => {
      const { orderId, billId, totalCents } = await entregaCancelada();

      const results = await Promise.allSettled([
        fecharSemReceber(billId),
        receberMesmoAssim(billId, totalCents),
        fecharSemReceber(billId),
      ]);

      const venceu = results.filter((r) => r.status === 'fulfilled');
      expect(venceu).toHaveLength(1);
      for (const result of results) {
        if (result.status === 'rejected') {
          const reason = result.reason as {
            code?: string;
            getStatus?: () => number;
          };
          // Nunca deadlock nem erro cru do banco: so recusa HTTP de dominio.
          expect(reason.code).not.toBe('P2034');
          expect(typeof reason.getStatus).toBe('function');
          expect(reason.getStatus!()).toBeLessThan(500);
        }
      }
      const order = await lido(orderId);
      if (order.bill!.status === BillStatus.CANCELLED) {
        expect(order.status).toBe(OrderStatus.CANCELLED);
        expect(order.bill!.payments).toHaveLength(0);
      } else {
        expect(order.status).not.toBe(OrderStatus.CANCELLED);
        expect(order.bill!.paidCents).toBe(totalCents);
      }
    },
  );
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
