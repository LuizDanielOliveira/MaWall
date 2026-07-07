import { Injectable, NotFoundException } from '@nestjs/common';
import { AiFeedbackVerdict, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { computeAcceptance, type EvaluationSummary } from './evaluation';
import {
  aggregateResolution,
  type ResolutionSummary,
} from '../outcomes/outcome.service';

/** Eval completo: aceitação humana (Fase 7) + resolução observada (Fase 8-B). */
export type EvaluationWithResolution = EvaluationSummary & {
  resolution: ResolutionSummary;
};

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
    statementRef?: string,
  ) {
    // A decisão precisa existir e ser da mesma filial (isolamento de tenant).
    const decision = await this.prisma.aiDecisionLog.findFirst({
      where: { id: decisionLogId, tenantId, branchId },
      select: { id: true, decisionData: true },
    });
    if (!decision) {
      throw new NotFoundException('Decisão da IA não encontrada');
    }

    const created = await this.prisma.aiFeedback.create({
      data: {
        tenantId,
        branchId,
        decisionLogId,
        verdict,
        note: note ?? null,
        createdBy: createdBy ?? null,
      },
    });

    // Feedback GRANULAR (D1): guarda o veredito por recomendação na própria
    // decisão, sem migração. O learning prefere isso à atribuição por briefing.
    if (statementRef) {
      const data = (decision.decisionData ?? {}) as Record<string, unknown>;
      const statementFeedback = {
        ...((data.statementFeedback as Record<string, string>) ?? {}),
        [statementRef]: verdict,
      };
      await this.prisma.aiDecisionLog.update({
        where: { id: decisionLogId },
        data: {
          decisionData: {
            ...data,
            statementFeedback,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }

    return created;
  }

  async evaluate(
    tenantId: string,
    branchId: string,
    sinceDays = 7,
  ): Promise<EvaluationWithResolution> {
    const since = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000);
    const [rows, decisions] = await Promise.all([
      this.prisma.aiFeedback.findMany({
        where: { tenantId, branchId, createdAt: { gte: since } },
        select: { verdict: true },
      }),
      // Desfechos observados (Fase 8-B); filtro de outcome em JS, take limita.
      this.prisma.aiDecisionLog.findMany({
        where: {
          tenantId,
          branchId,
          decisionType: 'operational_briefing',
          createdAt: { gte: since },
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
        select: { decisionData: true },
      }),
    ]);
    return {
      ...computeAcceptance(rows),
      resolution: aggregateResolution(decisions.map((row) => row.decisionData)),
    };
  }
}
