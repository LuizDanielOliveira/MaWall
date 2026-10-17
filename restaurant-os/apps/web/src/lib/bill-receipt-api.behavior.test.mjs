import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import {
  deferred,
  loadComponent,
  waitFor,
} from "./test-support/component-harness.mjs";
import * as intents from "./payment-intent-idempotency.js";

const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
function client() {
  const api = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": intents,
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  return loadComponent("lib/bill-receipt-api.ts", {
    "./api": api,
    "./payment-intent-idempotency.js": intents,
  });
}
const scope = {
  tenantId: "tenant-1",
  branchId: "branch-1",
  userId: "waiter-1",
};
const input = {
  expectedRemainingCents: 15000,
  method: "CASH",
  amountCents: 10000,
  note: "  envelope do cliente  ",
  proofReference: " ref-private ",
};
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function setup(t, responder = () => ({ id: "bill-1" })) {
  window.localStorage.clear();
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init });
    const response = await responder(calls.length, init);
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  t.after(() => {
    globalThis.fetch = original;
    window.localStorage.clear();
  });
  return calls;
}

test("lost response survives module reload with the same UUID, header and body; only explicit acknowledgment clears", async (t) => {
  const calls = setup(t, (attempt) => {
    if (attempt === 1) throw new TypeError("connection lost");
    return { id: "bill-1" };
  });
  const first = client();
  await assert.rejects(
    first.createBillReceiptDeclaration("session", "bill-1", input, scope),
  );
  const reloaded = client();
  const result = await reloaded.createBillReceiptDeclaration(
    "session",
    "bill-1",
    {
      ...input,
      note: input.note.trim(),
      proofReference: input.proofReference.trim(),
    },
    scope,
  );
  assert.match(result.intentId, uuid);
  assert.equal(result.intentId, result.idempotencyKey);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(
    calls[0].headers["Idempotency-Key"],
    calls[1].headers["Idempotency-Key"],
  );
  assert.deepEqual(JSON.parse(calls[1].body), {
    intentId: result.intentId,
    ...input,
    note: input.note.trim(),
    proofReference: input.proofReference.trim(),
  });
  assert.equal(
    new URL(calls[1].url).pathname,
    "/bills/bill-1/receipt-declarations",
  );
  const storage = JSON.stringify(Object.entries(window.localStorage));
  for (const secret of [
    "envelope",
    "ref-private",
    "waiter-1",
    "15000",
    "10000",
  ])
    assert.ok(!storage.includes(secret));
  assert.ok(window.localStorage.length > 0);
  await reloaded.clearBillReceiptDeclarationIntent(
    scope,
    "bill-1",
    input,
    "a-different-valid-key",
  );
  assert.equal(
    (
      await reloaded.createBillReceiptDeclaration(
        "session",
        "bill-1",
        input,
        scope,
      )
    ).idempotencyKey,
    result.idempotencyKey,
  );
  await reloaded.clearBillReceiptDeclarationIntent(
    scope,
    "bill-1",
    input,
    result.idempotencyKey,
  );
  assert.notEqual(
    (
      await reloaded.createBillReceiptDeclaration(
        "session",
        "bill-1",
        input,
        scope,
      )
    ).idempotencyKey,
    result.idempotencyKey,
  );
});

test("authorization, bill, split, balance and exact declaration changes isolate persisted commands", async (t) => {
  setup(t);
  const sdk = client();
  const base = (
    await sdk.createBillReceiptDeclaration("session", "bill-1", input, scope)
  ).idempotencyKey;
  const variants = [
    ["bill-2", input, scope],
    ["bill-1", input, { ...scope, tenantId: "tenant-2" }],
    ["bill-1", input, { ...scope, branchId: "branch-2" }],
    ["bill-1", input, { ...scope, userId: "waiter-2" }],
    ...[
      { method: "PIX_EXTERNAL" },
      { amountCents: 5000 },
      { expectedRemainingCents: 10000 },
      { billSplitId: "split-1" },
      { note: "outro envelope" },
      { proofReference: "new-reference" },
    ].map((change) => ["bill-1", { ...input, ...change }, scope]),
  ];
  const keys = await Promise.all(
    variants.map(
      async ([bill, body, identity]) =>
        (
          await sdk.createBillReceiptDeclaration(
            "session",
            bill,
            body,
            identity,
          )
        ).idempotencyKey,
    ),
  );
  assert.equal(new Set([base, ...keys]).size, variants.length + 1);
});

test("authority revocation or abort while acquiring the key prevents HTTP and retains the retry identity", async (t) => {
  const calls = setup(t);
  const digest = deferred();
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
      randomUUID: webcrypto.randomUUID.bind(webcrypto),
      subtle: {
        digest: async (...args) => {
          await digest.promise;
          return webcrypto.subtle.digest(...args);
        },
      },
    },
  });
  t.after(() => Object.defineProperty(globalThis, "crypto", original));
  const sdk = client();
  let authorized = true;
  const pending = sdk.createBillReceiptDeclaration(
    "session",
    "bill-1",
    input,
    scope,
    { beforeSend: () => authorized },
  );
  authorized = false;
  digest.resolve();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(calls.length, 0);
  const storedKey = JSON.parse(
    window.localStorage.getItem(window.localStorage.key(0)),
  ).key;
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    sdk.createBillReceiptDeclaration("session", "bill-1", input, scope, {
      signal: aborted.signal,
    }),
    { name: "AbortError" },
  );
  assert.equal(calls.length, 0);
  assert.equal(
    (await sdk.createBillReceiptDeclaration("session", "bill-1", input, scope))
      .intentId,
    storedKey,
  );
});

