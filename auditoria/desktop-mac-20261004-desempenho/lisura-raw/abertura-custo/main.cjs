'use strict';
// Quanto custa a tela de abertura (boot.html) enquanto o painel carrega? Abre so a abertura, com o
// mesmo protocolo local e o mesmo theme.css do app, e mede CPU por processo em 8 s (2 nucleos pelo
// launch.ps1 do repro-rotas). CUSTO_CSS troca boot.css por outra folha (variante a comparar).
const fs = require('node:fs');
const path = require('node:path');
const { app, BaseWindow, WebContentsView, protocol, session } = require('electron');

const DESKTOP = process.env.CUSTO_DESKTOP;
const { themeCss } = require(path.join(DESKTOP, 'src', 'chrome.cjs'));
const UI = path.join(DESKTOP, 'src', 'ui');
protocol.registerSchemesAsPrivileged([{ scheme: 'mawall-local', privileges: { standard: true, secure: true } }]);
app.setPath('userData', process.env.CUSTO_USERDATA);
app.enableSandbox();
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
if (process.env.CUSTO_DSF) app.commandLine.appendSwitch('force-device-scale-factor', process.env.CUSTO_DSF);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:custo');
  ses.protocol.handle('mawall-local', async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/theme.css') return new Response(themeCss('light', 'darwin'), { headers: { 'content-type': 'text/css' } });
    if (pathname === '/boot.css' && process.env.CUSTO_CSS) {
      return new Response(fs.readFileSync(process.env.CUSTO_CSS), { headers: { 'content-type': 'text/css' } });
    }
    const file = path.join(UI, pathname);
    const type = pathname.endsWith('.css') ? 'text/css' : pathname.endsWith('.woff2') ? 'font/woff2' : 'text/html; charset=utf-8';
    return new Response(fs.readFileSync(file), { headers: { 'content-type': type } });
  });
  const win = new BaseWindow({ x: 80, y: 40, width: 1440, height: 900, show: true, backgroundColor: '#f3efe7' });
  const view = new WebContentsView({ webPreferences: { partition: 'persist:custo', sandbox: true, contextIsolation: true } });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 40, width: 1440, height: 860 });
  win.setAlwaysOnTop(true);
  await view.webContents.loadURL('mawall-local://desktop/boot.html');
  await sleep(1500);
  const first = app.getAppMetrics();
  const started = Date.now();
  await sleep(8000);
  const second = app.getAppMetrics();
  const elapsed = (Date.now() - started) / 1000;
  const before = new Map(first.map((m) => [m.pid, m]));
  const pid = view.webContents.getOSProcessId();
  const byRole = {};
  for (const m of second) {
    const p = before.get(m.pid);
    if (!p) continue;
    const role = m.pid === pid ? 'abertura' : m.type;
    byRole[role] = Math.round((((m.cpu.cumulativeCPUUsage - p.cpu.cumulativeCPUUsage) / elapsed) * 100) * 10) / 10;
  }
  const frames = await view.webContents.executeJavaScript(`new Promise((r) => { let n = 0; const s = performance.now();
    const f = () => { n++; if (performance.now() - s < 2000) requestAnimationFrame(f); else r(Math.round(n / 2)); }; requestAnimationFrame(f); })`);
  fs.writeFileSync(process.env.CUSTO_OUT, JSON.stringify({ css: process.env.CUSTO_CSS || 'boot.css', byRole, framesPerSecond: frames }, null, 1));
  app.exit(0);
});
