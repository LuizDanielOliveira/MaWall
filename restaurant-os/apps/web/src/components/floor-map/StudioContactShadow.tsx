import studioMaterialTokens from './studio-materials/contact-shadow.json';
import { memo, useEffect, useId, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { DataTexture, LinearFilter, RGBAFormat, Vector3 } from 'three';
import { StudioSVGObject as SVGObject } from './studio-svg-object';

type ShadowProps = {
  /** Full footprint, in metres; pass table width/depth including its chairs. */
  width: number;
  depth: number;
  opacity?: number;
  color?: string;
  /** Above floor and boards (-998), below rear walls (-990) and furnishings. */
  renderOrder?: number;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const STOPS = [[0, 1], [.22, .73], [.5, .38], [.75, .1], [1, 0]] as const;
const noRaycast = () => undefined;

/**
 * A small baked contact term shared by GPU and software projection. It anchors
 * furniture to the floor without adding lights, shadow-map passes or animation.
 *
 * SVGRenderer ignores material texture maps. Its official SVGObject primitive
 * instead places the same radial falloff in the floor's projected coordinate
 * system. This costs one SVG node per item, with no extra mesh triangulation.
 */
export const StudioContactShadow = memo(function StudioContactShadow({
  width, depth, opacity = .34, color = studioMaterialTokens.contactShadow, renderOrder = -995,
}: ShadowProps) {
  const gl = useThree(state => state.gl);
  const software = 'isStudioSVGRenderer' in gl && gl.isStudioSVGRenderer === true;
  const dimensions = {
    width: Math.max(.05, width), depth: Math.max(.05, depth),
    opacity: Math.max(0, Math.min(1, opacity)), color, renderOrder,
  };
  return software ? <ProjectedContactShadow {...dimensions} /> : <GPUContactShadow {...dimensions} />;
});

function ProjectedContactShadow({ width, depth, opacity, color, renderOrder }: Required<ShadowProps>) {
  const id = `mawall-shadow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const projection = useMemo(() => ({ center: new Vector3(), x: new Vector3(), z: new Vector3() }), []);
  const shadow = useMemo(() => {
    const group = document.createElementNS(SVG_NS, 'g');
    const defs = document.createElementNS(SVG_NS, 'defs');
    const gradient = document.createElementNS(SVG_NS, 'radialGradient');
    gradient.id = id;
    // User-space coordinates keep the same circular falloff before projection.
    gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
    gradient.setAttribute('cx', '0'); gradient.setAttribute('cy', '0'); gradient.setAttribute('r', '1');
    for (const [offset, alpha] of STOPS) {
      const stop = document.createElementNS(SVG_NS, 'stop');
      stop.setAttribute('offset', String(offset));
      stop.setAttribute('stop-color', color);
      stop.setAttribute('stop-opacity', String(alpha * opacity));
      gradient.appendChild(stop);
    }
    defs.appendChild(gradient); group.appendChild(defs);
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('r', '1'); circle.setAttribute('fill', `url(#${id})`);
    group.appendChild(circle);
    const object = new SVGObject(group);
    object.position.y = .001;
    object.renderOrder = renderOrder;
    return { object, circle };
  }, [id, color, opacity, renderOrder]);

  useEffect(() => () => shadow.object.node.remove(), [shadow]);
  useFrame(({ camera, size }) => {
    // OrbitControls runs at -1. At priority 0 the camera is current, and the
    // renderer has not yet projected the scene. Update changed parent transforms
    // here so dragging and keyboard movement never lag one render behind.
    camera.updateMatrixWorld();
    shadow.object.updateWorldMatrix(true, false);
    const { center, x, z } = projection;
    center.setFromMatrixPosition(shadow.object.matrixWorld).project(camera);
    x.set(width / 2, 0, 0).applyMatrix4(shadow.object.matrixWorld).project(camera);
    z.set(0, 0, depth / 2).applyMatrix4(shadow.object.matrixWorld).project(camera);
    const a = (x.x - center.x) * size.width / 2;
    const b = -(x.y - center.y) * size.height / 2;
    const c = (z.x - center.x) * size.width / 2;
    const d = -(z.y - center.y) * size.height / 2;
    // SVGRenderer adds translation to the outer group; only its child receives
    // the projected plane basis, preserving correct orthographic rotation/zoom.
    shadow.circle.setAttribute('transform', `matrix(${a.toFixed(3)} ${b.toFixed(3)} ${c.toFixed(3)} ${d.toFixed(3)} 0 0)`);
  });
  return <primitive object={shadow.object} />;
}

function GPUContactShadow({ width, depth, opacity, color, renderOrder }: Required<ShadowProps>) {
  const texture = useMemo(() => {
    const size = 64;
    const pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const radius = Math.hypot((x + .5) / size * 2 - 1, (y + .5) / size * 2 - 1);
      let alpha = 0;
      for (let index = 1; index < STOPS.length; index++) {
        const previous = STOPS[index - 1], next = STOPS[index];
        if (radius <= next[0]) {
          const t = (radius - previous[0]) / (next[0] - previous[0]);
          alpha = previous[1] + (next[1] - previous[1]) * t;
          break;
        }
      }
      const offset = (y * size + x) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 255;
      pixels[offset + 3] = Math.round(Math.max(0, alpha) * 255);
    }
    const result = new DataTexture(pixels, size, size, RGBAFormat);
    result.minFilter = LinearFilter; result.magFilter = LinearFilter;
    result.needsUpdate = true;
    return result;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return <mesh position={[0, .001, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[width, depth, 1]} renderOrder={renderOrder} raycast={noRaycast}>
    <planeGeometry args={[1, 1]} />
    <meshBasicMaterial map={texture} color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
  </mesh>;
}
