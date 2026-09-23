import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../observability/safe-log';
import {
  buildLoadSnapshot,
  extractPrepDurations,
  isOverloaded,
  type LoadSnapshot,
} from './load-metrics';

const PREP_WINDOW_MIN = 120;
export const LOAD_HISTORY_HEARTBEAT_MS = 5 * 60_000;

const METRIC_SELECT = {
  riskLevel: true,
  pendingItems: true,
  lateItems: true,
  breachedDeadlines: true,
  prepP50: true,
  prepP90: true,
  prepP95: true,
  prepP99: true,
  sampleSize: true,
} as const;

/** History records changes and heartbeats, not a uniform 15-second series. */
export function loadMetricsEqual(a: LoadSnapshot, b: LoadSnapshot): boolean {
  return (Object.keys(METRIC_SELECT) as Array<keyof LoadSnapshot>).every(
    (key) => a[key] === b[key],
  );
}

export interface LoadMonitorTickResult {
  branches: number;
  captured: number;
  calculated: number;
  changed: number;
  heartbeats: number;
  coalesced: number;
  deduplicated: number;
  superseded: number;
  failed: number;
}

export type LoadCaptureStatus =
  'captured' | 'coalesced' | 'deduplicated' | 'superseded';

export class LoadMonitorTickError extends Error {
  constructor(readonly result: LoadMonitorTickResult) {
    super(`Operational load capture failed for ${result.failed} branch(es)`);
    this.name = 'LoadMonitorTickError';
  }
}

/** Stable identity for retries of the same scheduled BullMQ execution. */
export function operationalLoadSnapshotId(
  tenantId: string,
  branchId: string,
  scheduledAt: Date,
): string {
  return `load_${createHash('sha256')
    .update('operational-load-snapshot-v1\0')
    .update(tenantId)
    .update('\0')
    .update(branchId)
    .update('\0')
    .update(scheduledAt.toISOString())
    .digest('hex')}`;
}

/** Captures operational risk snapshots and emits overload transitions. */
@Injectable()
export class LoadMonitorService {
  private readonly logger = new Logger(LoadMonitorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
  ) {}

