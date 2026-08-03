import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
} from '@prisma/client';
import {
  Queue,
  Worker,
  type ConnectionOptions,
  type Job,
  type JobsOptions,
} from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';
import {
  resolveBackgroundJobsRuntime,
  shouldScheduleAlertsEngine,
  shouldScheduleConsolidationMonitor,
  shouldScheduleInitiativeMonitor,
  shouldScheduleLoadMonitor,
  shouldScheduleOutboxRelay,
  shouldScheduleOutcomeMonitor,
  shouldSchedulePatternMonitor,
} from '../config/runtime-flags';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  BackgroundDeadLetterResolutionStore,
  type BackgroundDeadLetterResolutionRecord,
} from './background-dead-letter-resolution.store';
import {
  BackgroundJobProcessor,
  type BackgroundJobResult,
} from './background-job.processor';
import {
  allBackgroundSourceQueueNames,
  isBackgroundSourceQueueName,
  queueNameForDefinition,
  queueNameForJob,
  queueNameForLane,
  resolveBackgroundJobsTopology,
  resolveOwnedBackgroundJobLanes,
  type BackgroundJobsTopology,
} from './background-job-topology';
import {
  BACKGROUND_DLQ_NAME,
  BACKGROUND_JOB_DEFINITIONS,
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobLane,
  BackgroundJobName,
  type BackgroundJobData,
  type BackgroundJobsConnectionState,
  type BackgroundJobsStatus,
  type BackgroundSourceQueueName,
  type DeadLetterJobData,
  DeadLetterDiscardCategory,
  type DiscardDeadLetterRequest,
  type RedriveRequest,
  isBackgroundJobSlotBased,
} from './background-jobs.types';
import {
  deadLetterData,
  deadLetterDataFromFailedJob,
  deadLetterGroupJobIds,
  deadLetterIdFor,
  deadLetterJobId,
} from './dead-letter';
import { BackgroundJobsObservabilityService } from './background-jobs-observability.service';
import { backgroundJobsRedisOps } from './redis-ops';

const FAILED_JOB_RECONCILIATION_INTERVAL_MS = 60_000;
const FAILED_JOB_RECONCILIATION_PAGE_SIZE = 100;
const FAILED_JOB_RECONCILIATION_MAX_PAGES = 5;
const FAILED_JOB_RETENTION_SECONDS = 7 * 24 * 60 * 60;
const FAILED_JOB_RETENTION_COUNT = 5_000;
/**
 * Teto do que a reconciliacao pode materializar: acima do total de falhas que
 * as filas de origem conseguem reter, a DLQ deixa de ser superficie de
 * trabalho e vira acumulo que ninguem consegue ler.
 */
const DEAD_LETTER_RECONCILIATION_CAPACITY =
  FAILED_JOB_RETENTION_COUNT * allBackgroundSourceQueueNames().length;
const REDRIVE_TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const DEAD_LETTER_SCAN_PAGE_SIZE = 100;
/**
 * Orcamento da varredura da fila de falhas. O ID do job fonte e um sha256
 * truncado — unidirecional —, entao o grupo so pode ser achado varrendo. O
 * limite e de TEMPO porque um teto de paginas coincidia com a retencao de
 * falhas e derrubava justamente a fila cheia, que e quando se precisa dele.
 */
const SOURCE_FAILURE_SCAN_BUDGET_MS = 15_000;
const DEAD_LETTER_RESOLUTION_LOCK_TTL_MS = 120_000;
const DEAD_LETTER_RESOLUTION_LOCK_RENEW_MS = 20_000;
const DEAD_LETTER_STATES = [
  'wait',
  'active',
  'delayed',
  'failed',
  'paused',
  'prioritized',
  'waiting-children',
] as const;
const DEAD_LETTER_AVAILABLE_STATES = [
  'waiting',
  'delayed',
  'failed',
  'paused',
  'prioritized',
  'waiting-children',
] as const;

type DeadLetterQueueJob = Job<DeadLetterJobData, void>;
type SourceQueueJob = Job<BackgroundJobData, BackgroundJobResult>;
type MainQueue = Queue<
  BackgroundJobData,
  BackgroundJobResult,
  string,
  BackgroundJobData,
  BackgroundJobResult,
  string
>;
type BackgroundWorker = Worker<BackgroundJobData, BackgroundJobResult, string>;

interface DeadLetterGroupIdentity {
  groupKey: string;
  sourceQueue: BackgroundSourceQueueName;
  sourceJobRef: string;
  attempts: number;
}

interface DeadLetterGroupSummary extends DeadLetterGroupIdentity {
  sourceJobName: BackgroundJobName | 'unknown';
  scheduledAt: string | null;
  deadLetters: DeadLetterQueueJob[];
  sourceFailures: SourceQueueJob[];
  items: Array<{
    deadLetterId: string;
    schemaVersion: number;
    sourceJobName: string;
    observed: boolean;
  }>;
}

type DeadLetterResolutionOperation =
  | {
      outcome: typeof BackgroundDeadLetterResolutionOutcome.REDRIVE;
      request: RedriveRequest;
    }
  | {
      outcome: typeof BackgroundDeadLetterResolutionOutcome.DISCARD;
      request: DiscardDeadLetterRequest;
    };

interface DeadLetterResolutionLock {
  key: string;
  token: string;
  assertOwned: () => Promise<void>;
}

