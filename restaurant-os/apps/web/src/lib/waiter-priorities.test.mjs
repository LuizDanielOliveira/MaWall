import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as readyToServe from "./ready-to-serve.js";
import { waiterReceiptBalance } from "./test-support/waiter-data-helpers.mjs";

// Execute the complete production module. Only rendering/transport/translation
// dependencies are substituted; no decision or comparator is copied here. The
// "ready to serve" rule is a decision, so the REAL shared module is handed in.
function load(options = {}) {
  const effects = [],
    ticks = [],
    queries = [];
  const auth = { token: "token", user: { id: "w1", permissions: ALL } };
  const dependencies = {
    react: {
      useState: (initial) => [
        typeof initial === "function" ? initial() : initial,
        (value) => ticks.push(value),
      ],
      useEffect: (effect) => effects.push(effect),
      useMemo: (factory) => factory(),
    },
    "@tanstack/react-query": {
      useQuery: (query) => {
        queries.push(query);
        return query;
      },
    },
    "../auth/use-auth": { useAuth: () => auth },
    "../lib/api": { api: { tables: async () => [] } },
    "../ui/formatters": {
      formatCurrency: (value) => `money:${value}`,
      getActiveFormatting: () => ({ locale: "pt-BR" }),
      minutesSince: (value) =>
        Math.max(0, Math.floor((NOW - Date.parse(value)) / 60000)),
    },
    "../i18n": {
      default: {
        t: (key, args) => (args ? `${key}:${JSON.stringify(args)}` : key),
      },
    },
    "../lib/kitchen-production-status": {
      isActiveProductionTicket: (status) =>
        ["OPEN", "IN_PREPARATION", "READY"].includes(status),
    },
    "../lib/waiter-app-access": { canOperateFloorApp: () => false },
    "../lib/ready-to-serve.js": readyToServe,
    "./waiter-demo-data": {
      useWaiterDemo: () => ({ demoMode: Boolean(options.demo), tables: [] }),
    },
    "./waiter-receipts": { waiterReceiptBalance },
  };
  const source = readFileSync(
    new URL("../waiter/waiter-data.ts", import.meta.url),
    "utf8",
  );
  const js = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(js, {
    module,
    exports: module.exports,
    require: (name) => {
      if (!(name in dependencies))
        throw new Error(`Unstubbed dependency ${name}`);
      return dependencies[name];
    },
    Date,
    ...options.context,
  });
  return { ...module.exports, effects, ticks, queries, auth };
}

