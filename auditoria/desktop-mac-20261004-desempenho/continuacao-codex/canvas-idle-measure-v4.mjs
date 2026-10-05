#!/usr/bin/env node
/**
 * Prepared only: real production Canvas/Three/fonts, synthetic API data.
 * Never executes product builds/installs, changes production, or mocks R3F.
 * node canvas-idle-measure-v4.mjs --dist=<immutable absolute snapshot> --out=<new.json>
 *   [--arms="before:<snapshot>;after:<snapshot>"] [--modes=full,lite]
 *   [--gpus=hardware,swiftshader] [--scenes=universe,salon,power] [--cpu=4]
 *   [--idle-ms=30000] [--settle-ms=8000] [--activity=1] [--reps=1]
 *   [--worktree=<absolute restaurant-os>] [--width=1792] [--height=1120] [--dpr=2]
 *
 * Reuses rodada3/c-lib and the gate's authenticated fixtures/preview/CDP.
 * The gate lacks GET /floor-maps/quality-floor-map/studio. This harness adds
 * ONLY that synthetic GET, deriving/serializing a valid layout with the real
 * salon-studio-persistence defaults and validator. No financial fixture changes.
 * Salon hide/show uses the actual rail/modules links and Settings radios.
 * Power panel also runs at 360/390 CSS px: visual text lines, intact radios,
 * three real choices, attribute/status, and each preference after reload.
 * Universe lives outside Activity: its exit genuinely unmounts the overlay.
 * Reports that lifecycle separately; it never fabricates an Activity wrapper.
 *
 * No polling/rAF probe runs during idle. WebGL calls are observed, not replaced.
 * Trace markers bound each >=30s window; raw traces and screenshots are saved.
 * rAF and compositor budgets <=1/s, zero persistent/running infinite animation.
 * Canvas IDs, dimensions, DPR, requested/actual GL attributes and loss/restore
 * are recorded. GL draw/clear calls are diagnostics, not compositor frames.
 * Windows/headless Mac hints/CPU4 is a proxy, not physical Mac/Radeon/Brave proof.
 * Canonical lock acquired atomically; an occupied lock is never stolen/expired.
 * V2 requires fresh real GL draws after each Salon reveal/power change, and
 * checks only Salon context attributes promised by its real renderer source.
 * V3 preserves V2 proofs and fails closed on browser/preview/profile cleanup.
 * V4 waits for stable click geometry and records the trusted target hit before
 * checking Canvas. Missed input is not mislabeled as a rendering failure.
 * No idle/lifecycle/GL/budget oracle, fixture, or measured interval is changed.
 */
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const [key, ...value] = arg.replace(/^--/, '').split('='); return [key, value.length ? value.join('=') : '1'];
}));
const sourceRoot = resolve(args.worktree ?? join(here, '../../../restaurant-os'));
const LOCK = 'C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/r3-browser.lock';
const sha = value => createHash('sha256').update(value).digest('hex');
const fail = message => { throw new Error(message); };
const numeric = (key, fallback, min, max) => {
  const value = Number(args[key] ?? fallback);
  if (!Number.isFinite(value) || value < min || value > max) fail(`--${key}: ${min}..${max}`);
  return value;
};
const list = (key, fallback, allowed) => {
  const values = (args[key] ?? fallback).split(',').filter(Boolean);
  if (!values.length || values.some(value => !allowed.includes(value))) fail(`--${key}: ${allowed.join(',')}`);
  return values;
};
function acquireLock() {
  mkdirSync(dirname(LOCK), { recursive: true });
  const owner = JSON.stringify({ owner: 'codex-canvas-idle', nonce: randomUUID(), pid: process.pid, when: new Date().toISOString() });
  let fd;
  try { fd = openSync(LOCK, 'wx'); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    fail(`Canonical browser lock is occupied; not stolen: ${LOCK}\n${readFileSync(LOCK, 'utf8').trim()}`);
  }
  try { writeFileSync(fd, owner + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  return () => { if (existsSync(LOCK) && readFileSync(LOCK, 'utf8').trim() === owner) unlinkSync(LOCK); };
}
function distFingerprint(dist) {
  const files = [];
  const walk = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) fail(`Snapshot contains a symlink/junction: ${path}`);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push([relative(dist, path).replaceAll('\\', '/'), sha(readFileSync(path))]);
    }
  };
  walk(dist);
  return { files: files.length, manifestSha256: sha(JSON.stringify(files)), indexSha256: sha(readFileSync(join(dist, 'index.html'))) };
}

