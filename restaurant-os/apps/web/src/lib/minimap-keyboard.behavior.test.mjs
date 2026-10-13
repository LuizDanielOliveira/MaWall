import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

async function fixture() {
  let map;
  const markers = [];
  const moves = [];
  const previousResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  class MapDouble {
    constructor(options) { this.options = options; this.events = {}; this.sources = new Map(); this.layers = new Map(); this.config = []; map = this; }
    on(name, callback) { this.events[name] = callback; return this; }
    addSource(id, definition) { this.sources.set(id, { ...definition, setData(data) { this.data = data; } }); }
    getSource(id) { return this.sources.get(id); }
    addLayer(layer) { this.layers.set(layer.id, layer); }
    getLayer(id) { return this.layers.get(id); }
    getStyle() { return { layers: [...this.layers.values()] }; }
    setPaintProperty() {}
    setConfigProperty(...args) { this.config.push(args); }
    getZoom() { return 17.5; }
    easeTo() {}
    resize() {}
    remove() {}
    isStyleLoaded() { return true; }
    loaded() { return true; }
  }
  class MarkerDouble {
    constructor({ element, draggable }) { this.element = element; this.draggable = draggable; this.events = {}; markers.push(this); }
    setLngLat(point) { this.point = point; return this; }
    addTo(instance) { instance.options.container.appendChild(this.element); return this; }
    getElement() { return this.element; }
    getLngLat() { return { lng: this.point[0], lat: this.point[1] }; }
    on(name, callback) { this.events[name] = callback; return this; }
    remove() { this.element.remove(); }
  }
  const { AddressMiniMap } = loadComponent("components/delivery/AddressMiniMap.tsx", {
    "react-i18next": { useTranslation: () => ({ t: (key, values) => values ? `${key} ${JSON.stringify(values)}` : key }) },
    "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => ({ Map: MapDouble, Marker: MarkerDouble }) },
    "./geo-sim": { deliveryPalette: () => document.documentElement.dataset.theme === "dark"
      ? { zones: ["", "", "#e9b750"], routeSelected: "#6ea0d8" }
      : { zones: ["", "", "#f97316"], routeSelected: "#2458b8" } },
  });
  const props = { token: "fixture-no-network", origin: { lat: -23.5, lng: -46.6 }, point: { lat: -23.51, lng: -46.61 },
    zones: [{ maxKm: 2 }], maxKm: 5, outOfRange: false, onPinMove: point => moves.push(point) };
  const app = await mount(AddressMiniMap, props);
  await act(async () => map.events["style.load"]());
  await flush();
  return { ...app, props, map, moves, marker: () => markers.find(marker => marker.draggable),
    adjustButton: () => app.element.querySelector(".amm-adjust-button"),
    panel: () => app.element.querySelector(".amm-adjust"),
    apply: () => app.element.querySelector(".amm-adjust-actions button"),
    cancel: () => app.element.querySelectorAll(".amm-adjust-actions button")[1],
    async unmount() { await app.unmount(); globalThis.ResizeObserver = previousResizeObserver; delete document.documentElement.dataset.theme; } };
}
async function key(element, key) {
  const event = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => element.dispatchEvent(event)); await flush(); return event;
}

test("keyboard entrance draft is applied once, cancellation restores the original point", async () => {
  const app = await fixture();
  try {
    await click(app.adjustButton());
    const first = app.element.querySelector(".amm-adjust-directions button");
    assert.equal(document.activeElement, first);
    await key(first, "ArrowRight");
    assert.ok(app.marker().point[0] > app.props.point.lng);
    assert.equal(app.moves.length, 0, "preview cannot request a quote or confirm the entrance");
    await click(app.cancel());
    assert.deepEqual(app.marker().point, [app.props.point.lng, app.props.point.lat]);
    assert.equal(document.activeElement, app.adjustButton());
    assert.equal(app.panel().hidden, true);
    await click(app.adjustButton());
    await key(app.element.querySelector(".amm-adjust-directions button"), "ArrowUp");
    await click(app.apply());
    assert.equal(app.moves.length, 1);
    assert.ok(app.moves[0].lat > app.props.point.lat);
    assert.equal(app.panel().hidden, true);
    assert.equal(document.activeElement, app.adjustButton());
  } finally { await app.unmount(); }
});

test("basemap failure blocks keyboard confirmation and recovery requires the same tile", async () => {
  const app = await fixture();
  try {
    await click(app.adjustButton());
    const first = app.element.querySelector(".amm-adjust-directions button");
    await key(first, "ArrowRight");
    const chosen = [...app.marker().point];
    const tile = { canonical: { z: 17, x: 49000, y: 73000 } };
    await act(async () => app.map.events.error({ sourceId: "composite", coord: tile }));
    assert.equal(app.apply().disabled, true);
    await key(first, "ArrowUp"); await click(app.apply());
    assert.deepEqual(app.marker().point, chosen); assert.equal(app.moves.length, 0);
    await act(async () => app.map.events.idle()); assert.equal(app.apply().disabled, true);
    await act(async () => app.map.events.sourcedata({ sourceId: "composite", sourceDataType: "content", coord: tile, tile: { state: "loaded" } }));
    assert.equal(app.apply().disabled, false);
    await click(app.apply()); assert.equal(app.moves.length, 1);
  } finally { await app.unmount(); }
});

test("Escape cancels only the adjustment and a replaced address invalidates its draft", async () => {
  const app = await fixture();
  let parentEscapes = 0;
  const listen = event => { if (event.key === "Escape") parentEscapes++; };
  // Dialog lifecycle observes the document bubble, after React's delegated handler.
  document.addEventListener("keydown", listen);
  try {
    await click(app.adjustButton());
    await key(app.element.querySelector(".amm-adjust-directions button"), "Escape");
    assert.equal(parentEscapes, 0); assert.equal(app.panel().hidden, true);
    await click(app.adjustButton());
    await key(app.element.querySelector(".amm-adjust-directions button"), "ArrowUp");
    const next = { lat: -23.6, lng: -46.7 };
    await app.render({ ...app.props, point: next });
    assert.equal(app.panel().hidden, true);
    assert.deepEqual(app.marker().point, [next.lng, next.lat]);
    assert.equal(app.moves.length, 0);
    assert.equal(document.activeElement, app.adjustButton());
  } finally { document.removeEventListener("keydown", listen); await app.unmount(); }
});

test("theme changes refresh zones using current props without replacing the map", async () => {
  const app = await fixture();
  try {
    const source = app.map.getSource("zones");
    assert.deepEqual(source.data.features.map(feature => feature.properties.color), ["#2458b8", "#f97316"]);
    await app.render({ ...app.props, maxKm: 8, zones: [{ maxKm: 3 }] });
    const ringBefore = source.data.features[1].geometry.coordinates;
    await act(async () => { document.documentElement.dataset.theme = "dark"; }); await flush();
    assert.equal(app.map.getSource("zones"), source);
    assert.deepEqual(source.data.features.map(feature => feature.properties.color), ["#6ea0d8", "#e9b750"]);
    assert.deepEqual(source.data.features[1].geometry.coordinates, ringBefore, "theme cannot restore the initial radius");
    assert.ok(app.map.config.some(args => args[1] === "lightPreset" && args[2] === "night"));
  } finally { await app.unmount(); }
});
