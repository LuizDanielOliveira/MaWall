import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  input,
  waitFor,
} from "./test-support/component-harness.mjs";
import {
  ApiError,
  openCheckout,
} from "./test-support/waiter-checkout-harness.mjs";

const key = ["bill", "session", "session-1"];
const receipt = (overrides = {}) => ({
  id: "receipt-existing",
  intentId: "intent-existing",
  version: 1,
  method: "CASH",
  amountCents: 2200,
  status: "PENDING_REVIEW",
  billSplitId: null,
  declaredBy: "operator",
  declaredByName: "Garçom Joana",
  declaredAt: "2026-10-17T12:00:00Z",
  note: null,
  proofReference: null,
  reviewNote: null,
  paymentId: null,
  ...overrides,
});
const open = (options = {}) =>
  openCheckout({
    ...options,
    bill: {
      status: "PAYMENT_REQUESTED",
      ...options.bill,
    },
  });
async function fill(view, amount = "22,00", method = "CASH") {
  await waitFor(() => view.q('[name="receiptAmount"]'));
  await input(view.q('[name="receiptMethod"]'), method);
  await input(view.q('[name="receiptAmount"]'), amount);
}
const submit = (view) =>
  click(view.q('.wt-receipt-declaration-form button[type="submit"]'));

for (const method of [
  "CASH",
  "PIX_EXTERNAL",
  "DEBIT_MACHINE",
  "CREDIT_MACHINE",
  "VOUCHER",
]) {
  test(`${method}: reports external receipt with proof and actor, without confirming payment`, async () => {
    const view = await open();
    try {
      await fill(view, "22,00", method);
      await input(view.q('[name="receiptReference"]'), "  transação-123  ");
      await input(
        view.q('[name="receiptNote"]'),
        "  Cliente entregou ao garçom  ",
      );
      await submit(view);
      await waitFor(() => view.q('[data-receipt-status="PENDING_REVIEW"]'));
      assert.equal(view.server.calls.length, 1);
      assert.deepEqual(view.server.calls[0], {
        method: "declareReceipt",
        id: "bill-1",
        body: {
          method,
          amountCents: 2200,
          expectedRemainingCents: 2200,
          proofReference: "transação-123",
          note: "Cliente entregou ao garçom",
        },
        scope: { tenantId: "tenant", branchId: "branch", userId: "operator" },
      });
      const current = view.client.getQueryData(key);
      assert.equal(current.status, "PAYMENT_REQUESTED");
      assert.equal(current.paidCents, 0);
      assert.deepEqual(current.payments, []);
      assert.equal(view.server.session().status, "OPEN");
      assert.equal(Boolean(view.q(".wt-receipt-declaration-form")), false);
      assert.match(view.element.textContent, /receipt\.allDeclared/);
      assert.match(view.element.textContent, /Garçom Joana/);
      assert.match(view.element.textContent, /transação-123/);
      assert.equal(view.server.clearedIntents.length, 1);
    } finally {
      await view.cleanup();
    }
  });
}

test("partial and mixed receipts reserve only undeclared balance while keeping cashier amount unchanged", async () => {
  const view = await open();
  try {
    await fill(view, "10,00");
    await submit(view);
    await waitFor(() => view.q('[data-receipt-status="PENDING_REVIEW"]'));
    assert.equal(view.q('[name="receiptAmount"]').placeholder, "money:1200");
    await fill(view, "12,00", "PIX_EXTERNAL");
    await submit(view);
    await waitFor(() => view.q(".wt-receipt-history").children.length === 2);
    assert.deepEqual(
      view.server.calls.map((row) => row.body.amountCents),
      [1000, 1200],
    );
    assert.equal(view.server.calls[1].body.expectedRemainingCents, 2200);
    assert.equal(view.server.bill.paidCents, 0);
    assert.deepEqual(view.server.bill.payments, []);
    assert.equal(Boolean(view.q(".wt-receipt-declaration-form")), false);
  } finally {
    await view.cleanup();
  }
});

test("double tap posts once and never invents pending review before HTTP confirmation", async () => {
  const delay = deferred();
  const view = await open({ declarationDelay: delay.promise });
  try {
    await fill(view);
    const button = view.q('.wt-receipt-declaration-form button[type="submit"]');
    await act(async () => {
      button.click();
      button.click();
    });
    await waitFor(() => view.server.calls.length === 1);
    assert.equal(view.q(".wt-receipt-history").children.length, 0);
    assert.equal(view.q("fieldset").disabled, true);
    delay.resolve();
    await waitFor(() => view.q('[data-receipt-status="PENDING_REVIEW"]'));
    assert.equal(view.server.calls.length, 1);
  } finally {
    delay.resolve();
    await view.cleanup();
  }
});

