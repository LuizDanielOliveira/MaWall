import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuCategory, MenuItem, ModifierGroup } from '../api.ts';
import { configuredUnitCents, groupStates, allSatisfied, toChoices } from './modifiers.ts';
import { toggleBuilderHalf } from './catalog-draft.ts';
import {
  brotoSiblingOf,
  crustLabel,
  crustOf,
  draftFromSelection,
  draftSelection,
  flavorParam,
  flavorPizzaCents,
  freeCrustOption,
  ingredientsOf,
  isFull,
  kitchenNote,
  matchesFlavor,
  halvesParam,
  inviteParam,
  parsePizzaParam,
  pickFlavor,
  pizzaAccount,
  pizzaShape,
  presetCrust,
  priceBands,
  priciestHalf,
  removeHalf,
  sentenceParts,
  setHalfCount,
  shortIngredients,
  singleFlavorShape,
  sortedCrusts,
  spans,
  transferDraft,
  carryCrust,
  type PizzaDraft,
} from './pizza-builder.ts';

/*
 * A pizza da Dom Vitorio como o servidor publica (docs/mockups/loja-publica-2/
 * dados-dom-vitorio.json): a grande com HALVES + MAX_OF_SELECTED e a borda
 * obrigatoria com "Sem Borda" de R$ 0; a broto como OUTRO produto, um sabor.
 */
const flavor = (id: string, name: string, priceCents: number, available = true, description = 'Molho de tomate, muçarela, orégano e azeitonas.') =>
  ({ id, name, priceCents, available, description, imageUrl: `https://img/${id}.jpg` });

const HALVES: ModifierGroup = {
  id: 'g-sabores', name: 'Sabores · Pizza Salgada Grande', description: null, minSelected: 1, maxSelected: 2, required: true, rule: 'Escolha 1 ou 2',
  pricingMode: 'MAX_OF_SELECTED', builderRole: 'HALVES',
  options: [
    flavor('o-mussa', 'Muçarela', 3990),
    flavor('o-cala', 'Calabresa', 3990, true, 'Molho de tomate, calabresa, cebola, orégano e azeitonas.'),
    flavor('o-bauru', 'Bauru', 4290),
    flavor('o-port', 'Portuguesa', 4990, true, 'Molho de tomate, presunto, muçarela, ovo, cebola, orégano e azeitonas.'),
    flavor('o-frango', 'Frango com Catupiry', 5190),
    flavor('o-moda', 'A Moda', 6090),
    flavor('o-atum', 'Atum', 5490, false),
  ],
};
const BORDA: ModifierGroup = {
  id: 'g-borda', name: 'Borda · Pizza Salgada Grande', description: null, minSelected: 1, maxSelected: 1, required: true, rule: 'Escolha 1',
  pricingMode: 'ADDITIVE', builderRole: 'STANDARD',
  options: [
    { id: 'b-cat', name: 'Borda de Catupiry', priceCents: 1000, available: true },
    { id: 'b-sem', name: 'Sem Borda', priceCents: 0, available: true },
    { id: 'b-ched', name: 'Borda de Cheddar', priceCents: 1000, available: true },
  ],
};
const GRANDE: MenuItem = {
  id: 'p-grande', name: 'Pizza Salgada Grande (até 2 sabores)', description: null, priceCents: 0, imageUrl: null, available: true,
  builderKind: 'HALF_AND_HALF', modifierGroups: [HALVES, BORDA],
};
const BROTO: MenuItem = {
  id: 'p-broto', name: 'Pizza Salgada Broto', description: null, priceCents: 0, imageUrl: null, available: true, builderKind: null,
  modifierGroups: [
    { id: 'gb-sabor', name: 'Sabor · Pizza Salgada Broto', description: null, minSelected: 1, maxSelected: 1, required: true, rule: 'Escolha 1', pricingMode: 'ADDITIVE', builderRole: 'STANDARD',
      options: [flavor('ob-mussa', 'Muçarela', 2990), flavor('ob-cala', 'Calabresa', 2990), flavor('ob-port', 'Portuguesa', 3490)] },
    { id: 'gb-borda', name: 'Borda · Pizza Salgada Broto', description: null, minSelected: 1, maxSelected: 1, required: true, rule: 'Escolha 1', pricingMode: 'ADDITIVE', builderRole: 'STANDARD',
      options: [{ id: 'bb-sem', name: 'Sem Borda', priceCents: 0, available: true }, { id: 'bb-cat', name: 'Borda de Catupiry', priceCents: 1000, available: true }] },
  ],
};
const DOCE_BROTO: MenuItem = { ...BROTO, id: 'p-doce-broto', name: 'Pizza Doce Broto', modifierGroups: [{ ...BROTO.modifierGroups[0], id: 'gd', options: [flavor('od-1', 'Brigadeiro', 3390), flavor('od-2', 'Banana', 3390)] }] };
const CATEGORIES: MenuCategory[] = [
  { id: 'c-doce', name: 'Pizzas Doces', items: [DOCE_BROTO] },
  { id: 'c-salg', name: 'Pizzas Salgadas', items: [BROTO, GRANDE] },
];

