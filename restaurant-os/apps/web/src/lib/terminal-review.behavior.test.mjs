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
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const { ApiError } = loadComponent("lib/api-error.ts");
const h = React.createElement;
const charge = {
  id: "charge-1",
  amountCents: 4250,
  billId: "bill-1",
  billSplitId: null,
};
const viewOf = (phase) => ({
  chargeId: charge.id,
  protocol: "orders",
  phase,
  revision: "r1",
  amountCents: 4250,
  billId: "bill-1",
  billSplitId: null,
  settled: false,
  connection: "live",
  device: { label: "Salao", publicId: "terminal-1", virtual: true },
});
const button = (view, text) =>
  [...view.element.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  );
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

async function open({
  phase = "REVIEW",
  canReview = () => true,
  canRefund = () => true,
  reread,
  failures = [],
} = {}) {
  const calls = [];
  let reads = 0,
    keys = 0;
  const current = viewOf(phase);
  const api = {
    read: async (...args) => {
      calls.push(["read", args[1]]);
      reads++;
      return reads > 1 && reread ? await reread() : structuredClone(current);
    },
    review: async (...args) => {
      calls.push(["review", ...args.slice(1, 4)]);
      if (failures.length) throw failures.shift();
      return viewOf("REVIEW_SEARCHING");
    },
    adopt: async (...args) => {
      calls.push(["adopt", ...args.slice(1, 3), args[4]]);
      if (failures.length) throw failures.shift();
      return viewOf("POSTING");
    },
    refund: async (...args) => {
      calls.push(["refund", ...args.slice(1, 4), args[5]]);
      if (failures.length) throw failures.shift();
      return { chargeId: charge.id, refundIntentId: "refund-1", queued: true };
    },
  };
  const { TerminalChargeReview } = loadComponent(
    "components/reports/TerminalChargeReview.tsx",
    {
      "../../lib/api": { newIdempotencyKey: () => `gesture-${++keys}` },
      "../../lib/api-error": { ApiError },
      "../../lib/terminal-review-api": { terminalReviewApi: api },
      "../../lib/operator-error": {
        serverErrorCode: (err) => err.payload?.code ?? null,
        operatorErrorMessage: (_error, _t, fallback) => fallback,
      },
      "../../ui/formatters": { formatCurrency: (value) => `R$ ${value}` },
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const props = {
    token: "session",
    scopeKey: "tenant:branch:user",
    charge,
    canReview,
    canRefund,
    onClose() {},
  };
  const mounted = await mount(TerminalChargeReview, props, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  await waitFor(() => mounted.element.textContent.includes("Salao"));
  return {
    ...mounted,
    calls,
    props,
    close: async () => {
      await mounted.unmount();
      client.clear();
    },
  };
}

test("human review re-reads before posting and reports a saved decision, not fabricated settlement", async () => {
  const view = await open();
  try {
    await click(
      button(view, "reports.terminalReview.actions.approved_on_device"),
    );
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() =>
      view.element.textContent.includes("reports.terminalReview.reviewSaved"),
    );
    assert.deepEqual(
      view.calls.slice(0, 3).map((call) => call[0]),
      ["read", "read", "review"],
    );
    assert.equal(view.calls[2][2], "approved_on_device");
  } finally {
    await view.close();
  }
});

test("a changed payment between opening and confirmation is never adopted", async () => {
  const view = await open({
    phase: "LATE_PAYMENT",
    reread: () => ({ ...viewOf("COMPLETED"), settled: true }),
  });
  try {
    await click(button(view, "reports.terminalReview.actions.adopt"));
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.equal(
      view.calls.some((call) => call[0] === "adopt"),
      false,
    );
  } finally {
    await view.close();
  }
});

test("refund needs its own permission and reason, and only claims it was queued", async () => {
  const denied = await open({ phase: "LATE_PAYMENT", canRefund: () => false });
  try {
    assert.equal(
      button(denied, "reports.terminalReview.actions.refund"),
      undefined,
    );
  } finally {
    await denied.close();
  }
  const view = await open({ phase: "LATE_PAYMENT" });
  try {
    await click(button(view, "reports.terminalReview.actions.refund"));
    assert.equal(
      button(view, "reports.terminalReview.confirmAction").disabled,
      true,
    );
    await input(
      view.element.querySelector("textarea"),
      "Pagamento tardio duplicado",
    );
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() =>
      view.element.textContent.includes("reports.terminalReview.refundQueued"),
    );
    assert.equal(
      view.calls.find((call) => call[0] === "refund")[2],
      "Pagamento tardio duplicado",
    );
  } finally {
    await view.close();
  }
});

test("lost authority during the pre-command read prevents the mutation", async () => {
  const pending = deferred();
  let allowed = true;
  const view = await open({
    reread: () => pending.promise,
    canReview: () => allowed,
  });
  try {
    await click(
      button(view, "reports.terminalReview.actions.not_approved_on_device"),
    );
    await click(button(view, "reports.terminalReview.confirmAction"));
    allowed = false;
    await act(async () => pending.resolve(viewOf("REVIEW")));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.equal(
      view.calls.some((call) => call[0] === "review"),
      false,
    );
  } finally {
    await view.close();
  }
});

test("unmount during re-read prevents later dispatch", async () => {
  const pending = deferred();
  const view = await open({ reread: () => pending.promise });
  await click(
    button(view, "reports.terminalReview.actions.approved_on_device"),
  );
  await click(button(view, "reports.terminalReview.confirmAction"));
  await view.close();
  await act(async () => pending.resolve(viewOf("REVIEW")));
  assert.equal(
    view.calls.some((call) => call[0] === "review"),
    false,
  );
});

test("retry after uncertain transport keeps the command key", async () => {
  const view = await open({ failures: [new ApiError("timeout", 0, null)] });
  try {
    await click(
      button(view, "reports.terminalReview.actions.approved_on_device"),
    );
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() =>
      view.element.textContent.includes("reports.terminalReview.reviewSaved"),
    );
    const requests = view.calls.filter((call) => call[0] === "review");
    assert.equal(requests.length, 2);
    assert.equal(requests[0][3], requests[1][3]);
  } finally {
    await view.close();
  }
});

