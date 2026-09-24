'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/preload.cjs'), 'utf8');

function load(url, mainFrame = true) {
  const exposed = {}; const calls = [];
  vm.runInNewContext(source, { process: { isMainFrame: mainFrame }, window: { location: new URL(url) },
    require: (name) => {
      assert.equal(name, 'electron');
      return { contextBridge: { exposeInMainWorld: (key, value) => { exposed[key] = value; } },
        ipcRenderer: { invoke: (...args) => { calls.push(args); return Promise.resolve(); } } };
    } });
  return { exposed, calls };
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
