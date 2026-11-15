import {
  chosenModifiersInMenuOrder,
  entriesInMenuOrder,
  entryInMenuOrder,
  itemInMenuOrder,
  itemInMenuOrderKeepingModifier,
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
  orderItemsInMenuOrder,
  resolvedModifiersInMenuOrder,
} from './order-item-modifiers-menu-order';

/**
 * As opcoes nas telas de operacao na ordem do cardapio, e sem os campos que
 * so serviram para ordenar. O caso e o da Dom Vitorio (14/11/2026): as opcoes
 * nascem juntas, com o MESMO `createdAt`, e o banco as devolvia na ordem do
 * uuid — a 2a pizza antes da 1a, a borda no meio dos sabores.
 */
const MESMA_HORA = new Date('2026-11-14T23:34:00.000Z');

const VINCULO = new Date('2026-10-01T12:00:00.000Z');

/**
 * Os passos do produto como `MENU_ORDER_PRODUCT_INCLUDE` os traz, embaralhados:
 * a posicao vem do `sortOrder`.
 */
const passos = [
  {
    id: 'vinculo-3',
    modifierGroupId: 'segunda-sabores',
    sortOrder: 2,
    createdAt: VINCULO,
  },
  {
    id: 'vinculo-1',
    modifierGroupId: 'primeira-sabores',
    sortOrder: 0,
    createdAt: VINCULO,
  },
  {
    id: 'vinculo-2',
    modifierGroupId: 'primeira-borda',
    sortOrder: 1,
    createdAt: VINCULO,
  },
];

const grupoDe: Record<string, string> = {
  'primeira-sabores': '1a pizza classica - sabores',
  'primeira-borda': '1a pizza classica - borda',
  'segunda-sabores': '2a pizza classica - sabores',
};

function opcao(id: string, nome: string, grupo: string, posicao: number) {
  return {
    id,
    orderItemId: 'item-1',
    modifierId: `mod-${id}`,
    groupNameSnapshot: grupoDe[grupo],
    nameSnapshot: nome,
    priceCents: 0,
    quantity: 1,
    createdAt: MESMA_HORA,
    modifier: { modifierGroupId: grupo, sortOrder: posicao },
  };
}

/** Na ordem do uuid, contraria a do cardapio. */
function itemDoBanco() {
  return {
    id: 'item-1',
    productId: 'pizza-2',
    product: {
      id: 'pizza-2',
      name: '2 Pizzas Classicas',
      modifierGroups: passos,
    },
    modifiers: [
      opcao('0a', 'Marguerita', 'segunda-sabores', 4),
      opcao('1b', 'Sem borda', 'primeira-borda', 2),
      opcao('2c', 'Cala Catu', 'primeira-sabores', 2),
      opcao('3d', 'Muçarela', 'segunda-sabores', 6),
    ],
  };
}

const ORDEM_DO_CARDAPIO = ['Cala Catu', 'Sem borda', 'Marguerita', 'Muçarela'];

const nomes = (modifiers: Array<{ nameSnapshot: string }>) =>
  modifiers.map((modifier) => modifier.nameSnapshot);

describe('itemInMenuOrder', () => {
  it('poe as opcoes na ordem do cardapio e tira os campos de apoio', () => {
    const item = itemInMenuOrder(itemDoBanco());

    expect(nomes(item.modifiers)).toEqual(ORDEM_DO_CARDAPIO);
    expect(item.product).not.toHaveProperty('modifierGroups');
    expect(item.product).toEqual({ id: 'pizza-2', name: '2 Pizzas Classicas' });
    for (const modifier of item.modifiers) {
      expect(modifier).not.toHaveProperty('modifier');
    }
    // O resto da opcao segue igual ao que o banco devolveu.
    expect(item.modifiers[0]).toEqual({
      id: '2c',
      orderItemId: 'item-1',
      modifierId: 'mod-2c',
      groupNameSnapshot: '1a pizza classica - sabores',
      nameSnapshot: 'Cala Catu',
      priceCents: 0,
      quantity: 1,
      createdAt: MESMA_HORA,
    });
  });

  it('nao muda o item recebido', () => {
    const doBanco = itemDoBanco();
    const antes = JSON.stringify(doBanco);
    itemInMenuOrder(doBanco);
    expect(JSON.stringify(doBanco)).toBe(antes);
  });
});

