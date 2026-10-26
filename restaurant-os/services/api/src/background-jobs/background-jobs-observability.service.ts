import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Queue, Worker } from 'bullmq';
import {
  shouldScheduleAlertsEngine,
  shouldScheduleConsolidationMonitor,
  shouldScheduleInitiativeMonitor,
  shouldScheduleLoadMonitor,
  shouldScheduleOutboxRelay,
  shouldScheduleOutcomeMonitor,
  shouldSchedulePatternMonitor,
} from '../config/runtime-flags';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import {
  MetricsService,
  type BackgroundJobsMetricSnapshot,
} from '../observability/metrics.service';
import type { BackgroundJobResult } from './background-job.processor';
import { BackgroundJobWatermarkService } from './background-job-watermark.service';
import {
  queueNameForDefinition,
  resolveBackgroundJobsTopology,
} from './background-job-topology';
import {
  BACKGROUND_JOB_DEFINITIONS,
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobName,
  isBackgroundJobWatermarked,
  type BackgroundJobData,
  type BackgroundJobsOperationalSnapshot,
  type BackgroundSourceQueueName,
  type BackgroundWorkerLane,
  type DeadLetterJobData,
} from './background-jobs.types';
import { backgroundJobsRedisOps } from './redis-ops';

type MainQueue = Queue<
  BackgroundJobData,
  BackgroundJobResult,
  string,
  BackgroundJobData,
  BackgroundJobResult,
  string
>;

type DeadLetterQueue = Queue<
  DeadLetterJobData,
  void,
  string,
  DeadLetterJobData,
  void,
  string
>;

type BackgroundWorker = Worker<BackgroundJobData, BackgroundJobResult, string>;

const EMPTY_DEPTH = {
  waiting: 0,
  active: 0,
  delayed: 0,
  prioritized: 0,
  paused: 0,
  waitingChildren: 0,
  totalPending: 0,
};

@Injectable()
export class BackgroundJobsObservabilityService implements OnModuleDestroy {
  private readonly logger = new Logger(BackgroundJobsObservabilityService.name);
  private readonly workerId = randomUUID();
  private queue: MainQueue | null = null;
  private readonly queues = new Map<BackgroundSourceQueueName, MainQueue>();
  private deadLetterQueue: DeadLetterQueue | null = null;
  private worker: BackgroundWorker | null = null;
  private readonly workers = new Map<
    BackgroundSourceQueueName,
    BackgroundWorker
  >();
  private schedulerBaseline: (() => Date | null) | null = null;
  private producerGeneration = 0;
  private readonly observedCompletedAt = new Map<BackgroundJobName, number>();
  private pollTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private pollInFlight = false;
  private heartbeatInFlight = false;
  private closing = false;
  private lastErrorLogAt = 0;
  private snapshot: BackgroundJobsOperationalSnapshot = {
    state: 'pending',
    ready: false,
    lastSuccessfulProbeAt: null,
    snapshotAgeSeconds: null,
    activeWorkers: 0,
    workerLanes: emptyWorkerLanes(),
    heartbeatAgeSeconds: null,
    queueDepth: { ...EMPTY_DEPTH },
    oldestPendingAgeSeconds: null,
    completedTotal: 0,
    failedTotal: 0,
    deadLetterJobs: 0,
    deadLetterNewestAgeSeconds: null,
    schedulerLagSeconds: Object.fromEntries(
      BACKGROUND_JOB_DEFINITIONS.map((definition) => [definition.name, null]),
    ),
    lastProbeErrorAt: null,
  };

  constructor(
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
    private readonly watermarks: BackgroundJobWatermarkService,
  ) {}

  attachProducer(
    queue: MainQueue,
    deadLetterQueue: DeadLetterQueue,
    schedulerBaseline: () => Date | null,
  ): void {
    this.attachProducers(
      new Map([[BACKGROUND_QUEUE_NAME, queue]]),
      deadLetterQueue,
      schedulerBaseline,
    );
  }

