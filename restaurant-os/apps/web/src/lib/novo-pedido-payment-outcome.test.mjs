import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * O RECEBIMENTO SEM RESPOSTA, NO MODELO (critico A2, 09/11/2026).
 *
 * Sem resposta, 5xx, comando pendente ou "conta ja paga" = reler a conta
 * (`check`), nunca "nao passou". 4xx com motivo = recusa. A conta relida diz
 * se o recebimento entrou: paga ou coberta e recebido, e `ours` diz se o
 * pagamento gravado e desta tentativa (o dinheiro com excedente grava o
 * aplicado e o entregue; o corpo leva o entregue).
 */
const { classifyPaymentError, paymentFate } = loadComponent("features/novo-pedido/model/payment-outcome.ts");

const apiError = (status, payload = null) => Object.assign(new Error("x"), { status, payload });

test("julga o erro do recebimento: carteira, reler a conta ou recusa", () => {
  assert.deepEqual(classifyPaymentError(apiError(409, { code: "CASH_REGISTER_REQUIRED" })), { kind: "wallet" });
  for (const lost of [apiError(0), apiError(undefined), new Error("Failed to fetch"), apiError(502), apiError(503), apiError(408), apiError(429)]) {
    assert.deepEqual(classifyPaymentError(lost), { kind: "check" }, `status ${lost.status}`);
  }
  assert.deepEqual(classifyPaymentError(apiError(400, { code: "BILL_ALREADY_PAID" })), { kind: "check" });
  assert.deepEqual(classifyPaymentError(apiError(409, { code: "IDEMPOTENCY_COMMAND_PENDING" })), { kind: "check" });
  assert.deepEqual(classifyPaymentError(apiError(422)), { kind: "refused" });
  assert.deepEqual(classifyPaymentError(apiError(400, { code: "BILL_OVER_REMAINING" })), { kind: "refused" });
});

test("a conta relida: paga ou coberta e recebido; devendo diz quanto falta", () => {
  const cash = { method: "CASH", amountCents: 1800 };
  assert.deepEqual(
    paymentFate({ status: "PAID", totalCents: 1800, paidCents: 1800, payments: [{ method: "CASH", amountCents: 1800 }] }, cash),
    { kind: "received", ours: true },
  );
  // Fechada (ou sem saldo) tambem e recebida.
  assert.equal(paymentFate({ status: "CLOSED", totalCents: 1800, paidCents: 1800 }, cash).kind, "received");
  assert.equal(paymentFate({ status: "PAYMENT_REQUESTED", totalCents: 0, paidCents: 0 }, cash).kind, "received");
  assert.deepEqual(paymentFate({ status: "PARTIALLY_PAID", totalCents: 1800, paidCents: 500 }, cash), {
    kind: "due",
    remainingCents: 1300,
  });
  assert.deepEqual(paymentFate({ status: "CANCELLED", totalCents: 1800, paidCents: 0 }, cash), { kind: "cancelled" });
});

test("ours: o dinheiro com excedente grava o aplicado e o entregue; estornado nao conta; outra forma nao e nossa", () => {
  const sent = { method: "CASH", amountCents: 2000 };
  const paid = (payments) => ({ status: "PAID", totalCents: 1800, paidCents: 1800, payments });
  assert.equal(paymentFate(paid([{ method: "CASH", amountCents: 1800, tenderedCents: 2000 }]), sent).ours, true);
  assert.equal(paymentFate(paid([{ method: "PIX_EXTERNAL", amountCents: 1800 }]), sent).ours, false);
  assert.equal(
    paymentFate(paid([{ method: "CASH", amountCents: 1800, tenderedCents: 2000, reversals: [{ id: "r" }] }]), sent).ours,
    false,
  );
  // Sem tentativa conhecida (nunca recebeu nesta tela): nunca "nosso".
  assert.equal(paymentFate(paid([{ method: "CASH", amountCents: 1800 }]), null).ours, false);
});
