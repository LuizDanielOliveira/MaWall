import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { PrismaService } from '../../database/prisma.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { PLAN_TTL_SEC } from '../routing/run-planner';
import { SINAPSE_ARRIVAL_DECISION_TYPE } from './arrival-plan-application';
import {
  evaluateOutcome,
  OUTCOME_BATCH_CAP,
  OUTCOME_CANDIDATE_MAX_AGE_MS,
  OUTCOME_LATE_FACT_WINDOW_MS,
  OUTCOME_MIN_AGE_MS,
  outcomeMirror,
  predictionOf,
  summarizeOutcomes,
  type OutcomeEvaluation,
  type OutcomeRunFacts,
  type OutcomeStopFacts,
  type OutcomeSummary,
} from './arrival-outcome';

/**
 * O AVALIADOR DO RESULTADO DA SUGESTAO DE SAIDA (Entregas V3 8.8, V3-AI10).
 *
 * Roda como o quarto subciclo do `OutcomeEvaluationRunner`, sob o job
 * `SinapseOutcomeEvaluate` (lease e cadencia de 5 min que ja existem): nao
 * depende de ninguem abrir tela.
 *
 * CANDIDATAS (lote de 200): decisoes `sinapse.arrival.run_plan` de 2 min a
 * 48 h atras em que o operador respondeu, que viraram corrida
 * (`planDecisionId`) ou que estavam EM VIGOR numa saida (a ultima decisao da
 * filial antes do despacho, dentro da validade do plano — o contrafactual do
 * OBSERVE). E as linhas ja escritas: abertas, ou FINAL ha menos de 7 dias
 * (fato atrasado).
 *
 * FATOS so de `DeliveryOrder`, `DeliveryRun` e `KitchenTicket`, com tenant e
 * filial literais e sem importar o modulo de entregas. O nucleo puro
 * (`arrival-outcome.ts`) decide o que cada fato vale.
 *
 * IDEMPOTENTE. O digest e so dos fatos: fatos iguais nao escrevem. Mudou, a
 * linha sobe de revisao por CAS (`revision` + `factsDigest` lidos); dois
 * avaliadores ao mesmo tempo escrevem uma vez (a unica por decisao segura a
 * criacao, o CAS segura a revisao). Ao ficar FINAL, um resumo compacto vai
 * para `outcome` no registro da decisao, sob a mesma trava consultiva da
 * filial que a resposta a sugestao e a aplicacao do plano usam — nenhuma
 * escrita do registro apaga outra.
 *
 * O LADO DE LEITURA (`summary`) devolve so agregados, sem linha nenhuma, e sem
 * afirmar economia ou causa.
 */

/** A mesma trava consultiva da resposta a sugestao e da aplicacao do plano. */
const DECISION_LOCK = 'sinapse-arrival-decision-action-v1';
/** O resumo le no maximo isto; passou, diz que cortou. */
const SUMMARY_ROW_CAP = 5_000;
const SUMMARY_DEFAULT_DAYS = 7;
const SUMMARY_MAX_DAYS = 31;
const DAY_MS = 24 * 60 * 60_000;

export interface ArrivalOutcomeCandidate {
  id: string;
  tenantId: string;
  branchId: string;
  createdAt: Date;
  decisionData: Prisma.JsonValue | null;
}

export interface ArrivalOutcomeCycleResult {
  scanned: number;
  written: number;
  finalized: number;
  unchanged: number;
  skipped: number;
  failed: number;
}

export type ArrivalOutcomeWrite =
  'created' | 'revised' | 'unchanged' | 'skipped';

const STOP_FACTS_SELECT = {
  id: true,
  orderId: true,
  status: true,
  courierId: true,
  runId: true,
  dispatchedAt: true,
  arrivedAt: true,
  deliveredAt: true,
  courierReportedDeliveredAt: true,
  settledAt: true,
  cancelledAt: true,
} satisfies Prisma.DeliveryOrderSelect;

const RUN_FACTS_SELECT = {
  id: true,
  courierId: true,
  dispatchedAt: true,
  planDecisionId: true,
  returnedAt: true,
  courierReportedReturnAt: true,
  returnSource: true,
} satisfies Prisma.DeliveryRunSelect;

