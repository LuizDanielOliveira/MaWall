#!/usr/bin/env node
/**
 * BENCHMARK DA DOCA EM CHROMIUM REAL (26/09/2026).
 *
 * O QUE E. O build de producao do painel (`apps/web/dist`) servido pelo MESMO
 * preview comprimido do gate de navegador (`check-web-browser-quality.mjs`),
 * aberto num Chromium headless real por CDP, com a sessao autenticada e as
 * respostas GET deterministas do gate injetadas ANTES do JavaScript da app —
 * e, por cima delas, o instantaneo sintetico de `delivery-fixtures.mjs` nos
 * endpoints da central de entregas. Nada sai para a rede; fora da allowlist a
 * resposta e 503 e fica registrada no relatorio ("descubra pelas chamadas 503
 * e adicione"); nenhuma mutacao e respondida.
 *
 * O QUE MEDE, por perfil (pequeno, operacao, pico; `--stress` soma estresse),
 * `--runs` repeticoes apos `--warmup` de aquecimento:
 *  - tempo ate a doca ter cartoes (`.rd-dock-scroll .rd-row`), contado do
 *    inicio da navegacao, e ate o Leaflet subir (`.leaflet-container` com
 *    controle de zoom); tempo da aba "Na rua" ate o primeiro cartao de corrida;
 *  - long tasks (`PerformanceObserver` `longtask`: contagem e maximo) e
 *    intervalos entre `requestAnimationFrame` (p50/p95/max) em DUAS janelas:
 *    10 s parado e um roteiro de gestos (rolar a doca, selecionar 5 cartoes,
 *    digitar 8 caracteres na busca a 120 ms por tecla, pan e zoom no mapa por
 *    `Input.dispatchMouseEvent`);
 *  - heap JS (`Performance.getMetrics` `JSHeapUsedSize`, apos `collectGarbage`)
 *    antes e depois de 3 ciclos abrir/fechar a doca — no desktop a alca da
 *    doca nao existe (so na folha inferior do celular), entao o ciclo alterna
 *    as vistas "Saidas"/"Na rua", que desmonta e remonta os cartoes; o
 *    relatorio diz qual mecanismo foi usado;
 *  - contagens de `.leaflet-container` e `.mapboxgl-canvas`, cartoes, linhas,
 *    marcadores e nos do DOM; `window.__mawallMapDiag` quando o painel o expoe
 *    (ligado por `localStorage["mawall.mapDiag"]="on"` antes da app);
 *  - erros de runtime e endpoints fora da allowlist.
 *
 * A fixture nao fornece token Mapbox. Tiles nativos nao sao interceptados:
 * rede externa deve ser bloqueada pelo ambiente quando o ensaio pede isso.
 * GPU software e o padrao; --gpu=hardware registra o renderer efetivo via CDP.
 * Os numeros nao certificam um aparelho fisico de loja. O relogio da pagina NAO
 * e congelado (o instantaneo e gerado com `now` real e a simulacao anda).
 *
 * Saida: docs/reviews/entregas-v2-2026-09-26/bench/dock-<perfil>.json e dock.md.
 * Flags: --profiles=a,b --runs=N --warmup=N --seed=N --stress --headful=false
 *        --idle-ms=10000 --viewport=1440x900 --out=<dir> --map-diag=on|off
 *        --trace=<arquivo.json> (trace do CDP na janela de gestos de cada
 *        execucao medida, em `<arquivo>-<perfil>-<n>.json`; so para atribuir)
 * Tambem mede (28/09/2026, Entregas V3): o custo do thread principal por
 * janela (`Performance.getMetrics`: layouts, estilo, script) e a tecla ->
 * proxy de feedback na busca (rAF + MessageChannel). E (29/09/2026, V2-P11) as long tasks POR GESTO
 * (rolar, selecionar, digitar, mapa): a meta fala de tarefa >= 100 ms, e o
 * total da janela nao diz qual gesto a produziu.
 * Robustez: todo passo de espera tem timeout NOMEADO; preview e navegador sao
 * encerrados no `finally`, com SIGKILL se o Chromium ignorar o SIGTERM.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PROFILE_NAMES,
  generateDeliverySnapshot,
  snapshotSummary,
} from "../apps/web/src/lib/testing/delivery-fixtures.mjs";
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
import { findBrowserExecutable } from "../scripts/lib/headless-browser.mjs";
import {
  environmentInfo,
  environmentLines,
  formatBytes,
  formatCount,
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

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_OUT = "docs/reviews/entregas-v2-2026-09-26/bench";
const DEFAULT_PROFILES = ["pequeno", "operacao", "pico"];
export const ROUTE = "/app/delivery";
export const TIMEOUTS = Object.freeze({
  PREVIEW_NOT_READY: 20_000,
  BROWSER_NOT_READY: 60_000,
  DOCUMENT_LOAD_TIMEOUT: 30_000,
  READY_SELECTOR_TIMEOUT: 30_000,
  DOCK_CARDS_TIMEOUT: 30_000,
  MAP_READY_TIMEOUT: 20_000,
  RUN_CARDS_TIMEOUT: 15_000,
  CDP_EVALUATE_TIMEOUT: 20_000,
  TARGET_CLOSE_TIMEOUT: 5_000,
  TRACE_COMPLETE_TIMEOUT: 60_000,
});

export const delay = (ms) =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

export function withTimeout(promise, ms, name) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${name}: excedeu ${ms} ms`)),
      ms,
    );
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// Scripts injetados antes da app
// ---------------------------------------------------------------------------

/**
 * Tema fixo, tempo real desligado (ver quality-audit-mode.ts) e diagnostico do
 * mapa ligado. `mapDiag: false` (flag `--map-diag=off`) mede o painel sem o
 * diagnostico, para comparar o custo dele (V2-P39).
 */
export function storagePinScript({ quality = null, mapDiag = true } = {}) {
  return `try {
    localStorage.setItem("ros-theme", "light");${
      quality
        ? `
    localStorage.setItem("rd-map-quality", ${JSON.stringify(quality)});`
        : ""
    }
    sessionStorage.setItem("ros-quality-audit", "realtime-off");${
      mapDiag
        ? `
    localStorage.setItem("mawall.mapDiag", "on");
    if (document.documentElement) document.documentElement.dataset.mapDiag = "on";`
        : `
    localStorage.removeItem("mawall.mapDiag");`
    }
  } catch {}`;
}

export function parseMapDiag(value) {
  if (value === undefined || value === true || value === "on") return true;
  if (value === "off") return false;
  throw new Error(`BENCH_INVALID_MAP_DIAG: ${value} (use on ou off)`);
}

// ---------------------------------------------------------------------------
// Thread principal por janela (Performance.getMetrics)
// ---------------------------------------------------------------------------

const MAIN_THREAD_METRICS = [
  "LayoutCount",
  "RecalcStyleCount",
  "LayoutDuration",
  "RecalcStyleDuration",
  "ScriptDuration",
  "TaskDuration",
  "DevToolsCommandDuration",
];

/** Contadores cumulativos do renderer; as duracoes vem em segundos. */
export async function mainThreadMetrics(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(
    MAIN_THREAD_METRICS.map((name) => [
      name,
      metrics.find((item) => item.name === name)?.value ?? null,
    ]),
  );
}

/**
 * O que a janela custou ao thread principal: layouts e recalculos de estilo
 * (contagem e ms), script e tarefas (menos os comandos do DevTools). Inclui as
 * sondas do proprio benchmark (`Runtime.evaluate`), entao e um teto. O
 * "trabalho agregado por rAF" e a MEDIA (script + layout + estilo) / callbacks;
 * o p95 por quadro exigiria um trace e nao e medido aqui.
 */
export function mainThreadDelta(before, after, frames) {
  if (!before || !after) return null;
  const delta = (name) =>
    before[name] === null || after[name] === null
      ? null
      : after[name] - before[name];
  const ms = (name) => {
    const value = delta(name);
    return value === null ? null : value * 1000;
  };
  const scriptMs = ms("ScriptDuration");
  const layoutMs = ms("LayoutDuration");
  const styleMs = ms("RecalcStyleDuration");
  const taskMs = ms("TaskDuration");
  const devtoolsMs = ms("DevToolsCommandDuration");
  const ownMs =
    scriptMs !== null && layoutMs !== null && styleMs !== null
      ? scriptMs + layoutMs + styleMs
      : null;
  return {
    layouts: delta("LayoutCount"),
    styleRecalcs: delta("RecalcStyleCount"),
    layoutMs,
    styleMs,
    scriptMs,
    busyMs:
      taskMs === null
        ? null
        : devtoolsMs === null
          ? taskMs
          : taskMs - devtoolsMs,
    ownPerFrameMs:
      ownMs !== null && typeof frames === "number" && frames > 0
        ? ownMs / frames
        : null,
  };
}

/**
 * O dublê dos endpoints da central por cima do dublê do gate: intercepta os
 * GET de `/api/delivery/*` que a tela pede e delega o resto ao `fetch` que o
 * gate ja trocou. Tambem instala o gravador de janelas (long tasks e rAF),
 * os marcos de prontidao e o registro de erros, em `globalThis.__mawallBench`.
 */
