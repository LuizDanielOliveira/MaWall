#!/usr/bin/env node
/*
 * RODADA 3, AGENTE C — O MAPA DE ENTREGAS (Mapbox GL) NO MAC INTEL EMULADO.
 *
 * POR QUE EXISTE. A fixture do gate (e da bancada) entrega `mapboxToken: null`:
 * a tela de Entregas medida ate a passada 2 era o mapa SIMPLES (Leaflet). O
 * dono usa o Mapbox (WebGL, tela cheia). Esta bancada liga o motor de verdade
 * SEM token real e SEM rede da Mapbox:
 *  - o `GET /api/delivery/map-snapshot` (e o overview) da fixture ganha um token de TESTE
 *    inventado aqui (nunca sai da maquina: toda chamada a api.mapbox.com e
 *    events.mapbox.com e respondida localmente pelo CDP `Fetch`, menos o
 *    proprio `mapbox-gl.js`/`.css` 3.9.0, que o painel baixa do CDN de sempre);
 *  - o estilo `mapbox://styles/mapbox/standard` vira um estilo SINTETICO com
 *    trabalho de GPU parecido com uma cidade: quadras (fill), ruas com
 *    contorno (line), agua, e predios (fill-extrusion, so aparecem inclinado).
 *    Sem importacao `basemap`, as chamadas `setConfigProperty` do painel caem
 *    no try/catch que ja existe. E um PROXI: o Standard real pesa mais.
 *
 * O que mede, por braco (dist) x modo (leve/completo), intercalados:
 *  - PARADO (depois de 8 s): quadros do compositor/s (Display::DrawAndSwap),
 *    quadros do MAPA/s (cada `Map#_render`), rAF/s, thread principal,
 *    animacoes infinitas persistentes e CPU de cada processo (GPU incluso).
 *  - ARRASTO: duas passadas de 1 s arrastando o mapa (ida e volta) + a
 *    inercia; quadros, quadros do mapa, CPU da GPU por quadro.
 *  - VERIFICACAO: atributos do contexto WebGL PEDIDOS e OBTIDOS (antialias,
 *    powerPreference), pixels do canvas por pixel CSS, projecao e inclinacao
 *    do Map, versao do GL JS, e o que a FONTE carregada do GL JS diz sobre
 *    `pixelRatio`, `powerPreference` e `webGLContextAttributes`.
 *  - VIDRO SOBRE O MAPA: todo elemento visivel com `backdrop-filter` que
 *    cruza o retangulo do mapa.
 *
 * Uso:
 *   node c-map.mjs --arms="antes:<dist>;depois:<dist>" --modes=lite,full
 *     --reps=2 --out=<arquivo.json>  [--cpu=4] [--theme=dark]
 *   R3C_CHROME_ARGS="--use-angle=swiftshader --enable-unsafe-swiftshader" node c-map.mjs ...
 *   node c-map.mjs --shots=<pasta> --arms="x:<dist>"   (MSAA ligado x desligado)
 *
 * A trava do navegador (r3-browser.lock) e pega aqui e solta no fim.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const argv = Object.fromEntries(
  process.argv.slice(2).map((entry) => {
    const [key, ...rest] = entry.replace(/^--/, "").split("=");
    return [key, rest.length ? rest.join("=") : "1"];
  }),
);
const LOCK =
  "C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/r3-browser.lock";

async function takeLock(label) {
  for (;;) {
    if (!existsSync(LOCK)) break;
    const age = Date.now() - statSync(LOCK).mtimeMs;
    if (age > 25 * 60_000) break;
    if (Math.round(age / 1000) % 60 < 3) console.log(`trava ocupada (${Math.round(age / 1000)} s): ${readFileSync(LOCK, "utf8").trim()} — esperando`);
    await new Promise((ok) => setTimeout(ok, 3_000));
  }
  writeFileSync(LOCK, `agente C: ${label} @ ${new Date().toISOString()}\n`);
}
function dropLock() {
  try {
    if (existsSync(LOCK) && readFileSync(LOCK, "utf8").startsWith("agente C:")) rmSync(LOCK);
  } catch {}
}
process.on("SIGINT", () => {
  dropLock();
  process.exit(130);
});

const { lib } = await import("./c-lib.mjs");
const {
  SCREENS, openBrowser, closeBrowser, openTab, closeTab, evaluate, sleep, startTrace, stopTrace,
  framesDrawn, metrics, startCompressedPreview, stopPreview, availablePort, waitForHttp, waitReady,
  waitFetchQuiet, Cdp,
} = lib;

const arms = (argv.arms ?? "").split(";").filter(Boolean).map((entry) => {
  const at = entry.indexOf(":");
  return { label: entry.slice(0, at), dist: resolve(entry.slice(at + 1)) };
});
if (!arms.length) throw new Error("--arms=rotulo:<dist>;...");
const modes = (argv.modes ?? "lite,full").split(",");
const reps = Number(argv.reps ?? 2);
const leafletEngine = argv.engine === "leaflet";
const settleMs = Number(argv["settle-ms"] ?? 8000);
const idleMs = Number(argv["idle-ms"] ?? 10000);
const outFile = resolve(argv.out ?? join(tmpdir(), `c-map-${Date.now()}.json`));
const screen = SCREENS.find((entry) => entry.id === "entregas");

// Token de TESTE: formato pk.<base64 json>.<assinatura>, inventado aqui.
const TEST_TOKEN = `pk.${Buffer.from(JSON.stringify({ u: "mawall-bench", a: "bench" })).toString("base64url")}.bench`;

// ------------------------------------------------------------ estilo sintetico
function syntheticStyle() {
  const lng0 = -46.6559;
  const lat0 = -23.5614;
  const step = 0.0016; // ~160 m
  const n = 40; // 6,4 km de lado
  const blocks = [];
  const buildings = [];
  const streets = [];
  for (let i = -n / 2; i < n / 2; i++) {
    const x = lng0 + i * step;
    streets.push({ type: "Feature", properties: { k: i % 5 === 0 ? 1 : 0 }, geometry: { type: "LineString", coordinates: [[x, lat0 - (n / 2) * step], [x, lat0 + (n / 2) * step]] } });
    const y = lat0 + i * step;
    streets.push({ type: "Feature", properties: { k: i % 5 === 0 ? 1 : 0 }, geometry: { type: "LineString", coordinates: [[lng0 - (n / 2) * step, y], [lng0 + (n / 2) * step, y]] } });
    for (let j = -n / 2; j < n / 2; j++) {
      const bx = lng0 + i * step + step * 0.12;
      const by = lat0 + j * step + step * 0.12;
      const s = step * 0.76;
      blocks.push({ type: "Feature", properties: { t: (i * 7 + j * 13) % 4 }, geometry: { type: "Polygon", coordinates: [[[bx, by], [bx + s, by], [bx + s, by + s], [bx, by + s], [bx, by]]] } });
      for (let k = 0; k < 2; k++) {
        const ox = bx + step * (0.06 + k * 0.38);
        const oy = by + step * (0.1 + ((i + j + k) % 3) * 0.14);
        const w = step * 0.28;
        buildings.push({ type: "Feature", properties: { h: 8 + ((i * 31 + j * 17 + k * 7) % 9) * 9 }, geometry: { type: "Polygon", coordinates: [[[ox, oy], [ox + w, oy + w * 0.2], [ox + w * 0.9, oy + w], [ox - w * 0.1, oy + w * 0.8], [ox, oy]]] } });
      }
    }
  }
  const water = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[lng0 + 0.012, lat0 - 0.03], [lng0 + 0.03, lat0 - 0.01], [lng0 + 0.026, lat0 + 0.02], [lng0 + 0.009, lat0 + 0.004], [lng0 + 0.012, lat0 - 0.03]]] } };
  const fc = (features) => ({ type: "geojson", data: { type: "FeatureCollection", features } });
  return {
    version: 8,
    name: "c-map synthetic",
    glyphs: "mapbox://fonts/mapbox/{fontstack}/{range}.pbf",
    sources: { blocks: fc(blocks), buildings: fc(buildings), streets: fc(streets), water: fc([water]) },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#efe9e1" } },
      { id: "blocks", type: "fill", source: "blocks", paint: { "fill-color": ["match", ["get", "t"], 0, "#e3ddd3", 1, "#dfe6d6", 2, "#e8e2da", "#e6dfd6"] } },
      { id: "water", type: "fill", source: "water", paint: { "fill-color": "#b9d3e6" } },
      { id: "streets-case", type: "line", source: "streets", paint: { "line-color": "#cfc6ba", "line-width": ["case", ["==", ["get", "k"], 1], 9, 5] } },
      { id: "streets", type: "line", source: "streets", paint: { "line-color": "#ffffff", "line-width": ["case", ["==", ["get", "k"], 1], 7, 3.5] } },
      { id: "buildings", type: "fill-extrusion", source: "buildings", minzoom: 12, paint: { "fill-extrusion-color": "#d8d0c4", "fill-extrusion-height": ["get", "h"], "fill-extrusion-opacity": 0.9 } },
    ],
  };
}
const STYLE_JSON = JSON.stringify(syntheticStyle());

async function interceptMapbox(cdp) {
  const served = { style: 0, fonts: 0, other: 0, passed: 0, urls: [] };
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*://api.mapbox.com/*" }, { urlPattern: "*://events.mapbox.com/*" }],
  });
  cdp.on("Fetch.requestPaused", (params) => {
    const url = params.request.url;
    const id = params.requestId;
    const fulfill = (status, body, type) =>
      cdp
        .send("Fetch.fulfillRequest", {
          requestId: id,
          responseCode: status,
          responseHeaders: [
            { name: "Content-Type", value: type },
            { name: "Access-Control-Allow-Origin", value: "*" },
            { name: "Cache-Control", value: "no-store" },
          ],
          body: Buffer.from(body).toString("base64"),
        })
        .catch(() => {});
    if (url.includes("/mapbox-gl-js/")) {
      served.passed++;
      cdp.send("Fetch.continueRequest", { requestId: id }).catch(() => {});
    } else if (url.includes("/styles/v1/")) {
      served.style++;
      fulfill(200, STYLE_JSON, "application/json");
    } else if (url.includes("/fonts/")) {
      served.fonts++;
      fulfill(200, "", "application/x-protobuf");
    } else {
      served.other++;
      if (served.urls.length < 12) served.urls.push(url.replace(/access_token=[^&]+/, "access_token=…"));
      fulfill(200, "{}", "application/json");
    }
  });
  return served;
}

/** Antes do app: token de teste, contexto WebGL e o Map do GL JS observados. */
function hookScript({ mode, forceAntialias, perspective, leaflet }) {
  return `(() => {
  const H = globalThis.__c = { ctx: [], renders: 0, maps: [], mapOptions: [] };
  try {
    // Cada modo escreve o seu: o mesmo perfil e a mesma origem atravessam as
    // repeticoes, e um "full" esquecido viraria o "leve" da volta seguinte.
    if (${JSON.stringify(mode)} === "full") localStorage.setItem("ros-power", "full");
    else localStorage.removeItem("ros-power");
    if (${JSON.stringify(perspective ?? null)}) localStorage.setItem("rd-map-perspective", ${JSON.stringify(perspective ?? "")});
    else localStorage.removeItem("rd-map-perspective");
  } catch {}
  const previous = globalThis.fetch;
  globalThis.fetch = function (input, init) {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : (input && input.url) || "";
    if (!${JSON.stringify(Boolean(leaflet))} && (raw.includes("/api/delivery/overview") || raw.includes("/api/delivery/map-snapshot"))) {
      return previous.apply(this, arguments).then(async (response) => {
        if (!response.ok) return response;
        const payload = await response.clone().json().catch(() => null);
        if (!payload) return response;
        payload.mapboxToken = ${JSON.stringify(TEST_TOKEN)};
        return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      });
    }
    return previous.apply(this, arguments);
  };
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const ctx = getContext.call(this, type, attrs);
    if (/webgl/.test(String(type)) && ctx && !this.__cSeen) {
      this.__cSeen = true;
      H.ctx.push({ type, cls: String(this.className), requested: attrs ? JSON.parse(JSON.stringify(attrs)) : null, actual: ctx.getContextAttributes ? ctx.getContextAttributes() : null });
    }
    return ctx;
  };
  let real;
  Object.defineProperty(globalThis, "mapboxgl", {
    configurable: true,
    get() { return real; },
    set(value) {
      if (value && value.Map && !value.__cWrapped) {
        const Base = value.Map;
        const force = ${JSON.stringify(forceAntialias ?? null)};
        class Observed extends Base {
          constructor(options) {
            const o = force === null ? options : { ...options, antialias: force };
            H.mapOptions.push({ antialias: o.antialias, projection: o.projection, pitch: o.pitch, dprAtBirth: globalThis.devicePixelRatio });
            super(o);
            H.maps.push(this);
          }
          _render(...args) { H.renders++; return super._render(...args); }
        }
        H.Base = Base;
        try { value.Map = Observed; } catch {}
        if (value.Map !== Observed) Object.defineProperty(value, "Map", { value: Observed, configurable: true, writable: true });
        value.__cWrapped = true;
      }
      real = value;
    },
  });
})();
//# sourceURL=__c-hook.js`;
}

