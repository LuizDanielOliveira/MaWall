import assert from "node:assert/strict";
import test from "node:test";

import { routeRequest } from "../src/index.mjs";
import {
  ALERTMANAGER_HEARTBEAT_ORDERING_STATUS,
  HEARTBEAT_ORDERING_STATUS,
} from "../src/ingest.mjs";
import {
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  post,
} from "./helpers.mjs";

test("heartbeat requires Bearer, exact allowlist and bounded body", async () => {
  const environment = enabledEnvironment();
  const valid = heartbeat();
  assert.equal(
    (
      await routeRequest(
        post("/heartbeat", valid, "wrong-token"),
        environment,
        {
          now: NOW,
        },
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await routeRequest(
        post("/heartbeat", { ...valid, phone: "+5511999999999" }),
        environment,
        { now: NOW },
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await routeRequest(
        post("/heartbeat", {
          ...valid,
          observedAt: new Date(NOW.getTime() - 11 * 60_000).toISOString(),
        }),
        environment,
        { now: NOW },
      )
    ).status,
    400,
  );
  const oversized = new Request("https://watchdog.example.invalid/heartbeat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${"b".repeat(32)}`,
      "Content-Length": "9000",
    },
    body: "{}",
  });
  assert.equal(
    (await routeRequest(oversized, environment, { now: NOW })).status,
    413,
  );
  assert.equal(
    (
      await routeRequest(
        post("/heartbeat", { ...valid, releaseSha: undefined }),
        environment,
        { now: NOW },
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await routeRequest(
        post("/heartbeat?forward=elsewhere", valid),
        environment,
        { now: NOW },
      )
    ).status,
    404,
  );
  assert.equal(environment.WATCHDOG_STATE.values.size, 0);
  assert.equal(await currentHeartbeat(environment), null);
});

test("synthetic heartbeat rejects an impossible calendar instant before Durable Object routing", async () => {
  let authorityLookups = 0;
  const environment = enabledEnvironment({
    SYNTHETIC_HEARTBEAT_AUTHORITY: {
      getByName() {
        authorityLookups += 1;
        throw new Error("authority must not be reached");
      },
    },
  });
  const now = new Date("2026-03-02T12:00:00.000Z");

  const response = await routeRequest(
    post("/heartbeat", heartbeat({ observedAt: "2026-02-30T12:00:00.000Z" })),
    environment,
    { now },
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    code: "INVALID_PAYLOAD",
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
  });
  assert.equal(authorityLookups, 0);
  assert.equal(environment.WATCHDOG_STATE.values.size, 0);
});

