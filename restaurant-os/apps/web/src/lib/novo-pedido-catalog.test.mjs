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

/* ---- o cartao do cardapio (Comanda viva, 13/11/2026): `model/catalog-board.ts` ---- */
// Migrados de novo-pedido-cardapio-quadro.test.mjs (o encaixe do Quadro morreu com os cartoes):
// o "a partir de", o destacado da busca e as setas pelo vizinho.

const board = loadComponent("features/novo-pedido/model/catalog-board.ts");
const rove = loadComponent("features/novo-pedido/ui/rove-nearest.ts");
const opcao = (id, priceCents, isActive = true) => ({ id, name: id, priceCents, isActive });
const grupo = (id, extra) => ({ id, name: id, isActive: true, isRequired: false, minSelected: 0, maxSelected: 1, pricingMode: "ADDITIVE", modifiers: [], ...extra });
const comGrupos = (priceCents, groups, extra = {}) => ({ id: "p", name: "P", priceCents, builderKind: "NONE", modifierGroups: groups.map((g) => ({ modifierGroup: g })), ...extra });

test("'a partir de': pizza meio a meio e todo produto de base zero com grupo obrigatorio; o resto, o preco de base", () => {
  const ponto = grupo("ponto", { isRequired: true, minSelected: 1, modifiers: [opcao("mal", 0)] });
  const adicionais = grupo("add", { maxSelected: 5, modifiers: [opcao("bacon", 500)] });
  assert.equal(board.needsFromPrice(comGrupos(0, [], { builderKind: "HALF_AND_HALF" })), true, "a pizza do real");
  assert.equal(board.needsFromPrice(comGrupos(0, [ponto])), true, "base zero + obrigatorio");
  assert.equal(board.needsFromPrice(comGrupos(0, [grupo("m", { minSelected: 2 })])), true, "minimo 2 conta como obrigatorio");
  assert.equal(board.needsFromPrice(comGrupos(0, [adicionais])), false, "so opcional: o preco e o de base");
  assert.equal(board.needsFromPrice(comGrupos(3890, [ponto])), false, "com preco de base: o preco");
  assert.equal(board.needsFromPrice(comGrupos(0, [{ ...ponto, isActive: false }])), false, "grupo inativo nao conta");
});

test("fromPrice: em cada grupo obrigatorio as opcoes mais baratas no minimo; quantidade no grupo de quantidade", () => {
  const tamanho = grupo("tam", { isRequired: true, minSelected: 1, modifiers: [opcao("g", 4700), opcao("p", 3200), opcao("x", 1000, false)] });
  const molhos = grupo("molho", { minSelected: 2, maxSelected: 3, pricingMode: "ADDITIVE", modifiers: [opcao("a", 300), opcao("b", 100), opcao("c", 200)] });
  const opcional = grupo("add", { maxSelected: 5, modifiers: [opcao("bacon", 500)] });
  assert.equal(board.fromPrice(comGrupos(0, [tamanho, opcional])), 3200, "o mais barato ATIVO");
  // molhos: ate 3, com preco, ADITIVO = grupo de quantidade (stepper): 2x o mais barato.
  assert.equal(loadComponent("features/novo-pedido/model/builder-model.ts").groupStyle(molhos), "stepper");
  assert.equal(board.fromPrice(comGrupos(0, [tamanho, molhos])), 3200 + 2 * 100);
  // "o mais caro" com minimo 2: os 2 mais baratos, cobra o maior deles (100 e 200 -> 200).
  const molhosMax = { ...molhos, pricingMode: "MAX_OF_SELECTED" };
  assert.equal(board.fromPrice(comGrupos(0, [tamanho, molhosMax])), 3200 + 200);
  assert.equal(board.fromPrice(comGrupos(500, [grupo("vazio", { isRequired: true, modifiers: [opcao("z", 900, false)] })])), 500, "obrigatorio sem opcao a venda: o preco de base");
});

test("cardDetail: o grupo principal (os sabores da pizza; nos outros, o 1o obrigatorio), quantas opcoes a venda e o meio a meio", () => {
  const tamanho = grupo("tam", { name: "Tamanho", builderRole: "SIZE", isRequired: true, minSelected: 1, modifiers: [{ ...opcao("g", 0), priceMultiplierBps: 10000 }] });
  const sabores = grupo("sab", {
    name: "Sabores",
    builderRole: "HALVES",
    pricingMode: "MAX_OF_SELECTED",
    isRequired: true,
    minSelected: 1,
    maxSelected: 2,
    modifiers: [opcao("calabresa", 4700), opcao("quatro", 6400), opcao("lombo", 6300, false)],
  });
  const pizza = board.cardDetail(comGrupos(0, [tamanho, sabores], { builderKind: "HALF_AND_HALF" }));
  assert.deepEqual({ ...pizza }, { from: 4700, count: 2, flavors: true, halves: true });
  const inteira = board.cardDetail(comGrupos(0, [tamanho, { ...sabores, maxSelected: 1 }], { builderKind: "HALF_AND_HALF" }));
  assert.equal(inteira.halves, false, "pizza so inteira nao e meio a meio");
  // Fora da pizza: o 1o grupo (obrigatorio primeiro); "sabor" no nome do grupo diz sabores.
  const adicionais = grupo("add", { name: "Adicionais", maxSelected: 5, modifiers: [opcao("bacon", 500)] });
  const ponto = grupo("ponto", { name: "Ponto da carne", isRequired: true, minSelected: 1, modifiers: [opcao("mal", 0), opcao("bem", 0), opcao("ao", 0)] });
  assert.deepEqual({ ...board.cardDetail(comGrupos(3890, [adicionais, ponto])) }, { from: 3890, count: 3, flavors: false, halves: false });
  const acai = grupo("sab", { name: "Sabor do suco", isRequired: true, minSelected: 1, modifiers: [opcao("uva", 0), opcao("caju", 0)] });
  assert.equal(board.cardDetail(comGrupos(900, [acai])).flavors, true);
  assert.deepEqual({ ...board.cardDetail(comGrupos(900, [])) }, { from: 900, count: 0, flavors: false, halves: false });
});

