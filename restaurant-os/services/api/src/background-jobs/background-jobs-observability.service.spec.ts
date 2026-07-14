import { MetricsService } from '../observability/metrics.service';
import { BackgroundJobsObservabilityService } from './background-jobs-observability.service';

function config(values: Record<string, unknown> = {}) {
  return {
    get: jest.fn((key: string, fallback: unknown) => values[key] ?? fallback),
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
    await service.shutdown();
  });

  it('fica fail-closed com DLQ pendente e quando o snapshot expira', async () => {
    const service = new BackgroundJobsObservabilityService(
      config() as never,
      new MetricsService(),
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

  it('nao aceita lease-held ou disabled como execucao efetiva para o lag', async () => {
    const service = new BackgroundJobsObservabilityService(
      config() as never,
      new MetricsService(),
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
});
