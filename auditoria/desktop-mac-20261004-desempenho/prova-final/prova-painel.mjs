#!/usr/bin/env node
/*
 * PROVA INDEPENDENTE DO PAINEL (integrador, 04/10/2026).
 *
 * Re-mede, com codigo PROPRIO (cliente CDP proprio, contagem propria), uma parte
 * das afirmacoes da passada 1 e 2 do painel, comparando o dist da main
 * (ff3bbbf9) com o dist final (fafd2700), na mesma rodada e intercalados.
 * Do gate so vem INFRAESTRUTURA e DADOS: o preview comprimido e as fixtures da
 * API (as mesmas que a bancada e o gate usam). O "turno cheio" (24 pedidos,
 * comandas, entregas) e lido do texto da bancada, como dado, para o Salao ter
 * mesas em atencao; a medicao (CPU, quadros, rAF, cliques, fotos) e daqui.
 *
 * Modos:
 *   --mode=idle    tela parada: % da thread principal (TaskDuration), quadros
 *                  desenhados/s (DrawFrame no trace), callbacks de rAF/s
 *                  (FireAnimationFrame) e animacoes infinitas rodando.
 *   --mode=click   INP aproximado (PerformanceObserver 'event', maior duracao
 *                  da interacao) de 5 cliques por alvo.
 *   --mode=shots   foto 1440x900 @2x de cada tela, movimento reduzido e relogio
 *                  parado, para comparar main x final pixel a pixel.
 *
 * Uso: node prova-painel.mjs --mode=idle --arms="main:<dist>;final:<dist>"
 *        --platform=mac-intel|windows --theme=light|dark --out=<json>
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const argv = Object.fromEntries(process.argv.slice(2).map((e) => {
  const [k, ...r] = e.replace(/^--/, "").split("=");
  return [k, r.length ? r.join("=") : "1"];
}));
const ROOT = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const mode = argv.mode ?? "idle";
const platform = argv.platform ?? "mac-intel";
const theme = argv.theme ?? "light";
const cpuRate = Number(argv.cpu ?? (mode === "shots" ? 1 : 4));
const settleMs = Number(argv["settle-ms"] ?? 8000);
const windowMs = Number(argv["window-ms"] ?? 10000);
const rounds = Number(argv.rounds ?? 1);
const arms = (argv.arms ?? "").split(";").filter(Boolean).map((a) => {
  const i = a.indexOf(":");
  return { label: a.slice(0, i), dist: a.slice(i + 1) };
});
const outFile = resolve(argv.out ?? join(tmpdir(), `prova-painel-${Date.now()}.json`));
const shotsDir = argv["shots-dir"] ? resolve(argv["shots-dir"]) : null;

const SCREENS = {
  login: { path: "/login", ready: ".login-access-form", login: true },
  inicio: { path: "/app/overview", ready: "#ros-overview-title" },
  pedidos: { path: "/app/orders", ready: ".orders-center", click: "button.order-card" },
  salao: { path: "/app/floor", ready: ".salon-page", click: ".salon-live-table" },
  mesas: { path: "/app/tables", ready: ".table-directory-page" },
  cozinha: { path: "/app/kitchen", ready: ".kds-page-stack .kds-controlbar", click: ".kds-ticket-details-trigger" },
  entregas: { path: "/app/delivery", ready: ".rd-page" },
};
const screenIds = (argv.screens ?? "login,inicio,pedidos,salao,entregas").split(",");

const gate = await import(new URL(`file:///${ROOT}/scripts/check-web-browser-quality.mjs`).href);
const { startCompressedPreview, stopPreview, availablePort, authenticatedQualityFixtureScript, loginQualityFixtureScript } = gate;

// Turno cheio da bancada, como DADO: o texto da funcao loadedShiftScript.
const benchText = await readFile(`${ROOT}/scripts/check-web-mac-intel-smoothness.mjs`, "utf8");
const shiftStart = benchText.indexOf("function loadedShiftScript()");
const shiftEnd = benchText.indexOf("\n}\n", shiftStart) + 2;
// eslint-disable-next-line no-new-func
const loadedShiftScript = new Function(`${benchText.slice(shiftStart, shiftEnd)}; return loadedShiftScript;`)();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { ok, ko } = this.pending.get(msg.id); this.pending.delete(msg.id);
        if (msg.error) ko(new Error(msg.error.message)); else ok(msg.result);
      } else if (msg.method) for (const h of this.handlers.get(msg.method) ?? []) h(msg.params);
    });
  }
  static connect(url) {
    return new Promise((ok, ko) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => ok(new Cdp(ws)), { once: true });
      ws.addEventListener("error", (e) => ko(new Error(`ws: ${e.message ?? e.type}`)), { once: true });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, ko) => this.pending.set(id, { ok, ko }));
  }
  on(method, fn) { this.handlers.set(method, [...(this.handlers.get(method) ?? []), fn]); }
  close() { try { this.ws.close(); } catch {} }
}

async function json(url, init) { const r = await fetch(url, init); return r.json(); }

async function launch() {
  const profile = await mkdtemp(join(tmpdir(), "pv-"));
  const port = await availablePort();
  const child = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
    "--headless=new", "--disable-background-networking", "--disable-component-update", "--disable-default-apps",
    "--disable-extensions", "--disable-sync", "--no-first-run", "--window-size=1440,900", "--enable-gpu",
    "--ignore-gpu-blocklist", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  const http = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
    try { await json(`${http}/json/version`); return { child, http, profile }; } catch { await sleep(200); }
  }
  throw new Error("Chrome nao respondeu");
}

async function shutdown(b) {
  b.child.kill();
  await sleep(800);
  await rm(b.profile, { recursive: true, force: true }).catch(() => {});
}

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";

async function openTab(b, screen) {
  const t = await json(`${b.http}/json/new?about:blank`, { method: "PUT" });
  const cdp = await Cdp.connect(t.webSocketDebuggerUrl);
  cdp.targetId = t.id;
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => cdp.send("Performance.enable"));
  await cdp.send("Network.enable");
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  await cdp.send("Network.setBlockedURLs", { urls: ["*/sw.js", "*/registerSW.js"] });
  await cdp.send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-motion", value: mode === "shots" ? "reduce" : "no-preference" },
    { name: "prefers-color-scheme", value: theme }] });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false,
    screenWidth: 1440, screenHeight: 900 });
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  if (cpuRate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  if (platform === "mac-intel") {
    await cdp.send("Emulation.setUserAgentOverride", { userAgent: MAC_UA, platform: "MacIntel", userAgentMetadata: {
      brands: [{ brand: "Chromium", version: "152" }], fullVersion: "152.0.0.0", platform: "macOS",
      platformVersion: "13.6.0", architecture: "x86", model: "", mobile: false, bitness: "64" } });
  }
  // Relogio: parado nas fotos (determinismo), andando no resto (um relogio de 1 s tem de re-renderizar).
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const anchor = Date.parse("2026-07-14T12:00:00.000Z"); const t0 = performance.now(); const N = Date;
    const now = () => ${mode === "shots" ? "anchor" : "anchor + (performance.now() - t0)"};
    class D extends N { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return Math.floor(now()); } }
    Object.setPrototypeOf(D, N); globalThis.Date = D;
    globalThis.__pv = { ready: null, events: [] };
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) __pv.events.push({ name: e.name, start: e.startTime,
      dur: e.duration, id: e.interactionId }); }).observe({ type: "event", durationThreshold: 16, buffered: true }); } catch {}
    const poll = () => { if (document.querySelector(${JSON.stringify(screen.ready)})) __pv.ready = performance.now(); else setTimeout(poll, 50); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", poll); else poll();
  })();` });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `try {
    localStorage.setItem("ros-theme", ${JSON.stringify(theme)});
    sessionStorage.setItem("ros-quality-audit", "realtime-off");
    sessionStorage.setItem("ros-quality-storefront", "ready");
  } catch {}
  document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style");
    s.textContent = ".lsc-dot-wrap::before{animation:none!important;opacity:0!important}"; document.head.appendChild(s); });` });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: screen.login ? loginQualityFixtureScript() : authenticatedQualityFixtureScript() });
  if (!screen.login) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: loadedShiftScript() });
  return cdp;
}

async function closeTab(b, cdp) {
  cdp.close();
  await fetch(`${b.http}/json/close/${cdp.targetId}`).catch(() => {});
  for (let i = 0; i < 50; i++) {
    const list = await json(`${b.http}/json/list`).catch(() => []);
    if (!list.some((e) => e.id === cdp.targetId)) break;
    await sleep(100);
  }
  await sleep(500);
}

async function evaluate(cdp, expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description ?? ""));
  return r.result.value;
}

async function open(b, previewUrl, id) {
  const screen = SCREENS[id];
  const cdp = await openTab(b, screen);
  await cdp.send("Page.navigate", { url: `${previewUrl}${screen.path}` });
  const t0 = Date.now();
  while (Date.now() - t0 < 45000) {
    const ready = await evaluate(cdp, "globalThis.__pv && __pv.ready").catch(() => null);
    if (ready) return cdp;
    await sleep(100);
  }
  await closeTab(b, cdp);
  throw new Error(`${id}: nunca ficou pronta`);
}

async function taskSeconds(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return metrics.find((m) => m.name === "TaskDuration")?.value ?? 0;
}

async function trace(cdp, ms) {
  const events = [];
  cdp.on("Tracing.dataCollected", (p) => events.push(...p.value));
  const done = new Promise((ok) => cdp.on("Tracing.tracingComplete", ok));
  await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: [
    "devtools.timeline", "disabled-by-default-devtools.timeline.frame", "blink.user_timing"] } });
  await sleep(ms);
  await cdp.send("Tracing.end");
  await done;
  return events;
}

async function idle(b, previewUrl, id) {
  const cdp = await open(b, previewUrl, id);
  await sleep(settleMs);
  const before = await taskSeconds(cdp);
  const t = Date.now();
  const events = await trace(cdp, windowMs);
  const wall = (Date.now() - t) / 1000;
  const busy = (await taskSeconds(cdp)) - before;
  const anims = await evaluate(cdp, `(() => { const r = document.getAnimations().filter((a) => a.playState === "running");
    return { running: r.length, infinite: r.filter((a) => { try { return a.effect.getComputedTiming().iterations === Infinity; } catch { return false; } }).length,
      lite: document.documentElement.getAttribute("data-ros-power") }; })()`);
  // Quadros da PAGINA: DrawFrame no thread do compositor do renderer da aba (o browser tem os seus).
  const byPid = new Map();
  for (const e of events) if (e.name === "DrawFrame") byPid.set(e.pid, (byPid.get(e.pid) ?? 0) + 1);
  const raf = events.filter((e) => e.name === "FireAnimationFrame" && e.ph !== "E").length;
  await closeTab(b, cdp);
  return { screen: id, mainThreadPct: +(busy / wall * 100).toFixed(2), drawFramesPerSecByPid: Object.fromEntries([...byPid].map(([k, v]) => [k, +(v / wall).toFixed(1)])),
    drawFramesPerSecMax: +((Math.max(0, ...byPid.values())) / wall).toFixed(1), rafPerSec: +(raf / wall).toFixed(1), ...anims };
}

async function center(cdp, selector, skip = 0) {
  return evaluate(cdp, `(() => { const els = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => {
    const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.top >= 0 && r.bottom <= innerHeight; });
    const e = els[${skip} % Math.max(1, els.length)]; if (!e) return null; const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
}

