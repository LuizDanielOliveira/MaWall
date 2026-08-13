import assert from "node:assert/strict";
import test from "node:test";

import { readWatchdogConfig } from "../src/config.mjs";
import { runDeadmen } from "../src/deadman.mjs";
import { runScheduled } from "../src/index.mjs";
import { runDueProbes } from "../src/probes.mjs";
import {
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  json,
  seedBackup,
} from "./helpers.mjs";

test("cron checks API/admin/menu/site/status/R2 read-only and honors 5/15/60 minute due times", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const config = readWatchdogConfig(environment);
  const calls = [];
  let probeNow = NOW;
  const fetcher = healthyFetcher({ calls, clock: () => probeNow });

  const first = await runDueProbes(config, { now: NOW, fetcher, force: true });
  assert.equal(first.length, 11);
  assert.equal(
    first.every((result) => result.ok),
    true,
  );
  const origins = calls.filter(({ url }) => !url.includes("discord.com"));
  assert.equal(origins.length, 10);
  assert.equal(
    origins.every(({ init }) => init.method === "GET"),
    true,
  );
  assert.equal(
    origins.every(({ init }) => !Object.hasOwn(init.headers, "Content-Type")),
    true,
  );
  const siteCalls = origins.filter(
    ({ url }) => url === "https://site.example.invalid/",
  );
  assert.equal(siteCalls.length, 1);
  assert.equal(
    Object.hasOwn(siteCalls[0].init.headers, "Authorization"),
    false,
  );
  const protectedCalls = origins.filter(({ url }) =>
    /health\/(?:fleet|version)$/u.test(url),
  );
  assert.equal(
    protectedCalls.every(
      ({ init }) =>
        init.headers.Authorization ===
        `Bearer ${environment.API_OBSERVABILITY_TOKEN}`,
    ),
    true,
  );

  calls.length = 0;
  const fiveMinutesLater = new Date(NOW.getTime() + 5 * 60 * 1_000);
  probeNow = fiveMinutesLater;
  const second = await runDueProbes(config, {
    now: fiveMinutesLater,
    fetcher,
  });
  assert.deepEqual(
    second.map(({ check }) => check),
    ["api-live", "api-ready", "api-fleet", "api-version"],
  );
});

test("frontend release identity rejects the obsolete fingerprint shape", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const fetcher = healthyFetcher({
    override(url) {
      if (url.endsWith("/version.json") && url.startsWith("https://admin.")) {
        return Response.json({
          service: "restaurant-os-web",
          commit: SHA,
          builtAt: NOW.toISOString(),
          configFingerprint: "a".repeat(16),
        });
      }
      return undefined;
    },
  });

  const result = await runScheduled(environment, {
    now: NOW,
    fetcher,
    force: true,
  });

  assert.deepEqual(
    result.checks.find(({ check }) => check === "admin-version"),
    {
      check: "admin-version",
      ok: false,
      code: "RELEASE_IDENTITY_INVALID",
      notificationError: null,
    },
  );
});

test("cached storefront status fails closed after staleAfter", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const result = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override(url) {
        if (!url.includes("/public/v1/s/")) return undefined;
        return json({
          open: true,
          reason: null,
          nextOpenAt: null,
          serverNow: new Date(NOW.getTime() - 5 * 60 * 1_000).toISOString(),
          staleAfter: new Date(NOW.getTime() - 4 * 60 * 1_000).toISOString(),
        });
      },
    }),
  });
  assert.deepEqual(
    result.find(({ check }) => check === "menu-status"),
    {
      check: "menu-status",
      ok: false,
      code: "STOREFRONT_STATUS_INVALID",
      notificationError: null,
    },
  );
});

test("site probe requires a complete public document behind exactly one GET", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const result = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override(url) {
        if (url !== "https://site.example.invalid/") return undefined;
        return new Response("<html><body>cut off by the CDN", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      },
    }),
  });
  assert.deepEqual(
    result.find(({ check }) => check === "site"),
    {
      check: "site",
      ok: false,
      code: "SITE_CONTENT_INVALID",
      notificationError: null,
    },
  );

  const redirected = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override(url) {
        if (url !== "https://site.example.invalid/") return undefined;
        return new Response(null, { status: 204 });
      },
    }),
  });
  assert.equal(
    redirected.find(({ check }) => check === "site").code,
    "HTTP_UNAVAILABLE",
  );
});

test("without SITE_ORIGIN the site probe never fetches and is explicitly not configured", async () => {
  const environment = enabledEnvironment({ SITE_ORIGIN: undefined });
  seedBackup(environment.BACKUPS);
  const calls = [];
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({ calls }),
  });
  assert.deepEqual(
    results.find(({ check }) => check === "site"),
    {
      check: "site",
      ok: false,
      code: "SITE_NOT_CONFIGURED",
      notificationError: null,
    },
  );
  assert.equal(
    calls.some(({ url }) => url.startsWith("https://site.")),
    false,
  );
  // Nao configurada nunca vira incidente: nenhum alerta sai para o receiver.
  assert.equal(
    calls.some(({ url }) => url.includes("discord.com")),
    false,
  );
  // E nunca vira estado persistido que um /metrics leria como saude.
  assert.equal(
    [...environment.WATCHDOG_STATE.values.keys()].some((key) =>
      key.endsWith(":site"),
    ),
    false,
  );
});

