import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, deferred, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { ordersReactivationFixture } from "./test-support/orders-reactivation-fixture.mjs";
import { createRequire } from "node:module";
import * as access from "./section-access.js";

const beforeMidnight = Date.parse("2026-10-05T02:59:00Z");
const afterMidnight = Date.parse("2026-10-05T03:01:00Z");
const fromFor = {
  today: "2026-10-05T03:00:00.000Z",
  "24h": "2026-10-04T03:01:00.000Z",
  "7d": "2026-09-28T03:01:00.000Z",
};
const priorFromFor = {
  today: "2026-10-04T03:00:00.000Z",
  "24h": "2026-10-04T02:59:00.000Z",
  "7d": "2026-09-28T02:59:00.000Z",
};
const relevant = row => row.enabled && row.key[0] === "orders" &&
  ["center", "summary", "ready"].includes(row.key[1]);

for (const period of ["today", "24h", "7d"]) {
  test(`retained ${period} refreshes the range before queries and never presents the previous visit payload`, async t => {
    const f = await ordersReactivationFixture(t, { at: beforeMidnight, payloads: true, visitToken: {} });
    if (period !== "today") await f.period(period);
    await waitFor(() => f.ids().includes(`range:${priorFromFor[period]}`));
    const root = f.root(), oldIds = f.ids();
    await f.render({ hidden: true });
    f.setTime(afterMidnight);
    f.holdReads();
    f.reads.length = 0; f.queryOptions.length = 0; f.commits.length = 0;
    await f.render({ hidden: false, visitToken: {} });
    assert.equal(f.root(), root, "filters/state survive; no remount workaround");
    assert.equal(f.view.element.querySelector("[data-current-period]").textContent, period);
    const options = f.queryOptions.filter(relevant);
    assert.ok(options.length >= 3, "observe the real queries, never a vacuous empty match");
    assert.ok(options.every(row => row.key[2].from === fromFor[period]));
    assert.ok(f.reads.length >= 2, "the new range actually reached the transport");
    assert.ok(f.reads.every(read => read.parameters.from === fromFor[period]));
    assert.ok(f.commits.length > 0);
    assert.ok(f.commits.every(commit => commit.ids.every(id => !oldIds.includes(id))),
      "even the first visible commit must exclude previous-range placeholder data");
    assert.deepEqual(f.ids(), []);
    f.setTime(f.now() + 30_000);
    await f.tick();
    assert.deepEqual(f.ids(), [], "clock/layout re-render cannot re-enable the old placeholder");
    await f.resolveReads();
    await waitFor(() => f.ids().includes(`range:${fromFor[period]}`));
    const completedReads = f.reads.length;
    f.setTime(f.now() + 120_000);
    await f.tick();
    await f.render({});
    assert.equal(f.reads.length, completedReads, "ticks/ordinary renders do not create another rolling range");
    await f.refresh();
    await waitFor(() => f.reads.length > completedReads, "explicit refresh must actually read again");
    assert.ok(f.reads.slice(completedReads).every(read => read.parameters.from === fromFor[period]),
      "an explicit refetch keeps the current visit's range");
  });
}

test("a cached real response for the same range is immediately reusable on a new visit", async t => {
  const f = await ordersReactivationFixture(t, { at: beforeMidnight, payloads: true, visitToken: {}, strict: true });
  await waitFor(() => f.ids().length === 1);
  const expected = f.ids();
  await f.render({ hidden: true });
  f.setTime(beforeMidnight + 10_000); // same business day, same canonical key
  f.holdReads();
  f.commits.length = 0;
  await f.render({ hidden: false, visitToken: {} });
  assert.deepEqual(f.ids(), expected);
  assert.ok(f.commits.length > 0);
  assert.deepEqual(f.commits[0].ids, expected, "valid cache is not discarded with the placeholder allowance");
});

test("changing a filter within one visit retains the original placeholder until its new response", async t => {
  const f = await ordersReactivationFixture(t, { at: beforeMidnight, payloads: true, visitToken: {} });
  await waitFor(() => f.ids().length === 1);
  const original = f.ids();
  f.holdReads();
  f.commits.length = 0;
  await f.period("24h");
  assert.deepEqual(f.ids(), original, "real data committed in this visit remains a permitted placeholder");
  assert.ok(f.commits.some(commit => commit.ids.includes(original[0])));
  await f.resolveReads();
  await waitFor(() => f.ids().length === 1 && f.ids()[0] !== original[0]);
});

