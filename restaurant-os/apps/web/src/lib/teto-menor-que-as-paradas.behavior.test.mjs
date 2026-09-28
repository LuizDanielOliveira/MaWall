import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  act,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";
import { serverRunsOf } from "./testing/server-runs.mjs";

/*
 * V3-PER06 — GEOMETRIA CURVA COM TETO MENOR QUE AS PARADAS
 * (Entregas V3, incremento 7; roteiro §18.3).
 *
 * "Se o teto geometrico nao comporta todas as ancoras, divida a
 * representacao ou explicite a limitacao; nao descarte destinos obrigatorios
 * em silencio." O desenho da corrida e simplificado (Douglas-Peucker por
 * nivel de zoom, com teto de vertices), e as PARADAS sao as ancoras dele.
 *
 * O cenario: uma corrida de 12 paradas por ruas curvas — cada perna com um
 * retorno em U — e a volta por um caminho DIFERENTE da ida. O teto e menor
 * que o numero de ancoras (8 contra 12 paradas + loja + fim). O que se prova:
 *  - toda parada continua no traco, na ordem da rua, com a loja e o fim;
 *  - nos DOIS motores, na convencao de cada um ([lng, lat] no Mapbox,
 *    [lat, lng] no Leaflet), sem troca de eixo;
 *  - o desenho e dominio proprio: o teto muda o traco e nao muda nenhum
 *    texto de dinheiro, nenhuma distancia e nenhuma propriedade das fontes.
 */

const geoSim = loadComponent("components/delivery/geo-sim.ts", {
  "../../ui/formatters": { formatCurrency: (value) => `R$ ${value}` },
});

const ORIGIN = { lat: -23.55, lng: -46.63 };
const T0 = Date.now() - 5 * 60_000;
const STOPS = 12;

/** Uma perna curva de `from` a `to` ([lng, lat]), com um retorno em U. */
function curvedLeg(from, to, points = 40) {
  const line = [];
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  // Normal a reta: o arco sai para um lado, o U volta pelo outro.
  const nx = -dy;
  const ny = dx;
  for (let i = 0; i < points; i += 1) {
    const s = i / (points - 1);
    const bulge = Math.sin(Math.PI * s) * 0.35;
    const hairpin = s > 0.45 && s < 0.55 ? 0.25 : 0;
    line.push([
      from[0] + dx * s + nx * (bulge - hairpin),
      from[1] + dy * s + ny * (bulge - hairpin),
    ]);
  }
  line[0] = [...from];
  line[points - 1] = [...to];
  return line;
}

function stopPoint(index) {
  // Uma espiral: as paradas nao estao em linha reta com a loja.
  const angle = index * 0.9;
  const radius = 0.004 + index * 0.0012;
  return [
    ORIGIN.lng + radius * Math.cos(angle),
    ORIGIN.lat + radius * Math.sin(angle),
  ];
}

function run12() {
  const deliveries = [];
  let previous = [ORIGIN.lng, ORIGIN.lat];
  for (let i = 1; i <= STOPS; i += 1) {
    const point = stopPoint(i);
    const leg = curvedLeg(previous, point);
    const last = i === STOPS;
    deliveries.push({
      id: `d-${i}`,
      version: 1,
      code: `#${2000 + i}`,
      customerName: `Cliente ${i}`,
      phone: null,
      addressLine: `Rua Curva ${i}, 10`,
      neighborhood: null,
      lat: point[1],
      lng: point[0],
      items: [],
      totalCents: 3_000 + i * 111,
      status: "DISPATCHED",
      courierId: "c-1",
      courierName: "Ana Paula",
      routeSeq: i,
      // A distancia COBRADA e do roteirizador (servidor), nao do desenho.
      distanceMeters: 1_000 + i * 37,
      etaMinutes: i * 6,
      placedAt: new Date(T0 - 60_000).toISOString(),
      minutesOut: null,
      routeGeometry: leg,
      routeDurationSec: 360,
      routeSource: "osrm",
      routeChoiceIndex: null,
      routeLabel: null,
      routeCongestion: null,
      deliveryFeeCents: 700 + i,
      returnDistanceMeters: last ? 5_432 : null,
      totalTravelMeters: last ? 20_001 : null,
      returnRouteDurationSec: last ? 900 : null,
      // A volta NAO e a ida ao contrario: sai pelo outro lado da espiral.
      returnGeometry: last
        ? curvedLeg(point, [ORIGIN.lng, ORIGIN.lat], 60).map(([lng, lat]) => [
            lng + 0.002,
            lat - 0.001,
          ])
        : null,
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
    });
    previous = point;
  }
  // As pontas das voltas precisam casar com a loja e a ultima parada.
  const tail = deliveries.at(-1).returnGeometry;
  tail[0] = [...stopPoint(STOPS)];
  tail[tail.length - 1] = [ORIGIN.lng, ORIGIN.lat];
  return deliveries;
}

