import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { readWatchdogConfig } from "../src/config.mjs";
import { routeRequest, runScheduled } from "../src/index.mjs";
import { enabledEnvironment } from "./helpers.mjs";

test("missing activation is inert before bindings, secrets or network are read", async () => {
  let fetched = false;
  assert.deepEqual(readWatchdogConfig({}), { enabled: false });
  assert.deepEqual(
    await runScheduled({}, { fetcher: async () => (fetched = true) }),
    { status: "disabled", checks: [] },
  );
  const response = await routeRequest(
    new Request("https://watchdog.invalid/heartbeat", { method: "POST" }),
    {},
    { fetcher: async () => (fetched = true) },
  );
  assert.equal(response.status, 503);
  assert.equal(fetched, false);
});

test("activation, origins, private status URL, bindings and one receiver fail closed", () => {
  const valid = enabledEnvironment();
  const parsed = readWatchdogConfig(valid);
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.expectedReleaseSha, valid.CF_VERSION_METADATA.tag);
  assert.deepEqual(parsed.workerVersion, valid.CF_VERSION_METADATA);
  assert.equal(parsed.heartbeatAuthority, valid.SYNTHETIC_HEARTBEAT_AUTHORITY);
  assert.equal(typeof parsed.backups.list, "function");
  assert.equal(typeof parsed.backups.get, "function");
  assert.equal(typeof parsed.backups.head, "function");
  assert.equal(parsed.requestTimeoutMs, 4_000);
  assert.equal("put" in parsed.backups, false);
  assert.equal("delete" in parsed.backups, false);
  assert.equal(
    readWatchdogConfig(valid).siteOrigin,
    "https://site.example.invalid",
  );
  // O site e opcional: sem SITE_ORIGIN o worker sobe com a sonda declarada
  // como nao configurada, nunca como verde.
  assert.equal(
    readWatchdogConfig({ ...valid, SITE_ORIGIN: undefined }).siteOrigin,
    null,
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        SITE_ORIGIN: "http://site.example.invalid",
      }),
    { code: "SITE_ORIGIN_INVALID" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        SITE_ORIGIN: "https://site.example.invalid/landing",
      }),
    { code: "SITE_ORIGIN_INVALID" },
  );
  assert.throws(
    () => readWatchdogConfig({ ...valid, WATCHDOG_ACTIVATION: "enabled" }),
    { code: "WATCHDOG_ACTIVATION_INVALID" },
  );
  assert.throws(
    () => readWatchdogConfig({ ...valid, API_BASE_URL: "http://api.invalid" }),
    { code: "API_BASE_URL_INVALID" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        MENU_STATUS_URL:
          "https://menu.example.invalid/public/v1/s/private-store/status",
      }),
    { code: "MENU_STATUS_URL_INVALID" },
  );
  // A API real monta tudo sob o prefixo global `/api`: em producao a vitrine
  // responde em `/api/public/v1/s/<slug>/status`. Ate 15/08/2026 o padrao
  // recusava essa forma, entao NENHUMA url de producao era aceita e o Worker
  // morria em MENU_STATUS_URL_INVALID dentro do cron — sem log, porque o
  // scheduled roda em waitUntil. As duas formas passam; o resto segue estrito.
  assert.equal(
    readWatchdogConfig({
      ...valid,
      MENU_STATUS_URL:
        "https://api.example.invalid/api/public/v1/s/sandbox/status",
    }).menuStatusUrl,
    "https://api.example.invalid/api/public/v1/s/sandbox/status",
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        MENU_STATUS_URL:
          "https://api.example.invalid/api/public/v1/s/sandbox/statuses",
      }),
    { code: "MENU_STATUS_URL_INVALID" },
  );
  assert.throws(
    () => readWatchdogConfig({ ...valid, WATCHDOG_STATE: undefined }),
    { code: "WATCHDOG_STATE_BINDING_REQUIRED" },
  );
  for (const [name, code] of [
    ["R2_S3_ENDPOINT", "R2_S3_ENDPOINT_INVALID"],
    ["R2_S3_BUCKET", "R2_S3_BUCKET_REQUIRED"],
    ["R2_S3_ACCESS_KEY_ID", "R2_S3_ACCESS_KEY_ID_REQUIRED"],
    ["R2_S3_SECRET_ACCESS_KEY", "R2_S3_SECRET_ACCESS_KEY_REQUIRED"],
  ]) {
    assert.throws(() => readWatchdogConfig({ ...valid, [name]: undefined }), {
      code,
    });
  }
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        R2_S3_ENDPOINT: "https://example.invalid",
      }),
    { code: "R2_S3_ENDPOINT_INVALID" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        R2_S3_ENDPOINT: `${valid.R2_S3_ENDPOINT}:443`,
      }),
    { code: "R2_S3_ENDPOINT_INVALID" },
  );
  assert.throws(
    () => readWatchdogConfig({ ...valid, R2_S3_BUCKET: "Mawall_Backups" }),
    { code: "R2_S3_BUCKET_INVALID" },
  );
  for (const jurisdiction of ["eu", "fedramp"]) {
    assert.equal(
      readWatchdogConfig({
        ...valid,
        R2_S3_ENDPOINT: `https://${"a".repeat(32)}.${jurisdiction}.r2.cloudflarestorage.com`,
      }).enabled,
      true,
    );
  }
  const longSessionToken = "t".repeat(768);
  let backupOptions;
  readWatchdogConfig(
    { ...valid, R2_S3_SESSION_TOKEN: longSessionToken },
    {
      createBackups(options) {
        backupOptions = options;
        return valid.BACKUPS;
      },
    },
  );
  assert.equal(backupOptions.sessionToken, longSessionToken);
  assert.equal(backupOptions.timeoutMs, 4_000);
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        R2_S3_SESSION_TOKEN: "t".repeat(16 * 1_024 + 1),
      }),
    { code: "R2_S3_SESSION_TOKEN_INVALID" },
  );
  assert.throws(
    () =>
      readWatchdogConfig(valid, {
        createBackups: () => ({
          list() {},
          get() {},
          head() {},
          delete() {},
        }),
      }),
    { code: "R2_S3_READ_CLIENT_INVALID" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        SYNTHETIC_HEARTBEAT_AUTHORITY: undefined,
      }),
    { code: "SYNTHETIC_HEARTBEAT_AUTHORITY_BINDING_REQUIRED" },
  );
  assert.throws(
    () => readWatchdogConfig({ ...valid, CF_VERSION_METADATA: undefined }),
    { code: "CF_VERSION_METADATA_BINDING_REQUIRED" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        CF_VERSION_METADATA: {
          ...valid.CF_VERSION_METADATA,
          tag: "production-latest",
        },
      }),
    { code: "EXPECTED_RELEASE_SHA_INVALID" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...valid,
        TELEGRAM_BOT_TOKEN: `123456:${"x".repeat(32)}`,
        TELEGRAM_CHAT_ID: "-123",
      }),
    { code: "ALERT_CHANNEL_EXACTLY_ONE_REQUIRED" },
  );
});

