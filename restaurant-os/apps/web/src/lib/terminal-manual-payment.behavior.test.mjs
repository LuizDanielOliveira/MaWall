import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import * as idempotency from "./payment-intent-idempotency.js";
const { ApiError } = loadComponent("lib/api-error.ts");
const { terminalChargeBlocksPayment } = loadComponent(
  "lib/terminal-manual-state.ts",
);
const row = (overrides = {}) => ({
  chargeId: "charge-1",
  protocol: "orders",
  phase: "ON_DEVICE",
  state: "ON_TERMINAL",
  revision: "a",
  amountCents: 2350,
  kind: "debit",
  installments: 1,
  settled: false,
  billId: "bill-1",
  billSplitId: null,
  cancelHint: "API",
  connection: "live",
  device: { publicId: "t1", label: "Salao", virtual: false },
  card: null,
  ...overrides,
});
const button = (view, label) =>
  [...view.element.querySelectorAll("button")].find(
    (item) => item.textContent === `terminalManual.${label}`,
  );
const checkpointKey =
  "restaurant-os:terminal-manual:v1:tenant:branch:user:bill-1";
async function open({
  releaseEnabled = true,
  canRegister = true,
  disabled = false,
  live = [],
  liveFailure = null,
  create,
  refresh,
  cancel,
  read,
  existing = false,
  branchReleased = true,
} = {}) {
  if (!existing) window.sessionStorage.clear();
  const calls = [];
  const blocks = [];
  const bills = [];
  const api = {
    bill: async () => {
      calls.push(["bill"]);
      return { id: "bill-1", paidCents: 2350 };
    },
    payments: {
      createTerminalCharge: async (...args) => {
        calls.push(["create", ...structuredClone(args)]);
        return create ? create(...args) : row();
      },
      refreshTerminalCharge: async (...args) => {
        calls.push(["refresh", ...args]);
        return refresh ? refresh(...args) : row();
      },
      cancelTerminalCharge: async (...args) => {
        calls.push(["cancel", ...args]);
        return cancel
          ? cancel(...args)
          : {
              ...row({
                phase: "CANCELLED",
                state: "CANCELED",
                cancelHint: null,
              }),
              verdict: "CANCELED",
            };
      },
    },
  };
  const { TerminalManualPayment } = loadComponent(
    "components/billing/TerminalManualPayment.tsx",
    {
      "../../lib/api": { api },
      "../../lib/api-error": { ApiError },
      "../../lib/operator-error": {
        serverErrorCode: (err) => err.payload?.code ?? null,
        operatorErrorMessage: (_err, _t, fallback) => fallback,
      },
      "../../lib/terminal-manual-api": {
        terminalManualApi: {
          live: async (...args) => {
            calls.push(["live", ...args]);
            if (liveFailure) throw liveFailure;
            return { charges: live, truncated: false };
          },
          available: async () => ({
            branchReleased,
            terminals: [
              {
                publicId: "t1",
                label: "Salao",
                family: "SMART",
                isDefault: true,
                readiness: "READY",
              },
            ],
          }),
          read: async (...args) => {
            calls.push(["read", ...args]);
            return read ? read(...args) : row();
          },
        },
      },
      "../../lib/stuck-charge-link": {
        stuckChargeHref: (kind, id) =>
          `/gateway?attention=${kind}&charge=${id}`,
      },
      "../../ui/formatters": { formatCurrency: (value) => `${value}` },
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    },
  );
  const props = {
    token: "session",
    scopeKey: "tenant:branch:user",
    billId: "bill-1",
    amountCents: 2350,
    kind: "debit",
    canRegister,
    releaseEnabled,
    disabled,
    onBlockedChange: (value) => blocks.push(value),
    onBillChange: (bill) => bills.push(bill),
  };
  const view = await mount(TerminalManualPayment, props);
  await waitFor(
    () => !view.element.textContent.includes("terminalManual.loading"),
  );
  return { ...view, props, calls, blocks, bills };
}

