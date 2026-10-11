import { ConflictException } from '@nestjs/common';
import {
  BillStatus,
  OrderItemStatus,
  OrderStatus,
  ProductType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { OrdersService } from './orders.service';

/**
 * A ORDEM DAS TRAVAS NO FLUXO DA MESA — executada (auditoria de testes, item
 * 12, fase 2, continuacao).
 *
 * `waiter-backend-concurrency-contract.test.mjs` (web) recortava o texto de
 * `orders.service.ts` e comparava `indexOf` de `lockBillForUpdate(`,
 * `lockRestaurantTableForUpdate(`, `FROM "Order"` e da primeira escrita. Aqui o
 * servico real roda contra uma transacao que ANOTA cada passo: as travas sao
 * reconhecidas pela tabela do `SELECT ... FOR UPDATE`, as leituras e escritas
 * pelo delegate. A ordem global e Conta -> Mesa -> Pedido -> releitura sob a
 * trava -> efeito; e a releitura recusa (409) o pedido que deixou de ser
 * rascunho, a sessao que fechou, a mesa que trocou de sessao e a sessao que
 * foi transferida para outra mesa — antes de qualquer escrita.
 *
 * Fechamento, cancelamento, junção e entrega ja eram executados em
 * `table-sessions.service.spec`, `bills.service.spec` e
 * `kitchen.service.spec`.
 */
const STOP = new Error('parada-do-teste');

const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };

type Step = string;

function recordingTx(responses: Record<string, (args: unknown) => unknown>) {
  const steps: Step[] = [];
  const calls: Record<string, unknown[]> = {};
  const tx = new Proxy(
    {},
    {
      get(_target, model: string) {
        if (model === '$queryRaw') {
          return (query: { strings?: readonly string[]; sql?: string }) => {
            const text = query.sql ?? (query.strings ?? []).join('?');
            const table = /FROM\s+"(\w+)"/.exec(text)?.[1] ?? 'desconhecida';
            steps.push(`lock:${table}`);
            return Promise.resolve([{ id: `locked-${table}` }]);
          };
        }
        return new Proxy(
          {},
          {
            get(_inner, operation: string) {
              return (args: unknown) => {
                const step = `${model}.${operation}`;
                steps.push(step);
                (calls[step] ??= []).push(args);
                const answer = responses[step];
                return Promise.resolve().then(() =>
                  answer ? answer(args) : undefined,
                );
              };
            },
          },
        );
      },
    },
  );
  return { tx, steps, calls };
}

function service(
  prisma: Record<string, unknown>,
  tx: unknown,
  settings: Record<string, unknown> = {},
) {
  return new OrdersService(
    {
      ...prisma,
      $transaction: (work: (client: unknown) => unknown) => work(tx),
    } as never,
    { create: jest.fn() } as never,
    { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({
        blockSaleWithoutStock: false,
        allowNewOrdersAfterBillRequested: false,
        ...settings,
      }),
    } as never,
    {} as never,
  );
}

const SESSION = {
  id: 'session-1',
  tableId: 'table-1',
  status: TableSessionStatus.OPEN,
  table: {
    id: 'table-1',
    status: TableStatus.OCCUPIED,
    currentSessionId: 'session-1',
  },
  bill: { id: 'bill-1', status: BillStatus.OPEN, closedAt: null },
};
const ITEM = {
  id: 'item-1',
  quantity: 1,
  status: OrderItemStatus.DRAFT,
  kitchenStationId: 'station-1',
  product: { type: ProductType.SIMPLE, name: 'Burger' },
  modifiers: [],
};
const ORDER = {
  id: 'order-1',
  status: OrderStatus.DRAFT,
  tableSessionId: 'session-1',
  session: SESSION,
  items: [ITEM],
};

const changed = {
  'o pedido deixou de ser rascunho': { ...ORDER, status: OrderStatus.SENT },
  'a sessao fechou': {
    ...ORDER,
    session: { ...SESSION, status: TableSessionStatus.CLOSED },
  },
  'a mesa abriu outra sessao': {
    ...ORDER,
    session: {
      ...SESSION,
      table: { ...SESSION.table, currentSessionId: 'session-2' },
    },
  },
  'a sessao foi transferida para outra mesa': {
    ...ORDER,
    session: {
      ...SESSION,
      tableId: 'table-9',
      table: { ...SESSION.table, id: 'table-9' },
    },
  },
};