async function browserProcessCpu(browser) {
  const cdp = await Cdp.connect(browser.version.webSocketDebuggerUrl);
  try {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const byType = {};
    for (const info of processInfo) byType[info.type] = (byType[info.type] ?? 0) + info.cpuTime;
    return byType;
  } finally {
    cdp.close();
  }
}
const cpuDelta = (a, b) => {
  const out = {};
  for (const key of Object.keys(b)) out[key] = Math.round(((b[key] ?? 0) - (a[key] ?? 0)) * 1000);
  return out;
};
const round1 = (v) => Math.round(v * 10) / 10;

/** O que o processo da GPU fez na janela: tempo ocupado e os eventos que mais custaram. */
function gpuWork(events) {
  const processName = new Map();
  const threadName = new Map();
  for (const e of events) {
    if (e.ph === "M" && e.name === "process_name") processName.set(e.pid, e.args?.name);
    if (e.ph === "M" && e.name === "thread_name") threadName.set(e.pid + ":" + e.tid, e.args?.name);
  }
  const byName = {};
  let busy = 0;
  for (const e of events) {
    if (e.ph !== "X" || typeof e.dur !== "number") continue;
    if (!/GPU/i.test(processName.get(e.pid) ?? "")) continue;
    const thread = threadName.get(e.pid + ":" + e.tid) ?? "?";
    const key = thread + " | " + e.name;
    (byName[key] ??= { n: 0, ms: 0 }).n++;
    byName[key].ms += e.dur / 1000;
    if (e.name === "ThreadControllerImpl::RunTask" || e.name === "ThreadPool_RunTask") busy += e.dur / 1000;
  }
  const top = Object.entries(byName).sort((a, b) => b[1].ms - a[1].ms).slice(0, 8).map(([k, v]) => `${Math.round(v.ms)} ms ${v.n}x ${k}`);
  return { taskMs: Math.round(busy), top };
}

