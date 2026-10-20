#!/usr/bin/env node
/**
 * CARREGAMENTO DO MAPA DE ROTAS COM O MAPBOX (18/10/2026).
 *
 * POR QUE EXISTE. Os bancos da Central (`bench-delivery-dock.mjs`,
 * `bench-delivery-scenarios.mjs`) medem o Leaflet: a fixture nao tem token do
 * Mapbox e o conteiner nao alcanca `api.mapbox.com`. So que a loja de verdade
 * abre o MAPBOX, e o tempo ate o mapa aparecer e uma ESCADA: dados da rota ->
 * chunk do motor (`MapboxDeliveryMap-*.js`) -> `mapbox-gl.js` do CDN (1,5 MB,
 * ~400 KB comprimido) -> estilo -> primeiro pino. Este banco mede essa escada.
 *
 * COMO. O mesmo build de producao, o mesmo preview comprimido e a mesma
 * fixture dos outros bancos, com `mapboxToken` preenchido. Tudo que a pagina
 * pede a `api.mapbox.com`/`events.mapbox.com` e desviado por CDP
 * (`Fetch.continueRequest` com `url`, invisivel para a pagina) para um
 * servidor local que entrega o `mapbox-gl.js`/`.css` OFICIAIS da versao
 * fixada (o pacote npm `mapbox-gl@3.9.0`, mesmo arquivo do CDN; passe a pasta
 * `dist` dele em `--mapbox-dist`), comprimidos com gzip, e um estilo minimo
 * (fundo, sem tiles). Tiles, glifos e telemetria respondem vazio. O que se
 * mede e o caminho do NOSSO codigo, nao o CDN nem a GPU.
 *
 * O QUE MEDE, por condicao (`--conditions=desktop,celular`):
 *  - marcos desde o inicio da navegacao: doca com cartoes, pedido do chunk do
 *    motor, pedido e fim do `mapbox-gl.js`, pedido do estilo, primeiro pino
 *    do Mapbox no DOM (`.mapboxgl-marker`);
 *  - re-renderizacoes do componente do mapa (o `forwardRef` dentro do `memo`)
 *    e commits do React, por um gancho no `__REACT_DEVTOOLS_GLOBAL_HOOK__`
 *    (funciona no build de producao): ate o mapa pronto, em 10 s parado e em
 *    5 selecoes de cartao;
 *  - o modo de qualidade com que o mapa nasceu e a projecao pedida.
 *
 * `celular` e um nome historico: CPU 4x mais lenta + rede de 150 ms/1,6 Mbps,
 * mas com o MESMO viewport desktop 1440x900, DPR 1 e cliques de mouse.
 * Nao exercita layout mobile, touch, orientacao nem aparelho fisico.
 * `revisit` so preenche localStorage; o cache de rede continua desabilitado.
 *
 * Uso: node scripts/bench-delivery-mapbox-load.mjs --mapbox-dist=<pasta>
 *        [--runs=5] [--warmup=1] [--profile=operacao] [--conditions=a,b]
 *        [--dist=apps/web/dist] [--out=<arquivo.json>] [--label=antes]
 *        [--revisit] (o aparelho ja abriu Rotas nesta loja antes)
 *        [--api-latency=600] (atraso de cada resposta de /api/delivery/*)
 *        [--cpu-profile=<pasta>] (grava um `.cpuprofile` por execucao, da
 *        navegacao ao fim das selecoes; abre no DevTools > Performance)
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { generateDeliverySnapshot } from "../apps/web/src/lib/testing/delivery-fixtures.mjs";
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
  ROUTE,
  benchFixtureScript,
  delay,
  evaluate,
  mainThreadDelta,
  mainThreadMetrics,
  resolveChromium,
  selectCards,
  stopBrowser,
  storagePinScript,
  waitForDocument,
  waitForMark,
} from "./bench-delivery-dock.mjs";
import {
  formatMs,
  parseFlags,
  parseInteger,
  parseList,
  percentile,
} from "./lib/bench-report.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

const CONDITIONS = Object.freeze({
  desktop: { cpu: 1, network: null, hardware: null },
  celular: {
    cpu: 4,
    // Anuncia 4 GB e 4 nucleos para exercitar a escolha automatica de
    // qualidade. O viewport e o gesto continuam desktop/mouse.
    hardware: { deviceMemory: 4, hardwareConcurrency: 4 },
    network: {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    },
  },
});

/** Estilo minimo: so fundo. O motor adiciona as proprias fontes e camadas. */
const MINIMAL_STYLE = JSON.stringify({
  version: 8,
  name: "bench",
  sources: {},
  glyphs: "mapbox://fonts/mapbox/{fontstack}/{range}.pbf",
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#e8e4dc" } },
  ],
});

