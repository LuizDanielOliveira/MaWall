import {
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  resolveBackgroundJobsRuntime,
  shouldUseKafka,
} from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  evaluateOutboxReadiness,
  MetricsService,
  type OutboxMetricSnapshot,
  type OutboxReadinessStatus,
} from '../observability/metrics.service';
import { executeOutboxDatabaseTransaction } from './outbox-database-execution';

const EMPTY_EVENTS: OutboxMetricSnapshot['events'] = {
  PENDING: 0,
  PROCESSING: 0,
  PUBLISHED: 0,
  FAILED: 0,
  DEAD_LETTER: 0,
  SUPERSEDED_NOTIFICATION: 0,
};

@Injectable()
export class OutboxObservabilityService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(OutboxObservabilityService.name);
  private timer: NodeJS.Timeout | null = null;
  private refreshPromise: Promise<void> | null = null;
  private enabled = false;
  private snapshot: OutboxMetricSnapshot = {
    observedAtMs: null,
    maxSnapshotAgeSeconds: 30,
    enabled: false,
    probeReady: false,
    events: { ...EMPTY_EVENTS },
    oldestUnpublishedAgeSeconds: null,
    staleProcessingEvents: 0,
    quarantinedPublishers: 0,
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  onModuleInit() {
    if (resolveBackgroundJobsRuntime(this.config).role === 'worker') return;

    this.enabled = shouldUseKafka(this.config);
    this.snapshot = {
      ...this.snapshot,
      enabled: this.enabled,
      probeReady: !this.enabled,
      observedAtMs: Date.now(),
      maxSnapshotAgeSeconds:
        this.config.get<number>('OUTBOX_SNAPSHOT_MAX_AGE_MS', 30_000) / 1000,
    };
    this.metrics.observeOutbox(this.snapshot);
    if (!this.enabled) return;

    const intervalMs = this.config.get<number>(
      'OUTBOX_OBSERVABILITY_INTERVAL_MS',
      10_000,
    );
    this.timer = setInterval(() => this.requestRefresh(), intervalMs);
    this.timer.unref?.();
    this.requestRefresh();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.refreshPromise) await this.refreshPromise;
  }

  async refreshNow() {
    if (!this.enabled) return;
    if (!this.refreshPromise) {
      const operation = this.refresh().finally(() => {
        if (this.refreshPromise === operation) this.refreshPromise = null;
      });
      this.refreshPromise = operation;
    }
    await this.refreshPromise;
  }

  getReadiness(): OutboxReadinessStatus {
    return evaluateOutboxReadiness(this.snapshot);
  }

  private requestRefresh() {
    void this.refreshNow();
  }

  private async refresh() {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'outbox-observability',
        owner: 'OutboxObservabilityService.refresh',
        reason: 'Agregar saúde do outbox de todos os tenants para métricas',
      },
      () => this.refreshWithinSystemScope(),
    );
  }

  private async refreshWithinSystemScope() {
    if (!this.enabled) return;
    const lockTimeoutMs = this.config.get<number>(
      'OUTBOX_LOCK_TIMEOUT_MS',
      120_000,
    );

    try {
      const [row] = await executeOutboxDatabaseTransaction(
        this.prisma,
        this.config,
        (tx) =>
          tx.$queryRaw<OutboxProbeRow[]>(Prisma.sql`
            SELECT
              COUNT(*) FILTER (WHERE "status" = 'PENDING')::bigint AS "pending",
              COUNT(*) FILTER (WHERE "status" = 'PROCESSING')::bigint AS "processing",
              COUNT(*) FILTER (WHERE "status" = 'PUBLISHED')::bigint AS "published",
              COUNT(*) FILTER (WHERE "status" = 'FAILED')::bigint AS "failed",
              COUNT(*) FILTER (WHERE "status" = 'DEAD_LETTER')::bigint AS "deadLetter",
              COUNT(*) FILTER (WHERE "status" = 'SUPERSEDED_NOTIFICATION')::bigint AS "supersededNotification",
              EXTRACT(EPOCH FROM (
                CURRENT_TIMESTAMP - MIN("createdAt") FILTER (
                  WHERE "status" IN ('PENDING', 'PROCESSING', 'FAILED')
                )
              ))::double precision AS "oldestUnpublishedAgeSeconds",
              COUNT(*) FILTER (
                WHERE "status" = 'PROCESSING'
                  AND "lockedAt" < CURRENT_TIMESTAMP - (${lockTimeoutMs} * INTERVAL '1 millisecond')
              )::bigint AS "staleProcessingEvents",
              (
                SELECT COUNT(*)::bigint
                FROM "OutboxPublisherQuarantine"
                WHERE "expiresAt" > CURRENT_TIMESTAMP
              ) AS "quarantinedPublishers"
            FROM "OutboxEvent"
          `),
      );
      if (!row) throw new Error('Outbox probe returned no row');
      const events: OutboxMetricSnapshot['events'] = {
        PENDING: Number(row.pending),
        PROCESSING: Number(row.processing),
        PUBLISHED: Number(row.published),
        FAILED: Number(row.failed),
        DEAD_LETTER: Number(row.deadLetter),
        SUPERSEDED_NOTIFICATION: Number(row.supersededNotification),
      };

      const observedAtMs = Date.now();
      this.snapshot = {
        ...this.snapshot,
        observedAtMs,
        probeReady: true,
        events,
        oldestUnpublishedAgeSeconds:
          row.oldestUnpublishedAgeSeconds === null
            ? null
            : Math.max(0, Number(row.oldestUnpublishedAgeSeconds)),
        staleProcessingEvents: Number(row.staleProcessingEvents),
        quarantinedPublishers: Number(row.quarantinedPublishers),
      };
    } catch {
      this.snapshot = {
        ...this.snapshot,
        observedAtMs: Date.now(),
        probeReady: false,
      };
      this.logger.warn('outbox_observability_probe_failed');
    }

    this.metrics.observeOutbox(this.snapshot);
  }
}

type OutboxProbeRow = {
  pending: bigint;
  processing: bigint;
  published: bigint;
  failed: bigint;
  deadLetter: bigint;
  supersededNotification: bigint;
  oldestUnpublishedAgeSeconds: number | null;
  staleProcessingEvents: bigint;
  quarantinedPublishers: bigint;
};
