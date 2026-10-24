import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import {
  parseJourney,
  parseTracking,
  TRACKING_CONSENT_VERSION,
} from "./journey-types.ts";

// The API is compiled by Nest, which supports extensionless relative imports.
// This contract runs with Node's native TS loader: resolve only this backend
// dependency, keep both real modules, and remove the hook after loading them.
const backendJourneyUrl = new URL(
  "../../../../services/api/src/delivery/courier-journey.ts",
  import.meta.url,
);
const backendImport = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL === backendJourneyUrl.href &&
      specifier === "./courier-run"
    ) {
      return nextResolve(
        new URL("./courier-run.ts", backendJourneyUrl).href,
        context,
      );
    }
    return nextResolve(specifier, context);
  },
});
const {
  appendTracePoint,
  COURIER_TRACKING_CONSENT_VERSION,
  COURIER_TRACE_RETENTION_DAYS,
  emptyTraceLeg,
  traceLegView,
} = await import(
  "../../../../services/api/src/delivery/courier-journey.ts"
).finally(() => backendImport.deregister());

function journeyFixture() {
  const at = "2026-09-22T12:00:00.000Z";
  return {
    deliveryId: "delivery-01",
    code: "DEL-1044",
    neighborhood: "Centro",
    origin: { lat: -23.5, lng: -47.45 },
    destination: { lat: -23.51, lng: -47.46 },
    planned: {
      outbound: [
        [-47.45, -23.5],
        [-47.46, -23.51],
      ],
      returning: [
        [-47.46, -23.51],
        [-47.45, -23.5],
      ],
      outboundMeters: 1800,
      returnMeters: 2100,
      source: "mapbox",
    },
    observed: {
      outbound: traceLegView(emptyTraceLeg()),
      returning: traceLegView(emptyTraceLeg()),
      totalMeters: 0,
      expiresAt: null,
      completeness: "none",
      affectsPay: false,
    },
    timeline: {
      dispatchedAt: at,
      arrivedAt: null,
      deliveredAt: null,
      reportedReturnAt: null,
      returnedAt: null,
    },
  };
}

test("frontend tracking consent and retention accept the backend contract", () => {
  assert.equal(TRACKING_CONSENT_VERSION, COURIER_TRACKING_CONSENT_VERSION);
  const raw = {
    enabled: true,
    consentVersion: COURIER_TRACKING_CONSENT_VERSION,
    acceptedAt: "2026-09-22T12:00:00.000Z",
    retentionDays: COURIER_TRACE_RETENTION_DAYS,
  };
  assert.deepEqual(parseTracking(raw), raw);
  assert.deepEqual(
    parseTracking({ ...raw, enabled: false, acceptedAt: null }),
    {
      ...raw,
      enabled: false,
      acceptedAt: null,
    },
  );
});

test("tracking rejects malformed flags, consent and nonfinite retention", () => {
  const raw = {
    enabled: false,
    consentVersion: TRACKING_CONSENT_VERSION,
    acceptedAt: null,
    retentionDays: 30,
  };
  for (const value of [
    null,
    [],
    { ...raw, enabled: "true" },
    { ...raw, consentVersion: null },
    { ...raw, acceptedAt: 123 },
    { ...raw, retentionDays: -1 },
    { ...raw, retentionDays: Infinity },
  ]) {
    assert.throws(() => parseTracking(value), TypeError);
  }
});

test("planned outbound and return geometry remain separate and retain lng/lat order", () => {
  const raw = journeyFixture();
  assert.deepEqual(parseJourney(raw), raw);
  const value = parseJourney(raw);
  assert.deepEqual(value.planned.outbound[0], [-47.45, -23.5]);
  assert.deepEqual(value.planned.returning[0], [-47.46, -23.51]);
  assert.notEqual(value.planned.outboundMeters, value.planned.returnMeters);
});

test("no GPS or planned route is represented by nulls and empty paths, not invented distance", () => {
  const raw = journeyFixture();
  const value = parseJourney({
    ...raw,
    origin: null,
    destination: null,
    neighborhood: null,
    planned: {
      outbound: [],
      returning: [],
      outboundMeters: null,
      returnMeters: null,
      source: null,
    },
  });
  assert.equal(value.origin, null);
  assert.equal(value.destination, null);
  assert.equal(value.planned.outboundMeters, null);
  assert.equal(value.planned.returnMeters, null);
  assert.equal(value.observed.completeness, "none");
  assert.equal(value.observed.affectsPay, false);
});

