#!/usr/bin/env node
/**
 * CENARIOS DE DESEMPENHO DA CENTRAL DE ENTREGAS (27/09/2026).
 *
 * Complementa `bench-delivery-dock.mjs` (prontidao, parado, gestos, heap em 3
 * ciclos) com os cenarios da matriz que ele nao cobria. Mesmo build de
 * producao, mesmo preview comprimido do gate de navegador, mesmo Chromium
 * headless por CDP, mesmo duble dos endpoints (`benchFixtureScript`) — aqui
 * com o SERVIDOR SIMULADO DOS COMANDOS ligado (despachar e recolher respondem
 * 200 na forma de `api.ts`, com latencia configuravel em TODA resposta de
 * `/api/delivery/*`). Nada sai para a rede.
 *
 * CENARIOS (`--scenarios=a,b`; padrao: todos menos `permanencia`):
 *  - `comandos` (P04, P36): no perfil pico, despachar (linha -> planejador ->
 *    confirmar) e recolher (aba Recolher -> botao do cartao) com o mapa
 *    PARADO e EM MOVIMENTO (arrasto com inercia + zoom logo antes do clique),
 *    sob latencia de 0, 800 e 3000 ms. Mede do toque ao proximo quadro
 *    (`requestAnimationFrame` + `MessageChannel` num ouvinte em captura), as
 *    entradas de Event Timing (>= 16 ms, o minimo da API), o tempo ate a tela
 *    mostrar o comando em andamento e ate a conclusao, e as long tasks da
 *    janela do comando. O que separa rede de responsividade: o toque->quadro
 *    e o "em andamento" nao podem crescer com a latencia; so a conclusao.
 *  - `inspetor` (P21): no perfil operacao, 20 ciclos abrir/fechar o inspetor
 *    da corrida (botao "..." do cartao, Escape) e 20 ciclos da vista
 *    Saidas/Na rua; heap apos `collectGarbage` e `Memory.getDOMCounters`
 *    (nos, ouvintes JS, documentos) antes e depois; foco devolvido ao gatilho.
 *  - `qualidade` (P28): no perfil pico, o MESMO roteiro com o mapa em
 *    Completo, Leve e Automatico (`rd-map-quality`), comparando quadros e
 *    long tasks e conferindo que os comandos da doca sao os mesmos.
 *  - `aba-oculta` (P29): no perfil operacao, a aba fica OCULTA de verdade
 *    (outra aba ativada: `visibilityState` "hidden", rAF parado) por
 *    `--hidden-min` minutos e volta (`Page.bringToFront`). Mede a retomada:
 *    tempo ate o primeiro quadro, long tasks e quadros nos 5 s seguintes, o
 *    salto das motos (posicao antes de esconder x logo depois de voltar x 2 s
 *    depois — sem "replay" dos minutos perdidos) e a releitura do instantaneo.
 *  - `permanencia` (P05): no perfil operacao, `--soak-min` minutos de uso com
 *    um roteiro curto a cada minuto e o instantaneo renovado a cada 5 min
 *    (mesma semente, `now` novo: as motos voltam a sair). Amostra por minuto
 *    heap, nos DOM, ouvintes, long tasks, quadros e o diagnostico do mapa.
 *
 * O QUE NAO MEDE: Mapbox e tiles (sem rede, a tela cai no Leaflet), GPU real
 * (`--disable-gpu`), servidor real (os comandos sao respondidos pelo duble e o
 * instantaneo nao muda depois deles) e aparelho de loja. Os numeros sao da
 * propria app numa CPU compartilhada de 4 vCPUs.
 *
 * Saida: docs/reviews/entregas-v2-2026-09-26/bench/cenario-<nome>.json e .md.
 * Flags: --scenarios=a,b --runs=N --seed=N --hidden-min=5 --soak-min=30
 *        --latencies=0,800,3000 --viewport=1440x900 --out=<dir>
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateDeliverySnapshot,
  snapshotSummary,
} from "../apps/web/src/lib/testing/delivery-fixtures.mjs";
import {
  ROUTE,
  benchFixtureScript,
  clearSearch,
  click,
  clickSelector,
  delay,
  evaluate,
  heapCycles,
  key,
  launchChromium,
  mouse,
  panZoomMap,
  parseViewport,
  rectOf,
  resolveChromium,
  scrollDock,
  selectCards,
  stopBrowser,
  mainThreadDelta,
  mainThreadMetrics,
  storagePinScript,
  summarizeWindow,
  typeSearch,
  waitCount,
  waitForDocument,
  waitForMark,
  withTimeout,
} from "./bench-delivery-dock.mjs";
import {
  CdpClient,
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} from "./check-web-browser-quality.mjs";
import {
  environmentInfo,
  environmentLines,
  formatBytes,
  formatMs,
  markdownTable,
  parseFlags,
  parseInteger,
  parseList,
  percentile,
  percentiles,
  writeJsonReport,
  writeMarkdownReport,
} from "./lib/bench-report.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_OUT = "docs/reviews/entregas-v2-2026-09-26/bench";
const ALL_SCENARIOS = [
  "comandos",
  "inspetor",
  "qualidade",
  "aba-oculta",
  "permanencia",
];
const DEFAULT_SCENARIOS = ALL_SCENARIOS.filter(
  (name) => name !== "permanencia",
);
const WAIT = Object.freeze({
  PREVIEW_NOT_READY: 20_000,
  BROWSER_NOT_READY: 60_000,
  TARGET_CLOSE: 5_000,
  CONDITION_SLACK: 10_000,
});

// ---------------------------------------------------------------------------
// Instrumentacao na pagina (depois do duble, que cria `__mawallBench`)
// ---------------------------------------------------------------------------

function instrumentScript() {
  return `(() => {
    const bench = globalThis.__mawallBench;
    if (!bench) return;
    const describe = (node) => {
      if (!(node instanceof Element)) return String(node && node.nodeName);
      const target = node.closest("button, a, input, [role=button], [data-stop-id], .rd-row") || node;
      const classes = typeof target.className === "string" ? target.className.trim().split(/\\s+/).slice(0, 3).join(".") : "";
      return target.tagName.toLowerCase() + (classes ? "." + classes : "");
    };
    // Do toque ao proximo quadro: o ouvinte em CAPTURA roda antes do React;
    // o rAF marca o inicio do quadro seguinte e o MessageChannel, o fim dele
    // (depois da pintura). E a parte do INP que a tela controla.
    bench.interactions = [];
    for (const type of ["pointerdown", "click", "keydown"]) {
      document.addEventListener(type, (event) => {
        const entry = { type, target: describe(event.target), at: event.timeStamp, nextFrameMs: null, afterPaintMs: null };
        bench.interactions.push(entry);
        requestAnimationFrame((frameAt) => {
          entry.nextFrameMs = frameAt - event.timeStamp;
          const channel = new MessageChannel();
          channel.port1.onmessage = () => { entry.afterPaintMs = performance.now() - event.timeStamp; };
          channel.port2.postMessage(0);
        });
      }, { capture: true });
    }
    bench.eventTimings = [];
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          bench.eventTimings.push({
            name: entry.name,
            startTime: entry.startTime,
            duration: entry.duration,
            inputDelay: entry.processingStart - entry.startTime,
            processing: entry.processingEnd - entry.processingStart,
            interactionId: entry.interactionId || 0,
            target: entry.target ? describe(entry.target) : null,
          });
        }
      }).observe({ type: "event", durationThreshold: 16, buffered: true });
    } catch (error) {
      bench.eventTimingError = String(error);
    }
    // Condicoes nomeadas: a primeira mutacao em que o teste passa.
    bench.conditions = {};
    bench.armCondition = (name, test) => {
      const state = { armedAt: performance.now(), metAt: null };
      bench.conditions[name] = state;
      let observer = null;
      const check = () => {
        if (state.metAt !== null) return true;
        let ok = false;
        try { ok = Boolean(test()); } catch {}
        if (ok) {
          state.metAt = performance.now();
          if (observer) observer.disconnect();
        }
        return ok;
      };
      if (check()) return;
      observer = new MutationObserver(check);
      observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
    };
    bench.visibility = [];
    document.addEventListener("visibilitychange", () => {
      const entry = { state: document.visibilityState, at: performance.now(), firstFrameMs: null };
      bench.visibility.push(entry);
      if (entry.state === "visible") {
        requestAnimationFrame((frameAt) => { entry.firstFrameMs = frameAt - entry.at; });
      }
    });
    // Posicoes das motos por IDENTIDADE do no (o Leaflet reposiciona o mesmo
    // marcador): a retomada da aba compara o mesmo elemento em tres instantes.
    bench.vehicles = [];
    bench.snapVehicles = () => {
      const nodes = [...document.querySelectorAll(".leaflet-marker-icon .rd-veh")];
      bench.vehicles = nodes;
      return nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      });
    };
    bench.readVehicles = () => bench.vehicles.map((node) => {
      if (!node.isConnected) return null;
      const box = node.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
  })();`;
}

// ---------------------------------------------------------------------------
// Pagina
// ---------------------------------------------------------------------------

async function openPage(
  context,
  { snapshot, quality = null, mutations = true },
) {
  const { browserCdp, port, previewUrl, fixtureScript, options } = context;
  const { targetId } = await browserCdp.send("Target.createTarget", {
    url: "about:blank",
  });
  const page = await CdpClient.connect(
    `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
  );
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  await page.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.send("Performance.enable");
  await page.send("HeapProfiler.enable");
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: options.viewport.width,
    height: options.viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.send("Storage.clearDataForOrigin", {
    origin: new URL(previewUrl).origin,
    storageTypes: "local_storage",
  });
  for (const source of [
    storagePinScript({ quality }),
    fixtureScript,
    benchFixtureScript(snapshot, { mutations }),
    instrumentScript(),
  ]) {
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  }
  await page.send("Page.navigate", { url: `${previewUrl}${ROUTE}` });
  await waitForDocument(page);
  await waitForMark(page, "page", "READY_SELECTOR_TIMEOUT");
  await waitForMark(page, "dockCards", "DOCK_CARDS_TIMEOUT");
  await waitForMark(page, "leaflet", "MAP_READY_TIMEOUT", { optional: true });
  await delay(800);
  return {
    page,
    targetId,
    async close() {
      page.close();
      await withTimeout(
        browserCdp.send("Target.closeTarget", { targetId }),
        WAIT.TARGET_CLOSE,
        "TARGET_CLOSE_TIMEOUT",
      ).catch(() => {});
    },
  };
}

async function domCounters(page) {
  // DOIS ciclos: no heap unificado (V8 + Blink) uma subarvore DOM destacada
  // pode sobreviver ao primeiro e contar como "no vivo" sem estar retida.
  await page.send("HeapProfiler.collectGarbage");
  await delay(100);
  await page.send("HeapProfiler.collectGarbage");
  await delay(200);
  const counters = await page.send("Memory.getDOMCounters");
  const { metrics } = await page.send("Performance.getMetrics");
  const heap = metrics.find((item) => item.name === "JSHeapUsedSize");
  return {
    heapBytes: heap ? heap.value : null,
    nodes: counters.nodes,
    jsEventListeners: counters.jsEventListeners,
    documents: counters.documents,
  };
}

const bench = (page, expression) =>
  evaluate(
    page,
    `(() => { const bench = globalThis.__mawallBench; return ${expression}; })()`,
  );

async function waitCondition(page, name, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await bench(
      page,
      `bench.conditions[${JSON.stringify(name)}] ?? null`,
    );
    if (state && state.metAt !== null) return state;
    await delay(40);
  }
  return bench(page, `bench.conditions[${JSON.stringify(name)}] ?? null`);
}

async function runtimeErrors(page) {
  return bench(page, "bench.errors");
}

// ---------------------------------------------------------------------------
// Mapa em movimento: arrasto rapido solto (inercia do Leaflet) + zoom
// ---------------------------------------------------------------------------

async function flingMap(page) {
  const box = await rectOf(page, ".rd-page .rd-map", { scroll: false });
  if (!box) return false;
  const x = box.left + box.width * 0.7;
  const y = box.top + box.height * 0.5;
  await mouse(page, "mouseMoved", x, y);
  await mouse(page, "mousePressed", x, y, {
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  let cx = x;
  for (let i = 0; i < 6; i += 1) {
    cx -= 45;
    await mouse(page, "mouseMoved", cx, y + i * 4, {
      button: "left",
      buttons: 1,
    });
    await delay(12);
  }
  await mouse(page, "mouseReleased", cx, y + 24, {
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await mouse(page, "mouseWheel", cx, y, { deltaX: 0, deltaY: -240 });
  return true;
}

// ---------------------------------------------------------------------------
// Cenario: comandos (P04 + P36)
// ---------------------------------------------------------------------------

/** O toque no alvo, com o instante (performance.now da pagina) do pointerdown. */
async function tapAndStamp(page, selector) {
  const box = await rectOf(page, selector);
  if (!box) return null;
  const before = await bench(page, "bench.interactions.length");
  await click(page, box.x, box.y);
  await delay(30);
  const entries = await bench(page, `bench.interactions.slice(${before})`);
  return entries.find((entry) => entry.type === "pointerdown") ?? null;
}

