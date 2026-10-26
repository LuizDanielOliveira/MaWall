import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";
import { withServerProgress } from "./testing/server-runs.mjs";

/*
 * A DOCA SE RECONSTROI DO SERVIDOR (27/09/2026) — os cenarios do roteiro de
 * Entregas V2 que a matriz de rastreabilidade (§2) deixava sem teste nomeado:
 *
 *  - A08: F5, reconexao e outro tablet: mesmo estado e o MESMO relogio,
 *    reconstruidos do `serverNow` (e nao do relogio do aparelho);
 *  - A11: dois tablets observando convergem apos a mesma acao do portal;
 *  - A12: evento fora de ordem nao regride o estado terminal; lacuna (evento
 *    perdido) e recuperada pelo poll;
 *  - C04: endereco alterado com a previa de rota aberta nao aplica rota velha;
 *  - M09 (ficha): GPS fresco -> velho -> novo, um entregador so;
 *  - M11: cartao saindo durante o toque nao deixa alvo fantasma;
 *  - U13: no estreito, inspetor e folha nao escondem o CTA sem devolver o
 *    foco, e nunca ha dois dialogos modais.
 *
 * O `RoutesDeliveries.tsx` real, com jsdom, i18n pt-BR real e a API stubada
 * (o mesmo duble por Proxy de `delivery-run-dock.behavior.test.mjs`). Cada
 * titulo nomeia o ID do roteiro que o caso prova PELO CONTEUDO.
 */

registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__deliveryApi(method, args) });",
    "/ui/components/index.ts":
      "export function useToast() { return { push() {}, success() {}, danger(message) { globalThis.__toasts?.push(message); }, info() {} }; }",
    "/app/use-effective-feature-flags.ts":
      "export function useEffectiveFeatureFlags() { return {}; }",
    "/lib/effective-feature-flags.js":
      "export function releaseCapabilityQueryPolicy() { return 'unavailable'; }",
    "/components/delivery/CourierOperationsModal.tsx":
      "export function CourierOperationsModal() { return null; }",
    "/components/delivery/IfoodDriverModal.tsx":
      "export function IfoodDriverModal() { return null; }",
    // O motor do mapa e dublado: cada doca grava as props que ele recebeu
    // na PROPRIA superficie (dois tablets na mesma pagina de teste).
    "/components/delivery/MapboxDeliveryMap.tsx": `
      import React from 'react';
      export const MapboxDeliveryMap = React.forwardRef(function Map(props, ref) {
        const surface = React.useRef(null);
        globalThis.__deliveryMapProps = props;
        React.useLayoutEffect(() => { if (surface.current) surface.current.__mapProps = props; });
        React.useImperativeHandle(ref, () => ({ recenter() {} }));
        return React.createElement('div', { className: 'map-test-surface', ref: surface });
      });`,
  },
});

const React = await import("react");
/*
 * O TanStack decide `isServer` (sem `window` global) NA CARGA do modulo, e
 * com ele desliga o `refetchInterval` — o poll da doca nem existiria aqui.
 * A12 prova a lacuna recuperada pelo poll DE VERDADE, entao o modulo carrega
 * com uma janela de boot (cada teste instala a sua depois).
 */
const bootWindow = new JSDOM("", { url: "https://mawall.test/" }).window;
globalThis.window = bootWindow;
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
delete globalThis.window;
bootWindow.close();
const { RoutesDeliveries } =
  await import("../components/delivery/RoutesDeliveries.tsx");
const { invalidateOperationalQueries, resyncOperationalQueries } =
  await import("../realtime/realtime-query-router.ts");
const { monotonicSnapshot } =
  await import("../components/delivery/snapshot-monotonic.ts");
const { cumulative, movementPath, movementStart, planRuns, pointAt } =
  await import("../components/delivery/geo-sim.ts");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();

