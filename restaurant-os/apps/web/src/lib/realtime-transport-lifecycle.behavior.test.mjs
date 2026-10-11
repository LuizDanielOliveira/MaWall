import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, flush, mount } from "./test-support/component-harness.mjs";
import { createVirtualTimers, loadCjs } from "./testing/load-cjs.mjs";

/*
 * O TRANSPORTE DO TEMPO REAL SO EXISTE COM SESSAO, E SAI LIMPO — executado
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `realtime-loading-contract.test.mjs` procurava no texto do
 * `RealtimeProvider` a ordem entre `if (!socketAllowed)` e o
 * `await import("socket.io-client")`, o `if (cancelled)` depois do import, o
 * `setTimeout(flushInvalidations, 50)`, o `1_000 - elapsed` e o
 * `connectionNeedsResync`. Aqui o provedor real roda sobre um socket dublado,
 * com relogio virtual: sem sessao (ou em sessao de suporte) o transporte nem
 * e criado; sair com o import em voo nao cria socket, e sair antes do
 * `connect` nao conecta e desliga o que ja existia; uma rajada de eventos
 * vira UMA invalidacao a cada 50 ms e o contexto re-renderiza no maximo uma
 * vez por segundo; e so a volta depois de uma queda ressincroniza o
 * operacional — a primeira conexao, nao.
 */
const clock = createVirtualTimers();
const BASE = Date.parse("2026-10-11T12:00:00.000Z");
class VirtualDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(BASE + clock.now);
    else super(...args);
  }
  static now() {
    return BASE + clock.now;
  }
}

class FakeSocket {
  constructor() {
    this.handlers = new Map();
    this.ioHandlers = new Map();
    this.anyHandlers = [];
    this.connected = false;
    this.disconnects = 0;
    this.connects = 0;
    const socket = this;
    this.io = {
      engine: { transport: { name: "websocket" } },
      on(event, fn) {
        socket.ioHandlers.set(event, [
          ...(socket.ioHandlers.get(event) ?? []),
          fn,
        ]);
      },
      off(event, fn) {
        socket.ioHandlers.set(
          event,
          (socket.ioHandlers.get(event) ?? []).filter((entry) => entry !== fn),
        );
      },
    };
  }
  on(event, fn) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  off(event, fn) {
    this.handlers.set(
      event,
      (this.handlers.get(event) ?? []).filter((entry) => entry !== fn),
    );
    return this;
  }
  onAny(fn) {
    this.anyHandlers.push(fn);
    return this;
  }
  offAny(fn) {
    this.anyHandlers = this.anyHandlers.filter((entry) => entry !== fn);
    return this;
  }
  local(event, ...args) {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
  }
  ioLocal(event) {
    for (const fn of [...(this.ioHandlers.get(event) ?? [])]) fn();
  }
  listenerCount() {
    return (
      [...this.handlers.values()].reduce(
        (total, list) => total + list.length,
        0,
      ) + this.anyHandlers.length
    );
  }
  connect() {
    this.connects += 1;
    this.connected = true;
    this.local("connect");
    this.local("realtime.connected");
    return this;
  }
  disconnect() {
    this.disconnects += 1;
    this.connected = false;
    return this;
  }
  server(event) {
    const envelope = {
      event,
      data: {},
      emittedAt: new VirtualDate().toISOString(),
    };
    for (const fn of [...this.anyHandlers]) fn(event, envelope);
  }
}

const sockets = [];
const routed = { invalidations: [], resyncs: 0 };
const revalidateAuthorization = async () => true;
let auth;
const signedIn = (user = { id: "user-1", supportSession: false }) => ({
  token: "session",
  user,
  sessionVersion: 1,
  authorizationRevision: 1,
  revalidateAuthorization,
});

const { QueryClient, QueryClientProvider } = createRequire(import.meta.url)(
  "@tanstack/react-query",
);
const { createRoot } = createRequire(import.meta.url)("react-dom/client");
const realtimeContext = loadCjs("realtime/use-realtime.ts");
const { RealtimeProvider } = loadCjs("realtime/RealtimeProvider.tsx", {
  define: { "import.meta.env.DEV": "false" },
  scope: { Date: VirtualDate },
  stubs: {
    "socket.io-client": {
      io: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    },
    "../auth/use-auth": { useAuth: () => auth },
    "./use-realtime": realtimeContext,
    "../i18n": { default: { t: (key) => key } },
    "../lib/config": { config: { realtimeUrl: "https://api.mawall.test/rt" } },
    "../lib/authorization-session": { emitAuthorizationInvalidated() {} },
    "./delivery-query-invalidation": { patchCourierPosition: () => false },
    "./realtime-query-router": {
      invalidateOperationalQueries: (names) =>
        routed.invalidations.push([...names]),
      resyncOperationalQueries: () => {
        routed.resyncs += 1;
      },
    },
  },
});

