#!/usr/bin/env node
/**
 * BANCADA DO MOTION AO VIVO DO LOGIN (src/auth/brand-motion) — mede, não argumenta.
 *
 *   pnpm --dir restaurant-os/apps/web run build
 *   node restaurant-os/apps/web/scripts/bench-login-motion.mjs [--out DIR] [--only perf,framing,frames]
 *
 * Sobe o `dist` com o servidor de produção (serve.mjs), abre o login num Chrome
 * sem cabeça (scripts/lib/headless-browser.mjs) com a API dublada (só 401 em
 * /auth/me, como check-login-v5.mjs) e mede pelo CDP:
 *
 *  perf     1920×1080: arranque (LCP, pôster → ao vivo, tarefas longas do
 *           nascimento do worker até a última remessa), memória (heap do worker
 *           no pico, heap da página com e sem motion) e, com o laço inteiro já
 *           no thread principal, um traço de 16,5 s (os 480 quadros) a 1× e com
 *           Emulation.setCPUThrottlingRate 4×: por quadro aplicado, a tarefa
 *           inteira do thread principal (o tick + estilo + layout + pintura +
 *           commit) e a área que o compositor redesenhou (root_damage_rect do viz).
 *  framing  os 7 tamanhos pedidos: composto (PNG) e números — centro do cacho em %
 *           do painel e, no laço inteiro, quanto o desenho encosta na marca, no
 *           título e no pausar (caixas das camadas a cada quadro).
 *  frames   o worker de produção + o BrandMotionPlayer (player.ts) numa página da
 *           mesma origem, em 2880 px: os quadros 0, 100, 140, 226, 324, 362 e 382
 *           contra art/login-motion-flat/render/frames (node capture.mjs --res 2880).
 *
 * Sai com 1 se uma meta falhar. Relatório em <out>/bench-login-motion.json.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, inflateSync } from "node:zlib";
import { findBrowserExecutable } from "../../../scripts/lib/headless-browser.mjs";
import { createSpaServer } from "../serve.mjs";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(web, "dist");
const repo = resolve(web, "..", "..", "..");
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};
const out = resolve(opt("--out", join(tmpdir(), "bench-login-motion")));
const only = new Set(opt("--only", "perf,framing,idle,frames").split(","));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const quantile = (values, q) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
};
const round = (value, digits = 3) => (value === null ? null : +value.toFixed(digits));

const GOALS = {
  mainP95Ms: 1,
  mainP95MsThrottled4x: 4,
  longTaskMs: 50,
  downloadGzipBytes: 120 * 1024,
  memoryBytes: 30 * 1024 * 1024,
  clusterCentre: [0.5, 0.52],
};
const VIEWPORTS = [
  [1920, 1080],
  [1440, 900],
  [1366, 768],
  [1024, 768],
  [834, 1194],
  [390, 844],
  [375, 667],
  // low desktop windows (a 1366x768 notebook with the browser's own bars is 1366x657):
  // the free band between the brand and the title decides the size there
  [1440, 760, "low"],
  [1366, 657, "low"],
  [1280, 600, "low"],
  [1280, 590, "low"],
  [1280, 560, "low"],
];
/** Desktop: the drawing keeps at least this far from the brand, the title and the pause. */
const ZONE_GAP_PX = 24;
/** The poster -> live swap: pixels of the panel off by more than 16 levels (edge antialiasing only). */
const SWAP_MAX_PCT = 0.1;
/** Idle auto-pause (LoginMotion IDLE_MS) plus a whole lap to finish. */
const IDLE_WAIT_MS = 60_000 + 17_000;
const FRAMES = [0, 100, 140, 226, 324, 362, 382];
// Assembled cluster in master coordinates (src/login.css): centre (799, 685).
const CLUSTER = { x: 799 / 1440, y: 685 / 1440 };

/* ------------------------------------------------------------------------ */
/* CDP                                                                       */
/* ------------------------------------------------------------------------ */

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        clearTimeout(request.timer);
        if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
        else request.resolve(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params, message.sessionId);
    });
  }
  send(method, params = {}, sessionId, timeout = 60000) {
    const id = ++this.sequence;
    return new Promise((resolveRequest, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeout);
      this.pending.set(id, { resolve: resolveRequest, reject, timer, method });
      this.socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(listener);
    return () => this.listeners.get(method).delete(listener);
  }
}

