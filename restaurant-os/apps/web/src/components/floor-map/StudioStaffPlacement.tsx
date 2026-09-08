import studioMaterialTokens from './studio-materials/staff-placement.json';
import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Plane, Vector3 } from 'three';
import type { StudioObject } from './salon-studio-model';
import { studioStaffAnchor, studioStaffLocalToWorld } from './salon-staff-model';

type Props = {
  object: StudioObject; editing: boolean; selected: boolean; children: ReactNode;
  onSelect: (id: string) => void; onMove: (id: string, x: number, z: number) => void;
  onDragStart: () => void; onDragEnd: () => void; setDragging: (value: boolean) => void;
};

/** Staff owns its pointer capture so moving a person never drags the furniture. */
export const StudioStaffPlacement = memo(function StudioStaffPlacement({ object, editing, selected, children, onSelect, onMove, onDragStart, onDragEnd, setDragging }: Props) {
  const { raycaster, gl, invalidate } = useThree();
  const anchor = studioStaffAnchor(object.appearance, object.width / 100, object.height / 100);
  const floor = useMemo(() => new Plane(new Vector3(0, 1, 0), 0), []);
  const drag = useRef<{ id: number; point: Vector3; world: { x: number; z: number }; target: { releasePointerCapture?: (id: number) => void }; moved: boolean } | null>(null);
  const finish = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    try { active.target.releasePointerCapture?.(active.id); } catch { /* Browser may have cancelled capture. */ }
    setDragging(false); onDragEnd();
  }, [onDragEnd, setDragging]);
  useEffect(() => {
    if (!editing || object.locked) return;
    const canvas = gl.domElement;
    const cancelPointer = (event: PointerEvent) => { if (drag.current?.id === event.pointerId) finish(); };
    canvas.addEventListener('pointercancel', cancelPointer); canvas.addEventListener('lostpointercapture', cancelPointer);
    window.addEventListener('blur', finish);
    return () => { canvas.removeEventListener('pointercancel', cancelPointer); canvas.removeEventListener('lostpointercapture', cancelPointer); window.removeEventListener('blur', finish); finish(); };
  }, [gl, editing, object.locked, finish]);
  useEffect(() => { if (!editing || object.locked) finish(); }, [editing, object.locked, finish]);
  function down(event: ThreeEvent<PointerEvent>) {
    if (event.button !== 0 || !editing) return;
    event.stopPropagation(); onSelect(object.id);
    if (object.locked || drag.current) return;
    const hit = raycaster.ray.intersectPlane(floor, new Vector3());
    if (!hit) return;
    const target = event.target as unknown as { setPointerCapture?: (id: number) => void; releasePointerCapture?: (id: number) => void };
    const world = studioStaffLocalToWorld(object, { x: anchor.position[0], z: anchor.position[2] });
    drag.current = { id: event.pointerId, point: hit.clone(), world, target, moved: false };
    onDragStart(); setDragging(true); target.setPointerCapture?.(event.pointerId);
  }
  function move(event: ThreeEvent<PointerEvent>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    event.stopPropagation();
    const hit = raycaster.ray.intersectPlane(floor, new Vector3()); if (!hit) return;
    const dx = hit.x - active.point.x, dz = hit.z - active.point.z;
    if (!active.moved && Math.abs(dx) + Math.abs(dz) < .015) return;
    active.moved = true;
    onMove(object.id, active.world.x + dx, active.world.z + dz); invalidate();
  }
  function up(event: ThreeEvent<PointerEvent>) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    event.stopPropagation(); finish();
  }
  return <group position={anchor.position} rotation={[0, anchor.rotation, 0]} onPointerDown={down} onPointerMove={editing ? move : undefined} onPointerUp={editing ? up : undefined}>
    {editing && selected && <group>
      <mesh position={[0, .025, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[.29, .32, 32]} /><meshBasicMaterial color={studioMaterialTokens.placementHandle} depthWrite={false} /></mesh>
      <mesh position={[0, .03, .43]} rotation={[Math.PI / 2, 0, 0]}><coneGeometry args={[.075, .17, 3]} /><meshBasicMaterial color={studioMaterialTokens.placementHandle} /></mesh>
    </group>}
    {children}
  </group>;
});
