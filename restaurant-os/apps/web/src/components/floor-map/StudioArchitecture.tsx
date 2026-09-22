import studioMaterialTokens from './studio-materials/architecture.json';
import { useEffect, useMemo } from 'react';
import { StudioSurfaceMaterial } from './StudioSurfaceMaterial';
import { StudioContactShadow } from './StudioContactShadow';
import { StudioSign, type StudioSignStyle } from './StudioSign';
import type { StudioRoom } from './salon-studio-model';
import { buildStudioWallStiles } from './studio-wall-stiles';

function Panel({ x, y, z, w, h, d, color, order = -989 }: { x: number; y: number; z: number; w: number; h: number; d: number; color: string; order?: number }) {
  return <mesh receiveShadow castShadow renderOrder={order} position={[x, y, z]}><boxGeometry args={[w, h, d]} /><StudioSurfaceMaterial surface="paint" color={color} roughness={.7} /></mesh>;
}

function WallStiles({ length }: { length: number }) {
  const geometry = useMemo(() => buildStudioWallStiles(length), [length]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} receiveShadow castShadow renderOrder={-989}>
    <StudioSurfaceMaterial surface="paint" color={studioMaterialTokens.wallStile} roughness={.7} />
  </mesh>;
}

function Sconce({ brightness }: { brightness: number }) {
  return <group>
    <group position={[0, -.08, -.012]} rotation={[Math.PI / 2, 0, 0]}><StudioContactShadow width={1.05} depth={1.8} color={studioMaterialTokens.sconceGlow} opacity={.17 * brightness} renderOrder={-988} /></group>
    <Panel x={0} y={0} z={.02} w={.12} h={.29} d={.05} color={studioMaterialTokens.sconceBackplate} order={0} />
    <Panel x={0} y={-.015} z={.095} w={.05} h={.055} d={.16} color={studioMaterialTokens.sconceArm} order={0} />
    <mesh position={[0, .02, .17]}><cylinderGeometry args={[.067, .067, .23, 10]} /><meshStandardMaterial color={studioMaterialTokens.sconceGlass} emissive={studioMaterialTokens.sconceEmission} emissiveIntensity={brightness} roughness={.2} /></mesh>
    {[-1, 1].map((side) => <mesh key={side} position={[0, .02 + side * .135, .17]}><cylinderGeometry args={[.088, .088, .034, 10]} /><meshStandardMaterial color={studioMaterialTokens.sconceCap} metalness={.7} roughness={.28} /></mesh>)}
    {[-1, 1].map((side) => <Panel key={side} x={side * .065} y={.02} z={.17} w={.012} h={.25} d={.03} color={studioMaterialTokens.sconceRails} order={0} />)}
  </group>;
}

/** Architectural finish belongs to the room; all freestanding decor is editable. */
export function StudioArchitecture({ room, brand, brightness, subtitle = '', style = 'brass', signVisible = true }: { room: StudioRoom; brand: string; brightness: number; subtitle?: string; style?: StudioSignStyle; signVisible?: boolean }) {
  const w = room.width / 100, d = room.depth / 100, wallH = 2.7;
  const wall = (length: number) => <group>
    <Panel x={length / 2} y={wallH / 2} z={-.1} w={length + .15} h={wallH} d={.19} color={room.wallColor} order={-990} />
    <Panel x={length / 2} y={.42} z={.006} w={length} h={.8} d={.028} color={studioMaterialTokens.wallPanel} />
    <WallStiles length={length} />
    <Panel x={length / 2} y={.06} z={.048} w={length} h={.1} d={.07} color={studioMaterialTokens.skirting} />
    <Panel x={length / 2} y={.83} z={.035} w={length} h={.045} d={.055} color={studioMaterialTokens.dadoRail} />
    <Panel x={length / 2} y={wallH} z={-.08} w={length + .22} h={.14} d={.29} color={studioMaterialTokens.cornice} />
    <Panel x={length / 2} y={wallH - .1} z={.026} w={length} h={.04} d={.042} color={studioMaterialTokens.corniceTrim} />
    {Array.from({ length: Math.min(7, Math.floor(length / 1.9)) }, (_, i) => <group key={i} position={[.8 + i * 1.9, 1.9, .046]}><Sconce brightness={brightness} /></group>)}
  </group>;
  return <group>
    {room.boundary && <>{wall(w)}
    <group rotation={[0, Math.PI / 2, 0]} position={[0, 0, d]}>{wall(d)}</group></>}
    {signVisible && <group position={[Math.min(2.5, w * .25), .57, d + .035]}>
      <Panel x={0} y={-.475} z={-.035} w={Math.min(3.35, w * .33)} h={.18} d={.24} color={studioMaterialTokens.signPlinth} order={0} />
      {[-1, 1].map(side => <Panel key={side} x={side * Math.min(1.1, w * .1)} y={-.24} z={-.05} w={.052} h={.36} d={.052} color={studioMaterialTokens.signSupports} order={0} />)}
      <StudioSign text={brand} subtitle={subtitle} style={style} width={Math.min(3.3, w * .32)} height={.76} depth={.13} />
    </group>}
  </group>;
}
