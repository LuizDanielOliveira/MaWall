import assert from "node:assert/strict";
import test from "node:test";

import {
  OWNER_MENU_MAIN,
  buildMenu,
  categoryInLens,
  channelNotes,
  extraGroups,
  flavorCounts,
  flavorGroupOf,
  flavorPriceFromCents,
  foldText,
  groupsById,
  menuPrice,
  officialPriceFrom,
  productInLens,
  productSalesOf,
  productStore,
  shiftDay,
  textMatches,
} from "./owner-menu-model.js";
import { loadComponent } from "./test-support/component-harness.mjs";

/* ------------------------------------------------------------ cenario */

const BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", isActive: true },
  { id: "b-sab", name: "Sabor que Vicia", isActive: true },
  { id: "b-dom", name: "Dom Vitório", isActive: true },
  { id: "b-off", name: "Marca desligada", isActive: false },
];

const cat = (id, name, sortOrder, brands, extra = {}) => ({
  id,
  name,
  sortOrder,
  brands: brands.map((brandId) => ({ brandId })),
  ...extra,
});
const C_PIZZA_CAS = cat("c-pizza-cas", "Pizzas", 2, ["b-cas"]);
const C_BEB_CAS = cat("c-beb-cas", "Bebidas", 9, ["b-cas"]);
const C_ENTRADA_CAS = cat("c-ent-cas", "Entradas", 1, ["b-cas"]);
const C_LANCHE_SAB = cat("c-lan-sab", "Lanches", 1, ["b-sab"]);
const C_BEB_SAB = cat("c-beb-sab", "Bebidas", 2, ["b-sab"]);
const C_DOM = cat("c-dom", "Pizzas doces", 1, ["b-dom"]);
const C_SO_PRINCIPAL = cat("c-casa", "Da casa", 5, []);
const C_ESCONDIDA = cat("c-esc", "Só nas marcas", 3, ["b-dom"], { mainStoreHidden: true });
const C_NINGUEM = cat("c-nada", "Esquecida", 7, [], { mainStoreHidden: true });

const prod = (id, name, category, extra = {}) => ({
  id,
  name,
  category,
  priceCents: 1000,
  isActive: true,
  isAvailable: true,
  modifierGroups: [],
  ...extra,
});

const link = (id) => ({ modifierGroup: { id, name: id, minSelected: 0, maxSelected: 1, isRequired: false } });
const opt = (id, name, priceCents, isActive = true) => ({ id, name, priceCents, isActive });

const HALVES = {
  id: "g-halves",
  name: "Sabores tradicionais (grande)",
  builderRole: "HALVES",
  pricingMode: "MAX_OF_SELECTED",
  minSelected: 1,
  maxSelected: 2,
  isRequired: true,
  isActive: true,
  modifiers: [opt("f-cal", "Calabresa", 4790), opt("f-mus", "Muçarela", 4590, false), opt("f-por", "Portuguesa", 5290)],
  _count: { products: 2, modifiers: 3 },
};
const SMALL = {
  id: "g-small",
  name: "Sabor da pizza pequena",
  builderRole: "STANDARD",
  minSelected: 1,
  maxSelected: 1,
  isRequired: true,
  isActive: true,
  modifiers: [opt("s-cal", "Calabresa", 2990), opt("s-fra", "Frango com Catupiry", 3290)],
};
const BORDA = {
  id: "g-borda",
  name: "Borda recheada",
  builderRole: "STANDARD",
  minSelected: 0,
  maxSelected: 1,
  isRequired: false,
  isActive: true,
  modifiers: [opt("b-cat", "Catupiry", 900), opt("b-ched", "Cheddar", 900, false)],
};
const GROUPS = [HALVES, SMALL, BORDA];
const BY_ID = groupsById(GROUPS);

