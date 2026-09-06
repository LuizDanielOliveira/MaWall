import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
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
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<CatchUpResult> {
    let cursor: bigint;
    let applied = 0;

    for (;;) {
      execution?.signal.throwIfAborted();
      const result = await this.prisma.$transaction(async (tx) => {
        // O fence e o efeito vivem na mesma transacao. Enquanto este lock esta
        // retido, outra replica nao consegue recuperar a lease e confirmar um
        // batch concorrente com ownership mais novo.
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        // A lease BullMQ reduz trabalho duplicado, mas pode expirar enquanto
        // um owner antigo ainda executa. Este lock cerca o efeito de dominio:
        // cada batch rele o checkpoint somente depois de serializar todas as
        // replicas e nunca aplica novamente eventos ja confirmados.
        await this.lockProjection(tx, projection.name);
        const current = await this.checkpoints.load(projection.name, tx);
        const batch = await this.readBatch(projection, current, batchSize, tx);
        if (batch.length === 0) {
          return { applied: 0, cursor: current };
        }

        for (const event of batch) {
          execution?.signal.throwIfAborted();
          await projection.handle(event, tx);
        }
        execution?.signal.throwIfAborted();
        const nextCursor = batch[batch.length - 1].globalSequence;
        await this.checkpoints.save(projection.name, nextCursor, tx);
        return { applied: batch.length, cursor: nextCursor };
      });

      execution?.signal.throwIfAborted();
      cursor = result.cursor;
      applied += result.applied;
      if (result.applied < batchSize) break;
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
      await this.lockProjection(tx, projection.name);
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
    tx: Prisma.TransactionClient,
  ): Promise<StoredEvent[]> {
    const where: Prisma.EventStoreEntryWhereInput = {
      globalSequence: { gt: afterGlobalSeq },
    };
    if (projection.aggregateTypes?.length) {
      where.aggregateType = { in: [...projection.aggregateTypes] };
    }

    return tx.eventStoreEntry.findMany({
      where,
      orderBy: { globalSequence: 'asc' },
      take,
    });
  }

  private async lockProjection(
    tx: Prisma.TransactionClient,
    projectionName: string,
  ): Promise<void> {
    await tx.$queryRaw`
      SELECT TRUE AS "locked"
      FROM pg_advisory_xact_lock(
        hashtextextended(${`restaurant-os:projection:${projectionName}`}, 0)
      )
    `;
  }
}