test("fresh server balance is sent once, with explicit terminal and surface; unmount does not cancel", async () => {
  const pending = deferred();
  const view = await open({ create: () => pending.promise });
  try {
    const send = button(view, "send.debit");
    assert.equal(send.disabled, false);
    await act(async () => {
      send.click();
      send.click();
    });
    assert.equal(view.calls.filter(([name]) => name === "create").length, 1);
    assert.deepEqual(view.calls.find(([name]) => name === "create")[3], {
      amountCents: 2350,
      kind: "debit",
      installments: 1,
      billSplitId: undefined,
      terminalPublicId: "t1",
      surface: "TABLE",
    });
    assert.equal(view.blocks.at(-1), true);
    await act(async () => pending.resolve(row()));
    await waitFor(() =>
      view.element.textContent.includes("terminalManual.phase.ON_DEVICE"),
    );
    assert.equal(button(view, "send.debit"), undefined);
    assert.equal(view.bills.length, 0);
  } finally {
    await view.unmount();
  }
  assert.equal(
    view.calls.some(([name]) => name === "cancel"),
    false,
  );
});

test("read-only authority never queries or sends; closed release still recovers an active charge", async () => {
  const readonly = await open({ canRegister: false });
  try {
    assert.equal(readonly.calls.length, 0);
    assert.equal(readonly.element.textContent, "");
  } finally {
    await readonly.unmount();
  }
  const view = await open({ releaseEnabled: false, live: [row()] });
  try {
    assert.ok(
      view.element.textContent.includes("terminalManual.phase.ON_DEVICE"),
    );
    assert.equal(button(view, "send.debit"), undefined);
    assert.equal(view.blocks.at(-1), true);
    assert.deepEqual(view.calls[0], ["live", "session", "bill-1"]);
    assert.equal(
      view.calls.some(([name]) => name === "create"),
      false,
    );
  } finally {
    await view.unmount();
  }
});

test("branch grant closure and unavailable recovery prevent a new charge", async () => {
  const closed = await open({ branchReleased: false });
  try {
    assert.equal(button(closed, "send.debit"), undefined);
    assert.ok(
      closed.element.textContent.includes("terminalManual.notReleased"),
    );
  } finally {
    await closed.unmount();
  }
  const view = await open({ liveFailure: new Error("offline") });
  try {
    assert.equal(view.blocks.at(-1), true);
    assert.equal(button(view, "send.debit"), undefined);
    assert.ok(view.element.querySelector('[role="alert"]'));
  } finally {
    await view.unmount();
  }
});

test("timeout survives remount and resumes the same input without a second gesture", async () => {
  const first = await open({
    create: () => {
      throw new ApiError("timeout", 0, null);
    },
  });
  let initial;
  try {
    await click(button(first, "send.debit"));
    await waitFor(() => Boolean(button(first, "retrySame")));
    initial = first.calls.find(([name]) => name === "create")[3];
    assert.equal(first.blocks.at(-1), true);
    assert.equal(button(first, "send.debit"), undefined);
    assert.ok(window.sessionStorage.getItem(checkpointKey));
  } finally {
    await first.unmount();
  }
  const second = await open({ existing: true, releaseEnabled: false });
  try {
    assert.equal(
      second.calls.some(([name]) => name === "create"),
      false,
    );
    await click(button(second, "retrySame"));
    await waitFor(() =>
      second.element.textContent.includes("terminalManual.phase.ON_DEVICE"),
    );
    assert.deepEqual(
      second.calls.find(([name]) => name === "create")[3],
      JSON.parse(JSON.stringify(initial)),
    );
    assert.equal(second.blocks.at(-1), true);
  } finally {
    await second.unmount();
  }
});

test("live server recovery finds an in-flight charge with no browser checkpoint", async () => {
  const view = await open({
    live: [row({ kind: "credit", amountCents: 4400 })],
  });
  try {
    assert.ok(view.element.textContent.includes("4400"));
    assert.equal(view.blocks.at(-1), true);
    assert.equal(
      view.calls.some(([name]) => name === "create"),
      false,
    );
    assert.equal(button(view, "send.debit"), undefined);
  } finally {
    await view.unmount();
  }
});

test("an old in-flight response cannot update a later mounted bill scope", async () => {
  const pending = deferred();
  const old = await open({ create: () => pending.promise });
  await click(button(old, "send.debit"));
  await old.unmount();
  const current = await open();
  try {
    await act(async () =>
      pending.resolve(
        row({ phase: "SETTLED", state: "FINISHED", settled: true }),
      ),
    );
    assert.equal(
      old.calls.some(([name]) => name === "bill"),
      false,
    );
    assert.equal(old.bills.length, 0);
    assert.equal(current.bills.length, 0);
    assert.equal(current.blocks.at(-1), false);
    assert.equal(
      current.calls.some(([name]) => name === "create"),
      false,
    );
  } finally {
    await current.unmount();
  }
});

