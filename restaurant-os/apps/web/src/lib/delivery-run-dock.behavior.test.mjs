import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";
import {
  API_FETCH_STUB,
  OPERATOR_ID,
  historyItem,
  historyPage,
  operator,
  revision,
  staffReceipt,
} from "./testing/run-receipt-fixtures.mjs";

/*
 * A DOCA POR CORRIDA (26/09/2026) — o comportamento, montado de verdade.
 *
 * O `RoutesDeliveries.tsx` real, com jsdom, i18n pt-BR real e a API stubada
 * como em `delivery-workspace.behavior.test.mjs`. Cada caso aqui e um dos
 * cenarios do lote (U01..U23, M01..M13) e cada assercao fica vermelha se a
 * regra que ela guarda for desfeita:
 *
 *  - as tres vistas de trabalho e o historico, com contagem POR UNIDADE;
 *  - o cartao de corrida (um por moto) com a linha da corrida e o inspetor;
 *  - recolher em UMA acao: um POST com `If-Match`, `summaryVersion` e a chave
 *    de idempotencia do GESTO; sem modal; duplo envio impedido;
 *  - as excecoes INLINE no mesmo cartao (resumo mudou, metodo desconhecido,
 *    diferenca, caixa fechado, resposta perdida);
 *  - os estados honestos (esqueleto, erro sem zero, idade, servidor fora);
 *  - a ancoragem da ordem e o teclado que so move o foco.
 *
 * Nenhum caso afirma um numero que o servidor nao mandou.
 */

registerTsxHooks({
  stubs: {
    "/lib/api.ts": `export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__deliveryApi(method, args) });\n${API_FETCH_STUB}`,
    "/ui/components/index.ts":
      "export function useToast() { return { push() {}, success(message) { globalThis.__toasts?.push({ tone: 'success', message }); }, danger(message) { globalThis.__toasts?.push({ tone: 'danger', message }); }, info() {} }; }",
    "/app/use-effective-feature-flags.ts":
      "export function useEffectiveFeatureFlags() { return {}; }",
    "/lib/effective-feature-flags.js":
      "export function releaseCapabilityQueryPolicy() { return 'unavailable'; }",
    "/components/delivery/CourierOperationsModal.tsx":
      "export function CourierOperationsModal() { return null; }",
    "/components/delivery/IfoodDriverModal.tsx":
      "export function IfoodDriverModal() { return null; }",
    "/components/delivery/MapboxDeliveryMap.tsx": `
      import React from 'react';
      export const MapboxDeliveryMap = React.forwardRef(function Map(props, ref) {
        globalThis.__deliveryMapProps = props;
        React.useImperativeHandle(ref, () => ({ recenter() {} }));
        return React.createElement('div', { className: 'map-test-surface' });
      });`,
  },
});

const React = await import("react");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const { RoutesDeliveries } =
  await import("../components/delivery/RoutesDeliveries.tsx");
const { RealtimeConnectionContext, RealtimeContext } =
  await import("../realtime/use-realtime.ts");
// A sessao do painel (Entregas V3 6.5): o recibo le as permissoes dela.
const { AuthContext } = await import("../auth/use-auth.ts");
const { ApiError } = await import("./api-error.ts");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();

const RUN_A = "run_01HXYZABCDEF";
const RUN_B = "run_01HROADBBBBBB";
const RUN_C = "run_01HSTORECCCCCC";
const TOKEN = "test-session";
const ALL_PERMISSIONS = [
  "delivery.view",
  "delivery.deliver",
  "delivery.return",
];

const NOW = Date.now();
const iso = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
/*
 * "ENTREGUE HOJE" NAO PODE CAIR ONTEM SO PORQUE A SUITE RODOU DE MADRUGADA.
 * A doca so lista sob "Entregues" o que foi entregue desde a meia-noite LOCAL
 * (`localDayStartMs` em RoutesDeliveries.tsx, o mesmo dia do numero do
 * servidor). Com `iso(15)`, rodar entre 00:00 e 00:15 punha a entrega no dia
 * anterior e U01 reprovava sem o produto ter mudado. Perto da meia-noite as
 * entregas do dia sao comprimidas por igual para dentro dele: a ORDEM entre
 * elas e a mesma, e fora dessa janela os instantes sao os de `iso`.
 */
const DELIVERED_TODAY_MAX_MINUTES = 15;
const deliveredToday = (minutesAgo) => {
  assert.ok(
    minutesAgo <= DELIVERED_TODAY_MAX_MINUTES,
    "suba DELIVERED_TODAY_MAX_MINUTES junto com a entrega mais antiga do dia",
  );
  const dayStart = new Date(NOW);
  dayStart.setHours(0, 0, 0, 0);
  const sinceMidnight = NOW - dayStart.getTime();
  const scale = Math.min(
    1,
    sinceMidnight / ((DELIVERED_TODAY_MAX_MINUTES + 1) * 60_000),
  );
  return new Date(NOW - minutesAgo * 60_000 * scale).toISOString();
};
const text = (element) =>
  (element?.textContent ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
/** O texto com um espaco entre elementos vizinhos ("dt dd"), para frases compostas. */
const spaced = (element) => {
  if (!element) return "";
  const parts = [];
  const doc = element.ownerDocument;
  const walker = doc.createTreeWalker(
    element,
    doc.defaultView.NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const piece = node.textContent.replace(/ /g, " ").trim();
    if (piece) parts.push(piece);
  }
  return parts.join(" ").replace(/\s+/g, " ");
};

/** Uma parada com TODOS os campos que a doca le; o teste sobrescreve o que decide. */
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
    totalCents: 8000,
    status: "DELIVERED",
    courierId: "courier-a",
    courierName: "Ana",
    placedAt: iso(50),
    dispatchedAt: iso(30),
    deliveredAt: deliveredToday(10),
    settledAt: null,
    returnedAt: null,
    arrivedAt: iso(12),
    routeSeq: 1,
    routeGeometry: null,
    routeDurationSec: null,
    returnGeometry: null,
    returnLate: false,
    paymentStatus: "PAID_AT_DOOR",
    paymentMethod: "CASH",
    changeCents: 0,
    deadlineAt: null,
    distanceMeters: null,
    etaMinutes: null,
    courierReportedDeliveredAt: deliveredToday(10),
    courierReportedReturnAt: null,
    returnDueAt: iso(-5),
    runId: RUN_A,
    courierDeclaredPaymentMethod: "CASH",
    courierDeclaredTenderedCents: 10000,
    courierDeclaredAt: iso(10),
    bill: { totalCents: 8000, paidCents: 8000, remainingCents: 0 },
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

/** O resumo do servidor para a corrida A: R$ 80 em vendas + R$ 20 de fundo. */
function collectA(over = {}) {
  return {
    eligible: true,
    blockers: [],
    expectedCashCents: 10000,
    cashSalesCents: 8000,
    changeFundCents: 2000,
    electronic: [
      { deliveryId: "s2", method: "PIX_EXTERNAL", cents: 3500, declared: true },
    ],
    prepaidCents: 0,
    alreadySettledCents: 0,
    unknown: [],
    summaryVersion: "sv-aaaaaaaa",
    ...over,
  };
}

function runA(over = {}) {
  return {
    id: RUN_A,
    legacy: false,
    version: 3,
    courierId: "courier-a",
    dispatchedAt: iso(30),
    stopIds: ["s1", "s2"],
    changeFundCents: 2000,
    returnDueAt: iso(-5),
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    phase: "RETURNING",
    collect: collectA(),
    ...over,
  };
}

function runB(over = {}) {
  return {
    id: RUN_B,
    legacy: false,
    version: 1,
    courierId: "courier-b",
    dispatchedAt: iso(8),
    stopIds: ["s3"],
    changeFundCents: 0,
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    phase: "ON_ROUTE",
    collect: {
      eligible: false,
      blockers: [
        { code: "STOP_PENDING", deliveryId: "s3", message: "parada na rua" },
      ],
      expectedCashCents: 4500,
      cashSalesCents: 4500,
      changeFundCents: 0,
      electronic: [],
      prepaidCents: 0,
      alreadySettledCents: 0,
      unknown: [],
      summaryVersion: "sv-bbbbbbbb",
    },
    ...over,
  };
}

function runC(over = {}) {
  return {
    id: RUN_C,
    legacy: false,
    version: 2,
    courierId: "courier-c",
    dispatchedAt: iso(40),
    stopIds: ["s4"],
    changeFundCents: 0,
    returnDueAt: iso(2),
    courierReportedReturnAt: iso(1),
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    phase: "AT_STORE",
    collect: {
      eligible: true,
      blockers: [],
      expectedCashCents: 0,
      cashSalesCents: 0,
      changeFundCents: 0,
      electronic: [],
      prepaidCents: 6000,
      alreadySettledCents: 0,
      unknown: [],
      summaryVersion: "sv-cccccccc",
    },
    ...over,
  };
}

function snapshot() {
  return {
    serverNow: new Date(NOW).toISOString(),
    liveTraffic: false,
    mapboxToken: "public-fixture-token",
    origin: {
      lat: -23.5,
      lng: -47.4,
      name: "Matriz",
      addressLabel: "Rua da loja",
    },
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
      stop(),
      stop({
        id: "s2",
        code: "1002",
        customerName: "Cliente Dois",
        addressLine: "Rua Dois, 20",
        routeSeq: 2,
        totalCents: 3500,
        paymentMethod: "PIX_EXTERNAL",
        courierDeclaredPaymentMethod: "PIX_EXTERNAL",
        courierDeclaredTenderedCents: null,
        deliveredAt: deliveredToday(6),
        courierReportedDeliveredAt: deliveredToday(6),
        bill: { totalCents: 3500, paidCents: 3500, remainingCents: 0 },
      }),
      stop({
        id: "s3",
        code: "1003",
        customerName: "Cliente Tres",
        addressLine: "Rua Tres, 30",
        status: "DISPATCHED",
        courierId: "courier-b",
        courierName: "Bruno",
        dispatchedAt: iso(8),
        deliveredAt: null,
        arrivedAt: null,
        paymentStatus: "PENDING",
        totalCents: 4500,
        courierReportedDeliveredAt: null,
        returnDueAt: null,
        runId: RUN_B,
        courierDeclaredPaymentMethod: null,
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: null,
        bill: { totalCents: 4500, paidCents: 0, remainingCents: 4500 },
      }),
      stop({
        id: "s4",
        code: "1004",
        customerName: "Cliente Quatro",
        addressLine: "Rua Quatro, 40",
        courierId: "courier-c",
        courierName: "Carla",
        dispatchedAt: iso(40),
        deliveredAt: deliveredToday(15),
        paymentStatus: "PREPAID",
        paymentMethod: "PIX_ONLINE",
        totalCents: 6000,
        courierReportedDeliveredAt: deliveredToday(15),
        courierReportedReturnAt: iso(1),
        returnDueAt: iso(2),
        runId: RUN_C,
        courierDeclaredPaymentMethod: null,
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: null,
        bill: { totalCents: 6000, paidCents: 6000, remainingCents: 0 },
      }),
    ],
    stats: {
      pending: 0,
      assigned: 0,
      dispatched: 1,
      deliveredToday: 3,
      awaitingSettlement: 0,
      awaitingReturn: 2,
      awaitingReturnLate: 0,
      pendingValueCents: 0,
      avgTicketCents: 5500,
      feesTodayCents: 0,
    },
    intel: { batches: [], routes: [], late: [] },
    runs: [runA(), runB(), runC()],
  };
}

/**
 * O recibo canonico (6.2) como `GET /delivery/runs/:id/receipt` responde, com
 * o NOME de quem recebeu (`times.collectedBy.name`) e o `collectedBy` v1 = o
 * UUID do operador (`OPERATOR_ID`), que a tela nunca pinta.
 */
function receiptOf(receiptId, over = {}) {
  return staffReceipt({ runId: RUN_A, receiptId, at: iso(5), ...over });
}

/** O botao "Historico de corridas" no cabecalho de uma faixa da doca. */
const historyButton = (view, band) =>
  view.$(`[data-band="${band}"] .rd-band-history`);

function settledResult(runId, receiptId) {
  return {
    ok: true,
    receiptId,
    runId,
    collectedAt: iso(0),
    returnedAt: iso(0),
    settlement: "SETTLED",
    settlementPendingReason: null,
    cashCollectedCents: 10000,
    changeFundReturnedCents: 2000,
    differenceCents: 0,
    closed: true,
    stops: [],
  };
}

async function mount(t, options = {}) {
  const {
    permissions = ALL_PERMISSIONS,
    data = snapshot(),
    realtime = null,
    snapshotHandler = null,
    // A chave de montagem que o painel da (`OperationalDashboard`): a filial.
    scope = undefined,
    // Os eventos do tempo real (`RealtimeContext.events`), para o recibo que
    // se refaz com o aviso da propria corrida (Entregas V3 6.3).
    withEvents = false,
    // As permissoes da SESSAO (`AuthContext`), que o recibo le para mostrar
    // "Corrigir contagem" (6.5). Sem elas nao ha provedor, como antes.
    sessionPermissions = null,
  } = options;
  const live = { events: [] };
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  const calls = [];
  const toasts = [];
  const state = { data };
  const handlers = {};
  if (snapshotHandler) handlers.deliveryMapSnapshot = snapshotHandler;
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
    if (this.classList.contains("rd-panel")) {
      const open = this.closest(".rd-page")?.dataset.dock === "open";
      return rect(0, open ? 200 : 568, 390, open ? 500 : 132);
    }
    if (this.classList.contains("rd-dock-scroll"))
      return rect(0, 340, 390, 240);
    if (this.dataset.deliveryId || this.dataset.runId)
      return rect(12, 610, 360, 90);
    return rect(0, 0, 0, 0);
  };
  dom.window.HTMLElement.prototype.scrollTo = function (options) {
    this.scrollTop = options?.top ?? 0;
  };
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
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
    __toasts: toasts,
    __deliveryApi: async (method, args) => {
      calls.push({ method, args });
      const handler = handlers[method];
      if (handler) return handler(...args);
      if (method === "deliveryMapSnapshot") return state.data;
      throw new Error(`chamada de API inesperada no teste: ${method}`);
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
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  // As superficies montadas ao lado (o caixa, 6.4) saem ANTES da doca e
  // antes de o documento ser desfeito.
  const asides = [];
  t.after(async () => {
    for (const cleanup of asides.reverse()) await cleanup();
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const flush = () =>
    React.act(async () => new Promise((resolve) => setTimeout(resolve, 35)));
  const treeFor = (key) => {
    const tree = React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(RoutesDeliveries, {
        key,
        token: TOKEN,
        permissions,
        realtimeActive: true,
      }),
    );
    const withRealtime = realtime
      ? React.createElement(
          RealtimeConnectionContext.Provider,
          { value: realtime },
          tree,
        )
      : tree;
    const connected = sessionPermissions
      ? React.createElement(
          AuthContext.Provider,
          {
            value: {
              token: TOKEN,
              user: { id: OPERATOR_ID, permissions: sessionPermissions },
              sessionVersion: 1,
              authorizationRevision: 1,
            },
          },
          withRealtime,
        )
      : withRealtime;
    return withEvents
      ? React.createElement(
          RealtimeContext.Provider,
          {
            value: {
              connected: true,
              connecting: false,
              status: "connected",
              lastDisconnectReason: null,
              transport: "websocket",
              reconnect() {},
              events: live.events,
              lastEventAt: live.events[0]?.emittedAt ?? null,
            },
          },
          connected,
        )
      : connected;
  };
  await React.act(async () => root.render(treeFor(scope)));
  await flush();
  const document = dom.window.document;
  const view = {
    document,
    window: dom.window,
    state,
    handlers,
    client,
    calls,
    toasts,
    flush,
    $: (selector) => document.querySelector(selector),
    $$: (selector) => [...document.querySelectorAll(selector)],
    buttonNamed: (label) =>
      [...document.querySelectorAll("button")].find(
        (button) => text(button) === label,
      ),
    // Duas descargas: o cartao de corrida e o inspetor sao chunks sob demanda
    // (`retryableLazyComponent`), e a primeira troca de vista os busca.
    click: async (element) => {
      assert.ok(element, "alvo de interacao ausente");
      await React.act(async () => element.click());
      await flush();
      await flush();
    },
    type: async (input, value) => {
      assert.ok(input, "campo ausente");
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value",
      ).set;
      await React.act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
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
    tab: async (tone) => {
      await view.click(document.querySelector(`.rd-tab[data-tone="${tone}"]`));
    },
    /**
     * Monta OUTRA superficie no mesmo documento, com o seu proprio cache (a
     * rota do caixa nao divide cache com a doca): o painel das corridas do
     * caixa (6.4), lado a lado com a doca.
     */
    mountAside: async (element) => {
      const host = dom.window.document.createElement("div");
      dom.window.document.body.append(host);
      const asideRoot = createRoot(host);
      const asideClient = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
      });
      asides.push(async () => {
        await React.act(async () => asideRoot.unmount());
        asideClient.clear();
      });
      await React.act(async () =>
        asideRoot.render(
          React.createElement(
            QueryClientProvider,
            { client: asideClient },
            element,
          ),
        ),
      );
      await flush();
      return { host, client: asideClient };
    },
    /** Um evento do servidor chega pelo socket (o mais novo primeiro). */
    emit: async (event, data) => {
      live.events = [
        { event, emittedAt: new Date().toISOString(), data },
        ...live.events,
      ];
      await React.act(async () => root.render(treeFor(scope)));
      await flush();
    },
    /** Re-renderiza a doca com outra chave de montagem (troca de filial). */
    renderScope: async (key) => {
      await React.act(async () => root.render(treeFor(key)));
      await flush();
    },
    pushSnapshot: async (next) => {
      state.data = next;
      await React.act(async () =>
        client.setQueriesData({ queryKey: ["delivery", "map-snapshot"] }, next),
      );
      await flush();
    },
    collectCalls: () =>
      calls.filter((call) => call.method === "deliveryRunCollect"),
    historyCalls: () =>
      calls.filter((call) => call.method === "deliveryRunHistory"),
    mutations: () =>
      calls.filter(
        (call) =>
          call.method !== "deliveryMapSnapshot" &&
          call.method !== "deliveryRun" &&
          call.method !== "deliveryRunReceipt" &&
          call.method !== "deliveryRunHistory",
      ),
    /**
     * O inspetor, o recibo e o historico sao chunks sob demanda ENCADEADOS
     * (inspetor + parte `runReceipt` -> recibo -> leitura): espera o estado
     * pedido, com limite, em vez de contar descargas.
     */
    waitFor: async (check, label = "estado esperado") => {
      for (let attempt = 0; attempt < 40 && !check(); attempt += 1)
        await flush();
      assert.ok(check(), label);
    },
  };
  return view;
}

/* ------------------------------------------------------------------------ */
/* U01 / U02 — as vistas e o cartao                                          */
/* ------------------------------------------------------------------------ */

test("U01: tres etapas numa fileira e o historico no cabecalho; 'Na rua' e 'Recolher' contam corridas com a unidade", async (t) => {
  const view = await mount(t);
  const label = (tab) =>
    text(tab)
      .replace(text(tab.querySelector("b")), "")
      .trim();
  /* A DOCA EM ANDARES (27/09/2026): as tres etapas de TRABALHO moram juntas
     na fileira; "Entregues" e o livro do dia e mora no cabecalho. Quatro
     filtros no total — nenhum a mais, nenhum sumido. */
  const stages = view.$$(".rd-tabs .rd-tab");
  assert.deepEqual(
    stages.map((tab) => tab.dataset.tone),
    ["pending", "dispatched", "collect"],
  );
  assert.deepEqual(stages.map(label), ["Saídas", "Na rua", "Recolher"]);
  const history = view.$$(".rd-dock-header .rd-tab");
  assert.deepEqual(
    history.map((tab) => tab.dataset.tone),
    ["delivered"],
  );
  assert.equal(label(history[0]), "Entregues");
  assert.equal(text(history[0].querySelector("b")), "3");
  assert.match(history[0].getAttribute("aria-label"), /3 entregues hoje/);
  assert.equal(view.$$(".rd-tab").length, 4, "quatro filtros, nenhum a mais");
  /* O subtitulo e a pilula que repetia a contagem da aba pressionada sairam. */
  assert.equal(view.$(".rd-dock-count"), null);
  assert.equal(spaced(view.$(".rd-dock-header")), "Entregas Entregues 3");
  // A aba conta CORRIDAS e diz a unidade no rotulo acessivel.
  const onRoad = view.$('.rd-tab[data-tone="dispatched"]');
  assert.equal(text(onRoad.querySelector("b")), "1");
  assert.match(onRoad.getAttribute("aria-label"), /1 corrida · 1 parada/);
  const collect = view.$('.rd-tab[data-tone="collect"]');
  assert.equal(text(collect.querySelector("b")), "2");
  assert.match(collect.getAttribute("aria-label"), /2 corridas · 3 paradas/);

  await view.tab("dispatched");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.dataset.runId),
    [RUN_B],
  );
  assert.equal(
    spaced(view.$('[data-band="dispatched"] .rd-band-head')),
    "Na rua 1 corrida · 1 parada",
  );
  /* O rotulo da faixa repete a aba pressionada: fica no nome do cabecalho
     para o leitor de tela e sai da vista. */
  assert.ok(
    view
      .$('[data-band="dispatched"] .rd-band-head > span')
      .classList.contains("ros-sr-only"),
    "o rotulo repetido da faixa e so para leitor de tela",
  );
  // A parada na rua NAO vira linha solta ao lado do cartao.
  assert.equal(view.$('[data-delivery-id="s3"]'), null);

  await view.tab("collect");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.dataset.runId),
    [RUN_A, RUN_C],
  );
  assert.equal(
    spaced(view.$('[data-band="collect"] .rd-band-head')),
    "Recolher 2 corridas · 3 paradas",
  );
  assert.ok(
    view
      .$('[data-band="collect"] .rd-band-head > span')
      .classList.contains("ros-sr-only"),
  );

  await view.tab("delivered");
  assert.equal(view.$(".rd-run-card"), null);
  assert.deepEqual(
    view
      .$$("[data-delivery-id]")
      .map((row) => row.dataset.deliveryId)
      .sort(),
    ["s1", "s2", "s4"],
  );
  /* Historico aberto: a pilula pressionada, NENHUMA etapa pressionada, e a
     faixa diz a unidade do numero do servidor. */
  assert.equal(
    view.$(".rd-dock-header .rd-tab").getAttribute("aria-pressed"),
    "true",
  );
  assert.deepEqual(
    view.$$(".rd-tabs .rd-tab").map((tab) => tab.getAttribute("aria-pressed")),
    ["false", "false", "false"],
  );
  assert.equal(
    spaced(view.$('[data-band="delivered"] .rd-band-head')),
    "Entregues 3 entregues hoje",
  );
  /* Tocar a pilula de novo fecha o livro e volta para Saidas. */
  await view.tab("delivered");
  assert.equal(
    view.$('.rd-tab[data-tone="pending"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(view.$('[data-band="delivered"]'), null);
  assert.ok(view.calls.every((call) => call.method === "deliveryMapSnapshot"));
});

