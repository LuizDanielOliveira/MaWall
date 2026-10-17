import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

let state;
const translate = (key, values) =>
  `${key}${values ? ` ${Object.values(values).join(" ")}` : ""}`;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { default: { t: translate }, __esModule: true },
});
formatting.configureFormatting({
  locale: "en-US",
  currency: "USD",
  timeZone: "UTC",
});
const { default: Review } = loadComponent(
  "components/billing/BillReceiptReview.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../auth/use-auth": { useAuth: () => state.auth },
    "../../ui/formatters": formatting,
    "./billing.utils": {
      formatMoney: formatting.formatCurrency,
      paymentMethodLabel: (_t, method) => method,
    },
    "../../lib/bill-receipt-api": {
      confirmBillReceipt: async (...args) => {
        state.confirms.push(args);
        return (await state.confirm?.()) ?? result("CONFIRMED");
      },
      rejectBillReceipt: async (...args) => {
        state.rejects.push(args);
        return (await state.reject?.()) ?? result("REJECTED", args[3].reason);
      },
      clearConfirmBillReceiptIntent: async (...args) => state.clears.push(args),
      clearRejectBillReceiptIntent: async (...args) => state.clears.push(args),
    },
  },
);
const item = (overrides = {}) => ({
  id: "declaration-A",
  version: 1,
  intentId: "intent-A",
  billSplitId: null,
  method: "PIX_EXTERNAL",
  amountCents: 4500,
  status: "PENDING_REVIEW",
  note: "Cliente mostrou a transferência",
  proofReference: "E123-referencia",
  declaredBy: "waiter-1",
  declaredByName: "Maria",
  declaredAt: "2026-10-17T12:00:00Z",
  reviewedBy: null,
  reviewedByName: null,
  reviewedAt: null,
  reviewNote: null,
  paymentId: null,
  ...overrides,
});
const bill = (overrides = {}) => ({
  id: "bill-A",
  tenantId: "tenant",
  branchId: "branch",
  updatedAt: "2026-10-17T12:00:00Z",
  totalCents: 10000,
  paidCents: 0,
  status: "PAYMENT_REQUESTED",
  receiptDeclarations: [item()],
  ...overrides,
});
const result = (status, reviewNote = null) => ({
  idempotencyKey: "idempotent-key",
  bill: bill({
    receiptDeclarations: [
      item({
        status,
        version: 2,
        reviewNote,
        paymentId: status === "CONFIRMED" ? "payment-A" : null,
      }),
    ],
    payments:
      status === "CONFIRMED"
        ? [
            {
              id: "payment-A",
              billId: "bill-A",
              method: "PIX_EXTERNAL",
              amountCents: 4500,
            },
          ]
        : [],
  }),
});
const requestData = (args) =>
  args.map((arg, index) =>
    index === args.length - 1 ? { scope: arg.scope } : arg,
  );
const button = (ui, key) =>
  [...ui.element.querySelectorAll("button")].find(
    (el) => el.textContent === `billing.receiptReview.${key}`,
  );
async function setup(t, overrides = {}) {
  state = {
    auth: {
      token: "token",
      sessionVersion: 1,
      authorizationIdentity: 1,
      user: { id: "cashier", tenantId: "tenant", branchId: "branch" },
    },
    confirms: [],
    rejects: [],
    clears: [],
    refreshes: 0,
    ...overrides,
  };
  const props = {
    bill: bill(),
    canReview: true,
    busy: false,
    onRefresh: async () => {
      state.refreshes++;
    },
  };
  const ui = await mount(Review, props);
  t.after(() => ui.unmount());
  return { ui, props };
}
async function ready(ui) {
  await click(button(ui, "review"));
  await click(ui.element.querySelector('input[type="checkbox"]'));
}

test("receipt displays author, timestamp, method and evidence without registering money", async (t) => {
  const { ui } = await setup(t);
  for (const text of [
    "Maria",
    "PIX_EXTERNAL",
    "$45.00",
    "E123-referencia",
    "Cliente mostrou a transferência",
    "10/17/2026",
  ])
    assert.ok(ui.element.textContent.includes(text), text);
  assert.equal(state.confirms.length, 0);
  await click(button(ui, "review"));
  assert.equal(button(ui, "confirm").disabled, true);
  await click(button(ui, "confirm"));
  assert.equal(state.confirms.length, 0);
});

test("explicit checked confirmation binds original method, amount, revision and balance; double clicks send once", async (t) => {
  const pending = deferred();
  const { ui } = await setup(t, { confirm: () => pending.promise });
  await ready(ui);
  await act(async () => {
    button(ui, "confirm").click();
    button(ui, "confirm")?.click();
  });
  assert.equal(state.confirms.length, 1);
  assert.deepEqual(requestData(state.confirms[0]), [
    "token",
    "bill-A",
    {
      receiptDeclarationId: "declaration-A",
      expectedDeclarationVersion: 1,
      expectedRemainingCents: 10000,
      method: "PIX_EXTERNAL",
      amountCents: 4500,
    },
    { scope: "tenant:branch:cashier" },
  ]);
  assert.equal(state.refreshes, 0);
  await act(async () => pending.resolve());
  await waitFor(() => state.refreshes === 1);
  assert.ok(ui.element.textContent.includes("billing.receiptReview.success"));
});

test("reject requires explicit reason and never calls payment registration", async (t) => {
  const { ui } = await setup(t);
  await click(button(ui, "reject"));
  assert.equal(button(ui, "rejectConfirm").disabled, true);
  await input(
    ui.element.querySelector("textarea"),
    "  Não encontrado no extrato  ",
  );
  await click(button(ui, "rejectConfirm"));
  assert.equal(state.confirms.length, 0);
  assert.deepEqual(requestData(state.rejects[0]), [
    "token",
    "bill-A",
    "declaration-A",
    { expectedVersion: 1, reason: "Não encontrado no extrato" },
    { scope: "tenant:branch:cashier" },
  ]);
  assert.equal(state.refreshes, 1);
});