for (const [phase, kind] of [
  ["REVIEW", "TERMINAL_REVIEW"],
  ["REVIEW_SEARCHING", "TERMINAL_REVIEW"],
  ["LATE_PAYMENT", "TERMINAL_LATE_PAYMENT"],
  ["POST_BLOCKED", "SETTLE_BLOCKED"],
]) {
  test(`${phase} blocks collection and links the exact recovery charge`, async () => {
    const view = await open({
      live: [row({ phase, state: "ERROR", cancelHint: null })],
    });
    try {
      assert.equal(view.blocks.at(-1), true);
      assert.equal(button(view, "send.debit"), undefined);
      assert.equal(
        view.element.querySelector("a").getAttribute("href"),
        `/gateway?attention=${kind}&charge=charge-1`,
      );
      assert.equal(view.bills.length, 0);
    } finally {
      await view.unmount();
    }
  });
}

test("cancel confirmation handles ALREADY_PAID by reloading the bill, never by clearing a live payment", async () => {
  const view = await open({
    live: [row()],
    cancel: () => ({
      ...row({
        phase: "SETTLED",
        state: "FINISHED",
        settled: true,
        cancelHint: null,
      }),
      verdict: "ALREADY_PAID",
    }),
  });
  try {
    await click(button(view, "cancel"));
    assert.equal(
      view.calls.some(([name]) => name === "cancel"),
      false,
    );
    await click(button(view, "confirmCancel"));
    await waitFor(() => view.bills.length === 1);
    assert.equal(view.bills[0].paidCents, 2350);
    assert.ok(
      view.element.textContent.includes(
        "terminalManual.cancelVerdict.ALREADY_PAID",
      ),
    );
    assert.equal(view.blocks.at(-1), false);
  } finally {
    await view.unmount();
  }
});

test("unknown cancellation keeps the bill blocked and does not register a payment", async () => {
  const view = await open({
    live: [row()],
    cancel: () => ({ ...row(), verdict: "UNKNOWN" }),
  });
  try {
    await click(button(view, "cancel"));
    await click(button(view, "confirmCancel"));
    await waitFor(() =>
      view.element.textContent.includes("terminalManual.cancelVerdict.UNKNOWN"),
    );
    assert.equal(view.blocks.at(-1), true);
    assert.equal(view.bills.length, 0);
    assert.equal(button(view, "send.debit"), undefined);
  } finally {
    await view.unmount();
  }
});

test("state machine does not confuse FINISHED or an unknown phase with recorded money", () => {
  assert.equal(
    terminalChargeBlocksPayment(row({ phase: "PAID", state: "FINISHED" })),
    true,
  );
  assert.equal(
    terminalChargeBlocksPayment(row({ phase: "FUTURE_PHASE" })),
    true,
  );
  assert.equal(
    terminalChargeBlocksPayment(row({ phase: "SETTLED", settled: false })),
    true,
  );
  assert.equal(
    terminalChargeBlocksPayment(row({ phase: "CANCELLED", state: "CANCELED" })),
    false,
  );
});

test("real client preserves the gesture key on transport failure and distinguishes terminal/surface", async (t) => {
  const http = loadComponent("lib/http-contract.ts");
  const errors = loadComponent("lib/api-error.ts", {
    "./http-contract.ts": http,
  });
  const { api } = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": idempotency,
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  window.localStorage.clear();
  const sent = [];
  let fail = true;
  globalThis.fetch = async (_url, init) => {
    sent.push({ headers: { ...init.headers }, body: JSON.parse(init.body) });
    if (fail) throw new TypeError("network failed");
    return new Response(JSON.stringify(row()), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const payload = {
    amountCents: 2350,
    kind: "debit",
    installments: 1,
    terminalPublicId: "t1",
    surface: "TABLE",
  };
  await assert.rejects(
    api.payments.createTerminalCharge("session", "bill-1", payload),
  );
  await assert.rejects(
    api.payments.createTerminalCharge("session", "bill-1", payload),
  );
  assert.equal(
    sent[0].headers["Idempotency-Key"],
    sent[1].headers["Idempotency-Key"],
  );
  await assert.rejects(
    api.payments.createTerminalCharge("session", "bill-1", {
      ...payload,
      terminalPublicId: "t2",
    }),
  );
  await assert.rejects(
    api.payments.createTerminalCharge("session", "bill-1", {
      ...payload,
      surface: "CASH",
    }),
  );
  assert.notEqual(
    sent[0].headers["Idempotency-Key"],
    sent[2].headers["Idempotency-Key"],
  );
  assert.notEqual(
    sent[0].headers["Idempotency-Key"],
    sent[3].headers["Idempotency-Key"],
  );
  fail = false;
  await api.payments.createTerminalCharge("session", "bill-1", payload);
  assert.equal(
    sent[4].headers["Idempotency-Key"],
    sent[0].headers["Idempotency-Key"],
  );
  assert.deepEqual(sent[4].body, payload);
  await api.payments.createTerminalCharge("session", "bill-1", payload);
  assert.notEqual(
    sent[5].headers["Idempotency-Key"],
    sent[0].headers["Idempotency-Key"],
  );
});

test("polling waits for the previous response and only server settlement refreshes the bill", async () => {
  const pending = deferred();
  const view = await open({ live: [row()], refresh: () => pending.promise });
  try {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 6100));
    });
    assert.equal(view.calls.filter(([name]) => name === "refresh").length, 1);
    assert.equal(view.blocks.at(-1), true);
    assert.equal(view.bills.length, 0);
    await act(async () =>
      pending.resolve(
        row({
          phase: "SETTLED",
          state: "FINISHED",
          settled: true,
          cancelHint: null,
        }),
      ),
    );
    await waitFor(() => view.bills.length === 1);
    assert.equal(view.blocks.at(-1), false);
    assert.equal(window.sessionStorage.getItem(checkpointKey), null);
  } finally {
    await view.unmount();
  }
});

