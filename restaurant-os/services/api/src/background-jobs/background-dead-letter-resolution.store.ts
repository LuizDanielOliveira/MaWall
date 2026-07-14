import { Injectable } from '@nestjs/common';
import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
  Prisma,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';

const resolutionInclude = {
  items: { orderBy: { deadLetterId: 'asc' as const } },
} satisfies Prisma.BackgroundDeadLetterResolutionInclude;

const repairInclude = {
  items: { orderBy: { deadLetterId: 'asc' as const } },
  resolution: true,
} satisfies Prisma.BackgroundDeadLetterResolutionRepairInclude;

export type BackgroundDeadLetterResolutionRecord =
  Prisma.BackgroundDeadLetterResolutionGetPayload<{
    include: typeof resolutionInclude;
  }>;

export type BackgroundDeadLetterResolutionRepairRecord =
  Prisma.BackgroundDeadLetterResolutionRepairGetPayload<{
    include: typeof repairInclude;
  }>;

export interface BeginDeadLetterResolutionInput {
  groupKey: string;
  scopeRevision: string;
  requestedDeadLetterId: string;
  sourceQueue: string;
  sourceJobRef: string;
  sourceJobName: string | null;
  scheduledAt: Date | null;
  attempts: number;
  outcome: BackgroundDeadLetterResolutionOutcome;
  category: string | null;
  reason: string;
  actor: {
    tenantId: string;
    branchId: string | null;
    userId: string;
  };
  redriveJobId: string | null;
  observedSourceCount: number;
  items: Array<{
    deadLetterId: string;
    schemaVersion: number;
    sourceJobName: string;
    observed: boolean;
  }>;
}

