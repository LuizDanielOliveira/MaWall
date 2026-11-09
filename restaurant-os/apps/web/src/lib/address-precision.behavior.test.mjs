import assert from "node:assert/strict";
import test from "node:test";
import { act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

/*
 * As provas do `AddressPicker` e do modal antigo de entrega (`NewDeliveryModal`)
 * mudaram de casa com o passo 1 da entrega do "Novo pedido" (W3, 09/11/2026):
 * `novo-pedido-entrega.behavior.test.mjs` (cotacao atrasada, interpolado,
 * S/N explicito, retry sem taxa gratis, criar so com endereco revisado e
 * cotado). Aqui ficam as do mapa do endereco (`AddressMiniMap`), que
 * Configuracoes, a Central e o "Novo pedido" montam.
 */

const translate = { useTranslation: () => ({ t: (key) => key }) };
function required(root, selector) { const found = root.querySelector(selector); assert.ok(found, selector); return found; }

test("house-number layer is provider-backed, collision-safe, theme-aware and idempotent", () => {
  const { applyAddressNumberLabels } = loadComponent("components/delivery/map-address-labels.ts");
  const sources = new Map(), layers = new Map(), paints = new Map();
  const map = { getStyle: () => ({ layers: [...layers.values()] }), getSource: key => sources.get(key), getLayer: key => layers.get(key), addSource: (key, value) => sources.set(key, value), addLayer: value => layers.set(value.id, value), setPaintProperty: (id, key, value) => paints.set(`${id}:${key}`, value) };
  applyAddressNumberLabels(map, false);
  const layerId = [...layers.keys()][0];
  assert.equal(paints.get(`${layerId}:text-color`), "#37332f");
  assert.equal(paints.get(`${layerId}:text-halo-color`), "#ffffff");
  applyAddressNumberLabels(map, true);
  assert.equal(sources.size, 1); assert.equal(layers.size, 1);
  const layer = [...layers.values()][0];
  assert.deepEqual([...sources.values()][0], { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" });
  assert.equal(layer["source-layer"], "housenum_label");
  assert.deepEqual(layer.layout["text-field"], ["get", "house_num"]);
  assert.equal(layer.layout["text-allow-overlap"], false);
  assert.equal(layer.minzoom, 17);
  assert.equal(paints.get(`${layer.id}:text-color`), "#f4f1eb");
  assert.equal(paints.get(`${layer.id}:text-halo-color`), "#21252b");
  const existing = { getStyle: () => ({ layers: [{ id: "native-numbers", "source-layer": "housenum_label" }] }), getSource: () => undefined, getLayer: () => undefined, addSource: () => assert.fail("do not duplicate native labels"), addLayer: () => assert.fail("do not duplicate native labels"), setPaintProperty: () => assert.fail("no layer of ours to paint") };
  applyAddressNumberLabels(existing, false);
  // Once our layer is mounted, theme changes only repaint it: no full style serialization.
  let serialized = 0;
  applyAddressNumberLabels({ ...map, getStyle: () => { serialized += 1; return map.getStyle(); } }, false);
  assert.equal(serialized, 0);
  assert.equal(paints.get(`${layer.id}:text-color`), "#37332f");
});

test("async minimap load mounts the initial destination and changes theme without recreating the map", async () => {
  for (const failHouseLabels of [false, true]) {
  let map;
  const markers = [];
  const settings = [];
  const readiness = [];
  let moves = 0;
  class FakeMap {
    constructor(options) { this.options = options; this.events = {}; this.sources = new Map(); this.layers = new Map(); map = this; }
    on(key, callback) { this.events[key] = callback; return this; }
    addSource(key, source) {
      if (source.type === "vector" && failHouseLabels) throw new Error("Optional vector layer unavailable");
      this.sources.set(key, { ...source, setData() {} });
    }
    getSource(key) { return this.sources.get(key); }
    addLayer(layer) { this.layers.set(layer.id, layer); }
    getLayer(key) { return this.layers.get(key); }
    getStyle() { return { layers: [...this.layers.values()] }; }
    setPaintProperty() {} setConfigProperty(...args) { settings.push(args); }
    getZoom() { return 13; } easeTo(options) { this.camera = options; } resize() {} remove() {}
    isStyleLoaded() { return true; } loaded() { return this.fullyLoaded !== false; }
  }
  class FakeMarker {
    constructor({ element }) { this.element = element; markers.push(this); }
    setLngLat(coords) { this.coords = coords; return this; }
    addTo() { assert.ok(this.coords, "real Mapbox projects a marker on addTo and requires setLngLat first"); return this; }
    getElement() { return this.element; } remove() {}
  }
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const { AddressMiniMap } = loadComponent("components/delivery/AddressMiniMap.tsx", {
    "react-i18next": translate,
    "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => ({ Map: FakeMap, Marker: FakeMarker }) },
    "./geo-sim": { deliveryPalette: () => ({ zones: ["", "", "#aaa"], routeSelected: "#bbb" }) },
  });
  const app = await mount(AddressMiniMap, { token: "fixture", origin: { lat: -23.5, lng: -47.4 }, point: { lat: -23.51, lng: -47.41 }, zones: [], maxKm: 10, outOfRange: false, onPinMove() { moves += 1; }, onReadyChange: ready => readiness.push(ready) });
  try {
    await act(async () => map.events["style.load"]());
    await flush();
    assert.ok(markers.some(marker => String(marker.coords) === "-47.41,-23.51"));
    assert.equal(readiness.at(-1), true);
    assert.equal(map.camera.zoom, 17.5);
    const sameMap = map;
    await act(async () => { document.documentElement.dataset.theme = "dark"; });
    await flush();
    assert.equal(map, sameMap);
    assert.ok(settings.some(args => args[1] === "lightPreset" && args[2] === "night"));
    await act(async () => map.events.error({ sourceId: "mawall-address-numbers" }));
    assert.equal(readiness.at(-1), true, "optional house-number tiles must not disable visible streets");
    const failedTile = { canonical: { z: 17, x: 49000, y: 73000 } };
    const otherTile = { canonical: { z: 17, x: 49001, y: 73000 } };
    await act(async () => map.events.error({ sourceId: "composite", coord: failedTile }));
    assert.equal(readiness.at(-1), false);
    await act(async () => map.events.click({ lngLat: { lat: -23.5, lng: -47.4 } }));
    assert.equal(moves, 0, "an unavailable base map cannot certify by pointer either");
    await act(async () => map.events.idle());
    assert.equal(readiness.at(-1), false, "an idle errored tile is not recovered content");
    await act(async () => map.events.sourcedata({ sourceId: "composite", sourceDataType: "content", isSourceLoaded: true, coord: otherTile, tile: { state: "loaded" } }));
    assert.equal(readiness.at(-1), false, "a different tile cannot absolve the failed door's tile");
    await act(async () => map.events.sourcedata({ sourceId: "composite", sourceDataType: "error", isSourceLoaded: true, coord: failedTile }));
    assert.equal(readiness.at(-1), false);
    map.fullyLoaded = false;
    await act(async () => map.events.sourcedata({ sourceId: "composite", sourceDataType: "content", isSourceLoaded: false, coord: failedTile, tile: { state: "loaded" } }));
    assert.equal(readiness.at(-1), false, "successful content still waits for a loaded map");
    map.fullyLoaded = true;
    await act(async () => map.events.idle());
    assert.equal(readiness.at(-1), true, "the same source/tile recovered and the map finished loading");
    await act(async () => map.events.click({ lngLat: { lat: -23.5, lng: -47.4 } }));
    assert.equal(moves, 1);
    await act(async () => map.events.error());
    assert.equal(readiness.at(-1), false, "a failing basemap cannot certify an entrance using the keyboard control");
  } finally { await app.unmount(); delete document.documentElement.dataset.theme; }
  }
});

test("a sketch without street imagery cannot certify a door through a click", async () => {
  let moves = 0;
  const { AddressMiniMap } = loadComponent("components/delivery/AddressMiniMap.tsx", {
    "react-i18next": translate,
    "../../lib/mapbox-gl-loader": { loadMapboxGl: () => assert.fail("no token cannot load a map") },
    "./geo-sim": { deliveryPalette: () => ({ zones: ["", "", "#aaa"], routeSelected: "#bbb" }) },
  });
  const app = await mount(AddressMiniMap, { token: null, origin: { lat: -23.5, lng: -47.4 }, point: { lat: -23.51, lng: -47.41 }, zones: [], maxKm: 10, outOfRange: false, onPinMove: () => { moves += 1; } });
  try {
    await act(async () => required(app.element, ".amm-sketch").dispatchEvent(new window.MouseEvent("click", { bubbles: true, clientX: 30, clientY: 40 })));
    assert.equal(moves, 0);
    assert.equal(app.element.querySelector(".amm-canvas"), null);
  } finally { await app.unmount(); }
});
