import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { registerTsxHooks } from './testing/mount-tsx.mjs';

registerTsxHooks({ stubs: {
  '/components/floor-map/SalonStudioScene.tsx': `
    import { createElement, useEffect } from 'react';
    export function SalonStudioScene(props) {
      globalThis.__studioOperationScene = props;
      useEffect(() => { globalThis.__studioCameraCommits++; }, [props.room.id, props.room.width, props.room.depth, props.zoom, props.fitKey, props.focusObject]);
      return createElement('div', { 'data-test-scene': props.room.id });
    }`,
  '/components/floor-map/useSalonArcade.ts': `export function useSalonArcade() { return { guests: { tables: {} }, trips: [], finishTrip() {}, reducedMotion: false }; }`,
} });
await import('./testing/studio-fixtures.mjs');
const React = await import('react');
const { SalonStudioOperational } = await import('../components/floor-map/SalonStudioOperational.tsx');
const { floorStudioScope, readFloorSpatialRenderer, writeFloorSpatialRenderer } = await import('../features/floor/floor-studio-preference.ts');

const room = id => ({ id, name: id === 'main' ? 'Salão' : 'Varanda', width: 1000, depth: 800, floor: 'walnut', wallColor: '#223322', boundary: true });
const object = (id, tableId, roomId) => ({ id, tableId, type: 'table', x: 200, y: 250, width: 100, height: 100, rotation: 0, zIndex: 1, locked: false, metadata: {},
  appearance: { kind: tableId ? 'table' : 'plant', material: 'walnut', color: '#223322', accent: '#332211', height: 1, seats: 4, shape: 'square', roomId } });
const fixtureDocument = () => ({ schema: 1, mapId: 'map-1', baseVersion: 1, rooms: [room('main'), room('patio')],
  objects: [object('o1', 't1', 'main'), object('o2', 't2', 'patio'), object('plant', null, 'main')], brightness: 1, brand: 'Mawall', data: {} });