/** Uma saida na fila: sem entregador, sem corrida, nada relatado. */
function queued(id, code, over = {}) {
  return stop({
    id,
    code,
    customerName: `Cliente ${code}`,
    status: "PENDING",
    courierId: null,
    courierName: null,
    dispatchedAt: null,
    deliveredAt: null,
    arrivedAt: null,
    routeSeq: null,
    paymentStatus: "PENDING",
    courierReportedDeliveredAt: null,
    returnDueAt: null,
    runId: null,
    courierDeclaredPaymentMethod: null,
    courierDeclaredTenderedCents: null,
    courierDeclaredAt: null,
    bill: { totalCents: 8000, paidCents: 0, remainingCents: 8000 },
    ...over,
  });
}

test("U01b: cada aviso na etapa dele — atraso em 'Na rua' com selo visivel de qualquer vista, lote so em Saidas", async (t) => {
  const data = snapshot();
  data.deliveries.push(queued("q1", "2001"), queued("q2", "2002"));
  data.stats = { ...data.stats, pending: 2, awaitingReturnLate: 2 };
  // O servidor ja decidiu o atraso (`deliveryMapLate`, so sobre DISPATCHED).
  data.intel = {
    ...data.intel,
    late: [{ id: "s3", code: "1003", overdueMin: 12 }],
    batches: [
      {
        count: 2,
        label: "Centro",
        totalMeters: 4200,
        totalMinutes: 14,
        suggestedCourierId: "courier-a",
        suggestedCourierName: "Ana",
        stopIds: ["q1", "q2"],
      },
    ],
  };
  const view = await mount(t, { data });
  const lateCards = () => view.$$(".rd-intel-card.is-late");
  const batchCards = () => view.$$(".rd-intel-card:not(.is-late)");

  /* O SELO: o ponto acende na etapa com atraso e a contagem entra no nome
     acessivel — nunca so cor. Saidas nao tem atraso decidido: sem selo. */
  const pending = view.$('.rd-tab[data-tone="pending"]');
  const onRoad = view.$('.rd-tab[data-tone="dispatched"]');
  const collect = view.$('.rd-tab[data-tone="collect"]');
  assert.equal(pending.dataset.late, undefined);
  assert.equal(onRoad.dataset.late, "");
  assert.match(
    onRoad.getAttribute("aria-label"),
    /1 corrida · 1 parada · 1 atrasado$/,
  );
  assert.equal(collect.dataset.late, "");
  assert.match(
    collect.getAttribute("aria-label"),
    /2 corridas · 3 paradas · 2 atrasados$/,
  );
  assert.match(onRoad.getAttribute("title"), /1 atrasado/);

  // Saidas: a sugestao de lote (atribuicao) aparece; o atraso da rua, nao.
  assert.equal(batchCards().length, 1);
  assert.match(text(batchCards()[0]), /Agrupar 2 entregas/);
  assert.equal(lateCards().length, 0);

  // Na rua: o atraso com as acoes dele; o lote sai.
  await view.tab("dispatched");
  assert.equal(lateCards().length, 1);
  assert.match(text(lateCards()[0]), /1003/);
  assert.match(text(lateCards()[0]), /12 min/);
  assert.equal(batchCards().length, 0);

  // Recolher: nem um nem outro — a vista e das corridas na loja.
  await view.tab("collect");
  assert.equal(view.$(".rd-intel"), null);
  assert.equal(view.$(".rd-intel-card"), null);
});

test("U01c: a linha de contexto so mostra o que age sobre a vista — dinheiro com valor e ordenar com dois itens, so em Saidas", async (t) => {
  // O instantaneo padrao: fila de saida vazia e R$ 0,00 aguardando.
  const empty = await mount(t);
  assert.equal(
    empty.$(".rd-dock-overview"),
    null,
    "fila limpa: sem 'R$ 0,00' e sem ordenar o nada",
  );
  await empty.tab("delivered");
  assert.equal(
    empty.$(".rd-dock-overview"),
    null,
    "o historico segue a ordem da operacao",
  );
});

test("U01d: com saidas na fila, dinheiro e ordenar dividem a linha; as outras vistas nao herdam nenhum dos dois", async (t) => {
  const data = snapshot();
  data.deliveries.push(
    queued("q1", "2001"),
    queued("q2", "2002", { totalCents: 4200 }),
  );
  data.stats = { ...data.stats, pending: 2, pendingValueCents: 12200 };
  const view = await mount(t, { data });
  const overview = view.$(".rd-dock-overview");
  assert.ok(overview, "Saidas com valor parado monta a linha de contexto");
  // O numero rola (RollingNumber): o valor lido vem primeiro, os rolos depois.
  const money = text(overview.querySelector(".rd-dock-money"));
  assert.match(money, /^R\$ 122,00/);
  assert.match(money, /aguardando atribuição$/);
  const sort = overview.querySelector(".rd-dock-sort select");
  assert.ok(sort, "dois itens na fila: ordenar aparece");
  // "Ordenar" e o nome acessivel do seletor; a vista le a escolha.
  const sortLabel = overview.querySelector(".rd-dock-sort > span");
  assert.equal(text(sortLabel), "Ordenar");
  assert.ok(sortLabel.classList.contains("ros-sr-only"));
  for (const tone of ["dispatched", "collect", "delivered"]) {
    await view.tab(tone);
    assert.equal(
      view.$(".rd-dock-overview"),
      null,
      `a vista ${tone} nao herda a linha de Saidas`,
    );
  }
  await view.tab("pending");
  assert.ok(view.$(".rd-dock-overview .rd-dock-money"));
});

test("U02: o cartao e uma moto — cabecalho, progresso, fase, linha da corrida ligada a selecao", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const card = view.$(`.rd-run-card[data-run-id="${RUN_A}"]`);
  assert.equal(card.dataset.phase, "returning");
  assert.equal(card.dataset.view, "collect");
  assert.equal(text(card.querySelector(".rd-run-who strong")), "Ana");
  assert.equal(text(card.querySelector(".rd-run-code")), "Corrida ABCDEF");
  assert.equal(text(card.querySelector(".rd-run-progress")), "2/2 paradas");
  assert.equal(text(card.querySelector(".rd-run-phase")), "Voltando");
  assert.equal(
    card.getAttribute("aria-label"),
    "Corrida de Ana · 2 de 2 paradas · Voltando",
  );
  // A linha: loja, duas paradas concluidas, volta.
  const nodes = card.querySelectorAll(".rd-runline-node[data-stop-id]");
  assert.equal(nodes.length, 2);
  assert.deepEqual(
    [...nodes].map((node) => node.dataset.state),
    ["done", "done"],
  );
  assert.ok(card.querySelector(".rd-runline-return"));
  assert.equal(card.querySelector(".rd-runline-return").dataset.state, "lead");
  // Selecionar uma parada pela linha marca o no — e so ele.
  await view.click(nodes[1]);
  assert.equal(nodes[1].getAttribute("aria-pressed"), "true");
  assert.equal(nodes[0].getAttribute("aria-pressed"), "false");
  assert.equal(globalThis.__deliveryMapProps.selectedId, "s2");
  // "Saiu ha N min" e a proxima acao vem do servidor (retorno estimado).
  assert.match(text(card.querySelector(".rd-run-ago")), /^saiu há \d+ min$/);
  assert.match(
    text(card.querySelector(".rd-run-next")),
    /^Retorno estimado \d{2}:\d{2}$/,
  );
  // Carla esta na loja pelo servidor e relatou a volta.
  const cardC = view.$(`.rd-run-card[data-run-id="${RUN_C}"]`);
  assert.equal(cardC.dataset.phase, "atStore");
  assert.equal(
    text(cardC.querySelector(".rd-run-next")),
    "Motoboy disse que voltou",
  );
  assert.ok(view.calls.every((call) => call.method === "deliveryMapSnapshot"));
});

/* ------------------------------------------------------------------------ */
/* U03 — acoes por parada so no inspetor, atras de "Mais"                    */
/* ------------------------------------------------------------------------ */

test("U03: nenhum botao por parada no cartao; 'Acertar so esta parada' vive no inspetor atras de Mais; Escape devolve o foco", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const card = view.$(`.rd-run-card[data-run-id="${RUN_A}"]`);
  assert.equal(card.querySelector(".rd-btn-act"), null);
  assert.equal(card.querySelector(".rd-btn-more"), null);
  assert.equal(view.buttonNamed("Acertar só esta parada"), undefined);

  const more = card.querySelector(".rd-run-more");
  assert.equal(more.getAttribute("aria-label"), "Detalhes da corrida");
  more.focus();
  await view.click(more);
  const inspector = view.$("#rd-inspector");
  assert.ok(inspector, "o inspetor nao abriu");
  assert.equal(
    inspector.getAttribute("aria-label"),
    "Detalhes da corrida de Ana",
  );
  assert.equal(
    inspector.getAttribute("aria-modal"),
    null,
    "o inspetor nunca e modal",
  );
  assert.equal(view.document.activeElement, inspector);
  assert.equal(more.getAttribute("aria-expanded"), "true");
  assert.ok(card.classList.contains("is-sel"));
  // Os fatos da parada, como o servidor os mandou.
  const stopS1 = inspector.querySelector(
    '.rd-inspector-stop[data-stop-id="s1"]',
  );
  assert.ok(stopS1);
  assert.match(spaced(stopS1), /Endereço Rua Um, 10/);
  assert.match(
    spaced(stopS1),
    /Motoboy declarou: Dinheiro · cliente entregou R\$ 100,00/,
  );
  // A acao rara so aparece depois de "Mais".
  assert.equal(view.buttonNamed("Acertar só esta parada"), undefined);
  await view.click(stopS1.querySelector(".rd-btn-more"));
  assert.ok(view.buttonNamed("Acertar só esta parada"));
  assert.equal(
    view.buttonNamed("Registrar retorno desta parada"),
    undefined,
    "sem settledAt o retorno por parada nao nasce",
  );
  // Escape fecha e o foco volta ao botao que abriu.
  await view.key(inspector, "Escape");
  assert.equal(view.$("#rd-inspector"), null);
  await view.flush();
  assert.equal(view.document.activeElement, more);
  assert.equal(
    view.mutations().length,
    0,
    "abrir e fechar o inspetor nao comanda nada",
  );
});

test("U03b: trocar de corrida com o inspetor aberto refoca o painel e, ao fechar, devolve o foco ao botao da corrida MOSTRADA", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const moreA = view.$(`.rd-run-card[data-run-id="${RUN_A}"] .rd-run-more`);
  const moreC = view.$(`.rd-run-card[data-run-id="${RUN_C}"] .rd-run-more`);
  moreA.focus();
  await view.click(moreA);
  assert.equal(
    view.$("#rd-inspector").getAttribute("aria-label"),
    "Detalhes da corrida de Ana",
  );
  assert.equal(view.document.activeElement, view.$("#rd-inspector"));
  // O operador vai ao "Mais" de Carla com o painel de Ana aberto.
  moreC.focus();
  await view.click(moreC);
  await view.flush();
  const inspector = view.$("#rd-inspector");
  assert.equal(
    inspector.getAttribute("aria-label"),
    "Detalhes da corrida de Carla",
  );
  assert.equal(
    view.document.activeElement,
    inspector,
    "o painel e refocado na corrida nova",
  );
  assert.equal(moreC.getAttribute("aria-expanded"), "true");
  assert.equal(moreA.getAttribute("aria-expanded"), "false");
  await view.key(inspector, "Escape");
  assert.equal(view.$("#rd-inspector"), null);
  await view.flush();
  assert.equal(
    view.document.activeElement,
    moreC,
    "o foco volta ao botao da corrida que estava aberta, nao ao da primeira",
  );
  assert.equal(view.mutations().length, 0);
});

test("U02b: singular do catalogo — '1/1 parada', 'Corrida de Carla · 1 de 1 parada · Na loja', 'loja e 1 parada'", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const cardC = view.$(`.rd-run-card[data-run-id="${RUN_C}"]`);
  assert.equal(text(cardC.querySelector(".rd-run-progress")), "1/1 parada");
  assert.equal(
    cardC.querySelector(".rd-run-progress").getAttribute("aria-label"),
    "1 de 1 parada concluída",
  );
  assert.equal(
    cardC.getAttribute("aria-label"),
    "Corrida de Carla · 1 de 1 parada · Na loja",
  );
  assert.equal(
    cardC.querySelector(".rd-runline").getAttribute("aria-label"),
    "Trajeto da corrida: loja e 1 parada",
  );
  // O plural continua o plural.
  const cardA = view.$(`.rd-run-card[data-run-id="${RUN_A}"]`);
  assert.equal(text(cardA.querySelector(".rd-run-progress")), "2/2 paradas");
  assert.equal(
    cardA.querySelector(".rd-runline").getAttribute("aria-label"),
    "Trajeto da corrida: loja e 2 paradas",
  );
  // A chave generica de fechar existe nos DOIS catalogos (era chave crua no aria-label).
  const { default: i18next } = await import("i18next");
  assert.equal(i18next.t("common.close"), "Fechar");
  const { default: enUS } = await import("../i18n/locales/en-US.ts");
  assert.equal(enUS.common.close, "Close");
  // O cartao montado acima prova o carregamento pt-BR da parte deliveryRun;
  // as mesmas chaves em ingles acompanham esse chunk, nao o shell da rota.
  const { default: enUSDeliveryRun } =
    await import("../i18n/locales/parts/en-US.deliveryRun.ts");
  assert.equal(
    enUSDeliveryRun.delivery.run.line.aria_one,
    "Run path: store and {{count}} stop",
  );
  assert.equal(
    enUSDeliveryRun.delivery.run.stopsProgress_one,
    "{{done}}/{{total}} stop",
  );
  assert.equal(
    enUSDeliveryRun.delivery.run.cardAria_one,
    "{{courier}}'s run · {{done}} of {{total}} stop · {{phase}}",
  );
});

/* ------------------------------------------------------------------------ */
/* U05 / U06 — recolher em uma acao                                          */
/* ------------------------------------------------------------------------ */

test("U05: o botao diz o compromisso e o valor final do servidor; zero e 'sem dinheiro em especie'", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const ctaA = view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`);
  assert.equal(text(ctaA), "Recolher R$ 100,00");
  assert.equal(ctaA.disabled, false);
  const summary = view.$(`[data-run-id="${RUN_A}"] .rd-collect-summary`);
  assert.match(
    spaced(summary),
    /Espécie esperada R\$ 100,00 R\$ 80,00 em vendas \+ R\$ 20,00 de fundo de troco/,
  );
  assert.match(
    spaced(summary),
    /Eletrônicos 1002 Pix R\$ 35,00 declarado pelo motoboy/,
  );
  const ctaC = view.$(`[data-run-id="${RUN_C}"] .rd-collect-cta`);
  assert.equal(text(ctaC), "Recolher · sem dinheiro em espécie");
  assert.match(
    spaced(view.$(`[data-run-id="${RUN_C}"] .rd-collect-summary`)),
    /Pré-pagos R\$ 60,00/,
  );
  assert.equal(view.$('[role="dialog"]'), null);
});

test("U06: um clique, um POST com If-Match, summaryVersion e chave do gesto; sem modal; duplo envio morre; recibo fica acessivel", async (t) => {
  const view = await mount(t);
  let release;
  view.handlers.deliveryRunCollect = () =>
    new Promise((resolve) => {
      release = () => {
        // O servidor fecha a corrida: ela sai de `runs[]` no refetch.
        view.state.data = {
          ...view.state.data,
          runs: [
            runA({
              version: 4,
              phase: "CLOSED",
              collectedAt: iso(0),
              returnedAt: iso(0),
              closedAt: iso(0),
              collectionReceiptId: "rcpt_000000DONE01",
            }),
            runB(),
            runC(),
          ],
        };
        resolve(settledResult(RUN_A, "rcpt_000000DONE01"));
      };
    });
  view.handlers.deliveryRunReceipt = async () =>
    receiptOf("rcpt_000000DONE01", { settled: true, at: iso(0) });
  view.handlers.deliveryRunHistory = async () =>
    historyPage([
      historyItem({
        runId: RUN_A,
        receiptId: "rcpt_000000DONE01",
        at: iso(0),
        closedAt: iso(0),
        financialState: "SETTLED",
        pendingReason: null,
        countedCashCents: 10000,
        differenceCents: 0,
      }),
    ]);
  await view.tab("collect");
  const cta = view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`);
  await view.click(cta);
  assert.equal(view.collectCalls().length, 1);
  const [tokenArg, runIdArg, body, options] = view.collectCalls()[0].args;
  assert.equal(tokenArg, TOKEN);
  assert.equal(runIdArg, RUN_A);
  assert.deepEqual(body, {
    summaryVersion: "sv-aaaaaaaa",
    expectedCashCents: 10000,
  });
  assert.equal(options.version, 3, "If-Match leva a versao da corrida");
  assert.match(
    options.idempotencyKey,
    /^delivery\.run\.collect\.run_01HXYZABCDEF\./,
  );
  assert.equal(view.$('[role="dialog"]'), null, "recolher nao abre modal");
  // Em voo: rotulo honesto, botao travado, segundo clique nao sai.
  const busy = view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`);
  assert.equal(text(busy), "Recolhendo…");
  assert.equal(busy.disabled, true);
  assert.equal(
    view.$(`[data-run-id="${RUN_A}"]`).dataset.collect,
    "collecting",
  );
  await React.act(async () => busy.click());
  await React.act(async () => busy.click());
  assert.equal(view.collectCalls().length, 1, "duplo envio");
  // A resposta chega: o recolhimento e afirmado SO agora.
  await React.act(async () => release());
  await view.flush();
  await view.flush();
  assert.equal(
    view.$(`[data-run-id="${RUN_A}"]`),
    null,
    "a corrida fechada sai de Recolher",
  );
  assert.deepEqual(view.toasts, [
    { tone: "success", message: "Corrida de Ana recolhida · recibo DONE01" },
  ]);
  assert.ok(
    view.calls.filter((call) => call.method === "deliveryMapSnapshot").length >=
      2,
    "o sucesso invalida o instantaneo",
  );
  /*
   * O caminho ate o recibo fica. 28/09/2026 (Entregas V3 6.3) — MUDANCA
   * INTENCIONAL: ele era "Recolhidas nesta sessao", uma lista que vivia so na
   * memoria da tela e sumia no reload. Agora e o HISTORICO DE CORRIDAS, lido
   * do servidor — e nada dele e lido antes do toque (V2-P30).
   */
  assert.equal(
    view.historyCalls().length,
    0,
    "o historico nao e lido sem o toque",
  );
  await view.click(historyButton(view, "collect"));
  await view.waitFor(
    () => view.$(`#rd-inspector .rr-line-button[data-history-run="${RUN_A}"]`),
    "o historico lista a corrida recolhida",
  );
  assert.equal(view.historyCalls().length, 1);
  const row = view.$(
    `#rd-inspector .rr-line-button[data-history-run="${RUN_A}"]`,
  );
  assert.match(text(row), /Ana/);
  await view.click(row);
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  const inspector = view.$("#rd-inspector");
  assert.ok(inspector);
  assert.match(spaced(inspector), /Recibo DONE01/);
  /*
   * 27/09/2026 (6.0) a tela deixou de pintar o `sub` do operador (um UUID)
   * como nome; 28/09 (6.3) o NOME chega pela projecao do servidor (6.2,
   * `times.collectedBy.name`). O id continua nunca aparecendo.
   */
  assert.match(spaced(inspector), /Recebido por Marina Caixa/);
  assert.equal(spaced(inspector).includes(OPERATOR_ID), false);
  assert.match(spaced(inspector), /Espécie Esperado R\$ 100,00/);
  const receiptCalls = view.calls.filter(
    (call) => call.method === "deliveryRunReceipt",
  );
  assert.equal(receiptCalls.length, 1);
  assert.deepEqual(receiptCalls[0].args.slice(0, 2), [TOKEN, RUN_A]);
});

