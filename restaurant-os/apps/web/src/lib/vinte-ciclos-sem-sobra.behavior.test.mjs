import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  loadCentralWithEngines,
  text,
} from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V3-PER05 — 20 CICLOS DE ABRIR E FECHAR, COM TROCA DE MOTOR
 * (Entregas V3, incremento 7; roteiro §19.3: "20 ciclos de
 * montar/desmontar/abrir inspetor").
 *
 * A Central de verdade, com os dois motores de verdade, num documento so
 * (`central-engines-harness.mjs`). Cada ciclo:
 *  1. monta a Central; o Mapbox (SDK dublado) nasce e carrega o estilo;
 *  2. abre a aba "Na rua", abre o inspetor de uma corrida e fecha;
 *  3. nos ciclos pares, TROCA DE MOTOR: o contexto WebGL morre tres vezes
 *     sem voltar (o motor recria o Map duas vezes e desiste na terceira), o
 *     Leaflet assume, e "Tentar mapa completo" traz o Mapbox de volta;
 *  4. desmonta.
 * Depois de cada desmontagem conta-se o que sobrou no documento: listeners
 * por tipo (janela e documento), listeners de `matchMedia`, timers e
 * intervalos da janela, quadros pedidos, `ResizeObserver` e
 * `MutationObserver` vivos, `Worker` criados, nos no `body` e no `head`,
 * Maps do Mapbox vivos (cada um e um contexto WebGL), mapas do Leaflet vivos
 * e `<canvas>` no documento. O primeiro ciclo fixa a linha de base do que o
 * framework registra uma vez por documento (o `selectionchange` do React);
 * dos outros dezenove, nada pode crescer.
 */
const { openSession } = await loadCentralWithEngines();

const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();

test("V3-PER05: 20 ciclos (montar, inspetor, troca de motor, desmontar) — nada sobra no documento", async (t) => {
  const session = await openSession(t, {
    snapshot: {
      ...filterSnapshotForRequest(
        generateDeliverySnapshot("pequeno", 3, { now: NOW }),
        false,
      ),
      mapboxToken: "pk.fixture-token",
    },
  });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  // O mesmo Leaflet que o motor importa (o CJS e um so no processo); so
  // depois da janela existir, porque ele le `window` na carga.
  const L = createRequire(import.meta.url)("leaflet");
  const leaflet = { created: 0, removed: 0 };
  const initialize = L.Map.prototype.initialize;
  const removeMap = L.Map.prototype.remove;
  L.Map.prototype.initialize = function (...args) {
    leaflet.created += 1;
    return initialize.apply(this, args);
  };
  L.Map.prototype.remove = function (...args) {
    leaflet.removed += 1;
    return removeMap.apply(this, args);
  };
  const consoleError = console.error;
  console.error = () => {};
  t.after(() => {
    L.Map.prototype.initialize = initialize;
    L.Map.prototype.remove = removeMap;
    console.error = consoleError;
  });

  /** O Map vivo mais novo, com o estilo carregado. */
  async function liveMapboxReady(label) {
    await session.until(
      () => fake.aliveMaps().length === 1,
      `${label}: o Map do Mapbox`,
    );
    const map = fake.aliveMaps()[0];
    await session.React.act(async () => map.fire("style.load"));
    await session.flush();
    return map;
  }

  let baseline = null;
  const cycles = [];
  for (let cycle = 1; cycle <= 20; cycle += 1) {
    const view = await session.mount({ permissions: PERMISSIONS });
    await liveMapboxReady(`ciclo ${cycle}`);

    // O inspetor: abre por uma corrida na rua e fecha.
    await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
    await session.until(
      () => session.$(".rd-run-card .rd-run-more"),
      `ciclo ${cycle}: o cartao de corrida`,
    );
    await session.click(session.$(".rd-run-card .rd-run-more"));
    await session.until(
      () => session.$("#rd-inspector .rd-inspector-close"),
      `ciclo ${cycle}: o inspetor`,
    );
    await session.click(session.$("#rd-inspector .rd-inspector-close"));
    await session.until(
      () => !session.$("#rd-inspector"),
      `ciclo ${cycle}: o inspetor fechou`,
    );

    if (cycle % 2 === 0) {
      // TROCA DE MOTOR: tres contextos perdidos sem volta.
      for (let loss = 1; loss <= 3; loss += 1) {
        const map = fake.aliveMaps()[0];
        await session.React.act(async () => map.fire("webglcontextlost"));
        const graces = await session.fireTimers(
          (entry) => entry.kind === "timeout" && entry.delay === 6_000,
        );
        assert.equal(graces, 1, `ciclo ${cycle}: prazo de carencia ${loss}`);
        if (loss < 3) await liveMapboxReady(`ciclo ${cycle}, recriado ${loss}`);
      }
      await session.until(
        () => session.$(".rd-leaflet-map"),
        `ciclo ${cycle}: o Leaflet assumiu`,
      );
      assert.equal(fake.aliveMaps().length, 0, `ciclo ${cycle}: Map vivo depois da desistencia`);
      const retry = [
        ...(session.$(".rd-map-degraded")?.querySelectorAll("button") ?? []),
      ].find((button) => text(button) === "Tentar mapa completo");
      await session.click(retry);
      await liveMapboxReady(`ciclo ${cycle}, de volta ao completo`);
      assert.equal(Boolean(session.$(".rd-leaflet-map")), false);
    }

    await view.unmount();
    const residue = session.residue();
    const state = {
      ...residue,
      mapboxAlive: fake.aliveMaps().length,
      markersAlive: fake.aliveMarkers().length,
      stageChildren: stage.childElementCount,
      leafletAlive: leaflet.created - leaflet.removed,
      canvases: session.document.getElementsByTagName("canvas").length,
      rootChildren: session.document.getElementById("root").childElementCount,
    };
    cycles.push({ cycle, ...state });
    assert.equal(state.mapboxAlive, 0, `ciclo ${cycle}: Map do Mapbox vivo (contexto WebGL)`);
    assert.equal(state.markersAlive, 0, `ciclo ${cycle}: marcadores na tela`);
    assert.equal(state.stageChildren, 0, `ciclo ${cycle}: nos de marcador orfaos`);
    assert.equal(state.leafletAlive, 0, `ciclo ${cycle}: mapa do Leaflet vivo`);
    assert.equal(state.canvases, 0, `ciclo ${cycle}: canvas no documento`);
    assert.equal(state.rootChildren, 0, `ciclo ${cycle}: DOM orfao na raiz`);
    assert.deepEqual(state.timers, [], `ciclo ${cycle}: timers da janela pendentes`);
    assert.equal(state.frames, 0, `ciclo ${cycle}: quadros pendentes`);
    assert.equal(state.resizeObservers, 0, `ciclo ${cycle}: ResizeObserver vivo`);
    assert.equal(state.mutationObservers, 0, `ciclo ${cycle}: MutationObserver vivo`);
    assert.equal(state.workers, 0, `ciclo ${cycle}: Worker criado`);
    assert.equal(state.media, 0, `ciclo ${cycle}: listener de matchMedia`);
    if (baseline === null) baseline = state;
    assert.deepEqual(
      state.listeners,
      baseline.listeners,
      `ciclo ${cycle}: listeners da janela/documento cresceram`,
    );
    assert.equal(state.bodyNodes, baseline.bodyNodes, `ciclo ${cycle}: nos no body`);
    assert.equal(state.headNodes, baseline.headNodes, `ciclo ${cycle}: nos no head`);
  }
  assert.equal(
    fake.created.length,
    50,
    "20 montagens + 10 trocas com 2 recriacoes cada + 10 voltas ao completo",
  );
  assert.equal(leaflet.created, 10, "um Leaflet por troca");
  console.log(
    `[V3-PER05] ${JSON.stringify({
      mapboxMaps: fake.created.length,
      leafletMaps: leaflet.created,
      baselineListeners: baseline.listeners,
      last: cycles.at(-1),
    })}`,
  );
});
