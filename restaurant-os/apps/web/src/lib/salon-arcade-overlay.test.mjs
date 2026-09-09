import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/StudioArcadeOverlay.tsx', import.meta.url);
const require = createRequire(sourceUrl);
const ts = require('typescript'), React = require('react');
const { JSDOM } = require('jsdom');
const { OrthographicCamera } = await import('three');
const compile = (source, replacements = {}) => {
  let javascript = ts.transpileModule(prepareStudioFixtureSource(source.replace(/^import ['"][^'"]+\.css['"];?$/gm, '')), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  for (const [name, url] of Object.entries({ react: import.meta.resolve('react'), 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), three: import.meta.resolve('three'), ...replacements })) {
    javascript = javascript.replaceAll(`from '${name}'`, `from ${JSON.stringify(url)}`).replaceAll(`from "${name}"`, `from ${JSON.stringify(url)}`);
  }
  return 'data:text/javascript;base64,' + Buffer.from(javascript).toString('base64');
};
const runtimeKey = '__mawallArcadeOverlayTestRuntime';
const bridgeUrl = compile(`
  import { createElement, useEffect, useRef } from 'react';
  export function useThree() { return globalThis.${runtimeKey}; }
  export function useFrame(callback) {
    const latest = useRef(callback); latest.current = callback;
    useEffect(() => {
      const runtime = globalThis.${runtimeKey};
      const frame = () => latest.current(); runtime.frames.add(frame);
      return () => runtime.frames.delete(frame);
    }, []);
  }
  export function Html({children, style}) { return createElement('div', {style, 'data-overlay-html': true}, children); }
`);
const arcadeGeometryUrl = compile(await readFile(new URL('./studio-arcade-geometry.ts', sourceUrl), 'utf8'), {
  'three/addons/geometries/RoundedBoxGeometry.js': import.meta.resolve('three/addons/geometries/RoundedBoxGeometry.js'),
  'three/addons/utils/BufferGeometryUtils.js': import.meta.resolve('three/addons/utils/BufferGeometryUtils.js'),
});
const avatarUrl = compile(await readFile(new URL('./StudioArcadeAvatar.tsx', sourceUrl), 'utf8'), { './studio-arcade-geometry': arcadeGeometryUrl });
const overlayUrl = compile(await readFile(sourceUrl, 'utf8'), {
  '@react-three/drei': bridgeUrl, '@react-three/fiber': bridgeUrl, './StudioArcadeAvatar': avatarUrl,
});
const { StudioArcadeOverlay } = await import(overlayUrl);

function trip(overrides = {}) {
  return {
    id: 'arrival-1', kind: 'arrival', groupId: 'visit-1', guestIds: ['guest-1', 'guest-2', 'guest-3'],
    guestIndices: [0, 1, 4], fromTableId: null, toTableId: 'table-1', beforeCount: 0, afterCount: 3,
    roomId: 'main', createdAt: 0, points: [{ x: 600, y: 900 }, { x: 600, y: 500 }, { x: 400, y: 500 }],
    ...overrides,
  };
}
function finiteFrames(frames) {
  assert.equal(frames.length, 5);
  assert.equal(frames[0].offset, 0);
  assert.equal(frames.at(-1).offset, 1);
  frames.forEach((frame, index) => {
    assert.ok(!/NaN|Infinity|undefined/.test(frame.transform));
    const numbers = frame.transform.match(/-?\d+(?:\.\d+)?/g).map(Number);
    assert.ok(numbers.every(Number.isFinite));
    assert.ok(frame.offset >= 0 && frame.offset <= 1);
    if (index) assert.ok(frame.offset >= frames[index - 1].offset);
  });
}

