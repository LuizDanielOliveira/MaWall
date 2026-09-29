import {
  arrivalOutcomeMetrics,
  canonicalJson,
  forecastErrorSec,
  p80Coverage,
  sha256Hex,
  type P80Coverage,
} from './decision-log';

/**
 * O RESULTADO DA SUGESTAO DE SAIDA — nucleo PURO (Entregas V3 8.8, V3-AI10).
 *
 * A pergunta: o que a Sinapse previu para uma saida (entregador, paradas,
 * ordem, prontidao, chegada) e o que FISICAMENTE aconteceu. Cada fato vem com
 * a base dele, e a ausencia e dita, nunca preenchida:
 *
 *  - PRONTO: a hora das comandas (a maior `readyAt`), base `ticket`. Comanda
 *    sem `readyAt` deixa a prontidao desconhecida — a hora de entrega da
 *    comanda nao e a hora de pronto;
 *  - SAIDA: `DeliveryRun.dispatchedAt` da corrida da parada, base `run`;
 *  - CHEGADA: `arrivedAt` so quando veio do link do entregador (o toque em
 *    "Cheguei" ou o "Entreguei", que carimba a porta), base `courier_report`.
 *    A baixa do operador grava `arrivedAt` no instante da baixa quando nao ha
 *    relato — e isso e hora de processamento, nao de porta;
 *  - ENTREGA: a conclusao fisica canonica do incremento 2 — `deliveredAt`
 *    SO com `courierReportedDeliveredAt` (o "Entreguei"), base
 *    `courier_report`. Entregue sem relato (a baixa legada do operador) e
 *    `PHYSICAL_TIME_UNKNOWN`: nunca `settledAt`, nunca o Recolher;
 *  - CANCELAMENTO: `CANCELLED`, que nao e visita;
 *  - VOLTA: o relato do entregador (`reported`) e a volta registrada no
 *    Recolher ou na saida seguinte (`collect_upper_bound`: um teto).
 *
 * SEGUIDA? Pela corrida de verdade: APPLIED (a corrida carrega esta decisao),
 * MANUAL_SAME (corrida manual com o mesmo entregador, a mesma composicao e a
 * mesma ordem), MANUAL_DIFFERENT, NOT_DISPATCHED (nenhuma parada sugerida
 * saiu) e UNKNOWN (saiu sem identidade de corrida: legado).
 *
 * FINAL quando toda parada sugerida e terminal (entregue ou cancelada) e a
 * corrida voltou, quando tudo foi cancelado antes de sair, ou depois de 6 h.
 * Fato atrasado (ate 7 dias) revisa a linha — uma revisao por mudanca de
 * fatos: o digest e so dos fatos, e fatos iguais nao escrevem.
 *
 * NENHUMA AFIRMACAO CAUSAL: nada aqui diz quanto a Sinapse economizou. Sao
 * erros de previsao, cobertura de faixa e o que foi seguido.
 */

/** Idade minima da decisao para ser avaliada (o plano ainda vale antes). */
export const OUTCOME_MIN_AGE_MS = 2 * 60_000;
/** Ate quando uma decisao entra como candidata nova. */
export const OUTCOME_CANDIDATE_MAX_AGE_MS = 48 * 60 * 60_000;
/** Depois disto a linha vira FINAL, com o que houver. */
export const OUTCOME_FINAL_AFTER_MS = 6 * 60 * 60_000;
/** Fato atrasado ainda revisa uma linha FINAL ate aqui. */
export const OUTCOME_LATE_FACT_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** Lote por ciclo. */
export const OUTCOME_BATCH_CAP = 200;

export type OutcomeFollowed =
  'APPLIED' | 'MANUAL_SAME' | 'MANUAL_DIFFERENT' | 'NOT_DISPATCHED' | 'UNKNOWN';

export const OUTCOME_FOLLOWED: readonly OutcomeFollowed[] = [
  'APPLIED',
  'MANUAL_SAME',
  'MANUAL_DIFFERENT',
  'NOT_DISPATCHED',
  'UNKNOWN',
];