const TOKEN = "test-session";
const ALL_PERMISSIONS = [
  "delivery.view",
  "delivery.deliver",
  "delivery.return",
  "delivery.dispatch",
];
const RUN_A = "run_01HAAAAAAAAAAA";
const RUN_B = "run_01HBBBBBBBBBBB";
const RUN_C = "run_01HCCCCCCCCCCC";
/** O relogio do SERVIDOR no instantaneo (`serverNow`). */
const X = Date.now();
const iso = (minutesAgo) => new Date(X - minutesAgo * 60_000).toISOString();
const ORIGIN = { lat: -23.5, lng: -47.4 };
const P1 = [-47.41, -23.51];
const P2 = [-47.43, -23.52];
const P3 = [-47.38, -23.49];
const P4 = [-47.39, -23.53];
const text = (element) =>
  (element?.textContent ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();

function stop(over = {}) {
  return {
    id: "s1",
    version: 1,
    code: "1001",
    customerName: "Cliente Um",
    phone: null,
    addressLine: "Rua Um, 10",
    neighborhood: "Centro",
    lat: P1[1],
    lng: P1[0],
    items: [{ name: "Marmita", qty: 1 }],
    totalCents: 8000,
    status: "DISPATCHED",
    courierId: "courier-a",
    courierName: "Ana",
    placedAt: iso(40),
    dispatchedAt: iso(12),
    deliveredAt: null,
    settledAt: null,
    returnedAt: null,
    arrivedAt: null,
    routeSeq: 1,
    routeGeometry: null,
    routeDurationSec: null,
    returnGeometry: null,
    returnRouteDurationSec: null,
    returnLate: false,
    paymentStatus: "PAID_AT_DOOR",
    paymentMethod: "CASH",
    changeCents: 0,
    deadlineAt: null,
    distanceMeters: 1500,
    etaMinutes: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    returnDueAt: null,
    runId: RUN_A,
    courierDeclaredPaymentMethod: null,
    courierDeclaredTenderedCents: null,
    courierDeclaredAt: null,
    bill: { totalCents: 8000, paidCents: 0, remainingCents: 8000 },
    ...over,
  };
}

function courier(over = {}) {
  return {
    id: "courier-a",
    name: "Ana",
    phone: null,
    vehicle: "MOTO",
    plate: null,
    document: null,
    notes: null,
    photoUrl: null,
    isActive: true,
    status: "ON_ROUTE",
    activeCount: 2,
    position: null,
    lastPositionAt: null,
    ...over,
  };
}

function collect(over = {}) {
  return {
    eligible: false,
    blockers: [{ code: "STOP_PENDING", deliveryId: "s2", message: "na rua" }],
    expectedCashCents: 12500,
    cashSalesCents: 12500,
    changeFundCents: 0,
    electronic: [],
    prepaidCents: 0,
    alreadySettledCents: 0,
    unknown: [],
    summaryVersion: "sv-aaaaaaaa",
    ...over,
  };
}

function run(over = {}) {
  return {
    id: RUN_A,
    legacy: false,
    version: 3,
    courierId: "courier-a",
    dispatchedAt: iso(12),
    stopIds: ["s1", "s2"],
    changeFundCents: 0,
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    phase: "ON_ROUTE",
    collect: collect(),
    ...over,
  };
}

/*
 * A OPERACAO: Ana na perna 1001 -> 1002 (a 1001 foi entregue ha 3 min, a
 * perna de 10 min comecou no fato); Bruno a caminho da 1003 (saiu ha 8 min
 * para 15); Carla na loja, relatou a volta, esperando o recolhimento.
 */
/*
 * Desde o 5.4 (Entregas V3) `runs[]` traz a referencia operacional do
 * servidor (`progress`), e a moto so anda na perna que ele autoriza. O
 * instantaneo daqui ganha o `progress` pela MESMA funcao do servidor, e as
 * paradas na rua dizem a fonte da perna como o servidor diz (`osrm`).
 */
function snapshot() {
  return withServerProgress(operacao());
}
function operacao() {
  return {
    serverNow: new Date(X).toISOString(),
    liveTraffic: false,
    mapboxToken: "public-fixture-token",
    origin: { ...ORIGIN, name: "Matriz", addressLabel: "Rua da loja" },
    deliveryConfig: { zones: [], maxKm: 10 },
    couriers: [
      courier(),
      courier({ id: "courier-b", name: "Bruno", activeCount: 1 }),
      courier({
        id: "courier-c",
        name: "Carla",
        vehicle: "BIKE",
        activeCount: 1,
      }),
    ],
    deliveries: [
      stop({
        status: "DELIVERED",
        deliveredAt: iso(3),
        arrivedAt: iso(4),
        courierReportedDeliveredAt: iso(3),
        routeGeometry: [[ORIGIN.lng, ORIGIN.lat], P1],
        routeDurationSec: 540,
        etaMinutes: 9,
        version: 2,
        courierDeclaredPaymentMethod: "CASH",
        courierDeclaredTenderedCents: 8000,
        courierDeclaredAt: iso(3),
        bill: { totalCents: 8000, paidCents: 8000, remainingCents: 0 },
      }),
      stop({
        id: "s2",
        code: "1002",
        customerName: "Cliente Dois",
        addressLine: "Rua Dois, 20",
        lat: P2[1],
        lng: P2[0],
        routeSeq: 2,
        totalCents: 4500,
        routeGeometry: [P1, P2],
        routeDurationSec: 600,
        routeSource: "osrm",
        etaMinutes: 19,
        returnGeometry: [P2, [ORIGIN.lng, ORIGIN.lat]],
        returnRouteDurationSec: 720,
        returnRouteSource: "osrm",
        bill: { totalCents: 4500, paidCents: 0, remainingCents: 4500 },
      }),
      stop({
        id: "s3",
        code: "1003",
        customerName: "Cliente Tres",
        addressLine: "Rua Tres, 30",
        lat: P3[1],
        lng: P3[0],
        courierId: "courier-b",
        courierName: "Bruno",
        dispatchedAt: iso(8),
        totalCents: 4500,
        routeGeometry: [[ORIGIN.lng, ORIGIN.lat], P3],
        routeDurationSec: 900,
        routeSource: "osrm",
        etaMinutes: 15,
        returnGeometry: [P3, [ORIGIN.lng, ORIGIN.lat]],
        returnRouteDurationSec: 900,
        returnRouteSource: "osrm",
        runId: RUN_B,
        bill: { totalCents: 4500, paidCents: 0, remainingCents: 4500 },
      }),
      stop({
        id: "s4",
        code: "1004",
        customerName: "Cliente Quatro",
        addressLine: "Rua Quatro, 40",
        lat: P4[1],
        lng: P4[0],
        status: "DELIVERED",
        courierId: "courier-c",
        courierName: "Carla",
        dispatchedAt: iso(40),
        deliveredAt: iso(15),
        courierReportedDeliveredAt: iso(15),
        courierReportedReturnAt: iso(1),
        returnDueAt: iso(2),
        paymentStatus: "PREPAID",
        paymentMethod: "PIX_ONLINE",
        totalCents: 6000,
        runId: RUN_C,
        bill: { totalCents: 6000, paidCents: 6000, remainingCents: 0 },
      }),
    ],
    stats: {
      pending: 0,
      assigned: 0,
      dispatched: 2,
      deliveredToday: 2,
      awaitingSettlement: 0,
      awaitingReturn: 1,
      awaitingReturnLate: 0,
      pendingValueCents: 0,
      avgTicketCents: 5500,
      feesTodayCents: 0,
    },
    intel: { batches: [], routes: [], late: [] },
    runs: [
      run(),
      run({
        id: RUN_B,
        version: 1,
        courierId: "courier-b",
        dispatchedAt: iso(8),
        stopIds: ["s3"],
        collect: collect({
          blockers: [
            { code: "STOP_PENDING", deliveryId: "s3", message: "na rua" },
          ],
          expectedCashCents: 4500,
          cashSalesCents: 4500,
          summaryVersion: "sv-bbbbbbbb",
        }),
      }),
      run({
        id: RUN_C,
        version: 2,
        courierId: "courier-c",
        dispatchedAt: iso(40),
        stopIds: ["s4"],
        returnDueAt: iso(2),
        courierReportedReturnAt: iso(1),
        phase: "AT_STORE",
        collect: collect({
          eligible: true,
          blockers: [],
          expectedCashCents: 0,
          cashSalesCents: 0,
          prepaidCents: 6000,
          summaryVersion: "sv-cccccccc",
        }),
      }),
    ],
  };
}

/** O portal registrou "Entreguei" na 1003: a corrida de Bruno volta. */
function afterPortalDelivered(base = snapshot()) {
  return withServerProgress({
    ...base,
    deliveries: base.deliveries.map((delivery) =>
      delivery.id === "s3"
        ? {
            ...delivery,
            version: 2,
            status: "DELIVERED",
            deliveredAt: iso(0),
            arrivedAt: iso(1),
            courierReportedDeliveredAt: iso(0),
            returnDueAt: iso(-15),
          }
        : delivery,
    ),
    runs: base.runs.map((entry) =>
      entry.id === RUN_B
        ? {
            ...entry,
            version: 2,
            phase: "RETURNING",
            returnDueAt: iso(-15),
            collect: {
              ...entry.collect,
              eligible: true,
              blockers: [],
              summaryVersion: "sv-bbbbbbb2",
            },
          }
        : entry,
    ),
  });
}

/**
 * Monta N docas (N tablets) na mesma pagina, cada uma com o PROPRIO
 * QueryClient, contra o mesmo servidor (`server.data`). `skewMs` desloca o
 * relogio LOCAL do aparelho (Date.now); o servidor continua dizendo `X`.
 */
async function mount(t, options = {}) {
  const {
    permissions = ALL_PERMISSIONS,
    tablets = 1,
    server = { data: snapshot() },
    handlers = {},
    skewMs = 0,
  } = options;
  const dom = new JSDOM(
    Array.from(
      { length: tablets },
      (_, i) => `<div id="root-${i}"></div>`,
    ).join(""),
    { url: "https://mawall.test/app/delivery", pretendToBeVisual: true },
  );
  const calls = [];
  // O viewport ESTREITO (a doca vira folha inferior) e movimento reduzido.
  dom.window.matchMedia = (query) => ({
    matches: query.includes("max-width") || query.includes("reduced-motion"),
    addEventListener() {},
    removeEventListener() {},
  });
  const rect = (left, top, width, height) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {},
  });
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList.contains("rd-page")) return rect(0, 0, 390, 700);
    if (this.classList.contains("rd-panel")) return rect(0, 200, 390, 500);
    if (this.classList.contains("rd-dock-scroll"))
      return rect(0, 340, 390, 240);
    if (this.dataset.deliveryId || this.dataset.runId)
      return rect(12, 610, 360, 90);
    return rect(0, 0, 0, 0);
  };
  dom.window.HTMLElement.prototype.scrollTo = function (value) {
    this.scrollTop = value?.top ?? 0;
  };
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  /*
   * O POLL DA DOCA: o `refetchInterval` do TanStack arma `setInterval` global.
   * O teste guarda os de 30 s (realtime ativo) para dispara-los na hora — a
   * lacuna de A12 e recuperada pelo poll DE VERDADE, nao por um refetch
   * pedido pelo teste.
   */
  const polls = new Map();
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const realNow = Date.now;
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    CSS: { escape: (value) => String(value).replaceAll('"', '\\"') },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
    __deliveryMapProps: null,
    __toasts: [],
    __deliveryApi: async (method, args) => {
      calls.push({ method, args });
      const handler = handlers[method];
      if (handler) return handler(...args);
      if (method === "deliveryMapSnapshot") return structuredClone(server.data);
      throw new Error(`chamada de API inesperada no teste: ${method}`);
    },
    setInterval: (callback, ms, ...rest) => {
      const id = realSetInterval(callback, ms, ...rest);
      if (ms === 30_000) polls.set(id, callback);
      return id;
    },
    clearInterval: (id) => {
      polls.delete(id);
      return realClearInterval(id);
    },
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  // O relogio LOCAL do aparelho: deslocado por `skewMs` (F5 mais tarde, ou
  // um tablet com o relogio adiantado). O servidor nao muda.
  Date.now = () => realNow.call(Date) + skewMs;
  const { createRoot } = await import("react-dom/client");
  const docks = [];
  for (let i = 0; i < tablets; i += 1) {
    const container = dom.window.document.getElementById(`root-${i}`);
    // `gcTime: 0` tambem nas mutacoes: sem `isServer` o TanStack guardaria a
    // mutacao por 5 min num timer que prenderia o processo do teste.
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false, gcTime: 0 },
      },
    });
    const root = createRoot(container);
    docks.push({
      client,
      root,
      container,
      $: (selector) => container.querySelector(selector),
      $$: (selector) => [...container.querySelectorAll(selector)],
      mapProps: () => container.querySelector(".map-test-surface")?.__mapProps,
    });
  }
  /*
   * A DESMONTAGEM COMPLETA, uma vez so: `close()` permite montar o segundo
   * aparelho no mesmo teste (A08) com o primeiro ja desfeito — os `after`
   * rodam na ordem de registro, e o primeiro restauraria os globais antes de
   * o segundo desmontar.
   */
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    for (const dock of docks) {
      await React.act(async () => dock.root.unmount());
      dock.client.clear();
    }
    Date.now = realNow;
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
  t.after(close);
  const wait = (ms) =>
    React.act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const flush = () => wait(35);
  for (const dock of docks) {
    await React.act(async () =>
      dock.root.render(
        React.createElement(
          QueryClientProvider,
          { client: dock.client },
          React.createElement(RoutesDeliveries, {
            token: TOKEN,
            permissions,
            realtimeActive: true,
          }),
        ),
      ),
    );
  }
  await flush();
  await flush();
  const document = dom.window.document;
  const view = {
    document,
    window: dom.window,
    server,
    handlers,
    calls,
    docks,
    dock: docks[0],
    flush,
    wait,
    close,
    $: (selector) => document.querySelector(selector),
    $$: (selector) => [...document.querySelectorAll(selector)],
    click: async (element) => {
      assert.ok(element, "alvo de interacao ausente");
      await React.act(async () => element.click());
      await flush();
      await flush();
    },
    key: async (element, key) => {
      assert.ok(element, "alvo do teclado ausente");
      await React.act(async () =>
        element.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { key, bubbles: true }),
        ),
      );
      await flush();
    },
    tab: async (dock, tone) => {
      await view.click(dock.$(`.rd-tab[data-tone="${tone}"]`));
    },
    /** O poll de 30 s de cada doca, disparado agora. */
    poll: async () => {
      assert.ok(polls.size > 0, "a doca nao armou o poll de 30 s");
      await React.act(async () => {
        for (const callback of [...polls.values()]) callback();
      });
      await flush();
      await flush();
    },
    snapshotCalls: () =>
      calls.filter((call) => call.method === "deliveryMapSnapshot").length,
    mutations: () =>
      calls.filter(
        (call) =>
          ![
            "deliveryMapSnapshot",
            "deliveryRun",
            "deliveryRunReceipt",
            "deliveryRouteOptions",
          ].includes(call.method),
      ),
  };
  return view;
}

