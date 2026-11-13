import assert from "node:assert/strict";
import test from "node:test";
import { click, input } from "./test-support/component-harness.mjs";
import { $, $$, PONTO, clearHeld, key, product, settle, setupNovoPedido, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O CARDAPIO COMO QUADRO, NA TELA (prototipo v4 aprovado em 11/11/2026).
 *
 * React de verdade, rede dublada. O jsdom nao mede texto (toda largura e 0) e
 * toda caixa tem 640 x 420: o encaixe roda inteiro, so que com nomes de uma
 * linha. O que se prova aqui e o comportamento: Tudo em blocos, Tudo parcial,
 * o trilho de categorias da Comanda viva (13/11/2026) com o pausado escondido
 * atras do "Mostrar pausados" (e no lugar quando mostrado), a busca na barra
 * de cima com UM encaixe, "2 coca", o destacado x o "ja na sacola", nada
 * encontrado, Esc, Enter no pausado, outra marca no fim e o teclado. A fidelidade de letra e colunas ao prototipo esta
 * em novo-pedido-cardapio-quadro.test.mjs (medida real) e na bancada do Q3.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const cat = (id, name, sortOrder, extra = {}) => ({ id, name, sortOrder, isActive: true, brands: [], ...extra });
const LANCHES = cat("lanches", "Lanches", 1);
const BEBIDAS = cat("bebidas", "Bebidas", 2);
const PROMO = cat("promo", "Promocao", 0);

const MENU = [
  product("smash", "Smash Duplo", 3890, { category: LANCHES, modifierGroups: [{ modifierGroup: PONTO }] }),
  product("fish", "Fish Burger", 3290, { category: LANCHES, isAvailable: false }),
  product("trufada", "Batata Trufada", 2890, { category: LANCHES }),
  product("coca", "Coca-Cola Lata", 800, { category: BEBIDAS }),
  product("cocaz", "Coca-Cola Zero Lata", 800, { category: BEBIDAS }),
  product("kuat", "Kuat 2 litros", 1500, { category: BEBIDAS, isAvailable: false }),
];

const board = () => $("#np-qboard");
const rows = () => $$("#np-qboard [data-prod]");
const ids = () => rows().map((element) => element.getAttribute("data-prod"));
const row = (id) => rows().find((element) => element.getAttribute("data-prod") === id);
const heads = () => $$("#np-qboard .np-qhead").map((element) => element.textContent);
const fitOf = () => board().getAttribute("data-fit");
const letter = () => board().style.getPropertyValue("--fs");
const cols = () => board().querySelectorAll(".np-qcol").length;
const cartQty = () => $$(".np-cart .np-line").length;
const rail = (id) => $(`.npc-rail [data-chip='${id}']`);
const SELLING = MENU.filter((item) => item.isAvailable);

test("abre em Tudo: blocos por categoria na ordem do trilho, sem pagina; o pausado escondido ate 'Mostrar pausados', e entao NO LUGAR com 'Pausado'", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  assert.ok(board().hasAttribute("data-blocos"), "nao abriu em Tudo");
  assert.deepEqual(heads(), ["Lanches", "Bebidas"]);
  // Decisao 3 do dono (13/11/2026): fora da busca, o pausado so aparece com o "Mostrar pausados".
  assert.deepEqual(ids(), ["trufada", "smash", "coca", "cocaz"]);
  assert.ok(!$(".np-catalog .np-pager"), "o quadro nao pagina");
  assert.ok(!$(".np-grid"), "a grade paginada nao aparece na tela larga");
  // O trilho: Tudo marcado, as categorias com quantos VENDEM, e o pe com os pausados.
  const chips = $$(".npc-rail [data-chip]").map((element) => [element.getAttribute("data-chip"), element.querySelector(".npc-rail-ct").textContent]);
  assert.deepEqual(chips, [["__all", "4"], ["lanches", "2"], ["bebidas", "2"]]);
  assert.equal(rail("__all").getAttribute("aria-checked"), "true");
  assert.equal(rail("__all").getAttribute("role"), "radio");
  const foot = $("#npc-paused");
  assert.ok(foot, "o pe do trilho sumiu");
  assert.match(foot.textContent, /novoPedido\.catalog\.showPaused/);
  assert.match(foot.getAttribute("aria-label"), /novoPedido\.catalog\.showPaused, novoPedido\.catalog\.pausedCount 2/);
  await click(foot);
  // A ordem da vitrine: o Fish Burger (pausado) fica entre os lanches, onde o caixa decorou.
  assert.deepEqual(ids(), ["trufada", "fish", "smash", "coca", "cocaz", "kuat"]);
  assert.equal(row("fish").getAttribute("aria-disabled"), "true");
  assert.match(row("fish").textContent, /novoPedido\.catalog\.pausedTag/);
  assert.match($("#npc-paused").textContent, /novoPedido\.catalog\.hidePaused/);
  // Esconder de novo.
  await click($("#npc-paused"));
  assert.deepEqual(ids(), ["trufada", "smash", "coca", "cocaz"]);
  await view.unmount();
});

