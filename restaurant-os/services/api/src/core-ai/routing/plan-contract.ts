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

/*
 * `QUALITY_LIMIT` e `LOAD_INCOMPATIBLE` (8.1, 27/09/2026) so nascem com as
 * travas opcionais do planejador ligadas (`PlanConfig.enforceQualityLimit`,
 * `PlanConfig.separateIncompatibleLoads`); desligadas — o padrao, e o que o
 * servico da Sinapse passa hoje —, nenhuma avaliacao os produz.
 */
export type ViolationCode =
  | 'CAPACITY'
  | 'MAX_STOPS'
  | 'NOT_READY'
  | 'NO_COURIER'
  | 'MISSING_ARC'
  | 'TIME_BUDGET'
  | 'QUALITY_LIMIT'
  | 'LOAD_INCOMPATIBLE';

export interface PlanViolation {
  code: ViolationCode;
  /** Texto legivel para o operador, em portugues, com os numeros que importam. */
  detail: string;
  stopId?: string;
  courierId?: string;
}

/*
 * O RELOGIO PARA NO PRIMEIRO ARCO AUSENTE (V3-AI01, 8.1, 27/09/2026).
 *
 * Sem o tempo de um trecho nao ha chegada ao fim dele — nem a nenhuma parada
 * depois. Ate 8.1 a avaliacao somava ZERO segundo no arco ausente e seguia
 * carimbando horas: no replan (unico caminho que mantem uma corrida com
 * MISSING_ARC — a de quem ja saiu), a doca mostraria "chegada ~HH:MM"
 * calculada sem o trecho. Agora, da parada do primeiro ARC_MISSING em
 * diante, `arriveAt`, `departAt` e `lateSec` sao `null` ("nao e
 * estimativa"), o trecho ausente tem `travelSecFromPrev: null` (como
 * `metersFromPrev` ja tinha), e a volta da corrida (`PlannedRun.returnAt`)
 * tambem fica sem hora. Trechos medidos DEPOIS do ausente continuam com a
 * duracao deles. Atraso desconhecido nao entra em `totalLateSec` (mesma
 * regra de "sem promessa, sem atraso contado").
 */
export interface PlannedStop {
  id: string;
  /** 1-based dentro da corrida. */
  sequence: number;
  /** `null` a partir do primeiro ARC_MISSING da corrida (ver acima). */
  arriveAt: string | null;
  /** Saida da parada (chegada + serviceSec); `null` quando `arriveAt` e `null`. */
  departAt: string | null;
  /**
   * Espera na loja atribuivel a esta parada: quanto o entregador esperou
   * alem do seu `availableAt` porque ESTA parada ainda nao estava pronta.
   * Zero quando a parada estava pronta ou quando nao ha `readyAt` (ausencia
   * nao vira espera).
   */
  waitSec: number;
  /**
   * Chegada alem de `promisedAt`; 0 sem promessa (sem promessa, sem atraso
   * contado); `null` sem chegada (a partir do primeiro ARC_MISSING).
   */
  lateSec: number | null;
  /** `null` so no trecho AUSENTE da matriz (nunca 0 por ausencia). */
  travelSecFromPrev: number | null;
  /** `null` quando a matriz nao tem metros para o arco (nunca 0 por ausencia). */
  metersFromPrev: number | null;
}

