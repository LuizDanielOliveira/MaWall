import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AiFeedbackVerdict } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { AiFeedbackReason } from '../dto/ai-feedback.dto';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import { computeAcceptance, type EvaluationSummary } from './evaluation';
import { summarizeFeedbackReview } from './feedback-review';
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
    reasonCode?: AiFeedbackReason,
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

      const voteKey = createdBy
        ? createHash('sha256')
            .update(
              JSON.stringify([
                tenantId,
                branchId,
                decisionLogId,
                createdBy,
                statementRef || null,
              ]),
            )
            .digest('hex')
        : null;
      const data = {
        tenantId,
        branchId,
        decisionLogId,
        verdict,
        note: note ?? null,
        createdBy: createdBy ?? null,
        statementRef: statementRef || null,
        reasonCode: reasonCode ?? null,
        voteKey,
      };
      // One current vote per actor and decision/statement. A retry or a corrected
      // vote does not inflate acceptance. Anonymous legacy callers remain append-only.
      const created = voteKey
        ? await tx.aiFeedback.upsert({
            where: {
              tenantId_branchId_voteKey: { tenantId, branchId, voteKey },
            },
            create: data,
            update: {
              verdict,
              note: data.note,
              reasonCode: data.reasonCode,
              updatedAt: new Date(),
            },
          })
        : await tx.aiFeedback.create({ data: { ...data, tenantId, branchId } });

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

  async reviewQueue(tenantId: string, branchId: string, sinceDays = 7) {
    if (!Number.isInteger(sinceDays) || sinceDays < 1 || sinceDays > 30)
      throw new Error('FEEDBACK_REVIEW_WINDOW_INVALID');
    const end = new Date();
    const start = new Date(end.getTime() - sinceDays * 86_400_000);
    const rows = await this.prisma.aiFeedback.findMany({
      where: {
        tenantId,
        branchId,
        verdict: 'REJECTED',
        createdAt: { gte: start, lt: end },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1001,
      select: {
        id: true,
        decisionLogId: true,
        reasonCode: true,
        statementRef: true,
        createdBy: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const sample = rows.slice(0, 1000);
    return {
      schemaVersion: 1,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      observedAt: end.toISOString(),
      sampleSize: sample.length,
      truncated: rows.length > 1000,
      sampling: 'latest_rejected_votes_by_creation_time',
      groups: summarizeFeedbackReview(sample),
      limits: [
        'Amostra de quem respondeu; não mede qualidade absoluta nem causalidade.',
        'Notas e respostas não são exportadas; consultar origem exige autorização própria.',
        'Sinal não vira fato, fixture aprovada ou treinamento automático.',
      ],
    };
  }
}
