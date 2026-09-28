import type {
  CollectBlocker,
  CollectBlockerCode,
  DeliveryRunCollectBlock,
  StopPlanKind,
} from './delivery-run-collect';
import type {
  DeliveryIncidentKind,
  DeliveryIncidentStatus,
} from './delivery-incident';
import type {
  DoorPaymentOutcome,
  DoorPaymentPart,
  DoorPaymentReasonCode,
} from './door-payment';

/**
 * OS TIPOS DO RECOLHIMENTO COM PORTA E OCORRENCIA — so tipos e constantes
 * (Entregas V3, incremento 4, passo 4.0).
 *
 * `delivery-run-collect.ts` continua exatamente como esta: o plano novo
 * (§1.6) entra nele no passo 4.3/4.4/4.5. Este arquivo fixa ANTES o
 * vocabulario que aquele plano vai usar, para que o servico, o DTO e a web
 * crescam contra o mesmo contrato. Nenhuma funcao mora aqui — o resumo do
 * recolhimento continua tendo um calculador so (FIN06).
 */

/**
 * OS TIPOS NOVOS DE PARADA NO PLANO (§1.6), na ordem em que o plano os
 * decide depois de `SETTLED` e `CANCELLED`:
 *
 *   - `GOODS_RETURN`: `DISPATCHED` com `attemptEndedAt` — a mercadoria volta
 *     para a loja; nenhum dinheiro se move;
 *   - `DOUBLE_PAID`: pre-pago comprovado E a declaracao tem partes recebidas —
 *     o dinheiro declarado vai para CUSTODIA (`CashMovement IN` que nao e
 *     receita), com ocorrencia `PAYMENT_CONFLICT` (D3);
 *   - `PARTIAL`: declaracao `PARTIAL` — a conta fica aberta (PARTIALLY_PAID)
 *     e `settledAt` continua nulo.
 *
 * `NOT_RECEIVED` ja existe em `StopPlanKind`; o que muda e que ele passa a
 * nascer da DECLARACAO, sem resolucao do operador (`NotReceivedSource`).
 */
export const DOOR_STOP_PLAN_KINDS = [
  'GOODS_RETURN',
  'DOUBLE_PAID',
  'PARTIAL',
] as const;
export type DoorStopPlanKind = (typeof DOOR_STOP_PLAN_KINDS)[number];

/** O `StopPlanKind` de hoje mais os tres novos. */
export type StopPlanKindV2 = StopPlanKind | DoorStopPlanKind;

/** De onde veio um `NOT_RECEIVED`: do operador (hoje) ou da declaracao (auto). */
export const NOT_RECEIVED_SOURCES = ['OPERATOR', 'DECLARATION'] as const;
export type NotReceivedSource = (typeof NOT_RECEIVED_SOURCES)[number];

/**
 * O BLOQUEIO NOVO: parada `DISPATCHED` com ocorrencia aberta que nao e de
 * pagamento, sem decisao do operador. Resolve-se no proprio recolhimento com
 * `outcome: 'GOODS_RETURNED'`.
 */
export const INCIDENT_OPEN_BLOCKER = 'INCIDENT_OPEN' as const;
export type CollectBlockerCodeV2 =
  CollectBlockerCode | typeof INCIDENT_OPEN_BLOCKER;
export type CollectBlockerV2 = Omit<CollectBlocker, 'code'> & {
  code: CollectBlockerCodeV2;
};

/**
 * O `outcome` explicito da resolucao do operador (`DeliveryRunResolutionDto`).
 * O encoding antigo — resolucao sem forma = nao recebido — continua valendo
 * para clientes antigos.
 */
export const COLLECT_RESOLUTION_OUTCOMES = [
  'NOT_RECEIVED',
  'GOODS_RETURNED',
] as const;
export type CollectResolutionOutcome =
  (typeof COLLECT_RESOLUTION_OUTCOMES)[number];

/** A ultima revisao da declaracao da tentativa atual, como o plano a le. */
export type RunStopDeclarationInput = {
  id: string;
  revision: number;
  outcome: DoorPaymentOutcome;
  reasonCode: DoorPaymentReasonCode | null;
  parts: DoorPaymentPart[];
  receivedCents: number;
  cashAmountCents: number;
  cashTenderedCents: number | null;
  changeCents: number;
};

