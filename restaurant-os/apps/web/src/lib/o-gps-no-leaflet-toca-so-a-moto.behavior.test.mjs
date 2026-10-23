import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createVertexCounter } from "./testing/counted-geometry.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { ownerElementOf, spyDomWrites } from "./testing/dom-writes.mjs";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/*
 * V3-PER02 NO LEAFLET — o motor de reserva recebe a mesma batida de GPS
 * (Entregas V3, incremento 7). Mesma medida de
 * `o-gps-no-mapa-toca-so-a-moto.behavior` (Mapbox), com o Leaflet de verdade
 * no jsdom (como `leaflet-engine-lifecycle`): vertices de rota lidos, mapas
 * criados e os nos do DOM escritos por rodada — cada um tem de estar dentro
 * do marcador ao vivo de um entregador que andou.
 */

test("V3-PER02 (Leaflet): 10 GPS updates preserve active simulation, colour identity, geometry and scheduler", async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", {
    get: () => 800,
    configurable: true,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", {
    get: () => 600,
    configurable: true,
  });
  // Os pinos leves do Leaflet vao para um <canvas>; o jsdom nao desenha. Um
  // contexto 2D que aceita tudo e nao pinta nada basta para contar o DOM.
  dom.window.HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(
      {},
      {
        get: (target, key) =>
          key in target ? target[key] : () => ({ width: 0 }),
        set: (target, key, value) => {
          target[key] = value;
          return true;
        },
      },
    );
  };
  // Os timers da janela (o laco das motos simuladas) so andam quando o teste
  // manda: a conta de cada rodada nao pode pegar um passo do laco por acaso.
  const queued = new Map();
  const frames = new Map();
  let wallNow = Math.floor(Date.now() / 1000) * 1000;
  let elapsed = 0;
  t.mock.method(Date, "now", () => wallNow);
  t.mock.method(performance, "now", () => elapsed);
  let timerSeq = 0;
  dom.window.setTimeout = (callback, _delay, ...args) => {
    timerSeq += 1;
    queued.set(timerSeq, () => callback(...args));
    return timerSeq;
  };
  dom.window.clearTimeout = (id) => {
    queued.delete(id);
  };
  dom.window.requestAnimationFrame = (callback) => {
    const id = ++timerSeq;
    frames.set(id, callback);
    return id;
  };
  dom.window.cancelAnimationFrame = (id) => frames.delete(id);
  const runQueuedTimers = () => {
    const due = [...queued.values()];
    queued.clear();
    for (const run of due) run();
    for (const [id, callback] of [...frames]) {
      frames.delete(id);
      callback(elapsed);
    }
  };
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: L } = await import("leaflet");
  const { LeafletDeliveryMap } =
    await import("../components/delivery/LeafletDeliveryMap.tsx");
  const { useCourierColors } =
    await import("../components/delivery/use-courier-colors.ts");
  let courierColors;
  function MapHarness(props) {
    courierColors = useCourierColors(props.data.couriers, "light");
    return React.createElement(LeafletDeliveryMap, {
      ...props,
      courierColor: courierColors,
    });
  }
  const { configureFormatting } = await import("../ui/formatters.ts");
  configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  await initPtBrI18n();
  let mapsCreated = 0;
  const originalInitialize = L.Map.prototype.initialize;
  L.Map.prototype.initialize = function (...args) {
    mapsCreated += 1;
    return originalInitialize.apply(this, args);
  };
  const root = createRoot(dom.window.document.getElementById("root"));
  const spy = spyDomWrites(dom.window);
  // O laco das motos simuladas registra `visibilitychange` cada vez que
  // (re)nasce: a conta por rodada diz se a batida o derrubou.
  let loopStarts = 0;
  const addListener = dom.window.document.addEventListener.bind(
    dom.window.document,
  );
  dom.window.document.addEventListener = (type, ...rest) => {
    if (type === "visibilitychange") loopStarts += 1;
    return addListener(type, ...rest);
  };
  t.after(async () => {
    spy.restore();
    await React.act(async () => root.unmount());
    L.Map.prototype.initialize = originalInitialize;
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
  const snapshot = filterSnapshotForRequest(
    generateDeliverySnapshot("operacao", 7, { now: NOW }),
    false,
  );
  const vertices = createVertexCounter();
  const deliveries = snapshot.deliveries.map((delivery) => ({
    ...delivery,
    routeGeometry: vertices.line(delivery.routeGeometry),
    returnGeometry: vertices.line(delivery.returnGeometry),
  }));
  const withGps = snapshot.couriers.filter((courier) => courier.position);
  assert.ok(
    withGps.length >= 3,
    `a fixture precisa de GPS (${withGps.length})`,
  );
  const FRAME = Object.freeze({ top: 80, right: 16, bottom: 120, left: 16 });
  const onSelect = () => {};
  const round = (n) => {
    const at = new Date(wallNow - 1_000 + n).toISOString();
    return snapshot.couriers.map((courier) =>
      courier.position
        ? {
            ...courier,
            position: {
              lat: courier.position.lat + n * 0.000001,
              lng: courier.position.lng + n * 0.000001,
            },
            lastPositionAt: at,
            lastSeenAt: at,
          }
        : courier,
    );
  };
  // Como na Central: `leafletData` e um objeto novo quando os entregadores
  // mudam, com as MESMAS entregas, corridas, origem e configuracao.
  const dataWith = (couriers) => ({
    origin: snapshot.origin,
    deliveryConfig: snapshot.deliveryConfig,
    deliveries,
    couriers,
    runs: snapshot.runs,
  });
  const render = (couriers) =>
    React.act(async () =>
      root.render(
        React.createElement(MapHarness, {
          data: dataWith(couriers),
          selectedId: null,
          onSelect,
          showDelivered: false,
          showZones: true,
          routeOptions: undefined,
          simRoute: null,
          routePlanningId: null,
          selectedRouteIndex: 0,
          clockOffsetMs: 0,
          simSpeed: 1,
          frame: FRAME,
        }),
      ),
    );
  const settle = () =>
    React.act(async () => {
      runQueuedTimers();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

  await render(snapshot.couriers);
  // A montagem assenta (enquadramento inicial, lista textual dos pinos leves)
  // antes da primeira rodada: o que se conta e so o que a batida causa.
  for (let i = 0; i < 4; i += 1) await settle();
  await render(snapshot.couriers);
  await settle();
  assert.equal(mapsCreated, 1);
  assert.ok(vertices.reads > 0, "a primeira escrita le a geometria (controle)");
  wallNow += 2_000;
  elapsed += 2_000;
  await settle();
  const simulated = [
    ...dom.window.document.querySelectorAll(".rd-vehicle-marker"),
  ].filter((node) => !node.querySelector(".is-live"));
  assert.ok(
    simulated.some((node) => node.classList.contains("is-moving")),
    "simulation is active",
  );
  const pose = () =>
    simulated.map((node) => ({
      node,
      transform: node.style.transform,
      left: node.style.left,
      top: node.style.top,
      bearing: node.querySelector(".rd-vehicle-art")?.style.transform,
    }));
  const initialPose = pose();
  const initialColors = courierColors;

  const counters = [];
  for (let n = 1; n <= 10; n += 1) {
    // A janela da conta e o render da batida e os efeitos dele. O relogio
    // fica fixo e nenhum callback agendado roda no meio da conta: movimento
    // ativo deve continuar no MESMO agendamento depois de cada batida.
    vertices.reset();
    spy.reset();
    spy.resume();
    loopStarts = 0;
    const timerIds = [...queued.keys()],
      frameIds = [...frames.keys()];
    await render(round(n));
    spy.pause();
    assert.deepEqual([...queued.keys()], timerIds, `GPS ${n}: same timers`);
    assert.deepEqual([...frames.keys()], frameIds, `GPS ${n}: same RAF`);
    assert.equal(courierColors, initialColors, `GPS ${n}: same colours`);
    assert.deepEqual(pose(), initialPose, `GPS ${n}: pose and nodes intact`);
    const liveRoots = [
      ...dom.window.document.querySelectorAll(".leaflet-marker-icon"),
    ].filter((icon) => icon.querySelector(".rd-veh.is-live"));
    const outside = [...spy.touched]
      .map((node) => ownerElementOf(node, dom.window) ?? node)
      .filter(
        (element) =>
          !(element instanceof dom.window.Node) ||
          !liveRoots.some(
            (rootEl) => rootEl === element || rootEl.contains(element),
          ),
      );
    const kinds = new Map();
    for (const element of outside) {
      const key =
        element instanceof dom.window.Node
          ? `${element.nodeName}.${String(element.className ?? "").split(" ")[0]}`
          : (element?.constructor?.name ?? typeof element);
      kinds.set(key, (kinds.get(key) ?? 0) + 1);
    }
    counters.push({
      round: n,
      vertexReads: vertices.reads,
      domWrites: spy.writes,
      nodesTouched: spy.touched.size,
      outsideLive: outside.length,
      outsideKinds: Object.fromEntries(kinds),
      loopRestarts: loopStarts,
      live: liveRoots.length,
    });
  }
  console.log(`[V3-PER02 Leaflet] ${JSON.stringify(counters)}`);
  for (const entry of counters) {
    assert.equal(
      entry.vertexReads,
      0,
      `rodada ${entry.round}: ${entry.vertexReads} vertices lidos`,
    );
    assert.equal(
      entry.outsideLive,
      0,
      `rodada ${entry.round}: ${entry.outsideLive} nos escritos fora das motos ao vivo ${JSON.stringify(entry.outsideKinds)}`,
    );
    assert.equal(
      entry.loopRestarts,
      0,
      `rodada ${entry.round}: a batida derrubou e reergueu o laco das motos simuladas`,
    );
    assert.ok(
      entry.live >= withGps.length,
      "cada entregador com GPS tem a moto ao vivo",
    );
  }
  assert.equal(mapsCreated, 1, "o GPS criou outro mapa");
  wallNow += 5_000;
  elapsed += 5_000;
  await settle();
  assert.ok(
    pose().some(
      (after, index) =>
        after.transform !== initialPose[index].transform ||
        after.left !== initialPose[index].left ||
        after.top !== initialPose[index].top,
    ),
    "the same simulated markers keep moving",
  );
});