/** Only pure real schema/default functions are loaded here, before opening Chrome. */
async function studioFixture() {
  const gate = await import(pathToFileURL(join(sourceRoot, 'scripts/check-web-browser-quality.mjs')).href);
  const script = gate.authenticatedQualityFixtureScript();
  const literal = /const fixtures = (\{[^\r\n]*\});/.exec(script)?.[1];
  if (!literal) fail('Gate fixture serialization changed; do not duplicate/fabricate its tables or map.');
  const fixtures = JSON.parse(literal), map = fixtures['/api/floor-maps/active'], tables = fixtures['/api/tables'];
  if (!map?.id || !Number.isSafeInteger(map.version) || !Array.isArray(tables)) fail('Missing valid classic map/table fixtures.');
  const helper = await import(pathToFileURL(join(sourceRoot, 'apps/web/src/lib/testing/compiled-fixture.mjs')).href);
  const pure = await helper.loadCompiledFixture(pathToFileURL(join(sourceRoot, 'apps/web/src/components/floor-map/salon-studio-persistence.ts')), {
    overrides: { '../../i18n/studio-copy': { studioT: key => key } },
  });
  const route = `/api/floor-maps/${map.id}/studio`;
  const seed = fixtures[route] ?? { mapId: map.id, version: map.version, layout: null };
  const document = pure.deriveStudioDocument(map, tables, seed);
  const { layout } = pure.serializeStudioLayout(document);
  const response = { mapId: map.id, version: map.version, layout };
  pure.deriveStudioDocument(map, tables, response);
  return { route, response, declaration: {
    synthetic: true, method: 'GET', route, payloadSha256: sha(JSON.stringify(response)),
    defaultDerivation: 'deriveStudioDocument(layout:null) -> seedFromClassicMap -> createStudioDocument -> serializeStudioLayout; strict real validator',
    graphicObjects: layout.objects.length, rooms: layout.rooms.length, classicTables: tables.length,
    stationKinds: layout.objects.filter(object => ['kitchen', 'bar', 'cashier'].includes(object.appearance.kind)).map(object => object.appearance.kind),
    financialEndpointsChanged: false, rendering: 'real production Canvas/Three/geometry/fonts; no R3F or GL mock',
  } };
}

function probeScript(mode, fixture, seedKey) {
  return `(() => {
    if (sessionStorage.getItem('canvas-idle-bootstrap') !== ${JSON.stringify(seedKey)}) {
      localStorage.setItem('ros-power', ${JSON.stringify(mode)});
      sessionStorage.setItem('canvas-idle-bootstrap', ${JSON.stringify(seedKey)});
    }
    const H = globalThis.__canvasIdle = { documentId: crypto.randomUUID(), contexts: [], events: [], requests: [], syntheticResponses: 0 };
    const canvasIds = new WeakMap(), contextRows = new WeakMap(); let nextCanvas = 0;
    const id = canvas => { if (!canvasIds.has(canvas)) canvasIds.set(canvas, ++nextCanvas); return canvasIds.get(canvas); };
    const originalContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, attributes) {
      const context = originalContext.apply(this, arguments);
      if (/^webgl/.test(String(type)) && context && !contextRows.has(context)) {
        const row = { contextId: H.contexts.length + 1, canvasId: id(this), canvas: this, context,
          requested: attributes ? JSON.parse(JSON.stringify(attributes)) : null,
          actualAtBirth: context.getContextAttributes(), createdAt: performance.now(), draws: 0, clears: 0,
          powerAtBirth: document.documentElement.getAttribute('data-ros-power'),
          devicePixelRatioAtBirth: window.devicePixelRatio, platformAtBirth: navigator.platform };
        contextRows.set(context, row); H.contexts.push(row);
        for (const name of ['webglcontextlost', 'webglcontextrestored']) this.addEventListener(name, () => H.events.push({ name, canvasId: row.canvasId, at: performance.now() }));
      }
      return context;
    };
    for (const Constructor of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext].filter(Boolean)) {
      for (const method of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear']) {
        const original = Constructor.prototype[method]; if (typeof original !== 'function') continue;
        if (original.__canvasIdleObserved) continue;
        const observed = function() {
          const row = contextRows.get(this); if (row) row[method === 'clear' ? 'clears' : 'draws']++;
          return original.apply(this, arguments);
        };
        observed.__canvasIdleObserved = true; Constructor.prototype[method] = observed;
      }
    }
    const previousFetch = globalThis.fetch;
    globalThis.fetch = function(input, init = {}) {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, location.href), method = String(init.method ?? input?.method ?? 'GET').toUpperCase();
      if (url.origin === location.origin && method === 'GET' && url.pathname === ${JSON.stringify(fixture.route)}) {
        H.syntheticResponses++;
        H.requests.push({ path: url.pathname, method, status: 200, synthetic: true });
        return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(fixture.response))}, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }));
      }
      return previousFetch.apply(this, arguments).then(response => {
        if (url.origin === location.origin && url.pathname.startsWith('/api/') && H.requests.length < 500) H.requests.push({ path: url.pathname, method, status: response.status, synthetic: false });
        return response;
      });
    };
    const visible = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    const serializeContext = row => ({ id: row.contextId, canvasId: row.canvasId, createdAt: row.createdAt,
      powerAtBirth: row.powerAtBirth, devicePixelRatioAtBirth: row.devicePixelRatioAtBirth, platformAtBirth: row.platformAtBirth,
      connected: row.canvas.isConnected, requested: row.requested, actualAtBirth: row.actualAtBirth,
      actualNow: row.context.getContextAttributes(), lost: row.context.isContextLost(), draws: row.draws, clears: row.clears });
    H.snapshot = selector => {
      const canvas = document.querySelector(selector), rows = H.contexts.filter(row => row.canvas === canvas);
      const rect = canvas?.getBoundingClientRect();
      return { documentId: H.documentId, now: performance.now(), raf: __perf.raf, url: location.pathname, power: document.documentElement.getAttribute('data-ros-power'),
        canvas: canvas ? { id: id(canvas), connected: canvas.isConnected, visible: visible(canvas), width: canvas.width, height: canvas.height,
          cssWidth: rect.width, cssHeight: rect.height, dprX: rect.width ? canvas.width / rect.width : null, dprY: rect.height ? canvas.height / rect.height : null,
          sectionHidden: canvas.closest('[data-section-kept="hidden"]') !== null } : null,
        contexts: rows.map(serializeContext), allContexts: H.contexts.map(serializeContext),
        events: H.events.slice(), syntheticResponses: H.syntheticResponses,
        zoom: document.querySelector('.studio-operational-zoom span')?.textContent ?? null,
        room: document.querySelector('.studio-operational-navigation select')?.value ?? null,
        requests: H.requests.slice(-20),
      };
    };
  })();\n//# sourceURL=__canvas-idle-probe.js`;
}