test("cashier confirm and reject preserve version, amount, route identity and explicit acknowledgment", async (t) => {
  const calls = setup(t);
  const sdk = client();
  const confirm = {
    receiptDeclarationId: "receipt-1",
    expectedDeclarationVersion: 3,
    expectedRemainingCents: 15000,
    amountCents: 10000,
    method: "CASH",
    billSplitId: "split-1",
  };
  const options = { scope: "tenant-1:branch-1:cashier-1" };
  const confirmed = await sdk.confirmBillReceipt(
    "session",
    "bill /1",
    confirm,
    options,
  );
  const rejected = await sdk.rejectBillReceipt(
    "session",
    "bill /1",
    "receipt /1",
    { expectedVersion: 3, reason: "  valor não recebido  " },
    options,
  );
  assert.equal(new URL(calls[0].url).pathname, "/bills/bill%20%2F1/payments");
  assert.deepEqual(JSON.parse(calls[0].body), confirm);
  assert.equal(
    new URL(calls[1].url).pathname,
    "/bills/bill%20%2F1/receipt-declarations/receipt%20%2F1/reject",
  );
  assert.deepEqual(JSON.parse(calls[1].body), {
    expectedVersion: 3,
    reason: "valor não recebido",
  });
  assert.notEqual(confirmed.idempotencyKey, rejected.idempotencyKey);
  assert.equal(
    (await sdk.confirmBillReceipt("session", "bill /1", confirm, options))
      .idempotencyKey,
    confirmed.idempotencyKey,
  );
  await sdk.clearConfirmBillReceiptIntent(
    options.scope,
    "bill /1",
    confirm,
    confirmed.idempotencyKey,
  );
  assert.notEqual(
    (await sdk.confirmBillReceipt("session", "bill /1", confirm, options))
      .idempotencyKey,
    confirmed.idempotencyKey,
  );
  await sdk.clearRejectBillReceiptIntent(
    options.scope,
    "bill /1",
    "receipt /1",
    { expectedVersion: 3, reason: "valor não recebido" },
    rejected.idempotencyKey,
  );
  assert.notEqual(
    (
      await sdk.rejectBillReceipt(
        "session",
        "bill /1",
        "receipt /1",
        { expectedVersion: 3, reason: "valor não recebido" },
        options,
      )
    ).idempotencyKey,
    rejected.idempotencyKey,
  );
});

test("insecure-origin secure randomness fallback still produces a valid persisted UUID", async (t) => {
  setup(t);
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) },
  });
  t.after(() => Object.defineProperty(globalThis, "crypto", original));
  const sdk = client();
  const result = await sdk.createBillReceiptDeclaration(
    "session",
    "bill-1",
    input,
    scope,
  );
  assert.match(result.intentId, uuid);
  assert.equal(
    (await sdk.createBillReceiptDeclaration("session", "bill-1", input, scope))
      .intentId,
    result.intentId,
  );
});

test("uncertain failures retain the envelope, definite validation and business conflicts permit correction", () => {
  const { isUncertainBillReceiptFailure: uncertain } = client();
  for (const code of [
    "IDEMPOTENCY_IN_PROGRESS",
    "RESULT_UNKNOWN",
    "LEASE_BUSY",
    "REPLAY_PENDING",
    "IDEMPOTENCY_FINGERPRINT_MISMATCH",
  ]) {
    assert.equal(uncertain({ status: 409, code }), true);
    const failure = new errors.ApiError("Em processamento", 409, { code });
    assert.equal(failure.code, "http_409");
    assert.equal(uncertain(failure), true);
  }
  for (const failure of [
    new TypeError("network"),
    { status: 0 },
    { status: 408 },
    { status: 425 },
    { status: 429 },
    { status: 503 },
    { status: 200, kind: "malformed" },
    null,
  ])
    assert.equal(uncertain(failure), true);
  for (const failure of [
    { status: 400 },
    { status: 403 },
    { status: 409, code: "BILL_BALANCE_CHANGED" },
    new errors.ApiError("Saldo alterado", 409, {
      code: "BILL_BALANCE_CHANGED",
    }),
    { status: 422 },
  ])
    assert.equal(uncertain(failure), false);
});

test("real HTTP lost response followed by 409 in-progress retains the exact declaration for retry", async (t) => {
  window.localStorage.clear();
  const original = globalThis.fetch;
  const calls = [];
  t.after(() => {
    globalThis.fetch = original;
    window.localStorage.clear();
  });
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init });
    if (calls.length === 1) throw new TypeError("response lost after send");
    return new Response(
      JSON.stringify(
        calls.length === 2
          ? { code: "IDEMPOTENCY_IN_PROGRESS", message: "Em processamento" }
          : { id: "bill-1" },
      ),
      {
        status: calls.length === 2 ? 409 : 200,
        headers: { "content-type": "application/json" },
      },
    );
  };
  const sdk = client();
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(
      sdk.createBillReceiptDeclaration("session", "bill-1", input, scope),
      (error) => {
        assert.ok(error instanceof errors.ApiError);
        if (attempt === 1) {
          assert.equal(error.status, 409);
          assert.equal(error.code, "http_409");
          assert.equal(error.payload.code, "IDEMPOTENCY_IN_PROGRESS");
        }
        assert.equal(sdk.isUncertainBillReceiptFailure(error), true);
        return true;
      },
    );
  }
  const result = await client().createBillReceiptDeclaration(
    "session",
    "bill-1",
    input,
    scope,
  );
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => call.body === calls[0].body));
  assert.ok(
    calls.every((call) => call.headers["Idempotency-Key"] === result.intentId),
  );
  assert.match(result.intentId, uuid);
});
