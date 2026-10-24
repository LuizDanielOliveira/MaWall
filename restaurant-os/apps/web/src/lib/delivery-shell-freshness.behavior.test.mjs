import assert from "node:assert/strict";
import test from "node:test";
import { loadCentralWithEngines, json } from "./testing/central-engines-harness.mjs";
import { dispatchSnapshot } from "./testing/central-dispatch-harness.mjs";

// Real delivery screen, HTTP client and QueryClient. Only the map renderer is
// replaced: this regression concerns the authority reported to the shell.
const { openSession } = await loadCentralWithEngines({
  stubs: {
    "/components/delivery/MapboxDeliveryMap.tsx": `
      import React from 'react';
      export const MapboxDeliveryMap = React.forwardRef(function Map(_props, ref) {
        React.useImperativeHandle(ref, () => ({ recenter() {} }));
        return null;
      });`,
  },
});
const key = ["delivery", "map-snapshot", false];
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const snapshot = (empty = false) => {
  const value = dispatchSnapshot();
  value.serverNow = new Date().toISOString();
  value.deliveries = [];
  value.runs = [];
  value.intel = { batches: [], routes: [], late: [] };
  value.stats = Object.fromEntries(Object.keys(value.stats).map((field) => [field, 0]));
  if (empty) value.couriers = [];
  return value;
};
async function setup(t, empty = false) {
  const data = snapshot(empty);
  const reports = [];
  const session = await openSession(t, { snapshot: data });
  const view = await session.mount({
    permissions: ["delivery.view"],
    props: { onRemoteStateChange: (state, updatedAt) => reports.push({ state, updatedAt }) },
  });
  const current = () => reports.at(-1);
  const waitState = (state) => session.until(() => current()?.state === state, state);
  return { ...session, ...view, data, reports, current, waitState };
}

for (const empty of [false, true]) {
  test(`delivery reports its successful ${empty ? "empty" : "two-courier, zero-departure"} snapshot without waiting for an event`, async (t) => {
    const view = await setup(t, empty);
    await view.waitState(empty ? "ready-empty" : "ready");
    assert.ok(view.reports.some(({ state }) => state === "initial-loading"));
    assert.equal(view.current().updatedAt, view.client.getQueryState(key).dataUpdatedAt);
    assert.ok(view.current().updatedAt > 0);
    const count = view.reports.length;
    await view.flush();
    assert.equal(view.reports.length, count, "unrelated renders do not report unchanged state");
    await view.unmount();
    assert.deepEqual(view.current(), { state: null, updatedAt: 0 }, "leaving the section clears its report");
    const afterUnmount = view.reports.length;
    view.window.dispatchEvent(new view.window.Event("offline"));
    await view.flush();
    assert.equal(view.reports.length, afterUnmount, "the departed section cannot overwrite the next screen");
  });
}

test("fresh refetch stays confirmed; old cache, offline and a failed read never certify fresh delivery data", async (t) => {
  const view = await setup(t);
  await view.waitState("ready");
  const pending = deferred();
  globalThis.fetch = () => pending.promise;
  let refetch;
  await view.React.act(async () => {
    refetch = view.client.refetchQueries({ queryKey: key });
  });
  await view.flush();
  assert.equal(view.client.getQueryState(key).fetchStatus, "fetching");
  assert.equal(view.current().state, "ready", "a healthy background poll does not downgrade fresh data");

  const old = Date.now() - 121_000;
  await view.React.act(async () => {
    view.client.setQueryData(key, view.data, { updatedAt: old });
  });
  await view.waitState("stale-refetch");
  assert.equal(view.current().updatedAt, old);
  await view.React.act(async () => {
    pending.resolve(json(view.data));
    await refetch;
  });
  await view.waitState("ready");
  const confirmed = view.current().updatedAt;
  assert.ok(confirmed > old);

  await view.React.act(async () => {
    view.window.dispatchEvent(new view.window.Event("offline"));
  });
  await view.waitState("offline-stale");
  assert.equal(view.current().updatedAt, confirmed);
  globalThis.fetch = async () => json(view.data);
  await view.React.act(async () => {
    view.window.dispatchEvent(new view.window.Event("online"));
  });
  await view.waitState("ready");
  await view.until(() => view.client.getQueryState(key).fetchStatus === "idle", "reconnected read");
  const reconnectedAt = view.current().updatedAt;

  globalThis.fetch = async () => json({ message: "temporarily unavailable" }, 503);
  await view.React.act(async () => view.client.refetchQueries({ queryKey: key }));
  await view.waitState("stale-refetch");
  assert.equal(view.current().updatedAt, reconnectedAt, "failure must not refresh the last successful timestamp");

  globalThis.fetch = async () => json({ message: "permission revoked" }, 403);
  await view.React.act(async () => view.client.refetchQueries({ queryKey: key }));
  await view.waitState("forbidden");
  assert.equal(view.current().updatedAt, reconnectedAt);
});

test("changing returned-history scope reports the previous snapshot as placeholder until that scope is read", async (t) => {
  const view = await setup(t);
  await view.waitState("ready");
  const pending = deferred();
  globalThis.fetch = () => pending.promise;
  const toggle = view.$(".rd-map-tools button");
  assert.ok(toggle);
  await view.click(toggle);
  await view.waitState("stale-refetch");
  assert.equal(view.client.getQueryState(["delivery", "map-snapshot", true]).data, undefined);
  assert.ok(view.$(".rd-page"), "the existing map screen stays mounted while history loads");
  await view.React.act(async () => pending.resolve(json(view.data)));
  await view.waitState("ready");
  assert.ok(view.current().updatedAt > 0);
});

test("without cached delivery data, loading and server/authoritative failures stay distinct from an empty success", async (t) => {
  const view = await setup(t, true);
  await view.waitState("ready-empty");
  const pending = deferred();
  globalThis.fetch = () => pending.promise;
  let reset;
  await view.React.act(async () => {
    reset = view.client.resetQueries({ queryKey: key });
  });
  await view.waitState("initial-loading");
  assert.equal(view.current().updatedAt, 0);
  await view.React.act(async () => {
    pending.resolve(json({ message: "temporarily unavailable" }, 503));
    await reset;
  });
  await view.waitState("unavailable");
  assert.equal(view.current().updatedAt, 0);

  globalThis.fetch = async () => json({ message: "invalid request" }, 400);
  await view.React.act(async () => view.client.refetchQueries({ queryKey: key }));
  await view.waitState("failed");
  assert.equal(view.current().updatedAt, 0);

  globalThis.fetch = async () => json(view.data);
  await view.React.act(async () => view.client.refetchQueries({ queryKey: key }));
  await view.waitState("ready-empty");
  assert.ok(view.current().updatedAt > 0);
});
