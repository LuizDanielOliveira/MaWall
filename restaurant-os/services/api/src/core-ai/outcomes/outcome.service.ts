import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import { InterventionExposureService } from '../exposure/intervention-exposure.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';

/**
 * Aprendizado por RESULTADO (Fase 8-B): a realidade dá o veredito.
 * Para cada decisão do briefing que citou mesas, observa o que aconteceu na
 * janela seguinte (TableStatusHistory + pedidos reais) e grava o desfecho na
 * PRÓPRIA decisão (`decisionData.outcome`) — auditável, idempotente, sem
 * migração e sem nenhum clique humano.
 */

/** Só avalia decisões com idade entre estes limites (nem cedo, nem tarde). */
export const OUTCOME_MIN_AGE_MIN = 10;
export const OUTCOME_MAX_AGE_MIN = 45;
const BATCH_CAP = 200;

export interface OutcomeEvaluationResult {
  /** Candidatos maduros e ainda sem outcome selecionados neste lote. */
  scanned: number;
  /** Outcomes efetivamente persistidos por esta execução. */
  finalized: number;
  /** Candidatos ainda dentro da janela e com refs não resolvidas. */
  pending: number;
  /** Outro executor finalizou o mesmo candidato antes do CAS. */
  deduplicated: number;
  /** Candidatos que falharam e precisam de retry/observação operacional. */
  failed: number;
}

export class OutcomeEvaluationError extends Error {
  constructor(readonly result: OutcomeEvaluationResult) {
    super(`Outcome evaluation failed for ${result.failed} decision(s)`);
    this.name = 'OutcomeEvaluationError';
  }
}

export interface OutcomeRefResult {
  ref: string;
  kind: string;
  /** Presente nas refs de mesa; refs de prazo (deadline:) não têm mesa. */
  tableId?: string;
  resolved: boolean;
  /** Minutos entre a decisão e o desfecho (null quando não resolvida). */
  minutes: number | null;
}

export interface DecisionOutcome {
  checkedAt: string;
  windowMin: number;
  observed: number;
  resolved: number;
  resolvedRate: number | null;
  perRef: OutcomeRefResult[];
}

export interface StatusChangeSignal {
  tableId: string;
  fromStatus: string | null;
  toStatus: string;
  createdAt: Date;
}

export interface OrderSignal {
  tableId: string;
  createdAt: Date;
}

/**
 * Núcleo PURO: dado o momento da decisão, as refs de mesa citadas e os sinais
 * observados (mudanças de status + pedidos), decide o desfecho de cada ref.
 *
 * Regras por tipo (evento dentro da janela decidedAt..decidedAt+45min):
 * - table_service → mesa fez pedido OU saiu de WAITING_SERVICE (foi atendida)
 * - table_payment → mesa liberada (status → DIRTY/AVAILABLE = conta encerrada)
 * - table_dirty   → limpeza concluída (DIRTY → AVAILABLE)
 * - deadline_breach → o prazo citado foi RESOLVIDO no mundo (item saiu) dentro
 *   da janela — sinal vem de OperationalDeadline.resolvedAt.
 */
