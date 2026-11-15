import {
  BillStatus,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  ProductType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { OrdersService } from './orders.service';
import {
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
} from './order-item-modifiers-menu-order';
import { ORDER_LIST_PRODUCT_OMIT, ORDER_PRODUCT_OMIT } from './order-read-omit';

/**
 * AS OPCOES NA ORDEM DO CARDAPIO NAS LEITURAS DE PEDIDO (14/11/2026).
 *
 * A comanda impressa, o recibo e a tela da cozinha ja ordenavam; a lista (e a
 * Tela de Tudo, que a le), o detalhe e os pedidos da sessao devolviam as
 * opcoes na ordem do banco. As opcoes do item nascem juntas, com o MESMO
 * `createdAt`, e o banco aqui as devolve na ordem do uuid — a 2a pizza antes
 * da 1a e a borda no meio dos sabores, como na Dom Vitorio.
 *
 * Cada leitura tem de PEDIR os campos que a ordem precisa (senao o banco de
 * verdade nao os traz), ordenar, e tirar da resposta o que leu so para isso.
 */
const user = { sub: 'u', tenantId: 'tenant-1', branchId: 'branch-1' };
const MESMA_HORA = new Date('2026-11-14T23:34:00.000Z');

/** Os passos do produto, embaralhados: a posicao vem do `sortOrder`. */
const passos = [
  { modifierGroupId: 'segunda-sabores', sortOrder: 2 },
  { modifierGroupId: 'primeira-sabores', sortOrder: 0 },
  { modifierGroupId: 'primeira-borda', sortOrder: 1 },
];

const grupoDe: Record<string, string> = {
  'primeira-sabores': '1a pizza classica - sabores',
  'primeira-borda': '1a pizza classica - borda',
  'segunda-sabores': '2a pizza classica - sabores',
};

/**
 * Uma opcao como o banco a devolve. `completo`: o `modifier` inteiro (o
 * detalhe e os pedidos da sessao ja o incluiam); senao, so a posicao.
 */
function opcao(
  id: string,
  nome: string,
  grupo: string,
  posicao: number,
  completo = false,
) {
  return {
    id,
    tenantId: user.tenantId,
    branchId: user.branchId,
    orderItemId: 'item-pizza',
    modifierId: `mod-${id}`,
    groupNameSnapshot: grupoDe[grupo],
    nameSnapshot: nome,
    priceCents: 0,
    quantity: 1,
    createdAt: MESMA_HORA,
    modifier: completo
      ? {
          id: `mod-${id}`,
          name: nome,
          modifierGroupId: grupo,
          sortOrder: posicao,
          isActive: true,
        }
      : { modifierGroupId: grupo, sortOrder: posicao },
  };
}

/**
 * Na ordem do uuid, contraria a do cardapio: entre os passos e DENTRO do passo
 * da 2a pizza, onde a Marguerita (posicao 6) vem antes da Mucarela (posicao
 * 4). Quem decide a ordem dentro do passo e o `sortOrder`: nem o uuid nem o
 * nome (pelo alfabeto a Marguerita tambem viria antes).
 */
function opcoesDoBanco(completo = false) {
  return [
    opcao('0a', 'Marguerita', 'segunda-sabores', 6, completo),
    opcao('1b', 'Sem borda', 'primeira-borda', 2, completo),
    opcao('2c', 'Cala Catu', 'primeira-sabores', 2, completo),
    opcao('3d', 'Muçarela', 'segunda-sabores', 4, completo),
  ];
}

const ORDEM_DO_CARDAPIO = ['Cala Catu', 'Sem borda', 'Muçarela', 'Marguerita'];

function itemDoBanco(completo = false) {
  return {
    id: 'item-pizza',
    orderId: 'pedido-1',
    productId: 'pizza-2',
    quantity: 1,
    unitPriceCents: 9800,
    status: 'IN_PREPARATION',
    notes: null,
    product: {
      id: 'pizza-2',
      name: '2 Pizzas Classicas',
      type: ProductType.SIMPLE,
      modifierGroups: passos,
    },
    modifiers: opcoesDoBanco(completo),
  };
}

function pedidoDoBanco(extra: Record<string, unknown> = {}) {
  return {
    id: 'pedido-1',
    status: OrderStatus.IN_PREPARATION,
    origin: OrderOrigin.INTERNAL,
    channel: OrderChannel.DINE_IN,
    channelLink: null,
    bill: null,
    session: null,
    items: [itemDoBanco()],
    ...extra,
  };
}

type OpcaoLida = { nameSnapshot: string; modifier?: unknown };
type ItemLido = {
  product: Record<string, unknown>;
  modifiers: OpcaoLida[];
};

const nomes = (item: ItemLido) => item.modifiers.map((m) => m.nameSnapshot);

/** Em ordem e sem nenhum campo de apoio. */
function esperaEmOrdemSemApoio(item: ItemLido) {
  expect(nomes(item)).toEqual(ORDEM_DO_CARDAPIO);
  expect(item.product).not.toHaveProperty('modifierGroups');
  for (const modifier of item.modifiers) {
    expect(modifier).not.toHaveProperty('modifier');
  }
}

/** Um no do argumento de uma chamada, navegavel sem `any`. */
type No = { [chave: string]: No };

/** O 1o argumento da chamada `call` de um jest.fn (`mock.calls` e any). */
function argsOf(mock: jest.Mock, call = 0): No {
  return (mock.mock.calls as unknown as Array<[No]>)[call][0];
}

function servicoDeLeitura(prisma: Record<string, unknown>) {
  return new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('OrdersService: opcoes na ordem do cardapio nas leituras', () => {
  it('lista (findAll, que a Tela de Tudo le): em ordem, sem apoio, e pede as posicoes', async () => {
    const findMany = jest.fn().mockResolvedValue([pedidoDoBanco()]);
    const service = servicoDeLeitura({
      order: { findMany, count: jest.fn().mockResolvedValue(1) },
      $transaction: jest
        .fn()
        .mockImplementation((ops: Array<Promise<unknown>>) => Promise.all(ops)),
    });

    const result = await service.findAll(user as never, {} as never);

    esperaEmOrdemSemApoio(result.data[0].items[0]);
    const include = argsOf(findMany).include;
    expect(include.items.include.product).toEqual({
      omit: ORDER_LIST_PRODUCT_OMIT,
      include: MENU_ORDER_PRODUCT_INCLUDE,
    });
    expect(include.items.include.modifiers).toEqual(MENU_ORDER_MODIFIERS);
  });

  it('lista por cursor (findCursorPage): a mesma ordem', async () => {
    const findMany = jest.fn().mockResolvedValue([pedidoDoBanco()]);
    const service = servicoDeLeitura({ order: { findMany } });
    const asOf = new Date('2026-11-14T23:40:00.000Z');

    const rows = await service.findCursorPage(
      user as never,
      { pagination: 'cursor', limit: 25 } as never,
      {
        limit: 25,
        asOf,
        after: null,
        scope: 'a'.repeat(64),
        expiresAt: asOf.getTime() + 60_000,
      },
    );

    esperaEmOrdemSemApoio(rows[0].items[0]);
    expect(argsOf(findMany).include.items.include.modifiers).toEqual(
      MENU_ORDER_MODIFIERS,
    );
  });

  it('detalhe (findOne): itens em ordem mantendo o modifier; comandas em ordem sem apoio', async () => {
    const findFirst = jest.fn().mockResolvedValue(
      pedidoDoBanco({
        items: [itemDoBanco(true)],
        kitchenTickets: [
          {
            id: 'ticket-1',
            kitchenStation: { id: 'cozinha', name: 'Cozinha', type: 'KITCHEN' },
            items: [
              {
                id: 'ticket-item-1',
                kitchenTicketId: 'ticket-1',
                orderItemId: 'item-pizza',
                orderItem: itemDoBanco(),
              },
            ],
          },
        ],
      }),
    );
    const service = servicoDeLeitura({ order: { findFirst } });

    const detail = await service.findOne(user as never, 'pedido-1');

    const item = detail.items[0] as unknown as ItemLido;
    expect(nomes(item)).toEqual(ORDEM_DO_CARDAPIO);
    expect(item.product).not.toHaveProperty('modifierGroups');
    // O `modifier` inteiro ja era contrato do detalhe: fica.
    expect(item.modifiers[0].modifier).toEqual({
      id: 'mod-2c',
      name: 'Cala Catu',
      modifierGroupId: 'primeira-sabores',
      sortOrder: 2,
      isActive: true,
    });
    esperaEmOrdemSemApoio(detail.kitchenTickets[0].items[0].orderItem);

    const include = argsOf(findFirst).include;
    expect(include.items.include.product).toEqual({
      omit: ORDER_PRODUCT_OMIT,
      include: MENU_ORDER_PRODUCT_INCLUDE,
    });
    const doTicket = include.kitchenTickets.include.items.include.orderItem;
    expect(doTicket.include.product).toEqual({
      omit: ORDER_PRODUCT_OMIT,
      include: MENU_ORDER_PRODUCT_INCLUDE,
    });
    expect(doTicket.include.modifiers).toEqual(MENU_ORDER_MODIFIERS);
  });

  it('pedidos da sessao (findBySession): em ordem, mantendo o modifier', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([pedidoDoBanco({ items: [itemDoBanco(true)] })]);
    const service = servicoDeLeitura({
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({ id: 'session-1' }),
      },
      order: { findMany },
    });

    const orders = await service.findBySession(user as never, 'session-1');

    const item = orders[0].items[0] as unknown as ItemLido;
    expect(nomes(item)).toEqual(ORDEM_DO_CARDAPIO);
    expect(item.product).not.toHaveProperty('modifierGroups');
    expect(item.modifiers[0].modifier).toMatchObject({
      modifierGroupId: 'primeira-sabores',
    });
    expect(argsOf(findMany).include.items.include.product).toEqual({
      omit: ORDER_PRODUCT_OMIT,
      include: MENU_ORDER_PRODUCT_INCLUDE,
    });
  });
});

