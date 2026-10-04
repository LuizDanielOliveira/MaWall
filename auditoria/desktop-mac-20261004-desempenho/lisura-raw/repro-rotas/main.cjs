'use strict';
// Troca de tela do painel com o cache de codigo do V8: o painel construido (dist) e as fixtures do
// gate, servidos por HTTP em 127.0.0.1 (nada vai a rede), com o service worker do painel de verdade
// (instala e pre-carrega os scripts, como no app instalado). Electron 44, particao persistente.
// ROTAS_MODE=install: abre e espera o service worker ativo. ROTAS_MODE=rotas: abre /app/overview e
// visita as telas pelo roteador do painel (pushState + popstate), medindo cada troca.
// ROTAS_STREAMING=off desliga o streaming de scripts do Chromium (o que o Mac passa a fazer).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { app, BaseWindow, WebContentsView } = require('electron');

const DIST = process.env.ROTAS_DIST;
const FIXTURE = fs.readFileSync(process.env.ROTAS_FIXTURE, 'utf8');
const OUT = process.env.ROTAS_OUT;
const MODE = process.env.ROTAS_MODE || 'rotas';
app.setPath('userData', process.env.ROTAS_USERDATA);
app.enableSandbox();
app.commandLine.appendSwitch('disable-features',
  ['CalculateNativeWinOcclusion', ...(process.env.ROTAS_STREAMING === 'off' ? ['ScriptStreaming'] : [])].join(','));

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json' };
const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  .replace('<head>', '<head><script src="/__fixture.js"></script>');
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__fixture.js') {
    res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-cache' });
    res.end(FIXTURE);
    return;
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io')) {
    res.writeHead(503, { 'cache-control': 'no-store' });
    res.end('{}');
    return;
  }
  const file = path.join(DIST, decodeURIComponent(url.pathname));
  const isFile = file.startsWith(DIST) && fs.existsSync(file) && fs.statSync(file).isFile();
  if (!isFile || file.endsWith('index.html')) {
    res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
    res.end(indexHtml);
    return;
  }
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.end(fs.readFileSync(file));
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ROUTES = [['/app/orders', '.orders-center'], ['/app/floor', '.salon-page'], ['/app/kitchen', '.kds-page-stack .kds-controlbar'],
  ['/app/cash', '.cash-center'], ['/app/menu', 'section.mw'], ['/app/inventory', '.inventory-center'],
  ['/app/reservations', '.rsv-page'], ['/app/orders', '.orders-center'], ['/app/floor', '.salon-page']];

function go(route, selector) {
  return `new Promise((resolve) => {
    const loaf = []; let po;
    try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) loaf.push(e.duration); }); po.observe({ type: 'long-animation-frame' }); } catch {}
    const scripts = () => performance.getEntriesByType('resource').filter((r) => /\\.js$/.test(r.name)).length;
    const scriptsBefore = scripts();
    const t0 = performance.now();
    history.pushState({}, '', ${JSON.stringify(route)});
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    const check = () => {
      if (document.querySelector(${JSON.stringify(selector)})) {
        const ready = performance.now();
        requestAnimationFrame(() => requestAnimationFrame((frame) => {
          setTimeout(() => {
            try { po.disconnect(); } catch {}
            resolve({ route: ${JSON.stringify(route)}, readyMs: Math.round(ready - t0), frameMs: Math.round(frame - t0),
              loafMs: Math.round(loaf.reduce((a, b) => a + b, 0)), loafMax: Math.round(Math.max(0, ...loaf)),
              newScripts: scripts() - scriptsBefore });
          }, 50);
        }));
        return;
      }
      if (performance.now() - t0 > 15000) { resolve({ route: ${JSON.stringify(route)}, timeout: true }); return; }
      setTimeout(check, 5);
    };
    check();
  })`;
}

app.whenReady().then(async () => {
  await new Promise((resolve) => server.listen(47920, '127.0.0.1', resolve));
  const win = new BaseWindow({ x: 80, y: 40, width: 1440, height: 900, show: true, backgroundColor: '#f3efe7' });
  const view = new WebContentsView({ webPreferences: { partition: 'persist:rotas', sandbox: true, contextIsolation: true,
    backgroundThrottling: false } });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 40, width: 1440, height: 860 });
  win.setAlwaysOnTop(true);
  const result = { mode: MODE, streaming: process.env.ROTAS_STREAMING || 'on' };
  const js = (code) => view.webContents.executeJavaScript(code);
  const until = async (code, ms) => {
    const started = Date.now();
    while (Date.now() - started < ms) { if (await js(code)) return Date.now() - started; await sleep(25); }
    return null;
  };
  const t0 = Date.now();
  await view.webContents.loadURL('http://127.0.0.1:47920/app/overview');
  result.loadMs = Date.now() - t0;
  const overview = await until(`Boolean(document.querySelector('#ros-overview-title'))`, 20000);
  result.overviewReadyMs = overview === null ? null : overview + result.loadMs;
  result.sw = await js(`navigator.serviceWorker.getRegistration().then((r) => ({ active: Boolean(r && r.active), controlled: Boolean(navigator.serviceWorker.controller) }))`);
  if (MODE === 'install') {
    result.installedMs = await until(`navigator.serviceWorker.getRegistration().then((r) => Boolean(r && r.active && !r.installing))`, 120000);
    result.caches = await js(`caches.keys().then(async (k) => Promise.all(k.map(async (n) => [n, (await (await caches.open(n)).keys()).length])))`);
  } else {
    await sleep(2500);
    result.routes = [];
    for (const [route, selector] of ROUTES) {
      result.routes.push(await js(go(route, selector)));
      await sleep(1200);
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
  app.exit(0);
});
