import test from "node:test";
import assert from "node:assert/strict";
import { BufferAttribute, BoxGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { indexGeometry } from "../components/floor-map/index-static-geometry.js";

const BufferGeometry = Object.getPrototypeOf(BoxGeometry.prototype).constructor;
function geometry(position, extra = {}) {
  const result = new BufferGeometry();
  result.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  for (const [name, attribute] of Object.entries(extra)) result.setAttribute(name, attribute);
  return result;
}
function snapshot(result) {
  return Object.fromEntries(Object.entries(result.attributes).map(([name, attribute]) => [name, {
    bytes: new Uint8Array(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength).slice(),
    stride: attribute.itemSize * attribute.array.BYTES_PER_ELEMENT,
  }]));
}
function assertReconstruction(result, before) {
  assert.ok(result.index);
  for (const [name, { bytes, stride }] of Object.entries(before)) {
    const attribute = result.attributes[name];
    const after = new Uint8Array(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength);
    const reconstructed = new Uint8Array(bytes.length);
    for (let index = 0; index < result.index.count; index++) {
      const vertex = result.index.array[index];
      reconstructed.set(after.subarray(vertex * stride, (vertex + 1) * stride), index * stride);
    }
    assert.deepEqual(reconstructed, bytes, `${name} retains the original primitive order and raw bytes`);
  }
}

test("the merged studio box retains triangles, sharp normals, metadata and bounds", () => {
  const source = new BoxGeometry(2, 3, 4).toNonIndexed();
  source.deleteAttribute("uv");
  source.setAttribute("color", new BufferAttribute(new Float32Array(source.attributes.position.count * 3).fill(0.5), 3));
  const result = mergeGeometries([source]);
  result.computeBoundingBox();
  result.computeBoundingSphere();
  result.addGroup(0, 18, 2);
  result.addGroup(18, 18, 4);
  result.userData.owner = "Studio";
  const bounds = [result.boundingBox, result.boundingSphere], groups = result.groups, range = result.drawRange, userData = result.userData;
  const oldPosition = result.attributes.position;
  oldPosition.name = "original";
  oldPosition.gpuType = 1015;
  const uploaded = () => {};
  oldPosition.onUploadCallback = uploaded;
  const before = snapshot(result), stats = {};
  assert.equal(indexGeometry(result, stats), result);
  assert.equal(result.attributes.position.count, 24, "each box face keeps its own hard normal");
  assert.equal(result.index.count, 36);
  assert.ok(result.index.array instanceof Uint16Array);
  assert.deepEqual([result.boundingBox, result.boundingSphere], bounds);
  assert.equal(result.boundingBox, bounds[0]);
  assert.equal(result.boundingSphere, bounds[1]);
  assert.equal(result.groups, groups);
  assert.equal(result.drawRange, range);
  assert.equal(result.userData, userData);
  assert.equal(result.attributes.position.name, "original");
  assert.equal(result.attributes.position.gpuType, 1015);
  assert.equal(result.attributes.position.onUploadCallback, uploaded);
  assert.equal(oldPosition.count, 36, "source attributes are not mutated");
  assertReconstruction(result, before);
  assert.deepEqual(stats, {
    indexed: true, reason: "indexed", verticesBefore: 36, verticesAfter: 24,
    attributeBytesBefore: 1296, attributeBytesAfter: 864, indexBytes: 72,
    bytesBefore: 1296, bytesAfter: 936,
  });
});

test("coincident vertices with normal, color, UV, or integer differences stay separate", () => {
  const result = geometry(new Float32Array(36), {
    normal: new BufferAttribute(new Float32Array([0,1,0, 0,1,0, 0,-1,0, 0,-1,0, 0,1,0, 0,1,0, 0,1,0, 0,1,0, 0,1,0, 0,1,0, 0,1,0, 0,1,0]), 3),
    color: new BufferAttribute(new Uint8Array([255,0,0, 255,0,0, 255,0,0, 255,0,0, 0,255,0, 0,255,0, 255,0,0, 255,0,0, 255,0,0, 255,0,0, 255,0,0, 255,0,0]), 3, true),
    uv: new BufferAttribute(new Float32Array([0,0, 0,0, 0,0, 0,0, 0,0, 0,0, 1,0, 1,0, 0,0, 0,0, 0,0, 0,0]), 2),
    tag: new BufferAttribute(new Uint16Array([1,1,1,1,1,1,1,1,2,2,1,1]), 1),
  });
  const before = snapshot(result);
  indexGeometry(result);
  assert.equal(result.attributes.position.count, 5);
  assert.deepEqual([...result.index.array], [0,0,1,1,2,2,3,3,4,4,0,0]);
  assert.ok(result.attributes.color.array instanceof Uint8Array);
  assert.equal(result.attributes.color.normalized, true);
  assert.ok(result.attributes.tag.array instanceof Uint16Array);
  assertReconstruction(result, before);
});

test("raw float equality preserves signed zero, nearby values and distinct NaN payloads", () => {
  const bits = [0, 0x80000000, 0x3f800000, 0x3f800001, 0x7fc00001, 0x7fc00002];
  const words = new Uint32Array(bits.flatMap(value => [value, 0, 0, value, 0, 0, value, 0, 0]));
  const result = geometry([]);
  result.setAttribute("position", new BufferAttribute(new Float32Array(words.buffer), 3));
  const before = snapshot(result);
  indexGeometry(result);
  assert.equal(result.attributes.position.count, bits.length);
  assertReconstruction(result, before);
});

test("different vertices with the same complete hash are checked by raw equality", () => {
  const seed = 2166136261, multiplier = 16777619;
  const first = [0, 0, 0];
  const second = [1, (Math.imul(seed, multiplier) ^ Math.imul(seed ^ 1, multiplier)) >>> 0, 0];
  const hash = words => words.reduce((value, word) => Math.imul(value ^ word, multiplier), seed);
  assert.equal(hash(first), hash(second), "fixture deliberately collides before final mixing");
  const words = new Uint32Array([...first, ...second, ...first, ...second, ...first, ...second]);
  const result = geometry([]);
  result.setAttribute("position", new BufferAttribute(new Float32Array(words.buffer), 3));
  const before = snapshot(result);
  indexGeometry(result);
  assert.equal(result.attributes.position.count, 2);
  assert.deepEqual([...result.index.array], [0,1,0,1,0,1]);
  assertReconstruction(result, before);
});

test("subarray byte offsets and Float32 attribute subclasses do not coerce integer indices", () => {
  const PositionAttribute = new BoxGeometry().attributes.position.constructor;
  const backing = new Float32Array([999, 0,0,0, 1,0,0, 0,1,0, 0,0,0, 1,0,0, 0,1,0, 999]);
  const result = geometry([]);
  const position = new PositionAttribute([], 3);
  position.array = backing.subarray(1, 19);
  position.count = 6;
  result.setAttribute("position", position);
  const before = snapshot(result);
  indexGeometry(result);
  assert.equal(result.attributes.position.constructor, PositionAttribute);
  assert.ok(result.index.array instanceof Uint16Array);
  assert.equal(result.index.isBufferAttribute, true);
  assertReconstruction(result, before);
});

for (const uniqueCount of [65535, 65536]) {
  test(`index width handles ${uniqueCount} unique vertices without WebGL2 restart indices`, () => {
    const positions = new Float32Array(uniqueCount * 9);
    for (let vertex = 0; vertex < uniqueCount; vertex++) {
      for (let copy = 0; copy < 3; copy++) positions[(vertex * 3 + copy) * 3] = vertex;
    }
    const result = geometry(positions), before = snapshot(result);
    indexGeometry(result);
    assert.equal(result.attributes.position.count, uniqueCount);
    assert.ok(result.index.array instanceof (uniqueCount === 65535 ? Uint16Array : Uint32Array));
    assert.equal(result.index.array.at(-1), uniqueCount - 1);
    assertReconstruction(result, before);
  });
}

test("unsupported, dynamic and already indexed inputs pass through without mutation", () => {
  const changes = [
    result => { result.setIndex([0,1,2,0,1,2]); },
    result => { result.drawRange.count = 3; },
    result => { result.drawRange.count = 6; },
    result => { result.drawRange.start = 3; },
    result => { result.morphAttributes.position = [result.attributes.position]; },
    result => { result.attributes.position.isInterleavedBufferAttribute = true; },
    result => { result.attributes.position.isInstancedBufferAttribute = true; },
    result => { result.isInstancedBufferGeometry = true; },
    result => { result.attributes.position.usage = 35048; },
    result => { result.attributes.position.addUpdateRange(0, 3); },
    result => { result.setAttribute("mismatch", new BufferAttribute(new Float32Array(3), 3)); },
    result => { result.setAttribute("unsupported", new BufferAttribute(new Float64Array(18), 3)); },
    result => { result.deleteAttribute("position"); },
  ];
  for (const change of changes) {
    const result = geometry([0,0,0, 1,0,0, 0,1,0, 0,0,0, 1,0,0, 0,1,0]);
    change(result);
    const attributes = Object.entries(result.attributes), index = result.index, stats = {};
    assert.equal(indexGeometry(result, stats), result);
    assert.deepEqual(Object.entries(result.attributes), attributes);
    for (const [name, attribute] of attributes) assert.equal(result.attributes[name], attribute);
    assert.equal(result.index, index);
    assert.equal(stats.indexed, false);
    assert.equal(stats.reason, "unsupported");
  }
  assert.equal(indexGeometry(null), null);
  const empty = new BufferGeometry();
  assert.equal(indexGeometry(empty), empty);
});

test("no byte savings leaves the original attribute and index references intact", () => {
  const result = geometry([0,0,0, 1,0,0, 0,1,0]);
  const position = result.attributes.position, stats = {};
  indexGeometry(result, stats);
  assert.equal(result.attributes.position, position);
  assert.equal(result.index, null);
  assert.equal(stats.reason, "no-savings");
  assert.equal(stats.bytesAfter, stats.bytesBefore);
});
