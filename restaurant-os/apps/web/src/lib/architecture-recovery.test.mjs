import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { io } from "socket.io-client";
import { EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS } from "./effective-feature-flags.js";

const require = createRequire(import.meta.url);
function load(path, overrides = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require,
    setTimeout,
    ...overrides,
  });
  return module.exports;
}
const { createRealtimeAuthRecovery } = load(
  "../realtime/realtime-auth-recovery.ts",
);
const { prepareBranchLocale } = load("./locale-preparation.ts");
const router = load("../realtime/realtime-query-router.ts", {
  require: (name) =>
    name === "./delivery-query-invalidation"
      ? { invalidateDeliveryQueries: () => Promise.resolve() }
      : require(name),
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

for (const first of ["http", "disconnect"]) {
  test(`JWT expiry reconnects once after ${first} wins the response/disconnect race`, async () => {
    const validation = deferred();
    let validations = 0;
    let connects = 0;
    // Exercise Socket.IO's real server-disconnect path: it disables retry.
    const socket = io("http://127.0.0.1:1", {
      autoConnect: false,
      reconnection: true,
    });
    const recovery = createRealtimeAuthRecovery({
      revalidate: () => {
        validations++;
        return validation.promise;
      },
      connect: () => {
        connects++;
      },
      isConnected: () => socket.connected,
    });
    socket.on("disconnect", recovery.onDisconnect);
    recovery.onError({ message: "Sessão expirada" });
    recovery.onError({ message: "Sessão expirada" });
    if (first === "http") {
      validation.resolve(true);
      await tick();
    }
    socket.ondisconnect();
    assert.equal(socket.active, false);
    if (first === "disconnect") {
      validation.resolve(true);
      await tick();
    }
    assert.equal(connects, 1);
    assert.equal(validations, 1);
    recovery.reconnect();
    recovery.onError({ message: "Sessão expirada" });
    await tick();
    assert.equal(connects, 1, "No loop before a server acknowledgment");
    recovery.onAcknowledged();
    recovery.onError({ code: "SESSION_EXPIRED" });
    socket.ondisconnect();
    await tick();
    assert.equal(connects, 2, "A later JWT lifetime can recover too");
    recovery.dispose();
    socket.disconnect();
  });
}

for (const error of [
  { message: "Sessão revogada" },
  { code: "SUPPORT_SESSION_READ_ONLY" },
]) {
  test(`revocation/support blocks pending expiry and all wake/manual attempts: ${JSON.stringify(error)}`, async () => {
    const pending = deferred();
    let connects = 0;
    const recovery = createRealtimeAuthRecovery({
      revalidate: () => pending.promise,
      connect: () => connects++,
      isConnected: () => false,
    });
    recovery.onError({ message: "Sessão expirada" });
    recovery.onError(error);
    recovery.onDisconnect("io server disconnect");
    pending.resolve(true);
    await tick();
    recovery.reconnect();
    recovery.onAcknowledged();
    recovery.onError({ message: "Sessão expirada" });
    assert.equal(connects, 0);
  });
}

test("failed HTTP validation and disposed old sessions cannot reconnect", async () => {
  for (const disposed of [false, true]) {
    const pending = deferred();
    let connects = 0;
    const recovery = createRealtimeAuthRecovery({
      revalidate: () => pending.promise,
      connect: () => connects++,
      isConnected: () => false,
    });
    recovery.onError({ code: "SESSION_EXPIRED" });
    recovery.onDisconnect("io server disconnect");
    if (disposed) recovery.dispose();
    pending.resolve(disposed);
    await tick();
    assert.equal(connects, 0);
  }
});

test("a later successful HTTP refresh recovers transient expiry failure without a user gesture", async () => {
  let connects = 0;
  const pending = deferred();
  const recovery = createRealtimeAuthRecovery({
    revalidate: () => pending.promise,
    connect: () => connects++,
    isConnected: () => false,
  });
  recovery.onError({ code: "SESSION_EXPIRED" });
  recovery.onDisconnect("io server disconnect");
  recovery.onAuthorizationVerified();
  assert.equal(
    connects,
    0,
    "An older HTTP request must not win the expiry race",
  );
  pending.resolve(false);
  await tick();
  assert.equal(connects, 0);
  recovery.onAuthorizationVerified();
  recovery.onAuthorizationVerified();
  assert.equal(connects, 1);
  recovery.onError({ code: "SESSION_REVOKED" });
  recovery.onAuthorizationVerified();
  assert.equal(
    connects,
    1,
    "Revocation cannot be bypassed by periodic validation",
  );
});

/**
 * O DEPLOY DA API DERRUBAVA O PUSH DE TODA ABA ABERTA ATE O F5 (06/09/2026).
 * O gateway fecha os sockets no shutdown sem `realtime.error` (nao e decisao
 * de auth), o Socket.IO nao reconecta sozinho depois de "io server
 * disconnect", e esta maquina ia para `blocked` — terminal — em todo
 * desligamento sem explicacao. A regra agora e a mesma da expiracao: uma
 * revalidacao HTTP e UMA reconexao; sessao morta reprova no HTTP e fica
 * fora; a viva volta sem gesto. Revogacao e suporte continuam terminais.
 */
test("API restart: a bare server disconnect while open revalidates once and reconnects, then again after the next restart", async () => {
  let connects = 0;
  const recovery = createRealtimeAuthRecovery({
    revalidate: async () => true,
    connect: () => connects++,
    isConnected: () => false,
  });
  recovery.onDisconnect("io server disconnect");
  await tick();
  assert.equal(connects, 1, "one reconnect after the HTTP check passed");
  recovery.reconnect();
  recovery.reconnect();
  assert.equal(connects, 1, "no second attempt before the server ACKs");
  recovery.onAcknowledged();
  recovery.onDisconnect("io server disconnect");
  await tick();
  assert.equal(connects, 2, "the next restart gets its own single round");
});

test("a bare server disconnect with a dead session stays down until a later verified /me", async () => {
  let connects = 0;
  let valid = false;
  const recovery = createRealtimeAuthRecovery({
    revalidate: async () => valid,
    connect: () => connects++,
    isConnected: () => false,
  });
  recovery.onDisconnect("io server disconnect");
  await tick();
  assert.equal(connects, 0, "HTTP said the session is dead: no reconnect");
  recovery.reconnect();
  await tick();
  assert.equal(connects, 0);
  valid = true;
  recovery.onAuthorizationVerified();
  assert.equal(connects, 1, "a later verified /me restores push");
});

test("a server that keeps bouncing a validated socket without a reason is a defect: three rounds, then blocked", async () => {
  let connects = 0;
  const recovery = createRealtimeAuthRecovery({
    revalidate: async () => true,
    connect: () => connects++,
    isConnected: () => false,
  });
  for (let round = 0; round < 3; round += 1) {
    recovery.onDisconnect("io server disconnect");
    await tick();
  }
  assert.equal(connects, 3);
  recovery.onDisconnect("io server disconnect");
  await tick();
  recovery.reconnect();
  recovery.onAuthorizationVerified();
  await tick();
  assert.equal(connects, 3, "fourth bounce without an ACK ends the attempts");
});

test("an auth error before the server disconnect still blocks, and a transport drop does not revalidate", async () => {
  let connects = 0;
  let revalidations = 0;
  const recovery = createRealtimeAuthRecovery({
    revalidate: async () => {
      revalidations++;
      return true;
    },
    connect: () => connects++,
    isConnected: () => false,
  });
  recovery.onDisconnect("transport close");
  await tick();
  assert.equal(revalidations, 0, "Socket.IO reconnects by itself here");
  assert.equal(connects, 0);
  recovery.onError({ code: "SESSION_REVOKED" });
  recovery.onDisconnect("io server disconnect");
  await tick();
  assert.equal(revalidations, 0);
  assert.equal(connects, 0, "revocation stays terminal");
});

test("order event refreshes three live queries and zero history queries at 1/10/50 tabs", async () => {
  const keys = [
    ["brain", "state"],
    ["brain", "profile"],
    ["brain", "stock"],
    ["brain", "economics"],
    ["brain", "autonomy"],
    ["brain", "forecast"],
    ["brain", "agents"],
    ["brain", "episodes"],
    ["brain", "initiative"],
    ["assistant", "briefing"],
    ["assistant", "eval"],
    ["assistant", "recommendations"],
    ["assistant", "labor-plan"],
  ];
  for (const tabs of [1, 10, 50]) {
    const calls = [];
    const clients = [];
    const unsubscribers = [];
    for (let tab = 0; tab < tabs; tab++) {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 600_000 } },
      });
      clients.push(client);
      for (const queryKey of keys) {
        const observer = new QueryObserver(client, {
          queryKey,
          queryFn: async () => {
            calls.push(queryKey.join("/"));
            return { ok: true };
          },
        });
        unsubscribers.push(observer.subscribe(() => {}));
      }
    }
    await tick();
    calls.length = 0;
    clients.forEach((client) =>
      router.invalidateOperationalQueries(
        ["order.created", "order.updated"],
        client,
      ),
    );
    await tick();
    assert.equal(calls.length, tabs * 3);
    assert.deepEqual([...new Set(calls)].sort(), [
      "assistant/briefing",
      "assistant/recommendations",
      "brain/state",
    ]);
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    clients.forEach((client) => client.clear());
  }
});

