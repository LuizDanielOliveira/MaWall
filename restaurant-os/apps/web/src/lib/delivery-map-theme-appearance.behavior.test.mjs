import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  flush,
  loadComponent,
  mount,
  React,
} from "./test-support/component-harness.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";
import {
  generateDeliverySnapshot,
  filterSnapshotForRequest,
} from "./testing/delivery-fixtures.mjs";
import {
  deliveryThemeToken,
  materializeDeliveryThemeTokens,
} from "./testing/delivery-theme-tokens.mjs";

function colorValue(expression, properties) {
  if (typeof expression === "string") return expression;
  assert.equal(expression[0], "match");
  assert.equal(expression[1][0], "get");
  const value = properties[expression[1][1]];
  for (let index = 2; index < expression.length - 1; index += 2) {
    if (expression[index] === value) return expression[index + 1];
  }
  return expression.at(-1);
}
const STATUS = {
  PENDING: "--ros-warning",
  ASSIGNED: "--ros-info",
  DISPATCHED: "--ros-table-payment",
  DELIVERED: "--ros-success",
  CANCELLED: "--ros-text-muted",
};
const COURIERS = [
  "--ros-info",
  "--ros-danger",
  "--ros-table-progress",
  "--ros-warning",
  "--ros-table-payment",
];
const ZONES = [
  "--ros-table-available",
  "--ros-table-occupied",
  "--ros-attention",
  "--ros-danger",
];

async function fixture(t, { motionClock = null, mixedGps = false } = {}) {
  document.documentElement.dataset.theme = "light";
  const restoreTokens = materializeDeliveryThemeTokens(window);
  t.after(restoreTokens);
  Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
    get: () => 1024,
    configurable: true,
  });
  Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
    get: () => 700,
    configurable: true,
  });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const now = Date.now();
  t.mock.method(Date, "now", () => motionClock?.now ?? now);
  const snapshot = filterSnapshotForRequest(
    generateDeliverySnapshot("operacao", 11, {
      now: new Date(now).toISOString(),
    }),
    false,
  );
  if (motionClock && !mixedGps)
    snapshot.couriers = snapshot.couriers.map((courier) => ({
      ...courier,
      position: null,
    }));
  const fake = createFakeMapboxGl({ stage: document.body });
  const translation = { t: (key) => key };
  const { MapboxDeliveryMap } = loadComponent(
    "components/delivery/MapboxDeliveryMap.tsx",
    {
      "react-i18next": { useTranslation: () => translation },
      "../../ui/formatters": { formatCurrency: String },
      "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => fake.gl },
    },
  );
  const { useCourierColors } = loadComponent(
    "components/delivery/use-courier-colors.ts",
  );
  let currentColors;
  function MapHarness({ themeName, ...mapProps }) {
    currentColors = useCourierColors(mapProps.couriers, themeName);
    return React.createElement(MapboxDeliveryMap, {
      ...mapProps,
      courierColor: currentColors,
    });
  }
  const location = [snapshot.origin.lng, snapshot.origin.lat];
  const line = [location, [location[0] + 0.01, location[1] + 0.01]];
  const selected = [];
  let props = {
    token: "pk.fixture",
    origin: snapshot.origin,
    zones: snapshot.deliveryConfig.zones,
    maxKm: snapshot.deliveryConfig.maxKm,
    deliveries: snapshot.deliveries,
    runs: snapshot.runs,
    couriers: snapshot.couriers,
    themeName: "light",
    selectedId: null,
    onSelect: (id) => selected.push(id),
    showDelivered: false,
    showZones: true,
    previewGeometry: line,
    simRoute: { lat: line[1][1], lng: line[1][0], geometry: line },
    planningActive: true,
    mapKind: "operational",
    perspective: "tilted",
    clockOffsetMs: 0,
    simSpeed: 1,
    reduceMotion: !motionClock,
    qualityMode: "full",
    frame: { top: 80, right: 16, bottom: 120, left: 380 },
    onFail: () => assert.fail("unexpected fallback"),
    reachability: [
      {
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              location,
              [location[0] + 0.01, location[1]],
              [location[0] + 0.01, location[1] + 0.01],
              location,
            ],
          ],
        },
        properties: { contour: 10 },
      },
    ],
  };
  const app = await mount(MapHarness, props);
  await flush();
  const map = fake.created[0];
  assert.ok(map);
  await act(async () => map.fire("style.load"));
  await flush();
  await flush();
  t.after(async () => {
    await app.unmount();
    delete document.documentElement.dataset.theme;
  });
  async function render(patch) {
    props = { ...props, ...patch };
    await app.render(props);
    await flush();
  }
  async function theme(value) {
    await act(async () => {
      document.documentElement.dataset.theme = value;
    });
    await render({ themeName: value });
  }
  function assertPalette(value) {
    const pins = map.getSource("rd-pins-light").data.features;
    assert.ok(pins.length > 0);
    for (const feature of pins)
      assert.equal(
        colorValue(
          map.getLayer("rd-pins-light-circle").paint["circle-color"],
          feature.properties,
        ),
        deliveryThemeToken(value, STATUS[feature.properties.status]),
      );
    for (const feature of map.getSource("rd-routes-base").data.features) {
      if (feature.properties.straight) continue;
      const run = snapshot.runs.find(
        (run) => run.id === feature.properties.runId,
      );
      const courierIndex = snapshot.couriers.findIndex(
        (courier) => courier.id === run.courierId,
      );
      assert.equal(
        colorValue(
          map.getLayer("rd-routes-remaining").paint["line-color"],
          feature.properties,
        ),
        deliveryThemeToken(value, COURIERS[courierIndex % COURIERS.length]),
      );
    }
    for (const [source, layer] of [
      ["rd-zones", "rd-zones-fill"],
      ["rd-reach", "rd-reach-fill"],
    ]) {
      for (const feature of map.getSource(source).data.features)
        assert.equal(
          colorValue(
            map.getLayer(layer).paint["fill-color"],
            feature.properties,
          ),
          deliveryThemeToken(value, ZONES[feature.properties.paletteIndex]),
        );
    }
    for (const layer of ["rd-preview-halo", "rd-preview-line"])
      assert.equal(
        map.getLayer(layer).paint["line-color"],
        deliveryThemeToken(value, "--ros-info"),
      );
    for (const layer of ["rd-sim-halo", "rd-sim-line"])
      assert.equal(
        map.getLayer(layer).paint["line-color"],
        deliveryThemeToken(value, "--ros-gold"),
      );
    for (const layer of [
      "rd-routes-casing",
      "rd-routes-flow",
      "rd-routes-straight",
    ])
      assert.equal(
        map.getLayer(layer).paint["line-color"],
        value === "dark" ? "rgb(246, 243, 238)" : "rgb(24, 21, 19)",
      );
  }
  return {
    app,
    map,
    fake,
    snapshot,
    render,
    theme,
    selected,
    assertPalette,
    colors: () => currentColors,
  };
}

