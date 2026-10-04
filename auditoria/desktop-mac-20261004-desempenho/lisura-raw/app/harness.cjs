'use strict';
// Bancada da lisura do shell (passe 2, 04/10/2026). Electron 44 real e main.cjs real (antes = HEAD
// ff3bbbf9, passe1 = arvore do passe 1, depois = arvore de trabalho). O Mac e emulado so dentro do
// main.cjs (process.platform), como no passe 1. Tres cenarios:
//  - abertura: lancamento ate o painel pintar, contra a PRODUCAO (so GET, sem login, como um
//    usuario abrindo o app) ou contra o painel local; mede tempos desde o lancamento do processo,
//    o cache HTTP e o cache de codigo do V8 (pelo rastro do Chromium) e o service worker.
//  - redimensionar: 1440 -> 1100 -> 1440 por setBounds a cada TICK ms, com o painel de verdade
//    (dist local + fixtures do gate, mesma origem so dentro desta sessao), CPU do painel reduzida
//    por CDP; quadros do painel (rAF, long-animation-frame), layouts (rastro) e setBounds.
//  - memoria: 10 min numa tela de operacao, processos e memoria por processo.
const T0 = Date.now();
const PROCESS_START = T0 - process.uptime() * 1000;
const LAUNCH = Number(process.env.LISURA_LAUNCH_EPOCH) || PROCESS_START;
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const electron = require('electron');
const { app, BaseWindow, WebContentsView, View, webContents, session, contentTracing } = electron;

const env = (name, fallback) => process.env[`LISURA_${name}`] ?? fallback;
const MAIN = env('MAIN');
const PLATFORM = env('PLATFORM', process.platform);
const SCENARIO = env('SCENARIO', 'abertura');
const SOURCE = env('SOURCE', 'producao');
const OUT = env('OUT');
const USERDATA = env('USERDATA');
const TRACE = env('TRACE', '0') === '1';
const TRACE_OUT = env('TRACE_OUT', OUT ? OUT.replace(/\.json$/, '.trace.json') : null);
const THROTTLE = Number(env('THROTTLE', '1'));
const DSF = env('DSF', '');
const TICK_MS = Number(env('TICK', '16'));
const RESIZE_MS = Number(env('RESIZE_MS', '1000'));
const MEMORY_MS = Number(env('MEMORY_MS', '600000'));
const SW_WAIT_MS = Number(env('SW_WAIT_MS', '0'));
const SETTLE_MS = Number(env('SETTLE_MS', '4000'));
const SCREEN = `/${env('SCREEN', 'app/floor').replace(/^.*?(app\/|app$|login$)/, '$1')}`;
const ORIGIN = 'https://restaurant-os.up.railway.app';
const DIST = SOURCE === 'local' ? path.resolve(env('DIST')) : null;
const FIXTURE = SOURCE === 'local' ? fs.readFileSync(env('FIXTURE'), 'utf8') : null;
const THEME = env('THEME', 'light');

if (DSF) app.commandLine.appendSwitch('force-device-scale-factor', DSF);
for (const name of env('SWITCHES', '').split(',').filter(Boolean)) app.commandLine.appendSwitch(name);
// Igual para todas as variantes: sem o calculo de oclusao nativa do Windows, uma janela visivel atras
// de outra (ou com o monitor apagado) nao vira "oculta" no meio da medida.
app.commandLine.appendSwitch('disable-features', ['CalculateNativeWinOcclusion', ...(env('DISABLE_FEATURES', '') ? [env('DISABLE_FEATURES')] : [])].join(','));
fs.mkdirSync(USERDATA, { recursive: true });
app.setPath('userData', USERDATA);
const stateFile = path.join(USERDATA, 'window-state.json');
if (!fs.existsSync(stateFile)) {
  fs.writeFileSync(stateFile, JSON.stringify({ version: 1, bounds: { x: 80, y: 40, width: 1440, height: 900 },
    maximized: false, theme: THEME, trayNoticeShown: true, rosettaNoticeShown: true }));
}

const result = { scenario: SCENARIO, source: SOURCE, platformEmulated: PLATFORM, main: MAIN, electron: process.versions.electron,
  chrome: process.versions.chrome, throttle: THROTTLE, dsf: DSF || '1', tick: TICK_MS, screen: SCREEN,
  harnessStartMs: Math.round(T0 - LAUNCH), processStartMs: Math.round(PROCESS_START - LAUNCH), marks: [], views: {},
  counters: { setBounds: {}, setBoundsCalls: 0, setVisible: 0, resizeEvents: 0, resizeHandlerMs: 0, resizeHandlerMax: 0 },
  network: { served: 0, blocked: 0 } };