const PRODUCTS = [
  prod("p-grande", "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores", C_PIZZA_CAS, {
    priceCents: 0,
    builderKind: "HALF_AND_HALF",
    modifierGroups: [link("g-halves"), link("g-borda")],
  }),
  prod("p-pequena", "Pizza Pequena (4 pedaços)", C_PIZZA_CAS, { priceCents: 0, modifierGroups: [link("g-small")] }),
  prod("p-coca-cas", "Coca-Cola 2 litros", C_BEB_CAS, { priceCents: 1400, isAvailable: false }),
  prod("p-bruschetta", "Bruschetta", C_ENTRADA_CAS),
  prod("p-xsalada", "X-Salada", C_LANCHE_SAB),
  prod("p-coca-sab", "Coca-Cola 2 litros", C_BEB_SAB, { priceCents: 1500 }),
  prod("p-dom", "Pizza Doce Grande - Prestígio", C_DOM),
  prod("p-casa", "Água com gás", C_SO_PRINCIPAL),
  prod("p-esc", "Pizza só da Dom (escondida da principal)", C_ESCONDIDA),
  prod("p-orfao", "Item de categoria esquecida", C_NINGUEM),
  prod("p-semcat", "Item sem categoria", null),
  prod("p-inativo", "Produto desativado", C_PIZZA_CAS, { isActive: false }),
];

const names = (menu) =>
  menu.bands.map((band) => `${band.key}[${band.categories.map((c) => `${c.name}:${c.items.map((i) => i.product.id).join("+")}`).join(",")}]`);

/* ------------------------------------------------------------- testes */

test("busca sem acento e sem diferenciar maiusculas: 'mucarela' acha 'Muçarela'", () => {
  assert.ok(foldText("  MUÇARELA  de Búfala ") === "mucarela de bufala");
  assert.ok(textMatches("Muçarela", "MUCAR"));
  assert.ok(textMatches("Pizza", "") === true);
  assert.ok(textMatches("Pizza", "coca") === false);
});

test("equivalencia com o recorte do painel (brand-lens-scope) em todo produto e lente", () => {
  const { categoryInBrand, productInBrand } = loadComponent("lib/brand-lens-scope.ts");
  const lenses = [null, OWNER_MENU_MAIN, "b-cas", "b-sab", "b-dom", "b-desconhecida"];
  let compared = 0;
  for (const product of PRODUCTS) {
    for (const lens of lenses) {
      assert.ok(productInLens(product, lens) === productInBrand(product, lens), `${product.id} @ ${lens}`);
      if (product.category) {
        assert.ok(categoryInLens(product.category, lens) === categoryInBrand(product.category, lens), `${product.category.id} @ ${lens}`);
      }
      compared += 1;
    }
  }
  assert.ok(compared === PRODUCTS.length * lenses.length);
});

test("agrupa marca -> categoria na ordem do cardapio (categoria por sortOrder, nao alfabetica)", () => {
  const menu = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null });
  const cas = menu.bands.find((band) => band.key === "b-cas");
  assert.ok(cas.categories.map((c) => c.name).join("|") === "Entradas|Pizzas|Bebidas", cas.categories.map((c) => c.name).join("|"));
  // Produtos na ordem em que o servidor mandou, dentro da categoria.
  assert.ok(cas.categories[1].items.map((i) => i.product.id).join("|") === "p-grande|p-pequena");
  // Faixas na ordem das marcas, depois a principal, depois o que nenhuma loja vende.
  assert.ok(menu.bands.map((b) => b.key).join("|") === "b-cas|b-sab|b-dom|none|orphan", menu.bands.map((b) => b.key).join("|"));
});

test("em Todas, o mesmo nome em duas marcas aparece sob a faixa de CADA marca", () => {
  const menu = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null });
  const cocas = menu.bands.flatMap((band) =>
    band.categories.flatMap((c) => c.items.filter((i) => i.product.name === "Coca-Cola 2 litros").map((i) => `${band.key}:${i.product.id}`)),
  );
  assert.deepEqual(cocas, ["b-cas:p-coca-cas", "b-sab:p-coca-sab"]);
});

