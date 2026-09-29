import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/**
 * O MOTOR LEAFLET MONTADO DE VERDADE, 20 vezes (26/09/2026 — H2.9, H2.6).
 *
 * O Leaflet roda em jsdom (o teste de tema ja monta assim). Aqui o que se
 * conta e o que sobra depois de cada desmontagem: mapas do Leaflet criados
 * contra removidos, listeners de documento, observadores, timers pendentes
 * da janela e nos no DOM. E o modo leve pela preferencia: o atributo na raiz
 * e a razao `quality` do vidro, sem recriar o mapa.
 */

test("20 montagens e desmontagens do Leaflet nao deixam mapa, listener, timer, observador nem DOM", async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", {
    get: () => 600,
    configurable: true,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", {
    get: () => 500,
    configurable: true,
  });
  const observers = { observed: 0, disconnected: 0 };
  const docListeners = new Map();
  const doc = dom.window.document;
  const originalAdd = doc.addEventListener.bind(doc);
  const originalRemove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn, options) => {
    docListeners.set(type, (docListeners.get(type) ?? 0) + 1);
    return originalAdd(type, fn, options);
  };
  doc.removeEventListener = (type, fn, options) => {
    docListeners.set(type, (docListeners.get(type) ?? 0) - 1);
    return originalRemove(type, fn, options);
  };
  const timers = new Map();
  const realSetTimeout = dom.window.setTimeout.bind(dom.window);
  const realClearTimeout = dom.window.clearTimeout.bind(dom.window);
  dom.window.setTimeout = (callback, delay, ...args) => {
    const id = realSetTimeout(
      (...inner) => {
        timers.delete(id);
        callback(...inner);
      },
      delay,
      ...args,
    );
    timers.set(id, delay);
    return id;
  };
  dom.window.clearTimeout = (id) => {
    timers.delete(id);
    return realClearTimeout(id);
  };
  const globals = {
    window: dom.window,
    document: doc,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    ResizeObserver: class {
      observe() {
        observers.observed += 1;
      }
      disconnect() {
        observers.disconnected += 1;
      }
    },
    IS_REACT_ACT_ENVIRONMENT: true,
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
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: L } = await import("leaflet");
  const { LeafletDeliveryMap } = await import(
    "../components/delivery/LeafletDeliveryMap.tsx"
  );
  const { configureFormatting } = await import("../ui/formatters.ts");
  configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  await initPtBrI18n();
  const maps = { created: 0, removed: 0 };
  const originalInitialize = L.Map.prototype.initialize;
  const originalRemoveMap = L.Map.prototype.remove;
  L.Map.prototype.initialize = function (...args) {
    maps.created += 1;
    return originalInitialize.apply(this, args);
  };
  L.Map.prototype.remove = function (...args) {
    maps.removed += 1;
    return originalRemoveMap.apply(this, args);
  };
  t.after(() => {
    L.Map.prototype.initialize = originalInitialize;
    L.Map.prototype.remove = originalRemoveMap;
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  const T0 = Date.parse("2026-09-26T12:00:00.000Z");
  const ORIGIN = { lat: -23.55, lng: -46.63 };
  const delivery = (index, over = {}) => ({
    id: `d-${index}`,
    version: 1,
    code: `#${1000 + index}`,
    customerName: `Cliente ${index}`,
    phone: null,
    addressLine: `Rua ${index}, 10`,
    neighborhood: null,
    lat: -23.55 - index * 0.004,
    lng: -46.63 - index * 0.004,
    items: [],
    totalCents: 4_500,
    status: "PENDING",
    courierId: null,
    courierName: null,
    routeSeq: null,
    distanceMeters: 1_000 + index,
    etaMinutes: null,
    placedAt: new Date(T0).toISOString(),
    minutesOut: null,
    routeGeometry: null,
    routeDurationSec: null,
    routeSource: null,
    routeChoiceIndex: null,
    routeLabel: null,
    routeCongestion: null,
    deliveryFeeCents: 700,
    returnDistanceMeters: null,
    totalTravelMeters: null,
    returnRouteDurationSec: null,
    returnGeometry: null,
    arrivedAt: null,
    settledAt: null,
    returnedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    returnDueAt: null,
    returnLate: false,
    paymentStatus: "PENDING",
    paymentMethod: null,
    amountReceivedCents: null,
    changeCents: 0,
    dispatchedAt: null,
    deliveredAt: null,
    deadlineAt: null,
    channelDriverStatus: null,
    bill: null,
    ...over,
  });
  const data = () => ({
    origin: { ...ORIGIN, name: "Matriz", addressLabel: null },
    deliveryConfig: { zones: [{ maxKm: 3, feeCents: 700 }], maxKm: 10 },
    couriers: [
      {
        id: "c-1",
        name: "Ana Paula",
        phone: null,
        vehicle: "MOTO",
        plate: null,
        document: null,
        notes: null,
        isActive: true,
        status: "ON_ROUTE",
        activeCount: 1,
        position: null,
        lastPositionAt: null,
      },
    ],
    deliveries: [
      delivery(1, {
        status: "DISPATCHED",
        courierId: "c-1",
        courierName: "Ana Paula",
        routeSeq: 1,
        dispatchedAt: new Date(T0).toISOString(),
        etaMinutes: 15,
        routeDurationSec: 900,
        routeSource: "mapbox",
        routeGeometry: [
          [ORIGIN.lng, ORIGIN.lat],
          [-46.632, -23.552],
          [-46.634, -23.554],
        ],
      }),
      delivery(2),
      delivery(3),
    ],
  });
  const props = (over = {}) => ({
    data: data(),
    courierColor: new Map([["c-1", "rgb(36, 88, 184)"]]),
    selectedId: null,
    onSelect() {},
    showDelivered: false,
    showZones: true,
    routeOptions: undefined,
    simRoute: null,
    routePlanningId: null,
    selectedRouteIndex: 0,
    clockOffsetMs: 0,
    simSpeed: 1,
    frame: { top: 80, right: 16, bottom: 120, left: 16 },
    ...over,
  });

  const rootEl = doc.getElementById("root");
  /*
   * Listeners de documento: o React registra `selectionchange` uma vez por
   * documento e nunca solta (e do framework, por desenho), e o Leaflet/React
   * deixam um par `mouseover`/`mouseout` na primeira montagem. O que o motor
   * possui (`visibilitychange`) tem de fechar em zero em TODO ciclo; o resto
   * nao pode CRESCER de um ciclo para o outro — crescer e vazar.
   */
  let listenerBaseline = null;
  for (let cycle = 1; cycle <= 20; cycle += 1) {
    const root = createRoot(rootEl);
    const changes = [];
    await React.act(async () =>
      root.render(
        React.createElement(LeafletDeliveryMap, {
          ...props({
            selectedId: cycle % 2 ? "d-2" : null,
            qualityMode: cycle % 3 ? "auto" : "lite",
            onEffectiveQualityChange: (mode, reason) =>
              changes.push(`${mode}:${reason}`),
          }),
        }),
      ),
    );
    const host = rootEl.querySelector(".rd-leaflet-map");
    assert.ok(host, `ciclo ${cycle}: o host do Leaflet nao montou`);
    assert.ok(
      host.querySelectorAll(".leaflet-marker-icon").length >= 3,
      `ciclo ${cycle}: loja, pinos e moto na tela`,
    );
    assert.equal(maps.created, cycle, `ciclo ${cycle}: mapas criados`);
    // O modo pela preferencia, sem recriar: atributo e razao do vidro no host
    // (fora da `.rd-page` a raiz e o proprio host).
    if (cycle % 3 === 0) {
      assert.deepEqual(changes, ["lite:initial"]);
      assert.equal(host.getAttribute("data-map-quality"), "lite");
      assert.match(host.getAttribute("data-map-busy") ?? "", /\bquality\b/);
    } else {
      assert.deepEqual(changes, ["full:initial"]);
      assert.equal(host.getAttribute("data-map-quality"), "full");
    }
    await React.act(async () => root.unmount());
    assert.equal(maps.removed, cycle, `ciclo ${cycle}: o mapa nao foi removido`);
    assert.equal(rootEl.childElementCount, 0, `ciclo ${cycle}: DOM orfao`);
    assert.equal(
      observers.observed,
      observers.disconnected,
      `ciclo ${cycle}: ResizeObserver sem disconnect`,
    );
    assert.equal(
      docListeners.get("visibilitychange") ?? 0,
      0,
      `ciclo ${cycle}: o motor deixou visibilitychange no documento`,
    );
    const pending = [...docListeners.entries()]
      .filter(([, count]) => count !== 0)
      .sort(([a], [b]) => a.localeCompare(b));
    if (listenerBaseline === null) listenerBaseline = pending;
    assert.deepEqual(
      pending,
      listenerBaseline,
      `ciclo ${cycle}: listeners de documento cresceram (vazamento)`,
    );
    assert.deepEqual(
      [...timers.values()],
      [],
      `ciclo ${cycle}: timers pendentes da janela`,
    );
  }
});