export type OutcomeFinalReason =
  'RUN_COMPLETED' | 'RUN_CANCELLED' | 'NOT_DISPATCHED' | 'WINDOW_ELAPSED';

export type OutcomeAbsence =
  'CANCELLED' | 'PHYSICAL_TIME_UNKNOWN' | 'NOT_DISPATCHED' | 'STOP_GONE';

export type ReadyBasisName = 'observed' | 'forecast' | 'unknown';

/** O que o registro da decisao previu. So ids, horas e numeros. */
export interface OutcomePrediction {
  decisionId: string;
  decidedAt: string;
  kind: string;
  courierId: string | null;
  stopIds: string[];
  departAt: string | null;
  matrixSource: string | null;
  operatorAction: string | null;
  stops: Array<{
    id: string;
    readyAt: string | null;
    readyAtP80: string | null;
    readyBasis: ReadyBasisName;
    arriveAt: string | null;
  }>;
}

/** Os fatos de uma parada, lidos do banco com tenant e filial literais. */
export interface OutcomeStopFacts {
  id: string;
  status: string;
  courierId: string | null;
  runId: string | null;
  dispatchedAt: Date | null;
  arrivedAt: Date | null;
  deliveredAt: Date | null;
  courierReportedDeliveredAt: Date | null;
  settledAt: Date | null;
  cancelledAt: Date | null;
  /** A prontidao OBSERVADA (maior `readyAt` das comandas), ou `null`. */
  readyAt: Date | null;
}

export interface OutcomeRunFacts {
  id: string;
  courierId: string;
  dispatchedAt: Date;
  planDecisionId: string | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
  returnSource: string | null;
  /** Todas as paradas da corrida, na ordem dela (`routeSeq`, depois id). */
  stopIds: string[];
}

export interface OutcomeStop {
  id: string;
  readyBasis: ReadyBasisName;
  runId: string | null;
  predicted: {
    readyAt: string | null;
    readyAtP80: string | null;
    arriveAt: string | null;
    departAt: string | null;
  };
  observed: {
    readyAt: string | null;
    departedAt: string | null;
    arrivedAt: string | null;
    deliveredAt: string | null;
  };
  basis: {
    ready: 'ticket' | null;
    departed: 'run' | 'stop' | null;
    arrived: 'courier_report' | null;
    delivered: 'courier_report' | null;
  };
  absent: OutcomeAbsence | null;
  terminal: boolean;
  readyErrorSec: number | null;
  readyWithinP80: number | null;
  arriveErrorSec: number | null;
  departErrorSec: number | null;
  holdAfterReadySec: number | null;
}

export interface OutcomeRun {
  predicted: {
    courierId: string | null;
    stopIds: string[];
    departAt: string | null;
  };
  actual: {
    runId: string;
    courierId: string;
    stopIds: string[];
    dispatchedAt: string;
  } | null;
  return: {
    reportedAt: string | null;
    reportedBasis: 'reported' | null;
    returnedAt: string | null;
    returnedBasis: 'collect_upper_bound' | null;
    source: string | null;
  } | null;
}

export interface OutcomeMetrics {
  matrixSource: string | null;
  departErrorSec: number | null;
  stopsTotal: number;
  stopsDelivered: number;
  stopsPhysicalUnknown: number;
  stopsCancelled: number;
  stopsNotDispatched: number;
}

export interface OutcomeEvaluation {
  followed: OutcomeFollowed;
  runId: string | null;
  stops: OutcomeStop[];
  run: OutcomeRun;
  metrics: OutcomeMetrics;
  status: 'OPEN' | 'FINAL';
  finalReason: OutcomeFinalReason | null;
  factsDigest: string;
}

// ------------------------------------------------------------ leitura

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

const basisOf = (value: unknown): ReadyBasisName =>
  value === 'observed' || value === 'forecast' ? value : 'unknown';

/**
 * A previsao guardada no registro da decisao (`recommendation`), lida com
 * tolerancia: registro sem sugestao, sem paradas ou de forma desconhecida
 * nao tem o que avaliar (`null`).
 */
