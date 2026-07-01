import { Injectable, NotFoundException } from '@nestjs/common';
import { AiFeedbackVerdict } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { computeAcceptance, type EvaluationSummary } from './evaluation';

/**
 * Registro e avaliação do feedback humano sobre decisões da IA (Fase 7).
 * Fecha o loop de observabilidade: cada recomendação pode ser aceita/rejeitada,
 * e o dashboard mede a aceitação. Dataset, não fine-tuning.
 */
@Injectable()
export class FeedbackService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    tenantId: string,
    branchId: string,
    decisionLogId: string,
    verdict: AiFeedbackVerdict,
    note: string | undefined,
    createdBy: string | undefined,
  ) {
    // A decisão precisa existir e ser da mesma filial (isolamento de tenant).
    const decision = await this.prisma.aiDecisionLog.findFirst({
      where: { id: decisionLogId, tenantId, branchId },
      select: { id: true },
    });
    if (!decision) {
      throw new NotFoundException('Decisão da IA não encontrada');
    }

    return this.prisma.aiFeedback.create({
      data: {
        tenantId,
        branchId,
        decisionLogId,
        verdict,
        note: note ?? null,
        createdBy: createdBy ?? null,
      },
    });
  }

  async evaluate(
    tenantId: string,
    branchId: string,
    sinceDays = 7,
  ): Promise<EvaluationSummary> {
    const since = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.aiFeedback.findMany({
      where: { tenantId, branchId, createdAt: { gte: since } },
      select: { verdict: true },
    });
    return computeAcceptance(rows);
  }
}
