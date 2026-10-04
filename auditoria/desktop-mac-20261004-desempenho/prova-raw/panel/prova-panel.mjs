#!/usr/bin/env node
/**
 * Bancada do INTEGRADOR para o painel (apps/web), 04/10/2026. Escrita do zero,
 * independente de `panel-bench.mjs`: so o servidor de preview e as fixtures vem
 * do gate check-web-browser-quality (importados), a medida e a conta sao daqui.
 *
 * Proxi declarado do Mac Intel do dono: Chrome headless 1440x900 com
 * deviceScaleFactor 2 (Retina) e CPU 4x mais lenta pelo CDP, sem
 * prefers-reduced-motion. "Mac Intel" = navigator.platform "MacIntel" + dicas de
 * cliente macOS/x86 (o caminho de deteccao real do modo leve).
 *
 * Modos:
 *   --mode=idle   ocioso por tela: % da thread principal (TaskDuration), estilo
 *                 e layout por segundo, quadros desenhados (trace) e CPU real
 *                 de renderer/GPU sem desaceleracao (SystemInfo.getProcessInfo)
 *   --mode=click  primeiro clique da abertura (Event Timing, maior duracao)
 *   --mode=shots  capturas deterministicas (movimento reduzido, relogio parado,
 *                 animacoes pausadas) para comparar pixel a pixel
 * Bracos: --arms=rotulo|dist|ua;... (ua = mac-intel | mac-arm | windows)
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const argv = Object.fromEntries(process.argv.slice(2).map((entry) => {
  const [key, ...rest] = entry.replace(/^--/, "").split("=");
  return [key, rest.length ? rest.join("=") : "1"];
}));
const repo = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const mode = argv.mode ?? "idle";
const out = resolve(argv.out ?? `prova-panel-${mode}.json`);
const cpuRate = Number(argv.cpu ?? 4);
const reps = Number(argv.reps ?? 1);
const themes = (argv.themes ?? "light").split(",");
const shotsDir = argv.shots ? resolve(argv.shots) : null;
const arms = argv.arms.split(";").map((spec) => {
  const [label, dist, ua] = spec.split("|");
  return { label, dist: resolve(dist), ua: ua ?? "windows" };
});
const VIEW = { width: 1440, height: 900, deviceScaleFactor: 2 };

const SCREENS = {
  inicio: { path: "/app/overview", ready: "#ros-overview-title", click: ".ros-rail-modules" },
  pedidos: { path: "/app/orders", ready: ".orders-center", click: "button.order-card" },
  salao: { path: "/app/floor", ready: ".salon-page", click: ".salon-live-table" },
  mesas: { path: "/app/tables", ready: ".table-directory-page", click: ".tbl-act.is-primary" },
  cozinha: { path: "/app/kitchen", ready: ".kds-page-stack .kds-controlbar", click: ".kds-ticket-details-trigger" },
  entregas: { path: "/app/delivery", ready: ".rd-page", click: "article.rd-row" },
};
const screens = (argv.screens ?? "inicio,salao,entregas").split(",");

const gate = await import(pathToFileURL(join(repo, "scripts/check-web-browser-quality.mjs")).href);
const { startCompressedPreview, stopPreview, availablePort, waitForHttp, authenticatedQualityFixtureScript, requestJson } = gate;

class Cdp {
  static async open(url) {
    const cdp = new Cdp();
    cdp.ws = new WebSocket(url);
    cdp.id = 0;
    cdp.pending = new Map();
    cdp.listeners = new Map();
    cdp.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && cdp.pending.has(msg.id)) {
        const { ok, ko } = cdp.pending.get(msg.id);
        cdp.pending.delete(msg.id);
        if (msg.error) ko(new Error(`${msg.error.message}`)); else ok(msg.result);
      } else if (msg.method) {
        for (const fn of cdp.listeners.get(msg.method) ?? []) fn(msg.params);
      }
    };
    await new Promise((ok, ko) => { cdp.ws.onopen = ok; cdp.ws.onerror = ko; });
    return cdp;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, ko) => this.pending.set(id, { ok, ko }));
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  close() { try { this.ws.close(); } catch {} }
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function evaluate(cdp, expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.value;
}
async function waitSelector(cdp, selector, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(cdp, `Boolean(document.querySelector(${JSON.stringify(selector)}))`).catch(() => false)) return true;
    await sleep(200);
  }
  return false;
}

// Relogio parado so nas capturas: o mesmo instante nos dois bracos, para o texto de "ha N min" casar.
const FROZEN_CLOCK = `(() => {
  const fixed = Date.parse("2026-07-14T12:00:30.000Z");
  const Real = Date;
  class Frozen extends Real { constructor(...args) { if (args.length === 0) super(fixed); else super(...args); } static now() { return fixed; } }
  globalThis.Date = Frozen;
})();`;
const PAUSE_CSS = `(() => { const s = document.createElement("style");
  s.textContent = "*,*::before,*::after{animation-play-state:paused!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important}";
  (document.head || document.documentElement).appendChild(s); })()`;

async function openPage(browserUrl, base, arm, screen, { theme = "light", motion = "no-preference", throttle = true, freeze = false }) {
  const target = await requestJson(`${browserUrl}/json/new?about:blank`, { method: "PUT" });
  const cdp = await Cdp.open(target.webSocketDebuggerUrl);
  cdp.targetId = target.id;
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => cdp.send("Performance.enable"));
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.setBlockedURLs", { urls: ["*/sw.js", "*/registerSW.js", "*kaspersky-labs.com*", "*kis.v2.scr*"] });
  await cdp.send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-motion", value: motion }, { name: "prefers-color-scheme", value: theme }] });
  await cdp.send("Emulation.setDeviceMetricsOverride", { ...VIEW, mobile: false, screenWidth: VIEW.width, screenHeight: VIEW.height });
  if (throttle && cpuRate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  if (arm.ua === "mac-intel" || arm.ua === "mac-arm") {
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36",
      platform: "MacIntel",
      userAgentMetadata: { brands: [{ brand: "Chromium", version: "154" }], fullVersion: "154.0.0.0", platform: "macOS",
        platformVersion: "13.6.0", architecture: arm.ua === "mac-intel" ? "x86" : "arm", model: "", mobile: false, bitness: "64" },
    });
  }
  if (freeze) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FROZEN_CLOCK });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `try {
    localStorage.setItem("ros-theme", ${JSON.stringify(theme)});
    sessionStorage.setItem("ros-quality-audit", "realtime-off");
    sessionStorage.setItem("ros-quality-storefront", "ready");
  } catch {}` });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: authenticatedQualityFixtureScript() });
  await cdp.send("Page.navigate", { url: `${base}${SCREENS[screen].path}` });
  const ready = await waitSelector(cdp, SCREENS[screen].ready);
  return { cdp, ready };
}
async function closePage(browserUrl, cdp) {
  cdp.close();
  await fetch(`${browserUrl}/json/close/${cdp.targetId}`).catch(() => {});
}

