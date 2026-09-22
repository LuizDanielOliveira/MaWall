import assert from "node:assert/strict";
import test from "node:test";

import {
  CourierRunError,
  fetchJourney,
  IDEMPOTENCY_KEY_PATTERN,
  parseRunView,
  sendPosition,
  setTracking,
} from "./api.ts";
import { TRACKING_CONSENT_VERSION } from "./journey-types.ts";
import fixture from "./fixtures/run.json" with { type: "json" };

const TOKEN = "courier-private-token-test-20260922";
const TRACKING = {
  enabled: true,
  consentVersion: TRACKING_CONSENT_VERSION,
  acceptedAt: "2026-09-22T12:00:00.000Z",
  retentionDays: 30,
};
const LEG = {
  segments: [],
  meters: 0,
  samples: 0,
  gaps: 0,
  limited: false,
  firstAt: null,
  lastAt: null,
};
const JOURNEY = {
  deliveryId: "delivery-01",
  code: "DEL-1044",
  neighborhood: null,
  origin: null,
  destination: null,
  planned: {
    outbound: [],
    returning: [],
    outboundMeters: null,
    returnMeters: null,
    source: null,
  },
  observed: {
    outbound: LEG,
    returning: LEG,
    totalMeters: 0,
    expiresAt: null,
    completeness: "none",
    affectsPay: false,
  },
  timeline: {
    dispatchedAt: null,
    arrivedAt: null,
    deliveredAt: null,
    reportedReturnAt: null,
    returnedAt: null,
  },
};
type Call = { url: URL; init: RequestInit };
function client(body: unknown, status = 200) {
  const calls: Call[] = [];
  const fetcher = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const href =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    calls.push({
      url: new URL(href, "https://portal.example"),
      init: init ?? {},
    });
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetcher, calls };
}
function privateRequest(call: Call) {
  assert.equal(call.init.cache, "no-store");
  assert.equal(call.init.credentials, "omit");
  assert.equal(call.url.search, "");
  assert.equal(call.url.hash, "");
  assert.ok(!JSON.stringify(call.init.headers).includes(TOKEN));
  assert.ok(!String(call.init.body ?? "").includes(TOKEN));
}

test("journey GET encodes the delivery id and never caches bearer-token data", async () => {
  const deps = client(JOURNEY);
  const result = await fetchJourney(
    TOKEN,
    "delivery/with?query#fragment",
    deps,
  );
  assert.deepEqual(result, JOURNEY);
  assert.equal(deps.calls.length, 1);
  const call = deps.calls[0]!;
  assert.ok(
    call.url.pathname.endsWith(
      `/run/${TOKEN}/stops/delivery%2Fwith%3Fquery%23fragment/journey`,
    ),
  );
  assert.equal(call.init.method, "GET");
  assert.equal(call.init.body, undefined);
  privateRequest(call);
});

test("enabling and revoking tracking send exact consent payloads and distinct idempotency keys", async () => {
  const deps = client(TRACKING);
  assert.deepEqual(
    await setTracking(TOKEN, true, TRACKING_CONSENT_VERSION, deps),
    TRACKING,
  );
  await setTracking(TOKEN, false, TRACKING_CONSENT_VERSION, deps);
  const keys = deps.calls.map((call, index) => {
    assert.ok(call.url.pathname.endsWith(`/run/${TOKEN}/tracking`));
    assert.equal(call.init.method, "POST");
    assert.deepEqual(JSON.parse(String(call.init.body)), {
      enabled: index === 0,
      consentVersion: TRACKING_CONSENT_VERSION,
    });
    privateRequest(call);
    const headers = new Headers(call.init.headers);
    const key = headers.get("idempotency-key");
    assert.ok(key && IDEMPOTENCY_KEY_PATTERN.test(key));
    assert.equal(headers.get("content-type"), "application/json");
    return key;
  });
  assert.notEqual(
    keys[0],
    keys[1],
    "revocation must never replay the enable receipt",
  );
});

test("journey and tracking malformed success bodies become sanitized contract errors", async () => {
  for (const action of [
    () =>
      fetchJourney(
        TOKEN,
        "delivery-01",
        client({
          ...JOURNEY,
          observed: { ...JOURNEY.observed, affectsPay: true },
        }),
      ),
    () =>
      setTracking(
        TOKEN,
        true,
        TRACKING_CONSENT_VERSION,
        client({ ...TRACKING, enabled: "yes" }),
      ),
  ])
    await assert.rejects(action, (error: unknown) => {
      assert.ok(error instanceof CourierRunError);
      assert.equal(error.kind, "malformed");
      assert.ok(!error.message.includes(TOKEN));
      return true;
    });
});

test("expired journey access and tracking errors retain courier error semantics", async () => {
  for (const action of [
    () => fetchJourney(TOKEN, "delivery-01", client({ message: TOKEN }, 404)),
    () =>
      setTracking(
        TOKEN,
        true,
        TRACKING_CONSENT_VERSION,
        client({ message: TOKEN }, 404),
      ),
  ])
    await assert.rejects(action, (error: unknown) => {
      assert.ok(error instanceof CourierRunError);
      assert.equal(error.kind, "gone");
      assert.ok(!error.message.includes(TOKEN));
      return true;
    });
});

test("position passes quality and capture time without extra fields or a per-sample idempotency record", async () => {
  const deps = client(null, 204);
  const fix = {
    lat: -23.5,
    lng: -47.4,
    accuracyMeters: 12.5,
    recordedAt: "2026-09-22T12:01:00.000Z",
    token: "not-part-of-the-wire-contract",
  };
  assert.equal(await sendPosition(TOKEN, fix, deps), null);
  const call = deps.calls[0]!;
  assert.ok(call.url.pathname.endsWith(`/run/${TOKEN}/position`));
  assert.deepEqual(JSON.parse(String(call.init.body)), {
    lat: fix.lat,
    lng: fix.lng,
    accuracyMeters: fix.accuracyMeters,
    recordedAt: fix.recordedAt,
  });
  assert.equal(new Headers(call.init.headers).get("idempotency-key"), null);
  privateRequest(call);
});

test("legacy position and run responses remain valid without tracking metadata", async () => {
  const deps = client({ ok: true, serverNow: fixture.serverNow });
  assert.equal(await sendPosition(TOKEN, { lat: -23, lng: -47 }, deps), null);
  assert.deepEqual(JSON.parse(String(deps.calls[0]!.init.body)), {
    lat: -23,
    lng: -47,
  });
  assert.equal(parseRunView(fixture).tracking, null);
  assert.deepEqual(
    parseRunView({ ...fixture, tracking: TRACKING }).tracking,
    TRACKING,
  );
});
