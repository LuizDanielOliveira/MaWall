import { Box3, BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Matrix4, Quaternion, Sphere, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { StudioAppearance } from './salon-studio-model';
import { studioArcadeAppearance, type AvatarSeed } from './studio-arcade-geometry';
import { studioTableSeats } from './studio-seating-layout';
import seatingTokens from './studio-materials/seating.json';
import arcadeTokens from './studio-materials/arcade-geometry.json';

export type StudioCompactDetail = 'medium' | 'low';
type Finish = 'top' | 'frame' | 'fabric';
type Vec = [number, number, number];
type Part = { geometry: BufferGeometry; finish: Finish };
type TableInput = { width: number; depth: number; appearance: StudioAppearance; detail: StudioCompactDetail };
const UP = new Vector3(0, 1, 0);
const shade = (color: string, factor: number) => new Color(color).multiplyScalar(factor).getStyle();

function emptyGeometry() {
  const geometry = new BufferGeometry();
  for (const name of ['position', 'normal', 'color']) geometry.setAttribute(name, new Float32BufferAttribute([], 3));
  geometry.setAttribute('uv', new Float32BufferAttribute([], 2));
  geometry.setIndex([]);
  geometry.boundingBox = new Box3(new Vector3(), new Vector3());
  geometry.boundingSphere = new Sphere(new Vector3(), 0);
  return geometry;
}

/** Owns its inputs. Indexed primitives keep shared vertices through the merge. */
class CompactParts {
  private readonly parts = new Map<Finish, BufferGeometry[]>();

  constructor(private readonly detail: StudioCompactDetail, private readonly transform?: Matrix4) {}

  append(geometry: BufferGeometry, finish: Finish) {
    const key = this.detail === 'low' ? 'top' : finish;
    const bucket = this.parts.get(key) ?? [];
    geometry.clearGroups();
    bucket.push(geometry);
    this.parts.set(key, bucket);
  }

  add(geometry: BufferGeometry, color: string, finish: Finish, at: Vec, rotation?: Vec, scale?: Vec) {
    if (scale) geometry.scale(...scale);
    if (rotation) {
      geometry.rotateX(rotation[0]); geometry.rotateY(rotation[1]); geometry.rotateZ(rotation[2]);
    }
    geometry.translate(...at);
    if (this.transform) geometry.applyMatrix4(this.transform);
    const tint = new Color(color), count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b;
    }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    this.append(geometry, finish);
  }

  box(size: Vec, at: Vec, color: string, finish: Finish, rotation?: Vec) {
    this.add(new BoxGeometry(...size), color, finish, at, rotation);
  }

  cylinder(radius: number, height: number, at: Vec, color: string, finish: Finish, segments: number, bottom = radius, rotation?: Vec, scale?: Vec) {
    this.add(new CylinderGeometry(radius, bottom, height, segments), color, finish, at, rotation, scale);
  }

  finish(): Part[] {
    const result: Part[] = [];
    for (const [finish, sources] of this.parts) {
      const geometry = mergeGeometries(sources, false);
      sources.forEach(source => source.dispose());
      if (!geometry) throw new Error('Cannot merge compact seating geometry');
      geometry.computeBoundingBox(); geometry.computeBoundingSphere();
      result.push({ geometry, finish });
    }
    this.parts.clear();
    return result;
  }
}

function dimensions({ width, depth, appearance }: TableInput) {
  return {
    width: Number.isFinite(width) && width > 0 ? width : 1,
    depth: Number.isFinite(depth) && depth > 0 ? depth : 1,
    height: Math.max(.2, Number.isFinite(appearance.height) ? appearance.height : .76),
  };
}