@Injectable()
export class ArrivalOutcomeService {
  private readonly logger = new Logger(ArrivalOutcomeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async evaluatePending(
    now: Date = new Date(),
    options: { execution?: BackgroundJobLeaseExecutionContext } = {},
  ): Promise<ArrivalOutcomeCycleResult> {
    options.execution?.signal.throwIfAborted();
    const result: ArrivalOutcomeCycleResult = {
      scanned: 0,
      written: 0,
      finalized: 0,
      unchanged: 0,
      skipped: 0,
      failed: 0,
    };
    let candidates: ArrivalOutcomeCandidate[];
    try {
      candidates = await this.candidates(now);
    } catch (error) {
      this.logFailure('enumeration', error);
      result.failed += 1;
      return result;
    }
    result.scanned = candidates.length;
    for (const candidate of candidates) {
      options.execution?.signal.throwIfAborted();
      try {
        const outcome = await this.evaluateDecision(
          candidate,
          now,
          options.execution,
        );
        if (outcome.write === 'created' || outcome.write === 'revised') {
          result.written += 1;
          if (outcome.finalizedNow) result.finalized += 1;
        } else if (outcome.write === 'unchanged') {
          result.unchanged += 1;
        } else {
          result.skipped += 1;
        }
      } catch (error) {
        options.execution?.signal.throwIfAborted();
        result.failed += 1;
        this.logFailure('decision', error);
      }
    }
    return result;
  }

  /**
   * As candidatas de TODAS as filiais (o job roda em escopo de sistema).
   * Decisao nova so entra no escopo do projeto (respondida, aplicada ou em
   * vigor numa saida); linha ja escrita volta enquanto aberta ou ate 7 dias
   * depois de FINAL. As mais antigas de avaliar primeiro: nenhuma fome.
   */
  async candidates(now: Date): Promise<ArrivalOutcomeCandidate[]> {
    const newest = new Date(now.getTime() - OUTCOME_MIN_AGE_MS);
    const oldest = new Date(now.getTime() - OUTCOME_CANDIDATE_MAX_AGE_MS);
    const lateFloor = new Date(now.getTime() - OUTCOME_LATE_FACT_WINDOW_MS);
    return this.prisma.$queryRaw<ArrivalOutcomeCandidate[]>`
      SELECT d."id", d."tenantId", d."branchId", d."createdAt", d."decisionData"
      FROM "AiDecisionLog" d
      LEFT JOIN "SinapseArrivalOutcome" o
        ON o."decisionId" = d."id"
       AND o."tenantId" = d."tenantId"
       AND o."branchId" = d."branchId"
      WHERE d."decisionType" = ${SINAPSE_ARRIVAL_DECISION_TYPE}
        AND d."createdAt" <= ${newest}
        AND (
          (
            o."id" IS NOT NULL
            AND (o."status" = 'OPEN' OR o."finalizedAt" > ${lateFloor})
          )
          OR (
            o."id" IS NULL
            AND d."createdAt" > ${oldest}
            AND (
              d."decisionData"->>'operatorAction' IS NOT NULL
              OR EXISTS (
                SELECT 1 FROM "DeliveryRun" r
                WHERE r."tenantId" = d."tenantId"
                  AND r."branchId" = d."branchId"
                  AND r."planDecisionId" = d."id"
              )
              OR EXISTS (
                SELECT 1 FROM "DeliveryRun" r
                WHERE r."tenantId" = d."tenantId"
                  AND r."branchId" = d."branchId"
                  AND r."dispatchedAt" >= d."createdAt"
                  AND r."dispatchedAt" < d."createdAt" + make_interval(secs => ${PLAN_TTL_SEC})
                  AND NOT EXISTS (
                    SELECT 1 FROM "AiDecisionLog" n
                    WHERE n."tenantId" = d."tenantId"
                      AND n."branchId" = d."branchId"
                      AND n."decisionType" = d."decisionType"
                      AND n."createdAt" > d."createdAt"
                      AND n."createdAt" <= r."dispatchedAt"
                  )
              )
            )
          )
        )
      ORDER BY o."evaluatedAt" ASC NULLS FIRST, d."createdAt" ASC, d."id" ASC
      LIMIT ${OUTCOME_BATCH_CAP}
    `;
  }

  /**
   * UMA decisao: previsao, fatos, avaliacao e a escrita (ou nada). Todas as
   * leituras com tenant e filial literais da propria decisao.
   */
  async evaluateDecision(
    candidate: ArrivalOutcomeCandidate,
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{
    write: ArrivalOutcomeWrite;
    finalizedNow: boolean;
    evaluation: OutcomeEvaluation | null;
  }> {
    const { tenantId, branchId } = candidate;
    const skipped = {
      write: 'skipped' as const,
      finalizedNow: false,
      evaluation: null,
    };
    const prediction = predictionOf(
      candidate.id,
      candidate.createdAt,
      candidate.decisionData,
    );
    if (!prediction) return skipped;

    const [existing, applied] = await Promise.all([
      this.prisma.sinapseArrivalOutcome.findFirst({
        where: { tenantId, branchId, decisionId: candidate.id },
        select: {
          id: true,
          revision: true,
          factsDigest: true,
          status: true,
          finalizedAt: true,
        },
      }),
      this.prisma.deliveryRun.findFirst({
        where: { tenantId, branchId, planDecisionId: candidate.id },
        select: { id: true },
      }),
    ]);
    if (
      !existing &&
      !(await this.inScope(candidate, prediction.operatorAction, applied))
    ) {
      return skipped;
    }

    const facts = await this.stopFacts(tenantId, branchId, prediction.stopIds);
    const runIds = [
      ...new Set(
        [...facts.map((stop) => stop.runId), applied?.id ?? null].filter(
          (id): id is string => typeof id === 'string',
        ),
      ),
    ];
    const runs = await this.runFacts(tenantId, branchId, runIds);
    const evaluation = evaluateOutcome({
      prediction,
      stops: facts,
      runs,
      appliedRunId: applied?.id ?? null,
      now,
    });
    if (existing && existing.factsDigest === evaluation.factsDigest) {
      return { write: 'unchanged', finalizedNow: false, evaluation };
    }
    const write = await this.persist(
      candidate,
      evaluation,
      existing,
      now,
      execution,
    );
    return {
      write,
      finalizedNow:
        write !== 'unchanged' &&
        evaluation.status === 'FINAL' &&
        existing?.status !== 'FINAL',
      evaluation,
    };
  }

  /**
   * O ESCOPO de uma decisao sem linha: respondida, aplicada, ou em vigor numa
   * saida da filial (a ultima decisao antes do despacho, dentro da validade).
   */
  private async inScope(
    candidate: ArrivalOutcomeCandidate,
    operatorAction: string | null,
    applied: { id: string } | null,
  ): Promise<boolean> {
    if (operatorAction || applied) return true;
    const { tenantId, branchId } = candidate;
    const runs = await this.prisma.deliveryRun.findMany({
      where: {
        tenantId,
        branchId,
        dispatchedAt: {
          gte: candidate.createdAt,
          lt: new Date(candidate.createdAt.getTime() + PLAN_TTL_SEC * 1000),
        },
      },
      select: { dispatchedAt: true },
      orderBy: { dispatchedAt: 'asc' },
      take: 1,
    });
    if (runs.length === 0) return false;
    const newer = await this.prisma.aiDecisionLog.findFirst({
      where: {
        tenantId,
        branchId,
        decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
        createdAt: { gt: candidate.createdAt, lte: runs[0].dispatchedAt },
      },
      select: { id: true },
    });
    return newer === null;
  }

  private async stopFacts(
    tenantId: string,
    branchId: string,
    stopIds: readonly string[],
  ): Promise<OutcomeStopFacts[]> {
    const rows = await this.prisma.deliveryOrder.findMany({
      where: { tenantId, branchId, id: { in: [...stopIds] } },
      select: STOP_FACTS_SELECT,
    });
    const orderIds = [
      ...new Set(
        rows
          .map((row) => row.orderId)
          .filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const tickets =
      orderIds.length === 0
        ? []
        : await this.prisma.kitchenTicket.findMany({
            where: {
              tenantId,
              branchId,
              orderId: { in: orderIds },
              status: { not: 'CANCELLED' },
            },
            select: { orderId: true, readyAt: true },
          });
    // PRONTO OBSERVADO: a maior `readyAt` das comandas do pedido, so quando
    // TODAS tem hora. A `deliveredAt` da comanda e a entrega fisica (inc. 2),
    // nao a prontidao: nunca entra aqui.
    const readyByOrder = new Map<string, Date | null>();
    for (const ticket of tickets) {
      const current = readyByOrder.get(ticket.orderId);
      if (current === null) continue;
      if (!ticket.readyAt) {
        readyByOrder.set(ticket.orderId, null);
        continue;
      }
      readyByOrder.set(
        ticket.orderId,
        current && current.getTime() > ticket.readyAt.getTime()
          ? current
          : ticket.readyAt,
      );
    }
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      courierId: row.courierId,
      runId: row.runId,
      dispatchedAt: row.dispatchedAt,
      arrivedAt: row.arrivedAt,
      deliveredAt: row.deliveredAt,
      courierReportedDeliveredAt: row.courierReportedDeliveredAt,
      settledAt: row.settledAt,
      cancelledAt: row.cancelledAt,
      readyAt: row.orderId ? (readyByOrder.get(row.orderId) ?? null) : null,
    }));
  }

  private async runFacts(
    tenantId: string,
    branchId: string,
    runIds: readonly string[],
  ): Promise<OutcomeRunFacts[]> {
    if (runIds.length === 0) return [];
    const [runs, members] = await Promise.all([
      this.prisma.deliveryRun.findMany({
        where: { tenantId, branchId, id: { in: [...runIds] } },
        select: RUN_FACTS_SELECT,
      }),
      this.prisma.deliveryOrder.findMany({
        where: { tenantId, branchId, runId: { in: [...runIds] } },
        select: { id: true, runId: true },
        orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return runs.map((run) => ({
      id: run.id,
      courierId: run.courierId,
      dispatchedAt: run.dispatchedAt,
      planDecisionId: run.planDecisionId,
      returnedAt: run.returnedAt,
      courierReportedReturnAt: run.courierReportedReturnAt,
      returnSource: run.returnSource,
      stopIds: members
        .filter((member) => member.runId === run.id)
        .map((member) => member.id),
    }));
  }

  /**
   * A ESCRITA. Criar: a unica por decisao decide entre dois avaliadores.
   * Revisar: CAS pela revisao e pelo digest lidos. FINAL: o espelho no
   * registro da decisao, na mesma transacao, sob a trava da filial.
   */
  private async persist(
    candidate: ArrivalOutcomeCandidate,
    evaluation: OutcomeEvaluation,
    existing: {
      id: string;
      revision: number;
      factsDigest: string;
      status: string;
      finalizedAt: Date | null;
    } | null,
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<ArrivalOutcomeWrite> {
    const { tenantId, branchId } = candidate;
    const final = evaluation.status === 'FINAL';
    const finalizedAt = final ? (existing?.finalizedAt ?? now) : null;
    const data = {
      runId: evaluation.runId,
      followed: evaluation.followed,
      status: evaluation.status,
      finalReason: evaluation.finalReason,
      factsDigest: evaluation.factsDigest,
      stops: evaluation.stops as unknown as Prisma.InputJsonValue,
      run: evaluation.run as unknown as Prisma.InputJsonValue,
      metrics: evaluation.metrics as unknown as Prisma.InputJsonValue,
      evaluatedAt: now,
      finalizedAt,
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (execution) {
          await execution.assertOwnedWithin(tx);
          execution.signal.throwIfAborted();
        }
        const lockIdentity = JSON.stringify([
          DECISION_LOCK,
          tenantId,
          branchId,
        ]);
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );
        let revision: number;
        if (!existing) {
          await tx.sinapseArrivalOutcome.create({
            data: {
              tenantId,
              branchId,
              decisionId: candidate.id,
              decidedAt: candidate.createdAt,
              revision: 1,
              ...data,
            },
          });
          revision = 1;
        } else {
          const updated = await tx.sinapseArrivalOutcome.updateMany({
            where: {
              id: existing.id,
              tenantId,
              branchId,
              revision: existing.revision,
              factsDigest: existing.factsDigest,
            },
            data: { ...data, revision: { increment: 1 } },
          });
          // Outro avaliador revisou primeiro: a proxima volta le a nova.
          if (updated.count !== 1) return 'unchanged' as const;
          revision = existing.revision + 1;
        }
        if (final) {
          await this.mirror(tx, candidate, evaluation, revision, now);
        }
        return existing ? ('revised' as const) : ('created' as const);
      });
    } catch (error) {
      // A unica por decisao: outro avaliador criou a linha agora. Nada a
      // escrever nesta volta.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 'unchanged';
      }
      throw error;
    }
  }

  /**
   * O ESPELHO NO REGISTRO DA DECISAO: `outcome` com a revisao que o gerou.
   * Le e escreve sob a trava da filial (as outras escritas do registro — a
   * resposta a sugestao e a aplicacao — pegam a mesma).
   */
  private async mirror(
    tx: Prisma.TransactionClient,
    candidate: ArrivalOutcomeCandidate,
    evaluation: OutcomeEvaluation,
    revision: number,
    now: Date,
  ) {
    const { tenantId, branchId } = candidate;
    const row = await tx.aiDecisionLog.findFirst({
      where: { id: candidate.id, tenantId, branchId },
      select: { decisionData: true },
    });
    const data = row?.decisionData;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    await tx.aiDecisionLog.updateMany({
      where: { id: candidate.id, tenantId, branchId },
      data: {
        decisionData: {
          ...data,
          outcome: outcomeMirror(evaluation, revision, now),
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * O RESUMO DA FILIAL: agregados das linhas cuja decisao caiu na janela
   * (padrao: 7 dias ate agora; no maximo 31). Nenhuma linha sai daqui.
   */
  async summary(
    tenantId: string,
    branchId: string,
    range: { from?: string; to?: string },
    now: Date = new Date(),
  ): Promise<
    OutcomeSummary & { from: string; to: string; truncated: boolean }
  > {
    const to = parseInstant(range.to, 'to') ?? now;
    const from =
      parseInstant(range.from, 'from') ??
      new Date(to.getTime() - SUMMARY_DEFAULT_DAYS * DAY_MS);
    if (from.getTime() >= to.getTime()) {
      throw new BadRequestException({
        code: 'SINAPSE_OUTCOME_RANGE_INVALID',
        message: 'O inicio da janela precisa ser antes do fim.',
      });
    }
    if (to.getTime() - from.getTime() > SUMMARY_MAX_DAYS * DAY_MS) {
      throw new BadRequestException({
        code: 'SINAPSE_OUTCOME_RANGE_TOO_WIDE',
        message: `A janela do resumo vai ate ${SUMMARY_MAX_DAYS} dias.`,
      });
    }
    const rows = await this.prisma.sinapseArrivalOutcome.findMany({
      where: { tenantId, branchId, decidedAt: { gte: from, lt: to } },
      select: { followed: true, status: true, stops: true, metrics: true },
      orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }],
      take: SUMMARY_ROW_CAP + 1,
    });
    const truncated = rows.length > SUMMARY_ROW_CAP;
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      truncated,
      ...summarizeOutcomes(truncated ? rows.slice(0, SUMMARY_ROW_CAP) : rows),
    };
  }

  private logFailure(stage: 'enumeration' | 'decision', error: unknown) {
    this.logger.error(
      JSON.stringify({
        event: 'sinapse_arrival_outcome_failed',
        stage,
        ...safeErrorDescriptor(error),
      }),
    );
  }
}

function parseInstant(value: string | undefined, field: string): Date | null {
  if (value === undefined || value === '') return null;
  const parsed = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(parsed)) {
    throw new BadRequestException({
      code: 'SINAPSE_OUTCOME_RANGE_INVALID',
      message: `\`${field}\` precisa ser uma data ISO (ex.: 2026-09-28T00:00:00Z).`,
    });
  }
  return new Date(parsed);
}
