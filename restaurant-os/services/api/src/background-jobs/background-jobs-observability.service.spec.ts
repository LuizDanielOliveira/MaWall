import { MetricsService } from '../observability/metrics.service';
import { BackgroundJobsObservabilityService } from './background-jobs-observability.service';
import {
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobName,
} from './background-jobs.types';

function config(values: Record<string, unknown> = {}) {
  return {
    get: jest.fn((key: string, fallback: unknown) => values[key] ?? fallback),
  };
}

function watermarks(values: ReadonlyMap<BackgroundJobName, Date> = new Map()) {
  return {
    lastCompletedAt: jest.fn().mockResolvedValue(values),
  };
}

describe('BackgroundJobsObservabilityService', () => {
  const now = new Date('2026-07-13T12:00:00.000Z').getTime();

  beforeEach(() => {
    jest.useFakeTimers({ now });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function queues(
    deadLetters = 0,
    completedOverride?: Array<Record<string, unknown>>,
  ) {
    const redis = {
      zremrangebyscore: jest.fn().mockResolvedValue(0),
      zrangebyscore: jest
        .fn()
        .mockResolvedValue(['worker-a', String(now + 10_000)]),
    };
    const completed = [
      {
        name: 'projection.catch-up',
        timestamp: now - 1_500,
        finishedOn: now - 1_000,
        returnvalue: { executed: true, detail: {} },
      },
      {
        name: 'deadline.scan',
        timestamp: now - 1_500,
        finishedOn: now - 1_000,
        returnvalue: { executed: true, detail: {} },
      },
    ];
    const main = {
      client: Promise.resolve(redis),
      getJobCounts: jest.fn().mockResolvedValue({
        wait: 2,
        active: 1,
        delayed: 1,
        prioritized: 0,
        paused: 0,
        'waiting-children': 0,
      }),
      getJobs: jest.fn((types: string[]) =>
        Promise.resolve(
          types.includes('completed')
            ? (completedOverride ?? completed)
            : [{ name: 'deadline.scan', timestamp: now - 4_000 }],
        ),
      ),
      getMetrics: jest.fn((outcome: string) =>
        Promise.resolve({ meta: { count: outcome === 'completed' ? 42 : 3 } }),
      ),
    };
    const dlq = {
      getJobCounts: jest.fn().mockResolvedValue({
        wait: deadLetters,
        active: 0,
        delayed: 0,
        failed: 0,
      }),
    };
    return { main, dlq, redis };
  }

  it('combina heartbeat, depth, idade, lag e contadores distribuidos', async () => {
    const metrics = new MetricsService();
    const service = new BackgroundJobsObservabilityService(
      config() as never,
      metrics,
      watermarks() as never,
    );
    const { main, dlq } = queues();

    service.attachProducer(main as never, dlq as never, () => new Date(now));
    await service.refreshNow();

    expect(service.status(now)).toMatchObject({
      state: 'up',
      ready: true,
      activeWorkers: 1,
      heartbeatAgeSeconds: 5,
      queueDepth: {
        waiting: 2,
        active: 1,
        delayed: 1,
        totalPending: 4,
      },
      oldestPendingAgeSeconds: 4,
      completedTotal: 42,
      failedTotal: 3,
      deadLetterJobs: 0,
    });
    expect(service.status(now).schedulerLagSeconds).not.toHaveProperty(
      'outbox.relay',
    );
    const output = metrics.renderPrometheus();
    expect(output).toContain('restaurant_os_background_jobs_ready 1');
    expect(output).toContain('restaurant_os_background_jobs_workers_active 1');
    expect(output).toContain(
      'restaurant_os_background_jobs_worker_lane_active{lane="legacy"} 1',
    );
    await service.shutdown();
  });

  it('fica fail-closed com DLQ pendente e quando o snapshot expira', async () => {
    const service = new BackgroundJobsObservabilityService(
      config() as never,
      new MetricsService(),
      watermarks() as never,
    );
    const { main, dlq } = queues(1);

    service.attachProducer(main as never, dlq as never, () => new Date(now));
    await service.refreshNow();

    expect(service.status(now)).toMatchObject({
      state: 'up',
      ready: false,
      deadLetterJobs: 1,
    });
    expect(service.status(now + 16_000)).toMatchObject({
      state: 'stale',
      ready: false,
    });
    await service.shutdown();
  });

  it('nao aceita heartbeat legado como ownership da lane critical', async () => {
    const service = new BackgroundJobsObservabilityService(
      config({
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        PROJECTIONS_SCHEDULER_ENABLED: 'true',
        DEADLINE_MONITOR_ENABLED: 'false',
        LOAD_MONITOR_ENABLED: 'false',
        ALERTS_ENGINE_ENABLED: 'false',
        PATTERN_MONITOR_ENABLED: 'false',
        OUTCOME_MONITOR_ENABLED: 'false',
        CONSOLIDATION_MONITOR_ENABLED: 'false',
        INITIATIVE_MONITOR_ENABLED: 'false',
        OUTBOX_RELAY_ENABLED: 'false',
        KAFKA_ENABLED: 'false',
        WEBHOOKS_ENABLED: 'false',
        INTEGRATION_SYNC_ENABLED: 'false',
      }) as never,
      new MetricsService(),
      watermarks() as never,
    );
    const { main, dlq, redis } = queues();
    service.attachProducers(
      new Map([
        [BACKGROUND_QUEUE_NAME, main],
        [BACKGROUND_LANE_QUEUE_NAMES.critical, main],
      ]) as never,
      dlq as never,
      () => new Date(now),
    );

    await service.refreshNow();
    expect(service.status(now).ready).toBe(false);
    expect(service.status(now).workerLanes.critical).toEqual({
      required: true,
      activeWorkers: 0,
    });

    redis.zrangebyscore.mockResolvedValueOnce([
      `${BACKGROUND_LANE_QUEUE_NAMES.critical}:worker-a`,
      String(now + 10_000),
    ]);
    await service.refreshNow();
    expect(service.status(now).ready).toBe(true);
    expect(service.status(now).workerLanes.critical).toEqual({
      required: true,
      activeWorkers: 1,
    });
    await service.shutdown();
  });

  it('usa a conclusao efetiva mais recente entre legacy e lane durante migracao', async () => {
    const service = new BackgroundJobsObservabilityService(
      config({
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        PROJECTIONS_SCHEDULER_ENABLED: 'true',
        DEADLINE_MONITOR_ENABLED: 'false',
        LOAD_MONITOR_ENABLED: 'false',
        ALERTS_ENGINE_ENABLED: 'false',
        PATTERN_MONITOR_ENABLED: 'false',
        OUTCOME_MONITOR_ENABLED: 'false',
        CONSOLIDATION_MONITOR_ENABLED: 'false',
        INITIATIVE_MONITOR_ENABLED: 'false',
        OUTBOX_RELAY_ENABLED: 'false',
        KAFKA_ENABLED: 'false',
        WEBHOOKS_ENABLED: 'false',
        INTEGRATION_SYNC_ENABLED: 'false',
      }) as never,
      new MetricsService(),
      watermarks() as never,
    );
    const staleLegacyCompletion = [
      {
        name: 'projection.catch-up',
        timestamp: now - 61_000,
        finishedOn: now - 60_000,
        returnvalue: { executed: true, detail: {} },
      },
    ];
    const freshLaneCompletion = [
      {
        name: 'projection.catch-up',
        timestamp: now - 1_500,
        finishedOn: now - 1_000,
        returnvalue: { executed: true, detail: {} },
      },
    ];
    const { main: legacy, dlq, redis } = queues(0, staleLegacyCompletion);
    const { main: critical } = queues(0, freshLaneCompletion);
    redis.zrangebyscore.mockResolvedValue([
      `${BACKGROUND_LANE_QUEUE_NAMES.critical}:worker-a`,
      String(now + 10_000),
    ]);

    service.attachProducers(
      new Map([
        [BACKGROUND_QUEUE_NAME, legacy],
        [BACKGROUND_LANE_QUEUE_NAMES.critical, critical],
      ]) as never,
      dlq as never,
      () => new Date(now - 60_000),
    );
    await service.refreshNow();

    expect(service.status(now)).toMatchObject({
      ready: true,
      schedulerLagSeconds: { 'projection.catch-up': 0 },
    });
    await service.shutdown();
  });

  it('nao aceita lease-held ou disabled como execucao efetiva para o lag', async () => {
    const service = new BackgroundJobsObservabilityService(
      config() as never,
      new MetricsService(),
      watermarks() as never,
    );
    const skipped = [
      {
        name: 'projection.catch-up',
        timestamp: now - 1_500,
        finishedOn: now - 1_000,
        returnvalue: { executed: false, reason: 'lease-held' },
      },
      {
        name: 'deadline.scan',
        timestamp: now - 1_500,
        finishedOn: now - 1_000,
        returnvalue: { executed: false, reason: 'disabled' },
      },
    ];
    const { main, dlq } = queues(0, skipped);

    service.attachProducer(
      main as never,
      dlq as never,
      () => new Date(now - 60_000),
    );
    await service.refreshNow();

    expect(service.status(now)).toMatchObject({
      state: 'up',
      ready: false,
    });
    expect(
      service.status(now).schedulerLagSeconds['projection.catch-up'],
    ).toBeGreaterThan(0);
    await service.shutdown();
  });

  it('publica e remove somente seu heartbeat distribuido', async () => {
    const redis = {
      zadd: jest.fn().mockResolvedValue(1),
      expire: jest.fn().mockResolvedValue(1),
      zrem: jest.fn().mockResolvedValue(1),
    };
    const service = new BackgroundJobsObservabilityService(
      config() as never,
      new MetricsService(),
      watermarks() as never,
    );

    service.attachWorker({ client: Promise.resolve(redis) } as never);
    await jest.advanceTimersByTimeAsync(0);

    expect(redis.zadd).toHaveBeenCalledWith(
      'restaurant-os:ops:background-v1:workers',
      now + 15_000,
      expect.any(String),
    );
    await service.shutdown();
    expect(redis.zrem).toHaveBeenCalledWith(
      'restaurant-os:ops:background-v1:workers',
      expect.any(String),
    );
  });

  it('mantem ciclo longo saudavel pelo watermark depois da retencao BullMQ', async () => {
    const durable = watermarks(
      new Map([
        [
          BackgroundJobName.SinapseConsolidationRun,
          new Date(now - 6 * 60 * 60_000),
        ],
      ]),
    );
    const service = new BackgroundJobsObservabilityService(
      config({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://localhost:6379',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'api',
        CONSOLIDATION_MONITOR_ENABLED: 'true',
        PATTERN_MONITOR_ENABLED: 'false',
        OUTCOME_MONITOR_ENABLED: 'false',
        INITIATIVE_MONITOR_ENABLED: 'false',
        LOAD_MONITOR_ENABLED: 'false',
        ALERTS_ENGINE_ENABLED: 'false',
      }) as never,
      new MetricsService(),
      durable as never,
    );
    const { main, dlq } = queues();

    service.attachProducer(main as never, dlq as never, () => new Date(now));
    await service.refreshNow();

    expect(durable.lastCompletedAt).toHaveBeenCalledWith([
      BackgroundJobName.SinapseConsolidationRun,
    ]);
    expect(service.status(now)).toMatchObject({ ready: true });
    expect(
      service.status(now).schedulerLagSeconds[
        BackgroundJobName.SinapseConsolidationRun
      ],
    ).toBe(0);
    await service.shutdown();
  });

  it('nao deixa restart mascarar watermark duravel atrasado', async () => {
    const durable = watermarks(
      new Map([
        [
          BackgroundJobName.SinapseConsolidationRun,
          new Date(now - 24 * 60 * 60_000),
        ],
      ]),
    );
    const service = new BackgroundJobsObservabilityService(
      config({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://localhost:6379',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'api',
        CONSOLIDATION_MONITOR_ENABLED: 'true',
        PATTERN_MONITOR_ENABLED: 'false',
        OUTCOME_MONITOR_ENABLED: 'false',
        INITIATIVE_MONITOR_ENABLED: 'false',
        LOAD_MONITOR_ENABLED: 'false',
        ALERTS_ENGINE_ENABLED: 'false',
      }) as never,
      new MetricsService(),
      durable as never,
    );
    const { main, dlq } = queues();

    service.attachProducer(main as never, dlq as never, () => new Date(now));
    await service.refreshNow();

    expect(service.status(now)).toMatchObject({ ready: false });
    expect(
      service.status(now).schedulerLagSeconds[
        BackgroundJobName.SinapseConsolidationRun
      ],
    ).toBe(18 * 60 * 60);
    await service.shutdown();
  });
});
