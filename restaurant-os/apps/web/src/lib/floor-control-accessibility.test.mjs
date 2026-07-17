import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [view, stylesheet] = await Promise.all([
  readFile(
    new URL("../components/floor-map/SalonView.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../features/floor/floor-v2.css", import.meta.url), "utf8"),
]);

test("floor radar selectors expose a roving radio-group contract", () => {
  assert.match(view, /role="radiogroup"/);
  assert.match(view, /aria-label=\{t\("floor\.controls\.layerAria"\)\}/);
  assert.match(view, /role="radio"/);
  assert.match(view, /aria-checked=\{viewMode === "operation"\}/);
  assert.match(view, /tabIndex=\{viewMode === "operation" \? 0 : -1\}/);
  assert.match(view, /handleViewModeKeyDown/);
  assert.match(view, /handleHeatModeKeyDown/);
  assert.match(view, /key === "Home"/);
  assert.match(view, /key === "End"/);
});

test("floor controls keep a 44px mobile and coarse-pointer target floor", () => {
  assert.match(stylesheet, /@media \(pointer: coarse\), \(max-width: 820px\)/);
  assert.match(stylesheet, /\.salon-context-open/);
  assert.match(stylesheet, /\.salon-action-buttons button/);
  assert.match(stylesheet, /min-block-size: 44px;/);
  assert.match(stylesheet, /min-inline-size: 44px;/);
});
