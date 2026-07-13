import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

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

export interface OutcomeRefResult {
  ref: string;
  kind: string;
  tableId: string;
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
 */
export function evaluateDecisionOutcome(input: {
  decidedAt: Date;
  now: Date;
  refs: Array<{ ref: string; kind: string; tableId: string }>;
  statusChanges: StatusChangeSignal[];
  orders: OrderSignal[];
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

@Injectable()
export class OutcomeService {
  private readonly logger = new Logger(OutcomeService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Avalia as decisões maduras (10–45min) que ainda não têm desfecho. */
  async tick(now: Date = new Date()): Promise<number> {
    const oldest = new Date(now.getTime() - OUTCOME_MAX_AGE_MIN * 60_000);
    const newest = new Date(now.getTime() - OUTCOME_MIN_AGE_MIN * 60_000);

    const decisions = await this.prisma.aiDecisionLog.findMany({
      where: {
        decisionType: 'operational_briefing',
        createdAt: { gte: oldest, lte: newest },
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_CAP,
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        createdAt: true,
        decisionData: true,
      },
    });

    let written = 0;
    for (const decision of decisions) {
      const data = (decision.decisionData ?? {}) as StoredDecisionData;
      if (data.outcome !== undefined) continue; // idempotente

      const refs = extractTableRefs(data);
      if (refs.length === 0) {
        // Sem mesa citada: registra outcome vazio para não reprocessar.
        await this.writeOutcome(decision.id, data, {
          checkedAt: now.toISOString(),
          windowMin: OUTCOME_MAX_AGE_MIN,
          observed: 0,
          resolved: 0,
          resolvedRate: null,
          perRef: [],
        });
        written += 1;
        continue;
      }

      try {
        const tableIds = [...new Set(refs.map((entry) => entry.tableId))];
        const [statusChanges, orders] = await Promise.all([
          this.prisma.tableStatusHistory.findMany({
            where: {
              tenantId: decision.tenantId,
              branchId: decision.branchId,
              tableId: { in: tableIds },
              createdAt: { gt: decision.createdAt },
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
              createdAt: { gt: decision.createdAt },
              session: { tableId: { in: tableIds } },
            },
            select: {
              createdAt: true,
              session: { select: { tableId: true } },
            },
          }),
        ]);

        const outcome = evaluateDecisionOutcome({
          decidedAt: decision.createdAt,
          now,
          refs,
          statusChanges,
          orders: orders.map((order) => ({
            tableId: order.session?.tableId ?? '',
            createdAt: order.createdAt,
          })),
        });

        await this.writeOutcome(decision.id, data, outcome);
        written += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Outcome falhou decision=${decision.id}: ${message}`);
      }
    }

    return written;
  }

  private writeOutcome(
    decisionId: string,
    data: StoredDecisionData,
    outcome: DecisionOutcome,
  ) {
    return this.prisma.aiDecisionLog.update({
      where: { id: decisionId },
      data: {
        decisionData: { ...data, outcome } as unknown as Prisma.InputJsonValue,
      },
    });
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
      | DecisionOutcome
      | undefined;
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

/** Refs `table:<id>` citadas nas afirmações fundamentadas, com o kind da evidência. */
export function extractTableRefs(
  data: StoredDecisionData,
): Array<{ ref: string; kind: string; tableId: string }> {
  const kindByRef = new Map<string, string>();
  for (const evidence of data.evidence ?? []) {
    if (evidence?.ref && evidence.kind)
      kindByRef.set(evidence.ref, evidence.kind);
  }

  const seen = new Set<string>();
  const refs: Array<{ ref: string; kind: string; tableId: string }> = [];
  for (const statement of data.grounded ?? []) {
    for (const ref of statement.evidenceRefs ?? []) {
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
