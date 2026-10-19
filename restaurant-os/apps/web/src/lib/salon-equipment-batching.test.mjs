import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const sourceUrl = new URL('../components/floor-map/studio-equipment-geometry.ts', import.meta.url);
const require = createRequire(sourceUrl), ts = require('typescript');
const { Box3, BoxGeometry, Color, Vector3 } = await import(pathToFileURL(require.resolve('three').replace('/build/three.cjs', '/build/three.module.js')).href);
function compile(source, imports = {}) {
  const output = ts.transpileModule(prepareStudioFixtureSource(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(output.replace(/from ['"]([^'"]+)['"]/g, (_, specifier) =>
    `from ${JSON.stringify(imports[specifier] ?? pathToFileURL(require.resolve(specifier).replace('/build/three.cjs', '/build/three.module.js')).href)}`)).toString('base64');
}
const subdivision = compile(await readFile(new URL('./subdivide-furniture-faces.ts', sourceUrl), 'utf8'));
// The geometry bakes roughness/metalness per vertex with the surface defaults.
const surfaceModules = Object.fromEntries(await Promise.all(['./studio-surface-finishes', './studio-vertex-surface'].map(async name =>
  [name, compile(await readFile(new URL(`${name}.ts`, sourceUrl), 'utf8'))])));
// Expose the assembly only in this fixture, so the authored pieces can be
// recorded before batching without introducing a production test API.
const source = await readFile(sourceUrl, 'utf8');
const { Assembly, buildStudioEquipmentGeometry, STUDIO_EQUIPMENT_VARIANTS } = await import(compile(`${source}\nexport { Assembly };`, { './subdivide-furniture-faces': subdivision, ...surfaceModules }));
const dispose = parts => parts.forEach(({ geometry }) => geometry.dispose());
const { STUDIO_SURFACE_FINISHES } = await import(surfaceModules['./studio-surface-finishes']);
// Colour, roughness and metalness are per-vertex data; everything else is shader state.
const PER_VERTEX = new Set(['color', 'roughness', 'metalness']);
const shaderKey = finish => JSON.stringify(Object.entries(finish).filter(([key]) => !PER_VERTEX.has(key)).sort(([a], [b]) => a.localeCompare(b)));
// What the material would have used for this piece: its own value, its surface family's, Three's default.
const effective = (finish, name, fallback) => finish[name] ?? STUDIO_SURFACE_FINISHES[finish.surface ?? 'paint'][name] ?? fallback;

function triangleMultiset(parts) {
  const result = new Map();
  for (const { geometry, finish } of parts) {
    const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv'), color = geometry.getAttribute('color'), index = geometry.getIndex();
    const surface = geometry.getAttribute('studioSurface');
    const roughness = Math.fround(effective(finish, 'roughness', 1)), metalness = Math.fround(effective(finish, 'metalness', 0));
    const tint = new Color(finish.color), count = index?.count ?? position.count, shader = shaderKey(finish);
    assert.equal(count % 3, 0);
    for (let triangle = 0; triangle < count; triangle += 3) {
      const vertices = [];
      for (let corner = 0; corner < 3; corner++) {
        const i = index ? index.getX(triangle + corner) : triangle + corner;
        vertices.push(position.getX(i), position.getY(i), position.getZ(i), normal.getX(i), normal.getY(i), normal.getZ(i), uv.getX(i), uv.getY(i),
          Math.fround(tint.r * (color?.getX(i) ?? 1)), Math.fround(tint.g * (color?.getY(i) ?? 1)), Math.fround(tint.b * (color?.getZ(i) ?? 1)),
          surface ? surface.getX(i) : roughness, surface ? surface.getY(i) : metalness);
      }
      assert.ok(vertices.every(Number.isFinite), 'finite position, normal, UV and linear colour data');
      // Preserve vertex order too: a reversed triangle must not pass parity.
      const key = `${shader}|${vertices.join(',')}`;
      result.set(key, (result.get(key) ?? 0) + 1);
    }
  }
  return result;
}

function recordAuthoredModel(variant, color, accent) {
  const authored = [], add = Assembly.prototype.add;
  Assembly.prototype.add = function (geometry, at, finish, rotation) {
    const copy = geometry.clone();
    if (rotation) { copy.rotateX(rotation[0]); copy.rotateY(rotation[1]); copy.rotateZ(rotation[2]); }
    copy.translate(...at); copy.computeBoundingBox();
    authored.push({ geometry: copy, finish: { ...finish } });
    return add.call(this, geometry, at, finish, rotation);
  };
  let model;
  try { model = buildStudioEquipmentGeometry(variant, color, accent); }
  catch (error) { dispose(authored); throw error; }
  finally { Assembly.prototype.add = add; }
  const bounds = new Box3();
  for (const { geometry } of authored) bounds.union(geometry.boundingBox);
  const center = bounds.getCenter(new Vector3()), size = bounds.getSize(new Vector3()).toArray();
  for (const { geometry } of authored) {
    geometry.translate(-center.x, -bounds.min.y, -center.z);
    geometry.computeBoundingBox();
  }
  return { model, authored, size };
}

test('all 14 variants preserve every authored triangle, linear face colour, UV, normal, winding and bounds', () => {
  assert.equal(STUDIO_EQUIPMENT_VARIANTS.size, 14);
  let oldBatches = 0, newBatches = 0;
  for (const variant of STUDIO_EQUIPMENT_VARIANTS) {
    const { model, authored, size } = recordAuthoredModel(variant, '#324037', '#d2c39e');
    try {
      assert.deepEqual(model.size, size, `${variant}: editable footprint`);
      assert.deepEqual(triangleMultiset(model.parts), triangleMultiset(authored), `${variant}: complete visible geometry/material parity`);
      const expectedBounds = new Box3(), actualBounds = new Box3();
      authored.forEach(({ geometry }) => expectedBounds.union(geometry.boundingBox));
      model.parts.forEach(({ geometry }) => actualBounds.union(geometry.boundingBox));
      assert.ok(actualBounds.equals(expectedBounds), `${variant}: normalized bounds`);
      const previous = new Set(authored.map(({ finish }) => JSON.stringify(finish))).size;
      assert.ok(model.parts.length <= previous, `${variant}: no additional batches`);
      oldBatches += previous; newBatches += model.parts.length;
      // Transparent geometry keeps the former grouping and material colour.
      const transparentKeys = new Set(authored.filter(({ finish }) => finish.transparent).map(({ finish }) => JSON.stringify(finish)));
      const transparent = model.parts.filter(({ finish }) => finish.transparent);
      assert.deepEqual(new Set(transparent.map(({ finish }) => JSON.stringify(finish))), transparentKeys);
      assert.equal(transparent.length, transparentKeys.size);
      for (const { geometry, finish } of model.parts) {
        const count = geometry.getAttribute('position').count;
        for (const attribute of Object.values(geometry.attributes)) assert.equal(attribute.count, count, `${variant}: aligned attributes`);
        assert.equal(geometry.hasAttribute('color'), !Boolean(finish.transparent));
        assert.equal(geometry.hasAttribute('studioSurface'), !Boolean(finish.transparent));
        if (!finish.transparent) assert.ok(!('roughness' in finish) && !('metalness' in finish), `${variant}: baked finishes carry no uniform roughness/metalness`);
        if (!finish.transparent) assert.equal(finish.color, '#ffffff');
      }
    } finally { dispose(model.parts); dispose(authored); }
  }
  assert.ok(newBatches <= oldBatches * .8, `actual material batches decrease: ${oldBatches} -> ${newBatches}`);
});

test('opaque batching merges colour, roughness and metalness differences only, and preserves source ownership', () => {
  const assembly = new Assembly(), sources = [], disposal = new Map();
  const common = Object.freeze({ surface: 'paint', color: '#804020', roughness: .4, metalness: .1 });
  for (const [i, finish] of [common, { metalness: .1, roughness: .4, color: '#2070c0', surface: 'paint' },
    { ...common, roughness: .5 }, { ...common, metalness: .2 }, { ...common, surface: 'wood' },
    { ...common, clearcoat: .3 }, { ...common, envMapIntensity: 1.4 }].entries()) {
    const geometry = new BoxGeometry(.1, .2, .3);
    sources.push(geometry); disposal.set(geometry, 0);
    geometry.addEventListener('dispose', () => disposal.set(geometry, disposal.get(geometry) + 1));
    assembly.add(geometry, [i * .2, 0, 0], finish);
  }
  const parts = assembly.finish();
  try {
    assert.equal(parts.length, 4, 'colour, roughness and metalness variants share a draw; surface, clearcoat and envMap do not');
    assert.equal(parts[0].geometry.getAttribute('position').count, 144, 'four complete boxes');
    const surface = parts[0].geometry.getAttribute('studioSurface');
    for (const [box, roughness, metalness] of [[0, .4, .1], [1, .4, .1], [2, .5, .1], [3, .4, .2]]) {
      assert.equal(surface.getX(box * 36), Math.fround(roughness), `box ${box} keeps its roughness`);
      assert.equal(surface.getY(box * 36 + 35), Math.fround(metalness), `box ${box} keeps its metalness`);
    }
    const wood = parts.find(({ finish }) => finish.surface === 'wood').geometry.getAttribute('studioSurface');
    assert.equal(wood.getX(0), Math.fround(.4), 'an explicit value wins over the surface default');
    const colors = parts[0].geometry.getAttribute('color');
    const first = new Color(common.color), second = new Color('#2070c0');
    assert.equal(colors.getX(0), Math.fround(first.r));
    assert.equal(colors.getY(0), Math.fround(first.g));
    assert.equal(colors.getZ(0), Math.fround(first.b));
    assert.equal(colors.getX(36), Math.fround(second.r));
    assert.equal(colors.getY(36), Math.fround(second.g));
    assert.equal(colors.getZ(36), Math.fround(second.b));
    assert.notEqual(colors.getX(0), 128 / 255, 'material sRGB colour is converted to linear');
    for (const geometry of sources) assert.equal(disposal.get(geometry), 1, 'indexed source is disposed exactly once');
    for (const { geometry } of parts) assert.ok(!sources.includes(geometry), 'the returned geometry owns its buffers');
    assert.equal(common.color, '#804020', 'authored material remains unchanged');
  } finally { dispose(parts); }
});

test('transparent batches with equal bounds keep distinct authored colours and opacity', () => {
  const assembly = new Assembly();
  const finishes = [
    { surface: 'glass', color: '#759cad', transparent: true, opacity: .28, roughness: .055 },
    { surface: 'glass', color: '#cfbd91', transparent: true, opacity: .28, roughness: .055 },
    { surface: 'glass', color: '#759cad', transparent: true, opacity: .45, roughness: .055 },
  ];
  for (const finish of finishes) assembly.add(new BoxGeometry(.4, .2, .01), [0, 0, 0], Object.freeze(finish));
  const parts = assembly.finish();
  try {
    assert.equal(parts.length, 3);
    assert.deepEqual(parts.map(({ finish }) => finish), finishes);
    assert.ok(parts.every(({ geometry }) => !geometry.hasAttribute('color')));
    assert.ok(parts.every(({ geometry }) => geometry.boundingBox.equals(parts[0].geometry.boundingBox)));
  } finally { dispose(parts); }
});

test('recolouring rebuilds the authored tints without changing geometry or finish settings', () => {
  const before = recordAuthoredModel('bar-cocktail', '#324037', '#d2c39e');
  const after = recordAuthoredModel('bar-cocktail', '#a82255', '#52b8cf');
  try {
    assert.deepEqual(after.model.size, before.model.size);
    assert.equal(after.model.parts.length, before.model.parts.length);
    assert.deepEqual(triangleMultiset(after.model.parts), triangleMultiset(after.authored));
    assert.notDeepEqual(triangleMultiset(after.model.parts), triangleMultiset(before.model.parts));
    for (let i = 0; i < before.model.parts.length; i++) {
      const previous = before.model.parts[i], next = after.model.parts[i];
      assert.deepEqual(next.finish, previous.finish);
      for (const name of ['position', 'normal', 'uv']) assert.deepEqual(next.geometry.getAttribute(name).array, previous.geometry.getAttribute(name).array);
    }
  } finally { dispose(before.model.parts); dispose(before.authored); dispose(after.model.parts); dispose(after.authored); }
});

test('equipment renders baked colours, preserves transparent/shadow flags and disposes its owned batches', async () => {
  const effects = [], models = [];
  let software = false;
  const { StudioEquipment } = await loadCompiledFixture(new URL('./StudioEquipment.tsx', sourceUrl), { overrides: {
    react: { memo: component => component, useMemo: factory => factory(), useEffect: callback => effects.push(callback) },
    '@react-three/fiber': { useThree: selector => selector({ gl: { software } }) },
    './studio-renderer-kind': { isStudioSVGRenderer: gl => gl.software },
    './StudioSurfaceMaterial': { StudioSurfaceMaterial: () => null },
    './studio-equipment-geometry': { buildStudioEquipmentGeometry: (...args) => {
      const model = buildStudioEquipmentGeometry(...args); models.push(model); return model;
    } },
  } });
  const appearance = { variant: 'kitchen-industrial', color: '#324037', accent: '#d2c39e', material: 'paint', height: 1.8 };
  try {
    for (const mode of [false, true]) {
      software = mode;
      const tree = StudioEquipment({ appearance, width: 3.2, depth: 1.1 });
      const model = models.at(-1), meshes = tree.props.children.filter(Boolean);
      assert.equal(meshes.length, model.parts.filter(({ finish }) => !mode || !finish.transparent).length);
      for (const mesh of meshes) {
        const material = mesh.props.children.props;
        assert.equal(material.vertexColors, !Boolean(material.transparent));
        assert.equal(mesh.props.castShadow, !Boolean(material.transparent));
        assert.equal(mesh.props.receiveShadow, true);
        const part = model.parts.find(({ geometry }) => geometry === mesh.props.geometry);
        assert.equal(material.color, part.finish.color);
        if (!material.transparent) assert.equal(material.color, '#ffffff');
        assert.equal(typeof material.onBeforeCompile === 'function', !material.transparent, 'only baked parts read the per-vertex surface');
        if (!material.transparent) assert.equal(material.customProgramCacheKey(), 'mawall-vertex-surface-v1', 'hooked programs are never shared with plain ones');
      }
      const disposals = new Map(model.parts.map(({ geometry }) => [geometry, 0]));
      for (const { geometry } of model.parts) geometry.addEventListener('dispose', () => disposals.set(geometry, disposals.get(geometry) + 1));
      const cleanup = effects.shift()(); cleanup();
      assert.ok([...disposals.values()].every(count => count === 1));
      models.pop();
    }
  } finally { models.forEach(({ parts }) => dispose(parts)); }
});
