import assert from "node:assert/strict";
import test from "node:test";
import { click, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, key, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * TABLET EM PE: A MONTAGEM SOBREVIVE A IDA A SACOLA (revisao W0-W3, L2-4).
 *
 * No retrato a barra de baixo fica a vista durante a montagem. "Proximo:
 * sacola" no meio dela guardava nada: as escolhas sumiam sem aviso nem
 * Desfazer. Como no prototipo, a montagem fica atras da aba Sacola (com a
 * pilula "+N montando") e volta inteira ao Cardapio.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
  globalThis.innerWidth = 768;
  window.innerWidth = 768;
});

test.afterEach(async () => {
  await unmountAll();
  globalThis.innerWidth = 1366;
  window.innerWidth = 1366;
});

async function buildHalfway() {
  const np = setupNovoPedido();
  const view = await np.open();
  assert.equal($(".np-modal").getAttribute("data-mode"), "portrait");
  await click(tile("Smash Duplo"));
  await waitFor(() => button("Mal passado"), "a montagem nao abriu");
  await click(button("Mal passado"));
  await click($$(".np-build-foot .np-step button")[1]);
  assert.equal($(".np-build-foot .np-step .np-n").textContent, "2");
  return { np, view };
}

test("L2-4: 'Proximo: sacola' no meio da montagem guarda as escolhas; voltar traz a montagem inteira", async () => {
  const { np, view } = await buildHalfway();
  await click($("#np-next"));
  await waitFor(() => $(".np-cart-tab"), "a sacola nao abriu");
  assert.equal($(".np-build"), null, "a montagem ficou por cima da sacola");
  assert.match($(".np-ghost-pill")?.textContent ?? "", /novoPedido\.cart\.building 2/, "a sacola nao diz que ha uma montagem em curso");
  assert.equal(np.calls.direct.length, 0);
  await click($("#np-next"));
  await waitFor(() => $(".np-build"), "a montagem nao voltou");
  assert.equal(button("Mal passado").getAttribute("aria-checked"), "true", "a escolha sumiu");
  assert.equal($(".np-build-foot .np-step .np-n").textContent, "2", "a quantidade sumiu");
  await click($("#np-build-add"));
  await waitFor(() => $$(".np-lines .np-line").length === 0 || true);
  assert.equal($(".np-build"), null, "Adicionar nao fechou a montagem");
  await view.unmount();
});

test("L2-4: pelas abas tambem; e o Esc na Sacola volta a montagem em vez de cancela-la", async () => {
  const { view } = await buildHalfway();
  const tabOf = (id) => $$(".np-tabs [role='tab']").find((element) => element.textContent.includes(id));
  assert.ok(tabOf("novoPedido.steps.cart"), "no retrato as abas somem durante a montagem");
  await click(tabOf("novoPedido.steps.cart"));
  await waitFor(() => $(".np-cart-tab"), "a aba Sacola nao abriu");
  await key(document.activeElement ?? $(".np-modal"), { key: "Escape" });
  await waitFor(() => $(".np-build"), "o Esc na Sacola cancelou a montagem");
  assert.equal(button("Mal passado").getAttribute("aria-checked"), "true");
  await view.unmount();
});