@Injectable()
export class BackgroundDeadLetterResolutionStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async findByDeadLetterId(
    deadLetterId: string,
  ): Promise<BackgroundDeadLetterResolutionRecord | null> {
    const item =
      await this.prisma.backgroundDeadLetterResolutionItem.findUnique({
        where: { deadLetterId },
        include: { resolution: { include: resolutionInclude } },
      });
    return item?.resolution ?? null;
  }

  findByGroupKey(
    groupKey: string,
  ): Promise<BackgroundDeadLetterResolutionRecord | null> {
    return this.prisma.backgroundDeadLetterResolution.findUnique({
      where: { groupKey },
      include: resolutionInclude,
    });
  }

  async begin(input: BeginDeadLetterResolutionInput): Promise<{
    record: BackgroundDeadLetterResolutionRecord;
    created: boolean;
  }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.backgroundDeadLetterResolution.findUnique({
          where: { groupKey: input.groupKey },
          include: resolutionInclude,
        });
        if (existing) return { record: existing, created: false };

        const record = await tx.backgroundDeadLetterResolution.create({
          data: {
            groupKey: input.groupKey,
            scopeRevision: input.scopeRevision,
            requestedDeadLetterId: input.requestedDeadLetterId,
            sourceQueue: input.sourceQueue,
            sourceJobRef: input.sourceJobRef,
            sourceJobName: input.sourceJobName,
            scheduledAt: input.scheduledAt,
            attempts: input.attempts,
            outcome: input.outcome,
            category: input.category,
            reason: input.reason,
            actorTenantId: input.actor.tenantId,
            actorBranchId: input.actor.branchId,
            actorUserId: input.actor.userId,
            redriveJobId: input.redriveJobId,
            observedSourceCount: input.observedSourceCount,
            items: { create: input.items },
          },
          include: resolutionInclude,
        });
        await this.audit.createWithin(tx, {
          tenantId: input.actor.tenantId,
          branchId: input.actor.branchId,
          userId: input.actor.userId,
          action:
            input.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
              ? 'background_job.redrive_requested'
              : 'background_job.discard_requested',
          entity: 'BackgroundDeadLetter',
          entityId: input.requestedDeadLetterId,
          metadata: {
            resolutionId: record.id,
            groupKey: record.groupKey,
            scopeRevision: record.scopeRevision,
            reason: input.reason,
            category: input.category,
            sourceJobName: input.sourceJobName,
            sourceJobRef: input.sourceJobRef,
            scheduledAt: input.scheduledAt?.toISOString() ?? null,
            attempts: input.attempts,
            deadLetterIds: input.items
              .filter((item) => item.observed)
              .map((item) => item.deadLetterId),
            fencedDeadLetterIds: input.items.map((item) => item.deadLetterId),
            observedSourceCount: input.observedSourceCount,
            redriveJobId: input.redriveJobId,
          },
        });
        return { record, created: true };
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      const byGroup = await this.findByGroupKey(input.groupKey);
      const byId = byGroup
        ? null
        : await this.findByDeadLetterId(input.requestedDeadLetterId);
      const existing =
        byGroup ?? (byId?.groupKey === input.groupKey ? byId : null);
      if (!existing) throw error;
      return { record: existing, created: false };
    }
  }

  async markRedisFenced(
    resolutionId: string,
  ): Promise<BackgroundDeadLetterResolutionRecord> {
    await this.prisma.backgroundDeadLetterResolution.updateMany({
      where: {
        id: resolutionId,
        status: BackgroundDeadLetterResolutionStatus.REQUESTED,
      },
      data: {
        status: BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
        fencedAt: new Date(),
      },
    });
    return this.requireById(resolutionId);
  }

  async ensureItems(
    resolutionId: string,
    items: BeginDeadLetterResolutionInput['items'],
  ): Promise<BackgroundDeadLetterResolutionRecord> {
    return this.prisma.$transaction(async (tx) => {
      if (items.length > 0) {
        await tx.backgroundDeadLetterResolutionItem.createMany({
          data: items.map((item) => ({ ...item, resolutionId })),
          skipDuplicates: true,
        });
        const observedIds = items
          .filter((item) => item.observed)
          .map((item) => item.deadLetterId);
        if (observedIds.length > 0) {
          await tx.backgroundDeadLetterResolutionItem.updateMany({
            where: {
              resolutionId,
              deadLetterId: { in: observedIds },
              observed: false,
            },
            data: { observed: true },
          });
        }
      }
      return tx.backgroundDeadLetterResolution.findUniqueOrThrow({
        where: { id: resolutionId },
        include: resolutionInclude,
      });
    });
  }

  async expandRequestedScope(input: {
    resolutionId: string;
    expectedScopeRevision: string;
    nextScopeRevision: string;
    observedSourceCount: number;
    items: BeginDeadLetterResolutionInput['items'];
    actor: BeginDeadLetterResolutionInput['actor'];
  }): Promise<BackgroundDeadLetterResolutionRecord> {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.backgroundDeadLetterResolution.findUniqueOrThrow({
        where: { id: input.resolutionId },
        include: resolutionInclude,
      });
      if (
        before.status !== BackgroundDeadLetterResolutionStatus.REQUESTED ||
        before.scopeRevision !== input.expectedScopeRevision
      ) {
        if (
          before.status === BackgroundDeadLetterResolutionStatus.REQUESTED &&
          before.scopeRevision === input.nextScopeRevision
        ) {
          return before;
        }
        throw new Error('Dead-letter resolution scope is not expandable');
      }
      if (input.observedSourceCount < before.observedSourceCount) {
        throw new Error('Dead-letter source observation cannot decrease');
      }

      const claimed = await tx.backgroundDeadLetterResolution.updateMany({
        where: {
          id: input.resolutionId,
          status: BackgroundDeadLetterResolutionStatus.REQUESTED,
          scopeRevision: input.expectedScopeRevision,
        },
        data: {
          scopeRevision: input.nextScopeRevision,
          observedSourceCount: input.observedSourceCount,
        },
      });
      if (claimed.count !== 1) {
        const concurrent =
          await tx.backgroundDeadLetterResolution.findUniqueOrThrow({
            where: { id: input.resolutionId },
            include: resolutionInclude,
          });
        if (
          concurrent.status ===
            BackgroundDeadLetterResolutionStatus.REQUESTED &&
          concurrent.scopeRevision === input.nextScopeRevision
        ) {
          return concurrent;
        }
        throw new Error('Dead-letter resolution scope CAS failed');
      }

      if (input.items.length > 0) {
        await tx.backgroundDeadLetterResolutionItem.createMany({
          data: input.items.map((item) => ({
            ...item,
            resolutionId: input.resolutionId,
          })),
          skipDuplicates: true,
        });
        const observedIds = input.items
          .filter((item) => item.observed)
          .map((item) => item.deadLetterId);
        if (observedIds.length > 0) {
          await tx.backgroundDeadLetterResolutionItem.updateMany({
            where: {
              resolutionId: input.resolutionId,
              deadLetterId: { in: observedIds },
              observed: false,
            },
            data: { observed: true },
          });
        }
      }

      const updated = await tx.backgroundDeadLetterResolution.findUniqueOrThrow(
        {
          where: { id: input.resolutionId },
          include: resolutionInclude,
        },
      );
      const recordedById = new Map(
        updated.items.map((item) => [item.deadLetterId, item]),
      );
      for (const item of input.items) {
        const recorded = recordedById.get(item.deadLetterId);
        if (
          !recorded ||
          recorded.schemaVersion !== item.schemaVersion ||
          recorded.sourceJobName !== item.sourceJobName ||
          (item.observed && !recorded.observed)
        ) {
          throw new Error('Dead-letter scope item belongs to another journal');
        }
      }
      const previouslyObserved = new Set(
        before.items
          .filter((item) => item.observed)
          .map((item) => item.deadLetterId),
      );
      const addedDeadLetterIds = updated.items
        .filter(
          (item) => item.observed && !previouslyObserved.has(item.deadLetterId),
        )
        .map((item) => item.deadLetterId);
      await this.audit.createWithin(tx, {
        tenantId: input.actor.tenantId,
        branchId: input.actor.branchId,
        userId: input.actor.userId,
        action: 'background_job.resolution_scope_expanded',
        entity: 'BackgroundDeadLetter',
        entityId: updated.requestedDeadLetterId,
        metadata: {
          resolutionId: updated.id,
          groupKey: updated.groupKey,
          previousScopeRevision: input.expectedScopeRevision,
          scopeRevision: input.nextScopeRevision,
          addedDeadLetterIds,
          observedSourceCount: updated.observedSourceCount,
          decisionActorUserId: updated.actorUserId,
        },
      });
      return updated;
    });
  }

  async complete(input: {
    resolutionId: string;
    removedDeadLetterCount: number;
    removedSourceCount: number;
    actor: BeginDeadLetterResolutionInput['actor'];
  }): Promise<BackgroundDeadLetterResolutionRecord> {
    return this.prisma.$transaction(async (tx) => {
      const completedAt = new Date();
      const claimed = await tx.backgroundDeadLetterResolution.updateMany({
        where: {
          id: input.resolutionId,
          status: BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
        },
        data: {
          status: BackgroundDeadLetterResolutionStatus.COMPLETED,
          removedDeadLetterCount: input.removedDeadLetterCount,
          removedSourceCount: input.removedSourceCount,
          completedAt,
        },
      });
      const updated = await tx.backgroundDeadLetterResolution.findUniqueOrThrow(
        {
          where: { id: input.resolutionId },
          include: resolutionInclude,
        },
      );
      if (claimed.count === 0) {
        if (updated.status !== BackgroundDeadLetterResolutionStatus.COMPLETED) {
          throw new Error('Dead-letter resolution is not fenced');
        }
        return updated;
      }
      await this.audit.createWithin(tx, {
        tenantId: input.actor.tenantId,
        branchId: input.actor.branchId,
        userId: input.actor.userId,
        action:
          updated.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
            ? 'background_job.redrive_queued'
            : 'background_job.discard_completed',
        entity: 'BackgroundDeadLetter',
        entityId: updated.requestedDeadLetterId,
        metadata: {
          resolutionId: updated.id,
          groupKey: updated.groupKey,
          scopeRevision: updated.scopeRevision,
          category: updated.category,
          sourceJobName: updated.sourceJobName,
          sourceJobRef: updated.sourceJobRef,
          scheduledAt: updated.scheduledAt?.toISOString() ?? null,
          attempts: updated.attempts,
          deadLetterIds: updated.items
            .filter((item) => item.observed)
            .map((item) => item.deadLetterId),
          fencedDeadLetterIds: updated.items.map((item) => item.deadLetterId),
          redriveJobId: updated.redriveJobId,
          decisionActorUserId: updated.actorUserId,
          removedDeadLetterCount: input.removedDeadLetterCount,
          removedSourceCount: input.removedSourceCount,
          completedAt: completedAt.toISOString(),
        },
      });
      return updated;
    });
  }

  findActiveRepair(
    resolutionId: string,
  ): Promise<BackgroundDeadLetterResolutionRepairRecord | null> {
    return this.prisma.backgroundDeadLetterResolutionRepair.findUnique({
      where: { activeResolutionId: resolutionId },
      include: repairInclude,
    });
  }

  async beginRepair(input: {
    resolutionId: string;
    observedDeadLetterIds: string[];
    observedSourceCount: number;
    actor: BeginDeadLetterResolutionInput['actor'];
  }): Promise<{
    record: BackgroundDeadLetterResolutionRepairRecord;
    created: boolean;
  }> {
    const observedDeadLetterIds = [...new Set(input.observedDeadLetterIds)];
    try {
      return await this.prisma.$transaction(async (tx) => {
        const resolution =
          await tx.backgroundDeadLetterResolution.findUniqueOrThrow({
            where: { id: input.resolutionId },
          });
        if (
          resolution.status !== BackgroundDeadLetterResolutionStatus.COMPLETED
        ) {
          throw new Error('Only completed resolutions can be repaired');
        }
        const active = await tx.backgroundDeadLetterResolutionRepair.findUnique(
          {
            where: { activeResolutionId: input.resolutionId },
            include: repairInclude,
          },
        );
        if (active) return { record: active, created: false };

        const record = await tx.backgroundDeadLetterResolutionRepair.create({
          data: {
            resolutionId: input.resolutionId,
            activeResolutionId: input.resolutionId,
            actorTenantId: input.actor.tenantId,
            actorBranchId: input.actor.branchId,
            actorUserId: input.actor.userId,
            observedSourceCount: input.observedSourceCount,
            items: {
              create: observedDeadLetterIds.map((deadLetterId) => ({
                deadLetterId,
              })),
            },
          },
          include: repairInclude,
        });
        await this.audit.createWithin(tx, {
          tenantId: input.actor.tenantId,
          branchId: input.actor.branchId,
          userId: input.actor.userId,
          action: 'background_job.resolution_repair_requested',
          entity: 'BackgroundDeadLetter',
          entityId: resolution.requestedDeadLetterId,
          metadata: {
            repairId: record.id,
            resolutionId: resolution.id,
            groupKey: resolution.groupKey,
            outcome: resolution.outcome,
            observedDeadLetterIds,
            observedSourceCount: input.observedSourceCount,
            decisionActorUserId: resolution.actorUserId,
          },
        });
        return { record, created: true };
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      const active = await this.findActiveRepair(input.resolutionId);
      if (!active) throw error;
      return { record: active, created: false };
    }
  }

  async ensureRepairScope(input: {
    repairId: string;
    observedDeadLetterIds: string[];
    observedSourceCount: number;
  }): Promise<BackgroundDeadLetterResolutionRepairRecord> {
    return this.prisma.$transaction(async (tx) => {
      const repair =
        await tx.backgroundDeadLetterResolutionRepair.findUniqueOrThrow({
          where: { id: input.repairId },
          include: repairInclude,
        });
      if (
        repair.status === BackgroundDeadLetterResolutionStatus.COMPLETED ||
        repair.activeResolutionId !== repair.resolutionId
      ) {
        return repair;
      }
      const observedDeadLetterIds = [...new Set(input.observedDeadLetterIds)];
      if (observedDeadLetterIds.length > 0) {
        await tx.backgroundDeadLetterResolutionRepairItem.createMany({
          data: observedDeadLetterIds.map((deadLetterId) => ({
            repairId: input.repairId,
            deadLetterId,
          })),
          skipDuplicates: true,
        });
      }
      if (input.observedSourceCount > repair.observedSourceCount) {
        await tx.backgroundDeadLetterResolutionRepair.updateMany({
          where: {
            id: input.repairId,
            status: {
              in: [
                BackgroundDeadLetterResolutionStatus.REQUESTED,
                BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
              ],
            },
            observedSourceCount: { lt: input.observedSourceCount },
          },
          data: { observedSourceCount: input.observedSourceCount },
        });
      }
      return tx.backgroundDeadLetterResolutionRepair.findUniqueOrThrow({
        where: { id: input.repairId },
        include: repairInclude,
      });
    });
  }

  async markRepairRedisFenced(
    repairId: string,
  ): Promise<BackgroundDeadLetterResolutionRepairRecord> {
    await this.prisma.backgroundDeadLetterResolutionRepair.updateMany({
      where: {
        id: repairId,
        status: BackgroundDeadLetterResolutionStatus.REQUESTED,
      },
      data: {
        status: BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
        fencedAt: new Date(),
      },
    });
    return this.requireRepairById(repairId);
  }

  async completeRepair(input: {
    repairId: string;
    actor: BeginDeadLetterResolutionInput['actor'];
  }): Promise<BackgroundDeadLetterResolutionRepairRecord> {
    return this.prisma.$transaction(async (tx) => {
      const before =
        await tx.backgroundDeadLetterResolutionRepair.findUniqueOrThrow({
          where: { id: input.repairId },
          include: repairInclude,
        });
      const completedAt = new Date();
      const removedDeadLetterCount = before.items.length;
      const removedSourceCount = before.observedSourceCount;
      const claimed = await tx.backgroundDeadLetterResolutionRepair.updateMany({
        where: {
          id: input.repairId,
          status: BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
          activeResolutionId: before.resolutionId,
        },
        data: {
          status: BackgroundDeadLetterResolutionStatus.COMPLETED,
          activeResolutionId: null,
          removedDeadLetterCount,
          removedSourceCount,
          completedAt,
        },
      });
      const updated =
        await tx.backgroundDeadLetterResolutionRepair.findUniqueOrThrow({
          where: { id: input.repairId },
          include: repairInclude,
        });
      if (claimed.count === 0) {
        if (updated.status !== BackgroundDeadLetterResolutionStatus.COMPLETED) {
          throw new Error('Dead-letter resolution repair is not fenced');
        }
        return updated;
      }
      await this.audit.createWithin(tx, {
        tenantId: input.actor.tenantId,
        branchId: input.actor.branchId,
        userId: input.actor.userId,
        action: 'background_job.resolution_repaired',
        entity: 'BackgroundDeadLetter',
        entityId: updated.resolution.requestedDeadLetterId,
        metadata: {
          repairId: updated.id,
          resolutionId: updated.resolution.id,
          groupKey: updated.resolution.groupKey,
          outcome: updated.resolution.outcome,
          requestedByUserId: updated.actorUserId,
          decisionActorUserId: updated.resolution.actorUserId,
          removedDeadLetterCount,
          removedSourceCount,
          completedAt: completedAt.toISOString(),
        },
      });
      return updated;
    });
  }

  private requireById(
    id: string,
  ): Promise<BackgroundDeadLetterResolutionRecord> {
    return this.prisma.backgroundDeadLetterResolution.findUniqueOrThrow({
      where: { id },
      include: resolutionInclude,
    });
  }

  private requireRepairById(
    id: string,
  ): Promise<BackgroundDeadLetterResolutionRepairRecord> {
    return this.prisma.backgroundDeadLetterResolutionRepair.findUniqueOrThrow({
      where: { id },
      include: repairInclude,
    });
  }
}
