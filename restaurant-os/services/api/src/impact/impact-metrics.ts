import {
  aggregateEconomics,
  type DecisionLike,
} from '../core-ai/economics/value';
import type {
  ImpactMetric,
  ImpactMetricKey,
  ImpactMetricObservation,
  ImpactQuality,
  ImpactQualityGrade,
} from './impact.types';
import type { ImpactWindows } from './impact-window';

const GRADE_RANK: Record<ImpactQualityGrade, number> = {
  INSUFFICIENT: 0,
  LIMITED: 1,
  GOOD: 2,
  EXCELLENT: 3,
};

interface MetricDefinition {
  key: ImpactMetricKey;
  label: string;
  definition: string;
  unit: ImpactMetric['unit'];
  lowerIsBetter: boolean;
  formulaVersion: string;
  attributionMethod: string;
}

export const IMPACT_METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    key: 'production_delay_rate',
    label: 'Atraso de produção',
    definition:
      'Prazos de itens de produção violados dividido pelos prazos que venceram na janela.',
    unit: 'percent',
    lowerIsBetter: true,
    formulaVersion: 'production_delay_rate.v1',
    attributionMethod: 'DIRECT_OPERATIONAL_OBSERVATION',
  },
  {
    key: 'table_turnover_minutes',
    label: 'Tempo de giro de mesa',
    definition:
      'Média de minutos entre a abertura e o fechamento das sessões encerradas na janela.',
    unit: 'minutes',
    lowerIsBetter: true,
    formulaVersion: 'table_turnover_minutes.v1',
    attributionMethod: 'DIRECT_OPERATIONAL_OBSERVATION',
  },
  {
    key: 'stockout_now',
    label: 'Ruptura de estoque agora',
    definition:
      'Ingredientes ativos com saldo menor ou igual a zero no momento da consulta.',
    unit: 'ingredients',
    lowerIsBetter: true,
    formulaVersion: 'stockout_now.v1',
    attributionMethod: 'POINT_IN_TIME_OBSERVATION',
  },
  {
    key: 'cancellation_rate',
    label: 'Cancelamentos',
    definition:
      'Pedidos enviados que foram cancelados dividido por todos os pedidos enviados na janela.',
    unit: 'percent',
    lowerIsBetter: true,
    formulaVersion: 'cancellation_rate.v1',
    attributionMethod: 'DIRECT_OPERATIONAL_OBSERVATION',
  },
  {
    key: 'cash_divergence_rate',
    label: 'Divergência de caixa',
    definition:
      'Soma absoluta das divergências dividida pelo valor esperado dos caixas fechados.',
    unit: 'percent',
    lowerIsBetter: true,
    formulaVersion: 'cash_divergence_rate.v1',
    attributionMethod: 'DIRECT_FINANCIAL_OBSERVATION',
  },
  {
    key: 'delivery_delay_rate',
    label: 'Atraso de delivery',
    definition:
      'Entregas concluídas após o prazo prometido dividido pelas entregas com promessa registrada.',
    unit: 'percent',
    lowerIsBetter: true,
    formulaVersion: 'delivery_delay_rate.v2',
    attributionMethod: 'DIRECT_OPERATIONAL_OBSERVATION',
  },
  {
    key: 'ai_acceptance_rate',
    label: 'Aceitação das recomendações',
    definition:
      'Recomendações aceitas dividido pelas recomendações expostas que receberam decisão humana.',
    unit: 'percent',
    lowerIsBetter: false,
    formulaVersion: 'ai_acceptance_rate.v2',
    attributionMethod: 'EXPOSURE_FUNNEL',
  },
  {
    key: 'sinapse_estimated_value',
    label: 'Valor estimado da Sinapse',
    definition:
      'Estimativa conservadora associada a desfechos observados, líquida do custo registrado de IA; não é efeito causal.',
    unit: 'cents',
    lowerIsBetter: false,
    formulaVersion: 'sinapse_estimated_value.v2',
    attributionMethod: 'OBSERVATIONAL_HEURISTIC_NOT_CAUSAL',
  },
] as const;

export function productionDelayObservation(
  rows: Array<{ breachedAt: Date | null }>,
  complete = true,
): ImpactMetricObservation {
  const breached = rows.filter((row) => row.breachedAt !== null).length;
  return ratioObservation(breached, rows.length, complete, {
    dueDeadlines: rows.length,
    breachedDeadlines: breached,
  });
}

