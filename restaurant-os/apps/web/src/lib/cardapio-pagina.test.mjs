import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * AS CONTAS DO CARDAPIO EM UMA PAGINA (27/11/2026), sem tela: o que cada
 * secao mostra, o que a busca acha (nome, descricao e SABOR), o resumo do
 * topo, a lista curta de sabores, a frase da regra do grupo, a ordem nova ao
 * subir ou descer um produto, e o contrario de uma mudanca de campo solto.
 */
registerTsxHooks();

const { FLAVORS_SHORT, NO_CATEGORY_KEY, flavorHitsOf, movedOrder, pageSections, ruleOf, shownFlavors, summaryOf } = await import(
  "../features/cardapio/pagina/modelo.ts"
);
const { labelOf } = await import("../features/cardapio/model/historico.ts");
const { changeOfInverse, driftOf, inverseOf } = await import("../features/cardapio/model/inversas.ts");

const pizzas = { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true };
const bebidas = { id: "c2", name: "Bebidas", sortOrder: 2, isActive: true };
const vazia = { id: "c3", name: "Sobremesas", sortOrder: 3, isActive: true };

const sabores = {
  id: "g1",
  name: "Sabores",
  isActive: true,
  isRequired: true,
  minSelected: 1,
  maxSelected: 2,
  builderRole: "HALVES",
  modifiers: [
    { id: "o1", name: "Calabresa", description: "Mussarela e cebola", priceCents: 5000, isActive: true, sortOrder: 2 },
    { id: "o2", name: "Atum", description: null, priceCents: 5500, isActive: true, sortOrder: 1 },
    { id: "o3", name: "Calabresa com catupiry", description: null, priceCents: 6000, isActive: false, sortOrder: 3 },
  ],
};
const groupsById = new Map([[sabores.id, sabores]]);

function product(overrides) {
  return {
    description: "Boa",
    imageUrl: "/x.jpg",
    priceCents: 1000,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    modifierGroups: [],
    ...overrides,
  };
}

const PRODUCTS = [
  product({ id: "p2", name: "Suco", categoryId: "c2", sortOrder: 2, isAvailable: false }),
  product({ id: "p1", name: "Pizza Grande", categoryId: "c1", priceCents: 0, modifierGroups: [{ modifierGroupId: "g1", sortOrder: 0 }] }),
  product({ id: "p3", name: "Agua", categoryId: "c2", sortOrder: 1, description: null }),
  product({ id: "p4", name: "Bolo", categoryId: "c2", sortOrder: 3, isActive: false, isAvailable: false }),
  product({ id: "p5", name: "Solto", categoryId: null }),
];
const views = new Map(PRODUCTS.map((item) => [item.id, { missing: item.description ? [] : ["description"] }]));
const base = { products: PRODUCTS, categories: [bebidas, vazia, pizzas], views, groupsById, filter: "all", query: "" };

const idsOf = (sections) => sections.map((section) => `${section.key}:${section.rows.map((row) => row.product.id).join(",")}`);

test("secoes na ordem da vitrine; a categoria vazia aparece; quem saiu do cardapio nao", () => {
  const sections = pageSections(base);
  assert.deepEqual(idsOf(sections), ["c1:p1", "c2:p3,p2", "c3:", `${NO_CATEGORY_KEY}:p5`]);
  const drinks = sections[1];
  assert.equal(drinks.total, 2, "o total nao conta quem esta fora do cardapio");
  assert.equal(drinks.paused, 1);
});

test("filtros: pausados, falta completar e fora do cardapio; filtrando, a secao sem linha some", () => {
  assert.deepEqual(idsOf(pageSections({ ...base, filter: "paused" })), ["c2:p2"]);
  assert.deepEqual(idsOf(pageSections({ ...base, filter: "missing" })), ["c2:p3"]);
  assert.deepEqual(idsOf(pageSections({ ...base, filter: "removed" })), ["c2:p4"]);
});

