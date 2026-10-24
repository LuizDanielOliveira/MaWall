import studioMaterialTokens from './studio-materials/seating-batch.json';
import { BufferGeometry, Color, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STUDIO_SURFACE_ATTRIBUTE as SURFACE_ATTRIBUTE, studioVertexSurface, studioVertexSurfaceKey } from './studio-vertex-surface';
import { indexGeometry } from './index-static-geometry';

// Roughness and metalness are absent on purpose: like colour, they are baked
// per vertex (see `studio-vertex-surface.ts`). A bistro table with its chairs used to
// split into ~21 draws that differed only in those two numbers.
const SURFACE_PROPERTIES = [
  'type', 'side', 'opacity', 'transparent', 'flatShading',
  'emissive', 'emissiveIntensity', 'depthWrite', 'depthTest', 'alphaTest', 'alphaHash',
  'forceSinglePass', 'normalMapType', 'normalScale', 'bumpScale', 'envMapIntensity',
  'envMapRotation', 'aoMapIntensity', 'lightMapIntensity', 'displacementScale', 'displacementBias',
  'clearcoat', 'clearcoatRoughness', 'clearcoatNormalScale', 'sheen', 'sheenColor', 'sheenRoughness',
  'anisotropy', 'anisotropyRotation', 'ior', 'reflectivity', 'iridescence', 'iridescenceIOR',
  'iridescenceThicknessRange', 'specularIntensity', 'specularColor', 'transmission', 'thickness',
  'attenuationDistance', 'attenuationColor', 'dispersion',
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'alphaMap', 'aoMap', 'lightMap',
  'emissiveMap', 'envMap', 'displacementMap', 'clearcoatMap', 'clearcoatRoughnessMap',
  'clearcoatNormalMap', 'sheenColorMap', 'sheenRoughnessMap', 'anisotropyMap',
  'iridescenceMap', 'iridescenceThicknessMap', 'specularIntensityMap', 'specularColorMap',
  'transmissionMap', 'thicknessMap',
] as const;

/** Colour, roughness and metalness are baked into vertices; all other shader inputs must match. */
function surfaceKey(material: MeshStandardMaterial): string {
  const values = material as unknown as Record<string, unknown>;
  return JSON.stringify(SURFACE_PROPERTIES.map(name => {
    const value = values[name];
    if (value instanceof Color) return value.getHex();
    if (value && typeof value === 'object') {
      if ('isTexture' in value && 'uuid' in value) return value.uuid;
      if ('toArray' in value && typeof value.toArray === 'function') return value.toArray();
    }
    return value;
  }).concat(material.customProgramCacheKey()));
}

/**
 * ONE MATERIAL PER FINISH IN THE WHOLE ROOM. Colour is baked into vertices, so
 * two batches with the same key draw identically with the same material.
 * Cloning one per chair or table left ~200 copies of a dozen finishes in the
 * showroom: Three refreshes every uniform whenever consecutive draws change
 * material, and links/validates each copy on first use. Batches only borrow
 * the shared instance; the last one released disposes it.
 */
const sharedMaterials = new Map<string, { material: MeshStandardMaterial; users: number }>();

function borrowMaterial(key: string, source: MeshStandardMaterial): MeshStandardMaterial {
  const entry = sharedMaterials.get(key);
  if (entry) { entry.users++; return entry.material; }
  const clone = source.clone(); clone.color.set(studioMaterialTokens.vertexColorBase); clone.vertexColors = true;
  // Material.clone shares maps, but not shader hooks; none of the authoring
  // materials has one. Texture lifetime belongs to the studio surface
  // provider, never a batch.
  clone.onBeforeCompile = studioVertexSurface;
  clone.customProgramCacheKey = studioVertexSurfaceKey;
  clone.userData.studioBatchKey = key;
  sharedMaterials.set(key, { material: clone, users: 1 });
  return clone;
}

function releaseMaterial(material: MeshStandardMaterial) {
  const key = material.userData.studioBatchKey as string | undefined;
  const entry = key === undefined ? undefined : sharedMaterials.get(key);
  if (!entry || entry.material !== material) { material.dispose(); return; }
  if (--entry.users > 0) return;
  sharedMaterials.delete(key!);
  material.dispose();
}

/** Live shared batch materials; diagnostics and tests only. */
export function sharedSeatingMaterialCount(): number {
  return sharedMaterials.size;
}

/**
 * Bake a static procedural subtree once per edit. Different colours become
 * vertex colours; physically different finishes keep their own material.
 * Source meshes remain owned by React and are never mutated or disposed here.
 */
export function batchSeatingGeometry(source: Group): Group {
  source.updateWorldMatrix(true, true);
  const inverse = new Matrix4().copy(source.matrixWorld).invert();
  const buckets = new Map<string, { key: string; source: MeshStandardMaterial; geometries: BufferGeometry[] }>();
  source.traverse(object => {
    if (!(object instanceof Mesh) || !(object.material instanceof MeshStandardMaterial)) return;
    const material = object.material;
    const key = surfaceKey(material);
    let bucket = buckets.get(key);
    if (!bucket) { bucket = { key, source: material, geometries: [] }; buckets.set(key, bucket); }
    const geometry = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone();
    geometry.applyMatrix4(new Matrix4().multiplyMatrices(inverse, object.matrixWorld));
    if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
    const count = geometry.getAttribute('position').count, original = geometry.getAttribute('color');
    const values = new Float32Array(count * 3), tint = new Color();
    for (let i = 0; i < count; i++) {
      tint.copy(material.color);
      if (material.vertexColors && original) {
        tint.r *= original.getX(i); tint.g *= original.getY(i); tint.b *= original.getZ(i);
      }
      values[i * 3] = tint.r; values[i * 3 + 1] = tint.g; values[i * 3 + 2] = tint.b;
    }
    geometry.setAttribute('color', new Float32BufferAttribute(values, 3));
    const surface = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) { surface[i * 2] = material.roughness; surface[i * 2 + 1] = material.metalness; }
    geometry.setAttribute(SURFACE_ATTRIBUTE, new Float32BufferAttribute(surface, 2));
    // Primitive UVs keep grain, weave and surface relief aligned after baking.
    // Untextured handmade details need an attribute too for compatible merging.
    if (!geometry.hasAttribute('uv')) geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(count * 2), 2));
    for (const name of Object.keys(geometry.attributes)) if (!['position', 'normal', 'color', 'uv', SURFACE_ATTRIBUTE].includes(name)) geometry.deleteAttribute(name);
    geometry.clearGroups();
    bucket.geometries.push(geometry);
  });
  const result = new Group(); result.name = 'mawall-seating-batched';
  for (const { key, source: finish, geometries } of buckets.values()) {
    const geometry = mergeGeometries(geometries, false);
    for (const part of geometries) part.dispose();
    if (!geometry) continue;
    // The authoring merge expands every triangle. Share only vertices whose
    // complete attributes match bit for bit, including UV seams and finishes.
    // Triangle order, surface detail and picking remain unchanged.
    indexGeometry(geometry);
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, borrowMaterial(key, finish)); mesh.castShadow = true; mesh.receiveShadow = true;
    result.add(mesh);
  }
  return result;
}

export function disposeSeatingBatch(group: Group) {
  group.traverse(object => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material instanceof MeshStandardMaterial) releaseMaterial(material); else material.dispose();
    }
  });
}
