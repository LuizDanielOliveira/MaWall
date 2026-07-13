import { Logger } from '@nestjs/common';
import {
  bootstrapWorker,
  configureWorkerEnvironment,
} from './worker-bootstrap';

jest.spyOn(Logger, 'log').mockImplementation(() => undefined);

const WORKER_ENV_KEYS = [
  'BACKGROUND_JOBS_ROLE',
  'BACKGROUND_JOBS_MODE',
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

  it('configures the dedicated role and disables API-owned timers', () => {
    const environment: NodeJS.ProcessEnv = {};

    configureWorkerEnvironment(environment);

    expect(environment).toEqual({
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_MODE: 'queue',
      OUTBOX_RELAY_ENABLED: 'false',
      LOAD_MONITOR_ENABLED: 'false',
      PATTERN_MONITOR_ENABLED: 'false',
      OUTCOME_MONITOR_ENABLED: 'false',
      CONSOLIDATION_MONITOR_ENABLED: 'false',
      INITIATIVE_MONITOR_ENABLED: 'false',
      ALERTS_ENGINE_ENABLED: 'false',
    });
  });

  it('sets the worker environment before loading AppModule', async () => {
    const enableShutdownHooks = jest.fn();
    const createApplicationContext = jest.fn().mockResolvedValue({
      enableShutdownHooks,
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
    expect(createApplicationContext).toHaveBeenCalledWith(TestAppModule);
    expect(enableShutdownHooks).toHaveBeenCalledTimes(1);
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
});
