import { OrderItemStatus } from '@prisma/client';
import { DeliveryService } from './delivery.service';

/**
 * A BAIXA NA PORTA DISPARA O MOMENTO QUE O PASSE DISPARAVA (11/09/2026).
 *
 * Homologacao do iFood: o passe parou de concluir pedido de ENTREGA da loja
 * publica com corrida — ele vai ate PRONTO e quem conclui e a corrida. Ate aqui
 * o "Entregue ao salao" era o gatilho de ON_ITEM_DELIVERED desses itens, e esse
 * e o momento PADRAO da filial (`BranchSettings.stockConsumptionTiming`). Sem
 * outro gatilho, recusar o passe pararia de baixar insumo em silencio.
 *
 * A baixa na porta e o fim real da entrega, e ja roda numa transacao que fecha
 * a conta (ON_BILL_CLOSED). E ali que o momento de entrega passa a sair, NA
 * MESMA transacao: se a baixa de estoque recusar, a baixa da entrega reverte
 * inteira. So para pedido da loja publica: o pedido interno continua sendo
 * concluido pelo passe, e o do iFood tem a matriz de autoridade e o CON.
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

function build(origin: 'PUBLIC_LINK' | 'INTERNAL' | 'IFOOD') {
  // O dublê REGISTRA cada baixa pedida: o teste le a lista, nao `.mock.calls`.
  const momentos: string[] = [];
  const settled = {
    id: DELIVERY_ID,
    paymentStatus: 'PREPAID',
    amountReceivedCents: 0,
    changeCents: 0,
    courierId: 'courier-1',
    returnedAt: null,
  };
  // Conta ja paga: o caminho pre-pago nao abre caixa nem grava recebimento, e o
  // spec mede so o gatilho de estoque.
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
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'item-1' }, { id: 'item-2' }]),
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
  );
  return { service, tx, stock, momentos, mudancas, bills };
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
