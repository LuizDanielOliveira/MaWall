import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, builder, button, choice, clearHeld, DESENHO_NOVO, key, PONTO, product, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O TECLADO DO "NOVO PEDIDO" (W1, 08/11/2026).
 *
 * Com o modal por cima, "/" e Ctrl/Cmd+K sao DELE: focam a busca do cardapio e
 * param no `document`, antes do `window`, onde o AppShell abriria a paleta.
 * Alt+1..4 troca o canal pelo `code` da tecla (no Mac a Option muda o
 * caractere). Ctrl/Cmd+Enter cria.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

test("'/' e Ctrl+K focam a busca e nunca chegam ao window (a paleta do AppShell)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const reached = [];
  const spy = (event) => reached.push(event.key);
  window.addEventListener("keydown", spy);
  try {
    $("#np-close").focus();
    await key($("#np-close"), { key: "/" });
    await waitFor(() => document.activeElement?.id === "np-search", "'/' nao focou a busca");
    $("#np-close").focus();
    await key($("#np-close"), { key: "k", ctrlKey: true });
    await waitFor(() => document.activeElement?.id === "np-search", "Ctrl+K nao focou a busca");
    assert.deepEqual(reached, [], "a tecla vazou para o window");
  } finally {
    window.removeEventListener("keydown", spy);
    await view.unmount();
  }
});

test("Alt+2 vai para Retirada e Alt+1 volta ao Balcao (pelo codigo da tecla)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await key(document.body, { key: "™", code: "Digit2", altKey: true });
  assert.match($(".np-seg [aria-checked='true']").textContent, /retirada/);
  await key(document.body, { key: "¡", code: "Digit1", altKey: true });
  assert.match($(".np-seg [aria-checked='true']").textContent, /balcao/);
  await view.unmount();
});

test("Ctrl+Enter cria o pedido (o mesmo caminho do botao)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await key(document.body, { key: "Enter", ctrlKey: true });
  await waitFor(() => np.calls.direct.length === 1, "Ctrl+Enter nao criou");
  await waitOutcome(np, 1);
  assert.equal(np.outcomes[0].kind, "created");
  await view.unmount();
});

test("Enter na busca adiciona o destacado com a quantidade da frente ('3 coca')", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const search = $("#np-search");
  search.focus();
  const { input } = await import("./test-support/component-harness.mjs");
  await input(search, "3 coca");
  await key(search, { key: "Enter" });
  const line = $(".np-lines .np-line");
  assert.match(line.textContent, /Coca-Cola Lata/);
  assert.match(line.querySelector(".np-qty").textContent, /3/);
  await view.unmount();
});

test("depois do Enter na busca o texto fica selecionado: o proximo nome substitui (critico A, M1)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const search = $("#np-search");
  search.focus();
  const { input } = await import("./test-support/component-harness.mjs");
  await input(search, "coca");
  await key(search, { key: "Enter" });
  assert.match($(".np-lines .np-line").textContent, /Coca-Cola Lata/);
  // Com o texto inteiro selecionado, "guarana" troca "coca" em vez de virar
  // "cocaguarana".
  await waitFor(
    () =>
      document.activeElement === search &&
      search.value === "coca" &&
      search.selectionStart === 0 &&
      search.selectionEnd === search.value.length,
    "a busca nao ficou selecionada depois do Enter",
  );
  await view.unmount();
});

test("as dicas de tecla so no modo teclado: a primeira tecla liga, o toque desliga", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const dialog = $(".np-modal");
  assert.equal(dialog.hasAttribute("data-kbd"), false, "abriu ja em modo teclado");
  // Modificador sozinho nao conta (Alt sozinho nao e usar o teclado).
  await key(document.body, { key: "Alt", altKey: true });
  assert.equal(dialog.hasAttribute("data-kbd"), false);
  await key(document.body, { key: "Tab" });
  assert.equal(dialog.hasAttribute("data-kbd"), true, "Tab nao ligou as dicas");
  document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
  assert.equal(dialog.hasAttribute("data-kbd"), false, "o toque nao desligou as dicas");
  await view.unmount();
});

/*
 * B1 (critico, 09/11/2026): a montagem aberta pela busca e o Conferir aberto
 * pelo menu nunca deixam o foco no body (sem anel, o Tab recomecava do
 * comeco e o leitor de tela perdia o lugar).
 */
