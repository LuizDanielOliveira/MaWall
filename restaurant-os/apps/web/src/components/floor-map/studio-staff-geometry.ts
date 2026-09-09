import studioMaterialTokens from './studio-materials/staff-geometry.json';
import { Box3, BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, Material, Mesh, Quaternion, SphereGeometry, Vector3 } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { studioArcadeAppearance } from './studio-arcade-geometry';

export type StudioStaffRole = 'cook' | 'cashier' | 'bartender';
export interface StudioStaffAvatarProps {
  role: StudioStaffRole;
  seed: string;
  uniform?: string;
  animated: boolean;
}
type Vec = [number, number, number];
export const STUDIO_STAFF_PARTS = ['body', 'torso', 'head', 'arm', 'leftArm', 'forearm', 'leftForearm', 'tool', 'leftTool'] as const;
export const STUDIO_STAFF_UPPER_ARM = .195;
export const STUDIO_STAFF_FOREARM = .215;
export interface StudioStaffGeometry {
  body: BufferGeometry;
  torso: BufferGeometry;
  arm: BufferGeometry;
  leftArm: BufferGeometry;
  forearm: BufferGeometry;
  leftForearm: BufferGeometry;
  head: BufferGeometry;
  /** Each hand and its accessory form one wrist-local mesh. */
  tool: BufferGeometry;
  leftTool: BufferGeometry;
  pivot: Vec;
  leftPivot: Vec;
  headPivot: Vec;
  torsoPivot: Vec;
  rightRest: Vec;
  leftRest: Vec;
  bounds: Box3;
}
export interface StudioStaffRig {
  root: Group;
  torso: Group;
  head: Group;
  right: Group;
  left: Group;
  rightForearm: Group;
  leftForearm: Group;
  rightHand: Group;
  leftHand: Group;
}

const WHITE = studioMaterialTokens.linen;
const GOLD = studioMaterialTokens.brass;
const STEEL = studioMaterialTokens.steel;
const DEFAULT_UNIFORMS: Record<StudioStaffRole, string> = { cook: studioMaterialTokens.cookUniform, cashier: studioMaterialTokens.cashierUniform, bartender: studioMaterialTokens.bartenderUniform };

