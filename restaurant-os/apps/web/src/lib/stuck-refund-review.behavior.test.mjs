import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const requests = [];
const invalidated = [];
let response;
const { StuckRefundReview } = loadComponent(
  "components/reports/StuckRefundReview.tsx",
  {
    "react-i18next": {
      useTranslation: () => ({
        t: (key, options) =>
          options?.amount ? `${key}:${options.amount}` : key,
      }),
    },
    "@tanstack/react-query": {
      useQueryClient: () => ({
        invalidateQueries: ({ queryKey }) => {
          invalidated.push(queryKey);
          return Promise.resolve();
        },
      }),
    },
    "../../ui/formatters": { formatCurrency: (value) => `BRL ${value}` },
    "../../lib/api": {
      api: {
        payments: {
          redriveRefundDeadLetter: async (...args) => {
            requests.push(["redrive", ...args]);
            return response;
          },
          closeRefundDeadLetter: async (...args) => {
            requests.push(["close", ...args]);
            return response;
          },
        },
      },
    },
  },
);

function charge(overrides = {}) {
  return {
    id: "charge-ticket",
    billId: null,
    publicOrderTicketId: "ticket-1",
    provider: "mercadopago",
    amountCents: 100,
    status: "EXPIRED",
    paidAt: null,
    settledAt: null,
    refundIntent: {
      id: "refund-1",
      status: "DEAD_LETTER",
      amountCents: 100,
      providerRefundedCents: null,
    },
    ...overrides,
  };
}
const props = (overrides = {}) => ({
  token: "fixture",
  scopeKey: "tenant:branch",
  charge: charge(),
  canReview: () => true,
  reloadCharge: async () => charge(),
  onClose() {},
  ...overrides,
});
const trigger = (ui, action) =>
  ui.element.querySelectorAll(".rep-refund-review-actions button")[
    action === "close" ? 1 : 0
  ];
const confirm = (ui) =>
  ui.element.querySelector(".rep-refund-review-form button");
async function open(ui, action) {
  await click(trigger(ui, action));
  await input(ui.element.querySelector("textarea"), "Conferido no provedor");
}

for (const action of ["redrive", "close"]) {
  test(`ticket without bill or active alert: explicit ${action}, fresh read, server result`, async (t) => {
    requests.length = 0;
    invalidated.length = 0;
    response = {
      refundIntentId: "refund-1",
      status: action === "close" ? "SUCCEEDED" : "PENDING",
      outcome: action === "close" ? "NOT_CAPTURED" : null,
      alertsResolved: 0,
    };
    let reads = 0;
    const ui = await mount(
      StuckRefundReview,
      props({
        reloadCharge: async () => {
          reads++;
          return charge();
        },
      }),
    );
    t.after(() => ui.unmount());
    await click(trigger(ui, action));
    assert.equal(requests.length, 0);
    assert.equal(confirm(ui).disabled, true);
    await input(ui.element.querySelector("textarea"), "Conferido no provedor");
    await click(confirm(ui));
    assert.equal(reads, 1);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].slice(0, 3), [action, "fixture", "refund-1"]);
    assert.equal(requests[0][3].reason, "Conferido no provedor");
    assert.ok(requests[0][3].signal instanceof AbortSignal);
    assert.match(
      ui.element.querySelector('[role="status"]').textContent,
      action === "close" ? /notCaptured/ : /refundRedriven/,
    );
    assert.equal(trigger(ui, action), undefined);
    assert.ok(invalidated.some(([key]) => key === "payment-charges-attention"));
    assert.ok(invalidated.some(([key]) => key === "operational-alerts"));
    assert.ok(invalidated.some(([key]) => key === "bills"));
  });
}

test("two confirmations in the same frame perform only one read and one mutation", async (t) => {
  requests.length = 0;
  const fresh = deferred();
  let reads = 0;
  response = { refundIntentId: "refund-1", status: "PENDING", outcome: null };
  const ui = await mount(
    StuckRefundReview,
    props({
      reloadCharge: () => {
        reads++;
        return fresh.promise;
      },
    }),
  );
  t.after(() => ui.unmount());
  await open(ui, "redrive");
  const button = confirm(ui);
  await act(async () => {
    button.click();
    button.click();
  });
  assert.equal(reads, 1);
  assert.equal(requests.length, 0);
  await act(async () => fresh.resolve(charge()));
  assert.equal(requests.length, 1);
});