/* ------------------------------------------------------------------------ */
/* U07 — o resumo mudou: o MESMO cartao redesenha                            */
/* ------------------------------------------------------------------------ */

test("U07: 409 SUMMARY_CHANGED volta ao mesmo cartao com o valor novo; o proximo toque leva versao e resumo novos e OUTRA chave", async (t) => {
  const view = await mount(t);
  const current = runA({
    version: 4,
    collect: collectA({
      expectedCashCents: 12000,
      cashSalesCents: 10000,
      summaryVersion: "sv-bbbbbbbb",
    }),
  });
  let attempt = 0;
  view.handlers.deliveryRunCollect = async () => {
    attempt += 1;
    if (attempt === 1) {
      view.state.data = { ...view.state.data, runs: [current, runB(), runC()] };
      throw new ApiError("conflict", 409, {
        code: "DELIVERY_RUN_SUMMARY_CHANGED",
        current,
      });
    }
    return settledResult(RUN_A, "rcpt_000000SECOND");
  };
  await view.tab("collect");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`));
  await view.flush();
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  assert.ok(card, "o cartao continua o mesmo");
  assert.equal(card.dataset.collect, "conflict");
  assert.equal(
    text(card.querySelector(".rd-collect-status")),
    "O resumo mudou: confira o novo valor.",
  );
  assert.equal(
    text(card.querySelector(".rd-collect-cta")),
    "Recolher R$ 120,00",
  );
  assert.equal(card.querySelector(".rd-collect-cta").disabled, false);
  assert.equal(view.$('[role="dialog"]'), null);
  assert.equal(
    view.toasts.length,
    0,
    "conflito nao vira toast: a resposta esta no cartao",
  );

  await view.click(card.querySelector(".rd-collect-cta"));
  const [first, second] = view.collectCalls();
  assert.equal(first.args[3].version, 3);
  assert.equal(second.args[3].version, 4);
  assert.deepEqual(second.args[2], {
    summaryVersion: "sv-bbbbbbbb",
    expectedCashCents: 12000,
  });
  assert.notEqual(
    first.args[3].idempotencyKey,
    second.args[3].idempotencyKey,
    "a recusa nomeada fecha o gesto: o proximo toque e outro gesto",
  );
});

/* ------------------------------------------------------------------------ */
/* P18 — o instantaneo atrasado nao desfaz a corrida do 409 (27/09/2026)     */
/* ------------------------------------------------------------------------ */

test("P18: poll que saiu ANTES do 409 chega depois, e o refetch vem de replica atrasada — o cartao fica no valor novo", async (t) => {
  const view = await mount(t);
  const current = runA({
    version: 4,
    collect: collectA({
      expectedCashCents: 12000,
      cashSalesCents: 10000,
      summaryVersion: "sv-bbbbbbbb",
    }),
  });
  await view.tab("collect");
  const card = () => view.$(`[data-run-id="${RUN_A}"]`);
  assert.equal(
    text(card().querySelector(".rd-collect-cta")),
    "Recolher R$ 100,00",
  );

  // O poll em voo: saiu com a corrida v3 e so volta quando o teste mandar.
  let releaseLate;
  let snapshotCalls = 0;
  view.handlers.deliveryMapSnapshot = () => {
    snapshotCalls += 1;
    if (snapshotCalls === 1)
      return new Promise((resolve) => {
        releaseLate = () => resolve(snapshot());
      });
    // Todo refetch depois dele: replica atrasada, ainda com a v3.
    return snapshot();
  };
  await React.act(async () => {
    void view.client.refetchQueries({ queryKey: ["delivery", "map-snapshot"] });
  });
  assert.equal(snapshotCalls, 1, "o poll esta em voo");

  view.handlers.deliveryRunCollect = async () => {
    throw new ApiError("conflict", 409, {
      code: "DELIVERY_RUN_SUMMARY_CHANGED",
      current,
    });
  };
  const wait = (ms) =>
    React.act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  await React.act(async () => card().querySelector(".rd-collect-cta").click());
  await wait(10);
  assert.equal(card().dataset.collect, "conflict");
  assert.equal(
    text(card().querySelector(".rd-collect-cta")),
    "Recolher R$ 120,00",
  );

  // O poll velho chega DEPOIS do 409 (antes da invalidacao coalescida).
  await React.act(async () => releaseLate());
  await wait(10);
  assert.equal(
    text(card().querySelector(".rd-collect-cta")),
    "Recolher R$ 120,00",
    "a resposta atrasada nao desfaz a versao 4",
  );

  // A invalidacao pedida pelo 409 roda e a replica ainda responde a v3.
  await view.flush();
  await view.flush();
  await view.flush();
  assert.ok(snapshotCalls >= 2, "o 409 pediu o refetch");
  assert.equal(
    text(card().querySelector(".rd-collect-cta")),
    "Recolher R$ 120,00",
  );
  const cached = view.client.getQueryData(["delivery", "map-snapshot", false]);
  assert.equal(cached.runs.find((run) => run.id === RUN_A).version, 4);

  // Quando o servidor finalmente manda uma versao maior, ela vence.
  const v5 = runA({
    version: 5,
    collect: collectA({
      expectedCashCents: 15000,
      cashSalesCents: 13000,
      summaryVersion: "sv-cccccccc",
    }),
  });
  view.handlers.deliveryMapSnapshot = () => ({
    ...snapshot(),
    runs: [v5, runB(), runC()],
  });
  await React.act(async () => {
    await view.client.refetchQueries({
      queryKey: ["delivery", "map-snapshot"],
    });
  });
  await view.flush();
  assert.equal(
    text(card().querySelector(".rd-collect-cta")),
    "Recolher R$ 150,00",
  );
});

/* ------------------------------------------------------------------------ */
/* U08 — metodo desconhecido resolvido inline                                */
/* ------------------------------------------------------------------------ */

test("U08: sem forma de pagamento nao ha numero; resolver inline projeta o valor e viaja em `resolutions`", async (t) => {
  const data = snapshot();
  data.runs[0] = runA({
    phase: "AT_STORE",
    collect: collectA({
      eligible: false,
      expectedCashCents: null,
      electronic: [],
      unknown: [{ deliveryId: "s2", remainingCents: 3500 }],
      blockers: [
        { code: "PAYMENT_UNKNOWN", deliveryId: "s2", message: "sem forma" },
      ],
    }),
  });
  const view = await mount(t, { data });
  view.handlers.deliveryRunCollect = async () =>
    settledResult(RUN_A, "rcpt_000000RESOLV");
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  const cta = () => card.querySelector(".rd-collect-cta");
  assert.equal(text(cta()), "Resolver pagamento e recolher");
  assert.equal(cta().disabled, true);
  assert.equal(
    text(card.querySelector(".rd-collect-cash strong")),
    "—",
    "nulo e nulo, nunca zero",
  );
  const unknown = card.querySelector(
    '.rd-collect-unknown[data-delivery-id="s2"]',
  );
  assert.match(
    text(unknown.querySelector("legend")),
    /Como o cliente pagou em 1002\? R\$ 35,00 a receber/,
  );

  // Eletronico: o valor em especie nao muda.
  await view.click(
    unknown.querySelector('.rd-collect-method[data-method="pix"]'),
  );
  assert.equal(text(cta()), "Recolher R$ 100,00");
  assert.equal(cta().disabled, false);

  // Dinheiro: pede o que o cliente entregou e o valor entra na especie.
  await view.click(
    unknown.querySelector('.rd-collect-method[data-method="cash"]'),
  );
  assert.equal(text(cta()), "Resolver pagamento e recolher");
  const tendered = unknown.querySelector("input");
  assert.ok(tendered, "o campo do dinheiro entregue");
  await view.type(tendered, "20,00");
  assert.equal(cta().disabled, true, "menos que o restante nao fecha");
  await view.type(tendered, "35,00");
  assert.equal(text(cta()), "Recolher R$ 135,00");
  await view.click(cta());
  const [, , body] = view.collectCalls()[0].args;
  assert.deepEqual(body, {
    summaryVersion: "sv-aaaaaaaa",
    expectedCashCents: 13500,
    resolutions: [
      { deliveryId: "s2", paymentMethod: "CASH", tenderedCents: 3500 },
    ],
  });
});

/* ------------------------------------------------------------------------ */
/* U09 — registrar diferenca                                                 */
/* ------------------------------------------------------------------------ */

test("U09: 'Registrar diferenca' pede valor contado e motivo, e viaja no mesmo POST", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () =>
    settledResult(RUN_A, "rcpt_000000DIFF01");
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  const cta = () => card.querySelector(".rd-collect-cta");
  await view.click(card.querySelector(".rd-collect-difference-toggle"));
  assert.equal(cta().disabled, true, "aberta sem valor, nao fecha");
  const received = card.querySelector(
    ".rd-collect-difference .rd-collect-money input",
  );
  const reason = card.querySelector(".rd-collect-reason");
  await view.type(received, "90,00");
  assert.equal(cta().disabled, true, "sem motivo, nao fecha");
  await view.type(reason, "faltou troco");
  assert.equal(cta().disabled, false);
  assert.equal(
    text(cta()),
    "Recolher R$ 100,00",
    "o compromisso continua o do servidor",
  );
  await view.click(cta());
  const [, , body] = view.collectCalls()[0].args;
  assert.deepEqual(body, {
    summaryVersion: "sv-aaaaaaaa",
    expectedCashCents: 10000,
    receivedCashCents: 9000,
    note: "faltou troco",
  });
});

/* ------------------------------------------------------------------------ */
/* U10 — resposta perdida: confirmar, nunca afirmar                          */
/* ------------------------------------------------------------------------ */

test("U10a: timeout vira 'Confirmando…' e a releitura da corrida decide — gravou, entao recolhida", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => {
    throw new ApiError("timeout", 0, null, "timeout", "request_timeout");
  };
  view.handlers.deliveryRun = async () =>
    runA({
      version: 4,
      phase: "CLOSED",
      collectedAt: iso(0),
      returnedAt: iso(0),
      collectionReceiptId: "rcpt_000000TIME01",
    });
  view.handlers.deliveryRunReceipt = async () =>
    receiptOf("rcpt_000000TIME01", { settled: true, at: iso(0) });
  view.handlers.deliveryRunHistory = async () =>
    historyPage([
      historyItem({
        runId: RUN_A,
        receiptId: "rcpt_000000TIME01",
        at: iso(0),
        closedAt: iso(0),
        financialState: "SETTLED",
        pendingReason: null,
      }),
    ]);
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  await view.flush();
  const runReads = view.calls.filter((call) => call.method === "deliveryRun");
  assert.equal(runReads.length, 1, "a verdade e relida do servidor");
  assert.deepEqual(runReads[0].args.slice(0, 2), [TOKEN, RUN_A]);
  /*
   * 27/09/2026 (P18) — MUDANCA INTENCIONAL DESTA ASSERCAO. A releitura diz
   * que a corrida foi recolhida e FECHOU (v4, CLOSED, com recibo); o
   * instantaneo deste teste continua na v3. Ate o P18 esse instantaneo
   * atrasado sobrescrevia a v4 e RESSUSCITAVA o cartao em "Recolher" — era
   * so por isso que "Corrida recolhida" aparecia no cartao. Agora a versao
   * maior fica: a corrida fechada sai da vista de trabalho (nenhum refetch
   * velho a traz de volta), e o que prova "recolhida" e o recibo que o
   * servidor gravou, com o id dele — desde 28/09 (6.3) pelo historico de
   * corridas, que substituiu "Recolhidas nesta sessao".
   */
  await view.flush();
  assert.equal(
    view.$(`.rd-run-card[data-run-id="${RUN_A}"]`),
    null,
    "fechada pelo servidor, a corrida saiu de Recolher e nao voltou com o instantaneo v3",
  );
  assert.equal(
    view.client
      .getQueryData(["delivery", "map-snapshot", false])
      .runs.find((run) => run.id === RUN_A).version,
    4,
  );
  await view.click(historyButton(view, "collect"));
  await view.waitFor(
    () => view.$(`#rd-inspector .rr-line-button[data-history-run="${RUN_A}"]`),
    "o caminho ate o recibo fica",
  );
  const row = view.$(
    `#rd-inspector .rr-line-button[data-history-run="${RUN_A}"]`,
  );
  assert.match(text(row), /Ana/);
  await view.click(row);
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  const receiptReads = view.calls.filter(
    (call) => call.method === "deliveryRunReceipt",
  );
  assert.equal(receiptReads.length, 1);
  assert.deepEqual(receiptReads[0].args.slice(0, 2), [TOKEN, RUN_A]);
  assert.match(
    spaced(view.$("#rd-inspector")),
    /Recibo TIME01/,
    "o recibo aberto e o id que o servidor gravou",
  );
  assert.equal(
    view.toasts.length,
    0,
    "nada e afirmado alem do que o servidor gravou",
  );
});

test("U10b: timeout sem gravacao devolve o botao com a MESMA chave; releitura que falha diz 'conferir de novo'", async (t) => {
  const view = await mount(t);
  let collectAttempt = 0;
  view.handlers.deliveryRunCollect = async () => {
    collectAttempt += 1;
    if (collectAttempt === 1) throw new ApiError("network", 0, null);
    return settledResult(RUN_A, "rcpt_000000RETRY1");
  };
  let readAttempt = 0;
  view.handlers.deliveryRun = async () => {
    readAttempt += 1;
    if (readAttempt === 1) throw new ApiError("network", 0, null);
    return runA();
  };
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  await view.flush();
  assert.equal(card.dataset.collect, "uncertain");
  assert.equal(
    text(card.querySelector(".rd-collect-status span")),
    "A resposta não chegou. Conferindo com o servidor antes de repetir.",
  );
  await view.click(view.buttonNamed("Conferir de novo"));
  await view.flush();
  assert.equal(card.dataset.collect, "idle", "sem collectedAt o botao volta");
  await view.click(card.querySelector(".rd-collect-cta"));
  const [first, second] = view.collectCalls();
  assert.equal(
    first.args[3].idempotencyKey,
    second.args[3].idempotencyKey,
    "e o mesmo gesto: a retentativa carrega a mesma chave",
  );
});

test("U10c: timeout e a releitura volta com OUTRA versao: a chave fecha, o cartao pede outro toque (nunca 409 de fingerprint)", async (t) => {
  const view = await mount(t);
  let collectAttempt = 0;
  view.handlers.deliveryRunCollect = async () => {
    collectAttempt += 1;
    if (collectAttempt === 1)
      throw new ApiError("timeout", 0, null, "timeout", "request_timeout");
    return settledResult(RUN_A, "rcpt_000000BASE01");
  };
  // Alguem mexeu numa parada em outro aparelho: versao 4, mesmo resumo, nada recolhido.
  // O servidor e um so: o instantaneo seguinte diz o mesmo que a releitura.
  view.handlers.deliveryRun = async () => {
    const current = runA({ version: 4 });
    view.state.data = { ...view.state.data, runs: [current, runB(), runC()] };
    return current;
  };
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  await view.flush();
  assert.equal(card.dataset.collect, "conflict", "base diferente = gesto novo");
  assert.equal(
    text(card.querySelector(".rd-collect-status span")),
    "A corrida mudou em outro aparelho: confira o novo valor.",
  );
  assert.equal(
    card.querySelector(".rd-collect-cta").disabled,
    false,
    "o toque seguinte e oferecido",
  );
  await view.click(card.querySelector(".rd-collect-cta"));
  const [first, second] = view.collectCalls();
  assert.equal(first.args[3].version, 3);
  assert.equal(second.args[3].version, 4, "If-Match leva a versao relida");
  assert.notEqual(
    first.args[3].idempotencyKey,
    second.args[3].idempotencyKey,
    "a base mudou: a mesma chave sobre outra base seria o fingerprint recusado",
  );
  assert.equal(card.dataset.collect, "done");
});

test("U10d: timeout e a releitura volta com OUTRO resumo: 'O resumo mudou', valor novo no botao, chave nova", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => {
    throw new ApiError("timeout", 0, null, "timeout", "request_timeout");
  };
  view.handlers.deliveryRun = async () => {
    const current = runA({
      collect: collectA({
        expectedCashCents: 12000,
        cashSalesCents: 10000,
        summaryVersion: "sv-bbbbbbbb",
      }),
    });
    view.state.data = { ...view.state.data, runs: [current, runB(), runC()] };
    return current;
  };
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  await view.flush();
  assert.equal(card.dataset.collect, "conflict");
  assert.equal(
    text(card.querySelector(".rd-collect-status span")),
    "O resumo mudou: confira o novo valor.",
  );
  assert.equal(
    text(card.querySelector(".rd-collect-cta")),
    "Recolher R$ 120,00",
    "o valor relido, nao o mostrado",
  );
  assert.equal(view.toasts.length, 0, "conflito nao vira toast nem 'falhou'");
});

test("U10e: 504 do gateway sem `code` e incerteza, nao recusa: 'Confirmando…', releitura, e a MESMA chave na retentativa", async (t) => {
  const view = await mount(t);
  let collectAttempt = 0;
  view.handlers.deliveryRunCollect = async () => {
    collectAttempt += 1;
    if (collectAttempt === 1)
      throw new ApiError("gateway", 504, "<html>Gateway Time-out</html>");
    return settledResult(RUN_A, "rcpt_000000GW0001");
  };
  view.handlers.deliveryRun = async () => runA();
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  await view.flush();
  assert.equal(
    view.calls.filter((call) => call.method === "deliveryRun").length,
    1,
    "a verdade e relida do servidor antes de qualquer toque",
  );
  assert.equal(
    card.dataset.collect,
    "idle",
    "mesma base e nada gravado: o botao volta",
  );
  assert.equal(
    view.toasts.length,
    0,
    "nenhum 'Nao foi possivel recolher' para uma resposta que nao veio do servidor",
  );
  await view.click(card.querySelector(".rd-collect-cta"));
  const [first, second] = view.collectCalls();
  assert.equal(
    first.args[3].idempotencyKey,
    second.args[3].idempotencyKey,
    "o mesmo gesto, a mesma chave",
  );
  assert.equal(card.dataset.collect, "done");
});

test("U10f: IDEMPOTENCY_COMMAND_PENDING / OUTCOME_UNKNOWN nao rodam a chave; FINGERPRINT_MISMATCH pede outro toque", async (t) => {
  const view = await mount(t);
  const codes = [
    { code: "IDEMPOTENCY_COMMAND_PENDING", leaseExpiresAt: iso(-1) },
    { code: "IDEMPOTENCY_OUTCOME_UNKNOWN" },
  ];
  let collectAttempt = 0;
  view.handlers.deliveryRunCollect = async () => {
    collectAttempt += 1;
    if (collectAttempt <= 2)
      throw new ApiError("conflict", 409, codes[collectAttempt - 1]);
    if (collectAttempt === 3)
      throw new ApiError("conflict", 409, {
        code: "IDEMPOTENCY_FINGERPRINT_MISMATCH",
      });
    return settledResult(RUN_A, "rcpt_000000IDEM01");
  };
  view.handlers.deliveryRun = async () => runA();
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  const cta = () => card.querySelector(".rd-collect-cta");
  await view.click(cta());
  await view.flush();
  assert.equal(
    card.dataset.collect,
    "idle",
    "PENDING: relido, nada gravado, botao de volta",
  );
  await view.click(cta());
  await view.flush();
  assert.equal(card.dataset.collect, "idle", "OUTCOME_UNKNOWN: idem");
  await view.click(cta());
  await view.flush();
  assert.equal(
    card.dataset.collect,
    "conflict",
    "FINGERPRINT: a chave desta base nao serve mais",
  );
  assert.equal(
    text(card.querySelector(".rd-collect-status span")),
    "A corrida mudou em outro aparelho: confira o novo valor.",
  );
  await view.click(cta());
  const keys = view.collectCalls().map((call) => call.args[3].idempotencyKey);
  assert.equal(keys.length, 4);
  assert.equal(keys[0], keys[1], "PENDING nao roda a chave");
  assert.equal(keys[1], keys[2], "OUTCOME_UNKNOWN nao roda a chave");
  assert.notEqual(keys[2], keys[3], "FINGERPRINT fecha o gesto: chave nova");
  assert.equal(view.toasts.length, 1, "so o sucesso final vira toast");
  assert.equal(view.toasts[0].tone, "success");
});

