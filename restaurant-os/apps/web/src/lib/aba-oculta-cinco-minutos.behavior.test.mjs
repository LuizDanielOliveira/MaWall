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
 * V3-PER10 — A ABA OCULTA POR CINCO MINUTOS E VOLTA (Entregas V3,
 * incremento 7; roteiro §18.5 e §19.3; V2-P29 e M10).
 *
 * "Apos voltar, reconstruir estado vigente, nao executar cinco minutos de
 * frames atrasados." A Central de verdade com o motor Mapbox de verdade,
 * com RELOGIO FALSO: `Date.now` parado e empurrado a mao, os timers da
 * janela disparados a mao e o intervalo de releitura do TanStack
 * (`refetchInterval`, 30 s) capturado pelo `timeoutManager` dele e batido a
 * mao. Nada espera tempo de parede.
 *
 * O cenario: duas entregadoras com GPS fresco. A aba some por 5 min. Nesse
 * tempo Ana para de mandar posicao (o servidor passa a responder
 * `position: null` com o carimbo de 5 min atras) e Bia continua mandando.
 * O que se prova:
 *  - OCULTA: nenhuma releitura do instantaneo (dez batidas do intervalo de
 *    30 s = 5 min) e nenhum quadro escrito no mapa;
 *  - VOLTA: UMA releitura, na hora; o mapa vai direto ao agora (a M10 do
 *    motor ja prova o "um quadro" da moto simulada);
 *  - ORIGEM IDENTIFICADA: Ana volta como ESTIMATIVA (a moto simulada, sem
 *    "ao vivo", e a ficha diz "ultima posicao ha 5 min"); Bia como GPS (o
 *    marcador ao vivo no ponto novo e o anel da ficha).
 */
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const { openSession } = await loadCentralWithEngines();
const { timeoutManager } = await import("@tanstack/react-query");

// O intervalo de releitura do TanStack passa por aqui: os intervalos ficam
// guardados (o teste bate a mao); timeouts seguem os do Node.
const intervals = new Map();
let intervalSeq = 0;
timeoutManager.setTimeoutProvider({
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (id) => clearTimeout(id),
  setInterval: (callback, delay) => {
    intervalSeq += 1;
    intervals.set(intervalSeq, { callback, delay });
    return intervalSeq;
  },
  clearInterval: (id) => {
    intervals.delete(id);
  },
});

const T0 = Math.floor(Date.now() / 1000) * 1000;
const iso = (ms) => new Date(ms).toISOString();

function snapshotAt(nowMs, { anaReports }) {
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 3, { now: iso(T0) }),
      false,
    ),
    serverNow: iso(nowMs),
    mapboxToken: "pk.fixture-token",
  };
  // Duas entregadoras na rua; cada uma ganha nome e posicao conhecidos.
  const onRoad = [
    ...new Set(
      snapshot.runs
        .filter((run) => run.phase === "ON_ROUTE")
        .map((run) => run.courierId),
    ),
  ];
  assert.ok(onRoad.length >= 2, "a fixture precisa de duas corridas na rua");
  const [ana, bia] = onRoad;
  snapshot.couriers = snapshot.couriers.map((courier) => {
    if (courier.id === ana)
      return {
        ...courier,
        name: "Ana Souza",
        linkActive: true,
        lastSeenAt: iso(T0 - 10_000),
        lastPositionAt: iso(T0 - 10_000),
        position: anaReports ? { lat: -23.55, lng: -46.64 } : null,
      };
    if (courier.id === bia)
      return {
        ...courier,
        name: "Bia Lima",
        linkActive: true,
        lastSeenAt: iso(nowMs - 5_000),
        lastPositionAt: iso(nowMs - 5_000),
        position:
          nowMs === T0 ? { lat: -23.56, lng: -46.65 } : { lat: -23.57, lng: -46.66 },
      };
    return { ...courier, position: null, lastPositionAt: null };
  });
  return { snapshot, ana, bia };
}