test("failed synthetic heartbeat alerts immediately, stores only enum stage, deduplicates and resolves", async () => {
  const environment = enabledEnvironment();
  const deliveries = [];
  const fetcher = healthyFetcher({
    override: async (url, init) => {
      if (!url.includes("discord.com")) return null;
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  });
  const failed = heartbeat({
    status: "failed",
    code: "TRACKING_CONTRACT_INVALID",
    stage: "tracking",
  });
  const first = await routeRequest(post("/heartbeat", failed), environment, {
    now: NOW,
    fetcher,
  });
  assert.equal(first.status, 202);
  assert.equal((await first.json()).orderingStatus, HEARTBEAT_ORDERING_STATUS);
  assert.equal(deliveries.length, 1);
  assert.doesNotMatch(
    deliveries[0].content,
    /"stage"|annotation|phone|email/iu,
  );
  const stored = await currentHeartbeat(environment);
  assert.equal(stored.stage, "tracking");
  assert.deepEqual(Object.keys(stored), [
    "version",
    "orderingStatus",
    "streamId",
    "sequence",
    "source",
    "environment",
    "receivedAt",
    "observedAt",
    "status",
    "releaseSha",
    "code",
    "stage",
    "lastSuccessAt",
  ]);
  assert.equal(stored.orderingStatus, HEARTBEAT_ORDERING_STATUS);
  assert.equal(stored.sequence, 1);

  const duplicate = await routeRequest(
    post("/heartbeat", failed),
    environment,
    {
      now: new Date(NOW.getTime() + 60_000),
      fetcher,
    },
  );
  assert.equal(duplicate.status, 202);
  assert.deepEqual(await duplicate.json(), {
    code: "ALREADY_ACCEPTED",
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
    sequence: 1,
  });
  assert.equal(deliveries.length, 1);
  assert.equal(
    (await currentHeartbeat(environment)).receivedAt,
    NOW.toISOString(),
  );

  const healthy = heartbeat({
    status: "healthy",
    stage: "state-recovery",
    observedAt: new Date(NOW.getTime() + 2 * 60_000).toISOString(),
  });
  const recovery = await routeRequest(
    post("/heartbeat", healthy),
    environment,
    {
      now: new Date(NOW.getTime() + 2 * 60_000),
      fetcher,
    },
  );
  assert.equal(recovery.status, 202);
  assert.equal((await recovery.json()).sequence, 2);
  assert.equal(deliveries.length, 2);
  assert.match(deliveries[1].content, /NORMALIZADO/u);
  assert.match(deliveries[1].content, /erro=RECOVERED/u);
});

test("legacy Alertmanager heartbeat remains on its explicit KV contract", async () => {
  const environment = enabledEnvironment();
  const response = await routeRequest(
    post("/heartbeat", {
      source: "alertmanager",
      environment: "production",
      observedAt: NOW.toISOString(),
      status: "healthy",
    }),
    environment,
    { now: NOW, fetcher: healthyFetcher() },
  );
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), {
    code: "ACCEPTED",
    orderingStatus: ALERTMANAGER_HEARTBEAT_ORDERING_STATUS,
  });
  assert.equal(await currentHeartbeat(environment), null);
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get(
        "heartbeat:production:alertmanager",
      ),
    ).orderingStatus,
    ALERTMANAGER_HEARTBEAT_ORDERING_STATUS,
  );
});

test("post-cancellation failures preserve stage, alert severity and idempotent acceptance", async () => {
  for (const [stage, code] of [
    ["state-clear", "SYNTHETIC_STATE_CLEAR_FAILED"],
    ["heartbeat", "SYNTHETIC_HEARTBEAT_TIMEOUT"],
  ]) {
    const environment = enabledEnvironment();
    const deliveries = [];
    const fetcher = healthyFetcher({
      override: async (url, init) => {
        if (!url.includes("discord.com")) return null;
        deliveries.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      },
    });
    const failed = heartbeat({ status: "failed", stage, code });
    const first = await routeRequest(post("/heartbeat", failed), environment, {
      now: NOW,
      fetcher,
    });
    assert.equal(first.status, 202);
    assert.equal((await currentHeartbeat(environment)).stage, stage);
    assert.equal(deliveries.length, 1);
    assert.match(deliveries[0].content, /^🔴 URGENTE/u);
    assert.match(deliveries[0].content, /cancelamento.*foi confirmado/u);
    const duplicate = await routeRequest(post("/heartbeat", failed), environment, {
      now: new Date(NOW.getTime() + 1_000),
      fetcher,
    });
    assert.equal((await duplicate.json()).code, "ALREADY_ACCEPTED");
    assert.equal(deliveries.length, 1);
  }
});

test("synthetic heartbeat uses the serialized authority for regression and conflict guards", async () => {
  const environment = enabledEnvironment();
  const first = heartbeat();
  assert.equal(
    (
      await routeRequest(post("/heartbeat", first), environment, {
        now: NOW,
        fetcher: healthyFetcher(),
      })
    ).status,
    202,
  );
  const before = await currentHeartbeat(environment);

  const regressed = heartbeat({
    observedAt: new Date(NOW.getTime() - 1).toISOString(),
  });
  const regressionResponse = await routeRequest(
    post("/heartbeat", regressed),
    environment,
    { now: new Date(NOW.getTime() + 60_000) },
  );
  assert.equal(regressionResponse.status, 409);
  assert.deepEqual(await regressionResponse.json(), {
    code: "HEARTBEAT_REGRESSED",
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
    sequence: 1,
  });

  const conflict = heartbeat({
    status: "failed",
    code: "SYNTHETIC_HTTP_UNAVAILABLE",
  });
  const conflictResponse = await routeRequest(
    post("/heartbeat", conflict),
    environment,
    { now: new Date(NOW.getTime() + 60_000) },
  );
  assert.equal(conflictResponse.status, 409);
  assert.deepEqual(await conflictResponse.json(), {
    code: "HEARTBEAT_CONFLICT",
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
    sequence: 1,
  });
  assert.deepEqual(await currentHeartbeat(environment), before);
});