/** Fine seams use boxes; only silhouettes need rounded geometry. All parts merge once. */
class StaffParts {
  private parts: BufferGeometry[] = [];
  add(source: BufferGeometry, color: string, at: Vec, rotation?: Vec, scale?: Vec) {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    if (scale) geometry.scale(...scale);
    if (rotation) { geometry.rotateX(rotation[0]); geometry.rotateY(rotation[1]); geometry.rotateZ(rotation[2]); }
    geometry.translate(...at);
    const tint = new Color(color), count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b; }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.clearGroups(); this.parts.push(geometry);
  }
  box(size: Vec, at: Vec, color: string, radius = 0, rotation?: Vec) {
    this.add(radius >= .014 ? new RoundedBoxGeometry(...size, 1, radius) : new BoxGeometry(...size), color, at, rotation);
  }
  ball(size: Vec, at: Vec, color: string, detail = false) {
    this.add(new SphereGeometry(1, detail ? 12 : 8, detail ? 8 : 5), color, at, undefined, size);
  }
  cylinder(radius: number, height: number, at: Vec, color: string, rotation?: Vec, bottom = radius, segments = 10) {
    this.add(new CylinderGeometry(radius, bottom, height, segments), color, at, rotation);
  }
  segment(from: Vec, to: Vec, radius: number, color: string, bottom = radius, segments = 8) {
    const a = new Vector3(...from), b = new Vector3(...to), direction = b.clone().sub(a);
    const geometry = new CylinderGeometry(radius, bottom, direction.length(), segments);
    geometry.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize()));
    this.add(geometry, color, a.add(b).multiplyScalar(.5).toArray() as Vec);
  }
  finish(origin: Vec = [0, 0, 0]) {
    const geometry = mergeGeometries(this.parts, false)!;
    this.parts.forEach(part => part.dispose()); this.parts = [];
    geometry.translate(-origin[0], -origin[1], -origin[2]);
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Metres; feet y=0, front +Z. A compact silhouette with complete rear/side tailoring. */
export function buildStudioStaffGeometry(role: StudioStaffRole, seed: string, uniform?: string): StudioStaffGeometry {
  const body = new StaffParts(), torso = new StaffParts(), head = new StaffParts();
  const arm = new StaffParts(), leftArm = new StaffParts(), forearm = new StaffParts(), leftForearm = new StaffParts();
  const tool = new StaffParts(), leftTool = new StaffParts();
  const look = studioArcadeAppearance(`staff:${seed}`, 0);
  const accent = uniform && /^#[0-9a-f]{6}$/i.test(uniform) ? uniform : DEFAULT_UNIFORMS[role];
  const accentDark = new Color(accent).multiplyScalar(.63).getStyle();
  const accentLight = new Color(accent).lerp(new Color(studioMaterialTokens.uniformHighlight), .32).getStyle();
  const coat = role === 'cook' ? studioMaterialTokens.chefCoat : studioMaterialTokens.serviceShirt, seam = studioMaterialTokens.shirtSeam;
  const trousers = role === 'cook' ? studioMaterialTokens.chefTrousers : studioMaterialTokens.serviceTrousers;
  const pivot: Vec = [.195, 1.013, .012], leftPivot: Vec = [-.195, 1.013, .012];
  const torsoPivot: Vec = [0, .51, .014], headPivot: Vec = [0, 1.072, .018];
  const rightRest: Vec = role === 'cook' ? [.153, 1.055, .36] : role === 'cashier' ? [.115, 1.045, .35] : [.076, 1.118, .292];
  const leftRest: Vec = role === 'cook' ? [-.154, 1.046, .33] : role === 'cashier' ? [-.115, 1.045, .35] : [-.103, 1.11, .314];

  // Rounded knees, tapered calves and an easy asymmetric stance replace striped pillars.
  body.box([.283, .151, .217], [0, .481, .01], trousers, .047);
  for (const side of [-1, 1]) {
    const hip: Vec = [side * .077, .464, .003];
    const knee: Vec = [side * .087, .291, side === 1 ? .031 : -.002];
    const ankle: Vec = [side * .09, .132, side === 1 ? .012 : -.017];
    body.segment(hip, knee, .067, trousers, .061, 10);
    body.ball([.063, .066, .064], knee, trousers);
    body.segment(knee, ankle, .06, trousers, .047, 10);
    body.cylinder(.05, .029, ankle, studioMaterialTokens.ankleCuff, undefined, .051, 10);
    // Quiet outer stitching follows each bent leg instead of cutting it into horizontal bands.
    body.segment([side * .139, .423, hip[2]], [side * .148, .29, knee[2]], .0023, studioMaterialTokens.trouserUpperSeam, .0023, 5);
    body.segment([side * .148, .283, knee[2]], [side * .139, .155, ankle[2]], .0023, studioMaterialTokens.trouserLowerSeam, .0023, 5);
    const shoeZ = side === 1 ? .061 : .03, shoeTurn = side === 1 ? .11 : -.16;
    body.box([.148, .1, .216], [side * .096, .062, shoeZ], studioMaterialTokens.shoeUpper, .033, [0, shoeTurn, 0]);
    body.box([.147, .023, .214], [side * .096, .018, shoeZ], studioMaterialTokens.shoeSole, .009, [0, shoeTurn, 0]);
    body.box([.088, .014, .053], [side * .096, .112, shoeZ + .019], accentDark, .005, [0, shoeTurn, 0]);
    for (let lace = 0; lace < 2; lace++) body.box([.045, .007, .009], [side * .096, .12, shoeZ + .019 + lace * .021], studioMaterialTokens.shoeLaces, .003, [0, shoeTurn, 0]);
    body.box([.074, .071, .005], [side * .075, .472, -.099], studioMaterialTokens.trouserPocket, .004);
    body.box([.069, .004, .004], [side * .075, .506, -.104], studioMaterialTokens.pocketStitch);
  }
  // Tailored shoulders narrow toward the waist, with soft side volume rather than a cube.
  const jacket = new RoundedBoxGeometry(.358, .494, .244, 1, .055);
  const jacketPoints = jacket.getAttribute('position');
  for (let vertex = 0; vertex < jacketPoints.count; vertex++) {
    const waist = .86 + .14 * Math.max(0, Math.min(1, (jacketPoints.getY(vertex) + .247) / .494));
    jacketPoints.setX(vertex, jacketPoints.getX(vertex) * waist);
  }
  jacketPoints.needsUpdate = true;
  torso.add(jacket, coat, [0, .799, .012]);
  torso.box([.301, .078, .225], [0, .583, .014], coat, .03);
  // Seams and collar wrap around the torso, so a back view is a finished character.
  torso.box([.296, .009, .008], [0, 1.003, -.106], seam);
  torso.box([.009, .381, .005], [0, .801, -.112], seam);
  for (const side of [-1, 1]) torso.segment([side * .154, .641, -.04], [side * .174, .94, -.04], .0025, seam, .0025, 5);
  torso.cylinder(.047, .084, [0, 1.068, .018], look.skin, undefined, .052, 10);
  torso.cylinder(.063, .03, [0, 1.052, .016], WHITE, undefined, .078, 12);
  torso.box([.061, .047, .022], [-.036, 1.043, .118], WHITE, .008, [0, 0, -.35]);
  torso.box([.061, .047, .022], [.036, 1.043, .118], WHITE, .008, [0, 0, .35]);

  // Ellipsoidal cheeks/chin, a sculpted hairline and a full occipital hair mass.
  head.ball([.159, .153, .148], [0, 1.222, .025], look.skin, true);
  head.ball([.124, .078, .131], [0, 1.158, .032], look.skin);
  const hairTint = new Color(look.hair).lerp(new Color(studioMaterialTokens.hairHighlight), .12).getStyle();
  head.add(new SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI * .51), look.hair, [0, 1.276, .01], undefined, [.165, .116, .154]);
  head.box([.277, .134, .102], [0, 1.274, -.088], look.hair, .039);
  for (const side of [-1, 1]) {
    head.box([.041, .094, .135], [side * .139, 1.287, -.021], look.hair, .018);
    head.box([.014, .048, .013], [side * .138, 1.264, .052], hairTint, .006, [0, 0, side * -.17]);
    head.ball([.026, .033, .024], [side * .157, 1.223, .019], look.skin);
    head.ball([.009, .015, .01], [side * .174, 1.225, .026], new Color(look.skin).multiplyScalar(.78).getStyle());
    head.ball([.024, .012, .007], [side * .087, 1.204, .139], new Color(look.skin).lerp(new Color(studioMaterialTokens.cheekBlush), .24).getStyle());
    head.box([.023, .031, .009], [side * .055, 1.243, .16], studioMaterialTokens.eyePupil, .006);
    head.box([.007, .009, .004], [side * .055 - .004, 1.251, .166], studioMaterialTokens.eyeGlint);
    head.box([.034, .01, .01], [side * .055, 1.274, .157], look.hair, .003, [0, 0, side * -.12]);
  }
  head.ball([.022, .025, .028], [0, 1.217, .169], look.skin);
  head.box([.025, .006, .007], [0, 1.178, .155], studioMaterialTokens.mouth);
  for (const side of [-1, 1]) head.box([.012, .005, .006], [side * .016, 1.181, .152], studioMaterialTokens.mouth, 0, [0, 0, side * .32]);
  head.box([.145, .052, .05], [-.055, 1.325, .133], look.hair, .019, [0, 0, -.16]);
  head.box([.097, .037, .049], [.062, 1.34, .131], hairTint, .015, [0, 0, -.23]);
  for (let lock = -2; lock <= 2; lock++) {
    head.box([.013, .069, .006], [lock * .043, 1.269, -.141 + Math.abs(lock) * .004], hairTint, .003, [0, 0, lock * .11]);
  }
  if (role !== 'cook' && look.style === 1) {
    head.box([.29, .102, .104], [0, 1.18, -.082], look.hair, .035);
    for (const side of [-1, 1]) head.box([.034, .125, .11], [side * .147, 1.2, -.02], look.hair, .016);
  } else if (role !== 'cook' && look.style === 2) {
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      head.ball([.059, .047, .052], [Math.sin(angle) * .1, 1.386 + i % 2 * .009, .011 + Math.cos(angle) * .079], look.hair);
    }
  } else if (role !== 'cook' && look.style === 3) {
    head.ball([.061, .062, .061], [0, 1.414, -.07], look.hair);
    head.cylinder(.039, .015, [0, 1.38, -.064], accent);
  }

  if (role === 'cook') {
    head.cylinder(.122, .069, [0, 1.401, .01], WHITE, undefined, .117, 12);
    head.cylinder(.122, .016, [0, 1.371, .01], studioMaterialTokens.chefHatRim, undefined, .12, 12);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      head.box([.006, .059, .006], [Math.sin(angle) * .119, 1.404, .01 + Math.cos(angle) * .119], studioMaterialTokens.chefHatPleat);
    }
    for (let i = 0; i < 5; i++) {
      const angle = i / 5 * Math.PI * 2;
      head.ball([.066, .047, .066], [Math.sin(angle) * .067, 1.449, .01 + Math.cos(angle) * .065], WHITE);
    }
    head.ball([.072, .05, .07], [0, 1.456, .01], WHITE);
    torso.box([.097, .028, .021], [0, 1.027, .142], accent, .006);
    torso.box([.029, .052, .017], [-.018, .998, .14], accent, .005, [0, 0, -.26]);
    torso.box([.029, .049, .017], [.021, 1.001, .14], accent, .005, [0, 0, .26]);
    for (const side of [-1, 1]) for (let row = 0; row < 3; row++) torso.ball([.009, .009, .006], [side * .058, .949 - row * .064, .14], studioMaterialTokens.chefButtons);
    torso.box([.039, .078, .009], [-.112, .916, .137], WHITE, .004);
    torso.box([.006, .06, .005], [-.108, .943, .145], accentDark);
    torso.box([.27, .236, .025], [0, .646, .142], accent, .012);
    torso.box([.307, .027, .255], [0, .766, .014], accent, .006);
    for (const side of [-1, 1]) torso.box([.007, .184, .005], [side * .106, .65, .157], accentLight);
    torso.box([.079, .085, .009], [.052, .665, .158], accentDark, .006);
    torso.box([.067, .067, .009], [.052, .67, .164], accent, .005);
    torso.box([.056, .151, .013], [-.093, .663, .161], WHITE, .006);
    for (let line = 0; line < 3; line++) torso.box([.055, .006, .004], [-.093, .606 + line * .018, .17], studioMaterialTokens.apronStripes);
    // Bow and split tails on the back are visible from the default kitchen approach.
    for (const side of [-1, 1]) {
      torso.box([.058, .034, .021], [side * .028, .767, -.116], accent, .008, [0, 0, side * .34]);
      torso.box([.024, .114, .014], [side * .025, .706, -.119], accent, .006, [0, 0, side * -.18]);
    }
    torso.ball([.018, .021, .015], [0, .766, -.133], accentLight);
  } else if (role === 'cashier') {
    torso.box([.304, .364, .032], [0, .823, -.113], accent, .014);
    torso.box([.009, .299, .005], [0, .831, -.135], accentLight);
    torso.box([.184, .023, .014], [0, .752, -.138], accentDark, .005);
    torso.box([.025, .029, .014], [0, .752, -.149], GOLD, .004);
    for (const side of [-1, 1]) {
      torso.box([.112, .344, .026], [side * .099, .847, .138], accent, .01);
      torso.box([.028, .2, .018], [side * .049, .932, .153], accentLight, .005, [0, 0, side * -.19]);
      torso.box([.029, .286, .176], [side * .163, .806, .007], accent, .006);
    }
    torso.box([.026, .165, .014], [0, .946, .139], studioMaterialTokens.cashierTie, .004);
    torso.box([.031, .033, .015], [0, 1.022, .147], studioMaterialTokens.cashierTieKnot, .004, [0, 0, Math.PI / 4]);
    torso.box([.073, .034, .009], [.096, .948, .157], GOLD, .005);
    torso.box([.045, .005, .003], [.1, .952, .163], studioMaterialTokens.nameBadgeText);
    torso.box([.029, .004, .003], [.093, .941, .163], studioMaterialTokens.nameBadgeText);
    torso.box([.069, .039, .01], [-.1, .803, .154], accentDark, .005);
    torso.box([.065, .006, .005], [-.1, .825, .161], accentLight);
  } else {
    torso.box([.222, .315, .026], [0, .858, .139], accent, .014);
    torso.box([.285, .212, .026], [0, .634, .14], accent, .01);
    torso.box([.311, .027, .257], [0, .741, .014], studioMaterialTokens.bartenderBelt, .006);
    for (const side of [-1, 1]) {
      torso.box([.03, .153, .015], [side * .073, 1.003, .133], studioMaterialTokens.apronStraps, .006, [0, 0, side * .13]);
      torso.ball([.008, .008, .006], [side * .067, .951, .155], GOLD);
      torso.box([.028, .336, .014], [side * .031, .894, -.118], studioMaterialTokens.apronStraps, .006, [0, 0, side * -.55]);
      torso.box([.007, .18, .005], [side * .117, .636, .159], accentLight);
      torso.box([.049, .027, .014], [side * .024, .741, -.122], accent, .006, [0, 0, side * .4]);
    }
    torso.box([.026, .105, .01], [.03, .682, -.125], studioMaterialTokens.apronStraps, .005, [0, 0, -.2]);
    torso.box([.026, .091, .01], [-.027, .689, -.125], studioMaterialTokens.apronStraps, .005, [0, 0, .14]);
    torso.box([.13, .083, .011], [0, .839, .156], accentLight, .006);
    torso.box([.112, .064, .012], [0, .84, .164], accent, .005);
    torso.box([.007, .064, .012], [0, .839, .172], studioMaterialTokens.apronStitch);
    torso.box([.053, .147, .013], [-.105, .654, .16], studioMaterialTokens.bartenderTowel, .005);
    for (let stripe = 0; stripe < 2; stripe++) torso.box([.052, .007, .004], [-.105, .594 + stripe * .019, .169], accentDark);
  }

  // Independent shoulder, elbow and wrist joints; hands stay attached to their tools.
  for (const [upper, lower, hand, side] of [[arm, forearm, tool, 1], [leftArm, leftForearm, leftTool, -1]] as const) {
    upper.ball([.059, .06, .06], [0, -.027, 0], coat);
    upper.cylinder(.052, .153, [0, -.104, 0], coat, undefined, .045, 10);
    upper.cylinder(.052, .036, [0, -.171, 0], role === 'cook' ? WHITE : studioMaterialTokens.sleeveCuff, undefined, .046, 10);
    upper.box([.006, .117, .006], [side * .05, -.098, -.015], seam);
    lower.ball([.035, .035, .035], [0, -.009, 0], look.skin);
    lower.cylinder(.034, STUDIO_STAFF_FOREARM - .026, [0, -.107, 0], look.skin, undefined, .027, 10);
    lower.cylinder(.029, .018, [0, -.204, 0], role === 'cashier' && side === -1 ? accentDark : look.skin, undefined, .028, 10);
    if (role === 'cashier' && side === -1) lower.box([.033, .024, .012], [0, -.201, .031], GOLD, .006);
    hand.ball([.035, .027, .044], [0, 0, .012], look.skin);
    hand.ball([.015, .021, .018], [-side * .029, .002, .013], look.skin);
    for (let finger = 0; finger < 3; finger++) hand.box([.006, .006, .02], [-.015 + finger * .014, .011, .044], new Color(look.skin).multiplyScalar(.83).getStyle(), .002);
  }
  if (role === 'cook') {
    tool.segment([.006, .014, -.016], [.006, .014, .079], .012, studioMaterialTokens.utensilHandle, .01);
    tool.segment([.006, .014, .077], [.006, .016, .153], .006, STEEL);
    tool.ball([.026, .008, .035], [.006, .018, .174], studioMaterialTokens.spoonMetal);
    tool.ball([.019, .004, .026], [.006, .025, .174], studioMaterialTokens.spoonReflection);
  } else if (role === 'cashier') {
    tool.box([.013, .018, .038], [-.013, .002, .062], look.skin, .005);
  } else {
    tool.cylinder(.034, .109, [0, .046, .017], STEEL, undefined, .029, 12);
    tool.cylinder(.036, .013, [0, .098, .017], studioMaterialTokens.shakerLid, undefined, .036, 12);
    tool.cylinder(.021, .033, [0, .119, .017], studioMaterialTokens.shakerNeck, undefined, .033, 10);
    tool.cylinder(.022, .012, [0, .141, .017], studioMaterialTokens.shakerSpout, undefined, .022, 10);
    tool.cylinder(.029, .009, [0, -.009, .017], studioMaterialTokens.shakerBase, undefined, .029, 10);
    tool.box([.009, .081, .003], [-.017, .047, .049], studioMaterialTokens.shakerSpout);
    // A jigger remains in the other hand through mixing and pouring.
    leftTool.cylinder(.027, .049, [0, .042, .017], studioMaterialTokens.jiggerBody, undefined, .013, 10);
    leftTool.cylinder(.026, .008, [0, .067, .017], studioMaterialTokens.jiggerRim, undefined, .027, 10);
    leftTool.cylinder(.021, .003, [0, .072, .017], studioMaterialTokens.jiggerInterior, undefined, .021, 10);
    leftTool.cylinder(.013, .04, [0, -.003, .017], studioMaterialTokens.jiggerBase, undefined, .025, 10);
  }
  const model: StudioStaffGeometry = {
    body: body.finish(), torso: torso.finish(torsoPivot), head: head.finish(headPivot),
    arm: arm.finish(), leftArm: leftArm.finish(), forearm: forearm.finish(), leftForearm: leftForearm.finish(),
    tool: tool.finish(), leftTool: leftTool.finish(), pivot, leftPivot, torsoPivot, headPivot, rightRest, leftRest, bounds: new Box3(),
  };
  model.head.scale(1.12, 1, 1.06); model.head.computeBoundingBox(); model.head.computeBoundingSphere();
  // Conservative animation envelope used by frustum suspension; it includes wrists/tools.
  model.bounds.set(new Vector3(-.36, 0, -.26), new Vector3(.36, 1.58, .66));
  return model;
}

