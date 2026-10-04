'use strict';
// Bancada de medição do shell do MaWall Desktop (Electron real, no Windows).
// Carrega o main.cjs indicado por MAWALL_PERF_MAIN, com process.platform emulado (MAWALL_PERF_PLATFORM)
// somente DENTRO do main.cjs (o Electron continua vendo win32), e mede:
//  - linha do tempo da abertura;
//  - CPU por processo (app.getAppMetrics) com a janela visível e escondida;
//  - o que o painel faz escondido (visibilityState, rAF/s, animações);
//  - tempestade de resize: eventos, setBounds, IPC da barra e CPU do processo principal.
const t0 = Date.now();
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const electron = require('electron');
const { app, BaseWindow, View, webContents, session } = electron;

const MAIN = process.env.MAWALL_PERF_MAIN;
const PLATFORM = process.env.MAWALL_PERF_PLATFORM || process.platform;
const OUT = process.env.MAWALL_PERF_OUT;
const USERDATA = process.env.MAWALL_PERF_USERDATA;
const SCENARIO = process.env.MAWALL_PERF_SCENARIO || 'full';
const IDLE_MS = Number(process.env.MAWALL_PERF_IDLE_MS || 60000);
const LABEL = process.env.MAWALL_PERF_LABEL || 'run';
// Painel de teste no lugar da produção (mesma origem, servido localmente pela bancada): uma página fixa
// com o custo da tela de entrada do painel e uma consulta por segundo que respeita a página oculta.
const FIXTURE = process.env.MAWALL_PERF_FIXTURE === '1';
const polls = { count: 0 };

