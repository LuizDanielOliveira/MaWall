import { BadRequestException } from '@nestjs/common';
import { FLOOR_OBJECT_TYPES } from './dto/floor-object.dto';

export const MAX_STUDIO_LAYOUT_BYTES = 768 * 1024;
const KINDS = new Set([
  'table',
  'chair',
  'plant',
  'bar',
  'cashier',
  'kitchen',
  'sofa',
  'wall',
  'door',
  'decoration',
  'window',
  'divider',
  'area',
  'stairs',
  'planter',
  'pendant',
  'art',
  'stanchion',
  'rug',
]);
const MATERIALS = new Set(['walnut', 'oak', 'marble', 'concrete', 'metal']);
const VARIANT_KINDS: Record<string, string> = {
  'chair-bistro': 'chair',
  'chair-velvet': 'chair',
  'chair-industrial': 'chair',
  'chair-terrace': 'chair',
  'stool-bar': 'chair',
  'bench-booth': 'sofa',
  'sofa-lounge': 'sofa',
  'table-bistro': 'table',
  'table-marble': 'table',
  'table-banquet': 'table',
  'table-terrace': 'table',
  'kitchen-industrial': 'kitchen',
  'kitchen-bistro': 'kitchen',
  'kitchen-pizzeria': 'kitchen',
  'kitchen-sushi': 'kitchen',
  'kitchen-grill': 'kitchen',
  'sink-station': 'kitchen',
  'fridge-display': 'kitchen',
  'prep-station': 'kitchen',
  'cashier-classic': 'cashier',
  'cashier-compact': 'cashier',
  'cashier-host': 'cashier',
  'cashier-selfservice': 'cashier',
  'bar-cafe': 'bar',
  'bar-cocktail': 'bar',
  'door-wood': 'door',
  'door-glass': 'door',
  'door-double': 'door',
  'door-arch': 'door',
  'window-arch': 'window',
  'divider-fluted': 'divider',
  'sign-wall': 'art',
  'plant-olive': 'plant',
  'plant-palm': 'plant',
  'planter-floral': 'planter',
  'pendant-globe': 'pendant',
  'pendant-rattan': 'pendant',
  'floor-lamp': 'decoration',
  'chandelier-brass': 'pendant',
  'trolley-service': 'decoration',
  'menu-board': 'decoration',
  'shelf-wine': 'decoration',
};
type RecordValue = Record<string, unknown>;
export type ValidStudioLayout = RecordValue & {
  objects: Array<RecordValue & { tableId?: string | null }>;
};

function invalid(path: string): never {
  throw new BadRequestException(`Configuração 3D inválida: ${path}.`);
}
function record(value: unknown, path: string): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(path);
  return value as RecordValue;
}
function keys(value: RecordValue, allowed: string[], path: string) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) invalid(path);
}
function text(
  value: unknown,
  path: string,
  max = 80,
  empty = false,
): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (!empty && !value.trim())
  )
    invalid(path);
}
function number(
  value: unknown,
  path: string,
  min: number,
  max: number,
  integer = false,
) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  )
    invalid(path);
}
function boolean(value: unknown, path: string) {
  if (typeof value !== 'boolean') invalid(path);
}
function color(value: unknown, path: string) {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) invalid(path);
}
function oneOf(value: unknown, allowed: Set<string>, path: string) {
  if (typeof value !== 'string' || !allowed.has(value)) invalid(path);
}

