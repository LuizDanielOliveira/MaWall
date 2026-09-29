import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-M12 — O INSPETOR ABRE E FECHA SEM ROUBAR O GESTO (Entregas V3,
 * incremento 7).
 *
 * O "sem resize por quadro" ja esta provado (`map-engine-lifecycle`,
 * `leaflet-inspector-resize`, e V2-P21 na Central). Faltava o gesto. Abrir ou
 * fechar o inspetor muda a moldura util do mapa (`frame`), e com uma parada
 * selecionada o motor reavalia a camera: se o pino nao cabe no espaco util,
 * `panTo`/`fitBounds` — e o que se quer quando ninguem esta mexendo no mapa.
 * Com o operador ARRASTANDO (o SDK marca o gesto com `originalEvent`), a
 * mesma reavaliacao puxava a camera por baixo do dedo: medido em 172dd0d8,
 * duas aberturas e dois fechamentos durante um arraste davam quatro `panTo`.
 *
 * O que se prova, na Central de verdade com o motor Mapbox:
 *  - CONTROLE: sem gesto, abrir o inspetor reenquadra (o caminho existe);
 *  - com um arraste em curso, abrir e fechar o inspetor nao manda comando de
 *    camera nenhum nem `resize`; e o fim do arraste nao reencena nada (a
 *    vista que o operador escolheu fica);
 *  - uma animacao do PROPRIO painel em curso (sem `originalEvent`) nao e
 *    gesto: o reenquadramento continua (M08, uma animacao por vez).
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];

test("V2-M12: com o operador arrastando o mapa, abrir e fechar o inspetor nao move a camera nem redimensiona; sem gesto, reenquadra", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const session = await openSession(t, {
    snapshot: {
      ...filterSnapshotForRequest(
        generateDeliverySnapshot("operacao", 11, { now: new Date(T0).toISOString() }),
        false,
      ),
      mapboxToken: "pk.fixture-token",
    },
  });
  session.mediaState.reducedMotion = false;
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
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  let moving = false;
  map.isMoving = () => moving;
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
  await session.until(() => session.$(".rd-run-card [data-stop-id]"), "a linha da corrida");
  // Uma parada selecionada: e ela que a moldura nova reenquadra.
  await session.click(session.$(".rd-run-card [data-stop-id]"));

  const cameraSince = (from) => map.camera.slice(from).map(([name]) => name);
  const openClose = async () => {
    await session.click(session.$(".rd-run-card .rd-run-more"));
    await session.until(() => session.$("#rd-inspector .rd-inspector-close"), "o inspetor");
    await session.flush();
    await session.click(session.$("#rd-inspector .rd-inspector-close"));
    await session.until(() => !session.$("#rd-inspector"), "o inspetor fechou");
  };
  const camera = async (type, gesture) =>
    session.React.act(async () =>
      map.fire(type, gesture ? { type, originalEvent: { type: "pointermove" } } : { type }),
    );

  // CONTROLE: sem gesto, a moldura nova reenquadra a parada.
  let from = map.camera.length;
  await openClose();
  const idle = cameraSince(from);
  assert.ok(idle.length > 0, "sem gesto, o inspetor nao reenquadrou (o caminho sumiu)");

  // O ARRASTE: dois abrir/fechar com o dedo no mapa.
  moving = true;
  await camera("dragstart", true);
  await camera("movestart", true);
  from = map.camera.length;
  const resizes = map.resizes;
  await openClose();
  await openClose();
  const duringGesture = cameraSince(from);
  moving = false;
  from = map.camera.length;
  await camera("moveend", true);
  await camera("idle", false);
  await session.flush();
  const afterGesture = cameraSince(from);

  // A animacao do PROPRIO painel nao e gesto.
  moving = true;
  await camera("movestart", false);
  from = map.camera.length;
  await openClose();
  const duringOwnAnimation = cameraSince(from);
  moving = false;
  await camera("moveend", false);
  await camera("idle", false);

  console.log(
    `[V2-M12] ${JSON.stringify({ idle, duringGesture, afterGesture, duringOwnAnimation, resizes: map.resizes - resizes })}`,
  );
  assert.deepEqual(duringGesture, [], "o inspetor puxou a camera por baixo do dedo");
  assert.equal(map.resizes - resizes, 0, "resize durante o arraste");
  assert.deepEqual(afterGesture, [], "o fim do arraste reencenou a camera");
  assert.ok(duringOwnAnimation.length > 0, "a animacao do painel foi tratada como gesto");
});

