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
 * `/api/delivery/*`). Imagens/tiles nativos ainda podem acessar a rede;
 * para isolamento completo execute o Chromium em rede desabilitada.
 *
 * CENARIOS (`--scenarios=a,b`; padrao: todos menos `permanencia`):
 *  - `comandos` (P04, P36): no perfil pico, despachar (linha -> planejador ->
 *    confirmar) e recolher (aba Recolher -> botao do cartao) com o mapa
 *    PARADO e EM MOVIMENTO (arrasto com inercia + zoom logo antes do clique),
 *    sob latencia de 0, 800 e 3000 ms. Mede o proxy de feedback do toque
 *    (`requestAnimationFrame` + `MessageChannel`, sem comprovar pintura), as
 *    entradas de Event Timing (>= 16 ms, o minimo da API), o tempo ate a tela
 *    mostrar o comando em andamento e ate a conclusao, e as long tasks da
 *    janela do comando. O que separa rede de responsividade: o toque->proxy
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
 *    heap, nos DOM, ouvintes, long tasks, quadros e o diagnostico do mapa;
 *    desde 29/09/2026 tambem o CENSO dos ouvintes (em que alvo e tipo de
 *    evento cada degrau entrou) e, a cada `--heap-every` minutos (padrao 5,
 *    o fim de cada minuto de renovacao, na vista Saidas), o RESUMO do
 *    instantaneo do heap por construtor (contagem, bytes proprios e retidos;
 *    nenhum conteudo de string sai da pagina para o relatorio).
 *
 * Nao mede servidor real nem aparelho de loja. Mapbox exige token publico
 * valido e nao esta na fixture. GPU software e o padrao; --gpu=hardware pede
 * aceleracao e o CDP registra o renderer efetivo. CPU/RAM e eventual limite
 * do conteiner devem acompanhar a evidencia, nunca ser presumidos.
 *
 * Saida: docs/reviews/entregas-v2-2026-09-26/bench/cenario-<nome>.json e .md.
 * Flags: --scenarios=a,b --runs=N --warmup=N --seed=N --hidden-min=5 --soak-min=30
 *        --warmup=1: uma pagina excluida por celula de comandos/qualidade;
 *        as cinco medidas ficam em runs e o aquecimento separado em warmups.
 *        --heap-every=5 --heap-dump-dir=<dir> --latencies=0,800,3000
 *        --viewport=1440x900 --out=<dir> --trace=<arquivo.json>
 *        --quality=full|lite|auto (so `comandos`; padrao: o automatico)
 *        (`--heap-dump-dir` grava o `.heapsnapshot` cru, comprimido, para
 *        analise local: ele tem o conteudo das strings e nao vai para o
 *        relatorio nem para o repositorio.)
 *        (`--trace`, so no cenario `comandos`: um trace do CDP por pagina,
 *        do primeiro toque ao fim do recolher, em
 *        `<base>-comandos-<latencia>-<par|mov>-<n>.json`. O trace pesa no
 *        thread: serve para ATRIBUIR o tempo do toque, nao para medir.)
 */
