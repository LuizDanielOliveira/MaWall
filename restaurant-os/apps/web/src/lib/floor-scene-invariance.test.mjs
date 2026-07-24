import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  ensureFloorTargetVisible,
  fitFloorCamera,
  floorCameraViewBox,
  floorViewportBucket,
  zoomFloorCameraAtPoint,
} from "../components/floor-map/floor-camera.ts";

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

function assertClose(actual, expected, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

function worldToScreen(camera, viewport, worldX, worldY) {
  return {
    x: (worldX - camera.centerX) * camera.zoom + viewport.width / 2,
    y: (worldY - camera.centerY) * camera.zoom + viewport.height / 2,
  };
}

test("fit uses the real viewport and preserves breathing room around content", () => {
  const content = { x: 100, y: 50, width: 800, height: 400 };
  const compact = fitFloorCamera({
    content,
    viewport: { width: 900, height: 620 },
  });
  const wide = fitFloorCamera({
    content,
    viewport: { width: 1_920, height: 920 },
  });

  assertClose(compact.centerX, 500);
  assertClose(compact.centerY, 250);
  assertClose(compact.zoom, (900 / 800) * 0.88);
  assertClose(wide.zoom, (920 / 400) * 0.88);
  assert.ok(wide.zoom > compact.zoom);

  const compactViewBox = floorCameraViewBox(compact, {
    width: 900,
    height: 620,
  });
  assert.ok(compactViewBox.x < content.x);
  assert.ok(compactViewBox.y < content.y);
  assert.ok(
    compactViewBox.x + compactViewBox.width > content.x + content.width,
  );
  assert.ok(
    compactViewBox.y + compactViewBox.height > content.y + content.height,
  );
});

test("fit centers content inside asymmetric safe insets", () => {
  const viewport = { width: 1_200, height: 800 };
  const content = { x: 100, y: 50, width: 800, height: 400 };
  const insets = { top: 40, right: 360, bottom: 80, left: 20 };
  const camera = fitFloorCamera({ content, viewport, insets });
  const contentCenter = worldToScreen(camera, viewport, 500, 250);
  const safeCenter = {
    x: insets.left + (viewport.width - insets.left - insets.right) / 2,
    y: insets.top + (viewport.height - insets.top - insets.bottom) / 2,
  };

  assertClose(
    camera.zoom,
    ((viewport.width - insets.left - insets.right) / content.width) * 0.88,
  );
  assertClose(contentCenter.x, safeCenter.x);
  assertClose(contentCenter.y, safeCenter.y);
});

test("SVG viewBox always mirrors the measured viewport aspect ratio", () => {
  const camera = { centerX: 480, centerY: 320, zoom: 1.6 };

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1_366, height: 768 },
    { width: 1_920, height: 920 },
  ]) {
    const viewBox = floorCameraViewBox(camera, viewport);
    assertClose(
      viewBox.width / viewBox.height,
      viewport.width / viewport.height,
    );
    assertClose(viewBox.x + viewBox.width / 2, camera.centerX);
    assertClose(viewBox.y + viewBox.height / 2, camera.centerY);
  }
});

test("pointer-anchored zoom keeps the world point under the cursor", () => {
  const viewport = { width: 1_000, height: 600 };
  const point = { x: 750, y: 150 };
  const initial = { centerX: 500, centerY: 250, zoom: 1 };
  const worldAtPointer = {
    x: initial.centerX + (point.x - viewport.width / 2) / initial.zoom,
    y: initial.centerY + (point.y - viewport.height / 2) / initial.zoom,
  };
  const zoomed = zoomFloorCameraAtPoint({
    camera: initial,
    viewport,
    pointX: point.x,
    pointY: point.y,
    nextZoom: 2,
  });
  const screenAfterZoom = worldToScreen(
    zoomed,
    viewport,
    worldAtPointer.x,
    worldAtPointer.y,
  );

  assertClose(screenAfterZoom.x, point.x);
  assertClose(screenAfterZoom.y, point.y);
  assert.equal(zoomed.zoom, 2);
});

test("ensureVisible translates only enough to clear safe insets", () => {
  const viewport = { width: 1_000, height: 800 };
  const insets = { top: 40, right: 320, bottom: 60, left: 20 };
  const target = { x: 850, y: 370, width: 100, height: 60 };
  const camera = ensureFloorTargetVisible({
    camera: { centerX: 500, centerY: 400, zoom: 1 },
    target,
    viewport,
    insets,
    padding: 20,
  });
  const topLeft = worldToScreen(camera, viewport, target.x, target.y);
  const bottomRight = worldToScreen(
    camera,
    viewport,
    target.x + target.width,
    target.y + target.height,
  );

  assertClose(camera.centerX, 790);
  assertClose(camera.centerY, 400);
  assert.ok(topLeft.x >= insets.left + 20);
  assert.ok(bottomRight.x <= viewport.width - insets.right - 20);
  assert.ok(topLeft.y >= insets.top + 20);
  assert.ok(bottomRight.y <= viewport.height - insets.bottom - 20);
});

test("viewport buckets separate compact, tablet, desktop and wide persistence", () => {
  assert.equal(floorViewportBucket({ width: 390, height: 844 }), "compact");
  assert.equal(floorViewportBucket({ width: 820, height: 1_180 }), "tablet");
  assert.equal(floorViewportBucket({ width: 1_366, height: 768 }), "desktop");
  assert.equal(floorViewportBucket({ width: 1_920, height: 920 }), "wide");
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
