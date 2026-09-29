import {
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
} from '@prisma/client';
import { DeliveryService } from './delivery.service';

/**
 * A BAIXA NA PORTA TERMINA O QUE O PASSE TERMINAVA (11/09/2026).
 *
 * Homologacao do iFood: o passe parou de concluir pedido de ENTREGA da loja
 * publica com corrida — ele vai ate PRONTO e quem conclui e a corrida. Duas
 * coisas dependiam do "Entregue ao salao" daquele pedido, e as duas passaram
 * para ca, na MESMA transacao da baixa:
 *
 * 1. O ESTOQUE. ON_ITEM_DELIVERED e o momento PADRAO da filial
 *    (`BranchSettings.stockConsumptionTiming`); sem outro gatilho, recusar o
 *    passe pararia de baixar insumo em silencio.
 * 2. A CONCLUSAO. Sem ela o pedido, a comanda e os itens ficavam READY para
 *    sempre: o pedido entrava para sempre em "So atrasados" e no `lateCount`,
 *    a comanda contava como producao em aberto no `liveSnapshot` dos
 *    relatorios e nunca aparecia no historico do passe, que so lista
 *    DELIVERED.
 *
 * Na mesma transacao de proposito. So para pedido da loja publica — o pedido
 * interno continua sendo concluido pelo passe, e o do iFood tem a matriz de
 * autoridade e o CON.
 *
 * V3 (27/09/2026): as duas coisas passaram para o NUCLEO da conclusao fisica
 * (`physical-completion.ts`), que o "Entreguei" do motoboy dispara na propria
 * transacao do fato. Esta baixa o chama como consumidor idempotente — quando
 * o motoboy ja tocou, nada muda aqui; quando o operador baixa uma parada ainda
 * em rota, a baixa e o aceite do fato e o nucleo conclui e baixa com a mesma
 * regra. Os casos abaixo continuam medindo o que a baixa produz, agora pelo
 * nucleo: a hora gravada e a FISICA, a baixa so pega item ENTREGUE ainda sem
 * baixa, e uma recusa DETERMINISTICA do estoque nao reverte mais a baixa — ela
 * vira pendencia gravada e alertada (R3 do desenho).
 */
const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const actor = {
  sub: 'operador-1',
  tenantId: TENANT,
  branchId: BRANCH,
  email: 'operador@mawall.invalid',
  authVersion: 1,
};

/** O pedido como o banco o devolve DEPOIS das trocas da propria conclusao. */
type PedidoNoBanco = {
  status: OrderStatus;
  itens: OrderItemStatus[];
  /** Itens que estavam PRONTOS quando a baixa chegou. */
  prontos: string[];
  /** Comandas PRONTAS quando a baixa chegou (lidas antes de escritas, V3). */
  comandasProntas: string[];
  /** Itens ENTREGUES ainda sem baixa de estoque depois da conclusao. */
  semBaixa: string[];
};

const PEDIDO_PRONTO: PedidoNoBanco = {
  status: OrderStatus.READY,
  itens: [OrderItemStatus.DELIVERED, OrderItemStatus.DELIVERED],
  prontos: ['item-1', 'item-2'],
  comandasProntas: ['ticket-1'],
  semBaixa: ['item-1', 'item-2'],
};

/** A hora FISICA da entrega (a do "Entreguei"), gravada na linha da entrega. */
const HORA_DA_PORTA = new Date('2026-09-27T20:05:00.000Z');