test("o trilho filtra: tocar numa categoria mostra so ela; Tudo volta; categoria so de pausados some com eles", async () => {
  const SOBREMESA = cat("doce", "Sobremesas", 3);
  const menu = [...MENU, product("pudim", "Pudim", 1200, { category: SOBREMESA, isAvailable: false })];
  const np = setupNovoPedido({ products: menu });
  const view = await np.open();
  assert.ok(!rail("doce"), "a categoria so de pausados apareceu com eles escondidos");
  await click(rail("bebidas"));
  assert.equal(rail("bebidas").getAttribute("aria-checked"), "true");
  assert.equal(rail("__all").getAttribute("aria-checked"), "false");
  assert.deepEqual(ids(), ["coca", "cocaz"]);
  assert.ok(!board().hasAttribute("data-blocos"));
  await click(rail("__all"));
  assert.ok(board().hasAttribute("data-blocos"));
  assert.equal(ids().length, SELLING.length);
  await click($("#npc-paused"));
  assert.ok(rail("doce"), "a categoria so de pausados nao voltou com eles");
  assert.equal(rail("doce").querySelector(".npc-rail-ct").textContent, "0");
  assert.match($("#npc-paused").getAttribute("aria-label"), /pausedCount 3/);
  // Uma parada de Tab no grupo de radios: a marcada.
  const stops = $$(".npc-rail [role='radio']").filter((element) => element.tabIndex === 0);
  assert.equal(stops.length, 1);
  assert.equal(stops[0].getAttribute("data-chip"), "__all");
  await view.unmount();
});

test("o preco curto no quadro; o leitor de tela ouve o preco inteiro e o nome real", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  assert.equal(row("trufada").querySelector(".np-qi").textContent, "28");
  assert.equal(row("trufada").querySelector(".np-qc").textContent, ",90");
  assert.match(row("coca").getAttribute("aria-label"), /Coca-Cola Lata/, "o aria leva o hifen comum (o nome real)");
  assert.equal(row("coca").getAttribute("title"), "Coca-Cola Lata");
  assert.ok(row("coca").querySelector("[data-nome]"));
  await view.unmount();
});

test("'de R$ X': o produto de base zero com grupo obrigatorio mostra o menor preco pelo detalhe", async () => {
  const TAMANHO = {
    id: "tam",
    name: "Tamanho",
    isActive: true,
    isRequired: true,
    minSelected: 1,
    maxSelected: 1,
    pricingMode: "ADDITIVE",
    modifiers: [
      { id: "g", name: "Grande", priceCents: 4700, isActive: true },
      { id: "p", name: "Pequena", priceCents: 3200, isActive: true },
    ],
  };
  const menu = [...MENU, product("acai", "Acai na tigela", 0, { category: LANCHES, modifierGroups: [{ modifierGroup: TAMANHO }] })];
  const np = setupNovoPedido({ products: menu });
  const view = await np.open();
  await settle(60);
  const price = row("acai").querySelector(".np-qpr").textContent;
  assert.match(price, /novoPedido\.catalog\.from 32/, `o preco do quadro era "${price}"`);
  assert.match(row("acai").getAttribute("aria-label"), /novoPedido\.catalog\.from 32/);
  assert.doesNotMatch(row("acai").textContent, /\b0,00\b/);
  await view.unmount();
});

