import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { MenuItem, ModifierGroup } from '../api.ts';
import { configuredUnitCents, groupStates, toChoices, toggleOption, type Selection } from './modifiers.ts';
import {
  autoAdvanceTarget,
  buildSteps,
  chosenIds,
  cleanGroupName,
  cleanOptionName,
  groupKind,
  harmonySpans,
  initialSelection,
  initialStepIndex,
  lineTotalCents,
  nextIncompleteStep,
  orderedOptions,
  pickOption,
  priceOffer,
  productDisplayDescription,
  productDisplayName,
  stepComplete,
  stepCta,
  stepStatus,
} from './product-steps.ts';

/**
 * O cardápio REAL da Dom Vitório (docs/mockups/loja-publica-2): combos com
 * quatro e cinco grupos obrigatórios, sufixo interno " · Combo Casal…" no
 * nome, refrigerante opcional e "Sem Borda" no fim da lista.
 */
type RawOption = { n: string; p: number; a: boolean; img: string | null; d: string };
type RawGroup = { name: string; min: number; max: number; role: string; mode: string; opts: RawOption[] };
type RawItem = { id: string; name: string; desc: string; price: number; img: string | null; groups: RawGroup[] };

const RAW: RawItem[] = JSON.parse(readFileSync(new URL('../../../../docs/mockups/loja-publica-2/dados-dom-vitorio.json', import.meta.url), 'utf8'));

function toItem(raw: RawItem): MenuItem {
  return {
    id: raw.id, name: raw.name, description: raw.desc, priceCents: raw.price, imageUrl: raw.img, available: true,
    modifierGroups: raw.groups.map((group, gi): ModifierGroup => {
      const id = `${raw.id}:g${gi}`;
      return {
        id, name: group.name, description: null, minSelected: group.min, maxSelected: group.max, required: group.min > 0, rule: '',
        pricingMode: group.mode === 'MAX_OF_SELECTED' ? 'MAX_OF_SELECTED' : 'SUM',
        builderRole: group.role === 'HALVES' ? 'HALVES' : 'STANDARD',
        options: group.opts.map((option, oi) => ({ id: `${id}:o${oi}`, name: option.n, priceCents: option.p, available: option.a, imageUrl: option.img, description: option.d })),
      };
    }),
  };
}

const item = (id: string) => toItem(RAW.find((raw) => raw.id === id)!);
const optionId = (product: MenuItem, gi: number, name: string) => {
  const found = product.modifierGroups[gi].options.find((option) => option.name === name);
  assert.ok(found, `opção ${name} no grupo ${gi}`);
  return found.id;
};

const CASAL = '6aad9b13'; // metades + borda · Combo Casal + broto doce + refrigerante
const DUAS = '793d3fba'; // 2 pizzas, cada uma com a sua borda
const SUPER = '396382ba'; // 5 grupos; refrigerante "turbinar" com "sem bebida"
const CALABRESA = '58c09fed'; // borda OPCIONAL antes de qualquer pizza
const MEIA = '1087de08'; // borda obrigatória + Coca-Cola opcional

test('nome do grupo: sem sufixo interno, sem dois-pontos, com maiúscula', () => {
  assert.equal(cleanGroupName('Deseja Adicionar Borda · Combo Casal 1Pizza grande + 1 Broto Doce'), 'Deseja Adicionar Borda');
  assert.equal(cleanGroupName('Escolha a Pizza Broto Doce:'), 'Escolha a Pizza Broto Doce');
  assert.equal(cleanGroupName('escolha bebida'), 'Escolha bebida');
  assert.equal(cleanGroupName('Escolha as 2 metades da Primeira Pizza.'), 'Escolha as 2 metades da Primeira Pizza');
  assert.equal(cleanGroupName('deseja adicionar borda?'), 'Deseja adicionar borda?');
});

