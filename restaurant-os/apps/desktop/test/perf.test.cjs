'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { AUTO_PRINT_STORAGE_KEY, AUTO_PRINT_REPORT_ARGUMENT, ORDERS_PATH, RELAYOUT_FRAME_MS, FIRST_FRAME_SCRIPT,
  FIRST_FRAME_WORLD_ID, FIRST_FRAME_WAIT_MS, panelKeepsRunning, sameBounds, createFrameCoalescer,
  chromiumSwitchesFor } = require('../src/perf.cjs');
const { DIAGNOSTICS_WORLD_ID } = require('../src/diagnostics.cjs');

const ORIGIN = 'https://restaurant-os.up.railway.app';

test('the panel keeps running hidden only on Pedidos with the device switch on', () => {
  assert.equal(panelKeepsRunning(`${ORIGIN}/app/orders`, true), true);
  assert.equal(panelKeepsRunning(`${ORIGIN}/app/orders/`, true), true);
  assert.equal(panelKeepsRunning(`${ORIGIN}/app/orders?status=open#top`, true), true);
  // Switch off, unknown or not a real boolean: the panel may pause.
  for (const flag of [false, undefined, null, 'true', 1]) assert.equal(panelKeepsRunning(`${ORIGIN}/app/orders`, flag), false, String(flag));
  // Any other screen does not mount the auto-print query (apps/web/src/lib/dashboard-route.js).
  for (const url of [`${ORIGIN}/`, `${ORIGIN}/login`, `${ORIGIN}/app/kitchen`, `${ORIGIN}/app/orders/123`, `${ORIGIN}/app/ordersx`,
    `${ORIGIN}/app/settings/orders`, 'mawall-local://desktop/unavailable.html', 'http://restaurant-os.up.railway.app/app/orders',
    'not a url', '', null, undefined, 42]) {
    assert.equal(panelKeepsRunning(url, true), false, String(url));
  }
});

test('the storage key and Pedidos path match the panel, and the preload reports the exported preference', async () => {
  const web = path.join(__dirname, '../../web/src/lib');
  const { AUTO_PRINT_ENABLED_KEY } = await import(pathToFileURL(path.join(web, 'channel-auto-print.js')).href);
  assert.equal(AUTO_PRINT_ENABLED_KEY, AUTO_PRINT_STORAGE_KEY);
  const routes = fs.readFileSync(path.join(web, 'dashboard-route.js'), 'utf8');
  assert.match(routes, /"orders",/);
  assert.match(routes, /return `\/app\/\$\{section\}`;/);
  assert.equal(ORDERS_PATH, '/app/orders');
  const preload = fs.readFileSync(path.join(__dirname, '../src/preload.cjs'), 'utf8');
  const reads = [];
  const reports = [];
  vm.runInNewContext(preload, {
    require(name) {
      assert.equal(name, 'electron');
      return {
        contextBridge: { exposeInMainWorld() {} },
        ipcRenderer: { invoke(...args) { reports.push(args); return Promise.resolve(); } },
      };
    },
    process: { isMainFrame: true, platform: 'darwin', argv: [AUTO_PRINT_REPORT_ARGUMENT] },
    window: {
      location: { origin: ORIGIN, href: `${ORIGIN}${ORDERS_PATH}` },
      localStorage: { getItem(key) { reads.push(key); return key === AUTO_PRINT_ENABLED_KEY ? '1' : null; } },
      addEventListener() {},
    },
    setTimeout,
  });
  assert.deepEqual(reads, [AUTO_PRINT_ENABLED_KEY]);
  assert.deepEqual(reports, [['mawall:panel:auto-print', true]]);
});

test('sameBounds compares the four numbers only', () => {
  assert.equal(sameBounds({ x: 0, y: 40, width: 800, height: 560 }, { x: 0, y: 40, width: 800, height: 560 }), true);
  assert.equal(sameBounds({ x: 0, y: 40, width: 800, height: 560 }, { x: 0, y: 40, width: 801, height: 560 }), false);
  assert.equal(sameBounds({ x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 1, width: 1, height: 1 }), false);
  assert.equal(sameBounds(null, { x: 0, y: 0, width: 0, height: 0 }), false);
  assert.equal(sameBounds({ x: 0, y: 0, width: 0, height: 0 }, undefined), false);
});