describe('itemInMenuOrderKeepingModifier', () => {
  it('ordena e mantem o modifier, que ja era contrato; tira so os passos', () => {
    const item = itemInMenuOrderKeepingModifier(itemDoBanco());

    expect(nomes(item.modifiers)).toEqual(ORDEM_DO_CARDAPIO);
    expect(item.modifiers[0].modifier).toEqual({
      modifierGroupId: 'primeira-sabores',
      sortOrder: 2,
    });
    expect(item.product).not.toHaveProperty('modifierGroups');
  });
});

describe('pedido, conta e comanda', () => {
  it('ordena cada item do pedido e preserva o resto do pedido', () => {
    const pedido = orderItemsInMenuOrder({
      id: 'pedido-1',
      code: '#M-ABC',
      items: [itemDoBanco()],
    });

    expect(pedido.id).toBe('pedido-1');
    expect(pedido.code).toBe('#M-ABC');
    expect(nomes(pedido.items[0].modifiers)).toEqual(ORDEM_DO_CARDAPIO);
  });

  it('a linha manual da conta (sem item de pedido) passa como veio', () => {
    const conta = entriesInMenuOrder({
      id: 'conta-1',
      items: [
        { id: 'linha-1', orderItem: itemDoBanco() },
        { id: 'linha-manual', orderItem: null },
      ],
    });

    expect(nomes(conta.items[0].orderItem!.modifiers)).toEqual(
      ORDEM_DO_CARDAPIO,
    );
    expect(conta.items[1]).toEqual({ id: 'linha-manual', orderItem: null });
  });

  it('o item da comanda tambem sai em ordem e sem apoio', () => {
    const entrada = entryInMenuOrder({
      id: 'ticket-item-1',
      orderItem: itemDoBanco(),
    });

    expect(nomes(entrada.orderItem.modifiers)).toEqual(ORDEM_DO_CARDAPIO);
    expect(entrada.orderItem.product).not.toHaveProperty('modifierGroups');
  });
});

describe('resolvedModifiersInMenuOrder', () => {
  it('ordena as escolhas resolvidas pelos passos e pelas opcoes do produto', () => {
    const produto = [
      {
        modifierGroupId: 'segunda-sabores',
        sortOrder: 2,
        modifierGroup: {
          modifiers: [
            { id: 'marguerita', sortOrder: 4 },
            { id: 'mucarela', sortOrder: 6 },
          ],
        },
      },
      {
        modifierGroupId: 'primeira-sabores',
        sortOrder: 0,
        modifierGroup: { modifiers: [{ id: 'cala-catu', sortOrder: 2 }] },
      },
      {
        modifierGroupId: 'primeira-borda',
        sortOrder: 1,
        modifierGroup: { modifiers: [{ id: 'sem-borda', sortOrder: 2 }] },
      },
    ];
    // A Comanda viva manda as escolhas ordenadas por id.
    const resolvidas = [
      { modifierId: 'cala-catu', name: 'Cala Catu' },
      { modifierId: 'marguerita', name: 'Marguerita' },
      { modifierId: 'mucarela', name: 'Muçarela' },
      { modifierId: 'sem-borda', name: 'Sem borda' },
    ];

    expect(
      resolvedModifiersInMenuOrder(resolvidas, produto).map((r) => r.name),
    ).toEqual(ORDEM_DO_CARDAPIO);
    // Devolve os mesmos objetos, sem campo novo.
    expect(resolvedModifiersInMenuOrder(resolvidas, produto)[0]).toBe(
      resolvidas[0],
    );
  });
});

describe('chosenModifiersInMenuOrder', () => {
  /** Opcao -> grupo e posicao, como a consulta da edicao do pedido devolve. */
  const posicaoDe = new Map([
    ['marguerita', { modifierGroupId: 'segunda-sabores', sortOrder: 4 }],
    ['sem-borda', { modifierGroupId: 'primeira-borda', sortOrder: 2 }],
    ['cala-catu', { modifierGroupId: 'primeira-sabores', sortOrder: 2 }],
    ['mucarela', { modifierGroupId: 'segunda-sabores', sortOrder: 6 }],
  ]);
  // Na ordem do uuid, contraria a do cardapio.
  const escolhas = () => [
    { modifierId: 'marguerita', name: 'Marguerita' },
    { modifierId: 'sem-borda', name: 'Sem borda' },
    { modifierId: 'cala-catu', name: 'Cala Catu' },
    { modifierId: 'mucarela', name: 'Muçarela' },
  ];

  it('ordena pelos passos do produto e pela posicao de cada opcao', () => {
    const recebidas = escolhas();
    const ordenadas = chosenModifiersInMenuOrder(recebidas, passos, posicaoDe);

    expect(ordenadas.map((r) => r.name)).toEqual(ORDEM_DO_CARDAPIO);
    // Os mesmos objetos, e a lista recebida nao muda.
    expect(ordenadas[0]).toBe(recebidas[2]);
    expect(recebidas.map((r) => r.name)).toEqual([
      'Marguerita',
      'Sem borda',
      'Cala Catu',
      'Muçarela',
    ]);
  });

  it('a escolha sem posicao conhecida nao some', () => {
    const recebidas = [
      ...escolhas(),
      { modifierId: 'apagada', name: 'Opcao apagada' },
    ];
    const ordenadas = chosenModifiersInMenuOrder(recebidas, passos, posicaoDe);

    expect(ordenadas).toHaveLength(5);
    expect(ordenadas.map((r) => r.name)).toContain('Opcao apagada');
    expect(
      ordenadas.filter((r) => r.modifierId !== 'apagada').map((r) => r.name),
    ).toEqual(ORDEM_DO_CARDAPIO);
  });
});

