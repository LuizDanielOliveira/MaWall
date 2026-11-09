import assert from "node:assert/strict";
import test from "node:test";
import { click, waitFor } from "./test-support/component-harness.mjs";
import { $, clearHeld, key, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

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