/** O que um tablet mostra, lido da tela: vistas, cartoes, fases e textos. */
function dockState(dock) {
  const tabs = Object.fromEntries(
    dock
      .$$(".rd-tab")
      .map((tab) => [tab.dataset.tone, tab.getAttribute("aria-label")]),
  );
  const cards = dock.$$(".rd-run-card").map((card) => ({
    run: card.dataset.runId,
    view: card.dataset.view,
    phase: text(card.querySelector(".rd-run-phase")),
    progress: text(card.querySelector(".rd-run-progress")),
    ago: text(card.querySelector(".rd-run-ago")),
    next: text(card.querySelector(".rd-run-next")),
    line: [...card.querySelectorAll(".rd-runline-node[data-stop-id]")].map(
      (node) => `${node.dataset.stopId}:${node.dataset.state}`,
    ),
  }));
  return { tabs, cards };
}

/**
 * A PERNA E A POSICAO SIMULADA de cada moto, pela MESMA conta dos dois
 * motores (`MapboxDeliveryMap`/`LeafletDeliveryMap`: `Date.now() +
 * clockOffset`, `movementStart`, `pointAt`), a partir das props que a doca
 * entregou ao mapa. O relogio e o do servidor reconstruido pelo offset.
 */
function simulatedFleet(props) {
  const serverClock = Date.now() + props.clockOffsetMs;
  const plan = planRuns(props.deliveries, props.origin, props.runs);
  const fleet = {};
  for (const delivery of props.deliveries) {
    const placed = plan.byDelivery.get(delivery.id);
    const movement = placed ? movementStart(delivery, placed.stop) : null;
    if (!movement) continue;
    const path = movementPath(movement, placed.stop).map(([lng, lat]) => [
      lat,
      lng,
    ]);
    const { cum, total } = cumulative(path);
    const elapsed =
      ((serverClock - Date.parse(movement.startedAt)) / 1000) * props.simSpeed;
    const frac = Math.max(0, Math.min(1, elapsed / movement.durationSec));
    const { pos } = pointAt(path, cum, frac * total);
    fleet[delivery.courierId] = {
      stop: delivery.id,
      returning: movement.returning,
      frac: Number(frac.toFixed(4)),
      lat: Number(pos[0].toFixed(6)),
      lng: Number(pos[1].toFixed(6)),
    };
  }
  return { serverClock, fleet };
}

