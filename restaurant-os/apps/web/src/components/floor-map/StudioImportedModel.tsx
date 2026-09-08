import { useTranslation } from 'react-i18next';
import { studioT } from '../../i18n/studio-copy';
import { useEffect, useMemo, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Box3, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StudioAsset } from './SalonStudioScene';

function disposeImportedModel(model: Object3D) {
  const geometries = new Set<import('three').BufferGeometry>();
  const materials = new Set<import('three').Material>();
  const textures = new Set<import('three').Texture>();
  model.traverse(node => {
    const mesh = node as import('three').Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (material) {
      materials.add(material);
      for (const value of Object.values(material)) if (value && typeof value === 'object' && 'isTexture' in value && value.isTexture === true) textures.add(value as import('three').Texture);
    }
  });
  geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose()); textures.forEach(texture => texture.dispose());
}

export function StudioImportedModel({ asset, width, depth, height }: { asset: StudioAsset; width: number; depth: number; height: number }) {
  useTranslation();
  const [model, setModel] = useState<Object3D | null>(null);
  const [failed, setFailed] = useState(false);
  const { gl, invalidate } = useThree();
  useEffect(() => {
    let disposed = false; let loaded: Object3D | null = null;
    setModel(null); setFailed(false);
    const loader = new GLTFLoader();
    // Only self-contained GLB assets are admitted by the import validator.
    loader.parse(asset.bytes.slice(0), '', (gltf) => { if (disposed) { disposeImportedModel(gltf.scene); return; } loaded = gltf.scene; setModel(gltf.scene); invalidate(); }, () => { if (!disposed) setFailed(true); });
    return () => { disposed = true; if (loaded) disposeImportedModel(loaded); };
  }, [asset, invalidate]);
  const geometry = useMemo(() => {
    if (!model) return null;
    const box = new Box3().setFromObject(model), size = box.getSize(new Vector3()), center = box.getCenter(new Vector3());
    return { scale: [width / Math.max(.01, size.x), height / Math.max(.01, size.y), depth / Math.max(.01, size.z)] as [number, number, number], offset: [-center.x, -box.min.y, -center.z] as [number, number, number] };
  }, [model, width, depth, height]);
  useEffect(() => {
    if (model) { gl.shadowMap.needsUpdate = true; invalidate(); }
  }, [model, geometry, gl, invalidate]);
  if (failed) return <Html center><span className="studio-object-label">{studioT('operation.modelUnavailable')}</span></Html>;
  return model && geometry ? <group scale={geometry.scale}><primitive object={model} position={geometry.offset} /></group> : null;
}
