import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { sectionPortalSource as source, loadSectionPortalCore as loadCore } from "./test-support/section-portal-fixture.mjs";
import {
  React, act, click, deferred, flush, loadComponent, mount, waitFor,
} from "./test-support/component-harness.mjs";

// Product regression suite. No browser/financial API,
// fake Activity, copied keep-alive algorithm or manual portal removal is used.
const require = createRequire(new URL("../../package.json", import.meta.url));
const { createPortal } = require("react-dom");
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
function assertActive(screen) {
  assert.ok(screen?.isConnected, "the intended screen is mounted");
  const frame = screen.closest(".app-section-swap");
  assert.ok(frame, "the actual SectionSwap owns this screen");
  assert.equal(frame.getAttribute("data-section-kept"), null);
  assert.equal(frame.hasAttribute("inert"), false);
  assert.equal(frame.getAttribute("aria-hidden"), null);
}
function assertHidden(screen) {
  assert.ok(screen?.isConnected, "the same screen is retained");
  const frame = screen.closest(".app-section-swap");
  assert.ok(frame);
  assert.equal(frame.getAttribute("data-section-kept"), "hidden");
  assert.equal(frame.hasAttribute("inert"), true);
  assert.equal(frame.getAttribute("aria-hidden"), "true");
}
function portalFacts(node) {
  if (!node || !node.isConnected) return { connected: false };
  const ancestors = [];
  for (let cursor = node; cursor; cursor = cursor.parentElement) {
    ancestors.push({
      tag: cursor.tagName, id: cursor.id,
      display: cursor.style.display, priority: cursor.style.getPropertyPriority("display"),
      computedDisplay: window.getComputedStyle(cursor).display,
      hidden: cursor.hidden, inert: cursor.hasAttribute("inert"), ariaHidden: cursor.getAttribute("aria-hidden"),
    });
  }
  return { connected: true, directBodyChild: node.parentElement === document.body, ancestors };
}
function assertPortalExcluded(node, message) {
  const facts = portalFacts(node);
  // aria-hidden or inert alone do NOT establish visual exclusion. CV on the
  // section cannot cover a body sibling. This is a DOM display contract only;
  // jsdom cannot certify native paint, keyboard navigation or accessibility.
  const hiddenByDisplay = facts.ancestors?.some(row => row.computedDisplay === "none");
  assert.ok(!facts.connected || hiddenByDisplay, `${message}: ${JSON.stringify(facts)}`);
}

