import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { resolveBackgroundJobsRuntime } from '../config/runtime-flags';
import {
  BackgroundJobProcessor,
  type BackgroundJobResult,
} from './background-job.processor';
import {
  BACKGROUND_DLQ_NAME,
  BACKGROUND_JOB_DEFINITIONS,
  BACKGROUND_QUEUE_NAME,
  type BackgroundJobData,
  type BackgroundJobsConnectionState,
  type BackgroundJobsStatus,
  type DeadLetterJobData,
} from './background-jobs.types';
import { deadLetterData, deadLetterJobId } from './dead-letter';

const JOB_DATA: BackgroundJobData = { schemaVersion: 1, source: 'scheduler' };

@Injectable()
export class BackgroundJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackgroundJobsService.name);
  private readonly runtime;
  private producerQueue: Queue<
    BackgroundJobData,
    BackgroundJobResult,
    string,
    BackgroundJobData,
    BackgroundJobResult,
    string
  > | null = null;
  private deadLetterQueue: Queue<
    DeadLetterJobData,
    void,
    string,
    DeadLetterJobData,
    void,
    string
  > | null = null;
  private worker: Worker<
    BackgroundJobData,
    BackgroundJobResult,
    string
  > | null = null;
  private producerState: BackgroundJobsConnectionState = 'not-applicable';
  private workerState: BackgroundJobsConnectionState = 'not-applicable';
  private schedulersSyncedAt: Date | null = null;
  private lastInfrastructureErrorAt: Date | null = null;
  private schedulerSync: Promise<void> | null = null;
  private closing = false;
  private lastErrorLogAt = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: BackgroundJobProcessor,
  ) {
    this.runtime = resolveBackgroundJobsRuntime(config);
  }

  onModuleInit(): void {
    if (this.runtime.mode === 'inline') {
      this.logger.warn(
        'Background jobs em modo inline de desenvolvimento/teste; producao bloqueia este fallback.',
      );
      return;
    }

    if (this.runtime.mode === 'off') {
      this.logger.warn(
        `Background jobs desabilitados reason=${this.runtime.reason}; API permanece disponivel, mas projeções e deadlines nao serao agendados.`,
      );
      return;
    }

    if (this.runtime.producer) this.startProducer();
    if (this.runtime.consumer) this.startWorker();
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    if (this.runtime.producer) this.producerState = 'closing';
    if (this.runtime.consumer) this.workerState = 'closing';

    await Promise.allSettled([
      this.worker?.close(),
      this.producerQueue?.close(),
      this.deadLetterQueue?.close(),
    ]);
  }

  status(): BackgroundJobsStatus {
    return {
      mode: this.runtime.mode,
      role: this.runtime.role,
      reason: this.runtime.reason,
      queue: BACKGROUND_QUEUE_NAME,
      producer: {
        enabled: this.runtime.producer,
        state: this.producerState,
        schedulersSyncedAt: this.schedulersSyncedAt?.toISOString() ?? null,
      },
      worker: {
        enabled: this.runtime.consumer,
        state: this.workerState,
      },
      lastInfrastructureErrorAt:
        this.lastInfrastructureErrorAt?.toISOString() ?? null,
    };
  }

  private startProducer(): void {
    this.producerState = 'connecting';
    const queue = new Queue<
      BackgroundJobData,
      BackgroundJobResult,
      string,
      BackgroundJobData,
      BackgroundJobResult,
      string
    >(BACKGROUND_QUEUE_NAME, {
      connection: this.connectionOptions('producer'),
      prefix: this.queuePrefix(),
    });
    this.producerQueue = queue;

    queue.on('error', (error) => {
      this.producerState = 'down';
      this.reportInfrastructureError('producer-queue', error);
    });

    void queue.client
      .then((client) => {
        client.on('ready', () => this.requestSchedulerSync());
        client.on('close', () => {
          if (!this.closing) this.producerState = 'down';
        });
      })
      .catch((error: unknown) =>
        this.reportInfrastructureError('producer-client', error),
      );

    void queue
      .waitUntilReady()
      .then(() => this.requestSchedulerSync())
      .catch((error: unknown) =>
        this.reportInfrastructureError('producer-startup', error),
      );
  }

  private startWorker(): void {
    this.workerState = 'connecting';
    const deadLetterQueue = new Queue<
      DeadLetterJobData,
      void,
      string,
      DeadLetterJobData,
      void,
      string
    >(BACKGROUND_DLQ_NAME, {
      connection: this.connectionOptions('producer'),
      prefix: this.queuePrefix(),
    });
    this.deadLetterQueue = deadLetterQueue;
    this.worker = new Worker<BackgroundJobData, BackgroundJobResult>(
      BACKGROUND_QUEUE_NAME,
      (job) => this.processor.process(job),
      {
        connection: this.connectionOptions('worker'),
        prefix: this.queuePrefix(),
        concurrency: this.config.get<number>('BACKGROUND_JOBS_CONCURRENCY', 1),
        lockDuration: this.config.get<number>(
          'BACKGROUND_JOBS_LOCK_DURATION_MS',
          120_000,
        ),
        maxStalledCount: 1,
        metrics: { maxDataPoints: 24 * 60 },
      },
    );

    this.worker.on('ready', () => {
      this.workerState = 'up';
      this.logger.log(
        `Background worker pronto queue=${BACKGROUND_QUEUE_NAME} concurrency=${this.config.get<number>('BACKGROUND_JOBS_CONCURRENCY', 1)}`,
      );
    });
    this.worker.on('closed', () => {
      if (!this.closing) this.workerState = 'down';
    });
    this.worker.on('error', (error) => {
      this.workerState = 'down';
      this.reportInfrastructureError('worker', error);
    });
    this.worker.on('completed', (job, result) => {
      this.logger.log(
        JSON.stringify({
          event: 'background_job_completed',
          job: job.name,
          executionRef: this.executionRef(job),
          attempts: job.attemptsMade,
          executed: result.executed,
        }),
      );
    });
    this.worker.on('failed', (job, error) => {
      this.onJobFailed(job, error);
    });
    deadLetterQueue.on('error', (error) =>
      this.reportInfrastructureError('dead-letter-queue', error),
    );
  }

  private requestSchedulerSync(): void {
    if (this.closing || !this.producerQueue || this.schedulerSync) return;
    this.schedulerSync = this.syncSchedulers().finally(() => {
      this.schedulerSync = null;
    });
  }

  private async syncSchedulers(): Promise<void> {
    const queue = this.producerQueue;
    if (!queue) return;

    try {
      for (const definition of BACKGROUND_JOB_DEFINITIONS) {
        const enabled =
          this.config.get<string>(definition.enabledConfigKey, 'auto') !==
          'false';
        if (!enabled) {
          await queue.removeJobScheduler(definition.schedulerId);
          continue;
        }

        const every = this.config.get<number>(
          definition.intervalConfigKey,
          definition.defaultIntervalMs,
        );
        await queue.upsertJobScheduler(
          definition.schedulerId,
          { every },
          {
            name: definition.name,
            data: JOB_DATA,
            opts: {
              attempts: this.config.get<number>('BACKGROUND_JOBS_ATTEMPTS', 5),
              backoff: {
                type: 'exponential',
                delay: this.config.get<number>(
                  'BACKGROUND_JOBS_BACKOFF_MS',
                  1_000,
                ),
              },
              removeOnComplete: { age: 60 * 60, count: 1_000 },
              removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
            },
          },
        );
      }
      this.schedulersSyncedAt = new Date();
      this.producerState = 'up';
      this.logger.log(
        `Background schedulers sincronizados queue=${BACKGROUND_QUEUE_NAME}`,
      );
    } catch (error) {
      this.producerState = 'down';
      this.reportInfrastructureError('scheduler-sync', error);
    }
  }

  private onJobFailed(
    job: Job<BackgroundJobData, BackgroundJobResult> | undefined,
    error: Error,
  ): void {
    if (!job) {
      this.reportInfrastructureError('job-failed-without-context', error);
      return;
    }

    const maxAttempts = job.opts.attempts ?? 1;
    const finalFailure = job.attemptsMade >= maxAttempts;
    const failureEnvelope = deadLetterData(job, error);
    this.logger.error(
      JSON.stringify({
        event: finalFailure
          ? 'background_job_exhausted'
          : 'background_job_retrying',
        job: failureEnvelope.sourceJobName,
        executionRef: this.executionRef(job),
        attempts: job.attemptsMade,
        maxAttempts,
        errorType: failureEnvelope.errorType,
      }),
    );

    if (!finalFailure || !this.deadLetterQueue) return;
    const data = failureEnvelope;
    void this.deadLetterQueue
      .add('background.dead-letter', data, {
        jobId: deadLetterJobId(data),
      })
      .then(() => {
        this.logger.error(
          JSON.stringify({
            event: 'background_job_dead_lettered',
            job: data.sourceJobName,
            executionRef: data.sourceJobRef,
            attempts: data.attempts,
            errorFingerprint: data.errorFingerprint,
          }),
        );
      })
      .catch((dlqError: unknown) =>
        this.reportInfrastructureError('dead-letter-write', dlqError),
      );
  }

  private connectionOptions(kind: 'producer' | 'worker'): ConnectionOptions {
    const redisUrl = this.config.get<string>('REDIS_URL', '').trim();
    const base = {
      connectTimeout: 2_000,
      maxRetriesPerRequest: kind === 'worker' ? null : 1,
      enableOfflineQueue: kind === 'worker',
    };
    if (!redisUrl) {
      return {
        ...base,
        host: this.config.get<string>('REDIS_HOST', 'localhost'),
        port: this.config.get<number>('REDIS_PORT', 6379),
      };
    }

    const parsed = new URL(redisUrl);
    const database = parsed.pathname.replace(/^\//, '');
    return {
      ...base,
      host: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : 6379,
      ...(parsed.username
        ? { username: decodeURIComponent(parsed.username) }
        : {}),
      ...(parsed.password
        ? { password: decodeURIComponent(parsed.password) }
        : {}),
      ...(database ? { db: Number(database) } : {}),
      ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
    };
  }

  private queuePrefix(): string {
    return this.config.get<string>(
      'BACKGROUND_JOBS_QUEUE_PREFIX',
      'restaurant-os',
    );
  }

  private executionRef(job: Job): string {
    return deadLetterData(
      job as Job<BackgroundJobData>,
      new Error('execution-ref'),
      new Date(0),
    ).sourceJobRef;
  }

  private reportInfrastructureError(component: string, error: unknown): void {
    this.lastInfrastructureErrorAt = new Date();
    const now = Date.now();
    if (now - this.lastErrorLogAt < 30_000) return;
    this.lastErrorLogAt = now;
    const candidate = error as { name?: unknown; code?: unknown };
    const errorType =
      typeof candidate?.name === 'string'
        ? candidate.name.slice(0, 64)
        : 'Error';
    const errorCode =
      typeof candidate?.code === 'string'
        ? candidate.code.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)
        : undefined;
    this.logger.error(
      JSON.stringify({
        event: 'background_jobs_infrastructure_error',
        component,
        errorType,
        ...(errorCode ? { errorCode } : {}),
      }),
    );
  }
}
