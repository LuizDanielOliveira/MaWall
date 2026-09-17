import assert from "node:assert/strict";
import test from "node:test";

import worker, { runScheduledSafely } from "../src/index.mjs";
import {
  MemoryKv,
  NOW,
  enabledEnvironment,
  healthyFetcher,
  seedBackup,
  withTestBackups,
} from "./helpers.mjs";

const HOUR = 60 * 60 * 1_000;

function brokenEnvironment(overrides = {}) {
  // Uma URL de vitrine fora do contrato: `readWatchdogConfig` LANCA na primeira
  // linha de `runScheduled`, que e exatamente o caminho que matava o cron.
  return enabledEnvironment({
    MENU_STATUS_URL: "https://api.example.invalid/errado/v1/status",
    ...overrides,
  });
}

function collector(deliveries) {
  return async (url, init) => {
    deliveries.push({ url, body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
}

test("erro de configuracao no cron vira estado, log e alerta — nunca silencio", async () => {
  const environment = brokenEnvironment();
  const deliveries = [];

  const result = await runScheduledSafely(environment, {
    now: NOW,
    fetcher: collector(deliveries),
  });

  assert.deepEqual(result, {
    status: "failed",
    code: "MENU_STATUS_URL_INVALID",
    checks: [],
    notified: true,
  });
  const stored = JSON.parse(
    environment.WATCHDOG_STATE.values.get("cron:production:last-error"),
  );
  assert.equal(stored.code, "MENU_STATUS_URL_INVALID");
  assert.equal(stored.observedAt, NOW.toISOString());
  assert.equal(stored.notifiedAt, NOW.toISOString());
  assert.equal(stored.detail, "name=WatchdogConfigError");

  assert.equal(deliveries.length, 1);
  const message = deliveries[0].body.content;
  assert.match(message, /vigia do sistema parou de rodar/u);
  assert.match(message, /NENHUM aviso automático chega aqui/u);
  assert.match(message, /erro=MENU_STATUS_URL_INVALID/u);
  assert.doesNotMatch(message, /https?:|sandbox|slug/iu);
});

test("uma quebra que NAO e configuracao chega sem culpar a configuracao", async () => {
  /*
   * 17/09/2026: o dono recebeu "nao conseguiu nem comecar, por causa de uma
   * configuracao errada" carregando `erro=WATCHDOG_SCHEDULED_FAILED` — o codigo
   * que significa exatamente que NENHUMA configuracao foi reprovada. Nada no
   * repositorio tinha mudado; o suporte foi mandado procurar no unico lugar
   * onde o problema nao estava, e a linha de log do Worker (a unica copia da
   * causa) nao era sequer mencionada.
   *
   * Aqui a configuracao esta INTEIRA e correta: quem quebra e o KV, na primeira
   * leitura do dead-man, depois de `readWatchdogConfig` ter aprovado tudo. E a
   * forma generica de falha, a mesma que produziu o alerta real.
   */
  const state = new MemoryKv();
  const leituras = [];
  state.get = async (key) => {
    leituras.push(key);
    throw new Error("namespace de estado indisponível");
  };
  const environment = enabledEnvironment({ WATCHDOG_STATE: state });
  const deliveries = [];

  const result = await runScheduledSafely(environment, {
    now: NOW,
    fetcher: collector(deliveries),
  });

  assert.equal(result.status, "failed");
  assert.equal(result.code, "WATCHDOG_SCHEDULED_FAILED");
  assert.ok(leituras.length > 0, "a quebra tem de ser DEPOIS da configuracao");
  assert.equal(
    JSON.parse(state.values.get("cron:production:last-error")).detail,
    "name=Error",
  );

  assert.equal(deliveries.length, 1);
  const message = deliveries[0].body.content;
  assert.match(message, /vigia do sistema parou de rodar/u);
  assert.doesNotMatch(
    message,
    /configuração errada/u,
    "sem variavel reprovada o vigia nao pode afirmar que foi configuracao",
  );
  assert.match(message, /registro do próprio vigia/u);
  assert.match(message, /causa=só no registro do Worker/u);
  // A mensagem aponta para o log sem carregar o texto cru do erro, que pode
  // trazer segredo: a regra de sanitizacao continua valendo.
  assert.doesNotMatch(message, /indisponível|namespace/u);
});

test("o mesmo erro de configuracao nao vira 288 mensagens por dia", async () => {
  const environment = brokenEnvironment();
  const deliveries = [];
  const fetcher = collector(deliveries);

  await runScheduledSafely(environment, { now: NOW, fetcher });
  assert.equal(deliveries.length, 1);

  // Cinco minutos depois, o mesmo erro: o dono ja sabe.
  await runScheduledSafely(environment, {
    now: new Date(NOW.getTime() + 5 * 60 * 1_000),
    fetcher,
  });
  assert.equal(deliveries.length, 1);

  // Passada uma hora ele repete, porque continuar quebrado tambem e noticia.
  const later = new Date(NOW.getTime() + HOUR + 60_000);
  const repeated = await runScheduledSafely(environment, {
    now: later,
    fetcher,
  });
  assert.equal(deliveries.length, 2);
  assert.equal(repeated.notified, true);
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get("cron:production:last-error"),
    ).notifiedAt,
    later.toISOString(),
  );
});

test("um erro de configuracao DIFERENTE avisa na hora, sem esperar a janela", async () => {
  const environment = brokenEnvironment();
  const deliveries = [];
  const fetcher = collector(deliveries);
  await runScheduledSafely(environment, { now: NOW, fetcher });
  assert.equal(deliveries.length, 1);

  const other = enabledEnvironment({
    WATCHDOG_STATE: environment.WATCHDOG_STATE,
    BACKUP_PREFIX: "mawall-staging/daily/",
  });
  const result = await runScheduledSafely(other, {
    now: new Date(NOW.getTime() + 60_000),
    fetcher,
  });
  assert.equal(result.code, "BACKUP_PREFIX_INVALID");
  assert.equal(deliveries.length, 2);
  assert.match(deliveries[1].body.content, /erro=BACKUP_PREFIX_INVALID/u);
});

test("canal quebrado nao derruba o registro do erro de configuracao", async () => {
  // Sem canal declarado nao ha para onde gritar — resta o log e o KV, que a
  // sonda externa le. O cron ainda assim nao pode explodir.
  const environment = brokenEnvironment({ DISCORD_WEBHOOK_URL: undefined });
  const result = await runScheduledSafely(environment, {
    now: NOW,
    fetcher: async () => {
      throw new Error("o canal nao deveria ser usado");
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.notified, false);
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get("cron:production:last-error"),
    ).notifiedAt,
    null,
  );
});

test("receiver fora do ar nao apaga o registro nem trava o cron", async () => {
  const environment = brokenEnvironment();
  const result = await runScheduledSafely(environment, {
    now: NOW,
    fetcher: async () => new Response(null, { status: 503 }),
  });
  assert.equal(result.notified, false);
  const stored = JSON.parse(
    environment.WATCHDOG_STATE.values.get("cron:production:last-error"),
  );
  assert.equal(stored.code, "MENU_STATUS_URL_INVALID");
  // Sem entrega confirmada o relogio de reenvio nao anda: a proxima execucao
  // tenta avisar de novo em vez de achar que ja avisou.
  assert.equal(stored.notifiedAt, null);
});

test("KV indisponivel nao impede o alerta de configuracao", async () => {
  // So o KV quebrado: sem onde guardar o "ja avisei", o alerta sai assim mesmo.
  const environment = enabledEnvironment({ WATCHDOG_STATE: {} });
  const deliveries = [];
  const result = await runScheduledSafely(environment, {
    now: NOW,
    fetcher: collector(deliveries),
  });
  assert.equal(result.code, "WATCHDOG_STATE_BINDING_REQUIRED");
  assert.equal(deliveries.length, 1);
});

test("o handler de Cron do Worker nunca deixa a excecao morrer no waitUntil", async () => {
  const environment = brokenEnvironment();
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  };
  const pending = [];
  try {
    worker.scheduled({}, environment, {
      waitUntil: (promise) => pending.push(promise),
    });
    assert.equal(pending.length, 1);
    // Antes, isto rejeitava dentro do waitUntil e sumia sem log nem estado.
    await assert.doesNotReject(pending[0]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.ok(
    environment.WATCHDOG_STATE.values.get("cron:production:last-error"),
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /discord\.com/u);
});

test("um Worker recem-criado, ainda inerte, nao alerta nada", async () => {
  const environment = enabledEnvironment({ WATCHDOG_ACTIVATION: undefined });
  const deliveries = [];
  const result = await runScheduledSafely(environment, {
    now: NOW,
    fetcher: collector(deliveries),
  });
  assert.deepEqual(result, { status: "disabled", checks: [] });
  assert.equal(deliveries.length, 0);
  assert.equal(environment.WATCHDOG_STATE.values.size, 0);
});

test("com a configuracao correta o cron segue completando normalmente", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const result = await runScheduledSafely(
    environment,
    withTestBackups(environment, {
      now: NOW,
      force: true,
      fetcher: healthyFetcher(),
    }),
  );
  assert.equal(result.status, "completed");
  assert.equal(result.checks.length, 11);
  assert.equal(
    environment.WATCHDOG_STATE.values.has("cron:production:last-error"),
    false,
  );
});
