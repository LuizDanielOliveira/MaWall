import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(
  new URL("../components/delivery/courier-gps-motion.ts", import.meta.url),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
});
const { createCourierGpsMotion } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
const sample = (lng, lat = 0, at = 1000) => ({
  lng,
  lat,
  at: at === null ? null : new Date(at).toISOString(),
});
const close = (actual, expected, delta = 1e-8) =>
  assert.ok(Math.abs(actual - expected) < delta, `${actual} != ${expected}`);
function setup({ wallNow = 12_000 } = {}) {
  let now = 0;
  let sequence = 0;
  let allowed = true;
  const frames = new Map();
  const controller = createCourierGpsMotion({
    now: () => now,
    wallNow: () => wallNow + now,
    canAnimate: () => allowed,
    requestFrame: (callback) => {
      frames.set(++sequence, callback);
      return sequence;
    },
    cancelFrame: (id) => frames.delete(id),
  });
  return {
    controller,
    frames,
    allow(value) {
      allowed = value;
    },
    step(ms) {
      now += ms;
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback();
    },
  };
}
function marker() {
  const poses = [];
  const moving = [];
  let visible = true;
  return {
    poses,
    moving,
    hide() {
      visible = false;
    },
    isVisible: () => visible,
    render: (pose) => poses.push({ ...pose }),
    setMoving: (value) => moving.push(value),
    get last() {
      return poses.at(-1);
    },
  };
}

test("GPS only interpolates between confirmed samples, lands exactly and stops without extrapolation", () => {
  const h = setup();
  const m = marker();
  h.controller.update("courier", sample(0), m);
  assert.equal(h.frames.size, 0);
  assert.equal(m.last.bearing, null);
  h.controller.update("courier", sample(0.00036, 0, 6000), m);
  assert.equal(h.frames.size, 1);
  assert.deepEqual(m.moving, [true]);
  h.step(450);
  close(m.last.lng, 0.00018);
  close(m.last.bearing, 90);
  h.step(450);
  assert.equal(m.last.lng, 0.00036);
  assert.equal(h.frames.size, 0);
  assert.deepEqual(m.moving, [true, false]);
  const count = m.poses.length;
  h.step(60_000);
  assert.equal(m.poses.length, count);
});

test("new GPS during a transition retargets from the current pose and identical polling does not restart", () => {
  const h = setup();
  const m = marker();
  h.controller.update("courier", sample(0), m);
  h.controller.update("courier", sample(0.00036, 0, 6000), m);
  h.step(450);
  const midpoint = m.last.lng;
  h.controller.update("courier", sample(0.00054, 0, 8000), m);
  h.step(100);
  assert.ok(m.last.lng > midpoint && m.last.lng < 0.00054);
  h.controller.update("courier", sample(0.00054, 0, 8000), m);
  h.step(800);
  assert.equal(m.last.lng, 0.00054);
  assert.equal(h.frames.size, 0);
});

test("late responses, conflicting equal timestamps and invalid positions cannot rewind a courier", () => {
  const h = setup();
  const m = marker();
  h.controller.update("courier", sample(0.00036, 0, 6000), m);
  for (const bad of [
    sample(0, 0, 1000),
    sample(0, 0, 6000),
    sample(0, 0, null),
    sample(NaN),
    sample(181),
    sample(0, 91),
  ]) {
    assert.equal(h.controller.update("courier", bad, m), false);
  }
  assert.equal(m.poses.length, 1);
  assert.equal(m.last.lng, 0.00036);
  assert.equal(h.frames.size, 0);
});

test("small corrections during movement stay smooth; rapid samples cannot build up a large visual jump", () => {
  const h = setup();
  const m = marker();
  h.controller.update("courier", sample(0), m);
  h.controller.update("courier", sample(0.00036, 0, 6000), m);
  h.step(450);
  const midpoint = m.last.lng;
  h.controller.update("courier", sample(0.000361, 0, 8000), m);
  assert.equal(m.last.lng, midpoint);
  assert.equal(h.frames.size, 1);
  h.step(900);
  assert.equal(m.last.lng, 0.000361);

  const fast = setup();
  const n = marker();
  fast.controller.update("courier", sample(0), n);
  fast.controller.update("courier", sample(0.0003, 0, 6000), n);
  fast.controller.update("courier", sample(0.0006, 0, 8000), n);
  fast.controller.update("courier", sample(0.0009, 0, 10_000), n);
  assert.equal(
    n.last.lng,
    0.0009,
    "snap when the displayed gap grows beyond one short segment",
  );
  assert.equal(fast.frames.size, 0);
});

