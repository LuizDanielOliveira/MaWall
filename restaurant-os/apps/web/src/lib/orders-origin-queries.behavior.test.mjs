import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const T0 = Date.parse("2026-09-14T12:00:00.000Z");
const period = { from: "2026-09-14T00:00:00.000Z", to: "2026-09-15T00:00:00.000Z" };
const summary = (unified = true) => ({
  isError: false, dataUpdatedAt: T0,
  data: {
    byStatus: { READY: 6, DELIVERED: 10 },
    ...(unified ? { activeByOrigin: { IFOOD: 1, PUBLIC_LINK: 2, INTERNAL: 3 } } : {}),
  },
});

async function scenario(source, canView = true, token = "synthetic-token") {
  const calls = [];
  const api = {
    async ordersSummary(_token, query) {
      calls.push(query);
      return { byStatus: { READY: { IFOOD: 1, PUBLIC_LINK: 2, INTERNAL: 3 }[query.origin] } };
    },
  };
  const { useOriginSummaries } = loadComponent("components/orders/use-origin-summaries.ts", { "../../lib/api": { api } });
  const { buildOriginCounts } = loadComponent("components/orders/orders-origin-counts.ts");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  function Counters({ total, range = period, allowed = canView, sessionToken = token }) {
    const { ifoodSummary, linkSummary, houseSummary } = useOriginSummaries(sessionToken, range, total, allowed);
    const counts = buildOriginCounts({ total, ifood: ifoodSummary, link: linkSummary, house: houseSummary });
    return React.createElement("output", null, JSON.stringify(counts));
  }
  const view = await mount(Counters, { total: source }, (child) => React.createElement(QueryClientProvider, { client }, child));
  return { ...view, calls, client, async cleanup() { await view.unmount(); client.clear(); } };
}

test("current summary makes zero origin GETs, including realtime invalidation", async () => {
  const view = await scenario(summary());
  try {
    assert.equal(view.calls.length, 0);
    assert.deepEqual(JSON.parse(view.element.textContent), { ALL: 6, IFOOD: 1, PUBLIC_LINK: 2, INTERNAL: 3 });
    await act(async () => view.client.invalidateQueries({ queryKey: ["orders"] }));
    await flush();
    assert.equal(view.calls.length, 0);
  } finally { await view.cleanup(); }
});

test("older API activates exactly three queries; new response disables them and rollback reactivates them", async () => {
  const view = await scenario({ isError: false, dataUpdatedAt: 0 });
  try {
    assert.equal(view.calls.length, 0, "do not speculate before the main summary responds");
    await view.render({ total: summary(false) });
    await flush();
    assert.equal(view.calls.length, 3);
    assert.deepEqual(view.calls.map((query) => query.origin).sort(), ["IFOOD", "INTERNAL", "PUBLIC_LINK"]);
    assert.ok(view.calls.every((query) => query.from === period.from && query.to === period.to));
    assert.deepEqual(JSON.parse(view.element.textContent), { ALL: 6, IFOOD: 1, PUBLIC_LINK: 2, INTERNAL: 3 });
    await view.render({ total: summary() });
    await act(async () => view.client.invalidateQueries({ queryKey: ["orders"] }));
    await flush();
    assert.equal(view.calls.length, 3, "disabled legacy queries ignore invalidation refetch");
    await view.render({ total: summary(false) });
    await flush();
    assert.equal(view.calls.length, 6);
  } finally { await view.cleanup(); }
});

test("origin fallback respects permission and session gates", async () => {
  for (const [canView, token] of [[false, "synthetic-token"], [true, null]]) {
    const view = await scenario(summary(false), canView, token);
    try { assert.equal(view.calls.length, 0); }
    finally { await view.cleanup(); }
  }
});

test("failed shared summary restores legacy reads without asserting a stale unified total", async () => {
  const failed = { ...summary(), isError: true };
  const view = await scenario(failed);
  try {
    assert.equal(view.calls.length, 3);
    assert.deepEqual(JSON.parse(view.element.textContent), { IFOOD: 1, PUBLIC_LINK: 2, INTERNAL: 3 });
  } finally { await view.cleanup(); }
});
