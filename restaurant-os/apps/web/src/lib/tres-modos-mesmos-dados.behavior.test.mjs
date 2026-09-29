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
 * V2-P27 — AUTOMATICO, COMPLETO E LEVE: OS MESMOS COMANDOS E OS MESMOS DADOS
 * (Entregas V3, incremento 7).
 *
 * A histerese e o corte visual do modo leve ja estao provados
 * (`map-quality`, H2.6). O que faltava NESTE SHA: afirmar que o modo e so
 * apresentacao. A Central de verdade com o motor Mapbox de verdade e montada
 * tres vezes, uma por preferencia (`rd-map-quality`), com o mesmo
 * instantaneo e o relogio parado. Em cada uma se colhe:
 *  - a doca inteira nas tres abas (Saidas, Na rua, Recolher): o texto (com
 *    todo dinheiro, contagem e endereco) e cada botao com o estado dele;
 *  - o que o motor desenhou: os pinos ricos e leves, a colecao de rotas
 *    (geometria e propriedades) e as motos.
 * As tres colheitas tem de ser identicas; so o atributo do modo muda.
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
  "delivery.cancel",
];

test("V2-P27: os tres modos do mapa mostram a mesma doca, os mesmos comandos e o mesmo desenho", async (t) => {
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

  async function harvest(mode) {
    session.window.localStorage.setItem("rd-map-quality", mode);
    const view = await session.mount({ permissions: PERMISSIONS });
    await session.until(() => fake.aliveMaps().length === 1, `${mode}: o Map`);
    const map = fake.aliveMaps()[0];
    await session.React.act(async () => map.fire("style.load"));
    await session.flush();
    await session.fireTimers((entry) => entry.kind === "timeout");
    // Dentro da Central o modo e escrito na raiz da pagina (`mapBusyTarget`).
    const host = session.$(".rd-page");
    const dock = {};
    for (const tone of ["pending", "dispatched", "collect"]) {
      await session.click(session.$(`.rd-tab[data-tone="${tone}"]`));
      await session.flush();
      const panel = session.$(".rd-panel");
      dock[tone] = {
        text: text(panel),
        buttons: [...panel.querySelectorAll("button")].map(
          (button) =>
            `${text(button) || button.getAttribute("aria-label")}|${button.disabled ? "off" : "on"}`,
        ),
      };
    }
    const markers = fake
      .aliveMarkers()
      .map((marker) => marker.element.getAttribute("aria-label") ?? marker.element.className)
      .sort();
    const routes = map.getSource("rd-routes-base").data.features.map((feature) => ({
      coordinates: feature.geometry.coordinates,
      properties: feature.properties,
    }));
    const light = (map.getSource("rd-pins-light")?.data.features ?? [])
      .map((feature) => feature.properties.id)
      .sort();
    const quality = host?.getAttribute("data-map-quality");
    await view.unmount();
    return { quality, dock, draw: { markers, routes, light } };
  }

  const auto = await harvest("auto");
  const full = await harvest("full");
  const lite = await harvest("lite");
  // O modo chegou ao motor (a unica diferenca permitida).
  assert.equal(full.quality, "full");
  assert.equal(lite.quality, "lite");
  // A doca: o mesmo texto e os mesmos comandos, nas tres abas.
  for (const tone of ["pending", "dispatched", "collect"]) {
    assert.ok(auto.dock[tone].buttons.length > 0, `${tone}: sem comandos na doca`);
    assert.deepEqual(full.dock[tone], auto.dock[tone], `${tone}: completo difere do automatico`);
    assert.deepEqual(lite.dock[tone], auto.dock[tone], `${tone}: leve difere do automatico`);
  }
  // O desenho: os mesmos pinos, rotas e motos.
  assert.ok(auto.draw.routes.length > 0 && auto.draw.markers.length > 0);
  assert.deepEqual(full.draw, auto.draw, "o desenho do completo difere");
  assert.deepEqual(lite.draw, auto.draw, "o desenho do leve difere");
  console.log(
    `[V2-P27] ${JSON.stringify({
      modes: [auto.quality, full.quality, lite.quality],
      buttons: Object.fromEntries(
        Object.entries(auto.dock).map(([tone, value]) => [tone, value.buttons.length]),
      ),
      markers: auto.draw.markers.length,
      routes: auto.draw.routes.length,
      light: auto.draw.light.length,
    })}`,
  );
});
