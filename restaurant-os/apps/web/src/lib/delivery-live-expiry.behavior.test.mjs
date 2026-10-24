import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";
import { generateDeliverySnapshot } from "./testing/delivery-fixtures.mjs";
import { serverRunsOf } from "./testing/server-runs.mjs";
import {
  COURIER_POSITION_FRESH_MS,
  courierPositionState,
} from "../components/delivery/courier-report.js";

const { useFreshCourierPositions } = loadComponent(
  "components/delivery/use-fresh-courier-positions.ts",
);

function clock(t) {
  const time = { now: Date.parse("2026-10-23T12:00:00Z"), elapsed: 0 };
  const timers = new Map(),
    frames = new Map();
  let sequence = 0;
  t.mock.method(Date, "now", () => time.now);
  t.mock.method(performance, "now", () => time.elapsed);
  t.mock.method(window, "setTimeout", (callback, delay) => {
    const id = ++sequence;
    timers.set(id, { callback, at: time.elapsed + delay });
    return id;
  });
  t.mock.method(window, "clearTimeout", (id) => timers.delete(id));
  t.mock.method(window, "requestAnimationFrame", (callback) => {
    const id = ++sequence;
    frames.set(id, callback);
    return id;
  });
  t.mock.method(window, "cancelAnimationFrame", (id) => frames.delete(id));
  return {
    time,
    timers,
    frames,
    async advance(ms) {
      await act(async () => {
        time.now += ms;
        time.elapsed += ms;
        for (const [id, timer] of [...timers])
          if (timer.at <= time.elapsed) {
            timers.delete(id);
            timer.callback();
          }
        for (const [id, callback] of [...frames]) {
          frames.delete(id);
          callback(time.elapsed);
        }
      });
    },
  };
}

test("one server-clock deadline expires a 500-courier snapshot without polling, mutation or a per-second render", async (t) => {
  const h = clock(t),
    offset = 3_600_000;
  const at = new Date(h.time.now + offset).toISOString();
  const couriers = Array.from({ length: 500 }, (_, i) => ({
    id: String(i),
    position: { lat: -23.55, lng: -46.63 },
    lastPositionAt: at,
  }));
  const original = JSON.stringify(couriers);
  let renders = 0,
    projected;
  function Fleet({ couriers, offset }) {
    renders++;
    projected = useFreshCourierPositions(couriers, offset);
    return React.createElement(
      "output",
      null,
      projected.filter((c) => c.position).length,
    );
  }
  const app = await mount(Fleet, { couriers, offset });
  t.after(() => app.unmount());
  assert.strictEqual(projected, couriers);
  assert.equal(h.timers.size, 1);
  await h.advance(COURIER_POSITION_FRESH_MS);
  assert.equal(renders, 1, "no full-tree one-second clock");
  assert.equal(
    app.element.textContent,
    "500",
    "TTL endpoint is inclusive like API",
  );
  await h.advance(1);
  assert.equal(app.element.textContent, "0");
  assert.equal(renders, 2);
  assert.equal(h.timers.size, 0, "no polling once fleet expired");
  assert.equal(
    JSON.stringify(couriers),
    original,
    "never erase cached GPS evidence",
  );
  assert.equal(
    courierPositionState(couriers[0], h.time.now + offset).live,
    false,
  );
  const fresh = [
    {
      ...couriers[0],
      lastPositionAt: new Date(h.time.now + offset).toISOString(),
    },
  ];
  await app.render({ couriers: fresh, offset });
  assert.strictEqual(projected, fresh);
  assert.equal(app.element.textContent, "1");
  await app.unmount();
  assert.equal(h.timers.size, 0);
});

test("future GPS has bounded skew and cannot schedule an overflowing timer", async (t) => {
  const h = clock(t),
    offset = 3_600_000;
  const couriers = [15_000, 15_001, 365 * 24 * 60 * 60 * 1000].map(
    (ahead, id) => ({
      id: String(id),
      position: { lat: -23.55, lng: -46.63 },
      lastPositionAt: new Date(h.time.now + offset + ahead).toISOString(),
    }),
  );
  function Fleet() {
    const projected = useFreshCourierPositions(couriers, offset);
    return React.createElement(
      "output",
      null,
      projected.filter((c) => c.position).length,
    );
  }
  const app = await mount(Fleet);
  t.after(() => app.unmount());
  assert.equal(app.element.textContent, "1");
  assert.equal(h.timers.size, 1);
  assert.equal(
    [...h.timers.values()][0].at,
    COURIER_POSITION_FRESH_MS + 15_001,
  );
  await h.advance(COURIER_POSITION_FRESH_MS + 15_001);
  assert.equal(app.element.textContent, "0");
  assert.equal(h.timers.size, 0);
});

