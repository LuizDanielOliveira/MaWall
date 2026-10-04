import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React, act, click, deferred, flush, loadComponent, mount, waitFor,
} from "./test-support/component-harness.mjs";
import * as access from "./section-access.js";
import { clearSessionQueryCache } from "./session-query-isolation.js";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, useQuery } = require("@tanstack/react-query");
const scopeOf = auth => [auth.user.tenantId, auth.user.branchId, auth.sessionVersion, auth.authorizationIdentity].join(":");

function assertFrameGuard(screen, hidden) {
  const frame = screen?.closest(".app-section-swap");
  assert.ok(frame, "a tela pertence a moldura real do Dashboard");
  assert.equal(frame.hasAttribute("inert"), hidden);
  assert.equal(frame.getAttribute("aria-hidden"), hidden ? "true" : null);
}

async function fixture() {
  window.history.replaceState(null, "", "/app/orders");
  const Context = React.createContext(null);
  let auth = {
    token: "cookie", sessionVersion: 1, authorizationIdentity: 1,
    authorizationRevision: 1, logout() {},
    user: {
      id: "synthetic-operator", name: "Operador", tenantId: "tenant-A", branchId: "branch-A",
      roles: ["owner"], permissions: ["order.view", "kitchen.queue.view"],
    },
  };
  const requests = [];
  const lifecycle = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  function Screen({ section }) {
    const identity = React.useContext(Context);
    const scope = scopeOf(identity);
    const [local, setLocal] = React.useState(() => `local:${scope}`);
    const query = useQuery({
      // Chave compartilhada como as leituras do painel; a fronteira de sessao
      // precisa cancelar/limpar antes de abrir a identidade nova.
      queryKey: ["navigation-composition-fixture", section],
      queryFn: ({ signal }) => {
        const request = { ...deferred(), section, scope, signal };
        requests.push(request);
        return request.promise; // HTTP pode responder mesmo depois do abort.
      },
    });
    React.useEffect(() => {
      lifecycle.push(`on:${section}:${scope}`);
      return () => lifecycle.push(`off:${section}:${scope}`);
    }, [section, scope]);
    return React.createElement("section", {
      "data-composed-screen": section, "data-scope": scope,
    },
    React.createElement("button", { "data-local": true, onClick: () => setLocal(`editado:${scope}`) }, local),
    React.createElement("output", { "data-server": true }, query.data ?? "aguardando servidor"));
  }
  const Orders = () => React.createElement(Screen, { section: "orders" });
  const Kitchen = () => React.createElement(Screen, { section: "kitchen" });
  const modules = { orders: { OrdersCenter: Orders }, kitchen: { KdsSection: Kitchen } };
  const profile = { sections: ["orders", "kitchen"], defaultSection: "orders", label: "synthetic", focused: false };
  const flags = { flags: {}, releaseCapabilities: {}, status: "ready", isEnabled: () => false };
  function Shell({ availableSections, onSectionChange, children }) {
    return React.createElement("main", { className: "ros-operations-shell" },
      React.createElement("nav", null, ...availableSections.map(section => React.createElement("button", {
        key: section, "data-go": section, onClick: () => onSectionChange(section),
      }, section))), children);
  }
  const { OperationalDashboard } = loadComponent("pages/OperationalDashboard.tsx", {
    "react-i18next": { useTranslation: () => ({ t: key => key }) },
    "../auth/use-auth": { useAuth: () => React.useContext(Context) },
    "../i18n": { withLocalePart: (_parts, loader) => loader },
    "../components/layout/AppShell": { AppShell: Shell },
    "./operational-shared": { getOperationalProfile: () => profile },
    "../app/use-effective-feature-flags": { useEffectiveFeatureFlags: () => flags },
    "../app/use-branch-settings-context": { useBranchSettingsContext: () => ({ settings: {} }) },
    "../realtime/use-realtime": {
      useRealtime: () => ({ lastEventAt: null }),
      useRealtimeConnection: () => ({ connected: false, status: "idle", reconnect() {} }),
    },
    "../lib/should-warm-modules": { shouldWarmModules: () => false },
    "../lib/section-access": {
      ...access,
      loadSectionModule: async section => {
        assert.ok(modules[section], `unexpected lazy section ${section}`);
        return modules[section];
      },
    },
    "../lib/api": { api: { storefront: { config: async () => ({}) }, kitchenTickets: async () => [] } },
    "../features/commerce/StorefrontAlert": { StorefrontAlert: () => null },
    "../components/errors/SectionAccessDenied": {
      SectionAccessDenied: ({ section }) => React.createElement("p", { "data-denied": section }, "acesso negado"),
    },
    "./LoadingPanel": { LoadingPanel: () => React.createElement("p", { "data-loading": true }, "carregando") },
  });
  let replaceIdentity;
  function Host() {
    const [identity, setIdentity] = React.useState(auth);
    replaceIdentity = next => { auth = next; setIdentity(next); };
    return React.createElement(QueryClientProvider, { client },
      React.createElement(Context.Provider, { value: identity }, React.createElement(OperationalDashboard)));
  }
  const view = await mount(Host);
  const screen = section => view.element.querySelector(`[data-composed-screen="${section}"]`);
  await waitFor(() => screen("orders"), "Dashboard must mount the real Activity composition");
  return {
    ...view, screen, requests, lifecycle, client,
    get scope() { return scopeOf(auth); },
    async go(section) {
      await click(view.element.querySelector(`[data-go="${section}"]`));
      await waitFor(() => screen(section) && !screen(section).closest('[data-section-kept="hidden"]'));
    },
    async replace(change, { isolate = true } = {}) {
      await act(async () => {
        const cancellation = isolate ? clearSessionQueryCache(client) : Promise.resolve();
        replaceIdentity({ ...auth, ...change, user: { ...auth.user, ...change.user } });
        await cancellation;
      });
      await flush();
    },
    async dispose() { await view.unmount(); client.clear(); },
  };
}

