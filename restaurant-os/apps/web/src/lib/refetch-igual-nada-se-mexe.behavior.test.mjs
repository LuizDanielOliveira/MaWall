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
import { ownerElementOf, spyDomWrites } from "./testing/dom-writes.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-M01 — REFETCH SEM MUDANCA: NADA REENTRA, NADA PISCA, NADA TOCA
 * (Entregas V3, incremento 7).
 *
 * `map-engine-lifecycle` (H2.1) e `delivery-preview-highlight` ja provam que
 * o Map nao e recriado e as rotas nao sao reescritas. Faltava, montado: o
 * "sem ping" (ate aqui so por regex), o cartao da doca que nao reentra e o
 * contador que nao pisca. A Central de verdade com o motor Mapbox, movimento
 * COMPLETO (sob movimento reduzido o anel nem existe: o teste seria vazio),
 * relogio parado e os timers da janela segurados — tres releituras do MESMO
 * instantaneo:
 *  - cada uma sai de verdade (tres GET a mais);
 *  - nenhuma classe de movimento posta (anel da origem, queda de pino, moto
 *    andando, chegada);
 *  - os cartoes da doca sao os MESMOS nos (nao remontaram: nada reentra), e
 *    nenhum no da doca, das abas (contadores) ou do mapa e escrito;
 *  - nenhuma fonte do mapa reescrita e nenhum marcador trocado.
 * O CONTROLE: um instantaneo com uma corrida nova toca o anel e escreve —
 * o que a medida acima nao viu nao foi por cegueira.
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const MOTION = ["is-moving", "is-arrived-burst", "is-dispatch-ping", "is-new"];

test("V2-M01: tres releituras do mesmo instantaneo — nenhum anel, nenhum cartao reentra, nenhum contador pisca, o mapa intocado; o controle com corrida nova toca", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const full = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 11, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  const late = full.runs.find((run) => run.phase === "ON_ROUTE");
  const before = {
    ...full,
    runs: full.runs.filter((run) => run.id !== late.id),
    deliveries: full.deliveries.filter((delivery) => delivery.runId !== late.id),
  };
  const session = await openSession(t, { snapshot: before });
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
  const view = await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.fireTimers((entry) => entry.kind === "timeout");
  await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
  // Daqui em diante o tempo nao anda: o laco das motos e o tique esperam.
  session.holdTimers();
  t.after(() => session.releaseTimers());

  const added = [];
  const observer = new session.window.MutationObserver((records) => {
    for (const record of records) {
      const old = new Set(String(record.oldValue ?? "").split(/\s+/));
      for (const name of record.target.classList)
        if (!old.has(name) && MOTION.includes(name)) added.push(name);
    }
  });
  observer.observe(session.document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
    attributeOldValue: true,
  });
  t.after(() => observer.disconnect());

  const cards = () => session.$$(".rd-panel .rd-row");
  const counters = () =>
    session.$$(".rd-tab").map((tab) => `${tab.getAttribute("data-tone")}:${text(tab)}`);
  const cardsBefore = cards();
  const countersBefore = counters();
  const markersBefore = fake.aliveMarkers();
  const sourceWrites = () =>
    [...map.setDataCalls.values()].reduce((sum, count) => sum + count, 0);
  const sourcesBefore = sourceWrites();
  const reads = () =>
    session.requests.filter(
      (request) => request.method === "GET" && request.path === "/delivery/map-snapshot",
    ).length;
  const readsBefore = reads();
  assert.ok(cardsBefore.length > 0, "a doca tem cartoes");

  const spy = spyDomWrites(session.window);
  t.after(() => spy.restore());
  for (let i = 0; i < 3; i += 1) {
    await session.React.act(async () =>
      view.client.invalidateQueries({ queryKey: ["delivery", "map-snapshot"] }),
    );
    await session.flush();
  }
  await session.flush();
  spy.pause();
  const region = (node) => {
    const owner = ownerElementOf(node, session.window);
    if (owner?.closest?.(".fake-map-stage, .rd-mbx-host")) return "mapa";
    if (owner?.closest?.(".rd-tabs")) return "abas";
    if (owner?.closest?.(".rd-panel")) return "doca";
    return owner ? `${owner.tagName}.${owner.className}` : "solto";
  };
  const written = [...spy.touched].map(region);
  console.log(
    `[V2-M01] ${JSON.stringify({
      reads: reads() - readsBefore,
      writes: spy.writes,
      regions: [...new Set(written)],
      what: spy.log.map(([node, what]) => {
        const owner = ownerElementOf(node, session.window);
        return `${owner?.tagName}[${owner?.getAttribute("type") ?? ""}|${owner?.getAttribute("aria-label") ?? owner?.getAttribute("name") ?? ""}].${what}`;
      }),
      motion: added,
      cards: cardsBefore.length,
    })}`,
  );
  assert.equal(reads() - readsBefore, 3, "as releituras nao sairam");
  assert.deepEqual(added, [], "classe de movimento numa releitura igual (ping)");
  assert.equal(
    cards().length === cardsBefore.length &&
      cards().every((card, index) => card === cardsBefore[index]),
    true,
    "um cartao da doca remontou (reentrou)",
  );
  assert.deepEqual(counters(), countersBefore, "um contador mudou");
  assert.deepEqual(
    written.filter((where) => where === "doca" || where === "abas" || where === "mapa"),
    [],
    "a releitura igual escreveu na doca, nas abas ou no mapa",
  );
  assert.equal(sourceWrites(), sourcesBefore, "fonte do mapa reescrita");
  assert.equal(fake.created.length, 1, "o Map foi recriado");
  assert.equal(
    fake.aliveMarkers().length === markersBefore.length &&
      fake.aliveMarkers().every((marker) => markersBefore.includes(marker)),
    true,
    "marcador trocado numa releitura igual",
  );

  // CONTROLE: uma corrida nova na rua toca o anel da origem e escreve.
  spy.reset();
  spy.resume();
  session.session.snapshot = full;
  await session.React.act(async () =>
    view.client.invalidateQueries({ queryKey: ["delivery", "map-snapshot"] }),
  );
  await session.flush();
  await session.flush();
  spy.pause();
  assert.ok(added.includes("is-dispatch-ping"), "o controle nao tocou o anel");
  assert.ok(spy.writes > 0, "o controle nao escreveu nada");
  assert.ok(sourceWrites() > sourcesBefore, "o controle nao reescreveu as rotas");
});
