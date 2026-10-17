'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { APP_URL, SETTINGS_URL, UNAVAILABLE_URL, TITLEBAR_URL, BOOT_URL, authorizeSender, validateChromeAction, isAppUrl,
  isExternalHttps, decodeEscPos, validateRoutes, MAX_PRINT_BYTES } = require('../src/security.cjs');
const { registerIpc } = require('../src/ipc.cjs');
const { installPermissions } = require('../src/permissions.cjs');

function windowAt(url) {
  const webContents = { mainFrame: { url }, getURL: () => url };
  return { isDestroyed: () => false, webContents };
}
function eventFor(win) { return { sender: win.webContents, senderFrame: win.webContents.mainFrame }; }

test('IPC verifies exact origin, owning WebContents and actual top frame', () => {
  const win = windowAt(APP_URL);
  const windows = { app: () => win };
  assert.doesNotThrow(() => authorizeSender(eventFor(win), windows, ['app']));
  assert.throws(() => authorizeSender({ ...eventFor(win), senderFrame: { url: APP_URL } }, windows, ['app']));
  assert.throws(() => authorizeSender(eventFor(windowAt(APP_URL)), windows, ['app']));
  for (const url of ['http://restaurant-os.up.railway.app/', 'https://restaurant-os.up.railway.app.evil.test/',
    'https://restaurant-os.up.railway.app:444/', 'https://user@restaurant-os.up.railway.app/', 'file:///settings.html', 'null']) {
    assert.equal(isAppUrl(url), false, url);
    win.webContents.mainFrame.url = url;
    assert.throws(() => authorizeSender(eventFor(win), windows, ['app']));
  }
});

test('local IPC rejects query/hash variants and remote windows', () => {
  const win = windowAt(SETTINGS_URL);
  assert.doesNotThrow(() => authorizeSender(eventFor(win), { settings: () => win }, ['settings']));
  win.webContents.mainFrame.url += '?fake=1';
  assert.throws(() => authorizeSender(eventFor(win), { settings: () => win }, ['settings']));
  assert.throws(() => authorizeSender(eventFor(windowAt(APP_URL)), { settings: () => win }, ['settings']));
});

test('external opener accepts only bounded HTTPS URLs without credentials', () => {
  assert.equal(isExternalHttps('https://example.com/a'), true);
  for (const url of ['javascript:alert(1)', 'file:///a', 'http://example.com/', 'https://u:p@example.com/', 'https://example.com/' + 'a'.repeat(4096)]) {
    assert.equal(isExternalHttps(url), false);
  }
});

test('ESC/POS parser supports the server encoder and limits hardware vocabulary', () => {
  const bytes = Buffer.from([27, 64, 27, 116, 3, 27, 69, 1, 29, 33, 17, 27, 97, 1,
    65, 130, 10, 27, 100, 4, 29, 86, 66, 0]);
  assert.deepEqual(decodeEscPos(bytes.toString('base64'), 'cashier'), bytes);
  assert.deepEqual(decodeEscPos(bytes.toString('base64'), 'kitchen'), bytes);
  for (const invalid of ['', 'abc', 'YQ==\n', 'YR==', '____', Buffer.from([65, 27, 112, 0, 30, 250]).toString('base64'),
    Buffer.from([27, 112, 0, 25, 250]).toString('base64'), Buffer.from([65, 27, 112, 0, 25, 250]).toString('base64'), Buffer.from([65, 27]).toString('base64'),
    Buffer.from([65, 16, 20, 1, 0, 1]).toString('base64'), Buffer.alloc(MAX_PRINT_BYTES + 1, 65).toString('base64')]) {
    assert.throws(() => decodeEscPos(invalid, 'cashier'), invalid.slice(0, 20));
  }
  assert.throws(() => decodeEscPos('QQ==', 'admin'));
});