/** O toque no n-esimo elemento do seletor (rola ate ele). */
async function tapNth(page, selector, index) {
  const box = await evaluate(
    page,
    `(() => {
      const element = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!element) return null;
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
    })()`,
  );
  if (!box) return null;
  const before = await bench(page, "bench.interactions.length");
  await click(page, box.x, box.y);
  await delay(30);
  const entries = await bench(page, `bench.interactions.slice(${before})`);
  return entries.find((entry) => entry.type === "pointerdown") ?? null;
}

async function interactionAfter(page, pointerdown) {
  if (!pointerdown) return null;
  // Espera o quadro depois da pintura (afterPaintMs) ou 3 s.
  const deadline = Date.now() + 3_000;
  let entry = null;
  while (Date.now() < deadline) {
    entry = await bench(
      page,
      `bench.interactions.find((item) => item.type === "pointerdown" && item.at === ${pointerdown.at}) ?? null`,
    );
    if (entry && entry.afterPaintMs !== null) break;
    await delay(40);
  }
  const timings = await bench(
    page,
    `bench.eventTimings.filter((item) => item.startTime >= ${pointerdown.at - 1} && item.startTime <= ${pointerdown.at + 400})`,
  );
  const worst = timings.reduce(
    (current, item) =>
      current === null || item.duration > current.duration ? item : current,
    null,
  );
  return {
    nextFrameMs: entry?.nextFrameMs ?? null,
    afterPaintMs: entry?.afterPaintMs ?? null,
    eventTiming: worst,
  };
}