const NOW = Date.parse("2026-09-13T15:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * 60000).toISOString();
const ALL = [
  "table.view",
  "table.manage",
  "table.session.open",
  "table.session.close",
  "order.view",
  "order.create",
  "order.item.add",
  "bill.view",
  "bill.close",
  "bill.payment.register",
];
const data = load();
test("free consumption still needs cashier review, while drafts and cancelled items do not count as sent consumption", () => {
  assert.equal(data.hasWaiterConsumption({ items: [{ totalCents: 0 }] }), true);
  assert.equal(
    data.hasWaiterConsumption({ items: [] }, [
      { status: "DELIVERED", items: [{ status: "DELIVERED" }] },
    ]),
    true,
  );
  assert.equal(
    data.hasWaiterConsumption({ items: [] }, [
      { status: "DRAFT", items: [{ status: "DRAFT" }] },
    ]),
    false,
  );
  assert.equal(
    data.hasWaiterConsumption({ items: [] }, [
      { status: "CANCELLED", items: [{ status: "DELIVERED" }] },
    ]),
    false,
  );
  assert.equal(
    data.hasWaiterConsumption({ items: [] }, [
      { status: "SENT", items: [{ status: "CANCELLED" }] },
    ]),
    false,
  );
  assert.equal(data.hasWaiterConsumption({ items: [] }, []), false);
});
const plain = (value) => JSON.parse(JSON.stringify(value));
const order = (id, status, age = 30, overrides = {}) => ({
  id,
  status,
  createdAt: ago(age),
  sentAt: ago(age),
  items: [],
  kitchenTickets: [],
  ...overrides,
});
const ready = (id = "ready", age = 3) =>
  order(id, "READY", 120, {
    items: [
      { id: `${id}-item`, quantity: 1, status: "READY", readyAt: ago(age) },
    ],
    kitchenTickets: [
      {
        id: `${id}-ticket`,
        status: "READY",
        createdAt: ago(90),
        readyAt: ago(age),
      },
    ],
  });
function table(id = "t1", overrides = {}, session = {}) {
  return {
    id,
    tenantId: "tenant-1",
    branchId: "branch-1",
    code: id,
    status: "OCCUPIED",
    currentSessionId: `s-${id}`,
    updatedAt: ago(90),
    sessions: [
      {
        id: `s-${id}`,
        status: "OPEN",
        openedAt: ago(120),
        waiterId: "w1",
        bill: null,
        orders: [],
        ...session,
      },
    ],
    ...overrides,
  };
}
const queue = (tables, permissions = ALL, now = NOW) =>
  data.prioritiesFromTables(tables, "w1", false, permissions, now);
const paid = {
  id: "bill",
  status: "CLOSED",
  totalCents: 4000,
  paidCents: 4000,
};
const requested = { ...paid, status: "PAYMENT_REQUESTED", paidCents: 0 };
const detailOf = (subject, changes = {}) => ({
  ...subject.sessions[0],
  tenantId: subject.tenantId,
  branchId: subject.branchId,
  tableId: subject.id,
  ...changes,
});
const billOf = (subject, changes = {}) => ({
  ...paid,
  tenantId: subject.tenantId,
  branchId: subject.branchId,
  tableSessionId: subject.currentSessionId,
  ...changes,
});

test("newer valid session detail feeds displayed work and the same actionable resolver without mutating caches", () => {
  const subject = table("t", {}, { orders: [order("old", "SENT")] });
  const original = plain(subject);
  const detail = detailOf(subject, { orders: [ready()], bill: paid });
  const selected = data.waiterOperationalTable({
    table: subject,
    tablesUpdatedAt: 10,
    detail,
    detailUpdatedAt: 20,
  });
  assert.equal(data.openSessionOf(selected).orders, detail.orders);
  assert.equal(data.resolveWaiterTable(selected, ALL, NOW).state, "ready");
  assert.equal(
    queue([selected]).find((row) => row.state === "paid").action.blockedReason,
    "production",
  );
  assert.deepEqual(plain(subject), original);
});

test("a newer compact receipt wins over older detail and older standalone bill", () => {
  const subject = table("t", {}, { orders: [order("draft", "DRAFT")] });
  const selected = data.waiterOperationalTable({
    table: subject,
    tablesUpdatedAt: 30,
    detail: detailOf(subject, { orders: [ready()] }),
    detailUpdatedAt: 20,
    bill: billOf(subject),
    billUpdatedAt: 25,
  });
  assert.equal(selected, subject);
  assert.equal(data.resolveWaiterTable(selected, ALL, NOW).state, "draft");
});

test("late detail and bill from the previous session cannot attach to the new table session", () => {
  const previous = table("t");
  const current = table(
    "t",
    { currentSessionId: "s-new" },
    { id: "s-new", orders: [order("draft", "DRAFT")] },
  );
  const selected = data.waiterOperationalTable({
    table: current,
    tablesUpdatedAt: 10,
    detail: detailOf(previous, { orders: [ready()] }),
    detailUpdatedAt: 100,
    bill: billOf(previous),
    billUpdatedAt: 200,
  });
  assert.equal(selected, current);
  assert.equal(data.openSessionOf(selected).id, "s-new");
  assert.equal(data.openSessionOf(selected).bill, null);
});

test("identity checks reject another table, tenant or branch even if local receipt is newest", () => {
  const subject = table("t");
  for (const changes of [
    { tableId: "other" },
    { tenantId: "other" },
    { branchId: "other" },
  ]) {
    assert.equal(
      data.waiterOperationalTable({
        table: subject,
        tablesUpdatedAt: 10,
        detail: detailOf(subject, changes),
        detailUpdatedAt: 20,
      }),
      subject,
    );
  }
  for (const changes of [
    { tableSessionId: "other" },
    { tenantId: "other" },
    { branchId: "other" },
  ]) {
    assert.equal(
      data.waiterOperationalTable({
        table: subject,
        tablesUpdatedAt: 10,
        bill: billOf(subject, changes),
        billUpdatedAt: 20,
      }),
      subject,
    );
  }
});

test("newest standalone bill can update the matching open session without reverting current orders", () => {
  const subject = table("t");
  const detail = detailOf(subject, { orders: [ready()], bill: requested });
  const bill = billOf(subject);
  const selected = data.waiterOperationalTable({
    table: subject,
    tablesUpdatedAt: 10,
    detail,
    detailUpdatedAt: 20,
    bill,
    billUpdatedAt: 30,
  });
  assert.equal(data.openSessionOf(selected).orders, detail.orders);
  assert.equal(data.openSessionOf(selected).bill, bill);
  const rows = queue([selected]);
  assert.ok(rows.some((row) => row.state === "paid"));
  assert.ok(rows.every((row) => row.state !== "payment"));
});

test("new terminal detail invalidates stale open table actions and later bill cannot reopen it", () => {
  for (const status of ["CLOSED", "CANCELLED"]) {
    const subject = table("t");
    const selected = data.waiterOperationalTable({
      table: subject,
      tablesUpdatedAt: 10,
      detail: detailOf(subject, { status, closedAt: ago(1) }),
      detailUpdatedAt: 20,
      bill: billOf(subject),
      billUpdatedAt: 30,
    });
    assert.equal(selected.currentSessionId, subject.currentSessionId);
    assert.equal(selected.status, subject.status);
    assert.equal(selected.sessions[0].status, status);
    assert.equal(data.openSessionOf(selected), null);
    assert.equal(data.resolveWaiterTable(selected, ALL, NOW).actionable, false);
  }
});

test("missing fields or unreceived query data never become an invented empty order or zero-value bill", () => {
  const subject = table(
    "t",
    {},
    { orders: [order("draft", "DRAFT")], bill: requested },
  );
  const unreceived = data.waiterOperationalTable({
    table: subject,
    tablesUpdatedAt: 10,
    detail: detailOf(subject),
    bill: null,
  });
  assert.equal(unreceived, subject);
  const incomplete = data.waiterOperationalTable({
    table: subject,
    tablesUpdatedAt: 10,
    detail: detailOf(subject, { orders: undefined, bill: undefined }),
    detailUpdatedAt: 20,
  });
  assert.equal(data.openSessionOf(incomplete).orders, undefined);
  assert.equal(data.openSessionOf(incomplete).bill, undefined);
  assert.equal(data.resolveWaiterTable(incomplete, ALL, NOW).actionable, false);
});

test("same table retains ready, call and payment as three independent stable needs", () => {
  const subject = table(
    "t1",
    { status: "WAITING_SERVICE" },
    { orders: [ready()], bill: requested },
  );
  const rows = queue([subject]);
  assert.deepEqual(plain(rows.map((row) => row.state).sort()), [
    "call",
    "payment",
    "ready",
  ]);
  assert.equal(new Set(rows.map((row) => row.id)).size, 3);
  assert.equal(
    rows.find((row) => row.state === "call").action.href,
    "/tables/t1?need=call",
  );
  assert.equal(
    rows.find((row) => row.state === "payment").action.href,
    "/tables/t1/checkout",
  );
  assert.equal(data.resolveWaiterTable(subject, ALL, NOW).state, "ready");
  // Pronto tem tom proprio (24/09/2026): a lista de mesas do garcom pinta com
  // `--ros-table-ready`, nao mais com o azul de "Em preparo".
  assert.equal(data.resolveWaiterTable(subject, ALL, NOW).tone, "ready");
});

test("mixed ready and preparation remain visible while a paid close stays blocked", () => {
  const subject = table(
    "t1",
    {},
    {
      bill: paid,
      orders: [
        ready(),
        order("prep", "IN_PREPARATION", 18, {
          kitchenTickets: [
            { id: "prep-t", status: "OPEN", createdAt: ago(18) },
          ],
        }),
      ],
    },
  );
  const rows = queue([subject]);
  assert.deepEqual(plain(rows.map((row) => row.state).sort()), [
    "paid",
    "production",
    "ready",
  ]);
  const finish = rows.find((row) => row.state === "paid");
  assert.equal(finish.action.allowed, false);
  assert.equal(finish.action.blockedReason, "production");
  assert.match(
    data.waiterActionDenialReason(finish.action),
    /blocked.production/,
  );
  assert.equal(
    data.resolveWaiterTable(subject, ALL, NOW).primaryAction.kind,
    "deliver",
  );
});

test("paid plus draft offers the executable draft, preserving blocked close and reason", () => {
  const subject = table(
    "t1",
    {},
    { bill: paid, orders: [order("draft", "DRAFT", 5)] },
  );
  assert.equal(
    data.resolveWaiterTable(subject, ALL, NOW).primaryAction.kind,
    "continue-order",
  );
  const finish = queue([subject]).find((row) => row.state === "paid");
  assert.equal(finish.action.blockedReason, "draft");
  assert.equal(finish.actionable, false);
  subject.sessions[0].orders = [];
  assert.equal(
    data.resolveWaiterTable(subject, ALL, NOW).primaryAction.kind,
    "finish",
  );
  assert.equal(
    data.resolveWaiterTable(subject, ALL, NOW).primaryAction.allowed,
    true,
  );
});

test("only persisted PAID/CLOSED state represents settlement, including zero-value closed bills", () => {
  const closed = table(
    "t",
    {},
    { bill: { ...paid, status: "CLOSED", totalCents: 0, paidCents: 0 } },
  );
  assert.equal(
    data.resolveWaiterTable(
      closed,
      ALL.filter((p) => p !== "bill.close"),
      NOW,
    ).primaryAction.allowed,
    true,
  );
  const cancelled = table(
    "c",
    {},
    {
      bill: { ...paid, status: "CANCELLED" },
      orders: [order("done", "DELIVERED")],
    },
  );
  assert.ok(queue([cancelled]).every((row) => row.state !== "paid"));
});

test("ready and cashier payment remain observations when the waiter cannot deliver", () => {
  const permissions = ALL.filter((p) => p !== "table.manage");
  const subject = table("t", {}, { bill: requested, orders: [ready()] });
  const observation = queue([subject], permissions).find(
    (row) => row.state === "ready",
  );
  assert.equal(observation.actionable, false);
  assert.equal(observation.action.allowed, true);
  assert.ok(
    observation.evidence.some((entry) => entry.includes("tableManage")),
  );
  assert.equal(
    data.resolveWaiterTable(subject, permissions, NOW).primaryAction.kind,
    "follow",
  );
  assert.equal(
    queue([subject], permissions).find((row) => row.state === "payment")
      .actionable,
    false,
  );
});

test("missing permissions never authorize and bill.view is required for payment navigation", () => {
  const subject = table(
    "t",
    { status: "WAITING_PAYMENT" },
    { bill: requested },
  );
  assert.equal(
    data.resolveWaiterTable(subject, undefined, NOW).primaryAction.allowed,
    false,
  );
  assert.equal(
    data.resolveWaiterTable(
      subject,
      ALL.filter((p) => p !== "bill.view"),
      NOW,
    ).primaryAction.allowed,
    false,
  );
  assert.equal(
    data.resolveWaiterTable(subject, new Set(ALL), NOW).primaryAction.allowed,
    true,
  );
  delete subject.sessions[0].bill;
  const hidden = data.resolveWaiterTable(
    subject,
    ALL.filter((p) => p !== "bill.view"),
    NOW,
  );
  assert.match(hidden.evidence[0], /billHidden/);
  assert.doesNotMatch(hidden.evidence[0], /noBill/);
});

test("ready clock uses the oldest currently ready event, independent of order array and creation age", () => {
  const first = ready("old", 9),
    second = ready("new", 2);
  first.createdAt = ago(10);
  second.createdAt = ago(300);
  const subject = table("t", {}, { orders: [second, first] });
  const resolved = data.resolveWaiterTable(subject, ALL, NOW);
  assert.equal(resolved.waitMinutes, 9);
  assert.equal(resolved.waitBasis, "event");
  assert.equal(resolved.eventTime, ago(9));
  subject.sessions[0].orders.reverse();
  assert.deepEqual(
    plain(data.resolveWaiterTable(subject, ALL, NOW)),
    plain(resolved),
  );
});

test("delivery removes its old ready timestamp from the remaining wait clock", () => {
  const delivered = ready("done", 80);
  delivered.status = "DELIVERED";
  delivered.items[0].status = "DELIVERED";
  delivered.kitchenTickets[0].status = "DELIVERED";
  const subject = table("t", {}, { orders: [delivered, ready("current", 2)] });
  assert.equal(data.resolveWaiterTable(subject, ALL, NOW).waitMinutes, 2);
});

test("legacy missing/invalid/future ready timestamps stay unknown rather than borrowing order age", () => {
  for (const bad of [
    undefined,
    null,
    "invalid",
    ago(-5),
    "2026-09-13T10:00:00",
  ]) {
    const item = ready();
    item.items[0].readyAt = bad;
    item.kitchenTickets[0].readyAt = bad;
    const resolved = data.resolveWaiterTable(
      table("t", {}, { orders: [item] }),
      ALL,
      NOW,
    );
    assert.equal(resolved.waitBasis, "unknown");
    assert.equal(resolved.waitMinutes, 0);
    assert.equal(resolved.eventTime, null);
    assert.match(data.waiterWaitLabel(resolved), /waitUnknown/);
  }
});

test("payment/call/cleaning do not invent wait from table update or session opening", () => {
  const subject = table(
    "t",
    { status: "WAITING_SERVICE", updatedAt: ago(500) },
    { bill: requested },
  );
  assert.ok(queue([subject]).every((row) => row.waitBasis === "unknown"));
  const clean = data.resolveWaiterTable(
    table("d", { status: "DIRTY", sessions: [], currentSessionId: null }),
    ALL,
    NOW,
  );
  assert.equal(clean.waitBasis, "unknown");
});

test("production clock starts at ticket creation or actual sentAt, and draft uses earliest draft", () => {
  const subject = table(
    "t",
    {},
    {
      orders: [
        order("new", "DRAFT", 2),
        order("old", "DRAFT", 20),
        order("sent", "SENT", 100, { sentAt: ago(3) }),
      ],
    },
  );
  const rows = queue([subject]);
  assert.equal(rows.find((row) => row.state === "draft").waitMinutes, 20);
  assert.equal(rows.find((row) => row.state === "production").waitMinutes, 3);
});

test("aging lets an old actionable draft pass newly arriving calls without faking an SLA", () => {
  const draft = table("draft", {}, { orders: [order("draft", "DRAFT", 200)] });
  const call = table("call", { status: "WAITING_SERVICE" });
  const rows = queue([call, draft]);
  assert.equal(rows[0].state, "draft");
  assert.ok(rows[0].rankScore > rows[1].rankScore);
  assert.equal(rows[1].waitBasis, "unknown");
});

test("same input time yields deterministic queue across table permutations and duplicate table codes", () => {
  const a = table("a", { code: "01" }, { orders: [ready()] });
  const b = table("b", { code: "01" }, { orders: [ready()] });
  assert.deepEqual(plain(queue([a, b])), plain(queue([b, a])));
  assert.equal(queue([b, a])[0].id, "a:ready");
});

test("advancing now updates elapsed labels and ranking with the same cached table reference", () => {
  const subject = table("t", {}, { orders: [ready()] });
  assert.equal(queue([subject], ALL, NOW)[0].waitMinutes, 3);
  assert.equal(queue([subject], ALL, NOW + 120000)[0].waitMinutes, 5);
});

test("mine includes shared unassigned floor tasks but excludes another waiter's active calls", () => {
  const own = table("own", { status: "WAITING_SERVICE" });
  const other = table(
    "other",
    { status: "WAITING_SERVICE" },
    { waiterId: "w2" },
  );
  const unassigned = table(
    "unassigned",
    { status: "WAITING_SERVICE" },
    { waiterId: null },
  );
  const dirty = table("dirty", {
    status: "DIRTY",
    currentSessionId: null,
    sessions: [],
  });
  const sharedCall = table("shared", {
    status: "WAITING_SERVICE",
    currentSessionId: null,
    sessions: [],
  });
  const rows = data.prioritiesFromTables(
    [other, dirty, own, sharedCall, unassigned],
    "w1",
    true,
    ALL,
    NOW,
  );
  assert.deepEqual(plain(rows.map((row) => row.tableId).sort()), [
    "dirty",
    "own",
    "shared",
  ]);
  assert.ok(
    data.prioritiesFromTables([other], null, true, ALL, NOW).length === 0,
  );
  assert.ok(
    data.prioritiesFromTables([other], "w1", false, ALL, NOW).length > 0,
  );
});

test("current session identity and incomplete orders never become a guessed open/clean/finish command", () => {
  for (const subject of [
    table("t", { currentSessionId: "another" }),
    table("t", { currentSessionId: null }),
    table("t", {}, { bill: paid, orders: undefined }),
    table("t", {
      sessions: [table().sessions[0], { ...table().sessions[0], id: "extra" }],
    }),
  ]) {
    const resolved = data.resolveWaiterTable(subject, ALL, NOW);
    assert.equal(resolved.actionable, false);
    assert.equal(resolved.primaryAction.kind, "inspect");
    assert.equal(resolved.severity, 3);
  }
});

test("dirty/open-session conflict is an incident; closed session enters cleaning, then opening", () => {
  const subject = table("t", { status: "DIRTY" });
  assert.equal(
    data.resolveWaiterTable(subject, ALL, NOW).primaryAction.kind,
    "inspect",
  );
  subject.sessions[0].status = "CLOSED";
  subject.currentSessionId = null;
  assert.equal(
    data.resolveWaiterTable(subject, ALL, NOW).primaryAction.kind,
    "clean",
  );
  subject.status = "AVAILABLE";
  assert.equal(
    data.resolveWaiterTable(subject, ALL, NOW).primaryAction.kind,
    "open",
  );
});

test("cancelled order with active ticket still blocks closure as the backend requires", () => {
  const cancelled = ready();
  cancelled.status = "CANCELLED";
  const subject = table("t", {}, { bill: paid, orders: [cancelled] });
  assert.equal(data.tableHasPendingProduction(subject), true);
  const rows = queue([subject]);
  assert.ok(rows.every((row) => row.state !== "ready"));
  assert.equal(
    rows.find((row) => row.state === "paid").action.blockedReason,
    "production",
  );
});

test("delivered details override stale READY/SENT aggregates and do not create false closing blockers", () => {
  for (const status of ["READY", "PARTIALLY_READY", "SENT", "IN_PREPARATION"]) {
    const completed = ready();
    completed.status = status;
    completed.items[0].status = "DELIVERED";
    completed.kitchenTickets[0].status = "DELIVERED";
    const subject = table("t", {}, { bill: paid, orders: [completed] });
    const rows = queue([subject]);
    assert.deepEqual(plain(rows.map((row) => row.state)), ["paid"]);
    assert.equal(rows[0].action.allowed, true);
  }
});

test("an aggregate without a deliverable ticket is visible but does not invent a server close dependency", () => {
  const subject = table(
    "t",
    {},
    { bill: paid, orders: [order("legacy", "READY")] },
  );
  const rows = queue([subject]);
  assert.equal(rows.find((row) => row.state === "ready").actionable, false);
  assert.equal(rows.find((row) => row.state === "paid").action.allowed, true);
});

test("draft routing preserves send-only and cancel-only workflows without granting add-item permission", () => {
  const subject = table("t", {}, { orders: [order("draft", "DRAFT")] });
  for (const permission of ["order.send_to_kitchen", "order.item.cancel"]) {
    const resolution = data.resolveWaiterTable(
      subject,
      ["table.view", permission],
      NOW,
    );
    assert.equal(resolution.primaryAction.kind, "continue-order");
    assert.equal(resolution.primaryAction.requiredPermission, permission);
    assert.equal(resolution.actionable, true);
  }
  assert.equal(
    data.resolveWaiterTable(subject, ["table.view"], NOW).actionable,
    false,
  );
});

test("production can be inspected with the actual table-view permission", () => {
  const subject = table("t", {}, { orders: [order("prep", "SENT")] });
  const resolution = data.resolveWaiterTable(
    subject,
    ["table.view", "table.manage"],
    NOW,
  );
  assert.equal(resolution.primaryAction.kind, "follow");
  assert.equal(resolution.primaryAction.allowed, true);
  assert.equal(resolution.actionable, false);
});

test("confidence percentages are absent and session age is explicitly distinguished", () => {
  const resolved = data.resolveWaiterTable(table(), ALL, NOW);
  assert.equal("confidence" in resolved, false);
  assert.equal(resolved.waitBasis, "session");
  assert.match(data.waiterWaitLabel(resolved), /sessionAge/);
  assert.ok(queue([table()]).every((row) => !("confidence" in row)));
});

test("clock pauses while hidden, resumes immediately and cleans up without queries", () => {
  const intervals = new Map(),
    events = new Map();
  let sequence = 0,
    time = NOW;
  const document = {
    visibilityState: "visible",
    addEventListener: (name, cb) => events.set(name, cb),
    removeEventListener: (name) => events.delete(name),
  };
  const model = load({
    context: {
      Date: class extends Date {
        static now() {
          return time;
        }
      },
      document,
      window: {
        setInterval: (cb) => {
          const id = ++sequence;
          intervals.set(id, cb);
          return id;
        },
        clearInterval: (id) => intervals.delete(id),
      },
    },
  });
  assert.equal(model.useWaiterClock(), NOW);
  const dispose = model.effects[0]();
  assert.equal(intervals.size, 1);
  time += 30000;
  [...intervals.values()][0]();
  assert.equal(model.ticks.at(-1), time);
  document.visibilityState = "hidden";
  events.get("visibilitychange")();
  assert.equal(intervals.size, 0);
  time += 180000;
  document.visibilityState = "visible";
  events.get("visibilitychange")();
  assert.equal(model.ticks.at(-1), time);
  assert.equal(model.queries.length, 0);
  dispose();
  assert.equal(intervals.size, 0);
  assert.equal(events.size, 0);
});

test("missed realtime has a visible-only table refresh fallback, while demo stays isolated", () => {
  const live = load().useWaiterTables();
  assert.deepEqual(plain(live.queryKey), ["tables"]);
  assert.equal(live.refetchInterval, 30000);
  assert.equal(live.refetchIntervalInBackground, false);
  assert.equal(live.refetchOnReconnect, true);
  const demo = load({ demo: true }).useWaiterTables();
  assert.equal(demo.refetchInterval, false);
  assert.equal(demo.queryKey[0], "waiter-demo");
});

test("a PAID bill still belongs to cashier completion; waiter only follows its status", () => {
  const subject = table(
    "paid-awaiting-cashier",
    {},
    { bill: { ...paid, status: "PAID" }, orders: [] },
  );
  const action = data.resolveWaiterTable(subject, ALL, NOW).primaryAction;
  assert.equal(action.kind, "bill-summary");
  assert.equal(action.href, "/tables/paid-awaiting-cashier/checkout");
  assert.equal(action.allowed, true);
  assert.equal(action.requiredPermission, "bill.view");
  assert.equal(data.resolveWaiterTable(subject, ALL, NOW).actionable, false);
  assert.match(queue([subject])[0].evidence.join(" "), /handoff.paidBody/);
});

test("fully declared balance is awaiting cashier review, never a fresh collection instruction", () => {
  const subject = table(
    "review",
    { status: "WAITING_PAYMENT" },
    {
      bill: {
        ...requested,
        receiptDeclarations: [
          {
            id: "receipt",
            version: 1,
            status: "PENDING_REVIEW",
            amountCents: 4000,
          },
        ],
      },
    },
  );
  const pending = queue([subject]).find((row) => row.state === "payment");
  assert.match(pending.detail, /receipt\.pendingDetail/);
  assert.match(pending.detail, /money:4000/);
  assert.doesNotMatch(
    pending.detail,
    /priorities\.paymentDetail|heroRemaining/,
  );
  assert.equal(pending.action.kind, "bill-summary");
  assert.equal(pending.actionable, false);
  assert.equal(pending.action.href, "/tables/review/checkout");
});

test("missing declaration projection directs checking the bill without assuming money remains to collect", () => {
  const subject = table(
    "unknown",
    { status: "WAITING_PAYMENT" },
    { bill: requested },
  );
  const pending = queue([subject]).find((row) => row.state === "payment");
  assert.match(pending.detail, /receipt\.unknown/);
  assert.doesNotMatch(pending.detail, /money:4000|paymentDetail/);
  assert.equal(pending.action.href, "/tables/unknown/checkout");
});