/** O grupo SIZE explicito: o multiplicador muda o preco das metades. */
const SIZED: MenuItem = {
  ...GRANDE, id: 'p-sized', priceCents: 500,
  modifierGroups: [
    { id: 'g-size', name: 'Tamanho', description: null, minSelected: 1, maxSelected: 1, required: true, rule: 'Escolha 1', pricingMode: 'ADDITIVE', builderRole: 'SIZE',
      options: [{ id: 's-m', name: 'Média', priceCents: 0, available: true, priceMultiplierBps: 10000 }, { id: 's-g', name: 'Grande', priceCents: 300, available: true, priceMultiplierBps: 15000 }] },
    { ...HALVES, options: [flavor('x-a', 'A', 1000), flavor('x-b', 'B', 2000)] },
  ],
};

const grande = pizzaShape(GRANDE)!;

test('o formato da grande: sabores HALVES com 2 metades e a borda reconhecida pelo nome', () => {
  assert.equal(grande.flavors.id, 'g-sabores');
  assert.equal(grande.halves, 2);
  assert.equal(grande.crust?.id, 'g-borda');
  assert.equal(grande.size, null);
  assert.deepEqual(grande.rest, []);
  assert.equal(pizzaShape(BROTO), null, 'a broto nao e montavel meio a meio');
  const broto = singleFlavorShape(BROTO)!;
  assert.equal(broto.flavors.id, 'gb-sabor');
  assert.equal(broto.halves, 1);
  assert.equal(broto.crust?.id, 'gb-borda');
});

test('a broto e achada na MESMA categoria, pelos sabores em comum — nunca a doce', () => {
  assert.equal(brotoSiblingOf(CATEGORIES, GRANDE)?.id, 'p-broto');
  assert.equal(brotoSiblingOf([{ id: 'c', name: 'x', items: [GRANDE, DOCE_BROTO] }], GRANDE), null);
  assert.equal(brotoSiblingOf(null, GRANDE), null);
});

test('faixas de preco: cada sabor em exatamente uma faixa, na ordem do cardapio', () => {
  // A tela manda so os disponiveis; os esgotados ficam recolhidos no fim.
  const entries = HALVES.options.filter((option) => option.available).map((option) => ({ value: option.id, cents: option.priceCents }));
  const bands = priceBands(entries);
  assert.deepEqual(bands.map((band) => band.key), ['classic', 'house']);
  assert.deepEqual(bands[0].entries.map((entry) => entry.value), ['o-mussa', 'o-cala', 'o-bauru']);
  // A Moda (R$ 60,90) passaria de min + R$ 13 sozinha: um titulo para uma linha
  // vira orfao, e ela se junta a faixa de baixo.
  assert.deepEqual(bands[1].entries.map((entry) => entry.value), ['o-port', 'o-frango', 'o-moda']);
  assert.equal(bands[1].minCents, 4990);
  assert.equal(bands[1].maxCents, 6090);
  const all = bands.flatMap((band) => band.entries.map((entry) => entry.value));
  assert.deepEqual([...all].sort(), entries.map((entry) => entry.value).sort());
  assert.deepEqual(priceBands([]), []);
  const single = priceBands([{ value: 'a', cents: 100 }]);
  assert.equal(single.length, 1);
  const three = priceBands([1000, 1100, 2000, 2100, 3000, 3100].map((cents, index) => ({ value: index, cents })));
  assert.deepEqual(three.map((band) => band.key), ['classic', 'house', 'special']);
});

