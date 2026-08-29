import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BackgroundJobsService } from './background-jobs.service';
import {
  BACKGROUND_LANE_QUEUE_NAMES,
  BackgroundJobName,
  type BackgroundSourceQueueName,
} from './background-jobs.types';

function build(
  values: Record<string, string>,
  operationalOverrides: Record<string, unknown> = {},
) {
  const config = {
    get: jest.fn((key: string, fallback?: unknown) => values[key] ?? fallback),
  } as unknown as ConfigService;
  const observability = {
    markNotApplicable: jest.fn(),
    status: jest.fn(() => ({
      ready: true,
      state: 'up',
      workerLanes: {
        legacy: { required: false, activeWorkers: 0 },
        critical: { required: true, activeWorkers: 1 },
        outbound: { required: true, activeWorkers: 1 },
        analytics: { required: true, activeWorkers: 1 },
      },
      ...operationalOverrides,
    })),
  };
  return new BackgroundJobsService(
    config,
    {} as never,
    observability as never,
    {} as never,
  );
}

describe('BackgroundJobsService startup fail-closed', () => {
  it('aborta o boot da API de producao quando Redis obrigatorio esta ausente', async () => {
    const service = build({
      NODE_ENV: 'production',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_MODE: 'auto',
    });

    await expect(service.onModuleInit()).rejects.toThrow(
      'BACKGROUND_JOBS_REDIS_REQUIRED',
    );
  });

  it('aguarda producer e primeira sincronizacao antes de concluir o boot', async () => {
    const service = build({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis.internal:6379',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_MODE: 'queue',
    });
    let release!: () => void;
    const startup = new Promise<void>((resolve) => {
      release = resolve;
    });
    const internals = service as unknown as {
      startProducer(): Promise<void>;
    };
    internals.startProducer = jest.fn(() => startup);

    let finished = false;
    const boot = service.onModuleInit().then(() => {
      finished = true;
    });
    await Promise.resolve();
    expect(finished).toBe(false);

    release();
    await boot;
    expect(finished).toBe(true);
  });

  it('propaga falha sanitizada do producer e nao completa o boot', async () => {
    const service = build({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis.internal:6379',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_MODE: 'queue',
    });
    const internals = service as unknown as {
      startProducer(): Promise<void>;
    };
    const redisError = new URL('redis://redis.internal');
    redisError.username = 'user';
    redisError.password = 'secret';
    internals.startProducer = jest
      .fn<Promise<void>, []>()
      .mockRejectedValue(new Error(redisError.toString()));

    await expect(service.onModuleInit()).rejects.toThrow(
      'BACKGROUND_JOBS_STARTUP_FAILED',
    );
    await expect(service.onModuleInit()).rejects.not.toThrow('secret');
  });

  it('permite mode=off ao profile kafka-consumer', async () => {
    const service = build({
      NODE_ENV: 'production',
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_MODE: 'off',
      KAFKA_CONSUMER_ENABLED: 'true',
    });

    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });
});

