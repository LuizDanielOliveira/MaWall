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
 * Na mesma transacao de proposito: se qualquer uma recusar, a baixa da entrega
 * reverte inteira. So para pedido da loja publica — o pedido interno continua
 * sendo concluido pelo passe, e o do iFood tem a matriz de autoridade e o CON.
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
};

const PEDIDO_PRONTO: PedidoNoBanco = {
  status: OrderStatus.READY,
  itens: [OrderItemStatus.DELIVERED, OrderItemStatus.DELIVERED],
  prontos: ['item-1', 'item-2'],
};

function build(
  origin: 'PUBLIC_LINK' | 'INTERNAL' | 'IFOOD',
  pedido: PedidoNoBanco = PEDIDO_PRONTO,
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
      // Duas leituras diferentes: a do ESTOQUE pergunta por item sem baixa
      // (`stockConsumedAt: null`); a da CONCLUSAO pergunta pelos PRONTOS.
      findMany: jest.fn((args: { where: { status?: unknown } }) =>
        Promise.resolve(
          args.where.status === OrderItemStatus.READY
            ? pedido.prontos.map((id) => ({ id }))
            : [{ id: 'item-1' }, { id: 'item-2' }],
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
          return Promise.resolve({ count: args.where.id.in.length });
        },
      ),
    },
    kitchenTicket: {
      updateMany: jest.fn(
        (args: {
          where: {
            orderId: string;
            tenantId: string;
            branchId: string;
            status: string;
          };
          data: { status: string; deliveredAt: unknown };
        }) => {
          escritas.push(
            `comandas:${args.where.status}->${args.data.status}${carimbo(
              args.data.deliveredAt,
            )}`,
          );
          alvos.push(args.where);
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
        order: { origin, bill: { id: 'bill-1' }, channelLink: null },
      }),
    },
    $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const mudancas = [{ ingredientId: 'carne', quantity: 0.18 }];
  const stock = {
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
  );
  return {
    service,
    tx,
    stock,
    momentos,
    escritas,
    alvos,
    eventos,
    mudancas,
    bills,
  };
}

/** O carimbo de hora da escrita, sem prender o teste ao relogio. */
function carimbo(deliveredAt: unknown) {
  return deliveredAt instanceof Date ? '@agora' : '@SEM-HORA';
}

describe('baixa na porta: o momento de entrega do pedido da loja com corrida', () => {
  it('pedido da loja publica: dispara ON_ITEM_DELIVERED dos itens ainda sem baixa, na mesma transacao', async () => {
    const h = build('PUBLIC_LINK');

    await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

    expect(h.tx.orderItem.findMany).toHaveBeenCalledWith({
      where: {
        orderId: 'order-1',
        tenantId: TENANT,
        branchId: BRANCH,
        stockConsumedAt: null,
        status: { notIn: [OrderItemStatus.DRAFT, OrderItemStatus.CANCELLED] },
      },
      select: { id: true },
    });
    expect(h.momentos).toEqual(['ON_ITEM_DELIVERED:item-1,item-2']);
    // Dentro da transacao da baixa: o cliente e o `tx`, nao o Prisma raiz.
    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
      h.tx,
      actor,
      ['item-1', 'item-2'],
      'ON_ITEM_DELIVERED',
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
    // A comanda fecha SO a do pedido desta corrida, no tenant e na filial.
    expect(h.alvos).toEqual([
      {
        orderId: 'order-1',
        tenantId: TENANT,
        branchId: BRANCH,
        status: KitchenTicketStatus.READY,
      },
    ]);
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
    });

    await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

    expect(h.escritas).toEqual([
      'comandas:READY->DELIVERED@agora',
      'itens:item-1->DELIVERED@agora',
    ]);
    expect(h.tx.order.updateMany).not.toHaveBeenCalled();
    expect(h.eventos.map((evento) => evento.eventType)).toEqual([
      'order.item.delivered',
    ]);
  });

  it('pedido que o passe antigo ja entregou: nada muda e nada e emitido', async () => {
    const h = build('PUBLIC_LINK', {
      status: OrderStatus.DELIVERED,
      itens: [OrderItemStatus.DELIVERED, OrderItemStatus.DELIVERED],
      prontos: [],
    });

    await h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor);

    // A comanda continua sendo perguntada (condicionada a READY, nao casa
    // nada); item e pedido nao sao tocados, e o journal fica quieto.
    expect(h.escritas).toEqual(['comandas:READY->DELIVERED@agora']);
    expect(h.tx.orderItem.updateMany).not.toHaveBeenCalled();
    expect(h.tx.order.updateMany).not.toHaveBeenCalled();
    expect(h.eventos).toEqual([]);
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
