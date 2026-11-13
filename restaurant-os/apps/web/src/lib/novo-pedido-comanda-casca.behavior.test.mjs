import assert from "node:assert/strict";
import test from "node:test";
import { click, loadComponent, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, key, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";
import { freeTable, openMesa, salao, tableTile } from "./test-support/salao-fake.mjs";

/*
 * A CASCA DA COMANDA VIVA (Onda 1, 13/11/2026; so de 1280 px para cima).
 *
 * React de verdade, rede dublada, janela de 1366 px. O que se prova: os tres
 * trilhos (categorias | cardapio | comanda), as marcas em botoes com a regra
 * de hoje para trocar com itens (decisao 4 do dono: fica o que as duas
 * vendem, confirma na faixa do topo do cardapio, Esc e "Cancelar" devolvem o
 * foco a marca; sem itens, tocar a escolhida volta para "Pelo 1o item"), a
 * pilula da loja online no lugar da faixa (e a faixa de antes a 1024 px), e
 * na Mesa o botao parado de marca e o trilho por marca.
 */

const setWidth = (width) => {
  globalThis.innerWidth = width;
  window.innerWidth = width;
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
  setWidth(1366);
});

test.afterEach(async () => {
  await unmountAll();
  setWidth(1366);
});

const cat = (id, name, sortOrder, extra = {}) => ({ id, name, sortOrder, isActive: true, brands: [], ...extra });
const BURGER = cat("lanches", "Lanches", 1, { brands: [{ brandId: "burger" }], mainStoreHidden: true });
const PIZZA = cat("pizzas", "Pizzas", 3, { brands: [{ brandId: "pizza" }], mainStoreHidden: true });
const DRINKS = cat("bebidas", "Bebidas", 2, { brands: [{ brandId: "burger" }, { brandId: "pizza" }] });
const MENU = [
  product("xsalada", "X-Salada", 2890, { category: BURGER }),
  product("calab", "Calabresa", 4700, { category: PIZZA }),
  product("coca", "Coca-Cola Lata", 800, { category: DRINKS }),
];
const BRANDS = { features: [], store: null, prepMinutes: null, brands: [{ id: "burger", name: "Burger" }, { id: "pizza", name: "Pizzaria" }] };

const brandButton = (name) => $$(".npc-brands button").find((element) => element.textContent.includes(name));
const lines = () => $$(".np-cart .np-line");

test("os tres trilhos chapados: trilho | cardapio | comanda, colunas do corpo; o cabecalho com a busca", async () => {
  const np = setupNovoPedido({ products: MENU, intake: BRANDS });
  const view = await np.open();
  const body = $(".np-body.npc");
  assert.ok(body, "o corpo da Comanda viva sumiu");
  assert.ok(body.hasAttribute("data-rail"), "o corpo nao sabe que tem trilho");
  const columns = [...body.children].map((element) => element.className);
  assert.deepEqual(columns, ["npc-rail", "np-col np-work", "np-col np-cart npk"], "as tres colunas fora de ordem");
  const work = $(".np-body.npc > .np-work");
  assert.ok(work.querySelector(".npc-cat > .npc-work [data-prod]"), "o cardapio fora da coluna dele");
  assert.ok(!work.querySelector(".npc-rail"), "o trilho ficou dentro do cardapio");
  assert.ok($(".np-body.npc > .np-cart .np-primary"), "a comanda saiu do lado");
  const head = $(".np-head.npc-head");
  assert.ok(head, "o cabecalho da Comanda viva sumiu");
  assert.ok(head.querySelector("#np-search"), "a busca saiu do cabecalho");
  assert.ok(head.querySelector(".np-seg[role='radiogroup']"), "o canal saiu do cabecalho");
  assert.ok(head.querySelector("#np-close"));
  await view.unmount();
});

