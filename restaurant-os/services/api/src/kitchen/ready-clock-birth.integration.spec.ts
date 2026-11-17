import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PublicOrderPaymentIntent,
  StationType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { DeliveryService } from '../delivery/delivery.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { CHANNEL_ORDER_WITHOUT_STATION_ISSUE } from '../integrations/channel-item-station';
import { ChannelOrderReviewService } from '../integrations/channel-order-review.service';
import { ChannelScheduledOrdersService } from '../integrations/channel-scheduled-orders.service';
import { StockService } from '../inventory/stock.service';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { OrderAmendService } from '../orders/order-amend.service';
import { OrdersService } from '../orders/orders.service';
import type { PaymentChargesService } from '../payments/payment-charges.service';
import { PublicOrderInboxService } from '../public-store/public-order-inbox.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { readyClockForNewTickets } from './ready-clock-context';

jest.setTimeout(120_000);

/**
 * PRONTO PELO TEMPO: O RELOGIO NASCE CONGELADO NA COMANDA (B1, 15/11/2026).
 *
 * Todo caminho que abre comanda grava, no mesmo `create`, o "deve estar
 * pronta" (`readyDueAt`) e o prazo da loja (`readyDeadlineAt`), contados da
 * entrada na cozinha (`startedAt`). Este spec anda os caminhos de verdade,
 * com os servicos de producao contra o Postgres descartavel:
 *  - pedido direto: balcao, retirada e entrega do painel (`DirectOrderService`,
 *    `DeliveryService`), com o `order.sent` levando o prazo;
 *  - Loja online: retirada, entrega e agendado (`PublicOrderInboxService`);
 *  - mesa: `send` e `createSentForSession` (fora do relogio);
 *  - canal: aceite manual, automatico e pelo parceiro, iFood e 99Food, e o
 *    agendado do iFood (`ChannelOrderReviewService`);
 *  - tique do agendado e pedido encalhado (`ChannelScheduledOrdersService`);
 *  - alteracao do pedido: acrescimo, remocao, substituicao e pedido pronto
 *    (`OrderAmendService`);
 *  - o contexto direto (`readyClockForNewTickets`): filial sem linha de
 *    configuracao e o agendado da materializacao sem vinculo.
 *
 * A filial do mundo tem a faixa 40-60, "Pedido atrasado apos" 25 e a folga da
 * rua 15, para nenhum numero coincidir com o padrao do schema (20-40-20).
 */
const MIN = 60_000;
const PODE_TUDO = ['order.item.add', 'order.item.cancel'];

type TicketRow = {
  id: string;
  kitchenStationId: string;
  status: KitchenTicketStatus;
  changeKind: string | null;
  startedAt: Date | null;
  readyDueAt: Date | null;
  readyDeadlineAt: Date | null;
};

