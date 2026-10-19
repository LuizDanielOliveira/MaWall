import studioMaterialTokens from './studio-materials/equipment-geometry.json';
import studioBatchMaterialTokens from './studio-materials/seating-batch.json';
import {
  Box3, BoxGeometry, BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, LatheGeometry,
  Matrix4, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { StudioAppearance } from './salon-studio-model';
import { furnitureBoxSegments, subdivideFurnitureFaces } from './subdivide-furniture-faces';
import { STUDIO_SURFACE_FINISHES } from './studio-surface-finishes';
import { STUDIO_SURFACE_ATTRIBUTE } from './studio-vertex-surface';

type Vec3 = [number, number, number];
type Finish = {
  color: string; metalness?: number; roughness?: number;
  surface?: 'steel' | 'stone' | 'ceramic' | 'paint' | 'glass' | 'wood';
  clearcoat?: number; clearcoatRoughness?: number; envMapIntensity?: number;
  transparent?: boolean; opacity?: number;
};
type Part = { geometry: BufferGeometry; finish: Finish };
const STEEL: Finish = { surface: 'steel', color: studioMaterialTokens.steelColor, metalness: .87, roughness: .29, envMapIntensity: 1.2 };
const EDGE: Finish = { surface: 'steel', color: studioMaterialTokens.edgeColor, metalness: .94, roughness: .17, envMapIntensity: 1.25 };
const DARK: Finish = { color: studioMaterialTokens.darkColor, roughness: .6 };
const RUBBER: Finish = { color: studioMaterialTokens.rubberColor, roughness: .92 };
const BRASS: Finish = { surface: 'steel', color: studioMaterialTokens.brassColor, metalness: .82, roughness: .23, envMapIntensity: 1.15 };
const CERAMIC: Finish = { surface: 'ceramic', color: studioMaterialTokens.ceramicColor, roughness: .25, clearcoat: .75, clearcoatRoughness: .16 };
const GLASS: Finish = { surface: 'glass', color: studioMaterialTokens.glassColor, metalness: .08, roughness: .12, clearcoat: 1 };
/**
 * VIDRO QUE NAO COBRA A CENA DUAS VEZES.
 *
 * `transmission` no meshPhysicalMaterial nao e um parametro de cor: ele liga a
 * refracao de verdade, e para isso o three renderiza a cena opaca INTEIRA num
 * alvo do tamanho da viewport antes de desenhar o vidro — todo quadro. Medido
 * no showroom com WebGL por software em 09/09/2026, arrastando a camera:
 * 3.316,5 ms por quadro com transmission, 1.633,3 ms sem. Exatamente 2,03x, que
 * e a assinatura de "desenhou tudo de novo".
 *
 * O que se compra com esse preco, aqui, e invisivel: as pecas de vidro sao
 * portas de forno e prateleiras de balcao de poucos centimetros, vistas de cima
 * numa camera ortografica. Nao ha nada atras delas para refratar. Transparencia
 * com reflexo do ambiente le igual e desenha uma vez.
 *
 * Se um dia entrar vidro grande e proximo da camera — uma vitrine inteira, uma
 * parede envidracada — vale reabrir esta decisao MEDINDO de novo, nao no olho.
 */
const CLEAR_GLASS: Finish = { surface: 'glass', color: studioMaterialTokens.clearGlassColor, metalness: 0, roughness: .055, transparent: true, opacity: .28, envMapIntensity: 1.6 };
const STONE: Finish = { surface: 'stone', color: studioMaterialTokens.stoneColor, roughness: .31, clearcoat: .28, clearcoatRoughness: .2 };
const COPPER: Finish = { surface: 'steel', color: studioMaterialTokens.copperColor, metalness: .86, roughness: .26, envMapIntensity: 1.2 };
const GLAZE: Finish = { surface: 'ceramic', color: studioMaterialTokens.glazeColor, roughness: .23, clearcoat: .85, clearcoatRoughness: .14 };
const HERB: Finish = { color: studioMaterialTokens.herbColor, roughness: .8 };
const TOMATO: Finish = { color: studioMaterialTokens.tomatoColor, roughness: .8 };
const DOUGH: Finish = { color: studioMaterialTokens.doughColor, roughness: .82 };

export const STUDIO_EQUIPMENT_VARIANTS = new Set([
  'kitchen-industrial', 'kitchen-bistro', 'kitchen-pizzeria', 'kitchen-sushi',
  'kitchen-grill', 'sink-station', 'fridge-display', 'prep-station',
  'cashier-classic', 'cashier-compact', 'cashier-host', 'cashier-selfservice',
  'bar-cafe', 'bar-cocktail',
]);

/** Real geometry, merged by finish with opaque colours baked into vertices.
 * All variants face +Z and stand on y=0. Clear display panes keep their
 * original colour/finish groups and are omitted by the SVG
 * compatibility renderer, retaining readable contents. Small details are
 * bounded independently of a restaurant's chosen object dimensions. */
class Assembly {
  private pieces = new Map<string, { finish: Finish; geometries: BufferGeometry[] }>();

  add(geometry: BufferGeometry, at: Vec3, finish: Finish, rotation?: Vec3) {
    if (rotation) {
      geometry.rotateX(rotation[0]); geometry.rotateY(rotation[1]); geometry.rotateZ(rotation[2]);
    }
    geometry.translate(...at);
    // Keep the authored transparent batches intact: their colour and bounds
    // determine their appearance and sorting. Opaque pieces can share a draw
    // when every shader input except colour, roughness and metalness matches;
    // those three are baked per vertex (`studio-vertex-surface.ts`).
    const bakedFinish: Finish = { ...finish, color: studioBatchMaterialTokens.vertexColorBase };
    delete bakedFinish.roughness; delete bakedFinish.metalness;
    const key = finish.transparent ? JSON.stringify(finish)
      : JSON.stringify(Object.entries(bakedFinish).sort(([a], [b]) => a.localeCompare(b)));
    const group = this.pieces.get(key) ?? { finish: finish.transparent ? finish : bakedFinish, geometries: [] };
    // Primitives and custom extrusions share only these attributes.
    for (const attribute of Object.keys(geometry.attributes)) if (!['position', 'normal', 'uv'].includes(attribute)) geometry.deleteAttribute(attribute);
    if (!finish.transparent) {
      // Color performs the same sRGB-to-linear conversion as the material.
      const tint = new Color(finish.color), count = geometry.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) { colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b; }
      geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
      // The values the material would have used: the piece's own, else its
      // surface family's (StudioEquipment renders `surface ?? 'paint'`), else Three's.
      const defaults = STUDIO_SURFACE_FINISHES[finish.surface ?? 'paint'];
      const roughness = finish.roughness ?? defaults.roughness ?? 1, metalness = finish.metalness ?? defaults.metalness ?? 0;
      const surface = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) { surface[i * 2] = roughness; surface[i * 2 + 1] = metalness; }
      geometry.setAttribute(STUDIO_SURFACE_ATTRIBUTE, new Float32BufferAttribute(surface, 2));
    }
    group.geometries.push(geometry.index ? geometry.toNonIndexed() : geometry);
    if (geometry.index) geometry.dispose();
    this.pieces.set(key, group);
  }

  box(size: Vec3, at: Vec3, finish: Finish, rotation?: Vec3) {
    this.add(new BoxGeometry(...size, ...furnitureBoxSegments(...size)), at, finish, rotation);
  }

  /** Micro-bevels give metal and stone a physical edge that catches light.
   * Only prominent surfaces use this primitive; tiny screws keep cheap boxes. */
  softBox(size: Vec3, at: Vec3, finish: Finish, radius = .012, rotation?: Vec3) {
    const rounded = new RoundedBoxGeometry(...size, 1, Math.min(radius, Math.min(...size) * .4));
    const geometry = subdivideFurnitureFaces(rounded, .26, 256);
    if (geometry !== rounded) rounded.dispose();
    this.add(geometry, at, finish, rotation);
  }

  tile(size: Vec3, at: Vec3, finish: Finish) {
    // A glazed tile needs one crisp bevel, not a fully rounded box tessellation.
    const r = Math.min(.008, size[2] / 3), shape = new Shape();
    shape.moveTo(-size[0] / 2 + r, -size[1] / 2 + r);
    shape.lineTo(size[0] / 2 - r, -size[1] / 2 + r);
    shape.lineTo(size[0] / 2 - r, size[1] / 2 - r);
    shape.lineTo(-size[0] / 2 + r, size[1] / 2 - r); shape.closePath();
    const geometry = new ExtrudeGeometry(shape, { depth: size[2] - r * 2, steps: 1, curveSegments: 1, bevelEnabled: true, bevelSegments: 1, bevelSize: r, bevelThickness: r });
    geometry.translate(0, 0, -size[2] / 2 + r);
    this.add(geometry, at, finish);
  }

  profile(points: [number, number][], at: Vec3, finish: Finish, segments = 20) {
    this.add(new LatheGeometry(points.map(([x, y]) => new Vector2(x, y)), segments), at, finish);
  }

  cylinder(radius: number, height: number, at: Vec3, finish: Finish, rotation?: Vec3, bottom = radius, segments = 12) {
    this.add(new CylinderGeometry(radius, bottom, height, segments), at, finish, rotation);
  }

  ring(radius: number, tube: number, at: Vec3, finish: Finish, rotation?: Vec3, arc = Math.PI * 2) {
    this.add(new TorusGeometry(radius, tube, 5, 20, arc), at, finish, rotation);
  }

  ball(radius: number, at: Vec3, finish: Finish, scale: Vec3 = [1, 1, 1]) {
    const geometry = new SphereGeometry(radius, 10, 6);
    geometry.applyMatrix4(new Matrix4().makeScale(...scale));
    this.add(geometry, at, finish);
  }

  finish(): Part[] {
    return [...this.pieces.values()].map(({ finish, geometries }) => {
      const geometry = mergeGeometries(geometries, false);
      geometries.forEach((piece) => piece.dispose());
      if (!geometry) throw new Error('Unable to assemble studio equipment geometry.');
      geometry.computeBoundingBox(); geometry.computeBoundingSphere();
      return { geometry, finish };
    });
  }
}