test("a busca na barra de cima: o encaixe e o da visao e nao muda a cada tecla; o resto some do quadro", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const search = $("#np-search");
  assert.ok(search.closest(".np-head"), "a busca mora na barra de cima");
  const fs0 = letter();
  const seen = [];
  for (const typed of ["c", "co", "coc", "coca"]) {
    await input(search, typed);
    assert.ok(board().hasAttribute("data-search"));
    assert.match(fitOf(), /busca fixa/);
    seen.push(`${letter()}|${cols()}`);
  }
  assert.equal(new Set(seen).size, 1, `a letra/colunas mudaram ao digitar: ${seen.join(" ")}`);
  assert.equal(seen[0].split("|")[0], fs0, "a busca nao ficou na letra da visao");
  assert.deepEqual(ids(), ["coca", "cocaz"]);
  assert.match($("#np-qcap").textContent, /novoPedido\.catalog\.count 2/);
  // Nada encontrado: no proprio quadro, sem a lista.
  await input(search, "pastel");
  assert.equal(rows().length, 0);
  assert.match($("#np-qboard .np-qnada").textContent, /novoPedido\.catalog\.nothing pastel/);
  await view.unmount();
});

test("'2 coca' + Enter poe 2; o destacado leva '2x' em texto e o 'ja na sacola' e so o circulo", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const search = $("#np-search");
  await input(search, "2 coca");
  const best = row("coca");
  assert.ok(best.hasAttribute("data-hl"), "o 1o que vende e o destacado");
  assert.match(best.querySelector(".np-qpre")?.textContent ?? "", /novoPedido\.catalog\.qtyPrefix 2/);
  assert.ok(!best.querySelector(".np-q"), "o destacado nao leva o circulo");
  assert.match($("#np-qcap").textContent, /novoPedido\.catalog\.enterPuts 2/);
  await key(search, { key: "Enter" });
  await settle();
  const lines = $$(".np-cart .np-line");
  assert.equal(lines.length, 1);
  assert.match(lines[0].textContent, /Coca-Cola Lata/);
  assert.match(lines[0].textContent, /\b2\b/);
  // A busca fica (o texto selecionado: o proximo nome substitui); o circulo diz 2 na sacola.
  await input(search, "coca");
  const inCart = row("coca");
  assert.equal(inCart.querySelector(".np-q")?.textContent, "2");
  assert.ok(inCart.hasAttribute("data-hl") && !inCart.querySelector(".np-qpre"), "sem quantidade, sem o '1x'");
  // Seta para baixo troca o destacado (o circulo fica onde esta).
  await key(search, { key: "ArrowDown" });
  assert.ok(row("cocaz").hasAttribute("data-hl"));
  assert.ok(!row("coca").hasAttribute("data-hl"));
  assert.equal(row("coca").querySelector(".np-q")?.textContent, "2");
  await view.unmount();
});

test("o destacado pula o pausado; Enter num pausado avisa NO LUGAR e a sacola fica igual", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const search = $("#np-search");
  await input(search, "burger");
  assert.ok(!row("fish").hasAttribute("data-hl"), "o pausado nao e o destacado");
  await input(search, "kuat");
  await key(search, { key: "Enter" });
  await settle();
  assert.equal(cartQty(), 0, "o pausado entrou na sacola");
  assert.match(row("kuat").querySelector(".np-qwarn")?.textContent ?? "", /novoPedido\.catalog\.pausedRow/);
  assert.equal(row("kuat").querySelector(".np-qwarn").getAttribute("role"), "status");
  await view.unmount();
});

test("Esc na busca limpa a busca antes de qualquer outra coisa (o modal fica aberto, o Tudo volta)", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const search = $("#np-search");
  await input(search, "coca");
  await key(search, { key: "Escape" });
  assert.equal(search.value, "");
  assert.equal(np.outcomes.length, 0, "o Esc fechou o modal com a busca escrita");
  assert.ok(board().hasAttribute("data-blocos"));
  assert.equal(ids().length, SELLING.length);
  await view.unmount();
});

test("teclado do quadro: uma parada de Tab, setas pelo vizinho, letra digitada vai para a busca, Esc limpa a busca", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  // Com os pausados a vista (o pe do trilho), o pausado tambem e parada das setas.
  await click($("#npc-paused"));
  const stops = rows().filter((element) => element.tabIndex === 0);
  assert.equal(stops.length, 1, "o quadro tem uma parada de Tab so");
  assert.equal(stops[0].getAttribute("data-prod"), "trufada", "a parada e o 1o produto, nao o cabecalho");
  stops[0].focus();
  await key(stops[0], { key: "ArrowDown" });
  assert.equal(document.activeElement.getAttribute("data-prod"), "fish", "o pausado tambem recebe foco (Enter avisa)");
  await key(document.activeElement, { key: "End" });
  assert.equal(document.activeElement.getAttribute("data-prod"), "kuat");
  await key(document.activeElement, { key: "Home" });
  assert.equal(document.activeElement.getAttribute("data-prod"), "trufada");
  // Letra no quadro vai para a busca.
  await key(document.activeElement, { key: "c" });
  assert.equal($("#np-search").value, "c");
  assert.equal(document.activeElement.id, "np-search");
  // Esc no quadro, com a busca escrita, limpa a busca e volta o foco para ela.
  row("coca").focus();
  await key(row("coca"), { key: "Escape" });
  assert.equal($("#np-search").value, "");
  assert.equal(np.outcomes.length, 0);
  await view.unmount();
});

