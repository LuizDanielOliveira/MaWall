import studioMaterialTokens from './studio-materials/accessory-geometry.json';
import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, Euler, Float32BufferAttribute,
  LatheGeometry, Matrix4, Quaternion, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createStudioLeafGeometry } from './StudioFoliageGeometry';

type V3 = [number, number, number];
type Finish = 'matte' | 'metal' | 'glow' | 'leaf' | 'ceramic';

/** Width, depth, height in metres. These are object bounds, not camera dimensions. */
export const STUDIO_ACCESSORY_DIMENSIONS = {
  'plant-olive': [1.1, 1.1, 1.95],
  'plant-palm': [1.25, 1.25, 2.1],
  'planter-floral': [1.65, .5, 1.05],
  'pendant-globe': [.48, .48, 2.65],
  'pendant-rattan': [.7, .7, 2.65],
  'floor-lamp': [.65, .55, 1.7],
  'chandelier-brass': [1.25, 1.25, 2.65],
  'trolley-service': [.95, .55, .98],
  'menu-board': [.62, .48, 1.15],
  'shelf-wine': [1.2, .42, 1.9],
} as const;
export const STUDIO_ACCESSORY_VARIANTS = new Set<string>(Object.keys(STUDIO_ACCESSORY_DIMENSIONS));
type Variant = keyof typeof STUDIO_ACCESSORY_DIMENSIONS;
const BRASS = studioMaterialTokens.brass;
const CERAMIC = studioMaterialTokens.ceramic;
const DARK = studioMaterialTokens.darkMetal;
const tint = (color: string, factor: number) => new Color(color).multiplyScalar(factor).getHexString();
const shaded = (color: string, factor: number) => `#${tint(color, factor)}`;

/** Hundreds of leaves, flutes and fittings share at most five material batches. */
class AccessoryGeometry {
  parts: Record<Finish, BufferGeometry[]> = { matte: [], metal: [], glow: [], leaf: [], ceramic: [] };

  add(source: BufferGeometry, color: string, at: V3 = [0, 0, 0], rotation: V3 = [0, 0, 0], scale: V3 = [1, 1, 1], finish: Finish = 'matte') {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    if (!geometry.getAttribute('uv')) geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 2), 2));
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    geometry.applyMatrix4(new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...rotation)), new Vector3(...scale)));
    const c = new Color(color), count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([c.r, c.g, c.b], i * 3);
    if (!geometry.getAttribute('color')) geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    this.parts[finish].push(geometry);
  }

  box(size: V3, at: V3, color: string, finish: Finish = 'matte', rotation: V3 = [0, 0, 0]) {
    // Modest subdivision retains detailing through the official SVG depth sorter.
    this.add(new BoxGeometry(...size, Math.min(4, Math.max(1, Math.ceil(size[0] / .28))), Math.min(5, Math.max(1, Math.ceil(size[1] / .3))), 1), color, at, rotation, [1, 1, 1], finish);
  }

  cylinder(radius: number, height: number, at: V3, color: string, finish: Finish = 'matte', bottom = radius, rotation: V3 = [0, 0, 0], segments = 12) {
    this.add(new CylinderGeometry(radius, bottom, height, segments), color, at, rotation, [1, 1, 1], finish);
  }

  orb(radius: number, at: V3, color: string, scale: V3 = [1, 1, 1], finish: Finish = 'matte') {
    const miniature = radius < .05;
    this.add(new SphereGeometry(radius, miniature ? 7 : 12, miniature ? 4 : 8), color, at, [0, 0, 0], scale, finish);
  }

  ring(radius: number, tube: number, at: V3, color: string, finish: Finish = 'metal', rotation: V3 = [Math.PI / 2, 0, 0], segments = 24) {
    this.add(new TorusGeometry(radius, tube, 4, segments), color, at, rotation, [1, 1, 1], finish);
  }

  rod(from: V3, to: V3, radius: number, color: string, finish: Finish = 'matte', bottom = radius) {
    const start = new Vector3(...from), end = new Vector3(...to), direction = end.clone().sub(start);
    const source = new CylinderGeometry(radius, bottom, Math.max(.0001, direction.length()), 6);
    source.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize()));
    this.add(source, color, start.add(end).multiplyScalar(.5).toArray() as V3, [0, 0, 0], [1, 1, 1], finish);
  }

  leaf(origin: V3, tip: V3, width: number, color: string, fold = .025, segments = 5, vein = false) {
    this.add(createStudioLeafGeometry(origin, tip, width, color, {
      fold, segments, vein, arch: Math.max(fold * 1.9, .018),
      twist: Math.sin(origin[0] * 19 + tip[2] * 17) * .45, slender: width < .036,
    }), color, [0, 0, 0], [0, 0, 0], [1, 1, 1], 'leaf');
  }

  finish() {
    return (Object.keys(this.parts) as Finish[]).flatMap((finish) => {
      const parts = this.parts[finish];
      if (!parts.length) return [];
      const geometry = mergeGeometries(parts, false);
      parts.forEach((part) => part.dispose());
      if (!geometry) throw new Error('Object geometry could not be assembled.');
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      return [{ finish, geometry }];
    });
  }
}

