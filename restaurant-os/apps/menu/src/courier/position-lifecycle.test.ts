import assert from "node:assert/strict";
import test from "node:test";

import {
  createPositionSharer,
  type GeolocationLike,
  type GeoFix,
  type PositionOutcome,
} from "./position.ts";
import type { PositionStatus } from "./state.ts";

type OnFix = Parameters<GeolocationLike["getCurrentPosition"]>[0];
type OnError = Parameters<GeolocationLike["getCurrentPosition"]>[1];
function harness(
  options: {
    precise?: () => boolean;
    send?: (fix: GeoFix) => Promise<PositionOutcome>;
  } = {},
) {
  const reads: { fix: OnFix; fail: OnError; options?: PositionOptions }[] = [];
  const timers = new Map<number, () => void>();
  const sent: GeoFix[] = [];
  const statuses: PositionStatus[] = [];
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
    precise: options.precise,
    onStatus(status) {
      statuses.push(status);
    },
    now: () => 1000,
    setInterval(handler) {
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

test("precise GPS is requested only when the current tracking choice needs it", async () => {
  let precise = false;
  const h = harness({ precise: () => precise });
  h.sharer.start();
  assert.equal(h.reads[0]!.options?.enableHighAccuracy, false);
  assert.equal(h.reads[0]!.options?.maximumAge, 15000);
  h.reads[0]!.fix(fix);
  await settle();
  precise = true;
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
