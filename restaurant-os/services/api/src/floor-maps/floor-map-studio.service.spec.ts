import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { FloorMapsService } from './floor-maps.service';

const user = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as JwtPayload;
const layout = () => ({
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
      id: 'graphic-table-1',
      type: 'table',
      tableId: 'table-1',
      label: 'Mesa',
      x: 350,
      y: 250,
      width: 110,
      height: 110,
      rotation: 45,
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
});

function harness() {
  const classicData = { width: 900, height: 620, externalSetting: true };
  const classicObjects = [{ id: 'classic-table-1', x: 100, y: 180 }];
  const state = {
    version: 7,
    studio: null as ReturnType<typeof layout> | null,
    classicData,
    classicObjects,
  };
  const floorMap = {
    findFirst: jest.fn(
      ({
        where,
      }: {
        where: { tenantId: string; branchId: string; id?: string };
      }) =>
        Promise.resolve(
          where.tenantId === user.tenantId &&
            where.branchId === user.branchId &&
            (!where.id || where.id === 'map-1')
            ? {
                id: 'map-1',
                version: state.version,
                data: state.classicData,
                objects: state.classicObjects,
                studio: state.studio ? { layout: state.studio } : null,
              }
            : null,
        ),
    ),
    updateMany: jest.fn(
      ({
        where,
        data,
      }: {
        where: { version: number };
        data: { data?: typeof classicData };
      }) => {
        if (where.version !== state.version)
          return Promise.resolve({ count: 0 });
        state.version++;
        if (data.data) state.classicData = data.data;
        return Promise.resolve({ count: 1 });
      },
    ),
  };
  const floorMapStudio = {
    upsert: jest.fn(
      ({ create }: { create: { layout: ReturnType<typeof layout> } }) => {
        state.studio = structuredClone(create.layout);
        return Promise.resolve({ layout: state.studio });
      },
    ),
  };
  const floorObject = {
    deleteMany: jest.fn(() => {
      state.classicObjects = [];
      return Promise.resolve({ count: 1 });
    }),
    create: jest.fn(),
  };
  const restaurantTable = { count: jest.fn().mockResolvedValue(1) };
  const tx = { floorMap, floorMapStudio, floorObject, restaurantTable };
  const prisma = {
    ...tx,
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => {
        const before = structuredClone(state);
        try {
          return await callback(tx);
        } catch (error) {
          Object.assign(state, before);
          throw error;
        }
      },
    ),
  };
  const audit = {
    create: jest.fn(),
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
  return {
    state,
    tx,
    prisma,
    audit,
    service: new FloorMapsService(prisma as never, audit as never),
  };
}

