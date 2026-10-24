import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const THREE = require('three');
const fiber = require('@react-three/fiber');
fiber.extend(THREE);
const componentUrl = new URL('../components/floor-map/StudioSeating.tsx', import.meta.url);
const { StudioSeating } = await loadCompiledFixture(componentUrl);
const { StudioCompactTable } = await loadCompiledFixture(new URL('./StudioCompactTable.tsx', componentUrl));
const { studioSceneDetail } = await loadCompiledFixture(new URL('./studio-scene-quality.ts', componentUrl));
const { buildStudioCompactTableGeometry, buildStudioCompactGuestGeometry } = await loadCompiledFixture(new URL('./studio-compact-geometry.ts', componentUrl));

// Real Fiber reconciliation and Three geometries without a GPU: these tests
// measure scene traversal, geometry ownership and update work, not frame rate.
async function fixture(t, Component = StudioSeating) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const canvas = { width: 800, height: 600 };
  const gl = {
    render() {}, setPixelRatio() {}, setSize() {},
    shadowMap: {}, domElement: canvas,
    xr: { addEventListener() {}, removeEventListener() {}, setAnimationLoop() {} },
    renderLists: { dispose() {} }, forceContextLoss() {},
  };
  const root = fiber.createRoot(canvas);
  await root.configure({ gl, frameloop: 'never', size: { width: 800, height: 600, top: 0, left: 0 } });
  let store, closed = false;
  const render = async (props, mode = 'visible') => {
    await React.act(async () => { store = root.render(React.createElement(React.Activity, { mode },
      React.createElement('group', { position: [3, 0, 4], rotation: [0, .3, 0] }, React.createElement(Component, props)))); });
    store.getState().scene.updateMatrixWorld(true);
    return store.getState().scene;
  };
  const close = async () => {
    if (closed) return;
    closed = true;
    await React.act(async () => root.unmount());
    if (previous) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previous);
    else delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  };
  t.after(close);
  return { render, close };
}

const appearance = {
  kind: 'table', variant: 'table-bistro', material: 'walnut',
  color: '#654321', accent: '#e3d0ad', height: .76, shape: 'square', seats: 4, roomId: 'main',
};
const props = { appearance, width: 1.2, depth: .8, guestSeed: 'party-a' };
function batches(scene) {
  const result = [];
  scene.traverse(node => { if (node.name === 'mawall-seating-batched') result.push(node); });
  return result;
}
function meshes(scene) {
  const result = [];
  scene.traverse(node => { if (node.isMesh) result.push(node); });
  return result;
}

test('only baked meshes participate in live transforms and picking, with local geometry preserved', async t => {
  const h = await fixture(t);
  const scene = await h.render(props);
  const batch = batches(scene)[0];
  assert.ok(batch, 'real Fiber mounted and baked the detached authoring subtree');
  assert.ok(batch.children.length > 1, 'physically distinct materials remain separate');
  assert.deepEqual(meshes(scene), meshes(batch), 'no invisible original meshes remain in the live graph');
  const bounds = new THREE.Box3().setFromObject(batch);
  assert.ok(bounds.min.x > 1 && bounds.max.x < 5, 'parent transform is applied once');
  const ray = new THREE.Raycaster(new THREE.Vector3(3, 4, 4), new THREE.Vector3(0, -1, 0));
  assert.ok(ray.intersectObject(scene, true).length > 0, 'the baked furniture remains selectable');
});

test('guest arrival, identity, transfer and departure preserve the existing furniture buffers', async t => {
  const h = await fixture(t);
  let scene = await h.render(props);
  const furniture = batches(scene)[0], originals = meshes(furniture).map(mesh => mesh.geometry);
  let furnitureDisposals = 0;
  originals.forEach(geometry => geometry.addEventListener('dispose', () => { furnitureDisposals++; }));
  for (const guest of [
    { occupiedSeats: 2, guestIndices: [0, 1] },
    { occupiedSeats: 4, guestIndices: [0, 1, 2, 3] },
    { occupiedSeats: 2, guestSeed: 'party-b', guestIndices: [3, 4] },
    { occupiedSeats: 0 },
  ]) {
    scene = await h.render({ ...props, ...guest, appearance: { ...appearance } });
    assert.equal(batches(scene)[0], furniture);
    assert.deepEqual(meshes(furniture).map(mesh => mesh.geometry), originals);
    assert.equal(furnitureDisposals, 0, 'guest updates never rebuild/dispose static furniture');
    assert.equal(batches(scene).length, guest.occupiedSeats ? 2 : 1);
    if (guest.occupiedSeats) assert.equal(batches(scene)[1].children.length, 1, 'all seated guests share one draw');
  }
  scene = await h.render({ ...props, width: 1.8 });
  assert.notEqual(batches(scene)[0], furniture, 'editing furniture still rebakes it');
  assert.equal(furnitureDisposals, originals.length, 'superseded baked buffers are released once');
});

