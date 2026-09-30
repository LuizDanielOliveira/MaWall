import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItem } from '../api.ts';
import { MAX_PUBLIC_ORDER_CENTS } from '../format.ts';
import {
  allSatisfied,
  configuredUnitCents,
  extraCents,
  firstInvalidGroup,
  fromChoices,
  groupStates,
  requiredProgress,
  summarize,
  toChoices,
  toggleOption,
} from './modifiers.ts';

/**
 * O espelho local da regra do servidor.
 *
 * Existe para o cliente saber o que falta ANTES de tentar adicionar. Se estes
 * testes e os de `modifier-selection.spec.ts` (backend) discordarem, a tela
 * deixa passar algo que o envio recusa — e o cliente descobre no fim.
 */

const PONTO = {
  id: 'g-ponto',
  name: 'Ponto da carne',
  description: null,
  minSelected: 1,
  maxSelected: 1,
  required: true,
  rule: 'Escolha 1',
  options: [
    { id: 'o-mal', name: 'Mal passado', priceCents: 0, available: true },
    { id: 'o-bem', name: 'Bem passado', priceCents: 0, available: true },
  ],
};

const ADICIONAIS = {
  id: 'g-add',
  name: 'Adicionais',
  description: null,
  minSelected: 0,
  maxSelected: 2,
  required: false,
  rule: 'Escolha até 2',
  options: [
    { id: 'o-bacon', name: 'Bacon', priceCents: 500, available: true },
    { id: 'o-ovo', name: 'Ovo', priceCents: 300, available: true },
    { id: 'o-costela', name: 'Costela', priceCents: 900, available: false },
  ],
};

const BURGER: MenuItem = {
  id: 'p1',
  name: 'Burger',
  description: null,
  priceCents: 3200,
  imageUrl: null,
  available: true,
  modifierGroups: [PONTO, ADICIONAIS],
};

test('grupo obrigatorio vazio nao satisfaz e e o primeiro invalido', () => {
  const states = groupStates(BURGER, {});
  assert.equal(allSatisfied(states), false);
  assert.equal(firstInvalidGroup(states)?.group.id, 'g-ponto');
  assert.deepEqual(requiredProgress(states), { total: 1, done: 0 });
});

test('escolher o obrigatorio libera a adicao', () => {
  const states = groupStates(BURGER, { 'o-mal': 1 });
  assert.equal(allSatisfied(states), true);
  assert.equal(firstInvalidGroup(states), null);
  assert.deepEqual(requiredProgress(states), { total: 1, done: 1 });
});

test('grupo opcional nunca bloqueia', () => {
  const states = groupStates(BURGER, { 'o-mal': 1 });
  const opcional = states.find((state) => state.group.id === 'g-add');
  assert.equal(opcional?.satisfied, true);
  assert.equal(opcional?.min, 0);
});

test('grupo cheio marca full para desabilitar o resto', () => {
  const states = groupStates(BURGER, { 'o-mal': 1, 'o-bacon': 1, 'o-ovo': 1 });
  assert.equal(states.find((s) => s.group.id === 'g-add')?.full, true);
});

test('escolha unica TROCA em vez de somar', () => {
  // Marcar "bem passado" depois de "mal passado" tem que substituir, senao o
  // cliente fica com dois pontos de carne e so descobre no erro do servidor.
  const first = toggleOption({}, PONTO, 'o-mal', 'single');
  const second = toggleOption(first, PONTO, 'o-bem', 'single');
  assert.deepEqual(second, { 'o-bem': 1 });
});

test('tocar de novo na mesma opcao unica desmarca', () => {
  const on = toggleOption({}, PONTO, 'o-mal', 'single');
  assert.deepEqual(toggleOption(on, PONTO, 'o-mal', 'single'), {});
});

test('multipla escolha acumula e alterna cada opcao', () => {
  let selection = toggleOption({}, ADICIONAIS, 'o-bacon', 'multi');
  selection = toggleOption(selection, ADICIONAIS, 'o-ovo', 'multi');
  assert.deepEqual(selection, { 'o-bacon': 1, 'o-ovo': 1 });
  selection = toggleOption(selection, ADICIONAIS, 'o-bacon', 'multi');
  assert.deepEqual(selection, { 'o-ovo': 1 });
});

test('preco extra soma so o que foi escolhido', () => {
  assert.equal(extraCents(BURGER, {}), 0);
  assert.equal(extraCents(BURGER, { 'o-mal': 1, 'o-bacon': 1 }), 500);
  assert.equal(extraCents(BURGER, { 'o-bacon': 1, 'o-ovo': 1 }), 800);
});