async function launch({ gpu = true } = {}) {
  const profile = await mkdtemp(join(tmpdir(), "bench-login-motion-"));
  const browser = spawn(
    findBrowserExecutable(),
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--force-color-profile=srgb",
      "--hide-scrollbars",
      // render/frames came from capture.mjs, which rasterizes in software
      ...(gpu ? [] : ["--disable-gpu"]),
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  let port;
  for (let attempt = 0; attempt < 200 && !port; attempt += 1) {
    try {
      port = Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
    } catch {
      await pause(50);
    }
  }
  if (!port) throw new Error("browser did not open its debugging port");
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", fail, { once: true });
  });
  const cdp = new Cdp(socket);
  return {
    cdp,
    async close() {
      await cdp.send("Browser.close", {}, undefined, 5000).catch(() => {});
      socket.close();
      for (let attempt = 0; attempt < 40 && browser.exitCode === null; attempt += 1) await pause(50);
      if (browser.exitCode === null) browser.kill();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}

/** A page session with the API faked like check-login-v5.mjs (signed out). */
async function openPage(cdp, base) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params, timeout) => cdp.send(method, params, sessionId, timeout);
  const exceptions = [];
  const offs = [
    cdp.on("Runtime.exceptionThrown", (params, session) => {
      if (session === sessionId) exceptions.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    }),
    cdp.on("Fetch.requestPaused", async (params, session) => {
      if (session !== sessionId) return;
      const path = new URL(params.request.url).pathname;
      const options = params.request.method === "OPTIONS";
      const signedOut = /\/auth\/(me|refresh)$/.test(path);
      await send("Fetch.fulfillRequest", {
        requestId: params.requestId,
        responseCode: options ? 204 : signedOut ? 401 : 200,
        responseHeaders: [
          { name: "Content-Type", value: "application/json" },
          { name: "Access-Control-Allow-Origin", value: base },
          { name: "Access-Control-Allow-Credentials", value: "true" },
          { name: "Access-Control-Allow-Headers", value: "Content-Type, X-CSRF-Token, Authorization" },
        ],
        body: options ? "" : Buffer.from(JSON.stringify(signedOut ? { code: "AUTH_SESSION_EXPIRED" } : {})).toString("base64"),
      }).catch(() => {});
    }),
  ];
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  return {
    sessionId,
    send,
    evaluate,
    exceptions,
    async waitFor(expression, timeout = 30000) {
      const start = Date.now();
      for (;;) {
        try {
          if (await evaluate(expression)) return Date.now() - start;
        } catch {
          // navigating
        }
        if (Date.now() - start > timeout) throw new Error(`timeout waiting for ${expression}`);
        await pause(50);
      }
    },
    async viewport(width, height, { reduced = false } = {}) {
      const mobile = width <= 820;
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
      await send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }],
      });
    },
    async screenshot(file, clip) {
      const { data } = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) }, 60000);
      const bytes = Buffer.from(data, "base64");
      if (file) await writeFile(file, bytes);
      return bytes;
    },
    async close() {
      for (const off of offs) off();
      await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
    },
  };
}

async function trace(page, cdp, categories, run) {
  const events = [];
  const offData = cdp.on("Tracing.dataCollected", (params, session) => {
    if (session === page.sessionId) events.push(...params.value);
  });
  let finished;
  const complete = new Promise((done) => (finished = done));
  const offDone = cdp.on("Tracing.tracingComplete", (_, session) => {
    if (session === page.sessionId) finished();
  });
  await page.send("Tracing.start", { categories: categories.join(","), transferMode: "ReportEvents" });
  try {
    await run();
  } finally {
    await page.send("Tracing.end");
    await complete;
    offData();
    offDone();
  }
  return events;
}

// Startup: everything, to attribute long tasks. Steady state: timing with the
// lightest categories that still carry every main-thread phase (the detailed ones
// add their own overhead to the very numbers being measured), and the compositor's
// damage rects in a separate pass.
const TRACE_CATEGORIES = [
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.frame",
  "toplevel",
  "v8.execute",
];
const TIMING_CATEGORIES = ["devtools.timeline", "toplevel"];
const DAMAGE_CATEGORIES = ["toplevel", "devtools.timeline", "viz", "disabled-by-default-viz.debug.overlay_planes"];
const LOOP_MS = 16500;

/**
 * Per main-thread task: its full duration and what ran inside. A motion frame is
 * a task whose animation frame changed the DOM (style or layout ran); the
 * no-op ticks between 30 fps frames are counted apart.
 */
