import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript');
const { JSDOM } = require('jsdom');
function load(file) {
  const source = readFileSync(new URL(`../components/floor-map/${file}`, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} }; new Function('module', 'exports', output)(module, module.exports); return module.exports;
}
const { subscribeStudioMotion } = load('studio-motion-clock.ts');
const { observeStudioThumbnailTargets, scheduleStudioThumbnailWork } = load('studio-thumbnail-work.ts');
function fixture(markup = '<canvas></canvas>') {
  const dom = new JSDOM(`<!doctype html>${markup}`), view = dom.window, doc = view.document;
  let now = 0, visibility = 'visible', timerId = 0, observers = 0, disconnects = 0;
  const timers = new Map(), idle = new Map(), mediaListeners = new Set(), controlListeners = new Set();
  const media = { matches: false, addEventListener: (_, fn) => mediaListeners.add(fn), removeEventListener: (_, fn) => mediaListeners.delete(fn) };
  const controls = { addEventListener: (_, fn) => controlListeners.add(fn), removeEventListener: (_, fn) => controlListeners.delete(fn) };
  Object.defineProperty(view.performance, 'now', { value: () => now });
  Object.defineProperty(doc, 'visibilityState', { get: () => visibility });
  view.matchMedia = () => media;
  view.setTimeout = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, at: now + delay }); return id; };
  view.clearTimeout = id => timers.delete(id);
  view.requestIdleCallback = fn => { const id = ++timerId; idle.set(id, fn); return id; };
  view.cancelIdleCallback = id => idle.delete(id);
  const instances = [];
  view.IntersectionObserver = class {
    targets = new Set();
    constructor(fn) { this.callback = fn; observers++; instances.push(this); }
    observe(target) { this.targets.add(target); }
    disconnect() { disconnects++; this.targets.clear(); }
    emit(entries) { this.callback(entries.map(([target, isIntersecting]) => ({ target, isIntersecting }))); }
  };
  return { dom, view, doc, timers, idle, instances, media, mediaListeners, controlListeners, controls,
    get observers() { return observers; }, get disconnects() { return disconnects; }, get now() { return now; },
    step() { const [id, next] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]; timers.delete(id); now = next.at; next.fn(); },
    setVisible(value) { visibility = value; doc.dispatchEvent(new view.Event('visibilitychange')); },
  };
}

test('100 employees share one timer, observer and draw per 12 fps batch', () => {
  const f = fixture(), canvas = f.doc.querySelector('canvas'); let updates = 0, draws = 0;
  const cleanups = Array.from({ length: 100 }, () => subscribeStudioMotion({ canvas, controls: f.controls, invalidate: () => draws++ }, {
    update: now => { updates++; return { next: now + 1000 / 12, changed: true }; }, pause: () => false,
  }));
  assert.equal(f.observers, 1); assert.equal(f.controlListeners.size, 1); assert.equal(f.mediaListeners.size, 1);
  assert.equal(f.timers.size, 0, 'never draw before the browser confirms canvas visibility');
  f.instances[0].emit([[canvas, true]]); assert.equal(f.timers.size, 1);
  for (let i = 0; i < 12; i++) f.step();
  assert.equal(updates, 1200); assert.equal(draws, 12); assert.ok(Math.abs(f.now - 11 * 1000 / 12) < 1e-6);
  assert.equal(f.timers.size, 1);
  cleanups.forEach(cleanup => cleanup()); cleanups[0]();
  assert.equal(f.timers.size, 0); assert.equal(f.disconnects, 1); assert.equal(f.mediaListeners.size, 0); assert.equal(f.controlListeners.size, 0);
  f.dom.window.close();
});

test('hidden, offscreen and reduced-motion states cancel all work and resume from browser events', () => {
  const f = fixture(), canvas = f.doc.querySelector('canvas'); let updates = 0, draws = 0, moved = false;
  const cleanup = subscribeStudioMotion({ canvas, controls: f.controls, invalidate: () => draws++ }, {
    update: now => { updates++; moved = true; return { next: now + 80, changed: true }; },
    pause: () => { const changed = moved; moved = false; return changed; },
  });
  f.instances[0].emit([[canvas, true]]); f.step(); assert.equal(updates, 1);
  f.setVisible('hidden'); assert.equal(f.timers.size, 0); assert.equal(draws, 1, 'hidden tabs need no last GPU redraw'); assert.equal(moved, false);
  f.setVisible('visible'); f.step(); assert.equal(updates, 2);
  f.instances[0].emit([[canvas, false]]); assert.equal(f.timers.size, 0); assert.equal(moved, false);
  f.controlListeners.forEach(fn => fn()); assert.equal(f.timers.size, 0);
  f.instances[0].emit([[canvas, true]]); f.step(); assert.equal(updates, 3);
  f.media.matches = true; f.mediaListeners.forEach(fn => fn()); assert.equal(f.timers.size, 0);
  f.media.matches = false; f.mediaListeners.forEach(fn => fn()); f.step(); assert.equal(updates, 4);
  cleanup(); f.dom.window.close();
});

