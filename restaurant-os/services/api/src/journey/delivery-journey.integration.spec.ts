import {
  BillStatus,
  CashRegisterStatus,
  GeocodePrecisionSource,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PaymentMethod,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  ShiftStatus,
  StockMovementType,
} from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { quoteInputsFingerprint } from '../public-store/delivery-quote.service';
import type { CreatePublicOrderDto } from '../public-store/dto/create-public-order.dto';
import { hashTrackingToken } from '../public-store/public-order.service';
import { defineTenantIntegrationTest } from '../testing/tenant-integration-harness';
import {
  JOURNEY_CASH,
  JOURNEY_GEO,
  JOURNEY_MENU,
  JOURNEY_ROUTE,
  JOURNEY_STOCK,
  createJourneyWorld,
  readyAllTickets,
  type JourneyWorld,
} from './journey-harness';

jest.setTimeout(240_000);

/**
 * G2 §9.6 — VARIAÇÃO DELIVERY da jornada piloto, ponta a ponta.
 *
 * O fio: link público publicado → cliente ANÔNIMO cota a entrega e envia o
 * pedido (a única escrita anônima é o PublicOrderTicket) → operador ACEITA (o
 * claim materializa pedido, conta, comandas e corrida na mesma transação) →
 * cozinha PRODUZ → gerente DESPACHA (rota congelada) → entregador RECEBE na
 * porta (claim único; a conta fecha pelo caminho canônico e o estoque baixa na
 * MESMA transação, timing ON_BILL_CLOSED) → retorno do entregador → caixa e
 * turno fecham → CONCILIAÇÃO DO CANAL: relatório por origem (PUBLIC_LINK),
 * acerto do entregador e reconciliação geral, sem um centavo de resto.
 *
 * Mesmo afirmador da jornada do salão: cada passo prova o estado no BANCO e os
 * eventos no JOURNAL/outbox — nunca o retorno do serviço sozinho.
 *
 * Dimensões da matriz embutidas AQUI:
 *  - estados de erro: aceite duplicado (409), recusa tardia (409), despacho
 *    sem atribuição (400), despacho antes do pronto (400), baixa dupla (409);
 *  - timeout/retry: replay do recebimento na porta com a MESMA chave de
 *    idempotência devolve a MESMA resposta sem segundo pagamento.
 */

const DELIVERY_BURGERS = 1;
const DELIVERY_SUCOS = 2;
const SUBTOTAL_CENTS =
  DELIVERY_BURGERS * JOURNEY_MENU.burger.priceCents +
  DELIVERY_SUCOS * JOURNEY_MENU.suco.priceCents; // 4_900
const TOTAL_CENTS = SUBTOTAL_CENTS + JOURNEY_ROUTE.feeCents; // 5_400
const TENDERED_CENTS = 10_000;
const CHANGE_CENTS = TENDERED_CENTS - TOTAL_CENTS; // 4_600
/** Diaria a parte: aqui a jornada so prova o fixo POR ENTREGA, em centavos. */
const COURIER_PAY_CENTS = 700;
const EXPECTED_DRAWER_CENTS = JOURNEY_CASH.openingCents + TOTAL_CENTS; // 15_400

const EXPECTED_CMV_CENTS =
  Math.round(
    DELIVERY_BURGERS *
      JOURNEY_MENU.burger.recipe.carneKgPorUnidade *
      JOURNEY_STOCK.carne.costCents,
  ) +
  DELIVERY_BURGERS *
    JOURNEY_MENU.burger.recipe.paoPorUnidade *
    JOURNEY_STOCK.pao.costCents +
  Math.round(
    DELIVERY_SUCOS *
      JOURNEY_MENU.suco.recipe.laranjaKgPorUnidade *
      JOURNEY_STOCK.laranja.costCents,
  ); // 1_000

