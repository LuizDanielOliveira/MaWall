import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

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
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__deliveryApi(method, args) });",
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
const { RealtimeConnectionContext } = await import("../realtime/use-realtime.ts");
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
const text = (element) =>
  (element?.textContent ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
/** O texto com um espaco entre elementos vizinhos ("dt dd"), para frases compostas. */
const spaced = (element) => {
  if (!element) return "";
  const parts = [];
  const doc = element.ownerDocument;
  const walker = doc.createTreeWalker(element, doc.defaultView.NodeFilter.SHOW_TEXT);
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
    deliveredAt: iso(10),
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
    courierReportedDeliveredAt: iso(10),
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
      courier({ id: "courier-c", name: "Carla", vehicle: "BIKE", activeCount: 1 }),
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
        deliveredAt: iso(6),
        courierReportedDeliveredAt: iso(6),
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
        deliveredAt: iso(15),
        paymentStatus: "PREPAID",
        paymentMethod: "PIX_ONLINE",
        totalCents: 6000,
        courierReportedDeliveredAt: iso(15),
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
  } = options;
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
  t.after(async () => {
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
  const tree = React.createElement(
    QueryClientProvider,
    { client },
    React.createElement(RoutesDeliveries, {
      token: TOKEN,
      permissions,
      realtimeActive: true,
    }),
  );
  await React.act(async () =>
    root.render(
      realtime
        ? React.createElement(
            RealtimeConnectionContext.Provider,
            { value: realtime },
            tree,
          )
        : tree,
    ),
  );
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
    pushSnapshot: async (next) => {
      state.data = next;
      await React.act(async () =>
        client.setQueriesData({ queryKey: ["delivery", "map-snapshot"] }, next),
      );
      await flush();
    },
    collectCalls: () => calls.filter((call) => call.method === "deliveryRunCollect"),
    mutations: () =>
      calls.filter(
        (call) =>
          call.method !== "deliveryMapSnapshot" &&
          call.method !== "deliveryRun" &&
          call.method !== "deliveryRunReceipt",
      ),
  };
  return view;
}

/* ------------------------------------------------------------------------ */
/* U01 / U02 — as vistas e o cartao                                          */
/* ------------------------------------------------------------------------ */

test("U01: quatro vistas, e 'Na rua' e 'Recolher' contam corridas com a unidade", async (t) => {
  const view = await mount(t);
  const tabs = view.$$(".rd-tab");
  assert.deepEqual(
    tabs.map((tab) => tab.dataset.tone),
    ["pending", "dispatched", "collect", "delivered"],
  );
  assert.deepEqual(
    tabs.map((tab) => text(tab).replace(text(tab.querySelector("b")), "").trim()),
    ["Saídas", "Na rua", "Recolher", "Entregues"],
  );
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
  assert.equal(spaced(view.$('[data-band="dispatched"] .rd-band-head')), "Na rua 1 corrida · 1 parada");
  // A parada na rua NAO vira linha solta ao lado do cartao.
  assert.equal(view.$('[data-delivery-id="s3"]'), null);

  await view.tab("collect");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.dataset.runId),
    [RUN_A, RUN_C],
  );
  assert.equal(spaced(view.$('[data-band="collect"] .rd-band-head')), "Recolher 2 corridas · 3 paradas");

  await view.tab("delivered");
  assert.equal(view.$(".rd-run-card"), null);
  assert.deepEqual(
    view.$$("[data-delivery-id]").map((row) => row.dataset.deliveryId).sort(),
    ["s1", "s2", "s4"],
  );
  assert.ok(view.calls.every((call) => call.method === "deliveryMapSnapshot"));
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
  assert.match(text(card.querySelector(".rd-run-next")), /^Retorno estimado \d{2}:\d{2}$/);
  // Carla esta na loja pelo servidor e relatou a volta.
  const cardC = view.$(`.rd-run-card[data-run-id="${RUN_C}"]`);
  assert.equal(cardC.dataset.phase, "atStore");
  assert.equal(text(cardC.querySelector(".rd-run-next")), "Motoboy disse que voltou");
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
  assert.equal(inspector.getAttribute("aria-label"), "Detalhes da corrida de Ana");
  assert.equal(inspector.getAttribute("aria-modal"), null, "o inspetor nunca e modal");
  assert.equal(view.document.activeElement, inspector);
  assert.equal(more.getAttribute("aria-expanded"), "true");
  assert.ok(card.classList.contains("is-sel"));
  // Os fatos da parada, como o servidor os mandou.
  const stopS1 = inspector.querySelector('.rd-inspector-stop[data-stop-id="s1"]');
  assert.ok(stopS1);
  assert.match(spaced(stopS1), /Endereço Rua Um, 10/);
  assert.match(spaced(stopS1), /Motoboy declarou: Dinheiro · cliente entregou R\$ 100,00/);
  // A acao rara so aparece depois de "Mais".
  assert.equal(view.buttonNamed("Acertar só esta parada"), undefined);
  await view.click(stopS1.querySelector(".rd-btn-more"));
  assert.ok(view.buttonNamed("Acertar só esta parada"));
  assert.equal(view.buttonNamed("Registrar retorno desta parada"), undefined, "sem settledAt o retorno por parada nao nasce");
  // Escape fecha e o foco volta ao botao que abriu.
  await view.key(inspector, "Escape");
  assert.equal(view.$("#rd-inspector"), null);
  await view.flush();
  assert.equal(view.document.activeElement, more);
  assert.equal(view.mutations().length, 0, "abrir e fechar o inspetor nao comanda nada");
});

