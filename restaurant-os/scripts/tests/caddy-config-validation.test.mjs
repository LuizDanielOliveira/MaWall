import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CADDY_VALIDATION_IMAGE,
  CADDY_VERSION,
  RAILPACK_MISE_IMAGE_VERSION,
  assertAdaptedCaddyContract,
  assertRedactedAccessLog,
  runCaddyConfigValidation,
} from "../lib/caddy-config-validation.mjs";

test("imagem de validacao fixa Caddy e as imagens builder/runtime do Railpack", async () => {
  const dockerfile = await readFile(
    new URL("../lib/caddy-validation.Dockerfile", import.meta.url),
    "utf8",
  );
  assert.equal(CADDY_VERSION, "2.11.4");
  assert.equal(RAILPACK_MISE_IMAGE_VERSION, "mise-2026.3.17");
  assert.equal(CADDY_VALIDATION_IMAGE.includes("latest"), false);
  assert.match(dockerfile, /railpack-builder:mise-2026\.3\.17/u);
  assert.match(dockerfile, /railpack-runtime:mise-2026\.3\.17/u);
  assert.match(dockerfile, /CADDY_VERSION=2\.11\.4/u);
  assert.doesNotMatch(dockerfile, /:latest\b|caddy@(?:latest|2)["\s]/u);
});

test("contrato do adapter exige rotas e todos os filtros de redacao", () => {
  const handlers = ["reverse_proxy", "file_server", "headers"].map(
    (handler) => ({
      handler,
    }),
  );
  const document = {
    apps: { http: { servers: { srv0: { routes: [{ handle: handlers }] } } } },
    logging: {
      logs: {
        default: {
          encoder: {
            format: "filter",
            wrap: { format: "json" },
            fields: Object.fromEntries(
              [
                "request>uri>query>token",
                "secret",
                "code",
                "access_token",
                "refresh_token",
                "id_token",
                "api_key",
                "key",
                "signature",
                "sig",
                "client_secret",
                "password",
                "X-Api-Key",
                "X-Csrf-Token",
                "X-Ifood-Signature",
                "X-Restaurant-Os-Signature",
              ].map((name) => [name, { filter: "delete" }]),
            ),
          },
        },
      },
    },
  };
  assert.equal(assertAdaptedCaddyContract(JSON.stringify(document)), true);
  delete document.logging.logs.default.encoder.fields[
    "request>uri>query>token"
  ];
  assert.throws(
    () => assertAdaptedCaddyContract(JSON.stringify(document)),
    /CADDY_VALIDATION_ADAPTED_CONTRACT_INCOMPLETE/u,
  );
});

test("smoke de log exige marcador observavel e ausencia de sentinelas", () => {
  assert.equal(
    assertRedactedAccessLog(
      '{"request":{"uri":"/?ordinary=mawall-log-redaction-smoke"}}',
    ),
    true,
  );
  assert.throws(
    () =>
      assertRedactedAccessLog(
        "mawall-log-redaction-smoke MAWALL_TOKEN_SENTINEL_8d41",
      ),
    /CADDY_VALIDATION_ACCESS_LOG_SECRET_EXPOSED/u,
  );
  assert.throws(
    () => assertRedactedAccessLog('{"request":{"uri":"/"}}'),
    /CADDY_VALIDATION_ACCESS_LOG_MISSING/u,
  );
});

test("Docker ausente ou daemon indisponivel e NO_GO, nunca skip", async () => {
  const execute = async () => ({ code: 1, stdout: "", stderr: "denied" });
  await assert.rejects(
    runCaddyConfigValidation({ execute }),
    /CADDY_VALIDATION_DOCKER_UNAVAILABLE/u,
  );
});
