import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * O MAPA MOSTRA AGORA (27/09/2026) — o motor Mapbox MONTADO, sobre um SDK de
 * mentira que se comporta como o de verdade onde importa (os dubles de
 * `map-engine-lifecycle.test.mjs`, com tres acrescimos):
 *
 *  - a CAMERA tem animacao: `fitBounds`/`panTo`/`easeTo` com duracao abrem
 *    uma animacao, e um comando novo INTERROMPE a anterior (e o contrato do
 *    `Camera` do Mapbox GL: `_stop()` antes de cada `easeTo`), disparando
 *    `moveend` da interrompida e `movestart` da nova;
 *  - o MARCADOR entra no DOM ao `addTo` e sai ao `remove` (so assim a classe
 *    de chegada, que exige `isConnected`, pode ser observada) e guarda o
 *    historico de `setLngLat`;
 *  - o RELOGIO do aparelho e deslocavel (`Date.now`), e a aba pode ficar
 *    oculta (`document.visibilityState`).
 *
 * Os cenarios do roteiro de Entregas V2:
 *  - M08: troca rapida de selecao — uma camera por vez, as anteriores
 *    canceladas, nada agendado para depois;
 *  - M09: GPS recente -> velho -> novo — um veiculo so, nenhum percurso
 *    inventado entre duas posicoes observadas;
 *  - M10: aba oculta 5 min e retomada — a moto vai direto ao agora, sem
 *    reproduzir o movimento nem a chegada que aconteceu escondida;
 *  - M02 (Entregas V3, incremento 7): a perna B nasce do fato aceito com o
 *    burst de chegada de A ainda tocando, na mesma moto.
 */

// ---- relogio do aparelho --------------------------------------------------
const realNow = Date.now;
let skewMs = 0;
Date.now = () => realNow.call(Date) + skewMs;
const advance = (ms) => {
  skewMs += ms;
};

// ---- dubles do SDK ----------------------------------------------------------
const created = [];
const markers = [];
const stage = document.createElement("div");
stage.className = "fake-map-stage";
document.body.append(stage);

