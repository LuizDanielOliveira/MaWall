import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PatternService } from '../patterns/pattern.service';
import {
  hypothesisEvidence,
  mergeHypotheses,
  mineHypotheses,
  HYPOTHESIS_VERSION,
  type ObservedPattern,
  type ObservedPatternEvidenceItem,
} from './hypothesis.mining';

const HYPOTHESES_TITLE = 'hypotheses';
const EPISODE_TITLE = 'episode';
/** Poda: episódios de baixa saliência mais velhos que isto viram esquecimento. */
const PRUNE_AGE_DAYS = 30;
const PRUNE_SALIENCE_BELOW = 0.4;

export interface ConsolidationResult {
  version: number;
  computedAt: string;
  items: ObservedPattern[];
  pruned: number;
}

/**
 * Consolidação / "sono" (Fase 9 · Salto 2) — serviço. Uma passada OFFLINE que
 * revê o padrão da casa, detecta associações recorrentes e PODA a memória de
 * baixa saliência (o organismo dorme e consolida). Determinístico, zero LLM,
 * SEM migração (hipóteses em AiInsight type GENERAL title 'hypotheses').
 */
@Injectable()
export class ConsolidationService {
  private readonly logger = new Logger(ConsolidationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
  ) {}

  async consolidate(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<ConsolidationResult> {
    const profile = await this.patterns
      .getProfile(tenantId, branchId, now)
      .catch(() => null);

    const existing = (await this.latest(tenantId, branchId))?.items ?? [];
    const mined = profile ? mineHypotheses(profile) : [];
    const items = mergeHypotheses(existing, mined, now);

    await this.persist(tenantId, branchId, items, now);
    const pruned = await this.pruneMemory(tenantId, branchId, now);

    const recurring = items.filter((h) => h.status === 'recurring').length;
    if (mined.length > 0 || pruned > 0) {
      this.logger.log(
        `Consolidação branch=${branchId}: ${items.length} padrão(ões) observado(s) (${recurring} recorrentes), ${pruned} memória(s) podada(s)`,
      );
    }
    return {
      version: HYPOTHESIS_VERSION,
      computedAt: now.toISOString(),
      items,
      pruned,
    };
  }

  async latest(
    tenantId: string,
    branchId: string,
  ): Promise<ConsolidationResult | null> {
    const row = await this.prisma.aiInsight
      .findFirst({
        where: { tenantId, branchId, type: 'GENERAL', title: HYPOTHESES_TITLE },
        orderBy: { createdAt: 'desc' },
        select: { data: true },
      })
      .catch(() => null);
    return this.parse(row?.data);
  }

  /** Evidência `hypothesis:` para o briefing/Conselho — só recorrências. */
  async evidence(
    tenantId: string,
    branchId: string,
    limit = 2,
  ): Promise<ObservedPatternEvidenceItem[]> {
    const latest = await this.latest(tenantId, branchId);
    if (!latest) return [];
    return hypothesisEvidence(latest.items, limit);
  }

  private async pruneMemory(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<number> {
    try {
      const cutoff = new Date(
        now.getTime() - PRUNE_AGE_DAYS * 24 * 60 * 60 * 1000,
      );
      const res = await this.prisma.aiInsight.deleteMany({
        where: {
          tenantId,
          branchId,
          type: 'GENERAL',
          title: EPISODE_TITLE,
          createdAt: { lt: cutoff },
          confidence: { lt: new Prisma.Decimal(PRUNE_SALIENCE_BELOW) },
        },
      });
      return res.count;
    } catch {
      return 0;
    }
  }

  private parse(data: unknown): ConsolidationResult | null {
    if (!data || typeof data !== 'object') return null;
    const d = data as ConsolidationResult;
    if (d.version !== HYPOTHESIS_VERSION || !Array.isArray(d.items))
      return null;
    return d;
  }

  private async persist(
    tenantId: string,
    branchId: string,
    items: ObservedPattern[],
    now: Date,
  ): Promise<void> {
    const existing = await this.prisma.aiInsight.findFirst({
      where: { tenantId, branchId, type: 'GENERAL', title: HYPOTHESES_TITLE },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    const recurring = items.filter((h) => h.status === 'recurring').length;
    const summary = `${items.length} padrão(ões) observado(s) · ${recurring} recorrente(s)`;
    const data = {
      version: HYPOTHESIS_VERSION,
      computedAt: now.toISOString(),
      items,
    } as unknown as Prisma.InputJsonValue;
    if (existing) {
      await this.prisma.aiInsight.update({
        where: { id: existing.id },
        data: { data, summary, createdAt: now },
      });
    } else {
      await this.prisma.aiInsight.create({
        data: {
          tenantId,
          branchId,
          type: 'GENERAL',
          title: HYPOTHESES_TITLE,
          summary,
          data,
        },
      });
    }
  }
}
