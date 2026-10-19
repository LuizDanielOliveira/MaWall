import { memo, useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { StudioSurfaceMaterial } from './StudioSurfaceMaterial';
import { isStudioSVGRenderer } from './studio-renderer-kind';
import type { StudioAppearance } from './salon-studio-model';
import { buildStudioEquipmentGeometry } from './studio-equipment-geometry';
import { STUDIO_SURFACE_ATTRIBUTE, studioVertexSurface, studioVertexSurfaceKey } from './studio-vertex-surface';

// Opaque parts carry roughness/metalness per vertex; the hook reads them.
const VERTEX_SURFACE = { onBeforeCompile: studioVertexSurface, customProgramCacheKey: studioVertexSurfaceKey };

export const StudioEquipment = memo(function StudioEquipment({ appearance, width, depth }: {
  appearance: StudioAppearance & { variant?: string }; width: number; depth: number;
}) {
  const variant = appearance.variant ?? 'kitchen-industrial';
  const software = useThree(({ gl }) => isStudioSVGRenderer(gl));
  const model = useMemo(() => buildStudioEquipmentGeometry(variant, appearance.color, appearance.accent, appearance.material), [variant, appearance.color, appearance.accent, appearance.material]);
  useEffect(() => () => model.parts.forEach(({ geometry }) => geometry.dispose()), [model]);
  const [w, h, d] = model.size;
  return <group scale={[width / w, appearance.height / h, depth / d]}>
    {/* Um painel que se ve atraves nao lanca sombra de caixa e o projetor SVG nao
      sabe desenha-lo. Ate 09/09/2026 esses dois fatos eram inferidos de
      `finish.transmission`, que existia como efeito colateral da refracao; ao
      trocar refracao por transparencia o marcador sumiria junto. `surface` nao
      serve no lugar dele: das tres pecas de vidro do catalogo so a porta de forno
      e transvazada — as outras duas sao vidro macico, que projeta sombra sim. A
      pergunta certa e "da para ver atraves?", e `transparent` responde. */}
    {model.parts.map(({ geometry, finish }, index) => software && finish.transparent ? null : <mesh key={index} geometry={geometry} castShadow={!finish.transparent} receiveShadow>
      <StudioSurfaceMaterial {...finish} {...(geometry.hasAttribute(STUDIO_SURFACE_ATTRIBUTE) ? VERTEX_SURFACE : undefined)} surface={finish.surface ?? 'paint'} vertexColors={geometry.hasAttribute('color')} />
    </mesh>)}
  </group>;
});
