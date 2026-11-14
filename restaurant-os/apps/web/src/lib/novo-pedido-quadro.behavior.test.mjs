import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, input, PASSTHROUGH, waitFor } from "./test-support/component-harness.mjs";
import { $, DESENHO_NOVO, $$, button, clearHeld, key, OWNER, product, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";
import { freeTable, openMesa, pickAndItems, salao, writes } from "./test-support/salao-fake.mjs";

/*
 * A MONTAGEM EM FOLHA (Comanda viva, prototipo aprovado em 13/11/2026; de
 * 1280 px para cima), com React de verdade. Reescrita caso a caso do Quadro
 * de 11/11: as regras de toque, teclado, metades, montagem guardada e sacola
 * cheia sao as mesmas; a gaveta e a pilula da sacola sairam (a comanda fica a
 * vista ao lado da folha). O jsdom nao mede caixa (640 x 420, o fixture) nem
 * rola. Cada caso cita a regra da especificacao (R1-R17 do plano).
 */

// O jsdom nao tem geometria: aqui um elemento "aparece" quando nada acima dele
// esta escondido (as setas andam so pelo que esta a vista).
const baseRects = window.Element.prototype.getClientRects;
window.Element.prototype.getClientRects = function rects() {
  if (!this.isConnected || this.closest("[hidden]")) return baseRects.call(this);
  return [{ left: 0, top: 0, width: 10, height: 10 }];
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const option = (id, name, priceCents, extra = {}) => ({ id, name, priceCents, isActive: true, ...extra });
const CALABRESA_JPG = "https://cdn.example.test/sabores/calabresa.jpg";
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
const PIZZA = product("pz", "Pizza Tradicional Grande", 0, {
  builderKind: "HALF_AND_HALF",
  modifierGroups: [
    group("tamanho", "Tamanho", [option("broto", "Broto", 0, { priceMultiplierBps: 6000 }), option("grande", "Grande", 0, { priceMultiplierBps: 10000 })], {
      builderRole: "SIZE",
      isRequired: true,
      minSelected: 1,
    }),
    group(
      "sabores",
      "Sabores tradicionais",
      [
        option("calabresa", "Calabresa 1", 4700, { description: "Calabresa fatiada e cebola", imageUrl: CALABRESA_JPG }),
        option("quatro", "Quatro queijos", 6400, { description: "Mussarela, provolone, parmesao e catupiry" }),
        option("bacon", "Bacon", 5700, { description: "Mussarela e bacon crocante" }),
        option("lombo", "Lombo", 6300, { isActive: false, description: "Lombo canadense" }),
        option("brocolis", "Brocolis com bacon", 6000, { description: "Brocolis, alho e bacon" }),
        option("mussarela", "Mussarela", 4900, { description: "Mussarela e tomate" }),
        option("portuguesa", "Portuguesa", 6100, { description: "Presunto, ovo, ervilha e palmito" }),
      ],
      { builderRole: "HALVES", pricingMode: "MAX_OF_SELECTED", isRequired: true, minSelected: 1, maxSelected: 2 },
    ),
    group("borda", "Massa e borda", [option("tradicional", "Massa Tradicional + Borda Tradicional", 0), option("cheddar", "Massa Tradicional + Borda Cheddar", 1500)], {
      isRequired: true,
      minSelected: 1,
    }),
  ],
});
const COCA = product("coca", "Coca-Cola 2 litros", 1800);

const row = (name) => $$(".npm [data-flv]").find((element) => element.querySelector("[data-nome]")?.textContent.replace(/ |‑/g, (c) => (c === "‑" ? "-" : " ")) === name);
const opt = (name) => $$(".npm [data-opt]").find((element) => element.getAttribute("title") === name);
const field = () => $("#np-flv-q");
const status = () => $("[data-status]")?.textContent ?? "";
const tap = async (element) => {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
  await flush();
};
async function typeIn(element, text) {
  element.focus();
  await input(element, text);
}
async function openPizza(options = {}) {
  const np = setupNovoPedido({ products: [PIZZA, COCA], ...options });
  const view = await np.open();
  await click(tile("Pizza Tradicional Grande"));
  if (!options.productDetail) await waitFor(() => row("Calabresa 1"), "a folha da montagem nao abriu");
  // O foco inicial da montagem chega dois quadros depois (act.focus): espera.
  await settle(60);
  return { np, view };
}

test("a folha: sabores em cartoes (foto ou inicial, recheio, preco curto), pausado no lugar, grupos menores com o nome real e a comanda a vista", async () => {
  const { view } = await openPizza();
  assert.ok($(".npm"), "a 1366 px a montagem e a folha");
  assert.ok(!$(".np-build"), "o Builder paginado nao aparece de 1280 px para cima");
  assert.ok(!$(".np-pager"), "sem paginador");
  // A folha cobre o trilho e o cardapio; a comanda fica ao lado (sem gaveta nem pilula).
  assert.ok($(".np-body > .npm-col .npm"), "a folha nao e a 1a coluna do corpo");
  assert.ok(!$(".npc-rail") && !$(".np-catalog"), "o trilho ou o cardapio ficaram a vista com a folha");
  assert.ok($(".np-body > .np-cart"), "a comanda saiu da vista durante a montagem");
  assert.ok(!$("#np-pill") && !$("[data-gaveta]") && !$("#npq-drawer"), "a pilula ou a gaveta da sacola voltaram");
  const names = $$(".npm [data-flv] [data-nome]").map((element) => element.textContent.replace(/ /g, " "));
  assert.deepEqual(names, ["Calabresa 1", "Quatro queijos", "Bacon", "Lombo", "Brocolis com bacon", "Mussarela", "Portuguesa"], "a ordem do cadastro, o pausado no lugar");
  assert.equal(row("Lombo").getAttribute("aria-disabled"), "true");
  assert.match(row("Lombo").textContent, /novoPedido\.quadro\.paused/);
  // O cartao: foto 56 (img preguicosa) ou a inicial; o recheio ligado pela descricao; o preco curto.
  const img = row("Calabresa 1").querySelector(".npm-ph img");
  assert.equal(img?.getAttribute("src"), CALABRESA_JPG);
  assert.equal(img.getAttribute("loading"), "lazy");
  assert.equal(img.getAttribute("alt"), "");
  assert.equal(row("Bacon").querySelector(".npm-ph .npm-ini")?.textContent, "B", "sem foto, a inicial");
  assert.equal(row("Bacon").getAttribute("aria-describedby"), "npm-d-bacon");
  assert.equal($("#npm-d-bacon").textContent, "Mussarela e bacon crocante");
  assert.match(row("Bacon").querySelector(".npm-pr").textContent, /^R\$\s?57$/, "o preco curto do tamanho grande");
  assert.match($(".npm-count").textContent, /novoPedido\.catalog\.flavors 7/);
  // (3).4: os grupos menores, titulo = nome real; o prefixo comum embaixo do titulo.
  const faixas = $$("[data-faixa]");
  assert.deepEqual(faixas.map((element) => element.querySelector(".npm-xh b").textContent), ["Tamanho", "Massa e borda"]);
  assert.equal(faixas[1].querySelector(".npm-xpre").textContent, "Massa Tradicional +", "o prefixo comum vai para baixo do titulo");
  // A borda obrigatoria sem escolha nasce aberta; o tamanho (ja escolhido: o grande) nasce recolhido.
  assert.deepEqual(
    [...faixas[1].querySelectorAll("[data-opt] [data-nome]")].map((element) => element.textContent),
    ["Borda Tradicional", "Borda Cheddar"],
  );
  assert.deepEqual([...faixas[0].querySelectorAll("[data-opt]")].map((element) => element.getAttribute("title")), ["Grande"], "o tamanho nao nasceu recolhido");
  assert.match(faixas[0].querySelector(".npm-more").textContent, /novoPedido\.quadro\.change 1/);
  assert.ok($("[data-rodape]"), "o rodape");
  await view.unmount();
});

test("(3).10 pickFlavor: Inteira escolhe e zera a metade 2; Meio a meio guarda a 1a; (3).9 cobra o mais caro com o nome", async () => {
  const { view } = await openPizza();
  await click($("#npm-hf-meio"));
  await click(row("Calabresa 1"));
  assert.match(row("Calabresa 1").textContent, /novoPedido\.quadro\.halfTag 1/);
  await click(row("Quatro queijos"));
  assert.match(row("Quatro queijos").textContent, /novoPedido\.quadro\.halfTag 2/);
  await click(opt("Massa Tradicional + Borda Tradicional"));
  assert.match(status(), /novoPedido\.quadro\.readyMax Quatro queijos R\$\s?64,00/, "a regra da pizza com o nome e o preco do mais caro");
  await click($("#npm-hf-inteira"));
  await click(row("Bacon"));
  await click($("#npm-hf-meio"));
  assert.match($("#npm-half-0").textContent, /Bacon/);
  assert.ok(!$("#npm-half-1").closest(".npm-slot").hasAttribute("data-fill"), "Inteira -> Bacon -> Meio a meio: metade 2 vazia");
  assert.equal($("#npm-half-1").getAttribute("aria-pressed"), "true", "a metade vazia nao ficou a da vez");
  assert.match($("#npm-half-1").textContent, /novoPedido\.quadro\.halfLabel 2.*novoPedido\.quadro\.slotPick/);
  await view.unmount();
});

test("a pizza redonda: a foto do sabor em cada metade (recortada, nunca url() no estilo), sem foto o nome; a metade da vez com o anel", async () => {
  const { view } = await openPizza();
  assert.equal($(".npm-pz").getAttribute("data-half"), "inteira");
  assert.match($(".npm-pz [data-side='full']").textContent, /novoPedido\.quadro\.pizzaPick/, "a pizza vazia nao pede o sabor");
  await click($("#npm-hf-meio"));
  await click(row("Calabresa 1"));
  await click(row("Quatro queijos"));
  const left = () => $(".npm-pz [data-side='l']");
  const right = () => $(".npm-pz [data-side='r']");
  assert.equal(left().querySelector("img")?.getAttribute("src"), CALABRESA_JPG, "a 1a metade sem a foto do sabor");
  assert.equal(left().querySelector("img").getAttribute("alt"), "");
  assert.ok(!right().querySelector("img"), "o sabor sem foto ganhou uma imagem");
  assert.match(right().textContent, /Quatro queijos/, "sem foto, o nome do sabor na metade");
  assert.ok(!$$(".npm [style]").some((element) => /url\(/i.test(element.getAttribute("style") ?? "")), "a foto foi parar num url() de estilo");
  // A metade da vez (a 2a, depois de tocar o cartao dela) tem o anel.
  await click($("#npm-half-1"));
  assert.ok(right().hasAttribute("data-on") && !left().hasAttribute("data-on"), "o anel nao seguiu a metade da vez");
  // A foto que nao carrega cai para o nome.
  await act(async () => {
    left().querySelector("img").dispatchEvent(new window.Event("error"));
  });
  await flush();
  assert.ok(!left().querySelector("img"), "a foto quebrada ficou");
  assert.match(left().textContent, /Calabresa\s1/);
  await view.unmount();
});

test("(3).11 busca do sabor pelo nome E pela descricao; Enter escolhe o marcado; 'a/b' faz meio a meio", async () => {
  const { view } = await openPizza();
  await typeIn(field(), "bacon");
  // O nome que comeca com o termo vem antes ("Bacon" antes de "Brocolis com bacon").
  assert.equal($(".npm [data-best]")?.getAttribute("data-flv"), "bacon");
  assert.equal(row("Bacon").getAttribute("data-hit"), "nome");
  assert.equal(row("Brocolis com bacon").getAttribute("data-hit"), "nome");
  assert.ok(!row("Calabresa 1"), "quem nao bate sai da lista (os cartoes rolam: a lista e so o achado)");
  await key(field(), { key: "Enter" });
  assert.equal(row("Bacon").getAttribute("aria-pressed"), "true", "Enter escolheu o Bacon");
  assert.equal(field().value, "", "o campo limpa depois de escolher");

  await typeIn(field(), "palmito");
  assert.equal(row("Portuguesa").getAttribute("data-hit"), "desc", "achou pela descricao (marca mais fraca)");
  await key(field(), { key: "Enter" });
  assert.equal(row("Portuguesa").getAttribute("aria-pressed"), "true", "na Inteira, a descricao trocou o sabor");

  await typeIn(field(), "calab/quatro");
  assert.match(status(), /novoPedido\.quadro\.pair Calabresa 1 Quatro queijos/);
  await key(field(), { key: "Enter" });
  assert.equal($("#npm-hf-meio").getAttribute("aria-checked"), "true", "virou meio a meio");
  assert.match($("#npm-half-0").textContent, /Calabresa/);
  assert.match($("#npm-half-1").textContent, /Quatro queijos/);
  await view.unmount();
});

test("(5).5 'mussarela/mussarela': nada escolhido calado, a resposta no rodape; pausado avisa", async () => {
  const { view } = await openPizza();
  await typeIn(field(), "mussarela/mussarela");
  await key(field(), { key: "Enter" });
  assert.match(status(), /novoPedido\.quadro\.same Mussarela 1/);
  assert.equal($$(".npm [data-flv][aria-pressed='true']").length, 0, "escolheu outro sabor calado");
  await typeIn(field(), "lombo");
  await key(field(), { key: "Enter" });
  assert.match(status(), /novoPedido\.quadro\.pausedName Lombo/);
  assert.equal(row("Lombo").getAttribute("aria-pressed"), "false");
  await view.unmount();
});

test("(1).1 trava de 350 ms: o toque cedo nao escolhe (e avisa no botao); o teclado passa; depois o toque vale", async () => {
  const { view } = await openPizza();
  await tap(row("Bacon"));
  assert.equal(row("Bacon").getAttribute("aria-pressed"), "false", "o 2o toque do toque duplo escolheu o sabor");
  assert.ok(row("Bacon").classList.contains("np-nudge"));
  await typeIn(field(), "bacon");
  await key(field(), { key: "Enter" });
  assert.equal(row("Bacon").getAttribute("aria-pressed"), "true", "'bacon' + Enter logo depois escolhe Bacon");
  await settle(400);
  await tap(row("Mussarela"));
  assert.equal(row("Mussarela").getAttribute("aria-pressed"), "true", "o toque depois da trava nao valeu");
  await view.unmount();
});

test("(1).3 a comanda fica a vista durante a montagem (sem gaveta): as linhas, o total e o menu respondem; Esc sai da montagem", async () => {
  const np = setupNovoPedido({ products: [PIZZA, COCA] });
  const view = await np.open();
  await click(tile("Coca-Cola 2 litros"));
  await click(tile("Pizza Tradicional Grande"));
  await waitFor(() => row("Calabresa 1"), "a folha nao abriu");
  const cart = $(".np-body > .np-cart");
  assert.ok(cart, "a comanda sumiu durante a montagem");
  assert.ok(cart.querySelector(".np-lines .np-line"), "as linhas da comanda nao estao a vista");
  assert.match(cart.textContent, /Coca-Cola 2 litros/);
  assert.ok(!$("#np-pill") && !$("#npq-drawer") && !$("[data-gaveta]"), "a gaveta da sacola voltou");
  assert.ok(!cart.closest("[inert]"), "a comanda ficou inerte atras da folha");
  // O "..." da comanda abre o menu dela com a montagem aberta; o Esc fecha o menu antes de sair da montagem.
  await settle(60);
  await click($("#np-cartmenu"));
  await waitFor(() => $("#np-cartmenu").getAttribute("aria-expanded") === "true", "o menu da comanda nao abriu");
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => $("#np-cartmenu").getAttribute("aria-expanded") === "false", "o Esc nao fechou o menu da comanda");
  assert.ok(row("Calabresa 1"), "o Esc do menu saiu da montagem");
  field().focus();
  await key(field(), { key: "Escape" });
  await waitFor(() => !$(".npm"), "o Esc nao saiu da montagem");
  await view.unmount();
});

test("(1).6a observacao antes do sabor + Esc guarda 'Montando'; Retomar volta igual; o pedido nao sai com montagem guardada", async () => {
  const { np, view } = await openPizza({ intake: { features: ["item-notes", "delivery-note"], store: null, prepMinutes: null, brands: [] } });
  await waitFor(() => $("#np-inote"), "o campo da observacao do item nao apareceu");
  await typeIn($("#np-inote"), "sem cebola");
  // 1o Esc: sai do campo da observacao (o foco vai ao campo do sabor); 2o: sai da montagem.
  await key(document.activeElement, { key: "Escape" });
  await waitFor(() => document.activeElement?.id === "np-flv-q", "o Esc da observacao nao levou ao campo do sabor");
  await key(document.activeElement, { key: "Escape" });
  await waitFor(() => $("[data-hold]"), "a montagem nao ficou guardada na sacola");
  assert.match($("[data-hold]").textContent, /novoPedido\.quadro\.heldTag/);
  assert.match($("[data-hold]").getAttribute("title"), /sem cebola/);
  assert.equal(np.outcomes.length, 0, "Esc saiu da montagem, nao fechou o modal");
  await click(tile("Coca-Cola 2 litros"));
  await click($(".np-primary"));
  assert.equal(np.calls.direct.length, 0, "o pedido saiu com a pizza pela metade");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.finishHeld/);
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => row("Calabresa 1"), "Retomar nao abriu o quadro");
  assert.equal($("#np-inote").value, "sem cebola", "a observacao voltou");
  assert.ok(!$("[data-hold]"), "a montagem retomada saiu da lista de guardadas");
  await view.unmount();
});

