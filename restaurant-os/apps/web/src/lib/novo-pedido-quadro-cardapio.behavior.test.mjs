import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, input } from "./test-support/component-harness.mjs";
import { $, $$, PONTO, clearHeld, key, product, settle, setupNovoPedido, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O CARDAPIO EM CARTOES, NA TELA (Comanda viva, prototipo aprovado em
 * 13/11/2026; so de 1280 px para cima).
 *
 * React de verdade, rede dublada, janela de 1366 px. O jsdom nao desenha nem
 * rola de verdade: o que se prova aqui e o comportamento. Secoes por
 * categoria na ordem do trilho, o pausado atras do "Mostrar pausados" (e no
 * lugar quando mostrado), o trilho que filtra e acompanha a rolagem em
 * "Tudo", o cartao (foto com queda para a inicial, nome sem o sufixo de
 * sabores, etiquetas, "a partir de", "Montar" ou "+", selo da quantidade), a
 * busca ("Resultado para", "Enter adiciona 2x", "Em outra marca"), o aviso no
 * lugar, PgUp/PgDn rolando a regiao e o teclado.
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

const MENU = [
  product("smash", "Smash Duplo", 3890, { category: LANCHES, modifierGroups: [{ modifierGroup: PONTO }] }),
  product("fish", "Fish Burger", 3290, { category: LANCHES, isAvailable: false }),
  product("trufada", "Batata Trufada", 2890, { category: LANCHES }),
  product("coca", "Coca-Cola Lata", 800, { category: BEBIDAS }),
  product("cocaz", "Coca-Cola Zero Lata", 800, { category: BEBIDAS }),
  product("kuat", "Kuat 2 litros", 1500, { category: BEBIDAS, isAvailable: false }),
];

const work = () => $("#np-cards");
const cards = () => $$(".npc-work [data-prod]");
const ids = () => cards().map((element) => element.getAttribute("data-prod"));
const card = (id) => cards().find((element) => element.getAttribute("data-prod") === id);
const heads = () => $$(".npc-work .npc-sec-h .npc-sec-nm").map((element) => element.textContent);
const cartQty = () => $$(".np-cart .np-line").length;
const rail = (id) => $(`.npc-rail [data-chip='${id}']`);
const SELLING = MENU.filter((item) => item.isAvailable);

const option = (id, name, priceCents, extra = {}) => ({ id, name, priceCents, isActive: true, ...extra });
const group = (id, name, modifiers, extra = {}) => ({
  modifierGroup: {
    id,
    name,
    isActive: true,
    isRequired: false,
    minSelected: 0,
    maxSelected: 1,
    pricingMode: "ADDITIVE",
    builderRole: "STANDARD",
    modifiers,
    ...extra,
  },
});
const PIZZA = product("pz", "Pizza Grande - 1 ou 2 sabores", 0, {
  category: LANCHES,
  builderKind: "HALF_AND_HALF",
  imageUrl: "https://img.example/pizza.jpg",
  modifierGroups: [
    group("tamanho", "Tamanho", [option("grande", "Grande", 0, { priceMultiplierBps: 10000 })], {
      builderRole: "SIZE",
      isRequired: true,
      minSelected: 1,
    }),
    group(
      "sabores",
      "Sabores tradicionais",
      [option("calabresa", "Calabresa", 4700), option("quatro", "Quatro queijos", 6400), option("lombo", "Lombo", 6300, { isActive: false })],
      { builderRole: "HALVES", pricingMode: "MAX_OF_SELECTED", isRequired: true, minSelected: 1, maxSelected: 2 },
    ),
  ],
});

test("abre em Tudo: secoes por categoria na ordem do trilho, cabecalho em cada uma; o pausado escondido ate 'Mostrar pausados', e entao NO LUGAR, riscado", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  assert.ok(work(), "a regiao dos cartoes sumiu");
  assert.ok(work().classList.contains("npc-work"), "a regiao que rola nao e a da lista branca");
  assert.deepEqual(heads(), ["Lanches", "Bebidas"]);
  assert.deepEqual($$(".npc-work [data-sec]").map((element) => element.getAttribute("data-sec")), ["lanches", "bebidas"]);
  // Decisao 3 do dono (13/11/2026): fora da busca, o pausado so aparece com o "Mostrar pausados".
  assert.deepEqual(ids(), ["trufada", "smash", "coca", "cocaz"]);
  assert.ok(!$(".np-catalog .np-pager"), "o cardapio nao pagina");
  assert.ok(!$(".np-grid"), "a grade paginada nao aparece na tela larga");
  // As secoes pequenas ficam lado a lado: cada uma diz quantos cartoes de largura quer (ate 4).
  assert.deepEqual($$(".npc-work [data-sec]").map((element) => element.style.getPropertyValue("--n")), ["2", "2"]);
  // O trilho: Tudo marcado, as categorias com quantos VENDEM, e o pe com os pausados.
  const chips = $$(".npc-rail [data-chip]").map((element) => [element.getAttribute("data-chip"), element.querySelector(".npc-rail-ct").textContent]);
  assert.deepEqual(chips, [["__all", "4"], ["lanches", "2"], ["bebidas", "2"]]);
  assert.equal(rail("__all").getAttribute("aria-checked"), "true");
  assert.equal(rail("__all").getAttribute("role"), "radio");
  const foot = $("#npc-paused");
  assert.match(foot.getAttribute("aria-label"), /novoPedido\.catalog\.showPaused, novoPedido\.catalog\.pausedCount 2/);
  await click(foot);
  // A ordem da vitrine: o Fish Burger (pausado) fica entre os lanches, onde o caixa decorou.
  assert.deepEqual(ids(), ["trufada", "fish", "smash", "coca", "cocaz", "kuat"]);
  // Com os pausados a vista, o numero da categoria e o de cartoes que ela mostra (bancada 13/11).
  const shownChips = $$(".npc-rail [data-chip]").map((element) => [element.getAttribute("data-chip"), element.querySelector(".npc-rail-ct").textContent]);
  assert.deepEqual(shownChips, [["__all", "6"], ["lanches", "3"], ["bebidas", "3"]]);
  assert.equal(card("fish").getAttribute("aria-disabled"), "true");
  assert.match(card("fish").querySelector(".npc-pr").textContent, /novoPedido\.catalog\.pausedTag/);
  assert.ok(!card("fish").querySelector(".npc-act"), "o pausado com a acao de por");
  assert.match(card("fish").getAttribute("aria-label"), /novoPedido\.catalog\.tilePaused Fish Burger/);
  await click($("#npc-paused"));
  assert.deepEqual(ids(), ["trufada", "smash", "coca", "cocaz"]);
  await view.unmount();
});