function pot(g: AccessoryGeometry, radius: number, height: number, color: string, y = 0) {
  const profile = [
    [radius * .70, 0], [radius * .75, .016], [radius * .81, height * .17],
    [radius * .99, height * .88], [radius, height * .975], [radius * .985, height],
    [radius * .90, height], [radius * .885, height - .027],
  ].map(([r, h]) => new Vector2(r, h));
  g.add(new LatheGeometry(profile, 24), color, [0, y, 0], [0, 0, 0], [1, 1, 1], 'ceramic');
  g.cylinder(radius * .887, .007, [0, y + height - .022, 0], studioMaterialTokens.potSoil, 'matte', radius * .887, [0, 0, 0], 24);
  g.cylinder(radius * .744, .014, [0, y + .012, 0], shaded(color, .67), 'ceramic', radius * .744, [0, 0, 0], 20);
  for (let i = 0; i < 18; i++) {
    const a = i / 18 * Math.PI * 2;
    g.rod([Math.cos(a) * radius * .80, y + .062, Math.sin(a) * radius * .80], [Math.cos(a) * radius * .977, y + height - .055, Math.sin(a) * radius * .977], .003, shaded(color, i % 2 ? .89 : 1.06), 'ceramic');
  }
  for (let i = 0; i < 9; i++) {
    const a = i * 2.3999, r = radius * .70 * Math.sqrt((i + 1) / 9);
    g.orb(.021, [Math.cos(a) * r, y + height - .016, Math.sin(a) * r], i % 2 ? studioMaterialTokens.pebbleLight : studioMaterialTokens.pebbleDark, [1, .4, .75]);
  }
}

