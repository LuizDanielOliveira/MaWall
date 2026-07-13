import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { daypartBucket, kindOfRef } from './bandit';
import {
  computeObservedAssociation,
  type ObservationalOutcome,
  type ObservedAssociationArm,
} from './uplift';

interface StoredDecision {
  createdAt: Date;
  decisionData: {
    statementFeedback?: Record<string, string>;
    outcome?: {
      perRef?: Array<{ ref?: string; kind?: string; resolved?: boolean }>;
    };
  } | null;
}

/**
 * Associação observacional — serviço. Reconstrói duas coortes a partir dos
 * logs: para cada recomendação com desfecho medido (`outcome.perRef`), marca se
 * ela foi ACEITA (statementFeedback) e se RESOLVEU, e estima a diferença entre
 * por tipo×contexto. Só leitura, determinístico, sem migração — reusa o que já
 * é gravado. Não controla confundidores e não deve ser apresentado como causal.
 */
@Injectable()
export class ObservationalAssociationService {
  // Cache curto: o reorder do briefing consulta o uplift no caminho quente.
  private readonly cache = new Map<
    string,
    { arms: ObservedAssociationArm[]; at: number }
  >();
  private readonly CACHE_TTL_MS = 60_000;

  constructor(private readonly prisma: PrismaService) {}

  /** Grupos com amostra mínima e associação observada ≤ 0. */
  async redundantArms(
    tenantId: string,
    branchId: string,
  ): Promise<Set<string>> {
    const arms = await this.report(tenantId, branchId).catch(
      (): ObservedAssociationArm[] => [],
    );
    return new Set(
      arms.filter((a) => a.confident && a.upliftPp <= 0).map((a) => a.key),
    );
  }

  async report(
    tenantId: string,
    branchId: string,
    windowDays = 30,
    now: Date = new Date(),
  ): Promise<ObservedAssociationArm[]> {
    const cacheKey = `${tenantId}:${branchId}:${windowDays}`;
    const cached = this.cache.get(cacheKey);
    if (cached && now.getTime() - cached.at < this.CACHE_TTL_MS) {
      return cached.arms;
    }
    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
    const decisions = (await this.prisma.aiDecisionLog
      .findMany({
        where: {
          tenantId,
          branchId,
          decisionType: 'operational_briefing',
          createdAt: { gte: since },
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: { createdAt: true, decisionData: true },
      })
      .catch(() => [])) as StoredDecision[];

    const observations: ObservationalOutcome[] = [];
    for (const d of decisions) {
      const perRef = d.decisionData?.outcome?.perRef;
      if (!Array.isArray(perRef)) continue;
      const feedback = d.decisionData?.statementFeedback ?? {};
      const bucket = daypartBucket(d.createdAt);
      for (const r of perRef) {
        if (!r?.ref) continue;
        observations.push({
          kind: kindOfRef(r.ref),
          bucket,
          acted: feedback[r.ref] === 'ACCEPTED',
          resolved: Boolean(r.resolved),
        });
      }
    }

    const arms = computeObservedAssociation(observations);
    this.cache.set(cacheKey, { arms, at: now.getTime() });
    return arms;
  }
}