async function openEntregas(browser, previewUrl, options) {
  const cdp = await openTab(browser, screen);
  if (options.reducedMotion) {
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-color-scheme", value: argv.theme ?? "light" },
      ],
    });
  }
  if (options.dpr) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440, height: 900, deviceScaleFactor: options.dpr, mobile: false, screenWidth: 1440, screenHeight: 900,
    });
  }
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: hookScript(options) });
  const served = await interceptMapbox(cdp);
  await cdp.send("Page.navigate", { url: `${previewUrl}${screen.path}` });
  const ready = await waitReady(cdp);
  if (ready === null) throw new Error("Entregas nunca ficou pronta");
  await waitFetchQuiet(cdp);
  // O Map nasce e o estilo carrega (style.load) — ate 20 s.
  const started = Date.now();
  let state = null;
  while (!options.leaflet && Date.now() - started < 20_000) {
    state = await evaluate(cdp, `(() => { const m = __c.maps.at(-1); return m ? { loaded: !!(m.isStyleLoaded && m.isStyleLoaded()), canvas: !!document.querySelector(".mapboxgl-canvas") } : null; })()`).catch(() => null);
    if (state?.loaded && state.canvas) break;
    await sleep(250);
  }
  return { cdp, served, mapState: state };
}

async function verify(cdp) {
  return evaluate(
    cdp,
    `(() => {
      const m = __c.maps.at(-1);
      const canvas = document.querySelector(".mapboxgl-canvas");
      const gl = window.mapboxgl;
      const Base = __c.Base;
      const src = (fn) => { try { return String(fn); } catch { return ""; } };
      const mapSrc = Base ? src(Base) : "";
      const setup = Base && Base.prototype._setupPainter ? src(Base.prototype._setupPainter) : "";
      const resize = Base && Base.prototype._resizeCanvas ? src(Base.prototype._resizeCanvas) : "";
      const snippet = (text, needle, span = 220) => { const at = text.indexOf(needle); return at < 0 ? null : text.slice(Math.max(0, at - span), at + span); };
      return {
        version: gl && gl.version,
        rosPower: document.documentElement.dataset.rosPower ?? null,
        mapQuality: document.querySelector("[data-map-quality]")?.getAttribute("data-map-quality") ?? null,
        supportedAttributes: gl && gl.supported && gl.supported.webGLContextAttributes ? { ...gl.supported.webGLContextAttributes } : null,
        contexts: __c.ctx,
        mapOptions: __c.mapOptions,
        projection: m && m.getProjection ? m.getProjection().name : null,
        pitch: m ? m.getPitch() : null,
        zoom: m ? Math.round(m.getZoom() * 100) / 100 : null,
        canvas: canvas ? { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight, ratio: Math.round((canvas.width / canvas.clientWidth) * 100) / 100 } : null,
        devicePixelRatio: window.devicePixelRatio,
        source: {
          mapCtorMentionsPixelRatio: /\\.pixelRatio\\b/.test(mapSrc),
          setPixelRatioMethod: !!(Base && Base.prototype.setPixelRatio),
          mapCtorMentionsPowerPreference: mapSrc.includes("powerPreference"),
          setupPainter: setup.slice(0, 900),
          setupUsesSupportedAttributes: setup.includes("webGLContextAttributes"),
          resizeCanvas: resize.slice(0, 600),
          contextCreateOptions: snippet(mapSrc, "contextCreateOptions"),
        },
      };
    })()`,
  );
}