describe('OrdersService.send: Conta -> Mesa -> Pedido antes do primeiro ticket', () => {
  function sending(currentOrder: unknown) {
    const { tx, steps } = recordingTx({
      'order.findFirst': () => currentOrder,
      'kitchenTicket.create': () => {
        throw STOP;
      },
    });
    const orders = service(
      { order: { findFirst: jest.fn().mockResolvedValue(ORDER) } },
      tx,
    );
    return { steps, run: () => orders.send(user as never, 'order-1', {}) };
  }

  it('trava a conta, a mesa e o pedido, rele sob a trava e so entao cria o ticket', async () => {
    const { steps, run } = sending(ORDER);
    await expect(run()).rejects.toBe(STOP);
    expect(steps).toEqual([
      'lock:Bill',
      'lock:RestaurantTable',
      'lock:Order',
      'order.findFirst',
      'kitchenTicket.create',
    ]);
  });

  it.each(Object.entries(changed))(
    'recusa com 409 e sem ticket quando %s',
    async (_name, currentOrder) => {
      const { steps, run } = sending(currentOrder);
      await expect(run()).rejects.toBeInstanceOf(ConflictException);
      expect(steps).not.toContain('kitchenTicket.create');
      expect(steps).not.toContain('orderItem.update');
    },
  );
});

describe('OrdersService.create: o rascunho nasce sob as travas da conta e da mesa', () => {
  function creating(currentSession: unknown, concurrentDraft: unknown = null) {
    const { tx, steps } = recordingTx({
      'tableSession.findFirst': () => currentSession,
      'order.findFirst': () => concurrentDraft,
      'order.create': () => {
        throw STOP;
      },
    });
    const orders = service(
      {
        tableSession: { findFirst: jest.fn().mockResolvedValue(SESSION) },
        order: { findFirst: jest.fn().mockResolvedValue(null) },
      },
      tx,
    );
    const findOne = jest
      .spyOn(orders, 'findOne')
      .mockResolvedValue({ id: 'draft-concorrente' } as never);
    return {
      steps,
      findOne,
      run: () => orders.create(user as never, { tableSessionId: 'session-1' }),
    };
  }

  it('trava conta e mesa, rele a sessao e confere o rascunho concorrente antes de criar', async () => {
    const { steps, run } = creating(SESSION);
    await expect(run()).rejects.toBe(STOP);
    expect(steps).toEqual([
      'lock:Bill',
      'lock:RestaurantTable',
      'tableSession.findFirst',
      'order.findFirst',
      'order.create',
    ]);
  });

  it.each([
    ['a sessao fechou', { ...SESSION, status: TableSessionStatus.CLOSED }],
    [
      'a mesa abriu outra sessao',
      {
        ...SESSION,
        table: { ...SESSION.table, currentSessionId: 'session-2' },
      },
    ],
  ])('recusa com 409 e sem pedido quando %s', async (_name, current) => {
    const { steps, run } = creating(current);
    await expect(run()).rejects.toBeInstanceOf(ConflictException);
    expect(steps).not.toContain('order.create');
  });

  it('um rascunho criado em paralelo e devolvido, nunca duplicado', async () => {
    const { steps, run, findOne } = creating(SESSION, {
      id: 'draft-concorrente',
    });
    await expect(run()).resolves.toEqual({ id: 'draft-concorrente' });
    expect(steps).not.toContain('order.create');
    expect(findOne).toHaveBeenCalledWith(user, 'draft-concorrente');
  });
});

