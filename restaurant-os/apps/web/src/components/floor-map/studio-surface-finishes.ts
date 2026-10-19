import studioMaterialTokens from './studio-materials/surface-material.json';
import type { MeshPhysicalMaterialParameters } from 'three';
import type { StudioSurface } from './studio-surface-maps';

/** The finish each surface family adds to its material. Batches that bake
 * roughness and metalness per vertex read the same defaults from here. */
export const STUDIO_SURFACE_FINISHES: Record<StudioSurface, Partial<MeshPhysicalMaterialParameters>> = {
  wood: { roughness: .46, bumpScale: .006, clearcoat: .24, clearcoatRoughness: .36 },
  stone: { roughness: .23, bumpScale: .002, clearcoat: .42, clearcoatRoughness: .17 },
  ceramic: { roughness: .25, bumpScale: .0012, clearcoat: .55, clearcoatRoughness: .19 },
  steel: { metalness: .88, roughness: .28, bumpScale: .0012, envMapIntensity: 1.15 },
  paint: { roughness: .55, bumpScale: .002, clearcoat: .13, clearcoatRoughness: .45 },
  fabric: { roughness: .94, bumpScale: .006, sheen: .48, sheenRoughness: .8, sheenColor: studioMaterialTokens.fabricSheen },
  leaf: { roughness: .43, bumpScale: .0014, clearcoat: .2, clearcoatRoughness: .4 },
  glass: { roughness: .1, metalness: 0, ior: 1.46, clearcoat: 1, clearcoatRoughness: .08 },
};