/** Chair-local +Z faces the table; scaling matches DetailedChair exactly. */
function chairParts(appearance: StudioAppearance, frame: string, detail: StudioCompactDetail) {
  const parts = new CompactParts(detail);
  const terrace = appearance.variant === 'table-terrace', velvet = appearance.variant === 'table-marble';
  const industrial = appearance.variant === 'table-banquet';
  const chassis = industrial || terrace ? (appearance.material === 'metal' ? frame : seatingTokens.metal) : frame;
  const body = appearance.accent;
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    if (detail === 'medium') {
      parts.cylinder(industrial || terrace ? .016 : .024, .415, [x * .172, .219, z * .166], chassis, 'frame', 6, .017, [z * .055, 0, -x * .065]);
    } else {
      parts.box([.034, .415, .034], [x * .172, .219, z * .166], chassis, 'frame', [z * .055, 0, -x * .065]);
    }
    parts.box([.036, .04, .036], [x * .183, .021, z * .177], terrace ? seatingTokens.chairLegsCylinderColor : seatingTokens.gold, 'frame');
  }
  parts.box([.425, .04, .42], [0, .428, .014], chassis, 'frame');
  parts.box([.42, velvet ? .095 : .068, .407], [0, velvet ? .484 : .473, .021], body, 'fabric');
  // Broad back silhouettes remain visible from every camera angle; tiny weave,
  // piping and bolts do not need independent geometry at this scene density.
  if (velvet) {
    parts.box([.355, .27, .077], [0, .684, -.194], body, 'fabric', [-.12, 0, 0]);
    for (const side of [-1, 1]) parts.box([.06, .25, .07], [side * .19, .689, -.16], body, 'fabric', [-.2, 0, side * -.12]);
    parts.box([.365, .055, .07], [0, .816, -.214], body, 'fabric');
  } else {
    for (const side of [-1, 1]) parts.box([.035, industrial ? .43 : .4, .035], [side * (industrial ? .163 : .19), .628, -.2], chassis, 'frame', [-.13, 0, 0]);
    parts.box([industrial ? .392 : .34, industrial ? .2 : .228, industrial ? .055 : .025], [0, industrial ? .727 : .682, -.21], industrial ? body : terrace ? body : shade(frame, 1.52), industrial ? 'fabric' : 'frame', [-.11, 0, 0]);
    if (!industrial) parts.box([.4, .045, .04], [0, .837, -.222], chassis, 'frame');
    if (terrace) for (const side of [-1, 1]) parts.box([.035, .035, .32], [side * .227, .65, -.01], chassis, 'frame');
  }
  return parts.finish();
}

/**
 * Metres, tabletop at appearance.height, chairs at studioTableSeats positions.
 * Low uses one draw group; medium keeps top/frame/fabric finishes separate.
 * The caller owns and disposes every returned geometry.
 */
export function buildStudioCompactTableGeometry(input: TableInput): Part[] {
  const { appearance, detail } = input, { width, depth, height: h } = dimensions(input);
  const round = appearance.shape === 'round', terrace = appearance.variant === 'table-terrace';
  const banquet = appearance.variant === 'table-banquet', marble = appearance.material === 'marble';
  const frame = ['walnut', 'oak'].includes(appearance.material) ? shade(appearance.color, .71) : seatingTokens.metal;
  const thickness = marble ? .052 : .06, parts = new CompactParts(detail);
  const trim = terrace ? frame : seatingTokens.gold;
  if (round) {
    const segments = detail === 'medium' ? 32 : 16, scale: Vec = [1, 1, depth / width];
    parts.cylinder(width / 2, thickness, [0, h - thickness / 2, 0], appearance.color, 'top', segments, width / 2, undefined, scale);
    parts.cylinder(width / 2 + .003, .022, [0, h - thickness + .003, 0], trim, 'frame', segments, width / 2 + .003, undefined, scale);
    parts.cylinder(Math.min(width, depth) * .195, .036, [0, .024, 0], frame, 'frame', detail === 'medium' ? 16 : 12);
    parts.cylinder(.079, h - .115, [0, (h - .115) / 2 + .052, 0], frame, 'frame', 8, .113);
    parts.cylinder(.089, .045, [0, .074, 0], seatingTokens.gold, 'frame', 8);
  } else {
    parts.box([width, thickness, depth], [0, h - thickness / 2, 0], appearance.color, 'top');
    parts.box([width + .007, .023, depth + .007], [0, h - thickness + .003, 0], trim, 'frame');
    parts.box([width * .83, .082, depth * .76], [0, h - .114, 0], frame, 'frame');
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      parts.cylinder(banquet || terrace ? .029 : .035, h - .105, [x * width * .375, (h - .105) / 2 + .026, z * depth * .329], frame, 'frame', detail === 'medium' ? 8 : 4, .023, [z * .035, 0, -x * .035]);
      parts.box([.048, .035, .048], [x * width * .383, .021, z * depth * .338], terrace ? seatingTokens.metal : seatingTokens.gold, 'frame');
    }
    if (banquet) parts.box([width * .744, .044, .044], [0, .205, 0], frame, 'frame');
  }

  const seats = studioTableSeats(width, depth, appearance.seats, round), chairWidth = seats.length > 8 ? .415 : .48;
  if (seats.length > 0) {
    // Construct a chair once per table, then bake its seat transforms into the
    // indexed copies. Occupancy never participates in furniture construction.
    const chair = chairParts(appearance, frame, detail);
    for (const seat of seats) for (const part of chair) {
      const geometry = part.geometry.clone();
      geometry.scale(chairWidth / .5, .84 / .86, .47 / .54);
      geometry.rotateY(seat.angle); geometry.translate(seat.x, 0, seat.z);
      parts.append(geometry, part.finish);
    }
    chair.forEach(part => part.geometry.dispose());
  }
  if (detail === 'medium') {
    const settingsScale = Math.min(1, Math.max(.52, Math.min(width, depth) / .95), seats.length > 6 ? .8 : 1);
    for (const seat of seats) {
      const setting = new CompactParts('low', new Matrix4().compose(
        new Vector3(seat.px, h, seat.pz), new Quaternion().setFromAxisAngle(UP, seat.angle), new Vector3(settingsScale, 1, settingsScale),
      ));
      setting.box([.325, .005, .278], [0, .003, 0], shade(appearance.accent, .7), 'top');
      setting.cylinder(.114, .015, [0, .018, -.014], seatingTokens.ivory, 'top', 12, .1);
      setting.box([.095, .008, .135], [0, .037, -.01], seatingTokens.placeSettingRoundedColor, 'top', [0, .14, 0]);
      setting.cylinder(.029, .054, [.114, .038, -.138], seatingTokens.ivory, 'top', 8, .023);
      setting.cylinder(.023, .002, [.114, .067, -.138], seatingTokens.placeSettingCylinderColor2, 'top', 8);
      for (const part of setting.finish()) parts.append(part.geometry, 'top');
    }
    parts.cylinder(.067, .135, [.015, h + .084, -.024], shade(appearance.accent, .8), 'top', 10, .049);
  }
  return parts.finish();
}

