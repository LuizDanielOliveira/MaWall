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
 * V3-PER08 — O MAPA COMPLETO REALMENTE INDISPONIVEL (Entregas V3,
 * incremento 7; roteiro §18.5).
 *
 * "Mapa indisponivel preserva a central textual e comandos validos"; o
 * fallback "nao entra em ciclo e nada confirma sucesso falso". A Central de
 * verdade, com o motor Mapbox de verdade e o carregador de verdade
 * (`central-engines-harness.mjs`), em tres jeitos de o mapa completo nao
 * existir:
 *  - WebGL indisponivel: o SDK carrega e `new mapboxgl.Map` lanca (e o que o
 *    GL JS faz sem contexto: "Failed to initialize WebGL");
 *  - o `<script>` do SDK falha (erro de rede/CDN);
 *  - o `<script>` fica pendurado (proxy que aceita e nao responde): o prazo
 *    de 10 s do motor desiste.
 * O chunk do motor fora do ar ja tem prova propria
 * (`sem-mapa-a-central-continua.behavior`, P40); os dois motores fora, em
 * `sem-nenhum-mapa-a-central-continua.behavior`.
 *
 * Em todos: o Leaflet assume UMA vez com o selo "Mapa simplificado", a fila e
 * os comandos continuam, nada volta ao Mapbox sozinho (o tempo passa e
 * nenhuma tentativa nova sai), e "Tentar mapa completo" faz UMA tentativa.
 */
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
function snapshot() {
  return {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("pequeno", 3, { now: NOW }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
}

const { openSession } = await loadCentralWithEngines();

/** O estado do lugar do mapa, como o operador o ve. */
function mapState(session) {
  const degraded = session.$(".rd-map-degraded");
  return {
    leaflet: Boolean(session.$(".rd-leaflet-map")),
    mapbox: Boolean(session.$(".rd-mbx-host")),
    unavailable: Boolean(session.$('[data-map-unavailable="true"]')),
    degraded: degraded ? text(degraded) : null,
    queue: session.$$(".rd-page [data-delivery-id]").length,
  };
}

async function untilLeaflet(session, label) {
  await session.until(() => session.$(".rd-leaflet-map"), label);
  await session.flush();
}

function retryButton(session) {
  return [...(session.$(".rd-map-degraded")?.querySelectorAll("button") ?? [])].find(
    (button) => text(button) === "Tentar mapa completo",
  );
}

test("V3-PER08: WebGL indisponivel — o Leaflet assume uma vez, a fila continua, nada volta sozinho e tentar de novo e UMA tentativa", async (t) => {
  const session = await openSession(t, { snapshot: snapshot() });
  const fake = createFakeMapboxGl({ failOn: "construct" });
  session.window.mapboxgl = fake.gl;
  const consoleError = console.error;
  const reported = [];
  console.error = (...args) => reported.push(args);
  t.after(() => {
    console.error = consoleError;
  });
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.state.constructs > 0, "o motor tentou criar o Map");
  await session.flush();
  const first = mapState(session);
  assert.equal(
    first.unavailable,
    false,
    "sem WebGL a Central mostrou 'Mapa indisponivel' em vez do mapa simples",
  );
  await untilLeaflet(session, "o Leaflet assumir sem WebGL");
  const state = mapState(session);
  assert.equal(state.leaflet, true);
  assert.equal(state.mapbox, false, "o motor completo ficou montado");
  assert.match(state.degraded ?? "", /Mapa simplificado/);
  assert.ok(state.queue > 0, "a fila sumiu com o mapa");
  assert.equal(fake.state.constructs, 1);

  // O tempo passa (todos os prazos pendentes disparam): nada volta ao Mapbox.
  for (let round = 0; round < 5; round += 1)
    await session.fireTimers((entry) => entry.kind === "timeout");
  assert.equal(fake.state.constructs, 1, "o Mapbox foi tentado de novo sozinho");
  assert.equal(mapState(session).leaflet, true);

  // "Tentar mapa completo": UMA tentativa, falha, o simples volta.
  await session.click(retryButton(session));
  await session.until(() => fake.state.constructs === 2, "a segunda tentativa");
  await untilLeaflet(session, "o Leaflet de volta depois da segunda falha");
  for (let round = 0; round < 5; round += 1)
    await session.fireTimers((entry) => entry.kind === "timeout");
  assert.equal(fake.state.constructs, 2, "tentar de novo virou laco");
  const after = mapState(session);
  assert.equal(after.unavailable, false);
  assert.match(after.degraded ?? "", /Mapa simplificado/, "o selo sumiu sem o mapa completo");
  assert.ok(after.queue > 0);
});

test("V3-PER08: o script do SDK falha ou fica pendurado — o Leaflet assume, o prazo desiste uma vez e nenhum script novo sai sozinho", async (t) => {
  const session = await openSession(t, { snapshot: snapshot() });
  delete session.window.mapboxgl;
  const sdkScripts = () =>
    session.$$('script[src*="mapbox-gl"]').length;
  let injected = 0;
  const observer = new session.window.MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes)
        if (node.nodeName === "SCRIPT" && /mapbox-gl/.test(node.src)) injected += 1;
  });
  observer.observe(session.document.head, { childList: true });
  t.after(() => observer.disconnect());

  // 1) ERRO do script: o carregador rejeita, o motor desiste, o Leaflet assume.
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => sdkScripts() === 1, "o script do SDK");
  await session.React.act(async () =>
    session
      .$('script[src*="mapbox-gl"]')
      .dispatchEvent(new session.window.Event("error")),
  );
  await untilLeaflet(session, "o Leaflet depois do erro do script");
  assert.equal(sdkScripts(), 0, "o script que falhou ficou no documento");
  assert.match(mapState(session).degraded ?? "", /Mapa simplificado/);
  assert.ok(mapState(session).queue > 0);

  // 2) PENDURADO: "Tentar mapa completo" injeta UM script novo, que nunca
  // responde. O prazo de 10 s do motor desiste; o Leaflet volta.
  await session.click(retryButton(session));
  await session.until(() => sdkScripts() === 1, "o segundo script");
  assert.equal(injected, 2);
  const deadlines = await session.fireTimers(
    (entry) => entry.kind === "timeout" && entry.delay === 10_000,
  );
  assert.equal(deadlines, 1, "um prazo do script armado");
  await untilLeaflet(session, "o Leaflet depois do prazo");
  // O tempo passa: nenhum script novo, nenhum Mapbox montado.
  for (let round = 0; round < 5; round += 1)
    await session.fireTimers((entry) => entry.kind === "timeout");
  assert.equal(injected, 2, "o motor voltou a pedir o SDK sozinho");
  assert.equal(mapState(session).mapbox, false);
  assert.ok(mapState(session).queue > 0);
});
