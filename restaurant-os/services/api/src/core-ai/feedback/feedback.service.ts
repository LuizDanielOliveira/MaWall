import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AiFeedbackVerdict } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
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
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async record(
    tenantId: string,
    branchId: string,
    decisionLogId: string,
    verdict: AiFeedbackVerdict,
    note: string | undefined,
    createdBy: string | undefined,
    statementRef?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // A decisão precisa existir e ser da mesma filial (isolamento de tenant).
      const decision = await tx.aiDecisionLog.findFirst({
        where: { id: decisionLogId, tenantId, branchId },
        select: { id: true },
      });
      if (!decision) {
        throw new NotFoundException('Decisão da IA não encontrada');
      }

      const created = await tx.aiFeedback.create({
        data: {
          tenantId,
          branchId,
          decisionLogId,
          verdict,
          note: note ?? null,
          createdBy: createdBy ?? null,
        },
      });

      // Feedback GRANULAR (D1): merge atômico e tenant-scoped. A atualização
      // preserva outcome/metadados gravados por outro processo e acumula refs
      // concorrentes sem o read-modify-write do JSON inteiro.
      if (statementRef) {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE "AiDecisionLog"
          SET "decisionData" = jsonb_set(
            CASE
              WHEN jsonb_typeof("decisionData") = 'object' THEN "decisionData"
              ELSE '{}'::jsonb
            END,
            '{statementFeedback}',
            (
              CASE
                WHEN jsonb_typeof("decisionData" -> 'statementFeedback') = 'object'
                  THEN "decisionData" -> 'statementFeedback'
                ELSE '{}'::jsonb
              END
            ) || jsonb_build_object(${statementRef}::text, ${verdict}::text),
            true
          )
          WHERE "id" = ${decisionLogId}
            AND "tenantId" = ${tenantId}
            AND "branchId" = ${branchId}
          RETURNING "id"
        `;
        if (rows.length !== 1) {
          // Também reverte o AiFeedback criado acima, pois tudo está na mesma
          // transação e a decisão deixou de ser uma relação válida.
          throw new NotFoundException('Decisão da IA não encontrada');
        }
      }

      // Adiado para depois do commit pelo RealtimeService: um rollback do
      // jsonb_set acima (decisao sumiu) nao avisa ninguem.
      emitAiRevision(
        this.realtime,
        tenantId,
        branchId,
        AI_REVISION_EVENTS.feedbackRecorded,
        { decisionLogId, feedbackId: created.id, verdict },
      );
      return created;
    });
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
