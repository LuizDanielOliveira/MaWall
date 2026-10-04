'use strict';
// Bancada do integrador (04/10/2026): o shell do MaWall com o PAINEL DE VERDADE.
// Electron 44 real, main.cjs real (antes = HEAD ff3bbbf9, depois = arvore de trabalho), e o
// painel apps/web construido desta arvore, servido na MESMA origem da producao so dentro desta
// sessao (protocol.handle), com as fixtures do gate check-web-browser-quality. Nada vai a rede:
// qualquer outro host recebe 404. O Mac e emulado so dentro do main.cjs (process.platform).
// Diferenca de proposito para a bancada do agente do desktop: la o painel era uma pagina de
// teste e a impressao automatica era simulada com um Event('change') sintetico; aqui o clique
// e no interruptor de verdade da tela de Pedidos e a consulta contada e a da propria tela
// (/api/orders/auto-print-candidates), pelo registro de requisicoes da fixture do gate.
const T0 = Date.now();
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const electron = require('electron');
const { app, BaseWindow, webContents, session } = electron;

const MAIN = process.env.PROVA_MAIN;
const PLATFORM = process.env.PROVA_PLATFORM || process.platform;
const DIST = path.resolve(process.env.PROVA_DIST);
const OUT = process.env.PROVA_OUT;
const USERDATA = process.env.PROVA_USERDATA;
const MODE = process.env.PROVA_MODE || 'full';
const WINDOW_MS = Number(process.env.PROVA_WINDOW_MS || 20000);
// Sem a barra inicial no ambiente: o Git Bash converteria "/app/floor" num caminho do Windows.
const SCREEN = `/${(process.env.PROVA_SCREEN || 'app/floor').replace(/^.*?(app\/)/, '$1')}`;
const FIXTURE = fs.readFileSync(process.env.PROVA_FIXTURE, 'utf8');
const ORIGIN = 'https://restaurant-os.up.railway.app';

// Igual para antes e depois: sem o calculo de oclusao nativa do Windows, uma janela visivel atras
// de outra (ou com o monitor apagado) nao vira "oculta" no meio da medida.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
fs.mkdirSync(USERDATA, { recursive: true });
app.setPath('userData', USERDATA);
fs.writeFileSync(path.join(USERDATA, 'window-state.json'), JSON.stringify({ version: 1,
  bounds: { x: 80, y: 40, width: 1440, height: 900 }, maximized: false, theme: 'light',
  trayNoticeShown: true, rosettaNoticeShown: true }));

const result = { platformEmulated: PLATFORM, main: MAIN, mode: MODE, screen: SCREEN, electron: process.versions.electron,
  marks: [], phases: {}, network: { served: 0, blocked: 0, blockedHosts: {} } };
const mark = (name, extra = {}) => result.marks.push({ t: Date.now() - T0, name, ...extra });

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.txt': 'text/plain' };
const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  .replace('<head>', '<head><script src="/__prova-fixture.js"></script>');

app.on('ready', () => {
  session.fromPartition('persist:mawall').protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (url.origin !== ORIGIN) {
      result.network.blocked++;
      result.network.blockedHosts[url.hostname] = (result.network.blockedHosts[url.hostname] || 0) + 1;
      return new Response('', { status: 404 });
    }
    result.network.served++;
    if (url.pathname === '/__prova-fixture.js') return new Response(FIXTURE, { headers: { 'content-type': TYPES['.js'] } });
    // Sem service worker (ele pre-carregaria ~500 arquivos dentro das janelas de medida).
    if (url.pathname === '/sw.js' || url.pathname === '/registerSW.js') return new Response('', { status: 404 });
    const file = path.join(DIST, decodeURIComponent(url.pathname));
    if (file.startsWith(DIST + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      return new Response(fs.readFileSync(file), { headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store' } });
    }
    return new Response(indexHtml, { headers: { 'content-type': TYPES['.html'], 'cache-control': 'no-store' } });
  });
});

// Nada da bancada chega a tela ou a area de transferencia do dono.
electron.dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
electron.clipboard.writeText = () => {};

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
  const mod = { exports: {} };
  fn.call(mod.exports, mod.exports, Module.createRequire(MAIN), mod, MAIN, path.dirname(MAIN), fakeProcess);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) { if (await predicate()) return true; await sleep(100); }
  return false;
}
const panel = () => webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(ORIGIN));
const js = (code, timeoutMs = 10000) => Promise.race([panel().executeJavaScript(code), sleep(timeoutMs).then(() => ({ timeout: true }))]);

