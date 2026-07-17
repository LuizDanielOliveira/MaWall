import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createFloorSceneState,
  floorCameraViewBox,
  floorSceneReducer,
} from "../components/floor-map/floor-scene-state.ts";

const [sceneSource, viewSource, floorStyles] = await Promise.all([
  readFile(
    new URL("../components/floor-map/SalonLiveScene.tsx", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL("../components/floor-map/SalonView.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../features/floor/floor-v2.css", import.meta.url), "utf8"),
]);

test("one hundred table selections and telemetry updates preserve camera identity", () => {
  let state = createFloorSceneState({ width: 1_200, height: 760 });
  state = floorSceneReducer(state, { type: "zoom", zoom: 1.75 });
  state = floorSceneReducer(state, {
    type: "pan",
    deltaX: 87,
    deltaY: -42,
  });
  const camera = state.camera;
  const viewBox = floorCameraViewBox(state);
  const geometry = state.bounds;

  for (let index = 0; index < 100; index += 1) {
    state = floorSceneReducer(state, {
      type: "select",
      tableId: `table-${index % 16}`,
    });
    state = floorSceneReducer(state, {
      type: "telemetry",
      version: index + 1,
    });
    assert.strictEqual(state.camera, camera);
    assert.strictEqual(state.bounds, geometry);
    assert.deepEqual(floorCameraViewBox(state), viewBox);
  }

  state = floorSceneReducer(state, { type: "select", tableId: null });
  assert.strictEqual(state.camera, camera);
  assert.strictEqual(state.bounds, geometry);
  assert.deepEqual(floorCameraViewBox(state), viewBox);
});

test("only explicit camera actions can alter the SVG viewBox", () => {
  const initial = createFloorSceneState({ width: 900, height: 620 });
  const selected = floorSceneReducer(initial, {
    type: "select",
    tableId: "table-4",
  });
  const telemetry = floorSceneReducer(selected, {
    type: "telemetry",
    version: 27,
  });

  assert.deepEqual(floorCameraViewBox(initial), floorCameraViewBox(selected));
  assert.deepEqual(floorCameraViewBox(initial), floorCameraViewBox(telemetry));

  const zoomed = floorSceneReducer(telemetry, { type: "zoom", zoom: 1.4 });
  assert.notDeepEqual(floorCameraViewBox(initial), floorCameraViewBox(zoomed));
});

test("operational floor exposes an auditable single SVG scene and overlay surfaces", () => {
  assert.match(sceneSource, /data-floor-scene="svg"/);
  assert.match(sceneSource, /data-camera-x=/);
  assert.match(sceneSource, /data-camera-y=/);
  assert.match(sceneSource, /data-camera-zoom=/);
  assert.match(sceneSource, /data-floor-table-id=\{table\.id\}/);
  assert.match(sceneSource, /data-floor-geometry-x=\{table\.x\}/);
  assert.match(sceneSource, /data-floor-inspector=/);
  assert.match(sceneSource, /data-floor-inspector-close/);
  assert.match(sceneSource, /data-floor-movement-dock/);
  assert.doesNotMatch(viewSource, /data-legacy-floor-table-id/);
  assert.doesNotMatch(viewSource, /is-legacy-surface/);
  assert.doesNotMatch(viewSource, /false && surfaceMode === "spatial"/);
});

test("short viewport layout reserves a real row for movements", () => {
  assert.match(
    floorStyles,
    /--salon-live-frame-height:\s*clamp\(\s*330px,\s*calc\(100dvh - 174px - clamp\(40px, 5vw, 76px\)\),\s*860px\s*\)/,
  );
  assert.match(
    floorStyles,
    /--salon-live-frame-height:\s*clamp\(300px,\s*calc\(100dvh - 336px\),\s*680px\)/,
  );
  assert.match(
    floorStyles,
    /\.ros-floor-v3 \.salon-live-viewport\s*\{[\s\S]*?grid-template-rows:\s*minmax\(0, 1fr\) auto/,
  );
  assert.match(
    floorStyles,
    /\.ros-floor-v3 \.salon-live-movement-dock\s*\{[\s\S]*?position:\s*relative;[\s\S]*?grid-row:\s*2;/,
  );
  const viewportBlock = floorStyles.match(
    /\.ros-floor-v3 \.salon-live-viewport\s*\{[^}]*\}/,
  )?.[0];
  assert.ok(viewportBlock);
  assert.doesNotMatch(viewportBlock, /linear-gradient/);
});
