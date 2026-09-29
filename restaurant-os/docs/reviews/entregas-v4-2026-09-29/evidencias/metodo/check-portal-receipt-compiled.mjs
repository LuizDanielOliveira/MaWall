import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { courierCaptureCases, serveCourierFixture, tokenOf } from '../scripts/capture-courier-portal.mjs';
import { CdpClient, availablePort, captureOutput, waitForBrowserJson } from '../scripts/check-web-browser-quality.mjs';
import { clickSelector, delay, evaluate, launchChromium, requireCount, resolveChromium, stopBrowser, waitForDocument } from '../scripts/bench-delivery-dock.mjs';

const root = resolve(import.meta.dirname, '..');
const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const input = resolve(root, arg('dist') ?? '.tmp/portal-v4-final-receipt-fixed-dist');
const output = resolve(root, arg('report') ?? 'docs/reviews/entregas-v4-2026-09-29/evidencias/testes/portal-receipt-compiled.json');
const socketDiagnostic = process.argv.includes('--socket-drop-diagnostic');
const workspace = await mkdtemp(join(tmpdir(), 'mawall-portal-receipt-'));
const dist = join(workspace, 'dist');
const pending = [], transport = [], counts = { snapshot: 0, list: 0, receipt: 0, mutations: 0 };
const report = { sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), startedAt: new Date().toISOString(), status: 'failed',
  scope: 'Functional compiled Chromium proof: 20 real open/close cycles and one out-of-order read; with --return-identity, uncertain return for A followed by a canonical returned B must discard A without another POST. Synthetic local responses and explicit focus event. Not latency, memory soak, physical app switch, screen reader or production certification.',
  cycles: [], cleanup: [], failures: [] };
