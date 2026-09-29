#!/usr/bin/env node
/** Real compiled portal + local stateful synthetic API. No production calls.
 * --runs=5 --latencies=0,800,3000 --soak-min=0 --out=<directory>
 * Optional --history-size=10000 --lifecycle-min=5 use real DOM/lifecycle.
 * Baseline: --legacy --dist=<compiled-dist> --api-prefix=/public/v1.
 * --trace=<file.json> is a diagnostic run with tracing overhead, never a
 * replacement for the uninstrumented comparison used for budget approval.
 * Event Timing measures presentation-inclusive interactions; DOM feedback is
 * reported separately and is never called paint. No code, token or request
 * body is included in the report. The optional soak uses real elapsed time.
 */
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, mkdtemp, rm, cp } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute, basename } from "node:path";
import { fileURLToPath } from "node:url";
import {
  serveCourierFixture,
  courierCaptureCases,
  tokenOf,
} from "../scripts/capture-courier-portal.mjs";
import {
  CdpClient,
  availablePort,
  captureOutput,
  waitForBrowserJson,
} from "../scripts/check-web-browser-quality.mjs";
import {
  clickSelector,
  delay,
  evaluate,
  launchChromium,
  resolveChromium,
  startTrace,
  stopBrowser,
  traceFileFor,
  waitCount,
  waitForDocument,
} from "../scripts/bench-delivery-dock.mjs";
import { environmentInfo, parseFlags, parseList } from "../scripts/lib/bench-report.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const flags = parseFlags(process.argv.slice(2), [
  "runs",
  "latencies",
  "soak-min",
  "history-size",
  "lifecycle-min",
  "dist",
  "api-prefix",
  "legacy",
  "trace",
  "out",
]);
const runs = Number(flags.runs ?? 5);
const latencies = (parseList(flags.latencies) ?? ["0", "800", "3000"]).map(
  Number,
);
const soakMinutes = Number(flags["soak-min"] ?? 0);
const historySize = Number(flags["history-size"] ?? 0);
const lifecycleMinutes = Number(flags["lifecycle-min"] ?? 0);
const legacy = flags.legacy === true;
const traceBase = flags.trace ? resolve(root, String(flags.trace)) : null;
const inputDist = resolve(root, flags.dist ?? "apps/menu/dist");
const apiPrefix = String(flags["api-prefix"] ?? "/api/public/v1");
if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+$/i.test(apiPrefix))
  throw new Error("INVALID_API_PREFIX");
if (
  !Number.isInteger(historySize) ||
  historySize < 0 ||
  historySize > 10000 ||
  !Number.isFinite(lifecycleMinutes) ||
  lifecycleMinutes < 0 ||
  lifecycleMinutes > 10
)
  throw new Error("INVALID_EXTENDED_BENCH_ARGUMENTS");
if (
  !Number.isInteger(runs) ||
  runs < 0 ||
  runs > 20 ||
  !Number.isFinite(soakMinutes) ||
  soakMinutes < 0 ||
  soakMinutes > 180 ||
  latencies.some((n) => !Number.isFinite(n) || n < 0 || n > 5000)
)
  throw new Error("INVALID_BENCH_ARGUMENTS");
