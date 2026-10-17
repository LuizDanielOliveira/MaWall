import './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const sourceUrl = new URL('../components/floor-map/SalonStudioScene.tsx', import.meta.url);
const load = name => loadCompiledFixture(new URL(`../components/floor-map/${name}`, import.meta.url));

test('camera labels and adaptive resolution do not rerender furniture; actual table updates still do', async t => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, __salonObjectRenders: 0 };
  const originals = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const root = createRoot(dom.window.document.getElementById('root'));
  const oldError = console.error;
  // Intrinsic Three nodes use a DOM host only in this test; GPU work is measured in browser.
  console.error = (...args) => {
    if (!/unrecognized in this browser|incorrect casing|React does not recognize|non-boolean attribute/.test(String(args[0]))) oldError(...args);
  };
  t.after(async () => {
    await React.act(() => root.unmount());
    console.error = oldError;
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });

  const noop = () => null, pass = props => props.children;
  const listeners = new Set();
  let store = {
    gl: { domElement: dom.window.document.createElement('canvas') },
    raycaster: { ray: { intersectPlane: () => null } }, invalidate: noop,
    camera: { zoom: 1, position: { copy: () => ({ add: noop }) }, lookAt: noop, updateProjectionMatrix: noop },
    size: { width: 1200, height: 800 }, performance: { current: 1 },
  };
  const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  function useThree(selector = value => value) {
    return React.useSyncExternalStore(subscribe, () => selector(store));
  }
  const labels = await load('studio-label-context.ts');
  let setLabels;
  function LabelLayer({ children }) {
    const [state, setState] = React.useState(labels.EMPTY_STUDIO_LABEL_STATE);
    setLabels = setState;
    return React.createElement(labels.StudioLabelContext.Provider, { value: state }, children);
  }
  const modules = {};
  let compactObjects = 0, detailedObjects = 0;
  for (const [module, names] of Object.entries({
    StudioDecor: ['StudioModel'], StudioContactShadow: ['StudioContactShadow'], StudioArchitecture: ['StudioArchitecture'],
    SalonStudioFloor: ['StudioFloorSurface'], StudioMaterialLighting: ['StudioMaterialLighting', 'StudioSceneLighting'],
    StudioArcadeOverlay: ['StudioArcadeOverlay'], StudioStaffAvatar: ['StudioStaffAvatar'],
    StudioStaffPlacement: ['StudioStaffPlacement'], StudioShadowCache: ['StudioShadowCache'],
    StudioStationEffects: ['StudioStationEffects'], StudioOccupancyGlow: ['StudioOccupancyGlow'],
    'salon-staff-model': ['studioStaffRole', 'studioStaffSettings'], 'salon-arcade-model': ['arcadeGuestIndex'],
  })) modules[`./${module}`] = Object.fromEntries(names.map(name => [name, noop]));
  modules['./StudioCompactTable'] = { StudioCompactTable: () => { compactObjects++; return null; } };
  modules['./StudioDecor'] = { StudioModel: () => { detailedObjects++; return null; } };
  const theme = { name: 'light', occupancyGlow: 0, glowColor: '#ff6b4a' };
  const source = (await readFile(sourceUrl, 'utf8')).replace('const group = useRef<Group>(null);',
    'globalThis.__salonObjectRenders++; const group = useRef<Group>(null);');
  const { SalonStudioScene } = await loadCompiledFixture(sourceUrl, { source, overrides: {
    ...modules,
    './StudioRetainedCanvas': { StudioRetainedCanvas: pass },
    '@react-three/fiber': { useThree },
    './StudioAdaptiveDpr': { StudioAdaptiveDpr: noop },
    '@react-three/drei': { Html: pass, OrbitControls: noop },
    './StudioSurfaceMaterial': { StudioSurfaceLibrary: pass },
    './StudioLabelLayer': { StudioLabelLayer: LabelLayer },
    './studio-label-context': labels,
    './studio-theme': { useStudioTheme: () => theme },
    './studio-status': await load('studio-status.ts'),
    './StudioTableBadge': { StudioTableBadge: props => React.createElement('button', { 'data-table': props.table.id, onClick: props.onSelect }, props.telemetry?.detailLabel ?? props.table.status) },
    '../../lib/retryable-lazy': { retryableLazyComponent: () => noop },
    './studio-webgl-renderer': { createStudioWebGLRenderer: () => ({}) },
    './studio-renderer-lifecycle': await load('studio-renderer-lifecycle.ts'),
    './studio-operational-marker': await load('studio-operational-marker.ts'),
  } });
  const room = { id: 'main', width: 900, depth: 700 };
  const object = (id, kind, tableId = null) => ({
    id, tableId, type: kind, label: id, x: 200, y: 200, width: 100, height: 100,
    rotation: 0, zIndex: 0, locked: false, metadata: {}, appearance: { kind, roomId: room.id, height: 1.2 },
  });
  const objects = [object('table-object', 'table', 'table-1'), object('kitchen-object', 'kitchen'), object('plant-object', 'plant')];
  const tables = [{ id: 'table-1', code: '01', status: 'AVAILABLE' }];
  const telemetry = new Map([['table-1', { stateKey: 'free', detailLabel: '4 lugares' }]]);
  const selected = [];
  let props = {
    document: { objects, rooms: [room], brightness: 1 }, room, tables,
    arcade: { trips: [], guests: { tables: {} }, finishTrip: noop }, editing: false,
    operational: { objectSignals: new Map(), stationSignals: { kitchen: { value: '1', detail: 'Em preparo' } },
      viewMode: 'operation', telemetry, dimmedTableIds: new Set(), pulsingTableIds: new Set() },
    onSelect: id => selected.push(id), onMove: noop, onDragStart: noop, onDragEnd: noop, onSelectStaff: noop, onMoveStaff: noop,
    fitKey: 0, zoom: 1, grid: false, labels: true,
  };
  const render = () => React.act(() => root.render(React.createElement(SalonStudioScene, props)));
  await render();
  assert.equal(globalThis.__salonObjectRenders, 3);
  assert.equal(dom.window.document.querySelectorAll('.studio-place-label').length, 1);

  await React.act(() => setLabels({ moving: true, hidden: new Set() }));
  assert.equal(globalThis.__salonObjectRenders, 3, 'camera start only changes the label leaves');
  assert.equal(dom.window.document.querySelectorAll('.studio-place-label').length, 0);
  assert.equal(dom.window.document.querySelectorAll('[data-table]').length, 1, 'table markers remain interactive while moving');
  await React.act(() => setLabels({ moving: false, hidden: new Set(['table-object']) }));
  assert.equal(globalThis.__salonObjectRenders, 3, 'camera settling and occlusion still leave furniture alone');
  assert.equal(dom.window.document.querySelectorAll('[data-table]').length, 0);
  assert.equal(dom.window.document.querySelectorAll('.studio-place-label').length, 1);

  await React.act(() => { store = { ...store, performance: { current: .55 } }; listeners.forEach(fn => fn()); });
  assert.equal(globalThis.__salonObjectRenders, 3, 'adaptive DPR is not an object input');
  await React.act(() => setLabels({ moving: false, hidden: new Set() }));
  await React.act(() => dom.window.document.querySelector('[data-table]').click());
  assert.deepEqual(selected, ['table-object']);

  props = { ...props, tables: [{ ...tables[0], status: 'WAITING_PAYMENT' }], operational: { ...props.operational,
    telemetry: new Map([['table-1', { stateKey: 'payment', detailLabel: 'R$ 42,00 · 12 min' }]]) } };
  await render();
  assert.equal(globalThis.__salonObjectRenders, 4, 'a changed table still renders immediately; unrelated furniture stays stable');
  assert.equal(dom.window.document.querySelector('[data-table]').textContent, 'R$ 42,00 · 12 min');

  const manyTables = Array.from({ length: 65 }, (_, index) => object(`large-${index}`, 'table', `table-${index}`));
  props = { ...props, document: { ...props.document, objects: manyTables }, tables: [], operational: undefined, labels: false };
  compactObjects = 0; detailedObjects = 0;
  await render();
  assert.equal(compactObjects, 65, 'large rooms automatically mount the bounded compact table geometry');
  assert.equal(detailedObjects, 0);
  props = { ...props, selectedId: 'large-4' };
  await render();
  assert.equal(detailedObjects, 1, 'selecting a table restores its authored full-detail model');
  assert.equal(compactObjects, 65, 'selection leaves all other table models untouched');
});
