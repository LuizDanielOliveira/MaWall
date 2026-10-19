import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/studio-equipment-geometry.ts', import.meta.url);
const require = createRequire(sourceUrl), ts = require('typescript');
const { Box3, Color, Mesh, MeshBasicMaterial, Raycaster, Vector3 } = await import(pathToFileURL(require.resolve('three').replace('/build/three.cjs', '/build/three.module.js')).href);
function compile(source, imports = {}) {
  const output = ts.transpileModule(prepareStudioFixtureSource(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(output.replace(/from ['"]([^'"]+)['"]/g, (_, specifier) => {
    const target = imports[specifier] ?? pathToFileURL(require.resolve(specifier).replace('/build/three.cjs', '/build/three.module.js')).href;
    return `from ${JSON.stringify(target)}`;
  })).toString('base64');
}
const helperUrl = compile(await readFile(new URL('./subdivide-furniture-faces.ts', sourceUrl), 'utf8'));
// The geometry bakes roughness/metalness per vertex with the surface defaults.
const surfaceModules = Object.fromEntries(await Promise.all(['./studio-surface-finishes', './studio-vertex-surface'].map(async name =>
  [name, compile(await readFile(new URL(`${name}.ts`, sourceUrl), 'utf8'))])));
const source = (await readFile(sourceUrl, 'utf8')).split('export const StudioEquipment =')[0];
const { buildStudioEquipmentGeometry } = await import(compile(source, { './subdivide-furniture-faces': helperUrl, ...surfaceModules }));

function centroid(parts, color) {
  const wanted = new Color(color), bounds = new Box3(), point = new Vector3(), tint = new Color();
  for (const { geometry, finish } of parts) {
    const positions = geometry.getAttribute('position'), colors = geometry.getAttribute('color'), material = new Color(finish.color);
    for (let i = 0; i < positions.count; i++) {
      if (colors) tint.fromBufferAttribute(colors, i).multiply(material); else tint.copy(material);
      if (Math.abs(tint.r - wanted.r) < 1e-6 && Math.abs(tint.g - wanted.g) < 1e-6 && Math.abs(tint.b - wanted.b) < 1e-6) {
        bounds.expandByPoint(point.fromBufferAttribute(positions, i));
      }
    }
  }
  assert.ok(!bounds.isEmpty(), `Missing actual geometry for ${color}`);
  return { x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2,
    z: (bounds.min.z + bounds.max.z) / 2, bounds };
}
function world(point, scale, rotation) {
  const x = point.x * scale[0], z = point.z * scale[2];
  return { x: x * Math.cos(rotation) + z * Math.sin(rotation), y: point.y * scale[1], z: z * Math.cos(rotation) - x * Math.sin(rotation) };
}
function localZ(point, rotation) { return point.x * Math.sin(rotation) + point.z * Math.cos(rotation); }

for (const variant of ['cashier-classic', 'cashier-compact']) {
  test(`${variant}: physical screen and keyboard face the operator while card terminal stays with the customer`, () => {
    const model = buildStudioEquipmentGeometry(variant, '#324037', '#b19a65');
    try {
      const screen = centroid(model.parts, '#435c52'), keys = centroid(model.parts, '#67776a');
      const payment = centroid(model.parts, '#7e9c88'), printerLed = centroid(model.parts, '#96ae77');
      assert.ok(Math.abs(screen.x) < .002, 'screen centred on automatic employee');
      assert.ok(Math.abs(keys.x) < .002, 'keyboard centred on employee');
      assert.ok(keys.bounds.max.z < screen.bounds.min.z - .07, 'keys on employee side of display');
      assert.ok(screen.z < 0, 'display surface faces the operator at -Z');
      // Shoot through the real triangles from the employee's eyes. A reversed
      // monitor would expose its dark rear housing before any display pixels.
      const meshes = model.parts.map(({ geometry, finish }) => {
        const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: finish.color, vertexColors: geometry.hasAttribute('color') })); return mesh;
      });
      const ray = new Raycaster(new Vector3(screen.x, screen.y, -3), new Vector3(0, 0, 1));
      const first = ray.intersectObjects(meshes, false)[0];
      assert.ok(first, 'operator has direct view of monitor');
      const colors = first.object.geometry.getAttribute('color'), visibleColor = first.object.material.color.clone();
      if (colors) visibleColor.multiply(new Color().fromBufferAttribute(colors, first.face.a));
      assert.ok(['#435c52', '#7e9a80', '#b8a373', '#b7c7b1'].includes(`#${visibleColor.getHexString()}`), 'operator sees display instead of rear casing');
      meshes.forEach(mesh => mesh.material.dispose());
      assert.ok(payment.z > .07, 'card terminal stays on +Z customer side');
      assert.ok(printerLed.x > .2, 'receipt printer stays on right without blocking keyboard');
      assert.ok(keys.bounds.min.z > -model.size[2] / 2, 'keyboard remains on the worktop');
      for (const scale of [[1, 1, 1], [.65, .8, .7], [1.8, 1.3, 1.5]]) {
        for (const rotation of [0, Math.PI / 2, Math.PI, Math.PI * 1.5, .43]) {
          const worldScreen = world(screen, scale, rotation), worldKeys = world(keys, scale, rotation);
          const worldPayment = world(payment, scale, rotation);
          assert.ok(localZ(worldKeys, rotation) < localZ(worldScreen, rotation));
          assert.ok(localZ(worldScreen, rotation) < localZ(worldPayment, rotation));
        }
      }
      for (const { geometry } of model.parts) {
        assert.ok(geometry.getAttribute('uv'));
        for (const attribute of Object.values(geometry.attributes)) assert.ok([...attribute.array].every(Number.isFinite));
      }
    } finally { model.parts.forEach(part => part.geometry.dispose()); }
  });
}

test('host register remains readable from staff side and self-service screen remains customer-facing', () => {
  const host = buildStudioEquipmentGeometry('cashier-host', '#324037', '#b19a65');
  const kiosk = buildStudioEquipmentGeometry('cashier-selfservice', '#324037', '#b19a65');
  try {
    const register = centroid(host.parts, '#405744');
    assert.ok(register.z < 0, 'reservation book sits on host side');
    const screen = centroid(kiosk.parts, '#577366');
    assert.ok(screen.z > 0, 'unattended touch screen still faces customers');
  } finally { [...host.parts, ...kiosk.parts].forEach(part => part.geometry.dispose()); }
});