test('nome da opção: o que a etapa já diz não se repete', () => {
  assert.equal(cleanOptionName('Pizza Broto Doce de Leite', 'pizza1'), 'Doce de Leite');
  assert.equal(cleanOptionName('Pizza Broto Banana', 'pizza1'), 'Banana');
  assert.equal(cleanOptionName('Borda de Catupiry', 'crust'), 'Catupiry');
  assert.equal(cleanOptionName('Borda de Catupiru', 'crust'), 'Catupiry');
  assert.equal(cleanOptionName('BordaCheddar', 'crust'), 'Cheddar');
  assert.equal(cleanOptionName('borda de chocolate preto', 'crust'), 'Chocolate preto');
  assert.equal(cleanOptionName('Sem Borda', 'crust'), 'Sem borda');
  assert.equal(cleanOptionName('sem bebida', 'drink'), 'Sem bebida');
  assert.equal(cleanOptionName('Vedete Guárana', 'drink'), 'Vedete Guaraná');
  assert.equal(cleanOptionName('coca cola zero', 'drink'), 'Coca cola zero');
});

test('nome e descrição do produto sem o preço repetido', () => {
  assert.equal(productDisplayName('Combo Casal 1Pizza grande + 1 Broto Doce + Vedete por R$69,90'), 'Combo Casal 1 Pizza grande + 1 Broto Doce + Vedete');
  assert.equal(productDisplayName('2 Pizzas Tradicionais por 84,90'), '2 Pizzas Tradicionais');
  assert.equal(productDisplayName('Pizza Salgada Broto'), 'Pizza Salgada Broto');
  const casal = item(CASAL);
  assert.doesNotMatch(productDisplayDescription(casal.description), /De R\$/);
  assert.match(productDisplayDescription(casal.description), /oportunidade única\.$/);
  assert.equal(productDisplayDescription(null), '');
  // O corte é o mesmo do cartão: só a frase sai, o que vem depois fica.
  assert.equal(productDisplayDescription('Duas pizzas. De R$ 89,90 por R$ 69,90! Escolha até 4 sabores.'), 'Duas pizzas. Escolha até 4 sabores.');
});

test('preço de antes: campo do cadastro manda; a descrição é reserva; só se for maior', () => {
  assert.deepEqual(priceOffer(item(CASAL)), { wasCents: 8680, saveCents: 1690, percent: 19 });
  assert.deepEqual(priceOffer(item(SUPER)), { wasCents: 14980, saveCents: 2490, percent: 17 });
  assert.deepEqual(priceOffer({ ...item(CASAL), compareAtCents: 9990 }), { wasCents: 9990, saveCents: 3000, percent: 30 });
  assert.equal(priceOffer({ priceCents: 3990, description: 'De R$ 39,90 por R$ 39,90.' }), null);
  assert.equal(priceOffer({ priceCents: 3990, description: 'Sem promoção', compareAtCents: 3000 }), null);
  assert.equal(priceOffer({ priceCents: 0, description: 'De R$ 10,00' }), null);
  // "59.90" com ponto é R$ 59,90 (antes virava R$ 5.990,00).
  assert.equal(priceOffer({ priceCents: 4990, description: 'De R$ 59.90 por R$ 49,90' })?.wasCents, 5990);
  assert.equal(priceOffer({ priceCents: 99900, description: 'De R$ 1.059,90 por R$ 999,00' })?.wasCents, 105990);
});

test('classificação: metades, borda, refrigerante e sabor com foto', () => {
  const casal = item(CASAL);
  assert.deepEqual(casal.modifierGroups.map(groupKind), ['halves', 'crust', 'pizza1', 'drink']);
  assert.deepEqual(item(SUPER).modifierGroups.map(groupKind), ['halves', 'crust', 'halves', 'crust', 'drink']);
  assert.deepEqual(item(CALABRESA).modifierGroups.map(groupKind), ['crust', 'drink']);
  assert.deepEqual(item('e472458f').modifierGroups.map(groupKind).at(-1), 'drink');
  assert.deepEqual(item('6638df56').modifierGroups.map(groupKind).at(-1), 'drink'); // "escolha bebida"
  assert.deepEqual(item('1b5223a9').modifierGroups.map(groupKind), ['pizza1', 'crust']);
});

