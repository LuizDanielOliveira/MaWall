import assert from "node:assert/strict";
import test from "node:test";
import {
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const catalogs = {
  pt: loadComponent("i18n/locales/pt-BR.ts").default,
  en: loadComponent("i18n/locales/en-US.ts").default,
};
let language = "pt";
const translate = (key, options = {}) => {
  const value = key
    .split(".")
    .reduce((node, part) => node?.[part], catalogs[language]);
  return typeof value === "string"
    ? value.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name] ?? ""))
    : key;
};
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const requests = [];
const notifications = [];
let response;
const { BillDetailPanel } = loadComponent(
  "components/billing/BillDetailPanel.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../i18n": { __esModule: true, default: { t: translate } },
    "../i18n": { __esModule: true, default: { t: translate } },
    "../../ui/formatters": formatting,
    "../../auth/use-auth": {
      useAuth: () => ({ token: "fixture", user: { permissions: [] } }),
    },
    "@tanstack/react-query": {
      useQueryClient: () => ({ invalidateQueries: async () => {} }),
    },
    "../../app/use-branch-settings-context": {
      useBranchSettingsContext: () => ({ settings: {} }),
    },
    "../../lib/api": {
      api: {
        payments: {
          refundCharge: async (...args) => {
            requests.push(args);
            return response;
          },
        },
      },
    },
    "../../ui/components": {
      useToast: () => ({
        success: (message) => notifications.push(message),
        danger: (message) => notifications.push(message),
      }),
      Skeleton: () => null,
      SkeletonText: () => null,
      StatusBadge: () => null,
    },
    "../documents/PrintButton": { PrintButton: () => null },
    // Fiscal reads have their own suite; keep this harness on the real refund flow.
    "../settings/fiscal/fiscal-bill-entry": {
      loadFiscalBillStrip: async () => ({ default: () => null }),
    },
    "./PixChargeButton": { PixChargeButton: () => null },
  },
);

const charge = (refundIntent = null, overrides = {}) => ({
  id: "charge-1",
  provider: "mercadopago",
  rail: "CARD",
  status: "SETTLED",
  amountCents: 100,
  settleError: null,
  refundIntent,
  ...overrides,
});
const intent = (status, outcome = null) => ({
  status,
  outcome,
  providerConfirmedAt: status === "SUCCEEDED" ? "2026-09-23T02:56:39Z" : null,
  providerRefundedCents: outcome === "REFUNDED" ? 100 : null,
});
const props = (paymentCharge) => ({
  bill: {
    id: "bill-1",
    status: "PAID",
    totalCents: 100,
    paidCents: 100,
    subtotalCents: 100,
    serviceFeeCents: 0,
    discountCents: 0,
    tableSessionId: null,
    orderId: null,
    channel: "COUNTER",
    createdAt: "2026-09-23T02:00:00Z",
    updatedAt: "2026-09-23T02:00:00Z",
    items: [],
    payments: [],
    splits: [],
    paymentCharges: [paymentCharge],
  },
  loading: false,
  busyAction: null,
  permissions: { canReversePayment: true },
  allowCourtesy: false,
  onClose() {},
  onOpenTable() {},
});
const text = (ui) =>
  ui.element.querySelector(".bil-pay-meta")?.textContent ?? "";
const action = (ui) => ui.element.querySelector(".bil-refund-actions button");
const copy = () => catalogs[language].billing.providerRefund;

