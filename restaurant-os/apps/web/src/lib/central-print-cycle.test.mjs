import assert from "node:assert/strict";
import test from "node:test";
import {
  runCentralPrintCycle,
  submitProductionClaim,
} from "./central-print-cycle.ts";

const candidate = (id, type = "KITCHEN", origin = "INTERNAL") => ({
  ticketId: id,
  candidateAt: "2025-01-01T10:00:00Z",
  order: {
    id: `order-${id}`,
    status: "SENT",
    origin,
    kitchenTickets: [{ id, kitchenStation: { type } }],
  },
});
function fixture({ claim, submit, result, routes } = {}) {
  const calls = [];
  const configured = routes ?? {
    kitchen: "WiFi thermal",
    bar: "Bluetooth thermal",
  };
  const bridge = {
    printing: {
      getRoutes: async () => ({ ...configured }),
      listPrinters: async () =>
        Object.values(configured).map((name) => ({ name })),
      printEscPos: async () =>
        assert.fail("legacy unbound transport must not serve the central"),
      printEscPosTo: async (bytes, role, expectedPrinter) => {
        calls.push(["send", bytes, role]);
        assert.equal(expectedPrinter, configured[role]);
        return submit ? submit() : { status: "submitted" };
      },
    },
  };
  const makeClaim = (ticketId, printerName) => ({
    claimed: true,
    claimToken: "capability",
    payload: { base64: `bytes-${ticketId}` },
    dispatch: { id: ticketId, ticketId, state: "RESERVED", printerName },
  });
  const api = {
    claim: async (kind, ticketId, printerName) => {
      calls.push(["claim", kind, ticketId]);
      return claim
        ? claim(kind, ticketId, printerName, makeClaim)
        : makeClaim(ticketId, printerName);
    },
    result: async (kind, ticketId, token, outcome, failureCode) => {
      calls.push(["result", kind, ticketId, token, outcome, failureCode]);
      if (result) return result();
      return { id: ticketId, ticketId, state: outcome };
    },
  };
  return {
    bridge,
    api,
    calls,
    configured,
    makeClaim,
    run: (candidates, overrides = {}) =>
      runCentralPrintCycle({
        candidates,
        bridge,
        api,
        canPrint: () => true,
        isCurrent: () => true,
        onDispatch: () => {},
        ...overrides,
      }),
  };
}

test("central routes every origin and recovers old pending tickets sequentially", async () => {
  const f = fixture();
  const result = await f.run([
    candidate("waiter"),
    candidate("link", "BAR", "PUBLIC_LINK"),
    candidate("partner", "KITCHEN", "IFOOD"),
  ]);
  assert.equal(result.submitted, 3);
  assert.deepEqual(
    f.calls.filter(([event]) => event === "send"),
    [
      ["send", "bytes-waiter", "kitchen"],
      ["send", "bytes-link", "bar"],
      ["send", "bytes-partner", "kitchen"],
    ],
  );
  assert.deepEqual(
    f.calls.map(([event]) => event),
    [
      "claim",
      "send",
      "result",
      "claim",
      "send",
      "result",
      "claim",
      "send",
      "result",
    ],
  );
  assert.equal(
    f.calls[2][4],
    "SUBMITTED",
    "queue acceptance never means paper confirmed",
  );
});

test("concurrent central or a lost previous acknowledgement cannot replay a reservation", async () => {
  const f = fixture({
    claim: (_kind, ticketId, printerName, create) => ({
      ...create(ticketId, printerName),
      claimed: false,
    }),
  });
  assert.equal((await f.run([candidate("same")])).submitted, 0);
  assert.deepEqual(
    f.calls.map(([event]) => event),
    ["claim"],
  );
});