test("materialized AI revision refreshes its history without broad brain/assistant invalidation", async () => {
  const client = new QueryClient();
  for (const key of [
    ["brain", "economics"],
    ["brain", "episodes"],
    ["brain", "profile"],
    ["assistant", "eval"],
  ])
    client.setQueryData(key, {});
  router.invalidateOperationalQueries("ai.outcome.observed", client);
  assert.equal(
    client.getQueryState(["brain", "economics"]).isInvalidated,
    true,
  );
  assert.equal(client.getQueryState(["brain", "episodes"]).isInvalidated, true);
  assert.equal(client.getQueryState(["brain", "profile"]).isInvalidated, false);
  assert.equal(
    client.getQueryState(["assistant", "eval"]).isInvalidated,
    false,
  );
  client.clear();
});

test("forecast and learning revisions reach the queries derived from them, and nothing else", async () => {
  const client = new QueryClient();
  for (const key of [
    ["brain", "forecast"],
    ["assistant", "labor-plan"],
    ["brain", "learning"],
    ["brain", "profile"],
    ["brain", "state"],
  ])
    client.setQueryData(key, {});
  // O plano de equipe e calculado sobre a previsao: previsao nova, plano novo.
  router.invalidateOperationalQueries("ai.forecast.updated", client);
  assert.equal(client.getQueryState(["brain", "forecast"]).isInvalidated, true);
  assert.equal(
    client.getQueryState(["assistant", "labor-plan"]).isInvalidated,
    true,
  );
  assert.equal(client.getQueryState(["brain", "learning"]).isInvalidated, false);
  assert.equal(client.getQueryState(["brain", "profile"]).isInvalidated, false);
  assert.equal(client.getQueryState(["brain", "state"]).isInvalidated, false);
  // O bandit e materializado pelo ciclo de padroes, nao por feedback/desfecho.
  router.invalidateOperationalQueries("ai.learning.updated", client);
  assert.equal(client.getQueryState(["brain", "learning"]).isInvalidated, true);
  assert.equal(client.getQueryState(["brain", "profile"]).isInvalidated, false);
  client.clear();
});