export function predictionOf(
  decisionId: string,
  decidedAt: Date,
  decisionData: unknown,
): OutcomePrediction | null {
  if (!decisionData || typeof decisionData !== 'object') return null;
  const record = decisionData as Record<string, unknown>;
  const recommendation = record.recommendation as
    Record<string, unknown> | undefined;
  if (!recommendation || typeof recommendation !== 'object') return null;
  const suggestion = recommendation.suggestion as
    Record<string, unknown> | null | undefined;
  if (!suggestion || typeof suggestion !== 'object') return null;
  const stopIds = Array.isArray(suggestion.stopIds)
    ? suggestion.stopIds.filter((id): id is string => typeof id === 'string')
    : [];
  if (stopIds.length === 0) return null;
  const courierId = str(suggestion.courierId);
  const plan = recommendation.plan as Record<string, unknown> | null;
  const runs = Array.isArray(plan?.runs)
    ? (plan.runs as Array<Record<string, unknown>>)
    : [];
  const run = courierId
    ? runs.find((candidate) => candidate.courierId === courierId)
    : undefined;
  const planned = new Map<string, string | null>();
  for (const stop of Array.isArray(run?.stops)
    ? (run.stops as Array<Record<string, unknown>>)
    : []) {
    if (typeof stop.id === 'string') planned.set(stop.id, str(stop.arriveAt));
  }
  const recorded = new Map<string, Record<string, unknown>>();
  for (const stop of Array.isArray(recommendation.stops)
    ? (recommendation.stops as Array<Record<string, unknown>>)
    : []) {
    if (typeof stop.id === 'string') recorded.set(stop.id, stop);
  }
  const quality = plan?.dataQuality as Record<string, unknown> | undefined;
  return {
    decisionId,
    decidedAt: decidedAt.toISOString(),
    kind: str(suggestion.kind) ?? 'UNKNOWN',
    courierId,
    stopIds,
    departAt: str(suggestion.departAt),
    matrixSource: str(quality?.matrixSource),
    operatorAction: str(record.operatorAction),
    stops: stopIds.map((id) => {
      const stop = recorded.get(id);
      return {
        id,
        readyAt: str(stop?.readyAt),
        readyAtP80: str(stop?.readyAtP80),
        readyBasis: basisOf(stop?.readyBasis),
        arriveAt: planned.get(id) ?? null,
      };
    }),
  };
}

// ------------------------------------------------------------ avaliacao

const iso = (value: Date | null | undefined): string | null =>
  value instanceof Date && Number.isFinite(value.getTime())
    ? value.toISOString()
    : null;

/**
 * A chegada que o entregador relatou: com o "Entreguei" (o link carimba a
 * porta), sem baixa ainda (so o link grava `arrivedAt` sem baixar), ou antes
 * da baixa (a baixa sem relato grava `arrivedAt` = `settledAt`, o instante do
 * processamento).
 */
function reportedArrival(stop: OutcomeStopFacts): Date | null {
  if (!stop.arrivedAt) return null;
  if (stop.courierReportedDeliveredAt) return stop.arrivedAt;
  if (!stop.settledAt) return stop.arrivedAt;
  return stop.arrivedAt.getTime() < stop.settledAt.getTime()
    ? stop.arrivedAt
    : null;
}

function followedOf(
  prediction: OutcomePrediction,
  facts: Map<string, OutcomeStopFacts>,
  runs: Map<string, OutcomeRunFacts>,
  appliedRunId: string | null,
): { followed: OutcomeFollowed; runId: string | null } {
  if (appliedRunId) return { followed: 'APPLIED', runId: appliedRunId };
  const departed = prediction.stopIds
    .map((id) => facts.get(id))
    .filter(
      (stop): stop is OutcomeStopFacts =>
        !!stop && (stop.runId !== null || stop.dispatchedAt !== null),
    );
  if (departed.length === 0) return { followed: 'NOT_DISPATCHED', runId: null };
  if (departed.some((stop) => stop.runId === null)) {
    return { followed: 'UNKNOWN', runId: null };
  }
  const runId = departed[0].runId;
  const runIds = new Set(departed.map((stop) => stop.runId));
  const run = runId ? runs.get(runId) : undefined;
  const same =
    runIds.size === 1 &&
    departed.length === prediction.stopIds.length &&
    !!run &&
    run.courierId === prediction.courierId &&
    run.stopIds.length === prediction.stopIds.length &&
    run.stopIds.every((id, index) => id === prediction.stopIds[index]);
  return { followed: same ? 'MANUAL_SAME' : 'MANUAL_DIFFERENT', runId };
}