const stage = (phase: number, from: number, to: number) => {
  if (phase <= from || phase >= to) return 0;
  return Math.sin((phase - from) / (to - from) * Math.PI) ** 2;
};

/** Choreographed actions, not one repeating pendulum. Every channel returns smoothly to rest. */
export function studioStaffWorkPose(role: StudioStaffRole, progress: number) {
  const phase = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  const work = stage(phase, 0, 1), wave = Math.sin(phase * Math.PI * 14);
  const pose = {
    rightX: 0, rightY: 0, rightZ: 0, leftX: 0, leftY: 0, leftZ: 0,
    rightWristX: 0, rightWristY: 0, rightWristZ: 0, leftWristX: 0, leftWristY: 0, leftWristZ: 0,
    bodyX: 0, bodyY: 0, bodyZ: 0, bodyShiftX: 0, bodyBob: 0,
    headX: 0, headY: 0, headZ: 0,
  };
  if (role === 'cook') {
    const prep = stage(phase, 0, .29), stir = stage(phase, .22, .76), check = stage(phase, .71, 1);
    pose.rightX = stir * Math.sin(phase * Math.PI * 10) * .029 - check * .045;
    pose.rightY = prep * (.035 + wave * .027) + stir * .009 + check * .076;
    pose.rightZ = stir * Math.cos(phase * Math.PI * 10) * .023 - check * .038;
    pose.leftY = prep * .01 + check * .028;
    pose.leftX = -prep * .012 + stir * .012;
    pose.rightWristX = prep * wave * .17 + stir * .14 - check * .28;
    pose.rightWristY = stir * Math.sin(phase * Math.PI * 10) * .23;
    pose.rightWristZ = stir * Math.cos(phase * Math.PI * 10) * .12;
    pose.bodyX = work * .018;
    pose.bodyY = prep * -.035 + stir * .04 - check * .045;
    pose.bodyZ = stir * Math.sin(phase * Math.PI * 2) * .025;
    pose.bodyShiftX = prep * -.009 + stir * .011;
    pose.headX = prep * .10 + stir * .07 - check * .045;
    pose.headY = prep * -.10 + check * -.18;
  } else if (role === 'cashier') {
    const typing = stage(phase, 0, .54), screen = stage(phase, .43, .76), attend = stage(phase, .71, 1);
    pose.rightY = typing * (.02 + wave * .018) + screen * .105;
    pose.leftY = typing * (.02 - wave * .018) + attend * .023;
    pose.rightX = typing * .007 * wave - screen * .07;
    pose.rightZ = screen * .027 - attend * .024;
    pose.rightWristX = typing * wave * .13 - screen * .30;
    pose.leftWristX = -typing * wave * .13;
    pose.bodyX = typing * .018 + screen * .025;
    pose.bodyY = screen * -.05 + attend * .07;
    pose.bodyShiftX = screen * -.007;
    pose.headX = typing * .095 - screen * .05 + attend * Math.sin(phase * Math.PI * 8) * .045;
    pose.headY = screen * -.045 + attend * .29;
    pose.headZ = attend * -.035;
  } else {
    const mix = stage(phase, 0, .57), pour = stage(phase, .51, .98);
    pose.rightX = mix * wave * .035 - pour * .087;
    pose.rightY = mix * (.083 + Math.cos(phase * Math.PI * 14) * .023) + pour * .146;
    pose.rightZ = -mix * .027 - pour * .019;
    pose.leftX = -pour * .017;
    pose.leftY = mix * .018 + pour * .012;
    pose.leftZ = -pour * .018;
    pose.rightWristX = mix * (wave * .25 + .15);
    pose.rightWristZ = mix * -.14 + pour * .91;
    pose.leftWristZ = -pour * .045;
    pose.bodyX = work * .012;
    pose.bodyY = mix * Math.sin(phase * Math.PI * 2) * .045 - pour * .055;
    pose.bodyZ = mix * wave * .021;
    pose.bodyShiftX = mix * wave * .007 - pour * .009;
    pose.headX = pour * .09;
    pose.headY = mix * -.04 - pour * .11;
    pose.headZ = mix * wave * .032;
  }
  pose.bodyBob = work * .0035 * Math.sin(phase * Math.PI * 4);
  return pose;
}

