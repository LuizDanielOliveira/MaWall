import assert from "node:assert/strict";
import test from "node:test";
import { click, loadComponent, mount, React } from "./test-support/component-harness.mjs";

/*
 * A BARREIRA LOCAL DOS AJUSTES (revisao do #526): o pedaco preguicoso que nao
 * chega (sem rede, aba velha) fica no lugar do painel, com "Tentar de novo" e
 * "Voltar"; o erro nao sobe para a rota.
 */
const { AjustesBoundary } = loadComponent("features/novo-pedido/ui/AjustesBoundary.tsx");

test("o painel que falha mostra o aviso no lugar; Tentar de novo monta de novo; Voltar sai dos Ajustes", async () => {
  const quiet = console.error;
  console.error = () => {};
  let fail = true;
  let back = 0;
  const Panel = () => {
    if (fail) throw new Error("Failed to fetch dynamically imported module");
    return React.createElement("p", { id: "aj-ok" }, "ok");
  };
  try {
    const view = await mount(AjustesBoundary, { t: (key) => key, onBack: () => (back += 1), children: React.createElement(Panel) });
    const alert = view.element.querySelector('[role="alert"]');
    assert.ok(alert, "o erro nao ficou no lugar do painel");
    assert.match(alert.textContent, /novoPedido\.adjust\.loadFailed/);
    await click(view.element.querySelector("#aj-fail-back"));
    assert.equal(back, 1);
    fail = false;
    await click(view.element.querySelector("#aj-fail-retry"));
    assert.ok(view.element.querySelector("#aj-ok"), "Tentar de novo nao montou o painel");
    await view.unmount();
  } finally {
    console.error = quiet;
  }
});