test("(1).6c o X da montagem guardada descarta com Desfazer no lugar (sem toast)", async () => {
  const { view } = await openPizza();
  await click(row("Bacon"));
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "a montagem nao ficou guardada");
  await click($("[data-hold] .np-held-x"));
  assert.ok(!$("[data-hold]"));
  assert.match($(".np-removed").textContent, /novoPedido\.quadro\.discarded Pizza Tradicional Grande/);
  assert.ok(!$(".ros-toast, [role='alert'].toast"), "sem toast");
  await click($("#np-undo-held"));
  assert.ok($("[data-hold]"), "Desfazer nao trouxe a montagem de volta");
  await view.unmount();
});

test("montagem sem nada escolhido: sair nao guarda nada", async () => {
  const { view } = await openPizza();
  await click($("#np-build-back"));
  await waitFor(() => tile("Coca-Cola 2 litros"));
  assert.ok(!$("[data-hold]"), "guardou uma montagem vazia");
  await view.unmount();
});

test("(1).6d editar e sair com Esc descarta a edicao (a linha fica como antes) e nao guarda montagem", async () => {
  const { view } = await openPizza();
  await click(row("Bacon"));
  await click(opt("Massa Tradicional + Borda Tradicional"));
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line"), "a pizza nao entrou");
  const before = $(".np-lines .np-line").textContent;
  assert.match(before, /Bacon/);
  await click($(".np-lines .np-line .np-line-main"));
  await waitFor(() => row("Mussarela"), "editar nao abriu o quadro");
  await click(row("Mussarela"));
  await key(document.activeElement, { key: "Escape" });
  await waitFor(() => tile("Coca-Cola 2 litros"));
  assert.equal($(".np-lines .np-line").textContent, before, "a edicao vazou para a linha");
  assert.ok(!$("[data-hold]"), "a edicao virou montagem guardada");
  await view.unmount();
});

test("(3).8 carregando: a folha sai do produto da lista (o lugar de cada cartao guardado) e nao pula quando o detalhe chega; erro tem Tentar de novo", async () => {
  let release;
  let fail = true;
  const gate = new Promise((done) => {
    release = done;
  });
  const { view } = await openPizza({
    productDetail: async (id) => {
      if (fail) {
        fail = false;
        await gate;
        throw Object.assign(new Error("fora"), { status: 503 });
      }
      return [PIZZA, COCA].find((item) => item.id === id);
    },
  });
  await waitFor(() => $(".npm-flav .npm-skel"), "a folha carregando nao guardou o lugar dos cartoes");
  const loading = $$(".npm-flav .npm-skel").length;
  assert.equal(loading, 7, "o esqueleto nao tem um lugar por sabor");
  assert.ok(!$(".npm [data-flv]"), "carregando ja deu para tocar um sabor");
  assert.equal($("#np-build-add").getAttribute("aria-disabled"), "true");
  assert.ok(!$("#np-build-add").hasAttribute("data-miss"), "carregando o botao ja disse o que falta");
  release();
  await waitFor(() => $("#npm-retry"), "o erro nao ofereceu Tentar de novo");
  assert.equal($("#npm-retry").closest("[role='alert']")?.className, "npm-err");
  await click($("#npm-retry"));
  await waitFor(() => row("Calabresa 1"), "Tentar de novo nao trouxe a folha");
  assert.equal($$(".npm-flav [data-flv]").length, loading, "a folha pulou quando o detalhe chegou");
  await view.unmount();
});

/*
 * O detalhe que falha com o grupo SO COMO REFERENCIA na lista (13/11/2026):
 * sem a lista do grupo principal, o erro morava so dentro dela e a folha
 * ficava muda, com o rodape dizendo "pronto". Agora o aviso fica na folha.
 */
const PONTO_REF = group("ponto", "Ponto da carne", [option("mal", "Mal passado", 0), option("bem", "Bem passado", 0)], { isRequired: true, minSelected: 1 });
const BURGER_REF = product("burger", "Burger da casa", 3890, { modifierGroups: [{ modifierGroupId: "ponto" }] });
const BURGER_FULL = product("burger", "Burger da casa", 3890, { modifierGroups: [PONTO_REF] });

test("detalhe que falha com o grupo so como referencia: aviso com Tentar de novo e Voltar, foco no Tentar de novo, rodape sem 'pronto' e nada entra na comanda", async () => {
  let fail = true;
  const np = setupNovoPedido({
    products: [BURGER_REF, COCA],
    productDetail: async (id) => {
      if (fail) throw Object.assign(new Error("rede"), { status: 0 });
      return [BURGER_FULL, COCA].find((item) => item.id === id);
    },
  });
  const view = await np.open();
  await click(tile("Burger da casa"));
  await waitFor(() => $(".npm #npm-retry"), "a folha nao mostrou o 'Tentar de novo' do detalhe que falhou");
  const alert = $("#npm-retry").closest("[role='alert']");
  assert.ok(alert !== null && $(".npm").contains(alert), "o aviso do erro nao esta na folha");
  assert.match(alert.textContent, /novoPedido\.quadro\.loadError/);
  assert.match(alert.textContent, /novoPedido\.quadro\.retry/);
  const back = alert.querySelector("#npm-fail-back");
  assert.ok(back !== null, "o aviso nao oferece o Voltar");
  assert.match(back.textContent, /novoPedido\.conferir\.back/);
  await waitFor(() => document.activeElement?.id === "npm-retry", "o foco nao foi ao 'Tentar de novo'");
  // O rodape diz o erro, nunca "pronto".
  const status = $("#npm-st1");
  assert.ok(!/novoPedido\.quadro\.ready/.test(status.textContent), `o rodape disse pronto: ${status.textContent}`);
  assert.match(status.textContent, /novoPedido\.quadro\.loadError/);
  assert.ok(status.getAttribute("data-tone") === "erro", "o rodape nao ficou em erro");
  assert.ok($("#np-build-add").getAttribute("aria-disabled") === "true", "o Adicionar ficou ativo sem o detalhe");
  // O Adicionar nao adiciona: toque depois da trava, teclado e Ctrl+Enter.
  await settle(400);
  await tapN($("#np-build-add"), 1);
  await click($("#np-build-add"));
  await key(document.body, { key: "Enter", ctrlKey: true });
  await settle(60);
  assert.ok($$(".np-lines .np-line").length === 0, "o Adicionar pos um item com o detalhe em erro");
  assert.ok(np.calls.direct.length === 0, "saiu pedido com o detalhe em erro");
  assert.ok($(".npm") !== null, "a folha fechou sozinha");
  // "Tentar de novo" traz a folha e o foco vai a 1a escolha.
  fail = false;
  await click($("#npm-retry"));
  await waitFor(() => row("Mal passado"), "o 'Tentar de novo' nao trouxe as opcoes");
  assert.ok(!$("#npm-retry") && !$("#npm-fail-back"), "o aviso ficou depois do detalhe");
  await waitFor(() => $(".npm").contains(document.activeElement) && document.activeElement !== $(".npm"), "o foco nao voltou a folha depois do 'Tentar de novo'");
  await view.unmount();
});

