import { DataTexture, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';

export type StudioSurface = 'wood' | 'stone' | 'ceramic' | 'steel' | 'paint' | 'fabric' | 'leaf' | 'glass';
export type StudioSurfaceMaps = { map: DataTexture; bumpMap: DataTexture; roughnessMap: DataTexture };
const SIZE = 256;
const TAU = Math.PI * 2;
const fract = (value: number) => value - Math.floor(value);
const hash = (x: number, y: number) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const wave = (x: number) => .5 + Math.sin(x) * .5;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

type SurfaceBytes = { albedo: Uint8Array; bump: Uint8Array; roughness: Uint8Array };
/** O calculo abaixo e puro: mesma superficie, mesmos bytes, sempre. Guardar os
 * buffers tira ~160 ms de seno/potencia sincronos de dentro do render do React
 * a cada canvas montado (a cena e as miniaturas montam a mesma biblioteca).
 * Cada canvas continua dono das SUAS DataTexture, entao o dispose nao muda. */
const bytesBySurface = new Map<StudioSurface, SurfaceBytes>();

function surfaceBytes(surface: StudioSurface): SurfaceBytes {
  const cached = bytesBySurface.get(surface);
  if (cached) return cached;
  const albedo = new Uint8Array(SIZE * SIZE * 4), bump = new Uint8Array(albedo.length), roughness = new Uint8Array(albedo.length);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = x / SIZE, v = y / SIZE, grain = hash(x, y);
    let height: number, tone: number, matte: number;
    if (surface === 'wood') {
      const warp = Math.sin(v * TAU) * .13 + Math.sin(v * TAU * 3 + u * TAU) * .055;
      const fiber = wave((u * 31 + warp) * TAU), pore = Math.pow(wave((u * 69 + warp * 2) * TAU), 15);
      height = .43 + fiber * .13 - pore * .15 + grain * .05;
      tone = .86 + fiber * .1 - pore * .07 + grain * .035;
      matte = .76 + fiber * .15 + grain * .08;
    } else if (surface === 'stone') {
      const warp = Math.sin(u * TAU * 2) * .11 + Math.sin(v * TAU * 3 + u * TAU) * .035;
      const vein = Math.pow(wave((v * 4 + u * 2 + warp) * TAU), 27);
      tone = .975 - vein * .19 - grain * .02; height = .5 + grain * .035 - vein * .014; matte = .75 + grain * .2;
    } else if (surface === 'steel') {
      const brushed = hash(0, y);
      height = .46 + brushed * .1 + grain * .025; tone = .91 + brushed * .065 + grain * .02; matte = .7 + brushed * .24;
    } else if (surface === 'fabric') {
      const warp = wave(u * TAU * 64), weft = wave(v * TAU * 64);
      height = .31 + warp * .2 + weft * .2 + grain * .07;
      tone = .85 + Math.max(warp, weft) * .12 + grain * .03; matte = .95 + grain * .05;
    } else if (surface === 'leaf') {
      const spine = Math.exp(-Math.pow((u - .5) * 80, 2));
      const veins = Math.pow(wave((v * 9 - Math.abs(u - .5) * 5) * TAU), 18) * Math.sin(u * Math.PI);
      height = .4 + spine * .25 + veins * .13; tone = .84 + spine * .11 + veins * .08 + grain * .025; matte = .78 + grain * .12;
    } else {
      height = .47 + grain * (surface === 'ceramic' ? .05 : .08);
      tone = .96 + grain * .04; matte = .84 + grain * .16;
    }
    const i = (y * SIZE + x) * 4;
    for (let c = 0; c < 3; c++) { albedo[i + c] = Math.round(clamp(tone) * 255); bump[i + c] = Math.round(clamp(height) * 255); roughness[i + c] = Math.round(clamp(matte) * 255); }
    albedo[i + 3] = bump[i + 3] = roughness[i + 3] = 255;
  }
  const bytes: SurfaceBytes = { albedo, bump, roughness };
  bytesBySurface.set(surface, bytes);
  return bytes;
}

/** Deterministic, tileable micro-surfaces. No downloads, canvas or external assets. */
export function createStudioSurfaceMaps(surface: StudioSurface): StudioSurfaceMaps {
  const { albedo, bump, roughness } = surfaceBytes(surface);
  const texture = (bytes: Uint8Array, suffix: string) => {
    const result = new DataTexture(bytes, SIZE, SIZE, RGBAFormat, UnsignedByteType);
    result.name = `mawall-${surface}-${suffix}`;
    result.wrapS = result.wrapT = RepeatWrapping;
    result.generateMipmaps = true; result.minFilter = LinearMipmapLinearFilter;
    result.anisotropy = 4; result.needsUpdate = true;
    return result;
  };
  const map = texture(albedo, 'colour'); map.colorSpace = SRGBColorSpace;
  return { map, bumpMap: texture(bump, 'relief'), roughnessMap: texture(roughness, 'roughness') };
}