async function glassOverMap(cdp) {
  return evaluate(
    cdp,
    `(() => {
      const map = document.querySelector(".mapboxgl-canvas") || document.querySelector(".rd-map");
      if (!map) return { error: "sem mapa" };
      const r = map.getBoundingClientRect();
      const out = [];
      for (const el of document.querySelectorAll("body *")) {
        if (el.checkVisibility && !el.checkVisibility()) continue;
        const b = el.getBoundingClientRect();
        if (!b.width || !b.height || b.right <= r.left || b.left >= r.right || b.bottom <= r.top || b.top >= r.bottom) continue;
        for (const pseudo of [null, "::before", "::after"]) {
          const cs = getComputedStyle(el, pseudo);
          const value = cs.backdropFilter || cs.webkitBackdropFilter;
          if (value && value !== "none") out.push(__perf.describe(el) + (pseudo || "") + " => " + value);
        }
      }
      return out;
    })()`,
  );
}

async function idleWindow(browser, cdp) {
  await sleep(settleMs);
  const mark = await evaluate(cdp, "(__perf.markInfinite(), { raf: __perf.raf, renders: __c.renders, now: performance.now() })");
  const before = await metrics(cdp);
  const cpu0 = await browserProcessCpu(browser);
  await startTrace(cdp);
  const started = Date.now();
  await sleep(idleMs);
  const events = await stopTrace(cdp);
  const windowMs = Date.now() - started;
  const cpu1 = await browserProcessCpu(browser);
  const after = await metrics(cdp);
  const end = await evaluate(cdp, "({ raf: __perf.raf, renders: __c.renders, now: performance.now() })");
  const persistent = await evaluate(cdp, "__perf.persistentInfinite()");
  const running = await evaluate(cdp, "__perf.animations().filter((a) => a.play === 'running').map((a) => a.name + ' x' + a.iterations + ' @ ' + a.target).slice(0, 12)");
  const frames = framesDrawn(events);
  const span = (end.now - mark.now) / 1000;
  const cpu = cpuDelta(cpu0, cpu1);
  return {
    windowMs,
    framesPerSec: round1((frames.drawn * 1000) / windowMs),
    mapFramesPerSec: round1((end.renders - mark.renders) / span),
    rafPerSec: round1((end.raf - mark.raf) / span),
    mainPct: round1((((after.TaskDuration ?? 0) - (before.TaskDuration ?? 0)) * 1000 * 100) / windowMs),
    gpuProcessPct: round1(((cpu.GPU ?? 0) * 100) / windowMs),
    rendererProcessPct: round1(((cpu.renderer ?? 0) * 100) / windowMs),
    cpuMs: cpu,
    gpuTrace: gpuWork(events),
    infinitePersistent: persistent,
    runningAtEnd: running,
  };
}

