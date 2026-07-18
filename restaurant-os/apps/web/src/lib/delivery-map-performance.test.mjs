import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);

test("delivery map reconciles persistent Leaflet layers instead of rebuilding every refetch", () => {
  assert.match(source, /deliveryMarkerSignatures\s*=\s*useRef<Map<string, string>>/);
  assert.match(source, /zoneShapes\s*=\s*useRef<Map<string, ZoneShape>>/);
  assert.match(source, /originShape\s*=\s*useRef<OriginShape \| null>/);
  assert.match(source, /currentVehicle\?\.signature === vehicleSignature/);
  assert.match(source, /deliveryMarkerSignatures\.current\.get\(d\.id\) !== markerSignature/);
  assert.match(source, /for \(const \[id, marker\] of deliveryMarkers\.current\)/);
  assert.match(source, /for \(const \[id, vehicle\] of vehicles\.current\)/);
  assert.match(source, /removeVehicleLayers\(vlayer, vehicle\)/);

  assert.doesNotMatch(
    source,
    /(?:stat|vlayer|zoneLayer\.current\?)\.clearLayers\(\)/,
    "operational layers must not be cleared wholesale during overview refetches",
  );
});

test("delivery rows share one parent clock regardless of active fleet size", () => {
  const activeRowStart = source.indexOf("function ActiveRow(");
  assert.notEqual(activeRowStart, -1);
  const activeRowSource = source.slice(activeRowStart);

  assert.match(source, /const \[activeClockMs, setActiveClockMs\] = useState/);
  assert.match(source, /const activeClockTimer = window\.setInterval\(updateActiveClock, 1_000\)/);
  assert.match(source, /nowMs=\{activeClockMs\}/);
  assert.match(activeRowSource, /nowMs: number/);
  assert.doesNotMatch(
    activeRowSource,
    /setInterval\(/,
    "an ActiveRow must never allocate its own interval",
  );

  const intervalCount = source.match(/window\.setInterval\(/g)?.length ?? 0;
  assert.equal(intervalCount, 1, "the feature must own exactly one shared interval");
});

test("live route animation remains requestAnimationFrame-driven and cleans map registries", () => {
  assert.match(source, /window\.requestAnimationFrame\(tick\)/);
  assert.match(source, /window\.cancelAnimationFrame\(frame\)/);
  assert.match(source, /routeGeometrySignature\(delivery\)/);
  assert.match(source, /const mountedZoneShapes = zoneShapes\.current/);
  assert.match(source, /mountedZoneShapes\.clear\(\)/);
  assert.match(source, /mountedDeliveryMarkerSignatures\.clear\(\)/);
  assert.match(source, /mountedVehicles\.clear\(\)/);
});

test("map recreation reapplies tiles, cancels deferred work and rows are keyboard selectable", () => {
  assert.match(source, /const invalidateTimer = window\.setTimeout/);
  assert.match(source, /window\.clearTimeout\(invalidateTimer\)/);
  // O motor Mapbox GL (mapboxToken) tornou o effect de tiles do Leaflet inerte
  // sob o token: o guard virou `if (mapboxToken) return;` e a lista de
  // dependencias passou a fechar sobre [originLat, originLng, mapboxToken].
  assert.match(source, /if \(mapboxToken\) return;/);
  assert.match(source, /\[originLat, originLng, mapboxToken\]/);
  assert.equal(source.match(/role="button"/g)?.length, 2);
  assert.equal(source.match(/tabIndex=\{0\}/g)?.length, 2);
  assert.equal(source.match(/event\.key === "Enter" \|\| event\.key === " "/g)?.length, 2);
});