const metricMap = (list) => Object.fromEntries(list.metrics.map((m) => [m.name, m.value]));
async function traceFrames(cdp, ms) {
  const events = [];
  cdp.on("Tracing.dataCollected", (p) => events.push(...p.value));
  const done = new Promise((ok) => cdp.on("Tracing.tracingComplete", ok));
  await cdp.send("Tracing.start", { transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline.frame"] } });
  await sleep(ms);
  await cdp.send("Tracing.end");
  await done;
  const count = (name) => events.filter((e) => e.name === name).length;
  return { drawFramePerSec: Math.round((count("DrawFrame") / (ms / 1000)) * 10) / 10,
    paintPerSec: Math.round((count("Paint") / (ms / 1000)) * 10) / 10,
    styleRecalcPerSec: Math.round((count("UpdateLayoutTree") / (ms / 1000)) * 10) / 10 };
}
async function processCpu(browserCdp, ms) {
  const read = async () => (await browserCdp.send("SystemInfo.getProcessInfo")).processInfo;
  const a = await read();
  const t = Date.now();
  await sleep(ms);
  const b = await read();
  const secs = (Date.now() - t) / 1000;
  const prev = new Map(a.map((p) => [p.id, p]));
  const byType = {};
  for (const p of b) {
    const q = prev.get(p.id);
    if (!q) continue;
    byType[p.type] = Math.round(((byType[p.type] ?? 0) + ((p.cpuTime - q.cpuTime) / secs) * 100) * 10) / 10;
  }
  return byType;
}

async function idle(browserUrl, browserCdp, base, arm, screen) {
  const { cdp, ready } = await openPage(browserUrl, base, arm, screen, {});
  try {
    await sleep(5000);
    const facts = await evaluate(cdp, `(() => { const run = document.getAnimations().filter((a) => a.playState === "running");
      const inf = run.filter((a) => { try { return a.effect.getComputedTiming().iterations === Infinity; } catch { return false; } });
      const describe = (a) => { const t = a.effect && a.effect.target; const cls = t && typeof t.className === "string" ? t.className
        : t && t.className && t.className.baseVal; return (a.animationName || a.transitionProperty || a.id || "?") + " @ " +
        (t ? t.tagName.toLowerCase() + "." + String(cls || "").trim().split(/\\s+/).slice(0, 3).join(".") : "?") +
        (a.effect && a.effect.pseudoElement ? a.effect.pseudoElement : ""); };
      return { power: document.documentElement.getAttribute("data-ros-power"), running: run.length,
        infinite: inf.length, infiniteNames: inf.map(describe) }; })()`);
    const m0 = metricMap(await cdp.send("Performance.getMetrics"));
    const t0 = Date.now();
    await sleep(10_000);
    const m1 = metricMap(await cdp.send("Performance.getMetrics"));
    const wall = (Date.now() - t0) / 1000;
    const main = {
      busyPct: Math.round(((m1.TaskDuration - m0.TaskDuration) / wall) * 1000) / 10,
      recalcPerSec: Math.round(((m1.RecalcStyleCount - m0.RecalcStyleCount) / wall) * 10) / 10,
      layoutPerSec: Math.round(((m1.LayoutCount - m0.LayoutCount) / wall) * 10) / 10,
    };
    const frames = await traceFrames(cdp, 5000);
    // CPU real dos processos, sem desaceleracao (a desaceleracao do CDP so estica a thread principal).
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await sleep(1500);
    const procCpu = await processCpu(browserCdp, 10_000);
    return { arm: arm.label, ua: arm.ua, screen, ready, ...facts, main, frames, procCpu };
  } finally { await closePage(browserUrl, cdp); }
}

async function click(browserUrl, base, arm, screen) {
  const { cdp, ready } = await openPage(browserUrl, base, arm, screen, {});
  try {
    await sleep(3000);
    await evaluate(cdp, `(() => { globalThis.__provaEvents = [];
      new PerformanceObserver((list) => { for (const e of list.getEntries()) globalThis.__provaEvents.push({ name: e.name, d: e.duration, id: e.interactionId }); })
        .observe({ type: "event", durationThreshold: 16, buffered: true }); return true; })()`);
    const box = await evaluate(cdp, `(() => { const el = document.querySelector(${JSON.stringify(SCREENS[screen].click)});
      if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!box) return { arm: arm.label, screen, ready, error: "alvo do clique nao encontrado" };
    await sleep(300);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await sleep(2500);
    const events = await evaluate(cdp, "globalThis.__provaEvents");
    const interaction = events.filter((e) => e.id > 0);
    const inp = interaction.reduce((max, e) => Math.max(max, e.d), 0);
    return { arm: arm.label, screen, ready, inpMs: inp, events: interaction };
  } finally { await closePage(browserUrl, cdp); }
}

async function shot(browserUrl, base, arm, screen, theme) {
  const { cdp, ready } = await openPage(browserUrl, base, arm, screen, { theme, motion: "reduce", throttle: false, freeze: true });
  try {
    await evaluate(cdp, PAUSE_CSS);
    await evaluate(cdp, "document.fonts.ready.then(() => true)");
    await sleep(3500);
    const power = await evaluate(cdp, `document.documentElement.getAttribute("data-ros-power")`);
    const png = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = join(shotsDir, `${arm.label}-${screen}-${theme}.png`);
    writeFileSync(file, Buffer.from(png.data, "base64"));
    return { arm: arm.label, screen, theme, ready, power, file };
  } finally { await closePage(browserUrl, cdp); }
}

const profile = await mkdtemp(join(tmpdir(), "prova-panel-"));
const port = await availablePort();
const chrome = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
  "--headless=new", "--disable-background-networking", "--disable-component-update", "--disable-default-apps",
  "--disable-extensions", "--disable-sync", "--no-first-run", `--window-size=${VIEW.width},${VIEW.height}`,
  "--enable-gpu", "--ignore-gpu-blocklist", "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", windowsHide: true });
const browserUrl = `http://127.0.0.1:${port}`;
const previews = [];
const results = { mode, cpuRate, view: VIEW, arms, startedAt: new Date().toISOString(), rows: [] };
try {
  await waitForHttp(`${browserUrl}/json/version`, 30_000, "CHROME");
  const version = await requestJson(`${browserUrl}/json/version`);
  results.browser = version.Browser;
  const browserCdp = await Cdp.open(version.webSocketDebuggerUrl);
  for (const arm of arms) {
    const p = await availablePort();
    arm.server = await startCompressedPreview(p, arm.dist);
    arm.base = `http://127.0.0.1:${p}`;
    await waitForHttp(`${arm.base}/`, 30_000, "PREVIEW");
    previews.push(arm.server);
  }
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  for (let rep = 0; rep < reps; rep += 1) {
    for (const screen of screens) {
      for (const theme of mode === "shots" ? themes : ["-"]) {
        // Bracos intercalados por tela: a deriva da maquina cai igual em todos.
        for (const arm of arms) {
          let row;
          if (mode === "idle") row = await idle(browserUrl, browserCdp, arm.base, arm, screen);
          else if (mode === "click") row = await click(browserUrl, arm.base, arm, screen);
          else row = await shot(browserUrl, arm.base, arm, screen, theme);
          row.rep = rep;
          results.rows.push(row);
          console.log(JSON.stringify(row).slice(0, 400));
        }
      }
    }
  }
  browserCdp.close();
} finally {
  for (const arm of arms) delete arm.server;
  for (const server of previews) await stopPreview(server).catch(() => {});
  chrome.kill();
  await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  results.finishedAt = new Date().toISOString();
  writeFileSync(out, JSON.stringify(results, null, 2));
}
