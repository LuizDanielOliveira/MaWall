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
  assert.equal(readWatchdogConfig(valid).enabled, true);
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

test("wrangler has only cron/KV/R2 placeholders and no secret values (site origin included)", async () => {
  const config = await readFile(
    new URL("../wrangler.jsonc", import.meta.url),
    "utf8",
  );
  assert.match(config, /"crons"\s*:\s*\["\*\/5 \* \* \* \*"\]/u);
  assert.match(config, /"binding"\s*:\s*"WATCHDOG_STATE"/u);
  assert.match(config, /"binding"\s*:\s*"BACKUPS"/u);
  for (const secret of [
    "WATCHDOG_ACTIVATION",
    "WATCHDOG_INGEST_TOKEN",
    "API_OBSERVABILITY_TOKEN",
    "MENU_STATUS_URL",
    "DISCORD_WEBHOOK_URL",
    "TELEGRAM_BOT_TOKEN",
    "SITE_BASE_URL",
    "SITE_ORIGIN",
  ]) {
    assert.doesNotMatch(config, new RegExp(secret, "u"));
  }
});