export function benchFixtureScript(snapshot, { mutations = false } = {}) {
  const embedded = JSON.stringify(JSON.stringify(snapshot));
  return `(() => {
    const MUTATIONS = ${mutations ? "true" : "false"};
    let snapshot = JSON.parse(${embedded});
    const withoutReturnedOf = (source) => ({
      ...source,
      deliveries: source.deliveries.filter(
        (delivery) => !(delivery.status === "DELIVERED" && delivery.returnedAt),
      ),
    });
    let withoutReturned = withoutReturnedOf(snapshot);
    const bench = {
      requests: [],
      marks: {},
      errors: [],
      windows: {},
      snapshotBytes: ${embedded}.length,
      // So com MUTATIONS: atraso artificial de TODA resposta de
      // /api/delivery/* (leituras e comandos), para separar a
      // responsividade da tela da latencia de rede (P36).
      latencyMs: 0,
      commands: [],
    };
    globalThis.__mawallBench = bench;
    // Troca do instantaneo em voo (cenario de permanencia): a proxima leitura
    // da tela ve o novo.
    bench.swapSnapshot = (next) => {
      snapshot = next;
      withoutReturned = withoutReturnedOf(next);
    };
    const nowMs = () => performance.now();

    // ---- marcos de prontidao: MutationObserver, sem polling na pagina -----
    bench.arm = (name, selector) => {
      const armedAt = nowMs();
      let observer = null;
      const check = () => {
        const count = document.querySelectorAll(selector).length;
        if (count === 0) return false;
        bench.marks[name] = { armedAt, matchedAt: nowMs(), count };
        if (observer) observer.disconnect();
        return true;
      };
      if (check()) return;
      observer = new MutationObserver(() => { check(); });
      observer.observe(document, { childList: true, subtree: true, attributes: true });
    };
    bench.arm("page", ".rd-page");
    bench.arm("dockCards", snapshot.deliveries.length === 0
      ? '.rd-panel .rd-empty[data-empty="queue"]'
      : ".rd-panel .rd-dock-scroll .rd-row");
    bench.arm("leaflet", ".rd-map.leaflet-container .leaflet-control-zoom-in");

    // ---- o modo do mapa ao longo do tempo (29/09/2026, V2-P11) --------------
    // O medidor de qualidade (lib/map-quality.ts) troca o mapa para o modo
    // LEVE quando o aparelho engasga, e o leve desenha menos (sem tracejado
    // andando, sem blur). A mesma janela medida em modos diferentes nao se
    // compara: cada janela diz quanto dela passou no modo completo.
    bench.quality = [];
    new MutationObserver((records) => {
      for (const record of records)
        bench.quality.push({ at: nowMs(), value: record.target.getAttribute("data-map-quality") });
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-map-quality"] });
    const qualityAt = (at) => {
      let value = null;
      for (const change of bench.quality) if (change.at <= at) value = change.value;
      return value;
    };
    const fullMsBetween = (from, to) => {
      let total = 0;
      let cursor = from;
      let value = qualityAt(from);
      for (const change of bench.quality) {
        if (change.at <= from || change.at >= to) continue;
        if (value === "full") total += change.at - cursor;
        cursor = change.at;
        value = change.value;
      }
      if (value === "full") total += to - cursor;
      return total;
    };

    // ---- tecla -> proxy de feedback (V2-P03, V2-U23) ------------------------
    // Ouvinte em captura: keydown -> rAF -> tarefa de MessageChannel.
    // Esse fence nao prova rasterizacao nem apresentacao. Event Timing e
    // trace de DrawFrame/apresentacao sao coletados separadamente; o nome
    // raw keyPaint permanece por compatibilidade dos relatorios.
    bench.keyPaint = [];
    addEventListener("keydown", (event) => {
      const start = event.timeStamp;
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          bench.keyPaint.push(performance.now() - start);
          channel.port1.close();
          channel.port2.close();
        };
        channel.port2.postMessage(null);
      });
    }, true);

    // ---- janelas: long tasks + intervalos entre quadros --------------------
    bench.startWindow = (name) => {
      const state = { startedAt: nowMs(), longtasks: [], starts: [], phases: [], frames: [], last: null, rafId: 0, observer: null, active: true, longtaskError: null };
      try {
        state.observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            state.longtasks.push(entry.duration);
            state.starts.push(entry.startTime);
          }
        });
        state.observer.observe({ type: "longtask", buffered: false });
      } catch (error) {
        state.longtaskError = String(error);
      }
      const tick = (timestamp) => {
        if (!state.active) return;
        if (state.last !== null) state.frames.push(timestamp - state.last);
        state.last = timestamp;
        state.rafId = requestAnimationFrame(tick);
      };
      state.rafId = requestAnimationFrame(tick);
      bench.windows[name] = state;
      return state.startedAt;
    };
    // O GESTO DE CADA LONG TASK (29/09/2026, V2-P11): o roteiro marca o
    // inicio de cada gesto; a long task e contada no gesto em que COMECOU.
    // O \`performance.mark\` deixa a mesma fronteira visivel num trace.
    bench.phase = (windowName, phaseName) => {
      const state = bench.windows[windowName];
      const at = nowMs();
      try { performance.mark("bench:" + windowName + ":" + phaseName); } catch {}
      if (state && state.active) state.phases.push({ name: phaseName, at });
      return at;
    };
    const summarizeDurations = (durations) => {
      let maxMs = null;
      let totalMs = 0;
      for (const duration of durations) {
        totalMs += duration;
        if (maxMs === null || duration > maxMs) maxMs = duration;
      }
      return { count: durations.length, maxMs, totalMs };
    };
    bench.stopWindow = (name) => {
      const state = bench.windows[name];
      if (!state) return null;
      state.active = false;
      cancelAnimationFrame(state.rafId);
      if (state.observer) {
        for (const entry of state.observer.takeRecords()) {
          state.longtasks.push(entry.duration);
          state.starts.push(entry.startTime);
        }
        state.observer.disconnect();
      }
      const byPhase = state.phases.map((phase, index) => {
        const until = index + 1 < state.phases.length ? state.phases[index + 1].at : Infinity;
        const durations = state.longtasks.filter((_, i) => state.starts[i] >= phase.at && state.starts[i] < until);
        return { phase: phase.name, ...summarizeDurations(durations), samples: durations };
      });
      const stoppedAt = nowMs();
      return {
        durationMs: stoppedAt - state.startedAt,
        longtasks: summarizeDurations(state.longtasks),
        ...(byPhase.length > 0 ? { longtasksByPhase: byPhase } : {}),
        mapQuality: {
          atStart: qualityAt(state.startedAt),
          atEnd: qualityAt(stoppedAt),
          fullMs: fullMsBetween(state.startedAt, stoppedAt),
        },
        frameIntervals: state.frames,
        longtaskError: state.longtaskError,
      };
    };

    // ---- contagens e diagnostico -----------------------------------------
    const count = (selector) => document.querySelectorAll(selector).length;
    bench.counts = () => ({
      leafletContainers: count(".leaflet-container"),
      mapboxCanvases: count(".mapboxgl-canvas"),
      runCards: count(".rd-panel .rd-dock-scroll .rd-run-card"),
      rows: count(".rd-panel .rd-dock-scroll .rd-row"),
      leafletMarkers: count(".leaflet-marker-icon"),
      vehicleMarkers: count(".rd-vehicle-art"),
      domNodes: document.getElementsByTagName("*").length,
    });
    bench.mapDiag = () => {
      const diag = globalThis.__mawallMapDiag;
      if (!diag) return null;
      try { return JSON.parse(JSON.stringify(diag)); } catch { return null; }
    };
    bench.navigation = () => {
      const [entry] = performance.getEntriesByType("navigation");
      const resources = performance.getEntriesByType("resource");
      return entry
        ? {
            domContentLoadedMs: entry.domContentLoadedEventEnd,
            loadEventEndMs: entry.loadEventEnd,
            documentTransferBytes: entry.transferSize,
            resourceCount: resources.length,
            resourceTransferBytes: resources.reduce((sum, item) => sum + (item.transferSize || 0), 0),
          }
        : null;
    };
    globalThis.addEventListener("error", (event) => {
      bench.errors.push({ kind: "error", message: String(event.error?.stack || event.message || event.error).slice(0, 500) });
    });
    globalThis.addEventListener("unhandledrejection", (event) => {
      bench.errors.push({ kind: "unhandledrejection", message: String(event.reason?.stack || event.reason).slice(0, 500) });
    });

    // ---- o dublê dos endpoints da central ----------------------------------
    const base = globalThis.fetch.bind(globalThis);
    // O CORPO SERIALIZADO UMA VEZ POR OBJETO (27/09/2026). Em producao quem
    // serializa o instantaneo e o SERVIDOR; o navegador so faz o parse. O
    // duble fazia \`JSON.stringify\` de ate 2 MiB NA THREAD DA PAGINA a cada
    // leitura, e esse custo (que nao e da app) entrava nas long tasks
    // medidas. O parse (\`response.json()\`) continua acontecendo, como la.
    const bodies = new WeakMap();
    const bodyOf = (payload) => {
      if (payload === null || typeof payload !== "object") return JSON.stringify(payload);
      let body = bodies.get(payload);
      if (body === undefined) {
        body = JSON.stringify(payload);
        bodies.set(payload, body);
      }
      return body;
    };
    const json = (payload, status = 200) =>
      Promise.resolve(new Response(bodyOf(payload), {
        status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      }));
    globalThis.fetch = (input, init = {}) => {
      const raw = typeof input === "string" ? input : input.url;
      const url = new URL(raw, globalThis.location.href);
      const method = String(init.method || "GET").toUpperCase();
      if (url.origin !== globalThis.location.origin || !url.pathname.startsWith("/api/delivery/")) {
        return base(input, init);
      }
      const entry = { method, path: url.pathname, search: url.search, status: null };
      bench.requests.push(entry);
      const respond = (payload, status = 200) => {
        entry.status = status;
        const latency = MUTATIONS ? bench.latencyMs : 0;
        if (latency > 0) {
          return new Promise((resolvePromise) => setTimeout(resolvePromise, latency)).then(() => json(payload, status));
        }
        return json(payload, status);
      };
      if (MUTATIONS) {
        // O SERVIDOR SIMULADO DOS COMANDOS (27/09/2026): despachar e recolher
        // respondem 200 com a forma de \`api.ts\`, montada do proprio
        // instantaneo. O instantaneo NAO muda depois do comando (a doca
        // continua vendo o mesmo estado); mede-se a tela do clique a resposta,
        // nao a coerencia do servidor, que e assunto das suites de integracao.
        const dispatchMatch = /^\\/api\\/delivery\\/([^/]+)\\/dispatch$/.exec(url.pathname);
        const optionsMatch = /^\\/api\\/delivery\\/([^/]+)\\/route-options$/.exec(url.pathname);
        const collectMatch = /^\\/api\\/delivery\\/runs\\/([^/]+)\\/collect$/.exec(url.pathname);
        if (method === "POST" && optionsMatch) {
          const delivery = snapshot.deliveries.find((item) => item.id === decodeURIComponent(optionsMatch[1]));
          if (!delivery) return respond({ code: "DELIVERY_NOT_FOUND" }, 404);
          const geometry = Array.isArray(delivery.routeGeometry) && delivery.routeGeometry.length > 1
            ? delivery.routeGeometry
            : [[snapshot.origin.lng, snapshot.origin.lat], [delivery.lng, delivery.lat]];
          return respond({
            deliveryId: delivery.id,
            computedAt: new Date().toISOString(),
            options: [{
              index: 0,
              label: "Rota sintetica",
              geometry,
              durationSec: delivery.routeDurationSec ?? 900,
              distanceMeters: delivery.distanceMeters ?? 3000,
              source: "osrm",
              liveTraffic: false,
              congestion: "UNKNOWN",
              trafficDelaySec: null,
              deltaMinutes: 0,
            }],
          });
        }
        if (method === "POST" && dispatchMatch) {
          const id = decodeURIComponent(dispatchMatch[1]);
          const delivery = snapshot.deliveries.find((item) => item.id === id);
          if (!delivery) return respond({ code: "DELIVERY_NOT_FOUND" }, 404);
          bench.commands.push({ kind: "dispatch", id, respondedAt: performance.now() + bench.latencyMs });
          return respond({
            ok: true,
            deliveryId: id,
            courierId: delivery.courierId ?? null,
            stops: [{ id, code: delivery.code, customerName: delivery.customerName, routeSeq: 1, etaMinutes: delivery.etaMinutes ?? 20, legMeters: delivery.distanceMeters ?? 3000 }],
            skipped: [],
          });
        }
        if (method === "POST" && collectMatch) {
          const runId = decodeURIComponent(collectMatch[1]);
          const run = snapshot.runs.find((item) => item.id === runId);
          if (!run) return respond({ code: "RUN_NOT_FOUND" }, 404);
          bench.commands.push({ kind: "collect", id: runId, respondedAt: performance.now() + bench.latencyMs });
          const at = new Date().toISOString();
          return respond({
            ok: true,
            receiptId: "bench-receipt-" + runId,
            runId,
            collectedAt: at,
            returnedAt: at,
            settlement: "SETTLED",
            settlementPendingReason: null,
            cashCollectedCents: run.collect?.expectedCashCents ?? 0,
            changeFundReturnedCents: run.changeFundCents ?? 0,
            differenceCents: 0,
            closed: true,
            stops: run.stopIds.map((deliveryId) => ({ deliveryId, settled: true, paymentStatus: "PAID", receivedCents: null, changeCents: 0 })),
          });
        }
      }
      if (method !== "GET") {
        // Nenhuma mutacao e respondida pelo benchmark: 503 nomeado, e o
        // relatorio lista a chamada para quem quiser decidir o que fazer.
        return respond({ code: "BENCH_FIXTURE_READ_ONLY", message: "O benchmark nao responde mutacoes." }, 503);
      }
      switch (url.pathname) {
        case "/api/delivery/map-snapshot": {
          const includeReturned = url.searchParams.get("includeReturned");
          if (includeReturned !== null && includeReturned !== "true" && includeReturned !== "false") {
            return respond({ statusCode: 400, error: "Bad Request", message: ["includeReturned must be one of the following values: true, false"] }, 400);
          }
          return respond(includeReturned === "true" ? snapshot : withoutReturned);
        }
        case "/api/delivery/overview":
          return respond(withoutReturned);
        case "/api/delivery/summary":
          return respond({ stats: snapshot.stats, lateCount: snapshot.intel.late.length });
        case "/api/delivery/couriers":
          return respond(snapshot.couriers);
        case "/api/delivery/isochrone":
          return respond({ available: false, geojson: null });
        case "/api/delivery/sinapse/departures": {
          // A Sinapse em OBSERVE (26/09/2026): o servidor calcula e registra,
          // mas nao sugere, e a doca nao desenha cartao nenhum. E o modo padrao
          // de uma loja que nao ligou o assistir — o que o benchmark mede. Sem
          // esta resposta a rota caia no 503 e a doca media um cartao de erro.
          const basedOnNow = new Date();
          return respond({
            mode: "OBSERVE",
            basedOnNow: basedOnNow.toISOString(),
            computedAt: basedOnNow.toISOString(),
            expiresAt: new Date(basedOnNow.getTime() + 120_000).toISOString(),
            decisionId: null,
            plan: null,
            suggestion: null,
            stops: [],
            missing: [],
          });
        }
        default:
          return respond({ code: "BENCH_FIXTURE_NOT_IMPLEMENTED", message: "Endpoint fora da allowlist do benchmark." }, 503);
      }
    };
  })();`;
}

