/**
 * Mounted Leaflet density/refresh proof against apps/web/dist in Chromium.
 * API and map tiles are fixtures; this is not Mapbox, production latency or a
 * mobile-GPU benchmark. Counts and preservation are assertions. Timings are
 * measurements, not invented acceptance budgets. No production calls/writes.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForDeliveryMapReady,
} from "./check-web-browser-quality.mjs";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const runs = [];
let browser, preview, profile;
try {
  const version = JSON.parse(
    await readFile(
      new URL("../apps/web/dist/version.json", import.meta.url),
      "utf8",
    ),
  );
  const port = await availablePort();
  preview = await startCompressedPreview(port);
  const debuggingPort = await availablePort();
  profile = await mkdtemp(join(tmpdir(), "mawall-density-"));
  browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
  const browserOrigin = `http://127.0.0.1:${debuggingPort}`;
  const engine = await waitForBrowserJson({
    url: `${browserOrigin}/json/version`,
    timeoutMs: 60_000,
    code: "DENSITY_BROWSER_NOT_READY",
    browser,
    browserOutput: captureOutput(browser),
  });
  for (const count of [20, 100, 300]) {
    const target = await requestJson(`${browserOrigin}/json/new?about:blank`, {
      method: "PUT",
    });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    try {
      await Promise.all(
        ["Page", "Runtime", "Network"].map((name) =>
          cdp.send(`${name}.enable`),
        ),
      );
      await cdp.send("Network.setBypassServiceWorker", { bypass: true });
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await cdp.send("Network.setBlockedURLs", {
        urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
      });
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: authenticatedQualityFixtureScript(),
      });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(${densityFixture.toString()})(${count})`,
      });
      const started = performance.now();
      await cdp.send("Page.navigate", {
        url: `http://127.0.0.1:${port}/app/delivery`,
      });
      await waitForDeliveryMapReady(cdp, 20_000);
      await until(
        cdp,
        () =>
          document.querySelectorAll('.rd-lf-marker[title^="AUD-"]').length ===
          globalThis.__density.count,
      );
      const mountMs = performance.now() - started;
      await evaluate(cdp, () => {
        const map = document.querySelector(".rd-map.leaflet-container");
        globalThis.__density.map = map;
        globalThis.__density.markers = [
          ...map.querySelectorAll('.rd-lf-marker[title^="AUD-"]'),
        ];
      });
      // Pointer input exercises the real Leaflet zoom control and dragging.
      await click(cdp, ".leaflet-control-zoom-in");
      await delay(250);
      const point = await evaluate(cdp, () => {
        const r = document.querySelector(".rd-map").getBoundingClientRect();
        return { x: r.left + r.width * 0.6, y: r.top + r.height * 0.55 };
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        ...point,
        button: "left",
        clickCount: 1,
      });
      for (let step = 1; step <= 8; step++) {
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: point.x + step * 8,
          y: point.y + step * 3,
          button: "left",
          buttons: 1,
        });
        await delay(20);
      }
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: point.x + 64,
        y: point.y + 24,
        button: "left",
        clickCount: 1,
      });
      await delay(700);
      const before = await evaluate(cdp, () => {
        const map = globalThis.__density.map;
        globalThis.__density.phase++;
        return {
          transform: map.querySelector(".leaflet-map-pane").style.transform,
          requests: globalThis.__density.requests,
        };
      });
      const refreshed = performance.now();
      await click(cdp, 'button.rd-tool[title="Atualizar"]');
      await until(
        cdp,
        () =>
          globalThis.__density.requests > globalThis.__density.beforeRequests &&
          !document.querySelector('button.rd-tool[title="Atualizar"]')
            ?.disabled,
      );
      await delay(120);
      const after = await evaluate(cdp, () => ({
        transform: document.querySelector(".rd-map .leaflet-map-pane").style
          .transform,
        mapPreserved:
          document.querySelector(".rd-map.leaflet-container") ===
          globalThis.__density.map,
        markersPreserved: globalThis.__density.markers.every(
          (marker) => marker.isConnected,
        ),
        markerCount: document.querySelectorAll('.rd-lf-marker[title^="AUD-"]')
          .length,
        requests: globalThis.__density.requests,
        errors: globalThis.__density.errors,
        domNodes: document.querySelectorAll("*").length,
      }));
      assert.equal(
        after.mapPreserved,
        true,
        `${count}: map remounted during refresh`,
      );
      assert.equal(
        after.markersPreserved,
        true,
        `${count}: stable marker DOM was rebuilt`,
      );
      assert.equal(after.markerCount, count);
      assert.equal(
        after.transform,
        before.transform,
        `${count}: refresh discarded operator pan/zoom`,
      );
      assert.ok(
        after.requests > before.requests,
        `${count}: refresh did not fetch`,
      );
      assert.deepEqual(after.errors, []);
      runs.push({
        count,
        mountMs: Math.round(mountMs),
        refreshMs: Math.round(performance.now() - refreshed),
        ...after,
      });
    } finally {
      cdp.close();
      await requestJson(`${browserOrigin}/json/close/${target.id}`).catch(
        () => undefined,
      );
    }
  }
  console.log(
    JSON.stringify(
      {
        gate: "delivery-density",
        status: "passed",
        artifact: version,
        browser: engine.Browser,
        scope:
          "desktop 1440x900; reduced motion; real Leaflet/React; fixture API; no Mapbox or production throughput claim",
        runs,
      },
      null,
      2,
    ),
  );
} finally {
  browser?.kill("SIGTERM");
  await stopPreview(preview);
  if (profile) {
    assert.equal(
      dirname(resolve(profile)).toLowerCase(),
      resolve(tmpdir()).toLowerCase(),
    );
    assert.ok(basename(profile).startsWith("mawall-density-"));
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    }).catch(() => undefined);
  }
}

async function evaluate(cdp, fn) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `(${fn.toString()})()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails)
    throw Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(cdp, fn) {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if (await evaluate(cdp, fn)) return;
    await delay(80);
  }
  throw Error(`DENSITY_TIMEOUT:${fn.toString()}`);
}
async function click(cdp, selector) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw Error('missing control');
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (!el.contains(document.elementFromPoint(x, y))) throw Error('covered control');
    return {x, y};
  })()`,
    returnByValue: true,
  });
  if (result.exceptionDetails)
    throw Error(JSON.stringify(result.exceptionDetails));
  const point = result.result.value;
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...point,
    button: "left",
    clickCount: 1,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...point,
    button: "left",
    clickCount: 1,
  });
}

function densityFixture(count) {
  const nativeDate = Date;
  const frozen = nativeDate.parse("2026-07-14T12:00:00.000Z");
  class FixtureDate extends nativeDate {
    constructor(...args) {
      super(...(args.length ? args : [frozen]));
    }
    static now() {
      return frozen;
    }
  }
  globalThis.Date = FixtureDate;
  localStorage.setItem("ros-theme", "light");
  sessionStorage.setItem("ros-quality-audit", "realtime-off");
  const state = (globalThis.__density = {
    count,
    phase: 0,
    requests: 0,
    beforeRequests: 0,
    errors: [],
  });
  addEventListener("error", (event) =>
    state.errors.push(String(event.message)),
  );
  addEventListener("unhandledrejection", (event) =>
    state.errors.push(String(event.reason)),
  );
  const fixtureFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const path = new URL(
      typeof input === "string" ? input : input.url,
      location.origin,
    ).pathname;
    const response = await fixtureFetch(input, init);
    if (
      !["/api/delivery/overview", "/api/delivery/map-snapshot"].includes(path)
    )
      return response;
    const data = await response.json();
    state.beforeRequests = state.requests;
    state.requests++;
    const originals = data.deliveries;
    data.deliveries = Array.from({ length: count }, (_, i) => ({
      ...originals[i < 2 ? i : 2],
      id: `audit-density-${i}`,
      code: `AUD-${i}`,
      customerName: `Synthetic ${i}`,
      lat: data.origin.lat + (i % 20) * 0.001,
      lng: data.origin.lng + Math.floor(i / 20) * 0.001,
      ...(i >= 2
        ? {
            status: "PENDING",
            courierId: null,
            courierName: null,
            routeGeometry: null,
            routeSeq: null,
            deliveredAt: null,
            returnedAt: null,
            settledAt: null,
            minutesOut: null,
          }
        : {}),
      // A semantic update forces a new snapshot while marker geometry stays stable.
      notes: `Snapshot ${state.phase}`,
    }));
    data.stats = { ...data.stats, total: count, pending: count - 2 };
    return new Response(JSON.stringify(data), {
      headers: { "content-type": "application/json" },
    });
  };
}
