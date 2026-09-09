import studioMaterialTokens from './studio-materials/arcade-geometry.json';
import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, SphereGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type AvatarSeed = string | number;
type Vec = [number, number, number];

/** Decorative, anonymous cast: no client identity or inferred appearance. */
export function studioArcadeAppearance(seed: AvatarSeed = 'mawall', index = 0) {
  let hash = 2166136261;
  for (const char of `${seed}:${index}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  // Avalanche neighbouring seat indices, so a party has a varied cast.
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  const value = (hash ^ (hash >>> 16)) >>> 0;
  return {
    skin: [studioMaterialTokens.studioArcadeAppearanceSkin, studioMaterialTokens.studioArcadeAppearanceSkin2, studioMaterialTokens.studioArcadeAppearanceSkin3, studioMaterialTokens.studioArcadeAppearanceSkin4, studioMaterialTokens.studioArcadeAppearanceSkin5][(value >>> 3) % 5],
    shirt: [studioMaterialTokens.studioArcadeAppearanceShirt, studioMaterialTokens.studioArcadeAppearanceShirt2, studioMaterialTokens.studioArcadeAppearanceShirt3, studioMaterialTokens.studioArcadeAppearanceShirt4, studioMaterialTokens.studioArcadeAppearanceShirt5, studioMaterialTokens.studioArcadeAppearanceShirt6][(value >>> 8) % 6],
    trousers: [studioMaterialTokens.studioArcadeAppearanceTrousers, studioMaterialTokens.studioArcadeAppearanceTrousers2, studioMaterialTokens.studioArcadeAppearanceTrousers3][(value >>> 12) % 3],
    hair: [studioMaterialTokens.studioArcadeAppearanceHair, studioMaterialTokens.studioArcadeAppearanceHair2, studioMaterialTokens.studioArcadeAppearanceHair3, studioMaterialTokens.studioArcadeAppearanceHair4][(value >>> 16) % 4],
    style: (value >>> 21) % 4,
  };
}

/** A single vertex-colour mesh, also consumed by the existing seating batcher. */
export function buildStudioSeatedGuestGeometry(seed: AvatarSeed = 'mawall', index = 0) {
  const look = studioArcadeAppearance(seed, index), parts: BufferGeometry[] = [];
  function add(source: BufferGeometry, color: string, at: Vec, rotation?: Vec, scale?: Vec) {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    if (scale) geometry.scale(...scale);
    if (rotation) { geometry.rotateX(rotation[0]); geometry.rotateY(rotation[1]); geometry.rotateZ(rotation[2]); }
    geometry.translate(...at);
    const tint = new Color(color), count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b; }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.clearGroups(); parts.push(geometry);
  }
  // Keep bevels on silhouettes; sub-centimetre facial/clothing marks stay cheap.
  const box = (size: Vec, at: Vec, color: string, radius = 0, rotation?: Vec) => add(radius >= .013 ? new RoundedBoxGeometry(...size, 1, radius) : new BoxGeometry(...size), color, at, rotation);
  const ball = (size: Vec, at: Vec, color: string) => add(new SphereGeometry(1, 8, 5), color, at, undefined, size);
  const cylinder = (radius: number, height: number, at: Vec, color: string, rotation?: Vec) => add(new CylinderGeometry(radius, radius, height, 8), color, at, rotation);
  // Chair-local origin and forward +Z agree with both legacy and detailed chairs.
  // Hip height is 0.49 m; feet rest on y=0 instead of scaling with the tabletop.
  box([.254, .284, .161], [0, .689, .018], look.shirt, .031);
  box([.228, .079, .203], [0, .509, .042], look.trousers, .024);
  cylinder(.037, .079, [0, .856, .022], look.skin);
  box([.249, .219, .229], [0, .974, .03], look.skin, .035);
  box([.261, .079, .237], [0, 1.123, .017], look.hair, .03);
  // A swept fringe, with four distinct silhouettes rather than recoloured heads.
  box([.13, .071, .045], [-.05, 1.082, .149], look.hair, .016, [0, 0, -.13]);
  box([.075, .036, .036], [.056, 1.105, .136], look.hair, .009, [0, 0, -.14]);
  if (look.style === 1) {
    box([.27, .164, .084], [0, 1.009, -.082], look.hair, .025);
    for (const side of [-1, 1]) box([.034, .119, .161], [side * .117, 1.022, -.011], look.hair, .012);
  } else if (look.style === 2) {
    for (let i = 0; i < 7; i++) {
      const angle = i / 7 * Math.PI * 2;
      ball([.05, .042, .048], [Math.sin(angle) * .087, 1.139 + i % 2 * .011, .012 + Math.cos(angle) * .07], look.hair);
    }
  } else if (look.style === 3) {
    ball([.063, .059, .061], [0, 1.193, -.028], look.hair);
    cylinder(.039, .016, [0, 1.159, -.02], look.shirt);
  }
  for (const side of [-1, 1]) {
    ball([.024, .033, .024], [side * .128, 1.001, .031], look.skin);
    // Readable face from the entry camera, without facial identity detail.
    box([.022, .029, .007], [side * .052, 1.015, .16], studioMaterialTokens.buildStudioSeatedGuestGeometry, .002);
    box([.007, .008, .002], [side * .052 - .003, 1.022, .165], studioMaterialTokens.buildStudioSeatedGuestGeometry2);
    box([.039, .044, .01], [side * .041, .81, .104], studioMaterialTokens.buildStudioSeatedGuestGeometry3, .003, [0, 0, side * .32]);
    cylinder(.044, .153, [side * .146, .728, .051], look.shirt, [-.43, 0, side * .13]);
    cylinder(.028, .15, [side * .151, .672, .146], look.skin, [Math.PI / 2 - .23, 0, side * .05]);
    ball([.032, .025, .039], [side * .153, .689, .226], look.skin);
    box([.085, .096, .223], [side * .065, .506, .119], look.trousers, .018);
    box([.075, .389, .077], [side * .065, .276, .215], look.trousers, .012, [.03, 0, 0]);
    box([.087, .065, .156], [side * .065, .055, .257], studioMaterialTokens.buildStudioSeatedGuestGeometry4, .017);
    box([.089, .017, .157], [side * .065, .012, .258], studioMaterialTokens.buildStudioSeatedGuestGeometry5, .004);
    box([.069, .018, .043], [side * .065, .085, .268], look.shirt, .004);
  }
  box([.044, .057, .006], [.063, .728, .102], studioMaterialTokens.buildStudioSeatedGuestGeometry6, .004);
  box([.031, .038, .007], [.063, .73, .107], look.shirt, .003);
  ball([.017, .02, .019], [0, .993, .153], look.skin);
  box([.028, .007, .004], [0, .963, .16], studioMaterialTokens.buildStudioSeatedGuestGeometry7, .002);
  const geometry = mergeGeometries(parts, false)!;
  parts.forEach(part => part.dispose());
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}
