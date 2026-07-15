import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { ImpactMetricKey, ImpactMetricObservation } from './impact.types';
import type { ImpactWindow } from './impact-window';

export type ImpactObservationPairs = Record<
  ImpactMetricKey,
  { current: ImpactMetricObservation; baseline: ImpactMetricObservation | null }
>;

interface AggregateInput {
  tenantId: string;
  branchId: string;
  current: ImpactWindow;
  baseline: ImpactWindow;
  currentEndAt: Date;
  baselineEndAt: Date;
}

interface AggregateRow {
  period: 'current' | 'baseline';
  deadlineTotal: unknown;
  deadlineBreached: unknown;
  sessionTotal: unknown;
  sessionMinutes: unknown;
  sessionP50: unknown;
  sessionP95: unknown;
  activeIngredients: unknown;
  stockoutIngredients: unknown;
  stockoutBreakdown: unknown;
  orderTotal: unknown;
  orderCancelled: unknown;
  cancellationReasons: unknown;
  cancellationBreakdown: unknown;
  registerTotal: unknown;
  reconciledRegisters: unknown;
  expectedCashCents: unknown;
  absoluteDivergenceCents: unknown;
  signedDivergenceCents: unknown;
  deliveryTotal: unknown;
  deliveryPromised: unknown;
  deliveryLate: unknown;
  deliveryFrozenPromises: unknown;
  deliveryP50: unknown;
  deliveryP95: unknown;
  exposureTotal: unknown;
  exposureExposed: unknown;
  exposureDecided: unknown;
  exposureAccepted: unknown;
  feedbackDecided: unknown;
  feedbackAccepted: unknown;
  decisionTotal: unknown;
  outcomeDecisionTotal: unknown;
  decisionKinds: unknown;
  averageTicketCents: unknown;
  aiCostCents: unknown;
}

interface DecisionKindAggregate {
  kind: string;
  observed: number;
  resolved: number;
  realizedMinutes: number;
}

/**
 * Executes one bounded-result PostgreSQL statement. Database-side aggregates
 * keep request memory constant even when a 93-day window contains millions of
 * source rows; only two summary rows and at most twenty stockout labels cross
 * the process boundary.
 */
@Injectable()
export class ImpactAggregationService {
  constructor(private readonly prisma: PrismaService) {}

