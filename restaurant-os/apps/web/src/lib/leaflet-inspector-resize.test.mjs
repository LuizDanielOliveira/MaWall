import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/**
 * M12 (27/09/2026) — O INSPETOR ABRE E FECHA SEM RESIZE DO CANVAS POR QUADRO.
 *
 * Dois fatos, e cada um fica vermelho se for desfeito:
 *
 *  1. O INSPETOR E SOBREPOSTO. Na folha da doca (`delivery-v2.css`) ele e
 *     `position: absolute` no largo e no estreito, e nenhuma regra ligada a
 *     `data-inspector` mexe na caixa do mapa — so esconde a doca e os
 *     controles por `visibility`. Abrir/fechar nao encolhe o host.
 *  2. O MOTOR LEAFLET SO CHAMA `invalidateSize` QUANDO O HOST MUDOU. Montado
 *     de verdade, com um observador que o teste entrega "a cada quadro" (14
 *     por transicao), cinco aberturas e cinco fechamentos somam no maximo 5
 *     — e, sendo sobreposto, zero. O diagnostico (`resizes`) conta cada
 *     chamada do motor; uma mudanca REAL do host custa uma, nao uma por
 *     quadro. A paridade com o Mapbox esta em `map-engine-lifecycle`.
 */

const css = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);

/** As regras (seletor + corpo) cujo seletor casa `pattern`, @media inclusive. */
function rulesMatching(pattern) {
  const found = [];
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of css.matchAll(rule)) {
    const selector = match[1].replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (pattern.test(selector)) found.push({ selector, body: match[2] });
  }
  return found;
}

test("M12 — o inspetor e sobreposto ao mapa: absoluto, e `data-inspector` nunca muda a caixa do mapa", () => {
  const inspector = rulesMatching(/\.rd-inspector$/);
  assert.ok(inspector.length >= 2, "a regra larga e a do estreito existem");
  const base = inspector.find((entry) =>
    /position:\s*absolute/.test(entry.body),
  );
  assert.ok(base, "o inspetor e `position: absolute` (fora do fluxo do mapa)");
  for (const entry of inspector) {
    assert.doesNotMatch(
      entry.body,
      /position:\s*(static|relative)/,
      `${entry.selector}: o inspetor voltou ao fluxo`,
    );
  }
  const keyed = rulesMatching(/data-inspector/);
  assert.ok(keyed.length >= 1, "a regra do estreito existe");
  for (const entry of keyed) {
    assert.doesNotMatch(
      entry.selector,
      /\.rd-map(?![\w-])|\.rd-page\s*$|\.rd-mbx|\.rd-leaflet/,
      `${entry.selector}: abrir o inspetor mexe no mapa`,
    );
    assert.doesNotMatch(
      entry.body,
      /\b(inline-size|block-size|width|height|inset|grid-template|flex|margin|padding|display)\s*:/,
      `${entry.selector}: abrir o inspetor muda geometria (${entry.body.trim()})`,
    );
  }
});

test("M12 — Leaflet: abrir/fechar o inspetor 5x nao chama invalidateSize por quadro; `resizes` conta cada chamada", async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  const size = { width: 800, height: 600 };
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", {
    get: () => size.width,
    configurable: true,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", {
    get: () => size.height,
    configurable: true,
  });
  const live = new Set();
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    ResizeObserver: class {
      constructor(callback) {
        this.callback = callback;
      }
      observe(element) {
        this.element = element;
        live.add(this);
      }
      disconnect() {
        live.delete(this);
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
  // O diagnostico LIGADO, pelo mesmo interruptor da producao.
  dom.window.document.documentElement.dataset.mapDiag = "on";
  const { resetMapDiagnosticsForTests, MAP_DIAG_GLOBAL_KEY } =
    await import("./map-diagnostics.ts");
  resetMapDiagnosticsForTests();
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: L } = await import("leaflet");
  const { LeafletDeliveryMap } =
    await import("../components/delivery/LeafletDeliveryMap.tsx");
  const { configureFormatting } = await import("../ui/formatters.ts");
  configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  await initPtBrI18n();
  let invalidations = 0;
  const originalInvalidate = L.Map.prototype.invalidateSize;
  L.Map.prototype.invalidateSize = function (...args) {
    invalidations += 1;
    return originalInvalidate.apply(this, args);
  };
  const root = createRoot(dom.window.document.getElementById("root"));
  t.after(async () => {
    await React.act(async () => root.unmount());
    L.Map.prototype.invalidateSize = originalInvalidate;
    resetMapDiagnosticsForTests();
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  const T0 = Date.now() - 60_000;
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
  const data = {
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
    ],
  };
  const props = (over = {}) => ({
    data,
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
    frame: { top: 80, right: 16, bottom: 120, left: 380 },
    ...over,
  });
  const frames = async (count) => {
    for (let frame = 0; frame < count; frame += 1) {
      await React.act(async () => {
        for (const observer of [...live])
          observer.callback([{ target: observer.element }], observer);
      });
    }
  };
  const settle = (ms) =>
    React.act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

  await React.act(async () =>
    root.render(React.createElement(LeafletDeliveryMap, props())),
  );
  // O acerto de nascimento (timer de 120 ms) e a primeira entrega do
  // observador: os dois resizes que todo mapa paga ao montar.
  await settle(150);
  await frames(1);
  const diag = dom.window[MAP_DIAG_GLOBAL_KEY];
  assert.ok(diag, "o diagnostico ligado expoe o objeto vivo");
  const afterMount = invalidations;
  assert.ok(
    afterMount >= 1 && afterMount <= 2,
    `nascimento: ${afterMount} invalidateSize`,
  );
  assert.equal(diag.resizes, invalidations, "o contador e o do motor");

  const open = props({
    selectedId: "d-1",
    frame: { top: 80, right: 24 * 16 + 24, bottom: 120, left: 380 },
  });
  for (let cycle = 0; cycle < 5; cycle += 1) {
    await React.act(async () =>
      root.render(React.createElement(LeafletDeliveryMap, open)),
    );
    await frames(14);
    await React.act(async () =>
      root.render(React.createElement(LeafletDeliveryMap, props())),
    );
    await frames(14);
  }
  const toggled = invalidations - afterMount;
  assert.ok(
    toggled <= 5,
    `abrir/fechar 5x somou ${toggled} invalidateSize (teto 5)`,
  );
  assert.equal(
    toggled,
    0,
    "o inspetor e sobreposto: o host nao muda de tamanho",
  );
  assert.equal(diag.resizes, invalidations);

  // Mudanca REAL do host: uma chamada, mesmo com varios quadros no tamanho novo.
  size.height = 480;
  await frames(10);
  assert.equal(invalidations, afterMount + 1);
  assert.equal(diag.resizes, invalidations);
});