class FakeMap {
  constructor(options) {
    created.push(this);
    this.options = options;
    this.handlers = new Map();
    this.sources = new Map();
    this.layers = new Map();
    this.config = new Map();
    this.paints = [];
    this.center = { lng: options.center[0], lat: options.center[1] };
    this.zoom = options.zoom;
    this.pitch = options.pitch ?? 0;
    this.bearing = options.bearing ?? 0;
    /** Todo comando de camera, na ordem: `{ kind, target, animated, state }`. */
    this.cameraLog = [];
    this.active = null;
    this.maxActive = 0;
  }
  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
    return this;
  }
  once(type, fn) {
    const wrapped = (event) => {
      this.off(type, wrapped);
      fn(event);
    };
    return this.on(type, wrapped);
  }
  off(type, fn) {
    const list = this.handlers.get(type);
    const index = list ? list.indexOf(fn) : -1;
    if (index >= 0) list.splice(index, 1);
    return this;
  }
  fire(type, event = { type }) {
    for (const fn of [...(this.handlers.get(type) ?? [])]) fn(event);
  }
  remove() {
    this.removed = true;
    this.stop();
  }
  resize() {}
  addSource(id, spec) {
    const source = {
      spec,
      data: spec.data,
      setData: (data) => {
        source.data = data;
      },
    };
    this.sources.set(id, source);
  }
  getSource(id) {
    return this.sources.get(id);
  }
  removeSource(id) {
    this.sources.delete(id);
  }
  addLayer(layer) {
    this.layers.set(layer.id, layer);
  }
  getLayer(id) {
    return this.layers.get(id);
  }
  removeLayer(id) {
    this.layers.delete(id);
  }
  setPaintProperty(id, name, value) {
    this.paints.push([id, name, value]);
  }
  setLayoutProperty() {}
  setStyle() {}
  getStyle() {
    return { layers: [...this.layers.values()] };
  }
  setConfigProperty(_importId, name, value) {
    this.config.set(name, value);
  }
  /** O `_stop()` do Mapbox: a animacao em curso termina onde esta. */
  stop() {
    const running = this.active;
    if (!running) return;
    running.state = "cancelled";
    clearTimeout(running.timer);
    this.active = null;
    this.fire("moveend", { type: "moveend" });
  }
  camera(kind, target, options = {}) {
    this.stop();
    const animated = options.animate !== false && (options.duration ?? 1) > 0;
    const entry = { kind, target, animated, state: "done" };
    this.cameraLog.push(entry);
    if (!animated) {
      this.fire("moveend", { type: "moveend" });
      return;
    }
    entry.state = "running";
    this.active = entry;
    this.maxActive = Math.max(this.maxActive, this.active ? 1 : 0);
    this.fire("movestart", { type: "movestart" });
    entry.timer = setTimeout(() => {
      if (this.active !== entry) return;
      entry.state = "done";
      this.active = null;
      this.fire("moveend", { type: "moveend" });
    }, options.duration ?? 760);
  }
  fitBounds(bounds, options) {
    this.camera("fitBounds", bounds, options);
  }
  jumpTo(options) {
    this.camera("jumpTo", options.center ?? null, {
      ...options,
      animate: false,
    });
  }
  panTo(center, options) {
    this.camera("panTo", center, options);
  }
  easeTo(options) {
    this.camera("easeTo", options.center ?? null, options);
  }
  getBounds() {
    return {
      getWest: () => this.center.lng - 0.1,
      getEast: () => this.center.lng + 0.1,
      getSouth: () => this.center.lat - 0.1,
      getNorth: () => this.center.lat + 0.1,
    };
  }
  getCenter() {
    return this.center;
  }
  getZoom() {
    return this.zoom;
  }
  getPitch() {
    return this.pitch;
  }
  getBearing() {
    return this.bearing;
  }
  isStyleLoaded() {
    return true;
  }
  loaded() {
    return true;
  }
  isMoving() {
    return this.active !== null;
  }
  queryRenderedFeatures() {
    return [];
  }
}

class FakeMarker {
  constructor({ element }) {
    markers.push(this);
    this.element = element;
    this.onMap = null;
    this.history = [];
  }
  setLngLat(coords) {
    this.coords = coords;
    this.history.push([...coords]);
    return this;
  }
  addTo(map) {
    this.onMap = map;
    stage.append(this.element);
    return this;
  }
  remove() {
    this.onMap = null;
    this.element.remove();
    return this;
  }
  getElement() {
    return this.element;
  }
}

class FakeBounds {
  constructor() {
    this.points = [];
  }
  extend(point) {
    this.points.push(point);
    return this;
  }
  isEmpty() {
    return this.points.length === 0;
  }
  getWest() {
    return Math.min(...this.points.map((p) => p[0]));
  }
  getEast() {
    return Math.max(...this.points.map((p) => p[0]));
  }
  getSouth() {
    return Math.min(...this.points.map((p) => p[1]));
  }
  getNorth() {
    return Math.max(...this.points.map((p) => p[1]));
  }
}

const fakeGl = {
  accessToken: "",
  Map: FakeMap,
  Marker: FakeMarker,
  LngLatBounds: FakeBounds,
};

// ---- navegador ---------------------------------------------------------------
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  get: () => 800,
  configurable: true,
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  get: () => 600,
  configurable: true,
});
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
};
let visibility = "visible";
Object.defineProperty(document, "visibilityState", {
  configurable: true,
  get: () => visibility,
});
Object.defineProperty(document, "hidden", {
  configurable: true,
  get: () => visibility === "hidden",
});
const setVisibility = async (state) => {
  visibility = state;
  await act(async () =>
    document.dispatchEvent(new window.Event("visibilitychange")),
  );
  await flush();
};
// Os timers da janela (o laco de rotas anda por `window.setTimeout`).
const timers = new Map();
const realSetTimeout = window.setTimeout.bind(window);
const realClearTimeout = window.clearTimeout.bind(window);
window.setTimeout = (callback, delay, ...args) => {
  const id = realSetTimeout(
    (...inner) => {
      timers.delete(id);
      callback(...inner);
    },
    delay,
    ...args,
  );
  timers.set(id, { id, callback, delay });
  return id;
};
window.clearTimeout = (id) => {
  timers.delete(id);
  return realClearTimeout(id);
};
const loopSteps = () =>
  [...timers.values()].filter(
    (entry) => entry.delay === 125 || entry.delay === 250,
  );
