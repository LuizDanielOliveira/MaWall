import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * NOVO PEDIDO: O CARDAPIO (W0, 08/11/2026).
 *
 * Busca sem acento ("agua" acha "Agua sem Gas"), quantidade na frente
 * ("3 coca"), pausado riscado no FIM (e no lugar, quando acabou no meio do
 * envio: B5), categoria inativa nao vende, e a marca do pedido (#500).
 */
const catalog = loadComponent("features/novo-pedido/model/catalog-model.ts");

const cat = (id, name, sortOrder, extra = {}) => ({ id, name, sortOrder, isActive: true, brands: [], ...extra });
const LANCHES = cat("lanches", "Lanches", 1, { brands: [{ brandId: "burger" }] });
const BEBIDAS = cat("bebidas", "Bebidas", 2, { brands: [{ brandId: "burger" }, { brandId: "pizza" }] });
const PIZZAS = cat("pizzas", "Pizzas", 3, { brands: [{ brandId: "pizza" }], mainStoreHidden: true });
const VELHA = cat("velha", "Antigos", 4, { isActive: false });
const product = (id, name, category, extra = {}) => ({
  id,
  name,
  category,
  categoryId: category?.id ?? null,
  priceCents: 1000,
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  kitchenStationId: "k",
  kitchenStation: { id: "k", isActive: true },
  modifierGroups: [],
  ...extra,
});
const PRODUCTS = [
  product("agua", "Água sem Gás", BEBIDAS),
  product("coca", "Coca-Cola Lata", BEBIDAS),
  product("smash", "Smash Duplo", LANCHES, { modifierGroups: [{ modifierGroup: { id: "ponto" } }] }),
  product("fish", "Fish Burger", LANCHES, { isAvailable: false }),
  product("trufada", "Batata Trufada", LANCHES),
  product("calabresa", "Pizza Calabresa", PIZZAS),
  product("antigo", "X-Antigo", VELHA),
];

test("busca sem acento e sem caixa, por palavra no nome ou na categoria", () => {
  const entries = catalog.catalogEntries(PRODUCTS, { brandId: null });
  const found = catalog.visibleEntries(entries, { category: catalog.ALL, query: "agua" });
  assert.deepEqual(found.list.map((entry) => entry.product.id), ["agua"]);
  const byCategory = catalog.visibleEntries(entries, { category: catalog.ALL, query: "BEBIDAS coca" });
  assert.deepEqual(byCategory.list.map((entry) => entry.product.id), ["coca"]);
});

test("quantidade na frente: '3 coca' e '2x smash'", () => {
  assert.deepEqual(catalog.parseQuery("3 coca"), { qty: 3, term: "coca" });
  assert.deepEqual(catalog.parseQuery("2x smash"), { qty: 2, term: "smash" });
  assert.deepEqual(catalog.parseQuery("x-bacon"), { qty: 1, term: "x-bacon" });
  assert.deepEqual(catalog.parseQuery("150 coca"), { qty: 1, term: "150 coca" });
});

test("pausado e categoria inativa ficam riscados no fim, nunca somem", () => {
  const entries = catalog.catalogEntries(PRODUCTS, { brandId: null });
  const ids = entries.map((entry) => entry.product.id);
  assert.deepEqual(ids.slice(-2), ["fish", "antigo"]);
  assert.equal(entries.find((entry) => entry.product.id === "fish").unavailable, "paused");
  assert.equal(entries.find((entry) => entry.product.id === "antigo").unavailable, "category");
  assert.equal(entries.find((entry) => entry.product.id === "smash").hasChoices, true);
  const paused = catalog.visibleEntries(entries, { category: catalog.PAUSED, query: "" });
  assert.deepEqual(paused.list.map((entry) => entry.product.id), ["fish", "antigo"]);
});

test("B5: o que acabou no meio do envio fica NO LUGAR, riscado", () => {
  const before = catalog.catalogEntries(PRODUCTS, { brandId: null });
  const keep = catalog.sellableIds(before);
  const soldOut = PRODUCTS.map((item) => (item.id === "trufada" ? { ...item, isAvailable: false } : item));
  const after = catalog.catalogEntries(soldOut, { brandId: null, keepInPlace: keep });
  const index = (list, id) => list.findIndex((entry) => entry.product.id === id);
  assert.equal(index(after, "trufada"), index(before, "trufada"));
  assert.equal(after[index(after, "trufada")].unavailable, "paused");
});

test("marca do pedido: so o cardapio dela; a busca mostra a outra marca com aviso, no fim", () => {
  const entries = catalog.catalogEntries(PRODUCTS, { brandId: "burger" });
  const all = catalog.visibleEntries(entries, { category: catalog.ALL, query: "" });
  assert.ok(!all.list.some((entry) => entry.product.id === "calabresa"));
  const search = catalog.visibleEntries(entries, { category: catalog.ALL, query: "pizza" });
  assert.deepEqual(search.list.map((entry) => [entry.product.id, entry.otherBrand]), [["calabresa", true]]);
  assert.deepEqual(catalog.brandsOfProduct(PRODUCTS[1], ["burger", "pizza", "none"]), ["burger", "pizza", "none"]);
  assert.deepEqual(catalog.brandsOfProduct(PRODUCTS[5], ["burger", "pizza", "none"]), ["pizza"]);
});

test("categorias na ordem da vitrine, com a contagem do que tem dentro", () => {
  const entries = catalog.catalogEntries(PRODUCTS, { brandId: null });
  const chips = catalog.categoryChips(entries).map((chip) => [chip.id, chip.count]);
  assert.deepEqual(chips, [
    ["lanches", 3],
    ["bebidas", 2],
    ["pizzas", 1],
    ["velha", 1],
  ]);
});

test("o nome no ladrilho nao quebra no hifen nem entre o numero e a unidade", () => {
  const parts = catalog.nameParts("Coca-Cola 2 L");
  assert.deepEqual(parts, [
    { text: "Coca-Cola", keep: true },
    { text: " 2 L", keep: false },
  ]);
  // O texto e o mesmo (so a quebra muda): juntar devolve o nome com espaco fixo.
  assert.equal(parts.map((part) => part.text).join("").replace(/ /g, " "), "Coca-Cola 2 L");
  assert.deepEqual(catalog.nameParts("X-Bacon"), [{ text: "X-Bacon", keep: true }]);
  assert.deepEqual(catalog.nameParts("Suco 500 ml gelado"), [{ text: "Suco 500 ml gelado", keep: false }]);
  assert.deepEqual(catalog.nameParts("Batata Trufada"), [{ text: "Batata Trufada", keep: false }]);
});

test("no quadro (desenho novo, >= 1280 px) o pausado fica NO LUGAR; sem o sinal, no fim como sempre", () => {
  const ids = (options) => catalog.catalogEntries(PRODUCTS, { brandId: null, ...options }).map((entry) => entry.product.id);
  // Fish Burger (pausado) fica entre os lanches, na ordem do nome; o antigo, na categoria dele.
  assert.deepEqual(ids({ pausedInPlace: true }), ["trufada", "fish", "smash", "agua", "coca", "calabresa", "antigo"]);
  assert.deepEqual(ids({}).slice(-2), ["fish", "antigo"], "sem o sinal o pausado foi para o lugar");
  const soldOut = PRODUCTS.map((item) => (item.id === "trufada" ? { ...item, isAvailable: false } : item));
  const index = (list, id) => list.findIndex((entry) => entry.product.id === id);
  const before = catalog.catalogEntries(PRODUCTS, { brandId: null, pausedInPlace: true });
  assert.equal(index(catalog.catalogEntries(soldOut, { brandId: null, pausedInPlace: true }), "trufada"), index(before, "trufada"));
});

test("C4 o numero da busca: a busca e sempre pelo resto; a quantidade e decidida POR PRODUTO na hora de pegar", () => {
  const cat = { id: "c", name: "Cardapio", sortOrder: 1, isActive: true, brands: [] };
  const P = (id, name) => ({ id, name, priceCents: 1000, isActive: true, isAvailable: true, sortOrder: 0, categoryId: cat.id, category: cat, kitchenStationId: "k", kitchenStation: { id: "k", isActive: true }, modifierGroups: [] });
  const ids = (list) => list.map((entry) => entry.product.id).sort();
  const pick = (products, query) => {
    const result = catalog.visibleEntries(catalog.catalogEntries(products, { brandId: null }), { category: "", query });
    return { ids: ids(result.list), qty: (id) => catalog.qtyForProduct(products.find((item) => item.id === id).name, query, result.qty) };
  };
  // (1) "4 queijos" com a Pizza 4 Queijos: essa pizza, quantidade 1.
  const one = pick([P("q4", "Pizza 4 Queijos")], "4 queijos");
  assert.deepEqual(one.ids, ["q4"]);
  assert.equal(one.qty("q4"), 1);
  // (2) "2 calabresa": quantidade 2.
  assert.equal(pick([P("cal", "Pizza Calabresa")], "2 calabresa").qty("cal"), 2);
  // (3) "2 coca" com a Coca-Cola 2 litros e a Lata: quantidade 2 nas duas.
  const coca = pick([P("c2", "Coca-Cola 2 litros"), P("lata", "Coca-Cola Lata")], "2 coca");
  assert.deepEqual(coca.ids, ["c2", "lata"]);
  assert.equal(coca.qty("c2"), 2);
  assert.equal(coca.qty("lata"), 2);
  // (4) "2 x-burger" com X-Burger e Combo 2 X-Burger: os dois na lista; 2 X-Burger ou 1 Combo.
  const xb = pick([P("xb", "X-Burger"), P("combo", "Combo 2 X-Burger")], "2 x-burger");
  assert.deepEqual(xb.ids, ["combo", "xb"], "a busca filtrou pelo numero");
  assert.equal(xb.qty("xb"), 2);
  assert.equal(xb.qty("combo"), 1);
  // (5) "2 calabresa" com a Pizza Calabresa e o Combo 2 Calabresas: a Pizza com 2, o Combo com 1.
  const cb = pick([P("cal", "Pizza Calabresa"), P("cc", "Combo 2 Calabresas")], "2 calabresa");
  assert.deepEqual(cb.ids, ["cal", "cc"]);
  assert.equal(cb.qty("cal"), 2);
  assert.equal(cb.qty("cc"), 1);
  // C17: borda de palavra a esquerda do numero; "2x"/"2 x" e o mesmo "2".
  const kit = pick([P("kit", "Kit 12 Coca-Cola"), P("lata", "Coca-Cola Lata")], "2 coca");
  assert.equal(kit.qty("kit"), 2, "'2 coca' casou o '12 coca' do Kit (sem borda de palavra)");
  assert.equal(kit.qty("lata"), 2);
  for (const query of ["2x x-burger", "2 x x-burger", "2 x-burger"]) {
    const same = pick([P("xb", "X-Burger"), P("combo", "Combo 2 X-Burger")], query);
    assert.equal(same.qty("xb"), 2, `${query}: o X-Burger`);
    assert.equal(same.qty("combo"), 1, `${query}: o Combo`);
  }
  const esf = pick([P("ce", "Combo 10 Esfihas"), P("ec", "Esfiha de Carne")], "10 esfihas");
  assert.equal(esf.qty("ce"), 1);
  assert.equal(esf.qty("ec"), 10);
  assert.equal(pick([P("kit", "Kit 12 Coca-Cola")], "12 coca").qty("kit"), 1);
});
