import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const modelUrl = new URL('../components/floor-map/salon-studio-model.ts', import.meta.url);
const ts = createRequire(modelUrl)('typescript');
const moduleUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(prepareStudioFixtureSource(source), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText).toString('base64');
const typesUrl = moduleUrl(await readFile(new URL('./floor-object-types.ts', modelUrl), 'utf8'));
const studioUrl = moduleUrl((await readFile(modelUrl, 'utf8')).replace(/(['"])\.\/floor-object-types\1/g, JSON.stringify(typesUrl)));
const staffUrl = moduleUrl((await readFile(new URL('./salon-staff-model.ts', modelUrl), 'utf8'))
  .replace(/(['"])\.\/salon-studio-model\1/g, JSON.stringify(studioUrl)));
const { CATALOG, createCatalogObject, createStudioDocument, duplicateStudioObject, readAppearance,
  readStudioStaffAppearance, toStudioLayoutInput, validateImportedDocument } = await import(studioUrl);
const { studioStaffRole, studioStaffSettings, studioStaffAnchor, studioStaffCustomPlacement,
  studioStaffSidePlacement, studioStaffLocalToWorld, studioStaffWorldToLocal } = await import(staffUrl);
const { Vector3, Matrix4 } = createRequire(modelUrl)('three');
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-8, `${message ?? 'coordinate'}: ${actual} != ${expected}`);
const placementDefaults = { placement: 'auto', x: 0, z: 0, rotation: 0 };

const catalogObject = id => createCatalogObject(CATALOG.find(entry => entry.id === id), 'main', 450, 150);
function documentFixture() {
  const table = catalogObject('round'); table.tableId = 'table-operational';
  const kitchen = catalogObject('kitchen-bistro');
  const cashier = catalogObject('cashier-classic');
  const bar = catalogObject('bar-cocktail');
  return {
    schema: 1, baseVersion: 1, mapId: 'staff-test-map', objects: [table, kitchen, cashier, bar],
    rooms: [{ id: 'main', name: 'Salão', width: 1200, depth: 900, floor: 'walnut', wallColor: '#343531', boundary: true }],
    brightness: 1.2, brand: 'MAWALL', data: { ownerOption: 'preserved' },
  };
}
function frozen(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
}

test('every catalogue station derives the correct role and other object kinds remain ineligible', () => {
  const expected = { kitchen: 'cook', cashier: 'cashier', bar: 'bartender' };
  for (const entry of CATALOG) {
    const appearance = createCatalogObject(entry, 'main', 100, 100).appearance;
    assert.equal(studioStaffRole(appearance), expected[entry.kind] ?? null, entry.id);
    const excluded = ['fridge-display', 'cashier-selfservice'].includes(entry.variant);
    assert.equal(studioStaffSettings(appearance).visible, !!expected[entry.kind] && !excluded, entry.id);
  }
});

test('fridge and self-service defaults remain optional rather than losing their role eligibility', () => {
  for (const [variant, role] of [['fridge-display', 'cook'], ['cashier-selfservice', 'cashier']]) {
    const appearance = catalogObject(variant).appearance;
    assert.equal(studioStaffRole(appearance), role);
    assert.equal(studioStaffSettings(appearance).visible, false);
    assert.equal(studioStaffSettings({ ...appearance, staff: { visible: true } }).visible, true);
  }
});

test('each role has its intended uniform accent and automatic placement preference', () => {
  for (const [variant, uniform] of [['kitchen-bistro', '#597560'], ['bar-cafe', '#39514b'], ['cashier-classic', '#ba985d']]) {
    assert.deepEqual(studioStaffSettings(catalogObject(variant).appearance), {
      visible: true, uniform, side: 'auto', offset: 0, animated: true, ...placementDefaults,
    });
  }
});

test('visibility and animation toggles are independent and unsupported objects cannot acquire staff', () => {
  const appearance = catalogObject('kitchen-bistro').appearance;
  assert.deepEqual(studioStaffSettings({ ...appearance, staff: { visible: false, animated: true } }), {
    visible: false, uniform: '#597560', side: 'auto', offset: 0, animated: true, ...placementDefaults,
  });
  assert.equal(studioStaffSettings({ ...appearance, staff: { animated: false } }).visible, true);
  assert.equal(studioStaffSettings({ ...appearance, staff: { animated: false } }).animated, false);
  const table = { ...catalogObject('round').appearance, staff: { visible: true } };
  assert.equal(studioStaffRole(table), null);
  assert.equal(studioStaffSettings(table).visible, false);
});

test('staff preferences admit only bounded settings and never carry employee or arbitrary fields', () => {
  const preferences = readStudioStaffAppearance({
    visible: false, uniform: '#AB12CD', side: 'back', offset: 90, animated: false,
    employeeId: 'not-a-real-employee-reference', position: [999, 999, 999], role: 'admin',
  });
  assert.deepEqual(preferences, { visible: false, uniform: '#ab12cd', side: 'back', offset: 5, animated: false });
  assert.equal(readStudioStaffAppearance({ offset: -90 }).offset, -5);
  for (const value of [null, undefined, [], 'cook', 42, true]) assert.equal(readStudioStaffAppearance(value), undefined);
  for (const value of [NaN, Infinity, -Infinity, '1']) assert.deepEqual(readStudioStaffAppearance({ offset: value }), {});
  assert.deepEqual(readStudioStaffAppearance({ visible: 'yes', animated: 1, side: 'left', uniform: 'red' }), {});
  for (const uniform of ['#abc', '#12345678', 'url(javascript:bad)', 'rgb(0,0,0)', ' #123456']) {
    assert.deepEqual(readStudioStaffAppearance({ uniform }), {});
  }
});

test('malformed imported settings fall back to role defaults and legacy appearances stay optional', () => {
  const legacy = readAppearance({}, 'kitchen');
  assert.equal(legacy.staff, undefined);
  assert.equal(studioStaffSettings(legacy).visible, true);
  const imported = readAppearance({ mawallStudio: { kind: 'kitchen', staff: { uniform: 'bad', offset: Infinity, side: 'ceiling' } } }, 'kitchen');
  assert.deepEqual(imported.staff, {});
  assert.deepEqual(studioStaffSettings(imported), { visible: true, uniform: '#597560', side: 'auto', offset: 0, animated: true, ...placementDefaults });
});

test('kitchens and bars face the worktop from the front while cashiers stand behind', () => {
  for (const variant of ['kitchen', 'kitchen-industrial', 'kitchen-bistro', 'kitchen-sushi', 'bar', 'bar-cocktail', 'bar-cafe']) {
    const appearance = catalogObject(variant).appearance;
    const pose = studioStaffAnchor(appearance, 3.6, 1.2);
    assert.equal(pose.position[1], 0, variant);
    assert.ok(Math.abs(pose.position[2] - .9) < 1e-9, variant);
    assert.equal(pose.rotation, Math.PI, variant);
  }
  const cashier = studioStaffAnchor(catalogObject('cashier-classic').appearance, 1.6, .8);
  assert.deepEqual(cashier.position, [0, 0, -.7]);
  assert.equal(cashier.rotation, 0);
});

test('side overrides change facing and depth clearance without scaling the figure', () => {
  const appearance = catalogObject('kitchen-bistro').appearance;
  const front = studioStaffAnchor({ ...appearance, staff: { side: 'front' } }, 3, 1);
  const back = studioStaffAnchor({ ...appearance, staff: { side: 'back' } }, 3, 1);
  assert.equal(front.position[2], .8); assert.equal(front.rotation, Math.PI);
  assert.equal(back.position[2], -.8); assert.equal(back.rotation, 0);
  const tall = studioStaffAnchor({ ...appearance, height: 5 }, 3, 1);
  assert.deepEqual(tall, front, 'furniture height cannot stretch or lift the human avatar');
  assert.equal('scale' in tall, false);
});

test('horizontal offsets respect the inspector limit and very narrow or invalid dimensions stay finite', () => {
  const appearance = { ...catalogObject('kitchen-bistro').appearance, staff: { offset: 5 } };
  assert.equal(studioStaffAnchor(appearance, 4, 1).position[0], 1.75);
  assert.equal(studioStaffAnchor({ ...appearance, staff: { offset: -5 } }, 4, 1).position[0], -1.75);
  assert.equal(studioStaffAnchor(appearance, .1, .1).position[0], 0);
  for (const dimension of [.1, 0, -100, NaN, Infinity]) {
    const pose = studioStaffAnchor(appearance, dimension, dimension);
    assert.ok(pose.position.every(Number.isFinite));
    assert.ok(Number.isFinite(pose.rotation));
    assert.equal(pose.position[1], 0);
  }
});

test('staff settings survive validation, two server round-trips and regenerated object IDs', () => {
  let doc = documentFixture();
  for (const object of doc.objects.filter(object => studioStaffRole(object.appearance))) {
    object.appearance.staff = { visible: object.appearance.kind !== 'cashier', uniform: '#123abc', side: 'back', offset: -.55, animated: false,
      ...(object.appearance.kind !== 'cashier' ? { placement: 'custom', x: 1.25, z: -.85, rotation: 225 } : {}),
    };
    object.metadata.ownerExtension = { unchanged: true };
  }
  const expected = new Map(doc.objects.map(object => [object.label, structuredClone(object.appearance.staff)]));
  for (let round = 0; round < 2; round++) {
    const snapshot = structuredClone(doc);
    const saved = toStudioLayoutInput(frozen(doc));
    assert.deepEqual(doc, snapshot);
    const restored = createStudioDocument({ id: doc.mapId, version: round + 2, name: 'Salão', data: saved.data,
      objects: saved.objects.map((object, index) => ({ ...object, id: `server-${round}-${index}` })) }, [{ id: 'table-operational', code: '01', capacity: 4 }]);
    for (const object of restored.objects) {
      assert.deepEqual(object.appearance.staff, expected.get(object.label));
      if (studioStaffRole(object.appearance)) assert.deepEqual(object.metadata.ownerExtension, { unchanged: true });
    }
    assert.equal(restored.objects.find(object => object.appearance.kind === 'table').tableId, 'table-operational');
    assert.equal(restored.data.ownerOption, 'preserved');
    doc = validateImportedDocument(restored);
  }
});

test('duplicating, hiding and removing a station affects only that object and never operational bindings', () => {
  const doc = documentFixture(), station = doc.objects.find(object => object.appearance.kind === 'kitchen');
  station.appearance.staff = { visible: true, uniform: '#345678', side: 'front', offset: .5, animated: false, placement: 'custom', x: -.7, z: 1.2, rotation: 135 };
  const duplicate = duplicateStudioObject(station);
  assert.deepEqual(duplicate.appearance.staff, station.appearance.staff);
  assert.notEqual(duplicate.id, station.id);
  assert.equal(duplicate.tableId, null);
  duplicate.appearance.staff.visible = false;
  assert.equal(station.appearance.staff.visible, true);
  doc.objects.push(duplicate);
  doc.objects = doc.objects.filter(object => object.id !== station.id);
  const saved = toStudioLayoutInput(doc);
  assert.equal(saved.objects.filter(object => object.tableId).length, 1);
  assert.equal(saved.objects.find(object => object.tableId).tableId, 'table-operational');
  assert.equal(saved.objects.find(object => object.label === duplicate.label).metadata.mawallStudio.staff.visible, false);
});

test('helpers are pure and operate without sessions, orders, employees or a browser', () => {
  const appearance = frozen({ ...catalogObject('bar-cocktail').appearance, staff: { uniform: '#678abc', offset: 20, side: 'front' } });
  const before = JSON.stringify(appearance);
  assert.equal(studioStaffRole(appearance), 'bartender');
  assert.equal(studioStaffSettings(appearance).offset, 5);
  assert.equal(studioStaffAnchor(appearance, 4.2, 1).position[0], 1.85);
  assert.equal(JSON.stringify(appearance), before);
});

test('free placement sanitizes local coordinates and normalizes clockwise angles without accepting arbitrary data', () => {
  assert.deepEqual(readStudioStaffAppearance({ placement: 'custom', x: -900, z: 200, rotation: -450, salary: 1 }), {
    placement: 'custom', x: -50, z: 50, rotation: 270,
  });
  assert.deepEqual(readStudioStaffAppearance({ placement: 'drag', x: '1', z: NaN, rotation: Infinity }), {});
  assert.equal(readStudioStaffAppearance({ rotation: 1080 }).rotation, 0);
  const appearance = catalogObject('kitchen-bistro').appearance;
  const broken = { ...appearance, staff: { placement: 'custom', x: NaN, z: Infinity, rotation: 'bad' } };
  assert.deepEqual(studioStaffAnchor(broken, 3.6, 1.05), studioStaffAnchor(appearance, 3.6, 1.05));
  const enormous = studioStaffAnchor({ ...appearance, staff: { placement: 'custom' } }, 50, 50);
  assert.ok(enormous.position.every(value => Number.isFinite(value) && Math.abs(value) <= 50));
});

test('automatic work positions track the pan, oven, basin and board while explicit old offsets stay absolute', () => {
  const targets = {
    'kitchen-bistro': -.42 / 2.8, 'kitchen-industrial': -.59 / 3.2,
    'kitchen-pizzeria': -.63 / 2.7, 'kitchen-grill': -.18 / 2.25,
    'kitchen-sushi': -.49 / 2.9, 'sink-station': -.586 / 1.82,
    'prep-station': -.29 / 1.65, 'bar-cafe': -.48 / 3.05,
  };
  for (const [variant, ratio] of Object.entries(targets)) {
    const appearance = catalogObject(variant).appearance;
    for (const width of [2, 4, 6]) {
      close(studioStaffAnchor(appearance, width, 1).position[0], ratio * width, variant);
      assert.equal(studioStaffAnchor({ ...appearance, staff: { offset: 0 } }, width, 1).position[0], 0);
      assert.equal(studioStaffAnchor({ ...appearance, staff: { offset: .25 } }, width, 1).position[0], .25);
    }
  }
  const customAsset = { ...catalogObject('kitchen-bistro').appearance, assetId: 'imported-station' };
  assert.equal(studioStaffAnchor(customAsset, 4, 1).position[0], 0, 'unknown imported geometry cannot inherit a guessed pan location');
});

test('free placement keeps human proportions, translation and facing when the station is resized', () => {
  const appearance = { ...catalogObject('kitchen-bistro').appearance,
    staff: { placement: 'custom', x: -1.24, z: 1.48, rotation: 45, side: 'back', offset: 4 } };
  for (const [width, depth, height] of [[1, .5, .4], [3.6, 1.05, 2.18], [8, 5, 5]]) {
    const anchor = studioStaffAnchor({ ...appearance, height }, width, depth);
    assert.deepEqual(anchor.position, [-1.24, 0, 1.48]);
    close(anchor.rotation, -Math.PI / 4);
    assert.equal('scale' in anchor, false);
  }
  const old = { ...appearance, staff: { ...appearance.staff, placement: 'auto' } };
  assert.equal(studioStaffAnchor(old, 4, 1).position[0], 1.75, 'auto mode continues using side and offset');
});

test('switching to free placement preserves the employee pose and four presets face the station', () => {
  for (const variant of ['kitchen-bistro', 'cashier-classic', 'bar-cafe']) {
    const appearance = catalogObject(variant).appearance;
    const before = studioStaffAnchor(appearance, 3.6, 1.05);
    const custom = studioStaffCustomPlacement(appearance, 3.6, 1.05);
    const after = studioStaffAnchor({ ...appearance, staff: { ...appearance.staff, ...custom } }, 3.6, 1.05);
    assert.deepEqual(after.position, before.position);
    close(Math.cos(after.rotation), Math.cos(before.rotation));
    close(Math.sin(after.rotation), Math.sin(before.rotation));
    for (const side of ['front', 'back', 'left', 'right']) {
      const preferences = studioStaffSidePlacement(appearance, 3.6, 1.05, side);
      const anchor = studioStaffAnchor({ ...appearance, staff: preferences }, 3.6, 1.05);
      const direction = new Vector3(0, 0, 1).applyAxisAngle(new Vector3(0, 1, 0), anchor.rotation);
      if (side === 'left' || side === 'right') {
        close(anchor.position[0], side === 'left' ? -2.1 : 2.1);
        assert.equal(anchor.position[2], 0);
        assert.ok(direction.x * anchor.position[0] < 0);
      } else {
        close(anchor.position[2], side === 'front' ? .825 : -.825);
        assert.ok(direction.z * anchor.position[2] < 0);
      }
    }
  }
});

test('drag coordinate conversion matches the actual Three parent transform at every station rotation', () => {
  const local = { x: -.8, z: 1.17 };
  for (const rotation of [0, 45, 90, 135, 180, 270, 360, -32, 724]) {
    const station = frozen({ x: 417, y: 629, rotation });
    const actual = new Vector3(local.x, 0, local.z)
      .applyMatrix4(new Matrix4().makeRotationY(-rotation * Math.PI / 180))
      .add(new Vector3(station.x / 100, 0, station.y / 100));
    const world = studioStaffLocalToWorld(station, local);
    close(world.x, actual.x, `world x at ${rotation}`);
    close(world.z, actual.z, `world z at ${rotation}`);
    const restored = studioStaffWorldToLocal(station, world);
    close(restored.x, local.x, `local x at ${rotation}`);
    close(restored.z, local.z, `local z at ${rotation}`);
    const moved = studioStaffWorldToLocal(station, { x: world.x + .38, z: world.z - .21 });
    const movedWorld = studioStaffLocalToWorld(station, moved);
    close(movedWorld.x, world.x + .38);
    close(movedWorld.z, world.z - .21);
  }
});

test('dragging far outside the station is bounded and malformed transforms cannot create non-finite staff positions', () => {
  assert.deepEqual(studioStaffWorldToLocal({ x: 0, y: 0, rotation: 0 }, { x: 999, z: -999 }), { x: 50, z: -50 });
  for (const transform of [{ x: NaN, y: Infinity, rotation: NaN }, { x: 1, y: 2, rotation: Infinity }]) {
    const local = studioStaffWorldToLocal(transform, { x: NaN, z: -Infinity });
    const world = studioStaffLocalToWorld(transform, { x: NaN, z: -Infinity });
    assert.ok(Object.values(local).every(Number.isFinite));
    assert.ok(Object.values(world).every(Number.isFinite));
  }
});


test('free presets stay outside even the largest permitted 50m station', () => {
  const appearance = catalogObject('kitchen-bistro').appearance;
  for (const side of ['front', 'back', 'left', 'right']) {
    const custom = studioStaffSidePlacement(appearance, 50, 50, side);
    const anchor = studioStaffAnchor({ ...appearance, staff: custom }, 50, 50);
    if (side === 'left' || side === 'right') close(Math.abs(anchor.position[0]), 25.3);
    else close(Math.abs(anchor.position[2]), 25.3);
    assert.ok(anchor.position.every(value => Math.abs(value) <= 50));
  }
  const before = studioStaffAnchor(appearance, 50, 50);
  const custom = studioStaffCustomPlacement(appearance, 50, 50);
  const after = studioStaffAnchor({ ...appearance, staff: custom }, 50, 50);
  assert.deepEqual(after.position, before.position, 'entering free placement never jumps into large furniture');
});
