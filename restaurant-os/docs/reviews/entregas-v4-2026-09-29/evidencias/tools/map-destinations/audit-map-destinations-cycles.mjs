import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDeliverySnapshot } from '../apps/web/src/lib/testing/delivery-fixtures.mjs';
import { ROUTE, benchFixtureScript, delay, evaluate, key, launchChromium, resolveChromium, stopBrowser, storagePinScript, waitForDocument } from '../scripts/bench-delivery-dock.mjs';
import { CdpClient, authenticatedQualityFixtureScript, availablePort, captureOutput, startCompressedPreview, stopPreview, waitForBrowserJson, waitForHttp } from '../scripts/check-web-browser-quality.mjs';
import { EVIDENCE_NOW, prepareVisualCapture } from '../scripts/lib/evidence-clock.mjs';

// Short compiled disclosure-retention diagnostic, not a latency or one-hour soak.
assert.ok(process.argv[2] && process.argv[3], 'Usage: node .tmp/audit-map-destinations-cycles.mjs OUTPUT PINNED_DIST');
const output = resolve(process.argv[2]);
const distribution = resolve(process.argv[3]);
const viewport = { width: 1280, height: 640 };
const theme = 'light';
const fixture = generateDeliverySnapshot('estresse', 1, { now: EVIDENCE_NOW });
const expectedCodes = fixture.deliveries.filter(d => !(d.status === 'DELIVERED' && d.returnedAt)).map(d => d.code).sort();
const profiles = [];
const cleanupErrors = [];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const startedAt = new Date().toISOString();
const results = { id: 'desktop-light-open-close-20', viewport, theme, startedAt, warmups: [], cycles: [], checkpoints: [], passed: false };
let preview;

// Only serializable values leave the page: no retained CDP DOM object handles.
function browserFacts() {
  const disclosure = document.querySelector('.rd-map-destinations');
  const summary = disclosure?.querySelector(':scope > summary');
  const buttons = [...document.querySelectorAll('.rd-map-light-list button')];
  const richCodes = [...document.querySelectorAll('.rd-lf-marker[aria-label]')]
    .map(el => el.getAttribute('aria-label').split(',')[0]).filter(code => code.startsWith('FX-'));
  const codes = [...buttons.map(el => el.textContent.trim().split(',')[0]), ...richCodes].sort();
  const rect = summary?.getBoundingClientRect();
  const hit = rect ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) : null;
  const bench = globalThis.__mawallBench;
  const requests = bench?.requests || [];
  const nonReads = requests.filter(request => request.method !== 'GET');
  const tiles = [...document.querySelectorAll('.leaflet-tile-pane img.leaflet-tile')];
  return {
    instrumentReady: Array.isArray(bench?.requests) && Array.isArray(bench?.errors),
    open: disclosure?.open ?? null,
    summaries: document.querySelectorAll('.rd-map-destinations > summary').length,
    summaryFocused: document.activeElement === summary,
    summaryVisible: !!rect && rect.width > 0 && rect.height >= 43 && rect.x >= 0 && rect.right <= innerWidth + 1,
    summaryHit: !!summary && (hit === summary || summary.contains(hit)),
    lists: document.querySelectorAll('.rd-map-light-list').length,
    rows: document.querySelectorAll('.rd-map-light-list li').length,
    buttons: buttons.length,
    codes,
    richDestinations: richCodes.length,
    mapInstances: document.querySelectorAll('.leaflet-container').length,
    tiles: { total: tiles.length, pending: tiles.filter(tile => !tile.complete).length, loaded: tiles.filter(tile => tile.complete && tile.naturalWidth > 0).length, failed: tiles.filter(tile => tile.complete && tile.naturalWidth === 0).length },
    horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    errorCount: bench?.errors?.length ?? null,
    errors: (bench?.errors || []).slice(0, 5),
    requestCount: requests.length,
    nonReadCount: nonReads.length,
    nonReadMethods: [...new Set(nonReads.map(request => request.method))].sort(),
  };
}
const factsSource = '(' + browserFacts.toString() + ')()';

