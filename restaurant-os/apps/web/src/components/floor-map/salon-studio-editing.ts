import studioMaterialTokens from './studio-materials/editing.json';
import { studioT } from '../../i18n/studio-copy';
import { CATALOG, createCatalogObject, type StudioDocument, type StudioObject } from './salon-studio-model';

type Footprint = { x: number; y: number; width: number; depth: number };
const floorFurniture = (o: StudioObject) => (o.appearance.elevation ?? 0) < .25 && !['area', 'rug', 'art', 'pendant', 'wall', 'window'].includes(o.appearance.kind);
export function studioFootprint(object: StudioObject): Footprint {
  const chairs = object.appearance.kind === 'table' && object.appearance.seats > 0 ? 90 : 0;
  const angle = object.rotation * Math.PI / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  return { x: object.x, y: object.y, width: (object.width + chairs) * c + (object.height + chairs) * s, depth: (object.width + chairs) * s + (object.height + chairs) * c };
}
function overlaps(a: Footprint, b: Footprint, gap = 0) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 + gap && Math.abs(a.y - b.y) < (a.depth + b.depth) / 2 + gap;
}
function fits(doc: StudioDocument, roomId: string, footprint: Footprint, ignoreId?: string) {
  const room = doc.rooms.find((r) => r.id === roomId);
  return !!room && footprint.x - footprint.width / 2 >= 10 && footprint.y - footprint.depth / 2 >= 10
    && footprint.x + footprint.width / 2 <= room.width - 10 && footprint.y + footprint.depth / 2 <= room.depth - 10
    && !doc.objects.some((o) => o.id !== ignoreId && o.appearance.roomId === roomId && floorFurniture(o) && overlaps(footprint, studioFootprint(o), 16));
}

/** Finds a free location, without moving or clamping any existing object. */
export function suggestStudioPlacement(doc: StudioDocument, roomId: string, width: number, depth: number, ignoreId?: string): { x: number; y: number } {
  const room = doc.rooms.find((r) => r.id === roomId) ?? doc.rooms[0];
  const candidates: { x: number; y: number }[] = [];
  const step = Math.max(25, Math.max(room.width, room.depth) / 75);
  const initial = { x: Math.round(room.width / 20) * 10, y: Math.round(room.depth / 20) * 10 };
  candidates.push(initial);
  for (let y = depth / 2 + 15; y <= room.depth - depth / 2 - 10; y += step) {
    for (let x = width / 2 + 15; x <= room.width - width / 2 - 10; x += step) candidates.push({ x: Math.round(x / 10) * 10, y: Math.round(y / 10) * 10 });
  }
  candidates.sort((a, b) => Math.hypot(a.x - initial.x, a.y - initial.y) - Math.hypot(b.x - initial.x, b.y - initial.y));
  return candidates.find((p) => fits(doc, room.id, { ...p, width, depth }, ignoreId)) ?? initial;
}

export function getStudioLayoutWarnings(doc: StudioDocument): { objectId: string; message: string }[] {
  const warnings: { objectId: string; message: string }[] = [];
  const footprints = new Map(doc.objects.map((o) => [o.id, studioFootprint(o)]));
  const rooms = new Map(doc.rooms.map((r) => [r.id, r]));
  for (const object of doc.objects) {
    const room = rooms.get(object.appearance.roomId), fp = footprints.get(object.id)!;
    if (room && (fp.x - fp.width / 2 < -1 || fp.y - fp.depth / 2 < -1 || fp.x + fp.width / 2 > room.width + 1 || fp.y + fp.depth / 2 > room.depth + 1)) {
      warnings.push({ objectId: object.id, get message() { return studioT('model.warnings.outside'); } });
    }
    if (!floorFurniture(object)) continue;
    const other = doc.objects.find((o) => o.id !== object.id && o.appearance.roomId === object.appearance.roomId && floorFurniture(o) && overlaps(fp, footprints.get(o.id)!));
    if (other) warnings.push({ objectId: object.id, get message() { return studioT('model.warnings.overlap', { name: other.label || studioT('model.warnings.otherObject') }); } });
  }
  return warnings;
}

export function applyStudioTheme(doc: StudioDocument, roomId: string, themeId: 'bistro' | 'terrace' | 'midnight'): StudioDocument {
  const theme = {
    bistro: { floor: 'walnut' as const, wall: studioMaterialTokens.themeWall, wood: studioMaterialTokens.themeWood, accent: studioMaterialTokens.themeAccent, brightness: 1.16 },
    terrace: { floor: 'oak' as const, wall: studioMaterialTokens.themeWall2, wood: studioMaterialTokens.themeWood2, accent: studioMaterialTokens.themeAccent2, brightness: 1.32 },
    midnight: { floor: 'walnut' as const, wall: studioMaterialTokens.themeWall3, wood: studioMaterialTokens.themeWood3, accent: studioMaterialTokens.themeAccent3, brightness: 1.12 },
  }[themeId];
  if (!theme) return doc;
  return { ...doc, brightness: theme.brightness, rooms: doc.rooms.map((r) => r.id === roomId ? { ...r, floor: theme.floor, wallColor: theme.wall } : r),
    objects: doc.objects.map((o) => {
      if (o.locked || o.appearance.roomId !== roomId || o.appearance.assetId) return o;
      const isWood = ['walnut', 'oak'].includes(o.appearance.material);
      const plant = ['plant', 'planter'].includes(o.appearance.kind);
      return { ...o, appearance: { ...o.appearance, ...(isWood ? { color: theme.wood } : {}), accent: plant ? studioMaterialTokens.applyStudioThemeAccent : theme.accent } };
    }),
  };
}

export function createStudioArrangement(doc: StudioDocument, roomId: string, preset: 'dining-four' | 'dining-six' | 'lounge' | 'coffee'): StudioObject[] {
  const layouts: Record<typeof preset, [string, number, number, number?][]> = {
    'dining-four': [['table-bistro', 0, 0]],
    'dining-six': [['table-banquet', 0, 0]],
    lounge: [['sofa-lounge', 0, -85], ['table-marble', 0, 65], ['floor-lamp', 158, -80], ['plant-olive', -170, -60]],
    coffee: [['bar-cafe', 0, -50], ['trolley-service', 240, -40], ['menu-board', -220, 45]],
  };
  const layout = layouts[preset];
  if (!layout || doc.objects.length + layout.length > 500) return [];
  const objects = layout.map(([id, x, y, rotation = 0]) => {
    const item = CATALOG.find((entry) => entry.id === id)!;
    const object = createCatalogObject(item, roomId, x, y); object.rotation = rotation;
    if (preset === 'dining-six') { object.width = 210; object.appearance.seats = 6; }
    if (preset === 'lounge' && object.appearance.kind === 'table') { object.width = 85; object.height = 70; object.appearance.height = .44; object.appearance.seats = 0; }
    return object;
  });
  const bounds = objects.map(studioFootprint);
  const minX = Math.min(...bounds.map((b) => b.x - b.width / 2)), maxX = Math.max(...bounds.map((b) => b.x + b.width / 2));
  const minY = Math.min(...bounds.map((b) => b.y - b.depth / 2)), maxY = Math.max(...bounds.map((b) => b.y + b.depth / 2));
  const width = maxX - minX, depth = maxY - minY;
  const point = suggestStudioPlacement(doc, roomId, width, depth);
  if (!fits(doc, roomId, { ...point, width, depth })) return [];
  return objects.map((o) => ({ ...o, x: Math.round(point.x + o.x - (minX + maxX) / 2), y: Math.round(point.y + o.y - (minY + maxY) / 2) }));
}