function olive(g: AccessoryGeometry, color: string, accent: string) {
  pot(g, .255, .48, color);
  const trunk: V3[] = [[-.015, .46, .013], [.025, .80, -.018], [-.003, 1.12, -.005], [.041, 1.47, .028], [.025, 1.78, -.005]];
  for (let i = 0; i < trunk.length - 1; i++) {
    g.rod(trunk[i], trunk[i + 1], .031 - i * .006, i % 2 ? studioMaterialTokens.oliveBarkDark : studioMaterialTokens.oliveBarkLight, 'matte', .038 - i * .006);
    const p = trunk[i], q = trunk[i + 1];
    g.rod([p[0] + .021, p[1], p[2]], [q[0] + .015, q[1], q[2]], .003, studioMaterialTokens.oliveBarkHighlight);
  }
  for (let branch = 0; branch < 12; branch++) {
    const a = branch * 2.39996, tier = branch % 4, uneven = Math.sin(branch * 1.74) * .059;
    const root: V3 = [.01, .92 + tier * .12 + uneven, -.01];
    const elbow: V3 = [Math.cos(a) * .20, 1.19 + tier * .13 + uneven, Math.sin(a) * .20];
    const end: V3 = [Math.cos(a + .17) * (.36 + tier % 2 * .055), 1.32 + tier * .14 + uneven, Math.sin(a + .17) * (.36 + tier % 2 * .055)];
    g.rod(root, elbow, .011, studioMaterialTokens.oliveBranch, 'matte', .018);
    g.rod(elbow, end, .004, studioMaterialTokens.oliveTwig, 'matte', .011);
    for (let leaf = 0; leaf < 12; leaf++) {
      const t = -.26 + Math.floor(leaf / 2) / 6 * 1.20, side = leaf % 2 ? -1 : 1;
      const start: V3 = [elbow[0] + (end[0] - elbow[0]) * t, elbow[1] + (end[1] - elbow[1]) * t, elbow[2] + (end[2] - elbow[2]) * t];
      const angle = a + side * (1.17 + t * .26) + Math.sin(leaf * 1.51 + branch) * .34, length = .153 + (leaf + branch) % 3 * .022;
      const tip: V3 = [start[0] + Math.cos(angle) * length, start[1] + .021 + Math.sin(leaf * 1.4 + branch * .3) * .075, start[2] + Math.sin(angle) * length];
      g.leaf(start, tip, .034 + leaf % 3 * .003, shaded(accent, .84 + (leaf + branch) % 5 * .066), .009);
      if (leaf === 7 || leaf === 10) g.orb(.018, [start[0], start[1] - .021, start[2]], studioMaterialTokens.oliveFruit, [.74, 1, .74]);
    }
    // A terminal shoot breaks the silhouette above the older horizontal growth.
    g.leaf(end, [end[0] + Math.cos(a) * .07, end[1] + .137, end[2] + Math.sin(a) * .07], .028, shaded(accent, 1.12), .013);
  }
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4;
    g.leaf([.025, 1.72, -.005], [Math.cos(a) * .13, 1.85 + i % 2 * .08, Math.sin(a) * .13], .032, shaded(accent, 1.06), .012);
  }
}

function palm(g: AccessoryGeometry, color: string, accent: string) {
  pot(g, .27, .52, color);
  const stems: V3[] = [[-.052, 1.47, .025], [.049, 1.78, -.041], [.014, 1.20, .064]];
  stems.forEach((top, stem) => {
    const bottom: V3 = [(stem - 1) * .042, .50, .008];
    g.rod(bottom, top, .018, studioMaterialTokens.palmStem, 'matte', .029);
    for (let i = 0; i < 10; i++) {
      const t = .09 + i * .081;
      g.cylinder(.029 - t * .01, .008, [bottom[0] + (top[0] - bottom[0]) * t, bottom[1] + (top[1] - bottom[1]) * t, bottom[2] + (top[2] - bottom[2]) * t], studioMaterialTokens.palmRings, 'matte', .029 - t * .01, [0, 0, -.025], 8);
    }
  });
  for (let frond = 0; frond < 13; frond++) {
    const a = frond * 2.39996, root = stems[frond % 3], reach = .35 + frond % 3 * .065;
    const point = (t: number): V3 => [root[0] + Math.cos(a) * reach * t, root[1] + Math.sin(t * Math.PI) * (.27 + frond % 2 * .045) - .115 * t * t, root[2] + Math.sin(a) * reach * t];
    for (let j = 0; j < 5; j++) g.rod(point(j / 5), point((j + 1) / 5), .0043, studioMaterialTokens.palmRib);
    for (let j = 1; j < 9; j++) {
      const t = j / 10, start = point(t), length = .18 * Math.sin(t * Math.PI) + .033;
      for (const side of [-1, 1]) {
        const angle = a + side * (1.16 - t * .30);
        g.leaf(start, [start[0] + Math.cos(angle) * length, start[1] - .04 - t * .075, start[2] + Math.sin(angle) * length], .021 - t * .006, shaded(accent, .81 + (j + frond) % 5 * .058), .016, 4);
      }
    }
    const end = point(.88);
    g.leaf(end, point(1.12), .024, shaded(accent, 1.07), .008, 4);
  }
}

