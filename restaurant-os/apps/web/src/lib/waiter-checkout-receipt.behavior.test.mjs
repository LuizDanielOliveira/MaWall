import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  input,
  waitFor,
} from "./test-support/component-harness.mjs";
import {
  ApiError,
  openCheckout,
} from "./test-support/waiter-checkout-harness.mjs";

// Waiters can declare external receipts after handoff. Even a manager entering
// waiter mode cannot confirm payment or close a bill here.
for (const roles of [["waiter"], ["owner", "waiter"], ["cashier", "waiter"]]) {
  test(`waiter mode has no financial controls even with all permissions (${roles.join("+")})`, async () => {
    const view = await openCheckout({ roles });
    try {
      await waitFor(() => view.q(".wt-cashier-handoff"));
      assert.equal(
        view.q(
          'input,select,[data-testid="pix-qr"],.wt-terminal,.wt-payment-methods',
        ),
        null,
      );
      for (const action of [
        "register",
        "splitCreate",
        "pix",
        "terminal",
        "finishTable",
        "confirmRelease",
      ]) {
        assert.equal(view.button(`waiter.checkout.${action}`), null);
      }
      assert.match(
        view.element.textContent,
        /waiter\.checkout\.handoff\.cashierOnly/,
      );
      assert.deepEqual(view.server.calls, []);
    } finally {
      await view.cleanup();
    }
  });
}

test("handoff carries the note, preserves the unpaid balance and applies the server receipt", async () => {
  const view = await openCheckout();
  try {
    await waitFor(() => view.q("textarea"));
    await input(
      view.q("textarea"),
      "  Cliente vai receber no caixa principal  ",
    );
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(
      () =>
        view.q("h2")?.textContent === "waiter.checkout.handoff.waitingTitle",
    );
    assert.deepEqual(view.server.calls, [
      {
        method: "requestBill",
        id: "bill-1",
        body: { note: "Cliente vai receber no caixa principal" },
      },
    ]);
    assert.equal(view.server.bill.paidCents, 0);
    assert.equal(view.server.bill.status, "PAYMENT_REQUESTED");
    assert.equal(
      view.client.getQueryData(["bill", "session", "session-1"]).status,
      "PAYMENT_REQUESTED",
    );
    assert.match(view.q(".wt-payment-balance").textContent, /money:2200/);
    assert.match(view.element.textContent, /2 × Prato executivo/);
    assert.equal(view.button("waiter.detail.closeBill"), null);
    assert.ok(view.server.haptics.includes("success"));
  } finally {
    await view.cleanup();
  }
});

test("double tap sends once and does not claim success before the server confirms", async () => {
  let release;
  const requestDelay = new Promise((resolve) => {
    release = resolve;
  });
  const view = await openCheckout({ requestDelay });
  try {
    await waitFor(() => view.button("waiter.detail.closeBill"));
    const button = view.button("waiter.detail.closeBill");
    await act(async () => {
      button.click();
      button.click();
    });
    await waitFor(() => view.server.calls.length === 1);
    assert.equal(view.button("waiter.detail.closing").disabled, true);
    assert.equal(view.q("h2").textContent, "waiter.checkout.handoff.openTitle");
    release();
    await waitFor(
      () => view.q("h2").textContent === "waiter.checkout.handoff.waitingTitle",
    );
    assert.equal(view.server.calls.length, 1);
  } finally {
    release();
    await view.cleanup();
  }
});

test("a failed handoff keeps the note and can be retried without showing a payment receipt", async () => {
  const view = await openCheckout({
    requestFailure: new ApiError("Caixa temporariamente indisponível", 503),
  });
  try {
    await waitFor(() => view.q("textarea"));
    await input(view.q("textarea"), "Mesa pediu divisão no caixa");
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(() => view.q('[role="alert"]'));
    assert.match(view.q('[role="alert"]').textContent, /Caixa temporariamente/);
    assert.equal(view.q("textarea").value, "Mesa pediu divisão no caixa");
    assert.equal(view.server.bill.status, "OPEN");
    view.server.requestFailure = null;
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(
      () => view.q("h2").textContent === "waiter.checkout.handoff.waitingTitle",
    );
    assert.equal(view.server.calls.length, 2);
    assert.equal(view.q('[role="alert"]'), null);
  } finally {
    await view.cleanup();
  }
});

