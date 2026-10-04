#!/usr/bin/env node
/**
 * Bancada de desempenho do PAINEL (apps/web) emulando um MacBook Intel Retina.
 *
 * POR QUE ESTA BANCADA EXISTE. O dono abriu o MaWall num Mac Intel e achou
 * "meio travado": demora para abrir, clique/rolagem/troca de tela lentos, a
 * janela engasga ao redimensionar e o Mac inteiro esquenta. Nao ha Mac aqui,
 * entao a medida usa um PROXI declarado: Chrome 1440x900 com
 * deviceScaleFactor 2 (Retina, 4x mais pixels para pintar que o gate) e CPU
 * desacelerada 4x via CDP (um Ryzen 7 5700G a 1/4 fica abaixo de um i5 de
 * MacBook Air 2018-2020 em thread unica). O app e o MESMO bundle de producao
 * (apps/web/dist) servido pelo MESMO preview e com as MESMAS fixtures do gate
 * check-web-browser-quality — importados dele, nunca copiados.
 *
 * Diferencas para o gate, todas de proposito:
 * - SEM prefers-reduced-motion (o gate liga; o Mac do dono nao).
 * - Relogio que ANDA (o gate congela Date; congelado, um relogio de 1 s nunca
 *   re-renderiza e a medida de ocioso mente para menos). Ancora no mesmo
 *   instante do gate, entao as fixtures leem igual.
 * - GPU ligada por padrao (o gate desliga). `--gpu=0` mede em composicao por
 *   software, que e o proxi pessimista de uma GPU integrada fraca.
 *
 * O que NAO mede (precisa do Mac de verdade): GPU Intel Iris/UHD, o
 * WindowServer do macOS, o Electron com backgroundThrottling:false e a
 * janela de verdade sendo arrastada.
 *
 * Uso (de qualquer pasta):
 *   node panel-bench.mjs --label=antes --dist=<pasta dist> --out=antes.json
 *   opcoes: --cpu=4 --idle=10000 --gpu=0 --theme=dark --screens=inicio,pedidos
 *           --tour=0 --interact=0 --trace=0 --explore=1
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const argv = Object.fromEntries(
  process.argv.slice(2).map((entry) => {
    const [key, value = "1"] = entry.replace(/^--/, "").split("=");
    return [key, value];
  }),
);
const repo = resolve(argv.repo ?? "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os");
const dist = resolve(argv.dist ?? join(repo, "apps/web/dist"));
const outFile = resolve(argv.out ?? "panel-bench.json");
const label = argv.label ?? "run";
const cpuRate = Number(argv.cpu ?? 4);
const idleMs = Number(argv.idle ?? 10_000);
const useGpu = argv.gpu !== "0";
const theme = argv.theme ?? "light";
const doTrace = argv.trace !== "0";
const doInteract = argv.interact !== "0";
const doTour = argv.tour !== "0";
const explore = argv.explore === "1";
const screensFilter = argv.screens ? argv.screens.split(",") : null;
// Experimentos A/B sem rebuild: CSS/JS injetados depois que a tela fica pronta.
const experimentCss = argv.css ? (await import("node:fs")).readFileSync(argv.css, "utf8") : "";
const experimentJs = argv.js ? (await import("node:fs")).readFileSync(argv.js, "utf8") : "";
// Producao conectada: o chip do turno fica ESTATICO (ponto verde). No modo de
// auditoria o realtime e desligado e o chip fica em "syncing" com um arco
// girando para sempre — artefato do gate, nao do app no ar. --connected=0 mede
// como o gate ve.
const emulateConnected = argv.connected !== "0";
// O service worker do PWA pre-carrega ~500 arquivos na PRIMEIRA visita e isso
// cai dentro das janelas de ocioso. Fora por padrao; --sw=1 mede com ele.
const allowServiceWorker = argv.sw === "1";
const loadedShift = argv.loaded !== "0";
// Modo de energia do painel (lib/power-mode.js): --power=lite|full grava a
// preferencia do aparelho antes do boot; sem a opcao, o automatico decide (e
// no Windows/headless o automatico e sempre "full").
const powerPreference = argv.power ?? null;
const VIEW = { width: 1440, height: 900, deviceScaleFactor: 2 };

const gate = await import(
  pathToFileURL(join(repo, "scripts/check-web-browser-quality.mjs")).href
);
const {
  startCompressedPreview,
  stopPreview,
  availablePort,
  waitForHttp,
  authenticatedQualityFixtureScript,
  requestJson,
} = gate;

/**
 * As telas que o dono usa. `drawer` e o clique que abre um painel/gaveta na
 * tela (o primeiro seletor que existir), `scroll` a lista que ele rola.
 */
const SCREENS = [
  {
    id: "inicio",
    path: "/app/overview",
    ready: "#ros-overview-title",
    drawer: [".ros-rail-modules"],
  },
  {
    id: "pedidos",
    path: "/app/orders",
    ready: ".orders-center",
    drawer: ["button.order-card"],
  },
  {
    id: "salao",
    path: "/app/floor",
    ready: ".salon-page.ros-floor-v2",
    drawer: [".salon-live-table"],
  },
  {
    id: "mesas",
    path: "/app/tables",
    ready: ".table-directory-page",
    drawer: [".tbl-act.is-primary"],
  },
  {
    id: "cozinha",
    path: "/app/kitchen",
    ready: ".kds-page-stack .kds-controlbar",
    drawer: [".kds-ticket-details-trigger"],
  },
  {
    id: "entregas",
    path: "/app/delivery",
    ready: ".rd-page",
    drawer: ["article.rd-row"],
  },
  {
    id: "loja",
    path: "/app/settings/storefront",
    ready: ".sfx-shell",
    drawer: [".sfx-navi.sfx-tone--aparencia"],
  },
];

