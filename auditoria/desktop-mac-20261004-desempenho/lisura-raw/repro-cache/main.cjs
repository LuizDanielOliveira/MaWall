'use strict';
// Reproducao minima: o cache de codigo do V8 e reutilizado entre aberturas para os modulos do
// painel servidos por HTTP com cache imutavel? Servidor local em 127.0.0.1 (nada vai a rede),
// Electron 44, particao persistente, sandbox, como o painel do MaWall.
// Variaveis: REPRO_DIST, REPRO_USERDATA, REPRO_OUT, REPRO_OPTS (JSON de webPreferences extra),
// REPRO_CLASSIC=1 serve uma pagina com script classico grande em vez do painel.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { app, BaseWindow, WebContentsView, contentTracing } = require('electron');
const DIST = process.env.REPRO_DIST;
app.setPath('userData', process.env.REPRO_USERDATA);
app.enableSandbox();
if (process.env.REPRO_DISABLE) app.commandLine.appendSwitch('disable-features', process.env.REPRO_DISABLE);
if (process.env.REPRO_JSFLAGS) app.commandLine.appendSwitch('js-flags', process.env.REPRO_JSFLAGS);
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) { res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end('{}'); return; }
  if (url.pathname === '/sw.js' || url.pathname === '/registerSW.js') { res.writeHead(404); res.end(); return; }
  // REPRO_CLASSIC=mod / modpre: pagina com modulo grande que importa outro, sem/com modulepreload.
  if ((process.env.REPRO_CLASSIC === 'mod' || process.env.REPRO_CLASSIC === 'modpre') && url.pathname === '/') {
    res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
    res.end('<!doctype html>' + (process.env.REPRO_CLASSIC === 'modpre' ? '<link rel="modulepreload" href="/m/b.js">' : '') +
      '<script type="module" src="/m/a.js"></script><p>ok</p>'); return;
  }
  if (url.pathname === '/m/a.js' || url.pathname === '/m/b.js') {
    res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'public, max-age=31536000, immutable' });
    const body = 'export function f' + url.pathname[3] + '(){' + 'var a=1;'.repeat(20000) + 'return a;}';
    res.end(url.pathname === '/m/a.js' ? "import { fb } from './b.js';\n" + body + '\nfa(); fb();' : body); return;
  }
  if (process.env.REPRO_CLASSIC === '1' && url.pathname === '/') {
    res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
    res.end('<!doctype html><script src="/assets/big-classic.js"></script><p>ok</p>'); return;
  }
  if (url.pathname === '/assets/big-classic.js') {
    const big = fs.readFileSync(path.join(DIST, 'assets', fs.readdirSync(path.join(DIST, 'assets')).find((f) => f.startsWith('web-') && f.endsWith('.js'))), 'utf8');
    res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'public, max-age=31536000, immutable' });
    res.end(`(function(){ ${big.replace(/^import.*$/gm, '').replace(/^export .*$/gm, '')} })();`.slice(0, 0) + 'window.__x=' + JSON.stringify(big.length) + ';' + 'function f(){' + 'var a=1;'.repeat(20000) + '}f();'); return;
  }
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(DIST, 'index.html');
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', etag: `"${fs.statSync(file).size}"` });
  res.end(fs.readFileSync(file));
});
app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'v8'], excluded_categories: ['*'] });
  const win = new BaseWindow({ width: 1200, height: 800, show: true });
  const view = new WebContentsView({ webPreferences: { partition: 'persist:repro', sandbox: true, contextIsolation: true,
    ...JSON.parse(process.env.REPRO_OPTS || '{}') } });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
  // Porta fixa por perfil: a origem precisa ser a mesma entre aberturas (cache e por origem).
  const fixed = Number(process.env.REPRO_PORT || port);
  if (fixed !== port) { server.close(); await new Promise((r) => server.listen(fixed, '127.0.0.1', r)); }
  await view.webContents.loadURL(`http://127.0.0.1:${fixed}/`);
  await new Promise((r) => setTimeout(r, 4000));
  if (process.env.REPRO_EVAL) fs.writeFileSync(process.env.REPRO_OUT + '.eval.json', JSON.stringify(await view.webContents.executeJavaScript(process.env.REPRO_EVAL).catch((e) => String(e))));
  await contentTracing.stopRecording(process.env.REPRO_OUT);
  app.exit(0);
});
