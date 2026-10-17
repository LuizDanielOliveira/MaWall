import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  classifiedPaymentErrorCodes,
  paymentErrorCode,
  paymentErrorMessageName,
} from "./payment-error-code.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

function apiError(payload) {
  return Object.assign(new Error("mensagem crua do servidor"), { payload });
}

test("le o codigo do corpo, nunca a frase da mensagem", () => {
  assert.equal(
    paymentErrorCode(apiError({ code: "CASH_REGISTER_REQUIRED" })),
    "CASH_REGISTER_REQUIRED",
  );
  assert.equal(paymentErrorCode(apiError({ message: "sem codigo" })), null);
  assert.equal(paymentErrorCode(apiError(["nao e objeto"])), null);
  assert.equal(paymentErrorCode(new Error("erro comum")), null);
  assert.equal(paymentErrorCode(null), null);
});

test("cada 409 do caminho de pagamento vira uma mensagem propria", () => {
  const recusas = {
    CASH_REGISTER_REQUIRED: "cashRegisterRequired",
    PIX_CHARGE_ACTIVE: "pixChargeActive",
    DELIVERY_CANCELLED_PAYMENT_BLOCKED: "deliveryCancelled",
    IDEMPOTENCY_COMMAND_PENDING: "commandPending",
    IDEMPOTENCY_COMMAND_NOT_EXECUTABLE: "commandUnknown",
    IDEMPOTENCY_OUTCOME_UNKNOWN: "commandUnknown",
    IDEMPOTENCY_FINGERPRINT_MISMATCH: "commandFingerprintMismatch",
    PAYMENT_IDEMPOTENCY_EFFECT_CONFLICT: "commandEffectConflict",
    IDEMPOTENCY_RECONCILED_NO_RETRY: "commandReconciled",
  };
  for (const [code, name] of Object.entries(recusas)) {
    assert.equal(paymentErrorMessageName(apiError({ code })), name, code);
  }
});

test("codigo desconhecido cai na mensagem do servidor em vez de inventar texto", () => {
  assert.equal(paymentErrorMessageName(apiError({ code: "ALGO_NOVO" })), null);
  assert.equal(paymentErrorMessageName(apiError({})), null);
});

test("os dois catalogos traduzem TODO codigo classificado", () => {
  for (const catalogo of ["pt-BR", "en-US"]) {
    const fonte = readFileSync(
      new URL(`../i18n/locales/parts/${catalogo}.waiter.ts`, import.meta.url),
      "utf8",
    );
    const bloco = fonte.match(/paymentErrors: \{[\s\S]*?\n {8}\}/)?.[0] ?? "";
    assert.notEqual(bloco, "", `${catalogo} sem bloco paymentErrors`);
    for (const code of classifiedPaymentErrorCodes()) {
      const nome = paymentErrorMessageName(apiError({ code }));
      assert.match(bloco, new RegExp(`\\b${nome}:`), `${catalogo}: ${nome}`);
    }
  }
});

test("modo garcom encaminha erros da conta sem oferecer recebimento nem troco", () => {
  const fonte = readFileSync(new URL("../waiter/routes/WaiterCheckout.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(fonte, /registerBillPayment|confirmBillPaymentIntent|allowOverpayment|changeCents|createPixCharge|createTerminalCharge/);
  assert.match(fonte, /api\.requestBill/);
});
