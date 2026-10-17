#!/usr/bin/env node
/**
 * Local Chromium probe for busy floor rendering and confirmed KDS transitions.
 * Runs the production bundle against in-memory HTTP fixtures; never contacts an
 * API. Numbers describe this machine (SwiftShader), not a physical shop device.
 * node scripts/check-operation-performance.mjs --dist=apps/web/dist --out=/tmp/operation.json
 * Optional: --cases=kitchen,bar,floor2d,floor3d --tables=120 --idle-ms=3000
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  CdpClient,
  requestJson,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
} from "./check-web-browser-quality.mjs";
import { findBrowserExecutable } from "./lib/headless-browser.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const flags = Object.fromEntries(
  process.argv.slice(2).map((value) => value.replace(/^--/, "").split("=")),
);
const distribution = resolve(root, flags.dist ?? "apps/web/dist");
const output = resolve(
  root,
  flags.out ?? "/tmp/mawall-operation-performance.json",
);
const tableCount = Number(flags.tables ?? 120);
const idleMs = Number(flags["idle-ms"] ?? 3000);
const cases = (
  flags.cases ??
  "kitchen,bar,kitchen-stale,bar-stale,kitchen-receipt,kitchen-unmount,floor2d,floor3d"
).split(",");
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const compiled = ts.transpileModule(
  await readFile(resolve(root, "apps/web/src/kds/kds-demo.ts"), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
const { buildDemoTickets } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);
const tickets = Object.fromEntries(
  ["kitchen", "bar"].map((kind) => [
    kind,
    JSON.parse(
      JSON.stringify(
        buildDemoTickets(kind, Date.now())
          .filter(
            (ticket, index, all) =>
              ticket.status === "IN_PREPARATION" &&
              all.findIndex((other) => other.orderId === ticket.orderId) ===
                index,
          )
          .slice(0, 3),
      ).replaceAll("demo-", "perf-"),
    ),
  ]),
);

function fixture({ tickets, tableCount, renderer }) {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("ros-theme", "light");
  sessionStorage.setItem("ros-quality-audit", "realtime-off");
  if (renderer === "studio")
    localStorage.setItem(
      "mawall-floor-renderer-v1:quality-tenant:quality-branch:quality-user:quality-floor-map",
      "studio",
    );
  const originalFetch = globalThis.fetch;
  const audit = (globalThis.__operationProbe = {
    requests: [],
    transitions: [],
    errors: [],
    drawCalls: 0,
    longTasks: [],
    queueControl: { fail: false, holdNextMs: 0, delayMs: 0 },
    delayedReads: [],
  });
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  let tables;
  let map;
  for (const name of ["WebGLRenderingContext", "WebGL2RenderingContext"]) {
    const prototype = globalThis[name]?.prototype;
    for (const method of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
    ]) {
      const native = prototype?.[method];
      if (native)
        prototype[method] = function (...args) {
          audit.drawCalls++;
          return native.apply(this, args);
        };
    }
  }
  addEventListener("error", (event) =>
    audit.errors.push(String(event.error?.stack ?? event.message)),
  );
  addEventListener("unhandledrejection", (event) =>
    audit.errors.push(String(event.reason?.stack ?? event.reason)),
  );
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries())
      audit.longTasks.push({
        start: entry.startTime,
        duration: entry.duration,
      });
  }).observe({ type: "longtask", buffered: true });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.href,
    );
    const method = String(init.method ?? "GET").toUpperCase();
    if (url.origin !== location.origin) {
      audit.errors.push(`Blocked external fetch ${url.origin}`);
      return json({}, 503);
    }
    audit.requests.push({
      method,
      path: url.pathname,
      time: performance.now(),
    });
    const queue = /^\/api\/(kitchen|bar)\/tickets$/.exec(url.pathname);
    if (queue && method === "GET") {
      if (audit.queueControl.fail)
        return json({ message: "Simulated transient queue failure" }, 503);
      const snapshot = structuredClone(
        tickets[queue[1]].filter((ticket) => ticket.status !== "DELIVERED"),
      );
      const holdMs =
        audit.queueControl.holdNextMs || audit.queueControl.delayMs;
      audit.queueControl.holdNextMs = 0;
      if (holdMs) {
        const read = {
          start: performance.now(),
          finish: null,
          statuses: snapshot.map((ticket) => ticket.status),
        };
        audit.delayedReads.push(read);
        await new Promise((done) => setTimeout(done, holdMs));
        read.finish = performance.now();
      }
      return json(snapshot);
    }
    const action =
      /^\/api\/(kitchen|bar)\/tickets\/([^/]+)\/(start|ready|deliver)$/.exec(
        url.pathname,
      );
    if (action && method === "PATCH") {
      const ticket = tickets[action[1]].find(
        (ticket) => ticket.id === action[2],
      );
      if (!ticket) return json({ message: "Unknown fixture ticket" }, 404);
      ticket.status = {
        start: "IN_PREPARATION",
        ready: "READY",
        deliver: "DELIVERED",
      }[action[3]];
      ticket.updatedAt = new Date().toISOString();
      if (action[3] === "ready") ticket.readyAt = ticket.updatedAt;
      if (action[3] === "deliver") ticket.deliveredAt = ticket.updatedAt;
      for (const item of ticket.items) {
        item.status = ticket.status;
        item.orderItem.status = ticket.status;
      }
      audit.transitions.push({
        ticketId: ticket.id,
        status: ticket.status,
        time: performance.now(),
      });
      return json(ticket);
    }
    if (url.pathname === "/api/floor-maps/quality-floor-map/studio")
      return json({ mapId: "quality-floor-map", version: 1, layout: null });
    if (url.pathname === "/api/tables") {
      if (!tables) {
        const seeds = await (await originalFetch(input, init)).json();
        tables = Array.from({ length: tableCount }, (_, index) => ({
          ...seeds[index % seeds.length],
          id: `perf-table-${index}`,
          code: String(index + 1),
          name: `Mesa ${index + 1}`,
          sortOrder: index,
          sessions: [],
          status: "AVAILABLE",
        }));
      }
      return json(tables);
    }
    if (url.pathname === "/api/floor-maps/active") {
      if (!map) {
        map = await (await originalFetch(input, init)).json();
        map.data = { width: 2200, height: 1600 };
        map.objects = Array.from({ length: tableCount }, (_, index) => ({
          ...map.objects[0],
          id: `perf-object-${index}`,
          tableId: `perf-table-${index}`,
          label: `Mesa ${index + 1}`,
          x: 30 + (index % 12) * 170,
          y: 30 + Math.floor(index / 12) * 140,
          width: 110,
          height: 100,
        }));
      }
      return json(map);
    }
    return originalFetch(input, init);
  };
}

async function evaluate(cdp, fn, arg) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `(${fn.toString()})(${JSON.stringify(arg)})`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails)
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text,
    );
  return result.result?.value;
}
async function until(cdp, fn, arg, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await evaluate(cdp, fn, arg);
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Timeout ${timeout}ms: ${fn.toString().slice(0, 180)}`);
}
async function click(cdp, selector) {
  // Wait out the card's movement into the pass before computing pointer coordinates.
  await delay(500);
  const point = await until(
    cdp,
    (selector) => {
      const element = document.querySelector(selector);
      if (!element || element.disabled) return null;
      element.scrollIntoView({ block: "center" });
      const box = element.getBoundingClientRect();
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      return box.width &&
        box.height &&
        element.contains(document.elementFromPoint(point.x, point.y))
        ? point
        : null;
    },
    selector,
  );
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
async function metrics(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(
    metrics.map((metric) => [metric.name, metric.value]),
  );
}
async function measure(cdp) {
  const before = await metrics(cdp);
  const browser = await evaluate(
    cdp,
    async (duration) => {
      const state = globalThis.__operationProbe;
      const start = performance.now();
      const drawCalls = state.drawCalls;
      const intervals = [];
      let last;
      await new Promise((done) => {
        const frame = (time) => {
          if (last !== undefined) intervals.push(time - last);
          last = time;
          if (time - start < duration) requestAnimationFrame(frame);
          else done();
        };
        requestAnimationFrame(frame);
      });
      await new Promise((done) => setTimeout(done, 0));
      intervals.sort((a, b) => a - b);
      const tasks = state.longTasks.filter((task) => task.start >= start);
      return {
        durationMs: performance.now() - start,
        frames: intervals.length,
        frameP95Ms: intervals[Math.floor(intervals.length * 0.95)] ?? 0,
        frameMaxMs: intervals.at(-1) ?? 0,
        drawCalls: state.drawCalls - drawCalls,
        longTasks: tasks.length,
        longestTaskMs: Math.max(0, ...tasks.map((task) => task.duration)),
        domNodes: document.querySelectorAll("*").length,
        errors: state.errors,
      };
    },
    idleMs,
  );
  const after = await metrics(cdp);
  return {
    ...browser,
    scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000,
    layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
    styleMs: (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000,
    heapBytes: after.JSHeapUsedSize,
  };
}

const report = {
  distribution,
  version: JSON.parse(
    await readFile(join(distribution, "version.json"), "utf8"),
  ),
  tableCount,
  idleMs,
  platform: process.platform,
  cpu: process.arch,
  gpu: "SwiftShader software",
  cases: [],
  failures: [],
};
let preview, browser, profile;
try {
  const previewPort = await availablePort();
  preview = await startCompressedPreview(previewPort, distribution);
  const debuggingPort = await availablePort();
  profile = await mkdtemp(join(tmpdir(), "mawall-operation-probe-"));
  browser = spawn(
    findBrowserExecutable(),
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--disable-component-update",
      "--disable-sync",
      "--no-first-run",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${debuggingPort}`,
      "--remote-debugging-address=127.0.0.1",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const browserUrl = `http://127.0.0.1:${debuggingPort}`;
  report.browser = await waitForBrowserJson({
    url: `${browserUrl}/json/version`,
    timeoutMs: 30000,
    code: "OPERATION_BROWSER_TIMEOUT",
    browser,
    browserOutput: captureOutput(browser),
  });
  for (const name of cases) {
    const kind = name.split("-")[0];
    const target = await requestJson(`${browserUrl}/json/new?about:blank`, {
      method: "PUT",
    });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const result = { name };
    report.cases.push(result);
    try {
      await Promise.all(
        [
          "Page.enable",
          "Runtime.enable",
          "Performance.enable",
          "Network.enable",
        ].map((method) => cdp.send(method)),
      );
      await cdp.send("Network.setBypassServiceWorker", { bypass: true });
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: authenticatedQualityFixtureScript(),
      });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(${fixture.toString()})(${JSON.stringify({ tickets, tableCount, renderer: name === "floor3d" ? "studio" : "classic" })})`,
      });
      await cdp.send("Page.navigate", {
        url: `http://127.0.0.1:${previewPort}/app/${name.startsWith("floor") ? "floor" : kind}`,
      });
      await cdp.send("Page.bringToFront");
      if (name.startsWith("floor")) {
        await until(
          cdp,
          () => Boolean(document.querySelector(".salon-page.ros-floor-v2")),
          null,
          30000,
        );
        if (name === "floor3d")
          await until(
            cdp,
            () =>
              Boolean(document.querySelector("canvas[data-studio-renderer]")),
            null,
            60000,
          );
        await delay(2500);
        result.idle = await measure(cdp);
        if (name === "floor2d") {
          await evaluate(cdp, () =>
            document
              .querySelector('.salon-live-viewport[data-floor-scene="svg"]')
              .focus(),
          );
          const measuring = measure(cdp);
          for (const key of [
            "+",
            "+",
            "+",
            "+",
            "+",
            "+",
            "-",
            "-",
            "-",
            "-",
            "-",
            "-",
          ]) {
            await cdp.send("Input.dispatchKeyEvent", {
              type: "keyDown",
              key,
              text: key,
            });
            await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key });
            await delay(80);
          }
          result.zoom = await measuring;
        }
        result.canvas = await evaluate(cdp, () =>
          [...document.querySelectorAll("canvas")].map((canvas) => ({
            width: canvas.width,
            height: canvas.height,
            renderer: canvas.dataset.studioRenderer,
          })),
        );
        const screenshot = await cdp.send("Page.captureScreenshot", {
          format: "png",
        });
        result.screenshot = output.replace(/\.json$/, "") + `-${name}.png`;
        await writeFile(
          result.screenshot,
          Buffer.from(screenshot.data, "base64"),
        );
      } else {
        const id = tickets[kind][0].id;
        const selector = `:is([data-kds-ticket-id="${id}"], [data-kds-pass-tickets~="${id}"])`;
        await until(
          cdp,
          (selector) =>
            Boolean(document.querySelector(`${selector} .action-ready`)),
          selector,
          30000,
        );
        if (!name.includes("-")) result.idle = await measure(cdp);
        result.steps = [];
        for (const action of name.includes("-")
          ? ["ready"]
          : ["ready", "deliver"]) {
          const start = await evaluate(cdp, () => performance.now());
          await click(cdp, `${selector} .action-${action}`);
          if (name.endsWith("-stale")) {
            await evaluate(cdp, () => {
              globalThis.__operationProbe.queueControl.fail = true;
            });
            await click(cdp, ".kds-tool:has(.lucide-refresh-cw)");
          }
          if (name.endsWith("-receipt")) {
            await evaluate(cdp, () => {
              globalThis.__operationProbe.queueControl.holdNextMs = 8000;
              globalThis.__operationProbe.queueControl.delayMs = 8000;
            });
            await click(cdp, ".kds-tool:has(.lucide-refresh-cw)");
          }
          if (name.endsWith("-unmount")) {
            await click(cdp, ".kds-kiosk-cta");
            await until(cdp, () =>
              Boolean(document.querySelector(".kds-kiosk-takeover")),
            );
          }
          const status = action === "ready" ? "READY" : "DELIVERED";
          const transition = await until(
            cdp,
            ({ id, status }) =>
              globalThis.__operationProbe.transitions.find(
                (entry) => entry.ticketId === id && entry.status === status,
              ),
            { id, status },
            12000,
          );
          if (name.endsWith("-stale")) {
            await evaluate(cdp, () => {
              globalThis.__operationProbe.queueControl.fail = false;
            });
            await click(cdp, ".kds-tool:has(.lucide-refresh-cw)");
          }
          if (action === "ready")
            await until(
              cdp,
              (selector) =>
                Boolean(document.querySelector(`${selector} .action-deliver`)),
              selector,
              name.endsWith("-receipt") ? 1500 : 15000,
            );
          else
            await until(
              cdp,
              (selector) => !document.querySelector(selector),
              selector,
            );
          result.steps.push({ action, confirmedMs: transition.time - start });
          if (name.endsWith("-receipt")) {
            await until(
              cdp,
              () => globalThis.__operationProbe.delayedReads[0]?.finish,
            );
            await delay(300);
            result.receiptSurvivesOlderRead = await evaluate(
              cdp,
              (selector) =>
                Boolean(document.querySelector(`${selector} .action-deliver`)),
              selector,
            );
            if (!result.receiptSurvivesOlderRead)
              throw new Error("Older queue read reverted confirmed mutation");
          }
        }
        result.transitions = await evaluate(
          cdp,
          () => globalThis.__operationProbe.transitions,
        );
      }
      result.errors = await evaluate(
        cdp,
        () => globalThis.__operationProbe.errors,
      );
      if (result.errors.length)
        report.failures.push(`${name}: ${result.errors.join("; ")}`);
      console.log(JSON.stringify(result));
    } catch (error) {
      result.failure = String(error.stack ?? error);
      result.diagnostics = await evaluate(cdp, () => ({
        text: document.body.innerText.slice(-5000),
        probe: globalThis.__operationProbe,
        requests: globalThis.__restaurantOsQuality?.requests.slice(-30),
      })).catch(() => null);
      report.failures.push(`${name}: ${String(error.message ?? error)}`);
      console.error(report.failures.at(-1));
    } finally {
      cdp.close();
      await requestJson(`${browserUrl}/json/close/${target.id}`).catch(
        () => {},
      );
      await writeFile(output, JSON.stringify(report, null, 2) + "\n");
    }
  }
} finally {
  if (browser) browser.kill("SIGTERM");
  if (preview) await stopPreview(preview);
  if (profile)
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }).catch(() => {});
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(`Report: ${output}`);
}
if (report.failures.length) process.exitCode = 1;
