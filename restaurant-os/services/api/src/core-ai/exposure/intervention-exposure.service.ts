import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import type { DecisionOutcome } from '../outcomes/outcome.service';
import {
  evaluateInterventionPolicy,
  type InterventionExposureRecord,
  type PolicyEvaluationReport,
} from './offline-policy-eval';

const OUTCOME_WINDOW_MIN = 45;

/**
 * A3 — liga o modelo AiInterventionExposure (até então órfão): cada
 * recomendação executável vira um registro de funil
 * eligible→exposed→accepted→executed→outcomeObserved, e o relatório offline
 * (naive/IPS/DR) mede o VALOR da política a partir dele.
 *
 * Todos os hooks fora de transação são best-effort: telemetria de aprendizado
 * nunca derruba o caminho operacional.
 */
@Injectable()
export class InterventionExposureService {
  private readonly logger = new Logger(InterventionExposureService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Na MESMA transação que cria a recomendação (jornal nasce junto). */
  async recordEligibleWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      recommendationId: string;
      decisionLogId: string;
      metricKey: string;
      now: Date;
    },
  ): Promise<void> {
    await tx.aiInterventionExposure.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        recommendationId: input.recommendationId,
        decisionLogId: input.decisionLogId,
        metricKey: input.metricKey,
        cohort: 'all',
        eligible: true,
        eligibleAt: input.now,
        outcomeWindowStart: input.now,
        outcomeWindowEnd: new Date(
          input.now.getTime() + OUTCOME_WINDOW_MIN * 60_000,
        ),
        attributionMethod: 'OBSERVATIONAL',
      },
    });
  }

  /** Servidas ao cliente = expostas (primeira vez). Best-effort. */
  async markExposed(
    tenantId: string,
    branchId: string,
    recommendationIds: string[],
    now: Date = new Date(),
  ): Promise<void> {
    if (recommendationIds.length === 0) return;
    try {
      await this.prisma.aiInterventionExposure.updateMany({
        where: {
          tenantId,
          branchId,
          recommendationId: { in: recommendationIds },
          exposed: false,
        },
        data: { exposed: true, exposedAt: now },
      });
    } catch (error) {
      this.warn('mark_exposed', error);
    }
  }

  /** Veredito humano: apply=true, dismiss=false. Best-effort. */
  async markAccepted(
    tenantId: string,
    branchId: string,
    recommendationId: string,
    accepted: boolean,
    now: Date = new Date(),
  ): Promise<void> {
    try {
      await this.prisma.aiInterventionExposure.updateMany({
        where: { tenantId, branchId, recommendationId },
        data: {
          accepted,
          acceptedAt: now,
          // Aceitar implica ter visto, mesmo que o pending não tenha marcado.
          exposed: true,
          exposedAt: now,
        },
      });
    } catch (error) {
      this.warn('mark_accepted', error);
    }
  }

  /** Na MESMA transação que finaliza a execução (APPLIED). */
  async markExecutedWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      recommendationId: string;
      now: Date;
    },
  ): Promise<void> {
    await tx.aiInterventionExposure.updateMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        recommendationId: input.recommendationId,
      },
      data: {
        executed: true,
        executedAt: input.now,
        exposed: true,
      },
    });
  }

  /**
   * Desfecho da decisão finalizado → cada exposição da decisão recebe o
   * desfecho DO SEU alvo (match por ref da evidência). Best-effort.
   */
  async recordDecisionOutcome(
    tenantId: string,
    branchId: string,
    decisionLogId: string,
    outcome: DecisionOutcome,
    now: Date = new Date(),
  ): Promise<void> {
    try {
      const exposures = await this.prisma.aiInterventionExposure.findMany({
        where: {
          tenantId,
          branchId,
          decisionLogId,
          outcomeObserved: false,
          recommendationId: { not: null },
        },
        select: { id: true, recommendationId: true },
      });
      if (exposures.length === 0) return;

      const recommendations = await this.prisma.aiRecommendation.findMany({
        where: {
          tenantId,
          branchId,
          id: {
            in: exposures
              .map((entry) => entry.recommendationId)
              .filter((id): id is string => Boolean(id)),
          },
        },
        select: { id: true, actionData: true },
      });
      const refByRecommendation = new Map<string, string | null>(
        recommendations.map((row) => {
          const data = row.actionData as { ref?: unknown } | null;
          return [
            row.id,
            data && typeof data.ref === 'string' ? data.ref : null,
          ];
        }),
      );
      const resolutionByRef = new Map(
        outcome.perRef.map((entry) => [entry.ref, entry]),
      );

      for (const exposure of exposures) {
        const ref = exposure.recommendationId
          ? (refByRecommendation.get(exposure.recommendationId) ?? null)
          : null;
        const resolution = ref ? (resolutionByRef.get(ref) ?? null) : null;
        await this.prisma.aiInterventionExposure.updateMany({
          where: { id: exposure.id, tenantId, branchId },
          data: {
            outcomeObserved: true,
            outcomeObservedAt: now,
            outcome: {
              ref,
              resolved: resolution ? resolution.resolved : null,
              minutes: resolution ? resolution.minutes : null,
              resolvedRate: outcome.resolvedRate,
            },
          },
        });
      }
    } catch (error) {
      this.warn('record_outcome', error);
    }
  }

  /** Relatório offline (naive/IPS/DR) da janela pedida. */
  async report(
    tenantId: string,
    branchId: string,
    options: { sinceDays?: number } = {},
  ): Promise<PolicyEvaluationReport> {
    const sinceDays = Math.min(Math.max(options.sinceDays ?? 30, 1), 180);
    const since = new Date(Date.now() - sinceDays * 24 * 60 * 60_000);
    const rows = await this.prisma.aiInterventionExposure.findMany({
      where: { tenantId, branchId, eligibleAt: { gte: since } },
      select: {
        metricKey: true,
        cohort: true,
        eligible: true,
        exposed: true,
        accepted: true,
        executed: true,
        outcomeObserved: true,
        outcome: true,
      },
      take: 5_000,
    });

    const records: InterventionExposureRecord[] = rows.map((row) => {
      const outcome = row.outcome as { resolved?: unknown } | null;
      return {
        metricKey: row.metricKey,
        cohort: row.cohort,
        eligible: row.eligible,
        exposed: row.exposed,
        accepted: row.accepted,
        executed: row.executed,
        outcomeObserved: row.outcomeObserved,
        resolved:
          outcome && typeof outcome.resolved === 'boolean'
            ? outcome.resolved
            : null,
      };
    });

    return evaluateInterventionPolicy(records, {
      generatedAtIso: new Date().toISOString(),
    });
  }

  private warn(step: string, error: unknown): void {
    const descriptor = safeErrorDescriptor(error);
    this.logger.warn(
      `Exposição de intervenção falhou (${step}): ${descriptor.errorType}:${descriptor.errorFingerprint}`,
    );
  }
}
