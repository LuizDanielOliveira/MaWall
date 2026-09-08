import { BadRequestException } from '@nestjs/common';
import { validateStudioLayout } from './floor-map-studio-layout';

function fixture() {
  return {
    schema: 1,
    brightness: 1.15,
    brand: 'Mawall',
    data: {},
    rooms: [
      {
        id: 'main',
        name: 'Salão',
        width: 1400,
        depth: 900,
        floor: 'walnut',
        wallColor: '#343531',
        boundary: true,
      },
    ],
    objects: [
      {
        id: 'table-graphic',
        type: 'table',
        tableId: 'table-1',
        label: 'Mesa',
        x: 300,
        y: 250,
        width: 110,
        height: 110,
        rotation: 0,
        zIndex: 10,
        locked: false,
        metadata: {},
        appearance: {
          kind: 'table',
          material: 'marble',
          color: '#d6d3c6',
          accent: '#55684f',
          height: 0.76,
          seats: 4,
          shape: 'round',
          roomId: 'main',
        },
      },
    ],
  };
}

function replaceAt(root: unknown, path: string, value: unknown) {
  const parts = path.split('.');
  let current = root as Record<string, unknown>;
  for (const part of parts.slice(0, -1))
    current = current[part] as Record<string, unknown>;
  current[parts.at(-1)!] = value;
}

describe('Optional 3D layout boundary', () => {
  it('returns an independent JSON graphic document without altering the input', () => {
    const original = fixture();
    const layout = validateStudioLayout(original);
    expect(layout).toEqual(original);
    expect(layout).not.toBe(original);
    layout.objects[0].x = 700;
    expect(original.objects[0].x).toBe(300);
  });

  it.each([
    ['objects.0.employeeId', 'employee-1'],
    ['objects.0.metadata', { bill: { totalCents: 100 } }],
    ['objects.0.appearance.assetId', 'local-glb'],
    ['objects.0.appearance.staff', { employeeId: 'real-employee' }],
    ['data', { payments: [] }],
    ['mapId', 'other-map'],
    ['baseVersion', 99],
    ['tenantId', 'other-tenant'],
    ['objects.0.tableId', ''],
    ['objects.0.x', NaN],
    ['objects.0.y', Infinity],
    ['objects.0.width', 0],
    ['objects.0.height', 5001],
    ['objects.0.rotation', 361],
    ['objects.0.zIndex', 1.5],
    ['objects.0.type', 'payment'],
    ['objects.0.appearance.height', 5.1],
    ['objects.0.appearance.seats', 1.5],
    ['objects.0.appearance.color', 'url(javascript:alert(1))'],
    ['objects.0.appearance.roomId', 'missing'],
    ['objects.0.appearance.kind', 'employee'],
    ['objects.0.appearance.staff', { placement: 'custom', x: 51 }],
    ['rooms.0.width', 6001],
    ['rooms.0.boundary', 'true'],
    ['brightness', 0.49],
    ['schema', 2],
  ])('rejects invalid or operational field %s', (path, value) => {
    const layout = fixture();
    replaceAt(layout, path as string, value);
    expect(() => validateStudioLayout(layout)).toThrow(BadRequestException);
  });

  it('accepts persistent staff placement, rotations and visual animation preferences', () => {
    const layout = fixture();
    replaceAt(layout, 'objects.0.appearance.staff', {
      visible: true,
      uniform: '#e9e4d5',
      side: 'back',
      offset: 1.3,
      animated: true,
      placement: 'custom',
      x: -0.55,
      z: 1.25,
      rotation: 135,
    });
    expect(validateStudioLayout(layout)).toEqual(layout);
  });

  it('rejects duplicate object/room identities and duplicate or incompatible table links', () => {
    const duplicateObject = fixture();
    duplicateObject.objects.push(structuredClone(duplicateObject.objects[0]));
    expect(() => validateStudioLayout(duplicateObject)).toThrow();
    duplicateObject.objects[1].id = 'another-graphic';
    expect(() => validateStudioLayout(duplicateObject)).toThrow();
    const duplicateRoom = fixture();
    duplicateRoom.rooms.push(structuredClone(duplicateRoom.rooms[0]));
    expect(() => validateStudioLayout(duplicateRoom)).toThrow();
    const wrongKind = fixture();
    wrongKind.objects[0].appearance.kind = 'kitchen';
    expect(() => validateStudioLayout(wrongKind)).toThrow();
  });

  it('accepts 500 objects and 20 rooms, rejects larger arrays', () => {
    const layout = fixture();
    const source = structuredClone(layout.objects[0]);
    layout.objects = Array.from({ length: 500 }, (_, i) => ({
      ...structuredClone(source),
      id: `object-${i}`,
      tableId: `table-${i}`,
    }));
    layout.rooms = Array.from({ length: 20 }, (_, i) => ({
      ...layout.rooms[0],
      id: i ? `room-${i}` : 'main',
    }));
    expect(validateStudioLayout(layout).objects).toHaveLength(500);
    layout.objects.push({ ...source, id: 'object-501', tableId: 'table-501' });
    expect(() => validateStudioLayout(layout)).toThrow();
    layout.objects.pop();
    layout.rooms.push({ ...layout.rooms[0], id: 'room-21' });
    expect(() => validateStudioLayout(layout)).toThrow();
  });

  it('caps byte size before processing nested payloads', () => {
    const layout = fixture();
    layout.brand = 'á'.repeat(400_000);
    expect(() => validateStudioLayout(layout)).toThrow('768 KB');
  });
});