describe('FloorMap independent studio persistence', () => {
  it('reads both version and related layout through the snapshot transaction client', async () => {
    const document = layout();
    const tx = {
      floorMap: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'map-1',
          version: 7,
          studio: { layout: document },
        }),
      },
    };
    const prisma = {
      floorMap: {
        findFirst: jest
          .fn()
          .mockRejectedValue(new Error('Read escaped its snapshot')),
      },
      $transaction: jest.fn(
        async (read: (client: typeof tx) => Promise<unknown>) => read(tx),
      ),
    };
    const service = new FloorMapsService(prisma as never, {} as never);
    await expect(service.findStudio(user, 'map-1')).resolves.toEqual({
      mapId: 'map-1',
      version: 7,
      layout: document,
    });
    expect(prisma.floorMap.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
    });
    expect(tx.floorMap.findFirst).toHaveBeenCalledWith({
      where: { id: 'map-1', tenantId: user.tenantId, branchId: user.branchId },
      select: { id: true, version: true, studio: { select: { layout: true } } },
    });
  });

  it('returns a confirmed null layout without creating a studio or changing classic geometry', async () => {
    const h = harness();
    await expect(h.service.findStudio(user, 'map-1')).resolves.toEqual({
      mapId: 'map-1',
      version: 7,
      layout: null,
    });
    expect(h.tx.floorMapStudio.upsert).not.toHaveBeenCalled();
    expect(h.tx.floorMap.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
    });
    expect(h.tx.floorMap.findFirst).toHaveBeenCalledWith({
      where: { id: 'map-1', tenantId: user.tenantId, branchId: user.branchId },
      select: { id: true, version: true, studio: { select: { layout: true } } },
    });
  });

  it.each([
    { ...user, tenantId: 'tenant-other' },
    { ...user, branchId: 'branch-other' },
  ])(
    'does not expose or mutate a map from another identity scope',
    async (foreign) => {
      const h = harness();
      await expect(h.service.findStudio(foreign, 'map-1')).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        h.service.saveStudio(foreign, 'map-1', {
          expectedVersion: 7,
          layout: layout(),
        }),
      ).rejects.toThrow(NotFoundException);
      // The scoped GET opens only a read transaction; the forbidden save never does.
      expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(h.tx.floorMapStudio.upsert).not.toHaveBeenCalled();
    },
  );

  it('saves stable graphic IDs and employee preferences while leaving classic data/objects byte-for-byte intact', async () => {
    const h = harness();
    const before = structuredClone(h.state);
    const document = layout();
    const saved = await h.service.saveStudio(user, 'map-1', {
      expectedVersion: 7,
      layout: document,
    });
    expect(saved).toEqual({ mapId: 'map-1', version: 8, layout: document });
    expect(h.state.classicData).toEqual(before.classicData);
    expect(h.state.classicObjects).toEqual(before.classicObjects);
    expect(h.tx.floorObject.deleteMany).not.toHaveBeenCalled();
    expect(h.tx.floorObject.create).not.toHaveBeenCalled();
    expect(h.tx.floorMap.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'map-1',
        tenantId: user.tenantId,
        branchId: user.branchId,
        version: 7,
      },
      data: { version: { increment: 1 } },
    });
    expect(h.tx.restaurantTable.count).toHaveBeenCalledWith({
      where: {
        id: { in: ['table-1'] },
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
    });
    expect(h.audit.createWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        action: 'floor_map.studio_saved',
        entityId: 'map-1',
      }),
    );
    await expect(h.service.findStudio(user, 'map-1')).resolves.toEqual(saved);
  });

  it('rejects a stale 3D save before touching its stored layout', async () => {
    const h = harness();
    h.state.studio = layout();
    const before = structuredClone(h.state);
    await expect(
      h.service.saveStudio(user, 'map-1', {
        expectedVersion: 6,
        layout: { ...layout(), brand: 'stale' },
      }),
    ).rejects.toMatchObject({
      response: { code: 'FLOOR_MAP_VERSION_CONFLICT', currentVersion: 7 },
    });
    expect(h.state).toEqual(before);
    expect(h.tx.floorMapStudio.upsert).not.toHaveBeenCalled();
    expect(h.audit.createWithin).not.toHaveBeenCalled();
  });

  it('rejects unknown/cross-branch table bindings without claiming a version', async () => {
    const h = harness();
    h.tx.restaurantTable.count.mockResolvedValue(0);
    await expect(
      h.service.saveStudio(user, 'map-1', {
        expectedVersion: 7,
        layout: layout(),
      }),
    ).rejects.toThrow(BadRequestException);
    expect(h.tx.floorMap.updateMany).not.toHaveBeenCalled();
    expect(h.tx.floorMapStudio.upsert).not.toHaveBeenCalled();
  });

  it('serializes racing classic and 3D saves through the same version without erasing the other representation', async () => {
    const h = harness();
    await h.service.saveStudio(user, 'map-1', {
      expectedVersion: 7,
      layout: layout(),
    });
    const stored3D = structuredClone(h.state.studio);
    await expect(
      h.service.saveLayout(user, 'map-1', {
        expectedVersion: 7,
        data: {},
        objects: [],
      }),
    ).rejects.toThrow(ConflictException);
    await h.service.saveLayout(user, 'map-1', {
      expectedVersion: 8,
      data: { width: 1000 },
      objects: [],
    });
    expect(h.state.studio).toEqual(stored3D);
    expect(h.tx.floorMapStudio.upsert).toHaveBeenCalledTimes(1);
    await expect(
      h.service.saveStudio(user, 'map-1', {
        expectedVersion: 8,
        layout: layout(),
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('rolls back the graphic upsert and version if the transactional audit fails', async () => {
    const h = harness();
    const before = structuredClone(h.state);
    h.audit.createWithin.mockRejectedValueOnce(new Error('audit failed'));
    await expect(
      h.service.saveStudio(user, 'map-1', {
        expectedVersion: 7,
        layout: layout(),
      }),
    ).rejects.toThrow('audit failed');
    expect(h.state).toEqual(before);
  });
});