async function click(b, previewUrl, id) {
  const cdp = await open(b, previewUrl, id);
  await sleep(3000);
  const durations = [];
  for (let rep = 0; rep < 5; rep++) {
    const at = await center(cdp, SCREENS[id].click, rep);
    if (!at) { durations.push(null); continue; }
    const mark = await evaluate(cdp, "__pv.events.length");
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await cdp.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
    }
    await sleep(1500);
    const evs = await evaluate(cdp, `__pv.events.slice(${mark})`);
    durations.push(evs.filter((e) => e.id).reduce((m, e) => Math.max(m, e.dur), 0));
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(1200);
  }
  await closeTab(b, cdp);
  const ok = durations.filter((d) => d !== null).sort((a, c) => a - c);
  return { screen: id, durations, p95: ok.length ? ok[Math.min(ok.length - 1, Math.ceil(ok.length * 0.95) - 1)] : null, max: ok.at(-1) ?? null };
}

async function shot(b, previewUrl, id, label) {
  const cdp = await open(b, previewUrl, id);
  await sleep(id === "entregas" ? 6000 : 3500);
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  const file = join(shotsDir, `${label}-${platform}-${theme}-${id}.png`);
  await writeFile(file, Buffer.from(data, "base64"));
  await closeTab(b, cdp);
  return { screen: id, file };
}

const results = [];
const previews = [];
try {
  for (const arm of arms) {
    const port = await availablePort();
    const server = await startCompressedPreview(port, resolve(arm.dist));
    previews.push(server);
    arm.url = `http://127.0.0.1:${port}`;
  }
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
  const b = await launch();
  try {
    for (let round = 0; round < rounds; round++) {
      for (const id of screenIds) {
        // Intercalado: os bracos medem a mesma tela em seguida, a deriva da maquina cai igual.
        for (const arm of round % 2 ? [...arms].reverse() : arms) {
          let r;
          try {
            if (mode === "idle") r = await idle(b, arm.url, id);
            else if (mode === "click") r = await click(b, arm.url, id);
            else r = await shot(b, arm.url, id, arm.label);
          } catch (e) { r = { screen: id, error: String(e.message ?? e) }; }
          r.arm = arm.label; r.round = round;
          results.push(r);
          console.log(JSON.stringify(r));
        }
      }
    }
  } finally { await shutdown(b); }
} finally {
  for (const p of previews) await stopPreview(p).catch(() => {});
}
await writeFile(outFile, JSON.stringify({ mode, platform, theme, cpuRate, settleMs, windowMs, arms, results }, null, 1));
console.log(`-> ${outFile}`);
