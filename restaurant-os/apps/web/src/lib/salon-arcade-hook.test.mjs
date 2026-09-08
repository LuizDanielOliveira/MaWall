import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/useSalonArcade.ts', import.meta.url);
const require = createRequire(sourceUrl);
const ts = require('typescript');
const React = require('react');
const { JSDOM } = require('jsdom');
const dataModule = (source) => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(prepareStudioFixtureSource(source), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText).toString('base64');
const moduleSource = (file) => readFile(new URL(file, sourceUrl), 'utf8');
const objectTypesUrl = dataModule(await moduleSource('./floor-object-types.ts'));
const studioModelUrl = dataModule((await moduleSource('./salon-studio-model.ts'))
  .replace(/(['"])\.\/floor-object-types\1/g, JSON.stringify(objectTypesUrl)));
const arcadeModelUrl = dataModule(await moduleSource('./salon-arcade-model.ts'));
const hookUrl = dataModule((await readFile(sourceUrl, 'utf8'))
  .replace(/(['"])react\1/g, JSON.stringify(pathToFileURL(require.resolve('react')).href))
  .replace(/(['"])\.\/salon-arcade-model\1/g, JSON.stringify(arcadeModelUrl))
  .replace(/(['"])\.\/salon-studio-model\1/g, JSON.stringify(studioModelUrl)));
const { useSalonArcade, arcadeRoomEntrance, arcadeAnimationsEnabled } = await import(hookUrl);
const { createStudioDocument, toStudioLayoutInput } = await import(studioModelUrl);

function table(id = 'table-1', sessionId = null, partySize = null, status = sessionId ? 'OCCUPIED' : 'AVAILABLE') {
  return {
    id, code: id, name: id, capacity: 4, sortOrder: 0, status, currentSessionId: sessionId,
    sessions: sessionId ? [{ id: sessionId, partySize, status: 'OPEN' }] : [],
  };
}
function object(tableId = 'table-1', seats = 4, roomId = 'main') {
  return {
    id: `object-${tableId}`, tableId, type: 'table', label: 'Mesa', x: 400, y: 400,
    width: 100, height: 100, rotation: 0, zIndex: 10, locked: false, metadata: {},
    appearance: { kind: 'table', roomId, seats, height: .76, material: 'walnut', color: '#795033', accent: '#55684f', shape: 'round' },
  };
}
function documentFixture(objects = [object()]) {
  return {
    schema: 1, baseVersion: 1, mapId: 'map-1', objects,
    rooms: ['main', 'terrace'].map(id => ({ id, name: id, width: 1200, depth: 900, floor: 'walnut', wallColor: '#343531', boundary: true })),
    brightness: 1.2, brand: 'MAWALL', data: {},
  };
}

/** Runs the actual React hook with controlled media, visibility and timers. */
async function harness(t, options = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/' });
  const originals = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.window.document });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, writable: true, value: true });
  const mediaListeners = new Set();
  const query = {
    matches: options.reducedMotion ?? false,
    addEventListener: (_name, listener) => mediaListeners.add(listener),
    removeEventListener: (_name, listener) => mediaListeners.delete(listener),
  };
  dom.window.matchMedia = () => query;
  let visibility = 'visible';
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visibility });
  let clock = 100000, timerId = 0;
  const timers = new Map(), originalNow = Date.now;
  Date.now = () => clock;
  dom.window.setTimeout = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, at: clock + delay, delay }); return id; };
  dom.window.clearTimeout = (id) => timers.delete(id);
  const { createRoot } = require('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  const doc = options.doc ?? documentFixture();
  let props = { doc, room: doc.rooms[0], tables: options.tables ?? [table()], editing: false, ...options };
  let value, closed = false;
  function Probe() { value = useSalonArcade(props.doc, props.tables, props.room, props.editing); return null; }
  const render = async (next = {}) => { props = { ...props, ...next }; await React.act(() => root.render(React.createElement(Probe))); };
  const close = async () => {
    if (closed) return; closed = true;
    await React.act(() => root.unmount());
    assert.equal(timers.size, 0, 'cleanup removes outstanding settling timers');
    assert.equal(mediaListeners.size, 0, 'cleanup removes media-query listeners');
    Date.now = originalNow; dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  };
  t.after(close);
  await render();
  return {
    get: () => value, props: () => props, render, close, timers,
    finish: async id => { await React.act(() => value.finishTrip(id)); },
    motion: async matches => { await React.act(() => { query.matches = matches; mediaListeners.forEach(listener => listener()); }); },
    visibility: async state => { await React.act(() => { visibility = state; dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')); }); },
    tick: async milliseconds => {
      clock += milliseconds;
      const due = [...timers].filter(([, timer]) => timer.at <= clock);
      await React.act(() => { for (const [id, timer] of due) { timers.delete(id); timer.fn(); } });
    },
  };
}

test('hook hydrates an occupied room without replaying arrivals or unchanged snapshots', async t => {
  const h = await harness(t, { tables: [table('table-1', 'visit-1', 4)] });
  const guestIds = h.get().guests.tables['table-1'].guestIds;
  assert.deepEqual(h.get().trips, []);
  await h.render({ tables: [table('table-1', 'visit-1', 4, 'WAITING_PAYMENT')] });
  assert.deepEqual(h.get().trips, []);
  assert.deepEqual(h.get().guests.tables['table-1'].guestIds, guestIds);
});

test('the first populated API snapshot after an empty mount hydrates silently, including a new map', async t => {
  const h = await harness(t, { tables: [] });
  await h.render({ tables: [] });
  await h.render({ tables: [table('table-1', 'visit-1', 3)] });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].visualCount, 3);
  await h.render({ tables: [table('table-1', 'visit-2', 4)] });
  assert.ok(h.get().trips.some(trip => trip.kind === 'arrival'));
  const nextDoc = { ...documentFixture(), mapId: 'other-map' };
  await h.render({ doc: nextDoc, room: nextDoc.rooms[0], tables: [] });
  await h.render({ tables: [table('table-1', 'other-visit', 2)] });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].visualCount, 2);
});

test('opening builds one finite route and completion keeps the operational crowd seated', async t => {
  const h = await harness(t);
  await h.render({ tables: [table('table-1', 'visit-1', 3)] });
  assert.equal(h.get().trips.length, 1);
  const trip = h.get().trips[0];
  assert.equal(trip.kind, 'arrival');
  assert.equal(trip.guestIds.length, 3);
  assert.deepEqual(trip.points[0], { x: 600, y: 900 });
  assert.ok(trip.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
  await h.finish(trip.id);
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].visualCount, 3);
});

test('entering the editor cancels movement and changes made there do not replay on exit', async t => {
  const h = await harness(t);
  await h.render({ tables: [table('table-1', 'visit-1', 3)] });
  await h.render({ editing: true });
  assert.deepEqual(h.get().trips, []);
  await h.render({ tables: [table('table-1', 'visit-2', 4)] });
  assert.equal(h.get().guests.tables['table-1'].reportedCount, 4);
  await h.render({ editing: false });
  assert.deepEqual(h.get().trips, []);
});

test('changing rooms settles trips while retaining the complete collection baseline', async t => {
  const doc = documentFixture([object(), object('table-2', 4, 'terrace')]);
  const h = await harness(t, { doc, tables: [table(), table('table-2')] });
  await h.render({ tables: [table('table-1', 'visit-1', 2), table('table-2', 'visit-2', 3)] });
  assert.equal(h.get().trips.length, 1);
  await h.render({ room: doc.rooms[1] });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-2'].visualCount, 3);
  await h.render({ room: doc.rooms[0], tables: [...h.props().tables] });
  assert.deepEqual(h.get().trips, []);
});

test('reduced motion suppresses and cancels walking without disabling guest state', async t => {
  const h = await harness(t, { reducedMotion: true });
  await h.render({ tables: [table('table-1', 'visit-1', 3)] });
  assert.equal(h.get().guests.tables['table-1'].visualCount, 3);
  assert.deepEqual(h.get().trips, []);
  await h.motion(false);
  assert.deepEqual(h.get().trips, []);
  await h.render({ tables: [table('table-1', 'visit-2', 4)] });
  assert.ok(h.get().trips.length > 0);
  await h.motion(true);
  assert.deepEqual(h.get().trips, []);
});

test('hidden tabs cancel trips and return already seated without a replay', async t => {
  const h = await harness(t);
  await h.render({ tables: [table('table-1', 'visit-1', 3)] });
  await h.visibility('hidden');
  assert.deepEqual(h.get().trips, []);
  await h.render({ tables: [table('table-1', 'visit-2', 4)] });
  await h.visibility('visible');
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].reportedCount, 4);
});

test('the animation preference cancels existing movement and does not replay when enabled', async t => {
  const h = await harness(t);
  await h.render({ tables: [table('table-1', 'visit-1', 3)] });
  const disabled = { ...h.props().doc, data: { mawallArcade: { enabled: false } } };
  await h.render({ doc: disabled });
  assert.deepEqual(h.get().trips, []);
  await h.render({ tables: [table('table-1', 'visit-2', 4)] });
  await h.render({ doc: { ...disabled, data: { mawallArcade: { enabled: true } } } });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].visualCount, 4);
});