function floralPlanter(g: AccessoryGeometry, color: string, accent: string) {
  g.box([1.55, .4, .39], [0, .25, 0], color, 'ceramic');
  g.box([1.59, .028, .43], [0, .456, 0], shaded(color, 1.10), 'ceramic');
  g.box([1.45, .016, .32], [0, .473, 0], studioMaterialTokens.planterSoil);
  for (const x of [-.59, .59]) g.box([.07, .11, .3], [x, .055, 0], DARK);
  for (const side of [-1, 1]) {
    g.box([1.51, .011, .012], [0, .12, side * .203], BRASS, 'metal');
    for (let i = 0; i < 20; i++) g.box([.012, .29, .009], [-.724 + i * .076, .27, side * .199], shaded(color, .88), 'ceramic');
  }
  for (let plant = 0; plant < 7; plant++) {
    const x = (plant - 3) * .218, h = .33 + plant % 3 * .05;
    g.rod([x, .47, 0], [x, .48 + h, .025], .007, studioMaterialTokens.flowerStem);
    for (let j = 0; j < 14; j++) {
      const a = j * 2.4 + plant, tier = j % 4, origin: V3 = [x, .50 + tier * .049, 0];
      g.leaf(origin, [x + Math.cos(a) * .18, .60 + tier * .063, Math.sin(a) * .19], .047, shaded(accent, .80 + (j + plant) % 5 * .075), .028, 5, j % 4 === 0);
    }
    for (const side of [-1, 1]) {
      const start: V3 = [x + side * .038, .51, side * .04];
      g.leaf(start, [x + side * .065, .39 + plant % 2 * .045, side * .245], .047, shaded(accent, .91 + plant % 3 * .06), .024, 5, true);
    }
    for (let f = 0; f < 3; f++) {
      const fx = x + (f - 1) * .050, fy = .828 + plant % 3 * .052 + f % 2 * .032 + Math.sin(plant * 1.3 + f) * .025, fz = (f - 1) * .044;
      g.rod([x, .63, 0], [fx, fy, fz], .003, studioMaterialTokens.flowerTwig);
      const petals = plant % 3 === 0 ? studioMaterialTokens.petalOchre : plant % 3 === 1 ? studioMaterialTokens.petalCream : studioMaterialTokens.petalRose;
      for (let petal = 0; petal < 5; petal++) {
        const a = petal * Math.PI * 2 / 5;
        g.leaf([fx, fy, fz], [fx + Math.cos(a) * .046, fy + .014, fz + Math.sin(a) * .046], .025, petals, .010, 4);
      }
      g.orb(.012, [fx, fy + .015, fz], studioMaterialTokens.flowerCenter, [1, .55, 1]);
    }
  }
}

function suspension(g: AccessoryGeometry, color: string, accent: string, lower: number) {
  g.cylinder(.07, .035, [0, 2.63, 0], color, 'metal', .07, [0, 0, 0], 16);
  g.cylinder(.006, 2.61 - lower, [0, (2.61 + lower) / 2, 0], DARK, 'matte', .006, [0, 0, 0], 6);
  g.cylinder(.035, .058, [0, lower - .018, 0], accent, 'metal', .035, [0, 0, 0], 12);
}

function globePendant(g: AccessoryGeometry, color: string, accent: string) {
  suspension(g, color, accent, 2.34);
  g.orb(.221, [0, 2.109, 0], studioMaterialTokens.globeDiffuser, [1, 1, 1], 'glow');
  g.cylinder(.078, .029, [0, 2.326, 0], accent, 'metal', .06, [0, 0, 0], 20);
  g.ring(.221, .009, [0, 2.11, 0], color, 'metal');
  g.cylinder(.048, .024, [0, 1.895, 0], accent, 'metal', .026, [0, 0, 0], 12);
}

