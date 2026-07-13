import { Logger } from '@nestjs/common';
import { LeaderLockService } from './leader-lock.service';

describe('LeaderLockService', () => {
  let debugSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    debugSpy = jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    debugSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('falha fechado quando não consegue confirmar a trava', async () => {
    const transaction = jest.fn().mockRejectedValue(
      Object.assign(new Error('database offline'), {
        code: 'ECONNREFUSED',
      }),
    );
    const callback = jest.fn().mockResolvedValue(undefined);
    const service = new LeaderLockService(
      { $transaction: transaction } as never,
      { get: jest.fn().mockReturnValue('true') } as never,
    );

    await expect(
      service.runExclusive('pattern-monitor', callback),
    ).resolves.toBe(false);

    expect(callback).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('tick ignorado'),
    );
  });

  it('não executa quando outra réplica já possui a trava', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ locked: false }]);
    const transaction = jest.fn(
      async (
        operation: (tx: { $queryRaw: typeof queryRaw }) => Promise<void>,
      ) => operation({ $queryRaw: queryRaw }),
    );
    const callback = jest.fn().mockResolvedValue(undefined);
    const service = new LeaderLockService(
      { $transaction: transaction } as never,
      { get: jest.fn().mockReturnValue('true') } as never,
    );

    await expect(
      service.runExclusive('pattern-monitor', callback),
    ).resolves.toBe(false);

    expect(callback).not.toHaveBeenCalled();
  });

  it('propaga falha do worker após adquirir a trava sem repetir o callback', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
    const transaction = jest.fn(
      async (
        operation: (tx: { $queryRaw: typeof queryRaw }) => Promise<void>,
      ) => operation({ $queryRaw: queryRaw }),
    );
    const callback = jest.fn().mockRejectedValue(new Error('worker failed'));
    const service = new LeaderLockService(
      { $transaction: transaction } as never,
      { get: jest.fn().mockReturnValue('true') } as never,
    );

    await expect(
      service.runExclusive('pattern-monitor', callback),
    ).rejects.toThrow('worker failed');

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('executa diretamente apenas quando a trava foi desabilitada de forma explícita', async () => {
    const callback = jest.fn().mockResolvedValue(undefined);
    const service = new LeaderLockService(
      { $transaction: jest.fn() } as never,
      { get: jest.fn().mockReturnValue('false') } as never,
    );

    await expect(
      service.runExclusive('pattern-monitor', callback),
    ).resolves.toBe(true);

    expect(callback).toHaveBeenCalledTimes(1);
  });
});
