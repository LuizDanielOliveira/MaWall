import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const base = new URL('../components/floor-map/', import.meta.url);
const ts = createRequire(base)('typescript');
const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(prepareStudioFixtureSource(source), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText).toString('base64');
const typesUrl = moduleUrl(await readFile(new URL('floor-object-types.ts', base), 'utf8'));
const modelUrl = moduleUrl((await readFile(new URL('salon-studio-model.ts', base), 'utf8')).replace(/(['"])\.\/floor-object-types\1/g, JSON.stringify(typesUrl)));
const source = (await readFile(new URL('salon-studio-persistence.ts', base), 'utf8'))
  .replace(/(['"])\.\/floor-object-types\1/g, JSON.stringify(typesUrl))
  .replace(/(['"])\.\/salon-studio-model\1/g, JSON.stringify(modelUrl));
const { deriveStudioDocument, serializeStudioLayout, getStudioTableLinks, studioTableBlueprintSignature, STUDIO_LAYOUT_MAX_BYTES } = await import(moduleUrl(source));
const { CATALOG, createCatalogObject } = await import(modelUrl);
const deepFreeze = value => { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(deepFreeze); } return value; };
function fixture() {
  const tables = [1, 2, 3].map(id => ({ id: `table-${id}`, code: `0${id}`, name: `Mesa ${id}`, capacity: 4,
    sortOrder: id, floorAreaId: 'area-1', floorArea: { id: 'area-1', name: 'Principal' }, status: 'FREE', currentSessionId: null }));
  const object = { id: 'classic-table', floorMapId: 'map-1', tableId: 'table-1', type: 'table', label: 'Mesa 1',
    x: -100, y: 260, width: 140, height: 100, rotation: -35, zIndex: 12, locked: true,
    metadata: { shape: 'rect', privateIntegration: { reservation: 'private' } } };
  const map = { id: 'map-1', version: 7, name: 'Salão', tenantId: 'tenant-1', branchId: 'branch-1',
    objects: [object], data: { width: 1300, height: 900, reservations: ['private'],
      fixedObjects: [{ id: 'old-kitchen', type: 'kitchen', label: 'Cozinha', x: 300, y: 100, width: 400, height: 100 }],
      objects: [{ id: 'old-table', type: 'table', tableCode: '02', x: 200, y: 300, width: 100, height: 100 }] } };
  return { map, tables, response: { mapId: map.id, version: map.version, layout: null } };
}
function document() { const f = fixture(); return deriveStudioDocument(f.map, f.tables, f.response); }
const catalog = id => createCatalogObject(CATALOG.find(entry => entry.id === id), 'main', 600, 500);

test('first opening preserves actual classic and legacy geometry without modifying the classic resource', () => {
  const fixtureValue = fixture();
  const before = structuredClone(fixtureValue);
  deepFreeze(fixtureValue);
  const doc = deriveStudioDocument(fixtureValue.map, fixtureValue.tables, fixtureValue.response);
  assert.deepEqual(fixtureValue, before);
  const table = doc.objects.find(object => object.tableId === 'table-1');
  for (const key of ['x', 'y', 'width', 'height', 'zIndex', 'locked']) assert.equal(table[key], fixtureValue.map.objects[0][key]);
  assert.equal(table.rotation, 325); // Same orientation, canonical angle.
  assert.equal(table.appearance.shape, 'rect');
  const legacy = doc.objects.find(object => object.tableId === 'table-2');
  assert.equal(legacy.x, 250); assert.equal(legacy.y, 350);
  assert.deepEqual(getStudioTableLinks(doc, fixtureValue.tables), { unplacedTableIds: ['table-3'], missingTableIds: [] });
  assert.equal(doc.objects.length, 3);
  const kitchen = doc.objects.find(object => object.id === 'old-kitchen');
  assert.equal(kitchen.appearance.variant, 'kitchen-bistro');
  assert.equal(kitchen.x, 500); assert.equal(kitchen.width, 400);
  assert.equal(kitchen.height, 100); assert.equal(kitchen.appearance.height, 2.18);
});

test('seed includes current map table floorObjects and never positions from another map', () => {
  const f = fixture();
  f.tables[2].floorObjects = [{ ...f.map.objects[0], id: 'other-map', tableId: 'table-3', floorMapId: 'map-2' }];
  assert.deepEqual(getStudioTableLinks(deriveStudioDocument(f.map, f.tables, f.response), f.tables).unplacedTableIds, ['table-3']);
  f.tables[2].floorObjects.push({ ...f.map.objects[0], id: 'current-map', tableId: 'table-3', x: 720 });
  const doc = deriveStudioDocument(f.map, f.tables, f.response);
  assert.equal(doc.objects.find(object => object.tableId === 'table-3').x, 720);
  assert.equal(doc.objects.some(object => object.id === 'other-map'), false);
});

test('first opening accepts Prisma Decimal JSON geometry without moving or mutating the classic map', () => {
  // Prisma serializes Decimal columns as JSON strings, unlike the numeric
  // coordinates in legacy FloorMap.data and the persisted studio JSON layout.
  const f = fixture();
  const geometry = { x: '-100.125', y: '260.375', width: '140.250', height: '100.500', rotation: '-35.125' };
  Object.assign(f.map.objects[0], geometry);
  const before = structuredClone(f);
  deepFreeze(f);
  const doc = deriveStudioDocument(f.map, f.tables, f.response);
  const placed = doc.objects.find(object => object.tableId === 'table-1');
  for (const key of ['x', 'y', 'width', 'height']) assert.equal(placed[key], Number(geometry[key]), key);
  assert.equal(placed.rotation, 324.875);
  assert.equal(placed.id, 'classic-table'); assert.equal(placed.tableId, 'table-1');
  assert.equal(placed.locked, true); assert.equal(placed.zIndex, 12);
  assert.equal(placed.appearance.shape, 'rect');
  assert.deepEqual(f, before);
  assert.deepEqual(serializeStudioLayout(doc).layout.objects, doc.objects);
});

test('Decimal geometry is normalized for table floorObjects only after map scope and duplicate checks', () => {
  const f = fixture();
  const existing = f.map.objects[0];
  f.tables[2].floorObjects = [
    { ...existing, id: 'other-map', tableId: 'table-3', floorMapId: 'map-2', x: 'invalid' },
    { ...existing, id: 'duplicate-table', x: 'invalid' },
    { ...existing, id: 'current-map', tableId: 'table-3', x: '720.125', y: '450.500', width: '110.250', height: '90.125', rotation: '90' },
  ];
  const before = structuredClone(f);
  deepFreeze(f);
  const doc = deriveStudioDocument(f.map, f.tables, f.response);
  const placed = doc.objects.find(object => object.tableId === 'table-3');
  assert.deepEqual(['x', 'y', 'width', 'height', 'rotation'].map(key => placed[key]), [720.125, 450.5, 110.25, 90.125, 90]);
  assert.equal(placed.id, 'current-map');
  assert.equal(doc.objects.some(object => object.id === 'other-map' || object.id === 'duplicate-table'), false);
  assert.equal(doc.objects.find(object => object.tableId === 'table-1').x, existing.x);
  assert.deepEqual(f, before);
});

test('classic Decimal adaptation rejects malformed and out-of-range geometry instead of substituting positions', () => {
  for (const key of ['x', 'y', 'width', 'height', 'rotation']) {
    for (const value of [null, undefined, true, false, {}, [], NaN, Infinity, '', ' ', '0x10', '1px', 'NaN', 'Infinity', '1e309']) {
      const f = fixture(); f.map.objects[0][key] = value;
      assert.throws(() => deriveStudioDocument(f.map, f.tables, f.response), undefined, `${key}: ${String(value)}`);
    }
  }
  for (const [key, value] of [['x', '20000.001'], ['y', '-20000.001'], ['width', '0.999'], ['height', '5000.001'], ['rotation', '360.001']]) {
    const f = fixture(); f.map.objects[0][key] = value;
    assert.throws(() => deriveStudioDocument(f.map, f.tables, f.response), undefined, `${key}: ${value}`);
  }
});

test('persisted studio geometry remains strictly numeric after adapting classic Decimal values', () => {
  const f = fixture();
  const payload = serializeStudioLayout(document());
  for (const key of ['x', 'y', 'width', 'height', 'rotation']) {
    const layout = structuredClone(payload.layout);
    layout.objects[0][key] = String(layout.objects[0][key]);
    assert.throws(() => deriveStudioDocument(f.map, f.tables, { ...f.response, layout }), undefined, key);
  }
});

test('rich equipment defaults preserve explicit variant and artist customization', () => {
  const f = fixture();
  for (const [kind, variant] of [['cashier', 'cashier-compact'], ['bar', 'bar-cafe']]) {
    f.map.objects.push({ ...f.map.objects[0], id: kind, type: kind, tableId: null,
      metadata: { mawallStudio: { variant, color: '#abcdef', material: 'metal', height: 1.8,
        staff: { placement: 'custom', x: 2, z: -1, rotation: 95, animated: false } } } });
  }
  const doc = deriveStudioDocument(f.map, f.tables, f.response);
  for (const kind of ['cashier', 'bar']) {
    const object = doc.objects.find(object => object.id === kind);
    assert.equal(object.appearance.color, '#abcdef'); assert.equal(object.appearance.height, 1.8);
    assert.equal(object.appearance.material, 'metal');
    assert.deepEqual(object.appearance.staff, { placement: 'custom', x: 2, z: -1, rotation: 95, animated: false });
    assert.equal(object.appearance.variant, kind === 'cashier' ? 'cashier-compact' : 'bar-cafe');
  }
  f.map.objects[1].metadata = {}; f.map.objects[2].metadata = {};
  const upgraded = deriveStudioDocument(f.map, f.tables, f.response);
  assert.equal(upgraded.objects.find(object => object.id === 'cashier').appearance.variant, 'cashier-classic');
  assert.equal(upgraded.objects.find(object => object.id === 'bar').appearance.variant, 'bar-cocktail');
});

test('independent layout round-trip retains rooms, decorative tables, staff, door identity and graphic settings', () => {
  const f = fixture(), doc = document();
  doc.rooms.push({ ...doc.rooms[0], id: 'terrace', name: 'Varanda', floor: 'oak', boundary: false });
  const door = catalog('door-double'); door.id = 'front-door'; door.appearance.roomId = 'terrace';
  const table = catalog('table-marble'); table.id = 'decorative-table';
  const kitchen = doc.objects.find(object => object.appearance.kind === 'kitchen');
  kitchen.appearance.staff = { visible: true, uniform: '#336699', placement: 'custom', x: 2.15, z: -.8, rotation: 135, animated: true };
  doc.objects.push(door, table);
  doc.data = { mawallArcade: { enabled: false, entrances: { terrace: door.id, main: 'auto' } } };
  doc.signSubtitle = 'Cozinha autoral'; doc.signStyle = 'lightbox'; doc.signVisible = false;
  const before = structuredClone(doc);
  deepFreeze(doc);
  const payload = serializeStudioLayout(doc);
  assert.deepEqual(doc, before);
  assert.deepEqual(Object.keys(payload).sort(), ['expectedVersion', 'layout']);
  assert.equal(payload.expectedVersion, 7);
  assert.equal('mapId' in payload.layout, false); assert.equal('baseVersion' in payload.layout, false);
  const loaded = deriveStudioDocument(f.map, f.tables, { mapId: 'map-1', version: 11, layout: payload.layout });
  assert.equal(loaded.baseVersion, 11);
  assert.deepEqual(loaded.objects, payload.layout.objects);
  assert.equal(loaded.objects.find(object => object.id === table.id).tableId, null);
  assert.deepEqual(loaded.rooms, before.rooms);
  assert.deepEqual(loaded.data, before.data);
  assert.equal(loaded.signStyle, 'lightbox'); assert.equal(loaded.signVisible, false);
  assert.deepEqual(serializeStudioLayout(loaded), { ...payload, expectedVersion: 11 });
  loaded.objects[0].x = 999;
  assert.notEqual(payload.layout.objects[0].x, 999);
  assert.deepEqual(f, fixture());
});

test('serialized graphics contain no legacy arrays, customer/session snapshots or server metadata', () => {
  const doc = document();
  doc.data = { objects: [{ status: 'OCCUPIED' }], fixedObjects: [{ token: 'secret' }],
    tenantId: 'tenant-secret', mawallStudio: { customer: 'private' },
    mawallArcade: { enabled: true, entrances: { main: 'front' }, liveCustomers: ['private'] } };
  doc.objects[0].metadata = { floorMapId: 'map-1', table: { currentSessionId: 'session-secret' },
    mawallStudio: { color: '#ff0000' }, shape: 'rect', mawallArcade: { entryKey: 'legacy-key' } };
  doc.objects[0].table = { status: 'OCCUPIED', bill: { totalCents: 1800 } };
  const result = serializeStudioLayout(doc);
  assert.deepEqual(result.layout.objects[0].metadata, {});
  assert.deepEqual(result.layout.data, { mawallArcade: { enabled: true, entrances: { main: 'front' } } });
  const json = JSON.stringify(result);
  for (const secret of ['private', 'secret', 'OCCUPIED', 'totalCents', 'floorMapId', 'fixedObjects', 'currentSessionId']) assert.equal(json.includes(secret), false, secret);
  assert.equal(result.layout.objects[0].appearance.shape, 'rect');
});

test('new, removed and reordered live table snapshots never rewrite persisted geometry', () => {
  const f = fixture(), doc = document(), payload = serializeStudioLayout(doc);
  const changedTables = [{ ...f.tables[1], status: 'OCCUPIED', capacity: 8 }, { ...f.tables[2], id: 'new-table', code: '04' }];
  const response = { mapId: f.map.id, version: 9, layout: payload.layout };
  const before = structuredClone(response);
  deepFreeze(response);
  const next = deriveStudioDocument(f.map, changedTables, response);
  assert.deepEqual(response, before);
  assert.deepEqual(next.objects, payload.layout.objects);
  assert.deepEqual(getStudioTableLinks(next, changedTables), { unplacedTableIds: ['new-table'], missingTableIds: ['table-1'] });
  assert.equal(next.objects.find(object => object.tableId === 'table-2').appearance.seats, 4);
});

test('table geometry signature ignores operation changes and collection order but detects blueprint edits', () => {
  const { tables } = fixture(), signature = studioTableBlueprintSignature(tables);
  const live = tables.map(table => ({ ...table, status: 'WAITING_PAYMENT', currentSessionId: 's1', updatedAt: 'now',
    floorArea: { ...table.floorArea, name: 'Display name' }, sessions: [{ id: 's1', partySize: 2, bill: { totalCents: 9000 } }] })).reverse();
  assert.equal(studioTableBlueprintSignature(live), signature);
  for (const [key, value] of [['id', 'new'], ['code', '09'], ['name', 'VIP'], ['capacity', 8], ['sortOrder', 90], ['floorAreaId', 'area-2']]) {
    const changed = structuredClone(tables); changed[0][key] = value;
    assert.notEqual(studioTableBlueprintSignature(changed), signature, key);
  }
  assert.notEqual(studioTableBlueprintSignature(tables.slice(1)), signature);
});

test('malformed server envelopes and graphic payloads fail instead of seeding a replacement', () => {
  const f = fixture(), payload = serializeStudioLayout(document());
  for (const bad of [null, [], {}, { mapId: 'other', version: 1, layout: null }, { ...f.response, version: 0 },
    { ...f.response, version: 1.5 }, { mapId: f.map.id, version: 1 }, { ...f.response, layout: {} },
    { ...f.response, layout: { ...payload.layout, schema: 2 } }]) assert.throws(() => deriveStudioDocument(f.map, f.tables, bad));
  const cases = [
    layout => { layout.rooms = []; },
    layout => { layout.objects[0].x = NaN; },
    layout => { layout.objects[0].appearance.material = 'plastic'; },
    layout => { layout.objects[0].appearance.height = -1; },
    layout => { layout.objects[0].appearance.staff = { x: 99 }; },
    layout => { layout.objects[0].appearance.variant = 'not-real'; },
    layout => { layout.objects[0].metadata = { private: true }; },
    layout => { layout.objects.push({ ...layout.objects[0], id: 'duplicate-link' }); },
    layout => { layout.objects[0].appearance.roomId = 'missing'; },
    layout => { layout.data = { mawallArcade: { entrances: { main: 'missing-door' } } }; },
    layout => { layout.data = { mawallArcade: { entrances: { deletedRoom: 'front' } } }; },
  ];
  for (const mutate of cases) {
    const layout = structuredClone(payload.layout); mutate(layout);
    assert.throws(() => deriveStudioDocument(f.map, f.tables, { ...f.response, layout }), undefined, mutate.toString());
  }
});

test('local-only assets are rejected explicitly on save and hydration', () => {
  const f = fixture(), doc = document();
  doc.objects[0].appearance.assetId = 'local-asset';
  assert.throws(() => serializeStudioLayout(doc), /GLB/);
  const layout = serializeStudioLayout(document()).layout;
  layout.objects[0].appearance.assetId = 'local-asset';
  assert.throws(() => deriveStudioDocument(f.map, f.tables, { ...f.response, layout }), /GLB/);
});

test('deleting an entrance or room saves an explicit safe fallback without mutating editor history', () => {
  const doc = document();
  doc.data = { mawallArcade: { entrances: { main: 'deleted-door', deletedRoom: 'another-door' } } };
  const before = structuredClone(doc);
  assert.deepEqual(serializeStudioLayout(doc).layout.data, { mawallArcade: { entrances: { main: 'front' } } });
  assert.deepEqual(doc, before);
});

test('the UTF-8 limit is checked before sending a valid large detailed scene', () => {
  assert.equal(STUDIO_LAYOUT_MAX_BYTES, 768 * 1024);
  const doc = document(); doc.objects = []; doc.rooms[0].id = '美'.repeat(80);
  // Multi-byte labels/IDs exercise actual transfer bytes, not JS string length.
  for (let index = 0; index < 500; index++) {
    const object = catalog('table-bistro');
    object.tableId = `${index}-` + '美'.repeat(110);
    object.id = `${index}-` + '美'.repeat(110); object.label = '美'.repeat(80);
    object.appearance.text = '美'.repeat(80); object.appearance.roomId = doc.rooms[0].id;
    object.appearance.staff = { visible: true, uniform: '#abcdef', side: 'auto', offset: 0,
      animated: true, placement: 'custom', x: 12.25, z: -17.5, rotation: 180 };
    doc.objects.push(object);
  }
  assert.throws(() => serializeStudioLayout(doc), /768 KB/);
});

test('every catalog model serializes to the actual backend validator contract', async () => {
  // Only Nest's exception constructor is replaced; validation executes the real
  // server module and therefore catches client/server schema or limit drift.
  const serverSource = (await readFile(new URL('../../../../services/api/src/floor-maps/floor-map-studio-layout.ts', import.meta.url), 'utf8'))
    .replace(/import \{ BadRequestException \} from ['"]@nestjs\/common['"];?/, 'class BadRequestException extends Error {}')
    .replace(/(['"])\.\/dto\/floor-object\.dto\1/g, JSON.stringify(typesUrl));
  const { validateStudioLayout, MAX_STUDIO_LAYOUT_BYTES } = await import(moduleUrl(serverSource));
  assert.equal(MAX_STUDIO_LAYOUT_BYTES, STUDIO_LAYOUT_MAX_BYTES);
  const doc = document();
  doc.objects.push(...CATALOG.map(entry => createCatalogObject(entry, 'main', 500, 400)));
  const door = doc.objects.find(object => object.appearance.kind === 'door');
  doc.data = { mawallArcade: { enabled: true, entrances: { main: door.id } } };
  for (const object of doc.objects.filter(object => ['kitchen', 'bar', 'cashier'].includes(object.appearance.kind))) {
    object.appearance.staff = { visible: false, uniform: '#445566', side: 'front', offset: -1.2,
      animated: true, placement: 'custom', x: 1.3, z: -.45, rotation: 275 };
  }
  const { layout } = serializeStudioLayout(doc);
  assert.deepEqual(validateStudioLayout(layout), layout);
});