test("synthetic heartbeat fails closed when the serialized authority is unavailable or malformed", async () => {
  const authorities = [
    {
      getByName() {
        return {
          async acceptHeartbeat() {
            throw new Error("remote detail must not escape");
          },
        };
      },
    },
    {
      getByName() {
        return {
          async acceptHeartbeat() {
            return { disposition: "accepted" };
          },
        };
      },
    },
  ];

  for (const authority of authorities) {
    const environment = enabledEnvironment({
      SYNTHETIC_HEARTBEAT_AUTHORITY: authority,
    });
    const response = await routeRequest(
      post("/heartbeat", heartbeat()),
      environment,
      {
        now: NOW,
        fetcher: async () => {
          throw new Error(
            "receiver must not run without an authority decision",
          );
        },
      },
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      code: "HEARTBEAT_AUTHORITY_UNAVAILABLE",
      orderingStatus: HEARTBEAT_ORDERING_STATUS,
    });
    assert.equal(environment.WATCHDOG_STATE.values.size, 0);
  }
});

test("accepted synthetic state survives receiver failure and the identical retry repairs delivery", async () => {
  const environment = enabledEnvironment();
  const failed = heartbeat({
    status: "failed",
    code: "TRACKING_FAILED",
    stage: "tracking",
  });

  const first = await routeRequest(post("/heartbeat", failed), environment, {
    now: NOW,
    fetcher: async () => new Response(null, { status: 503 }),
  });
  // A autoridade aceitou; a contabilidade falhou. Responder 5xx aqui ensinava
  // o robo a tratar a jornada como falhada (crash + SEV1 por tick, medido em
  // producao em 21/08). O 202 declara o fato aceito e nomeia a degradacao.
  assert.equal(first.status, 202);
  assert.deepEqual(await first.json(), {
    code: "ACCEPTED",
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
    sequence: 1,
    bookkeeping: "FAILED_RECEIVER_DELIVERY_FAILED",
  });
  assert.deepEqual(
    {
      dispositionState: (await currentHeartbeat(environment)).status,
      sequence: (await currentHeartbeat(environment)).sequence,
    },
    { dispositionState: "failed", sequence: 1 },
  );
  // O estado do check NAO persistiu: nenhuma deduplicacao foi queimada.
  assert.equal(
    environment.WATCHDOG_STATE.values.has("check:production:synthetic-monitor"),
    false,
  );

  const retry = await routeRequest(post("/heartbeat", failed), environment, {
    now: new Date(NOW.getTime() + 1_000),
    fetcher: async () => new Response(null, { status: 204 }),
  });
  assert.equal(retry.status, 202);
  assert.deepEqual(await retry.json(), {
    code: "ALREADY_ACCEPTED",
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
    sequence: 1,
  });
});

