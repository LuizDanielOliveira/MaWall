import {
  IsIn,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { MatrixSource } from '../routing/directional-matrix';
import type { PlanStatus, ReasonCodeName } from '../routing/plan-contract';
import type {
  QualityConfidence,
  QualityLevel,
  QualitySource,
} from './arrival-quality';
import type { OperatorAction } from './decision-log';
import type { ReadyBasis } from './arrival-data.service';

/**
 * CONTRATO HTTP DA SINAPSE CHEGADA — fechado com a frente do painel.
 *
 * Os nomes abaixo sao lidos pela doca e pelo KDS; mudar um deles quebra a
 * tela em silencio. `stops[].id` e `runs[].stops[].id` sao `DeliveryOrder.id`:
 * o painel ja tem nome, endereco e telefone pelo map-snapshot, e nada disso
 * viaja por aqui.
 */

export type SinapseArrivalMode = 'OFF' | 'OBSERVE' | 'ASSIST';
export type SinapseSuggestionKind =
  'DEPART_NOW' | 'WAIT_FOR_READY' | 'NO_COURIER';

/**
 * MOTIVO COMO CODIGO (R2-B6, 27/09/2026) — o que o painel traduz. `code` e
 * um nome do catalogo fechado em `plan-contract.ts` (`ReasonCodeName`);
 * `params` leva ids, contagens e horas em ISO (o painel formata no fuso da
 * filial). As frases em portugues continuam em `reasons`. Registro gravado
 * antes deste campo volta com `reasonCodes: []`: sem codigo, o painel cai
 * para `reasons`.
 */
export type SinapseReasonCode = ReasonCodeName;

export interface SinapseReasonCodeDto {
  code: SinapseReasonCode;
  params: Record<string, string | number>;
}

/**
 * `arriveAt`, `departAt` e `lateSec` sao `null` a partir do primeiro
 * ARC_MISSING da corrida, e `travelSecFromPrev` e `null` no trecho ausente
 * (8.1): sem o trecho nao ha hora que seja estimativa. `planRuns` nunca
 * entrega corrida assim — so o replan de quem ja saiu —, mas o contrato diz
 * a verdade para quando entregar. A doca ja le `null` como "sem previsao".
 */
export interface SinapsePlannedStopDto {
  id: string;
  sequence: number;
  arriveAt: string | null;
  departAt: string | null;
  waitSec: number;
  lateSec: number | null;
  travelSecFromPrev: number | null;
  metersFromPrev: number | null;
}

export interface SinapsePlannedRunDto {
  courierId: string;
  departAt: string;
  returnAt: string | null;
  totalTravelSec: number;
  totalLateSec: number;
  loadUnits: number;
  /**
   * A CARGA COM A UNIDADE E O LIMITE (8.4, V3-AI03): `load` de `limit` itens
   * (aprox.: soma das quantidades, nao volume nem peso) e `stops` de
   * `maxStops` paradas, com a fonte de cada limite (cadastro do entregador,
   * padrao da filial ou do sistema). `null` quando o entregador da corrida
   * nao esta no retrato atual (registro reutilizado de outra frota).
   */
  capacity: SinapseRunCapacityDto | null;
  reasons: string[];
  /** Paralelo a `reasons`: `reasonCodes[i]` e o codigo de `reasons[i]`. */
  reasonCodes: SinapseReasonCodeDto[];
  stops: SinapsePlannedStopDto[];
}

export interface SinapseRunCapacityDto {
  unit: 'ITEMS_APPROX';
  load: number;
  limit: number;
  limitSource: 'COURIER' | 'BRANCH' | 'SYSTEM';
  stops: number;
  maxStops: number;
  maxStopsSource: 'COURIER' | 'BRANCH' | 'SYSTEM';
}

export interface SinapsePlanDto {
  id: string;
  status: PlanStatus;
  runs: SinapsePlannedRunDto[];
  unassigned: Array<{ id: string; reason: string }>;
  violations: Array<{
    code: string;
    detail: string;
    stopId?: string;
    courierId?: string;
  }>;
  dataQuality: {
    matrixSource: MatrixSource;
    missingArcs: number;
    stopsWithoutReadyAt: number;
    stopsWithoutPromise: number;
    /** Arcos por fonte e o roteirizador (8.6); ausentes em plano anterior. */
    providerArcs?: number;
    estimatedArcs?: number;
    unreachableArcs?: number;
    matrixProvider?: {
      status: string;
      disabledBy: string | null;
      until: string | null;
      oldestCellAgeSec: number | null;
    };
  };
}

/**
 * O QUE SEGURA A SAIDA, por fonte (V3-AI04, 8.1). Nao e motivo para o painel
 * traduzir (isso e `reasonCodes`); e o fato estruturado que o botao de
 * despachar (8.7), a dica da cozinha e o resultado (8.8) vao ler:
 *  - KITCHEN_FORECAST: prontidao PREVISTA para depois de agora (`at`);
 *  - KITCHEN_FORECAST_EXPIRED: a previsao ja passou (`at` <= agora) e a
 *    comanda nao foi vista pronta — previsao vencida nao e prontidao;
 *  - KITCHEN_UNKNOWN: sem hora de prontidao;
 *  - COURIER_RETURN_FORECAST: entregador na rua, retorno previsto (`at`);
 *  - COURIER_RETURN_OVERDUE: retorno previsto ja passou e ele nao voltou;
 *  - COURIER_UNKNOWN: entregador sem hora de disponibilidade;
 *  - QUEUE_OUTSIDE_RUN (8.7): o entregador tem parada atribuida fora desta
 *    corrida (`stopId`); aplicar sairia sem ela, e a saida recusaria a
 *    composicao (PD2).
 */
export type SinapseBlockerKind =
  | 'KITCHEN_FORECAST'
  | 'KITCHEN_FORECAST_EXPIRED'
  | 'KITCHEN_UNKNOWN'
  | 'COURIER_RETURN_FORECAST'
  | 'COURIER_RETURN_OVERDUE'
  | 'COURIER_UNKNOWN'
  | 'QUEUE_OUTSIDE_RUN';

export interface SinapseSuggestionBlockerDto {
  kind: SinapseBlockerKind;
  stopId?: string;
  courierId?: string;
  /** ISO da previsao a que o bloqueio se refere, quando ha uma. */
  at?: string;
}

export interface SinapseSuggestionDto {
  kind: SinapseSuggestionKind;
  courierId: string | null;
  stopIds: string[];
  departAt: string | null;
  waitingForStopIds: string[];
  reasons: string[];
  /**
   * Os motivos da sugestao como codigo, SEM repeticao (nome + params), na
   * ordem da primeira ocorrencia. Nao e paralelo a `reasons`: a corrida e a
   * sugestao podem dizer a mesma coisa com frases diferentes (a espera pela
   * mesma parada), e o codigo aparece uma vez.
   */
  reasonCodes: SinapseReasonCodeDto[];
  /**
   * A sugestao PODE ser aplicada como esta (8.1; desenho §3.6): modo ASSIST,
   * DEPART_NOW (toda parada com prontidao OBSERVADA e entregador presente
   * por fato) e plano dentro da validade. Registro gravado antes deste campo
   * volta `false`: a regra antiga aceitava previsao, e nao se prova o
   * contrario depois.
   */
  applicable: boolean;
  /**
   * O que segura a corrida sugerida, na ordem das paradas e depois o
   * entregador; vazio em DEPART_NOW. Sugestao sem corrida (NO_COURIER,
   * espera sem corrida) tem lista vazia: o que falta ali e restricao do
   * plano, dita em `reasonCodes` (STOP_UNPLACED, NO_COURIER).
   */
  blockers: SinapseSuggestionBlockerDto[];
}

export interface SinapseStopDto {
  id: string;
  readyAt: string | null;
  readyBasis: ReadyBasis;
  /**
   * A previsao de prontidao ja venceu e o pedido ainda nao esta pronto
   * (8.2). `readyAt` fica preso em "agora" (arredondado ao minuto) e so este
   * sinal diz que a hora e de uma previsao vencida — a tela escreve
   * "previsao vencida, ainda em preparo", nunca "pronto ~HH:MM".
   */
  forecastExpired: boolean;
  promisedAt: string | null;
  /** O nivel de RISCO na chegada (nao confianca): LOW, ATTENTION, HIGH ou UNKNOWN. */
  quality: QualityLevel;
  /** De onde o nivel veio e com que numeros (8.5, V3-AI06). */
  qualityDetail: SinapseQualityDetailDto;
}

/**
 * O RISCO NA CHEGADA POR EXTENSO (Entregas V3 8.5, V3-AI06). Sem regra da
 * loja: `{level: 'UNKNOWN', source: 'NONE', limitMinutes: null,
 * observedIssueRate: null}` — "nao sabemos" e resposta. Com regra:
 * `source: 'CONFIG'`, o limite declarado e quantos minutos depois de pronto a
 * parada chegaria. `observedIssueRate` so existe com `minSamples`
 * observacoes na faixa; nesta versao nao ha fonte de ocorrencias, entao ele e
 * sempre `null` e `sampleSize` 0. Nada aqui e temperatura, percentual
 * inventado ou garantia sanitaria.
 */
export interface SinapseQualityDetailDto {
  level: QualityLevel;
  source: QualitySource;
  confidence: QualityConfidence;
  limitMinutes: number | null;
  minutesAfterReady: number | null;
  sampleSize: number;
  minSamples: number;
  observedIssueRate: number | null;
  /** Marcas que a loja declarou incompativeis DENTRO desta parada. */
  incompatibleTags: string[];
}

export interface SinapseDeparturesResponseDto {
  mode: SinapseArrivalMode;
  basedOnNow: string;
  computedAt: string;
  expiresAt: string;
  decisionId: string | null;
  plan: SinapsePlanDto | null;
  suggestion: SinapseSuggestionDto | null;
  stops: SinapseStopDto[];
  missing: string[];
}

export interface SinapseDecisionActionResponseDto {
  decisionId: string;
  operatorAction: OperatorAction;
  overrideReason: string | null;
}

export interface SinapseDepartureHintDto {
  orderId: string;
  deliveryId: string;
  courierId: string | null;
  departAt: string;
  readyBy: string;
  runStopCount: number;
  blocking: boolean;
  /**
   * QUEM SEGURA A SAIDA DA CORRIDA agora (8.2, V3-AI04 item 5):
   *  - `COURIER`: o entregador nao esta na loja e e ele a restricao mais
   *    tardia — retorno vencido, retorno previsto depois da cozinha, ou sem
   *    hora de retorno;
   *  - `KITCHEN`: o entregador esta presente (ou chega antes) e a corrida
   *    espera prato;
   *  - `UNKNOWN`: o entregador volta numa hora prevista e a cozinha nao tem
   *    hora comparavel (sem hora ou previsao vencida): nao se afirma quem.
   * `blocking` continua dizendo se ESTE pedido e dos que a doca espera.
   */
  blockedBy: SinapseHintBlockedBy;
}

export type SinapseHintBlockedBy = 'KITCHEN' | 'COURIER' | 'UNKNOWN';

export interface SinapseDepartureHintsResponseDto {
  basedOnNow: string;
  expiresAt: string;
  hints: SinapseDepartureHintDto[];
}

export const SINAPSE_OPERATOR_ACTIONS = [
  'ACCEPTED',
  'OVERRIDDEN',
  'IGNORED',
] as const satisfies readonly OperatorAction[];

export const SINAPSE_OVERRIDE_REASON_MAX = 200;

export class SinapseDecisionActionDto {
  @IsIn(SINAPSE_OPERATOR_ACTIONS)
  action!: OperatorAction;

  /** Obrigatorio quando `action` e OVERRIDDEN; ignorado nas outras. */
  @ValidateIf((dto: SinapseDecisionActionDto) => dto.action === 'OVERRIDDEN')
  @IsString()
  @MinLength(1)
  @MaxLength(SINAPSE_OVERRIDE_REASON_MAX)
  overrideReason?: string;
}