async function measureDispatch(page, { latencyMs, moving }) {
  const target = await bench(
    page,
    `(() => {
      // ".rd-btn-act" tambem e o "atribuir entregador" (com aria-expanded);
      // o de despachar e o unico sem ele.
      const button = [...document.querySelectorAll(".rd-panel .rd-dock-scroll .rd-row .rd-btn-act:not([aria-expanded])")].find((node) => !node.disabled);
      if (!button) return null;
      const row = button.closest(".rd-row");
      return row ? row.getAttribute("data-delivery-id") : null;
    })()`,
  );
  if (!target) return { ok: false, reason: "nenhuma linha com Despachar" };
  const rowButton = `.rd-panel .rd-dock-scroll .rd-row[data-delivery-id=${JSON.stringify(target)}] .rd-btn-act:not([aria-expanded])`;
  await bench(
    page,
    `bench.armCondition("plannerOpen", () => document.querySelector(".rd-route-planner"))`,
  );
  await bench(
    page,
    `bench.armCondition("plannerReady", () => { const b = document.querySelector(".rd-route-planner footer .is-primary"); return b && !b.disabled; })`,
  );
  if (moving) await flingMap(page);
  const openTap = await tapAndStamp(page, rowButton);
  const openInteraction = await interactionAfter(page, openTap);
  const plannerOpen = await waitCondition(page, "plannerOpen", 5_000);
  const plannerReady = await waitCondition(
    page,
    "plannerReady",
    latencyMs + WAIT.CONDITION_SLACK,
  );
  if (!plannerReady || plannerReady.metAt === null) {
    return { ok: false, reason: "planejador sem rota para confirmar", target };
  }
  await delay(250);
  await bench(
    page,
    `bench.armCondition("dispatchBusy", () => { const b = document.querySelector(".rd-route-planner footer .is-primary"); return b && b.disabled; })`,
  );
  await bench(
    page,
    `bench.armCondition("dispatchDone", () => !document.querySelector(".rd-route-planner"))`,
  );
  await bench(page, `bench.startWindow("dispatch")`);
  if (moving) await flingMap(page);
  const confirmTap = await tapAndStamp(
    page,
    ".rd-route-planner footer .is-primary",
  );
  const confirmInteraction = await interactionAfter(page, confirmTap);
  const busy = await waitCondition(page, "dispatchBusy", 5_000);
  const done = await waitCondition(
    page,
    "dispatchDone",
    latencyMs + WAIT.CONDITION_SLACK,
  );
  const window = await bench(page, `bench.stopWindow("dispatch")`);
  const since = (state) =>
    state && state.metAt !== null && confirmTap
      ? state.metAt - confirmTap.at
      : null;
  return {
    ok: Boolean(done && done.metAt !== null),
    target,
    open: {
      interaction: openInteraction,
      plannerVisibleMs:
        plannerOpen && plannerOpen.metAt !== null && openTap
          ? plannerOpen.metAt - openTap.at
          : null,
      routeReadyMs:
        plannerReady.metAt !== null && openTap
          ? plannerReady.metAt - openTap.at
          : null,
    },
    confirm: {
      interaction: confirmInteraction,
      busyMs: since(busy),
      doneMs: since(done),
    },
    window: summarizeWindow(window),
  };
}

async function measureCollect(page, { latencyMs, moving }) {
  const tab = await clickSelector(
    page,
    '.rd-tabs .rd-tab[data-tone="collect"]',
  );
  if (!tab) return { ok: false, reason: "aba Recolher ausente" };
  const ready = await waitCount(
    page,
    ".rd-panel .rd-dock-scroll .rd-run-card .rd-collect-cta:not([disabled])",
    (count) => count > 0,
    5_000,
  );
  if (!ready)
    return { ok: false, reason: "nenhum cartao com Recolher habilitado" };
  await delay(300);
  const runId = await bench(
    page,
    `(() => {
      const button = [...document.querySelectorAll(".rd-panel .rd-dock-scroll .rd-run-card .rd-collect-cta")].find((node) => !node.disabled);
      return button ? button.closest("[data-run-id]")?.getAttribute("data-run-id") ?? null : null;
    })()`,
  );
  if (!runId) return { ok: false, reason: "cartao sem data-run-id" };
  const card = `.rd-panel .rd-dock-scroll [data-run-id=${JSON.stringify(runId)}]`;
  await bench(
    page,
    `bench.armCondition("collectBusy", () => document.querySelector(${JSON.stringify(`${card} .rd-collect-cta[aria-busy="true"]`)}))`,
  );
  await bench(
    page,
    `bench.armCondition("collectDone", () => document.querySelector(${JSON.stringify(`${card} .rd-collect-done`)}))`,
  );
  await bench(page, `bench.startWindow("collect")`);
  if (moving) await flingMap(page);
  const tap = await tapAndStamp(page, `${card} .rd-collect-cta`);
  const interaction = await interactionAfter(page, tap);
  const busy = await waitCondition(page, "collectBusy", 5_000);
  const done = await waitCondition(
    page,
    "collectDone",
    latencyMs + WAIT.CONDITION_SLACK,
  );
  const window = await bench(page, `bench.stopWindow("collect")`);
  const since = (state) =>
    state && state.metAt !== null && tap ? state.metAt - tap.at : null;
  // Volta para "Saidas" para o proximo comando achar a linha.
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="pending"]');
  await delay(300);
  return {
    ok: Boolean(done && done.metAt !== null),
    runId,
    interaction,
    busyMs: since(busy),
    doneMs: since(done),
    window: summarizeWindow(window),
  };
}

async function scenarioCommands(context) {
  const { options } = context;
  const snapshot = generateDeliverySnapshot("pico", options.seed, {
    now: new Date().toISOString(),
  });
  const cells = [];
  for (const latencyMs of options.latencies) {
    for (const moving of [false, true]) {
      const runs = [];
      for (let run = 0; run < options.runs; run += 1) {
        const opened = await openPage(context, { snapshot });
        try {
          await bench(opened.page, `(bench.latencyMs = ${latencyMs})`);
          const dispatch = await measureDispatch(opened.page, {
            latencyMs,
            moving,
          });
          await delay(400);
          const collect = await measureCollect(opened.page, {
            latencyMs,
            moving,
          });
          const errors = await runtimeErrors(opened.page);
          const commands = await bench(opened.page, "bench.commands");
          runs.push({ dispatch, collect, errors, commands });
          process.stdout.write(
            `[comandos] latencia ${latencyMs} ms, mapa ${moving ? "em movimento" : "parado"}, execucao ${run + 1}: ` +
              `despachar toque->quadro ${formatMs(dispatch.confirm?.interaction?.afterPaintMs)} ms, em andamento ${formatMs(dispatch.confirm?.busyMs)} ms, concluido ${formatMs(dispatch.confirm?.doneMs)} ms · ` +
              `recolher toque->quadro ${formatMs(collect.interaction?.afterPaintMs)} ms, em andamento ${formatMs(collect.busyMs)} ms, concluido ${formatMs(collect.doneMs)} ms\n`,
          );
        } finally {
          await opened.close();
        }
      }
      cells.push({ latencyMs, moving, runs });
    }
  }
  return {
    profile: "pico",
    snapshot: snapshotSummary(snapshot),
    latencies: options.latencies,
    cells,
  };
}

// ---------------------------------------------------------------------------
// Cenario: inspetor (P21)
// ---------------------------------------------------------------------------