test("already posted or unknown phases cannot expose financial actions", async () => {
  for (const phase of ["COMPLETED", "POST_BLOCKED", "FUTURE_PHASE"]) {
    const view = await open({ phase });
    try {
      assert.equal(
        button(view, "reports.terminalReview.actions.adopt"),
        undefined,
      );
      assert.equal(
        button(view, "reports.terminalReview.actions.refund"),
        undefined,
      );
    } finally {
      await view.close();
    }
  }
});

test("orphan order refund requests provider reference only when required, then submits it for server verification", async () => {
  const view = await open({
    phase: "LATE_PAYMENT",
    failures: [
      new ApiError("reference required", 409, {
        code: "TERMINAL_ORDER_REFERENCE_REQUIRED",
      }),
    ],
  });
  try {
    await click(button(view, "reports.terminalReview.actions.refund"));
    assert.equal(view.element.querySelector("input"), null);
    await input(
      view.element.querySelector("textarea"),
      "Pagamento tardio duplicado",
    );
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() => view.element.querySelector("input"));
    assert.equal(
      button(view, "reports.terminalReview.confirmAction").disabled,
      true,
    );
    await input(view.element.querySelector("input"), "ORD0123456789");
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() =>
      view.element.textContent.includes("reports.terminalReview.refundQueued"),
    );
    const requests = view.calls.filter((call) => call[0] === "refund");
    assert.equal(requests.length, 2);
    assert.equal(requests[0][4], undefined);
    assert.equal(requests[1][4], "ORD0123456789");
    assert.notEqual(requests[0][3], requests[1][3]);
  } finally {
    await view.close();
  }
});

test("orphan adoption cannot proceed without recovering the provider order reference", async () => {
  const view = await open({
    phase: "LATE_PAYMENT",
    failures: [
      new ApiError("reference required", 409, {
        code: "TERMINAL_ORDER_REFERENCE_REQUIRED",
      }),
    ],
  });
  try {
    await click(button(view, "reports.terminalReview.actions.adopt"));
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() => view.element.querySelector("input"));
    assert.equal(
      button(view, "reports.terminalReview.confirmAction").disabled,
      true,
    );
    await input(view.element.querySelector("input"), "ORD0123456789");
    await click(button(view, "reports.terminalReview.confirmAction"));
    await waitFor(() =>
      view.element.textContent.includes("reports.terminalReview.reviewSaved"),
    );
    const requests = view.calls.filter((call) => call[0] === "adopt");
    assert.equal(requests.length, 2);
    assert.equal(requests[0][3], undefined);
    assert.equal(requests[1][3], "ORD0123456789");
    assert.notEqual(requests[0][2], requests[1][2]);
  } finally {
    await view.close();
  }
});
