import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItem, ModifierGroup } from '../api.ts';
import { reconcileLines, type CartLine } from './cart.ts';

/**
 * O que estes testes protegem: o total do botao e o total confirmado sao o
 * MESMO numero.
 *
 * A reconciliacao roda toda vez que o cardapio chega — inclusive quando o
 * cliente reabre a aba com a sacola de ontem. Ela e a unica coisa entre "o que
 * o cliente somou" e "o que o servidor vai cobrar", e o modo de quebrar e
 * silencioso: comparar o preco da LINHA (que ja inclui complemento pago) com o
 * preco BASE do produto. Nesse mundo todo lanche com bacon nasce marcado como
 * "mudou de preco", cai para o base, e a divergencia so aparece na tela de
 * confirmacao — onde o total vem do servidor e nao da conta do cliente.
 *
 * A LOJA DE MENTIRA abaixo copia o formato do cardapio publico: preco base no
 * item, preco do complemento na opcao. Se ela e o servidor discordarem, e a
 * sacola que engana o cliente.
 */

function grupo(
  id: string,
  options: Array<{ id: string; name: string; priceCents: number }>,
): ModifierGroup {
  return {
    id,
    name: id,
    description: null,
    minSelected: 0,
    maxSelected: 0,
    required: false,
    rule: 'Escolha a vontade',
    options: options.map((option) => ({ ...option, available: true })),
  };
}

const BACON = { id: 'bacon', name: 'Bacon', priceCents: 600 };
const CHEDDAR = { id: 'cheddar', name: 'Cheddar', priceCents: 400 };

const LANCHE: MenuItem = {
  id: 'lanche',
  name: 'Lanche da casa',
  description: null,
  priceCents: 3200,
  imageUrl: null,
  available: true,
  modifierGroups: [grupo('extras', [BACON, CHEDDAR])],
};

const REFRI: MenuItem = {
  id: 'refri',
  name: 'Refrigerante',
  description: null,
  priceCents: 800,
  imageUrl: null,
  available: true,
  modifierGroups: [],
};

/** Uma linha ja montada pelo configurador: preco base + o que foi escolhido. */
function linhaComBacon(): CartLine {
  return {
    productId: LANCHE.id,
    name: LANCHE.name,
    priceCents: LANCHE.priceCents + BACON.priceCents,
    quantity: 1,
    note: null,
    modifiers: [{ modifierId: BACON.id, quantity: 1 }],
    modifierSummary: 'Bacon',
  };
}

function cardapio(...items: MenuItem[]): Map<string, MenuItem> {
  return new Map(items.map((item) => [item.id, item] as const));
}

test('cardapio inalterado nao inventa mudanca em linha com complemento pago', () => {
  const antes = linhaComBacon();

  const { lines, changes } = reconcileLines([antes], cardapio(LANCHE, REFRI));

  // Nada mudou na loja: nada pode ser anunciado ao cliente. Este era o alerta
  // falso — "passou de R$ 38,00 para R$ 32,00", uma queda que a loja nunca fez.
  assert.deepEqual(changes, []);
  // E, principalmente, o preco da linha NAO pode ser rebaixado ao base: e o
  // rebaixamento que fazia a sacola somar menos do que o servidor cobra.
  assert.equal(lines[0].priceCents, 3800);
});

test('linha com dois complementos e quantidade guarda o preco da configuracao', () => {
  const linha: CartLine = {
    productId: LANCHE.id,
    name: LANCHE.name,
    priceCents: LANCHE.priceCents + BACON.priceCents * 2 + CHEDDAR.priceCents,
    quantity: 3,
    note: 'sem cebola',
    modifiers: [
      { modifierId: BACON.id, quantity: 2 },
      { modifierId: CHEDDAR.id, quantity: 1 },
    ],
    modifierSummary: '2× Bacon · Cheddar',
  };

  const { lines, changes } = reconcileLines([linha], cardapio(LANCHE));

  assert.deepEqual(changes, []);
  assert.equal(lines[0].priceCents, 3200 + 1200 + 400);
  assert.equal(lines[0].quantity, 3, 'a reconciliacao nao mexe na quantidade');
});

test('preco do complemento que subiu vira mudanca REAL, com os dois valores', () => {
  const antes = linhaComBacon();
  const maisCaro: MenuItem = {
    ...LANCHE,
    modifierGroups: [grupo('extras', [{ ...BACON, priceCents: 900 }, CHEDDAR])],
  };

  const { lines, changes } = reconcileLines([antes], cardapio(maisCaro));

  // O cliente precisa LER a diferenca antes de pagar: aqui ela existe de
  // verdade, e os dois numeros sao os que ele viu e o que ele vai pagar.
  assert.deepEqual(changes, [
    {
      kind: 'repriced',
      name: 'Lanche da casa',
      fromCents: 3800,
      toCents: 4100,
    },
  ]);
  assert.equal(lines[0].priceCents, 4100);
});

test('preco do produto que subiu continua sendo anunciado', () => {
  const linha: CartLine = {
    productId: REFRI.id,
    name: REFRI.name,
    priceCents: 800,
    quantity: 2,
    note: null,
  };

  const { lines, changes } = reconcileLines(
    [linha],
    cardapio({ ...REFRI, priceCents: 950 }),
  );

  assert.deepEqual(changes, [
    { kind: 'repriced', name: 'Refrigerante', fromCents: 800, toCents: 950 },
  ]);
  assert.equal(lines[0].priceCents, 950);
});

test('complemento que saiu do cardapio derruba o preco e AVISA', () => {
  const antes = linhaComBacon();
  const semBacon: MenuItem = {
    ...LANCHE,
    modifierGroups: [grupo('extras', [CHEDDAR])],
  };

  const { lines, changes } = reconcileLines([antes], cardapio(semBacon));

  // A loja tirou o bacon do cardapio: a linha vale menos. Isso e mudanca de
  // verdade e precisa ser dita — sumir com o complemento em silencio e como o
  // cliente recebe um lanche diferente do que montou.
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0], {
    kind: 'repriced',
    name: 'Lanche da casa',
    fromCents: 3800,
    toCents: 3200,
  });
  assert.equal(lines[0].priceCents, 3200);
});

test('item que sumiu do cardapio sai da sacola e e anunciado pelo nome', () => {
  const { lines, changes } = reconcileLines([linhaComBacon()], cardapio(REFRI));

  assert.deepEqual(changes, [{ kind: 'removed', name: 'Lanche da casa' }]);
  assert.deepEqual(lines, []);
});

test('sacola vazia nao produz nem mudanca nem linha', () => {
  const { lines, changes } = reconcileLines([], cardapio(LANCHE));
  assert.deepEqual(changes, []);
  assert.deepEqual(lines, []);
});
