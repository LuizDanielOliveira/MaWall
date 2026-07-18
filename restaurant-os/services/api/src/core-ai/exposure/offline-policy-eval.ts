/**
 * A3 — avaliação offline do VALOR das intervenções da IA (núcleo PURO).
 *
 * Estima quanto a execução das recomendações muda o desfecho observado,
 * a partir do funil registrado em AiInterventionExposure:
 *
 *   eligible → exposed → accepted → executed → outcomeObserved(resolved?)
 *
 * Métodos, do mais ingênuo ao mais robusto:
 * - `naive`: diferença observacional resolved(executadas) − resolved(não
 *   executadas). Enviesado por confusão (quem executa pode escolher os casos
 *   fáceis) — serve de leitura bruta.
 * - `ips` (inverse propensity scoring): pondera cada execução por 1/propensity.
 *   HONESTIDADE: a política de logging atual é determinística (toda elegível é
 *   exposta) — sem randomização, propensity=1 e o IPS degenera na taxa
 *   observacional. O campo `cohort` existe para um holdout randomizado futuro;
 *   quando houver, os propensities reais entram por `propensity` no registro.
 * - `dr` (doubly-robust): combina o modelo de desfecho (baseline ambiente =
 *   taxa de resolução das NÃO executadas, por métrica) com a correção IPS.
 *   Com propensity=1 vira "uplift sobre baseline ambiente" — conservador e
 *   estável mesmo com poucas amostras.
 */

export interface InterventionExposureRecord {
  metricKey: string | null;
  cohort: string;
  eligible: boolean;
  exposed: boolean;
  accepted: boolean | null;
  executed: boolean;
  outcomeObserved: boolean;
  /** Desfecho do alvo da recomendação (null = janela sem observação). */
  resolved: boolean | null;
  /** P(exposição) sob a política de logging; default 1 (determinística). */
  propensity?: number;
}

export interface MetricPolicyEstimate {
  metricKey: string;
  nEligible: number;
  nExposed: number;
  nAccepted: number;
  nDismissed: number;
  nExecuted: number;
  nOutcomes: number;
  acceptanceRate: number | null;
  executionRate: number | null;
  resolvedRateExecuted: number | null;
  /** Baseline ambiente: resolução das expostas NÃO executadas. */
  resolvedRateUnexecuted: number | null;
  naiveUplift: number | null;
  ipsValue: number | null;
  drValue: number | null;
}

export interface PolicyEvaluationReport {
  method: 'naive' | 'ips' | 'dr';
  generatedAtIso: string | null;
  assumptions: string[];
  overall: MetricPolicyEstimate;
  perMetric: MetricPolicyEstimate[];
}

const ASSUMPTIONS = [
  'Política de logging determinística: propensity=1 salvo registro explícito (holdout futuro via cohort).',
  'Baseline ambiente = taxa de resolução das exposições não executadas na mesma métrica.',
  'Somente exposições com desfecho observado entram nas taxas de resolução.',
];

function rate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 1000;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function estimateForGroup(
  metricKey: string,
  records: InterventionExposureRecord[],
): MetricPolicyEstimate {
  const eligible = records.filter((entry) => entry.eligible);
  const exposed = eligible.filter((entry) => entry.exposed);
  const accepted = exposed.filter((entry) => entry.accepted === true);
  const dismissed = exposed.filter((entry) => entry.accepted === false);
  const executed = exposed.filter((entry) => entry.executed);
  const withOutcome = exposed.filter(
    (entry) => entry.outcomeObserved && entry.resolved !== null,
  );
  const executedOutcome = withOutcome.filter((entry) => entry.executed);
  const unexecutedOutcome = withOutcome.filter((entry) => !entry.executed);

  const resolvedRateExecuted = rate(
    executedOutcome.filter((entry) => entry.resolved).length,
    executedOutcome.length,
  );
  const resolvedRateUnexecuted = rate(
    unexecutedOutcome.filter((entry) => entry.resolved).length,
    unexecutedOutcome.length,
  );

  const naiveUplift =
    resolvedRateExecuted !== null && resolvedRateUnexecuted !== null
      ? round3(resolvedRateExecuted - resolvedRateUnexecuted)
      : null;

  // IPS: média sobre desfechos observados de executed*resolved/propensity.
  const ipsValue =
    withOutcome.length > 0
      ? round3(
          withOutcome.reduce((total, entry) => {
            if (!entry.executed) return total;
            const propensity = entry.propensity ?? 1;
            if (propensity <= 0) return total;
            return total + (entry.resolved ? 1 : 0) / propensity;
          }, 0) / withOutcome.length,
        )
      : null;

  // DR com modelo de desfecho constante por métrica (baseline ambiente).
  const baseline = resolvedRateUnexecuted ?? 0;
  const drValue =
    withOutcome.length > 0
      ? round3(
          withOutcome.reduce((total, entry) => {
            const propensity = entry.propensity ?? 1;
            const correction =
              entry.executed && propensity > 0
                ? ((entry.resolved ? 1 : 0) - baseline) / propensity
                : 0;
            return total + baseline + correction;
          }, 0) / withOutcome.length,
        )
      : null;

  return {
    metricKey,
    nEligible: eligible.length,
    nExposed: exposed.length,
    nAccepted: accepted.length,
    nDismissed: dismissed.length,
    nExecuted: executed.length,
    nOutcomes: withOutcome.length,
    acceptanceRate: rate(accepted.length, exposed.length),
    executionRate: rate(executed.length, exposed.length),
    resolvedRateExecuted,
    resolvedRateUnexecuted,
    naiveUplift,
    ipsValue,
    drValue,
  };
}

export function evaluateInterventionPolicy(
  records: InterventionExposureRecord[],
  options: { method?: 'naive' | 'ips' | 'dr'; generatedAtIso?: string } = {},
): PolicyEvaluationReport {
  const byMetric = new Map<string, InterventionExposureRecord[]>();
  for (const record of records) {
    const key = record.metricKey ?? 'unknown';
    const bucket = byMetric.get(key) ?? [];
    bucket.push(record);
    byMetric.set(key, bucket);
  }

  const perMetric = [...byMetric.entries()]
    .map(([metricKey, bucket]) => estimateForGroup(metricKey, bucket))
    .sort((a, b) => b.nEligible - a.nEligible);

  return {
    method: options.method ?? 'dr',
    generatedAtIso: options.generatedAtIso ?? null,
    assumptions: ASSUMPTIONS,
    overall: estimateForGroup('all', records),
    perMetric,
  };
}
