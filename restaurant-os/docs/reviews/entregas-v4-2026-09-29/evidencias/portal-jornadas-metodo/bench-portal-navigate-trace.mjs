import assert from 'node:assert/strict';
import {beginInteractionTrace,inspectInteractionTrace} from './portal-interaction-trace.mjs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { courierCaptureCases, serveCourierFixture, tokenOf } from '../scripts/capture-courier-portal.mjs';
import { availablePort, captureOutput, CdpClient, waitForBrowserJson } from '../scripts/check-web-browser-quality.mjs';
import { clickSelector, delay, evaluate, launchChromium, requireCount, resolveChromium, stopBrowser, waitForDocument } from '../scripts/bench-delivery-dock.mjs';

// Run from restaurant-os after a verified build, without concurrent load.
// Each cell discards one new-page warm-up and retains five first openings.
// No production endpoint, external navigation or financial mutation is used.
const root = process.cwd();
const arg = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = resolve(root, arg('out') ?? 'docs/reviews/entregas-v4-2026-09-29/evidencias/portal-navegar-trace-diagnostico');
const traceOut=arg('trace-out')?resolve(root,arg('trace-out')):out;
if(arg('trace-out'))assert.ok(traceOut.startsWith(resolve(root,'.tmp')+sep),'Raw trace output must stay in the owned workspace .tmp');
const inputDist = resolve(root, arg('dist') ?? 'apps/menu/dist');
const runs = Number(arg('runs') ?? 5), warmup = Number(arg('warmup') ?? 1);
const latencies = (arg('latencies') ?? '0,800,3000').split(',').map(Number);
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 5);
assert.equal(warmup, 1);
assert.ok(latencies.every((value) => [0, 800, 3000].includes(value)));
const targets = [
  { name: 'navegar', detail: '[data-detail="navigator:del-1042"]', body: '.crun-navigation-options' },
];
const base = JSON.parse(await readFile(join(root, 'apps/menu/src/courier/fixtures/run.json'), 'utf8'));
const fixture = courierCaptureCases.find((item) => item.id === 'na-porta-v3').view(structuredClone(base));
fixture.sync.channel = 'changes-v1';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const state = {
  startedAt: new Date().toISOString(), status: 'running', traceScope:'navigate-only', presentationTraceStatus:'exact-frame-track-schema-verified-in-smoke',
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version, viewport: { width: 390, height: 844, dpr: 2 }, theme: 'light',
  fixtureSha256: hash(JSON.stringify(fixture)), inputDist, rawTraceDirectory:traceOut,
  runsPerCell: runs, excludedWarmupsPerCell: warmup, cells: [], cleanup: [],
  coverage: { latenciesMs: latencies, formalMatrix: runs === 5 && warmup === 1 && latencies.length === 3 && [0, 800, 3000].every((value, index) => latencies[index] === value) },
  limits: [
    'Separate trace-instrumented sample; do not replace null entries or merge its statistics with the original non-traced run. EventTiming pairing alone does not prove presentation when a fallback endpoint may apply.',
    'Fresh isolated browser contexts and disabled HTTP cache; first opening per surface, after page readiness. One excluded warm-up per latency/surface cell. The browser process, OS caches and renderer/JIT may be warm; this is not cold-process startup timing.',
    'DOM feedback records the open attribute, not visibility or paint. rAF + MessageChannel is another proxy counted from pointerdown, not raster/presentation evidence. Event Timing is presentation-inclusive only when emitted at the 16 ms threshold; missing or ambiguous stays null. Native pointerdown/pointerup/click timestamps correlate a unique interactionId.',
    'Synthetic initial API delay is 0/800/3000 ms. Opening these disclosures is local and must issue no additional read, unknown endpoint or POST; background changes polling is counted separately. No POST is allowed throughout page lifetime. This is not a test of external Maps/Waze.',
    'Long tasks cover the bounded observation window from pointerdown through the final sample, including tasks overlapping its start; they are not exclusively attributed to the disclosure.',
    'Concluir is a separate mutating journey measured by bench-courier-v4.mjs; no fictitious completion-opening step is introduced here.',
    'Controlled Chromium desktop with mobile viewport, not a physical phone, field INP or production acceptance.',
  ],
};
await mkdir(out, { recursive: true });
await mkdir(traceOut, { recursive: true });
const save = () => writeFile(join(out, 'resultados.json'), JSON.stringify(state, null, 2) + '\n');
let workspace, server, browser, browserCdp;
const responders = new Map();
const failures = [];
try {
  workspace = await mkdtemp(join(tmpdir(), 'mawall-portal-first-'));
  const dist = join(workspace, 'dist');
  await cp(inputDist, dist, { recursive: true });
  const artifacts = [];
  async function inventory(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await inventory(path);
      else artifacts.push({ path: relative(dist, path).split(sep).join('/'), sha256: hash(await readFile(path)) });
    }
  }
  await inventory(dist);
  state.artifacts = artifacts.sort((a, b) => a.path.localeCompare(b.path));
  const port = await availablePort(), browserPort = await availablePort();
  server = await serveCourierFixture(port, responders, '/api/public/v1', dist);
  browser = launchChromium({ executable: resolveChromium(), debuggingPort: browserPort, userDataDirectory: join(workspace, 'profile'), headful: false, viewport: { width: 390, height: 844 } });
  state.browserPid = browser.pid;
  const version = await waitForBrowserJson({ url: `http://127.0.0.1:${browserPort}/json/version`, timeoutMs: 60000, code: 'BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  state.browserVersion = version.Browser;
  browserCdp = await CdpClient.connect(version.webSocketDebuggerUrl);
  await save();
  for (const latencyMs of latencies) for (const target of targets) {
    const cell = { surface: target.name, latencyMs, runs: [], warmups: [] };
    state.cells.push(cell);
    for (let round = 0; round < runs + warmup; round++) {
      const id = tokenOf(`first_${target.name}_${latencyMs}_${round}`);
      const requests = { reads: 0, changes: 0, other: 0, posts: 0 };
      responders.set(id, {
        read: async () => { requests.reads++; await delay(latencyMs); return { status: 200, body: structuredClone(fixture) }; },
        get: async (suffix) => {
          if (suffix === '/changes') { requests.changes++; await delay(1000); return { status: 200, body: { revision: fixture.sync.revision, serverNow: fixture.serverNow } }; }
          requests.other++;
          return { status: 404 };
        },
        post: async () => { requests.posts++; return { status: 409, body: { message: 'Unexpected mutation in read-only surface test' } }; },
      });
      const { browserContextId } = await browserCdp.send('Target.createBrowserContext');
      let page, sample, trace;
      try {
        const { targetId } = await browserCdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        page = await CdpClient.connect(`ws://127.0.0.1:${browserPort}/devtools/page/${targetId}`);
        await page.send('Page.enable'); await page.send('Runtime.enable'); await page.send('Network.enable');
        await page.send('Network.setCacheDisabled', { cacheDisabled: true });
        await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
        await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
          const supportedTypes = PerformanceObserver.supportedEntryTypes;
          const b = globalThis.__firstSurface = { events: [], gestures: [], longTasks: [], errors: 0, at: null, stamp: null, domMs: null, proxyMs: null, supported: supportedTypes.includes('event'), longTasksSupported: supportedTypes.includes('longtask') };
          addEventListener('error', () => b.errors++); addEventListener('unhandledrejection', () => b.errors++);
          b.recordEvents = entries => b.events.push(...entries.filter(e=>e.interactionId).map(e=>({name:e.name,start:e.startTime,duration:e.duration,id:e.interactionId})));
          if (b.supported) { b.eventObserver = new PerformanceObserver(list => b.recordEvents(list.getEntries())); b.eventObserver.observe({type:'event',durationThreshold:16}); }
          if (b.longTasksSupported) { b.longTaskObserver = new PerformanceObserver(list => { b.longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration}))); }); b.longTaskObserver.observe({type:'longtask'}); }
          for (const name of ['pointerdown','pointerup','click']) addEventListener(name, e => {
            if (!b.selector || !(e.target instanceof Element) || !e.target.closest(b.selector + ' > summary')) return;
            b.gestures.push({name,stamp:e.timeStamp,trusted:e.isTrusted});
            if (name === 'pointerdown' && b.at === null) b.at=e.timeStamp;
            if (name !== 'click') return;
            b.stamp=e.timeStamp;
            requestAnimationFrame(()=>{const channel=new MessageChannel();channel.port1.onmessage=()=>{b.proxyMs=performance.now()-b.at;channel.port1.close();channel.port2.close();};channel.port2.postMessage(null);});
          },true);
          new MutationObserver(()=>{if(b.at!==null&&b.domMs===null&&document.querySelector(b.selector)?.open)b.domMs=performance.now()-b.at;}).observe(document,{subtree:true,attributes:true,attributeFilter:['open']});
        })();` });
        await page.send('Page.navigate', { url: `http://127.0.0.1:${port}/pedir/e/${id}` });
        await waitForDocument(page);
        await requireCount(page, '[data-phase="ready"] .crun-main', (count) => count === 1, 20000);
        const selector = target.detail;
        await requireCount(page, `${selector} > summary`, (count) => count === 1, 5000);
        await evaluate(page, `__firstSurface.selector=${JSON.stringify(selector)}`);
        await delay(200);
        assert.equal(await evaluate(page, 'document.querySelector('+JSON.stringify(selector)+').open'),false);
        const frameId=(await page.send('Page.getFrameTree')).frameTree.frame.id;
        trace=await beginInteractionTrace(page);
        const before = { ...requests };
        assert.ok(await clickSelector(page, `${selector} > summary`), 'surface trigger must exist');
        await requireCount(page, `${selector}[open] ${target.body}`, (count) => count >= 1, 5000);
        await delay(400);
        sample = JSON.parse(await evaluate(page, `(() => {
          const b=__firstSurface, sampledAt=performance.now();
          if(b.eventObserver)b.recordEvents(b.eventObserver.takeRecords());
          if(b.longTaskObserver)b.longTasks.push(...b.longTaskObserver.takeRecords().map(e=>({start:e.startTime,duration:e.duration})));
          const anchors=b.events.filter(e=>b.gestures.some(g=>g.name===e.name&&Math.abs(e.start-g.stamp)<2));
          const ids=[...new Set(anchors.map(e=>e.id))];
          const events=ids.length===1?b.events.filter(e=>e.id===ids[0]):[];
          const element=document.querySelector(${JSON.stringify(selector + ' ' + target.body)}),box=element.getBoundingClientRect();
          return JSON.stringify({domFeedbackMs:b.domMs,rafChannelProxyMs:b.proxyMs,eventTimingSupported:b.supported,
            presentationInteractionMs:events.length?Math.max(...events.map(e=>e.duration)):null,
            presentationMatch:!b.supported?'unsupported':ids.length===1?'unique-interaction':ids.length>1?'ambiguous':'no-matching-emitted-entry',
            candidateInteractionIds:ids,gestures:b.gestures,presentationEvents:events,
            observedEvents:b.events.filter(e=>e.start>=b.at-2&&e.start<=sampledAt),
            longTasksSupported:b.longTasksSupported,observationWindow:{start:b.at,end:sampledAt},
            longTasks:b.longTasks.filter(e=>e.start+e.duration>b.at&&e.start<=sampledAt),
            errors:b.errors,visible:box.width>0&&box.height>0,overflow:document.documentElement.scrollWidth>innerWidth,
            open:document.querySelector(${JSON.stringify(selector)}).open});
        })()`));
        const tracePath=join(traceOut,'navigate-'+latencyMs+'-'+round+'.json');
        await trace.stop(tracePath);trace=null;
        sample.trace=await inspectInteractionTrace(tracePath,sample,frameId);
        sample.apiDelta = Object.fromEntries(Object.keys(requests).map((key) => [key, requests[key]-before[key]]));
        sample.apiBefore = before;
        sample.apiAtSample = { ...requests };
        assert.equal(sample.errors, 0); assert.equal(sample.visible, true); assert.equal(sample.open, true); assert.equal(sample.overflow, false);
        assert.equal(sample.apiDelta.reads, 0); assert.equal(sample.apiDelta.other, 0); assert.equal(sample.apiDelta.posts, 0);
        assert.equal(requests.posts, 0, 'no POST during page bootstrap or first opening');
        assert.deepEqual(sample.gestures.map((event) => event.name), ['pointerdown', 'pointerup', 'click']);
        assert.ok(sample.gestures.every((event) => event.trusted));
        assert.notEqual(sample.presentationMatch, 'ambiguous', 'multiple interactions cannot be attributed to one gesture');
        assert.ok(Number.isFinite(sample.domFeedbackMs) && Number.isFinite(sample.rafChannelProxyMs));
        (round < warmup ? cell.warmups : cell.runs).push(sample);
        await save();
        process.stdout.write(`${target.name} latency=${latencyMs} ${round < warmup ? 'warmup' : 'run'+round} dom=${sample.domFeedbackMs} event=${sample.presentationInteractionMs}\n`);
      } finally {
        try {
          if(trace&&page)await trace.stop(join(traceOut,'failed-trace-'+latencyMs+'-'+round+'.json')).catch(error=>failures.push('Trace cleanup: '+error.message));
          page?.close();
          await browserCdp.send('Target.disposeBrowserContext', { browserContextId });
          if (sample) sample.contextCleanup = 'passed';
        } finally {
          if (sample) sample.apiAtContextClose = { ...requests };
          responders.delete(id);
        }
        assert.equal(requests.posts, 0, 'no POST through context disposal');
      }
    }
  }
  state.status = 'passed-functional-measurements-recorded';
} catch (error) {
  failures.push(String(error?.stack ?? error));
  state.status = 'failed';
} finally {
  async function cleanup(name, action) {
    try { await action(); state.cleanup.push({ name, status: 'passed' }); }
    catch (error) { failures.push(`${name}: ${String(error)}`); state.cleanup.push({ name, status: 'failed' }); }
  }
  await cleanup('browser', async () => {
    try { if (browserCdp) await browserCdp.send('Browser.close'); }
    finally { browserCdp?.close(); await stopBrowser(browser); }
  });
  await cleanup('fixture server', async () => { if(server) { server.closeIdleConnections(); await new Promise((done,reject)=>server.close(error=>error?reject(error):done())); } });
  await cleanup('owned workspace', async () => {
    if (!workspace) return;
    const target = resolve(workspace), parent = resolve(tmpdir());
    assert.ok(target.startsWith(parent + sep) && basename(target).startsWith('mawall-portal-first-'));
    await rm(target, { recursive: true, force: true });
  });
  state.finishedAt = new Date().toISOString();
  const retained=state.cells.flatMap(cell=>cell.runs);
  state.traceCoverage={retained:retained.length,presentationConfirmed:retained.filter(sample=>sample.trace.presentationConfirmed).length,missingOrFallback:retained.filter(sample=>!sample.trace.presentationConfirmed).length,allRetainedProven:retained.length>0&&retained.every(sample=>sample.trace.presentationConfirmed)};
  state.failures = failures;
  if (failures.length) { state.status='failed'; process.exitCode=1; }
  await save();
}