function clock() {
  let now = 1000;
  const pending = [];
  const timers = {
    setTimeout: (fn, ms) => { const handle = { fn, ms, cleared: false }; pending.push(handle); return handle; },
    clearTimeout: (handle) => { if (handle) handle.cleared = true; },
  };
  const runPending = () => {
    for (const handle of pending.splice(0)) if (!handle.cleared) handle.fn();
  };
  return { timers, now: () => now, advance: (ms) => { now += ms; }, pending, runPending };
}

test('frame coalescer: the first event of a frame applies at once, the rest of the frame becomes one run', () => {
  const time = clock();
  let runs = 0;
  const coalescer = createFrameCoalescer(() => { runs++; }, { now: time.now, timers: time.timers });
  assert.equal(RELAYOUT_FRAME_MS, 16);
  coalescer.request();
  assert.equal(runs, 1, 'no delay for the first resize');
  time.advance(4); coalescer.request();
  time.advance(4); coalescer.request();
  time.advance(4); coalescer.request();
  assert.equal(runs, 1);
  assert.equal(time.pending.filter((handle) => !handle.cleared).length, 1, 'one trailing run per frame');
  assert.equal(time.pending[0].ms, 16);
  assert.equal(coalescer.pending(), true);
  time.advance(16); time.runPending();
  assert.equal(runs, 2, 'the last size of the frame is applied');
  assert.equal(coalescer.pending(), false);
  // A late timer never holds the window: a resize after a whole frame applies at once and drops it.
  time.advance(5); coalescer.request();
  assert.equal(coalescer.pending(), true);
  time.advance(20); coalescer.request();
  assert.equal(runs, 3);
  assert.equal(coalescer.pending(), false);
  time.runPending();
  assert.equal(runs, 3, 'the cancelled trailing run never fires');
  time.advance(2); coalescer.request();
  coalescer.cancel();
  time.runPending();
  assert.equal(runs, 3);
});

test('Chromium switches: one process per site on every Mac, the discrete (high-performance) GPU only on an Intel Mac, nothing on Windows', () => {
  assert.deepEqual(chromiumSwitchesFor('darwin', 'x64'), [['process-per-site'], ['force_high_performance_gpu']]);
  for (const arch of ['arm64', undefined]) {
    assert.deepEqual(chromiumSwitchesFor('darwin', arch), [['process-per-site']], `darwin/${arch}`);
  }
  for (const [platform, arch] of [['win32', 'x64'], ['win32', 'arm64'], ['linux', 'x64']]) {
    assert.deepEqual(chromiumSwitchesFor(platform, arch), [], `${platform}/${arch}`);
  }
  // GPU acceleration, the sandbox and site isolation stay on.
  const all = JSON.stringify(chromiumSwitchesFor('darwin', 'x64'));
  for (const forbidden of ['disable-gpu', 'disable-software-rasterizer', 'in-process-gpu', 'disable-gpu-compositing', 'no-sandbox',
    'single-process', 'disable-site-isolation', 'renderer-process-limit', 'force_low_power_gpu']) {
    assert.ok(!all.includes(forbidden), forbidden);
  }
});

test('first-frame wait: resolves after a frame and the next task, in its own world, never past 1 s', async () => {
  assert.notEqual(FIRST_FRAME_WORLD_ID, DIAGNOSTICS_WORLD_ID, 'its own isolated world');
  assert.ok(FIRST_FRAME_WORLD_ID > 999, 'isolated worlds start at 1000; 0 would be the panel world');
  assert.equal(FIRST_FRAME_WAIT_MS, 1000);
  // Runs the script like the renderer would: a frame first, then the task after it.
  const order = [];
  const frames = [];
  const answer = new Function('requestAnimationFrame', 'setTimeout', `return ${FIRST_FRAME_SCRIPT};`)(
    (callback) => { order.push('frame requested'); frames.push(callback); },
    (callback, ms) => { order.push(`task ${ms}`); setImmediate(callback); });
  let resolved = false;
  answer.then(() => { resolved = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resolved, false, 'nothing before the frame');
  frames.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resolved, true);
  assert.deepEqual(order, ['frame requested', 'task 0']);
});
