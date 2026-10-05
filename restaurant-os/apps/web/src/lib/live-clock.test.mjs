import assert from "node:assert/strict";
import test from "node:test";
import { createLiveClock, projectLiveClock } from "./live-clock.js";
import { triageDeliveries } from "../components/delivery/delivery-triage.js";

function fakeRuntime(initialNowMs = 1_000) {
  let nowMs = initialNowMs;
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
  const clock = createLiveClock(env.runtime);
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
  const clock = createLiveClock(env.runtime);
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
  const clock = createLiveClock(env.runtime);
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
  const clock = createLiveClock(env.runtime);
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

test("a minutes projection keeps 59 second notifications from changing its React snapshot", () => {
  const env = fakeRuntime();
  const clock = createLiveClock(env.runtime);
  const projection = projectLiveClock(clock, (nowMs) => Math.floor((nowMs - 1_000) / 60_000));
  assert.equal(projection.subscribe, clock.subscribe, "timer ownership stays on the original clock");
  const snapshots = [];
  let previous = projection.getSnapshot();
  let notifications = 0;
  const unsubscribe = clock.subscribe(() => {
    notifications++;
    const next = projection.getSnapshot();
    if (!Object.is(previous, next)) snapshots.push(next);
    previous = next;
  });
  try {
    for (let second = 0; second < 59; second++) {
      env.advance(1_000);
      assert.equal(projection.getSnapshot(), 1_000);
    }
    assert.equal(clock.getSnapshot(), 60_000, "the full-resolution global clock still advances every second");
    assert.equal(notifications, 59);
    assert.deepEqual(snapshots, []);
    env.advance(1_000);
    assert.equal(projection.getSnapshot(), 61_000);
    assert.deepEqual(snapshots, [61_000]);
    assert.equal(env.timers.size, 1);
  } finally {
    unsubscribe();
  }
  assert.equal(env.timers.size, 0);
  assert.equal(env.visibilityListeners.size, 0);
});

test("a scheduled reason expires exactly at its timestamp even within an unchanged waited minute", () => {
  const env = fakeRuntime();
  const clock = createLiveClock(env.runtime);
  const scheduledForMs = 30_500;
  const projection = projectLiveClock(clock, (nowMs) =>
    `${Math.max(0, Math.floor((nowMs - 1_000) / 60_000))}:${scheduledForMs > nowMs}`,
  );
  const unsubscribe = projection.subscribe(() => {});
  try {
    env.advance(29_499);
    assert.equal(projection.getSnapshot(), 1_000);
    env.advance(1);
    assert.equal(clock.getSnapshot(), scheduledForMs);
    assert.equal(projection.getSnapshot(), scheduledForMs, "future is strict >, never >=");
    env.advance(1_000);
    assert.equal(projection.getSnapshot(), scheduledForMs);
  } finally {
    unsubscribe();
  }
});

test("server offsets update projected minutes and scheduled state immediately in either direction", () => {
  const env = fakeRuntime();
  const clock = createLiveClock(env.runtime);
  const projection = projectLiveClock(clock, (nowMs) =>
    `${Math.max(0, Math.floor((nowMs - 1_000) / 60_000))}:${30_500 > nowMs}`,
  );
  const unsubscribe = projection.subscribe(() => {});
  try {
    clock.setOffset(65_000);
    assert.equal(projection.getSnapshot(), 66_000);
    clock.setOffset(64_000);
    assert.equal(projection.getSnapshot(), 66_000, "same displayed state keeps its previous timestamp");
    clock.setOffset(30_000);
    assert.equal(projection.getSnapshot(), 31_000, "minute changes before scheduled state does");
    clock.setOffset(29_499);
    assert.equal(projection.getSnapshot(), 30_499, "backward offset restores the future scheduled reason");
    clock.setOffset(-120_000);
    assert.equal(projection.getSnapshot(), 30_499, "negative waited time still displays the same clamped zero minute");
    clock.setOffset(60_000);
    assert.equal(projection.getSnapshot(), 61_000);
  } finally {
    unsubscribe();
  }
});

test("Object.is preserves NaN keys and distinguishes negative zero without allocating another timer", () => {
  const env = fakeRuntime();
  const clock = createLiveClock(env.runtime);
  let key = NaN;
  const projection = projectLiveClock(clock, () => key);
  const unsubscribe = projection.subscribe(() => {});
  try {
    env.advance(59_000);
    assert.equal(projection.getSnapshot(), 1_000);
    key = -0;
    assert.equal(projection.getSnapshot(), 60_000);
    env.advance(1_000);
    key = 0;
    assert.equal(projection.getSnapshot(), 61_000);
    assert.equal(env.timers.size, 1);
  } finally {
    unsubscribe();
  }
});

test("a projection releases hidden and unsubscribed work, then catches up when its Activity subscribes again", () => {
  const env = fakeRuntime();
  const clock = createLiveClock(env.runtime);
  const projection = projectLiveClock(clock, (nowMs) => Math.floor((nowMs - 1_000) / 60_000));
  let unsubscribe = projection.subscribe(() => {});
  try {
    env.visibility(true);
    env.advance(120_000);
    assert.equal(projection.getSnapshot(), 1_000);
    assert.equal(env.timers.size, 0);
    env.visibility(false);
    assert.equal(projection.getSnapshot(), 121_000);
    assert.equal(env.timers.size, 1);
    unsubscribe();
    assert.equal(env.timers.size, 0);
    assert.equal(env.visibilityListeners.size, 0);
    env.advance(120_000);
    assert.equal(projection.getSnapshot(), 121_000);
    unsubscribe = projection.subscribe(() => {});
    assert.equal(projection.getSnapshot(), 241_000);
    assert.equal(env.timers.size, 1);
    assert.equal(env.visibilityListeners.size, 1);
  } finally {
    unsubscribe();
  }
  assert.equal(env.timers.size, 0);
  assert.equal(env.visibilityListeners.size, 0);
});
