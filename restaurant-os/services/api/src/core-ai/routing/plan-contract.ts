import type { MatrixSource } from './directional-matrix';

/**
 * CONTRATO DO PLANO DE CORRIDAS (Sinapse Chegada) — so tipos e comparadores.
 *
 * O plano e um DOCUMENTO: quem o le (painel, dispatcher, replan) precisa
 * saber de onde veio cada numero e o que faltou. Por isso ele carrega
 * versao, a entrada que o gerou (`inputsVersion`), status honesto, a lista do
 * que NAO coube e por que, e a qualidade dos dados que o alimentaram.
 *
 * Objetivo LEXICOGRAFICO, nunca soma ponderada: (1) violacoes duras, (2)
 * atraso total contra a promessa, (3) tempo de viagem + tempo ocioso. Somar
 * minutos de atraso com metros e reais por pesos arbitrarios produz um numero
 * que ninguem consegue explicar ao operador ("por que trocou a ordem?"); a
 * ordem lexicografica responde: "porque atrasava menos" ou "porque, sem
 * atrasar ninguem, roda menos".
 */

export const PLAN_VERSION = 1 as const;

export type PlanStatus = 'FEASIBLE' | 'PARTIAL' | 'INFEASIBLE';

export type ViolationCode =
  | 'CAPACITY'
  | 'MAX_STOPS'
  | 'NOT_READY'
  | 'NO_COURIER'
  | 'MISSING_ARC'
  | 'TIME_BUDGET';

export interface PlanViolation {
  code: ViolationCode;
  /** Texto legivel para o operador, em portugues, com os numeros que importam. */
  detail: string;
  stopId?: string;
  courierId?: string;
}

export interface PlannedStop {
  id: string;
  /** 1-based dentro da corrida. */
  sequence: number;
  arriveAt: string;
  /** Saida da parada (chegada + serviceSec). */
  departAt: string;
  /**
   * Espera na loja atribuivel a esta parada: quanto o entregador esperou
   * alem do seu `availableAt` porque ESTA parada ainda nao estava pronta.
   * Zero quando a parada estava pronta ou quando nao ha `readyAt` (ausencia
   * nao vira espera).
   */
  waitSec: number;
  /** Chegada alem de `promisedAt`; 0 sem promessa (sem promessa, sem atraso contado). */
  lateSec: number;
  travelSecFromPrev: number;
  /** `null` quando a matriz nao tem metros para o arco (nunca 0 por ausencia). */
  metersFromPrev: number | null;
}

export interface PlannedRun {
  courierId: string;
  /** Saida da loja: max(availableAt do entregador, agora, prontidao de todas as paradas). */
  departAt: string;
  stops: PlannedStop[];
  /** Volta a loja; `null` quando `returnToStore` esta desligado. */
  returnAt: string | null;
  returnSec: number | null;
  totalTravelSec: number;
  totalLateSec: number;
  loadUnits: number;
  /** Explicacoes legiveis (espera por prontidao, prefixo bloqueado, arco estimado...). */
  reasons: string[];
}

export interface PlanObjective {
  hardViolations: number;
  totalLateSec: number;
  totalTravelSec: number;
  /** Tempo parado na loja esperando prontidao (soma por corrida). */
  totalIdleSec: number;
}

export interface PlanAlternative {
  label: string;
  objective: PlanObjective;
  runs: PlannedRun[];
}

export interface UnassignedStop {
  id: string;
  reason: string;
}

export interface PlanDataQuality {
  matrixSource: MatrixSource;
  missingArcs: number;
  stopsWithoutReadyAt: number;
  stopsWithoutPromise: number;
}

export interface RunPlan {
  /** Hash deterministico das entradas + semente. Mesma pergunta, mesmo id. */
  id: string;
  version: typeof PLAN_VERSION;
  computedAt: string;
  /** O "agora" que o chamador passou; toda hora do plano e relativa a ele. */
  basedOnNow: string;
  expiresAt: string;
  /** sha256 canonico de stops/couriers/matrix.computedAt/config. */
  inputsVersion: string;
  /**
   * FEASIBLE: tudo atribuido, zero violacoes duras, busca concluida.
   * PARTIAL: o plano vale mas esta incompleto — orcamento/cancelamento cortou a
   *   busca, ou paradas ficaram de fora por dado ausente (MISSING_ARC).
   * INFEASIBLE: ao menos uma parada nao cabe por restricao dura (capacidade,
   *   maxStops, prontidao, sem entregador). INFEASIBLE vence PARTIAL.
   */
  status: PlanStatus;
  runs: PlannedRun[];
  unassigned: UnassignedStop[];
  violations: PlanViolation[];
  objective: PlanObjective;
  /** Ate 3, ordenadas da melhor para a pior; nunca inclui o plano principal. */
  alternatives: PlanAlternative[];
  dataQuality: PlanDataQuality;
  /** true quando veio de `replanRemaining`: o prefixo executado foi copiado, nao recalculado. */
  executedPrefixLocked: boolean;
}

/**
 * Comparacao lexicografica do objetivo. Negativo quando `a` e melhor.
 * Tolerancia de 1e-6 s para nao tratar ruido de ponto flutuante como
 * melhoria estrita (a busca local so aceita melhoria ESTRITA, e ruido
 * viraria um laco que "melhora" para sempre).
 */
export function compareObjective(a: PlanObjective, b: PlanObjective): number {
  if (a.hardViolations !== b.hardViolations) {
    return a.hardViolations - b.hardViolations;
  }
  const late = a.totalLateSec - b.totalLateSec;
  if (Math.abs(late) > 1e-6) return late;
  const travel =
    a.totalTravelSec + a.totalIdleSec - (b.totalTravelSec + b.totalIdleSec);
  if (Math.abs(travel) > 1e-6) return travel;
  return 0;
}

export function emptyObjective(): PlanObjective {
  return {
    hardViolations: 0,
    totalLateSec: 0,
    totalTravelSec: 0,
    totalIdleSec: 0,
  };
}

export function addObjective(
  a: PlanObjective,
  b: PlanObjective,
): PlanObjective {
  return {
    hardViolations: a.hardViolations + b.hardViolations,
    totalLateSec: a.totalLateSec + b.totalLateSec,
    totalTravelSec: a.totalTravelSec + b.totalTravelSec,
    totalIdleSec: a.totalIdleSec + b.totalIdleSec,
  };
}
