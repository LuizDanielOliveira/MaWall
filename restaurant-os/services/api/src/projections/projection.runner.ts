import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type ProjectionCheckpoint } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { CheckpointService } from './checkpoint.service';
import type { Projection } from './projection.types';

const DEFAULT_BATCH_SIZE = 500;

export interface CatchUpResult {
  projection: string;
  applied: number;
  /** Largest applied sequence, NOT a contiguous committed/applied prefix. */
  lastGlobalSeq: bigint;
  repairRequired: boolean;
}

/**
 * Receipts, effects and high-water commit together under a projection lock.
 * The writer-side trigger enqueues even a late commit below the high-water.
 * Only registration/rebuild take an EventStore barrier; ordinary batches never
 * serialize writers. Boot never silently clears a migrated read model.
 */
@Injectable()
export class ProjectionRunner {
  private readonly logger = new Logger(ProjectionRunner.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly checkpoints: CheckpointService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  async catchUp(
    projection: Projection,
    batchSize = DEFAULT_BATCH_SIZE,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<CatchUpResult> {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) {
      throw new Error('Projection batchSize must be an integer from 1 to 5000');
    }
    let applied = 0;
    for (;;) {
      execution?.signal.throwIfAborted();
      const afterCommit: Array<() => void | Promise<void>> = [];
      const result = await this.prisma.$transaction(async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        await this.lockProjection(tx, projection.name);
        const state = await this.subscribe(projection, tx);
        // Fill bounded historical pages before consuming future events: a
        // later event must not overtake its own aggregate's historical stream.
        if (state.backfillCursor < state.backfillUntil) {
          await this.backfill(projection, state, batchSize, tx);
          execution?.signal.throwIfAborted();
          return { more: true, applied: 0, state };
        }
        const applications = await tx.projectionEventApplication.findMany({
          where: {
            projectionName: projection.name,
            generation: state.generation,
            appliedAt: null,
          },
          orderBy: { globalSequence: 'asc' },
          take: batchSize,
          include: { event: true },
        });
        let highWater = state.lastGlobalSeq;
        for (const application of applications) {
          execution?.signal.throwIfAborted();
          await this.prisma.runWithTransaction(
            tx,
            () => projection.handle(application.event, tx),
            afterCommit,
          );
          if (application.globalSequence > highWater)
            highWater = application.globalSequence;
        }
        execution?.signal.throwIfAborted();
        if (applications.length) {
          await tx.projectionEventApplication.updateMany({
            where: {
              projectionName: projection.name,
              generation: state.generation,
              eventId: { in: applications.map((item) => item.eventId) },
              appliedAt: null,
            },
            data: { appliedAt: new Date() },
          });
          await this.checkpoints.save(projection.name, highWater, tx);
        }
        return {
          more: applications.length === batchSize,
          applied: applications.length,
          state: { ...state, lastGlobalSeq: highWater },
        };
      });
      for (const notify of afterCommit) {
        try {
          await notify();
        } catch {
          this.logger.warn(
            `Projection ${projection.name}: post-commit notification failed`,
          );
        }
      }
      execution?.signal.throwIfAborted();
      applied += result.applied;
      if (!result.more)
        return {
          projection: projection.name,
          applied,
          lastGlobalSeq: result.state.lastGlobalSeq,
          repairRequired: result.state.repairRequired,
        };
    }
  }

  /** Explicit maintenance operation: the view is partial until catch-up ends. */
  async rebuild(projection: Projection): Promise<CatchUpResult> {
    this.logger.log(`Rebuilding projection "${projection.name}"`);
    await this.prisma.$transaction(async (tx) => {
      await this.lockProjection(tx, projection.name);
      // Wait for pre-existing writers. No event can fall between the historical
      // range and the trigger subscription's new generation.
      await this.writerBarrier(tx);
      const previous = await tx.projectionCheckpoint.findUnique({
        where: { name: projection.name },
      });
      const until = await this.latestSequence(tx);
      await projection.reset(tx);
      const data = {
        lastGlobalSeq: 0n,
        aggregateTypes: [...(projection.aggregateTypes ?? [])],
        subscriptionActive: true,
        generation: (previous?.generation ?? 0) + 1,
        backfillCursor: 0n,
        backfillUntil: until,
        repairRequired: false,
      };
      await tx.projectionCheckpoint.upsert({
        where: { name: projection.name },
        create: { name: projection.name, ...data },
        update: data,
      });
    });
    return this.catchUp(projection);
  }