test('route schema rejects unknown roles, control characters and nonstring values', () => {
  assert.deepEqual(validateRoutes({ kitchen: 'EPSON kitchen', cashier: '\\\\server\\cashier' }), { kitchen: 'EPSON kitchen', cashier: '\\\\server\\cashier' });
  for (const value of [null, [], { admin: 'Printer' }, { kitchen: null }, { bar: 'Bad\nName' }, { cashier: 'a'.repeat(257) }]) {
    assert.throws(() => validateRoutes(value));
  }
});

test('IPC routes validate arity, origin and local-only operations before touching service', async () => {
  const handlers = new Map();
  const app = windowAt(APP_URL); const settings = windowAt(SETTINGS_URL);
  let calls = 0; let tests = 0;
  registerIpc({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    windows: { app: () => app, settings: () => settings },
    printing: { listPrinters: () => { calls++; return []; }, printEscPos: () => { tests++; } },
    confirmTest: async () => false, confirmAcknowledge: async () => false });
  await handlers.get('mawall:printers:list')(eventFor(app));
  assert.equal(calls, 1);
  await assert.rejects(handlers.get('mawall:printers:list')(eventFor(app), 'extra'));
  await assert.rejects(handlers.get('mawall:printer:test')(eventFor(app), 'cashier'));
  await assert.rejects(handlers.get('mawall:print:escpos')(eventFor(settings), 'QQ==', 'cashier'));
  await assert.rejects(handlers.get('mawall:printer:test')(eventFor(settings), 'other'));
  assert.equal(await handlers.get('mawall:printer:test')(eventFor(settings), 'cashier'), null);
  assert.equal(tests, 0);
});

test('bound central-print IPC accepts only three arguments from the official application top frame', async () => {
  const handlers = new Map();
  const app = windowAt(APP_URL); const settings = windowAt(SETTINGS_URL);
  const calls = [];
  registerIpc({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    windows: { app: () => app, settings: () => settings },
    printing: { printEscPosTo: (...args) => calls.push(args) } });
  const send = handlers.get('mawall:print:escpos-to');
  await assert.rejects(send(eventFor(settings), 'QQ==', 'kitchen', 'WiFi kitchen'));
  await assert.rejects(send(eventFor(app), 'QQ==', 'kitchen'));
  await assert.rejects(send(eventFor(app), 'QQ==', 'kitchen', 'WiFi kitchen', 'extra'));
  assert.deepEqual(calls, []);
  await send(eventFor(app), 'QQ==', 'kitchen', 'WiFi kitchen');
  assert.deepEqual(calls, [['QQ==', 'kitchen', 'WiFi kitchen']]);
});

test('the auto-print report is one boolean from the official panel top frame, and touches nothing else', async () => {
  const handlers = new Map();
  const app = windowAt(APP_URL); const settings = windowAt(SETTINGS_URL);
  const reports = [];
  let printing = 0;
  registerIpc({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    windows: { app: () => app, settings: () => settings },
    printing: new Proxy({}, { get: () => () => { printing++; } }),
    panel: { setAutoPrint: (enabled) => reports.push(enabled) } });
  const report = handlers.get('mawall:panel:auto-print');
  await report(eventFor(app), true);
  await report(eventFor(app), false);
  assert.deepEqual(reports, [true, false]);
  for (const value of ['true', 1, null, undefined, {}, []]) await assert.rejects(report(eventFor(app), value), String(value));
  await assert.rejects(report(eventFor(app)));
  await assert.rejects(report(eventFor(app), true, 'extra'));
  await assert.rejects(report(eventFor(settings), true), 'Dispositivos is not the panel');
  await assert.rejects(report({ sender: app.webContents, senderFrame: { url: APP_URL } }, true), 'a subframe is not the top frame');
  assert.deepEqual(reports, [true, false]);
  assert.equal(printing, 0);
});

