'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MAX_STATE_BYTES, defaultWindowState, readWindowState, placeWindow, writeWindowState,
  createWindowStateSaver } = require('../src/window-state.cjs');

function directory(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-window-state-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const right = { workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };
const valid = { version: 1, bounds: { x: 40, y: 30, width: 1280, height: 800 }, maximized: true, theme: 'light', trayNoticeShown: true,
  rosettaNoticeShown: true };

test('missing, corrupt, oversized and non-file window state falls back to the default without throwing', (t) => {
  const folder = directory(t);
  const file = path.join(folder, 'window-state.json');
  assert.deepEqual(readWindowState(file), defaultWindowState());
  fs.writeFileSync(file, '{broken');
  assert.deepEqual(readWindowState(file), defaultWindowState());
  fs.writeFileSync(file, JSON.stringify({ ...valid, padding: 'x'.repeat(MAX_STATE_BYTES) }));
  assert.deepEqual(readWindowState(file), defaultWindowState());
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.deepEqual(readWindowState(file), defaultWindowState());
  fs.rmdirSync(file);
  for (const text of ['null', '[]', '"state"', '42', JSON.stringify({ ...valid, version: 2 }), JSON.stringify({ ...valid, version: '1' })]) {
    fs.writeFileSync(file, text);
    assert.deepEqual(readWindowState(file), defaultWindowState(), text);
  }
  fs.writeFileSync(file, JSON.stringify(valid));
  assert.deepEqual(readWindowState(file), valid);
});

test('wrong types and out-of-range sizes are ignored field by field', (t) => {
  const file = path.join(directory(t), 'window-state.json');
  const cases = [
    { bounds: { x: '40', y: 30, width: 1280, height: 800 } }, { bounds: { x: 40, y: 30, width: 959, height: 800 } },
    { bounds: { x: 40, y: 30, width: 1280, height: 639 } }, { bounds: { x: 40, y: 30, width: 10001, height: 800 } },
    { bounds: { x: 40, y: 30, width: 1280.5, height: 800 } }, { bounds: { x: 1e9, y: 30, width: 1280, height: 800 } },
    { bounds: [40, 30, 1280, 800] }, { bounds: null },
  ];
  for (const change of cases) {
    fs.writeFileSync(file, JSON.stringify({ ...valid, ...change }));
    assert.equal(readWindowState(file).bounds, null, JSON.stringify(change));
    assert.equal(readWindowState(file).theme, 'light');
  }
  fs.writeFileSync(file, JSON.stringify({ version: 1, bounds: valid.bounds, maximized: 'yes', theme: 'blue', trayNoticeShown: 1,
    rosettaNoticeShown: 'yes' }));
  assert.deepEqual(readWindowState(file), { version: 1, bounds: valid.bounds, maximized: false, theme: null, trayNoticeShown: false,
    rosettaNoticeShown: false });
  // A file from before the Rosetta notice existed reads as "not shown yet".
  fs.writeFileSync(file, JSON.stringify({ version: 1, bounds: valid.bounds, maximized: true, theme: 'light', trayNoticeShown: true }));
  assert.equal(readWindowState(file).rosettaNoticeShown, false);
});

test('placement keeps a reachable position, centers when the monitor is gone, and fits the work area', () => {
  assert.deepEqual(placeWindow(null, { displays: [primary], primary }), { x: 240, y: 40, width: 1440, height: 960 });
  assert.deepEqual(placeWindow(valid.bounds, { displays: [primary], primary }), valid.bounds);
  const onRight = { x: 2200, y: 100, width: 1600, height: 900 };
  assert.deepEqual(placeWindow(onRight, { displays: [primary, right], primary }), onRight);
  assert.deepEqual(placeWindow(onRight, { displays: [primary], primary }), { x: 160, y: 70, width: 1600, height: 900 });
  // Title bar strip above the screen or only a sliver visible: centered again.
  assert.deepEqual(placeWindow({ x: 100, y: -500, width: 1200, height: 800 }, { displays: [primary], primary }),
    { x: 360, y: 120, width: 1200, height: 800 });
  assert.deepEqual(placeWindow({ x: 1850, y: 100, width: 1200, height: 800 }, { displays: [primary], primary }),
    { x: 360, y: 120, width: 1200, height: 800 });
  const laptop = { workArea: { x: 0, y: 0, width: 1366, height: 728 } };
  assert.deepEqual(placeWindow(null, { displays: [laptop], primary: laptop }), { x: 0, y: 0, width: 1366, height: 728 });
  assert.deepEqual(placeWindow({ x: 0, y: 0, width: 3000, height: 2000 }, { displays: [laptop], primary: laptop }),
    { x: 0, y: 0, width: 1366, height: 728 });
  assert.deepEqual(placeWindow(null, { displays: [], primary: null }), { width: 1440, height: 960 });
  assert.deepEqual(placeWindow({ x: 10, y: 10, width: 1000, height: 700 }, { displays: [{ workArea: null }], primary: { workArea: 'bad' } }),
    { width: 1000, height: 700 });
});

test('saving is atomic, debounced and never throws', (t) => {
  const folder = directory(t);
  const file = path.join(folder, 'nested', 'window-state.json');
  assert.deepEqual(writeWindowState(file, { ...valid, extra: 'dropped' }), valid);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), valid);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  const pending = [];
  const timers = { setTimeout: (fn) => { pending.push(fn); return { unref() {} }; }, clearTimeout: () => { pending.splice(0); } };
  let snapshots = 0;
  const saver = createWindowStateSaver({ file, timers, snapshot: () => { snapshots++; return { ...valid, maximized: false }; } });
  saver.schedule(); saver.schedule(); saver.schedule();
  assert.equal(pending.length, 1);
  assert.equal(snapshots, 0);
  pending[0]();
  assert.equal(snapshots, 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).maximized, false);
  const broken = createWindowStateSaver({ file: path.join(folder, 'missing-dir-is-created', 'x.json'), snapshot: () => { throw new Error('gone'); } });
  assert.equal(broken.flush(), false);
  fs.writeFileSync(path.join(folder, 'blocker'), 'file');
  const blocked = createWindowStateSaver({ file: path.join(folder, 'blocker', 'state.json'), snapshot: () => valid });
  assert.equal(blocked.flush(), false);
});
