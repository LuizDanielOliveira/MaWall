import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, key, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O QUADRO DA MONTAGEM (prototipo v4 aprovado pelo dono em 11/11/2026), no
 * modo largo, com React de verdade. O jsdom nao mede texto (tudo cabe numa
 * linha) e toda caixa tem 640 x 420 (o fixture): o encaixe sai, as linhas do
 * quadro existem e as regras de toque, teclado, gaveta e montagem guardada
 * sao as de producao. Cada caso cita a regra da especificacao.
 */

// O jsdom nao tem geometria: aqui um elemento "aparece" quando nada acima dele
// esta escondido (a armadilha de Tab da gaveta circula so no visivel).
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
        option("calabresa", "Calabresa 1", 4700, { description: "Calabresa fatiada e cebola" }),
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

const row = (name) => $$(".npq [data-flv]").find((element) => element.querySelector("[data-nome]")?.textContent.replace(/ |‑/g, (c) => (c === "‑" ? "-" : " ")) === name);
const opt = (name) => $$(".npq [data-opt]").find((element) => element.getAttribute("title") === name);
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
  if (!options.productDetail) await waitFor(() => row("Calabresa 1"), "o quadro nao abriu");
  // O foco inicial da montagem chega dois quadros depois (act.focus): espera.
  await settle(60);
  return { np, view };
}

test("o quadro: todo sabor a vista (sem pagina), pausado NO LUGAR, faixa com o nome real e o resto do cadastro", async () => {
  const { view } = await openPizza();
  assert.ok($(".npq"), "o modo largo abre o Quadro");
  assert.ok(!$(".np-build"), "o Builder paginado nao aparece no modo largo");
  assert.ok(!$(".np-pager"), "sem paginador");
  const names = $$(".npq [data-flv] [data-nome]").map((element) => element.textContent);
  assert.deepEqual(names, ["Calabresa 1", "Quatro queijos", "Bacon", "Lombo", "Brocolis com bacon", "Mussarela", "Portuguesa"], "a ordem do cadastro, o pausado no lugar");
  assert.equal(row("Lombo").getAttribute("aria-disabled"), "true");
  assert.match(row("Lombo").textContent, /novoPedido\.quadro\.paused/);
  // (3).4: a faixa dos grupos pequenos (o tamanho e a massa/borda), titulo = nome real.
  const faixas = $$("[data-faixa]");
  assert.deepEqual(faixas.map((element) => element.querySelector(".npq-ft b").textContent), ["Tamanho", "Massa e borda"]);
  assert.equal(faixas[1].querySelector(".npq-fpre").textContent, "Massa Tradicional +", "o prefixo comum vai para baixo do titulo");
  assert.deepEqual(
    $$("[data-faixa]")[1].querySelectorAll("[data-opt]").length && [...faixas[1].querySelectorAll("[data-opt] [data-nome]")].map((element) => element.lastChild.textContent),
    ["Borda Tradicional", "Borda Cheddar"],
  );
  assert.ok($("[data-rodape]"), "o rodape");
  assert.ok($("#np-pill"), "a sacola vira o botao do topo");
  assert.ok(!$(".np-cart:not(.npq-drawer)"), "a sacola lateral nao fica atras do quadro");
  await view.unmount();
});

test("(3).10 pickFlavor: Inteira escolhe e zera a metade 2; Meio a meio guarda a 1a; (3).9 cobra o mais caro com o nome", async () => {
  const { view } = await openPizza();
  await click($("#npq-hf-meio"));
  await click(row("Calabresa 1"));
  assert.match(row("Calabresa 1").textContent, /novoPedido\.quadro\.halfTag 1/);
  await click(row("Quatro queijos"));
  assert.match(row("Quatro queijos").textContent, /novoPedido\.quadro\.halfTag 2/);
  await click(opt("Massa Tradicional + Borda Tradicional"));
  assert.match(status(), /novoPedido\.quadro\.readyMax Quatro queijos R\$\s?64,00/, "a regra da pizza com o nome e o preco do mais caro");
  await click($("#npq-hf-inteira"));
  await click(row("Bacon"));
  await click($("#npq-hf-meio"));
  assert.match($("#npq-half-0").textContent, /Bacon/);
  assert.match($("#npq-half-1").textContent, /novoPedido\.quadro\.halfEmpty/, "Inteira -> Bacon -> Meio a meio: metade 2 vazia");
  await view.unmount();
});

test("(3).11 busca do sabor pelo nome E pela descricao; Enter escolhe o marcado; 'a/b' faz meio a meio", async () => {
  const { view } = await openPizza();
  await typeIn(field(), "bacon");
  // O nome que comeca com o termo vem antes ("Bacon" antes de "Brocolis com bacon").
  assert.equal($(".npq [data-best]")?.getAttribute("data-flv"), "bacon");
  assert.equal(row("Bacon").getAttribute("data-hit"), "nome");
  assert.equal(row("Brocolis com bacon").getAttribute("data-hit"), "nome");
  assert.ok(row("Calabresa 1").hasAttribute("data-dim"), "quem nao bate fica apagado, no lugar");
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
  assert.equal($("#npq-hf-meio").getAttribute("aria-checked"), "true", "virou meio a meio");
  assert.match($("#npq-half-0").textContent, /Calabresa/);
  assert.match($("#npq-half-1").textContent, /Quatro queijos/);
  await view.unmount();
});