  async observe(input: AggregateInput): Promise<ImpactObservationPairs> {
    const statement = Prisma.sql`
      WITH periods("period", "startAt", "endAt") AS (
        VALUES
          ('current'::text, ${input.current.startAt}::timestamp(3), ${input.currentEndAt}::timestamp(3)),
          ('baseline'::text, ${input.baseline.startAt}::timestamp(3), ${input.baselineEndAt}::timestamp(3))
      ),
      deadline AS (
        SELECT p."period",
          COUNT(d."id")::int AS total,
          COUNT(d."id") FILTER (WHERE d."breachedAt" IS NOT NULL)::int AS breached
        FROM periods p
        LEFT JOIN "OperationalDeadline" d ON
          d."tenantId" = ${input.tenantId}
          AND d."branchId" = ${input.branchId}
          AND d."streamType" = 'OrderItem'
          AND d."expectedAt" >= p."startAt" AND d."expectedAt" < p."endAt"
        GROUP BY p."period"
      ),
      sessions AS (
        SELECT p."period",
          COUNT(s."id")::int AS total,
          COALESCE(SUM(GREATEST(0, EXTRACT(EPOCH FROM (s."closedAt" - s."openedAt")) / 60.0)), 0)::float8 AS minutes,
          percentile_disc(0.5) WITHIN GROUP (ORDER BY GREATEST(0, EXTRACT(EPOCH FROM (s."closedAt" - s."openedAt")) / 60.0)) FILTER (WHERE s."id" IS NOT NULL)::float8 AS p50,
          percentile_disc(0.95) WITHIN GROUP (ORDER BY GREATEST(0, EXTRACT(EPOCH FROM (s."closedAt" - s."openedAt")) / 60.0)) FILTER (WHERE s."id" IS NOT NULL)::float8 AS p95
        FROM periods p
        LEFT JOIN "TableSession" s ON
          s."tenantId" = ${input.tenantId} AND s."branchId" = ${input.branchId}
          AND s."closedAt" >= p."startAt" AND s."closedAt" < p."endAt"
        GROUP BY p."period"
      ),
      stock AS (
        SELECT
          COUNT(i."id")::int AS active,
          COUNT(i."id") FILTER (WHERE i."currentStock" <= 0)::int AS stockouts
        FROM "Ingredient" i
        WHERE i."tenantId" = ${input.tenantId} AND i."branchId" = ${input.branchId} AND i."isActive" = true
      ),
      stock_breakdown AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object('key', x."name", 'label', x."name", 'value', x."currentStock") ORDER BY x."name"), '[]'::jsonb) AS items
        FROM (
          SELECT i."name", i."currentStock"::float8 AS "currentStock"
          FROM "Ingredient" i
          WHERE i."tenantId" = ${input.tenantId} AND i."branchId" = ${input.branchId}
            AND i."isActive" = true AND i."currentStock" <= 0
          ORDER BY i."name"
          LIMIT 20
        ) x
      ),
      orders AS (
        SELECT p."period",
          COUNT(o."id")::int AS total,
          COUNT(o."id") FILTER (WHERE o."status" = 'CANCELLED')::int AS cancelled,
          COUNT(o."id") FILTER (WHERE o."status" = 'CANCELLED' AND NULLIF(BTRIM(o."cancelReason"), '') IS NOT NULL)::int AS reasons
        FROM periods p
        LEFT JOIN "Order" o ON
          o."tenantId" = ${input.tenantId} AND o."branchId" = ${input.branchId}
          AND o."sentAt" >= p."startAt" AND o."sentAt" < p."endAt"
        GROUP BY p."period"
      ),
      order_channels AS (
        SELECT p."period", o."channel"::text AS channel, COUNT(*)::int AS total
        FROM periods p
        JOIN "Order" o ON
          o."tenantId" = ${input.tenantId} AND o."branchId" = ${input.branchId}
          AND o."sentAt" >= p."startAt" AND o."sentAt" < p."endAt"
          AND o."status" = 'CANCELLED'
        GROUP BY p."period", o."channel"
      ),
      order_breakdown AS (
        SELECT "period", jsonb_agg(jsonb_build_object('key', channel, 'label', channel, 'value', total) ORDER BY channel) AS items
        FROM order_channels GROUP BY "period"
      ),
      registers AS (
        SELECT p."period",
          COUNT(r."id")::int AS total,
          COUNT(r."id") FILTER (WHERE r."expectedCashCents" IS NOT NULL AND r."differenceCents" IS NOT NULL)::int AS reconciled,
          COALESCE(SUM(ABS(r."expectedCashCents")) FILTER (WHERE r."expectedCashCents" IS NOT NULL AND r."differenceCents" IS NOT NULL), 0)::float8 AS expected,
          COALESCE(SUM(ABS(r."differenceCents")) FILTER (WHERE r."expectedCashCents" IS NOT NULL AND r."differenceCents" IS NOT NULL), 0)::float8 AS absolute_difference,
          COALESCE(SUM(r."differenceCents") FILTER (WHERE r."expectedCashCents" IS NOT NULL AND r."differenceCents" IS NOT NULL), 0)::float8 AS signed_difference
        FROM periods p
        LEFT JOIN "CashRegister" r ON
          r."tenantId" = ${input.tenantId} AND r."branchId" = ${input.branchId}
          AND r."closedAt" >= p."startAt" AND r."closedAt" < p."endAt"
        GROUP BY p."period"
      ),
      delivery_base AS (
        SELECT p."period", d."id", d."deliveredAt", d."promisedDeadlineAt",
          COALESCE(d."promisedDeadlineAt", d."dispatchedAt" + d."etaMinutes" * INTERVAL '1 minute') AS promise
        FROM periods p
        JOIN "DeliveryOrder" d ON
          d."tenantId" = ${input.tenantId} AND d."branchId" = ${input.branchId}
          AND d."deliveredAt" >= p."startAt" AND d."deliveredAt" < p."endAt"
      ),
      deliveries AS (
        SELECT p."period",
          COUNT(d."id")::int AS total,
          COUNT(d."id") FILTER (WHERE d.promise IS NOT NULL)::int AS promised,
          COUNT(d."id") FILTER (WHERE d.promise IS NOT NULL AND d."deliveredAt" > d.promise)::int AS late,
          COUNT(d."id") FILTER (WHERE d.promise IS NOT NULL AND d."promisedDeadlineAt" IS NOT NULL)::int AS frozen,
          percentile_disc(0.5) WITHIN GROUP (ORDER BY GREATEST(0, EXTRACT(EPOCH FROM (d."deliveredAt" - d.promise)) / 60.0)) FILTER (WHERE d.promise IS NOT NULL)::float8 AS p50,
          percentile_disc(0.95) WITHIN GROUP (ORDER BY GREATEST(0, EXTRACT(EPOCH FROM (d."deliveredAt" - d.promise)) / 60.0)) FILTER (WHERE d.promise IS NOT NULL)::float8 AS p95
        FROM periods p LEFT JOIN delivery_base d ON d."period" = p."period"
        GROUP BY p."period"
      ),
      exposures AS (
        SELECT p."period",
          COUNT(e."id")::int AS total,
          COUNT(e."id") FILTER (WHERE e."exposed" = true)::int AS exposed,
          COUNT(e."id") FILTER (WHERE e."exposed" = true AND e."accepted" IS NOT NULL)::int AS decided,
          COUNT(e."id") FILTER (WHERE e."exposed" = true AND e."accepted" = true)::int AS accepted
        FROM periods p
        LEFT JOIN "AiInterventionExposure" e ON
          e."tenantId" = ${input.tenantId} AND e."branchId" = ${input.branchId}
          AND e."eligible" = true
          AND e."eligibleAt" >= p."startAt" AND e."eligibleAt" < p."endAt"
        GROUP BY p."period"
      ),
      feedback AS (
        SELECT p."period",
          COUNT(f."id") FILTER (WHERE f."verdict" IN ('ACCEPTED', 'REJECTED'))::int AS decided,
          COUNT(f."id") FILTER (WHERE f."verdict" = 'ACCEPTED')::int AS accepted
        FROM periods p
        LEFT JOIN "AiFeedback" f ON
          f."tenantId" = ${input.tenantId} AND f."branchId" = ${input.branchId}
          AND f."createdAt" >= p."startAt" AND f."createdAt" < p."endAt"
        GROUP BY p."period"
      ),
      bills AS (
        SELECT p."period", AVG(b."totalCents")::float8 AS average_ticket
        FROM periods p
        LEFT JOIN "Bill" b ON
          b."tenantId" = ${input.tenantId} AND b."branchId" = ${input.branchId}
          AND b."closedAt" >= p."startAt" AND b."closedAt" < p."endAt"
        GROUP BY p."period"
      ),
      prompts AS (
        SELECT p."period", COALESCE(SUM(l."costCents"), 0)::float8 AS cost
        FROM periods p
        LEFT JOIN "AiPromptLog" l ON
          l."tenantId" = ${input.tenantId} AND l."branchId" = ${input.branchId}
          AND l."createdAt" >= p."startAt" AND l."createdAt" < p."endAt"
        GROUP BY p."period"
      ),
      decisions AS (
        SELECT p."period", COUNT(d."id")::int AS total
        FROM periods p
        LEFT JOIN "AiDecisionLog" d ON
          d."tenantId" = ${input.tenantId} AND d."branchId" = ${input.branchId}
          AND d."decisionType" = 'operational_briefing'
          AND d."createdAt" >= p."startAt" AND d."createdAt" < p."endAt"
        GROUP BY p."period"
      ),
      decision_refs AS (
        SELECT p."period", d."id" AS decision_id,
          COALESCE(NULLIF(ref.value->>'kind', ''), 'other') AS kind,
          (ref.value->>'resolved') = 'true' AS resolved
        FROM periods p
        JOIN "AiDecisionLog" d ON
          d."tenantId" = ${input.tenantId} AND d."branchId" = ${input.branchId}
          AND d."decisionType" = 'operational_briefing'
          AND d."createdAt" >= p."startAt" AND d."createdAt" < p."endAt"
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE
            WHEN jsonb_typeof(d."decisionData"->'outcome'->'perRef') = 'array'
              THEN d."decisionData"->'outcome'->'perRef'
            ELSE '[]'::jsonb
          END
        ) ref(value)
      ),
      decision_summary AS (
        SELECT p."period", COUNT(DISTINCT r.decision_id)::int AS outcome_decisions
        FROM periods p LEFT JOIN decision_refs r ON r."period" = p."period"
        GROUP BY p."period"
      ),
      decision_kinds AS (
        SELECT "period", kind,
          COUNT(*)::int AS observed,
          COUNT(*) FILTER (WHERE resolved)::int AS resolved,
          COALESCE(SUM(CASE WHEN resolved THEN
            CASE kind
              WHEN 'table_service' THEN 8 WHEN 'table_payment' THEN 12 WHEN 'table_dirty' THEN 10
              WHEN 'deadline_breach' THEN 6 WHEN 'ranking' THEN 5 WHEN 'rank' THEN 5
              WHEN 'forecast' THEN 5 WHEN 'pattern' THEN 5 WHEN 'stock' THEN 15 ELSE 0
            END ELSE 0 END), 0)::int AS realized_minutes
        FROM decision_refs
        WHERE kind IN ('table_service', 'table_payment', 'table_dirty', 'deadline_breach', 'ranking', 'rank', 'forecast', 'pattern', 'stock')
        GROUP BY "period", kind
      ),
      decision_breakdown AS (
        SELECT "period", jsonb_agg(jsonb_build_object(
          'kind', kind, 'observed', observed, 'resolved', resolved, 'realizedMinutes', realized_minutes
        ) ORDER BY realized_minutes DESC, kind) AS items
        FROM decision_kinds GROUP BY "period"
      )
      SELECT p."period",
        dl.total AS "deadlineTotal", dl.breached AS "deadlineBreached",
        s.total AS "sessionTotal", s.minutes AS "sessionMinutes", s.p50 AS "sessionP50", s.p95 AS "sessionP95",
        st.active AS "activeIngredients", st.stockouts AS "stockoutIngredients", sb.items AS "stockoutBreakdown",
        o.total AS "orderTotal", o.cancelled AS "orderCancelled", o.reasons AS "cancellationReasons", COALESCE(ob.items, '[]'::jsonb) AS "cancellationBreakdown",
        r.total AS "registerTotal", r.reconciled AS "reconciledRegisters", r.expected AS "expectedCashCents",
        r.absolute_difference AS "absoluteDivergenceCents", r.signed_difference AS "signedDivergenceCents",
        dv.total AS "deliveryTotal", dv.promised AS "deliveryPromised", dv.late AS "deliveryLate",
        dv.frozen AS "deliveryFrozenPromises", dv.p50 AS "deliveryP50", dv.p95 AS "deliveryP95",
        e.total AS "exposureTotal", e.exposed AS "exposureExposed", e.decided AS "exposureDecided", e.accepted AS "exposureAccepted",
        f.decided AS "feedbackDecided", f.accepted AS "feedbackAccepted",
        dc.total AS "decisionTotal", ds.outcome_decisions AS "outcomeDecisionTotal", COALESCE(db.items, '[]'::jsonb) AS "decisionKinds",
        b.average_ticket AS "averageTicketCents", pr.cost AS "aiCostCents"
      FROM periods p
      JOIN deadline dl ON dl."period" = p."period"
      JOIN sessions s ON s."period" = p."period"
      CROSS JOIN stock st CROSS JOIN stock_breakdown sb
      JOIN orders o ON o."period" = p."period" LEFT JOIN order_breakdown ob ON ob."period" = p."period"
      JOIN registers r ON r."period" = p."period"
      JOIN deliveries dv ON dv."period" = p."period"
      JOIN exposures e ON e."period" = p."period"
      JOIN feedback f ON f."period" = p."period"
      JOIN decisions dc ON dc."period" = p."period" JOIN decision_summary ds ON ds."period" = p."period"
      LEFT JOIN decision_breakdown db ON db."period" = p."period"
      JOIN bills b ON b."period" = p."period" JOIN prompts pr ON pr."period" = p."period"
      ORDER BY CASE p."period" WHEN 'current' THEN 0 ELSE 1 END
    `;
    const rows = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw(
          Prisma.sql`SET LOCAL statement_timeout = '8000ms'`,
        );
        return tx.$queryRaw<AggregateRow[]>(statement);
      },
      { maxWait: 2_000, timeout: 10_000 },
    );

    const current = rows.find((row) => row.period === 'current');
    const baseline = rows.find((row) => row.period === 'baseline');
    if (!current || !baseline) {
      throw new Error(
        'A agregação do Cockpit de Impacto não retornou as duas janelas.',
      );
    }
    const currentObservations = observationsFromRow(
      current,
      input.current.days,
    );
    const baselineObservations = observationsFromRow(
      baseline,
      input.baseline.days,
    );
    return {
      production_delay_rate: pair(
        currentObservations.productionDelay,
        baselineObservations.productionDelay,
      ),
      table_turnover_minutes: pair(
        currentObservations.tableTurnover,
        baselineObservations.tableTurnover,
      ),
      stockout_now: pair(currentObservations.stockout, null),
      cancellation_rate: pair(
        currentObservations.cancellation,
        baselineObservations.cancellation,
      ),
      cash_divergence_rate: pair(
        currentObservations.cashDivergence,
        baselineObservations.cashDivergence,
      ),
      delivery_delay_rate: pair(
        currentObservations.deliveryDelay,
        baselineObservations.deliveryDelay,
      ),
      ai_acceptance_rate: pair(
        currentObservations.aiAcceptance,
        baselineObservations.aiAcceptance,
      ),
      sinapse_estimated_value: pair(
        currentObservations.sinapseValue,
        baselineObservations.sinapseValue,
      ),
    };
  }
}

