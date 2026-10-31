/**
 * A marca da MaWall em pontos da termica, desenhada a partir das MESMAS formas
 * do `RestaurantOsMark` (viewBox 48x48): quatro cantoneiras arredondadas e o
 * nucleo no centro. Nada de PNG embutido: a geometria e calculada aqui, sai
 * nitida em qualquer escala e nao depende de arquivo nenhum no servidor.
 *
 * As partes com `opacity` no SVG viram retícula (Bayer 4x4): a termica so tem
 * preto, e a retícula e o jeito de imprimir "cinza" sem borrar.
 */

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

type Shape = (x: number, y: number) => boolean;

function rect(x0: number, y0: number, x1: number, y1: number): Shape {
  return (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

/** Cantoneira em L com o canto externo arredondado (raio 6, como no SVG). */
function bracket(
  bars: Shape[],
  corner: { cx: number; cy: number; dx: -1 | 1; dy: -1 | 1 },
): Shape {
  return (x, y) => {
    if (!bars.some((bar) => bar(x, y))) return false;
    const outsideX = (x - corner.cx) * corner.dx > 0;
    const outsideY = (y - corner.cy) * corner.dy > 0;
    if (outsideX && outsideY) {
      return Math.hypot(x - corner.cx, y - corner.cy) <= 6;
    }
    return true;
  };
}

const LAYERS: Array<{ shape: Shape; ink: number }> = [
  {
    // Superior esquerda (cheia).
    shape: bracket([rect(7, 7, 20, 15), rect(7, 7, 15, 19)], {
      cx: 13,
      cy: 13,
      dx: -1,
      dy: -1,
    }),
    ink: 1,
  },
  {
    // Superior direita (opacity .72).
    shape: bracket([rect(28, 7, 41, 15), rect(33, 7, 41, 20)], {
      cx: 35,
      cy: 13,
      dx: 1,
      dy: -1,
    }),
    ink: 0.72,
  },
  {
    // Inferior direita (cheia).
    shape: bracket([rect(33, 29, 41, 41), rect(28, 33, 41, 41)], {
      cx: 35,
      cy: 35,
      dx: 1,
      dy: 1,
    }),
    ink: 1,
  },
  {
    // Inferior esquerda (opacity .72).
    shape: bracket([rect(7, 28, 15, 41), rect(7, 33, 20, 41)], {
      cx: 13,
      cy: 35,
      dx: -1,
      dy: 1,
    }),
    ink: 0.72,
  },
  {
    // Nucleo.
    shape: (x, y) => Math.hypot(x - 24, y - 24) <= 5.5,
    ink: 1,
  },
  {
    // Anel (stroke 1.5, opacity .25).
    shape: (x, y) => Math.abs(Math.hypot(x - 24, y - 24) - 11.5) <= 0.75,
    ink: 0.25,
  },
];

export interface RasterImage {
  widthDots: number;
  heightDots: number;
  /** Linha a linha, 8 pontos por byte, bit mais alto a esquerda (GS v 0). */
  bits: Uint8Array;
}

/**
 * Desenha a marca num quadrado de `48 * scale` pontos. O recorte 4..44 tira a
 * margem vazia do viewBox, entao o quadrado impresso e so a marca.
 */
export function mawallMarkRaster(scale = 3): RasterImage {
  const from = 4;
  const span = 40;
  const size = span * scale;
  const widthDots = Math.ceil(size / 8) * 8;
  const rowBytes = widthDots / 8;
  const bits = new Uint8Array(rowBytes * size);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      // Centro do ponto, em unidades do viewBox.
      const x = from + (px + 0.5) / scale;
      const y = from + (py + 0.5) / scale;
      let ink = 0;
      for (const layer of LAYERS) {
        if (layer.shape(x, y)) ink = Math.max(ink, layer.ink);
      }
      if (ink <= 0) continue;
      const threshold = (BAYER_4X4[py % 4][px % 4] + 0.5) / 16;
      if (ink < threshold) continue;
      bits[py * rowBytes + (px >> 3)] |= 0x80 >> (px & 7);
    }
  }
  return { widthDots, heightDots: size, bits };
}
