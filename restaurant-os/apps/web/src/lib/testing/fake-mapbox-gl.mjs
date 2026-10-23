import assert from "node:assert/strict";

/**
 * UM SDK DO MAPBOX DE MENTIRA QUE CONTA (Entregas V3, incremento 7).
 *
 * Os dubles de `map-engine-lifecycle.test.mjs` e de
 * `o-mapa-mostra-agora.behavior.test.mjs`, juntos numa fabrica para as provas
 * funcionais de desempenho: cada arquivo de teste cria o seu, com estado
 * proprio. O `Map` anota `on`/`off` (e recusa `off` de listener que nao
 * existe), cada `setData` por fonte, cada `addSource`/`removeSource`, cada
 * comando de camera e cada `new Map`; o `Marker` entra no DOM (`stage`) ao
 * `addTo` e sai ao `remove`, e guarda o historico de `setLngLat`.
 *
 * `failOn` simula o SDK indisponivel de verdade: `"construct"` faz o
 * construtor lancar como o `new Map` sem WebGL ("Failed to initialize
 * WebGL"). O carregamento do SDK que falha e do teste (o `loadMapboxGl`
 * dublado rejeita).
 */
export function createFakeMapboxGl({ stage = null, failOn = null } = {}) {
  const created = [];
  const markers = [];
  const state = { failOn, constructs: 0 };

  class FakeMap {
    constructor(options) {
      state.constructs += 1;
      if (state.failOn === "construct") {
        throw new Error("Failed to initialize WebGL");
      }
      created.push(this);
      this.options = options;
      this.handlers = new Map();
      this.sources = new Map();
      this.layers = new Map();
      this.config = new Map();
      this.configWrites = [];
      this.paints = [];
      this.camera = [];
      this.setDataCalls = new Map();
      this.sourceAdds = 0;
      this.removed = false;
      this.resizes = 0;
      this.center = { lng: options.center[0], lat: options.center[1] };
      this.zoom = options.zoom;
      this.pitch = options.pitch ?? 0;
      this.bearing = options.bearing ?? 0;
      this.queryHits = [];
    }
    get listenerCount() {
      let total = 0;
      for (const list of this.handlers.values()) total += list.length;
      return total;
    }
    on(type, fn) {
      if (!this.handlers.has(type)) this.handlers.set(type, []);
      this.handlers.get(type).push(fn);
      return this;
    }
    once(type, fn) {
      const wrapped = (event) => {
        this.off(type, wrapped);
        fn(event);
      };
      return this.on(type, wrapped);
    }
    off(type, fn) {
      const list = this.handlers.get(type);
      const index = list ? list.indexOf(fn) : -1;
      assert.notEqual(index, -1, `off("${type}") de um listener que nao existe`);
      list.splice(index, 1);
      return this;
    }
    fire(type, event = { type }) {
      for (const fn of [...(this.handlers.get(type) ?? [])]) fn(event);
    }
    remove() {
      assert.equal(this.removed, false, "Map removido duas vezes");
      this.removed = true;
    }
    resize() {
      this.resizes += 1;
    }
    addSource(id, spec) {
      assert.ok(!this.sources.has(id), `source duplicada: ${id}`);
      this.sourceAdds += 1;
      const source = {
        spec,
        data: spec.data,
        setData: (data) => {
          source.data = data;
          this.setDataCalls.set(id, (this.setDataCalls.get(id) ?? 0) + 1);
        },
      };
      this.sources.set(id, source);
    }
    getSource(id) {
      return this.sources.get(id);
    }
    removeSource(id) {
      this.sources.delete(id);
    }
    addLayer(layer) {
      assert.ok(!this.layers.has(layer.id), `layer duplicada: ${layer.id}`);
      this.layers.set(layer.id, layer);
    }
    getLayer(id) {
      return this.layers.get(id);
    }
    removeLayer(id) {
      this.layers.delete(id);
    }
    setPaintProperty(id, name, value) {
      this.paints.push([id, name, value]);
      const layer = this.layers.get(id);
      if (layer) layer.paint = { ...layer.paint, [name]: value };
    }
    setLayoutProperty() {}
    setStyle(style) {
      this.style = style;
    }
    getStyle() {
      return { layers: [...this.layers.values()] };
    }
    setConfigProperty(_importId, name, value) {
      this.configWrites.push([_importId, name, value]);
      this.config.set(name, value);
    }
    getConfigProperty(_importId, name) {
      return this.config.get(name);
    }
    fitBounds(_bounds, options) {
      this.camera.push(["fitBounds", options]);
    }
    jumpTo(options) {
      this.camera.push(["jumpTo", options]);
    }
    panTo(_center, options) {
      this.camera.push(["panTo", options]);
    }
    easeTo(options) {
      this.camera.push(["easeTo", options]);
    }
    getBounds() {
      return {
        getWest: () => this.center.lng - 0.5,
        getEast: () => this.center.lng + 0.5,
        getSouth: () => this.center.lat - 0.5,
        getNorth: () => this.center.lat + 0.5,
      };
    }
    getCenter() {
      return this.center;
    }
    getZoom() {
      return this.zoom;
    }
    getPitch() {
      return this.pitch;
    }
    getBearing() {
      return this.bearing;
    }
    isStyleLoaded() {
      return true;
    }
    loaded() {
      return true;
    }
    isMoving() {
      return false;
    }
    queryRenderedFeatures() {
      return this.queryHits;
    }
  }

  class FakeMarker {
    constructor({ element }) {
      markers.push(this);
      this.element = element;
      this.onMap = null;
      this.history = [];
    }
    setLngLat(coords) {
      this.coords = coords;
      this.history.push([...coords]);
      return this;
    }
    addTo(map) {
      assert.ok(this.coords, "addTo antes de setLngLat");
      this.onMap = map;
      stage?.append(this.element);
      return this;
    }
    remove() {
      this.onMap = null;
      this.element.remove();
      return this;
    }
    getElement() {
      return this.element;
    }
  }

  class FakeBounds {
    constructor() {
      this.points = [];
    }
    extend(point) {
      this.points.push(point);
      return this;
    }
    isEmpty() {
      return this.points.length === 0;
    }
    getWest() {
      return Math.min(...this.points.map((p) => p[0]));
    }
    getEast() {
      return Math.max(...this.points.map((p) => p[0]));
    }
    getSouth() {
      return Math.min(...this.points.map((p) => p[1]));
    }
    getNorth() {
      return Math.max(...this.points.map((p) => p[1]));
    }
  }

  const gl = {
    accessToken: "",
    Map: FakeMap,
    Marker: FakeMarker,
    LngLatBounds: FakeBounds,
  };
  return {
    gl,
    created,
    markers,
    state,
    aliveMaps: () => created.filter((map) => !map.removed),
    aliveMarkers: () => markers.filter((marker) => marker.onMap !== null),
  };
}
