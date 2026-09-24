import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const source = await readFile(
  new URL("../components/delivery/MapboxDeliveryMap.tsx", import.meta.url),
  "utf8",
);
const parsed = ts.createSourceFile(
  "MapboxDeliveryMap.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
function findNode(predicate, node = parsed) {
  if (predicate(node)) return node;
  return ts.forEachChild(node, (child) => findNode(predicate, child));
}
const classifier = findNode(
  (node) =>
    ts.isFunctionDeclaration(node) &&
    node.name?.text === "isMapboxSourceAccessError",
);
const listener = findNode(
  (node) =>
    ts.isVariableDeclaration(node) &&
    node.name.getText(parsed) === "onMapError",
);
const warning = findNode(
  (node) =>
    ts.isJsxExpression(node) &&
    node.expression
      ?.getText(parsed)
      .startsWith("styleReady && !loadFailed && mapAccessDenied"),
);
assert.ok(classifier && listener?.initializer && warning?.expression);

// Execute the production classifier, listener and warning JSX. The harness
// substitutes state/deadline sinks, never a WebGL context or network request.
const compiled = ts.transpileModule(
  `
  export ${classifier.getText(parsed)}
  export function harness({ loaded = true, active = true } = {}) {
    const created = {};
    const liveMapRef = { current: active ? created : null };
    const styleLoaded = { done: loaded };
    const graceArmed = { value: false };
    const updates = [];
    const deadlines = [];
    const setMapAccessDenied = value => updates.push(value);
    const arm = ms => deadlines.push(ms);
    const onMapError = ${listener.initializer.getText(parsed)};
    return { onMapError, updates, deadlines };
  }
  export function renderWarning(React, styleReady, loadFailed, mapAccessDenied, t) {
    return ${warning.expression.getText(parsed)};
  }
  `,
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
      jsx: ts.JsxEmit.React,
    },
    fileName: "map-access.tsx",
  },
).outputText;
const { isMapboxSourceAccessError, harness, renderWarning } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);
const resourceError = (
  status = 403,
  url = "https://api.mapbox.com/v4/mapbox.mapbox-streets-v8.json?access_token=sample",
) => ({
  error: { status, url, message: "Provider error containing sensitive URL" },
});

test("source access failures include TileJSON and vector/raster tiles, only on Mapbox", () => {
  for (const status of [401, 403]) {
    for (const url of [
      "https://api.mapbox.com/v4/mapbox.mapbox-streets-v8.json?access_token=sample",
      "https://a.tiles.mapbox.com/v4/mapbox.mapbox-streets-v8/13/20/30.vector.pbf",
      "https://api.mapbox.com/raster/v1/mapbox.satellite/12/20/30.webp",
      "https://api.mapbox.com/rasterarrays/v1/mapbox.example/12/20/30.mrt",
      "https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/256/12/20/30",
    ]) {
      assert.equal(isMapboxSourceAccessError(resourceError(status, url)), true);
    }
  }
});

test("unrelated network failures, metadata and lookalike hosts do not claim lost street access", () => {
  for (const status of [0, 404, 429, 500, undefined]) {
    assert.equal(
      isMapboxSourceAccessError({
        error: { status, url: "https://api.mapbox.com/v4/streets.json" },
      }),
      false,
    );
  }
  for (const url of [
    "https://api.mapbox.com/fonts/v1/mapbox/font/0-255.pbf",
    "https://api.mapbox.com/styles/v1/mapbox/standard",
    "https://api.mapbox.com/styles/v1/mapbox/standard/sprite.json",
    "https://api.mapbox.com.evil.example/v4/streets.json",
    "https://tiles.mapbox.com.evil.example/v4/streets.json",
    "https://other.example/v4/streets.json",
    "http://api.mapbox.com/v4/streets.json",
    "/v4/streets.json",
  ]) {
    assert.equal(isMapboxSourceAccessError(resourceError(403, url)), false);
  }
  for (const event of [
    null,
    undefined,
    {},
    { error: new Error("403: /v4/streets.json") },
  ]) {
    assert.equal(isMapboxSourceAccessError(event), false);
  }
});

test("source 403 after style load warns without starting fallback or retry deadlines", () => {
  const map = harness();
  map.onMapError(resourceError());
  map.onMapError(resourceError(500));
  assert.deepEqual(map.updates, [true]);
  assert.deepEqual(map.deadlines, []);
});

test("a source authorization failure racing style load is remembered, while stale maps stay silent", () => {
  const pending = harness({ loaded: false });
  pending.onMapError(resourceError(401));
  assert.deepEqual(pending.updates, [true]);
  assert.deepEqual(pending.deadlines, []);
  const removed = harness({ active: false });
  removed.onMapError(resourceError());
  assert.deepEqual(removed.updates, []);
  assert.deepEqual(removed.deadlines, []);
});

test("initial stylesheet failures still arm the existing grace deadline once", () => {
  const pending = harness({ loaded: false });
  const style = resourceError(
    403,
    "https://api.mapbox.com/styles/v1/mapbox/standard",
  );
  pending.onMapError(style);
  pending.onMapError(style);
  assert.deepEqual(pending.deadlines, [1500]);
  assert.deepEqual(pending.updates, []);
});

test("the nonblocking status renders only after a working style, with no provider URL or token", () => {
  const t = (key) =>
    key === "delivery.map.accessError" ? "Verifique o acesso do Mapbox." : key;
  const render = (ready, failed, denied) =>
    renderToStaticMarkup(renderWarning(React, ready, failed, denied, t));
  assert.equal(render(false, false, true), "");
  assert.equal(render(true, true, true), "");
  assert.equal(render(true, false, false), "");
  const html = render(true, false, true);
  assert.match(html, /class="rd-mbx-access-warning"/);
  assert.match(html, /role="status" aria-live="polite"/);
  assert.match(html, /Verifique o acesso do Mapbox\./);
  assert.doesNotMatch(html, /access_token|https:|sample|button|dialog/);
  assert.match(source, /created\.off\("error", onMapError\)/);
});