describe('pronto pelo tempo: o relogio nasce congelado na comanda (banco real)', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let directOrders: DirectOrderService;
  let deliveries: DeliveryService;
  let orders: OrdersService;
  let amend: OrderAmendService;
  let inbox: PublicOrderInboxService;
  let review: ChannelOrderReviewService;
  let tenantId: string;
  let branchId: string;
  let userId: string;
  let cozinhaId: string;
  let barId: string;
  /** Cozinha: prato (12 min de produto), massa e sobremesa. */
  let pratoId: string;
  let massaId: string;
  let sobremesaId: string;
  /** Bar: suco (8 min de produto) e agua (sem tempo de produto). */
  let sucoId: string;
  let aguaId: string;
  /** Sem praca no cadastro: vai para a padrao (o encalhado). */
  let semPracaId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  const system = <T>(callback: () => T) =>
    harness.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Executar o tique global de agendados e encalhados',
      },
      callback,
    );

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
    // O emissor e um duble: aqui se prova o que ficou GRAVADO na comanda.
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToUser: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    directOrders = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
    deliveries = new DeliveryService(
      prisma,
      routingStub() as never,
      {} as never,
      {} as never,
      directOrders,
      audit,
      realtime,
      {} as never,
    );
    orders = new OrdersService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      events,
    );
    amend = new OrderAmendService(
      prisma,
      directOrders,
      orders,
      stock,
      events,
      realtime,
      audit,
    );
    const charges = {
      refundSettledCharge: jest.fn(),
      settleMigratedCharges: jest.fn().mockResolvedValue(undefined),
    } as unknown as PaymentChargesService;
    const signals = {
      ticketAccepted: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      ticketCancelledByCustomer: jest.fn(),
    } as unknown as PublicStorefrontSignalsService;
    inbox = new PublicOrderInboxService(
      prisma,
      directOrders,
      realtime,
      audit,
      charges,
      signals,
      routingStub() as never,
      undefined,
      config,
    );
    // Baixa de estoque e geocodificador dublados, como na suite do aceite: o
    // que se prova aqui e a comanda, nao o saldo nem a rota.
    review = new ChannelOrderReviewService(
      prisma,
      realtime,
      audit,
      {
        consumeOrderItemsAtTiming: jest.fn(() => Promise.resolve([])),
      } as never,
      { search: jest.fn(() => Promise.resolve([])) } as never,
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    userId = randomUUID();
    cozinhaId = randomUUID();
    barId = randomUUID();
    pratoId = randomUUID();
    massaId = randomUUID();
    sobremesaId = randomUUID();
    sucoId = randomUUID();
    aguaId = randomUUID();
    semPracaId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Filial do relogio',
          slug: `relogio-${randomUUID()}`,
          publicOrderingEnabled: true,
          // A entrega so mede (e cobra) com o ponto da loja marcado.
          latitude: -23.55,
          longitude: -46.63,
        },
      });
      await prismaControl.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          email: `gerente-${randomUUID()}@relogio.invalid`,
          name: 'Gerente',
          passwordHash: 'x',
        },
      });
      await prismaControl.branchSettings.create({
        data: {
          ...scope,
          publicStorePrepMinutesMin: 40,
          publicStorePrepMinutesMax: 60,
          lateOrderThresholdMinutes: 25,
          publicDeliveryExtraMinutes: 15,
          publicOrderAcceptsPickup: true,
          publicOrderAcceptsDelivery: true,
          stockConsumptionTiming: 'ON_ORDER_SENT',
          allowNegativeStock: true,
        },
      });
      // O aceite do link pede caixa aberto.
      await prismaControl.shift.create({
        data: {
          ...scope,
          status: 'OPEN',
          openedAt: new Date(),
          openedBy: userId,
        },
      });
      await prismaControl.kitchenStation.createMany({
        data: [
          {
            ...scope,
            id: cozinhaId,
            name: 'Cozinha',
            type: StationType.KITCHEN,
          },
          { ...scope, id: barId, name: 'Bar', type: StationType.BAR },
        ],
      });
      const category = await prismaControl.category.create({
        data: { ...scope, name: 'Principais' },
      });
      await prismaControl.product.createMany({
        data: [
          {
            ...scope,
            id: pratoId,
            categoryId: category.id,
            kitchenStationId: cozinhaId,
            name: 'Prato executivo',
            priceCents: 3_000,
            preparationTimeMinutes: 12,
          },
          {
            ...scope,
            id: massaId,
            categoryId: category.id,
            kitchenStationId: cozinhaId,
            name: 'Massa da casa',
            priceCents: 3_500,
          },
          {
            ...scope,
            id: sobremesaId,
            categoryId: category.id,
            kitchenStationId: cozinhaId,
            name: 'Sobremesa do dia',
            priceCents: 1_500,
          },
          {
            ...scope,
            id: sucoId,
            categoryId: category.id,
            kitchenStationId: barId,
            name: 'Suco natural',
            priceCents: 900,
            preparationTimeMinutes: 8,
          },
          {
            ...scope,
            id: aguaId,
            categoryId: category.id,
            kitchenStationId: barId,
            name: 'Agua mineral',
            priceCents: 500,
          },
          {
            ...scope,
            id: semPracaId,
            categoryId: category.id,
            kitchenStationId: null,
            name: 'Lanche sem praca',
            priceCents: 2_000,
          },
        ],
      });
    });
  });

  // Sem limpeza por caso: o banco e descartavel (`test:db-suite`) e cada caso
  // tem conta propria. O tique global pega so o que esta vencido.

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  const operador = (): JwtPayload => ({
    sub: userId,
    tenantId,
    branchId,
    email: 'gerente@relogio.invalid',
  });

  /** As comandas do pedido, na ordem em que nasceram. */
  const ticketsOf = (orderId: string): Promise<TicketRow[]> =>
    tenantFixture.runInTenant(() =>
      prismaControl.kitchenTicket.findMany({
        where: { tenantId, branchId, orderId },
        select: {
          id: true,
          kitchenStationId: true,
          status: true,
          changeKind: true,
          startedAt: true,
          readyDueAt: true,
          readyDeadlineAt: true,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );

  const ticketAt = async (orderId: string, stationId: string) => {
    const tickets = (await ticketsOf(orderId)).filter(
      (ticket) => ticket.kitchenStationId === stationId,
    );
    expect(tickets).toHaveLength(1);
    return tickets[0];
  };

  /** Minutos do "deve estar pronta" e do prazo desde a entrada na cozinha. */
  const minutesOf = (ticket: TicketRow) => ({
    due:
      ticket.readyDueAt && ticket.startedAt
        ? (ticket.readyDueAt.getTime() - ticket.startedAt.getTime()) / MIN
        : null,
    deadline:
      ticket.readyDeadlineAt && ticket.startedAt
        ? (ticket.readyDeadlineAt.getTime() - ticket.startedAt.getTime()) / MIN
        : null,
  });

  const offClock = (ticket: TicketRow) => ({
    readyDueAt: ticket.readyDueAt,
    readyDeadlineAt: ticket.readyDeadlineAt,
  });

  const updateSettings = (data: {
    publicStorePrepMinutesMin?: number;
    publicStorePrepMinutesMax?: number;
    readyClockCounter?: boolean;
    publicDeliveryExtraMinutes?: number;
  }) =>
    tenantFixture.runInTenant(() =>
      prismaControl.branchSettings.updateMany({
        where: { tenantId, branchId },
        data,
      }),
    );

  /** Empurra o relogio gravado das comandas vivas do pedido (sem mudar status). */
  const shiftClock = (orderId: string, minutes: number) =>
    tenantFixture.runInTenant(async () => {
      const tickets = await prismaControl.kitchenTicket.findMany({
        where: {
          tenantId,
          branchId,
          orderId,
          status: {
            in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
          },
        },
        select: { id: true, readyDueAt: true, readyDeadlineAt: true },
      });
      for (const ticket of tickets) {
        await prismaControl.kitchenTicket.updateMany({
          where: { tenantId, branchId, id: ticket.id },
          data: {
            readyDueAt: new Date(ticket.readyDueAt!.getTime() + minutes * MIN),
            readyDeadlineAt: new Date(
              ticket.readyDeadlineAt!.getTime() + minutes * MIN,
            ),
          },
        });
      }
    });

  const vender = async (
    channel: 'COUNTER' | 'TAKEAWAY',
    items: Array<{ productId: string; quantity: number }>,
  ) => {
    const { order } = await directOrders.create(operador(), {
      channel,
      items,
    });
    return order!.id;
  };

  // ---- pedido direto -------------------------------------------------------

  ti(
    'retirada do painel: faixa da filial desde a entrada na cozinha, e o order.sent leva o prazo',
    async () => {
      const orderId = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
        { productId: sucoId, quantity: 1 },
      ]);

      const cozinha = await ticketAt(orderId, cozinhaId);
      expect(minutesOf(cozinha)).toEqual({ due: 40, deadline: 60 });
      // O bar conta pelo maior tempo de produto: "deve estar" = prazo.
      const bar = await ticketAt(orderId, barId);
      expect(minutesOf(bar)).toEqual({ due: 8, deadline: 8 });

      const sent = await tenantFixture.runInTenant(() =>
        prismaControl.eventStoreEntry.findFirstOrThrow({
          where: { tenantId, aggregateId: orderId, eventType: 'order.sent' },
          select: { payload: true },
        }),
      );
      const items = (
        sent.payload as {
          items: Array<{
            productId: string;
            prepMinutes?: number;
            readyClock?: boolean;
          }>;
        }
      ).items;
      expect(
        items
          .map((item) => ({
            productId: item.productId,
            prepMinutes: item.prepMinutes,
            readyClock: item.readyClock,
          }))
          .sort((a, b) => a.productId.localeCompare(b.productId)),
      ).toEqual(
        [
          { productId: pratoId, prepMinutes: 60, readyClock: true },
          { productId: sucoId, prepMinutes: 8, readyClock: true },
        ].sort((a, b) => a.productId.localeCompare(b.productId)),
      );
    },
  );

  ti(
    'entrega do painel (DeliveryService.create): a comanda nasce com a faixa',
    async () => {
      const extension = await deliveries.create(operador(), {
        customerName: 'Cliente da entrega',
        phone: '11999990000',
        address: 'Rua de teste, 100 - Centro',
        lat: -23.52,
        lng: -46.63,
        items: [{ productId: pratoId, qty: 1 }],
      });
      const orderId = (extension as { orderId: string }).orderId;

      expect(minutesOf(await ticketAt(orderId, cozinhaId))).toEqual({
        due: 40,
        deadline: 60,
      });
    },
  );

  ti(
    'balcao: fora do relogio com "Balcao tambem" desligado, na faixa com a chave ligada',
    async () => {
      const desligado = await vender('COUNTER', [
        { productId: pratoId, quantity: 1 },
      ]);
      expect(offClock(await ticketAt(desligado, cozinhaId))).toEqual({
        readyDueAt: null,
        readyDeadlineAt: null,
      });
      // Fora do relogio o `order.sent` fica como antes: sem o prazo da loja.
      const sent = await tenantFixture.runInTenant(() =>
        prismaControl.eventStoreEntry.findFirstOrThrow({
          where: {
            tenantId,
            aggregateId: desligado,
            eventType: 'order.sent',
          },
          select: { payload: true },
        }),
      );
      const [item] = (
        sent.payload as {
          items: Array<{ prepMinutes?: number; readyClock?: boolean }>;
        }
      ).items;
      expect(item.prepMinutes).toBeUndefined();
      expect(item.readyClock).toBeUndefined();

      await updateSettings({ readyClockCounter: true });
      const ligado = await vender('COUNTER', [
        { productId: pratoId, quantity: 1 },
      ]);
      expect(minutesOf(await ticketAt(ligado, cozinhaId))).toEqual({
        due: 40,
        deadline: 60,
      });
    },
  );

  ti(
    'bar: o maior tempo de produto governa; sem tempo de produto, o "Pedido atrasado apos"',
    async () => {
      const comTempo = await vender('TAKEAWAY', [
        { productId: aguaId, quantity: 1 },
        { productId: sucoId, quantity: 2 },
      ]);
      expect(minutesOf(await ticketAt(comTempo, barId))).toEqual({
        due: 8,
        deadline: 8,
      });

      const semTempo = await vender('TAKEAWAY', [
        { productId: aguaId, quantity: 1 },
      ]);
      expect(minutesOf(await ticketAt(semTempo, barId))).toEqual({
        due: 25,
        deadline: 25,
      });
    },
  );

  ti(
    'faixa trocada no meio do turno: a comanda viva fica igual e a nova usa a faixa nova',
    async () => {
      const antes = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
      ]);
      const viva = await ticketAt(antes, cozinhaId);

      await updateSettings({
        publicStorePrepMinutesMin: 30,
        publicStorePrepMinutesMax: 50,
      });
      const depois = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
      ]);

      const releitura = await ticketAt(antes, cozinhaId);
      expect(offClock(releitura)).toEqual(offClock(viva));
      expect(minutesOf(releitura)).toEqual({ due: 40, deadline: 60 });
      expect(minutesOf(await ticketAt(depois, cozinhaId))).toEqual({
        due: 30,
        deadline: 50,
      });
    },
  );

  // ---- contexto direto -----------------------------------------------------

  /** Um pedido cru, sem comanda, so para o contexto ler. */
  const rawOrder = (
    channel: OrderChannel,
    productIds: Array<{ productId: string; stationId: string }>,
  ) =>
    tenantFixture.runInTenant(async () => {
      const orderId = randomUUID();
      await prismaControl.order.create({
        data: {
          id: orderId,
          tenantId,
          branchId,
          channel,
          status: OrderStatus.SENT,
          createdBy: userId,
          sentAt: new Date(),
        },
      });
      const itemIds: string[] = [];
      for (const line of productIds) {
        const item = await prismaControl.orderItem.create({
          data: {
            tenantId,
            branchId,
            orderId,
            productId: line.productId,
            kitchenStationId: line.stationId,
            quantity: 1,
            unitPriceCents: 1_000,
            status: OrderItemStatus.SENT,
          },
          select: { id: true },
        });
        itemIds.push(item.id);
      }
      return { orderId, itemIds };
    });

  ti(
    'filial sem linha de configuracao: padroes 20/40/20 e a linha continua sem existir',
    async () => {
      await tenantFixture.runInTenant(() =>
        prismaControl.branchSettings.deleteMany({
          where: { tenantId, branchId },
        }),
      );
      const { orderId, itemIds } = await rawOrder(OrderChannel.TAKEAWAY, [
        { productId: pratoId, stationId: cozinhaId },
        { productId: aguaId, stationId: barId },
      ]);
      const startedAt = new Date();

      const clocks = await prisma.$transaction((tx) =>
        readyClockForNewTickets(
          tx,
          { tenantId, branchId },
          orderId,
          [
            { kitchenStationId: cozinhaId, orderItemIds: [itemIds[0]] },
            { kitchenStationId: barId, orderItemIds: [itemIds[1]] },
          ],
          startedAt,
        ),
      );

      expect(clocks.get(cozinhaId)).toEqual({
        readyDueAt: new Date(startedAt.getTime() + 20 * MIN),
        readyDeadlineAt: new Date(startedAt.getTime() + 40 * MIN),
      });
      // Agua sem tempo de produto: o "Pedido atrasado apos" padrao.
      expect(clocks.get(barId)).toEqual({
        readyDueAt: new Date(startedAt.getTime() + 20 * MIN),
        readyDeadlineAt: new Date(startedAt.getTime() + 20 * MIN),
      });
      expect(
        await tenantFixture.runInTenant(() =>
          prismaControl.branchSettings.count({
            where: { tenantId, branchId },
          }),
        ),
      ).toBe(0);
    },
  );

  ti(
    'materializacao sem vinculo: o agendado vem do payload, retirada na janela e entrega na janela menos a folga',
    async () => {
      // Folga fora do padrao: prova que a folga e lida da filial.
      await updateSettings({ publicDeliveryExtraMinutes: 10 });
      const scheduledTo = new Date(Date.now() + 90 * MIN);
      const schedule = { orderTiming: 'SCHEDULED', scheduledTo };
      const retirada = await rawOrder(OrderChannel.TAKEAWAY, [
        { productId: pratoId, stationId: cozinhaId },
      ]);
      const entrega = await rawOrder(OrderChannel.DELIVERY, [
        { productId: pratoId, stationId: cozinhaId },
      ]);
      const startedAt = new Date();

      const [paraRetirar, paraEntregar, imediato] = await prisma.$transaction(
        async (tx) => [
          await readyClockForNewTickets(
            tx,
            { tenantId, branchId },
            retirada.orderId,
            [{ kitchenStationId: cozinhaId, orderItemIds: retirada.itemIds }],
            startedAt,
            { channelSchedule: schedule },
          ),
          await readyClockForNewTickets(
            tx,
            { tenantId, branchId },
            entrega.orderId,
            [{ kitchenStationId: cozinhaId, orderItemIds: entrega.itemIds }],
            startedAt,
            { channelSchedule: schedule },
          ),
          await readyClockForNewTickets(
            tx,
            { tenantId, branchId },
            entrega.orderId,
            [{ kitchenStationId: cozinhaId, orderItemIds: entrega.itemIds }],
            startedAt,
            { channelSchedule: { orderTiming: 'IMMEDIATE', scheduledTo } },
          ),
        ],
      );

      expect(paraRetirar.get(cozinhaId)).toEqual({
        readyDueAt: new Date(startedAt.getTime() + 40 * MIN),
        readyDeadlineAt: scheduledTo,
      });
      expect(paraEntregar.get(cozinhaId)).toEqual({
        readyDueAt: new Date(startedAt.getTime() + 40 * MIN),
        readyDeadlineAt: new Date(scheduledTo.getTime() - 10 * MIN),
      });
      expect(imediato.get(cozinhaId)).toEqual({
        readyDueAt: new Date(startedAt.getTime() + 40 * MIN),
        readyDeadlineAt: new Date(startedAt.getTime() + 60 * MIN),
      });
    },
  );

  // ---- Loja online ---------------------------------------------------------

  const linkTicket = (options: {
    channel: 'TAKEAWAY' | 'DELIVERY';
    scheduledFor?: Date;
  }) =>
    tenantFixture.runInTenant(async () => {
      const entrega = options.channel === 'DELIVERY';
      const deliveryFeeCents = entrega ? 800 : 0;
      const ticket = await prismaControl.publicOrderTicket.create({
        data: {
          tenantId,
          branchId,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID(),
          channel: entrega ? OrderChannel.DELIVERY : OrderChannel.TAKEAWAY,
          customerName: 'Cliente do link',
          customerPhone: '11988887777',
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          ...(entrega
            ? {
                addressLabel: 'Rua de teste, 200 - Centro',
                addressDistrict: 'Centro',
                latitude: -23.5885,
                longitude: -46.6345,
                distanceMeters: 2_000,
              }
            : {}),
          ...(options.scheduledFor
            ? { scheduledFor: options.scheduledFor }
            : {}),
          itemsSnapshot: [
            {
              productId: pratoId,
              name: 'Prato executivo',
              quantity: 1,
              unitPriceCents: 3_000,
              note: null,
              modifiers: [],
            },
          ],
          subtotalCents: 3_000,
          deliveryFeeCents,
          discountCents: 0,
          totalCents: 3_000 + deliveryFeeCents,
          menuEtag: 'etag-de-teste',
          expiresAt: new Date(Date.now() + 6 * 3_600_000),
          sourceIpHash: randomUUID(),
        },
        select: { id: true },
      });
      return ticket.id;
    });

  ti(
    'Loja online: retirada e entrega contam do aceite; o agendado tem o prazo em scheduledFor',
    async () => {
      const retirada = await inbox.accept(
        operador(),
        await linkTicket({ channel: 'TAKEAWAY' }),
      );
      expect(minutesOf(await ticketAt(retirada.orderId, cozinhaId))).toEqual({
        due: 40,
        deadline: 60,
      });

      const entrega = await inbox.accept(
        operador(),
        await linkTicket({ channel: 'DELIVERY' }),
      );
      expect(minutesOf(await ticketAt(entrega.orderId, cozinhaId))).toEqual({
        due: 40,
        deadline: 60,
      });

      // Agendado para daqui a 30 min com preparo maximo de 60: ja entrou na
      // fila (a promocao e `scheduledFor - 60`). O prazo e a hora marcada e o
      // "deve estar pronta" nunca passa dela.
      const scheduledFor = new Date(Date.now() + 30 * MIN);
      const agendado = await inbox.accept(
        operador(),
        await linkTicket({ channel: 'TAKEAWAY', scheduledFor }),
      );
      const ticket = await ticketAt(agendado.orderId, cozinhaId);
      expect(ticket.readyDeadlineAt).toEqual(scheduledFor);
      expect(ticket.readyDueAt).toEqual(scheduledFor);
    },
  );

  // ---- mesa ----------------------------------------------------------------

  const openTable = () =>
    tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      const table = await prismaControl.restaurantTable.create({
        data: { ...scope, code: `M${randomUUID().slice(0, 4)}`, capacity: 4 },
      });
      const session = await prismaControl.tableSession.create({
        data: {
          ...scope,
          tableId: table.id,
          openedBy: userId,
          waiterId: userId,
          status: TableSessionStatus.OPEN,
        },
      });
      await prismaControl.bill.create({
        data: {
          ...scope,
          tableSessionId: session.id,
          status: BillStatus.OPEN,
          subtotalCents: 0,
          serviceFeeCents: 0,
          discountCents: 0,
          totalCents: 0,
          paidCents: 0,
        },
      });
      await prismaControl.restaurantTable.updateMany({
        where: { ...scope, id: table.id },
        data: { status: TableStatus.OCCUPIED, currentSessionId: session.id },
      });
      return session.id;
    });

  ti(
    'mesa: send e createSentForSession nascem fora do relogio, mesmo com "Balcao tambem"',
    async () => {
      await updateSettings({ readyClockCounter: true });

      const sessionId = await openTable();
      const draft = await orders.create(operador(), {
        tableSessionId: sessionId,
      });
      await orders.addItem(operador(), draft.id, {
        productId: pratoId,
        quantity: 1,
      });
      await orders.send(operador(), draft.id, {});
      expect(offClock(await ticketAt(draft.id, cozinhaId))).toEqual({
        readyDueAt: null,
        readyDeadlineAt: null,
      });

      const otherSession = await openTable();
      const created = await orders.createSentForSession(operador(), {
        tableSessionId: otherSession,
        items: [{ productId: pratoId, quantity: 1 }],
      });
      expect(offClock(await ticketAt(created.order.id, cozinhaId))).toEqual({
        readyDueAt: null,
        readyDeadlineAt: null,
      });
    },
  );

  // ---- canais (iFood e 99Food falsos) -------------------------------------

  const channelConnection = (
    provider: 'ifood' | 'ninetynine-food',
    config: Record<string, unknown> = {},
  ) =>
    tenantFixture.runInTenant(async () => {
      const connectionId = randomUUID();
      const merchantRef = `merchant-${randomUUID().slice(0, 8)}`;
      await prismaControl.integrationConnection.create({
        data: {
          id: connectionId,
          tenantId,
          branchId,
          publicId: randomUUID(),
          provider,
          displayName: provider === 'ifood' ? 'iFood' : '99Food',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          externalAccountRef: merchantRef,
          config: { merchantId: merchantRef, ...config },
        },
      });
      // Sem a matriz o aceite nao abre comanda e o caso passaria por vacuidade.
      await prismaControl.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: IntegrationEntityType.ORDER,
          authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
          ownsOrderLifecycle: true,
          ownsStockEffects: true,
          ownsKitchenTickets: true,
          reason: 'mundo do pronto pelo tempo',
        },
      });
      return { connectionId, merchantRef };
    });

  const channelOrder = (options: {
    connection: { connectionId: string; merchantRef: string };
    origin: OrderOrigin;
    channel: OrderChannel;
    status?: OrderStatus;
    externalStatus?: string;
    items: Array<{ productId: string; stationId: string | null }>;
    schedule?: {
      orderTiming: string;
      scheduledTo: Date;
      preparationStartAt: Date;
    };
    sentAt?: Date;
  }) =>
    tenantFixture.runInTenant(async () => {
      const orderId = randomUUID();
      const status = options.status ?? OrderStatus.DRAFT;
      await prismaControl.order.create({
        data: {
          id: orderId,
          tenantId,
          branchId,
          channel: options.channel,
          origin: options.origin,
          originRef: `ext-${orderId}`,
          status,
          createdBy: userId,
          subtotalCents: 1_000 * options.items.length,
          totalCents: 1_000 * options.items.length,
          ...(options.sentAt ? { sentAt: options.sentAt } : {}),
        },
      });
      for (const line of options.items) {
        await prismaControl.orderItem.create({
          data: {
            tenantId,
            branchId,
            orderId,
            productId: line.productId,
            kitchenStationId: line.stationId,
            quantity: 1,
            unitPriceCents: 1_000,
            status:
              status === OrderStatus.DRAFT
                ? OrderItemStatus.DRAFT
                : OrderItemStatus.SENT,
          },
        });
      }
      await prismaControl.channelOrderLink.create({
        data: {
          tenantId,
          branchId,
          connectionId: options.connection.connectionId,
          merchantRef: options.connection.merchantRef,
          externalId: `ext-${orderId}`,
          externalStatus: options.externalStatus ?? 'PLC',
          authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
          sourceChecksum: `checksum-${orderId}`,
          materializedAt: new Date(),
          orderId,
          ...(options.schedule
            ? {
                orderTiming: options.schedule.orderTiming,
                scheduledTo: options.schedule.scheduledTo,
                preparationStartAt: options.schedule.preparationStartAt,
              }
            : {}),
        },
      });
      return orderId;
    });

  ti(
    'iFood: aceite manual de entrega conta do aceite (cozinha na faixa, bar pelo produto)',
    async () => {
      const ifood = await channelConnection('ifood');
      const orderId = await channelOrder({
        connection: ifood,
        origin: OrderOrigin.IFOOD,
        channel: OrderChannel.DELIVERY,
        items: [
          { productId: pratoId, stationId: cozinhaId },
          { productId: sucoId, stationId: barId },
        ],
      });

      await review.accept(operador(), orderId);

      const cozinha = await ticketAt(orderId, cozinhaId);
      const bar = await ticketAt(orderId, barId);
      expect(minutesOf(cozinha)).toEqual({ due: 40, deadline: 60 });
      expect(minutesOf(bar)).toEqual({ due: 8, deadline: 8 });
      // Um instante so para o lote inteiro.
      expect(bar.startedAt).toEqual(cozinha.startedAt);
    },
  );

  ti(
    '99Food: aceite automatico conta do aceite; iFood: aceite pelo parceiro tambem',
    async () => {
      const noventaENove = await channelConnection('ninetynine-food', {
        autoAcceptOrders: true,
      });
      const automatico = await channelOrder({
        connection: noventaENove,
        origin: OrderOrigin.NINETYNINE_FOOD,
        channel: OrderChannel.TAKEAWAY,
        items: [{ productId: pratoId, stationId: cozinhaId }],
      });
      await review.acceptAutomatic({ tenantId, branchId, orderId: automatico });
      expect(minutesOf(await ticketAt(automatico, cozinhaId))).toEqual({
        due: 40,
        deadline: 60,
      });

      const ifood = await channelConnection('ifood');
      const peloParceiro = await channelOrder({
        connection: ifood,
        origin: OrderOrigin.IFOOD,
        channel: OrderChannel.TAKEAWAY,
        items: [{ productId: pratoId, stationId: cozinhaId }],
      });
      await review.acceptFromPartner({
        tenantId,
        branchId,
        orderId: peloParceiro,
      });
      expect(minutesOf(await ticketAt(peloParceiro, cozinhaId))).toEqual({
        due: 40,
        deadline: 60,
      });
    },
  );

  ti(
    'agendado iFood: retirada com prazo = scheduledTo; entrega com prazo = scheduledTo - folga da rua',
    async () => {
      const ifood = await channelConnection('ifood');
      const scheduledTo = new Date(Date.now() + 50 * MIN);
      // O preparo ja comecou: o aceite abre a comanda agora.
      const schedule = {
        orderTiming: 'SCHEDULED',
        scheduledTo,
        preparationStartAt: new Date(Date.now() - MIN),
      };
      const retirada = await channelOrder({
        connection: ifood,
        origin: OrderOrigin.IFOOD,
        channel: OrderChannel.TAKEAWAY,
        items: [{ productId: pratoId, stationId: cozinhaId }],
        schedule,
      });
      const entrega = await channelOrder({
        connection: ifood,
        origin: OrderOrigin.IFOOD,
        channel: OrderChannel.DELIVERY,
        items: [{ productId: pratoId, stationId: cozinhaId }],
        schedule,
      });

      await review.accept(operador(), retirada);
      await review.accept(operador(), entrega);

      const paraRetirar = await ticketAt(retirada, cozinhaId);
      expect(paraRetirar.readyDeadlineAt).toEqual(scheduledTo);
      expect(minutesOf(paraRetirar).due).toBe(40);

      // 50 - 15 = 35 min de prazo, menor que o minimo da faixa: o "deve
      // estar pronta" nunca passa do prazo.
      const paraEntregar = await ticketAt(entrega, cozinhaId);
      const deadline = new Date(scheduledTo.getTime() - 15 * MIN);
      expect(paraEntregar.readyDeadlineAt).toEqual(deadline);
      expect(paraEntregar.readyDueAt).toEqual(deadline);
    },
  );

  // ---- tique do agendado e encalhado (varreduras globais) ------------------

  const scheduler = () =>
    new ChannelScheduledOrdersService(
      prisma,
      { emitToBranch: jest.fn() } as never,
      { mayProcessOrder: jest.fn(() => Promise.resolve(true)) } as never,
    );

  it('tique do agendado: a comanda nasce com o prazo do vinculo', async () => {
    const ifood = await channelConnection('ifood');
    const scheduledTo = new Date(Date.now() + 45 * MIN);
    const orderId = await channelOrder({
      connection: ifood,
      origin: OrderOrigin.IFOOD,
      channel: OrderChannel.TAKEAWAY,
      status: OrderStatus.SENT,
      externalStatus: 'CFM',
      sentAt: new Date(),
      items: [{ productId: pratoId, stationId: cozinhaId }],
      schedule: {
        orderTiming: 'SCHEDULED',
        scheduledTo,
        preparationStartAt: new Date(Date.now() - MIN),
      },
    });

    await system(() => scheduler().openDuePreparations());

    const ticket = await ticketAt(orderId, cozinhaId);
    expect(ticket.readyDeadlineAt).toEqual(scheduledTo);
    expect(minutesOf(ticket).due).toBe(40);
  });

  it('encalhado reaberto: o relogio conta da reabertura, na praca padrao', async () => {
    const ifood = await channelConnection('ifood');
    const orderId = await channelOrder({
      connection: ifood,
      origin: OrderOrigin.IFOOD,
      channel: OrderChannel.DELIVERY,
      status: OrderStatus.SENT,
      externalStatus: 'CFM',
      sentAt: new Date(Date.now() - 30_000),
      items: [{ productId: semPracaId, stationId: null }],
    });
    await tenantFixture.runInTenant(() =>
      prismaControl.integrationReconciliationIssue.create({
        data: {
          tenantId,
          branchId,
          connectionId: ifood.connectionId,
          issueKey: `${CHANNEL_ORDER_WITHOUT_STATION_ISSUE}:${ifood.connectionId}`,
          issueType: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
          severity: 'CRITICAL',
          firstSeenAt: new Date(Date.now() - MIN),
          lastSeenAt: new Date(Date.now() - MIN),
        },
      }),
    );
    const antes = Date.now();

    await system(() => scheduler().openStrandedPreparations());

    const [ticket] = await ticketsOf(orderId);
    expect(ticket).toBeDefined();
    // A praca padrao da filial e a cozinha (KITCHEN vence o bar).
    expect(ticket.kitchenStationId).toBe(cozinhaId);
    expect(ticket.startedAt!.getTime()).toBeGreaterThanOrEqual(antes);
    expect(minutesOf(ticket)).toEqual({ due: 40, deadline: 60 });
  });

  // ---- alteracao do pedido -------------------------------------------------

  ti(
    'acrescimo: a comanda nova nasce com o plano de agora e a viva fica como estava',
    async () => {
      const orderId = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
      ]);
      await shiftClock(orderId, -10);
      const [viva] = await ticketsOf(orderId);

      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: pratoId, quantity: 1 },
            { productId: sobremesaId, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );

      const tickets = await ticketsOf(orderId);
      const original = tickets.find((ticket) => ticket.id === viva.id)!;
      expect(offClock(original)).toEqual(offClock(viva));
      const acrescimo = tickets.find(
        (ticket) => ticket.changeKind === 'ADDITION',
      )!;
      expect(acrescimo.status).toBe(KitchenTicketStatus.IN_PREPARATION);
      expect(minutesOf(acrescimo)).toEqual({ due: 40, deadline: 60 });
    },
  );

  ti(
    'remocao: o aviso nasce cancelado e sem relogio; a viva segue com o dela',
    async () => {
      const orderId = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
        { productId: massaId, quantity: 1 },
      ]);
      const [viva] = await ticketsOf(orderId);

      await amend.amend(
        operador(),
        orderId,
        { items: [{ productId: pratoId, quantity: 1 }] },
        PODE_TUDO,
      );

      const tickets = await ticketsOf(orderId);
      const aviso = tickets.find((ticket) => ticket.changeKind === 'REMOVAL')!;
      expect(aviso.status).toBe(KitchenTicketStatus.CANCELLED);
      expect(offClock(aviso)).toEqual({
        readyDueAt: null,
        readyDeadlineAt: null,
      });
      expect(
        offClock(tickets.find((ticket) => ticket.id === viva.id)!),
      ).toEqual(offClock(viva));
    },
  );

  ti(
    'substituicao so tirando quantidade: herda exatamente o relogio da comanda anterior',
    async () => {
      const orderId = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 3 },
      ]);
      // Relogio da anterior longe do "agora": a heranca nao se confunde com
      // um plano novo.
      await shiftClock(orderId, -10);
      const [anterior] = await ticketsOf(orderId);

      await amend.amend(
        operador(),
        orderId,
        { items: [{ productId: pratoId, quantity: 2 }] },
        PODE_TUDO,
      );

      const tickets = await ticketsOf(orderId);
      const substituta = tickets.find(
        (ticket) => ticket.changeKind === 'REPLACEMENT',
      )!;
      expect(substituta.status).toBe(KitchenTicketStatus.IN_PREPARATION);
      expect(offClock(substituta)).toEqual(offClock(anterior));
      // A anterior ficou vazia e caiu.
      expect(tickets.find((ticket) => ticket.id === anterior.id)!.status).toBe(
        KitchenTicketStatus.CANCELLED,
      );
    },
  );

  ti(
    'substituicao com item novo: vale o maior entre o herdado e o plano de agora',
    async () => {
      // 1) A anterior vence ANTES do plano de agora: governa o plano novo.
      const cedo = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
      ]);
      await shiftClock(cedo, -30);
      await amend.amend(
        operador(),
        cedo,
        { items: [{ productId: massaId, quantity: 1 }] },
        PODE_TUDO,
      );
      const novaCedo = (await ticketsOf(cedo)).find(
        (ticket) => ticket.changeKind === 'REPLACEMENT',
      )!;
      expect(minutesOf(novaCedo)).toEqual({ due: 40, deadline: 60 });

      // 2) A anterior vence DEPOIS do plano de agora: governa a herdada.
      const tarde = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
      ]);
      await shiftClock(tarde, 30);
      const [anterior] = await ticketsOf(tarde);
      await amend.amend(
        operador(),
        tarde,
        { items: [{ productId: massaId, quantity: 1 }] },
        PODE_TUDO,
      );
      const novaTarde = (await ticketsOf(tarde)).find(
        (ticket) => ticket.changeKind === 'REPLACEMENT',
      )!;
      expect(offClock(novaTarde)).toEqual(offClock(anterior));
    },
  );

  ti(
    'alteracao de pedido PRONTO: a remocao nasce sem relogio e o pedido segue pronto; o acrescimo nasce com o plano de agora',
    async () => {
      const orderId = await vender('TAKEAWAY', [
        { productId: pratoId, quantity: 1 },
        { productId: massaId, quantity: 1 },
      ]);
      // Tudo pronto pela cozinha (direto no banco: o nucleo do pronto e de
      // outro construtor e tem spec proprio).
      await tenantFixture.runInTenant(async () => {
        const readyAt = new Date();
        await prismaControl.kitchenTicket.updateMany({
          where: { tenantId, branchId, orderId },
          data: { status: KitchenTicketStatus.READY, readyAt },
        });
        await prismaControl.orderItem.updateMany({
          where: { tenantId, branchId, orderId },
          data: { status: OrderItemStatus.READY, readyAt },
        });
        await prismaControl.order.updateMany({
          where: { tenantId, branchId, id: orderId },
          data: { status: OrderStatus.READY },
        });
      });

      await amend.amend(
        operador(),
        orderId,
        { items: [{ productId: pratoId, quantity: 1 }] },
        PODE_TUDO,
      );
      const aviso = (await ticketsOf(orderId)).find(
        (ticket) => ticket.changeKind === 'REMOVAL',
      )!;
      expect(offClock(aviso)).toEqual({
        readyDueAt: null,
        readyDeadlineAt: null,
      });
      const pedido = await tenantFixture.runInTenant(() =>
        prismaControl.order.findFirstOrThrow({
          where: { tenantId, branchId, id: orderId },
          select: { status: true },
        }),
      );
      expect(pedido.status).toBe(OrderStatus.READY);

      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: pratoId, quantity: 1 },
            { productId: sobremesaId, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      const acrescimo = (await ticketsOf(orderId)).find(
        (ticket) => ticket.changeKind === 'ADDITION',
      )!;
      expect(acrescimo.status).toBe(KitchenTicketStatus.IN_PREPARATION);
      expect(minutesOf(acrescimo)).toEqual({ due: 40, deadline: 60 });
    },
  );

  ti(
    'pedido 99Food nao e alterado no painel: a recusa usa o artigo do parceiro',
    async () => {
      const noventaENove = await channelConnection('ninetynine-food');
      const orderId = await channelOrder({
        connection: noventaENove,
        origin: OrderOrigin.NINETYNINE_FOOD,
        channel: OrderChannel.TAKEAWAY,
        status: OrderStatus.SENT,
        items: [{ productId: pratoId, stationId: cozinhaId }],
      });

      await expect(
        amend.amend(
          operador(),
          orderId,
          { items: [{ productId: pratoId, quantity: 2 }] },
          PODE_TUDO,
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'ORDER_EDIT_CHANNEL',
          message: 'Pedido da 99Food: altere ou cancele pela 99Food.',
        },
      });
    },
  );
});

/** Roteirizador dublado: 2 km de rua, dentro da primeira faixa. */
function routingStub() {
  const route = {
    geometry: [
      [-46.63, -23.55],
      [-46.63, -23.52],
    ],
    durationSec: 600,
    distanceMeters: 2_000,
    source: 'osrm',
    liveTraffic: false,
    index: 0,
    label: 'Mais rapida',
    congestion: 'LOW',
    trafficDelaySec: null,
  };
  return {
    routes: jest.fn().mockResolvedValue([route]),
    route: jest.fn().mockResolvedValue(route),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      // A Loja online com retirada e entrega ligadas, como na suite do aceite
      // (`cupom-fecha-no-aceite`): sem isto a parede DL-01 recusa o ticket de
      // entrega antes de qualquer comanda, e o caso nao prova o relogio.
      if (key === 'PUBLIC_STORE_ENABLED') return 'true';
      if (key === 'PUBLIC_STOREFRONT') return 'true';
      if (key === 'PUBLIC_PICKUP') return 'true';
      if (key === 'DELIVERY_ENABLED') return 'true';
      if (key === 'PUBLIC_DELIVERY') return 'true';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