let renders = 0;
function Consumer() {
  React.useContext(realtimeContext.RealtimeContext);
  renders += 1;
  return null;
}

const realTimers = { set: window.setTimeout, clear: window.clearTimeout };
function begin(nextAuth) {
  window.setTimeout = clock.setTimeout;
  window.clearTimeout = clock.clearTimeout;
  sockets.length = 0;
  routed.invalidations.length = 0;
  routed.resyncs = 0;
  renders = 0;
  auth = nextAuth;
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}
function end(client) {
  window.setTimeout = realTimers.set;
  window.clearTimeout = realTimers.clear;
  client.clear();
}
async function open(nextAuth) {
  const client = begin(nextAuth);
  const view = await mount(
    RealtimeProvider,
    { children: React.createElement(Consumer) },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    view,
    client,
    async advance(ms) {
      await act(async () => clock.advance(ms));
      await flush();
    },
    async close() {
      await view.unmount();
      end(client);
    },
  };
}

test("sem sessao, ou em sessao de suporte, o transporte nem e criado", async () => {
  for (const nextAuth of [
    { ...signedIn(), token: null, user: null },
    signedIn({ id: "support-1", supportSession: true }),
  ]) {
    const env = await open(nextAuth);
    try {
      await env.advance(200);
      assert.equal(sockets.length, 0);
    } finally {
      await env.close();
    }
  }
  const env = await open(signedIn());
  try {
    assert.equal(sockets.length, 1, "com sessao o transporte e carregado");
    assert.equal(sockets[0].connected, false, "e so conecta depois de 75 ms");
    await env.advance(80);
    assert.equal(sockets[0].connected, true);
  } finally {
    await env.close();
  }
});

test("sair com o import do transporte em voo nao cria socket nenhum", async () => {
  const client = begin(signedIn());
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    // Render e logout no mesmo tique: o import ainda nao voltou.
    act(() => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(RealtimeProvider, { children: null }),
        ),
      );
    });
    act(() => root.unmount());
    await flush();
    await flush();
    clock.advance(200);
    assert.equal(sockets.length, 0);
  } finally {
    container.remove();
    end(client);
  }
});

test("sair depois de criar e antes de conectar: nao conecta, desliga e solta os ouvintes", async () => {
  const env = await open(signedIn());
  const [socket] = sockets;
  assert.ok(socket.listenerCount() > 0);
  await env.view.unmount();
  try {
    clock.advance(200);
    assert.equal(socket.connects, 0, "o connect agendado morreu com a sessao");
    assert.ok(socket.disconnects >= 1);
    assert.equal(socket.listenerCount(), 0);
  } finally {
    end(env.client);
  }
});

test("rajada de eventos: uma invalidacao a cada 50 ms, e o contexto re-renderiza no maximo uma vez por segundo", async () => {
  const env = await open(signedIn());
  try {
    await env.advance(80);
    const [socket] = sockets;
    await env.advance(2_000);
    const before = renders;
    await act(async () => {
      socket.server("order.created");
      clock.advance(10);
      socket.server("order.updated");
      clock.advance(10);
      socket.server("order.created");
    });
    assert.deepEqual(routed.invalidations, [], "nada antes da janela de 50 ms");
    await env.advance(30);
    assert.deepEqual(routed.invalidations, [
      ["order.created", "order.updated"],
    ]);
    // O primeiro evento depois de 1 s pinta na hora; os seguintes esperam a
    // janela de 1 s, e chegam juntos numa pintura so.
    assert.equal(renders - before, 1);
    await env.advance(900);
    assert.equal(renders - before, 1);
    await env.advance(100);
    assert.equal(renders - before, 2);
  } finally {
    await env.close();
  }
});

test("so a volta depois de uma queda ressincroniza o operacional", async () => {
  const env = await open(signedIn());
  try {
    await env.advance(80);
    const [socket] = sockets;
    assert.equal(routed.resyncs, 0, "a primeira conexao nao e reconexao");
    await act(async () => {
      socket.local("disconnect", "transport close");
    });
    await act(async () => {
      socket.local("realtime.connected");
    });
    assert.equal(
      routed.resyncs,
      1,
      "eventos perdidos na queda: o HTTP volta a ser a verdade",
    );
    await act(async () => {
      socket.ioLocal("reconnect_attempt");
      socket.local("realtime.connected");
    });
    assert.equal(
      routed.resyncs,
      2,
      "tentativa de reconexao tambem marca a ressincronizacao",
    );
    await act(async () => {
      socket.local("realtime.connected");
    });
    assert.equal(
      routed.resyncs,
      2,
      "confirmacao repetida sem queda nao refaz nada",
    );
  } finally {
    await env.close();
  }
});