function startMapboxStub(port, mapboxDist) {
  const js = gzipSync(readFileSync(join(mapboxDist, "mapbox-gl.js")));
  const css = gzipSync(readFileSync(join(mapboxDist, "mapbox-gl.css")));
  const style = gzipSync(Buffer.from(MINIMAL_STYLE));
  const server = createServer((request, response) => {
    const path = new URL(request.url, "http://stub").pathname;
    const send = (body, type) => {
      response.writeHead(200, {
        "content-type": type,
        "content-encoding": "gzip",
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      });
      response.end(body);
    };
    if (path.endsWith("/mapbox-gl.js"))
      return send(js, "application/javascript");
    if (path.endsWith("/mapbox-gl.css")) return send(css, "text/css");
    if (path.startsWith("/styles/v1/"))
      return send(style, "application/json");
    response.writeHead(204, { "access-control-allow-origin": "*" });
    response.end();
  });
  return new Promise((resolvePromise) =>
    server.listen(port, "127.0.0.1", () => resolvePromise(server)),
  );
}

/**
 * Conta renders do componente do mapa sem React DevTools: o renderer chama
 * `onCommitFiberRoot` em todo commit, tambem em producao. O componente e
 * achado pelo formato das props (token + origin + courierColor + runs) e
 * conta como render quando a lista de hooks (`memoizedState`) e outra — o
 * React a reconstroi a cada render e a reaproveita no bailout.
 */
const RENDER_HOOK = `(() => {
  const stats = { commits: 0, mapRenders: 0, why: [], longTasks: [] };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        stats.longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  let lastProps = null;
  let lastValues = null;
  globalThis.__benchRenders = stats;
  let lastState = null;
  const isMap = (fiber) => {
    const p = fiber.memoizedProps;
    return fiber.tag === 11 && p && typeof p === "object" &&
      "token" in p && "origin" in p && "courierColor" in p && "runs" in p;
  };
  const scan = (rootFiber) => {
    const stack = [rootFiber];
    while (stack.length) {
      const fiber = stack.pop();
      if (!fiber) continue;
      if (isMap(fiber)) {
        if (fiber.memoizedState !== lastState) {
          stats.mapRenders += 1;
          lastState = fiber.memoizedState;
          const props = fiber.memoizedProps;
          const changed = lastProps
            ? Object.keys(props).filter((key) => props[key] !== lastProps[key])
            : ["(mount)"];
          const values = [];
          for (let hook = fiber.memoizedState; hook; hook = hook.next)
            values.push(hook.queue ? hook.memoizedState : undefined);
          const preview = (value) =>
            value === null || typeof value !== "object"
              ? String(value).slice(0, 24)
              : Array.isArray(value) ? "array(" + value.length + ")" : "object";
          const stateChanged = lastValues
            ? values
                .map((value, index) => (value !== lastValues[index] ? index + "=" + preview(value) : null))
                .filter(Boolean)
            : [];
          lastValues = values;
          stats.why.push(
            (changed.length ? changed.join(",") : "") +
              (stateChanged.length ? " [" + stateChanged.join(" ") + "]" : ""),
          );
          lastProps = props;
        }
        continue;
      }
      if (fiber.sibling) stack.push(fiber.sibling);
      if (fiber.child) stack.push(fiber.child);
    }
  };
  let nextId = 0;
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject(renderer) { nextId += 1; this.renderers.set(nextId, renderer); return nextId; },
    onCommitFiberRoot(_id, fiberRoot) { stats.commits += 1; scan(fiberRoot.current); },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  // Primeiro pino do Mapbox no DOM: marcador rico (HTML) do motor.
  const arm = () => {
    const bench = globalThis.__mawallBench;
    if (bench?.arm) bench.arm("mapboxPin", ".mapboxgl-marker");
    else setTimeout(arm, 0);
  };
  arm();
  // A projecao e o modo com que o Map nasceu (lidos do construtor).
  const watch = () => {
    const gl = globalThis.mapboxgl;
    if (!gl?.Map) return setTimeout(watch, 5);
    const Original = gl.Map;
    gl.Map = class extends Original {
      constructor(options) {
        globalThis.__benchMapOptions = {
          projection: options.projection,
          antialias: options.antialias,
          at: performance.now(),
        };
        super(options);
      }
    };
  };
  watch();
})();`;

