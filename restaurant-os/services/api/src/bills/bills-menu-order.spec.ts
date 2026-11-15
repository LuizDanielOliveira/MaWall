import { BillStatus } from '@prisma/client';
import { BillsService } from './bills.service';
import { BillSortMode } from './dto/bill-query.dto';
import {
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
} from '../orders/order-item-modifiers-menu-order';
import { ORDER_PRODUCT_OMIT } from '../orders/order-read-omit';

/**
 * AS OPCOES DA CONTA NA ORDEM DO CARDAPIO (14/11/2026).
 *
 * A conta mostra as opcoes de cada item (`BillItemsList` -> `ModifierSummary`,
 * no painel e no garcom). As opcoes nascem juntas, com o MESMO `createdAt`, e
 * o banco aqui as devolve na ordem do uuid — a 2a pizza antes da 1a. As
 * leituras da conta pedem as posicoes, ordenam e tiram o que leram so para
 * isso; a conta das acoes nao mostra opcao e nao paga as consultas a mais.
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
    order: { id: 'pedido-1' },
  };
}

const ORDEM_DO_CARDAPIO = ['Cala Catu', 'Sem borda', 'Muçarela', 'Marguerita'];

function contaDoBanco(id = 'conta-1') {
  return {
    id,
    status: BillStatus.OPEN,
    totalCents: 9800,
    paidCents: 0,
    createdAt: MESMA_HORA,
    splits: [],
    items: [
      { id: 'linha-pizza', orderItem: itemDoBanco() },
      { id: 'linha-manual', orderItem: null, nameSnapshot: 'Rodada unica' },
    ],
  };
}

type ItemLido = {
  product: Record<string, unknown>;
  modifiers: Array<{ nameSnapshot: string }>;
};

/** Um no do argumento de uma chamada, navegavel sem `any`. */
type No = { [chave: string]: No };

function argsOf(mock: jest.Mock, call = 0): No {
  return (mock.mock.calls as unknown as Array<[No]>)[call][0];
}

function esperaContaEmOrdem(bill: { items: unknown[] }) {
  const [linha, manual] = bill.items as Array<{
    orderItem: ItemLido | null;
  }>;
  const item = linha.orderItem!;
  expect(item.modifiers.map((m) => m.nameSnapshot)).toEqual(ORDEM_DO_CARDAPIO);
  expect(item.product).not.toHaveProperty('modifierGroups');
  for (const modifier of item.modifiers) {
    expect(modifier).not.toHaveProperty('modifier');
  }
  // A linha manual (sem item de pedido) passa como veio.
  expect(manual).toEqual({
    id: 'linha-manual',
    orderItem: null,
    nameSnapshot: 'Rodada unica',
  });
}

function esperaIncludeDeLeitura(include: No) {
  const orderItem = include.items.include.orderItem;
  expect(orderItem.include.product).toEqual({
    omit: ORDER_PRODUCT_OMIT,
    include: MENU_ORDER_PRODUCT_INCLUDE,
  });
  expect(orderItem.include.modifiers).toEqual(MENU_ORDER_MODIFIERS);
  // O resto do item da linha continua o de sempre.
  expect(orderItem.include.order).toEqual({ select: { id: true } });
}

function servico(prisma: Record<string, unknown>) {
  return new BillsService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('BillsService: opcoes da conta na ordem do cardapio', () => {
  it('findOne: em ordem, sem apoio, e pede as posicoes', async () => {
    const findFirst = jest.fn().mockResolvedValue(contaDoBanco());
    const service = servico({ bill: { findFirst } });

    const bill = await service.findOne(user as never, 'conta-1');

    esperaContaEmOrdem(bill);
    esperaIncludeDeLeitura(argsOf(findFirst).include);
  });

  it('findBySession (a conta do garcom e da mesa): em ordem', async () => {
    const findFirst = jest.fn().mockResolvedValue(contaDoBanco());
    const service = servico({ bill: { findFirst } });

    const bill = await service.findBySession(user as never, 'session-1');

    esperaContaEmOrdem(bill);
    esperaIncludeDeLeitura(argsOf(findFirst).include);
  });

  it('findAll (pagina comum): em ordem', async () => {
    const findMany = jest.fn().mockResolvedValue([contaDoBanco()]);
    const service = servico({
      bill: { findMany, count: jest.fn().mockResolvedValue(1) },
      $transaction: jest
        .fn()
        .mockImplementation((ops: Array<Promise<unknown>>) => Promise.all(ops)),
    });

    const result = await service.findAll(
      user as never,
      {
        sort: BillSortMode.RECENT,
      } as never,
    );

    esperaContaEmOrdem(result.data[0]);
    esperaIncludeDeLeitura(argsOf(findMany).include);
  });

  it('findAll ordenado pelo que falta receber: em ordem', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'conta-1',
          totalCents: 9800,
          paidCents: 0,
          createdAt: MESMA_HORA,
        },
      ])
      .mockResolvedValueOnce([contaDoBanco()]);
    const service = servico({
      bill: { findMany, count: jest.fn().mockResolvedValue(1) },
      $transaction: jest
        .fn()
        .mockImplementation((ops: Array<Promise<unknown>>) => Promise.all(ops)),
    });

    const result = await service.findAll(
      user as never,
      {
        sort: BillSortMode.REMAINING,
      } as never,
    );

    esperaContaEmOrdem(result.data[0]);
    esperaIncludeDeLeitura(argsOf(findMany, 1).include);
  });

  it('a conta das acoes (getBillForAction) segue sem as posicoes', () => {
    const service = servico({});
    const acoes = service['billInclude']().items.include.orderItem.include;

    expect(acoes.modifiers).toBe(true);
    expect(acoes.product).toEqual({ omit: ORDER_PRODUCT_OMIT });
  });
});