function analyzeTrace(events, motionUrl) {
  const counts = new Map();
  for (const event of events)
    if (event.name === "FireAnimationFrame") counts.set(`${event.pid}:${event.tid}`, (counts.get(`${event.pid}:${event.tid}`) ?? 0) + 1);
  const main = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!main) throw new Error("no animation frames in the trace");
  const own = events
    .filter((event) => `${event.pid}:${event.tid}` === main && event.ph === "X" && typeof event.dur === "number")
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  // The motion starts when its worker does: long tasks before that are the app booting.
  const workerThreads = new Set(events.filter((event) => event.ph === "M" && event.name === "thread_name" && /DedicatedWorker/.test(event.args?.name ?? "")).map((event) => `${event.pid}:${event.tid}`));
  const motionStart = Math.min(...events.filter((event) => workerThreads.has(`${event.pid}:${event.tid}`) && event.ph !== "M" && event.ts > 0).map((event) => event.ts));
  const tasks = [];
  let open = null;
  for (const event of own) {
    if (event.name === "ThreadControllerImpl::RunTask" && (!open || event.ts >= open.end)) {
      open = { ts: event.ts, end: event.ts + event.dur, dur: event.dur / 1000, names: new Map(), motionJs: 0 };
      tasks.push(open);
      continue;
    }
    if (!open || event.ts >= open.end) continue;
    open.names.set(event.name, (open.names.get(event.name) ?? 0) + event.dur / 1000);
    if (event.name === "FunctionCall" && motionUrl && String(event.args?.data?.url ?? "").includes(motionUrl)) open.motionJs += event.dur / 1000;
  }
  const rendering = ["UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "Commit"];
  const frames = tasks.filter((task) => task.names.has("FireAnimationFrame") && (task.names.has("UpdateLayoutTree") || task.names.has("Layout")));
  const idle = tasks.filter((task) => task.names.has("FireAnimationFrame") && !frames.includes(task));
  const damage = events
    .filter((event) => event.name === "DirectRenderer::DrawFrame ProcessForOverlays" && event.args?.root_damage_rect)
    .map((event) => {
      const match = String(event.args.root_damage_rect).match(/(-?\d+),(-?\d+) (\d+)x(\d+)/);
      return match ? Number(match[3]) * Number(match[4]) : 0;
    })
    .filter((area) => area > 0);
  const stat = (values) => ({ p50: round(quantile(values, 0.5)), p95: round(quantile(values, 0.95)), max: round(quantile(values, 1)) });
  return {
    motionFrames: frames.length,
    noopTicks: idle.length,
    // the goal as written: apply the patch (the rAF callback) + style + layout
    patchStyleLayoutMs: stat(frames.map((task) => ["FireAnimationFrame", "UpdateLayoutTree", "Layout"].reduce((sum, name) => sum + (task.names.get(name) ?? 0), 0))),
    taskMs: stat(frames.map((task) => task.dur)),
    motionJsMs: stat(frames.map((task) => task.names.get("FireAnimationFrame") ?? 0)),
    renderingMs: stat(frames.map((task) => rendering.reduce((sum, name) => sum + (task.names.get(name) ?? 0), 0))),
    noopTickMs: stat(idle.map((task) => task.dur)),
    breakdownMs: Object.fromEntries(
      ["FireAnimationFrame", "ParseHTML", "HitTest", "UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "Commit", "IntersectionObserverController::computeIntersections", "MinorGC", "MajorGC"].map((name) => [name, stat(frames.map((task) => task.names.get(name) ?? 0))]),
    ),
    damagePx: stat(damage),
    damageFrames: damage.length,
    longTasks: tasks.filter((task) => task.dur > GOALS.longTaskMs).map((task) => ({ ms: round(task.dur, 1), afterMotionStartMs: Number.isFinite(motionStart) ? round((task.ts - motionStart) / 1000, 1) : null, top: [...task.names].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, ms]) => `${name} ${ms.toFixed(1)}`) })),
    motionWindowMaxTaskMs: Number.isFinite(motionStart) ? round(Math.max(0, ...tasks.filter((task) => task.ts >= motionStart).map((task) => task.dur)), 2) : null,
    maxTaskMs: round(Math.max(0, ...tasks.map((task) => task.dur)), 2),
    allTasksMs: round(tasks.reduce((sum, task) => sum + task.dur, 0), 1),
  };
}

/* ------------------------------------------------------------------------ */
/* PNG                                                                       */
/* ------------------------------------------------------------------------ */

function decodePng(buffer) {
  let offset = 8;
  let width;
  let height;
  let channels;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error("PNG: only 8-bit, non-interlaced");
      channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[data[9]];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? pixels[row + x - channels] : 0;
      const b = y ? pixels[row - stride + x] : 0;
      const c = y && x >= channels ? pixels[row - stride + x - channels] : 0;
      let value = raw[line + x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[row + x] = value & 255;
    }
  }
  return { width, height, channels, pixels };
}

function comparePng(liveBytes, referenceBytes, region = null) {
  const live = decodePng(liveBytes);
  const reference = decodePng(referenceBytes);
  if (live.width !== reference.width || live.height !== reference.height) throw new Error(`size ${live.width} vs ${reference.width}`);
  let max = 0;
  let sum = 0;
  let over16 = 0;
  let over64 = 0;
  // region in CSS px of a DPR-1 shot; the whole image otherwise
  const x0 = region ? Math.max(0, Math.round(region.x)) : 0;
  const y0 = region ? Math.max(0, Math.round(region.y)) : 0;
  const x1 = region ? Math.min(live.width, Math.round(region.x + region.w)) : live.width;
  const y1 = region ? Math.min(live.height, Math.round(region.y + region.h)) : live.height;
  const total = (x1 - x0) * (y1 - y0);
  for (let row = y0; row < y1; row += 1) for (let column = x0; column < x1; column += 1) {
    const index = row * live.width + column;
    let worst = 0;
    for (let channel = 0; channel < 3; channel += 1) {
      const d = Math.abs(live.pixels[index * live.channels + channel] - reference.pixels[index * reference.channels + channel]);
      if (d > worst) worst = d;
    }
    sum += worst;
    if (worst > max) max = worst;
    if (worst > 16) over16 += 1;
    if (worst > 64) over64 += 1;
  }
  return { maxChannelDiff: max, meanChannelDiff: round(sum / total, 4), pixelsOver16Pct: round((100 * over16) / total, 4), pixelsOver64Pct: round((100 * over64) / total, 4) };
}

