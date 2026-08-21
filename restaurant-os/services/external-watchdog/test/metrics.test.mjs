import assert from "node:assert/strict";
import test from "node:test";

import { routeRequest } from "../src/index.mjs";
import { runDueProbes } from "../src/probes.mjs";
import {
  BACKUP_ID,
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  post,
  readTestWatchdogConfig as readWatchdogConfig,
  seedBackup,
} from "./helpers.mjs";

const CHECKS = new Set([
  "api-live",
  "api-ready",
  "api-fleet",
  "api-version",
  "admin-health",
  "admin-version",
  "menu-health",
  "menu-version",
  "site",
  "menu-status",
  "backup-r2",
  "synthetic-monitor",
]);

test("metrics requires Bearer and exports only bounded status/age series", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const config = readWatchdogConfig(environment);
  const fetcher = healthyFetcher();
  await runDueProbes(config, { now: NOW, fetcher, force: true });
  await routeRequest(
    post("/heartbeat", {
      source: "synthetic-monitor",
      environment: "production",
      observedAt: NOW.toISOString(),
      status: "healthy",
      releaseSha: SHA,
      stage: "tracking",
    }),
    environment,
    { now: NOW, fetcher },
  );

  const missingAuth = await routeRequest(
    new Request("https://watchdog.example.invalid/metrics"),
    environment,
    { now: NOW },
  );
  assert.equal(missingAuth.status, 401);

  const response = await routeRequest(
    new Request("https://watchdog.example.invalid/metrics", {
      headers: { Authorization: `Bearer ${environment.WATCHDOG_INGEST_TOKEN}` },
    }),
    environment,
    { now: NOW },
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/plain/u);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.text();
  const samples = body.split("\n").filter((line) => line.startsWith("mawall_"));
  assert.equal(samples.length, 25);
  assert.deepEqual(
    new Set(samples.map((line) => line.slice(0, line.indexOf("{")))),
    new Set([
      "mawall_external_check_healthy",
      "mawall_external_check_age_seconds",
      "mawall_backup_age_seconds",
      "mawall_kv_request_write_ok",
      "mawall_synthetic_last_success_age_seconds",
    ]),
  );
  for (const line of samples) {
    const match =
      /\{environment="(production|staging)",check="([a-z0-9-]+)",status="([A-Za-z0-9_-]+)"\} (?:\d+|\+Inf)$/u.exec(
        line,
      );
    assert.ok(match, line);
    assert.ok(
      CHECKS.has(match[2]) || match[2] === "kv-write-selftest",
      match[2],
    );
  }
  // O autoteste de escrita KV em contexto de requisicao passa no runtime de
  // teste; em producao ele e quem responde se o put falha por plataforma.
  assert.match(
    body,
    /mawall_kv_request_write_ok\{environment="production",check="kv-write-selftest",status="ok"\} 1/u,
  );
  assert.match(body, /mawall_backup_age_seconds\{[^}]+\} 21600/u);
  assert.match(body, /mawall_synthetic_last_success_age_seconds\{[^}]+\} 0/u);
  assert.doesNotMatch(
    body,
    new RegExp(
      `${SHA}|${BACKUP_ID}|example\\.invalid|sandbox|tracking|Bearer`,
      "iu",
    ),
  );

  const emptyEnvironment = enabledEnvironment();
  const emptyResponse = await routeRequest(
    new Request("https://watchdog.example.invalid/metrics", {
      headers: {
        Authorization: `Bearer ${emptyEnvironment.WATCHDOG_INGEST_TOKEN}`,
      },
    }),
    emptyEnvironment,
    { now: NOW },
  );
  assert.match(
    await emptyResponse.text(),
    /mawall_backup_age_seconds\{[^}]+\} \+Inf/u,
  );

  // Sem SITE_ORIGIN o /metrics declara a sonda como "not-configured" com valor
  // zero — visivel e nunca verde, distinta de "unknown" (instalada e nunca
  // observada).
  const unconfiguredEnvironment = enabledEnvironment({
    SITE_ORIGIN: undefined,
  });
  const unconfiguredResponse = await routeRequest(
    new Request("https://watchdog.example.invalid/metrics", {
      headers: {
        Authorization: `Bearer ${unconfiguredEnvironment.WATCHDOG_INGEST_TOKEN}`,
      },
    }),
    unconfiguredEnvironment,
    { now: NOW },
  );
  const unconfiguredBody = await unconfiguredResponse.text();
  assert.match(
    unconfiguredBody,
    /mawall_external_check_healthy\{environment="production",check="site",status="not-configured"\} 0/u,
  );
  assert.match(
    unconfiguredBody,
    /mawall_external_check_age_seconds\{environment="production",check="site",status="not-configured"\} \+Inf/u,
  );

  const failedAt = new Date(NOW.getTime() + 5 * 60 * 1_000);
  await routeRequest(
    post("/heartbeat", {
      source: "synthetic-monitor",
      environment: "production",
      observedAt: failedAt.toISOString(),
      status: "failed",
      releaseSha: SHA,
      code: "TRACKING_FAILED",
      stage: "tracking",
    }),
    environment,
    { now: failedAt, fetcher },
  );
  const later = new Date(NOW.getTime() + 10 * 60 * 1_000);
  const afterFailure = await routeRequest(
    new Request("https://watchdog.example.invalid/metrics", {
      headers: { Authorization: `Bearer ${environment.WATCHDOG_INGEST_TOKEN}` },
    }),
    environment,
    { now: later },
  );
  const afterFailureBody = await afterFailure.text();
  assert.match(
    afterFailureBody,
    /mawall_synthetic_last_success_age_seconds\{environment="production",check="synthetic-monitor",status="alerting"\} 600/u,
  );
});