test("marcas em botoes: o 1o item trava a marca; trocar com itens confirma na faixa (fica o que as duas vendem); Esc devolve o foco a marca", async () => {
  const np = setupNovoPedido({ products: MENU, intake: BRANDS });
  const view = await np.open();
  const group = $(".npc-brands");
  assert.equal(group.getAttribute("role"), "group");
  assert.match(group.getAttribute("aria-label"), /novoPedido\.brand\.menu/);
  // A loja principal e as duas marcas; nenhuma marcada (pelo 1o item); o `#np-brand` e o 1o botao.
  assert.equal($$(".npc-brands button").length, 3);
  assert.ok($$(".npc-brands button").every((element) => element.getAttribute("aria-pressed") === "false"));
  assert.ok($("#np-brand") === $$(".npc-brands button")[0], "o #np-brand nao e o 1o botao");
  // Nenhuma marca escolhida: a legenda curta "Pelo 1o item", lida pelo leitor de tela no grupo.
  assert.equal($("#npc-brand-hint")?.textContent, "novoPedido.brand.byFirst");
  assert.equal(group.getAttribute("aria-describedby"), "npc-brand-hint");
  await click(tile("X-Salada"));
  await click(tile("Coca-Cola Lata"));
  await settle();
  assert.equal(brandButton("Burger").getAttribute("aria-pressed"), "true", "o 1o item nao travou a marca");
  assert.ok($("#np-brand") === brandButton("Burger"), "o #np-brand nao seguiu a marca escolhida");
  assert.ok(!$("#npc-brand-hint"), "a legenda do 1o item ficou com a marca escolhida");
  assert.ok(!$(".npc-brands").hasAttribute("aria-describedby"));
  assert.equal(lines().length, 2);

  // Trocar para a Pizzaria tiraria o X-Salada: a faixa pergunta, nada muda ainda.
  const pizza = brandButton("Pizzaria");
  await click(pizza);
  const bar = $(".npc-bar");
  assert.ok(bar, "a troca com itens nao confirmou");
  assert.ok(bar.closest(".np-work"), "a faixa nao esta no topo do cardapio");
  assert.match(bar.textContent, /novoPedido\.brand\.bar Burger Pizzaria/);
  assert.match(bar.textContent, /novoPedido\.brand\.keep 1/);
  assert.match(bar.textContent, /novoPedido\.brand\.leave 1/);
  assert.ok(document.activeElement?.hasAttribute("data-autofocus"), "o foco nao entrou no Cancelar");
  assert.equal(brandButton("Burger").getAttribute("aria-pressed"), "true");
  assert.ok(!$(".np-pop"), "a confirmacao abriu tambem o menu flutuante");
  // Esc: a faixa fecha, nada muda, o foco volta a marca tocada.
  await key(document.activeElement, { key: "Escape" });
  await settle();
  assert.ok(!$(".npc-bar"), "o Esc nao fechou a faixa");
  assert.equal(np.outcomes.length, 0, "o Esc fechou o modal");
  assert.equal(lines().length, 2);
  assert.ok(document.activeElement === brandButton("Pizzaria"), "o foco nao voltou a marca");

  // De novo, agora trocando: fica a Coca (as duas vendem), sai o X-Salada.
  await click(brandButton("Pizzaria"));
  const go = $$(".npc-bar .np-btn").find((element) => element.getAttribute("data-v") === "primary");
  assert.match(go.textContent, /novoPedido\.brand\.switchKeep 1/);
  await click(go);
  await settle();
  assert.ok(!$(".npc-bar"));
  assert.equal(brandButton("Pizzaria").getAttribute("aria-pressed"), "true");
  assert.equal(lines().length, 1);
  assert.match(lines()[0].textContent, /Coca-Cola Lata/);
  await view.unmount();
});

test("marca sem itens: troca direto; tocar a escolhida de novo volta para 'Pelo 1o item'", async () => {
  const np = setupNovoPedido({ products: MENU, intake: BRANDS });
  const view = await np.open();
  await click(brandButton("Pizzaria"));
  await settle();
  assert.ok(!$(".npc-bar"), "sem itens nao ha o que confirmar");
  assert.equal(brandButton("Pizzaria").getAttribute("aria-pressed"), "true");
  assert.ok(!tile("X-Salada"), "o cardapio nao virou o da Pizzaria");
  assert.match(brandButton("Pizzaria").getAttribute("title"), /novoPedido\.brand\.unpick/);
  await click(brandButton("Pizzaria"));
  await settle();
  assert.ok($$(".npc-brands button").every((element) => element.getAttribute("aria-pressed") === "false"));
  assert.ok(tile("X-Salada") && tile("Calabresa"), "pelo 1o item mostra todas as marcas");
  // Com itens, tocar a escolhida nao faz nada (o "Pelo 1o item" so existe sem itens, como o menu de antes).
  await click(tile("Calabresa"));
  await settle();
  assert.equal(brandButton("Pizzaria").getAttribute("aria-pressed"), "true");
  await click(brandButton("Pizzaria"));
  await settle();
  assert.equal(brandButton("Pizzaria").getAttribute("aria-pressed"), "true");
  assert.equal(lines().length, 1);
  await view.unmount();
});

