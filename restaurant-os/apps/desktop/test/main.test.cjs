'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { THEME_CSS, MAC_CSS } = require('../src/chrome.cjs');
const { isCupsQueueName } = require('../src/cups.cjs');

const APP_URL = 'https://restaurant-os.up.railway.app/';
const TITLEBAR_URL = 'mawall-local://desktop/titlebar.html';
const BOOT_URL = 'mawall-local://desktop/boot.html';
const SETTINGS_URL = 'mawall-local://desktop/settings.html';
const UNAVAILABLE_URL = 'mawall-local://desktop/unavailable.html';
const HARDENED_TRUE = ['sandbox', 'contextIsolation', 'webSecurity'];
const HARDENED_FALSE = ['nodeIntegration', 'nodeIntegrationInWorker', 'nodeIntegrationInSubFrames', 'webviewTag', 'allowRunningInsecureContent'];

let nextPid = 4000;
function makeContents() {
  const contents = new EventEmitter();
  Object.assign(contents, {
    mainFrame: { url: '' }, destroyed: false, sent: [], loads: [], zoom: 0, reloads: 0, focusCalls: 0, printers: [], closeCalls: [],
    throttling: true, throttlingCalls: [], isolatedScripts: [], pid: nextPid++,
    getURL: () => contents.mainFrame.url,
    getBackgroundThrottling: () => contents.throttling,
    setBackgroundThrottling: (allowed) => { contents.throttling = allowed; contents.throttlingCalls.push(allowed); },
    getOSProcessId: () => contents.pid,
    // The diagnostics probe runs in an isolated world; tests answer it like a panel would.
    executeJavaScriptInIsolatedWorld: async (worldId, scripts) => {
      contents.isolatedScripts.push([worldId, scripts]);
      if (contents.probeAnswer instanceof Error) throw contents.probeAnswer;
      return contents.probeAnswer ?? { visibility: 'visible', animations: 3, running: 2, infinite: 1, frames: 180,
        longTasks: 1, longTaskMs: 80, slowFrames: 2, worstFrameMs: 120 };
    },
    setWindowOpenHandler: (handler) => { contents.open = handler; },
    getPrintersAsync: async () => contents.printers,
    loadURL: (url) => {
      contents.loads.push(url);
      // Every committed navigation is a new document in a new top frame: the old page is gone.
      if (contents.failing?.(url)) {
        // Like Chromium: an error page commits at the failed address, then the failure is reported.
        contents.mainFrame = { url };
        contents.emit('did-fail-load', {}, -106, 'ERR_INTERNET_DISCONNECTED', url, true);
        return Promise.reject(new Error('ERR_INTERNET_DISCONNECTED'));
      }
      const finish = () => { contents.mainFrame = { url }; contents.emit('did-finish-load'); };
      if (contents.holding?.(url)) return new Promise((resolve) => { contents.release = () => { finish(); resolve(); }; });
      finish();
      return Promise.resolve();
    },
    isDestroyed: () => contents.destroyed,
    close: (options) => {
      contents.closeCalls.push(options);
      const destroy = () => {
        if (contents.destroyed) return;
        contents.destroyed = true;
        contents.emit('destroyed');
      };
      if (!options?.waitForBeforeUnload) { destroy(); return; }
      // beforeunload runs in the renderer; a page with pending changes asks to stay.
      setImmediate(() => {
        if (contents.hung) return;
        if (!contents.preventsUnload) { destroy(); return; }
        let allowed = false;
        contents.emit('will-prevent-unload', { preventDefault() { allowed = true; } });
        if (allowed) destroy();
      });
    },
    send: (channel, value) => { contents.sent.push([channel, value]); },
    getZoomLevel: () => contents.zoom,
    setZoomLevel: (level) => { contents.zoom = level; },
    setVisualZoomLevelLimits: async (minimum, maximum) => { contents.visualZoom = [minimum, maximum]; },
    reload: () => { contents.reloads++; },
    focus: () => { contents.focusCalls++; },
  });
  return contents;
}

async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
}

async function boot(t, options = {}) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-main-test-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  if (options.windowState) fs.writeFileSync(path.join(temporary, 'window-state.json'), JSON.stringify(options.windowState));
  if (options.devices) {
    fs.mkdirSync(path.join(temporary, 'devices'));
    fs.writeFileSync(path.join(temporary, 'devices', 'devices-v1.json'), JSON.stringify(options.devices));
  }
  const windows = []; const views = []; const sessions = new Map(); const ipc = new Map(); const external = [];
  const trays = []; const notifications = []; const popups = []; const dialogs = []; const responses = [...(options.responses ?? [])];
  const timers = [];
  // process.on of main.cjs (the quit guard) lands here, never on the test runner's own process.
  const processEvents = new EventEmitter();
  const menus = { application: 'unset' };
  // macOS: APIs that exist only on Windows are absent (calling one would crash the app at start),
  // and the ones that exist only on the Mac (app.dock, powerMonitor 'shutdown') are present.
  const platform = options.platform ?? 'win32';
  const mac = platform === 'darwin';
  // Every call is recorded too, because some of them sit inside a try/catch in main.cjs.
  const windowsOnlyCalls = [];
  const windowsOnly = (name) => () => { windowsOnlyCalls.push(name); throw new Error(`${name} does not exist on macOS`); };
  const app = new EventEmitter();
  Object.assign(app, { quitCalls: 0, isPackaged: true, tasks: null, userModelIds: [], switches: [],
    commandLine: { appendSwitch: (...args) => { app.switches.push(args); } },
    getAppMetrics: () => options.metrics?.() ?? [], getGPUFeatureStatus: () => ({ gpu_compositing: 'enabled' }),
    getGPUInfo: async () => ({ machineModelName: 'MacBookPro', machineModelVersion: '15.2',
      gpuDevice: [{ vendorId: 0x8086, deviceId: 0x3ea5, active: true }], auxAttributes: { glRenderer: 'Intel Iris Plus' } }),
    ...(options.rosetta === undefined ? {} : { runningUnderARM64Translation: options.rosetta }),
    enableSandbox() {}, setAppUserModelId(id) { app.userModelIds.push(id); }, requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), getPath: () => temporary, getVersion: () => 'test',
    setUserTasks: (tasks) => { app.tasks = tasks; return true; },
    quit() {
      app.quitCalls++;
      let prevented = false;
      app.emit('before-quit', { preventDefault() { prevented = true; } });
      if (prevented) return;
      for (const win of [...windows].reverse()) if (!win.destroyed && !win.close()) return;
      app.quitted = true;
    } });
  if (mac) {
    app.setAppUserModelId = windowsOnly('setAppUserModelId');
    app.setUserTasks = windowsOnly('setUserTasks');
    app.dock = { menu: null, badges: [], setMenu(menu) { app.dock.menu = menu; }, setBadge(text) { app.dock.badges.push(text); } };
  }
  const powerMonitor = new EventEmitter();
  class View extends EventEmitter {
    constructor() { super(); this.children = []; this.bounds = { x: 0, y: 0, width: 0, height: 0 }; this.visible = true; }
    addChildView(view) { this.children = [...this.children.filter((child) => child !== view), view]; }
    removeChildView(view) { this.children = this.children.filter((child) => child !== view); }
    setBounds(bounds) { this.bounds = { ...bounds }; this.boundsCalls = (this.boundsCalls ?? 0) + 1; }
    getBounds() { return { ...this.bounds }; }
    setVisible(visible) { this.visible = visible; this.visibleCalls = (this.visibleCalls ?? 0) + 1; }
    getVisible() { return this.visible; }
    setBackgroundColor(color) { this.background = color; }
  }
  class WebContentsView extends View {
    constructor(viewOptions) {
      super(); this.options = viewOptions; this.webContents = makeContents(); views.push(this);
      // Like Electron: the page starts with the throttling its preferences ask for.
      this.webContents.throttling = viewOptions.webPreferences?.backgroundThrottling !== false;
      // Like Electron 44 (measured in the real runtime, auditoria/.../erro-ao-sair.md): once its
      // WebContents is destroyed, the view answers webContents as undefined. Opt-in, because older
      // tests read the panel's contents through the view after quitting.
      if (options.realViewContents) {
        const contents = this.webContents;
        Object.defineProperty(this, 'webContents', { get: () => (contents.destroyed ? undefined : contents) });
      }
    }
  }
  class BaseWindow extends EventEmitter {
    constructor(windowOptions) {
      super(); this.options = windowOptions; windows.push(this);
      this.contentView = new View();
      Object.assign(this, { visible: false, destroyed: false, minimized: false, maximized: false, fullScreen: false,
        focused: false, overlays: [], overlayIcons: [], titles: [] });
      this.bounds = { x: windowOptions.x ?? 0, y: windowOptions.y ?? 0, width: windowOptions.width ?? 800, height: windowOptions.height ?? 600 };
    }
    getContentBounds() { return { ...this.bounds }; }
    getNormalBounds() { return { ...(this.normalBounds ?? this.bounds) }; }
    setTitleBarOverlay(overlay) { if (mac) windowsOnly('setTitleBarOverlay')(); this.overlays.push(overlay); }
    setBackgroundColor(color) { this.background = color; }
    setTitle(title) { this.titles.push(title); }
    setOverlayIcon(image, description) { if (mac) windowsOnly('setOverlayIcon')(); this.overlayIcons.push([image, description]); }
    hide() { this.visible = false; }
    show() { this.visible = true; this.emit('show'); }
    isVisible() { return this.visible; }
    isMinimized() { return this.minimized; }
    restore() { this.minimized = false; }
    focus() { this.focused = true; this.emit('focus'); }
    isFocused() { return this.focused; }
    isFullScreen() { return this.fullScreen; }
    setFullScreen(flag) { this.fullScreen = flag; this.emit(flag ? 'enter-full-screen' : 'leave-full-screen'); }
    isMaximized() { return this.maximized; }
    maximize() { this.maximized = true; this.visible = true; this.emit('maximize'); }
    isDestroyed() { return this.destroyed; }
    resize(width, height) { this.bounds = { ...this.bounds, width, height }; this.emit('resize'); }
    close() {
      let prevented = false;
      this.emit('close', { preventDefault() { prevented = true; } });
      if (prevented) return false;
      this.destroyed = true;
      this.emit('closed');
      if (windows.every((win) => win.destroyed)) app.emit('window-all-closed');
      return true;
    }
  }
  class BrowserWindow extends BaseWindow {
    constructor(windowOptions) { super(windowOptions); this.webContents = makeContents(); this.visible = windowOptions.show !== false; }
    loadURL(url) { return this.webContents.loadURL(url); }
    setMenu(menu) { if (mac) windowsOnly('setMenu')(); this.menu = menu; }
  }
  class Tray extends EventEmitter {
    constructor(image) {
      super();
      if (options.trayFails) throw new Error('Shell_NotifyIcon failed');
      this.image = image; this.balloons = []; trays.push(this);
    }
    setToolTip(tooltip) { this.tooltip = tooltip; }
    setContextMenu(menu) { this.menu = menu; }
    displayBalloon(balloon) { this.balloons.push(balloon); }
  }
  class Notification extends EventEmitter {
    static isSupported() { return options.notifications !== false; }
    constructor(notificationOptions) { super(); this.options = notificationOptions; }
    show() { notifications.push(this); }
  }
  const displays = options.displays ?? [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  const clipboard = { texts: [], writeText(text) { clipboard.texts.push(text); } };
  const preconnects = [];
  const electron = { app, BaseWindow, BrowserWindow, WebContentsView, Tray, Notification, clipboard,
    Menu: { buildFromTemplate: (template) => ({ template, popup: (popupOptions) => popups.push({ template, options: popupOptions }) }),
      setApplicationMenu: (value) => { menus.application = value; } },
    nativeImage: { createFromPath: (file) => ({ file, setTemplateImage(flag) { this.template = flag; } }) },
    powerMonitor,
    nativeTheme: { shouldUseDarkColors: options.dark !== false },
    screen: { getAllDisplays: () => displays, getPrimaryDisplay: () => displays[0],
      getDisplayMatching: () => ({ size: { width: 1440, height: 900 }, scaleFactor: 2, displayFrequency: 60, internal: true, ...displays[0] }) },
    dialog: { showMessageBox: async (...args) => { dialogs.push(args); return { response: responses.shift() ?? 0 }; },
      showMessageBoxSync: (...args) => { dialogs.push(args.length === 2 ? args : [undefined, args[0]]); return responses.shift() ?? 0; },
      showErrorBox: (...args) => { throw new Error(args.join(' ')); } },
    ipcMain: { handle: (name, handler) => ipc.set(name, handler) }, protocol: { registerSchemesAsPrivileged() {} },
    shell: { openExternal: async (url) => external.push(url) }, session: { fromPartition: (name) => {
      if (!sessions.has(name)) {
        const ses = new EventEmitter();
        ses.setPermissionRequestHandler = (fn) => { ses.permission = fn; };
        ses.setPermissionCheckHandler = (fn) => { ses.check = fn; };
        ses.setDevicePermissionHandler = (fn) => { ses.device = fn; };
        ses.protocol = { handle: (_scheme, fn) => { ses.serve = fn; } };
        ses.preconnect = (preconnectOptions) => preconnects.push([name, preconnectOptions]);
        sessions.set(name, ses);
      }
      return sessions.get(name);
    } } };
  const originalWebContentsView = WebContentsView;
  const heldViews = options.holdApp || options.onView ? class extends originalWebContentsView {
    constructor(viewOptions) {
      super(viewOptions);
      if (options.holdApp && viewOptions.webPreferences.partition === 'persist:mawall') options.holdApp(this.webContents);
      options.onView?.(this.webContents, viewOptions);
    }
  } : originalWebContentsView;
  electron.WebContentsView = heldViews;
  const filename = path.join(__dirname, '../src/main.cjs');
  const nativeRequire = createRequire(filename);
  // Each transport tags its submissions, so a test sees which one the platform chose.
  const spooler = options.submitRaw ? { createRawSubmitter: () => (request) => options.submitRaw({ ...request, transport: 'spooler' }),
    unpackedScriptPath: () => 'raw-print.ps1' } : null;
  const cups = options.submitRaw ? { createCupsSubmitter: () => (request) => options.submitRaw({ ...request, transport: 'lp' }),
    isCupsQueueName } : null;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    require: (name) => {
      if (name === 'electron') return electron;
      if (name === './spooler.cjs' && spooler) return spooler;
      if (name === './cups.cjs' && cups) return cups;
      return nativeRequire(name);
    },
    __dirname: path.dirname(filename),
    process: { on: (name, listener) => processEvents.on(name, listener),
      platform, ...(options.arch ? { arch: options.arch } : {}), env: {}, argv: options.argv ?? (mac ? ['/Applications/MaWall.app/Contents/MacOS/MaWall'] : ['C:\\MaWall\\MaWall.exe']),
      execPath: mac ? '/Applications/MaWall.app/Contents/MacOS/MaWall' : 'C:\\MaWall\\MaWall.exe' },
    URL, Response, setImmediate,
    // A test clock for the frame coalescer (Date.now inside main.cjs); the real one otherwise.
    ...(options.clock ? { Date: class extends Date { static now() { return options.clock.now; } } } : {}),
    setTimeout: (fn, ms, ...args) => { const handle = setTimeout(fn, ms, ...args); timers.push({ fn, ms, handle }); return handle; },
    clearTimeout: (handle) => { const timer = timers.find((entry) => entry.handle === handle); if (timer) timer.cleared = true; clearTimeout(handle); },
  }, { filename });
  await settle();
  const main = windows[0];
  const local = views.filter((view) => view.options.webPreferences.partition === 'persist:mawall-local');
  const appView = views.find((view) => view.options.webPreferences.partition === 'persist:mawall');
  const chromeView = local.find((view) => view.options.webPreferences.preload);
  const bootView = local.find((view) => !view.options.webPreferences.preload);
  const settingsWindow = () => windows.find((win) => win.options.title === 'Dispositivos — MaWall' && !win.destroyed);
  const lastState = () => plain([...chromeView.webContents.sent].reverse().find(([channel]) => channel === 'mawall:chrome:state')?.[1]);
  const stateFile = path.join(temporary, 'window-state.json');
  // Runs the newest pending timer of this duration now (for multi-second waits).
  const fire = (ms) => {
    const timer = [...timers].reverse().find((entry) => entry.ms === ms && !entry.cleared && !entry.fired);
    assert.ok(timer, `pending ${ms} ms timer`);
    timer.fired = true;
    clearTimeout(timer.handle);
    timer.fn();
  };
  return { app, windows, views, sessions, ipc, external, trays, notifications, popups, dialogs, responses, menus, fire, powerMonitor, windowsOnlyCalls,
    clipboard, preconnects, timers, processEvents,
    main, appView, chromeView, bootView, settingsWindow, lastState, stateFile, userData: temporary };
}

