import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const corpus = JSON.parse(readFileSync(new URL("./test-support/geographic-quality-corpus.json", import.meta.url), "utf8"));
const { stepAddressPoint } = loadComponent("components/delivery/address-keyboard.ts");
const { mapboxHouseNumber, mapboxAddressPrecision, validAddressCoordinate } = loadComponent(
  fileURLToPath(new URL("../../../../services/api/src/delivery/mapbox-address-precision.ts", import.meta.url)),
);
const { feeForDistance, DEFAULT_DELIVERY_CONFIG } = loadComponent(
  fileURLToPath(new URL("../../../../services/api/src/delivery/delivery-zones.ts", import.meta.url)),
);

for (const scenario of corpus.precisionCases) {
  test(`geography v${corpus.version}: ${scenario.id}`, () => {
    const rank = mapboxAddressPrecision(scenario.properties, scenario.mode, mapboxHouseNumber(scenario.number) !== null);
    assert.equal(rank, scenario.expectedRankMeters, "application confidence ranking, never measured accuracy");
  });
}
for (const scenario of corpus.coordinateCases) {
  test(`coordinate v${corpus.version}: ${scenario.id}`, () => {
    assert.equal(validAddressCoordinate(scenario.point.lat, scenario.point.lng), scenario.valid);
  });
}
for (const scenario of corpus.zoneCases) {
  test(`zone v${corpus.version}: ${scenario.id}`, () => {
    const actual = feeForDistance(scenario.distanceKm, DEFAULT_DELIVERY_CONFIG);
    for (const field of ["feeCents", "zoneIndex", "outOfRange"]) assert.equal(actual[field], scenario[field], field);
  });
}
function sphericalDistance(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
for (const scenario of corpus.stepCases) {
  test(`manual step v${corpus.version}: ${scenario.id}`, () => {
    const next = stepAddressPoint(scenario.point, scenario.direction, scenario.meters);
    assert.ok(validAddressCoordinate(next.lat, next.lng));
    assert.ok(Math.abs(sphericalDistance(scenario.point, next) - scenario.meters) < 0.02, "numerical spherical displacement within 2 cm, not field accuracy");
    assert.notDeepEqual(next, scenario.point);
  });
}
test("manual adjustment rejects invalid coordinates and unbounded steps", () => {
  const point = { lat: -23.5, lng: -47.4 };
  for (const meters of [0, -1, 51, NaN, Infinity]) assert.equal(stepAddressPoint(point, "north", meters), point);
  for (const invalid of [{ lat: NaN, lng: 0 }, { lat: 91, lng: 0 }, { lat: 0, lng: 181 }]) {
    assert.equal(stepAddressPoint(invalid, "north", 10), invalid);
  }
});
