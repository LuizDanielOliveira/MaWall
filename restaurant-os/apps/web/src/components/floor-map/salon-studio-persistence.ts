import { studioT } from '../../i18n/studio-copy';
import type { FloorMap, RestaurantTable } from '../../lib/api';
import { FLOOR_OBJECT_TYPES, normalizeFloorObjectType } from './floor-object-types';
import {
  CATALOG, MATERIALS, createStudioDocument, isRecord, validateImportedDocument,
  type StudioAppearance, type StudioDocument,
} from './salon-studio-model';

/** The 3D layout is a separate resource. No classic map or session snapshot belongs here. */
export type StudioPersistedLayout = Omit<StudioDocument, 'mapId' | 'baseVersion'>;
export type StudioPersistenceResponse = { mapId: string; version: number; layout: StudioPersistedLayout | null };
export type SaveStudioLayoutInput = { expectedVersion: number; layout: StudioPersistedLayout };
export const STUDIO_LAYOUT_MAX_BYTES = 768 * 1024;

const errorMessage = () => studioT('model.errors.invalidResponse');
const kinds = new Set(CATALOG.map(entry => entry.kind));
const materials = new Set(MATERIALS.map(entry => entry.id));
const own = (object: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(object, key);
const validId = (value: unknown, max = 120): value is string => typeof value === 'string' && !!value.trim() && value.length <= max;
const validNumber = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const validColor = (value: unknown) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
function ensure(condition: unknown, message?: string): asserts condition { if (!condition) throw new Error(message ?? errorMessage()); }
function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  ensure(Object.keys(value).every(key => allowed.includes(key)));
}
function assertSize(value: unknown) {
  let json: string;
  try { json = JSON.stringify(value); } catch { throw new Error(errorMessage()); }
  ensure(new TextEncoder().encode(json).byteLength <= STUDIO_LAYOUT_MAX_BYTES,
    studioT('model.errors.layoutSize'));
}

function assertAppearance(value: unknown) {
  ensure(isRecord(value));
  ensure(!own(value, 'assetId'), studioT('model.errors.localGlb'));
  keys(value, ['kind', 'material', 'color', 'accent', 'height', 'seats', 'shape', 'roomId', 'variant', 'text', 'elevation', 'staff']);
  ensure(kinds.has(value.kind as StudioAppearance['kind']) && materials.has(value.material as StudioAppearance['material'])
    && validColor(value.color) && validColor(value.accent) && validNumber(value.height, .01, 5)
    && Number.isInteger(value.seats) && validNumber(value.seats, 0, 16)
    && ['round', 'square', 'rect'].includes(String(value.shape)) && validId(value.roomId, 80));
  if (own(value, 'variant')) ensure(typeof value.variant === 'string'
    && CATALOG.some(entry => entry.variant === value.variant && entry.kind === value.kind));
  if (own(value, 'text')) ensure(typeof value.text === 'string' && value.text.length <= 80);
  if (own(value, 'elevation')) ensure(validNumber(value.elevation, 0, 5));
  if (own(value, 'staff')) {
    const staff = value.staff;
    ensure(isRecord(staff));
    keys(staff, ['visible', 'uniform', 'side', 'offset', 'animated', 'placement', 'x', 'z', 'rotation']);
    for (const key of ['visible', 'animated']) if (own(staff, key)) ensure(typeof staff[key] === 'boolean');
    if (own(staff, 'uniform')) ensure(validColor(staff.uniform));
    if (own(staff, 'side')) ensure(['auto', 'front', 'back'].includes(String(staff.side)));
    if (own(staff, 'placement')) ensure(['auto', 'custom'].includes(String(staff.placement)));
    if (own(staff, 'offset')) ensure(validNumber(staff.offset, -5, 5));
    for (const key of ['x', 'z']) if (own(staff, key)) ensure(validNumber(staff[key], -50, 50));
    if (own(staff, 'rotation')) ensure(validNumber(staff.rotation, 0, 360));
  }
}