// CPU por processo (cumulativeCPUUsage, segundos de CPU) em "% de um nucleo".
async function cpu(ms) {
  const first = app.getAppMetrics();
  const started = Date.now();
  await sleep(ms);
  const second = app.getAppMetrics();
  const elapsed = (Date.now() - started) / 1000;
  const roles = new Map();
  for (const contents of webContents.getAllWebContents()) {
    try {
      const url = contents.getURL();
      roles.set(contents.getOSProcessId(), url.startsWith(ORIGIN) ? 'painel' : url.includes('titlebar') ? 'barra' : url || 'vazio');
    } catch { /* fechando */ }
  }
  const before = new Map(first.map((m) => [m.pid, m]));
  const byRole = {};
  for (const m of second) {
    const p = before.get(m.pid);
    if (!p) continue;
    const role = m.type === 'Tab' ? (roles.get(m.pid) || 'tab') : m.type;
    const value = ((m.cpu.cumulativeCPUUsage - p.cpu.cumulativeCPUUsage) / elapsed) * 100;
    byRole[role] = Math.round(((byRole[role] || 0) + value) * 100) / 100;
  }
  const total = Math.round(Object.values(byRole).reduce((a, b) => a + b, 0) * 100) / 100;
  return { seconds: Math.round(elapsed * 10) / 10, total, byRole };
}

const PROBE = `new Promise((resolve) => {
  let frames = 0; let stop = false;
  const tick = () => { if (stop) return; frames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const running = document.getAnimations().filter((a) => a.playState === 'running');
  const info = { path: location.pathname, visibility: document.visibilityState,
    runningAnimations: running.length,
    infinite: running.filter((a) => { try { return a.effect.getComputedTiming().iterations === Infinity; } catch { return false; } }).length };
  setTimeout(() => { stop = true; resolve({ ...info, rafPerSecond: Math.round(frames / 3) }); }, 3000);
})`;
const REQUESTS = `(() => { const c = globalThis.__provaCounts;
  return c ? { total: c.api, autoPrint: c.autoPrint, orders: c.orders } : { total: NaN, autoPrint: NaN, orders: NaN }; })()`;

async function measure(name, win) {
  const phase = { window: { visible: win.isVisible(), minimized: win.isMinimized() } };
  phase.probe = await js(PROBE);
  const r0 = await js(REQUESTS);
  phase.cpu = await cpu(WINDOW_MS);
  const r1 = await js(REQUESTS);
  phase.requests = { total: r1.total - r0.total, autoPrint: r1.autoPrint - r0.autoPrint, orders: r1.orders - r0.orders,
    seconds: phase.cpu.seconds };
  try { phase.backgroundThrottling = panel().getBackgroundThrottling(); } catch { phase.backgroundThrottling = null; }
  result.phases[name] = phase;
  mark(`measured-${name}`);
}

async function front(win) {
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.setAlwaysOnTop(true); win.moveTop(); win.focus();
  await sleep(1500);
}

async function go(win, route, ready) {
  await front(win);
  const loaded = new Promise((resolve) => panel().once('did-finish-load', resolve));
  panel().loadURL(`${ORIGIN}${route}`);
  await Promise.race([loaded, sleep(20000)]);
  const ok = await waitFor(async () => (await js(`Boolean(document.querySelector(${JSON.stringify(ready)}))`)) === true, 20000);
  mark(`route-${route}`, { ready: ok });
  return ok;
}

