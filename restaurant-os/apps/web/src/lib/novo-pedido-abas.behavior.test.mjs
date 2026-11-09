import assert from "node:assert/strict";
import test from "node:test";
import { act, click } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, key, setupNovoPedido, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * AS ABAS DO CELULAR E DO TABLET EM PE (revisao W0-W3, achado 66): as setas
 * andam entre elas, uma parada de Tab so, e cada aba diz qual painel controla.
 */

// O jsdom nao desenha: as setas so andam por itens visiveis
// (`getClientRects`), entao as abas contam como desenhadas.
const clientRects = window.HTMLElement.prototype.getClientRects;
window.HTMLElement.prototype.getClientRects = function getClientRects() {
  return this.hasAttribute?.("data-rv") ? [{ width: 1, height: 1 }] : clientRects.call(this);
};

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

test("66: abas com setas, uma parada de Tab e aria-controls para o painel", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const tabs = $$(".np-tabs [role='tab']");
  assert.ok(tabs.length >= 2);
  for (const tab of tabs) assert.equal(tab.getAttribute("aria-controls"), "np-tabpanel");
  assert.equal($("#np-tabpanel")?.getAttribute("role"), "tabpanel");
  assert.equal($("#np-tabpanel").getAttribute("aria-labelledby"), $(".np-tabs [aria-selected='true']").id);
  assert.deepEqual(
    tabs.map((tab) => tab.tabIndex),
    tabs.map((tab) => (tab.getAttribute("aria-selected") === "true" ? 0 : -1)),
  );
  const selected = $(".np-tabs [aria-selected='true']");
  await act(async () => selected.focus());
  await key(selected, { key: "ArrowRight" });
  assert.notEqual(document.activeElement, selected, "a seta nao andou");
  assert.equal(document.activeElement.getAttribute("role"), "tab");
  await click(document.activeElement);
  assert.equal(document.activeElement.getAttribute("aria-selected"), "true");
  await view.unmount();
});