/*
 * MOTIVO COMO CODIGO (R2-B6, 27/09/2026).
 *
 * `reasons` sao frases em portugues com a hora ja formatada no fuso da
 * filial; o painel as mostrava cruas, e em en-US o operador lia portugues. O
 * codigo e o que o painel traduz: nome fechado + parametros crus (ids,
 * contagens e horas em ISO — o painel formata no fuso da filial). As frases
 * continuam em `reasons` para compatibilidade e para o registro.
 *
 * Catalogo fechado (params entre parenteses):
 *  - WAIT_READY (stopId, readyAt ISO): a saida espera a prontidao da parada;
 *  - WAIT_COURIER (courierId, availableAt ISO): o entregador so fica livre
 *    depois de agora;
 *  - COURIER_RETURN_OVERDUE (courierId, returnDueAt ISO): o retorno previsto
 *    ja passou e o entregador ainda esta em rota;
 *  - COURIER_AVAILABILITY_UNKNOWN (courierId): entregador sem hora de
 *    disponibilidade;
 *  - READY_UNKNOWN (stopId): prontidao desconhecida;
 *  - ARC_ESTIMATED (count): trechos da corrida cujo tempo veio de estimativa
 *    geodesica. O PLANEJADOR nao o emite: o servico da Sinapse o acrescenta
 *    depois de planejar (8.1), lendo o rotulo por celula da matriz
 *    (`DirectionalMatrix.cellSource`, de `mergeProviderBlocks`). Matriz sem
 *    rotulo (as de hoje em producao) nao produz o codigo; a fonte continua
 *    em `dataQuality.matrixSource`;
 *  - ARC_MISSING (fromStopId | 'origin', stopId): arco sem tempo na matriz;
 *    horarios dali em diante nao sao estimativa;
 *  - PREFIX_LOCKED (count): replan com prefixo executado copiado;
 *  - TIME_BUDGET (): orcamento de tempo esgotado ou busca cancelada;
 *  - NO_COURIER (): parada sem entregador que a receba;
 *  - DEPART_NOW (courierId, count): tudo pronto e entregador na loja;
 *  - STOP_UNPLACED (violation, stopId?): parada fora do plano por uma
 *    restricao (`violation` e o `ViolationCode`: CAPACITY, MAX_STOPS,
 *    NOT_READY, MISSING_ARC; QUALITY_LIMIT e LOAD_INCOMPATIBLE so com as
 *    travas opcionais ligadas — desde 8.5 pelas politicas ENFORCE e SEPARATE
 *    da filial; QUALITY_LIMIT leva `limitMinutes`);
 *  - QUALITY_LIMIT_WARN (stopId, minutesAfterReady, limitMinutes): com a
 *    politica WARN (padrao), a parada chegaria depois do limite de minutos
 *    depois de pronta que a loja declarou. O PLANEJADOR nao o emite: o
 *    servico o acrescenta depois de planejar (8.5). E aviso, nao restricao;
 *    nao e temperatura nem garantia sanitaria;
 *  - LOAD_INCOMPATIBLE_WARN (stopId, otherStopId, tags): com a politica WARN,
 *    duas paradas da mesma corrida com marcas de carga que a loja declarou
 *    incompativeis (`tags` separadas por virgula). Tambem do servico (8.5);
 *  - QUEUE_OUTSIDE_RUN (courierId, stopId): o entregador da corrida sugerida
 *    tem uma parada ATRIBUIDA a ele que ficou fora desta corrida. Aplicar o
 *    plano sairia sem ela, e a composicao da saida nao seria a da fila dele:
 *    a sugestao nao e aplicavel (8.7, PD2). Do servico, nunca do planejador.
 */
export type ReasonCodeName =
  | 'WAIT_READY'
  | 'WAIT_COURIER'
  | 'COURIER_RETURN_OVERDUE'
  | 'COURIER_AVAILABILITY_UNKNOWN'
  | 'READY_UNKNOWN'
  | 'ARC_ESTIMATED'
  | 'ARC_MISSING'
  | 'PREFIX_LOCKED'
  | 'TIME_BUDGET'
  | 'NO_COURIER'
  | 'DEPART_NOW'
  | 'STOP_UNPLACED'
  | 'QUALITY_LIMIT_WARN'
  | 'LOAD_INCOMPATIBLE_WARN'
  | 'QUEUE_OUTSIDE_RUN';

export interface ReasonCode {
  code: ReasonCodeName;
  params: Record<string, string | number>;
}

export interface PlannedRun {
  courierId: string;
  /** Saida da loja: max(availableAt do entregador, agora, prontidao de todas as paradas). */
  departAt: string;
  stops: PlannedStop[];
  /**
   * Volta a loja; `null` quando `returnToStore` esta desligado, quando o
   * arco de volta falta, ou quando o relogio da corrida parou num arco
   * ausente antes (a duracao da volta, se medida, continua em `returnSec`).
   */
  returnAt: string | null;
  returnSec: number | null;
  /** Soma dos trechos MEDIDOS (o ausente nao entra como zero: nao entra). */
  totalTravelSec: number;
  /** Soma dos atrasos CONHECIDOS (`lateSec` nulo nao entra). */
  totalLateSec: number;
  loadUnits: number;
  /** Explicacoes legiveis (espera por prontidao, prefixo bloqueado, arco ausente...). */
  reasons: string[];
  /**
   * Os mesmos motivos como codigo, PARALELOS a `reasons` (mesmo tamanho,
   * mesma ordem): `reasonCodes[i]` e o codigo de `reasons[i]`.
   */
  reasonCodes: ReasonCode[];
}

/** Chave estavel de um codigo (nome + params em ordem de chave), para tirar repetidos. */
export function reasonCodeKey(reason: ReasonCode): string {
  const params = Object.keys(reason.params)
    .sort()
    .map((key) => `${key}=${String(reason.params[key])}`)
    .join('&');
  return `${reason.code}?${params}`;
}

/** Lista sem repeticao (nome + params), na ordem da primeira ocorrencia. */
export function uniqueReasonCodes(
  reasons: readonly ReasonCode[],
): ReasonCode[] {
  const seen = new Set<string>();
  const out: ReasonCode[] = [];
  for (const reason of reasons) {
    const key = reasonCodeKey(reason);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code: reason.code, params: { ...reason.params } });
  }
  return out;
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
  /*
   * PROVENIENCIA E ROTEIRIZADOR (8.6). O PLANEJADOR nao os preenche: o
   * servico da Sinapse acrescenta depois de planejar, lendo o rotulo por
   * celula da matriz e o estado do adaptador. Opcionais: plano de antes, ou
   * matriz sem rotulo, nao os tem.
   */
  providerArcs?: number;
  estimatedArcs?: number;
  unreachableArcs?: number;
  matrixProvider?: {
    status: string;
    disabledBy: string | null;
    until: string | null;
    oldestCellAgeSec: number | null;
  };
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
