import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuCategory, MenuItem } from '../api.ts';
import {
  activeSectionId,
  countItems,
  filterMenu,
  initialsOf,
  maximumOrderState,
  minimumOrderState,
  supportsQuickAdd,
} from './menu-view.ts';

/**
 * O nucleo da vitrine.
 *
 * Sem runner de framework: `node --test` roda o TypeScript direto. Uma
 * dependencia a menos numa pagina cujo orcamento de bytes disputa espaco com a
 * foto do prato.
 */

function item(overrides: Partial<MenuItem> = {}): MenuItem {
  return {
    id: 'p1',
    name: 'Burger da Casa',
    description: 'Blend 180g com queijo',
    priceCents: 3200,
    imageUrl: null,
    available: true,
    modifierGroups: [],
    ...overrides,
  };
}

const MENU: MenuCategory[] = [
  {
    id: 'c1',
    name: 'Lanches',
    items: [
      item({ id: 'p1', name: 'Burger da Casa' }),
      item({ id: 'p2', name: 'Sanduiche Vegetariano', description: 'Grao-de-bico' }),
    ],
  },
  {
    id: 'c2',
    name: 'Bebidas',
    items: [item({ id: 'p3', name: 'Suco de Acai', description: null })],
  },
];

test('sem termo, devolve o cardapio inteiro', () => {
  const sections = filterMenu(MENU, '');
  assert.equal(sections.length, 2);
  assert.equal(countItems(sections), 3);
});

test('busca sem acento acha item acentuado', () => {
  // Quem digita no celular com pressa nao poe acento, e um cardapio que exige
  // acento parece um cardapio sem o produto.
  const sections = filterMenu(MENU, 'acai');
  assert.equal(countItems(sections), 1);
  assert.equal(sections[0].items[0].name, 'Suco de Acai');
});

test('busca pelo nome da CATEGORIA traz a secao inteira', () => {
  const sections = filterMenu(MENU, 'bebidas');
  assert.equal(countItems(sections), 1);
});

test('todas as palavras precisam aparecer', () => {
  // "burger vegetariano" nao pode devolver todo burger e todo vegetariano.
  assert.equal(countItems(filterMenu(MENU, 'burger vegetariano')), 0);
  assert.equal(countItems(filterMenu(MENU, 'sanduiche grao')), 1);
});

test('busca sem resultado devolve lista vazia, nao o cardapio', () => {
  assert.deepEqual(filterMenu(MENU, 'pizza'), []);
});

test('pedido minimo: quanto falta e a proporcao', () => {
  const state = minimumOrderState(1200, 2000);
  assert.equal(state.required, true);
  assert.equal(state.reached, false);
  assert.equal(state.missingCents, 800);
  assert.equal(state.ratio, 0.6);
});

test('pedido minimo atingido nao fica negativo nem passa de 1', () => {
  const state = minimumOrderState(5000, 2000);
  assert.equal(state.reached, true);
  assert.equal(state.missingCents, 0);
  assert.equal(state.ratio, 1);
});

test('loja sem pedido minimo nunca bloqueia', () => {
  const state = minimumOrderState(0, 0);
  assert.equal(state.required, false);
  assert.equal(state.reached, true);
});

test('adicao rapida so para produto sem NENHUMA escolha', () => {
  assert.equal(supportsQuickAdd(item()), true);
  assert.equal(supportsQuickAdd(item({ available: false })), false);
  // Grupo opcional tambem tira o "+": quem quer bacon nunca teria como pedir.
  assert.equal(
    supportsQuickAdd(
      item({
        modifierGroups: [
          {
            id: 'g1',
            name: 'Adicionais',
            description: null,
            minSelected: 0,
            maxSelected: 3,
            required: false,
            rule: 'Escolha até 3',
            options: [],
          },
        ],
      }),
    ),
    false,
  );
});