export function evaluateOutcome(input: {
  prediction: OutcomePrediction;
  stops: readonly OutcomeStopFacts[];
  runs: readonly OutcomeRunFacts[];
  /** A corrida que carrega `planDecisionId` desta decisao, se houver. */
  appliedRunId: string | null;
  now: Date;
}): OutcomeEvaluation {
  const { prediction } = input;
  const facts = new Map(input.stops.map((stop) => [stop.id, stop]));
  const runs = new Map(input.runs.map((run) => [run.id, run]));
  const { followed, runId } = followedOf(
    prediction,
    facts,
    runs,
    input.appliedRunId,
  );

  const stops: OutcomeStop[] = prediction.stops.map((predicted) => {
    const stop = facts.get(predicted.id);
    const stopRun = stop?.runId ? runs.get(stop.runId) : undefined;
    const departed = stopRun
      ? stopRun.dispatchedAt
      : (stop?.dispatchedAt ?? null);
    const arrived = stop ? reportedArrival(stop) : null;
    const delivered =
      stop?.status === 'DELIVERED' && stop.courierReportedDeliveredAt
        ? stop.deliveredAt
        : null;
    const observed = {
      readyAt: iso(stop?.readyAt),
      departedAt: iso(departed),
      arrivedAt: iso(arrived),
      deliveredAt: iso(delivered),
    };
    const absent: OutcomeAbsence | null = !stop
      ? 'STOP_GONE'
      : stop.status === 'CANCELLED'
        ? 'CANCELLED'
        : stop.status === 'DELIVERED' && !delivered
          ? 'PHYSICAL_TIME_UNKNOWN'
          : !departed
            ? 'NOT_DISPATCHED'
            : null;
    const metrics = arrivalOutcomeMetrics({
      readyAtP50: predicted.readyAt,
      readyAtP80: predicted.readyAtP80,
      arriveAtP50: predicted.arriveAt,
      arriveAtP80: null,
      observedReadyAt: observed.readyAt,
      observedDepartAt: observed.departedAt,
      observedArriveAt: observed.arrivedAt,
    });
    return {
      id: predicted.id,
      readyBasis: predicted.readyBasis,
      runId: stop?.runId ?? null,
      predicted: {
        readyAt: predicted.readyAt,
        readyAtP80: predicted.readyAtP80,
        arriveAt: predicted.arriveAt,
        departAt: prediction.departAt,
      },
      observed,
      basis: {
        ready: observed.readyAt ? 'ticket' : null,
        departed: observed.departedAt ? (stopRun ? 'run' : 'stop') : null,
        arrived: observed.arrivedAt ? 'courier_report' : null,
        delivered: observed.deliveredAt ? 'courier_report' : null,
      },
      absent,
      terminal:
        !stop || stop.status === 'DELIVERED' || stop.status === 'CANCELLED',
      readyErrorSec: metrics.readyErrorSec,
      readyWithinP80: metrics.readyWithinP80,
      arriveErrorSec: metrics.arriveErrorSec,
      departErrorSec: forecastErrorSec(
        prediction.departAt,
        observed.departedAt,
      ),
      holdAfterReadySec: metrics.holdAfterReadySec,
    };
  });

  const actualRun = runId ? runs.get(runId) : undefined;
  const run: OutcomeRun = {
    predicted: {
      courierId: prediction.courierId,
      stopIds: [...prediction.stopIds],
      departAt: prediction.departAt,
    },
    actual: actualRun
      ? {
          runId: actualRun.id,
          courierId: actualRun.courierId,
          stopIds: [...actualRun.stopIds],
          dispatchedAt: actualRun.dispatchedAt.toISOString(),
        }
      : null,
    return: actualRun
      ? {
          reportedAt: iso(actualRun.courierReportedReturnAt),
          reportedBasis: actualRun.courierReportedReturnAt ? 'reported' : null,
          returnedAt: iso(actualRun.returnedAt),
          returnedBasis: actualRun.returnedAt ? 'collect_upper_bound' : null,
          source: actualRun.returnSource,
        }
      : null,
  };

  const count = (predicate: (stop: OutcomeStop) => boolean) =>
    stops.filter(predicate).length;
  const metrics: OutcomeMetrics = {
    matrixSource: prediction.matrixSource,
    departErrorSec:
      stops.find((stop) => stop.departErrorSec !== null)?.departErrorSec ??
      null,
    stopsTotal: stops.length,
    stopsDelivered: count((stop) => stop.observed.deliveredAt !== null),
    stopsPhysicalUnknown: count(
      (stop) => stop.absent === 'PHYSICAL_TIME_UNKNOWN',
    ),
    stopsCancelled: count((stop) => stop.absent === 'CANCELLED'),
    stopsNotDispatched: count((stop) => stop.absent === 'NOT_DISPATCHED'),
  };

  const { status, finalReason } = finality(
    prediction,
    followed,
    stops,
    run,
    input.now,
  );
  const factsDigest = sha256Hex(
    canonicalJson({
      followed,
      runId,
      stops,
      run,
      metrics,
      status,
      finalReason,
    }),
  );
  return {
    followed,
    runId,
    stops,
    run,
    metrics,
    status,
    finalReason,
    factsDigest,
  };
}

