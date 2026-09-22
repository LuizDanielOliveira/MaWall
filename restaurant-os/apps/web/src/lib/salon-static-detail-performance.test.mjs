import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/studio-wall-stiles.ts', import.meta.url);
const require = createRequire(sourceUrl);
const threeUrl = pathToFileURL(require.resolve('three').replace('/build/three.cjs', '/build/three.module.js')).href;
const { Mesh, MeshBasicMaterial, Raycaster, Vector3 } = await import(threeUrl);
const source = require('typescript').transpileModule(await readFile(sourceUrl, 'utf8'), {
  compilerOptions: { target: 9, module: 99 },
}).outputText.replace(/from ['"]([^'"]+)['"]/g, (_, specifier) =>
  `from ${JSON.stringify(specifier === 'three' ? threeUrl : pathToFileURL(require.resolve(specifier)).href)}`);
const { buildStudioWallStiles } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('a room wall keeps every narrow trim and the open gaps in one drawable geometry', () => {
  const geometry = buildStudioWallStiles(10);
  const material = new MeshBasicMaterial();
  const mesh = new Mesh(geometry, material);
  const hit = (x, y = .44) => new Raycaster(new Vector3(x, y, 1), new Vector3(0, 0, -1)).intersectObject(mesh, false);
  try {
    // Original trim: 27 mm wide, 720 mm tall, first center at 50 mm,
    // successive centers 470 mm apart. The last center is 9.92 m.
    assert.equal(geometry.index.count / 3, 22 * 12);
    assert.ok(hit(.05).length);
    assert.ok(hit(9.92).length);
    assert.equal(hit(.285).length, 0, 'batching does not fill the wall between details');
    assert.equal(hit(.05, .9).length, 0, 'trim does not grow vertically');
    assert.ok(Math.abs(geometry.boundingBox.min.x - .0365) < 1e-6);
    assert.ok(Math.abs(geometry.boundingBox.max.x - 9.9335) < 1e-5);
    assert.ok(Math.abs(geometry.boundingBox.min.y - .08) < 1e-6);
    assert.ok(Math.abs(geometry.boundingBox.max.y - .8) < 1e-6);
    assert.equal(geometry.getAttribute('uv').count, geometry.getAttribute('position').count);
    assert.equal(geometry.getAttribute('normal').count, geometry.getAttribute('position').count);
    assert.equal(geometry.groups.length, 0, 'no material groups reintroduce a draw per trim');
  } finally { geometry.dispose(); material.dispose(); }
});

test('large rooms retain the original trim limit and invalid lengths allocate no mesh data', () => {
  const large = buildStudioWallStiles(100);
  try {
    assert.equal(large.index.count / 3, 36 * 12);
    for (const attribute of Object.values(large.attributes)) assert.ok(attribute.array.every(Number.isFinite));
  } finally { large.dispose(); }
  for (const length of [0, -1, NaN, Infinity]) {
    const empty = buildStudioWallStiles(length);
    assert.equal(empty.getAttribute('position'), undefined);
    empty.dispose();
  }
});
