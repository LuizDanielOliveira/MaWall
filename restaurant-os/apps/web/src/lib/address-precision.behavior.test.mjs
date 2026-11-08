import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, deferred, flush, input, loadComponent, mount } from "./test-support/component-harness.mjs";

const translate = { useTranslation: () => ({ t: (key) => key }) };
const candidates = [
  { id: "a", label: "Rua A, 10", fullLabel: "Rua A, 10, Centro", street: "Rua A", houseNumber: "10", lat: -23.5, lng: -47.4, kind: "address", precisionMeters: 10, numberMatched: true, accuracy: "rooftop", city: "Sorocaba", state: "SP", postalCode: "18070230", distanceKm: 1, feeCents: 500, outOfRange: false },
  { id: "b", label: "Rua B, 31B", fullLabel: "Rua B, 31B, Centro", street: "Rua B", houseNumber: "31B", lat: -23.51, lng: -47.41, kind: "address", precisionMeters: 10, numberMatched: false, accuracy: "interpolated", city: "Sorocaba", state: "SP", postalCode: "18070230", distanceKm: 2, feeCents: 800, outOfRange: false },
  { id: "c", label: "Rua C", fullLabel: "Rua C, Centro", street: "Rua C", houseNumber: null, lat: -23.52, lng: -47.42, kind: "street", precisionMeters: 800, numberMatched: null, accuracy: "approximate", city: "Sorocaba", state: "SP", postalCode: "18070230", distanceKm: 3, feeCents: 900, outOfRange: false },
];
const pause = () => act(async () => { await new Promise((done) => setTimeout(done, 340)); });
function required(root, selector) { const found = root.querySelector(selector); assert.ok(found, selector); return found; }

async function picker() {
  const quotations = [];
  let value;
  let mapProps;
  const queryKeys = [];
  const { AddressPicker } = loadComponent("components/delivery/AddressPicker.tsx", {
    "react-i18next": translate,
    "@tanstack/react-query": { useQuery: (options) => {
      queryKeys.push(options.queryKey);
      return { data: options.queryKey[0] === "delivery-location" ? null : { candidates }, isFetching: false, isSuccess: true };
    } },
    "../../lib/api": { api: { deliveryQuotePoint: () => { const pending = deferred(); quotations.push(pending); return pending.promise; } } },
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
  return { ...app, quotations, queryKeys, value: () => value, move: (point) => act(async () => { mapProps.onPinMove(point); }) };
}

// Auditoria de testes (item 12, fase 2, continuacao): o que
// `i18n-raw-text-contract` procurava no texto (`candidate.feeEstimated`).
test("a taxa da lista e dita como estimativa; so o ponto escolhido e cotado por rota", async () => {
  candidates[0].feeEstimated = true;
  const app = await picker();
  try {
    const [estimated, plain] = app.element.querySelectorAll(".addr-option-meta em");
    assert.equal(estimated.textContent, "delivery.address.feeEstimated");
    assert.equal(estimated.getAttribute("title"), "delivery.address.feeEstimatedHint");
    assert.equal(plain.textContent, "800", "sem a marca, o valor e o valor");
    assert.equal(plain.getAttribute("title"), null);
  } finally {
    delete candidates[0].feeEstimated;
    await app.unmount();
  }
});

test("late pin quotation cannot replace a newer chosen house", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[0]);
    await app.move({ lat: -23.501, lng: -47.401 });
    await click(app.element.querySelectorAll(".addr-option")[1]);
    await act(async () => app.quotations[1].resolve({ distanceKm: 99, feeCents: 9999, outOfRange: true }));
    assert.equal(app.value().label, "Rua B, 31B, Centro");
    assert.equal(app.value().feeCents, null, "the search estimate cannot stand in for a road quotation");
    assert.equal(app.value().quoteStatus, "pending");
    await act(async () => app.quotations[2].resolve({ distanceKm: 2.4, feeCents: 900, outOfRange: false }));
    assert.equal(app.value().feeCents, 900);
    assert.equal(app.value().quoteStatus, "ready");
    assert.equal(app.value().pinned, false);
  } finally { await app.unmount(); }
});

test("interpolated number needs human review even with a small legacy precision rank", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[1]);
    assert.equal(app.value().confirmed, false);
    await click(required(app.element, ".addr-chosen .addr-confirm input"));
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
    await act(async () => app.quotations[1].resolve({ distanceKm: 5, feeCents: 1000, outOfRange: false }));
    assert.equal(app.value(), null);
  } finally { await app.unmount(); }
});

test("failed road quotations preserve the door and offer an explicit retry without inventing a free fee", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[0]);
    assert.equal(app.value().quoteStatus, "pending");
    assert.equal(app.value().feeCents, null);
    await act(async () => app.quotations[0].reject(new Error("provider unavailable")));
    assert.equal(app.value().quoteStatus, "error");
    assert.equal(app.value().feeCents, null);
    assert.equal(app.value().label, "Rua A, 10, Centro");
    await click(required(app.element, ".addr-quote-retry"));
    assert.equal(app.quotations.length, 2);
    await act(async () => app.quotations[1].resolve({ distanceKm: 1.5, feeCents: 650, outOfRange: false }));
    assert.equal(app.value().quoteStatus, "ready");
    assert.equal(app.value().feeCents, 650);
  } finally { await app.unmount(); }
});