/** Mesma perna e mesma posicao, a menos de 2 s de tempo real de teste. */
function assertSameFleet(actual, expected) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const [courierId, moto] of Object.entries(expected)) {
    const other = actual[courierId];
    assert.equal(other.stop, moto.stop, `${courierId}: outra perna`);
    assert.equal(
      other.returning,
      moto.returning,
      `${courierId}: outro sentido`,
    );
    assert.ok(
      Math.abs(other.frac - moto.frac) < 0.005,
      `${courierId}: ${other.frac} != ${moto.frac}`,
    );
    assert.ok(
      Math.abs(other.lat - moto.lat) < 1e-4 &&
        Math.abs(other.lng - moto.lng) < 1e-4,
    );
  }
}

/* ------------------------------------------------------------------------ */
/* A08 — F5, reconexao, outro tablet                                         */
/* ------------------------------------------------------------------------ */

test("A08 (roteiro): F5 7 min depois / tablet com relogio adiantado, MESMO instantaneo — mesma corrida, fase, perna e posicao simulada, do `serverNow` e nao do relogio local", async (t) => {
  const server = { data: snapshot() };
  // Primeiro aparelho: relogio local certo.
  const first = await mount(t, { server });
  await first.tab(first.dock, "dispatched");
  const before = dockState(first.dock);
  const propsBefore = first.dock.mapProps();
  const simBefore = simulatedFleet(propsBefore);
  assert.ok(
    Math.abs(simBefore.serverClock - X) < 2_000,
    "o relogio do mapa e o do servidor",
  );
  assert.deepEqual(
    before.cards.map((card) => card.run),
    [RUN_A, RUN_B],
  );
  // O que o operador le: Ana saiu ha 12 min, esta indo para a 1002.
  assert.equal(before.cards[0].ago, "saiu há 12 min");
  assert.equal(before.cards[0].next, "Próxima parada: 1002 · Cliente Dois");
  assert.deepEqual(before.cards[0].line, ["s1:done", "s2:lead"]);
  // A moto de Ana esta na perna 1001 -> 1002, 3 min de 10: 30 %.
  assert.equal(simBefore.fleet["courier-a"].stop, "s2");
  assert.equal(simBefore.fleet["courier-a"].returning, false);
  assert.ok(Math.abs(simBefore.fleet["courier-a"].frac - 0.3) < 0.01);
  await first.close();

  // F5 SETE MINUTOS DEPOIS (ou outro tablet com o relogio sete minutos a
  // frente) recebendo o MESMO instantaneo: nada anda, porque o servidor nao
  // disse que o tempo andou.
  const second = await mount(t, { server, skewMs: 7 * 60_000 });
  await second.tab(second.dock, "dispatched");
  const after = dockState(second.dock);
  const propsAfter = second.dock.mapProps();
  const simAfter = simulatedFleet(propsAfter);
  assert.ok(
    Math.abs(
      propsAfter.clockOffsetMs - (propsBefore.clockOffsetMs - 7 * 60_000),
    ) < 2_000,
    "o offset absorve a diferenca do relogio local",
  );
  assert.ok(Math.abs(simAfter.serverClock - X) < 2_000);
  assert.deepEqual(after, before, "mesma corrida, mesma fase, mesmo 'saiu ha'");
  assert.equal(
    after.cards[0].ago,
    "saiu há 12 min",
    "nunca 19 min pelo relogio do tablet",
  );
  // Mesma perna e mesma posicao. A tolerancia e so o tempo REAL que passou
  // entre as duas montagens do teste (menos de 2 s); o relogio do tablet
  // teria posto Ana 7 min adiante (30 % -> 100 % da perna).
  assertSameFleet(simAfter.fleet, simBefore.fleet);

  // RECONEXAO: o socket volta e a doca refaz tudo do servidor — o mesmo
  // instantaneo continua sendo o mesmo estado.
  const callsBefore = second.snapshotCalls();
  await React.act(async () => resyncOperationalQueries(second.dock.client));
  await second.flush();
  await second.flush();
  assert.ok(
    second.snapshotCalls() > callsBefore,
    "a reconexao releu o servidor",
  );
  assert.deepEqual(dockState(second.dock), before);
  assertSameFleet(
    simulatedFleet(second.dock.mapProps()).fleet,
    simBefore.fleet,
  );
});

