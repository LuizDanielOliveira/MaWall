import assert from "node:assert/strict";
import test from "node:test";

import { runDeadmen } from "../src/deadman.mjs";
import { acceptSyntheticHeartbeat } from "../src/heartbeat-authority-client.mjs";
import { runScheduled } from "../src/index.mjs";
import { runDueProbes } from "../src/probes.mjs";
import {
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  json,
  readTestWatchdogConfig as readWatchdogConfig,
  seedBackup,
  withTestBackups,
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

  const result = await runScheduled(
    environment,
    withTestBackups(environment, { now: NOW, fetcher, force: true }),
  );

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
  const alert = deliveries[0].content;
  // O dono le a consequencia primeiro; o detalhe tecnico fica na ultima linha.
  const lines = alert.split("\n");
  assert.match(lines[0], /URGENTE/u);
  assert.match(lines[0], /não está conseguindo salvar/u);
  assert.match(lines[3], /^O que fazer: /u);
  assert.match(lines.at(-1), /^Detalhe técnico: /u);
  assert.match(alert, /verificação=api-ready/u);
  assert.match(alert, /falhas seguidas=2/u);
  assert.doesNotMatch(alert, /https?:|sandbox|body|slug/iu);
  assert.ok(alert.length <= 2_000);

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
  assert.match(deliveries[1].content, /NORMALIZADO/u);
  assert.match(deliveries[1].content, /erro=RECOVERED/u);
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

test("a fonte que nunca foi instalada nunca dispara alarme falso na estreia", async () => {
  const environment = enabledEnvironment();
  const config = readWatchdogConfig(environment);
  const deliveries = [];
  const fetcher = deliveryCollector(deliveries);

  await runDeadmen(config, { now: NOW, fetcher });
  assert.equal(deliveries.length, 0);

  // 26h depois da ativacao: antes desta correcao o dono recebia DOIS alertas
  // vermelhos de "coracao parado" de `synthetic-monitor` e `alertmanager`, que
  // nunca foram instalados. Alarme falso na estreia treina a pessoa a ignorar
  // o canal — e o canal ignorado esta morto quando o incidente for real.
  await runDeadmen(config, {
    now: new Date(NOW.getTime() + 26 * 60 * 60 * 1_000),
    fetcher,
  });
  assert.deepEqual(alertedChecks(deliveries), ["deadman-watchdog"]);

  // E continua calado indefinidamente, nao apenas no primeiro dia.
  await runDeadmen(config, {
    now: new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1_000),
    fetcher,
  });
  assert.equal(
    alertedChecks(deliveries).includes("deadman-synthetic-monitor"),
    false,
  );
});

test("a fonte que ja bateu ponto e depois calou continua cobrada", async () => {
  const environment = enabledEnvironment();
  const config = readWatchdogConfig(environment);
  const deliveries = [];
  const fetcher = deliveryCollector(deliveries);

  // Bateu ponto uma vez: a partir daqui o silencio dela e defeito, nao ausencia.
  await acceptSyntheticHeartbeat(
    config,
    {
      source: "synthetic-monitor",
      environment: "production",
      observedAt: NOW.toISOString(),
      status: "healthy",
      releaseSha: SHA,
    },
    NOW,
  );

  await runDeadmen(config, { now: NOW, fetcher });
  assert.equal(deliveries.length, 0);
  await runDeadmen(config, {
    now: new Date(NOW.getTime() + 26 * 60 * 60 * 1_000),
    fetcher,
  });
  assert.deepEqual(alertedChecks(deliveries), [
    "deadman-synthetic-monitor",
    "deadman-watchdog",
  ]);
});

test("a fonte declarada e cobrada mesmo sem nunca ter batido ponto", async () => {
  const environment = enabledEnvironment({
    WATCHDOG_DEADMAN_SOURCES: "alertmanager",
  });
  const config = readWatchdogConfig(environment);
  assert.deepEqual(config.deadmanSources, ["alertmanager"]);
  const deliveries = [];
  const fetcher = deliveryCollector(deliveries);

  await runDeadmen(config, { now: NOW, fetcher });
  assert.equal(deliveries.length, 0);
  await runDeadmen(config, {
    now: new Date(NOW.getTime() + 26 * 60 * 60 * 1_000),
    fetcher,
  });
  assert.deepEqual(alertedChecks(deliveries), [
    "deadman-alertmanager",
    "deadman-watchdog",
  ]);
});

function deliveryCollector(deliveries) {
  return healthyFetcher({
    override: async (url, init) => {
      if (!url.includes("discord.com")) return null;
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  });
}

function alertedChecks(deliveries) {
  return deliveries
    .map(({ content }) => /verificação=([a-z0-9-]+)/u.exec(content)?.[1])
    .sort();
}

test("receiver outage during deadman never prevents the health probes", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  environment.WATCHDOG_STATE.values.set(
    "runtime:production:installed-at",
    new Date(NOW.getTime() - 26 * 60 * 60 * 1_000).toISOString(),
  );
  const result = await runScheduled(
    environment,
    withTestBackups(environment, {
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
    }),
  );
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
