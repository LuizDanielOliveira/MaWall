import assert from "node:assert/strict";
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
 * V2-P21 — ABRIR O INSPETOR REPETIDAMENTE, A PARTE FUNCIONAL (Entregas V3,
 * incremento 7).
 *
 * "Sem tempestade de resize, layout thrashing ou tela branca." A tempestade
 * de resize ja esta provada (M12: `map-engine-lifecycle`,
 * `leaflet-inspector-resize`). Aqui, na Central de verdade com o motor
 * Mapbox de verdade, cinco aberturas e fechamentos do inspetor de uma
 * corrida:
 *  - SEM TELA BRANCA: a partir da segunda abertura (o chunk ja chegou), o
 *    inspetor nasce com o conteudo da corrida NO MESMO commit do toque —
 *    nenhum quadro vazio nem esqueleto; o mapa segue montado (um Map so, o
 *    host na tela) e nenhum `resize` do motor;
 *  - LEITURAS DE LAYOUT: as leituras que forcam layout (`getBoundingClientRect`,
 *    `offset*`, `client*`, `scroll*`) por abertura sao contadas; a conta nao
 *    cresce de um ciclo para o outro (nenhum observador acumulado relendo o
 *    layout). O custo de cada leitura so o navegador mede — fica para o bench
 *    `--scenarios=inspetor`.
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];

test("V2-P21: cinco aberturas do inspetor — conteudo no mesmo commit do toque, o mapa intocado e as leituras de layout sem crescer", async (t) => {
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
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
  await session.until(() => session.$(".rd-run-card .rd-run-more"), "o cartao de corrida");

  // As leituras que forcam layout, contadas no prototipo da janela.
  let reads = 0;
  const win = session.window;
  const restore = [];
  const countGetter = (proto, name) => {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (!descriptor?.get) return;
    Object.defineProperty(proto, name, {
      ...descriptor,
      get() {
        reads += 1;
        return descriptor.get.call(this);
      },
    });
    restore.push(() => Object.defineProperty(proto, name, descriptor));
  };
  for (const name of ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft"])
    countGetter(win.HTMLElement.prototype, name);
  for (const name of ["clientWidth", "clientHeight", "scrollTop", "scrollHeight", "scrollWidth"])
    countGetter(win.HTMLElement.prototype, name) ?? countGetter(win.Element.prototype, name);
  const rect = win.Element.prototype.getBoundingClientRect;
  win.Element.prototype.getBoundingClientRect = function (...args) {
    reads += 1;
    return rect.apply(this, args);
  };
  restore.push(() => {
    win.Element.prototype.getBoundingClientRect = rect;
  });
  t.after(() => restore.forEach((undo) => undo()));

  const cycles = [];
  for (let cycle = 1; cycle <= 5; cycle += 1) {
    const button = session.$(".rd-run-card .rd-run-more");
    const runId = button.closest("[data-run-id]").getAttribute("data-run-id");
    reads = 0;
    // O toque, num commit so (sem esperar rede nem timer).
    session.React.act(() => button.click());
    const sameCommit = session.$("#rd-inspector");
    const content = sameCommit ? text(sameCommit) : "";
    if (cycle === 1)
      await session.until(() => session.$("#rd-inspector .rd-inspector-close"), "o inspetor");
    await session.flush();
    const openReads = reads;
    reads = 0;
    await session.click(session.$("#rd-inspector .rd-inspector-close"));
    await session.until(() => !session.$("#rd-inspector"), "o inspetor fechou");
    cycles.push({
      cycle,
      runId,
      inSameCommit: Boolean(sameCommit && content.length > 0),
      openReads,
      closeReads: reads,
      maps: fake.created.length,
      resizes: map.resizes,
      host: Boolean(session.$(".rd-mbx-host")),
    });
  }
  console.log(`[V2-P21] ${JSON.stringify(cycles)}`);
  for (const entry of cycles) {
    assert.equal(entry.maps, 1, `ciclo ${entry.cycle}: o Map foi recriado`);
    assert.equal(entry.resizes, 0, `ciclo ${entry.cycle}: o canvas foi redimensionado`);
    assert.ok(entry.host, `ciclo ${entry.cycle}: o mapa saiu da tela`);
    if (entry.cycle > 1)
      assert.ok(entry.inSameCommit, `ciclo ${entry.cycle}: o inspetor abriu vazio (tela branca)`);
  }
  // As leituras de layout nao crescem de um ciclo para o outro.
  const steady = cycles.slice(1);
  for (const entry of steady) {
    assert.equal(entry.openReads, steady[0].openReads, `ciclo ${entry.cycle}: leituras ao abrir cresceram`);
    assert.equal(entry.closeReads, steady[0].closeReads, `ciclo ${entry.cycle}: leituras ao fechar cresceram`);
  }
});
