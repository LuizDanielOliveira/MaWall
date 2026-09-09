import studioMaterialTokens from './studio-materials/catalog-thumbnails.json';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrthographicCamera } from 'three';
import { StudioSurfaceLibrary } from './StudioSurfaceMaterial';
import { StudioMaterialLighting } from './StudioMaterialLighting';
import { StudioModel } from './StudioDecor';
import { CATALOG, type CatalogEntry, type StudioObject } from './salon-studio-model';
import { captureStudioThumbnailAsync, createStudioThumbnailRenderer } from './studio-renderer';
import { observeStudioThumbnailTargets, scheduleStudioThumbnailWork, type StudioThumbnailVisibility } from './studio-thumbnail-work';

/** Carencia antes de devolver o contexto das miniaturas quando a fila esvazia. */
const CONTEXT_GRACE_MS = 4000;

function Capture({ id, width, depth, height, onCapture }: { id: string; width: number; depth: number; height: number; onCapture: (id: string, image: string) => void }) {
  const { gl, camera, size, advance } = useThree();
  useEffect(() => {
    const request = new AbortController();
    const handle = requestAnimationFrame(async () => {
      const cam = camera as OrthographicCamera;
      cam.position.set(4, 3.6 + height / 2, 5);
      cam.lookAt(0, height * .45, 0);
      cam.zoom = Math.min(size.width / ((width + depth) * .7 + .3), size.height / (height + (width + depth) * .33 + .3));
      cam.updateProjectionMatrix();
      // Advance once so projected signs/shadows update before the single draw.
      advance(performance.now());
      try {
        const image = await captureStudioThumbnailAsync(gl, 'image/webp', .86, request.signal);
        if (!request.signal.aborted) onCapture(id, image);
      } catch { if (!request.signal.aborted) onCapture(id, ''); }
    });
    return () => { cancelAnimationFrame(handle); request.abort(); };
  }, [gl, camera, size.width, size.height, id, width, depth, height, onCapture, advance]);
  return null;
}

/** One context, idle-scheduled geometry and only currently visible catalogue cards. */
export function StudioCatalogThumbnails({ onCapture, selected, items = CATALOG, cachedIds = [] }: { onCapture: (id: string, image: string) => void; selected?: StudioObject; items?: CatalogEntry[]; cachedIds?: string[] }) {
  const root = useRef<HTMLDivElement>(null);
  const completed = useRef(new Set<string>());
  const lastSelection = useRef('');
  const [, renderNext] = useState(0);
  const [visibility, setVisibility] = useState<StudioThumbnailVisibility>({ ids: new Set(), selection: false });
  const [readyKey, setReadyKey] = useState('');
  const itemsKey = items.map(item => item.id).join('|');
  // Staff positioning, table status and room metadata do not change furniture imagery.
  const selectionKey = selected && !selected.appearance.assetId ? JSON.stringify([
    selected.width, selected.height, selected.appearance.kind, selected.appearance.height,
    selected.appearance.material, selected.appearance.color, selected.appearance.accent,
    selected.appearance.shape, selected.appearance.seats, selected.appearance.variant, selected.appearance.text,
  ]) : '';
  useEffect(() => {
    const studio = root.current?.closest<HTMLElement>('.mawall-studio');
    return studio ? observeStudioThumbnailTargets(studio, setVisibility) : undefined;
  }, [itemsKey, !!selected]);
  const selection = visibility.selection && selectionKey && selectionKey !== lastSelection.current ? selected : undefined;
  const cached = new Set(cachedIds);
  const item = selection ? undefined : items.find(entry => visibility.ids.has(entry.id) && !completed.current.has(entry.id) && !cached.has(entry.id));
  const taskKey = selection ? `selection:${selectionKey}` : item?.id ?? '';
  useEffect(() => {
    if (!taskKey) { setReadyKey(''); return; }
    const doc = root.current?.ownerDocument;
    return doc ? scheduleStudioThumbnailWork(doc, () => setReadyKey(taskKey), taskKey.startsWith('selection:') ? 160 : 0) : undefined;
  }, [taskKey]);
  const onComplete = useCallback((_id: string, image: string) => {
    onCapture(item?.id ?? 'selection', image);
    if (item) completed.current.add(item.id);
    else lastSelection.current = selectionKey;
    renderNext(current => current + 1);
  }, [item, selectionKey, onCapture]);
  // Criar um contexto WebGL custa muito mais do que segurar um contexto ocioso
  // por alguns segundos. Rolar o catalogo esvazia e reenche a fila varias vezes:
  // sem carencia, cada volta derruba e recria o contexto, e o console enche de
  // "Context Lost". A carencia nao vale quando a aba sai de vista — ai o
  // contexto e devolvido na hora, que era a intencao original da liberacao.
  const wanted = Boolean(taskKey && readyKey);
  const [alive, setAlive] = useState(false);
  useEffect(() => {
    if (wanted) { setAlive(true); return; }
    const doc = root.current?.ownerDocument, view = doc?.defaultView;
    if (!doc || !view || doc.visibilityState === 'hidden') { setAlive(false); return; }
    const timer = view.setTimeout(() => setAlive(false), CONTEXT_GRACE_MS);
    const onVisibility = () => { if (doc.visibilityState === 'hidden') { view.clearTimeout(timer); setAlive(false); } };
    doc.addEventListener('visibilitychange', onVisibility);
    return () => { view.clearTimeout(timer); doc.removeEventListener('visibilitychange', onVisibility); };
  }, [wanted]);
  let content = null;
  if (taskKey && readyKey === taskKey) {
    const kind = selection?.appearance.kind ?? item!.kind;
    const width = (selection?.width ?? item!.width) / 100, depth = (selection?.height ?? item!.depth) / 100;
    const height = selection?.appearance.height ?? item?.height ?? 1;
    const model = { kind, width, depth, height, material: selection?.appearance.material ?? item?.material ?? 'walnut' as const,
      color: selection?.appearance.color ?? item?.color, accent: selection?.appearance.accent ?? item?.accent ?? studioMaterialTokens.fallbackAccent, shape: selection?.appearance.shape ?? item?.shape, seats: selection?.appearance.seats ?? item?.seats,
      variant: selection?.appearance.variant ?? item?.variant, text: selection?.appearance.text };
    const objectHeight = !model.variant && ['bar', 'kitchen'].includes(kind) ? height * 2.2 : height;
    content = <><StudioModel {...model} /><Capture id={taskKey} width={width + (kind === 'table' ? .85 : .1)} depth={depth + (kind === 'table' ? .85 : .1)} height={objectHeight} onCapture={onComplete} /></>;
  }
  // Keep the same context between queued cards; release it when the visible queue
  // finishes, the inspector closes or the document goes into the background.
  return <div ref={root} className="studio-thumbnail-renderer" aria-hidden="true">{alive && <Canvas orthographic frameloop="never" dpr={1.5} gl={createStudioThumbnailRenderer} camera={{ near: .1, far: 50 }}>
    <StudioSurfaceLibrary>
      <StudioMaterialLighting />
      <ambientLight intensity={.4} /><directionalLight position={[3, 5, 4]} intensity={2.8} color={studioMaterialTokens.keyLight} /><directionalLight position={[-3, 2, 0]} intensity={.5} color={studioMaterialTokens.fillLight} />
      {content}
    </StudioSurfaceLibrary>
  </Canvas>}</div>;
}
