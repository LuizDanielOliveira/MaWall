import type { ConfigService } from '@nestjs/config';
import {
  resolveBackgroundJobsRuntime,
  shouldRunDeadlineMonitor,
  shouldRunProjectionScheduler,
} from '../config/runtime-flags';

function config(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}

describe('background jobs runtime', () => {
  it('usa fila e separa producer da API em producao', () => {
    const runtime = resolveBackgroundJobsRuntime(
      config({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://redis:6379',
      }),
    );

    expect(runtime).toMatchObject({
      mode: 'queue',
      role: 'api',
      producer: true,
      consumer: false,
      legacyTimers: false,
    });
  });

  it('falha fechado em producao sem Redis, sem derrubar a API', () => {
    const input = config({ NODE_ENV: 'production' });
    const runtime = resolveBackgroundJobsRuntime(input);

    expect(runtime).toMatchObject({
      mode: 'off',
      reason: 'production-missing-redis',
      producer: false,
      consumer: false,
      legacyTimers: false,
    });
    expect(shouldRunProjectionScheduler(input)).toBe(false);
    expect(shouldRunDeadlineMonitor(input)).toBe(false);
  });

  it('bloqueia inline explicitamente em producao', () => {
    const runtime = resolveBackgroundJobsRuntime(
      config({ NODE_ENV: 'production', BACKGROUND_JOBS_MODE: 'inline' }),
    );

    expect(runtime.mode).toBe('off');
    expect(runtime.reason).toBe('production-inline-blocked');
  });

  it('preserva timers apenas como fallback local', () => {
    const input = config({ NODE_ENV: 'development' });
    const runtime = resolveBackgroundJobsRuntime(input);

    expect(runtime).toMatchObject({
      mode: 'inline',
      role: 'all',
      legacyTimers: true,
    });
    expect(shouldRunProjectionScheduler(input)).toBe(true);
    expect(shouldRunDeadlineMonitor(input)).toBe(true);
  });

  it('respeita kill switch individual no fallback local', () => {
    const input = config({
      NODE_ENV: 'test',
      PROJECTIONS_SCHEDULER_ENABLED: 'false',
      DEADLINE_MONITOR_ENABLED: 'false',
    });

    expect(shouldRunProjectionScheduler(input)).toBe(false);
    expect(shouldRunDeadlineMonitor(input)).toBe(false);
  });
});
