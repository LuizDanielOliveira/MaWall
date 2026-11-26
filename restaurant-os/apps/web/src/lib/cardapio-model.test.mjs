import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * CARDAPIO NOVO, ONDA 1: AS REGRAS PURAS contra expectativas escritas a mao.
 * Completude (preco, ou o preco do sabor, descricao e foto), fora de venda
 * (qualquer estado diferente de SELLING), lista agrupada na ordem da vitrine,
 * filtros sem acento e o recorte pela loja (null = todas, "none" = principal).
 */
registerTsxHooks();

const { missingOf } = await import("../features/cardapio/model/completude.ts");
const { blockReasonOf, fromPriceOf, isOffSale, priceGroupOf, saleStates } = await import(
  "../features/cardapio/model/venda.ts"
);
const { compareShowcase, groupByCategory } = await import("../features/cardapio/model/agrupar.ts");
const { countByStatus, filterProducts, normalizeText, NO_FILTERS } = await import(
  "../features/cardapio/model/filtros.ts"
);
const { scopeCategories, scopeProducts, storesOfCategory } = await import("../features/cardapio/model/lojas.ts");
const { placeByKey, placeFromSearch, searchWithPlace } = await import("../features/cardapio/model/lugares.ts");
const { sortShowcase } = await import("../components/menu/menu.showcase.js");

const station = { id: "st1", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 1 };

function category(overrides = {}) {
  return { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [], mainStoreHidden: false, ...overrides };
}

function product(overrides = {}) {
  const base = {
    id: "p1",
    name: "Calabresa",
    type: "SIMPLE",
    sku: "X1",
    description: "Molho e calabresa",
    imageUrl: "https://img/x.jpg",
    priceCents: 4990,
    costCents: 1000,
    effectiveCostCents: 1000,
    preparationTimeMinutes: 20,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    categoryId: "c1",
    category: category(),
    kitchenStationId: "st1",
    kitchenStation: station,
    modifierGroups: [],
  };
  return { ...base, ...overrides };
}

function group(overrides = {}) {
  return {
    id: "g1",
    name: "Sabores",
    builderRole: "HALVES",
    isActive: true,
    isRequired: true,
    minSelected: 1,
    maxSelected: 2,
    modifiers: [
      { id: "m1", name: "Calabresa", priceCents: 5990, isActive: true },
      { id: "m2", name: "Portuguesa", priceCents: 6490, isActive: true },
      { id: "m3", name: "Atum", priceCents: 4990, isActive: false },
    ],
    ...overrides,
  };
}

const link = (id) => ({ modifierGroupId: id, modifierGroup: { id } });

test("completude: falta preco, descricao e foto, nessa ordem", () => {
  assert.deepEqual(missingOf(product(), null), []);
  assert.deepEqual(missingOf(product({ priceCents: 0, description: "  ", imageUrl: null }), null), [
    "price",
    "description",
    "photo",
  ]);
  // O preco que vem do sabor conta como preco.
  assert.deepEqual(missingOf(product({ priceCents: 0 }), 5990), []);
});

test("grupo que da o preco: metades obrigatorias com todas as opcoes ativas pagas", () => {
  const groups = new Map([["g1", group()]]);
  const pizza = product({ priceCents: 0, modifierGroups: [link("g1")] });
  assert.equal(priceGroupOf(pizza, groups)?.id, "g1");
  // "A partir de" = o menor preco entre as opcoes ATIVAS (a inativa de 49,90 nao conta).
  assert.equal(fromPriceOf(pizza, groups), 5990);
  // Produto com preco proprio nao tem "a partir de".
  assert.equal(fromPriceOf(product({ modifierGroups: [link("g1")] }), groups), null);
});

test("grupo que da o preco: Massa e borda (opcao gratis ou opcional) fica de fora", () => {
  const borda = group({
    id: "g2",
    name: "Massa e borda",
    builderRole: "STANDARD",
    maxSelected: 1,
    modifiers: [
      { id: "b1", name: "Tradicional", priceCents: 0, isActive: true },
      { id: "b2", name: "Catupiry", priceCents: 900, isActive: true },
    ],
  });
  const opcional = group({ id: "g3", isRequired: false, minSelected: 0 });
  const varios = group({ id: "g4", builderRole: "STANDARD", maxSelected: 3 });
  const groups = new Map([
    ["g2", borda],
    ["g3", opcional],
    ["g4", varios],
  ]);
  for (const id of ["g2", "g3", "g4"]) {
    assert.equal(priceGroupOf(product({ priceCents: 0, modifierGroups: [link(id)] }), groups), null, id);
  }
  // Escolha unica obrigatoria (o caso real das "Pequenas") da o preco.
  const pequena = group({ id: "g5", builderRole: "STANDARD", maxSelected: 1 });
  assert.equal(
    priceGroupOf(product({ priceCents: 0, modifierGroups: [link("g5")] }), new Map([["g5", pequena]]))?.id,
    "g5",
  );
});

