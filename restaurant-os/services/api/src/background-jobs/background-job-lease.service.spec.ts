import {
  BackgroundJobLeaseService,
  backgroundJobLockKey,
} from './background-job-lease.service';

describe('BackgroundJobLeaseService', () => {
  it('gera chaves estaveis e separadas por nome', () => {
    expect(backgroundJobLockKey('projection.catch-up')).toBe(
      backgroundJobLockKey('projection.catch-up'),
    );
    expect(backgroundJobLockKey('projection.catch-up')).not.toBe(
      backgroundJobLockKey('deadline.scan'),
    );
  });

  it('executa somente quando adquire o advisory lock', async () => {
    const operation = jest.fn().mockResolvedValue({ applied: 3 });
    const prisma = {
      $transaction: jest.fn(async (callback: (tx: unknown) => Promise<void>) =>
        callback({
          $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
        }),
      ),
    };
    const service = new BackgroundJobLeaseService(
      prisma as never,
      {
        get: jest.fn((_key: string, fallback: number) => fallback),
      } as never,
    );

    await expect(
      service.runExclusive('projection.catch-up', operation),
    ).resolves.toEqual({ acquired: true, value: { applied: 3 } });
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('coalesce o tick quando outra replica detem o lock', async () => {
    const operation = jest.fn();
    const prisma = {
      $transaction: jest.fn(async (callback: (tx: unknown) => Promise<void>) =>
        callback({
          $queryRaw: jest.fn().mockResolvedValue([{ locked: false }]),
        }),
      ),
    };
    const service = new BackgroundJobLeaseService(
      prisma as never,
      {
        get: jest.fn((_key: string, fallback: number) => fallback),
      } as never,
    );

    await expect(
      service.runExclusive('deadline.scan', operation),
    ).resolves.toEqual({ acquired: false });
    expect(operation).not.toHaveBeenCalled();
  });

  it('propaga falha de infraestrutura para o retry da fila', async () => {
    const service = new BackgroundJobLeaseService(
      {
        $transaction: jest.fn().mockRejectedValue(new Error('db unavailable')),
      } as never,
      {
        get: jest.fn((_key: string, fallback: number) => fallback),
      } as never,
    );

    await expect(
      service.runExclusive('deadline.scan', jest.fn()),
    ).rejects.toThrow('db unavailable');
  });
});
