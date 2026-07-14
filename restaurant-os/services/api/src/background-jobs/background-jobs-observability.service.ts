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
import {
  MetricsService,
  type BackgroundJobsMetricSnapshot,
} from '../observability/metrics.service';
import type { BackgroundJobResult } from './background-job.processor';
import { BackgroundJobWatermarkService } from './background-job-watermark.service';
import {
  BACKGROUND_JOB_DEFINITIONS,
  BackgroundJobName,
  isBackgroundJobWatermarked,
  type BackgroundJobData,
  type BackgroundJobsOperationalSnapshot,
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
  private deadLetterQueue: DeadLetterQueue | null = null;
  private worker: BackgroundWorker | null = null;
  private schedulerBaseline: (() => Date | null) | null = null;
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
    heartbeatAgeSeconds: null,
    queueDepth: { ...EMPTY_DEPTH },
    oldestPendingAgeSeconds: null,
    completedTotal: 0,
    failedTotal: 0,
    deadLetterJobs: 0,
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
    this.queue = queue;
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

  attachWorker(worker: BackgroundWorker): void {
    this.worker = worker;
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

    const worker = this.worker;
    if (!worker) return;
    try {
      const client = backgroundJobsRedisOps(await worker.client);
      await client.zrem(this.heartbeatRegistryKey(), this.workerId);
    } catch {
      // O TTL remove o heartbeat mesmo quando o shutdown ocorre sem Redis.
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
    const queue = this.queue;
    const deadLetterQueue = this.deadLetterQueue;
    if (!queue || !deadLetterQueue) return;

    try {
      const now = Date.now();
      const durableJobNames = BACKGROUND_JOB_DEFINITIONS.filter(
        (definition) =>
          this.isDefinitionEnabled(definition) &&
          isBackgroundJobWatermarked(definition.name),
      ).map((definition) => definition.name);
      const client = backgroundJobsRedisOps(await queue.client);
      await client.zremrangebyscore(this.heartbeatRegistryKey(), '-inf', now);
      const heartbeats = await client.zrangebyscore(
        this.heartbeatRegistryKey(),
        now,
        '+inf',
        'WITHSCORES',
      );
      const [
        counts,
        deadLetterCounts,
        pendingJobs,
        completedJobs,
        completedMetrics,
        failedMetrics,
        completedWatermarks,
      ] = await Promise.all([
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
        deadLetterQueue.getJobCounts(
          'wait',
          'active',
          'delayed',
          'failed',
          'paused',
          'prioritized',
          'waiting-children',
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
        this.watermarks.lastCompletedAt(durableJobNames),
      ]);

      const queueDepth = {
        waiting: counts.wait ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        prioritized: counts.prioritized ?? 0,
        paused: counts.paused ?? 0,
        waitingChildren: counts['waiting-children'] ?? 0,
        totalPending: 0,
      };
      queueDepth.totalPending =
        queueDepth.waiting +
        queueDepth.active +
        queueDepth.delayed +
        queueDepth.prioritized +
        queueDepth.paused +
        queueDepth.waitingChildren;

      const pendingTimestamps = pendingJobs
        .map((job) => job.timestamp)
        .filter((value): value is number => Number.isFinite(value));
      const oldestPendingAgeSeconds = pendingTimestamps.length
        ? Math.max(0, (now - Math.min(...pendingTimestamps)) / 1000)
        : null;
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
        completedJobs,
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
      const ready =
        heartbeatScores.length > 0 && deadLetterJobs === 0 && lagHealthy;

      this.snapshot = {
        state: 'up',
        ready,
        lastSuccessfulProbeAt: new Date(now).toISOString(),
        snapshotAgeSeconds: 0,
        activeWorkers: heartbeatScores.length,
        heartbeatAgeSeconds,
        queueDepth,
        oldestPendingAgeSeconds,
        completedTotal: completedMetrics.meta.count,
        failedTotal: failedMetrics.meta.count,
        deadLetterJobs,
        schedulerLagSeconds,
        lastProbeErrorAt: this.snapshot.lastProbeErrorAt,
      };
      this.publishMetrics();
    } catch (error) {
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
    const worker = this.worker;
    if (!worker) return;
    try {
      const client = backgroundJobsRedisOps(await worker.client);
      const expiresAt =
        Date.now() +
        this.config.get<number>('BACKGROUND_JOBS_HEARTBEAT_TTL_MS', 15_000);
      await client.zadd(this.heartbeatRegistryKey(), expiresAt, this.workerId);
      await client.expire(this.heartbeatRegistryKey(), 24 * 60 * 60);
    } catch (error) {
      this.reportFailure('heartbeat', error);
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
      const latest = completedJobs.find(
        (job) =>
          job.name === definition.name &&
          job.returnvalue?.executed === true &&
          Number.isFinite(job.finishedOn ?? job.processedOn ?? job.timestamp),
      );
      const retainedCompletion =
        latest?.finishedOn ?? latest?.processedOn ?? latest?.timestamp;
      const durableCompletion = completedWatermarks
        .get(definition.name)
        ?.getTime();
      const completionCandidates = [
        retainedCompletion,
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