test("o trilho filtra: tocar numa categoria mostra so ela; Tudo esta sempre la e volta; categoria so de pausados some com eles", async () => {
  const SOBREMESA = cat("doce", "Sobremesas", 3);
  const menu = [...MENU, product("pudim", "Pudim", 1200, { category: SOBREMESA, isAvailable: false })];
  const np = setupNovoPedido({ products: menu });
  const view = await np.open();
  assert.ok(!rail("doce"), "a categoria so de pausados apareceu com eles escondidos");
  await click(rail("bebidas"));
  assert.equal(rail("bebidas").getAttribute("aria-checked"), "true");
  assert.equal(rail("__all").getAttribute("aria-checked"), "false");
  assert.deepEqual(ids(), ["coca", "cocaz"]);
  assert.deepEqual(heads(), ["Bebidas"]);
  await click(rail("__all"));
  assert.equal(ids().length, SELLING.length);
  await click($("#npc-paused"));
  assert.ok(rail("doce"), "a categoria so de pausados nao voltou com eles");
  assert.equal(rail("doce").querySelector(".npc-rail-ct").textContent, "1", "a categoria so de pausados nao conta o pausado a vista");
  const stops = $$(".npc-rail [role='radio']").filter((element) => element.tabIndex === 0);
  assert.equal(stops.length, 1);
  assert.equal(stops[0].getAttribute("data-chip"), "__all");
  await view.unmount();
});

