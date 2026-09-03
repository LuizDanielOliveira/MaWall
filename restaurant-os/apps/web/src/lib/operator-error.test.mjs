import assert from "node:assert/strict";
import test from "node:test";

import { ApiError } from "./api-error.ts";
import { operatorErrorMessage, serverErrorCode } from "./operator-error.ts";

const COPY = {
  "api.errors.network": "Sem conexão.",
  "api.errors.timeout": "Demorou demais.",
  "api.errors.malformed": "Resposta incompatível.",
  "api.errors.unavailable": "Indisponível agora.",
  "api.errors.sessionExpired": "Sessão expirada.",
  "api.errors.forbidden": "Sem permissão.",
  "api.errors.notFound": "Não encontrado.",
  "api.errors.conflict": "Conflito.",
  "api.errors.tooManyRequests": "Muitas tentativas.",
  "operatorErrors.codes.BILL_ALREADY_CLOSED": "Esta conta já está fechada.",
  "operatorErrors.codes.ACCOUNT_TEMPORARILY_LOCKED":
    "Bloqueada por {{retryAfterMinutes}} min.",
};
const t = (key, values) => {
  const copy = COPY[key];
  if (!copy) return key;
  return copy.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name] ?? ""));
};
const FALLBACK = "Não foi possível.";

function http(status, payload, extra = {}) {
  return new ApiError(
    `Erro HTTP ${status} em /bills/1`,
    status,
    payload,
    undefined,
    `http_${status}`,
    extra.retryAfterSeconds ?? null,
  );
}

test("código estruturado vence tudo, com retryAfter interpolado", () => {
  assert.equal(
    operatorErrorMessage(http(400, { code: "BILL_ALREADY_CLOSED", message: "Conta já fechada" }), t, FALLBACK),
    "Esta conta já está fechada.",
  );
  assert.equal(
    operatorErrorMessage(http(401, { code: "ACCOUNT_TEMPORARILY_LOCKED", retryAfterSeconds: 610 }), t, FALLBACK),
    "Bloqueada por 11 min.",
  );
});

test("código desconhecido: cai na frase do servidor quando ela é frase de gente", () => {
  assert.equal(
    operatorErrorMessage(http(400, { code: "BILL_NEW_RULE", message: "Informe o motivo do desconto." }), t, FALLBACK),
    "Informe o motivo do desconto.",
  );
});

test("frase do servidor com cara de diagnóstico nunca chega ao operador", () => {
  for (const message of [
    "Erro HTTP 400 em /bills/1",
    "Cannot POST /bills/1/payments",
    "Error: boom\n    at BillsService.close (bills.service.ts:10)",
    '{"statusCode":400}',
    "x".repeat(300),
  ]) {
    assert.equal(operatorErrorMessage(http(400, { message }), t, FALLBACK), FALLBACK, message);
  }
});

test("5xx nunca mostra a frase do servidor: e 'indisponivel' por construcao", () => {
  assert.equal(
    operatorErrorMessage(http(500, { message: "Internal server error" }), t, FALLBACK),
    "Indisponível agora.",
  );
  // ... mas um codigo estruturado vence mesmo num 503.
  assert.equal(
    operatorErrorMessage(http(503, { code: "BILL_ALREADY_CLOSED" }), t, FALLBACK),
    "Esta conta já está fechada.",
  );
  // 502/503/504 já têm copy própria de transporte ("indisponível"): o kind
  // vence o status, e a frase do gateway nunca aparece.
  assert.equal(operatorErrorMessage(http(503, "<html>gateway</html>"), t, FALLBACK), "Indisponível agora.");
});

test("status sem código nem frase: copy por status; 401, 403, 404, 409, 429", () => {
  assert.equal(operatorErrorMessage(http(401, null), t, FALLBACK), "Sessão expirada.");
  assert.equal(operatorErrorMessage(http(403, null), t, FALLBACK), "Sem permissão.");
  assert.equal(operatorErrorMessage(http(404, null), t, FALLBACK), "Não encontrado.");
  assert.equal(operatorErrorMessage(http(409, null), t, FALLBACK), "Conflito.");
  assert.equal(operatorErrorMessage(http(429, null), t, FALLBACK), "Muitas tentativas.");
});

test("transporte: rede, timeout, malformado e indisponível têm copy própria", () => {
  const network = new ApiError("x", 0, null, "network", "network_failure");
  assert.equal(operatorErrorMessage(network, t, FALLBACK), "Sem conexão.");
  const timeout = new ApiError("x", 0, null, "timeout", "request_timeout");
  assert.equal(operatorErrorMessage(timeout, t, FALLBACK), "Demorou demais.");
  const malformed = new ApiError("x", 200, null, "malformed", "schema_mismatch");
  assert.equal(operatorErrorMessage(malformed, t, FALLBACK), "Resposta incompatível.");
});

test("erro que não é ApiError e message nunca são lidos", () => {
  assert.equal(operatorErrorMessage(new Error("segredo do stack"), t, FALLBACK), FALLBACK);
  assert.equal(operatorErrorMessage("string", t, FALLBACK), FALLBACK);
  assert.equal(serverErrorCode(http(400, { code: "http_400" })), null);
  assert.equal(serverErrorCode(http(400, { code: "BILL_ALREADY_CLOSED" })), "BILL_ALREADY_CLOSED");
});
