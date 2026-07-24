import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [view, stylesheet, appShell] = await Promise.all([
  readFile(
    new URL("../components/floor-map/SalonView.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../features/floor/floor-v2.css", import.meta.url), "utf8"),
  readFile(
    new URL("../components/layout/AppShell.tsx", import.meta.url),
    "utf8",
  ),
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

test("floor search is an on-demand keyboard locator, not a permanent overlay", () => {
  assert.doesNotMatch(view, /className="salon-search-float"/);
  assert.match(view, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(view, /event\.key !== "\/"/);
  assert.match(view, /role="combobox"/);
  assert.match(view, /aria-activedescendant=/);
  assert.match(view, /role="listbox"/);
  assert.match(
    view,
    /locateTable\(locatorResults\[locatorActiveIndex\]\.table\.id\)/,
  );
});

test("floor locator owns its shortcuts without opening the global palette", () => {
  assert.match(appShell, /if \(activeSection === "floor"\) return;/);
  assert.match(appShell, /\[activeSection, openPalette\]/);
  assert.match(view, /stopImmediatePropagation\(\)/);
});

test("floor theme exposes semantic map and operational-status tokens", () => {
  for (const token of [
    "--map-page-bg",
    "--map-shell-bg",
    "--map-viewport-bg",
    "--map-floor-bg",
    "--map-zone-bg",
    "--map-wall",
    "--map-divider",
    "--map-object-bg",
    "--map-border",
    "--map-text-primary",
    "--map-text-secondary",
    "--map-selection",
    "--map-focus-ring",
    "--status-free",
    "--status-occupied",
    "--status-waiting",
    "--status-production",
    "--status-payment",
    "--status-cleaning",
    "--status-attention",
  ]) {
    assert.match(stylesheet, new RegExp(`${token.replaceAll("-", "\\-")}:`));
  }
  assert.match(
    stylesheet,
    /\.salon-live-loading[\s\S]*background:\s*var\(--map-viewport-bg\)/,
  );
});