test("em Todas, a loja principal fica so com o que nenhuma marca vende (sem duplicar), e a escondida vai para a marca", () => {
  const menu = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null });
  const main = menu.bands.find((band) => band.key === "none");
  const ids = main.categories.flatMap((c) => c.items.map((i) => i.product.id));
  assert.deepEqual(ids, ["p-casa", "p-semcat"]);
  const dom = menu.bands.find((band) => band.key === "b-dom");
  assert.ok(dom.categories.some((c) => c.items.some((i) => i.product.id === "p-esc")));
  assert.deepEqual(menu.bands.find((band) => band.key === "orphan").categories[0].items.map((i) => i.product.id), ["p-orfao"]);
  // Produto desativado nao entra em lugar nenhum.
  assert.ok(!names(menu).join().includes("p-inativo"));
});

test("com uma marca na lente: so ela; na loja principal: tudo menos o escondido dela", () => {
  const dom = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: "b-dom" });
  assert.ok(dom.bands.length === 1 && dom.bands[0].key === "b-dom" && dom.bands[0].name === "Dom Vitório");
  assert.ok(dom.counts.all === 2, String(dom.counts.all));
  const main = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: OWNER_MENU_MAIN });
  const ids = main.bands[0].categories.flatMap((c) => c.items.map((i) => i.product.id));
  assert.ok(!ids.includes("p-esc") && !ids.includes("p-orfao"), ids.join());
  assert.ok(ids.includes("p-semcat") && ids.includes("p-grande") && ids.includes("p-casa"));
});

test("sem lista de marcas (sem permissao): uma faixa so com o cardapio inteiro", () => {
  const menu = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: [], lensBrandId: null });
  assert.ok(menu.bands.length === 1 && menu.bands[0].kind === "all");
  assert.ok(menu.counts.all === 11, String(menu.counts.all));
});

test("contadores contam produtos DISTINTOS e o recorte A venda / Pausados", () => {
  const all = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null });
  assert.deepEqual(all.counts, { all: 11, onSale: 10, paused: 1 });
  const paused = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null, filter: "paused" });
  assert.ok(paused.bands.length === 1 && paused.bands[0].categories[0].items[0].product.id === "p-coca-cas");
  // A faixa conta o total da marca, nao so o recorte: "4 itens · 1 pausado".
  assert.ok(paused.bands[0].total === 4 && paused.bands[0].paused === 1);
  const onSale = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null, filter: "onSale" });
  assert.ok(!names(onSale).join().includes("p-coca-cas"));
});

test("a chave otimista vence o servidor nos contadores, e a escrita em voo nao some do recorte", () => {
  const availableOf = (product) => (product.id === "p-xsalada" ? false : product.isAvailable !== false);
  const menu = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null, filter: "onSale", availableOf, keep: new Set(["p-xsalada"]) });
  assert.deepEqual(menu.counts, { all: 11, onSale: 9, paused: 2 });
  const row = menu.bands.find((b) => b.key === "b-sab").categories[0].items[0];
  assert.ok(row.product.id === "p-xsalada" && row.available === false && row.outOfFilter === true);
  const gone = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null, filter: "onSale", availableOf });
  assert.ok(!names(gone).join().includes("p-xsalada"));
});

test("busca no nome do produto; casa so no sabor -> 'tem o sabor X' (fora dos contadores)", () => {
  const menu = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null, query: "COCA" });
  assert.ok(menu.counts.all === 2 && menu.flavorHits.length === 0);
  const flavor = buildMenu({ products: PRODUCTS, groups: GROUPS, brands: BRANDS, lensBrandId: null, query: "calabresa" });
  assert.ok(flavor.counts.all === 0 && flavor.bands.length === 0);
  assert.deepEqual(flavor.flavorHits.map((hit) => `${hit.product.id}:${hit.flavorName}:${hit.more}`), ["p-grande:Calabresa:0", "p-pequena:Calabresa:0"]);
  // Sem os grupos (ainda carregando) nao inventa acerto de sabor.
  assert.ok(buildMenu({ products: PRODUCTS, groups: null, brands: BRANDS, lensBrandId: null, query: "calabresa" }).flavorHits.length === 0);
});

