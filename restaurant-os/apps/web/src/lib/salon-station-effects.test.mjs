import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/StudioStationEffects.tsx', import.meta.url);
const require = createRequire(sourceUrl);
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { JSDOM } = require('jsdom');
function moduleFromSource(source, overrides = {}) {
  const output = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', output)(module, module.exports, name =>
    Object.hasOwn(overrides, name) ? overrides[name] : require(name));
  return module.exports;
}
const effectsModel = moduleFromSource(readFileSync(new URL('./studio-station-effects-model.ts', sourceUrl), 'utf8'));
const { studioStationEffectAnchors, STATION_EFFECT_EQUIPMENT_BASIS, observeStationEffectVisibility } = effectsModel;
const { StudioStationEffects } = moduleFromSource(readFileSync(sourceUrl, 'utf8'), {
  './studio-station-effects-model': effectsModel,
  './studio-station-effects.css': {},
  '@react-three/drei': { Html: ({ children, position }) => React.createElement('div', { 'data-position': position.join(',') }, children) },
});
const appearance = (variant, kind = variant.startsWith('cashier') ? 'cashier' : variant.startsWith('bar') ? 'bar' : 'kitchen') => ({
  kind, variant, roomId: 'main', height: 1.8, seats: 0, shape: 'rect', color: '#555555', accent: '#666666', material: 'metal',
});

test('ambience stays anchored to actual equipment normalization, including handles and feet', () => {
  const subdivision = moduleFromSource(readFileSync(new URL('./subdivide-furniture-faces.ts', sourceUrl), 'utf8'));
  // Only expose the pre-normalization bounds to verify the exported geometry.
  const source = readFileSync(new URL('./studio-equipment-geometry.ts', sourceUrl), 'utf8')
    .split('export const StudioEquipment =')[0]
    .replace('return { parts, size: dimensions.toArray() as Vec3 };',
      'return { parts, size: dimensions.toArray() as Vec3, origin: [center.x, bounds.min.y, center.z] };');
  const { buildStudioEquipmentGeometry } = moduleFromSource(source, {
    './subdivide-furniture-faces': subdivision,
    './StudioSurfaceMaterial': {},
    './studio-renderer': {},
    './studio-renderer-kind': {},
  });
  for (const [variant, basis] of Object.entries(STATION_EFFECT_EQUIPMENT_BASIS)) {
    const geometry = buildStudioEquipmentGeometry(variant, '#555555', '#666666');
    try {
      for (let axis = 0; axis < 3; axis++) {
        assert.ok(Math.abs(basis.size[axis] - geometry.size[axis]) < .00005, `${variant}: size axis ${axis}`);
        assert.ok(Math.abs(basis.origin[axis] - geometry.origin[axis]) < .00005, `${variant}: origin axis ${axis}`);
      }
    } finally { geometry.parts.forEach(({ geometry }) => geometry.dispose()); }
  }
});

test('steam originates at the lid and espresso cup, while receipt originates at the printer slit', () => {
  for (const [variant, kind, point] of [
    ['kitchen-industrial', 'steam', [-.93, 1.158, -.17]],
    ['kitchen-bistro', 'steam', [-.74, 1.154, -.17]],
    ['bar-cafe', 'steam', [-.63, 1.253, .012]],
    ['cashier-classic', 'receipt', [.43, 1.123, -.142]],
    ['cashier-compact', 'receipt', [.3, 1.123, -.142]],
  ]) {
    const basis = STATION_EFFECT_EQUIPMENT_BASIS[variant];
    const anchors = studioStationEffectAnchors({ ...appearance(variant), height: basis.size[1] }, basis.size[0], basis.size[2]);
    const actual = anchors.find(anchor => anchor.kind === kind);
    actual.position.forEach((value, axis) => assert.ok(Math.abs(value - (point[axis] - basis.origin[axis])) < .00001, variant));
  }
});

test('stretching any station never multiplies particles, overflows numbers or mutates its appearance', () => {
  for (const variant of Object.keys(STATION_EFFECT_EQUIPMENT_BASIS)) {
    const input = Object.freeze(appearance(variant));
    const normal = studioStationEffectAnchors(input, 2, .8);
    for (const extent of [0, -.1, .05, 1000, 1e200, NaN, Infinity]) {
      const anchors = studioStationEffectAnchors({ ...input, height: extent }, extent, extent);
      assert.equal(anchors.length, normal.length, variant);
      assert.ok(anchors.length <= 2);
      for (const anchor of anchors) {
        assert.ok(anchor.position.every(Number.isFinite), variant);
        assert.ok(anchor.scale > 0 && anchor.scale <= 1.2, variant);
      }
    }
  }
});

test('custom models, non-stations and the kiosk do not gain invented machine activity', () => {
  assert.deepEqual(studioStationEffectAnchors({ ...appearance('cashier-classic'), assetId: 'custom-glb' }, 2, 1), []);
  assert.deepEqual(studioStationEffectAnchors(appearance('kitchen-bistro', 'table'), 2, 1), []);
  assert.deepEqual(studioStationEffectAnchors(appearance('cashier-selfservice'), 2, 1), []);
  assert.deepEqual(studioStationEffectAnchors(appearance('fridge-display'), 2, 1).map(anchor => anchor.kind), ['appliance']);
  assert.ok(!studioStationEffectAnchors(appearance('kitchen-sushi'), 2, 1).some(anchor => anchor.kind === 'steam'));
});