/** Anonymous seated guests with the same seed, seat order and floor height. */
export function buildStudioCompactGuestGeometry(input: TableInput & { occupiedSeats: number; guestSeed?: AvatarSeed; guestIndices?: number[] }): BufferGeometry {
  const { appearance, detail, occupiedSeats, guestSeed, guestIndices } = input;
  const { width, depth } = dimensions(input);
  const seats = studioTableSeats(width, depth, appearance.seats, appearance.shape === 'round');
  const count = Math.min(seats.length, Math.max(0, Math.floor(Number.isFinite(occupiedSeats) ? occupiedSeats : 0)));
  if (count === 0) return emptyGeometry();
  const result = new CompactParts('low');
  for (let index = 0; index < count; index++) {
    const seat = seats[index], look = studioArcadeAppearance(guestSeed, guestIndices?.[index] ?? index);
    const parts = new CompactParts('low', new Matrix4().compose(
      new Vector3(seat.x, 0, seat.z), new Quaternion().setFromAxisAngle(UP, seat.angle), new Vector3(1, 1, 1),
    ));
    const box = (size: Vec, at: Vec, color: string, rotation?: Vec) => parts.box(size, at, color, 'top', rotation);
    box([.254, .284, .161], [0, .689, .018], look.shirt);
    box([.228, .079, .203], [0, .509, .042], look.trousers);
    box([.074, .079, .074], [0, .856, .022], look.skin);
    box([.249, .219, .229], [0, .974, .03], look.skin);
    box([.261, .079, .237], [0, 1.123, .017], look.hair);
    if (detail === 'medium') {
      box([.13, .071, .045], [-.05, 1.082, .149], look.hair, [0, 0, -.13]);
      if (look.style === 1) box([.27, .164, .084], [0, 1.009, -.082], look.hair);
      else if (look.style === 3) parts.cylinder(.059, .09, [0, 1.18, -.028], look.hair, 'top', 8);
    }
    for (const side of [-1, 1]) {
      box([.088, .153, .088], [side * .146, .728, .051], look.shirt, [-.43, 0, side * .13]);
      box([.056, .15, .056], [side * .151, .672, .146], look.skin, [Math.PI / 2 - .23, 0, side * .05]);
      box([.064, .05, .078], [side * .153, .689, .226], look.skin);
      box([.085, .096, .223], [side * .065, .506, .119], look.trousers);
      box([.075, .389, .077], [side * .065, .276, .215], look.trousers, [.03, 0, 0]);
      box([.087, .065, .156], [side * .065, .055, .257], arcadeTokens.buildStudioSeatedGuestGeometry4);
      box([.089, .017, .157], [side * .065, .012, .258], arcadeTokens.buildStudioSeatedGuestGeometry5);
    }
    for (const part of parts.finish()) result.append(part.geometry, 'top');
  }
  return result.finish()[0].geometry;
}
