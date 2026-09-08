import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Mesh, type Group } from 'three';
import { batchSeatingGeometry, disposeSeatingBatch } from './studio-seating-batch';

export function StudioSeatingBatch({ children, cacheKey }: { children: ReactNode; cacheKey: string }) {
  const source = useRef<Group>(null);
  const [batch, setBatch] = useState<Group | null>(null);
  useLayoutEffect(() => {
    if (!source.current) return;
    // Three's raycaster also traverses invisible subtrees. Only the visible
    // merged meshes should participate in editor picking, once per surface.
    source.current.traverse(object => { if (object instanceof Mesh) object.raycast = () => {}; });
    const next = batchSeatingGeometry(source.current);
    setBatch(next);
    return () => disposeSeatingBatch(next);
  }, [cacheKey]);
  return <group>
    <group ref={source} visible={false}>{children}</group>
    {batch && <primitive object={batch} dispose={null} />}
  </group>;
}