import {beginInteractionTrace,inspectInteractionTrace} from './central-gesture-interaction-trace.mjs';
let commandPresentationSequence=0;
const commandPresentationFolder=resolve('.tmp/central-command-presentations-'+Date.now()+'-'+process.pid);
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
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
  requireCount,
  key,
  launchChromium,
  gpuInfo,
  mouse,
  panZoomMap,
  parseViewport,
  parseGpu,
  rectOf,
  resolveChromium,
  scrollDock,
  selectCards,
  startTrace,
  stopBrowser,
  mainThreadDelta,
  mainThreadMetrics,
  storagePinScript,
  summarizeWindow,
  traceFileFor,
  typeSearch,
  waitCount,
  waitForDocument,
  waitForMark,
  withTimeout,
} from "../scripts/bench-delivery-dock.mjs";
import {
  CdpClient,
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} from "../scripts/check-web-browser-quality.mjs";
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
} from "../scripts/lib/bench-report.mjs";
import {
  diffClasses,
  summarizeHeapSnapshot,
  topClasses,
} from "../scripts/lib/heap-snapshot-summary.mjs";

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
    // O ouvinte em CAPTURA roda antes do React; rAF + MessageChannel marca
    // uma oportunidade de feedback. Esse fence nao prova que um quadro foi
    // rasterizado/apresentado; Event Timing e trace sao evidencias separadas.
    bench.interactions = [];
    for (const type of ["pointerdown", "click", "keydown"]) {
      document.addEventListener(type, (event) => {
        const entry = { type, target: describe(event.target), deliveryId: event.target instanceof Element ? event.target.closest("[data-delivery-id]")?.getAttribute("data-delivery-id") ?? null : null, at: event.timeStamp, nextFrameMs: null, afterPaintMs: null };
        bench.interactions.push(entry);
        requestAnimationFrame((frameAt) => {
          entry.nextFrameMs = frameAt - event.timeStamp;
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            entry.afterPaintMs = performance.now() - event.timeStamp;
            channel.port1.close();
            channel.port2.close();
          };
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
// Memoria: O QUE cresce e ONDE entram os ouvintes (permanencia, 29/09/2026)
// ---------------------------------------------------------------------------

/**
 * Propriedades globais cujo retido o resumo do heap separa: o instrumento da
 * medicao (duble da central e do gate) e o diagnostico do mapa, que o
 * benchmark liga (`mawall.mapDiag`) e a loja nao.
 */
const HEAP_GLOBALS = [
  "__mawallBench",
  "__restaurantOsQuality",
  "__waiterQuality",
  "__mawallMapDiag",
];

/** O zoom do mapa agora: o nivel de ladrilho da camada de cima do Leaflet. */
const MAP_ZOOM_EXPRESSION = `(() => {
  let best = null;
  for (const level of document.querySelectorAll(".leaflet-tile-container")) {
    const tile = level.querySelector("img.leaflet-tile");
    const match = tile && /\\/(\\d+)\\/\\d+\\/\\d+\\.png/.exec(tile.src);
    if (!match) continue;
    const z = Number(level.style.zIndex || 0);
    if (!best || z > best.z) best = { z, zoom: Number(match[1]) };
  }
  return best ? best.zoom : null;
})()`;

/**
 * O instantaneo do heap por CDP, reduzido na hora ao resumo por construtor
 * (`heap-snapshot-summary.mjs`): o `.heapsnapshot` cru tem o conteudo das
 * strings (nomes e telefones da fixture) e nunca vai para disco nem para o
 * relatorio.
 */
async function heapSnapshotSummary(page, { dumpTo = null } = {}) {
  const chunks = [];
  const onMessage = (event) => {
    const text = String(event.data);
    if (!text.includes('"HeapProfiler.addHeapSnapshotChunk"')) return;
    const message = JSON.parse(text);
    if (message.method === "HeapProfiler.addHeapSnapshotChunk")
      chunks.push(message.params.chunk);
  };
  page.socket.addEventListener("message", onMessage);
  const takenAt = Date.now();
  try {
    await page.send("HeapProfiler.takeHeapSnapshot", {
      reportProgress: false,
      captureNumericValue: false,
    });
  } finally {
    page.socket.removeEventListener("message", onMessage);
  }
  const captureMs = Date.now() - takenAt;
  const raw = chunks.join("");
  // `--heap-dump-dir`: o cru, comprimido, para analise LOCAL (caminhos de
  // retencao no DevTools). Tem o conteudo das strings: nunca vai para o
  // relatorio nem para o repositorio.
  if (dumpTo) await writeFile(dumpTo, gzipSync(raw));
  const summary = summarizeHeapSnapshot(JSON.parse(raw), {
    globals: HEAP_GLOBALS,
  });
  return {
    ...summary,
    captureMs,
    analysisMs: Date.now() - takenAt - captureMs,
  };
}

/**
 * O CENSO DOS OUVINTES: todo `EventTarget` vivo no heap da pagina
 * (`Runtime.queryObjects` sobre `EventTarget.prototype` — inclui no fora do
 * documento, `AbortSignal`, `MediaQueryList`...) e os ouvintes de cada um
 * (`getEventListeners`, da API de linha de comando do DevTools). O alvo e
 * descrito so por tag e classes (codigo), nunca por texto ou atributo de
 * dado. A diferenca entre dois censos diz em que alvo e tipo de evento um
 * degrau de `jsEventListeners` entrou.
 */
const CENSUS_SCRIPT = `(() => {
  const targets = globalThis.__benchCensusTargets || [];
  delete globalThis.__benchCensusTargets;
  const describe = (target) => {
    if (target === globalThis) return "window";
    if (target === document) return "document";
    const away = typeof Node !== "undefined" && target instanceof Node && !target.isConnected ? " (fora do documento)" : "";
    if (typeof Element !== "undefined" && target instanceof Element) {
      const classes = typeof target.className === "string"
        ? target.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((name) => "." + name).join("")
        : "";
      return target.tagName.toLowerCase() + classes + away;
    }
    if (typeof Node !== "undefined" && target instanceof Node) return target.nodeName + away;
    return (target.constructor && target.constructor.name) || Object.prototype.toString.call(target);
  };
  const counts = {};
  let total = 0;
  for (const target of targets) {
    let map;
    try { map = getEventListeners(target); } catch { continue; }
    if (!map) continue;
    for (const type of Object.keys(map)) {
      const n = map[type].length;
      if (n === 0) continue;
      const key = describe(target) + " :: " + type;
      counts[key] = (counts[key] || 0) + n;
      total += n;
    }
  }
  return { total, targets: targets.length, counts };
})()`;

async function listenerCensus(page) {
  const group = "bench-listener-census";
  try {
    const prototype = await page.send("Runtime.evaluate", {
      expression: "EventTarget.prototype",
      objectGroup: group,
    });
    const found = await page.send("Runtime.queryObjects", {
      prototypeObjectId: prototype.result.objectId,
      objectGroup: group,
    });
    await page.send("Runtime.callFunctionOn", {
      objectId: found.objects.objectId,
      functionDeclaration:
        "function () { globalThis.__benchCensusTargets = this; }",
      objectGroup: group,
    });
    const response = await page.send("Runtime.evaluate", {
      expression: CENSUS_SCRIPT,
      includeCommandLineAPI: true,
      returnByValue: true,
    });
    if (response.exceptionDetails)
      return {
        error:
          response.exceptionDetails.exception?.description ??
          response.exceptionDetails.text,
      };
    return response.result.value;
  } catch (error) {
    return { error: String(error?.message ?? error) };
  } finally {
    await page
      .send("Runtime.releaseObjectGroup", { objectGroup: group })
      .catch(() => {});
  }
}

/** O que entrou e saiu entre dois censos, por alvo e tipo (maiores primeiro). */
function censusDiff(before, after, limit = 30) {
  if (!before?.counts || !after?.counts) return null;
  const keys = new Set([
    ...Object.keys(before.counts),
    ...Object.keys(after.counts),
  ]);
  const changes = [];
  for (const key of keys) {
    const delta = (after.counts[key] ?? 0) - (before.counts[key] ?? 0);
    if (delta !== 0) changes.push([key, delta]);
  }
  changes.sort(
    (a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]),
  );
  return {
    totalDelta: after.total - before.total,
    changes: changes.slice(0, limit),
  };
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
  let box = await rectOf(page, selector);
  if (!box) return null;
  // scrollIntoView desbloqueia content-visibility: a altura real dos
  // cartoes pode mover o alvo no proximo quadro. A coordenada antiga tocava
  // outra linha, e era registrada como um comando que nunca abriu painel.
  // Estabilizar o alvo e preparacao do gesto, ANTES do pointerdown medido.
  let stable = false;
  let settledFrames = 0;
  await mouse(page, "mouseMoved", box.x, box.y);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await evaluate(
      page,
      "new Promise(resolve => requestAnimationFrame(() => resolve(true)))",
    );
    const next = await rectOf(page, selector, { scroll: false });
    if (!next) return null;
    const hit = await evaluate(
      page,
      `(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      return target?.contains(document.elementFromPoint(${next.x}, ${next.y})) ?? false;
    })()`,
    );
    settledFrames =
      hit && Math.abs(next.x - box.x) < 0.5 && Math.abs(next.y - box.y) < 0.5
        ? settledFrames + 1
        : 0;
    stable = settledFrames >= 3;
    box = next;
    if (stable) break;
  }
  if (!stable) throw new Error(`BENCH_TARGET_NOT_STABLE: ${selector}`);
  const before = await bench(page, "bench.interactions.length");
  const targetGuard = await armCanonicalCommandClick(page, selector, box);
  const presentationProof = await captureCommandGesture(page, selector, box);
  const entries = await bench(page, `bench.interactions.slice(${before})`);
  const stamp = entries.find((entry) => entry.type === "pointerdown") ?? null;
  const targetProof = await verifyCanonicalCommandClick(page, targetGuard, stamp);
  return stamp ? {...stamp, targetProof, ...presentationProof} : null;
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
  // Espera o proxy rAF + MessageChannel (campo historico afterPaintMs), ou 3 s.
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
    legacyEventTimingDiagnosticOnly: true,
    presentation: pointerdown.presentation,
    nativeGesture: pointerdown.nativeGesture,
    motion: pointerdown.motion,
  };
}

// Injected into a NEW generated runner. Executed command/trace helpers stay frozen.
function commandVisualProbe(config) {
  const guard = globalThis.__canonicalCommandGuard;
  if (!guard || !['dispatch-open', 'dispatch-confirm', 'collect'].includes(guard.phase)) throw Error('COMMAND_VISUAL_PHASE_MISSING');
  const phase = guard.phase;
  const expected = guard.expected;
  const normalize = node => node?.textContent?.trim().replace(/\s+/g, ' ') ?? '';
  const initialButton = document.querySelector(config.selector);
  if (!initialButton) throw Error('COMMAND_VISUAL_TARGET_MISSING');
  const originalLabel = normalize(initialButton);
  const identities = new WeakMap(); let nextIdentity = 0;
  const visible = (selector, kind, predicate = () => true) => {
    for (const element of document.querySelectorAll(selector)) {
      if (!element.isConnected || element.closest('[hidden],[aria-hidden="true"],[inert]') || !predicate(element)) continue;
      const rect = element.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight)) continue;
      let shown = true;
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || Number(style.opacity) === 0) { shown = false; break; }
      }
      if (!shown) continue;
      if (!identities.has(element)) identities.set(element, ++nextIdentity);
      return {node: identities.get(element), kind, text: normalize(element).slice(0, 240), rect: {left: rect.left, top: rect.top, width: rect.width, height: rect.height}};
    }
    return null;
  };
  const card = `.rd-panel .rd-dock-scroll [data-run-id=${JSON.stringify(expected.collect.id)}]`;
  const row = `.rd-panel .rd-dock-scroll .rd-row[data-delivery-id=${JSON.stringify(expected.dispatch.id)}]`;
  const completed = suffix => guard.requests.some(request => request.path === suffix && request.method === 'POST' && request.status === 200);
  const sampleState = () => {
    if (phase === 'dispatch-open') {
      const headerMatches = normalize(document.querySelector('.rd-route-planner header strong')).includes(expected.dispatch.code);
      const terminal = headerMatches && visible('.rd-route-planner footer .is-primary', 'route-ready', button => !button.disabled && Boolean(document.querySelector('.rd-route-options [role="radio"]')));
      const loading = headerMatches && visible('.rd-route-loading', 'visible-route-loading', node => /Calculando/.test(normalize(node)));
      // A new, readable panel is feedback even before route data; it is not route-ready.
      const panel = headerMatches && visible('.rd-route-planner header strong', 'visible-planner-heading');
      return {feedback: loading || terminal || panel || null, terminal: terminal || null};
    }
    if (phase === 'dispatch-confirm') {
      const busy = visible('.rd-route-planner footer .is-primary', 'visible-dispatching', button => button.disabled && normalize(button) !== originalLabel && /^Despachando/.test(normalize(button)));
      // The original API fixture does not mutate its snapshot. A closed planner
      // after this exact successful POST is a local terminal, not persisted dispatch.
      const closed = !document.querySelector('.rd-route-planner') && completed('/api/delivery/' + encodeURIComponent(expected.dispatch.id) + '/dispatch');
      const terminal = closed && visible(row, 'planner-closed-after-exact-response');
      return {feedback: busy || terminal || null, terminal: terminal || null};
    }
    const busy = visible(card + ' .rd-collect-cta', 'visible-collecting', button => button.disabled && button.getAttribute('aria-busy') === 'true' && normalize(button) !== originalLabel && /^Recolhendo/.test(normalize(button)));
    const terminal = completed('/api/delivery/runs/' + encodeURIComponent(expected.collect.id) + '/collect') && visible(card + ' .rd-collect-done', 'visible-collected', node => normalize(node).length > 0);
    return {feedback: busy || terminal || null, terminal: terminal || null};
  };
  if (phase === 'dispatch-open' && document.querySelector('.rd-route-planner')) throw Error('COMMAND_PLANNER_PREEXISTS');
  if (phase === 'dispatch-confirm' && !document.querySelector('.rd-route-planner')) throw Error('COMMAND_PLANNER_MISSING_BEFORE_CONFIRM');
  const before = sampleState();
  if (before.feedback || before.terminal) throw Error('COMMAND_FEEDBACK_PREEXISTS:' + phase);
  const state = {phase, originalLabel, moving: Boolean(guard.measurementMoving), armedAt: performance.now(), before, gestures: [], wheel: [], firstFeedback: null, firstTerminal: null, timeline: [], overflow: false, preGestureStateViolation: false, sampling: {calls: 0, totalMs: 0, maxMs: 0, method: 'MutationObserver plus bounded rAF; all measured overhead retained; no discount'}};
  let lastSignature = null, active = true, frame = 0, timeout;
  const observe = () => {
    const started = performance.now();
    const current = sampleState(), at = performance.now();
    if (current.feedback && !state.firstFeedback) state.firstFeedback = {at, observation: current.feedback};
    if (current.terminal && !state.firstTerminal) state.firstTerminal = {at, observation: current.terminal};
    // Coordinates may change during the moving-map cell, but a matching node,
    // text and state do not need a new timeline entry on every sampled frame.
    const stable = value => value && {node: value.node, kind: value.kind, text: value.text};
    const signature = JSON.stringify({feedback: stable(current.feedback), terminal: stable(current.terminal)});
    if (signature !== lastSignature) {
      if (state.timeline.length >= 128) state.overflow = true;
      else state.timeline.push({at, ...current});
      lastSignature = signature;
    }
    const cost = performance.now() - started;
    state.sampling.calls++; state.sampling.totalMs += cost; state.sampling.maxMs = Math.max(state.sampling.maxMs, cost);
  };
  const onGesture = event => {
    if (event.type === 'pointerdown') {
      const now = sampleState();
      if (now.feedback || now.terminal) state.preGestureStateViolation = true;
    }
    state.gestures.push({name: event.type, stamp: event.timeStamp, trusted: event.isTrusted, mapBusy: document.querySelector('.rd-page')?.getAttribute('data-map-busy') ?? null, mapPaneClass: document.querySelector('.leaflet-map-pane')?.className ?? null});
  };
  for (const type of ['pointerdown', 'pointerup', 'click']) document.addEventListener(type, onGesture, true);
  const onWheel = event => state.wheel.push({stamp: event.timeStamp, trusted: event.isTrusted, deltaY: event.deltaY, onMap: event.target instanceof Element && Boolean(event.target.closest('.rd-map.leaflet-container'))});
  document.addEventListener('wheel', onWheel, true);
  const observer = new MutationObserver(observe);
  state.stop = () => {active = false; observer.disconnect(); cancelAnimationFrame(frame); clearTimeout(timeout); for (const type of ['pointerdown', 'pointerup', 'click']) document.removeEventListener(type, onGesture, true); document.removeEventListener('wheel', onWheel, true);};
  globalThis.__commandVisualMeasurement?.stop();
  globalThis.__commandVisualMeasurement = state;
  observe();
  observer.observe(document, {childList: true, subtree: true, attributes: true, characterData: true});
  const sampleFrame = () => {if (!active) return; observe(); frame = requestAnimationFrame(sampleFrame);};
  frame = requestAnimationFrame(sampleFrame);
  timeout = setTimeout(state.stop, config.timeoutMs);
}