test("distinct warm themes change one SDK config and appearance, never GeoJSON, camera, marker nodes or motion pose", async (t) => {
  const f = await fixture(t);
  f.assertPalette("light");
  const visualNodes = f.fake.markers
    .map((marker) => [
      marker,
      marker.element.querySelector(".rd-mbx-content")?.firstElementChild,
    ])
    .filter(([, node]) => node);
  const markerColors = visualNodes
    .map(([, node]) => {
      const token = [...Object.values(STATUS), ...COURIERS, "--ros-gold"].find(
        (name) =>
          deliveryThemeToken("light", name) ===
          node.style.getPropertyValue("--rd"),
      );
      return { node, token };
    })
    .filter(({ token }) => token);
  assert.ok(markerColors.length > 0, "exercise coloured marker surfaces");
  const pin = f.fake
    .aliveMarkers()
    .find((marker) => marker.element.querySelector(".rd-pin-drop"));
  pin.element.focus();
  const focus = document.activeElement;
  const sources = new Map(
    [...f.map.sources].map(([id, source]) => [id, source.data]),
  );
  for (const value of ["dark", "light", "dark"]) {
    const configAt = f.map.configWrites.length;
    const paintsAt = f.map.paints.length;
    const writes = new Map(f.map.setDataCalls);
    const cameraAt = f.map.camera.length;
    const markerCount = f.fake.markers.length;
    const positions = f.fake.markers.map((marker) => marker.history.length);
    await f.theme(value);
    assert.deepEqual(f.map.configWrites.slice(configAt), [
      ["basemap", "lightPreset", value === "dark" ? "night" : "day"],
    ]);
    assert.deepEqual(
      f.map.setDataCalls,
      writes,
      "theme cannot resend coordinates, including zones/reach/preview/simulation",
    );
    assert.equal(f.map.camera.length, cameraAt);
    assert.equal(f.fake.created.length, 1);
    assert.equal(f.fake.markers.length, markerCount);
    assert.equal(document.activeElement, focus);
    for (const [marker, node] of visualNodes)
      assert.equal(
        marker.element.querySelector(".rd-mbx-content")?.firstElementChild,
        node,
        "visual node survives recolour",
      );
    assert.deepEqual(
      f.fake.markers.map((marker) => marker.history.length),
      positions,
      "colour does not reposition markers",
    );
    for (const [id, data] of sources)
      assert.equal(f.map.getSource(id).data, data);
    for (const { node, token } of markerColors) {
      assert.equal(
        node.style.getPropertyValue("--rd"),
        deliveryThemeToken(value, token),
      );
    }
    f.assertPalette(value);
    const paints = f.map.paints.slice(paintsAt);
    assert.equal(
      new Set(paints.map((write) => JSON.stringify(write))).size,
      paints.length,
      "each distinct appearance value is written at most once; courier colours can settle after the root theme",
    );
    assert.ok(
      paints.every(([, property]) =>
        [
          "line-color",
          "fill-color",
          "circle-color",
          "line-gradient",
          "text-color",
          "text-halo-color",
        ].includes(property),
      ),
      "appearance cannot rewrite animation progress or opacity",
    );
    t.diagnostic(
      `warm ${value}: config=1; paints=${paints.length}; GeoJSON writes=0`,
    );
  }
  pin.element.click();
  assert.equal(f.selected.length, 1, "the same marker remains interactive");
});