test('preco da pizza por sabor = o espelho do servidor, com o multiplicador do tamanho', () => {
  assert.equal(flavorPizzaCents(grande, HALVES.options[3], {}), 4990);
  const sized = pizzaShape(SIZED)!;
  assert.equal(sized.size?.id, 'g-size');
  const b = sized.flavors.options[1];
  // 500 (base) + 300 (grande) + 2000 x 1,5
  assert.equal(flavorPizzaCents(sized, b, { 's-g': 1 }), 500 + 300 + 3000);
  assert.equal(flavorPizzaCents(sized, b, { 's-g': 1 }), configuredUnitCents(SIZED, { 's-g': 1, 'x-b': 1 }));
});

test('metade da vez: entra na vazia, sai ao tocar de novo, troca a ULTIMA quando cheio', () => {
  let draft: PizzaDraft = { halves: [null, null], slot: 0, extras: {} };
  let step = pickFlavor(draft, 'o-cala');
  assert.equal(step.slot, 0);
  draft = step.draft;
  assert.deepEqual(draft.halves, ['o-cala', null]);
  assert.equal(draft.slot, 1);
  draft = pickFlavor(draft, 'o-port').draft;
  assert.equal(isFull(draft), true);
  assert.equal(draft.slot, null);
  step = pickFlavor(draft, 'o-moda');
  assert.deepEqual(step.draft.halves, ['o-cala', 'o-moda'], 'a 1a metade sobrevive');
  step = pickFlavor(step.draft, 'o-cala');
  assert.deepEqual(step.draft.halves, [null, 'o-moda']);
  assert.equal(step.draft.slot, 0);
  // Metade escolhida pelo disco: o proximo sabor vai para ELA.
  const chosenSlot = { ...removeHalf({ halves: ['o-cala', 'o-port'], slot: null, extras: {} }, 0) };
  assert.equal(pickFlavor(chosenSlot, 'o-bauru').slot, 0);
  // 1 sabor: troca o unico.
  assert.deepEqual(pickFlavor({ halves: ['o-cala'], slot: null, extras: {} }, 'o-port').draft.halves, ['o-port']);
});

test('1 sabor <-> meio a meio nao perde o sabor', () => {
  const two = setHalfCount({ halves: ['o-cala'], slot: null, extras: { 'b-sem': 1 } }, 2);
  assert.deepEqual(two.halves, ['o-cala', null]);
  assert.equal(two.slot, 1);
  const one = setHalfCount({ halves: [null, 'o-port'], slot: 0, extras: {} }, 1);
  assert.deepEqual(one.halves, ['o-port']);
  assert.equal(one.slot, null);
});

test('a borda gratis vem marcada so quando o grupo e obrigatorio; "Sem borda" primeiro', () => {
  assert.equal(freeCrustOption(BORDA)?.id, 'b-sem');
  assert.equal(freeCrustOption({ ...BORDA, required: false, minSelected: 0 }), null);
  // Obrigatória sem opção "Sem …": nada pré-marcado, nem a borda grátis.
  const semSem = { ...BORDA, options: [{ id: 'b-trad', name: 'Borda tradicional', priceCents: 0, available: true }, BORDA.options[0]] };
  assert.equal(freeCrustOption(semSem), null);
  assert.deepEqual(presetCrust(grande, {}), { 'b-sem': 1 });
  assert.deepEqual(presetCrust(grande, { 'b-cat': 1 }), { 'b-cat': 1 }, 'escolha do cliente nao e trocada');
  assert.deepEqual(sortedCrusts(BORDA).map((option) => option.id), ['b-sem', 'b-cat', 'b-ched']);
  assert.equal(crustOf('Borda de Catupiru'), 'catupiry');
  assert.equal(crustOf('Borda de chocolate branco'), 'branco');
  assert.equal(crustOf('Borda de chocolate preto'), 'chocolate');
  assert.equal(crustOf('Borda doce de leite'), 'doceleite');
  assert.equal(crustOf('Sem Borda'), 'none');
  assert.equal(crustLabel('Borda de Catupiry', 'Sem borda'), 'Catupiry');
  assert.equal(crustLabel('BordaCheddar', 'Sem borda'), 'Cheddar');
  assert.equal(crustLabel('sem borda', 'Sem borda'), 'Sem borda');
});