test("o trilho acompanha a rolagem em Tudo: a secao que passou do topo ganha a marca; no topo, a primeira; no fim, a ultima; tocar filtra e zera", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const region = work();
  const sections = $$(".npc-work [data-sec]");
  // O jsdom nao desenha: a regiao comeca em 100 e a 2a secao (Bebidas) ja passou do topo.
  region.getBoundingClientRect = () => ({ top: 100, bottom: 520, left: 0, right: 640, width: 640, height: 420 });
  sections[0].getBoundingClientRect = () => ({ top: -300, bottom: 40, left: 0, right: 300, width: 300, height: 340 });
  sections[1].getBoundingClientRect = () => ({ top: 120, bottom: 400, left: 0, right: 300, width: 300, height: 280 });
  const scroll = async (top) => {
    region.scrollTop = top;
    await act(async () => {
      region.dispatchEvent(new window.Event("scroll"));
    });
    await settle(40);
  };
  await scroll(400);
  assert.ok(rail("bebidas").hasAttribute("data-spy"), "o trilho nao acompanhou a rolagem");
  assert.ok($(".npc-rail").hasAttribute("data-spying"));
  // O filtro continua "Tudo" para o leitor de tela: so o desenho acompanha.
  assert.equal(rail("__all").getAttribute("aria-checked"), "true");
  assert.equal(rail("bebidas").getAttribute("aria-checked"), "false");
  await scroll(0);
  assert.ok(rail("lanches").hasAttribute("data-spy"), "no topo a primeira secao ficou sem a marca");
  assert.ok(!rail("bebidas").hasAttribute("data-spy"));
  // No fim da regiao a ultima secao ganha a marca, mesmo sem o cabecalho passar do topo.
  sections[1].getBoundingClientRect = () => ({ top: 300, bottom: 520, left: 0, right: 300, width: 300, height: 220 });
  Object.defineProperty(region, "scrollHeight", { configurable: true, value: 820 });
  Object.defineProperty(region, "clientHeight", { configurable: true, value: 420 });
  await scroll(50);
  assert.ok(rail("lanches").hasAttribute("data-spy"), "no meio a marca saiu da secao do topo");
  await scroll(400);
  assert.ok(rail("bebidas").hasAttribute("data-spy"), "no fim da regiao a ultima secao ficou sem a marca");
  await scroll(400);
  await click(rail("lanches"));
  assert.ok(!$(".npc-rail [data-spy]"), "a marca da rolagem ficou depois do filtro");
  assert.deepEqual(heads(), ["Lanches"]);
  await view.unmount();
});