function feet(a: Assembly, width: number, depth: number, y = .09) {
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    a.cylinder(.029, y, [x * (width / 2 - .11), y / 2, z * (depth / 2 - .1)], STEEL, undefined, .035, 8);
    a.cylinder(.043, .025, [x * (width / 2 - .11), .014, z * (depth / 2 - .1)], RUBBER, undefined, .04, 8);
  }
}

function handle(a: Assembly, x: number, y: number, z: number, width: number, finish = STEEL) {
  a.softBox([width, .025, .035], [x, y, z + .033], finish, .01);
  for (const side of [-1, 1]) a.box([.018, .025, .046], [x + side * (width / 2 - .014), y, z + .012], finish);
}

function knob(a: Assembly, x: number, y: number, z: number, finish = BRASS) {
  a.cylinder(.038, .012, [x, y, z], finish, [Math.PI / 2, 0, 0], .038, 12);
  a.cylinder(.027, .036, [x, y, z + .022], RUBBER, [Math.PI / 2, 0, 0], .028, 10);
  a.box([.004, .018, .005], [x, y + .009, z + .042], CERAMIC);
}

function door(a: Assembly, x: number, y: number, z: number, width: number, height: number, finish: Finish, style: 'drawer' | 'panel' = 'panel') {
  a.softBox([width, height, .045], [x, y, z], finish, .009);
  if (style === 'panel') {
    // Narrow joinery catches light without a second broad coplanar panel.
    for (const side of [-1, 1]) a.box([.012, height - .042, .01], [x + side * (width / 2 - .024), y, z + .027], finish);
  }
  handle(a, x, y + height / 2 - .071, z + .026, Math.min(.24, width * .48));
}

function cabinet(a: Assembly, width: number, depth: number, finish: Finish, top: Finish = STEEL, n = 3, y = .9, oven?: [number, number], openBack = false) {
  feet(a, width, depth);
  a.box([width - .1, .045, depth - .08], [0, .115, 0], DARK);
  for (const side of [-1, 1]) a.box([.04, y - .19, depth - .06], [side * (width / 2 - .02), (y + .09) / 2, 0], finish);
  a.softBox([width, .055, depth], [0, y, 0], top, .015);
  if (openBack) serviceBack(a, width, depth, y, finish);
  else a.box([width - .07, y - .18, .035], [0, (y + .1) / 2, -depth / 2 + .028], finish);
  const w = (width - .07) / n;
  for (let i = 0; i < n; i++) {
    const x = -width / 2 + .035 + w * (i + .5);
    if (oven && x + w / 2 > oven[0] && x - w / 2 < oven[1]) {
      // Cabinet fronts terminate at the actual oven cutout.
      const left = x - w / 2 + .009, right = x + w / 2 - .009;
      if (left < oven[0] - .03) door(a, (left + oven[0]) / 2, (y + .12) / 2, depth / 2 - .035, oven[0] - left - .01, y - .175, finish);
      if (right > oven[1] + .03) door(a, (right + oven[1]) / 2, (y + .12) / 2, depth / 2 - .035, right - oven[1] - .01, y - .175, finish);
    } else door(a, x, (y + .12) / 2, depth / 2 - .035, w - .018, y - .175, finish);
  }
  a.box([width - .08, .014, .025], [0, y - .048, depth / 2 + .008], EDGE);
}

/** The guest-facing side is fitted joinery, not a second appliance front.
 * Shallow open dish cubbies retain a solid divider behind the working oven. */
function serviceBack(a: Assembly, width: number, depth: number, top: number, finish: Finish) {
  const z = -depth / 2, shelf = top * .57, cols = Math.max(3, Math.round(width / .7));
  const span = (width - .1) / cols;
  a.box([width - .08, top - .19, .025], [0, (top + .09) / 2, z + .215], DARK);
  a.box([width - .08, .025, .215], [0, shelf, z + .112], finish);
  a.box([width - .08, .018, .215], [0, top - .055, z + .112], finish);
  a.box([width - .11, .012, .012], [0, shelf + .007, z + .012], BRASS);
  for (let i = 0; i < cols; i++) {
    const x = -width / 2 + .05 + span * (i + .5), panelHeight = shelf - .145;
    a.softBox([span - .024, panelHeight, .028], [x, .127 + panelHeight / 2, z + .029], finish, .006);
    for (const side of [-1, 1]) a.box([.01, panelHeight - .035, .008], [x + side * (span / 2 - .03), .127 + panelHeight / 2, z + .011], BRASS);
    a.box([span - .057, .009, .008], [x, shelf - .033, z + .01], BRASS);
    if (i < cols - 1) a.box([.026, top - shelf - .055, .207], [x + span / 2, (top + shelf - .055) / 2, z + .112], finish);
    if (i % 2 === 0) {
      plates(a, x - span * .15, shelf + .015, z + .115, 3, .079);
      bowl(a, x + span * .19, shelf + .015, z + .115, .067);
    } else {
      // Folded towels and two serving cups are legible from the rear.
      for (let j = 0; j < 3; j++) a.softBox([span * .39, .023, .135], [x - span * .13, shelf + .026 + j * .025, z + .106], CERAMIC, .005);
      mug(a, x + span * .25, shelf + .016, z + .115, false);
    }
  }
}

function backsplash(a: Assembly, width: number, depth: number, color: string, y = .91, height = .72, tile = true) {
  // A low, capped splash edge leaves the stove and chef visible from the
  // dining room. Both exposed faces are finished; there is no blank wall.
  height = Math.min(height, .215);
  const z = -depth / 2 + .045;
  if (tile) {
    // Glazed subway tiles with a real grout recess, softly pillowed edges and
    // subtle fired-colour variation. Thin bevels remain legible from above.
    const cols = Math.max(5, Math.min(11, Math.round(width / .29))), rows = 2;
    const tw = (width - .06) / cols, th = (height - .02) / rows;
    const tints = [0, .065, .12].map(light => `#${new Color(color).lerp(new Color(studioMaterialTokens.tints), light).getHexString()}`);
    a.box([width - .024, height - .005, .023], [0, y + height / 2, z - .028], { color: studioMaterialTokens.backsplashColor, roughness: .9 });
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const at: Vec3 = [-width / 2 + .03 + tw * (i + .5), y + .01 + th * (j + .5), z];
      a.tile([tw - .008, th - .007, .034], at, { ...GLAZE, color: tints[(i * 7 + j * 3) % 3] });
      a.tile([tw - .008, th - .007, .014], [at[0], at[1], z - .037], { ...GLAZE, color: tints[(i * 7 + j * 3) % 3] });
    }
  } else {
    // Separate folded steel sheets retain shallow joints and bright edges.
    const cols = Math.max(3, Math.round(width / .7)), panel = (width - .025) / cols;
    for (let i = 0; i < cols; i++) a.softBox([panel - .006, height, .046], [-width / 2 + .0125 + panel * (i + .5), y + height / 2, z], STEEL, .006);
    a.box([width - .07, .024, .012], [0, y + .025, z + .028], EDGE);
    for (let i = 0; i < cols; i++) for (const side of [-1, 1]) a.cylinder(.007, .003, [-width / 2 + .04 + panel * (i + (side > 0 ? .91 : .03)), y + .046, z - .025], EDGE, [Math.PI / 2, 0, 0], .007, 6);
  }
  a.softBox([width, .035, .065], [0, y + height, z], EDGE, .008);
}

function bowl(a: Assembly, x: number, y: number, z: number, r = .09) {
  a.profile([[0, .004], [r * .43, .004], [r * .73, r * .28], [r, r * .58], [r * .95, r * .65], [r * .67, r * .3], [0, .018]], [x, y, z], CERAMIC, 12);
}


function burner(a: Assembly, x: number, y: number, z: number, size = .27) {
  a.cylinder(size * .4, .012, [x, y + .007, z], STEEL, undefined, size * .4, 20);
  a.cylinder(size * .3, .02, [x, y + .022, z], RUBBER, undefined, size * .32, 20);
  a.ring(size * .28, .012, [x, y + .026, z], DARK, [Math.PI / 2, 0, 0]);
  // Raised cast-iron supports, with a visible gap around the burner crown.
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    a.box([size * .38, .02, .018], [x + Math.cos(angle) * size * .335, y + .043, z + Math.sin(angle) * size * .335], DARK, [0, -angle, 0]);
  }
  a.cylinder(size * .17, .016, [x, y + .039, z], STEEL, undefined, size * .17, 16);
  a.cylinder(size * .15, .006, [x, y + .05, z], DARK, undefined, size * .15, 16);
}


function pot(a: Assembly, x: number, y: number, z: number, radius = .105, copper = false) {
  const metal = copper ? COPPER : STEEL;
  // Rolled rim, thick hollow walls and a little stock under the tilted lid.
  a.profile([[0, .006], [radius * .76, .006], [radius * .93, .018], [radius, .039], [radius, .128], [radius * 1.02, .139], [radius * .94, .146], [radius * .87, .135], [radius * .86, .025], [0, .025]], [x, y, z], metal, 20);
  a.ring(radius * .98, .006, [x, y + .143, z], EDGE, [Math.PI / 2, 0, 0]);
  a.cylinder(radius * .865, .004, [x, y + .122, z], DOUGH, undefined, radius * .865, 16);
  for (let i = 0; i < 4; i++) a.ball(.013, [x + Math.cos(i * 2.4) * radius * .53, y + .126, z + Math.sin(i * 2.4) * radius * .53], i % 2 ? HERB : TOMATO, [1.3, .22, .75]);
  const lid = new LatheGeometry([[0, .027], [radius * .2, .023], [radius * .66, .013], [radius * .89, .002], [radius, 0]].map(([r, h]) => new Vector2(r, h)), 20);
  a.add(lid, [x, y + .151, z - .03], metal, [-.2, 0, 0]);
  a.ball(.024, [x, y + .184, z - .034], RUBBER, [1, .62, 1]);
  a.ring(radius * .77, .003, [x, y + .033, z], copper ? BRASS : EDGE, [Math.PI / 2, 0, 0]);
  for (const side of [-1, 1]) {
    a.ring(.034, .01, [x + side * (radius + .022), y + .119, z], copper ? BRASS : STEEL, [Math.PI / 2, 0, 0]);
    a.box([.02, .024, .046], [x + side * radius, y + .116, z], metal);
    for (const offset of [-.013, .013]) a.ball(.006, [x + side * (radius + .011), y + .12, z + offset], EDGE, [.4, 1, 1]);
  }
}