test('a room with every character outside the camera sleeps without polling, then resumes on camera movement', () => {
  const f = fixture(), canvas = f.doc.querySelector('canvas'); let inFrustum = false, updates = 0;
  const cleanup = subscribeStudioMotion({ canvas, controls: f.controls, invalidate: () => {} }, {
    update: now => { updates++; return { next: inFrustum ? now + 83.33 : Infinity, changed: inFrustum }; }, pause: () => false,
  });
  f.instances[0].emit([[canvas, true]]); f.step(); assert.equal(f.timers.size, 0); assert.equal(updates, 1);
  inFrustum = true; for (let i = 0; i < 50; i++) f.controlListeners.forEach(fn => fn());
  assert.equal(f.timers.size, 1); f.step(); assert.equal(updates, 2); assert.equal(f.timers.size, 1);
  cleanup(); f.dom.window.close();
});

test('thumbnail queue only receives actual visible cards and pauses the selected preview with the document', () => {
  const f = fixture('<main><button data-studio-catalog-id="a"></button><button data-studio-catalog-id="b"></button><div class="studio-selected-thumbnail"></div></main>');
  const root = f.doc.querySelector('main'), [a, b, selection] = [...root.children]; let state;
  const stop = observeStudioThumbnailTargets(root, value => { state = value; });
  assert.deepEqual([...state.ids], []); assert.equal(state.selection, false);
  f.instances[0].emit([[a, true], [b, false], [selection, true]]);
  assert.deepEqual([...state.ids], ['a']); assert.equal(state.selection, true);
  f.instances[0].emit([[a, false], [b, true]]); assert.deepEqual([...state.ids], ['b']);
  f.setVisible('hidden'); assert.equal(state.ids.size, 0); assert.equal(state.selection, false);
  f.setVisible('visible'); assert.deepEqual([...state.ids], ['b']); assert.equal(state.selection, true);
  stop(); assert.equal(f.disconnects, 1); assert.equal(f.timers.size, 0); f.dom.window.close();
});

test('thumbnail geometry waits for idle, coalesces selection edits and ignores hidden/cancelled work', () => {
  const f = fixture(); let builds = 0;
  const cancelled = scheduleStudioThumbnailWork(f.doc, () => builds++, 160);
  assert.equal(builds, 0); assert.equal(f.idle.size, 0); assert.equal(f.timers.size, 1);
  cancelled(); assert.equal(f.timers.size, 0);
  const stop = scheduleStudioThumbnailWork(f.doc, () => builds++, 160); f.step();
  assert.equal(f.idle.size, 1); assert.equal(builds, 0);
  f.setVisible('hidden'); f.idle.values().next().value(); assert.equal(builds, 0);
  stop(); f.setVisible('visible');
  const next = scheduleStudioThumbnailWork(f.doc, () => builds++); assert.equal(f.idle.size, 1);
  f.idle.values().next().value(); assert.equal(builds, 1); next(); assert.equal(f.idle.size, 0);
  f.dom.window.close();
});

test('production without WebGL returns a typed recoverable error without attempting CPU projection', () => {
  const f = fixture(), canvas = f.doc.querySelector('canvas'); let svgCreated = 0;
  const source = readFileSync(new URL('../components/floor-map/studio-webgl-renderer.ts', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} }, three = require('three');
  class Renderer { constructor(parameters) { this.parameters = parameters; } }
  new Function('module', 'exports', 'require', 'HTMLCanvasElement', output)(module, module.exports, name =>
    name === 'three' ? { ...three, WebGLRenderer: Renderer } : name.endsWith('/SVGRenderer.js') ? { SVGRenderer: class { constructor() { svgCreated++; } } } : require(name), f.view.HTMLCanvasElement);
  canvas.getContext = () => null;
  assert.throws(() => module.exports.createStudioWebGLRenderer({ canvas }), module.exports.StudioWebGLUnavailableError);
  assert.equal(svgCreated, 0, 'no synchronous scene projection is attempted');
  const context = {}; canvas.getContext = name => name === 'webgl2' ? context : null;
  const renderer = module.exports.createStudioWebGLRenderer({ canvas });
  assert.equal(renderer.parameters.context, context); assert.equal(renderer.parameters.preserveDrawingBuffer, false);
  assert.equal(canvas.dataset.studioRenderer, 'webgl'); assert.equal(svgCreated, 0);
  f.dom.window.close();
});

