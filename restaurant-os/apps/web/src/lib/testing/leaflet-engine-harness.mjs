import { JSDOM } from "jsdom";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./delivery-fixtures.mjs";
import { initPtBrI18n, registerTsxHooks } from "./mount-tsx.mjs";

/**
 * O MOTOR LEAFLET SOZINHO, COM MIL PARADAS (29/09/2026, V2-P11).
 *
 * O `LeafletDeliveryMap.tsx` de verdade, com o Leaflet de verdade no jsdom
 * (como `o-gps-no-leaflet-toca-so-a-moto.behavior`), montado com um perfil de
 * `delivery-fixtures.mjs` — o `estresse` e o do benchmark: 1.000 entregas e
 * 318 corridas. As provas de V2-P11 CONTAM o trabalho de um gesto (selecionar,
 * trocar de nivel de zoom, terminar um arraste); o tempo e do benchmark.
 *
 * - `deliveries` sao `Proxy` que contam leituras de propriedade: "a selecao
 *   nao rele as mil entregas" vira um numero (`reads`).
 * - `map` e a instancia do `L.Map` (capturada no `initialize`), para o teste
 *   disparar `moveend`/`zoomend` como o Leaflet dispara no fim do gesto.
 * - Os timers da janela (o laco das motos) ficam presos ate `settle`.
 *
 * So para teste: nada disto entra no bundle.
 */
export async function mountLeafletEngine(
  t,
  { profile = "estresse", seed = 1, now, stubs = {} } = {},
) {
  registerTsxHooks({ stubs });
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  const win = dom.window;
  // Movimento reduzido: o laco das motos anda por timer, que o teste segura.
  win.matchMedia = () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  for (const [key, value] of [
    ["clientWidth", 1024],
    ["clientHeight", 700],
  ])
    Object.defineProperty(win.HTMLElement.prototype, key, {
      get: () => value,
      configurable: true,
    });
  // Os pinos leves vao para um <canvas>; o jsdom nao desenha.
  win.HTMLCanvasElement.prototype.getContext = function () {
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
  const queued = new Map();
  let timerSeq = 0;
  win.setTimeout = (callback, _delay, ...args) => {
    timerSeq += 1;
    queued.set(timerSeq, () => callback(...args));
    return timerSeq;
  };
  win.clearTimeout = (id) => {
    queued.delete(id);
  };
  const globals = {
    window: win,
    document: win.document,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    Element: win.Element,
    Node: win.Node,
    getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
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
    await import("../../components/delivery/LeafletDeliveryMap.tsx");
  const { configureFormatting } = await import("../../ui/formatters.ts");
  configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  await initPtBrI18n();
  const maps = [];
  const originalInitialize = L.Map.prototype.initialize;
  L.Map.prototype.initialize = function (...args) {
    maps.push(this);
    return originalInitialize.apply(this, args);
  };
  const root = createRoot(win.document.getElementById("root"));
  t.after(async () => {
    await React.act(async () => root.unmount());
    L.Map.prototype.initialize = originalInitialize;
    win.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  const NOW =
    now ?? new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
  const snapshot = filterSnapshotForRequest(
    generateDeliverySnapshot(profile, seed, { now: NOW }),
    false,
  );
  const reads = { count: 0 };
  const deliveries = snapshot.deliveries.map(
    (delivery) =>
      new Proxy(delivery, {
        get(target, key, receiver) {
          reads.count += 1;
          return Reflect.get(target, key, receiver);
        },
      }),
  );
  const data = {
    origin: snapshot.origin,
    deliveryConfig: snapshot.deliveryConfig,
    deliveries,
    couriers: snapshot.couriers,
    runs: snapshot.runs,
  };
  const courierColor = new Map(
    snapshot.couriers.map((courier, index) => [
      courier.id,
      `hsl(${(index * 37) % 360} 60% 45%)`,
    ]),
  );
  const FRAME = Object.freeze({ top: 80, right: 16, bottom: 120, left: 16 });
  const onSelect = () => {};
  const onClearSelection = () => {};
  const render = (props = {}) =>
    React.act(async () =>
      root.render(
        React.createElement(LeafletDeliveryMap, {
          data,
          courierColor,
          selectedId: null,
          onSelect,
          onClearSelection,
          showDelivered: false,
          showZones: false,
          routeOptions: undefined,
          simRoute: null,
          routePlanningId: null,
          selectedRouteIndex: 0,
          clockOffsetMs: 0,
          simSpeed: 1,
          frame: FRAME,
          ...props,
        }),
      ),
    );
  const settle = () =>
    React.act(async () => {
      const due = [...queued.values()];
      queued.clear();
      for (const run of due) run();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  return {
    React,
    L,
    window: win,
    document: win.document,
    snapshot,
    data,
    reads,
    maps,
    render,
    settle,
    unmount: () => React.act(async () => root.render(null)),
  };
}