async function scenarioInspector(context) {
  const { options } = context;
  const snapshot = generateDeliverySnapshot("operacao", options.seed, {
    now: new Date().toISOString(),
  });
  const runs = [];
  for (let run = 0; run < options.runs; run += 1) {
    const opened = await openPage(context, { snapshot, mutations: false });
    const { page } = opened;
    try {
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await waitCount(
        page,
        ".rd-panel .rd-dock-scroll .rd-run-card",
        (count) => count > 0,
        5_000,
      );
      await delay(800);
      const before = await domCounters(page);
      const cycles = [];
      const threadBefore = await mainThreadMetrics(page);
      for (let cycle = 0; cycle < 20; cycle += 1) {
        const triggers = await bench(
          page,
          `document.querySelectorAll(".rd-panel .rd-dock-scroll .rd-run-card .rd-run-more").length`,
        );
        if (triggers === 0) {
          cycles.push({ ok: false, reason: "sem gatilho do inspetor" });
          break;
        }
        const index = cycle % triggers;
        // Marca o gatilho: depois de fechar da para saber se o MESMO no
        // continua no documento (o cartao nao foi remontado).
        const runId = await bench(
          page,
          `(() => { const button = document.querySelectorAll(".rd-panel .rd-dock-scroll .rd-run-card .rd-run-more")[${index}]; if (!button) return null; button.dataset.benchTrigger = "${cycle}"; return button.closest("[data-run-id]")?.getAttribute("data-run-id") ?? null; })()`,
        );
        await bench(
          page,
          `bench.armCondition("inspectorOpen${cycle}", () => document.querySelector("#rd-inspector"))`,
        );
        const tap = await tapNth(
          page,
          ".rd-panel .rd-dock-scroll .rd-run-card .rd-run-more",
          index,
        );
        const open = await waitCondition(page, `inspectorOpen${cycle}`, 5_000);
        await delay(300);
        await bench(
          page,
          `bench.armCondition("inspectorClosed${cycle}", () => !document.querySelector("#rd-inspector"))`,
        );
        const closeAt = await bench(page, "performance.now()");
        await key(page, {
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        const closed = await waitCondition(
          page,
          `inspectorClosed${cycle}`,
          5_000,
        );
        // O inspetor devolve o foco no quadro SEGUINTE ao fechamento
        // (RunInspector: requestAnimationFrame); dois quadros de folga.
        await bench(
          page,
          `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`,
        );
        const triggerKept = await bench(
          page,
          `Boolean(document.querySelector('[data-bench-trigger="${cycle}"]')?.isConnected)`,
        );
        const runStillInDock = runId
          ? await bench(
              page,
              `Boolean(document.querySelector('.rd-panel .rd-dock-scroll .rd-run-card[data-run-id=${JSON.stringify(JSON.stringify(runId)).slice(1, -1)}]'))`,
            )
          : null;
        const focusBack = await bench(
          page,
          `document.activeElement instanceof HTMLElement && document.activeElement.classList.contains("rd-run-more")`,
        );
        // Onde o foco foi quando nao voltou ao gatilho, e se a tela ficou
        // branca (sem pagina ou sem cartoes) depois de fechar.
        const focusAt = focusBack
          ? null
          : await bench(
              page,
              `(() => { const el = document.activeElement; if (!el) return "nenhum"; const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).slice(0, 3).join(".") : ""; return el.tagName.toLowerCase() + (cls ? "." + cls : ""); })()`,
            );
        const blank = await bench(
          page,
          `!document.querySelector(".rd-page") || document.querySelectorAll(".rd-panel .rd-dock-scroll .rd-run-card").length === 0`,
        );
        cycles.push({
          ok: Boolean(open?.metAt && closed?.metAt),
          openMs:
            open && open.metAt !== null && tap ? open.metAt - tap.at : null,
          closeMs:
            closed && closed.metAt !== null ? closed.metAt - closeAt : null,
          focusBack,
          focusAt,
          blank,
          runId,
          triggerKept,
          runStillInDock,
        });
        await delay(200);
      }
      const threadAfter = await mainThreadMetrics(page);
      const mainThread = mainThreadDelta(threadBefore, threadAfter, 0);
      const afterInspector = await domCounters(page);
      const tabs = await heapCycles(page, 20);
      const afterTabs = await domCounters(page);
      const errors = await runtimeErrors(page);
      runs.push({
        before,
        afterInspector,
        afterTabs,
        cycles,
        tabs,
        errors,
        mainThread,
      });
      process.stdout.write(
        `[inspetor] execucao ${run + 1}: ${cycles.filter((item) => item.ok).length}/20 ciclos · heap ${formatBytes(before.heapBytes)} -> ${formatBytes(afterInspector.heapBytes)} -> ${formatBytes(afterTabs.heapBytes)} · nos ${before.nodes} -> ${afterInspector.nodes} -> ${afterTabs.nodes} · ouvintes ${before.jsEventListeners} -> ${afterInspector.jsEventListeners} -> ${afterTabs.jsEventListeners}\n`,
      );
    } finally {
      await opened.close();
    }
  }
  return { profile: "operacao", snapshot: snapshotSummary(snapshot), runs };
}

// ---------------------------------------------------------------------------
// Cenario: qualidade (P28)
// ---------------------------------------------------------------------------

async function commandInventory(page) {
  return bench(
    page,
    `(() => {
      const label = (node) => (node.getAttribute("aria-label") || node.textContent || "").replace(/\\s+/g, " ").trim().replace(/\\d+/g, "#");
      const scope = [...document.querySelectorAll(".rd-panel button, .rd-tabs button, .rd-map-options button, .rd-map-options input, .rd-island button")];
      const enabled = scope.filter((node) => !node.disabled);
      return { total: scope.length, enabled: enabled.length, labels: [...new Set(enabled.map(label))].sort() };
    })()`,
  );
}

async function scenarioQuality(context) {
  const { options } = context;
  const snapshot = generateDeliverySnapshot("pico", options.seed, {
    now: new Date().toISOString(),
  });
  const modes = [];
  for (const quality of ["full", "lite", "auto"]) {
    const runs = [];
    for (let run = 0; run < options.runs; run += 1) {
      const opened = await openPage(context, {
        snapshot,
        quality,
        mutations: false,
      });
      const { page } = opened;
      try {
        const inventory = await commandInventory(page);
        await bench(page, `bench.startWindow("idle")`);
        await delay(options.idleMs);
        const idle = await bench(page, `bench.stopWindow("idle")`);
        await bench(page, `bench.startWindow("gestures")`);
        await scrollDock(page);
        await selectCards(page, 5);
        await typeSearch(page, "00000000");
        await panZoomMap(page);
        const gestures = await bench(page, `bench.stopWindow("gestures")`);
        await clearSearch(page);
        const mapDiag = await bench(page, "bench.mapDiag()");
        const counts = await bench(page, "bench.counts()");
        const errors = await runtimeErrors(page);
        runs.push({
          inventory,
          idle: summarizeWindow(idle),
          gestures: summarizeWindow(gestures),
          mapDiag,
          counts,
          errors,
        });
        process.stdout.write(
          `[qualidade] ${quality} execucao ${run + 1}: parado rAF p95 ${formatMs(summarizeWindow(idle)?.raf.p95)} ms · gestos ${summarizeWindow(gestures)?.longtasks.count} long tasks (${formatMs(summarizeWindow(gestures)?.longtasks.totalMs)} ms), rAF p95 ${formatMs(summarizeWindow(gestures)?.raf.p95)} ms · comandos habilitados ${inventory.enabled} · lastQuality ${mapDiag?.lastQuality ?? "—"}\n`,
        );
      } finally {
        await opened.close();
      }
    }
    modes.push({ quality, runs });
  }
  return { profile: "pico", snapshot: snapshotSummary(snapshot), modes };
}

// ---------------------------------------------------------------------------
// Cenario: aba oculta (P29)
// ---------------------------------------------------------------------------

const displacement = (a, b) =>
  a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null;

async function scenarioHiddenTab(context) {
  const { options, browserCdp } = context;
  const snapshot = generateDeliverySnapshot("operacao", options.seed, {
    now: new Date().toISOString(),
  });
  const opened = await openPage(context, { snapshot, mutations: false });
  const { page } = opened;
  let other = null;
  try {
    await delay(2_000);
    const before = await bench(page, "bench.snapVehicles()");
    const requestsBefore = await bench(page, "bench.requests.length");
    const diagBefore = await bench(page, "bench.mapDiag()");
    const countersBefore = await domCounters(page);
    other = await browserCdp.send("Target.createTarget", {
      url: "about:blank",
    });
    await browserCdp.send("Target.activateTarget", {
      targetId: other.targetId,
    });
    await delay(500);
    const hiddenState = await bench(page, "document.visibilityState");
    const samples = [];
    const hiddenMs = options.hiddenMin * 60_000;
    const hiddenStart = Date.now();
    while (Date.now() - hiddenStart < hiddenMs) {
      await delay(Math.min(30_000, hiddenMs - (Date.now() - hiddenStart)));
      samples.push({
        elapsedMs: Date.now() - hiddenStart,
        visibility: await bench(page, "document.visibilityState"),
        requests: await bench(page, "bench.requests.length"),
        loopsAlive: (await bench(page, "bench.mapDiag()"))?.loopsAlive ?? null,
      });
      process.stdout.write(
        `[aba-oculta] ${Math.round((Date.now() - hiddenStart) / 1000)} s oculta\n`,
      );
    }
    const requestsHidden = await bench(page, "bench.requests.length");
    // Volta: a janela de 5 s comeca no instante da ativacao.
    await page.send("Page.bringToFront");
    const returnedAt = await bench(
      page,
      `(bench.startWindow("return"), performance.now())`,
    );
    const visibleState = await bench(page, "document.visibilityState");
    await delay(200);
    const justAfter = await bench(page, "bench.readVehicles()");
    await delay(1_800);
    const twoSecondsAfter = await bench(page, "bench.readVehicles()");
    await delay(3_000);
    const window = await bench(page, `bench.stopWindow("return")`);
    const requestsAfter = await bench(
      page,
      "bench.requests.slice(" + requestsHidden + ").map((r) => r.path)",
    );
    const diagAfter = await bench(page, "bench.mapDiag()");
    const countersAfter = await domCounters(page);
    const errors = await runtimeErrors(page);
    const visibility = await bench(page, "bench.visibility");
    const jumps = before.map((position, index) => ({
      hiddenToReturn: displacement(position, justAfter[index]),
      returnTo2s: displacement(justAfter[index], twoSecondsAfter[index]),
    }));
    const summary = (key) => percentiles(jumps.map((jump) => jump[key]));
    return {
      profile: "operacao",
      snapshot: snapshotSummary(snapshot),
      hiddenMin: options.hiddenMin,
      mechanism:
        "outra aba ativada (Target.activateTarget) e Page.bringToFront na volta",
      hiddenState,
      visibleState,
      visibility,
      samples,
      requests: {
        beforeHide: requestsBefore,
        whileHidden: requestsHidden - requestsBefore,
        firstFiveSecondsBack: requestsAfter,
      },
      returnWindow: summarizeWindow(window),
      firstFrameAfterVisibleMs:
        [...visibility].reverse().find((entry) => entry.state === "visible")
          ?.firstFrameMs ?? null,
      returnedAt,
      vehicles: {
        count: before.length,
        stillConnected: justAfter.filter(Boolean).length,
        hiddenToReturnPx: summary("hiddenToReturn"),
        returnTo2sPx: summary("returnTo2s"),
      },
      diagBefore,
      diagAfter,
      countersBefore,
      countersAfter,
      errors,
    };
  } finally {
    if (other) {
      await browserCdp
        .send("Target.closeTarget", { targetId: other.targetId })
        .catch(() => {});
    }
    await opened.close();
  }
}

// ---------------------------------------------------------------------------
// Cenario: permanencia (P05)
// ---------------------------------------------------------------------------

async function shortRoutine(page, minute) {
  await scrollDock(page);
  await selectCards(page, 2);
  const tone = minute % 2 === 0 ? "dispatched" : "collect";
  await clickSelector(page, `.rd-tabs .rd-tab[data-tone="${tone}"]`);
  await delay(600);
  if (tone === "dispatched") {
    const opened = await clickSelector(
      page,
      ".rd-panel .rd-dock-scroll .rd-run-card .rd-run-more",
    );
    if (opened) {
      await delay(500);
      await key(page, {
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
    }
  }
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="pending"]');
  await delay(400);
  await panZoomMap(page);
}

async function scenarioSoak(context) {
  const { options } = context;
  let now = new Date().toISOString();
  let snapshot = generateDeliverySnapshot("operacao", options.seed, { now });
  const opened = await openPage(context, { snapshot, mutations: false });
  const { page } = opened;
  const samples = [];
  const refreshes = [];
  try {
    const started = Date.now();
    const baseline = await domCounters(page);
    samples.push({
      minute: 0,
      ...baseline,
      window: null,
      diag: await bench(page, "bench.mapDiag()"),
      requests: await bench(page, "bench.requests.length"),
    });
    for (let minute = 1; minute <= options.soakMin; minute += 1) {
      if (minute % 5 === 0) {
        // Instantaneo renovado: mesma semente, `now` novo. Troca em voo pelo
        // duble (a proxima leitura da tela ve o novo).
        now = new Date().toISOString();
        snapshot = generateDeliverySnapshot("operacao", options.seed, { now });
        const json = JSON.stringify(snapshot);
        await evaluate(
          page,
          `(() => { globalThis.__mawallBench.swapSnapshot(JSON.parse(${JSON.stringify(json)})); return true; })()`,
        );
        refreshes.push({ minute, now });
      }
      await bench(page, `bench.startWindow("minute")`);
      const routineStart = Date.now();
      await shortRoutine(page, minute);
      const target = started + minute * 60_000;
      const wait = target - Date.now();
      if (wait > 0) await delay(wait);
      const window = await bench(page, `bench.stopWindow("minute")`);
      const counters = await domCounters(page);
      const sample = {
        minute,
        ...counters,
        routineMs: Date.now() - routineStart,
        window: summarizeWindow(window),
        diag: await bench(page, "bench.mapDiag()"),
        requests: await bench(page, "bench.requests.length"),
        errors: (await runtimeErrors(page)).length,
      };
      samples.push(sample);
      process.stdout.write(
        `[permanencia] min ${minute}: heap ${formatBytes(sample.heapBytes)} · nos ${sample.nodes} · ouvintes ${sample.jsEventListeners} · long tasks ${sample.window?.longtasks.count} (${formatMs(sample.window?.longtasks.totalMs)} ms) · rAF p95 ${formatMs(sample.window?.raf.p95)} ms · loops ${sample.diag?.loopsAlive ?? "—"} · erros ${sample.errors}\n`,
      );
    }
    const errors = await runtimeErrors(page);
    // Leituras por endpoint na permanencia inteira (P32/F03): a tela le por
    // intervalo, nao por cartao — contagem do duble da central e do gate.
    const requestsByPath = await bench(
      page,
      `(() => {
        const all = [...bench.requests, ...((globalThis.__restaurantOsQuality && globalThis.__restaurantOsQuality.requests) || [])];
        const counts = {};
        for (const r of all) { const k = r.method + " " + r.path; counts[k] = (counts[k] || 0) + 1; }
        return Object.entries(counts).sort((a, b) => b[1] - a[1]);
      })()`,
    );
    return {
      profile: "operacao",
      soakMin: options.soakMin,
      requestsByPath,
      snapshot: snapshotSummary(snapshot),
      refreshes,
      samples,
      errors,
    };
  } finally {
    await opened.close();
  }
}

// ---------------------------------------------------------------------------
// Relatorios
// ---------------------------------------------------------------------------

const med = (values) =>
  percentile(
    values.filter((v) => typeof v === "number" && Number.isFinite(v)),
    50,
  );
const maxOf = (values) => {
  const valid = values.filter(
    (v) => typeof v === "number" && Number.isFinite(v),
  );
  return valid.length ? Math.max(...valid) : null;
};
const medMax = (values, format = formatMs) => {
  const m = med(values);
  const x = maxOf(values);
  return m === null && x === null ? "—" : `${format(m)} / ${format(x)}`;
};

function commandsMarkdown(result) {
  const rows = result.cells.map((cell) => {
    const d = cell.runs.map((run) => run.dispatch);
    const c = cell.runs.map((run) => run.collect);
    return [
      `${cell.latencyMs} ms`,
      cell.moving ? "em movimento" : "parado",
      `${d.filter((x) => x.ok).length}/${d.length} · ${c.filter((x) => x.ok).length}/${c.length}`,
      medMax(d.map((x) => x.confirm?.interaction?.afterPaintMs)),
      medMax(d.map((x) => x.confirm?.busyMs)),
      medMax(d.map((x) => x.confirm?.doneMs)),
      medMax(c.map((x) => x.interaction?.afterPaintMs)),
      medMax(c.map((x) => x.busyMs)),
      medMax(c.map((x) => x.doneMs)),
      medMax(
        [...d, ...c].map((x) => x.window?.longtasks?.count),
        (v) => (v === null ? "—" : String(v)),
      ),
      medMax([...d, ...c].map((x) => x.window?.longtasks?.maxMs)),
    ];
  });
  const plannerRows = result.cells.map((cell) => {
    const d = cell.runs.map((run) => run.dispatch);
    return [
      `${cell.latencyMs} ms`,
      cell.moving ? "em movimento" : "parado",
      medMax(d.map((x) => x.open?.interaction?.afterPaintMs)),
      medMax(d.map((x) => x.open?.plannerVisibleMs)),
      medMax(d.map((x) => x.open?.routeReadyMs)),
    ];
  });
  const eventTimings = result.cells.flatMap((cell) =>
    cell.runs.flatMap((run) => [
      run.dispatch?.confirm?.interaction?.eventTiming,
      run.collect?.interaction?.eventTiming,
    ]),
  );
  const reported = eventTimings.filter(Boolean);
  const errors = result.cells.flatMap((cell) =>
    cell.runs.flatMap((run) => run.errors),
  );
  const failures = result.cells.flatMap((cell) =>
    cell.runs.flatMap((run) =>
      [run.dispatch, run.collect]
        .filter((x) => !x.ok)
        .map(
          (x) =>
            `${cell.latencyMs} ms / ${cell.moving ? "movimento" : "parado"}: ${x.reason ?? "sem conclusao no prazo"}`,
        ),
    ),
  );
  return [
    "## Comandos com o mapa ocupado e rede lenta (P04, P36)",
    "",
    `Perfil **pico** (${result.snapshot.deliveries} entregas, ${result.snapshot.runs} corridas). Cada celula: ${result.cells[0]?.runs.length ?? 0} paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de \`/api/delivery/*\` (leituras, opcoes de rota e comandos).`,
    "",
    "Mediana / maximo, em ms, contados do `pointerdown`:",
    "",
    markdownTable(
      [
        "latencia",
        "mapa",
        "concluidos (desp. · rec.)",
        "despachar: toque -> quadro pintado",
        "despachar: tela mostra 'Despachando'",
        "despachar: planejador fecha (resposta aplicada)",
        "recolher: toque -> quadro pintado",
        "recolher: botao em andamento",
        "recolher: 'Recolhido' na tela",
        "long tasks na janela (n)",
        "maior long task",
      ],
      rows,
    ),
    "",
    "Abertura do planejador (do toque em Despachar na linha):",
    "",
    markdownTable(
      [
        "latencia",
        "mapa",
        "toque -> quadro pintado",
        "painel visivel",
        "rota pronta para confirmar",
      ],
      plannerRows,
    ),
    "",
    `Event Timing (entradas >= 16 ms, minimo da API): ${reported.length} de ${eventTimings.length} toques de comando geraram entrada; ` +
      (reported.length
        ? `duracao mediana ${formatMs(med(reported.map((x) => x.duration)))} ms (max ${formatMs(maxOf(reported.map((x) => x.duration)))}), atraso de entrada mediano ${formatMs(med(reported.map((x) => x.inputDelay)))} ms (max ${formatMs(maxOf(reported.map((x) => x.inputDelay)))}).`
        : "nenhum toque passou de 16 ms."),
    "",
    `Falhas: ${failures.length ? failures.join("; ") : "nenhuma"}. Erros de runtime: ${errors.length ? errors.map((e) => e.message.split("\n")[0]).join("; ") : "nenhum"}.`,
  ].join("\n");
}

function inspectorMarkdown(result) {
  const rows = result.runs.map((run, index) => [
    String(index + 1),
    `${run.cycles.filter((c) => c.ok).length}/${run.cycles.length}`,
    medMax(run.cycles.map((c) => c.openMs)),
    medMax(run.cycles.map((c) => c.closeMs)),
    `${run.cycles.filter((c) => c.focusBack).length}/${run.cycles.length}`,
    `${formatBytes(run.before.heapBytes)} -> ${formatBytes(run.afterInspector.heapBytes)} -> ${formatBytes(run.afterTabs.heapBytes)}`,
    `${run.before.nodes} -> ${run.afterInspector.nodes} -> ${run.afterTabs.nodes}`,
    `${run.before.jsEventListeners} -> ${run.afterInspector.jsEventListeners} -> ${run.afterTabs.jsEventListeners}`,
    `${run.before.documents} -> ${run.afterTabs.documents}`,
    String(run.errors.length),
  ]);
  return [
    "## Inspetor e doca abertos repetidamente (P21)",
    "",
    `Perfil **operacao** (${result.snapshot.deliveries} entregas, ${result.snapshot.runs} corridas), vista "Na rua". Por execucao: 20 ciclos abrir (botao "..." do cartao, alternando cartoes) / fechar (Escape) do inspetor, depois 20 ciclos Saidas <-> Na rua (desmonta e remonta os cartoes). Contadores apos \`HeapProfiler.collectGarbage\`: antes -> depois do inspetor -> depois das abas.`,
    "",
    markdownTable(
      [
        "execucao",
        "ciclos ok",
        "abrir (ms, med / max)",
        "fechar (ms, med / max)",
        "foco volta ao gatilho",
        "heap JS",
        "nos DOM",
        "ouvintes JS",
        "documentos",
        "erros",
      ],
      rows,
    ),
    "",
    'Thread principal nos 20 ciclos do inspetor (`Performance.getMetrics`, do primeiro toque ao ultimo Escape; inclui as sondas do benchmark, entao e um teto). Layout thrashing apareceria como dezenas de layouts por ciclo; "tela branca" e a pagina ou os cartoes sumirem depois de fechar.',
    "",
    markdownTable(
      [
        "execucao",
        "layouts (por ciclo)",
        "recalculos de estilo (por ciclo)",
        "layout (ms)",
        "estilo (ms)",
        "script (ms)",
        "tela branca",
        "foco fora do gatilho",
        "gatilho trocado (o mesmo cartao) / cartao saiu",
      ],
      result.runs.map((run, index) => {
        const t = run.mainThread;
        const n = run.cycles.length || 1;
        const per = (value) =>
          value === null || value === undefined
            ? "—"
            : `${value} (${(value / n).toFixed(1)})`;
        const lost = [
          ...new Set(
            run.cycles.filter((c) => !c.focusBack).map((c) => c.focusAt ?? "?"),
          ),
        ];
        return [
          String(index + 1),
          per(t?.layouts),
          per(t?.styleRecalcs),
          formatMs(t?.layoutMs),
          formatMs(t?.styleMs),
          formatMs(t?.scriptMs),
          `${run.cycles.filter((c) => c.blank).length}/${run.cycles.length}`,
          lost.length ? lost.map((item) => `\`${item}\``).join(", ") : "—",
          `${run.cycles.filter((c) => c.triggerKept === false && c.runStillInDock).length} / ${run.cycles.filter((c) => c.runStillInDock === false).length}`,
        ];
      }),
    ),
  ].join("\n");
}

function qualityMarkdown(result) {
  const rows = result.modes.map((mode) => {
    const pick = (fn) => mode.runs.map(fn);
    return [
      mode.quality,
      medMax(pick((r) => r.idle?.raf.p95)),
      medMax(
        pick((r) => r.gestures?.longtasks.count),
        (v) => (v === null ? "—" : String(v)),
      ),
      medMax(pick((r) => r.gestures?.longtasks.totalMs)),
      medMax(pick((r) => r.gestures?.longtasks.maxMs)),
      medMax(pick((r) => r.gestures?.raf.p95)),
      medMax(pick((r) => r.gestures?.raf.max)),
      [...new Set(pick((r) => r.mapDiag?.lastQuality ?? "—"))].join(", "),
      medMax(
        pick((r) => r.mapDiag?.markersRich),
        (v) => (v === null ? "—" : String(v)),
      ),
      medMax(
        pick((r) => r.inventory.enabled),
        (v) => (v === null ? "—" : String(v)),
      ),
      String(mode.runs.reduce((sum, r) => sum + r.errors.length, 0)),
    ];
  });
  const labelSets = result.modes.map((mode) => ({
    quality: mode.quality,
    labels: new Set(mode.runs.flatMap((r) => r.inventory.labels)),
  }));
  const reference = labelSets[0];
  const differences = labelSets.slice(1).map((set) => {
    const missing = [...reference.labels].filter(
      (label) => !set.labels.has(label),
    );
    const extra = [...set.labels].filter(
      (label) => !reference.labels.has(label),
    );
    return `${reference.quality} x ${set.quality}: ${missing.length === 0 && extra.length === 0 ? "mesmos comandos" : `faltam [${missing.join(", ")}], sobram [${extra.join(", ")}]`}`;
  });
  return [
    "## Completo x Leve x Automatico (P28)",
    "",
    `Perfil **pico** (${result.snapshot.deliveries} entregas, ${result.snapshot.runs} corridas), o mesmo roteiro do bench da doca (10 s parado; rolar, 5 selecoes, 8 teclas, pan + zoom) com \`rd-map-quality\` fixado antes da app. Mediana / maximo entre execucoes.`,
    "",
    markdownTable(
      [
        "modo",
        "parado: rAF p95 (ms)",
        "gestos: long tasks (n)",
        "gestos: long tasks total (ms)",
        "gestos: maior long task (ms)",
        "gestos: rAF p95 (ms)",
        "gestos: rAF max (ms)",
        "lastQuality",
        "marcadores ricos",
        "comandos habilitados",
        "erros",
      ],
      rows,
    ),
    "",
    `Comandos (rotulos habilitados na doca, abas, opcoes do mapa e ilha; numeros trocados por #): ${differences.join("; ")}.`,
  ].join("\n");
}

function hiddenMarkdown(result) {
  const w = result.returnWindow;
  return [
    `## Aba oculta por ${result.hiddenMin} min e retomada (P29)`,
    "",
    `Perfil **operacao** (${result.snapshot.deliveries} entregas, ${result.snapshot.runs} corridas). Mecanismo: ${result.mechanism}. Estado lido na pagina: oculta = \`${result.hiddenState}\`, na volta = \`${result.visibleState}\`; eventos \`visibilitychange\`: ${result.visibility.map((v) => v.state).join(" -> ") || "nenhum"}.`,
    "",
    markdownTable(
      ["medida", "valor"],
      [
        [
          "leituras de /api/delivery/* enquanto oculta",
          String(result.requests.whileHidden),
        ],
        [
          "leituras nos 5 s apos voltar",
          `${result.requests.firstFiveSecondsBack.length} (${[...new Set(result.requests.firstFiveSecondsBack)].join(", ") || "—"})`,
        ],
        [
          "primeiro quadro apos `visibilitychange` -> visible",
          `${formatMs(result.firstFrameAfterVisibleMs)} ms`,
        ],
        [
          "long tasks nos 5 s apos voltar",
          `${w?.longtasks.count ?? "—"} (total ${formatMs(w?.longtasks.totalMs)} ms, maior ${formatMs(w?.longtasks.maxMs)} ms)`,
        ],
        [
          "quadros nos 5 s apos voltar",
          `${w?.raf.frames ?? "—"} (p50 ${formatMs(w?.raf.p50)} ms, p95 ${formatMs(w?.raf.p95)} ms, max ${formatMs(w?.raf.max)} ms)`,
        ],
        [
          "motos acompanhadas / ainda no DOM na volta",
          `${result.vehicles.count} / ${result.vehicles.stillConnected}`,
        ],
        [
          "deslocamento antes de ocultar -> 200 ms apos voltar (px, p50 / p95 / max)",
          `${formatMs(result.vehicles.hiddenToReturnPx.p50)} / ${formatMs(result.vehicles.hiddenToReturnPx.p95)} / ${formatMs(result.vehicles.hiddenToReturnPx.max)}`,
        ],
        [
          "deslocamento 200 ms -> 2 s apos voltar (px, p50 / p95 / max)",
          `${formatMs(result.vehicles.returnTo2sPx.p50)} / ${formatMs(result.vehicles.returnTo2sPx.p95)} / ${formatMs(result.vehicles.returnTo2sPx.max)}`,
        ],
        [
          "loops vivos do mapa (antes / durante / depois)",
          `${result.diagBefore?.loopsAlive ?? "—"} / ${[...new Set(result.samples.map((s) => s.loopsAlive))].join(",")} / ${result.diagAfter?.loopsAlive ?? "—"}`,
        ],
        [
          "heap JS (antes / depois)",
          `${formatBytes(result.countersBefore.heapBytes)} / ${formatBytes(result.countersAfter.heapBytes)}`,
        ],
        ["erros de runtime", String(result.errors.length)],
      ],
    ),
    "",
    'Leitura: o salto grande de ocultar para voltar e a moto ja na posicao do relogio (o tempo andou enquanto a aba dormia); o deslocamento pequeno entre 200 ms e 2 s depois de voltar mostra que ela nao "replayou" os minutos perdidos numa animacao longa.',
  ].join("\n");
}

function soakMarkdown(result) {
  const first = result.samples[0];
  const last = result.samples[result.samples.length - 1];
  const every5 = result.samples.filter(
    (s) => s.minute % 5 === 0 || s.minute === 1,
  );
  const rows = every5.map((s) => [
    String(s.minute),
    formatBytes(s.heapBytes),
    String(s.nodes),
    String(s.jsEventListeners),
    s.window ? String(s.window.longtasks.count) : "—",
    s.window ? formatMs(s.window.longtasks.totalMs) : "—",
    s.window ? formatMs(s.window.raf.p95) : "—",
    String(s.diag?.loopsAlive ?? "—"),
    String(s.diag?.mapCreated ?? "—"),
    String(s.requests),
  ]);
  const heaps = result.samples.slice(1).map((s) => s.heapBytes);
  return [
    `## ${result.soakMin} minutos de operacao (P05)`,
    "",
    `Perfil **operacao**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos ${result.refreshes.map((r) => r.minute).join(", ") || "—"} (mesma semente, \`now\` novo). Contadores apos \`collectGarbage\`.`,
    "",
    markdownTable(
      [
        "minuto",
        "heap JS",
        "nos DOM",
        "ouvintes JS",
        "long tasks no minuto",
        "long tasks total (ms)",
        "rAF p95 (ms)",
        "loops do mapa",
        "mapas criados",
        "leituras acumuladas",
      ],
      rows,
    ),
    "",
    `Heap: inicio ${formatBytes(first.heapBytes)}, fim ${formatBytes(last.heapBytes)}, minimo ${formatBytes(Math.min(...heaps))}, maximo ${formatBytes(Math.max(...heaps))}. Nos DOM ${first.nodes} -> ${last.nodes}; ouvintes ${first.jsEventListeners} -> ${last.jsEventListeners}. Erros de runtime: ${result.errors.length}.`,
    "",
    `Leituras por endpoint nos ${result.soakMin} min (duble da central + duble do gate; ${result.snapshot.deliveries} entregas, ${result.snapshot.runs} corridas na tela):`,
    "",
    markdownTable(
      ["endpoint", "leituras", "por minuto"],
      (result.requestsByPath ?? [])
        .slice(0, 15)
        .map(([path, count]) => [
          path,
          String(count),
          (count / result.soakMin).toFixed(2),
        ]),
    ),
  ].join("\n");
}

const RENDERERS = {
  comandos: commandsMarkdown,
  inspetor: inspectorMarkdown,
  qualidade: qualityMarkdown,
  "aba-oculta": hiddenMarkdown,
  permanencia: soakMarkdown,
};
const RUNNERS = {
  comandos: scenarioCommands,
  inspetor: scenarioInspector,
  qualidade: scenarioQuality,
  "aba-oculta": scenarioHiddenTab,
  permanencia: scenarioSoak,
};

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const flags = parseFlags(process.argv.slice(2), [
    "scenarios",
    "runs",
    "seed",
    "hidden-min",
    "soak-min",
    "latencies",
    "idle-ms",
    "viewport",
    "out",
  ]);
  const scenarios = parseList(flags.scenarios) ?? DEFAULT_SCENARIOS;
  for (const scenario of scenarios) {
    if (!ALL_SCENARIOS.includes(scenario)) {
      throw new Error(
        `BENCH_UNKNOWN_SCENARIO: ${scenario} (use ${ALL_SCENARIOS.join(", ")})`,
      );
    }
  }
  const options = {
    runs: parseInteger(flags.runs, 3, "runs"),
    seed: parseInteger(flags.seed, 1, "seed"),
    hiddenMin: parseInteger(flags["hidden-min"], 5, "hidden-min"),
    soakMin: parseInteger(flags["soak-min"], 30, "soak-min"),
    idleMs: parseInteger(flags["idle-ms"], 10_000, "idle-ms"),
    latencies: (parseList(flags.latencies) ?? ["0", "800", "3000"]).map(
      (value) => parseInteger(value, 0, "latencies"),
    ),
    viewport: parseViewport(flags.viewport),
  };
  const outDir = resolve(
    root,
    typeof flags.out === "string" ? flags.out : DEFAULT_OUT,
  );
  const distIndex = resolve(root, "apps/web/dist/index.html");
  if (!existsSync(distIndex)) {
    process.stderr.write(
      "WEB_BUILD_MISSING: gere o build antes (pnpm --filter web build)\n",
    );
    process.exitCode = 2;
    return;
  }
  const distMtime = (await stat(distIndex)).mtime.toISOString();
  const executable = resolveChromium();
  const environment = environmentInfo(root);

  let preview = null;
  let browser = null;
  let browserCdp = null;
  let profileDirectory = null;
  let browserVersion = null;
  const written = [];
  try {
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort);
    await waitForHttp(
      `${previewUrl}/login`,
      WAIT.PREVIEW_NOT_READY,
      "PREVIEW_NOT_READY",
    );
    const port = await availablePort();
    profileDirectory = await mkdtemp(
      join(tmpdir(), "restaurant-os-bench-cenarios-"),
    );
    browser = launchChromium({
      executable,
      debuggingPort: port,
      userDataDirectory: profileDirectory,
      headful: false,
      viewport: options.viewport,
    });
    const browserOutput = captureOutput(browser);
    browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${port}/json/version`,
      timeoutMs: WAIT.BROWSER_NOT_READY,
      code: "BROWSER_NOT_READY",
      browser,
      browserOutput,
    });
    browserCdp = await CdpClient.connect(browserVersion.webSocketDebuggerUrl);
    const context = {
      browserCdp,
      port,
      previewUrl,
      fixtureScript: authenticatedQualityFixtureScript(),
      options,
    };
    for (const scenario of scenarios) {
      const startedAt = new Date().toISOString();
      const result = await RUNNERS[scenario](context);
      const document = {
        bench: "delivery-scenarios",
        version: 1,
        scenario,
        startedAt,
        finishedAt: new Date().toISOString(),
        settings: { ...options, route: ROUTE, headless: true },
        environment: {
          ...environment,
          chromium: browserVersion.Browser,
          chromiumExecutable: executable,
          distMtime,
        },
        result,
      };
      const jsonPath = await writeJsonReport(
        resolve(outDir, `cenario-${scenario}.json`),
        document,
      );
      const markdown = [
        `# Cenario \`${scenario}\` da Central de Entregas (Chromium headless real)`,
        "",
        "Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).",
        "",
        "## Ambiente",
        "",
        environmentLines(environment, {
          Chromium: `${browserVersion.Browser} (${executable})`,
          Viewport: `${options.viewport.width}×${options.viewport.height}, headless, \`--disable-gpu\``,
          "Modo do mapa":
            "leaflet (sem token Mapbox; tiles indisponiveis sem rede)",
          "Build (dist/index.html)": distMtime,
          Execucao: `${startedAt} -> ${document.finishedAt}`,
        }),
        "",
        RENDERERS[scenario](result),
        "",
        "## Limitacoes",
        "",
        "- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.",
        "- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.",
        "- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.",
        "",
        `Dados brutos: \`${jsonPath.replace(`${root}/`, "")}\`.`,
      ].join("\n");
      const mdPath = await writeMarkdownReport(
        resolve(outDir, `cenario-${scenario}.md`),
        markdown,
      );
      written.push(jsonPath, mdPath);
    }
  } finally {
    if (browserCdp) browserCdp.close();
    await stopBrowser(browser);
    await stopPreview(preview);
    if (profileDirectory)
      await rm(profileDirectory, { recursive: true, force: true }).catch(
        () => {},
      );
  }
  process.stdout.write(`\nrelatorios:\n  ${written.join("\n  ")}\n`);
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