test("acknowledging an approximate destination during quotation survives the accepted price", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[1]);
    await click(required(app.element, ".addr-chosen .addr-confirm input"));
    await act(async () => app.quotations[0].resolve({ distanceKm: 2.4, feeCents: 900, outOfRange: false }));
    assert.equal(app.value().confirmed, true);
    assert.equal(app.value().approximate, true);
    assert.equal(app.value().quoteStatus, "ready");
  } finally { await app.unmount(); }
});

test("a street-only result cannot certify a numbered door by moving its pin; unnumbered needs an explicit choice", async () => {
  const app = await picker();
  try {
    await click(app.element.querySelectorAll(".addr-option")[2]);
    assert.equal(app.value().addressComplete, false);
    assert.equal(required(app.element, ".addr-chosen .addr-confirm input").disabled, true);
    await app.move({ lat: -23.521, lng: -47.421 });
    assert.equal(app.value().addressComplete, false, "a coordinate is not a house number");
    await click(required(app.element, ".addr-side > div .addr-confirm input"));
    assert.equal(app.value().addressComplete, true);
    assert.equal(app.value().confirmed, false, "S/N remains an explicit human review");
    assert.match(app.value().label, /Rua C, S\/N/);
    await click(required(app.element, ".addr-chosen .addr-confirm input"));
    assert.equal(app.value().confirmed, true);
    await act(async () => app.quotations[2].resolve({ distanceKm: 3.2, feeCents: 950, outOfRange: false }));
    assert.equal(app.value().quoteStatus, "ready");
    assert.equal(app.value().confirmed, true);
  } finally { await app.unmount(); }
});

test("new delivery creation requires a complete reviewed address with a finished road quotation", async () => {
  let choose;
  let pay;
  let creates = 0;
  const { NewDeliveryModal } = loadComponent("components/delivery/NewDeliveryModal.tsx", {
    "react-i18next": translate,
    "@tanstack/react-query": {
      useQueryClient: () => ({}),
      useQuery: () => ({ data: [{ id: "meal", name: "Meal", isActive: true, priceCents: 1000 }] }),
      useMutation: () => ({ mutate: () => { creates += 1; } }),
    },
    "../../lib/api": { api: {} },
    "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
    "../../ui/press-origin": { applyPressOrigin() {} },
    "../../ui/formatters": { formatCurrency: (value) => String(value) },
    "./AddressPicker": { AddressPicker: (props) => { choose = props.onChange; return null; } },
    // O seletor de complementos arrasta o i18n real (ModifierSelector ->
    // menu.utils -> i18n/index); este teste e sobre o endereco, e o produto de
    // fixture nao tem grupo, entao o dialogo nunca abre.
    "../modifiers/ProductChoiceDialog": { ProductChoiceDialog: () => null },
    // A sugestao de cliente salvo e a forma de pagamento carregam sob demanda
    // com o proprio texto (o i18n real). Aqui as duas viram um esboco: a forma
    // de pagamento (a que tem `onChange`) entrega o controle ao teste.
    "../orders/order-edit-locale": {
      withOrderEditLocale: () => () =>
        Promise.resolve({
          default: (props) => {
            if (props.onChange) pay = props.onChange;
            return null;
          },
        }),
    },
  });
  const app = await mount(NewDeliveryModal, { token: "fixture", onClose() {} });
  try {
    const dialog = required(document.body, ".ndl-modal");
    await input(required(dialog, 'input[placeholder="delivery.new.customerPlaceholder"]'), "Cliente");
    await click(required(dialog, 'button[aria-label="delivery.new.addItemAria"]'));
    const submit = required(dialog, ".ndl-submit");
    const selected = { label: "Rua A, 10", lat: -23.5, lng: -47.4, distanceKm: 1, feeCents: null, outOfRange: false, pinned: false, precisionMeters: 10, confirmed: true, addressComplete: true };
    for (const quoteStatus of ["pending", "error"]) {
      await act(async () => choose({ ...selected, quoteStatus }));
      assert.equal(submit.disabled, true);
      assert.equal(required(dialog, ".ndl-total strong").textContent, "delivery.new.totalPending");
      await click(submit);
    }
    await act(async () => choose({ ...selected, feeCents: 650, quoteStatus: "ready", addressComplete: false }));
    assert.equal(submit.disabled, true);
    await act(async () => choose({ ...selected, feeCents: 650, quoteStatus: "ready", confirmed: false }));
    assert.equal(submit.disabled, true);
    assert.equal(creates, 0);
    await act(async () => choose({ ...selected, feeCents: 650, quoteStatus: "ready" }));
    // Endereco pronto, mas a forma de pagamento e obrigatoria na entrega
    // (07/11/2026): sem ela a comanda dizia "Confirmar com a loja".
    assert.equal(submit.disabled, true);
    await act(async () => {});
    assert.equal(typeof pay, "function", "a forma de pagamento aparece na entrega");
    await act(async () => pay({ paymentIntent: "CARD_ON_DELIVERY", cashTenderedCents: null }));
    assert.equal(submit.disabled, false);
    assert.equal(required(dialog, ".ndl-total strong").textContent, "1650");
    await click(submit);
    assert.equal(creates, 1);
  } finally { await app.unmount(); }
});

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