/** Os indices de `line` onde cada parada aparece, na ordem; -1 se sumiu. */
function stopIndices(line, deliveries, order) {
  const indices = [];
  let from = 0;
  for (const delivery of deliveries) {
    const found = line.findIndex(
      (point, index) =>
        index >= from &&
        (order === "lnglat"
          ? point[0] === delivery.lng && point[1] === delivery.lat
          : point[0] === delivery.lat && point[1] === delivery.lng),
    );
    indices.push(found);
    if (found >= 0) from = found;
  }
  return indices;
}

test("V3-PER06 (geo-sim): teto 8 com 12 paradas curvas — nenhuma parada sai do traco, a loja e o fim ficam, a ordem e a da rua", () => {
  const deliveries = run12();
  const plan = geoSim.planRuns(deliveries, ORIGIN, serverRunsOf(deliveries));
  assert.equal(plan.runs.length, 1, "uma corrida");
  const run = plan.runs[0];
  assert.equal(run.junctions.length, STOPS, "uma emenda por parada");
  const latLng = run.path.map(([lng, lat]) => [lat, lng]);
  for (const [label, options] of [
    ["so o teto", { toleranceMeters: 0, maxPoints: 8 }],
    [
      "nivel mais grosso",
      {
        toleranceMeters: geoSim.routeToleranceMeters(
          geoSim.ROUTE_DETAIL_MIN_LEVEL,
          ORIGIN.lat,
        ),
        maxPoints: 8,
      },
    ],
    ["teto de 3", { toleranceMeters: 0, maxPoints: 3 }],
  ]) {
    const drawn = geoSim.simplifyRoutePath(latLng, {
      ...options,
      anchors: run.junctions,
    });
    const found = stopIndices(drawn, deliveries, "latlng");
    assert.deepEqual(
      found.filter((index) => index < 0),
      [],
      `${label}: ${found.filter((index) => index < 0).length} de ${STOPS} paradas sumiram do traco (teto ${options.maxPoints})`,
    );
    assert.deepEqual(drawn[0], latLng[0], `${label}: a loja saiu`);
    assert.deepEqual(drawn.at(-1), latLng.at(-1), `${label}: o fim saiu`);
    // Ordem da rua e nenhum vertice repetido.
    assert.deepEqual(found, [...found].sort((a, b) => a - b), `${label}: ordem`);
    const keys = drawn.map((point) => point.join(","));
    assert.equal(new Set(keys).size, keys.length, `${label}: vertice repetido`);
    // O excedente sobre o teto e EXATAMENTE o das paradas obrigatorias.
    assert.ok(
      drawn.length <= Math.max(options.maxPoints, STOPS + 2),
      `${label}: ${drawn.length} vertices`,
    );
  }
  // Sem ancoras (preview, ensaio), o teto continua valendo inteiro.
  assert.equal(geoSim.capRoutePoints(latLng, 8).length, 8);
});

// ---- o motor Mapbox com o teto baixo ------------------------------------------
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

function engineWithCeiling(ceiling) {
  const fake = createFakeMapboxGl();
  const { MapboxDeliveryMap } = loadComponent(
    "components/delivery/MapboxDeliveryMap.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../ui/formatters": { formatCurrency: (value) => `R$ ${value}` },
      "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => fake.gl },
      "./geo-sim": { ...geoSim, RUN_LINE_MAX_POINTS: ceiling },
    },
  );
  return { fake, MapboxDeliveryMap };
}

const FRAME = Object.freeze({ top: 80, right: 16, bottom: 120, left: 380 });
function engineProps(deliveries, over = {}) {
  return {
    token: "pk.fixture",
    origin: ORIGIN,
    zones: [{ maxKm: 3, feeCents: 700 }],
    maxKm: 10,
    deliveries,
    runs: serverRunsOf(deliveries),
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
        activeCount: STOPS,
        position: null,
        lastPositionAt: null,
      },
    ],
    courierColor: new Map([["c-1", "rgb(36, 88, 184)"]]),
    selectedId: null,
    onSelect() {},
    showDelivered: false,
    showZones: true,
    previewGeometry: null,
    simRoute: null,
    planningActive: false,
    mapKind: "focus",
    perspective: "flat",
    clockOffsetMs: 0,
    simSpeed: 1,
    reduceMotion: true,
    frame: FRAME,
    onFail() {
      assert.fail("o motor desistiu sem motivo");
    },
    reachability: null,
    ...over,
  };
}

/** O que o motor desenhou: a linha da corrida e os textos de dinheiro. */
async function drawWith(ceiling, deliveries, selectedId = null) {
  const { fake, MapboxDeliveryMap } = engineWithCeiling(ceiling);
  const app = await mount(MapboxDeliveryMap, engineProps(deliveries));
  try {
    await flush();
    const map = fake.created.at(-1);
    await act(async () => map.fire("style.load"));
    await flush();
    if (selectedId) {
      await app.render(engineProps(deliveries, { selectedId }));
      await flush();
    }
    const routes = map.getSource("rd-routes-base").data.features.filter(
      (feature) => !feature.properties.straight,
    );
    const money = fake
      .aliveMarkers()
      .map((marker) => marker.element.querySelector(".rd-mbx-tip")?.textContent)
      .filter(Boolean)
      .sort();
    const zones = map.getSource("rd-zones")?.data;
    return {
      line: routes[0]?.geometry.coordinates ?? [],
      properties: routes.map((feature) => Object.keys(feature.properties).sort()),
      money,
      zoneProperties: (zones?.features ?? []).map((feature) => feature.properties),
    };
  } finally {
    await app.unmount();
  }
}

