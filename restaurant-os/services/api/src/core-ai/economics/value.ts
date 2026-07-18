/**
 * Camada econômica (Passo 3 / Fase A) — núcleo PURO. Dá um VALOR a cada
 * recomendação (tempo operacional protegido e, onde é diretamente estimável,
 * R$ de giro de mesa) e mede o valor REALIZADO a partir do desfecho observado
 * no mundo (`decisionData.outcome.perRef[].resolved`). É o que permite medir e
 * comunicar a IA por RESULTADO — "a Sinapse te poupou X min / R$ Y".
 *
 * Transparente e conservador de propósito: cada número tem uma base declarada e
 * o R$ usa só uma FRAÇÃO do ticket médio REAL da casa (nunca infla).
 */

export const ECONOMICS_VERSION = 1;

/** Minutos operacionais protegidos quando a recomendação se concretiza. */
export const UNIT_MINUTES: Record<string, number> = {
  table_service: 8, // cliente esperando atendido antes
  table_payment: 12, // conta fechada → a mesa gira mais cedo
  table_dirty: 10, // mesa liberada para o próximo grupo
  deadline_breach: 6, // prazo de cozinha priorizado
  ranking: 5,
  rank: 5,
  forecast: 5, // preparo antecipado do salão
  pattern: 5,
  stock: 15, // ruptura evitada com reposição a tempo
  menu: 4, // item problemático pausado/reposicionado sem fricção
};

/** Tipos que GIRAM mesa → abrem chance de um giro extra (protege receita). */
const TURN_KINDS = new Set(['table_payment', 'table_dirty']);
/** Fração conservadora do ticket médio atribuída ao giro liberado. */
const TURN_TICKET_FRACTION = 0.25;

export interface UnitValue {
  minutes: number;
  cents: number;
  basis: string;
}

export function unitValue(
  kind: string,
  avgTicketCents: number | null,
): UnitValue {
  const minutes = UNIT_MINUTES[kind] ?? 0;
  if (TURN_KINDS.has(kind) && avgTicketCents && avgTicketCents > 0) {
    return {
      minutes,
      cents: Math.round(avgTicketCents * TURN_TICKET_FRACTION),
      basis: 'giro de mesa (25% do ticket médio real)',
    };
  }
  return { minutes, cents: 0, basis: 'tempo operacional protegido' };
}

export interface OutcomeRefLike {
  kind?: string;
  resolved?: boolean;
}
export interface DecisionLike {
  outcome?: { perRef?: OutcomeRefLike[] } | null;
}

export interface EconomicsByKind {
  kind: string;
  observed: number;
  resolved: number;
  realizedMinutes: number;
  realizedCents: number;
}

export interface EconomicsReport {
  version: number;
  windowDays: number;
  avgTicketCents: number | null;
  observed: number; // recomendações com desfecho medível
  resolved: number; // as que se concretizaram no mundo
  hitRate: number | null;
  expectedMinutes: number; // valor se TODAS tivessem se concretizado
  realizedMinutes: number; // valor efetivamente concretizado
  expectedCents: number;
  realizedCents: number;
  byKind: EconomicsByKind[];
}

/**
 * Agrega o valor esperado × realizado a partir dos desfechos observados de um
 * lote de decisões (puro, determinístico). "observed" = refs com desfecho
 * medido; "resolved" = as que a situação de fato resolveu.
 */
export function aggregateEconomics(
  decisions: DecisionLike[],
  avgTicketCents: number | null,
  windowDays: number,
): EconomicsReport {
  const byKind = new Map<string, EconomicsByKind>();
  let observed = 0;
  let resolved = 0;
  let expectedMinutes = 0;
  let realizedMinutes = 0;
  let expectedCents = 0;
  let realizedCents = 0;

  for (const decision of decisions) {
    const perRef = decision.outcome?.perRef;
    if (!Array.isArray(perRef)) continue;
    for (const ref of perRef) {
      const kind = ref.kind ?? 'other';
      const unit = unitValue(kind, avgTicketCents);
      // Só conta o que TEM valor operacional atribuível (evita ruído de refs
      // agregadas como salon: que não representam uma ação pontual).
      if (unit.minutes === 0 && unit.cents === 0) continue;

      const bucket = byKind.get(kind) ?? {
        kind,
        observed: 0,
        resolved: 0,
        realizedMinutes: 0,
        realizedCents: 0,
      };
      bucket.observed += 1;
      observed += 1;
      expectedMinutes += unit.minutes;
      expectedCents += unit.cents;
      if (ref.resolved) {
        bucket.resolved += 1;
        bucket.realizedMinutes += unit.minutes;
        bucket.realizedCents += unit.cents;
        resolved += 1;
        realizedMinutes += unit.minutes;
        realizedCents += unit.cents;
      }
      byKind.set(kind, bucket);
    }
  }

  return {
    version: ECONOMICS_VERSION,
    windowDays,
    avgTicketCents: avgTicketCents ?? null,
    observed,
    resolved,
    hitRate:
      observed > 0 ? Math.round((resolved / observed) * 100) / 100 : null,
    expectedMinutes,
    realizedMinutes,
    expectedCents,
    realizedCents,
    byKind: [...byKind.values()].sort(
      (a, b) => b.realizedMinutes - a.realizedMinutes,
    ),
  };
}

/** Ticket médio real da casa (média ponderada por amostra dos períodos). */
export function overallAvgTicketCents(
  ticketByDaypart:
    | Record<string, { avgCents: number; sample: number }>
    | undefined,
): number | null {
  if (!ticketByDaypart) return null;
  let weighted = 0;
  let total = 0;
  for (const v of Object.values(ticketByDaypart)) {
    if (v.avgCents > 0 && v.sample > 0) {
      weighted += v.avgCents * v.sample;
      total += v.sample;
    }
  }
  return total > 0 ? Math.round(weighted / total) : null;
}
