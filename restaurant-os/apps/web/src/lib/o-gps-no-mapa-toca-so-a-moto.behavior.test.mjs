import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { createVertexCounter } from "./testing/counted-geometry.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { ownerElementOf, spyDomWrites } from "./testing/dom-writes.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V3-PER02 NO MOTOR — UMA RODADA DE GPS TOCA SO AS MOTOS AO VIVO
 * (Entregas V3, incremento 7).
 *
 * Do lado do cache, a batida ja nao refaz o instantaneo (ver
 * `a-rajada-de-gps-nao-refaz-o-mapa.behavior`): o que chega ao motor e um
 * `couriers[]` novo, com as MESMAS `deliveries`/`runs`. Aqui se conta o que o
 * motor Mapbox de verdade (sobre o SDK dublado de `fake-mapbox-gl.mjs`) faz
 * com isso:
 *  - vertices de rota e do alcance lidos (as linhas sao `Proxy` que contam
 *    leitura de indice — hash, `JSON.stringify` e simplificacao leem assim);
 *  - `setData` nas fontes (rotas, pinos, zonas, alcance) e `new Map`;
 *  - os NOS DO DOM escritos (`dom-writes.mjs`): cada um tem de estar dentro do
 *    marcador ao vivo de um entregador que andou.
 *
 * Perfil "operacao" da fixture (60 paradas, 15 entregadores), zonas e o
 * alcance (isochrone) ligados: e a tela mais cheia de geometria que o motor
 * desenha.
 */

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
const stage = document.createElement("div");
stage.className = "fake-map-stage";
document.body.append(stage);

const fake = createFakeMapboxGl({ stage });
const translate = { useTranslation: () => ({ t: (key) => key }) };
const { MapboxDeliveryMap } = loadComponent(
  "components/delivery/MapboxDeliveryMap.tsx",
  {
    "react-i18next": translate,
    "../../ui/formatters": { formatCurrency: (value) => String(value) },
    "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => fake.gl },
  },
);

// ---- fixture ------------------------------------------------------------------
// O relogio da fixture e o de agora: as posicoes nascem frescas.
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
const SNAPSHOT = filterSnapshotForRequest(
  generateDeliverySnapshot("operacao", 7, { now: NOW }),
  false,
);
const vertices = createVertexCounter();
const deliveries = SNAPSHOT.deliveries.map((delivery) => ({
  ...delivery,
  routeGeometry: vertices.line(delivery.routeGeometry),
  returnGeometry: vertices.line(delivery.returnGeometry),
}));
/** Tres contornos de alcance (10/20/30 min), 256 vertices cada, contados. */
const reachability = [30, 20, 10].map((minutes) => {
  const ring = [];
  for (let i = 0; i <= 256; i += 1) {
    const angle = (i / 256) * 2 * Math.PI;
    const radius = minutes * 0.002;
    ring.push([
      SNAPSHOT.origin.lng + radius * Math.cos(angle),
      SNAPSHOT.origin.lat + radius * Math.sin(angle),
    ]);
  }
  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [vertices.line(ring)] },
    properties: { contour: minutes },
  };
});
const courierColor = new Map(
  SNAPSHOT.couriers.map((courier, index) => [
    courier.id,
    `hsl(${(index * 37) % 360} 60% 45%)`,
  ]),
);
const withGps = SNAPSHOT.couriers.filter((courier) => courier.position);
// A moldura da Central e estavel (`useMapFrame` so troca com layout novo).
const FRAME = Object.freeze({ top: 80, right: 16, bottom: 120, left: 380 });

function props(couriers) {
  return {
    token: "pk.fixture",
    origin: SNAPSHOT.origin,
    zones: SNAPSHOT.deliveryConfig.zones,
    maxKm: SNAPSHOT.deliveryConfig.maxKm,
    deliveries,
    runs: SNAPSHOT.runs,
    couriers,
    courierColor,
    selectedId: null,
    onSelect() {},
    showDelivered: false,
    showZones: true,
    previewGeometry: null,
    simRoute: null,
    planningActive: false,
    mapKind: "operational",
    perspective: "flat",
    clockOffsetMs: 0,
    simSpeed: 1,
    reduceMotion: true,
    frame: FRAME,
    onFail() {
      assert.fail("o motor desistiu sem motivo");
    },
    reachability,
  };
}

/** Uma rodada: cada entregador com GPS anda ~30 m e bate de novo. */
function round(n) {
  const at = new Date(Date.parse(NOW) + n * 5_000).toISOString();
  return SNAPSHOT.couriers.map((courier) =>
    courier.position
      ? {
          ...courier,
          position: {
            lat: courier.position.lat + n * 0.0002,
            lng: courier.position.lng + n * 0.0002,
          },
          lastPositionAt: at,
          lastSeenAt: at,
        }
      : courier,
  );
}

