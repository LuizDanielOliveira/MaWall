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

test("a barreira da montagem: ao aparecer o foco vai ao 'Tentar de novo'; ao voltar, o foco inicial da montagem roda; textos e ids proprios", async () => {
  const quiet = console.error;
  console.error = () => {};
  let fail = true;
  let retried = 0;
  const Panel = () => {
    if (fail) throw new Error("Failed to fetch dynamically imported module");
    return React.createElement("p", { id: "npb-ok" }, "ok");
  };
  try {
    const view = await mount(AjustesBoundary, {
      t: (key) => key,
      onBack: () => {},
      onRetry: () => (retried += 1),
      idPrefix: "npb-fail",
      texts: { failed: "novoPedido.quadro.loadError", back: "novoPedido.conferir.back", retry: "novoPedido.quadro.retry" },
      children: React.createElement(Panel),
    });
    assert.match(view.element.querySelector('[role="alert"]').textContent, /novoPedido\.quadro\.loadError/);
    assert.match(view.element.querySelector("#npb-fail-back").textContent, /novoPedido\.conferir\.back/, "o Voltar diz 'ao cardapio' (mente vindo do Conferir)");
    await new Promise((done) => setTimeout(done, 40));
    assert.ok(document.activeElement === view.element.querySelector("#npb-fail-retry"), "o foco nao foi ao 'Tentar de novo'");
    fail = false;
    await click(view.element.querySelector("#npb-fail-retry"));
    assert.ok(view.element.querySelector("#npb-ok"), "Tentar de novo nao montou a montagem");
    assert.equal(retried, 1, "ao voltar, o foco inicial da montagem nao rodou");
    await view.unmount();
  } finally {
    console.error = quiet;
  }
});