test("fora de venda: pausado, fora do cardapio e bloqueado; o motivo do bloqueio", () => {
  const items = [
    product({ id: "sell" }),
    product({ id: "pause", isAvailable: false }),
    product({ id: "gone", isActive: false, isAvailable: false }),
    product({ id: "cat", category: category({ isActive: false, name: "Bebidas" }) }),
  ];
  const states = saleStates(items, [], [station]);
  assert.equal(isOffSale(states.get("sell")), false);
  assert.equal(isOffSale(states.get("pause")), true);
  assert.equal(isOffSale(states.get("gone")), true);
  assert.equal(isOffSale(states.get("cat")), true);
  assert.equal(isOffSale(undefined), true);
  assert.deepEqual(blockReasonOf(states.get("cat")), {
    key: "cardapio.reason.categoryOff",
    params: { name: "Bebidas" },
  });
  // Fora do cardapio nao vira frase de bloqueio: a linha ja mostra a etiqueta.
  assert.equal(blockReasonOf(states.get("gone")), null);
  assert.equal(blockReasonOf(states.get("pause")), null);
  const offStation = saleStates([product({ id: "st" })], [], [{ ...station, isActive: false }]);
  assert.equal(blockReasonOf(offStation.get("st"))?.key, "cardapio.reason.stationOff");
});

test("agrupado: categorias por sortOrder, produtos na ordem da vitrine, sem categoria no fim", () => {
  const categories = [
    category({ id: "b", name: "Bebidas", sortOrder: 2 }),
    category({ id: "a", name: "Pizzas", sortOrder: 1 }),
    category({ id: "z", name: "Vazia", sortOrder: 0 }),
  ];
  const items = [
    product({ id: "1", name: "Suco", categoryId: "b", sortOrder: 0 }),
    product({ id: "2", name: "Agua", categoryId: "b", sortOrder: 0 }),
    product({ id: "3", name: "Mussarela", categoryId: "a", sortOrder: 2 }),
    product({ id: "4", name: "Calabresa", categoryId: "a", sortOrder: 1 }),
    product({ id: "5", name: "Brinde", categoryId: null, category: null }),
    product({ id: "6", name: "Orfa", categoryId: "sumiu" }),
  ];
  const groups = groupByCategory(items, categories);
  assert.deepEqual(
    groups.map((entry) => [entry.category?.id ?? null, entry.products.map((item) => item.id)]),
    [
      ["a", ["4", "3"]],
      ["b", ["2", "1"]],
      [null, ["5", "6"]],
    ],
  );
  // A cor segue a posicao na lista inteira (a vazia, primeira, fica com o tom 1).
  assert.deepEqual(
    groups.map((entry) => entry.tone),
    [2, 3, 0],
  );
});

test("a ordem da vitrine copiada bate com a do Cardapio de antes (bytes, nao alfabeto)", () => {
  const items = [
    { sortOrder: 0, name: "Zuppa" },
    { sortOrder: 0, name: "Água com gás" },
    { sortOrder: 0, name: "Agua" },
    { sortOrder: -1, name: "Primeiro" },
  ];
  assert.deepEqual(
    [...items].sort(compareShowcase).map((item) => item.name),
    sortShowcase(items).map((item) => item.name),
  );
  assert.equal([...items].sort(compareShowcase).at(-1).name, "Água com gás");
});

test("filtros: busca sem acento nem maiuscula, categoria e situacao", () => {
  assert.equal(normalizeText("  Pão   de  Queijo "), "pao de queijo");
  const items = [
    product({ id: "1", name: "Pão de queijo", categoryId: "a" }),
    product({ id: "2", name: "Açaí", categoryId: "b" }),
    product({ id: "3", name: "Pastel", categoryId: "a" }),
  ];
  const facts = (item) => ({ off: item.id === "3", missing: item.id !== "1" });
  const ids = (filters) => filterProducts(items, { ...NO_FILTERS, ...filters }, facts).map((item) => item.id);
  assert.deepEqual(ids({ query: "PAO" }), ["1"]);
  assert.deepEqual(ids({ query: "acai" }), ["2"]);
  assert.deepEqual(ids({ categoryId: "a" }), ["1", "3"]);
  assert.deepEqual(ids({ status: "off" }), ["3"]);
  assert.deepEqual(ids({ status: "missing" }), ["2", "3"]);
  assert.deepEqual(ids({ status: "missing", categoryId: "a", query: "pas" }), ["3"]);
  assert.deepEqual(countByStatus(items, facts), { all: 3, off: 1, missing: 2 });
});