test("B1: Enter na busca abre a montagem com o foco nela, nunca no body", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const search = $("#np-search");
  search.focus();
  await input(search, "smash");
  await key(search, { key: "Enter" });
  await waitFor(builder, "a montagem nao abriu");
  await waitFor(
    () => document.activeElement !== document.body && builder()?.contains(document.activeElement),
    "o foco ficou fora da montagem",
  );
  assert.notEqual(document.activeElement?.id, "np-build-back", "o foco parou no Voltar com as escolhas na tela");
  await view.unmount();
});

/*
 * B1 com o detalhe atrasado ou que falha (2a revisao, 13/11/2026), nos dois
 * modais (folha >= 1280 e montagem antiga a 1024). A lista traz o grupo so
 * como referencia: ate o detalhe chegar nao ha o que escolher.
 */
const SO_REFERENCIA = [
  product("smash", "Smash Duplo", 3890, { modifierGroups: [{ modifierGroupId: PONTO.id }] }),
  product("coca", "Coca-Cola Lata", 800),
];
const smashFull = () => product("smash", "Smash Duplo", 3890, { modifierGroups: [{ modifierGroup: PONTO }] });
const focused = () => document.activeElement;

test("B1: detalhe atrasado: o foco espera na montagem (nunca no Voltar) e vai a 1a escolha quando ele chega", async () => {
  let release = () => undefined;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const np = setupNovoPedido({
    products: SO_REFERENCIA,
    productDetail: async (id) => {
      await gate;
      return id === "smash" ? smashFull() : SO_REFERENCIA.find((item) => item.id === id);
    },
  });
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => builder()?.hasAttribute("data-wait"), "a montagem nao esperou o detalhe");
  await settle(120);
  assert.ok(focused()?.id !== "np-build-back", "esperando o detalhe, o foco pousou no Voltar");
  assert.ok(focused() === builder(), "esperando o detalhe, o foco nao ficou na propria montagem");
  release();
  await waitFor(() => choice(), "o detalhe chegou e as escolhas nao apareceram");
  await waitFor(
    () => builder()?.contains(focused()) && focused() !== builder() && focused()?.id !== "np-build-back",
    "o detalhe chegou e o foco nao foi a 1a escolha",
  );
  assert.ok(!builder().hasAttribute("data-wait"), "a montagem continuou esperando com o detalhe na tela");
  await view.unmount();
});

test("B1: detalhe que falha: o foco que esperava na montagem vai ao Tentar de novo (folha) ou ao Voltar (montagem antiga), nunca ao body", async () => {
  const np = setupNovoPedido({
    products: SO_REFERENCIA,
    productDetail: async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      throw Object.assign(new Error("rede"), { status: 0 });
    },
  });
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => builder()?.hasAttribute("data-wait"), "a montagem nao esperou o detalhe");
  await settle(60);
  assert.ok(focused() === builder(), "esperando o detalhe, o foco nao ficou na propria montagem");
  await waitFor(() => !builder()?.hasAttribute("data-wait"), "a montagem continuou esperando depois da falha");
  // A folha (>= 1280) leva ao "Tentar de novo", como a barreira do pedaco preguicoso;
  // a montagem antiga, ao Voltar (o "Tentar de novo" ao lado).
  const alvo = DESENHO_NOVO ? "npm-retry" : "np-build-back";
  await waitFor(() => focused()?.id === alvo, `com o detalhe que falhou o foco nao foi a ${alvo}`);
  assert.ok(focused() !== document.body);
  // A montagem antiga diz o erro e oferece o "Tentar de novo" ao lado.
  if (!DESENHO_NOVO) assert.match(builder().textContent, /novoPedido\.build\.error[\s\S]*novoPedido\.build\.retry/);
  await view.unmount();
});

test("B1: o Conferir aberto pelo menu da Sacola pega o foco (o menu desmonta)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click($("#np-cartmenu"));
  await click(button("novoPedido.cart.conferir"));
  await waitFor(() => $(".np-cf-who"), "o Conferir nao abriu");
  await waitFor(() => document.activeElement?.id === "np-full-back", "o foco nao foi ao Conferir");
  await view.unmount();
});
