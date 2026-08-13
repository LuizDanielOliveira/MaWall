import { Logger } from '@nestjs/common';
import { MENU_STATE_KEY, MenuIntelService } from './menu-intel.service';
import { MENU_VERSION, type MenuMatrix } from './menu-intel';

describe('MenuIntelService persistence', () => {
  const tenantId = 'tenant-a';
  const branchId = 'branch-a';
  type UpsertInput = {
    where: {
      tenantId_branchId_stateKey: {
        tenantId: string;
        branchId: string;
        stateKey: string;
      };
    };
    create: { stateKey: string };
  };
  type LegacyLookup = { where: { stateKey: null } };
  type MenuRow = { data: MenuMatrix; createdAt: Date } | null;

  function matrix(computedAt: string): MenuMatrix {
    return {
      version: MENU_VERSION,
      computedAt,
      windowDays: 30,
      itemsSampled: 0,
      totalUnits: 0,
      withCost: 0,
      avgMarginCents: 0,
      popularityThreshold: 0,
      items: [],
      byClass: { star: 0, plowhorse: 0, puzzle: 0, dog: 0, unknown: 0 },
    };
  }

  function build(current: MenuMatrix | null = null) {
    let upsertInput: UpsertInput | null = null;
    const upsert = jest.fn((input: UpsertInput) => {
      upsertInput = input;
      return Promise.resolve({ id: 'menu' });
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      aiInsight: {
        findUnique: jest.fn().mockResolvedValue(
          current
            ? {
                data: current,
                createdAt: new Date(current.computedAt),
              }
            : null,
        ),
        findFirst: jest.fn().mockResolvedValue(null),
        upsert,
      },
    };
    let legacyLookup: LegacyLookup | null = null;
    let legacyRow: MenuRow = null;
    const findFirst = jest.fn((input: LegacyLookup) => {
      legacyLookup = input;
      return Promise.resolve(legacyRow);
    });
    const prisma = {
      branch: {
        findUnique: jest.fn().mockResolvedValue({
          id: branchId,
          tenantId,
          locale: 'pt-BR',
          currency: 'BRL',
          timezone: 'America/Sao_Paulo',
        }),
      },
      product: { findMany: jest.fn().mockResolvedValue([]) },
      orderItem: { groupBy: jest.fn().mockResolvedValue([]) },
      aiInsight: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst,
      },
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    return {
      service: new MenuIntelService(prisma as never),
      prisma,
      tx,
      upsert,
      getUpsertInput: () => upsertInput,
      getLegacyLookup: () => legacyLookup,
      setLegacyRow: (row: MenuRow) => {
        legacyRow = row;
      },
    };
  }

  it('faz upsert keyed dentro de advisory xact lock', async () => {
    const { service, tx, getUpsertInput } = build();
    const now = new Date('2026-07-14T12:00:00.000Z');

    await expect(
      service.computeAndStore(tenantId, branchId, now),
    ).resolves.toMatchObject({
      computedAt: now.toISOString(),
    });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(getUpsertInput()?.where.tenantId_branchId_stateKey).toEqual({
      tenantId,
      branchId,
      stateKey: MENU_STATE_KEY,
    });
    expect(getUpsertInput()?.create.stateKey).toBe(MENU_STATE_KEY);
  });

  it('devolve a matriz mais nova sem sobrescrevê-la', async () => {
    const newer = matrix('2026-07-14T13:00:00.000Z');
    const { service, upsert } = build(newer);

    await expect(
      service.computeAndStore(
        tenantId,
        branchId,
        new Date('2026-07-14T12:00:00.000Z'),
      ),
    ).resolves.toEqual(newer);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('usa a linha legada enquanto o singleton keyed ainda não existe', async () => {
    const legacy = matrix('2026-07-14T12:00:00.000Z');
    const { service, getLegacyLookup, setLegacyRow } = build();
    setLegacyRow({
      data: legacy,
      createdAt: new Date('2026-07-14T12:00:00.000Z'),
    });

    await expect(
      service.latest(tenantId, branchId, new Date('2026-07-14T12:01:00.000Z')),
    ).resolves.toEqual(legacy);
    expect(getLegacyLookup()?.where.stateKey).toBeNull();
  });

  it('relança falha de refresh somente quando o worker pede modo estrito', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const legacy = matrix('2026-07-14T01:00:00.000Z');
    const { service, setLegacyRow } = build();
    setLegacyRow({
      data: legacy,
      createdAt: new Date('2026-07-14T01:00:00.000Z'),
    });
    jest
      .spyOn(service, 'computeAndStore')
      .mockRejectedValue(new Error('secret-menu-sentinel'));

    await expect(
      service.latest(tenantId, branchId, new Date('2026-07-14T12:00:00.000Z'), {
        throwOnFailure: true,
      }),
    ).rejects.toThrow('secret-menu-sentinel');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"core_ai_menu_refresh_failed"'),
    );
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('secret-menu-sentinel'),
    );
    warnSpy.mockRestore();
  });
});
