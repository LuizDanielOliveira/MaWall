import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/studio-equipment-geometry.ts', import.meta.url);
const require = createRequire(sourceUrl), ts = require('typescript');
const { Color, Mesh, MeshBasicMaterial, DoubleSide, Raycaster, Vector3 } = await import(pathToFileURL(require.resolve('three').replace('/build/three.cjs', '/build/three.module.js')).href);
function compile(source, imports = {}) {
  const output = ts.transpileModule(prepareStudioFixtureSource(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(output.replace(/from ['"]([^'"]+)['"]/g, (_, specifier) =>
    `from ${JSON.stringify(imports[specifier] ?? pathToFileURL(require.resolve(specifier).replace('/build/three.cjs', '/build/three.module.js')).href)}`)).toString('base64');
}
const subdivision = compile(await readFile(new URL('./subdivide-furniture-faces.ts', sourceUrl), 'utf8'));
// The geometry bakes roughness/metalness per vertex with the surface defaults.
const surfaceModules = Object.fromEntries(await Promise.all(['./studio-surface-finishes', './studio-vertex-surface'].map(async name =>
  [name, compile(await readFile(new URL(`${name}.ts`, sourceUrl), 'utf8'))])));
const source = (await readFile(sourceUrl, 'utf8')).split('export const StudioEquipment =')[0]
  .replace('return { parts, size: dimensions.toArray() as Vec3 };', 'return { parts, size: dimensions.toArray() as Vec3, origin: [center.x, bounds.min.y, center.z] };');
const { buildStudioEquipmentGeometry, STUDIO_EQUIPMENT_VARIANTS } = await import(compile(source, { './subdivide-furniture-faces': subdivision, ...surfaceModules }));
const make = variant => buildStudioEquipmentGeometry(variant, '#324037', '#d2c39e');
const dispose = model => model.parts.forEach(part => part.geometry.dispose());
function ray(model, rawX, rawY, side, opaqueOnly = true) {
  const meshes = model.parts.filter(({ finish }) => !opaqueOnly || !finish.transparent).map(({ geometry, finish }) => {
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide })); mesh.userData.finish = finish; return mesh;
  });
  try {
    return new Raycaster(new Vector3(rawX - model.origin[0], rawY - model.origin[1], side * 3), new Vector3(0, 0, -side))
      .intersectObjects(meshes, false).map(hit => {
        const finish = hit.object.userData.finish, colors = hit.object.geometry.getAttribute('color');
        // Every authored triangle has one tint, even when its mesh now holds
        // several colours. Inspect the intersected face, not the batch label.
        const color = colors ? `#${new Color(finish.color).multiply(new Color().fromBufferAttribute(colors, hit.face.a)).getHexString()}` : finish.color;
        return { finish: { ...finish, color }, z: hit.point.z + model.origin[2] };
      });
  } finally { meshes.forEach(mesh => mesh.material.dispose()); }
}

test('all detailed equipment stays finite, merged by finish and within a fixed rendering budget', () => {
  for (const variant of STUDIO_EQUIPMENT_VARIANTS) {
    const model = make(variant);
    try {
      assert.ok(model.parts.length <= 32, `${variant}: bounded material batches`);
      assert.equal(new Set(model.parts.map(part => JSON.stringify(part.finish))).size, model.parts.length, `${variant}: finishes merged`);
      assert.ok(model.parts.reduce((n, p) => n + p.geometry.attributes.position.count / 3, 0) <= 25000, `${variant}: triangle budget`);
      assert.ok(model.size.every(value => Number.isFinite(value) && value > 0));
      for (const { geometry } of model.parts) {
        for (const name of ['position', 'normal', 'uv']) assert.ok(geometry.getAttribute(name), `${variant}: ${name}`);
        for (const attribute of Object.values(geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite), `${variant}: finite vertex data`);
      }
    } finally { dispose(model); }
  }
});

test('diners have a true clear sightline above low splash edges in every hot kitchen', () => {
  for (const [variant, x] of [['kitchen-bistro', -.5], ['kitchen-industrial', -.65], ['kitchen-grill', -.18]]) {
    const model = make(variant);
    try {
      assert.equal(ray(model, x, 1.35, -1).length, 0, `${variant}: no wall blocks the cooking bay`);
      const low = ray(model, x, 1.08, -1);
      assert.ok(low.length > 0, `${variant}: low physical splash protection remains`);
      if (variant === 'kitchen-bistro') assert.equal(low[0].finish.surface, 'ceramic', 'rear tile faces remain ahead of the grout backing');
    } finally { dispose(model); }
  }
});

test('rear storage is an actual open recess with visible dishware instead of a painted rectangle', () => {
  for (const [variant, width, top] of [['kitchen-bistro', 2.8, .9], ['kitchen-industrial', 3.2, .9], ['kitchen-pizzeria', 2.7, .64], ['bar-cafe', 3.05, 1.035], ['bar-cocktail', 3.2, 1.035]]) {
    const model = make(variant);
    try {
      const span = (width - .1) / Math.max(3, Math.round(width / .7));
      const x = -width / 2 + .05 + span * .35;
      const hits = ray(model, x, top * .57 + .06, -1);
      assert.ok(hits.length, `${variant}: rear cubby contains geometry`);
      assert.equal(hits[0].finish.surface, 'ceramic', `${variant}: stored plates are visible before any cabinet back`);
    } finally { dispose(model); }
  }
});

test('oven windows reveal real trays and food in both range variants', () => {
  for (const [variant, x, width] of [['kitchen-bistro', -.5, .94], ['kitchen-industrial', -.65, .93]]) {
    const model = make(variant);
    try {
      const all = ray(model, x + width * .14, .383, 1, false);
      assert.ok(all[0].finish.transparent === true && all[0].finish.opacity < .5, `${variant}: first visible surface is a clear oven pane`);
      const opaque = ray(model, x + width * .14, .383, 1);
      assert.equal(opaque[0].finish.color, '#d7ae68', `${variant}: actual roast is visible through the pane`);
      assert.ok(opaque[0].z < all[0].z - .04, `${variant}: interior has real depth`);
    } finally { dispose(model); }
  }
});

test('sushi ingredients remain readable through glass from both customer and chef sides', () => {
  const model = make('kitchen-sushi');
  try {
    for (const side of [-1, 1]) {
      const all = ray(model, -.955, 1.151, side, false);
      assert.ok(all[0].finish.transparent === true && all[0].finish.opacity < .5, `side ${side}: real clear pane`);
      const opaque = ray(model, -.955, 1.151, side);
      assert.equal(opaque[0].finish.color, '#d69b7b', `side ${side}: sashimi has no blank opaque backing`);
    }
  } finally { dispose(model); }
});