test('configuracao monetaria acima do teto falha fechado', () => {
  const expensive: MenuItem = {
    ...BURGER,
    priceCents: MAX_PUBLIC_ORDER_CENTS,
    modifierGroups: [ADICIONAIS],
  };
  assert.throws(() => configuredUnitCents(expensive, { 'o-bacon': 1 }));
});

test('ida e volta entre selecao e o formato enviado', () => {
  const selection = { 'o-mal': 1, 'o-bacon': 2 };
  const choices = toChoices(selection);
  assert.equal(choices.length, 2);
  assert.deepEqual(fromChoices(choices), selection);
});

test('quantidade zero nao viaja no pedido', () => {
  assert.deepEqual(toChoices({ 'o-mal': 0, 'o-bacon': 1 }), [
    { modifierId: 'o-bacon', quantity: 1 },
  ]);
});

test('resumo distingue duas linhas do mesmo produto', () => {
  assert.equal(
    summarize(BURGER, { 'o-bem': 1, 'o-bacon': 2 }),
    'Bem passado · 2× Bacon',
  );
  assert.equal(summarize(BURGER, {}), '');
});

const HALVES = { ...ADICIONAIS, id: 'halves', required: true, minSelected: 1,
  pricingMode: 'MAX_OF_SELECTED', options: ADICIONAIS.options.map((option) => ({ ...option, available: true })) };
const BUILDER: MenuItem = { ...BURGER, modifierGroups: [PONTO, HALVES] };

test('MAX cobra somente a maior metade selecionada, em qualquer ordem', () => {
  assert.equal(extraCents(BUILDER, { 'o-bacon': 1 }), 500);
  assert.equal(extraCents(BUILDER, { 'o-bacon': 1, 'o-ovo': 1 }), 500);
  assert.equal(extraCents(BUILDER, { 'o-ovo': 1, 'o-bacon': 1 }), 500);
  assert.equal(extraCents(BUILDER, { 'o-bacon': 1, 'o-costela': 1 }), 900);
  assert.equal(configuredUnitCents(BUILDER, { 'o-mal': 1, 'o-bacon': 1, 'o-costela': 1 }), 4100);
});

test('MAX repetido nao satisfaz, mesmo quando as unidades cabem no teto', () => {
  for (const quantity of [2, 0.5, -1, Number.NaN]) {
    const state = groupStates(BUILDER, { 'o-mal': 1, 'o-bacon': quantity }).find((state) => state.group.id === 'halves');
    assert.equal(state?.satisfied, false);
  }
  assert.equal(allSatisfied(groupStates(BUILDER, { 'o-mal': 1, 'o-bacon': 1 })), true);
  // The preview is not permission to submit the invalid repeated half.
  assert.equal(extraCents(BUILDER, { 'o-bacon': 2 }), 500);
});

test('MAX respeita minimo publicado de duas metades, nao inventa minimo um', () => {
  const two: MenuItem = { ...BUILDER, modifierGroups: [{ ...HALVES, minSelected: 2 }] };
  assert.equal(allSatisfied(groupStates(two, { 'o-bacon': 1 })), false);
  assert.equal(allSatisfied(groupStates(two, { 'o-bacon': 1, 'o-ovo': 1 })), true);
});

test('SUM legado e modo desconhecido mantem quantidade e soma; MAX soma a outros grupos', () => {
  assert.equal(extraCents(BURGER, { 'o-bacon': 2 }), 1000);
  const unknown: MenuItem = { ...BURGER, modifierGroups: [{ ...ADICIONAIS, pricingMode: 'future-mode' }] };
  assert.equal(extraCents(unknown, { 'o-bacon': 1, 'o-ovo': 1 }), 800);
  const combined: MenuItem = { ...BUILDER, modifierGroups: [HALVES, { ...PONTO, options: [{ ...PONTO.options[0], priceCents: 100 }] }] };
  assert.equal(extraCents(combined, { 'o-mal': 1, 'o-bacon': 1, 'o-ovo': 1 }), 600);
});

test('MAX empatado cobra uma vez e permanece sob o mesmo teto monetario', () => {
  const equal: MenuItem = { ...BURGER, modifierGroups: [{ ...HALVES, options: HALVES.options.map((option) => ({ ...option, priceCents: 500 })) }] };
  assert.equal(extraCents(equal, { 'o-bacon': 1, 'o-ovo': 1 }), 500);
  assert.throws(() => configuredUnitCents({ ...equal, priceCents: MAX_PUBLIC_ORDER_CENTS }, { 'o-bacon': 1 }));
});