test("active motion preserves its scheduler, pose and phase through ten GPS updates and a distinct theme change", async (t) => {
  const clock = { now: Date.now(), elapsed: 0 };
  let nextId = 0;
  const frames = new Map(),
    timers = new Map();
  t.mock.method(window, "requestAnimationFrame", (callback) => {
    const id = ++nextId;
    frames.set(id, callback);
    return id;
  });
  t.mock.method(window, "cancelAnimationFrame", (id) => frames.delete(id));
  t.mock.method(window, "setTimeout", (callback, delay) => {
    const id = ++nextId;
    timers.set(id, { callback, at: clock.elapsed + delay });
    return id;
  });
  t.mock.method(window, "clearTimeout", (id) => timers.delete(id));
  t.mock.method(performance, "now", () => clock.elapsed);
  const advance = async (milliseconds) => {
    await act(async () => {
      clock.now += milliseconds;
      clock.elapsed += milliseconds;
      for (const [id, timer] of [...timers])
        if (timer.at <= clock.elapsed) {
          timers.delete(id);
          timer.callback();
        }
      for (const [id, callback] of [...frames]) {
        frames.delete(id);
        callback(clock.elapsed);
      }
    });
  };
  const f = await fixture(t, { motionClock: clock, mixedGps: true });
  for (let step = 0; step < 8; step++) await advance(125);
  const initialPaintsAt = f.map.paints.length;
  for (let step = 0; step < 8; step++) await advance(125);
  const initialFramePaints = f.map.paints.length - initialPaintsAt;
  const moving = f.fake
    .aliveMarkers()
    .filter(
      (marker) =>
        marker.element.matches(".is-moving") &&
        marker.element.querySelector(".rd-veh"),
    );
  assert.ok(moving.length > 0, "exercise real, visible vehicles in motion");
  const pose = () =>
    moving.map((marker) => ({
      coords: [...marker.coords],
      bearing: marker.element
        .querySelector(".rd-veh")
        .style.getPropertyValue("--bearing"),
      node: marker.element.querySelector(".rd-veh"),
      writes: marker.history.length,
    }));
  const trim = () =>
    [...f.map.layers]
      .filter(
        ([, layer]) =>
          layer.paint?.["line-trim-offset"]?.[0] > 0 &&
          layer.paint["line-trim-offset"][0] < 1,
      )
      .map(([id, layer]) => [id, layer.paint["line-trim-offset"][0]]);
  const beforePose = pose(),
    beforeTrim = trim();
  assert.ok(
    beforePose.some(({ bearing }) => bearing.endsWith("deg")),
    "exercise a measured vehicle bearing",
  );
  assert.ok(
    beforeTrim.length > 0,
    "exercise an in-progress route, not an arrived vehicle",
  );
  const timerIds = [...timers.keys()],
    frameIds = [...frames.keys()],
    dataWrites = new Map(f.map.setDataCalls),
    cameraAt = f.map.camera.length;
  const initialColors = f.colors();
  const flowPhase = f.map.getLayer("rd-routes-flow").paint["line-dasharray"];
  const liveCouriers = f.snapshot.couriers.filter(
    (courier) => courier.position,
  );
  assert.ok(
    liveCouriers.length > 0,
    "exercise GPS alongside simulated vehicles",
  );
  for (let round = 1; round <= 10; round++) {
    await f.render({
      couriers: f.snapshot.couriers.map((courier) =>
        courier.position
          ? {
              ...courier,
              position: {
                lat: courier.position.lat + round * 0.000001,
                lng: courier.position.lng + round * 0.000001,
              },
              lastPositionAt: new Date(clock.now - 1_000 + round).toISOString(),
            }
          : courier,
      ),
    });
    assert.equal(f.colors(), initialColors, `GPS ${round}: colour identity`);
    assert.deepEqual([...timers.keys()], timerIds, `GPS ${round}: same timer`);
    assert.deepEqual([...frames.keys()], frameIds, `GPS ${round}: same RAF`);
    assert.deepEqual(pose(), beforePose, `GPS ${round}: simulated pose intact`);
    assert.deepEqual(trim(), beforeTrim, `GPS ${round}: progress intact`);
    assert.deepEqual(
      f.map.getLayer("rd-routes-flow").paint["line-dasharray"],
      flowPhase,
      `GPS ${round}: flow phase intact`,
    );
    assert.deepEqual(
      f.map.setDataCalls,
      dataWrites,
      `GPS ${round}: no geometry`,
    );
    assert.equal(f.map.camera.length, cameraAt, `GPS ${round}: camera intact`);
  }
  await f.theme("dark");
  assert.deepEqual(
    pose(),
    beforePose,
    "recolour leaves the exact moving pose and DOM intact",
  );
  assert.deepEqual(trim(), beforeTrim, "recolour cannot reset route progress");
  assert.deepEqual(
    [...timers.keys()],
    timerIds,
    "appearance does not restart the movement timer",
  );
  assert.deepEqual(f.map.setDataCalls, dataWrites);
  assert.equal(f.map.camera.length, cameraAt);
  f.assertPalette("dark");
  const paintsAt = f.map.paints.length;
  for (let step = 0; step < 8; step++) await advance(125);
  const afterTrim = new Map(trim());
  assert.ok(
    beforeTrim.some(([id, progress]) => afterTrim.get(id) > progress),
    "the same route continues forward",
  );
  assert.ok(
    moving.some(
      (marker, index) => marker.history.length > beforePose[index].writes,
    ),
    "the same vehicle continues moving",
  );
  const framePaints = f.map.paints.slice(paintsAt);
  assert.ok(framePaints.length > 0, "frames actually run");
  assert.ok(
    framePaints.every(
      ([, property]) =>
        property === "line-trim-offset" || property === "line-dasharray",
    ),
    "only movement paint is written during frames; appearance is not rewritten",
  );
  const noOpAt = f.map.paints.length;
  await f.render({});
  assert.equal(
    f.map.paints.length,
    noOpAt,
    "identical rerender performs zero paint writes",
  );
  t.diagnostic(
    `8 motion steps before/after theme: ${initialFramePaints}/${framePaints.length} paints; appearance paints per frame: 0`,
  );
  const live = liveCouriers[0];
  const liveMarker = f.fake
    .aliveMarkers()
    .find((marker) => marker.element.querySelector(".rd-veh.is-live"));
  const darkColors = f.colors();
  await f.render({
    couriers: f.snapshot.couriers.map((courier) => ({
      ...courier,
      ...(courier.id === live.id
        ? { name: "Nome Corrigido", vehicle: "CAR" }
        : {}),
    })),
  });
  assert.equal(
    f.colors(),
    darkColors,
    "profile changes do not recolour the fleet",
  );
  assert.ok(liveMarker.onMap, "the live marker is retained");
  assert.ok(
    liveMarker.element.querySelector(".rd-veh-glass"),
    "the new vehicle is rendered",
  );
  assert.equal(
    liveMarker.element.querySelector(".rd-veh-tag b").textContent,
    "NC",
  );
  assert.deepEqual(
    f.map.setDataCalls,
    dataWrites,
    "profile updates do not resend geometry",
  );
  const run = f.snapshot.runs.find((run) => {
    const progress = f.map.getLayer(`rd-veh-${run.id}-traveled`)?.paint[
      "line-trim-offset"
    ]?.[0];
    return (
      progress > 0 &&
      progress < 1 &&
      f.snapshot.couriers.some(
        (courier) => courier.id === run.courierId && !courier.position,
      )
    );
  });
  assert.ok(run, "exercise a simulated courier profile change");
  const vehicle = f.snapshot.couriers.find(
    (courier) => courier.id === run.courierId,
  );
  const nextVehicle = vehicle.vehicle === "CAR" ? "BIKE" : "CAR";
  const beforeVehicleTimers = [...timers.keys()];
  await f.render({
    couriers: f.snapshot.couriers.map((courier) =>
      courier.id === vehicle.id
        ? { ...courier, vehicle: nextVehicle }
        : courier,
    ),
  });
  assert.notDeepEqual(
    [...timers.keys()],
    beforeVehicleTimers,
    "a real vehicle change is reconciled and rearms simulation",
  );
  assert.equal(f.colors(), darkColors);
  assert.deepEqual(
    f.map.setDataCalls,
    dataWrites,
    "vehicle changes reuse route geometry",
  );
  const progressBefore = f.map.getLayer(`rd-veh-${run.id}-traveled`).paint[
    "line-trim-offset"
  ][0];
  for (let step = 0; step < 80; step++) await advance(125);
  assert.ok(
    f.map.getLayer(`rd-veh-${run.id}-traveled`).paint["line-trim-offset"][0] >
      progressBefore,
    "changed vehicle continues along the same route",
  );
});

