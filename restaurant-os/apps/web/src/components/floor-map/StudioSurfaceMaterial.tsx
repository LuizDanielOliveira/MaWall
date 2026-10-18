import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { ThreeElements } from '@react-three/fiber';
import { createStudioSurfaceMaps, type StudioSurface, type StudioSurfaceMaps } from './studio-surface-maps';
import { STUDIO_SURFACE_FINISHES as FINISHES } from './studio-surface-finishes';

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

export function StudioSurfaceMaterial({ surface, ...props }: MaterialProps & { surface: StudioSurface }) {
  const maps = useContext(Surfaces)[surface];
  return <meshPhysicalMaterial {...maps} {...FINISHES[surface]} {...props} />;
}
