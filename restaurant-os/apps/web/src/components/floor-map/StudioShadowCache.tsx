import { useEffect, useLayoutEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { isStudioSVGRenderer } from './studio-renderer-kind';

/** Moving hands/heads never cast shadows. Keep the expensive room shadow map
 * until furniture, seated groups, imported assets or room lighting changes. */
export function StudioShadowCache({ layout, room, occupancy, trips, editing, assets, geometryKey }: {
  layout: unknown; room: unknown; occupancy: unknown; trips: unknown; editing: boolean; assets: unknown; geometryKey?: string;
}) {
  const gl = useThree(state => state.gl), invalidate = useThree(state => state.invalidate);
  useLayoutEffect(() => {
    if (isStudioSVGRenderer(gl)) return;
    const previous = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    return () => { gl.shadowMap.autoUpdate = previous; gl.shadowMap.needsUpdate = true; };
  }, [gl]);
  useEffect(() => {
    if (isStudioSVGRenderer(gl)) return;
    // Allow child geometry batches to finish their commit before refreshing.
    gl.shadowMap.needsUpdate = true;
    const frame = requestAnimationFrame(() => { gl.shadowMap.needsUpdate = true; invalidate(); });
    return () => cancelAnimationFrame(frame);
  }, [gl, invalidate, layout, room, occupancy, trips, editing, assets, geometryKey]);
  return null;
}
