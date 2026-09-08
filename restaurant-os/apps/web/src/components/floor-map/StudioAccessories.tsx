import studioMaterialTokens from './studio-materials/accessories.json';
import { memo, useEffect, useMemo } from 'react';
import type { StudioAppearance } from './salon-studio-model';
import { StudioSign } from './StudioSign';
import { StudioSurfaceMaterial } from './StudioSurfaceMaterial';
import { buildStudioAccessoryGeometry, STUDIO_ACCESSORY_DIMENSIONS, STUDIO_ACCESSORY_DARK as DARK } from './studio-accessory-geometry';

type Appearance = StudioAppearance & { variant?: string; text?: string };
type Props = { appearance: Appearance; width: number; depth: number; label?: string };
type Variant = keyof typeof STUDIO_ACCESSORY_DIMENSIONS;

export const StudioAccessories = memo(function StudioAccessories({ appearance, width, depth, label }: Props) {
  const variant = appearance.variant as Variant;
  const dimensions = STUDIO_ACCESSORY_DIMENSIONS[variant];
  const batches = useMemo(() => {
    return buildStudioAccessoryGeometry(variant, appearance.color, appearance.accent);
  }, [variant, appearance.color, appearance.accent]);
  useEffect(() => () => batches.forEach(({ geometry }) => geometry.dispose()), [batches]);
  if (!dimensions) return null;
  return <group scale={[Math.max(.01, width) / dimensions[0], Math.max(.1, appearance.height) / dimensions[2], Math.max(.01, depth) / dimensions[1]]}>
    {batches.map(({ finish, geometry }) => <mesh key={finish} geometry={geometry} castShadow={finish !== 'glow'} receiveShadow>
      <StudioSurfaceMaterial surface={finish === 'leaf' ? 'leaf' : finish === 'ceramic' ? 'ceramic' : finish === 'metal' ? 'steel' : 'paint'} vertexColors side={2} roughness={finish === 'metal' ? .30 : finish === 'leaf' ? .48 : finish === 'ceramic' ? .52 : finish === 'glow' ? .46 : .78} metalness={finish === 'metal' ? .62 : 0} emissive={finish === 'glow' ? studioMaterialTokens.warmEmission : studioMaterialTokens.unlitEmission} emissiveIntensity={finish === 'glow' ? .2 : 0} />
    </mesh>)}
    {variant === 'menu-board' && <group position={[0, .797, .139]} rotation={[-.12, 0, 0]}>
      <StudioSign text={appearance.text || label || 'MENU'} subtitle="FEITO NA CASA" width={.465} height={.465} depth={.008} style="minimal" color={DARK} accent={appearance.accent} />
    </group>}
  </group>;
});