// ---------------------------------------------------------------- CDP
class Cdp {
  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error("CDP_TIMEOUT")), 15_000);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        ok();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        fail(new Error("CDP_CONNECT_FAILED"));
      });
    });
    return new Cdp(socket);
  }
  constructor(socket) {
    this.socket = socket;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        if (message.error) request.fail(new Error(`${request.method}: ${message.error.message}`));
        else request.ok(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((ok, fail) => {
      this.pending.set(id, { method, ok, fail });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, listener) {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
    return () => this.listeners.set(method, (this.listeners.get(method) ?? []).filter((l) => l !== listener));
  }
  close() {
    this.socket.close();
  }
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function evaluate(cdp, expression) {
  const response = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `EVAL: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text}`,
    );
  }
  return response.result.value;
}

// ---------------------------------------------------------------- page instrumentation
function instrumentationScript(readySelector) {
  return `(() => {
  const P = globalThis.__perf = {
    raf: 0, rafSites: {}, timeoutFires: 0, intervalFires: 0, timerSites: {},
    fetches: [], sockets: 0, longtasks: [], loafs: [], events: [], lcp: 0,
    ready: null, trackSites: false, resizeListeners: [], resizeObservers: 0, resizeObserverCallbacks: 0,
    intersectionObservers: 0, recording: false, frameTs: [],
  };
  // Relogio que ANDA, ancorado no mesmo instante do gate.
  const anchor = Date.parse("2026-07-14T12:00:00.000Z");
  const startPerf = performance.now();
  const NativeDate = Date;
  const nowValue = () => anchor + (performance.now() - startPerf);
  class FlowDate extends NativeDate {
    constructor(...args) { super(...(args.length === 0 ? [nowValue()] : args)); }
    static now() { return Math.floor(nowValue()); }
  }
  Object.setPrototypeOf(FlowDate, NativeDate);
  globalThis.Date = FlowDate;
  const bump = (bag, key) => { bag[key] = (bag[key] || 0) + 1; };
  const site = () => {
    const lines = (new Error().stack || "").split("\\n").slice(1);
    const frame = lines.find((line) => !line.includes("__perfinstr")) || "?";
    return frame.trim().replace(/^at /, "").replace(location.origin, "").slice(0, 160);
  };
  const nativeRaf = globalThis.requestAnimationFrame.bind(globalThis);
  P.nativeRaf = nativeRaf;
  globalThis.requestAnimationFrame = function (callback) {
    const where = P.trackSites ? site() : null;
    return nativeRaf((stamp) => {
      P.raf++;
      if (where) bump(P.rafSites, where);
      return callback(stamp);
    });
  };
  const nativeTimeout = globalThis.setTimeout.bind(globalThis);
  const nativeInterval = globalThis.setInterval.bind(globalThis);
  globalThis.setTimeout = function (fn, delay, ...rest) {
    if (typeof fn !== "function") return nativeTimeout(fn, delay, ...rest);
    const where = P.trackSites ? site() : null;
    return nativeTimeout(function (...args) {
      P.timeoutFires++;
      if (where) bump(P.timerSites, "T" + (delay | 0) + " " + where);
      return fn.apply(this, args);
    }, delay, ...rest);
  };
  globalThis.setInterval = function (fn, delay, ...rest) {
    if (typeof fn !== "function") return nativeInterval(fn, delay, ...rest);
    const where = site();
    return nativeInterval(function (...args) {
      P.intervalFires++;
      if (P.trackSites) bump(P.timerSites, "I" + (delay | 0) + " " + where);
      return fn.apply(this, args);
    }, delay, ...rest);
  };
  const nativeAdd = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (type === "resize" && this === globalThis) P.resizeListeners.push(site());
    return nativeAdd.call(this, type, listener, options);
  };
  if (globalThis.ResizeObserver) {
    const NativeRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class extends NativeRO {
      constructor(callback) {
        P.resizeObservers++;
        super((entries, observer) => { P.resizeObserverCallbacks++; return callback(entries, observer); });
      }
    };
  }
  if (globalThis.IntersectionObserver) {
    const NativeIO = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class extends NativeIO {
      constructor(callback, options) { P.intersectionObservers++; super(callback, options); }
    };
  }
  if (globalThis.WebSocket) {
    const NativeWS = globalThis.WebSocket;
    globalThis.WebSocket = class extends NativeWS {
      constructor(...args) { P.sockets++; super(...args); }
    };
  }
  const observe = (type, options, sink) => {
    try {
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) sink(entry); })
        .observe({ type, buffered: true, ...options });
    } catch {}
  };
  observe("longtask", {}, (entry) => P.longtasks.push({ t: Math.round(entry.startTime), d: Math.round(entry.duration) }));
  observe("long-animation-frame", {}, (entry) => P.loafs.push({
    t: Math.round(entry.startTime), d: Math.round(entry.duration), b: Math.round(entry.blockingDuration || 0),
    render: entry.renderStart ? Math.round(entry.startTime + entry.duration - entry.renderStart) : 0,
    styleLayout: entry.styleAndLayoutStart ? Math.round(entry.startTime + entry.duration - entry.styleAndLayoutStart) : 0,
    scripts: (entry.scripts || []).slice(0, 6).map((s) => ({
      d: Math.round(s.duration), invoker: String(s.invoker || "").slice(0, 80), type: s.invokerType,
      src: String(s.sourceURL || "").split("/").pop() + ":" + s.sourceCharPosition, fn: s.sourceFunctionName,
    })),
  }));
  observe("event", { durationThreshold: 16 }, (entry) => P.events.push({
    t: Math.round(entry.startTime), d: Math.round(entry.duration), n: entry.name, id: entry.interactionId || 0,
    delay: Math.round(entry.processingStart - entry.startTime), proc: Math.round(entry.processingEnd - entry.processingStart),
  }));
  observe("largest-contentful-paint", {}, (entry) => { P.lcp = Math.round(entry.startTime); });
  const readySelector = ${JSON.stringify(readySelector)};
  if (readySelector) {
    const check = () => {
      if (P.ready === null && document.querySelector(readySelector)) {
        P.ready = Math.round(performance.now());
        mo.disconnect();
      }
    };
    const mo = new MutationObserver(check);
    mo.observe(document, { childList: true, subtree: true });
  }
  P.waitFor = (selector, timeout = 20000) => new Promise((ok) => {
    const t0 = performance.now();
    const tick = () => {
      if (document.querySelector(selector)) return ok(Math.round(performance.now() - t0));
      if (performance.now() - t0 > timeout) return ok(-1);
      nativeTimeout(tick, 16);
    };
    tick();
  });
  P.startFrames = () => {
    P.frameTs = [];
    P.recording = true;
    const loop = (stamp) => { if (!P.recording) return; P.frameTs.push(stamp); nativeRaf(loop); };
    nativeRaf(loop);
  };
  P.stopFrames = () => {
    P.recording = false;
    const deltas = [];
    for (let i = 1; i < P.frameTs.length; i++) deltas.push(P.frameTs[i] - P.frameTs[i - 1]);
    return deltas;
  };
  P.describe = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
    (el.classList && el.classList.length ? "." + [...el.classList].slice(0, 3).join(".") : "");
  P.animations = () => {
    const vw = innerWidth, vh = innerHeight;
    return document.getAnimations().map((animation) => {
      const effect = animation.effect;
      const target = effect && effect.target;
      const timing = (effect && effect.getComputedTiming && effect.getComputedTiming()) || {};
      let props = [];
      try {
        props = [...new Set(effect.getKeyframes().flatMap((frame) => Object.keys(frame)
          .filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key))))];
      } catch {}
      let rect = null, visible = false;
      if (target instanceof Element) {
        const r = target.getBoundingClientRect();
        rect = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
        visible = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw &&
          (target.checkVisibility ? target.checkVisibility({ visibilityProperty: true }) : true);
      }
      return {
        kind: animation.constructor.name,
        name: animation.animationName || animation.transitionProperty || animation.id || "",
        play: animation.playState,
        iterations: timing.iterations === Infinity ? "inf" : timing.iterations,
        duration: typeof timing.duration === "number" ? Math.round(timing.duration) : timing.duration,
        props,
        target: target instanceof Element ? P.describe(target) : String(target),
        pseudo: (effect && effect.pseudoElement) || null,
        rect, visible,
      };
    });
  };
  P.styleScan = () => {
    const vw = innerWidth, vh = innerHeight, viewportArea = vw * vh;
    const out = { backdrop: [], filter: [], bigShadow: [], willChange: [], fixedOrSticky: 0, elements: 0, contained: 0 };
    for (const el of document.querySelectorAll("*")) {
      out.elements++;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      const inViewport = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
      const pick = () => ({ el: P.describe(el), area: Math.round(area), vp: Number((area / viewportArea).toFixed(3)), inViewport, pos: cs.position });
      if (cs.backdropFilter && cs.backdropFilter !== "none") out.backdrop.push({ ...pick(), v: cs.backdropFilter });
      if (cs.filter && cs.filter !== "none") out.filter.push({ ...pick(), v: cs.filter.slice(0, 80) });
      if (cs.boxShadow && cs.boxShadow !== "none") {
        const blurs = [...cs.boxShadow.matchAll(/(-?\\d+(?:\\.\\d+)?)px\\s+(-?\\d+(?:\\.\\d+)?)px\\s+(\\d+(?:\\.\\d+)?)px/g)].map((m) => Number(m[3]));
        const maxBlur = Math.max(0, ...blurs);
        if (maxBlur >= 24 && area >= 40000) out.bigShadow.push({ ...pick(), blur: maxBlur });
      }
      if (cs.willChange && cs.willChange !== "auto") out.willChange.push({ ...pick(), v: cs.willChange });
      if (cs.position === "fixed" || cs.position === "sticky") out.fixedOrSticky++;
      if (cs.contain && cs.contain !== "none") out.contained++;
    }
    return out;
  };
  P.setHidden = (hidden) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
    globalThis.dispatchEvent(new Event(hidden ? "blur" : "focus"));
  };
  P.snapshot = () => ({
    raf: P.raf, timeoutFires: P.timeoutFires, intervalFires: P.intervalFires,
    fetches: P.fetches.length, longtasks: P.longtasks.length, loafs: P.loafs.length, events: P.events.length,
    resizeObserverCallbacks: P.resizeObserverCallbacks, now: performance.now(),
  });
})();
//# sourceURL=__perfinstr.js`;
}

function fetchCounterScript() {
  return `(() => {
  const P = globalThis.__perf;
  const fixtureFetch = globalThis.fetch;
  globalThis.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      P.fetches.push({ t: Math.round(performance.now()), u: String(url).replace(location.origin, "").split("?")[0], m: (init && init.method) || "GET" });
    } catch {}
    return fixtureFetch.apply(this, arguments);
  };
})();
//# sourceURL=__perfinstr-fetch.js`;
}

/**
 * TURNO CHEIO (--loaded=1, padrao). A fixture do gate tem ZERO pedidos e ZERO
 * comandas na cozinha — a tela de Pedidos e o KDS ficam vazios, e uma tela
 * vazia nao mostra o custo de quem trabalha num turno real. Esta camada
 * responde /api/orders e /api/kitchen/tickets com 24 pedidos (iFood, loja e
 * casa; alguns atrasados), montados no relogio que anda. So leitura: escrita
 * continua indo para a fixture do gate.
 */
function loadedShiftScript() {
  return `(() => {
  const previous = globalThis.fetch;
  const products = [
    ["quality-product-1", "Risoto de cogumelos", 4890],
    ["quality-product-2", "Peixe grelhado", 5690],
    ["quality-product-3", "Limonada da casa", 1490],
    ["quality-product-4", "Tiramisu", 2290],
  ];
  const station = { id: "quality-station-main", tenantId: "quality-tenant", branchId: "quality-branch", name: "Cozinha principal", type: "KITCHEN", isActive: true, sortOrder: 0, createdAt: "2026-07-01T12:00:00.000Z", updatedAt: "2026-07-01T12:00:00.000Z" };
  const statuses = ["SENT", "IN_PREPARATION", "IN_PREPARATION", "PARTIALLY_READY", "READY", "SENT"];
  const origins = ["IFOOD", "PUBLIC_LINK", "INTERNAL"];
  let cache = null;
  const build = () => {
    if (cache) return cache;
    const now = Date.now();
    const orders = [];
    const tickets = [];
    for (let i = 0; i < 24; i++) {
      const id = "bench-order-" + i;
      const created = new Date(now - (2 + i * 3) * 60000).toISOString();
      const status = statuses[i % statuses.length];
      const origin = origins[i % origins.length];
      const itemStatus = status === "READY" ? "READY" : status === "SENT" ? "SENT" : "IN_PREPARATION";
      const items = [0, 1].map((k) => {
        const p = products[(i + k) % products.length];
        const quantity = 1 + (k % 2);
        return {
          id: id + "-item-" + k, tenantId: "quality-tenant", branchId: "quality-branch", orderId: id,
          productId: p[0], quantity, unitPriceCents: p[2], totalCents: p[2] * quantity, status: itemStatus,
          notes: k === 1 && i % 4 === 0 ? "sem cebola" : null, sentAt: created, createdAt: created, updatedAt: created,
          product: { id: p[0], name: p[1], priceCents: p[2], kitchenStationId: station.id, preparationTimeMinutes: 15 },
          modifiers: [],
        };
      });
      const totalCents = items.reduce((sum, item) => sum + item.totalCents, 0);
      const order = {
        id, tenantId: "quality-tenant", branchId: "quality-branch", tableSessionId: null,
        channel: origin === "INTERNAL" ? "COUNTER" : "DELIVERY", origin, originRef: origin === "IFOOD" ? "ifood-" + i : null,
        code: "B" + String(100 + i), customerName: "Cliente " + (i + 1), subtotalCents: totalCents, totalCents,
        status, sentAt: created, createdAt: created, updatedAt: created, items, kitchenTickets: [],
      };
      orders.push(order);
      if (status !== "READY") {
        const ticketId = "bench-ticket-" + i;
        tickets.push({
          id: ticketId, tenantId: "quality-tenant", branchId: "quality-branch", orderId: id, kitchenStationId: station.id,
          status: status === "SENT" ? "OPEN" : "IN_PREPARATION", priority: 0,
          startedAt: status === "SENT" ? null : created, readyAt: null, deliveredAt: null, createdAt: created, updatedAt: created,
          kitchenStation: station, order: { ...order, items: undefined },
          items: items.map((item) => ({ id: ticketId + "-" + item.id, kitchenTicketId: ticketId, orderItemId: item.id, status: item.status, orderItem: item })),
        });
      }
    }
    cache = { orders, tickets };
    return cache;
  };
  const json = (payload) => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }));
  globalThis.fetch = function (input, init) {
    try {
      const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, location.origin);
      const path = url.pathname.slice(url.pathname.startsWith("/api/") ? 4 : 0);
      if (method === "GET" && !url.searchParams.has("connectionPublicId")) {
        if (path === "/orders") {
          const { orders } = build();
          if (url.searchParams.get("pagination") === "cursor") {
            return json({ items: orders, nextCursor: null, hasMore: false, asOf: new Date().toISOString() });
          }
          return json({ data: orders, total: orders.length, page: 1, limit: 50 });
        }
        if (path === "/kitchen/tickets") return json(build().tickets);
        if (path === "/kitchen-stations") return json([station]);
      }
    } catch {}
    return previous.apply(this, arguments);
  };
})();
//# sourceURL=__perfinstr-loaded.js`;
}

// ---------------------------------------------------------------- trace
async function startTrace(cdp) {
  await cdp.send("Tracing.start", {
    transferMode: "ReturnAsStream",
    traceConfig: {
      recordMode: "recordAsMuchAsPossible",
      includedCategories: [
        "devtools.timeline",
        "disabled-by-default-devtools.timeline",
        "disabled-by-default-devtools.timeline.frame",
        "toplevel",
        "blink",
        "cc",
        "viz",
        "gpu",
        "benchmark",
        "v8.execute",
        "__metadata",
      ],
    },
  });
}

async function stopTrace(cdp) {
  const done = new Promise((ok) => {
    const off = cdp.on("Tracing.tracingComplete", (params) => {
      off();
      ok(params);
    });
  });
  await cdp.send("Tracing.end");
  const { stream } = await done;
  let data = "";
  for (;;) {
    const chunk = await cdp.send("IO.read", { handle: stream, size: 4 * 1024 * 1024 });
    data += chunk.base64Encoded ? Buffer.from(chunk.data, "base64").toString("utf8") : chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send("IO.close", { handle: stream });
  const parsed = JSON.parse(data);
  return Array.isArray(parsed) ? parsed : parsed.traceEvents;
}

const TRACE_NAMES = [
  "UpdateLayoutTree",
  "Layout",
  "PrePaint",
  "Paint",
  "PaintImage",
  "Layerize",
  "Commit",
  "UpdateLayer",
  "RasterTask",
  "ImageDecodeTask",
  "FunctionCall",
  "TimerFire",
  "FireAnimationFrame",
  "EventDispatch",
  "v8.callFunction",
  "ProxyMain::BeginMainFrame",
  "Animation",
  "ScheduleStyleRecalculation",
  "HitTest",
  "IntersectionObserverController::computeIntersections",
  "ResizeObserverController::DeliverObservations",
];

function summarizeTrace(events, windowMs) {
  const threadName = new Map();
  const processName = new Map();
  for (const event of events) {
    if (event.ph !== "M") continue;
    if (event.name === "thread_name") threadName.set(`${event.pid}:${event.tid}`, event.args?.name);
    if (event.name === "process_name") processName.set(event.pid, event.args?.name);
  }
  // O renderer da aba e o que tem mais eventos no CrRendererMain.
  const mainCounts = new Map();
  for (const event of events) {
    if (threadName.get(`${event.pid}:${event.tid}`) === "CrRendererMain") {
      mainCounts.set(event.pid, (mainCounts.get(event.pid) ?? 0) + 1);
    }
  }
  const rendererPid = [...mainCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const threads = new Map();
  for (const event of events) {
    if (event.ph !== "X" || typeof event.dur !== "number") continue;
    const tname = threadName.get(`${event.pid}:${event.tid}`) ?? `tid${event.tid}`;
    const pname = processName.get(event.pid) ?? `pid${event.pid}`;
    let group;
    if (event.pid === rendererPid) {
      if (tname === "CrRendererMain") group = "renderer.main";
      else if (tname === "Compositor") group = "renderer.compositor";
      else if (/TileWorker|Raster/i.test(tname)) group = "renderer.raster";
      else group = `renderer.${tname}`;
    } else if (/GPU/i.test(pname)) {
      if (tname === "CrGpuMain") group = "gpu.main";
      else if (/Viz/i.test(tname)) group = "gpu.viz";
      else group = `gpu.${tname}`;
    } else if (/Browser/i.test(pname)) {
      group = tname === "CrBrowserMain" ? "browser.main" : `browser.${tname}`;
    } else {
      continue;
    }
    let bucket = threads.get(group);
    if (!bucket) {
      bucket = { intervals: [], names: {} };
      threads.set(group, bucket);
    }
    bucket.intervals.push([event.ts, event.ts + event.dur]);
    if (TRACE_NAMES.includes(event.name) || /DrawAndSwap|DrawFrame|SubmitCompositorFrame|BeginFrame$/i.test(event.name)) {
      const entry = (bucket.names[event.name] ??= { count: 0, ms: 0 });
      entry.count++;
      entry.ms += event.dur / 1000;
    }
  }
  const summary = {};
  for (const [group, bucket] of threads) {
    bucket.intervals.sort((a, b) => a[0] - b[0]);
    let busy = 0;
    let currentStart = null;
    let currentEnd = null;
    for (const [start, end] of bucket.intervals) {
      if (currentEnd === null || start > currentEnd) {
        if (currentEnd !== null) busy += currentEnd - currentStart;
        currentStart = start;
        currentEnd = end;
      } else if (end > currentEnd) currentEnd = end;
    }
    if (currentEnd !== null) busy += currentEnd - currentStart;
    const names = {};
    for (const [name, value] of Object.entries(bucket.names)) {
      names[name] = { count: value.count, ms: Math.round(value.ms * 10) / 10 };
    }
    summary[group] = {
      busyMs: Math.round(busy / 1000),
      busyPct: Number(((busy / 1000 / windowMs) * 100).toFixed(1)),
      names,
    };
  }
  return summary;
}

// ---------------------------------------------------------------- helpers
async function metrics(cdp) {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

function metricDelta(before, after, windowMs) {
  const d = (name) => (after[name] ?? 0) - (before[name] ?? 0);
  return {
    taskMs: Math.round(d("TaskDuration") * 1000),
    taskBusyPct: Number(((d("TaskDuration") * 1000 * 100) / windowMs).toFixed(1)),
    scriptMs: Math.round(d("ScriptDuration") * 1000),
    layoutMs: Math.round(d("LayoutDuration") * 1000),
    styleMs: Math.round(d("RecalcStyleDuration") * 1000),
    layoutCount: d("LayoutCount"),
    styleCount: d("RecalcStyleCount"),
    mainThreadCpuMs: Math.round(d("ThreadTime") * 1000),
    rendererProcessCpuMs: Math.round(d("ProcessTime") * 1000),
  };
}

async function processCpu(browserCdp) {
  try {
    const { processInfo } = await browserCdp.send("SystemInfo.getProcessInfo");
    const byType = {};
    for (const info of processInfo) byType[info.type] = (byType[info.type] ?? 0) + info.cpuTime;
    return byType;
  } catch (error) {
    return { error: String(error.message ?? error) };
  }
}

function processDelta(before, after, windowMs) {
  const out = {};
  for (const key of Object.keys(after)) {
    if (typeof after[key] !== "number") continue;
    const ms = (after[key] - (before[key] ?? 0)) * 1000;
    out[key] = { cpuMs: Math.round(ms), pctOfOneCore: Number(((ms / windowMs) * 100).toFixed(1)) };
  }
  return out;
}

function frameStats(deltas) {
  if (!deltas.length) return { frames: 0 };
  const sorted = [...deltas].sort((a, b) => a - b);
  const p = (q) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 10) / 10;
  let dropped = 0;
  for (const delta of deltas) dropped += Math.max(0, Math.round(delta / 16.67) - 1);
  const total = deltas.length + dropped;
  return {
    frames: deltas.length,
    dropped,
    droppedPct: Number(((dropped / total) * 100).toFixed(1)),
    p50: p(0.5),
    p95: p(0.95),
    max: Math.round(sorted.at(-1)),
  };
}

function countBy(list, key) {
  const out = {};
  for (const item of list) out[item[key]] = (out[item[key]] ?? 0) + 1;
  return out;
}

function summarizeAnimations(list) {
  const running = list.filter((a) => a.play === "running");
  const infinite = running.filter((a) => a.iterations === "inf");
  const compositorOnly = (a) => a.props.length > 0 && a.props.every((p) => ["transform", "opacity", "translate", "scale", "rotate"].includes(p));
  const groups = {};
  for (const a of infinite) {
    const key = `${a.name} @ ${a.target}${a.pseudo ?? ""}`;
    const g = (groups[key] ??= { count: 0, visible: 0, props: a.props.join(","), composited: compositorOnly(a), duration: a.duration });
    g.count++;
    if (a.visible) g.visible++;
  }
  return {
    total: list.length,
    running: running.length,
    infinite: infinite.length,
    infiniteVisible: infinite.filter((a) => a.visible).length,
    infiniteHidden: infinite.filter((a) => !a.visible).length,
    infiniteMainThread: infinite.filter((a) => !compositorOnly(a)).length,
    groups,
  };
}

async function clickAt(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function locate(cdp, selectors) {
  return evaluate(
    cdp,
    `(() => {
      for (const selector of ${JSON.stringify(selectors)}) {
        for (const el of document.querySelectorAll(selector)) {
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!hit || !(el === hit || el.contains(hit))) continue;
          return { selector, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), el: __perf.describe(el), text: (el.textContent || "").trim().slice(0, 60) };
        }
      }
      return null;
    })()`,
  );
}

async function interactionWindow(cdp, run) {
  const mark = await evaluate(cdp, "__perf.snapshot()");
  const before = await metrics(cdp);
  const started = Date.now();
  const extra = await run();
  await sleep(1200);
  const after = await metrics(cdp);
  const data = await evaluate(
    cdp,
    `(() => {
      const since = ${mark.now};
      const events = __perf.events.filter((e) => e.t >= since);
      const byInteraction = {};
      for (const e of events) if (e.id) byInteraction[e.id] = Math.max(byInteraction[e.id] || 0, e.d);
      const longtasks = __perf.longtasks.filter((e) => e.t >= since);
      const loafs = __perf.loafs.filter((e) => e.t >= since);
      return {
        inpLikeMs: Math.max(0, ...Object.values(byInteraction)),
        events: events.slice(0, 12),
        longtaskCount: longtasks.length,
        longtaskMaxMs: Math.max(0, ...longtasks.map((e) => e.d)),
        longtaskTotalMs: longtasks.reduce((s, e) => s + e.d, 0),
        tbtMs: longtasks.reduce((s, e) => s + Math.max(0, e.d - 50), 0),
        loafCount: loafs.length,
        loafTop: loafs.sort((a, b) => b.d - a.d).slice(0, 3),
      };
    })()`,
  );
  return { wallMs: Date.now() - started, ...metricDelta(before, after, Date.now() - started), ...data, ...extra };
}

// ---------------------------------------------------------------- screen bench
async function prepareTarget(browserHttpUrl, readySelector, power = powerPreference) {
  const target = await requestJson(`${browserHttpUrl}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" });
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  cdp.targetId = target.id;
  await Promise.all([
    cdp.send("Page.enable"),
    cdp.send("Runtime.enable"),
    cdp.send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => cdp.send("Performance.enable")),
    cdp.send("Network.enable"),
  ]);
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.setBlockedURLs", {
    urls: ["*kaspersky-labs.com*", "*kis.v2.scr*", ...(allowServiceWorker ? [] : ["*/sw.js", "*/registerSW.js"])],
  });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-reduced-motion", value: "no-preference" },
      { name: "prefers-color-scheme", value: theme },
    ],
  });
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: VIEW.width,
    height: VIEW.height,
    deviceScaleFactor: VIEW.deviceScaleFactor,
    mobile: false,
    screenWidth: VIEW.width,
    screenHeight: VIEW.height,
  });
  if (cpuRate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  // --power=mac-intel | mac-arm: o painel se ve num Mac (navigator.platform
  // "MacIntel" e dicas de cliente macOS + arquitetura). E o caminho de
  // deteccao de verdade, ponta a ponta — o main so baixa o modulo do modo
  // leve no Mac. lite/full gravam a preferencia do aparelho.
  if (power === "mac-intel" || power === "mac-arm") {
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36",
      platform: "MacIntel",
      userAgentMetadata: {
        brands: [{ brand: "Chromium", version: "154" }],
        fullVersion: "154.0.0.0",
        platform: "macOS",
        platformVersion: "13.6.0",
        architecture: power === "mac-intel" ? "x86" : "arm",
        model: "",
        mobile: false,
        bitness: "64",
      },
    });
  }
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: instrumentationScript(readySelector) });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `try {
      localStorage.setItem("ros-theme", ${JSON.stringify(theme)});
      sessionStorage.setItem("ros-quality-audit", "realtime-off");
      sessionStorage.setItem("ros-quality-storefront", "ready");
      ${power === "lite" || power === "full" ? `localStorage.setItem("ros-power", ${JSON.stringify(power)});` : ""}
    } catch {}`,
  });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: authenticatedQualityFixtureScript() });
  if (loadedShift) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: loadedShiftScript() });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: fetchCounterScript() });
  return cdp;
}

async function closeTarget(browserHttpUrl, cdp) {
  try {
    cdp.close();
  } catch {}
  try {
    await fetch(`${browserHttpUrl}/json/close/${cdp.targetId}`);
  } catch {}
}

async function waitReady(cdp, timeoutMs = 45_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ready = await evaluate(cdp, "globalThis.__perf ? __perf.ready : null").catch(() => null);
    if (ready !== null && ready !== undefined) return ready;
    await sleep(100);
  }
  return null;
}

async function waitQuiet(cdp, quietMs = 1500, maxMs = 15_000) {
  const started = Date.now();
  for (;;) {
    const last = await evaluate(cdp, "(() => { const f = __perf.fetches; return { n: f.length, last: f.length ? f[f.length - 1].t : 0, now: performance.now() }; })()");
    if (last.now - last.last >= quietMs) return;
    if (Date.now() - started > maxMs) return;
    await sleep(250);
  }
}

async function idleWindow(cdp, browserCdp, { trace, hidden = false } = {}) {
  if (hidden) await evaluate(cdp, "__perf.setHidden(true)");
  await evaluate(cdp, "(__perf.trackSites = true, __perf.rafSites = {}, __perf.timerSites = {}, 0)");
  const mark = await evaluate(cdp, "__perf.snapshot()");
  const before = await metrics(cdp);
  const cpuBefore = await processCpu(browserCdp);
  if (trace) await startTrace(cdp);
  const started = Date.now();
  await sleep(idleMs);
  const traceEvents = trace ? await stopTrace(cdp) : null;
  const windowMs = Date.now() - started;
  const after = await metrics(cdp);
  const cpuAfter = await processCpu(browserCdp);
  const counters = await evaluate(
    cdp,
    `(() => {
      const m = ${JSON.stringify(mark)};
      const now = __perf.snapshot();
      const top = (bag) => Object.entries(bag).sort((a, b) => b[1] - a[1]).slice(0, 8);
      const fetches = __perf.fetches.filter((f) => f.t >= m.now);
      const byUrl = {};
      for (const f of fetches) byUrl[f.m + " " + f.u] = (byUrl[f.m + " " + f.u] || 0) + 1;
      const loafs = __perf.loafs.filter((e) => e.t >= m.now);
      return {
        rafPerSec: Number(((now.raf - m.raf) / ((now.now - m.now) / 1000)).toFixed(1)),
        timeoutFires: now.timeoutFires - m.timeoutFires,
        intervalFires: now.intervalFires - m.intervalFires,
        fetches: fetches.length,
        fetchByUrl: byUrl,
        longtasks: now.longtasks - m.longtasks,
        loafs: loafs.length,
        loafTop: loafs.sort((a, b) => b.d - a.d).slice(0, 3),
        resizeObserverCallbacks: now.resizeObserverCallbacks - m.resizeObserverCallbacks,
        rafSites: top(__perf.rafSites),
        timerSites: top(__perf.timerSites),
      };
    })()`,
  );
  await evaluate(cdp, "(__perf.trackSites = false, 0)");
  const animations = await evaluate(cdp, "__perf.animations()");
  // CPU de PROCESSO sem desaceleracao e sem trace: o desacelerador do CDP gira
  // uma thread propria e o trace tem custo, os dois inflam o numero.
  let processesUnthrottled = null;
  if (!hidden) {
    if (cpuRate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const cpu0 = await processCpu(browserCdp);
    const t0 = Date.now();
    await sleep(Math.min(idleMs, 6000));
    processesUnthrottled = processDelta(cpu0, await processCpu(browserCdp), Date.now() - t0);
    if (cpuRate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  }
  if (hidden) await evaluate(cdp, "__perf.setHidden(false)");
  const traceSummary = traceEvents ? summarizeTrace(traceEvents, windowMs) : null;
  const perSec = (group, name) => {
    const entry = traceSummary?.[group]?.names?.[name];
    return entry ? Number(((entry.count * 1000) / windowMs).toFixed(1)) : 0;
  };
  return {
    windowMs,
    framesDrawnPerSec: perSec("gpu.viz", "Display::DrawAndSwap"),
    mainFramesPerSec: perSec("renderer.main", "ProxyMain::BeginMainFrame"),
    processesUnthrottled,
    ...metricDelta(before, after, windowMs),
    processes: processDelta(cpuBefore, cpuAfter, windowMs),
    ...counters,
    animations: summarizeAnimations(animations),
    ...(argv["dump-animations"] ? { animationList: animations } : {}),
    trace: traceSummary,
  };
}

async function layerSnapshot(cdp) {
  try {
    const got = new Promise((ok) => {
      const off = cdp.on("LayerTree.layerTreeDidChange", (params) => {
        if (!params.layers) return;
        off();
        ok(params.layers);
      });
      setTimeout(() => ok(null), 4000);
    });
    await cdp.send("LayerTree.enable");
    // Um quadro novo garante o evento mesmo numa tela parada.
    await evaluate(cdp, "new Promise((ok) => __perf.nativeRaf(() => __perf.nativeRaf(ok)))");
    const layers = await got;
    await cdp.send("LayerTree.disable");
    if (!layers) return null;
    const drawn = layers.filter((l) => l.drawsContent);
    const area = drawn.reduce((s, l) => s + l.width * l.height, 0);
    return {
      layers: layers.length,
      drawingLayers: drawn.length,
      drawnAreaViewports: Number((area / (VIEW.width * VIEW.height)).toFixed(2)),
    };
  } catch (error) {
    return { error: String(error.message ?? error) };
  }
}

async function scrollBench(cdp) {
  const target = await evaluate(
    cdp,
    `(() => {
      let best = null;
      for (const el of document.querySelectorAll("*")) {
        if (el.closest(".ros-rail, .ros-flyout")) continue;
        const cs = getComputedStyle(el);
        if (!/(auto|scroll)/.test(cs.overflowY)) continue;
        const room = el.scrollHeight - el.clientHeight;
        if (room < 120) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 200 || r.height < 150 || r.bottom <= 0 || r.top >= innerHeight) continue;
        const score = r.width * Math.min(r.height, innerHeight);
        if (!best || score > best.score) best = { el, score, room, r };
      }
      const doc = document.scrollingElement;
      const docRoom = doc.scrollHeight - doc.clientHeight;
      if ((!best || best.score < innerWidth * innerHeight * 0.25) && docRoom > 120) {
        return { selector: "document", room: docRoom, x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) };
      }
      if (!best) return null;
      const r = best.r;
      const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
      return { selector: __perf.describe(best.el), room: best.room, x: Math.round(r.left + r.width / 2), y: Math.round((top + bottom) / 2) };
    })()`,
  );
  if (!target) return { skipped: "nenhuma lista rolavel" };
  const distance = Math.min(1600, target.room);
  const result = await interactionWindow(cdp, async () => {
    await evaluate(cdp, "__perf.startFrames()");
    await cdp.send("Input.synthesizeScrollGesture", {
      x: target.x,
      y: target.y,
      yDistance: -distance,
      speed: 1200,
      gestureSourceType: "mouse",
      repeatCount: 0,
    });
    await cdp.send("Input.synthesizeScrollGesture", {
      x: target.x,
      y: target.y,
      yDistance: distance,
      speed: 1200,
      gestureSourceType: "mouse",
    });
    const deltas = await evaluate(cdp, "__perf.stopFrames()");
    return { target, distance, framesDuringScroll: frameStats(deltas) };
  });
  return result;
}

async function drawerBench(cdp, screen) {
  if (!screen.drawer) return { skipped: "sem seletor" };
  const spot = await locate(cdp, screen.drawer);
  if (!spot) return { skipped: "nenhum alvo visivel", tried: screen.drawer };
  const result = await interactionWindow(cdp, async () => {
    await evaluate(cdp, "__perf.startFrames()");
    await clickAt(cdp, spot.x, spot.y);
    await sleep(900);
    const deltas = await evaluate(cdp, "__perf.stopFrames()");
    return { spot, framesAfterClick: frameStats(deltas) };
  });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(600);
  return result;
}

async function resizeBench(cdp) {
  // Arrasto de borda: 1440 -> 1100 -> 1440 em 24 passos de ~16 ms, como o
  // setBounds que o Electron manda a cada evento de resize da janela.
  const widths = [];
  for (let i = 0; i <= 24; i++) widths.push(Math.round(1440 - 340 * Math.sin((Math.PI * i) / 24)));
  const result = await interactionWindow(cdp, async () => {
    await evaluate(cdp, "__perf.startFrames()");
    for (const width of widths) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: VIEW.height,
        deviceScaleFactor: VIEW.deviceScaleFactor,
        mobile: false,
        screenWidth: VIEW.width,
        screenHeight: VIEW.height,
      });
      await sleep(16);
    }
    await sleep(300);
    const deltas = await evaluate(cdp, "__perf.stopFrames()");
    return { steps: widths.length, framesDuringResize: frameStats(deltas) };
  });
  return result;
}

async function exploreScreen(cdp) {
  return evaluate(
    cdp,
    `(() => {
      const main = document.querySelector("main") || document.body;
      const out = [];
      for (const el of main.querySelectorAll("button, a[href], [role=button], [tabindex='0']")) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.top >= innerHeight || r.bottom <= 0) continue;
        out.push({ el: __perf.describe(el), parent: el.parentElement ? __perf.describe(el.parentElement) : "", text: (el.textContent || "").trim().slice(0, 40), data: [...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => a.name + "=" + a.value.slice(0, 30)).join(" ") });
        if (out.length >= 60) break;
      }
      return out;
    })()`,
  );
}

async function benchScreen(browserHttpUrl, browserCdp, previewUrl, screen, power, armLabel = label) {
  const cdp = await prepareTarget(browserHttpUrl, screen.ready, power);
  const result = { id: screen.id, path: screen.path };
  try {
    const navStarted = Date.now();
    await cdp.send("Page.navigate", { url: `${previewUrl}${screen.path}` });
    const readyMs = await waitReady(cdp);
    result.load = { readyMs, wallMs: Date.now() - navStarted };
    if (readyMs !== null && (experimentCss || experimentJs || emulateConnected)) {
      await evaluate(cdp, `(() => {
        const style = document.createElement("style");
        style.dataset.benchExperiment = "1";
        style.textContent = ${JSON.stringify((emulateConnected ? ".lsc-dot-wrap::before{animation:none!important;opacity:0!important} " : "") + experimentCss)};
        document.head.appendChild(style);
        ${experimentJs}
        return 0;
      })()`);
    }
    if (readyMs === null) {
      result.error = "ready selector nunca apareceu";
      result.explore = await exploreScreen(cdp).catch(() => null);
      return result;
    }
    await waitQuiet(cdp);
    await sleep(2500);
    const loadInfo = await evaluate(
      cdp,
      `(() => {
        const lt = __perf.longtasks;
        const res = performance.getEntriesByType("resource");
        const js = res.filter((r) => r.initiatorType === "script" || r.name.endsWith(".js"));
        return {
          lcpMs: __perf.lcp,
          longtaskCount: lt.length,
          longtaskTotalMs: lt.reduce((s, e) => s + e.d, 0),
          tbtMs: lt.reduce((s, e) => s + Math.max(0, e.d - 50), 0),
          longtaskMaxMs: Math.max(0, ...lt.map((e) => e.d)),
          jsFiles: js.length,
          jsDecodedKB: Math.round(js.reduce((s, r) => s + (r.decodedBodySize || 0), 0) / 1024),
          fetchesDuringLoad: __perf.fetches.length,
          domNodes: document.getElementsByTagName("*").length,
          resizeListeners: __perf.resizeListeners.length,
          resizeListenerSites: __perf.resizeListeners.slice(0, 12),
          resizeObservers: __perf.resizeObservers,
          intersectionObservers: __perf.intersectionObservers,
          sockets: __perf.sockets,
        };
      })()`,
    );
    const heap = await metrics(cdp);
    Object.assign(result.load, loadInfo, {
      jsHeapMB: Math.round((heap.JSHeapUsedSize ?? 0) / 1048576),
      layoutObjects: heap.LayoutObjects,
    });
    result.idle = await idleWindow(cdp, browserCdp, { trace: doTrace });
    result.layers = await layerSnapshot(cdp);
    result.styles = await evaluate(cdp, "__perf.styleScan()");
    // --shots=<pasta>: a tela como ficou DEPOIS do ocioso (no modo leve, os
    // tres pulsos ja acabaram), para quem precisa ver o que o Mac Intel ve.
    if (argv.shots) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      await writeFile(join(resolve(argv.shots), `${armLabel}-${screen.id}.png`), Buffer.from(shot.data, "base64"));
    }
    result.hidden = await idleWindow(cdp, browserCdp, { trace: false, hidden: true });
    if (explore) result.explore = await exploreScreen(cdp);
    if (doInteract) {
      result.interact = {};
      result.interact.scroll = await scrollBench(cdp).catch((e) => ({ error: String(e.message) }));
      result.interact.drawer = await drawerBench(cdp, screen).catch((e) => ({ error: String(e.message) }));
      result.interact.resize = await resizeBench(cdp).catch((e) => ({ error: String(e.message) }));
    }
    result.runtimeErrors = await evaluate(cdp, "(globalThis.__restaurantQuality && __restaurantQuality.runtimeErrors) || []").catch(() => []);
  } finally {
    await closeTarget(browserHttpUrl, cdp);
  }
  return result;
}

async function tourBench(browserHttpUrl, previewUrl, power) {
  const order = ["pedidos", "salao", "cozinha", "entregas", "loja", "inicio"];
  const cdp = await prepareTarget(browserHttpUrl, "#ros-overview-title", power);
  const out = { rounds: [] };
  try {
    await cdp.send("Page.navigate", { url: `${previewUrl}/app/overview` });
    out.firstReadyMs = await waitReady(cdp);
    await waitQuiet(cdp);
    await sleep(2000);
    for (let round = 1; round <= 2; round++) {
      const steps = [];
      for (const id of order) {
        const screen = SCREENS.find((s) => s.id === id);
        const link = await locate(cdp, [`a.ros-rail-link[href="${screen.path}"]`]);
        const step = await interactionWindow(cdp, async () => {
          const watch = evaluate(cdp, `__perf.waitFor(${JSON.stringify(screen.ready)})`);
          if (link) await clickAt(cdp, link.x, link.y);
          else
            await evaluate(
              cdp,
              `(history.pushState({}, "", ${JSON.stringify(screen.path)}), dispatchEvent(new PopStateEvent("popstate", { state: {} })), 0)`,
            );
          const switchMs = await watch;
          return { to: id, via: link ? "rail" : "history", switchMs };
        });
        await waitQuiet(cdp, 800, 6000);
        steps.push({
          to: step.to,
          via: step.via,
          switchMs: step.switchMs,
          inpLikeMs: step.inpLikeMs,
          longtaskMaxMs: step.longtaskMaxMs,
          tbtMs: step.tbtMs,
          scriptMs: step.scriptMs,
          styleMs: step.styleMs,
          layoutMs: step.layoutMs,
          loafTop: step.loafTop?.slice(0, 1),
        });
      }
      out.rounds.push(steps);
    }
  } finally {
    await closeTarget(browserHttpUrl, cdp);
  }
  return out;
}

// ---------------------------------------------------------------- main
function launch(port, profile) {
  const exe = process.env.CHROME_BIN ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  const args = [
    "--headless=new",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--no-first-run",
    "--metrics-recording-only",
    `--window-size=${VIEW.width},${VIEW.height}`,
    ...(useGpu ? ["--enable-gpu", "--ignore-gpu-blocklist"] : ["--disable-gpu"]),
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "about:blank",
  ];
  return spawn(exe, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
}

/**
 * BRACOS INTERCALADOS (--arms). Comparar duas rodadas feitas em horarios
 * diferentes media o humor da maquina (outro agente compilando, antivirus):
 * o mesmo bundle variou 30% de uma rodada para outra. Com
 * `--arms=antes:<dist>;depois:<dist>;leve:<dist>:lite` cada TELA roda em todos
 * os bracos em sequencia, no mesmo navegador — a deriva da maquina cai igual
 * em todos. Cada braco grava o proprio relatorio (<out>-<braco>.json).
 */
function parseArms() {
  if (!argv.arms) return [{ label, dist, power: powerPreference, out: outFile }];
  return argv.arms.split(";").filter(Boolean).map((spec) => {
    const [armLabel, ...rest] = spec.split(":");
    // O caminho do dist pode ter "C:" — o modo de energia, se houver, e o
    // ultimo pedaco quando ele for "lite" ou "full".
    const last = rest.at(-1);
    const power = ["lite", "full", "mac-intel", "mac-arm"].includes(last) ? rest.pop() : null;
    const armDist = resolve(rest.join(":"));
    return { label: armLabel, dist: armDist, power, out: outFile.replace(/.json$/, "") + "-" + armLabel + ".json" };
  });
}

async function main() {
  const arms = parseArms();
  for (const arm of arms) {
    if (!existsSync(join(arm.dist, "index.html"))) throw new Error(`dist sem index.html: ${arm.dist}`);
    const port = await availablePort();
    arm.preview = await startCompressedPreview(port, arm.dist);
    arm.url = `http://127.0.0.1:${port}`;
    await waitForHttp(`${arm.url}/login`, 20_000, "PREVIEW_NOT_READY");
    arm.report = {
      label: arm.label,
      dist: arm.dist,
      when: new Date().toISOString(),
      config: { cpuRate, idleMs, useGpu, theme, view: VIEW, reducedMotion: "no-preference", emulateConnected, allowServiceWorker, loadedShift, powerPreference: arm.power, interleavedWith: arms.map((a) => a.label), experimentCss: argv.css ?? null, experimentJs: argv.js ?? null },
      screens: [],
    };
  }
  const debugPort = await availablePort();
  const profile = await mkdtemp(join(tmpdir(), "mawall-panel-bench-"));
  const browser = launch(debugPort, profile);
  let browserCdp;
  try {
    const browserHttpUrl = `http://127.0.0.1:${debugPort}`;
    let version;
    for (let i = 0; i < 100; i++) {
      try {
        version = await requestJson(`${browserHttpUrl}/json/version`);
        break;
      } catch {
        await sleep(200);
      }
    }
    if (!version) throw new Error("navegador nao respondeu");
    browserCdp = await Cdp.connect(version.webSocketDebuggerUrl);
    let gpu;
    try {
      const info = await browserCdp.send("SystemInfo.getInfo");
      gpu = {
        devices: info.gpu?.devices?.map((d) => `${d.vendorString} ${d.deviceString}`.trim()),
        features: Object.fromEntries(
          Object.entries(info.gpu?.featureStatus ?? {}).filter(([k]) => /compositing|rasterization|webgl$|gpu_compositing|2d_canvas/.test(k)),
        ),
      };
    } catch (error) {
      gpu = { error: String(error.message) };
    }
    for (const arm of arms) Object.assign(arm.report, { browser: version.Browser, gpu });
    for (const screen of SCREENS) {
      if (screensFilter && !screensFilter.includes(screen.id)) continue;
      for (const arm of arms) {
        process.stderr.write(`[bench ${arm.label}] ${screen.id}...
`);
        const started = Date.now();
        const result = await benchScreen(browserHttpUrl, browserCdp, arm.url, screen, arm.power, arm.label).catch((error) => ({
          id: screen.id,
          error: String(error.stack ?? error),
        }));
        result.benchSeconds = Math.round((Date.now() - started) / 1000);
        arm.report.screens.push(result);
        const idle = result.idle;
        if (idle) {
          process.stderr.write(
            `   ready ${result.load.readyMs}ms | idle main ${idle.taskBusyPct}% raf/s ${idle.rafPerSec} timers ${idle.timeoutFires}+${idle.intervalFires} fetch ${idle.fetches} anim inf ${idle.animations.infinite} (vis ${idle.animations.infiniteVisible}) | click ${result.interact?.drawer?.inpLikeMs ?? "-"}ms
`,
          );
        } else {
          process.stderr.write(`   ERRO ${result.error}
`);
        }
      }
    }
    if (doTour && !screensFilter) {
      for (const arm of arms) {
        process.stderr.write(`[bench ${arm.label}] tour...
`);
        arm.report.tour = await tourBench(browserHttpUrl, arm.url, arm.power).catch((error) => ({ error: String(error.stack ?? error) }));
      }
    }
  } finally {
    try {
      browserCdp?.close();
    } catch {}
    browser.kill();
    for (const arm of arms) if (arm.preview) await stopPreview(arm.preview);
    await sleep(500);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
  for (const arm of arms) {
    await writeFile(arm.out, `${JSON.stringify(arm.report, null, 2)}
`);
    process.stderr.write(`[bench ${arm.label}] gravado em ${arm.out}
`);
  }
}

await main();
