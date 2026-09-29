import {beginInteractionTrace,inspectInteractionTrace} from './central-gesture-interaction-trace.mjs';
let presentationSequence=0;const presentationFolder=resolve('.tmp/central-presentations-'+Date.now());
import {staffReceipt,historyItem,historyPage} from "../apps/web/src/lib/testing/run-receipt-fixtures.mjs";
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
  "digitar",
  "superficies", "localidade",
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
  const {browserContextId}=await browserCdp.send("Target.createBrowserContext");
  const { targetId } = await browserCdp.send("Target.createTarget", {
    browserContextId,
    url: "about:blank",
  });
  const page = await CdpClient.connect(
    `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
  );
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  await page.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.send("Network.setBypassServiceWorker", {bypass:true});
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
      await browserCdp.send("Target.disposeBrowserContext",{browserContextId});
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
  const before=await bench(page,"bench.interactions.length");
  await evaluate(page,`(() => {if(!globalThis.__centralPresentationEvents){globalThis.__centralPresentationEvents=[];for(const name of ['pointerdown','pointerup','click'])document.addEventListener(name,event=>globalThis.__centralPresentationEvents.push({name,stamp:event.timeStamp,trusted:event.isTrusted}),true);}globalThis.__centralPresentationEvents.length=0;})()`);
  const frameId=(await page.send('Page.getFrameTree')).frameTree.frame.id;
  const capture=await beginInteractionTrace(page);
  await click(page,box.x,box.y);
  await delay(350);
  const sample=await evaluate(page,'({gestures:globalThis.__centralPresentationEvents})');
  await mkdir(presentationFolder,{recursive:true});
  const path=resolve(presentationFolder,'gesture-'+(++presentationSequence)+'.json');
  await capture.stop(path);
  const presentation=await inspectInteractionTrace(path,sample,frameId);
  const entries=await bench(page,`bench.interactions.slice(${before})`);
  const entry=entries.find(entry=>entry.type==='pointerdown');
  return entry?{...entry,presentation,sample}:null;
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
  const before=await bench(page,"bench.interactions.length");
  await evaluate(page,`(() => {if(!globalThis.__centralPresentationEvents){globalThis.__centralPresentationEvents=[];for(const name of ['pointerdown','pointerup','click'])document.addEventListener(name,event=>globalThis.__centralPresentationEvents.push({name,stamp:event.timeStamp,trusted:event.isTrusted}),true);}globalThis.__centralPresentationEvents.length=0;})()`);
  const frameId=(await page.send('Page.getFrameTree')).frameTree.frame.id;
  const capture=await beginInteractionTrace(page);
  await click(page,box.x,box.y);
  await delay(350);
  const sample=await evaluate(page,'({gestures:globalThis.__centralPresentationEvents})');
  await mkdir(presentationFolder,{recursive:true});
  const path=resolve(presentationFolder,'gesture-'+(++presentationSequence)+'.json');
  await capture.stop(path);
  const presentation=await inspectInteractionTrace(path,sample,frameId);
  const entries=await bench(page,`bench.interactions.slice(${before})`);
  const entry=entries.find(entry=>entry.type==='pointerdown');
  return entry?{...entry,presentation,sample}:null;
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
    presentation: pointerdown.presentation,
    nativeGesture: pointerdown.sample,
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
      const warmups = [];
      for (let run = 0; run < options.runs + options.warmup; run += 1) {
        const warmup = run < options.warmup;
        const runIndex = warmup ? run + 1 : run - options.warmup + 1;
        const opened = await openPage(context, {
          snapshot,
          quality: options.commandQuality,
        });
        try {
          await bench(opened.page, `(bench.latencyMs = ${latencyMs})`);
          const tracing =
            options.trace && !warmup ? await startTrace(opened.page) : null;
          const dispatch = await measureDispatch(opened.page, {
            latencyMs,
            moving,
          });
          await delay(400);
          const collect = await measureCollect(opened.page, {
            latencyMs,
            moving,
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
          (warmup ? warmups : runs).push({
            dispatch,
            collect,
            errors,
            commands,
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

async function scenarioColdSurfaces(context) {
  const {options}=context;
  const at=new Date().toISOString();
  const snapshot=generateDeliverySnapshot('pico',options.seed,{now:at});
  const fixtures=Array.from({length:30},(_,index)=>({runId:`cold-run-${String(index+1).padStart(6,'0')}`,receiptId:`cold-receipt-${String(index+1).padStart(6,'0')}`,at,settled:true}));
  const history=historyPage(fixtures.map(f=>historyItem({...f,financialState:'SETTLED',pendingReason:null,closedAt:at,countedCashCents:10000,differenceCents:0})),{asOf:at,nextCursor:null,hasMore:false,pendingCount:0});
  const receipt=staffReceipt(fixtures[0]);
  const cells=[];
  for(const latencyMs of options.latencies){
    const runs=[],warmups=[];
    for(let index=0;index<options.runs+options.warmup;index++){
      const opened=await openPage(context,{snapshot,mutations:false});
      const {page}=opened;
      try{
        await evaluate(page,`(() => {
          const base=globalThis.fetch;
          const history=${JSON.stringify(history)},receipt=${JSON.stringify(receipt)};
          const state=globalThis.__coldSurfaceFixture={requests:[]};
          globalThis.fetch=(input,init={})=>{
            const raw=typeof input==='string'?input:input.url;const url=new URL(raw,location.href);
            const method=String(init.method||'GET').toUpperCase();
            const isHistory=url.pathname==='/api/delivery/runs';
            const isReceipt=url.pathname==='/api/delivery/runs/${fixtures[0].runId}/receipt';
            if(url.origin!==location.origin||method!=='GET'||(!isHistory&&!isReceipt))return base(input,init);
            state.requests.push({path:url.pathname,method,at:performance.now()});
            return new Promise(resolve=>setTimeout(()=>resolve(new Response(JSON.stringify(isHistory?history:receipt),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})),${latencyMs}));
          };
        })()`);
        const gesture=async(name,selector,feedbackSelector,readySelector)=>{
          // First-use evidence must begin absent. A retained/hidden panel cannot
          // satisfy the next gesture or produce a negative feedback duration.
          await evaluate(page,`(() => {
            const name=${JSON.stringify(name)};
            const feedbackSelector=${JSON.stringify(feedbackSelector)};
            const readySelector=${JSON.stringify(readySelector)};
            if(document.querySelector(feedbackSelector)||document.querySelector(readySelector))throw Error('COLD_SURFACE_ALREADY_PRESENT:'+name);
            const bench=globalThis.__mawallBench;
            const state={armedAt:performance.now(),feedback:{metAt:null},ready:{metAt:null},timeline:[],overflow:false,sampling:{calls:0,totalMs:0,maxMs:0,method:'MutationObserver only counts records without reading geometry; rAF samples at most once per 16 ms and is canceled on completion/timeout. Sampling may overestimate first-visible latency by up to a sampling interval; costs retained and no subtraction.'}};
            const identities=new WeakMap();let nextIdentity=0,lastSignature=null;
            const visible=(selector)=>{
              for(const element of document.querySelectorAll(selector)){
                if(!element.isConnected||element.closest('[hidden],[aria-hidden="true"],[inert]'))continue;
                const box=element.getBoundingClientRect();
                if(!(box.width>0&&box.height>0&&box.right>0&&box.bottom>0&&box.left<innerWidth&&box.top<innerHeight))continue;
                let shown=true;
                for(let node=element;node;node=node.parentElement){
                  const style=getComputedStyle(node);
                  if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||Number(style.opacity)===0){shown=false;break;}
                }
                if(!shown)continue;
                if(!identities.has(element))identities.set(element,++nextIdentity);
                return {node:identities.get(element),kind:element.matches('.rd-inspector-loading')?'loading':element.matches('.rr-receipt, .rr-receipt *')?'receipt-content':'panel-or-history-content',text:element.textContent.trim().replace(/\\s+/g,' ').slice(0,160),rect:{left:box.left,top:box.top,width:box.width,height:box.height}};
              }
              return null;
            };
            const observe=()=>{
              const sampleStartedAt=performance.now();
              const feedback=visible(feedbackSelector),ready=visible(readySelector),at=performance.now();
              if(feedback&&state.feedback.metAt===null)state.feedback={metAt:at,observation:feedback};
              if(ready&&state.ready.metAt===null)state.ready={metAt:at,observation:ready};
              bench.conditions[name+'Feedback']=state.feedback;
              bench.conditions[name+'Ready']=state.ready;
              const signature=JSON.stringify({feedback,ready});
              if(signature!==lastSignature){
                if(state.timeline.length===128)state.overflow=true;
                else state.timeline.push({at,feedback,ready});
                lastSignature=signature;
              }
              const cost=performance.now()-sampleStartedAt;
              state.sampling.calls++;state.sampling.totalMs+=cost;state.sampling.maxMs=Math.max(state.sampling.maxMs,cost);
            };
            const observer=new MutationObserver(records=>{state.sampling.mutationRecords=(state.sampling.mutationRecords??0)+records.length;});
            let frame=0,active=true,timeout;
            state.stop=()=>{active=false;observer.disconnect();cancelAnimationFrame(frame);clearTimeout(timeout);};
            globalThis.__coldSurfaceMeasurements??={};
            globalThis.__coldSurfaceMeasurements[name]=state;
            observe();
            observer.observe(document,{childList:true,subtree:true,attributes:true,characterData:true});
            let lastSample=-Infinity;const sampleFrame=(timestamp)=>{if(!active)return;if(timestamp-lastSample>=16){lastSample=timestamp;observe();}frame=requestAnimationFrame(sampleFrame);};
            frame=requestAnimationFrame(sampleFrame);
            timeout=setTimeout(state.stop,${latencyMs+9000});
          })()`);
          await bench(page,`bench.startWindow('${name}')`);
          const tap=await tapAndStamp(page,selector);
          if(!tap)throw Error(`COLD_SURFACE_TARGET_MISSING:${name}`);
          const interaction=await interactionAfter(page,tap);
          const feedback=await waitCondition(page,`${name}Feedback`,5000);
          const ready=await waitCondition(page,`${name}Ready`,latencyMs+7000);
          if(![tap.at,feedback?.metAt,ready?.metAt].every(Number.isFinite)||feedback.metAt<tap.at||ready.metAt<tap.at)throw Error(`COLD_SURFACE_NOT_READY_OR_PREGESTURE:${name}`);
          const observed=await evaluate(page,`(() => {const state=globalThis.__coldSurfaceMeasurements[${JSON.stringify(name)}];state.stop();return {armedAt:state.armedAt,feedback:state.feedback,ready:state.ready,timeline:state.timeline,overflow:state.overflow,sampling:state.sampling};})()`);
          if(observed.overflow)throw Error(`COLD_SURFACE_OBSERVATION_OVERFLOW:${name}`);
          // The non-traced primary run records DOM only. The supplement can
          // prove the state that existed at the exact click's presentation;
          // never attach a nearby frame or assume the first loader survived.
          const traced=interaction?.presentation;
          let feedbackPresentation={confirmed:false,reason:traced?'exact-gesture-presentation-not-proven':'trace-not-collected'};
          if(traced?.presentationConfirmed){
            const down=traced.paired.find(event=>event.type==='pointerdown');
            const clickProof=traced.proofs.find(event=>event.type==='click');
            const native=interaction.nativeGesture?.gestures??[];
            const trusted=['pointerdown','pointerup','click'].every(type=>native.filter(event=>event.name===type&&event.trusted).length===1);
            const originUs=down?.startUs-down?.stamp*1000;
            const presentationUs=clickProof?.presentationUs;
            const pagePresentationMs=(presentationUs-originUs)/1000;
            if(trusted&&clickProof?.confirmed&&[originUs,presentationUs,pagePresentationMs,down?.startUs].every(Number.isFinite)&&pagePresentationMs>=tap.at){
              const stateAtPresentation=observed.timeline.filter(entry=>entry.at<=pagePresentationMs).at(-1);
              const observation=stateAtPresentation?.ready??stateAtPresentation?.feedback;
              const observedAt=stateAtPresentation?.at;
              const nextObservation=observed.timeline.find(entry=>entry.at>pagePresentationMs)?.at??null;
              if(observation&&Number.isFinite(observedAt)&&observedAt>=tap.at){
                feedbackPresentation={confirmed:true,kind:stateAtPresentation.ready?'terminal-content-by-presentation':observation.kind==='loading'?'visible-loading-by-presentation':'visible-panel-by-presentation',observation,observedAt,observedUs:originUs+observedAt*1000,presentationUs,pagePresentationMs,nextObservation,originUs,durationMs:(presentationUs-down.startUs)/1000,reason:'visible-dom-state-before-exact-click-presentation-on-same-gesture'};
              }else feedbackPresentation={confirmed:false,reason:'no-visible-feedback-observed-before-exact-presentation',originUs,presentationUs,pagePresentationMs};
            }else feedbackPresentation={confirmed:false,reason:'untrusted-or-nonfinite-gesture-clock'};
          }
          const window=await bench(page,`bench.stopWindow('${name}')`);
          return {feedbackMs:feedback.metAt-tap.at,readyMs:ready.metAt-tap.at,feedbackEvidence:observed,feedbackPresentation,interaction,window:summarizeWindow(window)};
        };
        if(!await clickSelector(page,'.rd-tabs .rd-tab[data-tone="collect"]'))throw Error('COLLECT_TAB_MISSING');
        await requireCount(page,'.rd-band-history',n=>n===1,5000);
        const historyOpen=await gesture('history','.rd-band-history','.rd-inspector','.rr-history .rr-line-button');
        await requireCount(page,'.rr-history .rr-line-button',n=>n===30,5000);
        const receiptOpen=await gesture('receipt','.rr-history .rr-line-button','.rd-inspector-loading, .rr-receipt','.rr-receipt .rr-head');
        const inventory=await evaluate(page,`({requests:globalThis.__coldSurfaceFixture.requests,historyCount:${history.items.length},receiptCode:document.querySelector('.rr-head')?.textContent??null,translationKeysVisible:/runReceipt\\.[A-Za-z]/.test(document.querySelector('#rd-inspector')?.textContent??'')})`);
        const errors=await runtimeErrors(page);
        const mutations=await bench(page,"bench.requests.filter(x=>x.method!=='GET')");
        const ok=errors.length===0&&mutations.length===0&&inventory.requests.length===2&&!inventory.translationKeysVisible;
        if(!ok)throw Error(`COLD_SURFACE_INVALID:${JSON.stringify({errors,mutations,inventory})}`);
        const result={ok,history:historyOpen,receipt:receiptOpen,inventory,errors,mutations};
        (index<options.warmup?warmups:runs).push(result);
        process.stdout.write(`[superficies] ${latencyMs}ms ${index<options.warmup?'aquecimento':'medida'} ${index+1}: Historico ${historyOpen.feedbackMs.toFixed(1)}ms; Recibo ${receiptOpen.feedbackMs.toFixed(1)}ms; ready ${receiptOpen.readyMs.toFixed(1)}ms\n`);
      }finally{await opened.close();}
    }
    cells.push({latencyMs,runs,warmups});
  }
  return {profile:'pico',snapshot:snapshotSummary(snapshot),cells};
}


async function scenarioLocality(context) {
  const {options}=context;
  const snapshot=generateDeliverySnapshot('pico',options.seed,{now:new Date().toISOString()});
  const runs=[],warmups=[];
  for(let index=0;index<options.runs+options.warmup;index++){
    const opened=await openPage(context,{snapshot,mutations:false});
    const {page}=opened;
    try{
      await evaluate(page,"globalThis.__localityMapNode=document.querySelector('.rd-map.leaflet-container');true");
      const readState=()=>bench(page,`({diag:bench.mapDiag(),requests:bench.requests.length,sameMap:globalThis.__localityMapNode===document.querySelector('.rd-map.leaflet-container'),theme:document.documentElement.dataset.theme})`);
      const phase=async(name,action)=>{
        const before=await readState();await bench(page,`bench.startWindow('${name}')`);
        const value=await action();await delay(400);
        const window=await bench(page,`bench.stopWindow('${name}')`),after=await readState();
        const requests=await bench(page,`bench.requests.slice(${before.requests})`);
        if(!after.sameMap||after.diag?.mapCreated!==before.diag?.mapCreated)throw Error(`LOCALITY_MAP_RECREATED:${name}`);
        if(requests.some(r=>r.method!=='GET'||/geometry|route-options|receipt|\/runs$/.test(r.path)))throw Error(`LOCALITY_UNEXPECTED_REQUEST:${name}`);
        return {before,after,value,requests,window:summarizeWindow(window)};
      };
      const theme=await phase('theme',async()=>{
        const tap=await tapAndStamp(page,'.ros-theme-toggle');if(!tap)throw Error('THEME_BUTTON_MISSING');
        const interaction=await interactionAfter(page,tap);await delay(650);
        const actual=await evaluate(page,'document.documentElement.dataset.theme');
        if(actual!=='dark')throw Error('THEME_DID_NOT_CHANGE');return {interaction,actual};
      });
      const hover=await phase('hover',async()=>{
        const box=await rectOf(page,'.rd-panel .rd-row');if(!box)throw Error('HOVER_CARD_MISSING');
        for(let j=0;j<8;j++){await mouse(page,'mouseMoved',box.x+(j%2?12:0),box.y);await delay(40);}
        await mouse(page,'mouseMoved',1,1);return {moves:8};
      });
      const selection=await phase('selection',()=>selectCards(page,5));
      if(!await clickSelector(page,'.rd-tabs .rd-tab[data-tone="collect"]'))throw Error('COLLECT_TAB_MISSING');
      await requireCount(page,'.rd-collect-difference-toggle',n=>n>0,5000);
      const money=await phase('money',async()=>{
        const tap=await tapAndStamp(page,'.rd-collect-difference-toggle');if(!tap)throw Error('MONEY_BUTTON_MISSING');
        await requireCount(page,'.rd-collect-difference .rd-collect-money input',n=>n>0,5000);
        if(!await clickSelector(page,'.rd-collect-difference .rd-collect-money input'))throw Error('MONEY_INPUT_MISSING');
        for(const character of '123,45'){await key(page,{key:character,text:character,code:character===','?'Comma':`Digit${character}`,windowsVirtualKeyCode:character.charCodeAt(0)});await delay(40);}
        const value=await evaluate(page,"document.querySelector('.rd-collect-difference .rd-collect-money input')?.value");
        if(value!=='123,45')throw Error('MONEY_DRAFT_NOT_RENDERED');return {value};
      });
      const errors=await runtimeErrors(page);if(errors.length)throw Error(`LOCALITY_RUNTIME_ERRORS:${JSON.stringify(errors)}`);
      const result={ok:true,theme,hover,selection,money,errors};(index<options.warmup?warmups:runs).push(result);
      process.stdout.write(`[localidade] ${index<options.warmup?'aquecimento':'medida'} ${index+1}: mapa preservado; tema, hover, selecao e dinheiro sem mutacao/rota externa\n`);
    }finally{await opened.close();}
  }
  return {profile:'pico',snapshot:snapshotSummary(snapshot),runs,warmups};
}

async function scenarioTypingPresentation(context) {
  const runs=[],warmups=[];
  const snapshot=generateDeliverySnapshot('estresse',context.options.seed,{now:new Date().toISOString()});
  for(let index=0;index<context.options.runs+context.options.warmup;index++) {
    const opened=await openPage(context,{snapshot,mutations:false});
    const {page}=opened;
    try {
      if(!await clickSelector(page,'.rd-tabs .rd-tab[data-tone="dispatched"]'))throw Error('TYPING_TAB_MISSING');
      await requireCount(page,'.rd-run-card',n=>n>0,5000);
      if(!(await typeSearch(page,'')).done)throw Error('TYPING_INPUT_MISSING');
      const frameId=(await page.send('Page.getFrameTree')).frameTree.frame.id;
      await evaluate(page,`(() => {
        globalThis.__typingPresentation={gestures:[],window:{domAt:null},expected:''};
        for(const name of ['keydown','keypress','beforeinput','input','keyup'])document.addEventListener(name,event=>{
          const state=globalThis.__typingPresentation;
          state.gestures.push({name,stamp:event.timeStamp,trusted:event.isTrusted});
          if(name==='input'&&event.target===document.querySelector('.rd-triage-search input')&&event.target.value===state.expected)state.window.domAt=performance.now();
        },true);
      })()`);
      const keys=[];
      for(let position=0;position<8;position++) {
        const expected='0'.repeat(position+1);
        await evaluate(page,`Object.assign(globalThis.__typingPresentation,{gestures:[],window:{domAt:null},expected:${JSON.stringify(expected)}});true`);
        const capture=await beginInteractionTrace(page);
        await key(page,{key:'0',code:'Digit0',text:'0',windowsVirtualKeyCode:48});
        await delay(350);
        const sample=await evaluate(page,'globalThis.__typingPresentation');
        await mkdir(presentationFolder,{recursive:true});
        const path=resolve(presentationFolder,'key-'+(++presentationSequence)+'.json');
        await capture.stop(path);
        const proof=await inspectInteractionTrace(path,sample,frameId);
        const value=await evaluate(page,"document.querySelector('.rd-triage-search input')?.value");
        if(value!==expected)throw Error('TYPING_VALUE_INCORRECT');
        keys.push({position:position+1,sample,proof});
      }
      const errors=await runtimeErrors(page),mutations=await bench(page,"bench.requests.filter(x=>x.method!=='GET')");
      if(errors.length||mutations.length)throw Error('TYPING_RUNTIME_ERROR_OR_MUTATION');
      const result={keys,errors,mutations};
      (index<context.options.warmup?warmups:runs).push(result);
      process.stdout.write(`[typing-presentation] ${index<context.options.warmup?'warmup':'measured'} ${index+1}: ${keys.filter(k=>k.proof.gestureMeasurementComplete).length}/8 exact gesture proofs\n`);
    } finally {await opened.close();}
  }
  return {profile:'estresse',snapshot:snapshotSummary(snapshot),runs,warmups,method:'Separate trace supplement: same eight zero keys and full-to-empty filter path, each key individually traced. Native input value is observed within keypress and correlated with exact presentation; missing/fallback endpoints remain explicit. Trace startup/350ms drain between keys differ from primary cadence, so this does not replace primary latency.'};
}

const RENDERERS = {
  digitar: result=>["# Apresentacao exata das teclas", "", result.method, "", JSON.stringify({runs:result.runs.length,warmups:result.warmups.length})].join("\n"),
  localidade: result => ["# Tema, hover, selecao e dinheiro", "", JSON.stringify({measured:result.runs.length,warmups:result.warmups.length,ok:result.runs.every(x=>x.ok)}), "Dados e janelas completos no JSON; nenhuma mutacao financeira."].join("\n"),
  superficies: result => ["# Primeira abertura de Historico e Recibo", "", "Pico; nova aba/cache HTTP desativado por rodada; um aquecimento por latencia excluido. API sintetica de schema 2, 30 linhas no historico. Recibo aberto pela linha do historico, primeiro carregamento dos dois chunks. Dados completos no JSON; rAF+canal e apenas proxy. Nenhuma mutacao financeira.", "", JSON.stringify(result.cells.map(cell => ({latencyMs:cell.latencyMs,warmups:cell.warmups.length,runs:cell.runs.length,ok:cell.runs.every(run=>run.ok)}))), ""].join("\n"),
  comandos: commandsMarkdown,
  inspetor: inspectorMarkdown,
  qualidade: qualityMarkdown,
  "aba-oculta": hiddenMarkdown,
  permanencia: soakMarkdown,
};
const RUNNERS = {
  digitar: scenarioTypingPresentation,
  localidade: scenarioLocality,
  superficies: scenarioColdSurfaces,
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
        "- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.",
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
