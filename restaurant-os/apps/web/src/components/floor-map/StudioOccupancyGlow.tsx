import { memo } from 'react';
import { useThree } from '@react-three/fiber';
import { AdditiveBlending } from 'three';
import { isStudioSVGRenderer } from './studio-renderer-kind';
import { studioRadialFalloff } from './studio-radial-falloff';

const noRaycast = () => undefined;

/**
 * A POCA DE LUZ DA MESA OCUPADA — a leitura do salao escuro.
 *
 * No tema escuro o salao esta em servico: pouca luz ambiente, pendentes acesas.
 * Cada mesa com gente acende esta poca quente no chao; mesa livre fica no
 * escuro. De longe o gerente ve QUANTO do salao esta aceso sem contar cadeira.
 *
 * E geometria, nao luz: uma malha por mesa ocupada, com o degrade radial que a
 * sombra de contato ja usa, em blending aditivo. Uma `pointLight` por mesa
 * seria a versao ingenua — e recompilaria todo material da cena a cada mesa que
 * enche ou esvazia, alem de estourar o limite de uniforms num salao grande.
 *
 * Pocas vizinhas se somam: uma area cheia acende junto. Isso e intencional.
 *
 * O projetor SVG ignora mapa de textura no material, entao ali a poca viraria
 * um retangulo chapado. Como ele e so previa, a poca simplesmente nao aparece.
 */
export const StudioOccupancyGlow = memo(function StudioOccupancyGlow({ width, depth, color, opacity }: {
  width: number; depth: number; color: string; opacity: number;
}) {
  const gl = useThree(state => state.gl);
  if (isStudioSVGRenderer(gl)) return null;
  return <mesh position={[0, .0006, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[width, depth, 1]} renderOrder={-996} raycast={noRaycast}>
    <planeGeometry args={[1, 1]} />
    <meshBasicMaterial map={studioRadialFalloff()} color={color} transparent opacity={opacity} depthWrite={false} blending={AdditiveBlending} toneMapped={false} />
  </mesh>;
});
