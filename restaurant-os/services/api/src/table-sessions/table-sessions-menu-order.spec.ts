import { TableSessionStatus } from '@prisma/client';
import { TableSessionsService } from './table-sessions.service';
import {
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
} from '../orders/order-item-modifiers-menu-order';
import { ORDER_PRODUCT_OMIT } from '../orders/order-read-omit';

/**
 * AS OPCOES DA MESA NA ORDEM DO CARDAPIO (14/11/2026).
 *
 * A tela da mesa (painel e garcom: `GET /table-sessions/:id`) e a conta da
 * sessao (`GET /table-sessions/:id/bill`) mostram as opcoes de cada item. As
 * opcoes nascem juntas, com o MESMO `createdAt`, e o banco aqui as devolve na
 * ordem do uuid — a 2a pizza antes da 1a. As leituras pedem as posicoes,
 * ordenam e tiram o que leram so para isso.
 */
const user = { sub: 'u', tenantId: 'tenant-1', branchId: 'branch-1' };
const MESMA_HORA = new Date('2026-11-14T23:34:00.000Z');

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

function opcao(id: string, nome: string, grupo: string, posicao: number) {
  return {
    id,
    orderItemId: 'item-pizza',
    modifierId: `mod-${id}`,
    groupNameSnapshot: grupoDe[grupo],
    nameSnapshot: nome,
    priceCents: 0,
    quantity: 1,
    createdAt: MESMA_HORA,
    modifier: { modifierGroupId: grupo, sortOrder: posicao },
  };
}

/**
 * Na ordem do uuid, contraria a do cardapio: entre os passos e DENTRO do passo
 * da 2a pizza, onde a Marguerita (posicao 6) vem antes da Mucarela (posicao
 * 4). Quem decide a ordem dentro do passo e o `sortOrder`: nem o uuid nem o
 * nome (pelo alfabeto a Marguerita tambem viria antes).
 */
function itemDoBanco() {
  return {
    id: 'item-pizza',
    status: 'IN_PREPARATION',
    product: {
      id: 'pizza-2',
      name: '2 Pizzas Classicas',
      modifierGroups: passos,
    },
    modifiers: [
      opcao('0a', 'Marguerita', 'segunda-sabores', 6),
      opcao('1b', 'Sem borda', 'primeira-borda', 2),
      opcao('2c', 'Cala Catu', 'primeira-sabores', 2),
      opcao('3d', 'Muçarela', 'segunda-sabores', 4),
    ],
  };
}

const ORDEM_DO_CARDAPIO = ['Cala Catu', 'Sem borda', 'Muçarela', 'Marguerita'];

type ItemLido = {
  product: Record<string, unknown>;
  modifiers: Array<{ nameSnapshot: string }>;
};

function esperaEmOrdemSemApoio(item: ItemLido) {
  expect(item.modifiers.map((m) => m.nameSnapshot)).toEqual(ORDEM_DO_CARDAPIO);
  expect(item.product).not.toHaveProperty('modifierGroups');
  for (const modifier of item.modifiers) {
    expect(modifier).not.toHaveProperty('modifier');
  }
}

/** Um no do argumento de uma chamada, navegavel sem `any`. */
type No = { [chave: string]: No };

function argsOf(mock: jest.Mock, call = 0): No {
  return (mock.mock.calls as unknown as Array<[No]>)[call][0];
}

const LEITURA_DO_ITEM = {
  product: { omit: ORDER_PRODUCT_OMIT, include: MENU_ORDER_PRODUCT_INCLUDE },
  modifiers: MENU_ORDER_MODIFIERS,
};

function servico(prisma: Record<string, unknown>) {
  return new TableSessionsService(
    prisma as never,
    {} as never,
    {} as never,
    undefined,
    {} as never,
  );
}

describe('TableSessionsService: opcoes na ordem do cardapio', () => {
  it('findOne (a mesa): itens dos pedidos e das comandas em ordem, sem apoio', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      id: 'session-1',
      status: TableSessionStatus.OPEN,
      events: [],
      orders: [
        {
          id: 'pedido-1',
          items: [itemDoBanco()],
          kitchenTickets: [
            {
              id: 'ticket-1',
              items: [
                {
                  id: 'ticket-item-1',
                  orderItemId: 'item-pizza',
                  orderItem: itemDoBanco(),
                },
              ],
            },
          ],
        },
      ],
    });
    const service = servico({ tableSession: { findFirst } });

    const session = await service.findOne(user as never, 'session-1');

    const [pedido] = session.orders;
    expect(pedido.id).toBe('pedido-1');
    esperaEmOrdemSemApoio(pedido.items[0]);
    esperaEmOrdemSemApoio(pedido.kitchenTickets[0].items[0].orderItem);

    const orders = argsOf(findFirst).include.orders.include;
    expect(orders.items.include).toEqual(LEITURA_DO_ITEM);
    expect(
      orders.kitchenTickets.include.items.include.orderItem.include,
    ).toEqual(LEITURA_DO_ITEM);
  });

  it('findBill (a conta da sessao): em ordem, e a linha manual passa como veio', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      id: 'conta-1',
      items: [
        { id: 'linha-pizza', orderItem: itemDoBanco() },
        { id: 'linha-manual', orderItem: null },
      ],
      payments: [],
      splits: [],
    });
    const service = servico({ bill: { findFirst } });

    const bill = await service.findBill(user as never, 'session-1');

    esperaEmOrdemSemApoio(bill.items[0].orderItem as unknown as ItemLido);
    expect(bill.items[1]).toEqual({ id: 'linha-manual', orderItem: null });
    const orderItem = argsOf(findFirst).include.items.include.orderItem;
    expect(orderItem.include).toEqual({
      ...LEITURA_DO_ITEM,
      order: { select: { id: true } },
    });
  });
});
