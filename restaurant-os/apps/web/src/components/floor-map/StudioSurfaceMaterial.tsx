import studioMaterialTokens from './studio-materials/surface-material.json';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { ThreeElements } from '@react-three/fiber';
import { createStudioSurfaceMaps, type StudioSurface, type StudioSurfaceMaps } from './studio-surface-maps';

type MaterialProps = ThreeElements['meshPhysicalMaterial'];
const Surfaces = createContext<Partial<Record<StudioSurface, StudioSurfaceMaps>>>({});

/** One owned texture set per canvas, shared by every model and disposed together. */
export function StudioSurfaceLibrary({ children }: { children: ReactNode }) {
  const maps = useMemo(() => Object.fromEntries((['wood', 'stone', 'ceramic', 'steel', 'paint', 'fabric', 'leaf'] as const)
    .map(surface => [surface, createStudioSurfaceMaps(surface)])), []);
  useEffect(() => {
    // A StrictMode effect replay can reuse the same owned textures after dispose.
    Object.values(maps).forEach(set => Object.values(set).forEach(texture => { texture.needsUpdate = true; }));
    return () => Object.values(maps).forEach(set => Object.values(set).forEach(texture => texture.dispose()));
  }, [maps]);
  return <Surfaces.Provider value={maps}>{children}</Surfaces.Provider>;
}

const FINISHES: Record<StudioSurface, Partial<MaterialProps>> = {
  wood: { roughness: .46, bumpScale: .006, clearcoat: .24, clearcoatRoughness: .36 },
  stone: { roughness: .23, bumpScale: .002, clearcoat: .42, clearcoatRoughness: .17 },
  ceramic: { roughness: .25, bumpScale: .0012, clearcoat: .55, clearcoatRoughness: .19 },
  steel: { metalness: .88, roughness: .28, bumpScale: .0012, envMapIntensity: 1.15 },
  paint: { roughness: .55, bumpScale: .002, clearcoat: .13, clearcoatRoughness: .45 },
  fabric: { roughness: .94, bumpScale: .006, sheen: .48, sheenRoughness: .8, sheenColor: studioMaterialTokens.fabricSheen },
  leaf: { roughness: .43, bumpScale: .0014, clearcoat: .2, clearcoatRoughness: .4 },
  glass: { roughness: .1, metalness: 0, ior: 1.46, clearcoat: 1, clearcoatRoughness: .08 },
};

export function StudioSurfaceMaterial({ surface, ...props }: MaterialProps & { surface: StudioSurface }) {
  const maps = useContext(Surfaces)[surface];
  return <meshPhysicalMaterial {...maps} {...FINISHES[surface]} {...props} />;
}