async function armCommandVisualMeasurement(page, selector) {
  await evaluate(page, `(${commandVisualProbe.toString()})(${JSON.stringify({selector, timeoutMs: 15000})})`);
}

async function activateCommandCamera(page, selector, box) {
  const moving = await evaluate(page, 'Boolean(globalThis.__canonicalCommandGuard.measurementMoving)');
  if (!moving) return {required: false};
  // This follows trace startup. It adds only a trusted wheel gesture, no extra
  // pointerdown/up/click for the exact command-interaction join. The original
  // preceding fling+zoom remains identical on both artifacts. Zooming OUT by
  // one step also avoids exhausting the upper zoom bound across three commands.
  const target = await evaluate(page, `(() => {
    const map=document.querySelector('.rd-map.leaflet-container');
    if(!map)throw Error('COMMAND_WHEEL_MAP_MISSING');
    const rect=map.getBoundingClientRect();
    for(const [fx,fy] of [[.7,.75],[.6,.7],[.8,.8],[.5,.8],[.8,.5]]){
      const x=rect.left+rect.width*fx,y=rect.top+rect.height*fy,hit=document.elementFromPoint(x,y);
      if(hit&&map.contains(hit)&&!hit.closest('.leaflet-control,.leaflet-marker-icon,.leaflet-interactive'))return {x,y,fx,fy,tag:hit.tagName,className:typeof hit.className==='string'?hit.className:null};
    }
    throw Error('COMMAND_WHEEL_MAP_OCCLUDED');
  })()`);
  await mouse(page, 'mouseMoved', target.x, target.y);
  await mouse(page, 'mouseWheel', target.x, target.y, {deltaX: 0, deltaY: 120});
  const deadline = Date.now() + 1500;
  let active = false;
  while (Date.now() < deadline) {
    active = await evaluate(page, `Boolean(document.querySelector('.rd-page')?.getAttribute('data-map-busy')?.split(' ').includes('camera')&&document.querySelector('.leaflet-map-pane.leaflet-zoom-anim'))`);
    if (active) break;
    await delay(5);
  }
  if (!active) throw Error('COMMAND_CAMERA_NOT_ACTIVE_AFTER_NATIVE_WHEEL');
  const check = await evaluate(page, `(() => {
    const target=document.querySelector(${JSON.stringify(selector)}),hit=document.elementFromPoint(${box.x},${box.y});
    const rect=target?.getBoundingClientRect();
    return {hit:Boolean(target&&!target.disabled&&hit&&target.contains(hit)),centerUnchanged:Boolean(rect&&Math.abs(rect.left+rect.width/2-${box.x})<.5&&Math.abs(rect.top+rect.height/2-${box.y})<.5),camera:document.querySelector('.rd-page')?.getAttribute('data-map-busy')?.split(' ').includes('camera')??false,zoomAnimation:Boolean(document.querySelector('.leaflet-map-pane.leaflet-zoom-anim'))};
  })()`);
  if (!check.hit || !check.centerUnchanged || !check.camera || !check.zoomAnimation) throw Error('COMMAND_CAMERA_TARGET_NOT_READY:' + JSON.stringify(check));
  return {required: true, target, deltaY: 120, check, method: 'same native wheel after trace startup, camera+zoom class confirmed, original command target re-hit-tested without scrolling'};
}

async function captureCommandGesture(page, selector, box) {
  await armCommandVisualMeasurement(page, selector);
  const frameId = (await page.send('Page.getFrameTree')).frameTree.frame.id;
  const capture = await beginInteractionTrace(page);
  const tracePath = resolve(commandPresentationFolder, 'gesture-' + (++commandPresentationSequence) + '.json');
  await mkdir(commandPresentationFolder, {recursive: true});
  let sample;
  let motion;
  try {
    motion = await activateCommandCamera(page, selector, box);
    await click(page, box.x, box.y);
    await delay(350);
    sample = await evaluate(page, '({gestures:globalThis.__commandVisualMeasurement.gestures,wheel:globalThis.__commandVisualMeasurement.wheel,moving:globalThis.__commandVisualMeasurement.moving})');
  } finally {
    await capture.stop(tracePath);
  }
  if (sample.moving) {
    const down = sample.gestures.filter(event => event.name === 'pointerdown');
    if (down.length !== 1 || !down[0].mapBusy?.split(' ').includes('camera') || !down[0].mapPaneClass?.split(' ').includes('leaflet-zoom-anim') || sample.wheel.length !== 1 || !sample.wheel[0].trusted || !sample.wheel[0].onMap || sample.wheel[0].deltaY !== 120 || sample.wheel[0].stamp >= down[0].stamp) throw Error('COMMAND_NOT_DURING_NATIVE_CAMERA_MOTION:' + JSON.stringify(sample));
  }
  const presentation = await inspectInteractionTrace(tracePath, sample, frameId);
  return {presentation, nativeGesture: sample, motion};
}

function joinCommandFeedback(tap, observed) {
  const traced = tap.presentation;
  const down = traced?.paired.find(event => event.type === 'pointerdown');
  const clickProof = traced?.proofs.find(event => event.type === 'click');
  const native = tap.nativeGesture?.gestures ?? [];
  const trusted = ['pointerdown', 'pointerup', 'click'].every(type => native.filter(event => event.name === type && event.trusted).length === 1) && native.length === 3;
  let proof = {confirmed: false, reason: 'exact-gesture-presentation-not-proven'};
  if (!traced?.presentationConfirmed || !trusted || !clickProof?.confirmed) return proof;
  const originUs = down.startUs - down.stamp * 1000;
  const presentationUs = clickProof.presentationUs;
  const pagePresentationMs = (presentationUs - originUs) / 1000;
  if (![originUs, presentationUs, pagePresentationMs, down.startUs, tap.at].every(Number.isFinite) || pagePresentationMs < tap.at) return {...proof, reason: 'nonfinite-or-negative-clock'};
  const atPresentation = observed.timeline.filter(entry => entry.at <= pagePresentationMs).at(-1);
  const observation = atPresentation?.terminal ?? atPresentation?.feedback;
  if (!observation || !Number.isFinite(atPresentation.at) || atPresentation.at < tap.at) return {...proof, reason: 'no-visible-new-feedback-before-exact-presentation', originUs, presentationUs, pagePresentationMs};
  return {confirmed: true, kind: observation.kind, observation, observedAt: atPresentation.at, observedUs: originUs + atPresentation.at * 1000, originUs, presentationUs, pagePresentationMs, durationMs: (presentationUs - down.startUs) / 1000, maximumInteractionEndpointMs: traced.maximumEventEndpointMs, nextObservationAt: observed.timeline.find(entry => entry.at > pagePresentationMs)?.at ?? null, reason: 'new-visible-dom-state-before-same-exact-click-presentation'};
}

async function finishCommandVisualMeasurement(page, tap, latencyMs) {
  if (!tap) throw Error('COMMAND_VISUAL_GESTURE_MISSING');
  const deadline = Date.now() + latencyMs + 8000;
  let terminal = false;
  while (Date.now() < deadline) {
    terminal = await evaluate(page, 'Boolean(globalThis.__commandVisualMeasurement.firstTerminal)');
    if (terminal) break;
    await delay(40);
  }
  const observed = await evaluate(page, `(() => {const state=globalThis.__commandVisualMeasurement;state.stop();const {stop,...serializable}=state;return serializable;})()`);
  if (!terminal || observed.overflow || observed.preGestureStateViolation || ![tap.at, observed.firstFeedback?.at, observed.firstTerminal?.at].every(Number.isFinite) || observed.firstFeedback.at < tap.at || observed.firstTerminal.at < tap.at) throw Error('COMMAND_VISIBLE_OUTCOME_INVALID:' + JSON.stringify(observed));
  const feedbackPresentation = joinCommandFeedback(tap, observed);
  return {observed, feedbackDomMs: observed.firstFeedback.at - tap.at, terminalDomMs: observed.firstTerminal.at - tap.at, feedbackPresentation, limit: 'Visible DOM observation is not paint by itself. Presentation requires same exact native gesture and no fallback; API fixture terminal remains local. Trace and sampler overhead is included.'};
}

function commandPresentationSummary(cells) {
  const nearest = values => values.slice().sort((a,b) => a-b)[Math.ceil(values.length * .95)-1] ?? null;
  const actions = ['dispatch-open', 'dispatch-confirm', 'collect'];
  const get = (run, action) => action === 'dispatch-open' ? run.dispatch.open : action === 'dispatch-confirm' ? run.dispatch.confirm : run.collect;
  return {
    method: 'Separate new instrumented canonical matrix on BOTH artifacts; 1 excluded warmup +5 retained per latency/motion cell; nearest-rank p95 (five => maximum). No sampling retries, null substitution, overhead discount or pooling across positions/cells. Legacy nearby EventTiming is diagnostic. Missing proof is unknown, not a functional failure or pass.',
    rawTraceFolder: commandPresentationFolder,
    cells: cells.flatMap(cell => actions.map(action => {
      const values = cell.runs.map(run => get(run, action));
      const proofs = values.map(value => value.visual?.feedbackPresentation);
      const complete = values.length === 5 && proofs.every(proof => proof?.confirmed && Number.isFinite(proof.durationMs)) && values.every(value => Number.isFinite(value.interaction?.presentation?.maximumEventEndpointMs));
      const durations = complete ? proofs.map(proof => proof.durationMs) : [];
      return {latencyMs: cell.latencyMs, moving: cell.moving, action, samples: values.length, presented: proofs.filter(proof => proof?.confirmed).length, coverageComplete: complete, feedbackPresentationP95Ms: complete ? nearest(durations) : null, feedbackPresentationMaxMs: complete ? Math.max(...durations) : null, interactionEndpointP95Ms: complete ? nearest(values.map(value => value.interaction.presentation.maximumEventEndpointMs)) : null, localBudget200MsPassed: complete ? nearest(durations) <= 200 && nearest(values.map(value => value.interaction.presentation.maximumEventEndpointMs)) <= 200 : null, feedbackDomP95Ms: values.length === 5 ? nearest(values.map(value => value.visual.feedbackDomMs)) : null, terminalDomP95Ms: values.length === 5 ? nearest(values.map(value => value.visual.terminalDomMs)) : null, cameraReasonAtPointerdownCount: values.filter(value => value.interaction?.nativeGesture?.gestures.find(event => event.name === 'pointerdown')?.mapBusy?.split(' ').includes('camera')).length, motionLimit: 'moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name', missing: proofs.map((proof,index) => proof?.confirmed ? null : {run:index+1,reason:proof?.reason??'missing-proof'}).filter(Boolean)};
    })),
  };
}