test('etapas: borda junto da pizza anterior, títulos legíveis', () => {
  const casal = buildSteps(item(CASAL));
  assert.deepEqual(casal.map((step) => [step.kind, step.title, step.extra.length]), [
    ['halves', 'Pizza grande', 1], ['pizza1', 'Broto doce', 0], ['drink', 'Refrigerante', 0],
  ]);
  const duas = buildSteps(item(DUAS));
  assert.deepEqual(duas.map((step) => [step.title, step.extra.length]), [['1ª pizza', 1], ['2ª pizza', 1]]);
  const calabresa = buildSteps(item(CALABRESA));
  assert.deepEqual(calabresa.map((step) => [step.kind, step.title]), [['options', 'Borda'], ['drink', 'Refrigerante']]);
  assert.deepEqual(buildSteps(item('6638df56')).at(-1)!.title, 'Bebida');
  // Nenhum título carrega o sufixo interno nem pílula espremida.
  for (const raw of RAW) for (const step of buildSteps(toItem(raw))) assert.doesNotMatch(step.title, /·|:$/);
});

test('"Sem borda" vem primeiro e já marcada em borda obrigatória; opcional fica vazio', () => {
  const casal = item(CASAL);
  const crust = casal.modifierGroups[1];
  assert.equal(orderedOptions(crust)[0].name, 'Sem Borda');
  const selection = initialSelection(casal, {});
  assert.deepEqual(chosenIds(selection, crust), [optionId(casal, 1, 'Sem Borda')]);
  assert.deepEqual(chosenIds(selection, casal.modifierGroups[0]), []);
  // Opcional ("deseja adicionar borda?" min 0): nada marcado por nós.
  const calabresa = item(CALABRESA);
  assert.deepEqual(initialSelection(calabresa, {}), {});
  assert.equal(orderedOptions(calabresa.modifierGroups[0])[0].name, 'sem borda');
  // "Turbinar" obrigatório com "sem bebida": primeira, mas NÃO marcada (só a
  // borda ganha pré-seleção; a bebida o cliente responde).
  const superItem = item(SUPER);
  assert.equal(orderedOptions(superItem.modifierGroups[4])[0].name, 'sem bebida');
  assert.equal(initialSelection(superItem, {})[optionId(superItem, 4, 'sem bebida')], undefined);
  // Grupo obrigatório "Refrigerante" com "Sem refrigerante" R$ 0: nada marcado.
  const soda: ModifierGroup = {
    ...casal.modifierGroups[1], id: 'g-refri', name: 'Refrigerante',
    options: [
      { id: 'r-sem', name: 'Sem refrigerante', priceCents: 0, available: true },
      { id: 'r-coca', name: 'Coca-Cola 2L', priceCents: 1200, available: true },
    ],
  };
  assert.deepEqual(initialSelection({ modifierGroups: [soda] }, {}), {});
  // Edição: o rascunho manda, nada é trocado.
  const draft = { [optionId(casal, 1, 'Borda de Cheddar')]: 1 };
  assert.deepEqual(chosenIds(initialSelection(casal, draft), crust), [optionId(casal, 1, 'Borda de Cheddar')]);
});

test('começa na primeira etapa que não está pronta', () => {
  const casal = item(CASAL);
  const steps = buildSteps(casal);
  assert.equal(initialStepIndex(steps, groupStates(casal, initialSelection(casal, {}))), 0);
  const calabresa = item(CALABRESA);
  // A borda opcional já está pronta (vazio = sem borda): começa no refrigerante.
  assert.equal(initialStepIndex(buildSteps(calabresa), groupStates(calabresa, {})), 1);
  let selection = initialSelection(casal, {});
  selection = pickOption(selection, casal.modifierGroups[0], optionId(casal, 0, 'Baiana'), true);
  assert.equal(initialStepIndex(steps, groupStates(casal, selection)), 1);
});

