import studioMaterialTokens from './studio-materials/studio-floor.json';
import { useEffect, useMemo } from 'react';
import type {} from '@react-three/fiber';
import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { StudioSurfaceMaterial } from './StudioSurfaceMaterial';

type Point = [number, number];
type Bounds = { left: number; right: number; top: number; bottom: number };
type Batch = { positions: number[]; colors: number[]; normals: number[]; uvs: number[] };
type FloorMaterial = 'walnut' | 'oak' | 'marble' | 'concrete' | 'metal';

const ROOT_HALF = Math.SQRT1_2;
const emptyBatch = (): Batch => ({ positions: [], colors: [], normals: [], uvs: [] });
const tone = (value: string, amount = 1) => new Color(value).multiplyScalar(amount);
const noise = (seed: number) => {
  let n = (seed ^ 0x9e3779b9) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x21f0aaad);
  n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967295;
};

/** Clip every plank and every grain stroke, including diagonal boundary pieces. */
function clipPolygon(polygon: Point[], bounds: Bounds): Point[] {
  let result = polygon;
  const edges: [0 | 1, number, boolean][] = [
    [0, bounds.left, true], [0, bounds.right, false],
    [1, bounds.top, true], [1, bounds.bottom, false],
  ];
  for (const [axis, boundary, lower] of edges) {
    if (!result.length) break;
    const clipped: Point[] = [];
    for (let index = 0; index < result.length; index++) {
      const current = result[index], previous = result[(index + result.length - 1) % result.length];
      const inside = lower ? current[axis] >= boundary : current[axis] <= boundary;
      const previousInside = lower ? previous[axis] >= boundary : previous[axis] <= boundary;
      if (inside !== previousInside) {
        const t = (boundary - previous[axis]) / (current[axis] - previous[axis]);
        clipped.push([previous[0] + (current[0] - previous[0]) * t, previous[1] + (current[1] - previous[1]) * t]);
      }
      if (inside) clipped.push(current);
    }
    result = clipped;
  }
  return result;
}

function polygon(batch: Batch, points: Point[], height: number, color: Color, bounds: Bounds, uv: (x: number, z: number) => Point = (x, z) => [x, z]) {
  const clipped = clipPolygon(points, bounds);
  for (let index = 1; index < clipped.length - 1; index++) {
    const vertices = [clipped[0], clipped[index], clipped[index + 1]];
    const cross = (vertices[1][0] - vertices[0][0]) * (vertices[2][1] - vertices[0][1])
      - (vertices[1][1] - vertices[0][1]) * (vertices[2][0] - vertices[0][0]);
    if (Math.abs(cross) < 1e-10) continue;
    // All triangles face up, including clipped slivers at the floor perimeter.
    if (cross > 0) [vertices[1], vertices[2]] = [vertices[2], vertices[1]];
    for (const [x, z] of vertices) {
      batch.positions.push(x, height, z);
      batch.uvs.push(...uv(x, z));
      batch.normals.push(0, 1, 0);
      batch.colors.push(color.r, color.g, color.b);
    }
  }
}

function rectangle(batch: Batch, x: number, z: number, width: number, depth: number, height: number, color: Color, bounds: Bounds) {
  if (width <= 0 || depth <= 0) return;
  polygon(batch, [[x, z], [x, z + depth], [x + width, z + depth], [x + width, z]], height, color, bounds);
}

function stroke(batch: Batch, start: Point, end: Point, thickness: number, color: Color, bounds: Bounds) {
  const dx = end[0] - start[0], dz = end[1] - start[1], length = Math.hypot(dx, dz);
  if (length < 1e-6) return;
  const ox = -dz / length * thickness / 2, oz = dx / length * thickness / 2;
  polygon(batch, [
    [start[0] + ox, start[1] + oz], [end[0] + ox, end[1] + oz],
    [end[0] - ox, end[1] - oz], [start[0] - ox, start[1] - oz],
  ], .010, color, bounds);
}

