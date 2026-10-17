import assert from "node:assert/strict";
import test from "node:test";
import { act, click, waitFor } from "./test-support/component-harness.mjs";
import {
  ApiError,
  openCheckout,
} from "./test-support/waiter-checkout-harness.mjs";

for (const [status, title, role] of [
  [404, "sessionWithoutBill", "status"],
  [500, "billUnavailable", "alert"],
]) {
  test(`missing bill ${status} explains the cause and permits retry and back`, async () => {
    const view = await openCheckout({
      billFailure: new ApiError("Servidor indisponível", status),
    });
    try {
      await waitFor(() => view.q(`.wt-empty[role="${role}"]`));
      assert.equal(
        view.q(".wt-empty span").textContent,
        `waiter.checkout.errors.${title}`,
      );
      await click(view.back());
      assert.deepEqual(view.server.paths, ["/tables/table-1"]);
      view.server.billFailure = null;
      await click(view.button("waiter.shell.retry"));
      await waitFor(() => view.button("waiter.detail.closeBill"));
      assert.deepEqual(view.server.calls, []);
    } finally {
      await view.cleanup();
    }
  });
}

test("failed refresh preserves the readable cached bill and warns that it may be stale", async () => {
  const view = await openCheckout();
  try {
    await waitFor(() => view.q(".wt-cashier-handoff"));
    view.server.billFailure = new ApiError("Servidor indisponível", 503);
    await act(async () =>
      view.client.refetchQueries({
        queryKey: ["bill", "session", "session-1"],
      }),
    );
    await waitFor(() => view.q('[role="alert"]'));
    assert.match(view.q('[role="alert"]').textContent, /staleBill/);
    assert.ok(view.q(".wt-cashier-handoff"));
    assert.equal(view.q(".wt-empty"), null);
  } finally {
    await view.cleanup();
  }
});

for (const [reason, options, message] of [
  [
    "permission",
    { permissions: ["bill.view"] },
    "waiter.permissions.billRequest",
  ],
  [
    "draft",
    { orders: [{ id: "draft", status: "DRAFT" }] },
    "waiter.detail.hintDraft",
  ],
  ["production", { pendingProduction: true }, "waiter.detail.closeBillBlocked"],
  ["demo", { demoMode: true }, "waiter.demo.readOnly"],
]) {
  test(`${reason} prevents sending and explains the required next step`, async () => {
    const view = await openCheckout(options);
    try {
      await waitFor(() => view.button("waiter.detail.closeBill"));
      assert.equal(view.button("waiter.detail.closeBill").disabled, true);
      assert.equal(view.q(".wt-blocked-reason").textContent, message);
      await click(view.button("waiter.detail.closeBill"));
      assert.deepEqual(view.server.calls, []);
    } finally {
      await view.cleanup();
    }
  });
}

test("branch policy permits handoff during production when its blocking rule is disabled", async () => {
  const view = await openCheckout({
    pendingProduction: true,
    blockPending: false,
  });
  try {
    await waitFor(() => view.button("waiter.detail.closeBill"));
    assert.equal(view.button("waiter.detail.closeBill").disabled, false);
    await click(view.button("waiter.detail.closeBill"));
    await waitFor(() => view.server.calls.length === 1);
    assert.equal(view.server.calls[0].method, "requestBill");
  } finally {
    await view.cleanup();
  }
});

test("zero balance from an empty open bill does not fabricate a paid or closed receipt", async () => {
  const view = await openCheckout({
    bill: { totalCents: 0, subtotalCents: 0, serviceFeeCents: 0, items: [] },
  });
  try {
    await waitFor(() => view.q(".wt-cashier-handoff"));
    assert.equal(view.q("h2").textContent, "waiter.checkout.handoff.openTitle");
    assert.equal(view.button("waiter.detail.closeBill"), null);
    assert.deepEqual(view.server.calls, []);
  } finally {
    await view.cleanup();
  }
});

for (const [reason, items, orders] of [
  [
    "complimentary bill item",
    [{ id: "free", nameSnapshot: "Cortesia", quantity: 1, totalCents: 0 }],
    [],
  ],
  [
    "sent item awaiting bill projection",
    [],
    [
      {
        id: "sent",
        status: "DELIVERED",
        items: [{ id: "free", status: "DELIVERED" }],
      },
    ],
  ],
]) {
  test(`${reason} with zero balance still hands off to cashier without recording payment`, async () => {
    const view = await openCheckout({
      bill: { totalCents: 0, subtotalCents: 0, serviceFeeCents: 0, items },
      orders,
    });
    try {
      await waitFor(() => view.button("waiter.detail.closeBill"));
      await click(view.button("waiter.detail.closeBill"));
      await waitFor(
        () =>
          view.q("h2")?.textContent ===
          "waiter.checkout.handoff.noBalanceTitle",
      );
      assert.deepEqual(
        view.server.calls.map((call) => call.method),
        ["requestBill"],
      );
      assert.equal(view.server.bill.paidCents, 0);
      assert.deepEqual(view.server.bill.payments, []);
      assert.equal(view.server.session().status, "OPEN");
      assert.match(
        view.element.textContent,
        /waiter.checkout.handoff.noBalanceBody/,
      );
      assert.equal(view.button("waiter.detail.closeBill"), null);
    } finally {
      await view.cleanup();
    }
  });
}