test("backend observed gaps survive parsing without being joined to fictitious movement", () => {
  const consentAt = "2026-09-22T12:00:00.000Z";
  let trace = emptyTraceLeg();
  for (const sample of [
    { lat: -23.5, lng: -47.45, at: consentAt, accuracyMeters: 10 },
    {
      lat: -23.5005,
      lng: -47.45,
      at: "2026-09-22T12:00:30.000Z",
      accuracyMeters: 10,
    },
    {
      lat: -23.51,
      lng: -47.46,
      at: "2026-09-22T12:03:00.000Z",
      accuracyMeters: 10,
    },
  ])
    trace = appendTracePoint(trace, sample, consentAt);
  const outbound = traceLegView(trace);
  const raw = journeyFixture();
  const value = parseJourney({
    ...raw,
    observed: {
      ...raw.observed,
      outbound,
      totalMeters: outbound.meters,
      completeness: "partial",
    },
  });
  assert.equal(value.observed.outbound.segments.length, 2);
  assert.deepEqual(
    value.observed.outbound.segments.map((part) => part.length),
    [2, 1],
  );
  assert.equal(value.observed.outbound.gaps, 1);
  assert.ok(value.observed.totalMeters > 40 && value.observed.totalMeters < 70);
  assert.equal(value.observed.affectsPay, false);
});

test("observed distance never authorizes pay or claims complete coverage", () => {
  const raw = journeyFixture();
  for (const observed of [
    { ...raw.observed, affectsPay: true },
    { ...raw.observed, affectsPay: "false" },
    { ...raw.observed, affectsPay: undefined },
    { ...raw.observed, completeness: "complete" },
    { ...raw.observed, completeness: null },
    { ...raw.observed, completeness: ["partial"] },
  ])
    assert.throws(() => parseJourney({ ...raw, observed }), TypeError);
});

test("coordinates and each nested path reject nonfinite or impossible points", () => {
  const raw = journeyFixture();
  for (const invalidPoint of [
    { lat: 91, lng: 0 },
    { lat: 0, lng: -181 },
    { lat: NaN, lng: 0 },
    { lat: 0, lng: Infinity },
    { lat: "-23", lng: -47 },
  ]) {
    assert.throws(
      () => parseJourney({ ...raw, origin: invalidPoint }),
      TypeError,
    );
    assert.throws(
      () => parseJourney({ ...raw, destination: invalidPoint }),
      TypeError,
    );
  }
  for (const invalidPath of [
    [[0, 91]],
    [[181, 0]],
    [[NaN, 0]],
    [[0]],
    [[0, 0, 1]],
    "not a path",
  ]) {
    assert.throws(
      () =>
        parseJourney({
          ...raw,
          planned: { ...raw.planned, outbound: invalidPath },
        }),
      TypeError,
    );
    assert.throws(
      () =>
        parseJourney({
          ...raw,
          planned: { ...raw.planned, returning: invalidPath },
        }),
      TypeError,
    );
    assert.throws(
      () =>
        parseJourney({
          ...raw,
          observed: {
            ...raw.observed,
            outbound: { ...raw.observed.outbound, segments: [invalidPath] },
          },
        }),
      TypeError,
    );
  }
});

test("oversized planned geometry or fragmented GPS cannot overwhelm the map renderer", () => {
  const raw = journeyFixture();
  assert.throws(
    () =>
      parseJourney({
        ...raw,
        planned: {
          ...raw.planned,
          outbound: Array.from({ length: 2401 }, () => [-47, -23]),
        },
      }),
    TypeError,
  );
  for (const segments of [
    Array.from({ length: 1201 }, () => []),
    [
      Array.from({ length: 601 }, () => [-47, -23]),
      Array.from({ length: 600 }, () => [-47, -23]),
    ],
  ])
    assert.throws(
      () =>
        parseJourney({
          ...raw,
          observed: {
            ...raw.observed,
            outbound: { ...raw.observed.outbound, segments },
          },
        }),
      TypeError,
    );
});

test("negative or nonfinite distances are rejected in planned and observed data", () => {
  const raw = journeyFixture();
  for (const bad of [-1, NaN, Infinity, "100"]) {
    assert.throws(
      () =>
        parseJourney({
          ...raw,
          planned: { ...raw.planned, returnMeters: bad },
        }),
      TypeError,
    );
    assert.throws(
      () =>
        parseJourney({
          ...raw,
          observed: { ...raw.observed, totalMeters: bad },
        }),
      TypeError,
    );
    assert.throws(
      () =>
        parseJourney({
          ...raw,
          observed: {
            ...raw.observed,
            returning: { ...raw.observed.returning, meters: bad },
          },
        }),
      TypeError,
    );
  }
});