for (const [status, paidCents, title] of [
  ["PAYMENT_REQUESTED", 0, "waiting"],
  ["PARTIALLY_PAID", 500, "waiting"],
  ["PAID", 2200, "paid"],
  ["CLOSED", 2200, "closed"],
  ["CANCELLED", 0, "cancelled"],
]) {
  test(`${status} shows the canonical cashier state without any payment or close command`, async () => {
    const view = await openCheckout({ bill: { status, paidCents } });
    try {
      await waitFor(() => view.q(".wt-cashier-handoff"));
      assert.equal(
        view.q("h2").textContent,
        `waiter.checkout.handoff.${title}Title`,
      );
      assert.equal(view.q('textarea:not([name="receiptNote"])'), null);
      assert.equal(view.button("waiter.detail.closeBill"), null);
      assert.match(
        view.q(".wt-payment-balance").textContent,
        new RegExp(`money:${2200 - paidCents}`),
      );
      await click(view.button("waiter.checkout.handoff.backToTable"));
      assert.deepEqual(view.server.paths, ["/tables/table-1"]);
      assert.deepEqual(view.server.calls, []);
    } finally {
      await view.cleanup();
    }
  });
}

test("external cashier payment updates the visible balance without generating waiter writes", async () => {
  const view = await openCheckout({ bill: { status: "PAYMENT_REQUESTED" } });
  try {
    await waitFor(() => view.q(".wt-cashier-handoff"));
    await view.publishBill({ status: "PARTIALLY_PAID", paidCents: 1200 });
    assert.match(view.q(".wt-payment-balance").textContent, /money:1000/);
    await view.publishBill({ status: "CLOSED", paidCents: 2200 });
    assert.equal(
      view.q("h2").textContent,
      "waiter.checkout.handoff.closedTitle",
    );
    assert.deepEqual(view.server.calls, []);
  } finally {
    await view.cleanup();
  }
});

test("existing split balances and reversed payments remain visible as read-only cashier history", async () => {
  const payment = {
    id: "payment-1",
    method: "CASH",
    amountCents: 1000,
    createdAt: "2026-10-18T15:00:00.000Z",
    note: "Recebido no caixa principal",
    reversals: [{ amountCents: 300 }],
  };
  const view = await openCheckout({
    bill: {
      status: "PARTIALLY_PAID",
      paidCents: 700,
      payments: [payment],
      splits: [
        { id: "part-1", name: "Ana", totalCents: 1200, payments: [payment] },
      ],
    },
  });
  try {
    await waitFor(() => view.q(".wt-payments-panel"));
    assert.match(view.element.textContent, /Ana/);
    assert.match(
      view.element.textContent,
      /splitBalance\{"total":"money:1200","remaining":"money:500"\}/,
    );
    assert.match(
      view.q(".wt-payments-panel").textContent,
      /Recebido no caixa principal/,
    );
    assert.match(
      view.q(".wt-payments-panel").textContent,
      /reversed\{"amount":"money:300"\}/,
    );
    assert.match(view.q(".wt-payments-panel").textContent, /money:700/);
    assert.equal(
      Boolean(
        view.q(
          ".wt-payments-panel input, .wt-payments-panel select, .wt-payments-panel textarea",
        ),
      ),
      false,
    );
    assert.deepEqual(view.server.calls, []);
  } finally {
    await view.cleanup();
  }
});

test("an older in-flight bill read cannot roll a confirmed handoff back to OPEN", async () => {
  let resolveRead;
  const view = await openCheckout();
  try {
    await waitFor(() => view.button("waiter.detail.closeBill"));
    const oldBill = structuredClone(view.server.bill);
    view.server.readBill = () =>
      resolveRead
        ? Promise.resolve(structuredClone(view.server.bill))
        : new Promise((resolve) => {
            resolveRead = () => resolve(oldBill);
          });
    const read = view.client.refetchQueries({
      queryKey: ["bill", "session", "session-1"],
    });
    await waitFor(() => resolveRead);
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(
      () => view.q("h2").textContent === "waiter.checkout.handoff.waitingTitle",
    );
    await act(async () => {
      resolveRead();
      await read;
    });
    assert.equal(
      view.client.getQueryData(["bill", "session", "session-1"]).status,
      "PAYMENT_REQUESTED",
    );
    assert.equal(view.button("waiter.detail.closeBill"), null);
  } finally {
    resolveRead?.();
    await view.cleanup();
  }
});

test("a receipt from the prior authenticated session does not repopulate the next session cache", async () => {
  let release;
  const view = await openCheckout({
    requestDelay: new Promise((resolve) => {
      release = resolve;
    }),
  });
  try {
    await waitFor(() => view.button("waiter.detail.closeBill"));
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(() => view.server.calls.length === 1);
    view.server.token = "another-session";
    await view.render();
    await act(async () => release());
    await waitFor(() => !view.client.isMutating());
    assert.equal(
      view.client.getQueryData(["bill", "session", "session-1"]).status,
      "OPEN",
    );
    assert.equal(view.client.getQueryData(["bill", "bill-1"]), undefined);
    assert.equal(view.server.haptics.includes("success"), false);
  } finally {
    release();
    await view.cleanup();
  }
});