describe('G2 §9.6 — jornada DELIVERY do link público (efeito no banco + journal)', () => {
  let world: JourneyWorld;
  const ti = defineTenantIntegrationTest(() => world);
  const journey = {} as {
    slug: string;
    store: { tenantId: string; branchId: string };
    shiftId: string;
    cashRegisterId: string;
    trackingToken: string;
    ticketId: string;
    orderId: string;
    billId: string;
    deliveryId: string;
    courierId: string;
    doorKey: string;
    doorResult: unknown;
  };

  beforeAll(async () => {
    // ON_BILL_CLOSED: a baixa de estoque acontece na MESMA transação do
    // recebimento na porta — e a reconciliação final prova exatamente isso.
    world = await createJourneyWorld({
      stockConsumptionTiming: 'ON_BILL_CLOSED',
    });
  });

  afterAll(async () => {
    if (world) await world.dispose();
  });

  ti(
    'gerente publica o link da loja: origem geográfica, slug e entrega ligada',
    async () => {
      // A origem vem ANTES: ligar entrega sem coordenada é recusado pelo
      // serviço real (taxa sairia zerada e sem raio).
      await world.services.delivery.setLocation(
        world.tenantId,
        world.branchId,
        'Rua da Matriz, 100 - Centro',
      );
      const branch = await world.services.prisma.branch.findFirstOrThrow({
        where: { id: world.branchId, tenantId: world.tenantId },
      });
      expect(branch.latitude).toBeCloseTo(JOURNEY_GEO.branch.lat, 6);
      expect(branch.longitude).toBeCloseTo(JOURNEY_GEO.branch.lng, 6);

      journey.slug = `jornada-entrega-${world.tenantId.slice(0, 8)}`;
      await world.services.storefrontAdmin.claimSlug(
        world.actors.gerente.payload,
        journey.slug,
      );
      const config = await world.services.storefrontAdmin.update(
        world.actors.gerente.payload,
        { enabled: true, acceptsDelivery: true },
      );
      expect(config.enabled).toBe(true);
      expect(config.acceptsDelivery).toBe(true);

      // O resolver público é quem transforma o slug em loja — mesma porta que a
      // URL do cliente usa.
      const resolution = await world.services.storeResolver.resolve(
        journey.slug,
      );
      if (resolution.kind !== 'store') {
        throw new Error('Slug publicado deveria resolver para a loja');
      }
      expect(resolution.store.tenantId).toBe(world.tenantId);
      expect(resolution.store.branchId).toBe(world.branchId);
      journey.store = resolution.store;
    },
  );

  ti(
    'turno e caixa abertos: a loja está de pé para receber o canal',
    async () => {
      const opened = await world.services.shifts.open(
        world.actors.gerente.payload,
        { name: 'Turno da jornada de entrega' },
      );
      journey.shiftId = opened.shift.id;
      const summary = await world.services.cashRegisters.open(
        world.actors.caixa.payload,
        { openingAmountCents: JOURNEY_CASH.openingCents },
      );
      journey.cashRegisterId = summary.cashRegister.id;

      const shift = await world.services.prisma.shift.findFirstOrThrow({
        where: { id: journey.shiftId, tenantId: world.tenantId },
      });
      expect(shift.status).toBe(ShiftStatus.OPEN);
      await world.effects.expectJournaled({
        aggregateType: 'CashRegister',
        aggregateId: journey.cashRegisterId,
        eventType: 'cash_register.opened',
      });
    },
  );

  ti(
    'cliente anônimo cota e pede: a única escrita é o ticket — e o reenvio não duplica',
    async () => {
      const store = await resolvedStore();
      const quote = await world.services.deliveryQuotes.quote(store, {
        address: {
          postalCode: '01310100',
          street: 'Rua das Gaivotas',
          district: 'Centro',
          city: 'Sao Paulo',
          state: 'SP',
        },
        number: '55',
        complement: null,
        reference: 'Portao azul',
        coordinate: {
          latitude: JOURNEY_GEO.customer.lat,
          longitude: JOURNEY_GEO.customer.lng,
          source: GeocodePrecisionSource.PIN_CONFIRMED,
          meters: 8,
        },
        inputsFingerprint: quoteInputsFingerprint({
          postalCode: '01310100',
          number: '55',
          pin: {
            latitude: JOURNEY_GEO.customer.lat,
            longitude: JOURNEY_GEO.customer.lng,
          },
        }),
      });
      // A cotação é o contrato de dinheiro do canal: rota real (stub 'osrm'),
      // taxa da zona, dentro do raio — e nada disso vem do corpo do pedido.
      expect(quote.delivery).toEqual({
        withinRange: true,
        feeCents: JOURNEY_ROUTE.feeCents,
        distanceMeters: JOURNEY_ROUTE.meters,
        etaMinutes: JOURNEY_ROUTE.durationSec / 60,
        estimated: false,
      });

      const dto = {
        clientRequestId: `entrega-${world.tenantId.slice(0, 8)}`,
        customerName: 'Cliente do Link',
        customerPhone: '11 98888-7777',
        items: [
          {
            productId: world.menu.products.burgerId,
            quantity: DELIVERY_BURGERS,
          },
          { productId: world.menu.products.sucoId, quantity: DELIVERY_SUCOS },
        ],
        fulfillment: 'DELIVERY',
        quoteToken: quote.quoteToken,
        paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
        cashTenderedCents: TENDERED_CENTS,
        paymentIntentNote: 'Vou pagar com nota de cem',
        elapsedMs: 45_000,
      } as CreatePublicOrderDto;

      const accepted = await world.services.publicOrders.create(
        store,
        dto,
        '203.0.113.77',
      );
      expect(accepted.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
      expect(accepted.totalCents).toBe(TOTAL_CENTS);
      journey.trackingToken = accepted.trackingToken;

      const ticket =
        await world.services.prisma.publicOrderTicket.findFirstOrThrow({
          where: {
            tenantId: world.tenantId,
            trackingTokenHash: hashTrackingToken(accepted.trackingToken),
          },
        });
      journey.ticketId = ticket.id;
      expect(ticket.channel).toBe(OrderChannel.DELIVERY);
      expect(ticket.subtotalCents).toBe(SUBTOTAL_CENTS);
      expect(ticket.totalCents).toBe(TOTAL_CENTS);
      expect(ticket.deliveryFeeCents).toBe(JOURNEY_ROUTE.feeCents);
      expect(ticket.deliveryFeeEstimated).toBe(false);
      expect(ticket.distanceMeters).toBe(JOURNEY_ROUTE.meters);
      expect(ticket.latitude).toBeCloseTo(JOURNEY_GEO.customer.lat, 6);
      expect(ticket.longitude).toBeCloseTo(JOURNEY_GEO.customer.lng, 6);
      expect(ticket.precisionSource).toBe(GeocodePrecisionSource.PIN_CONFIRMED);
      expect(ticket.addressLabel).toContain('Rua das Gaivotas');
      expect(ticket.addressLabel).toContain('55');
      // O troco é PROMETIDO aqui e congelado no ticket — o entregador leva este
      // número, não um recálculo de amanhã.
      expect(ticket.cashTenderedCents).toBe(TENDERED_CENTS);
      expect(ticket.cashChangeCents).toBe(CHANGE_CENTS);

      // A superfície anônima escreve UMA linha: nada de pedido, conta, comanda,
      // corrida ou estoque — e nenhum evento de domínio.
      const scope = { tenantId: world.tenantId };
      expect({
        pedidos: await world.services.prisma.order.count({ where: scope }),
        contas: await world.services.prisma.bill.count({ where: scope }),
        comandas: await world.services.prisma.kitchenTicket.count({
          where: scope,
        }),
        corridas: await world.services.prisma.deliveryOrder.count({
          where: scope,
        }),
        baixas: await world.services.prisma.stockMovement.count({
          where: { ...scope, type: StockMovementType.SALE_CONSUMPTION },
        }),
      }).toEqual({
        pedidos: 0,
        contas: 0,
        comandas: 0,
        corridas: 0,
        baixas: 0,
      });
      await world.effects.expectNotJournaled({ aggregateType: 'Order' });
      await world.effects.expectNotJournaled({ aggregateType: 'Bill' });

      // Duplo-toque com o MESMO clientRequestId: devolve o pedido que já existe
      // (sem reemitir o token) e o banco continua com UM ticket.
      const replayed = await world.services.publicOrders.create(
        store,
        dto,
        '203.0.113.77',
      );
      expect(replayed.totalCents).toBe(TOTAL_CENTS);
      await expect(
        world.services.prisma.publicOrderTicket.count({
          where: { tenantId: world.tenantId },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'operador aceita: pedido, conta, comandas e corrida nascem JUNTOS — estoque intacto',
    async () => {
      const inbox = await world.services.publicOrderInbox.list(
        world.actors.gerente.payload,
      );
      expect(inbox).toHaveLength(1);
      expect(inbox[0].channel).toBe(OrderChannel.DELIVERY);
      expect(inbox[0].deliveryFeeCents).toBe(JOURNEY_ROUTE.feeCents);
      expect(inbox[0].cashChangeCents).toBe(CHANGE_CENTS);

      const acceptedBy = world.actors.gerente;
      const result = await world.services.publicOrderInbox.accept(
        acceptedBy.payload,
        journey.ticketId,
      );
      journey.orderId = result.orderId;

      const ticket =
        await world.services.prisma.publicOrderTicket.findFirstOrThrow({
          where: { id: journey.ticketId, tenantId: world.tenantId },
        });
      expect(ticket.status).toBe(PublicOrderTicketStatus.ACCEPTED);
      expect(ticket.orderId).toBe(result.orderId);
      expect(ticket.reviewedBy).toBe(acceptedBy.userId);

      const order = await world.services.prisma.order.findFirstOrThrow({
        where: { id: result.orderId, tenantId: world.tenantId },
        include: { items: true },
      });
      expect(order.channel).toBe(OrderChannel.DELIVERY);
      expect(order.origin).toBe(OrderOrigin.PUBLIC_LINK);
      expect(order.status).toBe(OrderStatus.IN_PREPARATION);
      expect(order.subtotalCents).toBe(SUBTOTAL_CENTS);
      expect(order.totalCents).toBe(TOTAL_CENTS);
      expect(order.customerName).toBe('Cliente do Link');
      expect(order.items).toHaveLength(2);

      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { tenantId: world.tenantId, orderId: order.id },
        include: { items: true },
      });
      journey.billId = bill.id;
      expect(bill.status).toBe(BillStatus.PAYMENT_REQUESTED);
      expect(bill.channel).toBe(OrderChannel.DELIVERY);
      expect(bill.totalCents).toBe(TOTAL_CENTS);
      // Invariante de toda Bill: subtotal = Σ linhas DA CONTA (a taxa de entrega
      // é uma linha). Era exatamente aqui que a conta nascia torta e o relatório
      // de reconciliação acusava divergência — achado desta jornada.
      expect(bill.subtotalCents).toBe(TOTAL_CENTS);
      expect(bill.serviceFeeCents).toBe(0);
      // A taxa de entrega é uma LINHA da conta: sem ela o caixa fecharia com
      // diferença exatamente do tamanho das entregas do dia.
      const feeLine = bill.items.find(
        (item) => item.nameSnapshot === 'Taxa de entrega',
      );
      expect(feeLine?.totalCents).toBe(JOURNEY_ROUTE.feeCents);
      expect(feeLine?.orderItemId).toBeNull();
      expect(bill.items).toHaveLength(3);

      // Um ticket por praça: cozinha (burger) e bar (suco).
      const tickets = await world.services.prisma.kitchenTicket.findMany({
        where: { tenantId: world.tenantId, orderId: order.id },
      });
      expect(tickets).toHaveLength(2);
      for (const kitchenTicket of tickets) {
        expect(kitchenTicket.status).toBe(KitchenTicketStatus.IN_PREPARATION);
      }

      // A corrida nasce na MESMA transação do aceite, com o dinheiro congelado
      // da cotação — não um recálculo.
      const delivery =
        await world.services.prisma.deliveryOrder.findFirstOrThrow({
          where: { tenantId: world.tenantId, orderId: order.id },
        });
      journey.deliveryId = delivery.id;
      expect(delivery.status).toBe('PENDING');
      expect(delivery.totalCents).toBe(TOTAL_CENTS);
      expect(delivery.deliveryFeeCents).toBe(JOURNEY_ROUTE.feeCents);
      expect(delivery.distanceMeters).toBe(JOURNEY_ROUTE.meters);
      expect(delivery.latitude).toBeCloseTo(JOURNEY_GEO.customer.lat, 6);
      expect(delivery.code).toBe(order.code);

      // O journal conta a história inteira do nascimento, espelhada no outbox.
      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: order.id,
        eventType: 'order.created',
      });
      await world.effects.expectJournaled(
        {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: 'order.item.added',
        },
        2,
      );
      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: order.id,
        eventType: 'order.sent',
        correlationId: order.id,
      });
      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: bill.id,
        eventType: 'bill.opened',
      });
      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: bill.id,
        eventType: 'bill.payment_requested',
      });

      // Timing ON_BILL_CLOSED: aceitar e produzir NÃO baixam estoque.
      await expect(
        world.services.prisma.stockMovement.count({
          where: {
            tenantId: world.tenantId,
            type: StockMovementType.SALE_CONSUMPTION,
          },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'estado de erro: segundo aceite e recusa tardia levam 409 limpo, sem segundo agregado',
    async () => {
      await expect(
        world.services.publicOrderInbox.accept(
          world.actors.caixa.payload,
          journey.ticketId,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        world.services.publicOrderInbox.reject(
          world.actors.gerente.payload,
          journey.ticketId,
          'Tarde demais',
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const scope = { tenantId: world.tenantId };
      expect({
        pedidos: await world.services.prisma.order.count({ where: scope }),
        contas: await world.services.prisma.bill.count({ where: scope }),
        corridas: await world.services.prisma.deliveryOrder.count({
          where: scope,
        }),
      }).toEqual({ pedidos: 1, contas: 1, corridas: 1 });
      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: journey.orderId,
        eventType: 'order.created',
      });
    },
  );

  ti(
    'produção: despacho antes da hora é recusado DUAS vezes; cozinha e bar deixam o pedido READY',
    async () => {
      // Sem entregador atribuído não há despacho.
      await expect(
        world.services.delivery.dispatch(
          world.tenantId,
          world.branchId,
          journey.deliveryId,
        ),
      ).rejects.toThrow('Só despacha entrega atribuída');

      /*
       * O ENTREGADOR DA JORNADA NASCE COM REGUA DE PAGAMENTO.
       *
       * Ele nascia sem modelo definido, e a jornada seguia afirmando que o
       * periodo estava saudavel — com uma entrega concluida que ninguem sabia
       * quanto pagar. O acerto so fecha quando as duas pontas fecham: o que a
       * loja recebeu do cliente E o que a loja deve a quem entregou.
       */
      const courier = await world.services.delivery.createCourier(
        world.actors.gerente.payload,
        {
          name: 'Entregador da Jornada',
          vehicle: 'MOTO',
          payModel: 'FIXED_PER_DELIVERY',
          payFixedCents: COURIER_PAY_CENTS,
        },
      );
      journey.courierId = courier.id;
      await world.services.delivery.assign(
        world.tenantId,
        world.branchId,
        journey.deliveryId,
        courier.id,
        world.actors.gerente.userId,
      );
      const assigned =
        await world.services.prisma.deliveryOrder.findFirstOrThrow({
          where: { id: journey.deliveryId, tenantId: world.tenantId },
        });
      expect(assigned.status).toBe('ASSIGNED');
      expect(assigned.courierId).toBe(courier.id);

      // Atribuída, mas a cozinha ainda não terminou: a moto não sai sem comida.
      await expect(
        world.services.delivery.dispatch(
          world.tenantId,
          world.branchId,
          journey.deliveryId,
        ),
      ).rejects.toThrow('O pedido precisa estar pronto antes de sair');

      await readyAllTickets(world, journey.orderId, world.actors.cozinha);
      const order = await world.services.prisma.order.findFirstOrThrow({
        where: { id: journey.orderId, tenantId: world.tenantId },
        include: { items: true },
      });
      expect(order.status).toBe(OrderStatus.READY);
      for (const item of order.items) {
        expect(item.status).toBe(OrderItemStatus.READY);
        expect(item.stockConsumedAt).toBeNull();
      }
      await world.effects.expectJournaled(
        {
          aggregateType: 'Order',
          aggregateId: journey.orderId,
          eventType: 'order.item.ready',
        },
        2,
      );
    },
  );

  ti(
    'despacho: rota real congelada, ETA prometido e entregador em rota',
    async () => {
      await world.services.delivery.dispatch(
        world.tenantId,
        world.branchId,
        journey.deliveryId,
        0,
        world.actors.gerente.userId,
      );

      const delivery =
        await world.services.prisma.deliveryOrder.findFirstOrThrow({
          where: { id: journey.deliveryId, tenantId: world.tenantId },
        });
      expect(delivery.status).toBe('DISPATCHED');
      expect(delivery.dispatchedAt).not.toBeNull();
      expect(delivery.routeSource).toBe('osrm');
      expect(delivery.distanceMeters).toBe(JOURNEY_ROUTE.meters);
      expect(delivery.etaMinutes).toBe(JOURNEY_ROUTE.durationSec / 60);
      expect(delivery.returnDistanceMeters).toBe(JOURNEY_ROUTE.meters);
      expect(delivery.totalTravelMeters).toBe(2 * JOURNEY_ROUTE.meters);
      expect(Array.isArray(delivery.routeGeometry)).toBe(true);

      const courier = await world.services.prisma.courier.findFirstOrThrow({
        where: { id: journey.courierId, tenantId: world.tenantId },
      });
      expect(courier.status).toBe('ON_ROUTE');
    },
  );

  ti(
    'recebimento na porta: claim único fecha a conta pelo caminho CANÔNICO e baixa o estoque AGORA',
    async () => {
      journey.doorKey = `porta-${journey.deliveryId}`;
      const result = await world.services.delivery.completeDelivery(
        world.tenantId,
        world.branchId,
        journey.deliveryId,
        { paymentMethod: PaymentMethod.CASH, tenderedCents: TENDERED_CENTS },
        world.actors.caixa.payload,
        journey.doorKey,
      );
      journey.doorResult = result;
      expect(result).toMatchObject({
        ok: true,
        deliveryId: journey.deliveryId,
        paymentStatus: 'PAID_AT_DOOR',
        receivedCents: TOTAL_CENTS,
        changeCents: CHANGE_CENTS,
        awaitingCourierReturn: true,
      });

      const delivery =
        await world.services.prisma.deliveryOrder.findFirstOrThrow({
          where: { id: journey.deliveryId, tenantId: world.tenantId },
        });
      expect(delivery.status).toBe('DELIVERED');
      expect(delivery.settledAt).not.toBeNull();
      expect(delivery.amountReceivedCents).toBe(TOTAL_CENTS);
      expect(delivery.changeCents).toBe(CHANGE_CENTS);

      // E A BAIXA CONCLUI O PEDIDO. O passe nao entrega pedido da loja com
      // corrida viva: quem conclui e esta baixa. Sem isto, pedido, comanda e
      // itens ficavam READY para sempre — "So atrasados" eterno, producao em
      // aberto nos relatorios e nada no historico do passe.
      const concluido = await world.services.prisma.order.findFirstOrThrow({
        where: { id: journey.orderId, tenantId: world.tenantId },
        include: { items: true, kitchenTickets: true },
      });
      expect(concluido.status).toBe(OrderStatus.DELIVERED);
      for (const item of concluido.items) {
        expect(item.status).toBe(OrderItemStatus.DELIVERED);
        expect(item.deliveredAt).not.toBeNull();
      }
      for (const ticket of concluido.kitchenTickets) {
        expect(ticket.status).toBe(KitchenTicketStatus.DELIVERED);
        expect(ticket.deliveredAt).not.toBeNull();
      }
      // E o journal acompanha: a projeção não pode congelar o pedido em READY.
      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: journey.orderId,
        eventType: 'order.item.delivered',
      });
      const statusEvents = await world.services.prisma.eventStoreEntry.findMany(
        {
          where: {
            tenantId: world.tenantId,
            aggregateType: 'Order',
            aggregateId: journey.orderId,
            eventType: 'order.status.changed',
          },
          orderBy: { globalSequence: 'asc' },
        },
      );
      expect(statusEvents.at(-1)?.payload).toMatchObject({
        status: OrderStatus.DELIVERED,
      });

      // O dinheiro tem endereço: o caixa aberto, com a chave do comando amarrada
      // ao recebimento — é o que torna o retry de rede um replay e não um roubo.
      const payment =
        await world.services.prisma.externalPaymentRecord.findFirstOrThrow({
          where: { tenantId: world.tenantId, billId: journey.billId },
        });
      expect(payment.method).toBe(PaymentMethod.CASH);
      expect(payment.amountCents).toBe(TOTAL_CENTS);
      expect(payment.tenderedCents).toBe(TENDERED_CENTS);
      expect(payment.changeCents).toBe(CHANGE_CENTS);
      expect(payment.cashRegisterId).toBe(journey.cashRegisterId);
      expect(payment.idempotencyKeyId).not.toBeNull();
      expect(delivery.settlementPaymentId).toBe(payment.id);

      // Fechamento canônico: status, paidCents e o evento bill.closed — não um
      // UPDATE cru que pularia estoque e journal.
      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { id: journey.billId, tenantId: world.tenantId },
      });
      expect(bill.status).toBe(BillStatus.CLOSED);
      expect(bill.paidCents).toBe(TOTAL_CENTS);
      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: journey.billId,
        eventType: 'bill.closed',
      });
      await world.effects.expectContiguousJournal('Bill', journey.billId);

      // ON_BILL_CLOSED: o estoque baixou AGORA, na mesma transação — exatamente
      // a ficha técnica dos itens entregues.
      const movements = await world.services.prisma.stockMovement.findMany({
        where: {
          tenantId: world.tenantId,
          type: StockMovementType.SALE_CONSUMPTION,
        },
      });
      const byIngredient = new Map<string, number>();
      for (const movement of movements) {
        byIngredient.set(
          movement.ingredientId,
          (byIngredient.get(movement.ingredientId) ?? 0) -
            Number(movement.quantity),
        );
      }
      expect(byIngredient.get(world.menu.ingredients.carneId)).toBeCloseTo(
        DELIVERY_BURGERS * JOURNEY_MENU.burger.recipe.carneKgPorUnidade,
        6,
      );
      expect(byIngredient.get(world.menu.ingredients.paoId)).toBeCloseTo(
        DELIVERY_BURGERS * JOURNEY_MENU.burger.recipe.paoPorUnidade,
        6,
      );
      expect(byIngredient.get(world.menu.ingredients.laranjaId)).toBeCloseTo(
        DELIVERY_SUCOS * JOURNEY_MENU.suco.recipe.laranjaKgPorUnidade,
        6,
      );
      await world.effects.expectStockLedgerMatchesBalance(
        world.menu.ingredients.carneId,
      );
      await world.effects.expectStockLedgerMatchesBalance(
        world.menu.ingredients.laranjaId,
      );
      await world.effects.expectSaleConsumptionMatchesRecipes();
    },
  );

  ti(
    'timeout/retry: replay com a MESMA chave devolve a MESMA baixa; sem chave, 409 limpo',
    async () => {
      // O prazo estourou e a resposta se perdeu: o operador re-tenta com a MESMA
      // chave. O journal de idempotência devolve a resposta gravada — nenhum
      // segundo pagamento, nenhum segundo evento.
      const replayed = await world.services.delivery.completeDelivery(
        world.tenantId,
        world.branchId,
        journey.deliveryId,
        { paymentMethod: PaymentMethod.CASH, tenderedCents: TENDERED_CENTS },
        world.actors.caixa.payload,
        journey.doorKey,
      );
      expect(replayed).toEqual(journey.doorResult);

      // Sem chave, o claim atômico é a garantia: estado que mudou embaixo de
      // quem pediu é 409 (recarregue), não 400 nem efeito.
      const failure = await world.services.delivery
        .completeDelivery(
          world.tenantId,
          world.branchId,
          journey.deliveryId,
          { paymentMethod: PaymentMethod.CASH },
          world.actors.caixa.payload,
        )
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(failure).toBeInstanceOf(ConflictException);
      expect((failure as ConflictException).getResponse()).toMatchObject({
        code: 'DELIVERY_ALREADY_SETTLED',
      });

      await expect(
        world.services.prisma.externalPaymentRecord.count({
          where: { tenantId: world.tenantId, billId: journey.billId },
        }),
      ).resolves.toBe(1);
      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: journey.billId,
        eventType: 'bill.closed',
      });
      await expect(
        world.services.prisma.stockMovement.count({
          where: {
            tenantId: world.tenantId,
            type: StockMovementType.SALE_CONSUMPTION,
          },
        }),
      ).resolves.toBe(3);
    },
  );

  ti(
    'retorno do entregador: quilometragem fecha e o entregador volta a ficar disponível',
    async () => {
      const result = await world.services.delivery.confirmReturn(
        world.tenantId,
        world.branchId,
        journey.deliveryId,
        {},
        world.actors.gerente.userId,
      );
      expect(result.ok).toBe(true);
      expect(result.totalTravelMeters).toBe(2 * JOURNEY_ROUTE.meters);

      const courier = await world.services.prisma.courier.findFirstOrThrow({
        where: { id: journey.courierId, tenantId: world.tenantId },
      });
      expect(courier.status).toBe('AVAILABLE');
    },
  );

  ti('caixa e turno fecham redondos com o dinheiro do canal', async () => {
    const closed = await world.services.cashRegisters.close(
      world.actors.caixa.payload,
      journey.cashRegisterId,
      { countedCashCents: EXPECTED_DRAWER_CENTS },
    );
    expect(closed.cash.differenceCents).toBe(0);

    const register = await world.services.prisma.cashRegister.findFirstOrThrow({
      where: { id: journey.cashRegisterId, tenantId: world.tenantId },
    });
    expect(register.status).toBe(CashRegisterStatus.CLOSED);
    expect(register.expectedCashCents).toBe(EXPECTED_DRAWER_CENTS);
    expect(register.differenceCents).toBe(0);
    await world.effects.expectJournaled({
      aggregateType: 'CashRegister',
      aggregateId: journey.cashRegisterId,
      eventType: 'cash_register.closed',
    });
    await world.effects.expectContiguousJournal(
      'CashRegister',
      journey.cashRegisterId,
    );

    const summary = await world.services.shifts.close(
      world.actors.gerente.payload,
      journey.shiftId,
      { note: 'Fim da jornada de entrega' },
    );
    expect(summary.totals.grossPaymentsCents).toBe(TOTAL_CENTS);
    expect(summary.totals.closedBillsCount).toBe(1);
    expect(summary.totals.cashRegistersCount).toBe(1);
    expect(summary.totals.cashDifferenceCents).toBe(0);
  });

  ti(
    'CONCILIAÇÃO DO CANAL: origem PUBLIC_LINK, acerto do entregador e reconciliação geral sem resto',
    async () => {
      // 1. O relatório de CANAIS atribui a venda à origem certa. Sem isto a
      // venda do link entraria como venda da casa e a comparação morreria.
      const channels = await world.services.reports.channels(
        world.actors.gerente.payload,
        {},
      );
      expect(channels.totals).toMatchObject({
        orders: 1,
        cancelledOrders: 0,
        revenueCents: TOTAL_CENTS,
      });
      const publicLink = channels.channels.find(
        (row) => row.origin === OrderOrigin.PUBLIC_LINK,
      );
      expect(publicLink).toMatchObject({
        orders: 1,
        revenueCents: TOTAL_CENTS,
        itemsSold: DELIVERY_BURGERS + DELIVERY_SUCOS,
        // Link público não tem vínculo de marketplace: comissão null, não zero.
        finance: null,
      });
      // `revenueCents` por forma de atendimento entrou em 20/11/2026 (app do dono:
      // Salao x Balcao dentro do INTERNAL). Aqui a origem tem um canal so, entao a
      // receita do canal e a da origem inteira.
      expect(publicLink?.byChannel).toEqual([
        {
          channel: OrderChannel.DELIVERY,
          orders: 1,
          revenueCents: TOTAL_CENTS,
        },
      ]);

      // 2. O acerto do ENTREGADOR: entregue == recebido, sem resto, com o troco
      // e o caixa de destino visíveis por corrida.
      const courierSummary = await world.services.delivery.courierSummary(
        world.tenantId,
        world.branchId,
        {},
      );
      expect(courierSummary.totals).toMatchObject({
        delivered: 1,
        grossCents: TOTAL_CENTS,
        receivedCents: TOTAL_CENTS,
        deliveryFeesCents: JOURNEY_ROUTE.feeCents,
        awaitingSettlement: 0,
        awaitingReturn: 0,
        reconciliationDifferenceCents: 0,
      });
      expect(courierSummary.insight.status).toBe('HEALTHY');
      /*
       * QUANTO PAGAR AO ENTREGADOR, fechado. `estado: 'completo'` e a unica
       * forma em que existe `cents`: com qualquer entrega sem valor calculado o
       * total nem sequer oferece o campo, justamente para nenhuma tela poder
       * imprimir "R$ 0,00" no lugar de "nao sei".
       */
      expect(courierSummary.totals.pay).toEqual({
        estado: 'completo',
        cents: COURIER_PAY_CENTS,
        calculadas: 1,
        pendentes: 0,
        motivos: [],
      });
      const courierRow = courierSummary.rows.find(
        (row) => row.courier.id === journey.courierId,
      );
      expect(courierRow?.deliveries[0]).toMatchObject({
        totalCents: TOTAL_CENTS,
        receivedCents: TOTAL_CENTS,
        tenderedCents: TENDERED_CENTS,
        changeCents: CHANGE_CENTS,
        cashRegisterId: journey.cashRegisterId,
        onTime: true,
      });

      // 3. A reconciliação GERAL da filial: contas = pagamentos = caixa, CMV da
      // ficha técnica, journal sem buraco.
      const report = await world.services.reports.reconciliation(
        world.actors.gerente.payload,
        {},
      );
      expect(report.allOk).toBe(true);
      /*
       * `toEqual` ESTRITO, e de proposito — 29/08/2026.
       *
       * O PR #144 (b6674c2c) deu a `reconciliation()` um campo novo em cada
       * bloco do resumo: `summary.sales.reversedCents` (devolvido nas contas do
       * conjunto, sobre a vida inteira delas) e `summary.payments.reversedCents`
       * (devolvido NO PERIODO). Estes dois `toEqual` ficaram vermelhos no dia,
       * e ninguem soube: a suite de integracao so rodava em `workflow_dispatch`.
       *
       * A TENTACAO ERRADA seria trocar por `toMatchObject`. O estrito e
       * exatamente quem pega campo novo no resumo do dinheiro — e campo novo no
       * resumo do dinheiro e a classe de mudanca que MAIS precisa de um humano
       * olhando, porque uma tela que soma o que o servidor manda passa a somar
       * uma coluna que ninguem decidiu. Afrouxar aqui trocaria uma falha
       * barulhenta e correta por silencio permanente.
       *
       * O VALOR CERTO PARA ESTA JORNADA E ZERO, e nao "qualquer coisa": o link
       * publico vende uma vez, o entregador acerta em dinheiro e nada e
       * devolvido. Um `reversedCents` diferente de zero aqui seria dinheiro
       * saindo de uma jornada que nunca pediu estorno — e agora o teste diz
       * isso em voz alta em vez de nao olhar.
       */
      expect(report.summary.sales).toEqual({
        closedBills: 1,
        totalCents: TOTAL_CENTS,
        paidCents: TOTAL_CENTS,
        reversedCents: 0,
      });
      expect(report.summary.payments).toEqual({
        totalCents: TOTAL_CENTS,
        inCashCents: TOTAL_CENTS,
        outCashCents: 0,
        reversedCents: 0,
      });
      expect(report.summary.cost.cmvCents).toBe(EXPECTED_CMV_CENTS);
      expect(report.summary.cash.closedRegisters).toBe(1);
      expect(report.summary.cash.driftCount).toBe(0);

      await expect(world.effects.paymentsTotalCents()).resolves.toBe(
        TOTAL_CENTS,
      );

      // 4. Estoque final: exatamente o inicial menos a ficha técnica entregue.
      const finalBalances: Array<[string, number]> = [
        [
          world.menu.ingredients.carneId,
          JOURNEY_STOCK.carne.initial -
            DELIVERY_BURGERS * JOURNEY_MENU.burger.recipe.carneKgPorUnidade,
        ],
        [
          world.menu.ingredients.paoId,
          JOURNEY_STOCK.pao.initial -
            DELIVERY_BURGERS * JOURNEY_MENU.burger.recipe.paoPorUnidade,
        ],
        [
          world.menu.ingredients.laranjaId,
          JOURNEY_STOCK.laranja.initial -
            DELIVERY_SUCOS * JOURNEY_MENU.suco.recipe.laranjaKgPorUnidade,
        ],
        [world.menu.ingredients.trufaId, JOURNEY_STOCK.trufa.initial],
      ];
      for (const [ingredientId, expected] of finalBalances) {
        const ingredient =
          await world.services.prisma.ingredient.findFirstOrThrow({
            where: { id: ingredientId, tenantId: world.tenantId },
          });
        expect(Number(ingredient.currentStock)).toBeCloseTo(expected, 6);
        await world.effects.expectStockLedgerMatchesBalance(ingredientId);
      }

      // 5. Journal do tenant inteiro: contíguo por agregado e espelhado 1:1 no
      // outbox — a verdade publicada é a verdade gravada.
      const integrity = await world.effects.expectJournalIntegrity();
      expect(integrity.aggregates).toBeGreaterThanOrEqual(3);
    },
  );

  async function resolvedStore() {
    const resolution = await world.services.storeResolver.resolve(journey.slug);
    if (resolution.kind !== 'store') {
      throw new Error('A loja publicada sumiu do resolver');
    }
    return resolution.store;
  }
});