/** Os tres campos que `RunStopInput` ganha (§1.6). */
export type RunStopDoorFields = {
  declaration: RunStopDeclarationInput | null;
  attemptEndedAt: Date | null;
  openIncidents: ReadonlyArray<{
    id: string;
    kind: DeliveryIncidentKind;
    status: DeliveryIncidentStatus;
  }>;
};

/**
 * O motivo gravado no `CashMovement IN` de custodia. Mora em `cash-custody.ts`
 * (4.4), o unico escritor; este contrato o reexporta para nao haver dois.
 */
export { DELIVERY_CUSTODY_REASON } from '../cash-registers/cash-custody';

export type CollectCustodyLine = {
  deliveryId: string;
  incidentId: string | null;
  amountCents: number;
};

export type CollectPartialLine = {
  deliveryId: string;
  receivedCents: number;
  openCents: number;
};

export type CollectNotReceivedLine = {
  deliveryId: string;
  openCents: number;
  source: NotReceivedSource;
  reasonCode: DoorPaymentReasonCode | null;
};

export type CollectGoodsReturnLine = {
  deliveryId: string;
  incidentId: string | null;
};

/**
 * A PARADA NA RUA COM OCORRENCIA ABERTA (Entregas V3 4.8): a mesma do
 * bloqueio `INCIDENT_OPEN`, com o DINHEIRO dela no resumo. Enquanto ninguem
 * diz o que houve, a parada ainda na rua soma o que ela receberia —
 * `cashCents` e a parte de `expectedCashCents` que e DELA (as partes em
 * dinheiro, mais custodia se houvesse). Com a resolucao `GOODS_RETURNED` a
 * comida volta e esse dinheiro sai do esperado; a tela projeta o numero do
 * botao com ESTE valor (`projectedExpectedCashCents`), sem somar nada por
 * conta propria, e o comando confere contra o plano com a mesma resolucao.
 * Se a parada estiver tambem em `unknown`, a volta a tira de la.
 */
export type CollectIncidentOpenLine = {
  deliveryId: string;
  incidentIds: string[];
  cashCents: number;
};

/**
 * O QUE O BLOCO `collect` GANHA. `expectedCashCents` passa a ser
 * `cashSalesCents + changeFundCents + custodyCents`, e os tres continuam
 * informados SEPARADOS: custodia nunca e venda. Na web os campos entram
 * opcionais.
 */
export type DeliveryRunCollectBlockDoorFields = {
  custodyCents: number;
  custody: CollectCustodyLine[];
  partial: CollectPartialLine[];
  notReceived: CollectNotReceivedLine[];
  goodsToReturn: CollectGoodsReturnLine[];
  incidentOpen: CollectIncidentOpenLine[];
};

export type DeliveryRunCollectBlockV2 = Omit<
  DeliveryRunCollectBlock,
  'blockers'
> & { blockers: CollectBlockerV2[] } & DeliveryRunCollectBlockDoorFields;

/** `summaryVersionOf` passa a `v: 2` com declaracao, tentativa e ocorrencias. */
export const COLLECT_SUMMARY_VERSION_V2 = 2 as const;

/**
 * POR QUE O ACERTO FICOU PENDENTE, com os dois motivos novos. A ORDEM desta
 * lista e a precedencia quando mais de um vale: caixa fechado >
 * nao recebido > recebido em parte > conflito em aberto. O detalhe completo
 * mora nas ocorrencias.
 */
export const SETTLEMENT_PENDING_REASONS_V2 = [
  'CASH_REGISTER_CLOSED',
  'STOP_NOT_RECEIVED',
  'STOP_PARTIALLY_RECEIVED',
  'STOP_PAYMENT_CONFLICT_OPEN',
] as const;
export type SettlementPendingReasonV2 =
  (typeof SETTLEMENT_PENDING_REASONS_V2)[number];

/**
 * D7 — O MOTOBOY E LIBERADO mesmo com acerto pendente: presenca e dinheiro sao
 * coisas separadas, e a pendencia fica visivel na corrida e na Central. A
 * alternativa (`HOLD`) exige decisao do dono.
 */
export const COURIER_RELEASE_ON_PENDING_SETTLEMENT = 'RELEASE' as const;
export type CourierReleasePolicy = 'RELEASE' | 'HOLD';