  attachProducers(
    queues: ReadonlyMap<BackgroundSourceQueueName, MainQueue>,
    deadLetterQueue: DeadLetterQueue,
    schedulerBaseline: () => Date | null,
  ): void {
    this.producerGeneration += 1;
    this.observedCompletedAt.clear();
    this.snapshot = {
      ...this.snapshot,
      state: 'pending',
      ready: false,
      lastSuccessfulProbeAt: null,
    };
    this.queues.clear();
    for (const [name, queue] of queues) this.queues.set(name, queue);
    this.queue = [...this.queues.values()][0] ?? null;
    this.deadLetterQueue = deadLetterQueue;
    this.schedulerBaseline = schedulerBaseline;
    if (this.pollTimer) return;

    const intervalMs = this.config.get<number>(
      'BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS',
      5_000,
    );
    this.pollTimer = setInterval(() => this.requestRefresh(), intervalMs);
    this.pollTimer.unref?.();
    this.requestRefresh();
  }

  attachWorker(
    worker: BackgroundWorker,
    queueName: BackgroundSourceQueueName = BACKGROUND_QUEUE_NAME,
  ): void {
    this.worker ??= worker;
    this.workers.set(queueName, worker);
    if (this.heartbeatTimer) return;

    const intervalMs = this.config.get<number>(
      'BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS',
      5_000,
    );
    this.heartbeatTimer = setInterval(
      () => this.requestHeartbeat(),
      intervalMs,
    );
    this.heartbeatTimer.unref?.();
    this.requestHeartbeat();
  }

  status(now = Date.now()): BackgroundJobsOperationalSnapshot {
    const lastSuccessfulAt = this.snapshot.lastSuccessfulProbeAt
      ? Date.parse(this.snapshot.lastSuccessfulProbeAt)
      : null;
    const snapshotAgeSeconds = lastSuccessfulAt
      ? Math.max(0, (now - lastSuccessfulAt) / 1000)
      : null;
    const stale =
      snapshotAgeSeconds === null ||
      snapshotAgeSeconds > this.maxSnapshotAgeSeconds();

    return {
      ...this.snapshot,
      state:
        this.snapshot.state === 'not-applicable'
          ? 'not-applicable'
          : stale && this.snapshot.state !== 'down'
            ? 'stale'
            : this.snapshot.state,
      ready: this.snapshot.ready && !stale,
      snapshotAgeSeconds,
      queueDepth: { ...this.snapshot.queueDepth },
      schedulerLagSeconds: { ...this.snapshot.schedulerLagSeconds },
    };
  }

  markNotApplicable(): void {
    this.snapshot = {
      ...this.snapshot,
      state: 'not-applicable',
      ready: false,
    };
    this.publishMetrics();
  }

  async refreshNow(): Promise<void> {
    await this.refresh();
  }

