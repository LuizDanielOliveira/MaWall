import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Group } from 'three';
import { batchSeatingGeometry, disposeSeatingBatch } from './studio-seating-batch';

// Fiber still owns, updates and disposes this subtree; attaching it manually
// prevents Object3D.add from putting its authoring meshes into the live scene.
const attachSource = () => () => {};

export const StudioSeatingBatch = memo(function StudioSeatingBatch({ children, cacheKey }: { children: ReactNode; cacheKey: string }) {
  // Authoring meshes belong to React, but never to the rendered scene. An
  // invisible group still updates every descendant's world matrix each frame
  // and Three's raycaster visits it on every pointer event. A detached source
  // keeps both traversals limited to the small, visible geometry batches.
  const source = useRef<Group>(null);
  const [batch, setBatch] = useState<Group | null>(null);
  useLayoutEffect(() => {
    if (!source.current) return;
    const next = batchSeatingGeometry(source.current);
    setBatch(next);
    return () => disposeSeatingBatch(next);
  }, [source, cacheKey]);
  return <group>
    <group ref={source} attach={attachSource}>{children}</group>
    {batch && <primitive object={batch} dispose={null} />}
  </group>;
}, (previous, next) => previous.cacheKey === next.cacheKey);
