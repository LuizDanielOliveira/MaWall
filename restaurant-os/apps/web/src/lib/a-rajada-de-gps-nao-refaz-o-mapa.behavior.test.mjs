import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  flush,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { createVertexCounter } from "./testing/counted-geometry.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createVirtualTimers, loadCjs } from "./testing/load-cjs.mjs";

/*
 * V3-PER02 — A RAJADA DE GPS NAO REFAZ O MAPA (Entregas V3, incremento 7).
 *
 * `courier.position` chega do portal de cada entregador; depois de uma
 * reconexao chegam dezenas no mesmo segundo. O roteiro (§18.2, Anexo A) pede
 * atualizacao PEQUENA: sem refetch do instantaneo inteiro (que traz toda a
 * geometria de rota), sem hashing/comparacao dela e sem tocar relatorio.
 *
 * O QUE SE MEDE, com o `RealtimeProvider` de verdade montado sobre um socket
 * dublado e o TanStack Query de verdade:
 *  - quantas vezes `GET /delivery/map-snapshot` sai (a consulta observada,
 *    como a Central a observa);
 *  - quantos VERTICES de rota sao lidos entre a rajada e o cache assentar
 *    (as linhas do instantaneo sao `Proxy` que contam leitura de indice: o
 *    structural sharing de um refetch compara a geometria vertice a vertice);
 *  - se `deliveries`, `runs` e `stats` do cache continuam as MESMAS
 *    referencias (nada de dinheiro, historico ou geometria foi reescrito).
 *
 * Os timers do provedor (lote de 50 ms) e da janela de GPS (250 ms) andam num
 * relogio virtual: nada aqui espera tempo de parede.
 */

const clock = createVirtualTimers();
const realWindowSetTimeout = window.setTimeout;
const realWindowClearTimeout = window.clearTimeout;

// ---- socket dublado -----------------------------------------------------------
class FakeSocket {
  constructor() {
    this.handlers = new Map();
    this.anyHandlers = [];
    this.connected = false;
    this.io = {
      engine: { transport: { name: "websocket" } },
      on() {},
      off() {},
    };
  }
  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, []);
    this.handlers.get(event).push(fn);
    return this;
  }
  off(event, fn) {
    const list = this.handlers.get(event) ?? [];
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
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
  connect() {
    this.connected = true;
    this.local("connect");
    this.local("realtime.connected");
    return this;
  }
  disconnect() {
    this.connected = false;
    return this;
  }
  /** O servidor emitiu `event` com o envelope de `realtime.service.ts`. */
  server(event, data) {
    const envelope = { event, data, emittedAt: new Date().toISOString() };
    for (const fn of [...this.anyHandlers]) fn(event, envelope);
  }
}
let socket = null;
const AUTH = Object.freeze({
  token: "session",
  user: { id: "user-1", supportSession: false },
  sessionVersion: 1,
  authorizationRevision: 1,
  revalidateAuthorization: async () => true,
});

// O MESMO TanStack que o provedor carrega (CommonJS): o contexto do
// `QueryClientProvider` e por instancia do modulo.
const { QueryClient, QueryClientProvider, QueryObserver } = createRequire(
  import.meta.url,
)("@tanstack/react-query");
const invalidation = loadCjs("realtime/delivery-query-invalidation.ts", {
  scope: { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout },
});
const { RealtimeProvider } = loadCjs("realtime/RealtimeProvider.tsx", {
  define: { "import.meta.env.DEV": "false" },
  stubs: {
    "socket.io-client": {
      io: () => {
        socket = new FakeSocket();
        return socket;
      },
    },
    // Estavel como o do app (o `revalidateAuthorization` real e memoizado):
    // um objeto novo por render reabriria o socket a cada render.
    "../auth/use-auth": { useAuth: () => AUTH },
    "../i18n": { default: { t: (key) => key } },
    "../lib/config": { config: { realtimeUrl: "https://api.mawall.test/rt" } },
    "../lib/authorization-session": { emitAuthorizationInvalidated() {} },
    "./delivery-query-invalidation": invalidation,
    "./realtime-query-router": loadCjs("realtime/realtime-query-router.ts", {
      stubs: { "./delivery-query-invalidation": invalidation },
    }),
  },
});

/** O instantaneo do perfil "pico" (250 paradas, 60 entregadores), como a Central pede. */
const SNAPSHOT = filterSnapshotForRequest(
  generateDeliverySnapshot("pico", 1),
  false,
);

/**
 * Monta o provedor e a consulta do mapa observada. A primeira resposta traz
 * as linhas de rota contadas; as seguintes, arrays novos (como o JSON da rede).
 */
