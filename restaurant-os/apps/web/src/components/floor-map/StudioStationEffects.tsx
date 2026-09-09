import { memo, useEffect, useRef } from 'react';
import { Html } from '@react-three/drei';
import type { StudioAppearance } from './salon-studio-model';
import { observeStationEffectVisibility, studioStationEffectAnchors, type StationEffectAnchor } from './studio-station-effects-model';
import './studio-station-effects.css';

function StationEffect({ anchor }: { anchor: StationEffectAnchor }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current ? observeStationEffectVisibility(ref.current) : undefined, []);
  return <Html position={anchor.position} distanceFactor={.018 * anchor.scale} zIndexRange={[6, 3]} style={{ pointerEvents: 'none' }}>
    <div ref={ref} className={`studio-station-fx studio-station-fx--${anchor.kind}`} aria-hidden="true" data-station-effect={anchor.kind}>
      <i />{['steam', 'embers'].includes(anchor.kind) && <><i /><i /></>}
    </div>
  </Html>;
}

/** Compositor animations remain alive with demand rendering and the SVG fallback. */
export const StudioStationEffects = memo(function StudioStationEffects({ appearance, width, depth, enabled }: {
  appearance: StudioAppearance; width: number; depth: number; enabled: boolean;
}) {
  if (!enabled) return null;
  return <>{studioStationEffectAnchors(appearance, width, depth).map((anchor, index) => <StationEffect key={`${anchor.kind}-${index}`} anchor={anchor} />)}</>;
});
