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
 * V2-M07 — MOVIMENTO REDUZIDO: AS MESMAS ACOES E OS MESMOS DADOS, SEM VOO NEM
 * ENFEITE (Entregas V3, incremento 7).
 *
 * As pecas ja estavam provadas uma a uma (`map-animation`, `courier-gps-motion`,
 * `delivery-map-camera`, `motion-language-contract`). Faltava o MAPA MONTADO
 * sob a preferencia e a comparacao com o movimento completo. Aqui a Central de
 * verdade com o motor Mapbox de verdade roda DUAS vezes o mesmo roteiro, uma
 * com `prefers-reduced-motion: reduce` e outra sem, relogio de mentira:
 *  1. monta e enquadra;
 *  2. chega uma corrida nova na rua (pinos novos, veiculo novo);
 *  3. o operador seleciona uma entrega (camera);
 *  4. quarenta passos do laco, 30 s cada (motos andam e chegam);
 *  5. colhe a doca nas tres abas e o que o motor desenhou.
 * A colheita e IDENTICA nos dois modos (texto, comandos, pinos, rotas, motos
 * na mesma posicao). Sob movimento reduzido: toda camera sem duracao, nenhuma
 * classe de movimento posta pelo JS (queda do pino, anel da origem, moto
 * andando, chegada — a "primeira tranca" que a folha cita) e o tracejado da
 * rota parado. O modo completo e o controle: ali a camera anima, a moto anda,
 * a origem acende o anel e a chegada toca, entao a medida enxerga a
 * diferenca.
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
const MOTION = ["is-moving", "is-arrived-burst", "is-dispatch-ping", "is-new"];
const LOOP_DELAYS = new Set([125, 250, 1_000]);