/** Shared scratch vectors avoid allocating bones or geometries on the animation clock. */
const boneDown = new Vector3(0, -1, 0), shoulderPoint = new Vector3(), wristPoint = new Vector3();
const boneDirection = new Vector3(), elbowPoint = new Vector3(), elbowPole = new Vector3();
const upperRotation = new Quaternion(), lowerRotation = new Quaternion(), handRotation = new Quaternion();
const wristEulerCarrier = new Group();
function poseArm(shoulder: Vec, target: Vec, offsets: Vec, side: number, upper: Group, lower: Group, hand: Group, wrist: Vec) {
  shoulderPoint.set(...shoulder); wristPoint.set(target[0] + offsets[0], target[1] + offsets[1], target[2] + offsets[2]);
  boneDirection.copy(wristPoint).sub(shoulderPoint);
  const reach = Math.min(STUDIO_STAFF_UPPER_ARM + STUDIO_STAFF_FOREARM - .001, Math.max(.08, boneDirection.length()));
  boneDirection.normalize(); wristPoint.copy(shoulderPoint).addScaledVector(boneDirection, reach);
  // The elbow bends down and slightly out, keeping the upper arm against the sleeve.
  elbowPole.set(side * .32, -1, -.10).addScaledVector(boneDirection, -elbowPole.dot(boneDirection)).normalize();
  const along = (STUDIO_STAFF_UPPER_ARM ** 2 - STUDIO_STAFF_FOREARM ** 2 + reach ** 2) / (2 * reach);
  const out = Math.sqrt(Math.max(0, STUDIO_STAFF_UPPER_ARM ** 2 - along ** 2));
  elbowPoint.copy(shoulderPoint).addScaledVector(boneDirection, along).addScaledVector(elbowPole, out);
  upperRotation.setFromUnitVectors(boneDown, boneDirection.copy(elbowPoint).sub(shoulderPoint).normalize());
  lowerRotation.setFromUnitVectors(boneDown, boneDirection.copy(wristPoint).sub(elbowPoint).normalize());
  upper.quaternion.copy(upperRotation);
  lower.quaternion.copy(upperRotation).invert().multiply(lowerRotation);
  wristEulerCarrier.rotation.set(...wrist);
  handRotation.copy(lowerRotation).invert().multiply(wristEulerCarrier.quaternion);
  hand.quaternion.copy(handRotation);
}

