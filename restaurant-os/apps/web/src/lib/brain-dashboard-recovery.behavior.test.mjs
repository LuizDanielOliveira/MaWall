import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  focusManager,
} = require("@tanstack/react-query");

async function dashboard(
  t,
  { realtimeActive = true, failKitchen = false, retry = false } = {},
) {
  const intervals = new Map();
  const retryTimers = new Set();
  const setTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (...args) => {
    const timer = setTimeout(...args);
    if (args[1] === 60_000) retryTimers.add(timer);
    return timer;
  });
  let nextId = 0;
  t.mock.method(globalThis, "setInterval", (callback, delay) => {
    const id = ++nextId;
    intervals.set(id, { callback, delay });
    return id;
  });
  t.mock.method(globalThis, "clearInterval", (id) => intervals.delete(id));
  const calls = [];
  let failing = failKitchen;
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry,
        retryDelay: 60_000,
        gcTime: Infinity,
        refetchOnWindowFocus: false,
      },
    },
  });
  const api = Object.fromEntries(
    ["tables", "kitchenTickets", "barTickets", "shiftCurrent"].map((name) => [
      name,
      async (_token, query) => {
        calls.push({ name, query });
        if (name === "kitchenTickets" && failing)
          throw Object.assign(new Error("temporarily unavailable"), {
            status: 500,
          });
        return name === "shiftCurrent" ? null : [];
      },
    ]),
  );
  const { useBrainDashboard } = loadComponent(
    "components/brain/brain-dashboard-data.ts",
    {
      "../../lib/api": { api },
      "../../auth/use-auth": {
        useAuth: () => ({
          user: {
            permissions: [
              "table.view",
              "kitchen.queue.view",
              "bar.queue.view",
              "cash_register.view",
              "bill.view",
            ],
          },
        }),
      },
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../lib/floor-intel": {
        salonPulse: () => ({
          occupied: 0,
          service: 0,
          payment: 0,
          occupancyPct: 0,
          guests: 0,
        }),
        tableMeta: () => ({}),
      },
      "../../ui/formatters": { formatDuration: String, minutesSince: () => 0 },
      "../production/production.utils": {
        getTableLabel: () => "",
        getTicketElapsedSeconds: () => 0,
        getTicketPrepMinutes: () => 0,
      },
    },
  );
  function Probe() {
    const data = useBrainDashboard("session", null, realtimeActive);
    return React.createElement(
      "output",
      null,
      `${data.sources.tables.state},${data.sources.kitchen.state},${data.sources.bar.state},${data.sources.shiftCurrent.state}:${data.kitchenLoad.activeCount}`,
    );
  }
  focusManager.setFocused(true);
  const ui = await mount(Probe, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  t.after(async () => {
    await ui.unmount();
    client.clear();
    for (const timer of retryTimers) clearTimeout(timer);
    focusManager.setFocused(undefined);
  });
  return {
    ui,
    calls,
    client,
    intervals,
    setFailing: (value) => {
      failing = value;
    },
    tick: async (delay) => {
      await act(async () => {
        for (const timer of [...intervals.values()])
          if (timer.delay === delay) timer.callback();
      });
      await flush();
    },
  };
}

test("live ALI requests the bounded dashboard view and accepts empty confirmed queues without polling", async (t) => {
  const d = await dashboard(t);
  await waitFor(() => d.ui.element.textContent === "ready,ready,ready,ready:0");
  for (const name of ["kitchenTickets", "barTickets"]) {
    assert.deepEqual(d.calls.find((call) => call.name === name).query, {
      view: "dashboard",
    });
  }
  assert.equal(d.intervals.size, 0);
});

test("a failed live kitchen read recovers in the foreground without a new realtime event", async (t) => {
  const d = await dashboard(t, { failKitchen: true });
  await waitFor(() => d.ui.element.textContent === "ready,error,ready,ready:0");
  assert.deepEqual(
    [...d.intervals.values()].map((timer) => timer.delay),
    [30_000],
  );
  const initial = d.calls.length;
  d.setFailing(false);
  focusManager.setFocused(false);
  await d.tick(30_000);
  assert.equal(d.calls.length, initial, "hidden windows do not poll");
  focusManager.setFocused(true);
  await d.tick(30_000);
  await waitFor(() => d.ui.element.textContent === "ready,ready,ready,ready:0");
  assert.deepEqual(
    d.calls.slice(initial).map((call) => call.name),
    ["kitchenTickets"],
  );
  assert.equal(
    d.intervals.size,
    0,
    "healthy live reads release their recovery clock",
  );
});

test("failed revalidation arms recovery while retaining the previously read data as stale", async (t) => {
  const d = await dashboard(t, { retry: 1 });
  await waitFor(() => d.ui.element.textContent === "ready,ready,ready,ready:0");
  d.setFailing(true);
  await act(async () => {
    void d.client.refetchQueries({
      queryKey: ["kitchen", "tickets", "dashboard"],
    });
  });
  await waitFor(() => d.ui.element.textContent === "ready,stale,ready,ready:0");
  assert.deepEqual(
    [...d.intervals.values()].map((timer) => timer.delay),
    [30_000],
  );
  await d.client.cancelQueries();
});

test("disconnected realtime retains the existing bounded fallback intervals", async (t) => {
  const d = await dashboard(t, { realtimeActive: false });
  await waitFor(() => d.ui.element.textContent === "ready,ready,ready,ready:0");
  assert.deepEqual(
    [...d.intervals.values()].map((timer) => timer.delay).sort((a, b) => a - b),
    [5_000, 5_000, 5_000, 15_000],
  );
});