// Objects built inside the vm context have another realm's prototypes; compare their data.
function plain(value) { return value === undefined ? value : JSON.parse(JSON.stringify(value)); }
function eventFor(contents, frame = contents.mainFrame) { return { sender: contents, senderFrame: frame }; }

test('client boots fixed origin with secure window and safe payment-frame navigation', async (t) => {
  const { windows, appView } = await boot(t); const main = appView.webContents;
  assert.equal(main.getURL(), 'https://restaurant-os.up.railway.app/');
  for (const name of ['sandbox', 'contextIsolation', 'webSecurity']) assert.equal(appView.options.webPreferences[name], true);
  for (const name of ['nodeIntegration', 'nodeIntegrationInSubFrames', 'webviewTag']) assert.equal(appView.options.webPreferences[name], false);
  let prevented = false;
  const event = (url, isMainFrame) => ({ url, isMainFrame, preventDefault() { prevented = true; } });
  main.emit('will-frame-navigate', event('https://payment.example.test/3ds', false));
  assert.equal(prevented, false);
  main.emit('will-frame-navigate', event('file:///C:/secret', false));
  assert.equal(prevented, true);
  prevented = false;
  main.emit('will-redirect', event('https://evil.test/', true));
  assert.equal(prevented, true);
  assert.equal(main.open({ url: 'javascript:alert(1)' }).action, 'deny');
  const approved = main.open({ url: 'https://restaurant-os.up.railway.app/reports' });
  assert.equal(approved.action, 'allow');
  approved.createWindow({ webPreferences: { nodeIntegration: true, preload: 'evil.cjs' } });
  const auxiliary = windows.at(-1);
  assert.equal(auxiliary.options.webPreferences.nodeIntegration, false);
  assert.equal(auxiliary.options.webPreferences.preload, undefined);
});

test('trusted document downloads retain SaveDialog; executable and untrusted downloads denied', async (t) => {
  const { sessions, appView } = await boot(t); const main = appView.webContents;
  const ses = sessions.get('persist:mawall');
  let prevented = false; let saveOptions;
  const event = { preventDefault() { prevented = true; } };
  const item = (filename) => ({ getFilename: () => filename,
    getURLChain: () => ['blob:https://restaurant-os.up.railway.app/id'], setSaveDialogOptions: (value) => { saveOptions = value; } });
  ses.emit('will-download', event, item('report.csv'), main);
  assert.equal(prevented, false); assert.equal(saveOptions.buttonLabel, 'Salvar');
  ses.emit('will-download', event, item('report.exe'), main);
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

test('every WebContents is hardened: title bar, panel, opening, Dispositivos and auxiliary (without preload)', async (t) => {
  const { main, appView, chromeView, bootView, views, windows, ipc, menus, settingsWindow } = await boot(t);
  assert.equal(views.length, 3);
  assert.equal(menus.application, null);
  assert.equal(main.options.titleBarStyle, 'hidden');
  assert.deepEqual(main.options.titleBarOverlay, { color: '#171719', symbolColor: '#f5f1eb', height: 40 });
  assert.equal(main.options.show, false); assert.equal(main.options.minWidth, 960); assert.equal(main.options.minHeight, 640);
  await ipc.get('mawall:settings:open')(eventFor(appView.webContents));
  appView.webContents.open({ url: 'https://restaurant-os.up.railway.app/print' })
    .createWindow({ webPreferences: { sandbox: false, contextIsolation: false, webSecurity: false, preload: 'evil.cjs' } });
  const settings = settingsWindow();
  const auxiliary = windows.at(-1);
  const all = [['app', appView.options.webPreferences], ['chrome', chromeView.options.webPreferences],
    ['boot', bootView.options.webPreferences], ['settings', settings.options.webPreferences], ['auxiliary', auxiliary.options.webPreferences]];
  for (const [kind, preferences] of all) {
    for (const name of HARDENED_TRUE) assert.equal(preferences[name], true, `${kind}.${name}`);
    for (const name of HARDENED_FALSE) assert.equal(preferences[name], false, `${kind}.${name}`);
  }
  // Tray mode prints only if the panel is not throttled or marked hidden.
  assert.equal(appView.options.webPreferences.backgroundThrottling, false);
  for (const [kind, preferences] of all.filter(([kind]) => kind !== 'app')) {
    assert.notEqual(preferences.backgroundThrottling, false, `${kind} keeps the default throttling`);
  }
  assert.match(appView.options.webPreferences.preload, /preload\.cjs$/);
  assert.match(chromeView.options.webPreferences.preload, /preload\.cjs$/);
  assert.equal(bootView.options.webPreferences.preload, undefined);
  assert.equal(auxiliary.options.webPreferences.preload, undefined);
  assert.equal(chromeView.options.webPreferences.partition, 'persist:mawall-local');
  assert.equal(bootView.options.webPreferences.partition, 'persist:mawall-local');
  assert.equal(settings.options.parent, main);
  assert.equal(settings.options.titleBarStyle, 'hidden');
  assert.equal(settings.options.titleBarOverlay.height, 40);
  const local = [[chromeView.webContents, TITLEBAR_URL], [bootView.webContents, BOOT_URL], [settings.webContents, SETTINGS_URL]];
  for (const [contents, own] of local) {
    for (const url of [APP_URL, `${own}?x=1`, 'mawall-local://desktop/unavailable.html', 'file:///C:/secret']) {
      let prevented = false;
      contents.emit('will-navigate', { preventDefault() { prevented = true; } }, url);
      assert.equal(prevented, true, `${own} -> ${url}`);
    }
    let attached = false;
    contents.emit('will-attach-webview', { preventDefault() { attached = true; } });
    assert.equal(attached, true);
    assert.equal(contents.open({ url: APP_URL }).action, 'deny');
  }
});

test('title bar IPC accepts only the bar view at its exact URL and top frame; actions and anchors are closed', async (t) => {
  const { ipc, appView, chromeView, main, popups, settingsWindow } = await boot(t);
  const chrome = chromeView.webContents;
  const state = plain(await ipc.get('mawall:chrome:state')(eventFor(chrome)));
  assert.deepEqual(Object.keys(state).sort(), ['connection', 'focused', 'fullScreen', 'printers', 'theme', 'title', 'zoomPercent']);
  assert.deepEqual(state.printers, { configured: 0, total: 3, uncertain: 0,
    pending: { kitchen: 0, bar: 0, cashier: 0, drawer: 0, test: 0 } });
  await assert.rejects(ipc.get('mawall:chrome:state')(eventFor(chrome), 'extra'));
  await assert.rejects(ipc.get('mawall:chrome:state')(eventFor(appView.webContents)));
  await assert.rejects(ipc.get('mawall:chrome:state')(eventFor(chrome, { url: TITLEBAR_URL })));
  await assert.rejects(ipc.get('mawall:printers:list')(eventFor(chrome)));
  chrome.mainFrame.url = `${TITLEBAR_URL}?fake=1`;
  await assert.rejects(ipc.get('mawall:chrome:state')(eventFor(chrome)));
  await assert.rejects(ipc.get('mawall:chrome:action')(eventFor(chrome), 'devices'));
  chrome.mainFrame.url = TITLEBAR_URL;
  const action = (...args) => ipc.get('mawall:chrome:action')(eventFor(chrome), ...args);
  for (const name of ['reload', 'quit', 'retry', '', 'menu ', 'DEVICES', 42, null, undefined, {}]) await assert.rejects(action(name), String(name));
  await assert.rejects(action('devices', { x: 1, y: 1 }));
  await assert.rejects(action('zoom-reset', { x: 1, y: 1 }));
  await assert.rejects(action('menu', { x: 1, y: 1 }, 'extra'));
  for (const anchor of [{ x: 1.5, y: 2 }, { x: -1, y: 2 }, { x: 2, y: -1 }, { x: 1441, y: 2 }, { x: 2, y: 41 }, { x: Number.NaN, y: 1 },
    { x: '1', y: 1 }, '10,10', [1, 2], { x: 1, y: 1, z: 1 }, { x: 1 }, null, { x: Number.MAX_SAFE_INTEGER + 1, y: 1 }]) {
    await assert.rejects(action('menu', anchor), JSON.stringify(anchor));
  }
  assert.equal(popups.length, 0);
  // The menu drops from the MaWall button at the left of the bar, flush with its bottom edge.
  await action('menu', { x: 8, y: 40 });
  assert.equal(popups.length, 1);
  assert.equal(popups[0].options.window, main);
  assert.deepEqual([popups[0].options.x, popups[0].options.y], [8, 40]);
  assert.deepEqual(plain(popups[0].template.map((item) => item.label ?? '—')), ['Dispositivos…', 'Recarregar tela…', '—', 'Ampliar',
    'Reduzir', 'Tamanho original', 'Tela cheia', '—', 'Diagnóstico de desempenho', 'Sobre o MaWall', '—', 'Sair do MaWall']);
  const item = (label) => popups.at(-1).template.find((entry) => entry.label === label);
  assert.equal(item('Tamanho original').enabled, false, 'nothing to reset at 100%');
  assert.deepEqual([item('Tela cheia').type, item('Tela cheia').checked], ['checkbox', false]);
  // The bar never retries (the unavailable page does); a loaded panel is never reloaded from it.
  const loads = appView.webContents.loads.length;
  await assert.rejects(action('retry'));
  assert.equal(appView.webContents.loads.length, loads); assert.equal(appView.webContents.reloads, 0);
  assert.equal(settingsWindow(), undefined);
  await action('devices');
  assert.ok(settingsWindow());
});

test('F10 opens the MaWall menu under its button, from the panel or the bar, also in full screen', async (t) => {
  const { main, appView, chromeView, popups } = await boot(t);
  const press = (contents, input) => {
    let prevented = false;
    contents.emit('before-input-event', { preventDefault() { prevented = true; } }, { type: 'keyDown', ...input });
    return prevented;
  };
  assert.equal(press(appView.webContents, { key: 'F10' }), true);
  assert.deepEqual([popups.at(-1).options.x, popups.at(-1).options.y], [8, 40]);
  assert.equal(press(chromeView.webContents, { key: 'F10' }), true);
  assert.equal(popups.length, 2);
  assert.equal(press(appView.webContents, { key: 'F10', isAutoRepeat: true }), true);
  assert.equal(popups.length, 2, 'holding F10 opens it once');
  assert.equal(press(appView.webContents, { key: 'F10', shift: true }), false, 'Shift+F10 stays with the panel');
  assert.equal(popups.length, 2);
  press(appView.webContents, { key: 'F11' });
  assert.equal(main.fullScreen, true);
  press(appView.webContents, { key: 'F10' });
  assert.deepEqual([popups.at(-1).options.x, popups.at(-1).options.y], [8, 0], 'no bar in full screen: from the top edge');
  const fullScreenItem = popups.at(-1).template.find((entry) => entry.label === 'Tela cheia');
  assert.equal(fullScreenItem.checked, true);
});

test('opening screen covers the panel until the official page loads, then is removed and closed', async (t) => {
  const { main, appView, chromeView, bootView, lastState } = await boot(t, {
    holdApp: (contents) => { contents.holding = (url) => url === APP_URL; } });
  assert.equal(bootView.webContents.getURL(), BOOT_URL);
  assert.deepEqual(main.contentView.children, [appView, chromeView, bootView]);
  assert.deepEqual(bootView.bounds, appView.bounds);
  assert.deepEqual(chromeView.bounds, { x: 0, y: 0, width: main.bounds.width, height: 40 });
  assert.equal(main.visible, true, 'the window appears with the bar and the opening screen');
  assert.equal(lastState().connection, 'loading');
  // A same-document or subframe navigation does not end the opening.
  appView.webContents.emit('did-start-navigation', { url: APP_URL, isMainFrame: false, isSameDocument: false });
  assert.equal(bootView.webContents.destroyed, false);
  appView.webContents.release();
  await settle();
  assert.equal(bootView.webContents.destroyed, true);
  assert.deepEqual(main.contentView.children, [appView, chromeView]);
  assert.equal(lastState().connection, 'ready');
  assert.ok(appView.webContents.focusCalls >= 1, 'keyboard goes to the panel');
});

test('unreachable server shows the local unavailable page, drops the opening screen and records it in the bar state', async (t) => {
  const { appView, bootView, main, lastState, ipc, chromeView } = await boot(t, {
    holdApp: (contents) => { contents.failing = (url) => url === APP_URL; } });
  assert.equal(appView.webContents.getURL(), UNAVAILABLE_URL);
  assert.equal(lastState().connection, 'unavailable');
  assert.equal(bootView.webContents.destroyed, true);
  assert.equal(main.contentView.children.includes(bootView), false);
  // Only the unavailable page retries; the bar has no retry. A failed attempt returns to the same local page.
  await assert.rejects(ipc.get('mawall:chrome:action')(eventFor(chromeView.webContents), 'retry'));
  await ipc.get('mawall:retry')(eventFor(appView.webContents)).catch(() => {});
  await settle();
  assert.equal(appView.webContents.getURL(), UNAVAILABLE_URL);
  assert.equal(lastState().connection, 'unavailable');
  appView.webContents.failing = null;
  await ipc.get('mawall:retry')(eventFor(appView.webContents));
  assert.equal(appView.webContents.getURL(), APP_URL);
  assert.equal(lastState().connection, 'ready');
  appView.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  await settle();
  assert.equal(appView.webContents.getURL(), UNAVAILABLE_URL);
});

test('layout keeps the bar at 0–40 and the panel below; full screen hides the bar', async (t) => {
  const { main, appView, chromeView, lastState } = await boot(t);
  main.resize(1280, 800);
  assert.deepEqual(chromeView.bounds, { x: 0, y: 0, width: 1280, height: 40 });
  assert.deepEqual(appView.bounds, { x: 0, y: 40, width: 1280, height: 760 });
  appView.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'F11' });
  assert.equal(main.fullScreen, true);
  assert.equal(chromeView.visible, false);
  assert.deepEqual(appView.bounds, { x: 0, y: 0, width: 1280, height: 800 });
  assert.equal(lastState().fullScreen, true);
  chromeView.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'F11' });
  assert.equal(main.fullScreen, false);
  assert.equal(chromeView.visible, true);
  assert.deepEqual(appView.bounds, { x: 0, y: 40, width: 1280, height: 760 });
});

