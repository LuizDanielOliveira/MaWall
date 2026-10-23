import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
HTMLElement.prototype.getClientRects = function () {
  return [{ width: 100, height: 44 }];
};
HTMLElement.prototype.scrollTo = function () {};
globalThis.getComputedStyle = (element) =>
  new Proxy(window.getComputedStyle(element), {
    get: (target, key) =>
      key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
  });
const t = (key, options) =>
  typeof options === "object" && options.count !== undefined
    ? `${key}:${options.count}`
    : key;
test("evidence labels and explicit dates are readable without changing server values", () => {
  const { evidenceLabel, evidenceValue } = loadComponent(
    "components/alerts/alerts-evidence.ts",
  );
  const translations = {
    "alerts.evidence.currentStock": "Saldo atual",
    "alerts.evidence.updatedAt": "Atualizado em",
    "alerts.evidenceValues.yes": "Sim",
  };
  const translate = (key, fallback) => translations[key] ?? fallback ?? key;
  const date = "2026-10-23T16:30:00.000Z";
  const formattedDates = [];
  const formatDate = (value) => {
    formattedDates.push(value);
    return "23/10/2026, 13:30";
  };
  const payload = Object.freeze({ currentStock: 12, updatedAt: date });
  assert.equal(evidenceLabel("currentStock", translate), "Saldo atual");
  assert.equal(evidenceLabel("newField_name", translate), "New Field name");
  assert.equal(
    evidenceValue(payload, translate, formatDate),
    "Saldo atual: 12 · Atualizado em: 23/10/2026, 13:30",
  );
  assert.equal(
    evidenceValue("2026-99-99T16:30:00Z", translate, formatDate),
    "2026-99-99T16:30:00Z",
  );
  assert.equal(
    evidenceValue("2026-10-23", translate, formatDate),
    "2026-10-23",
  );
  assert.equal(evidenceValue(true, translate, formatDate), "Sim");
  assert.deepEqual(formattedDates, [date]);
  assert.equal(payload.updatedAt, date);
});
function alert(index, extra = {}) {
  return {
    id: `a-${index}`,
    title: `Incident ${String(index).padStart(3, "0")}`,
    message: `Evidence ${index}`,
    type: `TYPE_${index}`,
    severity: index < 2 ? "CRITICAL" : "WARNING",
    module: "SYSTEM",
    status: "OPEN",
    entity: null,
    entityId: null,
    metadata: null,
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    assignedTo: null,
    assignedAt: null,
    acknowledgedAt: null,
    acknowledgedBy: null,
    resolvedAt: null,
    snoozedUntil: null,
    note: null,
    target: {
      section: "inventory",
      entity: null,
      entityId: null,
      label: "Open source",
    },
    ...extra,
  };
}
async function setup({
  rows = Array.from({ length: 93 }, (_, index) => alert(index)),
  mobile = false,
  noteFails = false,
  ackWait = null,
  onNavigate = () => {},
} = {}) {
  const mediaListeners = new Set();
  const media = {
    matches: mobile,
    addEventListener(_type, callback) {
      mediaListeners.add(callback);
    },
    removeEventListener(_type, callback) {
      mediaListeners.delete(callback);
    },
  };
  window.matchMedia = () => media;
  const calls = [],
    toasts = [];
  const api = {
    operationalAlerts: async (_token, query) =>
      query.status === "RESOLVED" ? [] : rows,
    alertContext: async (_token, id) => ({
      alert: rows.find((row) => row.id === id),
      conditionActive: true,
      target: rows.find((row) => row.id === id).target,
      message: "Current server evidence",
      details: Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [`fact${i}`, i]),
      ),
    }),
    alertAssignableUsers: async () => [{ id: "u-1", name: "Operator" }],
    noteAlert: async (_token, id, note) => {
      calls.push(["note", id, note]);
      if (noteFails) throw new Error("offline");
      return { ...rows.find((row) => row.id === id), note };
    },
    acknowledgeAlert: async (_token, id) => {
      calls.push(["ack", id]);
      if (ackWait) await ackWait.promise;
      return rows.find((row) => row.id === id);
    },
    resolveAlert: async (_token, id) => {
      calls.push(["resolve", id]);
      return { resolved: false };
    },
    payments: {
      redriveRefundDeadLetter: async (_token, id, payload) => {
        calls.push(["refund", id, payload]);
        return {};
      },
    },
  };
  const { AlertsCenter } = loadComponent("components/alerts/AlertsCenter.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../auth/use-auth": {
      useAuth: () => ({
        user: { id: "u-1", permissions: ["bill.payment.reverse"] },
      }),
    },
    "../../lib/api": { api, ApiError: class extends Error {} },
    "../../realtime/use-realtime": { useRealtime: () => ({ connected: true }) },
    "../../ui/components": {
      useToast: () => ({
        success: (value) => toasts.push(["success", value]),
        danger: (value) => toasts.push(["danger", value]),
      }),
    },
    "../../ui/formatters": {
      formatDateTime: String,
      formatMoney: String,
      formatTime: String,
      formatAge: () => "1min",
      minutesSince: () => 1,
    },
    "../remote-data/RemoteDataBoundary": {
      RemoteDataBoundary: ({ children }) => children,
    },
    "../remote-data/use-online-status": { useOnlineStatus: () => true },
  });
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const props = {
    token: "test",
    canView: true,
    canManage: true,
    canViewShift: false,
    onNavigate,
  };
  const view = await mount(AlertsCenter, props, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelector(".atw-card"));
  return {
    ...view,
    client,
    calls,
    toasts,
    props,
    async resize(matches) {
      await act(async () => {
        media.matches = matches;
        for (const callback of mediaListeners) callback();
      });
      await act(
        async () =>
          new Promise((resolve) => window.requestAnimationFrame(resolve)),
      );
    },
    async unmount() {
      await view.unmount();
      client.clear();
    },
  };
}
const buttonWith = (selector, text) =>
  [...document.querySelectorAll(selector)].find((button) =>
    button.textContent.includes(text),
  );

