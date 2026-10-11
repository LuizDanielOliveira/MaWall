import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O APP DO GARCOM NASCE NO ESCOPO V2 — na tela de negacao e no app — montado
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `flat-surface-contract.test.mjs` procurava `data-ui-version="2"` no texto do
 * `WaiterApp` (as duas raizes) e do `WaiterShell`. Os tokens `--ros-*` sao
 * escopados a `[data-ui-version="2"]`: raiz sem o atributo pinta o app sem
 * tema. Aqui o `WaiterApp` real decide o acesso pela politica real
 * (`waiter-app-access`) e monta o roteador real; a raiz do `WaiterShell` e
 * conferida em `waiter-shell-offline.behavior`.
 */
const require = createRequire(import.meta.url);
const { Outlet } = require("react-router-dom");
const h = React.createElement;
let user = null;
const { WaiterApp } = loadComponent("waiter/WaiterApp.tsx", {
  "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  "../auth/use-auth": { useAuth: () => ({ user }) },
  "./WaiterShell": {
    WaiterShell: () => h("div", { "data-shell": "" }, h(Outlet)),
  },
  "./waiter-demo": { WaiterDemoProvider: ({ children }) => children },
  "./routes/WaiterTables": {
    WaiterTables: () => h("p", { "data-route": "tables" }, "mesas"),
  },
  "./routes/WaiterTableDetail": { WaiterTableDetail: () => null },
  "./routes/WaiterOrder": { WaiterOrder: () => null },
  "./routes/WaiterCheckout": { WaiterCheckout: () => null },
  "./routes/WaiterOrders": { WaiterOrders: () => null },
});

test("quem nao opera o salao le a negacao dentro do escopo V2", async () => {
  user = { permissions: ["table.view"], operationalView: null };
  const view = await mount(WaiterApp);
  try {
    const denied = view.element.querySelector(".wt-denied");
    assert.ok(denied, "a negacao aparece");
    assert.equal(denied.getAttribute("data-ui-version"), "2");
    assert.match(denied.textContent, /waiter\.denied\.title/);
  } finally {
    await view.unmount();
  }
});

test("quem opera o salao entra no app dentro do escopo V2", async () => {
  user = {
    permissions: ["table.view", "order.item.add"],
    operationalView: null,
  };
  window.history.replaceState(null, "", "/waiter/tables");
  const view = await mount(WaiterApp);
  try {
    await waitFor(
      () => view.element.querySelector('[data-route="tables"]'),
      "as mesas abrem",
    );
    const runtime = view.element.querySelector(".wt-runtime");
    assert.ok(runtime, "o app abre");
    assert.equal(runtime.getAttribute("data-ui-version"), "2");
    assert.ok(runtime.contains(view.element.querySelector("[data-shell]")));
  } finally {
    await view.unmount();
    window.history.replaceState(null, "", "/");
  }
});
