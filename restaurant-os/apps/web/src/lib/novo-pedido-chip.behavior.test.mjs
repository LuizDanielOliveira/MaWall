import assert from "node:assert/strict";
import test from "node:test";
import { act, click, waitFor } from "./test-support/component-harness.mjs";
import { $, clearHeld, key, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O CHIP DA QUANTIDADE PELO TECLADO (revisao W0-W3, achado 57).
 *
 * Enter no "1x" abre o -/+ e leva o foco ao "+": Enter de novo soma um (o Tab
 * caia na lixeira e o Enter seguinte TIRAVA o item). Esc fecha e devolve o
 * foco ao chip.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

test("57: Enter no chip leva o foco ao '+'; Enter soma um; Esc devolve o foco ao chip", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  const chip = await waitFor(() => $(".np-lines .np-qbtn"), "a linha nao entrou") ?? $(".np-lines .np-qbtn");
  void chip;
  const qbtn = $(".np-lines .np-qbtn");
  await act(async () => qbtn.focus());
  // Enter num botao e um clique de teclado (detail 0).
  await click(qbtn);
  await waitFor(() => document.activeElement?.classList.contains("np-qp"), "o foco nao foi ao '+'");
  await click(document.activeElement);
  await waitFor(() => /novoPedido\.cart\.qty Batata Trufada 2/.test($(".np-lines .np-qbtn")?.getAttribute("aria-label") ?? ""), "o Enter no '+' nao somou um");
  assert.equal($(".np-removed"), null, "o item foi tirado");
  await key(document.activeElement, { key: "Escape" });
  await waitFor(() => document.activeElement?.classList.contains("np-qbtn"), "o Esc nao devolveu o foco ao chip");
  assert.equal(np.calls.direct.length, 0);
  await view.unmount();
});