function verifyCommon(facts) {
  assert.equal(facts.instrumentReady, true, 'Fixture request/error instrumentation must be installed');
  assert.equal(facts.summaries, 1, 'Exactly one destination disclosure must remain mounted');
  assert.equal(facts.summaryVisible, true, 'Disclosure must remain visible and fit the desktop viewport');
  assert.equal(facts.summaryHit, true, 'Disclosure summary must remain reachable');
  assert.equal(facts.horizontalOverflow, 0);
  assert.equal(facts.mapInstances, 1, 'Open/close must not remount duplicate maps');
  assert.equal(facts.errorCount, 0, 'No page error or unhandled rejection is allowed');
  assert.equal(facts.nonReadCount, 0, 'Opening and closing must not issue POST or any other non-GET request');
}
function verifyClosed(facts) {
  verifyCommon(facts);
  assert.equal(facts.open, false);
  assert.equal(facts.lists, 0, 'Closed disclosure must unmount its list');
  assert.equal(facts.rows, 0, 'Closed disclosure must retain no hidden li per destination');
  assert.equal(facts.buttons, 0, 'Closed disclosure must retain no hidden button per destination');
}
function compactFacts(facts) {
  const { codes, ...rest } = facts;
  return { ...rest, destinations: codes.length, destinationCodesSha256: sha256(JSON.stringify(codes)) };
}
async function nativeEnter(page) {
  await key(page, { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await delay(100);
}
async function waitDisclosure(page, open) {
  const deadline = Date.now() + 5000;
  let facts;
  do {
    facts = await evaluate(page, factsSource);
    if (facts.open === open && (open ? facts.buttons > 0 : facts.buttons === 0 && facts.rows === 0)) return facts;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error('Disclosure failed to settle ' + (open ? 'open' : 'closed') + ': ' + JSON.stringify(compactFacts(facts)));
}
async function waitInitialTiles(page) {
  const deadline = Date.now() + 30000;
  let previous = '', stableSince = 0, tiles;
  do {
    tiles = (await evaluate(page, factsSource)).tiles;
    const signature = JSON.stringify(tiles);
    if (tiles.total > 0 && tiles.pending === 0) {
      if (signature !== previous) stableSince = Date.now();
      if (Date.now() - stableSince >= 1000) return { ...tiles, stableForAtLeastMs: 1000, completedAt: new Date().toISOString() };
    } else stableSince = 0;
    previous = signature;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error('Initial tile images did not settle before the warmups: ' + JSON.stringify(tiles));
}
async function persistFacts() {
  await writeFile(join(output, 'facts.json'), JSON.stringify(results, null, 2) + '\n');
}
async function cycle(page, index, phase) {
  const before = await evaluate(page, factsSource);
  verifyClosed(before);
  assert.equal(before.summaryFocused, true, 'Native Enter must start on the same focused summary');
  await nativeEnter(page);
  const opened = await waitDisclosure(page, true);
  verifyCommon(opened);
  assert.equal(opened.summaryFocused, true, 'Opening must keep native summary focus');
  assert.ok(opened.buttons > 500, 'Stress fixture must exercise the full light-pin list');
  assert.equal(opened.rows, opened.buttons);
  assert.deepEqual(opened.codes, expectedCodes, 'Rich pins plus text list must expose every destination exactly once');
  await nativeEnter(page);
  const closed = await waitDisclosure(page, false);
  verifyClosed(closed);
  assert.equal(closed.summaryFocused, true, 'Closing must keep native summary focus');
  return { index, phase, opened: compactFacts(opened), closed: compactFacts(closed), passed: true };
}
async function checkpoint(page, cycleNumber) {
  verifyClosed(await evaluate(page, factsSource));
  const pauseStartedAt = new Date().toISOString();
  // Explicit diagnostic pauses. No frames from this run support a latency claim.
  await page.send('HeapProfiler.collectGarbage');
  await delay(100);
  await page.send('HeapProfiler.collectGarbage');
  await delay(100);
  const facts = await evaluate(page, factsSource);
  verifyClosed(facts);
  const dom = await page.send('Memory.getDOMCounters');
  const rawHeap = await page.send('Runtime.getHeapUsage');
  const heap = Object.fromEntries(['usedSize', 'totalSize', 'embedderHeapUsedSize', 'backingStorageSize'].map(name => [name, rawHeap[name] ?? null]));
  for (const name of ['usedSize', 'totalSize']) assert.ok(Number.isFinite(heap[name]) && heap[name] >= 0, 'Required heap metric missing: ' + name);
  for (const name of ['documents', 'nodes', 'jsEventListeners']) assert.ok(Number.isFinite(dom[name]) && dom[name] >= 0, 'Required DOM metric missing: ' + name);
  const record = { afterMeasuredCycle: cycleNumber, pauseStartedAt, sampledAt: new Date().toISOString(), garbageCollections: 2, dom, heap, closed: compactFacts(facts) };
  results.checkpoints.push(record);
  await persistFacts();
}
async function artifactDigest(directory) {
  const files = [];
  async function walk(path, prefix = '') {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const file = join(path, entry.name), name = prefix + entry.name;
      if (entry.isDirectory()) await walk(file, name + '/');
      else files.push({ path: name, sha256: sha256(await readFile(file)) });
    }
  }
  await walk(directory);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, sha256: sha256(JSON.stringify(files)) };
}
async function exercise(url) {
  const profile = await mkdtemp(join(tmpdir(), 'mawall-map-destination-cycles-'));
  profiles.push(profile);
  const port = await availablePort();
  const browser = launchChromium({ executable: resolveChromium(), debuggingPort: port, userDataDirectory: profile, headful: false, viewport });
  results.browserPid = browser.pid;
  let cdp, page;
  try {
    const version = await waitForBrowserJson({ url: 'http://127.0.0.1:' + port + '/json/version', timeoutMs: 60000, code: 'BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
    results.browser = version.Browser;
    cdp = await CdpClient.connect(version.webSocketDebuggerUrl);
    const target = await cdp.send('Target.createTarget', { url: 'about:blank' });
    page = await CdpClient.connect('ws://127.0.0.1:' + port + '/devtools/page/' + target.targetId);
    for (const domain of ['Page', 'Runtime', 'Network', 'HeapProfiler']) await page.send(domain + '.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false });
    await prepareVisualCapture(page, { now: EVIDENCE_NOW });
    for (const source of [storagePinScript({ mapDiag: false }), "localStorage.setItem('ros-theme','light')", authenticatedQualityFixtureScript(), benchFixtureScript(fixture)]) await page.send('Page.addScriptToEvaluateOnNewDocument', { source });
    await page.send('Page.navigate', { url: url + ROUTE });
    await waitForDocument(page);
    const deadline = Date.now() + 20000;
    let ready = false;
    while (Date.now() < deadline) {
      ready = await evaluate(page, "!!document.querySelector('.rd-map-destinations summary') && !!document.querySelector('.leaflet-container')");
      if (ready) break;
      await delay(50);
    }
    assert.equal(ready, true, 'Compiled map and disclosure must mount within the readiness timeout');
    await delay(400);
    verifyClosed(await evaluate(page, factsSource));
    results.initialTiles = await waitInitialTiles(page);
    await evaluate(page, "document.querySelector('.rd-map-destinations summary').focus(); true");
    for (let index = 1; index <= 2; index++) results.warmups.push(await cycle(page, index, 'warmup'));
    await checkpoint(page, 0);
    for (let index = 1; index <= 20; index++) {
      results.cycles.push(await cycle(page, index, 'measured'));
      if ([5, 10, 20].includes(index)) await checkpoint(page, index);
    }
    assert.equal(results.warmups.length, 2);
    assert.equal(results.cycles.length, 20);
    assert.deepEqual(results.checkpoints.map(point => point.afterMeasuredCycle), [0, 5, 10, 20]);
    const first = results.checkpoints[0], last = results.checkpoints.at(-1);
    results.delta = {
      nodes: last.dom.nodes - first.dom.nodes,
      documents: last.dom.documents - first.dom.documents,
      jsEventListeners: last.dom.jsEventListeners - first.dom.jsEventListeners,
      usedHeapBytes: last.heap.usedSize - first.heap.usedSize,
    };
    results.passed = true;
  } finally {
    for (const [name, client] of [['page-cdp', page], ['browser-cdp', cdp]]) {
      try { client?.close(); } catch (error) { cleanupErrors.push({ target: name, error: String(error) }); }
    }
    try {
      await stopBrowser(browser);
      assert.ok(browser.exitCode !== null || browser.signalCode !== null, 'Owned browser process did not exit');
      results.browserCleanup = { pid: browser.pid, exitCode: browser.exitCode, signalCode: browser.signalCode, exited: true };
    } catch (error) { cleanupErrors.push({ target: 'browser', pid: browser.pid, error: String(error) }); }
  }
}

await mkdir(output, { recursive: true });
const artifactBefore = await artifactDigest(distribution);
const helperSha256 = sha256(await readFile(fileURLToPath(import.meta.url)));
await writeFile(join(output, 'startup.json'), JSON.stringify({ startedAt, node: process.version, helperSha256, distribution, artifactBefore, viewport, theme, fixture: 'estresse/seed1/EVIDENCE_NOW', fixtureTime: EVIDENCE_NOW, expectedDestinationCount: expectedCodes.length, scope: 'Two warmups and 20 native Enter open/close cycles; four closed GC checkpoints; no screenshot, selection, latency, one-hour or physical-device claim' }, null, 2) + '\n');
try {
  const port = await availablePort(), url = 'http://127.0.0.1:' + port;
  preview = await startCompressedPreview(port, distribution);
  await waitForHttp(url + '/login', 20000, 'PREVIEW_NOT_READY');
  await exercise(url);
} catch (error) {
  results.passed = false;
  results.error = String(error.stack || error);
} finally {
  results.finishedAt = new Date().toISOString();
  // Facts survive preview/profile cleanup failure, which still makes exit nonzero.
  await persistFacts();
  try { await stopPreview(preview); } catch (error) { cleanupErrors.push({ target: 'preview', error: String(error) }); }
  for (const directory of profiles) {
    const absolute = resolve(directory);
    try {
      assert.ok(absolute.startsWith(resolve(tmpdir()) + sep) && basename(absolute).startsWith('mawall-map-destination-cycles-'), 'Temporary profile must be inside the OS temp directory');
      await rm(absolute, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    } catch (error) { cleanupErrors.push({ target: absolute, error: String(error) }); }
  }
  let artifactAfter = null;
  try { artifactAfter = await artifactDigest(distribution); } catch (error) { cleanupErrors.push({ target: 'artifact-verification', error: String(error) }); }
  const unchanged = artifactAfter !== null && artifactBefore.sha256 === artifactAfter.sha256;
  await writeFile(join(output, 'artifact.json'), JSON.stringify({ distribution, helperSha256, artifactBefore, artifactAfter, unchanged, cleanupErrors, completedAt: new Date().toISOString(), limits: ['Synthetic local fixture and a single desktop Leaflet page.', 'Initial native tile images must finish or fail and remain settled for one second before the warmups; tile failures and every checkpoint tile count are preserved, and no network acceptance is claimed.', 'Closed mounted li/button absence is asserted; DOM/heap counts are observations, without an arbitrary heap-growth threshold.', 'GC pauses are explicit diagnostics and do not prove collection of every browser allocation.', 'A short 20-cycle run does not replace a one-hour soak or attribute any observed retained allocation.'] }, null, 2) + '\n');
  results.functionalPassed = results.passed;
  results.cleanupPassed = cleanupErrors.length === 0;
  results.artifactUnchanged = unchanged;
  results.passed = results.functionalPassed && results.cleanupPassed && unchanged;
  await persistFacts();
  if (!results.passed) process.exitCode = 1;
  console.log(results.id + ': ' + (process.exitCode ? 'FAIL' : 'PASS') + '; checkpoints=' + results.checkpoints.length + '; cleanupErrors=' + cleanupErrors.length);
}