/* ------------------------------------------------------------------------ */
/* A11 — dois tablets                                                        */
/* ------------------------------------------------------------------------ */

test("A11 (roteiro): dois tablets (dois QueryClients) recebem o mesmo `delivery.updated` pelo roteador de realtime, refazem o instantaneo e mostram o MESMO estado", async (t) => {
  const server = { data: snapshot() };
  const view = await mount(t, { server, tablets: 2 });
  const [tabletA, tabletB] = view.docks;
  for (const dock of view.docks) await view.tab(dock, "dispatched");
  assert.deepEqual(dockState(tabletA), dockState(tabletB));
  assert.match(
    tabletA.$('.rd-tab[data-tone="dispatched"]').getAttribute("aria-label"),
    /2 corridas · 3 paradas/,
  );
  const baseline = view.snapshotCalls();

  // O portal: Bruno tocou "Entreguei" na 1003. O servidor muda e anuncia.
  server.data = afterPortalDelivered();
  await React.act(async () => {
    invalidateOperationalQueries("delivery.updated", tabletA.client);
    invalidateOperationalQueries("delivery.updated", tabletB.client);
  });
  // A janela de coalescencia (75 ms) e a resposta.
  await view.wait(120);
  await view.flush();
  assert.equal(
    view.snapshotCalls() - baseline,
    2,
    "cada tablet refez o instantaneo UMA vez",
  );
  const stateA = dockState(tabletA);
  const stateB = dockState(tabletB);
  assert.deepEqual(stateA, stateB, "os dois tablets convergiram");
  // E convergiram para o que o SERVIDOR disse: Bruno saiu de "Na rua".
  assert.deepEqual(
    stateA.cards.map((card) => card.run),
    [RUN_A],
  );
  assert.match(stateA.tabs.dispatched, /1 corrida · 2 paradas/);
  assert.match(stateA.tabs.collect, /2 corridas · 2 paradas/);
  for (const dock of view.docks) {
    await view.tab(dock, "collect");
    const bruno = dock.$(`.rd-run-card[data-run-id="${RUN_B}"]`);
    assert.ok(bruno, "a corrida de Bruno esta em Recolher nos dois");
    assert.equal(text(bruno.querySelector(".rd-run-phase")), "Voltando");
  }
  assert.deepEqual(dockState(tabletA), dockState(tabletB));
  assert.equal(view.mutations().length, 0, "observar nao comanda nada");
});

/* ------------------------------------------------------------------------ */
/* A12 — fora de ordem e lacuna                                              */
/* ------------------------------------------------------------------------ */

test("A12 (roteiro): o 'entregue' chega, depois um instantaneo velho (replica atrasada) — a parada nao volta a 'na rua'; o evento perdido e recuperado pelo poll", async (t) => {
  const server = { data: snapshot() };
  const view = await mount(t, { server });
  const dock = view.dock;
  await view.tab(dock, "dispatched");
  assert.ok(dock.$(`.rd-run-card[data-run-id="${RUN_B}"]`));

  // 1) O evento de entregue chega e a doca rele: Bruno volta.
  const delivered = afterPortalDelivered();
  server.data = delivered;
  await React.act(async () =>
    invalidateOperationalQueries("delivery.updated", dock.client),
  );
  await view.wait(120);
  await view.flush();
  assert.equal(dock.$(`.rd-run-card[data-run-id="${RUN_B}"]`), null);
  const cachedS3 = () =>
    dock.client
      .getQueryData(["delivery", "map-snapshot", false])
      .deliveries.find((delivery) => delivery.id === "s3");
  assert.equal(cachedS3().status, "DELIVERED");

  // 2) DEPOIS dele, um instantaneo VELHO (replica atrasada: a 1003 ainda na
  //    rua, versao 1) responde ao proximo poll.
  server.data = snapshot();
  await view.poll();
  assert.equal(
    dock.$(`.rd-run-card[data-run-id="${RUN_B}"]`),
    null,
    "o estado terminal nao regride: Bruno nao volta para 'Na rua'",
  );
  assert.match(
    dock.$('.rd-tab[data-tone="dispatched"]').getAttribute("aria-label"),
    /1 corrida · 2 paradas/,
  );
  assert.equal(cachedS3().status, "DELIVERED");
  assert.equal(cachedS3().version, 2);
  // A regra e a do modulo: a versao estritamente maior do cache vence.
  const merged = monotonicSnapshot(delivered, snapshot());
  assert.equal(
    merged.deliveries.find((delivery) => delivery.id === "s3").status,
    "DELIVERED",
  );
  assert.equal(merged.runs.find((entry) => entry.id === RUN_B).version, 2);

  // 3) LACUNA: Bruno toca "Voltei", mas o evento se perde (socket caido).
  //    Sem evento, a doca nao inventa nada...
  const returned = afterPortalDelivered();
  returned.runs = returned.runs.map((entry) =>
    entry.id === RUN_B
      ? { ...entry, version: 3, courierReportedReturnAt: iso(0) }
      : entry,
  );
  returned.deliveries = returned.deliveries.map((delivery) =>
    delivery.id === "s3"
      ? { ...delivery, version: 3, courierReportedReturnAt: iso(0) }
      : delivery,
  );
  server.data = returned;
  await view.tab(dock, "collect");
  const bruno = () => dock.$(`.rd-run-card[data-run-id="${RUN_B}"]`);
  assert.notEqual(
    text(bruno().querySelector(".rd-run-next")),
    "Motoboy disse que voltou",
  );
  // ...e o POLL de 30 s (o intervalo que a doca armou) recupera a lacuna.
  await view.poll();
  assert.equal(
    text(bruno().querySelector(".rd-run-next")),
    "Motoboy disse que voltou",
  );
  assert.equal(view.mutations().length, 0);
});

