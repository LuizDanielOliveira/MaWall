import type { ConfigService } from '@nestjs/config';
import {
  resolveBackgroundJobsRuntime,
  shouldConnectOutboxPublisher,
  shouldRunAlertsEngine,
  shouldRunConsolidationMonitor,
  shouldRunDeadlineMonitor,
  shouldRunInitiativeMonitor,
  shouldRunLoadMonitor,
  shouldRunOutcomeMonitor,
  shouldRunOutboxRelay,
  shouldRunPatternMonitor,
  shouldRunProjectionScheduler,
  shouldScheduleAlertsEngine,
  shouldScheduleConsolidationMonitor,
  shouldScheduleInitiativeMonitor,
  shouldScheduleLoadMonitor,
  shouldScheduleOutcomeMonitor,
  shouldScheduleOutboxRelay,
  shouldSchedulePatternMonitor,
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
    expect(shouldRunPatternMonitor(input)).toBe(false);
    expect(shouldRunOutcomeMonitor(input)).toBe(false);
    expect(shouldRunConsolidationMonitor(input)).toBe(false);
    expect(shouldRunInitiativeMonitor(input)).toBe(false);
  });

  it('bloqueia inline explicitamente em producao', () => {
    const runtime = resolveBackgroundJobsRuntime(
      config({ NODE_ENV: 'production', BACKGROUND_JOBS_MODE: 'inline' }),
    );

    expect(runtime.mode).toBe('off');
    expect(runtime.reason).toBe('production-inline-blocked');
  });

  it('preserva timers apenas como fallback local', () => {
    const input = config({
      NODE_ENV: 'development',
      AI_MODE: 'read-only',
      AI_PROVIDER: 'openai',
    });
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
    expect(shouldRunPatternMonitor(input)).toBe(true);
    expect(shouldRunOutcomeMonitor(input)).toBe(true);
    expect(shouldRunConsolidationMonitor(input)).toBe(true);
    expect(shouldRunInitiativeMonitor(input)).toBe(false);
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

  it('falha fechado quando Kafka fica apenas no outbound e nao na API producer', () => {
    const api = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      BACKGROUND_JOBS_ROLE: 'api',
      KAFKA_ENABLED: 'false',
      OUTBOX_RELAY_ENABLED: 'false',
    });
    const outbound = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      BACKGROUND_JOBS_ROLE: 'worker',
      KAFKA_ENABLED: 'true',
      KAFKA_BROKERS: 'restaurant-os-kafka.railway.internal:9092',
      OUTBOX_RELAY_ENABLED: 'true',
    });

    expect(resolveBackgroundJobsRuntime(api).producer).toBe(true);
    expect(shouldScheduleOutboxRelay(api)).toBe(false);
    expect(resolveBackgroundJobsRuntime(outbound).producer).toBe(false);
    expect(resolveBackgroundJobsRuntime(outbound).consumer).toBe(true);
    expect(shouldConnectOutboxPublisher(outbound)).toBe(true);
    expect(shouldScheduleOutboxRelay(outbound)).toBe(true);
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

  it('nao agenda ciclos da Sinapse no beta de producao mesmo com opt-ins crus', () => {
    const input = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      PATTERN_MONITOR_ENABLED: 'true',
      OUTCOME_MONITOR_ENABLED: 'true',
      CONSOLIDATION_MONITOR_ENABLED: 'true',
      AI_MODE: 'autonomous',
      AI_PROVIDER: 'openai',
    });

    expect(shouldRunPatternMonitor(input)).toBe(false);
    expect(shouldRunOutcomeMonitor(input)).toBe(false);
    expect(shouldRunConsolidationMonitor(input)).toBe(false);
    expect(shouldSchedulePatternMonitor(input)).toBe(false);
    expect(shouldScheduleOutcomeMonitor(input)).toBe(false);
    expect(shouldScheduleConsolidationMonitor(input)).toBe(false);
  });

  it('nao transforma auto em rollout implicito da Sinapse na fila', () => {
    const input = config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      PATTERN_MONITOR_ENABLED: 'auto',
      OUTCOME_MONITOR_ENABLED: 'auto',
      CONSOLIDATION_MONITOR_ENABLED: 'auto',
    });

    expect(shouldSchedulePatternMonitor(input)).toBe(false);
    expect(shouldScheduleOutcomeMonitor(input)).toBe(false);
    expect(shouldScheduleConsolidationMonitor(input)).toBe(false);
  });

  it('mantem Initiative sob duplo opt-in explicito', () => {
    const base = {
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      INITIATIVE_MONITOR_ENABLED: 'true',
    };
    expect(shouldScheduleInitiativeMonitor(config(base))).toBe(false);
    expect(
      shouldScheduleInitiativeMonitor(
        config({
          ...base,
          INITIATIVE_ROLLOUT_ENABLED: 'true',
          AI_MODE: 'autonomous',
          AI_PROVIDER: 'openai',
        }),
      ),
    ).toBe(false);
    expect(
      shouldRunInitiativeMonitor(
        config({
          NODE_ENV: 'development',
          INITIATIVE_MONITOR_ENABLED: 'true',
          INITIATIVE_ROLLOUT_ENABLED: 'true',
          AI_MODE: 'autonomous',
          AI_PROVIDER: 'openai',
        }),
      ),
    ).toBe(true);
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