test('legacy counters retain independent, correctly placed bounded effects', () => {
  const kitchen = studioStationEffectAnchors({ ...appearance('', 'kitchen'), height: 1 }, 2.5, .63)[0];
  [-.85, 1.217, -.1197].forEach((coordinate, axis) => assert.ok(Math.abs(kitchen.position[axis] - coordinate) < .00001));
  assert.equal(kitchen.kind, 'steam');
  const cashier = studioStationEffectAnchors(appearance('', 'cashier'), 1, .8)[0];
  assert.equal(cashier.kind, 'receipt');
  assert.ok(cashier.position[0] > 0, 'printer remains on the register side');
  assert.equal(studioStationEffectAnchors(appearance('', 'bar'), 3, .9).length, 1);
});

test('disabled/editing effects render no DOM or invisible scene nodes, and active particles stay decorative', () => {
  const props = { appearance: appearance('kitchen-industrial'), width: 3.2, depth: 1, enabled: false };
  assert.equal(renderToStaticMarkup(React.createElement(StudioStationEffects, props)), '');
  const markup = renderToStaticMarkup(React.createElement(StudioStationEffects, { ...props, enabled: true }));
  assert.equal((markup.match(/data-station-effect=/g) ?? []).length, 2);
  assert.equal((markup.match(/<i>/g) ?? []).length, 6);
  assert.equal((markup.match(/aria-hidden="true"/g) ?? []).length, 2);
  assert.ok(!markup.includes('<button') && !markup.includes('role="status"'));
});

test('all stations share one observer; hidden, offscreen and reduced-motion pause without timers', () => {
  const dom = new JSDOM('<!doctype html><div id="a"></div><div id="b"></div><div id="c"></div>');
  const doc = dom.window.document;
  let visibility = 'visible', constructions = 0, disconnects = 0, observer, docListeners = 0;
  const mediaListeners = new Set();
  const media = { matches: false, addEventListener: (_, listener) => mediaListeners.add(listener), removeEventListener: (_, listener) => mediaListeners.delete(listener) };
  dom.window.matchMedia = () => media;
  Object.defineProperty(doc, 'visibilityState', { get: () => visibility });
  const add = doc.addEventListener.bind(doc), remove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (name, ...args) => { if (name === 'visibilitychange') docListeners++; return add(name, ...args); };
  doc.removeEventListener = (name, ...args) => { if (name === 'visibilitychange') docListeners--; return remove(name, ...args); };
  dom.window.setTimeout = dom.window.setInterval = dom.window.requestAnimationFrame = () => { throw new Error('Decoration must not schedule JS animation'); };
  dom.window.IntersectionObserver = class {
    observed = new Set();
    constructor(callback) { constructions++; observer = this; this.callback = callback; }
    observe(target) { this.observed.add(target); }
    unobserve(target) { this.observed.delete(target); }
    disconnect() { disconnects++; this.observed.clear(); }
    visible(target, isIntersecting) { this.callback([{ target, isIntersecting }]); }
  };
  const elements = ['a', 'b', 'c'].map(id => doc.getElementById(id));
  const cleanups = elements.map(observeStationEffectVisibility);
  try {
    assert.equal(constructions, 1);
    assert.equal(docListeners, 1);
    assert.equal(mediaListeners.size, 1);
    assert.ok(elements.every(element => element.dataset.stationFxRunning === 'false'));
    for (const element of elements) observer.visible(element, true);
    assert.ok(elements.every(element => element.style.getPropertyValue('--station-fx-play-state') === 'running'));
    observer.visible(elements[1], false);
    assert.equal(elements[1].dataset.stationFxRunning, 'false');
    visibility = 'hidden'; doc.dispatchEvent(new dom.window.Event('visibilitychange'));
    assert.ok(elements.every(element => element.dataset.stationFxRunning === 'false'));
    visibility = 'visible'; doc.dispatchEvent(new dom.window.Event('visibilitychange'));
    assert.equal(elements[0].dataset.stationFxRunning, 'true');
    assert.equal(elements[1].dataset.stationFxRunning, 'false');
    media.matches = true; mediaListeners.forEach(listener => listener());
    assert.ok(elements.every(element => element.dataset.stationFxRunning === 'false'));
    media.matches = false; mediaListeners.forEach(listener => listener());
    assert.equal(elements[2].dataset.stationFxRunning, 'true');
    cleanups[0](); cleanups[0] = () => {};
    assert.equal(disconnects, 0);
    assert.equal(observer.observed.size, 2);
    observer.visible(elements[0], false);
    assert.equal(elements[0].dataset.stationFxRunning, 'true', 'late observer callbacks cannot reactivate removed effects');
  } finally { cleanups.forEach(cleanup => cleanup()); dom.window.close(); }
  assert.equal(disconnects, 1);
  assert.equal(mediaListeners.size, 0);
  assert.equal(docListeners, 0);
});

test('older browsers without IntersectionObserver still respect hidden and reduced-motion settings', () => {
  const dom = new JSDOM('<!doctype html><div></div>');
  const element = dom.window.document.querySelector('div');
  const mediaListeners = new Set();
  const media = { matches: true, addEventListener: (_, fn) => mediaListeners.add(fn), removeEventListener: (_, fn) => mediaListeners.delete(fn) };
  dom.window.matchMedia = () => media;
  const cleanup = observeStationEffectVisibility(element);
  try {
    assert.equal(element.dataset.stationFxRunning, 'false');
    media.matches = false; mediaListeners.forEach(fn => fn());
    assert.equal(element.dataset.stationFxRunning, 'true');
  } finally { cleanup(); dom.window.close(); }
  assert.equal(mediaListeners.size, 0);
});