test('avança sozinho quando a etapa enche; uma metade só não avança', () => {
  const casal = item(CASAL);
  const steps = buildSteps(casal);
  let selection = initialSelection(casal, {});
  const halves = casal.modifierGroups[0];
  const before = groupStates(casal, selection);
  selection = pickOption(selection, halves, optionId(casal, 0, 'Baiana'), true);
  const one = groupStates(casal, selection);
  assert.equal(autoAdvanceTarget(steps, before, one, 0), -1, 'inteira está pronta, mas a 2ª metade ainda cabe');
  assert.equal(stepComplete(steps[0], one), true);
  assert.deepEqual(stepCta(steps, one, 0, false), { kind: 'next', label: 'Próximo: Broto doce', target: 1 });
  selection = pickOption(selection, halves, optionId(casal, 0, 'Marguerita'), true);
  const two = groupStates(casal, selection);
  assert.equal(autoAdvanceTarget(steps, one, two, 0), 1);
  // A terceira metade substitui a 2ª, sem passar de duas.
  const third = pickOption(selection, halves, optionId(casal, 0, 'Cala Catu'), true);
  assert.deepEqual(chosenIds(third, halves), [optionId(casal, 0, 'Baiana'), optionId(casal, 0, 'Cala Catu')]);
  // Broto doce (escolha única) avança para o refrigerante.
  const afterBroto = pickOption(selection, casal.modifierGroups[2], optionId(casal, 2, 'Pizza Broto Banana'));
  assert.equal(autoAdvanceTarget(steps, two, groupStates(casal, afterBroto), 1), 2);
  assert.equal(stepStatus(steps[1], afterBroto), 'Banana');
  assert.equal(stepStatus(steps[0], afterBroto), 'Baiana + Marguerita');
  assert.equal(stepStatus(steps[2], afterBroto), 'Escolher');
  // Última: refrigerante fecha tudo → "Adicionar à sacola".
  const done = pickOption(afterBroto, casal.modifierGroups[3], optionId(casal, 3, 'Vedete Taubaina'));
  const doneStates = groupStates(casal, done);
  assert.equal(autoAdvanceTarget(steps, groupStates(casal, afterBroto), doneStates, 2), -1);
  assert.deepEqual(stepCta(steps, doneStates, 2, false), { kind: 'add', label: 'Adicionar à sacola' });
  assert.deepEqual(stepCta(steps, doneStates, 2, true), { kind: 'add', label: 'Atualizar' });
});

test('próxima incompleta dá a volta e o CTA espera quando a etapa atual falta', () => {
  const duas = item(DUAS);
  const steps = buildSteps(duas);
  let selection = initialSelection(duas, {});
  selection = pickOption(selection, duas.modifierGroups[2], optionId(duas, 2, 'Bauru'), true);
  const states = groupStates(duas, selection);
  assert.equal(nextIncompleteStep(steps, states, 1), 0);
  assert.deepEqual(stepCta(steps, states, 1, false), { kind: 'next', label: 'Próximo: 1ª pizza', target: 0 });
  assert.deepEqual(stepCta(steps, states, 0, false), { kind: 'wait', label: 'Escolha 1 ou 2 sabores' });
});

test('escolha única obrigatória não desmarca; opcional desmarca; esgotada não entra', () => {
  const meia = item(MEIA);
  const crust = meia.modifierGroups[0];
  const coke = meia.modifierGroups[1];
  let selection = initialSelection(meia, {});
  const none = optionId(meia, 0, 'sem borda');
  assert.equal(selection[none], 1);
  assert.deepEqual(pickOption(selection, crust, none), selection);
  selection = pickOption(selection, coke, optionId(meia, 1, 'coca cola zero'));
  assert.equal(chosenIds(selection, coke).length, 1);
  selection = pickOption(selection, coke, optionId(meia, 1, 'coca cola zero'));
  assert.equal(chosenIds(selection, coke).length, 0);
  const soldOut: ModifierGroup = { ...coke, options: coke.options.map((option) => ({ ...option, available: false })) };
  assert.deepEqual(pickOption({}, soldOut, coke.options[0].id), {});
});