/**
 * Dois passos na mesma posicao: o desempate e a data e o id do vinculo do
 * passo, dados do produto. A lista do painel (que le as opcoes gravadas), a
 * gravacao da venda (`resolvedModifiersInMenuOrder`) e a edicao do pedido
 * (`chosenModifiersInMenuOrder`) saem na MESMA ordem, venha a lista de opcoes
 * na ordem que vier.
 */
describe('passos empatados: a mesma ordem em toda leitura', () => {
  // Todos no sortOrder 0 e vinculados juntos: decide o id do vinculo.
  const empatados = [
    {
      id: 'vinculo-9',
      modifierGroupId: 'primeira-sabores',
      sortOrder: 0,
      createdAt: VINCULO,
    },
    {
      id: 'vinculo-2',
      modifierGroupId: 'segunda-sabores',
      sortOrder: 0,
      createdAt: VINCULO,
    },
    {
      id: 'vinculo-5',
      modifierGroupId: 'primeira-borda',
      sortOrder: 0,
      createdAt: VINCULO,
    },
  ];
  const PELO_VINCULO = ['Marguerita', 'Muçarela', 'Sem borda', 'Cala Catu'];

  it('lista, gravacao e edicao do pedido concordam', () => {
    const doBanco = itemDoBanco();
    const item = {
      ...doBanco,
      product: { ...doBanco.product, modifierGroups: empatados },
    };
    const lido = nomes(itemInMenuOrder(item).modifiers);
    const lidoAoContrario = nomes(
      itemInMenuOrder({ ...item, modifiers: [...item.modifiers].reverse() })
        .modifiers,
    );

    const posicaoDe = new Map(
      item.modifiers.map((o) => [o.modifierId, o.modifier]),
    );
    const escolhas = item.modifiers.map((o) => ({
      modifierId: o.modifierId,
      name: o.nameSnapshot,
    }));
    const editado = chosenModifiersInMenuOrder(
      [...escolhas].reverse(),
      empatados,
      posicaoDe,
    ).map((r) => r.name);

    const produto = empatados.map((passo) => ({
      ...passo,
      modifierGroup: {
        modifiers: item.modifiers
          .filter((o) => o.modifier.modifierGroupId === passo.modifierGroupId)
          .map((o) => ({ id: o.modifierId, sortOrder: o.modifier.sortOrder })),
      },
    }));
    const gravado = resolvedModifiersInMenuOrder(escolhas, produto).map(
      (r) => r.name,
    );

    expect(lido).toEqual(PELO_VINCULO);
    expect(lidoAoContrario).toEqual(PELO_VINCULO);
    expect(editado).toEqual(PELO_VINCULO);
    expect(gravado).toEqual(PELO_VINCULO);
  });
});

/**
 * Os specs das leituras (lista, mesa, conta) comparam o `include` com a
 * propria constante: se alguem tirasse um campo daqui, nada falhava. Aqui a
 * constante e comparada com o objeto LITERAL.
 */
describe('o que as leituras pedem ao banco', () => {
  it('os passos do produto: id e data do vinculo, grupo e posicao', () => {
    expect(MENU_ORDER_PRODUCT_INCLUDE).toStrictEqual({
      modifierGroups: {
        select: {
          id: true,
          modifierGroupId: true,
          sortOrder: true,
          createdAt: true,
        },
      },
    });
  });

  it('as opcoes do item: o grupo e a posicao de cada uma', () => {
    expect(MENU_ORDER_MODIFIERS).toStrictEqual({
      include: {
        modifier: { select: { modifierGroupId: true, sortOrder: true } },
      },
    });
  });
});