test('shortcuts: reload asks first, zoom is limited to -3..+3, the bar never zooms', async (t) => {
  const { appView, chromeView, dialogs, responses, lastState, ipc } = await boot(t);
  const press = (contents, input) => {
    let prevented = false;
    contents.emit('before-input-event', { preventDefault() { prevented = true; } }, { type: 'keyDown', ...input });
    return prevented;
  };
  assert.equal(press(appView.webContents, { key: 'F5' }), true);
  await settle();
  assert.equal(dialogs.at(-1)[1].title, 'Recarregar MaWall');
  assert.equal(appView.webContents.reloads, 0);
  responses.push(1);
  press(chromeView.webContents, { key: 'r', control: true });
  await settle();
  assert.equal(appView.webContents.reloads, 1);
  assert.equal(press(appView.webContents, { key: '=', control: true }), true);
  assert.equal(appView.webContents.zoom, 0.5);
  assert.equal(lastState().zoomPercent, 110);
  for (let i = 0; i < 20; i++) press(appView.webContents, { key: '+', control: true, shift: true });
  assert.equal(appView.webContents.zoom, 3);
  for (let i = 0; i < 20; i++) press(chromeView.webContents, { key: '-', control: true });
  assert.equal(appView.webContents.zoom, -3);
  appView.webContents.emit('zoom-changed', {}, 'in');
  assert.equal(appView.webContents.zoom, -2.5);
  await ipc.get('mawall:chrome:action')(eventFor(chromeView.webContents), 'zoom-reset');
  assert.equal(appView.webContents.zoom, 0);
  assert.equal(lastState().zoomPercent, 100);
  chromeView.webContents.zoom = 2;
  chromeView.webContents.emit('zoom-changed', {}, 'in');
  assert.equal(chromeView.webContents.zoom, 0);
  assert.deepEqual(chromeView.webContents.visualZoom, [1, 1]);
  assert.equal(press(appView.webContents, { key: 'c', control: true }), false);
});

test('panel title reaches the bar and taskbar as plain text without the brand suffix', async (t) => {
  const { main, appView, lastState } = await boot(t);
  appView.webContents.emit('page-title-updated', {}, 'Caixa · Restaurant OS', true);
  assert.equal(lastState().title, 'Caixa');
  assert.equal(main.titles.at(-1), 'Caixa — MaWall');
  appView.webContents.emit('page-title-updated', {}, `<img src=x onerror=alert(1)>${'x'.repeat(200)}`, true);
  assert.equal(Array.from(lastState().title).length, 80);
  appView.webContents.emit('page-title-updated', {}, 'Restaurant OS', true);
  assert.equal(lastState().title, '');
  assert.equal(main.titles.at(-1), 'MaWall');
});

test('panel theme-color picks dark or light only; invalid colors are ignored; theme.css stays fixed', async (t) => {
  const { main, appView, chromeView, sessions, lastState, app, stateFile } = await boot(t);
  const serve = sessions.get('persist:mawall-local').serve;
  const css = async () => (await serve({ method: 'GET', url: 'mawall-local://desktop/theme.css' })).text();
  assert.equal(await css(), THEME_CSS.dark);
  for (const color of ['#fff', 'red', 'rgb(255,255,255)', '#f3efe7ff', '#f3efe', 'url(x)', null, 42, ' #f3efe7']) {
    appView.webContents.emit('did-change-theme-color', {}, color);
  }
  assert.equal(main.overlays.length, 0);
  appView.webContents.emit('did-change-theme-color', {}, '#f3efe7');
  assert.deepEqual(main.overlays.at(-1), { color: '#f3efe7', symbolColor: '#201c18', height: 40 });
  assert.equal(main.background, '#f3efe7');
  assert.equal(chromeView.background, '#f3efe7');
  assert.equal(lastState().theme, 'light');
  assert.equal(await css(), THEME_CSS.light);
  appView.webContents.emit('did-change-theme-color', {}, '#123456');
  assert.equal(lastState().theme, 'dark');
  const served = await css();
  assert.equal(served, THEME_CSS.dark);
  assert.ok(!served.includes('#123456'));
  appView.webContents.mainFrame.url = UNAVAILABLE_URL;
  appView.webContents.emit('did-change-theme-color', {}, '#f3efe7');
  assert.equal(lastState().theme, 'dark');
  appView.webContents.mainFrame.url = APP_URL;
  appView.webContents.emit('did-change-theme-color', {}, '#f3efe7');
  app.quit();
  await settle();
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).theme, 'light');
});

test('first theme comes from the saved state, then from Windows', async (t) => {
  const saved = await boot(t, { windowState: { version: 1, theme: 'light' } });
  assert.equal(saved.main.options.titleBarOverlay.color, '#f3efe7');
  const system = await boot(t, { dark: false });
  assert.equal(system.main.options.backgroundColor, '#f3efe7');
  const dark = await boot(t, { dark: true });
  assert.equal(dark.main.options.backgroundColor, '#171719');
});

test('closing hides in the tray; the first-time notice appears once; Sair really closes everything', async (t) => {
  const { main, trays, notifications, app, appView, chromeView, stateFile, lastState } = await boot(t);
  const tray = trays[0];
  assert.equal(tray.tooltip, 'MaWall');
  assert.deepEqual(tray.menu.template.map((item) => item.label ?? '—'), ['Abrir o MaWall', 'Dispositivos…', '—', 'Sair do MaWall']);
  assert.equal(main.close(), false);
  assert.equal(main.visible, false); assert.equal(main.destroyed, false);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].options.title, 'O MaWall continua aberto');
  assert.equal(notifications[0].options.body, 'Ele fica na bandeja do Windows e segue conectado enquanto houver rede. A impressão automática só continua se a tela de Pedidos estiver aberta com ela ligada. Para sair, use Sair do MaWall no menu da bandeja.');
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).trayNoticeShown, true);
  tray.emit('double-click');
  assert.equal(main.visible, true);
  assert.equal(main.close(), false);
  assert.equal(notifications.length, 1);
  tray.emit('click');
  assert.equal(main.visible, true);
  main.emit('blur');
  assert.equal(lastState().focused, false);
  tray.menu.template.at(-1).click();
  await settle();
  assert.equal(app.quitted, true);
  assert.equal(main.destroyed, true);
  assert.deepEqual(plain(appView.webContents.closeCalls[0]), { waitForBeforeUnload: true });
  assert.equal(appView.webContents.destroyed, true);
  assert.equal(chromeView.webContents.destroyed, true);
});

test('notice falls back to a tray balloon and is not repeated after a restart', async (t) => {
  const first = await boot(t, { notifications: false });
  first.main.close();
  assert.equal(first.notifications.length, 0);
  assert.equal(first.trays[0].balloons[0].title, 'O MaWall continua aberto');
  const again = await boot(t, { windowState: { version: 1, trayNoticeShown: true } });
  again.main.close();
  assert.equal(again.main.visible, false);
  assert.equal(again.notifications.length, 0);
});

async function bootWithPrinter(t, options = {}) {
  let release;
  const submissions = [];
  const context = await boot(t, { ...options, submitRaw: (request) => {
    submissions.push(request);
    return options.outcome ? Promise.resolve({ status: options.outcome }) : new Promise((resolve) => { release = resolve; });
  } });
  const app = context.appView.webContents;
  // A CUPS queue name has no spaces; the Mac tests pass one.
  const printerName = options.printerName ?? 'Cashier B';
  app.printers = [{ name: printerName, status: 0 }];
  await context.ipc.get('mawall:routes:set')(eventFor(app), 'cashier', printerName);
  const print = () => context.ipc.get('mawall:print:escpos')(eventFor(app), Buffer.from('MESA 4\n').toString('base64'), 'cashier');
  return { ...context, print, submissions, release: (value) => release(value) };
}

test('quitting with a print in flight still asks; waiting keeps the app in the tray', async (t) => {
  const { main, app, dialogs, responses, trays, print, release } = await bootWithPrinter(t);
  const printing = print();
  await settle();
  main.close();
  assert.equal(main.visible, false);
  trays[0].menu.template.at(-1).click();
  await settle();
  assert.equal(dialogs.at(-1)[1].title, 'Impressão em andamento');
  assert.equal(dialogs.at(-1)[0], main);
  assert.equal(main.visible, true, 'the question is shown with its window');
  assert.equal(main.destroyed, false); assert.equal(app.quitted, undefined);
  assert.equal(main.close(), false);
  responses.push(1);
  app.quit();
  await settle();
  assert.equal(app.quitted, true); assert.equal(main.destroyed, true);
  release({ status: 'submitted' });
  await printing.catch(() => {});
});

test('Windows log-off (session-end) never waits: no print question, no unload question, close really closes', async (t) => {
  const ended = await bootWithPrinter(t);
  void ended.print();
  await settle();
  ended.appView.webContents.preventsUnload = true;
  ended.main.emit('session-end', { reasons: ['logoff'] });
  const before = ended.dialogs.length;
  ended.app.quit();
  await settle();
  assert.equal(ended.dialogs.length, before);
  assert.equal(ended.app.quitted, true);
  assert.equal(ended.main.destroyed, true);
  assert.ok(fs.existsSync(ended.stateFile));
  ended.release({ status: 'submitted' });
});