test("ordinary outage alerts on the second failure, deduplicates, then recovers", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const config = readWatchdogConfig(environment);
  let readyHealthy = false;
  let probeNow = NOW;
  const deliveries = [];
  const fetcher = healthyFetcher({
    clock: () => probeNow,
    override: async (url, init) => {
      if (url.includes("discord.com")) {
        deliveries.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/health/ready") && !readyHealthy) {
        return json({ status: "error" }, { status: 503 });
      }
      return null;
    },
  });

  await runDueProbes(config, { now: NOW, fetcher, force: true });
  assert.equal(deliveries.length, 0);
  probeNow = new Date(NOW.getTime() + 5 * 60 * 1_000);
  await runDueProbes(config, {
    now: probeNow,
    fetcher,
    force: true,
  });
  assert.equal(deliveries.length, 1);
  const alert = JSON.parse(deliveries[0].content);
  assert.deepEqual(Object.keys(alert), [
    "severity",
    "environment",
    "check",
    "observedAt",
    "releaseSha",
    "code",
    "firstFailureAt",
    "consecutiveFailures",
    "runbook",
  ]);
  assert.equal(alert.check, "api-ready");
  assert.equal(alert.consecutiveFailures, 2);
  assert.doesNotMatch(deliveries[0].content, /https?:|sandbox|body|slug/iu);

  probeNow = new Date(NOW.getTime() + 10 * 60 * 1_000);
  await runDueProbes(config, {
    now: probeNow,
    fetcher,
    force: true,
  });
  assert.equal(deliveries.length, 1);

  readyHealthy = true;
  probeNow = new Date(NOW.getTime() + 15 * 60 * 1_000);
  await runDueProbes(config, {
    now: probeNow,
    fetcher,
    force: true,
  });
  assert.equal(deliveries.length, 2);
  assert.equal(JSON.parse(deliveries[1].content).code, "RECOVERED");
});

test("manifest leak or missing ciphertext alerts immediately with no raw value", async () => {
  const environment = enabledEnvironment();
  const { manifestKey, manifest } = seedBackup(environment.BACKUPS);
  environment.BACKUPS.putJson(manifestKey, {
    ...manifest,
    customerToken: "never-forward-this-value",
  });
  const config = readWatchdogConfig(environment);
  const deliveries = [];
  const fetcher = healthyFetcher({
    override: async (url, init) => {
      if (!url.includes("discord.com")) return null;
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  });
  const results = await runDueProbes(config, {
    now: NOW,
    fetcher,
    force: true,
  });
  assert.equal(
    results.find(({ check }) => check === "backup-r2").code,
    "POSSIBLE_DATA_LEAK",
  );
  assert.equal(deliveries.length, 1);
  assert.doesNotMatch(deliveries[0].content, /never-forward|customer|token/iu);

  const missingEnvironment = enabledEnvironment();
  const seeded = seedBackup(missingEnvironment.BACKUPS);
  missingEnvironment.BACKUPS.objects.delete(seeded.objectKey);
  const missingDeliveries = [];
  const missingResults = await runDueProbes(
    readWatchdogConfig(missingEnvironment),
    {
      now: NOW,
      force: true,
      fetcher: healthyFetcher({
        override(url, init) {
          if (!url.includes("discord.com")) return undefined;
          missingDeliveries.push(JSON.parse(init.body));
          return new Response(null, { status: 204 });
        },
      }),
    },
  );
  assert.equal(
    missingResults.find(({ check }) => check === "backup-r2").code,
    "BACKUP_CORRUPT",
  );
  assert.equal(missingDeliveries.length, 1);
});

test("financial evidence checksum mismatch is immediate backup corruption", async () => {
  const environment = enabledEnvironment();
  const { manifestKey, manifest } = seedBackup(environment.BACKUPS);
  environment.BACKUPS.putJson(manifestKey, {
    ...manifest,
    financialCatalogSha256: "0".repeat(64),
  });
  const deliveries = [];
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override(url, init) {
        if (!url.includes("discord.com")) return undefined;
        deliveries.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      },
    }),
  });
  assert.equal(
    results.find(({ check }) => check === "backup-r2").code,
    "BACKUP_CORRUPT",
  );
  assert.equal(deliveries.length, 1);
});

test("deadman pages after a daily gap for worker and each external source", async () => {
  const environment = enabledEnvironment();
  const config = readWatchdogConfig(environment);
  const deliveries = [];
  const fetcher = healthyFetcher({
    override: async (url, init) => {
      if (!url.includes("discord.com")) return null;
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  });
  await runDeadmen(config, { now: NOW, fetcher });
  assert.equal(deliveries.length, 0);
  await runDeadmen(config, {
    now: new Date(NOW.getTime() + 26 * 60 * 60 * 1_000),
    fetcher,
  });
  assert.deepEqual(
    deliveries.map(({ content }) => JSON.parse(content).check).sort(),
    ["deadman-alertmanager", "deadman-synthetic-monitor", "deadman-watchdog"],
  );
});

test("receiver outage during deadman never prevents the health probes", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  environment.WATCHDOG_STATE.values.set(
    "runtime:production:installed-at",
    new Date(NOW.getTime() - 26 * 60 * 60 * 1_000).toISOString(),
  );
  const result = await runScheduled(environment, {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override(url) {
        if (url.includes("discord.com")) {
          return new Response(null, { status: 503 });
        }
        return undefined;
      },
    }),
  });
  assert.equal(result.status, "completed");
  assert.equal(result.checks.length, 11);
  assert.equal(
    result.checks.every(({ ok }) => ok),
    true,
  );
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get("delivery:production:latest"),
    ).status,
    "failed",
  );
});
