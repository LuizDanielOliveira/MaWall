import { BoxGeometry, BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Identical static wall trim keeps its original gaps, UVs and silhouette in
 * one draw. Both WebGL and the local SVG preview consume the same geometry. */
export function buildStudioWallStiles(length: number): BufferGeometry {
  const count = Number.isFinite(length) ? Math.min(36, Math.max(0, Math.ceil(length / .47))) : 0;
  if (!count) return new BufferGeometry();
  const pieces = Array.from({ length: count }, (_, index) => {
    const piece = new BoxGeometry(.027, .72, .026);
    piece.translate(.05 + index * .47, .44, .027);
    return piece;
  });
  try {
    const geometry = mergeGeometries(pieces, false);
    if (!geometry) throw new Error('STUDIO_WALL_STILES_MERGE_FAILED');
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  } finally {
    pieces.forEach(piece => piece.dispose());
  }
}
