import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

// Runtime behavior of the actual module, with TS erased and its local import
// resolved explicitly; no React renderer, network, or production API needed.
const modelUrl = process.env.MAWALL_STUDIO_MODEL_SOURCE
  ? pathToFileURL(process.env.MAWALL_STUDIO_MODEL_SOURCE)
  : new URL('../components/floor-map/salon-studio-model.ts', import.meta.url);
const require = createRequire(modelUrl);
const ts = require(process.env.MAWALL_STUDIO_TYPESCRIPT ?? 'typescript');
const typesUrl = process.env.MAWALL_STUDIO_TYPES_SOURCE
  ? pathToFileURL(process.env.MAWALL_STUDIO_TYPES_SOURCE)
  : new URL('./floor-object-types.ts', modelUrl);
const javascriptUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(
  ts.transpileModule(prepareStudioFixtureSource(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText,
).toString('base64');
const dependencyUrl = javascriptUrl(await readFile(typesUrl, 'utf8'));
const source = (await readFile(modelUrl, 'utf8')).replace(
  /(['"])\.\/floor-object-types\1/g, JSON.stringify(dependencyUrl),
);
const { createStudioDocument, toStudioLayoutInput, duplicateStudioObject,
  validateImportedDocument, readAppearance, createCatalogObject, CATALOG } = await import(javascriptUrl(source));

function fixture() {
  const table = { id: 'table-real-7', code: '07', name: 'Mesa 7', capacity: 6, sortOrder: 0 };
  const object = { id: 'object-real-7', floorMapId: 'map-1', tableId: table.id, type: 'table', label: table.name,
    x: -210, y: -90, width: 120, height: 90, rotation: -35, zIndex: 8, locked: true,
    metadata: { shape: 'rect', integration: { externalRef: 'customer-owned-7' }, originalType: 'legacy-table',
      mawallStudio: { material: 'oak', seats: 3, roomId: 'main', ownerExtension: { enabled: true } } } };
  const map = { id: 'map-1', name: 'Salão principal', tenantId: 'tenant-1', branchId: 'branch-1',
    version: 17, isActive: true, createdAt: '2026-09-08T00:00:00Z', updatedAt: '2026-09-08T00:00:00Z',
    objects: [object], data: { width: 1200, height: 900, appSetting: { retained: ['yes'] },
      mawallStudio: { version: 1, futureSetting: { untouched: true }, brand: 'MAWALL', brightness: 1.25 } } };
  return { map, tables: [table] };
}
function document() { const f = fixture(); return createStudioDocument(f.map, f.tables); }
function freezeDeep(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); Object.values(value).forEach(freezeDeep);
  }
  return value;
}

test('studio round-trip preserves bindings, metadata, map data and version authority', () => {
  const { map, tables } = fixture();
  const doc = createStudioDocument(map, tables);
  const saved = toStudioLayoutInput(doc);
  assert.equal(doc.mapId, map.id);
  assert.equal(saved.expectedVersion, 17);
  assert.equal(saved.objects[0].tableId, tables[0].id);
  assert.equal(saved.objects[0].type, 'table');
  assert.deepEqual(saved.objects[0].metadata.integration, map.objects[0].metadata.integration);
  assert.equal(saved.objects[0].metadata.originalType, 'legacy-table');
  assert.deepEqual(saved.data.appSetting, map.data.appSetting);
  assert.equal(saved.objects[0].metadata.shape, 'rect');
  assert.equal(saved.objects[0].metadata.mawallStudio.seats, 3);
  const reloaded = createStudioDocument({ ...map, version: 18, data: saved.data,
    objects: saved.objects.map((object, i) => ({ ...object, id: `server-${i}`, floorMapId: map.id })) }, tables);
  assert.equal(reloaded.baseVersion, 18);
  assert.equal(reloaded.objects[0].tableId, tables[0].id);
  assert.deepEqual(reloaded.objects[0].appearance, doc.objects[0].appearance);
});

test('unknown nested studio metadata and settings survive a save', () => {
  const saved = toStudioLayoutInput(document());
  assert.deepEqual(saved.objects[0].metadata.mawallStudio.ownerExtension, { enabled: true });
  assert.deepEqual(saved.data.mawallStudio.futureSetting, { untouched: true });
});

test('duplicate furniture gets a new identity and never duplicates the operational table binding', () => {
  const original = document().objects[0], snapshot = structuredClone(original);
  const duplicate = duplicateStudioObject(original);
  assert.notEqual(duplicate.id, original.id);
  assert.equal(duplicate.tableId, null);
  assert.equal(duplicate.locked, false);
  assert.equal(duplicate.x, original.x + 60);
  duplicate.metadata.integration.externalRef = 'edited-copy';
  assert.deepEqual(original, snapshot);
});

test('negative saved coordinates remain unchanged through import and save', () => {
  const doc = validateImportedDocument(JSON.parse(JSON.stringify(document())));
  const saved = toStudioLayoutInput(doc);
  assert.equal(saved.objects[0].x, -210);
  assert.equal(saved.objects[0].y, -90);
  assert.equal(saved.objects[0].width, 120);
  assert.equal(saved.objects[0].height, 90);
  assert.equal(saved.objects[0].rotation, 325);
});

test('duplicate table bindings are rejected by import and by the API payload builder', () => {
  const doc = document();
  doc.objects.push({ ...structuredClone(doc.objects[0]), id: 'second-object' });
  assert.throws(() => validateImportedDocument(structuredClone(doc)), /mesa|vínculo|vinculad/i);
  assert.throws(() => toStudioLayoutInput(doc), /mesa|vínculo|vinculad/i);
});

test('malformed project envelopes fail before they can produce a save payload', () => {
  for (const field of ['mapId', 'baseVersion', 'data', 'brightness', 'brand']) {
    const doc = document(); delete doc[field];
    assert.throws(() => validateImportedDocument(doc), undefined, `missing ${field}`);
  }
  for (const [field, value] of [['mapId', ''], ['baseVersion', 0], ['baseVersion', 1.5],
    ['data', []], ['brightness', NaN], ['brightness', 9], ['brand', '']]) {
    const doc = document(); doc[field] = value;
    assert.throws(() => validateImportedDocument(doc), undefined, `${field}=${value}`);
  }
  for (const value of [null, [], {}, { schema: 2 }, { ...document(), rooms: [] }]) {
    assert.throws(() => validateImportedDocument(value));
  }
});

test('import rejects duplicate/empty identities, dangling rooms and invalid API field types', () => {
  const cases = [
    (doc) => { doc.rooms.push({ ...doc.rooms[0] }); },
    (doc) => { doc.rooms[0].id = ''; },
    (doc) => { doc.objects[0].id = ''; },
    (doc) => { doc.objects.push({ ...doc.objects[0] }); },
    (doc) => { doc.objects[0].appearance.roomId = 'missing-room'; },
    (doc) => { doc.objects[0].tableId = ''; },
    (doc) => { doc.objects[0].tableId = false; },
    (doc) => { doc.objects[0].locked = 'false'; },
    (doc) => { doc.objects[0].label = { unsafe: 'not-text' }; },
    (doc) => { doc.objects[0].zIndex = 10001; },
    (doc) => { doc.objects[0].rotation = 361; },
    (doc) => { doc.objects[0].width = 0; },
    (doc) => { doc.objects[0].x = Infinity; },
  ];
  for (const mutate of cases) {
    const doc = document(); mutate(doc);
    assert.throws(() => validateImportedDocument(doc), undefined, mutate.toString());
  }
});

test('visual chair customization is independent from registered capacity, with bounded fallbacks', () => {
  const { map, tables } = fixture();
  const doc = createStudioDocument(map, tables);
  assert.equal(doc.objects[0].appearance.seats, 3);
  assert.equal(tables[0].capacity, 6);
  assert.equal(readAppearance({}, 'table', 99).seats, 16);
  assert.equal(readAppearance({}, 'table', -4).seats, 0);
  assert.equal(readAppearance({}, 'table', NaN).seats, 4);
  assert.equal(readAppearance({ mawallStudio: { seats: 3 } }, 'table', 99).seats, 3);
});

test('API/cache objects are immutable across create, validate and serialize', () => {
  const { map, tables } = fixture(), before = structuredClone({ map, tables });
  freezeDeep(map); freezeDeep(tables);
  const doc = createStudioDocument(map, tables);
  const docBefore = structuredClone(doc);
  const validated = validateImportedDocument(freezeDeep(doc));
  assert.notEqual(validated, doc);
  assert.deepEqual(doc, docBefore);
  const saved = toStudioLayoutInput(doc);
  saved.objects[0].metadata.integration.externalRef = 'payload-edited';
  saved.data.appSetting.retained.push('payload-edited');
  assert.deepEqual({ map, tables }, before);
});

test('mixed normalized and legacy layouts retain fixed objects without moving or duplicating tables', () => {
  const { map, tables } = fixture();
  map.data.objects = [{ id: 'legacy-table', type: 'table', code: 'Mesa 07', x: 500, y: 400,
    width: 100, height: 80, metadata: { shouldNotOverride: true } },
    { id: 'plant-a', type: 'plant', x: 10, y: 20, width: 50, height: 60 }];
  map.data.fixedObjects = [{ id: 'kitchen-a', type: 'kitchen', label: 'Cozinha',
    x: 700, y: 20, width: 220, height: 100, metadata: { preserve: 'fixed' } },
    { id: 'plant-a', type: 'plant', x: 10, y: 20, width: 50, height: 60 }];
  const doc = createStudioDocument(map, tables);
  assert.equal(doc.objects.filter((o) => o.tableId === tables[0].id).length, 1);
  assert.equal(doc.objects.find((o) => o.tableId).x, -210);
  assert.equal(doc.objects.filter((o) => o.id === 'plant-a').length, 1);
  const kitchen = doc.objects.find((o) => o.id === 'kitchen-a');
  assert.ok(kitchen);
  assert.equal(kitchen.x, 810); assert.equal(kitchen.y, 70);
  assert.equal(kitchen.metadata.preserve, 'fixed');
  const saved = toStudioLayoutInput(doc);
  assert.equal(saved.objects.length, 3);
  assert.equal(Object.hasOwn(saved.data, 'objects'), false);
  assert.equal(Object.hasOwn(saved.data, 'fixedObjects'), false);
});

test('pure legacy table bindings resolve padded codes without introducing a projected duplicate', () => {
  const { map, tables } = fixture(); map.objects = [];
  map.data.objects = [{ id: 'legacy-7', code: 'Mesa 7', type: 'table', x: 100, y: 80,
    width: 120, height: 90, metadata: { retained: true } }];
  const doc = createStudioDocument(map, tables);
  assert.equal(doc.objects.length, 1);
  assert.equal(doc.objects[0].tableId, tables[0].id);
  assert.equal(doc.objects[0].x, 160); assert.equal(doc.objects[0].y, 125);
  assert.equal(doc.objects[0].metadata.retained, true);
});

test('imported extra fields cannot leak into the server DTO and aliases retain their provenance', () => {
  const doc = document();
  const object = createCatalogObject(CATALOG.find((entry) => entry.id === 'decor'), 'main', 300, 300);
  object.type = 'special-legacy-decoration'; object.tenantId = 'must-not-reach-server';
  doc.objects.push(object);
  const saved = toStudioLayoutInput(doc).objects[1];
  assert.equal(saved.type, 'decoration');
  assert.equal(saved.metadata.originalType, 'special-legacy-decoration');
  assert.equal(Object.hasOwn(saved, 'tenantId'), false);
  assert.equal(Object.hasOwn(saved, 'id'), false);
  assert.equal(Object.hasOwn(saved, 'appearance'), false);
});

test('local assets cannot be accidentally persisted as missing server assets', () => {
  const doc = document(); doc.objects[0].appearance.assetId = 'local-object.glb';
  assert.throws(() => toStudioLayoutInput(doc), /importados|dispositivo|local/i);
});


test('large persisted coordinates stay invariant while generated room dimensions remain importable', () => {
  const { map, tables } = fixture(); delete map.data.width; delete map.data.height;
  map.objects[0].x = 19000; map.objects[0].y = 18000;
  const doc = createStudioDocument(map, tables);
  assert.equal(doc.rooms[0].width, 6000); assert.equal(doc.rooms[0].depth, 6000);
  const saved = toStudioLayoutInput(doc);
  assert.equal(saved.objects[0].x, 19000); assert.equal(saved.objects[0].y, 18000);
});


test('every catalogue variant survives save and reload with dimensions and customization', () => {
  const doc = document(); doc.objects = [];
  assert.equal(new Set(CATALOG.map((e) => e.id)).size, CATALOG.length);
  for (const entry of CATALOG) {
    const object = createCatalogObject(entry, 'main', 400, 400);
    object.appearance.text = 'Café São João';
    doc.objects.push(object);
  }
  const snapshot = structuredClone(doc);
  const saved = toStudioLayoutInput(doc);
  const { map } = fixture();
  const reloaded = createStudioDocument({ ...map, data: saved.data, objects: saved.objects.map((o, i) => ({ ...o, id: `saved-${i}` })) }, []);
  for (let i = 0; i < CATALOG.length; i++) {
    assert.deepEqual(reloaded.objects[i].appearance, snapshot.objects[i].appearance, CATALOG[i].id);
    assert.equal(reloaded.objects[i].width, snapshot.objects[i].width);
  }
  assert.deepEqual(doc, snapshot);
});

test('deliberately unplaced tables stay unplaced; legacy maps still migrate them', () => {
  const { map, tables } = fixture();
  const doc = createStudioDocument(map, tables);
  doc.objects = [];
  const saved = toStudioLayoutInput(doc);
  tables[0].floorObjects = [{ ...map.objects[0], floorMapId: map.id }];
  assert.equal(createStudioDocument({ ...map, objects: [], data: saved.data }, tables).objects.length, 0);
  assert.equal(createStudioDocument({ ...map, objects: [], data: {} }, tables).objects.length, 1);
});

test('only actual table objects may carry operational bindings', () => {
  for (const entry of CATALOG.filter((e) => e.kind !== 'table')) {
    const doc = document(); doc.objects = [createCatalogObject(entry, 'main', 100, 100)];
    doc.objects[0].tableId = 'table-real-7';
    assert.throws(() => toStudioLayoutInput(doc), /Somente uma mesa/, entry.id);
  }
});

test('sign style, subtitle, visibility and elevation survive the server round-trip', () => {
  const { map } = fixture(), doc = document();
  doc.signSubtitle = 'Café & cozinha'; doc.signStyle = 'lightbox'; doc.signVisible = false;
  doc.objects[0].appearance.elevation = 1.25;
  const saved = toStudioLayoutInput(doc);
  const restored = createStudioDocument({ ...map, data: saved.data, objects: saved.objects.map((o, i) => ({ ...o, id: `object-${i}` })) }, []);
  assert.equal(restored.signSubtitle, doc.signSubtitle);
  assert.equal(restored.signStyle, 'lightbox'); assert.equal(restored.signVisible, false);
  assert.equal(restored.objects[0].appearance.elevation, 1.25);
});

test('unknown or mismatched model variants cannot turn furniture into another family', () => {
  assert.equal(readAppearance({ mawallStudio: { kind: 'table', variant: 'door-wood' } }, 'table').variant, undefined);
  assert.equal(readAppearance({ mawallStudio: { kind: 'table', variant: 'untrusted-model' } }, 'table').variant, undefined);
});

const editingSource = (await readFile(new URL('../components/floor-map/salon-studio-editing.ts', import.meta.url), 'utf8'))
  .replace(/(['"])\.\/salon-studio-model\1/g, JSON.stringify(javascriptUrl(source)));
const { suggestStudioPlacement, studioFootprint, getStudioLayoutWarnings, applyStudioTheme, createStudioArrangement } = await import(javascriptUrl(editingSource));

test('placement reserves room bounds and the rotated footprint including table chairs', () => {
  const doc = document(); doc.rooms[0].width = 1000; doc.rooms[0].depth = 800;
  const occupied = createCatalogObject(CATALOG.find((e) => e.id === 'table-banquet'), 'main', 500, 400);
  occupied.rotation = 90; doc.objects = [occupied];
  const bound = studioFootprint(occupied);
  assert.ok(bound.depth > occupied.width);
  const p = suggestStudioPlacement(doc, 'main', 100, 100);
  const added = createCatalogObject(CATALOG.find((e) => e.id === 'cashier'), 'main', p.x, p.y);
  added.width = 100; added.height = 100;
  const warnings = getStudioLayoutWarnings({ ...doc, objects: [...doc.objects, added] });
  assert.equal(warnings.filter((w) => w.objectId === added.id).length, 0);
  assert.deepEqual(doc.objects, [occupied]);
});

test('themes preserve locked furniture, other rooms, bindings and external metadata', () => {
  const doc = document(), old = structuredClone(doc);
  doc.rooms.push({ ...doc.rooms[0], id: 'patio', name: 'Varanda' });
  const outside = createCatalogObject(CATALOG[0], 'patio', 250, 250); doc.objects.push(outside);
  const themed = applyStudioTheme(doc, 'main', 'terrace');
  assert.deepEqual(themed.objects[0], old.objects[0]);
  assert.deepEqual(themed.objects[1], outside);
  assert.equal(themed.rooms[0].floor, 'oak');
  assert.equal(doc.rooms[0].floor, old.rooms[0].floor);
});

test('ready arrangements have unique unbound identities, fit and never overwrite a layout', () => {
  const doc = document(); doc.objects = []; doc.rooms[0].width = 1200; doc.rooms[0].depth = 1000;
  const before = structuredClone(doc);
  for (const preset of ['dining-four', 'dining-six', 'lounge', 'coffee']) {
    const group = createStudioArrangement(doc, 'main', preset);
    assert.ok(group.length > 0, preset);
    assert.equal(new Set(group.map((o) => o.id)).size, group.length);
    assert.ok(group.every((o) => o.tableId === null && o.appearance.roomId === 'main'));
    assert.equal(getStudioLayoutWarnings({ ...doc, objects: group }).length, 0, preset);
  }
  assert.deepEqual(doc, before);
  doc.rooms[0].width = 200; doc.rooms[0].depth = 200;
  assert.deepEqual(createStudioArrangement(doc, 'main', 'coffee'), []);
});