/*
 * O MESMO NO LEAFLET (o mapa simples, sem WebGL). O gesto dele e o arraste
 * (`dragstart`/`dragend` do mapa, disparados so pela mao). Para a moldura
 * nova importar, o arraste leva o pino da parada selecionada para a borda
 * direita — onde o inspetor abre. Medido em 172dd0d8: sem gesto, abrir
 * reenquadra (`panTo`); com o arraste em curso, o mesmo `panTo`.
 */
test("V2-M12 (Leaflet): com o operador arrastando, abrir e fechar o inspetor nao move a camera; sem gesto, reenquadra", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const session = await openSession(t, {
    snapshot: {
      ...filterSnapshotForRequest(
        generateDeliverySnapshot("operacao", 11, { now: new Date(T0).toISOString() }),
        false,
      ),
      mapboxToken: "pk.fixture-token",
    },
  });
  const realNow = Date.now;
  Date.now = () => T0;
  t.after(() => {
    Date.now = realNow;
  });
  const fake = createFakeMapboxGl({ failOn: "construct" });
  session.window.mapboxgl = fake.gl;
  const L = createRequire(import.meta.url)("leaflet");
  const maps = [];
  const calls = [];
  const originals = {};
  const initialize = L.Map.prototype.initialize;
  L.Map.prototype.initialize = function (...args) {
    maps.push(this);
    return initialize.apply(this, args);
  };
  for (const name of ["panTo", "setView", "fitBounds", "flyTo", "flyToBounds", "panBy"]) {
    originals[name] = L.Map.prototype[name];
    L.Map.prototype[name] = function (...args) {
      calls.push(name);
      return originals[name].apply(this, args);
    };
  }
  t.after(() => {
    L.Map.prototype.initialize = initialize;
    for (const [name, fn] of Object.entries(originals)) L.Map.prototype[name] = fn;
  });
  const consoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = consoleError;
  });
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => session.$(".rd-leaflet-map"), "o Leaflet");
  await session.flush();
  const map = maps.at(-1);
  await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
  await session.until(() => session.$(".rd-run-card [data-stop-id]"), "a linha da corrida");
  const stopButton = session.$(".rd-run-card [data-stop-id]");
  const stopId = stopButton.getAttribute("data-stop-id");
  const stop = session.session.snapshot.deliveries.find((delivery) => delivery.id === stopId);
  await session.click(stopButton);
  const openClose = async () => {
    await session.click(session.$(".rd-run-card .rd-run-more"));
    await session.until(() => session.$("#rd-inspector .rd-inspector-close"), "o inspetor");
    await session.flush();
    await session.click(session.$("#rd-inspector .rd-inspector-close"));
    await session.until(() => !session.$("#rd-inspector"), "o inspetor fechou");
  };
  // O arraste leva o pino para a borda direita, onde o inspetor abre.
  const pinToRightEdge = async () => {
    const size = map.getSize();
    const point = map.latLngToContainerPoint([stop.lat, stop.lng]);
    await session.React.act(async () =>
      originals.panBy.call(map, [point.x - (size.x - 40), 0], { animate: false }),
    );
  };
  // CONTROLE: sem gesto, o pino debaixo do inspetor e reenquadrado.
  await pinToRightEdge();
  let from = calls.length;
  await openClose();
  const idle = calls.slice(from);
  // O ARRASTE em curso: o pino volta para a borda e o inspetor abre e fecha.
  await session.React.act(async () => map.fire("dragstart"));
  await pinToRightEdge();
  from = calls.length;
  await openClose();
  await openClose();
  const during = calls.slice(from);
  from = calls.length;
  await session.React.act(async () => map.fire("dragend"));
  await session.flush();
  const after = calls.slice(from);
  console.log(`[V2-M12 Leaflet] ${JSON.stringify({ idle, during, after })}`);
  assert.ok(idle.includes("panTo"), "sem gesto, o inspetor nao reenquadrou (o caminho sumiu)");
  assert.deepEqual(during, [], "o inspetor puxou a camera por baixo do dedo");
  assert.deepEqual(after, [], "o fim do arraste reencenou a camera");
});
