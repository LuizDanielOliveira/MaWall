import { Logger } from '@nestjs/common';
import {
  ProjectionCatchUpError,
  ProjectionScheduler,
} from './projection.scheduler';

describe('ProjectionScheduler queue semantics', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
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
});