function finality(
  prediction: OutcomePrediction,
  followed: OutcomeFollowed,
  stops: readonly OutcomeStop[],
  run: OutcomeRun,
  now: Date,
): { status: 'OPEN' | 'FINAL'; finalReason: OutcomeFinalReason | null } {
  const allTerminal = stops.every((stop) => stop.terminal);
  const allCancelled = stops.every((stop) => stop.absent === 'CANCELLED');
  if (allTerminal && allCancelled) {
    return { status: 'FINAL', finalReason: 'RUN_CANCELLED' };
  }
  if (followed !== 'NOT_DISPATCHED' && allTerminal && run.return?.returnedAt) {
    return { status: 'FINAL', finalReason: 'RUN_COMPLETED' };
  }
  if (
    now.getTime() - Date.parse(prediction.decidedAt) >=
    OUTCOME_FINAL_AFTER_MS
  ) {
    return {
      status: 'FINAL',
      finalReason:
        followed === 'NOT_DISPATCHED' ? 'NOT_DISPATCHED' : 'WINDOW_ELAPSED',
    };
  }
  return { status: 'OPEN', finalReason: null };
}

/**
 * O espelho compacto no registro da decisao (`DecisionRecord.outcome`), na
 * forma que o registro ja tinha: a hora da observacao e numeros.
 */
export interface OutcomeMirror {
  observedAt: string;
  followed: OutcomeFollowed;
  revision: number;
  finalReason: OutcomeFinalReason | null;
  metrics: Record<string, number | null>;
}

export function outcomeMirror(
  evaluation: OutcomeEvaluation,
  revision: number,
  evaluatedAt: Date,
): OutcomeMirror {
  const errors = (key: 'readyErrorSec' | 'arriveErrorSec') =>
    evaluation.stops.map((stop) => stop[key]).filter(isNumber);
  const median = (values: number[]) => percentile(values, 0.5);
  return {
    observedAt: evaluatedAt.toISOString(),
    followed: evaluation.followed,
    revision,
    finalReason: evaluation.finalReason,
    metrics: {
      readyErrorSecP50: median(errors('readyErrorSec')),
      arriveErrorSecP50: median(errors('arriveErrorSec')),
      departErrorSec: evaluation.metrics.departErrorSec,
      stopsDelivered: evaluation.metrics.stopsDelivered,
      stopsPhysicalUnknown: evaluation.metrics.stopsPhysicalUnknown,
      stopsCancelled: evaluation.metrics.stopsCancelled,
    },
  };
}

// ------------------------------------------------------------ resumo

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Percentil pelo posto mais proximo; `null` sem amostra (nunca 0). */
export function percentile(
  values: readonly number[],
  q: number,
): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  return sorted[rank - 1];
}

