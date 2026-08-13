import type { GracefulShutdownController } from './telemetry/graceful-shutdown';
import type { TelemetryHandle } from './telemetry/telemetry';
import { startApi } from './api-entrypoint';

describe('API entrypoint', () => {
  const canaryScopes = JSON.stringify({
    version: 1,
    change_id: 'CHG-20260813-001',
    scopes: [
      {
        tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        action: 'enforce',
      },
    ],
  });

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

  it('falha antes de tracing/Nest se o candidate API ainda possui schedulers', async () => {
    const startTracing = jest.fn();
    const loadApi = jest.fn();

    await expect(
      startApi(
        {
          TENANT_GUARD_MODE: 'canary',
          TENANT_GUARD_CANARY_SCOPES: canaryScopes,
          FLEET_PROCESS_ROLE: 'api',
          BACKGROUND_JOBS_ROLE: 'api',
          BACKGROUND_JOBS_MODE: 'queue',
          BACKGROUND_JOB_SCHEDULERS_ENABLED: 'true',
          KAFKA_CONSUMER_ENABLED: 'false',
        },
        { startTracing, loadApi },
      ),
    ).rejects.toMatchObject({
      code: 'TENANT_GUARD_CANARY_PROCESS_UNSAFE',
    });
    expect(startTracing).not.toHaveBeenCalled();
    expect(loadApi).not.toHaveBeenCalled();
  });
});