let nextFixture = 0;
async function dashboardFixture(t, { supported, delayedKitchen = false, rawRootSibling = false } = {}) {
  const id = `portal-retention-${++nextFixture}`;
  assert.equal(document.querySelectorAll("[data-retention-portal]").length, 0, "previous case cleaned its portal via React");
  const { owner, swap, keep, portals: portalApi } = loadCore(supported);
  const access = loadComponent("lib/section-access.js");
  const client = new QueryClient({ defaultOptions: { queries: {
    retry: false, staleTime: Infinity, gcTime: Infinity,
  } } });
  const Context = React.createContext(null);
  let auth = { token: "synthetic-cookie", sessionVersion: 1, authorizationIdentity: 1,
    authorizationRevision: 1, logout() {}, user: {
      id: "synthetic-operator", name: "Operador", tenantId: "tenant-A", branchId: "branch-A",
      roles: ["owner"], permissions: ["order.view", "kitchen.queue.view"],
    } };
  const lifecycle = [], unexpected = [], observations = [];
  const modalGate = deferred(), kitchenGate = deferred();
  let modalLoaded = false, modalLoads = 0, kitchenReady = !delayedKitchen, serial = 0;
  function Portal({ instance }) {
    const target = portalApi.useSectionPortalTarget();
    React.useEffect(() => {
      lifecycle.push(`portal-on:${instance}`);
      return () => lifecycle.push(`portal-off:${instance}`);
    }, [instance]);
    return createPortal(React.createElement("div", {
      "data-retention-portal": id, "data-instance": instance,
      "data-ui-version": "2", "data-ui-scope": "portal", style: { display: "grid" },
    }, React.createElement("button", { type: "button" }, "synthetic dialog action")), rawRootSibling ? document.body : target);
  }
  const LazyPortal = React.lazy(() => {
    modalLoads += 1;
    return modalGate.promise.then(() => { modalLoaded = true; return { default: Portal }; });
  });
  function Orders() {
    const [instance] = React.useState(() => `${id}:${++serial}`);
    const [open, setOpen] = React.useState(false);
    React.useEffect(() => {
      lifecycle.push(`screen-on:${instance}`);
      return () => lifecycle.push(`screen-off:${instance}`);
    }, [instance]);
    // A real nested host boundary, as in OrdersCenter/NewOrderIntakeModal.
    // The local Suspense allows the screen to stay usable while a leaf loads.
    const layer = open ? React.createElement(React.Suspense, { fallback: React.createElement("span", { "data-modal-pending": true }, "waiting") },
      React.createElement(LazyPortal, { instance })) : null;
    const screen = React.createElement("section", { "data-retention-screen": "orders", "data-instance": instance },
      React.createElement("button", { "data-open-portal": true, onClick: () => setOpen(true) }, "open lazy portal"),
      React.createElement("output", { "data-portal-intent": true }, String(open)),
      rawRootSibling ? null : layer);
    return rawRootSibling ? React.createElement(React.Fragment, null, screen, layer) : screen;
  }
  function Kitchen() {
    if (!kitchenReady) throw kitchenGate.promise;
    return React.createElement("section", { "data-retention-screen": "kitchen" }, "kitchen");
  }
  const modules = { orders: { OrdersCenter: Orders }, kitchen: { KdsSection: Kitchen } };
  function Shell({ availableSections, onSectionChange, children }) {
    return React.createElement("main", { className: "ros-operations-shell" },
      React.createElement("nav", null, ...availableSections.map(section => React.createElement("button", {
        key: section, "data-retention-go": section, onClick: () => onSectionChange(section),
      }, section))), children);
  }
  const api = new Proxy({ storefront: { config: async () => ({}) }, kitchenTickets: async () => [] }, {
    get(target, key) {
      if (key in target) return target[key];
      unexpected.push(String(key));
      throw new Error(`Unexpected API in portal-only fixture: ${String(key)}`);
    },
  });
  const profile = { sections: ["orders", "kitchen"], defaultSection: "orders", label: "synthetic", focused: false };
  const flags = { flags: {}, releaseCapabilities: {}, status: "ready", isEnabled: () => false };
  const stubs = {
    "react-i18next": { useTranslation: () => ({ t: key => key }) },
    "../auth/use-auth": { useAuth: () => React.useContext(Context) },
    "../i18n": { withLocalePart: (_parts, loader) => loader },
    "../components/layout/AppShell": { AppShell: Shell },
    "../components/layout/SectionSwap": swap,
    "../lib/section-resource-owner": owner,
    "../lib/section-resource-scope": owner,
    "../lib/section-keep-alive": keep,
    "../lib/section-portals": portalApi,
    "../lib/section-portal-scope": portalApi,
    "./operational-shared": { getOperationalProfile: () => profile },
    "../app/use-effective-feature-flags": { useEffectiveFeatureFlags: () => flags },
    "../app/use-branch-settings-context": { useBranchSettingsContext: () => ({ settings: {} }) },
    "../realtime/use-realtime": { useRealtime: () => ({ lastEventAt: null }),
      useRealtimeConnection: () => ({ connected: false, status: "idle", reconnect() {} }) },
    "../lib/should-warm-modules": { shouldWarmModules: () => false },
    "../lib/first-gesture-warm": { warmOnFirstGesture: () => () => {} },
    "../lib/section-access": { ...access, loadSectionModule: async section => {
      assert.ok(modules[section], `unexpected section ${section}`); return modules[section];
    } },
    "../lib/api": { api },
    "../features/commerce/StorefrontAlert": { StorefrontAlert: () => null },
    "./LoadingPanel": { LoadingPanel: () => React.createElement("p", { "data-dashboard-pending": true }, "loading") },
  };
  // Unrelated canonical helpers remain real. Their source is loaded from the
  // repository so this snapshot can run while desktop is the current checkout.
  for (const [id, path] of Object.entries({
    "../lib/settings-draft-session": "lib/settings-draft-session.js",
    "../lib/settings-cross-rules": "lib/settings-cross-rules.js",
    "../lib/retryable-lazy": "lib/retryable-lazy.ts",
    "../lib/dashboard-route": "lib/dashboard-route.js",
    "../components/help/help-feature": "components/help/help-feature.ts",
    "../lib/effective-feature-flags": "lib/effective-feature-flags.js",
    "../lib/remote-data-state": "lib/remote-data-state.ts",
    "../lib/overview-source-state": "lib/overview-source-state.js",
    "../lib/viewport-gate": "lib/viewport-gate.js",
    "../components/errors/SectionAccessDenied": "components/errors/SectionAccessDenied.tsx",
    "../components/remote-data/RemoteDataBoundary": "components/remote-data/RemoteDataBoundary.tsx",
  })) stubs[id] = loadComponent(path);
  const { OperationalDashboard } = loadComponent(source("pages/OperationalDashboard.tsx"), stubs);
  let setIdentity;
  function Host() {
    const [identity, set] = React.useState(auth);
    setIdentity = set;
    return React.createElement(QueryClientProvider, { client },
      React.createElement(Context.Provider, { value: identity }, React.createElement(OperationalDashboard)));
  }
  window.history.replaceState(null, "", "/app/orders");
  let view;
  t.after(async () => {
    try { if (view) await view.unmount(); }
    finally { client.clear(); }
    assert.deepEqual(unexpected, [], "no unrelated or financial API was called");
    assert.equal(document.querySelectorAll(`[data-retention-portal="${id}"]`).length, 0,
      "React destruction must remove body portals; cleanup never removes them manually");
    t.diagnostic(JSON.stringify({ sourceMode: "current product", supported, observations }));
  });
  view = await mount(Host);
  const screen = name => view.element.querySelector(`[data-retention-screen="${name}"]`);
  const portals = () => [...document.querySelectorAll(`[data-retention-portal="${id}"]`)];
  const portal = () => {
    const current = portals();
    assert.ok(current.length <= 1, `a single open intent cannot create duplicate body portals: ${current.length}`);
    return current[0] ?? null;
  };
  await waitFor(() => screen("orders"));
  assertActive(screen("orders"));
  return {
    view, screen, portal, portals, lifecycle, keep,
    observe(label) {
      const facts = portals().map(portalFacts);
      observations.push({ label, count: facts.length, facts });
      return facts;
    },
    async open() {
      await click(screen("orders").querySelector("[data-open-portal]"));
      await waitFor(() => modalLoads === 1, "the real lazy loader must actually be pending");
      assert.equal(screen("orders").querySelector("[data-portal-intent]").textContent, "true");
      assert.equal(portal(), null, "opening intent alone must not fabricate the portal");
    },
    async resolvePortal({ visible = false } = {}) {
      await act(async () => modalGate.resolve());
      await waitFor(() => modalLoaded, "the lazy module promise really fulfilled");
      await flush();
      if (visible) await waitFor(() => portal()?.isConnected, "visible resolved leaf must produce its real portal");
    },
    async go(name, { pending = false } = {}) {
      await click(view.element.querySelector(`[data-retention-go="${name}"]`));
      if (!pending) await waitFor(() => screen(name) && !screen(name).closest('[data-section-kept="hidden"]'));
    },
    async resolveKitchen() {
      await act(async () => { kitchenReady = true; kitchenGate.resolve(); });
      await waitFor(() => screen("kitchen") && !screen("kitchen").closest('[data-section-kept="hidden"]'));
    },
    async identity(change) {
      auth = { ...auth, ...change, user: { ...auth.user, ...change.user } };
      await act(async () => setIdentity(auth));
      await flush();
    },
  };
}

