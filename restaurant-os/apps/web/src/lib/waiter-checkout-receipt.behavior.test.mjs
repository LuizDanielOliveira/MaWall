import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  useQuery,
} = require("@tanstack/react-query");
const clone = (value) => structuredClone(value);
const balance = (bill) =>
  bill ? Math.max(0, bill.totalCents - bill.paidCents) : 0;
const ALL = [
  "table.view",
  "bill.view",
  "bill.payment.register",
  "bill.close",
  "table.session.close",
];

async function setup({
  paid = false,
  permissions = ALL,
  closingStatus = "DIRTY",
  committedCloseError = false,
} = {}) {
  const calls = [],
    paths = [];
  const server = {
    bill: {
      id: "bill-1",
      tableSessionId: "session-1",
      status: paid ? "PAID" : "PAYMENT_REQUESTED",
      totalCents: 2000,
      paidCents: paid ? 2000 : 0,
      subtotalCents: 2000,
      serviceFeeCents: 0,
      discountCents: 0,
      payments: [],
      splits: [],
      items: [],
    },
    sessionStatus: "OPEN",
    tableStatus: "WAITING_PAYMENT",
  };
  const session = () => ({
    id: "session-1",
    tableId: "table-1",
    status: server.sessionStatus,
    partySize: 2,
    orders: [],
    bill: clone(server.bill),
    table: { id: "table-1", status: server.tableStatus },
  });
  const tables = () => [
    {
      id: "table-1",
      code: "01",
      status: server.tableStatus,
      currentSessionId: server.sessionStatus === "OPEN" ? "session-1" : null,
      sessions: server.sessionStatus === "OPEN" ? [session()] : [],
    },
  ];
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const api = {
    billBySession: async () => {
      calls.push("read-bill");
      return clone(server.bill);
    },
    bill: async () => clone(server.bill),
    tableSession: async () => {
      calls.push("read-session");
      return session();
    },
    closeBill: async () => {
      calls.push("close-bill");
      server.bill.status = "CLOSED";
      return clone(server.bill);
    },
    closeTableSession: async () => {
      calls.push("close-session");
      server.sessionStatus = "CLOSED";
      server.tableStatus = closingStatus;
      if (committedCloseError) throw new Error("Response lost after commit");
      return session();
    },
    registerBillPayment: async (_token, _id, payment) => {
      calls.push("register-payment");
      const applied = Math.min(payment.amountCents, balance(server.bill));
      server.bill.paidCents += applied;
      server.bill.status =
        balance(server.bill) === 0 ? "PAID" : "PARTIALLY_PAID";
      server.bill.payments.push({
        id: `payment-${server.bill.payments.length + 1}`,
        method: payment.method,
        amountCents: applied,
        tenderedCents: payment.amountCents,
        changeCents: payment.amountCents - applied,
        note: payment.note ?? null,
        billSplitId: payment.billSplitId ?? null,
      });
      return { bill: clone(server.bill), idempotencyKey: "intent-1" };
    },
    confirmBillPaymentIntent: async () => {},
  };
  const { WaiterCheckout } = loadComponent("waiter/routes/WaiterCheckout.tsx", {
    "react-i18next": {
      useTranslation: () => ({
        t: (key, args) => key + (args ? JSON.stringify(args) : ""),
      }),
    },
    "react-router-dom": {
      useParams: () => ({ tableId: "table-1" }),
      useNavigate: () => (path) => paths.push(path),
    },
    "../../auth/use-auth": {
      useAuth: () => ({
        token: "fixture",
        user: { id: "waiter", permissions },
      }),
    },
    "../../lib/api": { api, ApiError: class ApiError extends Error {} },
    "../../lib/haptics": { haptic() {} },
    "../../app/use-effective-feature-flags": {
      useEffectiveFeatureFlags: () => ({}),
    },
    "../../lib/use-operational-flags": {
      useOperationalFlags: () => ({ allowOverpayment: false }),
    },
    "../../lib/pix-online-capability.js": { canOfferPixOnline: () => false },
    "../../lib/point-terminal.js": {
      canOfferTerminalCharge: () => false,
      terminalChargeIsDead: () => false,
      terminalChargeIsLive: () => false,
      terminalChargeNeedsPoll: () => false,
    },
    "../../lib/payment-error-code": {
      isCashRegisterRequired: () => false,
      paymentErrorMessageName: () => null,
    },
    "../../ui/formatters": {
      MAX_MONEY_INPUT_CENTS: 1000000,
      formatCurrency: (cents) => (cents / 100).toFixed(2),
      moneyInputErrorKey: () => "invalid-amount",
      parseMoneyInput: (value) =>
        Number(value) > 0
          ? { ok: true, cents: Math.round(Number(value) * 100) }
          : { ok: false, code: "EMPTY" },
    },
    "../../ui/status": { paymentMethodLabel: { CASH: "Cash" } },
    "../waiter-demo-data": { useWaiterDemo: () => ({ demoMode: false }) },
    "../waiter-data": {
      billRemainingCents: balance,
      money: (cents) => `money:${cents}`,
      openSessionOf: (table) =>
        table.sessions?.find((row) => row.status === "OPEN") ?? null,
      useWaiterTables: () =>
        useQuery({
          queryKey: ["tables"],
          queryFn: tables,
          initialData: tables,
        }),
      useSessionDetail: (id) =>
        useQuery({
          queryKey: ["table-session-detail", id],
          enabled: Boolean(id),
          queryFn: session,
          initialData: id ? session : undefined,
        }),
      useBillBySession: (id) =>
        useQuery({
          queryKey: ["bill", "session", id],
          enabled: Boolean(id),
          queryFn: () => clone(server.bill),
          initialData: id ? () => clone(server.bill) : undefined,
        }),
    },
  });
  const view = await mount(WaiterCheckout, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    client,
    server,
    calls,
    paths,
    button: (key) =>
      [...view.element.querySelectorAll("button")].find((node) =>
        node.textContent.startsWith(`waiter.checkout.${key}`),
      ),
    async publishBill(changes) {
      Object.assign(server.bill, changes);
      await act(async () => {
        client.setQueryData(
          ["bill", "session", "session-1"],
          clone(server.bill),
        );
      });
    },
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("receipt retains its payment but shows the current bill balance after another operator settles", async () => {
  const view = await setup();
  try {
    await input(
      view.element.querySelector('[aria-label="waiter.checkout.amountTitle"]'),
      "10.00",
    );
    await click(view.button("register"));
    await waitFor(() => view.button("continuePayment"));
    assert.match(
      view.element.querySelector(".wt-payment-balance").textContent,
      /successRemainingmoney:1000/,
    );
    await view.publishBill({ paidCents: 2000, status: "PAID" });
    await waitFor(() => view.button("finishTable"));
    assert.match(
      view.element.querySelector(".wt-payment-balance").textContent,
      /appliedmoney:1000.*successRemainingmoney:0/,
    );
    assert.match(
      view.element.querySelector(".wt-payment-receipt").textContent,
      /money:1000/,
    );
    assert.equal(view.button("continuePayment"), undefined);
    assert.deepEqual(
      view.calls.filter((call) => call === "register-payment"),
      ["register-payment"],
    );
  } finally {
    await view.cleanup();
  }
});

test("new balance during close confirmation replaces it with explicit continue and reanchors payment", async () => {
  const view = await setup();
  try {
    await click(view.button("register"));
    await waitFor(() => view.button("finishTable"));
    await click(view.button("finishTable"));
    assert.ok(view.button("confirmRelease"));
    await view.publishBill({ totalCents: 2500, status: "PARTIALLY_PAID" });
    await waitFor(() => view.button("continuePayment"));
    assert.equal(view.button("confirmRelease"), undefined);
    assert.match(
      view.element.querySelector(".wt-payment-balance").textContent,
      /successRemainingmoney:500/,
    );
    await click(view.button("continuePayment"));
    assert.equal(
      view.element.querySelector('[aria-label="waiter.checkout.amountTitle"]')
        .value,
      "5.00",
    );
    assert.equal(view.element.querySelector(".wt-amount-stale"), null);
    assert.equal(view.button("register").disabled, false);
    assert.equal(view.calls.includes("close-session"), false);
  } finally {
    await view.cleanup();
  }
});

for (const [status, key] of [
  ["DIRTY", "releasedDirty"],
  ["AVAILABLE", "releasedAvailable"],
  [null, "releasedBody"],
]) {
  test(`closed receipt uses canonical ${status ?? "unknown"} status and remains after session disappears`, async () => {
    const view = await setup({ paid: true, closingStatus: status });
    try {
      await click(view.button("finishTable"));
      await click(view.button("confirmRelease"));
      await waitFor(() => view.button("backToFloor"));
      assert.match(
        view.element.textContent,
        new RegExp(`waiter.checkout.${key}`),
      );
      assert.equal(view.button("confirmRelease"), undefined);
      assert.equal(view.button("backToFloor").disabled, false);
      assert.equal(view.client.getQueryData(["tables"])[0].sessions.length, 0);
      assert.deepEqual(view.calls, [
        "read-bill",
        "close-bill",
        "read-session",
        "close-session",
      ]);
      await click(view.button("backToFloor"));
      assert.deepEqual(view.paths, ["/tables"]);
    } finally {
      await view.cleanup();
    }
  });
}

test("close retry verified as committed uses verified table status without a second mutation", async () => {
  const view = await setup({ paid: true, committedCloseError: true });
  try {
    await click(view.button("finishTable"));
    await click(view.button("confirmRelease"));
    await waitFor(() => view.button("backToFloor"));
    assert.match(view.element.textContent, /waiter.checkout.releasedDirty/);
    assert.equal(
      view.calls.filter((call) => call === "close-session").length,
      1,
    );
    assert.equal(
      view.calls.filter((call) => call === "read-session").length,
      2,
    );
    assert.equal(view.element.querySelector(".wt-toast-error"), null);
  } finally {
    await view.cleanup();
  }
});

test("missing close permission does not authorize closure from an already settled receipt", async () => {
  const view = await setup({
    paid: true,
    permissions: ALL.filter(
      (permission) => permission !== "table.session.close",
    ),
  });
  try {
    assert.equal(view.button("finishTable").disabled, true);
    assert.match(
      view.element.textContent,
      /waiter.checkout.errors.releasePermission/,
    );
    await click(view.button("finishTable"));
    assert.equal(view.button("confirmRelease"), undefined);
    assert.equal(view.calls.length, 0);
  } finally {
    await view.cleanup();
  }
});

test("closing re-reads the server balance and refuses unseen debt before any close command", async () => {
  const view = await setup({ paid: true });
  try {
    await click(view.button("finishTable"));
    view.server.bill.totalCents = 2500;
    await click(view.button("confirmRelease"));
    await waitFor(() =>
      view.element.textContent.includes(
        "waiter.checkout.errors.releaseOpenAmount",
      ),
    );
    assert.deepEqual(view.calls, ["read-bill"]);
    assert.equal(view.button("backToFloor"), undefined);
  } finally {
    await view.cleanup();
  }
});
