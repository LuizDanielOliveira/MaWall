'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/preload.cjs'), 'utf8');

function load(url, mainFrame = true, platform) {
  const exposed = {}; const calls = []; const listeners = [];
  vm.runInNewContext(source, { process: { isMainFrame: mainFrame, ...(platform ? { platform } : {}) }, window: { location: new URL(url) },
    require: (name) => {
      assert.equal(name, 'electron');
      return { contextBridge: { exposeInMainWorld: (key, value) => { exposed[key] = value; } },
        ipcRenderer: { invoke: (...args) => { calls.push(args); return Promise.resolve(); },
          on: (channel, listener) => { listeners.push([channel, listener]); } } };
    } });
  return { exposed, calls, listeners };
}

test('preload exposes frozen, narrow API only to official top frame', async () => {
  const { exposed, calls } = load('https://restaurant-os.up.railway.app/login');
  const api = exposed.mawallDesktop;
  assert.equal(api.version, '1'); assert.equal(api.platform, 'win32');
  assert.equal(Object.isFrozen(api), true); assert.equal(Object.isFrozen(api.printing), true);
  assert.deepEqual(Object.keys(api.printing).sort(), ['getRoutes', 'listPrinters', 'openSettings', 'printEscPos', 'setRoute']);
  await api.printing.printEscPos('QQ==', 'cashier');
  assert.deepEqual(calls, [['mawall:print:escpos', 'QQ==', 'cashier']]);
  assert.deepEqual(load('https://evil.test').exposed, {});
  assert.deepEqual(load('https://restaurant-os.up.railway.app', false).exposed, {});
  assert.equal(exposed.mawallDevices, undefined);
});

test('local test/acknowledgement controls are separate and have no arbitrary native method', () => {
  const { exposed } = load('mawall-local://desktop/settings.html');
  assert.equal(exposed.mawallDesktop, undefined);
  assert.equal(typeof exposed.mawallDevices.testPrinter, 'function');
  assert.equal(exposed.mawallDevices.printEscPos, undefined);
  assert.equal(typeof exposed.mawallDevices.openDrawer, 'function');
  assert.equal(load('https://restaurant-os.up.railway.app').exposed.mawallDesktop.printing.openDrawer, undefined);
  assert.deepEqual(load('mawall-local://desktop/settings.html?fake').exposed, {});
});

test('title bar bridge exists only on the exact titlebar URL in the top frame', async () => {
  const { exposed, calls, listeners } = load('mawall-local://desktop/titlebar.html');
  const api = exposed.mawallChrome;
  assert.deepEqual(Object.keys(exposed), ['mawallChrome']);
  assert.equal(Object.isFrozen(api), true);
  assert.deepEqual(Object.keys(api).sort(), ['action', 'getState', 'onState']);
  await api.getState();
  await api.action('devices');
  await api.action('menu', { x: 10, y: 40 });
  assert.deepEqual(calls, [['mawall:chrome:state'], ['mawall:chrome:action', 'devices'], ['mawall:chrome:action', 'menu', { x: 10, y: 40 }]]);
  assert.equal(listeners.length, 0);
  for (const url of ['mawall-local://desktop/titlebar.html?x=1', 'mawall-local://desktop/titlebar.html#x',
    'mawall-local://desktop/titlebar.html?', 'mawall-local://evil/titlebar.html', 'mawall-local://desktop/boot.html']) {
    assert.deepEqual(load(url).exposed, {}, url);
  }
  assert.deepEqual(load('mawall-local://desktop/titlebar.html', false).exposed, {});
  assert.equal(load('https://restaurant-os.up.railway.app/').exposed.mawallChrome, undefined);
  assert.equal(load('mawall-local://desktop/settings.html').exposed.mawallChrome, undefined);
  assert.equal(load('mawall-local://desktop/unavailable.html').exposed.mawallChrome, undefined);
});

test('title bar state subscription hands the page only the state, never the IPC event', () => {
  const { exposed, listeners } = load('mawall-local://desktop/titlebar.html');
  const received = [];
  exposed.mawallChrome.onState(function receive(...args) { received.push(args); });
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0][0], 'mawall:chrome:state');
  const event = { sender: { send() {} }, senderFrame: {}, ports: [] };
  const state = { theme: 'dark', title: 'Caixa' };
  listeners[0][1](event, state);
  assert.equal(received.length, 1);
  assert.equal(received[0].length, 1);
  assert.equal(received[0][0], state);
  assert.throws(() => exposed.mawallChrome.onState('not a function'));
  assert.throws(() => exposed.mawallChrome.onState());
  assert.equal(listeners.length, 1);
});

test('unavailable page bridge: retry, Dispositivos and the facts of the last failure, nothing else', async () => {
  const { exposed, calls } = load('mawall-local://desktop/unavailable.html');
  assert.deepEqual(Object.keys(exposed), ['mawallUnavailable']);
  assert.deepEqual(Object.keys(exposed.mawallUnavailable).sort(), ['openSettings', 'retry', 'status']);
  await exposed.mawallUnavailable.status();
  assert.deepEqual(calls, [['mawall:unavailable:status']]);
  assert.deepEqual(load('mawall-local://desktop/unavailable.html?x=1').exposed, {});
});

test('on the Mac the panel bridge says darwin, honestly; the API is otherwise identical', () => {
  const mac = load('https://restaurant-os.up.railway.app/login', true, 'darwin').exposed.mawallDesktop;
  const windows = load('https://restaurant-os.up.railway.app/login', true, 'win32').exposed.mawallDesktop;
  assert.equal(mac.platform, 'darwin');
  assert.equal(windows.platform, 'win32');
  assert.equal(load('https://restaurant-os.up.railway.app/login', true, 'linux').exposed.mawallDesktop.platform, 'win32');
  assert.deepEqual(Object.keys(mac).sort(), Object.keys(windows).sort());
  assert.deepEqual(Object.keys(mac.printing).sort(), Object.keys(windows.printing).sort());
  assert.equal(Object.isFrozen(mac), true);
  assert.deepEqual(load('https://evil.test', true, 'darwin').exposed, {});
});
