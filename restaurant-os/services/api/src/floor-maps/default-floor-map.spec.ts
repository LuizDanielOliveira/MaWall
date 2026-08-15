import { seedDefaultFloorMap } from './default-floor-map';

/**
 * Kit inicial da planta: conta nova nasce com a MESMA forma do gabarito demo —
 * mapa ativo, area principal, mesas E os FloorObject vinculados (mesa a mesa)
 * mais os objetos fixos. Antes, o provisionamento gravava so a geometria
 * legada em `data.objects` e nenhuma linha de FloorObject: a planta abria
 * pelo fallback legado, mas a conta nao tinha o que toda conta nova deve ter.
 */
describe('seedDefaultFloorMap', () => {
  function harness(existingStations = 0) {
    let tableSequence = 0;
    const tx = {
      kitchenStation: {
        count: jest.fn().mockResolvedValue(existingStations),
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      floorMap: {
        create: jest.fn().mockResolvedValue({ id: 'map-1' }),
      },
      floorArea: {
        create: jest.fn().mockResolvedValue({ id: 'area-1' }),
      },
      restaurantTable: {
        create: jest.fn().mockImplementation(() => {
          tableSequence += 1;
          return Promise.resolve({ id: `table-${tableSequence}` });
        }),
      },
      floorObject: {
        createMany: jest.fn().mockResolvedValue({ count: 11 }),
      },
    };
    return tx;
  }

  it('creates the complete kit: stations, active map, area, linked tables and floor objects', async () => {
    const tx = harness();

    const map = await seedDefaultFloorMap(
      tx as never,
      'tenant-1',
      'branch-1',
      8,
    );

    expect(map).toEqual({ id: 'map-1' });
    expect(tx.kitchenStation.createMany).toHaveBeenCalledTimes(1);
    const mapCreate = (
      tx.floorMap.create.mock.calls[0] as Array<{
        data: { isActive: boolean; version: number };
      }>
    )[0].data;
    expect(mapCreate).toMatchObject({ isActive: true, version: 1 });
    expect(tx.restaurantTable.create).toHaveBeenCalledTimes(8);
    const firstTableCreate = (
      tx.restaurantTable.create.mock.calls[0] as Array<{
        data: { floorAreaId: string; code: string; name: string };
      }>
    )[0].data;
    expect(firstTableCreate).toMatchObject({
      floorAreaId: 'area-1',
      code: '01',
      name: 'Mesa 1',
    });

    const objects = (
      tx.floorObject.createMany.mock.calls[0] as Array<{
        data: Array<{
          type: string;
          tableId?: string;
          label?: string;
          floorMapId: string;
        }>;
      }>
    )[0].data;
    const tableObjects = objects.filter((object) => object.type === 'table');
    const fixedObjects = objects.filter((object) => object.type !== 'table');

    // Cada mesa criada tem exatamente UM objeto vinculado pelo id real.
    expect(tableObjects.map((object) => object.tableId)).toEqual(
      Array.from({ length: 8 }, (_, index) => `table-${index + 1}`),
    );
    expect(tableObjects.every((object) => object.floorMapId === 'map-1')).toBe(
      true,
    );
    // E os fixos do gabarito: bar, cozinha e entrada.
    expect(fixedObjects.map((object) => object.type).sort()).toEqual([
      'bar',
      'entrance',
      'kitchen',
    ]);
  });

  it('does not duplicate kitchen stations when the branch already has them', async () => {
    const tx = harness(2);

    await seedDefaultFloorMap(tx as never, 'tenant-1', 'branch-1', 8);

    expect(tx.kitchenStation.createMany).not.toHaveBeenCalled();
  });
});