async function run() {
  await app.whenReady();
  mark('app-ready');
  await waitFor(() => Boolean(panel()) && !panel().isLoading(), 60000);
  mark('first-panel-idle');
  try { result.throttlingAfterFirstLoad = panel().getBackgroundThrottling(); } catch { result.throttlingAfterFirstLoad = null; }
  const win = BaseWindow.getAllWindows()[0];
  if (MODE === 'startup') return;

  // 1) Tela parada, janela na frente.
  result.screenReady = await go(win, SCREEN, SCREEN === '/app/floor' ? '.salon-page' : '#ros-overview-title');
  await sleep(6000);
  await front(win);
  await measure('visivel', win);

  // 2) Fechar pelo X: Windows esconde na bandeja; o Mac emulado, no Dock (mesmo caminho do botao vermelho).
  win.close();
  await sleep(3000);
  await measure('escondida', win);

  // 3) Pedidos com o interruptor de verdade LIGADO, janela escondida.
  result.ordersReady = await go(win, '/app/orders', '.orders-center');
  await sleep(2000);
  result.autoPrint = await js(`(() => { const el = document.querySelector('.orders-autoprint input[type=checkbox]');
    if (!el) return { found: false };
    const was = el.checked; if (!was) el.click();
    return { found: true, was, now: el.checked, stored: localStorage.getItem('mawall.orders.channel-auto-print') }; })()`);
  await sleep(1500);
  try { result.autoPrint.throttlingAfterOn = panel().getBackgroundThrottling(); } catch { /* fechando */ }
  win.close();
  await sleep(2000);
  await measure('escondida-pedidos-impressao-ligada', win);

  // 4) Mesmo lugar com o interruptor DESLIGADO.
  await front(win);
  result.autoPrint.off = await js(`(() => { const el = document.querySelector('.orders-autoprint input[type=checkbox]');
    if (!el) return { found: false }; if (el.checked) el.click();
    return { found: true, now: el.checked, stored: localStorage.getItem('mawall.orders.channel-auto-print') }; })()`);
  await sleep(1500);
  try { result.autoPrint.throttlingAfterOff = panel().getBackgroundThrottling(); } catch { /* fechando */ }
  win.close();
  await sleep(2000);
  await measure('escondida-pedidos-impressao-desligada', win);

  // 5) Minimizada (pedidos, desligada): so o estado da pagina.
  await front(win);
  win.setAlwaysOnTop(false);
  win.minimize();
  await sleep(2500);
  result.minimized = { probe: await js(PROBE), window: { minimized: win.isMinimized() } };
  win.restore();
}

function save() {
  result.marks.push({ t: Date.now() - T0, name: 'end' });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
}
const watchdog = setTimeout(() => { result.error = 'watchdog'; save(); app.exit(3); }, 8 * 60 * 1000);
app.on('ready', () => mark('ready-event'));
app.on('web-contents-created', (_event, contents) => {
  if (result.firstContentsMs === undefined) result.firstContentsMs = Date.now() - T0;
  contents.on('did-start-navigation', (details) => {
    const url = details?.url ?? '';
    if (url.startsWith(ORIGIN) && result.panelNavStartMs === undefined) result.panelNavStartMs = Date.now() - T0;
  });
  contents.on('dom-ready', () => {
    if (contents.getURL().startsWith(ORIGIN) && result.panelDomReadyMs === undefined) result.panelDomReadyMs = Date.now() - T0;
  });
  contents.on('did-finish-load', () => {
    const url = contents.getURL();
    if (url.startsWith(ORIGIN) && result.firstPanelLoadMs === undefined) result.firstPanelLoadMs = Date.now() - T0;
  });
});
loadMain();
run().then(() => { save(); clearTimeout(watchdog); app.exit(0); })
  .catch((error) => { result.error = String((error && error.stack) || error); save(); app.exit(2); });
