// OPS-ALERT-001 — corrente de alerta humano, ponta externa (perfil EXTERNAL_ADAPTER).
//
// O adapter sob prova e `alerts.mjs`: ele recebe uma observacao de check, decide
// se vira alerta (dedupe por `check:<ambiente>:<check>` em KV), renderiza o texto
// humano (`message.mjs`) e entrega no sink externo (webhook do Discord) por um
// `fetcher` injetado. Cada `it` carrega o tipo de prova no nome:
//   CONTRACT           — forma de entrada/saida, erros tipados, nenhum segredo vaza.
//   FAKE_ADAPTER       — o sink fake registra cada chamada; nada escapa ao fetch global.
//   FAULT_INJECTION    — 429/5xx/timeout/rede/resposta malformada/KV fora.
//   REPLAY_IDEMPOTENCY — N observacoes iguais = 1 envio; re-tick identico nao regrava.
//   CONCURRENCY        — duas requisicoes simultaneas na MESMA chave de dedupe.
//   NEGATIVE_AUTH      — a boca HTTP que escreve nesta corrente recusa quem nao tem o token.
//
// A corrente tem DUAS bocas de escrita, e a segunda e HTTP: `POST /alerts` e
// `POST /heartbeat` chamam `recordObservation` de dentro de handlers de
// requisicao (`ingest.mjs`), nao so o cron. Por isso as provas de CONCURRENCY e
// de NEGATIVE_AUTH entram pela rota real (`routeRequest`), nao pelo adapter.
//
// Sem acento de proposito (catraca i18n): o texto humano com acento mora em
// `message.mjs` e e coberto por `message.test.mjs`.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  buildAlert,
  deliverAlert,
  readState,
  recordObservation,
  sendToChannel,
  stateKey,
} from "../src/alerts.mjs";
import { routeRequest, runScheduledSafely } from "../src/index.mjs";
import { runDueProbes } from "../src/probes.mjs";
import {
  MemoryKv,
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  post,
  readTestWatchdogConfig,
  seedBackup,
  withTestBackups,
} from "./helpers.mjs";

/*
 * FAKE_ADAPTER, no arquivo inteiro: NENHUM it pode falar com o fetch global.
 * A corrente so atravessa portas injetadas, e um refactor que esquecesse de
 * repassar o `fetcher` sairia batendo em discord.com de verdade — verde nos
 * its que nao armam a propria armadilha e com um POST real para fora.
 */
const REAL_FETCH = globalThis.fetch;
before(() => {
  globalThis.fetch = async (input) => {
    throw new Error(`fetch global proibido nesta suite: ${String(input)}`);
  };
});
after(() => {
  globalThis.fetch = REAL_FETCH;
});

const MINUTE = 60 * 1_000;
const CHECK = "api-ready";
const CHECK_KEY = stateKey("production", CHECK);
const DELIVERY_KEY = "delivery:production:latest";
// Placeholder MAIUSCULO, nunca um token real: o que importa e que ESTA string
// nunca apareca em texto, estado ou log.
const WEBHOOK_TOKEN = "DISCORD_WEBHOOK_TOKEN_PLACEHOLDER_0000000000";
const WEBHOOK_URL = `https://discord.com/api/webhooks/123456789/${WEBHOOK_TOKEN}`;

/**
 * FAKE_ADAPTER: sink do Discord em memoria. Registra TODA chamada (url, metodo,
 * cabecalhos, corpo decodificado, modo de redirect, sinal de timeout) e responde
 * pelo roteiro enfileirado — sem roteiro, responde 204 como o Discord real
 * responde a um webhook aceito.
 */
class FakeDiscordSink {
  calls = [];
  #script = [];
  #gate = null;

  enqueue(...steps) {
    this.#script.push(...steps);
    return this;
  }

  /**
   * CONCURRENCY: segura TODA entrega ate quem chamou soltar. E a barreira que
   * mantem a primeira requisicao parada no meio do ler-decidir-gravar enquanto
   * a segunda tenta passar por cima.
   */
  hold() {
    let release;
    this.#gate = new Promise((resolve) => {
      release = resolve;
    });
    return () => {
      this.#gate = null;
      release();
    };
  }

  fetcher = async (input, init = {}) => {
    let body = init.body;
    try {
      body = JSON.parse(init.body);
    } catch {
      // Corpo que nao e JSON fica cru para o teste acusar.
    }
    this.calls.push({
      url: String(input),
      method: init.method,
      headers: init.headers,
      redirect: init.redirect,
      signal: init.signal,
      // O CONJUNTO de opcoes, nao so as que o teste conhece: o incidente de
      // 16/08 foi uma opcao que o Node aceita e o workerd recusa.
      initKeys: Object.keys(init).sort(),
      body,
    });
    if (this.#gate) await this.#gate;
    const step = this.#script.length > 0 ? this.#script.shift() : http(204);
    return step();
  };
}

