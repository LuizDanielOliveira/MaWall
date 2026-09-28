import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";
import { serverRunsOf } from "./testing/server-runs.mjs";

registerTsxHooks();

/**
 * O LACO DO LEAFLET OBEDECE A VELOCIDADE DA SIMULACAO (26/09/2026 — B7).
 *
 * Com `simSpeed` 0 o relogio simulado nao anda: a moto nao sai do lugar, e
 * um laco acordado para nao mover nada e rAF a 8 Hz por nada — e o vidro sem
 * blur (`data-map-busy="routes"`) por nada. O Mapbox ja exigia `simSpeed > 0`
 * para manter o laco vivo; o Leaflet mantinha (`moving ||= fraction < 1`).
 *
 * Montado de verdade em jsdom, como o teste de ciclo de vida: com uma moto a
 * um minuto de uma perna de quinze, `simSpeed` 1 mantem o laco vivo (rAF
 * pedido, razao `routes` no vidro); trocar para 0 solta o vidro e para de
 * pedir quadros; voltar a 1 reacorda.
 */

test("simSpeed 0 para o laco do Leaflet (sem rAF, sem razao routes); 1 o mantem vivo", async (t) => {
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
  // Os quadros pedidos pelo motor: o unico `requestAnimationFrame` do
  // Leaflet e o do laco de rotas (pinado em delivery-map-performance).
  const frames = { requested: 0 };
  const realRaf = dom.window.requestAnimationFrame.bind(dom.window);
  dom.window.requestAnimationFrame = (callback) => {
    frames.requested += 1;
    return realRaf(callback);
  };
  const doc = dom.window.document;
  const globals = {
    window: dom.window,
    document: doc,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame,
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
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
  const { LeafletDeliveryMap } =
    await import("../components/delivery/LeafletDeliveryMap.tsx");
  const { configureFormatting } = await import("../ui/formatters.ts");
  configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  await initPtBrI18n();
  t.after(() => {
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  // A moto saiu ha um minuto para uma perna de quinze: ESTA andando agora
  // (o relogio do motor e o real).
  const T0 = Date.now() - 60_000;
  const ORIGIN = { lat: -23.55, lng: -46.63 };
  const delivery = {
    id: "d-1",
    version: 1,
    code: "#1001",
    customerName: "Cliente 1",
    phone: null,
    addressLine: "Rua 1, 10",
    neighborhood: null,
    lat: -23.554,
    lng: -46.634,
    items: [],
    totalCents: 4_500,
    status: "DISPATCHED",
    courierId: "c-1",
    courierName: "Ana Paula",
    routeSeq: 1,
    distanceMeters: 1_000,
    etaMinutes: 15,
    placedAt: new Date(T0).toISOString(),
    minutesOut: null,
    routeGeometry: [
      [ORIGIN.lng, ORIGIN.lat],
      [-46.632, -23.552],
      [-46.634, -23.554],
    ],
    routeDurationSec: 900,
    routeSource: "mapbox",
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
    dispatchedAt: new Date(T0).toISOString(),
    deliveredAt: null,
    deadlineAt: null,
    channelDriverStatus: null,
    bill: null,
  };
  const props = (simSpeed) => ({
    data: {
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
      deliveries: [delivery],
      // Desde o 5.4 a corrida e a referencia sao do SERVIDOR (`runs[]`),
      // calculadas aqui pela mesma funcao dele.
      runs: serverRunsOf([delivery]),
    },
    courierColor: new Map([["c-1", "rgb(36, 88, 184)"]]),
    selectedId: null,
    onSelect() {},
    showDelivered: false,
    showZones: false,
    routeOptions: undefined,
    simRoute: null,
    routePlanningId: null,
    selectedRouteIndex: 0,
    clockOffsetMs: 0,
    simSpeed,
    frame: { top: 80, right: 16, bottom: 120, left: 16 },
  });
  const rootEl = doc.getElementById("root");
  const root = createRoot(rootEl);
  const render = (simSpeed) =>
    React.act(async () =>
      root.render(React.createElement(LeafletDeliveryMap, props(simSpeed))),
    );
  const espera = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const busy = () =>
    rootEl.querySelector(".rd-leaflet-map")?.getAttribute("data-map-busy") ??
    "";

  // 1x: a moto anda, o laco vive — pediu quadro e marcou o vidro.
  await render(1);
  assert.ok(rootEl.querySelector(".rd-vehicle-marker"), "a moto nao montou");
  assert.ok(frames.requested >= 1, "o laco vivo pede rAF");
  assert.match(busy(), /\broutes\b/, "o laco vivo marca data-map-busy=routes");

  // 0x: o relogio simulado para. O laco NAO fica vivo: nenhum quadro novo,
  // e a razao `routes` sai do vidro. Antes, `moving ||= fraction < 1` mantinha
  // o rAF a 8 Hz para uma moto que nao ia a lugar nenhum.
  await render(0);
  await espera(60);
  const pedidosAoParar = frames.requested;
  assert.doesNotMatch(
    busy(),
    /\broutes\b/,
    "simSpeed 0 nao pode manter o vidro sem blur",
  );
  await espera(120);
  assert.equal(
    frames.requested,
    pedidosAoParar,
    "com simSpeed 0 o Leaflet continuou pedindo quadros",
  );
  // A moto continua desenhada (dado, nao decoracao): so o laco dormiu.
  assert.ok(rootEl.querySelector(".rd-vehicle-marker"));

  // De volta a 1x: reacorda.
  await render(1);
  assert.ok(
    frames.requested > pedidosAoParar,
    "voltar a 1x tem de reacordar o laco",
  );
  assert.match(busy(), /\broutes\b/);

  await React.act(async () => root.unmount());
  assert.equal(rootEl.childElementCount, 0);
});