export function tableTurnoverObservation(
  rows: Array<{ openedAt: Date; closedAt: Date | null }>,
  complete = true,
): ImpactMetricObservation {
  const minutes = rows
    .filter((row): row is { openedAt: Date; closedAt: Date } =>
      Boolean(row.closedAt),
    )
    .map((row) =>
      Math.max(0, (row.closedAt.getTime() - row.openedAt.getTime()) / 60_000),
    );
  const value = average(minutes);
  return {
    value: value === null ? null : round(value, 1),
    numerator: value === null ? null : round(sum(minutes), 1),
    denominator: minutes.length,
    sampleSize: minutes.length,
    coverage: rows.length > 0 ? round(minutes.length / rows.length, 4) : 0,
    complete,
    evidence: {
      closedSessions: minutes.length,
      p50Minutes: percentile(minutes, 0.5),
      p95Minutes: percentile(minutes, 0.95),
    },
    breakdown: [],
  };
}

export function stockoutObservation(
  rows: Array<{ name: string; currentStock: number }>,
  complete = true,
): ImpactMetricObservation {
  const stockouts = rows.filter((row) => row.currentStock <= 0);
  return {
    value: stockouts.length,
    numerator: stockouts.length,
    denominator: rows.length,
    sampleSize: rows.length,
    coverage: rows.length > 0 ? 1 : 0,
    complete,
    evidence: {
      activeIngredients: rows.length,
      stockoutIngredients: stockouts.length,
    },
    breakdown: stockouts.slice(0, 20).map((row) => ({
      key: row.name,
      label: row.name,
      value: row.currentStock,
    })),
    issues: [
      'Indicador pontual: o histórico de duração das rupturas ainda não é canônico.',
    ],
    qualityCeiling: 'LIMITED',
  };
}

export function cancellationObservation(
  rows: Array<{ status: string; channel: string; cancelReason: string | null }>,
  complete = true,
): ImpactMetricObservation {
  const cancelled = rows.filter((row) => row.status === 'CANCELLED');
  const byChannel = groupCount(cancelled.map((row) => row.channel));
  const reasonCoverage =
    cancelled.length > 0
      ? cancelled.filter((row) => Boolean(row.cancelReason?.trim())).length /
        cancelled.length
      : 1;
  const observation = ratioObservation(
    cancelled.length,
    rows.length,
    complete,
    {
      sentOrders: rows.length,
      cancelledOrders: cancelled.length,
      cancellationReasonCoverage: round(reasonCoverage, 4),
    },
  );
  observation.breakdown = Object.entries(byChannel).map(([key, value]) => ({
    key,
    label: key,
    value,
  }));
  if (reasonCoverage < 0.8) {
    observation.issues = [
      'Menos de 80% dos cancelamentos têm motivo preenchido.',
    ];
  }
  return observation;
}

export function cashDivergenceObservation(
  rows: Array<{
    expectedCashCents: number | null;
    differenceCents: number | null;
  }>,
  complete = true,
): ImpactMetricObservation {
  const eligible = rows.filter(
    (row): row is { expectedCashCents: number; differenceCents: number } =>
      row.expectedCashCents !== null && row.differenceCents !== null,
  );
  const expected = sum(eligible.map((row) => Math.abs(row.expectedCashCents)));
  const divergence = sum(eligible.map((row) => Math.abs(row.differenceCents)));
  return {
    value: expected > 0 ? round((divergence / expected) * 100, 2) : null,
    numerator: divergence,
    denominator: expected,
    sampleSize: eligible.length,
    coverage: rows.length > 0 ? round(eligible.length / rows.length, 4) : 0,
    complete,
    evidence: {
      closedRegisters: rows.length,
      reconciledRegisters: eligible.length,
      expectedCashCents: expected,
      absoluteDivergenceCents: divergence,
      signedDivergenceCents: sum(eligible.map((row) => row.differenceCents)),
    },
    breakdown: [],
  };
}