// ---------------------------------------------------------------------------
// CDP: avaliacao, esperas e gestos
// ---------------------------------------------------------------------------

export async function evaluate(cdp, expression) {
  const response = await withTimeout(
    cdp.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }),
    TIMEOUTS.CDP_EVALUATE_TIMEOUT,
    "CDP_EVALUATE_TIMEOUT",
  );
  if (response.exceptionDetails) {
    throw new Error(
      `BROWSER_EVALUATION_FAILED: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? "unknown"}`,
    );
  }
  return response.result.value;
}

export async function waitForDocument(cdp) {
  const deadline = Date.now() + TIMEOUTS.DOCUMENT_LOAD_TIMEOUT;
  while (Date.now() < deadline) {
    if ((await evaluate(cdp, "document.readyState")) === "complete") return;
    await delay(100);
  }
  throw new Error(
    `DOCUMENT_LOAD_TIMEOUT: excedeu ${TIMEOUTS.DOCUMENT_LOAD_TIMEOUT} ms`,
  );
}

/**
 * Espera um marco (`bench.arm`) aparecer. Devolve `{ sinceArmMs, atMs, count }`
 * — `atMs` e `performance.now()` no instante do marco (ms desde a navegacao).
 * Opcional: no estouro devolve `null` em vez de lancar, e o relatorio diz.
 */
export async function waitForMark(
  cdp,
  name,
  timeoutName,
  { optional = false } = {},
) {
  const timeoutMs = TIMEOUTS[timeoutName];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const mark = await evaluate(
      cdp,
      `globalThis.__mawallBench?.marks?.[${JSON.stringify(name)}] ?? null`,
    );
    if (mark)
      return {
        sinceArmMs: mark.matchedAt - mark.armedAt,
        atMs: mark.matchedAt,
        count: mark.count,
      };
    await delay(50);
  }
  if (optional) return null;
  const diagnostics = await evaluate(
    cdp,
    `JSON.stringify({
      url: location.href,
      title: document.title,
      body: (document.body?.innerText || "").replace(/\\s+/g, " ").slice(0, 300),
      errors: globalThis.__mawallBench?.errors ?? [],
      requests: (globalThis.__restaurantOsQuality?.requests ?? []).slice(-20).map((r) => r.method + " " + r.path + " " + r.status),
      benchRequests: (globalThis.__mawallBench?.requests ?? []).slice(-20).map((r) => r.method + " " + r.path + r.search + " " + r.status),
    })`,
  ).catch((error) => JSON.stringify({ diagnosticError: String(error) }));
  throw new Error(
    `${timeoutName}: ${name} nao apareceu em ${timeoutMs} ms ${diagnostics}`,
  );
}

export async function rectOf(cdp, selector, { scroll = true } = {}) {
  return evaluate(
    cdp,
    `(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      ${scroll ? 'element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });' : ""}
      const box = element.getBoundingClientRect();
      if (!(box.width > 0 && box.height > 0)) return null;
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, width: box.width, height: box.height, left: box.left, top: box.top };
    })()`,
  );
}

export async function mouse(cdp, type, x, y, extra = {}) {
  await cdp.send("Input.dispatchMouseEvent", {
    type,
    x: Math.round(x),
    y: Math.round(y),
    ...extra,
  });
}