test('a shutdown query only lets a close through briefly; a cancelled shutdown keeps the tray and the questions', async (t) => {
  const context = await bootWithPrinter(t);
  const { main, app, dialogs, trays, fire } = context;
  void context.print();
  await settle();
  // Cancelled shutdown, noticed when the grace period ends.
  main.emit('query-session-end', { reasons: ['shutdown'] });
  fire(10_000);
  assert.equal(main.close(), false);
  assert.equal(main.visible, false, 'still hides in the tray');
  trays[0].menu.template.at(-1).click();
  await settle();
  assert.equal(dialogs.at(-1)[1].title, 'Impressão em andamento', 'leaving still asks about the print');
  assert.equal(app.quitted, undefined);
  // Cancelled shutdown, noticed when the operator comes back to the window.
  main.emit('query-session-end', { reasons: ['shutdown'] });
  main.focus();
  assert.equal(main.close(), false);
  assert.equal(main.destroyed, false);
  main.emit('query-session-end', { reasons: ['close-app'] });
  main.show();
  assert.equal(main.close(), false);
  // Shutdown going ahead: the close that follows the query really closes, without questions.
  const before = dialogs.length;
  main.emit('query-session-end', { reasons: ['shutdown'] });
  assert.equal(main.close(), true);
  await settle();
  assert.equal(dialogs.length, before);
  assert.equal(app.quitted, true);
  context.release({ status: 'submitted' });
});

test('Sair gives the panel its beforeunload: no pending changes, stay, or leave without saving', async (t) => {
  const clean = await boot(t);
  clean.trays[0].menu.template.at(-1).click();
  await settle();
  assert.deepEqual(plain(clean.appView.webContents.closeCalls[0]), { waitForBeforeUnload: true });
  assert.equal(clean.app.quitted, true);
  assert.equal(clean.dialogs.filter(([, options]) => options.title === 'Alterações não salvas').length, 0);

  const stay = await boot(t);
  stay.appView.webContents.preventsUnload = true;
  stay.main.close();
  stay.trays[0].menu.template.at(-1).click();
  await settle();
  const [parent, question] = stay.dialogs.at(-1);
  assert.equal(parent, stay.main);
  assert.equal(stay.main.visible, true, 'the question comes with its window');
  assert.deepEqual(plain({ title: question.title, message: question.message, buttons: question.buttons, cancelId: question.cancelId }),
    { title: 'Alterações não salvas', message: 'O painel tem alterações não salvas. Sair mesmo assim?',
      buttons: ['Continuar no MaWall', 'Sair sem salvar'], cancelId: 0 });
  assert.equal(stay.app.quitted, undefined);
  assert.equal(stay.main.destroyed, false);
  assert.equal(stay.appView.webContents.destroyed, false);
  stay.app.quit();
  await settle();
  assert.equal(stay.dialogs.filter(([, options]) => options.title === 'Alterações não salvas').length, 2, 'asks again next time');

  const leave = await boot(t);
  leave.appView.webContents.preventsUnload = true;
  leave.responses.push(1);
  leave.app.quit();
  await settle();
  assert.equal(leave.appView.webContents.destroyed, true);
  assert.equal(leave.app.quitted, true);
  assert.equal(leave.main.destroyed, true);
});

test('a print in flight is asked first, then pending panel changes; a hung panel cannot hold the exit forever', async (t) => {
  const both = await bootWithPrinter(t);
  void both.print();
  await settle();
  both.appView.webContents.preventsUnload = true;
  both.responses.push(1, 1);
  both.app.quit();
  await settle();
  assert.deepEqual(both.dialogs.slice(-2).map(([, options]) => options.title), ['Impressão em andamento', 'Alterações não salvas']);
  assert.equal(both.app.quitted, true);
  both.release({ status: 'submitted' });

  const hung = await boot(t);
  hung.appView.webContents.hung = true;
  hung.app.quit();
  await settle();
  assert.equal(hung.app.quitted, undefined);
  hung.fire(10_000);
  await settle();
  assert.equal(hung.app.quitted, true);
  assert.equal(hung.main.destroyed, true);
});

test('uncertain prints show in the bar and as a taskbar badge until acknowledged', async (t) => {
  const context = await bootWithPrinter(t, { outcome: 'uncertain' });
  const { main, ipc, lastState, responses, settingsWindow, appView } = context;
  assert.deepEqual(lastState().printers, { configured: 1, total: 3, uncertain: 0,
    pending: { kitchen: 0, bar: 0, cashier: 0, drawer: 0, test: 0 } });
  const result = await context.print();
  assert.equal(result.status, 'uncertain');
  // The bar can say where to check ("Caixa: conferir impressão") from counts alone.
  assert.deepEqual(lastState().printers, { configured: 1, total: 3, uncertain: 1,
    pending: { kitchen: 0, bar: 0, cashier: 1, drawer: 0, test: 0 } });
  assert.equal(main.overlayIcons.at(-1)[1], 'Impressão incerta — confira em Dispositivos');
  assert.match(main.overlayIcons.at(-1)[0].file, /overlay-uncertain\.png$/);
  assert.ok(!JSON.stringify(lastState()).includes('Cashier B'));
  assert.ok(!JSON.stringify(lastState()).includes('MESA'));
  await ipc.get('mawall:settings:open')(eventFor(appView.webContents));
  const settings = settingsWindow().webContents;
  responses.push(1);
  await ipc.get('mawall:journal:acknowledge')(eventFor(settings), result.attemptId);
  assert.equal(lastState().printers.uncertain, 0);
  assert.deepEqual(main.overlayIcons.at(-1), [null, '']);
});

test('--mawall-open=devices opens Dispositivos only on exact match, at start and from a second instance', async (t) => {
  const exact = await boot(t, { argv: ['C:\\MaWall\\MaWall.exe', '--mawall-open=devices'] });
  assert.ok(exact.settingsWindow());
  assert.deepEqual(exact.app.tasks, [{ program: 'C:\\MaWall\\MaWall.exe', arguments: '--mawall-open=devices',
    iconPath: 'C:\\MaWall\\MaWall.exe', iconIndex: 0, title: 'Dispositivos', description: 'Abrir Dispositivos do MaWall' }]);
  const variants = ['--mawall-open=devices2', '--mawall-open=Devices', '--mawall-open=devices ', '--MAWALL-OPEN=devices',
    '--mawall-open', '-mawall-open=devices', '--mawall-open=devices=1', 'x--mawall-open=devices', '--mawall-open=devices\0'];
  const other = await boot(t, { argv: ['C:\\MaWall\\MaWall.exe', ...variants] });
  assert.equal(other.settingsWindow(), undefined);
  other.main.close();
  other.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', ...variants], 'C:\\');
  await settle();
  assert.equal(other.main.visible, true);
  assert.equal(other.settingsWindow(), undefined);
  other.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', '--original-process-start-time=1', '--mawall-open=devices'], 'C:\\');
  await settle();
  assert.ok(other.settingsWindow());
});

test('--mawall-quit=installer leaves through the Sair do MaWall path, only on exact match', async (t) => {
  const idle = await boot(t, { argv: ['C:\\MaWall\\MaWall.exe', '--mawall-quit=installer'] });
  assert.equal(idle.windows.length, 0, 'the installer request never opens MaWall');
  assert.equal(idle.app.quitCalls, 1);
  assert.equal(idle.app.quitted, true);

  const running = await boot(t);
  running.main.close();
  const variants = ['--mawall-quit=Installer', '--mawall-quit=installer ', '--mawall-quit', '-mawall-quit=installer',
    '--MAWALL-QUIT=installer', '--mawall-quit=installer=1', 'x--mawall-quit=installer', '--mawall-quit=installer\0'];
  running.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', ...variants], 'C:\\');
  await settle();
  assert.equal(running.app.quitCalls, 0);
  assert.equal(running.main.visible, true, 'anything else only brings the window back');
  running.main.close();
  running.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', '--mawall-quit=installer'], 'C:\\');
  await settle();
  assert.ok(running.app.quitCalls >= 1);
  assert.equal(running.app.quitted, true, 'nothing to ask: MaWall ends');
  assert.equal(running.main.visible, false, 'the window stays in the tray when nothing needs an answer');
  assert.equal(running.dialogs.length, 0);
});

test('installer handoff refuses uncertainty until explicit local acknowledgement', async (t) => {
  const context = await bootWithPrinter(t, { outcome: 'uncertain' });
  const pending = await context.print();
  context.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', '--mawall-quit=installer'], 'C:\\');
  await settle();
  assert.equal(context.app.quitted, undefined);
  assert.equal(context.dialogs.at(-1)[1].title, 'Atualização aguardando conferência');
  assert.equal(context.submissions.length, 1);
  await context.ipc.get('mawall:settings:open')(eventFor(context.appView.webContents));
  context.responses.push(1);
  await context.ipc.get('mawall:journal:acknowledge')(eventFor(context.settingsWindow().webContents), pending.attemptId);
  context.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', '--mawall-quit=installer'], 'C:\\');
  await settle();
  assert.equal(context.app.quitted, true);
  assert.equal(context.submissions.length, 1, 'installer neither acknowledges nor resubmits a print');
});

test('cancelled installer handoff releases the printer freeze while retaining journal idempotency', async (t) => {
  const context = await bootWithPrinter(t, { outcome: 'submitted' });
  context.appView.webContents.preventsUnload = true;
  const first = await context.print();
  context.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', '--mawall-quit=installer'], 'C:\\');
  await assert.rejects(context.print(), /atualização/);
  await settle();
  assert.equal(context.app.quitted, undefined);
  const duplicate = await context.print();
  assert.equal(duplicate.attemptId, first.attemptId); assert.equal(duplicate.duplicate, true);
  assert.equal(context.submissions.length, 1);
});

test('window state: saved maximized window keeps its normal size; off-screen position is centered', async (t) => {
  const { main, app, stateFile } = await boot(t, { windowState: { version: 1,
    bounds: { x: 5000, y: 3000, width: 1200, height: 800 }, maximized: false } });
  assert.deepEqual([main.options.x, main.options.y, main.options.width, main.options.height], [360, 120, 1200, 800]);
  main.normalBounds = { x: 100, y: 80, width: 1300, height: 850 };
  main.bounds = { x: 0, y: 0, width: 1920, height: 1040 };
  main.maximize();
  app.quit();
  await settle();
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.deepEqual(saved.bounds, { x: 100, y: 80, width: 1300, height: 850 });
  assert.equal(saved.maximized, true);
  const restored = await boot(t, { windowState: saved });
  assert.equal(restored.main.maximized, true);
  assert.deepEqual([restored.main.options.x, restored.main.options.width], [100, 1300]);
});