test("Tudo parcial: o que nao cabe recolhe a MAIOR categoria numa linha que abre a categoria inteira", async () => {
  // Caixa de 640 x 420 (o jsdom): 40 lanches + 2 bebidas + 1 promocao nao cabem; recolhe Lanches (a maior).
  const many = Array.from({ length: 40 }, (_, index) =>
    product(`l${index}`, `Lanche ${String(index + 1).padStart(2, "0")}`, 2000 + index, { category: LANCHES, sortOrder: index }),
  );
  const menu = [product("promo1", "Combo do dia", 2990, { category: PROMO }), ...many, ...MENU.filter((item) => item.category === BEBIDAS)];
  const np = setupNovoPedido({ products: menu });
  const view = await np.open();
  assert.ok(board().hasAttribute("data-blocos"), "abriu numa categoria por falta de espaco");
  const rec = $("#np-qboard [data-recolhida]");
  assert.ok(rec, "nenhuma linha recolhida");
  assert.equal(rec.getAttribute("data-recolhida"), "lanches");
  assert.match(rec.getAttribute("aria-label"), /novoPedido\.catalog\.openCategory Lanches 40/);
  assert.match(fitOf(), /recolhidas 1/);
  assert.deepEqual(ids(), ["promo1", "coca", "cocaz"], "o resto inteiro, na ordem (o pausado escondido)");
  // A linha recolhida tem alvo de verdade e esta na roda das setas.
  assert.ok(rec.hasAttribute("data-rv"));
  await click(rec);
  assert.equal(rail("lanches").getAttribute("aria-checked"), "true");
  assert.ok(!board().hasAttribute("data-blocos"));
  // 40 nao cabem na caixa do teste: os primeiros e "Mais N nesta categoria".
  const shown = rows().length;
  assert.ok(shown > 8 && shown < 40, `mostrou ${shown}`);
  assert.match($("#np-qboard .np-qmais").textContent, new RegExp(`novoPedido\\.catalog\\.moreCategory ${40 - shown}`));
  await view.unmount();
});

test("marca: o cardapio e o da marca; a busca acha a outra marca no fim, marcada, e o Enter avisa no lugar", async () => {
  // Fora da loja principal: o X-Salada e so da Burger (o 1o item trava a marca); a Coca e das duas.
  const BURGER = cat("lanches", "Lanches", 1, { brands: [{ brandId: "burger" }], mainStoreHidden: true });
  const PIZZA = cat("pizzas", "Pizzas", 3, { brands: [{ brandId: "pizza" }], mainStoreHidden: true });
  const DRINKS = cat("bebidas", "Bebidas", 2, { brands: [{ brandId: "burger" }, { brandId: "pizza" }] });
  const menu = [
    product("xsalada", "X-Salada", 2890, { category: BURGER }),
    product("calab", "Calabresa salada", 4700, { category: PIZZA }),
    product("coca", "Coca-Cola Lata", 800, { category: DRINKS }),
  ];
  const np = setupNovoPedido({
    products: menu,
    intake: { features: [], store: null, prepMinutes: null, brands: [{ id: "burger", name: "Burger" }, { id: "pizza", name: "Pizzaria" }] },
  });
  const view = await np.open();
  // Pelo 1o item: o 1o item de uma marca so trava a marca e o quadro reencaixa nela.
  assert.ok($("#np-brand"), "o seletor de marca na barra de cima");
  await click(row("xsalada"));
  await settle();
  assert.deepEqual(ids(), ["xsalada", "coca"], "o quadro nao reencaixou na marca do 1o item");
  const search = $("#np-search");
  await input(search, "salada");
  assert.deepEqual(ids(), ["xsalada", "calab"], "a outra marca vem no fim");
  assert.ok(row("calab").hasAttribute("data-other"));
  assert.match(row("calab").textContent, /novoPedido\.catalog\.otherBrand/);
  await key(search, { key: "ArrowDown" });
  await key(search, { key: "Enter" });
  await settle();
  assert.equal(cartQty(), 1, "o produto de outra marca entrou");
  assert.match(row("calab").querySelector(".np-qwarn")?.textContent ?? "", /novoPedido\.catalog\.otherBrandRow Pizzaria/);
  await view.unmount();
});