test("style replacement and restored context reapply current colours/config without moving the camera", async (t) => {
  const f = await fixture(t);
  await f.theme("dark");
  const cameraAt = f.map.camera.length;
  await f.render({ mapKind: "satellite" });
  assert.match(f.map.style, /standard-satellite$/);
  // Model SDK style ownership faithfully: custom layers/sources/config vanish.
  f.map.layers.clear();
  f.map.sources.clear();
  f.map.config.clear();
  let configAt = f.map.configWrites.length;
  await act(async () => f.map.fire("style.load"));
  await flush();
  await flush();
  assert.deepEqual(f.map.configWrites.slice(configAt), [
    ["basemap", "lightPreset", "night"],
    ["basemap", "showPointOfInterestLabels", false],
    ["basemap", "showTransitLabels", false],
  ]);
  f.assertPalette("dark");
  assert.equal(f.map.camera.length, cameraAt);
  const dataWrites = new Map(f.map.setDataCalls);
  // Restoration keeps SDK logical layers. Discard the observed paint/config to
  // prove application restore does not rely on the prior writer cache.
  for (const layer of f.map.layers.values()) layer.paint = {};
  f.map.config.clear();
  configAt = f.map.configWrites.length;
  await act(async () => f.map.fire("webglcontextrestored"));
  await flush();
  await flush();
  f.assertPalette("dark");
  assert.equal(f.map.config.get("lightPreset"), "night");
  assert.equal(f.map.configWrites.length - configAt, 3);
  assert.deepEqual(
    f.map.setDataCalls,
    dataWrites,
    "restoration recolour does not resend intact geometry",
  );
  assert.equal(f.map.camera.length, cameraAt);
  assert.equal(f.fake.created.length, 1);
});

test("paint writer retries failures and ignores absent layers; current map config remains authoritative", async () => {
  const { createMapPaintWriter, mapColorExpression } = loadComponent(
    "components/delivery/map-appearance.ts",
  );
  const writer = createMapPaintWriter();
  let present = false,
    fail = true,
    writes = 0;
  const map = {
    getLayer: () => (present ? {} : null),
    setPaintProperty() {
      writes++;
      if (fail) throw new Error("style busy");
    },
  };
  writer.set(map, "pins", "circle-color", "#fff");
  assert.equal(writes, 0);
  present = true;
  assert.throws(
    () => writer.set(map, "pins", "circle-color", "#fff"),
    /style busy/,
  );
  fail = false;
  writer.set(map, "pins", "circle-color", "#fff");
  assert.equal(writes, 2);
  writer.set(map, "pins", "circle-color", "#fff");
  assert.equal(writes, 2);
  writer.clear();
  writer.set(map, "pins", "circle-color", "#fff");
  assert.equal(writes, 3);
  assert.equal(mapColorExpression("status", [], "#fff"), "#fff");
});
