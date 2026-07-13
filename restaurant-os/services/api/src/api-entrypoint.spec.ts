import type { GracefulShutdownController } from './telemetry/graceful-shutdown';
import type { TelemetryHandle } from './telemetry/telemetry';
import { startApi } from './api-entrypoint';

describe('API entrypoint', () => {
  it('inicia tracing antes de importar Nest e AppModule', async () => {
    const order: string[] = [];
    const telemetry: TelemetryHandle = {
      enabled: true,
      shutdown: jest.fn().mockResolvedValue(undefined),
    };
    const application = { close: jest.fn().mockResolvedValue(undefined) };
    const shutdown = {
      dispose: jest.fn(),
      shutdown: jest.fn(),
    } as GracefulShutdownController;

    await startApi(process.env, {
      startTracing: () => {
        order.push('telemetry');
        return telemetry;
      },
      loadApi: () => {
        order.push('import');
        return Promise.resolve({
          bootstrapApi: () => {
            order.push('bootstrap');
            return Promise.resolve(application);
          },
        });
      },
      installShutdown: () => {
        order.push('shutdown-hooks');
        return shutdown;
      },
    });

    expect(order).toEqual([
      'telemetry',
      'import',
      'bootstrap',
      'shutdown-hooks',
    ]);
  });

  it('encerra tracing se o bootstrap da API falhar', async () => {
    const telemetryShutdown = jest.fn().mockResolvedValue(undefined);
    const telemetry: TelemetryHandle = {
      enabled: true,
      shutdown: telemetryShutdown,
    };

    await expect(
      startApi(process.env, {
        startTracing: () => telemetry,
        loadApi: () =>
          Promise.resolve({
            bootstrapApi: () => Promise.reject(new Error('database secret')),
          }),
      }),
    ).rejects.toThrow('database secret');

    expect(telemetryShutdown).toHaveBeenCalledTimes(1);
  });
});