test("qual grupo e o de sabores: HALVES, obrigatorio de escolha unica com preco, ou nenhum", () => {
  const grande = flavorGroupOf(PRODUCTS[0], BY_ID);
  assert.ok(grande.group.id === "g-halves" && grande.half === true);
  const pequena = flavorGroupOf(PRODUCTS[1], BY_ID);
  assert.ok(pequena.group.id === "g-small" && pequena.half === false);
  // Produto com preco proprio e grupo opcional: sem sabores.
  assert.ok(flavorGroupOf(prod("x", "X", C_PIZZA_CAS, { modifierGroups: [link("g-borda")] }), BY_ID) === null);
  // Preco zero mas grupo opcional (nao obrigatorio): nao e sabor.
  assert.ok(flavorGroupOf(prod("y", "Y", C_PIZZA_CAS, { priceCents: 0, modifierGroups: [link("g-borda")] }), BY_ID) === null);
  // Escolha unica obrigatoria, mas o produto TEM preco proprio: o preco e do produto.
  assert.ok(flavorGroupOf(prod("z", "Z", C_PIZZA_CAS, { priceCents: 3000, modifierGroups: [link("g-small")] }), BY_ID) === null);
});

test("'A partir de': ignora sabor pausado, todos pausados nao tem preco, e soma o preco do produto", () => {
  const grande = flavorGroupOf(PRODUCTS[0], BY_ID);
  // Muçarela (45,90) esta pausada: o menor a venda e Calabresa (47,90).
  assert.deepEqual(flavorPriceFromCents(PRODUCTS[0], grande), { kind: "from", cents: 4790 });
  const allPaused = { group: { ...HALVES, modifiers: HALVES.modifiers.map((o) => ({ ...o, isActive: false })) } };
  assert.deepEqual(flavorPriceFromCents(PRODUCTS[0], allPaused), { kind: "allPaused" });
  const same = { group: { ...SMALL, modifiers: [opt("a", "A", 3000), opt("b", "B", 3000)] } };
  assert.deepEqual(flavorPriceFromCents(PRODUCTS[1], same), { kind: "from", cents: 3000 });
  assert.deepEqual(flavorPriceFromCents({ priceCents: 500 }, same), { kind: "from", cents: 3500 });
});

test("preco da linha: simples, a partir de, e 'carregando' enquanto os grupos nao chegam", () => {
  assert.deepEqual(menuPrice(PRODUCTS[2], BY_ID), { kind: "simple", cents: 1400 });
  assert.deepEqual(menuPrice(PRODUCTS[1], BY_ID), { kind: "from", cents: 2990 });
  assert.deepEqual(menuPrice(PRODUCTS[0], null), { kind: "pending" });
  assert.deepEqual(menuPrice(PRODUCTS[2], null), { kind: "simple", cents: 1400 });
});

test("sabores e pausados do grupo; complementos sem o grupo de sabores", () => {
  assert.deepEqual(flavorCounts(HALVES), { total: 3, paused: 1 });
  assert.deepEqual(extraGroups(PRODUCTS[0], BY_ID, "g-halves"), [{ id: "g-borda", name: "Borda recheada", options: 1 }]);
  assert.deepEqual(extraGroups(PRODUCTS[0], null, "g-halves"), [{ id: "g-borda", name: "g-borda", options: null }]);
});

test("loja do produto na folha: a da lente, senao a primeira marca, senao a principal", () => {
  assert.ok(productStore(PRODUCTS[0], BRANDS, null).brand.name === "Caseritta Pizzaria");
  assert.ok(productStore(PRODUCTS[0], BRANDS, "b-sab").brand.name === "Caseritta Pizzaria");
  assert.ok(productStore(PRODUCTS[7], BRANDS, null).kind === "main");
  assert.ok(productStore(PRODUCTS[7], [], null).kind === "none");
});