async function drag(cdp, x, y, dx, dy, steps) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + (dx * i) / steps, y: y + (dy * i) / steps, button: "left", buttons: 1 });
    await sleep(16);
  }
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", buttons: 0, clickCount: 1 });
}

async function panWindow(browser, cdp) {
  // Um ponto do mapa que NAO esta sob a doca nem sob controles.
  const spot = await evaluate(
    cdp,
    `(() => {
      const canvas = document.querySelector(".mapboxgl-canvas");
      if (!canvas) return null;
      for (const [fx, fy] of [[0.62, 0.5], [0.7, 0.4], [0.55, 0.6], [0.75, 0.65]]) {
        const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy);
        const hit = document.elementFromPoint(x, y);
        if (hit === canvas || (hit && hit.classList && hit.classList.contains("mapboxgl-canvas-container"))) return { x, y };
      }
      return null;
    })()`,
  );
  if (!spot) return { skipped: "sem ponto livre do mapa" };
  await sleep(1500);
  const mark = await evaluate(cdp, "({ raf: __perf.raf, renders: __c.renders, now: performance.now() })");
  const before = await metrics(cdp);
  const cpu0 = await browserProcessCpu(browser);
  await startTrace(cdp);
  const started = Date.now();
  await drag(cdp, spot.x, spot.y, -360, -120, 60);
  await sleep(200);
  await drag(cdp, spot.x - 360, spot.y - 120, 360, 120, 60);
  await sleep(1500); // inercia e assentamento
  const events = await stopTrace(cdp);
  const windowMs = Date.now() - started;
  const cpu1 = await browserProcessCpu(browser);
  const after = await metrics(cdp);
  const end = await evaluate(cdp, "({ raf: __perf.raf, renders: __c.renders, now: performance.now() })");
  const frames = framesDrawn(events);
  const cpu = cpuDelta(cpu0, cpu1);
  const mapFrames = end.renders - mark.renders;
  return {
    spot,
    windowMs,
    frames: frames.drawn,
    mapFrames,
    framesPerSec: round1((frames.drawn * 1000) / windowMs),
    mainPct: round1((((after.TaskDuration ?? 0) - (before.TaskDuration ?? 0)) * 1000 * 100) / windowMs),
    gpuMs: cpu.GPU ?? 0,
    gpuMsPerMapFrame: mapFrames ? round1((cpu.GPU ?? 0) / mapFrames) : null,
    gpuMsPerFrame: frames.drawn ? round1((cpu.GPU ?? 0) / frames.drawn) : null,
    rendererMs: cpu.renderer ?? 0,
    cpuMs: cpu,
    gpuTrace: gpuWork(events),
  };
}