test('secao ativa e a ultima cujo topo passou da linha de leitura', () => {
  const positions = [
    { id: 'a', top: 0 },
    { id: 'b', top: 500 },
    { id: 'c', top: 1000 },
  ];
  assert.equal(activeSectionId(positions, 0, 140), 'a');
  assert.equal(activeSectionId(positions, 400, 140), 'b');
  assert.equal(activeSectionId(positions, 900, 140), 'c');
  // Rolagem alem do fim continua na ultima, nao volta para a primeira.
  assert.equal(activeSectionId(positions, 5000, 140), 'c');
});

test('iniciais do placeholder sobrevivem a nome de uma palavra', () => {
  assert.equal(initialsOf('Burger da Casa'), 'BD');
  assert.equal(initialsOf('Brownie'), 'BR');
  assert.equal(initialsOf(''), '?');
});

/**
 * Teto do link.
 *
 * O gemeo invertido do pedido minimo, e existe pelo mesmo motivo: o cliente
 * precisa saber ANTES. Sem isto ele monta R$ 600 de sacola, digita nome,
 * telefone e endereco, confirma o pino, e so entao le "O pedido passou do
 * limite aceito pelo link" — todo o trabalho descartado por uma regra que o
 * servidor conhecia desde o primeiro toque.
 *
 * O caso que mais importa aqui e o da AUSENCIA: a loja pode estar apontando
 * para uma API que ainda nao publica os tetos, e um bloqueio inventado por um
 * limite que ninguem configurou seria pior que o defeito original — o cliente
 * nao conseguiria pedir de jeito nenhum, e nada na tela explicaria por que.
 */
test('sem teto publicado, nada bloqueia', () => {
  for (const [teto, itens] of [
    [undefined, undefined],
    [null, null],
    [0, 0],
  ] as const) {
    const state = maximumOrderState(9_999_999, 999, teto, itens);
    assert.equal(state.blocked, false, `teto ${String(teto)} nao pode bloquear`);
    assert.equal(state.reason, null);
    assert.equal(state.overCents, 0);
    assert.equal(state.overItems, 0);
  }
});

test('abaixo e EM CIMA do teto ainda passam', () => {
  // O limite e o ultimo valor aceito, nao o primeiro recusado: e assim que o
  // servidor compara (`> publicOrderMaxItems`), e divergir de um centavo faria
  // a tela recusar um pedido que a API aceitaria.
  assert.equal(maximumOrderState(49_999, 29, 50_000, 30).blocked, false);
  assert.equal(maximumOrderState(50_000, 30, 50_000, 30).blocked, false);
});

test('acima do teto de valor diz QUANTO tirar', () => {
  const state = maximumOrderState(54_200, 3, 50_000, 30);
  assert.equal(state.blocked, true);
  assert.equal(state.reason, 'total');
  // O numero e o que o cliente tira da sacola. "Pedido muito grande" nao e
  // acionavel; "tire R$ 42,00" e.
  assert.equal(state.overCents, 4_200);
  assert.equal(state.overItems, 0);
  assert.equal(state.maxTotalCents, 50_000);
});

test('acima do teto de itens conta UNIDADES, como o servidor', () => {
  // O servidor soma `quantity` (`totalQuantity > publicOrderMaxItems`), e nao
  // o numero de linhas: 31 refrigerantes numa linha so estouram o teto.
  const state = maximumOrderState(1_000, 31, 50_000, 30);
  assert.equal(state.blocked, true);
  assert.equal(state.reason, 'items');
  assert.equal(state.overItems, 1);
  assert.equal(state.overCents, 0);
});

test('estourando os dois, o VALOR e o que a tela cobra primeiro', () => {
  const state = maximumOrderState(60_000, 40, 50_000, 30);
  assert.equal(state.reason, 'total');
  // Os dois numeros continuam disponiveis: quem exibe decide, mas ninguem
  // precisa recalcular.
  assert.equal(state.overCents, 10_000);
  assert.equal(state.overItems, 10);
});

test('um teto configurado e o outro nao ainda bloqueia pelo que existe', () => {
  const soItens = maximumOrderState(9_999_999, 31, 0, 30);
  assert.equal(soItens.reason, 'items');
  const soValor = maximumOrderState(60_000, 999, 50_000, undefined);
  assert.equal(soValor.reason, 'total');
});
