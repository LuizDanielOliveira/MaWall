import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const translate = (key) => key;

function setup(t) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost' });
  const frames = new Map();
  let frameId = 0;
  dom.window.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  dom.window.cancelAnimationFrame = id => frames.delete(id);
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  Object.defineProperties(dom.window.HTMLElement.prototype, {
    clientWidth: { get: () => 1200 }, clientHeight: { get: () => 800 },
  });
  const globals = {
    window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
    ResizeObserver: class { observe() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true, __svgTableRenders: 0, __svgObjectRenders: 0,
  };
  const originals = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const root = createRoot(dom.window.document.getElementById('root'));
  t.after(async () => {
    await React.act(() => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  const frame = async (time = performance.now()) => React.act(() => {
    const pending = [...frames.entries()];
    for (const [id, callback] of pending) { if (frames.delete(id)) callback(time); }
  });
  return { dom, root, frame, frames };
}

const noop = () => {};

test('300 SVG tables retain their subtrees during zoom and update only the changed table', async t => {
  const { dom, root, frame } = setup(t);
  const sourceUrl = new URL('../components/floor-map/SalonLiveScene.tsx', import.meta.url);
  const source = (await readFile(sourceUrl, 'utf8'))
    .replace('const seatCount =', 'globalThis.__svgTableRenders++; const seatCount =')
    .replace('const w = width / 2;', 'globalThis.__svgObjectRenders++; const w = width / 2;');
  const { SalonLiveScene } = await loadCompiledFixture(sourceUrl, { source, overrides: {
    'react-i18next': { useTranslation: () => ({ t: translate }) },
    './salon-view-model': { salonStateIcon: {} },
  } });
  const tables = Array.from({ length: 300 }, (_, i) => ({
    id: `table-${i}`, x: 100 + i % 20 * 120, y: 100 + Math.floor(i / 20) * 100,
    width: 80, height: 65, rotation: 0, zIndex: i, shape: 'rect', persisted: true,
  }));
  const telemetry = new Map(tables.map(({ id }) => [id, {
    id, code: id, name: id, areaName: '', statusKey: 'available', statusLabel: 'Livre',
    tone: '#0a0', capacity: 4, partySize: 0, elapsedLabel: '', billLabel: '', detailLabel: '4 lugares',
    stateKey: 'free', occupied: false, free: true, attention: false, riskLevel: 'calm', riskScore: 0,
    heat: 0, predictionLabel: null, customerName: null, showTimer: true, showCustomer: true,
    ai: false, reserved: false,
  }]));
  const selected = [];
  let props = {
    geometry: { width: 2500, height: 1700, tables, areas: [], objects: [{ id: 'bar', type: 'bar', label: 'Bar', x: 400, y: 30, width: 160, height: 50, rotation: 0, synthetic: false, signal: null }] },
    telemetry, pending: false, viewMode: 'operation', selectedTableId: null, movements: [],
    dimmedTableIds: new Set(), pulsingTableIds: new Set(), cameraStorageIdentity: 'svg-performance',
    onSelectTable: id => selected.push(id), onOpenTable: noop, onOpenMovementQueue: noop,
  };
  const render = () => React.act(() => root.render(React.createElement(SalonLiveScene, props)));
  await render();
  await frame();
  assert.equal(globalThis.__svgTableRenders, 300);
  assert.equal(globalThis.__svgObjectRenders, 1);
  const viewport = dom.window.document.querySelector('[data-floor-scene="svg"]');
  const zoomBefore = viewport.dataset.cameraZoom;
  for (let i = 0; i < 12; i++) {
    await React.act(() => viewport.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '+', bubbles: true })));
    await frame();
  }
  assert.notEqual(viewport.dataset.cameraZoom, zoomBefore);
  assert.equal(globalThis.__svgTableRenders, 300, 'zoom must not rebuild seats or telemetry for any table');
  assert.equal(globalThis.__svgObjectRenders, 1, 'architecture must not be rebuilt by camera frames');

  props = { ...props, telemetry: new Map([...telemetry].map(([id, info]) => [id, {
    ...info, ...(id === 'table-7' ? { stateKey: 'ready', statusLabel: 'Pronto', detailLabel: 'Entregar agora' } : {}),
  }])) };
  await render();
  assert.equal(globalThis.__svgTableRenders, 301, 'equal snapshots retain the other 299 tables');
  assert.match(dom.window.document.querySelector('[data-floor-table-id="table-7"]').textContent, /Entregar agora/);
  await React.act(() => dom.window.document.querySelector('[data-floor-table-id="table-7"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
  assert.deepEqual(selected, ['table-7'], 'retained nodes keep selection working');

  props = { ...props, selectedTableId: 'table-7', eligibleTableIds: new Set(['table-8']) };
  await render();
  assert.equal(dom.window.document.querySelector('[data-floor-table-id="table-7"]').getAttribute('aria-selected'), 'true');
  assert.equal(dom.window.document.querySelector('[data-floor-table-id="table-9"]').getAttribute('aria-disabled'), 'true');
  assert.equal(dom.window.document.querySelector('[data-floor-table-id="table-8"]').getAttribute('aria-disabled'), null);
});

test('selection camera tween finishes and manual input cancels an in-progress animation', async t => {
  const { root, frame, frames } = setup(t);
  const { useFloorCamera } = await loadCompiledFixture(new URL('../components/floor-map/use-floor-camera.ts', import.meta.url));
  let camera;
  function Harness({ selected }) {
    camera = useFloorCamera({
      contentBounds: { x: 0, y: 0, width: 2200, height: 1800 },
      selectedBounds: selected ? { x: 1900, y: 1400, width: 100, height: 100 } : null,
      storageIdentity: 'camera-animation',
    });
    return React.createElement('div', { ref: camera.viewportRef });
  }
  await React.act(() => root.render(React.createElement(Harness, { selected: false })));
  await frame();
  await React.act(() => camera.setManualCamera({ centerX: 500, centerY: 400, zoom: 1 }));
  await React.act(() => root.render(React.createElement(Harness, { selected: true })));
  const started = performance.now();
  for (let i = 1; i <= 25; i++) await frame(started + i * 16);
  assert.equal(frames.size, 0, 'a reconstructed selectedBounds must not restart the tween every frame');
  assert.ok(camera.camera.centerX > 1400, 'the selected table is brought into view');

  await React.act(() => camera.fitToContent());
  await frame(performance.now() + 16);
  assert.ok(frames.size > 0);
  await React.act(() => camera.panByPixels(80, 40));
  const manual = camera.camera;
  await frame(performance.now() + 500);
  assert.deepEqual(camera.camera, manual, 'an old fit tween must not overwrite the operator pan');
  assert.equal(frames.size, 0);
});
