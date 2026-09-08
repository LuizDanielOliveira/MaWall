import studioMaterialTokens from './studio-materials/furniture.json';
import { useEffect, useMemo } from 'react';
import { BufferGeometry, Color, ExtrudeGeometry, Float32BufferAttribute, Shape } from 'three';
import { furnitureBoxSegments, subdivideFurnitureFaces } from './subdivide-furniture-faces';
import { StudioSeatedGuest } from './StudioArcadeAvatar';

/** Every model stands on y=0 and uses metres. The front faces +Z. */
export type FurnitureKind =
  | 'table' | 'chair' | 'plant' | 'bar' | 'cashier' | 'kitchen'
  | 'sofa' | 'wall' | 'door' | 'decoration' | 'stairs' | 'window' | 'divider';
export type FurnitureMaterial =
  | 'walnut' | 'oak' | 'wood' | 'marble' | 'stone'
  | 'metal' | 'fabric' | 'paint' | 'concrete';
export type TableShape = 'round' | 'square' | 'rect';
export interface FurnitureModelProps {
  kind: FurnitureKind;
  width: number;
  depth: number;
  height?: number;
  material?: FurnitureMaterial;
  color?: string;
  /** Secondary finish; for dining tables this is the chair upholstery. */
  accent?: string;
  seats?: number;
  /** Known seated guests only. Undefined/0 never invents occupancy. */
  occupiedSeats?: number;
  guestSeed?: string | number;
  guestIndices?: number[];
  shape?: TableShape;
}

type Vec3 = [number, number, number];
interface Finish { color: string; roughness: number; metalness: number }
type Dimensions = Omit<FurnitureModelProps, 'kind'>;
const BRASS = studioMaterialTokens.brass;
const WALNUT = studioMaterialTokens.walnut;
const FOREST = studioMaterialTokens.forest;
const IVORY = studioMaterialTokens.ivory;

const PALETTE: Record<FurnitureMaterial, Finish> = {
  walnut: { color: WALNUT, roughness: 0.58, metalness: 0 },
  oak: { color: studioMaterialTokens.paletteColor, roughness: 0.66, metalness: 0 },
  wood: { color: WALNUT, roughness: 0.6, metalness: 0 },
  marble: { color: studioMaterialTokens.paletteColor2, roughness: 0.26, metalness: 0.06 },
  stone: { color: studioMaterialTokens.paletteColor3, roughness: 0.86, metalness: 0 },
  concrete: { color: studioMaterialTokens.paletteColor4, roughness: 0.94, metalness: 0 },
  metal: { color: studioMaterialTokens.paletteColor5, roughness: 0.32, metalness: 0.78 },
  fabric: { color: FOREST, roughness: 0.96, metalness: 0 },
  paint: { color: studioMaterialTokens.paletteColor6, roughness: 0.73, metalness: 0 },
};

function finish(material: FurnitureMaterial = 'walnut', color?: string): Finish {
  const base = PALETTE[material] ?? PALETTE.walnut;
  return { ...base, color: color || base.color };
}
function Surface({ color, roughness = 0.7, metalness = 0 }: Partial<Finish> & { color: string }) {
  return <meshStandardMaterial color={color} roughness={roughness} metalness={metalness} />;
}
interface BlockProps extends Partial<Finish> {
  size: Vec3;
  position?: Vec3;
  rotation?: Vec3;
  color: string;
  radius?: number;
}