export function deliveryDelayObservation(
  rows: Array<{
    deliveredAt: Date | null;
    promisedDeadlineAt: Date | null;
    dispatchedAt: Date | null;
    etaMinutes: number | null;
  }>,
  complete = true,
): ImpactMetricObservation {
  const delivered = rows.filter(
    (row): row is typeof row & { deliveredAt: Date } =>
      row.deliveredAt !== null,
  );
  const eligible = delivered
    .map((row) => ({ row, promise: deliveryPromise(row) }))
    .filter(
      (entry): entry is typeof entry & { promise: Date } =>
        entry.promise !== null,
    );
  const delays = eligible.map(({ row, promise }) =>
    Math.max(0, (row.deliveredAt.getTime() - promise.getTime()) / 60_000),
  );
  const late = delays.filter((minutes) => minutes > 0).length;
  const frozenPromises = eligible.filter(
    ({ row }) => row.promisedDeadlineAt !== null,
  ).length;
  const observation = ratioObservation(late, eligible.length, complete, {
    deliveredOrders: delivered.length,
    promisedOrders: eligible.length,
    frozenPromiseCoverage:
      eligible.length > 0 ? round(frozenPromises / eligible.length, 4) : 0,
    p50DelayMinutes: percentile(delays, 0.5),
    p95DelayMinutes: percentile(delays, 0.95),
  });
  observation.sampleSize = delivered.length;
  observation.coverage =
    delivered.length > 0 ? round(eligible.length / delivered.length, 4) : 0;
  if (frozenPromises < eligible.length) {
    observation.issues = [
      'Parte da amostra usa ETA legado calculado no despacho; prefira promisedDeadlineAt imutável.',
    ];
    observation.qualityCeiling = 'GOOD';
  }
  return observation;
}

export function aiAcceptanceObservation(
  exposures: Array<{ exposed: boolean; accepted: boolean | null }>,
  feedback: Array<{ verdict: string }>,
  complete = true,
): ImpactMetricObservation {
  const exposed = exposures.filter((row) => row.exposed);
  const decided = exposed.filter((row) => row.accepted !== null);
  if (exposed.length > 0) {
    const accepted = decided.filter((row) => row.accepted === true).length;
    const observation = ratioObservation(accepted, decided.length, complete, {
      eligibleExposures: exposures.length,
      exposedRecommendations: exposed.length,
      decidedRecommendations: decided.length,
      acceptedRecommendations: accepted,
    });
    observation.sampleSize = exposed.length;
    observation.coverage = round(decided.length / exposed.length, 4);
    observation.attributionMethod = 'EXPOSURE_FUNNEL';
    return observation;
  }

  const decidedFeedback = feedback.filter((row) =>
    ['ACCEPTED', 'REJECTED'].includes(row.verdict),
  );
  const accepted = decidedFeedback.filter(
    (row) => row.verdict === 'ACCEPTED',
  ).length;
  const fallback = ratioObservation(
    accepted,
    decidedFeedback.length,
    complete,
    {
      feedbackDecisions: decidedFeedback.length,
      acceptedRecommendations: accepted,
    },
  );
  fallback.attributionMethod = 'HUMAN_FEEDBACK_ONLY';
  fallback.qualityCeiling = 'LIMITED';
  fallback.issues = [
    'Sem exposições instrumentadas na janela; taxa baseada apenas no feedback enviado.',
  ];
  return fallback;
}

export function sinapseValueObservation(input: {
  decisions: DecisionLike[];
  avgTicketCents: number | null;
  aiCostCents: number;
  windowDays: number;
  complete?: boolean;
}): ImpactMetricObservation {
  const report = aggregateEconomics(
    input.decisions,
    input.avgTicketCents,
    input.windowDays,
  );
  const observedDecisions = input.decisions.filter(
    (decision) =>
      Array.isArray(decision.outcome?.perRef) &&
      decision.outcome.perRef.length > 0,
  ).length;
  const net =
    report.observed > 0 ? report.realizedCents - input.aiCostCents : null;
  return {
    value: net,
    numerator: net,
    denominator: report.observed,
    sampleSize: report.observed,
    coverage:
      input.decisions.length > 0
        ? round(observedDecisions / input.decisions.length, 4)
        : 0,
    complete: input.complete ?? true,
    evidence: {
      grossEstimatedValueCents: report.realizedCents,
      recordedAiCostCents: input.aiCostCents,
      estimatedNetValueCents: net,
      observedOutcomes: report.observed,
      resolvedOutcomes: report.resolved,
      estimatedMinutesProtected: report.realizedMinutes,
      averageTicketCents: input.avgTicketCents,
    },
    breakdown: report.byKind.map((row) => ({
      key: row.kind,
      label: row.kind,
      value: row.realizedCents,
      sampleSize: row.observed,
    })),
    issues: [
      'Estimativa observacional baseada em unidades heurísticas; não representa causalidade nem receita incremental comprovada.',
    ],
    qualityCeiling: 'LIMITED',
    attributionMethod: 'OBSERVATIONAL_HEURISTIC_NOT_CAUSAL',
  };
}