/* ------------------------------------------------------------------------ */
/* C04 — endereco alterado com a previa aberta                               */
/* ------------------------------------------------------------------------ */

test("C04 (roteiro): o endereco muda com a previa de rota aberta — a previa velha sai, 'Despachar' espera as opcoes do endereco novo e nunca manda o indice escolhido na velha", async (t) => {
  const server = { data: snapshot() };
  const addQueued = (data, lat, lng, version) => {
    data.deliveries.push(
      stop({
        id: "s5",
        code: "1005",
        customerName: "Cliente Cinco",
        addressLine: "Rua Cinco, 50",
        lat,
        lng,
        version,
        status: "ASSIGNED",
        courierId: "courier-d",
        courierName: "Duda",
        dispatchedAt: null,
        routeSeq: null,
        runId: null,
        paymentStatus: "PENDING",
      }),
    );
    data.couriers.push(
      courier({
        id: "courier-d",
        name: "Duda",
        status: "AVAILABLE",
        activeCount: 1,
      }),
    );
    data.stats.assigned = 1;
    return data;
  };
  server.data = addQueued(snapshot(), -23.55, -47.45, 1);
  let optionsCalls = 0;
  let releaseNew;
  const option = (index, label, lng) => ({
    index,
    label,
    geometry: [
      [ORIGIN.lng, ORIGIN.lat],
      [lng, -23.55],
    ],
    durationSec: 600 + index * 120,
    distanceMeters: 3000 + index * 400,
    source: "osrm",
    liveTraffic: false,
    congestion: "UNKNOWN",
    trafficDelaySec: null,
    deltaMinutes: index * 2,
  });
  const handlers = {
    deliveryRouteOptions: (_token, id) => {
      optionsCalls += 1;
      assert.equal(id, "s5");
      // O servidor mede loja -> o endereco ATUAL da entrega.
      const answer = (tag, lng) => ({
        deliveryId: id,
        computedAt: new Date(Date.now()).toISOString(),
        options: [
          option(0, `Rota ${tag}1`, lng),
          option(1, `Rota ${tag}2`, lng),
        ],
      });
      if (optionsCalls === 1) return answer("velha-", -47.45);
      return new Promise((resolve) => {
        releaseNew = () => resolve(answer("nova-", -47.6));
      });
    },
    deliveryDispatch: async () => ({ ok: true }),
  };
  const view = await mount(t, { server, handlers });
  const dock = view.dock;
  const trigger = dock.$('[data-delivery-id="s5"] .rd-btn-act');
  assert.ok(trigger, "a entrega atribuida oferece o planejador");
  await view.click(trigger);
  const planner = () => view.$(".rd-route-planner");
  const radios = () => [...planner().querySelectorAll('[role="radio"]')];
  const confirm = () => planner().querySelector("footer .is-primary");
  assert.deepEqual(
    radios().map((radio) => text(radio.querySelector("strong"))),
    ["Rota velha-1", "Rota velha-2"],
  );
  // O operador escolhe a segunda alternativa da previa.
  await view.click(radios()[1]);
  assert.equal(radios()[1].getAttribute("aria-checked"), "true");

  // O endereco da entrega muda no servidor com a previa aberta.
  const moved = addQueued(snapshot(), -23.55, -47.6, 2);
  server.data = moved;
  await React.act(async () =>
    dock.client.setQueriesData(
      { queryKey: ["delivery", "map-snapshot"] },
      moved,
    ),
  );
  await view.flush();
  assert.equal(optionsCalls, 2, "coordenada nova, consulta nova");
  assert.ok(planner(), "o planejador continua aberto");
  assert.equal(radios().length, 0, "a previa do endereco velho saiu da tela");
  assert.ok(
    planner().querySelector(".rd-route-loading"),
    "diz que esta calculando",
  );
  assert.equal(
    confirm().disabled,
    true,
    "nada a confirmar enquanto a previa nova nao chega",
  );
  assert.equal(
    dock.mapProps().previewGeometry,
    null,
    "o mapa nao desenha a rota velha",
  );
  await React.act(async () => confirm().click());
  assert.equal(
    view.calls.filter((call) => call.method === "deliveryDispatch").length,
    0,
    "nenhum despacho sobre a previa velha",
  );

  await React.act(async () => releaseNew());
  await view.flush();
  assert.deepEqual(
    radios().map((radio) => text(radio.querySelector("strong"))),
    ["Rota nova-1", "Rota nova-2"],
  );
  assert.equal(
    radios()[0].getAttribute("aria-checked"),
    "true",
    "a escolha feita sobre a previa velha nao passa para a nova",
  );
  await view.click(confirm());
  const dispatches = view.calls.filter(
    (call) => call.method === "deliveryDispatch",
  );
  assert.equal(dispatches.length, 1);
  assert.deepEqual(dispatches[0].args.slice(1), ["s5", 0]);
});

/* ------------------------------------------------------------------------ */
/* M09 — a ficha do entregador: fresco -> velho -> novo                      */
/* ------------------------------------------------------------------------ */