function build(
  origin: 'PUBLIC_LINK' | 'INTERNAL' | 'IFOOD',
  pedido: PedidoNoBanco = PEDIDO_PRONTO,
  plano: {
    shortages?: Array<{
      ingredientId: string;
      ingredientName: string;
      required: string;
      available: string | null;
    }>;
  } = {},
) {
  // Os dublês REGISTRAM cada baixa e cada escrita: o teste le as listas, nao
  // `.mock.calls` (que devolve `any` e conta no orcamento de lint).
  const momentos: string[] = [];
  const escritas: string[] = [];
  /** O `where` de cada comanda fechada: pedido, tenant, filial e status. */
  const alvos: Array<Record<string, string>> = [];
  const eventos: Array<{
    eventType: string;
    payload: unknown;
    naTransacao: boolean;
  }> = [];
  /** A hora gravada em comandas e itens: a FISICA, nunca a do processamento. */
  const horas: unknown[] = [];
  const settled = {
    id: DELIVERY_ID,
    paymentStatus: 'PREPAID',
    amountReceivedCents: 0,
    changeCents: 0,
    courierId: 'courier-1',
    returnedAt: null,
  };
  // Conta ja paga: o caminho pre-pago nao abre caixa nem grava recebimento, e o
  // spec mede so o gatilho de estoque e a conclusao.
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
    deliveryOrder: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        code: 'ENT-1',
        orderId: 'order-1',
        courierId: 'courier-1',
        arrivedAt: null,
        order: { bill: { id: 'bill-1' } },
      }),
      // V3: a leitura do NUCLEO da conclusao fisica, sob a trava, depois do
      // claim — a entrega ja DELIVERED, com a hora da porta.
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        code: 'ENT-1',
        status: 'DELIVERED',
        deliveredAt: HORA_DA_PORTA,
        runId: null,
        orderId: 'order-1',
        order: {
          id: 'order-1',
          origin,
          channel: 'DELIVERY',
          status: pedido.status,
        },
      }),
      update: jest.fn().mockResolvedValue(settled),
    },
    bill: {
      findFirstOrThrow: jest.fn().mockResolvedValue({
        id: 'bill-1',
        status: 'OPEN',
        totalCents: 5_000,
        paidCents: 5_000,
      }),
    },
    orderItem: {
      // Duas leituras diferentes: a da CONCLUSAO pergunta pelos PRONTOS; a do
      // ESTOQUE (V3) pergunta pelos ENTREGUES ainda sem baixa.
      findMany: jest.fn((args: { where: { status?: unknown } }) =>
        Promise.resolve(
          args.where.status === OrderItemStatus.READY
            ? pedido.prontos.map((id) => ({ id }))
            : pedido.semBaixa.map((id) => ({ id })),
        ),
      ),
      updateMany: jest.fn(
        (args: {
          where: { id: { in: string[] } };
          data: { status: string; deliveredAt: unknown };
        }) => {
          escritas.push(
            `itens:${args.where.id.in.join(',')}->${args.data.status}${carimbo(
              args.data.deliveredAt,
            )}`,
          );
          horas.push(args.data.deliveredAt);
          return Promise.resolve({ count: args.where.id.in.length });
        },
      ),
    },
    kitchenTicket: {
      // V3: as comandas PRONTAS sao LIDAS antes de escritas, para o aviso
      // pos-commit saber quais fechou e em que praca.
      findMany: jest.fn().mockResolvedValue(
        pedido.comandasProntas.map((id) => ({
          id,
          kitchenStation: { type: 'KITCHEN' },
        })),
      ),
      updateMany: jest.fn(
        (args: {
          where: Record<string, unknown> & { status: string };
          data: { status: string; deliveredAt: unknown };
        }) => {
          escritas.push(
            `comandas:${args.where.status}->${args.data.status}${carimbo(
              args.data.deliveredAt,
            )}`,
          );
          alvos.push(args.where);
          horas.push(args.data.deliveredAt);
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    order: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          status: pedido.status,
          items: pedido.itens.map((status) => ({ status })),
        }),
      ),
      updateMany: jest.fn(
        (args: { where: { status: string }; data: { status: string } }) => {
          escritas.push(`pedido:${args.where.status}->${args.data.status}`);
          return Promise.resolve({ count: 1 });
        },
      ),
    },
  };
  const prisma = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        orderId: 'order-1',
        order: { origin, bill: { id: 'bill-1' }, channelLink: null },
      }),
    },
    $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const mudancas = [
    { ingredientId: 'carne', quantity: 0.18, movementId: 'movimento-1' },
  ];
  const stock = {
    // A PRE-TRAVA do pedido inteiro (V3): o superconjunto dos insumos, uma vez,
    // antes de qualquer baixa desta transacao.
    lockPendingIngredientsWithin: jest
      .fn<Promise<string[]>, [unknown, unknown, readonly string[]]>()
      .mockResolvedValue(['carne']),
    // O PLANO (V3): decide se a baixa cabe ANTES de escrever.
    planOrderItemsAtTimingWithin: jest.fn(
      (_client: unknown, _user: unknown, ids: string[]) =>
        Promise.resolve({
          dueItemIds: ids,
          enforceFloor: (plano.shortages ?? []).length > 0,
          shortages: plano.shortages ?? [],
        }),
    ),
    consumeOrderItemsAtTiming: jest.fn(
      (_client: unknown, _user: unknown, ids: string[], momento: string) => {
        momentos.push(`${momento}:${ids.join(',')}`);
        return Promise.resolve(mudancas);
      },
    ),
    auditConsumption: jest.fn().mockResolvedValue(undefined),
  };
  const domainEvents = {
    appendWithin: jest.fn(
      (client: unknown, event: { eventType: string; payload: unknown }) => {
        eventos.push({
          eventType: event.eventType,
          payload: event.payload,
          naTransacao: client === tx,
        });
        return Promise.resolve(null);
      },
    ),
  };
  const bills = { closeBillWithin: jest.fn().mockResolvedValue(undefined) };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const alerts = {
    createOrUpdate: jest.fn().mockResolvedValue({ id: 'alerta-1' }),
    resolveByReference: jest.fn().mockResolvedValue(0),
    publishUpsert: jest.fn(),
    publishResolvedStale: jest.fn(),
  };
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch: jest.fn(), emitToPermission: jest.fn() } as never,
    bills as never,
    undefined,
    undefined,
    undefined,
    stock as never,
    domainEvents as never,
    alerts as never,
  );
  return {
    service,
    tx,
    stock,
    momentos,
    escritas,
    alvos,
    eventos,
    horas,
    mudancas,
    bills,
    alerts,
  };
}