@Injectable()
export class BackgroundJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackgroundJobsService.name);
  private readonly runtime;
  private readonly topology: BackgroundJobsTopology;
  private readonly ownedLanes: readonly BackgroundJobLane[];
  private readonly producerQueues = new Map<
    BackgroundSourceQueueName,
    MainQueue
  >();
  private readonly failedJobsQueues = new Map<
    BackgroundSourceQueueName,
    MainQueue
  >();
  private readonly workers = new Map<
    BackgroundSourceQueueName,
    BackgroundWorker
  >();
  /** Alias legado mantido para testes e para rollbacks sem topology=lanes. */
  private producerQueue: MainQueue | null = null;
  private deadLetterQueue: Queue<
    DeadLetterJobData,
    void,
    string,
    DeadLetterJobData,
    void,
    string
  > | null = null;
  private failedJobsQueue: MainQueue | null = null;
  /** Alias legado do primeiro worker local. */
  private worker: BackgroundWorker | null = null;
  private readonly readyWorkers = new Set<BackgroundSourceQueueName>();
  private producerState: BackgroundJobsConnectionState = 'not-applicable';
  private workerState: BackgroundJobsConnectionState = 'not-applicable';
  private schedulersSyncedAt: Date | null = null;
  private lastInfrastructureErrorAt: Date | null = null;
  private schedulerSync: Promise<void> | null = null;
  private failedJobReconciliationRun: Promise<void> | null = null;
  private failedJobReconciliationTimer: ReturnType<typeof setInterval> | null =
    null;
  private readonly failedJobReconciliationOffsets = new Map<
    BackgroundSourceQueueName,
    number
  >();
  private failedJobReconciliationOffset = 0;
  private deadLetterReconciliationPaused = false;
  private closing = false;
  private lastErrorLogAt = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: BackgroundJobProcessor,
    private readonly observability: BackgroundJobsObservabilityService,
    private readonly resolutions: BackgroundDeadLetterResolutionStore,
  ) {
    this.runtime = resolveBackgroundJobsRuntime(config);
    this.topology = resolveBackgroundJobsTopology(config);
    this.ownedLanes = resolveOwnedBackgroundJobLanes(config);
  }

  onModuleInit(): void {
    if (this.runtime.mode === 'inline') {
      this.observability.markNotApplicable();
      // A mensagem diz explicitamente que NADA roda. O nome do modo sugere
      // "executa dentro da API", mas este `return` nao agenda produtor nem
      // worker — na pratica e igual a `off`. Quem lia o aviso antigo concluia
      // que os jobs estavam rodando em outro lugar e ia procurar o problema
      // longe da causa.
      this.logger.warn(
        'Background jobs NAO serao executados: modo inline (sem Redis configurado). ' +
          'Nenhum job e agendado — projecoes, deadlines, entrega de webhook e ' +
          'sincronizacao de integracao ficam parados. Configure REDIS_URL ou ' +
          'REDIS_HOST para o modo passar a queue.',
      );
      return;
    }

    if (this.runtime.mode === 'off') {
      this.observability.markNotApplicable();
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
    if (this.failedJobReconciliationTimer) {
      clearInterval(this.failedJobReconciliationTimer);
      this.failedJobReconciliationTimer = null;
    }
    if (this.runtime.producer) this.producerState = 'closing';
    if (this.runtime.consumer) this.workerState = 'closing';

    await this.observability.shutdown();
    if (this.failedJobReconciliationRun) {
      await Promise.allSettled([this.failedJobReconciliationRun]);
    }
    const workers = new Set([
      ...this.workers.values(),
      ...(this.worker ? [this.worker] : []),
    ]);
    const queues = new Set([
      ...this.producerQueues.values(),
      ...this.failedJobsQueues.values(),
      ...(this.producerQueue ? [this.producerQueue] : []),
      ...(this.failedJobsQueue ? [this.failedJobsQueue] : []),
    ]);
    await Promise.allSettled([
      ...[...workers].map((worker) => worker.close()),
      ...[...queues].map((queue) => queue.close()),
      this.deadLetterQueue?.close(),
    ]);
  }

  status(): BackgroundJobsStatus {
    const operational = this.observability.status();
    const producerReady = !this.runtime.producer || this.producerState === 'up';
    const localWorkerReady =
      !this.runtime.consumer || this.workerState === 'up';
    const ready =
      this.runtime.mode === 'inline'
        ? true
        : this.runtime.mode === 'queue'
          ? producerReady &&
            localWorkerReady &&
            (this.runtime.producer ? operational.ready : true)
          : false;
    return {
      ready,
      mode: this.runtime.mode,
      role: this.runtime.role,
      topology: this.topology,
      reason: this.runtime.reason,
      queue:
        this.topology === 'legacy'
          ? BACKGROUND_QUEUE_NAME
          : Object.values(BACKGROUND_LANE_QUEUE_NAMES).join(','),
      producer: {
        enabled: this.runtime.producer,
        state: this.producerState,
        schedulersSyncedAt: this.schedulersSyncedAt?.toISOString() ?? null,
        queues: [...this.availableProducerQueues().keys()],
      },
      worker: {
        enabled: this.runtime.consumer,
        state: this.workerState,
        ownedLanes: [...this.ownedLanes],
        queues: [...this.workers.keys()],
      },
      operational,
      lastInfrastructureErrorAt:
        this.lastInfrastructureErrorAt?.toISOString() ?? null,
    };
  }

  private startProducer(): void {
    this.producerState = 'connecting';
    const queueNames: readonly BackgroundSourceQueueName[] =
      this.topology === 'legacy'
        ? [BACKGROUND_QUEUE_NAME]
        : allBackgroundSourceQueueNames();
    for (const queueName of queueNames) {
      this.producerQueues.set(queueName, this.createQueue(queueName));
    }
    const queue =
      this.producerQueues.get(
        this.topology === 'legacy'
          ? BACKGROUND_QUEUE_NAME
          : BACKGROUND_LANE_QUEUE_NAMES.critical,
      ) ?? null;
    if (!queue) throw new Error('Background producer queue was not created.');
    this.producerQueue = queue;
    const deadLetterQueue = this.ensureDeadLetterQueue();
    this.observability.attachProducers(
      this.producerQueues,
      deadLetterQueue,
      () => this.schedulersSyncedAt,
    );

    for (const [queueName, producer] of this.producerQueues) {
      producer.on('error', (error) => {
        this.producerState = 'down';
        this.reportInfrastructureError(`producer-queue:${queueName}`, error);
      });
      void producer.client
        .then((client) => {
          client.on('ready', () => this.requestSchedulerSync());
          client.on('close', () => {
            if (!this.closing) this.producerState = 'down';
          });
        })
        .catch((error: unknown) =>
          this.reportInfrastructureError(`producer-client:${queueName}`, error),
        );
      void producer
        .waitUntilReady()
        .then(() => this.requestSchedulerSync())
        .catch((error: unknown) =>
          this.reportInfrastructureError(
            `producer-startup:${queueName}`,
            error,
          ),
        );
    }
  }

  private startWorker(): void {
    this.workerState = 'connecting';
    this.ensureDeadLetterQueue();
    const queueNames: BackgroundSourceQueueName[] = [];
    if (this.topology === 'legacy') {
      queueNames.push(BACKGROUND_QUEUE_NAME);
    } else {
      if (this.ownedLanes.length === 0) {
        throw new Error(
          'topology=lanes exige BACKGROUND_JOBS_WORKER_LANES valido.',
        );
      }
      queueNames.push(...this.ownedLanes.map(queueNameForLane));
      if (
        this.ownedLanes.includes(BackgroundJobLane.Critical) &&
        this.rawConfig('BACKGROUND_JOBS_DRAIN_LEGACY', 'true') !== 'false'
      ) {
        queueNames.push(BACKGROUND_QUEUE_NAME);
      }
    }

    for (const queueName of queueNames) {
      this.ensureFailedJobsQueue(queueName);
      const worker = this.createWorker(queueName);
      this.workers.set(queueName, worker);
      this.worker ??= worker;
      this.observability.attachWorker(worker, queueName);
      worker.on('ready', () => {
        this.readyWorkers.add(queueName);
        if (this.readyWorkers.size === queueNames.length) {
          this.workerState = 'up';
          this.startFailedJobReconciliation();
        }
        this.logger.log(
          `Background worker pronto queue=${queueName} concurrency=${this.workerConcurrency(queueName)}`,
        );
      });
      worker.on('closed', () => {
        this.readyWorkers.delete(queueName);
        if (!this.closing) this.workerState = 'down';
      });
      worker.on('error', (error) => {
        this.workerState = 'down';
        this.reportInfrastructureError(`worker:${queueName}`, error);
      });
      worker.on('completed', (job, result) => {
        this.logger.log(
          JSON.stringify({
            event: 'background_job_completed',
            queue: queueName,
            job: job.name,
            executionRef: this.executionRef(job),
            attempts: job.attemptsMade,
            executed: result.executed,
          }),
        );
      });
      worker.on('failed', (job, error) => {
        this.onJobFailed(job, error, queueName);
      });
    }
  }

  async listDeadLetters(limit = 50) {
    this.assertOperationalQueue();
    const queue = this.deadLetterQueue;
    if (!queue) throw new ServiceUnavailableException('DLQ indisponivel');
    const take = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const jobs = await queue.getJobs(
      [...DEAD_LETTER_STATES],
      0,
      take - 1,
      true,
    );

    return Promise.all(
      jobs.map(async (job) => {
        const state = await job.getState();
        return {
          id: job.id ?? null,
          state,
          actionable: DEAD_LETTER_AVAILABLE_STATES.includes(
            state as (typeof DEAD_LETTER_AVAILABLE_STATES)[number],
          ),
          queuedAt: new Date(job.timestamp).toISOString(),
          data: this.isDeadLetterData(job.data) ? job.data : null,
        };
      }),
    );
  }

  async previewDeadLetterResolution(deadLetterJobId: string) {
    this.assertOperationalQueue();
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) {
      throw new ServiceUnavailableException('Filas indisponiveis');
    }

    const requestedId = this.validatedDeadLetterId(deadLetterJobId);
    const identity = await this.identityFromDeadLetter(
      deadLetterQueue,
      requestedId,
    );
    const queue = this.sourceQueue(identity.sourceQueue);
    const deadLetters = await this.loadDeadLetterGroup(
      deadLetterQueue,
      identity,
    );
    const sourceFailures = await this.loadSourceFailures(queue, identity);
    const summary = this.summarizeDeadLetterGroup(
      identity,
      deadLetters,
      sourceFailures,
      null,
    );
    const envelopes = await Promise.all(
      summary.deadLetters.map(async (job) => ({
        id: String(job.id),
        state: await job.getState(),
        schemaVersion: job.data.schemaVersion,
        sourceJobName: job.data.sourceJobName,
        failedAt: job.data.failedAt,
        errorType: job.data.errorType,
        errorFingerprint: job.data.errorFingerprint,
      })),
    );

    return {
      requestedDeadLetterId: requestedId,
      groupKey: summary.groupKey,
      scopeRevision: this.deadLetterGroupScopeRevision(summary),
      sourceQueue: summary.sourceQueue,
      sourceJobRef: summary.sourceJobRef,
      sourceJobName: summary.sourceJobName,
      scheduledAt: summary.scheduledAt,
      attempts: summary.attempts,
      deadLetterCount: summary.deadLetters.length,
      sourceFailureCount: summary.sourceFailures.length,
      envelopes: envelopes.sort((left, right) =>
        left.id.localeCompare(right.id),
      ),
      discardEnabled:
        this.config.get<string>('BACKGROUND_JOBS_DISCARD_ENABLED', 'false') ===
        'true',
      confirmation: `DISCARD:${requestedId}`,
    };
  }

  async redriveDeadLetter(input: RedriveRequest) {
    this.assertOperationalQueue();
    if (
      this.config.get<string>('BACKGROUND_JOBS_REDRIVE_ENABLED', 'false') !==
      'true'
    ) {
      throw new ForbiddenException('Redrive manual desabilitado');
    }
    this.validateResolutionRequest(input, 'REDRIVE');
    return this.resolveDeadLetter({
      outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
      request: input,
    });
  }

  async discardDeadLetter(input: DiscardDeadLetterRequest) {
    this.assertOperationalQueue();
    if (
      this.config.get<string>('BACKGROUND_JOBS_DISCARD_ENABLED', 'false') !==
      'true'
    ) {
      throw new ForbiddenException('Descarte manual desabilitado');
    }
    this.validateResolutionRequest(input, 'DISCARD');
    if (!Object.values(DeadLetterDiscardCategory).includes(input.category)) {
      throw new ForbiddenException('Categoria de descarte invalida');
    }
    return this.resolveDeadLetter({
      outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
      request: input,
    });
  }

  private async resolveDeadLetter(operation: DeadLetterResolutionOperation) {
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) {
      throw new ServiceUnavailableException('Filas indisponiveis');
    }

    const requestedId = operation.request.deadLetterJobId.trim();
    const existingById = await this.resolutions.findByDeadLetterId(requestedId);
    if (existingById) {
      this.assertResolutionCompatible(existingById, operation.outcome);
    }

    const identity = existingById
      ? this.identityFromResolution(existingById)
      : await this.identityFromDeadLetter(deadLetterQueue, requestedId);
    const queue = this.sourceQueue(identity.sourceQueue);
    const client = backgroundJobsRedisOps(await deadLetterQueue.client);

    return this.withDeadLetterResolutionLock(
      client,
      identity.groupKey,
      async (lock) => {
        let existing =
          (await this.resolutions.findByDeadLetterId(requestedId)) ??
          (await this.resolutions.findByGroupKey(identity.groupKey));
        if (existing) {
          this.assertResolutionCompatible(existing, operation.outcome);
        }

        const deadLetters = await this.loadDeadLetterGroup(
          deadLetterQueue,
          identity,
        );
        if (
          !existing &&
          !deadLetters.some((job) => String(job.id) === requestedId)
        ) {
          throw new NotFoundException('Dead letter nao encontrada');
        }
        const sourceFailures = await this.loadSourceFailures(queue, identity);
        const summary = this.summarizeDeadLetterGroup(
          identity,
          deadLetters,
          sourceFailures,
          existing,
        );
        const scopeRevision = this.deadLetterGroupScopeRevision(summary);
        if (
          operation.outcome === BackgroundDeadLetterResolutionOutcome.DISCARD
        ) {
          this.assertDiscardScopeExpectation(
            operation.request,
            summary.groupKey,
            existing &&
              existing.status !== BackgroundDeadLetterResolutionStatus.REQUESTED
              ? existing.scopeRevision
              : scopeRevision,
          );
        }
        if (existing) this.assertResolutionIdentity(existing, summary);
        const requestedScopeExpanded =
          existing?.status === BackgroundDeadLetterResolutionStatus.REQUESTED &&
          existing.scopeRevision !== scopeRevision;
        if (
          requestedScopeExpanded &&
          existing &&
          !this.isSafeRequestedScopeExpansion(existing, summary)
        ) {
          throw new ConflictException(
            'O escopo da DLQ mudou depois do registro da decisao',
          );
        }

        const redriveJobId =
          operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
            ? `redrive-${this.hash(identity.groupKey)}`
            : null;
        if (
          operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
        ) {
          this.assertRedriveable(summary);
        }

        if (!existing) {
          await lock.assertOwned();
          await this.assertResolutionFenceAvailable(
            client,
            lock,
            summary.items.map((item) => item.deadLetterId),
          );
          const begun = await this.resolutions.begin({
            groupKey: summary.groupKey,
            scopeRevision,
            requestedDeadLetterId: requestedId,
            sourceQueue: summary.sourceQueue,
            sourceJobRef: summary.sourceJobRef,
            sourceJobName:
              summary.sourceJobName === 'unknown'
                ? null
                : summary.sourceJobName,
            scheduledAt: summary.scheduledAt
              ? new Date(summary.scheduledAt)
              : null,
            attempts: summary.attempts,
            outcome: operation.outcome,
            category:
              operation.outcome ===
              BackgroundDeadLetterResolutionOutcome.DISCARD
                ? operation.request.category
                : null,
            reason: operation.request.reason.trim(),
            actor: operation.request.actor,
            redriveJobId,
            observedSourceCount: summary.sourceFailures.length,
            items: summary.items,
          });
          existing = begun.record;
        }
        this.assertResolutionCompatible(existing, operation.outcome);
        if (requestedScopeExpanded) {
          existing = await this.resolutions.expandRequestedScope({
            resolutionId: existing.id,
            expectedScopeRevision: existing.scopeRevision,
            nextScopeRevision: scopeRevision,
            observedSourceCount: summary.sourceFailures.length,
            items: summary.items,
            actor: operation.request.actor,
          });
        } else {
          existing = await this.resolutions.ensureItems(
            existing.id,
            summary.items,
          );
        }
        this.assertResolutionItems(existing, summary.items);

        const alreadyResolved =
          existing.status === BackgroundDeadLetterResolutionStatus.COMPLETED;
        if (alreadyResolved) {
          const observedDeadLetterIds = summary.deadLetters.map((job) =>
            String(job.id),
          );
          let repair = await this.resolutions.findActiveRepair(existing.id);
          if (
            !repair &&
            (observedDeadLetterIds.length > 0 ||
              summary.sourceFailures.length > 0)
          ) {
            await lock.assertOwned();
            repair = (
              await this.resolutions.beginRepair({
                resolutionId: existing.id,
                observedDeadLetterIds,
                observedSourceCount: summary.sourceFailures.length,
                actor: operation.request.actor,
              })
            ).record;
          }

          await lock.assertOwned();
          await this.fenceDeadLetterResolution(client, existing, lock);
          if (!repair) {
            await this.observability.refreshNow();
            return this.resolutionResult(existing, true);
          }
          repair = await this.resolutions.ensureRepairScope({
            repairId: repair.id,
            observedDeadLetterIds,
            observedSourceCount: summary.sourceFailures.length,
          });
          if (
            repair.status === BackgroundDeadLetterResolutionStatus.REQUESTED
          ) {
            repair = await this.resolutions.markRepairRedisFenced(repair.id);
          }

          await lock.assertOwned();
          await this.removeDeadLetterGroup(deadLetterQueue, existing);
          await this.removeSourceFailures(
            queue,
            this.identityFromResolution(existing),
            summary.sourceFailures,
          );
          await lock.assertOwned();
          const completedRepair = await this.resolutions.completeRepair({
            repairId: repair.id,
            actor: operation.request.actor,
          });
          await this.observability.refreshNow();
          this.logger.warn(
            JSON.stringify({
              event: 'background_job_dead_letter_resolution_repaired',
              resolutionRef: this.hash(existing.id).slice(0, 24),
              repairRef: this.hash(completedRepair.id).slice(0, 24),
              removedDeadLetterCount: completedRepair.removedDeadLetterCount,
              removedSourceCount: completedRepair.removedSourceCount,
            }),
          );
          return this.resolutionResult(existing, true);
        }

        await lock.assertOwned();
        await this.fenceDeadLetterResolution(client, existing, lock);
        if (
          existing.status === BackgroundDeadLetterResolutionStatus.REQUESTED
        ) {
          existing = await this.resolutions.markRedisFenced(existing.id);
        }
        if (
          operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE &&
          existing.status !== BackgroundDeadLetterResolutionStatus.COMPLETED
        ) {
          await lock.assertOwned();
          await this.enqueueRedrive(
            this.redriveQueue(existing.sourceJobName),
            existing,
          );
        }

        await lock.assertOwned();
        const removedDeadLetterCount = await this.removeDeadLetterGroup(
          deadLetterQueue,
          existing,
        );
        const removedSourceCount = await this.removeSourceFailures(
          queue,
          this.identityFromResolution(existing),
          summary.sourceFailures,
        );
        await lock.assertOwned();
        const completed = await this.resolutions.complete({
          resolutionId: existing.id,
          removedDeadLetterCount: Math.max(
            existing.removedDeadLetterCount + removedDeadLetterCount,
            existing.items.filter((item) => item.observed).length,
          ),
          removedSourceCount: Math.max(
            existing.removedSourceCount + removedSourceCount,
            existing.observedSourceCount,
          ),
          actor: operation.request.actor,
        });
        await this.observability.refreshNow();
        this.logDeadLetterResolution(completed);
        return this.resolutionResult(completed, false);
      },
    );
  }

  private validateResolutionRequest(
    input: RedriveRequest | DiscardDeadLetterRequest,
    action: 'REDRIVE' | 'DISCARD',
  ): void {
    const deadLetterId = this.validatedDeadLetterId(input.deadLetterJobId);
    if (input.confirmation !== `${action}:${deadLetterId}`) {
      throw new ForbiddenException(
        action === 'REDRIVE'
          ? 'Confirmacao de redrive invalida'
          : 'Confirmacao de descarte invalida',
      );
    }
    const reason = input.reason.trim();
    if (
      reason.length < 8 ||
      reason.length > 200 ||
      this.hasControlCharacter(reason)
    ) {
      throw new ForbiddenException(
        action === 'REDRIVE'
          ? 'Motivo de redrive invalido'
          : 'Motivo de descarte invalido',
      );
    }
    if (
      action === 'DISCARD' &&
      (!('expectedGroupKey' in input) ||
        !/^[a-f0-9]{64}$/.test(input.expectedGroupKey) ||
        !/^[a-f0-9]{64}$/.test(input.expectedScopeRevision))
    ) {
      throw new ForbiddenException('Preview de descarte invalido');
    }
  }

  private validatedDeadLetterId(value: string): string {
    const deadLetterId = value.trim();
    if (!/^dlq-[A-Za-z0-9_-]{10,180}$/.test(deadLetterId)) {
      throw new NotFoundException('Dead letter nao encontrada');
    }
    return deadLetterId;
  }

  private hasControlCharacter(value: string): boolean {
    return [...value].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 31 || codePoint === 127;
    });
  }

  private async identityFromDeadLetter(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    deadLetterId: string,
  ): Promise<DeadLetterGroupIdentity> {
    const deadLetter = await queue.getJob(deadLetterId);
    if (!deadLetter || !this.isDeadLetterData(deadLetter.data)) {
      throw new NotFoundException('Dead letter nao encontrada');
    }
    await this.assertDeadLetterAvailable(deadLetter);
    return this.identityFromData(deadLetter.data);
  }

  private identityFromResolution(
    resolution: BackgroundDeadLetterResolutionRecord,
  ): DeadLetterGroupIdentity {
    if (!isBackgroundSourceQueueName(resolution.sourceQueue)) {
      throw new ConflictException('Journal referencia fila de origem invalida');
    }
    return {
      groupKey: resolution.groupKey,
      sourceQueue: resolution.sourceQueue,
      sourceJobRef: resolution.sourceJobRef,
      attempts: resolution.attempts,
    };
  }

  private identityFromData(data: DeadLetterJobData): DeadLetterGroupIdentity {
    return {
      groupKey: this.deadLetterGroupKey(
        data.sourceQueue,
        data.sourceJobRef,
        data.attempts,
      ),
      sourceQueue: data.sourceQueue,
      sourceJobRef: data.sourceJobRef,
      attempts: data.attempts,
    };
  }

  private deadLetterGroupKey(
    sourceQueue: string,
    sourceJobRef: string,
    attempts: number,
  ): string {
    return this.hash(
      `${this.queuePrefix()}\n${sourceQueue}\n${sourceJobRef}\n${attempts}`,
    );
  }

  private async loadDeadLetterGroup(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    identity: DeadLetterGroupIdentity,
  ): Promise<DeadLetterQueueJob[]> {
    // O grupo e derivado, nao varrido: dado o identity, os IDs possiveis sao
    // um por nome de job conhecido mais `unknown`. Varrer custava O(fila) e,
    // acima do teto de paginas, respondia 409 para QUALQUER envelope — com a
    // DLQ de producao a resolucao inteira ficava inalcancavel.
    const candidates = await Promise.all(
      deadLetterGroupJobIds(identity).map((id) => queue.getJob(id)),
    );
    const matches: DeadLetterQueueJob[] = [];
    for (const job of candidates) {
      if (!job) continue;
      if (!this.isDeadLetterData(job.data)) continue;
      if (this.identityFromData(job.data).groupKey !== identity.groupKey) {
        continue;
      }
      await this.assertDeadLetterAvailable(job);
      matches.push(job);
    }
    return matches;
  }

  private async loadSourceFailures(
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    identity: DeadLetterGroupIdentity,
  ): Promise<SourceQueueJob[]> {
    const matches: SourceQueueJob[] = [];
    const deadline = Date.now() + SOURCE_FAILURE_SCAN_BUDGET_MS;
    let start = 0;
    for (;;) {
      const jobs = await queue.getJobs(
        ['failed'],
        start,
        start + DEAD_LETTER_SCAN_PAGE_SIZE - 1,
        true,
      );
      for (const job of jobs) {
        // `getJobs(['failed'])` ja veio do zset de falhas. Reconferir estado
        // por job varrido custava uma ida ao Redis para cada falha da fila; o
        // estado so precisa valer no instante da remocao, e e la que ele e
        // reconferido.
        const data = deadLetterDataFromFailedJob(
          job,
          undefined,
          identity.sourceQueue,
        );
        if (this.identityFromData(data).groupKey === identity.groupKey) {
          matches.push(job);
        }
      }
      if (jobs.length < DEAD_LETTER_SCAN_PAGE_SIZE) break;
      start += jobs.length;
      if (Date.now() >= deadline) {
        throw new ConflictException(
          'Fila de falhas excede o limite seguro de resolucao',
        );
      }
    }
    const sourceIds = new Set(matches.map((job) => String(job.id)));
    if (sourceIds.size > 1) {
      throw new ConflictException(
        'Colisao defensiva na identidade sanitizada do job fonte',
      );
    }
    return matches;
  }

  private summarizeDeadLetterGroup(
    identity: DeadLetterGroupIdentity,
    deadLetters: DeadLetterQueueJob[],
    sourceFailures: SourceQueueJob[],
    existing: BackgroundDeadLetterResolutionRecord | null,
  ): DeadLetterGroupSummary {
    const sourceData = sourceFailures.map((job) =>
      deadLetterDataFromFailedJob(job, undefined, identity.sourceQueue),
    );
    const envelopeData = deadLetters.map((job) => job.data);
    const knownNames = new Set<BackgroundJobName>();
    for (const name of [
      ...envelopeData.map((data) => data.sourceJobName),
      ...sourceData.map((data) => data.sourceJobName),
      existing?.sourceJobName ?? 'unknown',
    ]) {
      if (name !== 'unknown') knownNames.add(name as BackgroundJobName);
    }
    if (knownNames.size > 1) {
      throw new ConflictException(
        'Envelopes pareados divergem sobre o tipo do job fonte',
      );
    }
    const sourceJobName = [...knownNames][0] ?? 'unknown';

    const scheduledValues = new Set<string>();
    for (const value of [
      ...envelopeData.map((data) => data.scheduledAt),
      ...sourceData.map((data) => data.scheduledAt),
      existing?.scheduledAt?.toISOString() ?? null,
    ]) {
      if (typeof value === 'string') scheduledValues.add(value);
    }
    if (scheduledValues.size > 1) {
      throw new ConflictException(
        'Envelopes pareados divergem sobre o instante logico',
      );
    }
    const scheduledAt = [...scheduledValues][0] ?? null;

    const items = new Map<
      string,
      {
        deadLetterId: string;
        schemaVersion: number;
        sourceJobName: string;
        observed: boolean;
      }
    >();
    const putItem = (item: {
      deadLetterId: string;
      schemaVersion: number;
      sourceJobName: string;
      observed: boolean;
    }) => {
      const previous = items.get(item.deadLetterId);
      items.set(item.deadLetterId, {
        ...item,
        observed: Boolean(previous?.observed || item.observed),
      });
    };
    for (const item of existing?.items ?? []) {
      putItem({
        deadLetterId: item.deadLetterId,
        schemaVersion: item.schemaVersion,
        sourceJobName: item.sourceJobName,
        observed: item.observed,
      });
    }
    for (const job of deadLetters) {
      if (!job.id) continue;
      putItem({
        deadLetterId: String(job.id),
        schemaVersion: job.data.schemaVersion,
        sourceJobName: job.data.sourceJobName,
        observed: true,
      });
    }
    for (const data of sourceData) {
      const id = deadLetterJobId(data);
      putItem({
        deadLetterId: id,
        schemaVersion: data.schemaVersion,
        sourceJobName: data.sourceJobName,
        observed: false,
      });
    }
    // Montar o ID a mao esquecia o prefixo de fila e produzia um ID que nao
    // existe para filas de lane: o fence cercava uma chave, a DLQ guardava
    // outra. A derivacao aqui e a MESMA usada na enumeracao do grupo.
    const legacyUnknownId = deadLetterIdFor(identity, 'unknown');
    if (!items.has(legacyUnknownId)) {
      putItem({
        deadLetterId: legacyUnknownId,
        schemaVersion: 1,
        sourceJobName: 'unknown',
        observed: false,
      });
    }

    return {
      ...identity,
      sourceJobName,
      scheduledAt,
      deadLetters,
      sourceFailures,
      items: [...items.values()].sort((left, right) =>
        left.deadLetterId.localeCompare(right.deadLetterId),
      ),
    };
  }

  private deadLetterGroupScopeRevision(
    summary: DeadLetterGroupSummary,
  ): string {
    const deadLetters = summary.deadLetters
      .map((job) => ({
        id: String(job.id),
        schemaVersion: job.data.schemaVersion,
        sourceJobName: job.data.sourceJobName,
        scheduledAt: job.data.scheduledAt ?? null,
        failedAt: job.data.failedAt,
        errorFingerprint: job.data.errorFingerprint,
      }))
      .sort((left, right) => left.id.localeCompare(right.id));
    const sourceFailures = summary.sourceFailures
      .map((job) => {
        const data = deadLetterDataFromFailedJob(
          job,
          undefined,
          summary.sourceQueue,
        );
        return {
          jobRef: this.hash(String(job.id)).slice(0, 24),
          schemaVersion: data.schemaVersion,
          sourceJobName: data.sourceJobName,
          scheduledAt: data.scheduledAt ?? null,
          attempts: data.attempts,
          errorFingerprint: data.errorFingerprint,
        };
      })
      .sort((left, right) => left.jobRef.localeCompare(right.jobRef));

    return this.hash(
      JSON.stringify({
        groupKey: summary.groupKey,
        deadLetters,
        sourceFailures,
      }),
    );
  }

  private assertDiscardScopeExpectation(
    request: DiscardDeadLetterRequest,
    groupKey: string,
    currentScopeRevision: string,
  ): void {
    if (
      request.expectedGroupKey !== groupKey ||
      request.expectedScopeRevision !== currentScopeRevision
    ) {
      throw new ConflictException(
        'O escopo da DLQ mudou; atualize o preview antes de confirmar',
      );
    }
  }

  private assertRedriveable(summary: DeadLetterGroupSummary): void {
    if (summary.sourceJobName === 'unknown') {
      throw new ForbiddenException('Job desconhecido nao pode ser refeito');
    }
    const scheduledAt = summary.scheduledAt
      ? this.parseCanonicalTimestamp(summary.scheduledAt)
      : null;
    if (
      isBackgroundJobSlotBased(summary.sourceJobName) &&
      scheduledAt === null
    ) {
      throw new ForbiddenException(
        'Job temporal sem instante logico nao pode ser refeito',
      );
    }
    if (
      !BACKGROUND_JOB_DEFINITIONS.some(
        (candidate) => candidate.name === summary.sourceJobName,
      )
    ) {
      throw new ForbiddenException('Job desconhecido nao pode ser refeito');
    }
  }

  private async enqueueRedrive(
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    resolution: BackgroundDeadLetterResolutionRecord,
  ): Promise<void> {
    const sourceJobName = resolution.sourceJobName as BackgroundJobName | null;
    const definition = BACKGROUND_JOB_DEFINITIONS.find(
      (candidate) => candidate.name === sourceJobName,
    );
    if (!sourceJobName || !definition || !resolution.redriveJobId) {
      throw new ConflictException('Journal de redrive incompleto');
    }
    const scheduledAt = resolution.scheduledAt?.getTime() ?? null;
    const sourceJob = await queue.add(
      sourceJobName,
      {
        schemaVersion: 2,
        source: 'manual-redrive',
        scheduledAt: resolution.scheduledAt?.toISOString() ?? null,
      },
      {
        ...this.jobOptions(definition.priority),
        jobId: resolution.redriveJobId,
        removeOnComplete: {
          age: REDRIVE_TOMBSTONE_TTL_MS / 1_000,
          count: 1_000,
        },
        ...(scheduledAt === null ? {} : { timestamp: scheduledAt }),
      },
    );
    if ((await sourceJob.getState()) === 'failed') {
      await sourceJob.retry('failed');
    }
  }

  private async fenceDeadLetterResolution(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    resolution: BackgroundDeadLetterResolutionRecord,
    lock: DeadLetterResolutionLock,
  ): Promise<void> {
    const ids = resolution.items.map((item) => item.deadLetterId);
    const terminalKeys = ids.map((id) => this.resolutionTombstoneKey(id));
    const legacyKeys = ids.map((id) => this.redriveTombstoneKey(id));
    const marker = `${resolution.outcome.toLowerCase()}:${resolution.id}`;
    const allowedLegacyMarker = '';
    await client.eval(
      `
local count = tonumber(ARGV[1])
local marker = ARGV[2]
local ttl = tonumber(ARGV[3])
local allowed_legacy = ARGV[4]
local lock_token = ARGV[5]
if redis.call('get', KEYS[1]) ~= lock_token then
  return redis.error_reply('RESOLUTION_LOCK_LOST')
end
for index = 2, count + 1 do
  local current = redis.call('get', KEYS[index])
  if current and current ~= marker then
    return redis.error_reply('TERMINAL_RESOLUTION_CONFLICT')
  end
end
for index = count + 2, count * 2 + 1 do
  local current = redis.call('get', KEYS[index])
  if current and current ~= marker and current ~= allowed_legacy then
    return redis.error_reply('LEGACY_RESOLUTION_CONFLICT')
  end
end
for index = 1, count do
  redis.call('set', KEYS[index + 1], marker, 'PX', ttl)
  redis.call('set', KEYS[count + index + 1], marker, 'PX', ttl)
end
return count
`,
      1 + terminalKeys.length + legacyKeys.length,
      lock.key,
      ...terminalKeys,
      ...legacyKeys,
      String(ids.length),
      marker,
      String(REDRIVE_TOMBSTONE_TTL_MS),
      allowedLegacyMarker,
      lock.token,
    );
  }

  private async assertResolutionFenceAvailable(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    lock: DeadLetterResolutionLock,
    deadLetterIds: string[],
  ): Promise<void> {
    const terminalKeys = deadLetterIds.map((id) =>
      this.resolutionTombstoneKey(id),
    );
    const legacyKeys = deadLetterIds.map((id) => this.redriveTombstoneKey(id));
    const allowLegacyRedrive = '';
    await client.eval(
      `
local count = tonumber(ARGV[1])
local allowed_legacy = ARGV[2]
local lock_token = ARGV[3]
if redis.call('get', KEYS[1]) ~= lock_token then
  return redis.error_reply('RESOLUTION_LOCK_LOST')
end
for index = 2, count + 1 do
  if redis.call('get', KEYS[index]) then
    return redis.error_reply('TERMINAL_RESOLUTION_CONFLICT')
  end
end
for index = count + 2, count * 2 + 1 do
  local current = redis.call('get', KEYS[index])
  if current and current ~= allowed_legacy then
    return redis.error_reply('LEGACY_RESOLUTION_CONFLICT')
  end
end
return count
`,
      1 + terminalKeys.length + legacyKeys.length,
      lock.key,
      ...terminalKeys,
      ...legacyKeys,
      String(deadLetterIds.length),
      allowLegacyRedrive,
      lock.token,
    );
  }

  private async removeDeadLetterGroup(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    resolution: BackgroundDeadLetterResolutionRecord,
  ): Promise<number> {
    let removed = 0;
    for (const item of resolution.items) {
      const job = await queue.getJob(item.deadLetterId);
      if (!job) continue;
      if (!this.isDeadLetterData(job.data)) {
        throw new ConflictException('Envelope da DLQ ficou invalido');
      }
      if (this.identityFromData(job.data).groupKey !== resolution.groupKey) {
        throw new ConflictException(
          'Envelope da DLQ nao pertence ao journal de resolucao',
        );
      }
      await this.assertDeadLetterAvailable(job);
      await job.remove();
      removed += 1;
    }
    return removed;
  }

  private async removeSourceFailures(
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    identity: DeadLetterGroupIdentity,
    loaded?: readonly SourceQueueJob[],
  ): Promise<number> {
    // O grupo ja foi materializado para montar o preview; varrer de novo
    // pagaria o custo duas vezes e ainda seria menos correto: cada `remove`
    // faz LREM e desloca a janela negativa do LRANGE, entao varrer e remover
    // no mesmo caminho pula falhas que ainda nao foram visitadas.
    const jobs = loaded ?? (await this.loadSourceFailures(queue, identity));
    let removed = 0;
    for (const job of jobs) {
      if ((await job.getState()) !== 'failed') continue;
      const current = deadLetterDataFromFailedJob(
        job,
        undefined,
        identity.sourceQueue,
      );
      if (this.identityFromData(current).groupKey !== identity.groupKey) {
        continue;
      }
      await job.remove();
      removed += 1;
    }
    return removed;
  }

  private async assertDeadLetterAvailable(job: DeadLetterQueueJob) {
    const state = await job.getState();
    if (
      !DEAD_LETTER_AVAILABLE_STATES.includes(
        state as (typeof DEAD_LETTER_AVAILABLE_STATES)[number],
      )
    ) {
      throw new ConflictException('Dead letter nao esta disponivel');
    }
  }

  private assertResolutionCompatible(
    resolution: BackgroundDeadLetterResolutionRecord,
    outcome: BackgroundDeadLetterResolutionOutcome,
  ): void {
    if (resolution.outcome !== outcome) {
      throw new ConflictException(
        'O grupo da DLQ ja possui outra decisao terminal',
      );
    }
  }

  private assertResolutionIdentity(
    resolution: BackgroundDeadLetterResolutionRecord,
    summary: DeadLetterGroupSummary,
  ): void {
    if (
      resolution.groupKey !== summary.groupKey ||
      resolution.sourceQueue !== summary.sourceQueue ||
      resolution.sourceJobRef !== summary.sourceJobRef ||
      resolution.attempts !== summary.attempts
    ) {
      throw new ConflictException(
        'O journal nao corresponde a identidade atual da DLQ',
      );
    }
  }

  private isSafeRequestedScopeExpansion(
    resolution: BackgroundDeadLetterResolutionRecord,
    summary: DeadLetterGroupSummary,
  ): boolean {
    const recordedById = new Map(
      resolution.items.map((item) => [item.deadLetterId, item]),
    );
    const currentById = new Map(
      summary.deadLetters.map((job) => [String(job.id), job]),
    );
    const observedIds = new Set(
      resolution.items
        .filter((item) => item.observed)
        .map((item) => item.deadLetterId),
    );

    // Retomamos apenas crescimento monotono por IDs que a decisao original ja
    // cercaria preventivamente. Remocao, troca de metadados ou nova falha fonte
    // continuam exigindo intervencao explicita.
    if (summary.sourceFailures.length !== resolution.observedSourceCount) {
      return false;
    }
    if ([...observedIds].some((id) => !currentById.has(id))) return false;
    for (const [id, job] of currentById) {
      const recorded = recordedById.get(id);
      if (
        !recorded ||
        recorded.schemaVersion !== job.data.schemaVersion ||
        recorded.sourceJobName !== job.data.sourceJobName
      ) {
        return false;
      }
    }

    const originalObservedSummary: DeadLetterGroupSummary = {
      ...summary,
      deadLetters: summary.deadLetters.filter((job) =>
        observedIds.has(String(job.id)),
      ),
    };
    return (
      this.deadLetterGroupScopeRevision(originalObservedSummary) ===
      resolution.scopeRevision
    );
  }

  private assertResolutionItems(
    resolution: BackgroundDeadLetterResolutionRecord,
    items: DeadLetterGroupSummary['items'],
  ): void {
    const recorded = new Map(
      resolution.items.map((item) => [item.deadLetterId, item]),
    );
    if (
      items.some((item) => {
        const persisted = recorded.get(item.deadLetterId);
        return (
          !persisted ||
          persisted.schemaVersion !== item.schemaVersion ||
          persisted.sourceJobName !== item.sourceJobName ||
          (item.observed && !persisted.observed)
        );
      })
    ) {
      throw new ConflictException(
        'Um envelope da DLQ pertence a outra resolucao',
      );
    }
  }

  private async withDeadLetterResolutionLock<T>(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    groupKey: string,
    operation: (lock: DeadLetterResolutionLock) => Promise<T>,
  ): Promise<T> {
    const lockToken = randomUUID();
    const lockKey = `${this.queuePrefix()}:ops:resolution:lock-v1:${groupKey}`;
    const acquired = await client.set(
      lockKey,
      lockToken,
      'PX',
      DEAD_LETTER_RESOLUTION_LOCK_TTL_MS,
      'NX',
    );
    if (acquired !== 'OK') {
      throw new ConflictException('Resolucao da DLQ ja esta em andamento');
    }

    let ownershipLost = false;
    const assertLockOwned = async () => {
      if (ownershipLost || (await client.get(lockKey)) !== lockToken) {
        ownershipLost = true;
        throw new ServiceUnavailableException(
          'A posse do lock da resolucao da DLQ foi perdida',
        );
      }
    };
    const renewal = setInterval(() => {
      void client
        .eval(
          `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
end
return 0
`,
          1,
          lockKey,
          lockToken,
          String(DEAD_LETTER_RESOLUTION_LOCK_TTL_MS),
        )
        .then((result) => {
          if (Number(result) !== 1) {
            ownershipLost = true;
            this.reportInfrastructureError(
              'dead-letter-resolution-lock-renewal',
              new Error('lock ownership lost'),
            );
          }
        })
        .catch((error: unknown) => {
          ownershipLost = true;
          this.reportInfrastructureError(
            'dead-letter-resolution-lock-renewal',
            error,
          );
        });
    }, DEAD_LETTER_RESOLUTION_LOCK_RENEW_MS);
    renewal.unref?.();

    try {
      return await operation({
        key: lockKey,
        token: lockToken,
        assertOwned: assertLockOwned,
      });
    } finally {
      clearInterval(renewal);
      try {
        await client.eval(
          `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
`,
          1,
          lockKey,
          lockToken,
        );
      } catch (error) {
        this.reportInfrastructureError(
          'dead-letter-resolution-lock-release',
          error,
        );
      }
    }
  }

  private resolutionResult(
    resolution: BackgroundDeadLetterResolutionRecord,
    alreadyResolved: boolean,
  ) {
    const completedAt =
      resolution.completedAt?.toISOString() ?? new Date().toISOString();
    const resolvedEnvelopeCount = resolution.items.filter(
      (item) => item.observed,
    ).length;
    if (resolution.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE) {
      return {
        redriven: true,
        alreadyResolved,
        resolutionId: resolution.id,
        sourceJobName: resolution.sourceJobName,
        redriveJobId: resolution.redriveJobId,
        resolvedEnvelopeCount,
        queuedAt: completedAt,
      };
    }
    return {
      discarded: true,
      alreadyResolved,
      resolutionId: resolution.id,
      category: resolution.category,
      resolvedEnvelopeCount,
      removedDeadLetterCount: resolution.removedDeadLetterCount,
      removedSourceCount: resolution.removedSourceCount,
      completedAt,
    };
  }

  private logDeadLetterResolution(
    resolution: BackgroundDeadLetterResolutionRecord,
  ): void {
    this.logger.warn(
      JSON.stringify({
        event:
          resolution.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
            ? 'background_job_redriven'
            : 'background_job_dead_letter_discarded',
        job: resolution.sourceJobName ?? 'unknown',
        executionRef: resolution.sourceJobRef,
        resolutionRef: this.hash(resolution.id).slice(0, 24),
        resolvedEnvelopeCount: resolution.items.filter((item) => item.observed)
          .length,
      }),
    );
  }

  private requestSchedulerSync(): void {
    if (this.closing || !this.producerQueue || this.schedulerSync) return;
    this.schedulerSync = this.syncSchedulers().finally(() => {
      this.schedulerSync = null;
    });
  }

  private async syncSchedulers(): Promise<void> {
    const queues = this.availableProducerQueues();
    if (queues.size === 0) return;

    try {
      for (const definition of BACKGROUND_JOB_DEFINITIONS) {
        const enabled = this.isDefinitionEnabled(definition);
        const ownerQueueName = queueNameForDefinition(
          definition,
          this.topology,
        );
        for (const [queueName, queue] of queues) {
          if (!enabled || queueName !== ownerQueueName) {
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
              data: {
                schemaVersion: 2,
                source: 'job-scheduler',
                schedulerId: definition.schedulerId,
              },
              opts: this.jobOptions(definition.priority),
            },
          );
        }
      }
      this.schedulersSyncedAt = new Date();
      this.producerState = 'up';
      void this.observability.refreshNow();
      this.logger.log(
        `Background schedulers sincronizados topology=${this.topology} queueCount=${queues.size}`,
      );
    } catch (error) {
      this.producerState = 'down';
      this.reportInfrastructureError('scheduler-sync', error);
    }
  }

  private onJobFailed(
    job: Job<BackgroundJobData, BackgroundJobResult> | undefined,
    error: Error,
    sourceQueue: BackgroundSourceQueueName = BACKGROUND_QUEUE_NAME,
  ): void {
    if (!job) {
      this.reportInfrastructureError('job-failed-without-context', error);
      return;
    }

    const maxAttempts = job.opts.attempts ?? 1;
    const finalFailure = job.attemptsMade >= maxAttempts;
    const failureEnvelope = deadLetterData(job, error, new Date(), sourceQueue);
    const errorDescriptor = safeErrorDescriptor(error);
    this.logger.error(
      JSON.stringify({
        event: finalFailure
          ? 'background_job_exhausted'
          : 'background_job_retrying',
        job: failureEnvelope.sourceJobName,
        executionRef: this.executionRef(job),
        attempts: job.attemptsMade,
        maxAttempts,
        ...errorDescriptor,
      }),
    );

    if (!finalFailure || !this.deadLetterQueue) return;
    void this.writeFinalFailureToDeadLetter(job, failureEnvelope).catch(
      (dlqError: unknown) =>
        this.reportInfrastructureError('dead-letter-write', dlqError),
    );
  }

  private async writeFinalFailureToDeadLetter(
    sourceJob: Job<BackgroundJobData, BackgroundJobResult>,
    data: DeadLetterJobData,
  ): Promise<void> {
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) return;
    const client = backgroundJobsRedisOps(await deadLetterQueue.client);
    const jobId = deadLetterJobId(data);
    if (
      await this.cleanupRedrivenFailure(
        client,
        sourceJob,
        deadLetterQueue,
        jobId,
      )
    ) {
      return;
    }

    await deadLetterQueue.add('background.dead-letter', data, { jobId });
    // O fence pode ser confirmado enquanto o add BullMQ esta em voo. A
    // segunda leitura transforma essa corrida em limpeza idempotente.
    if (
      await this.cleanupRedrivenFailure(
        client,
        sourceJob,
        deadLetterQueue,
        jobId,
      )
    ) {
      return;
    }
    this.logger.error(
      JSON.stringify({
        event: 'background_job_dead_lettered',
        job: data.sourceJobName,
        executionRef: data.sourceJobRef,
        attempts: data.attempts,
        errorFingerprint: data.errorFingerprint,
      }),
    );
  }

  private startFailedJobReconciliation(): void {
    if (this.failedJobReconciliationTimer) return;

    this.requestFailedJobReconciliation();
    this.failedJobReconciliationTimer = setInterval(
      () => this.requestFailedJobReconciliation(),
      FAILED_JOB_RECONCILIATION_INTERVAL_MS,
    );
    this.failedJobReconciliationTimer.unref?.();
  }

  private requestFailedJobReconciliation(): void {
    if (this.closing || this.failedJobReconciliationRun) return;

    const run = this.reconcileFinalFailedJobs()
      .catch((error: unknown) =>
        this.reportInfrastructureError('dead-letter-reconciliation', error),
      )
      .finally(() => {
        if (this.failedJobReconciliationRun === run) {
          this.failedJobReconciliationRun = null;
        }
      });
    this.failedJobReconciliationRun = run;
  }

  private async reconcileFinalFailedJobs(): Promise<void> {
    const deadLetterQueue = this.deadLetterQueue;
    if (this.closing || !deadLetterQueue) return;

    // RETENCAO. A reconciliacao e a unica fonte capaz de reidratar a fila
    // inteira: ela recria um envelope para CADA job em `failed` e, depois de
    // uma drenagem, repovoaria a DLQ em um minuto. Acima do teto ela para de
    // escrever ate o operador drenar. O caminho vivo continua registrando toda
    // falha final — e ele que sustenta `deadLetterNewestAgeSeconds`, o sinal
    // de sangramento do readiness, que silenciar seria trocar acumulo por
    // cegueira.
    const deadLetterDepth = await deadLetterQueue.count();
    let budget = DEAD_LETTER_RECONCILIATION_CAPACITY - deadLetterDepth;
    // A transicao e o que interessa: repetir o aviso a cada 60s enquanto a DLQ
    // nao for drenada viraria ruido, e ruido constante deixa de ser sinal.
    if (budget <= 0 !== this.deadLetterReconciliationPaused) {
      this.deadLetterReconciliationPaused = budget <= 0;
      this.logger.warn(
        JSON.stringify({
          event: this.deadLetterReconciliationPaused
            ? 'background_job_dead_letter_reconciliation_paused'
            : 'background_job_dead_letter_reconciliation_resumed',
          deadLetterJobs: deadLetterDepth,
          capacity: DEAD_LETTER_RECONCILIATION_CAPACITY,
        }),
      );
    }
    if (budget <= 0) return;

    const sources = this.reconciliationQueues();
    for (const [sourceQueueName, sourceQueue] of sources) {
      if (this.closing || budget <= 0) return;
      budget -= await this.reconcileFinalFailedJobsForQueue(
        sourceQueueName,
        sourceQueue,
        deadLetterQueue,
        budget,
      );
    }
  }

  /** Retorna quantos envelopes foram materializados nesta passada. */
  private async reconcileFinalFailedJobsForQueue(
    sourceQueueName: BackgroundSourceQueueName,
    sourceQueue: MainQueue,
    deadLetterQueue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    budget: number,
  ): Promise<number> {
    const client = backgroundJobsRedisOps(await deadLetterQueue.client);
    let offset =
      sourceQueueName === BACKGROUND_QUEUE_NAME
        ? this.failedJobReconciliationOffset
        : (this.failedJobReconciliationOffsets.get(sourceQueueName) ?? 0);
    let pages = 0;
    let scanned = 0;
    let reconciled = 0;

    while (pages < FAILED_JOB_RECONCILIATION_MAX_PAGES && !this.closing) {
      const pageStart = offset;
      const jobs = await sourceQueue.getJobs(
        ['failed'],
        pageStart,
        pageStart + FAILED_JOB_RECONCILIATION_PAGE_SIZE - 1,
        true,
      );
      pages += 1;
      scanned += jobs.length;

      for (const job of jobs) {
        if (reconciled >= budget) break;
        if ((await job.getState()) !== 'failed') continue;

        const data = deadLetterDataFromFailedJob(
          job,
          undefined,
          sourceQueueName,
        );
        const jobId = deadLetterJobId(data);
        if (
          await this.cleanupRedrivenFailure(client, job, deadLetterQueue, jobId)
        ) {
          continue;
        }
        if (await deadLetterQueue.getJob(jobId)) continue;

        await deadLetterQueue.add('background.dead-letter', data, {
          // O lookup reduz escrita/log repetido; o ID continua sendo a
          // garantia atomica quando workers concorrentes observam a ausencia.
          jobId,
        });
        // Fecha a corrida em que o redrive confirma seu tombstone entre a
        // primeira leitura e a escrita deterministica na DLQ.
        if (
          await this.cleanupRedrivenFailure(client, job, deadLetterQueue, jobId)
        ) {
          continue;
        }
        reconciled += 1;
      }

      // Orcamento estourado no meio da pagina: sair sem avancar o cursor, para
      // que o restante dela seja retomado quando houver espaco na DLQ.
      if (reconciled >= budget) break;

      if (jobs.length < FAILED_JOB_RECONCILIATION_PAGE_SIZE) {
        offset = 0;
        this.setFailedJobReconciliationOffset(sourceQueueName, 0);
        break;
      }

      offset = pageStart + jobs.length;
      // O cursor so avanca depois de a pagina inteira estar garantida na DLQ.
      // Em crash/erro, a pagina reaparece e os IDs deterministas deduplicam.
      this.setFailedJobReconciliationOffset(sourceQueueName, offset);
    }

    if (reconciled > 0) {
      this.logger.warn(
        JSON.stringify({
          event: 'background_job_dead_letter_reconciled',
          scanned,
          reconciled,
          pages,
          queue: sourceQueueName,
          nextOffset: offset,
        }),
      );
    }
    return reconciled;
  }

  private ensureFailedJobsQueue(
    queueName: BackgroundSourceQueueName = BACKGROUND_QUEUE_NAME,
  ) {
    const producer = this.producerQueues.get(queueName);
    if (producer) return producer;
    if (queueName === BACKGROUND_QUEUE_NAME && this.producerQueue) {
      return this.producerQueue;
    }
    const existing = this.failedJobsQueues.get(queueName);
    if (existing) return existing;
    if (queueName === BACKGROUND_QUEUE_NAME && this.failedJobsQueue) {
      return this.failedJobsQueue;
    }

    const queue = this.createQueue(queueName);
    queue.on('error', (error) =>
      this.reportInfrastructureError(`failed-jobs-queue:${queueName}`, error),
    );
    this.failedJobsQueues.set(queueName, queue);
    if (queueName === BACKGROUND_QUEUE_NAME) this.failedJobsQueue = queue;
    return queue;
  }

  private createQueue(queueName: BackgroundSourceQueueName): MainQueue {
    return new Queue<
      BackgroundJobData,
      BackgroundJobResult,
      string,
      BackgroundJobData,
      BackgroundJobResult,
      string
    >(queueName, {
      connection: this.connectionOptions('producer'),
      prefix: this.queuePrefix(),
    });
  }

  private createWorker(queueName: BackgroundSourceQueueName): BackgroundWorker {
    return new Worker<BackgroundJobData, BackgroundJobResult>(
      queueName,
      (job) => this.processor.process(job),
      {
        connection: this.connectionOptions('worker'),
        prefix: this.queuePrefix(),
        concurrency: this.workerConcurrency(queueName),
        lockDuration: this.config.get<number>(
          'BACKGROUND_JOBS_LOCK_DURATION_MS',
          120_000,
        ),
        maxStalledCount: 1,
        metrics: { maxDataPoints: 24 * 60 },
      },
    );
  }

  private workerConcurrency(queueName: BackgroundSourceQueueName): number {
    if (this.topology === 'lanes' && queueName === BACKGROUND_QUEUE_NAME) {
      return 1;
    }
    const lane = Object.entries(BACKGROUND_LANE_QUEUE_NAMES).find(
      ([, name]) => name === queueName,
    )?.[0];
    const specific = lane
      ? Number(
          this.rawConfig(
            `BACKGROUND_JOBS_${lane.toUpperCase()}_CONCURRENCY`,
            '',
          ),
        )
      : Number.NaN;
    if (Number.isSafeInteger(specific) && specific > 0) return specific;
    return this.config.get<number>('BACKGROUND_JOBS_CONCURRENCY', 3);
  }

  private availableProducerQueues(): ReadonlyMap<
    BackgroundSourceQueueName,
    MainQueue
  > {
    if (this.producerQueues.size > 0) return this.producerQueues;
    return this.producerQueue
      ? new Map([[BACKGROUND_QUEUE_NAME, this.producerQueue]])
      : new Map();
  }

  private reconciliationQueues(): ReadonlyMap<
    BackgroundSourceQueueName,
    MainQueue
  > {
    if (this.failedJobsQueues.size > 0) return this.failedJobsQueues;
    if (this.producerQueues.size > 0) return this.producerQueues;
    const queue = this.producerQueue ?? this.failedJobsQueue;
    return queue ? new Map([[BACKGROUND_QUEUE_NAME, queue]]) : new Map();
  }

  private setFailedJobReconciliationOffset(
    queueName: BackgroundSourceQueueName,
    offset: number,
  ): void {
    if (queueName === BACKGROUND_QUEUE_NAME) {
      this.failedJobReconciliationOffset = offset;
    } else {
      this.failedJobReconciliationOffsets.set(queueName, offset);
    }
  }

  private sourceQueue(queueName: BackgroundSourceQueueName): MainQueue {
    const queue =
      this.producerQueues.get(queueName) ??
      this.failedJobsQueues.get(queueName) ??
      (queueName === BACKGROUND_QUEUE_NAME
        ? (this.producerQueue ?? this.failedJobsQueue)
        : null);
    if (queue) return queue;
    if (!this.runtime.producer) {
      throw new ServiceUnavailableException('Fila de origem indisponivel');
    }
    const created = this.createQueue(queueName);
    created.on('error', (error) =>
      this.reportInfrastructureError(`source-queue:${queueName}`, error),
    );
    this.producerQueues.set(queueName, created);
    return created;
  }

  private redriveQueue(sourceJobName: string | null): MainQueue {
    if (
      !sourceJobName ||
      !Object.values(BackgroundJobName).includes(
        sourceJobName as BackgroundJobName,
      )
    ) {
      throw new ConflictException('Journal de redrive incompleto');
    }
    return this.sourceQueue(
      queueNameForJob(sourceJobName as BackgroundJobName, this.topology),
    );
  }

  private rawConfig(key: string, fallback = ''): string {
    const value = this.config.get<string>(key) ?? process.env[key] ?? fallback;
    return typeof value === 'string' ? value.trim() : fallback;
  }

  private ensureDeadLetterQueue() {
    if (this.deadLetterQueue) return this.deadLetterQueue;
    const queue = new Queue<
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
    queue.on('error', (error) =>
      this.reportInfrastructureError('dead-letter-queue', error),
    );
    this.deadLetterQueue = queue;
    return queue;
  }

  private jobOptions(priority: number): JobsOptions {
    return {
      priority,
      attempts: this.config.get<number>('BACKGROUND_JOBS_ATTEMPTS', 5),
      backoff: {
        type: 'exponential',
        delay: this.config.get<number>('BACKGROUND_JOBS_BACKOFF_MS', 1_000),
      },
      removeOnComplete: { age: 60 * 60, count: 1_000 },
      removeOnFail: {
        age: FAILED_JOB_RETENTION_SECONDS,
        count: FAILED_JOB_RETENTION_COUNT,
      },
    };
  }

  private assertOperationalQueue(): void {
    if (
      this.runtime.mode !== 'queue' ||
      !this.runtime.producer ||
      this.producerState !== 'up'
    ) {
      throw new ServiceUnavailableException('Fila operacional indisponivel');
    }
  }

  private isDeadLetterData(value: unknown): value is DeadLetterJobData {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const candidate = value as Record<string, unknown>;
    const knownNames = new Set<string>([
      ...BACKGROUND_JOB_DEFINITIONS.map((definition) => definition.name),
      'unknown',
    ]);
    const validScheduledAt =
      candidate.schemaVersion === 1
        ? candidate.scheduledAt === undefined ||
          candidate.scheduledAt === null ||
          this.parseCanonicalTimestamp(candidate.scheduledAt) !== null
        : candidate.schemaVersion === 2 &&
          Object.prototype.hasOwnProperty.call(candidate, 'scheduledAt') &&
          (candidate.scheduledAt === null ||
            this.parseCanonicalTimestamp(candidate.scheduledAt) !== null);
    return (
      validScheduledAt &&
      isBackgroundSourceQueueName(candidate.sourceQueue) &&
      typeof candidate.sourceJobName === 'string' &&
      knownNames.has(candidate.sourceJobName) &&
      typeof candidate.sourceJobRef === 'string' &&
      /^[a-f0-9]{24}$/.test(candidate.sourceJobRef) &&
      typeof candidate.attempts === 'number' &&
      Number.isInteger(candidate.attempts) &&
      candidate.attempts > 0 &&
      typeof candidate.failedAt === 'string' &&
      typeof candidate.errorType === 'string' &&
      typeof candidate.errorFingerprint === 'string' &&
      /^[a-f0-9]{64}$/.test(candidate.errorFingerprint)
    );
  }

  private isDefinitionEnabled(
    definition: (typeof BACKGROUND_JOB_DEFINITIONS)[number],
  ): boolean {
    switch (definition.name) {
      case BackgroundJobName.OutboxRelay:
        return shouldScheduleOutboxRelay(this.config);
      case BackgroundJobName.WebhookDelivery:
        return this.config.get<string>('WEBHOOKS_ENABLED', 'false') === 'true';
      case BackgroundJobName.OperationalLoadCapture:
        return shouldScheduleLoadMonitor(this.config);
      case BackgroundJobName.OperationalAlertsScan:
        return shouldScheduleAlertsEngine(this.config);
      case BackgroundJobName.SinapseOutcomeEvaluate:
        return shouldScheduleOutcomeMonitor(this.config);
      case BackgroundJobName.SinapsePatternRefresh:
        return shouldSchedulePatternMonitor(this.config);
      case BackgroundJobName.SinapseConsolidationRun:
        return shouldScheduleConsolidationMonitor(this.config);
      case BackgroundJobName.SinapseInitiativeScan:
        return shouldScheduleInitiativeMonitor(this.config);
      default:
        return (
          this.config.get<string>(definition.enabledConfigKey, 'auto') !==
          'false'
        );
    }
  }

  private parseCanonicalTimestamp(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const timestamp = Date.parse(value);
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
    return new Date(timestamp).toISOString() === value ? timestamp : null;
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private redriveTombstoneKey(deadLetterId: string): string {
    return `${this.queuePrefix()}:ops:redrive:completed-v1:${this.hash(deadLetterId)}`;
  }

  private resolutionTombstoneKey(deadLetterId: string): string {
    return `${this.queuePrefix()}:ops:resolution:terminal-v1:${this.hash(deadLetterId)}`;
  }

  private async cleanupRedrivenFailure(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    sourceJob: Job<BackgroundJobData, BackgroundJobResult>,
    deadLetterQueue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    deadLetterId: string,
  ): Promise<boolean> {
    if (
      !(await client.get(this.resolutionTombstoneKey(deadLetterId))) &&
      !(await client.get(this.redriveTombstoneKey(deadLetterId)))
    ) {
      return false;
    }
    const recreatedDeadLetter = await deadLetterQueue.getJob(deadLetterId);
    if (recreatedDeadLetter) await recreatedDeadLetter.remove();
    await sourceJob.remove();
    return true;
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
    this.logger.error(
      JSON.stringify({
        event: 'background_jobs_infrastructure_error',
        component,
        ...safeErrorDescriptor(error),
      }),
    );
  }
}
