import assert from "node:assert/strict";
import test from "node:test";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-P39 — A TELEMETRIA DO MAPA, A PARTE FUNCIONAL (Entregas V3,
 * incremento 7).
 *
 * "Buffer limitado, sem log por frame e sem PII; overhead medido." O buffer
 * limitado e o desligado sem custo ja estao provados (`map-diagnostics`); o
 * overhead ligado x desligado e medida de tempo (bench da doca com a maquina
 * ociosa). O que faltava e o que se prova aqui, com o diagnostico LIGADO
 * (`data-map-diag="on"`) na Central de verdade com o motor Mapbox:
 *  - SEM PII: depois de montar, selecionar, reler com GPS novo e rodar o laco
 *    das motos, o objeto exposto em `window.__mawallMapDiag` (JSON inteiro)
 *    nao contem nome de cliente nem de entregador, endereco, bairro, telefone,
 *    placa ou codigo de pedido — so numeros e eventos de ciclo de vida;
 *  - SEM LOG POR QUADRO: vinte passos do laco (relogio falso, um segundo por
 *    passo) nao chamam `console` nenhuma vez, e nao anotam evento nenhum;
 *  - o buffer de eventos fica no limite.
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];

test("V2-P39: diagnostico ligado — nada de PII no objeto exposto, nenhum console e nenhum evento por quadro, buffer no limite", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 7, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  // Dado pessoal com cara de dado pessoal: e isto que nao pode vazar.
  snapshot.deliveries.forEach((delivery, index) => {
    delivery.customerName = `Maria Aparecida ${index} Souza`;
    delivery.addressLine = `Rua Doutor Arnaldo ${100 + index}, apto ${index}`;
    delivery.neighborhood = `Vila Mariana ${index}`;
    delivery.phone = `+55 11 9${String(8000_0000 + index)}`;
  });
  snapshot.couriers.forEach((courier, index) => {
    courier.name = `Joao Batista ${index} Lima`;
    courier.phone = `+55 11 9${String(7000_0000 + index)}`;
    courier.plate = `ABC${1000 + index}`;
  });
  const secrets = [
    ...snapshot.deliveries.flatMap((d) => [d.customerName, d.addressLine, d.neighborhood, d.phone, d.code]),
    ...snapshot.couriers.flatMap((c) => [c.name, c.phone, c.plate]),
    "Maria Aparecida",
    "Joao Batista",
    "Rua Doutor Arnaldo",
    "Vila Mariana",
  ].filter(Boolean);

  const session = await openSession(t, { snapshot });
  session.document.documentElement.dataset.mapDiag = "on";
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
  const view = await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();

  // Uso de verdade: selecionar, trocar de aba, reler com GPS novo.
  await session.click(session.$("[data-delivery-id]"));
  await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
  const moved = structuredClone(snapshot);
  // So um entregador ganha GPS: as motos simuladas dos outros seguem
  // andando, e e o laco delas que os vinte quadros abaixo exercitam.
  moved.couriers[0].position = { lat: -23.56, lng: -46.65 };
  moved.couriers[0].lastPositionAt = new Date(T0).toISOString();
  session.session.snapshot = moved;
  await session.React.act(async () =>
    view.client.invalidateQueries({ queryKey: ["delivery", "map-snapshot"] }),
  );
  await session.flush();

  const diag = session.window.__mawallMapDiag;
  assert.ok(diag, "o diagnostico ligado nao expos o objeto");
  assert.ok(diag.mapCreated >= 1 && diag.reconciles >= 1, "o diagnostico nao contou nada");

  // SEM LOG POR QUADRO: vinte passos do laco, um segundo cada.
  const calls = [];
  const originals = {};
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    originals[level] = console[level];
    console[level] = (...args) => calls.push([level, ...args]);
  }
  const eventsBefore = diag.events.length;
  const notesBefore = [...diag.events];
  let steps = 0;
  try {
    for (let frame = 0; frame < 20; frame += 1) {
      now += 1_000;
      steps += await session.fireTimers((entry) => entry.kind === "timeout");
    }
  } finally {
    for (const [level, original] of Object.entries(originals)) console[level] = original;
  }
  assert.ok(steps >= 20, `o laco nao andou (${steps} passos)`);
  assert.deepEqual(calls, [], "console chamado durante os quadros");
  assert.deepEqual(diag.events, notesBefore, "evento anotado por quadro");
  assert.equal(diag.events.length, eventsBefore);

  // SEM PII no objeto exposto.
  const exposed = JSON.stringify(diag);
  const leaked = secrets.filter((secret) => exposed.includes(String(secret)));
  assert.deepEqual(leaked, [], "o diagnostico expos dado pessoal");
  for (const [key, value] of Object.entries(diag)) {
    if (key === "events") continue;
    assert.ok(
      value === null || typeof value === "number" || value === "full" || value === "lite",
      `contador ${key} nao e numero: ${JSON.stringify(value)}`,
    );
  }
  assert.ok(diag.events.length <= 64, "o buffer passou do limite");
  console.log(
    `[V2-P39] ${JSON.stringify({ steps, consoleCalls: calls.length, events: diag.events.length, counters: Object.fromEntries(Object.entries(diag).filter(([key]) => key !== "events")) })}`,
  );
});