test('local protocol serves the new pages, fonts and generated theme with the same CSP; everything else stays 404', async (t) => {
  const { sessions } = await boot(t);
  for (const partition of ['persist:mawall-local', 'persist:mawall']) {
    const serve = sessions.get(partition).serve;
    const expected = [['titlebar.html', 'text/html; charset=utf-8', /mawallChrome|titlebar\.js/], ['titlebar.js', 'text/javascript; charset=utf-8', /mawallChrome/],
      ['titlebar.css', 'text/css; charset=utf-8', /app-region/], ['boot.html', 'text/html; charset=utf-8', /Abrindo o MaWall…/],
      ['boot.css', 'text/css; charset=utf-8', /prefers-reduced-motion/], ['unavailable.html', 'text/html; charset=utf-8', /Tentar novamente/],
      ['unavailable.js', 'text/javascript; charset=utf-8', /online/], ['local.css', 'text/css; charset=utf-8', /--ml-canvas/],
      ['theme.css', 'text/css; charset=utf-8', /--ml-canvas: #171719/],
      ['fonts/hanken-grotesk-latin-wght-normal.woff2', 'font/woff2', null], ['fonts/space-grotesk-latin-wght-normal.woff2', 'font/woff2', null]];
    for (const [file, type, body] of expected) {
      const response = await serve({ method: 'GET', url: `mawall-local://desktop/${file}` });
      assert.equal(response.status, 200, file);
      assert.equal(response.headers.get('content-type'), type, file);
      assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (body) assert.match(bytes.toString('utf8'), body, file);
      else assert.equal(bytes.subarray(0, 4).toString('latin1'), 'wOF2', file);
    }
    for (const url of ['mawall-local://desktop/fonts/hanken-grotesk-OFL.txt', 'mawall-local://desktop/fonts/', 'mawall-local://desktop/fonts/../main.cjs',
      'mawall-local://desktop/fonts/%2e%2e/main.cjs', 'mawall-local://desktop/theme.css?theme=light', 'mawall-local://desktop/titlebar.html?',
      'mawall-local://desktop/THEME.css', 'mawall-local://desktop/preload.cjs', 'mawall-local://desktop/chrome.cjs', 'mawall-local://desktop/ui/titlebar.js',
      'mawall-local://desktop:8080/titlebar.html', 'mawall-local://user@desktop/titlebar.html', 'mawall-local://evil/theme.css', 'not a url']) {
      assert.equal((await serve({ method: 'GET', url })).status, 404, url);
    }
    for (const method of ['POST', 'PUT', 'HEAD', 'OPTIONS']) {
      assert.equal((await serve({ method, url: 'mawall-local://desktop/titlebar.html' })).status, 404, method);
    }
  }
});

test('after a failed retry the unavailable page is loaded again and can read when it failed', async (t) => {
  const { appView, ipc, lastState } = await boot(t, { holdApp: (contents) => { contents.failing = (url) => url === APP_URL; } });
  const app = appView.webContents;
  const status = (page = eventFor(app)) => ipc.get('mawall:unavailable:status')(page).then(plain);
  assert.equal(app.getURL(), UNAVAILABLE_URL);
  const first = await status();
  assert.deepEqual(Object.keys(first).sort(), ['crashedAt', 'failedAttempts', 'lastFailedAt', 'reason']);
  assert.equal(first.reason, 'load-failed'); assert.equal(first.failedAttempts, 1); assert.equal(typeof first.lastFailedAt, 'number');
  await assert.rejects(ipc.get('mawall:unavailable:status')(eventFor(app), 'extra'));
  // The page that asks for the retry is replaced (error page, then a fresh unavailable page).
  const asking = eventFor(app);
  const loads = app.loads.length;
  await ipc.get('mawall:retry')(asking).catch(() => {});
  assert.deepEqual(app.loads.slice(loads), [APP_URL, UNAVAILABLE_URL]);
  assert.notEqual(app.mainFrame, asking.senderFrame, 'the page that asked is gone');
  await assert.rejects(ipc.get('mawall:unavailable:status')(asking), /não autorizada/);
  const second = await status();
  assert.equal(second.failedAttempts, 2);
  assert.ok(second.lastFailedAt >= first.lastFailedAt);
  assert.equal(lastState().connection, 'unavailable');
  app.failing = null;
  await ipc.get('mawall:retry')(eventFor(app)).catch(() => {});
  assert.equal(app.getURL(), APP_URL);
  assert.equal(lastState().connection, 'ready');
  await assert.rejects(status(), /não autorizada/);
});

for (const platform of ['win32', 'darwin']) test(`${platform}: the failed document finishing before the local fallback cannot erase failure facts`, async (t) => {
  const { appView, ipc, lastState, bootView } = await boot(t, { platform, holdApp: (contents) => {
    contents.failing = (url) => url === APP_URL;
    contents.holding = (url) => url === UNAVAILABLE_URL;
  } });
  const app = appView.webContents;
  const status = () => ipc.get('mawall:unavailable:status')(eventFor(app)).then(plain);
  const fail = () => app.emit('did-fail-load', {}, -106, 'ERR_INTERNET_DISCONNECTED', APP_URL, true);
  const finishErrorDocument = () => {
    // Measured native order: failed HTTPS document -> error-page load event -> local-page load event.
    // Electron still reports the original requested URL before the delayed fallback commits.
    assert.equal(app.getURL(), APP_URL);
    app.emit('did-finish-load');
    assert.equal(lastState().connection, 'unavailable', 'the error document cannot announce a ready panel');
  };
  finishErrorDocument();
  assert.equal(bootView.webContents.destroyed, false, 'opening cover remains until the local page is ready');
  app.emit('did-start-navigation', { url: APP_URL, isMainFrame: true, isSameDocument: true });
  app.emit('did-start-navigation', { url: APP_URL, isMainFrame: false, isSameDocument: false });
  fail(); // duplicate report for the same opening attempt
  finishErrorDocument();
  app.release();
  await settle();
  assert.equal(app.getURL(), UNAVAILABLE_URL);
  assert.equal(bootView.webContents.destroyed, true, 'the real fallback finish still removes the cover');
  const first = await status();
  assert.equal(first.reason, 'load-failed');
  assert.equal(first.failedAttempts, 1);
  assert.equal(typeof first.lastFailedAt, 'number');

  // Retry immediately after the fallback is available; the retry is counted once
  // even when both the native failure event and loadURL rejection report it.
  const retry = ipc.get('mawall:retry')(eventFor(app)).catch((error) => error);
  await settle();
  fail();
  finishErrorDocument();
  app.release();
  await retry;
  await settle();
  const second = await status();
  assert.equal(second.failedAttempts, 2);
  assert.ok(second.lastFailedAt >= first.lastFailedAt);

  app.failing = null;
  app.holding = null;
  await ipc.get('mawall:retry')(eventFor(app));
  assert.equal(app.getURL(), APP_URL);
  assert.equal(lastState().connection, 'ready', 'a successful panel load still clears the unavailable state');

  // A later external reload has no loadApp attempt token. It starts a fresh
  // count after recovery, and duplicate native reports still count only once.
  app.failing = (url) => url === APP_URL;
  app.holding = (url) => url === UNAVAILABLE_URL;
  await app.loadURL(APP_URL).catch(() => {});
  fail();
  finishErrorDocument();
  app.release();
  await settle();
  const next = await status();
  assert.equal(next.failedAttempts, 1, 'successful recovery reset the prior count');
  assert.ok(next.lastFailedAt >= second.lastFailedAt);
});

test('a stopped panel is reported as stopped, not as a network problem, until it reopens', async (t) => {
  const { appView, ipc, chromeView, lastState } = await boot(t);
  const app = appView.webContents;
  app.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  await settle();
  assert.equal(app.getURL(), UNAVAILABLE_URL);
  assert.equal(lastState().connection, 'crashed');
  const facts = plain(await ipc.get('mawall:unavailable:status')(eventFor(app)));
  assert.equal(facts.reason, 'crashed'); assert.equal(typeof facts.crashedAt, 'number'); assert.equal(facts.failedAttempts, 0);
  const states = [];
  const send = chromeView.webContents.send;
  chromeView.webContents.send = (channel, value) => { states.push(value.connection); send(channel, value); };
  // Reopening comes from the unavailable page's own button; the bar has no retry.
  await assert.rejects(ipc.get('mawall:chrome:action')(eventFor(chromeView.webContents), 'retry'));
  assert.deepEqual(states, []);
  await ipc.get('mawall:retry')(eventFor(app));
  assert.deepEqual(states, ['reopening', 'ready']);
});
test('without a tray icon, closing leaves through the normal quit path instead of hiding', async (t) => {
  const { main, app, notifications } = await boot(t, { trayFails: true });
  assert.equal(main.close(), false);
  await settle();
  assert.ok(app.quitCalls >= 1);
  assert.equal(app.quitted, true);
  assert.equal(main.destroyed, true);
  assert.equal(notifications.length, 0);
});

test('tray Dispositivos brings the main window back before opening the child window', async (t) => {
  const { main, trays, settingsWindow } = await boot(t);
  main.close();
  assert.equal(main.visible, false);
  trays[0].menu.template[1].click();
  await settle();
  assert.equal(main.visible, true);
  assert.equal(settingsWindow().options.parent, main);
});

test('taskbar badge is applied again whenever the window shows and whenever the count changes', async (t) => {
  const attempt = (id, status) => ({ attemptId: `0000000${id}-0000-4000-8000-000000000000`, fingerprint: String(id).repeat(64),
    role: 'cashier', kind: 'receipt', printerName: 'Cashier B', status, createdAt: 1000, updatedAt: 1000 });
  const context = await boot(t, { devices: { version: 1, routes: { cashier: 'Cashier B' }, journal: [attempt(1, 'uncertain')] } });
  const { main, trays, ipc, responses, appView, settingsWindow } = context;
  const badges = () => main.overlayIcons.filter(([image]) => image).length;
  assert.equal(main.overlayIcons[0][1], 'Impressão incerta — confira em Dispositivos', 'set before the first show');
  assert.ok(badges() >= 2, 'set again once the window is shown');
  main.close();
  const hidden = badges();
  trays[0].emit('click');
  assert.ok(badges() > hidden, 'set again when it comes back from the tray');
  const shown = badges();
  main.emit('restore');
  assert.equal(badges(), shown + 1);
  main.emit('show');
  assert.equal(badges(), shown + 2, 'any show, not only ours, sets it again');
  await ipc.get('mawall:settings:open')(eventFor(appView.webContents));
  responses.push(1);
  await ipc.get('mawall:journal:acknowledge')(eventFor(settingsWindow().webContents), attempt(1).attemptId);
  assert.deepEqual(plain(main.overlayIcons.at(-1)), [null, '']);
  main.show();
  assert.deepEqual(plain(main.overlayIcons.at(-1)), [null, ''], 'showing never brings back a cleared badge');
});

test('the MaWall menu gives the keyboard back to the panel unless the choice opened another window or a dialog', async (t) => {
  const { ipc, chromeView, appView, popups, settingsWindow, dialogs } = await boot(t);
  const open = async () => {
    await ipc.get('mawall:chrome:action')(eventFor(chromeView.webContents), 'menu', { x: 8, y: 40 });
    const popup = popups.at(-1);
    const item = (label) => popup.template.find((entry) => entry.label === label);
    return { item, close: popup.options.callback };
  };
  let menu = await open();
  let focus = appView.webContents.focusCalls;
  menu.close();
  menu.item('Dispositivos…').click();
  await settle();
  assert.ok(settingsWindow());
  assert.equal(appView.webContents.focusCalls, focus, 'Dispositivos keeps its activation');
  menu = await open();
  menu.item('Sobre o MaWall').click();
  menu.close();
  await settle();
  assert.equal(dialogs.at(-1)[1].title, 'Sobre o MaWall');
  assert.equal(appView.webContents.focusCalls, focus);
  menu = await open();
  menu.item('Ampliar').click();
  menu.close();
  await settle();
  assert.equal(appView.webContents.focusCalls, focus + 1);
  focus = appView.webContents.focusCalls;
  menu = await open();
  menu.close();
  await settle();
  assert.equal(appView.webContents.focusCalls, focus + 1, 'dismissed menu returns the keyboard to the panel');
});

// ---- Mac (0.1.0-beta.4). Every Mac branch below is reached by booting with platform 'darwin';
// the harness removes the Windows-only APIs, so calling one would fail the boot itself.

const MAC_EXE = '/Applications/MaWall.app/Contents/MacOS/MaWall';
const appMenuItem = (menus, menuLabel, label) => menus.application.template.find((entry) => entry.label === menuLabel)
  .submenu.find((entry) => entry.label === label && entry.visible !== false);

test('Windows keeps its own shell: AppUserModelID, jump list, no application menu, overlay and the spooler', async (t) => {
  const { app, menus, main, popups, chromeView, ipc, dialogs } = await boot(t);
  assert.deepEqual(app.userModelIds, ['com.mawall.desktop']);
  assert.equal(menus.application, null);
  assert.equal(app.tasks.length, 1);
  assert.equal(app.dock, undefined);
  assert.equal(app.listenerCount('activate'), 0, 'no Dock on Windows');
  assert.equal(main.options.titleBarStyle, 'hidden');
  assert.equal(main.options.trafficLightPosition, undefined);
  await ipc.get('mawall:chrome:action')(eventFor(chromeView.webContents), 'menu', { x: 8, y: 40 });
  assert.deepEqual(plain(popups.at(-1).template.map((item) => [item.label ?? null, item.accelerator ?? null])), [['Dispositivos…', null],
    ['Recarregar tela…', 'Ctrl+R'], [null, null], ['Ampliar', 'Ctrl+='], ['Reduzir', 'Ctrl+-'], ['Tamanho original', 'Ctrl+0'],
    ['Tela cheia', 'F11'], [null, null], ['Diagnóstico de desempenho', null], ['Sobre o MaWall', null], [null, null],
    ['Sair do MaWall', null]]);
  assert.equal('accelerator' in popups.at(-1).template[0], false);
  assert.equal('accelerator' in popups.at(-1).template.at(-1), false);
  popups.at(-1).template.find((item) => item.label === 'Sobre o MaWall').click();
  await settle();
  assert.deepEqual(plain({ message: dialogs.at(-1)[1].message, detail: dialogs.at(-1)[1].detail }), { message: 'MaWall para Windows test',
    detail: 'Cliente online. A operação exige conexão com o servidor.\nImpressão nativa usa as impressoras instaladas neste Windows.\nA aceitação pelo Windows não confirma a saída física do papel.\nAtualizações deste cliente são instaladas manualmente, fora da operação.' });
  const printer = await bootWithPrinter(t, { outcome: 'submitted' });
  await printer.print();
  assert.equal(printer.submissions[0].transport, 'spooler');
});

test('macOS: traffic lights on the left, no Windows-only API, native Edit roles, Dock menu and a template menu bar icon', async (t) => {
  const { app, main, menus, trays, sessions, appView, popups, settingsWindow, lastState, dialogs, windowsOnlyCalls } = await boot(t, { platform: 'darwin' });
  assert.equal(main.options.titleBarStyle, 'hiddenInset');
  assert.deepEqual(plain(main.options.trafficLightPosition), { x: 14, y: 13 });
  assert.equal(main.options.titleBarOverlay, undefined);
  assert.equal(app.userModelIds.length, 0);
  assert.equal(app.tasks, null, 'no jump list');
  // macOS requires an application menu: without Editar, ⌘C/⌘V never reach the panel.
  assert.deepEqual(menus.application.template.map((entry) => entry.label), ['MaWall', 'Editar', 'Visualizar', 'Janela']);
  assert.deepEqual(menus.application.template[1].submenu.map((entry) => entry.role ?? entry.type),
    ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'selectAll']);
  // Menu bar icon: template image, its menu opens on click (no window on click).
  assert.match(trays[0].image.file, /trayTemplate\.png$/);
  assert.equal(trays[0].image.template, true);
  assert.equal(trays[0].listenerCount('click'), 0);
  assert.deepEqual(trays[0].menu.template.map((item) => item.label ?? '—'), ['Abrir o MaWall', 'Dispositivos…', '—', 'Sair do MaWall']);
  // Dock menu replaces the jump list and brings the window back first.
  assert.deepEqual(app.dock.menu.template.map((item) => item.label), ['Dispositivos…']);
  main.close();
  assert.equal(main.visible, false);
  app.dock.menu.template[0].click();
  await settle();
  assert.equal(main.visible, true);
  const settings = settingsWindow();
  assert.equal(settings.options.parent, main);
  assert.equal(settings.options.titleBarStyle, 'hiddenInset');
  assert.equal(settings.options.titleBarOverlay, undefined);
  assert.equal(settings.menu, undefined, 'no per-window menu on the Mac');
  // Local pages learn they are on the Mac from theme.css; the bar reserves the left side.
  const serve = sessions.get('persist:mawall-local').serve;
  assert.equal(await (await serve({ method: 'GET', url: 'mawall-local://desktop/theme.css' })).text(), THEME_CSS.dark + MAC_CSS);
  // Theme sync: background follows the panel; there is no overlay to recolor.
  appView.webContents.emit('did-change-theme-color', {}, '#f3efe7');
  assert.equal(main.background, '#f3efe7');
  assert.equal(lastState().theme, 'light');
  assert.equal(await (await serve({ method: 'GET', url: 'mawall-local://desktop/theme.css' })).text(), THEME_CSS.light + MAC_CSS);
  // F10 still opens the MaWall menu, under its button, after the traffic lights; it shows the ⌘ shortcuts.
  appView.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'F10' });
  assert.deepEqual([popups.at(-1).options.x, popups.at(-1).options.y], [84, 40]);
  const popup = (label) => popups.at(-1).template.find((item) => item.label === label);
  assert.deepEqual([popup('Dispositivos…').accelerator, popup('Recarregar tela…').accelerator, popup('Sair do MaWall').accelerator,
    popup('Tela cheia').accelerator], ['Cmd+,', 'Cmd+R', 'Cmd+Q', 'Ctrl+Cmd+F']);
  // The app menu zoom is MaWall's zoom: limited and reported in the bar.
  appMenuItem(menus, 'Visualizar', 'Ampliar').click();
  assert.equal(appView.webContents.zoom, 0.5);
  assert.equal(lastState().zoomPercent, 110);
  appMenuItem(menus, 'Visualizar', 'Tamanho original').click();
  assert.equal(appView.webContents.zoom, 0);
  appMenuItem(menus, 'MaWall', 'Sobre o MaWall').click();
  await settle();
  assert.equal(dialogs.at(-1)[1].message, 'MaWall para Mac test');
  assert.match(dialogs.at(-1)[1].detail, /instaladas neste Mac\.\nA aceitação pelo Mac não confirma/);
  assert.doesNotMatch(dialogs.at(-1)[1].detail, /Windows/);
  assert.deepEqual(windowsOnlyCalls, [], 'no Windows-only API, not even inside a try/catch');
});

