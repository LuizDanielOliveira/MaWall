import assert from "node:assert/strict";
import test from "node:test";

import {
  createPositionSharer,
  POSITION_ROUTE_INTERVAL_MS,
  type GeolocationLike,
  type GeoFix,
  type PositionOutcome,
} from "./position.ts";
import type { PositionStatus } from "./state.ts";

type OnFix = Parameters<GeolocationLike["getCurrentPosition"]>[0];
type OnError = Parameters<GeolocationLike["getCurrentPosition"]>[1];
function harness(
  options: {
    intervalMs?: () => number;
    now?: () => number;
    wallNow?: () => number;
    send?: (fix: GeoFix) => Promise<PositionOutcome>;
  } = {},
) {
  const reads: { fix: OnFix; fail: OnError; options?: PositionOptions }[] = [];
  const timers = new Map<number, () => void>();
  const sent: GeoFix[] = [];
  const statuses: PositionStatus[] = [];
  const observations: (number | undefined)[] = [];
  const intervals: number[] = [];
  let timerId = 0;
  const sharer = createPositionSharer({
    geolocation: {
      getCurrentPosition(fix, fail, geoOptions) {
        reads.push({ fix, fail, options: geoOptions });
      },
    },
    send(fix) {
      sent.push(fix);
      return options.send?.(fix) ?? Promise.resolve("sent");
    },
    intervalMs: options.intervalMs,
    wallNow: options.wallNow,
    onStatus(status, _at, observedAt) {
      statuses.push(status);
      if (status === "sent") observations.push(observedAt);
    },
    now: options.now ?? (() => 1000),
    setInterval(handler, ms) {
      intervals.push(ms);
      const id = ++timerId;
      timers.set(id, handler);
      return id;
    },
    clearInterval(id) {
      timers.delete(id as number);
    },
  });
  return {
    sharer,
    reads,
    sent,
    statuses,
    observations,
    intervals,
    timers,
    fire() {
      for (const timer of timers.values()) timer();
    },
  };
}
const fix = {
  coords: { latitude: -23.5, longitude: -47.45, accuracy: 12.5 },
  timestamp: Date.parse("2026-09-22T12:00:00.000Z"),
};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("mobile resume requests a fresh fix even if the suspended browser never calls back", async () => {
  const h = harness();
  h.sharer.start();
  const old = h.reads[0]!;
  h.sharer.stop();
  h.sharer.start();
  assert.equal(h.reads.length, 2);
  old.fail({ code: 1 });
  old.fix(fix);
  h.fire();
  assert.equal(
    h.reads.length,
    2,
    "late old callbacks must not unlock the active read",
  );
  assert.deepEqual(h.sent, []);
  h.reads[1]!.fix(fix);
  await settle();
  assert.equal(h.sent.length, 1);
  assert.equal(h.statuses.at(-1), "sent");
  h.sharer.stop();
});

test("a synchronous adapter failure releases its lock without disabling later GPS updates", async () => {
  let attempts = 0;
  const h = harness({
    send: () => {
      attempts++;
      throw new Error("adapter unavailable");
    },
  });
  h.sharer.start();
  h.reads[0]!.fix(fix);
  await settle();
  assert.equal(h.statuses.at(-1), "failed");
  h.fire();
  h.reads[1]!.fix(fix);
  await settle();
  assert.equal(attempts, 2);
  h.sharer.stop();
});

test("GPS forwards observed accuracy and capture timestamp without inventing them", async () => {
  const h = harness();
  h.sharer.start();
  h.reads[0]!.fix(fix);
  await settle();
  assert.deepEqual(h.sent[0], {
    lat: -23.5,
    lng: -47.45,
    accuracyMeters: 12.5,
    recordedAt: "2026-09-22T12:00:00.000Z",
  });
  h.fire();
  h.reads[1]!.fix({ coords: { latitude: -23.51, longitude: -47.46 } });
  await settle();
  assert.deepEqual(h.sent[1], { lat: -23.51, lng: -47.46 });
  h.sharer.stop();
});

test("nonfinite GPS metadata is omitted while ordinary position sharing continues", async () => {
  const h = harness();
  h.sharer.start();
  h.reads[0]!.fix({
    coords: { latitude: -23, longitude: -47, accuracy: Infinity },
    timestamp: NaN,
  });
  await settle();
  assert.deepEqual(h.sent[0], { lat: -23, lng: -47 });
  assert.equal(h.statuses.at(-1), "sent");
  h.sharer.stop();
});

test("finite timestamps outside JavaScript date range cannot crash or stall GPS collection", async () => {
  const h = harness();
  h.sharer.start();
  assert.doesNotThrow(() => h.reads[0]!.fix({ ...fix, timestamp: 1e30 }));
  await settle();
  assert.deepEqual(h.sent[0], {
    lat: -23.5,
    lng: -47.45,
    accuracyMeters: 12.5,
  });
  h.fire();
  assert.equal(
    h.reads.length,
    2,
    "the invalid timestamp must not retain the in-flight lock",
  );
  h.sharer.stop();
});

test("simple sharing requests fresh high-accuracy GPS without enabling route history", async () => {
  const h = harness();
  h.sharer.start();
  assert.equal(h.reads[0]!.options?.enableHighAccuracy, true);
  assert.equal(h.reads[0]!.options?.maximumAge, 0);
  h.reads[0]!.fix(fix);
  await settle();
  h.fire();
  assert.equal(h.reads[1]!.options?.enableHighAccuracy, true);
  assert.equal(h.reads[1]!.options?.maximumAge, 0);
  h.sharer.stop();
});

