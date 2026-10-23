import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * O MOTOR MAPBOX MONTADO DE VERDADE, com um Map de mentira que CONTA
 * (26/09/2026 — H2.1, H2.3, H2.6, H2.7, H2.8, H2.9).
 *
 * O SDK do Mapbox vem do CDN e nao roda aqui; o que roda e o componente
 * inteiro (`MapboxDeliveryMap.tsx`, transpilado do fonte que vai para
 * producao) sobre dubles do `Map`, do `Marker` e do `LngLatBounds` que
 * anotam cada `on`/`off`, cada `addTo`/`remove`, cada `setData`, cada
 * chamada de camera e cada `new Map`. Os observadores e os timers do
 * navegador (jsdom) sao contados por fora. O que se prova:
 *
 *  - UMA INSTANCIA (H2.1): refetch, dinheiro, selecao, tema, GPS e relogio
 *    nao criam outro Map, nao recarregam o SDK e nao reescrevem a fonte de
 *    rotas;
 *  - TETO DE RICOS (H2.3): 30 destinos -> 12 marcadores HTML, 18 pontos na
 *    camada leve e 18 botoes na lista textual aberta; o selecionado vira rico; um
 *    clique num pino leve seleciona;
 *  - MODO LEVE (H2.6): a preferencia 'lite' escreve o atributo na raiz, a
 *    razao `quality` do vidro, desliga 3D/rotulos por config e avisa o pai;
 *  - CAMERA (H2.7): depois do enquadramento inicial, refetch, GPS e dinheiro
 *    nao chamam camera nenhuma;
 *  - CONTEXTO WEBGL (H2.8): perdido sem voltar, o Map e recriado na mesma
 *    camera no maximo duas vezes; na terceira o motor desiste UMA vez;
 *  - DESTRUICAO (H2.9): 20 montagens e desmontagens deixam zero mapas
 *    vivos, zero listeners no Map, zero marcadores na tela, zero timers,
 *    zero observadores e zero listeners de documento pendentes.
 */

// ---- dubles do SDK ----------------------------------------------------------
const created = [];
const markers = [];
let loads = 0;