for (const changed of [
  undefined,
  charge({ refundIntent: { id: "refund-2", status: "DEAD_LETTER" } }),
  charge({ refundIntent: { id: "refund-1", status: "SUCCEEDED" } }),
  charge({ status: "SETTLED", settledAt: "2026-09-23T00:00:00Z" }),
]) {
  test(`fresh state blocks close when ${JSON.stringify(changed?.refundIntent ?? changed)}`, async (t) => {
    requests.length = 0;
    const ui = await mount(
      StuckRefundReview,
      props({ reloadCharge: async () => changed }),
    );
    t.after(() => ui.unmount());
    await open(ui, "close");
    await click(confirm(ui));
    assert.equal(requests.length, 0);
    assert.match(ui.element.textContent, /review.changed/);
  });
}

for (const forbidden of [
  props({ canReview: () => false }),
  props({ charge: charge({ refundIntent: { status: "DEAD_LETTER" } }) }),
  props({
    charge: charge({ refundIntent: { id: "refund-1", status: "RETRYING" } }),
  }),
]) {
  test("missing permission/authority, old API without ID or non-dead intent cannot submit", async (t) => {
    requests.length = 0;
    const ui = await mount(StuckRefundReview, forbidden);
    t.after(() => ui.unmount());
    const button = trigger(ui, "redrive");
    assert.ok(!button || button.disabled);
    assert.equal(requests.length, 0);
  });
}

for (const loss of ["permission", "scope", "token", "unmount"]) {
  test(`loss of ${loss} while refreshing prevents mutation`, async (t) => {
    requests.length = 0;
    const fresh = deferred();
    const initial = props({ reloadCharge: () => fresh.promise });
    const ui = await mount(StuckRefundReview, initial);
    if (loss !== "unmount") t.after(() => ui.unmount());
    await open(ui, "redrive");
    await click(confirm(ui));
    if (loss === "unmount") await ui.unmount();
    else
      await ui.render({
        ...initial,
        ...(loss === "permission"
          ? { canReview: () => false }
          : loss === "scope"
            ? { scopeKey: "other:branch" }
            : { token: "other" }),
      });
    await act(async () => fresh.resolve(charge()));
    assert.equal(requests.length, 0);
  });
}

test("MFA cancellation / rejected mutation keeps reason and does not claim success", async (t) => {
  requests.length = 0;
  response = Promise.reject(new Error("MFA cancelled"));
  response.catch(() => {});
  const ui = await mount(StuckRefundReview, props());
  t.after(() => ui.unmount());
  await open(ui, "redrive");
  await click(confirm(ui));
  assert.match(ui.element.textContent, /MFA cancelled/);
  assert.equal(
    ui.element.querySelector("textarea").value,
    "Conferido no provedor",
  );
  assert.ok(!ui.element.querySelector('[role="status"]'));
});

test("captured charge permits retry but never close-without-capture", async (t) => {
  const ui = await mount(
    StuckRefundReview,
    props({
      charge: charge({ status: "PAID", paidAt: "2026-09-23T00:00:00Z" }),
    }),
  );
  t.after(() => ui.unmount());
  assert.equal(trigger(ui, "redrive").disabled, false);
  assert.equal(trigger(ui, "close").disabled, true);
});

for (const loss of ["scope", "token", "unmount"]) {
  test(`pending canonical MFA/HTTP is aborted on ${loss}; late result cannot claim success`, async (t) => {
    requests.length = 0;
    const pending = deferred();
    response = pending.promise;
    const initial = props();
    const ui = await mount(StuckRefundReview, initial);
    if (loss !== "unmount") t.after(() => ui.unmount());
    await open(ui, "redrive");
    await click(confirm(ui));
    assert.equal(requests.length, 1);
    const signal = requests[0][3].signal;
    assert.equal(signal.aborted, false);
    if (loss === "unmount") await ui.unmount();
    else
      await ui.render({
        ...initial,
        ...(loss === "scope"
          ? { scopeKey: "other:branch" }
          : { token: "other" }),
      });
    assert.equal(signal.aborted, true);
    await act(async () =>
      pending.resolve({
        refundIntentId: "refund-1",
        status: "PENDING",
        outcome: null,
      }),
    );
    assert.ok(!ui.element.textContent.includes("alerts.toasts.refundRedriven"));
  });
}

test("unexpected successful HTTP body cannot be presented as a completed refund", async (t) => {
  response = {
    refundIntentId: "wrong",
    status: "SUCCEEDED",
    outcome: "REFUNDED",
  };
  const ui = await mount(StuckRefundReview, props());
  t.after(() => ui.unmount());
  await open(ui, "close");
  await click(confirm(ui));
  assert.match(ui.element.textContent, /review.changed/);
  assert.ok(!ui.element.querySelector('[role="status"]'));
});