function geometryFrom(batch: Batch) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(batch.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(batch.normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(batch.uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(batch.colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

function buildSurface(width: number, depth: number, material: FloorMaterial) {
  const boards = emptyBatch(), details = emptyBatch();
  const bounds: Bounds = { left: 0, right: width, top: 0, bottom: depth };
  const isWood = material === 'walnut' || material === 'oak';
  const border = Math.min(.14, Math.min(width, depth) * .025);
  const inner = { left: border, right: width - border, top: border, bottom: depth - border };
  const baseColor = material === 'oak' ? studioMaterialTokens.baseColor : studioMaterialTokens.baseColor2;

  if (isWood) {
    // This two-plank lattice is a true herringbone tessellation. The scale cap
    // keeps both GPU and SVG geometry bounded even for a 60 × 60 metre plan.
    const cell = Math.max(.24, Math.sqrt(width * depth / (520 * 4)));
    const length = cell * 4, gap = Math.min(.016, cell * .05);
    const transform = (x: number, z: number): Point => [
      width / 2 + (x - z) * ROOT_HALF,
      depth / 2 + (x + z) * ROOT_HALF,
    ];
    const inverse = (x: number, z: number): Point => [
      ((x - width / 2) + (z - depth / 2)) * ROOT_HALF / cell,
      ((z - depth / 2) - (x - width / 2)) * ROOT_HALF / cell,
    ];
    const corners = [[0, 0], [width, 0], [0, depth], [width, depth]].map(([x, z]) => inverse(x, z));
    const aValues = corners.map(([u, v]) => (u + v) / 8);
    const bValues = corners.map(([u, v]) => (u - v) / 2);
    const minA = Math.floor(Math.min(...aValues)) - 2, maxA = Math.ceil(Math.max(...aValues)) + 2;
    const minB = Math.floor(Math.min(...bValues)) - 4, maxB = Math.ceil(Math.max(...bValues)) + 4;

    const plank = (x: number, z: number, vertical: boolean, seed: number) => {
      const local = (along: number, across: number) => transform(x + (vertical ? across : along), z + (vertical ? along : across));
      const outline = [local(gap / 2, gap / 2), local(gap / 2, cell - gap / 2), local(length - gap / 2, cell - gap / 2), local(length - gap / 2, gap / 2)];
      if (outline.every(([px]) => px < inner.left) || outline.every(([px]) => px > inner.right)
        || outline.every(([, pz]) => pz < inner.top) || outline.every(([, pz]) => pz > inner.bottom)) return;
      const variation = .85 + noise(seed) * .31;
      const color = tone(baseColor, variation);
      polygon(boards, outline, .007, color, inner, (px, pz) => {
        const u = ((px - width / 2) + (pz - depth / 2)) * ROOT_HALF - x;
        const v = ((pz - depth / 2) - (px - width / 2)) * ROOT_HALF - z;
        return vertical ? [u / cell, v / length] : [v / cell, u / length];
      });

      // The restrained relief reads as wood, without orange checkerboarding.
      // Grain is real flat geometry, so it remains visible in SVG previews.
      const grainStart = length * (.07 + noise(seed + 29) * .18);
      const grainEnd = length * (.76 + noise(seed + 41) * .17);
      const grainOffset = cell * (.23 + noise(seed + 7) * .12);
      stroke(details, local(grainStart, grainOffset), local(grainEnd, grainOffset + cell * .025), cell * .020, color.clone().multiplyScalar(.88), inner);
      stroke(details, local(length * .23, cell * .67), local(length * (.64 + noise(seed + 61) * .22), cell * .65), cell * .013, color.clone().multiplyScalar(1.12), inner);
      stroke(details, local(gap * 1.4, cell - gap * 1.1), local(length - gap * 1.4, cell - gap * 1.1), cell * .018, color.clone().multiplyScalar(1.10), inner);
    };

    for (let a = minA; a <= maxA; a++) for (let b = minB; b <= maxB; b++) {
      const x = (4 * a + b) * cell, z = (4 * a - b) * cell;
      const seed = Math.imul(a + 2001, 15485863) ^ Math.imul(b + 2001, 32452843);
      plank(x, z, false, seed);
      plank(x + length, z, true, seed + 104729);
    }

    // A quiet solid-wood perimeter makes clipped boards look intentionally laid.
    const edge = tone(baseColor, .86);
    rectangle(boards, 0, 0, width, border - .006, .007, edge, bounds);
    rectangle(boards, 0, depth - border + .006, width, border - .006, .007, edge, bounds);
    rectangle(boards, 0, border, border - .006, depth - border * 2, .007, edge, bounds);
    rectangle(boards, width - border + .006, border, border - .006, depth - border * 2, .007, edge, bounds);
    const trim = tone(baseColor, 1.11);
    stroke(details, [border * .35, border * .35], [width - border * .35, border * .35], .008, trim, bounds);
    stroke(details, [border * .35, depth - border * .35], [width - border * .35, depth - border * .35], .008, trim, bounds);
  } else {
    const palette = { marble: studioMaterialTokens.paletteMarble, concrete: studioMaterialTokens.paletteConcrete, metal: studioMaterialTokens.paletteMetal };
    const tile = Math.max(material === 'concrete' ? 1.65 : 1.05, Math.sqrt(width * depth / 280));
    const rows = Math.ceil(depth / tile), columns = Math.ceil(width / tile), gap = material === 'metal' ? .014 : .009;
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      const x = column * tile, z = row * tile, tw = Math.min(tile, width - x), td = Math.min(tile, depth - z);
      const seed = Math.imul(row + 31, 15485863) ^ Math.imul(column + 71, 32452843);
      const color = tone(palette[material], .97 + noise(seed) * .055);
      const tileBounds = { left: x + gap / 2, right: x + tw - gap / 2, top: z + gap / 2, bottom: z + td - gap / 2 };
      rectangle(boards, x + gap / 2, z + gap / 2, tw - gap, td - gap, .007, color, bounds);
      if (material === 'marble') {
        const origin = z + td * noise(seed + 17), middle: Point = [x + tw * .54, origin + td * (.08 + noise(seed + 23) * .15)];
        const vein = color.clone().multiplyScalar(.86);
        stroke(details, [x, origin], middle, .006, vein, tileBounds);
        stroke(details, middle, [x + tw, origin - td * .07], .008, vein, tileBounds);
        stroke(details, [middle[0] - tw * .11, middle[1] - td * .03], [middle[0] + tw * .12, middle[1] + td * .17], .004, color.clone().multiplyScalar(.93), tileBounds);
      } else if (material === 'metal') {
        for (let line = 1; line <= 3; line++) {
          const along = z + td * (line * .23 + noise(seed + line) * .07);
          stroke(details, [x + tw * .09, along], [x + tw * .88, along], .005, color.clone().multiplyScalar(1.065), tileBounds);
        }
      } else {
        // Fine aggregate marks, spaced rather than a busy procedural noise map.
        for (let mark = 0; mark < 4; mark++) {
          const px = x + tw * (.10 + noise(seed + mark * 31) * .78), pz = z + td * (.10 + noise(seed + mark * 67) * .78);
          rectangle(details, px, pz, .018, .012, .010, color.clone().multiplyScalar(.91), tileBounds);
        }
      }
    }
  }

  return { boards: geometryFrom(boards), details: geometryFrom(details) };
}

/** Batched parquet with per-plank grain UVs and a restrained varnish finish. */
export function StudioFloorSurface({ width, depth, material }: { width: number; depth: number; material: FloorMaterial }) {
  const surface = useMemo(() => buildSurface(width, depth, material), [width, depth, material]);
  useEffect(() => () => { surface.boards.dispose(); surface.details.dispose(); }, [surface]);
  const isWood = material === 'walnut' || material === 'oak';
  const foundation = isWood ? studioMaterialTokens.foundation : studioMaterialTokens.foundation2;
  const grout = isWood ? (material === 'oak' ? studioMaterialTokens.grout : studioMaterialTokens.grout2) : material === 'marble' ? studioMaterialTokens.grout3 : studioMaterialTokens.grout4;
  return <group>
    <mesh renderOrder={-1000} receiveShadow position={[width / 2, -.135, depth / 2]}>
      <boxGeometry args={[width, .27, depth]} />
      <meshStandardMaterial color={foundation} roughness={.78} />
    </mesh>
    <mesh renderOrder={-1000} position={[width / 2, -.032, depth / 2]}>
      <boxGeometry args={[width, .027, depth]} />
      <meshStandardMaterial color={isWood ? studioMaterialTokens.studioFloorSurfaceMeshStandardMaterialColor : studioMaterialTokens.studioFloorSurfaceMeshStandardMaterialColor2} roughness={.68} />
    </mesh>
    <mesh renderOrder={-999} receiveShadow position={[width / 2, .002, depth / 2]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[width, depth]} />
      <meshStandardMaterial color={grout} roughness={.88} />
    </mesh>
    <mesh renderOrder={-998} geometry={surface.boards} receiveShadow>
      <StudioSurfaceMaterial surface={isWood ? 'wood' : material === 'marble' ? 'stone' : material === 'metal' ? 'steel' : 'paint'} vertexColors roughness={material === 'marble' ? .24 : material === 'metal' ? .36 : isWood ? .52 : .89} metalness={material === 'metal' ? .75 : 0} clearcoat={isWood ? .24 : material === 'marble' ? .45 : 0} />
    </mesh>
    <mesh renderOrder={-997} geometry={surface.details} receiveShadow>
      <meshStandardMaterial vertexColors roughness={.83} />
    </mesh>
  </group>;
}