const out = resolve(
  root,
  flags.out ?? "docs/reviews/entregas-v4-2026-09-29/evidencias/portal-bench",
);
const base = JSON.parse(
  await readFile(join(root, "apps/menu/src/courier/fixtures/run.json"), "utf8"),
);
const STOP = "del-1042";
const fixture = () => {
  const view = courierCaptureCases
    .find((item) => item.id === "na-porta-v3")
    .view(structuredClone(base));
  const current = view.run.stops.find((item) => item.deliveryId === STOP);
  view.sync.channel = "changes-v1";
  current.requiresCode = true;
  current.payment = {
    method: "CASH_ON_DELIVERY",
    totalCents: 7000,
    changeForCents: 10000,
    declared: null,
    needsDeclaration: false,
    state: "DUE",
    dueCents: 7000,
    expected: "CASH_ON_DELIVERY",
    allowedMethods: ["CASH", "CREDIT_MACHINE", "DEBIT_MACHINE"],
    basis: { dueCents: 7000, state: "DUE", declarationRevision: null },
    proven: { paidCents: 0, online: "NONE" },
    declaration: null,
  };
  return view;
};
const responders = new Map();
const counts = { reads: 0, code: 0, delivery: 0, other: 0 };
function scenario(id, latency) {
  let view = fixture();
  responders.set(tokenOf(id), {
    read: async () => {
      counts.reads++;
      await delay(latency);
      return { status: 200, body: structuredClone(view) };
    },
    get: async (suffix) => {
      if (suffix === "/changes") {
        await delay(1000);
        return {
          status: 200,
          body: { revision: view.sync.revision, serverNow: view.serverNow },
        };
      }
      return { status: 200, body: { items: [], nextCursor: null } };
    },
    post: async (suffix) => {
      await delay(latency);
      const current = view.run.stops.find((item) => item.deliveryId === STOP);
      if (suffix.endsWith("/code")) {
        counts.code++;
        current.requiresCode = false;
      } else if (suffix.endsWith("/delivered")) {
        counts.delivery++;
        current.requiresCode = false;
        current.canDeliver = false;
        current.canArrive = false;
        current.courierReportedDeliveredAt = view.serverNow;
        const next = view.run.stops.find(
          (item) => item.deliveryId === "del-1045",
        );
        next.canArrive = true;
        next.canDeliver = true;
      } else counts.other++;
      view.sync.revision++;
      return { status: 200, body: structuredClone(view) };
    },
  });
  return {
    updateAddress: () => {
      view.run.stops.find((item) => item.deliveryId === STOP).address =
        "Rua da retomada, 100";
      view.sync.revision++;
    },
  };
}

const instrumentation = `(() => {
  const b = globalThis.__portalBench = { timings: [], longTasks: [], errors: 0, at: null, busyMs: null, lifecycle: [], changesActive: 0, changesPeak: 0, changesCalls: 0, eventTimingSupported: PerformanceObserver.supportedEntryTypes.includes('event') };
  for (const name of ['pageshow','pagehide','freeze','resume','visibilitychange']) addEventListener(name, e => { b.lifecycle.push({name,persisted:!!e.persisted,at:performance.now(),visibility:document.visibilityState}); b.lifecycle=b.lifecycle.slice(-64); }, true);
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async function(input,init) {
    const changes=String(input instanceof Request?input.url:input).includes('/changes?');
    if(changes){b.changesCalls++;b.changesActive++;b.changesPeak=Math.max(b.changesPeak,b.changesActive);}
    try{return await originalFetch.call(this,input,init);} finally {if(changes)b.changesActive--;}
  };
  addEventListener('error', () => b.errors++);
  addEventListener('unhandledrejection', () => b.errors++);
  if (b.eventTimingSupported) new PerformanceObserver(list => { for (const e of list.getEntries()) if (e.interactionId) b.timings.push({ name:e.name,start:e.startTime,duration:e.duration,interactionId:e.interactionId }); b.timings=b.timings.slice(-64); }).observe({type:'event',durationThreshold:16});
  new PerformanceObserver(list => { b.longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration}))); b.longTasks=b.longTasks.slice(-64); }).observe({type:'longtask'});
  addEventListener('click', e => { if (e.target.closest('[data-action="complete"], [data-action="code-go"], [data-action="deliver"], form[data-complete] button[type="submit"]')) { b.at=performance.now(); b.eventStamp=e.timeStamp; b.busyMs=null; } },true);
  new MutationObserver(() => { if(b.at!==null&&b.busyMs===null&&document.querySelector('[aria-busy="true"]')) b.busyMs=performance.now()-b.at; }).observe(document,{subtree:true,attributes:true,childList:true});
})();`;
const results = [];
const samples = [];
let historyReport = null,
  lifecycleReport = null;
