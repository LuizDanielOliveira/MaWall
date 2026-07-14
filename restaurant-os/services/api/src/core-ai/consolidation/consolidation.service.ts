import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { PrismaService } from '../../database/prisma.service';
import { opaqueOperationalRef } from '../../observability/safe-log';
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
const HYPOTHESES_STATE_KEY = 'hypotheses';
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

export type ConsolidationDisposition = 'applied' | 'replayed' | 'superseded';

export interface ConsolidationRunResult extends ConsolidationResult {
  disposition: ConsolidationDisposition;
}

export class ConsolidationProfileUnavailableError extends Error {
  constructor() {
    super('Operating profile unavailable for consolidation');
    this.name = 'ConsolidationProfileUnavailableError';
  }
}

/**
 * Consolidação / "sono" (Fase 9 · Salto 2) — serviço. Uma passada OFFLINE que
 * revê o padrão da casa, detecta associações recorrentes e PODA a memória de
 * baixa saliência (o organismo dorme e consolida). Determinístico, zero LLM.
 * A leitura-modificação-escrita do estado singleton é serializada no Postgres;
 * episódios e demais insights continuam sendo históricos (N linhas).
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
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<ConsolidationRunResult> {
    execution?.signal.throwIfAborted();
    const profile = execution
      ? await this.patterns.getProfile(tenantId, branchId, now, execution)
      : await this.patterns.getProfile(tenantId, branchId, now);
    // PatternService devolve null quando nao existe perfil valido nem foi
    // possivel recomputa-lo. Transformar isso em [] apagaria hipoteses boas em
    // uma indisponibilidade transitoria, portanto a consolidacao falha fechada.
    if (!profile) throw new ConsolidationProfileUnavailableError();

    const mined = mineHypotheses(profile);
    const state = await this.prisma.$transaction(
      async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        const lockIdentity = `core-ai:hypotheses:${tenantId}:${branchId}`;
        await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        const row = await tx.aiInsight.findUnique({
          where: {
            tenantId_branchId_stateKey: {
              tenantId,
              branchId,
              stateKey: HYPOTHESES_STATE_KEY,
            },
          },
          select: { data: true },
        });
        const persisted = this.parse(row?.data);
        // O timestamp agendado funciona como run key monotônica. Retry ou job
        // atrasado não pode virar recorrência nem regredir o estado confirmado.
        if (persisted && isConsolidationAtOrAfter(persisted, now)) {
          const persistedAt = Date.parse(persisted.computedAt);
          return {
            items: persisted.items,
            computedAt: persisted.computedAt,
            disposition: (persistedAt > now.getTime()
              ? 'superseded'
              : 'replayed') as ConsolidationDisposition,
          };
        }
        const merged = mergeHypotheses(persisted?.items ?? [], mined, now);
        await this.persist(tx, tenantId, branchId, merged, now);
        return {
          items: merged,
          computedAt: now.toISOString(),
          disposition: 'applied' as const,
        };
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
    const pruned = await this.pruneMemory(tenantId, branchId, now, execution);

    const items = state.items;
    const recurring = items.filter((h) => h.status === 'recurring').length;
    if (state.disposition === 'applied' && (mined.length > 0 || pruned > 0)) {
      this.logger.log(
        JSON.stringify({
          event: 'core_ai_consolidation_completed',
          branchRef: opaqueOperationalRef(branchId),
          observedPatterns: items.length,
          recurringPatterns: recurring,
          prunedMemories: pruned,
        }),
      );
    }
    return {
      version: HYPOTHESIS_VERSION,
      computedAt: state.computedAt,
      items,
      pruned,
      disposition: state.disposition,
    };
  }

  async latest(
    tenantId: string,
    branchId: string,
  ): Promise<ConsolidationResult | null> {
    const row = await this.prisma.aiInsight
      .findUnique({
        where: {
          tenantId_branchId_stateKey: {
            tenantId,
            branchId,
            stateKey: HYPOTHESES_STATE_KEY,
          },
        },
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
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<number> {
    const cutoff = new Date(
      now.getTime() - PRUNE_AGE_DAYS * 24 * 60 * 60 * 1000,
    );
    const remove = (client: Pick<PrismaService, 'aiInsight'>) =>
      client.aiInsight.deleteMany({
        where: {
          tenantId,
          branchId,
          type: 'GENERAL',
          title: EPISODE_TITLE,
          createdAt: { lt: cutoff },
          confidence: { lt: new Prisma.Decimal(PRUNE_SALIENCE_BELOW) },
        },
      });
    const res = execution
      ? await this.prisma.$transaction(async (tx) => {
          await execution.assertOwnedWithin(tx);
          execution.signal.throwIfAborted();
          return remove(tx);
        })
      : await remove(this.prisma);
    return res.count;
  }

  private parse(data: unknown): ConsolidationResult | null {
    if (!data || typeof data !== 'object') return null;
    const d = data as ConsolidationResult;
    if (d.version !== HYPOTHESIS_VERSION || !Array.isArray(d.items))
      return null;
    return d;
  }

  private async persist(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    items: ObservedPattern[],
    now: Date,
  ): Promise<void> {
    const recurring = items.filter((h) => h.status === 'recurring').length;
    const summary = `${items.length} padrão(ões) observado(s) · ${recurring} recorrente(s)`;
    const data = {
      version: HYPOTHESIS_VERSION,
      computedAt: now.toISOString(),
      items,
    } as unknown as Prisma.InputJsonValue;
    await tx.aiInsight.upsert({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: HYPOTHESES_STATE_KEY,
        },
      },
      update: {
        type: 'GENERAL',
        title: HYPOTHESES_TITLE,
        summary,
        data,
        createdAt: now,
      },
      create: {
        tenantId,
        branchId,
        stateKey: HYPOTHESES_STATE_KEY,
        type: 'GENERAL',
        title: HYPOTHESES_TITLE,
        summary,
        data,
        createdAt: now,
      },
    });
  }
}

function isConsolidationAtOrAfter(
  state: ConsolidationResult,
  scheduledAt: Date,
): boolean {
  const computedAt = Date.parse(state.computedAt);
  return Number.isFinite(computedAt) && computedAt >= scheduledAt.getTime();
}
