import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuCategory, MenuItem } from '../api.ts';
import {
  activeSectionId,
  countItems,
  filterMenu,
  initialsOf,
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