for (const permission of ["bill.view", "bill.request_payment"]) {
  test(`revoking ${permission} during the request prevents its receipt from writing the cache`, async () => {
    let release;
    const view = await openCheckout({
      requestDelay: new Promise((resolve) => {
        release = resolve;
      }),
    });
    try {
      await waitFor(() => view.button("waiter.detail.closeBill"));
      await click(view.button("waiter.detail.closeBill"));
      await waitFor(() => view.server.calls.length === 1);
      view.server.permissions = view.server.permissions.filter(
        (value) => value !== permission,
      );
      await view.render();
      await act(async () => release());
      await waitFor(() => !view.client.isMutating());
      assert.equal(
        view.client.getQueryData(["bill", "session", "session-1"]).status,
        "OPEN",
      );
      assert.equal(view.server.haptics.includes("success"), false);
    } finally {
      release();
      await view.cleanup();
    }
  });
}

test("a forbidden query cannot be restored by a late successful handoff receipt", async () => {
  let release;
  const view = await openCheckout({
    requestDelay: new Promise((resolve) => {
      release = resolve;
    }),
  });
  try {
    await waitFor(() => view.button("waiter.detail.closeBill"));
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(() => view.server.calls.length === 1);
    const query = view.client
      .getQueryCache()
      .find({ queryKey: ["bill", "session", "session-1"], exact: true });
    await act(async () =>
      query.setState({
        data: undefined,
        error: new ApiError("Forbidden", 403),
        status: "error",
      }),
    );
    await act(async () => release());
    await waitFor(() => !view.client.isMutating());
    assert.equal(query.state.status, "error");
    assert.equal(query.state.data, undefined);
    assert.equal(view.server.haptics.includes("success"), false);
  } finally {
    release();
    await view.cleanup();
  }
});

for (const updated of [
  { status: "PARTIALLY_PAID", paidCents: 1000 },
  { status: "PAID", paidCents: 2200 },
  { status: "CLOSED", paidCents: 2200 },
  { status: "CANCELLED", paidCents: 0 },
  { status: "OPEN", paidCents: 0 },
]) {
  test(`newer cashier state ${updated.status} is never rolled back by a delayed handoff`, async () => {
    let release;
    const view = await openCheckout({
      requestDelay: new Promise((resolve) => {
        release = resolve;
      }),
      bill: { updatedAt: "2026-10-18T15:00:00.000Z" },
    });
    try {
      await waitFor(() => view.button("waiter.detail.closeBill"));
      view.server.receipt = {
        ...structuredClone(view.server.bill),
        status: "PAYMENT_REQUESTED",
        updatedAt: "2026-10-18T15:00:01.000Z",
      };
      await click(view.button("waiter.detail.closeBill"));
      await waitFor(() => view.server.calls.length === 1);
      await view.publishBill({
        ...updated,
        updatedAt: "2026-10-18T15:00:02.000Z",
      });
      await act(async () => release());
      await waitFor(() => !view.client.isMutating());
      const current = view.client.getQueryData([
        "bill",
        "session",
        "session-1",
      ]);
      assert.equal(current.status, updated.status);
      assert.equal(current.paidCents, updated.paidCents);
      assert.equal(current.updatedAt, "2026-10-18T15:00:02.000Z");
    } finally {
      release();
      await view.cleanup();
    }
  });
}

test("a removed query that was recreated is a different target and cannot receive the old request", async () => {
  let release;
  const view = await openCheckout({
    requestDelay: new Promise((resolve) => {
      release = resolve;
    }),
  });
  try {
    await waitFor(() => view.button("waiter.detail.closeBill"));
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(() => view.server.calls.length === 1);
    const key = ["bill", "session", "session-1"];
    await act(async () => {
      view.client.removeQueries({ queryKey: key, exact: true });
      view.client.setQueryData(key, {
        ...structuredClone(view.server.bill),
        status: "OPEN",
      });
    });
    await view.render();
    await act(async () => release());
    await waitFor(() => !view.client.isMutating());
    assert.equal(view.client.getQueryData(key).status, "OPEN");
    assert.equal(view.server.haptics.includes("success"), false);
  } finally {
    release();
    await view.cleanup();
  }
});
