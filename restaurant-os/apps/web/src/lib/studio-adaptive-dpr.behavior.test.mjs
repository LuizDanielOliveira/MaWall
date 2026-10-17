import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { React, act, loadComponent, mount } from './test-support/component-harness.mjs';

// Real React/Activity and an external store reproducing Fiber's public setDpr
// contract, including initialDpr remaining pinned. This is not WebGL evidence.
async function fixture(t, { density = 2, policy = [1, 1.5], current = 1 } = {}) {
  const oldDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  const oldMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  const media = [];
  let screen, closed = false;
  const unmount = async () => { if (screen && !closed) { closed = true; await screen.unmount(); } };
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: density });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: query => {
    const listeners = new Set();
    const item = { media: query, addEventListener(type, listener) { assert.equal(type, 'change'); listeners.add(listener); },
      removeEventListener(type, listener) { assert.equal(type, 'change'); listeners.delete(listener); },
      emit() { for (const listener of [...listeners]) listener(); }, listeners };
    media.push(item); return item;
  } });
  t.after(async () => {
    try { await unmount(); } finally {
      for (const [name, descriptor] of [['devicePixelRatio', oldDpr], ['matchMedia', oldMedia]]) {
        if (descriptor) Object.defineProperty(window, name, descriptor); else delete window[name];
      }
    }
  });
  const listeners = new Set(), writes = [];
  let state;
  const publish = patch => { state = { ...state, ...patch }; for (const listener of [...listeners]) listener(); };
  const setDpr = value => {
    writes.push(value);
    publish({ viewport: { dpr: value, initialDpr: state.viewport.initialDpr || value } });
  };
  state = { performance: { current }, viewport: { dpr: density === 1 ? 1 : 1.5, initialDpr: density === 1 ? 1 : 1.5 }, setDpr };
  const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  const { StudioAdaptiveDpr } = loadComponent('components/floor-map/StudioAdaptiveDpr.tsx', {
    '@react-three/fiber': { useThree: selector => React.useSyncExternalStore(subscribe, () => selector(state), () => selector(state)) },
  });
  function Scene({ hidden, dpr }) {
    return React.createElement(React.Activity, { mode: hidden ? 'hidden' : 'visible' }, React.createElement(StudioAdaptiveDpr, { dpr }));
  }
  screen = await mount(Scene, { hidden: false, dpr: policy });
  return { screen, unmount, media, writes, get: () => state,
    performance: value => act(async () => publish({ performance: { current: value } })),
    configure: value => act(async () => setDpr(value)),
    density: (value, event = 'resize') => act(async () => {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value });
      if (event === 'resize') window.dispatchEvent(new window.Event('resize')); else media.at(-1).emit();
    }),
    liveMedia: () => media.reduce((count, item) => count + item.listeners.size, 0),
  };
}

test('active full/lite/full uses the current base and keeps the 0.55 gesture regression', async t => {
  const f = await fixture(t);
  assert.equal(f.get().viewport.dpr, 1.5);
  await f.performance(.55);
  assert.equal(f.get().viewport.dpr, .55 * 1.5);
  await f.screen.render({ hidden: false, dpr: 1 });
  assert.equal(f.get().viewport.dpr, .55);
  assert.equal(f.get().viewport.initialDpr, 1.5, 'does not reset Fiber private/lifetime state');
  await f.performance(1);
  assert.equal(f.get().viewport.dpr, 1);
  await f.screen.render({ hidden: false, dpr: [1, 1.5] });
  assert.equal(f.get().viewport.dpr, 1.5);
});

test('hide does not restore a stale base; reveal consumes current policy and performance', async t => {
  const f = await fixture(t);
  await f.performance(.55);
  const before = f.writes.length;
  await f.screen.render({ hidden: true, dpr: [1, 1.5] });
  assert.equal(f.writes.length, before, 'Activity cleanup cannot overwrite DPR');
  assert.equal(f.liveMedia(), 0, 'hidden effects disconnect display-density listeners');
  await f.screen.render({ hidden: true, dpr: 1 });
  await f.performance(1);
  assert.equal(f.writes.length, before, 'hidden store changes cannot write DPR');
  await f.screen.render({ hidden: false, dpr: 1 });
  assert.equal(f.get().viewport.dpr, 1);
  await f.screen.render({ hidden: true, dpr: 1 });
  await f.screen.render({ hidden: true, dpr: [1, 1.5] });
  await f.performance(.55);
  await f.screen.render({ hidden: false, dpr: [1, 1.5] });
  assert.equal(f.get().viewport.dpr, .55 * 1.5);
  await f.performance(1);
  assert.equal(f.get().viewport.dpr, 1.5);
});

test('1x/2x resize and resolution events use native density; hidden reveal takes a fresh snapshot', async t => {
  const f = await fixture(t, { density: 1 });
  assert.equal(f.get().viewport.dpr, 1);
  await f.density(2);
  assert.equal(f.get().viewport.dpr, 1.5);
  assert.equal(f.liveMedia(), 1);
  await f.performance(.55);
  await f.density(1, 'resolution');
  assert.equal(f.get().viewport.dpr, .55);
  await f.screen.render({ hidden: true, dpr: [1, 1.5] });
  await f.density(2);
  await f.screen.render({ hidden: false, dpr: [1, 1.5] });
  assert.equal(f.get().viewport.dpr, .55 * 1.5);
  await f.screen.render({ hidden: false, dpr: 1 });
  await f.density(1);
  await f.performance(1);
  assert.equal(f.get().viewport.dpr, 1);
  await f.density(2);
  assert.equal(f.get().viewport.dpr, 1, 'lite is capped at one independently of display density');
});

test('public configure DPR changes cannot erase an ongoing adaptive regression and idle causes no writes', async t => {
  const f = await fixture(t, { current: .55 });
  assert.equal(f.get().viewport.dpr, .55 * 1.5);
  await f.configure(1.5);
  assert.equal(f.get().viewport.dpr, .55 * 1.5);
  await f.screen.render({ hidden: false, dpr: 1 });
  await f.configure(1);
  assert.equal(f.get().viewport.dpr, .55);
  const settled = f.writes.length;
  await f.screen.render({ hidden: false, dpr: 1 });
  await f.density(2);
  assert.equal(f.writes.length, settled);
  await f.unmount();
  const unmounted = f.writes.length;
  await f.performance(1);
  await f.density(1);
  assert.equal(f.writes.length, unmounted);
  assert.equal(f.liveMedia(), 0);
});

test('the actual scene gives Canvas and adaptive controller the same policy and preserves min/debounce', () => {
  const scene = readFileSync(new URL('../components/floor-map/SalonStudioScene.tsx', import.meta.url), 'utf8');
  assert.match(scene, /const dpr = lite \|\| detail !== 'high' \? 1 : STUDIO_FULL_DPR/);
  assert.match(scene, /STUDIO_FULL_DPR: \[number, number\] = \[1, 1\.5\]/);
  assert.match(scene, /<StudioRetainedCanvas[^>]*dpr=\{dpr\}/);
  assert.match(scene, /<StudioAdaptiveDpr dpr=\{dpr\}/);
  assert.match(scene, /performance=\{\{ min: \.55, debounce: 180 \}\}/);
  assert.doesNotMatch(scene, /<AdaptiveDpr\b/);
});
