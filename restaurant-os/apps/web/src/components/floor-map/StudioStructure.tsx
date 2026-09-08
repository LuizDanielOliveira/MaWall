import studioMaterialTokens from './studio-materials/structure.json';
import { memo, useEffect, useMemo } from 'react';
import { ExtrudeGeometry, Path, Shape } from 'three';
import { StudioSign } from './StudioSign';
import { furnitureBoxSegments } from './subdivide-furniture-faces';
import type { StudioAppearance } from './salon-studio-model';

type Vec3 = [number, number, number];
type StructureAppearance = StudioAppearance & { variant?: string; text?: string };
export type StudioStructureProps = { appearance: StructureAppearance; width: number; depth: number; label?: string | null };
type Finish = { color: string; metal?: boolean; glass?: boolean };
type ItemProps = StudioStructureProps & { height: number };
const BRASS = studioMaterialTokens.brass;
const INK = studioMaterialTokens.ink;

function Block({ at, size, rotation, color, metal = false, glass = false }: { at: Vec3; size: Vec3; rotation?: Vec3 } & Finish) {
  return <mesh position={at} rotation={rotation} castShadow={!glass} receiveShadow>
    <boxGeometry args={[...size, ...furnitureBoxSegments(...size)]} />
    <meshStandardMaterial color={color} roughness={glass ? .16 : metal ? .33 : .68} metalness={metal ? .62 : 0} transparent={glass} opacity={glass ? .4 : 1} depthWrite={!glass} />
  </mesh>;
}

function Pin({ at, length, radius = .017, color = BRASS, axis = 'y' }: { at: Vec3; length: number; radius?: number; color?: string; axis?: 'x' | 'y' | 'z' }) {
  return <mesh position={at} rotation={axis === 'z' ? [Math.PI / 2, 0, 0] : axis === 'x' ? [0, 0, Math.PI / 2] : undefined} castShadow>
    <cylinderGeometry args={[radius, radius, length, 10]} /><meshStandardMaterial color={color} metalness={.65} roughness={.3} />
  </mesh>;
}

function DoorHandle({ at, side = -1, vertical = false }: { at: Vec3; side?: number; vertical?: boolean }) {
  const [x, y, z] = at;
  if (vertical) return <group>
    {[-1, 1].map(end => <Pin key={end} at={[x, y + end * .16, z + .025]} length={.055} radius={.022} axis="z" />)}
    <Pin at={[x, y, z + .06]} length={.42} radius={.02} />
  </group>;
  return <group>
    <Pin at={[x, y, z]} length={.013} radius={.042} axis="z" />
    <Pin at={[x, y, z + .036]} length={.07} axis="z" />
    <Pin at={[x + side * .06, y, z + .076]} length={.15} radius={.016} axis="x" />
    <Pin at={[x, y - .12, z]} length={.01} radius={.022} axis="z" />
    <Block at={[x, y - .12, z + .008]} size={[.004, .018, .004]} color={INK} />
  </group>;
}

function Hinges({ x, height, z }: { x: number; height: number; z: number }) {
  return <group>{[.2, .5, .8].map(fraction => <group key={fraction}>
    <Pin at={[x, height * fraction, z]} length={.085} radius={.014} />
    <Block at={[x + .018, height * fraction, z - .007]} size={[.05, .065, .012]} color={BRASS} metal />
  </group>)}</group>;
}

function SquareFrame({ width, height, depth, color, metal = false }: { width: number; height: number; depth: number } & Finish) {
  const frame = Math.min(.09, width * .09);
  return <group>
    {[-1, 1].map(side => <group key={side}>
      <Block at={[side * (width - frame) / 2, height / 2, 0]} size={[frame, height, depth]} color={color} metal={metal} />
      <Block at={[side * (width - frame * .28) / 2, height / 2, depth / 2 + .012]} size={[frame * .19, height, .023]} color={metal ? studioMaterialTokens.squareFrameBlockColor : studioMaterialTokens.squareFrameBlockColor2} metal />
      {!metal && <Block at={[side * (width - frame) / 2, .085, 0]} size={[frame * 1.3, .17, depth + .035]} color={color} />}
    </group>)}
    <Block at={[0, height - frame / 2, 0]} size={[width, frame, depth]} color={color} metal={metal} />
    <Block at={[0, .018, 0]} size={[width, .035, depth + .04]} color={metal ? studioMaterialTokens.squareFrameBlockColor3 : studioMaterialTokens.squareFrameBlockColor4} metal />
  </group>;
}