test("U03b: trocar de corrida com o inspetor aberto refoca o painel e, ao fechar, devolve o foco ao botao da corrida MOSTRADA", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const moreA = view.$(`.rd-run-card[data-run-id="${RUN_A}"] .rd-run-more`);
  const moreC = view.$(`.rd-run-card[data-run-id="${RUN_C}"] .rd-run-more`);
  moreA.focus();
  await view.click(moreA);
  assert.equal(view.$("#rd-inspector").getAttribute("aria-label"), "Detalhes da corrida de Ana");
  assert.equal(view.document.activeElement, view.$("#rd-inspector"));
  // O operador vai ao "Mais" de Carla com o painel de Ana aberto.
  moreC.focus();
  await view.click(moreC);
  await view.flush();
  const inspector = view.$("#rd-inspector");
  assert.equal(inspector.getAttribute("aria-label"), "Detalhes da corrida de Carla");
  assert.equal(view.document.activeElement, inspector, "o painel e refocado na corrida nova");
  assert.equal(moreC.getAttribute("aria-expanded"), "true");
  assert.equal(moreA.getAttribute("aria-expanded"), "false");
  await view.key(inspector, "Escape");
  assert.equal(view.$("#rd-inspector"), null);
  await view.flush();
  assert.equal(view.document.activeElement, moreC, "o foco volta ao botao da corrida que estava aberta, nao ao da primeira");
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
  assert.equal(cardC.getAttribute("aria-label"), "Corrida de Carla · 1 de 1 parada · Na loja");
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
  assert.equal(enUS.delivery.run.line.aria_one, "Run path: store and {{count}} stop");
  assert.equal(enUS.delivery.run.stopsProgress_one, "{{done}}/{{total}} stop");
  assert.equal(enUS.delivery.run.cardAria_one, "{{courier}}'s run · {{done}} of {{total}} stop · {{phase}}");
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
  assert.match(spaced(summary), /Espécie esperada R\$ 100,00 R\$ 80,00 em vendas \+ R\$ 20,00 de fundo de troco/);
  assert.match(spaced(summary), /Eletrônicos 1002 Pix R\$ 35,00 declarado pelo motoboy/);
  const ctaC = view.$(`[data-run-id="${RUN_C}"] .rd-collect-cta`);
  assert.equal(text(ctaC), "Recolher · sem dinheiro em espécie");
  assert.match(spaced(view.$(`[data-run-id="${RUN_C}"] .rd-collect-summary`)), /Pré-pagos R\$ 60,00/);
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
  view.handlers.deliveryRunReceipt = async () => ({
    receiptId: "rcpt_000000DONE01",
    runId: RUN_A,
    collectedAt: iso(0),
    collectedBy: "Maria",
    summary: collectA(),
  });
  await view.tab("collect");
  const cta = view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`);
  await view.click(cta);
  assert.equal(view.collectCalls().length, 1);
  const [tokenArg, runIdArg, body, options] = view.collectCalls()[0].args;
  assert.equal(tokenArg, TOKEN);
  assert.equal(runIdArg, RUN_A);
  assert.deepEqual(body, { summaryVersion: "sv-aaaaaaaa", expectedCashCents: 10000 });
  assert.equal(options.version, 3, "If-Match leva a versao da corrida");
  assert.match(options.idempotencyKey, /^delivery\.run\.collect\.run_01HXYZABCDEF\./);
  assert.equal(view.$('[role="dialog"]'), null, "recolher nao abre modal");
  // Em voo: rotulo honesto, botao travado, segundo clique nao sai.
  const busy = view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`);
  assert.equal(text(busy), "Recolhendo…");
  assert.equal(busy.disabled, true);
  assert.equal(view.$(`[data-run-id="${RUN_A}"]`).dataset.collect, "collecting");
  await React.act(async () => busy.click());
  await React.act(async () => busy.click());
  assert.equal(view.collectCalls().length, 1, "duplo envio");
  // A resposta chega: o recolhimento e afirmado SO agora.
  await React.act(async () => release());
  await view.flush();
  await view.flush();
  assert.equal(view.$(`[data-run-id="${RUN_A}"]`), null, "a corrida fechada sai de Recolher");
  assert.deepEqual(view.toasts, [
    { tone: "success", message: "Corrida de Ana recolhida · recibo DONE01" },
  ]);
  assert.ok(
    view.calls.filter((call) => call.method === "deliveryMapSnapshot").length >= 2,
    "o sucesso invalida o instantaneo",
  );
  // O caminho ate o recibo fica: "Recolhidas nesta sessao" -> inspetor com o recibo do servidor.
  const recent = view.$(".rd-recent-receipts");
  assert.ok(recent, "os recibos desta sessao");
  assert.match(text(recent), /Ana/);
  await view.click(recent.querySelector("button"));
  const inspector = view.$("#rd-inspector");
  assert.ok(inspector);
  assert.match(spaced(inspector), /Recibo DONE01/);
  assert.match(spaced(inspector), /Recebido por Maria em \d{2}:\d{2}/);
  assert.match(spaced(inspector), /Espécie esperada R\$ 100,00/);
  const receiptCalls = view.calls.filter((call) => call.method === "deliveryRunReceipt");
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
    collect: collectA({ expectedCashCents: 12000, cashSalesCents: 10000, summaryVersion: "sv-bbbbbbbb" }),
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
  assert.equal(text(card.querySelector(".rd-collect-cta")), "Recolher R$ 120,00");
  assert.equal(card.querySelector(".rd-collect-cta").disabled, false);
  assert.equal(view.$('[role="dialog"]'), null);
  assert.equal(view.toasts.length, 0, "conflito nao vira toast: a resposta esta no cartao");

  await view.click(card.querySelector(".rd-collect-cta"));
  const [first, second] = view.collectCalls();
  assert.equal(first.args[3].version, 3);
  assert.equal(second.args[3].version, 4);
  assert.deepEqual(second.args[2], { summaryVersion: "sv-bbbbbbbb", expectedCashCents: 12000 });
  assert.notEqual(
    first.args[3].idempotencyKey,
    second.args[3].idempotencyKey,
    "a recusa nomeada fecha o gesto: o proximo toque e outro gesto",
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
      blockers: [{ code: "PAYMENT_UNKNOWN", deliveryId: "s2", message: "sem forma" }],
    }),
  });
  const view = await mount(t, { data });
  view.handlers.deliveryRunCollect = async () => settledResult(RUN_A, "rcpt_000000RESOLV");
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  const cta = () => card.querySelector(".rd-collect-cta");
  assert.equal(text(cta()), "Resolver pagamento e recolher");
  assert.equal(cta().disabled, true);
  assert.equal(text(card.querySelector(".rd-collect-cash strong")), "—", "nulo e nulo, nunca zero");
  const unknown = card.querySelector('.rd-collect-unknown[data-delivery-id="s2"]');
  assert.match(text(unknown.querySelector("legend")), /Como o cliente pagou em 1002\? R\$ 35,00 a receber/);

  // Eletronico: o valor em especie nao muda.
  await view.click(unknown.querySelector('.rd-collect-method[data-method="pix"]'));
  assert.equal(text(cta()), "Recolher R$ 100,00");
  assert.equal(cta().disabled, false);

  // Dinheiro: pede o que o cliente entregou e o valor entra na especie.
  await view.click(unknown.querySelector('.rd-collect-method[data-method="cash"]'));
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
    resolutions: [{ deliveryId: "s2", paymentMethod: "CASH", tenderedCents: 3500 }],
  });
});

