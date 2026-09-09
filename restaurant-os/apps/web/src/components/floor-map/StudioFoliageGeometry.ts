import studioMaterialTokens from './studio-materials/foliage-geometry.json';
import {
  BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Quaternion, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type V3 = [number, number, number];
type LeafOptions = { arch?: number; fold?: number; twist?: number; segments?: number; vein?: boolean; slender?: boolean };

/** Curved botanical leaf: tapered blade, central rib, cupped edges and a gentle twist.
 * UVs run across / along the blade so the WebGL finish can add fine leaf veining.
 * The broad silhouette and vertex shading also survive the SVG compatibility renderer. */
export function createStudioLeafGeometry(origin: V3, tip: V3, halfWidth: number, color: string, options: LeafOptions = {}) {
  const start = new Vector3(...origin), end = new Vector3(...tip), axis = end.clone().sub(start);
  const length = axis.length(), direction = axis.clone().normalize();
  const lateral = new Vector3(direction.z, 0, -direction.x).normalize();
  if (lateral.lengthSq() < .0001) lateral.set(1, 0, 0);
  const up = new Vector3().crossVectors(direction, lateral).normalize();
  if (up.y < 0) up.negate();
  const segments = options.segments ?? 5;
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  const base = new Color(color), point = new Vector3();
  for (let row = 0; row <= segments; row++) {
    const t = row / segments, envelope = Math.pow(Math.sin(Math.PI * t), options.slender ? 1.04 : .7);
    const center = start.clone().addScaledVector(axis, t).addScaledVector(up, Math.sin(Math.PI * t) * (options.arch ?? length * .17));
    const side = lateral.clone().applyAxisAngle(direction, (options.twist ?? .17) * (t - .3));
    for (let column = 0; column < 3; column++) {
      const across = column - 1;
      point.copy(center).addScaledVector(side, across * halfWidth * envelope * (across < 0 ? .94 : 1));
      point.addScaledVector(up, -Math.abs(across) * (options.fold ?? halfWidth * .23) * envelope);
      positions.push(point.x, point.y, point.z);
      uvs.push(column / 2, t);
      const shade = .91 + t * .055 + (column === 1 ? .044 : column === 0 ? -.008 : .010);
      const c = base.clone().multiplyScalar(shade);
      colors.push(c.r, c.g, c.b);
    }
  }
  for (let row = 0; row < segments; row++) {
    for (let column = 0; column < 2; column++) {
      const a = row * 3 + column, b = a + 3;
      if (row > 0) indices.push(a, b, a + 1);
      if (row < segments - 1) indices.push(a + 1, b, b + 1);
    }
  }
  // A narrow raised midrib makes larger leaves legible without a separate draw call.
  if (options.vein) {
    const startIndex = positions.length / 3, veinColor = base.clone().lerp(new Color(studioMaterialTokens.veinColor), .28);
    for (let row = 0; row <= segments; row++) {
      const t = row / segments, envelope = Math.sin(Math.PI * t);
      const center = start.clone().addScaledVector(axis, t).addScaledVector(up, envelope * (options.arch ?? length * .17) + .0006);
      for (const side of [-1, 1]) {
        point.copy(center).addScaledVector(lateral, side * halfWidth * .012 * envelope);
        positions.push(point.x, point.y, point.z); uvs.push(.5, t);
        colors.push(veinColor.r, veinColor.g, veinColor.b);
      }
    }
    for (let row = 0; row < segments; row++) {
      const a = startIndex + row * 2;
      if (row > 0) indices.push(a, a + 2, a + 1);
      if (row < segments - 1) indices.push(a + 1, a + 2, a + 3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

function coloredStem(from: V3, to: V3, radius: number, color: Color) {
  const start = new Vector3(...from), end = new Vector3(...to), direction = end.clone().sub(start);
  const source = new CylinderGeometry(radius * .65, radius, direction.length(), 3, 1, true);
  const geometry = source.toNonIndexed(); source.dispose();
  geometry.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize()));
  geometry.translate((start.x + end.x) / 2, (start.y + end.y) / 2, (start.z + end.z) / 2);
  const colors = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([color.r, color.g, color.b], i);
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}

/** One lush, asymmetrical clump, built from 20 curved blades and their petioles. */
export function buildStudioFoliageGeometry(width: number, height: number, color: string, seed: number) {
  const parts: BufferGeometry[] = [], base = new Color(color), stem = base.clone().multiplyScalar(.77);
  for (let leaf = 0; leaf < 20; leaf++) {
    const angle = leaf * 2.39996 + seed, tier = leaf % 5;
    const reach = width * (.47 - tier * .031), top = height * (.43 + tier * .11 + Math.sin(leaf * 1.61 + seed) * .075);
    const root: V3 = [Math.cos(angle + .7) * width * .028, height * .015, Math.sin(angle + .7) * width * .028];
    const petiole: V3 = [Math.cos(angle) * reach * .24, top * .64, Math.sin(angle) * reach * .24];
    const tip: V3 = [Math.cos(angle) * reach, top * (.66 + tier * .044), Math.sin(angle) * reach];
    parts.push(coloredStem(root, petiole, Math.min(width * .008, .005), stem));
    const leafColor = base.clone().multiplyScalar(.83 + leaf % 4 * .085).getStyle();
    const geometry = createStudioLeafGeometry(petiole, tip, width * (.069 + tier * .007), leafColor, {
      arch: height * (.10 + tier * .008), fold: width * .026,
      twist: Math.sin(leaf * 1.71 + seed) * .48, vein: leaf % 3 === 0, segments: 7,
    });
    const flat = geometry.toNonIndexed(); geometry.dispose(); parts.push(flat);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  if (!merged) throw new Error('Foliage geometry could not be assembled.');
  merged.computeBoundingBox();
  const bounds = merged.boundingBox!;
  const reach = Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x), Math.abs(bounds.min.z), Math.abs(bounds.max.z));
  merged.scale(Math.min(1, width / (reach * 2)), height / Math.max(.001, bounds.max.y), Math.min(1, width / (reach * 2)));
  merged.computeBoundingBox(); merged.computeBoundingSphere();
  return merged;
}