  async captureBranch(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<LoadSnapshot> {
    return (await this.captureBranchOnce(tenantId, branchId, now)).snapshot;
  }

  /**
   * The advisory lock serializes all captures for a branch. The deterministic
   * primary key and durable checkpoint deduplicate retries, including slots
   * with no historical row. Checkpoint, snapshot and event/outbox commit in the
   * same transaction. A crash cannot turn a skipped slot into an old new event.
   */
  async captureBranchOnce(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{
    snapshot: LoadSnapshot;
    status: LoadCaptureStatus;
    historyReason?: 'changed' | 'heartbeat';
  }> {
    execution?.signal.throwIfAborted();
    const snapshotId = operationalLoadSnapshotId(tenantId, branchId, now);
    const lockIdentity = JSON.stringify([
      'operational-load-snapshot-v1',
      tenantId,
      branchId,
    ]);

    return this.prisma.$transaction(
      async (tx) => {
        // Fence e snapshot/evento compartilham a transacao. O row lock da
        // lease impede takeover ate o efeito da filial confirmar o commit.
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        const existing = await tx.operationalMetricSnapshot.findUnique({
          where: { id: snapshotId },
          select: METRIC_SELECT,
        });
        if (existing) {
          return {
            snapshot: this.toLoadSnapshot(existing),
            status: 'deduplicated',
          };
        }

        const checkpoint =
          await tx.operationalMetricCaptureCheckpoint.findUnique({
            where: { tenantId_branchId: { tenantId, branchId } },
          });
        // Read historical state even with a checkpoint: an old binary can
        // still write during a rolling deploy/rollback, under the same lock.
        const latest = await tx.operationalMetricSnapshot.findFirst({
          where: { tenantId, branchId },
          orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
          select: {
            capturedAt: true,
            ...METRIC_SELECT,
          },
        });
        const previous =
          latest && (!checkpoint || latest.capturedAt > checkpoint.observedAt)
            ? {
                ...latest,
                observedAt: latest.capturedAt,
                lastSnapshotAt: latest.capturedAt,
              }
            : checkpoint;
        if (previous && previous.observedAt.getTime() >= now.getTime()) {
          return {
            snapshot: this.toLoadSnapshot(previous),
            status:
              previous.observedAt.getTime() === now.getTime()
                ? 'deduplicated'
                : 'superseded',
          };
        }

        const since = new Date(now.getTime() - PREP_WINDOW_MIN * 60_000);
        const [pendingItems, lateItems, breachedDeadlines, recentEvents] =
          await Promise.all([
            tx.orderItemStateView.count({
              where: { tenantId, branchId, status: 'IN_PREPARATION' },
            }),
            tx.operationalDeadline.count({
              where: {
                tenantId,
                branchId,
                status: 'PENDING',
                expectedAt: { lt: now },
              },
            }),
            tx.operationalDeadline.count({
              where: { tenantId, branchId, status: 'BREACHED' },
            }),
            tx.eventStoreEntry.findMany({
              where: {
                tenantId,
                branchId,
                aggregateType: 'Order',
                eventType: { in: ['order.sent', 'order.item.ready'] },
                occurredAt: { gte: since, lte: now },
              },
              orderBy: { occurredAt: 'asc' },
              select: { eventType: true, occurredAt: true, payload: true },
            }),
          ]);

        const prepDurations = extractPrepDurations(
          recentEvents.map((event) => ({
            eventType: event.eventType,
            occurredAt: event.occurredAt,
            payload: (event.payload ?? {}) as Record<string, unknown>,
          })),
        );
        const snapshot = buildLoadSnapshot({
          pendingItems,
          lateItems,
          breachedDeadlines,
          prepDurations,
        });

        const changed =
          !previous ||
          !loadMetricsEqual(snapshot, this.toLoadSnapshot(previous));
        const heartbeat =
          previous &&
          now.getTime() - previous.lastSnapshotAt.getTime() >=
            LOAD_HISTORY_HEARTBEAT_MS;
        const persistHistory = changed || heartbeat;
        if (persistHistory) {
          await tx.operationalMetricSnapshot.create({
            data: {
              id: snapshotId,
              tenantId,
              branchId,
              capturedAt: now,
              ...snapshot,
            },
          });
        }
        // Every accepted observation gets a durable receipt, even if history
        // stays unchanged. Never bump capturedAt on a historical row for TTL.
        const state = {
          observedAt: now,
          lastSnapshotAt: persistHistory ? now : previous.lastSnapshotAt,
          ...snapshot,
        };
        await tx.operationalMetricCaptureCheckpoint.upsert({
          where: { tenantId_branchId: { tenantId, branchId } },
          create: { tenantId, branchId, ...state },
          update: state,
        });

        if (
          isOverloaded(snapshot.riskLevel) &&
          !isOverloaded(
            previous ? this.toLoadSnapshot(previous).riskLevel : 'NORMAL',
          )
        ) {
          await this.domainEvents.appendWithin(tx, {
            tenantId,
            branchId,
            aggregateType: 'OperationalLoad',
            aggregateId: branchId,
            eventType: 'overload.detected',
            payload: {
              riskLevel: snapshot.riskLevel,
              pendingItems,
              lateItems,
              breachedDeadlines,
            },
            metadata: {
              source: 'LoadMonitorService.captureBranch',
              snapshotId,
            },
            occurredAt: now,
          });
          this.logger.warn(
            JSON.stringify({
              event: 'operational_load_overload_detected',
              branchRef: opaqueOperationalRef(branchId),
              riskLevel: snapshot.riskLevel,
              pendingItems,
              lateItems,
              breachedDeadlines,
            }),
          );
        }

        return persistHistory
          ? {
              snapshot,
              status: 'captured',
              historyReason: changed ? 'changed' : 'heartbeat',
            }
          : { snapshot, status: 'coalesced' };
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  async tick(
    now: Date = new Date(),
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<LoadMonitorTickResult> {
    options.execution?.signal.throwIfAborted();
    let branches: Array<{ id: string; tenantId: string }>;
    try {
      branches = await this.prisma.branch.findMany({
        select: { id: true, tenantId: true },
      });
    } catch (error) {
      options.execution?.signal.throwIfAborted();
      this.logFailure('enumeration', error);
      const result = {
        branches: 0,
        captured: 0,
        calculated: 0,
        changed: 0,
        heartbeats: 0,
        coalesced: 0,
        deduplicated: 0,
        superseded: 0,
        failed: 1,
      };
      if (options.throwOnFailure) throw new LoadMonitorTickError(result);
      return result;
    }

    const result: LoadMonitorTickResult = {
      branches: branches.length,
      captured: 0,
      calculated: 0,
      changed: 0,
      heartbeats: 0,
      coalesced: 0,
      deduplicated: 0,
      superseded: 0,
      failed: 0,
    };
    for (const branch of branches) {
      options.execution?.signal.throwIfAborted();
      try {
        const capture = options.execution
          ? await this.captureBranchOnce(
              branch.tenantId,
              branch.id,
              now,
              options.execution,
            )
          : await this.captureBranchOnce(branch.tenantId, branch.id, now);
        if (capture.status === 'captured') {
          result.captured += 1;
          result.calculated += 1;
          if (capture.historyReason === 'heartbeat') result.heartbeats += 1;
          else result.changed += 1;
        } else if (capture.status === 'coalesced') {
          result.coalesced += 1;
          result.calculated += 1;
        } else if (capture.status === 'deduplicated') result.deduplicated += 1;
        else result.superseded += 1;
      } catch (error) {
        options.execution?.signal.throwIfAborted();
        result.failed += 1;
        this.logFailure(branch.id, error);
      }
    }

    if (result.failed > 0 && options.throwOnFailure) {
      throw new LoadMonitorTickError(result);
    }
    return result;
  }

  private toLoadSnapshot(value: {
    riskLevel: string;
    pendingItems: number;
    lateItems: number;
    breachedDeadlines: number;
    prepP50: number | null;
    prepP90: number | null;
    prepP95: number | null;
    prepP99: number | null;
    sampleSize: number;
  }): LoadSnapshot {
    return Object.fromEntries(
      Object.keys(METRIC_SELECT).map((key) => [
        key,
        value[key as keyof typeof value],
      ]),
    ) as unknown as LoadSnapshot;
  }

  private logFailure(scope: string, error: unknown): void {
    this.logger.error(
      JSON.stringify({
        event: 'operational_load_capture_failed',
        scope: scope === 'enumeration' ? scope : 'branch',
        ...(scope === 'enumeration'
          ? {}
          : { branchRef: opaqueOperationalRef(scope) }),
        ...safeErrorDescriptor(error),
      }),
    );
  }
}
