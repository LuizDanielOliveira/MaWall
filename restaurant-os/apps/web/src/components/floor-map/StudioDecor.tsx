import studioMaterialTokens from './studio-materials/decor.json';
import { memo, useEffect, useMemo } from 'react';
import { Vector2 } from 'three';
import { buildStudioFoliageGeometry } from './StudioFoliageGeometry';
import { StudioSurfaceMaterial } from './StudioSurfaceMaterial';
import { FurnitureModel, type FurnitureModelProps } from './SalonFurniture';
import { MATERIALS, type StudioAppearance, type StudioKind } from './salon-studio-model';
import { StudioSeating } from './StudioSeating';
import { StudioSeatingBatch } from './StudioSeatingBatch';
import { SEATING_VARIANTS } from './studio-seating-layout';
import { StudioEquipment } from './StudioEquipment';
import { STUDIO_EQUIPMENT_VARIANTS } from './studio-equipment-geometry';
import { StudioStructure } from './StudioStructure';
import { StudioAccessories } from './StudioAccessories';
import { STUDIO_ACCESSORY_VARIANTS } from './studio-accessory-geometry';

type Props = Omit<FurnitureModelProps, 'kind'> & { kind: StudioKind; variant?: string; text?: string };
const seatingVariants = new Set<string>(SEATING_VARIANTS);
type Vec3 = [number, number, number];

function Block({ at, size, color, metal = false }: { at: Vec3; size: Vec3; color: string; metal?: boolean }) {
  return <mesh castShadow receiveShadow position={at}><boxGeometry args={size} /><meshStandardMaterial color={color} roughness={metal ? .3 : .8} metalness={metal ? .65 : 0} /></mesh>;
}

/** Twenty curved blades, central veins and stems share a single drawable mesh. */
export function StudioFoliage({ width = .65, height = .75, color = studioMaterialTokens.studioFoliage, seed = 0 }: { width?: number; height?: number; color?: string; seed?: number }) {
  const geometry = useMemo(() => buildStudioFoliageGeometry(width, height, color, seed), [width, height, color, seed]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} castShadow receiveShadow><StudioSurfaceMaterial surface="leaf" vertexColors side={2} roughness={.48} /></mesh>;
}

function Planter({ width, depth, height = .72, color = studioMaterialTokens.planter, accent = studioMaterialTokens.planter2 }: Props) {
  const h = Math.min(height * .49, .61), clumps = Math.min(7, Math.max(2, Math.round(width / .66)));
  // The planter is entirely static and opaque. Keep its finishes and foliage,
  // but draw one baked mesh per finish instead of every trim and leaf cluster.
  return <StudioSeatingBatch cacheKey={JSON.stringify([width, depth, height, color, accent])}>
    <mesh castShadow receiveShadow position={[0, h / 2, 0]}><boxGeometry args={[width, h, depth]} /><StudioSurfaceMaterial surface="paint" color={color} roughness={.64} /></mesh>
    <Block at={[0, h + .008, 0]} size={[width - .07, .02, Math.max(.05, depth - .07)]} color={studioMaterialTokens.planterBlockColor} />
    {[-1, 1].map((side) => <group key={side}>
      <Block at={[0, .04, side * depth / 2]} size={[width + .015, .055, .025]} color={studioMaterialTokens.planterBlockColor2} />
      <Block at={[0, h - .018, side * depth / 2]} size={[width + .02, .042, .035]} color={color} />
      <Block at={[0, h - .044, side * depth / 2 + side * .018]} size={[width - .02, .008, .007]} color={studioMaterialTokens.planterBlockColor3} metal />
      {Array.from({ length: Math.min(12, Math.ceil(width / .32)) }, (_, i) => <Block key={i} at={[-width / 2 + width * (i + .5) / Math.min(12, Math.ceil(width / .32)), h / 2, side * depth / 2]} size={[.012, h - .09, .014]} color={studioMaterialTokens.planterBlockColor4} />)}
    </group>)}
    {Array.from({ length: clumps }, (_, i) => <group key={i} position={[-width / 2 + width * (i + .5) / clumps, h, (i % 2 ? 1 : -1) * depth * .08]}>
      <StudioFoliage width={Math.max(depth * 1.7, width / clumps * 1.42)} height={Math.max(.16, height - h) * (.91 + i % 3 * .045)} color={accent} seed={i * 1.73} />
    </group>)}
  </StudioSeatingBatch>;
}

