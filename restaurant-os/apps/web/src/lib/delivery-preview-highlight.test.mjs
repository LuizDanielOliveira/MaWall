import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const directory = new URL("../components/delivery/", import.meta.url);
const [helperSource, mapSource, cameraSource, geoSource] = await Promise.all(
  [
    "delivery-preview-highlight.ts",
    "MapboxDeliveryMap.tsx",
    "delivery-map-camera.ts",
    "geo-sim.ts",
  ].map((file) => readFile(new URL(file, directory), "utf8")),
);
const moduleUrl = (source) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
};
const { createDeliveryPreviewHighlight } = await import(
  moduleUrl(helperSource)
);
const parsedMap = ts.createSourceFile(
  "MapboxDeliveryMap.tsx",
  mapSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const parsedGeo = ts.createSourceFile(
  "geo-sim.ts",
  geoSource,
  ts.ScriptTarget.Latest,
  true,
);
const declaration = (file, name) => {
  const node = file.statements.find(
    (item) =>
      item.name?.getText(file) === name ||
      (ts.isVariableStatement(item) &&
        item.declarationList.declarations.some(
          (entry) => entry.name.getText(file) === name,
        )),
  );
  assert.ok(node, `missing declaration ${name}`);
  return node.getText(file);
};
let previewEffect;
function findPreviewEffect(node) {
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(parsedMap) === "useEffect" &&
    ts.isArrowFunction(node.arguments[0]) &&
    node.arguments[0].body
      .getText(parsedMap)
      .includes("ensurePreviewLayers(map)")
  ) {
    previewEffect = node.arguments[0].body.getText(parsedMap);
  }
  ts.forEachChild(node, findPreviewEffect);
}
findPreviewEffect(parsedMap);
assert.ok(previewEffect);
const definitions = [
  "PREVIEW_SOURCE",
  "PREVIEW_HALO",
  "PREVIEW_LINE",
  "PREVIEW_FLOW",
  "toLngLat",
  "emptyCollection",
  "lineFeature",
  "lineLayer",
  "ensurePreviewLayers",
].map((name) => declaration(parsedMap, name));
const { reconcile } = await import(
  moduleUrl(`
    import { deliveryCameraTransition } from ${JSON.stringify(moduleUrl(cameraSource))};
    const deliveryPalette = () => ({ routeSelected: "#3878ed" });
    ${declaration(parsedGeo, "capRoutePoints")}
    ${definitions.join("\n")}
    export function reconcile({
      map, gl, styleReady, liveMapRef, previewGeometry, previewHighlight,
      previewDataSignature, previewFitSignature, reduceMotion, surfaceVisible,
      fitPadding,
    }) ${previewEffect}
  `)
);

function fixture({ reduceMotion = false, visible = true } = {}) {
  const layers = new Map();
  const sources = new Map();
  const renders = new Set();
  const paints = [];
  const data = [];
  const camera = [];
  const map = {
    pitch: 43,
    bearing: 23,
    getPitch() {
      return this.pitch;
    },
    getBearing() {
      return this.bearing;
    },
    getLayer: (id) => layers.get(id),
    addLayer(layer) {
      layers.set(layer.id, layer);
    },
    getSource: (id) => sources.get(id),
    addSource(id) {
      sources.set(id, { setData: (value) => data.push(value) });
    },
    setPaintProperty(id, property, value) {
      assert.ok(layers.has(id), `paint on missing layer ${id}`);
      paints.push({ id, property, value });
      layers.get(id).paint[property] = value;
    },
    on(event, callback) {
      assert.equal(event, "render");
      renders.add(callback);
      return this;
    },
    off(event, callback) {
      assert.equal(event, "render");
      renders.delete(callback);
      return this;
    },
    fitBounds(bounds, options) {
      camera.push({ points: bounds.points, options });
    },
  };
  const state = {
    map,
    gl: {
      LngLatBounds: class {
        points = [];
        extend(point) {
          this.points.push(point);
        }
      },
    },
    styleReady: true,
    liveMapRef: { current: map },
    previewGeometry: [
      [-46.62, -23.55],
      [-46.615, -23.548],
      [-46.61, -23.54],
    ],
    previewHighlight: {
      current: createDeliveryPreviewHighlight(map, "rd-preview-flow"),
    },
    previewDataSignature: { current: "" },
    previewFitSignature: { current: "" },
    reduceMotion,
    surfaceVisible: visible,
    fitPadding: () => ({ left: 448, right: 32, top: 96, bottom: 32 }),
  };
  return {
    state,
    map,
    layers,
    renders,
    paints,
    data,
    camera,
    update(patch = {}) {
      Object.assign(state, patch);
      reconcile(state);
    },
    render() {
      for (const callback of [...renders]) callback();
    },
  };
}

