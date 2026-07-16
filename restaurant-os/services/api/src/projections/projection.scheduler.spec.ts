import { Logger } from '@nestjs/common';
import {
  isProjectionDatabaseUnavailable,
  ProjectionCatchUpError,
  ProjectionScheduler,
} from './projection.scheduler';

describe('ProjectionScheduler queue semantics', () => {
  let errorLog: jest.SpyInstance;
  let infoLog: jest.SpyInstance;

  beforeEach(() => {
    errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    infoLog = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('continua as outras projecoes e propaga resumo seguro ao worker', async () => {
    const registry = {
      all: jest.fn().mockReturnValue([
        { name: 'orders', handle: jest.fn(), reset: jest.fn() },
        { name: 'bills', handle: jest.fn(), reset: jest.fn() },
      ]),
    };
    const runner = {
      catchUp: jest
        .fn()
        .mockRejectedValueOnce(new Error('database detail'))
        .mockResolvedValueOnce({ applied: 3 }),
    };
    const scheduler = new ProjectionScheduler(
      {
        get: jest.fn((_key: string, fallback: unknown) => fallback),
      } as never,
      registry as never,
      runner as never,
    );

    await expect(scheduler.tick({ throwOnFailure: true })).rejects.toEqual(
      new ProjectionCatchUpError(['orders']),
    );
    expect(runner.catchUp).toHaveBeenCalledTimes(2);
    const serializedLog = JSON.stringify(errorLog.mock.calls);
    expect(serializedLog).toContain('projection_catch_up_failed');
    expect(serializedLog).not.toContain('database detail');
  });

  it('devolve contadores para observabilidade do job', async () => {
    const registry = {
      all: jest
        .fn()
        .mockReturnValue([
          { name: 'orders', handle: jest.fn(), reset: jest.fn() },
        ]),
    };
    const runner = {
      catchUp: jest.fn().mockResolvedValue({ applied: 6 }),
    };
    const scheduler = new ProjectionScheduler(
      {
        get: jest.fn((_key: string, fallback: unknown) => fallback),
      } as never,
      registry as never,
      runner as never,
    );

    await expect(scheduler.tick()).resolves.toEqual({
      projections: 1,
      applied: 6,
      failures: [],
      skipped: false,
    });
  });

  it('interrompe a rodada e aplica gate com backoff quando o banco cai', async () => {
    const projections = Array.from({ length: 6 }, (_, index) => ({
      name: `projection-${index + 1}`,
      handle: jest.fn(),
      reset: jest.fn(),
    }));
    const registry = { all: jest.fn().mockReturnValue(projections) };
    const unavailable = Object.assign(
      new Error('connect ECONNREFUSED C:\\secret\\driver.ts:37'),
      {
        name: 'PrismaClientKnownRequestError',
        code: 'ECONNREFUSED',
      },
    );
    const runner = {
      catchUp: jest
        .fn()
        .mockRejectedValueOnce(unavailable)
        .mockRejectedValueOnce(unavailable)
        .mockResolvedValue({ applied: 1 }),
    };
    const scheduler = new ProjectionScheduler(
      {
        get: jest.fn((_key: string, fallback: unknown) => fallback),
      } as never,
      registry as never,
      runner as never,
    );
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const now = jest.spyOn(Date, 'now').mockReturnValue(10_000);

    await expect(scheduler.tick({ throwOnFailure: true })).rejects.toEqual(
      new ProjectionCatchUpError(['projection-1']),
    );
    expect(runner.catchUp).toHaveBeenCalledTimes(1);

    await expect(scheduler.tick()).resolves.toEqual({
      projections: 0,
      applied: 0,
      failures: [],
      skipped: true,
    });
    expect(runner.catchUp).toHaveBeenCalledTimes(1);

    const outageLog = JSON.stringify(errorLog.mock.calls);
    expect(outageLog).toContain('projection_database_unavailable');
    expect(outageLog).toContain('ECONNREFUSED');
    expect(outageLog).not.toContain('secret');
    expect(errorLog).toHaveBeenCalledTimes(1);

    // Retry gerenciado por BullMQ nunca vira sucesso skipped: ele ignora o
    // gate local e preserva a semantica de falha/retry do worker.
    await expect(scheduler.tick({ throwOnFailure: true })).rejects.toEqual(
      new ProjectionCatchUpError(['projection-1']),
    );
    expect(runner.catchUp).toHaveBeenCalledTimes(2);
    expect(errorLog).toHaveBeenCalledTimes(1);

    now.mockReturnValue(20_001);
    await expect(scheduler.tick()).resolves.toEqual({
      projections: 6,
      applied: 6,
      failures: [],
      skipped: false,
    });
    expect(runner.catchUp).toHaveBeenCalledTimes(8);
    expect(infoLog).toHaveBeenCalledWith(
      expect.stringContaining('projection_database_recovered'),
    );
    expect(infoLog).toHaveBeenCalledTimes(1);
  });

  it('reconhece indisponibilidade aninhada do adapter sem classificar erro funcional', () => {
    expect(
      isProjectionDatabaseUnavailable({
        meta: {
          driverAdapterError: {
            cause: { kind: 'ConnectionError', originalCode: 'ECONNREFUSED' },
          },
        },
      }),
    ).toBe(true);
    expect(
      isProjectionDatabaseUnavailable(
        Object.assign(new Error('constraint violation'), { code: 'P2002' }),
      ),
    ).toBe(false);
  });
});
