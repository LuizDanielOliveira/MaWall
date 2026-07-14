import {
  BackgroundJobLeaseLostError,
  BackgroundJobLeaseService,
} from './background-job-lease.service';

describe('BackgroundJobLeaseService', () => {
  function service(
    responses: Array<unknown>,
    configValues: Record<string, number> = {},
  ) {
    const prisma = {
      $queryRaw: jest.fn().mockImplementation(() => {
        const next = responses.shift();
        return next instanceof Error
          ? Promise.reject(next)
          : Promise.resolve(next ?? []);
      }),
      $transaction: jest.fn(),
    };
    return {
      prisma,
      lease: new BackgroundJobLeaseService(
        prisma as never,
        {
          get: jest.fn(
            (key: string, fallback: number) => configValues[key] ?? fallback,
          ),
        } as never,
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

  it('entrega fence e verifica ownership dentro da transacao do efeito', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ name: 'deadline.scan' }]),
    };
    const operation = jest.fn(
      async (context: {
        leaseName: string;
        fence: bigint;
        signal: AbortSignal;
        assertOwnedWithin(transaction: unknown): Promise<void>;
      }) => {
        expect(context.leaseName).toBe('deadline.scan');
        expect(context.fence).toBe(11n);
        expect(context.signal.aborted).toBe(false);
        await context.assertOwnedWithin(tx);
        return 'fenced';
      },
    );
    const { lease } = service([[{ fence: 11n }], [{ name: 'deadline.scan' }]]);

    await expect(
      lease.runExclusive('deadline.scan', operation as never),
    ).resolves.toEqual({ acquired: true, value: 'fenced' });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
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

  it('aguarda de forma limitada a lease fantasma de uma retomada', async () => {
    const operation = jest.fn().mockResolvedValue('recovered');
    const { lease, prisma } = service([
      [],
      [],
      [{ fence: 9n }],
      [{ name: 'job' }],
    ]);

    await expect(
      lease.runExclusive('sinapse.pattern.refresh', operation, {
        waitForAvailability: true,
        waitTimeoutMs: 50,
        retryIntervalMs: 1,
      }),
    ).resolves.toEqual({ acquired: true, value: 'recovered' });
    expect(operation).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
  });

  it('nao transforma timeout de recuperacao em execucao concluida', async () => {
    const operation = jest.fn();
    const { lease } = service([[], [], [], [], [], []]);

    await expect(
      lease.runExclusive('sinapse.outcome.evaluate', operation, {
        waitForAvailability: true,
        waitTimeoutMs: 3,
        retryIntervalMs: 1,
      }),
    ).resolves.toEqual({ acquired: false });
    expect(operation).not.toHaveBeenCalled();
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

  it('aborta trabalho cooperativo assim que o heartbeat perde ownership', async () => {
    const operation = jest.fn(
      async (context: { signal: AbortSignal }): Promise<void> => {
        await new Promise<void>((resolve) => {
          context.signal.addEventListener('abort', () => resolve(), {
            once: true,
          });
        });
        context.signal.throwIfAborted();
      },
    );
    const { lease } = service([[{ fence: 4n }], [], []], {
      BACKGROUND_JOBS_LEASE_TIMEOUT_MS: 30,
    });

    await expect(
      lease.runExclusive('deadline.scan', operation as never),
    ).rejects.toBeInstanceOf(BackgroundJobLeaseLostError);
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
