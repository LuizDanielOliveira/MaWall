import type { ConfigService } from '@nestjs/config';
import { BackgroundJobsService } from './background-jobs.service';
import {
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobName,
  type BackgroundSourceQueueName,
} from './background-jobs.types';

function queue() {
  return {
    removeJobScheduler: jest.fn().mockResolvedValue(undefined),
    upsertJobScheduler: jest.fn().mockResolvedValue(undefined),
  };
}

describe('BackgroundJobsService lane scheduler ownership', () => {
  it('cria projection somente em critical e remove copias das demais filas', async () => {
    const values: Record<string, string> = {
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_TOPOLOGY: 'lanes',
      PROJECTIONS_SCHEDULER_ENABLED: 'true',
      DEADLINE_MONITOR_ENABLED: 'false',
      LOAD_MONITOR_ENABLED: 'false',
      ALERTS_ENGINE_ENABLED: 'false',
      PATTERN_MONITOR_ENABLED: 'false',
      OUTCOME_MONITOR_ENABLED: 'false',
      CONSOLIDATION_MONITOR_ENABLED: 'false',
      INITIATIVE_MONITOR_ENABLED: 'false',
      KAFKA_ENABLED: 'false',
      OUTBOX_RELAY_ENABLED: 'false',
      WEBHOOKS_ENABLED: 'false',
    };
    const config = {
      get: jest.fn(
        (key: string, fallback?: unknown) => values[key] ?? fallback,
      ),
    } as unknown as ConfigService;
    const observability = {
      refreshNow: jest.fn().mockResolvedValue(undefined),
    };
    const service = new BackgroundJobsService(
      config,
      {} as never,
      observability as never,
      {} as never,
    );
    const queues = new Map<BackgroundSourceQueueName, ReturnType<typeof queue>>(
      [
        [BACKGROUND_QUEUE_NAME, queue()],
        [BACKGROUND_LANE_QUEUE_NAMES.critical, queue()],
        [BACKGROUND_LANE_QUEUE_NAMES.outbound, queue()],
        [BACKGROUND_LANE_QUEUE_NAMES.analytics, queue()],
      ],
    );
    const internal = service as unknown as {
      producerQueues: Map<BackgroundSourceQueueName, ReturnType<typeof queue>>;
      producerQueue: ReturnType<typeof queue>;
      syncSchedulers(): Promise<void>;
    };
    for (const [name, value] of queues)
      internal.producerQueues.set(name, value);
    internal.producerQueue = queues.get(BACKGROUND_LANE_QUEUE_NAMES.critical)!;

    await internal.syncSchedulers();

    expect(
      queues.get(BACKGROUND_LANE_QUEUE_NAMES.critical)?.upsertJobScheduler,
    ).toHaveBeenCalledWith(
      'projection-catch-up-v1',
      expect.any(Object),
      expect.objectContaining({ name: BackgroundJobName.ProjectionCatchUp }),
    );
    for (const queueName of [
      BACKGROUND_QUEUE_NAME,
      BACKGROUND_LANE_QUEUE_NAMES.outbound,
      BACKGROUND_LANE_QUEUE_NAMES.analytics,
    ]) {
      expect(
        queues.get(queueName)?.upsertJobScheduler,
      ).not.toHaveBeenCalledWith(
        'projection-catch-up-v1',
        expect.anything(),
        expect.anything(),
      );
      expect(queues.get(queueName)?.removeJobScheduler).toHaveBeenCalledWith(
        'projection-catch-up-v1',
      );
    }
  });

  it('agenda outbox relay somente pela API e exclusivamente na lane outbound', async () => {
    const values: Record<string, string> = {
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_TOPOLOGY: 'lanes',
      PROJECTIONS_SCHEDULER_ENABLED: 'false',
      DEADLINE_MONITOR_ENABLED: 'false',
      LOAD_MONITOR_ENABLED: 'false',
      ALERTS_ENGINE_ENABLED: 'false',
      PATTERN_MONITOR_ENABLED: 'false',
      OUTCOME_MONITOR_ENABLED: 'false',
      CONSOLIDATION_MONITOR_ENABLED: 'false',
      INITIATIVE_MONITOR_ENABLED: 'false',
      KAFKA_ENABLED: 'true',
      KAFKA_BROKERS: 'restaurant-os-kafka.railway.internal:9092',
      OUTBOX_RELAY_ENABLED: 'true',
      WEBHOOKS_ENABLED: 'false',
    };
    const config = {
      get: jest.fn(
        (key: string, fallback?: unknown) => values[key] ?? fallback,
      ),
    } as unknown as ConfigService;
    const service = new BackgroundJobsService(
      config,
      {} as never,
      { refreshNow: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
    );
    const queues = new Map<BackgroundSourceQueueName, ReturnType<typeof queue>>(
      [
        [BACKGROUND_QUEUE_NAME, queue()],
        [BACKGROUND_LANE_QUEUE_NAMES.critical, queue()],
        [BACKGROUND_LANE_QUEUE_NAMES.outbound, queue()],
        [BACKGROUND_LANE_QUEUE_NAMES.analytics, queue()],
      ],
    );
    const internal = service as unknown as {
      producerQueues: Map<BackgroundSourceQueueName, ReturnType<typeof queue>>;
      producerQueue: ReturnType<typeof queue>;
      syncSchedulers(): Promise<void>;
    };
    for (const [name, value] of queues) {
      internal.producerQueues.set(name, value);
    }
    internal.producerQueue = queues.get(BACKGROUND_LANE_QUEUE_NAMES.critical)!;

    await internal.syncSchedulers();

    expect(
      queues.get(BACKGROUND_LANE_QUEUE_NAMES.outbound)?.upsertJobScheduler,
    ).toHaveBeenCalledWith(
      'outbox-relay-v1',
      expect.any(Object),
      expect.objectContaining({ name: BackgroundJobName.OutboxRelay }),
    );
    for (const queueName of [
      BACKGROUND_QUEUE_NAME,
      BACKGROUND_LANE_QUEUE_NAMES.critical,
      BACKGROUND_LANE_QUEUE_NAMES.analytics,
    ]) {
      expect(
        queues.get(queueName)?.upsertJobScheduler,
      ).not.toHaveBeenCalledWith(
        'outbox-relay-v1',
        expect.anything(),
        expect.anything(),
      );
      expect(queues.get(queueName)?.removeJobScheduler).toHaveBeenCalledWith(
        'outbox-relay-v1',
      );
    }
  });
});