function chooseCanonicalCommandTargets(snapshot) {
  const order = (a, b) => a.id.localeCompare(b.id);
  const delivery = snapshot.deliveries.filter(row => row.status === 'ASSIGNED' && row.courierId).sort(order)[0];
  const run = snapshot.runs.filter(row => row.phase === 'AT_STORE' && row.collect?.eligible && row.collect.blockers.length === 0 && row.collect.unknown.length === 0 && Number.isSafeInteger(row.collect.expectedCashCents)).sort(order)[0];
  const stop = run && snapshot.deliveries.find(row => run.stopIds.includes(row.id));
  if (!delivery || !run || !stop || !/^FX-\d{6}$/.test(delivery.code) || !/^FX-\d{6}$/.test(stop.code)) throw Error('CANONICAL_COMMAND_TARGET_MISSING');
  return {
    dispatch: {id: delivery.id, code: delivery.code, courierId: delivery.courierId, routeIndex: 0},
    collect: {id: run.id, code: stop.code, summaryVersion: run.collect.summaryVersion, expectedCashCents: run.collect.expectedCashCents, version: run.version, stopIds: [...run.stopIds]},
    fullFixture: {deliveries: snapshot.deliveries.length, runs: snapshot.runs.length, deliveryIds: snapshot.deliveries.map(row => row.id).sort(), runIds: snapshot.runs.map(row => row.id).sort()},
    policy: 'First ID-sorted ASSIGNED delivery with courier; first ID-sorted AT_STORE run with no blockers/unknown money. Same IDs/search gestures on both builds. No per-build DOM selection and no fixture thinning.',
  };
}

async function installCanonicalCommandGuard(page, targets) {
  await evaluate(page, `(() => {
    const expected=${JSON.stringify(targets)};
    const guard=globalThis.__canonicalCommandGuard={expected,requests:[],clicks:[],phase:null,armed:null};
    const previous=globalThis.fetch;
    globalThis.fetch=(input,init={})=>{
      const url=new URL(typeof input==='string'?input:input.url,location.href);
      const method=String(init.method||input?.method||'GET').toUpperCase();
      if(url.origin!==location.origin||method==='GET'||!url.pathname.startsWith('/api/'))return previous(input,init);
      let body=null,parseError=null;
      try{if(init.body!==undefined)body=JSON.parse(String(init.body));}catch(error){parseError=String(error);}
      const headers=new Headers(init.headers||input?.headers||{});
      const request={path:url.pathname,method,body,parseError,ifMatch:headers.get('If-Match'),hasIdempotencyKey:Boolean(headers.get('Idempotency-Key')),at:performance.now(),status:null};
      guard.requests.push(request);
      return previous(input,init).then(response=>{request.status=response.status;return response;});
    };
    document.addEventListener('pointerdown',event=>{
      if(!guard.armed)return;
      const target=document.querySelector(guard.armed.selector);
      const node=event.target instanceof Element?event.target:null;
      guard.clicks.push({phase:guard.phase,selector:guard.armed.selector,at:event.timeStamp,trusted:event.isTrusted,targetMatches:Boolean(target&&node&&target.contains(node)),deliveryId:node?.closest('[data-delivery-id]')?.getAttribute('data-delivery-id')??null,runId:node?.closest('[data-run-id]')?.getAttribute('data-run-id')??null});
    },true);
  })()`);
}

async function commandMapFootprint(page) {
  return bench(page, `(() => {const counts=bench.counts(),diag=bench.mapDiag();return {leafletContainers:counts.leafletContainers,mapboxCanvases:counts.mapboxCanvases,vehicleMarkers:counts.vehicleMarkers,markers:diag&&Number.isFinite(diag.markersRich)&&Number.isFinite(diag.markersLight)?diag.markersRich+diag.markersLight:null,uncoveredStops:diag?.uncoveredStops??null};})()`);
}