for (const changed of [
  { paidCents: 1000 },
  { receiptDeclarations: [item({ version: 2, amountCents: 4000 })] },
  { status: "CLOSED" },
])
  test(`snapshot change invalidates a checked review: ${Object.keys(changed)[0]}`, async (t) => {
    const { ui, props } = await setup(t);
    await ready(ui);
    await ui.render({ ...props, bill: bill(changed) });
    assert.equal(ui.element.querySelector('input[type="checkbox"]'), null);
    assert.ok(ui.element.textContent.includes("billing.receiptReview.stale"));
    assert.equal(button(ui, "confirm").disabled, true);
    assert.equal(state.confirms.length, 0);
  });

test("revoked authority cannot confirm; other bill and new authorization reset review", async (t) => {
  const { ui, props } = await setup(t);
  await ready(ui);
  await ui.render({ ...props, canReview: false });
  assert.equal(button(ui, "confirm").disabled, true);
  await click(button(ui, "confirm"));
  assert.equal(state.confirms.length, 0);
  await ui.render({ ...props, bill: bill({ id: "bill-B" }) });
  assert.equal(ui.element.querySelector('input[type="checkbox"]'), null);
  await ready(ui);
  state.auth = { ...state.auth, authorizationIdentity: 2 };
  await ui.render({ ...props, bill: bill({ id: "bill-B" }) });
  assert.equal(ui.element.querySelector('input[type="checkbox"]'), null);
});

test("late financial response for old account cannot refresh the newly selected account", async (t) => {
  const pending = deferred();
  const { ui, props } = await setup(t, { confirm: () => pending.promise });
  await ready(ui);
  await click(button(ui, "confirm"));
  await ui.render({ ...props, bill: bill({ id: "bill-B" }) });
  await act(async () => pending.resolve());
  assert.equal(state.refreshes, 0);
  assert.ok(!ui.element.textContent.includes("billing.receiptReview.success"));
});

test("timeout forces read before retry and never assumes a payment failed", async (t) => {
  const { ui } = await setup(t, {
    confirm: () => Promise.reject(new Error("timeout")),
  });
  await ready(ui);
  await click(button(ui, "confirm"));
  assert.ok(
    ui.element.textContent.includes("billing.receiptReview.unknownResult"),
  );
  assert.equal(button(ui, "review").disabled, true);
  await click(button(ui, "review"));
  assert.equal(state.confirms.length, 1);
  await click(button(ui, "refresh"));
  assert.equal(state.refreshes, 1);
  assert.equal(button(ui, "review").disabled, false);
});

test("successful mutation followed by failed refresh stays blocked and describes recorded decision", async (t) => {
  const { ui, props } = await setup(t);
  await ui.render({
    ...props,
    onRefresh: async () => {
      throw new Error("offline");
    },
  });
  await ready(ui);
  await click(button(ui, "confirm"));
  assert.equal(state.confirms.length, 1);
  assert.ok(
    ui.element.textContent.includes("billing.receiptReview.refreshFailed"),
  );
  assert.equal(button(ui, "review").disabled, true);
});

test("terminal declarations are history, never actionable, with cashier name, time and reason", async (t) => {
  const { ui, props } = await setup(t);
  await ui.render({
    ...props,
    bill: bill({
      receiptDeclarations: [
        item({
          status: "REJECTED",
          reviewedByName: "Caixa Ana",
          reviewedAt: "2026-10-17T12:03:00Z",
          reviewNote: "Valor divergente",
        }),
      ],
    }),
  });
  assert.equal(button(ui, "review"), undefined);
  assert.ok(ui.element.querySelector("details"));
  assert.ok(ui.element.textContent.includes("Caixa Ana"));
  assert.ok(ui.element.textContent.includes("Valor divergente"));
});

test("malformed or unrelated command receipt never clears idempotency or reports success", async (t) => {
  const { ui } = await setup(t, {
    confirm: () => ({
      ...result("CONFIRMED"),
      bill: { ...result("CONFIRMED").bill, id: "bill-B" },
    }),
  });
  await ready(ui);
  await click(button(ui, "confirm"));
  assert.equal(state.clears.length, 0);
  assert.equal(state.refreshes, 0);
  assert.ok(
    ui.element.textContent.includes("billing.receiptReview.unknownResult"),
  );
});

test("a successful payment keeps pending old snapshot blocked until the canonical read catches up", async (t) => {
  const { ui, props } = await setup(t);
  await ready(ui);
  await click(button(ui, "confirm"));
  assert.equal(state.clears.length, 1);
  assert.equal(button(ui, "review").disabled, true);
  await click(button(ui, "refresh"));
  assert.equal(button(ui, "review").disabled, true);
  await ui.render({ ...props, bill: result("CONFIRMED").bill });
  assert.equal(button(ui, "review"), undefined);
});

test("SDK beforeSend guard withdraws authority during asynchronous idempotency acquisition", async (t) => {
  const pending = deferred();
  const { ui, props } = await setup(t, { confirm: () => pending.promise });
  await ready(ui);
  await click(button(ui, "confirm"));
  const beforeSend = state.confirms[0].at(-1).beforeSend;
  assert.equal(beforeSend(), true);
  await ui.render({ ...props, canReview: false });
  assert.equal(beforeSend(), false);
  await act(async () => pending.resolve());
  assert.equal(state.clears.length, 0);
  assert.equal(state.refreshes, 0);
});
