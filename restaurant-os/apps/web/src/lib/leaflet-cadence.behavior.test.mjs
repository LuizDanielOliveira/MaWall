import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { mountLeafletEngine } from "./testing/leaflet-engine-harness.mjs";
import { serverRunsOf } from "./testing/server-runs.mjs";

test("Leaflet schedules useful work only, preserves absolute pose/cadence and cancels on pause/disposal", async (t) => {
  const steps = [];
  globalThis.__leafletCadenceSteps = steps;
  t.after(() => delete globalThis.__leafletCadenceSteps);
  const qualityUrl = new URL(
    "./map-quality.ts?cadence-original",
    import.meta.url,
  ).href;
  const stubs = {
    "/lib/map-quality.ts": `import * as real from ${JSON.stringify(qualityUrl)};
      export * from ${JSON.stringify(qualityUrl)};
      export function createMapQualityMeter(options) {
        const meter = real.createMapQualityMeter(options), record = meter.recordStep;
        meter.recordStep = (now, expected) => {
          globalThis.__leafletCadenceSteps.push({ now, expected });
          record(now, expected);
        };
        return meter;
      }`,
  };
  // Diagnostic replay of an archived repository source, with the same assertions.
  // Normal test/gate runs always load the current component.
  if (process.env.MAWALL_LEAFLET_CADENCE_SOURCE) {
    const require = createRequire(import.meta.url);
    const esbuild = createRequire(require.resolve("vite/package.json"))(
      "esbuild",
    );
    stubs["/components/delivery/LeafletDeliveryMap.tsx"] =
      esbuild.transformSync(
        readFileSync(process.env.MAWALL_LEAFLET_CADENCE_SOURCE, "utf8"),
        { loader: "tsx", format: "esm", jsx: "automatic" },
      ).code;
  }
  const start = Date.parse("2026-10-23T12:00:00Z");
  let elapsed = 0,
    hidden = false,
    reduced = false,
    sequence = 0;
  t.mock.method(Date, "now", () => start + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  const h = await mountLeafletEngine(t, {
    profile: "operacao",
    seed: 11,
    now: new Date(start).toISOString(),
    stubs,
  });
  const { React, L, window: win, document: doc } = h;
  const mediaListeners = new Set();
  win.matchMedia = () => ({
    get matches() {
      return reduced;
    },
    addEventListener(_type, fn) {
      mediaListeners.add(fn);
    },
    removeEventListener(_type, fn) {
      mediaListeners.delete(fn);
    },
  });
  Object.defineProperty(doc, "hidden", {
    get: () => hidden,
    configurable: true,
  });
  Object.defineProperty(doc, "visibilityState", {
    get: () => (hidden ? "hidden" : "visible"),
    configurable: true,
  });
  const scheduled = new Map();
  const callbacks = { frame: 0, timer: 0 };
  const schedule = (kind, run, delay) => {
    const id = ++sequence;
    scheduled.set(id, { kind, run, at: elapsed + delay });
    return id;
  };
  win.requestAnimationFrame = (run) => schedule("frame", run, 1000 / 60);
  win.cancelAnimationFrame = (id) => scheduled.delete(id);
  win.setTimeout = (run, delay) => schedule("timer", run, delay);
  win.clearTimeout = (id) => scheduled.delete(id);
  const advance = async (ms) => {
    const end = elapsed + ms;
    while (true) {
      const due = [...scheduled].sort((a, b) => a[1].at - b[1].at)[0];
      if (!due || due[1].at > end + 0.000001) break;
      const [id, entry] = due;
      elapsed = Math.max(elapsed, entry.at);
      scheduled.delete(id);
      callbacks[entry.kind]++;
      await React.act(async () => entry.run(elapsed));
    }
    elapsed = end;
  };
  const { cumulative, pointAt } =
    await import("../components/delivery/geo-sim.ts");
  const { lat, lng } = h.data.origin;
  const line = [
    [lng, lat],
    [lng + 0.02, lat + 0.02],
    [lng + 0.04, lat + 0.04],
  ];
  const points = line.map(([x, y]) => [y, x]);
  const { cum, total } = cumulative(points);
  const courier = {
    ...h.data.couriers[0],
    position: null,
    lastPositionAt: null,
  };
  const delivery = {
    ...h.data.deliveries[0],
    id: "cadence-stop",
    courierId: courier.id,
    courierName: courier.name,
    runId: "cadence-run",
    status: "DISPATCHED",
    routeSeq: 1,
    lat: lat + 0.04,
    lng: lng + 0.04,
    dispatchedAt: new Date(start).toISOString(),
    routeGeometry: line,
    routeDurationSec: 600,
    routeSource: "mapbox",
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    deliveredAt: null,
    returnedAt: null,
    attemptEndedAt: null,
  };
  const data = {
    ...h.data,
    deliveries: [delivery],
    couriers: [courier],
    runs: serverRunsOf([delivery]),
  };
  const writes = [];
  const originalSet = L.Marker.prototype.setLatLng;
  t.mock.method(L.Marker.prototype, "setLatLng", function (position) {
    const result = originalSet.call(this, position);
    if (this.getElement()?.querySelector(".rd-veh"))
      writes.push({ at: elapsed, position: L.latLng(position) });
    return result;
  });
  const render = (qualityMode = "full") => h.render({ data, qualityMode });
  await render();
  await advance(250); // Initial Leaflet size measurement is outside cadence accounting.
  const map = h.maps[0];
  const reset = () => {
    steps.length = 0;
    writes.length = 0;
    callbacks.frame = 0;
    callbacks.timer = 0;
  };
  const measure = async (name, duration) => {
    reset();
    await advance(duration);
    const sample = {
      name,
      callbacks: { ...callbacks },
      usefulSteps: steps.map((step) => ({ ...step })),
      writes: writes.map((write) => ({ ...write })),
    };
    t.diagnostic(JSON.stringify(sample));
    for (const write of writes) {
      const expected = pointAt(
        points,
        cum,
        Math.min(1, write.at / 600_000) * total,
      ).pos;
      assert.ok(Math.abs(write.position.lat - expected[0]) < 1e-8);
      assert.ok(Math.abs(write.position.lng - expected[1]) < 1e-8);
    }
    return sample;
  };
  const full = await measure("full-1000ms", 1_000);
  assert.ok(
    full.writes.length >= 3 && full.writes.length <= 4,
    "full quality keeps up to four useful position writes/s",
  );
  await render("lite");
  await advance(500); // Let the current full-size step adopt the new quality.
  const lite = await measure("lite-1000ms", 1_000);
  assert.equal(lite.writes.length, 2, "lite keeps two position writes/s");
  reduced = true;
  await React.act(async () => {
    for (const fn of mediaListeners) fn();
  });
  const reducedSample = await measure("reduced-2000ms", 2_000);
  assert.equal(
    reducedSample.writes.length,
    2,
    "reduced motion still updates once/s",
  );
  const beforePause = writes.length;
  hidden = true;
  await React.act(async () =>
    doc.dispatchEvent(new win.Event("visibilitychange")),
  );
  await advance(5_000);
  assert.equal(
    writes.length,
    beforePause,
    "hidden surface never writes positions",
  );
  assert.equal(scheduled.size, 0, "hidden surface schedules no work");
  hidden = false;
  await React.act(async () =>
    doc.dispatchEvent(new win.Event("visibilitychange")),
  );
  assert.equal(
    writes.at(-1).at,
    elapsed,
    "resumption jumps straight to wall-clock pose",
  );
  await React.act(async () => map.fire("movestart"));
  const dragWrites = writes.length;
  await advance(2_000);
  assert.equal(writes.length, dragWrites);
  assert.equal(scheduled.size, 0);
  await React.act(async () => map.fire("moveend"));
  assert.equal(writes.at(-1).at, elapsed);
  reduced = false;
  await React.act(async () => {
    for (const fn of mediaListeners) fn();
  });
  // A delayed timer uses absolute time; no replay of the missed frames.
  elapsed = 700_000;
  await advance(250);
  assert.deepEqual(writes.at(-1).position, L.latLng(points.at(-1)));
  assert.equal(scheduled.size, 0, "arrival stops the scheduler");
  await h.unmount();
  assert.equal(scheduled.size, 0, "unmount cancels every callback");
  assert.equal(mediaListeners.size, 0);
  // Kept last so diagnostic baseline runs also exercise every behavior above.
  assert.deepEqual(full.callbacks, { frame: 0, timer: 8 });
  assert.deepEqual(lite.callbacks, { frame: 0, timer: 4 });
  assert.deepEqual(reducedSample.callbacks, { frame: 0, timer: 2 });
  for (const [sample, interval] of [
    [full, 125],
    [lite, 250],
    [reducedSample, 1000],
  ]) {
    assert.ok(sample.usefulSteps.length > 1);
    for (let index = 1; index < sample.usefulSteps.length; index++) {
      assert.ok(
        Math.abs(
          sample.usefulSteps[index].now -
            sample.usefulSteps[index - 1].now -
            interval,
        ) < 0.000001,
      );
      assert.equal(sample.usefulSteps[index].expected, interval);
    }
  }
});
