import { Logger } from '@nestjs/common';
import {
  bootstrapWorker,
  configureWorkerEnvironment,
} from './worker-bootstrap';

jest.spyOn(Logger, 'log').mockImplementation(() => undefined);

const WORKER_ENV_KEYS = [
  'BACKGROUND_JOBS_ROLE',
  'BACKGROUND_JOBS_MODE',
  'OTEL_SERVICE_NAME',
  'OUTBOX_RELAY_ENABLED',
  'LOAD_MONITOR_ENABLED',
  'PATTERN_MONITOR_ENABLED',
  'OUTCOME_MONITOR_ENABLED',
  'CONSOLIDATION_MONITOR_ENABLED',
  'INITIATIVE_MONITOR_ENABLED',
  'ALERTS_ENGINE_ENABLED',
] as const;

describe('worker bootstrap', () => {
  const originalEnvironment = Object.fromEntries(
    WORKER_ENV_KEYS.map((key) => [key, process.env[key]]),
  );

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of WORKER_ENV_KEYS) delete process.env[key];
  });

  afterAll(() => {
    for (const key of WORKER_ENV_KEYS) {
      const originalValue = originalEnvironment[key];
      if (originalValue === undefined) delete process.env[key];
      else process.env[key] = originalValue;
    }
  });

  it('configures the dedicated role without rewriting queue kill switches', () => {
    const environment: NodeJS.ProcessEnv = {};

    configureWorkerEnvironment(environment);

    expect(environment).toEqual({
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_MODE: 'queue',
      OTEL_SERVICE_NAME: 'restaurant-os-worker',
    });
  });

  it('preserves operational kill switches for consumer revalidation', () => {
    const environment: NodeJS.ProcessEnv = {
      LOAD_MONITOR_ENABLED: 'true',
      ALERTS_ENGINE_ENABLED: 'false',
    };

    configureWorkerEnvironment(environment);

    expect(environment.LOAD_MONITOR_ENABLED).toBe('true');
    expect(environment.ALERTS_ENGINE_ENABLED).toBe('false');
  });

  it('preserves Sinapse kill switches for consumer revalidation', () => {
    const environment: NodeJS.ProcessEnv = {
      PATTERN_MONITOR_ENABLED: 'true',
      OUTCOME_MONITOR_ENABLED: 'false',
      CONSOLIDATION_MONITOR_ENABLED: 'true',
      INITIATIVE_MONITOR_ENABLED: 'false',
    };

    configureWorkerEnvironment(environment);

    expect(environment.PATTERN_MONITOR_ENABLED).toBe('true');
    expect(environment.OUTCOME_MONITOR_ENABLED).toBe('false');
    expect(environment.CONSOLIDATION_MONITOR_ENABLED).toBe('true');
    expect(environment.INITIATIVE_MONITOR_ENABLED).toBe('false');
  });

  it('sets the worker environment before loading AppModule', async () => {
    const close = jest.fn().mockResolvedValue(undefined);
    const createApplicationContext = jest.fn().mockResolvedValue({
      close,
    });

    let roleSeenDuringImport: string | undefined;
    let modeSeenDuringImport: string | undefined;
    class TestAppModule {}

    const loadAppModule = jest.fn(() => {
      roleSeenDuringImport = process.env.BACKGROUND_JOBS_ROLE;
      modeSeenDuringImport = process.env.BACKGROUND_JOBS_MODE;
      return Promise.resolve({ AppModule: TestAppModule });
    });

    await bootstrapWorker(loadAppModule, createApplicationContext);

    expect(roleSeenDuringImport).toBe('worker');
    expect(modeSeenDuringImport).toBe('queue');
    expect(createApplicationContext).toHaveBeenCalledWith(
      TestAppModule,
      expect.objectContaining({ logger: expect.any(Object) }),
    );
  });

  it('preserves an explicit off mode while keeping the worker role', () => {
    const environment: NodeJS.ProcessEnv = {
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_MODE: 'off',
    };

    configureWorkerEnvironment(environment);

    expect(environment.BACKGROUND_JOBS_ROLE).toBe('worker');
    expect(environment.BACKGROUND_JOBS_MODE).toBe('off');
  });

  it('does not disable the outbox relay owned by the queue worker', () => {
    const environment: NodeJS.ProcessEnv = {
      OUTBOX_RELAY_ENABLED: 'true',
    };

    configureWorkerEnvironment(environment);

    expect(environment.OUTBOX_RELAY_ENABLED).toBe('true');
    expect(environment.OTEL_SERVICE_NAME).toBe('restaurant-os-worker');
  });
});
