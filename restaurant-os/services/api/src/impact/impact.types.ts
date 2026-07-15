import type { ImpactWindow } from './impact-window';

export const IMPACT_METRIC_KEYS = [
  'production_delay_rate',
  'table_turnover_minutes',
  'stockout_now',
  'cancellation_rate',
  'cash_divergence_rate',
  'delivery_delay_rate',
  'ai_acceptance_rate',
  'sinapse_estimated_value',
] as const;

export type ImpactMetricKey = (typeof IMPACT_METRIC_KEYS)[number];
export type ImpactQualityGrade =
  | 'EXCELLENT'
  | 'GOOD'
  | 'LIMITED'
  | 'INSUFFICIENT';

export interface ImpactQuality {
  grade: ImpactQualityGrade;
  score: number;
  issues: string[];
}

export interface ImpactMetricObservation {
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  sampleSize: number;
  coverage: number;
  complete: boolean;
  evidence: Record<string, number | string | null>;
  breakdown: Array<{
    key: string;
    label: string;
    value: number;
    sampleSize?: number;
  }>;
  issues?: string[];
  qualityCeiling?: Exclude<ImpactQualityGrade, 'INSUFFICIENT'>;
  attributionMethod?: string;
}

export interface ImpactMetric {
  key: ImpactMetricKey;
  label: string;
  definition: string;
  value: number | null;
  unit: 'percent' | 'minutes' | 'ingredients' | 'cents';
  lowerIsBetter: boolean;
  numerator: number | null;
  denominator: number | null;
  sampleSize: number;
  coverage: number;
  quality: ImpactQuality;
  formulaVersion: string;
  attributionMethod: string;
  baseline: {
    value: number;
    from: string;
    to: string;
  } | null;
  comparison: {
    absoluteDelta: number;
    relativeDeltaPercent: number | null;
    direction: 'IMPROVED' | 'WORSENED' | 'STABLE';
  } | null;
  evidence: Record<string, number | string | null>;
  breakdown: ImpactMetricObservation['breakdown'];
}

export interface ImpactCockpitResponse {
  generatedAt: string;
  tenantId: string;
  branchId: string;
  timezone: string;
  window: Pick<ImpactWindow, 'from' | 'to' | 'days'> & {
    startAt: string;
    endExclusiveAt: string;
  };
  baselineWindow: Pick<ImpactWindow, 'from' | 'to' | 'days'> & {
    startAt: string;
    endExclusiveAt: string;
  };
  dataCoverage: {
    currentEndExclusiveAt: string;
    baselineEndExclusiveAt: string;
    isCurrentPartial: boolean;
    comparisonBasis: 'MATCHED_ELAPSED_TIME';
  };
  semantics: {
    impactLabel: 'ESTIMATE_AND_OBSERVATIONAL_ASSOCIATION';
    causalClaim: false;
    note: string;
  };
  summary: {
    improved: number;
    worsened: number;
    stable: number;
    insufficient: number;
    averageQualityScore: number;
  };
  metrics: ImpactMetric[];
}