test('refreshing the hook seats current sessions without restoring its old ephemeral queue', async t => {
  const h = await harness(t);
  const occupied = [table('table-1', 'visit-1', 3)];
  await h.render({ tables: occupied });
  assert.equal(h.get().trips.length, 1);
  await h.close();
  const refreshed = await harness(t, { tables: occupied });
  assert.deepEqual(refreshed.get().trips, []);
  assert.equal(refreshed.get().guests.tables['table-1'].visualCount, 3);
});

test('bursts keep at most three walking groups while all real occupancy remains current', async t => {
  const ids = ['one', 'two', 'three', 'four', 'five'];
  const h = await harness(t, { doc: documentFixture(ids.map(id => object(id))), tables: ids.map(id => table(id)) });
  for (let index = 0; index < ids.length; index++) {
    await h.render({ tables: ids.map((id, i) => i <= index ? table(id, `visit-${id}`, 3) : table(id)) });
    assert.ok(h.get().trips.length <= 3);
  }
  assert.equal(h.get().trips.length, 3);
  assert.equal(Object.values(h.get().guests.tables).reduce((sum, entry) => sum + entry.visualCount, 0), 15);
  assert.equal(new Set(h.get().trips.map(trip => trip.id)).size, 3);
});

test('party increases can queue multiple additions to one table and rapid close leaves no phantom exits', async t => {
  const h = await harness(t);
  await h.render({ tables: [table('table-1', 'visit-1', 2)] });
  await h.render({ tables: [table('table-1', 'visit-1', 4)] });
  assert.equal(h.get().trips.length, 2);
  assert.equal(h.get().trips.flatMap(trip => trip.guestIds).length, 4);
  await h.render({ tables: [table('table-1', null, null, 'DIRTY')] });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].visualCount, 0);
});