function WoodDoor({ width, depth, height, appearance, double = false }: ItemProps & { double?: boolean }) {
  const frame = Math.min(.09, width * .09), inset = .045;
  const leafW = (width - frame * 2 - (double ? .022 : .012)) / (double ? 2 : 1);
  const leafH = height - frame - .045;
  const leafD = Math.max(.036, depth * .36);
  const leaves = double ? [-1, 1] : [0];
  return <group>
    <SquareFrame width={width} height={height} depth={depth} color={appearance.color} />
    <Block at={[0, height + .025, -.006]} size={[width + .13, .055, depth + .05]} color={appearance.color} />
    {leaves.map(side => <group key={side} position={[side * (leafW / 2 + .006), .037, 0]}>
      <Block at={[0, leafH / 2, 0]} size={[leafW, leafH, leafD]} color={appearance.color} />
      {[.23, .69].map((fraction, i) => <group key={fraction}>
        <Block at={[0, leafH * fraction, leafD / 2 + .009]} size={[leafW * .8, leafH * (i ? .45 : .28), .02]} color={studioMaterialTokens.woodDoorBlockColor} />
        <Block at={[0, leafH * fraction, leafD / 2 + .024]} size={[leafW * .75, leafH * (i ? .45 : .28) - .018, .016]} color={appearance.color} />
        <Block at={[0, leafH * fraction, leafD / 2 + .036]} size={[leafW * .66, Math.max(.015, leafH * (i ? .45 : .28) - .045), .012]} color={appearance.accent} />
      </group>)}
      {/* Routed inset panels and a metal kick plate remain visible at overview scale. */}
      <Block at={[0, .12, leafD / 2 + .014]} size={[leafW - inset * 2, .145, .012]} color={BRASS} metal />
      <Hinges x={(side === 1 ? 1 : -1) * (leafW / 2 - .012)} height={leafH} z={leafD / 2} />
      <DoorHandle at={[(side === 1 ? -1 : 1) * (leafW / 2 - .105), leafH * .47, leafD / 2 + .025]} side={side === 1 ? 1 : -1} />
    </group>)}
    {double && <Block at={[0, height * .89, depth / 2 + .016]} size={[.03, height * .15, .026]} color={BRASS} metal />}
  </group>;
}

function GlassDoor({ width, depth, height, appearance }: ItemProps) {
  const frame = Math.min(.07, width * .08), innerW = width - frame * 2.1;
  const transom = height * .82;
  return <group>
    <SquareFrame width={width} height={height} depth={depth} color={appearance.color} metal />
    <Block at={[0, transom, 0]} size={[innerW, frame, depth * .74]} color={appearance.color} metal />
    <Block at={[0, (height + transom) / 2 - frame / 2, 0]} size={[innerW, height - transom - frame, .014]} color={studioMaterialTokens.glassDoorBlockColor} glass />
    <Block at={[0, transom / 2, 0]} size={[innerW - .016, transom - .06, depth * .25]} color={studioMaterialTokens.glassDoorBlockColor2} glass />
    {[-1, 1].map(side => <Block key={side} at={[side * (innerW / 2 - .022), transom / 2, .012]} size={[.036, transom - .045, depth * .48]} color={appearance.color} metal />)}
    <Block at={[0, .19, .015]} size={[innerW, .075, depth * .5]} color={appearance.color} metal />
    <Block at={[0, .062, .01]} size={[innerW, .08, depth * .49]} color={appearance.color} metal />
    <Block at={[-innerW * .2, transom * .5, .035]} size={[.016, transom * .8, .004]} color={studioMaterialTokens.glassDoorBlockColor3} glass />
    <Block at={[innerW * .28, transom * .5, .035]} size={[.025, transom * .8, .004]} color={studioMaterialTokens.glassDoorBlockColor4} glass />
    <DoorHandle at={[innerW / 2 - .105, transom * .55, depth * .3]} vertical />
    <Hinges x={-innerW / 2} height={transom} z={depth * .25} />
    {/* Surface-mounted door closer, bracket and kick stop. */}
    <Block at={[-innerW * .17, transom - .09, depth / 2 + .022]} size={[.22, .07, .07]} color={BRASS} metal />
    <Pin at={[-innerW * .07, transom - .07, depth / 2 + .095]} length={.22} radius={.012} axis="x" />
  </group>;
}