test('macOS: closing only hides (Dock icon brings it back); ⌘Q asks the same questions as Sair do MaWall', async (t) => {
  const context = await bootWithPrinter(t, { platform: 'darwin', printerName: 'Caixa_B' });
  const { main, app, dialogs, responses, notifications, menus, print, release, submissions } = context;
  const printing = print();
  await settle();
  assert.equal(submissions[0].transport, 'lp', 'CUPS lp on the Mac');
  assert.equal(submissions[0].printerName, 'Caixa_B');
  assert.equal(main.close(), false);
  assert.equal(main.visible, false); assert.equal(main.destroyed, false);
  assert.equal(notifications.length, 1);
  assert.deepEqual(plain(notifications[0].options), { title: 'O MaWall continua aberto',
    body: 'Fechar só esconde a janela: ele segue no Dock e conectado. Para sair, use ⌘Q.', silent: true });
  app.emit('activate');
  assert.equal(main.visible, true, 'Dock click shows the window');
  main.close();
  assert.equal(notifications.length, 1, 'the notice appears once');
  const quit = appMenuItem(menus, 'MaWall', 'Sair do MaWall');
  assert.equal(quit.accelerator, 'Cmd+Q');
  quit.click();
  await settle();
  assert.equal(dialogs.at(-1)[1].title, 'Impressão em andamento');
  assert.equal(dialogs.at(-1)[0], main);
  assert.equal(main.visible, true, 'the question is shown with its window');
  assert.equal(app.quitted, undefined);
  context.appView.webContents.preventsUnload = true;
  responses.push(1, 0);
  quit.click();
  await settle();
  assert.deepEqual(dialogs.slice(-2).map(([, options]) => options.title), ['Impressão em andamento', 'Alterações não salvas']);
  assert.equal(app.quitted, undefined, 'stayed: unsaved changes');
  release({ status: 'submitted' });
  await printing;
  responses.push(1);
  quit.click();
  await settle();
  assert.equal(app.quitted, true);
  assert.equal(main.destroyed, true);
});

test('macOS: closing in full screen leaves full screen first, then hides; no menu bar icon still only hides', async (t) => {
  const full = await boot(t, { platform: 'darwin' });
  full.main.setFullScreen(true);
  assert.equal(full.main.close(), false);
  assert.equal(full.main.fullScreen, false);
  assert.equal(full.main.visible, false);
  assert.equal(full.main.destroyed, false);
  const noIcon = await boot(t, { platform: 'darwin', trayFails: true });
  assert.equal(noIcon.main.close(), false);
  await settle();
  assert.equal(noIcon.app.quitCalls, 0, 'the Dock keeps it reachable');
  assert.equal(noIcon.main.visible, false);
  noIcon.app.emit('activate');
  assert.equal(noIcon.main.visible, true);
});

test('macOS: logging out or shutting down never waits for MaWall, even with a print and unsaved changes', async (t) => {
  const quiet = await bootWithPrinter(t, { platform: 'darwin', printerName: 'Caixa_B' });
  void quiet.print();
  await settle();
  quiet.appView.webContents.preventsUnload = true;
  const before = quiet.dialogs.length;
  quiet.powerMonitor.emit('shutdown', { preventDefault() {} });
  await settle();
  assert.equal(quiet.dialogs.length, before, 'no question at all');
  assert.equal(quiet.app.quitted, true);
  assert.equal(quiet.main.destroyed, true);
  assert.ok(fs.existsSync(quiet.stateFile));
  quiet.release({ status: 'submitted' });
  // The system asked to quit first (question on screen), then announced the shutdown: it goes through.
  const asking = await bootWithPrinter(t, { platform: 'darwin', printerName: 'Caixa_B' });
  void asking.print();
  await settle();
  asking.app.quit();
  await settle();
  assert.equal(asking.dialogs.at(-1)[1].title, 'Impressão em andamento');
  asking.powerMonitor.emit('shutdown', { preventDefault() {} });
  await settle();
  assert.equal(asking.app.quitted, true);
  asking.release({ status: 'submitted' });
});

test('macOS: the installer quit argument means nothing; --mawall-open=devices still opens Dispositivos', async (t) => {
  const context = await boot(t, { platform: 'darwin', argv: [MAC_EXE, '--mawall-quit=installer'] });
  assert.equal(context.app.quitCalls, 0);
  assert.equal(context.main.visible, true);
  context.main.close();
  context.app.emit('second-instance', {}, [MAC_EXE, '--mawall-quit=installer'], '/');
  await settle();
  assert.equal(context.app.quitCalls, 0);
  assert.equal(context.main.visible, true, 'only brings the window back');
  context.app.emit('second-instance', {}, [MAC_EXE, '--mawall-open=devices'], '/');
  await settle();
  assert.ok(context.settingsWindow());
});

test('macOS: an uncertain print badges the Dock with "!" until acknowledged; the questions say Mac', async (t) => {
  const context = await bootWithPrinter(t, { platform: 'darwin', outcome: 'uncertain', printerName: 'Caixa_B' });
  const { app, main, ipc, appView, responses, settingsWindow, dialogs, lastState } = context;
  const result = await context.print();
  assert.equal(result.status, 'uncertain');
  assert.equal(app.dock.badges.at(-1), '!');
  assert.equal(main.overlayIcons.length, 0, 'no taskbar overlay on the Mac');
  assert.equal(lastState().printers.pending.cashier, 1);
  await ipc.get('mawall:settings:open')(eventFor(appView.webContents));
  responses.push(1);
  await ipc.get('mawall:journal:acknowledge')(eventFor(settingsWindow().webContents), result.attemptId);
  assert.equal(dialogs.at(-1)[1].message, 'Você conferiu o papel e a fila de impressão do Mac?');
  assert.equal(app.dock.badges.at(-1), '');
  assert.deepEqual(context.windowsOnlyCalls, [], 'no taskbar overlay attempt');
});

test('macOS: only valid CUPS queues are listed; a missing one is reported as not installed on the Mac', async (t) => {
  const { appView, ipc } = await boot(t, { platform: 'darwin' });
  const contents = appView.webContents;
  contents.printers = [{ name: 'EPSON_TM_T20', displayName: 'EPSON TM-T20' }, { name: 'Caixa 1' }, { name: '-oraw' },
    { name: 'fila/instancia' }, { name: '_192_168_0_40' }];
  const list = plain(await ipc.get('mawall:printers:list')(eventFor(contents)));
  assert.deepEqual(list.map((printer) => printer.name), ['EPSON_TM_T20', '_192_168_0_40']);
  assert.equal(list[0].displayName, 'EPSON TM-T20');
  await assert.rejects(ipc.get('mawall:routes:set')(eventFor(contents), 'cashier', 'Caixa 1'), /não está instalada no Mac\./);
});

// ---------------------------------------------------------------------------------------------
// Desempenho (auditoria/desktop-mac-20261004-desempenho/shell.md): o Windows fica como sempre;
// o Mac pausa o painel escondido, junta o redimensionamento por quadro e mede a si mesmo.

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('Windows keeps the panel always running and every resize applied at once; no Mac-only tuning', async (t) => {
  const { app, appView, chromeView, main, ipc, preconnects, timers } = await boot(t, { arch: 'x64' });
  assert.equal(appView.options.webPreferences.backgroundThrottling, false);
  assert.equal(appView.options.webPreferences.additionalArguments, undefined, 'the preload is never asked about auto-print');
  assert.deepEqual(app.switches, [], 'no Chromium switch on Windows');
  assert.deepEqual(preconnects, []);
  // Even if a report arrived, Windows never touches the panel's throttling.
  await ipc.get('mawall:panel:auto-print')(eventFor(appView.webContents), true);
  appView.webContents.mainFrame.url = `${APP_URL}app/orders`;
  appView.webContents.emit('did-navigate-in-page', {}, `${APP_URL}app/orders`, true);
  await ipc.get('mawall:panel:auto-print')(eventFor(appView.webContents), false);
  assert.deepEqual(appView.webContents.throttlingCalls, []);
  assert.equal(appView.webContents.throttling, false);
  // Each resize lands at once, as before; an unchanged size asks nothing more of Chromium.
  const before = { app: appView.boundsCalls, chrome: chromeView.boundsCalls, visible: chromeView.visibleCalls ?? 0 };
  main.resize(1300, 820);
  assert.deepEqual(appView.bounds, { x: 0, y: 40, width: 1300, height: 780 });
  assert.deepEqual(chromeView.bounds, { x: 0, y: 0, width: 1300, height: 40 });
  main.emit('resize');
  main.emit('resize');
  assert.equal(appView.boundsCalls - before.app, 1);
  assert.equal(chromeView.boundsCalls - before.chrome, 1);
  assert.equal((chromeView.visibleCalls ?? 0) - before.visible, 0, 'the bar is not told again that it is visible');
  main.resize(1300, 700);
  assert.equal(chromeView.boundsCalls - before.chrome, 1, 'height only: the bar keeps its bounds');
  assert.deepEqual(appView.bounds, { x: 0, y: 40, width: 1300, height: 660 });
  assert.equal(timers.some((timer) => timer.ms === 16), false, 'no frame timer on Windows');
});