test("mounted payment panel blocks manual receipt and split changes while Smart is active", async () => {
  window.sessionStorage.clear();
  const { PaymentPanel } = loadComponent(
    "components/table-action/PaymentPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../i18n": { __esModule: true, default: { t: (key) => key } },
      "../../auth/use-auth": {
        useAuth: () => ({
          user: {
            id: "user",
            tenantId: "tenant",
            branchId: "branch",
            permissions: [],
          },
        }),
      },
      "../../lib/api": {
        api: {
          registerBillPayment: () =>
            assert.fail("a live terminal blocks manual receipt"),
          payments: {
            cancelTerminalCharge: async () => ({
              ...row({
                phase: "CANCELLED",
                state: "CANCELED",
                cancelHint: null,
              }),
              verdict: "CANCELED",
            }),
          },
        },
      },
      "../../lib/terminal-manual-api": {
        terminalManualApi: {
          live: async () => ({ charges: [row()], truncated: false }),
        },
      },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({
          status: "ready",
          releaseCapabilitiesKnown: true,
          releaseCapabilities: {
            PUBLIC_PIX_ONLINE: false,
            TERMINAL_ORDERS: false,
          },
        }),
      },
      "../../lib/use-operational-flags": {
        useOperationalFlags: () => ({ allowCourtesy: false }),
      },
      "../../ui/formatters": {
        formatCurrency: (value) => `${value}`,
        formatTime: (value) => value,
        parseMoneyInput: () => ({ ok: false, code: "INVALID_FORMAT" }),
        moneyInputErrorKey: () => "invalid",
      },
      "../documents/PrintButton": { PrintButton: () => null },
      "../settings/fiscal/fiscal-bill-entry": {
        loadFiscalBillStrip: async () => ({ default: () => null }),
      },
      "../billing/CardMachineLinkPicker": { CardMachineLinkPicker: () => null },
      "../billing/card-machine-labels": {
        useCardMachineAvailability: () => false,
        cardMachineReceiptLabel: () => null,
      },
    },
  );
  const view = await mount(PaymentPanel, {
    token: "session",
    bill: {
      id: "bill-1",
      status: "PAYMENT_REQUESTED",
      totalCents: 2350,
      subtotalCents: 2350,
      paidCents: 0,
      serviceFeeCents: 0,
      discountCents: 0,
      items: [],
      splits: [],
      payments: [],
    },
    canRegister: true,
    canSplit: true,
    onBillChange() {},
    onNotify() {},
  });
  try {
    await waitFor(() =>
      view.element.textContent.includes("terminalManual.phase.ON_DEVICE"),
    );
    assert.equal(
      view.element.querySelector(".paypanel-register").disabled,
      true,
    );
    for (const item of view.element.querySelectorAll(
      ".paypanel-method, .paypanel-scope button",
    ))
      assert.equal(item.disabled, true);
    await click(button(view, "cancel"));
    await click(button(view, "confirmCancel"));
    await waitFor(
      () => !view.element.querySelector(".paypanel-register").disabled,
    );
    assert.equal(
      view.element.querySelectorAll(".paypanel-method[disabled]").length,
      0,
    );
  } finally {
    await view.unmount();
  }
});
