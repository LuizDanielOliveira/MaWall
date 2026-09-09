import { useCallback, useEffect, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3, type Camera } from 'three';
import { StudioArcadeAvatar } from './StudioArcadeAvatar';
import type { ArcadeTrip } from './useSalonArcade';
import './studio-arcade-overlay.css';

/** DOM sprites move over projected floor anchors. The static 3D room does not
 * redraw on each walking frame, including in the software compatibility mode. */
type Viewport = { width: number; height: number };
type Register = (project: () => void) => () => void;
function Trip({ trip, finish, camera, size, register }: { trip: ArcadeTrip; finish: (id: string) => void; camera: Camera; size: Viewport; register: Register }) {
  const actors = useRef<(HTMLDivElement | null)[]>([]);
  const animations = useRef<Animation[]>([]);
  const reproject = useRef(() => {});
  const current = useRef({ camera, size }); current.current = { camera, size };
  useEffect(() => {
    let stopped = false;
    function frames(index: number): Keyframe[] {
      const { camera: cam, size: viewport } = current.current;
      cam.updateMatrixWorld();
      const project = (point: { x: number; y: number }, h = .025) => {
        const p = new Vector3(point.x / 100, h, point.y / 100).project(cam);
        return { x: (p.x * .5 + .5) * viewport.width, y: (-p.y * .5 + .5) * viewport.height };
      };
      const path = trip.points.map(p => project(p));
      const ground = project(trip.points[0]), head = project(trip.points[0], 1.05);
      const scale = Math.max(.5, Math.min(1.45, Math.hypot(ground.x - head.x, ground.y - head.y) / 52));
      const formationX = (index % 2 ? 1 : -1) * Math.ceil(index / 2) * 8 * scale;
      const formationY = Math.floor(index / 2) * 6 * scale;
      const transform = (p: { x: number; y: number }) => `translate3d(${(p.x + formationX).toFixed(2)}px,${(p.y + formationY).toFixed(2)}px,0) scale(${scale.toFixed(3)})`;
      const a = Math.hypot(path[1].x - path[0].x, path[1].y - path[0].y), b = Math.hypot(path[2].x - path[1].x, path[2].y - path[1].y);
      const corner = .12 + .76 * (a / Math.max(.01, a + b));
      return [
        { transform: transform(path[0]), opacity: 0, offset: 0 },
        { transform: transform(path[0]), opacity: 1, offset: .10 },
        { transform: transform(path[1]), opacity: 1, offset: Math.max(.11, Math.min(.89, corner)) },
        { transform: transform(path[2]), opacity: 1, offset: .90 },
        { transform: transform(path[2]), opacity: 0, offset: 1 },
      ];
    }
    reproject.current = () => animations.current.forEach((animation, index) => {
      (animation.effect as KeyframeEffect | null)?.setKeyframes(frames(index));
    });
    const unregister = register(() => reproject.current());
    // Yield after the initial room projection, then use compositor animations.
    const task = window.setTimeout(() => {
      if (stopped) return;
      animations.current = actors.current.filter((actor): actor is HTMLDivElement => !!actor).map((actor, index) => actor.animate(frames(index), { duration: 3800, delay: index * 140, easing: 'linear', fill: 'both' }));
      Promise.all(animations.current.map(animation => animation.finished)).then(() => { if (!stopped) finish(trip.id); }).catch(() => { if (!stopped) finish(trip.id); });
    }, 0);
    return () => { stopped = true; unregister(); window.clearTimeout(task); animations.current.forEach(animation => animation.cancel()); animations.current = []; reproject.current = () => {}; };
  }, [trip, finish, register]);
  useEffect(() => { reproject.current(); }, [size.width, size.height]);
  const movingRight = trip.points[2].x >= trip.points[0].x;
  return <div className="studio-arcade-trip" data-arcade-trip={trip.kind} aria-hidden="true">
    {trip.guestIds.map((id, index) => <div key={id} ref={node => { actors.current[index] = node; }} className="studio-arcade-actor" data-arcade-guest={trip.guestIndices[index]}>
      <div className={`studio-arcade-actor-sprite ${movingRight ? '' : 'is-facing-left'}`}><StudioArcadeAvatar seed={trip.groupId} index={trip.guestIndices[index]} walking /></div>
    </div>)}
  </div>;
}

export function StudioArcadeOverlay({ trips, finish }: { trips: ArcadeTrip[]; finish: (id: string) => void }) {
  const { camera, size } = useThree(), listeners = useRef(new Set<() => void>()), lastView = useRef('');
  const register = useCallback<Register>(project => { listeners.current.add(project); return () => { listeners.current.delete(project); }; }, []);
  useFrame(() => {
    const view = camera.matrixWorld.elements.join(',') + camera.projectionMatrix.elements.join(',') + size.width + ':' + size.height;
    if (view !== lastView.current) { lastView.current = view; listeners.current.forEach(project => project()); }
  });
  return <Html fullscreen zIndexRange={[24, 24]} calculatePosition={(_object, _camera, viewport) => [viewport.width / 2, viewport.height / 2]} style={{ pointerEvents: 'none' }}>
    <div className="studio-arcade-overlay" data-arcade-active={trips.length} aria-hidden="true">{trips.map(trip => <Trip key={trip.id} trip={trip} finish={finish} camera={camera} size={size} register={register} />)}</div>
  </Html>;
}