/** O ator estreito que o nucleo recebe: o operador, sem o token inteiro. */
const OPERADOR = {
  kind: 'USER',
  sub: actor.sub,
  tenantId: TENANT,
  branchId: BRANCH,
};

/** O carimbo de hora da escrita, sem prender o teste ao relogio. */
function carimbo(deliveredAt: unknown) {
  return deliveredAt instanceof Date ? '@agora' : '@SEM-HORA';
}

describe('baixa na porta: o momento de entrega do pedido da loja com corrida', () => {
  it('pedido da loja publica: dispara ON_ITEM_DELIVERED dos itens ainda sem baixa, na mesma transacao', async () => {
    const h = build('PUBLIC_LINK');

    await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

    // V3: so item ENTREGUE ainda sem baixa e candidato (o despacho exige o
    // pedido pronto, entao e o mesmo conjunto de antes na pratica).
    expect(h.tx.orderItem.findMany).toHaveBeenCalledWith({
      where: {
        orderId: 'order-1',
        tenantId: TENANT,
        branchId: BRANCH,
        status: OrderItemStatus.DELIVERED,
        stockConsumedAt: null,
      },
      select: { id: true },
    });
    expect(h.momentos).toEqual(['ON_ITEM_DELIVERED:item-1,item-2']);
    // Dentro da transacao da baixa: o cliente e o `tx`, nao o Prisma raiz — e
    // o autor e o ator ESTREITO do operador, nunca o JWT inteiro.
    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
      h.tx,
      OPERADOR,
      ['item-1', 'item-2'],
      'ON_ITEM_DELIVERED',
    );
    // A PRE-TRAVA do pedido inteiro vem uma vez, ANTES do plano e da baixa:
    // `ON_ITEM_DELIVERED` e `ON_BILL_CLOSED` escrevem so em linha ja segura.
    expect(h.stock.lockPendingIngredientsWithin).toHaveBeenCalledTimes(1);
    expect(h.stock.lockPendingIngredientsWithin).toHaveBeenCalledWith(
      h.tx,
      actor,
      ['order-1'],
    );
    expect(
      h.stock.lockPendingIngredientsWithin.mock.invocationCallOrder[0],
    ).toBeLessThan(
      h.stock.consumeOrderItemsAtTiming.mock.invocationCallOrder[0],
    );
    // A trilha e o aviso de estoque saem DEPOIS do commit, com a entrega como
    // referencia.
    expect(h.stock.auditConsumption).toHaveBeenCalledWith(actor, h.mudancas, {
      deliveryId: DELIVERY_ID,
      scope: 'delivery',
    });
    // E a conta continua fechando pelo caminho canonico.
    expect(h.bills.closeBillWithin).toHaveBeenCalledTimes(1);
  });

  it.each(['INTERNAL', 'IFOOD'] as const)(
    'pedido %s: a baixa na porta nao dispara o momento de entrega',
    async (origin) => {
      const h = build(origin);

      await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

      expect(h.momentos).toEqual([]);
      expect(h.tx.orderItem.findMany).not.toHaveBeenCalled();
      expect(h.stock.auditConsumption).not.toHaveBeenCalled();
    },
  );
});

