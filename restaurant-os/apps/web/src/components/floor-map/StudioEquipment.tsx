import { memo, useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { StudioSurfaceMaterial } from './StudioSurfaceMaterial';
import { isStudioSVGRenderer } from './studio-renderer-kind';
import type { StudioAppearance } from './salon-studio-model';
import { buildStudioEquipmentGeometry } from './studio-equipment-geometry';

export const StudioEquipment = memo(function StudioEquipment({ appearance, width, depth }: {
  appearance: StudioAppearance & { variant?: string }; width: number; depth: number;
}) {
  const variant = appearance.variant ?? 'kitchen-industrial';
  const software = useThree(({ gl }) => isStudioSVGRenderer(gl));
  const model = useMemo(() => buildStudioEquipmentGeometry(variant, appearance.color, appearance.accent, appearance.material), [variant, appearance.color, appearance.accent, appearance.material]);
  useEffect(() => () => model.parts.forEach(({ geometry }) => geometry.dispose()), [model]);
  const [w, h, d] = model.size;
  return <group scale={[width / w, appearance.height / h, depth / d]}>
    {model.parts.map(({ geometry, finish }, index) => software && finish.transmission ? null : <mesh key={index} geometry={geometry} castShadow={!finish.transmission} receiveShadow>
      <StudioSurfaceMaterial {...finish} surface={finish.surface ?? 'paint'} />
    </mesh>)}
  </group>;
});