test("synthetic heartbeat reports release divergence while keeping arrival deadman healthy", async () => {
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: "f".repeat(40),
    },
  });
  const deliveries = [];
  const response = await routeRequest(
    post("/heartbeat", heartbeat()),
    environment,
    {
      now: NOW,
      fetcher: healthyFetcher({
        override: async (url, init) => {
          if (!url.includes("discord.com")) return null;
          deliveries.push(JSON.parse(init.body));
          return new Response(null, { status: 204 });
        },
      }),
    },
  );
  assert.equal(response.status, 202);
  // O contrato de deploy EXCLUI o robo do roster de release: ele so e
  // reconstruido quando o codigo dele muda, entao a versao dele fica para tras
  // POR DESENHO. Cobrar dele a versao da frota era exigir uma invariante que o
  // contrato nao promete, e produzia um SEV2 recorrente sem acao possivel.
  const stored = await currentHeartbeat(environment);
  assert.equal(stored.status, "healthy");
  assert.equal(stored.code, null);
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get(
        "check:production:synthetic-monitor",
      ),
    ).phase,
    "healthy",
  );
  // A VIDA do robo continua vigiada por um check proprio — e ela que diz se o
  // robo parou, que e a pergunta que importa.
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get(
        "check:production:deadman-synthetic-monitor",
      ),
    ).phase,
    "healthy",
  );
  assert.equal(deliveries.length, 0, "versao do robo nao acorda ninguem");
});

test("a versao divergente do robo continua VISIVEL no log, mesmo sem virar alerta", async () => {
  // Deixar de alertar nao pode virar deixar de saber: a deriva sai no log
  // estruturado do Worker, com a janela de publicacao qualificando o caso.
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: "f".repeat(40),
    },
  });
  const linhas = [];
  const original = console.log;
  console.log = (...args) => linhas.push(args.join(" "));
  try {
    await routeRequest(post("/heartbeat", heartbeat()), environment, {
      now: NOW,
      fetcher: healthyFetcher(),
    });
  } finally {
    console.log = original;
  }
  const deriva = linhas
    .map((linha) => {
      try {
        return JSON.parse(linha);
      } catch {
        return null;
      }
    })
    .filter((entry) => entry?.event === "WATCHDOG_HEARTBEAT_RELEASE_DRIFT");
  assert.equal(deriva.length, 1);
  assert.equal(deriva[0].source, "synthetic-monitor");
  assert.equal(deriva[0].releaseSha, SHA);
  assert.equal(deriva[0].expectedReleaseSha, "f".repeat(40));
});

test("synthetic heartbeat na JANELA de publicacao com a versao anterior segue saudavel, e depois dela vira divergencia", async () => {
  // O robo esta subindo: a tag do vigia ja e a nova, o batimento dele ainda
  // carrega a anterior. Isso e publicacao em andamento, nao versoes misturadas.
  const NEW_TAG = "f".repeat(40);
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: NEW_TAG,
    },
  });
  environment.WATCHDOG_STATE.values.set(
    "release:production:first-seen",
    JSON.stringify({
      version: 2,
      releaseSha: NEW_TAG,
      previousReleaseSha: SHA,
      at: NOW.toISOString(),
    }),
  );
  const deliveries = [];
  const capture = {
    override: async (url, init) => {
      if (!url.includes("discord.com")) return null;
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  };

  const dentro = await routeRequest(post("/heartbeat", heartbeat()), environment, {
    now: NOW,
    fetcher: healthyFetcher(capture),
  });
  assert.equal(dentro.status, 202);
  assert.equal((await currentHeartbeat(environment)).status, "healthy");
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get(
        "check:production:synthetic-monitor",
      ),
    ).phase,
    "healthy",
  );
  assert.equal(deliveries.length, 0, "publicacao em andamento nao acorda ninguem");

  // E DEPOIS DA JANELA TAMBEM segue saudavel — esta e a mudanca de 24/08. A
  // janela resolvia o robo atrasado por MINUTOS; o robo esta atrasado por
  // DESENHO, porque o contrato de deploy o exclui do roster de release. Cobrar
  // a versao dele produzia um SEV2 recorrente que ninguem podia resolver, e a
  // janela apenas adiava esse alerta em 20 minutos.
  const depois = new Date(NOW.getTime() + 21 * 60 * 1_000);
  const fora = await routeRequest(
    post("/heartbeat", heartbeat({ observedAt: depois.toISOString() })),
    environment,
    { now: depois, fetcher: healthyFetcher(capture) },
  );
  assert.equal(fora.status, 202);
  const stored = await currentHeartbeat(environment);
  assert.equal(stored.status, "healthy");
  assert.equal(stored.code, null);
  assert.equal(deliveries.length, 0, "versao do robo nunca acorda ninguem");
});