test("U10g: releitura que diz 'recolhida' SEM recibo: 'Corrida recolhida', mas sem 'Ver recibo' inventado", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => {
    throw new ApiError("timeout", 0, null, "timeout", "request_timeout");
  };
  // Recolhida (collectedAt) mas ainda na loja e sem recibo gravado: fica em
  // "Recolher" — e o instantaneo seguinte diz o mesmo que a releitura.
  view.handlers.deliveryRun = async () => {
    const current = runA({
      version: 4,
      phase: "AT_STORE",
      collectedAt: iso(0),
      returnedAt: iso(0),
      collectionReceiptId: null,
    });
    view.state.data = { ...view.state.data, runs: [current, runB(), runC()] };
    return current;
  };
  await view.tab("collect");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`));
  await view.flush();
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  assert.ok(card, "o cartao continua em Recolher");
  assert.equal(card.dataset.collect, "done");
  assert.match(
    text(card.querySelector(".rd-collect-done")),
    /Corrida recolhida/,
  );
  assert.equal(
    view.buttonNamed("Ver recibo"),
    undefined,
    "sem id de recibo nao ha botao para um recibo que nao existe",
  );
  assert.equal(
    view.calls.filter((call) => call.method === "deliveryRunReceipt").length,
    0,
  );
});

test("U10h: releitura que diz 'recolhida' COM recibo oferece 'Ver recibo' com o id do servidor", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => {
    throw new ApiError("timeout", 0, null, "timeout", "request_timeout");
  };
  view.handlers.deliveryRun = async () =>
    runA({
      version: 4,
      phase: "AT_STORE",
      collectedAt: iso(0),
      returnedAt: iso(0),
      settlementPendingReason: "CASH_REGISTER_CLOSED",
      collectionReceiptId: "rcpt_000000PENDRC",
    });
  view.handlers.deliveryRunReceipt = async () =>
    receiptOf("rcpt_000000PENDRC", { at: iso(0) });
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  await view.flush();
  assert.equal(card.dataset.collect, "pending");
  const receipt = view.buttonNamed("Ver recibo");
  assert.ok(receipt);
  await view.click(receipt);
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  assert.match(spaced(view.$("#rd-inspector")), /Recibo PENDRC/);
});

/* ------------------------------------------------------------------------ */
/* U11 — caixa fechado                                                       */
/* ------------------------------------------------------------------------ */

test("U11: caixa fechado e 200 PENDING — retorno registrado, acerto pendente, 'Acertar agora'", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => ({
    ...settledResult(RUN_A, "rcpt_000000PEND01"),
    settlement: "PENDING",
    settlementPendingReason: "CASH_REGISTER_CLOSED",
    closed: false,
  });
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  assert.equal(card.dataset.collect, "pending");
  assert.equal(
    text(card.querySelector(".rd-collect-status span")),
    "Retorno registrado · acerto pendente: caixa fechado",
  );
  assert.equal(text(card.querySelector(".rd-collect-cta")), "Acertar agora");
  assert.ok(view.buttonNamed("Ver recibo"));
  assert.equal(view.toasts.length, 0, "pendente nao e sucesso");
});

test("R2-B10: 'Acertar agora' obedece a regra do botao principal — sem resumo, bloqueada ou sem forma: desativado e explicado", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => ({
    ...settledResult(RUN_A, "rcpt_000000PEND02"),
    settlement: "PENDING",
    settlementPendingReason: "CASH_REGISTER_CLOSED",
    closed: false,
  });
  await view.tab("collect");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`));
  const card = () => view.$(`[data-run-id="${RUN_A}"]`);
  assert.equal(card().dataset.collect, "pending");
  assert.equal(
    card().querySelector(".rd-collect-cta").disabled,
    false,
    "com resumo, acertar e possivel",
  );

  // 1) O servidor relido nao manda o resumo: nada a mandar, e o cartao DIZ.
  const withoutSummary = snapshot();
  withoutSummary.runs = [
    runA({
      version: 4,
      settlementPendingReason: "CASH_REGISTER_CLOSED",
      collect: null,
    }),
    runB(),
    runC(),
  ];
  await view.pushSnapshot(withoutSummary);
  assert.equal(card().dataset.collect, "pending");
  const cta = card().querySelector(".rd-collect-cta");
  assert.equal(text(cta), "Acertar agora");
  assert.equal(cta.disabled, true, "sem resumo o botao nao nasce habilitado");
  const note = card().querySelector(".rd-collect-unavailable");
  assert.equal(
    text(note),
    "Resumo do recolhimento indisponível nesta versão do servidor.",
  );
  assert.ok(note.id, "o motivo tem id");
  assert.equal(cta.getAttribute("aria-describedby"), note.id);
  assert.equal(cta.getAttribute("title"), text(note));
  const before = view.collectCalls().length;
  await view.click(cta);
  assert.equal(view.collectCalls().length, before, "nenhum POST calado");

  // 2) Bloqueio do servidor (parada ainda na rua): desativado, pendencia listada.
  const blocked = snapshot();
  blocked.runs = [
    runA({
      version: 5,
      settlementPendingReason: "CASH_REGISTER_CLOSED",
      collect: collectA({
        eligible: false,
        blockers: [
          { code: "STOP_PENDING", deliveryId: "s2", message: "na rua" },
        ],
      }),
    }),
    runB(),
    runC(),
  ];
  await view.pushSnapshot(blocked);
  assert.equal(card().querySelector(".rd-collect-cta").disabled, true);
  assert.equal(
    card().querySelector(".rd-collect-cta").hasAttribute("aria-describedby"),
    false,
  );
  assert.match(
    text(card().querySelector(".rd-collect-blockers")),
    /1002 ainda na rua/,
  );

  // 3) Forma de pagamento desconhecida: desativado ate responder a pergunta.
  const unknown = snapshot();
  unknown.runs = [
    runA({
      version: 6,
      settlementPendingReason: "CASH_REGISTER_CLOSED",
      collect: collectA({
        expectedCashCents: null,
        unknown: [{ deliveryId: "s2", remainingCents: 3500 }],
        blockers: [{ code: "PAYMENT_UNKNOWN", deliveryId: "s2", message: "?" }],
      }),
    }),
    runB(),
    runC(),
  ];
  await view.pushSnapshot(unknown);
  assert.equal(card().querySelector(".rd-collect-cta").disabled, true);
  await view.click(
    card().querySelector(
      '.rd-collect-unknown[data-delivery-id="s2"] .rd-collect-method[data-method="pix"]',
    ),
  );
  assert.equal(text(card().querySelector(".rd-collect-cta")), "Acertar agora");
  assert.equal(
    card().querySelector(".rd-collect-cta").disabled,
    false,
    "respondida a forma, acertar volta",
  );
  assert.equal(view.collectCalls().length, before);
});

/* ------------------------------------------------------------------------ */
/* Entregas V3 6.0 — o cartao le o SERVIDOR, nao a memoria da sessao         */
/* ------------------------------------------------------------------------ */

test("V3-FIN05 (6.0): recarregada, a corrida com acerto pendente diz 'Acertar agora' e oferece 'Ver recibo' pelos campos do servidor", async (t) => {
  // A tela acabou de montar: nenhum estado de sessao, so o instantaneo.
  const data = snapshot();
  data.runs[0] = runA({
    version: 4,
    phase: "AT_STORE",
    collectedAt: iso(5),
    returnedAt: iso(5),
    collectionReceiptId: "rcpt_000000SRVPND",
    settlementPendingReason: "CASH_REGISTER_CLOSED",
  });
  const view = await mount(t, { data });
  view.handlers.deliveryRunReceipt = async () => receiptOf("rcpt_000000SRVPND");
  view.handlers.deliveryRunCollect = async () =>
    settledResult(RUN_A, "rcpt_000000SRVST2");
  await view.tab("collect");
  const card = () => view.$(`[data-run-id="${RUN_A}"]`);
  assert.ok(card(), "a corrida pendente continua em Recolher");
  assert.equal(
    card().dataset.collect,
    "idle",
    "nada veio da memoria da sessao",
  );
  const cta = card().querySelector(".rd-collect-cta");
  assert.equal(
    text(cta),
    "Acertar agora",
    "o acerto pendente e o do servidor, nao 'Recolher R$ …'",
  );
  assert.equal(cta.disabled, false);

  const receipt = [...card().querySelectorAll("button")].find(
    (button) => text(button) === "Ver recibo",
  );
  assert.ok(
    receipt,
    "o recibo que o servidor gravou fica acessivel depois do reload",
  );
  await view.click(receipt);
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  const reads = view.calls.filter(
    (call) => call.method === "deliveryRunReceipt",
  );
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].args.slice(0, 2), [TOKEN, RUN_A]);
  assert.match(spaced(view.$("#rd-inspector")), /Recibo SRVPND/);
  // FIN05 (6.3): o recibo pendente diz acerto pendente e nunca acertada.
  const pendingReceipt = spaced(view.$("#rd-inspector .rr-receipt"));
  assert.match(pendingReceipt, /Recolhida · acerto pendente \(caixa fechado\)/);
  for (const banned of [/Encerrada/, /\bPago\b/, /SETTLED/]) {
    assert.doesNotMatch(pendingReceipt, banned);
  }

  // "Acertar agora" e o comando de sempre, com a versao e o resumo do servidor.
  await view.click(card().querySelector(".rd-collect-cta"));
  assert.equal(view.collectCalls().length, 1);
  const [, runIdArg, body, options] = view.collectCalls()[0].args;
  assert.equal(runIdArg, RUN_A);
  assert.deepEqual(body, {
    summaryVersion: "sv-aaaaaaaa",
    expectedCashCents: 10000,
  });
  assert.equal(options.version, 4);
});

/*
 * 28/09/2026 (Entregas V3 6.3) — MUDANCA INTENCIONAL. No 6.0 o recibo passou a
 * mostrar so a hora porque o servidor mandava o `sub` do operador (um UUID) e
 * nenhum nome; a regra dizia "ate os nomes chegarem". Eles chegaram com a
 * projecao do 6.2 (`times.collectedBy.name`, um lote so de nomes). A regra que
 * fica e a de sempre: o id NUNCA aparece — com nome, o nome; sem nome, a frase
 * que diz que nao ha nome.
 */
test("6.0/6.3: o recibo pinta o NOME de quem recebeu, nunca o id do operador", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => ({
    ...settledResult(RUN_A, "rcpt_000000OPERID"),
    settlement: "PENDING",
    settlementPendingReason: "CASH_REGISTER_CLOSED",
    closed: false,
  });
  view.handlers.deliveryRunReceipt = async () => receiptOf("rcpt_000000OPERID");
  await view.tab("collect");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`));
  await view.click(view.buttonNamed("Ver recibo"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  const inspector = spaced(view.$("#rd-inspector"));
  assert.match(inspector, /Recibo OPERID/);
  assert.match(inspector, /Recebido por Marina Caixa/);
  assert.match(
    inspector,
    /Recebido no balcão \d{2}\/\d{2}\/\d{4},? \d{2}:\d{2}/,
  );
  assert.equal(inspector.includes(OPERATOR_ID), false, "um UUID nao e um nome");
});

test("6.3: sem nome no servidor, o recibo diz que nao ha nome — e ainda nunca pinta o id", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => ({
    ...settledResult(RUN_A, "rcpt_000000NONAME"),
    settlement: "PENDING",
    settlementPendingReason: "CASH_REGISTER_CLOSED",
    closed: false,
  });
  const unnamed = operator({ name: null });
  view.handlers.deliveryRunReceipt = async () => {
    const receipt = receiptOf("rcpt_000000NONAME");
    return {
      ...receipt,
      times: { ...receipt.times, collectedBy: unnamed, returnedBy: unnamed },
      revisions: receipt.revisions.map((entry) => ({
        ...entry,
        actor: unnamed,
      })),
    };
  };
  await view.tab("collect");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`));
  await view.click(view.buttonNamed("Ver recibo"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  const inspector = spaced(view.$("#rd-inspector"));
  assert.match(inspector, /Recebido por operador sem nome registrado/);
  assert.equal(inspector.includes(OPERATOR_ID), false, "um UUID nao e um nome");
});

/* ------------------------------------------------------------------------ */
/* U13 / U14 — permissao e servidor fora                                     */
/* ------------------------------------------------------------------------ */

test("U13: recolher exige delivery.deliver E delivery.return — sem as duas o resumo aparece e o botao nao nasce", async (t) => {
  const view = await mount(t, {
    permissions: ["delivery.view", "delivery.deliver"],
  });
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  assert.ok(card.querySelector(".rd-collect-summary"));
  assert.equal(card.querySelector(".rd-collect-cta"), null);
  assert.equal(card.querySelector(".rd-collect-difference"), null);
});

test("U14: consulta que falha com dados na tela trava o comando e diz a idade; nada e zerado", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  view.handlers.deliveryMapSnapshot = async () => {
    throw new ApiError("down", 503, null);
  };
  await React.act(async () => {
    await view.client.refetchQueries({
      queryKey: ["delivery", "map-snapshot"],
    });
  });
  await view.flush();
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  assert.ok(card, "os dados anteriores continuam na tela");
  assert.equal(card.querySelector(".rd-collect-cta").disabled, true);
  assert.match(
    text(card),
    /Sem conexão com o servidor: recolha quando a conexão voltar\./,
  );
  const stale = view.$(".rd-dock-stale");
  assert.ok(stale, "a idade dos dados e dita");
  assert.equal(stale.hasAttribute("data-failed"), true);
  assert.match(text(stale), /^Dados de \d{2}:\d{2}/);
  assert.ok(view.buttonNamed("Atualizar agora"));
  assert.equal(view.collectCalls().length, 0);
});

/* ------------------------------------------------------------------------ */
/* U23 — teclado                                                             */
/* ------------------------------------------------------------------------ */

test("U23: setas/Home/End movem o foco entre cartoes; Enter abre o inspetor; Escape fecha; nenhuma tecla comanda", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const [cardA, cardC] = view.$$('[data-band="collect"] > .rd-run-card');
  assert.equal(cardA.getAttribute("tabindex"), "0");
  cardA.focus();
  await view.key(cardA, "ArrowDown");
  assert.equal(view.document.activeElement, cardC);
  await view.key(cardC, "ArrowDown");
  assert.equal(view.document.activeElement, cardC, "no fim, fica");
  await view.key(cardC, "Home");
  assert.equal(view.document.activeElement, cardA);
  await view.key(cardA, "End");
  assert.equal(view.document.activeElement, cardC);
  await view.key(cardC, "ArrowUp");
  assert.equal(view.document.activeElement, cardA);
  await view.key(cardA, "Enter");
  await view.flush();
  assert.ok(view.$("#rd-inspector"));
  assert.equal(
    view.$("#rd-inspector").getAttribute("aria-label"),
    "Detalhes da corrida de Ana",
  );
  await view.key(view.$("#rd-inspector"), "Escape");
  assert.equal(view.$("#rd-inspector"), null);
  // Escape com o inspetor fechado nao recolhe nem cancela nada.
  await view.key(cardA, "Escape");
  await view.key(view.document.body, "Escape");
  assert.equal(view.mutations().length, 0);
  assert.ok(view.$(`[data-run-id="${RUN_A}"]`));
});

/* ------------------------------------------------------------------------ */
/* M01 — estados honestos: esqueleto, erro, servidor anterior                */
/* ------------------------------------------------------------------------ */

test("M01a: antes do instantaneo a doca diz 'Carregando operacao' — nenhum zero, nenhuma fila limpa", async (t) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const data = snapshot();
  const view = await mount(t, {
    data,
    snapshotHandler: () => gate.then(() => data),
  });
  const skeleton = view.$(".rd-dock-skeleton");
  assert.ok(skeleton);
  assert.equal(skeleton.getAttribute("role"), "status");
  assert.match(text(skeleton), /^Carregando operação/);
  assert.equal(
    view.$(".rd-empty"),
    null,
    "fila limpa sem instantaneo seria mentira",
  );
  assert.equal(
    view.$(".rd-tab b"),
    null,
    "contagem sem instantaneo seria zero inventado",
  );
  assert.equal(
    view.$(".rd-tab[data-late]"),
    null,
    "atraso sem instantaneo seria invencao",
  );
  assert.equal(
    view.$(".rd-dock-overview"),
    null,
    "sem instantaneo, nem dinheiro nem ordenar",
  );
  await React.act(async () => release());
  await view.flush();
  assert.equal(view.$(".rd-dock-skeleton"), null);
  assert.equal(text(view.$('.rd-tab[data-tone="collect"] b')), "2");
});

test("M01b: sem instantaneo E com falha, o erro e a unica coisa na doca; 'Tentar de novo' recarrega", async (t) => {
  let attempt = 0;
  const data = snapshot();
  const view = await mount(t, {
    data,
    snapshotHandler: async () => {
      attempt += 1;
      if (attempt === 1) throw new ApiError("down", 503, null);
      return data;
    },
  });
  const error = view.$(".rd-dock-error");
  assert.ok(error);
  assert.equal(error.getAttribute("role"), "alert");
  assert.match(text(error), /Não foi possível carregar a operação\./);
  assert.equal(view.$(".rd-empty"), null);
  assert.equal(view.$(".rd-dock-skeleton"), null);
  await view.click(view.buttonNamed("Tentar de novo"));
  assert.equal(view.$(".rd-dock-error"), null);
  assert.equal(attempt, 2);
  assert.match(text(view.$(".rd-empty")), /Fila limpa/);
});

test("M01c: servidor anterior (sem runs) — a parada nasce solo, sem codigo inventado e sem valor inventado", async (t) => {
  /*
   * Desde o 5.4 (Entregas V3, D10) o navegador nao agrupa mais paradas sem
   * corrida do servidor (o C2 foi apagado): cada parada na rua sem `runs[]`
   * vira um cartao SOLO (`solo:<id>`), legado e sem resumo. O que M01c
   * guarda continua igual: nenhum codigo e nenhum valor inventados.
   */
  const data = snapshot();
  delete data.runs;
  for (const delivery of data.deliveries) delivery.runId = null;
  const view = await mount(t, { data });
  await view.tab("collect");
  // Carla relatou a volta: e a unica parada com fato de presenca.
  const cards = view.$$(".rd-run-card");
  assert.deepEqual(
    cards.map((card) => card.dataset.runId),
    ["solo:s4"],
  );
  const card = cards[0];
  assert.equal(text(card.querySelector(".rd-run-code")), "legado");
  assert.equal(card.querySelector(".rd-collect-cta"), null);
  assert.equal(
    text(card.querySelector(".rd-collect-unavailable")),
    "Resumo do recolhimento indisponível nesta versão do servidor.",
  );
  assert.equal(
    card.querySelector(".rd-collect-summary"),
    null,
    "nenhum numero sem resumo",
  );
  await view.tab("dispatched");
  // As duas paradas de Ana (s1, s2) NAO viram uma corrida inventada aqui:
  // cada uma aparece sozinha, como o servidor as deixou.
  assert.deepEqual(
    view
      .$$(".rd-run-card")
      .map((card) => card.dataset.runId)
      .sort(),
    ["solo:s1", "solo:s2", "solo:s3"].sort(),
  );
});

/* ------------------------------------------------------------------------ */
/* M05 / M06 — ancoragem                                                     */
/* ------------------------------------------------------------------------ */

test("M05/M06: com um cartao selecionado a ordem congela; o que chega entra no fim como 'N novas' ate reordenar", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const order = () =>
    view
      .$$('[data-band="collect"] > .rd-run-card')
      .map((card) => card.dataset.runId);
  assert.deepEqual(order(), [RUN_A, RUN_C]);
  await view.click(
    view.$(`[data-run-id="${RUN_A}"] .rd-runline-node[data-stop-id="s1"]`),
  );
  const runD = runC({
    id: "run_01HNEWDDDDDDDD",
    courierId: "courier-d",
    stopIds: ["s5"],
    dispatchedAt: iso(20),
  });
  const next = snapshot();
  next.couriers.push(courier({ id: "courier-d", name: "Duda" }));
  next.deliveries.push(
    stop({
      id: "s5",
      code: "1005",
      customerName: "Cliente Cinco",
      courierId: "courier-d",
      courierName: "Duda",
      dispatchedAt: iso(20),
      runId: runD.id,
      courierReportedReturnAt: iso(1),
    }),
  );
  next.runs = [runD, runA(), runC()];
  await view.pushSnapshot(next);
  assert.deepEqual(
    order(),
    [RUN_A, RUN_C, runD.id],
    "a nova entra no fim, a ordem nao muda debaixo da mao",
  );
  const chip = view.$(".rd-band-new");
  assert.ok(chip);
  assert.equal(text(chip), "1 nova · Reordenar");
  await view.click(chip);
  assert.deepEqual(
    order(),
    [runD.id, RUN_A, RUN_C],
    "reordenar aplica a ordem do servidor",
  );
  assert.equal(view.$(".rd-band-new"), null);
  assert.ok(view.calls.every((call) => call.method === "deliveryMapSnapshot"));
});

