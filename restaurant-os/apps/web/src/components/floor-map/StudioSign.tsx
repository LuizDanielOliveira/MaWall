import studioMaterialTokens from './studio-materials/sign.json';
import { memo, useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import { StudioSVGObject as SVGObject } from './studio-svg-object';
import fontData from 'three/examples/fonts/helvetiker_regular.typeface.json';

/** Font is bundled with Three.js and embedded in the offline preview; no remote assets. */
const SIGN_FONT = new FontLoader().parse(fontData);
export type StudioSignStyle = 'brass' | 'lightbox' | 'minimal';
export type StudioSignProps = {
  text: string;
  subtitle?: string;
  width?: number;
  height?: number;
  depth?: number;
  style?: StudioSignStyle;
  color?: string;
  accent?: string;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
type SignFinish = { text: string; subtitle: string; width: number; height: number; depth: number; bright: boolean; minimal: boolean; trim: string; face: string; letters: string };

/** Same bundled glyph outlines as the extruded model, kept as one painter surface. */
function letteringPath(text: string, width: number, height: number, y: number) {
  if (!text.trim()) return '';
  const contours = SIGN_FONT.generateShapes(text.trim(), 1).flatMap(shape => [shape.getPoints(5), ...shape.holes.map(hole => hole.getPoints(5))]);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const contour of contours) for (const point of contour) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return '';
  const scale = Math.min(width / Math.max(.01, maxX - minX), height / Math.max(.01, maxY - minY));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  return contours.map(points => points.map((point, index) => `${index ? 'L' : 'M'}${((point.x - cx) * scale).toFixed(5)},${((point.y - cy) * scale + y).toFixed(5)}`).join('') + 'Z').join('');
}

/**
 * SVGRenderer sorts individual triangles rather than coplanar assemblies. The
 * software sign therefore projects one SVGObject for the whole physical board;
 * otherwise its frame triangles can cut across raised glyphs. Normal depth
 * sorting stays enabled, with no forced render order or screen-fixed overlay.
 */
function ProjectedSign({ text, subtitle, width, height, depth, bright, minimal, trim, face, letters }: SignFinish) {
  const projection = useMemo(() => ({ center: new Vector3(), x: new Vector3(), y: new Vector3(), point: new Vector3(), direction: new Vector3(), normal: new Vector3() }), []);
  const drawing = useMemo(() => {
    const outer = document.createElementNS(SVG_NS, 'g');
    const sides = Array.from({ length: 5 }, () => document.createElementNS(SVG_NS, 'polygon'));
    sides.forEach((side, index) => { side.setAttribute('fill', index === 0 ? studioMaterialTokens.edgeDark : index === 2 ? studioMaterialTokens.edgeHighlight : studioMaterialTokens.edgeMidtone); outer.appendChild(side); });
    const front = document.createElementNS(SVG_NS, 'g');
    front.setAttribute('data-studio-sign-text', text);
    outer.appendChild(front);
    const rect = (w: number, h: number, color: string) => {
      const node = document.createElementNS(SVG_NS, 'rect');
      node.setAttribute('x', String(-w / 2)); node.setAttribute('y', String(-h / 2));
      node.setAttribute('width', String(w)); node.setAttribute('height', String(h));
      node.setAttribute('fill', color); front.appendChild(node);
    };
    const inset = Math.min(.032, height * .07);
    rect(width + .015, height + .015, studioMaterialTokens.edgeDark);
    if (!minimal) rect(width, height, trim);
    rect(width - inset * 2, height - inset * 2, face);
    if (!minimal && !bright) for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const screw = document.createElementNS(SVG_NS, 'circle');
      screw.setAttribute('cx', String(x * (width / 2 - inset * 2)));
      screw.setAttribute('cy', String(y * (height / 2 - inset * 2)));
      screw.setAttribute('r', '.0075'); screw.setAttribute('fill', trim); front.appendChild(screw);
    }
    const addText = (value: string, w: number, h: number, y: number) => {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', letteringPath(value, w, h, y));
      path.setAttribute('fill', letters); path.setAttribute('fill-rule', 'evenodd');
      front.appendChild(path);
    };
    addText(text, width * .8, height * (subtitle ? .46 : .6), subtitle ? height * .09 : 0);
    if (subtitle) addText(subtitle, width * .65, height * .105, -height * .245);
    const object = new SVGObject(outer);
    object.position.z = depth / 2 + .038;
    return { object, front, sides };
  }, [text, subtitle, width, height, depth, bright, minimal, trim, face, letters]);
  useEffect(() => () => drawing.object.node.remove(), [drawing]);
  useFrame(({ camera, size }) => {
    camera.updateMatrixWorld(); drawing.object.updateWorldMatrix(true, false);
    const { center, x, y, point, direction, normal } = projection;
    center.setFromMatrixPosition(drawing.object.matrixWorld).project(camera);
    const projectPoint = (px: number, py: number, pz: number) => {
      point.set(px, py, pz).applyMatrix4(drawing.object.matrixWorld).project(camera);
      return `${((point.x - center.x) * size.width / 2).toFixed(3)},${(-(point.y - center.y) * size.height / 2).toFixed(3)}`;
    };
    x.set(1, 0, 0).applyMatrix4(drawing.object.matrixWorld).project(camera);
    y.set(0, 1, 0).applyMatrix4(drawing.object.matrixWorld).project(camera);
    const a = (x.x - center.x) * size.width / 2, b = -(x.y - center.y) * size.height / 2;
    const c = (y.x - center.x) * size.width / 2, d = -(y.y - center.y) * size.height / 2;
    drawing.front.setAttribute('transform', `matrix(${a.toFixed(5)} ${b.toFixed(5)} ${c.toFixed(5)} ${d.toFixed(5)} 0 0)`);
    camera.getWorldDirection(direction).negate();
    normal.set(0, 0, 1).transformDirection(drawing.object.matrixWorld);
    const frontFacing = normal.dot(direction) > 0;
    drawing.front.style.display = frontFacing ? '' : 'none';
    const hw = (width + .015) / 2, hh = (height + .015) / 2, back = -depth - .038;
    const faces = [
      [[-hw, -hh, back], [hw, -hh, back], [hw, hh, back], [-hw, hh, back]],
      [[-hw, -hh, back], [-hw, -hh, 0], [-hw, hh, 0], [-hw, hh, back]],
      [[-hw, hh, back], [-hw, hh, 0], [hw, hh, 0], [hw, hh, back]],
      [[hw, -hh, 0], [hw, -hh, back], [hw, hh, back], [hw, hh, 0]],
      [[-hw, -hh, 0], [-hw, -hh, back], [hw, -hh, back], [hw, -hh, 0]],
    ];
    const normals = [[0, 0, -1], [-1, 0, 0], [0, 1, 0], [1, 0, 0], [0, -1, 0]];
    drawing.sides.forEach((side, index) => {
      normal.fromArray(normals[index]).transformDirection(drawing.object.matrixWorld);
      side.style.display = normal.dot(direction) > 0 ? '' : 'none';
      side.setAttribute('points', faces[index].map(vertex => projectPoint(vertex[0], vertex[1], vertex[2])).join(' '));
    });
  });
  return <group>
    <primitive object={drawing.object} />
    {/* Invisible pick volume preserves click/drag behavior for editable signs. */}
    <mesh><boxGeometry args={[width, height, depth]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
  </group>;
}

/** Actual raised lettering follows the board's projection, rotation, depth and lighting. */
function SignLettering({ text, width, height, depth, color, lit = false }: { text: string; width: number; height: number; depth: number; color: string; lit?: boolean }) {
  const geometry = useMemo(() => {
    const result = new TextGeometry(text.trim(), {
      font: SIGN_FONT, size: 1, depth: .028, curveSegments: 3,
      bevelEnabled: false, steps: 1,
    });
    result.computeBoundingBox();
    const box = result.boundingBox;
    if (box && !box.isEmpty()) {
      const scale = Math.min(width / Math.max(.01, box.max.x - box.min.x), height / Math.max(.01, box.max.y - box.min.y));
      result.translate(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, 0);
      result.scale(scale, scale, depth / .028);
    }
    return result;
  }, [text, width, height, depth]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (!text.trim()) return null;
  return <mesh geometry={geometry} castShadow>
    <meshStandardMaterial color={color} metalness={lit ? .05 : .45} roughness={lit ? .55 : .32} emissive={lit ? color : studioMaterialTokens.unlitEmission} emissiveIntensity={lit ? .3 : 0} />
  </mesh>;
}

function Slab({ width, height, depth, color, z = 0, metallic = false, illuminated = false }: { width: number; height: number; depth: number; color: string; z?: number; metallic?: boolean; illuminated?: boolean }) {
  return <mesh position={[0, 0, z]} castShadow receiveShadow><boxGeometry args={[width, height, depth, Math.max(1, Math.ceil(width / .3)), 2, 1]} /><meshStandardMaterial color={color} roughness={metallic ? .33 : .72} metalness={metallic ? .65 : .08} emissive={illuminated ? color : studioMaterialTokens.unlitEmission} emissiveIntensity={illuminated ? .35 : 0} /></mesh>;
}

/** Centered in XY, front +Z; dimensions are metres. Empty subtitles occupy no space. */
export const StudioSign = memo(function StudioSign({ text, subtitle = '', width = 2.8, height = .76, depth = .12, style = 'brass', color, accent }: StudioSignProps) {
  const gl = useThree(state => state.gl);
  const software = 'isStudioSVGRenderer' in gl && gl.isStudioSVGRenderer === true;
  const bright = style === 'lightbox';
  const minimal = style === 'minimal';
  const trim = accent ?? (minimal ? studioMaterialTokens.minimalTrim : studioMaterialTokens.brassTrim);
  const body = color ?? (bright ? studioMaterialTokens.illuminatedBody : minimal ? studioMaterialTokens.minimalBody : studioMaterialTokens.forestBody);
  const face = bright ? studioMaterialTokens.illuminatedFace : body;
  const letters = bright ? studioMaterialTokens.forestBody : trim;
  const subtitleText = subtitle.trim();
  const inset = Math.min(.032, height * .07);
  const faceZ = depth / 2 + .01;
  if (software) return <ProjectedSign text={text} subtitle={subtitleText} width={width} height={height} depth={depth} bright={bright} minimal={minimal} trim={trim} face={face} letters={letters} />;
  return <group>
    {/* The dark reveal and double frame make the sign feel mounted, not floating text. */}
    <Slab width={width + .015} height={height + .015} depth={depth} color={studioMaterialTokens.edgeDark} />
    {!minimal && <Slab width={width} height={height} depth={.018} z={faceZ} color={trim} metallic />}
    <Slab width={width - inset * 2} height={height - inset * 2} depth={.018} z={faceZ + .012} color={face} illuminated={bright} />
    {!minimal && !bright && [-1, 1].flatMap(x => [-1, 1].map(y => <mesh key={`${x}:${y}`} position={[x * (width / 2 - inset * 2), y * (height / 2 - inset * 2), faceZ + .025]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.0075, .0075, .004, 8]} /><meshStandardMaterial color={trim} roughness={.35} metalness={.7} /></mesh>))}
    <group position={[0, subtitleText ? height * .09 : 0, faceZ + .028]}>
      <SignLettering text={text} width={width * .8} height={height * (subtitleText ? .46 : .6)} depth={.012} color={letters} lit={bright} />
    </group>
    {!!subtitleText && <group position={[0, -height * .245, faceZ + .026]}>
      <SignLettering text={subtitleText} width={width * .65} height={height * .105} depth={.004} color={letters} lit={bright} />
    </group>}
    {bright && <group position={[0, -height / 2 + .015, .014]}><Slab width={width * .88} height={.015} depth={depth * .6} color={studioMaterialTokens.lightStrip} /></group>}
  </group>;
});
