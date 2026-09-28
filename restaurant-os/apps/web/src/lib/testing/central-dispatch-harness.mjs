import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./mount-tsx.mjs";

/**
 * A CENTRAL DE ENTREGAS MONTADA COM O CLIENTE HTTP REAL (Entregas V3, 5.6).
 *
 * Os testes de comportamento da doca trocam `lib/api.ts` inteiro por um duble
 * (Proxy): eles provam o que a tela PEDE, nao o que viaja. A confirmacao de
 * presenca do despacho precisa provar o que viaja — o corpo e o
 * `Idempotency-Key` de cada envio —, porque a regra dela e do kernel: corpo
 * mudado com a mesma chave e `CONFLICT_FINGERPRINT`. Entao aqui o `api.ts`
 * e o de verdade, e o duble fica um andar abaixo, no `fetch`: cada requisicao
 * e gravada (metodo, caminho, corpo, chave) e respondida pelo roteiro do
 * teste. So `lib/config.ts` e trocado, porque ele le `import.meta.env`.
 *
 * O resto segue `a-doca-reconstroi-do-servidor.behavior.test.mjs`: o
 * `RoutesDeliveries.tsx` real, jsdom, i18n pt-BR real (nucleo e partes), o
 * motor do mapa dublado e os modais que nao entram no roteiro desligados.
 * `stubs` acrescenta (ou troca) modulos para um arquivo de teste — os hooks
 * valem para o processo inteiro, e cada arquivo de teste e um processo.
 */
const BASE_STUBS = {
  "/lib/config.ts":
    "export const config = { apiUrl: 'https://api.mawall.test/api', realtimeUrl: 'https://api.mawall.test/realtime' };",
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
  // A Sinapse tem roteiro proprio (sinapse-departure-card.behavior.test.mjs).
  "/components/delivery/SinapseDepartureCard.tsx":
    "export function SinapseDepartureCard() { return null; }",
  "/components/delivery/MapboxDeliveryMap.tsx": `
    import React from 'react';
    export const MapboxDeliveryMap = React.forwardRef(function Map(props, ref) {
      React.useImperativeHandle(ref, () => ({ recenter() {} }));
      return React.createElement('div', { className: 'map-test-surface' });
    });`,
};

export const text = (element) =>
  (element?.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Uma resposta JSON do servidor dublado. */
export function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function loadCentral({ stubs = {} } = {}) {
  registerTsxHooks({ stubs: { ...BASE_STUBS, ...stubs } });
  const React = await import("react");
  /*
   * O TanStack decide `isServer` (sem `window` global) NA CARGA do modulo; a
   * mesma janela de boot da doca (ver a-doca-reconstroi-do-servidor).
   */
  const bootWindow = new JSDOM("", { url: "https://mawall.test/" }).window;
  globalThis.window = bootWindow;
  const { QueryClient, QueryClientProvider } =
    await import("@tanstack/react-query");
  delete globalThis.window;
  bootWindow.close();
  const { RoutesDeliveries } =
    await import("../../components/delivery/RoutesDeliveries.tsx");
  const { configureFormatting } = await import("../../ui/formatters.ts");
  configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  await initPtBrI18n();

  /**
   * Monta a Central contra o `fetch` dublado. `route(request)` responde cada
   * requisicao que o teste conhece (devolve `Response` ou promessa dela); o
   * resto e 404 nomeado, e fica gravado para o teste ver.
   */
  async function mount(
    t,
    { snapshot, route = () => null, permissions, props = {}, url },
  ) {
    const dom = new JSDOM('<div id="root"></div>', {
      // O endereco da Central; um teste pode abrir com consulta (o alerta da
      // ocorrencia, Entregas V3 4.8: `?incident=`).
      url: url ?? "https://mawall.test/app/delivery",
      pretendToBeVisual: true,
    });
    dom.window.matchMedia = (query) => ({
      matches: query.includes("reduced-motion"),
      addEventListener() {},
      removeEventListener() {},
    });
    dom.window.HTMLElement.prototype.scrollTo = function () {};
    dom.window.HTMLElement.prototype.scrollIntoView = function () {};
    const requests = [];
    const toasts = [];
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
      __toasts: toasts,
      fetch: async (input, init = {}) => {
        const url = new URL(String(input));
        const request = {
          method: String(init.method ?? "GET").toUpperCase(),
          path: url.pathname.replace(/^\/api/, ""),
          search: url.search,
          body: init.body === undefined ? undefined : JSON.parse(init.body),
          rawBody: init.body,
          key: init.headers?.["Idempotency-Key"] ?? null,
          // O replanejamento (5.6) publica com a revisao da base.
          ifMatch: init.headers?.["If-Match"] ?? null,
        };
        requests.push(request);
        if (request.method === "GET" && request.path === "/delivery/map-snapshot")
          return json(structuredClone(snapshot));
        const answer = await route(request);
        if (answer) return answer;
        return json({ code: "NOT_IN_SCRIPT", message: "fora do roteiro" }, 404);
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
    const { createRoot } = await import("react-dom/client");
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false, gcTime: 0 },
      },
    });
    const container = dom.window.document.getElementById("root");
    const root = createRoot(container);
    t.after(async () => {
      await React.act(async () => root.unmount());
      client.clear();
      dom.window.close();
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    });
    const wait = (ms) =>
      React.act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
    const flush = () => wait(35);
    await React.act(async () =>
      root.render(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(RoutesDeliveries, {
            token: "test-session",
            permissions,
            realtimeActive: true,
            ...props,
          }),
        ),
      ),
    );
    await flush();
    await flush();
    const document = dom.window.document;
    const view = {
      React,
      window: dom.window,
      document,
      requests,
      toasts,
      // O cliente do TanStack da Central: o roteador do tempo real
      // (`realtime-query-router.ts`) recebe este cliente (V2-M14).
      client,
      wait,
      flush,
      $: (selector) => document.querySelector(selector),
      $$: (selector) => [...document.querySelectorAll(selector)],
      /** Espera ate a condicao valer (import() e parte do catalogo em voo). */
      until: async (condition, label, timeoutMs = 3_000) => {
        const started = Date.now();
        while (!condition()) {
          assert.ok(Date.now() - started < timeoutMs, `esperei demais: ${label}`);
          await wait(20);
        }
      },
      click: async (element) => {
        assert.ok(element, "alvo de interacao ausente");
        await React.act(async () => element.click());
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
      /**
       * Uma releitura COMUM (o que o tempo real ou o foco pedem): invalida as
       * consultas e deixa o snapshot ser lido de novo. V2-M11 no 5.8.
       */
      refetch: async () => {
        await React.act(async () => client.invalidateQueries());
        await flush();
        await flush();
      },
      dispatches: () =>
        requests.filter(
          (request) =>
            request.method === "POST" && /\/dispatch$/.test(request.path),
        ),
    };
    return view;
  }

  return { React, mount };
}

