import { memo, useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { Frustum, Group, Matrix4, MeshStandardMaterial, Sphere } from 'three';
import { applyStudioStaffPose, buildStudioStaffGeometry, createStudioStaffRig, STUDIO_STAFF_FPS, STUDIO_STAFF_PARTS, STUDIO_STAFF_WORK_MS, type StudioStaffAvatarProps } from './studio-staff-geometry';
import { isStudioSVGRenderer } from './studio-renderer-kind';
import { subscribeStudioMotion, type StudioMotionControls } from './studio-motion-clock';
import { createStudioStaffBurst } from './studio-staff-motion';

/** Transform-only bursts share a 12 fps clock; no React updates or idle render loop. */
export const StudioStaffAvatar = memo(function StudioStaffAvatar({ role, seed, uniform, animated }: StudioStaffAvatarProps) {
  const model = useMemo(() => buildStudioStaffGeometry(role, seed, uniform), [role, seed, uniform]);
  const material = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: .72, metalness: .025 }), []);
  const rig = useMemo(() => {
    const next = createStudioStaffRig(model, material);
    next.root.name = `mawall-staff-${role}`;
    applyStudioStaffPose(model, next, role, 0);
    return next;
  }, [model, material, role]);
  const gl = useThree(state => state.gl), invalidate = useThree(state => state.invalidate);
  const camera = useThree(state => state.camera), controls = useThree(state => state.controls);
  useEffect(() => () => { for (const part of STUDIO_STAFF_PARTS) model[part].dispose(); }, [model]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    if (!animated || isStudioSVGRenderer(gl) || !('isWebGLRenderer' in gl) || gl.isWebGLRenderer !== true || typeof window === 'undefined') return;
    let moved = false;
    const frustum = new Frustum(), projection = new Matrix4(), worldBounds = new Sphere();
    const localBounds = model.bounds.getBoundingSphere(new Sphere());
    const offset = role === 'cook' ? 0 : role === 'cashier' ? 700 : 1450;
    const sampleBurst = createStudioStaffBurst(window.performance.now() + offset, STUDIO_STAFF_WORK_MS, 1000 / STUDIO_STAFF_FPS);
    function visible() {
      if (!rig.root.parent) return false;
      for (let object: Group | null = rig.root; object; object = object.parent as Group | null) if (!object.visible) return false;
      rig.root.updateWorldMatrix(true, false);
      camera.updateMatrixWorld();
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projection);
      worldBounds.copy(localBounds).applyMatrix4(rig.root.matrixWorld);
      return frustum.intersectsSphere(worldBounds);
    }
    function rest() {
      if (!moved) return false;
      applyStudioStaffPose(model, rig, role, 0);
      moved = false;
      return true;
    }
    return subscribeStudioMotion({ canvas: gl.domElement, controls: controls as unknown as StudioMotionControls | null, invalidate }, {
      pause: rest,
      update(now) {
        if (!visible()) return { next: Infinity, changed: rest() };
        const frame = sampleBurst(now);
        if (frame.progress > 0) {
          applyStudioStaffPose(model, rig, role, frame.progress);
          moved = true;
          return { next: frame.next, changed: true };
        }
        return { next: frame.next, changed: rest() };
      },
    });
  }, [animated, camera, controls, gl, invalidate, model, rig, role]);
  return <primitive object={rig.root} />;
});