test("detalhe que falha com o grupo so como referencia: o Voltar do aviso sai da folha", async () => {
  const np = setupNovoPedido({
    products: [BURGER_REF, COCA],
    productDetail: async () => {
      throw Object.assign(new Error("rede"), { status: 0 });
    },
  });
  const view = await np.open();
  await click(tile("Burger da casa"));
  await waitFor(() => $("#npm-fail-back"), "o aviso nao ofereceu o Voltar");
  await click($("#npm-fail-back"));
  await waitFor(() => !$(".npm"), "o Voltar do aviso nao saiu da folha");
  assert.ok($$(".np-lines .np-line:not([data-hold])").length === 0, "o Voltar pos um item na comanda");
  await view.unmount();
});

test("(5).2 o dialogo segue 'Novo pedido'; a folha e uma regiao com o nome do produto", async () => {
  const { view } = await openPizza();
  const dialog = $(".np-modal");
  const id = dialog.getAttribute("aria-labelledby");
  assert.ok(id && document.getElementById(id), "o aria-labelledby aponta para o nada");
  assert.equal(document.getElementById(id).textContent, "novoPedido.title");
  const region = $(".npm[role='region']");
  assert.ok(region, "a folha nao e uma regiao");
  const title = document.getElementById(region.getAttribute("aria-labelledby"));
  assert.ok(title && region.contains(title), "a regiao aponta para um titulo fora dela");
  assert.match(title.textContent, /Pizza Tradicional Grande/);
  await view.unmount();
});

test("R5/R10 o Adicionar com falta nunca morre: diz o que falta, o clique leva ate la; com tudo, entra com o preco do mais caro (e o corpo leva as escolhas)", async () => {
  const { np, view } = await openPizza();
  const add = () => $("#np-build-add");
  assert.equal(add().getAttribute("aria-disabled"), "true");
  assert.ok(add().hasAttribute("data-miss"), "com falta o botao nao mudou de cara");
  assert.match(add().textContent, /novoPedido\.quadro\.lack novoPedido\.build\.missFlavor/);
  await settle(400);
  $("#npm-qty-more").focus();
  await click(add());
  assert.ok(!$(".np-lines .np-line"));
  assert.match(status(), /novoPedido\.build\.missing/);
  assert.equal($("#npm-st1").getAttribute("data-tone"), "erro", "tentou e o status nao acendeu");
  await waitFor(() => document.activeElement === field(), "o clique com falta nao levou ao campo do sabor");
  assert.ok(add().classList.contains("np-nudge"), "o botao com falta nao deu o sinal");
  await click($("#npm-hf-meio"));
  await click(row("Calabresa 1"));
  assert.match(add().textContent, /novoPedido\.quadro\.lackHalf 2/, "o botao nao diz a metade que falta");
  // O clique com falta leva a metade que falta (a 2a vira a da vez).
  await click($("#npm-half-0"));
  await click(add());
  assert.equal($("#npm-half-1").getAttribute("aria-pressed"), "true", "o clique nao levou a 2a metade");
  await click(row("Quatro queijos"));
  assert.match($(".npm-l2").textContent, /novoPedido\.build\.halfShort Calabresa 1 \+ novoPedido\.build\.halfShort Quatro queijos · novoPedido\.quadro\.sumMax/, "o resumo do rodape");
  await click(opt("Massa Tradicional + Borda Cheddar"));
  assert.ok(!add().hasAttribute("data-miss") && !add().hasAttribute("aria-disabled"), "pronta e o botao seguiu com falta");
  assert.match($(".npm-l2").textContent, /Borda Cheddar$/, "a borda paga nao entrou no resumo");
  await click(add());
  await waitFor(() => $(".np-lines .np-line"), "a pizza nao entrou");
  assert.match($(".np-lines .np-line").textContent, /79,00/, "64,00 do mais caro + 15,00 da borda");
  await settle(450);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  const [item] = np.calls.direct[0].body.items;
  assert.equal(item.productId, "pz");
  assert.equal(item.quantity, 1);
  assert.deepEqual(item.modifiers.map((m) => m.modifierId).sort(), ["calabresa", "cheddar", "grande", "quatro"], "o corpo nao leva as metades, o tamanho e a borda");
  void button;
  await view.unmount();
});

test("'2 smash' + Enter na busca do cardapio abre a montagem com quantidade 2 (pedido do cardapio, 11/11)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await waitFor(() => $("#np-search"), "a busca do cardapio nao apareceu");
  const search = $("#np-search");
  search.focus();
  await input(search, "2 smash");
  await key(search, { key: "Enter" });
  await waitFor(() => $(".npm-qty .np-n"), "a montagem nao abriu");
  assert.equal($(".npm-qty .np-n").textContent, "2", "a quantidade da busca se perdeu");
  await settle(400);
  await click(button("Ao ponto"));
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line"), "o smash nao entrou");
  await settle(450);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct[0].body.items[0].quantity, 2, "o corpo nao levou a quantidade da busca");
  await view.unmount();
});

test("(1).8 o status aparece SEMPRE: com a observacao longa preenchida e as 2 metades, a regra do mais caro esta no rodape", async () => {
  const { view } = await openPizza({ intake: { features: ["item-notes", "delivery-note"], store: null, prepMinutes: null, brands: [] } });
  await click($("#npm-hf-meio"));
  await click(row("Calabresa 1"));
  await click(row("Quatro queijos"));
  await click(opt("Massa Tradicional + Borda Tradicional"));
  await waitFor(() => $("#np-inote"), "o campo da observacao nao apareceu");
  await typeIn($("#np-inote"), "sem cebola, borda bem assada, cortar em 12 pedacos e mandar guardanapo extra");
  const st = $("[data-status]");
  assert.ok(st, "o status sumiu do rodape");
  assert.ok(!st.contains($("#np-inote")), "a observacao tomou o lugar do status");
  assert.match(st.textContent, /novoPedido\.quadro\.readyMax Quatro queijos R\$\s?64,00/);
  await view.unmount();
});

test("pronta: o foco vai ao Adicionar (Enter adiciona) e a opcao escolhida da faixa mostra o check", async () => {
  const { view } = await openPizza();
  await click($("#npm-hf-meio"));
  await click(row("Calabresa 1"));
  await click(row("Quatro queijos"));
  await waitFor(() => document.activeElement?.id === "npm-o-tradicional", "faltando a borda, o foco nao foi para a faixa");
  await click(opt("Massa Tradicional + Borda Cheddar"));
  await waitFor(() => document.activeElement?.id === "np-build-add", "pronta, o foco nao foi para o Adicionar");
  const chosen = opt("Massa Tradicional + Borda Cheddar");
  assert.equal(chosen.getAttribute("aria-checked"), "true");
  assert.ok(chosen.querySelector(".npm-ck svg"), "a opcao escolhida nao mostra o check");
  // Escolhida pelo clique, a borda se recolhe na linha: a escolhida e o "Trocar".
  assert.ok(!opt("Massa Tradicional + Borda Tradicional"), "a borda nao recolheu depois do clique");
  assert.match($$("[data-faixa]")[1].querySelector(".npm-more").textContent, /novoPedido\.quadro\.change 1/);
  // Enter num botao focado e o clique nativo do navegador (o jsdom nao o sintetiza).
  await click(document.activeElement);
  await waitFor(() => $(".np-lines .np-line"), "o Adicionar focado nao adicionou");
  await view.unmount();
});

const tapN = async (element, detail) => {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail }));
  });
  await flush();
};

test("B1 toque duplo no Adicionar nunca lanca o pedido (o botao principal fica no mesmo canto); o toque de depois vale", async () => {
  const { np, view } = await openPizza();
  await settle(400);
  await click(row("Bacon"));
  await click(opt("Massa Tradicional + Borda Tradicional"));
  await tapN($("#np-build-add"), 1);
  await waitFor(() => $(".np-primary"), "a sacola nao voltou");
  // O 2o toque (detail 2) e o Enter repetido logo depois: nada sai.
  await tapN($(".np-primary"), 2);
  await settle(200);
  const enter = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat: true });
  await act(async () => {
    $(".np-primary").dispatchEvent(enter);
  });
  assert.equal(enter.defaultPrevented, true, "o Enter repetido no botao principal nao foi barrado");
  assert.equal(np.calls.direct.length, 0, "o toque duplo no Adicionar lancou o pedido");
  await settle(450);
  await tapN($(".np-primary"), 1);
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct.length, 1, "o toque intencional depois foi engolido");
  await view.unmount();
});

// O clique de ponteiro inteiro, como o navegador manda (o 2o de um duplo
// clique chega com detail 2 no MESMO ponto: a 1366x768 o "Adicionar" e o
// botao principal se sobrepoem em 223 x 38 px, medido pelo Q3 com cliques
// reais em 2ff8f8f2).
// `PointerEvent` de verdade (o jsdom 26 tem), com `pointerType` e o ponto: a
// guarda do "Adicionar" so pega o clique que veio de ponteiro e caiu no
// retangulo dele (no jsdom todo retangulo e 0 x 0 em (0,0): o ponto (0,0) e
// "o mesmo lugar"; (500,500) e fora).
// `stamp`: a hora do EVENTO (o jsdom da a da epoca; aqui ela e a de
// `performance.now()`, como no navegador), para provar as janelas que contam
// pela hora do gesto e nao pela do handler.
const stamped = (event, stamp) => {
  if (stamp !== undefined) Object.defineProperty(event, "timeStamp", { value: stamp });
  return event;
};
const pointerClick = async (element, detail, { pointerType = "mouse", x = 0, y = 0, stamp } = {}) => {
  // O jsdom deste painel nao tem PointerEvent: o mesmo evento com o
  // `pointerType` (o Q3 prova o toque de verdade no app real).
  const Pointer =
    window.PointerEvent ??
    class extends window.MouseEvent {
      constructor(type, init = {}) {
        super(type, init);
        this.pointerType = init.pointerType ?? "mouse";
        this.isPrimary = init.isPrimary ?? true;
      }
    };
  await act(async () => {
    const at = { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y };
    element.dispatchEvent(stamped(new Pointer("pointerdown", { ...at, pointerType, isPrimary: true }), stamp));
    element.dispatchEvent(stamped(new Pointer("pointerup", { ...at, pointerType, isPrimary: true }), stamp));
    for (const type of ["mousedown", "mouseup", "click"]) element.dispatchEvent(stamped(new window.MouseEvent(type, { ...at, detail }), stamp));
  });
  await flush();
};
const FAR = { x: 500, y: 500 };

// O relogio das travas e o `performance.now()`: congelado, a janela de 350 ms
// nunca "passa" por lentidao da maquina; solto e adiantado, sempre passou.
const realNow = performance.now.bind(performance);
let frozenAt = null;
performance.now = () => frozenAt ?? realNow();
const freeze = () => {
  frozenAt = realNow();
};
const advance = (ms) => {
  frozenAt = (frozenAt ?? realNow()) + ms;
};
const thaw = () => {
  frozenAt = null;
};
// Toca ate valer (a trava da abertura conta da pintura): espera pelo ESTADO,
// nunca por uma margem de tempo apertada.
async function tapWhenArmed(element, done, message) {
  for (let i = 0; i < 40; i += 1) {
    await tapN(element(), 1);
    if (done()) return;
    await settle(50);
  }
  assert.fail(message);
}

const AGUIRRE_B1 = {
  id: "aguirre",
  label: "Rua Dom Aguirre, 1500",
  fullLabel: "Rua Dom Aguirre, 1500, Centro, Sorocaba, SP",
  lat: -23.51,
  lng: -47.46,
  precisionMeters: 8,
  street: "Rua Dom Aguirre",
  houseNumber: "1500",
  accuracy: "rooftop",
  numberMatched: true,
  kind: "address",
  postalCode: null,
  city: "Sorocaba",
  state: "SP",
  district: "Centro",
  distanceKm: 2.1,
  feeCents: 500,
  outOfRange: false,
};

