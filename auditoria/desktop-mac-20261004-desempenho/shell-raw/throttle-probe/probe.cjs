'use strict';
// Como o Electron 44 trata setBackgroundThrottling ao alternar com a janela escondida/minimizada.
const { app, BaseWindow, WebContentsView } = require('electron');
const fs = require('node:fs');
app.setPath('userData', process.env.PROBE_USERDATA);
// Mesmo ambiente da bancada: sem oclusão nativa do Windows (janela atrás de outra não vira oculta).
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGE = 'data:text/html,' + encodeURIComponent('<!doctype html><title>p</title><body style="background:#171719"><div id=d style="width:80px;height:80px;background:#ff6b4a;animation:s 1s linear infinite"></div><style>@keyframes s{to{transform:rotate(360deg)}}</style>');
const PROBE = `new Promise((resolve) => { let n = 0, stop = false; const t = () => { if (stop) return; n++; requestAnimationFrame(t); };
  requestAnimationFrame(t); const v = document.visibilityState;
  setTimeout(() => { stop = true; resolve({ visibility: v, after: document.visibilityState, raf: Math.round(n / 2) }); }, 2000); })`;
const out = [];
async function step(name, view, win) {
  await sleep(700);
  const r = await view.webContents.executeJavaScript(PROBE);
  out.push({ name, throttling: view.webContents.getBackgroundThrottling(), windowVisible: win.isVisible(), minimized: win.isMinimized(), ...r });
}
app.whenReady().then(async () => {
  const win = new BaseWindow({ width: 900, height: 600, show: false });
  const view = new WebContentsView({ webPreferences: { backgroundThrottling: process.env.PROBE_START === 'true', sandbox: true } });
  win.contentView.addChildView(view); view.setBounds({ x: 0, y: 0, width: 900, height: 600 });
  await view.webContents.loadURL(PAGE);
  win.setAlwaysOnTop(true);
  win.show(); await step('shown', view, win);
  win.hide(); await step('hidden', view, win);
  view.webContents.setBackgroundThrottling(true); await step('hidden+set(true)', view, win);
  if (process.env.PROBE_NUDGE === '1') { view.setVisible(false); view.setVisible(true); await step('hidden+set(true)+nudge', view, win); }
  win.show(); await step('shown(true)', view, win);
  win.hide(); await step('hidden(true)', view, win);
  view.webContents.setBackgroundThrottling(false); await step('hidden+set(false)', view, win);
  win.show(); view.webContents.setBackgroundThrottling(true); await step('shown(true)-2', view, win);
  win.minimize(); await sleep(800); await step('minimized(true)', view, win);
  view.webContents.setBackgroundThrottling(false); await step('minimized+set(false)', view, win);
  view.webContents.setBackgroundThrottling(true); await step('minimized+set(true)', view, win);
  win.restore(); await step('restored(true)', view, win);
  fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