async function harness(t, overrides = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/dashboard/floor' });
  const values = { window: dom.window, document: dom.window.document, sessionStorage: dom.window.sessionStorage,
    localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true, __studioOperationScene: null, __studioCameraCommits: 0 };
  const originals = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  const selected = [], opened = [];
  let props = { document: fixtureDocument(), scope: 'tenant:branch:operator:map-1', onUnavailable() {},
    context: { tables: ['t1', 't2', 't3'].map((id, index) => ({ id, code: String(index + 1), status: 'AVAILABLE' })),
      selectedTableId: null, locateRequest: null, fitNonce: 0, fullscreen: false, drawerOpen: false,
      viewMode: 'operation', telemetry: new Map(), dimmedTableIds: new Set(), pulsingTableIds: new Set(),
      onSelectTable: id => selected.push(id), onOpenTable: id => opened.push(id),
    }, ...overrides };
  const render = async (next = {}) => {
    props = { ...props, ...next, context: { ...props.context, ...next.context } };
    await React.act(() => root.render(React.createElement(SalonStudioOperational, props)));
  };
  await render();
  t.after(async () => {
    await React.act(() => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  const chooseRoom = async id => {
    const select = dom.window.document.querySelector('select');
    await React.act(() => { select.value = id; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
  };
  const click = label => React.act(() => dom.window.document.querySelector(`[aria-label="${label}"]`).click());
  return { render, chooseRoom, click, dom, selected, opened, props: () => props,
    scene: () => globalThis.__studioOperationScene, cameraCommits: () => globalThis.__studioCameraCommits };
}

test('manual room choice persists through table snapshots until a new selection or locate request', async t => {
  const h = await harness(t);
  await h.render({ context: { selectedTableId: 't1' } });
  await h.chooseRoom('patio');
  assert.equal(h.scene().room.id, 'patio');
  const before = h.cameraCommits();
  await h.render({ document: structuredClone(h.props().document), context: { tables: h.props().context.tables.map(table => ({ ...table, status: 'OCCUPIED' })) } });
  assert.equal(h.scene().room.id, 'patio');
  assert.equal(h.cameraCommits(), before);
  await h.render({ context: { selectedTableId: 't2' } });
  assert.equal(h.scene().room.id, 'patio');
  await h.render({ context: { selectedTableId: 't1' } });
  assert.equal(h.scene().room.id, 'main');
});

test('each locator nonce navigates its room even when the selected table has not changed', async t => {
  const h = await harness(t);
  await h.render({ context: { selectedTableId: 't2', locateRequest: { tableId: 't2', nonce: 1 } } });
  assert.equal(h.scene().room.id, 'patio');
  assert.equal(h.scene().focusObject.id, 'o2');
  await h.chooseRoom('main');
  assert.equal(h.scene().room.id, 'main');
  assert.equal(h.scene().focusObject, undefined);
  await h.render({ context: { locateRequest: { tableId: 't2', nonce: 2 } } });
  assert.equal(h.scene().room.id, 'patio');
  assert.equal(h.scene().focusObject.id, 'o2');
});

test('both fit controls clear locator focus and a later locate can focus the same table again', async t => {
  const h = await harness(t);
  await h.render({ context: { selectedTableId: 't1', locateRequest: { tableId: 't1', nonce: 1 } } });
  await h.click('Aproximar salão 3D');
  assert.ok(h.scene().zoom > 1);
  const localBefore = h.scene().fitKey;
  await h.click('Enquadrar salão 3D');
  assert.equal(h.scene().focusObject, undefined);
  assert.equal(h.scene().zoom, 1);
  assert.ok(h.scene().fitKey > localBefore);
  await h.render();
  assert.equal(h.scene().focusObject, undefined, 'an unchanged old locate request cannot steal focus back');
  await h.render({ context: { locateRequest: { tableId: 't1', nonce: 2 } } });
  assert.equal(h.scene().focusObject.id, 'o1');
  await h.render({ context: { fitNonce: 1 } });
  assert.equal(h.scene().focusObject, undefined);
  await h.render({ context: { locateRequest: { tableId: 't1', nonce: 3 } } });
  assert.equal(h.scene().focusObject.id, 'o1');
});

test('status-only refresh preserves the focused camera even if document objects are rebuilt', async t => {
  const h = await harness(t);
  await h.render({ context: { selectedTableId: 't1', locateRequest: { tableId: 't1', nonce: 1 } } });
  const focus = h.scene().focusObject, before = h.cameraCommits();
  await h.render({ document: structuredClone(h.props().document), context: { tables: h.props().context.tables.map(table => ({ ...table, status: 'WAITING_PAYMENT' })) } });
  assert.equal(h.scene().focusObject, focus);
  assert.equal(h.cameraCommits(), before);
  const moved = structuredClone(h.props().document);
  moved.objects[0].x += 100;
  await h.render({ document: moved });
  assert.equal(h.scene().focusObject.x, moved.objects[0].x);
  assert.equal(h.cameraCommits(), before + 1, 'an actual layout change updates the focus');
});

test('unplaced table panel respects manual toggling across telemetry refresh and opens on a new locate', async t => {
  const h = await harness(t), details = h.dom.window.document.querySelector('details');
  const toggle = open => React.act(() => { details.open = open; details.dispatchEvent(new h.dom.window.Event('toggle')); });
  await toggle(true);
  await h.render({ context: { tables: h.props().context.tables.map(table => ({ ...table })) } });
  assert.equal(details.open, true);
  await toggle(false);
  await h.render({ context: { selectedTableId: 't3' } });
  assert.equal(details.open, true);
  await toggle(false);
  await h.render();
  assert.equal(details.open, false, 'manual close is respected while selection is unchanged');
  await h.render({ context: { locateRequest: { tableId: 't3', nonce: 1 } } });
  assert.equal(details.open, true);
});

test('only linked table objects call the existing selection callback and scope changes reset room navigation', async t => {
  const h = await harness(t);
  await React.act(() => { h.scene().onSelect('plant'); h.scene().onSelect('missing'); });
  assert.deepEqual(h.selected, []);
  await React.act(() => h.scene().onSelect('o2'));
  assert.deepEqual(h.selected, ['t2']);
  assert.deepEqual(h.opened, [], 'the adapter cannot open a command by itself');
  await h.chooseRoom('patio');
  assert.equal(sessionStorage.getItem('mawall-floor-room-v1:tenant:branch:operator:map-1'), 'patio');
  await h.render({ scope: 'another-tenant:branch:operator:map-2' });
  assert.equal(h.scene().room.id, 'main');
});

test('renderer preference defaults to classic and is isolated by tenant, branch, operator and map', async t => {
  await harness(t);
  const user = { id: 'operator:1', tenantId: 'tenant/one', branchId: 'branch:1' };
  const scope = floorStudioScope(user, 'map/1');
  assert.equal(readFloorSpatialRenderer(scope), 'classic');
  writeFloorSpatialRenderer(scope, 'studio');
  assert.equal(readFloorSpatialRenderer(scope), 'studio');
  for (const distinct of [floorStudioScope({ ...user, id: 'operator:2' }, 'map/1'), floorStudioScope({ ...user, tenantId: 'other' }, 'map/1'), floorStudioScope({ ...user, branchId: 'other' }, 'map/1'), floorStudioScope(user, 'map/2')]) {
    assert.notEqual(distinct, scope);
    assert.equal(readFloorSpatialRenderer(distinct), 'classic');
  }
  assert.equal(floorStudioScope(null, 'map'), null);
  assert.equal(floorStudioScope({ ...user, branchId: null }, 'map'), null);
  assert.equal(floorStudioScope(user, null), null);
  localStorage.setItem(`mawall-floor-renderer-v1:${scope}`, 'unexpected');
  assert.equal(readFloorSpatialRenderer(scope), 'classic');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('storage denied'); } });
  assert.equal(readFloorSpatialRenderer(scope), 'classic');
  assert.doesNotThrow(() => writeFloorSpatialRenderer(scope, 'studio'));
});