function archPath<T extends Shape | Path>(path: T, width: number, height: number, bottom = 0): T {
  const radius = width / 2, rise = Math.min(radius, height * .45), spring = height - rise;
  path.moveTo(-radius, bottom); path.lineTo(radius, bottom); path.lineTo(radius, spring);
  path.absellipse(0, spring, radius, rise, 0, Math.PI, false, 0); path.lineTo(-radius, bottom);
  path.closePath();
  return path;
}

function Arch({ width, height, depth, color, frame = 0, z = 0, glass = false, metal = false }: { width: number; height: number; depth: number; frame?: number; z?: number } & Finish) {
  const geometry = useMemo(() => {
    const shape = archPath(new Shape(), width, height);
    if (frame) shape.holes.push(archPath(new Path(), width - frame * 2, height - frame, .028));
    const result = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10, steps: 1 });
    result.translate(0, 0, -depth / 2);
    return result;
  }, [width, height, depth, frame]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={[0, 0, z]} castShadow={!glass} receiveShadow><meshStandardMaterial color={color} roughness={glass ? .2 : .65} metalness={metal ? .6 : 0} transparent={glass} opacity={glass ? .4 : 1} depthWrite={!glass} /></mesh>;
}

function ArchedDoor({ width, depth, height, appearance }: ItemProps) {
  const leafW = width - .17, leafH = height - .08, leafD = Math.max(.04, depth * .37);
  return <group>
    <Arch width={width} height={height} depth={depth} frame={.072} color={appearance.color} />
    <Arch width={width - .035} height={height - .018} depth={.025} frame={.017} color={BRASS} z={depth / 2 + .008} metal />
    <Arch width={leafW} height={leafH} depth={leafD} color={appearance.color} />
    <Arch width={leafW - .095} height={leafH - .06} depth={.013} frame={.023} color={appearance.accent} z={leafD / 2 + .01} />
    {[-2, -1, 0, 1, 2].map(index => {
      const x = index * leafW / 6;
      const rise = Math.min(leafW / 2, leafH * .45);
      const top = leafH - rise + Math.sqrt(Math.max(0, 1 - (x / (leafW / 2)) ** 2)) * rise - .045;
      return <Block key={index} at={[x, top / 2 + .018, leafD / 2 + .01]} size={[.009, top - .045, .012]} color={studioMaterialTokens.archedDoorBlockColor} />;
    })}
    <DoorHandle at={[leafW / 2 - .105, height * .42, leafD / 2 + .025]} />
    <Hinges x={-leafW / 2 + .014} height={height * .84} z={leafD / 2} />
    <Block at={[0, .085, leafD / 2 + .018]} size={[leafW - .055, .105, .012]} color={BRASS} metal />
  </group>;
}