function pan(a: Assembly, x: number, y: number, z: number, rotation = .4) {
  a.profile([[0, .003], [.073, .003], [.098, .008], [.114, .035], [.119, .042], [.111, .046], [.093, .018], [0, .018]], [x, y, z], DARK, 24);
  a.ring(.115, .004, [x, y + .043, z], STEEL, [Math.PI / 2, 0, 0]);
  a.softBox([.033, .024, .19], [x + Math.sin(rotation) * .184, y + .032, z + Math.cos(rotation) * .184], RUBBER, .011, [0, rotation, 0]);
  a.box([.029, .013, .055], [x + Math.sin(rotation) * .113, y + .039, z + Math.cos(rotation) * .113], STEEL, [0, rotation, 0]);
  for (const side of [-1, 1]) a.ball(.005, [x + Math.sin(rotation) * .102 + Math.cos(rotation) * side * .009, y + .034, z + Math.cos(rotation) * .102 - Math.sin(rotation) * side * .009], EDGE);
  a.ring(.007, .0025, [x + Math.sin(rotation) * .254, y + .046, z + Math.cos(rotation) * .254], EDGE, [Math.PI / 2, 0, 0]);
  // Seared pieces, sliced vegetables and leaves stay readable at low zoom.
  for (let i = 0; i < 5; i++) {
    const px = x + Math.cos(i * 2.4) * .059, pz = z + Math.sin(i * 2.4) * .052;
    a.ball(.025, [px, y + .032, pz], i % 3 === 0 ? TOMATO : i % 3 === 1 ? HERB : DOUGH, [1, .35, .7]);
    if (i % 3 === 2) a.box([.025, .002, .004], [px, y + .042, pz], DARK, [0, .35, 0]);
  }
}


function plates(a: Assembly, x: number, y: number, z: number, count = 4, radius = .105) {
  for (let i = 0; i < count; i++) {
    a.cylinder(radius, .011, [x, y + .009 + i * .018, z], CERAMIC, undefined, radius * .82, 14);
    if (i === count - 1) a.ring(radius * .86, .007, [x, y + .017 + i * .018, z], { color: studioMaterialTokens.platesColor, roughness: .48 }, [Math.PI / 2, 0, 0]);
  }
}

function bottle(a: Assembly, x: number, y: number, z: number, color: string, height = .25, label = true) {
  const glass: Finish = { surface: 'glass', color, roughness: .16, metalness: .08, clearcoat: 1, clearcoatRoughness: .1 };
  // A single lathed body gives glass bottles proper shoulders and heel edges.
  a.profile([[0, .005], [.03, .005], [.037, .014], [.037, height * .55], [.033, height * .64], [.016, height * .73], [.014, height * .93], [.016, height * .95], [0, height * .95]], [x, y, z], glass, 12);
  a.cylinder(.016, .023, [x, y + height * .98, z], BRASS, undefined, .016, 10);
  if (label) {
    a.cylinder(.0376, height * .23, [x, y + height * .37, z], CERAMIC, undefined, .0376, 12);
    for (const side of [-1, 1]) {
      a.box([.023, .006, .003], [x, y + height * .4, z + side * .038], BRASS);
      a.box([.027, .003, .003], [x, y + height * .34, z + side * .038], DARK);
    }
  }
}


function choppingBoard(a: Assembly, x: number, y: number, z: number, garnish = true) {
  const wood: Finish = { surface: 'wood', color: studioMaterialTokens.woodColor, roughness: .67 };
  a.softBox([.42, .026, .27], [x, y + .013, z], wood, .012);
  for (let i = 0; i < 4; i++) a.box([.004, .002, .249], [x - .15 + i * .094, y + .028, z], { color: studioMaterialTokens.choppingBoardColor, roughness: .8 });
  a.box([.16, .009, .028], [x + .062, y + .034, z + .087], EDGE, [0, -.22, 0]);
  a.box([.085, .023, .026], [x + .176, y + .042, z + .112], DARK, [0, -.22, 0]);
  for (let i = 0; i < 2; i++) a.cylinder(.0035, .004, [x + .155 + i * .038, y + .055, z + .106 + i * .008], EDGE, undefined, .0035, 6);
  for (const side of [-1, 1]) a.box([.335, .002, .003], [x, y + .027, z + side * .111], { color: studioMaterialTokens.choppingBoardColor, roughness: .8 });
  if (garnish) {
    for (let i = 0; i < 3; i++) a.ball(.029, [x - .11 + i * .052, y + .05, z - .04], { color: i === 2 ? studioMaterialTokens.choppingBoardColor2 : studioMaterialTokens.choppingBoardColor3, roughness: .65 });
    for (let i = 0; i < 3; i++) a.box([.035, .017, .062], [x - .06 + i * .023, y + .036, z + .024], { color: studioMaterialTokens.choppingBoardColor4, roughness: .9 }, [0, i * .4, 0]);
  }
}

function hood(a: Assembly, x: number, y: number, z: number, width: number, finish = STEEL) {
  a.softBox([width, .135, .63], [x, y, z], finish, .019);
  a.box([width - .045, .024, .56], [x, y - .077, z + .015], DARK);
  for (let i = 0; i < 11; i++) a.box([.017, .022, .45], [x + (i - 5) * (width - .16) / 11, y - .092, z], EDGE);
  a.softBox([width * .77, .18, .42], [x, y + .143, z - .08], finish, .022);
  a.softBox([.34, .25, .29], [x, y + .348, z - .12], finish, .009);
  a.box([width - .06, .008, .012], [x, y - .042, z + .317], EDGE);
  for (const side of [-1, 1]) {
    a.cylinder(.037, .01, [x + side * width * .34, y - .091, z + .19], EDGE, undefined, .037, 16);
    a.cylinder(.029, .005, [x + side * width * .34, y - .098, z + .19], CERAMIC, undefined, .029, 16);
    a.box([.095, .014, .005], [x + side * width * .28, y + .015, z + .319], EDGE);
    // Suspended support rods replace the old opaque backsplash support.
    a.cylinder(.017, y - 1.06, [x + side * (width / 2 - .075), (y + .93) / 2, z - .268], EDGE, undefined, .017, 8);
    for (let i = 0; i < 5; i++) a.box([.004, .009, .105], [x + side * (width / 2 + .001), y - .024 + i * .018, z -.056], DARK);
  }
  // Back grille, seams and inspection fasteners are visible to diners.
  for (let i = 0; i < 12; i++) a.box([.035, .042, .005], [x + (i - 5.5) * (width - .2) / 12, y + .008, z - .318], DARK);
  a.box([width - .065, .009, .006], [x, y - .046, z - .32], EDGE);
  for (const side of [-1, 1]) a.cylinder(.006, .004, [x + side * (width / 2 - .045), y + .042, z - .32], EDGE, [Math.PI / 2, 0, 0], .006, 6);
}


function ovenFront(a: Assembly, x: number, y: number, z: number, width: number, finish: Finish, brass = false) {
  // Four separate sections around the window, with no opaque face behind it.
  for (const side of [-1, 1]) a.box([.049, .365, .065], [x + side * (width / 2 - .0245), y - .043, z], finish);
  a.softBox([width, .176, .07], [x, y + .207, z], finish, .012);
  a.softBox([width, .07, .07], [x, y - .26, z], finish, .009);
  a.box([width - .102, .345, .014], [x, y - .043, z -.205], RUBBER);
  for (const side of [-1, 1]) a.box([.013, .344, .2], [x + side * (width / 2 - .058), y -.043, z -.096], DARK);
  for (const shelfY of [y - .165, y - .018]) {
    a.box([width - .13, .012, .205], [x, shelfY, z -.085], DARK);
    for (let i = 0; i < 8; i++) a.box([.01, .008, .186], [x + (i - 3.5) * (width - .17) / 8, shelfY + .009, z -.082], EDGE);
    a.box([width - .15, .01, .011], [x, shelfY + .009, z + .012], EDGE);
  }
  a.softBox([width * .55, .022, .14], [x, y -.14, z -.08], STEEL, .004);
  for (const side of [-1, 1]) a.ball(.052, [x + side * width * .14, y -.107, z -.066], DOUGH, [1.3, .45, .8]);
  a.softBox([width - .102, .35, .008], [x, y - .043, z + .023], { ...CLEAR_GLASS, color: studioMaterialTokens.ovenFrontColor, opacity: .34 }, .003);
  for (const side of [-1, 1]) a.box([.01, .29, .01], [x + side * (width / 2 - .065), y - .043, z + .03], EDGE);
  for (let i = 0; i < 5; i++) a.box([.032, .007, .012], [x - .13 + i * .065, y - .231, z + .044], RUBBER);
  a.box([width - .165, .015, .006], [x, y - .137, z + .06], EDGE);
  handle(a, x, y + .115, z + .063, width - .12, brass ? BRASS : STEEL);
  for (let i = 0; i < 4; i++) knob(a, x - width * .33 + i * width * .22, y + .239, z + .043, brass ? BRASS : EDGE);
}