const B1_CHANNELS = {
  async balcao() {
    const np = setupNovoPedido();
    const view = await np.open();
    await waitFor(() => tile("Smash Duplo"), "o cardapio do balcao nao abriu");
    return { view, sent: () => np.calls.direct.length };
  },
  async mesa() {
    const sal = salao({ tables: [freeTable("t5", "05")] });
    const { view } = await openMesa(sal);
    await pickAndItems("05", ["Coca-Cola Lata"]);
    // TODO envio conta (abrir, rascunho, item, mandar): um 2o lancamento sobre
    // a sessao ja aberta nao passa despercebido.
    return { view, sent: () => writes(sal).length };
  },
  async retirada() {
    const np = setupNovoPedido();
    const view = await np.open();
    await click(button("novoPedido.channel.retirada"));
    await waitFor(() => $("#np-who-phone"), "o passo 1 da retirada nao abriu");
    await input($("#np-who-phone"), "Marcos");
    // Comanda viva: a retirada nao tem passo 1 (o cardapio ja esta a vista).
    if (DESENHO_NOVO) assert.ok(!$("#np-go-menu") && !$("#np-skip"), "a retirada voltou a ter passo 1 na Comanda viva");
    else await click($("#np-go-menu") ?? $("#np-skip"));
    await waitFor(() => tile("Smash Duplo"), "a retirada nao seguiu para os itens");
    return { view, sent: () => np.calls.direct.length };
  },
  async entrega() {
    const np = setupNovoPedido({ delivery: true, search: (query) => (/aguirre/i.test(query) ? [AGUIRRE_B1] : []) });
    const view = await np.open();
    await click(button("novoPedido.channel.entrega"));
    await waitFor(() => $("#np-phone"), "o passo 1 da entrega nao abriu");
    await input($("#np-phone"), "15996302214");
    await input($("#np-name"), "Juliana Prado");
    await input($("#np-addr"), "rua aguirre");
    await settle(380);
    await waitFor(() => $("#np-addrlist .np-pop-item"), "a busca do endereco nao listou");
    await click($("#np-addrlist .np-pop-item"));
    await click($("#np-confirm"));
    await waitFor(() => /novoPedido\.totals\.fee/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
    await click($("#np-go-menu"));
    await waitFor(() => tile("Smash Duplo"), "a entrega nao seguiu para os itens");
    await click(tile("Coca-Cola Lata"));
    // Com a forma escolhida, "Criar entrega" fica habilitado: o mesmo risco.
    await click(button("novoPedido.pay.card"));
    return { view, sent: () => np.calls.delivery.length };
  },
};

for (const channel of Object.keys(B1_CHANNELS)) {
  for (const gap of [80, 250]) {
    test(`B1 duplo clique de ponteiro no Adicionar (${channel}, ${gap} ms) nao envia; ~400 ms depois o clique envia`, async () => {
      const { view, sent } = await B1_CHANNELS[channel]();
      await click(tile("Smash Duplo"));
      await waitFor(() => $("#np-build-add"), "a montagem do smash nao abriu");
      await settle(400);
      await click(button("Ao ponto"));
      await pointerClick($("#np-build-add"), 1);
      await waitFor(() => $(".np-primary"), "a sacola nao voltou");
      assert.ok(!$(".np-primary").disabled, "o botao principal nem estava habilitado (o caso nao prova nada)");
      await settle(gap);
      await pointerClick($(".np-primary"), 2);
      await settle(200);
      assert.equal(sent(), 0, `o 2o clique do duplo clique enviou (${channel}, ${gap} ms)`);
      // O clique intencional depois da janela (750 ms do Adicionar).
      await settle(650);
      await pointerClick($(".np-primary"), 1, FAR);
      await waitFor(() => sent() > 0, `o clique intencional depois foi engolido (${channel})`);
      await view.unmount();
    });
  }
}

test("B2 a trava de 350 ms vale para a montagem INTEIRA (rodape, barra de cima) e, carregando, nada e clicavel", async () => {
  const { view } = await openPizza();
  await tapN($("#npm-qty-more"), 1);
  assert.equal($(".npm-qty .np-n").textContent, "1", "o 2o toque caiu no + da quantidade");
  await tapN($("#npm-hf-meio"), 1);
  assert.equal($("#npm-hf-meio").getAttribute("aria-checked"), "false", "o 2o toque caiu no Meio a meio da barra de cima");
  await settle(400);
  await tapN($("#npm-qty-more"), 1);
  assert.equal($(".npm-qty .np-n").textContent, "2", "depois da trava o toque nao valeu");
  await view.unmount();
  document.body.innerHTML = "";
  // Carregando o detalhe: a trava nao herda a montagem anterior.
  let release;
  const gate = new Promise((done) => {
    release = done;
  });
  const slow = await openPizza({ productDetail: async (id) => (await gate, [PIZZA, COCA].find((item) => item.id === id)) });
  await waitFor(() => $("#npm-qty-more"), "a montagem carregando nao abriu");
  await settle(400);
  await tapN($("#npm-qty-more"), 1);
  assert.equal($(".npm-qty .np-n").textContent, "1", "carregando, o toque valeu");
  release();
  await slow.view.unmount();
});

test("B3 toda saida guarda a montagem aberta: fechar pelo veu e recarregar a pagina", async () => {
  const { np, view } = await openPizza();
  await settle(400);
  await click(row("Bacon"));
  const scrim = $(".np-scrim");
  await act(async () => {
    scrim.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  });
  await flush();
  assert.deepEqual(np.outcomes, [{ kind: "held" }], "o veu nao poe em espera");
  const [saved] = np.store.readHeld(OWNER);
  assert.ok(saved, "nada ficou em espera");
  assert.equal(saved.held?.[0]?.productId, "pz", "a montagem aberta se perdeu ao fechar pelo veu");
  await view.unmount();
  document.body.innerHTML = "";
  clearHeld();

  const again = await openPizza();
  await settle(400);
  await click(row("Mussarela"));
  await act(async () => {
    window.dispatchEvent(new window.Event("pagehide"));
  });
  const [reloaded] = again.np.store.readHeld(OWNER);
  assert.ok(reloaded, "recarregar nao guardou o rascunho");
  assert.equal(reloaded.held?.[0]?.productId, "pz", "a montagem aberta se perdeu ao recarregar");
  await again.view.unmount();
});

test("B4 com montagem guardada o botao leva o foco ao Retomar dela (nunca a um controle que nao existe)", async () => {
  const { view } = await openPizza();
  await settle(400);
  await click(row("Bacon"));
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "a montagem nao ficou guardada");
  await click(tile("Coca-Cola 2 litros"));
  await settle(450);
  await click($(".np-primary"));
  await waitFor(() => document.activeElement?.matches("[data-hold] .np-held-resume"), "o foco nao foi ao Retomar da montagem guardada");
  await view.unmount();
});

test("D1 seta no grupo de radio da faixa escolhe e o foco FICA no grupo; o clique leva ao proximo", async () => {
  const { view } = await openPizza();
  await settle(400);
  // Com o sabor escolhido, a borda e a ultima falta: escolher pelo clique
  // levaria o foco ao Adicionar; pela seta, ele FICA no grupo.
  await click(row("Bacon"));
  await settle(120);
  const first = opt("Massa Tradicional + Borda Tradicional");
  first.focus();
  await key(first, { key: "ArrowRight" });
  const cheddar = opt("Massa Tradicional + Borda Cheddar");
  assert.equal(cheddar.getAttribute("aria-checked"), "true", "a seta nao escolheu");
  await settle(150);
  assert.ok(document.activeElement === cheddar, `a seta tirou o foco do grupo (foi para ${document.activeElement?.id})`);
  await view.unmount();
});

test("D3 o 'a partir de' da montagem e o do ladrilho (fromPrice); o adicional opcional no quadro sai '+5', nunca '5'", async () => {
  const molhos = group(
    "molhos",
    "Molhos da casa",
    [option("m1", "Molho 1", 300), option("m2", "Molho 2", 100), option("m3", "Molho 3", 200), option("m4", "Molho 4", 400)],
    { isRequired: true, minSelected: 2, maxSelected: 3, pricingMode: "MAX_OF_SELECTED" },
  );
  const LANCHE = product("ln", "Lanche montado", 0, { modifierGroups: [molhos] });
  const first = setupNovoPedido({ products: [LANCHE, COCA] });
  const v1 = await first.open();
  await click(tile("Lanche montado"));
  await waitFor(() => $(".npm [data-flv]"), "o quadro do lanche nao abriu");
  // Os 2 mais baratos (1,00 e 2,00); o mais caro deles e o preco: 2,00, como no ladrilho.
  assert.match($("#npm-ctx").textContent, /novoPedido\.quadro\.from R\$\s?2,00/, `o topo diverge do ladrilho: ${$("#npm-ctx").textContent}`);
  await v1.unmount();
  document.body.innerHTML = "";

  const ponto = group("pt", "Ponto", [option("p1", "Mal passado", 0), option("p2", "Bem passado", 0)], { isRequired: true, minSelected: 1 });
  const extras = group(
    "ex",
    "Adicionais",
    ["a", "b", "c", "d", "e"].map((id) => option(id, `Extra ${id}`, 500)),
    { maxSelected: 5 },
  );
  const BASE0 = product("b0", "Burger base zero", 0, { modifierGroups: [ponto, extras] });
  const second = setupNovoPedido({ products: [BASE0, COCA] });
  const v2 = await second.open();
  await click(tile("Burger base zero"));
  await waitFor(() => $(".npm [data-flv]"), "o quadro do burger nao abriu");
  const prices = $$(".npm [data-flv] .npm-pr").map((element) => element.textContent);
  assert.ok(prices.length > 0, "o quadro nao mostrou os adicionais");
  for (const price of prices) assert.match(price, /^\+/, `o adicional opcional saiu como preco cheio: ${price}`);
  await v2.unmount();
});

test("D4 na busca do cardapio a seta e o Enter andam por todo resultado (os cartoes rolam: nada fica escondido)", async () => {
  const many = Array.from({ length: 90 }, (_, i) => product(`p${i}`, `Pizza ${String(i).padStart(2, "0")}`, 1000 + i));
  const np = setupNovoPedido({ products: many });
  const view = await np.open();
  await waitFor(() => $("#np-search"), "a busca do cardapio nao apareceu");
  const search = $("#np-search");
  search.focus();
  await input(search, "pizza");
  await waitFor(() => $(".npc-work [data-prod]"), "a busca nao desenhou");
  const shown = $$(".npc-work [data-prod]").map((element) => element.dataset.prod);
  assert.equal(shown.length, 90, `a busca escondeu resultados (${shown.length} a vista)`);
  for (let i = 0; i < 100; i += 1) await key(search, { key: "ArrowDown" });
  const lit = $(".npc-work [data-hl]");
  assert.ok(lit, "o destaque sumiu");
  assert.equal(lit.dataset.prod, shown[shown.length - 1], "o destaque nao parou no ultimo");
  await key(search, { key: "Enter" });
  await waitFor(() => $(".np-lines .np-line"), "o Enter nao pos nada na sacola");
  const last = Number(shown[shown.length - 1].slice(1));
  assert.match($(".np-lines .np-line").textContent, new RegExp(`Pizza ${String(last).padStart(2, "0")}`), "o Enter pos outro produto");
  await view.unmount();
});

/* ---- revisao independente de d27f01a3 (R1-R6) ---- */

test("R1 a trava nunca segura 'Tentar de novo', a comanda, Voltar e o X: erro no detalhe e carregando (clique de ponteiro)", async () => {
  let fail = true;
  let asked = 0;
  const { np, view } = await openPizza({
    productDetail: async (id) => {
      asked += 1;
      if (fail) throw Object.assign(new Error("rede"), { status: 0 });
      return [PIZZA, COCA].find((item) => item.id === id);
    },
  });
  await waitFor(() => $("#npm-retry"), "o erro do detalhe nao apareceu");
  // DENTRO dos 350 ms do erro a vista (nenhuma espera): o toque vale.
  const before = asked;
  await tapN($("#npm-retry"), 1);
  await waitFor(() => asked > before, "o 'Tentar de novo' ficou atras da trava (dentro da janela)");
  await waitFor(() => $("#npm-retry"), "o erro nao voltou");
  // A trava conta a partir do erro a vista: depois dela, a quantidade responde.
  await settle(400);
  await tapN($("#npm-qty-more"), 1);
  assert.equal($(".npm-qty .np-n").textContent, "2", "no erro a trava nunca armou (a quantidade ficou travada)");
  fail = false;
  await tapN($("#npm-retry"), 1);
  await waitFor(() => row("Calabresa 1"), "o 'Tentar de novo' nao trouxe as opcoes");
  void np;
  await view.unmount();
  document.body.innerHTML = "";

  // Carregando (o detalhe nao chega): a comanda (o "..." dela), Voltar e o X do modal respondem.
  const slow = await openPizza({ productDetail: () => new Promise(() => {}) });
  await waitFor(() => $("#np-build-back"), "a montagem carregando nao abriu");
  await tapN($("#np-cartmenu"), 1);
  await waitFor(() => $("#np-cartmenu").getAttribute("aria-expanded") === "true", "a comanda ficou atras da trava");
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => $("#np-cartmenu").getAttribute("aria-expanded") === "false", "o menu da comanda nao fechou");
  await tapN($("#np-build-back"), 1);
  await waitFor(() => !$(".npm"), "o Voltar ficou atras da trava (produto errado, rede lenta)");
  await slow.view.unmount();
  document.body.innerHTML = "";

  const slow2 = await openPizza({ productDetail: () => new Promise(() => {}) });
  await waitFor(() => $("#np-close"), "a montagem carregando nao abriu");
  await tapN($("#np-close"), 1);
  await waitFor(() => slow2.np.outcomes.length === 1, "o X do modal ficou atras da trava");
  await slow2.view.unmount();
});