test("(5).5 'mussarela/mussarela': nada escolhido calado, a resposta no rodape; pausado avisa", async () => {
  const { view } = await openPizza();
  await typeIn(field(), "mussarela/mussarela");
  await key(field(), { key: "Enter" });
  assert.match(status(), /novoPedido\.quadro\.same Mussarela 1/);
  assert.equal($$(".npq [data-flv][aria-pressed='true']").length, 0, "escolheu outro sabor calado");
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

test("(1).3 a gaveta: a MESMA sacola, X a vista, Tab preso dentro; Esc fecha a gaveta antes de sair da montagem", async () => {
  const np = setupNovoPedido({ products: [PIZZA, COCA] });
  const view = await np.open();
  await click(tile("Coca-Cola 2 litros"));
  await click(tile("Pizza Tradicional Grande"));
  await waitFor(() => row("Calabresa 1"), "o quadro nao abriu");
  assert.equal($("#npq-drawer").hasAttribute("data-open"), false);
  assert.equal($("#np-pill").getAttribute("aria-expanded"), "false");
  await settle(60);
  await click($("#np-pill"));
  const drawer = $("[data-gaveta]");
  assert.ok(drawer.hasAttribute("data-open"), "a gaveta nao abriu");
  await waitFor(() => document.activeElement?.id === "np-drawer-x", "o foco nao foi para o X da gaveta");
  assert.ok(drawer.querySelector(".np-lines .np-line"), "a sacola de verdade (as linhas) dentro da gaveta");
  assert.match(drawer.textContent, /Coca-Cola 2 litros/);
  assert.ok($(".npq-under").hasAttribute("inert"), "o quadro fica inerte sob o veu");
  const seen = new Set();
  for (let turn = 0; turn < 40; turn += 1) {
    await key(document.activeElement, { key: "Tab", shiftKey: turn % 7 === 6 });
    assert.ok(drawer.contains(document.activeElement), `Tab ${turn + 1}: o foco saiu da gaveta (${document.activeElement?.id || document.activeElement?.className})`);
    seen.add(document.activeElement);
  }
  assert.ok(seen.size >= 3, "o Tab nao circulou dentro da gaveta");
  await key(document.activeElement, { key: "Escape" });
  assert.equal(drawer.hasAttribute("data-open"), false, "Esc nao fechou a gaveta");
  assert.ok(row("Calabresa 1"), "Esc com a gaveta aberta saiu da montagem");
  await waitFor(() => document.activeElement?.id === "np-pill", "o foco nao voltou ao botao da sacola");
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

test("(3).8 carregando: o quadro sai do produto da lista e nao pula quando o detalhe chega; erro tem Tentar de novo", async () => {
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
  await waitFor(() => $(".npq-board[data-fit]"), "o quadro carregando nao tem encaixe");
  const loading = $(".npq-board").getAttribute("data-fit");
  assert.ok($(".npq-skel"), "carregando mostra o esqueleto no mesmo encaixe");
  release();
  await waitFor(() => $("#npq-retry"), "o erro nao ofereceu Tentar de novo");
  await click($("#npq-retry"));
  await waitFor(() => row("Calabresa 1"), "Tentar de novo nao trouxe o quadro");
  assert.equal($(".npq-board").getAttribute("data-fit"), loading, "o quadro pulou quando o detalhe chegou");
  await view.unmount();
});

test("(5).2 o dialogo aponta para um titulo que existe na montagem", async () => {
  const { view } = await openPizza();
  const dialog = $(".np-modal");
  const id = dialog.getAttribute("aria-labelledby");
  assert.ok(id && document.getElementById(id), "o aria-labelledby aponta para o nada");
  assert.match(document.getElementById(id).textContent, /novoPedido\.quadro\.title Pizza Tradicional Grande/);
  await view.unmount();
});

test("o Adicionar com falta acende o que falta e nao adiciona; com tudo, entra na sacola com o preco do mais caro", async () => {
  const { view } = await openPizza();
  await click($("#np-build-add"));
  assert.ok(!$(".np-lines .np-line"));
  assert.match(status(), /novoPedido\.build\.missing/);
  await click($("#npq-hf-meio"));
  await click(row("Calabresa 1"));
  await click(row("Quatro queijos"));
  await click(opt("Massa Tradicional + Borda Cheddar"));
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line"), "a pizza nao entrou");
  assert.match($(".np-lines .np-line").textContent, /79,00/, "64,00 do mais caro + 15,00 da borda");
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
  await waitFor(() => $(".npq-qty .np-n"), "a montagem nao abriu");
  assert.equal($(".npq-qty .np-n").textContent, "2", "a quantidade da busca se perdeu");
  await view.unmount();
});

test("(1).8 o status aparece SEMPRE: com a observacao longa preenchida e as 2 metades, a regra do mais caro esta no rodape", async () => {
  const { view } = await openPizza({ intake: { features: ["item-notes", "delivery-note"], store: null, prepMinutes: null, brands: [] } });
  await click($("#npq-hf-meio"));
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
  await click($("#npq-hf-meio"));
  await click(row("Calabresa 1"));
  await click(row("Quatro queijos"));
  await waitFor(() => document.activeElement?.id === "npq-o-tradicional", "faltando a borda, o foco nao foi para a faixa");
  await click(opt("Massa Tradicional + Borda Cheddar"));
  await waitFor(() => document.activeElement?.id === "np-build-add", "pronta, o foco nao foi para o Adicionar");
  const chosen = opt("Massa Tradicional + Borda Cheddar");
  assert.equal(chosen.getAttribute("aria-checked"), "true");
  assert.ok(chosen.querySelector(".npq-ck svg"), "a opcao escolhida nao mostra o check");
  assert.ok(!opt("Massa Tradicional + Borda Tradicional").querySelector(".npq-ck svg"), "a nao escolhida mostrou o check");
  // Enter num botao focado e o clique nativo do navegador (o jsdom nao o sintetiza).
  await click(document.activeElement);
  await waitFor(() => $(".np-lines .np-line"), "o Adicionar focado nao adicionou");
  await view.unmount();
});