describe('baixa na porta: quem conclui o pedido da loja com corrida', () => {
  it('comanda, itens e pedido viram ENTREGUE, com o journal junto', async () => {
    const h = build('PUBLIC_LINK');

    await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

    expect(h.escritas).toEqual([
      'comandas:READY->DELIVERED@agora',
      'itens:item-1,item-2->DELIVERED@agora',
      'pedido:READY->DELIVERED',
    ]);
    // A comanda fecha SO a do pedido desta corrida, no tenant e na filial —
    // e so as que foram LIDAS prontas (V3), para o aviso saber quais fechou.
    expect(h.alvos).toEqual([
      {
        id: { in: ['ticket-1'] },
        orderId: 'order-1',
        tenantId: TENANT,
        branchId: BRANCH,
        status: KitchenTicketStatus.READY,
      },
    ]);
    // A HORA GRAVADA E A DA PORTA (V3), nao a do processamento da baixa.
    expect(h.horas).toEqual([HORA_DA_PORTA, HORA_DA_PORTA]);
    // O journal e o mesmo vocabulario da cozinha, e entra DENTRO da transacao.
    expect(h.eventos).toEqual([
      {
        eventType: 'order.item.delivered',
        payload: {
          orderId: 'order-1',
          orderItemIds: ['item-1', 'item-2'],
          status: OrderItemStatus.DELIVERED,
        },
        naTransacao: true,
      },
      {
        eventType: 'order.status.changed',
        payload: {
          orderId: 'order-1',
          fromStatus: OrderStatus.READY,
          status: OrderStatus.DELIVERED,
        },
        naTransacao: true,
      },
      // V3: o registro duravel do efeito, no agregado da ENTREGA.
      {
        eventType: 'delivery.physical_effects.applied',
        payload: expect.objectContaining({
          deliveryId: DELIVERY_ID,
          orderId: 'order-1',
          physicalDeliveredAt: HORA_DA_PORTA.toISOString(),
          source: 'OPERATOR_SETTLE',
          actorKind: 'USER',
          concludedTicketIds: ['ticket-1'],
          concludedItemIds: ['item-1', 'item-2'],
          consumedItemIds: ['item-1', 'item-2'],
          stockMovementIds: ['movimento-1'],
          pending: null,
        }) as unknown,
        naTransacao: true,
      },
    ]);
  });

  it('producao ainda viva no pedido: fecha o que estava pronto e NAO conclui o pedido', async () => {
    // O despacho exige o pedido pronto, entao isto nao deveria acontecer — e se
    // acontecer, a conclusao nao passa por cima de item em preparo. Mesma regra
    // da recontagem da cozinha: DELIVERED so com todo item ativo entregue.
    const h = build('PUBLIC_LINK', {
      status: OrderStatus.PARTIALLY_READY,
      itens: [OrderItemStatus.DELIVERED, OrderItemStatus.IN_PREPARATION],
      prontos: ['item-1'],
      comandasProntas: ['ticket-1'],
      semBaixa: ['item-1'],
    });

    await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

    expect(h.escritas).toEqual([
      'comandas:READY->DELIVERED@agora',
      'itens:item-1->DELIVERED@agora',
    ]);
    expect(h.tx.order.updateMany).not.toHaveBeenCalled();
    expect(h.eventos.map((evento) => evento.eventType)).toEqual([
      'order.item.delivered',
      // V3: o que foi concluido e baixado fica registrado no agregado da
      // entrega, mesmo sem o pedido virar ENTREGUE.
      'delivery.physical_effects.applied',
    ]);
  });

  it('pedido que o passe antigo ja entregou: nada muda e nada e emitido', async () => {
    const h = build('PUBLIC_LINK', {
      status: OrderStatus.DELIVERED,
      itens: [OrderItemStatus.DELIVERED, OrderItemStatus.DELIVERED],
      prontos: [],
      comandasProntas: [],
      semBaixa: [],
    });

    await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

    // A comanda continua sendo PERGUNTADA (condicionada a READY, nao casa
    // nada) — desde a V3 ela e lida antes, entao nem a escrita cega acontece;
    // item e pedido nao sao tocados, nada e baixado e o journal fica quieto.
    // E o mesmo caso da baixa depois do "Entreguei": no-op no nucleo.
    expect(h.tx.kitchenTicket.findMany).toHaveBeenCalledWith({
      where: {
        orderId: 'order-1',
        tenantId: TENANT,
        branchId: BRANCH,
        status: KitchenTicketStatus.READY,
      },
      select: { id: true, kitchenStation: { select: { type: true } } },
    });
    expect(h.escritas).toEqual([]);
    expect(h.tx.orderItem.updateMany).not.toHaveBeenCalled();
    expect(h.tx.order.updateMany).not.toHaveBeenCalled();
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    expect(h.eventos).toEqual([]);
    // O dinheiro continua sendo da baixa: a conta fecha do mesmo jeito.
    expect(h.bills.closeBillWithin).toHaveBeenCalledTimes(1);
  });

  it('recusa DETERMINISTICA do estoque (piso) nao reverte a baixa: conclui, nao baixa, grava a pendencia e alerta (R3)', async () => {
    const falta = {
      ingredientId: 'carne',
      ingredientName: 'Carne',
      required: '0.36',
      available: '0.1',
    };
    const h = build('PUBLIC_LINK', PEDIDO_PRONTO, { shortages: [falta] });

    await expect(
      h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor),
    ).resolves.toMatchObject({ ok: true, deliveryId: DELIVERY_ID });

    // A comida chegou: comanda, itens e pedido concluidos.
    expect(h.escritas).toEqual([
      'comandas:READY->DELIVERED@agora',
      'itens:item-1,item-2->DELIVERED@agora',
      'pedido:READY->DELIVERED',
    ]);
    // Nenhuma escrita de estoque: o plano recusou ANTES.
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    expect(h.stock.auditConsumption).not.toHaveBeenCalled();
    // A pendencia, duravel e no mesmo commit.
    expect(h.eventos.at(-1)).toEqual({
      eventType: 'delivery.physical_effects.pending',
      payload: expect.objectContaining({
        deliveryId: DELIVERY_ID,
        consumedItemIds: [],
        pending: { reason: 'STOCK_FLOOR', shortages: [falta] },
      }) as unknown,
      naTransacao: true,
    });
    expect(h.alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    expect(h.alerts.createOrUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'DELIVERY_PHYSICAL_EFFECT_PENDING',
        severity: 'CRITICAL',
        entity: 'DeliveryOrder',
        entityId: DELIVERY_ID,
      }),
      h.tx,
      false,
    );
    // O dinheiro e do fechamento canonico, que continua acontecendo.
    expect(h.bills.closeBillWithin).toHaveBeenCalledTimes(1);
  });

  it.each(['INTERNAL', 'IFOOD'] as const)(
    'pedido %s: a baixa na porta nao conclui nada',
    async (origin) => {
      const h = build(origin);

      await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

      expect(h.escritas).toEqual([]);
      expect(h.eventos).toEqual([]);
      expect(h.tx.kitchenTicket.updateMany).not.toHaveBeenCalled();
      expect(h.tx.order.findFirst).not.toHaveBeenCalled();
    },
  );
});