test("lost HTTP response locks the exact intent and retries without creating a second receipt", async () => {
  const view = await open({
    declarationLostResponseError: new ApiError("lost", 0),
  });
  try {
    await fill(view, "10,00", "PIX_EXTERNAL");
    await submit(view);
    await waitFor(() => view.button("waiter.checkout.receipt.retry"));
    assert.equal(view.q("fieldset").disabled, true);
    assert.equal(view.server.clearedIntents.length, 0);
    const first = structuredClone(view.server.calls[0].body);
    view.server.declarationLostResponseError = null;
    await click(view.button("waiter.checkout.receipt.retry"));
    await waitFor(() => view.q('[data-receipt-status="PENDING_REVIEW"]'));
    assert.deepEqual(view.server.calls[1].body, first);
    assert.equal(view.server.bill.receiptDeclarations.length, 1);
    assert.equal(view.server.bill.paidCents, 0);
    assert.equal(view.server.clearedIntents.length, 1);
  } finally {
    await view.cleanup();
  }
});

test("cashier rejection remains visible and releases capacity for a corrected declaration", async () => {
  const view = await open({
    bill: {
      receiptDeclarations: [
        receipt({
          status: "REJECTED",
          version: 2,
          reviewNote: "PIX não localizado",
          proofReference: "ref-antiga",
        }),
      ],
    },
  });
  try {
    await waitFor(() => view.q('[data-receipt-status="REJECTED"]'));
    assert.match(view.element.textContent, /PIX não localizado/);
    assert.match(view.element.textContent, /ref-antiga/);
    await fill(view, "22,00", "PIX_EXTERNAL");
    await input(view.q('[name="receiptReference"]'), "ref-corrigida");
    await submit(view);
    await waitFor(() => view.q(".wt-receipt-history").children.length === 2);
    assert.equal(view.server.bill.receiptDeclarations[0].status, "REJECTED");
    assert.equal(view.server.bill.paidCents, 0);
  } finally {
    await view.cleanup();
  }
});

test("only a canonical cashier receipt changes confirmed balance and keeps declarations as history", async () => {
  const view = await open({ bill: { receiptDeclarations: [receipt()] } });
  try {
    await waitFor(() => view.q('[data-receipt-status="PENDING_REVIEW"]'));
    assert.equal(Boolean(view.q(".wt-receipt-declaration-form")), false);
    await view.publishBill({
      status: "PAID",
      paidCents: 2200,
      receiptDeclarations: [
        receipt({ status: "CONFIRMED", version: 2, paymentId: "payment-1" }),
      ],
    });
    await waitFor(() => view.q('[data-receipt-status="CONFIRMED"]'));
    assert.equal(view.q("h2").textContent, "waiter.checkout.handoff.paidTitle");
    assert.deepEqual(view.server.calls, []);
  } finally {
    await view.cleanup();
  }
});

test("branch disallowing partial payments requires the entire official remaining amount", async () => {
  const view = await open({ allowPartialPayments: false });
  try {
    await fill(view, "10,00");
    assert.equal(view.q('button[type="submit"]').disabled, true);
    assert.match(view.element.textContent, /receipt\.fullAmountRequired/);
    await fill(view);
    assert.equal(view.q('button[type="submit"]').disabled, false);
  } finally {
    await view.cleanup();
  }
});

for (const invalid of ["0", "-1", "22,001", "23,00", "abc"]) {
  test(`invalid or excessive amount ${invalid} cannot submit`, async () => {
    const view = await open();
    try {
      await fill(view, invalid);
      assert.equal(view.q('button[type="submit"]').disabled, true);
      await submit(view);
      assert.deepEqual(view.server.calls, []);
    } finally {
      await view.cleanup();
    }
  });
}

test("en-US decimal input uses the canonical locale parser", async () => {
  const view = await open({ locale: "en-US" });
  try {
    await fill(view, "10.25");
    await submit(view);
    await waitFor(() => view.server.calls.length === 1);
    assert.equal(view.server.calls[0].body.amountCents, 1025);
  } finally {
    await view.cleanup();
  }
});