test('permissions require exact app mainframe and explicit operator decision', async () => {
  const win = windowAt(APP_URL);
  let request; let check; let promptCalls = 0;
  installPermissions({ setPermissionRequestHandler: (fn) => { request = fn; },
    setPermissionCheckHandler: (fn) => { check = fn; }, setDevicePermissionHandler() {} },
  { getMainWindow: () => win, prompt: async () => { promptCalls++; return true; } });
  const details = { isMainFrame: true, requestingUrl: APP_URL };
  const ask = (permission, input = details) => new Promise((resolve) => request(win.webContents, permission, resolve, input));
  assert.equal(await ask('media'), false);
  assert.equal(await ask('geolocation', { ...details, isMainFrame: false }), false);
  assert.equal(await ask('notifications', { ...details, requestingUrl: 'https://evil.test/' }), false);
  assert.equal(promptCalls, 0);
  assert.equal(check(win.webContents, 'geolocation', new URL(APP_URL).origin, details), false);
  assert.equal(await ask('geolocation'), true);
  assert.equal(check(win.webContents, 'geolocation', new URL(APP_URL).origin, details), true);
  assert.equal(check(win.webContents, 'geolocation', 'https://evil.test', details), false);
  assert.equal(promptCalls, 1);
});

test('Pix clipboard write, KDS fullscreen and wake lock are allowed only in official app mainframe', async () => {
  const win = windowAt(APP_URL); let request; let check; let prompts = 0;
  installPermissions({ setPermissionRequestHandler: (fn) => { request = fn; },
    setPermissionCheckHandler: (fn) => { check = fn; }, setDevicePermissionHandler() {} },
  { getMainWindow: () => win, prompt: async () => { prompts++; return true; } });
  const details = { isMainFrame: true, requestingUrl: APP_URL };
  const ask = (permission, contents = win.webContents, input = details) =>
    new Promise((resolve) => request(contents, permission, resolve, input));
  for (const permission of ['clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock']) {
    assert.equal(await ask(permission), true);
    assert.equal(check(win.webContents, permission, new URL(APP_URL).origin, details), true);
    for (const bad of [{ ...details, isMainFrame: false }, { ...details, requestingUrl: SETTINGS_URL },
      { ...details, requestingUrl: 'https://evil.test/' }]) {
      assert.equal(await ask(permission, win.webContents, bad), false);
      assert.equal(check(win.webContents, permission, new URL(APP_URL).origin, bad), false);
    }
    const other = windowAt(APP_URL).webContents;
    assert.equal(await ask(permission, other), false);
    assert.equal(check(other, permission, new URL(APP_URL).origin, details), false);
  }
  assert.equal(await ask('clipboard-read'), false);
  assert.equal(check(win.webContents, 'clipboard-read', new URL(APP_URL).origin, details), false);
  assert.equal(prompts, 0);
});

test('drawer IPC is local-only, zero-argument and requires explicit confirmation', async () => {
  const handlers = new Map(); const app = windowAt(APP_URL); const settings = windowAt(SETTINGS_URL);
  let confirmed = false; let prompts = 0; let opens = 0;
  registerIpc({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    windows: { app: () => app, settings: () => settings },
    printing: { getRoutes: () => ({ cashier: 'Cashier B' }), openDrawer: (name) => { assert.equal(name, 'Cashier B'); opens++; return { status: 'submitted' }; } },
    confirmDrawer: async (name) => { assert.equal(name, 'Cashier B'); prompts++; return confirmed; } });
  const handler = handlers.get('mawall:drawer:open');
  await assert.rejects(handler(eventFor(app)));
  await assert.rejects(handler({ ...eventFor(settings), senderFrame: { url: SETTINGS_URL } }));
  await assert.rejects(handler(eventFor(settings), 'kitchen'));
  await assert.rejects(handler(eventFor(settings), 'base64-forged-pulse', 'cashier'));
  assert.equal(prompts, 0); assert.equal(opens, 0);
  assert.equal(await handler(eventFor(settings)), null);
  assert.equal(prompts, 1); assert.equal(opens, 0);
  confirmed = true;
  assert.equal((await handler(eventFor(settings))).status, 'submitted');
  assert.equal(prompts, 2); assert.equal(opens, 1);
});

