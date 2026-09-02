import { installGracefulShutdown } from './graceful-shutdown';

class FakeSignalTarget {
  exitCode?: number;
  readonly handlers = new Map<string, () => void>();
  readonly exit = jest.fn();

  once(signal: string, handler: () => void) {
    this.handlers.set(signal, handler);
  }

  removeListener(signal: string, handler: () => void) {
    if (this.handlers.get(signal) === handler) this.handlers.delete(signal);
  }
}

describe('graceful API shutdown', () => {
  it('para a API antes de fazer flush e é idempotente', async () => {
    const order: string[] = [];
    const application = {
      close: jest.fn(() => {
        order.push('application');
        return Promise.resolve();
      }),
    };
    const telemetry = {
      shutdown: jest.fn(() => {
        order.push('telemetry');
        return Promise.resolve();
      }),
    };
    const target = new FakeSignalTarget();
    const log = jest.fn();
    // Sem atraso de drenagem: esta suite prova ordem e idempotencia; a
    // drenagem tem prova propria em graceful-shutdown.draining.spec.ts.
    const controller = installGracefulShutdown(application, telemetry, {
      signalTarget: target,
      log,
      drainDelayMs: 0,
    });

    await Promise.all([
      controller.shutdown('SIGTERM'),
      controller.shutdown('SIGINT'),
    ]);

    expect(order).toEqual(['application', 'telemetry']);
    expect(application.close).toHaveBeenCalledTimes(1);
    expect(telemetry.shutdown).toHaveBeenCalledTimes(1);
    expect(target.handlers.size).toBe(0);
  });

  it('tenta o flush mesmo quando o fechamento da aplicação falha', async () => {
    const telemetry = { shutdown: jest.fn().mockResolvedValue(undefined) };
    const controller = installGracefulShutdown(
      { close: jest.fn().mockRejectedValue(new Error('private SQL error')) },
      telemetry,
      { signalTarget: new FakeSignalTarget(), log: jest.fn(), drainDelayMs: 0 },
    );

    await expect(controller.shutdown('SIGTERM')).rejects.toThrow(
      'Graceful shutdown failed',
    );
    expect(telemetry.shutdown).toHaveBeenCalledTimes(1);
  });

  it('mantem watchdog global e forca saida quando close fica pendente', async () => {
    jest.useFakeTimers();
    const target = new FakeSignalTarget();
    const log = jest.fn();
    const telemetry = { shutdown: jest.fn().mockResolvedValue(undefined) };
    const close = deferred<void>();
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);

    try {
      const controller = installGracefulShutdown(
        { close: jest.fn(() => close.promise) },
        telemetry,
        { signalTarget: target, log, timeoutMs: 300, drainDelayMs: 0 },
      );
      const shutdown = controller.shutdown('SIGTERM');
      const observed = expect(shutdown).rejects.toThrow(
        'Graceful shutdown failed',
      );

      await jest.advanceTimersByTimeAsync(200);
      await observed;
      expect(telemetry.shutdown).toHaveBeenCalledTimes(1);
      expect(target.exit).not.toHaveBeenCalled();

      close.reject(new Error('late private driver error'));
      await jest.advanceTimersByTimeAsync(0);
      expect(unhandled).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(100);
      expect(target.exitCode).toBe(1);
      expect(target.exit).toHaveBeenCalledWith(1);
      expect(log).toHaveBeenCalledWith('api.shutdown.forced', 'SIGTERM');
    } finally {
      process.off('unhandledRejection', unhandled);
      jest.useRealTimers();
    }
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