test("tenant flag revision and reconnect reconcile a mounted observer in both directions", async () => {
  let enabled = false;
  let calls = 0;
  const client = new QueryClient();
  const queryKey = ["feature-flags", "effective", "tenant", "branch", "user"];
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: async () => {
      calls++;
      return { enabled };
    },
    staleTime: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS,
  });
  const unsubscribe = observer.subscribe(() => {});
  await tick();
  enabled = true;
  router.invalidateOperationalQueries("feature_flag.changed", client);
  await tick();
  assert.equal(observer.getCurrentResult().data.enabled, true);
  enabled = false;
  router.resyncOperationalQueries(client);
  await tick();
  assert.equal(observer.getCurrentResult().data.enabled, false);
  assert.equal(calls, 3);
  assert.ok(EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS <= 30_000);
  unsubscribe();
  client.clear();
});

test("persistent locale failure is observable on each attempt, then restoration succeeds", async () => {
  let available = false;
  let ready = null;
  const errors = [];
  const attempt = () =>
    prepareBranchLocale({
      locale: "en-US",
      load: async () => {
        if (!available)
          throw new Error("Failed to fetch dynamically imported module");
      },
      ready: (locale) => {
        ready = locale;
      },
      failed: (error) => errors.push(error),
    });
  attempt();
  await tick();
  attempt();
  await tick();
  assert.equal(ready, null);
  assert.equal(errors.length, 2);
  available = true;
  attempt();
  await tick();
  assert.equal(ready, "en-US");
});

test("old branch locale completion cannot mark the next branch ready", async () => {
  const pending = deferred();
  let ready = false;
  const cancel = prepareBranchLocale({
    locale: "en-US",
    load: () => pending.promise,
    ready: () => {
      ready = true;
    },
    failed: () => assert.fail("cancelled callback"),
  });
  cancel();
  pending.resolve();
  await tick();
  assert.equal(ready, false);
});