/** Um passo do laco de rotas, agora (o teste nao espera 125 ms). */
const step = async () => {
  const pending = loopSteps();
  assert.ok(pending.length > 0, "o laco de rotas nao tem passo armado");
  await act(async () => {
    for (const entry of pending) {
      window.clearTimeout(entry.id);
      entry.callback();
    }
  });
};

const translate = { useTranslation: () => ({ t: (key) => key }) };
const { MapboxDeliveryMap } = loadComponent(
  "components/delivery/MapboxDeliveryMap.tsx",
  {
    "react-i18next": translate,
    "../../ui/formatters": { formatCurrency: (value) => String(value) },
    "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => fakeGl },
  },
);

// ---- fixtures ------------------------------------------------------------------
const ORIGIN = { lat: -23.55, lng: -46.63 };
const minutesAgo = (minutes) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

function delivery(index, over = {}) {
  return {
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
    placedAt: minutesAgo(20),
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

/**
 * Ana: perna de `anaMinutes` min; Bruno: 20 min. Os dois sairam 1 min antes
 * de `at` — um instante FIXO por teste, para o mesmo despacho ter o mesmo
 * carimbo em todo instantaneo (como no servidor).
 */
function fleet({ anaMinutes = 15, at = Date.now(), ana = {} } = {}) {
  const minutesAgo = (minutes) => new Date(at - minutes * 60_000).toISOString();
  return [
    delivery(1, {
      status: "DISPATCHED",
      courierId: "c-1",
      courierName: "Ana Paula",
      routeSeq: 1,
      dispatchedAt: minutesAgo(1),
      etaMinutes: anaMinutes,
      routeDurationSec: anaMinutes * 60,
      routeSource: "mapbox",
      routeGeometry: [
        [ORIGIN.lng, ORIGIN.lat],
        [-46.632, -23.552],
        [-46.634, -23.554],
      ],
      ...ana,
    }),
    delivery(2),
    delivery(3),
    delivery(4, {
      status: "DISPATCHED",
      courierId: "c-2",
      courierName: "Bruno Lima",
      routeSeq: 1,
      dispatchedAt: minutesAgo(1),
      etaMinutes: 20,
      routeDurationSec: 1_200,
      routeSource: "mapbox",
      routeGeometry: [
        [ORIGIN.lng, ORIGIN.lat],
        [-46.628, -23.556],
        [-46.626, -23.56],
      ],
    }),
  ];
}
const courier = (over = {}) => ({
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
  ...over,
});
const courierTwo = () =>
  courier({ id: "c-2", name: "Bruno Lima", vehicle: "BIKE" });

function baseProps(over = {}) {
  const props = {
    token: "pk.fixture",
    origin: ORIGIN,
    zones: [],
    maxKm: 10,
    deliveries: fleet(),
    couriers: [courier(), courierTwo()],
    courierColor: new Map([["c-1", "rgb(36, 88, 184)"]]),
    selectedId: null,
    onSelect() {},
    showDelivered: false,
    showZones: false,
    previewGeometry: null,
    simRoute: null,
    planningActive: false,
    mapKind: "focus",
    perspective: "flat",
    clockOffsetMs: 0,
    simSpeed: 1,
    reduceMotion: false,
    frame: { top: 80, right: 16, bottom: 120, left: 380 },
    onFail() {
      assert.fail("o motor desistiu sem motivo");
    },
    reachability: null,
    ...over,
  };
  // Desde o 5.4 (Entregas V3) o motor recebe as corridas do SERVIDOR
  // (`runs[]`): as destas paradas saem da mesma funcao dele, a cada render —
  // como um refetch de verdade, com objetos novos e o mesmo conteudo.
  return { runs: serverRunsOf(props.deliveries), ...props };
}

async function mountMap(props) {
  const app = await mount(MapboxDeliveryMap, props);
  await flush();
  const map = created.at(-1);
  assert.ok(map, "o Map nao nasceu");
  await act(async () => map.fire("style.load"));
  await flush();
  return { app, map };
}

/** Os marcadores de VEICULO na tela, por iniciais: simulado ou ao vivo. */
const vehiclesOnMap = (initials) =>
  markers.filter(
    (marker) =>
      marker.onMap !== null &&
      marker.element.querySelector(".rd-veh") &&
      marker.element.querySelector(".rd-veh-tag b")?.textContent === initials,
  );
const simulatedMarker = (initials) =>
  markers.findLast(
    (marker) =>
      marker.element.querySelector(".rd-veh:not(.is-live)") &&
      marker.element.querySelector(".rd-veh-tag b")?.textContent === initials,
  );
const liveMarkers = () =>
  markers.filter((marker) => marker.element.querySelector(".rd-veh.is-live"));

/* ------------------------------------------------------------------------ */
/* M08                                                                        */
/* ------------------------------------------------------------------------ */

test("M08 (roteiro): 5 selecoes em 100 ms — no maximo UMA animacao de camera ativa, as 4 anteriores canceladas, a ultima vai a ultima selecao e nada fica agendado", async () => {
  const deliveries = fleet();
  const { app, map } = await mountMap(baseProps({ deliveries }));
  try {
    const initial = map.cameraLog.length;
    assert.ok(initial >= 1, "o enquadramento inicial aconteceu");
    assert.equal(map.active, null, "o enquadramento inicial nao anima");
    // Cinco trocas de selecao em 100 ms: motos (rota) e pinos (sem rota).
    const sequence = ["d-2", "d-1", "d-3", "d-4", "d-2"];
    const started = realNow.call(Date);
    for (const id of sequence) {
      await app.render(baseProps({ deliveries, selectedId: id }));
      assert.ok(
        map.active === null || map.active === map.cameraLog.at(-1),
        "so a animacao mais nova pode estar viva",
      );
    }
    assert.ok(
      realNow.call(Date) - started < 1_000,
      "as cinco selecoes foram em rajada",
    );
    const burst = map.cameraLog.slice(initial);
    assert.equal(
      burst.length,
      sequence.length,
      "uma camera por selecao — nenhuma acumulada",
    );
    assert.equal(map.maxActive, 1, "nunca duas animacoes ao mesmo tempo");
    assert.deepEqual(
      burst.map((entry) => entry.state),
      ["cancelled", "cancelled", "cancelled", "cancelled", "running"],
      "cada selecao nova interrompeu a anterior",
    );
    assert.deepEqual(
      burst.map((entry) => entry.kind),
      ["panTo", "fitBounds", "panTo", "fitBounds", "panTo"],
    );
    const last = deliveries.find((entry) => entry.id === "d-2");
    assert.deepEqual(
      burst.at(-1).target,
      [last.lng, last.lat],
      "a camera vai a ULTIMA selecao",
    );
    // A animacao viva termina; nenhum comando de camera tinha ficado
    // agendado (timer, quadro, moveend) para depois da rajada.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 900)));
    await flush();
    assert.equal(map.active, null);
    assert.equal(burst.at(-1).state, "done");
    assert.equal(
      map.cameraLog.length,
      initial + sequence.length,
      "nenhuma camera atrasada",
    );
  } finally {
    await app.unmount();
  }
});

/* ------------------------------------------------------------------------ */
/* M09                                                                        */
/* ------------------------------------------------------------------------ */

test("M09 (roteiro): GPS fresco -> velho -> novo — sempre UM veiculo da entregadora; a posicao nova nasce no ponto novo, sem percurso entre as duas observadas", async () => {
  // Dois pontos observados FORA de qualquer vertice de rota da fixture.
  const P1 = { lat: -23.5531, lng: -46.6317 };
  const P2 = { lat: -23.5579, lng: -46.6263 };
  const at = Date.now();
  const withGps = (position, lastPositionAt, ana = {}) =>
    baseProps({
      deliveries: fleet({ at, ana }),
      couriers: [courier({ position, lastPositionAt }), courierTwo()],
    });
  // A moto e da CORRIDA (V2-A03): a camada do percorrido leva o id dela.
  const anaRun = serverRunsOf(fleet({ at })).find(
    (run) => run.courierId === "c-1",
  ).id;
  const traveledOfAna = `rd-veh-${anaRun}-traveled`;
  const trimOfAna = () =>
    map.paints
      .filter(
        ([id, name]) => id === traveledOfAna && name === "line-trim-offset",
      )
      .at(-1)?.[2] ??
    map.getLayer(traveledOfAna)?.paint["line-trim-offset"];
  const { app, map } = await mountMap(withGps(P1, minutesAgo(0.2)));
  try {
    // FRESCA: o marcador ao vivo esta no ponto real; a moto simulada cala.
    assert.equal(vehiclesOnMap("AP").length, 1, "um veiculo da Ana");
    const first = liveMarkers().find((marker) => marker.onMap !== null);
    assert.ok(first, "o marcador ao vivo esta na tela");
    assert.deepEqual(first.coords, [P1.lng, P1.lat]);
    assert.equal(
      simulatedMarker("AP").onMap,
      null,
      "a simulacao dela saiu da tela",
    );

    // VELHA (> 3 min): o servidor deixa de mandar `position`. O ao vivo sai
    // e a SIMULACAO volta — nunca os dois, nunca nenhum.
    await app.render(withGps(null, minutesAgo(5)));
    await flush();
    assert.equal(
      first.onMap,
      null,
      "o ponto velho nao fica parado fingindo ser vivo",
    );
    assert.equal(vehiclesOnMap("AP").length, 1, "um veiculo da Ana");
    const simulated = simulatedMarker("AP");
    assert.ok(simulated.onMap, "a estimativa voltou");
    assert.notDeepEqual(simulated.coords, [P1.lng, P1.lat]);

    // NOVA: o ao vivo volta, no ponto NOVO, sem tween desde o velho.
    await app.render(withGps(P2, minutesAgo(0)));
    await flush();
    assert.equal(vehiclesOnMap("AP").length, 1, "um veiculo da Ana");
    const second = liveMarkers().find((marker) => marker.onMap !== null);
    assert.ok(second && second !== first, "um marcador ao vivo novo");
    assert.deepEqual(
      second.history,
      [[P2.lng, P2.lat]],
      "nasce no ponto novo — nenhuma posicao intermediaria inventada",
    );
    assert.equal(second.element.classList.contains("is-moving"), false);
    assert.equal(simulatedMarker("AP").onMap, null);

    // Nenhum trecho desenhado entre as duas observacoes: nenhuma fonte do
    // mapa (rota, percorrido, pinos) carrega P1 ou P2 como geometria...
    const touches = (data) => {
      const json = JSON.stringify(data ?? null);
      return (
        json.includes(`[${P1.lng},${P1.lat}]`) ||
        json.includes(`[${P2.lng},${P2.lat}]`)
      );
    };
    for (const [id, source] of map.sources) {
      assert.equal(
        touches(source.data),
        false,
        `a fonte ${id} desenhou a posicao observada`,
      );
    }
    // ...e o percorrido simulado da Ana volta a zero enquanto ha posicao real.
    assert.deepEqual(
      trimOfAna(),
      [0, 1],
      "nada de progresso simulado sobre a posicao real",
    );

    // O MESMO, quando a posicao volta junto com um relato ("Cheguei") que
    // troca a assinatura da moto no mesmo instantaneo.
    await app.render(withGps(null, minutesAgo(5)));
    await flush();
    await step();
    assert.notDeepEqual(
      trimOfAna(),
      [0, 1],
      "sem GPS a estimativa volta a andar",
    );
    await app.render(withGps(P1, minutesAgo(0), { arrivedAt: minutesAgo(0) }));
    await flush();
    assert.equal(vehiclesOnMap("AP").length, 1);
    assert.deepEqual(
      trimOfAna(),
      [0, 1],
      "posicao real + relato no mesmo instantaneo: o percorrido simulado sai",
    );
  } finally {
    await app.unmount();
  }
});

/* ------------------------------------------------------------------------ */
/* M10                                                                        */
/* ------------------------------------------------------------------------ */

test("M10 (roteiro): aba oculta por 5 min — o laco dorme; ao voltar a moto vai DIRETO ao agora (um quadro) e a chegada que aconteceu escondida nao toca; a chegada ao vivo continua tocando", async () => {
  // Ana: perna de 4 min, saiu ha 1 min -> chega com a aba oculta.
  const at = Date.now();
  const props = baseProps({ deliveries: fleet({ anaMinutes: 4, at }) });
  const { app, map } = await mountMap(props);
  try {
    await flush();
    const ana = simulatedMarker("AP");
    const bruno = simulatedMarker("BL");
    assert.ok(ana.onMap && bruno.onMap, "as duas motos andam na tela");
    await step();
    const route = fleet({ anaMinutes: 4, at });
    const anaEnd = route[0].routeGeometry.at(-1);

    // A aba some por CINCO MINUTOS.
    await setVisibility("hidden");
    assert.deepEqual(loopSteps(), [], "oculta: nenhum passo do laco armado");
    const writesBefore = {
      ana: ana.history.length,
      bruno: bruno.history.length,
    };
    advance(5 * 60_000);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 150)));
    assert.deepEqual(
      { ana: ana.history.length, bruno: bruno.history.length },
      writesBefore,
      "nenhum quadro escrito com a aba oculta",
    );

    // Volta: UM quadro, no agora.
    await setVisibility("visible");
    assert.equal(
      ana.history.length - writesBefore.ana,
      1,
      "Ana: um quadro, sem replay",
    );
    assert.equal(
      bruno.history.length - writesBefore.bruno,
      1,
      "Bruno: um quadro, sem replay",
    );
    assert.deepEqual(ana.coords, anaEnd, "Ana ja chegou: esta no destino");
    // Bruno: 1 + 5 = 6 de 20 min = 30 % da perna, e nao onde estava antes.
    const brunoLine = route[3].routeGeometry;
    assert.notDeepEqual(bruno.coords, bruno.history.at(-2));
    assert.ok(
      bruno.coords[1] < brunoLine[0][1] &&
        bruno.coords[1] > brunoLine.at(-1)[1],
      "Bruno no meio da perna",
    );
    assert.equal(
      ana.element.classList.contains("is-arrived-burst"),
      false,
      "a chegada aconteceu escondida: nada de burst atrasado ao voltar",
    );
    await step();
    assert.equal(ana.element.classList.contains("is-arrived-burst"), false);

    // Controle: uma chegada que acontece COM a aba visivel continua tocando.
    advance(15 * 60_000);
    await step();
    assert.deepEqual(bruno.coords, brunoLine.at(-1));
    assert.equal(
      bruno.element.classList.contains("is-arrived-burst"),
      true,
      "a chegada vista ao vivo ainda e anunciada",
    );
  } finally {
    await app.unmount();
    skewMs = 0;
  }
});