const XBURGER = product("xb", "X-burger", 2500, {
  modifierGroups: [group("ad", "Adicionais", [option("ad-bacon", "Bacon extra", 500), option("ad-ovo", "Ovo", 300)])],
});

test("R2 retomar a guardada em que so a quantidade mudou e sair de novo NAO a perde (ela so sai ao virar linha)", async () => {
  const np = setupNovoPedido({ products: [XBURGER, COCA] });
  const view = await np.open();
  await click(tile("X-burger"));
  await waitFor(() => $("#npm-qty-more"), "a montagem nao abriu");
  await settle(400);
  await tapN($("#npm-qty-more"), 1);
  await tapN($("#npm-qty-more"), 1);
  assert.equal($(".npm-qty .np-n").textContent, "3");
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "a quantidade mudada nao guardou");
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => $(".npm"), "o Retomar nao abriu");
  assert.ok(!$("[data-hold]"), "a aberta aparece tambem como guardada");
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "retomar e sair sem mexer PERDEU a montagem guardada");
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => $("#np-build-add"));
  assert.equal($(".npm-qty .np-n").textContent, "3", "a guardada voltou sem a quantidade");
  await settle(400);
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line:not(.np-held-line)"), "o X-burger nao entrou");
  assert.match($(".np-lines .np-line").textContent, /3/, "a linha nao saiu com a quantidade 3");
  assert.ok(!$("[data-hold]"), "a guardada ficou depois de virar linha");
  await view.unmount();
});

test("R3 (retrato) ir e voltar entre rascunhos em espera com a montagem aberta e retomar a guardada nao a perde", async () => {
  try {
    // B: um rascunho em espera (a Coca).
    const first = setupNovoPedido({ products: [XBURGER, COCA] });
    const v1 = await first.open();
    await click(tile("Coca-Cola 2 litros"));
    await click($("#np-close"));
    await v1.unmount();
    document.body.innerHTML = "";

    // A: H guardada a 1366 (abaixo de 1280 nao se cria "Montando", C1); a
    // tela encolhe para o retrato e H e retomada la (veio de uma guardada).
    const np = setupNovoPedido({ products: [XBURGER, COCA] });
    const view = await np.open();
    await click(tile("X-burger"));
    await waitFor(() => $(".npm"), "o Quadro nao abriu");
    await settle(400);
    await click($$(".npm [data-flv], .npm [data-opt]").find((element) => element.textContent.includes("Bacon extra")));
    await click($("#np-build-back"));
    await waitFor(() => $("[data-hold]"), "a 1366 nao guardou");
    globalThis.innerWidth = 768;
    window.innerWidth = 768;
    await act(async () => {
      window.dispatchEvent(new window.Event("resize"));
    });
    const cartTab = () => $$("button, [role='tab']").find((element) => /novoPedido\.steps\.cart/.test(element.textContent));
    await waitFor(() => $("[data-hold] .np-held-resume") || cartTab(), "o retrato nao entrou");
    if (!$("[data-hold] .np-held-resume")) await click(cartTab());
    await waitFor(() => $("[data-hold] .np-held-resume"), "a guardada sumiu ao encolher");
    await click($("[data-hold] .np-held-resume"));
    await waitFor(() => button("Bacon extra"), "o Retomar nao abriu o Builder no retrato");
    await settle(400);
    const resumeOnly = async () => {
      await click($("#np-espera"));
      await waitFor(() => $(".np-pop-line .np-btn[data-v='tonal']"), "o 'Em espera' nao listou");
      await click($(".np-pop-line .np-btn[data-v='tonal']"));
      await settle(60);
    };
    const toCart = async () => {
      if ($("[data-hold]")) return;
      const tab = $$("button, [role='tab']").find((element) => /novoPedido\.steps\.cart/.test(element.textContent));
      if (tab) await click(tab);
    };
    await resumeOnly(); // B entra; A (com H) vai para a espera.
    await toCart();
    await settle(60);
    assert.ok(!$("[data-hold]"), "a montagem de A entrou no rascunho B");
    await resumeOnly(); // A volta, com H guardada.
    await toCart();
    await waitFor(() => $("[data-hold] .np-held-resume"), "A voltou sem a montagem guardada");
    await click($("[data-hold] .np-held-resume"));
    await waitFor(() => button("Bacon extra"), "o Retomar nao abriu o X-burger");
    // Mexe na retomada (troca para Ovo) e sai: a mudanca fica guardada.
    await settle(400);
    await click(button("Ovo"));
    await click($("#np-build-back"));
    await settle(60);
    await toCart();
    await waitFor(() => $("[data-hold]"), "a guardada SUMIU depois de ir e voltar entre rascunhos");
    await click($("[data-hold] .np-held-resume"));
    await waitFor(() => button("Ovo"), "o Retomar nao abriu de novo");
    const chosen = (name) => {
      const element = button(name);
      return element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-pressed") === "true";
    };
    assert.ok(chosen("Ovo") && !chosen("Bacon extra"), "a mudanca na retomada se perdeu (a montagem ficou como 'consumida')");
    void np;
    await view.unmount();
  } finally {
    globalThis.innerWidth = 1366;
    window.innerWidth = 1366;
  }
});

test("R4 sacola cheia (50 linhas): o Adicionar nao fecha nem perde a montagem; o aviso fica no rodape", async () => {
  const seed = setupNovoPedido({ products: [PIZZA, COCA] });
  const v0 = await seed.open();
  await click(tile("Coca-Cola 2 litros"));
  await click($("#np-close"));
  await v0.unmount();
  document.body.innerHTML = "";
  const [saved] = seed.store.readHeld(OWNER);
  const base = saved.lines[0];
  const full = { ...saved, lines: Array.from({ length: 50 }, (_, i) => ({ ...base, key: `l${i}`, note: `n${i}` })) };
  seed.store.dropDraft(OWNER, saved.key);
  assert.ok(seed.store.holdDraft(full), "nao deu para semear o rascunho cheio");

  const np = setupNovoPedido({ products: [PIZZA, COCA] });
  const view = await np.open({ resumeKey: saved.key });
  await click(tile("Pizza Tradicional Grande"));
  await waitFor(() => row("Bacon"), "a pizza nao abriu");
  await settle(400);
  await click(row("Bacon"));
  await click(opt("Massa Tradicional + Borda Tradicional"));
  await click($("#np-build-add"));
  await settle(100);
  assert.ok($(".npm"), "a sacola cheia FECHOU a montagem");
  assert.match(status(), /novoPedido\.catalog\.warnFull/, "sem o aviso da sacola cheia no rodape");
  assert.equal(row("Bacon").getAttribute("aria-pressed") ?? row("Bacon").getAttribute("aria-checked"), "true", "a escolha se perdeu");
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "a montagem da sacola cheia nao ficou guardada");
  await view.unmount();
});

// Abre o smash, escolhe e toca o "Adicionar" com o ponteiro (no ponto 0,0).
async function smashAdded(options = {}, pointerType = "mouse") {
  const np = setupNovoPedido(options);
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => $("#np-build-add"), "a montagem do smash nao abriu");
  await settle(400);
  await click(button("Ao ponto"));
  const at = realNow();
  await pointerClick($("#np-build-add"), 1, { pointerType, stamp: at });
  await waitFor(() => $(".np-primary"), "a sacola nao voltou");
  return { np, view, at };
}
const until = async (at, ms) => {
  const left = ms - (realNow() - at);
  if (left > 0) await settle(left);
};

// C19: sem relogio de parede apertado: a hora do gesto e forjada (as janelas
// comparam hora de EVENTO), entao nada espera de verdade nem depende da carga.
for (const pointerType of ["touch", "mouse"]) {
  for (const gap of [100, 300, 450, 600]) {
    test(`B2/C9 depois de ADICIONAR, o toque no principal (${pointerType}, detail 1, ${gap} ms) nao lanca, caia onde cair; a 800 ms vale`, async () => {
      const { np, view, at } = await smashAdded({}, pointerType);
      // O Chrome zera a contagem no toque: o 2o toque lento chega com detail 1.
      await pointerClick($(".np-primary"), 1, { pointerType, stamp: at + gap });
      await pointerClick($(".np-primary"), 1, { pointerType, stamp: at + gap, ...FAR });
      await settle(250);
      assert.equal(np.calls.direct.length, 0, `o 2o toque a ${gap} ms (${pointerType}) lancou o pedido`);
      await pointerClick($(".np-primary"), 1, { pointerType, stamp: at + 800, ...FAR });
      await waitFor(() => np.calls.direct.length === 1, `a 800 ms o toque no principal foi engolido`);
      await view.unmount();
    });
  }
}
test("B2 cliques martelados (> 500 ms entre eles) no mesmo lugar: o seguinte ao Adicionar nao lanca; passada a janela, vale", async () => {
  const { np, view, at } = await smashAdded();
  await pointerClick($(".np-primary"), 1, { stamp: at + 550 });
  await settle(250);
  assert.equal(np.calls.direct.length, 0, "o clique martelado a 550 ms lancou");
  await pointerClick($(".np-primary"), 1, { stamp: at + 1100 });
  await waitFor(() => np.calls.direct.length === 1, "passada a janela (750 ms) o clique no mesmo lugar foi engolido");
  await view.unmount();
});

test("C9 o lugar do Adicionar tem 24 px de folga: 8/16/24 px fora da borda a 450/600/700 ms nao valem; a 40 px vale", async () => {
  const at = (event, stamp) => stamped(event, stamp);
  for (const [gap, off] of [
    [450, 8],
    [600, 16],
    [700, 24],
  ]) {
    const added = await smashAdded();
    // No jsdom o "Adicionar" mede 0 x 0 em (0,0): (off, off) fica off px fora da borda.
    const down = at(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: off, clientY: off, detail: 1 }), added.at + gap);
    await act(async () => {
      $("#np-search").dispatchEvent(down);
    });
    assert.equal(down.defaultPrevented, true, `${off} px fora a ${gap} ms nao foi engolido`);
    await pointerClick($(".np-primary"), 1, { x: off, y: off, stamp: added.at + gap });
    await settle(250);
    assert.equal(added.np.calls.direct.length, 0, `${off} px fora a ${gap} ms lancou`);
    await added.view.unmount();
    document.body.innerHTML = "";
  }
  const { view, at: t0 } = await smashAdded();
  const far = at(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 40, clientY: 40, detail: 1 }), t0 + 450);
  await act(async () => {
    $("#np-search").dispatchEvent(far);
  });
  assert.equal(far.defaultPrevented, false, "a 40 px (fora da folga) a busca nao respondeu");
  await view.unmount();
});

test("C7 o gesto engolido diz o motivo ao leitor de tela (regiao aria-live invisivel); o gesto que vale nao", async () => {
  const { np, view, at } = await smashAdded();
  const live = () => $("#np-guard-live");
  assert.equal(live().getAttribute("aria-live"), "polite");
  assert.ok(live().classList.contains("np-sr"), "a regiao aparece na tela");
  assert.equal(live().textContent, "", "a regiao comecou com texto");
  await pointerClick($(".np-primary"), 1, { stamp: at + 100, ...FAR });
  // Esvazia e escreve logo depois (leitores nao repetem anuncio igual).
  await waitFor(() => /novoPedido\.quadro\.swallowed/.test(live().textContent), "o gesto engolido nao disse o motivo");
  await settle(2_600);
  assert.equal(live().textContent, "", "a regiao nao esvaziou");
  await pointerClick($(".np-primary"), 1, { stamp: at + 1_000, ...FAR });
  await waitFor(() => np.calls.direct.length === 1, "o gesto que vale foi engolido");
  assert.equal(live().textContent, "", "o gesto que vale falou na regiao");
  await view.unmount();
});

