import assert from "node:assert/strict";
import test from "node:test";

import { routeRequest } from "../src/index.mjs";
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
  assert.equal(deliveries.length, 1);
  assert.doesNotMatch(
    deliveries[0].content,
    /"stage"|annotation|phone|email/iu,
  );
  const stored = JSON.parse(
    environment.WATCHDOG_STATE.values.get(
      "heartbeat:production:synthetic-monitor",
    ),
  );
  assert.equal(stored.stage, "tracking");
  assert.deepEqual(Object.keys(stored), [
    "version",
    "source",
    "receivedAt",
    "observedAt",
    "status",
    "releaseSha",
    "code",
    "stage",
  ]);

  await routeRequest(post("/heartbeat", failed), environment, {
    now: new Date(NOW.getTime() + 60_000),
    fetcher,
  });
  assert.equal(deliveries.length, 1);

  const healthy = heartbeat({ status: "healthy", stage: "state-recovery" });
  const recovery = await routeRequest(
    post("/heartbeat", healthy),
    environment,
    {
      now: new Date(NOW.getTime() + 2 * 60_000),
      fetcher,
    },
  );
  assert.equal(recovery.status, 202);
  assert.equal(deliveries.length, 2);
  assert.match(deliveries[1].content, /NORMALIZADO/u);
  assert.match(deliveries[1].content, /erro=RECOVERED/u);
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
    post(
      "/alerts",
      alertmanager({ labels: { severity: "critical" } }),
    ),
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