export interface ErrorBand {
  n: number;
  p50Sec: number | null;
  p90Sec: number | null;
}

const band = (values: number[]): ErrorBand => ({
  n: values.length,
  p50Sec: percentile(values, 0.5),
  p90Sec: percentile(values, 0.9),
});

export interface OutcomeSummary {
  decisions: number;
  final: number;
  open: number;
  followed: Record<OutcomeFollowed, number>;
  readyErrorByBasis: Record<ReadyBasisName, ErrorBand>;
  arriveErrorByMatrixSource: Record<string, ErrorBand>;
  departError: ErrorBand;
  p80: P80Coverage;
  stops: {
    total: number;
    deliveredWithPhysicalTime: number;
    physicalTimeUnknown: number;
    cancelled: number;
    notDispatched: number;
  };
}

/** Linha como o resumo a le (so o que precisa). */
export interface OutcomeSummaryRow {
  followed: string;
  status: string;
  stops: unknown;
  metrics: unknown;
}

/**
 * O RESUMO: agregados, nunca linhas. Erro de pronto por base da prontidao,
 * erro de chegada por fonte da matriz, erro de saida, cobertura do P80 e o
 * que foi seguido. Sem economia e sem causa.
 */
export function summarizeOutcomes(
  rows: readonly OutcomeSummaryRow[],
): OutcomeSummary {
  const followed = Object.fromEntries(
    OUTCOME_FOLLOWED.map((name) => [name, 0]),
  ) as Record<OutcomeFollowed, number>;
  const ready: Record<ReadyBasisName, number[]> = {
    observed: [],
    forecast: [],
    unknown: [],
  };
  const arrive = new Map<string, number[]>();
  const depart: number[] = [];
  const p80Cases: Array<{ p80At: string | null; observedAt: string | null }> =
    [];
  const stops = {
    total: 0,
    deliveredWithPhysicalTime: 0,
    physicalTimeUnknown: 0,
    cancelled: 0,
    notDispatched: 0,
  };
  let final = 0;
  for (const row of rows) {
    if (row.status === 'FINAL') final += 1;
    if ((OUTCOME_FOLLOWED as readonly string[]).includes(row.followed)) {
      followed[row.followed as OutcomeFollowed] += 1;
    }
    const metrics = (row.metrics ?? {}) as Partial<OutcomeMetrics>;
    if (isNumber(metrics.departErrorSec)) depart.push(metrics.departErrorSec);
    const source =
      typeof metrics.matrixSource === 'string'
        ? metrics.matrixSource
        : 'unknown';
    for (const stop of Array.isArray(row.stops)
      ? (row.stops as Partial<OutcomeStop>[])
      : []) {
      stops.total += 1;
      if (stop.observed?.deliveredAt) stops.deliveredWithPhysicalTime += 1;
      if (stop.absent === 'PHYSICAL_TIME_UNKNOWN') {
        stops.physicalTimeUnknown += 1;
      }
      if (stop.absent === 'CANCELLED') stops.cancelled += 1;
      if (stop.absent === 'NOT_DISPATCHED') stops.notDispatched += 1;
      const basis = basisOf(stop.readyBasis);
      if (isNumber(stop.readyErrorSec)) ready[basis].push(stop.readyErrorSec);
      if (isNumber(stop.arriveErrorSec)) {
        const list = arrive.get(source) ?? [];
        list.push(stop.arriveErrorSec);
        arrive.set(source, list);
      }
      p80Cases.push({
        p80At: stop.predicted?.readyAtP80 ?? null,
        observedAt: stop.observed?.readyAt ?? null,
      });
    }
  }
  return {
    decisions: rows.length,
    final,
    open: rows.length - final,
    followed,
    readyErrorByBasis: {
      observed: band(ready.observed),
      forecast: band(ready.forecast),
      unknown: band(ready.unknown),
    },
    arriveErrorByMatrixSource: Object.fromEntries(
      [...arrive.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([source, values]) => [source, band(values)]),
    ),
    departError: band(depart),
    p80: p80Coverage(p80Cases),
    stops,
  };
}