function observationsFromRow(row: AggregateRow, windowDays: number) {
  const deadlineTotal = numeric(row.deadlineTotal);
  const sessionTotal = numeric(row.sessionTotal);
  const sessionMinutes = numeric(row.sessionMinutes);
  const activeIngredients = numeric(row.activeIngredients);
  const stockouts = numeric(row.stockoutIngredients);
  const orderTotal = numeric(row.orderTotal);
  const cancelled = numeric(row.orderCancelled);
  const reasons = numeric(row.cancellationReasons);
  const registerTotal = numeric(row.registerTotal);
  const reconciled = numeric(row.reconciledRegisters);
  const expected = numeric(row.expectedCashCents);
  const divergence = numeric(row.absoluteDivergenceCents);
  const deliveryTotal = numeric(row.deliveryTotal);
  const promised = numeric(row.deliveryPromised);
  const frozen = numeric(row.deliveryFrozenPromises);
  const exposureTotal = numeric(row.exposureTotal);
  const exposed = numeric(row.exposureExposed);
  const decided = numeric(row.exposureDecided);
  const decisionTotal = numeric(row.decisionTotal);
  const outcomeDecisionTotal = numeric(row.outcomeDecisionTotal);
  const averageTicket = nullableNumeric(row.averageTicketCents);
  const roundedAverageTicket =
    averageTicket === null ? null : Math.round(averageTicket);
  const aiCost = numeric(row.aiCostCents);
  const kinds = decisionKinds(row.decisionKinds);
  const observedOutcomes = sum(kinds.map((kind) => kind.observed));
  const resolvedOutcomes = sum(kinds.map((kind) => kind.resolved));
  const grossCents = sum(
    kinds.map((kind) =>
      roundedAverageTicket !== null &&
      ['table_payment', 'table_dirty'].includes(kind.kind)
        ? Math.round(roundedAverageTicket * 0.25) * kind.resolved
        : 0,
    ),
  );
  const realizedMinutes = sum(kinds.map((kind) => kind.realizedMinutes));

  const cancellation = ratio(cancelled, orderTotal, {
    sentOrders: orderTotal,
    cancelledOrders: cancelled,
    cancellationReasonCoverage:
      cancelled > 0 ? round(reasons / cancelled, 4) : 1,
  });
  cancellation.breakdown = breakdown(row.cancellationBreakdown);
  if (cancelled > 0 && reasons / cancelled < 0.8) {
    cancellation.issues = [
      'Menos de 80% dos cancelamentos têm motivo preenchido.',
    ];
  }

  const delivery = ratio(numeric(row.deliveryLate), promised, {
    deliveredOrders: deliveryTotal,
    promisedOrders: promised,
    frozenPromiseCoverage: promised > 0 ? round(frozen / promised, 4) : 0,
    p50DelayMinutes: nullableRounded(row.deliveryP50, 1),
    p95DelayMinutes: nullableRounded(row.deliveryP95, 1),
  });
  delivery.sampleSize = deliveryTotal;
  delivery.coverage =
    deliveryTotal > 0 ? round(promised / deliveryTotal, 4) : 0;
  if (frozen < promised) {
    delivery.issues = [
      'Parte da amostra usa ETA legado calculado no despacho; prefira promisedDeadlineAt imutável.',
    ];
    delivery.qualityCeiling = 'GOOD';
  }

  let aiAcceptance: ImpactMetricObservation;
  if (exposureTotal > 0) {
    aiAcceptance = ratio(numeric(row.exposureAccepted), decided, {
      eligibleExposures: exposureTotal,
      exposedRecommendations: exposed,
      decidedRecommendations: decided,
      acceptedRecommendations: numeric(row.exposureAccepted),
    });
    aiAcceptance.sampleSize = exposed;
    aiAcceptance.coverage = exposed > 0 ? round(decided / exposed, 4) : 0;
    aiAcceptance.attributionMethod = 'EXPOSURE_FUNNEL';
    aiAcceptance.qualityCeiling = 'GOOD';
    aiAcceptance.issues = [
      'Coorte atribuída por eligibleAt; decisões humanas tardias podem amadurecer a taxa histórica.',
    ];
  } else {
    const feedbackDecided = numeric(row.feedbackDecided);
    aiAcceptance = ratio(numeric(row.feedbackAccepted), feedbackDecided, {
      feedbackDecisions: feedbackDecided,
      acceptedRecommendations: numeric(row.feedbackAccepted),
    });
    aiAcceptance.attributionMethod = 'HUMAN_FEEDBACK_ONLY';
    aiAcceptance.qualityCeiling = 'LIMITED';
    aiAcceptance.issues = [
      'Sem exposições instrumentadas na janela; taxa baseada apenas no feedback enviado.',
    ];
  }

  return {
    productionDelay: ratio(numeric(row.deadlineBreached), deadlineTotal, {
      dueDeadlines: deadlineTotal,
      breachedDeadlines: numeric(row.deadlineBreached),
    }),
    tableTurnover: {
      value: sessionTotal > 0 ? round(sessionMinutes / sessionTotal, 1) : null,
      numerator: sessionTotal > 0 ? round(sessionMinutes, 1) : null,
      denominator: sessionTotal,
      sampleSize: sessionTotal,
      coverage: sessionTotal > 0 ? 1 : 0,
      complete: true,
      evidence: {
        closedSessions: sessionTotal,
        p50Minutes: nullableRounded(row.sessionP50, 1),
        p95Minutes: nullableRounded(row.sessionP95, 1),
      },
      breakdown: [],
    } satisfies ImpactMetricObservation,
    stockout: {
      value: stockouts,
      numerator: stockouts,
      denominator: activeIngredients,
      sampleSize: activeIngredients,
      coverage: activeIngredients > 0 ? 1 : 0,
      complete: true,
      evidence: { activeIngredients, stockoutIngredients: stockouts },
      breakdown: breakdown(row.stockoutBreakdown),
      issues: [
        'Indicador pontual: o histórico de duração das rupturas ainda não é canônico.',
      ],
      qualityCeiling: 'LIMITED',
    } satisfies ImpactMetricObservation,
    cancellation,
    cashDivergence: {
      value: expected > 0 ? round((divergence / expected) * 100, 2) : null,
      numerator: divergence,
      denominator: expected,
      sampleSize: reconciled,
      coverage: registerTotal > 0 ? round(reconciled / registerTotal, 4) : 0,
      complete: true,
      evidence: {
        closedRegisters: registerTotal,
        reconciledRegisters: reconciled,
        expectedCashCents: expected,
        absoluteDivergenceCents: divergence,
        signedDivergenceCents: numeric(row.signedDivergenceCents),
      },
      breakdown: [],
    } satisfies ImpactMetricObservation,
    deliveryDelay: delivery,
    aiAcceptance,
    sinapseValue: {
      value: observedOutcomes > 0 ? grossCents - aiCost : null,
      numerator: observedOutcomes > 0 ? grossCents - aiCost : null,
      denominator: observedOutcomes,
      sampleSize: observedOutcomes,
      coverage:
        decisionTotal > 0 ? round(outcomeDecisionTotal / decisionTotal, 4) : 0,
      complete: true,
      evidence: {
        grossEstimatedValueCents: grossCents,
        recordedAiCostCents: aiCost,
        estimatedNetValueCents:
          observedOutcomes > 0 ? grossCents - aiCost : null,
        observedOutcomes,
        resolvedOutcomes,
        estimatedMinutesProtected: realizedMinutes,
        averageTicketCents: roundedAverageTicket,
      },
      breakdown: kinds.map((kind) => ({
        key: kind.kind,
        label: kind.kind,
        value:
          roundedAverageTicket !== null &&
          ['table_payment', 'table_dirty'].includes(kind.kind)
            ? Math.round(roundedAverageTicket * 0.25) * kind.resolved
            : 0,
        sampleSize: kind.observed,
      })),
      issues: [
        'Estimativa observacional baseada em unidades heurísticas; não representa causalidade nem receita incremental comprovada.',
      ],
      qualityCeiling: 'LIMITED',
      attributionMethod: 'OBSERVATIONAL_HEURISTIC_NOT_CAUSAL',
    } satisfies ImpactMetricObservation,
    windowDays,
  };
}

