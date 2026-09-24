'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');

async function boot(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-main-test-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const windows = []; const sessions = new Map(); const ipc = new Map(); const external = [];
  let menu;
  const app = new EventEmitter();
  Object.assign(app, { enableSandbox() {}, setAppUserModelId() {}, requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), getPath: () => temporary, getVersion: () => 'test', quit() {} });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super(); this.options = options; windows.push(this);
      this.webContents = new EventEmitter(); this.webContents.mainFrame = { url: '' };
      this.webContents.getURL = () => this.webContents.mainFrame.url;
      this.webContents.setWindowOpenHandler = (handler) => { this.open = handler; };
      this.webContents.getPrintersAsync = async () => [];
    }
    loadURL(url) { this.webContents.mainFrame.url = url; return Promise.resolve(); }
    isDestroyed() { return false; }
    show() {} setMenu() {} focus() {}
  }
  const electron = { app, BrowserWindow, Menu: { buildFromTemplate: (value) => value, setApplicationMenu: (value) => { menu = value; } },
    dialog: { showMessageBox: async () => ({ response: 0 }), showErrorBox: (...args) => { throw new Error(args.join(' ')); } },
    ipcMain: { handle: (name, handler) => ipc.set(name, handler) }, protocol: { registerSchemesAsPrivileged() {} },
    shell: { openExternal: async (url) => external.push(url) }, session: { fromPartition: (name) => {
      if (!sessions.has(name)) {
        const ses = new EventEmitter();
        ses.setPermissionRequestHandler = (fn) => { ses.permission = fn; };
        ses.setPermissionCheckHandler = (fn) => { ses.check = fn; };
        ses.setDevicePermissionHandler = (fn) => { ses.device = fn; };
        ses.protocol = { handle: (_scheme, fn) => { ses.serve = fn; } };
        sessions.set(name, ses);
      }
      return sessions.get(name);
    } } };
  const filename = path.join(__dirname, '../src/main.cjs');
  const nativeRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    require: (name) => name === 'electron' ? electron : nativeRequire(name), __dirname: path.dirname(filename),
    process: { platform: 'win32', env: {} }, URL, Response,
  }, { filename });
  await new Promise((resolve) => setImmediate(resolve));
  return { windows, sessions, ipc, external, menu };
}

test('client boots fixed origin with secure window and safe payment-frame navigation', async (t) => {
  const { windows } = await boot(t); const main = windows[0];
  assert.equal(main.webContents.getURL(), 'https://restaurant-os.up.railway.app/');
  for (const name of ['sandbox', 'contextIsolation', 'webSecurity']) assert.equal(main.options.webPreferences[name], true);
  for (const name of ['nodeIntegration', 'nodeIntegrationInSubFrames', 'webviewTag']) assert.equal(main.options.webPreferences[name], false);
  let prevented = false;
  const event = (url, isMainFrame) => ({ url, isMainFrame, preventDefault() { prevented = true; } });
  main.webContents.emit('will-frame-navigate', event('https://payment.example.test/3ds', false));
  assert.equal(prevented, false);
  main.webContents.emit('will-frame-navigate', event('file:///C:/secret', false));
  assert.equal(prevented, true);
  prevented = false;
  main.webContents.emit('will-redirect', event('https://evil.test/', true));
  assert.equal(prevented, true);
  assert.equal(main.open({ url: 'javascript:alert(1)' }).action, 'deny');
  const approved = main.open({ url: 'https://restaurant-os.up.railway.app/reports' });
  assert.equal(approved.action, 'allow');
  approved.createWindow({ webPreferences: { nodeIntegration: true, preload: 'evil.cjs' } });
  assert.equal(windows[1].options.webPreferences.nodeIntegration, false);
  assert.equal(windows[1].options.webPreferences.preload, undefined);
});

test('trusted document downloads retain SaveDialog; executable and untrusted downloads denied', async (t) => {
  const { windows, sessions } = await boot(t); const main = windows[0];
  const ses = sessions.get('persist:mawall');
  let prevented = false; let saveOptions;
  const event = { preventDefault() { prevented = true; } };
  const item = (filename) => ({ getFilename: () => filename,
    getURLChain: () => ['blob:https://restaurant-os.up.railway.app/id'], setSaveDialogOptions: (value) => { saveOptions = value; } });
  ses.emit('will-download', event, item('report.csv'), main.webContents);
  assert.equal(prevented, false); assert.equal(saveOptions.buttonLabel, 'Salvar');
  ses.emit('will-download', event, item('report.exe'), main.webContents);
  assert.equal(prevented, true);
  prevented = false;
  ses.emit('will-download', event, item('report.csv'), { getURL: () => 'https://evil.test' });
  assert.equal(prevented, true);
});

test('local protocol serves only fixed packaged UI with CSP and no arbitrary paths', async (t) => {
  const { sessions } = await boot(t);
  const serve = sessions.get('persist:mawall-local').serve;
  const response = await serve({ method: 'GET', url: 'mawall-local://desktop/settings.html' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await response.text(), /Dispositivos/);
  for (const url of ['mawall-local://evil/settings.html', 'mawall-local://desktop/main.cjs', 'mawall-local://desktop/settings.html?secret']) {
    assert.equal((await serve({ method: 'GET', url })).status, 404);
  }
});