test('a full two-chair table does not animate extra people who cannot occupy visible seats', async t => {
  const h = await harness(t, { doc: documentFixture([object('table-1', 2)]), tables: [table('table-1', 'visit-1', 2)] });
  await h.render({ tables: [table('table-1', 'visit-1', 4)] });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].reportedCount, 4);
});

test('reducing a party above the chair limit does not produce exits from invisible seats', async t => {
  const h = await harness(t, { doc: documentFixture([object('table-1', 2)]), tables: [table('table-1', 'visit-1', 6)] });
  await h.render({ tables: [table('table-1', 'visit-1', 2)] });
  assert.deepEqual(h.get().trips, []);
});

test('party reductions animate only formerly seated guests', async t => {
  const h = await harness(t, { tables: [table('table-1', 'visit-1', 4)] });
  const oldIds = h.get().guests.tables['table-1'].guestIds;
  await h.render({ tables: [table('table-1', 'visit-1', 2)] });
  assert.equal(h.get().trips.length, 1);
  assert.equal(h.get().trips[0].kind, 'exit');
  assert.deepEqual(h.get().trips[0].guestIds, oldIds.slice(2));
});

test('switching maps resets the baseline and removes the previous map movement', async t => {
  const h = await harness(t);
  await h.render({ tables: [table('table-1', 'visit-1', 3)] });
  assert.equal(h.get().trips.length, 1);
  const next = { ...documentFixture(), mapId: 'map-2' };
  await h.render({ doc: next, room: next.rooms[0], tables: [table('table-1', 'other-visit', 2)] });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables['table-1'].sessionId, 'other-visit');
});

test('unplaced or zero-chair tables update their state without inventing a destination', async t => {
  const h = await harness(t, { doc: documentFixture([object('table-1', 0)]), tables: [table(), table('unplaced')] });
  await h.render({ tables: [table('table-1', 'visit-1', 4), table('unplaced', 'visit-2', 3)] });
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.get().guests.tables.unplaced.reportedCount, 3);
  await h.render({ doc: documentFixture([object(), object('unplaced')]), tables: [...h.props().tables] });
  assert.deepEqual(h.get().trips, []);
});

test('door selection changes the route origin and removed doors safely fall back to the front', async t => {
  const doc = documentFixture();
  const door = { ...object('door'), id: 'entry-door', tableId: null, type: 'door', x: 0, y: 500,
    appearance: { ...object().appearance, kind: 'door' } };
  doc.objects.push(door); doc.data.mawallArcade = { entrances: { main: door.id } };
  const h = await harness(t, { doc });
  await h.render({ tables: [table('table-1', 'visit-1', 2)] });
  assert.deepEqual(h.get().trips[0].points[0], { x: 0, y: 500 });
  await h.render({ doc: { ...doc, objects: [doc.objects[0]] }, tables: [table('table-1', 'visit-2', 2)] });
  const arrival = h.get().trips.find(trip => trip.kind === 'arrival');
  assert.deepEqual(arrival.points[0], { x: 600, y: 900 });
});