test('title bar IPC requires its own view, top frame and the exact titlebar URL', () => {
  const bar = windowAt(TITLEBAR_URL);
  const windows = { chrome: () => bar, settings: () => windowAt(SETTINGS_URL), unavailable: () => windowAt(UNAVAILABLE_URL) };
  assert.doesNotThrow(() => authorizeSender(eventFor(bar), windows, ['chrome']));
  assert.throws(() => authorizeSender({ ...eventFor(bar), senderFrame: { url: TITLEBAR_URL } }, windows, ['chrome']));
  assert.throws(() => authorizeSender(eventFor(windowAt(TITLEBAR_URL)), windows, ['chrome']));
  assert.throws(() => authorizeSender(eventFor(bar), { chrome: () => ({ ...bar, isDestroyed: () => true }) }, ['chrome']));
  for (const url of [`${TITLEBAR_URL}?x=1`, `${TITLEBAR_URL}#x`, BOOT_URL, SETTINGS_URL, UNAVAILABLE_URL, APP_URL, 'mawall-local://evil/titlebar.html']) {
    const other = windowAt(url);
    assert.throws(() => authorizeSender(eventFor(other), { chrome: () => other }, ['chrome']), url);
  }
  // A local page only matches its own kind; unknown kinds never match anything.
  const settings = windowAt(SETTINGS_URL);
  assert.throws(() => authorizeSender(eventFor(settings), { chrome: () => settings }, ['chrome']));
  assert.throws(() => authorizeSender(eventFor(bar), { boot: () => bar, toString: () => bar, constructor: () => bar },
    ['boot', 'toString', 'constructor']), /não autorizada/);
});

test('title bar actions are a closed list; only the menu takes a bounded integer anchor', () => {
  const bar = { width: 1440, height: 40 };
  for (const name of ['devices', 'menu', 'zoom-reset']) assert.deepEqual(validateChromeAction([name], bar), { name, anchor: null });
  // The bar never retries: the unavailable page owns that, through mawall:retry.
  assert.throws(() => validateChromeAction(['retry'], bar));
  assert.deepEqual(validateChromeAction(['menu', { x: 0, y: 0 }], bar), { name: 'menu', anchor: { x: 0, y: 0 } });
  assert.deepEqual(validateChromeAction(['menu', { x: 1440, y: 40 }], bar), { name: 'menu', anchor: { x: 1440, y: 40 } });
  assert.deepEqual(validateChromeAction(['menu', Object.assign(Object.create(null), { x: 3, y: 4 })], bar).anchor, { x: 3, y: 4 });
  for (const args of [[], ['reload'], ['Menu'], [' menu'], ['toString'], ['__proto__'], [1], [null], [['menu']], ['devices', { x: 1, y: 1 }],
    ['retry', undefined], ['menu', { x: 1, y: 1 }, 'extra']]) {
    assert.throws(() => validateChromeAction(args, bar), JSON.stringify(args));
  }
  class Point { constructor() { this.x = 1; this.y = 1; } }
  for (const anchor of [{ x: 1.5, y: 1 }, { x: 1, y: 0.5 }, { x: -1, y: 1 }, { x: 1, y: -1 }, { x: 1441, y: 1 }, { x: 1, y: 41 },
    { x: Number.NaN, y: 1 }, { x: Infinity, y: 1 }, { x: '1', y: 1 }, { x: 1n, y: 1 }, { x: 2 ** 53, y: 1 }, { x: 1 }, { y: 1 },
    { x: 1, y: 1, z: 1 }, [1, 1], '1,1', 11, null, new Point(), new Date()]) {
    assert.throws(() => validateChromeAction(['menu', anchor], bar), String(anchor?.x ?? anchor));
  }
  assert.throws(() => validateChromeAction(['menu', { x: 1, y: 1 }], undefined));
  assert.throws(() => validateChromeAction(['menu', { x: 1, y: 1 }], { width: Number.NaN, height: 40 }));
  assert.throws(() => validateChromeAction('menu', bar));
});