test("hidden fleet cancels its deadline; resume expires GPS without renewing rejected timestamps", async (t) => {
  const h = clock(t),
    offset = 3_600_000;
  let hidden = false;
  const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  t.after(() => {
    if (originalHidden) Object.defineProperty(document, "hidden", originalHidden);
    else delete document.hidden;
  });
  const visibility = async (value) => {
    await act(async () => {
      hidden = value;
      document.dispatchEvent(new window.Event("visibilitychange"));
    });
  };
  const couriers = [
    {
      id: "accepted",
      position: { lat: -23.55, lng: -46.63 },
      lastPositionAt: new Date(h.time.now + offset).toISOString(),
    },
    {
      id: "rejected-future",
      position: { lat: -23.56, lng: -46.64 },
      lastPositionAt: new Date(h.time.now + offset + 60_000).toISOString(),
    },
  ];
  const original = JSON.stringify(couriers);
  let renders = 0;
  function Fleet({ couriers }) {
    renders++;
    const projected = useFreshCourierPositions(couriers, offset);
    return React.createElement(
      "output",
      null,
      projected
        .filter((courier) => courier.position)
        .map((courier) => courier.id)
        .join(","),
    );
  }
  const app = await mount(Fleet, { couriers });
  t.after(() => app.unmount());
  assert.equal(app.element.textContent, "accepted");
  assert.equal(h.timers.size, 1);
  const queuedDeadline = [...h.timers.values()][0].callback;
  await visibility(true);
  assert.equal(h.timers.size, 0, "hidden tab cancels its timer immediately");
  await act(async () => queuedDeadline());
  await h.advance(COURIER_POSITION_FRESH_MS + 1);
  assert.equal(
    renders,
    1,
    "even an already queued deadline cannot render while hidden",
  );
  assert.equal(h.timers.size, 0);
  assert.equal(app.element.textContent, "accepted", "no hidden DOM rewrite");
  await visibility(false);
  assert.equal(
    renders,
    2,
    "resume revalidates once, without replaying elapsed ticks",
  );
  assert.equal(
    app.element.textContent,
    "",
    "expired and initially rejected GPS both stay offline",
  );
  assert.equal(h.timers.size, 0);
  assert.equal(JSON.stringify(couriers), original, "cached evidence stays intact");

  const fresh = [
    {
      ...couriers[0],
      lastPositionAt: new Date(h.time.now + offset).toISOString(),
    },
  ];
  await app.render({ couriers: fresh });
  assert.equal(app.element.textContent, "accepted");
  assert.equal(h.timers.size, 1, "new GPS arms one deadline");
  await visibility(true);
  assert.equal(h.timers.size, 0);
  await h.advance(30_000);
  await visibility(false);
  assert.equal(app.element.textContent, "accepted");
  assert.equal(h.timers.size, 1);
  await h.advance(COURIER_POSITION_FRESH_MS - 30_000);
  assert.equal(
    app.element.textContent,
    "accepted",
    "original TTL endpoint remains inclusive",
  );
  await h.advance(1);
  assert.equal(app.element.textContent, "", "time hidden never extends the TTL");
  await app.unmount();
  assert.equal(h.timers.size, 0);
});