function pair(
  current: ImpactMetricObservation,
  baseline: ImpactMetricObservation | null,
) {
  return { current, baseline };
}

function ratio(
  numerator: number,
  denominator: number,
  evidence: Record<string, number | string | null>,
): ImpactMetricObservation {
  return {
    value: denominator > 0 ? round((numerator / denominator) * 100, 2) : null,
    numerator,
    denominator,
    sampleSize: denominator,
    coverage: denominator > 0 ? 1 : 0,
    complete: true,
    evidence,
    breakdown: [],
  };
}

function numeric(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === 'object' && 'toNumber' in value) {
    const parsed = (value as { toNumber(): number }).toNumber();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function nullableNumeric(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = numeric(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function nullableRounded(value: unknown, places: number): number | null {
  const parsed = nullableNumeric(value);
  return parsed === null ? null : round(parsed, places);
}

function breakdown(value: unknown): ImpactMetricObservation['breakdown'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    if (typeof row.key !== 'string' || typeof row.label !== 'string') return [];
    return [{ key: row.key, label: row.label, value: numeric(row.value) }];
  });
}

function decisionKinds(value: unknown): DecisionKindAggregate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    if (typeof row.kind !== 'string') return [];
    return [
      {
        kind: row.kind,
        observed: numeric(row.observed),
        resolved: numeric(row.resolved),
        realizedMinutes: numeric(row.realizedMinutes),
      },
    ];
  });
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}