test('macOS: the panel pauses when hidden unless Pedidos auto-print is on; the switch comes from the preload', async (t) => {
  const { app, appView, chromeView, ipc, preconnects } = await boot(t, { platform: 'darwin' });
  const panel = appView.webContents;
  // It opens like on Windows (a page loading behind a still-hidden window was 1.7 s slower)...
  assert.equal(appView.options.webPreferences.backgroundThrottling, false);
  assert.deepEqual(plain(appView.options.webPreferences.additionalArguments), ['--mawall-report=auto-print']);
  // ...and once the panel has loaded, Chromium may pause it when the window leaves the front.
  assert.equal(panel.throttling, true, 'Chromium may pause the hidden panel');
  assert.deepEqual(panel.throttlingCalls, [true]);
  // The connection to the server opens before the window and its views are built.
  assert.deepEqual(plain(preconnects), [['persist:mawall', { url: APP_URL, numSockets: 1 }]]);
  assert.deepEqual(plain(app.switches), [['process-per-site']], 'architecture unknown: no Intel switch');
  const report = (value) => ipc.get('mawall:panel:auto-print')(eventFor(panel), value);
  const go = (url) => { panel.mainFrame.url = url; panel.emit('did-navigate-in-page', {}, url, true); };
  await report(true);
  assert.equal(panel.throttling, true, 'switch on, but not on Pedidos: nothing to print, so it may pause');
  go(`${APP_URL}app/orders`);
  assert.equal(panel.throttling, false, 'Pedidos with auto-print keeps running in the Dock');
  go(`${APP_URL}app/kitchen`);
  assert.equal(panel.throttling, true);
  go(`${APP_URL}app/orders`);
  assert.equal(panel.throttling, false);
  await report(false);
  assert.equal(panel.throttling, true, 'switch off: pauses again');
  await report(true);
  assert.equal(panel.throttling, false);
  // A subframe navigation decides nothing; a full navigation away from the panel pauses.
  panel.emit('did-navigate-in-page', {}, `${APP_URL}app/kitchen`, false);
  assert.equal(panel.throttling, false);
  const calls = panel.throttlingCalls.length;
  await report(true);
  assert.equal(panel.throttlingCalls.length, calls, 'same decision: Chromium is not asked again');
  // Only the panel may report, and only a boolean.
  await assert.rejects(report('1'));
  await assert.rejects(report(1));
  await assert.rejects(ipc.get('mawall:panel:auto-print')(eventFor(panel)));
  await assert.rejects(ipc.get('mawall:panel:auto-print')(eventFor(chromeView.webContents), true));
  // A network drop with auto-print on: the static unavailable page keeps the decision, so the panel
  // that comes back reloads still running (it may be in the Dock); then the screen decides again.
  panel.mainFrame.url = UNAVAILABLE_URL;
  panel.emit('did-navigate', {}, UNAVAILABLE_URL);
  assert.equal(panel.throttling, false, 'the unavailable page decides nothing');
  await assert.rejects(report(true), 'the local page is not the panel');
  panel.mainFrame.url = `${APP_URL}app/orders`;
  panel.emit('did-navigate', {}, `${APP_URL}app/orders`);
  assert.equal(panel.throttling, false);
  go(`${APP_URL}app/kitchen`);
  assert.equal(panel.throttling, true);
  panel.mainFrame.url = UNAVAILABLE_URL;
  panel.emit('did-navigate', {}, UNAVAILABLE_URL);
  assert.equal(panel.throttling, true, 'and keeps a pause too');
});

test('macOS: nothing pauses the panel before its first load; the unavailable page leaves it as it is', async (t) => {
  const { appView, ipc } = await boot(t, { platform: 'darwin', holdApp: (contents) => { contents.holding = (url) => url === APP_URL; } });
  const panel = appView.webContents;
  assert.equal(panel.throttling, false, 'still loading behind the window that is about to appear');
  panel.emit('did-navigate', {}, APP_URL);
  panel.emit('did-navigate-in-page', {}, `${APP_URL}app/kitchen`, true);
  assert.deepEqual(panel.throttlingCalls, []);
  panel.release();
  await settle();
  assert.equal(panel.throttling, true);
  // Pedidos with the switch on keeps it running, as soon as the page reports.
  panel.mainFrame.url = `${APP_URL}app/orders`;
  await ipc.get('mawall:panel:auto-print')(eventFor(panel), true);
  panel.emit('did-navigate-in-page', {}, `${APP_URL}app/orders`, true);
  assert.equal(panel.throttling, false);
  // Server down at start: the static unavailable page keeps the opening state; the panel that
  // comes back on a retry turns the rule on.
  const offline = await boot(t, { platform: 'darwin', holdApp: (contents) => { contents.failing = (url) => url === APP_URL; } });
  const contents = offline.appView.webContents;
  assert.equal(contents.getURL(), UNAVAILABLE_URL);
  assert.equal(contents.throttling, false);
  contents.failing = null;
  await offline.ipc.get('mawall:retry')(eventFor(contents));
  assert.equal(contents.getURL(), APP_URL);
  assert.equal(contents.throttling, true);
});

test('macOS: live resize lands at most once per frame; the first at once, the rest of the frame at its end', async (t) => {
  const clock = { now: 50_000 };
  const { main, appView, chromeView, fire, lastState } = await boot(t, { platform: 'darwin', clock });
  const calls = appView.boundsCalls;
  main.resize(1200, 800);
  assert.deepEqual(appView.bounds, { x: 0, y: 40, width: 1200, height: 760 }, 'no delay for the first resize');
  clock.now += 4; main.resize(1210, 805);
  clock.now += 4; main.resize(1220, 810);
  clock.now += 4; main.resize(1230, 815);
  assert.deepEqual(appView.bounds, { x: 0, y: 40, width: 1200, height: 760 });
  clock.now += 16;
  fire(16);
  assert.deepEqual(appView.bounds, { x: 0, y: 40, width: 1230, height: 775 }, 'the last size of the frame');
  assert.deepEqual(chromeView.bounds, { x: 0, y: 0, width: 1230, height: 40 });
  assert.equal(appView.boundsCalls - calls, 2, 'four resizes, two layouts');
  // Full screen after a whole frame: applied at once, the bar hides and the state follows.
  clock.now += 100;
  main.setFullScreen(true);
  assert.equal(chromeView.visible, false);
  assert.deepEqual(appView.bounds, { x: 0, y: 0, width: 1230, height: 815 });
  assert.equal(lastState().fullScreen, true);
  // Closing the window drops a pending layout.
  clock.now += 100;
  main.resize(1100, 700);
  clock.now += 2;
  main.resize(1000, 700);
  main.emit('closed');
  assert.throws(() => fire(16), /pending 16 ms timer/);
});

test('macOS: the panel request goes out first and the window appears at once; Windows still waits for the bar and the opening screen', async (t) => {
  // As in real life, all three pages are still loading when the window may appear.
  const holdApp = (contents) => { contents.holding = (url) => url === APP_URL; };
  const order = [];
  const holdLocal = (contents) => {
    const held = contents.holding;
    contents.holding = (url) => url === BOOT_URL || url === TITLEBAR_URL || Boolean(held?.(url));
    const load = contents.loadURL;
    contents.loadURL = (url) => { order.push(url); return load(url); };
  };
  const mac = await boot(t, { platform: 'darwin', holdApp, onView: holdLocal });
  assert.equal(mac.main.visible, true, 'window, views and opening screen already have the theme background');
  assert.equal(mac.main.options.backgroundColor, '#171719', 'the dark canvas of the saved or system theme, never white');
  assert.ok(mac.views.every((view) => view.background === '#171719'));
  assert.equal(mac.chromeView.webContents.getURL(), '', 'the bar was still loading');
  assert.equal(mac.bootView.webContents.getURL(), '', 'the opening screen was still loading');
  assert.deepEqual(order, [APP_URL, TITLEBAR_URL, BOOT_URL], 'the network request leaves before the local pages');
  assert.ok(Array.isArray(mac.menus.application?.template), 'the Mac app menu is in place');
  assert.equal(mac.timers.some((timer) => timer.ms === 1500), false, 'nothing waits for the bar');
  assert.equal(mac.trays.length, 1);
  // Windows: same order and the same wait as always.
  order.length = 0;
  const windows = await boot(t, { holdApp, onView: holdLocal });
  assert.equal(windows.main.visible, false);
  assert.deepEqual(order, [APP_URL, TITLEBAR_URL, BOOT_URL]);
  windows.fire(1500);
  await settle();
  assert.equal(windows.main.visible, true);
});

test('macOS: the opening screen leaves when the panel has drawn its first frame, never later than 1 s', async (t) => {
  let drawFrame;
  const mac = await boot(t, { platform: 'darwin', holdApp: (contents) => {
    contents.holding = (url) => url === APP_URL;
    contents.probeAnswer = new Promise((resolve) => { drawFrame = resolve; });
  } });
  const panel = mac.appView.webContents;
  panel.release();
  await settle();
  assert.equal(mac.lastState().connection, 'ready', 'the bar already says the panel is ready');
  assert.equal(mac.bootView.webContents.destroyed, false, 'loaded, but nothing drawn yet: the logo stays');
  const [world, scripts] = panel.isolatedScripts.at(-1);
  assert.equal(world, 1082, 'an isolated world: the panel never sees it');
  assert.match(scripts[0].code, /requestAnimationFrame/);
  drawFrame({});
  await settle();
  assert.equal(mac.bootView.webContents.destroyed, true);
  assert.deepEqual(mac.main.contentView.children, [mac.appView, mac.chromeView]);
  // A panel that never draws (busy, hung) does not hold the opening screen.
  const hung = await boot(t, { platform: 'darwin', holdApp: (contents) => {
    contents.holding = (url) => url === APP_URL;
    contents.probeAnswer = new Promise(() => {});
  } });
  hung.appView.webContents.release();
  await settle();
  assert.equal(hung.bootView.webContents.destroyed, false);
  hung.fire(1000);
  await settle();
  assert.equal(hung.bootView.webContents.destroyed, true);
  // Server down: the local unavailable page draws at once and the opening screen leaves.
  const offline = await boot(t, { platform: 'darwin', holdApp: (contents) => { contents.failing = (url) => url === APP_URL; } });
  assert.equal(offline.appView.webContents.getURL(), UNAVAILABLE_URL);
  assert.equal(offline.bootView.webContents.destroyed, true);
  // Windows: removed at did-finish-load, as always, with no script in the panel.
  const windows = await boot(t, { holdApp: (contents) => { contents.holding = (url) => url === APP_URL; } });
  windows.appView.webContents.release();
  await settle();
  assert.equal(windows.bootView.webContents.destroyed, true);
  assert.deepEqual(windows.appView.webContents.isolatedScripts, []);
});

test('Mac: one process per site (bar, opening and Dispositivos together; the service worker inside the panel); Intel also asks for the discrete GPU', async (t) => {
  assert.deepEqual(plain((await boot(t, { platform: 'darwin', arch: 'x64' })).app.switches), [['process-per-site'], ['force_high_performance_gpu']]);
  assert.deepEqual(plain((await boot(t, { platform: 'darwin', arch: 'arm64' })).app.switches), [['process-per-site']]);
  assert.deepEqual((await boot(t, { arch: 'x64' })).app.switches, [], 'Windows keeps its process model');
});

test('macOS: the Intel app on an Apple chip says so once, after the panel opens, with the download page', async (t) => {
  const first = await boot(t, { platform: 'darwin', rosetta: true, responses: [1] });
  await settle();
  const notices = (context) => context.dialogs.filter(([, options]) => options.title === 'MaWall para chip Apple');
  assert.equal(notices(first).length, 1);
  const [parent, notice] = notices(first)[0];
  assert.equal(parent, first.main, 'a sheet on the MaWall window');
  assert.equal(notice.message, 'Este Mac tem chip Apple: baixe a versão para chip Apple');
  assert.equal(notice.detail, undefined, 'the notice is the message alone: two lines at most');
  assert.ok(notice.message.length <= 100);
  assert.deepEqual(plain(notice.buttons), ['Agora não', 'Baixar versão para chip Apple']);
  assert.deepEqual(first.external, ['https://www.mawall.com.br/baixar#mac']);
  assert.equal(JSON.parse(fs.readFileSync(first.stateFile, 'utf8')).rosettaNoticeShown, true);
  // Already shown: never again. Native apps, Windows and Apple-chip builds: never.
  const again = await boot(t, { platform: 'darwin', rosetta: true, windowState: { version: 1, rosettaNoticeShown: true } });
  await settle();
  assert.equal(notices(again).length, 0);
  for (const options of [{ platform: 'darwin', rosetta: false }, { platform: 'darwin' }, { rosetta: true }]) {
    const context = await boot(t, options);
    await settle();
    assert.equal(notices(context).length, 0, JSON.stringify(options));
    assert.deepEqual(context.external, []);
  }
  const declined = await boot(t, { platform: 'darwin', rosetta: true, responses: [0] });
  await settle();
  assert.equal(notices(declined).length, 1);
  assert.deepEqual(declined.external, [], '"Agora não" opens nothing');
});