async function prepareCanonicalCommandTarget(page, targets, kind) {
  const target=targets[kind];
  const before=await commandMapFootprint(page);
  if(before.leafletContainers!==1||!Number.isFinite(before.markers))throw Error('COMMAND_MAP_FOOTPRINT_UNAVAILABLE');
  const tab=kind==='dispatch'?'pending':'collect';
  if(!await clickSelector(page,`.rd-tabs .rd-tab[data-tone="${tab}"]`))throw Error('COMMAND_TAB_MISSING:'+tab);
  if(!(await typeSearch(page,'')).done)throw Error('COMMAND_SEARCH_INPUT_MISSING');
  await key(page,{key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2,commands:['selectAll']});
  await key(page,{key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
  if(await evaluate(page,"document.querySelector('.rd-triage-search input')?.value")!=='')throw Error('COMMAND_SEARCH_NOT_EMPTY');
  for(const character of target.code){
    const code=character==='-'?'Minus':/\d/.test(character)?`Digit${character}`:`Key${character.toUpperCase()}`;
    await key(page,{key:character,code,text:character,windowsVirtualKeyCode:character==='-'?189:character.toUpperCase().charCodeAt(0)});
    await delay(120);
  }
  const scope=kind==='dispatch'?`.rd-row[data-delivery-id=${JSON.stringify(target.id)}]`:`.rd-run-card[data-run-id=${JSON.stringify(target.id)}]`;
  const selector=`.rd-panel .rd-dock-scroll ${scope} ${kind==='dispatch'?'.rd-btn-act:not([aria-expanded])':'.rd-collect-cta'}`;
  await requireCount(page,selector,count=>count===1,5000);
  const targetState=await evaluate(page,`(() => {const button=document.querySelector(${JSON.stringify(selector)});return {query:document.querySelector('.rd-triage-search input')?.value,enabled:Boolean(button&&!button.disabled),deliveryId:button?.closest('[data-delivery-id]')?.getAttribute('data-delivery-id')??null,runId:button?.closest('[data-run-id]')?.getAttribute('data-run-id')??null};})()`);
  if(targetState.query!==target.code||!targetState.enabled||(kind==='dispatch'?targetState.deliveryId:targetState.runId)!==target.id)throw Error('CANONICAL_COMMAND_TARGET_NOT_ENABLED:'+JSON.stringify(targetState));
  const after=await commandMapFootprint(page);
  if(JSON.stringify(before)!==JSON.stringify(after))throw Error('COMMAND_PREPARATION_CHANGED_MAP_UNIVERSE:'+JSON.stringify({before,after}));
  await evaluate(page,`globalThis.__canonicalCommandGuard.phase=${JSON.stringify(kind==='dispatch'?'dispatch-open':'collect')};true`);
  return {target,selector,targetState,mapBefore:before,mapAfter:after,preparationExcluded:true,script:'select tab; focus search; Ctrl+A/Backspace; type full FX code with native keys; await exact enabled ID; retain full map'};
}

async function armCanonicalCommandClick(page, selector, box) {
  return evaluate(page, `(() => {
    const guard=globalThis.__canonicalCommandGuard;
    if(!guard)return null;
    const selector=${JSON.stringify(selector)},nodes=document.querySelectorAll(selector),target=nodes[0],hit=document.elementFromPoint(${box.x},${box.y});
    if(nodes.length!==1||!target||target.disabled||!hit||!target.contains(hit))throw Error('COMMAND_HIT_TEST_FAILED');
    const deliveryId=target.closest('[data-delivery-id]')?.getAttribute('data-delivery-id')??null;
    const runId=target.closest('[data-run-id]')?.getAttribute('data-run-id')??null;
    if(guard.phase==='dispatch-open'&&deliveryId!==guard.expected.dispatch.id)throw Error('COMMAND_WRONG_DELIVERY_TARGET');
    if(guard.phase==='collect'&&runId!==guard.expected.collect.id)throw Error('COMMAND_WRONG_RUN_TARGET');
    if(guard.phase==='dispatch-confirm'){
      const options=guard.requests.filter(r=>r.path==='/api/delivery/'+encodeURIComponent(guard.expected.dispatch.id)+'/route-options');
      if(options.length!==1||options[0].status!==200||!target.closest('.rd-route-planner'))throw Error('COMMAND_PLANNER_TARGET_UNPROVEN');
    }
    guard.armed={selector};
    return {phase:guard.phase,deliveryId,runId,clickIndex:guard.clicks.length,selector,x:${box.x},y:${box.y}};
  })()`);
}

async function verifyCanonicalCommandClick(page, guard, stamp) {
  if(!guard)return null;
  const clicks=await evaluate(page,`(() => {const guard=globalThis.__canonicalCommandGuard;guard.armed=null;return guard.clicks.slice(${guard.clickIndex});})()`);
  const event=clicks[0];
  if(clicks.length!==1||!event?.trusted||!event.targetMatches||!stamp||Math.abs(event.at-stamp.at)>0.001||event.phase!==guard.phase||(guard.phase==='dispatch-open'&&event.deliveryId!==guard.deliveryId)||(guard.phase==='collect'&&event.runId!==guard.runId))throw Error('COMMAND_NATIVE_POINTER_TARGET_MISMATCH');
  return {...guard,event};
}

async function verifyCanonicalCommands(page, targets, dispatch, collect, commands, errors) {
  const evidence=await evaluate(page,'({requests:globalThis.__canonicalCommandGuard.requests,clicks:globalThis.__canonicalCommandGuard.clicks})');
  const optionsPath=`/api/delivery/${encodeURIComponent(targets.dispatch.id)}/route-options`;
  const dispatchPath=`/api/delivery/${encodeURIComponent(targets.dispatch.id)}/dispatch`;
  const collectPath=`/api/delivery/runs/${encodeURIComponent(targets.collect.id)}/collect`;
  const exact=path=>evidence.requests.filter(request=>request.path===path);
  if(!dispatch.ok||!collect.ok||errors.length||dispatch.target!==targets.dispatch.id||collect.runId!==targets.collect.id||evidence.requests.length!==3||[optionsPath,dispatchPath,collectPath].some(path=>exact(path).length!==1))throw Error('CANONICAL_COMMAND_COUNTS_OR_OUTCOME_FAILED:'+JSON.stringify(evidence));
  if(evidence.requests.some(request=>request.method!=='POST'||request.status!==200||request.parseError))throw Error('CANONICAL_COMMAND_TRANSPORT_FAILED');
  const dispatchBody=exact(dispatchPath)[0].body;
  if(!dispatchBody||dispatchBody.routeIndex!==0||Object.keys(dispatchBody).some(name=>name!=='routeIndex'))throw Error('CANONICAL_DISPATCH_BODY_MISMATCH:'+JSON.stringify(dispatchBody));
  const collected=exact(collectPath)[0],body=collected.body;
  if(!body||body.summaryVersion!==targets.collect.summaryVersion||body.expectedCashCents!==targets.collect.expectedCashCents||('receivedCashCents'in body&&body.receivedCashCents!==targets.collect.expectedCashCents)||(body.resolutions?.length??0)!==0||(body.note??'')!==''||Object.keys(body).some(name=>!['summaryVersion','expectedCashCents','receivedCashCents','resolutions','note'].includes(name))||collected.ifMatch!==`"${targets.collect.version}"`||!collected.hasIdempotencyKey)throw Error('CANONICAL_COLLECT_BODY_OR_VERSION_MISMATCH:'+JSON.stringify(collected));
  if(commands.length!==2||commands.filter(command=>command.kind==='dispatch'&&command.id===targets.dispatch.id).length!==1||commands.filter(command=>command.kind==='collect'&&command.id===targets.collect.id).length!==1)throw Error('CANONICAL_COMMAND_EFFECT_COUNT_MISMATCH');
  return {passed:true,targets,evidence,limits:'Synthetic API preserves its original snapshot after mutations. This proves exact user command target/body/count and local UI outcome, not persistence or financial integration.'};
}

async function measureDispatch(page, { latencyMs, moving, targets }) {
  const preparation = await prepareCanonicalCommandTarget(page, targets, "dispatch");
  await evaluate(page, `globalThis.__canonicalCommandGuard.measurementMoving=${JSON.stringify(moving)};true`);
  const target = targets.dispatch.id;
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
  const openVisual = await finishCommandVisualMeasurement(page, openTap, latencyMs);
  const plannerOpen = await waitCondition(page, "plannerOpen", 5_000);
  const plannerReady = await waitCondition(
    page,
    "plannerReady",
    latencyMs + WAIT.CONDITION_SLACK,
  );
  if (!plannerReady || plannerReady.metAt === null) {
    return {
      ok: false,
      reason: "planejador sem rota para confirmar",
      target,
      openTap,
      openInteraction,
      plannerOpen,
      diagnostics: await evaluate(
        page,
        `({
        planner: document.querySelector(".rd-route-planner")?.innerText ?? null,
        requests: globalThis.__mawallBench?.requests?.slice(-12) ?? [],
        errors: globalThis.__mawallBench?.errors ?? []
        , interactions: globalThis.__mawallBench?.interactions?.slice(-8) ?? []
      })`,
      ),
    };
  }
  await delay(250);
  await evaluate(page, `globalThis.__canonicalCommandGuard.phase="dispatch-confirm";true`);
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
  const confirmVisual = await finishCommandVisualMeasurement(page, confirmTap, latencyMs);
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
    preparation,
    open: {
      interaction: openInteraction,
      visual: openVisual,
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
      visual: confirmVisual,
      busyMs: since(busy),
      doneMs: since(done),
    },
    window: summarizeWindow(window),
  };
}

async function measureCollect(page, { latencyMs, moving, targets }) {
  const preparation = await prepareCanonicalCommandTarget(page, targets, "collect");
  await evaluate(page, `globalThis.__canonicalCommandGuard.measurementMoving=${JSON.stringify(moving)};true`);
  const runId = targets.collect.id;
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
  const visual = await finishCommandVisualMeasurement(page, tap, latencyMs);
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
    preparation,
    interaction,
    visual,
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
  if(options.trace)throw Error("PRESENTATION_RUNNER_NO_NESTED_TRACE");
  const targets = chooseCanonicalCommandTargets(snapshot);
  const cells = [];
  for (const latencyMs of options.latencies) {
    for (const moving of [false, true]) {
      const runs = [];
      const warmups = [];
      for (let run = 0; run < options.runs + options.warmup; run += 1) {
        const warmup = run < options.warmup;
        const runIndex = warmup ? run + 1 : run - options.warmup + 1;
        const opened = await openPage(context, {
          snapshot,
          quality: options.commandQuality,
        });
        try {
          await installCanonicalCommandGuard(opened.page, targets);
          await bench(opened.page, `(bench.latencyMs = ${latencyMs})`);
          const tracing =
            options.trace && !warmup ? await startTrace(opened.page) : null;
          const dispatch = await measureDispatch(opened.page, {
            latencyMs,
            moving,
            targets,
          });
          await delay(400);
          const collect = await measureCollect(opened.page, {
            latencyMs,
            moving,
            targets,
          });
          const traceFile = tracing
            ? await tracing.stop(
                traceFileFor(
                  options.trace,
                  `comandos-${latencyMs}-${moving ? "mov" : "par"}`,
                  runIndex,
                ),
              )
            : null;
          const errors = await runtimeErrors(opened.page);
          const commands = await bench(opened.page, "bench.commands");
          const commandProof = await verifyCanonicalCommands(opened.page, targets, dispatch, collect, commands, errors);
          (warmup ? warmups : runs).push({
            dispatch,
            collect,
            errors,
            commands,
            commandProof,
            traceFile,
          });
          process.stdout.write(
            `[comandos] latencia ${latencyMs} ms, mapa ${moving ? "em movimento" : "parado"}, ${warmup ? "aquecimento" : "execucao"} ${runIndex}: ` +
              `despachar toque->proxy ${formatMs(dispatch.confirm?.interaction?.afterPaintMs)} ms, em andamento ${formatMs(dispatch.confirm?.busyMs)} ms, concluido ${formatMs(dispatch.confirm?.doneMs)} ms · ` +
              `recolher toque->proxy ${formatMs(collect.interaction?.afterPaintMs)} ms, em andamento ${formatMs(collect.busyMs)} ms, concluido ${formatMs(collect.doneMs)} ms\n`,
          );
        } finally {
          await opened.close();
        }
      }
      cells.push({ latencyMs, moving, runs, warmups });
    }
  }
  return {
    profile: "pico",
    targets,
    presentationSummary: commandPresentationSummary(cells),
    quality: options.commandQuality ?? "auto",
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
      await requireCount(
        page,
        ".rd-panel .rd-dock-scroll .rd-run-card",
        (count) => count > 0,
        5_000,
      );
      await delay(800);
      const readCanonical = () =>
        bench(
          page,
          `({
        activeTab: document.querySelector('.rd-tabs .rd-tab[aria-pressed="true"]')?.getAttribute('data-tone') ?? null,
        search: document.querySelector('.rd-triage-search input')?.value ?? null,
        inspectorCount: document.querySelectorAll('#rd-inspector').length,
        runIds: Array.from(document.querySelectorAll('.rd-panel .rd-dock-scroll .rd-run-card')).map((node) => node.dataset.runId),
        leafletMaps: document.querySelectorAll('.rd-map.leaflet-container').length,
        mapboxCanvases: document.querySelectorAll('.mapboxgl-canvas').length,
        bodyOverflow: document.body.style.overflow,
      })`,
        );
      const canonicalBefore = await readCanonical();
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
      const canonicalAfterInspector = await readCanonical();
      const tabs = await heapCycles(page, 20);
      const afterTabs = await domCounters(page);
      const canonicalAfterTabs = await readCanonical();
      const changedKeys = (after) =>
        Object.keys(canonicalBefore).filter(
          (key) =>
            JSON.stringify(canonicalBefore[key]) !== JSON.stringify(after[key]),
        );
      const errors = await runtimeErrors(page);
      runs.push({
        before,
        afterInspector,
        afterTabs,
        cycles,
        tabs,
        errors,
        mainThread,
        canonical: {
          before: canonicalBefore,
          afterInspector: canonicalAfterInspector,
          afterTabs: canonicalAfterTabs,
          changedAfterInspector: changedKeys(canonicalAfterInspector),
          changedAfterTabs: changedKeys(canonicalAfterTabs),
        },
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
    const warmups = [];
    for (let run = 0; run < options.runs + options.warmup; run += 1) {
      const warmup = run < options.warmup;
      const runIndex = warmup ? run + 1 : run - options.warmup + 1;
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
        (warmup ? warmups : runs).push({
          inventory,
          idle: summarizeWindow(idle),
          gestures: summarizeWindow(gestures),
          mapDiag,
          counts,
          errors,
        });
        process.stdout.write(
          `[qualidade] ${quality} ${warmup ? "aquecimento" : "execucao"} ${runIndex}: parado rAF p95 ${formatMs(summarizeWindow(idle)?.raf.p95)} ms · gestos ${summarizeWindow(gestures)?.longtasks.count} long tasks (${formatMs(summarizeWindow(gestures)?.longtasks.totalMs)} ms), rAF p95 ${formatMs(summarizeWindow(gestures)?.raf.p95)} ms · comandos habilitados ${inventory.enabled} · lastQuality ${mapDiag?.lastQuality ?? "—"}\n`,
        );
      } finally {
        await opened.close();
      }
    }
    modes.push({ quality, runs, warmups });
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
  const profile = options.soakProfile;
  let now = new Date().toISOString();
  let snapshot = generateDeliverySnapshot(profile, options.seed, { now });
  const opened = await openPage(context, { snapshot, mutations: false });
  const { page } = opened;
  const samples = [];
  const refreshes = [];
  const requestTotals = new Map();
  let fixtureRequests = 0;
  const drainRequests = async () => {
    const batch = await bench(
      page,
      `(() => {
        const fixtureCount = bench.requests.length;
        const gate = globalThis.__restaurantOsQuality?.requests || [];
        const counts = {};
        for (const list of [bench.requests, gate]) {
          for (const request of list) {
            const path = request.method + " " + request.path;
            counts[path] = (counts[path] || 0) + 1;
          }
          list.length = 0;
        }
        return { fixtureCount, counts };
      })()`,
    );
    fixtureRequests += batch.fixtureCount;
    for (const [path, count] of Object.entries(batch.counts))
      requestTotals.set(path, (requestTotals.get(path) || 0) + count);
    return fixtureRequests;
  };
  /*
   * O QUE CRESCE (29/09/2026). A permanencia de 30 min ficou inconclusiva
   * (heap subindo ~50 KiB/min, degrau unico de +42 ouvintes no minuto 28).
   * Agora cada minuto tambem leva o censo dos ouvintes (onde entraram), e os
   * pontos comparaveis — o fim de cada minuto de renovacao do instantaneo, na
   * mesma vista (Saidas, depois do roteiro), ~1 min depois da troca — levam o
   * resumo do instantaneo do heap por construtor.
   */
  const heapSnapshots = [];
  const heapClasses = [];
  const startedAt = new Date().toISOString();
  const checkpoint = (status, error = null) =>
    writeJsonReport(
      resolve(context.outDir, "cenario-permanencia-progress.json"),
      {
        bench: "delivery-scenarios",
        scenario: "permanencia",
        status,
        startedAt,
        capturedAt: new Date().toISOString(),
        settings: options,
        environment: context.environment,
        profile,
        completedMinutes: samples.at(-1)?.minute ?? 0,
        error,
        snapshot: snapshotSummary(snapshot),
        instrumentation: {
          requestHistory:
            "Drained each minute into bounded endpoint totals outside the page",
          fixtureRequests,
          requestsByPath: [...requestTotals],
        },
        refreshes,
        samples,
        heapSnapshots,
      },
    );
  if (options.heapDumpDir)
    await mkdir(options.heapDumpDir, { recursive: true });
  const takeHeap = async (minute) => {
    /*
     * A MESMA CAMERA EM TODO PONTO COMPARAVEL. O pan do roteiro deriva o
     * centro a cada minuto e o zoom final varia com o tempo das rodinhas; o
     * Leaflet guarda as polilinhas no nivel de detalhe do zoom (pontos
     * projetados por nivel), e na permanencia de 60 min isso sozinho oscilou
     * ~1 MiB entre pontos. "Centralizar" (o botao da tela) leva ao mesmo
     * enquadramento antes de cada instantaneo.
     */
    const recentered = await clickSelector(
      page,
      ".rd-map-controls .rd-map-control",
    );
    await delay(1_500);
    const mapZoom = await bench(page, MAP_ZOOM_EXPRESSION);
    // O CONTADOR CONTRA O HEAP, NO MESMO INSTANTE: `jsEventListeners` depois
    // do `collectGarbage` e, logo em seguida, quantos `EventListener` o
    // instantaneo acha ALCANCAVEIS. A diferenca e ouvinte que nenhum objeto
    // vivo segura — o degrau do contador sem retencao por tras.
    const counterBefore = await domCounters(page);
    const summary = await heapSnapshotSummary(page, {
      dumpTo: options.heapDumpDir
        ? join(
            options.heapDumpDir,
            `permanencia-min-${String(minute).padStart(3, "0")}.heapsnapshot.gz`,
          )
        : null,
    });
    const previous = heapClasses.at(-1) ?? null;
    heapClasses.push({ minute, classes: summary.classes });
    heapSnapshots.push({
      minute,
      recentered,
      mapZoom,
      listenersCounter: counterBefore.jsEventListeners,
      listenersReachable: summary.classes.get("EventListener")?.count ?? null,
      nodes: summary.nodes,
      totalBytes: summary.totalBytes,
      detachedDomNodes: summary.detachedDomNodes,
      globals: summary.globals,
      captureMs: summary.captureMs,
      analysisMs: summary.analysisMs,
      topRetained: topClasses(summary.classes, "retainedBytes", 30),
      topCount: topClasses(summary.classes, "count", 20),
      sincePrevious: previous
        ? {
            from: previous.minute,
            retained: diffClasses(
              previous.classes,
              summary.classes,
              "retainedBytes",
              15,
            ),
            count: diffClasses(previous.classes, summary.classes, "count", 15),
          }
        : null,
    });
    return summary;
  };
  const heapDue = (minute) =>
    options.heapEvery > 0 &&
    (minute === 0 ||
      minute % options.heapEvery === 0 ||
      minute === options.soakMin);
  try {
    // A permanencia nao consulta corpos CDP. NetworkResourcesData guardava
    // respostas de tiles no heap do renderer; desligar o dominio libera so
    // essa instrumentacao, sem impedir rede/fetch/cache ou alterar o app.
    await page.send("Network.disable");
    const started = Date.now();
    await drainRequests();
    const baseline = await domCounters(page);
    let census = await listenerCensus(page);
    const baselineCensus = census;
    samples.push({
      minute: 0,
      ...baseline,
      window: null,
      diag: await bench(page, "bench.mapDiag()"),
      requests: fixtureRequests,
      census: census?.error
        ? { error: census.error }
        : { total: census.total, targets: census.targets },
    });
    if (heapDue(0)) await takeHeap(0);
    await checkpoint("running");
    for (let minute = 1; minute <= options.soakMin; minute += 1) {
      if (minute % 5 === 0) {
        // Instantaneo renovado: mesma semente, `now` novo. Troca em voo pelo
        // duble (a proxima leitura da tela ve o novo).
        now = new Date().toISOString();
        snapshot = generateDeliverySnapshot(profile, options.seed, { now });
        const json = JSON.stringify(snapshot);
        await evaluate(
          page,
          `(() => { globalThis.__mawallBench.swapSnapshot(JSON.parse(${JSON.stringify(json)})); return true; })()`,
        );
        refreshes.push({ minute, now });
      }
      // O INSTRUMENTO NAO PODE SER A SUBIDA (29/09/2026). Os registros de
      // toque e de Event Timing da pagina (`bench.interactions`,
      // `bench.eventTimings`, `bench.keyPaint`) sao dos cenarios de comando;
      // a permanencia nao le nenhum, e na de 60 min eles somavam ~30 KiB/min
      // ao heap medido. Cada minuto comeca com eles vazios.
      await bench(
        page,
        "(bench.interactions.length = 0, bench.eventTimings.length = 0, bench.keyPaint.length = 0, true)",
      );
      await bench(page, `bench.startWindow("minute")`);
      const routineStart = Date.now();
      await shortRoutine(page, minute);
      const target = started + minute * 60_000;
      const wait = target - Date.now();
      if (wait > 0) await delay(wait);
      const window = await bench(page, `bench.stopWindow("minute")`);
      await drainRequests();
      const counters = await domCounters(page);
      const nextCensus = await listenerCensus(page);
      // O CONTADOR DE NOVO, LOGO DEPOIS DO CENSO. `jsEventListeners` conta
      // tambem ouvinte que NENHUM objeto vivo segura e que o Blink ainda nao
      // finalizou: com o contador em 751, o instantaneo do heap da mesma
      // pagina tinha 709 `EventListener` alcancaveis (29/09/2026). A segunda
      // leitura, segundos depois da primeira, mostra quanto ele oscila de um
      // instante para o outro; o numero de retencao e o do censo.
      const afterCensus = await page.send("Memory.getDOMCounters");
      const { metrics: afterMetrics } = await page.send(
        "Performance.getMetrics",
      );
      const sample = {
        minute,
        ...counters,
        afterCensus: {
          heapBytes:
            afterMetrics.find((item) => item.name === "JSHeapUsedSize")
              ?.value ?? null,
          nodes: afterCensus.nodes,
          jsEventListeners: afterCensus.jsEventListeners,
        },
        routineMs: Date.now() - routineStart,
        window: summarizeWindow(window),
        diag: await bench(page, "bench.mapDiag()"),
        requests: fixtureRequests,
        errors: (await runtimeErrors(page)).length,
        mapZoom: await bench(page, MAP_ZOOM_EXPRESSION),
        census: nextCensus?.error
          ? { error: nextCensus.error }
          : {
              total: nextCensus.total,
              targets: nextCensus.targets,
              diff: censusDiff(census, nextCensus),
            },
      };
      if (!nextCensus?.error) census = nextCensus;
      samples.push(sample);
      await checkpoint("running");
      const moved = sample.census.diff?.changes ?? [];
      process.stdout.write(
        `[permanencia] min ${minute}: heap ${formatBytes(sample.heapBytes)} (apos o censo ${formatBytes(sample.afterCensus.heapBytes)}) · nos ${sample.nodes} · ouvintes ${sample.jsEventListeners} (apos o censo ${sample.afterCensus.jsEventListeners}; censo ${sample.census.total ?? sample.census.error}${sample.census.diff ? `, ${sample.census.diff.totalDelta >= 0 ? "+" : ""}${sample.census.diff.totalDelta}` : ""}) · long tasks ${sample.window?.longtasks.count} (${formatMs(sample.window?.longtasks.totalMs)} ms) · rAF p95 ${formatMs(sample.window?.raf.p95)} ms · loops ${sample.diag?.loopsAlive ?? "—"} · erros ${sample.errors}\n` +
          (moved.length > 0
            ? `    ouvintes: ${moved
                .slice(0, 6)
                .map(
                  ([where, delta]) =>
                    `${where} ${delta > 0 ? "+" : ""}${delta}`,
                )
                .join(" | ")}\n`
            : ""),
      );
      if (heapDue(minute)) {
        const summary = await takeHeap(minute);
        const last = heapSnapshots.at(-1);
        process.stdout.write(
          `    heap (instantaneo, zoom ${last.mapZoom ?? "—"}): ${formatBytes(summary.totalBytes)} em ${summary.nodes} nos · ouvintes ${last.listenersCounter} no contador / ${last.listenersReachable ?? "—"} alcancaveis · DOM destacado ${summary.detachedDomNodes ?? "—"} · instrumento ${formatBytes(summary.globals.__mawallBench ?? 0)} + gate ${formatBytes(summary.globals.__restaurantOsQuality ?? 0)} · diag do mapa ${formatBytes(summary.globals.__mawallMapDiag ?? 0)} · ${summary.captureMs + summary.analysisMs} ms` +
            (last.sincePrevious
              ? ` · desde o min ${last.sincePrevious.from}: ${last.sincePrevious.retained
                  .slice(0, 4)
                  .map(
                    (row) =>
                      `${row.name} ${row.retainedBytes >= 0 ? "+" : ""}${formatBytes(row.retainedBytes)} (${row.count >= 0 ? "+" : ""}${row.count})`,
                  )
                  .join(", ")}`
              : "") +
            "\n",
        );
        await checkpoint("running");
      }
    }
    const errors = await runtimeErrors(page);
    // A diferenca entre o PRIMEIRO e o ULTIMO ponto comparavel (fim de minuto
    // de renovacao, mesma vista): o minuto 0 fica de fora — antes do roteiro
    // os chunks do inspetor e dos cartoes nem carregaram.
    const comparable = heapClasses.filter((entry) => entry.minute > 0);
    const heapGrowth =
      comparable.length >= 2
        ? {
            from: comparable[0].minute,
            to: comparable.at(-1).minute,
            retained: diffClasses(
              comparable[0].classes,
              comparable.at(-1).classes,
              "retainedBytes",
              25,
            ),
            count: diffClasses(
              comparable[0].classes,
              comparable.at(-1).classes,
              "count",
              25,
            ),
          }
        : null;
    const topCensus = (value) =>
      value?.counts
        ? Object.entries(value.counts)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, 40)
        : null;
    // Leituras por endpoint na permanencia inteira (P32/F03): a tela le por
    // intervalo, nao por cartao — contagem do duble da central e do gate.
    await drainRequests();
    const requestsByPath = [...requestTotals].sort((a, b) => b[1] - a[1]);
    await checkpoint("complete");
    return {
      profile,
      soakMin: options.soakMin,
      requestsByPath,
      snapshot: snapshotSummary(snapshot),
      refreshes,
      samples,
      errors,
      heapEvery: options.heapEvery,
      heapSnapshots,
      heapGrowth,
      listeners: {
        baseline: topCensus(baselineCensus),
        final: topCensus(census),
      },
    };
  } catch (error) {
    await checkpoint("failed", String(error?.message ?? error));
    throw error;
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
  const p95Rows = result.cells.flatMap((cell) =>
    ["planner", "dispatch", "collect"].map((command) => {
      const interactions = cell.runs.map((run) =>
        command === "planner"
          ? run.dispatch.open?.interaction
          : command === "dispatch"
            ? run.dispatch.confirm?.interaction
            : run.collect.interaction,
      );
      const paint = percentiles(
        interactions.map((entry) => entry?.afterPaintMs),
      );
      const event = percentiles(
        interactions.map((entry) => entry?.eventTiming?.duration),
      );
      return [
        `${cell.latencyMs} ms`,
        cell.moving ? "em movimento" : "parado",
        command,
        `${paint.n}/${cell.runs.length}`,
        formatMs(paint.p95),
        formatMs(paint.max),
        `${event.n}/${cell.runs.length}`,
        formatMs(event.p95),
        formatMs(event.max),
      ];
    }),
  );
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
    `Perfil **pico** (${result.snapshot.deliveries} entregas, ${result.snapshot.runs} corridas), modo do mapa **${result.quality ?? "auto"}**. Cada celula: ${result.cells[0]?.warmups?.length ?? 0} aquecimentos excluidos + ${result.cells[0]?.runs.length ?? 0} paginas medidas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de \`/api/delivery/*\` (leituras, opcoes de rota e comandos).`,
    "",
    "Mediana / maximo, em ms, contados do `pointerdown`:",
    "",
    markdownTable(
      [
        "latencia",
        "mapa",
        "concluidos (desp. · rec.)",
        "despachar: toque -> proxy de feedback (rAF + canal)",
        "despachar: tela mostra 'Despachando'",
        "despachar: planejador fecha (resposta aplicada)",
        "recolher: toque -> proxy de feedback (rAF + canal)",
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
        "toque -> proxy de feedback (rAF + canal)",
        "painel visivel",
        "rota pronta para confirmar",
      ],
      plannerRows,
    ),
    "",
    "### Percentis por celula (sem substituir p95 por media)",
    "",
    markdownTable(
      [
        "latencia",
        "mapa",
        "acao",
        "amostras do proxy",
        "proxy p95 (ms)",
        "proxy max (ms)",
        "amostras Event Timing",
        "Event Timing p95 (ms)",
        "Event Timing max (ms)",
      ],
      p95Rows,
    ),
    "",
    "Event Timing tem limiar de 16 ms. Entradas ausentes permanecem ausentes, nao viram zero; a tabela informa o denominador observado. Percentis com cinco interacoes sao estimativas de laboratorio, nao INP de campo.",
    "",
    `Event Timing (entradas >= 16 ms, minimo da API): ${reported.length} de ${eventTimings.length} toques de comando geraram entrada; ` +
      (reported.length
        ? `duracao mediana ${formatMs(med(reported.map((x) => x.duration)))} ms (max ${formatMs(maxOf(reported.map((x) => x.duration)))}), atraso de entrada mediano ${formatMs(med(reported.map((x) => x.inputDelay)))} ms (max ${formatMs(maxOf(reported.map((x) => x.inputDelay)))}).`
        : "nenhuma entrada foi emitida; ausencia nao comprova duracao abaixo de 16 ms."),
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
    "O JSON compara o estado canonico de DOM antes/depois: aba, busca, ids ordenados das corridas, inspetor fechado, quantidade de mapas e overflow do body. Foco e tempos seguem medidos separadamente; o relogio de negocio nao e congelado.",
    "",
    markdownTable(
      [
        "execucao",
        "campos alterados apos inspetor",
        "campos alterados apos abas",
      ],
      result.runs.map((run, index) => [
        String(index + 1),
        run.canonical?.changedAfterInspector.join(", ") || "nenhum",
        run.canonical?.changedAfterTabs.join(", ") || "nenhum",
      ]),
    ),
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
    `Perfil **pico** (${result.snapshot.deliveries} entregas, ${result.snapshot.runs} corridas), o mesmo roteiro do bench da doca (10 s parado; rolar, 5 selecoes, 8 teclas, pan + zoom) com \`rd-map-quality\` fixado antes da app. Mediana / maximo entre execucoes. Cada modo descarta ${result.modes[0]?.warmups?.length ?? 0} aquecimentos, registrados separadamente.`,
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
    s.afterCensus ? formatBytes(s.afterCensus.heapBytes) : "—",
    String(s.nodes),
    String(s.jsEventListeners),
    s.afterCensus ? String(s.afterCensus.jsEventListeners) : "—",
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
    `Perfil **${result.profile}**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos ${result.refreshes.map((r) => r.minute).join(", ") || "—"} (mesma semente, \`now\` novo). Contadores apos \`collectGarbage\`.`,
    "",
    markdownTable(
      [
        "minuto",
        "heap JS",
        "heap JS apos o censo",
        "nos DOM",
        "ouvintes JS",
        "ouvintes JS apos o censo",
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
    '"Apos o censo": o mesmo contador lido de novo segundos depois, logo apos o censo de ouvintes. `jsEventListeners` conta tambem ouvinte que nenhum objeto vivo segura e que o Blink ainda nao finalizou, e por isso oscila de uma leitura para a outra; a retencao e o censo (secao "Onde os ouvintes entram e saem").',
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
    ...soakMemoryMarkdown(result),
  ].join("\n");
}

/** Os degraus de ouvintes (onde entraram) e o resumo dos instantaneos do heap. */
function soakMemoryMarkdown(result) {
  const lines = [];
  const signed = (value, format = String) =>
    `${value > 0 ? "+" : value < 0 ? "−" : ""}${format(Math.abs(value))}`;
  const steps = [];
  for (let i = 1; i < result.samples.length; i += 1) {
    const before = result.samples[i - 1];
    const sample = result.samples[i];
    const counterDelta = sample.jsEventListeners - before.jsEventListeners;
    const changes = sample.census?.diff?.changes ?? [];
    if (counterDelta === 0 && changes.length === 0) continue;
    steps.push([
      String(sample.minute),
      signed(counterDelta),
      sample.census?.diff ? signed(sample.census.diff.totalDelta) : "—",
      changes
        .slice(0, 5)
        .map(([where, delta]) => `\`${where}\` ${signed(delta)}`)
        .join("; ") || "—",
    ]);
  }
  if (result.samples.some((s) => s.census)) {
    lines.push(
      "",
      "### Onde os ouvintes entram e saem",
      "",
      "Censo de todo `EventTarget` vivo (`Runtime.queryObjects` + `getEventListeners`), depois do `collectGarbage` de cada minuto; alvo descrito por tag e classes. So os minutos em que algo mudou:",
      "",
      steps.length > 0
        ? markdownTable(
            [
              "minuto",
              "ouvintes JS (contador)",
              "censo",
              "maiores mudancas (alvo :: evento)",
            ],
            steps,
          )
        : "Nenhuma mudanca de ouvinte entre os minutos.",
    );
  }
  const snapshots = result.heapSnapshots ?? [];
  if (snapshots.length > 0) {
    lines.push(
      "",
      "### Instantaneos do heap (resumo por construtor)",
      "",
      `A cada ${result.heapEvery} min, no fim do minuto de renovacao do instantaneo (vista Saidas, depois do roteiro e de "Centralizar" o mapa: mesmo enquadramento em todo ponto). "Ouvintes: contador / alcancaveis" e \`jsEventListeners\` depois do \`collectGarbage\` contra os \`EventListener\` que o instantaneo acha alcancaveis logo em seguida. "Instrumento" e o que o proprio benchmark guarda na pagina (\`__mawallBench\` + duble do gate); "diag do mapa" e o diagnostico que o benchmark liga (\`mawall.mapDiag\`).`,
      "",
      markdownTable(
        [
          "minuto",
          "zoom do mapa",
          "heap no instantaneo",
          "sem o instrumento",
          "ouvintes: contador / alcancaveis",
          "objetos",
          "DOM destacado",
          "instrumento",
          "diag do mapa",
          "maiores variacoes desde o ponto anterior (retido)",
        ],
        snapshots.map((entry) => [
          String(entry.minute),
          `${entry.mapZoom ?? "—"}${entry.recentered ? " (centralizado)" : ""}`,
          formatBytes(entry.totalBytes),
          formatBytes(
            entry.totalBytes -
              (entry.globals.__mawallBench ?? 0) -
              (entry.globals.__restaurantOsQuality ?? 0) -
              (entry.globals.__waiterQuality ?? 0),
          ),
          `${entry.listenersCounter ?? "—"} / ${entry.listenersReachable ?? "—"}`,
          String(entry.nodes),
          String(entry.detachedDomNodes ?? "—"),
          formatBytes(
            (entry.globals.__mawallBench ?? 0) +
              (entry.globals.__restaurantOsQuality ?? 0) +
              (entry.globals.__waiterQuality ?? 0),
          ),
          formatBytes(entry.globals.__mawallMapDiag ?? 0),
          entry.sincePrevious
            ? entry.sincePrevious.retained
                .slice(0, 4)
                .map(
                  (row) =>
                    `${row.name} ${signed(row.retainedBytes, formatBytes)} (${signed(row.count)})`,
                )
                .join("; ")
            : "—",
        ]),
      ),
    );
  }
  // A SERIE EM DUAS LINHAS: o censo (ouvintes que um objeto vivo segura) e o
  // heap dos pontos comparaveis sem o instrumento, com a inclinacao por
  // minimos quadrados — o numero que diz se ha retencao sustentada.
  const census = result.samples
    .filter((s) => typeof s.census?.total === "number")
    .map((s) => [s.minute, s.census.total]);
  const appHeap = snapshots
    .filter((entry) => entry.minute > 0)
    .map((entry) => [
      entry.minute,
      entry.totalBytes -
        (entry.globals.__mawallBench ?? 0) -
        (entry.globals.__restaurantOsQuality ?? 0) -
        (entry.globals.__waiterQuality ?? 0),
    ]);
  const slope = (points) => {
    if (points.length < 2) return null;
    const mx = points.reduce((sum, [x]) => sum + x, 0) / points.length;
    const my = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
    let sxy = 0;
    let sxx = 0;
    for (const [x, y] of points) {
      sxy += (x - mx) * (y - my);
      sxx += (x - mx) ** 2;
    }
    return sxx > 0 ? sxy / sxx : null;
  };
  if (census.length > 0 || appHeap.length > 0) {
    const values = census.map(([, total]) => total);
    const heapSlope = slope(appHeap);
    lines.push(
      "",
      "### Resumo da serie",
      "",
      census.length > 0
        ? `- Censo de ouvintes: minimo ${Math.min(...values)}, maximo ${Math.max(...values)}; minuto ${census[0][0]}: ${census[0][1]}, minuto ${census.at(-1)[0]}: ${census.at(-1)[1]}; inclinacao ${slope(census)?.toFixed(3) ?? "—"} por minuto.`
        : "- Censo de ouvintes: —",
      appHeap.length > 0
        ? `- Heap sem o instrumento nos pontos comparaveis: minimo ${formatBytes(Math.min(...appHeap.map(([, bytes]) => bytes)))}, maximo ${formatBytes(Math.max(...appHeap.map(([, bytes]) => bytes)))}; minuto ${appHeap[0][0]}: ${formatBytes(appHeap[0][1])}, minuto ${appHeap.at(-1)[0]}: ${formatBytes(appHeap.at(-1)[1])}; inclinacao ${heapSlope === null ? "—" : `${(heapSlope / 1024).toFixed(1)} KiB/min`}.`
        : "- Heap sem o instrumento: —",
    );
  }
  if (result.heapGrowth) {
    const growth = result.heapGrowth;
    lines.push(
      "",
      `### Do minuto ${growth.from} ao ${growth.to} (primeiro e ultimo ponto comparavel)`,
      "",
      markdownTable(
        ["construtor", "objetos", "bytes proprios", "bytes retidos"],
        growth.retained.map((row) => [
          row.name,
          signed(row.count),
          signed(row.selfBytes, formatBytes),
          signed(row.retainedBytes, formatBytes),
        ]),
      ),
      "",
      "Por contagem de objetos:",
      "",
      markdownTable(
        ["construtor", "objetos", "bytes proprios", "bytes retidos"],
        growth.count.map((row) => [
          row.name,
          signed(row.count),
          signed(row.selfBytes, formatBytes),
          signed(row.retainedBytes, formatBytes),
        ]),
      ),
    );
  }
  return lines;
}

const RENDERERS = {
  comandos: result => commandsMarkdown(result) + "\n\n## Same-gesture presentation (new instrumented matrix)\n\n" + JSON.stringify(result.presentationSummary,null,2),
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

function parseWarmup(value) {
  if (value === undefined) return 0;
  if (!/^\d+$/.test(String(value))) {
    throw new Error(`BENCH_INVALID_INTEGER: --warmup=${String(value)}`);
  }
  return parseInteger(value, 0, "warmup");
}

function parseQuality(value) {
  if (value === undefined) return null;
  if (value === "full" || value === "lite" || value === "auto") return value;
  throw new Error(`BENCH_INVALID_QUALITY: ${value} (use full, lite ou auto)`);
}

async function main() {
  if(!process.argv.includes("--scenarios=comandos"))throw Error("PRESENTATION_RUNNER_COMMANDS_ONLY");
  const flags = parseFlags(process.argv.slice(2), [
    "scenarios",
    "runs",
    "warmup",
    "seed",
    "hidden-min",
    "soak-min",
    "soak-profile",
    "heap-every",
    "heap-dump-dir",
    "latencies",
    "idle-ms",
    "viewport",
    "out",
    "trace",
    "quality",
    "gpu",
    "dist",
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
    // So comandos/qualidade: paginas descartadas ANTES das cinco medidas.
    warmup: parseWarmup(flags.warmup),
    seed: parseInteger(flags.seed, 1, "seed"),
    hiddenMin: parseInteger(flags["hidden-min"], 5, "hidden-min"),
    soakMin: parseInteger(flags["soak-min"], 30, "soak-min"),
    soakProfile: flags["soak-profile"] ?? "operacao",
    // Instantaneo do heap a cada N minutos da permanencia (0 desliga).
    heapEvery: parseInteger(flags["heap-every"], 5, "heap-every"),
    heapDumpDir:
      typeof flags["heap-dump-dir"] === "string"
        ? resolve(flags["heap-dump-dir"])
        : null,
    idleMs: parseInteger(flags["idle-ms"], 10_000, "idle-ms"),
    latencies: (parseList(flags.latencies) ?? ["0", "800", "3000"]).map(
      (value) => parseInteger(value, 0, "latencies"),
    ),
    viewport: parseViewport(flags.viewport),
    gpu: parseGpu(flags.gpu),
    dist: resolve(
      root,
      typeof flags.dist === "string" ? flags.dist : "apps/web/dist",
    ),
    trace: typeof flags.trace === "string" ? resolve(flags.trace) : null,
    // So o cenario `comandos`: fixa o modo do mapa (o `qualidade` ja roda os
    // tres). Sem a flag, o automatico, como o operador abre a Central.
    commandQuality: parseQuality(flags.quality),
  };
  if (!["operacao", "pico", "estresse"].includes(options.soakProfile))
    throw new Error(`BENCH_INVALID_SOAK_PROFILE: ${options.soakProfile}`);
  const outDir = resolve(
    root,
    typeof flags.out === "string" ? flags.out : DEFAULT_OUT,
  );
  const distIndex = resolve(options.dist, "index.html");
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
    preview = await startCompressedPreview(previewPort, options.dist);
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
      gpu: options.gpu,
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
    environment.gpu = await gpuInfo(browserCdp);
    const context = {
      browserCdp,
      port,
      previewUrl,
      fixtureScript: authenticatedQualityFixtureScript(),
      options,
      outDir,
      environment: {
        ...environment,
        chromium: browserVersion.Browser,
        distMtime,
      },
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
          Viewport: `${options.viewport.width}×${options.viewport.height}, headless, GPU solicitada: ${options.gpu} (CDP no JSON)`,
          "Modo do mapa":
            "leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)",
          "Build (dist/index.html)": distMtime,
          Execucao: `${startedAt} -> ${document.finishedAt}`,
        }),
        "",
        RENDERERS[scenario](result),
        "",
        "## Limitacoes",
        "",
        "- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.",
        "- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.",
        "- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Neste instrumento novo, aceite visual exige o join exato frame/node/interaction/type/track sem fallback e estado DOM visivel novo observado antes da apresentacao do mesmo clique; DrawFrame proximo e Event Timing legado sem identidade nao aprovam. Campos raw afterPaintMs permanecem por compatibilidade.",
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