test('o item que vai a sacola e o MESMO do montador antigo para o mesmo pedido', () => {
  // Montador antigo: toque em Calabresa, toque em A Moda, escolhe Catupiry.
  let old = toggleBuilderHalf({}, HALVES, 'o-cala');
  old = toggleBuilderHalf(old, HALVES, 'o-moda');
  old = { ...old, 'b-cat': 1 };
  // Novo: a borda gratis ja vem marcada, a pessoa troca para Catupiry.
  let draft: PizzaDraft = { halves: [null, null], slot: 0, extras: presetCrust(grande, {}) };
  draft = pickFlavor(draft, 'o-cala').draft;
  draft = pickFlavor(draft, 'o-moda').draft;
  draft = { ...draft, extras: { 'b-cat': 1 } };
  const selection = draftSelection(grande, draft);
  assert.deepEqual(toChoices(selection), toChoices(old));
  assert.equal(allSatisfied(groupStates(GRANDE, selection)), true);
  const account = pizzaAccount(grande, draft);
  assert.equal(account.totalCents, configuredUnitCents(GRANDE, old));
  assert.equal(account.pizzaCents, 6090);
  assert.equal(account.crustCents, 1000);
  assert.equal(account.restCents, 0);
  assert.equal(account.pizzaCents + account.crustCents + account.restCents, account.totalCents);
  const priciest = priciestHalf(grande, draft)!;
  assert.equal(priciest.option.id, 'o-moda');
  assert.equal(priciest.other?.id, 'o-cala');
  assert.equal(priciest.tie, false);
  assert.equal(priciestHalf(grande, { halves: ['o-mussa', 'o-cala'], slot: null, extras: {} })!.tie, true);
});

test('editar uma linha reconstroi as metades na ordem e o modo', () => {
  const back = draftFromSelection(grande, { 'o-port': 1, 'o-cala': 1, 'b-ched': 1 });
  assert.deepEqual(back.halves, ['o-port', 'o-cala']);
  assert.deepEqual(back.extras, { 'b-ched': 1 });
  const one = draftFromSelection(grande, { 'o-port': 1 });
  assert.deepEqual(one.halves, ['o-port']);
  assert.deepEqual(one.extras, { 'b-sem': 1 });
});

test('grande -> broto leva o sabor e a borda pelo nome', () => {
  const broto = singleFlavorShape(BROTO)!;
  const moved = transferDraft(grande, { halves: ['o-port', 'o-cala'], slot: null, extras: { 'b-cat': 1 } }, broto);
  assert.deepEqual(moved.halves, ['ob-port']);
  assert.deepEqual(moved.extras, { 'bb-cat': 1 });
  const back = transferDraft(broto, { halves: ['ob-mussa'], slot: null, extras: { 'bb-sem': 1 } }, grande);
  assert.deepEqual(back.halves, ['o-mussa']);
  assert.deepEqual(back.extras, { 'b-sem': 1 });
  const missing = transferDraft(grande, { halves: ['o-moda'], slot: null, extras: {} }, broto);
  assert.deepEqual(missing.halves, [null]);
  assert.equal(missing.slot, 0);
});

test('trocar o tamanho na ficha leva a borda pelo nome; sem ela la, volta a pre-selecao', () => {
  const broto = singleFlavorShape(BROTO)!;
  // Grande com Catupiry -> Broto: a Catupiry da broto, nao "Sem Borda".
  assert.deepEqual(carryCrust(grande, { 'b-cat': 1 }, broto, {}), { 'bb-cat': 1 });
  // Grande com Cheddar -> Broto (a broto nao tem Cheddar): pre-selecao.
  assert.deepEqual(carryCrust(grande, { 'b-ched': 1 }, broto, {}), { 'bb-sem': 1 });
  // Volta: Broto com Catupiry -> Grande, mantendo a base do destino.
  assert.deepEqual(carryCrust(broto, { 'bb-cat': 1 }, grande, { 's-g': 1 }), { 's-g': 1, 'b-cat': 1 });
});