test("C8 o 2o clique engolido no principal NAO rouba o foco: pointerdown e mousedown saem com defaultPrevented e o foco fica", async () => {
  const { np, view, at } = await smashAdded();
  await until(at, 120);
  const search = $("#np-search");
  search.focus();
  const before = document.activeElement;
  const Pointer = window.PointerEvent ?? window.MouseEvent;
  const pdown = new Pointer("pointerdown", { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0 });
  const mdown = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0, detail: 2 });
  await act(async () => {
    $(".np-primary").dispatchEvent(pdown);
    $(".np-primary").dispatchEvent(mdown);
  });
  assert.equal(pdown.defaultPrevented, true, "o pointerdown passou");
  assert.equal(mdown.defaultPrevented, true, "o mousedown passou (no Windows ele poria o foco no principal)");
  assert.ok(document.activeElement === before, "o foco saiu de onde o hook pos");
  void np;
  await view.unmount();
});

test("B2 depois de VOLTAR (nao de adicionar) nao ha a janela do lugar: so os 400 ms", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click(tile("Smash Duplo"));
  await waitFor(() => $("#np-build-back"), "a montagem nao abriu");
  await settle(400);
  await pointerClick($("#np-build-back"), 1);
  await waitFor(() => $(".np-primary"), "a sacola nao voltou");
  await settle(450);
  await pointerClick($(".np-primary"), 1);
  await waitFor(() => np.calls.direct.length === 1, "depois de Voltar o clique a 450 ms foi engolido");
  await view.unmount();
});

test("B3 o 2o clique do duplo clique no Adicionar que cai no X do cardapio nao fecha o modal (nem na busca)", async () => {
  const { np, view, at } = await smashAdded();
  await until(at, 120);
  await pointerClick($("#np-close"), 2);
  // O balanco dura 260 ms: confere logo.
  assert.ok($("#np-close").classList.contains("np-nudge"), "o clique engolido no X nao deu sinal");
  await settle(250);
  assert.deepEqual(np.outcomes, [], "o 2o clique fechou o modal para a espera");
  // Na busca: o mousedown e o clique engolidos (o foco nao muda por eles).
  const focusedBefore = document.activeElement;
  const down = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 0, clientY: 0, detail: 2 });
  await act(async () => {
    $("#np-search").dispatchEvent(down);
  });
  assert.equal(down.defaultPrevented, true, "o 2o clique na busca nao foi engolido");
  assert.ok(document.activeElement === focusedBefore, "o 2o clique na busca trocou o foco");
  await view.unmount();
});

test("B4 o toque engolido no botao principal (e o Ctrl+Enter) da o sinal da casa, sem texto novo", async () => {
  const { np, view } = await smashAdded();
  await settle(50);
  await pointerClick($(".np-primary"), 1, FAR);
  assert.ok($(".np-primary").classList.contains("np-nudge"), "o toque dentro dos 400 ms foi engolido sem sinal");
  assert.equal(np.calls.direct.length, 0);
  await view.unmount();
});

test("B9 detail 0 (leitor de tela, sem ponteiro) dentro da janela VALE; Enter nao repetido dentro dos 400 ms nao", async () => {
  const first = await smashAdded();
  const enter = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => {
    $(".np-primary").dispatchEvent(enter);
  });
  assert.equal(enter.defaultPrevented, true, "o Enter (nao repetido) dentro dos 400 ms nao foi barrado");
  await first.view.unmount();
  document.body.innerHTML = "";

  // Decisao: a ativacao sem ponteiro (`detail` 0: leitor de tela, teclado
  // virtual) e gesto deliberado, nunca o 2o toque de um toque duplo: vale
  // dentro da janela do lugar, depois dos 400 ms.
  const { np, view } = await smashAdded();
  await settle(450);
  await act(async () => {
    $(".np-primary").dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
  });
  await waitFor(() => np.calls.direct.length === 1, "o detail 0 dentro da janela do lugar foi engolido");
  await view.unmount();
});

test("R5 Ctrl+Enter de novo logo depois do Ctrl+Enter que fechou a montagem nao envia; depois da janela envia", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => $("#np-build-add"), "a montagem do smash nao abriu");
  await settle(400);
  await click(button("Ao ponto"));
  // Os dois na mesma rodada (sem esperar nada entre eles): deterministico.
  await key(document.activeElement ?? document.body, { key: "Enter", ctrlKey: true });
  await key(document.activeElement ?? document.body, { key: "Enter", ctrlKey: true });
  assert.ok($(".np-primary"), "o Ctrl+Enter nao fechou a montagem");
  await settle(100);
  assert.equal(np.calls.direct.length, 0, "o 2o Ctrl+Enter enviou junto");
  assert.ok($(".np-primary").classList.contains("np-nudge"), "o Ctrl+Enter engolido nao deu sinal");
  await settle(450);
  await key(document.activeElement ?? document.body, { key: "Enter", ctrlKey: true });
  await waitFor(() => np.calls.direct.length === 1, "o Ctrl+Enter de depois foi engolido");
  await view.unmount();
});

test("B1 Enter SEGURADO (repeat) nunca abre, escolhe nem adiciona: busca, campo do sabor vazio, Adicionar focado", async () => {
  const np = setupNovoPedido({ products: [XBURGER, PIZZA, COCA] });
  const view = await np.open();
  await waitFor(() => $("#np-search"));
  const search = $("#np-search");
  search.focus();
  await input(search, "2 x-burger");
  await key(search, { key: "Enter", repeat: true });
  await settle(60);
  assert.ok(!$(".npm"), "o Enter repetido na busca abriu a montagem");
  await key(search, { key: "Enter" });
  await waitFor(() => $("#np-build-add"), "o Enter de verdade nao abriu");
  await settle(400);
  // No jsdom o Enter num botao NAO gera clique: este caso passa mesmo sem a
  // barra (tautologico aqui); a prova real do botao focado e do Q3.
  $("#np-build-add").focus();
  await key($("#np-build-add"), { key: "Enter", repeat: true });
  await settle(60);
  assert.ok($(".npm"), "o Enter repetido no Adicionar focado adicionou");
  await click($("#np-build-back"));
  await input($("#np-search"), "");
  await waitFor(() => tile("Pizza Tradicional Grande"), "a busca nao limpou");
  await click(tile("Pizza Tradicional Grande"));
  await waitFor(() => row("Bacon"), "a pizza nao abriu");
  await settle(400);
  await click(row("Bacon"));
  await click(opt("Massa Tradicional + Borda Tradicional"));
  const field = $("#np-flv-q");
  field.focus();
  await key(field, { key: "Enter", repeat: true });
  await settle(60);
  assert.ok($(".npm"), "o Enter repetido no campo do sabor vazio adicionou");
  assert.equal($$(".np-lines .np-line:not(.np-held-line)").length, 0, "entrou linha com Enter segurado");
  void np;
  await view.unmount();
});

test("B7 retomada esvaziada (a quantidade volta a 1) e sair: a guardada antiga sai, com Desfazer, e nao trava o pedido", async () => {
  const np = setupNovoPedido({ products: [XBURGER, COCA] });
  const view = await np.open();
  await click(tile("Coca-Cola 2 litros"));
  await click(tile("X-burger"));
  await waitFor(() => $("#npm-qty-more"), "a montagem nao abriu");
  await tapWhenArmed(() => $("#npm-qty-more"), () => $(".npm-qty .np-n").textContent === "2", "o + nunca valeu");
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "nao guardou");
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => $("#npm-qty-less"), "o Retomar nao abriu");
  await tapWhenArmed(() => $("#npm-qty-less"), () => $(".npm-qty .np-n").textContent === "1", "o - nunca valeu");
  await click($("#np-build-back"));
  await settle(60);
  assert.ok(!$("[data-hold]"), "a retomada esvaziada voltou como era (e trava o pedido)");
  assert.ok($("#np-undo-held"), "saiu sem o Desfazer");
  await settle(450);
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1, "o pedido ficou travado pela guardada antiga");
  await view.unmount();
});

test("B8 o 2o toque do toque duplo no 'Tentar de novo' nunca escolhe um sabor: a trava arma de novo com as opcoes", async () => {
  let fail = true;
  const { view } = await openPizza({
    productDetail: async (id) => {
      if (fail) throw Object.assign(new Error("rede"), { status: 0 });
      return [PIZZA, COCA].find((item) => item.id === id);
    },
  });
  await waitFor(() => $("#npm-retry"), "o erro do detalhe nao apareceu");
  await settle(400);
  fail = false;
  // Congelado: a trava armada com as opcoes nunca "vence" por lentidao.
  freeze();
  try {
    await tapN($("#npm-retry"), 1);
    await waitFor(() => row("Calabresa 1"), "o 'Tentar de novo' nao trouxe as opcoes");
    await settle(60);
    await tapN(row("Calabresa 1"), 2);
    assert.notEqual(row("Calabresa 1").getAttribute("aria-pressed"), "true", "o 2o toque escolheu o sabor que chegou");
    advance(400);
    await tapN(row("Calabresa 1"), 1);
    await waitFor(() => row("Calabresa 1").getAttribute("aria-pressed") === "true", "depois da trava o toque nao escolheu");
  } finally {
    thaw();
  }
  await view.unmount();
});

test("C2 Enter SEGURADO que chega no body (o foco ainda nao entrou na montagem) nao adiciona: detalhe em cache, so opcionais", async () => {
  const np = setupNovoPedido({ products: [XBURGER, COCA] });
  const view = await np.open();
  // 1a venda do turno: o detalhe entra no cache.
  await click(tile("X-burger"));
  await waitFor(() => $("#np-build-back"), "a montagem nao abriu");
  await click($("#np-build-back"));
  await waitFor(() => $("#np-search"), "nao voltou ao cardapio");
  const search = $("#np-search");
  search.focus();
  await input(search, "2 x-burger");
  await key(search, { key: "Enter" });
  // Logo depois de abrir (o foco cai no body por 2 quadros): o Enter repetido.
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true }));
    });
  }
  await settle(120);
  assert.equal($$(".np-lines .np-line:not(.np-held-line)").length, 0, "o Enter segurado no body adicionou");
  assert.ok($(".npm"), "a montagem fechou com o Enter segurado");
  void np;
  await view.unmount();
});

test("C6 a resposta da busca do sabor do Quadro nao vira alerta no rodape do Builder ao encolher a tela", async () => {
  const { view } = await openPizza();
  await settle(400);
  const field = $("#np-flv-q");
  field.focus();
  await input(field, "zzzz");
  await key(field, { key: "Enter" });
  await settle(60);
  globalThis.innerWidth = 1024;
  window.innerWidth = 1024;
  try {
    await act(async () => {
      window.dispatchEvent(new window.Event("resize"));
    });
    await waitFor(() => $("#np-build-falta"), "a 1024 o Builder nao abriu");
    assert.doesNotMatch($("#np-build-falta").textContent, /noneFound|zzzz/, "a resposta da busca do Quadro grudou no rodape do Builder");
  } finally {
    globalThis.innerWidth = 1366;
    window.innerWidth = 1366;
  }
  await view.unmount();
});

test("C3/R14 o pedaco da folha que nao chega: barreira com o foco no 'Tentar de novo'; volta com o foco no campo do sabor; a comanda fica a vista", async () => {
  const quiet = console.error;
  console.error = () => {};
  let offline = true;
  try {
    const np = setupNovoPedido({
      products: [PIZZA, COCA],
      modules: {
        get "./ui/Montagem"() {
          if (offline) throw new Error("Failed to fetch dynamically imported module");
          return PASSTHROUGH;
        },
      },
    });
    const view = await np.open();
    await click(tile("Coca-Cola 2 litros"));
    await click(tile("Pizza Tradicional Grande"));
    await waitFor(() => $("#npb-fail-retry"), "a barreira da montagem nao apareceu");
    await waitFor(() => document.activeElement === $("#npb-fail-retry"), "o foco nao foi ao 'Tentar de novo'");
    assert.match($("#npb-fail-back").textContent, /novoPedido\.conferir\.back/);
    assert.ok($(".npm-col #npb-fail-retry"), "a barreira saiu do lugar da folha");
    assert.match($(".np-body > .np-cart")?.textContent ?? "", /Coca-Cola 2 litros/, "a comanda sumiu com a barreira");
    offline = false;
    await click($("#npb-fail-retry"));
    await waitFor(() => row("Calabresa 1"), "o 'Tentar de novo' nao abriu a folha");
    await waitFor(() => document.activeElement === $("#np-flv-q"), `o foco nao voltou ao campo do sabor (${document.activeElement?.id || document.activeElement?.tagName})`);
    assert.match($(".np-body > .np-cart")?.textContent ?? "", /Coca-Cola 2 litros/, "a comanda perdeu a Coca");
    await view.unmount();
  } finally {
    console.error = quiet;
  }
});