test("large incident queue is bounded, searchable across pages and critical summary clears other filters", async () => {
  const view = await setup();
  try {
    assert.equal(
      view.element.querySelectorAll(".atw-queue-scroll > .atw-card").length,
      30,
    );
    await click(
      view.element.querySelector('[aria-label="alerts.workspace.next"]'),
    );
    assert.equal(
      view.element.querySelector(".atw-card-title").textContent,
      "Incident 030",
    );
    await input(
      view.element.querySelector(".atw-search input"),
      "Incident 092",
    );
    assert.equal(view.element.querySelectorAll(".atw-card").length, 1);
    assert.equal(
      view.element.querySelector(".atw-card-title").textContent,
      "Incident 092",
    );
    await click(view.element.querySelector(".atw-metric.is-critical"));
    assert.equal(view.element.querySelectorAll(".atw-card").length, 2);
    assert.equal(view.element.querySelector(".atw-search input").value, "");
    await input(view.element.querySelector(".atw-search input"), "missing");
    assert.ok(
      view.element.textContent.includes("alerts.center.emptyFilterTitle"),
    );
    assert.ok(!view.element.textContent.includes("alerts.empty.clearTitle"));
    await click(view.element.querySelector(".atw-filters-trigger"));
    assert.ok(document.querySelector(".atw-filters-layer"));
    assert.equal(
      document.querySelectorAll(".atw-filters-layer .atw-filter-group").length,
      4,
    );
  } finally {
    await view.unmount();
  }
});

