import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

/**
 * Lê/avança/zera o ponto (globalSequence) até onde cada projeção já aplicou o
 * event store. É a peça que torna o rebuild idempotente: zerar o checkpoint +
 * a projeção e reler o log do início deve reproduzir o estado final idêntico.
 */
@Injectable()
export class CheckpointService {
  constructor(private readonly prisma: PrismaService) {}

  /** Último globalSequence aplicado pela projeção (0 se nunca rodou). */
  async load(
    name: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<bigint> {
    const checkpoint = await tx.projectionCheckpoint.findUnique({
      where: { name },
      select: { lastGlobalSeq: true },
    });
    return checkpoint?.lastGlobalSeq ?? 0n;
  }

  /** Persiste o avanço do checkpoint dentro da mesma transação da projeção. */
  async save(
    name: string,
    lastGlobalSeq: bigint,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.projectionCheckpoint.upsert({
      where: { name },
      create: { name, lastGlobalSeq },
      update: { lastGlobalSeq },
    });
  }

  /** Volta o checkpoint a zero (usado pelo rebuild antes de reler o log). */
  async reset(
    name: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.projectionCheckpoint.upsert({
      where: { name },
      create: { name, lastGlobalSeq: 0n },
      update: { lastGlobalSeq: 0n },
    });
  }
}
