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
 *    quadro no agora, e a chegada que aconteceu escondida nao toca atrasada;
 *  - M09 (incremento 7): GPS fresco -> velho -> novo — um veiculo so, o ao
 *    vivo nasce no ponto novo e nada o arrasta entre as observacoes.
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
const { useFreshCourierPositions } =
  await import("../components/delivery/use-fresh-courier-positions.ts");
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
  const timers = new Map();
  let timerId = 0;
  t.mock.method(window, "setTimeout", (run) => {
    timers.set(++timerId, run);
    return timerId;
  });
  t.mock.method(window, "clearTimeout", (id) => timers.delete(id));
  const pumpTimers = () => React.act(async () => {
    for (const [id, run] of [...timers]) { timers.delete(id); run(); }
  });
  const at = Date.now();
  await mountMap(t, React.createElement(LeafletDeliveryMap, props(at)));
  await pumpTimers();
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
  await pumpTimers();
  await pumpFrame();
  assert.equal(bruno.classList.contains("is-arrived-burst"), true);
  skewMs = 0;
});

/*
 * V2-M09 NO LEAFLET (Entregas V3, incremento 7) — o par de "M09 (roteiro)"
 * de `o-mapa-mostra-agora.behavior` (Mapbox). GPS fresco -> velho -> novo da
 * Ana, com os quadros nas maos do teste:
 *  - sempre UM veiculo dela na tela (o ao vivo OU a estimativa, nunca os
 *    dois, nunca nenhum);
 *  - o ao vivo nasce no ponto NOVO no mesmo commit, e os quadros seguintes nao
 *    o movem: nenhuma posicao entre as duas observacoes e escrita (sem tween);
 *  - nenhuma polilinha do mapa passa pelos pontos observados (o intervalo sem
 *    GPS nao vira percurso desenhado).
 */
test("M09 (roteiro, Leaflet): GPS fresco -> velho -> novo — sempre UM veiculo da Ana; o ao vivo nasce no ponto novo, nenhum quadro o arrasta e nenhum percurso liga as observacoes", async (t) => {
  const at = Date.now();
  // Dois pontos observados FORA de qualquer vertice de rota da fixture.
  const P1 = { lat: -23.5531, lng: -46.6317 };
  const P2 = { lat: -23.5579, lng: -46.6263 };
  const ago = (minutes) =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  const withGps = (position, lastPositionAt) => {
    const snapshot = data(at);
    snapshot.couriers = snapshot.couriers.map((entry) =>
      entry.id === "c-1" ? { ...entry, position, lastPositionAt } : entry,
    );
    return React.createElement(
      LeafletDeliveryMap,
      props(at, { data: snapshot }),
    );
  };
  const anaIcons = () =>
    [...window.document.querySelectorAll(".leaflet-marker-icon")].filter(
      (icon) => icon.querySelector(".rd-veh-tag b")?.textContent === "AP",
    );
  const liveIcons = () =>
    anaIcons().filter((icon) => icon.querySelector(".rd-veh.is-live"));
  const simIcons = () =>
    anaIcons().filter((icon) => !icon.querySelector(".rd-veh.is-live"));
  const liveLayer = (map) => {
    let found = null;
    map.eachLayer((layer) => {
      if (
        layer instanceof L.Marker &&
        layer.getElement()?.querySelector(".rd-veh.is-live")
      )
        found = layer;
    });
    return found;
  };
  const same = (latlng, point) =>
    Math.abs(latlng.lat - point.lat) < 1e-9 &&
    Math.abs(latlng.lng - point.lng) < 1e-9;
  // Um ponto ESTRITAMENTE entre P1 e P2, sobre a reta: o quadro de um tween.
  const between = (latlng) => {
    const dx = P2.lng - P1.lng;
    const dy = P2.lat - P1.lat;
    const s = ((latlng.lng - P1.lng) * dx + (latlng.lat - P1.lat) * dy) /
      (dx * dx + dy * dy);
    const off = Math.hypot(
      P1.lng + s * dx - latlng.lng,
      P1.lat + s * dy - latlng.lat,
    );
    return s > 1e-6 && s < 1 - 1e-6 && off < 1e-5;
  };
  const drawnThrough = (map) => {
    const hits = [];
    map.eachLayer((layer) => {
      if (!(layer instanceof L.Polyline)) return;
      for (const latlng of layer.getLatLngs().flat(3))
        if (same(latlng, P1) || same(latlng, P2) || between(latlng))
          hits.push(latlng);
    });
    return hits;
  };
  const writesBefore = writes.length;

  // FRESCA: o ao vivo no ponto real; a estimativa dela sai da tela.
  const { root, map } = await mountMap(t, withGps(P1, ago(0.2)));
  await pumpFrame();
  assert.equal(anaIcons().length, 1, "fresca: um veiculo da Ana");
  assert.equal(liveIcons().length, 1, "fresca: o ao vivo esta na tela");
  const first = liveLayer(map);
  assert.ok(same(first.getLatLng(), P1), "o ao vivo esta no ponto observado");
  for (let i = 0; i < 3; i += 1) await pumpFrame();
  assert.ok(same(first.getLatLng(), P1), "os quadros nao mexem no ao vivo");

  // VELHA (> 3 min): o servidor deixa de mandar `position`. O ao vivo sai e a
  // ESTIMATIVA volta — nunca os dois, nunca nenhum.
  await React.act(async () => root.render(withGps(null, ago(5))));
  await pumpFrame();
  assert.equal(anaIcons().length, 1, "velha: um veiculo da Ana");
  assert.equal(liveIcons().length, 0, "o ponto velho nao finge ser vivo");
  assert.equal(simIcons().length, 1, "a estimativa voltou");
  assert.equal(liveLayer(map), null);

  // NOVA: o ao vivo volta, no ponto NOVO, no mesmo commit.
  await React.act(async () => root.render(withGps(P2, ago(0))));
  assert.equal(anaIcons().length, 1, "nova: um veiculo da Ana");
  assert.equal(liveIcons().length, 1);
  assert.equal(simIcons().length, 0, "a estimativa saiu de novo");
  const second = liveLayer(map);
  assert.ok(second && second !== first, "um marcador ao vivo novo");
  assert.ok(same(second.getLatLng(), P2), "nasce no ponto novo");
  for (let i = 0; i < 5; i += 1) await pumpFrame();
  assert.ok(same(second.getLatLng(), P2), "nenhum quadro arrasta o ao vivo");

  // Nenhuma posicao intermediaria escrita em marcador nenhum, e o ao vivo
  // nunca foi reposicionado (nasceu onde estava).
  const cycle = writes.slice(writesBefore);
  assert.deepEqual(
    cycle.filter((entry) => between(entry.latlng)).map((entry) => entry.latlng),
    [],
    "um quadro entre as duas observacoes foi escrito (tween)",
  );
  assert.equal(
    cycle.filter((entry) => entry.marker === first || entry.marker === second)
      .length,
    0,
    "o ao vivo foi arrastado por setLatLng",
  );
  // Nenhum percurso desenhado passando pelas observacoes.
  assert.deepEqual(drawnThrough(map), [], "percurso inventado entre observacoes");
});