test("mobile detail preserves note on refetch and error, guards close and restores queue focus", async () => {
  const rows = [alert(0)];
  const view = await setup({ rows, mobile: true, noteFails: true });
  try {
    const queue = view.element.querySelector(".atw-queue-scroll");
    queue.scrollTop = 125;
    const row = view.element.querySelector(".atw-card");
    row.focus();
    await click(row);
    await waitFor(() => document.querySelector(".atw-note-add"));
    assert.equal(
      document.querySelectorAll(".atw-evidence > div").length,
      12,
      "all evidence remains reachable",
    );
    await click(document.querySelector(".atw-note-add"));
    const field = document.querySelector(".atw-note-edit textarea");
    await input(field, "Operator draft");
    await act(async () =>
      view.client.setQueryData(
        ["operational-alerts", "control", "active"],
        [{ ...rows[0], note: "Remote note" }],
      ),
    );
    assert.equal(field.value, "Operator draft");
    await click(buttonWith(".atw-note-actions button", "common.save"));
    await waitFor(() => document.querySelector(".atw-action-error"));
    assert.equal(field.value, "Operator draft");
    const close = document.querySelector(".atw-detail-layer > header button");
    close.focus();
    await click(close);
    assert.ok(document.querySelector(".atw-discard-layer"));
    await click(buttonWith(".atw-discard-layer button", "keepEditing"));
    assert.equal(field.value, "Operator draft");
    await click(close);
    await click(
      buttonWith(".atw-discard-layer button", "alerts.workspace.discard"),
    );
    await waitFor(() => !document.querySelector(".atw-detail-layer"));
    assert.equal(document.activeElement, row);
    assert.equal(queue.scrollTop, 125);
  } finally {
    await view.unmount();
  }
});

test("bell focus protects the current note and only changes identity after discard", async () => {
  const rows = [alert(0), alert(1)];
  const view = await setup({ rows });
  try {
    await waitFor(() => document.querySelector(".atw-note-add"));
    await click(document.querySelector(".atw-note-add"));
    await input(
      document.querySelector(".atw-note-edit textarea"),
      "Keep this operator note",
    );
    await view.render({ ...view.props, focusedAlertId: "a-1" });
    assert.equal(
      document.querySelector(".atw-note-edit textarea").value,
      "Keep this operator note",
    );
    assert.ok(document.querySelector(".atw-discard-layer"));
    await act(async () =>
      view.client.setQueryData(
        ["operational-alerts", "control", "active"],
        [...rows],
      ),
    );
    assert.equal(document.querySelectorAll(".atw-discard-layer").length, 1);
    await click(buttonWith(".atw-discard-layer button", "keepEditing"));
    await view.render({ ...view.props, focusedAlertId: "a-1" });
    assert.equal(document.querySelector(".atw-discard-layer"), null);
    assert.equal(
      document.querySelector(".atw-note-edit textarea").value,
      "Keep this operator note",
    );
    await view.render({ ...view.props, focusedAlertId: null });
    await view.render({ ...view.props, focusedAlertId: "a-1" });
    await click(
      buttonWith(".atw-discard-layer button", "alerts.workspace.discard"),
    );
    await waitFor(() =>
      document
        .querySelector(".atw-ctx h3")
        ?.textContent.includes("Incident 001"),
    );
    assert.equal(document.querySelector(".atw-note-edit textarea"), null);
  } finally {
    await view.unmount();
  }
});