// Sonda do primeiro quadro com conteudo (CDP, antes de a pagina comecar): a pintura de uma pagina
// carregada com a janela ainda escondida nao entra no paint timing do Chromium (FCP vem vazio).
const PROBE = env('PROBE', SCENARIO === 'abertura' ? '1' : '0') === '1';
const OPEN_PROBE = `(() => {
  if (window.top !== window) return;
  const rec = globalThis.__lisuraOpen = { firstRaf: null, root: null, rootFrame: null, meaningful: null, meaningfulFrame: null };
  const panel = location.origin === '${ORIGIN}';
  const rootReady = () => {
    if (!panel) return document.readyState !== 'loading' && Boolean(document.body && document.body.childElementCount);
    const root = document.getElementById('root');
    return Boolean(root && root.firstElementChild && !root.querySelector(':scope > .app-bootstrap'));
  };
  const meaningful = () => (panel ? Boolean(document.querySelector('#root input, #root nav, #root h1, #root [role=navigation]')) : rootReady());
  const tick = (t) => {
    if (rec.firstRaf === null) rec.firstRaf = t;
    if (rec.root !== null && rec.rootFrame === null) rec.rootFrame = t;
    if (rec.meaningful !== null && rec.meaningfulFrame === null) rec.meaningfulFrame = t;
    if (rec.root === null && rootReady()) rec.root = performance.now();
    if (rec.meaningful === null && meaningful()) rec.meaningful = performance.now();
    if (rec.meaningfulFrame === null || rec.rootFrame === null) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;
const sinceLaunch = (epoch = Date.now()) => Math.round(epoch - LAUNCH);
const mark = (name, extra = {}) => { result.marks.push({ t: sinceLaunch(), name, ...extra }); };

// ---- instrumentacao do Electron que o main.cjs recebe (require('electron') desta bancada) ----
const viewKinds = new Map();
function kindOf(url) {
  if (!url) return null;
  if (url.startsWith(ORIGIN)) return 'painel';
  if (url.includes('titlebar.html')) return 'barra';
  if (url.includes('boot.html')) return 'abertura';
  if (url.includes('unavailable.html')) return 'indisponivel';
  if (url.includes('settings.html')) return 'dispositivos';
  return null;
}
let viewSerial = 0;
class TracedBaseWindow extends BaseWindow {
  constructor(options) {
    mark('janela-criando');
    super(options);
    mark('janela-criada');
  }
  on(name, listener) {
    if (name === 'resize') {
      const wrapped = (...args) => {
        const started = process.hrtime.bigint();
        try { return listener(...args); } finally {
          const ms = Number(process.hrtime.bigint() - started) / 1e6;
          result.counters.resizeEvents++;
          result.counters.resizeHandlerMs += ms;
          result.counters.resizeHandlerMax = Math.max(result.counters.resizeHandlerMax, ms);
        }
      };
      return super.on(name, wrapped);
    }
    return super.on(name, listener);
  }
}
const originalShow = BaseWindow.prototype.show;
BaseWindow.prototype.show = function show() {
  if (!result.marks.some((entry) => entry.name === 'janela-show')) mark('janela-show');
  return originalShow.call(this);
};
class TracedWebContentsView extends WebContentsView {
  constructor(options) {
    const id = `v${++viewSerial}`;
    super(options);
    const record = { id, createdMs: sinceLaunch(), events: {} };
    viewKinds.set(this, record);
    const contents = this.webContents;
    if (PROBE) {
      try {
        contents.debugger.attach('1.3');
        contents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: OPEN_PROBE }).catch((error) => { record.probeError = String(error); });
      } catch (error) { record.probeError = String(error); }
    }
    const once = (name) => { if (record.events[name] === undefined) record.events[name] = sinceLaunch(); };
    const originalLoad = contents.loadURL.bind(contents);
    contents.loadURL = (url, opts) => {
      const kind = kindOf(url);
      if (kind && !record.kind) { record.kind = kind; result.views[kind] = record; }
      once(`loadURL:${kind}`);
      return originalLoad(url, opts);
    };
    contents.on('did-start-navigation', (details) => { if (details?.isMainFrame) once(`nav-start:${kindOf(details.url)}`); });
    contents.on('did-navigate', (_e, url) => once(`did-navigate:${kindOf(url)}`));
    contents.on('dom-ready', () => { once(`dom-ready:${kindOf(contents.getURL())}`); try { record.pid = contents.getOSProcessId(); } catch { /* fechando */ } });
    contents.on('did-finish-load', () => once(`did-finish-load:${kindOf(contents.getURL())}`));
    contents.on('destroyed', () => once('destroyed'));
    contents.on('render-process-gone', (_e, d) => once(`gone:${d?.reason}`));
  }
}
const originalSetBounds = View.prototype.setBounds;
View.prototype.setBounds = function setBounds(bounds) {
  result.counters.setBoundsCalls++;
  const kind = viewKinds.get(this)?.kind ?? 'outra';
  result.counters.setBounds[kind] = (result.counters.setBounds[kind] ?? 0) + 1;
  return originalSetBounds.call(this, bounds);
};
const originalSetVisible = View.prototype.setVisible;
View.prototype.setVisible = function setVisible(visible) {
  result.counters.setVisible++;
  return originalSetVisible.call(this, visible);
};
const tracedElectron = new Proxy(electron, {
  get(target, key) {
    if (key === 'BaseWindow') return TracedBaseWindow;
    if (key === 'WebContentsView') return TracedWebContentsView;
    return Reflect.get(target, key);
  },
});

// Nada da bancada chega a tela ou a area de transferencia do dono.
electron.dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
electron.clipboard.writeText = () => {};
// Uma falha de inicio do main.cjs abre showErrorBox (modal nativo): registra e encerra em vez de travar.
electron.dialog.showErrorBox = (title, content) => { result.errorBox = { title, content }; };
process.on('unhandledRejection', (error) => { (result.rejections ??= []).push(String(error && error.stack || error)); });

// ---- painel local (cenarios redimensionar/memoria): mesma origem so dentro desta sessao ----
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.txt': 'text/plain' };
app.on('ready', () => {
  mark('ready');
  if (TRACE && SCENARIO !== 'redimensionar') {
    contentTracing.startRecording({ included_categories: env('TRACE_CATS', '') ? env('TRACE_CATS').split(',') : ['devtools.timeline', 'disabled-by-default-devtools.timeline',
      'disabled-by-default-devtools.timeline.frame', 'v8', 'disabled-by-default-v8.compile', 'blink', 'cc', 'viz',
      'gpu', 'benchmark', 'loading', 'navigation', 'toplevel', 'ServiceWorker'], excluded_categories: ['*'] })
      .then(() => mark('trace-on')).catch((error) => { result.traceError = String(error); });
  }
  if (env('NETLOG', '0') === '1') {
    const ses = session.fromPartition('persist:mawall');
    result.netlog = { requests: 0, fromCache: 0, bytes: 0, byType: {}, statuses: {}, sw: [], swConsole: [] };
    ses.webRequest.onCompleted((details) => {
      const n = result.netlog; n.requests++; if (details.fromCache) n.fromCache++;
      n.byType[details.resourceType] = (n.byType[details.resourceType] ?? 0) + 1;
      n.statuses[details.statusCode] = (n.statuses[details.statusCode] ?? 0) + 1;
      if (details.statusCode >= 400 && n.sw.length < 40) n.sw.push({ t: sinceLaunch(), url: details.url, status: details.statusCode });
    });
    ses.webRequest.onErrorOccurred((details) => { if (result.netlog.sw.length < 60) result.netlog.sw.push({ t: sinceLaunch(), url: details.url, error: details.error }); });
    try {
      ses.serviceWorkers.on('console-message', (_e, d) => { if (result.netlog.swConsole.length < 40) result.netlog.swConsole.push({ t: sinceLaunch(), level: d.level, message: String(d.message).slice(0, 400) }); });
      ses.serviceWorkers.on('registration-completed', (_e, d) => result.netlog.swConsole.push({ t: sinceLaunch(), registration: d.scope }));
      ses.serviceWorkers.on('running-status-changed', (d) => result.netlog.swConsole.push({ t: sinceLaunch(), status: d.runningStatus }));
    } catch (error) { result.netlog.swError = String(error); }
  }
  if (SOURCE !== 'local') return;
  const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
    .replace('<head>', '<head><script src="/__lisura-fixture.js"></script>');
  session.fromPartition('persist:mawall').protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (url.origin !== ORIGIN) { result.network.blocked++; return new Response('', { status: 404 }); }
    result.network.served++;
    if (url.pathname === '/__lisura-fixture.js') return new Response(FIXTURE, { headers: { 'content-type': TYPES['.js'] } });
    // Sem service worker: ele pre-carregaria ~500 arquivos dentro das janelas de medida.
    if (env('ALLOW_SW', '0') !== '1' && (url.pathname === '/sw.js' || url.pathname === '/registerSW.js')) return new Response('', { status: 404 });
    const file = path.join(DIST, decodeURIComponent(url.pathname));
    if (file.startsWith(DIST + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      return new Response(fs.readFileSync(file), { headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store' } });
    }
    return new Response(indexHtml, { headers: { 'content-type': TYPES['.html'], 'cache-control': 'no-store' } });
  });
});

function loadMain() {
  const source = fs.readFileSync(MAIN, 'utf8');
  const fn = vm.runInThisContext(`(function (exports, require, module, __filename, __dirname, process) {${source}\n})`,
    { filename: MAIN });
  const fakeProcess = PLATFORM === process.platform ? process : new Proxy(process, {
    get(target, key) {
      if (key === 'platform') return PLATFORM;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const realRequire = Module.createRequire(MAIN);
  const tracedRequire = (id) => (id === 'electron' ? tracedElectron : realRequire(id));
  tracedRequire.resolve = realRequire.resolve;
  const mod = { exports: {} };
  mark('main-avaliando');
  fn.call(mod.exports, mod.exports, tracedRequire, mod, MAIN, path.dirname(MAIN), fakeProcess);
  mark('main-avaliado');
  result.switches = { disableFeatures: app.commandLine.getSwitchValue('disable-features'), enableFeatures: app.commandLine.getSwitchValue('enable-features') };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs, everyMs = 50) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) { if (await predicate()) return true; await sleep(everyMs); }
  return false;
}
const byKind = (kind) => webContents.getAllWebContents().find((contents) => {
  try { return kindOf(contents.getURL()) === kind; } catch { return false; }
});
const panel = () => byKind('painel');
const js = (contents, code, timeoutMs = 15000) => Promise.race([contents.executeJavaScript(code),
  sleep(timeoutMs).then(() => ({ timeout: true }))]).catch((error) => ({ error: String(error) }));

// CPU por processo (cumulativeCPUUsage, segundos de CPU) em "% de um nucleo".
function labelMap() {
  const labels = new Map([[process.pid, 'principal']]);
  for (const contents of webContents.getAllWebContents()) {
    try { labels.set(contents.getOSProcessId(), kindOf(contents.getURL()) ?? (contents.getURL() || 'vazio')); } catch { /* fechando */ }
  }
  return labels;
}
async function cpu(ms) {
  const first = app.getAppMetrics();
  const started = Date.now();
  await sleep(ms);
  return cpuBetween(first, app.getAppMetrics(), (Date.now() - started) / 1000);
}
function cpuBetween(first, second, elapsed) {
  const labels = labelMap();
  const before = new Map(first.map((m) => [m.pid, m]));
  const byRole = {};
  for (const m of second) {
    const p = before.get(m.pid);
    if (!p) continue;
    const role = m.type === 'Tab' ? (labels.get(m.pid) || 'tab') : (m.type === 'Utility' ? `Utility:${m.serviceName ?? m.name}` : m.type);
    const value = ((m.cpu.cumulativeCPUUsage - p.cpu.cumulativeCPUUsage) / elapsed) * 100;
    byRole[role] = Math.round(((byRole[role] || 0) + value) * 100) / 100;
  }
  const total = Math.round(Object.values(byRole).reduce((a, b) => a + b, 0) * 100) / 100;
  return { seconds: Math.round(elapsed * 10) / 10, total, byRole };
}
function processes() {
  const labels = labelMap();
  return app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type,
    label: m.type === 'Tab' ? (labels.get(m.pid) || 'tab-sem-view') : (m.serviceName ?? m.name ?? m.type),
    workingSetMB: Math.round((m.memory.workingSetSize / 1024) * 10) / 10,
    peakMB: Math.round((m.memory.peakWorkingSetSize / 1024) * 10) / 10,
    privateMB: m.memory.privateBytes ? Math.round((m.memory.privateBytes / 1024) * 10) / 10 : null,
    sandboxed: m.sandboxed }));
}
function dirSize(dir) {
  let bytes = 0; let files = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { const sub = dirSize(full); bytes += sub.bytes; files += sub.files; }
      else { try { bytes += fs.statSync(full).size; files++; } catch { /* sumiu */ } }
    }
  } catch { /* nao existe */ }
  return { bytes, files };
}
function cacheDirs() {
  const base = path.join(USERDATA, 'Partitions', 'mawall');
  const out = {};
  for (const name of ['Cache', 'Code Cache', 'Service Worker']) out[name] = dirSize(path.join(base, name));
  return out;
}

const PAGE_FACTS = `(async () => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const paints = Object.fromEntries(performance.getEntriesByType('paint').map((e) => [e.name, Math.round(e.startTime)]));
  const observed = (type) => new Promise((resolve) => {
    const list = [];
    try {
      const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) list.push(e); });
      po.observe({ type, buffered: true });
      setTimeout(() => { po.disconnect(); resolve(list); }, 60);
    } catch { resolve(list); }
  });
  const lcpList = await observed('largest-contentful-paint');
  const lcp = lcpList.at(-1);
  const longtasks = await observed('longtask');
  const res = performance.getEntriesByType('resource');
  const code = res.filter((r) => /\\.(?:js|css|mjs)$/.test(new URL(r.name).pathname));
  let sw = null;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    sw = { controlled: Boolean(navigator.serviceWorker?.controller), active: Boolean(reg?.active), installing: Boolean(reg?.installing),
      waiting: Boolean(reg?.waiting) };
  } catch (e) { sw = { error: String(e) }; }
  return { timeOrigin: performance.timeOrigin, path: location.pathname,
    nav: { responseStart: Math.round(nav.responseStart), responseEnd: Math.round(nav.responseEnd),
      domInteractive: Math.round(nav.domInteractive), dcl: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd), transferSize: nav.transferSize, deliveryType: nav.deliveryType ?? null,
      workerStart: Math.round(nav.workerStart || 0) },
    paints, lcp: lcp ? { t: Math.round(lcp.startTime), size: lcp.size,
      el: lcp.element ? (lcp.element.tagName + '.' + String(lcp.element.className || '')).slice(0, 80) : null } : null,
    longtasks: { count: longtasks.length, totalMs: Math.round(longtasks.reduce((a, e) => a + e.duration, 0)),
      maxMs: Math.round(Math.max(0, ...longtasks.map((e) => e.duration))) },
    code: { count: code.length, transferBytes: code.reduce((a, r) => a + (r.transferSize || 0), 0),
      decodedBytes: code.reduce((a, r) => a + (r.decodedBodySize || 0), 0),
      fromHttpCache: code.filter((r) => r.transferSize === 0 && r.decodedBodySize > 0 && !(r.workerStart > 0)).length,
      viaServiceWorker: code.filter((r) => r.workerStart > 0).length,
      lastResponseEnd: Math.round(Math.max(0, ...code.map((r) => r.responseEnd))) },
    sw, open: globalThis.__lisuraOpen ?? null };
})()`;

async function factsOf(contents) {
  const facts = await js(contents, PAGE_FACTS);
  if (!facts || facts.error || facts.timeout) return facts;
  const abs = (t) => (Number.isFinite(t) ? sinceLaunch(facts.timeOrigin + t) : null);
  facts.sinceLaunch = { navStart: sinceLaunch(facts.timeOrigin), responseStart: abs(facts.nav.responseStart),
    domInteractive: abs(facts.nav.domInteractive), dcl: abs(facts.nav.dcl), load: abs(facts.nav.load),
    fp: abs(facts.paints['first-paint']), fcp: abs(facts.paints['first-contentful-paint']), lcp: abs(facts.lcp?.t),
    lastCode: abs(facts.code.lastResponseEnd), firstRaf: abs(facts.open?.firstRaf), root: abs(facts.open?.root),
    rootFrame: abs(facts.open?.rootFrame), meaningful: abs(facts.open?.meaningful), meaningfulFrame: abs(facts.open?.meaningfulFrame) };
  return facts;
}

// ---- rastro: cache de codigo do V8, layouts e quadros ----
async function stopTrace() {
  if (!TRACE) return null;
  try {
    const file = await contentTracing.stopRecording(TRACE_OUT);
    return file;
  } catch (error) { result.traceError = String(error); return null; }
}

// ---- cenarios ----
async function abertura() {
  await waitFor(() => Boolean(panel()) && !panel().isLoading(), 60000, 20);
  mark('painel-ocioso');
  await sleep(SETTLE_MS);
  const contents = panel();
  result.panel = contents ? await factsOf(contents) : null;
  const bar = byKind('barra');
  result.bar = bar ? await factsOf(bar) : null;
  if (env('EVAL', '')) result.eval = contents ? await js(contents, env('EVAL'), 30000) : null;
  if (env('HOLD_MS', '')) {
    result.processesBeforeHold = processes();
    result.swProcessBeforeHold = (() => { try { const r = session.fromPartition('persist:mawall').serviceWorkers.getAllRunning(); return { panelProcessId: panel()?.getProcessId(), running: Object.values(r).map((w) => w.renderProcessId) }; } catch (e) { return String(e); } })();
    result.holdCpu = await cpu(Number(env('HOLD_MS')));
  }
  if (env('IDLE_CPU_MS', '')) result.idleCpu = await cpu(Number(env('IDLE_CPU_MS')));
  if (env('CHECK_SETTINGS', '0') === '1' && contents) {
    // Abre Dispositivos pelo proprio painel (mawallDesktop.printing.openSettings) e confere a pagina.
    const opened = Date.now();
    result.settingsCheck = { call: await js(contents, 'window.mawallDesktop ? window.mawallDesktop.printing.openSettings().then(() => "ok", (e) => String(e)) : "sem ponte"') };
    await waitFor(() => Boolean(byKind('dispositivos')) && !byKind('dispositivos').isLoading(), 15000, 50);
    const settings = byKind('dispositivos');
    if (settings) {
      result.settingsCheck.openMs = Date.now() - opened;
      result.settingsCheck.pid = settings.getOSProcessId();
      result.settingsCheck.barPid = byKind('barra')?.getOSProcessId();
      result.settingsCheck.bridge = await js(settings, 'typeof window.mawallDevices + "/" + typeof window.mawallChrome');
      result.settingsCheck.barBridge = await js(byKind('barra'), 'typeof window.mawallChrome + "/" + typeof window.mawallDevices');
      result.settingsCheck.text = await js(settings, 'document.body.innerText.slice(0, 80)');
      result.settingsCheck.processes = processes().map((p) => p.type + ':' + p.label);
    }
  }
  if (SW_WAIT_MS > 0 && contents) {
    const started = Date.now();
    const cpuStart = app.getAppMetrics();
    const done = await waitFor(async () => {
      const state = await js(contents, `navigator.serviceWorker.getRegistration().then((r) => Boolean(r && r.active && !r.installing))`);
      return state === true;
    }, SW_WAIT_MS, 500);
    const cpuEnd = app.getAppMetrics();
    const waitedS = (Date.now() - started) / 1000;
    const byRole = cpuBetween(cpuStart, cpuEnd, waitedS);
    result.serviceWorker = { installed: done, waitedMs: Date.now() - started, cpuSeconds: Math.round(byRole.total * waitedS) / 100, cpuPercentByRole: byRole,
      caches: await js(contents, `caches.keys().then(async (keys) => Promise.all(keys.map(async (k) => [k, (await (await caches.open(k)).keys()).length])))`) };
  }
  result.processes = processes();
  const swInfo = () => {
    try {
      const running = session.fromPartition('persist:mawall').serviceWorkers.getAllRunning();
      return { panelProcessId: panel()?.getProcessId(), running: Object.values(running).map((w) => ({ scope: w.scope, renderProcessId: w.renderProcessId })) };
    } catch (error) { return { error: String(error) }; }
  };
  result.swProcess = swInfo();
  result.cacheDirs = cacheDirs();
  result.traceFile = await stopTrace();
}

const FRAME_RECORDER = `(() => {
  const rec = { raf: [], loaf: [], resize: 0, ro: 0, started: performance.now() };
  globalThis.__lisura = rec;
  const tick = (t) => { if (rec.stop) return; rec.raf.push(t); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  addEventListener('resize', () => { rec.resize++; });
  try { new ResizeObserver(() => { rec.ro++; }).observe(document.documentElement); } catch {}
  try {
    rec.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) rec.loaf.push({ start: e.startTime, duration: e.duration,
      renderStart: e.renderStart, styleAndLayoutStart: e.styleAndLayoutStart, blocking: e.blockingDuration,
      scripts: (e.scripts || []).map((x) => ({ invoker: String(x.invoker).slice(0, 80), src: String(x.sourceURL || '').split('/').pop().slice(0, 60), fn: String(x.sourceFunctionName || '').slice(0, 40), dur: x.duration, layout: x.forcedStyleAndLayoutDuration })) }); });
    rec.po.observe({ type: 'long-animation-frame' });
  } catch {}
  return performance.now();
})()`;
const FRAME_COLLECT = (from, to) => `(() => {
  const rec = globalThis.__lisura; rec.stop = true; try { rec.po.disconnect(); } catch {}
  const raf = rec.raf.filter((t) => t >= ${from} && t <= ${to});
  const gaps = []; for (let i = 1; i < raf.length; i++) gaps.push(raf[i] - raf[i - 1]);
  const sorted = [...gaps].sort((a, b) => a - b);
  const q = (p) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] * 10) / 10 : null;
  const loaf = rec.loaf.filter((e) => e.start + e.duration >= ${from} && e.start <= ${to});
  const layoutMs = loaf.map((e) => e.start + e.duration - (e.styleAndLayoutStart || e.start + e.duration));
  return { windowMs: Math.round(${to} - ${from}), frames: raf.length, fps: Math.round(raf.length / ((${to} - ${from}) / 1000)),
    gapP50: q(0.5), gapP95: q(0.95), gapMax: q(1), over17: gaps.filter((g) => g > 17.5).length, over33: gaps.filter((g) => g > 34).length,
    over50: gaps.filter((g) => g > 50).length, resizeEvents: rec.resize, resizeObserver: rec.ro,
    loaf: { count: loaf.length, totalMs: Math.round(loaf.reduce((a, e) => a + e.duration, 0)),
      maxMs: Math.round(Math.max(0, ...loaf.map((e) => e.duration))),
      styleLayoutMaxMs: Math.round(Math.max(0, ...layoutMs)),
      scripts: Object.entries(loaf.flatMap((e) => e.scripts || []).reduce((acc, x) => { const k = x.invoker + ' | ' + x.src + ' | ' + x.fn;
        acc[k] = acc[k] || { n: 0, ms: 0, forcedLayoutMs: 0 }; acc[k].n++; acc[k].ms += x.dur; acc[k].forcedLayoutMs += x.layout || 0; return acc; }, {}))
        .sort((a, b) => b[1].ms - a[1].ms).slice(0, 8).map(([k, v]) => ({ k, n: v.n, ms: Math.round(v.ms), forcedLayoutMs: Math.round(v.forcedLayoutMs) })) } };
})()`;

async function front(win) {
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.setAlwaysOnTop(true); win.moveTop(); win.focus();
  await sleep(800);
}
async function go(win, route, ready) {
  await front(win);
  const loaded = new Promise((resolve) => panel().once('did-finish-load', resolve));
  panel().loadURL(`${ORIGIN}${route}`);
  await Promise.race([loaded, sleep(20000)]);
  const ok = await waitFor(async () => (await js(panel(), `Boolean(document.querySelector(${JSON.stringify(ready)}))`)) === true, 20000, 100);
  mark(`rota-${route}`, { ready: ok });
  return ok;
}
const READY = { '/app/floor': '.salon-page', '/app/orders': '.orders-center', '/app': '#ros-overview-title' };

async function scriptedResize(win, label) {
  const start = win.getBounds();
  const from = await js(panel(), FRAME_RECORDER);
  const counters0 = JSON.parse(JSON.stringify(result.counters));
  await sleep(300);
  const t0 = await js(panel(), 'performance.now()');
  const ticks = [];
  const began = Date.now();
  const total = RESIZE_MS * 2;
  // 1440 -> 1100 em RESIZE_MS e de volta; um setBounds da janela a cada TICK ms (o que o macOS faz
  // a cada movimento do mouse no redimensionamento ao vivo).
  await new Promise((resolve) => {
    const step = () => {
      const elapsed = Date.now() - began;
      const phase = Math.min(1, elapsed / total);
      const width = Math.round(phase < 0.5 ? 1440 - 340 * (phase * 2) : 1100 + 340 * ((phase - 0.5) * 2));
      win.setBounds({ x: start.x, y: start.y, width, height: start.height });
      ticks.push(elapsed);
      if (phase >= 1) { resolve(); return; }
      setTimeout(step, TICK_MS);
    };
    step();
  });
  const t1 = await js(panel(), 'performance.now()');
  await sleep(400);
  const frames = await js(panel(), FRAME_COLLECT(t0, t1 + 100));
  const delta = {};
  for (const key of ['setBoundsCalls', 'setVisible', 'resizeEvents', 'resizeHandlerMs']) delta[key] = Math.round((result.counters[key] - counters0[key]) * 100) / 100;
  delta.setBounds = Object.fromEntries(Object.entries(result.counters.setBounds).map(([k, v]) => [k, v - (counters0.setBounds[k] ?? 0)]));
  const gaps = []; for (let i = 1; i < ticks.length; i++) gaps.push(ticks[i] - ticks[i - 1]);
  const final = { window: win.getContentBounds(), panel: viewBounds('painel'), bar: viewBounds('barra') };
  return { label, ticks: ticks.length, tickMeanMs: Math.round((gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length)) * 10) / 10,
    tickMaxMs: Math.max(0, ...gaps), durationMs: ticks.at(-1), frames, shell: delta, final, startPerf: from };
}
function viewBounds(kind) {
  for (const [view, record] of viewKinds) if (record.kind === kind) { try { return view.getBounds(); } catch { return null; } }
  return null;
}

async function redimensionar() {
  await waitFor(() => Boolean(panel()) && !panel().isLoading(), 60000, 50);
  const win = BaseWindow.getAllWindows()[0];
  result.screenReady = await go(win, SCREEN, READY[SCREEN] ?? 'body');
  await sleep(SETTLE_MS);
  await front(win);
  const contents = panel();
  if (THROTTLE > 1) {
    contents.debugger.attach('1.3');
    await contents.debugger.sendCommand('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  }
  result.idleBefore = await js(contents, `new Promise((r) => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); })`);
  result.resize = [];
  if (TRACE) {
    await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline',
      'disabled-by-default-devtools.timeline.frame', 'blink', 'cc', 'viz', 'gpu', 'benchmark', 'toplevel', 'v8'], excluded_categories: ['*'] });
    mark('trace-on');
  }
  for (let i = 0; i < Number(env('REPEATS', '3')); i++) {
    result.resize.push(await scriptedResize(win, `rodada-${i + 1}`));
    await sleep(800);
  }
  result.traceFile = await stopTrace();
  result.processes = processes();
}

async function memoria() {
  await waitFor(() => Boolean(panel()) && !panel().isLoading(), 60000, 50);
  const win = BaseWindow.getAllWindows()[0];
  const tour = (env('TOUR', 'app/orders,app/floor,app/orders')).split(',').map((s) => `/${s}`);
  result.memory = { samples: [] };
  const started = Date.now();
  let i = 0;
  await go(win, tour[0], READY[tour[0]] ?? 'body');
  win.setAlwaysOnTop(false);
  result.memory.samples.push({ t: 0, processes: processes() });
  while (Date.now() - started < MEMORY_MS) {
    await sleep(Math.min(60000, MEMORY_MS - (Date.now() - started)));
    if (Date.now() - started < MEMORY_MS - 5000) {
      i++;
      const route = tour[i % tour.length];
      await go(win, route, READY[route] ?? 'body');
      win.setAlwaysOnTop(false);
    }
    result.memory.samples.push({ t: Math.round((Date.now() - started) / 1000), processes: processes() });
  }
  try {
    const contents = panel();
    contents.debugger.attach('1.3');
    result.memory.panelHeap = await contents.debugger.sendCommand('Runtime.getHeapUsage');
    contents.debugger.detach();
  } catch (error) { result.memory.panelHeapError = String(error); }
  result.memory.mainProcess = await process.getProcessMemoryInfo().catch(() => null);
  result.memory.cpuIdle = await cpu(20000);
  result.processes = processes();
  // Janela fechada (bandeja/Dock) por HIDE_MS: o que a pagina oculta devolve.
  const hideMs = Number(env('HIDE_MS', '0'));
  if (hideMs > 0) {
    win.close();
    await sleep(hideMs);
    result.memory.hidden = { seconds: Math.round(hideMs / 1000), visible: win.isVisible(), processes: processes(), cpu: await cpu(20000) };
  }
}

function save() {
  mark('fim');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
}
const watchdog = setTimeout(() => { result.error = 'watchdog'; save(); app.exit(3); }, Math.max(4 * 60 * 1000, MEMORY_MS + 4 * 60 * 1000));
loadMain();
const scenarios = { abertura, redimensionar, memoria };
app.whenReady().then(() => scenarios[SCENARIO]()).then(() => { save(); clearTimeout(watchdog); app.exit(0); })
  .catch((error) => { result.error = String((error && error.stack) || error); save(); app.exit(2); });