test("M06b: com um cartao selecionado, trocar o recorte (ficha ou busca) NAO e 'N novas': o recorte novo reinicia a ancoragem", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const order = () =>
    view
      .$$('[data-band="collect"] > .rd-run-card:not([hidden])')
      .map((card) => card.dataset.runId);
  assert.deepEqual(order(), [RUN_A, RUN_C]);
  // A ficha de Carla pressionada recorta a vista para a corrida dela...
  const fiche = (name) =>
    view.$$(".rd-courier").find((entry) => text(entry).includes(name));
  await view.click(fiche("Carla"));
  assert.equal(fiche("Carla").getAttribute("aria-pressed"), "true");
  assert.deepEqual(order(), [RUN_C]);
  const cardC = view.$(`[data-run-id="${RUN_C}"]`);
  cardC.focus();
  await view.key(cardC, "Home");
  assert.equal(
    view.document.activeElement,
    cardC,
    "Home nao foca o cartao filtrado",
  );
  // ...e um pino selecionado congela a ordem COM esse recorte (base = [C]).
  await view.click(
    view.$(`[data-run-id="${RUN_C}"] .rd-runline-node[data-stop-id="s4"]`),
  );
  assert.equal(globalThis.__deliveryMapProps.selectedId, "s4");
  // Trocar para a ficha de Ana: a corrida dela nao "chegou", foi pedida.
  // (Antes, tudo que casava com o recorte novo ia para o fim como "1 nova".)
  await view.click(fiche("Ana"));
  assert.deepEqual(order(), [RUN_A]);
  assert.equal(view.$(".rd-band-new"), null, "trocar a ficha nao e 'nova'");
  // Soltar a ficha: a lista inteira volta na ordem natural, sem chip.
  await view.click(fiche("Ana"));
  assert.equal(fiche("Ana").getAttribute("aria-pressed"), "false");
  assert.deepEqual(
    order(),
    [RUN_A, RUN_C],
    "a ordem natural, nao [C, A] com A no fim",
  );
  assert.equal(view.$(".rd-band-new"), null, "soltar a ficha nao e 'nova'");
  // O mesmo pela busca: recortar para Carla e depois limpar.
  const search = view.$('input[type="search"]');
  await view.type(search, "1004");
  assert.deepEqual(order(), [RUN_C]);
  assert.equal(view.$(".rd-band-new"), null);
  await view.type(search, "");
  assert.deepEqual(
    order(),
    [RUN_A, RUN_C],
    "limpar a busca nao empurra Ana para o fim",
  );
  assert.equal(view.$(".rd-band-new"), null, "resultado de busca nao e 'nova'");
  // A ancoragem continua valendo para o que CHEGA de fato com o filtro ativo.
  await view.type(search, "Cliente");
  assert.deepEqual(order(), [RUN_A, RUN_C]);
  const runD = runC({
    id: "run_01HNEWDDDDDDDD",
    courierId: "courier-d",
    stopIds: ["s5"],
    dispatchedAt: iso(20),
  });
  const next = snapshot();
  next.couriers.push(courier({ id: "courier-d", name: "Duda" }));
  next.deliveries.push(
    stop({
      id: "s5",
      code: "1005",
      customerName: "Cliente Cinco",
      courierId: "courier-d",
      courierName: "Duda",
      dispatchedAt: iso(20),
      runId: runD.id,
      courierReportedReturnAt: iso(1),
    }),
  );
  next.runs = [runD, runA(), runC()];
  await view.pushSnapshot(next);
  assert.deepEqual(
    order(),
    [RUN_A, RUN_C, runD.id],
    "o que chegou entra no fim",
  );
  assert.equal(text(view.$(".rd-band-new")), "1 nova · Reordenar");
  assert.ok(view.calls.every((call) => call.method === "deliveryMapSnapshot"));
});

/* ------------------------------------------------------------------------ */
/* M13 — conexao em tempo real caida                                         */
/* ------------------------------------------------------------------------ */

test("M13: com a conexao em tempo real caida a doca diz a idade e oferece reconectar — sem esconder a lista", async (t) => {
  let reconnects = 0;
  const view = await mount(t, {
    realtime: {
      connected: false,
      connecting: false,
      status: "disconnected",
      lastDisconnectReason: "transport close",
      transport: null,
      reconnect: () => {
        reconnects += 1;
      },
    },
  });
  await view.tab("collect");
  const stale = view.$(".rd-dock-stale");
  assert.ok(stale);
  // V2-U14 (incremento 7): o estado e a regiao viva; a idade ("sem atualizar
  // ha N min") ficou fora dela, para o relogio nao ser anunciado.
  assert.equal(stale.getAttribute("role"), null);
  assert.match(
    text(stale.querySelector('[role="status"]')),
    /Sem conexão em tempo real/,
  );
  assert.equal(stale.hasAttribute("data-failed"), false);
  assert.match(text(stale), /Sem conexão em tempo real/);
  assert.ok(view.$(`[data-run-id="${RUN_A}"]`), "a lista continua");
  await view.click(view.buttonNamed("Reconectar"));
  assert.equal(reconnects, 1);
  assert.equal(view.collectCalls().length, 0);
});

/* ------------------------------------------------------------------------ */
/* U10 — texto longo: dinheiro inteiro, nome/endereco em ate 2 linhas        */
/* ------------------------------------------------------------------------ */

/*
 * A FOLHA DA DOCA DE VERDADE, COM A CASCATA DE VERDADE.
 *
 * O jsdom aplica as regras so pela ORDEM do documento e ignora a
 * especificidade (`.b` depois de `.a .b` vence nele e perde no navegador) —
 * e a disputa aqui e exatamente de especificidade: o painel
 * (`delivery-workspace.css`) vem depois da folha base na cascata. Entao o
 * valor e resolvido como o navegador resolve: dentre as regras cujo seletor
 * casa o elemento (`element.matches`), vence a de maior especificidade e, no
 * empate, a ultima; sem regra, propriedade herdada sobe ao pai e as demais
 * ficam no valor inicial. As regras dentro de `@media` entram todas (a
 * conta mais dura: nenhum layout pode desfazer a garantia).
 */
function selectorSpecificity(selector) {
  const score = [0, 0, 0];
  const add = (other) =>
    other.forEach((value, index) => (score[index] += value));
  let rest = selector.replace(/::?(before|after|placeholder|marker)\b/g, () => {
    score[2] += 1;
    return " ";
  });
  rest = rest.replace(
    /:(is|not|where|has)\(((?:[^()]|\([^()]*\))*)\)/g,
    (_, fn, args) => {
      if (fn !== "where") {
        const best = splitSelectorList(args)
          .map(selectorSpecificity)
          .sort(compareSpecificity)
          .at(-1);
        if (best) add(best);
      }
      return " ";
    },
  );
  rest = rest.replace(/\[[^\]]*\]/g, () => {
    score[1] += 1;
    return " ";
  });
  rest = rest.replace(/#[\w-]+/g, () => {
    score[0] += 1;
    return " ";
  });
  rest = rest.replace(/[.:][\w-]+/g, () => {
    score[1] += 1;
    return " ";
  });
  rest.replace(/(^|[\s>+~])([a-zA-Z][\w-]*)/g, () => {
    score[2] += 1;
    return " ";
  });
  return score;
}
function compareSpecificity(left, right) {
  for (let index = 0; index < 3; index += 1)
    if (left[index] !== right[index]) return left[index] - right[index];
  return 0;
}
function splitSelectorList(list) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of list) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
const INHERITED = new Set(["white-space", "overflow-wrap"]);
const INITIAL = {
  "white-space": "normal",
  "overflow-wrap": "normal",
  "text-overflow": "clip",
  overflow: "visible",
  display: "inline",
  "-webkit-line-clamp": "none",
  "min-inline-size": "auto",
};

async function applyDockStyles(view) {
  const { readFile } = await import("node:fs/promises");
  // A ordem do app: `RoutesDeliveries.tsx` importa a base e depois o painel.
  for (const sheet of ["delivery-v2.css", "delivery-workspace.css"]) {
    const style = view.document.createElement("style");
    style.textContent = await readFile(
      new URL(`../components/delivery/${sheet}`, import.meta.url),
      "utf8",
    );
    view.document.head.append(style);
  }
  // O AppShell poe a versao da interface num ancestral; aqui, na raiz.
  view.$("#root").setAttribute("data-ui-version", "2");
  const rules = [];
  const walk = (list) => {
    for (const rule of list) {
      if (rule.selectorText) rules.push(rule);
      else if (rule.cssRules) walk(rule.cssRules);
    }
  };
  for (const sheet of view.document.styleSheets) walk(sheet.cssRules);
  const cascaded = (element, property) => {
    let winner = null;
    rules.forEach((rule, order) => {
      const value = rule.style.getPropertyValue(property);
      if (!value) return;
      for (const selector of splitSelectorList(rule.selectorText)) {
        let matches = false;
        try {
          matches = element.matches(selector);
        } catch {
          matches = false;
        }
        if (!matches) continue;
        const specificity = selectorSpecificity(selector);
        if (
          !winner ||
          compareSpecificity(specificity, winner.specificity) > 0 ||
          (compareSpecificity(specificity, winner.specificity) === 0 &&
            order >= winner.order)
        )
          winner = { value: value.trim(), specificity, order };
      }
    });
    if (winner) return winner.value;
    if (INHERITED.has(property) && element.parentElement)
      return cascaded(element.parentElement, property);
    return INITIAL[property] ?? "";
  };
  return cascaded;
}

/** Dinheiro: numa linha, sem reticencia, sem quebra dentro do numero. */
function assertMoneyWhole(style, element, label) {
  assert.ok(element, `${label}: elemento ausente`);
  assert.equal(
    style(element, "white-space"),
    "nowrap",
    `${label}: o valor pode quebrar`,
  );
  assert.notEqual(
    style(element, "text-overflow"),
    "ellipsis",
    `${label}: reticencia em dinheiro`,
  );
  assert.notEqual(
    style(element, "overflow-wrap"),
    "anywhere",
    `${label}: quebra dentro do numero`,
  );
}

/** Nome/endereco: ate duas linhas, reticencia na segunda. */
function assertTwoLines(style, element, label) {
  assert.ok(element, `${label}: elemento ausente`);
  assert.equal(
    style(element, "-webkit-line-clamp"),
    "2",
    `${label}: sem teto de 2 linhas`,
  );
  assert.equal(
    style(element, "display"),
    "-webkit-box",
    `${label}: o teto de linhas nao pega`,
  );
  assert.equal(style(element, "overflow"), "hidden", `${label}: transborda`);
  assert.equal(
    style(element, "text-overflow"),
    "ellipsis",
    `${label}: corta sem reticencia`,
  );
  assert.equal(
    style(element, "white-space"),
    "normal",
    `${label}: preso numa linha`,
  );
}

test("U10: endereco de 200 caracteres e R$ 12.345,67 — o valor aparece inteiro; o texto completo existe em title/aria e no inspetor", async (t) => {
  const longAddress = (
    "Avenida Engenheiro Luis Carlos Berrini de Albuquerque Figueiredo, 1234, " +
    "Bloco C, Torre Norte, Apartamento 1402, Condominio Jardim das Palmeiras " +
    "Imperiais, entrada pela rua lateral, portaria dois, falar com o zelador"
  ).slice(0, 200);
  assert.equal(longAddress.length, 200);
  const longName =
    "Maria Aparecida Conceicao de Souza Albuquerque Figueiredo Nascimento dos Santos";
  const courierName =
    "Wellington Aparecido Rodrigues da Silva Cavalcanti de Oliveira";
  const data = snapshot();
  data.couriers[0] = courier({ name: courierName });
  data.deliveries[0] = stop({
    customerName: longName,
    addressLine: longAddress,
    neighborhood: null,
    totalCents: 1_234_567,
    courierName,
    paymentMethod: "CASH",
    courierDeclaredTenderedCents: null,
    bill: { totalCents: 1_234_567, paidCents: 0, remainingCents: 1_234_567 },
  });
  data.deliveries.push(
    stop({
      id: "p1",
      code: "2001",
      status: "PENDING",
      customerName: longName,
      addressLine: longAddress,
      neighborhood: null,
      totalCents: 1_234_567,
      courierId: null,
      courierName: null,
      runId: null,
      placedAt: iso(5),
      dispatchedAt: null,
      deliveredAt: null,
      arrivedAt: null,
      paymentStatus: "PENDING",
      courierReportedDeliveredAt: null,
      returnDueAt: null,
      courierDeclaredPaymentMethod: null,
      courierDeclaredTenderedCents: null,
      courierDeclaredAt: null,
      bill: null,
    }),
  );
  data.runs = [
    runA({
      collect: collectA({
        expectedCashCents: 1_234_567,
        cashSalesCents: 1_232_567,
        electronic: [
          {
            deliveryId: "s2",
            method: "PIX_EXTERNAL",
            cents: 1_234_567,
            declared: true,
          },
        ],
      }),
    }),
    runB(),
    runC(),
  ];
  const view = await mount(t, { data });
  const style = await applyDockStyles(view);

  // A linha de parada da fila de saidas.
  const row = view.$('[data-delivery-id="p1"]');
  assert.ok(row, "o pedido longo esta na fila");
  assert.equal(text(row.querySelector(".rd-row-money b")), "R$ 12.345,67");
  assertMoneyWhole(
    style,
    row.querySelector(".rd-row-money b"),
    "valor da linha",
  );
  const where = row.querySelector(".rd-row-where");
  assert.equal(
    text(where),
    longAddress,
    "o endereco inteiro esta no DOM (leitor de tela le tudo)",
  );
  assert.equal(where.getAttribute("title"), longAddress, "e no title");
  assertTwoLines(style, where, "endereco da linha");
  const who = row.querySelector(".rd-row-who");
  assert.equal(who.getAttribute("title"), longName);
  assertTwoLines(style, who, "nome da linha");
  assert.ok(
    row.getAttribute("aria-label").includes(longName),
    "o nome inteiro no rotulo da linha",
  );

  // O cartao de corrida em "Recolher".
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  const cta = card.querySelector(".rd-collect-cta");
  assert.equal(text(cta), "Recolher R$ 12.345,67");
  assert.notEqual(style(cta, "text-overflow"), "ellipsis");
  assert.notEqual(style(cta, "overflow-wrap"), "anywhere");
  const cash = card.querySelector(".rd-collect-cash strong");
  assert.equal(text(cash), "R$ 12.345,67");
  assertMoneyWhole(style, cash, "especie esperada");
  const electronic = card.querySelector(".rd-collect-list li b");
  assert.equal(text(electronic), "R$ 12.345,67");
  assertMoneyWhole(style, electronic, "eletronico do resumo");
  const courierLabel = card.querySelector(".rd-run-who strong");
  assert.equal(text(courierLabel), courierName);
  assert.equal(courierLabel.getAttribute("title"), courierName);
  assertTwoLines(style, courierLabel, "entregador no cartao");
  assert.ok(card.getAttribute("aria-label").includes(courierName));

  // O inspetor: o endereco INTEIRO, sem teto, e o valor inteiro.
  await view.click(card.querySelector(".rd-run-more"));
  const inspector = view.$("#rd-inspector");
  assert.ok(inspector, "o inspetor abriu");
  const head = inspector.querySelector(".rd-inspector-head strong");
  assert.equal(head.getAttribute("title"), courierName);
  assertTwoLines(style, head, "entregador no inspetor");
  const stopS1 = inspector.querySelector(
    '.rd-inspector-stop[data-stop-id="s1"]',
  );
  const facts = [...stopS1.querySelectorAll(".rd-inspector-facts > div")];
  const addressFact = facts.find(
    (fact) => text(fact.querySelector("dt")) === "Endereço",
  );
  const addressText = addressFact.querySelector("dd");
  assert.equal(
    text(addressText),
    longAddress,
    "o inspetor tem o endereco integral",
  );
  assert.notEqual(style(addressText, "-webkit-line-clamp"), "2");
  assert.notEqual(
    style(addressText, "overflow"),
    "hidden",
    "no inspetor o endereco nao e cortado",
  );
  const paymentFact = facts.find(
    (fact) => text(fact.querySelector("dt")) === "Pagamento",
  );
  const paymentValue = paymentFact.querySelector("dd b");
  assert.match(text(paymentValue), /R\$ 12\.345,67$/);
  assertMoneyWhole(style, paymentValue, "valor no inspetor");
  // A linha da parada dentro do inspetor tambem tem o texto inteiro no title.
  const inspectorRow = stopS1.querySelector('[data-delivery-id="s1"]');
  assert.equal(
    inspectorRow.querySelector(".rd-row-where").getAttribute("title"),
    longAddress,
  );
  assert.equal(
    text(inspectorRow.querySelector(".rd-row-money b")),
    "R$ 12.345,67",
  );
  assertMoneyWhole(
    style,
    inspectorRow.querySelector(".rd-row-money b"),
    "valor da linha no inspetor",
  );
  assert.equal(
    style(inspectorRow.querySelector(".rd-row-side"), "min-inline-size"),
    "max-content",
    "no inspetor a coluna do valor cresce com ele",
  );
});

/* ------------------------------------------------------------------------ */
/* U04 — o motivo curto da fila de saidas (cozinha e reserva)                */
/* ------------------------------------------------------------------------ */

test("U04: a fila de saidas diz o motivo do SERVIDOR — pronto (com hora), na cozinha, agendado; nada quando nulo ou servidor antigo", async (t) => {
  const { formatTime } = await import("../ui/formatters.ts");
  const readyAt = iso(4);
  const scheduledAt = iso(-90);
  const queued = (id, code, over = {}) =>
    stop({
      id,
      code,
      status: "PENDING",
      customerName: `Cliente ${code}`,
      courierId: null,
      courierName: null,
      runId: null,
      placedAt: iso(12),
      dispatchedAt: null,
      deliveredAt: null,
      arrivedAt: null,
      paymentStatus: "PENDING",
      courierReportedDeliveredAt: null,
      returnDueAt: null,
      courierDeclaredPaymentMethod: null,
      courierDeclaredTenderedCents: null,
      courierDeclaredAt: null,
      bill: null,
      ...over,
    });
  // Servidor antigo: a linha nem traz os campos.
  const oldServer = queued("q6", "3006");
  assert.equal("kitchenState" in oldServer, false);
  const data = snapshot();
  data.deliveries.push(
    queued("q1", "3001", {
      kitchenState: "READY",
      kitchenReadyAt: readyAt,
      scheduledFor: null,
    }),
    queued("q2", "3002", {
      kitchenState: "READY",
      kitchenReadyAt: null,
      scheduledFor: null,
    }),
    queued("q3", "3003", {
      kitchenState: "IN_KITCHEN",
      kitchenReadyAt: null,
      scheduledFor: null,
    }),
    queued("q4", "3004", {
      kitchenState: null,
      kitchenReadyAt: null,
      scheduledFor: scheduledAt,
    }),
    queued("q5", "3005", {
      kitchenState: null,
      kitchenReadyAt: null,
      scheduledFor: null,
    }),
    oldServer,
    // Reserva que ja passou nao segura mais nada.
    queued("q7", "3007", {
      kitchenState: null,
      kitchenReadyAt: null,
      scheduledFor: iso(30),
    }),
    // Cozinha e reserva sao fatos independentes: os dois aparecem.
    queued("q8", "3008", {
      kitchenState: "IN_KITCHEN",
      kitchenReadyAt: null,
      scheduledFor: scheduledAt,
    }),
    // Hora ilegivel nao entra (e nao derruba a linha).
    queued("q9", "3009", {
      kitchenState: "READY",
      kitchenReadyAt: "ontem",
      scheduledFor: "logo",
    }),
    // Valor que esta versao nao conhece nao vira motivo.
    queued("q10", "3010", {
      kitchenState: "PLATING",
      kitchenReadyAt: null,
      scheduledFor: null,
    }),
    // Atribuida (ainda na fila): o motivo e da comanda, nunca do motoboy.
    queued("q11", "3011", {
      status: "ASSIGNED",
      courierId: "courier-b",
      courierName: "Bruno",
      kitchenState: "READY",
      kitchenReadyAt: readyAt,
      scheduledFor: null,
    }),
  );
  const view = await mount(t, { data });
  const reason = (id) => {
    const row = view.$(`[data-delivery-id="${id}"]`);
    assert.ok(row, `${id} esta na fila de saidas`);
    return row.querySelector(".rd-row-kitchen");
  };
  const readyTime = formatTime(readyAt);
  const scheduledTime = formatTime(scheduledAt);
  assert.match(readyTime, /^\d{2}:\d{2}$/);

  assert.equal(text(reason("q1")), `Pronto para sair · pronto às ${readyTime}`);
  assert.equal(reason("q1").dataset.kitchen, "ready");
  assert.equal(text(reason("q2")), "Pronto para sair");
  assert.equal(text(reason("q3")), "Na cozinha");
  assert.equal(reason("q3").dataset.kitchen, "inKitchen");
  assert.equal(text(reason("q4")), `Agendado ${scheduledTime}`);
  assert.equal(reason("q4").dataset.kitchen, "scheduled");
  assert.equal(text(reason("q8")), `Na cozinha · Agendado ${scheduledTime}`);
  assert.equal(
    text(reason("q9")),
    "Pronto para sair",
    "hora ilegivel some da frase",
  );

  // Nunca "pronto" por ausencia: nulo, servidor antigo, reserva vencida, valor desconhecido.
  for (const id of ["q5", "q6", "q7", "q10"]) {
    assert.equal(reason(id), null, `${id}: motivo inventado`);
    assert.doesNotMatch(
      text(view.$(`[data-delivery-id="${id}"]`)),
      /Pronto|cozinha|Agendado/,
      `${id}: a linha fala de prontidao sem fato`,
    );
  }

  // A atribuida diz o motivo da comanda, e o motoboy fica fora da frase.
  const assigned = reason("q11");
  assert.equal(text(assigned), `Pronto para sair · pronto às ${readyTime}`);
  assert.doesNotMatch(text(assigned), /Bruno/);

  // Em en-US as chaves existem com a mesma interpolacao.
  // `delivery.queue` mora na parte lazy da Central desde 27/09/2026.
  const { default: enUS } =
    await import("../i18n/locales/parts/en-US.delivery.ts");
  assert.equal(enUS.delivery.queue.kitchen.ready, "Ready to go");
  assert.equal(
    enUS.delivery.queue.kitchen.readyAt,
    "Ready to go · ready at {{time}}",
  );
  assert.equal(enUS.delivery.queue.kitchen.inKitchen, "In the kitchen");
  assert.equal(enUS.delivery.queue.scheduled, "Scheduled {{time}}");
  assert.ok(
    view.calls.every((call) => call.method === "deliveryMapSnapshot"),
    "ler o motivo nao chama nada",
  );
});