function ArchedWindow({ width, depth, height, appearance }: ItemProps) {
  const sill = Math.min(.72, height * .29), windowH = height - sill;
  const innerW = width - .14, rise = Math.min(width / 2, windowH * .45), spring = windowH - rise;
  return <group position={[0, sill, 0]}>
    <Arch width={width} height={windowH} depth={depth} frame={.065} color={appearance.color} metal />
    <Arch width={innerW} height={windowH - .07} depth={.013} color={studioMaterialTokens.archedWindowArchColor} glass />
    <Arch width={width - .028} height={windowH - .016} depth={.012} frame={.014} color={BRASS} z={depth / 2 + .01} metal />
    <Block at={[0, .01, .02]} size={[width + .14, .07, depth + .14]} color={studioMaterialTokens.archedWindowBlockColor} />
    <Block at={[0, spring, .018]} size={[width - .12, .028, depth * .6]} color={appearance.color} metal />
    <Block at={[0, windowH / 2 - .035, .018]} size={[.035, windowH - .07, depth * .6]} color={appearance.color} metal />
    {[-1, 1].map(side => <Block key={side} at={[side * width * .23, spring / 2, .018]} size={[.023, spring, depth * .6]} color={appearance.color} metal />)}
    <Block at={[0, spring * .45, .018]} size={[innerW, .024, depth * .6]} color={appearance.color} metal />
    {[Math.PI / 4, Math.PI * 3 / 4].map(angle => {
      const x = Math.cos(angle) * innerW / 2, y = Math.sin(angle) * Math.max(.01, rise - .07);
      return <group key={angle} position={[0, spring, .026]} rotation={[0, 0, Math.atan2(y, x)]}><Pin at={[Math.hypot(x, y) / 2, 0, 0]} length={Math.hypot(x, y)} radius={.012} color={appearance.color} axis="x" /></group>;
    })}
    <Pin at={[.055, spring * .45 + .09, depth / 2 + .035]} length={.11} radius={.014} />
  </group>;
}

function FlutedDivider({ width, depth, height, appearance }: ItemProps) {
  const pedestalH = Math.min(.28, height * .2), frame = .055;
  const count = Math.min(32, Math.max(3, Math.round(width / .11)));
  return <group>
    <Block at={[0, pedestalH / 2, 0]} size={[width, pedestalH, depth]} color={appearance.accent} />
    <Block at={[0, pedestalH - .025, 0]} size={[width + .025, .05, depth + .018]} color={BRASS} metal />
    <Block at={[0, .026, 0]} size={[width + .02, .045, depth + .02]} color={INK} />
    {Array.from({ length: count }, (_, index) => <group key={index} position={[-width / 2 + frame + (width - frame * 2) * (index + .5) / count, pedestalH, 0]}>
      <Block at={[0, (height - pedestalH) / 2, 0]} size={[Math.min(.045, width / count * .43), height - pedestalH, depth * .72]} color={appearance.color} />
      <Block at={[.005, (height - pedestalH) / 2, depth * .37]} size={[.008, height - pedestalH - .03, .008]} color={studioMaterialTokens.flutedDividerBlockColor} />
    </group>)}
    <Block at={[0, height - .024, 0]} size={[width, .047, depth * .8]} color={appearance.color} />
    {[-1, 1].map(side => <Block key={side} at={[side * (width / 2 - .025), (height + pedestalH) / 2, 0]} size={[.05, height - pedestalH, depth * .86]} color={appearance.color} />)}
  </group>;
}

/** Structural variants share canonical operational types and normal object transforms. */
export const StudioStructure = memo(function StudioStructure(props: StudioStructureProps) {
  const height = Math.max(.45, props.appearance.height);
  const dimensions = { ...props, width: Math.max(.3, props.width), depth: Math.max(.05, props.depth), height };
  const variant = props.appearance.variant ?? ({ door: 'door-wood', window: 'window-arch', divider: 'divider-fluted' } as Record<string, string>)[props.appearance.kind];
  switch (variant) {
    case 'door-wood': return <WoodDoor {...dimensions} />;
    case 'door-double': return <WoodDoor {...dimensions} double />;
    case 'door-glass': return <GlassDoor {...dimensions} />;
    case 'door-arch': return <ArchedDoor {...dimensions} />;
    case 'window-arch': return <ArchedWindow {...dimensions} />;
    case 'divider-fluted': return <FlutedDivider {...dimensions} />;
    case 'sign-wall': return <group position={[0, height / 2, 0]}><StudioSign text={props.appearance.text || props.label || 'BEM-VINDO'} width={dimensions.width} height={height} depth={dimensions.depth} color={props.appearance.color} accent={props.appearance.accent} /></group>;
    default: return null;
  }
});