test("a GPS fix arriving after stop and restart cannot cross into renewed consent", async () => {
  const h = harness();
  h.sharer.start();
  const oldRead = h.reads[0]!;
  h.sharer.stop();
  h.sharer.start();
  oldRead.fix(fix);
  await settle();
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.statuses, ["locating", "off", "locating"]);
  assert.equal(
    h.reads.length,
    2,
    "resume starts a fresh read without waiting for the old GPS callback",
  );
  h.fire();
  h.reads.at(-1)!.fix({ ...fix, timestamp: fix.timestamp + 30000 });
  await settle();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0]!.recordedAt, "2026-09-22T12:00:30.000Z");
  h.sharer.stop();
});

test("a permission error from the old generation cannot turn off the restarted session", async () => {
  const h = harness();
  h.sharer.start();
  const oldRead = h.reads[0]!;
  h.sharer.stop();
  h.sharer.start();
  oldRead.fail({ code: 1 });
  assert.equal(h.sharer.running(), true);
  assert.equal(h.statuses.at(-1), "locating");
  h.fire();
  h.reads.at(-1)!.fix(fix);
  await settle();
  assert.equal(h.sent.length, 1);
  h.sharer.stop();
});

test("a successful old HTTP response cannot label the restarted session as sending GPS", async () => {
  let resolveSend!: (value: PositionOutcome) => void;
  const h = harness({
    send: () =>
      new Promise((resolve) => {
        resolveSend = resolve;
      }),
  });
  h.sharer.start();
  h.reads[0]!.fix(fix);
  h.sharer.stop();
  h.sharer.start();
  resolveSend("sent");
  await settle();
  assert.deepEqual(h.statuses, ["locating", "off", "locating"]);
  h.fire();
  assert.equal(h.reads.length, 2);
  h.sharer.stop();
});

test("an old HTTP rejection cannot replace the restarted session status", async () => {
  let rejectSend!: (error: Error) => void;
  const h = harness({
    send: () =>
      new Promise((_resolve, reject) => {
        rejectSend = reject;
      }),
  });
  h.sharer.start();
  h.reads[0]!.fix(fix);
  h.sharer.stop();
  h.sharer.start();
  rejectSend(new Error("old network failure"));
  await settle();
  assert.deepEqual(h.statuses, ["locating", "off", "locating"]);
  h.sharer.stop();
});

test("observation age includes old GPS cache and HTTP latency, without inventing missing timestamps", async () => {
  let perf = 10_000;
  let resolveSend!: (value: PositionOutcome) => void;
  const h = harness({
    now: () => perf,
    wallNow: () => fix.timestamp + 8_000,
    send: () =>
      new Promise((resolve) => {
        resolveSend = resolve;
      }),
  });
  h.sharer.start();
  h.reads[0]!.fix(fix);
  perf += 12_000;
  resolveSend("sent");
  await settle();
  assert.deepEqual(h.observations, [2_000]);
  assert.equal(perf - h.observations[0]!, 20_000);
  h.fire();
  h.reads[1]!.fix({ coords: fix.coords });
  resolveSend("sent");
  await settle();
  assert.equal(h.observations[1], undefined);
  h.sharer.stop();
});

test("future device time is clamped to now and a discarded fix cannot renew an observation", async () => {
  let outcome: PositionOutcome = "sent";
  const h = harness({
    wallNow: () => fix.timestamp - 5_000,
    send: async () => outcome,
  });
  h.sharer.start();
  h.reads[0]!.fix(fix);
  await settle();
  assert.deepEqual(h.observations, [1000]);
  outcome = "discarded";
  h.fire();
  h.reads[1]!.fix(fix);
  await settle();
  assert.deepEqual(h.observations, [1000]);
  assert.equal(h.statuses.at(-1), "discarded");
  h.sharer.stop();
});

test("cadence updates keep one timer and no extra reads when route phase changes", async () => {
  let interval = 30_000;
  const h = harness({ intervalMs: () => interval });
  h.sharer.start();
  h.reads[0]!.fix(fix);
  await settle();
  interval = POSITION_ROUTE_INTERVAL_MS;
  h.sharer.start();
  h.sharer.start();
  assert.deepEqual(h.intervals, [30_000, 10_000]);
  assert.equal(h.timers.size, 1);
  assert.equal(h.reads.length, 1);
  h.fire();
  assert.equal(h.reads.length, 2);
  h.sharer.stop("paused");
  assert.equal(h.timers.size, 0);
  h.sharer.start();
  assert.equal(h.statuses.at(-1), "resuming");
  assert.equal(h.reads.length, 3);
  assert.equal(h.timers.size, 1);
  h.sharer.stop();
});

test("duplicate GPS callbacks cannot send twice or revoke an in-flight successful read", async () => {
  const h = harness();
  h.sharer.start();
  h.reads[0]!.fix(fix);
  h.reads[0]!.fix(fix);
  h.reads[0]!.fail({ code: 1 });
  await settle();
  assert.equal(h.sent.length, 1);
  assert.equal(h.statuses.at(-1), "sent");
  assert.equal(h.sharer.running(), true);
  h.sharer.stop();
});

test("offline pause while an old POST settles retains singleflight and resumes immediately", async () => {
  let resolveSend!: (value: PositionOutcome) => void;
  const h = harness({
    send: () =>
      new Promise((resolve) => {
        resolveSend = resolve;
      }),
  });
  h.sharer.start();
  h.reads[0]!.fix(fix);
  h.sharer.stop("offline");
  h.sharer.start();
  h.sharer.start();
  assert.equal(h.reads.length, 1);
  resolveSend("sent");
  await settle();
  assert.equal(
    h.reads.length,
    2,
    "fresh reading begins as soon as the old POST finishes",
  );
  assert.deepEqual(h.statuses, ["locating", "offline", "resuming"]);
  assert.equal(h.timers.size, 1);
  h.sharer.stop();
});