test("C18 o 2o toque com hora ANTERIOR a guarda (a thread travou no 1o handler) e engolido; C10 a janela conta pela hora do evento", async () => {
  const { np, view, at } = await smashAdded();
  const stamped = (type, stamp) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, detail: 1, button: 0 });
    Object.defineProperty(event, "timeStamp", { value: stamp });
    return event;
  };
  // C18: o 2o toque fisico ficou na fila; a hora dele e anterior a guarda.
  const early = stamped("mousedown", realNow() - 200);
  await act(async () => {
    $(".np-primary").dispatchEvent(early);
  });
  assert.equal(early.defaultPrevented, true, "o 2o toque enfileirado (hora anterior a guarda) passou");
  // C10: tratado depois de 750 ms, mas aconteceu a 500 ms do Adicionar.
  await until(at, 820);
  const late = stamped("mousedown", at + 500);
  await act(async () => {
    $(".np-primary").dispatchEvent(late);
  });
  assert.equal(late.defaultPrevented, true, "o toque de 500 ms tratado tarde passou (contou a hora do handler)");
  const fresh = stamped("mousedown", realNow());
  await act(async () => {
    $(".np-primary").dispatchEvent(fresh);
  });
  assert.equal(fresh.defaultPrevented, false, "depois da janela o toque de agora foi engolido");
  void np;
  await view.unmount();
});

test("C12 (decisao) duplo clique no ladrilho de produto so com grupos INATIVOS poe 2 unidades, como o ladrilho simples", async () => {
  const off = group("off", "Fora de linha", [option("o1", "Antigo", 100)], { isActive: false });
  const SIMPLES = product("sm", "Suco montado", 900, { modifierGroups: [off] });
  const np = setupNovoPedido({ products: [SIMPLES, COCA] });
  const view = await np.open();
  await tapN(tile("Suco montado"), 1);
  await waitFor(() => tile("Suco montado"), "o cardapio nao voltou");
  await tapN(tile("Suco montado"), 2);
  await waitFor(() => $(".np-lines .np-line"), "nao entrou");
  await settle(450);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  const units = np.calls.direct[0].body.items.filter((item) => item.productId === "sm").reduce((sum, item) => sum + item.quantity, 0);
  assert.equal(units, 2, "o duplo clique no ladrilho com grupos inativos nao pos 2 (a decisao mudou)");
  await view.unmount();
});

// O TA do Q3 (CPU 6x): o 2o clique FEITO 62 ms depois do 1o e ENTREGUE ~1 s
// depois. Toda janela compara hora de evento com hora de evento.
for (const channel of ["balcao", "mesa"]) {
  test(`TA (${channel}) duplo clique de 62 ms entregue 1 s depois: engolido, 0 envios; 800 ms fisicos entregues juntos: vale`, async () => {
    const { view, sent } = await B1_CHANNELS[channel]();
    await click(tile("Smash Duplo"));
    await waitFor(() => $("#np-build-add"), "a montagem do smash nao abriu");
    await settle(400);
    await click(button("Ao ponto"));
    const t0 = realNow();
    await pointerClick($("#np-build-add"), 1, { stamp: t0 });
    await waitFor(() => $(".np-primary"), "a sacola nao voltou");
    // A thread "travou": o 2o clique (feito a 62 ms) so e tratado 1 s depois.
    await settle(1000);
    await pointerClick($(".np-primary"), 2, { stamp: t0 + 62 });
    await pointerClick($(".np-primary"), 1, { stamp: t0 + 70, ...FAR });
    await settle(250);
    assert.equal(sent(), 0, `o 2o clique de 62 ms entregue tarde lancou (${channel})`);
    // O Enter (Ctrl+Enter) feito logo depois e entregue tarde: tambem nao.
    const late = stamped(new window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }), t0 + 90);
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(late);
    });
    await settle(250);
    assert.equal(sent(), 0, `o Ctrl+Enter de 90 ms entregue tarde lancou (${channel})`);
    // Um clique feito 800 ms depois (fora de todas as janelas) vale, mesmo entregue junto.
    await pointerClick($(".np-primary"), 1, { stamp: t0 + 800, ...FAR });
    await waitFor(() => sent() > 0, `o clique de 800 ms fisicos foi engolido (${channel})`);
    await view.unmount();
  });
}

test("TA o relogio da guarda e o do GESTO que adicionou: Adicionar feito 1 s antes de ser tratado; clique feito 800 ms depois dele vale", async () => {
  const { view, sent } = await B1_CHANNELS.balcao();
  await click(tile("Smash Duplo"));
  await waitFor(() => $("#np-build-add"), "a montagem do smash nao abriu");
  // As opcoes pintadas bem antes do Adicionar (feito 1 s antes de ser tratado).
  await settle(1500);
  await click(button("Ao ponto"));
  // O Adicionar foi FEITO 1 s antes de ser tratado (a thread travou).
  const t0 = realNow() - 1000;
  await pointerClick($("#np-build-add"), 1, { stamp: t0 });
  await waitFor(() => $(".np-primary"), "a sacola nao voltou");
  await pointerClick($(".np-primary"), 1, { stamp: t0 + 62, ...FAR });
  await settle(250);
  assert.equal(sent(), 0, "o 2o clique de 62 ms (pelo relogio do gesto) lancou");
  await pointerClick($(".np-primary"), 1, { stamp: t0 + 800, ...FAR });
  await waitFor(() => sent() === 1, "o clique feito 800 ms depois do Adicionar foi engolido (a guarda armou pela hora do handler)");
  await view.unmount();
});

test("TA depois de VOLTAR (sem a guarda do Adicionar) os 400 ms contam pela hora do evento: clique de 62 ms entregue 1 s depois nao lanca", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click(tile("Smash Duplo"));
  await waitFor(() => $("#np-build-back"), "a montagem nao abriu");
  await settle(400);
  const t0 = realNow();
  await pointerClick($("#np-build-back"), 1, { stamp: t0 });
  await waitFor(() => $(".np-primary"), "a sacola nao voltou");
  await settle(1000);
  await pointerClick($(".np-primary"), 1, { stamp: t0 + 62, ...FAR });
  await settle(250);
  assert.equal(np.calls.direct.length, 0, "o clique de 62 ms depois do Voltar, entregue 1 s depois, lancou");
  await pointerClick($(".np-primary"), 1, { stamp: realNow(), ...FAR });
  await waitFor(() => np.calls.direct.length === 1, "o clique de agora foi engolido");
  await view.unmount();
});

// O Ctrl+Enter DUPLO do Q3 (CPU 6x): dois keydown fisicos a 60 ms, com o foco
// no campo do sabor; o 2o entregue (a) depois de o estado assentar e (b) na
// mesma rodada, sem deixar o React rodar entre eles.
for (const settleBetween of [true, false]) {
  test(`TA Ctrl+Enter duplo a 60 ms com o foco no campo do sabor (${settleBetween ? "estado assentado" : "sem rodar entre eles"}): adiciona 1 e nao lanca; o de 400 ms fisicos lanca`, async () => {
    const { np, view } = await openPizza();
    await settle(400);
    await click(row("Bacon"));
    await click(opt("Massa Tradicional + Borda Tradicional"));
    const field = $("#np-flv-q");
    field.focus();
    const t0 = realNow();
    const press = (stamp) => stamped(new window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }), stamp);
    if (settleBetween) {
      await act(async () => {
        (document.activeElement ?? document.body).dispatchEvent(press(t0));
      });
      await settle(300);
      await act(async () => {
        (document.activeElement ?? document.body).dispatchEvent(press(t0 + 60));
      });
    } else {
      await act(async () => {
        field.dispatchEvent(press(t0));
        (document.activeElement ?? document.body).dispatchEvent(press(t0 + 60));
      });
    }
    await settle(250);
    assert.equal(np.calls.direct.length, 0, "o 2o Ctrl+Enter de 60 ms lancou o pedido");
    assert.equal($$(".np-lines .np-line:not(.np-held-line)").length, 1, "o Ctrl+Enter duplo nao pos exatamente 1 pizza");
    // O deliberado: 400 ms fisicos depois do ultimo que valeu (o 1o) e do 2o.
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(press(t0 + 500));
    });
    await waitFor(() => np.calls.direct.length === 1, "o Ctrl+Enter de 400 ms fisicos foi engolido");
    // O 2o Ctrl+Enter tambem nao ADICIONOU de novo (a linha somaria 2 pizzas).
    const pizzas = np.calls.direct[0].body.items.filter((item) => item.productId === "pz").reduce((sum, item) => sum + item.quantity, 0);
    assert.equal(pizzas, 1, "o Ctrl+Enter duplo pos 2 pizzas");
    await view.unmount();
  });
}

/* ---- o desenho novo da folha (Onda 3 da Comanda viva, 13/11/2026) ---- */

test("R10 o tamanho recolhido: 'Trocar' abre as opcoes, o broto muda o preco dos sabores (multiplicador) e a linha recolhe de novo", async () => {
  const { view } = await openPizza();
  await settle(400);
  const size = () => $$("[data-faixa]")[0];
  assert.match(row("Bacon").querySelector(".npm-pr").textContent, /^R\$\s?57$/);
  await click(size().querySelector(".npm-more"));
  assert.deepEqual([...size().querySelectorAll("[data-opt]")].map((element) => element.getAttribute("title")), ["Broto", "Grande"], "o 'Trocar' nao abriu as opcoes");
  assert.ok(!size().querySelector(".npm-more"), "aberto e o 'Trocar' seguiu");
  await click(opt("Broto"));
  assert.match(row("Bacon").querySelector(".npm-pr").textContent, /^R\$\s?34,20$/, "o preco do sabor nao acompanhou o tamanho (60%)");
  assert.deepEqual([...size().querySelectorAll("[data-opt]")].map((element) => element.getAttribute("title")), ["Broto"], "escolhido, o tamanho nao recolheu");
  assert.equal(opt("Broto").getAttribute("aria-checked"), "true");
  await view.unmount();
});

test("R9 grupo contador ('Adicionais') na folha: o cartao soma com N x, o '-' ao lado tira um; ate o maximo do grupo", async () => {
  const extras = group(
    "ex",
    "Adicionais",
    [option("ex-bacon", "Bacon", 500), option("ex-ovo", "Ovo", 300), option("ex-queijo", "Queijo", 400)],
    { maxSelected: 2 },
  );
  const LIVRE = product("lv", "Lanche livre", 2000, { modifierGroups: [extras] });
  const np = setupNovoPedido({ products: [LIVRE, COCA] });
  const view = await np.open();
  await click(tile("Lanche livre"));
  await waitFor(() => row("Bacon"), "a folha do lanche nao abriu");
  await settle(400);
  assert.ok($("#npm-m-ex-bacon").hidden, "o '-' a vista sem nada escolhido");
  await click(row("Bacon"));
  await click(row("Bacon"));
  assert.match(row("Bacon").querySelector(".npm-n").textContent, /^2×$/, "o cartao nao mostra 2 x");
  assert.ok(!$("#npm-m-ex-bacon").hidden, "o '-' nao apareceu");
  assert.match(row("Bacon").querySelector(".npm-pr").textContent, /^\+R\$\s?5$/, "o adicional nao saiu como acrescimo");
  await click(row("Ovo"));
  assert.match(status(), /novoPedido\.quadro\.maxGroup 2 adicionais/, "o maximo do grupo nao avisou no rodape");
  assert.equal(row("Ovo").getAttribute("aria-pressed"), "false", "passou do maximo do grupo");
  await click($("#npm-m-ex-bacon"));
  assert.match(row("Bacon").querySelector(".npm-n").textContent, /^1×$/);
  await view.unmount();
});