  async shutdown(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.pollTimer = null;
    this.heartbeatTimer = null;

    const workers =
      this.workers.size > 0
        ? [...this.workers]
        : this.worker
          ? ([[BACKGROUND_QUEUE_NAME, this.worker]] as const)
          : [];
    for (const [queueName, worker] of workers) {
      try {
        const client = backgroundJobsRedisOps(await worker.client);
        await client.zrem(
          this.heartbeatRegistryKey(),
          this.heartbeatMember(queueName),
        );
      } catch {
        // O TTL remove o heartbeat mesmo quando o shutdown ocorre sem Redis.
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.shutdown();
  }

  private requestRefresh(): void {
    if (this.closing || this.pollInFlight) return;
    this.pollInFlight = true;
    void this.refresh().finally(() => {
      this.pollInFlight = false;
    });
  }

  private async refresh(): Promise<void> {
    const producerGeneration = this.producerGeneration;
    const queues =
      this.queues.size > 0
        ? [...this.queues]
        : this.queue
          ? ([[BACKGROUND_QUEUE_NAME, this.queue]] as const)
          : [];
    const deadLetterQueue = this.deadLetterQueue;
    const primaryQueue = queues[0]?.[1];
    if (!primaryQueue || !deadLetterQueue) return;

    try {
      const now = Date.now();
      const durableJobNames = BACKGROUND_JOB_DEFINITIONS.filter(
        (definition) =>
          this.isDefinitionEnabled(definition) &&
          isBackgroundJobWatermarked(definition.name),
      ).map((definition) => definition.name);
      const client = backgroundJobsRedisOps(await primaryQueue.client);
      await client.zremrangebyscore(this.heartbeatRegistryKey(), '-inf', now);
      const heartbeats = await client.zrangebyscore(
        this.heartbeatRegistryKey(),
        now,
        '+inf',
        'WITHSCORES',
      );
      const [
        queueSnapshots,
        deadLetterCounts,
        deadLetterNewest,
        completedWatermarks,
      ] = await Promise.all([
        Promise.all(
          queues.map(async ([queueName, queue]) => {
            const [counts, pendingJobs, completedJobs, completed, failed] =
              await Promise.all([
                queue.getJobCounts(
                  'wait',
                  'active',
                  'delayed',
                  'prioritized',
                  'paused',
                  'waiting-children',
                  'completed',
                  'failed',
                ),
                queue.getJobs(
                  ['wait', 'active', 'delayed', 'prioritized'],
                  0,
                  99,
                  true,
                ),
                queue.getJobs(['completed'], 0, 199, false),
                queue.getMetrics('completed', 0, 0),
                queue.getMetrics('failed', 0, 0),
              ]);
            return {
              queueName,
              counts,
              pendingJobs,
              completedJobs,
              completed: completed.meta.count,
              failed: failed.meta.count,
            };
          }),
        ),
        deadLetterQueue.getJobCounts(
          'wait',
          'active',
          'delayed',
          'failed',
          'paused',
          'prioritized',
          'waiting-children',
        ),
        // Uma unica entrada, a MAIS RECENTE (`asc = false`). Custa o mesmo
        // com 1 ou com 71 mil dead letters, e e o que distingue acumulo
        // historico de sangramento em curso.
        deadLetterQueue.getJobs(
          ['wait', 'active', 'delayed', 'failed', 'paused', 'prioritized'],
          0,
          0,
          false,
        ),
        this.watermarks.lastCompletedAt(durableJobNames),
      ]);

      // Um poll da origem anterior nao pode repovoar o cache apos reattach.
      if (producerGeneration !== this.producerGeneration) return;
      const queueDepth = {
        waiting: sum(queueSnapshots, (item) => item.counts.wait ?? 0),
        active: sum(queueSnapshots, (item) => item.counts.active ?? 0),
        delayed: sum(queueSnapshots, (item) => item.counts.delayed ?? 0),
        prioritized: sum(
          queueSnapshots,
          (item) => item.counts.prioritized ?? 0,
        ),
        paused: sum(queueSnapshots, (item) => item.counts.paused ?? 0),
        waitingChildren: sum(
          queueSnapshots,
          (item) => item.counts['waiting-children'] ?? 0,
        ),
        totalPending: 0,
      };
      queueDepth.totalPending =
        queueDepth.waiting +
        queueDepth.active +
        queueDepth.delayed +
        queueDepth.prioritized +
        queueDepth.paused +
        queueDepth.waitingChildren;

      const pendingTimestamps = queueSnapshots
        .flatMap((snapshot) => snapshot.pendingJobs)
        .map((job) => job.timestamp)
        .filter((value): value is number => Number.isFinite(value));
      const oldestPendingAgeSeconds = pendingTimestamps.length
        ? Math.max(0, (now - Math.min(...pendingTimestamps)) / 1000)
        : null;
      const heartbeatMembers = heartbeats.filter(
        (_value, index) => index % 2 === 0,
      );
      const heartbeatScores = heartbeats
        .filter((_value, index) => index % 2 === 1)
        .map(Number)
        .filter(Number.isFinite);
      const heartbeatTtlMs = this.config.get<number>(
        'BACKGROUND_JOBS_HEARTBEAT_TTL_MS',
        15_000,
      );
      const latestHeartbeatAt = heartbeatScores.length
        ? Math.max(...heartbeatScores) - heartbeatTtlMs
        : null;
      const heartbeatAgeSeconds = latestHeartbeatAt
        ? Math.max(0, (now - latestHeartbeatAt) / 1000)
        : null;
      const schedulerLagSeconds = this.schedulerLag(
        queueSnapshots.flatMap((snapshot) => snapshot.completedJobs),
        completedWatermarks,
        now,
      );
      const deadLetterJobs =
        (deadLetterCounts.wait ?? 0) +
        (deadLetterCounts.active ?? 0) +
        (deadLetterCounts.delayed ?? 0) +
        (deadLetterCounts.failed ?? 0) +
        (deadLetterCounts.paused ?? 0) +
        (deadLetterCounts.prioritized ?? 0) +
        (deadLetterCounts['waiting-children'] ?? 0);
      const lagHealthy = this.isLagHealthy(schedulerLagSeconds);
      const activeWorkerQueues = new Set(
        heartbeatMembers.map((member) => this.heartbeatQueueName(member)),
      );
      const requiredWorkerQueues = this.requiredWorkerQueueNames();
      const workerLanes = workerLaneSnapshot(
        requiredWorkerQueues,
        heartbeatMembers.map((member) => this.heartbeatQueueName(member)),
      );
      const deadLetterNewestTimestamp = deadLetterNewest[0]?.timestamp;
      const deadLetterNewestAgeSeconds = Number.isFinite(
        deadLetterNewestTimestamp,
      )
        ? Math.max(0, (now - deadLetterNewestTimestamp) / 1000)
        : null;

      // JANELA DE SANGRAMENTO. `deadLetterJobs` e um contador cumulativo:
      // usa-lo como porta binaria (`=== 0`) transformava qualquer mensagem
      // envenenada de meses atras num 503 permanente. Em producao isso ja
      // aconteceu — 71 mil dead letters historicos com fila corrente vazia,
      // quatro workers de pe e lag zero, e ainda assim readiness falsa.
      //
      // O problema nao e cosmetico: um sinal que nunca fica verde para de ser
      // sinal. Degradacao real (worker caido, lag subindo) fica invisivel atras
      // do vermelho permanente, que e fadiga de alerta por construcao.
      //
      // O que responde "estamos sangrando AGORA" e a RECENCIA, nao a contagem.
      // O acumulo continua publicado em `deadLetterJobs`, com alerta proprio e
      // runbook de classificacao — ele exige trabalho humano, nao um 503.
      const bleedingWindowSeconds = this.config.get<number>(
        'BACKGROUND_JOBS_DEAD_LETTER_BLEEDING_WINDOW_SECONDS',
        900,
      );
      const deadLetterBleeding =
        deadLetterNewestAgeSeconds !== null &&
        deadLetterNewestAgeSeconds <= bleedingWindowSeconds;

      const ready =
        requiredWorkerQueues.every((queueName) =>
          activeWorkerQueues.has(queueName),
        ) &&
        !deadLetterBleeding &&
        lagHealthy;

      this.snapshot = {
        state: 'up',
        ready,
        lastSuccessfulProbeAt: new Date(now).toISOString(),
        snapshotAgeSeconds: 0,
        activeWorkers: heartbeatScores.length,
        workerLanes,
        heartbeatAgeSeconds,
        queueDepth,
        oldestPendingAgeSeconds,
        completedTotal: sum(queueSnapshots, (item) => item.completed),
        failedTotal: sum(queueSnapshots, (item) => item.failed),
        deadLetterJobs,
        deadLetterNewestAgeSeconds,
        schedulerLagSeconds,
        lastProbeErrorAt: this.snapshot.lastProbeErrorAt,
      };
      this.publishMetrics();
    } catch (error) {
      if (producerGeneration !== this.producerGeneration) return;
      this.snapshot = {
        ...this.snapshot,
        state: 'down',
        ready: false,
        lastProbeErrorAt: new Date().toISOString(),
      };
      this.publishMetrics();
      this.reportFailure('probe', error);
    }
  }

  private requestHeartbeat(): void {
    if (this.closing || this.heartbeatInFlight) return;
    this.heartbeatInFlight = true;
    void this.writeHeartbeat().finally(() => {
      this.heartbeatInFlight = false;
    });
  }

  private async writeHeartbeat(): Promise<void> {
    const workers =
      this.workers.size > 0
        ? [...this.workers]
        : this.worker
          ? ([[BACKGROUND_QUEUE_NAME, this.worker]] as const)
          : [];
    for (const [queueName, worker] of workers) {
      try {
        const client = backgroundJobsRedisOps(await worker.client);
        const expiresAt =
          Date.now() +
          this.config.get<number>('BACKGROUND_JOBS_HEARTBEAT_TTL_MS', 15_000);
        await client.zadd(
          this.heartbeatRegistryKey(),
          expiresAt,
          this.heartbeatMember(queueName),
        );
        await client.expire(this.heartbeatRegistryKey(), 24 * 60 * 60);
      } catch (error) {
        this.reportFailure('heartbeat', error);
      }
    }
  }

  private schedulerLag(
    completedJobs: Array<{
      name: string;
      timestamp: number;
      processedOn?: number;
      finishedOn?: number;
      returnvalue?: BackgroundJobResult;
    }>,
    completedWatermarks: ReadonlyMap<BackgroundJobName, Date>,
    now: number,
  ): Record<string, number | null> {
    const result: Record<string, number | null> = {};
    for (const definition of BACKGROUND_JOB_DEFINITIONS) {
      if (!this.isDefinitionEnabled(definition)) continue;
      const intervalMs = this.config.get<number>(
        definition.intervalConfigKey,
        definition.defaultIntervalMs,
      );
      // Durante a migracao de topology, a mesma definicao pode ter historico
      // retido tanto na fila legacy quanto na lane nova. A ordem entre filas
      // nao representa recencia; escolher o primeiro match mantém o lag preso
      // na ultima execucao legacy mesmo quando a lane esta saudavel.
      const retainedCompletion = completedJobs.reduce<number | null>(
        (latest, job) => {
          if (
            job.name !== definition.name ||
            job.returnvalue?.executed !== true
          ) {
            return latest;
          }
          const completedAt =
            job.finishedOn ?? job.processedOn ?? job.timestamp;
          if (
            !Number.isFinite(completedAt) ||
            completedAt <= 0 ||
            completedAt > now
          )
            return latest;
          return latest === null ? completedAt : Math.max(latest, completedAt);
        },
        null,
      );
      // A amostra do BullMQ e movel: sair dos ultimos 200 nao apaga um
      // sucesso ja observado. Guardamos apenas nomes das definicoes acima,
      // sem renovar o instante a cada poll e sem mudar execucao ou redrive.
      let observedCompletion = this.observedCompletedAt.get(definition.name);
      if (observedCompletion !== undefined && observedCompletion > now) {
        this.observedCompletedAt.delete(definition.name);
        observedCompletion = undefined;
      }
      if (retainedCompletion !== null) {
        observedCompletion = Math.max(
          observedCompletion ?? 0,
          retainedCompletion,
        );
        this.observedCompletedAt.set(definition.name, observedCompletion);
      }
      const durableCompletion = completedWatermarks
        .get(definition.name)
        ?.getTime();
      const completionCandidates = [
        observedCompletion,
        durableCompletion,
      ].filter(
        (value): value is number =>
          typeof value === 'number' && Number.isFinite(value),
      );
      const baseline = completionCandidates.length
        ? Math.max(...completionCandidates)
        : (this.schedulerBaseline?.()?.getTime() ?? null);
      result[definition.name] =
        baseline === null
          ? null
          : Math.max(0, (now - baseline - intervalMs) / 1000);
    }
    return result;
  }

  private isLagHealthy(lags: Record<string, number | null>): boolean {
    const multiplier = this.config.get<number>(
      'BACKGROUND_JOBS_MAX_LAG_MULTIPLIER',
      3,
    );
    return BACKGROUND_JOB_DEFINITIONS.every((definition) => {
      if (!(definition.name in lags)) return true;
      const lag = lags[definition.name];
      if (lag === null) return false;
      const intervalMs = this.config.get<number>(
        definition.intervalConfigKey,
        definition.defaultIntervalMs,
      );
      return lag <= ((multiplier - 1) * intervalMs) / 1000;
    });
  }

  private isDefinitionEnabled(
    definition: (typeof BACKGROUND_JOB_DEFINITIONS)[number],
  ): boolean {
    switch (definition.name) {
      case BackgroundJobName.OutboxRelay:
        return shouldScheduleOutboxRelay(this.config);
      case BackgroundJobName.WebhookDelivery:
        return (
          resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
            .INTEGRATION_WRITES_ENABLED &&
          this.config.get<string>('WEBHOOKS_ENABLED', 'false') === 'true'
        );
      case BackgroundJobName.IntegrationSync:
        return (
          (resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
            .INTEGRATION_WRITES_ENABLED ||
            resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
              .IFOOD_ORDERS_ENABLED ||
            resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
              .IFOOD_MANAGEMENT_ENABLED) &&
          this.config.get<string>('INTEGRATION_SYNC_ENABLED', 'false') ===
            'true'
        );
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

  private publishMetrics(): void {
    const status = this.status();
    const metric: BackgroundJobsMetricSnapshot = {
      observedAtMs: status.lastSuccessfulProbeAt
        ? Date.parse(status.lastSuccessfulProbeAt)
        : null,
      maxSnapshotAgeSeconds: this.maxSnapshotAgeSeconds(),
      probeReady: status.ready,
      activeWorkers: status.activeWorkers,
      workerLanes: status.workerLanes,
      heartbeatAgeSeconds: status.heartbeatAgeSeconds,
      queueJobs: {
        waiting: status.queueDepth.waiting,
        active: status.queueDepth.active,
        delayed: status.queueDepth.delayed,
        prioritized: status.queueDepth.prioritized,
        paused: status.queueDepth.paused,
        waitingChildren: status.queueDepth.waitingChildren,
      },
      oldestPendingAgeSeconds: status.oldestPendingAgeSeconds,
      completedTotal: status.completedTotal,
      failedTotal: status.failedTotal,
      deadLetterJobs: status.deadLetterJobs,
      schedulerLagSeconds: status.schedulerLagSeconds,
    };
    this.metrics.observeBackgroundJobs(metric);
  }

  private heartbeatRegistryKey(): string {
    const prefix = this.config.get<string>(
      'BACKGROUND_JOBS_QUEUE_PREFIX',
      'restaurant-os',
    );
    return `${prefix}:ops:background-v1:workers`;
  }

  private heartbeatMember(queueName: BackgroundSourceQueueName): string {
    return `${queueName}:${this.workerId}`;
  }

  private heartbeatQueueName(member: string): BackgroundSourceQueueName {
    for (const queueName of this.queues.keys()) {
      if (member.startsWith(`${queueName}:`)) return queueName;
    }
    // Heartbeats v1 continham somente UUID. Durante o rollout eles pertencem
    // exclusivamente a background-v1 e continuam validos para rollback.
    return BACKGROUND_QUEUE_NAME;
  }

  private requiredWorkerQueueNames(): readonly BackgroundSourceQueueName[] {
    const topology = resolveBackgroundJobsTopology(this.config);
    return [
      ...new Set(
        BACKGROUND_JOB_DEFINITIONS.filter((definition) =>
          this.isDefinitionEnabled(definition),
        ).map((definition) => queueNameForDefinition(definition, topology)),
      ),
    ];
  }

  private maxSnapshotAgeSeconds(): number {
    return (
      this.config.get<number>('BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS', 15_000) /
      1000
    );
  }

  private reportFailure(component: 'probe' | 'heartbeat', error: unknown) {
    const now = Date.now();
    if (now - this.lastErrorLogAt < 30_000) return;
    this.lastErrorLogAt = now;
    const candidate = error as { name?: unknown; code?: unknown };
    this.logger.error(
      JSON.stringify({
        event: 'background_jobs_observability_error',
        component,
        errorType:
          typeof candidate?.name === 'string'
            ? candidate.name.slice(0, 64)
            : 'Error',
        ...(typeof candidate?.code === 'string'
          ? {
              errorCode: candidate.code
                .replace(/[^A-Za-z0-9_-]/g, '')
                .slice(0, 32),
            }
          : {}),
      }),
    );
  }
}

const QUEUE_WORKER_LANES: Record<
  BackgroundSourceQueueName,
  BackgroundWorkerLane
> = {
  [BACKGROUND_QUEUE_NAME]: 'legacy',
  [BACKGROUND_LANE_QUEUE_NAMES.critical]: 'critical',
  [BACKGROUND_LANE_QUEUE_NAMES.outbound]: 'outbound',
  [BACKGROUND_LANE_QUEUE_NAMES.analytics]: 'analytics',
};

function emptyWorkerLanes(): BackgroundJobsOperationalSnapshot['workerLanes'] {
  return {
    legacy: { required: false, activeWorkers: 0 },
    critical: { required: false, activeWorkers: 0 },
    outbound: { required: false, activeWorkers: 0 },
    analytics: { required: false, activeWorkers: 0 },
  };
}

function workerLaneSnapshot(
  requiredQueues: readonly BackgroundSourceQueueName[],
  activeQueues: readonly BackgroundSourceQueueName[],
): BackgroundJobsOperationalSnapshot['workerLanes'] {
  const lanes = emptyWorkerLanes();
  for (const queueName of requiredQueues) {
    lanes[QUEUE_WORKER_LANES[queueName]].required = true;
  }
  for (const queueName of activeQueues) {
    lanes[QUEUE_WORKER_LANES[queueName]].activeWorkers += 1;
  }
  return lanes;
}

function sum<T>(items: readonly T[], select: (item: T) => number): number {
  return items.reduce((total, item) => total + select(item), 0);
}