test("V3-PER02 (motor): 3 rodadas de GPS de 15 entregadores — zero vertice lido, zero setData, um Map, e o DOM escrito e so o das motos ao vivo", async (context) => {
  assert.ok(withGps.length >= 3, `a fixture precisa de GPS (${withGps.length})`);
  // GPS e passagem do tempo sao eventos diferentes. O laco legitimo das
  // motos simuladas roda a cada segundo mesmo com movimento reduzido; sob
  // carga ele atravessava a terceira rodada e contaminava o censo de GPS.
  // O relogio de parede fica fixo nesta fase; abaixo o avancamos de proposito
  // para verificar que a simulacao segue funcionando, sem desligar o laco.
  let wallNow = Date.parse(NOW);
  context.mock.method(Date, "now", () => wallNow);
  const app = await mount(MapboxDeliveryMap, props(SNAPSHOT.couriers));
  const spy = spyDomWrites(window);
  try {
    await flush();
    const map = fake.created.at(-1);
    assert.ok(map, "o Map nao nasceu");
    await act(async () => map.fire("style.load"));
    await flush();
    await flush();
    const sourceWrites = () =>
      [...map.setDataCalls.values()].reduce((sum, count) => sum + count, 0);
    assert.ok(map.getSource("rd-routes-base"), "a fonte de rotas existe");
    assert.ok(vertices.reads > 0, "a primeira escrita le a geometria (controle)");

    const counters = [];
    for (let n = 1; n <= 3; n += 1) {
      vertices.reset();
      spy.reset();
      const writesBefore = sourceWrites();
      const addsBefore = map.sourceAdds;
      await app.render(props(round(n)));
      await flush();
      const liveRoots = fake
        .aliveMarkers()
        .filter((marker) => marker.element.querySelector(".rd-veh.is-live"))
        .map((marker) => marker.element);
      const outside = [...spy.touched]
        .map((node) => ownerElementOf(node, window) ?? node)
        .filter(
          (element) =>
            !liveRoots.some(
              (root) => root === element || root.contains?.(element),
            ),
        );
      counters.push({
        round: n,
        vertexReads: vertices.reads,
        setData: sourceWrites() - writesBefore,
        sourceAdds: map.sourceAdds - addsBefore,
        domWrites: spy.writes,
        nodesTouched: spy.touched.size,
        outsideLive: outside.length,
        outsideKinds: outside.map((element) => element.className),
        live: liveRoots.length,
      });
    }
    // O registro vai para o relatorio do incremento 7 (performance.md).
    console.log(`[V3-PER02 motor] ${JSON.stringify(counters)}`);
    for (const entry of counters) {
      assert.equal(entry.vertexReads, 0, `rodada ${entry.round}: ${entry.vertexReads} vertices lidos`);
      assert.equal(entry.setData, 0, `rodada ${entry.round}: ${entry.setData} setData`);
      assert.equal(entry.sourceAdds, 0, `rodada ${entry.round}: fonte nova`);
      assert.equal(
        entry.outsideLive,
        0,
        `rodada ${entry.round}: ${entry.outsideLive} nos escritos fora das motos ao vivo`,
      );
      assert.ok(entry.live >= withGps.length, "cada entregador com GPS tem a moto ao vivo");
    }
    assert.equal(fake.created.length, 1, "o GPS criou outro Map");
    assert.equal(map.removed, false);

    // Controle positivo: o mesmo laco deve mover as motos simuladas quando
    // o tempo avanca, independentemente de uma nova rodada de GPS.
    const simulated = fake.aliveMarkers().filter((marker) =>
      marker.element.querySelector(".rd-veh:not(.is-live)"),
    );
    assert.ok(simulated.length > 0, "a fixture tem motos simuladas");
    const positionsBefore = simulated.reduce(
      (sum, marker) => sum + marker.history.length,
      0,
    );
    wallNow += 10_000;
    await act(async () => {
      await new Promise((done) => setTimeout(done, 1_050));
    });
    assert.ok(
      simulated.reduce((sum, marker) => sum + marker.history.length, 0) >
        positionsBefore,
      "o relogio avanca a simulacao sem um evento de GPS",
    );

    // A assinatura do alcance pela identidade nao cega o motor: um contorno
    // NOVO (o servidor recalculou) reescreve a fonte uma vez, e so ela.
    const reachWrites = () => map.setDataCalls.get("rd-reach") ?? 0;
    const before = reachWrites();
    const routesBefore = map.setDataCalls.get("rd-routes-base") ?? 0;
    const recalculated = reachability.map((feature, index) =>
      index === 1
        ? {
            ...feature,
            geometry: {
              type: "Polygon",
              coordinates: [feature.geometry.coordinates[0].slice(0, 200)],
            },
          }
        : feature,
    );
    await app.render({ ...props(round(3)), reachability: recalculated });
    await flush();
    assert.equal(reachWrites(), before + 1, "o contorno novo nao chegou ao mapa");
    assert.equal(map.setDataCalls.get("rd-routes-base") ?? 0, routesBefore);
    await app.render({ ...props(round(3)), reachability: recalculated });
    await flush();
    assert.equal(reachWrites(), before + 1, "o mesmo contorno reescreveu a fonte");
  } finally {
    spy.restore();
    await app.unmount();
  }
});
