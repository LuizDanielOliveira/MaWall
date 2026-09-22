import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, deferred, flush, input, loadComponent, mount } from "./test-support/component-harness.mjs";

const translate = { useTranslation: () => ({ t: (key) => key }) };
const candidates = [
  { id: "a", label: "Rua A, 10", fullLabel: "Rua A, 10, Centro", street: "Rua A", houseNumber: "10", lat: -23.5, lng: -47.4, kind: "address", precisionMeters: 10, numberMatched: true, accuracy: "rooftop", city: "Sorocaba", state: "SP", postalCode: "18070230", distanceKm: 1, feeCents: 500, outOfRange: false },
  { id: "b", label: "Rua B, 31B", fullLabel: "Rua B, 31B, Centro", street: "Rua B", houseNumber: "31B", lat: -23.51, lng: -47.41, kind: "address", precisionMeters: 10, numberMatched: false, accuracy: "interpolated", city: "Sorocaba", state: "SP", postalCode: "18070230", distanceKm: 2, feeCents: 800, outOfRange: false },
];
const pause = () => act(async () => { await new Promise((done) => setTimeout(done, 340)); });
function required(root, selector) { const found = root.querySelector(selector); assert.ok(found, selector); return found; }

async function picker() {
  const pending = deferred();
  let value;
  let mapProps;
  const queryKeys = [];
  const { AddressPicker } = loadComponent("components/delivery/AddressPicker.tsx", {
    "react-i18next": translate,
    "@tanstack/react-query": { useQuery: (options) => {
      queryKeys.push(options.queryKey);
      return { data: options.queryKey[0] === "delivery-location" ? null : { candidates }, isFetching: false, isSuccess: true };
    } },
    "../../lib/api": { api: { deliveryQuotePoint: () => pending.promise } },
    "../../ui/formatters": { formatCurrency: (value) => String(value) },
    "./AddressMiniMap": { AddressMiniMap: (props) => { mapProps = props; return null; } },
  });
  function Wrapper() {
    const [chosen, setChosen] = React.useState(null);
    value = chosen;
    return React.createElement(AddressPicker, { token: "fixture", value: chosen, onChange: setChosen });
  }
  const app = await mount(Wrapper);
  await input(required(app.element, ".addr-search input"), "Rua");
  await pause();
  return { ...app, pending, queryKeys, value: () => value, move: (point) => act(async () => { mapProps.onPinMove(point); }) };
}

test("late pin quotation cannot replace a newer chosen house", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[0]);
    await app.move({ lat: -23.501, lng: -47.401 });
    await click(app.element.querySelectorAll(".addr-option")[1]);
    await act(async () => app.pending.resolve({ distanceKm: 99, feeCents: 9999, outOfRange: true }));
    assert.equal(app.value().label, "Rua B, 31B, Centro");
    assert.equal(app.value().feeCents, 800);
    assert.equal(app.value().pinned, false);
  } finally { await app.unmount(); }
});

test("interpolated number needs human review even with a small legacy precision rank", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[1]);
    assert.equal(app.value().confirmed, false);
    await click(required(app.element, ".addr-confirm input"));
    assert.equal(app.value().confirmed, true);
    assert.equal(app.value().approximate, true, "acknowledgement never turns estimated coordinates into rooftop data");
    assert.equal(app.value().pinned, false);
    await input(required(app.element, ".addr-number input"), "45C");
    assert.equal(app.value(), null, "another house invalidates the old entrance before blur");
    await act(async () => required(app.element, ".addr-number input").dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
    await pause();
    assert.ok(app.queryKeys.some(key => key[1] === "Rua B, 45C, Sorocaba, SP, 18070230"));
  } finally { await app.unmount(); }
});