test("GPS jitter, large jumps, implausible speed and reconnect gaps snap without invented travel", () => {
  for (const next of [
    sample(0.000001, 0, 6000),
    sample(0.001, 0, 6000),
    sample(0.00036, 0, 1001),
    sample(0.00036, 0, 30_000),
  ]) {
    const h = setup();
    const m = marker();
    h.controller.update("courier", sample(0), m);
    h.controller.update("courier", next, m);
    assert.equal(h.frames.size, 0);
    assert.equal(m.last.lng, next.lng);
    assert.equal(m.last.bearing, null);
    assert.equal(m.moving.includes(true), false);
  }
});

test("two ordered but stale or future samples never replay even when their gap is short", () => {
  for (const wallNow of [120_000, -120_000]) {
    const h = setup({ wallNow });
    const m = marker();
    h.controller.update("courier", sample(0), m);
    h.controller.update("courier", sample(0.00036, 0, 6000), m);
    assert.equal(m.last.lng, 0.00036);
    assert.equal(m.last.bearing, null);
    assert.equal(h.frames.size, 0);
    assert.equal(m.moving.includes(true), false);
  }
});

test("hidden, offscreen or reduced-motion maps never schedule a tween and hiding settles immediately", () => {
  for (const mode of ["hidden", "offscreen", "reduced-motion"]) {
    const h = setup();
    const m = marker();
    h.controller.update("courier", sample(0), m);
    if (mode === "offscreen") m.hide();
    else h.allow(false);
    h.controller.update("courier", sample(0.00036, 0, 6000), m);
    assert.equal(m.last.lng, 0.00036);
    assert.equal(h.frames.size, 0);
    assert.equal(m.moving.includes(true), false);
  }
  const h = setup();
  const m = marker();
  h.controller.update("courier", sample(0), m);
  h.controller.update("courier", sample(0.00036, 0, 6000), m);
  h.step(200);
  h.allow(false);
  h.controller.settle();
  assert.equal(m.last.lng, 0.00036);
  assert.equal(h.frames.size, 0);
  h.allow(true);
  h.step(5000);
  assert.equal(h.frames.size, 0, "no replay on return to the foreground");
});

test("heading uses the shortest turn across south and refresh does not invent position changes", () => {
  const h = setup();
  const m = marker();
  h.controller.update("courier", sample(0), m);
  h.controller.update("courier", sample(0.000006, -0.0003, 6000), m);
  h.step(900);
  const firstHeading = m.last.bearing;
  h.controller.update("courier", sample(0, -0.0006, 11_000), m);
  h.step(450);
  assert.ok(Math.abs(m.last.bearing - firstHeading) < 5);
  assert.ok(m.last.bearing > 175 && m.last.bearing < 185);
  const pose = { ...m.last };
  h.controller.refresh("courier");
  assert.deepEqual(m.last, pose);
});

test("all couriers share one finite frame and writes stay below thirty per second", () => {
  const h = setup();
  const markers = Array.from({ length: 40 }, marker);
  for (const [id, m] of markers.entries()) {
    h.controller.update(String(id), sample(0), m);
    h.controller.update(String(id), sample(0.00036, 0, 6000), m);
  }
  assert.equal(h.frames.size, 1);
  for (let time = 0; time < 1000; time += 8) h.step(8);
  assert.equal(h.frames.size, 0);
  for (const m of markers) {
    assert.ok(m.poses.length <= 30);
    assert.equal(m.last.lng, 0.00036);
  }
});

test("removal and disposal cancel work; a raced callback cannot write to a removed map", () => {
  for (const operation of ["remove", "dispose"]) {
    const h = setup();
    const m = marker();
    h.controller.update("courier", sample(0), m);
    h.controller.update("courier", sample(0.00036, 0, 6000), m);
    const raced = [...h.frames.values()][0];
    if (operation === "remove") h.controller.remove("courier");
    else h.controller.dispose();
    const count = m.poses.length;
    assert.equal(h.frames.size, 0);
    raced();
    h.step(1000);
    assert.equal(m.poses.length, count);
    assert.equal(h.frames.size, 0);
  }
});