test("manual non-production items reach the cashier, while a missing cashier route stays pending", async () => {
  const receipt = {
    orderId: "order-service",
    documentType: "ORDER_RECEIPT",
    candidateAt: "2026-10-17T10:00:00Z",
    order: { id: "order-service", origin: "INTERNAL", status: "READY" },
  };
  const missing = fixture();
  assert.equal((await missing.run([receipt])).missingRoute, true);
  assert.deepEqual(missing.calls, []);
  const f = fixture({ routes: { cashier: "Counter USB" } });
  assert.equal((await f.run([receipt])).submitted, 1);
  assert.deepEqual(f.calls[0], ["claim", "order-receipt", "order-service"]);
  assert.deepEqual(f.calls[1], ["send", "bytes-order-service", "cashier"]);
});

test("absent route and missing permission do not reserve a ticket or pick a default printer", async () => {
  const f = fixture({ routes: { bar: "Bluetooth thermal" } });
  const result = await f.run([candidate("kitchen"), candidate("bar", "BAR")], {
    canPrint: (role) => role !== "bar",
  });
  assert.equal(result.missingRoute, true);
  assert.deepEqual(f.calls, []);
});

test("an older desktop cannot reserve automatic jobs through its unbound printing method", async () => {
  const f = fixture();
  delete f.bridge.printing.printEscPosTo;
  await assert.rejects(f.run([candidate("ticket")]), /updated desktop/);
  assert.deepEqual(f.calls, []);
});

test("session or permission revoked during claim prevents hardware access", async () => {
  let current = true;
  const f = fixture({
    claim: (_kind, ticketId, printerName, create) => {
      current = false;
      return create(ticketId, printerName);
    },
  });
  await f.run([candidate("first"), candidate("second")], {
    isCurrent: () => current,
  });
  assert.deepEqual(
    f.calls.map(([event]) => event),
    ["claim", "result"],
  );
  assert.equal(f.calls[1][4], "FAILED");
  assert.equal(f.calls[1][5], "CONTEXT_CHANGED_BEFORE_SEND");
});

test("changed printer after reservation never sends to the wrong destination", async () => {
  const f = fixture();
  const claim = f.makeClaim("ticket", "WiFi thermal");
  f.configured.kitchen = "New printer";
  await submitProductionClaim({
    claim,
    kind: "kitchen-ticket",
    ticketId: "ticket",
    bridge: f.bridge,
    api: f.api,
    isCurrent: () => true,
  });
  assert.equal(f.calls[0][4], "FAILED");
  assert.equal(
    f.calls.some(([event]) => event === "send"),
    false,
  );
});

test("IPC failure is uncertain, stops that printer, and does not prevent another station", async () => {
  let count = 0;
  const f = fixture({
    submit: () => {
      if (++count === 1) throw new Error("reply lost after OS accepted");
      return { status: "submitted" };
    },
  });
  await f.run([
    candidate("first"),
    candidate("same-printer"),
    candidate("other", "BAR"),
  ]);
  assert.deepEqual(
    f.calls.filter(([event]) => event === "send").map((call) => call[2]),
    ["kitchen", "bar"],
  );
  assert.equal(f.calls[2][4], "UNCERTAIN");
});

test("lost server receipt stops the cycle and is never retried as a hardware operation", async () => {
  const f = fixture({
    result: () => {
      throw new Error("HTTP unavailable");
    },
  });
  await assert.rejects(
    f.run([candidate("first"), candidate("second")]),
    /HTTP unavailable/,
  );
  assert.deepEqual(
    f.calls.map(([event]) => event),
    ["claim", "send", "result"],
  );
});

test("pedido cancelado nao imprime, menos o AVISO da alteracao (CANCELADO/RETIRAR)", async () => {
  const f = fixture();
  const cancelled = (id, changeKind) => ({
    ...candidate(id),
    order: {
      ...candidate(id).order,
      status: "CANCELLED",
      kitchenTickets: [{ id, kitchenStation: { type: "KITCHEN" }, changeKind }],
    },
  });
  const result = await f.run([
    cancelled("normal", null),
    cancelled("aviso", "CANCELLATION"),
    cancelled("retirar", "REMOVAL"),
  ]);
  assert.equal(result.submitted, 2);
  assert.deepEqual(
    f.calls.filter(([event]) => event === "claim").map(([, , id]) => id),
    ["aviso", "retirar"],
  );
});
