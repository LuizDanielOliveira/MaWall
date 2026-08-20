import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { deliverAlert, sanitizeDetail, sendToChannel } from "../src/alerts.mjs";
import { runScheduled } from "../src/index.mjs";
import {
  NOW,
  enabledEnvironment,
  healthyFetcher,
  readTestWatchdogConfig,
  seedBackup,
  withTestBackups,
} from "./helpers.mjs";

const SOURCE_DIRECTORY = join(import.meta.dirname, "..", "src");

const ALERT = Object.freeze({
  severity: "SEV1",
  environment: "production",
  check: "api-ready",
  observedAt: NOW.toISOString(),
  releaseSha: null,
  code: "HTTP_UNAVAILABLE",
  firstFailureAt: NOW.toISOString(),
  consecutiveFailures: 2,
  runbook: "observability-watchdog",
});

function configFor(environment) {
  return readTestWatchdogConfig(environment);
}

test("nenhuma requisicao usa um modo de redirect que o runtime de Workers recusa", async () => {
  // O workerd rejeita `redirect: "error"` com TypeError ANTES de abrir conexao.
  // Como todo fetch do Worker usava esse modo, nenhuma sonda e nenhum alerta
  // saiu da maquina: as sondas mentiam "servico fora" e o Discord do dono ficou
  // mudo desde a ativacao. Em Node a opcao e valida, entao a suite ficava verde
  // enquanto a producao estava cega — por isso a guarda mora aqui.
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const calls = [];
  const fetcher = healthyFetcher({
    calls,
    override: async (url) =>
      url.endsWith("/health/ready")
        ? new Response(null, { status: 503 })
        : undefined,
  });

  await runScheduled(
    environment,
    withTestBackups(environment, { now: NOW, fetcher, force: true }),
  );
  await runScheduled(
    environment,
    withTestBackups(environment, {
      now: new Date(NOW.getTime() + 5 * 60 * 1_000),
      fetcher,
      force: true,
    }),
  );

  assert.ok(calls.length >= 10);
  assert.ok(calls.some(({ url }) => url.includes("discord.com")));
  assert.deepEqual(
    [...new Set(calls.map(({ init }) => init.redirect))],
    ["manual"],
  );
});

test("nenhum arquivo do Worker reintroduz o modo de redirect proibido", () => {
  for (const file of readdirSync(SOURCE_DIRECTORY)) {
    if (!file.endsWith(".mjs")) continue;
    // Os comentarios CITAM o modo proibido de proposito, para explicar o
    // defeito; a guarda vale para codigo executavel.
    const code = readFileSync(join(SOURCE_DIRECTORY, file), "utf8")
      .split("\n")
      .filter((line) => !/^\s*(?:\/\/|\/?\*)/u.test(line))
      .join("\n");
    assert.doesNotMatch(
      code,
      /redirect:\s*["']error["']/u,
      `${file} usa o modo de redirect que o runtime de Workers recusa`,
    );
  }
});

test("o runtime recusando a requisicao nao se disfarca de erro de rede", async () => {
  const environment = enabledEnvironment();
  const config = configFor(environment);
  const outcome = await sendToChannel(config.alertChannel, "texto", {
    fetcher: async () => {
      throw new TypeError('Invalid redirect value, must be one of "follow"');
    },
  });
  assert.equal(outcome.delivered, false);
  assert.equal(outcome.code, "RECEIVER_REQUEST_REJECTED");
  assert.equal(outcome.detail, "name=TypeError");
  assert.match(outcome.reason, /Invalid redirect value/u);
});

test("a entrega distingue tempo esgotado, redirecionamento e recusa do receiver", async () => {
  const environment = enabledEnvironment();
  const config = configFor(environment);

  const timedOut = await sendToChannel(config.alertChannel, "texto", {
    fetcher: async () => {
      const error = new Error("The operation was aborted due to timeout");
      error.name = "TimeoutError";
      throw error;
    },
  });
  assert.equal(timedOut.code, "RECEIVER_TIMEOUT");

  const redirected = await sendToChannel(config.alertChannel, "texto", {
    fetcher: async () => new Response(null, { status: 301 }),
  });
  assert.equal(redirected.code, "RECEIVER_REDIRECTED");
  assert.equal(redirected.detail, "status=301");

  const refused = await sendToChannel(config.alertChannel, "texto", {
    fetcher: async () => new Response(null, { status: 400 }),
  });
  assert.equal(refused.code, "RECEIVER_HTTP_ERROR");
  assert.equal(refused.detail, "status=400");

  const delivered = await sendToChannel(config.alertChannel, "texto", {
    fetcher: async () => new Response(null, { status: 204 }),
  });
  assert.deepEqual(delivered, {
    delivered: true,
    channel: "discord",
    code: "DELIVERED",
    detail: null,
    reason: null,
  });
});

test("o veredito de entrega gravado em KV nunca carrega a URL do webhook", async () => {
  const environment = enabledEnvironment();
  const config = configFor(environment);
  await assert.rejects(
    deliverAlert(config, ALERT, {
      fetcher: async () => {
        throw new TypeError(
          `fetch failed for ${environment.DISCORD_WEBHOOK_URL}`,
        );
      },
    }),
    /RECEIVER_DELIVERY_FAILED/u,
  );
  const persisted = environment.WATCHDOG_STATE.values.get(
    "delivery:production:latest",
  );
  assert.match(persisted, /"code":"RECEIVER_REQUEST_REJECTED"/u);
  assert.doesNotMatch(persisted, /discord\.com|receiver-token-value|https?:/iu);
});

test("o texto do erro e limpo antes de virar log", () => {
  assert.equal(
    sanitizeDetail(
      "fetch to https://discord.com/api/webhooks/1/token-secreto failed",
    ),
    "fetch to [url] failed",
  );
  assert.equal(
    sanitizeDetail("token ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 recusado"),
    "token [redigido] recusado",
  );
  assert.equal(sanitizeDetail(undefined), "sem detalhe");
  assert.ok(sanitizeDetail("x".repeat(500)).length <= 200);
});

test("o canal do Telegram entrega o mesmo texto humano", async () => {
  const environment = enabledEnvironment({
    DISCORD_WEBHOOK_URL: undefined,
    TELEGRAM_BOT_TOKEN: `123456:${"a".repeat(40)}`,
    TELEGRAM_CHAT_ID: "-1001234567890",
  });
  const config = configFor(environment);
  const bodies = [];
  await deliverAlert(config, ALERT, {
    fetcher: async (url, init) => {
      bodies.push({ url, body: JSON.parse(init.body) });
      return new Response(null, { status: 200 });
    },
  });
  assert.equal(bodies.length, 1);
  assert.match(bodies[0].url, /api\.telegram\.org/u);
  assert.match(bodies[0].body.text, /URGENTE/u);
  assert.match(bodies[0].body.text, /O que fazer: /u);
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get("delivery:production:latest"),
    ).channel,
    "telegram",
  );
});