describe('BackgroundJobsService enqueue critico fail-closed', () => {
  const data = {
    schemaVersion: 2 as const,
    source: 'manual-redrive' as const,
    scheduledAt: null,
  };

  it('rejeita explicitamente antes do add quando o producer nao esta pronto', async () => {
    const service = build({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis.internal:6379',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_TOPOLOGY: 'lanes',
    });

    let failure: unknown;
    try {
      await service.enqueueCritical(BackgroundJobName.DeadlineScan, data);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect((failure as ServiceUnavailableException).getResponse()).toEqual({
      status: 'error',
      code: 'BACKGROUND_JOBS_ENQUEUE_UNAVAILABLE',
      job: BackgroundJobName.DeadlineScan,
    });
  });

  it('converte queda do Redis durante queue.add em erro explicito e degrada o producer', async () => {
    const service = build({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis.internal:6379',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_TOPOLOGY: 'lanes',
    });
    const queue = {
      add: jest.fn().mockRejectedValue(new Error('ECONNRESET')),
    };
    const internals = service as unknown as {
      producerState: string;
      producerQueues: Map<BackgroundSourceQueueName, typeof queue>;
    };
    internals.producerState = 'up';
    internals.producerQueues.set(BACKGROUND_LANE_QUEUE_NAMES.critical, queue);

    let failure: unknown;
    try {
      await service.enqueueCritical(BackgroundJobName.DeadlineScan, data);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect((failure as ServiceUnavailableException).getResponse()).toEqual({
      status: 'error',
      code: 'BACKGROUND_JOBS_ENQUEUE_UNAVAILABLE',
      job: BackgroundJobName.DeadlineScan,
    });
    expect(internals.producerState).toBe('down');
  });

  it.each([
    [
      'snapshot stale',
      {
        ready: false,
        state: 'stale',
      },
    ],
    [
      'worker critico ausente',
      {
        ready: false,
        state: 'up',
        workerLanes: {
          legacy: { required: false, activeWorkers: 0 },
          critical: { required: true, activeWorkers: 0 },
          outbound: { required: true, activeWorkers: 1 },
          analytics: { required: true, activeWorkers: 1 },
        },
      },
    ],
  ])('rejeita antes do add quando %s', async (_label, operational) => {
    const service = build(
      {
        NODE_ENV: 'production',
        REDIS_URL: 'redis://redis.internal:6379',
        BACKGROUND_JOBS_ROLE: 'api',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
      },
      operational,
    );
    const queue = { add: jest.fn().mockResolvedValue({ id: 'unexpected' }) };
    const internals = service as unknown as {
      producerState: string;
      producerQueues: Map<BackgroundSourceQueueName, typeof queue>;
    };
    internals.producerState = 'up';
    internals.producerQueues.set(BACKGROUND_LANE_QUEUE_NAMES.critical, queue);

    await expect(
      service.enqueueCritical(BackgroundJobName.DeadlineScan, data),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(queue.add).not.toHaveBeenCalled();
    expect(internals.producerState).toBe('up');
  });

  // 29/08/2026: a sonda de prontidao lia `workerLanes[lane]` sem rede. Uma
  // fotografia incompleta estourava TypeError de dentro de enqueueCritical, e
  // quem chamava recebia um erro opaco no lugar da recusa nomeada. Estes casos
  // vigiam a rede: sonda que nao consegue responder = recusa nomeada.
  it.each([
    ['fotografia sem workerLanes', { workerLanes: undefined }],
    ['fotografia sem a lane da topologia', { workerLanes: {} }],
    [
      'sonda que lanca',
      {
        get ready(): boolean {
          throw new TypeError('snapshot corrompido');
        },
      },
    ],
  ])(
    'recusa com codigo nomeado (nao erro cru) quando a sonda falha: %s',
    async (_label, operational) => {
      const service = build(
        {
          NODE_ENV: 'production',
          REDIS_URL: 'redis://redis.internal:6379',
          BACKGROUND_JOBS_ROLE: 'api',
          BACKGROUND_JOBS_MODE: 'queue',
          BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        },
        operational,
      );
      const queue = { add: jest.fn().mockResolvedValue({ id: 'unexpected' }) };
      const internals = service as unknown as {
        producerState: string;
        producerQueues: Map<BackgroundSourceQueueName, typeof queue>;
      };
      internals.producerState = 'up';
      internals.producerQueues.set(BACKGROUND_LANE_QUEUE_NAMES.critical, queue);

      let failure: unknown;
      try {
        await service.enqueueCritical(BackgroundJobName.DeadlineScan, data);
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(ServiceUnavailableException);
      expect(failure).not.toBeInstanceOf(TypeError);
      expect((failure as ServiceUnavailableException).getResponse()).toEqual({
        status: 'error',
        code: 'BACKGROUND_JOBS_ENQUEUE_UNAVAILABLE',
        job: BackgroundJobName.DeadlineScan,
      });
      expect(queue.add).not.toHaveBeenCalled();
    },
  );
});