test("partial intent is separate from charge and cannot use full-charge no-capture closure", async (t) => {
  const ui = await mount(
    StuckRefundReview,
    props({
      charge: charge({
        amountCents: 10_000,
        refundIntent: {
          id: "refund-1",
          status: "DEAD_LETTER",
          amountCents: 3000,
        },
      }),
    }),
  );
  t.after(() => ui.unmount());
  assert.match(ui.element.textContent, /review.chargeAmount:BRL 10000/);
  assert.match(ui.element.textContent, /refundDeadLetter.amount:BRL 3000/);
  assert.equal(trigger(ui, "close").disabled, true);
  assert.equal(trigger(ui, "redrive").disabled, false);
  assert.match(ui.element.textContent, /review.capturePresent/);
});

test("full no-capture closure requires checking the provider", async (t) => {
  const ui = await mount(StuckRefundReview, props());
  t.after(() => ui.unmount());
  await click(trigger(ui, "close"));
  assert.match(ui.element.textContent, /review.providerCheck/);
});

let query;
let queryOptions;
let online = true;
let reverseAllowed = true;
let supportSession;
const remoteState = loadComponent("lib/remote-data-state.ts");
const { StuckChargesSection } = loadComponent(
  "components/reports/GatewayPanel.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "@tanstack/react-query": {
      keepPreviousData: (data) => data,
      useQuery: (options) => {
        queryOptions = options;
        return query;
      },
    },
    "../../auth/permissions": {
      usePermissions: () => ({
        user: {
          id: "user",
          tenantId: "tenant",
          branchId: "branch",
          supportSession,
        },
        can: (permission) =>
          permission !== "bill.payment.reverse" || reverseAllowed,
      }),
    },
    "../remote-data/use-online-status": { useOnlineStatus: () => online },
    "../../lib/remote-data-state": remoteState,
    "./StuckRefundReview": { StuckRefundReview: () => null },
    "../../lib/stuck-charge-link": {
      stuckKindFromSearch: () => null,
      stuckChargeIdFromSearch: () => null,
      stuckChargeHref: () => "/app/reports/gateway",
    },
    "../../ui/formatters": {
      formatCurrency: String,
      formatDate: String,
      formatDateTime: String,
    },
    "../../lib/api": {
      CHARGE_ATTENTION_KINDS: ["REFUND_DEAD_LETTER"],
      api: { payments: {} },
    },
  },
);

function freshQuery(overrides = {}) {
  return {
    isSuccess: true,
    isPending: false,
    isFetching: false,
    isError: false,
    isPlaceholderData: false,
    dataUpdatedAt: Date.now(),
    data: {
      data: [
        charge({
          attention: "REFUND_DEAD_LETTER",
          updatedAt: "2026-09-23T00:00:00Z",
        }),
      ],
      total: 1,
      summary: { byKind: { REFUND_DEAD_LETTER: 1 } },
    },
    refetch: async () => query,
    ...overrides,
  };
}
for (const scenario of [
  "fresh",
  "stale",
  "placeholder",
  "offline",
  "forbidden",
  "permission",
  "noTimestamp",
  "support",
]) {
  test(`queue review authority is fail-closed: ${scenario}`, async (t) => {
    online = scenario !== "offline";
    supportSession =
      scenario === "support"
        ? { id: "support-1", scope: "READ_ONLY" }
        : undefined;
    reverseAllowed = scenario !== "permission";
    query = freshQuery(
      scenario === "stale"
        ? { dataUpdatedAt: Date.now() - 120_000 }
        : scenario === "placeholder"
          ? { isPlaceholderData: true }
          : scenario === "forbidden"
            ? { isError: true, error: { status: 403 } }
            : scenario === "noTimestamp"
              ? { dataUpdatedAt: 0 }
              : {},
    );
    const ui = await mount(StuckChargesSection, { token: "fixture" });
    t.after(() => ui.unmount());
    const button = [...ui.element.querySelectorAll("button")].find(
      (element) =>
        element.textContent === "billing.providerRefund.review.action",
    );
    if (scenario === "permission") assert.equal(button, undefined);
    else assert.equal(button.disabled, scenario !== "fresh");
  });
}

test("placeholder preserves same-scope filters and rejects other branch/session", async (t) => {
  online = true;
  reverseAllowed = true;
  supportSession = undefined;
  query = freshQuery();
  const ui = await mount(StuckChargesSection, { token: "fixture" });
  t.after(() => ui.unmount());
  const previous = { data: [charge()] };
  assert.equal(
    queryOptions.placeholderData(previous, {
      queryKey: [
        "payment-charges-attention",
        queryOptions.queryKey[1],
        "REFUND_DEAD_LETTER",
        50,
      ],
    }),
    previous,
  );
  assert.equal(
    queryOptions.placeholderData(previous, {
      queryKey: ["payment-charges-attention", "other-scope", null, 50],
    }),
    undefined,
  );
  assert.equal(queryOptions.placeholderData(previous, undefined), undefined);
});
