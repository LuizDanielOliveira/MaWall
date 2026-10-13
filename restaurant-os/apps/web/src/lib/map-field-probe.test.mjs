import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";
const { installMapFieldProbe, summarizeMapSamples } = loadComponent(
  "lib/map-field-probe.ts",
);
const options = {
  durationMs: 1000,
  seed: 123,
  scenario: "dense",
  concurrentSuites: false,
};
function fixture(t, enabled = true) {
  let now = 0,
    id = 0,
    quality = "full";
  const frames = new Map(),
    handlers = new Map();
  const globalValues = {};
  for (const [key, value] of Object.entries({
    performance: { now: () => now },
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 2,
    requestAnimationFrame: (cb) => {
      frames.set(++id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
    PerformanceObserver: undefined,
  })) {
    globalValues[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  delete window.__mawallMapField;
  const events = {
    on(e, fn) {
      const list = handlers.get(e) ?? new Set();
      list.add(fn);
      handlers.set(e, list);
    },
    off(e, fn) {
      handlers.get(e)?.delete(fn);
    },
  };
  const host = document.createElement("div");
  host.dataset.secret = "private name and address";
  const dispose = installMapFieldProbe({
    enabled,
    host,
    events,
    engine: "mapbox",
    quality: () => quality,
  });
  t.after(() => {
    dispose();
    delete window.__mawallMapField;
    for (const [key, value] of Object.entries(globalValues)) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  return {
    host,
    dispose,
    control: window.__mawallMapField?.probes.mapbox,
    frames,
    handlers,
    emit: (e) => {
      for (const fn of handlers.get(e) ?? []) fn();
    },
    frame() {
      now += 16;
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(now);
    },
    quality: (q) => {
      quality = q;
    },
  };
}
test("disabled probe exposes nothing and enabled probe does not measure until requested", (t) => {
  const off = fixture(t, false);
  assert.equal(window.__mawallMapField, undefined);
  assert.equal(off.frames.size, 0);
  assert.equal(off.handlers.size, 0);
});
test("probe separates motion frame proxy, interaction proxy and unavailable metrics, with no identifiers", (t) => {
  const h = fixture(t);
  assert.equal(h.frames.size, 0);
  assert.equal(h.handlers.size, 0);
  h.control.start(options);
  assert.equal(h.frames.size, 0);
  h.emit("movestart");
  h.frame();
  h.frame();
  h.quality("lite");
  h.frame();
  h.host.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  h.frame();
  h.frame();
  h.emit("moveend");
  h.emit("webglcontextlost");
  const report = h.control.stop();
  assert.equal(report.movingRafIntervalMs.p95, 16);
  assert.equal(report.movingRafFpsP50, 62.5);
  assert.equal(report.inputToFrameProxyMs.p95, 32);
  assert.deepEqual(report.qualityTransitions, ["full", "lite"]);
  assert.equal(report.jsHeap.deltaBytes, null);
  assert.equal(report.longTasks.totalMs, null);
  assert.equal(report.contextLosses, 1);
  assert.ok(!JSON.stringify(report).includes("private name"));
  assert.equal(h.frames.size, 0);
  assert.ok([...h.handlers.values()].every((set) => set.size === 0));
  report.qualityTransitions.push("invalid");
  assert.deepEqual(h.control.snapshot().qualityTransitions, ["full", "lite"]);
});
test("invalid or sensitive options are rejected; repeated start cannot add observers or loops", (t) => {
  const h = fixture(t);
  for (const input of [
    { ...options, durationMs: 60001 },
    { ...options, seed: NaN },
    { ...options, address: "secret" },
    { ...options, scenario: "unknown" },
  ])
    assert.throws(() => h.control.start(input));
  h.control.start(options);
  assert.throws(() => h.control.start(options));
  h.dispose();
  assert.equal(h.control.snapshot().reason, "unmounted");
  assert.throws(() => h.control.start(options));
  assert.equal(window.__mawallMapField.probes.mapbox, undefined);
});
test("hiding the page cancels callbacks and ends measurement instead of reporting background throttling as jank", (t) => {
  const h = fixture(t);
  h.control.start(options);
  h.emit("movestart");
  h.frame();
  window.dispatchEvent(new window.Event("pagehide"));
  assert.equal(h.control.snapshot().reason, "page-hidden");
  assert.equal(h.control.snapshot().hiddenInterruptions, 1);
  assert.equal(h.frames.size, 0);
});
test("empty samples are unknown and sample caps remain explicit in percentiles", () => {
  assert.deepEqual(summarizeMapSamples({ values: [], dropped: 0 }), {
    samples: 0,
    dropped: 0,
    p50: null,
    p95: null,
    max: null,
  });
  assert.deepEqual(
    summarizeMapSamples({ values: [100, 10, 30, 20], dropped: 4 }),
    { samples: 4, dropped: 4, p50: 20, p95: 100, max: 100 },
  );
});
