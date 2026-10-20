import assert from "node:assert/strict";
import test from "node:test";
import { hasWaiterConsumption } from "./test-support/waiter-data-helpers.mjs";
import {
  act,
  click,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

let model;
const paths = [];
const translate = (key) => key;
const balance = (bill) =>
  bill ? Math.max(0, bill.totalCents - bill.paidCents) : 0;
const data = {
  hasWaiterConsumption,
  isWaiterOnly: () => false,
  prioritiesFromTables: (...args) =>
    typeof model.priorities === "function"
      ? model.priorities(...args)
      : (model.priorities ?? []),
  useWaiterClock: () => model.now ?? 1_800_000_000_000,
  useWaiterTables: () => ({
    data: model.tables ?? [],
    isLoading: !!model.loading,
    isError: !!model.error,
  }),
  useSessionDetail: () => ({ data: model.session }),
  useBillBySession: () => ({ data: model.bill }),
  openSessionOf: (table) => table.sessions?.[0] ?? null,
  tableBelongsToWaiter: (table, waiter) =>
    table.sessions?.some((session) => session.waiterId === waiter) ?? false,
  billRemainingCents: balance,
  money: (amount) => `money:${amount}`,
  elapsedLabel: () => "20min",
  tableStatusInfo: () => ({ tone: "occupied", label: "Occupied" }),
  tableHasPendingProduction: () => false,
  resolveWaiterTable: (table) =>
    table.resolution ?? {
      label: "Occupied",
      tone: "occupied",
      severity: 0,
      evidence: ["Service is open"],
      primaryAction: { kind: "new-order", label: "New order", allowed: true },
    },
  resolveWaiterNeeds: () => model.needs ?? [],
  waiterActionDenialReason: (action) =>
    action.allowed ? null : "Permission denied",
  waiterWaitLabel: () => "Waiting since a confirmed event",
  waiterOperationalTable: ({ table, detail, bill }) =>
    model.operationalTable ?? {
      ...table,
      sessions: [{ ...(detail ?? table.sessions[0]), bill }],
    },
};
const stubs = {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "react-router-dom": {
    useNavigate: () => (path) => paths.push(path),
    useParams: () => ({ tableId: "table-1" }),
    useSearchParams: () => [
      new URLSearchParams(model.need ? { need: model.need } : {}),
    ],
  },
  "../../auth/use-auth": {
    useAuth: () => ({
      token: "test",
      user: {
        id: "waiter",
        permissions: model.permissions ?? ["table.view", "bill.view"],
      },
    }),
  },
  "../waiter-data": data,
  "../../ui/formatters": {
    getActiveFormatting: () => ({ locale: "en-US" }),
    formatDateTime: (iso) => iso,
    formatTime: (iso) => iso,
  },
  "@tanstack/react-query": {
    useMutation: () => ({ isPending: false, mutate() {} }),
    useQuery: () => ({}),
    useQueryClient: () => ({ invalidateQueries() {} }),
  },
  "../../lib/api": { api: {}, ApiError: Error },
  "../../lib/haptics": { haptic() {} },
  "../../lib/use-operational-flags": {
    useOperationalFlags: () => ({
      flags: { blockBillRequestWithPendingProduction: true },
    }),
  },
  "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
  "../../ui/status": { paymentMethodLabel: { CASH: "Cash" } },
  "../offline-queue": {
    offlineQueueScopeFor: () => ({}),
    useOfflineQueue: () => ({ pending: [] }),
    executeOfflineMutation() {},
  },
  "../waiter-demo-data": { useWaiterDemo: () => ({ active: false }) },
};
const { WaiterOrders } = loadComponent("waiter/routes/WaiterOrders.tsx", stubs);
const { WaiterTableDetail } = loadComponent(
  "waiter/routes/WaiterTableDetail.tsx",
  stubs,
);
const { WaiterTables } = loadComponent("waiter/routes/WaiterTables.tsx", stubs);

function detailModel(overrides = {}) {
  const session = {
    id: "session-1",
    status: "OPEN",
    partySize: 2,
    openedAt: "2026-09-13T12:00:00Z",
    events: [],
    orders: [],
    ...overrides.session,
  };
  return {
    tables: [
      {
        id: "table-1",
        code: "1",
        status: "OCCUPIED",
        capacity: 4,
        sessions: [session],
      },
    ],
    session,
    bill: {
      id: "bill",
      status: "PARTIALLY_PAID",
      totalCents: 10_000,
      paidCents: 4_000,
      updatedAt: "2026-09-13T13:20:00Z",
      payments: [
        {
          id: "payment-1",
          method: "CASH",
          amountCents: 4_000,
          createdAt: "2026-09-13T13:20:00Z",
        },
      ],
    },
    ...overrides,
    session,
  };
}

test("partial payment remains pending in the readable session history", async () => {
  model = detailModel();
  const app = await mount(WaiterTableDetail);
  try {
    const history = app.element.querySelector("details.wt-timeline-panel");
    assert.ok(history);
    assert.equal(history.open, false);
    await click(history.querySelector("summary"));
    assert.equal(history.open, true);
    const rows = history.querySelectorAll("ol > li");
    assert.equal(rows.length, 6);
    assert.equal(rows[4].classList.contains("is-done"), false);
    assert.match(rows[4].textContent, /billStatus.partial/);
    assert.equal(rows[4].getAttribute("aria-current"), "step");
    assert.equal(rows[5].hasAttribute("aria-current"), false);
    assert.equal(app.element.querySelectorAll(".wt-summary > div").length, 3);
    assert.match(
      app.element.querySelector(".wt-summary").textContent,
      /money:6000/,
    );
  } finally {
    await app.unmount();
  }
});

test("one ready order does not complete production while another order is preparing", async () => {
  model = detailModel({
    bill: null,
    session: {
      orders: [
        {
          id: "order-ready",
          status: "READY",
          createdAt: "2026-09-13T12:01:00Z",
          items: [
            {
              id: "i1",
              status: "READY",
              quantity: 1,
              product: { name: "Ready item" },
            },
          ],
        },
        {
          id: "order-making",
          status: "IN_PREPARATION",
          createdAt: "2026-09-13T12:02:00Z",
          items: [
            {
              id: "i2",
              status: "IN_PREPARATION",
              quantity: 1,
              product: { name: "Preparing item" },
            },
          ],
        },
      ],
    },
  });
  const app = await mount(WaiterTableDetail);
  try {
    let rows = app.element.querySelectorAll(".wt-timeline-row");
    assert.equal(rows[2].classList.contains("is-done"), false);
    assert.match(rows[2].textContent, /timelinePreparing/);
    assert.equal(rows[2].getAttribute("aria-current"), "step");
    model.session.orders[1] = {
      ...model.session.orders[1],
      status: "READY",
      items: [{ ...model.session.orders[1].items[0], status: "READY" }],
    };
    await app.render({});
    rows = app.element.querySelectorAll(".wt-timeline-row");
    assert.equal(rows[2].classList.contains("is-done"), true);
    assert.equal(rows[3].getAttribute("aria-current"), "step");
  } finally {
    await app.unmount();
  }
});

test("missing bill permission remains unknown rather than a zero balance", async () => {
  model = detailModel({ bill: null, permissions: ["table.view"] });
  const app = await mount(WaiterTableDetail);
  try {
    assert.doesNotMatch(
      app.element.querySelector(".wt-summary").textContent,
      /money:/,
    );
    assert.equal(app.element.querySelectorAll(".wt-summary strong").length, 3);
    for (const value of app.element.querySelectorAll(".wt-summary strong"))
      assert.equal(value.textContent, "waiter.detail.summaryHidden");
    assert.equal(app.element.querySelector(".wt-confidence"), null);
  } finally {
    await app.unmount();
  }
});

const priority = (id, category, allowed = true) => ({
  id,
  tableId: "table-1",
  tableCode: "1",
  kind: id,
  category,
  severity: 2,
  waitMinutes: 2,
  title: `Need ${id}`,
  detail: `Reason ${id}`,
  evidence: [`Reason ${id}`, `Source ${id}`],
  action: { label: `Action ${id}`, href: `/tables/table-1/${id}`, allowed },
});

test("category filters preserve simultaneous needs and explain a denied action", async () => {
  paths.length = 0;
  model = {
    priorities: [
      priority("ready", "ready"),
      priority("payment", "payment", false),
    ],
  };
  const app = await mount(WaiterOrders);
  try {
    assert.equal(app.element.querySelectorAll(".wt-priority-row").length, 2);
    const filters = app.element.querySelectorAll('[role="group"] button');
    await click(filters[3]);
    assert.equal(filters[3].getAttribute("aria-pressed"), "true");
    assert.equal(app.element.querySelectorAll(".wt-priority-row").length, 1);
    const row = app.element.querySelector(".wt-priority-row");
    assert.equal(row.querySelector(".wt-priority-action").disabled, true);
    assert.match(row.textContent, /Permission denied/);
    assert.doesNotMatch(row.textContent, /confidence|88%/);
    await click(row.querySelector(".wt-priority-action"));
    assert.deepEqual(paths, []);
    await click(filters[1]);
    await click(app.element.querySelector(".wt-priority-action"));
    assert.deepEqual(paths, ["/tables/table-1/ready"]);
    await click(filters[2]);
    assert.ok(app.element.querySelector(".wt-filter-empty"));
    await click(app.element.querySelector(".wt-filter-empty button"));
    assert.equal(app.element.querySelectorAll(".wt-priority-row").length, 2);
  } finally {
    await app.unmount();
  }
});

test("loading and failed priority reads never announce a calm floor", async () => {
  for (const state of [{ loading: true }, { error: true }]) {
    model = state;
    const app = await mount(WaiterOrders);
    try {
      assert.doesNotMatch(app.element.textContent, /calmBody|calmTitle/);
    } finally {
      await app.unmount();
    }
  }
});

test("a priority opens its requested need without automatically executing it, and reconciles disappearance", async () => {
  paths.length = 0;
  model = detailModel({
    need: "call",
    needs: [
      {
        state: "call",
        label: "Customer called",
        tone: "attention",
        severity: 3,
        evidence: ["Call confirmed"],
        primaryAction: { kind: "inspect", label: "Review call", allowed: true },
      },
    ],
  });
  const app = await mount(WaiterTableDetail);
  try {
    assert.match(
      app.element.querySelector(".wt-now-action").textContent,
      /Customer called/,
    );
    assert.equal(
      app.element.querySelector(".wt-primary-cta").textContent,
      "Review call",
    );
    assert.deepEqual(paths, []);
    model.needs = [];
    await app.render({});
    assert.equal(
      app.element.querySelector(".wt-primary-cta").textContent,
      "New order",
    );
    assert.doesNotMatch(
      app.element.querySelector(".wt-now-action").textContent,
      /Customer called/,
    );
  } finally {
    await app.unmount();
  }
});

test("clock updates recalculate the floor priority even when the table snapshot is unchanged", async () => {
  window.sessionStorage.clear();
  const snapshots = [];
  model = {
    tables: [],
    now: 100,
    priorities: (...args) => {
      snapshots.push(args);
      return [priority(`age-${args[4]}`, "ready")];
    },
  };
  const app = await mount(WaiterTables);
  try {
    assert.match(
      app.element.querySelector(".wt-now-copy").textContent,
      /Need age-100/,
    );
    model.now = 200;
    await app.render({});
    assert.match(
      app.element.querySelector(".wt-now-copy").textContent,
      /Need age-200/,
    );
    assert.equal(snapshots.at(-1)[4], 200);
    assert.equal(snapshots[0][0], snapshots.at(-1)[0]);
  } finally {
    await app.unmount();
  }
});

test("floor search Escape returns focus to its launcher and failed reads do not show a calm message", async () => {
  window.sessionStorage.clear();
  model = { tables: [] };
  const app = await mount(WaiterTables);
  try {
    assert.match(
      app.element.querySelector("h1").textContent,
      /waiter.tables.emptySetup/,
    );
    await click(app.element.querySelector(".wt-search-trigger"));
    const search = app.element.querySelector(".wt-search input");
    assert.equal(document.activeElement, search);
    await act(async () => {
      search.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    assert.equal(app.element.querySelector(".wt-search input"), null);
    assert.equal(
      document.activeElement,
      app.element.querySelector(".wt-search-trigger"),
    );
    model.error = true;
    await app.render({});
    assert.equal(app.element.querySelector(".wt-now-calm"), null);
    assert.doesNotMatch(app.element.querySelector("h1").textContent, /nowCalm/);
    assert.ok(app.element.querySelector('[role="alert"]'));
  } finally {
    await app.unmount();
  }
});

test("detail items, money and primary action use the same selected operational snapshot", async () => {
  model = detailModel();
  const session = {
    ...model.session,
    orders: [
      {
        id: "fresh-order",
        status: "READY",
        items: [
          {
            id: "fresh-item",
            status: "READY",
            quantity: 1,
            totalCents: 2000,
            product: { name: "Fresh item" },
          },
        ],
      },
    ],
    bill: { ...model.bill, totalCents: 2000, paidCents: 2000, status: "PAID" },
  };
  model.operationalTable = {
    ...model.tables[0],
    sessions: [session],
    resolution: {
      label: "Ready snapshot",
      tone: "occupied",
      severity: 2,
      evidence: ["Fresh snapshot reason"],
      primaryAction: {
        kind: "deliver",
        label: "Deliver fresh item",
        allowed: true,
      },
    },
  };
  const app = await mount(WaiterTableDetail);
  try {
    assert.match(
      app.element.querySelector(".wt-order-items-panel").textContent,
      /Fresh item/,
    );
    assert.match(
      app.element.querySelector(".wt-summary").textContent,
      /money:2000/,
    );
    assert.doesNotMatch(
      app.element.querySelector(".wt-summary").textContent,
      /money:10000|money:4000/,
    );
    assert.equal(
      app.element.querySelector(".wt-primary-cta").textContent,
      "Deliver fresh item",
    );
    assert.match(
      app.element.querySelector(".wt-now-action-copy").textContent,
      /Fresh snapshot reason/,
    );
  } finally {
    await app.unmount();
  }
});

test("session history never invents a bill request time and finds the first valid order time", async () => {
  model = detailModel({
    session: {
      orders: [
        {
          id: "latest",
          status: "DELIVERED",
          createdAt: "2026-09-13T12:20:00Z",
          items: [],
        },
        { id: "invalid", status: "DELIVERED", createdAt: "invalid", items: [] },
        {
          id: "first",
          status: "DELIVERED",
          createdAt: "2026-09-13T12:05:00Z",
          items: [],
        },
      ],
    },
  });
  const app = await mount(WaiterTableDetail);
  try {
    let rows = app.element.querySelectorAll(".wt-timeline-row");
    assert.match(rows[1].textContent, /12:05:00Z/);
    assert.doesNotMatch(rows[1].textContent, /12:20:00Z|invalid/);
    assert.match(rows[3].textContent, /billStatus.requested/);
    assert.doesNotMatch(rows[3].textContent, /13:20:00Z/);
    assert.equal(rows[3].classList.contains("is-done"), true);
    model.session.events = [
      {
        id: "request",
        type: "bill.payment_requested",
        createdAt: "2026-09-13T13:01:00Z",
      },
    ];
    await app.render({});
    rows = app.element.querySelectorAll(".wt-timeline-row");
    assert.match(rows[3].textContent, /13:01:00Z/);
    assert.doesNotMatch(rows[3].textContent, /13:20:00Z/);
  } finally {
    await app.unmount();
  }
});