function PottedPlant({ width, depth, height = 1.5, color = studioMaterialTokens.pottedPlant, accent = studioMaterialTokens.pottedPlant2 }: Props) {
  const potH = height * .27, radius = Math.min(width, depth) * .34, inset = Math.min(.026, potH * .13), foot = Math.min(.012, potH * .04);
  const profile = useMemo(() => [
    new Vector2(radius * .70, foot), new Vector2(radius * .78, foot),
    new Vector2(radius * .82, potH * .12), new Vector2(radius * .97, potH * .84),
    new Vector2(radius, potH * .95), new Vector2(radius * .98, potH),
    new Vector2(radius * .90, potH), new Vector2(radius * .88, potH - inset),
  ], [radius, potH, inset, foot]);
  return <group>
    <mesh castShadow receiveShadow><latheGeometry args={[profile, 28]} /><StudioSurfaceMaterial surface="ceramic" color={color} roughness={.44} /></mesh>
    <mesh position={[0, foot, 0]}><cylinderGeometry args={[radius * .78, radius * .78, foot, 24]} /><StudioSurfaceMaterial surface="steel" color={studioMaterialTokens.pottedPlantStudioSurfaceMaterialColor} roughness={.34} metalness={.72} /></mesh>
    <mesh position={[0, potH - inset, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[radius * .89, 24]} /><meshStandardMaterial color={studioMaterialTokens.pottedPlantMeshStandardMaterialColor} roughness={1} /></mesh>
    <group position={[0, potH - inset * .6, 0]}><StudioFoliage width={Math.min(width, depth)} height={height - potH + inset * .6} color={accent} seed={2.71} /></group>
  </group>;
}

function Pendant({ width, depth, height = 2.5, color = studioMaterialTokens.pendant, accent = studioMaterialTokens.pendant2 }: Props) {
  const r = Math.min(width, depth) / 2;
  return <group>
    <mesh position={[0, height - .02, 0]}><cylinderGeometry args={[r * .27, r * .27, .035, 12]} /><meshStandardMaterial color={color} /></mesh>
    <mesh position={[0, height - .28, 0]}><cylinderGeometry args={[.011, .011, .5, 6]} /><meshStandardMaterial color={studioMaterialTokens.pendantMeshStandardMaterialColor} /></mesh>
    <mesh castShadow position={[0, height - .58, 0]}><coneGeometry args={[r, .23, 20, 1, true]} /><meshStandardMaterial color={color} side={2} metalness={.65} roughness={.32} /></mesh>
    <mesh position={[0, height - .7, 0]}><cylinderGeometry args={[r, r, .018, 20]} /><meshStandardMaterial color={accent} metalness={.75} roughness={.3} /></mesh>
    <mesh position={[0, height - .715, 0]} rotation={[Math.PI / 2, 0, 0]}><circleGeometry args={[r * .87, 18]} /><meshBasicMaterial color={studioMaterialTokens.pendantMeshBasicMaterialColor} /></mesh>
  </group>;
}

function FramedArt({ width, depth, height = 1.8, color = studioMaterialTokens.framedArt, accent = studioMaterialTokens.framedArt2 }: Props) {
  const h = Math.min(width * 1.28, height * .7), centerY = height - h / 2;
  return <group>
    <Block at={[0, centerY, 0]} size={[width, h, depth]} color={studioMaterialTokens.framedArtBlockColor} />
    <Block at={[0, centerY, depth / 2 + .006]} size={[width - .07, h - .07, .012]} color={color} metal />
    <Block at={[0, centerY, depth / 2 + .015]} size={[width - .11, h - .11, .012]} color={studioMaterialTokens.framedArtBlockColor2} />
    <Block at={[0, centerY, depth / 2 + .024]} size={[width * .69, h * .7, .012]} color={studioMaterialTokens.framedArtBlockColor3} />
    <group position={[0, centerY - h * .2, depth / 2 + .05]} scale={[width * 1.1, h * 1.2, .01]}><StudioFoliage width={.62} height={.65} color={accent} seed={2} /></group>
    <mesh position={[-width * .15, centerY + h * .17, depth / 2 + .045]}><circleGeometry args={[width * .15, 20]} /><meshBasicMaterial color={studioMaterialTokens.framedArtMeshBasicMaterialColor} /></mesh>
  </group>;
}

function Stanchion({ width, depth, height = .95, color = studioMaterialTokens.stanchion, accent = studioMaterialTokens.stanchion2 }: Props) {
  const span = Math.max(.2, width - .2);
  return <group>
    {[-1, 1].map((side) => <group key={side} position={[side * span / 2, 0, 0]}>
      <mesh position={[0, .035, 0]}><cylinderGeometry args={[depth / 2, depth / 2, .06, 16]} /><meshStandardMaterial color={color} metalness={.75} roughness={.28} /></mesh>
      <mesh position={[0, height / 2, 0]}><cylinderGeometry args={[.025, .035, height - .06, 10]} /><meshStandardMaterial color={color} metalness={.7} roughness={.26} /></mesh>
      <mesh position={[0, height, 0]}><sphereGeometry args={[.062, 12, 6]} /><meshStandardMaterial color={color} metalness={.75} roughness={.24} /></mesh>
    </group>)}
    {Array.from({ length: 10 }, (_, i) => <Block key={i} at={[-span / 2 + span * (i + .5) / 10, height - .09 - Math.sin((i + .5) / 10 * Math.PI) * .12, 0]} size={[span / 10 + .016, .034, .026]} color={accent} />)}
  </group>;
}

export const StudioModel = memo(function StudioModel(props: Props) {
  if (props.variant) {
    const material = MATERIALS.find((entry) => entry.id === props.material)?.id ?? 'walnut';
    const appearance: StudioAppearance = { kind: props.kind, variant: props.variant, text: props.text,
      material, color: props.color ?? MATERIALS.find((m) => m.id === material)!.color, accent: props.accent ?? studioMaterialTokens.appearanceAccent,
      height: props.height ?? 1, seats: props.seats ?? 0, shape: props.shape ?? 'square', roomId: 'render' };
    if (seatingVariants.has(props.variant)) return <StudioSeating appearance={appearance} width={props.width} depth={props.depth} occupiedSeats={props.occupiedSeats} guestSeed={props.guestSeed} guestIndices={props.guestIndices} />;
    if (STUDIO_EQUIPMENT_VARIANTS.has(props.variant)) return <StudioEquipment appearance={appearance} width={props.width} depth={props.depth} />;
    if (STUDIO_ACCESSORY_VARIANTS.has(props.variant)) return <StudioAccessories appearance={appearance} width={props.width} depth={props.depth} />;
    if (['door-wood', 'door-glass', 'door-double', 'door-arch', 'window-arch', 'divider-fluted', 'sign-wall'].includes(props.variant)) return <StudioStructure appearance={appearance} width={props.width} depth={props.depth} />;
  }
  switch (props.kind) {
    case 'plant': return <PottedPlant {...props} />;
    case 'planter': return <Planter {...props} />;
    case 'pendant': return <Pendant {...props} />;
    case 'art': return <FramedArt {...props} />;
    case 'stanchion': return <Stanchion {...props} />;
    case 'rug': return <group><Block at={[0, .015, 0]} size={[props.width, .03, props.depth]} color={props.color ?? studioMaterialTokens.studioModelBlockColor} /><Block at={[0, .031, 0]} size={[Math.max(.1, props.width - .1), .003, Math.max(.1, props.depth - .1)]} color={props.accent ?? studioMaterialTokens.studioModelBlockColor2} /><Block at={[0, .034, 0]} size={[Math.max(.1, props.width - .14), .003, Math.max(.1, props.depth - .14)]} color={props.color ?? studioMaterialTokens.studioModelBlockColor} /></group>;
    case 'area': return <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[props.width, props.depth]} /><meshStandardMaterial color={props.color ?? studioMaterialTokens.studioModelMeshStandardMaterialColor} /></mesh>;
    default: return <FurnitureModel {...props} kind={props.kind} />;
  }
});