let server, browser, browserCdp, profile;
let startup;
await mkdir(out, { recursive: true });
try {
  const port = await availablePort();
  const appPort = await availablePort();
  profile = await mkdtemp(join(tmpdir(), "mawall-portal-v4-"));
  const pinnedDist = join(profile, "fixture-dist");
  await cp(inputDist, pinnedDist, { recursive: true });
  const html = await readFile(join(pinnedDist, "courier.html"));
  const artifactHashes = {
    "courier.html": createHash("sha256").update(html).digest("hex"),
  };
  for (const asset of [
    ...html.toString().matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g),
  ].map((match) => match[1])) {
    const local = asset.replace(/^\//, "");
    artifactHashes[local] = createHash("sha256")
      .update(await readFile(join(pinnedDist, local)))
      .digest("hex");
  }
  startup = {
    startedAt: new Date().toISOString(),
    environment: environmentInfo(root),
    artifactHashes,
    distPinned: true,
    inputDist,
    apiPrefix,
    mode: legacy ? "legacy-two-gestures" : "v4-one-intent",
    tracingEnabled: Boolean(traceBase),
    artifactBuild: {
      commit:
        html.toString().match(/name="app-commit" content="([^"]+)"/)?.[1] ??
        null,
      builtAt:
        html.toString().match(/name="app-built-at" content="([^"]+)"/)?.[1] ??
        null,
    },
    fixtureSha256: createHash("sha256")
      .update(JSON.stringify(fixture()))
      .digest("hex"),
  };
  await writeFile(
    join(out, "startup.json"),
    JSON.stringify(startup, null, 2) + "\n",
  );
  server = await serveCourierFixture(
    appPort,
    responders,
    apiPrefix,
    pinnedDist,
  );
  browser = launchChromium({
    executable: resolveChromium(),
    debuggingPort: port,
    userDataDirectory: profile,
    headful: false,
    viewport: { width: 390, height: 844 },
  });
  const version = await waitForBrowserJson({
    url: `http://127.0.0.1:${port}/json/version`,
    timeoutMs: 60000,
    code: "BROWSER_NOT_READY",
    browser,
    browserOutput: captureOutput(browser),
  });
  browserCdp = await CdpClient.connect(version.webSocketDebuggerUrl);
  async function open(id) {
    const { targetId } = await browserCdp.send("Target.createTarget", {
      url: "about:blank",
    });
    const page = await CdpClient.connect(
      `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
    );
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: instrumentation,
    });
    await page.send("Page.navigate", {
      url: `http://127.0.0.1:${appPort}/pedir/e/${tokenOf(id)}`,
    });
    await waitForDocument(page);
    await waitCount(
      page,
      '[data-phase="ready"] .crun-main',
      (n) => n > 0,
      20000,
    );
    return { page, targetId };
  }
  async function close({ page, targetId }) {
    page.close();
    await browserCdp.send("Target.closeTarget", { targetId });
  }
  async function resources(page) {
    await page.send("HeapProfiler.collectGarbage");
    const heap = await page.send("Runtime.getHeapUsage"),
      dom = await page.send("Memory.getDOMCounters");
    const ui = JSON.parse(
      await evaluate(
        page,
        'JSON.stringify({errors:__portalBench.errors,changesPeak:__portalBench.changesPeak,changesActive:__portalBench.changesActive,changesCalls:__portalBench.changesCalls,renderedRows:document.querySelectorAll("[data-action=run]").length,lifecycle:__portalBench.lifecycle})',
      ),
    );
    return { usedHeapBytes: heap.usedSize, ...dom, ...ui };
  }
  async function gestureMetrics(page, captured = null) {
    const value = JSON.parse(
      await evaluate(
        page,
        `(()=>{const mark=${captured ? JSON.stringify(captured) : "__portalBench"};return JSON.stringify({
      domFeedbackMs:mark.busyMs,
      eventTimingSupported:__portalBench.eventTimingSupported,
      presentationEvents:(()=>{const click=__portalBench.timings.find(e=>e.name==='click'&&Math.abs(e.start-mark.eventStamp)<2);return click?__portalBench.timings.filter(e=>e.interactionId===click.interactionId):[];})()
    });})()`,
      ),
    );
    return {
      ...value,
      presentationInteractionMs: value.presentationEvents.length
        ? Math.max(...value.presentationEvents.map((e) => e.duration))
        : null,
    };
  }
  for (const latency of latencies)
    for (let run = 0; run < runs; run++) {
      const id = `v4_${latency}_${run}`;
      scenario(id, latency);
      const tab = await open(id);
      const page = tab.page;
      let trace;
      try {
        if (traceBase) trace = await startTrace(page);
        await evaluate(page, "performance.mark('portal:forms:start')");
        await clickSelector(page, 'details[data-detail="pay:del-1042"] > summary');
        for (let cycle = 0; cycle < 5; cycle++) {
          await clickSelector(page, '[data-action="pay"][data-method="mode:partial"]');
          await clickSelector(page, 'input[data-action="pay-amount"]');
          await page.send("Input.insertText", {text:"35"});
          await clickSelector(page, '[data-action="pay"][data-method="mode:split"]');
        }
        await clickSelector(page, '[data-action="pay"][data-method="mode:full"]');
        await clickSelector(page, 'details[data-detail="inc:del-1042"] > summary');
        for (let cycle = 0; cycle < 5; cycle++) {
          await clickSelector(page, '[data-action="inc"][data-id="del-1042"][data-method="kind:ORDER_PROBLEM"]');
          await clickSelector(page, 'input[data-action="inc-note"][data-id="del-1042"]');
          await page.send("Input.insertText", {text:"Relato sintetico "});
          await clickSelector(page, '[data-action="inc"][data-id="del-1042"][data-method="reason:DAMAGED"]');
        }
        await clickSelector(page, 'details[data-detail="inc:del-1042"] > summary');
        await evaluate(page, "performance.mark('portal:forms:end')");
        await delay(200);
        assert.equal(counts.code, 0);
        assert.equal(counts.delivery, 0);
        const formReport = await resources(page);
        assert.equal(formReport.errors, 0);
        results.push({scenario:'payment-and-incident-drafts',cyclesPerForm:5,...formReport,commandsSent:0});
        continue;
        await clickSelector(page, 'input[data-action="code"]');
        await page.send("Input.insertText", {
          text: [1, 4, 7, 2, 5, 8].join(""),
        });
        const before = { ...counts };
        const humanGestures = [];
        let firstGesture = null;
        await clickSelector(
          page,
          legacy
            ? '[data-action="code-go"]'
            : 'form[data-complete] button[type="submit"]',
        );
        const startedAt = Number(await evaluate(page, "__portalBench.at"));
        if (legacy) {
          await waitCount(
            page,
            'input[data-action="code"]',
            (n) => n === 0,
            25000,
          );
          firstGesture = await evaluate(
            page,
            "({busyMs:__portalBench.busyMs,eventStamp:__portalBench.eventStamp})",
          );
          await clickSelector(
            page,
            '[data-action="deliver"][data-id="del-1042"]',
          );
        }
        await waitCount(
          page,
          '[data-stop="del-1045"][data-state="active"], [data-stop="del-1045"][data-state="arrived"]',
          (n) => n > 0,
          25000,
        );
        const completedAt = Number(await evaluate(page, "performance.now()"));
        await delay(200);
        if (firstGesture)
          humanGestures.push({
            action: "verify",
            ...(await gestureMetrics(page, firstGesture)),
          });
        humanGestures.push({
          action: legacy ? "deliver" : "complete",
          ...(await gestureMetrics(page)),
        });
        const metric = JSON.parse(
          await evaluate(
            page,
            `JSON.stringify({
        completionMs:${completedAt}-${startedAt},
        longTasks:__portalBench.longTasks.filter(e=>e.start>=${startedAt}),
        errors:__portalBench.errors,
        nextAddress:!!document.querySelector('[data-stop="del-1045"] .crun-stop__addr'),
        overflow:document.documentElement.scrollWidth-innerWidth
      })`,
          ),
        );
        assert.equal(counts.code - before.code, 1);
        assert.equal(counts.delivery - before.delivery, 1);
        assert.equal(metric.nextAddress, true);
        assert.equal(metric.errors, 0);
        Object.assign(metric, {
          humanGestures,
          domFeedbackMs: humanGestures.every((g) => g.domFeedbackMs !== null)
            ? Math.max(...humanGestures.map((g) => g.domFeedbackMs))
            : null,
          presentationInteractionMs: humanGestures.some(
            (g) => g.presentationInteractionMs !== null,
          )
            ? Math.max(
                ...humanGestures.map((g) => g.presentationInteractionMs ?? 0),
              )
            : null,
          presentationEvents: humanGestures.flatMap(
            (g) => g.presentationEvents,
          ),
          eventTimingSupported: humanGestures.every(
            (g) => g.eventTimingSupported,
          ),
        });
        results.push({
          latency,
          run: run + 1,
          codeCommands: 1,
          deliveryCommands: 1,
          humanSubmits: legacy ? 2 : 1,
          ...metric,
        });
        process.stdout.write(
          `command latency=${latency} run=${run + 1} DOM=${metric.domFeedbackMs?.toFixed(1)}ms events=${metric.presentationEvents.length}\n`,
        );
      } finally {
        if (trace) await trace.stop(traceFileFor(traceBase, `portal-${latency}`, run + 1));
        await close(tab);
        responders.delete(tokenOf(id));
      }
    }
  if (historySize > 0) {
    const id = "v4_history";
    scenario(id, 0);
    const responder = responders.get(tokenOf(id)),
      originalGet = responder.get;
    const fixtureRows = Array.from({ length: historySize }, (_, index) => ({
      runId: `history-${index}`,
      code: `H${String(index).padStart(5, "0")}`,
      dispatchedAt: new Date(
        Date.UTC(2026, 8, 29) - index * 60000,
      ).toISOString(),
      financialState: "SETTLED",
    }));
    const receiptCase = courierCaptureCases.find(
      (item) => item.id === "corridas-recibo",
    );
    const receiptTemplate = receiptCase.get(
      "/runs/" + fixture().run.id + "/receipt",
    );
    assert.ok(
      receiptTemplate,
      "receipt fixture must match current fixture run",
    );
    const requests = [];
    let receiptRequests = 0;
    responder.get = async (suffix, params) => {
      if (suffix === "/runs") {
        const start = Number(params.get("cursor") ?? 0);
        assert.ok(Number.isInteger(start) && start >= 0 && start < historySize);
        const items = fixtureRows.slice(start, start + 50);
        requests.push({ offset: start, rows: items.length });
        return {
          status: 200,
          body: {
            items,
            nextCursor: start + 50 < historySize ? String(start + 50) : null,
          },
        };
      }
      if (/^\/runs\/history-\d+\/receipt$/.test(suffix)) {
        receiptRequests++;
        const receipt = structuredClone(receiptTemplate);
        receipt.run.id = suffix.split("/")[2];
        receipt.run.code = "H00000";
        return { status: 200, body: receipt };
      }
      return originalGet(suffix, params);
    };
    const tab = await open(id),
      page = tab.page;
    try {
      await evaluate(page, 'location.hash="#corridas"');
      await waitCount(page, '[data-action="runs"]', (n) => n > 0, 5000);
      assert.equal(
        requests.length,
        0,
        "history pages must be requested explicitly",
      );
      const pages = Math.min(3, Math.ceil(historySize / 50));
      for (let pageIndex = 0; pageIndex < pages; pageIndex++) {
        await clickSelector(
          page,
          pageIndex
            ? '[data-action="runs"][data-id="more"]'
            : '[data-action="runs"]',
        );
        await waitCount(
          page,
          '[data-action="run"]',
          (n) => n === Math.min((pageIndex + 1) * 50, historySize),
          5000,
        );
      }
      const loaded = Math.min(pages * 50, historySize),
        before = await resources(page);
      for (let cycle = 0; cycle < 20; cycle++) {
        await clickSelector(page, '[data-action="run"][data-id="history-0"]');
        await waitCount(
          page,
          '[data-key="runs"] [data-section="custody"]',
          (n) => n === 1,
          5000,
        );
        await clickSelector(page, '[data-action="run"][data-id="history-0"]');
        await waitCount(
          page,
          '[data-key="runs"] [data-section="custody"]',
          (n) => n === 0,
          5000,
        );
        for (const hash of ["#ajustes", "#agora", "#corridas"]) {
          await evaluate(page, `location.hash=${JSON.stringify(hash)}`);
          await delay(40);
        }
      }
      await waitCount(page, '[data-action="run"]', (n) => n === loaded, 5000);
      const after = await resources(page);
      assert.equal(requests.length, pages);
      assert.equal(receiptRequests, 20);
      assert.equal(after.errors, 0);
      assert.ok(after.changesPeak <= 1);
      historyReport = {
        fixtureRows: historySize,
        pageSize: 50,
        pagesRequested: requests,
        loadedRows: loaded,
        cycles: 20,
        receiptRequests,
        before,
        after,
        heapDeltaBytes: after.usedHeapBytes - before.usedHeapBytes,
        limits:
          "Real portal DOM, synthetic cursor API with 10,000 rows; only the first three pages requested, not 10,000 rendered nodes. No claim of backend query performance.",
      };
      await writeFile(
        join(out, "history-progress.json"),
        JSON.stringify(historyReport, null, 2) + "\n",
      );
      process.stdout.write(
        `history fixture=${historySize} rendered=${loaded} pages=${pages} cycles=20\n`,
      );
    } finally {
      await close(tab);
      responders.delete(tokenOf(id));
    }
  }
  if (soakMinutes > 0) {
    const id = "v4_soak";
    scenario(id, 0);
    const tab = await open(id);
    const page = tab.page;
    const start = Date.now();
    async function sample(minute) {
      await page.send("HeapProfiler.collectGarbage");
      const heap = await page.send("Runtime.getHeapUsage");
      const dom = await page.send("Memory.getDOMCounters");
      const ui = JSON.parse(
        await evaluate(
          page,
          'JSON.stringify({errors:__portalBench.errors,history:location.hash,forms:document.querySelectorAll("form").length,controls:document.querySelectorAll("button,input,select,textarea").length,observersBounded:__portalBench.timings.length<=64&&__portalBench.longTasks.length<=64})',
        ),
      );
      const entry = {
        minute,
        elapsedMs: Date.now() - start,
        usedHeapBytes: heap.usedSize,
        ...dom,
        ...ui,
      };
      samples.push(entry);
      await writeFile(
        join(out, "soak-progress.json"),
        JSON.stringify(samples, null, 2) + "\n",
      );
      process.stdout.write(
        `soak minute=${minute} heapMiB=${(heap.usedSize / 1048576).toFixed(2)} nodes=${dom.nodes} listeners=${dom.jsEventListeners}\n`,
      );
    }
    try {
      // Twenty repeated surface cycles; every measured checkpoint returns to
      // the same task, so DOM/resource counts are comparable.
      for (let cycle = 0; cycle < 20; cycle++)
        for (const hash of ["#hoje", "#posicao", "#agora"]) {
          await evaluate(page, `location.hash=${JSON.stringify(hash)}`);
          await delay(40);
        }
      await sample(0);
      for (let minute = 1; minute <= soakMinutes; minute++) {
        while (Date.now() - start < minute * 60000)
          await delay(Math.min(1000, minute * 60000 - (Date.now() - start)));
        for (const hash of ["#hoje", "#posicao", "#agora"]) {
          await evaluate(page, `location.hash=${JSON.stringify(hash)}`);
          await delay(60);
        }
        await sample(minute);
      }
    } finally {
      await close(tab);
      responders.delete(tokenOf(id));
    }
  }
  if (lifecycleMinutes > 0) {
    const id = "v4_lifecycle",
      control = scenario(id, 0),
      tab = await open(id),
      page = tab.page;
    try {
      const before = await resources(page),
        readStart = counts.reads,
        frozenAt = Date.now();
      await page.send("Page.setWebLifecycleState", { state: "frozen" });
      control.updateAddress();
      while (Date.now() - frozenAt < lifecycleMinutes * 60000)
        await delay(
          Math.min(1000, lifecycleMinutes * 60000 - (Date.now() - frozenAt)),
        );
      const frozenElapsedMs = Date.now() - frozenAt,
        readsWhileFrozen = counts.reads - readStart;
      await page.send("Page.setWebLifecycleState", { state: "active" });
      const foreground = await browserCdp.send("Target.createTarget", {
        url: "about:blank",
      });
      await browserCdp.send("Target.activateTarget", {
        targetId: foreground.targetId,
      });
      await browserCdp.send("Target.activateTarget", {
        targetId: tab.targetId,
      });
      await browserCdp.send("Target.closeTarget", {
        targetId: foreground.targetId,
      });
      await page.send("Page.bringToFront");
      await evaluate(page, 'dispatchEvent(new Event("focus"))');
      await waitCount(
        page,
        '[data-phase="ready"] .crun-main',
        (n) => n > 0,
        5000,
      );
      for (let attempt = 0; attempt < 50; attempt++) {
        if (
          await evaluate(
            page,
            'document.querySelector("[data-stop=del-1042] .crun-stop__addr")?.textContent.includes("Rua da retomada")',
          )
        )
          break;
        await delay(100);
      }
      assert.equal(
        await evaluate(
          page,
          'document.querySelector("[data-stop=del-1042] .crun-stop__addr")?.textContent.includes("Rua da retomada")',
        ),
        true,
        JSON.stringify({
          reads: counts.reads - readStart,
          ui: await evaluate(
            page,
            '({visible:document.visibilityState,addresses:[...document.querySelectorAll(".crun-stop__addr")].map(e=>e.textContent),lifecycle:__portalBench.lifecycle})',
          ),
        }),
      );
      const resumed = await resources(page);
      const history = await page.send("Page.getNavigationHistory"),
        entry = history.entries[history.currentIndex];
      await page.send("Page.navigate", { url: "about:blank" });
      await waitForDocument(page);
      await page.send("Page.navigateToHistoryEntry", { entryId: entry.id });
      await waitCount(
        page,
        '[data-phase="ready"] .crun-main',
        (n) => n > 0,
        10000,
      );
      const returned = await resources(page),
        restoredFromBfcache = returned.lifecycle.some(
          (e) => e.name === "pageshow" && e.persisted,
        );
      assert.ok(
        readsWhileFrozen <= 1,
        "frozen page must not keep generating snapshot requests",
      );
      assert.equal(returned.errors, 0);
      assert.ok(returned.changesPeak <= 1);
      lifecycleReport = {
        requestedFrozenMinutes: lifecycleMinutes,
        frozenElapsedMs,
        readsWhileFrozen,
        before,
        resumed,
        returned,
        restoredFromBfcache,
        limits:
          "Actual Chromium CDP freeze/resume and real browser history navigation; bfcache counts only if persisted pageshow was observed. Resume focus was dispatched explicitly. No physical OS app switch, GPS replay, external Maps/Waze or Safari proof.",
      };
      await writeFile(
        join(out, "lifecycle-progress.json"),
        JSON.stringify(lifecycleReport, null, 2) + "\n",
      );
      process.stdout.write(
        `lifecycle frozenMs=${frozenElapsedMs} bfcache=${restoredFromBfcache}\n`,
      );
    } finally {
      await page
        .send("Page.setWebLifecycleState", { state: "active" })
        .catch(() => {});
      await close(tab);
      responders.delete(tokenOf(id));
    }
  }
  const report = {
    ...startup,
    browser: version.Browser,
    artifactHtmlSha256: startup.artifactHashes["courier.html"],
    runs,
    latencies,
    soakMinutes,
    historySize,
    lifecycleMinutes,
    results,
    samples,
    history: historyReport,
    lifecycle: lifecycleReport,
    counts,
    limits: [
      "Synthetic same-origin API; no real server effects, device, GPU, Mapbox or external navigation.",
      "DOM feedback is not paint. Presentation-inclusive Event Timing is reported only when emitted (16ms threshold).",
      "Command completionMs spans the first human submit to observing the next task, including runner polling. humanGestures separates legacy verification/delivery; aggregate presentationInteractionMs is the maximum emitted duration per intent, not a sum or duplicate event sample.",
      "Soak covers task/history/settings cycles and periodic snapshot refresh, not physical GPS or all external lifecycle scenarios.",
    ],
  };
  await writeFile(
    join(out, "resultados.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
} finally {
  browserCdp?.close();
  if (browser) await stopBrowser(browser);
  if (server) await new Promise((done) => server.close(done));
  if (profile) {
    const checked = resolve(profile),
      within = relative(resolve(tmpdir()), checked);
    if (
      !within ||
      within.startsWith("..") ||
      isAbsolute(within) ||
      !basename(checked).startsWith("mawall-portal-v4-")
    )
      throw new Error("UNSAFE_PROFILE_CLEANUP_PATH");
    await rm(checked, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
}