test("wrangler is pinned, schema-backed, required by the root gate and contains no secrets", async () => {
  const [
    config,
    packageJson,
    rootPackageJson,
    schema,
    configCheck,
    entrypoint,
    authoritySource,
  ] = await Promise.all([
    readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8").then(
      JSON.parse,
    ),
    readFile(new URL("../../../package.json", import.meta.url), "utf8").then(
      JSON.parse,
    ),
    readFile(
      new URL("../node_modules/wrangler/config-schema.json", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../scripts/check-config.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/entrypoint.mjs", import.meta.url), "utf8"),
    readFile(
      new URL("../src/heartbeat-authority.mjs", import.meta.url),
      "utf8",
    ),
  ]);
  assert.doesNotThrow(() => JSON.parse(schema));
  assert.equal(packageJson.devDependencies.wrangler, "4.131.1");
  assert.equal(
    packageJson.scripts["check:config"],
    "node ./scripts/check-config.mjs",
  );
  assert.match(packageJson.scripts.check, /pnpm run check:config/u);
  assert.match(packageJson.scripts.test, /pnpm run test:runtime/u);
  assert.equal(
    packageJson.devDependencies["@cloudflare/vitest-pool-workers"],
    "0.22.0",
  );
  assert.equal(packageJson.devDependencies.vitest, "4.1.11");
  assert.equal(packageJson.dependencies.aws4fetch, "1.0.20");
  assert.match(configCheck, /"deploy",\s*"--dry-run"/u);
  assert.match(configCheck, /WRANGLER_SEND_METRICS:\s*"false"/u);
  assert.match(
    rootPackageJson.scripts["test:external-watchdog"],
    /--filter @restaurant-os\/external-watchdog check/u,
  );
  assert.match(
    config,
    /"\$schema"\s*:\s*"\.\/node_modules\/wrangler\/config-schema\.json"/u,
  );
  assert.match(config, /"crons"\s*:\s*\["\*\/5 \* \* \* \*"\]/u);
  assert.match(config, /^\s*"keep_vars"\s*:\s*true,\s*$/mu);
  assert.match(config, /"binding"\s*:\s*"WATCHDOG_STATE"/u);
  assert.doesNotMatch(config, /"r2_buckets"\s*:/u);
  assert.doesNotMatch(config, /"binding"\s*:\s*"BACKUPS"/u);
  assert.match(
    config,
    /"name"\s*:\s*"SYNTHETIC_HEARTBEAT_AUTHORITY"[\s\S]*"class_name"\s*:\s*"SyntheticHeartbeatAuthority"/u,
  );
  assert.match(
    config,
    /"tag"\s*:\s*"v1"[\s\S]*"new_sqlite_classes"\s*:\s*\["SyntheticHeartbeatAuthority"\]/u,
  );
  assert.doesNotMatch(config, /"new_classes"\s*:/u);
  assert.match(
    entrypoint,
    /export \{ SyntheticHeartbeatAuthority \} from "\.\/heartbeat-authority\.mjs"/u,
  );
  assert.match(authoritySource, /extends DurableObject/u);
  assert.match(authoritySource, /storage\.transactionSync/u);
  assert.doesNotMatch(authoritySource, /\bfetch\s*\(/u);
  assert.match(
    config,
    /"version_metadata"[\s\S]*"binding"\s*:\s*"CF_VERSION_METADATA"/u,
  );
  assert.match(config, /"WATCHDOG_ENVIRONMENT"\s*:\s*"production"/u);
  assert.doesNotMatch(config, /"routes?"\s*:/u);
  for (const secret of [
    "WATCHDOG_ACTIVATION",
    "WATCHDOG_INGEST_TOKEN",
    "API_OBSERVABILITY_TOKEN",
    "MENU_STATUS_URL",
    "DISCORD_WEBHOOK_URL",
    "TELEGRAM_BOT_TOKEN",
    "SITE_BASE_URL",
    "SITE_ORIGIN",
    "R2_S3_ACCESS_KEY_ID",
    "R2_S3_SECRET_ACCESS_KEY",
    "R2_S3_SESSION_TOKEN",
  ]) {
    assert.doesNotMatch(config, new RegExp(secret, "u"));
  }
});
