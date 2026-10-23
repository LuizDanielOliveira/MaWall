import type { BufferGeometry } from 'three';

export type GeometryIndexStats = {
  indexed: boolean;
  reason: 'unsupported' | 'no-savings' | 'indexed';
  verticesBefore: number;
  verticesAfter: number;
  attributeBytesBefore: number;
  attributeBytesAfter: number;
  indexBytes: number;
  bytesBefore: number;
  bytesAfter: number;
};

/** Exact raw-attribute deduplication for owned static triangles before GPU upload. */
export function indexGeometry<T extends BufferGeometry>(geometry: T, stats?: Partial<GeometryIndexStats>): T;