/** Rounded horizontal corners and a small bevel catch the room lighting. */
function RoundedBlock({ size, position, rotation, radius = 0.04, ...surface }: BlockProps) {
  const [width, height, depth] = size;
  const geometry = useMemo(() => {
    const r = Math.min(radius, width * 0.45, depth * 0.45);
    const x = -width / 2;
    const y = -depth / 2;
    const shape = new Shape();
    shape.moveTo(x + r, y);
    shape.lineTo(x + width - r, y);
    shape.quadraticCurveTo(x + width, y, x + width, y + r);
    shape.lineTo(x + width, y + depth - r);
    shape.quadraticCurveTo(x + width, y + depth, x + width - r, y + depth);
    shape.lineTo(x + r, y + depth);
    shape.quadraticCurveTo(x, y + depth, x, y + depth - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    const bevel = Math.min(height * 0.15, r * 0.22, 0.012);
    const result = new ExtrudeGeometry(shape, {
      depth: Math.max(0.001, height - bevel * 2),
      bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
      bevelSegments: 1, curveSegments: 4, steps: 1,
    });
    result.rotateX(-Math.PI / 2);
    result.translate(0, -height / 2 + bevel, 0);
    const refined = Math.max(width, height, depth) > 1.4 ? subdivideFurnitureFaces(result, .55, 640) : result;
    if (refined !== result) result.dispose();
    return refined;
  }, [width, height, depth, radius]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={position} rotation={rotation} castShadow receiveShadow>
    <Surface {...surface} />
  </mesh>;
}
function Box({ size, position, rotation, ...surface }: Omit<BlockProps, 'radius'>) {
  return <mesh position={position} rotation={rotation} castShadow receiveShadow>
    <boxGeometry args={[...size, ...furnitureBoxSegments(...size)]} />
    <Surface {...surface} />
  </mesh>;
}
interface CylinderProps extends Partial<Finish> {
  radius: number;
  height: number;
  radiusBottom?: number;
  position?: Vec3;
  rotation?: Vec3;
  color: string;
  segments?: number;
}
function Cylinder({ radius, radiusBottom = radius, height, position, rotation, segments = 20, ...surface }: CylinderProps) {
  return <mesh position={position} rotation={rotation} castShadow receiveShadow>
    <cylinderGeometry args={[radius, radiusBottom, height, segments]} />
    <Surface {...surface} />
  </mesh>;
}
function Ellipsoid({ position, scale, color, rotation }: { position: Vec3; scale: Vec3; color: string; rotation?: Vec3 }) {
  return <mesh position={position} scale={scale} rotation={rotation} castShadow receiveShadow>
    <sphereGeometry args={[1, 10, 7]} />
    <Surface color={color} roughness={0.82} />
  </mesh>;
}

function CurvedChairBack({ color }: { color: string }) {
  const geometry = useMemo(() => {
    const shape = new Shape();
    const start = Math.PI * 0.12;
    const end = Math.PI * 0.88;
    shape.absarc(0, 0, 0.272, start, end, false);
    shape.absarc(0, 0, 0.213, end, start, true);
    shape.closePath();
    const result = new ExtrudeGeometry(shape, {
      depth: 0.295, bevelEnabled: true, bevelSize: 0.009,
      bevelThickness: 0.008, bevelSegments: 1, curveSegments: 7, steps: 1,
    });
    result.rotateX(-Math.PI / 2);
    return result;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={[0, 0.53, 0.025]} castShadow receiveShadow>
    <Surface color={color} roughness={0.92} />
  </mesh>;
}

export interface ChairProps extends Dimensions { frameColor?: string }
export function Chair({ width = 0.46, depth = 0.48, height = 0.84, color = FOREST, accent = BRASS, frameColor = WALNUT }: ChairProps) {
  return <group scale={[width / 0.46, height / 0.84, depth / 0.48]}>
    {([-1, 1] as const).flatMap(x => ([-1, 1] as const).map(z => (
      <group key={`${x}-${z}`}>
        <Cylinder radius={0.027} radiusBottom={0.019} height={0.43}
          position={[x * 0.164, 0.245, z * 0.154]}
          rotation={[z * 0.055, 0, -x * 0.055]} color={frameColor} segments={8} />
        <Cylinder radius={0.018} height={0.05} position={[x * 0.176, 0.037, z * 0.166]}
          color={accent} roughness={0.35} metalness={0.7} segments={8} />
      </group>
    )))}
    <RoundedBlock size={[0.425, 0.037, 0.42]} position={[0, 0.448, 0]} radius={0.07} color={frameColor} />
    <RoundedBlock size={[0.419, 0.081, 0.405]} position={[0, 0.484, 0.008]} radius={0.07} color={color} roughness={0.97} />
    {[-1, 1].map(side => <Cylinder key={side} radius={0.016} height={0.305}
      position={[side * 0.205, 0.602, -0.12]} rotation={[-0.09, 0, side * 0.045]}
      color={frameColor} segments={8} />)}
    <CurvedChairBack color={color} />
    <RoundedBlock size={[0.29, 0.255, 0.032]} position={[0, 0.679, -0.204]}
      rotation={[-0.055, 0, 0]} radius={0.021} color={color} roughness={0.96} />
    {[-1, 1].map(side => <Box key={`seam-${side}`} size={[0.006, 0.217, 0.005]}
      position={[side * 0.127, 0.68, -0.184]} color={new Color(color).multiplyScalar(1.14).getStyle()} />)}
    <Box size={[0.255, 0.007, 0.005]} position={[0, 0.79, -0.182]}
      color={new Color(color).multiplyScalar(1.12).getStyle()} />
  </group>;
}

/** Geometric grain survives software rendering and follows the chosen wood colour. */
function WoodGrain({ width, depth, color, round = false, y = 0 }: { width: number; depth: number; color: string; round?: boolean; y?: number }) {
  const geometry = useMemo(() => {
    const vertices: number[] = [];
    const colors: number[] = [];
    const base = new Color(color);
    const strip = (x: number, z: number, w: number, length: number, tint: number) => {
      const c = base.clone().multiplyScalar(tint);
      vertices.push(x-w/2,0,z-length/2, x+w/2,0,z+length/2, x+w/2,0,z-length/2,
        x-w/2,0,z-length/2, x-w/2,0,z+length/2, x+w/2,0,z+length/2);
      for (let i=0;i<6;i++) colors.push(c.r,c.g,c.b);
    };
    for (let i=1;i<6;i++) {
      const x=(i/6-.5)*width;
      const length=round ? depth*Math.sqrt(1-(x/(width/2))**2)*.97 : depth*.97;
      strip(x,0,.006,length,.67);
      strip(x+.007,0,.004,length,1.14);
    }
    for (let i=0;i<25;i++) {
      const x=(((i*17)%29)/29-.5)*width*.91;
      const length=(round ? depth*Math.sqrt(1-(x/(width/2))**2) : depth)*(.18+(i%4)*.16);
      const z=Math.sin(i*1.73)*(depth-length)*.38;
      strip(x,z,.002+(i%3)*.0015,length,i%3===0?1.12:.85);
    }
    const result=new BufferGeometry();
    result.setAttribute('position',new Float32BufferAttribute(vertices,3));
    result.setAttribute('color',new Float32BufferAttribute(colors,3));
    result.computeVertexNormals();
    return result;
  },[width,depth,color,round]);
  useEffect(()=>()=>geometry.dispose(),[geometry]);
  return <mesh geometry={geometry} position={[0,y,0]} receiveShadow><meshStandardMaterial vertexColors roughness={.58}/></mesh>;
}

function TableCentre({ height }: { height: number }) {
  return <group position={[0, height, 0]}>
    <Cylinder radius={0.125} height={0.012} position={[0, 0.007, 0]} color={studioMaterialTokens.tableCentreCylinderColor} segments={20} />
    <Cylinder radius={0.122} height={0.007} position={[0, 0.016, 0]} color={BRASS} metalness={0.62} roughness={0.38} segments={20} />
    <group position={[0.047, 0.02, -0.025]}>
      <Cylinder radius={0.048} radiusBottom={0.037} height={0.105} position={[0, 0.058, 0]} color={studioMaterialTokens.tableCentreCylinderColor2} metalness={0.5} segments={12} />
      <Cylinder radius={0.039} height={0.007} position={[0, 0.113, 0]} color={studioMaterialTokens.tableCentreCylinderColor3} segments={12} />
      {Array.from({length:7},(_,i)=><group key={i} rotation={[0,i*2.4,0]}>
        <Cylinder radius={0.003} height={0.145+(i%3)*.025} position={[.016,.177,0]} rotation={[0,0,-.14]} color={studioMaterialTokens.tableCentreCylinderColor4} segments={5}/>
        <Ellipsoid position={[.028,.224+(i%3)*.022,0]} scale={[.023,.055,.009]} rotation={[0,0,-.5]} color={i%2?studioMaterialTokens.tableCentreEllipsoidColor:studioMaterialTokens.tableCentreEllipsoidColor2}/>
        <Ellipsoid position={[-.009,.184+(i%2)*.021,0]} scale={[.019,.037,.008]} rotation={[0,0,.6]} color={studioMaterialTokens.tableCentreEllipsoidColor3}/>
      </group>)}
    </group>
    <group position={[-.066,.02,.04]}>
      <Cylinder radius={.034} height={.009} position={[0,.005,0]} color={BRASS} metalness={.7} segments={12}/>
      <Cylinder radius={.03} height={.095} position={[0,.056,0]} color={studioMaterialTokens.tableCentreCylinderColor5} metalness={.3} roughness={.22} segments={12}/>
      <Cylinder radius={.026} height={.032} position={[0,.097,0]} color={studioMaterialTokens.tableCentreCylinderColor6} segments={12}/>
      <Ellipsoid position={[0,.121,0]} scale={[.009,.018,.009]} color={studioMaterialTokens.tableCentreEllipsoidColor4}/>
      {[0,1,2,3].map(i=><Box key={i} size={[.005,.108,.005]} position={[Math.sin(i*Math.PI/2)*.031,.059,Math.cos(i*Math.PI/2)*.031]} color={BRASS} metalness={.6}/>)}
    </group>
  </group>;
}

/** width/depth are tabletop dimensions; chairs extend about 0.45m past each side. */
export function DiningTable({ width = 1.05, depth = 1.05, height = 0.74, material = 'walnut', color, accent = FOREST, seats = 4, occupiedSeats = 0, guestSeed, guestIndices, shape = 'round' }: Dimensions) {
  const top = finish(material, color);
  const frameColor = ['walnut', 'oak', 'wood'].includes(material) ? top.color : studioMaterialTokens.frameColor;
  const count = Math.max(0, Math.min(16, Math.round(seats)));
  const guestCount = Math.max(0, Math.min(count, Math.floor(Number.isFinite(occupiedSeats) ? occupiedSeats : 0)));
  const round = shape === 'round';
  const chairWidth = count > 8 ? 0.39 : 0.43;
  const positions = useMemo(() => {
    if (round) return Array.from({ length: count }, (_, index) => {
      const angle = index / count * Math.PI * 2;
      return { x: Math.sin(angle) * (width / 2 + 0.245), z: Math.cos(angle) * (depth / 2 + 0.245), angle: angle + Math.PI };
    });
    const endCount = count >= 4 ? 1 : 0;
    const longCount = count - endCount * 2;
    const frontCount = Math.ceil(longCount / 2);
    const backCount = Math.floor(longCount / 2);
    const result: { x: number; z: number; angle: number }[] = [];
    for (let i = 0; i < frontCount; i++) result.push({ x: ((i + 0.5) / frontCount - 0.5) * width * 0.84, z: depth / 2 + 0.245, angle: Math.PI });
    for (let i = 0; i < backCount; i++) result.push({ x: ((i + 0.5) / backCount - 0.5) * width * 0.84, z: -depth / 2 - 0.245, angle: 0 });
    if (endCount) result.push({ x: -width / 2 - 0.245, z: 0, angle: Math.PI / 2 }, { x: width / 2 + 0.245, z: 0, angle: -Math.PI / 2 });
    return result;
  }, [round, count, width, depth]);
  return <group>
    {round ? <group scale={[1, 1, depth / width]}>
      <Cylinder radius={width / 2 + 0.007} height={0.018} position={[0, height - 0.054, 0]} color={BRASS} roughness={0.38} metalness={0.55} segments={40} />
      <Cylinder radius={width / 2} height={0.06} position={[0, height - 0.03, 0]} {...top} segments={48} />
    </group> : <>
      <RoundedBlock size={[width, 0.024, depth]} position={[0, height - 0.054, 0]} radius={0.055} color={BRASS} metalness={0.45} roughness={0.4} />
      <RoundedBlock size={[width, 0.058, depth]} position={[0, height - 0.029, 0]} radius={0.055} {...top} />
    </>}
    {['walnut','oak','wood'].includes(material) && <WoodGrain width={width} depth={depth} color={frameColor} round={round} y={height+.001} />}
    {round ? <>
      <Cylinder radius={Math.min(width, depth) * 0.115} radiusBottom={Math.min(width, depth) * 0.155} height={height - 0.12}
        position={[0, (height - 0.12) / 2 + 0.055, 0]} color={frameColor} segments={16} />
      <Cylinder radius={Math.min(width, depth) * 0.245} height={0.045} position={[0, 0.031, 0]} color={studioMaterialTokens.diningTableCylinderColor} segments={32} />
      <Cylinder radius={Math.min(width, depth) * 0.125} height={0.06} position={[0, 0.086, 0]} color={BRASS} metalness={0.65} roughness={0.35} />
    </> : <>
      <Box size={[width * 0.79, 0.065, depth * 0.76]} position={[0, height - 0.106, 0]} color={frameColor} />
      {([-1, 1] as const).flatMap(x => ([-1, 1] as const).map(z => <group key={`${x}-${z}`}>
        <Cylinder radius={0.038} radiusBottom={0.026} height={height - 0.11}
          position={[x * width * 0.355, (height - 0.11) / 2 + 0.026, z * depth * 0.335]}
          rotation={[z * 0.035, 0, -x * 0.035]} color={frameColor} segments={8} />
        <Cylinder radius={0.029} height={0.045} position={[x * width * 0.367, 0.024, z * depth * 0.347]}
          color={BRASS} metalness={0.55} roughness={0.4} segments={8} />
      </group>))}
    </>}
    {positions.map((seat, index) => <group key={index} position={[seat.x, 0, seat.z]} rotation={[0, seat.angle, 0]}>
      <Chair width={chairWidth} depth={0.43} height={0.81} color={accent} frameColor={frameColor} />
      {index < guestCount && <StudioSeatedGuest index={guestIndices?.[index] ?? index} seed={guestSeed} />}
    </group>)}
    <TableCentre height={height} />
  </group>;
}

export function Plant({ width = 0.58, depth = 0.58, height = 1.05, color = studioMaterialTokens.plant, accent = studioMaterialTokens.plant2 }: Dimensions) {
  return <group scale={[width / 0.58, height / 1.05, depth / 0.58]}>
    <Cylinder radius={0.177} radiusBottom={0.125} height={0.3} position={[0, 0.165, 0]} color={color} segments={14} />
    <Cylinder radius={0.183} height={0.025} position={[0, 0.302, 0]} color={BRASS} roughness={0.4} metalness={.45} segments={14}/>
    <Cylinder radius={0.153} height={0.009} position={[0, 0.321, 0]} color={studioMaterialTokens.plantCylinderColor} segments={14}/>
    <Cylinder radius={.132} height={.018} position={[0,.019,0]} color={BRASS} metalness={.45} segments={14}/>
    {Array.from({ length: 13 }, (_, index) => {
      const angle = index * 2.39996;
      const tall = index % 4 === 0;
      const leafY = tall ? .89 : .56 + (index % 4) * .072;
      const distance = tall ? .06 : .18 + (index%2)*.04;
      return <group key={index} rotation={[0, angle, 0]}>
        <Cylinder radius={0.005} radiusBottom={0.007} height={leafY - 0.3}
          position={[distance / 2, (leafY + 0.3) / 2, 0]} rotation={[0, 0, tall ? -0.12 : -0.36]}
          color={studioMaterialTokens.plantCylinderColor2} segments={5} />
        <Ellipsoid position={[distance, leafY, 0]} scale={[.07, tall ? .15 : .13, .016]}
          rotation={[0.13, 0, tall ? -0.28 : -0.85]} color={index % 3 === 0 ? studioMaterialTokens.plantEllipsoidColor : accent} />
        <Ellipsoid position={[distance*.56,leafY-.115,.018]} scale={[.049,.095,.013]}
          rotation={[.05,.4,.65]} color={index%2?studioMaterialTokens.plantEllipsoidColor2:studioMaterialTokens.plantEllipsoidColor3}/>
      </group>;
    })}
  </group>;
}

function Bottle({ position, color, height = 0.22 }: { position: Vec3; color: string; height?: number }) {
  return <group position={position} scale={[1, height / 0.22, 1]}>
    <Cylinder radius={0.038} radiusBottom={0.035} height={0.148} position={[0, 0.078, 0]} color={color} roughness={0.27} segments={8} />
    <Cylinder radius={0.014} radiusBottom={0.036} height={0.036} position={[0, 0.163, 0]} color={color} roughness={0.27} segments={8} />
    <Cylinder radius={0.014} height={0.049} position={[0, 0.195, 0]} color={color} roughness={0.27} segments={10} />
    <Cylinder radius={0.0146} height={0.018} position={[0, 0.222, 0]} color={BRASS} metalness={0.35} segments={10} />
    <Cylinder radius={0.0386} height={0.057} position={[0, 0.089, 0]} color={IVORY} roughness={0.88} segments={8} />
  </group>;
}

function PlateStack({ position, radius = .105, count = 4 }: { position: Vec3; radius?: number; count?: number }) {
  return <group position={position}>{Array.from({length:count},(_,i)=><Cylinder key={i}
    radius={radius} radiusBottom={radius*.9} height={.014} position={[0,.01+i*.018,0]} color={i%2?IVORY:studioMaterialTokens.plateStackCylinderColor} segments={12}/>)}</group>;
}
function Mug({ position, color = IVORY }: { position: Vec3; color?: string }) {
  return <group position={position}>
    <Cylinder radius={.039} radiusBottom={.031} height={.057} position={[0,.033,0]} color={color} segments={10}/>
    <Cylinder radius={.032} height={.003} position={[0,.062,0]} color={studioMaterialTokens.mugCylinderColor} segments={10}/>
    <Box size={[.025,.01,.015]} position={[.044,.05,0]} color={color}/>
    <Box size={[.01,.032,.015]} position={[.052,.035,0]} color={color}/>
    <Box size={[.025,.01,.015]} position={[.044,.02,0]} color={color}/>
  </group>;
}
function EspressoMachine() {
  return <group>
    <RoundedBlock size={[.56,.035,.32]} position={[0,.023,0]} color={studioMaterialTokens.espressoMachineRoundedBlockColor} radius={.018}/>
    <Box size={[.52,.115,.29]} position={[0,.095,-.025]} color={studioMaterialTokens.espressoMachineBoxColor} metalness={.75}/>
    <RoundedBlock size={[.53,.225,.23]} position={[0,.253,-.055]} color={studioMaterialTokens.espressoMachineRoundedBlockColor2} metalness={.62} roughness={.32} radius={.016}/>
    <Box size={[.535,.035,.244]} position={[0,.365,-.055]} color={studioMaterialTokens.espressoMachineBoxColor2} metalness={.7}/>
    <Box size={[.49,.096,.018]} position={[0,.255,.069]} color={studioMaterialTokens.espressoMachineBoxColor3}/>
    <Box size={[.39,.013,.077]} position={[0,.071,.126]} color={studioMaterialTokens.espressoMachineBoxColor4} metalness={.7}/>
    {[-1,1].map(side=><group key={side}>
      <Cylinder radius={.026} height={.02} position={[side*.135,.269,.083]} rotation={[Math.PI/2,0,0]} color={BRASS} metalness={.7} segments={10}/>
      <Cylinder radius={.025} height={.036} position={[side*.117,.191,.072]} color={studioMaterialTokens.espressoMachineCylinderColor} metalness={.7} segments={10}/>
      <Box size={[.022,.018,.103]} position={[side*.117,.18,.129]} color={studioMaterialTokens.espressoMachineBoxColor5}/>
      <Mug position={[side*.117,.082,.105]}/>
      <Mug position={[side*.155,.384,-.063]}/>
    </group>)}
    <Cylinder radius={.008} height={.18} position={[.237,.158,.068]} rotation={[0,0,-.18]} color={BRASS} metalness={.7} segments={6}/>
  </group>;
}
function BarStool({ position, color }: { position: Vec3; color: string }) {
  return <group position={position}>
    {[-1,1].flatMap(x=>[-1,1].map(z=><Cylinder key={`${x}-${z}`} radius={.017} radiusBottom={.013} height={.67}
      position={[x*.12,.35,z*.12]} rotation={[z*.1,0,-x*.1]} color={studioMaterialTokens.barStoolCylinderColor} segments={6}/>))}
    <Cylinder radius={.177} height={.071} position={[0,.709,0]} color={color} segments={16}/>
    <Cylinder radius={.168} height={.014} position={[0,.671,0]} color={BRASS} metalness={.55} segments={16}/>
    <Box size={[.26,.014,.014]} position={[0,.247,.14]} color={BRASS} metalness={.6}/>
    <Box size={[.26,.014,.014]} position={[0,.247,-.14]} color={BRASS} metalness={.6}/>
    <Box size={[.014,.014,.28]} position={[-.13,.247,0]} color={BRASS} metalness={.6}/>
    <Box size={[.014,.014,.28]} position={[.13,.247,0]} color={BRASS} metalness={.6}/>
  </group>;
}

export interface CounterProps extends Dimensions { variant?: 'bar' | 'cashier' | 'kitchen' }
export function Counter({ width = 2.2, depth = 0.66, height = 1.02, material = 'walnut', color, accent = studioMaterialTokens.counter, variant = 'bar' }: CounterProps) {
  const body = finish(material, color);
  const shade = new Color(body.color).multiplyScalar(.67).getStyle();
  const highlight = new Color(body.color).multiplyScalar(1.13).getStyle();
  const kitchen = variant === 'kitchen';
  const slats = Math.max(5, Math.min(36, Math.floor(width / .082)));
  const equipmentScale = Math.min(1, width / 2.5, depth / .63);
  const topColor = kitchen ? studioMaterialTokens.topColor : variant==='cashier' ? studioMaterialTokens.topColor2 : accent;
  return <group>
    <RoundedBlock size={[width-.04,.085,depth-.04]} position={[0,.048,0]} color={studioMaterialTokens.counterRoundedBlockColor} radius={.025}/>
    <RoundedBlock size={[width-.06,height-.15,depth-.055]} position={[0,(height-.15)/2+.083,0]} radius={.035} {...body}/>
    {!kitchen && <>
      <Box size={[width-.09,height-.24,.013]} position={[0,height/2,depth/2-.018]} color={shade}/>
      {Array.from({length:slats},(_,i)=><Box key={i} size={[(width-.14)/slats*.72,height-.255,.024]}
        position={[-width/2+.07+(i+.5)*(width-.14)/slats,height/2,depth/2-.004]} color={i%3===0?highlight:body.color} roughness={.67}/>)}
      <Box size={[width-.04,.014,depth]} position={[0,height-.099,0]} color={BRASS} metalness={.6}/>
      <Box size={[width-.04,.017,depth]} position={[0,.117,0]} color={BRASS} metalness={.6}/>
      {variant==='bar' && <>
        <Cylinder radius={.019} height={width-.1} position={[0,.21,depth/2+.07]} rotation={[0,0,Math.PI/2]} color={BRASS} metalness={.7} segments={10}/>
        {[-1,1].map(side=><Cylinder key={side} radius={.011} height={.105} position={[side*width*.39,.21,depth/2+.019]} rotation={[Math.PI/2,0,0]} color={BRASS} metalness={.65} segments={6}/>)}
      </>}
    </>}
    <RoundedBlock size={[width,.072,depth+.04]} position={[0,height-.035,0]} radius={.03} color={topColor} roughness={.3} metalness={kitchen?.58:.12}/>
    {variant==='bar' && <>
      <Box size={[width-.13,height*.95,.035]} position={[0,height*1.44,-depth/2+.055]} color={shade}/>
      {[1.16,1.56,1.95].map((level,index)=><group key={level}>
        <Box size={[width-.09,.042,depth*.24]} position={[0,height*level,-depth*.32]} color={body.color}/>
        <Box size={[width-.11,.012,.01]} position={[0,height*level+.007,-depth*.198]} color={BRASS} metalness={.65}/>
        {index<2 && Array.from({length:Math.max(4,Math.min(15,Math.floor(width/.18)))},(_,i)=>{
          const n=Math.max(4,Math.min(15,Math.floor(width/.18)));
          return <Bottle key={i} position={[-width*.43+(i+.5)*width*.86/n,height*level+.025,-depth*.32]}
            color={[studioMaterialTokens.counterBottleColor,studioMaterialTokens.counterBottleColor2,studioMaterialTokens.counterBottleColor3,studioMaterialTokens.counterBottleColor4,studioMaterialTokens.counterBottleColor5][i%5]} height={(.20+(i%4)*.019)*equipmentScale}/>;
        })}
      </group>)}
      {[-1,1].map(side=><Box key={side} size={[.027,height*.91,depth*.25]} position={[side*(width/2-.045),height*1.53,-depth*.32]} color={BRASS} metalness={.45}/>)}
      <group position={[width*.245,height+.002,depth*.085]} scale={equipmentScale}><EspressoMachine/></group>
      <group position={[-width*.245,height+.003,depth*.055]} scale={equipmentScale}>
        <Cylinder radius={.14} height={.013} position={[0,.008,0]} color={BRASS} metalness={.6} segments={16}/>
        <Bottle position={[-.045,.018,0]} color={studioMaterialTokens.counterBottleColor6} height={.225}/>
        <Mug position={[.066,.018,.035]}/>
      </group>
      <group position={[0,height+.003,depth*.1]} scale={equipmentScale}><PlateStack position={[0,0,0]} radius={.085} count={4}/></group>
      {Array.from({length:Math.max(2,Math.min(5,Math.floor(width/.66)))},(_,i)=>{
        const n=Math.max(2,Math.min(5,Math.floor(width/.66)));
        return <BarStool key={i} position={[((i+.5)/n-.5)*width*.85,0,depth/2+.30]} color={studioMaterialTokens.counterBarStoolColor}/>;
      })}
    </>}
    {variant==='cashier' && <>
      <Box size={[width*.73,height*.53,.022]} position={[0,height*.5,depth/2+.023]} color={studioMaterialTokens.counterBoxColor}/>
      <Box size={[width*.70,.012,.008]} position={[0,height*.76,depth/2+.038]} color={BRASS} metalness={.6}/>
      <Box size={[width*.70,.012,.008]} position={[0,height*.24,depth/2+.038]} color={BRASS} metalness={.6}/>
      {[-1,1].map(side=><Box key={side} size={[.012,height*.52,.008]} position={[side*width*.35,height*.5,depth/2+.038]} color={BRASS} metalness={.6}/>)}
      <group position={[0,height,0]} scale={Math.min(1,width/.85)}>
        {/* The decorative counter front is +Z; the operator reads from -Z. */}
        <group rotation={[0,Math.PI,0]}>
        <RoundedBlock size={[.29,.028,.22]} position={[0,.019,0]} radius={.015} color={studioMaterialTokens.counterRoundedBlockColor2}/>
        <Box size={[.06,.2,.044]} position={[0,.12,-.055]} rotation={[-.2,0,0]} color={studioMaterialTokens.counterBoxColor2} metalness={.6}/>
        <group position={[0,.254,-.024]} rotation={[-.25,0,0]}>
          <RoundedBlock size={[.38,.253,.035]} radius={.012} color={studioMaterialTokens.counterRoundedBlockColor3}/>
          <Box size={[.339,.211,.003]} position={[0,0,.02]} color={studioMaterialTokens.counterBoxColor3}/>
          <Box size={[.313,.031,.004]} position={[0,.08,.023]} color={studioMaterialTokens.counterBoxColor4}/>
          {[0,1,2].map(i=><Box key={i} size={[.175,.014,.004]} position={[-.05,.028-i*.036,.023]} color={studioMaterialTokens.counterBoxColor5}/>)}
          <Box size={[.063,.088,.004]} position={[.117,-.022,.023]} color={studioMaterialTokens.counterBoxColor6}/>
        </group>
        </group>
        <RoundedBlock size={[.125,.083,.14]} position={[.34,.048,.015]} radius={.012} color={studioMaterialTokens.counterRoundedBlockColor4}/>
        <Box size={[.083,.001,.15]} position={[.34,.092,.057]} color={IVORY}/>
        <RoundedBlock size={[.085,.032,.12]} position={[-.26,.022,.092]} rotation={[.14,0,0]} radius={.01} color={studioMaterialTokens.counterRoundedBlockColor5}/>
        <Box size={[.055,.002,.048]} position={[-.26,.04,.079]} color={studioMaterialTokens.counterBoxColor7}/>
      </group>
      <group position={[0,height,-depth/2+.11]} scale={Math.min(1,width/.85)}>
        <RoundedBlock size={[.29,.033,.16]} position={[0,.021,0]} radius={.008} color={studioMaterialTokens.counterRoundedBlockColor2}/>
        {[0,1,2].map(row=>[0,1,2,3,4,5,6].map(key=><Box key={`${row}-${key}`} size={[.026,.006,.024]} position={[(key-3)*.036,.041,(row-1)*.036]} color={studioMaterialTokens.counterBoxColor8}/>))}
        <Box size={[.13,.006,.014]} position={[0,.041,-.067]} color={studioMaterialTokens.counterBoxColor9}/>
      </group>
      <group position={[-width*.36,height,-depth*.17]} scale={Math.min(1,width/1.1)}>
        <Cylinder radius={.08} height={.015} position={[0,.01,0]} color={BRASS} metalness={.6}/>
        <Cylinder radius={.009} height={.3} position={[0,.16,0]} color={BRASS} metalness={.7} segments={8}/>
        <Cylinder radius={.045} radiusBottom={.102} height={.104} position={[0,.323,0]} color={studioMaterialTokens.counterCylinderColor} segments={12}/>
        <Cylinder radius={.094} height={.004} position={[0,.269,0]} color={studioMaterialTokens.counterCylinderColor2} segments={12}/>
      </group>
    </>}
    {kitchen && <group>
      <Box size={[width-.06,height*1.08,.039]} position={[0,height*1.55,-depth/2+.018]} color={studioMaterialTokens.counterBoxColor10} roughness={.75}/>
      {Array.from({length:5},(_,i)=><Box key={i} size={[width-.055,.013,.005]} position={[0,height*1.06+i*height*.215,-depth/2+.041]} color={studioMaterialTokens.counterBoxColor11}/>)}
      {Array.from({length:Math.max(3,Math.min(12,Math.floor(width/.3)))},(_,i)=>{
        const n=Math.max(3,Math.min(12,Math.floor(width/.3)));
        return <Box key={i} size={[.011,height*1.035,.005]} position={[-width/2+(i+1)*width/(n+1),height*1.55,-depth/2+.041]} color={studioMaterialTokens.counterBoxColor12}/>;
      })}
      {[-.29,-.035].map((x,i)=><group key={x}>
        <Box size={[width*.233,height*.61,.022]} position={[width*x,height*.415,depth/2-.012]} color={i===0?studioMaterialTokens.counterBoxColor13:studioMaterialTokens.counterBoxColor14} metalness={.4}/>
        {i===0 && <Box size={[width*.19,height*.35,.011]} position={[width*x,height*.414,depth/2+.003]} color={studioMaterialTokens.counterBoxColor15}/>}
        <Box size={[width*.15,.024,.03]} position={[width*x,height*.68,depth/2+.02]} color={studioMaterialTokens.counterBoxColor16} metalness={.65}/>
        {i===0 && [0,1].map(n=><Box key={n} size={[width*.17,.009,.006]} position={[width*x,height*(.35+n*.15),depth/2+.014]} color={studioMaterialTokens.counterBoxColor17} metalness={.65}/>)}
      </group>)}
      <Box size={[width*.62,.102,.039]} position={[-width*.17,height*.83,depth/2+.002]} color={studioMaterialTokens.counterBoxColor18} metalness={.55}/>
      {[0,1,2,3,4].map(i=><Cylinder key={i} radius={.018} height={.024} rotation={[Math.PI/2,0,0]}
        position={[-width*.43+i*width*.12,height*.83,depth/2+.034]} color={studioMaterialTokens.counterCylinderColor3} segments={10}/>)}
      <RoundedBlock size={[width*.48,.017,depth*.70]} position={[-width*.22,height+.013,-depth*.025]} radius={.014} color={studioMaterialTokens.counterRoundedBlockColor6} metalness={.5}/>
      {[-1,1].flatMap(x=>[-1,1].map(z=><group key={`${x}-${z}`} position={[-width*.22+x*width*.12,height+.029,z*depth*.19]}>
        <Cylinder radius={Math.min(width*.06,depth*.105)} height={.009} color={studioMaterialTokens.counterCylinderColor4} metalness={.65} segments={12}/>
        <Box size={[Math.min(width*.145,depth*.26),.008,.009]} position={[0,.009,0]} color={studioMaterialTokens.counterBoxColor19}/>
        <Box size={[.009,.008,depth*.26]} position={[0,.009,0]} color={studioMaterialTokens.counterBoxColor19}/>
      </group>))}
      <group position={[-width*.34,height+.039,-depth*.19]} scale={equipmentScale}>
        <Cylinder radius={.105} height={.135} position={[0,.068,0]} color={studioMaterialTokens.counterCylinderColor5} metalness={.6} segments={12}/>
        <Cylinder radius={.112} height={.019} position={[0,.143,0]} color={studioMaterialTokens.counterCylinderColor6} metalness={.6} segments={12}/>
        <Cylinder radius={.025} height={.025} position={[0,.165,0]} color={studioMaterialTokens.counterCylinderColor7} segments={8}/>
        <Box size={[.298,.018,.034]} position={[0,.108,0]} color={studioMaterialTokens.counterBoxColor20}/>
      </group>
      <group position={[-width*.1,height+.039,depth*.18]} scale={equipmentScale}>
        <Cylinder radius={.105} radiusBottom={.085} height={.04} position={[0,.021,0]} color={studioMaterialTokens.counterCylinderColor8} segments={12}/>
        <Cylinder radius={.092} height={.003} position={[0,.043,0]} color={studioMaterialTokens.counterCylinderColor9} segments={12}/>
        <Box size={[.027,.024,.17]} position={[0,.019,.17]} color={studioMaterialTokens.counterBoxColor21}/>
      </group>
      <group position={[-width*.22,height*1.76,-depth*.12]}>
        <Box size={[width*.58,.14,depth*.74]} color={studioMaterialTokens.counterBoxColor22} metalness={.6}/>
        <Box size={[width*.39,.13,depth*.53]} position={[0,.12,-depth*.04]} color={studioMaterialTokens.counterBoxColor23} metalness={.6}/>
        <Box size={[width*.19,.23,depth*.28]} position={[0,.25,-depth*.13]} color={studioMaterialTokens.counterBoxColor24} metalness={.6}/>
        <Box size={[width*.48,.006,depth*.48]} position={[0,-.073,0]} color={studioMaterialTokens.counterBoxColor25}/>
        <Box size={[width*.48,.012,.018]} position={[0,-.068,depth*.245]} color={studioMaterialTokens.counterBoxColor26}/>
      </group>
      <group position={[width*.385,0,-depth*.005]}>
        <RoundedBlock size={[width*.20,height*1.87,depth*.89]} position={[0,height*.965,0]} radius={.02} color={studioMaterialTokens.counterRoundedBlockColor7} metalness={.5}/>
        <Box size={[width*.184,height*1.15,.022]} position={[0,height*.66,depth*.455]} color={studioMaterialTokens.counterBoxColor27} metalness={.55}/>
        <Box size={[width*.184,height*.555,.022]} position={[0,height*1.535,depth*.455]} color={studioMaterialTokens.counterBoxColor28} metalness={.55}/>
        <Box size={[.023,height*.33,.035]} position={[-width*.055,height*.88,depth*.48]} color={studioMaterialTokens.counterBoxColor29} metalness={.6}/>
        <Box size={[.023,height*.2,.035]} position={[-width*.055,height*1.41,depth*.48]} color={studioMaterialTokens.counterBoxColor29} metalness={.6}/>
        <Box size={[width*.11,.044,.009]} position={[0,height*1.83,depth*.462]} color={studioMaterialTokens.counterBoxColor30}/>
      </group>
      <group position={[width*.175,height+.008,0]} scale={equipmentScale}>
        <RoundedBlock size={[.26,.025,depth*.53]} position={[0,.012,.09]} radius={.012} color={studioMaterialTokens.counterRoundedBlockColor8}/>
        <PlateStack position={[0,.029,.065]} radius={.09} count={4}/>
        <Mug position={[0,.027,-.19]}/>
      </group>
    </group>}
  </group>;
}

export function Sofa({ width = 1.65, depth = 0.7, height = 0.87, material = 'fabric', color = FOREST, accent = BRASS }: Dimensions) {
  const upholstery = finish(material, color);
  const cushionCount = Math.max(1, Math.min(4, Math.round(width / 0.6)));
  return <group>
    {([-1, 1] as const).flatMap(x => ([-1, 1] as const).map(z => <Cylinder key={`${x}-${z}`}
      radius={0.018} height={0.15} position={[x * (width / 2 - 0.115), 0.08, z * (depth / 2 - 0.11)]}
      color={accent} metalness={0.7} roughness={0.4} segments={10} />))}
    <RoundedBlock size={[width - 0.02, 0.075, depth - 0.02]} position={[0, 0.17, 0]} radius={0.04} color={studioMaterialTokens.sofaRoundedBlockColor} />
    <Box size={[width-.06,.011,depth-.025]} position={[0,.211,0]} color={accent} metalness={.5}/>
    <RoundedBlock size={[width - 0.04, 0.21, depth - 0.03]} position={[0, 0.28, 0]} radius={0.07} {...upholstery} />
    <RoundedBlock size={[width - 0.04, height - 0.19, 0.15]} position={[0, (height - 0.19) / 2 + 0.19, -depth / 2 + 0.086]}
      radius={0.055} {...upholstery} />
    {[-1, 1].map(side => <RoundedBlock key={side} size={[0.115, height * 0.55, depth - 0.03]}
      position={[side * (width / 2 - 0.062), 0.22 + height * 0.275, 0]} radius={0.05} {...upholstery} />)}
    {Array.from({ length: cushionCount }, (_, index) => <group key={index}
      position={[-(width - 0.24) / 2 + (index + 0.5) * (width - 0.24) / cushionCount, 0, 0]}>
      <RoundedBlock size={[(width - 0.24) / cushionCount - 0.016, 0.11, depth - 0.21]}
        position={[0, 0.4, 0.05]} radius={0.045} {...upholstery} />
      <RoundedBlock size={[(width - 0.24) / cushionCount - 0.025, height * 0.38, 0.14]}
        position={[0, height * 0.7, -depth / 2 + 0.2]} rotation={[0.1, 0, 0]} radius={0.04} {...upholstery} />
      <Box size={[(width-.24)/cushionCount-.07,.008,.008]} position={[0,.458,depth*.385]} color={new Color(upholstery.color).multiplyScalar(1.14).getStyle()}/>
      {[-1,1].map(side=><Cylinder key={side} radius={.012} height={.004} position={[side*(width-.24)/cushionCount*.18,height*.71,-depth/2+.275]} rotation={[Math.PI/2,0,0]} color={new Color(upholstery.color).multiplyScalar(.72).getStyle()} segments={8}/>)}
    </group>)}
  </group>;
}

export function Wall({ width = 3, depth = 0.13, height = 1.35, material = 'paint', color, accent = studioMaterialTokens.wall }: Dimensions) {
  const wall = finish(material, color);
  const panels = Math.max(1, Math.min(10, Math.floor(width / 0.5)));
  return <group>
    <Box size={[width, height, depth]} position={[0, height / 2, 0]} {...wall} />
    <Box size={[width + 0.012, 0.055, depth + 0.025]} position={[0, 0.032, 0]} color={accent} />
    <Box size={[width + 0.012, 0.038, depth + 0.025]} position={[0, height - 0.017, 0]} color={accent} />
    <Box size={[width, height * 0.35, 0.017]} position={[0, height * 0.19, depth / 2 + 0.01]} color={accent} />
    <Box size={[width + 0.014, 0.025, depth + 0.025]} position={[0, height * 0.365, 0]} color={accent} />
    {Array.from({ length: panels }, (_, index) => <Box key={index}
      size={[0.018, height * 0.3, 0.018]}
      position={[-width / 2 + (index + 0.5) * width / panels, height * 0.19, depth / 2 + 0.026]}
      color={accent} />)}
  </group>;
}

export function Door({ width = 0.95, depth = 0.15, height = 1.85, material = 'walnut', color, accent = BRASS }: Dimensions) {
  const wood = finish(material, color);
  return <group>
    {[-1, 1].map(side => <Box key={side} size={[0.07, height, depth]}
      position={[side * (width / 2 - 0.035), height / 2, 0]} {...wood} />)}
    <Box size={[width, 0.07, depth]} position={[0, height - 0.035, 0]} {...wood} />
    <Box size={[width - 0.08, 0.018, depth + 0.04]} position={[0, 0.01, 0]} color={accent} metalness={0.4} />
    <group position={[-width / 2 + 0.074, 0, 0]} rotation={[0, -0.28, 0]}>
      <Box size={[width - 0.15, height - 0.12, 0.044]} position={[(width - 0.15) / 2, (height - 0.12) / 2 + 0.025, 0]} {...wood} />
      <RoundedBlock size={[width - 0.29, height * 0.47, 0.012]}
        position={[(width - 0.15) / 2, height * 0.66, 0.029]} radius={0.024} color={studioMaterialTokens.doorRoundedBlockColor} roughness={0.25} metalness={0.15} />
      <Box size={[width - 0.29, height * 0.24, 0.012]}
        position={[(width - 0.15) / 2, height * 0.22, 0.029]} {...wood} />
      <Cylinder radius={0.013} height={0.11} position={[width - 0.235, height * 0.49, 0.065]}
        rotation={[0, 0, Math.PI / 2]} color={accent} metalness={0.78} roughness={0.35} segments={10} />
    </group>
  </group>;
}

export function Decoration({ width = 0.8, depth = 0.32, height = 1.25, material = 'walnut', color, accent = studioMaterialTokens.decoration }: Dimensions) {
  const wood = finish(material, color);
  return <group>
    {[-1, 1].map(side => <Box key={side} size={[0.033, height, depth]}
      position={[side * (width / 2 - 0.018), height / 2, 0]} {...wood} />)}
    {[0.08, 0.4, 0.7, 0.98].map(level => <RoundedBlock key={level}
      size={[width, 0.035, depth]} position={[0, level * height, 0]} radius={0.008} {...wood} />)}
    <Box size={[width - 0.05, height * 0.89, 0.017]} position={[0, height * 0.53, -depth / 2 + 0.008]}
      color={wood.color} roughness={0.8} />
    {[0, 1, 2, 3].map(index => <Box key={index}
      size={[0.044, 0.19 + index % 2 * 0.028, depth * 0.64]}
      position={[-width * 0.31 + index * 0.054, height * 0.4 + 0.118, depth * 0.045]}
      rotation={[0, 0, index === 3 ? -0.14 : 0]}
      color={[studioMaterialTokens.decorationBoxColor, studioMaterialTokens.decorationBoxColor2, studioMaterialTokens.decorationBoxColor3, studioMaterialTokens.decorationBoxColor4][index]} />)}
    <Cylinder radius={width * 0.082} radiusBottom={width * 0.052} height={height * 0.16}
      position={[width * 0.2, height * 0.7 + height * 0.08 + 0.019, 0]} color={accent} />
    <Cylinder radius={width * 0.033} height={height * 0.045}
      position={[width * 0.2, height * 0.884, 0]} color={accent} />
    <group position={[-width * 0.17, height * 0.995, 0]}>
      <Plant width={width * 0.36} depth={depth * 0.83} height={0.38} color={accent} />
    </group>
  </group>;
}

export function Divider({ width = 1.4, depth = 0.22, height = 1.25, material = 'walnut', color, accent = studioMaterialTokens.divider }: Dimensions) {
  const wood = finish(material, color);
  const count = Math.max(3, Math.min(15, Math.round(width / 0.115)));
  const shrubs = Math.max(2, Math.floor(width / 0.32));
  return <group>
    <RoundedBlock size={[width + 0.05, 0.075, depth]} position={[0, 0.041, 0]} radius={0.02} {...wood} />
    <Box size={[width, 0.048, depth * 0.35]} position={[0, height - 0.024, 0]} {...wood} />
    {Array.from({ length: count }, (_, index) => <RoundedBlock key={index}
      size={[0.038, height - 0.09, depth * 0.31]}
      position={[-width / 2 + 0.03 + index * (width - 0.06) / (count - 1), height / 2, 0]}
      radius={0.009} {...wood} />)}
    <RoundedBlock size={[width * 0.82, 0.2, depth + 0.05]} position={[0, 0.19, depth * 0.15]}
      radius={0.018} color={accent} roughness={0.84} />
    {Array.from({ length: shrubs }, (_, index) => <Ellipsoid key={index}
      position={[-width * 0.33 + index * width * 0.66 / Math.max(1, shrubs - 1), 0.34, depth * 0.15]}
      scale={[0.17, 0.11, depth * 0.61]} color={accent} />)}
  </group>;
}

export function Stairs({ width = 1.1, depth = 1.4, height = 0.7, material = 'oak', color, accent = BRASS }: Dimensions) {
  const wood = finish(material, color);
  const count = Math.max(3, Math.min(10, Math.round(height / 0.15)));
  return <group>
    {Array.from({ length: count }, (_, index) => {
      const h = (index + 1) * height / count;
      const z = depth / 2 - (index + 0.5) * depth / count;
      return <group key={index}>
        <Box size={[width, h, depth / count]} position={[0, h / 2, z]} {...wood} />
        <Box size={[width + 0.015, 0.014, 0.025]} position={[0, h + 0.004, z + depth / count / 2 - 0.008]}
          color={accent} metalness={0.35} />
      </group>;
    })}
  </group>;
}

export function Window({ width = 1.3, depth = 0.12, height = 1.5, material = 'walnut', color, accent = studioMaterialTokens.window }: Dimensions) {
  const wood = finish(material, color);
  const sill = height * 0.35;
  const paneHeight = height - sill;
  return <group>
    <Box size={[width, paneHeight, 0.025]} position={[0, sill + paneHeight / 2, 0]} color={accent} roughness={0.23} metalness={0.19} />
    {[-1, 1].map(side => <Box key={side} size={[0.058, paneHeight + 0.07, depth]}
      position={[side * width / 2, sill + paneHeight / 2, 0]} {...wood} />)}
    {[sill, height].map(y => <Box key={y} size={[width + 0.06, 0.059, depth]} position={[0, y, 0]} {...wood} />)}
    <Box size={[0.036, paneHeight, depth * 0.7]} position={[0, sill + paneHeight / 2, depth * 0.11]} {...wood} />
    <Box size={[width, 0.028, depth * 0.7]} position={[0, sill + paneHeight * 0.53, depth * 0.11]} {...wood} />
    <RoundedBlock size={[width + 0.12, 0.036, depth + 0.17]} position={[0, sill - 0.026, 0.05]}
      radius={0.01} {...wood} />
  </group>;
}

/** Pure geometry only: selection, picking, transforms and live state belong to the parent. */
export function FurnitureModel(props: FurnitureModelProps) {
  const dimensions: Dimensions = {
    ...props,
    width: Math.max(0.18, Number.isFinite(props.width) ? props.width : 1),
    depth: Math.max(0.12, Number.isFinite(props.depth) ? props.depth : 1),
    height: props.height === undefined ? undefined : Math.max(0.15, Number.isFinite(props.height) ? props.height : 1),
  };
  switch (props.kind) {
    case 'table': return <DiningTable {...dimensions} />;
    case 'chair': return <Chair {...dimensions} />;
    case 'plant': return <Plant {...dimensions} />;
    case 'bar': case 'cashier': case 'kitchen': return <Counter {...dimensions} variant={props.kind} />;
    case 'sofa': return <Sofa {...dimensions} />;
    case 'wall': return <Wall {...dimensions} />;
    case 'door': return <Door {...dimensions} />;
    case 'decoration': return <Decoration {...dimensions} />;
    case 'stairs': return <Stairs {...dimensions} />;
    case 'window': return <Window {...dimensions} />;
    case 'divider': return <Divider {...dimensions} />;
    default: return null;
  }
}
