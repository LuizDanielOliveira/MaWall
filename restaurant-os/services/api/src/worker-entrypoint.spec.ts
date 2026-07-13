import { startWorker } from './worker-entrypoint';

describe('worker entrypoint', () => {
  it('starts telemetry before importing the worker application', async () => {
    const order: string[] = [];
    const telemetry = {
      enabled: true,
      shutdown: jest.fn().mockResolvedValue(undefined),
    };
    const application = { close: jest.fn().mockResolvedValue(undefined) };
    const shutdown = { dispose: jest.fn(), shutdown: jest.fn() };
    const environment: NodeJS.ProcessEnv = {
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_MODE: 'auto',
    };
    const startTracing = jest.fn(() => {
      order.push('telemetry');
      return telemetry;
    });
    const loadWorker = jest.fn(() => {
      order.push('import');
      return Promise.resolve({
        bootstrapWorker: jest.fn(() => {
          order.push('bootstrap');
          return Promise.resolve(application);
        }),
      });
    });
    const installShutdown = jest.fn(() => shutdown);

    await startWorker(environment, {
      installShutdown,
      loadWorker,
      startTracing,
    });

    expect(order).toEqual(['telemetry', 'import', 'bootstrap']);
    expect(environment).toMatchObject({
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_MODE: 'queue',
      OTEL_SERVICE_NAME: 'restaurant-os-worker',
    });
    expect(installShutdown).toHaveBeenCalledWith(application, telemetry, {
      component: 'worker',
    });
  });

  it('flushes telemetry when worker bootstrap fails', async () => {
    const shutdown = jest.fn().mockResolvedValue(undefined);

    await expect(
      startWorker(
        {},
        {
          startTracing: () => ({ enabled: true, shutdown }),
          loadWorker: () => Promise.reject(new Error('bootstrap failed')),
        },
      ),
    ).rejects.toThrow('bootstrap failed');
    expect(shutdown).toHaveBeenCalledTimes(1);
  });
});
