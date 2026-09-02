import { startWorker } from './worker-entrypoint';

describe('worker entrypoint', () => {
  it.each([
    ['worker', 'false'],
    ['consumer', 'true'],
  ])(
    'recusa canario no entrypoint %s antes de tracing/Nest',
    async (_profile, consumer) => {
      const startTracing = jest.fn();
      const loadWorker = jest.fn();
      await expect(
        startWorker(
          {
            TENANT_GUARD_MODE: 'canary',
            TENANT_GUARD_CANARY_SCOPES: JSON.stringify({
              version: 1,
              change_id: 'CHG-20260813-001',
              scopes: [
                {
                  tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                  action: 'enforce',
                },
              ],
            }),
            FLEET_PROCESS_ROLE: consumer === 'true' ? 'kafka' : 'critical',
            BACKGROUND_JOBS_MODE: consumer === 'true' ? 'off' : 'queue',
            BACKGROUND_JOB_SCHEDULERS_ENABLED: 'false',
            KAFKA_CONSUMER_ENABLED: consumer,
          },
          { startTracing, loadWorker },
        ),
      ).rejects.toMatchObject({ code: 'TENANT_GUARD_CANARY_API_ONLY' });
      expect(startTracing).not.toHaveBeenCalled();
      expect(loadWorker).not.toHaveBeenCalled();
    },
  );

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
      environment,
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

  it('loga a identidade de release no boot, sem segredo no payload', async () => {
    const bootPayloads: Record<string, unknown>[] = [];
    const logBoot = jest.fn((payload: Record<string, unknown>) => {
      bootPayloads.push(payload);
    });
    const environment: NodeJS.ProcessEnv = {
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_WORKER_LANES: 'critical',
      APP_GIT_SHA: '4fdbbbf561cd6db5883cace22fc64d494e1df585',
      APP_BUILD_AT: '2026-08-06T12:00:00.000Z',
      DATABASE_URL: 'postgresql://app@host:5432/restaurant_os',
    };

    await startWorker(environment, {
      startTracing: () => ({
        enabled: false,
        shutdown: jest.fn().mockResolvedValue(undefined),
      }),
      loadWorker: () =>
        Promise.resolve({
          bootstrapWorker: () =>
            Promise.resolve({ close: jest.fn().mockResolvedValue(undefined) }),
        }),
      installShutdown: () => ({ dispose: jest.fn(), shutdown: jest.fn() }),
      logBoot,
    });

    expect(logBoot).toHaveBeenCalledTimes(1);
    const payload = bootPayloads[0];
    expect(payload).toMatchObject({
      event: 'worker.boot',
      component: 'worker-critical',
      role: 'critical',
      lanes: 'critical',
      commit: '4fdbbbf561cd6db5883cace22fc64d494e1df585',
      commitSource: 'APP_GIT_SHA',
      builtAt: '2026-08-06T12:00:00.000Z',
    });
    expect(payload.configFingerprint).toMatch(/^[0-9a-f]{16}$/);
    // O payload viaja para agregadores de log de terceiros: nenhum valor de
    // conexao ou credencial pode aparecer nele.
    expect(JSON.stringify(payload)).not.toContain('postgresql');
  });

  it('inclui o health server no shutdown do profile Railway', async () => {
    const application = { close: jest.fn().mockResolvedValue(undefined) };
    const health = { close: jest.fn().mockResolvedValue(undefined) };
    const installShutdown = jest.fn(() => ({
      dispose: jest.fn(),
      shutdown: jest.fn(),
    }));
    const environment: NodeJS.ProcessEnv = {
      WORKER_HEALTH_ENABLED: 'true',
      BACKGROUND_JOBS_MODE: 'queue',
    };

    const result = await startWorker(environment, {
      startTracing: () => ({
        enabled: false,
        shutdown: jest.fn().mockResolvedValue(undefined),
      }),
      loadWorker: () =>
        Promise.resolve({
          bootstrapWorker: () => Promise.resolve(application),
        }),
      startHealth: jest.fn().mockResolvedValue(health),
      installShutdown,
    });

    await result.application.close();
    expect(health.close).toHaveBeenCalledTimes(1);
    expect(application.close).toHaveBeenCalledTimes(1);
    expect(installShutdown).toHaveBeenCalledWith(
      result.application,
      expect.any(Object),
      { component: 'worker', environment },
    );
  });
});