test("existing splits reserve pending declarations and send the selected split identity", async () => {
  const view = await open({
    bill: {
      splits: [
        { id: "split-1", name: "Ana", totalCents: 1100, payments: [] },
        { id: "split-2", name: "Beto", totalCents: 1100, payments: [] },
      ],
      receiptDeclarations: [
        receipt({ amountCents: 1000, billSplitId: "split-1" }),
      ],
    },
  });
  try {
    await fill(view, "1,00");
    assert.equal(view.q('[name="receiptAmount"]').placeholder, "money:100");
    await input(view.q('[name="receiptSplit"]'), "split-2");
    await fill(view, "11,00", "DEBIT_MACHINE");
    await submit(view);
    await waitFor(() => view.server.calls.length === 1);
    assert.equal(view.server.calls[0].body.billSplitId, "split-2");
    assert.equal(view.server.calls[0].body.amountCents, 1100);
  } finally {
    await view.cleanup();
  }
});

for (const [name, options] of [
  ["no request permission", { permissions: ["bill.view"] }],
  ["demo", { demoMode: true }],
  ["missing receipt projection", { bill: { receiptDeclarations: undefined } }],
  ["open bill before handoff", { bill: { status: "OPEN" } }],
]) {
  test(`${name} cannot post a declaration`, async () => {
    const view = await open(options);
    try {
      await waitFor(() => view.q(".wt-receipt-declarations"));
      const button = view.q(
        '.wt-receipt-declaration-form button[type="submit"]',
      );
      assert.ok(!button || button.disabled);
      assert.deepEqual(view.server.calls, []);
    } finally {
      await view.cleanup();
    }
  });
}

for (const changed of [
  "token",
  "userId",
  "bill.view",
  "bill.request_payment",
]) {
  test(`late receipt after ${changed} changes cannot write cache or acknowledge intent`, async () => {
    const delay = deferred();
    const view = await open({ declarationDelay: delay.promise });
    try {
      await fill(view);
      await submit(view);
      await waitFor(() => view.server.calls.length === 1);
      if (changed.includes("."))
        view.server.permissions = view.server.permissions.filter(
          (permission) => permission !== changed,
        );
      else view.server[changed] = "next-identity";
      await view.render();
      delay.resolve();
      await waitFor(
        () =>
          !view.q('button[type="submit"]') ||
          !view.q('button[type="submit"]').textContent.includes("sending"),
      );
      assert.equal(view.client.getQueryData(key).receiptDeclarations.length, 0);
      assert.equal(view.server.clearedIntents.length, 0);
      assert.equal(view.server.haptics.includes("success"), false);
    } finally {
      delay.resolve();
      await view.cleanup();
    }
  });
}

test("a newer cashier review survives a delayed create response while the confirmed intent is cleared", async () => {
  const delay = deferred();
  const view = await open({ declarationDelay: delay.promise });
  try {
    await fill(view, "10,00");
    await submit(view);
    await waitFor(() => view.server.calls.length === 1);
    const created = view.server.bill.receiptDeclarations[0];
    await view.publishBill({
      receiptDeclarations: [
        { ...created, version: 2, status: "REJECTED", reviewNote: "Duplicado" },
      ],
    });
    delay.resolve();
    await waitFor(() => view.server.clearedIntents.length === 1);
    assert.equal(
      view.client.getQueryData(key).receiptDeclarations[0].status,
      "REJECTED",
    );
    assert.match(view.element.textContent, /Duplicado/);
    assert.equal(view.q('[name="receiptAmount"]').value, "");
  } finally {
    delay.resolve();
    await view.cleanup();
  }
});

for (const kind of ["removed", "replaced", "forbidden"]) {
  test(`${kind} query cannot be repopulated by a late declaration`, async () => {
    const delay = deferred();
    const view = await open({ declarationDelay: delay.promise });
    try {
      await fill(view);
      await submit(view);
      await waitFor(() => view.server.calls.length === 1);
      const query = view.client
        .getQueryCache()
        .find({ queryKey: key, exact: true });
      if (kind === "forbidden")
        query.setState({ error: new ApiError("Denied", 403), status: "error" });
      else {
        view.client.removeQueries({ queryKey: key, exact: true });
        if (kind === "replaced")
          view.client.setQueryData(key, {
            ...view.server.bill,
            receiptDeclarations: [],
          });
      }
      delay.resolve();
      await waitFor(
        () => !view.q('button[type="submit"]')?.textContent.includes("sending"),
      );
      assert.equal(view.server.clearedIntents.length, 0);
      assert.equal(view.server.haptics.includes("success"), false);
    } finally {
      delay.resolve();
      await view.cleanup();
    }
  });
}

