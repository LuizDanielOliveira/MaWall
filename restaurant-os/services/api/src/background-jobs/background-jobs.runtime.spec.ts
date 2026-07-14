import type { ConfigService } from '@nestjs/config';
import {
  resolveBackgroundJobsRuntime,
  shouldConnectOutboxPublisher,
  shouldRunAlertsEngine,
  shouldRunDeadlineMonitor,
  shouldRunLoadMonitor,
  shouldRunOutboxRelay,
  shouldRunProjectionScheduler,
  shouldScheduleAlertsEngine,
  shouldScheduleLoadMonitor,
  shouldScheduleOutboxRelay,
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
    expect(shouldRunLoadMonitor(input)).toBe(false);
    expect(shouldRunAlertsEngine(input)).toBe(false);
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
    expect(shouldRunLoadMonitor(input)).toBe(true);
    expect(shouldRunAlertsEngine(input)).toBe(true);
    expect(shouldScheduleLoadMonitor(input)).toBe(false);
    expect(shouldScheduleAlertsEngine(input)).toBe(false);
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

  it('mantem o relay do outbox inline apenas no fallback local com Kafka', () => {
    const input = config({
      NODE_ENV: 'development',
      KAFKA_BROKERS: 'kafka:9092',
    });

    expect(shouldRunOutboxRelay(input)).toBe(true);
    expect(shouldScheduleOutboxRelay(input)).toBe(false);
  });

  it('delega o relay do outbox para a fila em producao', () => {
    const input = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      KAFKA_BROKERS: 'kafka:9092',
    });

    expect(shouldRunOutboxRelay(input)).toBe(false);
    expect(shouldScheduleOutboxRelay(input)).toBe(true);
    expect(shouldConnectOutboxPublisher(input)).toBe(false);

    const worker = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      KAFKA_BROKERS: 'kafka:9092',
      BACKGROUND_JOBS_ROLE: 'worker',
    });
    expect(shouldConnectOutboxPublisher(worker)).toBe(true);
  });

  it('delega carga e alertas somente para a fila em producao', () => {
    const input = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
    });

    expect(shouldRunLoadMonitor(input)).toBe(false);
    expect(shouldRunAlertsEngine(input)).toBe(false);
    expect(shouldScheduleLoadMonitor(input)).toBe(true);
    expect(shouldScheduleAlertsEngine(input)).toBe(true);
  });

  it('respeita kill switches de carga e alertas na fila', () => {
    const input = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      LOAD_MONITOR_ENABLED: 'false',
      ALERTS_ENGINE_ENABLED: 'false',
    });

    expect(shouldScheduleLoadMonitor(input)).toBe(false);
    expect(shouldScheduleAlertsEngine(input)).toBe(false);
  });

  it('nao agenda relay sem Kafka ou com kill switch', () => {
    expect(
      shouldScheduleOutboxRelay(
        config({
          NODE_ENV: 'production',
          REDIS_URL: 'redis://redis:6379',
        }),
      ),
    ).toBe(false);
    expect(
      shouldScheduleOutboxRelay(
        config({
          NODE_ENV: 'production',
          REDIS_URL: 'redis://redis:6379',
          KAFKA_BROKERS: 'kafka:9092',
          OUTBOX_RELAY_ENABLED: 'false',
        }),
      ),
    ).toBe(false);
  });
});
