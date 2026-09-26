import assert from "node:assert/strict";
import test from "node:test";

import { ApiError } from "./api-error.ts";
import { accessCheckRefusalCode } from "./integration-access-check.ts";
import { ifoodPilotJourney } from "./ifood-pilot-journey.js";

function http(status, payload) {
  return new ApiError(
    `Erro HTTP ${status} em /integrations/connections/c1/test`,
    status,
    payload,
    undefined,
    `http_${status}`,
  );
}

test("502 com code do adapter e a recusa do parceiro: o codigo chega ao painel", () => {
  for (const code of [
    "IFOOD_MERCHANT_NOT_OWNED",
    "IFOOD_MERCHANT_PROBE_FAILED",
    "IFOOD_MERCHANT_NOT_AUTHORIZED",
    // 26/09: o token saiu, mas o iFood nao liberou o modulo Merchant.
    "IFOOD_MERCHANT_MODULE_REFUSED",
  ]) {
    assert.equal(
      accessCheckRefusalCode(
        http(502, {
          code,
          message: "Sondagem recusada com HTTP 503.",
          retryable: false,
        }),
      ),
      code,
    );
  }
});

test("outros erros da rota nao sao recusa de acesso: ficam com o tradutor geral", () => {
  // 400/409/403 tambem trazem code, mas falam da CONEXAO, nao da loja.
  assert.equal(
    accessCheckRefusalCode(
      http(400, { code: "INTEGRATION_CONNECTION_INACTIVE" }),
    ),
    null,
  );
  assert.equal(
    accessCheckRefusalCode(
      http(409, { code: "INTEGRATION_CONNECTION_STATE_CHANGED" }),
    ),
    null,
  );
  assert.equal(
    accessCheckRefusalCode(http(403, { code: "MFA_STEP_UP_REQUIRED" })),
    null,
  );
  // 502 sem code (gateway da frente) e 500 cru: nada a mostrar alem do generico.
  assert.equal(
    accessCheckRefusalCode(http(502, "<html>bad gateway</html>")),
    null,
  );
  assert.equal(
    accessCheckRefusalCode(http(500, { message: "Internal server error" })),
    null,
  );
  assert.equal(accessCheckRefusalCode(new Error("rede")), null);
});

test("o codigo da recusa alimenta o passo a passo igual ao ok:false do adapter", () => {
  const code = accessCheckRefusalCode(
    http(502, {
      code: "IFOOD_MERCHANT_NOT_OWNED",
      message: "x",
      retryable: false,
    }),
  );
  const connection = {
    publicId: "c1",
    status: "DRAFT",
    executionRevision: 3,
    config: { merchantId: "merchant-1" },
    lastHealthAt: null,
    lastErrorCode: null,
  };
  // Nesta sessao, antes da releitura: o check gravado pelo painel.
  const now = ifoodPilotJourney({
    connection,
    check: { ok: false, revision: 3, code },
    now: Date.now(),
  });
  assert.equal(now.steps[1].state, "blocked");
  assert.equal(now.steps[1].hint, "journey.authorization.notOwned");
  // Depois da releitura: o mesmo codigo, agora em lastErrorCode.
  const stored = ifoodPilotJourney({
    connection: {
      ...connection,
      lastHealthAt: new Date().toISOString(),
      lastErrorCode: code,
    },
    now: Date.now(),
  });
  assert.equal(stored.steps[1].hint, "journey.authorization.notOwned");
});

test("modulo Merchant recusado: o passo a passo espera, nao trava, nesta sessao e depois", () => {
  const code = accessCheckRefusalCode(
    http(502, {
      code: "IFOOD_MERCHANT_MODULE_REFUSED",
      message: "Sondagem recusada com HTTP 403.",
      retryable: false,
    }),
  );
  assert.equal(code, "IFOOD_MERCHANT_MODULE_REFUSED");
  const connection = {
    publicId: "c1",
    status: "DRAFT",
    executionRevision: 3,
    config: { merchantId: "merchant-1" },
    lastHealthAt: null,
    lastErrorCode: null,
  };
  const now = ifoodPilotJourney({
    connection,
    check: { ok: false, revision: 3, code },
    now: Date.now(),
  });
  assert.equal(now.steps[1].state, "waiting");
  assert.equal(now.steps[1].hint, "journey.authorization.moduleRefused");
  const stored = ifoodPilotJourney({
    connection: { ...connection, lastErrorCode: code },
    now: Date.now(),
  });
  assert.equal(stored.steps[1].state, "waiting");
  assert.equal(stored.steps[1].hint, "journey.authorization.moduleRefused");
});