export function evaluateDecisionOutcome(input: {
  decidedAt: Date;
  now: Date;
  refs: Array<{ ref: string; kind: string; tableId: string }>;
  statusChanges: StatusChangeSignal[];
  orders: OrderSignal[];
  deadlineSignals?: Array<{ ref: string; resolvedAt: Date | null }>;
}): DecisionOutcome {
  const windowEnd = new Date(
    input.decidedAt.getTime() + OUTCOME_MAX_AGE_MIN * 60_000,
  );
  const cutoff = input.now < windowEnd ? input.now : windowEnd;

  const inWindow = (at: Date) => at > input.decidedAt && at <= cutoff;
  const minutesAfter = (at: Date) =>
    Math.max(
      1,
      Math.round((at.getTime() - input.decidedAt.getTime()) / 60_000),
    );

  const perRef: OutcomeRefResult[] = input.refs.map((entry) => {
    const changes = input.statusChanges
      .filter(
        (change) =>
          change.tableId === entry.tableId && inWindow(change.createdAt),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const firstOrder = input.orders
      .filter(
        (order) => order.tableId === entry.tableId && inWindow(order.createdAt),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];

    let resolvedAt: Date | null = null;

    if (entry.kind === 'table_service') {
      const attended = changes.find(
        (change) => change.fromStatus === 'WAITING_SERVICE',
      );
      const candidates = [firstOrder?.createdAt, attended?.createdAt].filter(
        (value): value is Date => Boolean(value),
      );
      resolvedAt =
        candidates.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    } else if (entry.kind === 'table_payment') {
      resolvedAt =
        changes.find((change) =>
          ['DIRTY', 'AVAILABLE'].includes(change.toStatus),
        )?.createdAt ?? null;
    } else if (entry.kind === 'table_dirty') {
      resolvedAt =
        changes.find(
          (change) =>
            change.fromStatus === 'DIRTY' && change.toStatus === 'AVAILABLE',
        )?.createdAt ?? null;
    }

    return {
      ref: entry.ref,
      kind: entry.kind,
      tableId: entry.tableId,
      resolved: resolvedAt !== null,
      minutes: resolvedAt ? minutesAfter(resolvedAt) : null,
    };
  });

  for (const signal of input.deadlineSignals ?? []) {
    const resolvedAt =
      signal.resolvedAt && inWindow(signal.resolvedAt)
        ? signal.resolvedAt
        : null;
    perRef.push({
      ref: signal.ref,
      kind: 'deadline_breach',
      resolved: resolvedAt !== null,
      minutes: resolvedAt ? minutesAfter(resolvedAt) : null,
    });
  }

  const observed = perRef.length;
  const resolved = perRef.filter((entry) => entry.resolved).length;

  return {
    checkedAt: input.now.toISOString(),
    windowMin: OUTCOME_MAX_AGE_MIN,
    observed,
    resolved,
    resolvedRate:
      observed > 0 ? Math.round((resolved / observed) * 100) / 100 : null,
    perRef,
  };
}

type StoredDecisionData = {
  evidence?: Array<{ ref?: string; kind?: string }>;
  grounded?: Array<{ evidenceRefs?: string[] }>;
  outcome?: unknown;
} & Record<string, unknown>;

type OutcomeCandidate = {
  id: string;
  tenantId: string;
  branchId: string;
  createdAt: Date;
  decisionData: Prisma.JsonValue | null;
};

@Injectable()
export class OutcomeService {
  private readonly logger = new Logger(OutcomeService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly exposure?: InterventionExposureService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /**
   * Compatibilidade com o monitor legado: mantém o retorno numérico, mas usa a
   * mesma avaliação estrita destinada ao runner durável.
   */
  async tick(now: Date = new Date()): Promise<number> {
    const result = await this.evaluatePending(now, { throwOnFailure: true });
    return result.finalized;
  }

  /**
   * Avalia todo backlog maduro ainda sem outcome, inclusive decisões com mais
   * de 45 minutos. Uma decisão só é finalizada antes do fim da janela quando
   * todas as refs observadas já foram resolvidas; outcomes parciais continuam
   * pendentes para não enviesar o aprendizado.
   */
  async evaluatePending(
    now: Date = new Date(),
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<OutcomeEvaluationResult> {
    options.execution?.signal.throwIfAborted();
    const newest = new Date(now.getTime() - OUTCOME_MIN_AGE_MIN * 60_000);
    let decisions: OutcomeCandidate[];
    try {
      decisions = await this.pendingCandidates(newest);
    } catch (error) {
      options.execution?.signal.throwIfAborted();
      const result: OutcomeEvaluationResult = {
        scanned: 0,
        finalized: 0,
        pending: 0,
        deduplicated: 0,
        failed: 1,
      };
      this.logFailure('enumeration', error);
      if (options.throwOnFailure) throw new OutcomeEvaluationError(result);
      return result;
    }

    const result: OutcomeEvaluationResult = {
      scanned: decisions.length,
      finalized: 0,
      pending: 0,
      deduplicated: 0,
      failed: 0,
    };
    // Um lote atravessa todos os tenants: o aviso ao painel sai UMA vez por
    // filial tocada, depois do lote, com a contagem do que foi finalizado.
    const touched = new Map<
      string,
      { tenantId: string; branchId: string; finalized: number }
    >();
    const markFinalized = (decision: OutcomeCandidate) => {
      const key = `${decision.tenantId}:${decision.branchId}`;
      const entry = touched.get(key) ?? {
        tenantId: decision.tenantId,
        branchId: decision.branchId,
        finalized: 0,
      };
      entry.finalized += 1;
      touched.set(key, entry);
    };
    for (const decision of decisions) {
      options.execution?.signal.throwIfAborted();
      try {
        const data = this.storedDecisionData(decision.decisionData);
        const refs = extractTableRefs(data);
        const deadlineRefs = extractDeadlineRefs(data);
        if (refs.length === 0 && deadlineRefs.length === 0) {
          const finalized = await this.writeOutcome(
            decision,
            {
              checkedAt: now.toISOString(),
              windowMin: OUTCOME_MAX_AGE_MIN,
              observed: 0,
              resolved: 0,
              resolvedRate: null,
              perRef: [],
            },
            options.execution,
          );
          if (finalized) {
            result.finalized += 1;
            markFinalized(decision);
          } else result.deduplicated += 1;
          continue;
        }

        const tableIds = [...new Set(refs.map((entry) => entry.tableId))];
        const windowEnd = new Date(
          decision.createdAt.getTime() + OUTCOME_MAX_AGE_MIN * 60_000,
        );
        const [statusChanges, orders] = await Promise.all([
          this.prisma.tableStatusHistory.findMany({
            where: {
              tenantId: decision.tenantId,
              branchId: decision.branchId,
              tableId: { in: tableIds },
              createdAt: { gt: decision.createdAt, lte: windowEnd },
            },
            select: {
              tableId: true,
              fromStatus: true,
              toStatus: true,
              createdAt: true,
            },
          }),
          this.prisma.order.findMany({
            where: {
              tenantId: decision.tenantId,
              branchId: decision.branchId,
              status: { notIn: ['DRAFT', 'CANCELLED'] },
              createdAt: { gt: decision.createdAt, lte: windowEnd },
              session: { tableId: { in: tableIds } },
            },
            select: {
              createdAt: true,
              session: { select: { tableId: true } },
            },
          }),
        ]);

        const deadlineRows =
          deadlineRefs.length > 0
            ? await this.prisma.operationalDeadline.findMany({
                where: {
                  id: { in: deadlineRefs.map((entry) => entry.deadlineId) },
                  tenantId: decision.tenantId,
                },
                select: { id: true, resolvedAt: true },
              })
            : [];
        const deadlineById = new Map(
          deadlineRows.map((row) => [row.id, row.resolvedAt]),
        );

        const outcome = evaluateDecisionOutcome({
          decidedAt: decision.createdAt,
          now,
          refs,
          statusChanges,
          orders: orders.map((order) => ({
            tableId: order.session?.tableId ?? '',
            createdAt: order.createdAt,
          })),
          deadlineSignals: deadlineRefs.map((entry) => ({
            ref: entry.ref,
            resolvedAt: deadlineById.get(entry.deadlineId) ?? null,
          })),
        });

        const windowComplete = now.getTime() >= windowEnd.getTime();
        const allResolved =
          outcome.observed > 0 && outcome.resolved === outcome.observed;
        if (!windowComplete && !allResolved) {
          result.pending += 1;
          continue;
        }

        const finalized = await this.writeOutcome(
          decision,
          outcome,
          options.execution,
        );
        if (finalized) {
          result.finalized += 1;
          markFinalized(decision);
          // A3: propaga o desfecho para o funil de exposição (best-effort).
          await this.exposure?.recordDecisionOutcome(
            decision.tenantId,
            decision.branchId,
            decision.id,
            outcome,
            now,
          );
        } else {
          result.deduplicated += 1;
        }
      } catch (error) {
        options.execution?.signal.throwIfAborted();
        result.failed += 1;
        this.logFailure('decision', error, decision.id);
      }
    }

    for (const entry of touched.values()) {
      emitAiRevision(
        this.realtime,
        entry.tenantId,
        entry.branchId,
        AI_REVISION_EVENTS.outcomeObserved,
        { finalized: entry.finalized },
        now,
      );
    }

    if (result.failed > 0 && options.throwOnFailure) {
      throw new OutcomeEvaluationError(result);
    }
    return result;
  }

  private async pendingCandidates(newest: Date): Promise<OutcomeCandidate[]> {
    return this.prisma.$queryRaw<OutcomeCandidate[]>`
      SELECT
        "id",
        "tenantId",
        "branchId",
        "createdAt",
        "decisionData"
      FROM "AiDecisionLog"
      WHERE "decisionType" = 'operational_briefing'
        AND "createdAt" <= ${newest}
        AND NOT (COALESCE("decisionData", '{}'::jsonb) ? 'outcome')
      ORDER BY "createdAt" ASC, "id" ASC
      LIMIT ${BATCH_CAP}
    `;
  }

  /**
   * Merge atômico tenant-scoped. O CAS impede dois runners de finalizarem a
   * mesma decisão e o jsonb_set preserva feedback ou metadados concorrentes.
   */
  private async writeOutcome(
    decision: Pick<OutcomeCandidate, 'id' | 'tenantId' | 'branchId'>,
    outcome: DecisionOutcome,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<boolean> {
    const serialized = JSON.stringify(outcome);
    const write = (
      client: Pick<PrismaService, '$queryRaw'> | Prisma.TransactionClient,
    ) => client.$queryRaw<Array<{ id: string }>>`
        UPDATE "AiDecisionLog"
        SET "decisionData" = jsonb_set(
          CASE
            WHEN jsonb_typeof("decisionData") = 'object' THEN "decisionData"
            ELSE '{}'::jsonb
          END,
          '{outcome}',
          ${serialized}::jsonb,
          true
        )
        WHERE "id" = ${decision.id}
          AND "tenantId" = ${decision.tenantId}
          AND "branchId" = ${decision.branchId}
          AND NOT (COALESCE("decisionData", '{}'::jsonb) ? 'outcome')
        RETURNING "id"
      `;
    const rows = execution
      ? await this.prisma.$transaction(async (tx) => {
          await execution.assertOwnedWithin(tx);
          execution.signal.throwIfAborted();
          return write(tx);
        })
      : await write(this.prisma);
    return rows.length === 1;
  }

  private storedDecisionData(value: Prisma.JsonValue | null) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as StoredDecisionData)
      : ({} as StoredDecisionData);
  }

  private logFailure(
    scope: 'enumeration' | 'decision',
    error: unknown,
    decisionId?: string,
  ): void {
    this.logger.error(
      JSON.stringify({
        event: 'ai_outcome_evaluation_failed',
        scope,
        ...(decisionId
          ? { decisionRef: opaqueOperationalRef(decisionId) }
          : {}),
        ...safeErrorDescriptor(error),
      }),
    );
  }
}

/** Resumo agregado dos desfechos observados — alimenta learning e eval. */
export interface ResolutionSummary {
  observed: number;
  resolved: number;
  rate: number | null;
  avgMinutes: number | null;
  byKind: Record<
    string,
    { observed: number; resolved: number; rate: number | null }
  >;
}

/** Agrega os `decisionData.outcome` de um lote de decisões (PURO). */
export function aggregateResolution(dataList: unknown[]): ResolutionSummary {
  let observed = 0;
  let resolved = 0;
  const minutes: number[] = [];
  const byKind = new Map<string, { observed: number; resolved: number }>();

  for (const raw of dataList) {
    const outcome = (raw as StoredDecisionData | null)?.outcome as
      DecisionOutcome | undefined;
    if (!outcome || !Array.isArray(outcome.perRef)) continue;
    for (const entry of outcome.perRef) {
      observed += 1;
      const bucket = byKind.get(entry.kind) ?? { observed: 0, resolved: 0 };
      bucket.observed += 1;
      if (entry.resolved) {
        resolved += 1;
        bucket.resolved += 1;
        if (typeof entry.minutes === 'number') minutes.push(entry.minutes);
      }
      byKind.set(entry.kind, bucket);
    }
  }

  const byKindOut: ResolutionSummary['byKind'] = {};
  for (const [kind, bucket] of byKind) {
    byKindOut[kind] = {
      ...bucket,
      rate:
        bucket.observed > 0
          ? Math.round((bucket.resolved / bucket.observed) * 100) / 100
          : null,
    };
  }

  return {
    observed,
    resolved,
    rate: observed > 0 ? Math.round((resolved / observed) * 100) / 100 : null,
    avgMinutes:
      minutes.length > 0
        ? Math.round(
            minutes.reduce((sum, value) => sum + value, 0) / minutes.length,
          )
        : null,
    byKind: byKindOut,
  };
}

/** Refs `deadline:<id>` citadas nas afirmações fundamentadas (kind deadline_breach). */
export function extractDeadlineRefs(
  data: StoredDecisionData,
): Array<{ ref: string; deadlineId: string }> {
  const seen = new Set<string>();
  const refs: Array<{ ref: string; deadlineId: string }> = [];
  const grounded = Array.isArray(data.grounded) ? data.grounded : [];
  for (const statement of grounded) {
    const evidenceRefs = Array.isArray(statement?.evidenceRefs)
      ? statement.evidenceRefs
      : [];
    for (const ref of evidenceRefs) {
      if (typeof ref !== 'string') continue;
      if (!ref.startsWith('deadline:') || seen.has(ref)) continue;
      seen.add(ref);
      refs.push({ ref, deadlineId: ref.slice('deadline:'.length) });
    }
  }
  return refs;
}

/** Refs `table:<id>` citadas nas afirmações fundamentadas, com o kind da evidência. */
export function extractTableRefs(
  data: StoredDecisionData,
): Array<{ ref: string; kind: string; tableId: string }> {
  const kindByRef = new Map<string, string>();
  const evidenceList = Array.isArray(data.evidence) ? data.evidence : [];
  for (const evidence of evidenceList) {
    if (evidence?.ref && evidence.kind)
      kindByRef.set(evidence.ref, evidence.kind);
  }

  const seen = new Set<string>();
  const refs: Array<{ ref: string; kind: string; tableId: string }> = [];
  const grounded = Array.isArray(data.grounded) ? data.grounded : [];
  for (const statement of grounded) {
    const evidenceRefs = Array.isArray(statement?.evidenceRefs)
      ? statement.evidenceRefs
      : [];
    for (const ref of evidenceRefs) {
      if (typeof ref !== 'string') continue;
      if (!ref.startsWith('table:') || seen.has(ref)) continue;
      seen.add(ref);
      refs.push({
        ref,
        kind: kindByRef.get(ref) ?? 'table_service',
        tableId: ref.slice('table:'.length),
      });
    }
  }
  return refs;
}
