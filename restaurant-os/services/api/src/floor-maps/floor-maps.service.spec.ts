import type { JwtPayload } from '../auth/auth.types';
import { FloorMapsService } from './floor-maps.service';

describe('FloorMapsService optimistic layout saves', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  } as JwtPayload;

  function harness(updateCount: number, currentVersion = 7) {
    const tx = {
      floorMap: {
        updateMany: jest.fn().mockResolvedValue({ count: updateCount }),
        findFirst: jest.fn().mockResolvedValue({ version: currentVersion }),
      },
      floorObject: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'object-1' }),
      },
    };
    const savedMap = {
      id: 'map-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      version: currentVersion,
      data: {},
      objects: [],
    };
    const prisma = {
      floorMap: {
        findFirst: jest.fn().mockResolvedValue(savedMap),
      },
      restaurantTable: {
        count: jest.fn(),
      },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };

    return {
      service: new FloorMapsService(prisma as never, audit as never),
      prisma,
      tx,
      audit,
    };
  }

  it('claims the expected version before replacing any layout objects', async () => {
    const { service, tx, audit } = harness(1, 7);

    await service.saveLayout(user, 'map-1', {
      expectedVersion: 7,
      objects: [],
      data: { width: 900, version: 999 },
    });

    expect(tx.floorMap.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'map-1',
        tenantId: user.tenantId,
        branchId: user.branchId,
        version: 7,
      },
      data: {
        version: { increment: 1 },
        data: { width: 900, version: 8, objectsCount: 0 },
      },
    });
    expect(tx.floorMap.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.floorObject.deleteMany.mock.invocationCallOrder[0],
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'floor_map.layout_saved',
        metadata: expect.objectContaining({
          previousVersion: 7,
          version: 8,
        }),
      }),
    );
  });

  it('returns 409 and leaves objects untouched when the version changed', async () => {
    const { service, tx, audit } = harness(0, 8);

    await expect(
      service.saveLayout(user, 'map-1', {
        expectedVersion: 7,
        objects: [],
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'FLOOR_MAP_VERSION_CONFLICT',
        expectedVersion: 7,
        currentVersion: 8,
      }),
    });

    expect(tx.floorObject.deleteMany).not.toHaveBeenCalled();
    expect(tx.floorObject.create).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
  });

  it('keeps layout data and version out of the generic metadata update', async () => {
    const current = {
      id: 'map-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      name: 'Mapa anterior',
      version: 7,
      data: { width: 900 },
    };
    const updated = { ...current, name: 'Sala principal' };
    const tx = {
      floorMap: {
        updateMany: jest.fn(),
        update: jest.fn().mockResolvedValue(updated),
      },
    };
    const prisma = {
      floorMap: { findFirst: jest.fn().mockResolvedValue(current) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const service = new FloorMapsService(prisma as never, audit as never);

    await service.update(user, current.id, {
      name: updated.name,
      data: { width: 1, objects: [] },
    } as never);

    expect(tx.floorMap.update).toHaveBeenCalledWith({
      where: { id: current.id },
      data: { name: updated.name },
    });
  });
});