async function main() {
  const cpu = numeric('cpu', 4, 1, 20), idleMs = numeric('idle-ms', 30000, 30000, 60000), settleMs = numeric('settle-ms', 8000, 8000, 60000);
  const modes = list('modes', 'full,lite', ['full', 'lite']), gpus = list('gpus', 'hardware,swiftshader', ['hardware', 'swiftshader']);
  const scenes = list('scenes', 'universe,salon,power', ['universe', 'salon', 'power']), reps = numeric('reps', 1, 1, 5);
  if (!Number.isInteger(reps)) fail('--reps must be integer.');
  const view = { width: numeric('width', 1792, 1024, 3840), height: numeric('height', 1120, 720, 2160), deviceScaleFactor: numeric('dpr', 2, 1.5, 3) };
  const arms = args.arms ? args.arms.split(';').filter(Boolean).map(value => {
    const colon = value.indexOf(':'); if (colon < 1) fail('--arms=label:<absolute immutable dist>;...');
    return { label: value.slice(0, colon), dist: value.slice(colon + 1) };
  }) : [{ label: args.label ?? 'candidate', dist: args.dist }];
  if (!arms.length || new Set(arms.map(arm => arm.label)).size !== arms.length) fail('Arms need distinct nonempty labels.');
  for (const arm of arms) {
    if (!arm.dist || !isAbsolute(arm.dist)) fail('--dist/--arms must name absolute immutable snapshots.');
    arm.dist = resolve(arm.dist);
    if (arm.dist.toLowerCase() === join(sourceRoot, 'apps/web/dist').toLowerCase()) fail('Copy live apps/web/dist to an immutable snapshot first.');
    if (!existsSync(join(arm.dist, 'index.html'))) fail(`Missing snapshot index.html: ${arm.dist}`);
    arm.fingerprint = distFingerprint(arm.dist);
  }
  const out = resolve(args.out ?? join(here, `canvas-idle-${Date.now()}.json`));
  if (existsSync(out)) fail(`Existing receipt will not be overwritten: ${out}`);
  const artifacts = join(dirname(out), basename(out, '.json') + '-artifacts'); mkdirSync(artifacts, { recursive: true });
  const unlock = acquireLock();
  const report = { schema: 2, when: new Date().toISOString(), sourceRoot, node: process.version, host: process.platform,
    limitation: 'Headless Windows Chrome with MacIntel/x86 hints and CPU throttling. Hardware GPU label is requested backend; SystemInfo records obtained backend. Not Mac/Brave/Radeon/UHD/WindowServer/thermal proof.',
    recipe: { cpu, idleMs, settleMs, view, modes, gpus, scenes, reps, activity: args.activity !== '0',
      fixtures: join(sourceRoot, 'scripts/check-web-browser-quality.mjs'), helper: join(here, '../rodada3/c-lib.mjs'),
      realtime: 'gate fixture realtime-off; one platform tenant; no socket PulseEvent replay. Idle proof only, not live traffic certification.',
      instrumentation: 'No probe rAF/poll during idle; wrappers count real GL calls; trace UserTiming bounds each idle window.',
      lifecycle: 'Salon Activity via real rail/modules+Settings radios; Universe real exit unmount, no invented Activity wrapper.' },
    budgets: { compositorPerSec: 1, rafPerSec: 1, persistentInfinite: 0, runningInfiniteAtEnd: 0, mainPct: 1 },
    arms, fixture: null, runs: [], errors: [], complete: false, pass: false };
  const save = () => {
    const temporary = out + `.${process.pid}.partial`, fd = openSync(temporary, 'w');
    try { writeFileSync(fd, JSON.stringify(report, null, 2) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temporary, out);
  };
  const originalEnv = { worktree: process.env.R3_WORKTREE, scratch: process.env.R3_SCRATCH, chromeArgs: process.env.R3C_CHROME_ARGS };
  let interrupted = false, browser;
  const previews = [], profiles = [];
  const signal = () => { interrupted = true; }; process.once('SIGINT', signal); process.once('SIGTERM', signal);
  try {
    const fixture = await studioFixture(); report.fixture = fixture.declaration;
    report.sourceSha256 = Object.fromEntries(['scripts/check-web-mac-intel-smoothness.mjs', 'scripts/check-web-browser-quality.mjs',
      'apps/web/src/components/floor-map/salon-studio-persistence.ts', 'apps/web/src/components/floor-map/salon-studio-model.ts',
      'apps/web/src/components/floor-map/SalonStudioScene.tsx', 'apps/web/src/components/floor-map/studio-webgl-renderer.ts',
      'apps/web/src/lib/map-pixel-ratio.ts', 'apps/web/src/components/layout/SectionSwap.tsx', 'apps/web/src/lib/power-mode.js']
      .map(file => [file, sha(readFileSync(join(sourceRoot, file)))]));
    report.harnessSha256 = sha(readFileSync(fileURLToPath(import.meta.url)));
    report.cLibSha256 = sha(readFileSync(join(here, '../rodada3/c-lib.mjs')));
    process.env.R3_WORKTREE = sourceRoot; process.env.R3_SCRATCH = join(here, '.lib-canvas-idle');
    const { lib } = await import('../rodada3/c-lib.mjs');
    const { SCREENS, openBrowser, closeBrowser, openTab, closeTab, evaluate, sleep, startTrace, stopTrace, framesDrawn,
      mainThreadSelfTime, metrics, clickAt, startCompressedPreview, stopPreview, availablePort, waitForHttp, waitReady, Cdp } = lib;
    const checkSignal = () => { if (interrupted) fail('Interrupted; partial receipt preserved.'); };
    const until = async (expression, label, timeout = 30000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) { checkSignal(); if (await evaluate(currentCdp, expression)) return; await sleep(100); }
      fail(`${label}: did not settle within ${timeout}ms`);
    };
    let currentCdp;
    const reloadDocument = async () => {
      const previousDocument = await evaluate(currentCdp, '__canvasIdle.documentId');
      await currentCdp.send('Page.reload', { ignoreCache: false });
      const started = Date.now();
      while (Date.now() - started < 30000) {
        checkSignal();
        const documentId = await evaluate(currentCdp, 'globalThis.__canvasIdle?.documentId ?? null').catch(() => null);
        if (documentId && documentId !== previousDocument) {
          if (await waitReady(currentCdp) === null) fail('Settings fresh reload never ready');
          return { beforeDocumentId: previousDocument, afterDocumentId: documentId };
        }
        await sleep(100);
      }
      fail('Settings reload did not create a fresh document.');
    };
    const snapshot = selector => evaluate(currentCdp, `__canvasIdle.snapshot(${JSON.stringify(selector)})`);
    let currentClicks = [];
    const actualClick = async (selector, text = null) => {
      const expression = `(() => {
        const candidates = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(el => !el.disabled && (!${JSON.stringify(text)} || ${JSON.stringify(text)}.includes((el.textContent ?? '').trim())));
        const el = candidates.find(el => typeof el.checkVisibility !== 'function' || el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
        if (!el) return null; el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
        return r.width > 0 && r.height > 0 && (hit === el || el.contains(hit)) ? { x, y } : null;
      })()`;
      let spot, previous;
      for (let attempt = 0; attempt < 20 && !spot; attempt++) {
        const next = await evaluate(currentCdp, expression);
        if (next && previous && next.x === previous.x && next.y === previous.y) spot = next;
        previous = next;
        if (!spot) await sleep(100);
      }
      if (!spot) fail(`Actual product click unavailable: ${selector} ${JSON.stringify(text)}`);
      await evaluate(currentCdp, `(() => {
        const state = globalThis.__canvasClickReceipt = { events: [] };
        state.listener = event => state.events.push({ trusted: event.isTrusted,
          x: event.clientX, y: event.clientY,
          target: event.target?.tagName ?? null,
          matched: event.composedPath().some(el => el instanceof Element &&
            el.matches(${JSON.stringify(selector)}) && (!${JSON.stringify(text)} ||
            ${JSON.stringify(text)}.includes((el.textContent ?? '').trim()))) });
        document.addEventListener('click', state.listener, true);
      })()`);
      let events;
      try {
        await clickAt(currentCdp, spot.x, spot.y);
      } finally {
        events = await evaluate(currentCdp, `(() => {
          const state = globalThis.__canvasClickReceipt;
          document.removeEventListener('click', state.listener, true);
          delete globalThis.__canvasClickReceipt;
          return state.events;
        })()`);
        currentClicks.push({ selector, text, spot, events });
      }
      if (!events.some(event => event.trusted && event.matched))
        fail(`Trusted click did not reach the requested product control: ${selector} ${JSON.stringify(text)}; ${JSON.stringify(events)}`);
    };
    const navigateSection = async path => {
      const visible = await evaluate(currentCdp, `!![...document.querySelectorAll('a.ros-rail-link[href=${JSON.stringify(path)}]')].find(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))`);
      if (visible) await actualClick(`a.ros-rail-link[href="${path}"]`);
      else { await actualClick('button.ros-rail-modules'); await actualClick(`a.ros-module-main[href="${path}"]`); }
      await until(`location.pathname === ${JSON.stringify(path)}`, `route ${path}`);
    };
    const processCpu = async () => {
      const connection = await Cdp.connect(browser.version.webSocketDebuggerUrl);
      try { const { processInfo } = await connection.send('SystemInfo.getProcessInfo'); return Object.fromEntries(processInfo.map(row => [row.id, { type: row.type, seconds: row.cpuTime }])); }
      finally { connection.close(); }
    };
    const screenshot = async name => {
      const result = await currentCdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      const path = join(artifacts, name + '.png'); writeFileSync(path, Buffer.from(result.data, 'base64')); return path;
    };
    const idle = async (name, selector) => {
      checkSignal(); await sleep(settleMs); checkSignal();
      const infiniteAtStart = await evaluate(currentCdp, `(() => {
        document.activeElement?.blur?.(); __perf.markInfinite();
        return __perf.animations().filter(a => a.play === 'running' && a.iterations === 'inf');
      })()`);
      const before = await snapshot(selector), m0 = await metrics(currentCdp), cpu0 = await processCpu();
      await startTrace(currentCdp, ['blink.user_timing', 'gpu']);
      const startName = `canvas-idle:${name}:start`, endName = `canvas-idle:${name}:end`;
      await evaluate(currentCdp, `performance.mark(${JSON.stringify(startName)})`);
      console.log(`${name}: idle ${idleMs / 1000}s; no probe animation`);
      await sleep(idleMs); checkSignal();
      await evaluate(currentCdp, `performance.mark(${JSON.stringify(endName)})`);
      const after = await snapshot(selector), m1 = await metrics(currentCdp), cpu1 = await processCpu();
      const infinite = await evaluate(currentCdp, `({ persistent: __perf.persistentInfinite(), running: __perf.animations().filter(a => a.play === 'running' && a.iterations === 'inf') })`);
      const events = await stopTrace(currentCdp), trace = join(artifacts, name + '.trace.json.gz');
      writeFileSync(trace, gzipSync(JSON.stringify({ traceEvents: events })));
      const start = events.find(event => event.name === startName)?.ts, end = events.find(event => event.name === endName)?.ts;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) fail(`Trace UserTiming bounds missing: ${name}`);
      const bounded = events.filter(event => event.ph === 'M' || (event.ts < end && event.ts + (event.dur ?? 0) >= start)).map(event => event.ph === 'X'
        ? { ...event, ts: Math.max(start, event.ts), dur: Math.max(0, Math.min(end, event.ts + event.dur) - Math.max(start, event.ts)) } : event);
      const spanMs = (end - start) / 1000, frames = framesDrawn(bounded), cpuMs = {};
      for (const [id, row] of Object.entries(cpu1)) cpuMs[row.type] = (cpuMs[row.type] ?? 0) + Math.max(0, row.seconds - (cpu0[id]?.seconds ?? row.seconds)) * 1000;
      const glCalls = after.contexts.map(row => {
        const old = before.contexts.find(value => value.id === row.id); return { contextId: row.id, canvasId: row.canvasId,
          draws: row.draws - (old?.draws ?? 0), clears: row.clears - (old?.clears ?? 0) };
      });
      const allGlCalls = after.allContexts.map(row => {
        const old = before.allContexts.find(value => value.id === row.id); return { contextId: row.id, canvasId: row.canvasId,
          connectedBefore: old?.connected ?? null, connectedAfter: row.connected, lostBefore: old?.lost ?? null, lostAfter: row.lost,
          draws: row.draws - (old?.draws ?? 0), clears: row.clears - (old?.clears ?? 0) };
      });
      const result = { spanMs, sameDocument: before.documentId === after.documentId, before, after, compositorFrames: frames.drawn, compositorPerSec: frames.drawn * 1000 / spanMs,
        mainFrames: frames.mainFrames, rafPerSec: (after.raf - before.raf) * 1000 / (after.now - before.now),
        mainPct: ((m1.TaskDuration ?? 0) - (m0.TaskDuration ?? 0)) * 100000 / (after.now - before.now),
        runningInfiniteAtStart: infiniteAtStart, persistentInfinite: infinite.persistent, runningInfiniteAtEnd: infinite.running, glCalls, allGlCalls, cpuMs,
        mainThread: mainThreadSelfTime(bounded), trace, screenshot: await screenshot(name) };
      result.pass = result.sameDocument && spanMs >= idleMs && result.compositorPerSec <= 1 && result.rafPerSec <= 1 && result.mainPct <= 1
        && !infiniteAtStart.length && !infinite.persistent.length && !infinite.running.length;
      return result;
    };
    const requireCanvas = async (selector, mode, scene, drawBaseline = null) => {
      const baselineDraws = Object.fromEntries((drawBaseline?.contexts ?? []).map(row => [row.id, row.draws]));
      await until(`(() => { const s=__canvasIdle.snapshot(${JSON.stringify(selector)}), before=${JSON.stringify(baselineDraws)}; return s.canvas?.visible && s.canvas.width > 0 && s.canvas.height > 0 && s.contexts.some(c => c.connected && !c.lost && c.draws > (before[c.id] ?? 0)); })()`,
        drawBaseline ? `${scene} fresh real GL draw after actual reveal/power change` : `${scene} real rendered WebGL Canvas`);
      const state = await snapshot(selector), expected = mode === 'lite' ? 1 : scene === 'salon' ? Math.min(1.5, view.deviceScaleFactor) : Math.min(1.75, view.deviceScaleFactor);
      if (Math.abs(state.canvas.dprX - expected) > 0.1 || Math.abs(state.canvas.dprY - expected) > 0.1) fail(`${scene}: actual DPR ${state.canvas.dprX}x${state.canvas.dprY}, expected ${expected}`);
      if ((state.power === 'lite') !== (mode === 'lite')) fail(`Actual root power mode disagrees with ${mode}`);
      const live = state.contexts.filter(row => row.connected && !row.lost);
      if (!live.length) fail(`${scene}: no connected live WebGL context`);
      if (scene === 'salon') for (const row of live) {
        // MSAA is a context-birth choice, not a live mode switch. A full-mode
        // 1.5x context is not falsely required to change its AA on later lite.
        const noMsaaAtBirth = row.powerAtBirth === 'lite' || view.deviceScaleFactor >= 2;
        if (noMsaaAtBirth && (row.requested?.antialias !== false || row.actualNow?.antialias !== false)) {
          fail(`Salon context ${row.id}: requested/actual antialias must be false for lite/Retina birth`);
        }
        if (/^Mac/.test(row.platformAtBirth) && row.requested?.powerPreference !== 'high-performance') {
          fail(`Salon context ${row.id}: Mac high-performance request was absent`);
        }
      }
      if (drawBaseline) {
        state.freshDrawsAfterReveal = live.map(row => ({ contextId: row.id, canvasId: row.canvasId,
          baselineDraws: baselineDraws[row.id] ?? 0, drawsNow: row.draws, deltaDraws: row.draws - (baselineDraws[row.id] ?? 0) }));
        if (!state.freshDrawsAfterReveal.some(row => row.deltaDraws > 0)) fail(`${scene}: no new draw after reveal/power change`);
      }
      return state;
    };
    const openPowerPanel = async () => {
      await until(`document.querySelector('.set-page')?.checkVisibility({ opacityProperty: true, visibilityProperty: true })`, 'Settings visible');
      const alreadyVisible = await evaluate(currentCdp, `document.querySelector('.pz-power')?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ?? false`);
      if (!alreadyVisible) {
        const visibleChoice = await evaluate(currentCdp, `([...document.querySelectorAll('.set-nav-items button')].find(el => ['Personalização', 'Personalization'].includes(el.textContent.trim())))?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ?? false`);
        if (!visibleChoice) await actualClick('.set-nav-switch');
        await actualClick('.set-nav-items button', ['Personalização', 'Personalization']);
      }
      await until(`document.querySelector('.pz-power')?.checkVisibility({ opacityProperty: true, visibilityProperty: true })`, 'PowerModePanel visible');
      await evaluate(currentCdp, `document.fonts.ready.then(() => true)`);
      await evaluate(currentCdp, `document.querySelector('.pz-power').scrollIntoView({ block: 'center', inline: 'nearest' })`);
    };
    const powerState = async () => evaluate(currentCdp, `(() => {
      const card = document.querySelector('.pz-power');
      const visualLines = element => {
        const range = document.createRange(); range.selectNodeContents(element);
        const rows = [];
        for (const rect of range.getClientRects()) if (rect.width > 0.25 && rect.height > 0.25 && !rows.some(y => Math.abs(y - rect.top) < 1)) rows.push(rect.top);
        return { text: element.textContent.trim(), lines: rows.length, rect: element.getBoundingClientRect().toJSON() };
      };
      const labels = [...card.querySelectorAll('.pz-power-option')].map(label => {
        const input = label.querySelector('input'), rect = label.getBoundingClientRect(), hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return { value: input.value, checked: input.checked, disabled: input.disabled, text: label.textContent.trim(), rect: rect.toJSON(),
          visible: label.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
          insideViewport: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
          intact: rect.width > 0 && rect.height > 0 && (hit === label || label.contains(hit)) && label.scrollWidth <= label.clientWidth + 1 };
      });
      return { documentId: __canvasIdle.documentId, width: innerWidth, power: document.documentElement.getAttribute('data-ros-power'), stored: localStorage.getItem('ros-power'),
        selected: labels.find(label => label.checked)?.value ?? null, subtitle: visualLines(card.querySelector('.set-panel-head p')),
        status: visualLines(card.querySelector('[role="status"]')), labels };
    })()`);
    const requirePower = async preference => {
      const lite = preference !== 'full';
      await until(`document.querySelector('.pz-power input[value=${JSON.stringify(preference)}]')?.checked && (document.documentElement.getAttribute('data-ros-power') === 'lite') === ${lite}`, `real ${preference} radio and root mode`);
      const state = await powerState();
      const expectedStatus = lite ? 'Agora ligado neste aparelho.' : 'Agora desligado neste aparelho.';
      const messagesFit = state.subtitle.lines > 0 && state.subtitle.lines <= 2 && state.status.lines > 0 && state.status.lines <= 2;
      const radiosIntact = state.labels.length === 3 && state.labels.every(label => label.visible && label.insideViewport && label.intact && !label.disabled);
      return { ...state, expectedStatus, pass: state.selected === preference && (state.power === 'lite') === lite
        && state.status.text === expectedStatus && state.stored === (preference === 'auto' ? null : preference) && messagesFit && radiosIntact };
    };
    for (const arm of arms) {
      const port = await availablePort(), preview = await startCompressedPreview(port, arm.dist);
      previews.push({ ...arm, preview, url: `http://127.0.0.1:${port}` });
      await waitForHttp(`http://127.0.0.1:${port}/login`, 20000, 'CANVAS_PREVIEW_NOT_READY');
    }
    save();
    for (const gpu of gpus) {
      checkSignal(); process.env.R3C_CHROME_ARGS = gpu === 'swiftshader' ? '--use-angle=swiftshader --enable-unsafe-swiftshader' : '';
      const profile = await mkdtemp(join(tmpdir(), 'mawall-canvas-idle-')); profiles.push(profile); browser = await openBrowser(profile);
      const connection = await Cdp.connect(browser.version.webSocketDebuggerUrl);
      let systemInfo;
      try { systemInfo = await connection.send('SystemInfo.getInfo'); } finally { connection.close(); }
      for (let rep = 0; rep < reps; rep++) for (const mode of modes) for (const preview of rep % 2 ? [...previews].reverse() : previews) for (const scene of scenes) {
        checkSignal();
        const name = `${preview.label.replace(/[^a-z0-9_-]/gi, '-')}-${gpu}-${mode}-${scene}-${rep}`;
        const run = { arm: preview.label, gpuRequested: gpu, mode, scene, rep, browser: browser.version.Browser, systemInfo, phases: [], pass: false };
        currentClicks = run.clicks = [];
        report.runs.push(run); save();
        const screen = scene === 'salon' ? SCREENS.find(row => row.id === 'salao') : scene === 'power'
          ? { id: 'power', path: '/app/settings', ready: '.set-page' } : { id: 'universe', path: '/platform', ready: 'h1.pc-title' };
        const selector = scene === 'salon' ? '.studio-operational-canvas canvas' : '.pu-overlay canvas';
        currentCdp = await openTab(browser, screen);
        try {
          await currentCdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
          await currentCdp.send('Emulation.setDeviceMetricsOverride', { ...view, mobile: false, screenWidth: view.width, screenHeight: view.height });
          await currentCdp.send('Page.addScriptToEvaluateOnNewDocument', { source: probeScript(mode, fixture, randomUUID()) });
          await currentCdp.send('Page.navigate', { url: preview.url + screen.path });
          if (await waitReady(currentCdp) === null) fail(`${scene}: route never ready`);
          if (scene === 'power') {
            run.mobile = [];
            for (const width of [360, 390]) {
              await currentCdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: view.deviceScaleFactor, mobile: false, screenWidth: width, screenHeight: 900 });
              await openPowerPanel();
              for (const preference of ['auto', 'lite', 'full']) {
                await actualClick(`.pz-power-option:has(input[value="${preference}"])`);
                const chosen = await requirePower(preference);
                const chosenScreenshot = await screenshot(`${name}-${width}-${preference}-chosen`);
                const reload = await reloadDocument();
                await openPowerPanel();
                const reloaded = await requirePower(preference);
                run.mobile.push({ width, preference, chosen, reloaded, reload, chosenScreenshot,
                  reloadScreenshot: await screenshot(`${name}-${width}-${preference}-reloaded`), pass: chosen.pass && reloaded.pass });
                save();
              }
            }
            run.pass = run.mobile.length === 6 && run.mobile.every(row => row.pass);
            continue;
          }
          if (scene === 'salon') await actualClick('.salon-renderer-switch button[role="radio"]', ['Salão 3D', '3D salon']);
          else await actualClick('.pc-monitor-head-right button', ['Explorar universo', 'Explore universe']);
          // Initial dimensions may still be under AdaptiveDpr's gesture debounce.
          await sleep(settleMs); run.initial = await requireCanvas(selector, mode, scene);
          run.phases.push({ name: 'initial-idle', result: await idle(name + '-initial', selector) }); save();
          if (scene === 'universe') {
            run.activity = { applicable: false, reason: 'PlatformAccountsPage renders Universe conditionally outside SectionSwap/Activity; exit unmounts it.' };
            const exitedCanvasId = run.initial.canvas.id;
            await actualClick('button.pu-exit');
            await until(`!document.querySelector('.pu-overlay canvas')`, 'Universe actual exit unmount');
            const exitedIdle = await idle(name + '-after-exit', selector);
            exitedIdle.exitedCanvasId = exitedCanvasId;
            exitedIdle.exitedGlCalls = exitedIdle.allGlCalls.filter(row => row.canvasId === exitedCanvasId);
            exitedIdle.exitedContexts = exitedIdle.after.allContexts.filter(row => row.canvasId === exitedCanvasId);
            exitedIdle.exitedCanvasNoGl = exitedIdle.exitedGlCalls.length > 0
              && exitedIdle.exitedGlCalls.every(row => row.draws === 0 && row.clears === 0)
              && exitedIdle.exitedContexts.every(row => !row.connected);
            exitedIdle.allContextsNoGl = exitedIdle.allGlCalls.every(row => row.draws === 0 && row.clears === 0);
            exitedIdle.pass = exitedIdle.pass && exitedIdle.exitedCanvasNoGl && exitedIdle.allContextsNoGl;
            run.phases.push({ name: 'after-exit-idle', result: exitedIdle });
            run.unmounted = !exitedIdle.before.canvas && !exitedIdle.after.canvas;
          } else if (args.activity !== '0') {
            const beforeZoom = await snapshot(selector);
            await actualClick('.studio-operational-zoom button:nth-of-type(2)');
            await sleep(settleMs); const operator = await snapshot(selector);
            if (!operator.zoom || operator.zoom === beforeZoom.zoom) fail('The real operational zoom click did not change the camera state.');
            run.activity = { applicable: true, operatorBefore: operator, transitions: [] };
            let previousMode = mode;
            for (const next of [mode === 'full' ? 'lite' : 'full', mode]) {
              await navigateSection('/app/settings');
              await until(`document.querySelector('.set-page')?.checkVisibility({ opacityProperty: true, visibilityProperty: true })`, 'Settings visible');
              const hidden = await snapshot(selector);
              if (!hidden.canvas?.sectionHidden || hidden.canvas.visible) fail('Salon did not become hidden through real SectionSwap Activity.');
              const hiddenIdle = await idle(name + '-hidden-' + previousMode + '-before-' + next, selector);
              hiddenIdle.phaseMode = previousMode;
              hiddenIdle.hiddenCanvasId = hidden.canvas.id;
              hiddenIdle.hiddenGlCalls = hiddenIdle.allGlCalls.filter(row => row.canvasId === hidden.canvas.id);
              hiddenIdle.hiddenCanvasNoGl = hiddenIdle.hiddenGlCalls.length > 0
                && hiddenIdle.hiddenGlCalls.every(row => row.draws === 0 && row.clears === 0);
              hiddenIdle.hiddenThroughout = [hiddenIdle.before, hiddenIdle.after].every(state => state.canvas?.sectionHidden
                && !state.canvas.visible && state.canvas.id === hidden.canvas.id && state.url === '/app/settings'
                && (state.power === 'lite') === (previousMode === 'lite'));
              hiddenIdle.pass = hiddenIdle.pass && hiddenIdle.hiddenCanvasNoGl && hiddenIdle.hiddenThroughout;
              const transition = { from: previousMode, to: next, hidden, hiddenIdle };
              run.activity.transitions.push(transition); save();
              if (!hiddenIdle.pass) fail(`Hidden Salon idle failed before power change ${previousMode} -> ${next}.`);
              await openPowerPanel();
              await actualClick(`.pz-power-option:has(input[value="${next}"])`);
              const actualPowerPanel = await requirePower(next);
              if (!actualPowerPanel.pass) fail(`Real power panel did not apply/persist/display ${next}.`);
              const returnDrawBaseline = await snapshot(selector);
              if (!returnDrawBaseline.canvas?.sectionHidden || returnDrawBaseline.canvas.visible) fail('Salon must still be hidden before the real return click.');
              await navigateSection('/app/floor'); await sleep(settleMs);
              const returned = await requireCanvas(selector, next, scene, returnDrawBaseline);
              if (returned.canvas.id !== operator.canvas.id) fail('Salon Canvas DOM identity changed after Activity.');
              if (returned.zoom !== operator.zoom || returned.room !== operator.room) fail('Salon operator camera/room state was reset after Activity.');
              Object.assign(transition, { actualPowerPanel, returnDrawBaseline, returned, idle: await idle(name + '-returned-' + next, selector) });
              previousMode = next; save();
            }
          }
          const activityPass = !run.activity?.applicable || run.activity.transitions.every(row => row.hiddenIdle.pass && row.idle?.pass);
          run.pass = run.phases.every(row => row.result.pass) && activityPass && (scene !== 'universe' || run.unmounted);
        } catch (error) {
          run.error = String(error.stack ?? error);
          run.diagnostics = await snapshot(selector).catch(() => null);
          run.errorScreenshot = await screenshot(name + '-error').catch(() => null);
        } finally { save(); await closeTab(currentCdp); currentCdp = undefined; }
      }
      await closeBrowser(browser); browser = undefined;
    }
    report.complete = true; report.pass = report.runs.length > 0 && report.runs.every(run => run.pass);
  } catch (error) { report.pass = false; report.errors.push(String(error.stack ?? error)); }
  finally {
    if (browser) {
      try { const { lib } = await import('../rodada3/c-lib.mjs'); await lib.closeBrowser(browser); }
      catch (error) { report.pass = false; report.errors.push(`Browser cleanup failed: ${String(error.stack ?? error)}`); }
    }
    for (const preview of previews) {
      try { const { lib } = await import('../rodada3/c-lib.mjs'); await lib.stopPreview(preview.preview); }
      catch (error) { report.pass = false; report.errors.push(`Preview cleanup failed: ${String(error.stack ?? error)}`); }
    }
    for (const arm of arms) {
      try { arm.fingerprintAfter = distFingerprint(arm.dist); if (JSON.stringify(arm.fingerprintAfter) !== JSON.stringify(arm.fingerprint)) { report.pass = false; report.errors.push(`Immutable snapshot changed: ${arm.dist}`); } }
      catch (error) { report.pass = false; report.errors.push(String(error)); }
    }
    if (report.sourceSha256) for (const [file, original] of Object.entries(report.sourceSha256)) {
      try { if (sha(readFileSync(join(sourceRoot, file))) !== original) { report.pass = false; report.errors.push(`Fixture/bench source changed during receipt: ${file}`); } }
      catch (error) { report.pass = false; report.errors.push(String(error)); }
    }
    try {
      if (report.harnessSha256 && sha(readFileSync(fileURLToPath(import.meta.url))) !== report.harnessSha256) fail('Canvas V2 harness changed during receipt.');
      if (report.cLibSha256 && sha(readFileSync(join(here, '../rodada3/c-lib.mjs'))) !== report.cLibSha256) fail('Canvas V2 c-lib changed during receipt.');
    } catch (error) { report.pass = false; report.errors.push(String(error)); }
    for (const profile of profiles) {
      try {
        const target = resolve(profile), tempParent = resolve(tmpdir());
        if (dirname(target).toLowerCase() !== tempParent.toLowerCase() || !basename(target).startsWith('mawall-canvas-idle-')) fail(`Unsafe owned profile cleanup target rejected: ${target}`);
        await rm(target, { recursive: true, force: true });
      } catch (error) { report.pass = false; report.errors.push(`Profile cleanup failed: ${String(error.stack ?? error)}`); }
    }
    for (const [key, value] of Object.entries({ R3_WORKTREE: originalEnv.worktree, R3_SCRATCH: originalEnv.scratch, R3C_CHROME_ARGS: originalEnv.chromeArgs })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    process.removeListener('SIGINT', signal); process.removeListener('SIGTERM', signal);
    try { save(); } finally { unlock(); }
  }
  console.log(JSON.stringify({ out, complete: report.complete, pass: report.pass, runs: report.runs.length, errors: report.errors.length }));
  process.exitCode = report.pass ? 0 : 1;
}

await main();