test("loja online fechada: a pilula no cabecalho (o texto inteiro no titulo e no leitor de tela), sem a faixa", async () => {
  const np = setupNovoPedido({ intake: { features: [], store: { openNow: false }, prepMinutes: null, brands: [] } });
  const view = await np.open();
  await waitFor(() => $("#np-store"), "a pilula da loja nao apareceu");
  const pill = $("#np-store");
  assert.ok(pill.closest(".np-head"), "a pilula fora do cabecalho");
  assert.equal(pill.getAttribute("title"), "novoPedido.banner.closed");
  assert.match(pill.querySelector(".npc-store-tx").textContent, /novoPedido\.banner\.pillClosed/);
  assert.equal(pill.querySelector(".npc-store-tx").getAttribute("aria-hidden"), "true");
  assert.equal(pill.querySelector(".np-sr").textContent, "novoPedido.banner.closed");
  assert.ok(!$(".np-banner"), "a faixa de antes ficou junto");
  await view.unmount();
});

test("loja online pausada: a pilula diz pausada", async () => {
  const np = setupNovoPedido({ intake: { features: [], store: { paused: true }, prepMinutes: null, brands: [] } });
  const view = await np.open();
  await waitFor(() => $("#np-store"), "a pilula da loja nao apareceu");
  const pill = $("#np-store");
  assert.match(pill.querySelector(".npc-store-tx").textContent, /novoPedido\.banner\.pillPaused/);
  assert.equal(pill.getAttribute("title"), "novoPedido.banner.pausedNoTime");
  await view.unmount();
});

test("abaixo de 1280 nada muda: a faixa da loja, o seletor de marca em menu, sem trilho", async () => {
  setWidth(1024);
  const np = setupNovoPedido({ products: MENU, intake: { ...BRANDS, store: { openNow: false } } });
  const view = await np.open();
  await waitFor(() => $(".np-banner"), "a faixa da loja sumiu a 1024");
  assert.ok(!$("#np-store"), "a pilula apareceu a 1024");
  assert.ok(!$(".npc-rail") && !$(".npc-head") && !$(".npc-brands"), "a casca nova apareceu a 1024");
  assert.equal($("#np-brand")?.getAttribute("aria-haspopup"), "menu", "o seletor de marca deixou de ser o menu");
  await view.unmount();
});

test("Mesa: o botao parado de marca e o trilho por marca (o cabecalho escondido do leitor de tela)", async () => {
  const sal = salao({ tables: [freeTable("t5", "05")] });
  const { view } = await openMesa(sal, { products: MENU, intake: BRANDS });
  const all = $(".npc-brand-all");
  assert.ok(all && all.classList.contains("np-static"), "a Mesa ofereceu marca");
  assert.match(all.textContent, /novoPedido\.brand\.mesaAll/);
  assert.ok(!$(".npc-brands"));
  // O passo 1 (a mesa) nao tem trilho: o corpo fica com duas colunas.
  assert.ok(!$(".npc-rail") && !$(".np-body.npc").hasAttribute("data-rail"), "o trilho apareceu no passo da mesa");
  await click(tableTile("05"));
  await waitFor(() => $("#np-go-menu, #np-skip"), "faltou o caminho para os itens");
  await click($("#np-go-menu") ?? $("#np-skip"));
  await waitFor(() => $(".npc-rail"), "o trilho nao abriu na Mesa");
  const heads = $$(".npc-rail-h");
  assert.deepEqual(heads.map((element) => element.textContent), ["novoPedido.brand.main", "Burger", "Pizzaria"]);
  assert.ok(heads.every((element) => element.getAttribute("aria-hidden") === "true"));
  assert.deepEqual(
    $$(".npc-rail [role='radio']").map((element) => element.getAttribute("data-chip")),
    ["__all", "bebidas", "lanches", "pizzas"],
  );
  await view.unmount();
});

test("a prateleira (B5): o pausado so aparece com o pe do trilho, menos o que vendia na abertura e acabou depois", () => {
  const { shelfEntries } = loadComponent("features/novo-pedido/model/catalog-model.ts");
  const entry = (id, unavailable) => ({ product: { id }, unavailable, hasChoices: false, otherBrand: false });
  const list = [entry("a", null), entry("b", "paused"), entry("c", "paused")];
  const ids = (out) => out.map((item) => item.product.id).join(",");
  assert.equal(ids(shelfEntries(list, false, null)), "a");
  assert.equal(ids(shelfEntries(list, false, new Set(["a", "c"]))), "a,c", "o que vendia na abertura sumiu");
  assert.equal(ids(shelfEntries(list, true, null)), "a,b,c");
});
