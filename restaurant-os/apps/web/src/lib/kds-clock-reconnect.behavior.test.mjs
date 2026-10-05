import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';
import { React, act, mount } from './test-support/component-harness.mjs';

const epoch = Date.parse('2026-10-05T12:00:00Z');
const clockUrl = new URL('../kds/kds-clock.ts', import.meta.url);
const wall = value => {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

async function fixture() {
  let now = epoch;
  let hidden = false;
  let sequence = 0;
  const intervals = new Map();
  const saved = { now: Date.now, set: window.setInterval, clear: window.clearInterval,
    hidden: Object.getOwnPropertyDescriptor(document, 'hidden') };
  Date.now = () => now;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  window.setInterval = (callback, delay) => {
    const id = ++sequence;
    intervals.set(id, { callback, delay });
    return id;
  };
  window.clearInterval = id => intervals.delete(id);
  let screen;
  async function close() {
    try { if (screen) await screen.unmount(); }
    finally {
      Date.now = saved.now;
      window.setInterval = saved.set;
      window.clearInterval = saved.clear;
      if (saved.hidden) Object.defineProperty(document, 'hidden', saved.hidden);
      else delete document.hidden;
    }
  }
  try {
    const source = readFileSync(process.env.MAWALL_KDS_CLOCK_SOURCE || clockUrl, 'utf8');
    const clock = await loadCompiledFixture(clockUrl, { source });
    function Consumer({ id, revision }) {
      const value = clock.useKdsNow();
      const label = clock.useKdsWallClock();
      return React.createElement('output', { 'data-clock': id, 'data-wall': label, 'data-revision': revision }, String(value));
    }
    function App({ offscreen = false, revision = 0, persistent = false, strict = false }) {
      const retained = React.createElement(React.Activity, { mode: offscreen ? 'hidden' : 'visible' },
        ...['a', 'b', 'c'].map(id => React.createElement(Consumer, { key: id, id, revision })));
      const tree = React.createElement(React.Fragment, null,
        persistent ? React.createElement(Consumer, { id: 'persistent', revision }) : null, retained);
      return strict ? React.createElement(React.StrictMode, null, tree) : tree;
    }
    return {
      intervals, close, setNow: value => { now = value; },
      async mount(props = {}) { screen = await mount(App, props); return screen; },
      async visibility(value) {
        hidden = value;
        await act(async () => document.dispatchEvent(new window.Event('visibilitychange')));
      },
      async tick() {
        assert.equal(intervals.size, 1);
        const [entry] = intervals.values();
        assert.equal(entry.delay, 1_000);
        await act(async () => entry.callback());
      },
    };
  } catch (error) { await close(); throw error; }
}

function assertTime(screen, ids, value) {
  for (const id of ids) {
    const output = screen.element.querySelector(`[data-clock="${id}"]`);
    assert.ok(output, id);
    assert.equal(output.textContent, String(value), `fresh milliseconds: ${id}`);
    assert.equal(output.dataset.wall, wall(value), `fresh wall clock: ${id}`);
  }
}

test('Activity reconnect notifies every retained consumer before any interval fires', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount();
    assertTime(screen, ['a', 'b', 'c'], epoch);
    assert.equal(f.intervals.size, 1);
    await screen.render({ offscreen: true });
    assert.equal(f.intervals.size, 0);
    f.setNow(epoch + 65_000);
    await screen.render({ revision: 1 });
    assertTime(screen, ['a', 'b', 'c'], epoch + 65_000);
    assert.equal(f.intervals.size, 1);
    assert.equal([...f.intervals.values()][0].delay, 1_000);
  } finally { await f.close(); }
  assert.equal(f.intervals.size, 0);
});

test('reconnecting beside an active subscriber preserves one clock and its current snapshot', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount({ persistent: true });
    await screen.render({ persistent: true, offscreen: true });
    assert.equal(f.intervals.size, 1);
    const originalInterval = [...f.intervals.keys()][0];
    f.setNow(epoch + 65_000);
    await f.tick();
    assertTime(screen, ['persistent'], epoch + 65_000);
    await screen.render({ persistent: true, revision: 1 });
    assertTime(screen, ['persistent', 'a', 'b', 'c'], epoch + 65_000);
    assert.deepEqual([...f.intervals.keys()], [originalInterval]);
  } finally { await f.close(); }
  assert.equal(f.intervals.size, 0);
});

test('document visibility still stops all interval work and catches up on the original visibility event', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount();
    await f.visibility(true);
    assert.equal(f.intervals.size, 0);
    f.setNow(epoch + 125_000);
    assertTime(screen, ['a', 'b', 'c'], epoch);
    await f.visibility(false);
    assertTime(screen, ['a', 'b', 'c'], epoch + 125_000);
    assert.equal(f.intervals.size, 1);
    f.setNow(epoch + 126_000);
    await f.tick();
    assertTime(screen, ['a', 'b', 'c'], epoch + 126_000);
  } finally { await f.close(); }
  assert.equal(f.intervals.size, 0);
});

test('StrictMode and repeated Activity reconnects retain one interval and exact current snapshots', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount({ strict: true });
    assert.equal(f.intervals.size, 1);
    for (let visit = 1; visit <= 2; visit++) {
      await screen.render({ strict: true, offscreen: true, revision: visit });
      assert.equal(f.intervals.size, 0);
      f.setNow(epoch + visit * 65_000);
      await screen.render({ strict: true, revision: visit + 10 });
      assertTime(screen, ['a', 'b', 'c'], epoch + visit * 65_000);
      assert.equal(f.intervals.size, 1);
    }
  } finally { await f.close(); }
  assert.equal(f.intervals.size, 0);
});