/* ------------------------------------------------------------------------ */
/* D04 / P31 — troca de filial: nada da filial A depois de trocar para B     */
/* ------------------------------------------------------------------------ */

/** A filial B: outra moto, outra corrida, outros clientes. */
function branchBSnapshot() {
  const data = snapshot();
  data.origin = { ...data.origin, name: "Filial B" };
  data.couriers = [courier({ id: "courier-z", name: "Zeca", activeCount: 1 })];
  data.deliveries = [
    stop({
      id: "z1",
      code: "9001",
      customerName: "Cliente Zulu",
      addressLine: "Rua Zulu, 90",
      courierId: "courier-z",
      courierName: "Zeca",
      runId: "run_01HZZZZZZZZZZZ",
    }),
  ];
  data.runs = [
    runA({
      id: "run_01HZZZZZZZZZZZ",
      courierId: "courier-z",
      stopIds: ["z1"],
      collect: collectA({ electronic: [], summaryVersion: "sv-zzzzzzzz" }),
    }),
  ];
  return data;
}

test("D04/P31: trocar de filial na mesma sessao — nada da filial A (instantaneo, recibos, corrida) aparece depois de trocar para B", async (t) => {
  const view = await mount(t, { scope: "tenant-1:branch-a" });
  view.handlers.deliveryRunCollect = async () =>
    settledResult(RUN_A, "rcpt_00000BRANCHA");
  view.handlers.deliveryRunReceipt = async () =>
    receiptOf("rcpt_00000BRANCHA", { settled: true });
  await view.tab("collect");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`));
  // A filial A deixou rastro na tela: corridas, cliente e o recibo aberto
  // (desde 6.3 o recibo vive no inspetor; a lista da sessao saiu).
  await view.click(view.buttonNamed("Ver recibo"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  assert.match(
    spaced(view.$("#rd-inspector")),
    /Recibo RANCHA/,
    "o recibo da filial A esta na tela",
  );
  assert.match(text(view.$("#root")), /Ana/);

  // A troca: o /me traz outra filial, a sessao isola o cache (a MESMA funcao
  // que `auth-context.tsx` chama) e o painel re-renderiza a doca com a chave
  // da filial nova. O servidor da filial B ainda nao respondeu.
  let releaseB;
  view.handlers.deliveryMapSnapshot = () =>
    new Promise((resolve) => {
      releaseB = () => resolve(branchBSnapshot());
    });
  const { clearSessionQueryCache } =
    await import("./session-query-isolation.js");
  await React.act(async () => {
    await clearSessionQueryCache(view.client);
  });
  assert.equal(
    view.client
      .getQueryCache()
      .findAll({ queryKey: ["delivery"] })
      .filter((query) => query.state.data !== undefined).length,
    0,
    "o cache da operacao da filial A foi limpo",
  );
  await view.renderScope("tenant-1:branch-b");

  const screen = () => text(view.$("#root"));
  for (const trace of [
    "Ana",
    "Bruno",
    "Carla",
    "Cliente Um",
    "Cliente Dois",
    "ABCDEF",
    "RANCHA",
    "Marina Caixa",
  ]) {
    assert.doesNotMatch(
      screen(),
      new RegExp(trace),
      `a filial A apareceu na B: ${trace}`,
    );
  }
  assert.equal(view.$(".rd-run-card"), null);
  assert.equal(view.$("[data-delivery-id]"), null);
  assert.equal(view.$("#rd-inspector"), null);
  assert.match(
    screen(),
    /Carregando operação/,
    "enquanto a B nao responde, a doca diz que esta carregando",
  );

  // A filial B responde: so ela na tela.
  await React.act(async () => releaseB());
  await view.flush();
  await view.tab("collect");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.dataset.runId),
    ["run_01HZZZZZZZZZZZ"],
  );
  assert.match(screen(), /Zeca/);
  for (const trace of ["Ana", "Bruno", "Carla", "Cliente Um", "ABCDEF"]) {
    assert.doesNotMatch(
      screen(),
      new RegExp(trace),
      `a filial A voltou: ${trace}`,
    );
  }
});

test("D04/P31: o painel isola a doca por tenant, filial, sessao e autorizacao", async () => {
  const { readFile } = await import("node:fs/promises");
  const dashboard = await readFile(
    new URL("../pages/OperationalDashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    dashboard,
    /<RoutesDeliveries[\s\S]{0,1000}?key=\{`\$\{user\?\.tenantId \?\? ""\}:\$\{user\?\.branchId \?\? ""\}:\$\{sessionVersion\}:\$\{authorizationIdentity\}`\}/,
    "a chave precisa preservar tenant/filial e revogar estado privado na troca de sessao/autorizacao",
  );
  // E a troca de filial e mudanca de autorizacao: limpa o cache da sessao.
  const { authorizationFingerprint } =
    await import("./authorization-session.ts");
  const user = {
    id: "u1",
    tenantId: "tenant-1",
    branchId: "branch-a",
    roles: ["MANAGER"],
    permissions: ["delivery.view"],
  };
  assert.notEqual(
    authorizationFingerprint(user),
    authorizationFingerprint({ ...user, branchId: "branch-b" }),
    "a filial faz parte da impressao digital que dispara isolateSessionQueries",
  );
  const auth = await readFile(
    new URL("../auth/auth-context.tsx", import.meta.url),
    "utf8",
  );
  assert.match(auth, /if \(advance\.changed\) \{\s*isolateSessionQueries\(\);/);
});

/* ------------------------------------------------------------------------ */
/* Entregas V3 6.3 — o recibo canonico e o historico de corridas na doca    */
/* ------------------------------------------------------------------------ */

const RUN_CLOSED = "run_01HCLOSED9QZT7";
const RECEIPT_CLOSED = "rcpt_0000000CLOSD1";

/** A corrida JA FECHADA (fora do instantaneo): contado 90 contra 100. */
function closedRunReceipt(over = {}) {
  const at = iso(90);
  const counted = {
    kind: "COUNTED",
    countedCashCents: 9000,
    differenceCents: -1000,
    reason: "faltou troco na volta",
    hasReason: true,
    fromSeq: 1,
    fromReceiptId: RECEIPT_CLOSED,
  };
  return staffReceipt({
    runId: RUN_CLOSED,
    receiptId: RECEIPT_CLOSED,
    courier: { id: "courier-b", name: "Bruno" },
    settled: true,
    at,
    revisions: [
      {
        receiptId: RECEIPT_CLOSED,
        receiptCode: "CLOSD1",
        seq: 1,
        kind: "COLLECT",
        at,
        actor: operator(),
        supersedes: null,
        settlement: "SETTLED",
        pendingReason: null,
        custody: {
          expectedCashCents: 10000,
          cashSalesCents: 8000,
          changeFundCents: 2000,
          changeFundReturnedCents: 1000,
          count: counted,
        },
        stopsChanged: [],
        partial: false,
        legacy: false,
      },
    ],
    current: {
      ...staffReceipt({
        runId: RUN_CLOSED,
        receiptId: RECEIPT_CLOSED,
        settled: true,
      }).current,
      custody: {
        expectedCashCents: 10000,
        cashSalesCents: 8000,
        changeFundCents: 2000,
        changeFundReturnedCents: 1000,
        count: counted,
      },
    },
    ...over,
  });
}

function closedHistoryItem(over = {}) {
  return historyItem({
    runId: RUN_CLOSED,
    receiptId: RECEIPT_CLOSED,
    courier: { id: "courier-b", name: "Bruno" },
    at: iso(90),
    closedAt: iso(80),
    financialState: "SETTLED",
    pendingReason: null,
    ...over,
  });
}

test("V3-FIN02 (6.3): doca recem-montada, corrida fora do instantaneo — historico, escolhe, recibo com contado, esperado, diferenca e o NOME de quem recebeu", async (t) => {
  const view = await mount(t);
  assert.equal(
    view.state.data.runs.some((run) => run.id === RUN_CLOSED),
    false,
    "a corrida fechada nao esta no instantaneo",
  );
  view.handlers.deliveryRunHistory = async () =>
    historyPage([closedHistoryItem()]);
  view.handlers.deliveryRunReceipt = async () => closedRunReceipt();
  await view.tab("delivered");
  const button = historyButton(view, "delivered");
  assert.ok(button, "'Historico de corridas' no cabecalho de Entregues");
  assert.equal(text(button), "Histórico de corridas");
  await view.click(button);
  await view.waitFor(
    () =>
      view.$(`#rd-inspector .rr-line-button[data-history-run="${RUN_CLOSED}"]`),
    "o historico lista a corrida fechada",
  );
  const [token, query] = view.historyCalls()[0].args;
  assert.equal(token, TOKEN);
  assert.deepEqual(query, { state: "ALL", limit: 30 });
  const row = view.$(
    `#rd-inspector .rr-line-button[data-history-run="${RUN_CLOSED}"]`,
  );
  assert.match(spaced(row), /^Corrida D9QZT7 Bruno Saiu /);
  assert.match(spaced(row), /Dinheiro acertado/);
  await view.click(row);
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  const receipt = spaced(view.$("#rd-inspector .rr-receipt"));
  assert.match(receipt, /Recibo CLOSD1/);
  assert.match(receipt, /Esperado R\$ 100,00/);
  assert.match(receipt, /Contado R\$ 90,00 contado no balcão/);
  assert.match(receipt, /Diferença -R\$ 10,00/);
  assert.match(receipt, /Motivo faltou troco na volta/);
  assert.match(receipt, /Recebido por Marina Caixa/);
  assert.equal(
    receipt.includes(OPERATOR_ID),
    false,
    "o id do operador nunca e nome",
  );
  // O fundo e custodia, fora do caixa; a remuneracao e um bloco IRMAO.
  assert.match(receipt, /Fundo de troco R\$ 20,00 custódia, fora do caixa/);
  const earnings = spaced(
    view.$('#rd-inspector [data-section="remuneration"]'),
  );
  assert.match(
    earnings,
    /Remuneração do entregador calculada · não descontada do dinheiro da loja/,
  );
  assert.doesNotMatch(earnings, /\bpag[ao]\b/i, "remuneracao nunca e 'paga'");
  const cash = spaced(view.$('#rd-inspector [data-section="cash"]'));
  assert.doesNotMatch(
    cash,
    /Remuneração|R\$ 12,00/,
    "a remuneracao nao entra na especie",
  );
  // Quatro relogios separados: presenca, gesto, acerto e fechamento.
  assert.deepEqual(
    view
      .$$('#rd-inspector [data-section="times"] [data-row]')
      .map((node) => node.dataset.row),
    ["presence", "gesture", "settlement", "closure"],
  );
  const reads = view.calls.filter(
    (call) => call.method === "deliveryRunReceipt",
  );
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].args.slice(0, 2), [TOKEN, RUN_CLOSED]);
  // O painel oferece voltar ao historico, sem reler nada.
  await view.click(view.buttonNamed("Voltar ao histórico"));
  await view.waitFor(
    () =>
      view.$(`#rd-inspector .rr-line-button[data-history-run="${RUN_CLOSED}"]`),
    "de volta ao historico, com a mesma corrida",
  );
  assert.equal(
    view.$("#rd-inspector .rr-receipt"),
    null,
    "o recibo saiu do painel",
  );
});

test("V2-P30 (6.3): nenhuma leitura do historico na montagem nem no poll do instantaneo; pagina de 30; a seguinte so no toque", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  await React.act(async () => {
    await view.client.invalidateQueries({ queryKey: ["delivery"] });
  });
  await view.flush();
  await view.flush();
  assert.ok(
    view.calls.filter((call) => call.method === "deliveryMapSnapshot").length >=
      2,
    "o instantaneo foi relido",
  );
  assert.equal(
    view.historyCalls().length,
    0,
    "montagem e poll nao leem o historico",
  );
  const page = (from) =>
    Array.from({ length: 30 }, (_, index) =>
      closedHistoryItem({
        runId: `run_01HPAGE${String(from + index).padStart(7, "0")}`,
        receiptId: `rcpt_PAGE${String(from + index).padStart(7, "0")}`,
      }),
    );
  view.handlers.deliveryRunHistory = async (_token, query) =>
    query.cursor
      ? historyPage(page(30), { hasMore: false, nextCursor: null })
      : historyPage(page(0), { hasMore: true, nextCursor: "cursor-page-2" });
  await view.click(historyButton(view, "collect"));
  await view.waitFor(
    () => view.$$("#rd-inspector .rr-line-button").length > 0,
    "primeira pagina",
  );
  assert.equal(view.historyCalls().length, 1);
  assert.equal(
    view.$$("#rd-inspector .rr-line-button").length,
    30,
    "no maximo `limit` linhas",
  );
  // O poll seguinte do instantaneo com o historico aberto: nada relido.
  await React.act(async () => {
    await view.client.invalidateQueries({ queryKey: ["delivery"] });
  });
  await view.flush();
  assert.equal(
    view.historyCalls().length,
    1,
    "o poll do instantaneo nao rele o historico",
  );
  await view.click(view.buttonNamed("Carregar mais"));
  await view.waitFor(
    () => view.$$("#rd-inspector .rr-line-button").length === 60,
    "segunda pagina",
  );
  assert.equal(view.historyCalls().length, 2);
  assert.equal(view.historyCalls()[1].args[1].cursor, "cursor-page-2");
  assert.equal(
    view.buttonNamed("Carregar mais"),
    undefined,
    "sem mais paginas, sem botao",
  );
});

test("6.3: os filtros do historico — Pendentes com o selo do servidor, entregador, busca com atraso e periodo", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunHistory = async (_token, query) =>
    historyPage(
      query.state === "PENDING"
        ? [
            historyItem({
              runId: RUN_CLOSED,
              receiptId: RECEIPT_CLOSED,
              courier: { id: "courier-b", name: "Bruno" },
            }),
          ]
        : [closedHistoryItem()],
      { pendingCount: 1 },
    );
  await view.tab("collect");
  await view.click(historyButton(view, "collect"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-line-button"),
    "historico",
  );
  const chips = () =>
    view
      .$$('#rd-inspector .rr-chips[role="group"]')[0]
      .querySelectorAll("button");
  assert.deepEqual(
    [...chips()].map((chip) => spaced(chip)),
    ["Pendentes 1", "Encerradas", "Todas"],
  );
  await view.click([...chips()][0]);
  await view.waitFor(
    () => view.historyCalls().some((call) => call.args[1].state === "PENDING"),
    "filtro pendentes",
  );
  assert.match(
    spaced(view.$("#rd-inspector .rr-line-button")),
    /acerto pendente/,
  );
  // Entregador: as opcoes sao as da doca.
  const select = view.$("#rd-inspector select");
  assert.deepEqual(
    [...select.options].map((option) => option.textContent),
    ["Todos os entregadores", "Ana", "Bruno", "Carla"],
  );
  await React.act(async () => {
    select.value = "courier-b";
    select.dispatchEvent(new view.window.Event("change", { bubbles: true }));
  });
  await view.waitFor(
    () =>
      view
        .historyCalls()
        .some((call) => call.args[1].courierId === "courier-b"),
    "filtro entregador",
  );
  // Busca: so o que a API aceita, e so depois da digitacao parar.
  const before = view.historyCalls().length;
  await view.type(view.$('#rd-inspector input[type="search"]'), "#1001!");
  assert.equal(
    view.historyCalls().length,
    before,
    "cada tecla nao vira consulta",
  );
  await view.waitFor(
    () => view.historyCalls().some((call) => call.args[1].q === "#1001"),
    "busca com atraso",
  );
  // Periodo: hoje e um dia da filial (de = ate).
  await view.click(view.buttonNamed("Hoje"));
  await view.waitFor(
    () =>
      view
        .historyCalls()
        .some(
          (call) => call.args[1].from && call.args[1].from === call.args[1].to,
        ),
    "periodo hoje",
  );
});