test("sete dias terminam hoje (atravessa mes e ano); vendidos de um produto", () => {
  assert.ok(shiftDay("2026-11-20", -6) === "2026-11-14");
  assert.ok(shiftDay("2026-03-03", -6) === "2026-02-25");
  assert.ok(shiftDay("2026-01-02", -6) === "2025-12-27");
  const report = { products: [{ productId: "p1", quantitySold: 23, revenueCents: 160000 }] };
  assert.deepEqual(productSalesOf(report, "p1"), { quantity: 23, revenueCents: 160000 });
  assert.deepEqual(productSalesOf(report, "p2"), { quantity: 0, revenueCents: 0 });
});

/* ------------------------------------------------- "a partir de" oficial */

test("'A partir de' OFICIAL: o numero do servidor vence a reserva (pega a tela que ignora priceFromCents)", () => {
  // Reserva daria 47,90; o servidor (com o multiplicador de tamanho) diz 52,70.
  const grande = { ...PRODUCTS[0], priceFromCents: 5270 };
  assert.deepEqual(menuPrice(grande, BY_ID), { kind: "from", cents: 5270 });
  const pequena = { ...PRODUCTS[1], priceFromCents: 3190 };
  assert.deepEqual(menuPrice(pequena, BY_ID), { kind: "from", cents: 3190 });
});

test("'A partir de' OFICIAL ausente, nulo, zero ou texto: cai na reserva (pega 'A partir de R$ 0,00')", () => {
  for (const value of [undefined, null, 0, -10, Number.NaN, "5270"]) {
    const product = { ...PRODUCTS[0], priceFromCents: value };
    assert.ok(officialPriceFrom(product) === null, String(value));
    assert.deepEqual(menuPrice(product, BY_ID), { kind: "from", cents: 4790 }, String(value));
  }
});

test("'A partir de' OFICIAL nao esconde 'Sabores pausados' (o servidor devolve o preco de tabela nesse caso)", () => {
  const groups = groupsById([{ ...HALVES, modifiers: HALVES.modifiers.map((o) => ({ ...o, isActive: false })) }, SMALL, BORDA]);
  assert.deepEqual(menuPrice({ ...PRODUCTS[0], priceFromCents: 4790 }, groups), { kind: "allPaused" });
});

test("'A partir de' OFICIAL antes dos grupos chegarem: ja mostra o numero em vez do traco (e o simples segue simples)", () => {
  assert.deepEqual(menuPrice({ ...PRODUCTS[0], priceFromCents: 5270 }, null), { kind: "from", cents: 5270 });
  assert.deepEqual(menuPrice({ ...PRODUCTS[0], priceFromCents: null }, null), { kind: "pending" });
  // Produto de preco proprio: o "a partir de" do servidor nao troca o preco que o dono edita.
  assert.deepEqual(menuPrice({ ...PRODUCTS[2], priceFromCents: 2300 }, BY_ID), { kind: "simple", cents: 1400 });
});

/* --------------------------------------------- para onde foi a troca */

const ch = (provider, displayName, decision, change = "PRICE", brandId = null) => ({ provider, displayName, brandId, change, decision });
const brief = (lines) =>
  lines
    .map((line) => [line.group, line.provider, line.stores ? `${line.stores.key.split(".").pop()}=${line.stores.n}` : null, line.tone].filter(Boolean).join(":"))
    .join("|");

test("canais: campo ausente (servidor antigo), nulo ou lista vazia nao dizem nada (pega 'Enviado' inventado)", () => {
  assert.ok(channelNotes(undefined).length === 0);
  assert.ok(channelNotes(null).length === 0);
  assert.ok(channelNotes([]).length === 0);
  assert.ok(channelNotes({ provider: "ifood" }).length === 0);
});

