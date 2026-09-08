import studioMaterialTokens from './studio-materials/model.json';
import { studioT } from '../../i18n/studio-copy';
import type { FloorMap, FloorMapLayoutObjectInput, RestaurantTable, SaveFloorMapLayoutInput } from '../../lib/api';
import { normalizeFloorObjectType } from './floor-object-types';

export type StudioMaterial = 'walnut' | 'oak' | 'marble' | 'concrete' | 'metal';
export type StudioKind = 'table' | 'chair' | 'plant' | 'bar' | 'cashier' | 'kitchen' | 'sofa' | 'wall' | 'door' | 'decoration' | 'window' | 'divider' | 'area' | 'stairs' | 'planter' | 'pendant' | 'art' | 'stanchion' | 'rug';
export const STUDIO_STAFF_POSITION_LIMIT = 50;
export type StudioStaffPreferences = {
  visible?: boolean; uniform?: string; side?: 'auto' | 'front' | 'back'; offset?: number; animated?: boolean;
  /** Local meters and clockwise degrees; optional for older floor layouts. */
  placement?: 'auto' | 'custom'; x?: number; z?: number; rotation?: number;
};
export type StudioAppearance = {
  kind: StudioKind; material: StudioMaterial; color: string; accent: string;
  height: number; seats: number; shape: 'round' | 'square' | 'rect'; roomId: string;
  assetId?: string;
  variant?: string; text?: string; elevation?: number;
  staff?: StudioStaffPreferences;
};
export type StudioObject = FloorMapLayoutObjectInput & {
  id: string; rotation: number; zIndex: number; locked: boolean;
  metadata: Record<string, unknown>; appearance: StudioAppearance;
};
export type StudioRoom = { id: string; name: string; width: number; depth: number; floor: StudioMaterial; wallColor: string; boundary: boolean };
export type StudioDocument = { schema: 1; baseVersion: number; mapId: string; objects: StudioObject[]; rooms: StudioRoom[]; brightness: number; brand: string; signSubtitle?: string; signStyle?: 'brass' | 'lightbox' | 'minimal'; signVisible?: boolean; data: Record<string, unknown> };
export type CatalogEntry = { id: string; name: string; category: 'furniture' | 'structure' | 'decoration' | 'kitchen' | 'service' | 'lighting'; kind: StudioKind; type: string; width: number; depth: number; height?: number; shape?: StudioAppearance['shape']; seats?: number; material?: StudioMaterial; variant?: string; elevation?: number; color?: string; accent?: string };

