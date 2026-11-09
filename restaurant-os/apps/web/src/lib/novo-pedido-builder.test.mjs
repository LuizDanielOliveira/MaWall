import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * NOVO PEDIDO: A MONTAGEM DO ITEM (W0, 08/11/2026).
 *
 * Minimo e maximo ao vivo, 1..10 por opcao, pizza cobrando o sabor mais caro
 * vezes o tamanho (#512, a MESMA conta de `modifiers.utils` e do servidor),
 * o mesmo sabor nas duas metades recusado, borda somando.
 */
const builder = loadComponent("features/novo-pedido/model/builder-model.ts", {
  "../../../i18n": { default: { t: (key) => key } },
});

const option = (id, priceCents = 0, extra = {}) => ({ id, name: id, priceCents, isActive: true, ...extra });
const group = (id, modifiers, extra = {}) => ({
  id,
  name: id,
  isActive: true,
  isRequired: false,
  minSelected: 0,
  maxSelected: 1,
  pricingMode: "ADDITIVE",
  builderRole: "STANDARD",
  modifiers,
  ...extra,
});

const ponto = group("ponto", [option("mal"), option("aoponto"), option("bem")], { isRequired: true, minSelected: 1 });
const adicionais = group("adic", [option("bacon", 600), option("cheddar", 400)], { maxSelected: 3 });
const tirar = group("tirar", [option("s-cebola"), option("s-picles"), option("s-tomate")], { maxSelected: 2 });

test("o estilo do grupo: radio, varias de uma vez, ou com quantidade", () => {
  assert.equal(builder.groupStyle(ponto), "radio");
  assert.equal(builder.groupStyle(adicionais), "stepper");
  assert.equal(builder.groupStyle(tirar), "toggle");
  assert.equal(builder.groupStyle(group("sabores", [option("a", 1)], { maxSelected: 2, pricingMode: "MAX_OF_SELECTED" })), "toggle");
});

test("obrigatorio primeiro, como o servidor pede", () => {
  const product = { modifierGroups: [{ modifierGroup: tirar }, { modifierGroup: ponto }, { modifierGroup: { ...adicionais, isActive: false } }] };
  assert.deepEqual(builder.builderGroups(product).map((item) => item.id), ["ponto", "tirar"]);
});

test("radio obrigatorio nao desmarca; trocar e um toque", () => {
  let picks = builder.pickOption({}, ponto, "mal").picks;
  picks = builder.pickOption(picks, ponto, "mal").picks;
  assert.deepEqual(picks.ponto, { mal: 1 });
  picks = builder.pickOption(picks, ponto, "aoponto").picks;
  assert.deepEqual(picks.ponto, { aoponto: 1 });
});

test("maximo ao vivo: o toque a mais nao entra e avisa", () => {
  let picks = {};
  picks = builder.pickOption(picks, tirar, "s-cebola").picks;
  picks = builder.pickOption(picks, tirar, "s-picles").picks;
  const third = builder.pickOption(picks, tirar, "s-tomate");
  assert.equal(third.hint, "max");
  assert.deepEqual(third.picks.tirar, { "s-cebola": 1, "s-picles": 1 });
});

test("quantidade por opcao: ate 10, e o teto do grupo vale para a soma", () => {
  const big = group("molho", [option("barbecue", 100)], { maxSelected: 50 });
  let picks = {};
  for (let i = 0; i < 12; i += 1) picks = builder.pickOption(picks, big, "barbecue", 1).picks;
  assert.equal(picks.molho.barbecue, 10);
  picks = builder.pickOption({}, adicionais, "bacon", 1).picks;
  picks = builder.pickOption(picks, adicionais, "bacon", 1).picks;
  picks = builder.pickOption(picks, adicionais, "cheddar", 1).picks;
  assert.equal(builder.pickOption(picks, adicionais, "cheddar", 1).hint, "max");
  picks = builder.pickOption(picks, adicionais, "bacon", -1).picks;
  assert.deepEqual(picks.adic, { bacon: 1, cheddar: 1 });
});

test("o que falta e o primeiro grupo obrigatorio vazio", () => {
  const lack = builder.buildMissing([ponto, tirar], {}, null, null);
  assert.equal(lack.kind, "group");
  assert.equal(lack.group.id, "ponto");
  assert.equal(builder.buildMissing([ponto, tirar], { ponto: { bem: 1 } }, null, null), null);
});

/* ------------------------------- pizza ------------------------------- */

const tamanho = group(
  "tamanho",
  [option("broto", 0, { priceMultiplierBps: 6000 }), option("grande", 0, { priceMultiplierBps: 10000 })],
  { builderRole: "SIZE", isRequired: true, minSelected: 1, maxSelected: 1 },
);
const sabores = group(
  "sabores",
  [option("calabresa", 5400), option("4queijos", 4900), option("atum", 5300, { isActive: false })],
  { builderRole: "HALVES", pricingMode: "MAX_OF_SELECTED", isRequired: true, minSelected: 1, maxSelected: 2 },
);
const borda = group("borda", [option("catupiry", 800), option("cheddar", 800)], { maxSelected: 1 });
const pizza = {
  id: "pz",
  name: "Pizza salgada",
  priceCents: 0,
  builderKind: "HALF_AND_HALF",
  modifierGroups: [{ modifierGroup: tamanho }, { modifierGroup: sabores }, { modifierGroup: borda }],
};

test("pizza de verdade: HALVES + SIZE validos, a borda fica nos outros grupos", () => {
  const groups = builder.pizzaGroups(pizza);
  assert.equal(groups.halves.id, "sabores");
  assert.equal(groups.size.id, "tamanho");
  assert.deepEqual(groups.others.map((item) => item.id), ["borda"]);
  const start = builder.newPizza(groups);
  assert.equal(start.sizeId, "grande", "abre no tamanho-base da casa");
});

test("meio a meio: o mesmo sabor nas duas metades e recusado; o 3o pede trocar uma metade", () => {
  let state = builder.setHalf(builder.newPizza(builder.pizzaGroups(pizza)).state, "meio");
  state = builder.pickFlavor(state, { id: "calabresa", isActive: true }).state;
  assert.equal(builder.pickFlavor(state, { id: "calabresa", isActive: true }).hint, "same");
  state = builder.pickFlavor(state, { id: "4queijos", isActive: true }).state;
  assert.deepEqual(state.flavors, ["calabresa", "4queijos"]);
  assert.equal(state.active, null);
  assert.equal(builder.pickFlavor(state, { id: "atum", isActive: true }).hint, "max2");
  assert.equal(builder.pickFlavor(state, { id: "atum", isActive: false }).hint, "paused");
});

test("#512: cobra o sabor mais caro vezes o tamanho, e a borda soma", () => {
  const groups = builder.builderGroups(pizza);
  const pick = (...ids) => ids.map((modifierId) => ({ modifierId, quantity: 1 }));
  assert.equal(builder.unitPrice(pizza, groups, pick("grande", "calabresa", "4queijos")), 5400);
  assert.equal(builder.unitPrice(pizza, groups, pick("broto", "calabresa", "4queijos")), 3240);
  assert.equal(builder.unitPrice(pizza, groups, pick("grande", "4queijos", "catupiry")), 5700);
});

test("o 'a partir de' da pizza (e o valor do ladrilho): sabor ativo mais barato no menor tamanho", () => {
  const groups = builder.builderGroups(pizza);
  // 4 queijos (49,00) na broto (60%) = 29,40; o atum pausado nao entra.
  assert.equal(builder.minPizzaPrice(pizza, groups, builder.pizzaGroups(pizza)), 2940);
});

test("as escolhas saem ordenadas (a ordem nao e identidade) e a frase sai na ordem da tela", () => {
  const groups = builder.builderGroups(pizza);
  const pz = builder.pizzaGroups(pizza);
  let state = builder.setHalf(builder.newPizza(pz).state, "meio");
  state = builder.pickFlavor(state, { id: "calabresa", isActive: true }).state;
  state = builder.pickFlavor(state, { id: "4queijos", isActive: true }).state;
  const choices = builder.choicesOf({ borda: { catupiry: 1 } }, state, "grande");
  assert.deepEqual(choices.map((choice) => choice.modifierId), ["4queijos", "calabresa", "catupiry", "grande"]);
  assert.equal(
    builder.describeChoices(groups, choices, state, { half: "1/2", whole: "Inteira" }),
    "grande · 1/2 calabresa · 1/2 4queijos · catupiry",
  );
  const back = builder.pizzaFromChoices(pz, choices);
  assert.equal(back.state.half, "meio");
  assert.equal(back.sizeId, "grande");
});

test("grupo obrigatorio sem opcao ativa e apontado (o servidor recusa sempre)", () => {
  const dead = group("ponto", [option("mal", 0, { isActive: false })], { isRequired: true, minSelected: 1 });
  assert.deepEqual(builder.blockedGroups([dead, tirar]).map((item) => item.id), ["ponto"]);
});