test('full-detail furniture shares exact vertices without dropping triangles or physical finishes', async t => {
  const h = await fixture(t);
  const scene = await h.render({ ...props, occupiedSeats: 4, guestIndices: [0, 1, 2, 3] });
  let expandedBytes = 0, indexedBytes = 0, vertices = 0, references = 0;
  for (const mesh of meshes(scene)) {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    const count = geometry.index?.count ?? position.count;
    assert.equal(count % 3, 0, 'the original ordered triangles remain complete');
    vertices += position.count;
    references += count;
    for (const attribute of Object.values(geometry.attributes)) {
      assert.equal(attribute.count, position.count, 'all surface attributes use the same exact indexing');
      indexedBytes += attribute.array.byteLength;
      expandedBytes += count * attribute.itemSize * attribute.array.BYTES_PER_ELEMENT;
    }
    indexedBytes += geometry.index?.array.byteLength ?? 0;
    if (geometry.index) assert.equal(geometry.index.array.some(index => index >= position.count), false);
  }
  t.diagnostic(JSON.stringify({ fullDetailVertices: vertices, triangleReferences: references, expandedBytes, indexedBytes, savedPercent: 100 * (1 - indexedBytes / expandedBytes) }));
  assert.ok(indexedBytes < expandedBytes * .85, 'four-chair full-detail furniture must actually save storage, not add indices to unique vertices');
  assert.ok(vertices < references, 'shared vertices reduce repeated vertex shader inputs');
});

test('retained Activity rebuilds released batches on reveal and unmount releases the final buffers', async t => {
  const h = await fixture(t);
  let scene = await h.render({ ...props, occupiedSeats: 2 });
  const initial = batches(scene), disposed = new Set();
  meshes(scene).forEach(mesh => mesh.geometry.addEventListener('dispose', () => disposed.add(mesh.geometry)));
  const initialGeometryCount = meshes(scene).length;
  await h.render({ ...props, occupiedSeats: 2 }, 'hidden');
  assert.equal(disposed.size, initialGeometryCount, 'Activity cleanup releases every owned baked geometry');
  scene = await h.render({ ...props, occupiedSeats: 3 });
  const visible = batches(scene);
  assert.equal(visible.length, 2);
  assert.ok(visible.every(batch => !initial.includes(batch)), 'revealing never reuses disposed buffers');
  const finalGeometries = meshes(scene).map(mesh => mesh.geometry), finalDisposed = new Set();
  finalGeometries.forEach(geometry => geometry.addEventListener('dispose', () => finalDisposed.add(geometry)));
  await h.close();
  assert.equal(finalDisposed.size, finalGeometries.length, 'all live batches are released when the scene leaves');
});

test('scene detail budgets scale with table count and opt into lower work earlier in lite mode', () => {
  for (const count of [0, 1, 16, 32]) assert.equal(studioSceneDetail(count), 'high');
  for (const count of [33, 48, 64]) assert.equal(studioSceneDetail(count), 'medium');
  for (const count of [65, 120, 300]) assert.equal(studioSceneDetail(count), 'low');
  assert.equal(studioSceneDetail(16, true), 'high');
  assert.equal(studioSceneDetail(17, true), 'medium');
  assert.equal(studioSceneDetail(33, true), 'low');
});

for (const detail of ['medium', 'low']) test(`${detail} overview bounds static draw calls and keeps furniture stable during guest updates`, async t => {
  const h = await fixture(t, StudioCompactTable);
  let scene = await h.render({ ...props, detail });
  const furniture = meshes(scene), geometries = furniture.map(mesh => mesh.geometry);
  assert.ok(furniture.length > 0 && furniture.length <= (detail === 'low' ? 1 : 3));
  assert.ok(furniture.every(mesh => mesh.geometry.groups.length === 0), 'no hidden material groups add draw calls');
  const triangles = geometries.reduce((sum, geometry) => sum + (geometry.index?.count ?? geometry.getAttribute('position').count) / 3, 0);
  assert.ok(triangles < 2000, `four-chair overview has ${triangles} triangles`);
  for (const geometry of geometries) {
    assert.ok(geometry.boundingBox && geometry.boundingSphere);
    for (const attribute of Object.values(geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite));
  }
  const ray = new THREE.Raycaster(new THREE.Vector3(3, 4, 4), new THREE.Vector3(0, -1, 0));
  assert.ok(ray.intersectObject(scene, true).length, 'compact tables remain selectable through real geometry');
  scene = await h.render({ ...props, detail, occupiedSeats: 3, guestIndices: [2, 3, 4], appearance: { ...appearance } });
  assert.deepEqual(meshes(scene).slice(0, furniture.length).map(mesh => mesh.geometry), geometries);
  assert.equal(meshes(scene).length, furniture.length + 1, 'all seated guests require one additional draw');
  const guestGeometry = meshes(scene).at(-1).geometry;
  scene = await h.render({ ...props, detail, occupiedSeats: 1, guestIndices: [4] });
  assert.deepEqual(meshes(scene).slice(0, furniture.length).map(mesh => mesh.geometry), geometries);
  assert.notEqual(meshes(scene).at(-1).geometry, guestGeometry, 'actual occupancy changes still update the people');
  let released = 0;
  geometries.forEach(geometry => geometry.addEventListener('dispose', () => { released++; }));
  await h.render({ ...props, detail, appearance: { ...appearance, color: '#aa3300' } });
  assert.ok(released >= geometries.length, 'recolouring releases the old static buffers');
});