/* ------------------------------------------------------------------------ */
/* Bench                                                                     */
/* ------------------------------------------------------------------------ */

if (!existsSync(join(dist, "index.html"))) throw new Error("build first: pnpm --dir restaurant-os/apps/web run build");
const workerFile = readdirSync(join(dist, "assets")).find((name) => /^login-motion\.worker-.*\.js$/.test(name));
if (!workerFile) throw new Error("dist has no assets/login-motion.worker-*.js");
await mkdir(out, { recursive: true });
const report = { createdAt: new Date().toISOString(), goals: GOALS, failures: [] };
const fail = (message) => {
  report.failures.push(message);
  console.log(`FAIL ${message}`);
};

// Download and precache: what the motion adds, and that the PWA does not carry it.
{
  const worker = readFileSync(join(dist, "assets", workerFile));
  const sw = readFileSync(join(dist, "sw.js"), "utf8");
  report.download = { workerFile, workerBytes: worker.length, workerGzipBytes: gzipSync(worker).length, inPrecache: sw.includes("login-motion") };
  if (report.download.workerGzipBytes > GOALS.downloadGzipBytes) fail(`worker ${report.download.workerGzipBytes} B gzip > ${GOALS.downloadGzipBytes}`);
  if (report.download.inPrecache) fail("the motion worker is in the PWA precache (dist/sw.js)");
}

const server = createSpaServer(dist);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
let browser = await launch();
let { cdp } = browser;
const LIVE = `!!document.querySelector('.login-motion-scene[data-live="true"]')`;
const POSTER = `(() => { const img = document.querySelector('.login-motion-poster'); return !!img && img.complete && img.naturalWidth > 0; })()`;