test("V2-M07: o mesmo roteiro com e sem movimento reduzido — mesma doca, mesmo desenho; reduzido sem voo, sem classe de movimento e sem tracejado andando", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const full = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 11, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  // A corrida que chega DEPOIS do enquadramento: sai do primeiro instantaneo.
  const late = full.runs.find((run) => run.phase === "ON_ROUTE");
  assert.ok(late, "a fixture tem corrida na rua");
  const before = {
    ...full,
    runs: full.runs.filter((run) => run.id !== late.id),
    deliveries: full.deliveries.filter((delivery) => delivery.runId !== late.id),
  };
  const session = await openSession(t, { snapshot: before });
  let now = T0;
  const realNow = Date.now;
  Date.now = () => now;
  t.after(() => {
    Date.now = realNow;
  });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;

  // Cada classe de movimento que o JS poe num elemento, no documento inteiro.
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

  async function script(reduced) {
    session.mediaState.reducedMotion = reduced;
    session.session.snapshot = before;
    now = T0;
    added.length = 0;
    const view = await session.mount({ permissions: PERMISSIONS });
    await session.until(() => fake.aliveMaps().length === 1, "o Map");
    const map = fake.aliveMaps()[0];
    await session.React.act(async () => map.fire("style.load"));
    await session.flush();
    const cameraFrom = map.camera.length;
    const paintsFrom = map.paints.length;

    // 2. Uma corrida nova chega na rua.
    session.session.snapshot = full;
    await session.React.act(async () =>
      view.client.invalidateQueries({ queryKey: ["delivery", "map-snapshot"] }),
    );
    await session.flush();
    // 3. O operador seleciona uma entrega.
    await session.click(session.$("[data-delivery-id]"));
    // 4. Quarenta passos do laco, 30 s cada.
    let steps = 0;
    for (let i = 0; i < 40; i += 1) {
      now += 30_000;
      steps += await session.fireTimers(
        (entry) => entry.kind === "timeout" && LOOP_DELAYS.has(entry.delay),
      );
    }
    // O tique do relogio da doca e um intervalo de tempo REAL: disparado
    // agora, ele le o relogio de mentira e a doca fica no mesmo "agora" nos
    // dois modos. Registros do observador ainda na fila entram na conta.
    await session.fireTimers((entry) => entry.kind === "interval");
    await session.flush();
    const motion = [...new Set(added)].sort();
    const camera = map.camera
      .slice(cameraFrom)
      .map(([name, options]) => ({
        name,
        duration: options?.duration ?? null,
        animate: options?.animate ?? null,
      }));
    const dash = map.paints
      .slice(paintsFrom)
      .filter(([, name]) => name === "line-dasharray")
      .map(([, , value]) => JSON.stringify(value));

    // 5. A colheita: a doca nas tres abas e o desenho.
    const dock = {};
    for (const tone of ["pending", "dispatched", "collect"]) {
      await session.click(session.$(`.rd-tab[data-tone="${tone}"]`));
      const panel = session.$(".rd-panel");
      dock[tone] = {
        text: text(panel),
        buttons: [...panel.querySelectorAll("button")].map(
          (button) =>
            `${text(button) || button.getAttribute("aria-label")}|${button.disabled ? "off" : "on"}`,
        ),
      };
    }
    // Sem as classes de movimento (comparadas a parte): no jsdom nenhum
    // `animationend` chega, e o anel da origem ficaria na classe para sempre.
    const still = (element) =>
      [...element.classList].filter((name) => !MOTION.includes(name)).join(" ");
    const markers = fake
      .aliveMarkers()
      .map(
        (marker) =>
          `${marker.element.getAttribute("aria-label") ?? still(marker.element)}@${marker.coords.join(",")}`,
      )
      .sort();
    const routes = map.getSource("rd-routes-base").data.features.map((feature) => ({
      coordinates: feature.geometry.coordinates,
      properties: feature.properties,
    }));
    await view.unmount();
    return { steps, motion, camera, dash, dock, draw: { markers, routes } };
  }

  const reduced = await script(true);
  const complete = await script(false);
  console.log(
    `[V2-M07] ${JSON.stringify({
      reduced: { steps: reduced.steps, motion: reduced.motion, camera: reduced.camera, dash: new Set(reduced.dash).size },
      complete: { steps: complete.steps, motion: complete.motion, camera: complete.camera, dash: new Set(complete.dash).size },
      markers: reduced.draw.markers.length,
      routes: reduced.draw.routes.length,
    })}`,
  );

  // AS MESMAS ACOES E OS MESMOS DADOS.
  for (const tone of ["pending", "dispatched", "collect"]) {
    assert.ok(reduced.dock[tone].buttons.length > 0, `${tone}: sem comandos`);
    assert.deepEqual(reduced.dock[tone], complete.dock[tone], `${tone}: a doca difere`);
  }
  assert.ok(reduced.draw.markers.length > 0 && reduced.draw.routes.length > 0);
  assert.deepEqual(reduced.draw, complete.draw, "o desenho difere entre os modos");

  // REDUZIDO: sem voo, sem classe de movimento, tracejado parado.
  assert.ok(reduced.camera.length > 0, "nenhum comando de camera no roteiro");
  for (const command of reduced.camera)
    assert.ok(
      command.name === "jumpTo" || (command.duration === 0 && command.animate === false),
      `camera animada sob movimento reduzido: ${JSON.stringify(command)}`,
    );
  assert.deepEqual(reduced.motion, [], "classe de movimento sob movimento reduzido");
  assert.ok(new Set(reduced.dash).size <= 1, "o tracejado andou sob movimento reduzido");
  assert.ok(reduced.steps > 0, "o laco nao andou sob movimento reduzido");

  // CONTROLE: o modo completo anima — a medida enxerga a diferenca.
  assert.ok(
    complete.camera.some((command) => command.duration > 0 && command.animate !== false),
    "o modo completo nao animou a camera",
  );
  // A queda do pino novo (`is-new`) so toca em pino rico visivel; os desta
  // corrida podem nascer leves (GL), entao ela nao entra no controle.
  for (const name of ["is-moving", "is-dispatch-ping", "is-arrived-burst"])
    assert.ok(complete.motion.includes(name), `o modo completo nao pos ${name}`);
  assert.ok(new Set(complete.dash).size > 1, "o tracejado nao andou no modo completo");
});