test("cardName tira so o sufixo de sabores do fim; roundMoney tira os centavos so do preco inteiro", () => {
  assert.equal(board.cardName("Pizza Grande - 1 ou 2 sabores"), "Pizza Grande");
  assert.equal(board.cardName("Calzone – 1 ou 2 Sabores"), "Calzone");
  assert.equal(board.cardName("Pizza 4 Queijos"), "Pizza 4 Queijos");
  assert.equal(board.cardName("1 ou 2 sabores"), "1 ou 2 sabores", "sem nome sobrando, o nome inteiro");
  assert.equal(board.cardName("Combo - 1 ou 2 sabores e refri"), "Combo - 1 ou 2 sabores e refri", "so no fim");
  assert.equal(board.roundMoney("R$ 47,00", 4700), "R$ 47");
  assert.equal(board.roundMoney("R$ 1.000,00", 100000), "R$ 1.000");
  assert.equal(board.roundMoney("R$ 28,90", 2890), "R$ 28,90");
  assert.equal(board.roundMoney("$47.00", 4700), "$47");
  assert.equal(board.roundMoney("$1,000.00", 100000), "$1,000");
});

test("o destacado da busca pula o pausado; sem nenhum que venda, o 1o (o Enter avisa no lugar)", () => {
  const e = (unavailable) => ({ unavailable });
  const list = [e("paused"), e(null), e("paused"), e(null)];
  assert.equal(board.searchHighlight(list, 0), 1);
  assert.equal(board.searchHighlight(list, 2), 3);
  assert.equal(board.searchHighlight(list, 9), 3, "fora da lista: o ultimo");
  assert.equal(board.searchHighlight([e("paused"), e("paused")], 1), 0);
  assert.equal(board.searchHighlight([], 0), -1);
  assert.equal(board.stepHighlight(list, 1, 1), 3);
  assert.equal(board.stepHighlight(list, 3, 1), 3, "no fim, fica");
  assert.equal(board.stepHighlight(list, 3, -1), 1);
});

test("setas pelo vizinho mais perto: em secoes lado a lado a seta vai ao mais perto na direcao", () => {
  // Secao A: cartoes de 50 px a partir de 0; secao B comeca 30 px abaixo.
  const r = (left, top) => ({ left, top, width: 300, height: 44 });
  const rects = [r(0, 0), r(0, 50), r(0, 100), r(320, 30), r(320, 80)];
  assert.equal(rove.nearestIndex(rects, 1, [1, 0]), 3, "a direita de A2 (50): B1 (30) e mais perto que B2 (80)");
  assert.equal(rove.nearestIndex(rects, 2, [1, 0]), 4);
  assert.equal(rove.nearestIndex(rects, 3, [-1, 0]), 1, "de B1 (30) para a esquerda: A2 (50) e mais perto que A1 (0)");
  assert.equal(rove.nearestIndex(rects, 0, [0, 1]), 1, "para baixo fica na coluna");
  assert.equal(rove.nearestIndex(rects, 2, [0, 1]), -1, "sem ninguem a frente");
  assert.equal(rove.nearestIndex(rects, 4, [0, -1]), 3);
});

test("varias marcas: a categoria que nao vende em loja nenhuma fica fora do cardapio (antes: cada categoria aparecia duas vezes)", async () => {
  const model = catalog;
  const produto = (id, category) => ({ id, name: id, isActive: true, isAvailable: true, priceCents: 100, sortOrder: 0, modifierGroups: [], category });
  const daLoja = { id: "c-loja", name: "Pizzas Tradicionais", isActive: true, sortOrder: 1, mainStoreHidden: false, brands: [{ brandId: "dom" }] };
  const sobra = { id: "c-sobra", name: "Pizzas Tradicionais", isActive: true, sortOrder: 1, mainStoreHidden: true, brands: [] };
  const daMarca = { id: "c-marca", name: "Hot Dogs", isActive: true, sortOrder: 2, mainStoreHidden: true, brands: [{ brandId: "sabor" }] };
  const lista = [produto("grande", daLoja), produto("grande-sobra", sobra), produto("dog", daMarca), produto("solto", null)];
  assert.ok(model.soldInSomeStore(lista[0]) === true);
  assert.ok(model.soldInSomeStore(lista[1]) === false);
  assert.ok(model.soldInSomeStore(lista[2]) === true);
  assert.ok(model.soldInSomeStore(lista[3]) === true);
  const com = model.catalogEntries(lista, { brandId: null, orphansOut: true }).map((entry) => entry.product.id).sort();
  assert.deepEqual(com, ["dog", "grande", "solto"]);
  // Sem a opcao (uma marca so, ou abaixo de 1280 px) nada muda.
  const sem = model.catalogEntries(lista, { brandId: null }).map((entry) => entry.product.id).sort();
  assert.deepEqual(sem, ["dog", "grande", "grande-sobra", "solto"]);
  // As categorias do trilho deixam de repetir o nome.
  const nomes = model.categoryChips(model.catalogEntries(lista, { brandId: null, orphansOut: true })).map((chip) => chip.name);
  assert.ok(nomes.filter((nome) => nome === "Pizzas Tradicionais").length === 1);
});