  private async subscribe(
    projection: Projection,
    tx: Prisma.TransactionClient,
  ) {
    let previous = await tx.projectionCheckpoint.findUnique({
      where: { name: projection.name },
    });
    if (previous?.subscriptionActive) {
      const configured = [...(projection.aggregateTypes ?? [])].sort();
      if (
        JSON.stringify([...previous.aggregateTypes].sort()) !==
        JSON.stringify(configured)
      ) {
        throw new Error(
          `Projection ${projection.name} subscriptions changed; explicit rebuild required`,
        );
      }
      return previous;
    }
    await this.writerBarrier(tx);
    // The statement after the barrier sees all earlier writers at READ COMMITTED.
    previous = await tx.projectionCheckpoint.findUnique({
      where: { name: projection.name },
    });
    const until = await this.latestSequence(tx);
    const data = {
      aggregateTypes: [...(projection.aggregateTypes ?? [])],
      subscriptionActive: true,
      backfillCursor: previous?.lastGlobalSeq ?? 0n,
      backfillUntil: until,
      // A legacy high-water never proves that earlier events were applied.
      repairRequired: previous !== null,
    };
    return tx.projectionCheckpoint.upsert({
      where: { name: projection.name },
      create: { name: projection.name, ...data },
      update: data,
    });
  }

  private async backfill(
    projection: Projection,
    state: ProjectionCheckpoint,
    take: number,
    tx: Prisma.TransactionClient,
  ) {
    const events = await tx.eventStoreEntry.findMany({
      where: {
        globalSequence: { gt: state.backfillCursor, lte: state.backfillUntil },
        ...(projection.aggregateTypes?.length
          ? { aggregateType: { in: [...projection.aggregateTypes] } }
          : {}),
      },
      select: { id: true, globalSequence: true },
      orderBy: { globalSequence: 'asc' },
      take,
    });
    if (events.length)
      await tx.projectionEventApplication.createMany({
        data: events.map((event) => ({
          projectionName: projection.name,
          generation: state.generation,
          eventId: event.id,
          globalSequence: event.globalSequence,
        })),
        skipDuplicates: true,
      });
    await tx.projectionCheckpoint.update({
      where: { name: projection.name },
      data: {
        backfillCursor:
          events.length === take
            ? events[events.length - 1].globalSequence
            : state.backfillUntil,
      },
    });
  }

  private async latestSequence(tx: Prisma.TransactionClient) {
    const latest = await tx.eventStoreEntry.findFirst({
      orderBy: { globalSequence: 'desc' },
      select: { globalSequence: true },
    });
    return latest?.globalSequence ?? 0n;
  }
  private async writerBarrier(tx: Prisma.TransactionClient) {
    await this.tenantContext.runWithSystemScope(
      {
        name: 'projection-registration',
        owner: 'ProjectionRunner.writerBarrier',
        reason:
          'Barreira de commits para registrar assinatura ou geração de replay; não lê nem altera dados de tenant',
      },
      () => tx.$executeRaw`LOCK TABLE "EventStoreEntry" IN SHARE MODE`,
    );
  }
  private async lockProjection(tx: Prisma.TransactionClient, name: string) {
    await tx.$queryRaw`SELECT TRUE AS "locked" FROM pg_advisory_xact_lock(
      hashtextextended(${`restaurant-os:projection:${name}`}, 0))`;
  }
}
