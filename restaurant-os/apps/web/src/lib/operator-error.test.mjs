import assert from "node:assert/strict";
import test from "node:test";

import { ApiError } from "./api-error.ts";
import {
  operatorErrorMessage,
  serverErrorCode,
  serverErrorInteger,
} from "./operator-error.ts";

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

test("serverErrorInteger: só inteiro não negativo do corpo estruturado; string, negativo, fração e não-ApiError dão null", () => {
  assert.equal(serverErrorInteger(http(400, { code: "SETTLEMENT_CSV_INVALID", line: 3 }), "line"), 3);
  assert.equal(serverErrorInteger(http(400, { code: "SETTLEMENT_CSV_INVALID", line: 0 }), "line"), 0);
  assert.equal(serverErrorInteger(http(400, { code: "SETTLEMENT_CSV_INVALID", line: "3" }), "line"), null);
  assert.equal(serverErrorInteger(http(400, { code: "SETTLEMENT_CSV_INVALID", line: -1 }), "line"), null);
  assert.equal(serverErrorInteger(http(400, { code: "SETTLEMENT_CSV_INVALID", line: 2.5 }), "line"), null);
  assert.equal(serverErrorInteger(http(400, { code: "SETTLEMENT_CSV_INVALID" }), "line"), null);
  assert.equal(serverErrorInteger(http(400, "texto"), "line"), null);
  assert.equal(serverErrorInteger(new Error("x"), "line"), null);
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

/*
 * 403 DE TRANSPORTE NAO PODE SAIR COMO "SEM PERMISSAO".
 *
 * 19/09/2026: remover o segundo fator apagou os refresh tokens, o navegador
 * seguiu com o cookie de sessao e o cookie CSRF ficou para tras. O
 * `CsrfOriginGuard` so olha metodo inseguro, entao a fila da cozinha (GET)
 * continuou pintando e todo "Marcar pronto" (PATCH) morreu em 403 — anunciado
 * como falta de permissao. A cozinha parou, a caca foi para `RolePermission`,
 * e a saida real (sair e entrar de novo) nao estava escrita em lugar nenhum.
 *
 * O guard passou a mandar `code`; estes casos prendem que o codigo vence a
 * copy generica de 403, e que 403 SEM codigo continua dizendo "sem permissao"
 * — que e o unico caso em que isso e verdade.
 */
const COPY_TRANSPORTE = {
  ...COPY,
  "operatorErrors.codes.CSRF_TOKEN_INVALID":
    "Sua sessão ficou velha neste aparelho. Saia e entre novamente.",
  "operatorErrors.codes.ORIGIN_NOT_TRUSTED":
    "Esta tela está num endereço que o servidor não reconhece.",
};
const tTransporte = (key, values) => {
  const copy = COPY_TRANSPORTE[key];
  if (!copy) return key;
  return copy.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name] ?? ""));
};

test("403 de transporte diz o que fazer, e não 'sem permissão'", () => {
  const csrf = http(403, {
    statusCode: 403,
    code: "CSRF_TOKEN_INVALID",
    message: "Token CSRF invalido ou ausente.",
  });

  const copy = operatorErrorMessage(csrf, tTransporte, FALLBACK);

  assert.equal(copy, "Sua sessão ficou velha neste aparelho. Saia e entre novamente.");
  // A regressao de 19/09 em uma linha: se o codigo for ignorado, a cozinha
  // volta a ler uma frase sobre cargo.
  assert.notEqual(copy, "Sem permissão.");
  // E a frase tecnica do servidor nunca chega ao operador.
  assert.ok(!copy.includes("CSRF"));
});

test("403 de origem desconhecida também tem frase própria", () => {
  const origem = http(403, {
    statusCode: 403,
    code: "ORIGIN_NOT_TRUSTED",
    message: "Origem da requisicao nao autorizada.",
  });

  assert.equal(
    operatorErrorMessage(origem, tTransporte, FALLBACK),
    "Esta tela está num endereço que o servidor não reconhece.",
  );
});

test("403 SEM código continua sendo falta de cargo — a contraprova", () => {
  // É o que o `PermissionGuard` lança: ForbiddenException com frase solta.
  const semCargo = http(403, { statusCode: 403, message: "Permissão insuficiente" });

  // A frase do servidor é copy de operador legítima aqui, e o status cai em
  // "Sem permissão." quando ela não serve. O que NÃO pode é virar recado de
  // sessão: nada a fazer no aparelho.
  const copy = operatorErrorMessage(semCargo, tTransporte, FALLBACK);

  assert.ok(!copy.includes("Saia e entre novamente"));
  assert.equal(serverErrorCode(semCargo), null);
});
