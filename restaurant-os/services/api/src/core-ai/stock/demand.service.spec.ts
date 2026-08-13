import { Logger } from '@nestjs/common';
import { DemandService, STOCK_STATE_KEY } from './demand.service';
import { STOCK_VERSION, type StockForecast } from './demand-intel';

describe('DemandService persistence', () => {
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
  type StockRow = { data: StockForecast; createdAt: Date } | null;

  function forecast(computedAt: string): StockForecast {
    return {
      version: STOCK_VERSION,
      computedAt,
      windowDays: 30,
      ingredientsSampled: 0,
      atRisk: 0,
      ruptureDays: 2,
      targetDays: 7,
      items: [],
    };
  }

  function build(current: StockForecast | null = null) {
    let upsertInput: UpsertInput | null = null;
    const upsert = jest.fn((input: UpsertInput) => {
      upsertInput = input;
      return Promise.resolve({ id: 'stock' });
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
    let legacyRow: StockRow = null;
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
      ingredient: { findMany: jest.fn().mockResolvedValue([]) },
      recipe: { findMany: jest.fn().mockResolvedValue([]) },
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
      service: new DemandService(prisma as never),
      prisma,
      tx,
      upsert,
      getUpsertInput: () => upsertInput,
      getLegacyLookup: () => legacyLookup,
      setLegacyRow: (row: StockRow) => {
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
      stateKey: STOCK_STATE_KEY,
    });
    expect(getUpsertInput()?.create.stateKey).toBe(STOCK_STATE_KEY);
  });

  it('devolve o forecast mais novo sem sobrescrevê-lo', async () => {
    const newer = forecast('2026-07-14T13:00:00.000Z');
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
    const legacy = forecast('2026-07-14T12:00:00.000Z');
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
    const legacy = forecast('2026-07-14T01:00:00.000Z');
    const { service, setLegacyRow } = build();
    setLegacyRow({
      data: legacy,
      createdAt: new Date('2026-07-14T01:00:00.000Z'),
    });
    jest
      .spyOn(service, 'computeAndStore')
      .mockRejectedValue(new Error('secret-stock-sentinel'));

    await expect(
      service.latest(tenantId, branchId, new Date('2026-07-14T12:00:00.000Z'), {
        throwOnFailure: true,
      }),
    ).rejects.toThrow('secret-stock-sentinel');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"core_ai_stock_refresh_failed"'),
    );
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('secret-stock-sentinel'),
    );
    warnSpy.mockRestore();
  });
});
