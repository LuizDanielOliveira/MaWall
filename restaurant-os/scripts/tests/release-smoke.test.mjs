import assert from "node:assert/strict";
import test from "node:test";

import {
  RELEASE_SMOKE_SURFACES,
  smokeBlockProblems,
} from "../lib/release-rehearsal.mjs";
import {
  SmokeUsageError,
  parseSmokeArguments,
  runReleaseSmoke,
} from "../lib/release-smoke.mjs";

const SHA = "c".repeat(40);
const OTHER_SHA = "d".repeat(40);
const OPAQUE_REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/u;

test("smoke sem --base-url falha fechado com mensagem clara, nunca 'pulou'", () => {
  assert.throws(
    () => parseSmokeArguments(["--env", "staging"]),
    (error) =>
      error instanceof SmokeUsageError &&
      /--base-url e obrigatorio/u.test(error.message) &&
      /fail-closed/u.test(error.message),
  );
});

test("smoke exige --env staging|production e recusa argumento desconhecido", () => {
  assert.throws(() => parseSmokeArguments([]), /--env deve ser exatamente/u);
  assert.throws(
    () =>
      parseSmokeArguments(["--env", "prod", "--base-url", "https://x.com"]),
    /--env deve ser exatamente/u,
  );
  assert.throws(
    () =>
      parseSmokeArguments([
        "--env",
        "staging",
        "--base-url",
        "https://x.com",
        "--frufru",
        "1",
      ]),
    /argumento desconhecido/u,
  );
  assert.throws(
    () =>
      parseSmokeArguments([
        "--env=staging",
        "--base-url=https://user:pass@x.com",
      ]),
    /credenciais/u,
  );
  assert.throws(
    () =>
      parseSmokeArguments([
        "--env=staging",
        "--base-url=https://x.com",
        "--expected-sha=abc",
      ]),
    /--expected-sha/u,
  );
});

test("smoke aceita as duas formas de flag e normaliza URLs", () => {
  const parsed = parseSmokeArguments([
    "--env=production",
    "--base-url",
    "https://loja.example.com/",
    "--api-url=https://api.example.com",
  ]);
  assert.deepEqual(parsed, {
    environment: "production",
    baseUrl: "https://loja.example.com",
    apiUrl: "https://api.example.com",
    adminUrl: null,
    expectedSha: null,
  });
});

test("api-url sem token de observabilidade falha fechado", async () => {
  await assert.rejects(
    runReleaseSmoke({
      environment: "staging",
      baseUrl: "https://loja.example.com",
      apiUrl: "https://api.example.com",
      expectedSha: SHA,
      metricsToken: null,
      fetcher: async () => {
        throw new Error("nao deve sondar");
      },
    }),
    /METRICS_TOKEN/u,
  );
});

test("smoke completo aprova identidades e emite bloco no formato do ensaio REL-01", async () => {
  const report = await runReleaseSmoke({
    environment: "staging",
    baseUrl: "https://loja.example.com",
    apiUrl: "https://api.example.com",
    adminUrl: "https://admin.example.com",
    expectedSha: SHA,
    metricsToken: "token-de-teste",
    fetcher: healthyFetcher(),
  });

  assert.equal(report.result, "PASS");
  assert.deepEqual(
    Object.keys(report.smoke).sort(),
    [...RELEASE_SMOKE_SURFACES].sort(),
  );
  for (const surface of ["api", "admin", "menu"]) {
    assert.equal(report.smoke[surface].result, "PASS", surface);
    assert.match(report.smoke[surface].evidenceRef, OPAQUE_REF, surface);
    assert.match(
      report.smoke[surface].observedAt,
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u,
    );
  }
  for (const surface of ["fleet", "synthetic", "browser"]) {
    assert.deepEqual(report.smoke[surface], {
      result: "PENDING",
      observedAt: null,
      evidenceRef: null,
    });
  }
  assert.equal(report.unverifiedSurfaces.length, 3);

  // Completadas as superficies dos outros instrumentos, o bloco passa NO
  // validador real do ensaio (validateSmoke) — mesma forma, mesmos campos.
  const completed = { ...report.smoke };
  for (const surface of ["fleet", "synthetic", "browser"]) {
    completed[surface] = {
      result: "PASS",
      observedAt: report.smoke.menu.observedAt,
      evidenceRef: `rel01-${surface}-evidence`,
    };
  }
  assert.deepEqual(smokeBlockProblems(completed), []);
});

test("SHA servido divergente reprova a superficie e o resultado", async () => {
  const report = await runReleaseSmoke({
    environment: "staging",
    baseUrl: "https://loja.example.com",
    apiUrl: "https://api.example.com",
    expectedSha: SHA,
    metricsToken: "token-de-teste",
    fetcher: healthyFetcher({ apiCommit: OTHER_SHA }),
  });

  assert.equal(report.result, "FAIL");
  assert.equal(report.smoke.api.result, "FAIL");
  assert.equal(report.smoke.menu.result, "PASS");
  assert.equal(report.failures.length, 1);
  assert.match(report.failures[0].failure, /diverge do esperado/u);
});

test("vitrine sem o marcador de identidade reprova mesmo com healthz verde", async () => {
  const report = await runReleaseSmoke({
    environment: "production",
    baseUrl: "https://loja.example.com",
    expectedSha: SHA,
    fetcher: healthyFetcher({ storefrontHtml: "<html><head></head></html>" }),
  });

  assert.equal(report.result, "FAIL");
  assert.equal(report.smoke.menu.result, "FAIL");
  assert.match(
    report.failures[0].failure,
    /sem o marcador de identidade app-commit/u,
  );
});

function healthyFetcher({ apiCommit = SHA, storefrontHtml } = {}) {
  const html =
    storefrontHtml ??
    `<html><head><title>Loja</title>\n    <meta name="app-commit" content="${SHA}" /></head><body></body></html>`;
  const routes = new Map([
    [
      "https://loja.example.com/healthz",
      json({
        service: "restaurant-os-menu",
        commit: SHA,
        builtAt: "2026-08-13T00:00:00.000Z",
        configFingerprint: "sha256:0123456789abcdef",
      }),
    ],
    ["https://loja.example.com/", htmlResponse(html)],
    [
      "https://admin.example.com/healthz",
      json({
        service: "restaurant-os-web",
        commit: SHA,
        builtAt: "2026-08-13T00:00:00.000Z",
        configFingerprint: "sha256:0123456789abcdef",
      }),
    ],
    [
      "https://api.example.com/api/health/version",
      json({
        service: "restaurant-os-api",
        commit: apiCommit,
        migrationHead: "20260813020000_ai01_ai02_private_chat",
      }),
    ],
  ]);
  return async (url) => {
    const response = routes.get(url);
    if (!response) throw Object.assign(new Error("rota"), { code: "ENOTFOUND" });
    return response;
  };
}

function json(body) {
  return { status: 200, json: async () => body, text: async () => "" };
}

function htmlResponse(body) {
  return { status: 200, json: async () => ({}), text: async () => body };
}
