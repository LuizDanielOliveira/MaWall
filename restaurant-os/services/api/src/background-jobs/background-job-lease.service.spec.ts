import {
  BackgroundJobLeaseLostError,
  BackgroundJobLeaseService,
} from './background-job-lease.service';

describe('BackgroundJobLeaseService', () => {
  function service(responses: Array<unknown>) {
    const prisma = {
      $queryRaw: jest.fn().mockImplementation(() => {
        const next = responses.shift();
        return next instanceof Error
          ? Promise.reject(next)
          : Promise.resolve(next);
      }),
      $transaction: jest.fn(),
    };
    return {
      prisma,
      lease: new BackgroundJobLeaseService(
        prisma as never,
        { get: jest.fn((_key: string, fallback: number) => fallback) } as never,
      ),
    };
  }

  it('executa sem manter transacao ou conexao reservada', async () => {
    const operation = jest.fn().mockResolvedValue({ applied: 3 });
    const { lease, prisma } = service([[{ fence: 7n }], [{ name: 'job' }]]);

    await expect(
      lease.runExclusive('projection.catch-up', operation),
    ).resolves.toEqual({
      acquired: true,
      value: { applied: 3 },
    });
    expect(operation).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('coalesce o tick quando outra replica detem a lease', async () => {
    const operation = jest.fn();
    const { lease, prisma } = service([[]]);

    await expect(
      lease.runExclusive('deadline.scan', operation),
    ).resolves.toEqual({
      acquired: false,
    });
    expect(operation).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('propaga falha de infraestrutura no claim para o retry da fila', async () => {
    const { lease } = service([new Error('db unavailable')]);

    await expect(
      lease.runExclusive('deadline.scan', jest.fn()),
    ).rejects.toThrow('db unavailable');
  });

  it('falha fechado se perde ownership antes de liberar', async () => {
    const { lease } = service([[{ fence: 3n }], []]);

    await expect(
      lease.runExclusive('deadline.scan', jest.fn()),
    ).rejects.toBeInstanceOf(BackgroundJobLeaseLostError);
  });
});