export async function click(cdp, x, y) {
  await mouse(cdp, "mouseMoved", x, y);
  await mouse(cdp, "mousePressed", x, y, {
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await mouse(cdp, "mouseReleased", x, y, {
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

/** Clica no centro do primeiro elemento do seletor; `false` quando ele nao esta na tela. */
export async function clickSelector(cdp, selector) {
  const box = await rectOf(cdp, selector);
  if (!box) return false;
  await click(cdp, box.x, box.y);
  return true;
}

export async function key(
  cdp,
  { key: keyName, code, text, windowsVirtualKeyCode, modifiers = 0, commands },
) {
  const base = { key: keyName, code, windowsVirtualKeyCode, modifiers };
  await cdp.send("Input.dispatchKeyEvent", {
    type: text ? "keyDown" : "rawKeyDown",
    ...base,
    ...(text ? { text, unmodifiedText: text } : {}),
    ...(commands ? { commands } : {}),
  });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

// ---------------------------------------------------------------------------
// O roteiro de gestos
// ---------------------------------------------------------------------------

export async function scrollDock(cdp) {
  const box = await rectOf(cdp, ".rd-panel .rd-dock-scroll", { scroll: false });
  if (!box) return { done: false };
  await mouse(cdp, "mouseMoved", box.x, box.y);
  for (let i = 0; i < 8; i += 1) {
    await mouse(cdp, "mouseWheel", box.x, box.y, { deltaX: 0, deltaY: 320 });
    await delay(90);
  }
  for (let i = 0; i < 4; i += 1) {
    await mouse(cdp, "mouseWheel", box.x, box.y, { deltaX: 0, deltaY: -320 });
    await delay(90);
  }
  return { done: true };
}

/**
 * Cinco selecoes: os nos de parada dos cartoes de corrida (um cartao pode
 * ter ate quatro), na ordem da doca; linhas soltas completam quando a vista
 * tem menos paradas que isso. `available` diz quantas havia de fato.
 */
export async function selectCards(cdp, wanted) {
  const targets = await evaluate(
    cdp,
    `(() => {
      const out = [];
      for (const node of document.querySelectorAll(".rd-panel .rd-dock-scroll .rd-run-card [data-stop-id]")) {
        out.push({ kind: "stop", id: node.getAttribute("data-stop-id") });
        if (out.length >= ${wanted}) break;
      }
      if (out.length < ${wanted}) {
        for (const row of document.querySelectorAll(".rd-panel .rd-dock-scroll .rd-row[data-delivery-id]")) {
          out.push({ kind: "row", id: row.getAttribute("data-delivery-id") });
          if (out.length >= ${wanted}) break;
        }
      }
      return out;
    })()`,
  );
  let clicked = 0;
  for (const target of targets) {
    const selector =
      target.kind === "stop"
        ? `.rd-panel .rd-dock-scroll [data-stop-id=${JSON.stringify(target.id)}]`
        : `.rd-panel .rd-dock-scroll .rd-row[data-delivery-id=${JSON.stringify(target.id)}]`;
    if (await clickSelector(cdp, selector)) clicked += 1;
    await delay(200);
  }
  return { requested: wanted, available: targets.length, clicked };
}

/**
 * Oito DIGITOS, a 120 ms por tecla. Digitos de proposito: com letras a ilha
 * dispararia a busca de endereco (`POST /delivery/address/search`), que o
 * benchmark nao responde; com digitos a fila e filtrada localmente a cada
 * tecla — os sete primeiros zeros casam com os telefones de fixture (DDD 00),
 * o oitavo esvazia a lista, entao a janela cobre a lista cheia e o vazio.
 */
export async function typeSearch(cdp, text) {
  // A ILHA NASCE FECHADA: e uma lupa de 2,75rem, e o `input` dentro dela tem
  // largura zero ate a ilha receber foco ou hover. O gesto do operador e
  // clicar na lupa (o `label` foca o campo, a pilula cresce) e so entao
  // digitar — clicar direto no `input` acharia um alvo sem tamanho.
  const opened = await clickSelector(cdp, ".rd-island .rd-triage-search");
  if (!opened) return { done: false, reason: "ilha de busca ausente" };
  await delay(400);
  const focused = await evaluate(
    cdp,
    `document.activeElement === document.querySelector(".rd-triage-search input")`,
  );
  if (!focused) {
    const clicked = await clickSelector(cdp, ".rd-triage-search input");
    if (!clicked)
      return { done: false, reason: "o campo nao abriu nem recebeu foco" };
  }
  for (const character of text) {
    await key(cdp, {
      key: character,
      code: /\d/.test(character)
        ? `Digit${character}`
        : `Key${character.toUpperCase()}`,
      text: character,
      windowsVirtualKeyCode: character.toUpperCase().charCodeAt(0),
    });
    await delay(120);
  }
  return { done: true, typed: text.length };
}

export async function clearSearch(cdp) {
  const current = await evaluate(
    cdp,
    `document.querySelector(".rd-triage-search input")?.value ?? ""`,
  );
  if (!current) return;
  const focused = await evaluate(
    cdp,
    `document.activeElement === document.querySelector(".rd-triage-search input")`,
  );
  if (!focused) {
    // Com texto a ilha fica aberta (`is-open`), entao o campo tem tamanho.
    await clickSelector(cdp, ".rd-triage-search input");
  }
  await key(cdp, {
    key: "a",
    code: "KeyA",
    windowsVirtualKeyCode: 65,
    modifiers: 2,
    commands: ["selectAll"],
  });
  await key(cdp, {
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
  });
  await delay(150);
  const remaining = await evaluate(
    cdp,
    `document.querySelector(".rd-triage-search input")?.value ?? ""`,
  );
  if (remaining) {
    // Fallback: o setter nativo + evento `input`, que o React 19 ouve.
    await evaluate(
      cdp,
      `(() => {
        const input = document.querySelector(".rd-triage-search input");
        if (!input) return;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`,
    );
  }
  // Solta o foco do campo para os gestos seguintes nao digitarem nele.
  await evaluate(
    cdp,
    `document.activeElement instanceof HTMLElement && document.activeElement.blur()`,
  );
}

export async function panZoomMap(cdp) {
  const box = await rectOf(cdp, ".rd-page .rd-map", { scroll: false });
  if (!box) return { done: false };
  // A direita do centro: longe da doca (esquerda) e da ilha de busca (topo).
  const x = box.left + box.width * 0.68;
  const y = box.top + box.height * 0.55;
  await mouse(cdp, "mouseMoved", x, y);
  await mouse(cdp, "mousePressed", x, y, {
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  let cx = x;
  let cy = y;
  for (let i = 0; i < 12; i += 1) {
    cx -= 24;
    cy += 9;
    await mouse(cdp, "mouseMoved", cx, cy, { button: "left", buttons: 1 });
    await delay(30);
  }
  await mouse(cdp, "mouseReleased", cx, cy, {
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await delay(200);
  for (const deltaY of [-200, -200, 200, 200]) {
    await mouse(cdp, "mouseWheel", cx, cy, { deltaX: 0, deltaY });
    await delay(300);
  }
  return { done: true };
}

// ---------------------------------------------------------------------------
// Heap: 3 ciclos abrir/fechar
// ---------------------------------------------------------------------------

export async function heapUsedBytes(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await delay(200);
  const { metrics } = await cdp.send("Performance.getMetrics");
  const metric = metrics.find((item) => item.name === "JSHeapUsedSize");
  return metric ? metric.value : null;
}

export async function waitCount(cdp, selector, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const count = await evaluate(
      cdp,
      `document.querySelectorAll(${JSON.stringify(selector)}).length`,
    );
    if (predicate(count)) return true;
    await delay(50);
  }
  return false;
}

/** Required UI state: timeout cannot silently certify an incomplete page. */
export async function requireCount(cdp, selector, predicate, timeoutMs) {
  if (!(await waitCount(cdp, selector, predicate, timeoutMs)))
    throw new Error(`REQUIRED_UI_STATE_TIMEOUT: ${selector}`);
}

export async function heapCycles(cdp, cycles, { empty = false } = {}) {
  const handle = await rectOf(cdp, ".rd-panel .rd-dock-handle", {
    scroll: false,
  });
  const mechanism = handle ? "handle" : "tabs";
  const before = await heapUsedBytes(cdp);
  for (let i = 0; i < cycles; i += 1) {
    if (mechanism === "handle") {
      await clickSelector(cdp, ".rd-panel .rd-dock-handle");
      await delay(500);
      await clickSelector(cdp, ".rd-panel .rd-dock-handle");
      await delay(500);
    } else {
      // Fecha a vista de corridas (volta a "Saidas") e reabre "Na rua": os
      // cartoes de corrida sao desmontados e remontados a cada ciclo.
      await clickSelector(cdp, '.rd-tabs .rd-tab[data-tone="pending"]');
      await requireCount(
        cdp,
        ".rd-panel .rd-dock-scroll .rd-run-card",
        (count) => count === 0,
        2_000,
      );
      await delay(300);
      await clickSelector(cdp, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await requireCount(
        cdp,
        ".rd-panel .rd-dock-scroll .rd-run-card",
        (count) => (empty ? count === 0 : count > 0),
        2_000,
      );
      await delay(300);
    }
  }
  const after = await heapUsedBytes(cdp);
  return {
    mechanism,
    empty,
    cycles,
    beforeBytes: before,
    afterBytes: after,
    deltaBytes: before !== null && after !== null ? after - before : null,
  };
}

// ---------------------------------------------------------------------------
// Trace da janela de gestos (--trace, 29/09/2026, V2-P11)
// ---------------------------------------------------------------------------

/**
 * As categorias do painel Performance do DevTools: tarefas (`toplevel`),
 * eventos de timeline (script, estilo, layout, pintura), amostras de CPU do V8
 * (para nomear a funcao dentro da tarefa), o rastro de invalidacao de estilo
 * (qual no e qual mudanca mandaram recalcular o estilo) e `performance.mark`
 * (a fronteira de cada gesto). O trace pesa no thread: os numeros de uma
 * execucao com trace nao se comparam com os de uma sem; ele serve para
 * ATRIBUIR, nao para medir.
 */
export const TRACE_CATEGORIES = Object.freeze([
  "toplevel",
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.frame",
  "v8.execute",
  "blink.user_timing",
]);

/** `<base>.json` -> `<base>-<perfil>-<n>.json` (um arquivo por execucao medida). */
export function traceFileFor(base, profile, runIndex) {
  const stem = base.endsWith(".json") ? base.slice(0, -5) : base;
  return `${stem}-${profile}-${runIndex}.json`;
}

/**
 * Liga o `Tracing` do CDP na aba e devolve `stop(arquivo)`, que encerra,
 * le o stream (`IO.read`) e grava o JSON no disco sem montar o trace inteiro
 * em memoria. O `CdpClient` do gate nao expoe eventos; o ouvinte fica direto
 * no socket, so pelo tempo do trace.
 */
export async function startTrace(page) {
  let resolveComplete;
  const complete = new Promise((resolvePromise) => {
    resolveComplete = resolvePromise;
  });
  const onMessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method === "Tracing.tracingComplete")
      resolveComplete(message.params);
  };
  page.socket.addEventListener("message", onMessage);
  await page.send("Tracing.start", {
    transferMode: "ReturnAsStream",
    traceConfig: {
      recordMode: "recordAsMuchAsPossible",
      includedCategories: [...TRACE_CATEGORIES],
    },
  });
  return {
    async stop(file) {
      await page.send("Tracing.end");
      const { stream } = await withTimeout(
        complete,
        TIMEOUTS.TRACE_COMPLETE_TIMEOUT,
        "TRACE_COMPLETE_TIMEOUT",
      );
      page.socket.removeEventListener("message", onMessage);
      await mkdir(dirname(file), { recursive: true });
      const handle = await open(file, "w");
      try {
        for (;;) {
          const chunk = await page.send("IO.read", {
            handle: stream,
            size: 1 << 20,
          });
          if (chunk.data)
            await handle.write(
              chunk.base64Encoded
                ? Buffer.from(chunk.data, "base64")
                : chunk.data,
            );
          if (chunk.eof) break;
        }
      } finally {
        await handle.close();
        await page.send("IO.close", { handle: stream }).catch(() => {});
      }
      return file;
    },
  };
}

// ---------------------------------------------------------------------------
// Uma execucao
// ---------------------------------------------------------------------------

/**
 * Long tasks por gesto do roteiro (a tarefa conta no gesto em que comecou);
 * `null` quando a janela nao marcou gestos.
 */
export function summarizeByPhase(phases) {
  if (!Array.isArray(phases)) return null;
  return phases.map(({ phase, count, maxMs, totalMs, samples }) => ({
    phase,
    count,
    maxMs,
    totalMs,
    over50: samples.filter((ms) => ms >= 50).length,
    over100: samples.filter((ms) => ms >= 100).length,
    samples,
  }));
}

export function summarizeWindow(window) {
  if (!window) return null;
  const frames = percentiles(window.frameIntervals);
  const byPhase = summarizeByPhase(window.longtasksByPhase);
  return {
    durationMs: window.durationMs,
    longtasks: window.longtasks,
    ...(byPhase ? { longtasksByPhase: byPhase } : {}),
    mapQuality: window.mapQuality ?? null,
    longtaskError: window.longtaskError,
    raf: {
      frames: frames.n,
      p50: frames.p50,
      p95: frames.p95,
      max: frames.max,
    },
    mainThread: window.mainThread ?? null,
  };
}

/** Uma janela do gravador da pagina com o custo do thread principal junto. */
export async function measuredWindow(cdp, name, body) {
  const before = await mainThreadMetrics(cdp);
  await evaluate(
    cdp,
    `globalThis.__mawallBench.startWindow(${JSON.stringify(name)})`,
  );
  const extra = await body();
  const window = await evaluate(
    cdp,
    `globalThis.__mawallBench.stopWindow(${JSON.stringify(name)})`,
  );
  const after = await mainThreadMetrics(cdp);
  if (window) {
    window.mainThread = mainThreadDelta(
      before,
      after,
      window.frameIntervals?.length ?? 0,
    );
  }
  return { window, extra };
}

async function measureRun({
  browserCdp,
  port,
  previewUrl,
  fixtureScript,
  benchScript,
  options,
  empty = false,
  trace = null,
}) {
  const { targetId } = await browserCdp.send("Target.createTarget", {
    url: "about:blank",
  });
  const page = await CdpClient.connect(
    `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
  );
  const started = Date.now();
  try {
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
    await page.send("Page.addScriptToEvaluateOnNewDocument", {source: "(() => {\n  const nativeRaf = window.requestAnimationFrame;\n  const identities = new WeakMap();\n  const limit = 25000;\n  let active = null;\n  const windows = [];\n  let nextIdentity = 0;\n  const classify = callback => {\n    let meta = identities.get(callback);\n    if (meta) return meta;\n    const start = performance.now();\n    const stack = new Error().stack || '';\n    const callsite = stack.split('\\n').find(line => /https?:/.test(line)) || '';\n    const origin = /https?:\\/\\/(?:127\\.0\\.0\\.1|localhost):\\d+\\/assets\\//.test(callsite)\n      ? 'application-and-sdk'\n      : /https?:/.test(callsite) ? 'host-or-external' : 'instrument-or-unknown';\n    meta = { id: ++nextIdentity, origin, callsite, classificationMs: performance.now() - start };\n    identities.set(callback, meta);\n    if (active) {\n      active.classificationCount++;\n      active.classificationMs += meta.classificationMs;\n      if (active.callsites.size < 200) active.callsites.add(callsite);\n    }\n    return meta;\n  };\n  window.requestAnimationFrame = function(callback) {\n    const schedulingStart = performance.now();\n    const meta = classify(callback);\n    const id = nativeRaf.call(window, function(timestamp) {\n      const start = performance.now();\n      try { return callback.call(this, timestamp); }\n      finally {\n        const end = performance.now();\n        if (active) {\n          let frame = active.frames.get(timestamp);\n          if (!frame && active.frames.size < limit) {\n            frame = {timestamp, callbacks:0, totalMs:0, applicationMs:0, externalMs:0, instrumentOrUnknownMs:0, maxCallbackMs:0};\n            active.frames.set(timestamp,frame);\n          }\n          if (!frame) active.overflow = true;\n          else {\n            const duration = end - start;\n            frame.callbacks++;\n            frame.totalMs += duration;\n            frame.maxCallbackMs = Math.max(frame.maxCallbackMs,duration);\n            if (meta.origin === 'application-and-sdk') frame.applicationMs += duration;\n            else if (meta.origin === 'host-or-external') frame.externalMs += duration;\n            else frame.instrumentOrUnknownMs += duration;\n          }\n          active.recordingMs += performance.now() - end;\n        }\n      }\n    });\n    if (active) active.schedulingWrapperMs += performance.now() - schedulingStart;\n    return id;\n  };\n  window.__centralFrameProbe = {\n    start(name) {\n      if (active) throw Error('Frame probe window already active');\n      active = {name,start:performance.now(),frames:new Map(),callsites:new Set(),classificationMs:0,classificationCount:0,schedulingWrapperMs:0,recordingMs:0,overflow:false};\n    },\n    end() {\n      if (!active) throw Error('No active frame probe window');\n      const value = active;\n      active = null;\n      windows.push({...value,end:performance.now(),frames:[...value.frames.values()],callsites:[...value.callsites]});\n    },\n    read() {\n      return {method:'Integral callback durations grouped by shared native rAF timestamp; never split across BeginFrame boundaries. Registration stack classifies callback once per function identity, with classification and wrapper overhead reported separately. App includes bundled SDK. Short instrumented diagnostic only, not primary latency benchmark.',windows};\n    }\n  };\n})();\n//# sourceURL=central-frame-observer.js\n"});
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: storagePinScript({ mapDiag: options.mapDiag, quality: options.quality }),
    });
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: fixtureScript,
    });
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: benchScript,
    });
    await page.send("Storage.clearDataForOrigin", {
      origin: new URL(previewUrl).origin,
      storageTypes: "local_storage",
    });
    await page.send("Page.navigate", { url: `${previewUrl}${ROUTE}` });
    await waitForDocument(page);
    const pageMark = await waitForMark(page, "page", "READY_SELECTOR_TIMEOUT");
    const dockMark = await waitForMark(page, "dockCards", "DOCK_CARDS_TIMEOUT");
    const leafletMark = await waitForMark(
      page,
      "leaflet",
      "MAP_READY_TIMEOUT",
      { optional: true },
    );
    await delay(800);

    // A vista "Na rua": do clique ao primeiro cartao de corrida.
    if (!empty)
      await evaluate(
        page,
        `globalThis.__mawallBench.arm("runCards", ".rd-panel .rd-dock-scroll .rd-run-card")`,
      );
    const tabClicked = await clickSelector(
      page,
      '.rd-tabs .rd-tab[data-tone="dispatched"]',
    );
    const runCardsMark =
      tabClicked && !empty
        ? await waitForMark(page, "runCards", "RUN_CARDS_TIMEOUT", {
            optional: true,
          })
        : null;
    await delay(1000);

    await evaluate(page, "(() => {\n   const mode=\"native-opacity\";\n   const map=document.querySelector('.rd-leaflet-map');\n   if(!map) throw Error('Native map absent');\n   if(mode==='native-opacity') { const style=document.createElement('style');style.textContent='.rd-leaflet-map .rd-leaflet-basemap .leaflet-tile {transition:filter 180ms ease-out;}';document.head.append(style); }\n   let phase='idle';const rows=new Map();let count=0,overheadMs=0,overflow=false;\n   const types=['transitionrun','transitionstart','transitioncancel','transitionend'];\n   const listener=event=>{const start=performance.now();const target=event.target;const classes=typeof target.className==='string'?target.className:target.className?.baseVal??'';const key=[phase,event.type,target.tagName,classes,event.propertyName].join('|');let row=rows.get(key);if(!row&&rows.size<256){row={phase,type:event.type,tag:target.tagName,classes,property:event.propertyName,count:0};rows.set(key,row);}if(row)row.count++;else overflow=true;count++;overheadMs+=performance.now()-start;};\n   for(const type of types) map.addEventListener(type,listener);\n   const original=window.__mawallBench.phase;window.__mawallBench.phase=function(windowName,name){phase=name;return original.apply(this,arguments);};\n   window.__transitionControl={read(){for(const type of types)map.removeEventListener(type,listener);return {mode,count,overheadMs,overflow,rows:[...rows.values()],tileTransition:getComputedStyle(document.querySelector('.leaflet-tile')??map).transition,markers:map.querySelectorAll('.leaflet-marker-icon').length,canvas:map.querySelectorAll('canvas').length};}};\n })()");
    const tracing = trace ? await startTrace(page) : null;
    const inventory = await evaluate(page, `(() => { const nodes=[...document.querySelectorAll('.rd-panel button,.rd-tabs button,.rd-map-options button,.rd-island button')]; return {total:nodes.length,enabled:nodes.filter(n=>!n.disabled).length}; })()`);
    await evaluate(page, 'window.__centralFrameProbe.start("idle");performance.mark("central-v4:idle:start")');
    const { window: idle } = await measuredWindow(page, "idle", () =>
      delay(options.idleMs),
    );

    await evaluate(page, 'window.__centralFrameProbe.end();performance.mark("central-v4:idle:end")');
    await evaluate(page, 'window.__centralFrameProbe.start("gestures");performance.mark("central-v4:gestures:start")');
    const gestureLog = {};
    let keyPaintMs = [];
    const phase = (name) =>
      evaluate(
        page,
        `globalThis.__mawallBench.phase("gestures", ${JSON.stringify(name)})`,
      );
    const { window: gestures } = await measuredWindow(
      page,
      "gestures",
      async () => {
        await phase("rolar");
        gestureLog.scroll = empty
          ? { done: false, reason: "empty dock: no rows to scroll" }
          : await scrollDock(page);
        await phase("selecionar");
        gestureLog.select = await selectCards(page, 5);
        const keysBefore = await evaluate(
          page,
          `globalThis.__mawallBench.keyPaint.length`,
        );
        await phase("digitar");
        gestureLog.type = await typeSearch(page, "00000000");
        await delay(100);
        keyPaintMs = await evaluate(
          page,
          `globalThis.__mawallBench.keyPaint.slice(${keysBefore})`,
        );
        await phase("mapa");
        gestureLog.map = await panZoomMap(page);
      },
    );
    await evaluate(page, 'window.__centralFrameProbe.end();performance.mark("central-v4:gestures:end")');
    const traceFile = tracing ? await tracing.stop(trace) : null;
    const frameProbe = await evaluate(page, 'window.__centralFrameProbe.read()');
    const transitionControl = await evaluate(page, 'window.__transitionControl.read()');
    await clearSearch(page);
    await delay(400);

    const heap = await heapCycles(page, 3, { empty });
    const counts = await evaluate(page, `globalThis.__mawallBench.counts()`);
    const mapDiag = await evaluate(page, `globalThis.__mawallBench.mapDiag()`);
    const navigation = await evaluate(
      page,
      `globalThis.__mawallBench.navigation()`,
    );
    const errors = await evaluate(page, `globalThis.__mawallBench.errors`);
    const requests = await evaluate(
      page,
      `JSON.stringify({
        bench: globalThis.__mawallBench.requests,
        gate: (globalThis.__restaurantOsQuality?.requests ?? []).map((r) => ({ method: r.method, path: r.path, search: r.search, status: r.status })),
      })`,
    );
    const parsedRequests = JSON.parse(requests);
    const outsideAllowlist = [
      ...new Set(
        [...parsedRequests.bench, ...parsedRequests.gate]
          .filter((request) => request.status === null || request.status >= 400)
          .map(
            (request) =>
              `${request.method} ${request.path}${request.search ?? ""} -> ${request.status ?? "sem resposta"}`,
          ),
      ),
    ];
    return {
      finalUrl: `${previewUrl}${ROUTE}`,
      wallClockMs: Date.now() - started,
      ...(traceFile ? { traceFile } : {}),
      readiness: {
        pageMs: pageMark.atMs,
        dockReadyMs: dockMark.atMs,
        dockEmptyMs: empty ? dockMark.atMs : null,
        dockCardsMs: empty ? null : dockMark.atMs,
        dockCardsCount: empty ? 0 : dockMark.count,
        leafletReadyMs: leafletMark ? leafletMark.atMs : null,
        runCardsFromClickMs: runCardsMark ? runCardsMark.sinceArmMs : null,
        runCardsCount: runCardsMark ? runCardsMark.count : null,
        navigation,
      },
      idle: summarizeWindow(idle),
      gestures: { ...summarizeWindow(gestures), log: gestureLog },
      keyPaint: { samples: keyPaintMs, ...percentiles(keyPaintMs) },
      heap,
      counts,
      inventory,
      frameProbe,
      transitionControl,
      mapDiag,
      runtimeErrors: errors,
      requestsOutsideAllowlist: outsideAllowlist,
      requestCount: parsedRequests.bench.length + parsedRequests.gate.length,
    };
  } finally {
    page.close();
    await withTimeout(
      browserCdp.send("Target.closeTarget", { targetId }),
      TIMEOUTS.TARGET_CLOSE_TIMEOUT,
      "TARGET_CLOSE_TIMEOUT",
    ).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Agregacao
// ---------------------------------------------------------------------------

const median = (values) => percentile(values, 50);
const maxOf = (values) => {
  const valid = values.filter(
    (value) => typeof value === "number" && Number.isFinite(value),
  );
  return valid.length ? Math.max(...valid) : null;
};
const summarize = (values) => ({
  median: median(values),
  max: maxOf(values),
  n: values.filter((v) => typeof v === "number").length,
});

/** Long tasks por gesto entre execucoes (mediana / max de cada contagem). */
function phaseStats(runs) {
  const names = [
    ...new Set(
      runs.flatMap((run) =>
        (run.gestures?.longtasksByPhase ?? []).map((entry) => entry.phase),
      ),
    ),
  ];
  return names.map((phase) => {
    const pick = (field) =>
      runs.map(
        (run) =>
          run.gestures?.longtasksByPhase?.find(
            (entry) => entry.phase === phase,
          )?.[field] ?? null,
      );
    return {
      phase,
      count: summarize(pick("count")),
      over50: summarize(pick("over50")),
      over100: summarize(pick("over100")),
      maxMs: summarize(pick("maxMs")),
      totalMs: summarize(pick("totalMs")),
    };
  });
}

function aggregate(runs) {
  const pick = (path) => runs.map((run) => path(run));
  const windowStats = (name) => ({
    longtaskCount: summarize(
      pick((run) => run[name]?.longtasks?.count ?? null),
    ),
    longtaskMaxMs: summarize(
      pick((run) => run[name]?.longtasks?.maxMs ?? null),
    ),
    longtaskTotalMs: summarize(
      pick((run) => run[name]?.longtasks?.totalMs ?? null),
    ),
    rafP50: summarize(pick((run) => run[name]?.raf?.p50 ?? null)),
    rafP95: summarize(pick((run) => run[name]?.raf?.p95 ?? null)),
    rafMax: summarize(pick((run) => run[name]?.raf?.max ?? null)),
    frames: summarize(pick((run) => run[name]?.raf?.frames ?? null)),
    durationMs: summarize(pick((run) => run[name]?.durationMs ?? null)),
    layouts: summarize(pick((run) => run[name]?.mainThread?.layouts ?? null)),
    styleRecalcs: summarize(
      pick((run) => run[name]?.mainThread?.styleRecalcs ?? null),
    ),
    layoutMs: summarize(pick((run) => run[name]?.mainThread?.layoutMs ?? null)),
    styleMs: summarize(pick((run) => run[name]?.mainThread?.styleMs ?? null)),
    scriptMs: summarize(pick((run) => run[name]?.mainThread?.scriptMs ?? null)),
    busyMs: summarize(pick((run) => run[name]?.mainThread?.busyMs ?? null)),
    ownPerFrameMs: summarize(
      pick((run) => run[name]?.mainThread?.ownPerFrameMs ?? null),
    ),
    fullQualityMs: summarize(
      pick((run) => run[name]?.mapQuality?.fullMs ?? null),
    ),
  });
  return {
    runs: runs.length,
    readiness: {
      dockReadyMs: summarize(pick((run) => run.readiness.dockReadyMs)),
      dockCardsMs: summarize(pick((run) => run.readiness.dockCardsMs)),
      leafletReadyMs: summarize(pick((run) => run.readiness.leafletReadyMs)),
      runCardsFromClickMs: summarize(
        pick((run) => run.readiness.runCardsFromClickMs),
      ),
      loadEventEndMs: summarize(
        pick((run) => run.readiness.navigation?.loadEventEndMs ?? null),
      ),
    },
    idle: windowStats("idle"),
    gestures: windowStats("gestures"),
    gesturesByPhase: phaseStats(runs),
    // Todas as teclas de todas as execucoes numa amostra so (8 por execucao).
    keyPaint: percentiles(runs.flatMap((run) => run.keyPaint?.samples ?? [])),
    heap: {
      beforeBytes: summarize(pick((run) => run.heap.beforeBytes)),
      afterBytes: summarize(pick((run) => run.heap.afterBytes)),
      deltaBytes: summarize(pick((run) => run.heap.deltaBytes)),
      mechanism: [...new Set(runs.map((run) => run.heap.mechanism))].join(", "),
    },
    counts: Object.fromEntries(
      [
        "leafletContainers",
        "mapboxCanvases",
        "runCards",
        "rows",
        "leafletMarkers",
        "vehicleMarkers",
        "domNodes",
      ].map((key) => [
        key,
        summarize(pick((run) => run.counts?.[key] ?? null)),
      ]),
    ),
    runtimeErrors: runs.reduce((sum, run) => sum + run.runtimeErrors.length, 0),
    requestsOutsideAllowlist: [
      ...new Set(runs.flatMap((run) => run.requestsOutsideAllowlist)),
    ],
    mapDiagAvailable: runs.some((run) => run.mapDiag !== null),
  };
}

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

export function resolveChromium() {
  const candidates = [
    process.env.CHROME_BIN,
    "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
  ].filter(Boolean);
  for (const candidate of candidates)
    if (existsSync(candidate)) return candidate;
  return findBrowserExecutable();
}

export function launchChromium({
  executable,
  debuggingPort,
  userDataDirectory,
  headful,
  viewport,
  gpu = "software",
}) {
  const args = [
    ...(headful ? [] : ["--headless=new"]),
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    gpu === "hardware" ? "--enable-gpu" : "--disable-gpu",
    "--disable-sync",
    "--metrics-recording-only",
    "--no-first-run",
    "--no-sandbox",
    `--window-size=${viewport.width},${viewport.height}`,
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${debuggingPort}`,
    `--user-data-dir=${userDataDirectory}`,
    "about:blank",
  ];
  return spawn(executable, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

export async function stopBrowser(browser) {
  if (!browser || browser.exitCode !== null) return;
  const exited = new Promise((resolvePromise) =>
    browser.once("exit", resolvePromise),
  );
  browser.kill("SIGTERM");
  await Promise.race([exited, delay(3_000)]);
  if (browser.exitCode === null) {
    browser.kill("SIGKILL");
    await Promise.race([exited, delay(2_000)]);
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

export function parseViewport(value) {
  const match = /^(\d{3,4})x(\d{3,4})$/u.exec(String(value ?? "1440x900"));
  if (!match)
    throw new Error(
      `BENCH_INVALID_VIEWPORT: ${String(value)} (use LARGURAxALTURA)`,
    );
  return { width: Number(match[1]), height: Number(match[2]) };
}

export function parseGpu(value = "software") {
  if (value === "software" || value === "hardware") return value;
  throw new Error(`BENCH_INVALID_GPU: ${value} (use software ou hardware)`);
}

// A flag pede aceleracao; somente o CDP comprova qual renderer foi usado.
export async function gpuInfo(browserCdp) {
  try {
    const { gpu } = await browserCdp.send("SystemInfo.getInfo");
    return {
      devices: gpu.devices,
      auxiliary: gpu.auxAttributes,
      features: gpu.featureStatus,
      workarounds: gpu.driverBugWorkarounds,
    };
  } catch (error) {
    return { unavailable: String(error) };
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), [
    "quality",
    "profiles",
    "runs",
    "warmup",
    "seed",
    "stress",
    "headful",
    "idle-ms",
    "viewport",
    "out",
    "map-diag",
    "trace",
    "gpu",
    "dist",
  ]);
  if (!['full','lite','auto'].includes(flags.quality ?? 'full')) throw new Error('Invalid quality');
  const requested = parseList(flags.profiles);
  const profiles = requested ?? [
    ...DEFAULT_PROFILES,
    ...(flags.stress ? ["estresse"] : []),
  ];
  for (const profile of profiles) {
    if (!PROFILE_NAMES.includes(profile)) {
      throw new Error(
        `BENCH_UNKNOWN_PROFILE: ${profile} (use ${PROFILE_NAMES.join(", ")})`,
      );
    }
  }
  const options = {
    quality: flags.quality ?? "full",
    runs: parseInteger(flags.runs, 3, "runs"),
    warmup: parseInteger(flags.warmup, 1, "warmup"),
    seed: parseInteger(flags.seed, 1, "seed"),
    idleMs: parseInteger(flags["idle-ms"], 10_000, "idle-ms"),
    headful: flags.headful === true || flags.headful === "true",
    gpu: parseGpu(flags.gpu),
    dist: resolve(
      root,
      typeof flags.dist === "string" ? flags.dist : "apps/web/dist",
    ),
    viewport: parseViewport(flags.viewport),
    mapDiag: parseMapDiag(flags["map-diag"]),
    trace:
      typeof flags.trace === "string" && flags.trace !== ""
        ? resolve(process.cwd(), flags.trace)
        : null,
  };
  if (options.runs < 1)
    throw new Error("BENCH_INVALID_INTEGER: --runs precisa ser >= 1");
  const outDir = resolve(
    root,
    typeof flags.out === "string" ? flags.out : DEFAULT_OUT,
  );

  const distIndex = resolve(options.dist, "index.html");
  if (!existsSync(distIndex)) {
    process.stderr.write(
      "WEB_BUILD_MISSING: apps/web/dist nao existe. Gere o build antes:\n  pnpm --filter @restaurant-os/web build\n",
    );
    process.exitCode = 2;
    return;
  }
  const distMtime = (await stat(distIndex)).mtime.toISOString();
  const executable = resolveChromium();
  const environment = environmentInfo(root);
  const fixtureScript = authenticatedQualityFixtureScript();

  let preview = null;
  let browser = null;
  let browserCdp = null;
  let profileDirectory = null;
  const perProfile = [];
  let browserVersion = null;
  try {
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort, options.dist);
    await waitForHttp(
      `${previewUrl}/login`,
      TIMEOUTS.PREVIEW_NOT_READY,
      "PREVIEW_NOT_READY",
    );

    const debuggingPort = await availablePort();
    profileDirectory = await mkdtemp(
      join(tmpdir(), "restaurant-os-bench-dock-"),
    );
    browser = launchChromium({
      executable,
      debuggingPort,
      userDataDirectory: profileDirectory,
      headful: options.headful,
      viewport: options.viewport,
      gpu: options.gpu,
    });
    const browserOutput = captureOutput(browser);
    browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${debuggingPort}/json/version`,
      timeoutMs: TIMEOUTS.BROWSER_NOT_READY,
      code: "BROWSER_NOT_READY",
      browser,
      browserOutput,
    });
    // Conexao de NAVEGADOR (Target.*): cada execucao abre e fecha a propria
    // aba; o alvo inicial (about:blank) fica de lado.
    browserCdp = await CdpClient.connect(browserVersion.webSocketDebuggerUrl);
    environment.gpu = await gpuInfo(browserCdp);

    for (const profile of profiles) {
      const now = new Date().toISOString();
      const snapshot = generateDeliverySnapshot(profile, options.seed, { now });
      const summary = snapshotSummary(snapshot);
      const benchScript = benchFixtureScript(snapshot);
      const runs = [];
      const total = options.warmup + options.runs;
      for (let index = 0; index < total; index += 1) {
        const warmup = index < options.warmup;
        const label = warmup
          ? `aquecimento ${index + 1}/${options.warmup}`
          : `execucao ${index - options.warmup + 1}/${options.runs}`;
        process.stdout.write(`[${profile}] ${label}... `);
        const result = await measureRun({
          browserCdp,
          port: debuggingPort,
          previewUrl,
          fixtureScript,
          benchScript,
          options,
          empty: snapshot.deliveries.length === 0,
          trace:
            options.trace && !warmup
              ? traceFileFor(options.trace, profile, index - options.warmup + 1)
              : null,
        });
        process.stdout.write(
          `doca ${formatMs(result.readiness.dockCardsMs)} ms · cartoes de corrida ${formatMs(result.readiness.runCardsFromClickMs)} ms · parado: ${result.idle?.longtasks.count ?? "—"} long tasks, rAF p95 ${formatMs(result.idle?.raf.p95)} ms · gestos: ${result.gestures?.longtasks.count ?? "—"} long tasks (${(result.gestures?.longtasksByPhase ?? []).map((entry) => `${entry.phase} ${entry.count}/${formatMs(entry.maxMs)}`).join(", ")}), rAF p95 ${formatMs(result.gestures?.raf.p95)} ms · modo completo: parado ${formatMs(result.idle?.mapQuality?.fullMs)} ms, gestos ${formatMs(result.gestures?.mapQuality?.fullMs)} ms · heap Δ ${formatBytes(result.heap.deltaBytes)} · 503/sem resposta: ${result.requestsOutsideAllowlist.length}\n`,
        );
        runs.push({ index: index + 1, warmup, ...result });
      }
      const measured = runs.filter((run) => !run.warmup);
      const document = {
        bench: "delivery-dock",
        version: 1,
        profile,
        seed: options.seed,
        snapshotNow: now,
        snapshot: summary,
        settings: {
          quality: options.quality,
          runs: options.runs,
          warmup: options.warmup,
          idleMs: options.idleMs,
          viewport: options.viewport,
          headless: !options.headful,
          gpu: options.gpu,
          dist: options.dist,
          route: ROUTE,
          mapDiag: options.mapDiag ? "on" : "off",
          ...(options.trace ? { trace: "on (numeros nao comparaveis)" } : {}),
        },
        environment: {
          ...environment,
          chromium: browserVersion.Browser,
          chromiumExecutable: executable,
          distMtime,
        },
        mapMode: measured.some((run) => run.counts?.leafletContainers > 0)
          ? "leaflet (fixture sem token Mapbox; tiles dependem da rede do ambiente)"
          : "nenhum motor detectado",
        aggregate: aggregate(measured),
        runs,
      };
      const path = await writeJsonReport(
        resolve(outDir, `dock-${profile}.json`),
        document,
      );
      perProfile.push({ ...document, path });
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

  const markdownPath = await writeMarkdownReport(
    resolve(outDir, "dock.md"),
    renderMarkdown(perProfile, {
      environment,
      browserVersion,
      executable,
      distMtime,
      options,
    }),
  );
  process.stdout.write(
    `\nrelatorios: ${perProfile.map((entry) => entry.path).join("\n            ")}\n            ${markdownPath}\n`,
  );
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

const medMax = (entry, format = formatMs) =>
  entry ? `${format(entry.median)} / ${format(entry.max)}` : "—";

function renderMarkdown(
  perProfile,
  { environment, browserVersion, executable, distMtime, options },
) {
  const readiness = perProfile.map((entry) => [
    entry.profile,
    `${entry.snapshot.deliveries} / ${entry.snapshot.runs}`,
    formatBytes(entry.snapshot.bytes),
    medMax(entry.aggregate.readiness.dockReadyMs),
    medMax(entry.aggregate.readiness.runCardsFromClickMs),
    medMax(entry.aggregate.readiness.leafletReadyMs),
    medMax(entry.aggregate.readiness.loadEventEndMs),
  ]);
  const windowRows = (name) =>
    perProfile.map((entry) => {
      const window = entry.aggregate[name];
      return [
        entry.profile,
        medMax(window.longtaskCount, formatCount),
        medMax(window.longtaskMaxMs),
        medMax(window.longtaskTotalMs),
        medMax(window.rafP50),
        medMax(window.rafP95),
        medMax(window.rafMax),
        medMax(window.frames, formatCount),
      ];
    });
  const windowHeaders = [
    "perfil",
    "long tasks (n) med / max",
    "long task max (ms)",
    "long tasks total (ms)",
    "rAF p50 (ms)",
    "rAF p95 (ms)",
    "rAF max (ms)",
    "quadros",
  ];
  const mainThreadRows = (name) =>
    perProfile.map((entry) => {
      const window = entry.aggregate[name];
      return [
        entry.profile,
        medMax(window.layouts, formatCount),
        medMax(window.styleRecalcs, formatCount),
        medMax(window.layoutMs),
        medMax(window.styleMs),
        medMax(window.scriptMs),
        medMax(window.busyMs),
        medMax(window.ownPerFrameMs),
      ];
    });
  const mainThreadHeaders = [
    "perfil",
    "layouts",
    "recalculos de estilo",
    "layout (ms)",
    "estilo (ms)",
    "script (ms)",
    "thread ocupado (ms)",
    "script+layout+estilo por rAF, media (ms)",
  ];
  const keyRows = perProfile.map((entry) => {
    const k = entry.aggregate.keyPaint;
    return [
      entry.profile,
      formatCount(k.n),
      formatMs(k.p50),
      formatMs(k.p95),
      formatMs(k.max),
    ];
  });
  const heap = perProfile.map((entry) => [
    entry.profile,
    medMax(entry.aggregate.heap.beforeBytes, formatBytes),
    medMax(entry.aggregate.heap.afterBytes, formatBytes),
    medMax(entry.aggregate.heap.deltaBytes, formatBytes),
    entry.aggregate.heap.mechanism === "handle"
      ? "alca da doca"
      : "abas Saidas/Na rua (alca so existe no celular)",
  ]);
  const counts = perProfile.map((entry) => {
    const c = entry.aggregate.counts;
    return [
      entry.profile,
      medMax(c.leafletContainers, formatCount),
      medMax(c.mapboxCanvases, formatCount),
      medMax(c.runCards, formatCount),
      medMax(c.rows, formatCount),
      medMax(c.leafletMarkers, formatCount),
      medMax(c.vehicleMarkers, formatCount),
      medMax(c.domNodes, formatCount),
      entry.aggregate.runtimeErrors,
      entry.aggregate.requestsOutsideAllowlist.length,
    ];
  });
  const diagRows = perProfile.flatMap((entry) => {
    const last = [...entry.runs].reverse().find((run) => run.mapDiag);
    if (!last)
      return [
        [
          entry.profile,
          "indisponivel (o painel nao expos `window.__mawallMapDiag`)",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
        ],
      ];
    const d = last.mapDiag;
    return [
      [
        entry.profile,
        d.mapCreated,
        d.mapDestroyed,
        d.loopsAlive,
        d.listeners,
        d.setDataCalls,
        d.sourceGeometryRebuilds,
        d.reconciles,
        `${d.markersRich} / ${d.markersLight}`,
        d.lastQuality ?? "—",
      ],
    ];
  });
  const outside = perProfile.flatMap((entry) =>
    entry.aggregate.requestsOutsideAllowlist.map(
      (request) => `- ${entry.profile}: \`${request}\``,
    ),
  );
  const errors = perProfile.flatMap((entry) =>
    entry.runs.flatMap((run) =>
      run.runtimeErrors.map(
        (error) =>
          `- ${entry.profile} (execucao ${run.index}): ${error.kind} — ${error.message.split("\n")[0].slice(0, 200)}`,
      ),
    ),
  );
  return [
    "# Benchmark da doca de entregas (Chromium headless real)",
    "",
    `Rota \`${ROUTE}\` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de \`apps/web/src/lib/testing/delivery-fixtures.mjs\` (semente ${options.seed}, \`now\` = relogio real no inicio de cada perfil) injetado em \`/api/delivery/map-snapshot\`, \`/overview\`, \`/summary\`, \`/couriers\` e \`/isochrone\`; \`/sinapse/departures\` responde OBSERVE (sem cartao). ${options.warmup} aquecimento descartado e ${options.runs} execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.`,
    "",
    "## Ambiente",
    "",
    environmentLines(environment, {
      Chromium: `${browserVersion?.Browser ?? "desconhecido"} (${executable})`,
      Viewport: `${options.viewport.width}×${options.viewport.height}, ${options.headful ? "com janela" : "headless"}, GPU solicitada: ${options.gpu} (CDP no JSON)`,
      "Modo do mapa": perProfile[0]?.mapMode ?? "—",
      "Build (dist/index.html)": distMtime,
      "Janela parada": `${options.idleMs} ms`,
      "Diagnostico do mapa": options.mapDiag
        ? "ligado (`mawall.mapDiag`)"
        : "DESLIGADO (`--map-diag=off`)",
    }),
    "",
    "## Prontidao (ms desde o inicio da navegacao; mediana / max)",
    "",
    markdownTable(
      [
        "perfil",
        "entregas / corridas",
        "JSON",
        "doca pronta (cartoes ou vazio)",
        "aba Na rua -> 1o cartao de corrida",
        "Leaflet pronto",
        "load",
      ],
      readiness,
    ),
    "",
    '"Doca pronta" inclui o carregamento do chunk `RoutesDeliveries` (lazy) e espera cartoes ou o estado vazio real. O perfil vazio registra zero cartoes, nenhuma selecao/rolagem e tempo de primeiro cartao nulo. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).',
    "",
    `## Parado (${options.idleMs / 1000} s sem interacao; mediana / max entre execucoes)`,
    "",
    markdownTable(windowHeaders, windowRows("idle")),
    "",
    "## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)",
    "",
    markdownTable(windowHeaders, windowRows("gestures")),
    "",
    "### Long tasks por gesto (a tarefa conta no gesto em que comecou; mediana / max)",
    "",
    markdownTable(
      [
        "perfil",
        "gesto",
        "long tasks (n)",
        ">= 50 ms",
        ">= 100 ms",
        "maior (ms)",
        "total (ms)",
      ],
      perProfile.flatMap((entry) =>
        (entry.aggregate.gesturesByPhase ?? []).map((row) => [
          entry.profile,
          row.phase,
          medMax(row.count, formatCount),
          medMax(row.over50, formatCount),
          medMax(row.over100, formatCount),
          medMax(row.maxMs),
          medMax(row.totalMs),
        ]),
      ),
    ),
    "",
    "### Modo do mapa por janela (ms no modo completo; mediana / max)",
    "",
    "O medidor de qualidade troca o mapa para o modo leve quando o aparelho engasga (menos desenho: sem tracejado andando, sem blur). Uma janela passada mais tempo no modo completo desenha mais; compare as long tasks com esta coluna ao lado.",
    "",
    markdownTable(
      ["perfil", "parado", "gestos"],
      perProfile.map((entry) => [
        entry.profile,
        medMax(entry.aggregate.idle.fullQualityMs),
        medMax(entry.aggregate.gestures.fullQualityMs),
      ]),
    ),
    "",
    "## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)",
    "",
    'Deltas dos contadores do renderer do inicio ao fim da janela. Incluem a aplicacao, SDK, scripts injetados e sondas do benchmark (`Runtime.evaluate`). A media de (script + layout + estilo) por callback de rAF nao e trabalho proprio p95 nem prova de frame apresentado. Atribuicao e percentis por frame exigem ensaio separado; campos raw ownPerFrameMs permanecem por compatibilidade.',
    "",
    "### Parado",
    "",
    markdownTable(mainThreadHeaders, mainThreadRows("idle")),
    "",
    "### Gestos",
    "",
    markdownTable(mainThreadHeaders, mainThreadRows("gestures")),
    "",
    "## Tecla -> proxy de feedback (busca da doca, 8 teclas por execucao)",
    "",
    "Do `keydown` (ouvinte em captura) ao callback de rAF seguido da tarefa de MessageChannel. Esse proxy nao comprova rasterizacao/apresentacao, nem INP de campo. Event Timing e trace de DrawFrame/apresentacao ficam em ensaios separados. Amostra: todas as teclas das execucoes medidas; campos raw keyPaint mantidos por compatibilidade.",
    "",
    markdownTable(
      ["perfil", "teclas", "p50 (ms)", "p95 (ms)", "max (ms)"],
      keyRows,
    ),
    "",
    "## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)",
    "",
    markdownTable(
      ["perfil", "antes", "depois", "delta (med / max)", "mecanismo"],
      heap,
    ),
    "",
    "## Contagens no fim da execucao (mediana / max)",
    "",
    markdownTable(
      [
        "perfil",
        ".leaflet-container",
        ".mapboxgl-canvas",
        "cartoes de corrida",
        "linhas da doca",
        "marcadores Leaflet",
        "veiculos",
        "nos DOM",
        "erros de runtime",
        "endpoints fora da allowlist",
      ],
      counts,
    ),
    "",
    "## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)",
    "",
    markdownTable(
      [
        "perfil",
        "mapCreated",
        "mapDestroyed",
        "loopsAlive",
        "listeners",
        "setDataCalls",
        "sourceGeometryRebuilds",
        "reconciles",
        "marcadores ricos / leves",
        "lastQuality",
      ],
      diagRows,
    ),
    "",
    "## Endpoints fora da allowlist (503 ou sem resposta)",
    "",
    outside.length > 0 ? outside.join("\n") : "- nenhum",
    "",
    "## Erros de runtime",
    "",
    errors.length > 0 ? errors.join("\n") : "- nenhum",
    "",
    "## Limitacoes",
    "",
    "- **Rede e mapa**: fixture sem token Mapbox. Imagens/tiles nativos nao sao interceptados pelo mock HTTP; registre o bloqueio de rede do ambiente quando existir. A carga externa real participa dos numeros quando a rede esta disponivel.",
    "- O padrao usa `--disable-gpu`; `--gpu=hardware` solicita aceleracao. O JSON registra `SystemInfo.getInfo`, pois a flag ou a presenca de um adaptador nao comprovam o renderer ativo. CPU/RAM reais estao em Ambiente; contencao externa nao e controlada pelo harness.",
    "- **Relogio real**: o instantaneo e gerado com `now` real no inicio de cada perfil, entao a simulacao das motos anda durante a medicao (diferente do gate, que congela `Date`). Duas execucoes do mesmo perfil veem os mesmos dados com `now` distinto em segundos.",
    '- **Abrir/fechar a doca**: no desktop a alca (`.rd-dock-handle`) nao existe; o ciclo de heap alterna as vistas "Saidas"/"Na rua", que desmonta e remonta os cartoes de corrida. Com a alca visivel (celular) o script a usa e o relatorio diz.',
    "- **Busca**: digitos em vez de letras, para nao disparar a busca de endereco (`POST`), que o benchmark nao responde.",
    "- **Prontidao** inclui o chunk lazy da rota servido do preview local com brotli; nao e o tempo de rede de producao.",
    "- Cada execucao e uma aba nova no mesmo processo do Chromium: caches de compilacao do V8 podem aquecer entre execucoes (o aquecimento descartado existe por isso).",
    "",
    "## Arquivos",
    "",
    perProfile
      .map((entry) => `- \`${entry.path.replace(`${root}/`, "")}\``)
      .join("\n"),
  ].join("\n");
}

// Importado por `bench-delivery-scenarios.mjs` (que reusa CDP, gestos e o
// duble): so roda a medicao quando e o script chamado.
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