test("pending command is sent once and blocks modal dismissal", async () => {
  const ackWait = deferred();
  const view = await setup({ rows: [alert(0)], mobile: true, ackWait });
  try {
    await click(view.element.querySelector(".atw-card"));
    await waitFor(() => buttonWith(".atw-ctx-actions button", "acknowledge"));
    const ack = buttonWith(".atw-ctx-actions button", "acknowledge");
    await click(ack);
    await click(ack);
    assert.equal(view.calls.filter(([kind]) => kind === "ack").length, 1);
    await act(async () =>
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    assert.ok(document.querySelector(".atw-detail-layer"));
    assert.equal(
      document.querySelector(".atw-detail-layer > header button").disabled,
      true,
    );
    await act(async () => ackWait.resolve());
    await waitFor(
      () =>
        !document.querySelector(".atw-detail-layer > header button").disabled,
    );
  } finally {
    await view.unmount();
  }
});

test("resizing preserves the open draft, caret and detail scroll; global navigation requires discard", async () => {
  const view = await setup({ rows: [alert(0)] });
  try {
    await waitFor(() => document.querySelector(".atw-note-add"));
    await click(document.querySelector(".atw-note-add"));
    let field = document.querySelector(".atw-note-edit textarea");
    await input(field, "Draft across viewport sizes");
    field.focus();
    field.setSelectionRange(6, 12);
    document.querySelector(".atw-ctx-scroll").scrollTop = 320;
    await view.resize(true);
    field = document.querySelector(".atw-detail-layer .atw-note-edit textarea");
    assert.ok(field);
    assert.equal(field.value, "Draft across viewport sizes");
    assert.equal(document.activeElement, field);
    assert.equal(field.selectionStart, 6);
    assert.equal(field.selectionEnd, 12);
    assert.equal(document.querySelector(".atw-ctx-scroll").scrollTop, 320);
    await view.resize(false);
    field = document.querySelector(".atw-note-edit textarea");
    assert.equal(field.value, "Draft across viewport sizes");
    assert.equal(document.activeElement, field);
    assert.equal(document.querySelector(".atw-detail-layer"), null);
    let navigated = 0;
    const request = () =>
      window.dispatchEvent(
        new window.CustomEvent("restaurant-os:workspace-navigation-request", {
          cancelable: true,
          detail: {
            proceed: () => {
              navigated++;
            },
          },
        }),
      );
    await act(async () => {
      assert.equal(request(), false);
    });
    assert.equal(navigated, 0);
    await click(buttonWith(".atw-discard-layer button", "keepEditing"));
    assert.equal(field.value, "Draft across viewport sizes");
    await act(async () => {
      request();
    });
    await click(
      buttonWith(".atw-discard-layer button", "alerts.workspace.discard"),
    );
    assert.equal(navigated, 1);
    assert.equal(document.querySelector(".atw-note-edit"), null);
  } finally {
    await view.unmount();
  }
});

test("refund reason never follows another alert and changing identity requires explicit draft discard", async () => {
  const rows = [
    alert(0, { type: "PAYMENT_REFUND_DEAD_LETTER", entityId: "refund-0" }),
    alert(1, { type: "PAYMENT_REFUND_DEAD_LETTER", entityId: "refund-1" }),
  ];
  const view = await setup({ rows });
  try {
    await click(view.element.querySelector(".atw-card-head"));
    await click(view.element.querySelectorAll(".atw-group-item")[0]);
    await waitFor(() => document.querySelector(".atw-refund-trigger"));
    await click(buttonWith(".atw-refund-trigger", "redrive"));
    await input(
      document.querySelector(".atw-refund-form textarea"),
      "Reason for original refund",
    );
    await click(view.element.querySelectorAll(".atw-group-item")[1]);
    assert.ok(document.querySelector(".atw-discard-layer"));
    assert.equal(
      view.element.querySelector(".atw-ctx-head h3").textContent,
      "Incident 000",
    );
    await click(
      buttonWith(".atw-discard-layer button", "alerts.workspace.discard"),
    );
    await waitFor(
      () =>
        view.element.querySelector(".atw-ctx-head h3").textContent ===
        "Incident 001",
    );
    assert.equal(document.querySelector(".atw-refund-form"), null);
    await click(buttonWith(".atw-refund-trigger", "redrive"));
    assert.equal(document.querySelector(".atw-refund-form textarea").value, "");
    assert.equal(view.calls.filter(([kind]) => kind === "refund").length, 0);
  } finally {
    await view.unmount();
  }
});

test("confirmed alert target navigation passes the parent workspace guard exactly once", async () => {
  let navigated = 0;
  const view = await setup({
    rows: [alert(0)],
    onNavigate() {
      const event = new window.CustomEvent(
        "restaurant-os:workspace-navigation-request",
        {
          cancelable: true,
          detail: {
            proceed: () => {
              navigated++;
            },
          },
        },
      );
      if (window.dispatchEvent(event)) event.detail.proceed();
    },
  });
  try {
    await waitFor(() => document.querySelector(".atw-note-add"));
    await click(document.querySelector(".atw-note-add"));
    await input(
      document.querySelector(".atw-note-edit textarea"),
      "Guard the target navigation",
    );
    await click(document.querySelector("button.atw-ctx-primary"));
    assert.equal(navigated, 0);
    assert.equal(document.querySelectorAll(".atw-discard-layer").length, 1);
    await click(
      buttonWith(".atw-discard-layer button", "alerts.workspace.discard"),
    );
    assert.equal(navigated, 1);
    assert.equal(document.querySelector(".atw-discard-layer"), null);
  } finally {
    await view.unmount();
  }
});