test("pending response becomes confirmed after the query refresh, including a fresh mount", async (t) => {
  language = "pt";
  requests.length = 0;
  notifications.length = 0;
  response = {
    queued: true,
    replayed: false,
    refundIntent: { id: "refund-1", ...intent("PENDING"), amountCents: 100 },
  };
  const initial = props(charge());
  const ui = await mount(BillDetailPanel, initial);
  t.after(() => ui.unmount());
  await click(action(ui));
  await input(
    ui.element.querySelector(".bil-confirm-reason input"),
    "Customer request",
  );
  await click(ui.element.querySelector(".bil-confirm .is-danger"));
  assert.equal(requests.length, 1);
  assert.ok(text(ui).includes(copy().registered));
  assert.equal(action(ui), null);

  await ui.render(props(charge(intent("PROCESSING"))));
  assert.ok(text(ui).includes(copy().inFlight));
  assert.ok(!text(ui).includes(copy().registered));
  const confirmed = props(charge(intent("SUCCEEDED", "REFUNDED")));
  await ui.render(confirmed);
  assert.ok(text(ui).includes(copy().confirmed));
  assert.ok(!text(ui).includes(copy().registered));
  assert.ok(!text(ui).includes(copy().inFlight));
  assert.equal(action(ui), null);
  assert.equal(
    requests.length,
    1,
    "refresh never reissues the financial request",
  );

  const reloaded = await mount(BillDetailPanel, confirmed);
  t.after(() => reloaded.unmount());
  assert.ok(text(reloaded).includes(copy().confirmed));
  assert.equal(
    action(reloaded),
    null,
    "original SETTLED capture must not offer a second refund",
  );
});

for (const status of ["PENDING", "PROCESSING", "RETRYING"]) {
  test(`persisted ${status} is in progress without a local request`, async (t) => {
    language = "pt";
    const ui = await mount(BillDetailPanel, props(charge(intent(status))));
    t.after(() => ui.unmount());
    assert.ok(text(ui).includes(copy().inFlight));
    assert.ok(!text(ui).includes(copy().confirmed));
    assert.equal(action(ui), null);
  });
}

for (const state of [intent("DEAD_LETTER"), intent("SUCCEEDED")]) {
  test(`${state.status} without confirmed outcome requires attention, not another refund`, async (t) => {
    language = "pt";
    const ui = await mount(BillDetailPanel, props(charge(state)));
    t.after(() => ui.unmount());
    assert.ok(text(ui).includes(copy().needsAttention));
    assert.ok(!text(ui).includes(copy().confirmed));
    assert.ok(!text(ui).includes(copy().inFlight));
    assert.equal(action(ui), null);
  });
}

test("NOT_CAPTURED explains that no money was returned even when the charge is EXPIRED", async (t) => {
  language = "pt";
  const ui = await mount(
    BillDetailPanel,
    props(charge(intent("SUCCEEDED", "NOT_CAPTURED"), { status: "EXPIRED" })),
  );
  t.after(() => ui.unmount());
  assert.ok(text(ui).includes(copy().notCaptured));
  assert.ok(!text(ui).includes(copy().confirmed));
  assert.equal(action(ui), null);
});

test("server completion closes an open confirmation without submitting another request", async (t) => {
  language = "pt";
  requests.length = 0;
  const ui = await mount(BillDetailPanel, props(charge()));
  t.after(() => ui.unmount());
  await click(action(ui));
  assert.ok(ui.element.querySelector(".bil-confirm"));
  await ui.render(
    props(
      charge(intent("SUCCEEDED", "REFUNDED"), {
        settleError: "REFUND_ATTEMPT:old",
      }),
    ),
  );
  assert.equal(ui.element.querySelector(".bil-confirm"), null);
  assert.ok(
    text(ui).includes(copy().confirmed),
    "persisted outcome overrides a legacy in-flight marker",
  );
  assert.equal(requests.length, 0);
});

test("a replay response already completed by the server reports confirmation immediately", async (t) => {
  language = "en";
  notifications.length = 0;
  response = {
    queued: true,
    replayed: true,
    refundIntent: {
      id: "refund-1",
      ...intent("SUCCEEDED", "REFUNDED"),
      amountCents: 100,
    },
  };
  const ui = await mount(BillDetailPanel, props(charge()));
  t.after(() => ui.unmount());
  await click(action(ui));
  await input(
    ui.element.querySelector(".bil-confirm-reason input"),
    "Customer request",
  );
  await click(ui.element.querySelector(".bil-confirm .is-danger"));
  assert.ok(text(ui).includes(copy().confirmed));
  assert.deepEqual(notifications, [copy().confirmed]);
  assert.equal(action(ui), null);
});
