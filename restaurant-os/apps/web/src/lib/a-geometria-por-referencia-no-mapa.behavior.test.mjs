import assert from "node:assert/strict";
import test from "node:test";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { toGeometryRefs } from "./testing/geometry-refs.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-P23 — A CENTRAL DE VERDADE COM A GEOMETRIA POR REFERENCIA (Entregas V3).
 *
 * `o-instantaneo-por-referencia` prova o leitor sozinho; aqui e a pagina: o
 * `RoutesDeliveries.tsx` real com o motor Mapbox real (SDK dublado que conta)
 * contra um servidor que fala o modo por referencia (`geometryRefs`). A MESMA
 * rua, no MESMO instante congelado, e montada duas vezes — servidor antigo
 * (instantaneo inteiro) e servidor novo (por referencia) — e o que o motor
 * recebe tem de ser o mesmo: cada fonte do mapa com os mesmos dados, os
 * mesmos marcadores, a mesma doca. Depois, tres releituras da mesma rua por
 * referencia: tres GET do instantaneo, nenhum de geometria, nenhuma fonte
 * reescrita.
 */
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const T0 = Math.floor(Date.now() / 1000) * 1000;
const { openSession } = await loadCentralWithEngines();

function snapshot() {
  return {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 11, {
        now: new Date(T0).toISOString(),
      }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
}

/** Monta a Central na rua de `snapshot()` e devolve o que o motor desenhou. */
async function drawn(t, geometryRefs) {
  const session = await openSession(t, { snapshot: snapshot(), geometryRefs });
  const realNow = Date.now;
  Date.now = () => T0;
  t.after(() => {
    Date.now = realNow;
  });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  const view = await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.fireTimers((entry) => entry.kind === "timeout");
  await session.flush();
  const sources = Object.fromEntries(
    [...map.sources].map(([id, source]) => [
      id,
      String(JSON.stringify(source.data)),
    ]),
  );
  const markers = fake
    .aliveMarkers()
    .map((marker) => `${JSON.stringify(marker.coords)} ${marker.element.className}`)
    .sort();
  const dock = session
    .$$(".rd-panel .rd-row")
    .map((row) => row.textContent)
    .join("\n");
  return { session, view, map, fake, sources, markers, dock };
}

let legacy = null;

test("V2-P23: servidor antigo (instantaneo inteiro) — a referencia do desenho", async (t) => {
  const d = await drawn(t, false);
  const gets = d.session.requests.filter((r) => r.method === "GET");
  assert.ok(
    gets.every((r) => r.path !== "/delivery/map-geometry"),
    "servidor antigo nao tem map-geometry",
  );
  legacy = { sources: d.sources, markers: d.markers, dock: d.dock };
  console.log(
    `[V2-P23] fontes: ${JSON.stringify(Object.fromEntries(Object.entries(legacy.sources).map(([id, data]) => [id, data.length])))}; marcadores ${legacy.markers.length}; doca ${legacy.dock.length} caracteres`,
  );
  // O desenho tem as pernas (as rotas das corridas passam de 10 mil
  // caracteres de coordenadas), marcadores e cartoes: a comparacao abaixo
  // nao e entre dois vazios.
  assert.ok(
    Object.values(legacy.sources).some((data) => data.length > 10_000),
    "nenhuma fonte com as pernas",
  );
  assert.ok(legacy.markers.length > 0);
  assert.ok(legacy.dock.length > 0);
});

test("V2-P23: por referencia, o motor e a doca recebem o mesmo; tres releituras nao pedem geometria nem reescrevem fonte", async (t) => {
  assert.ok(legacy, "a referencia do desenho nao rodou");
  const d = await drawn(t, true);
  const snapshots = () =>
    d.session.requests.filter(
      (r) => r.method === "GET" && r.path === "/delivery/map-snapshot",
    );
  const geometry = () =>
    d.session.requests.filter(
      (r) => r.method === "GET" && r.path === "/delivery/map-geometry",
    );
  // A abertura: o instantaneo por referencia e as pernas, uma vez.
  assert.ok(snapshots().every((r) => r.search.includes("geometry=ref")));
  const refs = Object.keys(toGeometryRefs(snapshot()).lines);
  assert.equal(
    new Set(
      geometry().flatMap((r) =>
        new URLSearchParams(r.search).get("refs").split(","),
      ),
    ).size,
    refs.length,
  );
  // O MESMO desenho: cada fonte, cada marcador, a doca.
  assert.deepEqual(Object.keys(d.sources).sort(), Object.keys(legacy.sources).sort());
  for (const [id, data] of Object.entries(legacy.sources))
    assert.equal(d.sources[id], data, `fonte ${id} diferente`);
  assert.deepEqual(d.markers, legacy.markers);
  assert.equal(d.dock, legacy.dock);

  // Tres releituras da mesma rua.
  d.session.holdTimers();
  t.after(() => d.session.releaseTimers());
  const readsBefore = snapshots().length;
  const geometryBefore = geometry().length;
  const writesBefore = [...d.map.setDataCalls.values()].reduce((a, b) => a + b, 0);
  for (let i = 0; i < 3; i += 1) {
    await d.session.React.act(async () =>
      d.view.client.invalidateQueries({ queryKey: ["delivery", "map-snapshot"] }),
    );
    await d.session.flush();
  }
  await d.session.flush();
  const writes = [...d.map.setDataCalls.values()].reduce((a, b) => a + b, 0);
  console.log(
    `[V2-P23] releituras: ${JSON.stringify({
      snapshot: snapshots().length - readsBefore,
      geometria: geometry().length - geometryBefore,
      setData: writes - writesBefore,
      maps: d.fake.created.length,
    })}`,
  );
  assert.equal(snapshots().length - readsBefore, 3);
  assert.equal(geometry().length - geometryBefore, 0);
  assert.equal(writes - writesBefore, 0);
  assert.equal(d.fake.created.length, 1);
});
