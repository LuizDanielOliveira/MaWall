// Focused proof: real component + React Activity + installed Leaflet.
// Public EventTarget registration ledger; no private Leaflet fields or SDK mock.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const repo = resolve(web, '../../..');
const sourcePath = process.env.MAWALL_LEAFLET_SCROLL_SOURCE || join(web, 'src/components/delivery/LeafletDeliveryMap.tsx');
const originalModule = pathToFileURL(join(web, 'src/components/delivery/LeafletDeliveryMap.tsx')).href;
const require = createRequire(join(web, 'package.json'));
const { JSDOM } = require('jsdom');
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
const testing = await import(pathToFileURL(join(web, 'src/lib/testing/mount-tsx.mjs')).href);
testing.registerTsxHooks();
registerHooks({
  load(url, context, next) {
    if (url !== originalModule) return next(url, context);
    return { format: 'module', shortCircuit: true, source: esbuild.transformSync(readFileSync(sourcePath, 'utf8'), { loader: 'tsx', format: 'esm', jsx: 'automatic', sourcefile: sourcePath }).code };
  },
});
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');

test('owned Leaflet scroll listeners follow real map lifetime', async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://mawall.test/app/delivery', pretendToBeVisual: true });
  const w = dom.window, doc = w.document;
  w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  for (const [key, value] of [['clientWidth', 600], ['clientHeight', 500]]) Object.defineProperty(w.HTMLElement.prototype, key, { configurable: true, get: () => value });
  // Preserve the existing test seam: no tile transport, native layout or motion proof.
  const timers = new Map(), frames = new Map(); let timerSeq = 0, frameSeq = 0;
  w.setTimeout = (fn, _delay, ...args) => { const id = ++timerSeq; timers.set(id, () => fn(...args)); return id; };
  w.clearTimeout = id => timers.delete(id);
  w.requestAnimationFrame = fn => { const id = ++frameSeq; frames.set(id, fn); return id; };
  w.cancelAnimationFrame = id => frames.delete(id);
  const globals = { window: w, document: doc, navigator: w.navigator, HTMLElement: w.HTMLElement, Element: w.Element, Node: w.Node, SVGElement: w.SVGElement, getComputedStyle: w.getComputedStyle.bind(w), ResizeObserver: class { observe() {} disconnect() {} }, requestAnimationFrame: w.requestAnimationFrame, cancelAnimationFrame: w.cancelAnimationFrame, IS_REACT_ACT_ENVIRONMENT: true };
  const originals = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });

  // Observe the browser API without replacing listener callbacks or changing dispatch.
  const active = new WeakMap();
  const add = w.EventTarget.prototype.addEventListener, remove = w.EventTarget.prototype.removeEventListener;
  const capture = options => typeof options === 'boolean' ? options : Boolean(options?.capture);
  w.EventTarget.prototype.addEventListener = function(type, listener, options) {
    const result = add.call(this, type, listener, options);
    if (type === 'scroll' && this instanceof w.HTMLElement && this.classList.contains('rd-leaflet-map')) {
      const entries = active.get(this) || [];
      if (!entries.some(item => item.listener === listener && item.capture === capture(options))) entries.push({ listener, capture: capture(options) });
      active.set(this, entries);
    }
    return result;
  };
  w.EventTarget.prototype.removeEventListener = function(type, listener, options) {
    const result = remove.call(this, type, listener, options);
    if (type === 'scroll' && active.has(this)) active.set(this, active.get(this).filter(item => item.listener !== listener || item.capture !== capture(options)));
    return result;
  };
  const count = host => active.get(host)?.length || 0;
  const React = require('react'), { createRoot } = require('react-dom/client'), L = require('leaflet');
  const { LeafletDeliveryMap } = await import(originalModule);
  const { configureFormatting } = await import(pathToFileURL(join(web, 'src/ui/formatters.ts')).href);
  configureFormatting({ locale: 'pt-BR', currency: 'BRL', timeZone: 'America/Sao_Paulo' });
  await testing.initPtBrI18n();

  const maps = [], removed = [];
  const initialize = L.Map.prototype.initialize, removeMap = L.Map.prototype.remove;
  L.Map.prototype.initialize = function(...args) { maps.push(this); return initialize.apply(this, args); };
  L.Map.prototype.remove = function(...args) { const result = removeMap.apply(this, args); removed.push(this); return result; };
  t.after(() => {
    L.Map.prototype.initialize = initialize; L.Map.prototype.remove = removeMap;
    w.EventTarget.prototype.addEventListener = add; w.EventTarget.prototype.removeEventListener = remove;
    dom.window.close();
    for (const [key, descriptor] of originals) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key];
  });

  // Reuse the repository DTO unchanged, as in the existing real-engine proof.
  const fixturePath = join(web, 'src/lib/leaflet-engine-lifecycle.test.mjs');
  const fixtureSource = readFileSync(fixturePath, 'utf8');
  const start = fixtureSource.indexOf('  const T0 = '), end = fixtureSource.indexOf('  const rootEl = ', start);
  assert.ok(start >= 0 && end > start);
  // Test only: the evaluated slice is this repository's own fixture file, read from disk above.
  // nosemgrep: mawall.javascript.no-dynamic-code-evaluation
  const { props } = new Function(fixtureSource.slice(start, end) + '\nreturn { props };')();

  async function fixture({ strict = false } = {}) {
    const rootEl = doc.getElementById('root'), root = createRoot(rootEl);
    let state = { hidden: false, identity: 'A', allowed: true, props: props() };
    const render = () => {
      const leaf = state.allowed ? React.createElement(React.Activity, { key: state.identity, mode: state.hidden ? 'hidden' : 'visible' }, React.createElement(LeafletDeliveryMap, state.props)) : null;
      return strict ? React.createElement(React.StrictMode, null, leaf) : leaf;
    };
    async function update(delta = {}) { state = { ...state, ...delta }; await React.act(async () => root.render(render())); }
    await update();
    return { get state() { return state; }, update, host: () => rootEl.querySelector('.rd-leaflet-map'), map: () => maps.at(-1), close: () => React.act(async () => root.unmount()) };
  }
  function activeMapWorks(f) {
    const map = f.map(), host = f.host();
    assert.equal(map.getContainer(), host);
    assert.ok(host.isConnected);
    assert.equal(host.querySelectorAll('.leaflet-control-zoom').length, 1);
    const size = map.getSize();
    assert.deepEqual([size.x, size.y], [600, 500], 'integer center is a precondition of the half-pixel bound');
    const previousZoom = map.getZoom(), zoom = previousZoom === 14 ? 15 : 14;
    function assertProjectedCenter(target) {
      const actual = map.project(map.getCenter(), zoom), wanted = map.project(target, zoom);
      // Leaflet 1.9.4 Map.latLngToLayerPoint rounds project(); panBy rounds
      // its offset. This even-sized viewport and integer pane coordinates
      // make _getCenterOffset integral, so its truncation adds no error.
      // Each axis is at most 0.5 CSS px from the requested projected center;
      // 1e-6 px allows only floating point project/unproject round-trip noise.
      for (const axis of ['x', 'y']) {
        assert.ok(Number.isFinite(actual[axis]) && Number.isFinite(wanted[axis]));
        assert.ok(Math.abs(actual[axis] - wanted[axis]) <= 0.500001,
          `${axis} center differs by ${Math.abs(actual[axis] - wanted[axis])} projected pixels`);
      }
    }
    map.setView([-23.56, -46.64], zoom, { animate: false });
    assert.equal(map.getZoom(), zoom); assert.notEqual(map.getZoom(), previousZoom);
    assertProjectedCenter([-23.56, -46.64]);
    const beforePan = map.project(map.getCenter(), zoom);
    map.setView([-23.5603, -46.6403], zoom, { animate: false });
    assert.equal(map.getZoom(), zoom);
    assertProjectedCenter([-23.5603, -46.6403]);
    const afterPan = map.project(map.getCenter(), zoom);
    assert.ok(Math.abs(afterPan.x - beforePan.x) > 1 && Math.abs(afterPan.y - beforePan.y) > 1,
      'the live map actually pans on both axes at the same zoom');
    host.scrollTop = 41; host.scrollLeft = 23;
    host.dispatchEvent(new w.Event('scroll'));
    assert.equal(host.scrollTop, 0, 'the current SDK scroll guard still runs');
    assert.equal(host.scrollLeft, 0);
  }

  await t.test('Activity cleanup removes the SDK listener on the retained host and reveal installs exactly one', async () => {
    const f = await fixture();
    try {
      const host = f.host();
      assert.equal(count(host), 1);
      for (let cycle = 0; cycle < 3; cycle++) {
        const previous = f.map();
        await f.update({ hidden: true });
        assert.ok(host.isConnected, 'React keeps the same native host');
        assert.ok(removed.includes(previous));
        assert.equal(count(host), 0, `no SDK scroll callback after hide ${cycle}`);
        host.scrollTop = 31; host.dispatchEvent(new w.Event('scroll'));
        assert.equal(host.scrollTop, 31, 'destroyed map cannot intercept host scroll');
        await f.update({ hidden: false });
        assert.equal(f.host(), host); assert.notEqual(f.map(), previous);
        assert.equal(count(host), 1);
        await React.act(async () => activeMapWorks(f));
      }
    } finally { await f.close(); }
  });

  await t.test('native third-party listeners in both capture modes survive hide, reveal and final unmount', async () => {
    const f = await fixture(); const host = f.host(); let calls = 0;
    const thirdParty = () => { calls++; };
    host.addEventListener('scroll', thirdParty, false); host.addEventListener('scroll', thirdParty, true);
    try {
      assert.equal(count(host), 3);
      await f.update({ hidden: true });
      host.scrollTop = 29; host.dispatchEvent(new w.Event('scroll'));
      assert.equal(calls, 2); assert.equal(host.scrollTop, 29); assert.equal(count(host), 2);
      await f.update({ hidden: false });
      assert.equal(count(host), 3);
      await React.act(async () => activeMapWorks(f));
      assert.equal(calls, 4);
    } finally { await f.close(); }
    assert.equal(host.isConnected, false); assert.equal(count(host), 2);
    host.scrollTop = 19; host.dispatchEvent(new w.Event('scroll'));
    assert.equal(calls, 6); assert.equal(host.scrollTop, 19);
    host.removeEventListener('scroll', thirdParty, false); host.removeEventListener('scroll', thirdParty, true);
    assert.equal(count(host), 0);
  });

  await t.test('origin replacement cleans only the completed generation and leaves the new map functional', async () => {
    const f = await fixture();
    try {
      const host = f.host();
      for (let index = 0; index < 3; index++) {
        const previous = f.map(), data = structuredClone(f.state.props.data);
        data.origin.lat -= 0.01;
        await f.update({ props: { ...f.state.props, data } });
        assert.equal(f.host(), host); assert.ok(removed.includes(previous)); assert.notEqual(f.map(), previous);
        assert.equal(count(host), 1, 'old cleanup did not keep its callback or remove the new one');
        await React.act(async () => activeMapWorks(f));
      }
    } finally { await f.close(); }
  });

  await t.test('StrictMode replay and Activity reattachment each leave one current listener', async () => {
    const createdBefore = maps.length, f = await fixture({ strict: true });
    try {
      const host = f.host();
      assert.ok(maps.length >= createdBefore + 2, 'StrictMode actually replayed map setup');
      assert.equal(count(host), 1);
      await f.update({ hidden: true }); assert.equal(count(host), 0);
      await f.update({ hidden: false }); assert.equal(f.host(), host); assert.equal(count(host), 1);
      await React.act(async () => activeMapWorks(f));
    } finally { await f.close(); }
  });

  await t.test('identity replacement and permission removal clean the captured old host', async () => {
    const f = await fixture();
    try {
      const oldHost = f.host();
      await f.update({ identity: 'B' });
      assert.notEqual(f.host(), oldHost); assert.equal(oldHost.isConnected, false); assert.equal(count(oldHost), 0);
      const currentHost = f.host(); assert.equal(count(currentHost), 1);
      await f.update({ allowed: false });
      assert.equal(f.host(), null); assert.equal(count(currentHost), 0);
      await f.update({ allowed: true }); assert.equal(count(f.host()), 1);
      await React.act(async () => activeMapWorks(f));
    } finally { await f.close(); }
  });

  t.diagnostic(JSON.stringify({ sourcePath, sourceSha256: sha(sourcePath), fixturePath, fixtureSha256: sha(fixturePath), leafletVersion: L.version, limitation: 'Real SDK listener lifetime in jsdom; no native GC, retained-size, pixels, gestures, idle, physical Mac or latency certification.' }));
});