export const MATERIALS: { id: StudioMaterial; name: string; color: string }[] = [
  { id: 'walnut', get name() { return studioT('model.material.walnut'); }, color: studioMaterialTokens.walnutColor }, { id: 'oak', get name() { return studioT('model.material.oak'); }, color: studioMaterialTokens.oakColor },
  { id: 'marble', get name() { return studioT('model.material.marble'); }, color: studioMaterialTokens.marbleColor }, { id: 'concrete', get name() { return studioT('model.material.concrete'); }, color: studioMaterialTokens.concreteColor }, { id: 'metal', get name() { return studioT('model.material.metal'); }, color: studioMaterialTokens.metalColor },
];
export const UPHOLSTERY = [studioMaterialTokens.upholstery, studioMaterialTokens.upholstery2, studioMaterialTokens.upholstery3, studioMaterialTokens.upholstery4, studioMaterialTokens.upholstery5, studioMaterialTokens.upholstery6];
export const CATALOG: CatalogEntry[] = [
  { id: 'round', get name() { return studioT('model.catalog.round'); }, category: 'furniture', kind: 'table', type: 'table', width: 110, depth: 110, shape: 'round', seats: 4, height: .76 },
  { id: 'square', get name() { return studioT('model.catalog.square'); }, category: 'furniture', kind: 'table', type: 'table', width: 105, depth: 105, shape: 'square', seats: 4, height: .76 },
  { id: 'long', get name() { return studioT('model.catalog.long'); }, category: 'furniture', kind: 'table', type: 'table', width: 200, depth: 90, shape: 'rect', seats: 6, height: .76 },
  { id: 'chair', get name() { return studioT('model.catalog.chair'); }, category: 'furniture', kind: 'chair', type: 'decoration', width: 50, depth: 55 },
  { id: 'sofa', get name() { return studioT('model.catalog.sofa'); }, category: 'furniture', kind: 'sofa', type: 'sofa', width: 230, depth: 85 },
  { id: 'bar', get name() { return studioT('model.catalog.bar'); }, category: 'service', kind: 'bar', type: 'bar', width: 330, depth: 80 },
  { id: 'cashier', get name() { return studioT('model.catalog.cashier'); }, category: 'service', kind: 'cashier', type: 'cashier', width: 130, depth: 80 },
  { id: 'kitchen', get name() { return studioT('model.catalog.kitchen'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 320, depth: 95, material: 'metal' },
  { id: 'wall', get name() { return studioT('model.catalog.wall'); }, category: 'structure', kind: 'wall', type: 'wall', width: 300, depth: 16, height: 2.2 },
  { id: 'door', get name() { return studioT('model.catalog.door'); }, category: 'structure', kind: 'door', type: 'door', width: 100, depth: 18, height: 2.2 },
  { id: 'window', get name() { return studioT('model.catalog.window'); }, category: 'structure', kind: 'window', type: 'window', width: 180, depth: 15, height: 1.6 },
  { id: 'divider', get name() { return studioT('model.catalog.divider'); }, category: 'structure', kind: 'divider', type: 'divider', width: 180, depth: 20, height: 1.3 },
  { id: 'area', get name() { return studioT('model.catalog.area'); }, category: 'structure', kind: 'area', type: 'area', width: 300, depth: 300, material: 'marble' },
  { id: 'stairs', get name() { return studioT('model.catalog.stairs'); }, category: 'structure', kind: 'stairs', type: 'decoration', width: 150, depth: 220 },
  { id: 'plant', get name() { return studioT('model.catalog.plant'); }, category: 'decoration', kind: 'plant', type: 'plant', width: 60, depth: 60, height: 1.5 },
  { id: 'decor', get name() { return studioT('model.catalog.decor'); }, category: 'decoration', kind: 'decoration', type: 'decoration', width: 90, depth: 40, height: 1.6 },
  { id: 'planter', get name() { return studioT('model.catalog.planter'); }, category: 'decoration', kind: 'planter', type: 'decoration', width: 200, depth: 42, height: 1.1, material: 'concrete' },
  { id: 'pendant', get name() { return studioT('model.catalog.pendant'); }, category: 'lighting', kind: 'pendant', type: 'decoration', width: 48, depth: 48, height: 2.65, material: 'metal' },
  { id: 'art', get name() { return studioT('model.catalog.art'); }, category: 'decoration', kind: 'art', type: 'decoration', width: 62, depth: 7, height: 2.15 },
  { id: 'stanchion', get name() { return studioT('model.catalog.stanchion'); }, category: 'structure', kind: 'stanchion', type: 'decoration', width: 160, depth: 32, height: .95, material: 'metal' },
  { id: 'rug', get name() { return studioT('model.catalog.rug'); }, category: 'decoration', kind: 'rug', type: 'decoration', width: 180, depth: 100, height: .04 },
  { id: 'chair-bistro', variant: 'chair-bistro', get name() { return studioT('model.catalog.chair-bistro'); }, category: 'furniture', kind: 'chair', type: 'decoration', width: 52, depth: 56, height: .9, material: 'oak', color: studioMaterialTokens.chairBistroColor, accent: studioMaterialTokens.chairBistroAccent },
  { id: 'chair-velvet', variant: 'chair-velvet', get name() { return studioT('model.catalog.chair-velvet'); }, category: 'furniture', kind: 'chair', type: 'decoration', width: 58, depth: 62, height: .93, color: studioMaterialTokens.chairVelvetColor, accent: studioMaterialTokens.chairVelvetAccent },
  { id: 'chair-industrial', variant: 'chair-industrial', get name() { return studioT('model.catalog.chair-industrial'); }, category: 'furniture', kind: 'chair', type: 'decoration', width: 50, depth: 55, height: .88, material: 'metal', color: studioMaterialTokens.chairIndustrialColor, accent: studioMaterialTokens.chairIndustrialAccent },
  { id: 'chair-terrace', variant: 'chair-terrace', get name() { return studioT('model.catalog.chair-terrace'); }, category: 'furniture', kind: 'chair', type: 'decoration', width: 58, depth: 62, height: .9, material: 'oak', color: studioMaterialTokens.chairTerraceColor, accent: studioMaterialTokens.chairBistroAccent },
  { id: 'stool-bar', variant: 'stool-bar', get name() { return studioT('model.catalog.stool-bar'); }, category: 'furniture', kind: 'chair', type: 'decoration', width: 48, depth: 50, height: 1.1, color: studioMaterialTokens.stoolBarColor, accent: studioMaterialTokens.stoolBarAccent },
  { id: 'bench-booth', variant: 'bench-booth', get name() { return studioT('model.catalog.bench-booth'); }, category: 'furniture', kind: 'sofa', type: 'sofa', width: 220, depth: 74, height: 1.18, color: studioMaterialTokens.benchBoothColor, accent: studioMaterialTokens.benchBoothAccent },
  { id: 'sofa-lounge', variant: 'sofa-lounge', get name() { return studioT('model.catalog.sofa-lounge'); }, category: 'furniture', kind: 'sofa', type: 'sofa', width: 240, depth: 95, height: .86, color: studioMaterialTokens.sofaLoungeColor, accent: studioMaterialTokens.sofaLoungeAccent },
  { id: 'table-bistro', variant: 'table-bistro', get name() { return studioT('model.catalog.table-bistro'); }, category: 'furniture', kind: 'table', type: 'table', width: 115, depth: 115, height: .76, shape: 'round', seats: 4, material: 'oak' },
  { id: 'table-marble', variant: 'table-marble', get name() { return studioT('model.catalog.table-marble'); }, category: 'furniture', kind: 'table', type: 'table', width: 110, depth: 110, height: .76, shape: 'round', seats: 4, material: 'marble' },
  { id: 'table-banquet', variant: 'table-banquet', get name() { return studioT('model.catalog.table-banquet'); }, category: 'furniture', kind: 'table', type: 'table', width: 240, depth: 105, height: .76, shape: 'rect', seats: 8 },
  { id: 'table-terrace', variant: 'table-terrace', get name() { return studioT('model.catalog.table-terrace'); }, category: 'furniture', kind: 'table', type: 'table', width: 105, depth: 105, height: .76, shape: 'square', seats: 4, material: 'oak' },
  { id: 'kitchen-industrial', variant: 'kitchen-industrial', get name() { return studioT('model.catalog.kitchen-industrial'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 420, depth: 110, height: 2.25, material: 'metal' },
  { id: 'kitchen-bistro', variant: 'kitchen-bistro', get name() { return studioT('model.catalog.kitchen-bistro'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 360, depth: 105, height: 2.18, material: 'marble' },
  { id: 'kitchen-pizzeria', variant: 'kitchen-pizzeria', get name() { return studioT('model.catalog.kitchen-pizzeria'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 340, depth: 130, height: 1.82, material: 'oak' },
  { id: 'kitchen-sushi', variant: 'kitchen-sushi', get name() { return studioT('model.catalog.kitchen-sushi'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 340, depth: 100, height: 1.48 },
  { id: 'kitchen-grill', variant: 'kitchen-grill', get name() { return studioT('model.catalog.kitchen-grill'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 280, depth: 105, height: 2.25, material: 'metal' },
  { id: 'sink-station', variant: 'sink-station', get name() { return studioT('model.catalog.sink-station'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 180, depth: 78, height: 1.28, material: 'metal' },
  { id: 'fridge-display', variant: 'fridge-display', get name() { return studioT('model.catalog.fridge-display'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 110, depth: 78, height: 2.05, material: 'metal' },
  { id: 'prep-station', variant: 'prep-station', get name() { return studioT('model.catalog.prep-station'); }, category: 'kitchen', kind: 'kitchen', type: 'kitchen', width: 200, depth: 85, height: 1.12, material: 'metal' },
  { id: 'cashier-classic', variant: 'cashier-classic', get name() { return studioT('model.catalog.cashier-classic'); }, category: 'service', kind: 'cashier', type: 'cashier', width: 160, depth: 85, height: 1.42 },
  { id: 'cashier-compact', variant: 'cashier-compact', get name() { return studioT('model.catalog.cashier-compact'); }, category: 'service', kind: 'cashier', type: 'cashier', width: 95, depth: 72, height: 1.38 },
  { id: 'cashier-host', variant: 'cashier-host', get name() { return studioT('model.catalog.cashier-host'); }, category: 'service', kind: 'cashier', type: 'cashier', width: 115, depth: 68, height: 1.28, material: 'oak' },
  { id: 'cashier-selfservice', variant: 'cashier-selfservice', get name() { return studioT('model.catalog.cashier-selfservice'); }, category: 'service', kind: 'cashier', type: 'cashier', width: 58, depth: 52, height: 1.72, material: 'metal' },
  { id: 'bar-cafe', variant: 'bar-cafe', get name() { return studioT('model.catalog.bar-cafe'); }, category: 'service', kind: 'bar', type: 'bar', width: 340, depth: 95, height: 2.16, material: 'oak' },
  { id: 'bar-cocktail', variant: 'bar-cocktail', get name() { return studioT('model.catalog.bar-cocktail'); }, category: 'service', kind: 'bar', type: 'bar', width: 420, depth: 100, height: 2.18 },
  { id: 'door-wood', variant: 'door-wood', get name() { return studioT('model.catalog.door-wood'); }, category: 'structure', kind: 'door', type: 'door', width: 100, depth: 22, height: 2.3 },
  { id: 'door-glass', variant: 'door-glass', get name() { return studioT('model.catalog.door-glass'); }, category: 'structure', kind: 'door', type: 'door', width: 110, depth: 20, height: 2.3, material: 'metal' },
  { id: 'door-double', variant: 'door-double', get name() { return studioT('model.catalog.door-double'); }, category: 'structure', kind: 'door', type: 'door', width: 180, depth: 24, height: 2.3 },
  { id: 'door-arch', variant: 'door-arch', get name() { return studioT('model.catalog.door-arch'); }, category: 'structure', kind: 'door', type: 'door', width: 150, depth: 28, height: 2.5, material: 'marble' },
  { id: 'window-arch', variant: 'window-arch', get name() { return studioT('model.catalog.window-arch'); }, category: 'structure', kind: 'window', type: 'window', width: 150, depth: 20, height: 2.3 },
  { id: 'divider-fluted', variant: 'divider-fluted', get name() { return studioT('model.catalog.divider-fluted'); }, category: 'structure', kind: 'divider', type: 'divider', width: 200, depth: 22, height: 1.6, material: 'oak' },
  { id: 'sign-wall', variant: 'sign-wall', get name() { return studioT('model.catalog.sign-wall'); }, category: 'decoration', kind: 'art', type: 'decoration', width: 220, depth: 15, height: .65, elevation: 1.3 },
  { id: 'plant-olive', variant: 'plant-olive', get name() { return studioT('model.catalog.plant-olive'); }, category: 'decoration', kind: 'plant', type: 'plant', width: 95, depth: 95, height: 2, color: studioMaterialTokens.plantOliveColor, accent: studioMaterialTokens.plantOliveAccent },
  { id: 'plant-palm', variant: 'plant-palm', get name() { return studioT('model.catalog.plant-palm'); }, category: 'decoration', kind: 'plant', type: 'plant', width: 120, depth: 120, height: 2.3, color: studioMaterialTokens.plantPalmColor, accent: studioMaterialTokens.plantPalmAccent },
  { id: 'planter-floral', variant: 'planter-floral', get name() { return studioT('model.catalog.planter-floral'); }, category: 'decoration', kind: 'planter', type: 'decoration', width: 200, depth: 55, height: 1.1, color: studioMaterialTokens.planterFloralColor, accent: studioMaterialTokens.planterFloralAccent },
  { id: 'pendant-globe', variant: 'pendant-globe', get name() { return studioT('model.catalog.pendant-globe'); }, category: 'lighting', kind: 'pendant', type: 'decoration', width: 45, depth: 45, height: 2.65, material: 'metal', color: studioMaterialTokens.pendantGlobeColor, accent: studioMaterialTokens.pendantGlobeAccent },
  { id: 'pendant-rattan', variant: 'pendant-rattan', get name() { return studioT('model.catalog.pendant-rattan'); }, category: 'lighting', kind: 'pendant', type: 'decoration', width: 65, depth: 65, height: 2.65, material: 'oak', color: studioMaterialTokens.pendantRattanColor, accent: studioMaterialTokens.pendantRattanAccent },
  { id: 'floor-lamp', variant: 'floor-lamp', get name() { return studioT('model.catalog.floor-lamp'); }, category: 'lighting', kind: 'decoration', type: 'decoration', width: 55, depth: 55, height: 1.8, material: 'metal', color: studioMaterialTokens.floorLampColor, accent: studioMaterialTokens.floorLampAccent },
  { id: 'chandelier-brass', variant: 'chandelier-brass', get name() { return studioT('model.catalog.chandelier-brass'); }, category: 'lighting', kind: 'pendant', type: 'decoration', width: 130, depth: 130, height: 2.75, material: 'metal', color: studioMaterialTokens.chandelierBrassColor, accent: studioMaterialTokens.chandelierBrassAccent },
  { id: 'trolley-service', variant: 'trolley-service', get name() { return studioT('model.catalog.trolley-service'); }, category: 'service', kind: 'decoration', type: 'decoration', width: 85, depth: 55, height: 1 },
  { id: 'menu-board', variant: 'menu-board', get name() { return studioT('model.catalog.menu-board'); }, category: 'service', kind: 'decoration', type: 'decoration', width: 65, depth: 55, height: 1.25, material: 'oak' },
  { id: 'shelf-wine', variant: 'shelf-wine', get name() { return studioT('model.catalog.shelf-wine'); }, category: 'decoration', kind: 'decoration', type: 'decoration', width: 150, depth: 48, height: 2.1 },
];
const KINDS = new Set(CATALOG.map((item) => item.kind));
export const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const finite = (value: unknown, fallback: number, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const hex = (value: unknown, fallback: string) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
const str = (value: unknown, fallback: string, max = 80) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
const material = (value: unknown): StudioMaterial => MATERIALS.some((m) => m.id === value) ? value as StudioMaterial : 'walnut';
export const newStudioId = () => {
  if (typeof crypto.randomUUID === 'function') return `studio-${crypto.randomUUID()}`;
  // getRandomValues is also available on local HTTP previews.
  return `studio-${Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('')}`;
};
const kindFor = (value: string): StudioKind => KINDS.has(value as StudioKind) ? value as StudioKind : ({ entrance: 'door', reception: 'cashier', pass: 'bar', waiting_area: 'sofa', pillar: 'wall' } as Record<string, StudioKind>)[value] ?? 'decoration';

/** Decorative staff preferences only; never employee identities or work state. */
export function readStudioStaffAppearance(value: unknown): StudioStaffPreferences | undefined {
  if (!isRecord(value)) return undefined;
  return {
    ...(typeof value.visible === 'boolean' ? { visible: value.visible } : {}),
    ...(typeof value.uniform === 'string' && /^#[\da-f]{6}$/i.test(value.uniform) ? { uniform: value.uniform.toLowerCase() } : {}),
    ...(value.side === 'auto' || value.side === 'front' || value.side === 'back' ? { side: value.side } : {}),
    ...(typeof value.offset === 'number' && Number.isFinite(value.offset) ? { offset: Math.max(-5, Math.min(5, value.offset)) } : {}),
    ...(typeof value.animated === 'boolean' ? { animated: value.animated } : {}),
    ...(value.placement === 'auto' || value.placement === 'custom' ? { placement: value.placement } : {}),
    ...(typeof value.x === 'number' && Number.isFinite(value.x) ? { x: Math.max(-STUDIO_STAFF_POSITION_LIMIT, Math.min(STUDIO_STAFF_POSITION_LIMIT, value.x)) } : {}),
    ...(typeof value.z === 'number' && Number.isFinite(value.z) ? { z: Math.max(-STUDIO_STAFF_POSITION_LIMIT, Math.min(STUDIO_STAFF_POSITION_LIMIT, value.z)) } : {}),
    ...(typeof value.rotation === 'number' && Number.isFinite(value.rotation) ? { rotation: ((value.rotation % 360) + 360) % 360 } : {}),
  };
}

export function readAppearance(metadata: unknown, type: string, capacity = 4): StudioAppearance {
  const meta = isRecord(metadata) ? metadata : {};
  const value = isRecord(meta.mawallStudio) ? meta.mawallStudio : {};
  const kind = typeof value.kind === 'string' && KINDS.has(value.kind as StudioKind) ? value.kind as StudioKind : kindFor(type);
  const selectedMaterial = material(value.material);
  const staff = readStudioStaffAppearance(value.staff);
  return {
    kind, material: selectedMaterial,
    color: hex(value.color, MATERIALS.find((m) => m.id === selectedMaterial)!.color),
    accent: hex(value.accent, studioMaterialTokens.upholstery), height: finite(value.height, kind === 'wall' ? 2.2 : 1, .01, 5),
    seats: Math.round(finite(value.seats, finite(capacity, 4, 0, 16), 0, 16)),
    shape: ['round', 'rect', 'square'].includes(String(meta.shape)) ? meta.shape as StudioAppearance['shape'] : 'round',
    roomId: str(value.roomId, 'main'),
    ...(typeof value.assetId === 'string' ? { assetId: value.assetId.slice(0, 120) } : {}),
    ...(typeof value.variant === 'string' && CATALOG.some((entry) => entry.variant === value.variant && entry.kind === kind) ? { variant: value.variant } : {}),
    ...(typeof value.text === 'string' ? { text: value.text.trim().slice(0, 80) } : {}),
    ...(typeof value.elevation === 'number' ? { elevation: finite(value.elevation, 0, 0, 5) } : {}),
    ...(staff ? { staff } : {}),
  };
}

export function createStudioDocument(map: FloorMap, tables: RestaurantTable[]): StudioDocument {
  const data = isRecord(map.data) ? map.data : {};
  const settings = isRecord(data.mawallStudio) ? data.mawallStudio : {};
  const objects: StudioObject[] = (map.objects ?? []).map((object) => ({
    id: object.id, tableId: object.tableId ?? null, type: object.type ?? (object.tableId ? 'table' : 'decoration'),
    label: object.label, x: object.x, y: object.y, width: object.width, height: object.height,
    rotation: object.rotation, zIndex: object.zIndex, locked: object.locked ?? false,
    metadata: isRecord(object.metadata) ? structuredClone(object.metadata) : {},
    appearance: readAppearance(object.metadata, object.type ?? 'table', tables.find((t) => t.id === object.tableId)?.capacity),
  }));
  // Legacy coordinates are top-left. Merge only missing objects so mixed
  // migrations keep normalized positions and fixed structures intact.
  const canonicalCode = (value: unknown) => {
    const code = String(value ?? '').trim().toLowerCase()
      .replace(/^(table|mesa)[\s_-]*/, '').replace(/[^a-z0-9]/g, '');
    return /^\d+$/.test(code) ? String(Number(code)) : code;
  };
  const namedStations = new Set(['bar', 'kitchen', 'cashier', 'entrance']);
  const legacyObjects = [
    ...(Array.isArray(data.objects) ? data.objects : []),
    ...(Array.isArray(data.fixedObjects) ? data.fixedObjects : []),
  ];
  for (const raw of legacyObjects) {
    if (!isRecord(raw)) continue;
    const rawType = str(raw.type, raw.tableId ? 'table' : 'decoration');
    const type = normalizeFloorObjectType(rawType).type;
    const table = type === 'table' ? tables.find((candidate) =>
      candidate.id === raw.tableId || [raw.tableCode, raw.code, raw.id].some((code) =>
        code != null && canonicalCode(candidate.code) === canonicalCode(code))) : undefined;
    const width = finite(raw.width, 100, 1, 5000), height = finite(raw.height, 100, 1, 5000);
    const x = finite(raw.x, 0, -20000, 20000) + width / 2;
    const y = finite(raw.y, 0, -20000, 20000) + height / 2;
    const label = str(raw.label, '');
    const rawId = str(raw.id, '', 120);
    const present = objects.some((existing) => {
      if (rawId && existing.id === rawId) return true;
      if (table && existing.tableId === table.id) return true;
      if (normalizeFloorObjectType(existing.type).type !== type) return false;
      if (existing.x === x && existing.y === y && existing.width === width && existing.height === height) return true;
      return namedStations.has(type) && !!label && existing.label === label;
    });
    if (present) continue;
    const id = rawId || `legacy-${objects.length}`;
    const metadata = isRecord(raw.metadata) ? structuredClone(raw.metadata) : {};
    if (rawType !== type && metadata.originalType === undefined) metadata.originalType = rawType;
    objects.push({ id, tableId: table?.id ?? null, type, label, x, y, width, height,
      rotation: finite(raw.rotation, 0, -360, 360), zIndex: objects.length, locked: raw.locked === true,
      metadata, appearance: readAppearance(metadata, type, table?.capacity) });
  }
  for (const table of tables) {
    if (objects.some((object) => object.tableId === table.id)) continue;
    // A saved studio document is authoritative about which tables are placed.
    // Projection only migrates older plans; it must never resurrect a removal.
    if (settings.version === 1) continue;
    const persisted = table.floorObjects?.find((o) => o.floorMapId === map.id);
    const index = objects.filter((o) => o.tableId).length;
    objects.push({ id: persisted?.id ?? `unplaced-${table.id}`, tableId: table.id, type: 'table', label: table.name ?? studioT('model.tableName', { code: table.code }),
      x: persisted?.x ?? 180 + index % 4 * 250, y: persisted?.y ?? 330 + Math.floor(index / 4) * 240,
      width: persisted?.width ?? 100, height: persisted?.height ?? 100, rotation: persisted?.rotation ?? 0,
      zIndex: persisted?.zIndex ?? 10, locked: persisted?.locked ?? false,
      metadata: { ...structuredClone(persisted?.metadata ?? {}), ...(!persisted ? { studioProjected: true } : {}) },
      appearance: readAppearance(persisted?.metadata, 'table', table.capacity) });
  }
  const rawRooms = Array.isArray(settings.rooms) ? settings.rooms.filter(isRecord) : [];
  const boundsWidth = Math.min(6000, Math.max(1000, ...objects.map((o) => o.x + o.width / 2 + 70)));
  const boundsDepth = Math.min(6000, Math.max(750, ...objects.map((o) => o.y + o.height / 2 + 70)));
  const rooms: StudioRoom[] = rawRooms.slice(0, 20).map((room, index) => ({
    id: str(room.id, `room-${index}`), name: str(room.name, studioT('model.roomName', { number: index + 1 })),
    width: finite(room.width, boundsWidth, 200, 6000), depth: finite(room.depth, boundsDepth, 200, 6000),
    floor: material(room.floor), wallColor: hex(room.wallColor, studioMaterialTokens.roomsWallColor), boundary: room.boundary !== false,
  }));
  if (!rooms.length) rooms.push({ id: 'main', name: map.name || studioT('model.mainRoom'), width: finite(data.width, boundsWidth, 200, 6000), depth: finite(data.height, boundsDepth, 200, 6000), floor: 'walnut', wallColor: studioMaterialTokens.roomsWallColor, boundary: true });
  for (const object of objects) if (!rooms.some((r) => r.id === object.appearance.roomId)) object.appearance.roomId = rooms[0].id;
  const hydratedData = structuredClone(data);
  const arcade = isRecord(hydratedData.mawallArcade) ? hydratedData.mawallArcade : undefined;
  if (arcade && isRecord(arcade.entrances)) {
    // Saving a layout recreates server FloorObject IDs. Resolve the selected
    // door through its saved metadata anchor before presenting this document.
    arcade.entrances = Object.fromEntries(Object.entries(arcade.entrances).map(([roomId, entry]) => {
      if (typeof entry !== 'string' || entry === 'front' || entry === 'auto') return [roomId, entry];
      const doors = objects.filter(object => object.appearance.roomId === roomId && object.appearance.kind === 'door');
      if (doors.some(door => door.id === entry)) return [roomId, entry];
      const matching = doors.filter(door => isRecord(door.metadata.mawallArcade) && door.metadata.mawallArcade.entryKey === entry);
      return [roomId, matching.length === 1 ? matching[0].id : entry];
    }));
  }
  return { schema: 1, baseVersion: map.version, mapId: map.id, objects, rooms, brightness: finite(settings.brightness, 1.15, .5, 2), brand: str(settings.brand, 'MAWALL'), signSubtitle: typeof settings.signSubtitle === 'string' ? settings.signSubtitle.trim().slice(0, 80) : '', signStyle: settings.signStyle === 'lightbox' || settings.signStyle === 'minimal' ? settings.signStyle : 'brass', signVisible: settings.signVisible !== false, data: hydratedData };
}

export function createCatalogObject(item: CatalogEntry, roomId: string, x: number, y: number): StudioObject {
  const selectedMaterial = item.material ?? 'walnut';
  return { id: newStudioId(), type: item.type, tableId: null, label: item.name, x, y, width: item.width, height: item.depth,
    rotation: 0, zIndex: 10, locked: false, metadata: {}, appearance: {
      kind: item.kind, material: selectedMaterial, color: item.color ?? MATERIALS.find((m) => m.id === selectedMaterial)!.color,
      accent: item.accent ?? studioMaterialTokens.upholstery, height: item.height ?? 1, seats: item.seats ?? 0, shape: item.shape ?? 'square', roomId,
      ...(item.variant ? { variant: item.variant } : {}),
      ...(item.elevation ? { elevation: item.elevation } : {}),
      ...(item.variant === 'sign-wall' ? { text: 'MAWALL' } : {}),
    } };
}

export function toStudioLayoutInput(document: StudioDocument): SaveFloorMapLayoutInput {
  const doc = validateImportedDocument(document);
  const arcade = isRecord(doc.data.mawallArcade) ? doc.data.mawallArcade : undefined;
  const entrances = arcade && isRecord(arcade.entrances) ? arcade.entrances : {};
  const objects = doc.objects.map((object) => {
    if (object.appearance.assetId) throw new Error(studioT('model.errors.localObjects'));
    const { appearance } = object;
    const { type, changed } = normalizeFloorObjectType(object.type);
    const { studioProjected: _projected, ...metadata } = object.metadata;
    const savedAppearance = isRecord(metadata.mawallStudio) ? metadata.mawallStudio : {};
    const selectedEntrance = appearance.kind === 'door' && entrances[appearance.roomId] === object.id;
    const savedArcade = isRecord(metadata.mawallArcade) ? metadata.mawallArcade : {};
    return { tableId: object.tableId ?? null, type, label: object.label,
      x: object.x, y: object.y, width: object.width, height: object.height,
      rotation: ((object.rotation % 360) + 360) % 360, zIndex: object.zIndex, locked: object.locked,
      metadata: { ...metadata, ...(changed && metadata.originalType === undefined ? { originalType: object.type } : {}),
        ...(selectedEntrance ? { mawallArcade: { ...savedArcade, entryKey: object.id } } : {}),
        shape: appearance.shape, mawallStudio: { ...savedAppearance, ...appearance, version: 1 } },
    };
  });
  // These legacy lists have been incorporated into objects. Keeping them
  // would resurrect deleted/moved furniture when the old editor reopens.
  const { objects: _legacyObjects, fixedObjects: _legacyFixed, ...data } = doc.data;
  const settings = isRecord(data.mawallStudio) ? data.mawallStudio : {};
  return { expectedVersion: doc.baseVersion, objects, data: { ...data,
    width: doc.rooms[0].width, height: doc.rooms[0].depth,
    mawallStudio: { ...settings, version: 1, rooms: doc.rooms, brightness: doc.brightness, brand: doc.brand, signSubtitle: doc.signSubtitle ?? '', signStyle: doc.signStyle ?? 'brass', signVisible: doc.signVisible !== false },
  } };
}

export function duplicateStudioObject(object: StudioObject): StudioObject {
  return { ...structuredClone(object), id: newStudioId(), tableId: null, label: studioT('model.copyName', { name: object.label ?? studioT('model.object') }).slice(0, 80), x: object.x + 60, y: object.y + 60, locked: false };
}

export function validateImportedDocument(value: unknown): StudioDocument {
  const validId = (id: unknown, max = 120): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= max;
  const validNumber = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
  if (!isRecord(value) || value.schema !== 1 || !validId(value.mapId)
    || !Number.isInteger(value.baseVersion) || !validNumber(value.baseVersion, 1, Number.MAX_SAFE_INTEGER)
    || !isRecord(value.data) || !validNumber(value.brightness, .5, 2) || !validId(value.brand, 80)
    || !Array.isArray(value.objects) || !Array.isArray(value.rooms)
    || value.objects.length > 500 || !value.rooms.length || value.rooms.length > 20) {
    throw new Error(studioT('model.errors.invalidProject'));
  }
  const ids = new Set<string>(), tableIds = new Set<string>(), roomIds = new Set<string>();
  for (const room of value.rooms) {
    if (!isRecord(room) || !validId(room.id, 80) || roomIds.has(room.id) || !validId(room.name, 80)
      || !validNumber(room.width, 200, 6000) || !validNumber(room.depth, 200, 6000)
      || !MATERIALS.some((entry) => entry.id === room.floor)
      || typeof room.wallColor !== 'string' || !/^#[\da-f]{6}$/i.test(room.wallColor)
      || typeof room.boundary !== 'boolean') throw new Error(studioT('model.errors.invalidRoom'));
    roomIds.add(room.id);
  }
  for (const object of value.objects) {
    if (!isRecord(object) || !validId(object.id) || ids.has(object.id) || !validId(object.type, 80)
      || !isRecord(object.appearance) || !isRecord(object.metadata) || typeof object.locked !== 'boolean'
      || (object.label != null && (typeof object.label !== 'string' || object.label.length > 80))) throw new Error(studioT('model.errors.invalidObject'));
    ids.add(object.id);
    if (!validNumber(object.x, -20000, 20000) || !validNumber(object.y, -20000, 20000)
      || !validNumber(object.width, 1, 5000) || !validNumber(object.height, 1, 5000)
      || !validNumber(object.rotation, -360, 360) || !validNumber(object.zIndex, -1000, 10000)) throw new Error(studioT('model.errors.objectBounds'));
    if (object.tableId != null) {
      if (!validId(object.tableId) || tableIds.has(object.tableId)) throw new Error(studioT('model.errors.invalidTableLink'));
      if (normalizeFloorObjectType(object.type).type !== 'table' || object.appearance.kind !== 'table') throw new Error(studioT('model.errors.tableLinkOnly'));
      tableIds.add(object.tableId);
    }
    if (typeof object.appearance.roomId !== 'string' || !roomIds.has(object.appearance.roomId)) throw new Error(studioT('model.errors.objectRoom'));
  }
  // Validation is also used for save/export: never normalize in the caller's
  // document or mutate API/cache objects held by another view.
  const document = structuredClone(value) as unknown as StudioDocument;
  document.signSubtitle = typeof value.signSubtitle === 'string' ? value.signSubtitle.trim().slice(0, 80) : '';
  document.signStyle = value.signStyle === 'lightbox' || value.signStyle === 'minimal' ? value.signStyle : 'brass';
  document.signVisible = value.signVisible !== false;
  for (const object of document.objects) {
    object.appearance = readAppearance({ ...object.metadata, shape: object.appearance.shape, mawallStudio: object.appearance }, object.type);
  }
  return document;
}