test("marca de uma categoria so tambem abre em Tudo: o bloco com o cabecalho dela; o trilho fica (Tudo e ela), sem o pe", async () => {
  const menu = MENU.filter((item) => item.category === LANCHES && item.isAvailable);
  const np = setupNovoPedido({ products: menu });
  const view = await np.open();
  assert.ok(board().hasAttribute("data-blocos"), "uma categoria so abriu sem o cabecalho");
  assert.deepEqual(heads(), ["Lanches"]);
  assert.deepEqual($$(".npc-rail [data-chip]").map((element) => element.getAttribute("data-chip")), ["__all", "lanches"]);
  assert.ok(!$("#npc-paused"), "o pe sem pausado nenhum");
  await view.unmount();
});

test("03: o 1o item tocado DENTRO de uma categoria trava a marca e o quadro volta ao Tudo dela (cabecalho, letra do Tudo)", async () => {
  // O caminho da bancada: "Todas" -> abre "Lanches" -> toca o X-Salada (so da Burger) -> a marca trava.
  // O prototipo (`applyBrand`) zera a categoria: o cardapio da marca abre em "Tudo", com os cabecalhos.
  const BURGER = cat("lanches", "Lanches", 1, { brands: [{ brandId: "burger" }], mainStoreHidden: true });
  const PIZZA = cat("pizzas", "Pizzas", 3, { brands: [{ brandId: "pizza" }], mainStoreHidden: true });
  const DRINKS = cat("bebidas", "Bebidas", 2, { brands: [{ brandId: "burger" }, { brandId: "pizza" }] });
  const menu = [
    product("xsalada", "X-Salada", 2890, { category: BURGER }),
    product("xegg", "X-Egg", 2890, { category: BURGER }),
    product("calab", "Calabresa", 4700, { category: PIZZA }),
    product("coca", "Coca-Cola Lata", 800, { category: DRINKS }),
  ];
  const np = setupNovoPedido({
    products: menu,
    intake: { features: [], store: null, prepMinutes: null, brands: [{ id: "burger", name: "Burger" }, { id: "pizza", name: "Pizzaria" }] },
  });
  const view = await np.open();
  await click(rail("lanches"));
  assert.ok(!board().hasAttribute("data-blocos"), "a categoria aberta nao e o Tudo");
  await click(row("xsalada"));
  await settle();
  assert.ok(board().hasAttribute("data-blocos"), "ficou na categoria depois de a marca travar");
  assert.deepEqual(heads(), ["Lanches", "Bebidas"]);
  assert.deepEqual(ids(), ["xegg", "xsalada", "coca"]);
  // Trocar a marca de novo (ou a mesma) com o Tudo aberto nao mexe em nada.
  assert.equal(rail("__all")?.getAttribute("aria-checked"), "true");
  await view.unmount();
});

test("C4 '2 x-burger' com X-Burger e Combo 2 X-Burger: a lista mostra os dois; Enter poe 2 X-Burger; tocar no Combo poe 1", async () => {
  const XB = product("xb", "X-Burger", 2500);
  const COMBO = product("combo", "Combo 2 X-Burger", 4500);
  const np = setupNovoPedido({ products: [XB, COMBO] });
  const view = await np.open();
  const search = $("#np-search");
  search.focus();
  await input(search, "2 x-burger");
  await settle(60);
  const shown = $$("#np-qboard [data-prod]").map((element) => element.dataset.prod).sort();
  assert.deepEqual(shown, ["combo", "xb"], "a busca escondeu um dos dois");
  // Enter poe o destacado com a quantidade DELE; tocar em cada um tambem.
  const lit = $("#np-qboard [data-hl]")?.dataset.prod;
  await key(search, { key: "Enter" });
  await settle(60);
  await input(search, "2 x-burger");
  await settle(60);
  await click($(`#np-qboard [data-prod="${lit === "xb" ? "combo" : "xb"}"]`));
  await settle(450);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  const items = Object.fromEntries(np.calls.direct[0].body.items.map((item) => [item.productId, item.quantity]));
  assert.deepEqual(items, { xb: 2, combo: 1 }, "o numero virou a quantidade errada");
  await view.unmount();
});