test('ingredientes viram frase, e o que sai vai a cozinha como "sem x, sem y"', () => {
  const list = ingredientsOf('Molho de tomate, presunto, muçarela, ovo, cebola, orégano e azeitonas.');
  assert.deepEqual(list, ['Molho de tomate', 'Presunto', 'Muçarela', 'Ovo', 'Cebola', 'Orégano', 'Azeitonas']);
  const parts = sentenceParts(list);
  assert.equal(parts.map((part) => part.text + part.sep).join(''), 'Molho de tomate, presunto, muçarela, ovo, cebola, orégano e azeitonas.');
  assert.equal(kitchenNote(list, [4, 3]), 'sem ovo, sem cebola');
  assert.equal(kitchenNote(list, [3, 3, 99]), 'sem ovo');
  assert.equal(kitchenNote(list, []), '');
  assert.deepEqual(ingredientsOf('Molho de tomate , Calabresa fatiada , Cebola. De R$ 49,90 por R$ 39,90.'), ['Molho de tomate', 'Calabresa fatiada', 'Cebola']);
  assert.deepEqual(ingredientsOf('Doce de leite'), ['Doce de leite']);
  assert.deepEqual(ingredientsOf(null), []);
  assert.equal(shortIngredients('Molho de tomate, calabresa, cebola, orégano e azeitonas.'), 'Calabresa, cebola');
  assert.equal(shortIngredients('Molho de tomate, calabresa moída, muçarela , ovo, cebola, orégano e azeitonas.'), 'Calabresa moída, muçarela, ovo, cebola');
});

test('busca acha por nome e por ingrediente, sem acento', () => {
  assert.equal(matchesFlavor(HALVES.options[3], 'ovo'), true);
  assert.equal(matchesFlavor(HALVES.options[0], 'mucarela'), true);
  assert.equal(matchesFlavor(HALVES.options[0], 'bacon'), false);
  assert.equal(matchesFlavor(HALVES.options[0], '  '), true);
});

test('grade harmonica: nunca sobra 1 ou 2 sozinhos na ultima linha', () => {
  assert.deepEqual(spans(1, 3), [6]);
  assert.deepEqual(spans(2, 3), [3, 3]);
  assert.deepEqual(spans(3, 3), [2, 2, 2]);
  assert.deepEqual(spans(4, 3), [3, 3, 3, 3]);
  assert.deepEqual(spans(5, 3), [2, 2, 2, 3, 3]);
  assert.deepEqual(spans(7, 3), [2, 2, 2, 3, 3, 3, 3]);
  assert.deepEqual(spans(3, 2), [2, 2, 2]);
  assert.deepEqual(spans(5, 2), [3, 3, 2, 2, 2]);
  assert.deepEqual(spans(4, 2), [3, 3, 3, 3]);
  // Toda linha fecha 6 colunas.
  for (const per of [2, 3] as const) for (let n = 2; n <= 14; n += 1) {
    let row = 0;
    for (const span of spans(n, per)) { row += span; assert.ok(row <= 6, `n=${n} per=${per}`); if (row === 6) row = 0; }
    assert.equal(row, 0, `n=${n} per=${per}: a ultima linha nao fecha`);
  }
});

test('o endereco da pizza: produto~sabor, ida e volta', () => {
  assert.equal(flavorParam('p-grande', 'o-cala'), 'p-grande~o-cala');
  assert.deepEqual(parsePizzaParam('p-grande~o-cala'), { itemId: 'p-grande', optionId: 'o-cala', secondId: undefined, invite: undefined });
  assert.deepEqual(parsePizzaParam('p-grande'), { itemId: 'p-grande', optionId: undefined, secondId: undefined, invite: undefined });
  // v7, meio a meio a dois: o 3o pedaco e o convite (c.CODIGO) ou a 2a metade ja escolhida.
  assert.deepEqual(parsePizzaParam(inviteParam('p-grande', 'o-cala', 'K7Q2MXB4')), { itemId: 'p-grande', optionId: 'o-cala', secondId: undefined, invite: 'K7Q2MXB4' });
  assert.deepEqual(parsePizzaParam(halvesParam('p-grande', 'o-cala', 'o-port')), { itemId: 'p-grande', optionId: 'o-cala', secondId: 'o-port', invite: undefined });
  // Codigo fora do formato nao vira convite nem 2a metade.
  assert.deepEqual(parsePizzaParam('p-grande~o-cala~c.abc'), { itemId: 'p-grande', optionId: 'o-cala', secondId: undefined, invite: undefined });
  assert.deepEqual(parsePizzaParam(undefined), {});
  assert.equal(encodeURIComponent(flavorParam('a', 'b')), 'a~b');
});