/**
 * O ROTULO DA LINHA DA CONTA ("2 Pizzas Classicas (Cala Catu, ...)") e
 * congelado no envio da mesa. E ele que a divisao da conta, o pagamento, o
 * checkout do garcom e a nota fiscal mostram — e a Comanda viva manda as
 * escolhas ordenadas por id, entao a ordem da requisicao nao serve.
 */
describe('OrdersService: o rotulo da linha da conta da mesa sai na ordem do cardapio', () => {
  const ROTULO =
    '2 Pizzas Classicas (Cala Catu, Sem borda, Muçarela, Marguerita)';
  const session = {
    id: 'session-1',
    status: TableSessionStatus.OPEN,
    tableId: 'table-1',
    table: { status: TableStatus.OCCUPIED, currentSessionId: 'session-1' },
    bill: { id: 'bill-1', status: BillStatus.OPEN, closedAt: null },
  };
  const realtime = () => ({
    emitToBranch: jest.fn(),
    emitToKitchen: jest.fn(),
    emitToBar: jest.fn(),
    emitToSession: jest.fn(),
  });
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      blockSaleWithoutStock: false,
      allowNewOrdersAfterBillRequested: true,
    }),
  };
  const contaDaMesa = {
    id: 'bill-1',
    status: BillStatus.OPEN,
    closedAt: null,
    serviceFeeCents: 0,
    discountCents: 0,
    paidCents: 0,
    items: [{ totalCents: 9800 }],
  };

  it('send: o envio le as posicoes e grava o rotulo em ordem', async () => {
    const order = {
      id: 'pedido-mesa',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableSessionId: 'session-1',
      status: OrderStatus.DRAFT,
      session,
      items: [
        {
          ...itemDoBanco(),
          status: 'DRAFT',
          kitchenStationId: 'cozinha',
          kitchenStation: { isActive: true },
        },
      ],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      order: {
        findFirst: jest.fn().mockResolvedValue(order),
        update: jest.fn().mockResolvedValue({
          id: order.id,
          status: OrderStatus.IN_PREPARATION,
        }),
      },
      kitchenTicket: { create: jest.fn().mockResolvedValue({ id: 't-1' }) },
      orderItem: { update: jest.fn().mockResolvedValue({}) },
      kitchenTicketItem: { create: jest.fn().mockResolvedValue({}) },
      billItem: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'linha-1' }),
      },
      bill: {
        findUnique: jest.fn().mockResolvedValue(contaDaMesa),
        update: jest.fn().mockResolvedValue({}),
      },
      restaurantTable: { update: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      order: { findFirst: jest.fn().mockResolvedValue(order) },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      realtime() as never,
      settings as never,
      { consumeOrderItemsAtTiming: jest.fn() } as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: order.id,
      tableSessionId: 'session-1',
      session: {},
      kitchenTickets: [],
    } as never);

    await service.send(user as never, order.id, {});

    expect(argsOf(tx.billItem.create).data.nameSnapshot).toBe(ROTULO);
    const include = argsOf(tx.order.findFirst).include;
    expect(include.items.include.product).toEqual({
      include: MENU_ORDER_PRODUCT_INCLUDE,
    });
    expect(include.items.include.modifiers).toEqual(MENU_ORDER_MODIFIERS);
  });

  it('createSentForSession: as escolhas resolvidas entram na ordem do cardapio', async () => {
    const grupo = (
      id: string,
      sortOrder: number,
      opcoes: Array<[string, string, number]>,
    ) => ({
      modifierGroupId: id,
      sortOrder,
      modifierGroup: {
        id,
        name: grupoDe[id],
        minSelected: 0,
        maxSelected: 2,
        isRequired: false,
        isActive: true,
        builderRole: 'STANDARD',
        pricingMode: 'ADDITIVE',
        modifiers: opcoes.map(([optionId, name, optionOrder]) => ({
          id: optionId,
          name,
          priceCents: 0,
          priceMultiplierBps: 10000,
          isActive: true,
          sortOrder: optionOrder,
        })),
      },
    });
    const pizza = {
      id: 'pizza-2',
      name: '2 Pizzas Classicas',
      priceCents: 9800,
      isAvailable: true,
      isActive: true,
      type: ProductType.SIMPLE,
      builderKind: null,
      category: { isActive: true },
      kitchenStationId: 'cozinha',
      kitchenStation: { id: 'cozinha', isActive: true },
      recipe: null,
      // Embaralhados: a posicao vem do `sortOrder`. A Marguerita vem antes
      // da Mucarela no id, na lista do grupo e no alfabeto: dentro do passo,
      // quem decide e a posicao.
      modifierGroups: [
        grupo('segunda-sabores', 2, [
          ['mod-0a', 'Marguerita', 6],
          ['mod-3d', 'Muçarela', 4],
        ]),
        grupo('primeira-sabores', 0, [['mod-2c', 'Cala Catu', 2]]),
        grupo('primeira-borda', 1, [['mod-1b', 'Sem borda', 2]]),
      ],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: { findFirst: jest.fn().mockResolvedValue(session) },
      order: {
        create: jest.fn().mockResolvedValue({ id: 'order-abcdef' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderItem: {
        create: jest.fn().mockResolvedValue({ id: 'item-pizza' }),
      },
      orderItemModifier: { createMany: jest.fn() },
      billItem: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
      kitchenTicket: { create: jest.fn().mockResolvedValue({ id: 'ticket' }) },
      kitchenTicketItem: { createMany: jest.fn() },
      bill: {
        updateMany: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(contaDaMesa),
        update: jest.fn().mockResolvedValue({}),
      },
      restaurantTable: { updateMany: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: { findFirst: jest.fn().mockResolvedValue(session) },
      product: { findMany: jest.fn().mockResolvedValue([pizza]) },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      realtime() as never,
      settings as never,
      { consumeOrderItemsAtTiming: jest.fn() } as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'order-abcdef',
      kitchenTickets: [],
      session: null,
    } as never);

    await service.createSentForSession(
      user as never,
      {
        tableSessionId: 'session-1',
        items: [
          {
            productId: 'pizza-2',
            quantity: 1,
            // Como a Comanda viva manda: ordenado por id.
            modifiers: [
              { modifierId: 'mod-0a', quantity: 1 },
              { modifierId: 'mod-1b', quantity: 1 },
              { modifierId: 'mod-2c', quantity: 1 },
              { modifierId: 'mod-3d', quantity: 1 },
            ],
          },
        ],
      },
      jest.fn().mockResolvedValue('claimed'),
    );

    expect(argsOf(tx.billItem.create).data.nameSnapshot).toBe(ROTULO);
    const gravadas = argsOf(tx.orderItemModifier.createMany)
      .data as unknown as Array<{ nameSnapshot: string }>;
    expect(gravadas.map((m) => m.nameSnapshot)).toEqual(ORDEM_DO_CARDAPIO);
  });
});