function sink(a: Assembly, x: number, y: number, z: number, width = .56) {
  // Open basin: floor and four sloped-looking thick rim sections, no opaque
  // counter surface intersects the opening.
  a.box([width, .016, .37], [x, y - .09, z], { color: studioMaterialTokens.sinkColor, metalness: .63, roughness: .26 });
  for (const side of [-1, 1]) {
    a.box([.024, .11, .38], [x + side * (width / 2 - .01), y - .042, z], STEEL);
    a.box([width, .11, .025], [x, y - .042, z + side * .177], STEEL);
  }
  a.cylinder(.039, .003, [x, y - .08, z], DARK, undefined, .039, 10);
  a.cylinder(.022, .27, [x, y + .132, z - .248], EDGE, undefined, .025, 10);
  a.ring(.105, .015, [x, y + .27, z - .142], EDGE, [0, Math.PI / 2, 0], Math.PI);
  a.cylinder(.021, .064, [x, y + .237, z - .036], EDGE, undefined, .021, 10);
  for (const side of [-1, 1]) {
    a.cylinder(.025, .028, [x + side * .117, y + .015, z - .249], STEEL, undefined, .03, 10);
    a.box([.079, .01, .018], [x + side * .137, y + .035, z - .249], EDGE);
  }
}

function utensils(a: Assembly, x: number, y: number, z: number) {
  a.profile([[0, 0], [.038, 0], [.048, .016], [.048, .115], [.043, .12], [.039, .115], [.039, .015]], [x, y, z], CERAMIC, 16);
  a.ring(.044, .005, [x, y + .118, z], BRASS, [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 4; i++) {
    const px = x - .024 + i * .024, pz = z + (i % 2 ? .012 : -.013);
    a.cylinder(.005, .17, [px, y + .157, pz], i === 2 ? EDGE : { surface: 'wood', color: studioMaterialTokens.utensilsColor, roughness: .7 }, [0, 0, (i - 1) * -.07], .005, 6);
    if (i === 3) {
      // A wire whisk, with an open cage instead of a solid blob.
      for (let wire = 0; wire < 3; wire++) a.ring(.022, .0022, [px + .006, y + .261, pz], EDGE, [0, wire * Math.PI / 3, 0]);
    } else if (i === 2) {
      a.ball(.019, [px + .006, y + .255, pz], EDGE, [1, 1.3, .35]);
    } else {
      a.softBox([.031, .05, .009], [px - (1 - i) * .006, y + .258, pz], { surface: 'wood', color: studioMaterialTokens.utensilsColor, roughness: .7 }, .004);
    }
  }
}

function seasoning(a: Assembly, x: number, y: number, z: number) {
  // Oil cruet, turned pepper mill and a tiny herb pot make a useful vignette.
  bottle(a, x, y, z, studioMaterialTokens.seasoning, .215);
  a.profile([[0, 0], [.027, 0], [.033, .012], [.025, .051], [.021, .086], [.03, .135], [.032, .161], [.022, .177], [0, .18]], [x + .1, y, z], { surface: 'wood', color: studioMaterialTokens.utensilsColor, roughness: .7 }, 10);
  a.ball(.007, [x + .1, y + .185, z], BRASS, [1, .5, 1]);
  a.cylinder(.041, .073, [x + .205, y + .037, z], CERAMIC, undefined, .028, 10);
  a.cylinder(.034, .005, [x + .205, y + .075, z], DARK, undefined, .034, 10);
  for (let i = 0; i < 5; i++) {
    const px = x + .205 + Math.cos(i * 2.4) * .027, pz = z + Math.sin(i * 2.4) * .027;
    a.cylinder(.002, .061, [px, y + .1, pz], HERB, [0, 0, Math.cos(i) * .3], .002, 5);
    a.ball(.019, [px, y + .128 + i % 2 * .012, pz], HERB, [.8, .45, 1.5]);
  }
}

function industrial(a: Assembly, primary: Finish, accent: Finish) {
  cabinet(a, 3.2, .96, primary, STEEL, 4, .9, [-1.115, -.185], true);
  backsplash(a, 3.2, .96, accent.color, .93, .74, false);
  ovenFront(a, -.65, .49, .484, .93, STEEL);
  for (let i = 0; i < 4; i++) burner(a, -.92 + i % 2 * .34, .934, -.18 + Math.floor(i / 2) * .34);
  pot(a, -.93, .974, -.17, .117); pan(a, -.59, .974, .16, .7);
  hood(a, -.66, 1.78, -.11, 1.48);
  choppingBoard(a, .61, .933, .11);
  plates(a, 1.2, .933, -.04, 5);
  utensils(a, 1.25, .933, -.305);
  for (let i = 0; i < 3; i++) bottle(a, .25 + i * .13, .932, -.31, [studioMaterialTokens.industrial, studioMaterialTokens.industrial2, studioMaterialTokens.industrial3][i], .24);
  a.box([.84, .045, .27], [.91, 1.4, -.31], STEEL);
  plates(a, .67, 1.424, -.31, 5, .089); plates(a, 1.06, 1.424, -.31, 4, .079);
  for (const x of [.515, 1.305]) a.cylinder(.013, .46, [x, 1.161, -.399], STEEL, undefined, .013, 8);
  a.box([.84, .014, .009], [.91, 1.429, -.442], EDGE);
  seasoning(a, .045, .933, .23);
}

function bistro(a: Assembly, primary: Finish, accent: Finish) {
  cabinet(a, 2.8, .92, primary, STONE, 4, .9, [-.97, -.03], true);
  backsplash(a, 2.8, .92, accent.color, .93, .69);
  ovenFront(a, -.5, .49, .463, .94, primary, true);
  for (let i = 0; i < 4; i++) burner(a, -.76 + i % 2 * .34, .935, -.17 + Math.floor(i / 2) * .32);
  pot(a, -.74, .97, -.17, .102, true); pan(a, -.42, .97, .15, .3);
  hood(a, -.51, 1.71, -.12, 1.36, primary);
  a.box([1.28, .047, .07], [-.51, 1.734, .201], BRASS);
  choppingBoard(a, .7, .933, .1);
  bottle(a, 1.1, .933, -.22, studioMaterialTokens.seasoning, .28);
  plates(a, .84, .933, -.22, 4, .09);
  utensils(a, .36, .933, -.237);
  // A slender two-sided serving shelf frames the prep bay, leaving the
  // complete stove visible through the opening on the guest-facing side.
  for (const x of [.385, 1.215]) a.cylinder(.013, .642, [x, 1.253, -.361], BRASS, undefined, .013, 8);
  a.softBox([.92, .032, .22], [.8, 1.575, -.325], STONE, .008);
  plates(a, .58, 1.593, -.325, 3, .073); bowl(a, 1.035, 1.593, -.325, .082);
  // A rail with three hanging copper utensils below the open pass.
  a.cylinder(.014, .88, [.8, 1.49, -.332], BRASS, [0, 0, Math.PI / 2], .014, 8);
  for (let i = 0; i < 3; i++) {
    a.ring(.026, .006, [.47 + i * .28, 1.466, -.326], BRASS);
    a.box([.012, .15, .012], [.47 + i * .28, 1.36, -.327], BRASS);
    a.ball(.048, [.47 + i * .28, 1.262, -.317], { color: studioMaterialTokens.bistroColor, metalness: .67, roughness: .38 }, [1, 1.15, .24]);
  }
  seasoning(a, .94, .933, .17);
}

function pizzaOven(a: Assembly, x: number, y: number, z: number, finish: Finish) {
  a.box([1.23, .055, .9], [x, y, z], STONE);
  // Curved dome with a real arch hole. The chamber is dark behind the opening.
  const shape = new Shape();
  shape.moveTo(-.58, 0); shape.lineTo(-.58, .16);
  shape.absarc(0, .16, .58, Math.PI, 0, true);
  shape.lineTo(.58, 0); shape.lineTo(.285, 0); shape.lineTo(.285, .23);
  shape.absarc(0, .23, .285, 0, Math.PI, false);
  shape.lineTo(-.285, 0); shape.closePath();
  a.add(new ExtrudeGeometry(shape, { depth: .57, steps: 2, curveSegments: 9, bevelEnabled: true, bevelSegments: 1, bevelSize: .018, bevelThickness: .015 }), [x, y + .029, z - .32], finish);
  a.box([.58, .49, .026], [x, y + .26, z - .34], RUBBER);
  a.box([.55, .018, .5], [x, y + .04, z -.04], { color: studioMaterialTokens.pizzaOvenColor, roughness: .86 });
  for (let i = 0; i < 9; i++) {
    const theta = Math.PI * (i + .5) / 9;
    a.box([.088, .124, .035], [x + Math.cos(theta) * .346, y + .262 + Math.sin(theta) * .346, z + .291], { color: i % 2 ? studioMaterialTokens.pizzaOvenColor2 : studioMaterialTokens.pizzaOvenColor3, roughness: .86 }, [0, 0, theta - Math.PI / 2]);
  }
  for (const side of [-1, 1]) for (let i = 0; i < 2; i++) a.box([.116, .1, .035], [x + side * .35, y + .086 + i * .108, z + .292], { color: studioMaterialTokens.pizzaOvenColor4, roughness: .85 });
  a.cylinder(.136, .09, [x, y + .811, z - .1], DARK, undefined, .155, 12);
  a.cylinder(.083, .31, [x, y + 1.005, z - .1], DARK, undefined, .083, 12);
  a.cylinder(.12, .035, [x, y + 1.172, z - .1], DARK, undefined, .12, 12);
  // Brick voussoirs repeat on the dining-room face. A terracotta medallion
  // and flue bands prevent the back from reading as an unfinished extrusion.
  for (let i = 0; i < 13; i++) {
    const angle = Math.PI * (i + .5) / 13;
    a.box([.016, .118, .019], [x + Math.cos(angle) * .514, y + .189 + Math.sin(angle) * .514, z - .34], STONE, [0, 0, angle - Math.PI / 2]);
  }
  a.cylinder(.108, .014, [x, y + .334, z - .362], COPPER, [Math.PI / 2, 0, 0], .108, 16);
  a.ring(.083, .005, [x, y + .334, z - .371], BRASS);
  for (const yy of [.89, 1.108]) a.cylinder(.09, .023, [x, y + yy, z - .1], STEEL, undefined, .09, 12);
  for (let i = 0; i < 6; i++) a.box([.038, .009, .006], [x - .165 + i * .066, y + .127, z - .36], EDGE);
  // Ember bed and finite, static flames; no lights or animation per object.
  for (let i = 0; i < 5; i++) {
    a.ball(.026, [x - .19 + i * .09, y + .08, z - .22], { color: studioMaterialTokens.pizzaOvenColor5, roughness: .82 }, [1.3, .48, .8]);
    a.cylinder(0, .085 + (i % 3) * .024, [x - .18 + i * .088, y + .129, z - .239], { color: i % 2 ? studioMaterialTokens.pizzaOvenColor6 : studioMaterialTokens.pizzaOvenColor7, roughness: .8 }, undefined, .026, 5);
  }
  a.cylinder(.168, .018, [x + .025, y + .06, z + .07], { color: studioMaterialTokens.doughColor, roughness: .82 }, undefined, .168, 16);
  a.cylinder(.141, .008, [x + .025, y + .073, z + .07], { color: studioMaterialTokens.pizzaOvenColor8, roughness: .85 }, undefined, .141, 16);
  for (let i = 0; i < 5; i++) a.ball(.028, [x + .025 + Math.cos(i * 2.4) * .09, y + .083, z + .07 + Math.sin(i * 2.4) * .09], CERAMIC, [1, .1, .8]);
}

function pizzeria(a: Assembly, primary: Finish, accent: Finish) {
  cabinet(a, 2.7, 1.1, primary, STONE, 4, .64, undefined, true);
  pizzaOven(a, -.63, .672, -.015, accent);
  a.box([.87, .16, .4], [.77, .749, -.25], STEEL);
  for (let i = 0; i < 4; i++) {
    a.box([.168, .018, .3], [.443 + i * .22, .839, -.25], { color: [studioMaterialTokens.pizzeriaColor, studioMaterialTokens.pizzeriaColor2, studioMaterialTokens.pizzeriaColor3, studioMaterialTokens.pizzeriaColor4][i], roughness: .85 });
    a.box([.176, .012, .01], [.443 + i * .22, .845, -.094], EDGE);
    for (const side of [-1, 1]) a.box([.012, .035, .306], [.443 + i * .22 + side * .088, .855, -.25], EDGE);
    for (let j = 0; j < 5; j++) a.ball(.016, [.408 + i * .22 + j % 2 * .065, .861, -.33 + Math.floor(j / 2) * .07], i === 0 ? HERB : i === 1 ? TOMATO : i === 2 ? CERAMIC : DARK, [1.2, .5, .8]);
  }
  choppingBoard(a, .71, .672, .22, false);
  a.cylinder(.092, .039, [.72, .719, .22], CERAMIC, undefined, .11, 14);
  a.cylinder(.021, .29, [1.08, .721, .1], { color: studioMaterialTokens.pizzeriaColor5, roughness: .8 }, [0, 0, Math.PI / 2], .021, 10);
  a.cylinder(.012, .4, [1.08, .721, .1], { color: studioMaterialTokens.pizzeriaColor5, roughness: .8 }, [0, 0, Math.PI / 2], .012, 8);
  a.box([.145, .012, .245], [.28, .691, .221], STEEL, [0, -.3, 0]);
  a.cylinder(.011, .285, [.343, .711, .403], { surface: 'wood', color: studioMaterialTokens.utensilsColor, roughness: .7 }, [Math.PI / 2, 0, -.3], .011, 8);
  a.cylinder(.09, .02, [.51, .698, .225], DOUGH, undefined, .095, 16);
}

function sushi(a: Assembly, primary: Finish, accent: Finish) {
  cabinet(a, 2.9, .88, primary, { color: studioMaterialTokens.sushiColor, roughness: .58 }, 4, .9, undefined, true);
  // Open refrigerated counter with clear visible sashimi trays and framed glass.
  a.box([2.65, .13, .37], [0, 1.035, -.191], DARK);
  a.box([2.51, .017, .3], [0, 1.11, -.191], STEEL);
  for (const side of [-1, 1]) a.box([.027, .285, .36], [side * 1.286, 1.237, -.191], GLASS);
  a.box([2.59, .032, .35], [0, 1.397, -.184], primary);
  a.box([2.59, .024, .024], [0, 1.106, .005], EDGE);
  a.box([2.55, .269, .007], [0, 1.249, .005], CLEAR_GLASS);
  a.box([2.55, .269, .007], [0, 1.249, -.378], CLEAR_GLASS);
  a.box([2.56, .017, .016], [0, 1.106, -.388], EDGE);
  // Handles on the chef's sliding glass; diners see plated ingredients.
  for (const x of [-.087, .087]) a.box([.016, .09, .023], [x, 1.247, .021], BRASS);
  for (let i = 0; i < 4; i++) {
    const x = -.95 + i * .63;
    a.box([.5, .018, .252], [x, 1.127, -.19], CERAMIC);
    for (let j = 0; j < 5; j++) {
      a.box([.062, .032, .115], [x - .175 + j * .085, 1.151, -.19], { color: i === 0 ? studioMaterialTokens.sushiColor2 : i === 1 ? studioMaterialTokens.sushiColor3 : i === 2 ? studioMaterialTokens.sushiColor4 : studioMaterialTokens.sushiColor5, roughness: .74 });
      if (i < 2) a.box([.009, .005, .115], [x - .178 + j * .085, 1.171, -.19], { color: studioMaterialTokens.sushiColor6, roughness: .74 });
    }
  }
  choppingBoard(a, -.49, .933, .251, false);
  plates(a, .93, .933, .23, 5, .105);
  a.box([.28, .008, .16], [.2, .942, .25], accent);
  for (let i = 0; i < 6; i++) {
    a.cylinder(.029, .041, [.13 + i % 3 * .068, .966, .21 + Math.floor(i / 3) * .072], DARK, undefined, .029, 10);
    a.cylinder(.022, .007, [.13 + i % 3 * .068, .99, .21 + Math.floor(i / 3) * .072], CERAMIC, undefined, .022, 10);
  }
  bottle(a, -1.16, .933, .19, studioMaterialTokens.sushi, .31);
  for (let i = 0; i < 11; i++) a.cylinder(.005, .225, [-.647 + i * .029, .968, .225], { surface: 'wood', color: studioMaterialTokens.utensilsColor, roughness: .7 }, [Math.PI / 2, 0, 0], .005, 6);
  bowl(a, .62, .933, .25, .068);
  a.ball(.028, [.62, .969, .25], HERB, [1, .45, 1]);
  for (let i = 0; i < 6; i++) a.box([.03, .006, .0015], [.114 + i % 3 * .068, .995, .21 + Math.floor(i / 3) * .072], TOMATO);
}

function grill(a: Assembly, primary: Finish, accent: Finish) {
  cabinet(a, 2.25, 1, primary, STEEL, 3, .9, undefined, true);
  backsplash(a, 2.25, 1, accent.color, .93, .66, false);
  a.box([1.5, .08, .62], [-.18, .985, .016], RUBBER);
  a.box([1.38, .014, .51], [-.18, 1.032, .016], { color: studioMaterialTokens.grillColor, roughness: .93 });
  for (let i = 0; i < 18; i++) a.box([.021, .03, .57], [-.862 + i * .08, 1.05, .016], DARK);
  for (let i = 0; i < 5; i++) knob(a, -.75 + i * .286, .818, .524, EDGE);
  for (let i = 0; i < 3; i++) {
    a.ball(.092, [-.56 + i * .32, 1.095, -.02], { color: i % 2 ? studioMaterialTokens.grillColor2 : studioMaterialTokens.grillColor3, roughness: .91 }, [1, .26, .8]);
    for (let j = 0; j < 3; j++) a.box([.011, .006, .09], [-.595 + i * .32 + j * .033, 1.118, -.02], { color: studioMaterialTokens.grillColor4, roughness: .95 }, [0, .25, 0]);
  }
  hood(a, -.1, 1.78, -.1, 1.88);
  a.box([.015, .019, .27], [.923, .953, .1], EDGE, [0, .13, 0]);
  a.box([.03, .014, .07], [.94, .954, .256], RUBBER, [0, .13, 0]);
  // Hinged tongs, pierced spatula and a sauce bowl beside the grill.
  for (const side of [-1, 1]) a.box([.012, .016, .215], [.87 + side * .018, .956, -.16], EDGE, [0, side * .16, 0]);
  for (let i = 0; i < 3; i++) a.box([.009, .006, .012], [.896 + i * .023, .966, .009], DARK);
  bowl(a, .895, .936, -.34, .079);
  a.cylinder(.058, .003, [.895, .967, -.34], TOMATO, undefined, .058, 12);
}

function sinkStation(a: Assembly, primary: Finish, accent: Finish) {
  // Rim is built in strips, preserving both actual basin openings.
  const w = 1.8, d = .85, y = .88;
  feet(a, w, d);
  for (const side of [-1, 1]) a.box([.043, .78, .78], [side * .865, .49, 0], primary);
  a.box([1.7, .032, .66], [0, .22, 0], STEEL);
  a.box([1.8, .04, .125], [0, y, -.362], STEEL);
  a.box([1.8, .04, .2], [0, y, .325], STEEL);
  for (const x of [-.88, -.295, .29, .88]) a.box([.06, .04, .475], [x, y, -.048], STEEL);
  sink(a, -.586, y + .02, -.019, .51); sink(a, 0, y + .02, -.019, .51);
  a.box([.54, .026, .475], [.585, y, -.048], STEEL);
  for (let i = 0; i < 6; i++) a.box([.013, .004, .42], [.405 + i * .068, y + .016, -.048], EDGE);
  a.box([1.8, .18, .035], [0, .98, -.403], STEEL);
  plates(a, .57, y + .021, -.01, 5);
  a.box([.31, .045, .21], [-.48, .265, .13], accent);
  a.box([.31, .045, .21], [-.44, .309, .13], CERAMIC);
  bottle(a, .815, .912, -.29, studioMaterialTokens.sinkStation, .21, false);
  // Exposed drain plumbing and open shelves give the rear an intentional
  // industrial finish rather than a flat blank panel.
  for (const x of [-.586, 0]) {
    a.cylinder(.026, .21, [x, .683, -.019], STEEL, undefined, .026, 10);
    a.ring(.074, .025, [x, .58, .055], STEEL, [0, Math.PI / 2, 0], Math.PI);
    a.cylinder(.029, .05, [x, .76, -.019], EDGE, undefined, .029, 10);
  }
  a.cylinder(.015, .45, [.62, .693, -.348], STEEL, [0, 0, Math.PI / 2], .015, 8);
  a.softBox([.17, .16, .025], [.63, .619, -.351], CERAMIC, .005);
  for (const x of [.6, .66]) a.box([.006, .143, .004], [x, .619, -.366], accent);
}

function fridge(a: Assembly, primary: Finish, accent: Finish) {
  feet(a, 1.02, .81);
  a.softBox([.98, .075, .79], [0, .128, 0], DARK, .014);
  for (const side of [-1, 1]) a.box([.073, 1.83, .76], [side * .472, 1.08, 0], primary);
  a.box([.89, 1.82, .038], [0, 1.08, -.37], accent);
  a.softBox([1.02, .16, .81], [0, 1.965, 0], primary, .018);
  a.box([.84, .015, .037], [0, 1.884, .337], CERAMIC);
  // Real clear panes in WebGL, open frames in the compatibility renderer.
  a.box([.786, 1.594, .007], [0, 1.047, .403], CLEAR_GLASS);
  for (const side of [-1, 1]) a.box([.025, 1.655, .025], [side * .409, 1.047, .4], EDGE);
  for (const y of [.232, 1.86]) a.box([.84, .026, .026], [0, y, .4], EDGE);
  for (const y of [.3, .7, 1.1, 1.5]) {
    a.box([.825, .027, .67], [0, y, 0], EDGE);
    a.box([.81, .024, .019], [0, y + .026, .333], GLASS);
    for (let i = 0; i < 5; i++) bottle(a, -.3 + i * .15, y + .014, -.03, [studioMaterialTokens.fridge, studioMaterialTokens.fridge2, studioMaterialTokens.fridge3, studioMaterialTokens.fridge4, studioMaterialTokens.fridge5][i], .265, y < 1.45);
  }
  a.softBox([.027, .4, .05], [.332, 1.12, .44], EDGE, .012);
  for (const y of [.937, 1.303]) a.box([.025, .022, .035], [.332, y, .416], EDGE);
  a.box([.17, .065, .009], [0, 1.969, .411], RUBBER);
  // A tiny green status window denotes the appliance, not live restaurant data.
  a.box([.04, .028, .007], [-.035, 1.969, .418], { color: studioMaterialTokens.fridgeColor, roughness: .5 });
  for (let i = 0; i < 10; i++) a.box([.039, .009, .009], [-.35 + i * .078, .15, .409], EDGE);
  a.softBox([.79, 1.29, .015], [0, 1.06, -.392], DARK, .009);
  for (let i = 0; i < 17; i++) a.box([.68, .009, .006], [0, .497 + i * .068, -.402], STEEL);
  for (const side of [-1, 1]) a.cylinder(.01, 1.14, [side * .344, 1.059, -.395], EDGE, undefined, .01, 8);
  a.box([.18, .07, .008], [.219, 1.799, -.398], CERAMIC);
}

function prep(a: Assembly, primary: Finish, accent: Finish) {
  feet(a, 1.65, .8);
  for (const side of [-1, 1]) a.box([.045, .76, .7], [side * .778, .49, 0], primary);
  a.softBox([1.65, .048, .8], [0, .91, 0], STEEL, .014);
  a.box([1.5, .032, .65], [0, .23, 0], STEEL);
  a.box([1.65, .16, .031], [0, .987, -.38], STEEL);
  for (let i = 0; i < 2; i++) door(a, -.4 + i * .8, .784, .386, .748, .184, primary, 'drawer');
  choppingBoard(a, -.29, .935, .03);
  a.profile([[0, .005], [.059, .005], [.074, .023], [.113, .073], [.13, .092], [.126, .1], [.116, .092], [.064, .028], [0, .019]], [.46, .937, .045], STEEL, 24);
  a.ring(.126, .005, [.46, 1.035, .045], EDGE, [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 4; i++) a.ball(.031, [.39 + (i % 2) * .08, 1.055, .002 + Math.floor(i / 2) * .08], { color: i % 2 ? studioMaterialTokens.tomatoColor : studioMaterialTokens.herbColor, roughness: .8 });
  for (let i = 0; i < 2; i++) {
    a.box([.47, .17, .37], [-.36 + i * .64, .34, .035], { color: i ? studioMaterialTokens.prepColor : studioMaterialTokens.prepColor2, roughness: .85 });
    a.box([.483, .026, .383], [-.36 + i * .64, .434, .035], CERAMIC);
    a.box([.13, .034, .017], [-.36 + i * .64, .358, .229], DARK);
    a.box([.13, .034, .013], [-.36 + i * .64, .358, -.16], DARK);
    a.box([.065, .021, .004], [-.36 + i * .64, .358, -.168], CERAMIC);
  }
  a.cylinder(.012, .49, [-.375, .733, -.367], STEEL, [0, 0, Math.PI / 2], .012, 8);
  a.softBox([.205, .173, .022], [-.372, .657, -.363], CERAMIC, .005);
  for (const x of [-.427, -.317]) a.box([.007, .153, .002], [x, .654, -.375], accent);
  // Small nested prep bowls on the rear half leave the working board clear.
  bowl(a, .32, .936, -.27, .056);
  bowl(a, .47, .936, -.27, .056);
}

function monitor(a: Assembly, x: number, y: number, z: number, compact = false) {
  // The register belongs to the operator behind the counter (-Z). The
  // decorative cabinet front and card terminal continue to face customers.
  const w = compact ? .3 : .4, h = compact ? .215 : .27;
  a.box([w * .65, .018, .19], [x, y + .009, z], DARK);
  a.box([.04, .17, .04], [x, y + .09, z + .025], STEEL, [.13, 0, 0]);
  a.softBox([w, h, .038], [x, y + .268, z], DARK, .014, [.11, 0, 0]);
  a.box([w - .03, h - .033, .007], [x, y + .271, z - .029], { color: studioMaterialTokens.monitorColor, roughness: .27 }, [.11, 0, 0]);
  // An abstract POS layout, never simulated payment or operational values.
  a.box([w * .56, .018, .005], [x - w * .095, y + .344, z - .043], { color: studioMaterialTokens.monitorColor2, roughness: .52 });
  for (let i = 0; i < 6; i++) a.box([w * .15, .035, .005], [x - w * .21 + i % 3 * w * .205, y + .295 - Math.floor(i / 3) * .047, z - .037], { color: i === 5 ? studioMaterialTokens.monitorColor3 : studioMaterialTokens.monitorColor4, roughness: .54 });
  // A simple rear spine and vents make the customer-facing side intentional.
  a.box([.055, h * .54, .009], [x, y + .265, z + .025], RUBBER, [.11, 0, 0]);
  for (let i = 0; i < 5; i++) a.box([.052, .005, .005], [x + w * .24, y + .247 + i * .012, z + .025], RUBBER, [.11, 0, 0]);
}

function paymentTerminal(a: Assembly, x: number, y: number, z: number) {
  a.softBox([.105, .074, .162], [x, y + .038, z], RUBBER, .015, [-.1, 0, 0]);
  a.box([.077, .006, .063], [x, y + .083, z - .034], { color: studioMaterialTokens.paymentTerminalColor, roughness: .24 }, [-.1, 0, 0]);
  for (let i = 0; i < 9; i++) a.box([.015, .007, .012], [x - .025 + i % 3 * .025, y + .075, z + .015 + Math.floor(i / 3) * .02], i === 8 ? { color: studioMaterialTokens.paymentTerminalColor2, roughness: .66 } : EDGE);
}

function receiptPrinter(a: Assembly, x: number, y: number, z: number) {
  a.softBox([.16, .105, .19], [x, y + .053, z], DARK, .018);
  a.box([.115, .008, .05], [x, y + .112, z - .037], RUBBER);
  a.box([.083, .07, .003], [x, y + .146, z - .028], CERAMIC, [-.28, 0, 0]);
  for (let i = 0; i < 3; i++) a.box([.055, .003, .002], [x, y + .158 - i * .012, z - .021 + i * .003], { color: studioMaterialTokens.receiptPrinterColor, roughness: .8 }, [-.28, 0, 0]);
  a.cylinder(.008, .004, [x + .05, y + .068, z + .098], { color: studioMaterialTokens.receiptPrinterColor2, roughness: .6 }, [Math.PI / 2, 0, 0], .008, 6);
}

function cashDesk(a: Assembly, primary: Finish, accent: Finish, compact: boolean) {
  const w = compact ? .95 : 1.5, d = compact ? .65 : .78;
  cabinet(a, w, d, primary, STONE, compact ? 2 : 3, .98);
  for (let i = 0; i < (compact ? 9 : 15); i++) a.box([.016, .72, .016], [-w / 2 + .074 + i * (w - .148) / (compact ? 8 : 14), .545, d / 2 + .035], accent);
  a.box([w - .035, .032, .021], [0, .147, d / 2 + .052], BRASS);
  monitor(a, 0, 1.01, .015, compact);
  receiptPrinter(a, compact ? .3 : .43, 1.01, -.105);
  paymentTerminal(a, compact ? .15 : .4, 1.013, .182);
  // Centred on the worker rather than the customer's side of the screen.
  const keyboardZ = -d / 2 + .11, keyboardWidth = compact ? .27 : .31;
  a.softBox([keyboardWidth, .034, .17], [0, 1.038, keyboardZ], DARK, .008);
  for (let row = 0; row < 3; row++) for (let key = 0; key < 7; key++) {
    a.box([keyboardWidth / 9, .008, .025], [(key - 3) * keyboardWidth / 8, 1.059, keyboardZ + (row - 1) * .036], { color: studioMaterialTokens.cashDeskColor, roughness: .75 });
  }
  a.box([keyboardWidth * .42, .008, .014], [0, 1.059, keyboardZ - .069], { color: studioMaterialTokens.cashDeskColor2, roughness: .75 });
}

function host(a: Assembly, primary: Finish, accent: Finish) {
  a.box([.92, .065, .66], [0, .033, 0], DARK);
  for (const side of [-1, 1]) a.box([.06, 1.09, .52], [side * .37, .602, 0], primary);
  a.box([.7, 1.09, .028], [0, .602, -.249], primary);
  a.box([.7, 1.07, .028], [0, .606, .249], accent);
  for (const side of [-1, 1]) a.box([.02, .95, .026], [side * .337, .64, .287], BRASS);
  a.box([.9, .05, .63], [0, 1.175, 0], primary);
  a.box([.42, .036, .34], [0, 1.217, -.06], { color: studioMaterialTokens.hostColor, roughness: .84 }, [.13, 0, 0]);
  a.box([.376, .005, .285], [0, 1.24, -.064], CERAMIC, [.13, 0, 0]);
  a.box([.015, .005, .29], [0, 1.244, -.064], { color: studioMaterialTokens.hostColor2, roughness: .88 }, [.13, 0, 0]);
  for (let i = 0; i < 5; i++) a.box([.127, .004, .003], [.093, 1.25 + i * .004, .036 - i * .033], { color: studioMaterialTokens.hostColor3, roughness: .83 });
  a.cylinder(.006, .19, [.29, 1.23, -.07], BRASS, [Math.PI / 2, 0, .21], .006, 6);
  // The host reads from behind; the service bell stays within customer reach.
  a.cylinder(.07, .012, [-.314, 1.214, .18], BRASS, undefined, .07, 12);
  a.ball(.065, [-.314, 1.229, .18], BRASS, [1, .4, 1]);
  a.cylinder(.012, .022, [-.314, 1.264, .18], DARK, undefined, .017, 8);
}

function selfService(a: Assembly, primary: Finish, accent: Finish) {
  a.box([.68, .055, .6], [0, .028, 0], DARK);
  a.box([.45, .12, .37], [0, .111, -.035], primary);
  a.box([.145, .77, .12], [0, .523, -.06], STEEL);
  a.softBox([.535, .802, .135], [0, 1.291, 0], primary, .028, [-.08, 0, 0]);
  a.box([.459, .639, .012], [0, 1.327, .103], DARK, [-.08, 0, 0]);
  a.box([.407, .576, .006], [0, 1.33, .114], { color: studioMaterialTokens.selfServiceColor, roughness: .3 }, [-.08, 0, 0]);
  a.box([.312, .049, .005], [0, 1.53, .133], CERAMIC, [-.08, 0, 0]);
  for (let i = 0; i < 6; i++) {
    const x = -.101 + i % 2 * .201, y = 1.396 - Math.floor(i / 2) * .118;
    a.box([.159, .089, .005], [x, y, .123 - Math.floor(i / 2) * .009], accent, [-.08, 0, 0]);
    a.cylinder(.025, .006, [x, y, .13 - Math.floor(i / 2) * .009], CERAMIC, [Math.PI / 2 - .08, 0, 0], .025, 10);
  }
  a.box([.11, .037, .02], [0, .97, .094], RUBBER);
  a.box([.09, .027, .003], [0, .954, .108], CERAMIC);
  a.box([.199, .059, .19], [.205, .864, .144], primary);
  paymentTerminal(a, .205, .9, .14);
}

function espressoMachine(a: Assembly, x: number, y: number, z: number, primary: Finish) {
  a.softBox([.66, .037, .44], [x, y + .018, z], DARK, .012);
  a.softBox([.64, .345, .27], [x, y + .212, z - .072], primary, .038);
  a.softBox([.65, .054, .365], [x, y + .41, z -.02], STEEL, .017);
  a.softBox([.565, .195, .018], [x, y + .281, z + .071], EDGE, .008);
  for (let i = 0; i < 9; i++) a.box([.009, .061, .008], [x - .246 + i * .0615, y + .116, z + .071], DARK);
  a.softBox([.51, .189, .009], [x, y + .218, z -.21], STEEL, .012);
  for (let i = 0; i < 9; i++) a.box([.013, .055, .004], [x -.203 + i * .051, y + .177, z -.217], DARK);
  a.softBox([.171, .043, .009], [x, y + .27, z -.219], BRASS, .006);
  for (const side of [-1, 1]) a.cylinder(.006, .004, [x + side * .229, y + .283, z -.218], DARK, [Math.PI / 2, 0, 0], .006, 6);
  // Raised cup-warming rails and vented side panels.
  for (const side of [-1, 1]) {
    a.box([.009, .039, .28], [x + side * .299, y + .454, z - .023], BRASS);
    for (let i = 0; i < 5; i++) a.box([.007, .014, .085], [x + side * .321, y + .158 + i * .034, z - .091], DARK);
  }
  a.box([.593, .009, .009], [x, y + .469, z - .161], BRASS);
  a.softBox([.602, .044, .18], [x, y + .094, z + .111], STEEL, .01);
  for (let i = 0; i < 7; i++) a.box([.037, .005, .148], [x - .248 + i * .082, y + .119, z + .111], DARK);
  for (const side of [-1, 1]) {
    a.cylinder(.039, .068, [x + side * .15, y + .248, z + .12], STEEL);
    a.cylinder(.012, .14, [x + side * .15, y + .222, z + .178], RUBBER, [Math.PI / 2, 0, 0], .015, 8);
    a.cylinder(.013, .093, [x + side * .276, y + .176, z + .1], STEEL, [.27, 0, 0], .013, 8);
    a.cylinder(.035, .009, [x + side * .151, y + .321, z + .09], BRASS, [Math.PI / 2, 0, 0], .035, 16);
    a.cylinder(.028, .01, [x + side * .151, y + .321, z + .098], CERAMIC, [Math.PI / 2, 0, 0], .028, 16);
    a.box([.003, .027, .004], [x + side * .151, y + .328, z + .106], DARK, [0, 0, -.5]);
    for (let tick = 0; tick < 5; tick++) {
      const angle = -.9 + tick * .45;
      a.box([.003, .004, .003], [x + side * .151 + Math.sin(angle) * .02, y + .321 + Math.cos(angle) * .02, z + .106], DARK, [0, 0, -angle]);
    }
    a.cylinder(.009, .005, [x + side * .083, y + .329, z + .086], RUBBER, [Math.PI / 2, 0, 0], .009, 8);
    mug(a, x + side * .15, y + .12, z + .099);
  }
  for (let i = 0; i < 3; i++) mug(a, x - .18 + i * .18, y + .439, z - .02, false);
}

function mug(a: Assembly, x: number, y: number, z: number, coffee = true) {
  a.cylinder(.035, .065, [x, y + .033, z], CERAMIC, undefined, .028, 12);
  a.cylinder(.029, .005, [x, y + .067, z], coffee ? { color: studioMaterialTokens.mugColor, roughness: .28 } : { color: studioMaterialTokens.mugColor2, roughness: .62 }, undefined, .029, 12);
  a.ring(.022, .007, [x + .037, y + .037, z], CERAMIC);
  a.cylinder(.055, .007, [x, y + .004, z], CERAMIC, undefined, .042, 12);
  if (coffee) {
    a.ring(.018, .003, [x, y + .071, z], DOUGH, [Math.PI / 2, 0, 0]);
    a.ball(.008, [x -.003, y + .071, z + .005], CERAMIC, [1, .15, 1.4]);
  }
}

function barBase(a: Assembly, width: number, depth: number, primary: Finish, accent: Finish) {
  cabinet(a, width, depth, primary, STONE, 5, 1.035, undefined, true);
  for (let i = 0; i < 26; i++) a.box([.018, .805, .018], [-width / 2 + .077 + i * (width - .154) / 25, .605, depth / 2 + .028], accent);
  a.box([width - .04, .027, .028], [0, .172, depth / 2 + .032], BRASS);
  // Foot rail is supported inside the advertised footprint.
  a.cylinder(.019, width - .28, [0, .204, depth / 2 - .006], BRASS, [0, 0, Math.PI / 2], .019, 10);
  for (let i = 0; i < 3; i++) a.box([.026, .112, .087], [-width * .35 + i * width * .35, .162, depth / 2 - .036], BRASS);
}

function cafe(a: Assembly, primary: Finish, accent: Finish) {
  barBase(a, 3.05, .95, primary, accent);
  for (const side of [-1, 1]) a.box([.033, 1.08, .04], [side * 1.425, 1.625, -.398], BRASS);
  a.box([2.88, .048, .215], [0, 1.855, -.372], primary);
  for (let i = 0; i < 7; i++) {
    const x = -1.19 + i * .395;
    a.cylinder(.051, .195, [x, 1.98, -.372], { color: i % 2 ? studioMaterialTokens.cafeColor : studioMaterialTokens.cafeColor2, roughness: .68 }, undefined, .051, 12);
    a.cylinder(.055, .022, [x, 2.089, -.372], BRASS, undefined, .055, 12);
    a.box([.048, .055, .004], [x, 1.981, -.323], CERAMIC);
    a.box([.048, .055, .004], [x, 1.981, -.421], CERAMIC);
  }
  espressoMachine(a, -.48, 1.064, -.087, accent);
  a.box([.24, .05, .27], [-1.13, 1.093, -.06], DARK);
  a.cylinder(.081, .29, [-1.13, 1.256, -.08], STEEL, undefined, .093, 12);
  a.cylinder(.106, .197, [-1.13, 1.48, -.08], { color: studioMaterialTokens.cafeColor3, roughness: .36 }, undefined, .065, 12);
  a.cylinder(.11, .018, [-1.13, 1.59, -.08], DARK, undefined, .11, 12);
  // Transparent hopper geometry is deliberately unnecessary: visible beans
  // at the crown and a dosing fork read well without another glass pass.
  for (let i = 0; i < 6; i++) a.ball(.016, [-1.13 + Math.cos(i * 2.4) * .06, 1.566, -.08 + Math.sin(i * 2.4) * .06], { color: studioMaterialTokens.mugColor, roughness: .28 }, [1, .6, .7]);
  a.box([.067, .016, .088], [-1.13, 1.137, .096], STEEL);
  a.cylinder(.02, .085, [-1.13, 1.266, .045], STEEL, [Math.PI / 2, 0, 0], .026, 10);
  // A framed pastry case, with open sides for readable contents.
  a.box([.88, .043, .48], [.77, 1.088, .028], primary);
  for (const x of [.34, 1.2]) for (const z of [-.2, .25]) a.box([.022, .343, .022], [x, 1.281, z], BRASS);
  a.softBox([.9, .027, .48], [.77, 1.465, .027], STONE, .009);
  a.box([.842, .328, .006], [.77, 1.281, .251], CLEAR_GLASS);
  for (const x of [.337, 1.203]) a.box([.006, .328, .43], [x, 1.281, .027], CLEAR_GLASS);
  for (const y of [1.12, 1.287]) {
    a.box([.82, .015, .396], [.77, y, .027], CERAMIC);
    for (let i = 0; i < 4; i++) {
      a.ball(.069, [.465 + i * .197, y + .043, .027], { color: i % 2 ? studioMaterialTokens.cafeColor4 : studioMaterialTokens.cafeColor5, roughness: .88 }, [1.1, .49, .72]);
      for (let j = 0; j < 3; j++) a.box([.009, .01, .055], [.434 + i * .197 + j * .033, y + .072, .027], { color: studioMaterialTokens.cafeColor6, roughness: .88 }, [0, -.15, 0]);
    }
  }
  plates(a, -.004, 1.064, .291, 3, .087);
  a.softBox([.13, .115, .1], [-.94, 1.122, .246], DARK, .007);
  a.box([.094, .009, .053], [-.94, 1.184, .246], CERAMIC);
}

function cocktail(a: Assembly, primary: Finish, accent: Finish) {
  barBase(a, 3.2, .95, primary, accent);
  for (const side of [-1, 1]) a.box([.034, 1.1, .044], [side * 1.493, 1.631, -.394], BRASS);
  for (const y of [1.48, 1.86]) {
    a.box([2.95, .032, .226], [0, y, -.372], primary);
    a.box([2.95, .016, .013], [0, y + .026, -.249], BRASS);
    a.box([2.95, .013, .009], [0, y + .025, -.479], BRASS);
    for (let i = 0; i < 11; i++) bottle(a, -1.315 + i * .262, y + .017, -.374, [studioMaterialTokens.cocktail, studioMaterialTokens.cocktail2, studioMaterialTokens.cocktail3, studioMaterialTokens.cocktail4, studioMaterialTokens.cocktail5][i % 5], .231 + i % 3 * .013);
  }
  // Three taps and a draining tray.
  a.box([.61, .018, .25], [-.86, 1.073, -.011], STEEL);
  for (let i = 0; i < 7; i++) a.box([.026, .004, .21], [-1.101 + i * .08, 1.086, -.011], DARK);
  for (let i = 0; i < 3; i++) {
    a.cylinder(.025, .29, [-1.06 + i * .2, 1.232, -.13], BRASS, undefined, .038, 10);
    a.box([.031, .031, .14], [-1.06 + i * .2, 1.375, -.07], BRASS);
    a.cylinder(.013, .053, [-1.06 + i * .2, 1.36, -.004], BRASS, undefined, .013, 8);
    a.cylinder(.016, .11, [-1.06 + i * .2, 1.443, -.055], DARK, undefined, .016, 8);
  }
  a.box([.74, .011, .33], [.26, 1.069, .055], DARK);
  a.cylinder(.055, .187, [.05, 1.17, .05], STEEL, undefined, .041, 12);
  a.cylinder(.036, .033, [.05, 1.28, .05], STEEL, undefined, .055, 12);
  a.ring(.041, .004, [.05, 1.282, .05], EDGE, [Math.PI / 2, 0, 0]);
  a.cylinder(.025, .053, [.05, 1.322, .05], STEEL, undefined, .029, 12);
  for (let i = 0; i < 2; i++) {
    const x = .28 + i * .19;
    a.cylinder(.047, .065, [x, 1.245, .056], GLASS, undefined, .013, 12);
    a.cylinder(.006, .108, [x, 1.16, .056], EDGE, undefined, .006, 8);
    a.cylinder(.034, .008, [x, 1.108, .056], EDGE, undefined, .034, 12);
    a.cylinder(.037, .008, [x, 1.279, .056], { color: i ? studioMaterialTokens.cocktailColor : studioMaterialTokens.cocktailColor2, roughness: .43 }, undefined, .037, 12);
    a.cylinder(.023, .006, [x + .039, 1.287, .056], HERB, [Math.PI / 2, 0, .22], .023, 12);
    a.cylinder(.017, .007, [x + .039, 1.287, .06], DOUGH, [Math.PI / 2, 0, .22], .017, 12);
  }
  choppingBoard(a, 1.045, 1.064, .055, false);
  for (let i = 0; i < 4; i++) a.ball(.03, [.947 + i * .063, 1.118, .039], { color: i % 2 ? studioMaterialTokens.cocktailColor3 : studioMaterialTokens.cocktailColor4, roughness: .8 });
  // An ice bucket with a rolled lip, visible ice, loop handles and bar spoon.
  a.profile([[0, .003], [.067, .003], [.09, .14], [.083, .147], [.061, .015], [0, .015]], [1.305, 1.064, -.056], STEEL, 14);
  a.ring(.087, .004, [1.305, 1.208, -.056], EDGE, [Math.PI / 2, 0, 0]);
  for (const side of [-1, 1]) a.ring(.024, .005, [1.305 + side * .091, 1.162, -.056], BRASS, [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 5; i++) a.box([.023, .017, .021], [1.27 + i % 2 * .047, 1.189 + i % 2 * .009, -.094 + Math.floor(i / 2) * .036], GLASS, [0, i * .7, .15]);
  a.cylinder(.003, .229, [.65, 1.085, .08], BRASS, [Math.PI / 2, 0, -.23], .003, 6);
  a.ball(.012, [.676, 1.086, .193], BRASS, [1, .25, 1.3]);
}

/** Exported for geometry/bounds verification without a browser or GPU. */
export function buildStudioEquipmentGeometry(variant: string, color: string, accentColor: string, material: StudioAppearance['material'] | boolean = false) {
  const a = new Assembly();
  const metal = material === true || material === 'metal';
  const wood = material === 'walnut' || material === 'oak';
  const primary: Finish = { surface: metal ? 'steel' : wood ? 'wood' : 'paint', color, metalness: metal ? .78 : 0, roughness: metal ? .3 : .44, clearcoat: metal ? .12 : .42, clearcoatRoughness: .24 };
  const accent: Finish = { surface: 'paint', color: accentColor, roughness: .43, clearcoat: .3, clearcoatRoughness: .25 };
  switch (variant) {
    case 'kitchen-industrial': industrial(a, primary, accent); break;
    case 'kitchen-bistro': bistro(a, primary, accent); break;
    case 'kitchen-pizzeria': pizzeria(a, primary, accent); break;
    case 'kitchen-sushi': sushi(a, primary, accent); break;
    case 'kitchen-grill': grill(a, primary, accent); break;
    case 'sink-station': sinkStation(a, primary, accent); break;
    case 'fridge-display': fridge(a, primary, accent); break;
    case 'prep-station': prep(a, primary, accent); break;
    case 'cashier-classic': cashDesk(a, primary, accent, false); break;
    case 'cashier-compact': cashDesk(a, primary, accent, true); break;
    case 'cashier-host': host(a, primary, accent); break;
    case 'cashier-selfservice': selfService(a, primary, accent); break;
    case 'bar-cafe': cafe(a, primary, accent); break;
    case 'bar-cocktail': cocktail(a, primary, accent); break;
    default: throw new Error(`Unknown studio equipment variant: ${variant}`);
  }
  const parts = a.finish(), bounds = new Box3();
  for (const part of parts) bounds.union(part.geometry.boundingBox!);
  const center = bounds.getCenter(new Vector3());
  const dimensions = bounds.getSize(new Vector3());
  // Handles, rails and taps count toward the editable footprint; resizing
  // never leaves hidden overhang outside the saved layout dimensions.
  for (const part of parts) {
    part.geometry.translate(-center.x, -bounds.min.y, -center.z);
    part.geometry.computeBoundingBox(); part.geometry.computeBoundingSphere();
  }
  return { parts, size: dimensions.toArray() as Vec3 };
}
