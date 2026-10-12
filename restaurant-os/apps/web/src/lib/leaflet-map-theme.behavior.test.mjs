import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

test("tema escuro filtra apenas tiles e preserva mapa/camera; movimentos explicitos respeitam preferencia", async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  let reduced = true;
  dom.window.matchMedia = () => ({
    matches: reduced,
    addEventListener() {},
    removeEventListener() {},
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", {
    get: () => 600,
    configurable: true,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", {
    get: () => 500,
    configurable: true,
  });
  const style = dom.window.document.createElement("style");
  style.textContent = await readFile(
    new URL("../components/delivery/leaflet-map-theme.css", import.meta.url),
    "utf8",
  );
  dom.window.document.head.append(style);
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
  const { configureFormatting } = await import("../ui/formatters.ts");
  configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  await initPtBrI18n();
  const fitCalls = [];
  const panCalls = [];
  const originalFit = L.Map.prototype.fitBounds;
  const originalPan = L.Map.prototype.panTo;
  L.Map.prototype.fitBounds = function (bounds, options) {
    fitCalls.push(options);
    return originalFit.call(this, bounds, options);
  };
  L.Map.prototype.panTo = function (center, options) {
    panCalls.push(options);
    return originalPan.call(this, center, options);
  };
  const root = createRoot(dom.window.document.getElementById("root"));
  const ref = React.createRef();
  const data = {
    origin: { lat: -23.5, lng: -47.4, name: "Matriz", addressLabel: null },
    deliveryConfig: { zones: [], maxKm: 10 },
    couriers: [],
    deliveries: [],
  };
  const props = {
    ref,
    data,
    courierColor: new Map(),
    selectedId: null,
    onSelect() {},
    showDelivered: false,
    showZones: false,
    routeOptions: undefined,
    simRoute: null,
    routePlanningId: null,
    selectedRouteIndex: 0,
    clockOffsetMs: 0,
    simSpeed: 1,
    frame: { top: 80, right: 16, bottom: 120, left: 16 },
  };
  t.after(async () => {
    await React.act(async () => root.unmount());
    L.Map.prototype.fitBounds = originalFit;
    L.Map.prototype.panTo = originalPan;
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await React.act(async () =>
    root.render(React.createElement(LeafletDeliveryMap, props)),
  );
  const host = dom.window.document.querySelector(".rd-leaflet-map");
  const canvasId = host._leaflet_id;
  const tile = host.querySelector(".rd-leaflet-basemap .leaflet-tile");
  assert.ok(tile, "real Leaflet must create raster tiles");
  const marker = host.querySelector(".leaflet-marker-icon");
  assert.ok(marker, "origin marker should remain outside the raster layer");
  // 12/10/2026: o claro deixou de ser o OSM cru; a base e dessaturada (so os
  // tiles, como no escuro).
  const LIGHT_TILE_FILTER = "saturate(0.35) brightness(1.04) contrast(0.92)";
  assert.equal(dom.window.getComputedStyle(tile).filter, LIGHT_TILE_FILTER);
  assert.equal(
    dom.window.getComputedStyle(tile).transition,
    "filter 180ms ease-out",
    "native Leaflet opacity interpolation must not start another CSS fade",
  );
  const initialFitCount = fitCalls.length;
  const initialPanCount = panCalls.length;
  dom.window.document.documentElement.dataset.theme = "dark";
  assert.match(dom.window.getComputedStyle(tile).filter, /invert\(0\.94\)/);
  assert.ok(
    !dom.window.getComputedStyle(marker).filter ||
      dom.window.getComputedStyle(marker).filter === "none",
  );
  assert.ok(
    !dom.window.getComputedStyle(host).filter ||
      dom.window.getComputedStyle(host).filter === "none",
  );
  assert.equal(host._leaflet_id, canvasId);
  assert.equal(
    host.querySelector(".rd-leaflet-basemap .leaflet-tile"),
    tile,
    "theme change reloaded the raster",
  );
  assert.equal(fitCalls.length, initialFitCount);
  assert.equal(panCalls.length, initialPanCount);
  await React.act(async () => ref.current.recenter());
  assert.equal(fitCalls.at(-1).animate, false);
  await React.act(async () =>
    root.render(
      React.createElement(LeafletDeliveryMap, {
        ...props,
        simRoute: { lat: -23.51, lng: -47.41, geometry: null },
      }),
    ),
  );
  assert.equal(
    panCalls.at(-1).animate,
    false,
    "address simulation ignored reduced motion",
  );
  reduced = false;
  await React.act(async () => ref.current.recenter());
  assert.equal(fitCalls.at(-1).animate, true);
  dom.window.document.documentElement.dataset.theme = "light";
  const visibleTile = host.querySelector(".rd-leaflet-basemap .leaflet-tile");
  assert.equal(
    dom.window.getComputedStyle(visibleTile).filter,
    LIGHT_TILE_FILTER,
  );
});
