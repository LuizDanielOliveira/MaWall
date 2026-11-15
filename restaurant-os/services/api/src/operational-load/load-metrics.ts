/**
 * Carga operacional e risco (Fase 3) — núcleo PURO. Métrica de PIOR CASO
 * (p95/p99), não só média: é o que revela a cauda que trava o salão. Risk
 * determinístico e explicável a partir de contagens derivadas das projeções.
 */

export type LoadState = 'NORMAL' | 'ATTENTION' | 'OVERLOAD' | 'CRITICAL';

// Limiares (config por filial no futuro — hoje constantes, documentadas).
const THRESHOLDS = {
  attention: { pending: 6, late: 1, breached: 0 },
  overload: { pending: 12, late: 4, breached: 1 },
  critical: { pending: 20, late: 8, breached: 3 },
};

export interface LoadInput {
  pendingItems: number; // itens IN_PREPARATION
  lateItems: number; // prazos PENDING já vencidos
  breachedDeadlines: number; // prazos BREACHED
  prepDurations: number[]; // minutos de preparo (sent→ready) recentes
}

export interface LoadSnapshot {
  riskLevel: LoadState;
  pendingItems: number;
  lateItems: number;
  breachedDeadlines: number;
  prepP50: number | null;
  prepP90: number | null;
  prepP95: number | null;
  prepP99: number | null;
  sampleSize: number;
}

/** Percentil por interpolação linear (nearest-rank simplificado). */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return round1(sorted[0]);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const frac = rank - lo;
  return round1(sorted[lo] + (sorted[hi] - sorted[lo]) * frac);
}

export function computeRiskLevel(input: {
  pendingItems: number;
  lateItems: number;
  breachedDeadlines: number;
}): LoadState {
  const { pendingItems, lateItems, breachedDeadlines } = input;
  const hits = (t: { pending: number; late: number; breached: number }) =>
    pendingItems >= t.pending ||
    lateItems >= t.late ||
    breachedDeadlines >= t.breached;

  // breached=0 no nível attention significaria sempre-verdadeiro; trata à parte.
  if (
    pendingItems >= THRESHOLDS.critical.pending ||
    lateItems >= THRESHOLDS.critical.late ||
    breachedDeadlines >= THRESHOLDS.critical.breached
  ) {
    return 'CRITICAL';
  }
  if (hits(THRESHOLDS.overload)) return 'OVERLOAD';
  if (
    pendingItems >= THRESHOLDS.attention.pending ||
    lateItems >= THRESHOLDS.attention.late
  ) {
    return 'ATTENTION';
  }
  return 'NORMAL';
}

export function buildLoadSnapshot(input: LoadInput): LoadSnapshot {
  return {
    riskLevel: computeRiskLevel(input),
    pendingItems: input.pendingItems,
    lateItems: input.lateItems,
    breachedDeadlines: input.breachedDeadlines,
    prepP50: percentile(input.prepDurations, 50),
    prepP90: percentile(input.prepDurations, 90),
    prepP95: percentile(input.prepDurations, 95),
    prepP99: percentile(input.prepDurations, 99),
    sampleSize: input.prepDurations.length,
  };
}

/** `true` quando o nível indica sobrecarga (dispara overload.detected). */
export function isOverloaded(level: LoadState): boolean {
  return level === 'OVERLOAD' || level === 'CRITICAL';
}

interface SimEvent {
  eventType: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

/** Extrai durações de preparo (sent→ready, em min) do stream do Order. */
export function extractPrepDurations(events: SimEvent[]): number[] {
  const ordered = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const sentAt = new Map<string, Date>();
  const durations: number[] = [];

  for (const e of ordered) {
    if (e.eventType === 'order.sent') {
      const items =
        (e.payload.items as
          Array<{ orderItemId: string; status: string }> | undefined) ?? [];
      for (const item of items) {
        if (item.status === 'IN_PREPARATION')
          sentAt.set(item.orderItemId, e.occurredAt);
      }
    } else if (e.eventType === 'order.item.ready') {
      const ids = Array.isArray(e.payload.orderItemIds)
        ? (e.payload.orderItemIds as string[])
        : [];
      // Pronto pelo tempo (15/11/2026): o evento leva `readyHow`. So o
      // pronto da cozinha (`KITCHEN`) e o de antes do campo (ausente) sao
      // tempo de preparo medido; o confirmado pelo tempo e o marcado antes
      // dizem quando alguem confirmou. Esses fecham o item (o `sentAt` sai,
      // para um evento repetido nao virar duracao) sem gerar duracao.
      const readyHow = e.payload.readyHow;
      const kitchenTimed =
        readyHow === undefined || readyHow === null || readyHow === 'KITCHEN';
      for (const id of ids) {
        const sent = sentAt.get(id);
        if (sent) {
          if (kitchenTimed) {
            durations.push((e.occurredAt.getTime() - sent.getTime()) / 60000);
          }
          sentAt.delete(id);
        }
      }
    }
  }
  return durations;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