test("o cartao: foto com queda para a inicial, nome sem o sufixo de sabores, etiquetas, preco curto, 'Montar' ou '+'", async () => {
  const np = setupNovoPedido({ products: [PIZZA, ...MENU] });
  const view = await np.open();
  await settle(60);
  const pizza = card("pz");
  // A foto: <img> preguicosa, decorativa; o nome real fica no title e no aria.
  const img = pizza.querySelector(".npc-ph img");
  assert.ok(img, "a foto do produto nao apareceu");
  assert.equal(img.getAttribute("loading"), "lazy");
  assert.equal(img.getAttribute("decoding"), "async");
  assert.equal(img.getAttribute("alt"), "");
  assert.equal(img.getAttribute("src"), "https://img.example/pizza.jpg");
  assert.equal(pizza.getAttribute("title"), "Pizza Grande - 1 ou 2 sabores");
  assert.equal(pizza.querySelector(".npc-nm").textContent, "Pizza Grande", "o sufixo de sabores ficou no nome");
  // Etiquetas pelo detalhe: os sabores a venda e o meio a meio.
  const tags = [...pizza.querySelectorAll(".npc-meta .npc-tag")].map((element) => element.textContent);
  assert.deepEqual(tags, ["novoPedido.catalog.flavors 2", "novoPedido.catalog.halves"]);
  // "a partir de" pequeno em cima e o menor preco grande, curto quando inteiro.
  assert.equal(pizza.querySelector(".npc-val small").textContent, "novoPedido.catalog.fromLabel");
  assert.match(pizza.querySelector(".npc-val b").textContent, /^R\$\s47$/);
  assert.match(pizza.getAttribute("aria-label"), /novoPedido\.catalog\.fromPrice R\$\s47,00/);
  assert.match(pizza.querySelector(".npc-act").textContent, /novoPedido\.catalog\.build/);
  // A queda: a foto que nao carrega vira a inicial do nome.
  await act(async () => {
    img.dispatchEvent(new window.Event("error"));
  });
  await flush();
  assert.ok(!card("pz").querySelector(".npc-ph img"), "a foto quebrada ficou");
  assert.equal(card("pz").querySelector(".npc-ini").textContent, "P");
  // Sem foto: a inicial. Simples: "+" e o preco com centavos; o Smash (com opcoes, preco de base) diz "Montar".
  const coca = card("coca");
  assert.equal(coca.querySelector(".npc-ini").textContent, "C");
  assert.ok(coca.querySelector(".npc-act.npc-plus"), "o simples sem o +");
  assert.match(coca.querySelector(".npc-val b").textContent, /^R\$\s8$/);
  assert.ok(!coca.querySelector(".npc-meta"), "o simples ganhou etiquetas");
  assert.match(card("trufada").querySelector(".npc-val b").textContent, /^R\$\s28,90$/);
  assert.match(card("smash").querySelector(".npc-act").textContent, /novoPedido\.catalog\.build/);
  assert.deepEqual([...card("smash").querySelectorAll(".npc-tag")].map((element) => element.textContent), ["novoPedido.catalog.choices 2"]);
  assert.ok(!card("smash").querySelector(".npc-val small"), "preco de base nao e 'a partir de'");
  assert.match(coca.getAttribute("aria-label"), /^novoPedido\.catalog\.tile Coca-Cola Lata R\$\s8,00/);
  await view.unmount();
});

test("enquanto o detalhe nao chega, o lugar da etiqueta e do preco fica guardado (sem pulo)", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const np = setupNovoPedido({
    products: [PIZZA, ...MENU],
    productDetail: async (id) => {
      await gate;
      return [PIZZA, ...MENU].find((item) => item.id === id);
    },
  });
  const view = await np.open();
  const pizza = card("pz");
  assert.ok(pizza.querySelector(".npc-meta .npc-tag[data-wait]"), "a etiqueta nao guardou o lugar");
  assert.ok(pizza.querySelector(".npc-val b.npc-wait"), "o preco nao guardou o lugar");
  assert.equal(pizza.querySelector(".npc-val small").textContent, "novoPedido.catalog.fromLabel");
  release();
  await settle(60);
  assert.ok(!card("pz").querySelector("[data-wait], .npc-wait"), "o lugar guardado ficou depois do detalhe");
  await view.unmount();
});

test("selo da quantidade ja na comanda no cartao; tocar o simples poe na comanda", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  assert.ok(!card("coca").querySelector(".np-q"));
  await click(card("coca"));
  await click(card("coca"));
  await settle();
  assert.equal(card("coca").querySelector(".np-q.npc-q")?.textContent, "2");
  assert.ok(card("coca").hasAttribute("data-in"));
  assert.match(card("coca").getAttribute("aria-label"), /novoPedido\.catalog\.tileInCart 2/);
  await view.unmount();
});