function rattanPendant(g: AccessoryGeometry, color: string, accent: string) {
  suspension(g, accent, accent, 2.39);
  g.orb(.072, [0, 2.16, 0], studioMaterialTokens.rattanBulb, [1, 1.2, 1], 'glow');
  const radius = (t: number) => .13 + Math.sin(t * Math.PI * .94) * .197;
  for (let rib = 0; rib < 24; rib++) {
    const a = rib * Math.PI * 2 / 24;
    for (let seg = 0; seg < 7; seg++) {
      const t0 = seg / 7, t1 = (seg + 1) / 7;
      g.rod([Math.cos(a) * radius(t0), 2.39 - .4 * t0, Math.sin(a) * radius(t0)], [Math.cos(a) * radius(t1), 2.39 - .4 * t1, Math.sin(a) * radius(t1)], .008, shaded(color, .88 + rib % 3 * .075));
    }
  }
  for (let band = 0; band < 8; band++) {
    const t = band / 7;
    g.ring(radius(t), .007, [0, 2.39 - t * .4, 0], shaded(color, band % 2 ? 1.1 : .88), 'matte');
  }
  g.ring(radius(1), .014, [0, 1.99, 0], accent, 'matte');
}

function floorLamp(g: AccessoryGeometry, color: string, accent: string) {
  g.cylinder(.205, .032, [0, .025, 0], color, 'metal', .225, [0, 0, 0], 24);
  g.cylinder(.012, 1.31, [-.075, .69, 0], accent, 'metal', .019);
  g.rod([-.075, 1.337, 0], [.13, 1.54, 0], .017, accent, 'metal');
  g.cylinder(.115, .26, [.13, 1.48, 0], color, 'matte', .19, [0, 0, 0], 28);
  g.cylinder(.186, .007, [.13, 1.348, 0], studioMaterialTokens.floorLampDiffuser, 'glow', .186, [0, 0, 0], 28);
  g.ring(.192, .008, [.13, 1.35, 0], accent, 'metal');
  g.ring(.116, .006, [.13, 1.61, 0], accent, 'metal');
  g.cylinder(.025, .032, [.13, 1.631, 0], accent, 'metal');
  // Shade pleats and power switch make the silhouette readable at close range.
  for (let i = 0; i < 20; i++) {
    const a = i * Math.PI * 2 / 20;
    g.rod([.13 + Math.cos(a) * .117, 1.606, Math.sin(a) * .117], [.13 + Math.cos(a) * .189, 1.355, Math.sin(a) * .189], .0025, shaded(color, .87));
  }
  g.cylinder(.021, .045, [-.075, .94, 0], DARK, 'metal');
  g.rod([-.075, .028, 0], [-.25, .018, .12], .004, DARK);
  g.box([.041, .014, .045], [-.255, .014, .12], DARK);
}

function chandelier(g: AccessoryGeometry, color: string, accent: string) {
  suspension(g, color, accent, 2.34);
  g.cylinder(.024, .25, [0, 2.24, 0], accent, 'metal');
  g.cylinder(.079, .058, [0, 2.11, 0], color, 'metal', .058);
  for (let arm = 0; arm < 6; arm++) {
    const a = arm * Math.PI * 2 / 6, x = Math.cos(a) * .405, z = Math.sin(a) * .405;
    g.rod([0, 2.11, 0], [x * .72, 2.065, z * .72], .014, accent, 'metal');
    g.rod([x * .72, 2.065, z * .72], [x, 2.155, z], .014, accent, 'metal');
    g.cylinder(.048, .046, [x, 2.169, z], color, 'metal');
    g.orb(.127, [x, 2.313, z], studioMaterialTokens.chandelierDiffuser, [1, 1.1, 1], 'glow');
    g.cylinder(.049, .018, [x, 2.179, z], accent, 'metal', .042);
  }
  g.orb(.038, [0, 2.06, 0], accent, [1, 1, 1], 'metal');
}

