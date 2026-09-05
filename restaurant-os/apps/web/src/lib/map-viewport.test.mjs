import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(
  new URL("./map-viewport.ts", import.meta.url),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
});
const { withinViewport, routeBounds, routeIntersectsViewport } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
const viewport = { west: -48, east: -47, south: -24, north: -23 };

test("offscreen route bounds skip animation only when the whole route is outside", () => {
  assert.equal(
    routeIntersectsViewport(
      routeBounds([
        [-49, -24],
        [-48.5, -23.5],
      ]),
      viewport,
    ),
    false,
  );
  assert.equal(
    routeIntersectsViewport(
      routeBounds([
        [-47.5, -25],
        [-47.5, -24.5],
      ]),
      viewport,
    ),
    false,
  );
  assert.equal(
    routeIntersectsViewport(
      routeBounds([
        [-49, -23.5],
        [-47.5, -23.5],
      ]),
      viewport,
    ),
    true,
    "partially visible progress stays animated even if the vehicle is elsewhere",
  );
  assert.equal(
    routeIntersectsViewport(
      routeBounds([
        [-48, -24],
        [-48, -24],
      ]),
      viewport,
    ),
    true,
    "touching a visible edge must not be clipped",
  );
  assert.equal(
    routeIntersectsViewport(
      routeBounds([
        [-80, 20],
        [-81, 21],
      ]),
      null,
    ),
    true,
    "before camera bounds exist, do not suppress rendering",
  );
});

test("camera reentry restores routes and markers without changing their geometry", () => {
  const route = routeBounds([
    [-47.8, -23.8],
    [-47.3, -23.3],
  ]);
  const away = { west: -10, east: -9, south: 0, north: 1 };
  assert.equal(routeIntersectsViewport(route, away), false);
  assert.equal(routeIntersectsViewport(route, viewport), true);
  assert.equal(withinViewport(-47.5, -23.5, away), false);
  assert.equal(withinViewport(-47.5, -23.5, viewport), true);
});

test("routes crossing the date line and world-wrapped cameras retain correct visibility", () => {
  const route = routeBounds([
    [179, 1],
    [-179, 2],
  ]);
  assert.deepEqual(route, { west: 179, east: 181, south: 1, north: 2 });
  assert.equal(
    routeIntersectsViewport(route, {
      west: 179.5,
      east: 180.5,
      south: 0,
      north: 3,
    }),
    true,
  );
  assert.equal(
    routeIntersectsViewport(route, {
      west: -180.5,
      east: -179.5,
      south: 0,
      north: 3,
    }),
    true,
  );
  assert.equal(
    routeIntersectsViewport(route, { west: -1, east: 1, south: 0, north: 3 }),
    false,
  );
  assert.equal(
    withinViewport(-179.8, 1, { west: 179, east: 181, south: 0, north: 3 }),
    true,
  );
});
