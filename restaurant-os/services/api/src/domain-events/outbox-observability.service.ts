import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxEventStatus } from '@prisma/client';
import {
  resolveBackgroundJobsRuntime,
  shouldUseKafka,
} from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import {
  MetricsService,
  type OutboxMetricSnapshot,
} from '../observability/metrics.service';

const EMPTY_EVENTS: OutboxMetricSnapshot['events'] = {
  PENDING: 0,
  PROCESSING: 0,
  PUBLISHED: 0,
  FAILED: 0,
  DEAD_LETTER: 0,
};

@Injectable()
export class OutboxObservabilityService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(OutboxObservabilityService.name);
  private timer: NodeJS.Timeout | null = null;
  private refreshing = false;
  private enabled = false;
  private snapshot: OutboxMetricSnapshot = {
    observedAtMs: null,
    maxSnapshotAgeSeconds: 30,
    enabled: false,
    probeReady: false,
    events: { ...EMPTY_EVENTS },
    oldestUnpublishedAgeSeconds: null,
    staleProcessingEvents: 0,
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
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

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refreshNow() {
    await this.refresh();
  }

  private requestRefresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    void this.refresh().finally(() => {
      this.refreshing = false;
    });
  }

  private async refresh() {
    if (!this.enabled) return;
    const now = Date.now();
    const staleBefore = new Date(
      now - this.config.get<number>('OUTBOX_LOCK_TIMEOUT_MS', 120_000),
    );

    try {
      const [grouped, oldest, staleProcessingEvents] = await Promise.all([
        this.prisma.outboxEvent.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
        this.prisma.outboxEvent.findFirst({
          where: {
            status: {
              in: [
                OutboxEventStatus.PENDING,
                OutboxEventStatus.PROCESSING,
                OutboxEventStatus.FAILED,
              ],
            },
          },
          select: { createdAt: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.outboxEvent.count({
          where: {
            status: OutboxEventStatus.PROCESSING,
            lockedAt: { lt: staleBefore },
          },
        }),
      ]);
      const events = { ...EMPTY_EVENTS };
      for (const row of grouped) events[row.status] = row._count._all;

      this.snapshot = {
        ...this.snapshot,
        observedAtMs: now,
        probeReady: true,
        events,
        oldestUnpublishedAgeSeconds: oldest
          ? Math.max(0, (now - oldest.createdAt.getTime()) / 1000)
          : null,
        staleProcessingEvents,
      };
    } catch {
      this.snapshot = {
        ...this.snapshot,
        observedAtMs: now,
        probeReady: false,
      };
      this.logger.warn('outbox_observability_probe_failed');
    }

    this.metrics.observeOutbox(this.snapshot);
  }
}
