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

test("V3-PER02 (Leaflet): 3 rodadas de GPS — zero vertice lido, um mapa, e o DOM escrito e so o das motos ao vivo", async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({
    matches: true, // movimento reduzido: sem laco de animacao no meio da conta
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
  let timerSeq = 0;
  dom.window.setTimeout = (callback, _delay, ...args) => {
    timerSeq += 1;
    queued.set(timerSeq, () => callback(...args));
    return timerSeq;
  };
  dom.window.clearTimeout = (id) => {
    queued.delete(id);
  };
  const runQueuedTimers = () => {
    const due = [...queued.values()];
    queued.clear();
    for (const run of due) run();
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
  const { LeafletDeliveryMap } = await import(
    "../components/delivery/LeafletDeliveryMap.tsx"
  );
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
  assert.ok(withGps.length >= 3, `a fixture precisa de GPS (${withGps.length})`);
  const courierColor = new Map(
    snapshot.couriers.map((courier, index) => [
      courier.id,
      `hsl(${(index * 37) % 360} 60% 45%)`,
    ]),
  );
  const FRAME = Object.freeze({ top: 80, right: 16, bottom: 120, left: 16 });
  const onSelect = () => {};
  const round = (n) => {
    const at = new Date(Date.parse(NOW) + n * 5_000).toISOString();
    return snapshot.couriers.map((courier) =>
      courier.position
        ? {
            ...courier,
            position: {
              lat: courier.position.lat + n * 0.0002,
              lng: courier.position.lng + n * 0.0002,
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
        React.createElement(LeafletDeliveryMap, {
          data: dataWith(couriers),
          courierColor,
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

  const counters = [];
  for (let n = 1; n <= 3; n += 1) {
    // A janela da conta e o render da batida e os efeitos dele (o `act`
    // descarrega os dois). O laco das motos simuladas anda por timer de
    // 1 s no movimento reduzido — isso nao e da batida, e fica de fora.
    vertices.reset();
    spy.reset();
    spy.resume();
    loopStarts = 0;
    await render(round(n));
    spy.pause();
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
    await settle();
  }
  console.log(`[V3-PER02 Leaflet] ${JSON.stringify(counters)}`);
  for (const entry of counters) {
    assert.equal(entry.vertexReads, 0, `rodada ${entry.round}: ${entry.vertexReads} vertices lidos`);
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
    assert.ok(entry.live >= withGps.length, "cada entregador com GPS tem a moto ao vivo");
  }
  assert.equal(mapsCreated, 1, "o GPS criou outro mapa");
});
