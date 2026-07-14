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

export interface LoadMonitorTickResult {
  branches: number;
  captured: number;
  deduplicated: number;
  superseded: number;
  failed: number;
}

export type LoadCaptureStatus = 'captured' | 'deduplicated' | 'superseded';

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
   * primary key deduplicates a retry, while snapshot and overload event commit
   * in the same transaction so neither can be observed without the other.
   */
  async captureBranchOnce(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{ snapshot: LoadSnapshot; status: LoadCaptureStatus }> {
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
          select: {
            riskLevel: true,
            pendingItems: true,
            lateItems: true,
            breachedDeadlines: true,
            prepP50: true,
            prepP90: true,
            prepP95: true,
            prepP99: true,
            sampleSize: true,
          },
        });
        if (existing) {
          return {
            snapshot: this.toLoadSnapshot(existing),
            status: 'deduplicated',
          };
        }

        const latest = await tx.operationalMetricSnapshot.findFirst({
          where: { tenantId, branchId },
          orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
          select: {
            capturedAt: true,
            riskLevel: true,
            pendingItems: true,
            lateItems: true,
            breachedDeadlines: true,
            prepP50: true,
            prepP90: true,
            prepP95: true,
            prepP99: true,
            sampleSize: true,
          },
        });
        if (latest && latest.capturedAt.getTime() > now.getTime()) {
          return {
            snapshot: this.toLoadSnapshot(latest),
            status: 'superseded',
          };
        }

        const since = new Date(now.getTime() - PREP_WINDOW_MIN * 60_000);
        const [
          pendingItems,
          lateItems,
          breachedDeadlines,
          prevRisk,
          recentEvents,
        ] = await Promise.all([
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
          this.lastRiskLevel(tx, tenantId, branchId, now),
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

        await tx.operationalMetricSnapshot.create({
          data: {
            id: snapshotId,
            tenantId,
            branchId,
            capturedAt: now,
            riskLevel: snapshot.riskLevel,
            pendingItems: snapshot.pendingItems,
            lateItems: snapshot.lateItems,
            breachedDeadlines: snapshot.breachedDeadlines,
            prepP50: snapshot.prepP50,
            prepP90: snapshot.prepP90,
            prepP95: snapshot.prepP95,
            prepP99: snapshot.prepP99,
            sampleSize: snapshot.sampleSize,
          },
        });

        if (
          isOverloaded(snapshot.riskLevel) &&
          !isOverloaded(prevRisk ?? 'NORMAL')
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

        return { snapshot, status: 'captured' };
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
        if (capture.status === 'captured') result.captured += 1;
        else if (capture.status === 'deduplicated') result.deduplicated += 1;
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

  private async lastRiskLevel(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    before: Date,
  ) {
    const last = await tx.operationalMetricSnapshot.findFirst({
      where: { tenantId, branchId, capturedAt: { lt: before } },
      orderBy: { capturedAt: 'desc' },
      select: { riskLevel: true },
    });
    return last?.riskLevel as
      | 'NORMAL'
      | 'ATTENTION'
      | 'OVERLOAD'
      | 'CRITICAL'
      | undefined;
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
    return value as LoadSnapshot;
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
