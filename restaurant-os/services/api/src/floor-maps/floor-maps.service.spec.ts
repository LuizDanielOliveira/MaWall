import type { JwtPayload } from '../auth/auth.types';
import { encodeIdempotencyCommandReceipt } from '../domain-events/idempotency-command-receipt';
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

  it('first save of a provisioned (empty) map returns a result the idempotency receipt can encode', async () => {
    // Regressao do 500 em producao: planta recem-provisionada (versao 1, zero
    // FloorObject) salva pela primeira vez. O caminho HTTP embrulha saveLayout
    // no kernel idempotente, que serializa o RESULTADO para o receipt — e o
    // resultado e a planta relida com campos Decimal do Prisma. O encode
    // precisa aceitar essa forma; antes, TypeError derrubava TODA gravacao.
    class DecimalLike {
      constructor(private readonly text: string) {}
      toJSON() {
        return this.text;
      }
    }
    const decimal = (text: string) => new DecimalLike(text);
    const freshMap = {
      id: 'map-fresh',
      tenantId: user.tenantId,
      branchId: user.branchId,
      version: 1,
      data: { version: 1, width: 900, height: 620 },
      areas: [],
      objects: [] as unknown[],
    };
    const savedObjects = [
      {
        id: 'object-1',
        tableId: 'table-1',
        type: 'table',
        label: 'Mesa 1',
        x: decimal('80'),
        y: decimal('100'),
        width: decimal('86'),
        height: decimal('86'),
        rotation: decimal('0'),
        zIndex: 10,
        locked: false,
        metadata: { shape: 'round' },
        createdAt: new Date('2026-08-15T00:00:00Z'),
        updatedAt: new Date('2026-08-15T00:00:00Z'),
        table: {
          id: 'table-1',
          code: '01',
          name: 'Mesa 1',
          capacity: 4,
          status: 'AVAILABLE',
          currentSessionId: null,
        },
      },
    ];
    const tx = {
      floorMap: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue({ version: 1 }),
      },
      floorObject: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ id: 'object-1' }),
      },
    };
    const prisma = {
      floorMap: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(freshMap)
          .mockResolvedValue({
            ...freshMap,
            version: 2,
            objects: savedObjects,
          }),
      },
      restaurantTable: {
        count: jest.fn().mockResolvedValue(1),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const service = new FloorMapsService(prisma as never, audit as never);

    const result = await service.saveLayout(user, 'map-fresh', {
      expectedVersion: 1,
      objects: [
        {
          tableId: 'table-1',
          type: 'table',
          label: 'Mesa 1',
          x: 80,
          y: 100,
          width: 86,
          height: 86,
          rotation: 0,
          zIndex: 10,
          locked: false,
          metadata: { shape: 'round' },
        },
      ],
      data: { version: 2, width: 900, height: 620 },
    });

    const createdData = (
      tx.floorObject.create.mock.calls[0] as Array<{
        data: { tableId?: string | null; type: string };
      }>
    )[0].data;
    expect(createdData).toMatchObject({ tableId: 'table-1', type: 'table' });
    // O contrato que faltava: o resultado devolvido ao interceptor HTTP e
    // serializavel no receipt idempotente, Decimals e Dates inclusos.
    expect(() =>
      encodeIdempotencyCommandReceipt('command-1', 1, result),
    ).not.toThrow();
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

describe('FloorMapsService single active map', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  } as JwtPayload;

  it('findActive resolve o empate por ordem explicita, nao pela sorte do banco', async () => {
    // findFirst sem orderBy deixava a escolha para o plano do Postgres: com
    // dois mapas ativos, o salao podia carregar a planta VAZIA numa
    // requisicao e a planta com mesas na seguinte, sem erro nenhum.
    const prisma = {
      floorMap: {
        findFirst: jest.fn().mockResolvedValue({ id: 'map-1', objects: [] }),
      },
    };
    const service = new FloorMapsService(
      prisma as never,
      { create: jest.fn() } as never,
    );

    await service.findActive(user);

    expect(prisma.floorMap.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          isActive: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('seedDefault desativa o mapa ativo anterior dentro da MESMA transacao', async () => {
    // Regressao da conta nova: A criou um mapa ativo vazio pelo editor e a
    // tela de B, com autoridade stale, ainda oferecia "Criar salao padrao".
    // O seed nao conferia FloorMap (so mesas), entao nasciam DOIS ativos.
    let tableSequence = 0;
    const tx = {
      kitchenStation: {
        count: jest.fn().mockResolvedValue(2),
        createMany: jest.fn(),
      },
      floorMap: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'map-seeded' }),
      },
      floorArea: { create: jest.fn().mockResolvedValue({ id: 'area-1' }) },
      restaurantTable: {
        create: jest.fn().mockImplementation(() => {
          tableSequence += 1;
          return Promise.resolve({ id: `table-${tableSequence}` });
        }),
      },
      floorObject: { createMany: jest.fn().mockResolvedValue({ count: 11 }) },
    };
    const prisma = {
      restaurantTable: { count: jest.fn().mockResolvedValue(0) },
      floorMap: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'map-seeded', isActive: true, objects: [] }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const service = new FloorMapsService(prisma as never, audit as never);

    const active = await service.seedDefault(user);

    expect(tx.floorMap.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        isActive: true,
      },
      data: { isActive: false },
    });
    // A desativacao e a criacao vivem na MESMA transacao (o mesmo `tx`), logo
    // nenhuma leitura concorrente enxerga dois mapas ativos.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.floorMap.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.floorMap.create.mock.invocationCallOrder[0],
    );
    expect(active).toMatchObject({ id: 'map-seeded' });
  });
});