describe('OrdersService: mutacoes do rascunho passam pela mesma trava', () => {
  const scope = {
    orderId: 'order-1',
    tableSessionId: 'session-1',
    tableId: 'table-1',
    billId: 'bill-1',
  };
  type Locker = {
    lockDraftTableOrderForMutation(
      tx: unknown,
      user: unknown,
      branchId: string,
      expected: typeof scope,
    ): Promise<unknown>;
  };

  it('trava conta, mesa e pedido nessa ordem e rele o pedido sob a trava', async () => {
    const { tx, steps } = recordingTx({ 'order.findFirst': () => ORDER });
    const orders = service({}, tx) as unknown as Locker;
    await orders.lockDraftTableOrderForMutation(tx, user, 'branch-1', scope);
    expect(steps).toEqual([
      'lock:Bill',
      'lock:RestaurantTable',
      'lock:Order',
      'order.findFirst',
    ]);
  });

  it.each([
    ...Object.entries(changed),
    [
      'a conta trocou',
      {
        ...ORDER,
        session: { ...SESSION, bill: { ...SESSION.bill, id: 'bill-2' } },
      },
    ],
  ])('a trava recusa com 409 quando %s', async (_name, currentOrder) => {
    const { tx } = recordingTx({ 'order.findFirst': () => currentOrder });
    const orders = service({}, tx) as unknown as Locker;
    await expect(
      orders.lockDraftTableOrderForMutation(tx, user, 'branch-1', scope),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  function mutating() {
    const { tx, steps, calls } = recordingTx({
      'orderItem.findFirst': () => ({ ...ITEM, product: { ...ITEM.product } }),
      'orderItem.create': () => {
        throw STOP;
      },
      'orderItem.update': () => {
        throw STOP;
      },
    });
    const orders = service(
      {
        order: { findFirst: jest.fn().mockResolvedValue(ORDER) },
        orderItem: { findFirst: jest.fn().mockResolvedValue(ITEM) },
        product: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'product-1',
            name: 'Burger',
            isAvailable: true,
            type: ProductType.SIMPLE,
            kitchenStationId: 'station-1',
            priceCents: 1_000,
            category: null,
            kitchenStation: null,
            recipe: null,
            modifierGroups: [],
          }),
        },
      },
      tx,
    );
    const lock = jest.spyOn(
      orders as unknown as Locker,
      'lockDraftTableOrderForMutation',
    );
    return { orders, lock, steps, calls };
  }

  it.each([
    [
      'addItem',
      (orders: OrdersService) =>
        orders.addItem(user as never, 'order-1', {
          productId: 'product-1',
          quantity: 1,
        }),
    ],
    [
      'updateItem',
      (orders: OrdersService) =>
        orders.updateItem(user as never, 'order-1', 'item-1', {
          quantity: 2,
        }),
    ],
    [
      'cancelItem',
      (orders: OrdersService) =>
        orders.cancelItem(user as never, 'order-1', 'item-1', {}),
    ],
  ])('%s nao escreve nada quando a trava recusa', async (_name, act) => {
    const { orders, lock, steps } = mutating();
    lock.mockRejectedValue(new ConflictException('O pedido mudou.'));
    await expect(act(orders)).rejects.toBeInstanceOf(ConflictException);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(steps.filter((step) => /\.(create|update)$/.test(step))).toEqual([]);
  });

  it.each([
    [
      'updateItem',
      (orders: OrdersService) =>
        orders.updateItem(user as never, 'order-1', 'item-1', {
          quantity: 2,
        }),
    ],
    [
      'cancelItem',
      (orders: OrdersService) =>
        orders.cancelItem(user as never, 'order-1', 'item-1', {}),
    ],
  ])(
    '%s rele o item AINDA em rascunho, sob a trava, antes de escrever',
    async (_name, act) => {
      const { orders, lock, steps, calls } = mutating();
      lock.mockImplementation(() => {
        steps.push('trava');
        return Promise.resolve({
          order: ORDER,
          session: SESSION,
          bill: SESSION.bill,
          tableSessionId: 'session-1',
        });
      });
      await expect(act(orders)).rejects.toBe(STOP);
      expect(steps.slice(0, 3)).toEqual([
        'trava',
        'orderItem.findFirst',
        'orderItem.update',
      ]);
      const reread = calls['orderItem.findFirst']?.[0] as {
        where: { status?: unknown };
      };
      expect(reread.where.status).toBe(OrderItemStatus.DRAFT);
    },
  );
});