test("a busca acha por nome, por descricao e por SABOR (sem acento, sem caixa)", () => {
  assert.deepEqual(idsOf(pageSections({ ...base, query: "ÁGUA" })), ["c2:p3"]);
  const byFlavor = pageSections({ ...base, query: "calabresa" });
  assert.deepEqual(idsOf(byFlavor), ["c1:p1"]);
  assert.deepEqual(byFlavor[0].rows[0].flavorHits, ["Calabresa", "Calabresa com catupiry"]);
  // Bateu no nome: nao lista sabor.
  assert.deepEqual(pageSections({ ...base, query: "pizza" })[0].rows[0].flavorHits, []);
  assert.deepEqual(flavorHitsOf(PRODUCTS[0], "calabresa", groupsById), [], "produto sem grupo de sabor");
  assert.deepEqual(idsOf(pageSections({ ...base, query: "zzz" })), []);
});

test("resumo do topo: no cardapio, vendendo, pausados, incompletos e fora", () => {
  assert.deepEqual(summaryOf(PRODUCTS, views), { total: 4, selling: 3, paused: 1, missing: 1, removed: 1 });
});

test("sabores: os 6 primeiros na ordem do grupo; a busca mostra todos os que batem", () => {
  const many = Array.from({ length: 9 }, (_, index) => ({ name: `Sabor ${index}`, sortOrder: 9 - index }));
  const short = shownFlavors(many, "", false);
  assert.equal(short.list.length, FLAVORS_SHORT);
  assert.equal(short.matched, 9);
  assert.equal(short.list[0].name, "Sabor 8", "ordem do grupo (sortOrder)");
  assert.equal(shownFlavors(many, "", true).list.length, 9);
  const found = shownFlavors(sabores.modifiers, "cebola", false);
  assert.deepEqual(found.list.map((option) => option.name), ["Calabresa"], "acha pelo ingrediente");
});

test("a regra do grupo vira frase: opcional, exata ou de-ate", () => {
  assert.deepEqual(ruleOf({ minSelected: 0, maxSelected: 3 }), { key: "cardapio.pagina.rule.optional", params: { min: 0, max: 3, count: 3 } });
  assert.equal(ruleOf({ minSelected: 1, maxSelected: 1 }).key, "cardapio.pagina.rule.exact");
  assert.equal(ruleOf({ minSelected: 1, maxSelected: 2 }).key, "cardapio.pagina.rule.range");
  assert.equal(ruleOf({ minSelected: 0, maxSelected: 0 }).params.max, 1, "maximo nunca abaixo de 1 na frase");
});

test("subir ou descer troca com o vizinho VISIVEL e manda a categoria inteira (inativos juntos)", () => {
  const all = [
    { id: "a", name: "A", sortOrder: 1 },
    { id: "x", name: "X", sortOrder: 2 },
    { id: "b", name: "B", sortOrder: 3 },
    { id: "c", name: "C", sortOrder: 4 },
  ];
  // "x" esta fora do cardapio: a tela mostra a, b, c.
  assert.deepEqual(movedOrder(all, ["a", "b", "c"], "b", -1), ["b", "a", "x", "c"]);
  assert.deepEqual(movedOrder(all, ["a", "b", "c"], "b", 1), ["a", "x", "c", "b"]);
  assert.equal(movedOrder(all, ["a", "b", "c"], "a", -1), null, "o primeiro nao sobe");
  assert.equal(movedOrder(all, ["a", "b", "c"], "c", 1), null, "o ultimo nao desce");
});

test("campo solto (nome, tempo, preco de antes): frase pronta, contrario por PATCH e recusa se mudou", () => {
  const entry = {
    kind: "field",
    productName: "Suco",
    before: { name: "Suco", compareAtCents: null },
    after: { name: "Suco de Uva", compareAtCents: 1500 },
    label: { key: "cardapio.pagina.history.name", params: { from: "Suco", to: "Suco de Uva" } },
  };
  assert.deepEqual(labelOf(entry, String), entry.label);
  const inverse = inverseOf(entry);
  assert.deepEqual(inverse, { route: "patch", body: { name: "Suco", compareAtCents: null } });
  assert.deepEqual(changeOfInverse(inverse), { name: "Suco", compareAtCents: null });
  assert.equal(driftOf(entry, { name: "Suco de Uva", compareAtCents: 1500 }), false);
  assert.equal(driftOf(entry, { name: "Outro nome", compareAtCents: 1500 }), true, "alguem mudou o nome depois");
});