test("Leaflet mounted: server-clock deadline resumes estimation without refetch; new GPS reuses the map", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const offset = 3_600_000, at = now + offset;
  const queued = new Map();
  let seq = 0;
  t.mock.method(window, "setTimeout", (run, delay) => {
    const id = ++seq;
    queued.set(id, { run, at: now + delay });
    return id;
  });
  t.mock.method(window, "clearTimeout", (id) => queued.delete(id));
  const snapshot = data(at);
  snapshot.couriers = snapshot.couriers.map((courier) => ({
    ...courier,
    position: courier.id === "c-1" ? { lat: -23.5531, lng: -46.6317 } : null,
    lastPositionAt: new Date(at - 179_000).toISOString(),
  }));
  function Surface(mapProps) {
    const couriers = useFreshCourierPositions(mapProps.data.couriers, mapProps.clockOffsetMs);
    const projected = React.useMemo(() => ({ ...mapProps.data, couriers }), [mapProps.data, couriers]);
    return React.createElement(LeafletDeliveryMap, { ...mapProps, data: projected });
  }
  const before = maps.length;
  const { root, map } = await mountMap(t, React.createElement(Surface, props(at, { data: snapshot, clockOffsetMs: offset })));
  await React.act(async () => {
    now += 120; // Finish Leaflet's initial size measurement before observing camera stability.
    for (const [id, timer] of [...queued]) if (timer.at <= now) {
      queued.delete(id);
      timer.run();
    }
  });
  await pumpFrame();
  const center = map.getCenter(), zoom = map.getZoom();
  const isLive = () => !!vehicleIcon("AP")?.querySelector(".rd-veh.is-live");
  assert.equal(isLive(), true);
  await React.act(async () => {
    now += 1_001;
    for (const [id, timer] of [...queued]) if (timer.at <= now) {
      queued.delete(id);
      timer.run();
    }
  });
  await pumpFrame();
  assert.equal(isLive(), false);
  assert.ok(vehicleIcon("AP"), "the simulated marker resumes on the existing route");
  assert.match(vehicleIcon("AP").textContent, /estimad/);
  const fresh = { ...snapshot, couriers: snapshot.couriers.map((courier) => ({
    ...courier,
    position: courier.id === "c-1" ? { lat: -23.5579, lng: -46.6263 } : null,
    lastPositionAt: new Date(now + offset).toISOString(),
  })) };
  await React.act(async () => root.render(React.createElement(Surface, props(at, { data: fresh, clockOffsetMs: offset }))));
  assert.equal(isLive(), true);
  assert.equal(maps.length, before + 1);
  assert.deepEqual(map.getCenter(), center);
  assert.equal(map.getZoom(), zoom);
});
