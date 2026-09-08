import studioMaterialTokens from './studio-materials/seating-batch.json';
import { BufferGeometry, Color, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SURFACE_PROPERTIES = [
  'type', 'roughness', 'metalness', 'side', 'opacity', 'transparent', 'flatShading',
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

/** Colour can be baked into vertices; all other shader inputs must match. */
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
 * Bake a static procedural subtree once per edit. Different colours become
 * vertex colours; physically different finishes keep their own material.
 * Source meshes remain owned by React and are never mutated or disposed here.
 */
export function batchSeatingGeometry(source: Group): Group {
  source.updateWorldMatrix(true, true);
  const inverse = new Matrix4().copy(source.matrixWorld).invert();
  const buckets = new Map<string, { material: MeshStandardMaterial; geometries: BufferGeometry[] }>();
  source.traverse(object => {
    if (!(object instanceof Mesh) || !(object.material instanceof MeshStandardMaterial)) return;
    const material = object.material;
    const key = surfaceKey(material);
    let bucket = buckets.get(key);
    if (!bucket) {
      const clone = material.clone(); clone.color.set(studioMaterialTokens.vertexColorBase); clone.vertexColors = true;
      // Material.clone shares maps, but Three does not copy these shader hooks.
      // Texture lifetime belongs to the studio surface provider, never a batch.
      clone.onBeforeCompile = material.onBeforeCompile;
      clone.customProgramCacheKey = material.customProgramCacheKey;
      bucket = { material: clone, geometries: [] }; buckets.set(key, bucket);
    }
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
    // Primitive UVs keep grain, weave and surface relief aligned after baking.
    // Untextured handmade details need an attribute too for compatible merging.
    if (!geometry.hasAttribute('uv')) geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(count * 2), 2));
    for (const name of Object.keys(geometry.attributes)) if (!['position', 'normal', 'color', 'uv'].includes(name)) geometry.deleteAttribute(name);
    geometry.clearGroups();
    bucket.geometries.push(geometry);
  });
  const result = new Group(); result.name = 'mawall-seating-batched';
  for (const { material, geometries } of buckets.values()) {
    const geometry = mergeGeometries(geometries, false);
    for (const part of geometries) part.dispose();
    if (!geometry) { material.dispose(); continue; }
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, material); mesh.castShadow = true; mesh.receiveShadow = true;
    result.add(mesh);
  }
  return result;
}

export function disposeSeatingBatch(group: Group) {
  group.traverse(object => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    if (Array.isArray(object.material)) object.material.forEach(material => material.dispose());
    else object.material.dispose();
  });
}