/* ------------------------------------------------------------------------ */
/* O roteiro do despacho recusado pela corrida anterior (5.6)                */
/* ------------------------------------------------------------------------ */

export const PERMISSIONS = [
  "delivery.view",
  "delivery.deliver",
  "delivery.return",
  "delivery.dispatch",
];
export const RUN_B = "run_01HBBBBBBBBBBB";
export const RUN_C = "run_01HCCCCCCCCCCC";
const X = Date.now();
const iso = (minutesAgo) => new Date(X - minutesAgo * 60_000).toISOString();
const ORIGIN = { lat: -23.5, lng: -47.4 };

function stop(over = {}) {
  return {
    id: "s1",
    version: 1,
    code: "1001",
    customerName: "Cliente Um",
    phone: null,
    addressLine: "Rua Um, 10",
    neighborhood: "Centro",
    lat: -23.51,
    lng: -47.41,
    items: [{ name: "Marmita", qty: 1 }],
    totalCents: 4500,
    status: "ASSIGNED",
    courierId: "courier-c",
    courierName: "Carla",
    placedAt: iso(30),
    dispatchedAt: null,
    deliveredAt: null,
    settledAt: null,
    returnedAt: null,
    arrivedAt: null,
    routeSeq: null,
    routeGeometry: null,
    routeDurationSec: null,
    returnGeometry: null,
    returnRouteDurationSec: null,
    returnLate: false,
    paymentStatus: "PREPAID",
    paymentMethod: "PIX_ONLINE",
    changeCents: 0,
    deadlineAt: null,
    distanceMeters: 1800,
    etaMinutes: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    returnDueAt: null,
    runId: null,
    courierDeclaredPaymentMethod: null,
    courierDeclaredTenderedCents: null,
    courierDeclaredAt: null,
    bill: { totalCents: 4500, paidCents: 4500, remainingCents: 0 },
    ...over,
  };
}

function courier(over = {}) {
  return {
    id: "courier-c",
    name: "Carla",
    phone: null,
    vehicle: "MOTO",
    plate: null,
    document: null,
    notes: null,
    photoUrl: null,
    isActive: true,
    status: "ON_ROUTE",
    activeCount: 1,
    position: null,
    lastPositionAt: null,
    ...over,
  };
}

function run(over = {}) {
  return {
    id: RUN_C,
    legacy: false,
    version: 2,
    courierId: "courier-c",
    dispatchedAt: iso(40),
    stopIds: ["s4"],
    changeFundCents: 0,
    returnDueAt: iso(-5),
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    phase: "RETURNING",
    collect: {
      eligible: true,
      blockers: [],
      expectedCashCents: 0,
      cashSalesCents: 0,
      changeFundCents: 0,
      electronic: [],
      prepaidCents: 4500,
      alreadySettledCents: 0,
      unknown: [],
      summaryVersion: "sv-cccccccc",
    },
    ...over,
  };
}

