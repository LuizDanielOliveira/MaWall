import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [canvasSource, floorStylesheet] = await Promise.all([
  readFile(
    new URL("../components/floor-map/FloorMapCanvas.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../features/floor/floor-v2.css", import.meta.url), "utf8"),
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
  assert.doesNotMatch(canvasSource, /new ResizeObserver\(updateViewportSize\)/);
});

test("floor canvas does not reserve a permanent transform layer", () => {
  assert.doesNotMatch(floorStylesheet, /will-change:\s*transform/);
});