/** Only graphic configuration crosses this boundary; operational state is read elsewhere. */
export function validateStudioLayout(value: unknown): ValidStudioLayout {
  const layout = record(value, 'layout');
  let serialized: string;
  try {
    serialized = JSON.stringify(layout);
  } catch {
    invalid('JSON');
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_STUDIO_LAYOUT_BYTES) {
    throw new BadRequestException('O projeto 3D excede o limite de 768 KB.');
  }
  keys(
    layout,
    [
      'schema',
      'objects',
      'rooms',
      'brightness',
      'brand',
      'signSubtitle',
      'signStyle',
      'signVisible',
      'data',
    ],
    'layout',
  );
  if (
    layout.schema !== 1 ||
    !Array.isArray(layout.objects) ||
    layout.objects.length > 500 ||
    !Array.isArray(layout.rooms) ||
    !layout.rooms.length ||
    layout.rooms.length > 20
  )
    invalid('estrutura do projeto');
  number(layout.brightness, 'iluminação', 0.5, 2);
  text(layout.brand, 'marca');
  if (layout.signSubtitle !== undefined)
    text(layout.signSubtitle, 'complemento do letreiro', 80, true);
  if (layout.signStyle !== undefined)
    oneOf(
      layout.signStyle,
      new Set(['brass', 'lightbox', 'minimal']),
      'estilo do letreiro',
    );
  if (layout.signVisible !== undefined)
    boolean(layout.signVisible, 'visibilidade do letreiro');

  const roomIds = new Set<string>();
  for (const rawRoom of layout.rooms) {
    const room = record(rawRoom, 'ambiente');
    keys(
      room,
      ['id', 'name', 'width', 'depth', 'floor', 'wallColor', 'boundary'],
      'ambiente',
    );
    text(room.id, 'identificação do ambiente');
    if (roomIds.has(room.id)) invalid('ambiente duplicado');
    roomIds.add(room.id);
    text(room.name, 'nome do ambiente');
    number(room.width, 'largura do ambiente', 200, 6000);
    number(room.depth, 'profundidade do ambiente', 200, 6000);
    oneOf(room.floor, MATERIALS, 'piso');
    color(room.wallColor, 'cor das paredes');
    boolean(room.boundary, 'paredes do ambiente');
  }
  const objectIds = new Set<string>(),
    tableIds = new Set<string>();
  for (const rawObject of layout.objects) {
    const object = record(rawObject, 'objeto');
    keys(
      object,
      [
        'id',
        'type',
        'label',
        'tableId',
        'x',
        'y',
        'width',
        'height',
        'rotation',
        'zIndex',
        'locked',
        'metadata',
        'appearance',
      ],
      'objeto',
    );
    text(object.id, 'identificação do objeto', 120);
    if (objectIds.has(object.id)) invalid('objeto duplicado');
    objectIds.add(object.id);
    oneOf(object.type, new Set(FLOOR_OBJECT_TYPES), 'tipo do objeto');
    if (object.label !== undefined && object.label !== null)
      text(object.label, 'nome do objeto', 80, true);
    number(object.x, 'posição X', -20000, 20000);
    number(object.y, 'posição Y', -20000, 20000);
    number(object.width, 'largura do objeto', 1, 5000);
    number(object.height, 'profundidade do objeto', 1, 5000);
    number(object.rotation, 'rotação do objeto', -360, 360);
    number(object.zIndex, 'camada do objeto', -1000, 10000, true);
    boolean(object.locked, 'bloqueio do objeto');
    // Appearance is the sole visual namespace. Never persist imported operational metadata.
    keys(record(object.metadata, 'metadados'), [], 'metadados');
    const appearance = record(object.appearance, 'aparência');
    keys(
      appearance,
      [
        'kind',
        'material',
        'color',
        'accent',
        'height',
        'seats',
        'shape',
        'roomId',
        'variant',
        'text',
        'elevation',
        'staff',
      ],
      'aparência',
    );
    oneOf(appearance.kind, KINDS, 'modelo');
    oneOf(appearance.material, MATERIALS, 'material');
    color(appearance.color, 'acabamento');
    color(appearance.accent, 'cor secundária');
    number(appearance.height, 'altura', 0.01, 5);
    number(appearance.seats, 'cadeiras', 0, 16, true);
    oneOf(appearance.shape, new Set(['round', 'square', 'rect']), 'formato');
    if (
      typeof appearance.roomId !== 'string' ||
      !roomIds.has(appearance.roomId)
    )
      invalid('ambiente do objeto');
    if (appearance.variant !== undefined) {
      text(appearance.variant, 'variante', 80);
      if (
        !Object.hasOwn(VARIANT_KINDS, appearance.variant) ||
        VARIANT_KINDS[appearance.variant] !== appearance.kind
      )
        invalid('variante do modelo');
    }
    if (appearance.text !== undefined)
      text(appearance.text, 'texto da peça', 80, true);
    if (appearance.elevation !== undefined)
      number(appearance.elevation, 'elevação', 0, 5);
    if (appearance.staff !== undefined) {
      const staff = record(appearance.staff, 'personagem');
      keys(
        staff,
        [
          'visible',
          'uniform',
          'side',
          'offset',
          'animated',
          'placement',
          'x',
          'z',
          'rotation',
        ],
        'personagem',
      );
      for (const name of ['visible', 'animated'])
        if (staff[name] !== undefined)
          boolean(staff[name], `personagem.${name}`);
      if (staff.uniform !== undefined) color(staff.uniform, 'uniforme');
      if (staff.side !== undefined)
        oneOf(
          staff.side,
          new Set(['auto', 'front', 'back']),
          'lado do personagem',
        );
      if (staff.offset !== undefined)
        number(staff.offset, 'deslocamento do personagem', -5, 5);
      if (staff.placement !== undefined)
        oneOf(
          staff.placement,
          new Set(['auto', 'custom']),
          'posição do personagem',
        );
      for (const name of ['x', 'z'])
        if (staff[name] !== undefined)
          number(staff[name], `personagem.${name}`, -50, 50);
      if (staff.rotation !== undefined)
        number(staff.rotation, 'rotação do personagem', 0, 360);
    }
    if (object.tableId !== undefined && object.tableId !== null) {
      text(object.tableId, 'vínculo de mesa', 120);
      if (
        object.type !== 'table' ||
        appearance.kind !== 'table' ||
        tableIds.has(object.tableId)
      )
        invalid('vínculo de mesa duplicado ou incompatível');
      tableIds.add(object.tableId);
    }
  }
  const data = record(layout.data, 'preferências');
  keys(data, ['mawallArcade'], 'preferências');
  if (data.mawallArcade !== undefined) {
    const arcade = record(data.mawallArcade, 'clientes ilustrativos');
    keys(arcade, ['enabled', 'entrances'], 'clientes ilustrativos');
    if (arcade.enabled !== undefined)
      boolean(arcade.enabled, 'animação dos clientes');
    if (arcade.entrances !== undefined) {
      const entrances = record(arcade.entrances, 'entradas');
      if (Object.keys(entrances).length > 20) invalid('entradas');
      for (const [roomId, entry] of Object.entries(entrances)) {
        if (!roomIds.has(roomId)) invalid('ambiente da entrada');
        text(entry, 'porta de entrada', 120);
        if (
          entry !== 'front' &&
          entry !== 'auto' &&
          !layout.objects.some((rawObject) => {
            const object = rawObject as RecordValue;
            const appearance = object.appearance as RecordValue;
            return (
              object.id === entry &&
              appearance.kind === 'door' &&
              appearance.roomId === roomId
            );
          })
        )
          invalid('porta do ambiente');
      }
    }
  }
  return JSON.parse(serialized) as ValidStudioLayout;
}
