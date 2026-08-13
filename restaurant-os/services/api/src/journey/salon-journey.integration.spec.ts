import { randomUUID } from 'node:crypto';
import {
  BillStatus,
  CashMovementType,
  CashRegisterStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
  PaymentMethod,
  ShiftStatus,
  StockMovementType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { defineTenantIntegrationTest } from '../testing/tenant-integration-harness';
import {
  JOURNEY_CASH,
  JOURNEY_MENU,
  JOURNEY_STOCK,
  createJourneyWorld,
  holdBillRowLock,
  produceAndDeliverOrder,
  seatTableWithDraftOrder,
  type JourneyWorld,
  type SeatedTable,
} from './journey-harness';

jest.setTimeout(240_000);

/**
 * G2 §9.6 — JORNADA PILOTO DO SALÃO, ponta a ponta, com EFEITO provado.
 *
 * Um único fio narrativo: abrir turno → abrir caixa → abrir mesa → pedido →
 * produção (KDS) → entrega → conta → recebimento (parcial + quitação) →
 * fechamento → baixa de estoque → reconciliação do caixa → relatório. Cada
 * passo afirma o estado no BANCO e os eventos no JOURNAL/outbox — nunca o
 * retorno do serviço sozinho.
 *
 * A dimensão CONCORRÊNCIA da matriz vive DENTRO da jornada, não ao lado dela:
 *  - pagamento disputado em duas conexões reais (um vencedor, um centavo só);
 *  - estoque no delta-1 (a última unidade sai exatamente uma vez).
 *
 * No fim, a reconciliação ponta a ponta: Σ pagamentos == razão do caixa,
 * estoque baixado == consumo da ficha técnica, journal sem buraco.
 */

const QUEUE_WINDOW_MS = 600;

const MAIN_BURGERS = 2;
const MAIN_SUCOS = 1;
const MAIN_TOTAL_CENTS =
  MAIN_BURGERS * JOURNEY_MENU.burger.priceCents +
  MAIN_SUCOS * JOURNEY_MENU.suco.priceCents; // 6_200
const MAIN_PARTIAL_CASH_CENTS = 2_600;
const MAIN_REMAINDER_CENTS = MAIN_TOTAL_CENTS - MAIN_PARTIAL_CASH_CENTS; // 3_600

const DISPUTED_TOTAL_CENTS = JOURNEY_MENU.burger.priceCents; // 2_500
const DELTA_TOTAL_CENTS = JOURNEY_MENU.pratoDoChef.priceCents; // 9_000

const EXPECTED_DRAWER_CENTS =
  JOURNEY_CASH.openingCents +
  MAIN_PARTIAL_CASH_CENTS +
  DISPUTED_TOTAL_CENTS -
  JOURNEY_CASH.withdrawalCents; // 13_600

const TOTAL_PAYMENTS_CENTS =
  MAIN_TOTAL_CENTS + DISPUTED_TOTAL_CENTS + 2 * DELTA_TOTAL_CENTS; // 26_700

const EXPECTED_CMV_CENTS =
  Math.round(
    (MAIN_BURGERS + 1) *
      JOURNEY_MENU.burger.recipe.carneKgPorUnidade *
      JOURNEY_STOCK.carne.costCents,
  ) +
  (MAIN_BURGERS + 1) *
    JOURNEY_MENU.burger.recipe.paoPorUnidade *
    JOURNEY_STOCK.pao.costCents +
  Math.round(
    MAIN_SUCOS *
      JOURNEY_MENU.suco.recipe.laranjaKgPorUnidade *
      JOURNEY_STOCK.laranja.costCents,
  ) +
  2 *
    JOURNEY_MENU.pratoDoChef.recipe.trufaPorUnidade *
    JOURNEY_STOCK.trufa.costCents; // 7_750

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('G2 §9.6 — jornada piloto do salão (efeito no banco + journal)', () => {
  let world: JourneyWorld;
  const ti = defineTenantIntegrationTest(() => world);
  const journey = {} as {
    shiftId: string;
    cashRegisterId: string;
    main: SeatedTable;
    disputed: SeatedTable;
    deltaA: SeatedTable & { ticketId: string };
    deltaB: SeatedTable & { ticketId: string };
    deltaLoser: 'A' | 'B';
  };

  beforeAll(async () => {
    world = await createJourneyWorld();
  });

  afterAll(async () => {
    if (world) await world.dispose();
  });

  ti('gerente abre o turno: estado OPEN no banco, auditado', async () => {
    const opened = await world.services.shifts.open(
      world.actors.gerente.payload,
      { name: 'Turno da jornada' },
    );
    journey.shiftId = opened.shift.id;

    const shift = await world.services.prisma.shift.findFirstOrThrow({
      where: { id: journey.shiftId, tenantId: world.tenantId },
    });
    expect(shift.status).toBe(ShiftStatus.OPEN);
    expect(shift.openedBy).toBe(world.actors.gerente.userId);

    // Turno não tem evento de domínio hoje; a trilha exigível é a auditoria.
    await expect(
      world.services.prisma.auditLog.count({
        where: {
          tenantId: world.tenantId,
          action: 'shift.opened',
          entityId: journey.shiftId,
        },
      }),
    ).resolves.toBe(1);
  });

  ti(
    'caixa abre o caixa: vinculado ao turno, abertura no razão e no journal',
    async () => {
      const summary = await world.services.cashRegisters.open(
        world.actors.caixa.payload,
        { openingAmountCents: JOURNEY_CASH.openingCents },
      );
      journey.cashRegisterId = summary.cashRegister.id;

      const register =
        await world.services.prisma.cashRegister.findFirstOrThrow({
          where: { id: journey.cashRegisterId, tenantId: world.tenantId },
        });
      expect(register.status).toBe(CashRegisterStatus.OPEN);
      expect(register.shiftId).toBe(journey.shiftId);
      expect(register.openingAmountCents).toBe(JOURNEY_CASH.openingCents);

      await expect(
        world.services.prisma.cashMovement.count({
          where: {
            tenantId: world.tenantId,
            cashRegisterId: journey.cashRegisterId,
            type: CashMovementType.OPENING,
            amountCents: JOURNEY_CASH.openingCents,
          },
        }),
      ).resolves.toBe(1);

      await world.effects.expectJournaled({
        aggregateType: 'CashRegister',
        aggregateId: journey.cashRegisterId,
        eventType: 'cash_register.opened',
      });
    },
  );

  ti(
    'garçom abre a mesa: sessão OPEN, mesa OCCUPIED e a conta nasce no journal',
    async () => {
      const table = world.tables[0];
      const session = await world.services.tableSessions.open(
        world.actors.garcom.payload,
        { tableId: table.id, partySize: 3 },
      );
      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { tenantId: world.tenantId, tableSessionId: session.id },
      });
      journey.main = {
        tableId: table.id,
        tableCode: table.code,
        sessionId: session.id,
        billId: bill.id,
        orderId: '',
      };

      const dbSession =
        await world.services.prisma.tableSession.findFirstOrThrow({
          where: { id: session.id, tenantId: world.tenantId },
          include: { table: true },
        });
      expect(dbSession.status).toBe(TableSessionStatus.OPEN);
      expect(dbSession.table.status).toBe(TableStatus.OCCUPIED);
      expect(dbSession.table.currentSessionId).toBe(session.id);
      expect(bill.status).toBe(BillStatus.OPEN);
      expect(bill.totalCents).toBe(0);

      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: bill.id,
        eventType: 'bill.opened',
        correlationId: session.id,
      });
      await world.effects.expectJournaled({
        aggregateType: 'TableSession',
        aggregateId: session.id,
        eventType: 'table_session.opened',
      });
    },
  );

  ti(
    'estado inválido não vira efeito: enviar pedido vazio é recusado sem rastro no journal',
    async () => {
      const order = await world.services.orders.create(
        world.actors.garcom.payload,
        { tableSessionId: journey.main.sessionId },
      );
      journey.main.orderId = order.id;

      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: order.id,
        eventType: 'order.created',
      });

      await expect(
        world.services.orders.send(world.actors.garcom.payload, order.id, {}),
      ).rejects.toThrow('Pedido sem itens para enviar');

      // A recusa não pode ter deixado efeito: sem envio, sem tickets, sem itens
      // de conta e sem evento de envio.
      await world.effects.expectNotJournaled({
        aggregateType: 'Order',
        aggregateId: order.id,
        eventType: 'order.sent',
      });
      await expect(
        world.services.prisma.kitchenTicket.count({
          where: { tenantId: world.tenantId, orderId: order.id },
        }),
      ).resolves.toBe(0);
      const dbOrder = await world.services.prisma.order.findFirstOrThrow({
        where: { id: order.id, tenantId: world.tenantId },
      });
      expect(dbOrder.status).toBe(OrderStatus.DRAFT);
    },
  );

  ti(
    'garçom envia o pedido: tickets em produção, conta recalculada e estoque AINDA intacto',
    async () => {
      const garcom = world.actors.garcom.payload;
      await world.services.orders.addItem(garcom, journey.main.orderId, {
        productId: world.menu.products.burgerId,
        quantity: MAIN_BURGERS,
      });
      await world.services.orders.addItem(garcom, journey.main.orderId, {
        productId: world.menu.products.sucoId,
        quantity: MAIN_SUCOS,
      });
      await world.services.orders.send(garcom, journey.main.orderId, {});

      const dbOrder = await world.services.prisma.order.findFirstOrThrow({
        where: { id: journey.main.orderId, tenantId: world.tenantId },
        include: { items: true },
      });
      expect(dbOrder.status).toBe(OrderStatus.IN_PREPARATION);
      expect(dbOrder.items).toHaveLength(2);
      for (const item of dbOrder.items) {
        expect(item.status).toBe(OrderItemStatus.IN_PREPARATION);
        expect(item.stockConsumedAt).toBeNull();
      }

      // Um ticket por estação: cozinha (burger) e bar (suco).
      const tickets = await world.services.prisma.kitchenTicket.findMany({
        where: { tenantId: world.tenantId, orderId: journey.main.orderId },
      });
      expect(tickets).toHaveLength(2);
      for (const ticket of tickets) {
        expect(ticket.status).toBe(KitchenTicketStatus.IN_PREPARATION);
      }

      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { id: journey.main.billId, tenantId: world.tenantId },
        include: { items: true },
      });
      expect(bill.subtotalCents).toBe(MAIN_TOTAL_CENTS);
      expect(bill.serviceFeeCents).toBe(0);
      expect(bill.totalCents).toBe(MAIN_TOTAL_CENTS);
      expect(bill.items).toHaveLength(2);

      // Momento da baixa é NA ENTREGA (config da filial): nada consumido ainda.
      await expect(
        world.services.prisma.stockMovement.count({
          where: {
            tenantId: world.tenantId,
            type: StockMovementType.SALE_CONSUMPTION,
          },
        }),
      ).resolves.toBe(0);

      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: journey.main.orderId,
        eventType: 'order.sent',
        correlationId: journey.main.sessionId,
      });
    },
  );

  ti(
    'cozinha produz e garçom entrega (KDS): itens entregues e estoque baixa EXATAMENTE a ficha',
    async () => {
      await produceAndDeliverOrder(world, journey.main, {
        cozinha: world.actors.cozinha,
        garcom: world.actors.garcom,
      });

      const dbOrder = await world.services.prisma.order.findFirstOrThrow({
        where: { id: journey.main.orderId, tenantId: world.tenantId },
        include: { items: true },
      });
      expect(dbOrder.status).toBe(OrderStatus.DELIVERED);
      for (const item of dbOrder.items) {
        expect(item.status).toBe(OrderItemStatus.DELIVERED);
        expect(item.stockConsumedAt).not.toBeNull();
      }

      // KDS deixou rastro no journal: um lote de pronto e um de entrega por ticket.
      await world.effects.expectJournaled(
        {
          aggregateType: 'Order',
          aggregateId: journey.main.orderId,
          eventType: 'order.item.ready',
        },
        2,
      );
      await world.effects.expectJournaled(
        {
          aggregateType: 'Order',
          aggregateId: journey.main.orderId,
          eventType: 'order.item.delivered',
        },
        2,
      );

      // Baixa por ficha técnica: carne 2×0.2, pão 2×1, laranja 1×0.5.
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
        MAIN_BURGERS * JOURNEY_MENU.burger.recipe.carneKgPorUnidade,
        6,
      );
      expect(byIngredient.get(world.menu.ingredients.paoId)).toBeCloseTo(
        MAIN_BURGERS * JOURNEY_MENU.burger.recipe.paoPorUnidade,
        6,
      );
      expect(byIngredient.get(world.menu.ingredients.laranjaId)).toBeCloseTo(
        MAIN_SUCOS * JOURNEY_MENU.suco.recipe.laranjaKgPorUnidade,
        6,
      );

      await world.effects.expectStockLedgerMatchesBalance(
        world.menu.ingredients.carneId,
      );
      await world.effects.expectStockLedgerMatchesBalance(
        world.menu.ingredients.paoId,
      );
    },
  );

  ti(
    'garçom pede a conta: PAYMENT_REQUESTED, mesa em WAITING_PAYMENT, evento no journal',
    async () => {
      await world.services.bills.requestPayment(
        world.actors.garcom.payload,
        journey.main.billId,
        {},
      );

      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { id: journey.main.billId, tenantId: world.tenantId },
      });
      expect(bill.status).toBe(BillStatus.PAYMENT_REQUESTED);

      const table =
        await world.services.prisma.restaurantTable.findFirstOrThrow({
          where: { id: journey.main.tableId, tenantId: world.tenantId },
        });
      expect(table.status).toBe(TableStatus.WAITING_PAYMENT);

      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: journey.main.billId,
        eventType: 'bill.payment_requested',
      });
    },
  );

  ti(
    'caixa recebe parcial em dinheiro: pagamento no razão do caixa aberto',
    async () => {
      await world.services.bills.registerPayment(
        world.actors.caixa.payload,
        journey.main.billId,
        { method: PaymentMethod.CASH, amountCents: MAIN_PARTIAL_CASH_CENTS },
        `main-partial-${journey.main.billId}`,
      );

      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { id: journey.main.billId, tenantId: world.tenantId },
      });
      expect(bill.status).toBe(BillStatus.PARTIALLY_PAID);
      expect(bill.paidCents).toBe(MAIN_PARTIAL_CASH_CENTS);

      const payment =
        await world.services.prisma.externalPaymentRecord.findFirstOrThrow({
          where: { tenantId: world.tenantId, billId: journey.main.billId },
        });
      expect(payment.method).toBe(PaymentMethod.CASH);
      expect(payment.amountCents).toBe(MAIN_PARTIAL_CASH_CENTS);
      // Dinheiro tem endereço: o caixa aberto NAQUELE instante.
      expect(payment.cashRegisterId).toBe(journey.cashRegisterId);

      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: journey.main.billId,
        eventType: 'bill.payment_registered',
      });
    },
  );

  ti(
    'replay idempotente do mesmo pagamento não duplica um centavo',
    async () => {
      await world.services.bills.registerPayment(
        world.actors.caixa.payload,
        journey.main.billId,
        { method: PaymentMethod.CASH, amountCents: MAIN_PARTIAL_CASH_CENTS },
        `main-partial-${journey.main.billId}`,
      );

      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { id: journey.main.billId, tenantId: world.tenantId },
      });
      expect(bill.paidCents).toBe(MAIN_PARTIAL_CASH_CENTS);
      await expect(
        world.services.prisma.externalPaymentRecord.count({
          where: { tenantId: world.tenantId, billId: journey.main.billId },
        }),
      ).resolves.toBe(1);
      // O journal também não ganhou segundo evento: replay é leitura, não efeito.
      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: journey.main.billId,
        eventType: 'bill.payment_registered',
      });
    },
  );

  ti('caixa quita o restante na máquina de débito: conta PAID', async () => {
    await world.services.bills.registerPayment(
      world.actors.caixa.payload,
      journey.main.billId,
      {
        method: PaymentMethod.DEBIT_MACHINE,
        amountCents: MAIN_REMAINDER_CENTS,
      },
      `main-rest-${journey.main.billId}`,
    );

    const bill = await world.services.prisma.bill.findFirstOrThrow({
      where: { id: journey.main.billId, tenantId: world.tenantId },
    });
    expect(bill.status).toBe(BillStatus.PAID);
    expect(bill.paidCents).toBe(MAIN_TOTAL_CENTS);
    expect(bill.totalCents).toBe(MAIN_TOTAL_CENTS);

    await world.effects.expectJournaled(
      {
        aggregateType: 'Bill',
        aggregateId: journey.main.billId,
        eventType: 'bill.payment_registered',
      },
      2,
    );
  });

  ti(
    'caixa faz sangria: movimento negativo no razão e evento no journal',
    async () => {
      await world.services.cashRegisters.createMovement(
        world.actors.caixa.payload,
        journey.cashRegisterId,
        {
          type: CashMovementType.WITHDRAWAL,
          amountCents: JOURNEY_CASH.withdrawalCents,
          reason: 'Sangria de seguranca',
        },
      );

      const movement =
        await world.services.prisma.cashMovement.findFirstOrThrow({
          where: {
            tenantId: world.tenantId,
            cashRegisterId: journey.cashRegisterId,
            type: CashMovementType.WITHDRAWAL,
          },
        });
      expect(movement.amountCents).toBe(JOURNEY_CASH.withdrawalCents);

      await world.effects.expectJournaled({
        aggregateType: 'CashMovement',
        aggregateId: movement.id,
        eventType: 'cash_register.movement_created',
      });
    },
  );

  ti(
    'caixa fecha a conta e garçom encerra a sessão: mesa liberada para limpeza',
    async () => {
      await world.services.bills.close(
        world.actors.caixa.payload,
        journey.main.billId,
        {},
      );
      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { id: journey.main.billId, tenantId: world.tenantId },
      });
      expect(bill.status).toBe(BillStatus.CLOSED);
      expect(bill.closedAt).not.toBeNull();
      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: journey.main.billId,
        eventType: 'bill.closed',
      });

      await world.services.tableSessions.close(
        world.actors.garcom.payload,
        journey.main.sessionId,
        {},
      );
      const session = await world.services.prisma.tableSession.findFirstOrThrow(
        {
          where: { id: journey.main.sessionId, tenantId: world.tenantId },
          include: { table: true },
        },
      );
      expect(session.status).toBe(TableSessionStatus.CLOSED);
      expect(session.table.status).toBe(TableStatus.DIRTY);
      expect(session.table.currentSessionId).toBeNull();
      await world.effects.expectJournaled({
        aggregateType: 'TableSession',
        aggregateId: journey.main.sessionId,
        eventType: 'table_session.closed',
      });

      // A conta inteira, do nascimento ao fechamento, sem buraco de versão.
      await world.effects.expectContiguousJournal('Bill', journey.main.billId);
    },
  );

  ti(
    'CONCORRÊNCIA: pagamento disputado em duas conexões — exatamente um vencedor',
    async () => {
      // Mini-jornada na mesa 2, até a conta solicitada.
      const seated = await seatTableWithDraftOrder(
        world,
        world.actors.garcom,
        world.tables[1].code,
        [{ productId: world.menu.products.burgerId, quantity: 1 }],
      );
      journey.disputed = seated;
      await world.services.orders.send(
        world.actors.garcom.payload,
        seated.orderId,
        {},
      );
      await produceAndDeliverOrder(world, seated, {
        cozinha: world.actors.cozinha,
        garcom: world.actors.garcom,
      });
      await world.services.bills.requestPayment(
        world.actors.caixa.payload,
        seated.billId,
        {},
      );

      // Terceira conexão prende a linha da conta; os dois contendores entram na
      // fila do MESMO lock e a disputa é decidida pelo Postgres, não por sleep.
      const holder = holdBillRowLock(
        world.holderPrisma,
        seated.billId,
        world.tenantId,
        world.branchId,
      );
      await holder.acquired;

      const first = world.services.bills.registerPayment(
        world.actors.caixa.payload,
        seated.billId,
        { method: PaymentMethod.CASH, amountCents: DISPUTED_TOTAL_CENTS },
        `disputed-a-${randomUUID()}`,
      );
      await sleep(QUEUE_WINDOW_MS);
      const second = world.contender.bills.registerPayment(
        world.actors.caixa.payload,
        seated.billId,
        { method: PaymentMethod.CASH, amountCents: DISPUTED_TOTAL_CENTS },
        `disputed-b-${randomUUID()}`,
      );
      await sleep(QUEUE_WINDOW_MS);
      holder.release();
      await holder.done;

      const results = await Promise.allSettled([first, second]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      expect(fulfilled).toHaveLength(1);

      // O efeito no banco é de UM pagamento, não importa qual conexão venceu.
      const bill = await world.services.prisma.bill.findFirstOrThrow({
        where: { id: seated.billId, tenantId: world.tenantId },
      });
      expect(bill.status).toBe(BillStatus.PAID);
      expect(bill.paidCents).toBe(DISPUTED_TOTAL_CENTS);
      await expect(
        world.services.prisma.externalPaymentRecord.count({
          where: { tenantId: world.tenantId, billId: seated.billId },
        }),
      ).resolves.toBe(1);
      await world.effects.expectJournaled({
        aggregateType: 'Bill',
        aggregateId: seated.billId,
        eventType: 'bill.payment_registered',
      });

      // Encerramento normal da mesa disputada.
      await world.services.bills.close(
        world.actors.caixa.payload,
        seated.billId,
        {},
      );
      await world.services.tableSessions.close(
        world.actors.garcom.payload,
        seated.sessionId,
        {},
      );
      await world.effects.expectContiguousJournal('Bill', seated.billId);
    },
  );

  ti(
    'CONCORRÊNCIA: estoque no delta-1 — a última unidade sai exatamente uma vez',
    async () => {
      // Duas mesas pedem o prato cuja ficha consome a ÚNICA trufa em estoque.
      // A leitura na composição do pedido deixa as duas passarem (1 ≥ 1); quem
      // segura o piso é o UPDATE condicional na entrega.
      const seatedA = await seatTableWithDraftOrder(
        world,
        world.actors.garcom,
        world.tables[2].code,
        [{ productId: world.menu.products.pratoDoChefId, quantity: 1 }],
      );
      const seatedB = await seatTableWithDraftOrder(
        world,
        world.actors.garcom,
        world.tables[3].code,
        [{ productId: world.menu.products.pratoDoChefId, quantity: 1 }],
      );
      const garcom = world.actors.garcom.payload;
      await world.services.orders.send(garcom, seatedA.orderId, {});
      await world.services.orders.send(garcom, seatedB.orderId, {});

      const ticketFor = async (orderId: string) =>
        (
          await world.services.prisma.kitchenTicket.findFirstOrThrow({
            where: { tenantId: world.tenantId, orderId },
            select: { id: true },
          })
        ).id;
      const ticketA = await ticketFor(seatedA.orderId);
      const ticketB = await ticketFor(seatedB.orderId);
      journey.deltaA = { ...seatedA, ticketId: ticketA };
      journey.deltaB = { ...seatedB, ticketId: ticketB };

      const cozinha = world.actors.cozinha.payload;
      await world.services.kitchen.readyTicket(cozinha, 'kitchen', ticketA, {});
      await world.services.kitchen.readyTicket(cozinha, 'kitchen', ticketB, {});

      // Entrega simultânea em duas conexões: só uma baixa cabe no saldo 1.
      const results = await Promise.allSettled([
        world.services.kitchen.deliverTicket(
          garcom,
          'kitchen',
          ticketA,
          {},
          seatedA.sessionId,
        ),
        world.contender.kitchen.deliverTicket(
          garcom,
          'kitchen',
          ticketB,
          {},
          seatedB.sessionId,
        ),
      ]);
      const fulfilledCount = results.filter(
        (r) => r.status === 'fulfilled',
      ).length;
      expect(fulfilledCount).toBe(1);
      const loserIndex = results[0].status === 'fulfilled' ? 1 : 0;
      journey.deltaLoser = loserIndex === 0 ? 'A' : 'B';
      const rejection = results[loserIndex] as PromiseRejectedResult;
      expect((rejection.reason as Error).message).toContain(
        'Estoque insuficiente',
      );

      // Banco: trufa em exatamente ZERO (nunca negativa), UMA baixa de venda, e
      // a entrega perdedora foi revertida INTEIRA (ticket READY, itens READY).
      const trufa = await world.services.prisma.ingredient.findFirstOrThrow({
        where: { id: world.menu.ingredients.trufaId, tenantId: world.tenantId },
      });
      expect(Number(trufa.currentStock)).toBe(0);
      await expect(
        world.services.prisma.stockMovement.count({
          where: {
            tenantId: world.tenantId,
            ingredientId: world.menu.ingredients.trufaId,
            type: StockMovementType.SALE_CONSUMPTION,
          },
        }),
      ).resolves.toBe(1);

      const loser = loserIndex === 0 ? journey.deltaA : journey.deltaB;
      const loserTicket =
        await world.services.prisma.kitchenTicket.findFirstOrThrow({
          where: { id: loser.ticketId, tenantId: world.tenantId },
        });
      expect(loserTicket.status).toBe(KitchenTicketStatus.READY);
      const loserItems = await world.services.prisma.orderItem.findMany({
        where: { tenantId: world.tenantId, orderId: loser.orderId },
      });
      for (const item of loserItems) {
        expect(item.status).toBe(OrderItemStatus.READY);
        expect(item.stockConsumedAt).toBeNull();
      }

      // Recuperação operacional: gerente repõe 1 trufa e a entrega passa.
      await world.services.stock.manualIn(world.actors.gerente.payload, {
        ingredientId: world.menu.ingredients.trufaId,
        quantity: 1,
        unitCostCents: JOURNEY_STOCK.trufa.costCents,
        reason: 'Reposicao apos delta-1',
      });
      await world.services.kitchen.deliverTicket(
        garcom,
        'kitchen',
        loser.ticketId,
        {},
        loser.sessionId,
      );
      const trufaAfter =
        await world.services.prisma.ingredient.findFirstOrThrow({
          where: {
            id: world.menu.ingredients.trufaId,
            tenantId: world.tenantId,
          },
        });
      expect(Number(trufaAfter.currentStock)).toBe(0);
      await world.effects.expectStockLedgerMatchesBalance(
        world.menu.ingredients.trufaId,
      );

      // As duas mesas seguem a jornada até o fim (Pix não passa pela gaveta).
      for (const seated of [seatedA, seatedB]) {
        await world.services.bills.requestPayment(
          world.actors.caixa.payload,
          seated.billId,
          {},
        );
        await world.services.bills.registerPayment(
          world.actors.caixa.payload,
          seated.billId,
          {
            method: PaymentMethod.PIX_EXTERNAL,
            amountCents: DELTA_TOTAL_CENTS,
          },
          `delta-${seated.billId}`,
        );
        await world.services.bills.close(
          world.actors.caixa.payload,
          seated.billId,
          {},
        );
        await world.services.tableSessions.close(
          world.actors.garcom.payload,
          seated.sessionId,
          {},
        );
      }
    },
  );

  ti(
    'caixa fecha o caixa: contado == esperado, diferença zero, conferência por método',
    async () => {
      const closed = await world.services.cashRegisters.close(
        world.actors.caixa.payload,
        journey.cashRegisterId,
        { countedCashCents: EXPECTED_DRAWER_CENTS },
      );
      expect(closed.cash.differenceCents).toBe(0);

      const register =
        await world.services.prisma.cashRegister.findFirstOrThrow({
          where: { id: journey.cashRegisterId, tenantId: world.tenantId },
        });
      expect(register.status).toBe(CashRegisterStatus.CLOSED);
      expect(register.expectedCashCents).toBe(EXPECTED_DRAWER_CENTS);
      expect(register.closingAmountCents).toBe(EXPECTED_DRAWER_CENTS);
      expect(register.differenceCents).toBe(0);

      const cashReconciliation =
        await world.services.prisma.cashMethodReconciliation.findFirstOrThrow({
          where: {
            tenantId: world.tenantId,
            cashRegisterId: journey.cashRegisterId,
            method: PaymentMethod.CASH,
          },
        });
      expect(cashReconciliation.systemAmountCents).toBe(EXPECTED_DRAWER_CENTS);
      expect(cashReconciliation.confirmedAmountCents).toBe(
        EXPECTED_DRAWER_CENTS,
      );
      expect(cashReconciliation.differenceCents).toBe(0);

      await world.effects.expectJournaled({
        aggregateType: 'CashRegister',
        aggregateId: journey.cashRegisterId,
        eventType: 'cash_register.closed',
      });
      await world.effects.expectContiguousJournal(
        'CashRegister',
        journey.cashRegisterId,
      );
    },
  );

  ti(
    'gerente fecha o turno: totais do turno batem com o que entrou',
    async () => {
      const summary = await world.services.shifts.close(
        world.actors.gerente.payload,
        journey.shiftId,
        { note: 'Fim da jornada piloto' },
      );

      const shift = await world.services.prisma.shift.findFirstOrThrow({
        where: { id: journey.shiftId, tenantId: world.tenantId },
      });
      expect(shift.status).toBe(ShiftStatus.CLOSED);
      expect(shift.closedBy).toBe(world.actors.gerente.userId);

      expect(summary.totals.grossPaymentsCents).toBe(TOTAL_PAYMENTS_CENTS);
      expect(summary.totals.closedBillsCount).toBe(4);
      expect(summary.totals.cashRegistersCount).toBe(1);
      expect(summary.totals.cashDifferenceCents).toBe(0);
    },
  );

  ti(
    'relatório de reconciliação do gerente: allOk e custos da ficha técnica',
    async () => {
      const report = await world.services.reports.reconciliation(
        world.actors.gerente.payload,
        {},
      );
      expect(report.allOk).toBe(true);
      expect(report.summary.sales.closedBills).toBe(4);
      expect(report.summary.sales.totalCents).toBe(TOTAL_PAYMENTS_CENTS);
      expect(report.summary.sales.paidCents).toBe(TOTAL_PAYMENTS_CENTS);
      expect(report.summary.payments.totalCents).toBe(TOTAL_PAYMENTS_CENTS);
      expect(report.summary.payments.inCashCents).toBe(TOTAL_PAYMENTS_CENTS);
      expect(report.summary.payments.outCashCents).toBe(0);
      expect(report.summary.cost.cmvCents).toBe(EXPECTED_CMV_CENTS);
      expect(report.summary.cash.closedRegisters).toBe(1);
      expect(report.summary.cash.driftCount).toBe(0);
    },
  );

  ti(
    'RECONCILIAÇÃO PONTA A PONTA: pagamentos = razão do caixa, estoque = ficha, journal sem buraco',
    async () => {
      // 1. DINHEIRO. Σ pagamentos == Σ pago nas contas fechadas == razão do caixa.
      const paymentsTotal = await world.effects.paymentsTotalCents();
      expect(paymentsTotal).toBe(TOTAL_PAYMENTS_CENTS);

      const closedBills = await world.services.prisma.bill.findMany({
        where: { tenantId: world.tenantId, status: BillStatus.CLOSED },
      });
      expect(closedBills).toHaveLength(4);
      const billsPaid = closedBills.reduce(
        (total, bill) => total + bill.paidCents,
        0,
      );
      expect(billsPaid).toBe(TOTAL_PAYMENTS_CENTS);
      for (const bill of closedBills) {
        expect(bill.paidCents).toBe(bill.totalCents);
      }

      // Todo pagamento tem endereço: o caixa da jornada.
      const linkedTotal = await world.effects.paymentsTotalCents({
        cashRegisterId: journey.cashRegisterId,
      });
      expect(linkedTotal).toBe(TOTAL_PAYMENTS_CENTS);

      // Gaveta: abertura + dinheiro − sangria, provada de novo a partir dos
      // registros crus (não do snapshot salvo).
      const cashPayments = await world.effects.paymentsTotalCents({
        cashRegisterId: journey.cashRegisterId,
        method: PaymentMethod.CASH,
      });
      const movements = await world.services.prisma.cashMovement.findMany({
        where: {
          tenantId: world.tenantId,
          cashRegisterId: journey.cashRegisterId,
        },
      });
      const sumType = (type: CashMovementType) =>
        movements
          .filter((movement) => movement.type === type)
          .reduce((total, movement) => total + movement.amountCents, 0);
      const recomputedDrawer =
        JOURNEY_CASH.openingCents +
        cashPayments +
        sumType(CashMovementType.IN) -
        sumType(CashMovementType.OUT) -
        sumType(CashMovementType.WITHDRAWAL) +
        sumType(CashMovementType.ADJUSTMENT);
      expect(recomputedDrawer).toBe(EXPECTED_DRAWER_CENTS);

      // 2. ESTOQUE. Saldo == razão de movimentos para TODOS os insumos, e a soma
      // das baixas de venda == consumo da ficha técnica dos itens entregues.
      for (const ingredientId of Object.values(world.menu.ingredients)) {
        await world.effects.expectStockLedgerMatchesBalance(ingredientId);
      }
      await world.effects.expectSaleConsumptionMatchesRecipes();

      const finalBalances: Array<[string, number]> = [
        [
          world.menu.ingredients.carneId,
          JOURNEY_STOCK.carne.initial -
            (MAIN_BURGERS + 1) * JOURNEY_MENU.burger.recipe.carneKgPorUnidade,
        ],
        [
          world.menu.ingredients.paoId,
          JOURNEY_STOCK.pao.initial -
            (MAIN_BURGERS + 1) * JOURNEY_MENU.burger.recipe.paoPorUnidade,
        ],
        [
          world.menu.ingredients.laranjaId,
          JOURNEY_STOCK.laranja.initial -
            MAIN_SUCOS * JOURNEY_MENU.suco.recipe.laranjaKgPorUnidade,
        ],
        [world.menu.ingredients.trufaId, 0],
      ];
      for (const [ingredientId, expected] of finalBalances) {
        const ingredient =
          await world.services.prisma.ingredient.findFirstOrThrow({
            where: { id: ingredientId, tenantId: world.tenantId },
          });
        expect(Number(ingredient.currentStock)).toBeCloseTo(expected, 6);
      }

      // 3. JOURNAL. Nenhum agregado com buraco de versão e o outbox espelhando o
      // event store um-para-um — a verdade publicada é a verdade gravada.
      const integrity = await world.effects.expectJournalIntegrity();
      expect(integrity.aggregates).toBeGreaterThanOrEqual(10);
    },
  );
});
