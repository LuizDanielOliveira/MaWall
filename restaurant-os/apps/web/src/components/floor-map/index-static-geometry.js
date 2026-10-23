import { BufferAttribute } from 'three';

// Only for owned, immutable triangle geometry, before its first GPU upload.
// The caller must keep vertex-ID-dependent shaders and animated draw ranges out.
const STATIC_DRAW = 35044;
const ARRAY_TYPES = new Set([
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array,
  Int32Array, Uint32Array, Float32Array,
]);

function attributeCopy(attribute, array, count) {
  // Preserve normalized/gpuType, subclass flags, callbacks and other metadata
  // without invoking constructors that can coerce the array's component type.
  const descriptors = Object.getOwnPropertyDescriptors(attribute);
  descriptors.array = { ...descriptors.array, value: array };
  descriptors.count = { ...descriptors.count, value: count };
  descriptors.updateRanges = { ...descriptors.updateRanges, value: [] };
  return Object.create(Object.getPrototypeOf(attribute), descriptors);
}

/**
 * Compact exact duplicate vertices in a newly built Three BufferGeometry.
 * The geometry identity, primitive order, bounds, groups and drawRange survive.
 * Unsupported inputs or conversions without a byte saving are left untouched.
 * Optional stats describe logical buffer storage, not JS heap or GPU timings.
 */
export function indexGeometry(geometry, stats) {
  const attributes = Object.entries(geometry?.attributes || {});
  const vertexCount = geometry?.attributes?.position?.count || 0;
  const attributeBytes = attributes.reduce((sum, [, attribute]) => sum + (attribute?.array?.byteLength || 0), 0);
  const existingIndexBytes = geometry?.index?.array?.byteLength || 0;
  const report = {
    indexed: false,
    reason: "unsupported",
    verticesBefore: vertexCount,
    verticesAfter: vertexCount,
    attributeBytesBefore: attributeBytes,
    attributeBytesAfter: attributeBytes,
    indexBytes: existingIndexBytes,
    bytesBefore: attributeBytes + existingIndexBytes,
    bytesAfter: attributeBytes + existingIndexBytes,
  };
  const finish = (reason) => {
    report.reason = reason;
    if (stats) Object.assign(stats, report);
    return geometry;
  };
  if (!geometry?.isBufferGeometry || geometry.isInstancedBufferGeometry || geometry.index !== null
      || !Number.isSafeInteger(vertexCount) || vertexCount <= 0 || vertexCount % 3 !== 0
      || vertexCount > 0x3fffffff
      || geometry.drawRange?.start !== 0 || geometry.drawRange?.count !== Infinity
      || Object.keys(geometry.morphAttributes || {}).length !== 0) return finish("unsupported");

  const streams = [];
  for (const [name, attribute] of attributes) {
    const array = attribute?.array;
    if (!attribute?.isBufferAttribute || attribute.isInterleavedBufferAttribute || attribute.isInstancedBufferAttribute
        || !ARRAY_TYPES.has(array?.constructor) || !(array.buffer instanceof ArrayBuffer) || array.buffer.resizable
        || attribute.usage !== STATIC_DRAW || attribute.updateRanges?.length !== 0
        || !Number.isSafeInteger(attribute.itemSize) || attribute.itemSize <= 0
        || attribute.count !== vertexCount || array.length !== vertexCount * attribute.itemSize) return finish("unsupported");
    const strideBytes = array.BYTES_PER_ELEMENT * attribute.itemSize;
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    const words = strideBytes % 4 === 0 && array.byteOffset % 4 === 0
      ? new Uint32Array(array.buffer, array.byteOffset, array.byteLength / 4) : bytes;
    streams.push({ name, attribute, bytes, words, stride: strideBytes / words.BYTES_PER_ELEMENT, strideBytes });
  }

  // Open-addressed integer buckets avoid a string allocation for every vertex.
  // A bucket is only a candidate: every attribute's raw bits must also match.
  const bucketCount = 2 ** Math.ceil(Math.log2(vertexCount * 1.5));
  const buckets = new Uint32Array(bucketCount);
  const mask = bucketCount - 1;
  const indices = new Uint32Array(vertexCount);
  const originals = new Uint32Array(vertexCount);
  let uniqueCount = 0;
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    let hash = 2166136261;
    for (const { words, stride } of streams) {
      const offset = vertex * stride;
      for (let component = 0; component < stride; component++) hash = Math.imul(hash ^ words[offset + component], 16777619);
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x85ebca6b);
    hash ^= hash >>> 13;
    let bucket = hash & mask;
    while (buckets[bucket] !== 0) {
      const previous = buckets[bucket] - 1;
      let equal = true;
      for (const { words, stride } of streams) {
        const left = vertex * stride, right = previous * stride;
        for (let component = 0; component < stride; component++) {
          if (words[left + component] !== words[right + component]) { equal = false; break; }
        }
        if (!equal) break;
      }
      if (equal) { indices[vertex] = indices[previous]; break; }
      bucket = (bucket + 1) & mask;
    }
    if (buckets[bucket] === 0) {
      buckets[bucket] = vertex + 1;
      originals[uniqueCount] = vertex;
      indices[vertex] = uniqueCount++;
    }
  }

  // WebGL2 reserves 0xffff for primitive restart: its largest usable Uint16
  // element index is 65534, matching Three's own index-width selection.
  const IndexArray = uniqueCount <= 65535 ? Uint16Array : Uint32Array;
  const indexBytes = vertexCount * IndexArray.BYTES_PER_ELEMENT;
  const compactAttributeBytes = streams.reduce((sum, stream) => sum + uniqueCount * stream.strideBytes, 0);
  if (compactAttributeBytes + indexBytes >= attributeBytes) return finish("no-savings");

  const compactAttributes = streams.map(({ name, attribute, words, stride }) => {
    const array = new attribute.array.constructor(uniqueCount * attribute.itemSize);
    const destination = new words.constructor(array.buffer);
    // Raw byte copies preserve signed zero and NaN payloads as well as seams.
    for (let vertex = 0; vertex < uniqueCount; vertex++) {
      const source = originals[vertex] * stride, target = vertex * stride;
      for (let component = 0; component < stride; component++) destination[target + component] = words[source + component];
    }
    return [name, attributeCopy(attribute, array, uniqueCount)];
  });
  const index = new BufferAttribute(IndexArray === Uint32Array ? indices : new Uint16Array(indices), 1);
  if (!index?.isBufferAttribute || index.array?.constructor !== IndexArray || index.itemSize !== 1 || index.count !== vertexCount) return finish("unsupported");
  for (const [name, attribute] of compactAttributes) geometry.setAttribute(name, attribute);
  geometry.setIndex(index);
  Object.assign(report, {
    indexed: true,
    verticesAfter: uniqueCount,
    attributeBytesAfter: compactAttributeBytes,
    indexBytes,
    bytesAfter: compactAttributeBytes + indexBytes,
  });
  return finish("indexed");
}