test("V3-FIN04 (6.3): nada a receber na porta — o recibo nunca imprime 'Contado R$ 0,00'", async (t) => {
  const view = await mount(t);
  const nothing = {
    expectedCashCents: 0,
    cashSalesCents: 0,
    changeFundCents: null,
    changeFundReturnedCents: null,
    count: {
      kind: "NOT_APPLICABLE",
      countedCashCents: null,
      differenceCents: null,
      reason: null,
      hasReason: false,
      fromSeq: 1,
      fromReceiptId: RECEIPT_CLOSED,
    },
  };
  const base = closedRunReceipt();
  view.handlers.deliveryRunHistory = async () =>
    historyPage([
      closedHistoryItem({
        financialState: "SETTLED_NOTHING_TO_RECEIVE",
        expectedCashCents: 0,
        countedCashCents: null,
        differenceCents: null,
      }),
    ]);
  view.handlers.deliveryRunReceipt = async () => ({
    ...base,
    state: {
      financial: "SETTLED_NOTHING_TO_RECEIVE",
      settlement: "SETTLED",
      pendingReason: null,
    },
    current: {
      ...base.current,
      custody: nothing,
      electronic: [],
      prepaid: [
        {
          deliveryId: "s1",
          stopCode: "1001",
          cents: 8000,
          proof: "BILL_ZERO_BALANCE",
        },
        {
          deliveryId: "s2",
          stopCode: "1002",
          cents: 3500,
          proof: "PARTNER_APP",
        },
      ],
      ledgerRefs: {
        paymentIds: [],
        cashRegisterIds: [],
        commandId: RECEIPT_CLOSED,
      },
    },
    revisions: base.revisions.map((entry) => ({ ...entry, custody: nothing })),
  });
  await view.tab("delivered");
  await view.click(historyButton(view, "delivered"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-line-button"),
    "historico",
  );
  const row = spaced(view.$("#rd-inspector .rr-line-button"));
  assert.match(row, /Nada a receber na porta/);
  assert.doesNotMatch(row, /Contado R\$ 0,00/);
  await view.click(view.$("#rd-inspector .rr-line-button"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  const receipt = spaced(view.$("#rd-inspector .rr-receipt"));
  assert.match(receipt, /Nada a receber na porta/);
  assert.match(receipt, /Contagem nada em espécie para contar/);
  assert.match(
    receipt,
    /Pré-pagos Parada 1001 R\$ 80,00 conta quitada antes da saída Parada 1002 R\$ 35,00 no aplicativo do parceiro/,
  );
  assert.match(receipt, /Pagamentos nada a receber na porta/);
  assert.doesNotMatch(receipt, /Contado R\$ 0,00/);
  assert.doesNotMatch(receipt, /Contado\s*R\$\s*0,00/);
});

test("V3-FIN03 (6.3): a linha do tempo mostra as revisoes da mais antiga para a mais nova, com o R1 como foi gravado", async (t) => {
  const view = await mount(t);
  const r1 = "rcpt_000000REV001";
  const r2 = "rcpt_000000REV002";
  const r1Count = {
    kind: "COUNTED",
    countedCashCents: 9000,
    differenceCents: -1000,
    reason: "faltou troco",
    hasReason: true,
    fromSeq: 1,
    fromReceiptId: r1,
  };
  const custodyOf = (count) => ({
    expectedCashCents: 10000,
    cashSalesCents: 8000,
    changeFundCents: 2000,
    changeFundReturnedCents: 1000,
    count,
  });
  const receipt = staffReceipt({
    runId: RUN_CLOSED,
    receiptId: r2,
    courier: { id: "courier-b", name: "Bruno" },
    settled: true,
    at: iso(30),
    revisions: [
      revision(r1, 1, {
        at: iso(90),
        settlement: "PENDING",
        pendingReason: "CASH_REGISTER_CLOSED",
        custody: custodyOf(r1Count),
      }),
      revision(r2, 2, {
        kind: "SETTLEMENT",
        at: iso(30),
        supersedes: r1,
        settlement: "SETTLED",
        pendingReason: null,
        custody: custodyOf({ ...r1Count, kind: "CARRIED" }),
        stopsChanged: [{ deliveryId: "s1", stopCode: "1001" }],
      }),
    ],
  });
  view.handlers.deliveryRunHistory = async () =>
    historyPage([closedHistoryItem({ revisionCount: 2, latestReceiptId: r2 })]);
  view.handlers.deliveryRunReceipt = async () => receipt;
  await view.tab("delivered");
  await view.click(historyButton(view, "delivered"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-line-button"),
    "historico",
  );
  assert.match(spaced(view.$("#rd-inspector .rr-line-button")), /2 revisões/);
  await view.click(view.$("#rd-inspector .rr-line-button"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-timeline li"),
    "a linha do tempo",
  );
  assert.match(spaced(view.$("#rd-inspector .rr-head")), /Revisão 2 de 2/);
  const entries = view.$$("#rd-inspector .rr-timeline > li");
  assert.deepEqual(
    entries.map((entry) => entry.dataset.revision),
    [r1, r2],
    "da mais antiga para a mais nova",
  );
  const first = spaced(entries[0]);
  assert.match(first, /^R1 Recolhimento/);
  assert.match(first, /acerto pendente · caixa fechado no recolhimento/);
  assert.match(first, /Contado R\$ 90,00 contado no balcão/);
  assert.match(first, /Diferença -R\$ 10,00/);
  assert.doesNotMatch(
    first,
    /mantido|dinheiro acertado/,
    "o R1 fica como foi gravado",
  );
  assert.equal(entries[0].hasAttribute("data-current"), false);
  const second = spaced(entries[1]);
  assert.match(second, /^R2 Acerto do pendente/);
  assert.match(second, /mantido da contagem R1/);
  assert.match(second, /Paradas acertadas 1001/);
  assert.equal(entries[1].hasAttribute("data-current"), true);
});

test("6.3: o recibo aberto se refaz com o aviso da PROPRIA corrida, e so com ele", async (t) => {
  const view = await mount(t, { withEvents: true });
  let settled = false;
  view.handlers.deliveryRunReceipt = async () =>
    receiptOf("rcpt_000000LIVE01", { settled });
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  // O cartao ja recolhido com acerto pendente (campos do servidor).
  await view.pushSnapshot({
    ...view.state.data,
    runs: [
      runA({
        version: 4,
        phase: "AT_STORE",
        collectedAt: iso(5),
        returnedAt: iso(5),
        collectionReceiptId: "rcpt_000000LIVE01",
        settlementPendingReason: "CASH_REGISTER_CLOSED",
      }),
      runB(),
      runC(),
    ],
  });
  assert.ok(card);
  await view.click(view.buttonNamed("Ver recibo"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
  assert.equal(
    view.$("#rd-inspector .rr-receipt").dataset.state,
    "PENDING_REGISTER_CLOSED",
  );
  const reads = () =>
    view.calls.filter((call) => call.method === "deliveryRunReceipt").length;
  assert.equal(reads(), 1);
  // Outra corrida andou: este recibo nao e relido.
  await view.emit("delivery.run.updated", { runId: RUN_B, version: 2 });
  assert.equal(reads(), 1);
  // Esta corrida foi acertada no caixa: relido, e o estado muda.
  settled = true;
  await view.emit("cash_register.delivery_run.updated", {
    runId: RUN_A,
    receiptId: "rcpt_000000LIVE02",
    seq: 2,
  });
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt")?.dataset.state === "SETTLED",
    "o recibo foi relido",
  );
  assert.equal(reads(), 2);
});

/* ------------------------------------------------------------------------ */
/* Entregas V3 6.4 — as corridas no caixa                                    */
/* ------------------------------------------------------------------------ */

const { DeliveryRunsPendingPanel, CashRegisterRunsSection } =
  await import("../components/delivery/run-receipt/CashDeliveryRuns.tsx");

/** A corrida A recolhida com o caixa fechado: contou 90 contra 100. */
function pendingRunAReceipt() {
  const receipt = receiptOf("rcpt_000000CAIXA1");
  const count = {
    kind: "COUNTED",
    countedCashCents: 9000,
    differenceCents: -1000,
    reason: "faltou troco",
    hasReason: true,
    fromSeq: 1,
    fromReceiptId: "rcpt_000000CAIXA1",
  };
  const custodyNow = {
    ...receipt.current.custody,
    count,
    changeFundReturnedCents: 1000,
  };
  return {
    ...receipt,
    current: { ...receipt.current, custody: custodyNow },
    revisions: receipt.revisions.map((entry) => ({
      ...entry,
      custody: custodyNow,
    })),
  };
}

const pendingRunAItem = () =>
  historyItem({ runId: RUN_A, receiptId: "rcpt_000000CAIXA1", at: iso(5) });

test("V3-FIN02 (6.4): o caixa e a doca desenham o MESMO texto do recibo para a mesma resposta", async (t) => {
  const data = snapshot();
  data.runs[0] = runA({
    version: 4,
    phase: "AT_STORE",
    collectedAt: iso(5),
    returnedAt: iso(5),
    collectionReceiptId: "rcpt_000000CAIXA1",
    settlementPendingReason: "CASH_REGISTER_CLOSED",
  });
  const view = await mount(t, { data });
  const payload = pendingRunAReceipt();
  view.handlers.deliveryRunReceipt = async () => structuredClone(payload);
  view.handlers.financeRunReceipt = async () => structuredClone(payload);
  view.handlers.financeRunHistory = async () =>
    historyPage([pendingRunAItem()]);
  // A doca: o cartao pendente -> "Ver recibo" -> inspetor.
  await view.tab("collect");
  const card = view.$(`.rd-run-card[data-run-id="${RUN_A}"]`);
  await view.click(
    [...card.querySelectorAll("button")].find(
      (button) => text(button) === "Ver recibo",
    ),
  );
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "recibo na doca",
  );
  const dockText = spaced(view.$("#rd-inspector .rr-receipt"));
  // O caixa: o painel das pendentes -> "Ver recibo" -> gaveta.
  const aside = await view.mountAside(
    React.createElement(DeliveryRunsPendingPanel, {
      token: TOKEN,
      realtimeActive: true,
      settleHref: null,
    }),
  );
  await view.waitFor(
    () => aside.host.querySelector(".rr-cash-row"),
    "painel do caixa",
  );
  await view.click(
    [...aside.host.querySelectorAll(".rr-cash-row button")].find(
      (button) => text(button) === "Ver recibo",
    ),
  );
  await view.waitFor(
    () => view.document.querySelector(".rr-drawer .rr-receipt[data-state]"),
    "recibo na gaveta do caixa",
  );
  const cashText = spaced(
    view.document.querySelector(".rr-drawer .rr-receipt"),
  );
  assert.equal(cashText, dockText, "o mesmo recibo, o mesmo texto");
  assert.match(cashText, /Recolhida · acerto pendente \(caixa fechado\)/);
  assert.match(cashText, /Contado R\$ 90,00/);
  assert.match(cashText, /Recebido por Marina Caixa/);
  // Cada tela leu pela SUA rota.
  assert.deepEqual(
    view.calls
      .filter((call) => call.method === "deliveryRunReceipt")
      .map((call) => call.args.slice(0, 2)),
    [[TOKEN, RUN_A]],
  );
  assert.deepEqual(
    view.calls
      .filter((call) => call.method === "financeRunReceipt")
      .map((call) => call.args.slice(0, 2)),
    [[TOKEN, RUN_A]],
  );
  // A gaveta e dialogo modal; Escape fecha e devolve o foco ao "Ver recibo".
  const drawer = view.document.querySelector(".rr-drawer");
  assert.equal(drawer.getAttribute("role"), "dialog");
  assert.equal(drawer.getAttribute("aria-modal"), "true");
  await view.key(drawer, "Escape");
  await view.waitFor(
    () => view.document.querySelector(".rr-drawer") === null,
    "a gaveta fecha",
  );
});

test("6.4: o painel do caixa lista as corridas pendentes (entregador, codigo, motivo, numeros) e some sem nenhuma", async (t) => {
  const view = await mount(t);
  let items = [pendingRunAItem()];
  view.handlers.financeRunHistory = async () => historyPage(items);
  const panel = (settleHref) =>
    React.createElement(DeliveryRunsPendingPanel, {
      token: TOKEN,
      realtimeActive: true,
      settleHref,
    });
  const aside = await view.mountAside(panel(null));
  await view.waitFor(() => aside.host.querySelector(".rr-cash-row"), "painel");
  const [call] = view.calls.filter(
    (entry) => entry.method === "financeRunHistory",
  );
  assert.deepEqual(call.args[1], { state: "PENDING", limit: 20 });
  const panelText = spaced(aside.host.querySelector(".rr-cash-panel"));
  assert.match(panelText, /^Corridas com acerto pendente 1/);
  assert.match(panelText, /Corrida ABCDEF Ana Saiu /);
  assert.match(panelText, /Recolhida · acerto pendente \(caixa fechado\)/);
  assert.match(
    panelText,
    /Esperado R\$ 100,00 Contado R\$ 90,00 Diferença -R\$ 10,00/,
  );
  assert.doesNotMatch(panelText, /Encerrada|\bPago\b|SETTLED/);
  assert.equal(
    aside.host.querySelector(".rr-cash-link"),
    null,
    "sem as permissoes da Central, nenhum caminho ate o acerto",
  );
  // Com as permissoes, o caminho simples ate a aba Recolher (P12).
  const withLink = await view.mountAside(panel("/app/delivery"));
  await view.waitFor(
    () => withLink.host.querySelector(".rr-cash-link"),
    "link",
  );
  const link = withLink.host.querySelector(".rr-cash-link");
  assert.equal(text(link), "Acertar na Central de Entregas (aba Recolher)");
  assert.equal(link.getAttribute("href"), "/app/delivery");
  // Sem pendencia: o painel nao ocupa espaco.
  items = [];
  const empty = await view.mountAside(panel(null));
  await view.waitFor(
    () =>
      view.calls.filter((entry) => entry.method === "financeRunHistory")
        .length >= 3,
    "a leitura vazia",
  );
  await view.flush();
  assert.equal(empty.host.querySelector(".rr-cash-panel"), null);
  assert.equal(empty.host.textContent, "");
});

test("6.4: 'Recolhimentos neste caixa' pede o historico filtrado pelo caixa e diz quando nao ha nenhum", async (t) => {
  const view = await mount(t);
  view.handlers.financeRunHistory = async (_token, query) =>
    historyPage(
      query.cashRegisterId === "reg-com-corrida"
        ? [
            historyItem({
              runId: RUN_A,
              receiptId: "rcpt_000000CAIXA2",
              financialState: "SETTLED",
              pendingReason: null,
              closedAt: iso(1),
              countedCashCents: 10000,
              differenceCents: 0,
            }),
          ]
        : [],
    );
  const section = (cashRegisterId) =>
    React.createElement(CashRegisterRunsSection, {
      token: TOKEN,
      cashRegisterId,
      realtimeActive: true,
    });
  const filled = await view.mountAside(section("reg-com-corrida"));
  await view.waitFor(
    () => filled.host.querySelector(".rr-cash-row"),
    "a secao do caixa",
  );
  const calls = view.calls.filter(
    (entry) => entry.method === "financeRunHistory",
  );
  assert.deepEqual(calls[0].args[1], {
    state: "ALL",
    cashRegisterId: "reg-com-corrida",
    limit: 30,
  });
  const filledText = spaced(filled.host);
  assert.match(filledText, /^Recolhimentos neste caixa Corrida ABCDEF Ana/);
  assert.match(filledText, /Dinheiro acertado/);
  const empty = await view.mountAside(section("reg-sem-corrida"));
  await view.waitFor(
    () => empty.host.querySelector(".rr-status"),
    "vazio dito",
  );
  assert.equal(
    spaced(empty.host),
    "Recolhimentos neste caixa Nenhuma corrida teve dinheiro lançado neste caixa.",
  );
});

/* ------------------------------------------------------------------------ */
/* Entregas V3 6.5 — "Corrigir contagem" no recibo                           */
/* ------------------------------------------------------------------------ */

const CORRECTOR = [...ALL_PERMISSIONS, "cash_register.adjust"];
const R1 = "rcpt_000000CAIXA1";
const R2 = "rcpt_000000CORR2";

/** A doca com a corrida A recolhida, caixa fechado: contou 90 contra 100. */
function pendingSnapshotA() {
  const data = snapshot();
  data.runs[0] = runA({
    version: 4,
    phase: "AT_STORE",
    collectedAt: iso(5),
    returnedAt: iso(5),
    collectionReceiptId: R1,
    settlementPendingReason: "CASH_REGISTER_CLOSED",
  });
  return data;
}

/** O recibo DEPOIS da correcao: R1 como foi gravada, R2 a correcao. */
function correctedRunAReceipt() {
  const before = pendingRunAReceipt();
  const corrected = {
    ...before.current.custody,
    changeFundReturnedCents: 1500,
    count: {
      kind: "CORRECTED",
      countedCashCents: 9500,
      differenceCents: -500,
      reason: "Nota achada na mochila",
      hasReason: true,
      fromSeq: 2,
      fromReceiptId: R2,
    },
  };
  const receipt = staffReceipt({
    runId: RUN_A,
    receiptId: R2,
    at: iso(1),
    revisions: [
      before.revisions[0],
      revision(R2, 2, {
        kind: "COUNT_CORRECTION",
        at: iso(1),
        supersedes: R1,
        settlement: "PENDING",
        pendingReason: "CASH_REGISTER_CLOSED",
        custody: corrected,
      }),
    ],
  });
  return { ...receipt, run: { ...receipt.run, version: 5 } };
}

/** Abre o recibo da corrida A pelo "Ver recibo" do cartao pendente. */
async function openPendingReceipt(view) {
  await view.tab("collect");
  const card = view.$(`.rd-run-card[data-run-id="${RUN_A}"]`);
  await view.click(
    [...card.querySelectorAll("button")].find(
      (button) => text(button) === "Ver recibo",
    ),
  );
  await view.waitFor(
    () => view.$("#rd-inspector .rr-receipt[data-state]"),
    "o recibo abre",
  );
}

const correctionCalls = (view) =>
  view.calls.filter((call) => call.method === "deliveryRunCorrection");
const receiptReads = (view) =>
  view.calls.filter((call) => call.method === "deliveryRunReceipt").length;

/*
 * Nos testes da correcao, presenca, ausencia e foco sao conferidos como
 * booleano (`=== null`, `=== alvo`), nunca passando o no do jsdom ao `assert`:
 * na falha, o relatorio do node:test inspeciona `actual`, e inspecionar um no
 * do jsdom percorre o documento inteiro (visto na prova de mutacao do 6.5: o
 * processo passou de 13 GB e nao reprovou). A condicao e a mesma.
 */
const absent = (node) => node === null || node === undefined;

/** Abre o formulario e preenche valor e motivo. */
async function fillCorrection(view, amount, reason) {
  await view.click(view.buttonNamed("Corrigir contagem"));
  const form = view.$("#rd-inspector .rr-correction-form");
  assert.ok(form, "o formulario abre inline, no recibo");
  const [counted, motivo] = form.querySelectorAll("input");
  assert.equal(
    view.document.activeElement === counted,
    true,
    "o foco vai para o valor",
  );
  await view.type(counted, amount);
  await view.type(motivo, reason);
  return form;
}

test("V3-FIN03 (6.5): sem cash_register.adjust na sessao o recibo NAO oferece 'Corrigir contagem'", async (t) => {
  const view = await mount(t, {
    data: pendingSnapshotA(),
    sessionPermissions: ALL_PERMISSIONS,
  });
  view.handlers.deliveryRunReceipt = async () => pendingRunAReceipt();
  await openPendingReceipt(view);
  assert.equal(
    absent(view.$("#rd-inspector [data-section='correction']")),
    true,
    "sem cash_register.adjust a secao da correcao nao nasce",
  );
  assert.equal(
    absent(view.buttonNamed("Corrigir contagem")),
    true,
    "sem cash_register.adjust nao ha botao",
  );
});

test("V3-FIN03 (6.5): sem contagem gravada (nada em especie) nao ha formulario, mesmo com as duas permissoes", async (t) => {
  const view = await mount(t, {
    data: pendingSnapshotA(),
    sessionPermissions: CORRECTOR,
  });
  const semEspecie = pendingRunAReceipt();
  const nothing = {
    kind: "NOT_APPLICABLE",
    countedCashCents: null,
    differenceCents: null,
    reason: null,
    hasReason: false,
    fromSeq: null,
    fromReceiptId: null,
  };
  semEspecie.current = {
    ...semEspecie.current,
    custody: {
      ...semEspecie.current.custody,
      count: nothing,
      changeFundReturnedCents: null,
    },
  };
  view.handlers.deliveryRunReceipt = async () => semEspecie;
  await openPendingReceipt(view);
  assert.equal(
    absent(view.$("#rd-inspector [data-section='correction']")),
    true,
    "sem contagem gravada a secao da correcao nao nasce",
  );
});

test("V3-FIN03 (6.5): UM POST com If-Match, a revisao vista e a chave do gesto; o duplo toque faz uma chamada; o recibo e relido e o R1 fica como foi gravado", async (t) => {
  const view = await mount(t, {
    data: pendingSnapshotA(),
    sessionPermissions: CORRECTOR,
  });
  let corrected = false;
  view.handlers.deliveryRunReceipt = async () =>
    corrected ? correctedRunAReceipt() : pendingRunAReceipt();
  let release;
  view.handlers.deliveryRunCorrection = () =>
    new Promise((resolve) => {
      release = () => {
        corrected = true;
        resolve({
          ok: true,
          runId: RUN_A,
          receiptId: R2,
          seq: 2,
          supersedesId: R1,
          expectedCashCents: 10000,
          countedCashCents: 9500,
          differenceCents: -500,
        });
      };
    });
  await openPendingReceipt(view);
  const section = view.$("#rd-inspector [data-section='correction']");
  assert.ok(section, "a secao nasce com as duas permissoes e uma contagem");
  // Fechada: so o botao. Nada do formulario no caminho de quem so confere.
  assert.equal(
    absent(view.$("#rd-inspector .rr-correction-form")),
    true,
    "fechada, sem formulario",
  );
  const form = await fillCorrection(view, "95,00", "  Nota achada na mochila ");
  // O formulario mostra os numeros DO SERVIDOR; nenhuma diferenca calculada.
  assert.match(spaced(form), /Esperado R\$ 100,00 Contado agora R\$ 90,00/);
  assert.doesNotMatch(spaced(form), /R\$ 5,00/);

  const reads = receiptReads(view);
  const submit = view.buttonNamed("Registrar correção");
  await React.act(async () => {
    submit.click();
    submit.click();
  });
  await view.flush();
  assert.equal(correctionCalls(view).length, 1, "o duplo toque faz UM envio");
  const [call] = correctionCalls(view);
  const [token, runId, options] = call.args;
  assert.equal(token, TOKEN);
  assert.equal(runId, RUN_A);
  assert.equal(options.method, "POST");
  assert.deepEqual(options.body, {
    countedCashCents: 9500,
    reason: "Nota achada na mochila",
    baseReceiptId: R1,
  });
  assert.deepEqual(options.headers, { "If-Match": '"4"' });
  assert.match(
    options.idempotencyKey,
    /^delivery\.run\.receipt\.correct\.run_01HXYZABCDEF\.[A-Za-z0-9-]+$/,
  );
  // Enquanto o envio esta em voo, os campos ficam presos.
  assert.equal(form.querySelector("input").readOnly, true);
  assert.equal(view.buttonNamed("Registrando…")?.disabled, true);

  await React.act(async () => release());
  await view.waitFor(
    () =>
      view.$("#rd-inspector .rr-correction-notice")?.textContent ===
      "Correção registrada como R2.",
    "a correcao e anunciada",
  );
  assert.equal(
    view.$("#rd-inspector .rr-correction-notice").getAttribute("role"),
    "status",
  );
  await view.waitFor(() => receiptReads(view) > reads, "o recibo e relido");
  await view.waitFor(
    () => view.$$("#rd-inspector .rr-timeline > li").length === 2,
    "a linha do tempo ganha a R2",
  );
  const entries = view.$$("#rd-inspector .rr-timeline > li");
  assert.deepEqual(
    entries.map((entry) => entry.dataset.revision),
    [R1, R2],
  );
  const first = spaced(entries[0]);
  assert.match(first, /^R1 Recolhimento/);
  assert.match(first, /Contado R\$ 90,00 contado no balcão/);
  assert.match(first, /Motivo faltou troco/);
  assert.equal(entries[0].hasAttribute("data-current"), false);
  const second = spaced(entries[1]);
  assert.match(second, /^R2 Correção da contagem/);
  assert.match(second, /Contado R\$ 95,00 corrigido/);
  assert.match(second, /Motivo Nota achada na mochila/);
  assert.equal(entries[1].hasAttribute("data-current"), true);
  // O formulario fechou e o foco voltou ao botao que o abriu.
  assert.equal(
    absent(view.$("#rd-inspector .rr-correction-form")),
    true,
    "o formulario fecha",
  );
  assert.equal(
    view.document.activeElement === view.buttonNamed("Corrigir contagem"),
    true,
    "o foco volta ao botao que abriu o formulario",
  );
  assert.equal(correctionCalls(view).length, 1);
});

test("V3-FIN03 (6.5): resposta incerta rele o recibo, prende os campos e 'Conferir envio' repete a MESMA chave com o MESMO pedido", async (t) => {
  const view = await mount(t, {
    data: pendingSnapshotA(),
    sessionPermissions: CORRECTOR,
  });
  view.handlers.deliveryRunReceipt = async () => pendingRunAReceipt();
  let attempt = 0;
  view.handlers.deliveryRunCorrection = async () => {
    attempt += 1;
    if (attempt === 1) throw new ApiError("sem rede", 0, null);
    return {
      ok: true,
      runId: RUN_A,
      receiptId: R2,
      seq: 2,
      supersedesId: R1,
      expectedCashCents: 10000,
      countedCashCents: 9500,
      differenceCents: -500,
    };
  };
  await openPendingReceipt(view);
  const form = await fillCorrection(view, "95,00", "Nota achada na mochila");
  const reads = receiptReads(view);
  await view.click(view.buttonNamed("Registrar correção"));
  await view.waitFor(
    () => view.buttonNamed("Conferir envio"),
    "a incerteza oferece conferir",
  );
  assert.match(
    view.$("#rd-inspector .rr-correction-notice").textContent,
    /^Sem confirmação do envio/,
  );
  await view.waitFor(
    () => receiptReads(view) > reads,
    "o recibo e relido na incerteza",
  );
  // Os campos ficam presos ao que foi enviado.
  const [counted, motivo] = form.querySelectorAll("input");
  assert.equal(counted.readOnly, true);
  assert.equal(motivo.readOnly, true);
  assert.equal(counted.value, "95,00");
  assert.equal(
    absent(view.buttonNamed("Registrar correção")),
    true,
    "na incerteza nao ha envio novo",
  );

  await view.click(view.buttonNamed("Conferir envio"));
  await view.waitFor(() => correctionCalls(view).length === 2, "o reenvio");
  const [first, second] = correctionCalls(view).map((call) => call.args[2]);
  assert.equal(second.idempotencyKey, first.idempotencyKey, "a MESMA chave");
  assert.deepEqual(second.body, first.body, "o MESMO corpo");
  assert.deepEqual(second.headers, first.headers, "o MESMO If-Match");
  await view.waitFor(
    () =>
      view.$("#rd-inspector .rr-correction-notice")?.textContent ===
      "Correção registrada como R2.",
    "o reenvio confirma a correcao",
  );
  assert.equal(correctionCalls(view).length, 2);
});

test("V3-FIN03 (6.5): recusa nomeada (409 recibo mudou) rele o recibo, fecha o gesto e o proximo toque leva chave NOVA", async (t) => {
  const view = await mount(t, {
    data: pendingSnapshotA(),
    sessionPermissions: CORRECTOR,
  });
  view.handlers.deliveryRunReceipt = async () => pendingRunAReceipt();
  let attempt = 0;
  view.handlers.deliveryRunCorrection = async () => {
    attempt += 1;
    if (attempt === 1) {
      throw new ApiError("mudou", 409, {
        code: "DELIVERY_RUN_VERSION_CONFLICT",
        current: null,
      });
    }
    throw new ApiError("igual", 409, { code: "DELIVERY_RUN_COUNT_NO_CHANGE" });
  };
  await openPendingReceipt(view);
  await fillCorrection(view, "95,00", "Nota achada na mochila");
  const reads = receiptReads(view);
  await view.click(view.buttonNamed("Registrar correção"));
  await view.waitFor(
    () => view.$("#rd-inspector .rr-correction-notice[data-tone='error']"),
    "a recusa e dita",
  );
  assert.match(
    view.$("#rd-inspector .rr-correction-notice").textContent,
    /O recibo mudou desde que foi aberto/,
  );
  assert.equal(
    view.$("#rd-inspector .rr-correction-notice").getAttribute("role"),
    "alert",
  );
  await view.waitFor(
    () => receiptReads(view) > reads,
    "o recibo velho e relido",
  );
  // O formulario continua aberto e editavel; o proximo toque e outro gesto.
  assert.equal(
    view.$("#rd-inspector .rr-correction-form input").readOnly,
    false,
  );
  await view.click(view.buttonNamed("Registrar correção"));
  await view.waitFor(
    () => correctionCalls(view).length === 2,
    "o segundo gesto",
  );
  const [first, second] = correctionCalls(view).map((call) => call.args[2]);
  assert.notEqual(second.idempotencyKey, first.idempotencyKey, "chave NOVA");
  await view.waitFor(
    () =>
      /mesmo da contagem atual/.test(
        view.$("#rd-inspector .rr-correction-notice")?.textContent ?? "",
      ),
    "a segunda recusa e dita",
  );
});

/* ------------------------------------------------------------------------ */
/* Incremento 7 (Entregas V3): os herdados da V2 que so tinham o mecanismo   */
/* (U08, U09, U14) e a folha da doca na janela estreita do zoom (V3-UX10)    */
/* ------------------------------------------------------------------------ */

/** Uma regiao viva, como o leitor de tela a trata. */
const LIVE_REGION =
  '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"], [role="timer"], [role="marquee"]';

/** O evento de ponteiro cru (o jsdom nao tem `PointerEvent`). */
const pointer = async (view, element, type) => {
  assert.ok(element, `alvo do ${type} ausente`);
  await React.act(async () =>
    element.dispatchEvent(new view.window.Event(type, { bubbles: true })),
  );
  await view.flush();
};

test("V2-U08: com o dedo apertado na doca, sem selecao, a ordem nao muda; o pointerup e o clique caem na mesma corrida, nunca na vizinha", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const cards = () => view.$$('[data-band="collect"] > .rd-run-card');
  const order = () => cards().map((card) => card.dataset.runId);
  assert.deepEqual(order(), [RUN_A, RUN_C]);
  assert.equal(
    globalThis.__deliveryMapProps.selectedId ?? null,
    null,
    "nada selecionado",
  );
  // O dedo encosta no "Mais" do PRIMEIRO cartao da tela (Ana).
  const underFinger = () => cards()[0].querySelector(".rd-run-more");
  const pressed = underFinger();
  await pointer(view, pressed, "pointerdown");
  // Com o dedo apertado, o servidor manda Carla antes de Ana.
  const next = snapshot();
  next.runs = [runC(), runA(), runB()];
  await view.pushSnapshot(next);
  assert.deepEqual(order(), [RUN_A, RUN_C], "a ordem nao muda debaixo do dedo");
  // O dedo solta no MESMO lugar da tela: o que esta ali e a mesma corrida.
  const released = underFinger();
  assert.equal(released, pressed, "o pointerup cai no mesmo controle");
  await pointer(view, released, "pointerup");
  await view.click(released);
  assert.equal(
    view.$("#rd-inspector")?.getAttribute("aria-label"),
    "Detalhes da corrida de Ana",
    "o clique abre a corrida que estava sob o dedo, e nao a vizinha",
  );
  // Fechado o inspetor, com o dedo solto, vale a ordem do servidor.
  await view.key(view.$("#rd-inspector"), "Escape");
  assert.deepEqual(order(), [RUN_C, RUN_A]);
  assert.ok(view.calls.every((call) => call.method === "deliveryMapSnapshot"));
});

test("o dedo apertado com parada selecionada nao re-renderiza a Central, e segura a ordem se a selecao sair antes de soltar", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const cards = () => view.$$('[data-band="collect"] > .rd-run-card');
  const order = () => cards().map((card) => card.dataset.runId);
  await view.click(
    view.$(`[data-run-id="${RUN_A}"] .rd-runline-node[data-stop-id="s1"]`),
  );
  assert.equal(globalThis.__deliveryMapProps.selectedId, "s1");
  // A selecao ja congela a ordem: apertar e soltar nao muda nada que se veja,
  // e o mapa (filho da Central) nao recebe props novas.
  const before = globalThis.__deliveryMapProps;
  const pressed = cards()[0].querySelector(".rd-run-more");
  await pointer(view, pressed, "pointerdown");
  assert.equal(globalThis.__deliveryMapProps, before, "o toque nao re-renderizou a Central");
  await pointer(view, pressed, "pointerup");
  assert.equal(globalThis.__deliveryMapProps, before, "soltar com selecao nao re-renderizou a Central");
  await pointer(view, pressed, "pointerdown");
  // A ordem nova ja esta aguardando enquanto a selecao segura os cartoes.
  // Limpar a selecao nao pode descartar essa base antes de o dedo assumir.
  const next = snapshot();
  next.runs = [runC(), runA(), runB()];
  await view.pushSnapshot(next);
  assert.deepEqual(order(), [RUN_A, RUN_C], "a selecao segura a ordem que chegou");
  // A selecao sai com o dedo ainda apertado (o fundo do mapa limpa a selecao):
  // agora e o dedo que segura a ordem.
  await React.act(async () => globalThis.__deliveryMapProps.onClearSelection());
  await view.flush();
  assert.equal(globalThis.__deliveryMapProps.selectedId ?? null, null);
  assert.deepEqual(order(), [RUN_A, RUN_C], "a ordem nao muda debaixo do dedo");
  await pointer(view, pressed, "pointerup");
  assert.deepEqual(order(), [RUN_C, RUN_A], "solto o dedo, vale a ordem do servidor");
});

test("V2-U09: o cartao selecionado recebe atualizacao do servidor — o mesmo no, o foco, a selecao, o inspetor aberto e a rolagem da doca continuam", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  await view.click(
    view.$(`[data-run-id="${RUN_A}"] .rd-runline-node[data-stop-id="s1"]`),
  );
  assert.equal(globalThis.__deliveryMapProps.selectedId, "s1");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-run-more`));
  assert.ok(view.$("#rd-inspector"), "o inspetor aberto (a expansao)");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  card.focus();
  const scroll = view.$(".rd-dock-scroll");
  scroll.scrollTop = 140;
  assert.match(text(card.querySelector(".rd-collect-cta")), /100,00/);
  // O servidor atualiza a corrida de Ana: o resumo do Recolher mudou.
  const next = snapshot();
  next.runs = [
    runA({
      version: 4,
      collect: collectA({
        expectedCashCents: 12000,
        cashSalesCents: 10000,
        summaryVersion: "sv-aaaa0002",
      }),
    }),
    runB(),
    runC(),
  ];
  await view.pushSnapshot(next);
  const after = view.$(`[data-run-id="${RUN_A}"]`);
  assert.equal(after, card, "o mesmo no do cartao, e nao um novo");
  assert.match(
    text(after.querySelector(".rd-collect-cta")),
    /120,00/,
    "o valor novo chegou",
  );
  assert.equal(view.document.activeElement, card, "o foco continua no cartao");
  assert.equal(
    globalThis.__deliveryMapProps.selectedId,
    "s1",
    "a selecao continua",
  );
  assert.ok(view.$("#rd-inspector"), "o inspetor continua aberto");
  assert.equal(scroll.scrollTop, 140, "a rolagem da doca continua");
});

test("V2-U14: o 'saiu ha N min' da corrida anda com o relogio sem mexer em regiao viva — nada e anunciado a cada segundo", async (t) => {
  const realNow = Date.now;
  let skew = 0;
  Date.now = () => realNow() + skew;
  t.after(() => {
    Date.now = realNow;
  });
  const view = await mount(t);
  await view.tab("dispatched");
  const ago = () => view.$(`[data-run-id="${RUN_B}"] .rd-run-ago`);
  assert.match(text(ago()), /^saiu há \d+ min$/);
  assert.equal(
    ago().closest(LIVE_REGION),
    null,
    "o contador nao mora numa regiao viva",
  );
  const spoken = [];
  const hear = (records) => {
    for (const record of records)
      for (const node of [record.target, ...record.addedNodes]) {
        const element = node.nodeType === 1 ? node : node.parentElement;
        const region = element?.closest(LIVE_REGION);
        if (region) spoken.push(text(region));
      }
  };
  const observer = new view.window.MutationObserver(hear);
  observer.observe(view.$(".rd-page"), {
    subtree: true,
    childList: true,
    characterData: true,
  });
  const before = text(ago());
  // Tres minutos no relogio; o tique de 1 s do relogio da tela passa.
  skew = 3 * 60_000;
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 1_150)));
  await view.flush();
  assert.notEqual(text(ago()), before, "o relogio andou no cartao");
  hear(observer.takeRecords());
  observer.disconnect();
  assert.deepEqual(spoken, [], "nenhuma regiao viva mudou com o relogio");
});

test("V3-UX10: na folha fechada da janela estreita, tocar numa etapa abre a lista nela; a raiz sabe da folha aberta (o launcher da Sinapse sai) e esquece ao fechar", async (t) => {
  const view = await mount(t);
  const page = view.$(".rd-page");
  const root = view.document.documentElement;
  assert.equal(page.dataset.dock, "closed");
  assert.equal(root.dataset.rdDock, undefined);
  await view.tab("collect");
  assert.equal(page.dataset.dock, "open", "a etapa tocada abre a folha");
  assert.equal(root.dataset.rdDock, "open");
  assert.ok(
    view.$('[data-band="collect"] > .rd-run-card'),
    "com a lista da etapa",
  );
  await view.click(view.$(".rd-dock-handle"));
  assert.equal(page.dataset.dock, "closed");
  assert.equal(root.dataset.rdDock, undefined, "fechada, o launcher volta");
  // O historico ("Entregues", no cabecalho) tambem abre a folha.
  await view.click(view.$('.rd-dock-header .rd-tab[data-tone="delivered"]'));
  assert.equal(page.dataset.dock, "open");
});

/*
 * V2-M06 — PARA ONDE VAI O FOCO QUANDO O CARTAO SAI (Entregas V3, incremento
 * 7). O U06 prova o toast depois do commit e o recibo acessivel; faltava o
 * foco. Recolhida e acertada, a corrida sai de "Recolher" no refetch — com o
 * foco do teclado DENTRO do cartao (no botao "Recolher"). Medido em 172dd0d8:
 * o foco caia no `<body>`, e o leitor de tela e o teclado recomecavam do topo
 * da pagina. Agora ele vai para o cartao vizinho da mesma faixa; com a faixa
 * vazia, para a aba ativa. Nunca para o `body`.
 */
function closedRunA() {
  return runA({
    version: 4,
    phase: "CLOSED",
    collectedAt: iso(0),
    returnedAt: iso(0),
    closedAt: iso(0),
    collectionReceiptId: "rcpt_000000DONE01",
  });
}

test("V2-M06: recolhida, a corrida sai de 'Recolher' e o foco vai para o cartao vizinho — nunca para o body", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => {
    view.state.data = {
      ...view.state.data,
      runs: [closedRunA(), runB(), runC()],
    };
    return settledResult(RUN_A, "rcpt_000000DONE01");
  };
  await view.tab("collect");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.getAttribute("data-run-id")),
    [RUN_A, RUN_C],
  );
  const cta = view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`);
  await React.act(async () => cta.focus());
  assert.equal(view.document.activeElement === cta, true);
  await view.click(cta);
  await view.flush();
  await view.flush();
  assert.equal(
    view.$(`[data-run-id="${RUN_A}"]`),
    null,
    "a corrida fechada sai de Recolher",
  );
  const active = view.document.activeElement;
  assert.notEqual(active?.tagName, "BODY", "o foco caiu no body");
  assert.equal(
    active?.getAttribute("data-run-id"),
    RUN_C,
    `o foco foi para ${active?.tagName}.${active?.className}`,
  );
  // O feedback continua um so, depois do commit.
  assert.deepEqual(view.toasts, [
    { tone: "success", message: "Corrida de Ana recolhida · recibo DONE01" },
  ]);
});

test("V2-M06: a ultima corrida de 'Recolher' sai e o foco vai para a aba ativa", async (t) => {
  // Sem a corrida da Carla (e a parada dela): a de Ana e a unica a recolher.
  const base = snapshot();
  const view = await mount(t, {
    data: {
      ...base,
      runs: [runA(), runB()],
      deliveries: base.deliveries.filter((delivery) => delivery.id !== "s4"),
    },
  });
  view.handlers.deliveryRunCollect = async () => {
    view.state.data = { ...view.state.data, runs: [closedRunA(), runB()] };
    return settledResult(RUN_A, "rcpt_000000DONE01");
  };
  await view.tab("collect");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.getAttribute("data-run-id")),
    [RUN_A],
  );
  const cta = view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`);
  await React.act(async () => cta.focus());
  await view.click(cta);
  await view.flush();
  await view.flush();
  assert.equal(view.$(`[data-run-id="${RUN_A}"]`), null);
  const active = view.document.activeElement;
  assert.notEqual(active?.tagName, "BODY", "o foco caiu no body");
  assert.equal(
    active === view.$('.rd-tab[data-tone="collect"]'),
    true,
    `o foco foi para ${active?.tagName}.${active?.className}`,
  );
});

test("V4: refetch hides the focused pooled result, skips excluded runs and preserves an outside interaction", async (t) => {
  const middleId = "run_01HMIDDLEDDD";
  const base = snapshot();
  base.runs = [
    runA(),
    runC({ id: middleId, courierId: "courier-d", stopIds: ["s5"] }),
    runC(),
  ];
  base.couriers.push(courier({ id: "courier-d", name: "Duda" }));
  base.deliveries = base.deliveries.map((entry) => ({
    ...entry,
    customerName: "Visivel",
  }));
  base.deliveries.push(
    stop({
      id: "s5",
      code: "1005",
      customerName: "Oculto",
      courierId: "courier-d",
      courierName: "Duda",
      runId: middleId,
    }),
  );
  const view = await mount(t, { data: base });
  await view.tab("collect");
  const search = view.$('input[type="search"]');
  await view.type(search, "Visivel");
  let cardA = view.$(`[data-run-id="${RUN_A}"]`);
  const middle = view.$(`[data-run-id="${middleId}"]`);
  let cardC = view.$(`[data-run-id="${RUN_C}"]`);
  assert.equal(middle.hidden, true, "an excluded base-page run remains hidden");
  assert.equal(cardA.nextElementSibling, middle);
  assert.equal(middle.nextElementSibling, cardC);
  const withMatches = (a, c) => ({
    ...base,
    deliveries: base.deliveries.map((entry) => ({
      ...entry,
      customerName: ["s1", "s2"].includes(entry.id)
        ? a
          ? "Visivel"
          : "Corrigido"
        : entry.id === "s4"
          ? c
            ? "Visivel"
            : "Corrigido"
          : entry.customerName,
    })),
  });
  await React.act(async () => cardA.querySelector(".rd-collect-cta").focus());
  await view.pushSnapshot(withMatches(false, true));
  assert.equal(
    view.$(`[data-run-id="${RUN_A}"]`),
    cardA,
    "the base-page run retains its identity while filtered out",
  );
  assert.equal(cardA.hidden, true);
  assert.equal(cardA.isConnected, true);
  assert.equal(
    view.document.activeElement,
    cardC,
    "forward traversal targets the next remaining result",
  );

  await view.pushSnapshot(withMatches(true, true));
  cardA = view.$(`[data-run-id="${RUN_A}"]`);
  await view.pushSnapshot(withMatches(true, false));
  assert.equal(
    view.document.activeElement,
    cardA,
    "backward traversal targets the preceding remaining result",
  );

  await view.pushSnapshot(withMatches(true, true));
  cardC = view.$(`[data-run-id="${RUN_C}"]`);
  await React.act(async () => search.focus());
  await view.pushSnapshot(withMatches(false, true));
  assert.equal(
    view.document.activeElement,
    search,
    "a background update does not steal search focus",
  );

  await React.act(async () => cardC.focus());
  await view.pushSnapshot(withMatches(false, false));
  assert.equal(
    view.document.activeElement,
    view.$('.rd-tab[data-tone="collect"]'),
    "no visible neighbor falls back to the current tab",
  );

  await view.pushSnapshot(withMatches(true, true));
  cardA = view.$(`[data-run-id="${RUN_A}"]`);
  cardC = view.$(`[data-run-id="${RUN_C}"]`);
  await React.act(async () => cardA.focus());
  await view.pushSnapshot({
    ...withMatches(true, true),
    runs: [closedRunA(), base.runs[1], runC()],
  });
  assert.equal(view.$(`[data-run-id="${RUN_A}"]`), null);
  assert.equal(
    view.document.activeElement,
    cardC,
    "a completed run moves focus to the next remaining result",
  );
});

test("V4: pooled hidden run is kept across an equivalent snapshot and pruned on run or summary revision", async (t) => {
  let data = snapshot();
  data.deliveries = data.deliveries.map((entry) => ({
    ...entry,
    customerName: entry.id === "s4" ? "Alvo" : "Outro",
  }));
  const view = await mount(t, { data });
  await view.tab("collect");
  const search = view.$('input[type="search"]');
  const first = view.$(`[data-run-id="${RUN_A}"]`);
  await view.type(search, "Alvo");
  assert.equal(first.hidden, true);
  await view.pushSnapshot(structuredClone(data));
  assert.equal(view.$(`[data-run-id="${RUN_A}"]`), first);
  assert.equal(first.hidden, true);

  data = {
    ...data,
    runs: data.runs.map((entry) =>
      entry.id === RUN_A ? { ...entry, version: entry.version + 1 } : entry,
    ),
  };
  await view.pushSnapshot(data);
  assert.equal(
    view.$(`[data-run-id="${RUN_A}"]`),
    null,
    "old run revision remained pooled",
  );
  assert.equal(first.isConnected, false);
  await view.type(search, "");
  const replacement = view.$(`[data-run-id="${RUN_A}"]`);
  assert.ok(replacement);
  assert.notEqual(replacement, first);
  await view.type(search, "Alvo");
  assert.equal(replacement.hidden, true);
  data = {
    ...data,
    runs: data.runs.map((entry) =>
      entry.id === RUN_A
        ? {
            ...entry,
            collect: { ...entry.collect, summaryVersion: "sv-new-summary" },
          }
        : entry,
    ),
  };
  await view.pushSnapshot(data);
  assert.equal(
    view.$(`[data-run-id="${RUN_A}"]`),
    null,
    "old financial summary remained pooled",
  );
  assert.equal(replacement.isConnected, false);
  assert.equal(view.$(`[data-run-id="${RUN_C}"]`).hidden, false);
});