/* ------------------------------------------------------------------------ */
/* U09 — registrar diferenca                                                 */
/* ------------------------------------------------------------------------ */

test("U09: 'Registrar diferenca' pede valor contado e motivo, e viaja no mesmo POST", async (t) => {
  const view = await mount(t);
  view.handlers.deliveryRunCollect = async () => settledResult(RUN_A, "rcpt_000000DIFF01");
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  const cta = () => card.querySelector(".rd-collect-cta");
  await view.click(card.querySelector(".rd-collect-difference-toggle"));
  assert.equal(cta().disabled, true, "aberta sem valor, nao fecha");
  const received = card.querySelector(".rd-collect-difference .rd-collect-money input");
  const reason = card.querySelector(".rd-collect-reason");
  await view.type(received, "90,00");
  assert.equal(cta().disabled, true, "sem motivo, nao fecha");
  await view.type(reason, "faltou troco");
  assert.equal(cta().disabled, false);
  assert.equal(text(cta()), "Recolher R$ 100,00", "o compromisso continua o do servidor");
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
  await view.tab("collect");
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-collect-cta`));
  await view.flush();
  const runReads = view.calls.filter((call) => call.method === "deliveryRun");
  assert.equal(runReads.length, 1, "a verdade e relida do servidor");
  assert.deepEqual(runReads[0].args.slice(0, 2), [TOKEN, RUN_A]);
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  assert.equal(card.dataset.collect, "done");
  assert.match(text(card.querySelector(".rd-collect-done")), /Corrida recolhida/);
  assert.equal(view.toasts.length, 0, "nada e afirmado alem do que o servidor gravou");
});

test("U10b: timeout sem gravacao devolve o botao com a MESMA chave; releitura que falha diz 'conferir de novo'", async (t) => {
  const view = await mount(t);
  let collectAttempt = 0;
  view.handlers.deliveryRunCollect = async () => {
    collectAttempt += 1;
    if (collectAttempt === 1)
      throw new ApiError("network", 0, null);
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
  assert.equal(card.querySelector(".rd-collect-cta").disabled, false, "o toque seguinte e oferecido");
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
      collect: collectA({ expectedCashCents: 12000, cashSalesCents: 10000, summaryVersion: "sv-bbbbbbbb" }),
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
  assert.equal(text(card.querySelector(".rd-collect-cta")), "Recolher R$ 120,00", "o valor relido, nao o mostrado");
  assert.equal(view.toasts.length, 0, "conflito nao vira toast nem 'falhou'");
});

test("U10e: 504 do gateway sem `code` e incerteza, nao recusa: 'Confirmando…', releitura, e a MESMA chave na retentativa", async (t) => {
  const view = await mount(t);
  let collectAttempt = 0;
  view.handlers.deliveryRunCollect = async () => {
    collectAttempt += 1;
    if (collectAttempt === 1) throw new ApiError("gateway", 504, "<html>Gateway Time-out</html>");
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
  assert.equal(card.dataset.collect, "idle", "mesma base e nada gravado: o botao volta");
  assert.equal(view.toasts.length, 0, "nenhum 'Nao foi possivel recolher' para uma resposta que nao veio do servidor");
  await view.click(card.querySelector(".rd-collect-cta"));
  const [first, second] = view.collectCalls();
  assert.equal(first.args[3].idempotencyKey, second.args[3].idempotencyKey, "o mesmo gesto, a mesma chave");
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
    if (collectAttempt <= 2) throw new ApiError("conflict", 409, codes[collectAttempt - 1]);
    if (collectAttempt === 3) throw new ApiError("conflict", 409, { code: "IDEMPOTENCY_FINGERPRINT_MISMATCH" });
    return settledResult(RUN_A, "rcpt_000000IDEM01");
  };
  view.handlers.deliveryRun = async () => runA();
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  const cta = () => card.querySelector(".rd-collect-cta");
  await view.click(cta());
  await view.flush();
  assert.equal(card.dataset.collect, "idle", "PENDING: relido, nada gravado, botao de volta");
  await view.click(cta());
  await view.flush();
  assert.equal(card.dataset.collect, "idle", "OUTCOME_UNKNOWN: idem");
  await view.click(cta());
  await view.flush();
  assert.equal(card.dataset.collect, "conflict", "FINGERPRINT: a chave desta base nao serve mais");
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
  assert.match(text(card.querySelector(".rd-collect-done")), /Corrida recolhida/);
  assert.equal(view.buttonNamed("Ver recibo"), undefined, "sem id de recibo nao ha botao para um recibo que nao existe");
  assert.equal(view.calls.filter((call) => call.method === "deliveryRunReceipt").length, 0);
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
  view.handlers.deliveryRunReceipt = async () => ({
    receiptId: "rcpt_000000PENDRC",
    runId: RUN_A,
    collectedAt: iso(0),
    collectedBy: "Maria",
    summary: collectA(),
  });
  await view.tab("collect");
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  await view.click(card.querySelector(".rd-collect-cta"));
  await view.flush();
  assert.equal(card.dataset.collect, "pending");
  const receipt = view.buttonNamed("Ver recibo");
  assert.ok(receipt);
  await view.click(receipt);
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

/* ------------------------------------------------------------------------ */
/* U13 / U14 — permissao e servidor fora                                     */
/* ------------------------------------------------------------------------ */

test("U13: recolher exige delivery.deliver E delivery.return — sem as duas o resumo aparece e o botao nao nasce", async (t) => {
  const view = await mount(t, { permissions: ["delivery.view", "delivery.deliver"] });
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
    await view.client.refetchQueries({ queryKey: ["delivery", "map-snapshot"] });
  });
  await view.flush();
  const card = view.$(`[data-run-id="${RUN_A}"]`);
  assert.ok(card, "os dados anteriores continuam na tela");
  assert.equal(card.querySelector(".rd-collect-cta").disabled, true);
  assert.match(text(card), /Sem conexão com o servidor: recolha quando a conexão voltar\./);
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
  assert.equal(view.$("#rd-inspector").getAttribute("aria-label"), "Detalhes da corrida de Ana");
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
  assert.equal(view.$(".rd-empty"), null, "fila limpa sem instantaneo seria mentira");
  assert.equal(view.$(".rd-tab b"), null, "contagem sem instantaneo seria zero inventado");
  assert.equal(view.$(".rd-dock-count"), null);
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

test("M01c: servidor anterior (sem runs) — a corrida nasce legada, sem codigo inventado e sem valor inventado", async (t) => {
  const data = snapshot();
  delete data.runs;
  for (const delivery of data.deliveries) delivery.runId = null;
  const view = await mount(t, { data });
  await view.tab("collect");
  // Carla relatou a volta: e a unica corrida com fato de presenca.
  const cards = view.$$(".rd-run-card");
  assert.deepEqual(
    cards.map((card) => card.dataset.runId),
    [`legacy:courier-c@${iso(40)}`],
  );
  const card = cards[0];
  assert.equal(text(card.querySelector(".rd-run-code")), "legado");
  assert.equal(card.querySelector(".rd-collect-cta"), null);
  assert.equal(
    text(card.querySelector(".rd-collect-unavailable")),
    "Resumo do recolhimento indisponível nesta versão do servidor.",
  );
  assert.equal(card.querySelector(".rd-collect-summary"), null, "nenhum numero sem resumo");
  await view.tab("dispatched");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.dataset.runId).sort(),
    [`legacy:courier-a@${iso(30)}`, `legacy:courier-b@${iso(8)}`].sort(),
  );
});

/* ------------------------------------------------------------------------ */
/* M05 / M06 — ancoragem                                                     */
/* ------------------------------------------------------------------------ */

test("M05/M06: com um cartao selecionado a ordem congela; o que chega entra no fim como 'N novas' ate reordenar", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const order = () => view.$$('[data-band="collect"] > .rd-run-card').map((card) => card.dataset.runId);
  assert.deepEqual(order(), [RUN_A, RUN_C]);
  await view.click(view.$(`[data-run-id="${RUN_A}"] .rd-runline-node[data-stop-id="s1"]`));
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
  assert.deepEqual(order(), [RUN_A, RUN_C, runD.id], "a nova entra no fim, a ordem nao muda debaixo da mao");
  const chip = view.$(".rd-band-new");
  assert.ok(chip);
  assert.equal(text(chip), "1 nova · Reordenar");
  await view.click(chip);
  assert.deepEqual(order(), [runD.id, RUN_A, RUN_C], "reordenar aplica a ordem do servidor");
  assert.equal(view.$(".rd-band-new"), null);
  assert.ok(view.calls.every((call) => call.method === "deliveryMapSnapshot"));
});

test("M06b: com um cartao selecionado, trocar o recorte (ficha ou busca) NAO e 'N novas': o recorte novo reinicia a ancoragem", async (t) => {
  const view = await mount(t);
  await view.tab("collect");
  const order = () => view.$$('[data-band="collect"] > .rd-run-card').map((card) => card.dataset.runId);
  assert.deepEqual(order(), [RUN_A, RUN_C]);
  // A ficha de Carla pressionada recorta a vista para a corrida dela...
  const fiche = (name) => view.$$(".rd-courier").find((entry) => text(entry).includes(name));
  await view.click(fiche("Carla"));
  assert.equal(fiche("Carla").getAttribute("aria-pressed"), "true");
  assert.deepEqual(order(), [RUN_C]);
  // ...e um pino selecionado congela a ordem COM esse recorte (base = [C]).
  await view.click(view.$(`[data-run-id="${RUN_C}"] .rd-runline-node[data-stop-id="s4"]`));
  assert.equal(globalThis.__deliveryMapProps.selectedId, "s4");
  // Trocar para a ficha de Ana: a corrida dela nao "chegou", foi pedida.
  // (Antes, tudo que casava com o recorte novo ia para o fim como "1 nova".)
  await view.click(fiche("Ana"));
  assert.deepEqual(order(), [RUN_A]);
  assert.equal(view.$(".rd-band-new"), null, "trocar a ficha nao e 'nova'");
  // Soltar a ficha: a lista inteira volta na ordem natural, sem chip.
  await view.click(fiche("Ana"));
  assert.equal(fiche("Ana").getAttribute("aria-pressed"), "false");
  assert.deepEqual(order(), [RUN_A, RUN_C], "a ordem natural, nao [C, A] com A no fim");
  assert.equal(view.$(".rd-band-new"), null, "soltar a ficha nao e 'nova'");
  // O mesmo pela busca: recortar para Carla e depois limpar.
  const search = view.$('input[type="search"]');
  await view.type(search, "1004");
  assert.deepEqual(order(), [RUN_C]);
  assert.equal(view.$(".rd-band-new"), null);
  await view.type(search, "");
  assert.deepEqual(order(), [RUN_A, RUN_C], "limpar a busca nao empurra Ana para o fim");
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
  assert.deepEqual(order(), [RUN_A, RUN_C, runD.id], "o que chegou entra no fim");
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
  assert.equal(stale.getAttribute("role"), "status");
  assert.equal(stale.hasAttribute("data-failed"), false);
  assert.match(text(stale), /Sem conexão em tempo real/);
  assert.ok(view.$(`[data-run-id="${RUN_A}"]`), "a lista continua");
  await view.click(view.buttonNamed("Reconectar"));
  assert.equal(reconnects, 1);
  assert.equal(view.collectCalls().length, 0);
});