test("a busca: 'Resultado para', a dica do Enter, nada encontrado no lugar; a regiao recomeca do topo", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const search = $("#np-search");
  assert.ok(search.closest(".np-head"), "a busca mora no cabecalho");
  work().scrollTop = 300;
  await input(search, "coca");
  assert.equal(work().scrollTop, 0, "a busca abriu no meio da rolagem de antes");
  assert.ok(work().hasAttribute("data-search"));
  assert.deepEqual(ids(), ["coca", "cocaz"]);
  assert.match($(".npc-work .npc-sec-h").textContent, /novoPedido\.catalog\.resultFor coca/);
  assert.match($(".npc-work .npc-sec-note").textContent, /novoPedido\.catalog\.enterFirst/);
  assert.match($("#np-qcap").textContent, /novoPedido\.catalog\.count 2/);
  assert.doesNotMatch($("#np-qcap").textContent, /prices/, "a legenda ainda fala do preco curto do quadro");
  await input(search, "pastel");
  assert.equal(cards().length, 0);
  assert.match($(".npc-work .npc-nada").textContent, /novoPedido\.catalog\.nothing pastel/);
  await view.unmount();
});

test("'2 coca' + Enter poe 2; o destacado leva '2x' e a dica diz 'Enter adiciona 2x'; seta troca o destacado", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const search = $("#np-search");
  await input(search, "2 coca");
  const best = card("coca");
  assert.ok(best.hasAttribute("data-hl"), "o 1o que vende e o destacado");
  assert.equal(best.tabIndex, 0, "o destacado e a parada de Tab");
  assert.match(best.querySelector(".npc-pre")?.textContent ?? "", /novoPedido\.catalog\.qtyPrefix 2/);
  assert.match($(".npc-work .npc-sec-note").textContent, /novoPedido\.catalog\.enterAddsQty 2/);
  assert.match($(".npc-work .npc-sec-h").textContent, /novoPedido\.catalog\.resultFor coca/, "o numero entrou no 'Resultado para'");
  assert.match(best.getAttribute("aria-label"), /novoPedido\.catalog\.enterAdds 2/);
  await key(search, { key: "Enter" });
  await settle();
  const lines = $$(".np-cart .np-line");
  assert.equal(lines.length, 1);
  assert.match(lines[0].textContent, /Coca-Cola Lata/);
  // A quantidade: o "2x" (abaixo de 1280) ou o "- 2 +" da Comanda viva.
  assert.match(lines[0].querySelector(".npk-q, .np-qty")?.textContent ?? "", /^2/);
  await input(search, "coca");
  assert.equal(card("coca").querySelector(".np-q")?.textContent, "2");
  assert.ok(!card("coca").querySelector(".npc-pre"), "sem quantidade, sem o '1x'");
  await key(search, { key: "ArrowDown" });
  assert.ok(card("cocaz").hasAttribute("data-hl"));
  assert.ok(!card("coca").hasAttribute("data-hl"));
  await view.unmount();
});

test("na busca o pausado aparece riscado; o destacado pula ele; Enter ou toque num pausado avisa 'acabou' NO LUGAR e a comanda fica igual", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  const search = $("#np-search");
  await input(search, "burger");
  assert.deepEqual(ids(), ["fish"], "a busca escondeu o pausado");
  assert.equal(card("fish").getAttribute("aria-disabled"), "true");
  assert.ok(!card("fish").hasAttribute("data-hl"), "o pausado nao e o destacado");
  assert.ok(!$(".npc-work .npc-sec-note"), "sem nada que venda, sem dica do Enter");
  await input(search, "kuat");
  await key(search, { key: "Enter" });
  await settle();
  assert.equal(cartQty(), 0, "o pausado entrou na comanda");
  const warn = card("kuat").querySelector(".npc-warn");
  assert.match(warn?.textContent ?? "", /novoPedido\.catalog\.pausedCard/);
  assert.equal(warn.getAttribute("role"), "status");
  assert.ok(!$(".np-toast, [data-toast]"), "o aviso virou toast");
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
  assert.ok(!work().hasAttribute("data-search"));
  assert.equal(ids().length, SELLING.length);
  await view.unmount();
});