let server, browser, page, browserCdp;
async function waitUntil(read, expected, label) {
  const end = Date.now() + 5000;
  while (Date.now() < end) { if (expected(await read())) return; await delay(20); }
  throw new Error(`Timed out: ${label}`);
}
try {
  await cp(input, dist, { recursive: true });
  const files = {};
  async function inventory(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await inventory(path);
      else files[relative(dist, path).replaceAll('\\', '/')] = createHash('sha256').update(await readFile(path)).digest('hex');
    }
  }
  await inventory(dist);
  report.artifact = { version: JSON.parse(await readFile(join(dist, 'version.json'), 'utf8')), files };
  const fixture = courierCaptureCases.find(item => item.id === 'corridas-recibo');
  assert(fixture);
  const view = fixture.view(JSON.parse(await readFile(join(root, 'apps/menu/src/courier/fixtures/run.json'), 'utf8')));
  view.run.canReturn = false; view.run.courierReportedReturnAt = null; view.run.returnedAt = null; view.run.settlement = null;
  const receipt = fixture.get(`/runs/${view.run.id}/receipt`);
  assert(receipt);
  report.fixtureSha256 = createHash('sha256').update(JSON.stringify({ view, receipt })).digest('hex');
  const token = tokenOf('receipt_generation_compiled');
  const responders = new Map([[token, {
    read: async () => { counts.snapshot++; return { status: 200, body: view }; },
    get: async path => {
      if (path === '/changes') { await delay(200); return { status: 200, body: { revision: view.sync.revision, serverNow: view.serverNow } }; }
      if (path === '/runs') { counts.list++; return { status: 200, body: fixture.get('/runs') }; }
      if (path === `/runs/${view.run.id}/receipt`) { counts.receipt++; return new Promise(resolve => pending.push(resolve)); }
      return { status: 404 };
    },
    post: async () => { counts.mutations++; return { status: 404 }; },
  }]]);
  const port = await availablePort(), debuggingPort = await availablePort();
  server = await serveCourierFixture(port, responders, '/api/public/v1', dist);
  server.on('request', request => {
    if (request.method !== 'POST' || !request.url?.endsWith('/return')) return;
    const entry = { key: String(request.headers['idempotency-key'] ?? ''), body: '', ended: false };
    transport.push(entry);
    request.on('data', chunk => { entry.body += chunk.toString('utf8'); });
    request.on('end', () => { entry.ended = true; });
  });
  browser = launchChromium({ executable: resolveChromium(), debuggingPort, userDataDirectory: join(workspace, 'profile'), headful: false, viewport: { width: 390, height: 844 } });
  report.runtime = { browserPid: browser.pid, port, debuggingPort };
  const version = await waitForBrowserJson({ url: `http://127.0.0.1:${debuggingPort}/json/version`, timeoutMs: 60000, code: 'RECEIPT_BROWSER', browser, browserOutput: captureOutput(browser) });
  report.browserVersion = version.Browser;
  browserCdp = await CdpClient.connect(version.webSocketDebuggerUrl);
  const { targetId } = await browserCdp.send('Target.createTarget', { url: 'about:blank' });
  page = await CdpClient.connect(`ws://127.0.0.1:${debuggingPort}/devtools/page/${targetId}`);
  await page.send('Page.enable'); await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{globalThis.__receiptProof={bodies:0,errors:0,returnFetches:[]};addEventListener('error',()=>__receiptProof.errors++);addEventListener('unhandledrejection',()=>__receiptProof.errors++);const original=fetch;globalThis.fetch=async function(...args){if(String(args[0]).endsWith('/return')){const options=args[1]??{};__receiptProof.returnFetches.push({key:new Headers(options.headers).get('idempotency-key')??'',body:String(options.body??'')});}const response=await original.apply(this,args);if(String(args[0]).endsWith('/receipt')){const text=response.text.bind(response);response.text=async()=>{const result=await text();__receiptProof.bodies++;return result;};}return response;};})()` });
  await page.send('Page.navigate', { url: `http://127.0.0.1:${port}/pedir/e/${token}#hoje` });
  await waitForDocument(page);
  await requireCount(page, '[data-phase="ready"] .crun-main', n => n === 1, 10000);
  await clickSelector(page, '[data-action="runs"]');
  const selector = `[data-action="run"][data-id="${view.run.id}"]`;
  await requireCount(page, selector, n => n === 1, 5000);
  const observe = () => evaluate(page, `(()=>{const button=document.querySelector(${JSON.stringify(selector)}),row=button.closest('li'),status=row.querySelector('[role="status"]');return{expanded:button.getAttribute('aria-expanded'),busy:button.getAttribute('aria-busy'),status:status?.textContent??null,visible:!!status&&status.getClientRects().length>0&&getComputedStyle(status).visibility!=='hidden',money:row.querySelector('[data-section="custody"]')?.textContent??null,earnings:!!row.querySelector('[data-section="earnings"]'),bodies:__receiptProof.bodies,errors:__receiptProof.errors};})()`);
  const click = async () => { assert(await clickSelector(page, selector)); };
  async function open(index) {
    await click();
    await waitUntil(() => pending.length, n => n === index + 1, 'receipt requested');
    const state = await observe();
    assert.equal(state.expanded, 'true'); assert.equal(state.busy, 'true'); assert.equal(state.status, 'Carregando recibo…'); assert.equal(state.visible, true); assert.equal(state.money, null); assert.equal(state.earnings, false);
    return state;
  }
  async function closed() { await click(); const state = await observe(); assert.equal(state.expanded, 'false'); assert.equal(state.busy, null); assert.equal(state.status, null); assert.equal(state.money, null); }
  for (let index = 0; index < 20; index++) {
    const loading = await open(index);
    pending[index]({ status: 200, body: receipt });
    await waitUntil(observe, state => !!state.money && state.earnings, 'canonical receipt visible');
    const loaded = await observe(); assert.equal(loaded.busy, null); assert.equal(loaded.status, null);
    await closed(); report.cycles.push({ index: index + 1, loadingVisible: loading.visible, closed: true, canonicalReceipt: true });
  }
  await open(20); await closed(); await open(21);
  const newer = structuredClone(receipt); newer.current.custody.expectedCashCents = 22000;
  const older = structuredClone(receipt); older.current.custody.expectedCashCents = 11000;
  pending[21]({ status: 200, body: newer });
  await waitUntil(observe, state => state.money?.includes('220,00'), 'newer receipt');
  pending[20]({ status: 200, body: older });
  await waitUntil(observe, state => state.bodies === 22, 'both response bodies consumed');
  await delay(100);
  const final = await observe();
  assert(final.money.includes('220,00')); assert(!final.money.includes('110,00')); assert.equal(final.errors, 0); assert.equal(counts.mutations, 0);
  report.outOfOrder = { reads: 2, bothBodiesConsumed: true, newer220Preserved: true, older110Absent: true };
  await closed(); report.counts = counts;
  if (process.argv.includes('--return-identity')) {
    const returnToken = tokenOf('return_identity_compiled');
    let returnView = structuredClone(view);
    returnView.sync = { revision: 100, channel: null };
    returnView.run.canReturn = true;
    returnView.run.stops = returnView.run.stops.map(stop => ({ ...stop, requiresCode: false, canArrive: false, canDeliver: false, courierReportedDeliveredAt: returnView.serverNow }));
    const returnCounts = { snapshots: 0, posts: 0 };
    responders.set(returnToken, {
      read: async () => { returnCounts.snapshots++; return { status: 200, body: returnView }; },
      get: async () => ({ status: 404 }),
      post: async path => { assert.equal(path, '/return'); returnCounts.posts++; return socketDiagnostic ? { drop: true } : { status: 503, body: { message: 'synthetic unavailable response' } }; },
    });
    await page.send('Page.navigate', { url: `http://127.0.0.1:${port}/pedir/e/${returnToken}#agora` });
    await waitForDocument(page);
    await requireCount(page, '[data-phase="ready"] [data-action="return"]', n => n === 1, 10000);
    assert(await clickSelector(page, '[data-action="return"]'));
    await requireCount(page, '[data-action="reconcile"]', n => n === 1, 10000);
    const postsBeforeReconcile = returnCounts.posts;
    if (!socketDiagnostic) assert.equal(returnCounts.posts, 1);
    assert(postsBeforeReconcile >= 1);
    returnView = { ...returnView, sync: { revision: 101, channel: null }, run: { ...returnView.run, id: 'different-run-identity', canReturn: false, courierReportedReturnAt: returnView.serverNow } };
    // Explicit local focus event invokes the real refresh/reconcile path.
    // This is not a physical app-switch or a latency measurement.
    await evaluate(page, "dispatchEvent(new Event('focus'))");
    await requireCount(page, '.crun-notice[data-tone="error"]', n => n === 1, 5000);
    const verdict = await evaluate(page, `({text:document.querySelector('.crun-notice[data-tone="error"]')?.textContent,announce:document.querySelector('[data-key="announce"]')?.textContent,unresolved:document.querySelectorAll('[data-action="reconcile"]').length,errors:__receiptProof.errors})`);
    assert.match(verdict.text, /outra tentativa ou corrida/); assert.match(verdict.announce, /outra tentativa ou corrida/);
    assert.equal(verdict.unresolved, 0); assert.equal(verdict.errors, 0); assert.equal(returnCounts.posts, postsBeforeReconcile);
    assert(returnCounts.snapshots >= 2);
    const fetches = await evaluate(page, '__receiptProof.returnFetches');
    const summarize = entry => ({ keySha256: createHash('sha256').update(entry.key).digest('hex'), bodySha256: createHash('sha256').update(entry.body).digest('hex'), bodyBytes: Buffer.byteLength(entry.body), ...(entry.ended === undefined ? {} : { bodyReadComplete: entry.ended }) });
    const transportSummary = transport.map(summarize), fetchSummary = fetches.map(summarize);
    assert.equal(fetches.length, 1);
    assert(transport.length === postsBeforeReconcile);
    assert(transport.every(entry => entry.ended && entry.body === fetches[0].body && entry.key === fetches[0].key));
    report.returnIdentity = { ...returnCounts, originalPostStatus: socketDiagnostic ? null : 503, socketDestroyed: socketDiagnostic, originalOutcomeUncertain: true, newerDifferentRunReturned: true, obsoleteIntentDiscarded: true, noSuccessForOriginalRun: true, noAdditionalPostDuringReconcile: true, explicitLocalFocusEvent: true, pageFetchCalls: fetches.length, fetchSummary, transportSummary, identicalKeyAndBodyAtAllObservations: true };
  }
  report.status = 'passed';
} catch (error) { report.failures.push(String(error.stack ?? error)); }
finally {
  for (const release of pending) release({ status: 404 });
  async function cleanup(name, action) { try { await action(); report.cleanup.push({ name, status: 'passed' }); } catch (error) { report.cleanup.push({ name, status: 'failed' }); report.failures.push(`${name}: ${error.code ?? error.message}`); } }
  await cleanup('browser', async () => { page?.close(); try { await browserCdp?.send('Browser.close'); } finally { browserCdp?.close(); await stopBrowser(browser); } if (browser && browser.exitCode === null && browser.signalCode === null) throw new Error('EXIT_UNCONFIRMED'); });
  await cleanup('server', async () => { if (server) { server.closeIdleConnections(); await new Promise((done, reject) => server.close(error => error ? reject(error) : done())); } });
  await cleanup('owned-workspace', async () => { assert(resolve(workspace).startsWith(resolve(tmpdir()) + sep + 'mawall-portal-receipt-')); await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }); });
  report.finishedAt = new Date().toISOString(); if (report.failures.length) report.status = 'failed';
  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ status: report.status, cycles: report.cycles.length, counts: report.counts, failures: report.failures, cleanup: report.cleanup, output }));
if (report.status !== 'passed') process.exitCode = 1;