for (const [name, change] of [
  ["tenant", { user: { tenantId: "tenant-B" } }],
  ["branch", { user: { branchId: "branch-B" } }],
  ["session", { sessionVersion: 2 }],
  ["authorization", { authorizationIdentity: 2 }],
]) {
  test(`Dashboard + Activity: ${name} novo descarta estado ativo/oculto e resposta velha`, async () => {
    const app = await fixture();
    try {
      const oldScope = app.scope;
      const oldOrders = app.screen("orders");
      await click(oldOrders.querySelector("[data-local]"));
      await app.go("kitchen");
      const oldKitchen = app.screen("kitchen");
      await click(oldKitchen.querySelector("[data-local]"));
      assert.ok(oldOrders.closest('[data-section-kept="hidden"]'));
      assertFrameGuard(oldOrders, true);
      assertFrameGuard(oldKitchen, false);
      assert.ok(app.lifecycle.includes(`off:orders:${oldScope}`), "Activity oculta desmonta efeitos");
      const previousRequests = [...app.requests];
      await app.replace(change);
      const currentKitchen = app.screen("kitchen");
      assert.ok(currentKitchen);
      assertFrameGuard(currentKitchen, false);
      assert.notEqual(currentKitchen, oldKitchen, "a Activity ativa tambem pertence a identidade");
      assert.equal(app.screen("orders"), null, "nenhuma tela escondida anterior sobrevive");
      assert.equal(oldOrders.isConnected, false, "a moldura oculta anterior foi desmontada, nao so filtrada");
      assert.equal(oldKitchen.isConnected, false, "a moldura ativa anterior foi desmontada");
      assert.equal(app.element.querySelectorAll(".app-section-swap").length, 1, "identidade nova comeca apenas com a tela ativa");
      assert.ok(app.lifecycle.includes(`off:kitchen:${oldScope}`), "troca de identidade limpa o efeito da tela ativa antiga");
      assert.equal(currentKitchen.querySelector("[data-local]").textContent, `local:${app.scope}`);
      assert.ok(previousRequests.every(request => request.signal.aborted), "leituras anteriores foram canceladas");
      await act(async () => { for (const request of previousRequests) request.resolve(`VELHO:${oldScope}`); });
      await flush();
      assert.doesNotMatch(app.element.textContent, /VELHO|editado:/);
      const currentRequests = app.requests.filter(request => request.scope === app.scope);
      assert.ok(currentRequests.length, "a identidade nova consulta seus dados");
      await act(async () => { for (const request of currentRequests) request.resolve(`NOVO:${app.scope}`); });
      await waitFor(() => currentKitchen.querySelector("[data-server]").textContent === `NOVO:${app.scope}`);
      await app.go("orders");
      assertFrameGuard(app.screen("orders"), false);
      assertFrameGuard(currentKitchen, true);
      assert.notEqual(app.screen("orders"), oldOrders);
      assert.equal(app.screen("orders").querySelector("[data-local]").textContent, `local:${app.scope}`);
    } finally { await app.dispose(); }
  });
}

test("refresh confirmado sem mudanca de identidade preserva estados e consultas guardados", async () => {
  const app = await fixture();
  try {
    const orders = app.screen("orders");
    await click(orders.querySelector("[data-local]"));
    await app.go("kitchen");
    const kitchen = app.screen("kitchen");
    const requests = app.requests.length;
    await app.replace({ authorizationRevision: 2 }, { isolate: false });
    assert.equal(app.screen("kitchen"), kitchen);
    assert.equal(app.screen("orders"), orders);
    assertFrameGuard(kitchen, false);
    assertFrameGuard(orders, true);
    assert.equal(app.requests.length, requests);
    await app.go("orders");
    assert.equal(app.screen("orders"), orders);
    assertFrameGuard(orders, false);
    assertFrameGuard(kitchen, true);
    assert.equal(orders.querySelector("[data-local]").textContent, `editado:${app.scope}`);
  } finally { await app.dispose(); }
});

test("revogacao de autoridade desmonta a tela guardada sem remontar consulta proibida", async () => {
  const app = await fixture();
  try {
    await app.go("kitchen");
    const pending = [...app.requests];
    await app.replace({ authorizationIdentity: 2, user: { permissions: ["kitchen.queue.view"] } });
    assert.equal(app.screen("orders"), null);
    assert.equal(app.element.querySelector('[data-go="orders"]'), null);
    assertFrameGuard(app.screen("kitchen"), false);
    await act(async () => { for (const request of pending) request.resolve("VELHO:revogado"); });
    await flush();
    assert.doesNotMatch(app.element.textContent, /VELHO/);
    assert.equal(app.requests.filter(request => request.scope === app.scope && request.section === "orders").length, 0);
  } finally { await app.dispose(); }
});