test("teclado dos cartoes: uma parada de Tab, setas pelo vizinho, letra digitada vai para a busca, Esc limpa a busca", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  await click($("#npc-paused"));
  const stops = cards().filter((element) => element.tabIndex === 0);
  assert.equal(stops.length, 1, "os cartoes tem uma parada de Tab so");
  assert.equal(stops[0].getAttribute("data-prod"), "trufada", "a parada e o 1o cartao, nao o cabecalho");
  stops[0].focus();
  await key(stops[0], { key: "ArrowDown" });
  assert.equal(document.activeElement.getAttribute("data-prod"), "fish", "o pausado tambem recebe foco (Enter avisa)");
  await key(document.activeElement, { key: "End" });
  assert.equal(document.activeElement.getAttribute("data-prod"), "kuat");
  await key(document.activeElement, { key: "Home" });
  assert.equal(document.activeElement.getAttribute("data-prod"), "trufada");
  await key(document.activeElement, { key: "c" });
  assert.equal($("#np-search").value, "c");
  assert.equal(document.activeElement.id, "np-search");
  card("coca").focus();
  await key(card("coca"), { key: "Escape" });
  assert.equal($("#np-search").value, "");
  assert.equal(np.outcomes.length, 0);
  await view.unmount();
});

test("PgDn e PgUp rolam a regiao dos cartoes (fora de campo de texto); o modal nao fecha nem pagina", async () => {
  const many = Array.from({ length: 40 }, (_, index) =>
    product(`l${index}`, `Lanche ${String(index + 1).padStart(2, "0")}`, 2000 + index, { category: LANCHES, sortOrder: index }),
  );
  const np = setupNovoPedido({ products: many });
  const view = await np.open();
  const region = work();
  assert.equal(cards().length, 40, "os cartoes nao estao todos na regiao");
  card("l0").focus();
  assert.equal(region.scrollTop, 0);
  await key(card("l0"), { key: "PageDown" });
  const down = region.scrollTop;
  assert.ok(down > 0, `PgDn nao rolou (${down})`);
  await key(document.activeElement, { key: "PageDown" });
  assert.ok(region.scrollTop > down, "o 2o PgDn nao rolou mais");
  await key(document.activeElement, { key: "PageUp" });
  assert.equal(region.scrollTop, down);
  assert.equal(np.outcomes.length, 0);
  await view.unmount();
});

test("marca: o cardapio e o da marca; a busca mostra 'Em outra marca' com a marca dona; o toque avisa no lugar e na faixa 'Trocar a marca'", async () => {
  // Fora da loja principal: o X-Salada e so da Burger (o 1o item trava a marca); a Coca e das duas.
  const BURGER = cat("lanches", "Lanches", 1, { brands: [{ brandId: "burger" }], mainStoreHidden: true });
  const PIZZAS = cat("pizzas", "Pizzas", 3, { brands: [{ brandId: "pizza" }], mainStoreHidden: true });
  const DRINKS = cat("bebidas", "Bebidas", 2, { brands: [{ brandId: "burger" }, { brandId: "pizza" }] });
  const menu = [
    product("xsalada", "X-Salada", 2890, { category: BURGER }),
    product("calab", "Calabresa salada", 4700, { category: PIZZAS }),
    product("coca", "Coca-Cola Lata", 800, { category: DRINKS }),
  ];
  const np = setupNovoPedido({
    products: menu,
    intake: { features: [], store: null, prepMinutes: null, brands: [{ id: "burger", name: "Burger" }, { id: "pizza", name: "Pizzaria" }] },
  });
  const view = await np.open();
  await click(card("xsalada"));
  await settle();
  assert.deepEqual(ids(), ["xsalada", "coca"], "o cardapio nao virou o da marca do 1o item");
  const search = $("#np-search");
  await input(search, "salada");
  assert.deepEqual(ids(), ["xsalada", "calab"], "a outra marca vem no fim");
  const other = $(".npc-work [data-other-sec]");
  assert.ok(other, "sem a secao 'Em outra marca'");
  assert.match(other.querySelector(".npc-sec-h").textContent, /novoPedido\.catalog\.otherSection/);
  assert.ok(other.contains(card("calab")));
  assert.ok(card("calab").hasAttribute("data-other"));
  assert.match(card("calab").querySelector("[data-tone='brand']").textContent, /Pizzaria/);
  await key(search, { key: "ArrowDown" });
  await key(search, { key: "Enter" });
  await settle();
  assert.equal(cartQty(), 1, "o produto de outra marca entrou");
  assert.match(card("calab").querySelector(".npc-warn")?.textContent ?? "", /novoPedido\.catalog\.otherBrandRow Pizzaria/);
  // Com itens, a faixa avisa sem o "Trocar a marca" (a regra de hoje).
  assert.match($(".npc-warnbar").textContent, /novoPedido\.catalog\.warnBrand Pizzaria/);
  assert.ok(!$("#np-brandswitch"), "trocar a marca com itens pela faixa");
  await view.unmount();
});

