import type { OperatingProfile } from '../patterns/pattern.service';
import { BackgroundJobLeaseLostError } from '../../background-jobs/background-job-lease.service';
import { ConsolidationService } from './consolidation.service';

const PROFILE: OperatingProfile = {
  version: 2,
  timeZone: 'UTC',
  occupancyMeta: {
    method: 'duration-weighted',
    coverage: 'closed-shift-hours',
    truncated: false,
    sampleDates: {},
  },
  computedAt: '2026-07-13T18:00:00.000Z',
  windowDays: 60,
  sessionsSampled: 80,
  stayByBucket: {},
  stayOverallMin: 80,
  cleaningMedianMin: 6,
  paymentMedianMin: 10,
  prepByStation: {},
  ticketByDaypart: {
    almoco: { avgCents: 3_000, sample: 40 },
    jantar: { avgCents: 5_000, sample: 40 },
  },
  occupancyCurve: {},
};

describe('ConsolidationService (singleton transacional)', () => {
  it('serializa concorrência e não conta retry do mesmo scheduledAt duas vezes', async () => {
    let storedData: unknown;
    const upsert = jest.fn(
      (args: { update: { data: unknown }; create: { data: unknown } }) => {
        storedData = storedData ? args.update.data : args.create.data;
        return { id: 'hypotheses' };
      },
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      aiInsight: {
        findUnique: jest.fn(() =>
          Promise.resolve(storedData ? { data: storedData } : null),
        ),
        upsert,
      },
    };
    let transactionQueue = Promise.resolve();
    const transaction = jest.fn(
      (callback: (client: typeof tx) => Promise<unknown>) => {
        const result = transactionQueue.then(() => callback(tx));
        transactionQueue = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      },
    );
    const prisma = {
      $transaction: transaction,
      aiInsight: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const patterns = { getProfile: jest.fn().mockResolvedValue(PROFILE) };
    const service = new ConsolidationService(
      prisma as never,
      patterns as never,
    );
    const scheduledAt = new Date('2026-07-13T20:00:00.000Z');

    const [first, retry] = await Promise.all([
      service.consolidate('tenant-a', 'branch-a', scheduledAt),
      service.consolidate('tenant-a', 'branch-a', scheduledAt),
    ]);

    expect(first.items).toEqual(retry.items);
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.every((item) => item.seenCount === 1)).toBe(true);
    expect([first.disposition, retry.disposition].sort()).toEqual([
      'applied',
      'replayed',
    ]);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 5_000,
      timeout: 30_000,
    });

    const nextRun = await service.consolidate(
      'tenant-a',
      'branch-a',
      new Date('2026-07-14T02:00:00.000Z'),
    );
    expect(nextRun.items.every((item) => item.seenCount === 2)).toBe(true);
    expect(upsert).toHaveBeenCalledTimes(2);

    const outOfOrder = await service.consolidate(
      'tenant-a',
      'branch-a',
      new Date('2026-07-13T23:00:00.000Z'),
    );
    expect(outOfOrder.items).toEqual(nextRun.items);
    expect(outOfOrder.computedAt).toBe(nextRun.computedAt);
    expect(outOfOrder.items.every((item) => item.seenCount === 2)).toBe(true);
    expect(outOfOrder.disposition).toBe('superseded');
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(4);
  });

  it('falha fechado sem perfil valido e nao toca o estado persistido', async () => {
    const transaction = jest.fn();
    const deleteMany = jest.fn();
    const service = new ConsolidationService(
      {
        $transaction: transaction,
        aiInsight: { deleteMany },
      } as never,
      { getProfile: jest.fn().mockResolvedValue(null) } as never,
    );

    await expect(
      service.consolidate(
        'tenant-a',
        'branch-a',
        new Date('2026-07-14T06:00:00.000Z'),
      ),
    ).rejects.toMatchObject({
      name: 'ConsolidationProfileUnavailableError',
    });
    expect(transaction).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('recusa hipoteses e poda quando a lease foi perdida antes do commit', async () => {
    const upsert = jest.fn();
    const deleteMany = jest.fn();
    const tx = {
      $queryRaw: jest.fn(),
      aiInsight: { findUnique: jest.fn(), upsert, deleteMany },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
      aiInsight: { deleteMany },
    };
    const controller = new AbortController();
    const lost = new BackgroundJobLeaseLostError();
    const execution = {
      leaseName: 'sinapse.consolidation.run',
      fence: 3n,
      signal: controller.signal,
      assertOwnedWithin: jest.fn().mockImplementation(() => {
        controller.abort(lost);
        return Promise.reject(lost);
      }),
    };
    const service = new ConsolidationService(
      prisma as never,
      { getProfile: jest.fn().mockResolvedValue(PROFILE) } as never,
    );

    await expect(
      service.consolidate(
        'tenant-a',
        'branch-a',
        new Date('2026-07-14T06:00:00.000Z'),
        execution,
      ),
    ).rejects.toBe(lost);

    expect(execution.assertOwnedWithin).toHaveBeenCalledWith(tx);
    expect(upsert).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('propaga falha de leitura do perfil sem substituir hipoteses por vazio', async () => {
    const transaction = jest.fn();
    const service = new ConsolidationService(
      { $transaction: transaction } as never,
      {
        getProfile: jest
          .fn()
          .mockRejectedValue(new Error('profile storage unavailable')),
      } as never,
    );

    await expect(
      service.consolidate(
        'tenant-a',
        'branch-a',
        new Date('2026-07-14T06:00:00.000Z'),
      ),
    ).rejects.toThrow('profile storage unavailable');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('propaga falha de poda depois do estado para permitir retry recuperavel', async () => {
    const upsert = jest.fn().mockResolvedValue({ id: 'hypotheses' });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      aiInsight: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert,
      },
    };
    const pruneError = new Error('prune storage unavailable');
    const service = new ConsolidationService(
      {
        $transaction: jest.fn(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
        aiInsight: {
          deleteMany: jest.fn().mockRejectedValue(pruneError),
        },
      } as never,
      { getProfile: jest.fn().mockResolvedValue(PROFILE) } as never,
    );

    await expect(
      service.consolidate(
        'tenant-a',
        'branch-a',
        new Date('2026-07-14T06:00:00.000Z'),
      ),
    ).rejects.toBe(pruneError);
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});