test('o item da sacola é o MESMO da tela antiga para as mesmas escolhas', () => {
  const casal = item(CASAL);
  const [halves, crust, broto, soda] = casal.modifierGroups;
  const taps: Array<[ModifierGroup, string]> = [
    [halves, 'Baiana'], [halves, 'Marguerita'], [crust, 'Borda de Catupiru'], [broto, 'Pizza Broto Doce de Leite'], [soda, 'Vedete Guárana'],
  ];
  let old: Selection = {};
  let next = initialSelection(casal, {});
  for (const [group, name] of taps) {
    const id = group.options.find((option) => option.name === name)!.id;
    old = toggleOption(old, group, id, group.maxSelected === 1 ? 'single' : 'multi');
    next = pickOption(next, group, id, group === halves);
  }
  const sort = (choices: ReturnType<typeof toChoices>) => [...choices].sort((a, b) => a.modifierId.localeCompare(b.modifierId));
  assert.deepEqual(sort(toChoices(next)), sort(toChoices(old)));
  assert.equal(configuredUnitCents(casal, next), 6990 + 1200);
  assert.equal(lineTotalCents(casal, next, 2), 2 * (6990 + 1200));
  // "Sem borda" pré-marcada é a mesma escolha que o cliente faria tocando nela.
  let oldNone: Selection = {};
  for (const [group, name] of [[halves, 'Bauru'], [crust, 'Sem Borda'], [broto, 'Pizza Broto Banana'], [soda, 'Vedete Taubaina']] as Array<[ModifierGroup, string]>) {
    oldNone = toggleOption(oldNone, group, group.options.find((option) => option.name === name)!.id, group.maxSelected === 1 ? 'single' : 'multi');
  }
  let newNone = initialSelection(casal, {});
  for (const [group, name] of [[halves, 'Bauru'], [broto, 'Pizza Broto Banana'], [soda, 'Vedete Taubaina']] as Array<[ModifierGroup, string]>) {
    newNone = pickOption(newNone, group, group.options.find((option) => option.name === name)!.id, group === halves);
  }
  assert.deepEqual(sort(toChoices(newNone)), sort(toChoices(oldNone)));
});

test('preço total com o refrigerante que soma', () => {
  const superItem = item(SUPER);
  let selection = initialSelection(superItem, {});
  selection = pickOption(selection, superItem.modifierGroups[4], optionId(superItem, 4, 'Coca cola 2l'));
  selection = pickOption(selection, superItem.modifierGroups[1], optionId(superItem, 1, 'Borda Cheddar'));
  assert.equal(lineTotalCents(superItem, selection, 1), 12490 + 1000 + 1200);
});

test('grade harmônica: nunca 1 ou 2 sozinhos na última linha', () => {
  assert.deepEqual(harmonySpans(1, 3), [6]);
  assert.deepEqual(harmonySpans(2, 3), [3, 3]);
  assert.deepEqual(harmonySpans(3, 3), [2, 2, 2]);
  assert.deepEqual(harmonySpans(4, 3), [3, 3, 3, 3]);
  assert.deepEqual(harmonySpans(5, 3), [2, 2, 2, 3, 3]);
  assert.deepEqual(harmonySpans(7, 3), [2, 2, 2, 3, 3, 3, 3]);
  assert.deepEqual(harmonySpans(2, 2), [3, 3]);
  assert.deepEqual(harmonySpans(3, 2), [2, 2, 2]);
  assert.deepEqual(harmonySpans(5, 2), [3, 3, 2, 2, 2]);
  for (let count = 1; count <= 40; count += 1) {
    for (const per of [2, 3] as const) {
      const spans = harmonySpans(count, per);
      assert.equal(spans.length, count);
      // Linhas fechadas em 6 colunas, a última com pelo menos 2 itens (ou a única).
      const rows: number[][] = [];
      let row: number[] = []; let used = 0;
      for (const span of spans) { row.push(span); used += span; if (used === 6) { rows.push(row); row = []; used = 0; } }
      assert.equal(used, 0, `${count}/${per}: linha aberta`);
      if (rows.length > 1) assert.ok(rows.at(-1)!.length >= 2, `${count}/${per}: item sozinho`);
    }
  }
});