test("M09 (roteiro, ficha): GPS fresco e 'ao vivo'; velho (> 3 min, o servidor tira `position`) vira 'ultima posicao ha N min'; novo volta a 'ao vivo' — um entregador so o tempo todo", async (t) => {
  const server = { data: snapshot() };
  const view = await mount(t, { server });
  const dock = view.dock;
  const withPosition = (position, lastPositionAt) => {
    const data = snapshot();
    data.couriers = data.couriers.map((entry) =>
      entry.id === "courier-a" ? { ...entry, position, lastPositionAt } : entry,
    );
    return data;
  };
  const push = async (data) => {
    server.data = data;
    await React.act(async () =>
      dock.client.setQueriesData(
        { queryKey: ["delivery", "map-snapshot"] },
        data,
      ),
    );
    await view.flush();
  };
  const fiches = () =>
    dock
      .$$(".rd-fiches .rd-courier")
      .filter((fiche) => text(fiche.querySelector(".rd-courier-nm")) === "Ana");
  const mapCouriers = () =>
    dock.mapProps().couriers.filter((entry) => entry.id === "courier-a");

  await push(withPosition({ lat: -23.505, lng: -47.405 }, iso(0.5)));
  assert.equal(fiches().length, 1);
  assert.equal(fiches()[0].dataset.live, "", "fresca: o anel 'ao vivo'");
  assert.equal(text(fiches()[0].querySelector(".rd-courier-live")), "ao vivo");
  assert.equal(fiches()[0].querySelector(".rd-courier-stale"), null);
  assert.equal(mapCouriers().length, 1);
  assert.ok(mapCouriers()[0].position, "o mapa recebe a posicao real");

  // Passam 5 min sem batida: o servidor deixa de mandar `position` e manda
  // so a idade. A ficha diz a idade; o mapa volta a simulacao.
  await push(withPosition(null, iso(5)));
  assert.equal(fiches().length, 1);
  assert.equal(fiches()[0].dataset.live, undefined, "velha nao e 'ao vivo'");
  assert.match(fiches()[0].title, /última posição há 5 min/);
  assert.equal(
    text(fiches()[0].querySelector(".rd-courier-stale")),
    "última posição há 5 min",
    "o rotulo visivel diz a idade",
  );
  assert.equal(fiches()[0].querySelector(".rd-courier-live"), null);
  assert.equal(mapCouriers().length, 1);
  assert.equal(
    mapCouriers()[0].position,
    null,
    "nenhum ponto parado fingindo ser vivo",
  );

  // Chega uma posicao nova: 'ao vivo' de novo, no ponto novo.
  await push(withPosition({ lat: -23.52, lng: -47.42 }, iso(0)));
  assert.equal(fiches().length, 1);
  assert.equal(fiches()[0].dataset.live, "");
  assert.doesNotMatch(fiches()[0].title, /última posição/);
  assert.equal(fiches()[0].querySelector(".rd-courier-stale"), null);
  assert.equal(text(fiches()[0].querySelector(".rd-courier-live")), "ao vivo");
  assert.deepEqual(mapCouriers()[0].position, { lat: -23.52, lng: -47.42 });
});

test("M09 (ficha): usa a mesma validade do mapa com relogio local adiantado, TTL, futuro limitado e epoch", async (t) => {
  // Tempo deterministico: os limites de 1 ms nao dependem da duracao do teste.
  t.mock.method(Date, "now", () => X);
  const server = { data: snapshot() };
  const view = await mount(t, { server, skewMs: 60 * 60_000 });
  const dock = view.dock;
  const coordinates = { lat: -23.52, lng: -47.42 };
  for (const [label, lastPositionAt, position, expectedLive] of [
    ["GPS atual", new Date(X).toISOString(), coordinates, true],
    ["TTL inclusivo", new Date(X - 180_000).toISOString(), coordinates, true],
    ["TTL vencido", new Date(X - 180_001).toISOString(), coordinates, false],
    ["futuro permitido", new Date(X + 15_000).toISOString(), coordinates, true],
    ["futuro rejeitado", new Date(X + 15_001).toISOString(), coordinates, false],
    ["epoch nao e agora", new Date(0).toISOString(), coordinates, false],
    ["carimbo invalido", "invalido", coordinates, false],
    ["coordenada invalida", new Date(X).toISOString(), { lat: 91, lng: 0 }, false],
    ["nova amostra valida", new Date(X).toISOString(), coordinates, true],
  ]) {
    const data = snapshot();
    data.couriers = data.couriers.map((courier) =>
      courier.id === "courier-a"
        ? { ...courier, position, lastPositionAt }
        : courier,
    );
    server.data = data;
    await React.act(async () =>
      dock.client.setQueriesData({ queryKey: ["delivery", "map-snapshot"] }, data),
    );
    await view.flush();
    const fiches = dock.$$(".rd-fiches .rd-courier").filter(
      (fiche) => text(fiche.querySelector(".rd-courier-nm")) === "Ana",
    );
    assert.equal(fiches.length, 1, label);
    assert.equal(
      fiches[0].hasAttribute("data-live"),
      expectedLive,
      `${label}: ficha`,
    );
    assert.equal(
      Boolean(fiches[0].querySelector(".rd-courier-live")),
      expectedLive,
      `${label}: rotulo ao vivo`,
    );
    assert.equal(
      Boolean(
        dock.mapProps().couriers.find((courier) => courier.id === "courier-a")
          ?.position,
      ),
      expectedLive,
      `${label}: mapa e ficha concordam`,
    );
  }
});

/* ------------------------------------------------------------------------ */
/* M11 — o cartao sai debaixo do dedo                                        */
/* ------------------------------------------------------------------------ */