for (const depotGps of [false, true])
  test(`same mounted map${depotGps ? " with store GPS near expiry" : ""}: dispatch, late geometry, simulation, GPS1/GPS2, expiry without refetch, new GPS`, async (t) => {
    const h = clock(t),
      offset = 3_600_000;
    Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
      get: () => 1024,
      configurable: true,
    });
    Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
      get: () => 700,
      configurable: true,
    });
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    const fake = createFakeMapboxGl({ stage: document.body });
    const translation = { t: (key) => key };
    const { MapboxDeliveryMap } = loadComponent(
      "components/delivery/MapboxDeliveryMap.tsx",
      {
        "react-i18next": { useTranslation: () => translation },
        "../../ui/formatters": { formatCurrency: String },
        "../../lib/mapbox-gl-loader": { loadMapboxGl: async () => fake.gl },
      },
    );
    function Surface(props) {
      const couriers = useFreshCourierPositions(
        props.couriers,
        props.clockOffsetMs,
      );
      return React.createElement(MapboxDeliveryMap, { ...props, couriers });
    }
    const origin = { lat: -23.55, lng: -46.63 };
    const sample = generateDeliverySnapshot("operacao", 11, {
      now: new Date(h.time.now + offset).toISOString(),
    });
    const pending = sample.deliveries.find((d) => d.status === "PENDING");
    const deliveries = Array.from({ length: 501 }, (_, i) => ({
      ...pending,
      id: `pending-${i}`,
      lat: -23.59,
      lng: -46.67,
    }));
    const courier = {
      ...sample.couriers[0],
      id: "courier-1",
      name: "Ana Paula",
      position: depotGps ? origin : null,
      lastPositionAt: depotGps
        ? new Date(
            h.time.now + offset - COURIER_POSITION_FRESH_MS + 1_000,
          ).toISOString()
        : null,
    };
    let props = {
      token: "pk.fixture",
      origin,
      zones: [],
      maxKm: 10,
      deliveries,
      runs: [],
      couriers: [courier],
      courierColor: new Map([[courier.id, "rgb(36, 88, 184)"]]),
      selectedId: null,
      onSelect() {},
      showDelivered: false,
      showZones: false,
      previewGeometry: null,
      simRoute: null,
      planningActive: false,
      mapKind: "focus",
      perspective: "flat",
      clockOffsetMs: offset,
      simSpeed: 1,
      reduceMotion: false,
      qualityMode: "full",
      frame: { top: 80, right: 16, bottom: 120, left: 16 },
      onFail: () => assert.fail("unexpected map fallback"),
      reachability: null,
    };
    const app = await mount(Surface, props);
    t.after(() => app.unmount());
    await flush();
    const map = fake.created[0];
    await act(async () => map.fire("style.load"));
    await flush();
    const render = async (patch) => {
      props = { ...props, ...patch };
      await app.render(props);
      await flush();
    };
    const simulated = () =>
      fake
        .aliveMarkers()
        .filter((m) => m.element.querySelector(".rd-veh:not(.is-live)"));
    const live = () =>
      fake
        .aliveMarkers()
        .filter((m) => m.element.querySelector(".rd-veh.is-live"));
    assert.equal(simulated().length, 0);
    assert.equal(live().length, depotGps ? 1 : 0);
    const camera = map.camera.length;
    const active = {
      ...deliveries[0],
      status: "DISPATCHED",
      courierId: courier.id,
      courierName: courier.name,
      runId: "run-1",
      routeSeq: 1,
      dispatchedAt: new Date(h.time.now + offset).toISOString(),
      routeSource: "mapbox",
      routeDurationSec: 900,
      routeGeometry: null,
      arrivedAt: null,
      attemptEndedAt: null,
    };
    let rows = [active, ...deliveries.slice(1)];
    await render({ deliveries: rows, runs: serverRunsOf(rows) });
    if (depotGps) {
      assert.equal(
        simulated().length,
        0,
        "recent store GPS initially takes precedence over simulation",
      );
      await h.advance(1_001);
      assert.equal(
        live().length,
        0,
        "store GPS expires with no successful poll or SSE refresh",
      );
    }
    assert.equal(
      simulated().length,
      0,
      "no invented motion while route line is missing",
    );
    rows = [
      {
        ...active,
        routeGeometry: [
          [origin.lng, origin.lat],
          [-46.65, -23.57],
          [-46.67, -23.59],
        ],
      },
      ...deliveries.slice(1),
    ];
    await render({ deliveries: rows, runs: serverRunsOf(rows) });
    assert.equal(
      simulated().length,
      1,
      "new hydrated route wakes already mounted map",
    );
    const vehicle = simulated()[0],
      before = [...vehicle.coords];
    await h.advance(5_000);
    assert.notDeepEqual(
      vehicle.coords,
      before,
      "confirmed dispatch starts simulated movement without remount",
    );
    const geometry = new Map(map.setDataCalls),
      sources = map.sourceAdds;
    const gps = (lng, lat) => [
      {
        ...courier,
        position: { lng, lat },
        lastPositionAt: new Date(h.time.now + offset).toISOString(),
      },
    ];
    await render({ couriers: gps(-46.631, -23.551) });
    assert.equal(live().length, 1);
    assert.equal(simulated().length, 0);
    const realMarker = live()[0];
    assert.deepEqual(realMarker.coords, [-46.631, -23.551]);
    await h.advance(5_000);
    await render({ couriers: gps(-46.6313, -23.5513) });
    await h.advance(900);
    assert.strictEqual(live()[0], realMarker, "GPS2 updates same marker");
    assert.deepEqual(realMarker.coords, [-46.6313, -23.5513]);
    await h.advance(COURIER_POSITION_FRESH_MS - 899);
    assert.equal(
      live().length,
      0,
      "no fresh snapshot is needed to remove stale live GPS",
    );
    assert.equal(simulated().length, 1);
    assert.strictEqual(
      simulated()[0],
      vehicle,
      "same route marker resumes estimation",
    );
    assert.ok(vehicle.element.textContent.includes("delivery.map.tagDelivery"));
    const afterExpiry = [...vehicle.coords];
    await h.advance(5_000);
    assert.notDeepEqual(vehicle.coords, afterExpiry);
    await render({ couriers: gps(-46.633, -23.553) });
    assert.equal(live().length, 1);
    assert.equal(simulated().length, 0);
    assert.deepEqual(live()[0].coords, [-46.633, -23.553]);
    assert.equal(fake.created.length, 1);
    assert.equal(
      map.camera.length,
      camera,
      "updates never take camera control",
    );
    assert.equal(map.sourceAdds, sources);
    assert.deepEqual(
      map.setDataCalls,
      geometry,
      "GPS/expiry do not rebuild any of 501 delivery geometries",
    );
  });