test("recorte pela loja: todas (null), a principal ('none') e a marca", () => {
  const shared = category({ id: "s", brands: [{ brandId: "sushi" }] });
  const hidden = category({ id: "h", brands: [{ brandId: "sushi" }], mainStoreHidden: true });
  const own = category({ id: "o", brands: [] });
  const items = [
    product({ id: "ps", categoryId: "s", category: shared }),
    product({ id: "ph", categoryId: "h", category: hidden }),
    product({ id: "po", categoryId: "o", category: own }),
    product({ id: "pn", categoryId: null, category: null }),
  ];
  const ids = (brandId) => scopeProducts(items, brandId).map((item) => item.id);
  assert.deepEqual(ids(null), ["ps", "ph", "po", "pn"]);
  assert.deepEqual(ids("none"), ["ps", "po", "pn"]);
  assert.deepEqual(ids("sushi"), ["ps", "ph"]);
  assert.deepEqual(
    scopeCategories([shared, hidden, own], "sushi").map((item) => item.id),
    ["s", "h"],
  );
  const brands = [{ id: "sushi" }, { id: "burger" }];
  assert.deepEqual(storesOfCategory(shared, brands), ["none", "sushi"]);
  assert.deepEqual(storesOfCategory(hidden, brands), ["sushi"]);
});

test("lugar na URL: ?tab=production abre Producao; Hoje e o padrao; setas dao a volta", () => {
  assert.equal(placeFromSearch("?tab=production"), "producao");
  assert.equal(placeFromSearch("?tab=categorias"), "categorias");
  assert.equal(placeFromSearch("?tab=produtos"), "produtos");
  assert.equal(placeFromSearch("?tab=qualquer"), "hoje");
  assert.equal(placeFromSearch(""), "hoje");
  assert.equal(searchWithPlace("?x=1", "producao"), "?x=1&tab=production");
  assert.equal(searchWithPlace("?tab=pizza", "hoje"), "");
  assert.equal(searchWithPlace("", "produtos"), "?tab=produtos");
  assert.equal(placeByKey("producao", "ArrowRight"), "hoje");
  assert.equal(placeByKey("hoje", "ArrowLeft"), "producao");
  assert.equal(placeByKey("pizza", "Home"), "hoje");
  assert.equal(placeByKey("pizza", "End"), "producao");
  assert.equal(placeByKey("pizza", "Enter"), null);
});

test("o periodo de Mais vendidos vai em DIA da filial, nunca com hora (a rota recusa data com hora)", async () => {
  const { topSoldRange, TOP_SOLD_DAYS } = await import("../features/cardapio/model/hoje.ts");
  const dayKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const now = new Date(2026, 10, 19, 23, 40, 0);
  const range = topSoldRange(now, dayKey);
  assert.match(range.from, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(range.to, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(range.to, "2026-11-19");
  assert.equal(range.from, dayKey(new Date(now.getTime() - TOP_SOLD_DAYS * 24 * 60 * 60 * 1000)));
});

test("tempo de preparo de costume: o mais comum da categoria; sem ela, o da loja; empate fica com o maior", async () => {
  const { typicalPrepTime, draftOf } = await import("../features/cardapio/model/product-payload.ts");
  const list = [
    { categoryId: "pizzas", preparationTimeMinutes: 25 },
    { categoryId: "pizzas", preparationTimeMinutes: 25 },
    { categoryId: "pizzas", preparationTimeMinutes: 30 },
    { categoryId: "bebidas", preparationTimeMinutes: 2 },
    { categoryId: "bebidas", preparationTimeMinutes: 5 },
    { categoryId: "doces", preparationTimeMinutes: null },
  ];
  assert.equal(typicalPrepTime(list, "pizzas"), "25");
  assert.equal(typicalPrepTime(list, "bebidas"), "5", "empate: o maior, para nao prometer tempo de menos");
  assert.equal(typicalPrepTime(list, "doces"), "25", "categoria sem tempo: o da loja");
  assert.equal(typicalPrepTime(list, ""), "25", "sem categoria: o da loja");
  assert.equal(typicalPrepTime([], "pizzas"), "", "loja sem produto: em branco, a pagina pede");
  assert.equal(typicalPrepTime([{ categoryId: "x", preparationTimeMinutes: 0 }], "x"), "", "zero nao e tempo");
  // So o produto NOVO recebe o costume; um produto que existe sem tempo continua em branco.
  assert.equal(draftOf(null, { defaultPrepTime: "25" }).prepTime, "25");
  assert.equal(draftOf({ name: "Antigo", preparationTimeMinutes: null }, { defaultPrepTime: "25" }).prepTime, "");
});