test("M11 (roteiro): pointerdown no 'Recolher' de uma corrida, ela sai no refetch (recolhida noutro tablet), pointerup — nenhuma acao dispara para a corrida vizinha", async (t) => {
  const server = { data: snapshot() };
  // Ana tambem esta pronta para recolher: duas corridas em "Recolher".
  const both = afterPortalDelivered();
  server.data = both;
  const view = await mount(t, { server });
  const dock = view.dock;
  await view.tab(dock, "collect");
  const cards = () => dock.$$(".rd-run-card").map((card) => card.dataset.runId);
  assert.deepEqual(cards(), [RUN_B, RUN_C]);
  const cta = (runId) =>
    dock.$(`.rd-run-card[data-run-id="${runId}"] .rd-collect-cta`);
  const downTarget = cta(RUN_B);
  assert.ok(downTarget && !downTarget.disabled);
  // O caminho de ancestrais NO MOMENTO do toque (para achar o ancestral
  // comum depois, como o navegador faz).
  const downPath = [];
  for (let node = downTarget; node; node = node.parentElement)
    downPath.push(node);
  await React.act(async () =>
    downTarget.dispatchEvent(
      new view.window.MouseEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 200,
        clientY: 650,
      }),
    ),
  );

  // Outro tablet recolheu a corrida de Bruno: ela sai do instantaneo.
  const collected = afterPortalDelivered();
  collected.runs = collected.runs.filter((entry) => entry.id !== RUN_B);
  collected.deliveries = collected.deliveries.map((delivery) =>
    delivery.id === "s3"
      ? { ...delivery, version: 3, returnedAt: iso(0), settledAt: iso(0) }
      : delivery,
  );
  server.data = collected;
  await React.act(async () =>
    dock.client.refetchQueries({ queryKey: ["delivery", "map-snapshot"] }),
  );
  await view.flush();
  assert.deepEqual(cards(), [RUN_C], "a corrida recolhida saiu da lista");
  assert.equal(downTarget.isConnected, false, "o alvo do toque saiu com ela");
  // O que esta agora sob o dedo e o cartao VIZINHO — outro no do DOM.
  const upTarget = cta(RUN_C);
  assert.ok(upTarget);
  assert.notEqual(
    upTarget,
    downTarget,
    "nenhum no reaproveitado: sem alvo fantasma",
  );

  // pointerup sob o dedo; o clique sintetico vai ao ancestral comum ainda na
  // pagina (nunca ao botao vizinho, que nao recebeu o pointerdown).
  await React.act(async () =>
    upTarget.dispatchEvent(
      new view.window.MouseEvent("pointerup", { bubbles: true, button: 0 }),
    ),
  );
  const common = downPath.find(
    (node) => node.isConnected && node.contains(upTarget),
  );
  assert.ok(
    common && !common.closest(".rd-run-card"),
    "o ancestral comum nao e um cartao",
  );
  await React.act(async () => common.click());
  // E um navegador que entregasse o clique ao no velho tambem nao comanda:
  // ele saiu da arvore do React.
  await React.act(async () => downTarget.click());
  await view.flush();
  assert.deepEqual(
    view.mutations(),
    [],
    "nenhum recolhimento — nem da corrida que saiu, nem da vizinha",
  );
  assert.equal(
    view.$("#rd-inspector"),
    null,
    "nenhum inspetor aberto por engano",
  );
  assert.equal(
    dock.$(`.rd-run-card[data-run-id="${RUN_C}"]`).classList.contains("is-sel"),
    false,
  );
  assert.equal(
    upTarget.disabled,
    false,
    "o cartao vizinho continua pronto para o SEU toque",
  );
});

/* ------------------------------------------------------------------------ */
/* U13 — no estreito: inspetor, folha, CTA e dialogos                        */
/* ------------------------------------------------------------------------ */

test("U13 (roteiro): no estreito o inspetor vira folha — o foco vai a ele e volta ao 'Mais' do cartao com o CTA; a doca some sem ficar clicavel por baixo; nunca dois dialogos modais", async (t) => {
  const server = { data: afterPortalDelivered() };
  const view = await mount(t, { server });
  const dock = view.dock;
  await view.tab(dock, "collect");
  const modals = () => view.$$('[aria-modal="true"]');
  const card = dock.$(`.rd-run-card[data-run-id="${RUN_B}"]`);
  const more = card.querySelector(".rd-run-more");
  const ctaBefore = card.querySelector(".rd-collect-cta");
  assert.ok(ctaBefore && !ctaBefore.disabled);
  more.focus();
  await view.click(more);
  const inspector = view.$("#rd-inspector");
  assert.ok(inspector);
  const page = dock.$(".rd-page");
  assert.equal(page.dataset.inspector, "true");
  assert.equal(
    view.document.activeElement,
    inspector,
    "o foco foi para a folha",
  );
  assert.equal(
    inspector.getAttribute("aria-modal"),
    null,
    "o inspetor nao e modal",
  );
  assert.equal(inspector.getAttribute("role"), null);
  assert.equal(modals().length, 0);
  assert.equal(
    inspector.closest(".rd-panel"),
    null,
    "a folha nao esta dentro da doca que cede a vez",
  );
  assert.ok(card.closest(".rd-panel"), "o CTA mora na doca");
  // A folha: no estreito a doca inteira cede por visibility E pointer-events
  // — o CTA fica fora de alcance enquanto a folha esta por cima, e nao
  // "coberto porem clicavel" por baixo dela.
  const css = (await readFile(
    new URL("../components/delivery/delivery-v2.css", import.meta.url),
    "utf8",
  )).replace(/\r\n/g, "\n");
  const narrow = css.slice(
    css.indexOf(
      '@media (max-width: 760px) {\n  [data-ui-version="2"] .rd-page .rd-inspector',
    ),
  );
  assert.ok(narrow.length > 0, "a regra do estreito existe");
  assert.match(
    narrow,
    /\.rd-page\[data-inspector="true"\] \.rd-panel,[\s\S]*?\{\s*visibility: hidden;\s*pointer-events: none;\s*\}/,
  );
  assert.match(
    narrow,
    /\.rd-page \.rd-inspector \{[^}]*inset: auto 0 0;[^}]*env\(safe-area-inset-bottom/,
  );

  // A excecao rara, dentro da folha: um dialogo modal — e so um.
  const stopSection = inspector.querySelector(
    '.rd-inspector-stop[data-stop-id="s3"]',
  );
  await view.click(stopSection.querySelector(".rd-btn-more"));
  const settle = [...inspector.querySelectorAll("button")].find(
    (button) => text(button) === "Acertar só esta parada",
  );
  assert.ok(settle);
  settle.focus();
  await view.click(settle);
  assert.equal(modals().length, 1, "um dialogo modal por vez");
  assert.equal(inspector.getAttribute("aria-modal"), null);
  await view.key(modals()[0], "Escape");
  await view.flush();
  assert.equal(modals().length, 0);
  assert.ok(
    view.$("#rd-inspector"),
    "fechar o dialogo nao fecha a folha junto",
  );

  // Fechar a folha devolve a doca e o foco ao "Mais" do MESMO cartao, com o
  // CTA intacto ao lado.
  await view.key(view.$("#rd-inspector"), "Escape");
  await view.flush();
  assert.equal(view.$("#rd-inspector"), null);
  assert.equal(page.dataset.inspector, undefined);
  assert.equal(view.document.activeElement, more);
  const ctaAfter = more
    .closest(".rd-run-card")
    .querySelector(".rd-collect-cta");
  assert.equal(ctaAfter, ctaBefore, "o mesmo CTA, nao um remontado");
  assert.equal(ctaAfter.disabled, false);
  assert.equal(view.mutations().length, 0, "abrir e fechar nao comanda nada");
});