function assertPersistedLayout(value: unknown): asserts value is StudioPersistedLayout {
  ensure(isRecord(value));
  keys(value, ['schema', 'objects', 'rooms', 'brightness', 'brand', 'signSubtitle', 'signStyle', 'signVisible', 'data']);
  ensure(value.schema === 1 && Array.isArray(value.objects) && Array.isArray(value.rooms) && isRecord(value.data));
  if (own(value, 'signSubtitle')) ensure(typeof value.signSubtitle === 'string' && value.signSubtitle.length <= 80);
  if (own(value, 'signStyle')) ensure(['brass', 'lightbox', 'minimal'].includes(String(value.signStyle)));
  if (own(value, 'signVisible')) ensure(typeof value.signVisible === 'boolean');
  for (const room of value.rooms) {
    ensure(isRecord(room));
    keys(room, ['id', 'name', 'width', 'depth', 'floor', 'wallColor', 'boundary']);
  }
  for (const object of value.objects) {
    ensure(isRecord(object));
    keys(object, ['id', 'type', 'tableId', 'label', 'x', 'y', 'width', 'height', 'rotation', 'zIndex', 'locked', 'metadata', 'appearance']);
    ensure(typeof object.type === 'string' && (FLOOR_OBJECT_TYPES as readonly string[]).includes(object.type)
      && isRecord(object.metadata) && Object.keys(object.metadata).length === 0 && Number.isInteger(object.zIndex));
    assertAppearance(object.appearance);
  }
  keys(value.data, ['mawallArcade']);
  if (own(value.data, 'mawallArcade')) {
    const arcade = value.data.mawallArcade;
    ensure(isRecord(arcade));
    keys(arcade, ['enabled', 'entrances']);
    if (own(arcade, 'enabled')) ensure(typeof arcade.enabled === 'boolean');
    if (own(arcade, 'entrances')) {
      ensure(isRecord(arcade.entrances));
      for (const [roomId, entrance] of Object.entries(arcade.entrances)) {
        ensure(value.rooms.some(room => isRecord(room) && room.id === roomId));
        ensure(entrance === 'front' || entrance === 'auto' || value.objects.some(object => isRecord(object)
          && object.id === entrance && isRecord(object.appearance) && object.appearance.kind === 'door' && object.appearance.roomId === roomId));
      }
    }
  }
  // Reuse strict geometry, identity and room-link validation. Appearance is
  // checked above because the local importer intentionally tolerates old styles.
  validateImportedDocument({ ...value, mapId: 'validation-only', baseVersion: 1 });
  assertSize(value);
}

function graphicData(document: StudioDocument): StudioDocument['data'] {
  const raw = isRecord(document.data.mawallArcade) ? document.data.mawallArcade : null;
  if (!raw) return {};
  const arcade: Record<string, unknown> = {};
  if (typeof raw.enabled === 'boolean') arcade.enabled = raw.enabled;
  if (isRecord(raw.entrances)) {
    arcade.entrances = Object.fromEntries(document.rooms.filter(room => own(raw.entrances as Record<string, unknown>, room.id)).map(room => {
      const entrance = (raw.entrances as Record<string, unknown>)[room.id];
      const exists = document.objects.some(object => object.id === entrance && object.appearance.kind === 'door' && object.appearance.roomId === room.id);
      return [room.id, entrance === 'auto' || entrance === 'front' || exists ? entrance : 'front'];
    }));
  }
  return { mawallArcade: arcade };
}

/** Serialize only graphics, never table statuses, bills, 2D objects or backend metadata. */
export function serializeStudioLayout(document: StudioDocument): SaveStudioLayoutInput {
  // Reject unsupported or corrupt graphic values before the importer can repair them.
  for (const object of document.objects) assertAppearance(object.appearance);
  const doc = validateImportedDocument(document);
  const layout: StudioPersistedLayout = {
    schema: 1,
    objects: doc.objects.map(object => ({
      id: object.id, type: normalizeFloorObjectType(object.type).type, tableId: object.tableId ?? null,
      ...(object.label !== undefined ? { label: object.label } : {}),
      x: object.x, y: object.y, width: object.width, height: object.height,
      rotation: ((object.rotation % 360) + 360) % 360, zIndex: object.zIndex, locked: object.locked,
      metadata: {}, appearance: structuredClone(object.appearance),
    })),
    rooms: doc.rooms.map(room => ({ id: room.id, name: room.name, width: room.width, depth: room.depth,
      floor: room.floor, wallColor: room.wallColor, boundary: room.boundary })),
    brightness: doc.brightness, brand: doc.brand,
    signSubtitle: doc.signSubtitle ?? '', signStyle: doc.signStyle ?? 'brass', signVisible: doc.signVisible !== false,
    data: graphicData(doc),
  };
  assertPersistedLayout(layout);
  return { expectedVersion: doc.baseVersion, layout };
}

/** Prisma Decimal geometry is encoded as strings by the classic API. */
function classicCoordinate(value: unknown): number {
  if (typeof value === 'number') return value;
  ensure(typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value),
    studioT('model.errors.objectBounds'));
  const coordinate = Number(value);
  ensure(Number.isFinite(coordinate), studioT('model.errors.objectBounds'));
  return coordinate;
}

