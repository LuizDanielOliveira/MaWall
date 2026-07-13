import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { Statement } from '../guard/truth-guard';
import { ObservationalAssociationService } from './causal.service';
import {
  armKey,
  banditReport,
  daypartBucket,
  kindOfRef,
  rankByBandit,
  updateArm,
  BANDIT_VERSION,
  type ArmReport,
  type BanditRankResult,
  type BanditState,
} from './bandit';

const BANDIT_TITLE = 'learning-bandit';

interface StoredDecision {
  createdAt: Date;
  decisionData: Prisma.JsonValue;
}

/**
 * Aprendizado com ATRIBUIÇÃO DE CRÉDITO (Passo 2 / Fase A) — serviço. Recomputa
 * o estado do bandit a partir dos sinais REAIS por recomendação:
 *   • humano granular: `decisionData.statementFeedback[ref]` (ACCEPTED/REJECTED)
 *   • mundo observado: `decisionData.outcome.perRef[].resolved`
 * Mapeia cada ref → tipo (kindOfRef) e contexto (daypart da decisão) e atualiza
 * o braço (tipo × contexto). Determinístico, idempotente (recompute do zero),
 * sem migração (estado em AiInsight GENERAL title 'learning-bandit').
 */
@Injectable()
export class BanditService {
  private readonly logger = new Logger(BanditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly observedAssociation: ObservationalAssociationService,
  ) {}

  async ingest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    windowDays = 30,
  ): Promise<BanditState> {
    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
    const decisions = await this.prisma.aiDecisionLog.findMany({
      where: {
        tenantId,
        branchId,
        decisionType: 'operational_briefing',
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { createdAt: true, decisionData: true },
    });

    let state: BanditState = {};
    for (const d of decisions) {
      state = this.creditDecision(state, d);
    }
    await this.persist(tenantId, branchId, state, now);
    return state;
  }

  /** Estado atual (para o reorder do briefing e o relatório). */
  async latest(tenantId: string, branchId: string): Promise<BanditState> {
    const row = await this.prisma.aiInsight
      .findFirst({
        where: { tenantId, branchId, type: 'GENERAL', title: BANDIT_TITLE },
        orderBy: { createdAt: 'desc' },
        select: { data: true },
      })
      .catch(() => null);
    const data = row?.data as { version?: number; state?: BanditState } | null;
    if (
      !data ||
      data.version !== BANDIT_VERSION ||
      typeof data.state !== 'object'
    )
      return {};
    return data.state ?? {};
  }

  /** O que a IA aprendeu que funciona (por tipo × contexto), legível. */
  async report(tenantId: string, branchId: string): Promise<ArmReport[]> {
    return banditReport(await this.latest(tenantId, branchId));
  }

  /**
   * Reordena as afirmações do briefing por crédito aprendido (criticals na
   * frente). Fail-safe: sem estado/erro, devolve a ordem original.
   */
  async reorder(
    tenantId: string,
    branchId: string,
    statements: Statement[],
    now: Date = new Date(),
  ): Promise<BanditRankResult> {
    try {
      const [state, redundant] = await Promise.all([
        this.latest(tenantId, branchId),
        this.observedAssociation
          .redundantArms(tenantId, branchId)
          .catch(() => new Set<string>()),
      ]);
      // Sem crédito e sem associação observada não positiva: mantém a ordem.
      if (Object.keys(state).length === 0 && redundant.size === 0) {
        return { statements, moved: false, note: null };
      }
      return rankByBandit(statements, state, daypartBucket(now), redundant);
    } catch {
      return { statements, moved: false, note: null };
    }
  }

  private creditDecision(state: BanditState, d: StoredDecision): BanditState {
    const data = d.decisionData as {
      statementFeedback?: Record<string, string>;
      outcome?: { perRef?: Array<{ ref?: string; resolved?: boolean }> };
    } | null;
    if (!data) return state;
    const bucket = daypartBucket(d.createdAt);
    let next = state;

    // 1) crédito humano granular (o sinal que o learning antigo ignorava).
    const sf = data.statementFeedback;
    if (sf && typeof sf === 'object') {
      for (const [ref, verdict] of Object.entries(sf)) {
        if (verdict !== 'ACCEPTED' && verdict !== 'REJECTED') continue;
        next = updateArm(
          next,
          armKey(kindOfRef(ref), bucket),
          verdict === 'ACCEPTED',
        );
      }
    }

    // 2) crédito do mundo: a situação resolveu depois da recomendação?
    const perRef = data.outcome?.perRef;
    if (Array.isArray(perRef)) {
      for (const r of perRef) {
        if (!r?.ref) continue;
        next = updateArm(
          next,
          armKey(kindOfRef(r.ref), bucket),
          Boolean(r.resolved),
        );
      }
    }
    return next;
  }

  private async persist(
    tenantId: string,
    branchId: string,
    state: BanditState,
    now: Date,
  ): Promise<void> {
    const arms = banditReport(state);
    const summary = `${arms.length} braço(s) com amostra · ${arms.reduce((s, a) => s + a.sample, 0)} sinal(is) de crédito`;
    const data = {
      version: BANDIT_VERSION,
      computedAt: now.toISOString(),
      state,
    } as unknown as Prisma.InputJsonValue;
    const existing = await this.prisma.aiInsight.findFirst({
      where: { tenantId, branchId, type: 'GENERAL', title: BANDIT_TITLE },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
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
          title: BANDIT_TITLE,
          summary,
          data,
        },
      });
    }
  }
}