async function harness(t, { trips = [trip()], strict = false } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/' });
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', runtimeKey];
  const originals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const camera = new OrthographicCamera(-8, 8, 6, -6, .1, 100);
  camera.position.set(15, 15, 20); camera.lookAt(6, 0, 4.5); camera.updateMatrixWorld();
  const runtime = { camera, size: { width: 1200, height: 900 }, frames: new Set() };
  for (const [key, value] of [['window', dom.window], ['document', dom.window.document], ['IS_REACT_ACT_ENVIRONMENT', true], [runtimeKey, runtime]]) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const tasks = new Map(), animations = [], finished = [];
  let taskId = 0, closed = false;
  dom.window.setTimeout = fn => { const id = ++taskId; tasks.set(id, fn); return id; };
  dom.window.clearTimeout = id => tasks.delete(id);
  dom.window.HTMLElement.prototype.animate = function (keyframes, options) {
    let resolve, reject;
    const animation = {
      element: this, initialFrames: keyframes, keyframes, options, cancelled: 0, updates: 0, currentTime: 0,
      finished: new Promise((yes, no) => { resolve = yes; reject = no; }),
      effect: { setKeyframes(next) { animation.keyframes = next; animation.updates++; } },
      cancel() { animation.cancelled++; reject(new dom.window.DOMException('Cancelled', 'AbortError')); },
      complete() { resolve(); },
    };
    animations.push(animation); return animation;
  };
  const { createRoot } = require('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  const finish = id => finished.push(id);
  const render = async next => {
    if (next) trips = next;
    const content = React.createElement(StudioArcadeOverlay, { trips, finish });
    await React.act(() => root.render(strict ? React.createElement(React.StrictMode, null, content) : content));
  };
  const close = async () => {
    if (closed) return; closed = true;
    await React.act(() => root.unmount());
    assert.equal(tasks.size, 0); assert.equal(runtime.frames.size, 0);
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  };
  t.after(close); await render();
  return {
    runtime, tasks, animations, finished, dom, close, render,
    start: async () => { const queued = [...tasks]; tasks.clear(); await React.act(() => queued.forEach(([, run]) => run())); },
    frame: async () => { await React.act(() => runtime.frames.forEach(run => run())); },
    complete: async (indices = animations.map((_, index) => index)) => { await React.act(async () => { indices.forEach(index => animations[index].complete()); await Promise.resolve(); }); },
  };
}

test('actual overlay projects finite staggered WAAPI keyframes for the actual avatar DOM', async t => {
  const h = await harness(t);
  assert.equal(h.dom.window.document.querySelectorAll('.mawall-avatar--walking').length, 3);
  assert.equal(h.animations.length, 0, 'walking yields before the initial room projection');
  await h.start();
  assert.equal(h.animations.length, 3);
  h.animations.forEach((animation, index) => {
    finiteFrames(animation.keyframes);
    assert.equal(animation.options.duration, 3800);
    assert.equal(animation.options.delay, index * 140);
    assert.equal(animation.options.fill, 'both');
  });
  assert.equal(h.dom.window.document.querySelector('.studio-arcade-overlay').getAttribute('data-arcade-active'), '1');
});

test('completion waits for the entire party and invokes finish once', async t => {
  const h = await harness(t); await h.start();
  await h.complete([0, 1]);
  assert.deepEqual(h.finished, []);
  await h.complete([2]);
  assert.deepEqual(h.finished, ['arrival-1']);
  await h.complete();
  assert.deepEqual(h.finished, ['arrival-1']);
});

test('unmount cancels active animations and never reports their cancellation as a completed trip', async t => {
  const h = await harness(t); await h.start();
  await h.close();
  assert.ok(h.animations.every(animation => animation.cancelled === 1));
  assert.deepEqual(h.finished, []);
});

test('unmount before the deferred start removes tasks without creating animations', async t => {
  const h = await harness(t);
  assert.equal(h.tasks.size, 1);
  await h.close();
  assert.equal(h.animations.length, 0);
  assert.deepEqual(h.finished, []);
});

test('camera and viewport changes reproject existing animations without restarting their timeline', async t => {
  const h = await harness(t); await h.start(); await h.frame();
  const firstTransforms = h.animations.map(animation => animation.keyframes[0].transform);
  h.animations.forEach(animation => { animation.currentTime = 1700; });
  const updates = h.animations.map(animation => animation.updates);
  await h.frame();
  assert.deepEqual(h.animations.map(animation => animation.updates), updates, 'an unchanged camera performs no keyframe writes');
  h.runtime.camera.position.x += 3;
  h.runtime.camera.updateMatrixWorld();
  await h.frame();
  assert.equal(h.animations.length, 3);
  assert.ok(h.animations.every(animation => animation.currentTime === 1700 && animation.cancelled === 0));
  assert.notDeepEqual(h.animations.map(animation => animation.keyframes[0].transform), firstTransforms);
  h.runtime.size = { width: 800, height: 600 };
  await h.render();
  assert.equal(h.animations.length, 3);
  h.animations.forEach(animation => finiteFrames(animation.keyframes));
  await h.complete();
  assert.deepEqual(h.finished, ['arrival-1']);
});

test('a zero-length route still produces valid monotonic offsets and can finish', async t => {
  const h = await harness(t, { trips: [trip({ points: Array.from({ length: 3 }, () => ({ x: 400, y: 500 })) })] });
  await h.start();
  h.animations.forEach(animation => finiteFrames(animation.keyframes));
  await h.complete();
  assert.deepEqual(h.finished, ['arrival-1']);
});

test('React StrictMode setup/cleanup does not duplicate walkers or completion callbacks', async t => {
  const h = await harness(t, { strict: true });
  assert.equal(h.tasks.size, 1);
  await h.start();
  assert.equal(h.animations.length, 3);
  await h.complete();
  assert.deepEqual(h.finished, ['arrival-1']);
});
