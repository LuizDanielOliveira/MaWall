import assert from "node:assert/strict";
import test from "node:test";
import { installRenderCounter } from "./testing/render-counter.mjs";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { ownerElementOf, spyDomWrites } from "./testing/dom-writes.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-P08 — O TIQUE DO RELOGIO NAO RE-RENDERIZA A PAGINA NEM A FONTE DO MAPA
 * (Entregas V3, incremento 7).
 *
 * Ate aqui a prova era de fonte ("so as folhas assinam o relogio") e de
 * fonte cartografica (H2.1). Aqui se CONTA, com a Central de verdade e o
 * motor Mapbox de verdade: o relogio da tela (`live-clock.js`, um intervalo
 * de 1 s na janela) e batido a mao com o `Date.now` parado e empurrado um
 * minuto por vez, e o `render-counter.mjs` diz quais componentes executaram
 * o render em cada tique. A pagina (`RoutesDeliveries`) e o motor
 * (`MapboxDeliveryMap`) nao podem estar na lista; os textos que contam
 * minutos sim. Nenhuma fonte do mapa e reescrita, e o DOM escrito e so texto
 * dentro das linhas.
 */
const counter = installRenderCounter();
const { openSession } = await loadCentralWithEngines();

const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];

test("V2-P08: tres tiques de um minuto — zero render da pagina e do motor, zero setData; so as folhas do tempo", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const session = await openSession(t, {
    snapshot: {
      ...filterSnapshotForRequest(
        generateDeliverySnapshot("operacao", 11, {
          now: new Date(T0).toISOString(),
        }),
        false,
      ),
      mapboxToken: "pk.fixture-token",
    },
  });
  const realNow = Date.now;
  let now = T0;
  Date.now = () => now;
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
  await session.fireTimers((entry) => entry.kind === "timeout");

  const clocks = session
    .pendingTimers()
    .filter((entry) => entry.kind === "interval" && entry.delay === 1_000);
  assert.equal(clocks.length, 1, "um relogio por tela");
  const tick = clocks[0];
  const spy = spyDomWrites(session.window);
  t.after(() => spy.restore());
  const routesWrites = () => map.setDataCalls.get("rd-routes-base") ?? 0;

  // CONTROLE: o contador enxerga a pagina e o motor quando eles renderizam
  // de fato (a troca de aba re-renderiza a pagina; o esbuild pode sufixar o
  // nome, dai as expressoes).
  const PAGE = /^RoutesDeliveries\d*$/;
  const ENGINE = /^MapboxDeliveryMap\d*$/;
  counter.start();
  await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
  const control = [...counter.stop().keys()];
  assert.ok(control.some((name) => PAGE.test(name)), `controle sem a pagina: ${control}`);
  counter.start();
  await session.click(session.$('.rd-tab[data-tone="pending"]'));
  await session.click(session.$("[data-delivery-id]"));
  const selected = [...counter.stop().keys()];
  assert.ok(selected.some((name) => ENGINE.test(name)), `controle sem o motor: ${selected}`);
  await session.fireTimers((entry) => entry.kind === "timeout");

  const report = [];
  for (let minute = 1; minute <= 3; minute += 1) {
    now = T0 + minute * 60_000;
    const writesBefore = routesWrites();
    const setDataBefore = [...map.setDataCalls.values()].reduce((a, b) => a + b, 0);
    spy.reset();
    counter.start();
    await session.React.act(async () => tick.callback());
    await session.flush();
    const renders = counter.stop();
    const regions = new Map();
    for (const [node, what] of spy.log) {
      const element = ownerElementOf(node, session.window);
      const row = element?.closest?.("[data-delivery-id], [data-run-id], .rd-courier");
      const region = row
        ? `linha:${what}`
        : element?.closest?.(".fake-map-stage, .rd-mbx-host")
          ? `mapa:${what}`
          : `outro:${what}:${element?.className ?? node?.nodeName}`;
      regions.set(region, (regions.get(region) ?? 0) + 1);
    }
    report.push({
      minute,
      renders: Object.fromEntries(renders),
      routesSetData: routesWrites() - writesBefore,
      setData:
        [...map.setDataCalls.values()].reduce((a, b) => a + b, 0) - setDataBefore,
      dom: Object.fromEntries(regions),
    });
  }
  console.log(`[V2-P08] ${JSON.stringify(report)}`);
  for (const entry of report) {
    const names = Object.keys(entry.renders);
    assert.equal(names.some((name) => PAGE.test(name)), false, `minuto ${entry.minute}: a pagina renderizou no tique`);
    assert.equal(names.some((name) => ENGINE.test(name)), false, `minuto ${entry.minute}: o motor renderizou no tique`);
    assert.equal(entry.setData, 0, `minuto ${entry.minute}: fonte do mapa reescrita no tique`);
    assert.ok(
      Object.values(entry.renders).reduce((a, b) => a + b, 0) > 0,
      `minuto ${entry.minute}: nenhuma folha andou (o teste nao esta medindo nada)`,
    );
    // O mapa nao e tocado pelo tique. (As escritas que sobram sao as das
    // folhas: os minutos das linhas e, depois de 2 min sem instantaneo novo,
    // o aviso de dado parado da doca — `DockFreshness`, que tambem e folha.)
    for (const region of Object.keys(entry.dom))
      assert.doesNotMatch(region, /^mapa:/, `minuto ${entry.minute}: o tique escreveu no mapa (${region})`);

  }
});
