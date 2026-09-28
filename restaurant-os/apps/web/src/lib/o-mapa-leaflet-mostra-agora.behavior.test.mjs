import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";
import { serverRunsOf } from "./testing/server-runs.mjs";

registerTsxHooks();

/**
 * O MAPA MOSTRA AGORA, NO LEAFLET (27/09/2026) — o motor de reserva montado
 * de verdade em jsdom (como em `leaflet-engine-lifecycle.test.mjs`), com os
 * quadros do navegador (`requestAnimationFrame`) nas maos do teste e o
 * relogio do aparelho deslocavel:
 *
 *  - M08: 5 selecoes em rajada — a animacao de camera (a `PosAnimation` do
 *    Leaflet) e uma so; cada selecao interrompe a anterior; nada fica
 *    agendado depois;
 *  - M10: aba oculta por 5 min — nenhum quadro escondido; ao voltar, UM
 *    quadro no agora, e a chegada que aconteceu escondida nao toca atrasada.
 */

const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: "https://mawall.test/app/delivery",
  pretendToBeVisual: true,
});
const { window } = dom;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  get: () => 600,
  configurable: true,
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  get: () => 500,
  configurable: true,
});
// Os quadros do navegador: o teste decide quando cada um acontece.
const frames = new Map();
let frameId = 0;
window.requestAnimationFrame = (callback) => {
  frameId += 1;
  frames.set(frameId, callback);
  return frameId;
};
window.cancelAnimationFrame = (id) => {
  frames.delete(id);
};
let frameClock = 0;
/** Um quadro: roda o que estava pedido, com o carimbo do quadro. */
const pumpFrame = async (stepMs = 130) => {
  frameClock += stepMs;
  const pending = [...frames.entries()];
  frames.clear();
  await React.act(async () => {
    for (const [, callback] of pending) callback(frameClock);
  });
  return pending.length;
};
let visibility = "visible";
Object.defineProperty(window.document, "visibilityState", {
  configurable: true,
  get: () => visibility,
});
Object.defineProperty(window.document, "hidden", {
  configurable: true,
  get: () => visibility === "hidden",
});
const globals = {
  window,
  document: window.document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame,
  cancelAnimationFrame: window.cancelAnimationFrame,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
// O relogio do aparelho.
const realNow = Date.now;
let skewMs = 0;
Date.now = () => realNow.call(Date) + skewMs;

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

// ---- espioes do Leaflet ------------------------------------------------------
const maps = [];
const originalInitialize = L.Map.prototype.initialize;
L.Map.prototype.initialize = function (...args) {
  maps.push(this);
  return originalInitialize.apply(this, args);
};
const writes = [];
const originalSetLatLng = L.Marker.prototype.setLatLng;
L.Marker.prototype.setLatLng = function (latlng) {
  writes.push({ marker: this, latlng: L.latLng(latlng) });
  return originalSetLatLng.call(this, latlng);
};
const panAnimations = { runs: 0, interrupted: 0, maxInProgress: 0 };
// `setView` chama `map._stop()` antes de animar: e ali que a animacao em
// curso e interrompida (o `run` seguinte ja a encontra parada).
const originalStop = L.PosAnimation.prototype.stop;
L.PosAnimation.prototype.stop = function (...args) {
  if (this._inProgress) panAnimations.interrupted += 1;
  return originalStop.apply(this, args);
};
const originalRun = L.PosAnimation.prototype.run;
L.PosAnimation.prototype.run = function (...args) {
  const result = originalRun.apply(this, args);
  panAnimations.runs += 1;
  const alive = maps
    .map((map) => map._panAnim)
    .filter((animation) => animation?._inProgress).length;
  panAnimations.maxInProgress = Math.max(panAnimations.maxInProgress, alive);
  return result;
};

// ---- fixtures ------------------------------------------------------------------
const ORIGIN = { lat: -23.55, lng: -46.63 };
function delivery(index, at, over = {}) {
  return {
    id: `d-${index}`,
    version: 1,
    code: `#${1000 + index}`,
    customerName: `Cliente ${index}`,
    phone: null,
    addressLine: `Rua ${index}, 10`,
    neighborhood: null,
    lat: -23.55 - index * 0.02,
    lng: -46.63 - index * 0.02,
    items: [],
    totalCents: 4_500,
    status: "PENDING",
    courierId: null,
    courierName: null,
    routeSeq: null,
    distanceMeters: 1_000 + index,
    etaMinutes: null,
    placedAt: new Date(at - 20 * 60_000).toISOString(),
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
  };
}
const courier = (id, name, vehicle = "MOTO") => ({
  id,
  name,
  phone: null,
  vehicle,
  plate: null,
  document: null,
  notes: null,
  isActive: true,
  status: "ON_ROUTE",
  activeCount: 1,
  position: null,
  lastPositionAt: null,
});
/** Ana: perna de 4 min; Bruno: 20 min; os dois sairam 1 min antes de `at`. */
function data(at) {
  const snapshot = paradas(at);
  // Desde o 5.4 o motor recebe as corridas do SERVIDOR (`runs[]`), aqui
  // pela mesma funcao dele.
  return { ...snapshot, runs: serverRunsOf(snapshot.deliveries) };
}
function paradas(at) {
  const left = new Date(at - 60_000).toISOString();
  return {
    origin: { ...ORIGIN, name: "Matriz", addressLabel: null },
    deliveryConfig: { zones: [], maxKm: 10 },
    couriers: [
      courier("c-1", "Ana Paula"),
      courier("c-2", "Bruno Lima", "BIKE"),
    ],
    deliveries: [
      delivery(1, at, {
        status: "DISPATCHED",
        courierId: "c-1",
        courierName: "Ana Paula",
        routeSeq: 1,
        dispatchedAt: left,
        etaMinutes: 4,
        routeDurationSec: 240,
        routeSource: "mapbox",
        routeGeometry: [
          [ORIGIN.lng, ORIGIN.lat],
          [-46.632, -23.552],
          [-46.634, -23.554],
        ],
      }),
      delivery(2, at),
      delivery(3, at),
      delivery(4, at, {
        status: "DISPATCHED",
        courierId: "c-2",
        courierName: "Bruno Lima",
        routeSeq: 1,
        dispatchedAt: left,
        etaMinutes: 20,
        routeDurationSec: 1_200,
        routeSource: "mapbox",
        routeGeometry: [
          [ORIGIN.lng, ORIGIN.lat],
          [-46.628, -23.556],
          [-46.626, -23.56],
        ],
      }),
      delivery(5, at),
    ],
  };
}
const props = (at, over = {}) => ({
  data: data(at),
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
  simSpeed: 1,
  frame: { top: 80, right: 16, bottom: 120, left: 16 },
  ...over,
});

async function mountMap(t, element) {
  const container = window.document.getElementById("root");
  const root = createRoot(container);
  await React.act(async () => root.render(element));
  await React.act(
    async () => new Promise((resolve) => setTimeout(resolve, 20)),
  );
  t.after(async () => {
    await React.act(async () => root.unmount());
  });
  return { root, map: maps.at(-1) };
}

/** O marcador simulado de um veiculo, pelas iniciais do cracha. */
const vehicleIcon = (initials) =>
  [...window.document.querySelectorAll(".leaflet-marker-icon")].find(
    (icon) => icon.querySelector(".rd-veh-tag b")?.textContent === initials,
  );
const writesOf = (icon) =>
  writes.filter((entry) => entry.marker.getElement() === icon);
const setVisibility = async (state) => {
  visibility = state;
  await React.act(async () =>
    window.document.dispatchEvent(new window.Event("visibilitychange")),
  );
};

test("M08 (roteiro, Leaflet): 5 selecoes em rajada — UMA animacao de camera por vez, cada selecao interrompe a anterior e nada fica agendado depois", async (t) => {
  const at = Date.now();
  const { root, map } = await mountMap(
    t,
    React.createElement(LeafletDeliveryMap, props(at)),
  );
  // Perto o bastante para os pinos sairem da tela: cada selecao e uma camera.
  await React.act(async () =>
    map.setView([ORIGIN.lat, ORIGIN.lng], 17, { animate: false }),
  );
  const baseline = { ...panAnimations };
  const sequence = ["d-2", "d-3", "d-5", "d-2", "d-3"];
  for (const id of sequence) {
    await React.act(async () =>
      root.render(
        React.createElement(LeafletDeliveryMap, props(at, { selectedId: id })),
      ),
    );
  }
  const runs = panAnimations.runs - baseline.runs;
  assert.equal(
    runs,
    sequence.length,
    "uma animacao por selecao — nenhuma acumulada",
  );
  assert.equal(
    panAnimations.interrupted - baseline.interrupted,
    sequence.length - 1,
    "cada selecao nova interrompeu a anterior",
  );
  assert.equal(
    panAnimations.maxInProgress,
    1,
    "nunca duas animacoes de camera ao mesmo tempo",
  );
  // Os quadros correm ate a ultima terminar (a `PosAnimation` mede o tempo
  // real: 0,3 s); nenhuma camera nova aparece.
  await React.act(
    async () => new Promise((resolve) => setTimeout(resolve, 400)),
  );
  for (let i = 0; i < 5 && map._panAnim?._inProgress; i += 1)
    await pumpFrame(50);
  assert.equal(
    map._panAnim?._inProgress ?? false,
    false,
    "a ultima animacao terminou",
  );
  await React.act(
    async () => new Promise((resolve) => setTimeout(resolve, 200)),
  );
  for (let i = 0; i < 5; i += 1) await pumpFrame(50);
  assert.equal(
    panAnimations.runs - baseline.runs,
    sequence.length,
    "nenhuma camera atrasada",
  );
  // E ela terminou olhando para a ULTIMA selecao.
  const last = data(at).deliveries.find((entry) => entry.id === "d-3");
  const point = map.latLngToContainerPoint([last.lat, last.lng]);
  const size = map.getSize();
  assert.ok(
    point.x >= 0 && point.x <= size.x && point.y >= 0 && point.y <= size.y,
    "a camera parou na ultima selecao",
  );
});

test("M10 (roteiro, Leaflet): aba oculta por 5 min — nenhum quadro escondido; ao voltar UM quadro no agora; a chegada escondida nao toca, a vista ao vivo toca", async (t) => {
  const at = Date.now();
  await mountMap(t, React.createElement(LeafletDeliveryMap, props(at)));
  await pumpFrame();
  const ana = vehicleIcon("AP");
  const bruno = vehicleIcon("BL");
  assert.ok(ana && bruno, "as duas motos estao na tela");
  const before = { ana: writesOf(ana).length, bruno: writesOf(bruno).length };

  await setVisibility("hidden");
  skewMs += 5 * 60_000;
  const pumped = await pumpFrame();
  assert.equal(pumped, 0, "oculta: nenhum quadro pedido");
  assert.deepEqual(
    { ana: writesOf(ana).length, bruno: writesOf(bruno).length },
    before,
    "nada escrito com a aba oculta",
  );

  await setVisibility("visible");
  assert.equal(
    writesOf(ana).length - before.ana,
    1,
    "Ana: um quadro, sem replay",
  );
  assert.equal(
    writesOf(bruno).length - before.bruno,
    1,
    "Bruno: um quadro, sem replay",
  );
  const anaAt = writesOf(ana).at(-1).latlng;
  assert.ok(
    Math.abs(anaAt.lat - -23.554) < 1e-6 &&
      Math.abs(anaAt.lng - -46.634) < 1e-6,
    "Ana ja chegou: esta no destino",
  );
  const brunoAt = writesOf(bruno).at(-1).latlng;
  assert.ok(
    brunoAt.lat < -23.55 && brunoAt.lat > -23.56,
    "Bruno no meio da perna, no agora",
  );
  assert.equal(
    ana.classList.contains("is-arrived-burst"),
    false,
    "a chegada aconteceu escondida: nada de burst atrasado",
  );
  await pumpFrame();
  assert.equal(ana.classList.contains("is-arrived-burst"), false);

  // Controle: a chegada de Bruno acontece com a aba visivel e e anunciada.
  skewMs += 15 * 60_000;
  await pumpFrame();
  assert.equal(bruno.classList.contains("is-arrived-burst"), true);
  skewMs = 0;
});
