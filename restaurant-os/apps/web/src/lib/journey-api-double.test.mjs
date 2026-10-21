import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import {
  journeyApiDouble,
  seedFor,
} from "../../../../scripts/check-web-journey-smoke.mjs";

/**
 * Exercita o dublê que o navegador realmente injeta. Isto protege a evidência
 * de UI contra uma fixture que quita a conta cedo; não substitui o teste do
 * servidor/ledger, que roda nas integrações da API.
 */
function fixture({ permissions } = {}) {
  const storage = new Map();
  const seed = seedFor("pt-BR", "empty");
  if (permissions) seed.user.permissions = permissions;
  let context;
  const load = () => {
    context = vm.createContext({
      URL,
      Response,
      Headers,
      location: new URL("http://journey.invalid/waiter/tables"),
      sessionStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: (key) => storage.delete(key),
      },
      fetch: () => Promise.reject(new Error("Unexpected external request")),
    });
    vm.runInContext(
      `(${journeyApiDouble.toString()})(${JSON.stringify(seed)})`,
      context,
    );
  };
  load();
  const state = context.__journey.snapshot();
  const bill = state.bills[0];
  bill.subtotalCents = 4890;
  bill.totalCents = 4890;
  bill.status = "PAYMENT_REQUESTED";
  state.tables[0].status = "WAITING_PAYMENT";
  storage.set(
    "ros-journey-continuation",
    JSON.stringify({ state, sequence: 20, log: [], actor: "waiter" }),
  );
  load();
  return {
    billId: bill.id,
    snapshot: () => JSON.parse(JSON.stringify(context.__journey.snapshot())),
    log: () => JSON.parse(JSON.stringify(context.__journey.log)),
    switchActor(actor) {
      context.__journey.continueAs(actor);
      load();
    },
    async request(method, path, body) {
      const response = await context.fetch(`/api${path}`, {
        method,
        headers: {
          "Idempotency-Key": body?.intentId ?? "journey-test-request",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

test("consulta fiscal segue o contrato de filial sem emissão e não altera a conta", async () => {
  const journey = fixture();
  const before = journey.snapshot();
  const result = await journey.request(
    "GET",
    `/fiscal/bills/${journey.billId}/document`,
  );
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    billId: journey.billId,
    enabled: false,
    current: null,
    history: [],
  });
  assert.equal(journey.log().at(-1).matched, true);
  assert.deepEqual(journey.snapshot(), before);
});

test("consulta fiscal exige bill.view no dublê, como no controller real", async () => {
  const journey = fixture({ permissions: [] });
  const before = journey.snapshot();
  const result = await journey.request(
    "GET",
    `/fiscal/bills/${journey.billId}/document`,
  );
  assert.equal(result.status, 403);
  assert.equal(journey.log().at(-1).matched, true);
  assert.deepEqual(journey.snapshot(), before);
});

test("o dublê recusa escritas financeiras do garçom e conserva o saldo", async () => {
  const journey = fixture();
  const before = journey.snapshot();
  for (const [method, suffix] of [
    ["POST", "payments"],
    ["PATCH", "close"],
    ["POST", "split"],
  ]) {
    const result = await journey.request(
      method,
      `/bills/${journey.billId}/${suffix}`,
      { method: "CASH", amountCents: 4890 },
    );
    assert.equal(result.status, 403);
  }
  assert.deepEqual(journey.snapshot(), before);
});

test("trocar ator conserva a mesma conta e atribui o pagamento ao caixa", async () => {
  const journey = fixture();
  const before = journey.snapshot().bills[0];
  journey.switchActor("cashier");
  assert.deepEqual(journey.snapshot().bills[0], before);
  const result = await journey.request(
    "POST",
    `/bills/${journey.billId}/payments`,
    { method: "CASH", amountCents: 4890 },
  );
  assert.equal(result.status, 201);
  const paid = journey.snapshot().bills[0];
  assert.equal(paid.paidCents, 4890);
  assert.equal(paid.status, "PAID");
  assert.equal(paid.payments.length, 1);
  assert.equal(paid.payments[0].createdBy, "journey-cashier");
  journey.switchActor("waiter");
  assert.deepEqual(journey.snapshot().bills[0], paid);
  assert.equal(journey.log().at(-1).actor, "cashier");
});

const declarationBody = {
  intentId: "17d8e05b-d6aa-4dde-99b7-87bebc9889b9",
  expectedRemainingCents: 4890,
  method: "CASH",
  amountCents: 4890,
  note: "Recebido na mesa",
  proofReference: "REC-JOURNEY-01",
};

async function declare(journey, overrides = {}) {
  return journey.request(
    "POST",
    `/bills/${journey.billId}/receipt-declarations`,
    {
      ...declarationBody,
      ...overrides,
    },
  );
}

test("informar e repetir o mesmo recebimento não quita nem duplica a declaração", async () => {
  const journey = fixture();
  assert.equal((await declare(journey)).status, 201);
  assert.equal((await declare(journey)).status, 201);
  const bill = journey.snapshot().bills[0];
  assert.equal(bill.paidCents, 0);
  assert.equal(bill.status, "PAYMENT_REQUESTED");
  assert.deepEqual(bill.payments, []);
  assert.equal(bill.receiptDeclarations.length, 1);
  assert.equal(bill.receiptDeclarations[0].status, "PENDING_REVIEW");
  assert.equal(bill.receiptDeclarations[0].declaredBy, "journey-waiter");
  assert.equal(bill.receiptDeclarations[0].proofReference, "REC-JOURNEY-01");
  assert.equal(
    (await declare(journey, { method: "PIX_EXTERNAL" })).status,
    409,
  );
  assert.deepEqual(journey.snapshot().bills[0], bill);
});

test("o garçom não confirma nem rejeita a própria declaração", async () => {
  const journey = fixture();
  await declare(journey);
  const before = journey.snapshot();
  const receipt = before.bills[0].receiptDeclarations[0];
  assert.equal(
    (
      await journey.request("POST", `/bills/${journey.billId}/payments`, {
        method: receipt.method,
        amountCents: receipt.amountCents,
        receiptDeclarationId: receipt.id,
        expectedDeclarationVersion: receipt.version,
        expectedRemainingCents: 4890,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await journey.request(
        "POST",
        `/bills/${journey.billId}/receipt-declarations/${receipt.id}/reject`,
        {
          expectedVersion: receipt.version,
          reason: "Comprovante não encontrado",
        },
      )
    ).status,
    403,
  );
  assert.deepEqual(journey.snapshot(), before);
});

test("o caixa confirma o conteúdo conferido e vincula um único pagamento canônico", async () => {
  const journey = fixture();
  await declare(journey);
  journey.switchActor("cashier");
  const before = journey.snapshot();
  const receipt = before.bills[0].receiptDeclarations[0];
  const payment = {
    method: receipt.method,
    amountCents: receipt.amountCents,
    receiptDeclarationId: receipt.id,
    expectedDeclarationVersion: receipt.version,
    expectedRemainingCents: 4890,
  };
  const pay = (body) =>
    journey.request("POST", `/bills/${journey.billId}/payments`, body);
  assert.equal(
    (await pay({ ...payment, expectedDeclarationVersion: 99 })).status,
    409,
  );
  assert.equal((await pay({ ...payment, method: "PIX_EXTERNAL" })).status, 409);
  assert.deepEqual(journey.snapshot(), before);
  assert.equal((await pay(payment)).status, 201);
  assert.equal((await pay(payment)).status, 201);
  const bill = journey.snapshot().bills[0];
  assert.equal(bill.paidCents, 4890);
  assert.equal(bill.status, "PAID");
  assert.equal(bill.payments.length, 1);
  assert.equal(bill.payments[0].createdBy, "journey-cashier");
  assert.equal(bill.receiptDeclarations[0].status, "CONFIRMED");
  assert.equal(bill.receiptDeclarations[0].reviewedBy, "journey-cashier");
  assert.equal(bill.receiptDeclarations[0].paymentId, bill.payments[0].id);
});

test("rejeição do caixa conserva a dívida e permite nova declaração corrigida", async () => {
  const journey = fixture();
  await declare(journey);
  journey.switchActor("cashier");
  const receipt = journey.snapshot().bills[0].receiptDeclarations[0];
  const result = await journey.request(
    "POST",
    `/bills/${journey.billId}/receipt-declarations/${receipt.id}/reject`,
    {
      expectedVersion: receipt.version,
      reason: "Comprovante não encontrado",
    },
  );
  assert.equal(result.status, 201);
  const bill = journey.snapshot().bills[0];
  assert.equal(bill.paidCents, 0);
  assert.equal(bill.status, "PAYMENT_REQUESTED");
  assert.deepEqual(bill.payments, []);
  assert.equal(bill.receiptDeclarations[0].status, "REJECTED");
  assert.equal(
    bill.receiptDeclarations[0].reviewNote,
    "Comprovante não encontrado",
  );
  journey.switchActor("waiter");
  assert.equal(
    (
      await declare(journey, {
        intentId: "5b44cfc8-2e92-4f1a-bce1-526c98b07303",
      })
    ).status,
    201,
  );
  assert.equal(journey.snapshot().bills[0].receiptDeclarations.length, 2);
  assert.equal(journey.snapshot().bills[0].paidCents, 0);
});