try {
  if (only.has("perf")) {
    report.perf = {};
    for (const rate of opt("--rates", "1,4").split(",").map(Number)) {
      const page = await openPage(cdp, base);
      await page.viewport(1920, 1080);
      await page.send("Emulation.setCPUThrottlingRate", { rate });
      await page.send("Performance.enable").catch(() => {});
      // The worker: heap at its peak, and the moment it is gone (last batch sent).
      let workerSession = null;
      let workerHeapMax = 0;
      let workerGone;
      const gone = new Promise((done) => (workerGone = done));
      const offAttach = cdp.on("Target.attachedToTarget", async (params, session) => {
        if (session !== page.sessionId || params.targetInfo.type !== "worker") return;
        workerSession = params.sessionId;
        await cdp.send("Runtime.runIfWaitingForDebugger", {}, workerSession).catch(() => {});
        for (;;) {
          try {
            const { usedSize } = await cdp.send("Runtime.getHeapUsage", {}, workerSession, 2000);
            workerHeapMax = Math.max(workerHeapMax, usedSize);
          } catch {
            break;
          }
          await pause(25);
        }
      });
      const offDetach = cdp.on("Target.detachedFromTarget", (params, session) => {
        if (session === page.sessionId && params.sessionId === workerSession) workerGone();
      });
      await page.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
      await page.evaluate(`new PerformanceObserver(() => {}).observe({ type: "largest-contentful-paint", buffered: true }) || true`).catch(() => {});
      let liveMs;
      const startup = await trace(page, cdp, TRACE_CATEGORIES, async () => {
        await page.send("Page.navigate", { url: `${base}/?bench=${rate}` });
        liveMs = await page.waitFor(LIVE, 60000);
        await Promise.race([gone, pause(30000)]);
        await pause(300);
      });
      const startupAnalysis = analyzeTrace(startup, "AuthLayout");
      const lcp = await page.evaluate(`new Promise((done) => new PerformanceObserver((list) => { const entry = list.getEntries().at(-1); done({ ms: Math.round(entry.startTime), element: entry.element ? entry.element.className || entry.element.tagName : null, url: entry.url || null }); }).observe({ type: "largest-contentful-paint", buffered: true }))`);
      await page.send("HeapProfiler.collectGarbage").catch(() => {});
      const mainHeap = (await page.send("Runtime.getHeapUsage")).usedSize;
      // the clip probe must have proven the shadow root here (else the layers sit in the host)
      const isolated = await page.evaluate(`!!document.querySelector('.login-motion-live').shadowRoot?.querySelector('svg[data-k]')`);
      if (!isolated) fail(`the layers are not in a shadow root at ${rate}x (the clip probe said no)`);
      const nodes = await page.evaluate(`(document.querySelector('.login-motion-live').shadowRoot ?? document.querySelector('.login-motion-live')).querySelectorAll('svg *').length`);
      await pause(500);
      // two whole loops (960 frames) for a stable p95, then one more for the damage rects
      const steady = await trace(page, cdp, TIMING_CATEGORIES, () => pause(2 * LOOP_MS));
      const steadyAnalysis = analyzeTrace(steady, "AuthLayout");
      const damage = analyzeTrace(await trace(page, cdp, DAMAGE_CATEGORIES, () => pause(LOOP_MS)), "AuthLayout");
      steadyAnalysis.damagePx = damage.damagePx;
      steadyAnalysis.damageFrames = damage.damageFrames;
      // the busy share of the main thread over the loops: every task, motion or not
      steadyAnalysis.mainThreadBusyPct = round((100 * steadyAnalysis.allTasksMs) / (2 * LOOP_MS), 2);
      offAttach();
      offDetach();
      report.perf[`cpu${rate}x`] = {
        liveAfterNavigationMs: liveMs,
        lcp,
        workerHeapPeakBytes: workerHeapMax,
        mainHeapWithMotionBytes: mainHeap,
        liveSvgElements: nodes,
        layersInShadowRoot: isolated,
        startup: { maxTaskMs: startupAnalysis.maxTaskMs, motionWindowMaxTaskMs: startupAnalysis.motionWindowMaxTaskMs, longTasks: startupAnalysis.longTasks },
        steady: steadyAnalysis,
        exceptions: page.exceptions,
      };
      const goal = rate === 1 ? GOALS.mainP95Ms : GOALS.mainP95MsThrottled4x;
      if (steadyAnalysis.patchStyleLayoutMs.p95 > goal) fail(`patch + style + layout per frame p95 ${steadyAnalysis.patchStyleLayoutMs.p95} ms > ${goal} ms at ${rate}x CPU`);
      if (steadyAnalysis.motionFrames < 800) fail(`only ${steadyAnalysis.motionFrames} motion frames traced in two loops at ${rate}x`);
      // From the worker's first instant on, every main-thread task counts as the motion's.
      const motionLong = [...startupAnalysis.longTasks.filter((task) => task.afterMotionStartMs !== null && task.afterMotionStartMs >= 0), ...steadyAnalysis.longTasks];
      if (motionLong.length) fail(`long tasks with motion work at ${rate}x: ${JSON.stringify(motionLong)}`);
      if (page.exceptions.length) fail(`page exceptions: ${page.exceptions.join(" | ")}`);
      await page.close();
    }
    // Poster only (reduced motion): the main-thread heap the motion adds on top.
    {
      const page = await openPage(cdp, base);
      await page.viewport(1920, 1080, { reduced: true });
      await page.send("Page.navigate", { url: `${base}/?bench=poster` });
      await page.waitFor(POSTER, 30000);
      await pause(4000);
      await page.send("HeapProfiler.collectGarbage").catch(() => {});
      report.perf.posterOnlyMainHeapBytes = (await page.send("Runtime.getHeapUsage")).usedSize;
      report.perf.workerStartedWithReducedMotion = await page.evaluate(`performance.getEntriesByType("resource").some((entry) => entry.name.includes("login-motion.worker"))`);
      if (report.perf.workerStartedWithReducedMotion) fail("reduced motion downloaded the worker");
      await page.close();
    }
    const motionMemory = (report.perf.cpu1x ?? report.perf.cpu4x).workerHeapPeakBytes + Math.max(0, (report.perf.cpu1x ?? report.perf.cpu4x).mainHeapWithMotionBytes - report.perf.posterOnlyMainHeapBytes);
    report.perf.motionMemoryBytes = motionMemory;
    if (motionMemory > GOALS.memoryBytes) fail(`motion memory ${motionMemory} B > ${GOALS.memoryBytes}`);
  }

  if (only.has("framing")) {
    report.framing = [];
    for (const [width, height, kind] of VIEWPORTS) {
      const page = await openPage(cdp, base);
      await page.viewport(width, height);
      await page.send("Page.navigate", { url: `${base}/?framing=${width}x${height}` });
      // Pause in the very task that reveals the live drawing, before its first tick:
      // the live frame on screen is then exactly the poster's (q 382).
      await page.waitFor(`!!document.querySelector('.login-motion-scene')`, 30000);
      await page.evaluate(`(() => {
        const scene = document.querySelector('.login-motion-scene');
        window.__pausedAtReveal = false;
        const observer = new MutationObserver(() => {
          if (scene.dataset.live !== 'true') return;
          observer.disconnect();
          document.querySelector('.login-motion-control')?.click();
          window.__pausedAtReveal = true;
        });
        observer.observe(scene, { attributes: true, attributeFilter: ['data-live'] });
        return true;
      })()`);
      await page.waitFor(`document.fonts.status === "loaded" && ${POSTER}`, 30000);
      let live = false;
      try {
        await page.waitFor(LIVE, 8000);
        live = true;
      } catch {
        // phone band of 140 px and other still modes keep the poster
      }
      const pausedAtReveal = live && (await page.evaluate(`window.__pausedAtReveal === true`));
      // The composite shows the opening frame (the assembled cluster) once the page's
      // own CSS entrances finished; the control stays hidden (a click is neither hover
      // nor focus). Then the swap: the same panel with the poster shown again on top.
      await page.evaluate(`Promise.race([Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))), new Promise((done) => setTimeout(done, 3000))]).then(() => true)`);
      await pause(200);
      const file = join(out, `login-${width}x${height}.png`);
      const liveShot = await page.screenshot(file);
      let swap = null;
      if (live && pausedAtReveal && width > 820) {
        const panelBox = await page.evaluate(`(() => { const r = document.querySelector('.login-visual').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
        await page.evaluate(`(document.querySelector('.login-motion-poster').style.visibility = 'visible', true)`);
        await pause(150);
        const posterShot = await page.screenshot(null);
        await page.evaluate(`(document.querySelector('.login-motion-poster').style.visibility = '', true)`);
        swap = comparePng(liveShot, posterShot, panelBox);
      }
      if (live) await page.evaluate(`document.querySelector('.login-motion-control').click(), true`);
      const geometry = await page.evaluate(`(() => {
        const rect = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return r.width && r.height ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; };
        const panel = rect(document.querySelector('.login-visual'));
        const art = rect(document.querySelector(${live ? "'.login-motion-live'" : "'.login-motion-poster'"}));
        return { panel, art, brand: rect(document.querySelector('.login-brand')), title: rect(document.querySelector('.login-visual-copy h2')), pause: rect(document.querySelector('.login-motion-control')) };
      })()`);
      const { panel, art } = geometry;
      const centre = { x: (art.x + CLUSTER.x * art.w - panel.x) / panel.w, y: (art.y + CLUSTER.y * art.h - panel.y) / panel.h };
      const row830 = art.y + (830 / 1440) * art.h - (panel.y + panel.h);
      // Over a whole loop: how far the drawing (every layer's box, every frame) stays from the HTML.
      let zones = null;
      if (live) {
        zones = await page.evaluate(`new Promise((done) => {
          const z = ${JSON.stringify({ brand: geometry.brand, title: geometry.title, pause: geometry.pause })};
          const result = Object.fromEntries(Object.keys(z).filter((k) => z[k]).map((k) => [k, { overlapPx: 0, minGapPx: Infinity }]));
          const start = performance.now();
          let frames = 0;
          const tick = () => {
            frames += 1;
            // re-queried every frame: structural operations replace nodes
            const host = document.querySelector('.login-motion-live');
            for (const g of (host.shadowRoot ?? host).querySelectorAll('svg[data-k] > :not(clipPath)')) {
              const r = g.getBoundingClientRect();
              if (!r.width && !r.height) continue;
              for (const [key, box] of Object.entries(z)) {
                if (!box) continue;
                const ix = Math.min(r.right, box.x + box.w) - Math.max(r.left, box.x);
                const iy = Math.min(r.bottom, box.y + box.h) - Math.max(r.top, box.y);
                const entry = result[key];
                if (ix > 0 && iy > 0) entry.overlapPx = Math.max(entry.overlapPx, ix * iy);
                const gap = Math.max(-ix, -iy, 0);
                if (gap < entry.minGapPx) entry.minGapPx = gap;
              }
            }
            if (performance.now() - start < 16600) requestAnimationFrame(tick);
            else done({ frames, ...result });
          };
          requestAnimationFrame(tick);
        })`);
      }
      // A real tap where the hidden control sits (touch emulation: no hover): the
      // first tap only reveals it, the second pauses, the third resumes.
      let touch = null;
      if (live && width <= 820) {
        const label = `document.querySelector('.login-motion-control')?.getAttribute('aria-label')`;
        const centreOf = await page.evaluate(`(() => { const r = document.querySelector('.login-motion-control').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        const tap = async () => {
          await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [centreOf] });
          await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await pause(350);
          return page.evaluate(`({ label: ${label}, revealed: document.querySelector('.login-visual').dataset.motionReveal === 'true', opacity: getComputedStyle(document.querySelector('.login-motion-control')).opacity })`);
        };
        touch = { hoverNone: await page.evaluate(`matchMedia('(hover: none)').matches`), before: await page.evaluate(label) };
        touch.first = await tap();
        touch.second = await tap();
        touch.third = await tap();
        if (!touch.hoverNone) fail(`${width}x${height}: touch emulation did not give (hover: none)`);
        // labels are the page's own (translated) text: unchanged, then toggled, then back
        else if (touch.first.label !== touch.before || !touch.first.revealed || touch.second.label === touch.before || touch.third.label !== touch.before)
          fail(`${width}x${height}: the hidden control took the revealing tap: ${JSON.stringify(touch)}`);
      }
      const row = { viewport: `${width}x${height}`, kind: kind ?? (width > 820 ? "desktop" : "phone"), live, pausedAtReveal, panel, art, clusterCentrePct: { x: round(centre.x * 100, 1), y: round(centre.y * 100, 1) }, row830FromBandBottomPx: width <= 820 ? round(row830, 1) : undefined, zones, swap, touch, file };
      report.framing.push(row);
      if (width > 820) {
        // the standard sizes keep the 51 % centre; the low ones go as close as the band allows
        const [low, high] = kind === "low" ? [0.45, GOALS.clusterCentre[1]] : GOALS.clusterCentre;
        if (centre.y < low || centre.y > high) fail(`${row.viewport}: cluster centre at ${row.clusterCentrePct.y} % of the panel height`);
        if (Math.abs(centre.x - 0.5) > 0.01) fail(`${row.viewport}: cluster centre at ${row.clusterCentrePct.x} % of the panel width`);
        if (live && !pausedAtReveal) fail(`${row.viewport}: could not pause at the reveal to compare the swap`);
        if (swap && swap.pixelsOver16Pct > SWAP_MAX_PCT) fail(`${row.viewport}: the poster -> live swap moves pixels: ${JSON.stringify(swap)}`);
      } else if (Math.abs(row830) > 1) fail(`${row.viewport}: master row 830 is ${row830} px from the band bottom`);
      if (zones)
        for (const [key, value] of Object.entries(zones)) {
          if (key === "frames") continue;
          // Desktop: 24 px of clear paper between every layer box and the HTML, the
          // whole loop. Phones keep the measured row-830 rule, whose ink check is
          // art/login-motion-flat/validate.mjs: a layer's box is not its ink (an
          // L-shaped bracket's box covers the paper inside its corner).
          if (width > 820 && (value.overlapPx > 0 || value.minGapPx < ZONE_GAP_PX)) fail(`${row.viewport}: the drawing comes ${round(value.minGapPx, 1)} px from the ${key} (overlap ${round(value.overlapPx, 0)} px²)`);
          if (width <= 820 && value.overlapPx > 16) fail(`${row.viewport}: the drawing reaches the ${key} (${round(value.overlapPx, 0)} px² of layer box)`);
        }
      await page.close();
    }
  }

  if (only.has("idle")) {
    // A login left open: after a minute without input the film finishes its lap and
    // parks on the opening frame. Then nothing of the motion may run at all; one input wakes it.
    const page = await openPage(cdp, base);
    await page.viewport(1920, 1080);
    await page.send("Page.navigate", { url: `${base}/?idle` });
    await page.waitFor(LIVE, 30000);
    const snapshot = `(() => { const h = document.querySelector('.login-motion-live'); const r = h.shadowRoot ?? h; let s = ''; for (const n of r.querySelectorAll('svg[data-k] *')) s += n.getAttribute('d') ?? n.getAttribute('transform') ?? n.getAttribute('cx') ?? ''; return s.length + ':' + s.slice(-400); })()`;
    const started = Date.now();
    let last = await page.evaluate(snapshot);
    let stableSince = Date.now();
    while (Date.now() - started < IDLE_WAIT_MS + 15_000) {
      await pause(250);
      const now = await page.evaluate(snapshot);
      if (now !== last) {
        last = now;
        stableSince = Date.now();
      } else if (Date.now() - started > 60_000 && Date.now() - stableSince > 3000) break;
    }
    const parkedAfterMs = stableSince - started;
    const parkedEvents = await trace(page, cdp, TIMING_CATEGORIES, () => pause(5000));
    // the page's renderer main thread: the CrRendererMain with the most tasks
    const mains = new Set(parkedEvents.filter((event) => event.ph === "M" && event.name === "thread_name" && event.args?.name === "CrRendererMain").map((event) => `${event.pid}:${event.tid}`));
    const taskCount = new Map();
    for (const event of parkedEvents) {
      const key = `${event.pid}:${event.tid}`;
      if (mains.has(key) && event.name === "ThreadControllerImpl::RunTask") taskCount.set(key, (taskCount.get(key) ?? 0) + 1);
    }
    const mainKey = [...taskCount].sort((a, b) => b[1] - a[1])[0]?.[0];
    const onMain = parkedEvents.filter((event) => `${event.pid}:${event.tid}` === mainKey && event.ph === "X");
    const parkedTrace = {
      animationFrames: parkedEvents.filter((event) => event.name === "FireAnimationFrame").length,
      timerFires: onMain.filter((event) => event.name === "TimerFire").length,
      mainThreadBusyMs: round(onMain.filter((event) => event.name === "ThreadControllerImpl::RunTask").reduce((sum, event) => sum + event.dur / 1000, 0), 2),
    };
    const frozen = (await page.evaluate(snapshot)) === last;
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1700, y: 900 });
    await pause(1000);
    const resumed = (await page.evaluate(snapshot)) !== last;
    report.idle = {
      parkedAfterMs,
      parkedFor5s: { ...parkedTrace, mainThreadBusyPct: round((100 * parkedTrace.mainThreadBusyMs) / 5000, 3) },
      frozen,
      resumedOnInput: resumed,
    };
    if (parkedAfterMs < 60_000 || parkedAfterMs > IDLE_WAIT_MS + 2000) fail(`idle: parked after ${parkedAfterMs} ms`);
    if (parkedTrace.animationFrames > 0 || !frozen) fail(`idle: the parked film still runs ${JSON.stringify(report.idle)}`);
    if (!resumed) fail("idle: an input did not wake the film");
    await page.close();
  }

  if (only.has("frames")) {
    // Same rasterizer as the reference capture (art/login-motion-flat/capture.mjs: --disable-gpu).
    await browser.close();
    browser = await launch({ gpu: false });
    ({ cdp } = browser);
    report.frames = [];
    const references = resolve(repo, "art", "login-motion-flat", "render", "frames");
    const typescript = createRequire(join(web, "package.json"))("typescript");
    const player = typescript.transpileModule(readFileSync(join(web, "src", "auth", "brand-motion", "player.ts"), "utf8"), {
      compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 },
    }).outputText;
    const page = await openPage(cdp, base);
    await page.send("Emulation.setDeviceMetricsOverride", { width: 2880, height: 2880, deviceScaleFactor: 1, mobile: false });
    // A same-origin document with nothing else in it: the shipped worker and the
    // real player, the svg at the capture size of render/frames.
    await page.send("Page.navigate", { url: `${base}/robots.txt` });
    await page.waitFor(`document.readyState === "complete"`);
    const ready = await page.evaluate(`(async () => {
      const exports = {};
      (function (exports) { ${player} })(exports);
      document.documentElement.style.background = "#fbf9f5";
      document.body.replaceChildren();
      document.body.style.margin = "0";
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:2880px;height:2880px";
      document.body.append(host);
      const worker = new Worker("/assets/${workerFile}", { type: "module" });
      const start = performance.now();
      await new Promise((done, failed) => {
        worker.onerror = (event) => failed(new Error(event.message || "worker error"));
        worker.onmessage = ({ data }) => {
          if (data.type === "key") {
            window.__player = new exports.BrandMotionPlayer(host, data.keys, data.frame, data.total);
            window.__player.setKeyframe(data.layers);
            while (!window.__player.mountStep(Infinity));
          } else if (data.type === "patches") window.__player.addPatches(data.first, data.ops);
          else if (data.type === "done") { window.__done = data; worker.terminate(); done(); }
          else failed(new Error(data.message));
        };
        worker.postMessage({ type: "start", start: 382 });
      });
      return { ms: Math.round(performance.now() - start), ...window.__done, complete: window.__player.complete };
    })()`);
    report.workerRun = ready;
    for (const frame of FRAMES) {
      await page.evaluate(`(() => { const p = window.__player; p.advance((${frame} - p.frame + p.total) % p.total); return p.frame; })()`);
      await page.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`);
      const file = join(out, `live-q${String(frame).padStart(4, "0")}.png`);
      const live = await page.screenshot(file, { x: 0, y: 0, width: 2880, height: 2880, scale: 1 });
      const referenceFile = join(references, `f${String(frame).padStart(5, "0")}.png`);
      if (!existsSync(referenceFile)) {
        fail(`reference frame missing: ${referenceFile} (node capture.mjs --res 2880)`);
        continue;
      }
      const diff = comparePng(live, readFileSync(referenceFile));
      report.frames.push({ frame, ...diff, file });
      // Antialiasing only (same rasterizer as the capture): a mean under 0.05 levels,
      // at most 0.05 % of the pixels off by more than 16 levels and 0.001 % (~80 of
      // 8.3 M edge pixels) by more than 64. A wrong or missing element moves thousands.
      if (diff.meanChannelDiff > 0.05 || diff.pixelsOver16Pct > 0.05 || diff.pixelsOver64Pct > 0.001) fail(`frame ${frame}: ${JSON.stringify(diff)}`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

await writeFile(join(out, "bench-login-motion.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
console.log(`\nreport: ${join(out, "bench-login-motion.json")}`);
console.log(report.failures.length ? `FAIL (${report.failures.length})` : "PASS");
process.exit(report.failures.length ? 1 : 0);

