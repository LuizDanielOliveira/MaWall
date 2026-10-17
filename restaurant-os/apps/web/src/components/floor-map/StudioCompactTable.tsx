import { memo, useEffect, useMemo } from 'react';
import type { StudioAppearance } from './salon-studio-model';
import { buildStudioCompactGuestGeometry, buildStudioCompactTableGeometry, type StudioCompactDetail } from './studio-compact-geometry';

type CompactTableProps = {
  appearance: StudioAppearance;
  width: number;
  depth: number;
  detail: StudioCompactDetail;
  occupiedSeats?: number;
  guestSeed?: string | number;
  guestIndices?: number[];
};

const CompactGuests = memo(function CompactGuests({ appearance, width, depth, detail, occupiedSeats = 0, guestSeed, guestIndices }: CompactTableProps) {
  const geometry = useMemo(() => buildStudioCompactGuestGeometry({ appearance, width, depth, detail, occupiedSeats, guestSeed, guestIndices }),
    [appearance, width, depth, detail, occupiedSeats, guestSeed, guestIndices]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} castShadow receiveShadow>
    <meshLambertMaterial vertexColors />
  </mesh>;
});

/** The room overview keeps its silhouettes; detailed finishes return on selection. */
export const StudioCompactTable = memo(function StudioCompactTable(props: CompactTableProps) {
  const { appearance, width, depth, detail, occupiedSeats = 0 } = props;
  const { color, accent, material, height, seats, shape, variant } = appearance;
  const surface = useMemo<StudioAppearance>(() => ({ kind: 'table', roomId: 'render', color, accent, material, height, seats, shape, variant }),
    [color, accent, material, height, seats, shape, variant]);
  const parts = useMemo(() => buildStudioCompactTableGeometry({ appearance: surface, width, depth, detail }), [surface, width, depth, detail]);
  useEffect(() => () => parts.forEach(({ geometry }) => geometry.dispose()), [parts]);
  const polished = appearance.material === 'marble' || appearance.material === 'metal';
  return <group>
    {parts.map(({ geometry, finish }) => <mesh key={finish} geometry={geometry} castShadow receiveShadow>
      {detail === 'low'
        ? <meshLambertMaterial vertexColors />
        : <meshStandardMaterial vertexColors roughness={finish === 'fabric' ? .9 : finish === 'top' && polished ? .32 : .68} metalness={appearance.material === 'metal' && finish !== 'fabric' ? .5 : 0} />}
    </mesh>)}
    {occupiedSeats > 0 && appearance.seats > 0 && <CompactGuests {...props} appearance={surface} />}
  </group>;
});