export function buildImpactMetric(input: {
  definition: MetricDefinition;
  current: ImpactMetricObservation;
  baseline: ImpactMetricObservation | null;
  windows: ImpactWindows;
}): ImpactMetric {
  const { definition, current, baseline, windows } = input;
  const quality = assessQuality(current);
  const baselineValue =
    baseline && assessQuality(baseline).grade !== 'INSUFFICIENT'
      ? baseline.value
      : null;
  const comparison =
    current.value !== null && baselineValue !== null
      ? compareValues(current.value, baselineValue, definition.lowerIsBetter)
      : null;
  return {
    ...definition,
    value: quality.grade === 'INSUFFICIENT' ? null : current.value,
    numerator: current.numerator,
    denominator: current.denominator,
    sampleSize: current.sampleSize,
    coverage: round(current.coverage, 4),
    quality,
    attributionMethod:
      current.attributionMethod ?? definition.attributionMethod,
    baseline:
      baselineValue === null
        ? null
        : {
            value: baselineValue,
            from: windows.baseline.from,
            to: windows.baseline.to,
          },
    comparison,
    evidence: current.evidence,
    breakdown: current.breakdown,
  };
}

export function assessQuality(
  observation: ImpactMetricObservation,
): ImpactQuality {
  const issues = [...(observation.issues ?? [])];
  if (!observation.complete) {
    return {
      grade: 'INSUFFICIENT',
      score: 0,
      issues: [
        'A consulta atingiu o limite de segurança; nenhum valor parcial foi publicado.',
        ...issues,
      ],
    };
  }
  if (observation.value === null || observation.sampleSize === 0) {
    return {
      grade: 'INSUFFICIENT',
      score: 0,
      issues: ['Amostra insuficiente para calcular o indicador.', ...issues],
    };
  }

  const sampleScore = Math.min(1, observation.sampleSize / 30);
  const score = Math.round(
    Math.max(0, Math.min(1, observation.coverage)) * 55 + sampleScore * 45,
  );
  let grade: ImpactQualityGrade =
    score >= 90 ? 'EXCELLENT' : score >= 70 ? 'GOOD' : 'LIMITED';
  if (
    observation.qualityCeiling &&
    GRADE_RANK[grade] > GRADE_RANK[observation.qualityCeiling]
  ) {
    grade = observation.qualityCeiling;
  }
  if (observation.coverage < 0.7) {
    issues.unshift('Cobertura inferior a 70% da população observada.');
  }
  return { grade, score, issues };
}

function ratioObservation(
  numerator: number,
  denominator: number,
  complete: boolean,
  evidence: Record<string, number | string | null>,
): ImpactMetricObservation {
  return {
    value: denominator > 0 ? round((numerator / denominator) * 100, 2) : null,
    numerator,
    denominator,
    sampleSize: denominator,
    coverage: denominator > 0 ? 1 : 0,
    complete,
    evidence,
    breakdown: [],
  };
}

function deliveryPromise(row: {
  promisedDeadlineAt: Date | null;
  dispatchedAt: Date | null;
  etaMinutes: number | null;
}): Date | null {
  if (row.promisedDeadlineAt) return row.promisedDeadlineAt;
  if (row.dispatchedAt && row.etaMinutes !== null) {
    return new Date(row.dispatchedAt.getTime() + row.etaMinutes * 60_000);
  }
  return null;
}

function compareValues(
  current: number,
  baseline: number,
  lowerIsBetter: boolean,
): NonNullable<ImpactMetric['comparison']> {
  const absoluteDelta = round(current - baseline, 2);
  const relativeDeltaPercent =
    baseline !== 0
      ? round((absoluteDelta / Math.abs(baseline)) * 100, 2)
      : null;
  const tolerance = Math.max(0.01, Math.abs(baseline) * 0.001);
  const rawDirection =
    Math.abs(absoluteDelta) <= tolerance
      ? 'STABLE'
      : absoluteDelta < 0
        ? 'LOWER'
        : 'HIGHER';
  const direction =
    rawDirection === 'STABLE'
      ? 'STABLE'
      : (rawDirection === 'LOWER') === lowerIsBetter
        ? 'IMPROVED'
        : 'WORSENED';
  return { absoluteDelta, relativeDeltaPercent, direction };
}

function groupCount(values: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
}

function percentile(values: number[], quantile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * quantile) - 1),
  );
  return round(sorted[index] ?? 0, 1);
}

function average(values: number[]): number | null {
  return values.length > 0 ? sum(values) / values.length : null;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}