/* ------------------------------------------------------------------------ */
/* M02 (Entregas V3, incremento 7)                                            */
/* ------------------------------------------------------------------------ */

/*
 * V2-M02 MONTADO: a perna B nasce do FATO aceito, mesmo com o efeito de
 * chegada de A ainda tocando, na MESMA entidade de veiculo. O calculo ja esta
 * provado em `a-perna-seguinte-nasce-do-fato` (dados e os dois `frac`
 * recortados); aqui e o motor montado:
 *  - Ana sai as T-1 com A (4 min) e B (6 min) na mesma corrida;
 *  - T+3,5: a moto chegou em A pela previsao — o burst de chegada acende e
 *    fica (a animacao nao terminou: nenhum `animationend`);
 *  - T+5: chega ao tablet o instantaneo com A ENTREGUE, carimbado as T+4
 *    (depois da previsao, e um minuto antes de o tablet saber);
 *  - T+7: a moto e o MESMO marcador, na metade da perna B (3 dos 6 min desde
 *    o FATO) — nao parada em A (o efeito nao segura o movimento), nao a um
 *    terco (ancorada na chegada do instantaneo), nao a dois tercos (ancorada
 *    no plano); e o burst de A nao tocou de novo.
 */
test("M02 (roteiro): A entregue depois da previsao, com o burst de chegada de A ainda tocando — B parte do fato na mesma moto", async () => {
  const at = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const A = [-46.634, -23.554];
  const MID_B = [-46.637, -23.557];
  const B = [-46.64, -23.56];
  const run = (overA = {}) => [
    delivery(1, {
      status: "DISPATCHED",
      courierId: "c-1",
      courierName: "Ana Paula",
      routeSeq: 1,
      lng: A[0],
      lat: A[1],
      dispatchedAt: iso(at - 60_000),
      etaMinutes: 4,
      routeDurationSec: 240,
      routeSource: "mapbox",
      routeGeometry: [[ORIGIN.lng, ORIGIN.lat], [-46.632, -23.552], A],
      ...overA,
    }),
    delivery(2, {
      status: "DISPATCHED",
      courierId: "c-1",
      courierName: "Ana Paula",
      routeSeq: 2,
      lng: B[0],
      lat: B[1],
      dispatchedAt: iso(at - 60_000),
      etaMinutes: 10,
      routeDurationSec: 360,
      routeSource: "mapbox",
      routeGeometry: [A, MID_B, B],
      returnGeometry: [B, [-46.635, -23.555], [ORIGIN.lng, ORIGIN.lat]],
      returnRouteDurationSec: 480,
    }),
  ];
  const { app } = await mountMap(baseProps({ deliveries: run(), couriers: [courier()] }));
  try {
    await flush();
    const ana = simulatedMarker("AP");
    assert.ok(ana?.onMap, "a moto da Ana esta na tela");

    // T+3,5: chegou em A pela previsao; o burst acende e fica.
    advance(3.5 * 60_000);
    await step();
    assert.deepEqual(ana.coords, A, "a moto esta em A");
    assert.equal(ana.element.classList.contains("is-arrived-burst"), true, "o burst de A acendeu");
    let bursts = 0;
    const observer = new window.MutationObserver((records) => {
      for (const record of records)
        if (
          !String(record.oldValue ?? "").includes("is-arrived-burst") &&
          record.target.classList.contains("is-arrived-burst")
        )
          bursts += 1;
    });
    observer.observe(ana.element, {
      attributes: true,
      attributeFilter: ["class"],
      attributeOldValue: true,
    });

    // T+5: o instantaneo com A entregue as T+4 chega ao tablet.
    advance(1.5 * 60_000);
    const fact = iso(at + 4 * 60_000);
    await app.render(
      baseProps({
        deliveries: run({
          status: "DELIVERED",
          routeDurationSec: null,
          deliveredAt: fact,
          arrivedAt: fact,
          courierReportedDeliveredAt: fact,
        }),
        couriers: [courier()],
      }),
    );
    await flush();
    assert.equal(
      ana.element.classList.contains("is-arrived-burst"),
      true,
      "o efeito de chegada de A ainda esta tocando quando B comeca",
    );

    // T+7: metade da perna B, na mesma moto.
    advance(2 * 60_000);
    await step();
    observer.disconnect();
    assert.equal(simulatedMarker("AP"), ana, "a moto da corrida foi recriada");
    assert.equal(vehiclesOnMap("AP").length, 1, "um veiculo da Ana");
    const [lng, lat] = ana.coords;
    const near = (point) => Math.hypot(lng - point[0], lat - point[1]) < 2e-4;
    assert.ok(
      near(MID_B),
      `a moto nao esta na metade de B (esta em ${lng}, ${lat}): ancorou fora do fato`,
    );
    assert.equal(bursts, 0, "o burst de A tocou de novo");
  } finally {
    await app.unmount();
    skewMs = 0;
  }
});