test("search edits cancel a pending pin request and hide stale results during debounce", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[0]);
    await app.move({ lat: -23.501, lng: -47.401 });
    await input(required(app.element, ".addr-search input"), "Outra rua");
    assert.equal(app.element.querySelectorAll(".addr-option").length, 0);
    await act(async () => app.pending.resolve({ distanceKm: 5, feeCents: 1000, outOfRange: false }));
    assert.equal(app.value(), null);
  } finally { await app.unmount(); }
});

test("house-number layer is provider-backed, collision-safe, theme-aware and idempotent", () => {
  const { applyAddressNumberLabels } = loadComponent("components/delivery/map-address-labels.ts");
  const sources = new Map(), layers = new Map(), paints = new Map();
  const map = { getStyle: () => ({ layers: [...layers.values()] }), getSource: key => sources.get(key), getLayer: key => layers.get(key), addSource: (key, value) => sources.set(key, value), addLayer: value => layers.set(value.id, value), setPaintProperty: (id, key, value) => paints.set(`${id}:${key}`, value) };
  applyAddressNumberLabels(map, false);
  applyAddressNumberLabels(map, true);
  assert.equal(sources.size, 1); assert.equal(layers.size, 1);
  const layer = [...layers.values()][0];
  assert.deepEqual([...sources.values()][0], { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" });
  assert.equal(layer["source-layer"], "housenum_label");
  assert.deepEqual(layer.layout["text-field"], ["get", "house_num"]);
  assert.equal(layer.layout["text-allow-overlap"], false);
  assert.equal(layer.minzoom, 17);
  assert.equal(paints.get(`${layer.id}:text-color`), "#f4f1eb");
  const existing = { ...map, getStyle: () => ({ layers: [{ id: "native-numbers", "source-layer": "housenum_label" }] }), addSource: () => assert.fail("do not duplicate native labels") };
  applyAddressNumberLabels(existing, false);
});

test("async minimap load mounts the initial destination and changes theme without recreating the map", async () => {
  let map;
  const markers = [];
  const settings = [];
  class FakeMap {
    constructor(options) { this.options = options; this.events = {}; this.sources = new Map(); this.layers = new Map(); map = this; }
    on(key, callback) { this.events[key] = callback; return this; }
    addSource(key, source) { this.sources.set(key, { ...source, setData() {} }); }
    getSource(key) { return this.sources.get(key); }
    addLayer(layer) { this.layers.set(layer.id, layer); }
    getLayer(key) { return this.layers.get(key); }
    getStyle() { return { layers: [...this.layers.values()] }; }
    setPaintProperty() {} setConfigProperty(...args) { settings.push(args); }
    getZoom() { return 13; } easeTo(options) { this.camera = options; } resize() {} remove() {}
  }
  class FakeMarker {
    constructor({ element }) { this.element = element; markers.push(this); }
    setLngLat(coords) { this.coords = coords; return this; } addTo() { return this; }
    getElement() { return this.element; } remove() {}
  }
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const { AddressMiniMap } = loadComponent("components/delivery/AddressMiniMap.tsx", {
    "react-i18next": translate,
    "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => ({ Map: FakeMap, Marker: FakeMarker }) },
    "./geo-sim": { deliveryPalette: () => ({ zones: ["", "", "#aaa"], routeSelected: "#bbb" }) },
  });
  const app = await mount(AddressMiniMap, { token: "fixture", origin: { lat: -23.5, lng: -47.4 }, point: { lat: -23.51, lng: -47.41 }, zones: [], maxKm: 10, outOfRange: false, onPinMove() {} });
  try {
    await act(async () => map.events["style.load"]());
    await flush();
    assert.ok(markers.some(marker => String(marker.coords) === "-47.41,-23.51"));
    assert.equal(map.camera.zoom, 17.5);
    const sameMap = map;
    await act(async () => { document.documentElement.dataset.theme = "dark"; });
    await flush();
    assert.equal(map, sameMap);
    assert.ok(settings.some(args => args[1] === "lightPreset" && args[2] === "night"));
  } finally { await app.unmount(); delete document.documentElement.dataset.theme; }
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