test("a 1a marca travada DENTRO de uma categoria volta ao Tudo dela (cabecalhos de novo)", async () => {
  const BURGER = cat("lanches", "Lanches", 1, { brands: [{ brandId: "burger" }], mainStoreHidden: true });
  const PIZZAS = cat("pizzas", "Pizzas", 3, { brands: [{ brandId: "pizza" }], mainStoreHidden: true });
  const DRINKS = cat("bebidas", "Bebidas", 2, { brands: [{ brandId: "burger" }, { brandId: "pizza" }] });
  const menu = [
    product("xsalada", "X-Salada", 2890, { category: BURGER }),
    product("xegg", "X-Egg", 2890, { category: BURGER }),
    product("calab", "Calabresa", 4700, { category: PIZZAS }),
    product("coca", "Coca-Cola Lata", 800, { category: DRINKS }),
  ];
  const np = setupNovoPedido({
    products: menu,
    intake: { features: [], store: null, prepMinutes: null, brands: [{ id: "burger", name: "Burger" }, { id: "pizza", name: "Pizzaria" }] },
  });
  const view = await np.open();
  await click(rail("lanches"));
  assert.deepEqual(heads(), ["Lanches"]);
  await click(card("xsalada"));
  await settle();
  assert.equal(rail("__all")?.getAttribute("aria-checked"), "true", "ficou na categoria depois de a marca travar");
  assert.deepEqual(heads(), ["Lanches", "Bebidas"]);
  assert.deepEqual(ids(), ["xegg", "xsalada", "coca"]);
  await view.unmount();
});

test("C4 '2 x-burger' com X-Burger e Combo 2 X-Burger: a busca mostra os dois; Enter poe 2 X-Burger; tocar no Combo poe 1", async () => {
  const XB = product("xb", "X-Burger", 2500);
  const COMBO = product("combo", "Combo 2 X-Burger", 4500);
  const np = setupNovoPedido({ products: [XB, COMBO] });
  const view = await np.open();
  const search = $("#np-search");
  search.focus();
  await input(search, "2 x-burger");
  await settle(60);
  assert.deepEqual(ids().sort(), ["combo", "xb"], "a busca escondeu um dos dois");
  const lit = $(".npc-work [data-hl]")?.dataset.prod;
  await key(search, { key: "Enter" });
  await settle(60);
  await input(search, "2 x-burger");
  await settle(60);
  await click(card(lit === "xb" ? "combo" : "xb"));
  await settle(450);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  const items = Object.fromEntries(np.calls.direct[0].body.items.map((item) => [item.productId, item.quantity]));
  assert.deepEqual(items, { xb: 2, combo: 1 }, "o numero virou a quantidade errada");
  await view.unmount();
});