test("V3-PER10: aba oculta 5 min — nenhuma releitura nem quadro escondido; na volta UMA releitura e a origem de cada posicao dita (GPS ou estimativa)", async (t) => {
  const start = snapshotAt(T0, { anaReports: true });
  const session = await openSession(t, { snapshot: start.snapshot });
  let visibility = "visible";
  Object.defineProperty(session.document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  Object.defineProperty(session.document, "hidden", {
    configurable: true,
    get: () => visibility === "hidden",
  });
  const setVisibility = async (state) => {
    visibility = state;
    await session.React.act(async () =>
      session.document.dispatchEvent(
        new session.window.Event("visibilitychange", { bubbles: true }),
      ),
    );
    await session.flush();
    await session.flush();
  };
  // Relogio falso.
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

  const snapshotReads = () =>
    session.requests.filter(
      (request) =>
        request.method === "GET" && request.path === "/delivery/map-snapshot",
    ).length;
  const fiche = (name) =>
    session.$$(".rd-courier").find((button) => text(button).includes(name));
  const liveMarker = (name) =>
    fake
      .aliveMarkers()
      .find(
        (marker) =>
          marker.element.querySelector(".rd-veh.is-live") &&
          (marker.element.getAttribute("aria-label") ?? "").includes(name),
      );
  // Antes: as duas com GPS fresco, as duas "ao vivo".
  assert.ok(liveMarker("Ana"), "Ana ao vivo antes de sumir");
  assert.ok(liveMarker("Bia"), "Bia ao vivo antes de sumir");
  assert.equal(fiche("Ana")?.hasAttribute("data-live"), true);
  const refetch = [...intervals.values()].find((entry) => entry.delay === 30_000);
  assert.ok(refetch, "o intervalo de releitura de 30 s do instantaneo");

  // Controle: com a aba visivel, uma batida do intervalo rele o instantaneo.
  const readsVisible = snapshotReads();
  await session.React.act(async () => refetch.callback());
  await session.until(
    () => snapshotReads() === readsVisible + 1,
    "a batida do intervalo com a aba visivel",
  );

  // A ABA SOME. O servidor segue: Ana para de mandar posicao, Bia continua.
  const readsBefore = snapshotReads();
  await setVisibility("hidden");
  const later = snapshotAt(T0 + 5 * 60_000, { anaReports: false });
  session.session.snapshot = later.snapshot;
  const spy = spyDomWrites(session.window);
  t.after(() => spy.restore());
  for (let tick = 1; tick <= 10; tick += 1) {
    now = T0 + tick * 30_000;
    await session.React.act(async () => refetch.callback());
    await session.fireTimers(() => true);
  }
  const mapWritesHidden = [...spy.touched].filter((node) =>
    ownerElementOf(node, session.window)?.closest?.(".fake-map-stage, .rd-mbx-host"),
  ).length;
  assert.equal(snapshotReads(), readsBefore, "a aba oculta releu o instantaneo");
  assert.equal(
    mapWritesHidden,
    0,
    `quadros escritos no mapa com a aba oculta: ${spy.log
      .filter(([node]) =>
        ownerElementOf(node, session.window)?.closest?.(
          ".fake-map-stage, .rd-mbx-host",
        ),
      )
      .map(
        ([node, operation]) =>
          `${operation}:${ownerElementOf(node, session.window)?.className}`,
      )
      .join(", ")}`,
  );
  assert.equal(session.pendingFrames(), 0, "quadros pedidos com a aba oculta");

  // A VOLTA: uma releitura, na hora, e o agora na tela.
  spy.reset();
  await setVisibility("visible");
  await session.until(() => snapshotReads() === readsBefore + 1, "a releitura da volta");
  await session.flush();
  assert.equal(snapshotReads(), readsBefore + 1, "a volta releu mais de uma vez");
  // Ana: ESTIMATIVA. Sem marcador ao vivo; a ficha diz a idade da posicao.
  assert.equal(Boolean(liveMarker("Ana")), false, "Ana continua 'ao vivo' com GPS de 5 min");
  assert.equal(fiche("Ana")?.hasAttribute("data-live"), false);
  assert.match(
    fiche("Ana")?.getAttribute("title") ?? "",
    /5 min/,
    "a ficha de Ana nao diz ha quanto tempo foi a ultima posicao",
  );
  // Bia: GPS. O marcador ao vivo, no ponto NOVO, e o anel na ficha.
  const bia = liveMarker("Bia");
  assert.ok(bia, "Bia perdeu o marcador ao vivo");
  assert.deepEqual(bia.coords, [-46.66, -23.57], "Bia nao foi ao ponto novo");
  assert.equal(fiche("Bia")?.hasAttribute("data-live"), true);
  // Nenhum atraso reproduzido: o intervalo nao disparou releituras
  // acumuladas, e os timers da janela nao guardaram cinco minutos de passos.
  await session.fireTimers((entry) => entry.kind === "timeout");
  assert.equal(snapshotReads(), readsBefore + 1);
});
