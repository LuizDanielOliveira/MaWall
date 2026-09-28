/**
 * OS RESULTADOS DA SINAPSE, A PARTE PURA (Entregas V3 8.8, V3-AI10).
 *
 * Sem React: a janela pedida ao servidor, o resumo que ele devolve (so
 * agregados) e cada numero virado em chave do catalogo. Mora no chunk da
 * secao Resultados, buscado no toque em "Ver os resultados".
 *
 * O QUE NAO EXISTE AQUI, de proposito: percentual, economia ou causa. A faixa
 * P80 e "N de M"; o erro e em minutos, com sinal (positivo = aconteceu depois
 * do previsto); banda sem caso e "sem caso", nunca zero.
 */

export const OUTCOME_WINDOWS = [1, 7, 30] as const;
export type OutcomeWindow = (typeof OUTCOME_WINDOWS)[number];

export const OUTCOME_FOLLOWED = [
  "APPLIED",
  "MANUAL_SAME",
  "MANUAL_DIFFERENT",
  "NOT_DISPATCHED",
  "UNKNOWN",
] as const;
export type OutcomeFollowed = (typeof OUTCOME_FOLLOWED)[number];

export const READY_BASES = ["observed", "forecast", "unknown"] as const;
export type ReadyBasis = (typeof READY_BASES)[number];

export type ErrorBand = {
  n: number;
  p50Sec: number | null;
  p90Sec: number | null;
};

/** A resposta de `GET /delivery/sinapse/outcomes/summary`. */
export type SinapseOutcomeSummaryDto = {
  from: string;
  to: string;
  truncated: boolean;
  decisions: number;
  final: number;
  open: number;
  followed: Record<OutcomeFollowed, number>;
  readyErrorByBasis: Record<ReadyBasis, ErrorBand>;
  arriveErrorByMatrixSource: Record<string, ErrorBand>;
  departError: ErrorBand;
  p80: { covered: number; total: number; rate: number | null };
  stops: {
    total: number;
    deliveredWithPhysicalTime: number;
    physicalTimeUnknown: number;
    cancelled: number;
    notDispatched: number;
  };
};

const DAY_MS = 24 * 60 * 60_000;

/**
 * O caminho do resumo para os ultimos `days` dias ate `now` (ao minuto: a
 * mesma janela nao muda de chave a cada segundo).
 */
export function summaryPath(days: OutcomeWindow, now: Date): string {
  const to = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const from = new Date(to.getTime() - days * DAY_MS);
  const query = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
  });
  return `/delivery/sinapse/outcomes/summary?${query.toString()}`;
}

/** Minutos com sinal: "+3", "-2", "0". */
export function signedMinutes(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes > 0) return `+${minutes}`;
  // `Math.round(-0.4)` e `-0`: sem sinal no zero.
  return String(minutes === 0 ? 0 : minutes);
}

export type TextRef = {
  key: string;
  params?: Record<string, string | number>;
};

/** A banda de erro: mediana e p90 em minutos, ou "sem caso". */
export function bandText(band: ErrorBand | undefined): TextRef {
  if (!band || band.n === 0 || band.p50Sec === null || band.p90Sec === null) {
    return { key: "settings.sinapseOutcome.noSample" };
  }
  return {
    key: "settings.sinapseOutcome.band",
    params: {
      p50: signedMinutes(band.p50Sec),
      p90: signedMinutes(band.p90Sec),
      n: band.n,
    },
  };
}

/** A faixa P80 contada, nunca percentual; sem caso, a frase de ausencia. */
export function p80Text(p80: SinapseOutcomeSummaryDto["p80"]): TextRef {
  if (p80.total === 0) return { key: "settings.sinapseOutcome.p80None" };
  return {
    key: "settings.sinapseOutcome.p80",
    params: { covered: p80.covered, total: p80.total },
  };
}

/** As fontes de matriz conhecidas primeiro, na ordem do catalogo. */
export function matrixSources(
  summary: SinapseOutcomeSummaryDto,
): Array<{ source: string; band: ErrorBand }> {
  const order = ["provider", "mixed", "estimate", "unknown"];
  return Object.entries(summary.arriveErrorByMatrixSource)
    .map(([source, band]) => ({
      source: order.includes(source) ? source : "unknown",
      band,
    }))
    .sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
}