fs.mkdirSync(USERDATA, { recursive: true });
// Ambiente de medição: sem o cálculo de oclusão nativa do Windows, a janela visível não vira "oculta"
// por estar atrás de outra janela ou com a tela bloqueada/monitor desligado (aconteceu na rodada 1).
// Esconder e minimizar continuam sendo informados pelo sistema. Vale igual para antes e depois.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// Linha de base do próprio shell: o servidor "não responde" (porta fechada local), o painel vira a
// página indisponível, sem nada do painel animando. Nenhuma requisição sai para a produção.
if (SCENARIO === 'offline') app.commandLine.appendSwitch('host-rules', 'MAP restaurant-os.up.railway.app 127.0.0.1:9');
if (FIXTURE) {
  const page = fs.readFileSync(path.join(__dirname, 'fixture.html'));
  // 'ready' roda antes do whenReady().then(start) do main.cjs: o painel já nasce no painel de teste.
  app.on('ready', () => {
    session.fromPartition('persist:mawall').protocol.handle('https', async (request) => {
      const url = new URL(request.url);
      if (url.hostname !== 'restaurant-os.up.railway.app') return new Response('bloqueado', { status: 403 });
      if (url.pathname === '/__poll') {
        polls.count++;
        return new Response('{}', { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      }
      return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    });
  });
}
app.setPath('userData', USERDATA);
// Sem o aviso do primeiro fechar (notificação do sistema) durante a bancada.
const stateFile = path.join(USERDATA, 'window-state.json');
if (!fs.existsSync(stateFile)) {
  fs.writeFileSync(stateFile, JSON.stringify({ version: 1, bounds: { x: 120, y: 60, width: 1440, height: 900 },
    maximized: false, theme: 'dark', trayNoticeShown: true }));
}

const result = { label: LABEL, platformEmulated: PLATFORM, scenario: SCENARIO, electron: process.versions.electron,
  chrome: process.versions.chrome, arch: process.arch, marks: [], counters: null, probes: {}, cpu: {}, resize: null };
const now = () => Date.now() - t0;
const mark = (name, extra = {}) => result.marks.push({ t: now(), name, ...extra });
mark('harness-start', { processUptimeMs: Math.round(process.uptime() * 1000) });

const counters = { setBounds: 0, setBoundsSame: 0, setVisible: 0, chromeStateSends: 0, resizeEvents: 0, moveEvents: 0 };
const lastBounds = new WeakMap();
const originalSetBounds = View.prototype.setBounds;
View.prototype.setBounds = function setBounds(bounds) {
  counters.setBounds++;
  const key = JSON.stringify(bounds);
  if (lastBounds.get(this) === key) counters.setBoundsSame++;
  lastBounds.set(this, key);
  return originalSetBounds.call(this, bounds);
};
const originalSetVisible = View.prototype.setVisible;
View.prototype.setVisible = function setVisible(visible) {
  counters.setVisible++;
  return originalSetVisible.call(this, visible);
};
const originalShow = BaseWindow.prototype.show;
BaseWindow.prototype.show = function show() {
  if (!result.marks.some((entry) => entry.name === 'window-show')) mark('window-show');
  return originalShow.call(this);
};

// Nada da bancada chega à área de transferência ou à tela do dono: o texto e os diálogos ficam aqui.
const captured = { clipboard: [], dialogs: [] };
electron.clipboard.writeText = (text) => { captured.clipboard.push(text); };
electron.dialog.showMessageBox = async (...args) => { captured.dialogs.push(args.at(-1)); return { response: 0, checkboxChecked: false }; };
const roles = new Map();
app.on('web-contents-created', (_event, contents) => {
  const send = contents.send;
  contents.send = function patchedSend(channel, ...args) {
    if (channel === 'mawall:chrome:state') counters.chromeStateSends++;
    return send.call(this, channel, ...args);
  };
  contents.on('did-start-loading', () => {
    const url = contents.getURL() || '(pending)';
    if (!roles.has(contents.id)) mark('contents-start-loading', { id: contents.id });
  });
  contents.on('dom-ready', () => mark('dom-ready', { id: contents.id, url: contents.getURL() }));
  contents.on('did-finish-load', () => {
    roles.set(contents.id, contents.getURL());
    mark('did-finish-load', { id: contents.id, url: contents.getURL() });
  });
  contents.on('destroyed', () => mark('contents-destroyed', { id: contents.id, url: roles.get(contents.id) }));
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
  const mod = { exports: {} };
  fn.call(mod.exports, mod.exports, Module.createRequire(MAIN), mod, MAIN, path.dirname(MAIN), fakeProcess);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function labelProcesses() {
  const byPid = new Map();
  for (const contents of webContents.getAllWebContents()) {
    try {
      const url = contents.getURL();
      const role = url.startsWith('https://') ? 'panel' : url.includes('titlebar') ? 'titlebar'
        : url.includes('boot') ? 'boot' : url.includes('unavailable') ? 'panel' : url || 'blank';
      byPid.set(contents.getOSProcessId(), role);
    } catch { /* destruído no meio */ }
  }
  return byPid;
}

/** CPU média de cada processo entre duas leituras (cumulativeCPUUsage em segundos de CPU). */
async function measureCpu(ms) {
  const first = app.getAppMetrics();
  const startedAt = Date.now();
  await sleep(ms);
  const second = app.getAppMetrics();
  const elapsed = (Date.now() - startedAt) / 1000;
  const labels = labelProcesses();
  const before = new Map(first.map((metric) => [metric.pid, metric]));
  const rows = second.map((metric) => {
    const previous = before.get(metric.pid);
    const cumulative = previous && Number.isFinite(metric.cpu.cumulativeCPUUsage) && Number.isFinite(previous.cpu.cumulativeCPUUsage)
      ? ((metric.cpu.cumulativeCPUUsage - previous.cpu.cumulativeCPUUsage) / elapsed) * 100 : null;
    return { pid: metric.pid, type: metric.type, role: labels.get(metric.pid) ?? metric.type,
      cpuPercentAvg: cumulative === null ? metric.cpu.percentCPUUsage : Math.round(cumulative * 100) / 100,
      percentCPUUsageLast: Math.round(metric.cpu.percentCPUUsage * 100) / 100,
      idleWakeupsPerSecond: metric.cpu.idleWakeupsPerSecond,
      workingSetMB: Math.round(metric.memory.workingSetSize / 1024), privateMB: metric.memory.privateBytes ? Math.round(metric.memory.privateBytes / 1024) : null };
  });
  const total = Math.round(rows.reduce((sum, row) => sum + (row.cpuPercentAvg || 0), 0) * 100) / 100;
  return { seconds: Math.round(elapsed * 10) / 10, totalCpuPercent: total, processes: rows };
}

const PROBE = (ms) => `new Promise((resolve) => {
  let frames = 0; let stop = false;
  const tick = () => { if (stop) return; frames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const all = document.getAnimations();
  const info = { url: location.href.slice(0, 60), visibility: document.visibilityState, hidden: document.hidden,
    animations: all.length, running: all.filter((a) => a.playState === 'running').length,
    infinite: all.filter((a) => a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming().iterations === Infinity).length };
  setTimeout(() => { stop = true; resolve({ ...info, rafPerSecond: Math.round(frames / ${ms / 1000}) }); }, ${ms});
})`;

let watchedWindow = null;
async function probe(name) {
  const out = {};
  if (watchedWindow) out.window = { visible: watchedWindow.isVisible(), minimized: watchedWindow.isMinimized(), focused: watchedWindow.isFocused() };
  for (const contents of webContents.getAllWebContents()) {
    const url = contents.getURL();
    const role = url.startsWith('https://') || url.includes('unavailable') ? 'panel' : url.includes('titlebar') ? 'titlebar' : url.includes('boot') ? 'boot' : url;
    try {
      out[role] = await Promise.race([contents.executeJavaScript(PROBE(3000)), sleep(8000).then(() => ({ timeout: true }))]);
    } catch (error) { out[role] = { error: String(error.message || error) }; }
  }
  out.webContentsAlive = webContents.getAllWebContents().map((contents) => contents.getURL().slice(0, 50));
  result.probes[name] = out;
}

async function resizeStorm(win) {
  const listenerResize = () => { counters.resizeEvents++; };
  win.on('resize', listenerResize);
  const startCounters = { ...counters };
  const startBounds = win.getBounds();
  const first = app.getAppMetrics();
  const startedAt = Date.now();
  let step = 0;
  await new Promise((resolve) => {
    const handle = setInterval(() => {
      step++;
      win.setBounds({ x: startBounds.x, y: startBounds.y, width: 1200 + Math.round(180 * Math.sin(step / 9)),
        height: 760 + Math.round(90 * Math.cos(step / 13)) });
      if (Date.now() - startedAt >= 3000) { clearInterval(handle); resolve(); }
    }, 8);
  });
  const stormMs = Date.now() - startedAt;
  await sleep(300);
  const second = app.getAppMetrics();
  const elapsed = (Date.now() - startedAt) / 1000;
  const browser = (list) => list.find((metric) => metric.type === 'Browser');
  const cpu = (metric) => metric?.cpu.cumulativeCPUUsage;
  win.off('resize', listenerResize);
  const delta = Object.fromEntries(Object.keys(counters).map((key) => [key, counters[key] - startCounters[key]]));
  win.setBounds(startBounds);
  const perType = {};
  const before = new Map(first.map((metric) => [metric.pid, metric]));
  for (const metric of second) {
    const previous = before.get(metric.pid);
    if (!previous) continue;
    perType[metric.type] = Math.round(((perType[metric.type] || 0) + ((cpu(metric) - cpu(previous)) / elapsed) * 100) * 100) / 100;
  }
  return { stormMs, setBoundsCallsOnWindow: step, ...delta,
    setBoundsPerResizeEvent: delta.resizeEvents ? Math.round((delta.setBounds / delta.resizeEvents) * 100) / 100 : null,
    chromeSendsPerSecond: Math.round((delta.chromeStateSends / (stormMs / 1000)) * 10) / 10,
    browserCpuPercent: Math.round(((cpu(browser(second)) - cpu(browser(first))) / elapsed) * 10000) / 100, cpuPercentByType: perType };
}

function save() {
  result.counters = counters;
  result.finishedAtMs = now();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
}

async function waitFor(predicate, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(50);
  }
  return false;
}

async function run() {
  await app.whenReady();
  mark('app-ready');
  const panelLoaded = () => result.marks.some((entry) => entry.name === 'did-finish-load' &&
    (entry.url.startsWith('https://') || entry.url.includes('unavailable')));
  await waitFor(panelLoaded, 60000);
  mark('panel-loaded-seen');
  await waitFor(() => !webContents.getAllWebContents().some((contents) => contents.getURL().includes('boot.html')), 10000);
  mark('boot-gone');
  const panelNow = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith('https://'));
  if (SCENARIO === 'offline') {
    const win = BaseWindow.getAllWindows()[0];
    win.setAlwaysOnTop(true); win.moveTop(); win.focus();
    await sleep(3000);
    await probe('visible');
    result.cpu.visible = await measureCpu(IDLE_MS);
    win.close();
    await sleep(3000);
    await probe('hidden');
    result.cpu.hidden = await measureCpu(IDLE_MS);
    return;
  }
  try {
    result.panelPaint = await panelNow.executeJavaScript(`(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const paints = Object.fromEntries(performance.getEntriesByType('paint').map((entry) => [entry.name, Math.round(entry.startTime)]));
      return { paints, domContentLoaded: nav && Math.round(nav.domContentLoadedEventEnd), load: nav && Math.round(nav.loadEventEnd),
        transferKB: nav && Math.round(nav.transferSize / 1024), resources: performance.getEntriesByType('resource').length };
    })()`);
  } catch (error) { result.panelPaint = { error: String(error) }; }
  if (SCENARIO === 'startup') {
    // Recarregar com a janela na frente: o painel já carregado, só a página de novo.
    await sleep(1500);
    const reloadStarted = Date.now();
    const loaded = new Promise((resolve) => panelNow.once('did-finish-load', resolve));
    panelNow.reload();
    await Promise.race([loaded, sleep(20000)]);
    result.reloadMs = Date.now() - reloadStarted;
    result.throttlingAfterLoad = panelNow.getBackgroundThrottling();
    return;
  }
  const win = BaseWindow.getAllWindows()[0];
  watchedWindow = win;
  // Registro do que acontece com a janela: na rodada 2 algo de fora a minimizou no meio da medição.
  result.windowEvents = [];
  for (const name of ['minimize', 'restore', 'hide', 'show', 'blur', 'focus']) win.on(name, () => result.windowEvents.push({ t: now(), name }));
  let phase = 'start';
  result.externalMinimize = [];
  win.on('minimize', () => setImmediate(() => {
    if (phase === 'visible' || phase === 'resize') { result.externalMinimize.push({ t: now(), phase }); win.restore(); win.moveTop(); }
  }));
  const front = async () => {
    if (win.isMinimized()) { result.externalMinimize.push({ t: now(), phase: `before-${phase}` }); win.restore(); }
    if (!win.isVisible()) win.show();
    win.setAlwaysOnTop(true); win.moveTop(); win.focus();
    await sleep(1500);
  };
  // Sempre na frente durante a medição: sem isso, uma janela aberta atrás de outra fica "ocluída"
  // e o Chromium nem desenha (aconteceu numa execução). Ocupa parte da tela, não cobre outras inteiras.
  win.setAlwaysOnTop(true);
  win.moveTop();
  win.focus();
  await sleep(8000);
  const phasePolls = (name, from) => { result.polls = result.polls || {}; result.polls[name] = polls.count - from; };
  result.scaleFactor = electron.screen.getPrimaryDisplay().scaleFactor;
  phase = 'visible';
  await front();
  await probe('visible');
  let from = polls.count;
  result.cpu.visible = await measureCpu(IDLE_MS);
  phasePolls('visible', from);
  phase = 'hidden';
  // Fechar pelo X: no Windows esconde na bandeja; no Mac emulado, o mesmo caminho do botão vermelho.
  win.close();
  mark('closed-to-hide');
  await sleep(4000);
  result.windowVisibleAfterClose = win.isVisible();
  await probe('hidden');
  from = polls.count;
  result.cpu.hidden = await measureCpu(IDLE_MS);
  phasePolls('hidden', from);
  win.show();
  win.focus();
  mark('shown-again');
  await sleep(3000);
  phase = 'resize';
  await front();
  await probe('shown-again');
  result.resize = await resizeStorm(win);
  phase = 'rest';
  await sleep(1500);
  await front();
  // Minimizar: com a redução ligada, a página fica oculta; sem ela, segue desenhando.
  win.minimize();
  await sleep(1000);
  from = polls.count;
  await sleep(1500);
  await probe('minimized');
  phasePolls('minimized', from);
  win.restore();
  win.focus();
  await sleep(2500);
  const throttling = () => { try { return panelNow.getBackgroundThrottling(); } catch { return null; } };
  result.autoPrint = { initialThrottling: throttling() };
  phase = 'visible';
  // Liga a impressão automática como o painel faz (chave do aparelho + evento change) na tela de Pedidos.
  await panelNow.executeJavaScript(`history.pushState({}, '', '/app/orders');
    localStorage.setItem('mawall.orders.channel-auto-print', '1'); window.dispatchEvent(new Event('change')); true`);
  // pushState não gera evento de navegação no processo principal; did-navigate-in-page sim.
  await sleep(800);
  result.autoPrint.afterOnThrottling = throttling();
  await front();
  phase = 'rest';
  win.close();
  await sleep(1000);
  from = polls.count;
  await sleep(2000);
  await probe('hidden-autoprint-on');
  phasePolls('hidden-autoprint-on', from);
  win.show(); win.focus();
  await sleep(2000);
  await panelNow.executeJavaScript(`localStorage.setItem('mawall.orders.channel-auto-print', '0'); window.dispatchEvent(new Event('change')); true`);
  await sleep(800);
  result.autoPrint.afterOffThrottling = throttling();
  await front();
  phase = 'rest';
  win.close();
  await sleep(1000);
  from = polls.count;
  await sleep(2000);
  await probe('hidden-autoprint-off');
  phasePolls('hidden-autoprint-off', from);
  win.show(); win.focus();
  await sleep(1500);
  await panelNow.executeJavaScript(`localStorage.removeItem('mawall.orders.channel-auto-print'); history.pushState({}, '', '/'); true`);
  // Diagnóstico de desempenho pelo menu do aplicativo (Mac emulado): o texto real, de ponta a ponta.
  const menu = electron.Menu.getApplicationMenu();
  const item = menu?.items.flatMap((entry) => entry.submenu?.items ?? []).find((entry) => entry.label === 'Diagnóstico de desempenho');
  if (item) {
    const startedAt = Date.now();
    item.click();
    await waitFor(() => captured.clipboard.length > 0, 15000);
    result.diagnostics = { ms: Date.now() - startedAt, text: captured.clipboard[0] ?? null,
      confirmation: captured.dialogs.find((options) => options.title === 'Diagnóstico de desempenho') ?? null };
  }
}

const watchdog = setTimeout(() => { result.error = 'watchdog'; save(); app.exit(3); }, 10 * 60 * 1000);
loadMain();
run().then(() => { save(); clearTimeout(watchdog); app.exit(0); })
  .catch((error) => { result.error = String(error && error.stack || error); save(); app.exit(2); });
