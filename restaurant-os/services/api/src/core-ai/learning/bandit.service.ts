import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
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

export const BANDIT_TITLE = 'learning-bandit';
export const BANDIT_STATE_KEY = 'learning-bandit';

interface PersistedBanditState {
  version: number;
  computedAt?: string;
  state: BanditState;
}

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
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async ingest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    windowDays = 30,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<BanditState> {
    execution?.signal.throwIfAborted();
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
    return this.persist(tenantId, branchId, state, now, execution);
  }

  /** Estado atual (para o reorder do briefing e o relatório). */
  async latest(tenantId: string, branchId: string): Promise<BanditState> {
    const persisted = await this.findCurrent(
      this.prisma,
      tenantId,
      branchId,
    ).catch(() => null);
    return persisted?.state ?? {};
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
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<BanditState> {
    const arms = banditReport(state);
    const summary = `${arms.length} braço(s) com amostra · ${arms.reduce((s, a) => s + a.sample, 0)} sinal(is) de crédito`;
    const persistedState: PersistedBanditState = {
      version: BANDIT_VERSION,
      computedAt: now.toISOString(),
      state,
    };
    const data = persistedState as unknown as Prisma.InputJsonValue;
    return this.prisma.$transaction(
      async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        const lockIdentity = `core-ai:learning-bandit:${tenantId}:${branchId}`;
        await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        const current = await this.findCurrent(tx, tenantId, branchId);
        if (current && isBanditAtOrAfter(current, now)) return current.state;

        await tx.aiInsight.upsert({
          where: {
            tenantId_branchId_stateKey: {
              tenantId,
              branchId,
              stateKey: BANDIT_STATE_KEY,
            },
          },
          update: {
            type: 'GENERAL',
            title: BANDIT_TITLE,
            summary,
            data,
            createdAt: now,
          },
          create: {
            tenantId,
            branchId,
            stateKey: BANDIT_STATE_KEY,
            type: 'GENERAL',
            title: BANDIT_TITLE,
            summary,
            data,
            createdAt: now,
          },
        });
        emitAiRevision(
          this.realtime,
          tenantId,
          branchId,
          AI_REVISION_EVENTS.learningUpdated,
          { computedAt: now.toISOString() },
          now,
        );
        return state;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  private async findCurrent(
    client: Pick<PrismaService, 'aiInsight'> | Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ): Promise<PersistedBanditState | null> {
    const keyed = await client.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: BANDIT_STATE_KEY,
        },
      },
      select: { data: true },
    });
    const keyedState = parsePersistedBanditState(keyed?.data);
    if (keyedState) return keyedState;

    const legacy = await client.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        stateKey: null,
        type: 'GENERAL',
        title: BANDIT_TITLE,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { data: true },
    });
    return parsePersistedBanditState(legacy?.data);
  }
}

function parsePersistedBanditState(data: unknown): PersistedBanditState | null {
  if (!data || typeof data !== 'object') return null;
  const candidate = data as Partial<PersistedBanditState>;
  if (
    candidate.version !== BANDIT_VERSION ||
    !candidate.state ||
    typeof candidate.state !== 'object'
  ) {
    return null;
  }
  return candidate as PersistedBanditState;
}

function isBanditAtOrAfter(
  persisted: PersistedBanditState,
  scheduledAt: Date,
): boolean {
  if (typeof persisted.computedAt !== 'string') return false;
  const computedAt = Date.parse(persisted.computedAt);
  return Number.isFinite(computedAt) && computedAt >= scheduledAt.getTime();
}
