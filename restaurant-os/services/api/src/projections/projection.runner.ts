import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { CheckpointService } from './checkpoint.service';
import type { Projection, StoredEvent } from './projection.types';

const DEFAULT_BATCH_SIZE = 500;

export interface CatchUpResult {
  projection: string;
  applied: number;
  lastGlobalSeq: bigint;
}

/**
 * Aplica o event store às projeções na ordem total (globalSequence), avançando
 * o checkpoint na MESMA transação em que escreve o read model — assim catch-up
 * e checkpoint nunca divergem se o processo morre no meio.
 *
 * Critério de aceite da Fase 1: `rebuild(p)` (zera read model + checkpoint e
 * relê o log do início) reproduz estado final idêntico ao do catch-up incremental.
 */
@Injectable()
export class ProjectionRunner {
  private readonly logger = new Logger(ProjectionRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly checkpoints: CheckpointService,
  ) {}

  /** Avança a projeção do checkpoint atual até o fim do log. */
  async catchUp(
    projection: Projection,
    batchSize = DEFAULT_BATCH_SIZE,
  ): Promise<CatchUpResult> {
    let cursor = await this.checkpoints.load(projection.name);
    let applied = 0;

    for (;;) {
      const batch = await this.readBatch(projection, cursor, batchSize);
      if (batch.length === 0) break;

      await this.prisma.$transaction(async (tx) => {
        for (const event of batch) {
          await projection.handle(event, tx);
        }
        cursor = batch[batch.length - 1].globalSequence;
        await this.checkpoints.save(projection.name, cursor, tx);
      });

      applied += batch.length;
      if (batch.length < batchSize) break;
    }

    return { projection: projection.name, applied, lastGlobalSeq: cursor };
  }

  /**
   * Reconstrói a projeção do zero: zera read model + checkpoint numa transação,
   * depois faz catch-up do início. Idempotente por contrato da projeção.
   */
  async rebuild(projection: Projection): Promise<CatchUpResult> {
    this.logger.log(`Rebuilding projection "${projection.name}"`);
    await this.prisma.$transaction(async (tx) => {
      await projection.reset(tx);
      await this.checkpoints.reset(projection.name, tx);
    });
    const result = await this.catchUp(projection);
    this.logger.log(
      `Rebuilt "${projection.name}": applied=${result.applied} lastGlobalSeq=${result.lastGlobalSeq}`,
    );
    return result;
  }

  private readBatch(
    projection: Projection,
    afterGlobalSeq: bigint,
    take: number,
  ): Promise<StoredEvent[]> {
    const where: Prisma.EventStoreEntryWhereInput = {
      globalSequence: { gt: afterGlobalSeq },
    };
    if (projection.aggregateTypes?.length) {
      where.aggregateType = { in: [...projection.aggregateTypes] };
    }

    return this.prisma.eventStoreEntry.findMany({
      where,
      orderBy: { globalSequence: 'asc' },
      take,
    });
  }
}
