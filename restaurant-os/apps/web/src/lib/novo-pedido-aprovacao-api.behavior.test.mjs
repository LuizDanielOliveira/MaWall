import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";
import * as intents from "./payment-intent-idempotency.js";

/*
 * O CODIGO DO GERENTE VAI UMA VEZ SO (11/11/2026, revisao do PR #526).
 *
 * `POST /auth/step-up/approve` responde 401 quando o codigo do GERENTE esta
 * errado (`MFA_FACTOR_INVALID`) ou a conta dele travou. Esse 401 nao e o
 * token do caixa vencido: renovar a sessao e repetir mandaria o MESMO codigo
 * de novo e cada erro de digitacao contaria duas vezes na trava de login do
 * gerente. No nivel do `apiFetch`: um 401 aqui = uma chamada, sem refresh.
 */
const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", { "./http-contract.ts": http });
const api = loadComponent("lib/api.ts", {
  "./config": { config: { apiUrl: "http://fixture.invalid" } },
  "../i18n": { __esModule: true, default: { t: (key) => key } },
  "./payment-intent-idempotency.js": intents,
  "./cursor-page.js": {},
  "./auth-refresh-policy.js": { shouldEndSessionAfterRefreshFailure: () => false },
  "./http-contract": http,
  "./api-error.ts": errors,
});

function stub(t, status, payload) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

test("401 do codigo errado do gerente: uma chamada so, sem renovar a sessao nem repetir", async (t) => {
  const calls = stub(t, 401, { statusCode: 401, code: "MFA_FACTOR_INVALID", message: "Codigo invalido" });
  const body = { approverUserId: "g1", code: "000000", action: "bill.discount.high", amountCents: 5500 };
  await assert.rejects(api.apiFetch("/auth/step-up/approve", { method: "POST", token: "caixa", body }));
  assert.equal(calls.filter((url) => url.includes("/auth/step-up/approve")).length, 1, "o codigo foi mandado de novo");
  assert.equal(calls.filter((url) => url.includes("/auth/refresh")).length, 0, "renovou a sessao do caixa por um 401 do gerente");
});

test("controle: o 401 de outra rota ainda renova a sessao (o teste acima nao e vazio)", async (t) => {
  const calls = stub(t, 401, { statusCode: 401, message: "expirado" });
  await assert.rejects(api.apiFetch("/orders/intake-context", { token: "caixa" }));
  assert.ok(calls.some((url) => url.includes("/auth/refresh")), "a rota comum nao tentou renovar");
});