class FakeMap {
  constructor(options) {
    created.push(this);
    this.options = options;
    this.handlers = new Map();
    this.sources = new Map();
    this.layers = new Map();
    this.config = new Map();
    this.paints = [];
    this.camera = [];
    this.setDataCalls = new Map();
    this.removed = false;
    this.resizes = 0;
    this.center = { lng: options.center[0], lat: options.center[1] };
    this.zoom = options.zoom;
    this.pitch = options.pitch ?? 0;
    this.bearing = options.bearing ?? 0;
    this.queryHits = [];
  }
  get listenerCount() {
    let total = 0;
    for (const list of this.handlers.values()) total += list.length;
    return total;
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
    if (!list) return this;
    const index = list.indexOf(fn);
    assert.notEqual(index, -1, `off("${type}") de um listener que nao existe`);
    list.splice(index, 1);
    return this;
  }
  fire(type, event = { type }) {
    for (const fn of [...(this.handlers.get(type) ?? [])]) fn(event);
  }
  remove() {
    assert.equal(this.removed, false, "Map removido duas vezes");
    this.removed = true;
  }
  resize() {
    this.resizes += 1;
  }
  addSource(id, spec) {
    assert.ok(!this.sources.has(id), `source duplicada: ${id}`);
    const source = {
      spec,
      data: spec.data,
      setData: (data) => {
        source.data = data;
        this.setDataCalls.set(id, (this.setDataCalls.get(id) ?? 0) + 1);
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
    assert.ok(!this.layers.has(layer.id), `layer duplicada: ${layer.id}`);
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
  setStyle(style) {
    this.style = style;
  }
  getStyle() {
    return { layers: [...this.layers.values()] };
  }
  setConfigProperty(importId, name, value) {
    this.config.set(name, value);
  }
  fitBounds(bounds, options) {
    this.camera.push(["fitBounds", options]);
  }
  jumpTo(options) {
    this.camera.push(["jumpTo", options]);
  }
  panTo(center, options) {
    this.camera.push(["panTo", options]);
  }
  easeTo(options) {
    this.camera.push(["easeTo", options]);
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
    return false;
  }
  queryRenderedFeatures() {
    return this.queryHits;
  }
}

class FakeMarker {
  constructor({ element }) {
    markers.push(this);
    this.element = element;
    this.onMap = null;
  }
  setLngLat(coords) {
    this.coords = coords;
    return this;
  }
  addTo(map) {
    assert.ok(this.coords, "addTo antes de setLngLat");
    this.onMap = map;
    return this;
  }
  remove() {
    this.onMap = null;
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

const fakeGl = { accessToken: "", Map: FakeMap, Marker: FakeMarker, LngLatBounds: FakeBounds };

// ---- contadores do navegador -------------------------------------------------
// O geo-sim real le a paleta por `getComputedStyle` (global do navegador); o
// harness expoe `window` e `document`, e a paleta cai nos fallbacks.
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
// O jsdom nao faz layout: sem estas medidas o host e 0x0, a superficie conta
// como oculta e o laco de rotas nem monta — que e o comportamento certo para
// um painel escondido, mas nao o que este teste quer exercitar.
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  get: () => 800,
  configurable: true,
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  get: () => 600,
  configurable: true,
});
const observers = { observed: 0, disconnected: 0 };
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
  }
  observe() {
    observers.observed += 1;
  }
  disconnect() {
    observers.disconnected += 1;
  }
};
const mutation = { observed: 0, disconnected: 0 };
const MO = window.MutationObserver;
const originalObserve = MO.prototype.observe;
const originalDisconnect = MO.prototype.disconnect;
MO.prototype.observe = function (...args) {
  mutation.observed += 1;
  return originalObserve.apply(this, args);
};
MO.prototype.disconnect = function (...args) {
  mutation.disconnected += 1;
  return originalDisconnect.apply(this, args);
};
const docListeners = new Map();
const originalAdd = document.addEventListener.bind(document);
const originalRemove = document.removeEventListener.bind(document);
document.addEventListener = (type, fn, options) => {
  docListeners.set(type, (docListeners.get(type) ?? 0) + 1);
  return originalAdd(type, fn, options);
};
document.removeEventListener = (type, fn, options) => {
  docListeners.set(type, (docListeners.get(type) ?? 0) - 1);
  return originalRemove(type, fn, options);
};
// Timers da janela: ids pendentes e os callbacks, para o teste "adiantar".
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
/** Dispara um timer pendente AGORA, cancelando o real (o teste nao espera 6 s). */
const fireTimer = (entry) => {
  window.clearTimeout(entry.id);
  entry.callback();
};
window.clearTimeout = (id) => {
  timers.delete(id);
  return realClearTimeout(id);
};

const translate = { useTranslation: () => ({ t: (key) => key }) };
const { MapboxDeliveryMap } = loadComponent(
  "components/delivery/MapboxDeliveryMap.tsx",
  {
    "react-i18next": translate,
    "../../ui/formatters": { formatCurrency: (value) => String(value) },
    "../../lib/mapbox-gl-loader": {
      loadMapboxGl: async () => {
        loads += 1;
        return fakeGl;
      },
    },
  },
);

// ---- fixtures -----------------------------------------------------------------
// A moto saiu ha um minuto para um percurso de 15: ela ESTA andando agora,
// e o laco de rotas tem o que fazer (o relogio do motor e o real).
const T0 = Date.now() - 60_000;
const ORIGIN = { lat: -23.55, lng: -46.63 };
function delivery(index, over = {}) {
  const lat = -23.55 - index * 0.004;
  const lng = -46.63 - index * 0.004;
  return {
    id: `d-${index}`,
    version: 1,
    code: `#${1000 + index}`,
    customerName: `Cliente ${index}`,
    phone: null,
    addressLine: `Rua ${index}, 10`,
    neighborhood: null,
    lat,
    lng,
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
  };
}
/**
 * Duas em rota (duas motos, uma por entregador), duas pendentes. A segunda
 * entregadora NUNCA tem GPS nos testes: com posicao real a moto simulada
 * cala (por desenho), e o laco de rotas precisa de alguem andando para
 * existir.
 */
function fleet() {
  return [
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
    delivery(4, {
      status: "DISPATCHED",
      courierId: "c-2",
      courierName: "Bruno Lima",
      routeSeq: 1,
      dispatchedAt: new Date(T0).toISOString(),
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
const courierTwo = () => courier({ id: "c-2", name: "Bruno Lima", vehicle: "BIKE" });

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

/** Monta, espera o SDK "chegar" e o estilo carregar; devolve o Map vivo. */
async function mountMap(props) {
  const app = await mount(MapboxDeliveryMap, props);
  await flush();
  const map = created.at(-1);
  assert.ok(map, "o Map nao nasceu");
  await act(async () => map.fire("style.load"));
  await flush();
  return { app, map };
}

const richPins = () =>
  markers.filter(
    (marker) =>
      marker.onMap !== null &&
      marker.element.className.includes("is-interactive") &&
      marker.element.querySelector(".rd-pin-drop"),
  );
const aliveMarkers = () => markers.filter((marker) => marker.onMap !== null);
const pendingTimers = () => [...timers.values()];
/*
 * Listeners de documento: o React registra `selectionchange` uma vez por
 * documento e nunca solta (framework, por desenho). O que o motor possui
 * (`visibilitychange`, dois registros: o prazo do estilo e a visibilidade da
 * superficie) fecha em zero em todo ciclo; o resto nao pode crescer.
 */
const pendingDocListeners = () =>
  [...docListeners.entries()]
    .filter(([, count]) => count !== 0)
    .sort(([a], [b]) => a.localeCompare(b));

test("H2.1 — uma instancia: refetch, dinheiro, selecao, tema, GPS e relogio nao criam outro Map nem reescrevem rotas", async () => {
  created.length = 0;
  loads = 0;
  const { app, map } = await mountMap(baseProps());
  try {
    assert.equal(created.length, 1);
    assert.equal(loads, 1);
    assert.ok(map.getSource("rd-routes-base"), "a fonte de rotas existe");
    const routesWrites = () => map.setDataCalls.get("rd-routes-base") ?? 0;
    const cameraCalls = () => map.camera.length;
    const writesBefore = routesWrites();
    assert.ok(writesBefore >= 1, "a corrida foi escrita uma vez");
    const cameraBefore = cameraCalls();
    assert.ok(cameraBefore >= 1, "o enquadramento inicial aconteceu");

    // Refetch com os mesmos dados (arrays novos, mesmo conteudo).
    await app.render(baseProps());
    // Dinheiro e baixa da parada em rota.
    await app.render(
      baseProps({
        deliveries: fleet().map((d) =>
          d.id === "d-1"
            ? { ...d, amountReceivedCents: 4_500, settledAt: new Date(T0 + 60_000).toISOString(), paymentStatus: "PAID_AT_DOOR", bill: { totalCents: 4_500, paidCents: 4_500, remainingCents: 0 } }
            : d,
        ),
      }),
    );
    // Relogio sincronizado e velocidade da simulacao.
    await app.render(baseProps({ clockOffsetMs: 1_500, simSpeed: 10 }));
    // GPS fresco do entregador.
    await app.render(
      baseProps({
        couriers: [
          courier({
            position: { lat: -23.552, lng: -46.632 },
            lastPositionAt: new Date(Date.now()).toISOString(),
          }),
          courierTwo(),
        ],
      }),
    );
    // Tema.
    await act(async () => {
      document.documentElement.dataset.theme = "dark";
    });
    await flush();
    assert.equal(map.config.get("lightPreset"), "night", "o tema mudou o preset");

    assert.equal(created.length, 1, "um refetch/dinheiro/GPS/tema/relogio criou outro Map");
    assert.equal(loads, 1, "o SDK foi carregado de novo");
    assert.equal(
      routesWrites(),
      writesBefore,
      "a fonte de rotas foi reescrita por algo que nao e plano",
    );
    assert.equal(cameraCalls(), cameraBefore, "algo alem do enquadramento inicial moveu a camera");
    assert.equal(map.removed, false);

    // Selecionar UMA entrega move a camera (intencao) e nao recria nada.
    await app.render(baseProps({ selectedId: "d-2" }));
    assert.equal(created.length, 1);
    assert.equal(cameraCalls(), cameraBefore + 1, "a selecao e intencao: uma chamada de camera");
    // Voltar a selecao para nula: a colecao volta ao repouso, sem camera.
    await app.render(baseProps({ selectedId: null }));
    assert.equal(cameraCalls(), cameraBefore + 1);
    // O plano mudar (parada baixada -> a moto segue para a proxima) reescreve.
    await app.render(
      baseProps({
        deliveries: fleet().map((d) =>
          d.id === "d-1" ? { ...d, status: "DELIVERED", deliveredAt: new Date(T0 + 600_000).toISOString() } : d,
        ),
      }),
    );
    assert.ok(routesWrites() > writesBefore, "o plano mudou e a fonte de rotas nao");
    assert.equal(created.length, 1);
  } finally {
    delete document.documentElement.dataset.theme;
    await app.unmount();
  }
});

test("H2.3 — no maximo 12 pinos ricos; os outros sao camada leve com lista textual; o leve selecionado vira rico e o clique nele seleciona", async () => {
  created.length = 0;
  markers.length = 0;
  const many = Array.from({ length: 30 }, (_, i) => delivery(i + 1));
  const selected = [];
  const { app, map } = await mountMap(
    baseProps({ deliveries: many, couriers: [], onSelect: (id) => selected.push(id) }),
  );
  try {
    assert.equal(richPins().length, 12, "o teto de marcadores HTML e 12");
    const light = map.getSource("rd-pins-light");
    assert.ok(light, "a fonte dos pinos leves existe");
    assert.equal(light.data.features.length, 18);
    assert.ok(map.getLayer("rd-pins-light-circle") && map.getLayer("rd-pins-light-label"));
    const feature = light.data.features[0];
    assert.equal(feature.geometry.type, "Point");
    assert.equal(feature.properties.status, "PENDING");
    assert.deepEqual(map.getLayer("rd-pins-light-circle").paint["circle-color"].slice(0, 2), ["match", ["get", "status"]]);
    assert.equal(feature.properties.id.startsWith("d-"), true);
    // Fechada nao cria botoes ocultos; abrir expoe todos os pinos leves.
    const disclosure = app.element.querySelector(".rd-map-destinations");
    assert.ok(disclosure);
    assert.equal(disclosure.open, false);
    assert.equal(
      app.element.querySelectorAll(".rd-map-light-list button").length,
      0,
    );
    await act(async () => disclosure.querySelector("summary").click());
    await flush();
    assert.equal(disclosure.open, true);
    const buttons = app.element.querySelectorAll(".rd-map-light-list li button");
    assert.equal(buttons.length, 18);
    assert.match(buttons[0].textContent, /#10\d\d, Cliente \d+, Rua \d+, 10, delivery\.status\.pending/);
    // Os ricos sao os mais proximos do centro (o centro e a loja): d-1..d-12.
    const richIds = new Set(
      richPins().map((marker) => marker.element.getAttribute("aria-label").split(",")[0]),
    );
    for (let i = 1; i <= 12; i += 1) assert.ok(richIds.has(`#${1000 + i}`), `#${1000 + i} devia ser rico`);
    // Nenhum marcador escondido com listener vivo: quem e leve nao tem elemento na tela.
    const lightIds = new Set(light.data.features.map((f) => f.properties.id));
    for (const marker of aliveMarkers()) {
      const label = marker.element.getAttribute("aria-label") ?? "";
      const code = label.split(",")[0];
      const id = code ? `d-${Number(code.slice(1)) - 1000}` : null;
      if (id) assert.equal(lightIds.has(id), false, `${id} esta leve e rico ao mesmo tempo`);
    }
    // Clique no botao da lista textual: seleciona.
    await act(async () => buttons[0].click());
    assert.equal(selected.length, 1);
    assert.ok(lightIds.has(selected[0]));
    // Selecionar um pino LEVE longe do centro: ele vira rico e o teto se mantem.
    await app.render(
      baseProps({ deliveries: many, couriers: [], selectedId: "d-30", onSelect: (id) => selected.push(id) }),
    );
    assert.equal(richPins().length, 12);
    assert.ok(
      richPins().some((marker) => marker.element.getAttribute("aria-label").startsWith("#1030")),
      "o selecionado tem de ser rico",
    );
    assert.equal(map.getSource("rd-pins-light").data.features.some((f) => f.properties.id === "d-30"), false);
    // Clique no mapa sobre um pino leve (queryRenderedFeatures acha a entrega).
    map.queryHits = [{ properties: { id: "d-20" } }];
    await act(async () => map.fire("click", { type: "click", point: { x: 10, y: 10 } }));
    assert.equal(selected.at(-1), "d-20");
    // Clique no fundo: limpa (onClearSelection) — sem hit nao seleciona nada.
    map.queryHits = [];
    const before = selected.length;
    await act(async () => map.fire("click", { type: "click", point: { x: 10, y: 10 } }));
    assert.equal(selected.length, before);
  } finally {
    await app.unmount();
  }
});

test("H2.6 — 'lite' explicito: atributo na raiz, vidro sem blur pela razao quality, 3D e rotulos secundarios fora, pai avisado", async () => {
  created.length = 0;
  const changes = [];
  const { app, map } = await mountMap(
    baseProps({
      qualityMode: "lite",
      perspective: "tilted",
      mapKind: "operational",
      onEffectiveQualityChange: (mode, reason) => changes.push(`${mode}:${reason}`),
    }),
  );
  try {
    assert.deepEqual(changes, ["lite:initial"]);
    const host = app.element.querySelector(".rd-mbx-host");
    assert.equal(host.getAttribute("data-map-quality"), "lite");
    assert.match(host.getAttribute("data-map-busy") ?? "", /\bquality\b/);
    assert.equal(map.config.get("show3dObjects"), false, "3D fora no modo leve");
    assert.equal(map.config.get("showPointOfInterestLabels"), false);
    assert.equal(map.config.get("showTransitLabels"), false);
    // A camera (pitch) NAO foi tocada pelo modo leve: continua a do operador.
    assert.equal(created.length, 1);
    // Voltar a 'full': tudo religa, sem recriar.
    await app.render(
      baseProps({
        qualityMode: "full",
        perspective: "tilted",
        mapKind: "operational",
        onEffectiveQualityChange: (mode, reason) => changes.push(`${mode}:${reason}`),
      }),
    );
    assert.deepEqual(changes, ["lite:initial", "full:preference"]);
    assert.equal(host.getAttribute("data-map-quality"), "full");
    assert.doesNotMatch(host.getAttribute("data-map-busy") ?? "", /quality/);
    assert.equal(map.config.get("show3dObjects"), true);
    assert.equal(map.config.get("showPointOfInterestLabels"), true);
    assert.equal(created.length, 1);
  } finally {
    await app.unmount();
  }
});

test("H2.8 — contexto WebGL perdido e nao restaurado: recria o Map na mesma camera, duas vezes; na terceira desiste UMA vez", async () => {
  created.length = 0;
  let failures = 0;
  const { app } = await mountMap(baseProps({ onFail: () => (failures += 1) }));
  try {
    const restoreTimer = () => {
      const pending = pendingTimers().filter((t) => t.delay === 6_000);
      assert.equal(pending.length, 1, "um prazo de carencia armado");
      return () => fireTimer(pending[0]);
    };
    // Perdeu e voltou: nada acontece.
    const first = created.at(-1);
    await act(async () => first.fire("webglcontextlost"));
    await act(async () => first.fire("webglcontextrestored"));
    assert.equal(pendingTimers().filter((t) => t.delay === 6_000).length, 0);
    assert.equal(created.length, 1);
    // Perdeu e NAO voltou: recria, na mesma camera.
    first.center = { lng: -46.7, lat: -23.6 };
    first.zoom = 15.5;
    first.pitch = 30;
    first.bearing = 12;
    await act(async () => first.fire("webglcontextlost"));
    const fire1 = restoreTimer();
    await act(async () => fire1());
    await flush();
    assert.equal(created.length, 2, "o Map foi recriado");
    assert.equal(first.removed, true);
    const second = created.at(-1);
    assert.deepEqual(second.options.center, [-46.7, -23.6]);
    assert.equal(second.options.zoom, 15.5);
    assert.equal(second.options.pitch, 30);
    assert.equal(second.options.bearing, 12);
    assert.equal(first.listenerCount, 0, "o Map morto ficou com listeners");
    await act(async () => second.fire("style.load"));
    await flush();
    // O recriado NAO refaz o enquadramento inicial: a camera e do operador.
    assert.equal(second.camera.filter(([kind]) => kind === "fitBounds" || kind === "jumpTo").length, 0);
    // Segunda perda: recria de novo (teto: 2).
    await act(async () => second.fire("webglcontextlost"));
    await act(async () => restoreTimer()());
    await flush();
    assert.equal(created.length, 3);
    const third = created.at(-1);
    await act(async () => third.fire("style.load"));
    await flush();
    // Terceira perda: desiste, uma vez, sem quarto Map.
    await act(async () => third.fire("webglcontextlost"));
    await act(async () => restoreTimer()());
    await flush();
    assert.equal(created.length, 3, "um quarto Map depois do teto");
    assert.equal(failures, 1, "onFail e chamado UMA vez");
    // Perdas posteriores nao chamam onFail de novo nem recriam.
    await act(async () => third.fire("webglcontextlost"));
    const late = pendingTimers().filter((t) => t.delay === 6_000);
    for (const t of late) await act(async () => fireTimer(t));
    assert.equal(failures, 1);
    assert.equal(created.length, 3);
  } finally {
    await app.unmount();
  }
});

test("H2.9 — 20 montagens e desmontagens: nada sobrevive (Map, listeners, marcadores, timers, observadores, documento)", async () => {
  created.length = 0;
  markers.length = 0;
  observers.observed = 0;
  observers.disconnected = 0;
  mutation.observed = 0;
  mutation.disconnected = 0;
  docListeners.clear();
  let listenerBaseline = null;
  for (let cycle = 1; cycle <= 20; cycle += 1) {
    const { app, map } = await mountMap(
      baseProps({
        // Alterna selecao, GPS e modo para exercitar todos os registros.
        selectedId: cycle % 2 ? "d-2" : null,
        qualityMode: cycle % 3 ? "auto" : "lite",
        couriers: [
          courier(
            cycle % 2
              ? { position: { lat: -23.552, lng: -46.632 }, lastPositionAt: new Date().toISOString() }
              : {},
          ),
          courierTwo(),
        ],
      }),
    );
    assert.ok(aliveMarkers().length >= 4, `ciclo ${cycle}: pinos, loja e motos na tela`);
    // 125/250 ms com o tracejado escorrendo; depois da rajada (04/10/2026) o
    // laco dorme o passo da POSICAO: 250 ms, ou 500 ms no modo leve.
    assert.ok(
      pendingTimers().some((t) => t.delay === 125 || t.delay === 250 || t.delay === 500),
      `ciclo ${cycle}: o laco de rotas esta vivo (uma moto anda)`,
    );
    await app.unmount();
    assert.equal(created.length, cycle, `ciclo ${cycle}: Maps criados`);
    assert.ok(map.removed, `ciclo ${cycle}: o Map nao foi removido`);
    assert.equal(map.listenerCount, 0, `ciclo ${cycle}: listeners vivos no Map: ${[...map.handlers.entries()].filter(([, l]) => l.length).map(([k]) => k)}`);
    assert.equal(aliveMarkers().length, 0, `ciclo ${cycle}: marcadores na tela`);
    assert.deepEqual(pendingTimers(), [], `ciclo ${cycle}: timers pendentes`);
    assert.equal(observers.observed, observers.disconnected, `ciclo ${cycle}: ResizeObserver sem disconnect`);
    assert.equal(mutation.observed, mutation.disconnected, `ciclo ${cycle}: MutationObserver sem disconnect`);
    assert.equal(docListeners.get("visibilitychange") ?? 0, 0, `ciclo ${cycle}: visibilitychange pendente`);
    const pending = pendingDocListeners();
    if (listenerBaseline === null) listenerBaseline = pending;
    assert.deepEqual(pending, listenerBaseline, `ciclo ${cycle}: listeners de documento cresceram (vazamento)`);
    assert.equal(app.element.querySelector(".rd-mbx-canvas"), null, `ciclo ${cycle}: canvas orfao`);
  }
  assert.equal(created.filter((map) => !map.removed).length, 0);
});

/*
 * M12 (27/09/2026) — O INSPETOR ABRE E FECHA SEM RESIZE DO CANVAS POR QUADRO.
 *
 * O inspetor da corrida e SOBREPOSTO ao mapa (`position: absolute`, provado
 * no contrato de CSS de `leaflet-inspector-resize.test.mjs`): abrir/fechar
 * muda o enquadramento (`frame.right`) e a selecao, nunca a caixa do host. O
 * que se prova aqui, com o motor de verdade e um observador que o teste
 * dispara "a cada quadro" (14 por transicao, ~220 ms a 60 Hz): cinco
 * aberturas e cinco fechamentos somam NO MAXIMO 5 resizes — e, sendo
 * sobreposto, zero. O diagnostico (`resizes`) conta exatamente as chamadas
 * do motor, e uma mudanca REAL do host custa um resize, nao um por quadro.
 */
test("M12 — abrir/fechar o inspetor 5x nao redimensiona o canvas por quadro; `resizes` do diagnostico conta cada resize do motor", async () => {
  created.length = 0;
  const { createMapDiagnostics } = loadComponent("lib/map-diagnostics.ts");
  const target = {};
  const diag = createMapDiagnostics({ enabled: true, target });
  const { MapboxDeliveryMap: CountedMap } = loadComponent(
    "components/delivery/MapboxDeliveryMap.tsx",
    {
      "react-i18next": translate,
      "../../ui/formatters": { formatCurrency: (value) => String(value) },
      "../../lib/mapbox-gl-loader": {
        loadMapboxGl: async () => {
          loads += 1;
          return fakeGl;
        },
      },
      "../../lib/map-diagnostics": { mapDiagnostics: () => diag },
    },
  );
  const live = new Set();
  const PreviousObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe(element) {
      observers.observed += 1;
      this.element = element;
      live.add(this);
    }
    disconnect() {
      observers.disconnected += 1;
      live.delete(this);
    }
  };
  const size = { width: 800, height: 600 };
  const proto = window.HTMLElement.prototype;
  const previousWidth = Object.getOwnPropertyDescriptor(proto, "clientWidth");
  const previousHeight = Object.getOwnPropertyDescriptor(proto, "clientHeight");
  Object.defineProperty(proto, "clientWidth", {
    get: () => size.width,
    configurable: true,
  });
  Object.defineProperty(proto, "clientHeight", {
    get: () => size.height,
    configurable: true,
  });
  /** O navegador entrega o observador uma vez por quadro em que algo mexeu. */
  const frames = async (count) => {
    for (let frame = 0; frame < count; frame += 1) {
      await act(async () => {
        for (const observer of [...live])
          observer.callback([{ target: observer.element }], observer);
      });
    }
  };
  const app = await mount(CountedMap, baseProps());
  try {
    await flush();
    const map = created.at(-1);
    assert.ok(map, "o Map nao nasceu");
    await act(async () => map.fire("style.load"));
    await flush();
    // A primeira entrega do observador mede o canvas: o resize de nascimento.
    await frames(1);
    const afterMount = map.resizes;
    assert.equal(afterMount, 1, "o canvas nasce medido uma vez");
    assert.equal(diag.snapshot().resizes, map.resizes, "o contador e o do motor");

    const closed = baseProps();
    const open = baseProps({
      selectedId: "d-1",
      frame: { top: 80, right: 24 * 16 + 24, bottom: 120, left: 380 },
    });
    for (let cycle = 0; cycle < 5; cycle += 1) {
      await app.render(open);
      await frames(14);
      await app.render(closed);
      await frames(14);
    }
    const toggled = map.resizes - afterMount;
    assert.ok(toggled <= 5, `abrir/fechar 5x somou ${toggled} resizes (teto 5)`);
    assert.equal(toggled, 0, "o inspetor e sobreposto: o canvas nao muda de tamanho");
    assert.equal(diag.snapshot().resizes, map.resizes);
    assert.equal(target.__mawallMapDiag.resizes, map.resizes, "o objeto vivo conta junto");
    assert.equal(created.length, 1, "abrir/fechar o inspetor nao recria o Map");

    // Uma mudanca REAL do host (a janela encolheu): UM resize, mesmo com o
    // observador entregando varios quadros no mesmo tamanho novo.
    size.width = 640;
    await frames(10);
    assert.equal(map.resizes, afterMount + 1);
    assert.equal(diag.snapshot().resizes, map.resizes);
  } finally {
    await app.unmount();
    globalThis.ResizeObserver = PreviousObserver;
    Object.defineProperty(proto, "clientWidth", previousWidth);
    Object.defineProperty(proto, "clientHeight", previousHeight);
  }
  assert.equal(live.size, 0, "o motor desligou os observadores ao desmontar");
});

test("resize do SDK antes do ResizeObserver enquadra usando o tamanho atual do host", async () => {
  const live = new Set();
  const PreviousObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe(element) {
      observers.observed += 1;
      this.element = element;
      live.add(this);
    }
    disconnect() {
      observers.disconnected += 1;
      live.delete(this);
    }
  };
  const size = { width: 800, height: 600 };
  const proto = window.HTMLElement.prototype;
  const previousWidth = Object.getOwnPropertyDescriptor(proto, "clientWidth");
  const previousHeight = Object.getOwnPropertyDescriptor(proto, "clientHeight");
  Object.defineProperty(proto, "clientWidth", {
    get: () => size.width,
    configurable: true,
  });
  Object.defineProperty(proto, "clientHeight", {
    get: () => size.height,
    configurable: true,
  });
  let app;
  let map;
  try {
    app = await mount(MapboxDeliveryMap, baseProps());
    await flush();
    map = created.at(-1);
    assert.ok(map, "o Map nao nasceu");
    const hostObserver = [...live].find((observer) =>
      observer.element.classList.contains("rd-mbx-host"),
    );
    assert.ok(hostObserver, "o host tem observador de tamanho");
    await act(async () => hostObserver.callback([]));
    assert.equal(map.camera.length, 0, "o estilo ainda nao liberou o enquadramento");

    // O SDK trata window.resize e emite resize depois de atualizar o canvas,
    // antes de o navegador entregar o ResizeObserver do novo tamanho.
    size.height = 200;
    await act(async () => {
      map.resize();
      map.fire("resize");
      map.fire("style.load");
    });
    await flush();
    const fit = map.camera.find(([kind]) => kind === "fitBounds");
    assert.ok(fit, "o estilo pronto liberou o enquadramento inicial");
    const { top, bottom } = fit[1].padding;
    assert.ok(
      top + bottom < size.height,
      `padding ${top}+${bottom} excede a altura atual ${size.height}`,
    );

    const cameraCalls = map.camera.length;
    await act(async () => {
      for (const observer of [...live])
        observer.callback([{ target: observer.element }], observer);
    });
    assert.equal(
      map.camera.length,
      cameraCalls,
      "a entrega posterior dos observadores nao reenquadra a camera",
    );
  } finally {
    await app?.unmount();
    globalThis.ResizeObserver = PreviousObserver;
    Object.defineProperty(proto, "clientWidth", previousWidth);
    Object.defineProperty(proto, "clientHeight", previousHeight);
  }
  assert.equal(live.size, 0, "os observadores foram desligados");
  assert.equal(map.listenerCount, 0, "o listener de resize foi removido com os demais");
});