test('the mounted catalogue builds visible geometry only after idle and cancels an in-flight selection when hidden', async () => {
  const React = require('react'), { createRoot } = require('react-dom/client');
  const f = fixture('<div id="host"></div>'), oldWindow = globalThis.window, oldDocument = globalThis.document;
  const oldRAF = globalThis.requestAnimationFrame, oldCancel = globalThis.cancelAnimationFrame, oldAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = f.view; globalThis.document = f.doc; globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.requestAnimationFrame = fn => f.view.setTimeout(fn, 0); globalThis.cancelAnimationFrame = id => f.view.clearTimeout(id);
  const captures = [], meshes = [];
  const camera = new (require('three').OrthographicCamera)();
  const context = { gl: {}, camera, size: { width: 200, height: 164 }, advance: () => {} };
  const source = readFileSync(new URL('../components/floor-map/StudioCatalogThumbnails.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} }, pass = ({ children }) => children;
  const overrides = {
    '@react-three/fiber': { Canvas: pass, useThree: () => context },
    './StudioSurfaceMaterial': { StudioSurfaceLibrary: pass }, './StudioMaterialLighting': { StudioMaterialLighting: () => null },
    './StudioDecor': { StudioModel: props => { meshes.push(props.variant); return null; } }, './salon-studio-model': { CATALOG: [] },
    './studio-renderer': { captureStudioThumbnailAsync: async () => 'data:image/webp;base64,test', createStudioThumbnailRenderer: () => {} },
    './studio-thumbnail-work': { observeStudioThumbnailTargets, scheduleStudioThumbnailWork },
  };
  new Function('module', 'exports', 'require', output)(module, module.exports, name => overrides[name] ?? require(name));
  const root = createRoot(f.doc.getElementById('host'));
  const catalog = ['a', 'b', 'offscreen'].map(id => ({ id, kind: 'cashier', variant: id, width: 100, depth: 80, height: 1.2 }));
  // Lights are intrinsic R3F nodes; silence React DOM's irrelevant tag warnings in this isolated host.
  const oldError = console.error;
  console.error = (...args) => { if (!/ambientLight|directionalLight|incorrect casing|unrecognized in this browser/.test(String(args[0]))) oldError(...args); };
  try {
    await React.act(async () => root.render(React.createElement('div', { className: 'mawall-studio' },
      ...catalog.map(item => React.createElement('button', { key: item.id, 'data-studio-catalog-id': item.id })),
      React.createElement(module.exports.StudioCatalogThumbnails, { items: catalog, onCapture: (id, image) => captures.push([id, image]) }))));
    assert.equal(meshes.length, 0);
    const buttons = [...f.doc.querySelectorAll('button')];
    await React.act(async () => f.instances[0].emit([[buttons[0], true], [buttons[1], true], [buttons[2], false]]));
    assert.equal(meshes.length, 0); assert.equal(f.idle.size, 1);
    await React.act(async () => { const [id, work] = f.idle.entries().next().value; f.idle.delete(id); work(); });
    assert.deepEqual(meshes, ['a']);
    await React.act(async () => f.step());
    assert.deepEqual(captures.map(([id]) => id), ['a']); assert.equal(f.idle.size, 1);
    await React.act(async () => { const [id, work] = f.idle.entries().next().value; f.idle.delete(id); work(); });
    assert.deepEqual(meshes, ['a', 'b']);
    await React.act(async () => f.setVisible('hidden'));
    assert.equal(f.timers.size, 0); assert.equal(f.idle.size, 0);
    assert.deepEqual(captures.map(([id]) => id), ['a']); assert.ok(!meshes.includes('offscreen'));
  } finally {
    await React.act(async () => root.unmount()); console.error = oldError;
    globalThis.window = oldWindow; globalThis.document = oldDocument; globalThis.requestAnimationFrame = oldRAF;
    globalThis.cancelAnimationFrame = oldCancel; globalThis.IS_REACT_ACT_ENVIRONMENT = oldAct; f.dom.window.close();
  }
});