async function shots(browser, previews, dir) {
  const sharp = (await import("file:///C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/node_modules/.pnpm/sharp@0.35.4_@types+node@24.13.0/node_modules/sharp/lib/index.js")).default;
  mkdirSync(dir, { recursive: true });
  const results = [];
  const grab = async (dpr, perspective, aa, tag) => {
    const { cdp } = await openEntregas(browser, previews[0].url, { mode: "full", forceAntialias: aa, perspective, dpr, reducedMotion: true });
    await sleep(4000);
    // So o canvas do mapa (sem marcadores DOM), lido dentro do evento
    // `render`, antes da troca de buffer.
    const data = await evaluate(cdp, `new Promise((ok) => { const m = __c.maps.at(-1); m.once("render", () => ok(m.getCanvas().toDataURL("image/png"))); m.triggerRepaint(); })`);
    const file = join(dir, `dpr${dpr}-${perspective}-aa-${aa ? "on" : "off"}-${tag}.png`);
    writeFileSync(file, Buffer.from(data.split(",")[1], "base64"));
    await closeTab(cdp);
    return file;
  };
  const diff = async (a, b) => {
    const A = await sharp(a).raw().toBuffer({ resolveWithObject: true });
    const B = await sharp(b).raw().toBuffer({ resolveWithObject: true });
    if (A.info.width !== B.info.width || A.info.height !== B.info.height) return { error: "tamanhos diferentes" };
    let changed = 0, strong = 0, max = 0, sum = 0;
    const px = A.info.width * A.info.height, ch = A.info.channels;
    for (let i = 0; i < px; i++) {
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(A.data[i * ch + c] - B.data[i * ch + c]));
      if (d > 8) changed++;
      if (d > 48) strong++;
      if (d > max) max = d;
      sum += d;
    }
    return { pixels: px, changedPct: round1((changed * 100) / px * 10) / 10, strongPct: round1((strong * 100) / px * 10) / 10, maxDelta: max, meanDelta: Math.round((sum / px) * 100) / 100 };
  };
  for (const dpr of [1, 2]) {
    for (const perspective of ["flat", "tilted"]) {
      const on1 = await grab(dpr, perspective, true, "a");
      const on2 = await grab(dpr, perspective, true, "b");
      const off = await grab(dpr, perspective, false, "a");
      results.push({ dpr, perspective, noiseOnVsOn: await diff(on1, on2), onVsOff: await diff(on1, off), files: [on1, on2, off] });
      console.log(JSON.stringify(results.at(-1)));
    }
  }
  return results;
}