test('compact geometry preserves rectangular versus round footprints and never invents seated guests', () => {
  const material = new THREE.MeshBasicMaterial();
  try {
    for (const detail of ['medium', 'low']) for (const shape of ['rect', 'round']) {
      const appearance = { ...props.appearance, shape, seats: 0 };
      const parts = buildStudioCompactTableGeometry({ ...props, appearance, detail });
      try {
        const objects = parts.map(({ geometry }) => new THREE.Mesh(geometry, material));
        const corner = new THREE.Raycaster(new THREE.Vector3(.5, 2, .32), new THREE.Vector3(0, -1, 0));
        assert.equal(corner.intersectObjects(objects).length > 0, shape === 'rect', 'rounded tabletops do not become boxes');
        const center = new THREE.Raycaster(new THREE.Vector3(.2, 2, 0), new THREE.Vector3(0, -1, 0));
        assert.ok(Math.abs(center.intersectObjects(objects)[0].point.y - appearance.height) < 1e-6, 'authored tabletop height stays exact');
      } finally { parts.forEach(({ geometry }) => geometry.dispose()); }
    }
    const input = { ...props, detail: 'low', appearance: { ...appearance, seats: 4 } };
    const empty = buildStudioCompactGuestGeometry({ ...input, occupiedSeats: 0 });
    const seated = buildStudioCompactGuestGeometry({ ...input, occupiedSeats: 4 });
    const excessive = buildStudioCompactGuestGeometry({ ...input, occupiedSeats: 400 });
    try {
      assert.equal(empty.getAttribute('position').count, 0);
      assert.deepEqual(excessive.getAttribute('position').array, seated.getAttribute('position').array, 'occupancy clamps at the actual chair count');
      assert.ok(seated.boundingBox.min.y >= 0 && seated.boundingBox.max.y < 1.3, 'guest feet/head keep their real scale');
    } finally { empty.dispose(); seated.dispose(); excessive.dispose(); }
  } finally { material.dispose(); }
});

test('batches share one material per finish across tables and bake roughness/metalness per vertex', async t => {
  const h = await fixture(t, function TwoTables({ secondWidth = 1.2, ...p }) {
    return React.createElement(React.Fragment, null,
      React.createElement(StudioSeating, p),
      React.createElement('group', { position: [4, 0, 0] }, React.createElement(StudioSeating, { ...p, width: secondWidth, appearance: { ...p.appearance, color: '#224466' } })));
  });
  const scene = await h.render(props);
  const [first, second] = batches(scene);
  assert.ok(first && second, 'both tables baked');
  const materials = batch => batch.children.map(mesh => mesh.material);
  assert.deepEqual(new Set(materials(second)), new Set(materials(first)), 'a recoloured table borrows the same finishes');
  for (const mesh of meshes(first)) {
    const surface = mesh.geometry.getAttribute('studioSurface');
    assert.ok(surface && surface.count === mesh.geometry.getAttribute('position').count, 'every vertex carries roughness and metalness');
    assert.equal(mesh.material.customProgramCacheKey(), 'mawall-vertex-surface-v1');
  }
  const values = new Set(meshes(first).flatMap(mesh => Array.from(mesh.geometry.getAttribute('studioSurface').array)));
  assert.ok(values.size > 2, 'pieces with different roughness/metalness share a draw without losing their values');
  const keys = new Set(materials(first).map(material => material.userData.studioBatchKey));
  assert.equal(keys.size, first.children.length, 'one draw per remaining shader finish');
  let disposed = 0;
  materials(first).forEach(material => material.addEventListener('dispose', () => { disposed++; }));
  const rebaked = await h.render({ ...props, secondWidth: 1.8 });
  assert.equal(batches(rebaked)[0], first, 'the untouched table keeps its batch');
  assert.notEqual(batches(rebaked)[1], second, 'the edited table rebakes');
  assert.equal(disposed, 0, 'rebaking one table keeps the finishes the other still uses');
  await h.close();
  assert.equal(disposed, first.children.length, 'the last batch released disposes each shared finish once');
});
