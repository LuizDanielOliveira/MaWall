import {
  IsIn,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { MatrixSource } from '../routing/directional-matrix';
import type { PlanStatus, ReasonCodeName } from '../routing/plan-contract';
import type { QualityLevel } from './arrival-quality';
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

export type SinapseArrivalMode = 'OBSERVE' | 'ASSIST';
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

export interface SinapsePlannedStopDto {
  id: string;
  sequence: number;
  arriveAt: string;
  departAt: string;
  waitSec: number;
  lateSec: number;
  travelSecFromPrev: number;
  metersFromPrev: number | null;
}

export interface SinapsePlannedRunDto {
  courierId: string;
  departAt: string;
  returnAt: string | null;
  totalTravelSec: number;
  totalLateSec: number;
  loadUnits: number;
  reasons: string[];
  /** Paralelo a `reasons`: `reasonCodes[i]` e o codigo de `reasons[i]`. */
  reasonCodes: SinapseReasonCodeDto[];
  stops: SinapsePlannedStopDto[];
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
  };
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
}

export interface SinapseStopDto {
  id: string;
  readyAt: string | null;
  readyBasis: ReadyBasis;
  promisedAt: string | null;
  quality: QualityLevel;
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
}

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