async function main() {
  await takeLock(`c-map ${argv.shots ? "shots" : "medida"} ${process.env.R3C_CHROME_ARGS ?? "gpu"}`);
  const profile = await mkdtemp(join(tmpdir(), "c-map-"));
  const previews = [];
  let browser;
  const report = { when: new Date().toISOString(), chromeArgs: process.env.R3C_CHROME_ARGS ?? "", cpu: argv.cpu ?? "4", arms: arms.map((a) => a.label), modes, runs: [] };
  try {
    for (const arm of arms) {
      const port = await availablePort();
      const preview = await startCompressedPreview(port, arm.dist);
      await waitForHttp(`http://127.0.0.1:${port}/login`, 20_000, "PREVIEW_NOT_READY");
      previews.push({ ...arm, url: `http://127.0.0.1:${port}`, preview });
    }
    browser = await openBrowser(profile);
    report.browser = browser.version.Browser;
    if (argv.shots) {
      report.shots = await shots(browser, previews, resolve(argv.shots));
    } else {
      // Aquece o cache (o painel e o mapbox-gl.js) uma vez por braco.
      for (const p of previews) {
        const { cdp } = await openEntregas(browser, p.url, { mode: "lite" });
        await sleep(2000);
        await closeTab(cdp);
      }
      for (let rep = 0; rep < reps; rep++) {
        for (const mode of modes) {
          for (const p of rep % 2 ? [...previews].reverse() : previews) {
            const { cdp, served, mapState } = await openEntregas(browser, p.url, { mode, leaflet: leafletEngine });
            const run = { arm: p.label, mode, rep, served, mapState };
            try {
              run.verify = await verify(cdp);
              run.glass = await glassOverMap(cdp);
              run.idle = await idleWindow(browser, cdp);
              run.pan = await panWindow(browser, cdp);
            } catch (error) {
              run.error = String(error.stack ?? error);
            }
            report.runs.push(run);
            console.log(
              `${p.label} ${mode} #${rep}: parado ${run.idle?.framesPerSec} q/s (mapa ${run.idle?.mapFramesPerSec}/s, rAF ${run.idle?.rafPerSec}/s, GPU ${run.idle?.gpuProcessPct}%, main ${run.idle?.mainPct}%) | arrasto ${run.pan?.frames} q, mapa ${run.pan?.mapFrames}, GPU ${run.pan?.gpuMs} ms (${run.pan?.gpuMsPerMapFrame} ms/q do mapa) | canvas ${run.verify?.canvas?.ratio}x aa=${run.verify?.contexts?.[0]?.actual?.antialias} pp=${run.verify?.contexts?.[0]?.requested?.powerPreference} proj=${run.verify?.projection} vidro=${run.glass?.length ?? run.glass?.error}${run.error ? " ERRO " + run.error.split("\n")[0] : ""}`,
            );
            writeFileSync(outFile, JSON.stringify(report, null, 2));
            await closeTab(cdp);
          }
        }
      }
    }
  } finally {
    writeFileSync(outFile, JSON.stringify(report, null, 2));
    if (browser) await closeBrowser(browser);
    for (const p of previews) await stopPreview(p.preview).catch(() => {});
    await rm(profile, { recursive: true, force: true }).catch(() => {});
    dropLock();
  }
  console.log(`relatorio: ${outFile}`);
}

await main();
process.exit(0);