/*
 * A OPERACAO: Carla entregou a 1004 e esta VOLTANDO (ninguem registrou a
 * presenca); a 1005 ja e dela, na fila. Bruno ainda esta na rua com a 1003
 * (e a 1007) e ja tem a 1006 na fila.
 */
export function dispatchSnapshot() {
  return {
    serverNow: new Date(X).toISOString(),
    liveTraffic: false,
    mapboxToken: "public-fixture-token",
    origin: { ...ORIGIN, name: "Matriz", addressLabel: "Rua da loja" },
    deliveryConfig: { zones: [], maxKm: 10 },
    couriers: [
      courier(),
      courier({ id: "courier-b", name: "Bruno", activeCount: 3 }),
    ],
    deliveries: [
      stop({
        id: "s4",
        code: "1004",
        customerName: "Cliente Quatro",
        status: "DELIVERED",
        dispatchedAt: iso(40),
        deliveredAt: iso(15),
        courierReportedDeliveredAt: iso(15),
        routeSeq: 1,
        runId: RUN_C,
      }),
      stop({ id: "s5", code: "1005", customerName: "Cliente Cinco" }),
      stop({
        id: "s3",
        code: "1003",
        customerName: "Cliente Tres",
        status: "DISPATCHED",
        courierId: "courier-b",
        courierName: "Bruno",
        dispatchedAt: iso(8),
        routeSeq: 1,
        runId: RUN_B,
      }),
      stop({
        id: "s7",
        code: "1007",
        customerName: "Cliente Sete",
        status: "DISPATCHED",
        courierId: "courier-b",
        courierName: "Bruno",
        dispatchedAt: iso(8),
        routeSeq: 2,
        runId: RUN_B,
      }),
      stop({
        id: "s6",
        code: "1006",
        customerName: "Cliente Seis",
        courierId: "courier-b",
        courierName: "Bruno",
      }),
    ],
    stats: {
      pending: 0,
      assigned: 2,
      dispatched: 2,
      deliveredToday: 1,
      awaitingSettlement: 0,
      awaitingReturn: 1,
      awaitingReturnLate: 0,
      pendingValueCents: 0,
      avgTicketCents: 4500,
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
        stopIds: ["s3", "s7"],
        returnDueAt: null,
        phase: "ON_ROUTE",
      }),
    ],
  };
}

function routeOptions(id) {
  return {
    deliveryId: id,
    computedAt: new Date(X).toISOString(),
    options: [
      {
        index: 0,
        label: "Rota principal",
        geometry: [
          [ORIGIN.lng, ORIGIN.lat],
          [-47.41, -23.51],
        ],
        durationSec: 600,
        distanceMeters: 1800,
        source: "osrm",
        liveTraffic: false,
        congestion: "UNKNOWN",
        trafficDelaySec: null,
        deltaMinutes: 0,
      },
    ],
  };
}

/** As duas recusas, com as frases que o servidor manda (delivery.service.ts). */
export const PRESENCE_REQUIRED = {
  statusCode: 409,
  code: "DELIVERY_COURIER_PRESENCE_REQUIRED",
  message:
    "O entregador ainda não voltou da corrida anterior. Registre a volta no Recolher e despache de novo.",
  runId: RUN_C,
  phase: "RETURNING",
};
export const RUN_ACTIVE = {
  statusCode: 409,
  code: "DELIVERY_COURIER_RUN_ACTIVE",
  message:
    "O entregador ainda está na rua com outra corrida. Conclua ou cancele as paradas dela antes de sair de novo.",
  runId: RUN_B,
  openStops: ["s3", "s7"],
};

export function dispatched(id) {
  return json({
    ok: true,
    deliveryId: id,
    courierId: "courier-c",
    stops: [
      {
        id,
        code: "1005",
        customerName: "Cliente Cinco",
        routeSeq: 1,
        etaMinutes: 10,
        legMeters: 1800,
      },
    ],
    skipped: [],
  });
}

/**
 * O servidor do roteiro: opcoes de rota para qualquer entrega; o despacho
 * responde pelo `answer(request)` do teste.
 */
export function server(answer) {
  return (request) => {
    const options = /^\/delivery\/([^/]+)\/route-options$/.exec(request.path);
    if (request.method === "POST" && options)
      return json(routeOptions(options[1]));
    if (request.method === "POST" && /\/dispatch$/.test(request.path))
      return answer(request);
    return null;
  };
}

/** Carla voltando: sem presenca, 409; com presenca, despacha. */
export const carlaVoltando = server((request) =>
  request.body.courierPresent === true
    ? dispatched("s5")
    : json(PRESENCE_REQUIRED, 409),
);
