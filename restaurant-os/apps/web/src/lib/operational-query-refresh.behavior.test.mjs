import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { loadCjs } from "./testing/load-cjs.mjs";

const { invalidateOperationalQuery } = loadCjs("realtime/operational-query-refresh.ts");
const router = loadCjs("realtime/realtime-query-router.ts");
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function board(key = ["kitchen", "tickets"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  client.setQueryData(key, { version: 0 });
  const requests = [];
  let aborted = 0;
  const observer = new QueryObserver(client, {
    queryKey: key,
    queryFn: ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => { aborted += 1; });
      requests.push({ resolve, reject });
    }),
  });
  const unsubscribe = observer.subscribe(() => {});
  return {
    client, key, requests,
    aborted: () => aborted,
    close() { unsubscribe(); client.clear(); },
  };
}

test("100 events during a slow snapshot preserve the response and coalesce one trailing read", async () => {
  const env = board();
  try {
    const first = invalidateOperationalQuery(env.client, { queryKey: ["kitchen"] });
    const echoes = Array.from({ length: 100 }, () =>
      invalidateOperationalQuery(env.client, { queryKey: ["kitchen"] }),
    );
    assert.equal(env.requests.length, 1, "a busy board must not restart HTTP per event");
    assert.equal(env.aborted(), 0);
    env.requests[0].resolve({ version: 1 });
    await tick();
    assert.equal(env.client.getQueryData(env.key).version, 1, "even under load completed snapshots reach the screen");
    assert.equal(env.requests.length, 2, "events newer than the original request need one follow-up");
    env.requests[1].resolve({ version: 101 });
    await Promise.all([first, ...echoes]);
    assert.equal(env.client.getQueryData(env.key).version, 101);
    assert.equal(env.requests.length, 2);
    assert.equal(env.aborted(), 0);
  } finally { env.close(); }
});

test("an event during the trailing read still refreshes again instead of losing the newest state", async () => {
  const env = board(["bar", "tickets"]);
  try {
    const first = invalidateOperationalQuery(env.client, { queryKey: ["bar"] });
    const second = invalidateOperationalQuery(env.client, { queryKey: ["bar"] });
    env.requests[0].resolve({ version: 1 });
    await tick();
    const third = invalidateOperationalQuery(env.client, { queryKey: ["bar"] });
    env.requests[1].resolve({ version: 2 });
    await tick();
    assert.equal(env.requests.length, 3);
    assert.equal(env.client.getQueryData(env.key).version, 2);
    env.requests[2].resolve({ version: 3 });
    await Promise.all([first, second, third]);
    assert.equal(env.client.getQueryData(env.key).version, 3);
    assert.equal(env.aborted(), 0);
  } finally { env.close(); }
});

test("a failed request does not consume the pending newer event", async () => {
  const env = board();
  try {
    const first = invalidateOperationalQuery(env.client, { queryKey: ["kitchen"] });
    const second = invalidateOperationalQuery(env.client, { queryKey: ["kitchen"] });
    env.requests[0].reject(new Error("temporary network failure"));
    await tick();
    assert.equal(env.requests.length, 2);
    env.requests[1].resolve({ version: 2 });
    await Promise.all([first, second]);
    assert.equal(env.client.getQueryData(env.key).version, 2);
  } finally { env.close(); }
});

test("inactive data stays stale without network work and a replaced session cannot inherit a trailing refresh", async () => {
  const env = board();
  try {
    env.client.setQueryData(["kitchen", "ranking"], { version: 0 });
    const first = invalidateOperationalQuery(env.client, { queryKey: ["kitchen"] });
    const second = invalidateOperationalQuery(env.client, { queryKey: ["kitchen"] });
    assert.equal(env.client.getQueryState(["kitchen", "ranking"]).isInvalidated, true);
    assert.equal(env.requests.length, 1);
    env.client.clear();
    env.client.setQueryData(env.key, { version: "other-session" });
    await Promise.all([first, second]);
    assert.equal(env.requests.length, 1);
    assert.equal(env.client.getQueryData(env.key).version, "other-session");
    assert.equal(env.client.getQueryState(env.key).isInvalidated, false);
  } finally { env.close(); }
});

test("production refreshes table status without rereading the floor layout; layout events and reconnect still refresh it", async () => {
  const env = board(["floor-map", "active"]);
  try {
    env.client.setQueryData(["tables"], []);
    router.invalidateOperationalQueries(["kitchen.ticket.ready", "bar.ticket.ready", "order.updated", "bill.updated"], env.client);
    assert.equal(env.client.getQueryState(["tables"]).isInvalidated, true);
    assert.equal(env.client.getQueryState(env.key).isInvalidated, false);
    assert.equal(env.requests.length, 0);
    router.invalidateOperationalQueries("floor_map.updated", env.client);
    assert.equal(env.requests.length, 1);
    env.requests[0].resolve({ version: 1 });
    await tick();
    router.resyncOperationalQueries(env.client);
    assert.equal(env.requests.length, 2);
    env.requests[1].resolve({ version: 2 });
    await tick();
    router.invalidateOperationalQueries("table.created", env.client);
    assert.equal(env.requests.length, 3);
    env.requests[2].resolve({ version: 3 });
    await tick();
  } finally { env.close(); }
});

test("one dispute event refreshes the nested dispute list once", async () => {
  const env = board(["channel-orders", "disputes"]);
  try {
    router.invalidateOperationalQueries("channel.dispute.updated", env.client);
    assert.equal(env.requests.length, 1);
    env.requests[0].resolve({ version: 1 });
    await tick();
    assert.equal(env.requests.length, 1, "root and child keys must not schedule duplicate work for the same event");
    assert.equal(env.aborted(), 0);
  } finally { env.close(); }
});