async function mountCentral() {
  window.setTimeout = clock.setTimeout;
  window.clearTimeout = clock.clearTimeout;
  const vertices = createVertexCounter();
  const counts = { snapshot: 0, couriers: 0 };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const snapshotObserver = new QueryObserver(client, {
    queryKey: ["delivery", "map-snapshot", false],
    queryFn: async () => {
      counts.snapshot += 1;
      const copy = structuredClone(SNAPSHOT);
      if (counts.snapshot === 1) {
        for (const delivery of copy.deliveries) {
          delivery.routeGeometry = vertices.line(delivery.routeGeometry);
          delivery.returnGeometry = vertices.line(delivery.returnGeometry);
        }
      }
      return copy;
    },
  });
  const couriersObserver = new QueryObserver(client, {
    queryKey: ["delivery", "couriers", "manage"],
    queryFn: async () => {
      counts.couriers += 1;
      return SNAPSHOT.couriers.map(({ id, name }) => ({ id, name }));
    },
  });
  const unsubscribe = [
    snapshotObserver.subscribe(() => {}),
    couriersObserver.subscribe(() => {}),
  ];
  socket = null;
  const app = await mount(RealtimeProvider, { children: null }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  // O provedor importa o transporte sob demanda e conecta depois de 75 ms.
  await waitFor(() => socket !== null, "o provedor nao criou o socket");
  await act(async () => clock.advance(100));
  assert.ok(socket?.connected, "o socket dublado nao conectou");
  await flush();
  assert.equal(counts.snapshot, 1, "a primeira leitura do mapa");
  assert.equal(counts.couriers, 1);
  counts.snapshot = 0;
  counts.couriers = 0;
  vertices.reset();
  return {
    client,
    counts,
    vertices,
    snapshot: () => client.getQueryData(["delivery", "map-snapshot", false]),
    async settle(ms = 1_000) {
      await act(async () => clock.advance(ms));
      await flush();
      await flush();
    },
    async unmount() {
      for (const stop of unsubscribe) stop();
      await app.unmount();
      client.clear();
      window.setTimeout = realWindowSetTimeout;
      window.clearTimeout = realWindowClearTimeout;
    },
  };
}

const beat = (courierId, round, index) => ({
  courierId,
  lat: -23.56 + index * 0.0003 + round * 0.0001,
  lng: -46.65 - index * 0.0003 - round * 0.0001,
  at: new Date(Date.parse(SNAPSHOT.serverNow) + (round + 1) * 5_000).toISOString(),
});

test("V3-PER02: 40 entregadores x 3 batidas — nenhum refetch do mapa, nenhum vertice lido, so as posicoes mudam no cache", async () => {
  const view = await mountCentral();
  try {
    const before = view.snapshot();
    const moving = SNAPSHOT.couriers.slice(0, 40).map((courier) => courier.id);
    // Tres rodadas em janelas diferentes (300 ms entre elas): a rajada inteira
    // de uma reconexao, e depois as batidas seguintes.
    for (let round = 0; round < 3; round += 1) {
      await act(async () => {
        moving.forEach((id, index) =>
          socket.server("courier.position", beat(id, round, index)),
        );
      });
      await view.settle(300);
    }
    await view.settle();

    assert.equal(
      view.counts.snapshot,
      0,
      `a rajada refez o instantaneo do mapa ${view.counts.snapshot} vez(es)`,
    );
    assert.equal(
      view.vertices.reads,
      0,
      `a rajada leu ${view.vertices.reads} vertices de rota`,
    );
    const after = view.snapshot();
    assert.equal(after.deliveries, before.deliveries, "entregas reescritas");
    assert.equal(after.runs, before.runs, "corridas reescritas");
    assert.equal(after.stats, before.stats, "totais reescritos");
    assert.equal(after.intel, before.intel, "inteligencia reescrita");
    // Cada um na ULTIMA posicao dele, com o carimbo do servidor.
    moving.forEach((id, index) => {
      const courier = after.couriers.find((entry) => entry.id === id);
      const last = beat(id, 2, index);
      assert.deepEqual(courier.position, { lat: last.lat, lng: last.lng }, id);
      assert.equal(courier.lastPositionAt, last.at, id);
    });
    // Quem nao andou continua o MESMO objeto.
    for (const courier of before.couriers.slice(40)) {
      assert.equal(
        after.couriers.find((entry) => entry.id === courier.id),
        courier,
        `${courier.id} foi reescrito sem ter andado`,
      );
    }
    // A lista pequena de entregadores (sem geometria) segue coalescida: uma
    // releitura por janela, nunca uma por batida.
    assert.ok(
      view.counts.couriers <= 3,
      `a lista de entregadores foi relida ${view.counts.couriers} vezes`,
    );
  } finally {
    await view.unmount();
  }
});

test("V3-PER02: o que o ajuste nao sabe fazer volta ao refetch — carga ilegivel, entregador que o mapa nao conhece; batida velha nao regride", async () => {
  const view = await mountCentral();
  try {
    const before = view.snapshot();
    const known = before.couriers[0];

    // Batida VELHA (antes da posicao que o mapa ja tem): nada muda, nada sai.
    await act(async () =>
      socket.server("courier.position", {
        courierId: known.id,
        lat: -23.5,
        lng: -46.5,
        at: new Date(Date.parse(known.lastPositionAt) - 60_000).toISOString(),
      }),
    );
    await view.settle();
    assert.equal(view.counts.snapshot, 0, "a batida velha refez o mapa");
    assert.equal(view.snapshot().couriers[0], known, "a batida velha regrediu a posicao");

    // Carga ilegivel: o painel nao sabe o que mudou e pergunta ao servidor.
    await act(async () =>
      socket.server("courier.position", {
        courierId: known.id,
        lat: "norte",
        lng: -46.5,
        at: "agora",
      }),
    );
    await view.settle();
    assert.equal(view.counts.snapshot, 1, "carga ilegivel: um refetch");

    // Entregador que o instantaneo nao traz: o mapa precisa da linha dele.
    await act(async () =>
      socket.server("courier.position", {
        courierId: "courier-novo",
        lat: -23.56,
        lng: -46.65,
        at: new Date().toISOString(),
      }),
    );
    await view.settle();
    assert.equal(view.counts.snapshot, 2, "entregador desconhecido: um refetch");
  } finally {
    await view.unmount();
  }
});

/*
 * O POLL QUE SAIU ANTES DO AJUSTE NAO DESFAZ O AJUSTE.
 *
 * Com a posicao vindo do evento, o poll de reconciliacao (30 s) que saiu do
 * servidor ANTES da batida pode chegar DEPOIS dela. Sem guarda, ele poria o
 * entregador de volta no ponto de 30 s atras ate a batida seguinte. A regra e
 * a mesma de `monotonicSnapshot` para corridas e paradas: o carimbo do
 * servidor (`lastPositionAt`) so sobe; empate ou carimbo ilegivel, vale o que
 * chegou — e e assim que a posicao que envelheceu (o servidor manda `null`)
 * sai do mapa.
 */
test("V3-PER02: o instantaneo mais velho que a batida nao regride a posicao; o do mesmo carimbo ou mais novo vale", () => {
  const { monotonicSnapshot } = loadCjs(
    "components/delivery/snapshot-monotonic.ts",
  );
  const base = structuredClone(SNAPSHOT);
  const [ana, bruno] = base.couriers;
  const t0 = Date.parse(ana.lastPositionAt);
  const newer = new Date(t0 + 30_000).toISOString();
  const patched = {
    ...base,
    couriers: base.couriers.map((courier) =>
      courier.id === ana.id
        ? {
            ...courier,
            position: { lat: -23.5, lng: -46.5 },
            lastPositionAt: newer,
            lastSeenAt: newer,
          }
        : courier,
    ),
  };
  // O poll saiu antes da batida: traz a posicao anterior de Ana.
  const late = structuredClone(base);
  const merged = monotonicSnapshot(patched, late);
  const anaMerged = merged.couriers.find((courier) => courier.id === ana.id);
  assert.deepEqual(
    anaMerged.position,
    { lat: -23.5, lng: -46.5 },
    "o poll atrasado regrediu a posicao de quem ja tinha batida mais nova",
  );
  assert.equal(anaMerged.lastPositionAt, newer);
  // O resto do que chegou vale: o outro entregador e as entregas sao do poll.
  assert.equal(
    merged.couriers.find((courier) => courier.id === bruno.id),
    late.couriers.find((courier) => courier.id === bruno.id),
  );
  assert.equal(merged.deliveries, late.deliveries);

  // O servidor ja viu a batida e ela envelheceu: mesmo carimbo, sem posicao.
  const aged = structuredClone(base);
  aged.couriers[0] = { ...aged.couriers[0], position: null, lastPositionAt: newer };
  const agedMerged = monotonicSnapshot(patched, aged);
  assert.equal(agedMerged.couriers[0].position, null, "a posicao velha ficou no mapa");
  // Nada a manter: o proprio objeto que chegou.
  assert.equal(monotonicSnapshot(base, late), late);
});
