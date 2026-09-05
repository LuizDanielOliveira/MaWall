import assert from "node:assert/strict";
import test from "node:test";
import { createDeliveryClock } from "../components/delivery/delivery-clock.js";
import { triageDeliveries } from "../components/delivery/delivery-triage.js";

function fakeRuntime() {
  let nowMs = 1_000;
  let hidden = false;
  let sequence = 0;
  const timers = new Map();
  const visibilityListeners = new Set();
  const runtime = {
    now: () => nowMs,
    setInterval(callback, delay) {
      assert.equal(delay, 1_000);
      const id = ++sequence;
      timers.set(id, callback);
      return id;
    },
    clearInterval: (id) => timers.delete(id),
    isHidden: () => hidden,
    subscribeVisibility(callback) {
      visibilityListeners.add(callback);
      return () => visibilityListeners.delete(callback);
    },
  };
  return {
    runtime,
    timers,
    visibilityListeners,
    advance(milliseconds) {
      nowMs += milliseconds;
      for (const callback of [...timers.values()]) callback();
    },
    visibility(value) {
      hidden = value;
      for (const callback of visibilityListeners) callback();
    },
  };
}

test("30 delivery subscribers share one clock and dispose all work on unmount", () => {
  const env = fakeRuntime();
  const clock = createDeliveryClock(env.runtime);
  assert.equal(env.timers.size, 0);
  let notifications = 0;
  const unsubscribes = Array.from({ length: 30 }, () =>
    clock.subscribe(() => notifications++),
  );
  assert.equal(env.timers.size, 1);
  assert.equal(env.visibilityListeners.size, 1);
  env.advance(1_000);
  assert.equal(notifications, 30);
  assert.equal(clock.getSnapshot(), 2_000);
  for (const unsubscribe of unsubscribes.slice(0, 29)) unsubscribe();
  assert.equal(env.timers.size, 1);
  unsubscribes[29]();
  assert.equal(env.timers.size, 0);
  assert.equal(env.visibilityListeners.size, 0);
});

test("hidden tabs stop the shared timer and resume from current server time", () => {
  const env = fakeRuntime();
  const clock = createDeliveryClock(env.runtime);
  clock.setOffset(30_000);
  let notifications = 0;
  const unsubscribe = clock.subscribe(() => notifications++);
  env.visibility(true);
  assert.equal(env.timers.size, 0);
  env.advance(120_000);
  assert.equal(notifications, 0);
  assert.equal(clock.getSnapshot(), 31_000);
  env.visibility(false);
  assert.equal(clock.getSnapshot(), 151_000);
  assert.equal(notifications, 1);
  assert.equal(env.timers.size, 1);
  unsubscribe();
});

test("clock offset correction reaches subscribers immediately and repeated offsets do not notify", () => {
  const env = fakeRuntime();
  const clock = createDeliveryClock(env.runtime);
  let notifications = 0;
  const unsubscribe = clock.subscribe(() => notifications++);
  clock.setOffset(60_000);
  assert.equal(clock.getSnapshot(), 61_000);
  assert.equal(notifications, 1);
  clock.setOffset(60_000);
  assert.equal(notifications, 1);
  clock.setOffset(-500);
  assert.equal(clock.getSnapshot(), 500);
  clock.setOffset(Number.NaN);
  assert.equal(clock.getSnapshot(), 1_000);
  unsubscribe();
});

test("urgency can cross a static minutesOut score as the shared clock advances", () => {
  const env = fakeRuntime();
  const clock = createDeliveryClock(env.runtime);
  const unsubscribe = clock.subscribe(() => {});
  const deliveries = [
    { id: "deadline", deadlineAt: new Date(1_000).toISOString() },
    { id: "legacy", minutesOut: 1 },
  ];
  const ids = () =>
    triageDeliveries({
      deliveries,
      sort: "urgency",
      nowMs: clock.getSnapshot(),
    }).map((delivery) => delivery.id);
  assert.deepEqual(ids(), ["legacy", "deadline"]);
  env.advance(61_000);
  assert.deepEqual(ids(), ["deadline", "legacy"]);
  unsubscribe();
});