test("CONTRATO: superficie do roster continua reprovando versao divergente", async () => {
  // A folga vale SO para quem o contrato exclui. Se esta prova ficar verde por
  // engano, o vigia parou de vigiar a identidade de release inteira — e a
  // capacidade REL-SHA-001 estaria provada por uma ferramenta cega.
  const { readWatchdogConfig } = await import("../src/config.mjs");
  const { assertExpectedReleaseIdentity } = await import("../src/probes.mjs");
  const config = readWatchdogConfig(enabledEnvironment());
  assert.throws(
    () =>
      assertExpectedReleaseIdentity(
        config,
        { releaseSha: "a".repeat(40) },
        true,
        { release: null, now: NOW },
      ),
    (error) => error.code === "RELEASE_IDENTITY_DIVERGED",
  );
});

test("Alertmanager receiver discards annotations and unknown labels before forwarding", async () => {
  const environment = enabledEnvironment();
  const deliveries = [];
  const fetcher = healthyFetcher({
    override: async (url, init) => {
      if (!url.includes("discord.com")) return null;
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  });
  const payload = alertmanager({
    annotations: {
      summary: "customer maria@example.com at https://private.invalid/path",
    },
    labels: {
      alertname: "ApiReadyDown",
      environment: "production",
      severity: "SEV1",
      check: "api-ready",
      code: "READY_DB_TIMEOUT",
      release_sha: SHA,
      instance: "private-host.internal:3000",
    },
  });
  const result = await routeRequest(post("/alerts", payload), environment, {
    now: NOW,
    fetcher,
  });
  assert.equal(result.status, 202);
  assert.equal(deliveries.length, 1);
  const forwarded = deliveries[0].content;
  assert.match(forwarded, /READY_DB_TIMEOUT/u);
  assert.doesNotMatch(
    forwarded,
    /maria|example\.com|private-host|summary|annotation|https?:/iu,
  );
  const heartbeatState = JSON.parse(
    environment.WATCHDOG_STATE.values.get("heartbeat:production:alertmanager"),
  );
  assert.equal(heartbeatState.status, "healthy");
});

test("Alertmanager maps the repository severity labels to the watchdog contract", async () => {
  const environment = enabledEnvironment();
  const deliveries = [];
  const fetcher = healthyFetcher({
    override: async (url, init) => {
      if (!url.includes("discord.com")) return null;
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  });

  const result = await routeRequest(
    post("/alerts", alertmanager({ labels: { severity: "critical" } })),
    environment,
    { now: NOW, fetcher },
  );

  assert.equal(result.status, 202);
  assert.match(deliveries[0].content, /gravidade=SEV1/u);
  assert.match(deliveries[0].content, /URGENTE/u);
});

test("Alertmanager accepts only the versioned logical receiver allowlist", async () => {
  for (const receiver of [
    "mawall-watchdog",
    "plantao-webhook",
    "plantao-critico",
    "heartbeat-watchdog",
    "entrega-degradada",
  ]) {
    const environment = enabledEnvironment();
    const payload = alertmanager();
    payload.receiver = receiver;
    const result = await routeRequest(post("/alerts", payload), environment, {
      now: NOW,
      fetcher: healthyFetcher(),
    });
    assert.equal(result.status, 202, receiver);
  }

  const environment = enabledEnvironment();
  const payload = alertmanager();
  payload.receiver = "arbitrary-forwarder";
  assert.equal(
    (
      await routeRequest(post("/alerts", payload), environment, {
        now: NOW,
      })
    ).status,
    400,
  );
});

test("the always-firing Watchdog renews the deadman without paging a human", async () => {
  const environment = enabledEnvironment();
  const deliveries = [];
  const payload = alertmanager({
    labels: {
      alertname: "Watchdog",
      severity: "none",
      code: undefined,
    },
  });
  payload.receiver = "heartbeat-watchdog";
  payload.groupLabels = { alertname: "Watchdog" };
  payload.alerts[0].labels = {
    alertname: "Watchdog",
    environment: "production",
    severity: "none",
  };

  const result = await routeRequest(post("/alerts", payload), environment, {
    now: NOW,
    fetcher: async (...args) => {
      deliveries.push(args);
      return new Response(null, { status: 204 });
    },
  });

  assert.equal(result.status, 202);
  assert.equal(deliveries.length, 0);
  assert.equal(
    JSON.parse(
      environment.WATCHDOG_STATE.values.get(
        "heartbeat:production:alertmanager",
      ),
    ).status,
    "healthy",
  );
});

test("Alertmanager rejects sensitive label keys and records receiver delivery failure", async () => {
  const sensitiveEnvironment = enabledEnvironment();
  const sensitive = alertmanager({
    labels: {
      alertname: "Unsafe",
      environment: "production",
      customer_email: "maria@example.com",
    },
  });
  assert.equal(
    (
      await routeRequest(post("/alerts", sensitive), sensitiveEnvironment, {
        now: NOW,
      })
    ).status,
    400,
  );

  const failedEnvironment = enabledEnvironment();
  const response = await routeRequest(
    post("/alerts", alertmanager()),
    failedEnvironment,
    {
      now: NOW,
      fetcher: async () => new Response(null, { status: 503 }),
    },
  );
  assert.equal(response.status, 502);
  assert.equal(
    JSON.parse(
      failedEnvironment.WATCHDOG_STATE.values.get("delivery:production:latest"),
    ).status,
    "failed",
  );
  assert.equal(
    JSON.parse(
      failedEnvironment.WATCHDOG_STATE.values.get(
        "heartbeat:production:alertmanager",
      ),
    ).status,
    "failed",
  );

  const networkEnvironment = enabledEnvironment();
  const networkResponse = await routeRequest(
    post("/alerts", alertmanager()),
    networkEnvironment,
    {
      now: NOW,
      fetcher: async () => {
        throw new Error("network detail must not escape");
      },
    },
  );
  assert.equal(networkResponse.status, 502);
  const persisted = networkEnvironment.WATCHDOG_STATE.values.get(
    "delivery:production:latest",
  );
  assert.deepEqual(JSON.parse(persisted), {
    version: 1,
    observedAt: NOW.toISOString(),
    status: "failed",
    channel: "discord",
    // `detail` e limitado ao NOME do erro. O texto da mensagem continua sem
    // poder virar estado: e a unica parte que pode carregar a URL do webhook.
    detail: "name=Error",
    code: "RECEIVER_NETWORK_ERROR",
  });
  assert.doesNotMatch(persisted, /must not escape/u);
});

function heartbeat(overrides = {}) {
  return {
    source: "synthetic-monitor",
    environment: "production",
    observedAt: NOW.toISOString(),
    status: "healthy",
    releaseSha: SHA,
    ...overrides,
  };
}

async function currentHeartbeat(environment) {
  return environment.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(
    "production:synthetic-monitor",
  ).getCurrent("production:synthetic-monitor");
}

function alertmanager({ labels = {}, annotations = {} } = {}) {
  return {
    version: "4",
    status: "firing",
    receiver: "mawall-watchdog",
    groupKey: '{}:{alertname="ApiReadyDown"}',
    truncatedAlerts: 0,
    groupLabels: { alertname: "ApiReadyDown" },
    commonLabels: {},
    commonAnnotations: {},
    externalURL: "https://alertmanager.internal",
    alerts: [
      {
        status: "firing",
        labels: {
          alertname: "ApiReadyDown",
          environment: "production",
          severity: "SEV1",
          code: "READY_DB_TIMEOUT",
          ...labels,
        },
        annotations,
        startsAt: NOW.toISOString(),
        endsAt: "0001-01-01T00:00:00Z",
        generatorURL: "https://prometheus.internal/graph",
        fingerprint: "abc123",
      },
    ],
  };
}