/** Identical rig/pose function is used by the app, bounds tests and native-model previews. */
export function applyStudioStaffPose(model: StudioStaffGeometry, rig: StudioStaffRig, role: StudioStaffRole, progress: number) {
  const pose = studioStaffWorkPose(role, progress);
  rig.torso.position.set(model.torsoPivot[0] + pose.bodyShiftX, model.torsoPivot[1] + pose.bodyBob, model.torsoPivot[2]);
  rig.torso.rotation.set(pose.bodyX, pose.bodyY, pose.bodyZ);
  rig.head.rotation.set(pose.headX, pose.headY, pose.headZ);
  poseArm(model.pivot, model.rightRest, [pose.rightX, pose.rightY, pose.rightZ], 1, rig.right, rig.rightForearm, rig.rightHand, [pose.rightWristX, pose.rightWristY, pose.rightWristZ]);
  poseArm(model.leftPivot, model.leftRest, [pose.leftX, pose.leftY, pose.leftZ], -1, rig.left, rig.leftForearm, rig.leftHand, [pose.leftWristX, pose.leftWristY, pose.leftWristZ]);
}

/** Nine static meshes and an eight-joint hierarchy; no skinning, textures or imported rig. */
export function createStudioStaffRig(model: StudioStaffGeometry, material: Material): StudioStaffRig {
  const root = new Group(), torso = new Group(), head = new Group(), right = new Group(), left = new Group();
  const rightForearm = new Group(), leftForearm = new Group(), rightHand = new Group(), leftHand = new Group();
  const rig = { root, torso, head, right, left, rightForearm, leftForearm, rightHand, leftHand };
  torso.position.set(...model.torsoPivot);
  const local = (group: Group, at: Vec) => group.position.set(at[0] - model.torsoPivot[0], at[1] - model.torsoPivot[1], at[2] - model.torsoPivot[2]);
  local(head, model.headPivot); local(right, model.pivot); local(left, model.leftPivot);
  rightForearm.position.y = leftForearm.position.y = -STUDIO_STAFF_UPPER_ARM;
  rightHand.position.y = leftHand.position.y = -STUDIO_STAFF_FOREARM;
  root.add(torso); torso.add(head, right, left); right.add(rightForearm); left.add(leftForearm);
  rightForearm.add(rightHand); leftForearm.add(leftHand);
  for (const [parent, part, shadow] of [[root, 'body', true], [torso, 'torso', true], [head, 'head', true], [right, 'arm', false], [left, 'leftArm', false], [rightForearm, 'forearm', false], [leftForearm, 'leftForearm', false], [rightHand, 'tool', false], [leftHand, 'leftTool', false]] as const) {
    const mesh = new Mesh(model[part], material); mesh.castShadow = shadow; mesh.receiveShadow = true;
    mesh.name = `staff-${part}`; parent.add(mesh);
  }
  return rig;
}

export const STUDIO_STAFF_CYCLE_MS = 6800;
export const STUDIO_STAFF_WORK_MS = 5500;
export const STUDIO_STAFF_FPS = 12;