/** Deixa o event loop girar de verdade (microtarefas + timers). */
async function drainEventLoop(turns = 5) {
  for (let turn = 0; turn < turns; turn += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/** Espera uma condicao acontecer sem prender o teste para sempre. */
async function until(condition, label) {
  for (let turn = 0; turn < 500; turn += 1) {
    if (condition()) return;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  throw new Error(`condicao nunca aconteceu: ${label}`);
}

/**
 * Envelope do Alertmanager como o receiver real manda. `status` "firing" vira
 * observacao imediata; "resolved" vira observacao saudavel.
 */
function alertmanagerEnvelope(status, overrides = {}) {
  return {
    version: "4",
    groupKey: "{}:{alertname=\"ApiReadyDown\"}",
    truncatedAlerts: 0,
    status,
    receiver: "mawall-watchdog",
    groupLabels: {},
    commonLabels: {},
    commonAnnotations: {},
    externalURL: "https://alertmanager.example.invalid",
    alerts: [
      {
        status,
        labels: {
          alertname: "ApiReadyDown",
          environment: "production",
          check: CHECK,
          code: "READY_DATABASE_DOWN",
          severity: "critical",
        },
        annotations: { summary: "banco fora" },
        startsAt: NOW.toISOString(),
        endsAt: minutesAfter(60).toISOString(),
        generatorURL: "https://prometheus.example.invalid/graph",
        fingerprint: "abc123",
      },
    ],
    ...overrides,
  };
}

function http(status) {
  return () => new Response(null, { status });
}

function throws(name, message) {
  return () => {
    const error = new Error(message);
    error.name = name;
    throw error;
  };
}

function resolves(value) {
  return () => value;
}

/**
 * KV em memoria que conta escritas por chave e pode ser derrubado por operacao
 * (`failOn.get` / `failOn.put`) ou so para um prefixo de chave.
 */
class CountingKv extends MemoryKv {
  puts = new Map();
  failOn = { get: null, put: null };

  async get(key, type) {
    if (this.failOn.get !== null && key.startsWith(this.failOn.get)) {
      throw new Error("KV GET failed: 500 internal error");
    }
    return super.get(key, type);
  }

  async put(key, value) {
    if (this.failOn.put !== null && key.startsWith(this.failOn.put)) {
      throw new Error("KV PUT failed: 429 rate limited (10048)");
    }
    this.puts.set(key, (this.puts.get(key) ?? 0) + 1);
    return super.put(key, value);
  }
}

function scenario(overrides = {}) {
  const kv = new CountingKv();
  const sink = new FakeDiscordSink();
  const environment = enabledEnvironment({
    WATCHDOG_STATE: kv,
    DISCORD_WEBHOOK_URL: WEBHOOK_URL,
    ...overrides,
  });
  const config = readTestWatchdogConfig(environment);
  return { kv, sink, environment, config };
}

function failing(at, overrides = {}) {
  return {
    check: CHECK,
    ok: false,
    observedAt: at.toISOString(),
    code: "READY_DATABASE_DOWN",
    definition: "0badc0de",
    releaseSha: SHA,
    ...overrides,
  };
}

function healthy(at, overrides = {}) {
  return {
    check: CHECK,
    ok: true,
    observedAt: at.toISOString(),
    definition: "0badc0de",
    releaseSha: SHA,
    ...overrides,
  };
}

function minutesAfter(minutes) {
  return new Date(NOW.getTime() + minutes * MINUTE);
}

async function captureConsoleError(run) {
  const lines = [];
  const original = console.error;
  console.error = (...parts) => {
    lines.push(parts.map(String).join(" "));
  };
  try {
    return { result: await run(), lines };
  } finally {
    console.error = original;
  }
}

const ALERT = Object.freeze({
  severity: "SEV1",
  environment: "production",
  check: CHECK,
  observedAt: NOW.toISOString(),
  releaseSha: SHA.slice(0, 12),
  code: "READY_DATABASE_DOWN",
  firstFailureAt: minutesAfter(-5).toISOString(),
  consecutiveFailures: 2,
  runbook: "observability-watchdog",
});

describe("OPS-ALERT-001 corrente de alerta humano: sink externo (Discord)", () => {
  it("CONTRACT: buildAlert fecha o envelope do alerta (severidade, codigo, check, ambiente, sha curto, runbook) e o congela", () => {
    const { config } = scenario();
    const alert = buildAlert(config, {
      severity: "SEV2",
      check: "api-fleet",
      observedAt: NOW.toISOString(),
      releaseSha: SHA,
      code: "FLEET_JOBS_DOWN",
      firstFailureAt: minutesAfter(-10).toISOString(),
      consecutiveFailures: 3,
    });
    assert.deepEqual(alert, {
      severity: "SEV2",
      environment: "production",
      check: "api-fleet",
      observedAt: NOW.toISOString(),
      releaseSha: SHA.slice(0, 12),
      // Quem nao e divergencia nao tem "esperado" nenhum a declarar. O campo
      // existe no envelope e sai `null`, e `technical()` so imprime o que
      // existe — e assim que este alerta continua com o texto que o dono ja
      // conhece.
      expectedReleaseSha: null,
      code: "FLEET_JOBS_DOWN",
      // Mesma regra do "esperado": o motivo existe no envelope e sai `null`
      // quando a rota que reprovou nao soube explicar. Um alerta sem motivo
      // continua com exatamente o texto que o dono ja aprendeu a ler.
      diagnostic: null,
      // Qual peca da frota caiu (tarefa 138). Mesma regra: existe no envelope
      // e sai `null` quando a rota nao trouxe lista reconhecivel.
      fleetProblems: null,
      firstFailureAt: minutesAfter(-10).toISOString(),
      consecutiveFailures: 3,
      runbook: "observability-watchdog",
    });
    assert.ok(Object.isFrozen(alert));
    // A LISTA DE PECAS ATRAVESSA A MESMA PENEIRA: so token
    // `componente:estado` de lista fechada. Nome remoto cru, frase, URL ou
    // objeto nao chegam ao canal do dono.
    assert.deepEqual(
      buildAlert(config, {
        ...alert,
        fleetProblems: ["worker-critical:missing", "unknown:unexpected"],
      }).fleetProblems,
      ["worker-critical:missing", "unknown:unexpected"],
    );
    for (const hostil of [
      ["worker-ghost:missing"],
      ["worker-critical:morreu"],
      ["worker-critical:missing:extra"],
      ["https://exemplo/segredo"],
      [{ component: "worker-critical", kind: "missing" }],
      "worker-critical:missing",
      [],
    ]) {
      assert.equal(
        buildAlert(config, { ...alert, fleetProblems: hostil }).fleetProblems,
        null,
        `lista hostil tem de virar null: ${JSON.stringify(hostil)}`,
      );
    }
    // O MOTIVO ATRAVESSA UMA PENEIRA. So `chave=valor` em minusculas passa;
    // texto remoto com espaco, dois-pontos ou barra vira `null` antes de
    // chegar ao canal do dono.
    assert.equal(
      buildAlert(config, { ...alert, diagnostic: "causa=producer-down" })
        .diagnostic,
      "causa=producer-down",
    );
    for (const hostil of [
      "causa=producer down",
      "https://exemplo/segredo",
      "senha=AbC123",
      "causa=" + "a".repeat(33),
      { causa: "producer-down" },
    ]) {
      assert.equal(
        buildAlert(config, { ...alert, diagnostic: hostil }).diagnostic,
        null,
        `diagnostico hostil tem de virar null: ${String(hostil)}`,
      );
    }
    assert.equal(
      buildAlert(config, { ...alert, releaseSha: undefined }).releaseSha,
      null,
    );
    // Encontrado e esperado atravessam o MESMO corte. Se um deles ganhar regra
    // propria, a mensagem passa a pedir que o dono compare 12 caracteres com
    // 40 — e a comparacao que o campo existe para permitir deixa de ser
    // possivel de bater o olho.
    const diverged = buildAlert(config, {
      severity: "SEV2",
      check: "api-version",
      observedAt: NOW.toISOString(),
      releaseSha: SHA,
      expectedReleaseSha: "b".repeat(40),
      code: "RELEASE_IDENTITY_DIVERGED",
      firstFailureAt: NOW.toISOString(),
      consecutiveFailures: 1,
    });
    assert.equal(diverged.releaseSha, SHA.slice(0, 12));
    assert.equal(diverged.expectedReleaseSha, "b".repeat(12));
    assert.equal(
      diverged.releaseSha.length,
      diverged.expectedReleaseSha.length,
    );
  });

  it("CONTRACT: um 'esperado' fora do formato e descartado, nunca impresso cru para o dono", async () => {
    // O campo existe para SER COMPARADO com o encontrado. Um valor que nao e um
    // SHA nao se compara com nada: publicar `versao esperada=null` ou
    // `versao esperada=undefined` no celular do dono seria pior que a linha de
    // antes, que ao menos nao prometia comparacao nenhuma. A regua e a mesma do
    // encontrado, em `normalizeObservation`.
    const { sink, config } = scenario();
    const lixos = ["nao-e-um-sha", "ABC", SHA.slice(0, 39), 42, null, undefined];
    for (const [index, lixo] of lixos.entries()) {
      // Uma chave de dedupe por caso: no mesmo check o segundo alerta em diante
      // seria engolido pelo "ja avisei" e a prova valeria por um valor so.
      await recordObservation(
        config,
        failing(NOW, {
          check: `api-version-${index}`,
          code: "RELEASE_IDENTITY_DIVERGED",
          immediate: true,
          severity: "SEV2",
          expectedReleaseSha: lixo,
        }),
        { fetcher: sink.fetcher },
      );
    }
    assert.equal(sink.calls.length, lixos.length);
    for (const call of sink.calls) {
      // A ultima linha e o detalhe tecnico; o conselho acima dela cita a
      // comparacao em prosa e continua igual, com campo ou sem campo.
      const tecnico = call.body.content.split("\n").at(-1);
      assert.ok(tecnico.includes(SHA.slice(0, 12)));
      assert.equal(tecnico.includes("esperada="), false);
    }
    // A chave de deduplicacao e derivada so de ambiente + check, nunca do
    // texto, da hora ou do codigo: e ela que segura o "ja avisei".
    assert.equal(CHECK_KEY, "check:production:api-ready");
  });

  it("CONTRACT: observacao fora do contrato e recusada com erro tipado antes de tocar KV ou o canal", async () => {
    const { kv, sink, config } = scenario();
    const cases = [
      [failing(NOW, { check: "API READY" }), /OBSERVATION_CHECK_INVALID/u],
      [failing(NOW, { observedAt: "ontem" }), /OBSERVATION_TIME_INVALID/u],
      [failing(NOW, { code: "nao-e-codigo" }), /OBSERVATION_CODE_INVALID/u],
      [failing(NOW, { severity: "SEV9" }), /OBSERVATION_SEVERITY_INVALID/u],
    ];
    for (const [observation, expected] of cases) {
      await assert.rejects(
        recordObservation(config, observation, { fetcher: sink.fetcher }),
        expected,
      );
    }
    assert.equal(sink.calls.length, 0);
    assert.equal(kv.values.size, 0);
  });

  it("CONTRACT: o sink recebe POST JSON {content} com redirect manual e timeout, e devolve o veredito tipado", async () => {
    const { kv, sink, config } = scenario();

    await deliverAlert(config, ALERT, { fetcher: sink.fetcher });

    assert.equal(sink.calls.length, 1);
    const [call] = sink.calls;
    assert.equal(call.url, WEBHOOK_URL);
    assert.equal(call.method, "POST");
    assert.equal(call.headers["Content-Type"], "application/json");
    assert.equal(call.redirect, "manual");
    // TRAVA DE OPCOES DE FETCH: o canal do dono ficou mudo por uma opcao que o
    // Node ACEITA e o workerd RECUSA (`redirect: "error"`), com a suite verde
    // em cima. Fixar o conjunto inteiro faz qualquer opcao nova parar aqui —
    // inclusive uma que este runtime aceitaria em silencio.
    assert.deepEqual(call.initKeys, [
      "body",
      "headers",
      "method",
      "redirect",
      "signal",
    ]);
    assert.deepEqual(Object.keys(call.body), ["content"]);
    assert.equal(typeof call.body.content, "string");
    assert.ok(call.body.content.length <= 2_000);
    // Texto humano: gravidade, consequencia, o que fazer e o detalhe por ultimo.
    const lines = call.body.content.split("\n");
    assert.match(lines[0], /URGENTE/u);
    assert.match(lines[3], /^O que fazer: /u);
    assert.match(lines[4], /^Detalhe t.cnico: /u);
    assert.match(lines[4], /erro=READY_DATABASE_DOWN/u);
    assert.match(lines[4], /gravidade=SEV1/u);
    assert.match(lines[4], /falhas seguidas=2/u);
    assert.match(lines[4], new RegExp(`vers.o=${SHA.slice(0, 12)}`, "u"));

    const outcome = await sendToChannel(config.alertChannel, "texto", {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(outcome, {
      delivered: true,
      channel: "discord",
      code: "DELIVERED",
      detail: null,
      reason: null,
    });
    assert.deepEqual(JSON.parse(kv.values.get(DELIVERY_KEY)), {
      version: 1,
      observedAt: ALERT.observedAt,
      status: "delivered",
      channel: "discord",
      code: "DELIVERED",
      detail: null,
    });
  });

  it("CONTRACT: nem o texto do alerta, nem o estado em KV, nem o erro, nem o log carregam a URL do webhook ou o token", async () => {
    const { kv, sink, config } = scenario();
    // O erro de rede do runtime costuma citar a URL inteira — com o token.
    sink.enqueue(throws("TypeError", `fetch failed: ${WEBHOOK_URL}`));

    const { lines } = await captureConsoleError(async () => {
      await assert.rejects(
        deliverAlert(config, ALERT, { fetcher: sink.fetcher }),
        (error) => {
          assert.equal(error.message, "RECEIVER_DELIVERY_FAILED");
          return true;
        },
      );
      await deliverAlert(config, ALERT, { fetcher: sink.fetcher });
    });

    const leak = /discord\.com|WEBHOOK_TOKEN_PLACEHOLDER|https?:/iu;
    assert.equal(sink.calls.length, 2);
    assert.doesNotMatch(sink.calls[1].body.content, leak);
    for (const [key, value] of kv.values) {
      assert.doesNotMatch(value, leak, `estado ${key} vazou segredo`);
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^WATCHDOG_DELIVERY_FAILED channel=discord code=RECEIVER_REQUEST_REJECTED name=TypeError/u);
    assert.doesNotMatch(lines[0], leak);
    assert.match(lines[0], /reason=fetch failed: \[url\]/u);
  });

  it("FAKE_ADAPTER: a corrente fala so com o fetcher injetado — o fake registra cada chamada e nada escapa para o fetch global", async () => {
    const { kv, sink, config } = scenario();
    const globalCalls = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      globalCalls.push(String(input));
      throw new Error("fetch global nao deveria ser usado");
    };
    try {
      await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
      const second = await recordObservation(config, failing(minutesAfter(5)), {
        fetcher: sink.fetcher,
      });
      assert.deepEqual(second, { alerted: true, recovered: false });
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(globalCalls.length, 0);
    assert.equal(sink.calls.length, 1);
    assert.equal(sink.calls[0].url, WEBHOOK_URL);
    assert.match(sink.calls[0].body.content, /erro=READY_DATABASE_DOWN/u);
    // E o estado passou pelo KV fake, nao por nenhum binding real.
    assert.equal(kv.puts.get(CHECK_KEY), 2);
    assert.equal(kv.puts.get(DELIVERY_KEY), 1);
  });

  it("FAULT_INJECTION: Discord 429 nao queima a deduplicacao — o estado fica em 'failing', a falha e registrada e o proximo tick reenvia", async () => {
    const { kv, sink, config } = scenario();
    await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
    const before = await readState(kv, CHECK_KEY);

    sink.enqueue(http(429));
    const { result: settled, lines } = await captureConsoleError(() =>
      recordObservation(config, failing(minutesAfter(5)), {
        fetcher: sink.fetcher,
      }).then(
        (value) => ({ status: "resolved", value }),
        (error) => ({ status: "rejected", message: error.message }),
      ),
    );

    // 0) a invariante: sem entrega confirmada o estado NAO vira `alerting` —
    //    senao o proximo tick deduplica um alerta que o dono nunca recebeu.
    assert.equal((await readState(kv, CHECK_KEY)).phase, "failing");
    // 1) a tentativa existiu, ficou registrada (KV + log) e foi sinalizada a
    //    quem chamou — nunca engolida em silencio
    assert.deepEqual(settled, {
      status: "rejected",
      message: "RECEIVER_DELIVERY_FAILED",
    });
    assert.equal(sink.calls.length, 1);
    assert.deepEqual(JSON.parse(kv.values.get(DELIVERY_KEY)), {
      version: 1,
      observedAt: minutesAfter(5).toISOString(),
      status: "failed",
      channel: "discord",
      code: "RECEIVER_HTTP_ERROR",
      detail: "status=429",
    });
    assert.equal(lines.length, 1);
    assert.match(lines[0], /WATCHDOG_DELIVERY_FAILED .*code=RECEIVER_HTTP_ERROR status=429/u);
    // 2) o estado anterior foi preservado: nada de `alerting` sem entrega
    const after = await readState(kv, CHECK_KEY);
    assert.deepEqual(after, before);
    assert.equal(after.phase, "failing");
    assert.equal(after.lastAlertAt, null);

    // 3) o tick seguinte tenta de novo e desta vez o dono recebe
    const retried = await recordObservation(config, failing(minutesAfter(10)), {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(retried, { alerted: true, recovered: false });
    assert.equal(sink.calls.length, 2);
    const state = await readState(kv, CHECK_KEY);
    assert.equal(state.phase, "alerting");
    assert.equal(state.lastAlertAt, minutesAfter(10).toISOString());
    // O placar conta observacoes PERSISTIDAS: a do tick com 429 foi descartada
    // junto com a promocao (estado anterior intacto), entao o reenvio sai com
    // 2 falhas seguidas, nao 3 — e o "desde quando" continua sendo o primeiro.
    assert.equal(state.consecutiveFailures, 2);
    assert.equal(state.firstFailureAt, NOW.toISOString());
    assert.match(sink.calls[1].body.content, /falhas seguidas=2/u);
  });

  it("FAULT_INJECTION: 5xx, timeout, erro de rede e resposta malformada viram vereditos tipados distintos — e nenhum promove o estado", async () => {
    const faults = [
      [http(503), "RECEIVER_HTTP_ERROR", "status=503"],
      [http(500), "RECEIVER_HTTP_ERROR", "status=500"],
      [http(302), "RECEIVER_REDIRECTED", "status=302"],
      [throws("TimeoutError", "The operation was aborted due to timeout"), "RECEIVER_TIMEOUT", "name=TimeoutError"],
      [throws("AbortError", "aborted"), "RECEIVER_TIMEOUT", "name=AbortError"],
      [throws("Error", "ECONNRESET"), "RECEIVER_NETWORK_ERROR", "name=Error"],
      [throws("TypeError", "fetch failed"), "RECEIVER_REQUEST_REJECTED", "name=TypeError"],
      // Resposta que nao e uma Response: sem status inteiro e sem `ok`.
      [resolves({ status: "weird", body: "<html>" }), "RECEIVER_HTTP_ERROR", "status=0"],
      [resolves(null), "RECEIVER_HTTP_ERROR", "status=0"],
    ];
    for (const [fault, code, detail] of faults) {
      const { kv, sink, config } = scenario();
      await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
      const before = await readState(kv, CHECK_KEY);

      const outcome = await sendToChannel(config.alertChannel, "texto", {
        fetcher: sink.enqueue(fault).fetcher,
      });
      assert.equal(outcome.delivered, false, `${code} deveria falhar`);
      assert.equal(outcome.code, code);
      assert.equal(outcome.detail, detail);
      assert.equal(outcome.channel, "discord");

      sink.enqueue(fault);
      await captureConsoleError(() =>
        assert.rejects(
          recordObservation(config, failing(minutesAfter(5)), {
            fetcher: sink.fetcher,
          }),
          /RECEIVER_DELIVERY_FAILED/u,
        ),
      );
      assert.deepEqual(await readState(kv, CHECK_KEY), before, `${code} mudou o estado`);
      const delivery = JSON.parse(kv.values.get(DELIVERY_KEY));
      assert.equal(delivery.status, "failed");
      assert.equal(delivery.code, code);
      assert.equal(delivery.detail, detail);
      assert.equal(sink.calls.length, 2);
    }
  });

  it("FAULT_INJECTION: o prazo do config corta a entrega travada — o sinal aborta de verdade e o veredito sai RECEIVER_TIMEOUT", async () => {
    const { kv, config } = scenario();
    // O prazo real de producao. Encurtado abaixo so para caber num teste: o
    // que se prova e que a entrega LE este campo e que o sinal dispara.
    assert.equal(config.requestTimeoutMs, 4_000);
    const signals = [];
    const stalled = async (_input, init = {}) => {
      signals.push(init.signal);
      // Sink que nunca responde: quem corta a chamada e o AbortSignal montado
      // pela corrente, nao o teste.
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(init.signal.reason);
        });
      });
    };

    // O relogio de `AbortSignal.timeout` e um timer sem referencia: no Worker
    // ha uma requisicao viva segurando o laco, aqui nao ha nada — sem este
    // batimento o processo termina antes de o sinal disparar.
    const keepAlive = setInterval(() => {}, 5);
    const started = Date.now();
    try {
      await captureConsoleError(() =>
        assert.rejects(
          deliverAlert({ ...config, requestTimeoutMs: 20 }, ALERT, {
            fetcher: stalled,
          }),
          /RECEIVER_DELIVERY_FAILED/u,
        ),
      );
    } finally {
      clearInterval(keepAlive);
    }
    const elapsed = Date.now() - started;

    assert.equal(signals.length, 1);
    assert.ok(signals[0] instanceof AbortSignal);
    assert.equal(signals[0].aborted, true);
    assert.equal(signals[0].reason.name, "TimeoutError");
    // Prazo do config, nao o padrao interno de 4 s: com o padrao a chamada
    // teria ficado presa 4 segundos.
    assert.ok(elapsed < 1_000, `entrega travada por ${elapsed}ms`);
    assert.deepEqual(JSON.parse(kv.values.get(DELIVERY_KEY)), {
      version: 1,
      observedAt: ALERT.observedAt,
      status: "failed",
      channel: "discord",
      code: "RECEIVER_TIMEOUT",
      detail: "name=TimeoutError",
    });
  });

  it("FAULT_INJECTION: falha no meio da operacao (entregue, KV recusa gravar) nao perde o alerta — o estado anterior fica e o tick seguinte reenvia", async () => {
    const { kv, sink, config } = scenario();
    await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
    const before = await readState(kv, CHECK_KEY);

    // A entrega sai (204), mas a escrita que a seguiria falha.
    kv.failOn.put = "delivery:";
    await assert.rejects(
      recordObservation(config, failing(minutesAfter(5)), {
        fetcher: sink.fetcher,
      }),
      /KV PUT failed/u,
    );
    assert.equal(sink.calls.length, 1);
    assert.deepEqual(await readState(kv, CHECK_KEY), before);

    // Entrega-pelo-menos-uma-vez: KV de volta, o tick seguinte fecha o ciclo.
    kv.failOn.put = null;
    const retried = await recordObservation(config, failing(minutesAfter(10)), {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(retried, { alerted: true, recovered: false });
    assert.equal(sink.calls.length, 2);
    assert.equal((await readState(kv, CHECK_KEY)).phase, "alerting");
  });

  it("FAULT_INJECTION: KV indisponivel nao derruba o tick — as sondas seguem, cada resultado sai carimbado e o cron avisa em vez de morrer", async () => {
    // (a) KV fora so para o estado dos checks: o laco de sondas completa.
    const partial = scenario();
    seedBackup(partial.environment.BACKUPS);
    partial.kv.failOn.get = "check:";
    const results = await captureConsoleError(() =>
      runDueProbes(partial.config, {
        now: NOW,
        force: true,
        fetcher: healthyFetcher({
          override: async (url) =>
            url.endsWith("/health/ready")
              ? new Response(null, { status: 503 })
              : undefined,
        }),
      }),
    );
    assert.equal(results.result.length, 11);
    // O ROTULO APONTA PARA O LUGAR CERTO: aqui quem caiu foi o KV de estado, e
    // nao o receiver. `!== null` deixaria passar `undefined` e deixaria passar
    // "RECEIVER_DELIVERY_FAILED" — mandando quem le investigar o Discord por um
    // problema que nao e dele.
    assert.deepEqual(
      [
        ...new Set(
          results.result.map(({ notificationError }) => notificationError),
        ),
      ],
      ["OBSERVATION_NOT_RECORDED"],
    );
    assert.equal(results.result.find(({ check }) => check === CHECK).code, "HTTP_UNAVAILABLE");
    assert.equal(results.result.find(({ check }) => check === "api-live").ok, true);

    // (b) KV fora por inteiro: o cron nao morre calado — vira status "failed",
    // log e alerta humano de "vigia parou", pelo canal do dono. A corrente
    // inteira (cron -> deadman/sondas -> recordObservation -> sendToChannel)
    // roda com o fetch global armadilhado: nada pode escapar do fake.
    const total = scenario();
    seedBackup(total.environment.BACKUPS);
    total.kv.failOn.get = "";
    total.kv.failOn.put = "";
    const escaped = [];
    const originalGlobalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      escaped.push(String(input));
      throw new Error("fetch global nao deveria ser usado");
    };
    let scheduled;
    try {
      scheduled = await captureConsoleError(() =>
        runScheduledSafely(
          total.environment,
          withTestBackups(total.environment, {
            now: NOW,
            force: true,
            fetcher: healthyFetcher({
              override: async (url, init) =>
                url.includes("discord.com")
                  ? total.sink.fetcher(url, init)
                  : undefined,
            }),
          }),
        ),
      );
    } finally {
      globalThis.fetch = originalGlobalFetch;
    }
    const { result, lines } = scheduled;
    assert.deepEqual(escaped, []);
    assert.deepEqual(result, {
      status: "failed",
      code: "WATCHDOG_SCHEDULED_FAILED",
      checks: [],
      notified: true,
    });
    assert.equal(total.sink.calls.length, 1);
    assert.match(total.sink.calls[0].body.content, /vigia do sistema parou de rodar/u);
    assert.match(total.sink.calls[0].body.content, /erro=WATCHDOG_SCHEDULED_FAILED/u);
    assert.ok(lines.some((line) => line.startsWith("WATCHDOG_SCHEDULED_FAILED")));
  });

  it("REPLAY_IDEMPOTENCY: a mesma falha observada N vezes gera exatamente 1 envio, e o estado 'alerting' identico nao regrava KV", async () => {
    const { kv, sink, config } = scenario();
    await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
    const alerted = await recordObservation(config, failing(minutesAfter(5)), {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(alerted, { alerted: true, recovered: false });
    const putsAfterAlert = kv.puts.get(CHECK_KEY);
    const stateAfterAlert = kv.values.get(CHECK_KEY);

    // Dez ticks seguintes (5 em 5 min, dentro da hora): mesma falha, mesmo sha.
    for (let tick = 2; tick <= 11; tick += 1) {
      const replay = await recordObservation(
        config,
        failing(minutesAfter(5 * tick)),
        { fetcher: sink.fetcher },
      );
      assert.deepEqual(replay, {
        alerted: false,
        recovered: false,
        deduplicated: true,
      });
    }
    assert.equal(sink.calls.length, 1);
    assert.equal(kv.puts.get(CHECK_KEY), putsAfterAlert);
    assert.equal(kv.values.get(CHECK_KEY), stateAfterAlert);
    assert.equal(kv.puts.get(DELIVERY_KEY), 1);

    // Reexecutar EXATAMENTE a mesma observacao (mesmo observedAt) em estado
    // terminal e no-op: nenhum envio, nenhuma escrita.
    const same = await recordObservation(config, failing(minutesAfter(5)), {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(same, { alerted: false, recovered: false, deduplicated: true });
    assert.equal(sink.calls.length, 1);
    assert.equal(kv.puts.get(CHECK_KEY), putsAfterAlert);
  });

  it("REPLAY_IDEMPOTENCY: modo de falha que MELHORA dentro da hora regrava o estado sem reenviar — so a recuperacao abre um novo envio", async () => {
    const { kv, sink, config } = scenario();
    await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
    await recordObservation(config, failing(minutesAfter(5)), {
      fetcher: sink.fetcher,
    });
    const putsAfterAlert = kv.puts.get(CHECK_KEY);

    const changed = await recordObservation(
      config,
      failing(minutesAfter(10), { code: "READY_JOBS_DOWN" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(changed, { alerted: false, recovered: false, deduplicated: true });
    assert.equal(sink.calls.length, 1);
    assert.equal(kv.puts.get(CHECK_KEY), putsAfterAlert + 1);
    const state = await readState(kv, CHECK_KEY);
    assert.equal(state.phase, "alerting");
    assert.equal(state.code, "READY_JOBS_DOWN");
    assert.equal(state.lastAlertAt, minutesAfter(5).toISOString());

    const recovered = await recordObservation(config, healthy(minutesAfter(15)), {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(recovered, { alerted: false, recovered: true });
    assert.equal(sink.calls.length, 2);
    assert.match(sink.calls[1].body.content, /NORMALIZADO/u);
    assert.match(sink.calls[1].body.content, /erro=RECOVERED/u);
  });

  /*
   * A FORMA EXATA DO QUE ACONTECEU EM PRODUCAO, 26/08 a 29/08/2026.
   *
   * Sete dos dez checks entraram em `alerting` com RELEASE_IDENTITY_DIVERGED
   * (SEV2, a tag do proprio vigia envelhecida) e ficaram la. Como um check em
   * `alerting` nunca mais entregava, o canal do dono ficou MUDO por 2 dias e
   * 13 horas — e teria continuado mudo se o admin, a vitrine, a frota ou o
   * backup tivessem morrido de verdade nesse intervalo: a falha nova so
   * trocaria o `code` gravado em KV, sem sair da maquina.
   *
   * Deduplicar o MESMO problema e certo. Engolir um problema PIOR porque o
   * anterior ainda esta aberto e a doenca que este arquivo existe para curar:
   * um canal que promete avisar e cala na hora que piora e pior que nenhum,
   * porque o dono confia nele.
   */
  /*
   * REL-GRACE-001 — um tick de graca para a reetiquetagem. Medido em
   * 05/09/2026, 18:00 UTC: admin e menu serviam o release novo desde 17:59 e o
   * `watchdog-release-tag` (que escuta o `deployment_status: success` da
   * Railway, emitido DEPOIS de a frota convergir) so reetiquetou o vigia as
   * 18:02:17. Na fresta, `RELEASE_IDENTITY_DIVERGED` saia `immediate` e o dono
   * recebeu dois SEV2 para uma publicacao impecavel. A divergencia continua
   * reprovando na hora; o aviso passa pela regra geral: segunda observacao
   * seguida. As duas provas abaixo fixam os dois lados — a fresta nao acorda
   * ninguem, a mistura que persiste acorda, com a duracao contada desde a
   * primeira observacao.
   */
  it("REL-GRACE-001: divergencia de UM tick (a reetiquetagem chegou antes da segunda observacao) nao acorda ninguem e nao deixa rastro de incidente", async () => {
    const { sink, config, kv } = scenario();
    const key = stateKey("production", "admin-version");
    const diverged = (at) =>
      failing(at, {
        check: "admin-version",
        code: "RELEASE_IDENTITY_DIVERGED",
        immediate: false,
        expectedReleaseSha: "b".repeat(40),
      });

    const first = await recordObservation(config, diverged(NOW), {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(first, { alerted: false, recovered: false });
    assert.equal(sink.calls.length, 0);
    const afterFirst = await readState(kv, key);
    assert.equal(afterFirst.phase, "failing");
    assert.equal(afterFirst.consecutiveFailures, 1);
    assert.equal(afterFirst.code, "RELEASE_IDENTITY_DIVERGED");

    // Tick seguinte ja sob a etiqueta nova: verde, sem "normalizado" — nunca
    // houve aviso, logo nao ha fecho a dar.
    const second = await recordObservation(
      config,
      healthy(minutesAfter(15), { check: "admin-version" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(second, { alerted: false, recovered: false });
    assert.equal(sink.calls.length, 0);
    const afterSecond = await readState(kv, key);
    assert.equal(afterSecond.phase, "healthy");
    assert.equal(afterSecond.consecutiveFailures, 0);
    assert.equal(afterSecond.firstFailureAt, null);
  });

  it("REL-GRACE-001: a mistura que PERSISTE avisa na segunda observacao seguida, SEV2, com os dois SHAs e a duracao desde a primeira", async () => {
    const { sink, config, kv } = scenario();
    const key = stateKey("production", "menu-version");
    const diverged = (at) =>
      failing(at, {
        check: "menu-version",
        code: "RELEASE_IDENTITY_DIVERGED",
        immediate: false,
        expectedReleaseSha: "b".repeat(40),
      });

    await recordObservation(config, diverged(NOW), { fetcher: sink.fetcher });
    assert.equal(sink.calls.length, 0);

    const second = await recordObservation(config, diverged(minutesAfter(15)), {
      fetcher: sink.fetcher,
    });
    assert.deepEqual(second, { alerted: true, recovered: false });
    assert.equal(sink.calls.length, 1);
    const tecnico = sink.calls[0].body.content.split("\n").at(-1);
    assert.match(tecnico, /erro=RELEASE_IDENTITY_DIVERGED/u);
    assert.match(tecnico, /gravidade=SEV2/u);
    assert.match(tecnico, /falhas seguidas=2/u);
    assert.match(tecnico, new RegExp(`versão=${SHA.slice(0, 12)}\\b`, "u"));
    assert.match(tecnico, new RegExp(`versão esperada=${"b".repeat(12)}\\b`, "u"));

    const state = await readState(kv, key);
    assert.equal(state.phase, "alerting");
    assert.equal(state.consecutiveFailures, 2);
    assert.equal(state.firstFailureAt, NOW.toISOString());
    assert.equal(state.alertedSeverity, "SEV2");

    // Identidade AUSENTE nao ganha graca: nenhuma reetiquetagem a explica.
    const invalidKey = stateKey("production", "api-version");
    const invalid = await recordObservation(
      config,
      failing(NOW, {
        check: "api-version",
        code: "RELEASE_IDENTITY_INVALID",
        immediate: true,
      }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(invalid, { alerted: true, recovered: false });
    assert.equal(sink.calls.length, 2);
    assert.equal((await readState(kv, invalidKey)).phase, "alerting");
  });

  it("ESCALATION: check estacionado em SEV2 nao engole o SEV1 que chega depois — a gravidade que piora entrega na hora", async () => {
    const { kv, sink, config } = scenario();
    // Estaciona o check em `alerting` com um SEV2 (READY_JOBS_DOWN esta no
    // mapa de gravidade por codigo; a venda continua, ninguem acorda).
    await recordObservation(config, failing(NOW, { code: "READY_JOBS_DOWN" }), {
      fetcher: sink.fetcher,
    });
    const parked = await recordObservation(
      config,
      failing(minutesAfter(5), { code: "READY_JOBS_DOWN" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(parked, { alerted: true, recovered: false });
    assert.equal(sink.calls.length, 1);
    assert.match(sink.calls[0].body.content, /erro=READY_JOBS_DOWN/u);
    assert.equal((await readState(kv, CHECK_KEY)).phase, "alerting");

    // Cinco minutos depois o banco cai: em `api-ready` isso e SEV1. O dono
    // PRECISA saber agora, mesmo com o SEV2 anterior ainda aberto.
    const escalated = await recordObservation(
      config,
      failing(minutesAfter(10), { code: "READY_DATABASE_DOWN" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(escalated, {
      alerted: true,
      recovered: false,
      escalated: true,
    });
    assert.equal(sink.calls.length, 2);
    assert.match(sink.calls[1].body.content, /erro=READY_DATABASE_DOWN/u);

    const state = await readState(kv, CHECK_KEY);
    assert.equal(state.phase, "alerting");
    assert.equal(state.code, "READY_DATABASE_DOWN");
    // O relogio da deduplicacao anda junto com o aviso que saiu, senao o
    // proximo agravamento herdaria a janela do anterior.
    assert.equal(state.lastAlertAt, minutesAfter(10).toISOString());
    // `firstFailureAt` NAO se move: o incidente comecou no SEV2, e mentir a
    // duracao e o defeito de 16/08 que o STATE_VERSION 2 existe para nao
    // repetir.
    assert.equal(state.firstFailureAt, NOW.toISOString());

    // Repetir o SEV1 nao vira enxurrada: mesma gravidade, mesmo codigo.
    const replay = await recordObservation(
      config,
      failing(minutesAfter(15), { code: "READY_DATABASE_DOWN" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(replay, {
      alerted: false,
      recovered: false,
      deduplicated: true,
    });
    assert.equal(sink.calls.length, 2);
  });

  it("ESCALATION: modo de falha diferente com a MESMA gravidade espera a janela de uma hora, e a janela conta a partir do ultimo AVISO", async () => {
    const { kv, sink, config } = scenario();
    // Estaciona em RELEASE_IDENTITY_DIVERGED — o estado literal de producao.
    const diverged = { code: "RELEASE_IDENTITY_DIVERGED" };
    await recordObservation(config, failing(NOW, diverged), {
      fetcher: sink.fetcher,
    });
    await recordObservation(config, failing(minutesAfter(5), diverged), {
      fetcher: sink.fetcher,
    });
    assert.equal(sink.calls.length, 1);

    // Vinte minutos depois o admin sai do ar. Mesma gravidade (SEV2), outro
    // modo de falha, ainda dentro da hora: registra e cala, para um servico
    // que oscila nao render 288 mensagens por dia.
    const dentroDaHora = await recordObservation(
      config,
      failing(minutesAfter(25), { code: "HTTP_ROUTE_NOT_FOUND" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(dentroDaHora, {
      alerted: false,
      recovered: false,
      deduplicated: true,
    });
    assert.equal(sink.calls.length, 1);
    assert.equal((await readState(kv, CHECK_KEY)).code, "HTTP_ROUTE_NOT_FOUND");

    /*
     * Passada a hora, o aviso SAI — e sai comparando com o codigo que foi
     * AVISADO, nao com o que ficou gravado em KV no meio do caminho. Sem essa
     * distincao a mudanca de 25 min teria sido registrada e nunca anunciada:
     * uma hora depois o codigo gravado ja seria igual ao observado e o vigia
     * concluiria "nada mudou" sobre um fato que o dono nunca ouviu.
     */
    const passadaAHora = await recordObservation(
      config,
      failing(minutesAfter(70), { code: "HTTP_ROUTE_NOT_FOUND" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(passadaAHora, {
      alerted: true,
      recovered: false,
      escalated: true,
    });
    assert.equal(sink.calls.length, 2);
    assert.match(sink.calls[1].body.content, /erro=HTTP_ROUTE_NOT_FOUND/u);
    assert.equal(
      (await readState(kv, CHECK_KEY)).lastAlertAt,
      minutesAfter(70).toISOString(),
    );
  });

  it("ESCALATION: o mesmo problema aberto por dez horas continua rendendo UM aviso so — a deduplicacao nao foi trocada por um despertador", async () => {
    const { kv, sink, config } = scenario();
    await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
    await recordObservation(config, failing(minutesAfter(5)), {
      fetcher: sink.fetcher,
    });
    assert.equal(sink.calls.length, 1);
    const putsAfterAlert = kv.puts.get(CHECK_KEY);

    for (let hora = 1; hora <= 10; hora += 1) {
      const replay = await recordObservation(
        config,
        failing(minutesAfter(5 + hora * 60)),
        { fetcher: sink.fetcher },
      );
      assert.deepEqual(replay, {
        alerted: false,
        recovered: false,
        deduplicated: true,
      });
    }
    assert.equal(sink.calls.length, 1);
    // Dez refreshes de relogio (1x/hora, pela dieta de escrita), nenhum envio.
    assert.equal(kv.puts.get(CHECK_KEY), putsAfterAlert + 10);
  });

  it("ESCALATION: estado gravado por um build ANTERIOR (sem a gravidade avisada) ainda escala — a gravidade sai do codigo guardado", async () => {
    const { kv, sink, config } = scenario();
    // Exatamente o que esta em KV na producao hoje: `version` 2, `alerting`,
    // e nenhum campo sobre a gravidade que foi avisada.
    await kv.put(
      CHECK_KEY,
      JSON.stringify({
        version: 2,
        phase: "alerting",
        definition: "0badc0de",
        consecutiveFailures: 109,
        firstFailureAt: NOW.toISOString(),
        lastObservedAt: minutesAfter(5).toISOString(),
        lastAlertAt: minutesAfter(5).toISOString(),
        code: "RELEASE_IDENTITY_DIVERGED",
        releaseSha: SHA,
        deploymentId: null,
      }),
    );

    const escalated = await recordObservation(
      config,
      failing(minutesAfter(10), { code: "READY_DATABASE_DOWN" }),
      { fetcher: sink.fetcher },
    );
    assert.deepEqual(escalated, {
      alerted: true,
      recovered: false,
      escalated: true,
    });
    assert.equal(sink.calls.length, 1);
    assert.match(sink.calls[0].body.content, /erro=READY_DATABASE_DOWN/u);
    // O placar antigo sobrevive: o incidente nao recomeca do zero so porque o
    // estado veio de um build anterior.
    assert.equal((await readState(kv, CHECK_KEY)).consecutiveFailures, 110);
  });

  it("REPLAY_IDEMPOTENCY: re-tick saudavel com estado identico nao regrava KV nem reenvia, e a recuperacao sai uma vez so", async () => {
    const { kv, sink, config } = scenario();
    await recordObservation(config, failing(NOW), { fetcher: sink.fetcher });
    await recordObservation(config, failing(minutesAfter(5)), {
      fetcher: sink.fetcher,
    });
    await recordObservation(config, healthy(minutesAfter(10)), {
      fetcher: sink.fetcher,
    });
    assert.equal(sink.calls.length, 2);
    const putsAfterRecovery = kv.puts.get(CHECK_KEY);
    const stateAfterRecovery = kv.values.get(CHECK_KEY);

    for (let tick = 3; tick <= 12; tick += 1) {
      const replay = await recordObservation(
        config,
        healthy(minutesAfter(5 * tick)),
        { fetcher: sink.fetcher },
      );
      assert.deepEqual(replay, { alerted: false, recovered: false });
    }
    assert.equal(sink.calls.length, 2);
    assert.equal(kv.puts.get(CHECK_KEY), putsAfterRecovery);
    assert.equal(kv.values.get(CHECK_KEY), stateAfterRecovery);

    // Passada uma hora o relogio ganha UM refresh (age do /metrics), sem envio.
    await recordObservation(config, healthy(minutesAfter(10 + 60)), {
      fetcher: sink.fetcher,
    });
    assert.equal(kv.puts.get(CHECK_KEY), putsAfterRecovery + 1);
    assert.equal(sink.calls.length, 2);
  });

  it("CONCURRENCY: dois POST /alerts simultaneos no mesmo check entregam UM alerta so — a corrida do ler-decidir-gravar nao passa", async () => {
    const { kv, sink, environment } = scenario();
    const options = { now: NOW, fetcher: sink.fetcher };
    // A entrega fica presa: a primeira requisicao ja LEU o estado e ainda NAO
    // gravou — a janela exata em que a deduplicacao nao existe.
    const release = sink.hold();

    const first = routeRequest(
      post("/alerts", alertmanagerEnvelope("firing")),
      environment,
      options,
    );
    await until(() => sink.calls.length === 1, "primeira entrega no sink");
    assert.equal(kv.puts.get(CHECK_KEY), undefined);

    const second = routeRequest(
      post("/alerts", alertmanagerEnvelope("firing")),
      environment,
      options,
    );
    // Sem fila por chave, a segunda requisicao le o MESMO estado anterior,
    // decide alertar e chama o sink dentro destas voltas do event loop.
    await drainEventLoop();
    assert.equal(sink.calls.length, 1, "a segunda requisicao duplicou o aviso");

    release();
    const responses = await Promise.all([first, second]);
    assert.deepEqual(
      responses.map(({ status }) => status),
      [202, 202],
    );
    assert.equal(sink.calls.length, 1);
    assert.match(sink.calls[0].body.content, /erro=READY_DATABASE_DOWN/u);
    const state = await readState(kv, CHECK_KEY);
    assert.equal(state.phase, "alerting");
    // Uma promocao, uma entrega registrada: a segunda requisicao deduplicou.
    assert.equal(kv.puts.get(CHECK_KEY), 1);
    assert.equal(kv.puts.get(DELIVERY_KEY), 1);
  });

  it("CONCURRENCY: recuperacao concorrente nao apaga a promocao — o dono recebe o alerta E o 'normalizado', nesta ordem", async () => {
    const { kv, sink, environment } = scenario();
    const options = { now: NOW, fetcher: sink.fetcher };
    const release = sink.hold();

    const firing = routeRequest(
      post("/alerts", alertmanagerEnvelope("firing")),
      environment,
      options,
    );
    await until(() => sink.calls.length === 1, "primeira entrega no sink");

    const resolved = routeRequest(
      post("/alerts", alertmanagerEnvelope("resolved")),
      environment,
      options,
    );
    // Sem fila, a observacao saudavel le o estado ANTERIOR a promocao: grava
    // `healthy` por cima do `alerting` sem mandar nada, e o dono fica com um
    // "URGENTE" que nunca ganha fecho.
    await drainEventLoop();
    assert.equal(kv.puts.get(CHECK_KEY), undefined);

    release();
    await Promise.all([firing, resolved]);
    assert.equal(sink.calls.length, 2);
    assert.match(sink.calls[0].body.content, /URGENTE/u);
    assert.match(sink.calls[1].body.content, /NORMALIZADO/u);
    assert.match(sink.calls[1].body.content, /erro=RECOVERED/u);
    const state = await readState(kv, CHECK_KEY);
    assert.equal(state.phase, "healthy");
  });

  it("NEGATIVE_AUTH: POST /alerts sem o token do vigia e 401 — nada entra em KV e nada sai para o canal do dono", async () => {
    const { kv, sink, environment } = scenario();
    const options = { now: NOW, fetcher: sink.fetcher };
    const envelope = alertmanagerEnvelope("firing");
    const url = "https://watchdog.example.invalid/alerts";
    const body = JSON.stringify(envelope);
    const rejected = [
      ["outro token do mesmo tamanho", post("/alerts", envelope, "c".repeat(32))],
      ["um caractere trocado", post("/alerts", envelope, `${"b".repeat(31)}c`)],
      ["token certo com sobra", post("/alerts", envelope, `${"b".repeat(32)}x`)],
      ["token vazio", post("/alerts", envelope, "")],
      [
        "esquema errado",
        new Request(url, {
          method: "POST",
          headers: {
            Authorization: `Token ${"b".repeat(32)}`,
            "Content-Type": "application/json",
          },
          body,
        }),
      ],
      [
        "sem cabecalho de autorizacao",
        new Request(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        }),
      ],
    ];

    for (const [label, request] of rejected) {
      const response = await routeRequest(request, environment, options);
      assert.equal(response.status, 401, label);
      assert.deepEqual(await response.json(), { code: "UNAUTHORIZED" }, label);
    }
    // A recusa acontece ANTES de qualquer efeito: sem estado, sem heartbeat,
    // sem mensagem. Um envelope de terceiro nao consegue nem acordar o dono nem
    // silenciar o dead-man do Alertmanager.
    assert.equal(sink.calls.length, 0);
    assert.equal(kv.values.size, 0);
    assert.equal(kv.puts.size, 0);

    // Contraprova: o MESMO envelope com o token certo atravessa e alerta.
    const accepted = await routeRequest(
      post("/alerts", envelope),
      environment,
      options,
    );
    assert.equal(accepted.status, 202);
    assert.equal(sink.calls.length, 1);
    assert.equal((await readState(kv, CHECK_KEY)).phase, "alerting");
  });
});