function resourceTimingExpression() {
  return `(() => {
    const out = {};
    for (const entry of performance.getEntriesByType("resource")) {
      const name = entry.name;
      const key = /MapboxDeliveryMap-[^/]+\\.js$/.test(name) ? "engineChunk"
        : /mapbox-gl-loader-[^/]+\\.js$/.test(name) ? "loaderChunk"
        : /mapbox-gl\\.js$/.test(name) ? "mapboxScript"
        : /mapbox-gl\\.css$/.test(name) ? "mapboxCss"
        : /\\/styles\\/v1\\//.test(name) ? "style"
        : /RoutesDeliveries-[^/]+\\.js$/.test(name) ? "routeChunk"
        : null;
      if (key && !out[key])
        out[key] = { start: entry.startTime, end: entry.responseEnd };
    }
    return out;
  })()`;
}

async function measureRun({
  browserCdp,
  port,
  previewUrl,
  scripts,
  condition,
  cpuProfilePath = null,
}) {
  const { targetId } = await browserCdp.send("Target.createTarget", {
    url: "about:blank",
  });
  const page = await CdpClient.connect(
    `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
  );
  try {
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (condition.network)
      await page.send("Network.emulateNetworkConditions", condition.network);
    await page.send("Emulation.setCPUThrottlingRate", { rate: condition.cpu });
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    // O CdpClient do gate so resolve respostas; o evento de pausa do Fetch
    // e lido direto do socket.
    page.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method !== "Fetch.requestPaused") return;
      const params = message.params;
      const original = new URL(params.request.url);
      page
        .send("Fetch.continueRequest", {
          requestId: params.requestId,
          url: `${scripts.stubUrl}${original.pathname}${original.search}`,
        })
        .catch(() => {});
    });
    await page.send("Fetch.enable", {
      patterns: [
        { urlPattern: "https://api.mapbox.com/*" },
        { urlPattern: "https://events.mapbox.com/*" },
      ],
    });
    const hardware = condition.hardware
      ? `(() => {
          const hw = ${JSON.stringify(condition.hardware)};
          for (const [key, value] of Object.entries(hw))
            Object.defineProperty(Navigator.prototype, key, { configurable: true, get: () => value });
        })();`
      : "";
    for (const source of [
      hardware,
      storagePinScript({ mapDiag: true }),
      scripts.revisit,
      scripts.fixture,
      scripts.bench,
      RENDER_HOOK,
    ])
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
    await page.send("Storage.clearDataForOrigin", {
      origin: new URL(previewUrl).origin,
      storageTypes: "local_storage",
    });
    await page.send("Performance.enable");
    if (cpuProfilePath) {
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 200 });
      await page.send("Profiler.start");
    }
    await page.send("Page.navigate", { url: `${previewUrl}${ROUTE}` });
    await waitForDocument(page);
    const dock = await waitForMark(page, "dockCards", "DOCK_CARDS_TIMEOUT");
    const pin = await waitForMark(page, "mapboxPin", "DOCK_CARDS_TIMEOUT", {
      optional: true,
    });
    if (!pin) {
      const why = await evaluate(
        page,
        `JSON.stringify({ canvas: document.querySelectorAll(".mapboxgl-canvas").length, map: document.querySelectorAll(".rd-map").length, unavailable: document.querySelector("[data-map-unavailable]") !== null, diag: globalThis.__mawallMapDiag?.events ?? null, options: globalThis.__benchMapOptions ?? null, resources: ${resourceTimingExpression()} })`,
      );
      throw new Error(`MAPBOX_PIN_TIMEOUT: ${why}`);
    }
    const atReady = await evaluate(page, "({ ...globalThis.__benchRenders })");
    const qualityAtPin = await evaluate(
      page,
      `document.querySelector("[data-map-quality]")?.getAttribute("data-map-quality") ?? null`,
    );
    await delay(10_000);
    const afterIdle = await evaluate(page, "({ ...globalThis.__benchRenders })");
    const beforeSelect = await mainThreadMetrics(page);
    const selection = await selectCards(page, 5);
    await delay(500);
    const selectMainThread = mainThreadDelta(
      beforeSelect,
      await mainThreadMetrics(page),
    );
    const afterSelect = await evaluate(
      page,
      "({ ...globalThis.__benchRenders })",
    );
    const resources = await evaluate(page, resourceTimingExpression());
    if (cpuProfilePath) {
      const { profile } = await page.send("Profiler.stop");
      await writeFile(cpuProfilePath, JSON.stringify(profile));
    }
    const extra = await evaluate(
      page,
      `({
        mapOptions: globalThis.__benchMapOptions ?? null,
        quality: document.querySelector("[data-map-quality]")?.getAttribute("data-map-quality") ?? null,
        mapDiag: globalThis.__mawallMapDiag ? { mapCreated: globalThis.__mawallMapDiag.mapCreated, events: globalThis.__mawallMapDiag.events.slice(0, 8) } : null,
        errors: globalThis.__mawallBench?.errors ?? [],
        mapboxRequests: performance.getEntriesByType("resource").filter((e) => /mapbox\\.com/.test(e.name)).map((e) => [e.name.replace(/\\?.*/, "").slice(-60), Math.round(e.startTime), Math.round(e.responseEnd)]),
      })`,
    );
    const longTaskMs = (from, to) =>
      afterSelect.longTasks
        .filter(([start]) => start >= from && start < to)
        .reduce((sum, [, duration]) => sum + duration, 0);
    return {
      longTaskMsUntilPin: longTaskMs(0, pin.atMs),
      longTaskMsFirst10sAfterPin: longTaskMs(pin.atMs, pin.atMs + 10_000),
      qualityAtPin,
      dockMs: dock.atMs,
      pinMs: pin.atMs,
      resources,
      renders: {
        untilReady: atReady,
        idle10s: {
          commits: afterIdle.commits - atReady.commits,
          mapRenders: afterIdle.mapRenders - atReady.mapRenders,
        },
        select5: {
          clicked: selection.clicked,
          commits: afterSelect.commits - afterIdle.commits,
          mapRenders: afterSelect.mapRenders - afterIdle.mapRenders,
          why: afterSelect.why.slice(afterIdle.why.length),
          scriptMs: selectMainThread?.scriptMs ?? null,
          busyMs: selectMainThread?.busyMs ?? null,
        },
      },
      ...extra,
    };
  } finally {
    await browserCdp
      .send("Target.closeTarget", { targetId })
      .catch(() => {});
    page.close();
  }
}

const median = (values) => {
  const finite = values.filter((value) => Number.isFinite(value));
  return finite.length ? percentile(finite, 50) : null;
};

function summarize(runs) {
  const pick = (fn) => median(runs.map(fn));
  return {
    dockMs: pick((r) => r.dockMs),
    engineChunkStartMs: pick((r) => r.resources.engineChunk?.start),
    mapboxScriptStartMs: pick((r) => r.resources.mapboxScript?.start),
    mapboxScriptEndMs: pick((r) => r.resources.mapboxScript?.end),
    styleStartMs: pick((r) => r.resources.style?.start),
    firstPinMs: pick((r) => r.pinMs),
    mapRendersUntilReady: pick((r) => r.renders.untilReady.mapRenders),
    commitsUntilReady: pick((r) => r.renders.untilReady.commits),
    mapRendersIdle10s: pick((r) => r.renders.idle10s.mapRenders),
    commitsIdle10s: pick((r) => r.renders.idle10s.commits),
    mapRendersSelect5: pick((r) => r.renders.select5.mapRenders),
    commitsSelect5: pick((r) => r.renders.select5.commits),
    scriptMsSelect5: pick((r) => r.renders.select5.scriptMs),
    longTaskMsUntilPin: pick((r) => r.longTaskMsUntilPin),
    longTaskMsFirst10sAfterPin: pick((r) => r.longTaskMsFirst10sAfterPin),
    projection: runs[0]?.mapOptions?.projection ?? null,
    antialias: runs[0]?.mapOptions?.antialias ?? null,
    qualityAtPin: runs.map((r) => r.qualityAtPin).join(","),
    qualityAfter10s: runs.map((r) => r.quality).join(","),
  };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), [
    "runs",
    "warmup",
    "profile",
    "conditions",
    "dist",
    "out",
    "label",
    "mapbox-dist",
    "revisit",
    "api-latency",
    "cpu-profile",
  ]);
  const mapboxDist =
    typeof flags["mapbox-dist"] === "string"
      ? resolve(process.cwd(), flags["mapbox-dist"])
      : null;
  if (!mapboxDist || !existsSync(join(mapboxDist, "mapbox-gl.js"))) {
    process.stderr.write(
      "MAPBOX_DIST_MISSING: passe --mapbox-dist=<pasta dist do pacote mapbox-gl@3.9.0>\n",
    );
    process.exitCode = 2;
    return;
  }
  const runsCount = parseInteger(flags.runs, 5, "runs");
  const apiLatency = parseInteger(flags["api-latency"], 0, "api-latency");
  const warmup = parseInteger(flags.warmup, 1, "warmup");
  const profile = typeof flags.profile === "string" ? flags.profile : "operacao";
  const conditions = parseList(flags.conditions) ?? ["desktop", "celular"];
  const dist = resolve(
    root,
    typeof flags.dist === "string" ? flags.dist : "apps/web/dist",
  );

  const snapshot = generateDeliverySnapshot(profile, 1, {
    now: new Date().toISOString(),
  });
  snapshot.mapboxToken = "pk.bench-token";
  let preview = null;
  let stub = null;
  let browser = null;
  let browserCdp = null;
  let profileDirectory = null;
  const report = {
    label: typeof flags.label === "string" ? flags.label : null,
    measurementScope: {
      viewport: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      input: "mouse",
      webgl: "SwiftShader",
      basemap: "minimal-background-without-provider-tiles",
      networkCache: "disabled",
      revisit: "localStorage-map-engine-preference-only",
      profiles: Object.fromEntries(
        conditions.map((name) => [name, CONDITIONS[name]]),
      ),
    },
    revisit: flags.revisit === true || flags.revisit === "true",
    apiLatencyMs: apiLatency,
    profile,
    runs: runsCount,
    conditions: {},
  };
  try {
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort, dist);
    await waitForHttp(`${previewUrl}/login`, 20_000, "PREVIEW_NOT_READY");
    const stubPort = await availablePort();
    stub = await startMapboxStub(stubPort, mapboxDist);
    const scripts = {
      stubUrl: `http://127.0.0.1:${stubPort}`,
      fixture: authenticatedQualityFixtureScript(),
      // `mutations: true` so para ligar o atraso de `/api/delivery/*`: o
      // instantaneo do servidor nao chega em 0 ms, e e esse tempo que o
      // aquecimento do motor aproveita. Nenhum comando e enviado aqui.
      bench: `${benchFixtureScript(snapshot, { mutations: true })}
        globalThis.__mawallBench.latencyMs = ${apiLatency};`,
      // `--revisit`: o aparelho ja abriu Rotas nesta loja (a lembranca de
      // `RoutesDeliveries.warmMapboxEngine`); sem a flag, primeira visita.
      revisit: flags.revisit === true || flags.revisit === "true"
        ? `try { localStorage.setItem("rd-map-engine-mapbox", "1"); } catch {}`
        : "",
    };
    const debuggingPort = await availablePort();
    profileDirectory = await mkdtemp(join(tmpdir(), "bench-mapbox-load-"));
    // WebGL por software (SwiftShader): sem ele o `new Map` do GL JS lanca
    // e o motor desiste para o Leaflet, que nao e o que se mede aqui.
    browser = spawn(
      resolveChromium(),
      [
        "--headless=new",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-default-apps",
        "--disable-dev-shm-usage",
        "--disable-extensions",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--disable-sync",
        "--no-first-run",
        "--no-sandbox",
        "--window-size=1440,900",
        "--remote-debugging-address=127.0.0.1",
        `--remote-debugging-port=${debuggingPort}`,
        `--user-data-dir=${profileDirectory}`,
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const browserOutput = captureOutput(browser);
    const version = await waitForBrowserJson({
      url: `http://127.0.0.1:${debuggingPort}/json/version`,
      timeoutMs: 60_000,
      code: "BROWSER_NOT_READY",
      browser,
      browserOutput,
    });
    browserCdp = await CdpClient.connect(version.webSocketDebuggerUrl);
    for (const name of conditions) {
      const condition = CONDITIONS[name];
      if (!condition) throw new Error(`BENCH_UNKNOWN_CONDITION: ${name}`);
      const runs = [];
      for (let index = 0; index < warmup + runsCount; index += 1) {
        const result = await measureRun({
          browserCdp,
          port: debuggingPort,
          previewUrl,
          scripts,
          condition,
          cpuProfilePath:
            typeof flags["cpu-profile"] === "string"
              ? join(
                  resolve(process.cwd(), flags["cpu-profile"]),
                  `${name}-${index}.cpuprofile`,
                )
              : null,
        });
        const kept = index >= warmup;
        process.stdout.write(
          `[${name}] ${kept ? `execucao ${index - warmup + 1}` : "aquecimento"}: doca ${formatMs(result.dockMs)} · chunk ${formatMs(result.resources.engineChunk?.start)} · gl.js ${formatMs(result.resources.mapboxScript?.start)}-${formatMs(result.resources.mapboxScript?.end)} · pino ${formatMs(result.pinMs)} ms · renders mapa ${result.renders.untilReady.mapRenders}/${result.renders.idle10s.mapRenders}/${result.renders.select5.mapRenders} · ${result.mapOptions?.projection} ${result.quality}\n`,
        );
        if (kept) runs.push(result);
      }
      report.conditions[name] = { summary: summarize(runs), runs };
    }
  } finally {
    browserCdp?.close();
    await stopBrowser(browser);
    if (preview) await stopPreview(preview);
    stub?.close();
    if (profileDirectory)
      await rm(profileDirectory, { recursive: true, force: true }).catch(
        () => {},
      );
  }
  for (const [name, { summary }] of Object.entries(report.conditions))
    process.stdout.write(`\n${name}: ${JSON.stringify(summary, null, 2)}\n`);
  if (typeof flags.out === "string")
    await writeFile(
      resolve(process.cwd(), flags.out),
      `${JSON.stringify(report, null, 2)}\n`,
    );
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
