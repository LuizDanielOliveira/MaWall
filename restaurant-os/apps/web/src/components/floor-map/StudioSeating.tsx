import studioMaterialTokens from './studio-materials/seating.json';
import { SEATING_VARIANTS, studioTableSeats } from './studio-seating-layout';
export type { SeatingVariant } from './studio-seating-layout';
import { memo, useEffect, useMemo } from 'react';
import { BufferGeometry, CatmullRomCurve3, Color, ExtrudeGeometry, Float32BufferAttribute, Shape, TubeGeometry, Vector3 } from 'three';
import type { StudioAppearance } from './salon-studio-model';
import { furnitureBoxSegments, subdivideFurnitureFaces } from './subdivide-furniture-faces';
import { StudioSeatingBatch } from './StudioSeatingBatch';
import { StudioSurfaceMaterial } from './StudioSurfaceMaterial';
import { StudioSeatedGuest } from './StudioArcadeAvatar';

type Vec = [number, number, number];
type SurfaceKind = 'wood' | 'stone' | 'ceramic' | 'steel' | 'paint' | 'fabric' | 'leaf' | 'glass';
type Finish = { color: string; metalness?: number; roughness?: number; surface?: SurfaceKind };
type ChairVariant = 'chair-bistro' | 'chair-velvet' | 'chair-industrial' | 'chair-terrace';
export type StudioSeatingProps = {
  appearance: StudioAppearance & { variant?: string };
  width: number;
  depth: number;
  /** Supplied from authoritative live table data only. */
  occupiedSeats?: number;
  guestSeed?: string | number;
  guestIndices?: number[];
};
const GOLD = studioMaterialTokens.gold;
const IVORY = studioMaterialTokens.ivory;
const METAL = studioMaterialTokens.metal;
const shade = (color: string, factor: number) => new Color(color).multiplyScalar(factor).getStyle();