test("preview shows the entire route immediately, then native emphasis, readable at night", () => {
  const view = fixture();
  view.update();
  assert.deepEqual(
    view.data[0].features[0].geometry.coordinates,
    view.state.previewGeometry,
  );
  for (const id of ["rd-preview-halo", "rd-preview-line", "rd-preview-flow"])
    assert.equal(view.layers.get(id).paint["line-emissive-strength"], 1);
  assert.equal(
    view.layers.get("rd-preview-line").paint["line-color"],
    "#3878ed",
  );
  assert.equal(view.layers.get("rd-preview-line").paint["line-opacity"], 0.98);
  assert.equal(view.layers.get("rd-preview-halo").paint["line-opacity"], 0.16);
  assert.equal(view.layers.get("rd-preview-flow").paint["line-opacity"], 0);
  assert.equal(view.renders.size, 1);
  view.render();
  const flow = view.layers.get("rd-preview-flow").paint;
  assert.deepEqual(flow["line-opacity-transition"], {
    duration: 420,
    delay: 0,
  });
  assert.deepEqual(flow["line-width-transition"], { duration: 420, delay: 0 });
  assert.equal(flow["line-opacity"], 0.82);
  assert.equal(flow["line-width"], 2);
  assert.equal(view.renders.size, 0);
  assert.equal(view.data.length, 1);
  assert.equal(view.camera[0].options.pitch, 43);
  assert.equal(view.camera[0].options.bearing, 23);
  assert.ok(view.paints.every((write) => write.id === "rd-preview-flow"));
});

test("equal geometry from refetch neither interrupts pending emphasis nor replays it", () => {
  const view = fixture();
  view.update();
  const pending = [...view.renders][0];
  const before = view.paints.length;
  view.update({
    previewGeometry: view.state.previewGeometry.map((point) => [...point]),
  });
  assert.equal([...view.renders][0], pending);
  assert.equal(view.paints.length, before);
  view.render();
  const after = view.paints.length;
  for (let index = 0; index < 4; index++) {
    view.update({
      previewGeometry: view.state.previewGeometry.map((point) => [...point]),
    });
    view.render();
  }
  assert.equal(view.paints.length, after);
  assert.equal(view.data.length, 1);
  assert.equal(view.camera.length, 1);
});

test("reduced motion and hidden surfaces render the final route without animation", () => {
  for (const settings of [{ reduceMotion: true }, { visible: false }]) {
    const view = fixture(settings);
    view.update();
    assert.equal(view.renders.size, 0);
    const flow = view.layers.get("rd-preview-flow").paint;
    assert.equal(flow["line-opacity"], 0.82);
    assert.equal(flow["line-width"], 2);
    assert.equal(flow["line-opacity-transition"].duration, 0);
    const writes = view.paints.length;
    view.update({ reduceMotion: false, surfaceVisible: true });
    assert.equal(view.paints.length, writes);
    assert.equal(view.renders.size, 0);
    assert.equal(view.camera.length, 1);
  }
});

test("hiding or reducing motion settles pending and active emphasis without replay", () => {
  for (const patch of [{ reduceMotion: true }, { surfaceVisible: false }]) {
    for (const alreadyRendered of [false, true]) {
      const view = fixture();
      view.update();
      const lateRender = [...view.renders][0];
      if (alreadyRendered) view.render();
      view.update(patch);
      assert.equal(view.renders.size, 0);
      assert.equal(
        view.layers.get("rd-preview-flow").paint["line-opacity-transition"]
          .duration,
        0,
      );
      const writes = view.paints.length;
      lateRender();
      view.update({ reduceMotion: false, surfaceVisible: true });
      assert.equal(view.paints.length, writes);
      assert.equal(view.data.length, 1);
      assert.equal(view.camera.length, 1);
    }
  }
});

test("changing the route replaces one pending reveal and preserves the user's current pitch and bearing", () => {
  const view = fixture();
  view.update();
  const stale = [...view.renders][0];
  view.map.pitch = 28;
  view.map.bearing = -41;
  view.update({
    previewGeometry: [
      [-46.62, -23.55],
      [-46.6, -23.53],
    ],
  });
  assert.equal(view.renders.size, 1);
  assert.notEqual([...view.renders][0], stale);
  const writes = view.paints.length;
  stale();
  assert.equal(view.paints.length, writes);
  assert.equal(view.data.length, 2);
  assert.equal(view.camera.length, 2);
  assert.equal(view.camera[1].options.pitch, 28);
  assert.equal(view.camera[1].options.bearing, -41);
  view.render();
  assert.equal(view.renders.size, 0);
});

test("closing a planner clears its route and disposal never touches a destroyed style", () => {
  const view = fixture();
  view.update();
  const stale = [...view.renders][0];
  view.update({ previewGeometry: null });
  assert.equal(view.renders.size, 0);
  assert.deepEqual(view.data.at(-1).features, []);
  const writes = view.paints.length;
  stale();
  assert.equal(view.paints.length, writes);
  view.update({
    previewGeometry: [
      [-46.62, -23.55],
      [-46.61, -23.54],
    ],
  });
  const pending = [...view.renders][0];
  view.state.previewHighlight.current.dispose();
  view.map.getLayer = () => {
    throw new Error("destroyed style");
  };
  assert.equal(view.renders.size, 0);
  assert.doesNotThrow(() => pending());
  assert.doesNotThrow(() => view.state.previewHighlight.current.dispose());
});
