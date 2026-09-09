import studioMaterialTokens from './studio-materials/salon-staff-model.json';
import { readStudioStaffAppearance, STUDIO_STAFF_POSITION_LIMIT, type StudioAppearance } from './salon-studio-model';
export { STUDIO_STAFF_POSITION_LIMIT } from './salon-studio-model';

export type StudioStaffRole = 'cook' | 'cashier' | 'bartender';
export type StudioStaffSettings = {
  visible: boolean;
  uniform: string;
  side: 'auto' | 'front' | 'back';
  /** Horizontal offset in meters, relative to the owning piece. */
  offset: number;
  animated: boolean;
  placement: 'auto' | 'custom';
  /** Local meters. Used only in custom placement. */
  x: number;
  z: number;
  /** Clockwise degrees, matching furniture rotation in the editor. */
  rotation: number;
};
export type StudioStaffAnchor = { position: [number, number, number]; rotation: number };
export type StudioStaffPoint = { x: number; z: number };
export type StudioStaffStationTransform = { x: number; y: number; rotation: number };
export type StudioStaffCustomPlacement = StudioStaffPoint & { placement: 'custom'; rotation: number };
export type StudioStaffSide = 'front' | 'back' | 'left' | 'right';

const UNIFORMS: Record<StudioStaffRole, string> = {
  cook: studioMaterialTokens.uniformsCook, bartender: studioMaterialTokens.uniformsBartender, cashier: studioMaterialTokens.uniformsCashier,
};

const dimension = (value: number) => Number.isFinite(value) ? Math.min(50, Math.max(.1, value)) : .1;
const coordinate = (value: number) => Number.isFinite(value) ? value : 0;
const localLimit = (value: number) => Math.max(-STUDIO_STAFF_POSITION_LIMIT, Math.min(STUDIO_STAFF_POSITION_LIMIT, coordinate(value)));
const degrees = (value: number) => ((coordinate(value) % 360) + 360) % 360;

// Main working area as a fraction of each model's centred width. Keep these
// aligned with the pan, chopping board, basin and coffee machine, rather than
// sending every employee to an empty spot in the middle of the counter.
const WORK_AREA_X: Record<string, number> = {
  'kitchen-industrial': -.59 / 3.2,
  'kitchen-bistro': -.42 / 2.8,
  'kitchen-pizzeria': -.63 / 2.7,
  'kitchen-sushi': -.49 / 2.9,
  'kitchen-grill': -.18 / 2.25,
  'sink-station': -.586 / 1.82,
  'prep-station': -.29 / 1.65,
  'bar-cafe': -.48 / 3.05,
  'bar-cocktail': .26 / 3.2,
};

/** Eligibility is independent from visibility so excluded defaults can be enabled. */
export function studioStaffRole(appearance: StudioAppearance): StudioStaffRole | null {
  switch (appearance.kind) {
    case 'kitchen': return 'cook';
    case 'cashier': return 'cashier';
    case 'bar': return 'bartender';
    default: return null;
  }
}

/** Derived illustration defaults, with no dependency on employees or orders. */
export function studioStaffSettings(appearance: StudioAppearance): StudioStaffSettings {
  const role = studioStaffRole(appearance);
  const preferences = readStudioStaffAppearance(appearance.staff) ?? {};
  const automatic = appearance.variant !== 'fridge-display' && appearance.variant !== 'cashier-selfservice';
  return {
    visible: !!role && (preferences.visible ?? automatic),
    uniform: preferences.uniform ?? UNIFORMS[role ?? 'bartender'],
    side: preferences.side ?? 'auto', offset: preferences.offset ?? 0,
    animated: preferences.animated ?? true,
    placement: preferences.placement ?? 'auto',
    x: preferences.x ?? 0, z: preferences.z ?? 0, rotation: preferences.rotation ?? 0,
  };
}

/**
 * Local pose, before the furniture's world translation/rotation. Kitchen and
 * bar shelving occupies the back edge, so their figures stand at +Z facing the
 * worktop. Cashiers stand behind the counter. Only placement uses dimensions:
 * the avatar retains its human size when the furniture is resized.
 */
export function studioStaffAnchor(appearance: StudioAppearance, widthMeters: number, depthMeters: number): StudioStaffAnchor {
  const settings = studioStaffSettings(appearance);
  const preferences = readStudioStaffAppearance(appearance.staff) ?? {};
  const width = dimension(widthMeters), depth = dimension(depthMeters);
  const side = settings.side === 'auto' ? studioStaffRole(appearance) === 'cashier' ? 'back' : 'front' : settings.side;
  const horizontalLimit = Math.max(0, width / 2 - .25);
  // Explicit old offsets, including zero, retain their saved meaning.
  const workX = appearance.assetId ? 0 : (WORK_AREA_X[appearance.variant ?? ''] ?? (appearance.kind === 'kitchen' ? -.17 : 0)) * width;
  const x = Math.max(-horizontalLimit, Math.min(horizontalLimit, preferences.offset ?? workX));
  const z = (depth / 2 + .30) * (side === 'front' ? 1 : -1);
  if (settings.placement === 'custom') return {
    // An incomplete imported custom setting falls back to a usable work pose,
    // not the centre of a solid cabinet. Coordinates never scale with furniture.
    position: [localLimit(preferences.x ?? x), 0, localLimit(preferences.z ?? z)],
    rotation: preferences.rotation === undefined ? side === 'front' ? Math.PI : 0 : preferences.rotation === 0 ? 0 : -preferences.rotation * Math.PI / 180,
  };
  return { position: [x, 0, z], rotation: side === 'front' ? Math.PI : 0 };
}

/** Enter free placement without visually moving or turning the employee. */
export function studioStaffCustomPlacement(appearance: StudioAppearance, widthMeters: number, depthMeters: number): StudioStaffCustomPlacement {
  const anchor = studioStaffAnchor(appearance, widthMeters, depthMeters);
  return { placement: 'custom', x: localLimit(anchor.position[0]), z: localLimit(anchor.position[2]), rotation: degrees(-anchor.rotation * 180 / Math.PI) };
}

/** Four quick positions face inward; subsequent dragging and turning are free. */
export function studioStaffSidePlacement(appearance: StudioAppearance, widthMeters: number, depthMeters: number, side: StudioStaffSide): StudioStaffCustomPlacement {
  const width = dimension(widthMeters), depth = dimension(depthMeters);
  if (side === 'left' || side === 'right') return {
    placement: 'custom', x: localLimit((width / 2 + .30) * (side === 'left' ? -1 : 1)), z: 0,
    rotation: side === 'left' ? 270 : 90,
  };
  return studioStaffCustomPlacement({ ...appearance, staff: { ...appearance.staff, placement: 'auto', side } }, width, depth);
}

/** The station stores centimetres and clockwise degrees; points use metres. */
export function studioStaffLocalToWorld(station: StudioStaffStationTransform, local: StudioStaffPoint): StudioStaffPoint {
  const angle = degrees(station.rotation) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const x = coordinate(local.x), z = coordinate(local.z);
  return { x: coordinate(station.x) / 100 + x * cos - z * sin, z: coordinate(station.y) / 100 + x * sin + z * cos };
}

/** Inverse of the station transform, bounded for safe independent staff drag. */
export function studioStaffWorldToLocal(station: StudioStaffStationTransform, world: StudioStaffPoint): StudioStaffPoint {
  const angle = degrees(station.rotation) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const x = coordinate(world.x) - coordinate(station.x) / 100, z = coordinate(world.z) - coordinate(station.y) / 100;
  return { x: localLimit(x * cos + z * sin), z: localLimit(-x * sin + z * cos) };
}