test("ambiguous idempotency 409 after a lost response keeps the original envelope locked", async () => {
  const view = await open({
    declarationLostResponseError: new ApiError("lost", 0),
  });
  try {
    await fill(view, "10,00");
    await submit(view);
    await waitFor(() => view.button("waiter.checkout.receipt.retry"));
    view.server.declarationLostResponseError = null;
    view.server.declarationFailure = new ApiError(
      "working",
      409,
      "IDEMPOTENCY_IN_PROGRESS",
    );
    await click(view.button("waiter.checkout.receipt.retry"));
    await waitFor(
      () =>
        view.server.calls.length === 2 &&
        view.button("waiter.checkout.receipt.retry"),
    );
    assert.equal(view.q("fieldset").disabled, true);
    assert.equal(view.server.clearedIntents.length, 0);
    view.server.declarationFailure = null;
    await click(view.button("waiter.checkout.receipt.retry"));
    await waitFor(() => view.server.clearedIntents.length === 1);
    assert.equal(view.server.bill.receiptDeclarations.length, 1);
    assert.deepEqual(
      view.server.calls.map((call) => call.body),
      Array(3).fill(view.server.calls[0].body),
    );
  } finally {
    await view.cleanup();
  }
});

test("authority revoked while acquiring the persistent intent prevents the HTTP write", async () => {
  const delay = deferred();
  const view = await open({ beforeSendDelay: delay.promise });
  try {
    await fill(view);
    await submit(view);
    view.server.permissions = ["bill.view"];
    await view.render();
    delay.resolve();
    await waitFor(() => view.server.receiptAttempts === 1);
    assert.deepEqual(view.server.calls, []);
    assert.equal(view.server.clearedIntents.length, 0);
  } finally {
    delay.resolve();
    await view.cleanup();
  }
});

test("a complete split remains declarable when partial payments are disabled", async () => {
  const view = await open({
    allowPartialPayments: false,
    bill: {
      totalCents: 10000,
      subtotalCents: 10000,
      serviceFeeCents: 0,
      splits: [
        { id: "split-a", name: "Ana", totalCents: 5000, payments: [] },
        { id: "split-b", name: "Beto", totalCents: 5000, payments: [] },
      ],
    },
  });
  try {
    await fill(view, "50,00");
    assert.equal(view.q('button[type="submit"]').disabled, false);
    await submit(view);
    await waitFor(() => view.server.calls.length === 1);
    assert.equal(view.server.calls[0].body.amountCents, 5000);
    assert.equal(view.server.calls[0].body.billSplitId, "split-a");
    assert.equal(view.server.calls[0].body.expectedRemainingCents, 10000);
  } finally {
    await view.cleanup();
  }
});

test("cashier completion during the declaration request is never downgraded and clears the confirmed intent", async () => {
  const delay = deferred();
  const view = await open({ declarationDelay: delay.promise });
  try {
    await fill(view);
    await submit(view);
    await waitFor(() => view.server.calls.length === 1);
    await view.publishBill({
      status: "CLOSED",
      paidCents: 2200,
      receiptDeclarations: view.server.bill.receiptDeclarations.map((row) => ({
        ...row,
        status: "CONFIRMED",
        version: 2,
        paymentId: "cashier-payment",
      })),
      payments: [{ id: "cashier-payment", method: "CASH", amountCents: 2200 }],
    });
    delay.resolve();
    await waitFor(() => view.server.clearedIntents.length === 1);
    assert.equal(view.client.getQueryData(key).status, "CLOSED");
    assert.equal(view.client.getQueryData(key).paidCents, 2200);
    assert.equal(
      view.q("h2").textContent,
      "waiter.checkout.handoff.closedTitle",
    );
    assert.equal(Boolean(view.q(".wt-receipt-declaration-form")), false);
  } finally {
    delay.resolve();
    await view.cleanup();
  }
});

test("revoking bill.view hides previously cached bill amounts and receipt proof", async () => {
  const view = await open({
    bill: {
      receiptDeclarations: [receipt({ proofReference: "sensitive-proof" })],
    },
  });
  try {
    await waitFor(() => view.q(".wt-receipt-declarations"));
    view.server.permissions = [];
    await view.render();
    assert.equal(Boolean(view.q(".wt-cashier-handoff")), false);
    assert.equal(Boolean(view.q(".wt-receipt-declarations")), false);
    assert.doesNotMatch(view.element.textContent, /money:|sensitive-proof/);
    assert.match(view.element.textContent, /billHidden/);
  } finally {
    await view.cleanup();
  }
});
