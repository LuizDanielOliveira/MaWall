import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [canvasSource, salonViewSource, liveSceneSource, floorStylesheet] =
  await Promise.all([
    readFile(
      new URL("../components/floor-map/FloorMapCanvas.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/floor-map/SalonView.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/floor-map/SalonLiveScene.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../features/floor/floor-v2.css", import.meta.url),
      "utf8",
    ),
  ]);

test("floor viewport batches resize measurements and commits only stable dimensions", () => {
  assert.match(canvasSource, /committedViewportSizeRef/);
  assert.match(canvasSource, /stableViewportFrames/);
  assert.match(
    canvasSource,
    /viewportResizeFrame = window\.requestAnimationFrame\(flushViewportSize\)/,
  );
  assert.match(
    canvasSource,
    /nextSize\.width === committedSize\.width[\s\S]*nextSize\.height === committedSize\.height/,
  );
  assert.match(
    canvasSource,
    /window\.cancelAnimationFrame\(viewportResizeFrame\)/,
  );
  assert.match(
    canvasSource,
    /const observer = new ResizeObserver\(queueViewportMeasurement\)/,
  );
  assert.match(canvasSource, /observer\.observe\(observedViewport\)/);
});

test("floor canvas does not reserve a permanent transform layer", () => {
  assert.doesNotMatch(floorStylesheet, /will-change:\s*transform/);
});

test("table tracking loop only runs for the fullscreen quick view", () => {
  assert.match(
    liveSceneSource,
    /if \(!quickView \|\| !selectedTableId\)[\s\S]*setPopoverPos\(null\)/,
  );
  assert.match(liveSceneSource, /\[quickView, selectedTableId, viewportRef\]/);
});

test("operational telemetry does not invalidate canonical floor geometry", () => {
  assert.match(
    salonViewSource,
    /const liveGeometry = useMemo<SalonSceneGeometry>\([\s\S]*\}, \[spatialPlan\]\);/,
  );
  assert.match(salonViewSource, /const liveObjectSignals = useMemo/);
  assert.doesNotMatch(
    salonViewSource,
    /\}, \[cockpit\.areaSignals, spatialPlan\]\);/,
  );
});