function bottle(g: AccessoryGeometry, at: V3, color: string, scale = 1, rotation: V3 = [0, 0, 0]) {
  const transform = new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...rotation)), new Vector3(scale, scale, scale));
  const part = (source: BufferGeometry, position: V3, c: string, finish: Finish = 'matte') => {
    source.translate(...position).applyMatrix4(transform);
    g.add(source, c, [0, 0, 0], [0, 0, 0], [1, 1, 1], finish);
  };
  part(new CylinderGeometry(.032, .034, .17, 10), [0, .085, 0], color);
  part(new CylinderGeometry(.014, .032, .039, 10), [0, .189, 0], color);
  part(new CylinderGeometry(.013, .013, .055, 10), [0, .234, 0], color);
  part(new CylinderGeometry(.014, .014, .025, 10), [0, .254, 0], studioMaterialTokens.bottleCap, 'metal');
  part(new CylinderGeometry(.0345, .0345, .059, 10), [0, .106, 0], CERAMIC);
  part(new BoxGeometry(.027, .017, .002), [0, .107, .034], studioMaterialTokens.bottleLabel);
}

function trolley(g: AccessoryGeometry, color: string, accent: string) {
  for (const x of [-.38, .38]) for (const z of [-.19, .19]) {
    g.cylinder(.045, .028, [x, .063, z], DARK, 'matte', .045, [Math.PI / 2, 0, 0]);
    g.cylinder(.016, .031, [x, .063, z], accent, 'metal', .016, [Math.PI / 2, 0, 0]);
    g.box([.045, .06, .035], [x, .114, z], accent, 'metal');
    g.cylinder(.013, .69, [x, .477, z], accent, 'metal');
  }
  for (const y of [.22, .72]) {
    g.box([.84, .032, .46], [0, y, 0], color);
    for (const z of [-.233, .233]) g.box([.87, .045, .018], [0, y + .024, z], accent, 'metal');
    for (const x of [-.425, .425]) g.box([.018, .045, .46], [x, y + .024, 0], accent, 'metal');
    for (let i = 0; i < 8; i++) g.box([.0025, .001, .43], [-.35 + i * .099, y + .017, 0], shaded(color, .77));
  }
  for (const z of [-.19, .19]) g.rod([.38, .8, z], [.443, .925, z], .014, accent, 'metal');
  g.rod([.443, .925, -.19], [.443, .925, .19], .014, accent, 'metal');
  g.rod([.443, .925, -.11], [.443, .925, .11], .019, DARK);
  for (let i = 0; i < 7; i++) {
    g.cylinder(.116, .011, [-.24, .245 + i * .012, .022], i % 2 ? CERAMIC : studioMaterialTokens.trolleyPlate, 'matte', .113, [0, 0, 0], 20);
  }
  g.box([.225, .074, .18], [.2, .273, .026], studioMaterialTokens.trolleyLinen);
  for (let i = 0; i < 4; i++) g.box([.228, .008, .183], [.2, .245 + i * .019, .026], studioMaterialTokens.trolleyLinenEdge);
  bottle(g, [-.255, .744, -.063], studioMaterialTokens.trolleyGreenBottle, .83);
  bottle(g, [-.13, .744, -.063], studioMaterialTokens.trolleyAmberBottle, .72);
  g.cylinder(.14, .012, [.19, .752, .015], accent, 'metal', .14, [0, 0, 0], 20);
  g.orb(.134, [.19, .763, .015], studioMaterialTokens.trolleyCloche, [1, .76, 1], 'metal');
  g.orb(.015, [.19, .879, .015], accent, [1, 1, 1], 'metal');
}

function menuBoard(g: AccessoryGeometry, color: string, accent: string) {
  for (const x of [-.272, .272]) {
    g.rod([x, .021, .208], [x, 1.12, .065], .025, color, 'matte', .025);
    g.rod([x, .021, -.208], [x, 1.12, .065], .025, color, 'matte', .025);
    g.cylinder(.033, .012, [x, 1.07, .087], accent, 'metal', .033, [Math.PI / 2, 0, 0]);
    g.rod([x, .36, -.14], [x, .36, .166], .006, accent, 'metal');
  }
  g.box([.59, .047, .053], [0, 1.112, .066], color, 'matte', [-.12, 0, 0]);
  g.box([.59, .047, .053], [0, .442, .147], color, 'matte', [-.12, 0, 0]);
  g.box([.495, .61, .024], [0, .787, .109], DARK, 'matte', [-.12, 0, 0]);
  g.box([.43, .018, .075], [0, .483, .181], shaded(color, .83));
  g.box([.074, .014, .019], [-.115, .502, .184], CERAMIC);
  g.box([.042, .027, .035], [.14, .506, .18], studioMaterialTokens.menuChalk);
}