test("the actual Dashboard owns a stable token, and an abandoned Suspense destination does not create a visit", async () => {
  const require = createRequire(import.meta.url);
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const Auth = React.createContext(null);
  const auth = { token: "synthetic-cookie", sessionVersion: 1, authorizationIdentity: 1,
    logout() {}, user: { id: "token-owner", tenantId: "tenant-A", branchId: "branch-A",
      roles: ["owner"], permissions: ["order.view", "kitchen.queue.view"] } };
  const gate = deferred();
  let kitchenReady = false;
  const tokens = [];
  function Orders({ activationKey }) {
    React.useLayoutEffect(() => { tokens.push(activationKey); });
    return React.createElement("section", { "data-token-orders": true }, "orders");
  }
  function Kitchen() {
    if (!kitchenReady) throw gate.promise;
    return React.createElement("section", { "data-token-kitchen": true }, "kitchen");
  }
  const modules = { orders: { OrdersCenter: Orders }, kitchen: { KdsSection: Kitchen } };
  function Shell({ availableSections, onSectionChange, children }) {
    return React.createElement("main", null,
      ...availableSections.map(section => React.createElement("button", { key: section,
        "data-token-go": section, onClick: () => onSectionChange(section) }, section)), children);
  }
  const profile = { sections: ["orders", "kitchen"], defaultSection: "orders", label: "synthetic", focused: false };
  const flags = { flags: {}, releaseCapabilities: {}, status: "ready", isEnabled: () => false };
  window.history.replaceState(null, "", "/app/orders");
  const { OperationalDashboard } = loadComponent("pages/OperationalDashboard.tsx", {
    "react-i18next": { useTranslation: () => ({ t: key => key }) },
    "../auth/use-auth": { useAuth: () => React.useContext(Auth) },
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
    "../lib/section-access": { ...access, loadSectionModule: async section => modules[section] },
    "../lib/api": { api: { storefront: { config: async () => ({}) }, kitchenTickets: async () => [] } },
    "../features/commerce/StorefrontAlert": { StorefrontAlert: () => null },
    "./LoadingPanel": { LoadingPanel: () => React.createElement("p", null, "loading") },
  });
  function Host({ pulse = 0 }) {
    return React.createElement(QueryClientProvider, { client }, React.createElement(Auth.Provider,
      { value: { ...auth, authorizationRevision: pulse } }, React.createElement(OperationalDashboard)));
  }
  const view = await mount(Host);
  try {
    await waitFor(() => tokens.length > 0);
    const first = tokens.at(-1);
    assert.ok(first && typeof first === "object", "the real OrdersCenter prop receives a token");
    await view.render({ pulse: 1 });
    assert.equal(tokens.at(-1), first, "query/auth refresh within the visit keeps the token");
    await click(view.element.querySelector('[data-token-go="kitchen"]'));
    assert.equal(view.element.querySelector('[data-token-orders]').closest('[data-section-kept="hidden"]'), null);
    await click(view.element.querySelector('[data-token-go="orders"]'));
    assert.equal(tokens.at(-1), first, "abandoned destination does not count as a committed visit");
    await act(async () => { kitchenReady = true; gate.resolve(); });
    await flush();
    assert.equal(view.element.querySelector('[data-token-orders]').closest('[data-section-kept="hidden"]'), null,
      "resolving the abandoned destination must not commit it later");
    assert.equal(tokens.at(-1), first, "late resolution cannot replace the current visit token");
    const lateKitchen = view.element.querySelector('[data-token-kitchen]');
    assert.ok(!lateKitchen || lateKitchen.closest('[data-section-kept="hidden"]'),
      "the abandoned destination remains absent or hidden until a new intent");
    await click(view.element.querySelector('[data-token-go="kitchen"]'));
    await waitFor(() => view.element.querySelector('[data-token-kitchen]')?.closest('[data-section-kept="hidden"]') === null);
    await click(view.element.querySelector('[data-token-go="orders"]'));
    await waitFor(() => tokens.at(-1) !== first);
    assert.ok(tokens.at(-1), "a genuine return has its own nonempty token");
  } finally { await view.unmount(); client.clear(); }
});