for (const supported of [true, false]) {
  const mode = supported ? "CV" : "display fallback";
  test(`${mode}: a raw root sibling portal arriving during pending exit keeps React's own exclusion`, async t => {
    const f = await dashboardFixture(t, { supported, delayedKitchen: true, rawRootSibling: true });
    const orders = f.screen("orders");
    await f.open(); await f.go("kitchen", { pending: true });
    assertActive(orders);
    assert.ok(orders.closest(".app-section-swap").classList.contains("is-pending"));
    await f.resolvePortal({ visible: true });
    assert.equal(f.portal().parentElement, document.body, "the financial-style emitter was not migrated");
    const old = f.portal();
    await f.resolveKitchen();
    assertActive(f.screen("kitchen"));
    assertPortalExcluded(old, "root sibling arrival must be hidden in the destination commit");
    for (const node of f.portals()) assertPortalExcluded(node, "every replacement root sibling is hidden");
    assertHidden(orders);
    await f.go("orders");
    assert.equal(f.screen("orders"), orders);
    assert.equal(f.portal(), old);
    assert.equal(window.getComputedStyle(old).display, "grid");
  });

  test(`${mode}: a raw root sibling resolving while hidden stays hidden until the same intent returns`, async t => {
    const f = await dashboardFixture(t, { supported, rawRootSibling: true });
    const orders = f.screen("orders");
    await f.open(); await f.go("kitchen");
    assertHidden(orders);
    await f.resolvePortal();
    for (const node of f.portals()) {
      assert.equal(node.parentElement, document.body);
      assertPortalExcluded(node, "late root sibling has Activity's visual guard");
    }
    await f.go("orders");
    assert.equal(f.screen("orders"), orders);
    assertActive(orders);
    await waitFor(() => f.portal()?.isConnected);
    assert.equal(f.portal().parentElement, document.body);
    assert.equal(f.portal().dataset.instance, orders.dataset.instance);
    assert.equal(window.getComputedStyle(f.portal()).display, "grid");
  });

  test(`${mode}: an existing body portal makes the actual Dashboard discard the outgoing section`, async t => {
    const f = await dashboardFixture(t, { supported });
    const orders = f.screen("orders");
    await f.open(); await f.resolvePortal({ visible: true });
    const portal = f.portal();
    {
      assert.equal(portal.closest("[data-section-portal-host]"), document.querySelector('[data-section-portal-host="orders"]'));
      assert.equal(portal.parentElement?.parentElement, document.body);
    }
    assert.equal(f.keep.hasOpenSectionLayer(), true, "the real detector sees a real app-scoped portal");
    await f.go("kitchen");
    assertActive(f.screen("kitchen"));
    assert.equal(orders.isConnected, false, "existing portal is handled by destruction, not hidden retention");
    assert.equal(portal.isConnected, false);
    assert.equal(f.portals().length, 0, "destruction cannot replace the old portal with another body node");
    f.observe("after-known-layer-exit");
    await f.go("orders");
    assert.notEqual(f.screen("orders"), orders);
    assert.equal(f.screen("orders").querySelector("[data-portal-intent]").textContent, "false");
    assert.equal(f.portal(), null);
  });

  test(`${mode}: a portal opening after the navigation gesture but before exit commit must not escape`, async t => {
    const f = await dashboardFixture(t, { supported, delayedKitchen: true });
    const orders = f.screen("orders");
    await f.open();
    assert.equal(f.keep.hasOpenSectionLayer(), false);
    await f.go("kitchen", { pending: true });
    assertActive(orders);
    assert.ok(orders.closest(".app-section-swap").classList.contains("is-pending"), "the exit is truly waiting on Suspense");
    await f.resolvePortal({ visible: true });
    assertActive(orders);
    assert.equal(f.keep.hasOpenSectionLayer(), true, "the layer appeared after the original detector read");
    const portal = f.portal();
    f.observe("opened-during-pending-exit");
    await f.resolveKitchen();
    assertActive(f.screen("kitchen"));
    // The owner must preserve the already accepted pending intent as well as
    // exclude its layer; discarding the source would lose that intent.
    assertHidden(orders);
    f.observe("after-pending-exit-commit");
    assertPortalExcluded(portal, "old section's late body portal must be excluded after the destination commit");
    for (const current of f.portals()) {
      assertPortalExcluded(current, "a replaced body portal must also be excluded after the destination commit");
    }
    await f.go("orders");
    assert.equal(f.screen("orders"), orders);
    assert.equal(f.portal(), portal);
    assert.equal(window.getComputedStyle(portal).display, "grid");
  });

  test(`${mode}: resolving a lazy portal while hidden keeps it excluded and reveals it with its retained state`, async t => {
    const f = await dashboardFixture(t, { supported });
    const orders = f.screen("orders"), instance = orders.dataset.instance;
    await f.open(); await f.go("kitchen");
    assert.equal(f.screen("orders"), orders);
    assertHidden(orders);
    assert.ok(f.lifecycle.includes(`screen-off:${instance}`));
    await f.resolvePortal();
    f.observe("module-resolved-while-hidden");
    assertPortalExcluded(f.portal(), "a late hidden leaf cannot expose a body portal");
    await f.go("orders");
    assert.equal(f.screen("orders"), orders);
    assertActive(orders);
    await waitFor(() => f.portal()?.isConnected, "the resolved intent must become a portal on the real reveal");
    assert.equal(f.portal().dataset.instance, instance);
    assert.equal(window.getComputedStyle(f.portal()).display, "grid");
    assert.equal(f.lifecycle.filter(event => event === `screen-on:${instance}`).length, 2);
    f.observe("same-portal-intent-after-reveal");
  });

  test(`${mode}: an unresolved portal may finish after reveal, then the next exit follows the normal layer guard`, async t => {
    const f = await dashboardFixture(t, { supported });
    const orders = f.screen("orders");
    await f.open(); await f.go("kitchen");
    assertHidden(orders);
    await f.go("orders");
    assert.equal(f.screen("orders"), orders);
    assertActive(orders);
    assert.equal(f.portal(), null);
    await f.resolvePortal({ visible: true });
    assert.equal(window.getComputedStyle(f.portal()).display, "grid");
    await f.go("kitchen");
    assert.equal(orders.isConnected, false);
    assert.equal(f.portal(), null);
    f.observe("resolved-after-reveal-then-exited");
  });

  test(`${mode}: identity replacement destroys a hidden pending portal and its late promise cannot resurrect it`, async t => {
    const f = await dashboardFixture(t, { supported });
    const orders = f.screen("orders");
    await f.open(); await f.go("kitchen");
    const kitchen = f.screen("kitchen");
    assertHidden(orders);
    await f.identity({ sessionVersion: 2, user: { tenantId: "tenant-B", branchId: "branch-B" } });
    assert.equal(orders.isConnected, false);
    assert.equal(kitchen.isConnected, false, "the same key also destroys the active section");
    assertActive(f.screen("kitchen"));
    await f.resolvePortal();
    assert.equal(f.portal(), null, "an old identity cannot create a portal after destruction");
    await f.go("orders");
    assert.notEqual(f.screen("orders"), orders);
    assert.equal(f.screen("orders").querySelector("[data-portal-intent]").textContent, "false");
    assert.equal(f.portal(), null);
    f.observe("new-identity-after-old-promise");
  });

  test(`${mode}: direct permission removal drops the hidden section even without a synthetic identity increment`, async t => {
    const f = await dashboardFixture(t, { supported });
    const orders = f.screen("orders");
    await f.open(); await f.go("kitchen");
    assertHidden(orders);
    await f.identity({ authorizationRevision: 2, user: { permissions: ["kitchen.queue.view"] } });
    assert.equal(orders.isConnected, false, "renderedKeptSections must recheck current access independently");
    assertActive(f.screen("kitchen"));
    assert.equal(f.view.element.querySelector('[data-retention-go="orders"]'), null);
    await f.resolvePortal();
    assert.equal(f.portal(), null);
    f.observe("revoked-section-after-old-promise");
  });

  test(`${mode}: Activity hides a body portal that is a direct sibling of the section host`, async t => {
    const { swap, owner } = loadCore(supported);
    const handle = { current: null }, id = `portal-retention-root-${++nextFixture}`;
    function Screen() {
      return React.createElement(React.Fragment, null,
        React.createElement("section", { "data-root-portal-screen": true, style: { display: "grid" } }, "screen"),
        createPortal(React.createElement("div", { "data-retention-portal": id, style: { display: "grid" } }, "portal"), document.body));
    }
    function Host({ active }) {
      return React.createElement(owner.SectionResourceOwner, { sections: ["a", "b"], activeSection: active },
        React.createElement(swap.SectionSwap, { activeKey: active, handleRef: handle, sections: [
          { key: "a", node: active === "a" ? React.createElement(Screen) : null },
          { key: "b", node: active === "b" ? React.createElement("p", null, "other") : null },
        ] }));
    }
    const view = await mount(Host, { active: "a" });
    try {
      const screen = view.element.querySelector("[data-root-portal-screen]");
      const portal = document.querySelector(`[data-retention-portal="${id}"]`);
      assert.ok(portal && portal.parentElement === document.body);
      await view.render({ active: "b" });
      assertHidden(screen);
      assert.equal(portal.style.display, "none");
      assert.equal(portal.style.getPropertyPriority("display"), "important",
        "SectionSwap's direct frame cleanup must not remove a body portal's React guard");
      assertPortalExcluded(portal, "root-level portal keeps React's own display guard");
      await view.render({ active: "a" });
      assertActive(screen);
      assert.equal(document.querySelector(`[data-retention-portal="${id}"]`), portal);
      assert.equal(portal.style.display, "grid");
    } finally { await view.unmount(); }
    assert.equal(document.querySelector(`[data-retention-portal="${id}"]`), null);
  });
}