function wineShelf(g: AccessoryGeometry, color: string, accent: string) {
  g.box([1.15, 1.78, .024], [0, .945, -.185], shaded(color, .73));
  for (const x of [-.564, .564]) {
    g.box([.064, 1.88, .4], [x, .96, 0], color);
    g.box([.017, 1.85, .016], [x, .97, .209], accent, 'metal');
  }
  for (const y of [.08, .54, 1.0, 1.46, 1.864]) g.box([1.07, .04, .4], [0, y, 0], color);
  for (const x of [-.45, .45]) g.box([.08, .06, .31], [x, .03, 0], DARK);
  for (let shelf = 0; shelf < 3; shelf++) {
    const y = .11 + shelf * .46;
    for (let slot = 0; slot < 4; slot++) {
      const x = -.403 + slot * .267;
      g.box([.02, .39, .35], [x + .125, y + .197, 0], shaded(color, .88));
      for (let bottleIndex = 0; bottleIndex < 2; bottleIndex++) {
        bottle(g, [x + (bottleIndex ? .045 : -.045), y + .063, -.094], slot % 3 === 0 ? studioMaterialTokens.rackAmberBottle : studioMaterialTokens.rackGreenBottle, .93, [Math.PI / 2, 0, 0]);
      }
      g.box([.115, .025, .018], [x, y + .012, .212], accent, 'metal');
    }
  }
  for (let i = 0; i < 6; i++) bottle(g, [-.41 + i * .16, 1.487, -.026], i % 3 === 0 ? studioMaterialTokens.shelfAmberBottle : studioMaterialTokens.shelfGreenBottle, 1.05);
  g.box([1.057, .012, .012], [0, 1.82, .171], studioMaterialTokens.shelfLightStrip, 'glow');
  for (let i = 0; i < 7; i++) {
    const x = -.4 + i * .135;
    g.cylinder(.018, .037, [x, 1.776, .115], CERAMIC, 'metal');
    g.cylinder(.003, .045, [x, 1.736, .115], CERAMIC, 'metal');
    g.cylinder(.023, .004, [x, 1.711, .115], CERAMIC, 'metal', .023);
  }
}

const BUILDERS: Record<Variant, (g: AccessoryGeometry, color: string, accent: string) => void> = {
  'plant-olive': olive, 'plant-palm': palm, 'planter-floral': floralPlanter,
  'pendant-globe': globePendant, 'pendant-rattan': rattanPendant, 'floor-lamp': floorLamp,
  'chandelier-brass': chandelier, 'trolley-service': trolley, 'menu-board': menuBoard, 'shelf-wine': wineShelf,
};

export function buildStudioAccessoryGeometry(variant: string, color: string, accent: string) {
  if (!BUILDERS[variant as Variant]) return [];
  const assembly = new AccessoryGeometry();
  BUILDERS[variant as Variant](assembly, color, accent);
  const batches = assembly.finish();
  // Keep the botanical overhang inside the footprint promised by the catalogue.
  if (variant === 'plant-olive' || variant === 'plant-palm' || variant === 'planter-floral') {
    const [width, depth, height] = STUDIO_ACCESSORY_DIMENSIONS[variant];
    let x = 0, y = 0, z = 0;
    for (const { geometry } of batches) {
      const bounds = geometry.boundingBox!;
      x = Math.max(x, Math.abs(bounds.min.x), Math.abs(bounds.max.x));
      y = Math.max(y, bounds.max.y);
      z = Math.max(z, Math.abs(bounds.min.z), Math.abs(bounds.max.z));
    }
    for (const { geometry } of batches) {
      geometry.scale(Math.min(1, width / (2 * x)), Math.min(1, height / y), Math.min(1, depth / (2 * z)));
      geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    }
  }
  return batches;
}

export { DARK as STUDIO_ACCESSORY_DARK };