test('the settling deadline clears missing animation callbacks and stops scheduling timers', async t => {
  const h = await harness(t);
  await h.render({ tables: [table('table-1', 'visit-1', 2)] });
  assert.equal(h.timers.size, 1);
  assert.ok([...h.timers.values()][0].delay >= 20000);
  await h.tick(19999);
  assert.equal(h.get().trips.length, 1);
  await h.tick(21);
  assert.deepEqual(h.get().trips, []);
  assert.equal(h.timers.size, 0);
  assert.equal(h.get().guests.tables['table-1'].visualCount, 2);
});

test('split transfer replaces its exit with a same-identity move and respects both chair limits', async t => {
  const doc = documentFixture([object('table-1', 2), object('table-2', 4)]);
  const h = await harness(t, { doc, tables: [table('table-1', 'visit-1', 4), table('table-2')] });
  const seated = h.get().guests.tables['table-1'].guestIds.slice(0, 2);
  await h.render({ tables: [table('table-1', null, null, 'DIRTY'), table('table-2')] });
  assert.equal(h.get().trips[0].kind, 'exit');
  await h.render({ tables: [table('table-1', null, null, 'DIRTY'), table('table-2', 'visit-1', 4)] });
  assert.equal(h.get().trips.length, 1);
  assert.equal(h.get().trips[0].kind, 'transfer');
  assert.deepEqual(h.get().trips[0].guestIds, seated);
});

test('arcade preferences survive the actual layout API round-trip without operational mutations', () => {
  const doc = documentFixture();
  doc.data.mawallArcade = { enabled: false, entrances: { main: 'entry-main', terrace: 'auto' }, futureOption: 'preserved' };
  const original = structuredClone(doc);
  const input = toStudioLayoutInput(doc);
  assert.deepEqual(input.data.mawallArcade, doc.data.mawallArcade);
  const reloaded = createStudioDocument({ id: doc.mapId, version: 2, name: 'Salão', data: input.data,
    objects: input.objects.map((item, index) => ({ ...item, id: `saved-${index}` })) }, [table()]);
  assert.equal(arcadeAnimationsEnabled(reloaded), false);
  assert.equal(arcadeRoomEntrance(reloaded, reloaded.rooms[0]), 'entry-main');
  assert.equal(arcadeRoomEntrance(reloaded, reloaded.rooms[1]), 'auto');
  assert.deepEqual(reloaded.data.mawallArcade, doc.data.mawallArcade);
  assert.deepEqual(doc, original);
  assert.equal(input.objects[0].tableId, 'table-1');
});

test('a selected door still supplies the route after two server saves regenerate every object ID', async t => {
  const doc = documentFixture();
  const door = { ...object('door'), id: 'chosen-door', tableId: null, type: 'door', label: 'Entrada escolhida', x: 0, y: 500,
    metadata: { mawallArcade: { ownerOption: 'preserved' } }, appearance: { ...object().appearance, kind: 'door' } };
  const other = { ...structuredClone(door), id: 'other-door', label: 'Outra porta', x: 1200, y: 600,
    metadata: { mawallArcade: { untouched: true } } };
  doc.objects.push(door, other);
  doc.data.mawallArcade = { enabled: true, entrances: { main: door.id, terrace: 'auto' }, futureOption: 'preserved' };
  const original = structuredClone(doc);
  let current = doc;
  for (let round = 1; round <= 2; round++) {
    const selectedId = arcadeRoomEntrance(current, current.rooms[0]);
    const saved = toStudioLayoutInput(current);
    const savedDoor = saved.objects.find(item => item.label === door.label);
    assert.deepEqual(savedDoor.metadata.mawallArcade, { ownerOption: 'preserved', entryKey: selectedId });
    assert.deepEqual(saved.objects.find(item => item.label === other.label).metadata.mawallArcade, { untouched: true });
    const payloadBefore = structuredClone(saved);
    current = createStudioDocument({ id: doc.mapId, version: round + 1, name: 'Salão', data: saved.data,
      objects: saved.objects.map((item, index) => ({ ...item, id: `round-${round}-server-${index}` })) }, [table()]);
    const reloadedDoor = current.objects.find(item => item.label === door.label);
    assert.notEqual(reloadedDoor.id, selectedId);
    assert.equal(arcadeRoomEntrance(current, current.rooms[0]), reloadedDoor.id);
    assert.equal(arcadeRoomEntrance(current, current.rooms[1]), 'auto');
    assert.equal(current.data.mawallArcade.futureOption, 'preserved');
    assert.deepEqual(saved, payloadBefore, 'load remapping does not mutate the API payload');
  }
  assert.deepEqual(doc, original, 'save does not mutate the editable project');
  const h = await harness(t, { doc: current });
  await h.render({ tables: [table('table-1', 'visit-1', 2)] });
  assert.deepEqual(h.get().trips[0].points[0], { x: door.x, y: door.y });
});