test("V3-PER06 (Mapbox): com o teto da linha em 8, as 12 paradas continuam no traco em [lng, lat]; dinheiro e fontes nao mudam com o teto", async () => {
  const deliveries = run12();
  const full = await drawWith(700, deliveries);
  const capped = await drawWith(8, deliveries);
  assert.ok(full.line.length > 8, "controle: sem teto baixo a linha e cheia");
  const found = stopIndices(capped.line, deliveries, "lnglat");
  assert.deepEqual(
    found.filter((index) => index < 0),
    [],
    `${found.filter((index) => index < 0).length} de ${STOPS} paradas sumiram do traco do Mapbox`,
  );
  assert.deepEqual(capped.line[0], [ORIGIN.lng, ORIGIN.lat], "a loja saiu do traco");
  // Convencao: nenhuma parada aparece com os eixos trocados.
  assert.deepEqual(
    stopIndices(capped.line, deliveries, "latlng").filter((index) => index >= 0),
    [],
    "o traco do Mapbox tem ponto em [lat, lng]",
  );
  // A selecionada vai a detalhe cheio (so o teto): as paradas continuam.
  const selected = await drawWith(8, deliveries, "d-5");
  assert.deepEqual(
    stopIndices(selected.line, deliveries, "lnglat").filter((index) => index < 0),
    [],
    "a corrida selecionada perdeu parada",
  );
  // O desenho e dominio proprio: o teto nao muda dinheiro, zonas nem as
  // propriedades das fontes (nenhuma leva valor, taxa ou distancia).
  assert.deepEqual(capped.money, full.money);
  assert.ok(capped.money.some((text) => text.includes("R$ 3111")), "o balao mostra o valor");
  assert.deepEqual(capped.zoneProperties, full.zoneProperties);
  assert.deepEqual(capped.properties, full.properties);
  for (const keys of capped.properties) {
    assert.deepEqual(
      keys.filter((key) => /cents|fee|distance|meters|price|pay/i.test(key)),
      [],
      "a fonte de rotas carrega dinheiro ou distancia",
    );
  }
});

test("V3-PER06 (Leaflet): o mesmo teto, as 12 paradas na polilinha da corrida em [lat, lng], sem troca de eixo", async () => {
  const L = createRequire(import.meta.url)("leaflet");
  // O divIcon do Leaflet pergunta `html instanceof Element` no global.
  globalThis.Element ??= window.Element;
  // Os pinos leves vao para um <canvas>; o jsdom nao desenha.
  window.HTMLCanvasElement.prototype.getContext = () =>
    new Proxy({}, { get: () => () => ({ width: 0 }), set: () => true });
  window.matchMedia = () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  const maps = [];
  const originalInitialize = L.Map.prototype.initialize;
  L.Map.prototype.initialize = function (...args) {
    maps.push(this);
    return originalInitialize.apply(this, args);
  };
  const { LeafletDeliveryMap } = loadComponent(
    "components/delivery/LeafletDeliveryMap.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "./geo-sim": { ...geoSim, RUN_LINE_MAX_POINTS: 8 },
    },
  );
  const deliveries = run12();
  const props = engineProps(deliveries);
  const app = await mount(LeafletDeliveryMap, {
    data: {
      origin: { ...ORIGIN, name: "Loja", addressLabel: null },
      deliveryConfig: { zones: props.zones, maxKm: props.maxKm },
      deliveries,
      couriers: props.couriers,
      runs: props.runs,
    },
    courierColor: props.courierColor,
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
    frame: FRAME,
  });
  try {
    await flush();
    assert.equal(maps.length, 1, "o Leaflet nao montou");
    const casings = [];
    maps[0].eachLayer((layer) => {
      if (layer.options?.className === "rd-live-route-casing") casings.push(layer);
    });
    assert.equal(casings.length, 1, "uma linha por corrida");
    const line = casings[0].getLatLngs().map((point) => [point.lat, point.lng]);
    const found = stopIndices(line, deliveries, "latlng");
    assert.deepEqual(
      found.filter((index) => index < 0),
      [],
      `${found.filter((index) => index < 0).length} de ${STOPS} paradas sumiram da polilinha do Leaflet`,
    );
    assert.deepEqual(line[0], [ORIGIN.lat, ORIGIN.lng], "a loja saiu da polilinha");
    assert.deepEqual(
      stopIndices(line, deliveries, "lnglat").filter((index) => index >= 0),
      [],
      "a polilinha do Leaflet tem ponto em [lng, lat]",
    );
  } finally {
    await app.unmount();
    L.Map.prototype.initialize = originalInitialize;
  }
});
