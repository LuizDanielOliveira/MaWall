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
 * um laco acordado para nao mover nada e trabalho a 8 Hz por nada — e o vidro sem
 * blur (`data-map-busy="routes"`) por nada. O Mapbox ja exigia `simSpeed > 0`
 * para manter o laco vivo; o Leaflet mantinha (`moving ||= fraction < 1`).
 *
 * Montado de verdade em jsdom, como o teste de ciclo de vida: com uma moto a
 * um minuto de uma perna de quinze, `simSpeed` 1 mantem o laco vivo (timer
 * util, razao `routes` no vidro); trocar para 0 solta o vidro e cancela todo
 * trabalho pendente; voltar a 1 reacorda. Relogio e scheduler deterministas.
 */

test("simSpeed 0 cancela o laco do Leaflet (sem timer/RAF nem razao routes); 1 o reacorda", async (t) => {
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
  // Contar apenas rAF deixaria passar um laco incorreto rodando por timer.
  // Os dois meios de agendamento ficam presos ao mesmo relogio controlado.
  const start = Date.parse("2026-10-23T12:00:00Z");
  let elapsed = 0;
  let sequence = 0;
  t.mock.method(Date, "now", () => start + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  const scheduled = new Map();
  const requested = { frame: 0, timer: 0 };
  const callbacks = { frame: 0, timer: 0 };
  const schedule = (kind, callback, delay, args = []) => {
    requested[kind]++;
    const id = ++sequence;
    scheduled.set(id, { kind, callback, at: elapsed + delay, args });
    return id;
  };
  dom.window.requestAnimationFrame = (callback) =>
    schedule("frame", callback, 1000 / 60);
  dom.window.cancelAnimationFrame = (id) => scheduled.delete(id);
  dom.window.setTimeout = (callback, delay, ...args) =>
    schedule("timer", callback, delay, args);
  dom.window.clearTimeout = (id) => scheduled.delete(id);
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

  // A moto saiu ha um minuto para uma perna de quinze: esta andando agora.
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
  const initialProps = props(1);
  const render = (simSpeed) =>
    React.act(async () =>
      root.render(
        React.createElement(LeafletDeliveryMap, { ...initialProps, simSpeed }),
      ),
    );
  const advance = async (ms) => {
    const end = elapsed + ms;
    while (true) {
      const next = [...scheduled].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      const [id, entry] = next;
      elapsed = Math.max(elapsed, entry.at);
      scheduled.delete(id);
      callbacks[entry.kind]++;
      await React.act(async () => entry.callback(...entry.args));
    }
    elapsed = end;
  };
  const busy = () =>
    rootEl.querySelector(".rd-leaflet-map")?.getAttribute("data-map-busy") ??
    "";

  // 1x: termina a medicao inicial e resta um timer util de 125 ms.
  await render(1);
  await advance(250);
  assert.ok(rootEl.querySelector(".rd-vehicle-marker"), "a moto nao montou");
  assert.equal(scheduled.size, 1, "um unico passo pendente");
  assert.deepEqual(
    [...scheduled.values()].map(({ kind, at }) => [kind, at - elapsed]),
    [["timer", 125]],
    "o laco usa a cadencia util, sem sondar todo quadro",
  );
  const beforeMoving = { ...callbacks };
  await advance(1_000);
  assert.equal(callbacks.timer - beforeMoving.timer, 8);
  assert.equal(callbacks.frame - beforeMoving.frame, 0);
  assert.match(busy(), /\broutes\b/, "o laco vivo marca data-map-busy=routes");

  // 0x: o relogio simulado para. O laco NAO fica vivo: nenhum trabalho novo,
  // e a razao `routes` sai do vidro. Antes, `moving ||= fraction < 1` mantinha
  // o rAF a 8 Hz para uma moto que nao ia a lugar nenhum.
  await render(0);
  assert.equal(scheduled.size, 0, "simSpeed 0 cancela o passo ja pendente");
  const pedidosAoParar = { ...requested };
  const callbacksAoParar = { ...callbacks };
  assert.doesNotMatch(
    busy(),
    /\broutes\b/,
    "simSpeed 0 nao pode manter o vidro sem blur",
  );
  await advance(5_000);
  assert.deepEqual(
    requested,
    pedidosAoParar,
    "com simSpeed 0 o Leaflet continuou agendando trabalho",
  );
  assert.deepEqual(
    callbacks,
    callbacksAoParar,
    "nenhum callback durante a pausa",
  );
  assert.equal(scheduled.size, 0);
  // A moto continua desenhada (dado, nao decoracao): so o laco dormiu.
  assert.ok(rootEl.querySelector(".rd-vehicle-marker"));

  // De volta a 1x: reacorda.
  await render(1);
  assert.ok(
    requested.timer > pedidosAoParar.timer,
    "voltar a 1x tem de reacordar o laco",
  );
  assert.equal(scheduled.size, 1);
  await advance(1_000);
  assert.equal(callbacks.timer - callbacksAoParar.timer, 8);
  assert.equal(callbacks.frame, callbacksAoParar.frame);
  assert.match(busy(), /\broutes\b/);

  await React.act(async () => root.unmount());
  assert.equal(rootEl.childElementCount, 0);
  assert.equal(scheduled.size, 0, "unmount cancela o ultimo passo");
  const callbacksAoSair = { ...callbacks };
  await advance(5_000);
  assert.deepEqual(callbacks, callbacksAoSair);
});