test('Diagnóstico de desempenho measures for 5 s, copies plain text without personal data and confirms in two lines', async (t) => {
  let reads = 0;
  let context = null;
  const clock = { now: 1_000_000 };
  context = await boot(t, { platform: 'darwin', clock, metrics: () => {
    reads++;
    const panelPid = context?.appView.webContents.pid;
    return [{ pid: panelPid, type: 'Tab', cpu: { cumulativeCPUUsage: reads === 1 ? 10 : 12, percentCPUUsage: 1 },
      memory: { workingSetSize: 300 * 1024 } },
    { pid: 1, type: 'GPU', cpu: { cumulativeCPUUsage: reads === 1 ? 4 : 5 }, memory: { workingSetSize: 100 * 1024 } }];
  } });
  const { appView, menus, clipboard, dialogs, fire, timers } = context;
  appView.webContents.mainFrame.url = `${APP_URL}app/orders/abc?cliente=Maria`;
  const item = appMenuItem(menus, 'MaWall', 'Diagnóstico de desempenho');
  item.click();
  item.click();
  await settle();
  assert.equal(timers.filter((timer) => timer.ms === 5000 && !timer.fired).length, 1, 'a second click joins the running measurement');
  assert.equal(clipboard.texts.length, 0, 'nothing is copied before the 5 s');
  clock.now += 5000;
  fire(5000);
  await settle();
  assert.equal(clipboard.texts.length, 1);
  const [text] = clipboard.texts;
  assert.match(text, /^MaWall — diagnóstico de desempenho\n/);
  assert.match(text, /App: MaWall test para Mac/);
  assert.match(text, /Painel: \/app\/orders · visível · 60 quadros\/s entregues em 3 s · animações rodando: 2 \(infinitas: 1\) de 3/);
  assert.match(text, /Painel com a janela escondida: pausado pelo Chromium \(impressão automática de Pedidos desligada\)/);
  assert.match(text, /Painel ocupado em 3 s: 1 tarefas longas \(80 ms\) · 2 quadros lentos \(pior: 120 ms\)/);
  assert.match(text, /GPU \(placas\): 8086:3ea5 \(ativa\)/);
  assert.match(text, /Computador: MacBookPro15\.2/);
  assert.match(text, / {2}Painel \(Tab\): 40% · 300 MB/);
  assert.doesNotMatch(text, /Maria|abc|cliente/, 'only the section of the panel address');
  assert.doesNotMatch(text, new RegExp(escapeRegExp(os.userInfo().username), 'i'));
  assert.doesNotMatch(text, new RegExp(escapeRegExp(os.hostname()), 'i'));
  // On the Mac the first isolated script is the opening screen's wait for the panel's first frame (1082).
  assert.equal(appView.webContents.isolatedScripts.at(-1)[0], 1081, 'measured in an isolated world, not in the panel world');
  const confirmation = dialogs.at(-1)[1];
  assert.deepEqual(plain({ title: confirmation.title, message: confirmation.message, detail: confirmation.detail }),
    { title: 'Diagnóstico de desempenho', message: 'Diagnóstico copiado.', detail: 'Cole o texto na conversa com o suporte do MaWall.' });
  // Windows: the same item sits in the MaWall menu of the bar; a busy panel only loses its own line.
  const windows = await boot(t);
  windows.appView.webContents.probeAnswer = new Error('busy');
  await windows.ipc.get('mawall:chrome:action')(eventFor(windows.chromeView.webContents), 'menu', { x: 8, y: 40 });
  windows.popups.at(-1).template.find((entry) => entry.label === 'Diagnóstico de desempenho').click();
  await settle();
  windows.fire(5000);
  await settle();
  assert.match(windows.clipboard.texts[0], /App: MaWall test para Windows/);
  assert.match(windows.clipboard.texts[0], /Painel: \/ · medição indisponível \(o painel não respondeu\)/);
  assert.match(windows.clipboard.texts[0], /Painel com a janela escondida: segue rodando \(Windows: sempre/);
  assert.equal(windows.dialogs.at(-1)[1].message, 'Diagnóstico copiado.');
});

// Erro ao sair (04/10, auditoria/desktop-mac-20261004-desempenho/erro-ao-sair.md): no Electron 44 a
// view do painel responde webContents undefined assim que o painel fecha, e o painel fecha ANTES
// da janela (releasePanel). O 'closed' da janela lia view.webContents.isDestroyed() e lançava
// TypeError: a caixa "A JavaScript error occurred in the main process" ficava na tela ao sair.
test('quitting with Electron 44 views (panel contents gone before the window) reaches the end on every path, Windows and Mac', async (t) => {
  const sair = (context) => context.trays[0].menu.template.at(-1).click();
  const paths = [
    ['win32', 'tray', sair],
    ['win32', 'MaWall menu of the bar', async (context) => {
      await context.ipc.get('mawall:chrome:action')(eventFor(context.chromeView.webContents), 'menu', { x: 8, y: 40 });
      context.popups.at(-1).template.find((entry) => entry.label === 'Sair do MaWall').click();
    }],
    ['win32', 'installer', (context) => context.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', '--mawall-quit=installer'], 'C:\\')],
    ['win32', 'closed to the tray, then Sair', (context) => { context.main.close(); sair(context); }],
    ['win32', 'two clicks', (context) => { sair(context); sair(context); }],
    ['win32', 'leave without saving', (context) => { context.appView.webContents.preventsUnload = true; context.responses.push(1); sair(context); }],
    ['win32', 'still loading', sair, { holdApp: (contents) => { contents.holding = (url) => url === APP_URL; } }],
    ['darwin', '⌘Q', (context) => appMenuItem(context.menus, 'MaWall', 'Sair do MaWall').click()],
    ['darwin', 'menu bar icon', sair],
    ['darwin', 'closed to the Dock, then ⌘Q', (context) => { context.main.close(); appMenuItem(context.menus, 'MaWall', 'Sair do MaWall').click(); }],
  ];
  for (const [platform, name, quit, extra] of paths) {
    const context = await boot(t, { platform, realViewContents: true, ...extra });
    const panel = context.appView.webContents;
    const bar = context.chromeView.webContents;
    await quit(context);
    await settle();
    assert.equal(panel.destroyed, true, `${platform} ${name}: the panel got its beforeunload and closed`);
    assert.equal(context.appView.webContents, undefined, `${platform} ${name}: like Electron 44, the view lost its contents`);
    assert.equal(context.app.quitted, true, `${platform} ${name}: the exit reached the end`);
    assert.equal(context.main.destroyed, true, `${platform} ${name}`);
    assert.equal(bar.destroyed, true, `${platform} ${name}: no renderer left behind`);
  }
});

test('between the panel closing and the window closing, the bar still answers instead of throwing', async (t) => {
  const { appView, chromeView, ipc } = await boot(t, { realViewContents: true });
  const panel = appView.webContents;
  panel.close();
  assert.equal(appView.webContents, undefined);
  // The bar's zoom reset reaches a panel that is gone: nothing to zoom, no TypeError in the main process.
  await ipc.get('mawall:chrome:action')(eventFor(chromeView.webContents), 'zoom-reset');
  await assert.rejects(ipc.get('mawall:printers:list')(eventFor(panel)), /não autorizada/);
});

test('last-resort quit guard: nothing changes while working; once leaving is decided an error goes to the log, never to a dialog', async (t) => {
  const context = await boot(t);
  const { app, main, trays, responses, processEvents, userData } = context;
  const listeners = () => [processEvents.listenerCount('uncaughtException'), processEvents.listenerCount('unhandledRejection')];
  const atBeforeQuit = [];
  app.on('before-quit', () => atBeforeQuit.push(processEvents.listenerCount('uncaughtException')));
  // Working: an error keeps Electron's own dialog (one listener of ours would silence it).
  assert.deepEqual(listeners(), [0, 0]);
  main.close();
  assert.deepEqual(listeners(), [0, 0], 'closing to the tray is not leaving');
  context.appView.webContents.preventsUnload = true;
  trays[0].menu.template.at(-1).click();
  await settle();
  assert.equal(app.quitted, undefined);
  assert.deepEqual(listeners(), [0, 0], 'staying after "Sair mesmo assim?" is still working');
  responses.push(1);
  trays[0].menu.template.at(-1).click();
  await settle();
  assert.equal(app.quitted, true);
  // Stay, then Sair (panel asked), then the quit that decides to leave (and window-all-closed's own quit).
  assert.deepEqual(atBeforeQuit.slice(0, 3), [0, 0, 1], 'armed in the before-quit that decides to leave, not before');
  assert.deepEqual(listeners(), [1, 1], 'armed once');
  processEvents.emit('uncaughtException', new TypeError('teste: erro durante a saída'));
  processEvents.emit('unhandledRejection', 'motivo sem Error');
  const log = fs.readFileSync(path.join(userData, 'mawall-saida.log'), 'utf8');
  assert.match(log, /^\d{4}-\d\d-\d\dT[\d:.]+Z uncaughtException MaWall test Windows\nTypeError: teste: erro durante a saída\n/);
  assert.match(log, /unhandledRejection MaWall test Windows\nValor não-Error: "motivo sem Error"\n/);
  // Restart Manager: the close that follows the shutdown query is the exit itself; armed right there.
  const closing = await boot(t);
  let armedWhenClosed;
  closing.main.once('closed', () => { armedWhenClosed = closing.processEvents.listenerCount('uncaughtException'); });
  closing.main.emit('query-session-end', { reasons: ['close-app'] });
  assert.equal(closing.main.close(), true);
  assert.equal(armedWhenClosed, 1);
  // Mac: shutting down goes through the same close.
  const mac = await boot(t, { platform: 'darwin' });
  mac.powerMonitor.emit('shutdown', { preventDefault() {} });
  await settle();
  assert.equal(mac.app.quitted, true);
  assert.deepEqual([mac.processEvents.listenerCount('uncaughtException'), mac.processEvents.listenerCount('unhandledRejection')], [1, 1]);
});


test('--mawall-no-user-tasks skips only Jump List registration; defaults and malformed flags retain it', async (t) => {
  const { NO_USER_TASKS_ARGUMENT, requestsNoUserTasks, userTasks } = require('../src/tray.cjs');
  assert.equal(NO_USER_TASKS_ARGUMENT, '--mawall-no-user-tasks');
  assert.equal(requestsNoUserTasks(['MaWall.exe', NO_USER_TASKS_ARGUMENT]), true);
  const malformed = ['--mawall-no-user-tasks=1', '--mawall-no-user-tasks ', '--mawall-no-user-task',
    '--MAWALL-NO-USER-TASKS', '-mawall-no-user-tasks', 'x--mawall-no-user-tasks', '--mawall-no-user-tasks\0'];
  for (const argv of [undefined, null, NO_USER_TASKS_ARGUMENT, [], ...malformed.map(value => [value])]) {
    assert.equal(requestsNoUserTasks(argv), false);
  }
  for (const [name, args, skip] of [['default', [], false], ['malformed', malformed, false], ['opt-out', [NO_USER_TASKS_ARGUMENT], true]]) {
    const context = await boot(t, { argv: ['C:\\MaWall\\MaWall.exe', ...args] });
    assert.equal(context.app.isPackaged, true, `${name}: no development-mode substitution`);
    assert.deepEqual(context.app.tasks, skip ? null : userTasks('C:\\MaWall\\MaWall.exe'), name);
    assert.deepEqual(context.app.userModelIds, ['com.mawall.desktop'], `${name}: process identity unchanged`);
    assert.equal(context.main.visible, true, name);
    assert.equal(context.trays.length, 1, `${name}: the real tray remains available`);
    assert.equal(context.notifications.length, 0, `${name}: start does not create a notification`);
    assert.equal(context.appView.webContents.getURL(), APP_URL, `${name}: same real application navigation`);
    assert.deepEqual([...context.sessions.keys()].sort(), ['persist:mawall', 'persist:mawall-local']);
    await assert.rejects(context.ipc.get('mawall:chrome:state')(eventFor(context.appView.webContents)), /não autorizada/);
    context.app.quit(); await settle();
    assert.equal(context.app.quitted, true, name);
  }
});

for (const skip of [false, true]) {
  test(`Jump List opt-out ${skip}: installer quit preserves both print and unsaved-change decisions`, async (t) => {
    const args = skip ? ['--mawall-no-user-tasks'] : [];
    const context = await bootWithPrinter(t, { argv: ['C:\\MaWall\\MaWall.exe', ...args], realViewContents: true });
    const panel = context.appView.webContents;
    panel.preventsUnload = true;
    const sending = context.print(); await settle();
    context.app.quit(); await settle();
    assert.equal(context.dialogs.at(-1)[1].title, 'Impressão em andamento');
    assert.equal(context.app.quitted, undefined, 'waiting for the print keeps the app alive');
    assert.equal(panel.closeCalls.length, 0, 'the panel cannot bypass the print decision');
    assert.equal(context.processEvents.listenerCount('uncaughtException'), 0, 'quit guard is not armed while staying');
    context.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', ...args, '--mawall-quit=installer'], 'C:\\');
    await settle();
    assert.equal(context.dialogs.at(-1)[1].title, 'Atualização aguardando conferência');
    assert.equal(context.app.quitted, undefined, 'installer cannot override an in-flight print');
    assert.equal(panel.closeCalls.length, 0, 'installer does not release the panel with an in-flight print');
    context.release({ status: 'submitted' }); await sending;
    context.responses.push(0);
    context.app.emit('second-instance', {}, ['C:\\MaWall\\MaWall.exe', ...args, '--mawall-quit=installer'], 'C:\\');
    await settle();
    assert.equal(context.dialogs.at(-1)[1].message, 'O painel tem alterações não salvas. Sair mesmo assim?');
    assert.equal(context.app.quitted, undefined, 'declining data loss cancels update handoff');
    assert.equal(panel.destroyed, false);
    assert.equal(context.processEvents.listenerCount('uncaughtException'), 0);
    context.responses.push(1);
    context.app.quit(); await settle();
    assert.equal(context.dialogs.at(-1)[1].title, 'Alterações não salvas');
    assert.equal(context.app.quitted, true);
    assert.equal(context.main.destroyed, true);
    assert.equal(context.appView.webContents, undefined, 'real Electron 44 view shape after closing');
    assert.equal(context.processEvents.listenerCount('uncaughtException'), 1);
    assert.equal(context.submissions.length, 1, 'there is no automatic resubmission');
  });

  test(`Jump List opt-out ${skip}: quitting during load reaches natural lifecycle completion`, async (t) => {
    const args = skip ? ['--mawall-no-user-tasks'] : [];
    const context = await boot(t, { argv: ['C:\\MaWall\\MaWall.exe', ...args], realViewContents: true,
      holdApp: contents => { contents.holding = url => url === APP_URL; } });
    const panel = context.appView.webContents;
    assert.equal(panel.getURL(), '', 'application load really remains pending in the source harness');
    context.trays[0].menu.template.at(-1).click(); await settle();
    assert.equal(context.app.quitted, true);
    assert.equal(context.main.destroyed, true);
    assert.equal(context.appView.webContents, undefined);
    assert.equal(panel.destroyed, true);
  });
}