function Surface({ surface, color, metalness = 0, roughness = .73 }: Finish) {
  return surface
    ? <StudioSurfaceMaterial surface={surface} color={color} metalness={metalness} roughness={roughness} />
    : <meshStandardMaterial color={color} metalness={metalness} roughness={roughness} />;
}
function Block({ size, at, rotation, ...finish }: Finish & { size: Vec; at?: Vec; rotation?: Vec }) {
  return <mesh position={at} rotation={rotation} castShadow receiveShadow>
    <boxGeometry args={[...size, ...furnitureBoxSegments(...size)]} /><Surface {...finish} />
  </mesh>;
}
function Rounded({ size, at, radius = .05, rotation, ...finish }: Finish & { size: Vec; at?: Vec; radius?: number; rotation?: Vec }) {
  const [w, h, d] = size;
  const geometry = useMemo(() => {
    const r = Math.min(radius, w * .42, d * .42), x = -w / 2, z = -d / 2;
    const s = new Shape();
    s.moveTo(x + r, z); s.lineTo(x + w - r, z); s.quadraticCurveTo(x + w, z, x + w, z + r);
    s.lineTo(x + w, z + d - r); s.quadraticCurveTo(x + w, z + d, x + w - r, z + d);
    s.lineTo(x + r, z + d); s.quadraticCurveTo(x, z + d, x, z + d - r);
    s.lineTo(x, z + r); s.quadraticCurveTo(x, z, x + r, z);
    const bevel = Math.min(.01, h * .14, r * .2);
    const source = new ExtrudeGeometry(s, { depth: h - bevel * 2, steps: 1, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 3 });
    source.rotateX(-Math.PI / 2); source.translate(0, -h / 2 + bevel, 0);
    const result = Math.max(w, d) > 1.2 ? subdivideFurnitureFaces(source, .46, 420) : source;
    if (result !== source) source.dispose();
    return result;
  }, [w, h, d, radius]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={at} rotation={rotation} castShadow receiveShadow><Surface {...finish} /></mesh>;
}
function Cylinder({ r, h, bottom = r, at, rotation, segments = 12, ...finish }: Finish & { r: number; h: number; bottom?: number; at?: Vec; rotation?: Vec; segments?: number }) {
  return <mesh position={at} rotation={rotation} castShadow receiveShadow><cylinderGeometry args={[r, bottom, h, segments]} /><Surface {...finish} /></mesh>;
}
function Bead({ at, scale, rotation, ...finish }: Finish & { at: Vec; scale: Vec; rotation?: Vec }) {
  return <mesh position={at} scale={scale} rotation={rotation} castShadow><sphereGeometry args={[1, 8, 5]} /><Surface {...finish} /></mesh>;
}
function Tube({ points, radius = .016, segments = 14, ...finish }: Finish & { points: Vec[]; radius?: number; segments?: number }) {
  const key = points.flat().join(',');
  const geometry = useMemo(() => new TubeGeometry(new CatmullRomCurve3(points.map(p => new Vector3(...p))), segments, radius, 6, false), [key, radius, segments]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} castShadow receiveShadow><Surface {...finish} /></mesh>;
}

/** One merged crossed-strip panel. Its holes and weave remain visible in SVGRenderer. */
function Cane({ width, height, at, color, outdoor = false }: { width: number; height: number; at: Vec; color: string; outdoor?: boolean }) {
  const geometry = useMemo(() => {
    const vertices: number[] = [], colors: number[] = [];
    const c = new Color(color), spacing = outdoor ? .032 : .041;
    function strip(x1: number, y1: number, x2: number, y2: number, z: number, light: number) {
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), half = outdoor ? .005 : .004;
      if (len < .001) return;
      const nx = -dy / len * half, ny = dx / len * half;
      vertices.push(x1 - nx, y1 - ny, z, x2 - nx, y2 - ny, z, x2 + nx, y2 + ny, z, x1 - nx, y1 - ny, z, x2 + nx, y2 + ny, z, x1 + nx, y1 + ny, z);
      const tint = c.clone().multiplyScalar(light);
      for (let i = 0; i < 6; i++) colors.push(tint.r, tint.g, tint.b);
    }
    // Axis-aligned open weave avoids overlapping dense texture grids at a distance.
    for (let x = -width / 2 + spacing / 2, i = 0; x < width / 2; x += spacing, i++) strip(x, -height / 2, x, height / 2, .002, .93 + i % 2 * .14);
    for (let y = -height / 2 + spacing / 2, i = 0; y < height / 2; y += spacing, i++) strip(-width / 2, y, width / 2, y, .005, .87 + i % 2 * .11);
    const result = new BufferGeometry(); result.setAttribute('position', new Float32BufferAttribute(vertices, 3)); result.setAttribute('color', new Float32BufferAttribute(colors, 3)); result.computeVertexNormals();
    return result;
  }, [width, height, color, outdoor]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={at} castShadow><meshStandardMaterial vertexColors roughness={.9} side={2} /></mesh>;
}

function ChairLegs({ frame, industrial = false, brass = true }: { frame: string; industrial?: boolean; brass?: boolean }) {
  return <>{[-1, 1].flatMap(x => [-1, 1].map(z => <group key={`${x}:${z}`}>
    <Cylinder r={industrial ? .016 : .024} bottom={.017} h={.415} at={[x * .172, .219, z * .166]} rotation={[z * .055, 0, -x * .065]} color={frame} surface={industrial ? 'steel' : 'wood'} metalness={industrial ? .65 : 0} segments={8} />
    <Cylinder r={.018} h={.04} at={[x * .183, .021, z * .177]} color={brass ? GOLD : studioMaterialTokens.chairLegsCylinderColor} metalness={brass ? .6 : .15} segments={8} />
  </group>))}</>;
}

const DetailedChair = memo(function DetailedChair({ variant, color, accent, frame, width = .5, depth = .54, height = .86, material = 'walnut' }: {
  variant: ChairVariant; color: string; accent: string; frame: string; width?: number; depth?: number; height?: number; material?: string;
}) {
  const upholstered = variant === 'chair-velvet', industrial = variant === 'chair-industrial', outdoor = variant === 'chair-terrace';
  const body = upholstered || industrial ? color : accent;
  const chassis = industrial || outdoor ? (material === 'metal' ? frame : METAL) : frame;
  return <group scale={[width / .5, height / .86, depth / .54]}>
    <ChairLegs frame={chassis} industrial={industrial || outdoor} brass={!outdoor} />
    <Rounded size={[.425, .04, .42]} at={[0, .428, .014]} color={chassis} radius={.065} surface={industrial || outdoor ? 'steel' : 'wood'} metalness={industrial || outdoor ? .55 : 0} />
    <Rounded size={[.42, upholstered ? .095 : .068, .407]} at={[0, upholstered ? .484 : .473, .021]} color={body} radius={.074} surface={industrial ? 'paint' : 'fabric'} roughness={industrial ? .6 : .94} />
    <Rounded size={[.419, .008, .405]} at={[0, upholstered ? .519 : .502, .021]} color={shade(body, 1.18)} radius={.074} roughness={.9} />
    <Rounded size={[.409, .015, .395]} at={[0, upholstered ? .526 : .508, .021]} color={body} radius={.07} surface={industrial ? 'paint' : 'fabric'} roughness={.94} />
    {upholstered ? <>
      <Tube points={[[-.215, .526, -.02], [-.23, .664, -.095], [-.182, .79, -.185], [0, .833, -.224], [.182, .79, -.185], [.23, .664, -.095], [.215, .526, -.02]]} radius={.038} segments={20} color={body} surface="fabric" roughness={.94} />
      <Rounded size={[.355, .27, .077]} at={[0, .684, -.194]} rotation={[-.12, 0, 0]} color={body} radius={.07} surface="fabric" roughness={.94} />
      {[-2, -1, 0, 1, 2].map(i => <Tube key={i} points={[[i * .055, .566, -.151], [i * .055, .675, -.139], [i * .055, .792, -.162]]} radius={.0035} segments={3} color={shade(body, .74)} />)}
      <Tube points={[[-.19, .572, -.126], [-.19, .765, -.161], [0, .821, -.191], [.19, .765, -.161], [.19, .572, -.126]]} radius={.004} segments={13} color={shade(body, 1.18)} />
    </> : industrial ? <>
      {[-1, 1].map(x => <Cylinder key={x} r={.017} h={.43} at={[x * .163, .628, -.2]} rotation={[-.13, 0, 0]} color={chassis} metalness={.6} segments={8} />)}
      <Rounded size={[.392, .2, .055]} at={[0, .727, -.218]} rotation={[-.11, 0, 0]} color={color} radius={.025} surface="paint" roughness={.61} />
      {[-1, 1].flatMap(x => [-1, 1].map(y => <Cylinder key={`${x}:${y}`} r={.008} h={.006} at={[x * .16, .727 + y * .061, -.184]} rotation={[Math.PI / 2, 0, 0]} color={GOLD} metalness={.7} segments={6} />))}
      <Tube points={[[-.175, .22, .166], [.175, .22, -.166]]} radius={.01} segments={1} color={chassis} metalness={.65} />
      <Tube points={[[-.175, .22, -.166], [.175, .22, .166]]} radius={.01} segments={1} color={chassis} metalness={.65} />
    </> : <>
      <Tube points={[[-.19, .424, -.185], [-.223, .666, -.21], [-.185, .804, -.215], [0, .849, -.22], [.185, .804, -.215], [.223, .666, -.21], [.19, .424, -.185]]} radius={outdoor ? .018 : .024} segments={22} color={chassis} surface={outdoor ? 'steel' : 'wood'} metalness={outdoor ? .5 : 0} />
      <Cane width={.34} height={.228} at={[0, .682, -.202]} color={outdoor ? accent : shade(frame, 1.52)} outdoor={outdoor} />
      <Tube points={[[-.182, .567, -.195], [0, .554, -.195], [.182, .567, -.195]]} radius={.014} segments={6} color={chassis} />
      {outdoor && [-1, 1].map(x => <Tube key={x} points={[[x * .211, .464, .18], [x * .236, .636, .14], [x * .235, .664, -.16], [x * .204, .609, -.2]]} radius={.016} segments={10} color={chassis} metalness={.5} />)}
      {!outdoor && <Tube points={[[-.17, .242, -.162], [0, .217, -.21], [.17, .242, -.162]]} radius={.014} segments={8} color={chassis} />}
    </>}
  </group>;
});

function BarStool({ width, depth, height, color, accent, frame, frameSurface }: { width: number; depth: number; height: number; color: string; accent: string; frame: string; frameSurface: SurfaceKind }) {
  return <group scale={[width / .48, height / 1.02, depth / .5]}>
    {[-1, 1].flatMap(x => [-1, 1].map(z => <Cylinder key={`${x}:${z}`} r={.019} bottom={.014} h={.696} at={[x * .15, .365, z * .145]} rotation={[z * .067, 0, -x * .067]} color={frame} surface={frameSurface} metalness={frameSurface === 'steel' ? .65 : 0} segments={8} />))}
    <Rounded size={[.39, .045, .37]} at={[0, .719, 0]} color={accent} radius={.085} metalness={.55} />
    <Rounded size={[.391, .076, .37]} at={[0, .775, 0]} color={color} radius={.09} surface="fabric" roughness={.95} />
    <Rounded size={[.389, .007, .368]} at={[0, .803, 0]} color={shade(color, 1.18)} radius={.09} />
    <Tube points={[[-.157, .346, .143], [.157, .346, .143], [.157, .346, -.143], [-.157, .346, -.143], [-.157, .346, .143]]} radius={.011} segments={8} color={accent} metalness={.7} />
    {[-1, 1].map(x => <Cylinder key={x} r={.014} h={.265} at={[x * .169, .858, -.149]} rotation={[-.13, 0, 0]} color={accent} metalness={.6} segments={8} />)}
    <Rounded size={[.348, .179, .058]} at={[0, .925, -.166]} rotation={[-.11, 0, 0]} color={color} radius={.04} surface="fabric" roughness={.96} />
    {[-1, 0, 1].map(x => <Tube key={x} points={[[x * .083, .861, -.132], [x * .083, .98, -.145]]} radius={.003} segments={1} color={shade(color, .75)} />)}
  </group>;
}

function Lounge({ width, depth, height, color, accent, frame, frameSurface, booth }: { width: number; depth: number; height: number; color: string; accent: string; frame: string; frameSurface: SurfaceKind; booth: boolean }) {
  const baseW = booth ? 1.8 : 1.95, baseD = booth ? .68 : .88, baseH = booth ? 1.12 : .84;
  const backHeight = booth ? .66 : .39, backY = booth ? .774 : .607;
  const count = Math.max(2, Math.min(5, Math.round(width / .65))), usable = baseW - (booth ? .12 : .25);
  return <group scale={[width / baseW, height / baseH, depth / baseD]}>
    {[-1, 1].flatMap(x => [-1, 1].map(z => <Cylinder key={`${x}:${z}`} r={.029} bottom={.02} h={.135} at={[x * baseW * .405, .078, z * baseD * .3]} color={accent} metalness={.65} segments={8} />))}
    <Rounded size={[baseW, .205, baseD]} at={[0, .265, 0]} color={frame} radius={.055} surface={frameSurface} metalness={frameSurface === 'steel' ? .65 : 0} />
    <Rounded size={[baseW + .004, .022, baseD + .004]} at={[0, .174, 0]} color={accent} radius={.055} metalness={.65} />
    <Rounded size={[baseW, backHeight, .135]} at={[0, backY, -baseD / 2 + .062]} color={color} radius={.035} surface="fabric" roughness={.94} />
    {Array.from({ length: count }, (_, i) => {
      const w = usable / count - .012, x = (i - (count - 1) / 2) * usable / count;
      return <group key={i}>
        <Rounded size={[w, .138, baseD - .15]} at={[x, .426, .043]} color={color} radius={.058} surface="fabric" roughness={.94} />
        <Rounded size={[w - .003, .007, baseD - .154]} at={[x, .471, .044]} color={shade(color, 1.18)} radius={.058} />
        <Rounded size={[w - .013, .025, baseD - .165]} at={[x, .48, .044]} color={color} radius={.055} surface="fabric" roughness={.94} />
        {!booth && <Rounded size={[w - .018, .335, .147]} at={[x, .645, -.293]} rotation={[-.15, 0, 0]} color={color} radius={.041} surface="fabric" roughness={.94} />}
      </group>;
    })}
    {booth ? Array.from({ length: Math.min(20, Math.round(baseW / .11)) }, (_, i) => <group key={i}>
      <Rounded size={[.089, .585, .044]} at={[(i - 7.5) * .108, .786, -.256]} color={shade(color, i % 2 ? .99 : 1.055)} radius={.023} surface="fabric" roughness={.94} />
    </group>) : [-1, 1].map(x => <group key={x}>
      <Rounded size={[.16, .34, baseD - .025]} at={[x * (baseW / 2 - .073), .516, 0]} color={color} radius={.055} surface="fabric" roughness={.94} />
      <Rounded size={[.139, .012, baseD - .059]} at={[x * (baseW / 2 - .073), .669, .008]} color={shade(color, 1.15)} radius={.035} />
      <group position={[x * .661, .6, -.152]} rotation={[.09, 0, x * -.22]}>
        <Rounded size={[.295, .306, .115]} color={accent} radius={.045} surface="fabric" roughness={.95} />
        <Tube points={[[-.12, -.124, .06], [-.12, .124, .06], [.12, .124, .06], [.12, -.124, .06], [-.12, -.124, .06]]} radius={.003} segments={8} color={shade(accent, .77)} />
      </group>
    </group>)}
  </group>;
}

function TableGrain({ width, depth, height, color, round, marble, terrace }: { width: number; depth: number; height: number; color: string; round: boolean; marble: boolean; terrace: boolean }) {
  const geometry = useMemo(() => {
    const positions: number[] = [], colors: number[] = [];
    const base = new Color(color);
    const inside = (x: number, z: number) => !round || (x / (width / 2)) ** 2 + (z / (depth / 2)) ** 2 < .975;
    function ribbon(x1: number, z1: number, x2: number, z2: number, size: number, tint: number) {
      if (!inside(x1, z1) || !inside(x2, z2)) return;
      positions.push(x1-size, 0, z1, x2+size, 0, z2, x2-size, 0, z2, x1-size, 0, z1, x1+size, 0, z1, x2+size, 0, z2);
      const c = base.clone().multiplyScalar(tint); for (let n = 0; n < 6; n++) colors.push(c.r, c.g, c.b);
    }
    if (marble) {
      for (let i = 0; i < 5; i++) {
        const origin = (i / 5 - .4) * width;
        for (let j = 0; j < 8; j++) {
          const z1 = (j / 8 - .5) * depth * .97, z2 = ((j + 1) / 8 - .5) * depth * .97;
          const x1 = origin + Math.sin(j * .65 + i * 2.1) * width * .16, x2 = origin + Math.sin((j + 1) * .65 + i * 2.1) * width * .16;
          ribbon(x1, z1, x2, z2, .0025 + i % 2 * .002, i % 2 ? .8 : .67);
        }
      }
    } else {
      const boards = Math.max(4, Math.min(18, Math.round(width / (terrace ? .105 : .21))));
      for (let i = 1; i < boards; i++) {
        const x = (i / boards - .5) * width;
        const length = (round ? depth * Math.sqrt(1 - (x / (width / 2)) ** 2) : depth) * .975;
        ribbon(x, -length / 2, x, length / 2, terrace ? .008 : .0025, .47);
      }
      for (let i = 0; i < 32; i++) {
        const x = (((i * 13) % 37) / 37 - .5) * width * .9, z = Math.sin(i * 3.1) * depth * .2;
        const length = depth * (.11 + i % 3 * .07);
        ribbon(x, z - length / 2, x + .006, z + length / 2, .0015, i % 3 ? .84 : 1.19);
      }
    }
    const result = new BufferGeometry(); result.setAttribute('position', new Float32BufferAttribute(positions, 3)); result.setAttribute('color', new Float32BufferAttribute(colors, 3)); result.computeVertexNormals(); return result;
  }, [width, depth, color, round, marble, terrace]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={[0, height + .0025, 0]} receiveShadow><meshStandardMaterial vertexColors roughness={marble ? .31 : .7} side={2} /></mesh>;
}

function PlaceSetting({ at, angle, scale = 1, accent }: { at: Vec; angle: number; scale?: number; accent: string }) {
  return <group position={at} rotation={[0, angle, 0]} scale={[scale, 1, scale]}>
    <Rounded size={[.325, .005, .278]} at={[0, .003, 0]} radius={.03} color={shade(accent, .7)} surface="fabric" roughness={.95} />
    <Cylinder r={.114} bottom={.1} h={.015} at={[0, .018, -.014]} color={IVORY} surface="ceramic" segments={20} roughness={.26} />
    <Cylinder r={.088} h={.003} at={[0, .027, -.014]} color={studioMaterialTokens.placeSettingCylinderColor} segments={20} roughness={.37} />
    <Cylinder r={.082} h={.004} at={[0, .029, -.014]} color={IVORY} surface="ceramic" segments={20} roughness={.26} />
    <Rounded size={[.095, .008, .135]} at={[0, .037, -.01]} radius={.003} rotation={[0, .14, 0]} color={studioMaterialTokens.placeSettingRoundedColor} surface="fabric" roughness={.95} />
    <Block size={[.007, .0015, .11]} at={[.012, .042, -.01]} rotation={[0, .14, 0]} color={studioMaterialTokens.placeSettingBlockColor} />
    {[-1, 1].map(side => <group key={side} position={[side * .144, .012, -.014]}>
      <Rounded size={[.012, .008, .081]} at={[0, 0, .037]} radius={.004} color={GOLD} metalness={.73} roughness={.3} />
      <Block size={[side < 0 ? .016 : .023, .005, .065]} at={[side > 0 ? .005 : 0, 0, -.032]} color={GOLD} metalness={.73} />
      {side < 0 && [-1, 0, 1].map(i => <Block key={i} size={[.003, .004, .027]} at={[i * .006, 0, -.073]} color={GOLD} metalness={.7} />)}
    </group>)}
    <group position={[.114, 0, -.138]}>
      <Cylinder r={.048} h={.006} at={[0, .008, 0]} color={IVORY} surface="ceramic" roughness={.26} segments={14} />
      <Cylinder r={.029} bottom={.023} h={.054} at={[0, .038, 0]} color={IVORY} surface="ceramic" roughness={.26} segments={12} />
      <Cylinder r={.023} h={.002} at={[0, .067, 0]} color={studioMaterialTokens.placeSettingCylinderColor2} roughness={.28} segments={12} />
      <Tube points={[[.025, .059, 0], [.042, .059, 0], [.043, .024, 0], [.026, .025, 0]]} radius={.005} segments={6} color={IVORY} roughness={.3} />
    </group>
  </group>;
}

function Centrepiece({ height, terrace, color }: { height: number; terrace: boolean; color: string }) {
  return <group position={[0, height, 0]}>
    <Cylinder r={.124} h={.012} at={[0, .008, 0]} color={GOLD} metalness={.5} segments={20} />
    <Cylinder r={.067} bottom={.049} h={.135} at={[.015, .084, -.024]} color={color} surface="ceramic" roughness={.32} segments={14} />
    <Cylinder r={.039} h={.016} at={[.015, .158, -.024]} color={GOLD} metalness={.5} segments={12} />
    {Array.from({ length: terrace ? 8 : 5 }, (_, i) => <group key={i} rotation={[0, i * 2.4, 0]}>
      <Tube points={[[.015, .159, -.024], [.036, .231, -.029], [.065, .281 + i % 3 * .022, -.018]]} radius={.003} segments={4} color={studioMaterialTokens.centrepieceTubeColor} />
      <Bead at={[.046, .234, -.019]} scale={[.029, .045, .006]} rotation={[0, 0, -.51]} color={i % 2 ? studioMaterialTokens.centrepieceBeadColor : studioMaterialTokens.centrepieceBeadColor2} />
      {terrace ? <Bead at={[.067, .289 + i % 3 * .018, -.019]} scale={[.03, .05, .006]} rotation={[0, 0, -.64]} color={studioMaterialTokens.centrepieceBeadColor3} /> : <group position={[.065, .289 + i % 3 * .022, -.018]}>
        {[0, 1, 2, 3].map(p => <Bead key={p} at={[Math.sin(p * Math.PI / 2) * .014, 0, Math.cos(p * Math.PI / 2) * .014]} scale={[.019, .009, .019]} color={i % 2 ? studioMaterialTokens.centrepieceBeadColor4 : studioMaterialTokens.centrepieceBeadColor5} />)}
        <Bead at={[0, .006, 0]} scale={[.009, .006, .009]} color={studioMaterialTokens.centrepieceBeadColor6} />
      </group>}
    </group>)}
    <Cylinder r={.027} h={.073} at={[-.064, .052, .044]} color={studioMaterialTokens.centrepieceCylinderColor} roughness={.38} segments={12} />
    <Bead at={[-.064, .1, .044]} scale={[.007, .014, .007]} color={studioMaterialTokens.centrepieceBeadColor7} />
  </group>;
}

function DiningTable({ appearance, width, depth }: StudioSeatingProps) {
  const { variant, material, color, accent, height, shape } = appearance;
  const round = shape === 'round', terrace = variant === 'table-terrace', banquet = variant === 'table-banquet';
  const marble = material === 'marble', isMetal = material === 'metal';
  const frame = ['walnut', 'oak'].includes(material) ? shade(color, .71) : METAL;
  const tabletopSurface: SurfaceKind = isMetal ? 'steel' : marble || material === 'concrete' ? 'stone' : 'wood';
  const frameSurface: SurfaceKind = ['walnut', 'oak'].includes(material) ? 'wood' : 'steel';
  const h = Math.max(.2, height), thickness = marble ? .052 : .06;
  const seats = useMemo(() => studioTableSeats(width, depth, appearance.seats, round), [width, depth, appearance.seats, round]);
  const chairKind: ChairVariant = terrace ? 'chair-terrace' : variant === 'table-marble' ? 'chair-velvet' : banquet ? 'chair-industrial' : 'chair-bistro';
  const chairWidth = seats.length > 8 ? .415 : .48;
  const settingsScale = Math.min(1, Math.max(.52, Math.min(width, depth) / .95), seats.length > 6 ? .8 : 1);
  return <group>
    {round ? <group scale={[1, 1, depth / width]}>
      <Cylinder r={width / 2 + .003} h={.022} at={[0, h - thickness + .003, 0]} color={terrace ? frame : GOLD} metalness={terrace ? .2 : .55} segments={40} />
      <Cylinder r={width / 2} h={thickness} at={[0, h - thickness / 2, 0]} color={color} surface={tabletopSurface} roughness={marble ? .23 : material === 'concrete' ? .75 : .46} metalness={isMetal ? .7 : 0} segments={40} />
    </group> : <>
      <Rounded size={[width + .007, .023, depth + .007]} at={[0, h - thickness + .003, 0]} color={terrace ? frame : GOLD} metalness={terrace ? .2 : .55} radius={.045} />
      <Rounded size={[width, thickness, depth]} at={[0, h - thickness / 2, 0]} color={color} radius={.045} surface={tabletopSurface} roughness={marble ? .23 : material === 'concrete' ? .75 : .46} metalness={isMetal ? .7 : 0} />
    </>}
    {(['walnut', 'oak', 'marble'].includes(material)) && <TableGrain width={width} depth={depth} height={h} color={color} round={round} marble={marble} terrace={terrace} />}
    {round ? <>
      <Cylinder r={Math.min(width, depth) * .195} h={.036} at={[0, .024, 0]} color={frame} metalness={.35} segments={24} />
      <Cylinder r={.079} bottom={.113} h={h - .115} at={[0, (h - .115) / 2 + .052, 0]} color={frame} surface={frameSurface} metalness={frameSurface === 'steel' ? .62 : 0} segments={14} />
      <Cylinder r={.089} h={.045} at={[0, .074, 0]} color={GOLD} metalness={.6} segments={14} />
      {[-1, 1].flatMap(x => [-1, 1].map(z => <Tube key={`${x}:${z}`} points={[[0, .13, 0], [x * width * .13, .069, z * depth * .13], [x * width * .23, .036, z * depth * .23]]} radius={.017} segments={5} color={frame} />))}
    </> : <>
      <Block size={[width * .83, .082, depth * .76]} at={[0, h - .114, 0]} color={frame} surface={frameSurface} metalness={frameSurface === 'steel' ? .62 : 0} />
      {[-1, 1].flatMap(x => [-1, 1].map(z => <group key={`${x}:${z}`}>
        <Cylinder r={banquet || terrace ? .029 : .035} bottom={.023} h={h - .105} at={[x * width * .375, (h - .105) / 2 + .026, z * depth * .329]} rotation={[z * .035, 0, -x * .035]} color={frame} metalness={terrace || banquet ? .48 : 0} segments={8} />
        <Cylinder r={.024} h={.035} at={[x * width * .383, .021, z * depth * .338]} color={terrace ? METAL : GOLD} metalness={.5} segments={8} />
      </group>))}
      {banquet && <Tube points={[[-width * .372, .205, 0], [width * .372, .205, 0]]} radius={.022} segments={1} color={frame} metalness={.5} />}
    </>}
    {seats.map((seat, i) => <group key={i}>
      <group position={[seat.x, 0, seat.z]} rotation={[0, seat.angle, 0]}>
        <DetailedChair variant={chairKind} color={accent} accent={accent} frame={frame} width={chairWidth} depth={.47} height={.84} material={material} />
      </group>
      <PlaceSetting at={[seat.px, h, seat.pz]} angle={seat.angle} scale={settingsScale} accent={accent} />
    </group>)}
    <Centrepiece height={h} terrace={terrace} color={shade(accent, .8)} />
  </group>;
}

/** Return null for an unknown variant so the caller can keep its original model. */
export const StudioSeating = memo(function StudioSeating({ appearance, width, depth, occupiedSeats, guestSeed, guestIndices }: StudioSeatingProps) {
  const variant = appearance.variant;
  if (!variant || !(SEATING_VARIANTS as readonly string[]).includes(variant)) return null;
  const frame = appearance.material === 'metal' ? appearance.color : ['oak', 'walnut'].includes(appearance.material) ? appearance.color : METAL;
  const frameSurface: SurfaceKind = ['oak', 'walnut'].includes(appearance.material) ? 'wood' : 'steel';
  const key = [variant, appearance.material, appearance.color, appearance.accent, appearance.height, appearance.shape, appearance.seats, width, depth].join('|');
  const isTable = variant.startsWith('table-');
  const content = isTable ? <DiningTable appearance={appearance} width={width} depth={depth} />
    : variant === 'stool-bar' ? <BarStool width={width} depth={depth} height={appearance.height} color={appearance.color} accent={appearance.accent} frame={frame} frameSurface={frameSurface} />
      : variant === 'bench-booth' || variant === 'sofa-lounge' ? <Lounge width={width} depth={depth} height={appearance.height} color={appearance.color} accent={appearance.accent} frame={frame} frameSurface={frameSurface} booth={variant === 'bench-booth'} />
        : <DetailedChair variant={variant as ChairVariant} width={width} depth={depth} height={appearance.height} color={appearance.color} accent={appearance.accent} frame={frame} material={appearance.material} />;
  // Arrivals, transfers and departures only change the people. Rebuilding all
  // chairs, tableware and the table for each guest used to block the UI during
  // live operation. Keep furniture and people in separate material batches.
  const seats = isTable ? studioTableSeats(width, depth, appearance.seats, appearance.shape === 'round') : [];
  const guests = Math.min(seats.length, Math.max(0, Math.floor(Number.isFinite(occupiedSeats) ? occupiedSeats! : 0)));
  const guestKey = JSON.stringify([width, depth, appearance.seats, appearance.shape, guests, guestSeed ?? 'mawall', guestIndices]);
  return <group>
    <StudioSeatingBatch cacheKey={key}>{content}</StudioSeatingBatch>
    {guests > 0 && <StudioSeatingBatch cacheKey={guestKey}>
      {seats.slice(0, guests).map((seat, index) => <group key={index} position={[seat.x, 0, seat.z]} rotation={[0, seat.angle, 0]}>
        <StudioSeatedGuest index={guestIndices?.[index] ?? index} seed={guestSeed} />
      </group>)}
    </StudioSeatingBatch>}
  </group>;
});