/**
 * First opening imports existing positions without writing to the classic map.
 * Tables without a saved position are explicitly listed as unplaced by the UI.
 */
function seedFromClassicMap(map: FloorMap, tables: readonly RestaurantTable[]): StudioDocument {
  const objects = [...(map.objects ?? [])];
  const ids = new Set(objects.map(object => object.id));
  const tableIds = new Set(objects.map(object => object.tableId).filter(Boolean));
  for (const table of tables) for (const object of table.floorObjects ?? []) {
    if (object.floorMapId !== map.id || ids.has(object.id) || (object.tableId && tableIds.has(object.tableId))) continue;
    objects.push(object); ids.add(object.id); if (object.tableId) tableIds.add(object.tableId);
  }
  // Adapt only classic wire geometry. Persisted studio JSON remains strictly
  // numeric; invalid coordinates still fail validation instead of being reset.
  const normalizedObjects = objects.map(object => ({
    ...object, x: classicCoordinate(object.x), y: classicCoordinate(object.y),
    width: classicCoordinate(object.width), height: classicCoordinate(object.height),
    rotation: classicCoordinate(object.rotation),
  }));
  const data = isRecord(map.data) ? map.data : {};
  const settings = isRecord(data.mawallStudio) ? data.mawallStudio : {};
  // The local importer normally projects absent tables onto a grid. Production
  // retains intentional omissions instead and exposes them through the editor.
  const doc = createStudioDocument({ ...map, objects: normalizedObjects, data: { ...data, mawallStudio: { ...settings, version: 1 } } }, [...tables]);
  const defaults = { kitchen: 'kitchen-bistro', cashier: 'cashier-classic', bar: 'bar-cocktail' } as const;
  for (const object of doc.objects) {
    const appearance = object.appearance;
    const defaultVariant = defaults[appearance.kind as keyof typeof defaults];
    if (!defaultVariant || appearance.variant || appearance.assetId) continue;
    const entry = CATALOG.find(item => item.variant === defaultVariant)!;
    const prior = isRecord(object.metadata.mawallStudio) ? object.metadata.mawallStudio : {};
    appearance.variant = entry.variant;
    // Upgrade generic objects while preserving every explicitly customized value.
    if (!own(prior, 'height')) appearance.height = entry.height ?? appearance.height;
    if (!own(prior, 'material') && entry.material) appearance.material = entry.material;
    if (!own(prior, 'color')) appearance.color = entry.color ?? MATERIALS.find(material => material.id === appearance.material)!.color;
    if (!own(prior, 'accent') && entry.accent) appearance.accent = entry.accent;
  }
  // A legacy GLB cannot be transferred through JSON alone. Keep it visible as an
  // explicit unsupported-asset error instead of silently replacing the furniture.
  const { layout } = serializeStudioLayout(doc);
  return { ...layout, mapId: map.id, baseVersion: map.version };
}

/** An invalid/non-matching response throws: never turn corruption into a blank layout. */
export function deriveStudioDocument(map: FloorMap, tables: readonly RestaurantTable[], response: unknown): StudioDocument {
  ensure(isRecord(response) && response.mapId === map.id && Number.isSafeInteger(response.version) && validNumber(response.version, 1, Number.MAX_SAFE_INTEGER));
  keys(response, ['mapId', 'version', 'layout']);
  ensure(own(response, 'layout'));
  if (response.layout === null) return { ...seedFromClassicMap(map, tables), baseVersion: response.version };
  assertPersistedLayout(response.layout);
  return { ...structuredClone(response.layout), mapId: map.id, baseVersion: response.version };
}

/** Current table inventory is separate from editable/persisted furniture. */
export function getStudioTableLinks(document: Pick<StudioDocument, 'objects'>, tables: readonly RestaurantTable[]): { unplacedTableIds: string[]; missingTableIds: string[] } {
  const current = new Set(tables.map(table => table.id));
  const placed = new Set(document.objects.map(object => object.tableId).filter((id): id is string => typeof id === 'string'));
  return { unplacedTableIds: [...current].filter(id => !placed.has(id)), missingTableIds: [...placed].filter(id => !current.has(id)) };
}

/** A live order/status update must not re-create the editable 3D document. */
export function studioTableBlueprintSignature(tables: readonly RestaurantTable[]): string {
  return JSON.stringify(tables.map(table => [table.id, table.code, table.name ?? null, table.capacity,
    table.sortOrder, table.floorAreaId ?? null, table.floorArea?.id ?? null])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
}