test("R11 grupo obrigatorio sem opcao a venda: o aviso no topo da folha (no lugar, sem toast)", async () => {
  const bebida = group("bb", "Bebida do combo", [option("bb1", "Suco", 0, { isActive: false })], { isRequired: true, minSelected: 1 });
  const extras = group("ex", "Extras", [option("ex1", "Molho", 200)], { maxSelected: 3 });
  const COMBO = product("cb", "Combo", 3000, { modifierGroups: [bebida, extras] });
  const np = setupNovoPedido({ products: [COMBO, COCA] });
  const view = await np.open();
  await click(tile("Combo"));
  await waitFor(() => $(".npm-blocked"), "o grupo bloqueado nao avisou");
  assert.equal($(".npm-blocked").getAttribute("role"), "alert");
  assert.match($(".npm-blocked").textContent, /novoPedido\.quadro\.blocked Bebida do combo/);
  assert.ok($(".npm .npm-h + .npm-blocked"), "o aviso nao esta no topo da folha");
  assert.ok(!$(".ros-toast, [role='alert'].toast"), "sem toast");
  await view.unmount();
});

test("R1/edicao: 'Editando' no titulo, a linha nao vira 'Montando' e 'Tirar da sacola' tira a linha", async () => {
  const np = setupNovoPedido({ products: [XBURGER, COCA] });
  const view = await np.open();
  await click(tile("X-burger"));
  await waitFor(() => row("Bacon extra"), "a folha nao abriu");
  await settle(400);
  await click(row("Bacon extra"));
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line"), "o X-burger nao entrou");
  await click($(".np-lines .np-line .np-line-main"));
  await waitFor(() => $("#np-build-drop"), "editar nao abriu a folha com o 'Tirar da sacola'");
  assert.match($("#npm-title").textContent, /novoPedido\.quadro\.editing/);
  assert.equal(row("Bacon extra").getAttribute("aria-pressed"), "true", "a edicao nao trouxe a escolha da linha");
  assert.ok(!$("[data-hold]"), "a edicao apareceu como montagem guardada");
  await click($("#np-build-drop"));
  await waitFor(() => !$(".npm"), "o 'Tirar da sacola' nao fechou a folha");
  assert.equal($$(".np-lines .np-line:not(.np-held-line)").length, 0, "a linha editada ficou");
  await view.unmount();
});

test("R5 1-9 com o foco nas opcoes de um grupo escolhe a N; fora delas o numero vai para o campo do sabor", async () => {
  const { view } = await openPizza();
  await settle(400);
  opt("Massa Tradicional + Borda Tradicional").focus();
  await key(document.activeElement, { key: "2" });
  assert.equal(opt("Massa Tradicional + Borda Cheddar").getAttribute("aria-checked"), "true", "o 2 nao escolheu a 2a opcao do grupo");
  row("Bacon").focus();
  await key(document.activeElement, { key: "5" });
  await waitFor(() => document.activeElement === field(), "o numero fora do grupo nao foi ao campo do sabor");
  assert.equal(field().value, "5");
  await view.unmount();
});

test("R6 PgUp/PgDn rolam a lista de sabores (a unica regiao da folha que rola)", async () => {
  const { view } = await openPizza();
  const flav = $(".npm-flav");
  let top = 0;
  Object.defineProperty(flav, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (value) => {
      top = Math.max(0, value);
    },
  });
  row("Bacon").focus();
  await key(document.activeElement, { key: "PageDown" });
  assert.ok(top > 0, "o PgDn nao rolou a lista de sabores");
  const after = top;
  await key(document.activeElement, { key: "PageUp" });
  assert.ok(top < after, "o PgUp nao voltou a lista");
  await view.unmount();
});

test("R1 a montagem guardada ('Montando') aparece na comanda a vista enquanto outra montagem esta aberta; a aberta nao aparece duas vezes", async () => {
  const np = setupNovoPedido({ products: [XBURGER, PIZZA, COCA] });
  const view = await np.open();
  await click(tile("X-burger"));
  await waitFor(() => row("Bacon extra"), "a folha nao abriu");
  await settle(400);
  await click(row("Bacon extra"));
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "a montagem nao ficou guardada");
  await click(tile("Pizza Tradicional Grande"));
  await waitFor(() => row("Calabresa 1"), "a pizza nao abriu");
  assert.equal($$(".np-body > .np-cart [data-hold]").length, 1, "a guardada sumiu da comanda com outra montagem aberta");
  assert.match($(".np-body > .np-cart [data-hold]").textContent, /novoPedido\.quadro\.heldTag/);
  // Retomar a guardada daqui guarda a pizza aberta (com algo feito) e abre o X-burger.
  await settle(400);
  await click(row("Bacon"));
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => row("Bacon extra")?.getAttribute("aria-pressed") === "true", "o Retomar nao abriu o X-burger como estava");
  assert.equal($$("[data-hold]").length, 1, "a aberta apareceu tambem como guardada (ou a pizza se perdeu)");
  assert.match($("[data-hold]").getAttribute("title") ?? $("[data-hold]").textContent, /Pizza Tradicional Grande/);
  await view.unmount();
});

/* ---- revisao independente da Comanda viva (grupos menores da folha) ---- */

/** O grupo menor da folha pelo nome (a faixa `.npm-x`). */
const faixa = (name) => $$(".npm-x").find((element) => element.querySelector(".npm-xh b")?.textContent === name);

const BURGER_GRUPOS = () => {
  const carnes = group(
    "cn",
    "Carne",
    ["c1", "c2", "c3", "c4", "c5", "c6"].map((id) => option(id, `Carne ${id}`, 0)),
    { isRequired: true, minSelected: 1, maxSelected: 1 },
  );
  const ponto = group("pt", "Ponto", [option("p1", "Mal passado", 0), option("p2", "Bem passado", 0)], { isRequired: true, minSelected: 1, maxSelected: 1 });
  const adicionais = group(
    "ad",
    "Adicionais",
    ["a1", "a2", "a3", "a4"].map((id) => option(id, `Adicional ${id}`, 0)),
    { maxSelected: 3 },
  );
  const molhos = group(
    "ml",
    "Molhos",
    ["m1", "m2", "m3"].map((id) => option(id, `Molho ${id}`, 0)),
    { isRequired: true, minSelected: 2, maxSelected: 3 },
  );
  return product("bg", "Burger montado", 3000, { modifierGroups: [carnes, ponto, adicionais, molhos] });
};

test("grupo de varias escolhas segue aberto ate o maximo; o de escolha unica recolhe na escolha", async () => {
  const np = setupNovoPedido({ products: [BURGER_GRUPOS(), COCA] });
  const view = await np.open();
  await click(tile("Burger montado"));
  await waitFor(() => faixa("Adicionais"), "a folha do burger nao abriu");
  const visible = (name) => faixa(name).querySelectorAll(".npm-o").length;
  // "Adicionais ate 3": o 1o e o 2o toque nao recolhem.
  await click($("#npm-o-a1"));
  assert.ok(faixa("Adicionais").hasAttribute("data-open"), "o grupo de ate 3 recolheu no 1o toque");
  assert.equal(visible("Adicionais"), 4);
  await click($("#npm-o-a2"));
  assert.ok(faixa("Adicionais").hasAttribute("data-open"), "o grupo de ate 3 recolheu no 2o toque");
  // No maximo recolhe (so as escolhidas e o "Trocar").
  await click($("#npm-o-a3"));
  assert.ok(!faixa("Adicionais").hasAttribute("data-open"), "o grupo no maximo nao recolheu");
  assert.equal(visible("Adicionais"), 3);
  assert.ok(faixa("Adicionais").querySelector(".npm-more"), "o grupo recolhido sem o 'Trocar'");
  // Obrigatorio de minimo 2: o 1o toque deixa o grupo aberto (e faltando).
  await click($("#npm-o-m1"));
  assert.ok(faixa("Molhos").hasAttribute("data-open"), "o obrigatorio de minimo 2 recolheu faltando");
  assert.equal(visible("Molhos"), 3);
  // Escolha unica: recolhe na escolha.
  await click($("#npm-o-p1"));
  assert.ok(!faixa("Ponto").hasAttribute("data-open"), "o grupo de escolha unica nao recolheu");
  void np;
  await view.unmount();
});

test("grupo recolhido: o 2 escolhe a 2a opcao do grupo, a 1a seta ja anda e o 'Trocar' do mouse poe o foco na escolhida", async () => {
  const np = setupNovoPedido({ products: [BURGER_GRUPOS(), COCA] });
  const view = await np.open();
  await click(tile("Burger montado"));
  await waitFor(() => faixa("Ponto"), "a folha do burger nao abriu");
  await click($("#npm-o-p1"));
  await waitFor(() => !faixa("Ponto").hasAttribute("data-open"), "o Ponto nao recolheu");
  // O 2 com o foco no grupo recolhido escolhe a 2a do grupo (pelo modelo).
  $("#npm-o-p1").focus();
  await key($("#npm-o-p1"), { key: "2" });
  await waitFor(() => $("#npm-o-p2")?.getAttribute("aria-checked") === "true", "o 2 nao escolheu a 2a opcao do grupo recolhido");
  // A 1a seta no grupo recolhido abre e ja anda (marca o radio vizinho). O
  // foco que a escolha manda ao proximo grupo que falta assenta antes.
  await waitFor(() => !faixa("Ponto").hasAttribute("data-open"), "o Ponto nao recolheu de novo");
  await settle(150);
  $("#npm-o-p2").focus();
  await key($("#npm-o-p2"), { key: "ArrowLeft" });
  await waitFor(() => $("#npm-o-p1")?.getAttribute("aria-checked") === "true", "a 1a seta no grupo recolhido nao andou");
  assert.ok(document.activeElement === $("#npm-o-p1"), "a seta nao levou o foco a vizinha");
  // "Trocar" com o mouse (detail 1): o foco vai a escolhida, nunca fica no body.
  await click($("#npm-o-p1"));
  await waitFor(() => faixa("Ponto").querySelector(".npm-more"), "o Ponto nao mostrou o 'Trocar'");
  await settle(150);
  const change = faixa("Ponto").querySelector(".npm-more");
  // O mouse poe o foco no proprio "Trocar" antes do clique (e ele some).
  change.focus();
  await act(async () => {
    change.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
  await waitFor(() => document.activeElement === $("#npm-o-p1"), "o 'Trocar' do mouse deixou o foco fora da escolhida");
  void np;
  await view.unmount();
});

test("com o foco na comanda, a montagem aberta ao lado nao recebe os digitos nem o PgDn; o grupo principal diz a regra", async () => {
  const np = setupNovoPedido({ products: [BURGER_GRUPOS(), COCA] });
  const view = await np.open();
  await click(tile("Coca-Cola 2 litros"));
  await click(tile("Burger montado"));
  await waitFor(() => $("#np-flv-q"), "a folha do burger nao abriu");
  // A regra do grupo principal ao lado da contagem (obrigatorio · escolha 1).
  assert.match($(".npm-count").textContent, /novoPedido\.quadro\.req · novoPedido\.quadro\.one/);
  const inComanda = $(".npk #np-note-btn");
  assert.ok(inComanda, "a comanda nao esta a vista ao lado da montagem");
  inComanda.focus();
  const digit = new window.KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true });
  await act(async () => {
    inComanda.dispatchEvent(digit);
  });
  await settle(30);
  assert.equal(digit.defaultPrevented, false, "o digito com o foco na comanda foi para a montagem");
  assert.equal($("#np-flv-q").value, "", "o digito com o foco na comanda caiu na busca do sabor");
  const page = new window.KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true });
  await act(async () => {
    inComanda.dispatchEvent(page);
  });
  assert.equal(page.defaultPrevented, false, "o PgDn com o foco na comanda rolou os sabores");
  void np;
  await view.unmount();
});

test("o X do topo com a montagem aberta poe o pedido em espera com a montagem guardada (nada se perde)", async () => {
  const np = setupNovoPedido({ products: [BURGER_GRUPOS(), COCA] });
  const view = await np.open();
  await click(tile("Coca-Cola 2 litros"));
  await click(tile("Burger montado"));
  await waitFor(() => faixa("Ponto"), "a folha do burger nao abriu");
  await click($("#npm-o-p2"));
  await click($("#npm-o-a1"));
  await click($("#np-close"));
  assert.deepEqual(np.outcomes, [{ kind: "held" }]);
  const [saved] = np.store.readHeld(OWNER);
  assert.ok(saved, "o X nao guardou o pedido");
  assert.match(saved.lines[0].name, /Coca-Cola 2 litros/);
  assert.equal(saved.held?.length, 1, "a montagem aberta se perdeu no X");
  assert.match(JSON.stringify(saved.held[0]), /p2/, "a escolha do Ponto se perdeu");
  assert.match(JSON.stringify(saved.held[0]), /a1/, "o adicional se perdeu");
  await view.unmount();
});