test("canais: SENT de uma loja e 'Enviado' sem contagem, com as chaves longa e curta", () => {
  const [line] = channelNotes([ch("ifood", "iFood Caseritta", "SENT")]);
  assert.ok(line.key === "owner.menu.channel.long.sent" && line.short === "owner.menu.channel.short.sent", JSON.stringify(line));
  assert.ok(line.provider === "ifood" && line.stores === null && line.tone === "ok", JSON.stringify(line));
});

test("canais: varias marcas no mesmo provedor viram UMA frase com 'de 3 lojas' (pega uma linha por loja)", () => {
  const lines = channelNotes([
    ch("ifood", "iFood Caseritta", "SENT", "PRICE", "b-cas"),
    ch("ifood", "iFood Sabor", "SENT", "PRICE", "b-sab"),
    ch("ifood", "iFood Dom", "SENT", "PRICE", "b-dom"),
  ]);
  assert.ok(brief(lines) === "sent:ifood:storesMany=3:ok", brief(lines));
});

test("canais: cada decisao vira o seu texto (nenhuma cai em 'Enviado')", () => {
  const one = (decision, provider = "ifood") => brief(channelNotes([ch(provider, "Loja", decision)]));
  assert.ok(one("CHANNEL_PRICE_OVERRIDES") === "override:ifood:info", one("CHANNEL_PRICE_OVERRIDES"));
  assert.ok(one("NOT_PUBLISHED_BY_US") === "notOurs:ifood:warn");
  assert.ok(one("PRODUCTION_GRANT_REQUIRED") === "notReleased:ifood:warn");
  assert.ok(one("OSCILLATION_GUARD") === "tooMany:ifood:warn");
  assert.ok(one("NOT_SUPPORTED", "ninetynine-food") === "notSupported:ninetyNine:warn");
  // Ja estava assim la, e decisao que esta tela nao conhece: silencio.
  assert.ok(one("ALREADY_IN_STATE") === "");
  assert.ok(one("DECISAO_DO_FUTURO") === "");
});

test("canais: mistura de desfechos no mesmo provedor conta as lojas ('de 1 loja'), e o que pede acao vem primeiro", () => {
  const lines = channelNotes([
    ch("ifood", "iFood Caseritta", "SENT"),
    ch("ifood", "iFood Sabor", "SENT"),
    ch("ifood", "iFood Dom", "NOT_PUBLISHED_BY_US"),
    ch("ninetynine-food", "99Food Caseritta", "NOT_SUPPORTED"),
    ch("ninetynine-food", "99Food Sabor", "NOT_SUPPORTED"),
  ]);
  assert.ok(
    brief(lines) === "notOurs:ifood:storesOne=1:warn|notSupported:ninetyNine:warn|sent:ifood:storesMany=2:ok",
    brief(lines),
  );
});

test("canais: ALREADY_IN_STATE nao entra na conta das lojas (pega 'de 1 loja' quando a outra ja estava certa)", () => {
  const lines = channelNotes([ch("ifood", "A", "SENT", "AVAILABILITY"), ch("ifood", "B", "ALREADY_IN_STATE", "AVAILABILITY")]);
  assert.ok(brief(lines) === "sent:ifood:ok", brief(lines));
});

test("canais: filtra pela troca pedida (a pausa nao fala do preco e vice-versa)", () => {
  const both = [ch("ifood", "A", "SENT", "AVAILABILITY"), ch("ifood", "A", "CHANNEL_PRICE_OVERRIDES", "PRICE")];
  assert.ok(brief(channelNotes(both, "AVAILABILITY")) === "sent:ifood:ok");
  assert.ok(brief(channelNotes(both, "PRICE")) === "override:ifood:info");
});

test("canais: provedor desconhecido usa o nome da loja e nao se mistura com outro desconhecido", () => {
  const lines = channelNotes([ch("rappi", "Rappi Caseritta", "SENT"), ch("aiqfome", "", "SENT")]);
  assert.ok(lines.length === 2 && lines.every((line) => line.provider === "other"), JSON.stringify(lines));
  assert.ok(lines[0].name === "Rappi Caseritta" && lines[1].name === "aiqfome", lines.map((l) => l.name).join("|"));
});
