import { installGracefulShutdown } from './graceful-shutdown';

class FakeSignalTarget {
  exitCode?: number;
  readonly handlers = new Map<string, () => void>();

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
    const controller = installGracefulShutdown(application, telemetry, {
      signalTarget: target,
      log,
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
      { signalTarget: new FakeSignalTarget(), log: jest.fn() },
    );

    await expect(controller.shutdown('SIGTERM')).rejects.toThrow(
      'Graceful shutdown failed',
    );
    expect(telemetry.shutdown).toHaveBeenCalledTimes(1);
  });
});
