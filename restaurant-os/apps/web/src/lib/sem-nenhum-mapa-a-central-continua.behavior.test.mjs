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
 * V3-PER08 — NENHUM DOS DOIS MAPAS (Entregas V3, incremento 7).
 *
 * O mapa completo desiste (o `<script>` do SDK falha, ou nao ha WebGL — ver
 * `sem-mapa-completo-o-simples-assume.behavior`) e o chunk do Leaflet tambem
 * esta fora do ar (o modulo lanca ao avaliar, como o chunk bloqueado da
 * captura "mapa indisponivel"). A Central textual continua: a fila, as
 * contagens e os comandos. O lugar do mapa diz que ele esta indisponivel —
 * e so isso: nada na tela pode afirmar que um mapa simplificado esta no ar.
 * "Tentar carregar o mapa" nao vira laco, e a segunda falha oferece
 * recarregar sem recarregar sozinha.
 */
const { openSession } = await loadCentralWithEngines({
  stubs: {
    "/components/delivery/LeafletDeliveryMap.tsx":
      "globalThis.__leafletChunkAttempts = (globalThis.__leafletChunkAttempts ?? 0) + 1; throw new Error('chunk do mapa simples fora do ar');",
  },
});

const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();

async function openCentral(t) {
  const session = await openSession(t, {
    snapshot: {
      ...filterSnapshotForRequest(
        generateDeliverySnapshot("pequeno", 3, { now: NOW }),
        false,
      ),
      mapboxToken: "pk.fixture-token",
    },
  });
  const consoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = consoleError;
  });
  return session;
}

/** O que o operador ve sem mapa nenhum — e o que nao pode ver. */
async function assertTextualCentral(session, mapboxAttempts) {
  await session.until(
    () => session.$('[data-map-unavailable="true"] [role="alert"]'),
    "o lugar do mapa dizer que ele esta indisponivel",
  );
  const unavailable = session.$('[data-map-unavailable="true"] [role="alert"]');
  assert.match(text(unavailable), /Mapa indisponível agora/);
  // A Central textual continua: fila, contagens e o comando da fila.
  assert.ok(
    session.$$(".rd-page [data-delivery-id]").length > 0,
    "a fila sumiu sem os mapas",
  );
  assert.ok(session.$(".rd-tab"), "as abas de contagem sumiram");
  // NADA AFIRMA UM MAPA QUE NAO ESTA NA TELA. (Os elementos viram texto ou
  // booleano antes do `assert`: o diff de um no do jsdom percorre a janela.)
  assert.equal(
    text(session.$(".rd-map-degraded")),
    "",
    "a tela anuncia o mapa simplificado sem mapa nenhum",
  );
  assert.equal(Boolean(session.$(".rd-leaflet-map")), false);
  assert.equal(Boolean(session.$(".rd-mbx-host")), false);

  // Tentar de novo: uma tentativa, sem laco; a segunda falha oferece
  // recarregar (sem recarregar sozinha).
  const attempts = globalThis.__leafletChunkAttempts;
  const retry = [...unavailable.querySelectorAll("button")].find(
    (button) => text(button) === "Tentar carregar o mapa",
  );
  assert.ok(retry, "sem 'Tentar carregar o mapa'");
  await session.click(retry);
  for (let round = 0; round < 5; round += 1)
    await session.fireTimers((entry) => entry.kind === "timeout");
  const still = session.$('[data-map-unavailable="true"] [role="alert"]');
  assert.ok(still, "o aviso sumiu sem mapa");
  assert.ok(
    [...still.querySelectorAll("button")].some(
      (button) => text(button) === "Recarregar a tela",
    ),
  );
  assert.ok(
    globalThis.__leafletChunkAttempts <= attempts + 1,
    "tentar de novo virou laco de importacao",
  );
  assert.equal(mapboxAttempts(), 1, "o Mapbox voltou sozinho");
  assert.equal(text(session.$(".rd-map-degraded")), "");
  assert.ok(session.$$(".rd-page [data-delivery-id]").length > 0);
}

test("V3-PER08: o script do SDK falha e o chunk do Leaflet tambem — a Central textual segue e nada anuncia o mapa simplificado", async (t) => {
  const session = await openCentral(t);
  delete session.window.mapboxgl;
  let scripts = 0;
  const observer = new session.window.MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes)
        if (node.nodeName === "SCRIPT" && /mapbox-gl/.test(node.src)) scripts += 1;
  });
  observer.observe(session.document.head, { childList: true });
  t.after(() => observer.disconnect());
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => scripts === 1, "o script do SDK");
  await session.React.act(async () =>
    session
      .$('script[src*="mapbox-gl"]')
      .dispatchEvent(new session.window.Event("error")),
  );
  await session.flush();
  await assertTextualCentral(session, () => scripts);
});

test("V3-PER08: sem WebGL e sem o chunk do Leaflet — o mesmo", async (t) => {
  const session = await openCentral(t);
  const fake = createFakeMapboxGl({ failOn: "construct" });
  session.window.mapboxgl = fake.gl;
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.state.constructs > 0, "a tentativa do Map");
  await session.flush();
  await assertTextualCentral(session, () => fake.state.constructs);
});
