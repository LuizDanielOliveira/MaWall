import { DataTexture, LinearFilter, RGBAFormat } from 'three';

/** Perfil radial compartilhado pela sombra de contato e pela poca de luz. */
export const STUDIO_RADIAL_STOPS = [[0, 1], [.22, .73], [.5, .38], [.75, .1], [1, 0]] as const;

const SIZE = 64;
let shared: DataTexture | null = null;

function alphaAt(radius: number): number {
  for (let index = 1; index < STUDIO_RADIAL_STOPS.length; index++) {
    const previous = STUDIO_RADIAL_STOPS[index - 1], next = STUDIO_RADIAL_STOPS[index];
    if (radius <= next[0]) {
      const t = (radius - previous[0]) / (next[0] - previous[0]);
      return previous[1] + (next[1] - previous[1]) * t;
    }
  }
  return 0;
}

/**
 * UMA textura para todo o salao, nao uma por movel.
 *
 * O degrade e branco e identico em todos os usos — quem varia e a `color` e a
 * `opacity` do material. Antes cada sombra de contato gerava a sua propria
 * DataTexture de 64x64 no `useMemo`: num salao de 40 objetos isso era 40 lacos
 * de 4.096 pixels e 40 texturas na GPU dizendo exatamente a mesma coisa.
 *
 * Nao ha `dispose`: sao 16 KB que vivem enquanto a aba viver, e devolver a
 * textura enquanto qualquer movel ainda a usa seria pior que guarda-la. O three
 * mantem o upload por renderizador, entao a mesma textura serve a cena e as
 * miniaturas sem conflito, e um contexto perdido apenas reenvia no proximo uso.
 */
export function studioRadialFalloff(): DataTexture {
  if (shared) return shared;
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const radius = Math.hypot((x + .5) / SIZE * 2 - 1, (y + .5) / SIZE * 2 - 1);
    const offset = (y * SIZE + x) * 4;
    pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 255;
    pixels[offset + 3] = Math.round(Math.max(0, alphaAt(radius)) * 255);
  }
  shared = new DataTexture(pixels, SIZE, SIZE, RGBAFormat);
  shared.name = 'mawall-radial-falloff';
  shared.minFilter = LinearFilter; shared.magFilter = LinearFilter;
  shared.needsUpdate = true;
  return shared;
}
