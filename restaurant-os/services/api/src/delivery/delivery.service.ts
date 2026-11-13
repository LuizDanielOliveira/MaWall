import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  PreconditionFailedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { effectiveActorId } from '../auth/effective-actor';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  BillStatus,
  OrderOrigin,
  CourierStatus,
  type CourierPayModel,
  KitchenTicketStatus,
  OrderChannel,
  PaymentMethod,
  Prisma,
  type DeliveryStatus,
} from '@prisma/client';
import {
  formatMoney,
  parseExplicitInstant,
  resolveBranchDateRange,
} from '@restaurant-os/money-core';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockCourierForShare,
  lockCourierForNoKeyUpdate,
  lockDeliveriesInIdOrder,
  lockDeliveryForUpdate,
  lockOpenCashRegisterForPayment,
} from '../database/transaction-locks';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { normalizeIdempotencyKey } from '../domain-events/idempotency-key';
import { haversineMeters } from '../core-ai/routing/route-optimizer';
import { lateDeliveries } from '../core-ai/routing/delivery-intel';
import { DeliveryMapIntel } from './delivery-map-intel';
import {
  courierPayConfigured,
  courierPayForDelivery,
  courierPayTotal,
  type CourierPayResult,
  type CourierPayTotal,
} from './courier-pay';
import { positionIsFresh, returnIsLate } from './courier-run';
import { measureRouteDistance } from './delivery-distance.service';
import { computeDeliveryPromise } from './delivery-promise';
import {
  DELIVERY_NOTE_MAX_LENGTH,
  deliveryFulfillmentNote,
} from './delivery-fulfillment-note';
import { ITEM_NOTE_MAX_LENGTH } from '../orders/dto/optional-text';
import { RoutingProvider, type RouteOption } from './routing-provider';
import { GeocodingProvider } from './geocoding-provider';
import { AddressSearchService } from './address-search.service';
import { validAddressCoordinate } from './mapbox-address-precision';
import {
  DEFAULT_DELIVERY_CONFIG,
  feeForDistance,
  normalizeConfig,
  type DeliveryConfig,
} from './delivery-zones';

import {
  boxRadiusKm,
  classifyAddress,
  hasServiceArea,
  serviceAreaFromPlace,
} from './service-area';
import {
  DirectOrderService,
  type DirectOrderInput,
  type PanelPaymentIntentInput,
} from '../orders/direct-order.service';
import { doorPaymentMethodOf } from './door-payment-method';
import { BillsService } from '../bills/bills.service';
import {
  recordCustodyInWithin,
  type CustodyInInput,
} from '../cash-registers/cash-custody';
import { StockService } from '../inventory/stock.service';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { JwtPayload } from '../auth/auth.types';
import {
  AuditLogService,
  type CreateAuditLogInput,
} from '../audit/audit.service';
import { MetricsService } from '../observability/metrics.service';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import { RefundIntentService } from '../payments/refund-intent.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { systemDomainActor, userDomainActor } from '../auth/domain-actor';
import type { StockActor } from '../inventory/stock.service';
import {
  DeliveryPhysicalCompletion,
  type PhysicalEffectsOutcome,
  type PhysicalEffectsSource,
} from './physical-completion';
import {
  findPendingPhysicalEffects,
  type PendingPhysicalEffect,
} from './physical-completion-selector';
import {
  MAX_TENTATIVAS,
  codigoPendente,
  decidirCodigoDaPorta,
  sortearCodigoDaPorta,
  type DecisaoDoCodigo,
} from './delivery-door-code';
import { stopPayment } from './courier-stop-payment';
import { doorPaymentView, type DoorPaymentView } from './door-payment';
import {
  declarationOfAttempt,
  DOOR_POLICY_BRANCH_SELECT,
  doorPaymentRelease,
  LATEST_DOOR_DECLARATION,
  needsTicketCharges,
  policyForStop,
  readDoorPaymentFacts,
  type DoorDeclarationRecord,
} from './door-payment-read';
import {
  cancelStopIncidentsWithin,
  incidentNotice,
  type IncidentNotice,
} from './delivery-incident-write';
import { notifyIncidentsAfterCommit } from './delivery-incident.service';
import { readActiveIncidentOverview } from './delivery-incident-overview';
import { ACTIVE_INCIDENT_STATUSES } from './delivery-incident';
import {
  applyDeliveryCancellation,
  cancelDeliveryWithin,
  releaseCourierIfIdle,
  ROUTE_LEG_RESET,
  type CancelDeliveryOutcome,
  type CancelDeliveryReason,
  type CancelDeliveryScope,
} from './cancel-delivery-within';
import {
  buildDeliveryRunDto,
  legacyRunHead,
  RUN_HEAD_SELECT,
  RUN_STOP_SELECT,
  toRunStopInput,
  type DeliveryRunDto,
  type RunTicketRow,
} from './delivery-run-collect';
import {
  markRunReturnedWithin,
  refreshRunClosureWithin,
  registerStopReturnWithin,
} from './delivery-run-return';
import { physicalPhaseOf, type ActiveRun } from './delivery-run-state';
import {
  persistQueueOrder,
  planQueueOrder,
  type QueueWrite,
} from './courier-queue-order';
import { buildDispatchPlanDocument } from './delivery-run-plan';
import { computeRunProgress } from './run-progress';
import {
  planFacts,
  RUN_PROGRESS_HEAD_SELECT,
  RUN_PROGRESS_STOP_SELECT,
  runPlanDto,
  toProgressStop,
} from './run-progress-reader';
import { RunReturnLeg } from './run-return-leg';
import {
  isReferencedGeometry,
  mapGeometryRef,
  withGeometryRefs,
  type LngLat,
} from './map-geometry-ref';
import {
  readActiveRun,
  RUN_STATE_STOP_SELECT,
} from './delivery-run-state-reader';
import type { RunReceiptRevised } from './delivery-run-receipt-revisions';
import {
  SINAPSE_ARRIVAL_MODE_ENV,
  arrivalModeFromEnv,
  loadArrivalMode,
} from '../core-ai/arrival/arrival-mode';
import type { Approver } from '../auth/approval-grant.service';
import {
  DELIVERY_FEE_OVERRIDE_MAX_CENTS,
  normalizeAdjustmentReason,
} from '../orders/order-adjustments';
import {
  departureEligibility,
  dispatchNotBeforeOf,
  isPartnerLogistics,
  kitchenReadinessOf,
  type DepartureBlockReason,
  scheduledForOf,
  type ChannelScheduleFact,
  type KitchenState,
} from './delivery-kitchen-schedule';
import type {
  CancelDeliveryDto,
  CourierSummaryQueryDto,
  CompleteDeliveryDto,
  ConfirmCourierReturnDto,
  CreateCourierDto,
  UpdateCourierDto,
  WaiveDeliveryCodeDto,
} from './delivery.dto';
import {
  channelOriginLabel,
  isChannelOrderOrigin,
} from '../orders/channel-origin';

const ACTIVE_STATUSES: DeliveryStatus[] = ['PENDING', 'ASSIGNED', 'DISPATCHED'];

/*
 * ENTREGUE E AINDA NA RUA (a volta nao foi registrada). O entregador proprio
 * pode dever a volta de ontem; a entrega de parceiro, sem entregador proprio,
 * so fica visivel no dia. Um recorte so para o instantaneo do mapa e para a
 * leitura da geometria por referencia (V2-P23): toda referencia que o
 * instantaneo emite, a leitura acha.
 */
function deliveredStillOut(dayStart: Date): Prisma.DeliveryOrderWhereInput {
  return {
    status: 'DELIVERED',
    returnedAt: null,
    OR: [{ courierId: { not: null } }, { deliveredAt: { gte: dayStart } }],
  };
}

/**
 * TUDO O QUE UM ENTREGADOR RELATOU NESTA ENTREGA, zerado de uma vez.
 *
 * Sao carimbos de UMA PESSOA, e nao da entrega: quem chegou na porta, quem
 * disse "entreguei", quem disse "voltei", o prazo da volta DELE e o ponto de
 * onde ele disse que chegou. Quando a entrega troca de dono — ou volta para a
 * fila e sai de novo para a rua — eles nao podem viajar junto: o painel
 * mostraria "Entregue pelo motoboy · confirmar" ao lado do botao que registra
 * dinheiro, numa entrega que acabou de sair, e o portal do novo entregador
 * abriria a parada ja relatada, sem botao nenhum.
 *
 * `deliveredAt` ENTROU NESTA LISTA EM 19/09/2026, quando o toque do motoboy
 * passou a ser a entrega. Ate ali ele era so do operador e ficava de fora com
 * razao: uma entrega baixada nao volta para a rua. Agora ele tambem nasce do
 * relato — e um relato que sai com a pessoa tem de levar o relogio dele junto.
 * Sem isso, a entrega tocada por engano voltaria para a fila carregando uma
 * hora de entrega, e o acerto do entregador (que conta e PAGA por
 * `deliveredAt`) contaria e pagaria uma entrega que ninguem fez.
 *
 * `settledAt` e `returnedAt` continuam fora, e por um motivo que nao mudou:
 * dinheiro que entrou nao sai por troca de entregador. A guarda que garante a
 * coerencia esta nos dois chamadores — nenhum deles aceita uma entrega com
 * `settledAt`, entao nenhum deles chega aqui com `deliveredAt` pago.
 */
const COURIER_REPORT_RESET = {
  arrivedAt: null,
  arrivedLatitude: null,
  arrivedLongitude: null,
  courierReportedDeliveredAt: null,
  courierReportedReturnAt: null,
  returnDueAt: null,
  deliveredAt: null,
  /*
   * O ESTADO DO CODIGO DA PORTA ENTROU NESTA LISTA EM 19/09/2026, e ele e o
   * caso mais feio que ela ja teve.
   *
   * O codigo e da CORRIDA, nao da entrega: ele nasce no despacho, com aquele
   * entregador, para aquela saida. `unassign` devolvia a entrega para PENDING
   * limpando os relatos e DEIXANDO as colunas do codigo intactas — entao a
   * entrega reatribuida saia para a rua ja com `deliveryCodeAttempts` em 5, e
   * o novo motoboy abria o Portal e lia "as tentativas acabaram" antes de dar
   * a partida na moto, num codigo que nem era dele. Nao ha como ele sair
   * daquela tela sozinho: a unica porta seria a liberacao da loja, gastando a
   * saida de emergencia por causa de um carimbo que devia ter saido junto com
   * o entregador anterior.
   *
   * Nao ha regressao no despacho: ele reescreve `deliveryCode` e
   * `deliveryCodeReason` logo depois deste espalhamento, com a decisao recem
   * tomada, e as outras cinco ele ja zerava na mao.
   */
  deliveryCode: null,
  deliveryCodeReason: null,
  deliveryCodeAttempts: 0,
  deliveryCodeVerifiedAt: null,
  deliveryCodeWaivedAt: null,
  deliveryCodeWaivedBy: null,
  deliveryCodeWaiveReason: null,
} as const satisfies Prisma.DeliveryOrderUpdateInput;

/**
 * Comando de dinheiro: o journal da baixa nunca expira, como o de pagamento da
 * conta. Uma chave que some é uma resposta que pode ser reexecutada.
 */
const SETTLEMENT_SCOPE = 'delivery.complete';
const PERMANENT_SETTLEMENT_IDEMPOTENCY_EXPIRY = new Date(
  '9999-12-31T23:59:59.999Z',
);
/** Origem gravada no evento `bill.closed` das contas fechadas na porta. */
const DELIVERY_CLOSE_SOURCE = 'DeliveryService.completeDelivery';

/**
 * Preparo maximo assumido quando a filial nunca configurou o dela.
 *
 * O MESMO 40 que o storefront usa (`public-order-inbox.service.ts`) e que o
 * schema traz como default da coluna. Um numero diferente aqui faria a mesma
 * cozinha prometer dois prazos conforme quem digitou o pedido.
 */
const DEFAULT_PREP_MINUTES_MAX = 40;

export interface DeliverySettlementResult {
  ok: true;
  deliveryId: string;
  paymentStatus: string;
  receivedCents: number | null;
  changeCents: number;
  awaitingCourierReturn: boolean;
}

/**
 * O RECIBO DA RECUPERACAO DOS EFEITOS FISICOS (V3) — o que o operador ve depois
 * de `POST /delivery/:id/physical-effects/apply`. So ids, contagens e o que
 * faltou de insumo; nunca dado de cliente.
 */
export interface PhysicalEffectsReceipt {
  ok: true;
  deliveryId: string;
  authority: string;
  skipped: string | null;
  concludedTicketCount: number;
  concludedItemCount: number;
  orderStatus: string | null;
  consumedItemCount: number;
  pending: PhysicalEffectsOutcome['pending'];
}

/** Uma forma de pagamento da baixa, ja conferida contra o saldo. */
export interface SettlementPart {
  method: PaymentMethod;
  amountCents: number;
  tenderedCents: number;
  changeCents: number;
}

/**
 * O QUE A BAIXA COM DINHEIRO PRODUZIU dentro da transacao — a linha da
 * entrega ja gravada, as parcelas, o caixa e o estoque consumido. E o que a
 * auditoria e os efeitos pos-commit leem, nos dois caminhos (baixa unitaria
 * e recolhimento por corrida), para nenhum dos dois inventar o proprio resumo.
 */
export interface SettlementOutcome {
  settled: {
    id: string;
    tenantId: string;
    branchId: string;
    code: string;
    courierId: string | null;
    runId: string | null;
    paymentStatus: string;
    amountReceivedCents: number | null;
    changeCents: number;
    returnedAt: Date | null;
  };
  prepaid: boolean;
  remainingCents: number;
  tenderedCents: number;
  changeCents: number;
  cashRegisterId: string | null;
  /** A primeira parcela (a que carrega a chave), como sempre foi. */
  paymentId: string | null;
  /**
   * TODAS as parcelas gravadas por esta baixa, na ordem (Entregas V3 6.1,
   * D-D). Um pagamento dividido tem dois `ExternalPaymentRecord`; o recibo da
   * corrida precisa das duas referencias, e `paymentId` so guarda a primeira.
   */
  paymentIds: string[];
  parts: SettlementPart[];
  stockChanges: Awaited<ReturnType<StockService['consumeOrderItemsAtTiming']>>;
  /**
   * O QUE O NUCLEO DA CONCLUSAO FISICA FEZ nesta baixa (V3). Quando o motoboy
   * ja tinha tocado "Entreguei", e um no-op (tudo vazio); quando o operador
   * baixa uma parada ainda em rota, a propria baixa e o aceite do fato e o
   * nucleo conclui e baixa aqui. Os avisos saem depois do commit, por
   * `afterSettlementCommitted`.
   */
  physical: PhysicalEffectsOutcome;
  /**
   * A corrida que esta baixa unitaria tocou (fechamento recalculado), com a
   * versao resultante, para o aviso `delivery.run.updated` sair depois do
   * commit. `null` sem corrida, ou quando o recolhimento pediu para nao
   * recalcular (ele fecha a corrida ele mesmo e avisa por conta propria).
   * `receipt` e a revisao que o fechamento acrescentou ao recibo (6.4), para
   * o aviso do caixa; nula quando a corrida nao fechou nesta baixa.
   */
  runUpdate: {
    runId: string;
    version: number;
    receipt?: RunReceiptRevised | null;
  } | null;
}

export interface DeliveryDto {
  brandName: string | null;
  id: string;
  version: number;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  lat: number;
  lng: number;
  items: Array<{ name: string; qty: number }>;
  totalCents: number;
  status: DeliveryStatus;
  courierId: string | null;
  courierName: string | null;
  routeSeq: number | null;
  distanceMeters: number | null;
  etaMinutes: number | null;
  placedAt: string;
  /**
   * Hora PROMETIDA ao cliente (pedido de canal AGENDADO). Null = imediata.
   *
   * Vem no DTO porque a lista precisa distinguir uma entrega para daqui a
   * pouco de uma marcada para amanha as 20h: sem o campo as duas apareciam
   * identicas em PENDING, e nada impedia despachar a segunda 34 horas antes
   * da janela prometida. Null nunca vira `placedAt` — prometer o que ninguem
   * prometeu e pior que nao saber.
   */
  promisedAt: string | null;
  minutesOut: number | null;
  /**
   * A PERNA que chega nesta parada — [[lng,lat], …]. Só p/ DISPATCHED.
   *
   * ERA "origem→endereço", e mudou em 19/09/2026 junto com o despacho por
   * corrida: a parada 1 continua vindo da FILIAL, a parada k vem da parada
   * k-1. Desenhadas na ordem de `routeSeq`, as pernas formam UMA linha
   * contínua — que é o que o dono pediu quando viu duas linhas azuis
   * separadas saindo da loja para o mesmo motoboy.
   */
  routeGeometry: [number, number][] | null;
  /**
   * O traçado da VOLTA (última parada → filial). Só a ÚLTIMA parada da corrida
   * carrega; nas outras vem `null`, e null aqui quer dizer "esta parada não é
   * o fim da corrida", não "não foi medida".
   *
   * POR QUE NÃO SE INVERTE `routeGeometry` PARA ANIMAR A VOLTA: o traçado
   * desta parada vem da parada ANTERIOR, então invertê-lo mandaria a moto de
   * volta para a casa do cliente anterior.
   */
  returnGeometry: [number, number][] | null;
  /**
   * DE ONDE SAI A PERNA GRAVADA e a ORIGEM DA VOLTA (Entregas V3 5.4, aditivo):
   * o mapa desenha uma perna so quando ela sai da parada que vem antes dela
   * na corrida de agora — a perna B->C nunca e desenhada depois de B sair.
   * Nulos na linha anterior ao 5.2 (a cadeia e inferida pela ordem).
   */
  legFromKind: string | null;
  legFromDeliveryId: string | null;
  returnRouteSource: string | null;
  /** A tentativa desta saida (Entregas V3): a assinatura do movimento a le. */
  attemptNo: number;
  routeDurationSec: number | null;
  routeSource: string | null;
  routeChoiceIndex: number | null;
  routeLabel: string | null;
  routeCongestion: string | null;
  deliveryFeeCents: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
  returnRouteDurationSec: number | null;
  arrivedAt: string | null;
  settledAt: string | null;
  returnedAt: string | null;
  /**
   * O RELATO DO MOTOBOY pelo link (18/09/2026), ao lado da baixa do operador.
   *
   * `courierReportedDeliveredAt` com `status === 'DISPATCHED'` e "entregue
   * pelo motoboy · confirmar": a baixa continua sendo `POST /:id/deliver`.
   * `courierReportedReturnAt` e "motoboy disse que voltou · confirmar"; a
   * confirmacao continua sendo `POST /:id/return`. `returnDueAt` e o retorno
   * PREVISTO (relato da ultima parada + volta medida no despacho) e
   * `returnLate` e o relogio do SERVIDOR dizendo que passaram 10 minutos dele
   * sem `returnedAt` — a tela nao calcula atraso com o relogio do tablet.
   */
  courierReportedDeliveredAt: string | null;
  courierReportedReturnAt: string | null;
  returnDueAt: string | null;
  returnLate: boolean;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  amountReceivedCents: number | null;
  changeCents: number;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  /** Prazo prometido = saiu + ETA. */
  deadlineAt: string | null;
  /**
   * Sob Demanda: estado do pedido de entregador do PARCEIRO para esta entrega.
   *
   * `null` = nunca se pediu entregador do parceiro (estado normal). Vem no DTO
   * porque a tela precisa ver isto SEM ter aberto o modal: sem o campo, o
   * segundo tablet nao via pilula nenhuma e oferecia "Chamar entregador iFood"
   * numa entrega que ja tinha motoboy do parceiro a caminho.
   */
  channelDriverStatus: string | null;
  /**
   * O ESTADO DE PAGAMENTO DA CONTA, para a baixa cobrar o que falta.
   *
   * `null` quando a entrega nao tem conta vinculada — e ai a tela cai no total
   * do pedido, como sempre fez. Nunca inventamos zero: "nao sei quanto falta"
   * e "nao falta nada" sao respostas diferentes na porta do cliente.
   *
   * Isto e uma FOTO, nao autoridade: o servidor rele a conta sob trava no
   * momento da baixa e e ele quem decide o valor gravado. O que viaja aqui
   * serve para a tela pedir a quantia certa em vez de pedir o total cheio.
   */
  bill: {
    totalCents: number;
    paidCents: number;
    remainingCents: number;
  } | null;
  /**
   * O CODIGO DA PORTA VISTO DO PAINEL — tres campos, e NENHUM deles e o codigo.
   *
   * O operador precisa SABER que aquela entrega espera um numero: sem isto ele
   * atende o telefone do motoboy travado na porta sem entender por que o
   * "Entreguei" dele nao passa, e a unica saida (liberar, com motivo escrito)
   * fica escondida atras de um botao que a tela nao tem motivo para desenhar.
   *
   * O VALOR DO CODIGO NAO SAI DAQUI, e isso nao e descuido de projecao: quem le
   * o codigo e o CLIENTE, no rastreio publico, e o motoboy o recebe da boca
   * dele na porta. Um codigo no painel viraria um codigo ditado por telefone —
   * e ai ele nao prova mais nada, porque ninguem precisou estar na porta para
   * ouvi-lo. `requiresCode` responde a unica pergunta que a tela tem.
   *
   * `codeReason` e POR QUE aquela entrega exige (`VALOR_ALTO`,
   * `VALOR_DESCONHECIDO`), para a tela poder dizer em vez de calar.
   *
   * `codeAttemptsLeft` e quantos erros o motoboy ainda pode cometer. Zero quer
   * dizer "so a loja resolve agora"; `null` quer dizer que NAO HA codigo
   * pendente — e nao "cinco tentativas". Onde nao ha contador, o servidor nao
   * inventa um cheio.
   */
  requiresCode: boolean;
  codeReason: string | null;
  codeAttemptsLeft: number | null;
  /**
   * A CORRIDA a que esta parada pertence (26/09/2026). `null` na linha
   * anterior a esta frente — o painel agrupa essas pelo par
   * `courierId + dispatchedAt` e as encontra em `runs[]` sob a chave
   * `legacy:<courierId>@<dispatchedAt>`. Nunca se inventa um id.
   */
  runId: string | null;
  /**
   * O QUE O MOTOBOY DECLAROU NA PORTA pelo portal (forma efetiva e nota).
   * Declaracao, nao recebimento: quem grava dinheiro e o recolhimento. Nulo
   * quer dizer "nao declarou", e a tela nao preenche nada no lugar.
   */
  courierDeclaredPaymentMethod: PaymentMethod | null;
  courierDeclaredTenderedCents: number | null;
  courierDeclaredAt: string | null;
  /**
   * A COZINHA DO PEDIDO (27/09/2026, U04 — contrato fechado com o painel).
   *
   * `READY`: o pedido tem ao menos uma comanda nao cancelada e TODAS estao
   * PRONTAS/ENTREGUES ao expedidor. `IN_KITCHEN`: alguma ainda esta aberta ou
   * em preparo. `null`: sem pedido ou sem comanda — a tela nao le "pronto"
   * onde ninguem provou nada. Ver `kitchenReadinessOf`.
   */
  kitchenState: KitchenState | null;
  /**
   * Quando o pedido INTEIRO ficou pronto: o maior `readyAt` das comandas, so
   * com `kitchenState === 'READY'` e so se toda comanda tiver a hora. Nulo em
   * qualquer outro caso.
   */
  kitchenReadyAt: string | null;
  /**
   * A HORA AGENDADA DO PEDIDO, da fonte real: `PublicOrderTicket.scheduledFor`
   * (link publico) ou `ChannelOrderLink.scheduledTo` com `orderTiming =
   * SCHEDULED` (parceiro). `null` = "para agora". Ver `scheduledForOf`.
   */
  scheduledFor: string | null;
  /**
   * A PORTA COMO O PORTAL A LE (Entregas V3 4.2): a mesma `doorPaymentView`
   * de `readRun` — estado (`PAID` so com prova, PAY05), quanto falta, as formas
   * que a porta aceita e a declaracao da tentativa atual. Um calculador so
   * para as duas telas (FIN06).
   */
  doorPayment: DoorPaymentView;
  /**
   * A TENTATIVA ENCERRADA PELA LOJA (Entregas V3 4.5, lida pela Central no
   * 4.8): a parada segue DISPATCHED com a comida na moto, mas ninguem vai mais
   * ao cliente — o painel deixa de desenhar a perna, a previsao e a contagem
   * ate ele, e o Recolher recebe a mercadoria (`GOODS_RETURN`). Nulo = a
   * tentativa segue.
   */
  attemptEndedAt: string | null;
}

interface DeliveryRow {
  id: string;
  version: number;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  latitude: number;
  longitude: number;
  items: Prisma.JsonValue;
  totalCents: number;
  status: DeliveryStatus;
  courierId: string | null;
  routeSeq: number | null;
  distanceMeters: number | null;
  plannedLegMeters: number | null;
  etaMinutes: number | null;
  plannedEtaMinutes: number | null;
  placedAt: Date;
  promisedAt: Date | null;
  promisedDeadlineAt: Date | null;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  routeGeometry: Prisma.JsonValue;
  returnGeometry: Prisma.JsonValue;
  legFromKind?: string | null;
  legFromDeliveryId?: string | null;
  returnRouteSource?: string | null;
  routeDurationSec: number | null;
  routeSource: string | null;
  routeChoiceIndex: number | null;
  routeLabel: string | null;
  routeCongestion: string | null;
  deliveryFeeCents: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
  returnRouteDurationSec: number | null;
  arrivedAt: Date | null;
  settledAt: Date | null;
  returnedAt: Date | null;
  /** Opcionais: linhas de projecoes antigas nao os carregam. */
  attemptEndedAt?: Date | null;
  courierReportedDeliveredAt?: Date | null;
  courierReportedReturnAt?: Date | null;
  returnDueAt?: Date | null;
  /**
   * O CODIGO DA PORTA, e ele MORRE NESTA LINHA.
   *
   * Ele entra na projecao porque "existe codigo pendente?" so se responde
   * olhando a coluna, e sai dela como o booleano `requiresCode` — o mesmo
   * caminho que o Portal do Motoboy ja faz com a mesma coluna
   * (`courier-link.service.ts`: a linha traz o codigo, a parada desce um
   * booleano). NENHUM mapeamento abaixo copia este campo para o DTO, e o
   * mapeador e explicito campo a campo de proposito: nao ha `...d` que possa
   * carrega-lo para fora por descuido.
   */
  deliveryCode?: string | null;
  deliveryCodeReason?: string | null;
  deliveryCodeAttempts?: number;
  deliveryCodeVerifiedAt?: Date | null;
  deliveryCodeWaivedAt?: Date | null;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  amountReceivedCents: number | null;
  changeCents: number;
  /** Relacao 1-1 do Sob Demanda; ausente quando nunca se pediu entregador. */
  channelDriverRequest?: { status: string } | null;
  /**
   * A conta desta entrega, pelo pedido. Ausente quando nao ha conta vinculada.
   * `origin` e `channelLink` entraram em 26/09/2026 pelo resumo da corrida: sao
   * as duas colunas que dizem se um pedido de parceiro sem conta esta pago no
   * aplicativo (o mesmo predicado de `settlePartnerPaidDelivery`).
   */
  order?: {
    brand?: { name: string } | null;
    origin?: OrderOrigin;
    bill: { totalCents: number; paidCents: number } | null;
    channelLink?: {
      prepaid: boolean | null;
      /** Agendamento do canal (27/09/2026, U04); ausente nas projecoes antigas. */
      orderTiming?: string | null;
      scheduledTo?: Date | null;
    } | null;
    /** Comandas vivas do pedido (27/09/2026, U04); ausente nas projecoes antigas. */
    kitchenTickets?: Array<{
      status: KitchenTicketStatus;
      readyAt: Date | null;
    }>;
  } | null;
  /** A corrida e a declaracao do motoboy (26/09/2026); ausentes nas projecoes antigas. */
  orderId?: string | null;
  runId?: string | null;
  courierDeclaredPaymentMethod?: PaymentMethod | null;
  courierDeclaredTenderedCents?: number | null;
  courierDeclaredAt?: Date | null;
  /** A tentativa e a declaracao da porta (Entregas V3 4.2). */
  attemptNo?: number;
  doorDeclarations?: DoorDeclarationRecord[];
}

/**
 * O ticket do pedido publico como o painel o le: o que o resumo da corrida ja
 * lia (`RunTicketRow`) mais a hora agendada (27/09/2026, U04).
 */
type RunTicketFacts = RunTicketRow & { scheduledFor: Date | null };

/** A corrida persistida com TODAS as paradas, como `readRunSources` a le. */
type PersistedRunSource = Prisma.DeliveryRunGetPayload<{
  select: typeof RUN_HEAD_SELECT &
    typeof RUN_PROGRESS_HEAD_SELECT & {
      stops: {
        select: typeof RUN_STOP_SELECT & typeof RUN_PROGRESS_STOP_SELECT;
      };
    };
}>;

/** A revisao do plano em vigor de cada corrida persistida (Entregas V3 5.3). */
type AppliedPlanRow = Prisma.DeliveryRunPlanRevisionGetPayload<{
  select: typeof APPLIED_PLAN_SELECT;
}>;

const APPLIED_PLAN_SELECT = {
  runId: true,
  revision: true,
  reason: true,
  appliedAt: true,
  portalReceivedAt: true,
  portalAcknowledgedAt: true,
  limitations: true,
  startPoint: true,
  sequence: true,
} satisfies Prisma.DeliveryRunPlanRevisionSelect;

/** As duas fontes de corrida do painel, antes da montagem. */
type RunSources = {
  persisted: PersistedRunSource[];
  legacyGroups: Map<string, DeliveryRow[]>;
  /** A revisao em vigor, por corrida (a que `planRevision` aponta). */
  appliedPlans: Map<string, AppliedPlanRow>;
};

/**
 * A MONTAGEM das corridas do painel, pura: as persistidas com todas as
 * paradas e os grupos legados, cada parada com o ticket do pedido (do mapa
 * unico que `readOverview` leu). A mesma montagem de
 * `GET /delivery/runs/:runId` — ver `buildDeliveryRunDto`.
 */
function buildRunSnapshots(
  sources: RunSources,
  ticketByOrder: ReadonlyMap<string, RunTicketRow>,
): DeliveryRunDto[] {
  const dtos: DeliveryRunDto[] = sources.persisted.map((run) => {
    const dto = buildDeliveryRunDto(
      { ...run, id: run.id },
      run.stops.map((stop) =>
        toRunStopInput(
          stop,
          stop.orderId ? ticketByOrder.get(stop.orderId) : null,
        ),
      ),
    );
    /*
     * O PLANO E A REFERENCIA (Entregas V3 5.3), da MESMA leitura das paradas:
     * uma so implementacao (`run-progress.ts`) decide a perna ativa, o que
     * saiu da corrida e a volta. O grupo legado nao tem plano gravado e fica
     * sem `progress` — o mapa trata a ausencia como "sem moto".
     */
    const applied = sources.appliedPlans.get(run.id) ?? null;
    const facts = planFacts(applied);
    const progress = computeRunProgress({
      run,
      stops: run.stops.map(toProgressStop),
      startPoint: facts.startPoint,
      planStopIds: facts.planStopIds,
    });
    return {
      ...dto,
      plan: runPlanDto(run, applied, progress),
      progress,
    };
  });
  for (const group of sources.legacyGroups.values()) {
    const first = group[0];
    dtos.push(
      buildDeliveryRunDto(
        legacyRunHead(first.courierId as string, first.dispatchedAt as Date),
        group.map((row) =>
          toRunStopInput(
            row,
            row.orderId ? ticketByOrder.get(row.orderId) : null,
          ),
        ),
      ),
    );
  }
  return dtos.sort(
    (left, right) =>
      left.dispatchedAt.localeCompare(right.dispatchedAt) ||
      left.id.localeCompare(right.id),
  );
}

/**
 * C08 (27/09/2026): a frota da casa nao entra em entrega cuja logistica e do
 * parceiro. 409 com codigo nomeado — o painel explica, nao "tente de novo".
 */
function partnerLogisticsConflict(deliveryId: string) {
  return new ConflictException({
    code: 'DELIVERY_PARTNER_LOGISTICS',
    message:
      'A entrega deste pedido e do parceiro (iFood): quem leva e o entregador dele. A frota da casa nao pode ser atribuida nem despachada nesta entrega.',
    deliveryId,
  });
}

/**
 * C02 (27/09/2026): o pedido agendado so sai a partir do inicio da janela de
 * preparo (ver `dispatchNotBeforeOf`). As horas vao no corpo em ISO; a frase
 * nao formata hora nenhuma, porque o servidor nao sabe o fuso de quem le.
 */
function scheduledNotDueConflict(
  deliveryId: string,
  scheduledFor: Date | null,
  notBefore: Date,
) {
  return new ConflictException({
    code: 'DELIVERY_SCHEDULED_NOT_DUE',
    message:
      'Pedido agendado: ainda nao e hora de sair. A saida so e liberada a partir do inicio da janela de preparo combinada para este pedido.',
    deliveryId,
    scheduledFor: scheduledFor?.toISOString() ?? null,
    notBefore: notBefore.toISOString(),
  });
}

/** Os campos editaveis do cadastro do entregador, na ordem da trilha. */
const COURIER_EDITABLE_FIELDS = [
  'name',
  'phone',
  'vehicle',
  'plate',
  'document',
  'notes',
  'photoUrl',
  'isActive',
  'status',
  'payModel',
  'payFixedCents',
  'payPerKmCents',
  'payPercentBps',
  'payZoneCents',
  'capacityUnits',
  'maxStops',
] as const;

/** Os campos que mudaram entre dois retratos do entregador (so os nomes). */
export function changedCourierFields(
  before: Partial<Record<(typeof COURIER_EDITABLE_FIELDS)[number], unknown>>,
  after: Partial<Record<(typeof COURIER_EDITABLE_FIELDS)[number], unknown>>,
): string[] {
  return COURIER_EDITABLE_FIELDS.filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  );
}

/**
 * V2-C07 (Entregas V3, 5.1): uma saida fisica por vez. A corrida anterior do
 * entregador ainda tem parada na rua — ele nao pode estar saindo da loja. O
 * corpo traz a corrida e as paradas abertas dela para o painel apontar.
 */
function courierRunActiveConflict(run: ActiveRun) {
  return new ConflictException({
    code: 'DELIVERY_COURIER_RUN_ACTIVE',
    message:
      'O entregador ainda está na rua com outra corrida. Conclua ou cancele as paradas dela antes de sair de novo.',
    runId: run.runId,
    openStops: run.openStopIds,
  });
}

/**
 * A corrida anterior esta VOLTANDO e ninguem registrou a presenca: sair de
 * novo exige que o operador declare que a pessoa esta na loja
 * (`courierPresent`). Sem a declaracao, a frase diz o caminho que a tela de
 * hoje ja tem — registrar a volta no Recolher.
 */
function courierPresenceRequired(run: ActiveRun) {
  return new ConflictException({
    code: 'DELIVERY_COURIER_PRESENCE_REQUIRED',
    message:
      'O entregador ainda não voltou da corrida anterior. Registre a volta no Recolher e despache de novo.',
    runId: run.runId,
    phase: run.phase,
  });
}

/**
 * A composicao que sairia agora nao e a que o operador viu (Entregas V3 5.2,
 * V2-U05). Nada foi escrito; a resposta leva a composicao atual e as paradas
 * que ficariam, para a tela mostrar antes de o operador confirmar de novo.
 */
function dispatchCompositionChanged(
  current: readonly string[],
  skipped: ReadonlyArray<{ id: string; reason: string }>,
) {
  return new ConflictException({
    code: 'DELIVERY_DISPATCH_COMPOSITION_CHANGED',
    message:
      'As entregas desta saída mudaram desde que você conferiu. Confira de novo e despache.',
    current,
    skipped: skipped.map((item) => ({ id: item.id, reason: item.reason })),
  });
}

/** O que o despacho le do vinculo do canal: logistica e agendamento. */
const DISPATCH_CHANNEL_LINK_SELECT = {
  deliveredBy: true,
  orderTiming: true,
  scheduledTo: true,
  preparationStartAt: true,
} satisfies Prisma.ChannelOrderLinkSelect;

// Closed history never needs a stored street polyline. Explicit projection also
// keeps proof/payment internals out of the hot map query.
const MAP_DELIVERY_SELECT = {
  id: true,
  version: true,
  code: true,
  customerName: true,
  phone: true,
  addressLine: true,
  neighborhood: true,
  latitude: true,
  longitude: true,
  items: true,
  totalCents: true,
  status: true,
  courierId: true,
  routeSeq: true,
  distanceMeters: true,
  plannedLegMeters: true,
  etaMinutes: true,
  plannedEtaMinutes: true,
  placedAt: true,
  promisedAt: true,
  promisedDeadlineAt: true,
  dispatchedAt: true,
  deliveredAt: true,
  routeDurationSec: true,
  routeSource: true,
  legFromKind: true,
  legFromDeliveryId: true,
  returnRouteSource: true,
  routeChoiceIndex: true,
  routeLabel: true,
  routeCongestion: true,
  deliveryFeeCents: true,
  returnDistanceMeters: true,
  totalTravelMeters: true,
  returnRouteDurationSec: true,
  arrivedAt: true,
  settledAt: true,
  returnedAt: true,
  courierReportedDeliveredAt: true,
  courierReportedReturnAt: true,
  returnDueAt: true,
  /*
   * O CODIGO DA PORTA ENTRA NA CONSULTA E NAO SAI NA RESPOSTA.
   *
   * O painel precisa do ESTADO (exige? por que? quantas tentativas sobraram?),
   * e o estado so se le olhando as colunas. O valor e reduzido a um booleano no
   * mapeador logo abaixo e nunca alcanca o DTO — ver `requiresCode` la.
   */
  deliveryCode: true,
  deliveryCodeReason: true,
  deliveryCodeAttempts: true,
  deliveryCodeVerifiedAt: true,
  deliveryCodeWaivedAt: true,
  paymentStatus: true,
  paymentMethod: true,
  amountReceivedCents: true,
  changeCents: true,
  /*
   * A CORRIDA E A DECLARACAO DO MOTOBOY (26/09/2026). `orderId` entra so para
   * casar o ticket do pedido publico com a parada no resumo da corrida; ele
   * nao sai no DTO da entrega.
   */
  orderId: true,
  runId: true,
  courierDeclaredPaymentMethod: true,
  courierDeclaredTenderedCents: true,
  courierDeclaredAt: true,
  // A PORTA (Entregas V3 4.2): a tentativa e a declaracao mais recente, uma
  // relacao do select carregada em lote — nenhuma consulta por entrega.
  attemptNo: true,
  doorDeclarations: LATEST_DOOR_DECLARATION,
  // A TENTATIVA ENCERRADA PELA LOJA (Entregas V3 4.5/4.8): a Central para de
  // mostrar perna, previsao e contagem ate o cliente da parada voltando.
  attemptEndedAt: true,
  channelDriverRequest: { select: { status: true } },
  /*
   * O DINHEIRO QUE A CONTA AINDA ESPERA.
   *
   * A baixa le exatamente isto sob trava (`bill.totalCents - bill.paidCents`)
   * e cobra so o RESTANTE. A tela nao lia nada disso: ela prefixava o modal de
   * acerto com `delivery.totalCents`, o total do PEDIDO, e travava o botao de
   * confirmar enquanto o valor digitado fosse menor que ele. Numa conta de
   * R$ 120,00 com R$ 50,00 ja pagos, o operador mandava o motoboy cobrar
   * R$ 120,00 e o servidor registrava R$ 70,00 com R$ 50,00 de "troco" — a
   * gaveta fechava com R$ 50,00 de sobra e quem pagou duas vezes foi o cliente.
   *
   * O total da CONTA tambem viaja, e nao so o restante: conta e pedido podem
   * divergir (desconto, taxa de servico), e a tela precisa poder mostrar
   * "total X, ja pago Y, cobrar Z" com os tres numeros fechando entre si.
   */
  order: {
    select: {
      bill: { select: { totalCents: true, paidCents: true } },
      brand: { select: { name: true } },
      // Pedido de parceiro pago no aplicativo SEM conta aqui: as duas colunas
      // que o resumo da corrida le para nao cobrar na porta o que o
      // marketplace ja recebeu. Mesmo predicado de `settlePartnerPaidDelivery`.
      origin: true,
      /*
       * `orderTiming`/`scheduledTo` (27/09/2026, U04): a hora agendada do
       * pedido de CANAL vive no vinculo, e o painel a le daqui — o mesmo
       * select, nenhuma consulta a mais por entrega.
       */
      channelLink: {
        select: { prepaid: true, orderTiming: true, scheduledTo: true },
      },
      /*
       * A PRONTIDAO DA COZINHA (27/09/2026, U04): so status e hora de pronto
       * das comandas vivas. Uma relacao do select, carregada em lote pelo
       * Prisma para todas as entregas de uma vez (sem N+1 — provado em
       * `delivery-snapshot-load.integration.spec.ts`).
       */
      kitchenTickets: {
        where: { status: { not: KitchenTicketStatus.CANCELLED } },
        select: { status: true, readyAt: true },
      },
    },
  },
} satisfies Prisma.DeliveryOrderSelect;

/*
 * A MESMA PROJECAO DA CONTA para o `overview` legado. Ele carregava a linha
 * inteira sem o pedido; a corrida (`runs[]`) precisa da conta e da origem
 * para o resumo, e o mapeador explicito nao deixa nada disto vazar no DTO.
 */
const OVERVIEW_ORDER_INCLUDE = {
  channelDriverRequest: { select: { status: true } },
  order: MAP_DELIVERY_SELECT.order,
  doorDeclarations: LATEST_DOOR_DECLARATION,
} satisfies Prisma.DeliveryOrderInclude;

interface MapHistorySummary {
  latitude: number;
  longitude: number;
  totalCents: number;
  deliveryFeeCents: number | null;
  placedAt: Date;
}

/**
 * O que o painel sabe do LINK de cada entregador: se ha um vivo, quando ele
 * foi aberto pela ultima vez e a posicao real — esta so quando fresca
 * (`COURIER_POSITION_FRESH_MS`), porque um ponto de 20 minutos atras
 * desenhado como atual e mentira no mapa.
 */
/** Uma parada como a saida a leva (a mesma forma do despacho e da aplicacao). */
export type DispatchStop = {
  id: string;
  code: string;
  customerName: string;
  orderId: string | null;
  latitude: number;
  longitude: number;
  distanceMeters: number | null;
  totalCents: number;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  routeSeq: number | null;
  attemptNo: number;
};

/** As pernas medidas de uma saida (`measureRunLegs`). */
export type MeasuredRunLegs = {
  /** `legs[i]`: as alternativas da perna i (0 sai da loja). */
  legs: RouteOption[][];
  /** A volta, da ultima parada a loja; `null` sem resposta. */
  returnLeg: RouteOption | null;
  /** Loja -> casa de quem ainda nao tem distancia cobrada (nunca a perna). */
  outboundFromStore: Array<RouteOption[] | null>;
};

export type DispatchStopWrite = ReturnType<typeof buildDispatchWrites>[number];

/** De onde veio a composicao da corrida (8.7). */
export type DispatchPlanLink =
  | { source: 'MANUAL' }
  | {
      source: 'SINAPSE';
      decisionId: string;
      planId: string;
      stopIds: readonly string[];
      digest: string;
    };

export type DispatchRunInput = {
  tenantId: string;
  branchId: string;
  /** Entrega sem entregador na coluna sai sem corrida (o caso legado). */
  courierId: string | null;
  runId: string | null;
  actorId: string | null;
  now: Date;
  changeFundCents: number | null;
  writes: readonly DispatchStopWrite[];
  returnLeg: RouteOption | null;
  /** A fila replanejada (so o manual); linhas travadas junto, por id. */
  queueWrites?: readonly QueueWrite[];
  /** A corrida VOLTANDO que ganha a presenca declarada (so o manual). */
  previousRun?: ActiveRun | null;
  /** A versao conferida de cada parada (a aplicacao do plano). */
  expectedVersions?: ReadonlyMap<string, number>;
  plan?: DispatchPlanLink;
  /** Conferencia sob as travas, antes da primeira escrita. */
  revalidate?: (tx: Prisma.TransactionClient) => Promise<void>;
};

export interface CourierLinkState {
  linkActive: boolean;
  lastSeenAt: string | null;
  lastPositionAt: string | null;
  position: { lat: number; lng: number } | null;
}

const NO_COURIER_LINK: CourierLinkState = Object.freeze({
  linkActive: false,
  lastSeenAt: null,
  lastPositionAt: null,
  position: null,
});

/**
 * Atraso de retorno pelo relogio do SERVIDOR, so para entrega que ainda nao
 * voltou: relatada pelo motoboy (DISPATCHED) ou ja baixada (DELIVERED).
 * Cancelada ou pendente nunca esta atrasada — nao ha volta a esperar.
 */
function returnLate(
  d: {
    status: DeliveryStatus;
    returnDueAt?: Date | null;
    returnedAt: Date | null;
  },
  now: Date,
): boolean {
  if (d.status !== 'DISPATCHED' && d.status !== 'DELIVERED') return false;
  return returnIsLate(
    { returnDueAt: d.returnDueAt ?? null, returnedAt: d.returnedAt },
    now,
  );
}

/**
 * ROTAS & ENTREGAS — serviço. Lê o estado real das entregas + entregadores e
 * expõe a operação viva do mapa, mais a inteligência da Sinapse (rota otimizada,
 * agrupamento de pendentes próximas, atribuição sugerida, atrasadas). As ações
 * (atribuir/despachar/entregar/otimizar) são transições reais com timestamps.
 */
@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);
  private readonly mapIntel = new DeliveryMapIntel();

  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingProvider,
    private readonly geocoding: GeocodingProvider,
    private readonly addressSearch: AddressSearchService,
    private readonly directOrders: DirectOrderService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    // A baixa da entrega FECHA UMA CONTA. Fechar conta é um primitivo do
    // domínio de contas (estoque + evento + projeção), não uma linha de UPDATE
    // que cada canal reescreve à sua maneira — por isso a dependência é
    // requerida, e não opcional: um DeliveryService sem ela fecharia contas
    // pelo lado de fora do invariante.
    private readonly bills: BillsService,
    @Optional()
    private readonly idempotency?: IdempotencyService,
    @Optional()
    private readonly refunds?: RefundIntentService,
    /*
     * So a chave do pseudonimo da placa (`courierAuditSnapshot`). Com valor
     * padrao para que os specs que ja constroem este servico a mao continuem
     * valendo; o Nest injeta o real, porque `ConfigModule` e global.
     */
    private readonly config: ConfigService = new ConfigService(),
    /*
     * A baixa na porta dispara o ON_ITEM_DELIVERED do pedido da loja com
     * corrida (11/09/2026: o passe nao conclui mais esse pedido). `@Optional()`
     * pelo motivo de sempre — os specs constroem este servico por posicao — e a
     * presenca em producao e travada por `grafo-de-injecao.spec.ts`.
     */
    @Optional()
    private readonly stock?: StockService,
    /*
     * A MESMA baixa CONCLUI o pedido da loja com corrida: comanda, itens e
     * pedido viram DELIVERED, e a projecao precisa saber disso pelo journal,
     * como acontece na recontagem da cozinha. Mesmo padrao do `KitchenService`:
     * o provider e `@Global`, a dependencia e requerida em producao (o Nest
     * falha rapido se faltar) e o valor padrao existe so para os specs que
     * constroem este servico por posicao.
     */
    private readonly domainEvents: DomainEventsService = NOOP_DOMAIN_EVENTS,
    /*
     * A PENDENCIA DA CONCLUSAO FISICA vira alerta (V3). `@Optional()` e no FIM
     * pelo motivo de sempre (os specs constroem este servico por posicao); a
     * presenca em producao e travada por `grafo-de-injecao.spec.ts`.
     */
    @Optional()
    private readonly alerts?: OperationalAlertsService,
    /*
     * O GAUGE DO LEGADO (Entregas V3, 5.0): quantos grupos sem `DeliveryRun`
     * o painel ainda monta pelo adaptador. `@Optional()` e no FIM pelo motivo
     * de sempre; a presenca em producao e travada por `grafo-de-injecao.spec.ts`.
     */
    @Optional()
    private readonly metrics?: MetricsService,
  ) {
    this.physical = new DeliveryPhysicalCompletion(
      prisma,
      domainEvents,
      realtime,
      stock,
      alerts,
    );
    this.returnLeg = new RunReturnLeg(prisma, routing, metrics);
  }

  /**
   * A VOLTA DERIVADA DA PARADA ONDE A CORRIDA TERMINOU (Entregas V3 5.3) —
   * ver `run-return-leg.ts`. Propriedade, e nao servico Nest, pelo motivo de
   * `physical`: usa as dependencias que este servico ja tem.
   */
  readonly returnLeg: RunReturnLeg;

  /**
   * Pede a derivacao da volta para DEPOIS do commit de quem chama (entrega,
   * cancelamento, desatribuicao). Dentro da transacao ambiente, espera o
   * COMMIT; fora dela, quem chama ja commitou. Nunca bloqueia nem derruba o
   * gesto que a pediu: falha vira volta "pendente", registrada e contada.
   */
  scheduleRunReturnLeg(tenantId: string, branchId: string, runId: string) {
    this.prisma.deferAfterCommit(() =>
      this.returnLeg
        .ensureWithRetry({ tenantId, branchId, runId })
        .then(async (outcome) => {
          if (outcome !== 'DERIVED') return;
          // A volta e a previsao mudaram: o painel rele a corrida. A versao
          // (a do recolhimento) nao sobe — nada de dinheiro mudou.
          const run = await this.prisma.deliveryRun.findFirst({
            where: { id: runId, tenantId, branchId },
            select: { version: true },
          });
          if (run) {
            this.announceRunUpdated(tenantId, branchId, runId, run.version);
          }
        })
        .catch(() => undefined),
    );
  }

  /**
   * A CONCLUSAO FISICA CANONICA (V3, incremento 2) — ver `physical-completion.ts`.
   * Exposta como propriedade, e nao como servico Nest proprio, pelo mesmo
   * motivo de `CourierLinkService` construir `CourierJourneyService`: ela usa
   * exatamente as dependencias que este servico ja tem, e o portal do
   * entregador, a baixa, o recolhimento e o reparo a alcancam por aqui.
   */
  readonly physical: DeliveryPhysicalCompletion;

  async overview(tenantId: string, branchId: string, now: Date = new Date()) {
    return this.readOverview(tenantId, branchId, now);
  }

  /**
   * O modo da Sinapse que o instantaneo leva (8.2/8.3). A doca so pergunta
   * "e ASSIST?", e ASSIST exige as tres camadas; com o teto do ambiente abaixo
   * dele o instantaneo diz o teto (OFF ou OBSERVE) sem ler o banco a cada
   * poll. O modo efetivo exato, com a camada que o limita, e
   * `GET /delivery/sinapse/config`.
   */
  private async sinapseModeForSnapshot(tenantId: string, branchId: string) {
    const env = arrivalModeFromEnv(
      this.config.get<string>(SINAPSE_ARRIVAL_MODE_ENV),
    );
    if (env !== 'ASSIST') return { mode: env };
    const loaded = await loadArrivalMode(this.prisma, tenantId, branchId, env);
    return { mode: loaded.mode };
  }

  /** The map reads current work; completed pins are an explicit opt-in. */
  async mapSnapshot(
    tenantId: string,
    branchId: string,
    includeReturned = false,
    now: Date = new Date(),
  ) {
    return this.readOverview(tenantId, branchId, now, { includeReturned });
  }

  /**
   * O INSTANTANEO POR REFERENCIA (V2-P23, `?geometry=ref`): a MESMA leitura de
   * `mapSnapshot`, com cada perna gravada trocada pela referencia do seu
   * conteudo (`map-geometry-ref.ts`). As coordenadas vem de `mapGeometry`, e
   * o cliente so pede as que ainda nao tem.
   */
  async mapSnapshotByRef(
    tenantId: string,
    branchId: string,
    includeReturned = false,
    now: Date = new Date(),
  ) {
    return withGeometryRefs(
      await this.mapSnapshot(tenantId, branchId, includeReturned, now),
    );
  }

  /**
   * AS COORDENADAS DE UM CONJUNTO DE REFERENCIAS (V2-P23) — a outra metade do
   * instantaneo por referencia. Procura SO nas pernas que o instantaneo DESTA
   * filial pode emitir: as entregas na rua (despachadas, ou entregues sem
   * volta no mesmo recorte do mapa), afinadas e referenciadas exatamente como
   * la. Le duas colunas e nenhum dado de cliente. A referencia que nao esta
   * aqui — de outra filial, ou de uma perna que mudou entre o instantaneo e
   * esta leitura — simplesmente nao volta; o cliente cai no instantaneo
   * inteiro.
   */
  async mapGeometry(
    tenantId: string,
    branchId: string,
    refs: readonly string[],
    now: Date = new Date(),
  ): Promise<Record<string, LngLat[]>> {
    const wanted = new Set(refs);
    const lines: Record<string, LngLat[]> = {};
    if (wanted.size === 0) return lines;
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, id: branchId },
      select: { timezone: true },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada');
    const { startAt } = resolveBranchDateRange({
      timeZone: branch.timezone,
      now,
    });
    const rows = await this.prisma.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        OR: [{ status: 'DISPATCHED' }, deliveredStillOut(startAt)],
      },
      select: { routeGeometry: true, returnGeometry: true },
    });
    let missing = wanted.size;
    for (const row of rows) {
      for (const stored of [row.routeGeometry, row.returnGeometry]) {
        if (!Array.isArray(stored) || stored.length === 0) continue;
        const line = thinGeometry(stored as LngLat[]);
        if (!isReferencedGeometry(line)) continue;
        const ref = mapGeometryRef(line);
        if (!wanted.has(ref) || lines[ref]) continue;
        lines[ref] = line;
        if (--missing === 0) return lines;
      }
    }
    return lines;
  }

  private async readOverview(
    tenantId: string,
    branchId: string,
    now: Date,
    snapshot?: { includeReturned: boolean },
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, id: branchId },
      select: {
        name: true,
        latitude: true,
        longitude: true,
        addressLabel: true,
        deliveryConfig: true,
        timezone: true,
        // As chaves das formas de porta (Entregas V3 4.2): relacao da mesma
        // leitura, nenhuma consulta a mais.
        ...DOOR_POLICY_BRANCH_SELECT,
      },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada');
    const localDay = resolveBranchDateRange({
      timeZone: branch.timezone,
      now,
    });

    const [couriers, deliveryResult, sinapse, incidents] = await Promise.all([
      this.prisma.courier.findMany({
        where: { tenantId, branchId, isActive: true },
        orderBy: { name: 'asc' },
      }),
      snapshot
        ? this.readMapDeliveries(
            tenantId,
            branchId,
            localDay.startAt,
            snapshot.includeReturned,
          )
        : /*
           * O RETRATO UNICO TAMBEM NO OVERVIEW (Entregas V3, 5.1): as entregas
           * e as corridas do mesmo instante, pelo mesmo motivo do instantaneo
           * do mapa (ver `readMapDeliveries`).
           */
          this.prisma.$transaction(
            async (tx) => {
              const deliveries: DeliveryRow[] = await tx.deliveryOrder.findMany(
                {
                  where: {
                    tenantId,
                    branchId,
                    OR: [
                      { status: { in: ACTIVE_STATUSES } },
                      {
                        status: 'DELIVERED',
                        deliveredAt: { gte: localDay.startAt },
                      },
                      // O QUE NAO FOI ACERTADO NAO SAI DA TELA NA VIRADA DO DIA.
                      //
                      // Com o toque do motoboy, a entrega tocada as 23h55 e nao
                      // baixada vira DELIVERED com `deliveredAt` de ONTEM: a
                      // meia-noite ela cairia fora do recorte do dia civil e
                      // sumiria daqui, enquanto o contador `awaitingSettlement`
                      // — que nao tem recorte de data — continuaria dizendo "1
                      // acerto pendente". O operador leria o aviso e nao teria a
                      // linha para clicar; o dinheiro ficaria na rua sem porta de
                      // entrada. Dinheiro pendente fica na tela ate entrar.
                      { status: 'DELIVERED', settledAt: null },
                    ],
                  },
                  // Legacy overview retains its complete response contract.
                  include: OVERVIEW_ORDER_INCLUDE,
                  orderBy: { placedAt: 'asc' },
                },
              );
              return {
                deliveries,
                history: [] as MapHistorySummary[],
                countedInHistory: new Set<string>(),
                runSources: await this.readRunSources(
                  tx,
                  tenantId,
                  branchId,
                  deliveries,
                ),
              };
            },
            {
              isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
            },
          ),
      this.sinapseModeForSnapshot(tenantId, branchId),
      /*
       * AS OCORRENCIAS ATIVAS (Entregas V3 4.8): a pilula da doca, os chips do
       * cartao e a ordem da doca. Leitura propria, ao lado do retrato das
       * entregas e nao dentro dele: o resumo do Recolher de cada corrida ja
       * le as abertas da parada no MESMO retrato (`openIncidents`), e esta
       * lista so diz o que mostrar — o aviso `delivery.incident.updated` relê
       * as duas juntas.
       */
      readActiveIncidentOverview(this.prisma, { tenantId, branchId }),
    ]);
    const { deliveries, history, countedInHistory, runSources } =
      deliveryResult;

    const origin =
      branch.latitude != null && branch.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude, name: branch.name }
        : null;

    const courierName = new Map(couriers.map((c) => [c.id, c.name]));
    const activeByCourier = new Map<string, number>();
    const linkStates = await this.courierLinkStates(
      tenantId,
      branchId,
      couriers.map((c) => c.id),
      now,
    );
    /*
     * UMA CONSULTA DE TICKETS PARA A TELA INTEIRA (27/09/2026, P34/U04): os
     * pedidos das entregas do mapa MAIS os das paradas das corridas (a parada
     * que ja voltou pelo caminho legado esta na corrida e nao no mapa). O
     * mesmo retrato serve a intencao de pagamento do resumo da corrida e a
     * hora agendada de cada entrega — antes eram so as corridas, e a hora
     * agendada pediria uma segunda ida ao banco.
     */
    const ticketOrderIds = new Set<string>();
    for (const d of deliveries) if (d.orderId) ticketOrderIds.add(d.orderId);
    for (const run of runSources.persisted) {
      for (const stop of run.stops) {
        if (stop.orderId) ticketOrderIds.add(stop.orderId);
      }
    }
    const ticketByOrder = await this.runTicketsByOrder(tenantId, branchId, [
      ...ticketOrderIds,
    ]);
    /*
     * A PORTA (Entregas V3 4.2): so para o ticket sem conta com intencao
     * online (PAY05), as cobrancas. As chaves da filial, a origem, o vinculo e
     * a declaracao ja vieram nas leituras da filial e das entregas.
     */
    const door = await readDoorPaymentFacts(
      this.prisma,
      { tenantId, branchId },
      {
        orderIds: [],
        deliveryIds: [],
        chargeOrderIds: deliveries
          .filter(
            (d) =>
              d.orderId &&
              needsTicketCharges(ticketByOrder.get(d.orderId), !!d.order?.bill),
          )
          .map((d) => d.orderId as string),
      },
    );
    const doorRelease = doorPaymentRelease((key) => this.config.get(key));

    const deliveryDtos: DeliveryDto[] = deliveries.map(
      (d: DeliveryRow): DeliveryDto => {
        const kitchen = kitchenReadinessOf(d.order?.kitchenTickets);
        const scheduledFor = scheduledForOf({
          ticketScheduledFor: d.orderId
            ? (ticketByOrder.get(d.orderId)?.scheduledFor ?? null)
            : null,
          channelLink: d.order?.channelLink ?? null,
        });
        const distanceFromStore = origin
          ? Math.round(
              haversineMeters(origin, { lat: d.latitude, lng: d.longitude }),
            )
          : null;
        const minutesOut = d.dispatchedAt
          ? Math.round((now.getTime() - d.dispatchedAt.getTime()) / 60_000)
          : null;
        const storedGeometry = d.routeGeometry as [number, number][] | null;
        const naRua =
          d.status === 'DISPATCHED' ||
          (d.status === 'DELIVERED' && !d.returnedAt);
        /*
         * A VOLTA SO APARECE SE FOI MEDIDA. Sem fallback de linha reta aqui,
         * de proposito: a ida tem um (origem e destino sao conhecidos), mas a
         * volta de uma parada do MEIO nao existe — desenhar uma reta ali seria
         * afirmar uma viagem que ninguem faz. Onde o sistema nao sabe, ele diz
         * que nao sabe.
         */
        const storedReturn = d.returnGeometry as [number, number][] | null;
        const returnGeometry =
          naRua && storedReturn?.length ? thinGeometry(storedReturn) : null;
        const routeGeometry = naRua
          ? storedGeometry?.length
            ? thinGeometry(storedGeometry)
            : origin
              ? ([
                  [origin.lng, origin.lat],
                  [d.longitude, d.latitude],
                ] as [number, number][])
              : null
          : null;
        // O ETA do despacho manda; antes dele, o do planejamento (que respeita
        // a ordem das paradas do entregador); por ultimo, a linha reta. O termo
        // do meio existe porque o otimizador deixou de escrever em `etaMinutes`
        // — sem ele, a segunda parada de uma rota voltaria a ser estimada como
        // se saisse da loja.
        const etaMinutes =
          d.etaMinutes ??
          d.plannedEtaMinutes ??
          (distanceFromStore == null
            ? null
            : Math.max(1, Math.round(distanceFromStore / 420)));
        if (
          d.courierId &&
          ((ACTIVE_STATUSES.includes(d.status) && d.status !== 'PENDING') ||
            (d.status === 'DELIVERED' && !d.returnedAt))
        ) {
          activeByCourier.set(
            d.courierId,
            (activeByCourier.get(d.courierId) ?? 0) + 1,
          );
        }
        return {
          id: d.id,
          version: d.version,
          code: d.code,
          customerName: d.customerName,
          brandName: d.order?.brand?.name ?? null,
          phone: d.phone,
          addressLine: d.addressLine,
          neighborhood: d.neighborhood,
          lat: d.latitude,
          lng: d.longitude,
          items: (d.items as Array<{ name: string; qty: number }>) ?? [],
          totalCents: d.totalCents,
          status: d.status,
          courierId: d.courierId,
          courierName: d.courierId
            ? (courierName.get(d.courierId) ?? null)
            : null,
          routeSeq: d.routeSeq,
          // Cobrada, planejada, e so entao a linha reta do mapa. A ordem e a
          // mesma do relatorio do entregador: a tela e o relatorio nao podem
          // discordar sobre a distancia da mesma entrega.
          distanceMeters:
            d.distanceMeters ?? d.plannedLegMeters ?? distanceFromStore,
          etaMinutes,
          placedAt: d.placedAt.toISOString(),
          promisedAt: d.promisedAt?.toISOString() ?? null,
          minutesOut,
          routeGeometry,
          returnGeometry,
          // A perna ate o cliente so existe enquanto a tentativa segue: com a
          // tentativa encerrada (`attemptEndedAt`) ninguem vai mais la, e a
          // Central nao mostra duracao nem origem dela (Entregas V3 4.8).
          routeDurationSec:
            d.status === 'DISPATCHED' && !d.attemptEndedAt
              ? (d.routeDurationSec ?? (etaMinutes ? etaMinutes * 60 : null))
              : null,
          routeSource:
            d.status === 'DISPATCHED' && !d.attemptEndedAt
              ? (d.routeSource ?? (routeGeometry ? 'straight' : null))
              : null,
          legFromKind: d.legFromKind ?? null,
          legFromDeliveryId: d.legFromDeliveryId ?? null,
          returnRouteSource: d.returnRouteSource ?? null,
          attemptNo: d.attemptNo ?? 0,
          routeChoiceIndex: d.routeChoiceIndex,
          routeLabel: d.routeLabel,
          routeCongestion: d.routeCongestion,
          deliveryFeeCents: d.deliveryFeeCents,
          returnDistanceMeters: d.returnDistanceMeters,
          totalTravelMeters: d.totalTravelMeters,
          returnRouteDurationSec: d.returnRouteDurationSec,
          arrivedAt: d.arrivedAt?.toISOString() ?? null,
          settledAt: d.settledAt?.toISOString() ?? null,
          returnedAt: d.returnedAt?.toISOString() ?? null,
          courierReportedDeliveredAt:
            d.courierReportedDeliveredAt?.toISOString() ?? null,
          courierReportedReturnAt:
            d.courierReportedReturnAt?.toISOString() ?? null,
          returnDueAt: d.returnDueAt?.toISOString() ?? null,
          returnLate: returnLate(d, now),
          paymentStatus: d.paymentStatus,
          paymentMethod: d.paymentMethod,
          amountReceivedCents: d.amountReceivedCents,
          changeCents: d.changeCents,
          dispatchedAt: d.dispatchedAt ? d.dispatchedAt.toISOString() : null,
          deliveredAt: d.deliveredAt ? d.deliveredAt.toISOString() : null,
          /*
           * O PRAZO DA TELA E O PROMETIDO, quando ele existe.
           *
           * Derivar do despacho faz a entrega que ficou 40 minutos na bancada
           * chegar "no prazo" — a Central mostrava verde para o pedido que o
           * cliente ja tinha ligado cobrando. O fallback continua para as
           * entregas anteriores a promessa congelada.
           */
          deadlineAt:
            d.promisedDeadlineAt?.toISOString() ??
            (d.dispatchedAt && etaMinutes != null
              ? new Date(
                  d.dispatchedAt.getTime() + etaMinutes * 60_000,
                ).toISOString()
              : null),
          channelDriverStatus: d.channelDriverRequest?.status ?? null,
          bill: d.order?.bill
            ? {
                totalCents: d.order.bill.totalCents,
                paidCents: d.order.bill.paidCents,
                remainingCents: Math.max(
                  0,
                  d.order.bill.totalCents - d.order.bill.paidCents,
                ),
              }
            : null,
          /*
           * AQUI O CODIGO VIRA UM BOOLEANO E ACABA. O predicado e o MESMO do
           * Portal do Motoboy e o mesmo que o "Entreguei" cobra no servidor —
           * ha codigo, ninguem conferiu, a loja nao liberou. Tres leituras da
           * mesma verdade nao podem discordar: painel dizendo "exige" com o
           * portal deixando passar seria um defeito que so aparece na porta.
           */
          requiresCode: codigoPendente(d),
          // Vazio quando nao ha codigo pendente: o motivo de uma exigencia que
          // ja foi cumprida nao e informacao, e escrever `VALOR_ALTO` num
          // cartao ja conferido faria a tela avisar do que nao existe mais.
          codeReason: codigoPendente(d) ? (d.deliveryCodeReason ?? null) : null,
          codeAttemptsLeft: codigoPendente(d)
            ? Math.max(0, MAX_TENTATIVAS - (d.deliveryCodeAttempts ?? 0))
            : null,
          runId: d.runId ?? null,
          courierDeclaredPaymentMethod: d.courierDeclaredPaymentMethod ?? null,
          courierDeclaredTenderedCents: d.courierDeclaredTenderedCents ?? null,
          courierDeclaredAt: d.courierDeclaredAt?.toISOString() ?? null,
          kitchenState: kitchen.kitchenState,
          kitchenReadyAt: kitchen.kitchenReadyAt,
          scheduledFor: scheduledFor?.toISOString() ?? null,
          attemptEndedAt: d.attemptEndedAt?.toISOString() ?? null,
          doorPayment: doorPaymentView({
            row: d,
            ticket: d.orderId ? ticketByOrder.get(d.orderId) : undefined,
            bill: d.order?.bill ?? undefined,
            ticketCharges: d.orderId ? door.charges.get(d.orderId) : undefined,
            declaration: declarationOfAttempt(
              d.doorDeclarations,
              d.attemptNo ?? 0,
            ),
            policy: policyForStop({
              order: d.order?.origin
                ? {
                    origin: d.order.origin,
                    channelPrepaid: d.order.channelLink?.prepaid ?? null,
                  }
                : null,
              hasBill: !!d.order?.bill,
              settings: branch.settings ?? null,
              release: doorRelease,
            }),
          }),
        };
      },
    );

    // AS CORRIDAS NA RUA, uma por saida: persistidas (com `DeliveryRun`) e
    // legadas (agrupadas pelo par entregador + saida). A montagem e a MESMA de
    // `GET /delivery/runs/:runId` — ver `buildDeliveryRunDto`.
    const runs = buildRunSnapshots(runSources, ticketByOrder);

    // History contributes to today's totals/coverage without shipping customer
    // records or route geometry to the default map snapshot. Outstanding returns
    // from previous days stay actionable, but do not inflate today's metrics.
    // A parada retornada com dinheiro pendente entregue HOJE esta nas duas
    // projecoes do mapa (ela e historico E acao); `countedInHistory` a tira
    // daqui para os totais do dia contarem cada entrega uma vez.
    const metrics = [
      ...deliveryDtos.filter(
        (d) =>
          !countedInHistory.has(d.id) &&
          (d.status !== 'DELIVERED' ||
            (d.deliveredAt != null &&
              Date.parse(d.deliveredAt) >= localDay.startAt.getTime())),
      ),
      ...history.map((d) => ({
        lat: d.latitude,
        lng: d.longitude,
        totalCents: d.totalCents,
        deliveryFeeCents: d.deliveryFeeCents,
        placedAt: d.placedAt.toISOString(),
        status: 'DELIVERED' as const,
      })),
    ];
    const stats = {
      pending: deliveryDtos.filter((d) => d.status === 'PENDING').length,
      assigned: deliveryDtos.filter((d) => d.status === 'ASSIGNED').length,
      // EM ROTA E "NA RUA COM DINHEIRO NAO RECEBIDO", e nao um status.
      //
      // Este numero pinta a faixa "Em rota" do painel, e desde que o toque do
      // motoboy marca a entrega o status sozinho deixaria de fora justamente a
      // linha que precisa de acao. Servidor e tela leem a MESMA regra: se
      // divergirem, a faixa mostra "N de M" com N maior que M.
      dispatched: deliveryDtos.filter(
        (d) =>
          d.status === 'DISPATCHED' ||
          (d.status === 'DELIVERED' && !d.settledAt),
      ).length,
      deliveredToday: metrics.filter((d) => d.status === 'DELIVERED').length,
      // O CONTADOR DE DINHEIRO PERGUNTA PELO CARIMBO DE DINHEIRO.
      //
      // Este numero existe para lembrar o operador de RECEBER, entao quem
      // responde e `settledAt` — o status responde outra pergunta. O status
      // continua no predicado so para delimitar quem ja saiu da loja: PENDING
      // e ASSIGNED tambem estao sem acerto, mas o dinheiro delas ainda esta na
      // gaveta, e conta-las inflaria a fila de acerto com corrida que nem saiu.
      //
      // Hoje nenhum caminho grava `deliveredAt` sem `settledAt`, entao
      // `DELIVERED && !settledAt` e um conjunto vazio e este contador devolve
      // exatamente o mesmo numero de antes.
      awaitingSettlement: deliveryDtos.filter(
        (d) =>
          (d.status === 'DISPATCHED' || d.status === 'DELIVERED') &&
          !d.settledAt,
      ).length,
      // VOLTANDO E DEPOIS DA GAVETA, pela mesma razao: o que o motoboy marcou
      // e ninguem recebeu nao esta voltando, esta esperando para ser recebido
      // — e ja tem contador proprio em `awaitingSettlement`, logo acima.
      awaitingReturn: deliveryDtos.filter(
        (d) => d.status === 'DELIVERED' && d.settledAt && !d.returnedAt,
      ).length,
      // Retornos ATRASADOS pelo relogio do servidor: previsto + 10 min sem
      // confirmacao. Conta os dois estados sem `returnedAt` — relatado pelo
      // motoboy e ainda em DISPATCHED, ou ja baixado pelo operador.
      awaitingReturnLate: deliveryDtos.filter((d) => d.returnLate).length,
      pendingValueCents: deliveryDtos
        .filter((d) => d.status === 'PENDING')
        .reduce((s, d) => s + d.totalCents, 0),
      avgTicketCents: metrics.length
        ? Math.round(
            metrics.reduce((s, d) => s + d.totalCents, 0) / metrics.length,
          )
        : 0,
      feesTodayCents: metrics
        .filter((d) => Date.parse(d.placedAt) >= localDay.startAt.getTime())
        .reduce((s, d) => s + (d.deliveryFeeCents ?? 0), 0),
      // Ocorrencias ATIVAS da filial (Entregas V3 4.8): a pilula da doca.
      openIncidents: incidents.openCount,
    };

    const baseIntel = origin
      ? this.mapIntel.get(tenantId, branchId, origin, deliveryDtos, couriers)
      : emptyIntel();

    // Cobertura por ZONA (distância em linha reta origem→cliente, coerente com
    // os anéis do mapa) + nota honesta da Sinapse sobre o desenho das zonas.
    const cfg = normalizeConfig(branch.deliveryConfig);
    const zoneStats = cfg.zones.map((z) => ({
      maxKm: z.maxKm,
      feeCents: z.feeCents,
      count: 0,
    }));
    if (origin) {
      for (const d of metrics) {
        const kmv = haversineMeters(origin, { lat: d.lat, lng: d.lng }) / 1000;
        const idx = cfg.zones.findIndex((z) => kmv <= z.maxKm);
        if (idx >= 0) zoneStats[idx].count += 1;
      }
    }
    let zoneNote: string | null = null;
    const measured = zoneStats.reduce((s, z) => s + z.count, 0);
    if (measured >= 5 && zoneStats.length >= 2) {
      const outer = zoneStats[zoneStats.length - 1];
      const inner = zoneStats[0];
      if (outer.count / measured >= 0.4) {
        zoneNote = `${outer.count} de ${measured} entregas caem na faixa mais distante (até ${outer.maxKm} km) — vale revisar a taxa dessa faixa ou reforçar entregadores.`;
      } else if (inner.count / measured >= 0.6) {
        zoneNote = `${inner.count} de ${measured} entregas ficam até ${inner.maxKm} km da loja — rotas curtas, dá para prometer prazos mais agressivos.`;
      }
    }
    const intel = { ...baseIntel, zoneStats, zoneNote };

    return {
      // Relógio do servidor: o timer ao vivo do front usa isto (evita skew).
      serverNow: now.toISOString(),
      // Há trânsito ao vivo (Mapbox) configurado? A UI mostra o selo certo.
      liveTraffic: this.routing.hasLiveTraffic,
      // Token PÚBLICO do Mapbox. Presente → mapa GL v3 (estilo Standard, 3D)
      // na Central; ausente → mapa Leaflet/CartoDB (fallback integral).
      mapboxToken: this.routing.publicMapboxToken,
      // Zonas de entrega (raio + taxa por km) — o mapa desenha os anéis.
      deliveryConfig: normalizeConfig(branch?.deliveryConfig),
      origin: origin
        ? { ...origin, addressLabel: branch?.addressLabel ?? null }
        : null,
      couriers: couriers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        vehicle: c.vehicle,
        plate: c.plate,
        document: c.document,
        notes: c.notes,
        /* A ficha da doca mostra a pessoa, nao duas letras. Esta projecao e
           explicita — sem esta linha a foto ficaria no banco e nunca chegaria
           na tela, que e a metade silenciosa deste tipo de defeito. */
        photoUrl: c.photoUrl,
        isActive: c.isActive,
        status: c.status,
        activeCount: activeByCourier.get(c.id) ?? 0,
        /*
         * DA PARA PAGAR ESTA PESSOA? Um booleano, e so ele.
         *
         * A tela de despacho apagava o modelo de pagamento inteiro, entao nao
         * tinha como marcar quem esta sem regua — e o operador so descobria no
         * acerto, depois de a pessoa ja ter rodado o dia. O valor por km, o
         * percentual e a tabela de faixas continuam FORA daqui: para marcar um
         * aviso na lista de despacho ninguem precisa da configuracao de
         * dinheiro de ninguem.
         */
        payConfigured: courierPayConfigured({
          payModel: c.payModel,
          payFixedCents: c.payFixedCents,
          payPerKmCents: c.payPerKmCents,
          payPercentBps: c.payPercentBps,
          payZoneCents: c.payZoneCents,
        }),
        // O link do entregador e a posicao REAL dele, quando fresca. O mapa
        // troca a simulacao pelo ponto real so com `position` presente.
        ...(linkStates.get(c.id) ?? NO_COURIER_LINK),
      })),
      deliveries: deliveryDtos,
      /*
       * AS CORRIDAS (26/09/2026): uma por saida ABERTA — ha parada DISPATCHED,
       * DELIVERED sem retorno registrado, ou DELIVERED sem acerto (a corrida
       * recolhida com o caixa fechado fica aqui ate acertar). Payload LEVE, de
       * proposito: nada de geometria nem de cliente aqui; a corrida aponta
       * para as paradas por `stopIds` e a tela ja tem as paradas em
       * `deliveries`.
       */
      runs,
      /*
       * AS OCORRENCIAS ATIVAS (Entregas V3 4.8), as mais novas primeiro: ids,
       * tipo, estado, carimbos e versao — nunca texto livre (D10). O total
       * esta em `stats.openIncidents`.
       */
      incidents: incidents.items,
      stats,
      intel,
      /*
       * O MODO DA SINAPSE CHEGADA (8.2): a doca so monta o cartao de saida
       * quando o modo e ASSIST — em OBSERVE o chunk do cartao e a consulta
       * dele nem saem. A regra e a mesma que decide a sugestao (as tres
       * camadas de `loadArrivalMode`, 8.3); o instantaneo nao le decisao
       * nenhuma.
       */
      sinapse: { mode: sinapse.mode },
    };
  }

  /**
   * AS CORRIDAS NA RUA a partir das linhas do mapa — a LEITURA.
   *
   * Duas fontes, uma montagem. As paradas com `runId` apontam para uma
   * `DeliveryRun` de verdade: a linha e lida com TODAS as suas paradas (a que
   * ja voltou pelo caminho legado nao esta no mapa, mas continua na corrida e
   * no resumo). As paradas SEM `runId` sao as anteriores a esta frente: o
   * painel as agrupa pelo par `courierId + dispatchedAt` identico — o unico
   * criterio em que a associacao e demonstravel — e nao inventa uma linha para
   * elas; a chave `legacy:<courierId>@<iso>` e o id ate que um recolhimento as
   * materialize.
   *
   * Uma consulta so (cabecas + paradas pela relacao, em lote). Os tickets NAO
   * sao lidos aqui desde 27/09/2026: quem chama faz UMA consulta de
   * `PublicOrderTicket` para as entregas do mapa e as paradas das corridas
   * juntas (`readOverview`), e a montagem pura (`buildRunSnapshots`) recebe o
   * mapa pronto.
   *
   * O MESMO RETRATO DAS ENTREGAS (Entregas V3, 5.1). `client` e o `tx`
   * RepeatableRead de quem leu as linhas: as corridas saiam de uma leitura
   * DEPOIS daquela transacao, e um "Entreguei" que commitasse no intervalo
   * produzia uma corrida RETURNING ao lado de uma parada DISPATCHED. Agora as
   * duas projecoes sao do mesmo instante, e a corrida persistida continua
   * lida com TODAS as paradas, qualquer que seja o recorte do mapa.
   *
   * A CORRIDA CANCELADA NA RUA FICA (V3-RUN07b). Com toda parada cancelada
   * depois da saida, nenhuma linha do mapa aponta para a corrida — e ela
   * sumia do painel com a mercadoria na moto, sem fechar e sem poder ser
   * recolhida. Uma consulta a mais traz as corridas sem presenca com parada
   * cancelada na rua; entram as que estao fisicamente VOLTANDO
   * (`physicalPhaseOf`: uma saida posterior do mesmo entregador prova que ele
   * ja passou pela loja). Ficam ate a presenca ser registrada.
   *
   * O GAUGE DO LEGADO (5.0): `delivery_legacy_run_groups` recebe, a cada
   * instantaneo, quantos grupos sem `DeliveryRun` o adaptador montou.
   */
  private async readRunSources(
    client: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    rows: readonly DeliveryRow[],
  ): Promise<RunSources> {
    /*
     * A CORRIDA ABERTA: na rua, ou com DINHEIRO PENDENTE (26/09/2026). Ate
     * aqui so "na rua" contava (DISPATCHED, ou DELIVERED sem retorno), e a
     * corrida recolhida com o caixa fechado — toda parada retornada, acerto
     * pendente, `closedAt` nulo — sumia de `runs[]` no refresh seguinte: o
     * contador dizia "acerto pendente" e nao havia cartao para clicar
     * "Acertar agora". Quem responde por dinheiro e `settledAt`: a parada
     * entregue sem ele mantem a corrida na tela ate o acerto, com ou sem
     * retorno. (A linha da corrida diria o mesmo por `closedAt`, mas a
     * pergunta e feita ao carimbo do dinheiro, que e o fato pendente.)
     */
    const aberta = (row: DeliveryRow) =>
      row.status === 'DISPATCHED' ||
      (row.status === 'DELIVERED' && (!row.returnedAt || !row.settledAt));
    const persistedIds = new Set(
      rows
        .filter((row) => aberta(row) && row.runId)
        .map((row) => row.runId as string),
    );
    const legacyGroups = new Map<string, DeliveryRow[]>();
    for (const row of rows) {
      if (row.runId || !row.courierId || !row.dispatchedAt || !aberta(row)) {
        continue;
      }
      const key = `${row.courierId}@${row.dispatchedAt.toISOString()}`;
      const group = legacyGroups.get(key) ?? [];
      group.push(row);
      legacyGroups.set(key, group);
    }
    this.metrics?.setDeliveryLegacyRunGroups(legacyGroups.size);

    const onTheRoad = (
      await client.deliveryRun.findMany({
        where: {
          tenantId,
          branchId,
          closedAt: null,
          returnedAt: null,
          courierReportedReturnAt: null,
          collectedAt: null,
          stops: {
            some: {
              tenantId,
              branchId,
              status: 'CANCELLED',
              dispatchedAt: { not: null },
              returnedAt: null,
            },
          },
        },
        select: {
          id: true,
          courierId: true,
          dispatchedAt: true,
          closedAt: true,
          returnedAt: true,
          courierReportedReturnAt: true,
          collectedAt: true,
          stops: {
            where: { tenantId, branchId },
            select: RUN_STATE_STOP_SELECT,
          },
        },
      })
    ).filter((run) => !persistedIds.has(run.id));
    if (onTheRoad.length > 0) {
      const latest = await client.deliveryRun.groupBy({
        by: ['courierId'],
        where: {
          tenantId,
          branchId,
          courierId: {
            in: [...new Set(onTheRoad.map((run) => run.courierId))],
          },
        },
        _max: { dispatchedAt: true },
      });
      const latestByCourier = new Map(
        latest.map((row) => [row.courierId, row._max.dispatchedAt]),
      );
      for (const run of onTheRoad) {
        const last = latestByCourier.get(run.courierId);
        const superseded =
          last != null && last.getTime() > run.dispatchedAt.getTime();
        if (physicalPhaseOf(run, superseded) !== null) {
          persistedIds.add(run.id);
        }
      }
    }

    const persisted =
      persistedIds.size === 0
        ? []
        : await client.deliveryRun.findMany({
            where: { tenantId, branchId, id: { in: [...persistedIds] } },
            select: {
              ...RUN_HEAD_SELECT,
              ...RUN_PROGRESS_HEAD_SELECT,
              stops: {
                where: { tenantId, branchId },
                select: { ...RUN_STOP_SELECT, ...RUN_PROGRESS_STOP_SELECT },
                orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
              },
            },
            orderBy: [{ dispatchedAt: 'asc' }, { id: 'asc' }],
          });
    /*
     * A REVISAO EM VIGOR de cada corrida (Entregas V3 5.3), no MESMO retrato:
     * de onde o plano partiu, quais paradas tinha, e se o celular recebeu e
     * deu ciencia. Uma consulta para todas as corridas.
     */
    const appliedPlans = new Map<string, AppliedPlanRow>();
    if (persisted.length > 0) {
      const revisions = await client.deliveryRunPlanRevision.findMany({
        where: {
          tenantId,
          branchId,
          runId: { in: persisted.map((run) => run.id) },
          state: 'APPLIED',
        },
        select: APPLIED_PLAN_SELECT,
      });
      const current = new Map(
        persisted.map((run) => [run.id, run.planRevision] as const),
      );
      for (const revision of revisions) {
        if (current.get(revision.runId) === revision.revision) {
          appliedPlans.set(revision.runId, revision);
        }
      }
    }
    return { persisted, legacyGroups, appliedPlans };
  }

  /**
   * Os tickets dos pedidos publicos, so o que o resumo da corrida e o painel
   * leem: a intencao e a nota combinada (o que separa "dinheiro com troco para
   * 100" de "cartao sem dizer se foi credito ou debito") e, desde 27/09/2026,
   * a hora AGENDADA (`scheduledFor`, U04). Uma consulta, escopada por
   * tenant/filial e pelos pedidos informados.
   */
  async runTicketsByOrder(
    tenantId: string,
    branchId: string,
    orderIds: readonly string[],
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, RunTicketFacts>> {
    if (orderIds.length === 0) return new Map();
    const tickets = await client.publicOrderTicket.findMany({
      where: { tenantId, branchId, orderId: { in: [...orderIds] } },
      select: {
        orderId: true,
        paymentIntent: true,
        cashTenderedCents: true,
        scheduledFor: true,
      },
    });
    const byOrder = new Map<string, RunTicketFacts>();
    for (const ticket of tickets) {
      // Ticket ainda sem pedido (pendente de aceite) nao pertence a parada
      // nenhuma: a parada nasce do aceite, que e quando `orderId` e gravado.
      if (!ticket.orderId) continue;
      byOrder.set(ticket.orderId, {
        paymentIntent: ticket.paymentIntent,
        cashTenderedCents: ticket.cashTenderedCents,
        scheduledFor: ticket.scheduledFor,
      });
    }
    return byOrder;
  }

  private async readMapDeliveries(
    tenantId: string,
    branchId: string,
    dayStart: Date,
    includeReturned: boolean,
  ): Promise<{
    deliveries: DeliveryRow[];
    history: MapHistorySummary[];
    /** Ids de `deliveries` que `history` TAMBEM conta (ver `readOverview`). */
    countedInHistory: Set<string>;
    /** As corridas, lidas no MESMO RepeatableRead das entregas. */
    runSources: RunSources;
  }> {
    const historyWhere: Prisma.DeliveryOrderWhereInput = {
      tenantId,
      branchId,
      status: 'DELIVERED',
      returnedAt: { not: null },
      deliveredAt: { gte: dayStart },
    };
    /*
     * A PARADA QUE VOLTOU COM O DINHEIRO PENDENTE (26/09/2026): entregue,
     * retorno registrado, sem `settledAt`. E a corrida recolhida com o caixa
     * fechado — e a parada baixada no caminho unitario depois do retorno. A
     * projecao "atual" a excluia (retornou) e o historico a engolia (retornou
     * hoje): ela saia da tela com o acerto por fazer, e o `overview` legado
     * (que a traz por `settledAt: null`) e o mapa discordavam sobre o que
     * esta pendente. Dinheiro pendente fica na tela ate entrar, sem recorte
     * de dia — o mesmo principio da consulta legada.
     */
    // Both sides of confirmReturn must use the same MVCC snapshot, otherwise
    // a delivery can appear twice (or vanish) between the two projections.
    const [current, history, awaitingSettlement, runSources] =
      await this.prisma.$transaction(
        async (tx) => {
          const [atual, historico] = await Promise.all([
            tx.deliveryOrder.findMany({
              where: {
                tenantId,
                branchId,
                OR: [
                  { status: { in: ACTIVE_STATUSES } },
                  // Own couriers can still owe yesterday's return. Completed partner
                  // deliveries have no own courier and keep only today's visibility.
                  deliveredStillOut(dayStart),
                ],
              },
              select: {
                ...MAP_DELIVERY_SELECT,
                routeGeometry: true,
                returnGeometry: true,
              },
              orderBy: [{ placedAt: 'asc' }, { id: 'asc' }],
            }),
            includeReturned
              ? tx.deliveryOrder.findMany({
                  where: { ...historyWhere, tenantId, branchId },
                  select: MAP_DELIVERY_SELECT,
                  orderBy: [{ placedAt: 'asc' }, { id: 'asc' }],
                })
              : tx.deliveryOrder.findMany({
                  where: { ...historyWhere, tenantId, branchId },
                  select: {
                    latitude: true,
                    longitude: true,
                    totalCents: true,
                    deliveryFeeCents: true,
                    placedAt: true,
                  },
                }),
          ]);
          // No MESMO retrato: retornada (disjunta de "atual" por `returnedAt`)
          // e sem acerto. A contagem primeiro porque o caso comum do dia e
          // zero, e a projecao larga (conta, pedido, codigo da porta) so vale
          // a pena quando ha o que mostrar.
          const pendentes = await tx.deliveryOrder.count({
            where: {
              tenantId,
              branchId,
              status: 'DELIVERED',
              returnedAt: { not: null },
              settledAt: null,
            },
          });
          const aguardando =
            pendentes === 0
              ? []
              : await tx.deliveryOrder.findMany({
                  where: {
                    tenantId,
                    branchId,
                    status: 'DELIVERED',
                    returnedAt: { not: null },
                    settledAt: null,
                  },
                  select: MAP_DELIVERY_SELECT,
                  orderBy: [{ placedAt: 'asc' }, { id: 'asc' }],
                });
          // AS CORRIDAS NO MESMO RETRATO (Entregas V3, 5.1). As linhas que
          // abrem corrida sao as atuais e as pendentes de acerto — o
          // historico retornado e acertado nao abre nenhuma, entao o recorte
          // `includeReturned` nao muda a lista de corridas nem a composicao
          // delas (V3-RUN09).
          const fontes = await this.readRunSources(tx, tenantId, branchId, [
            ...atual,
            ...aguardando.map((d) => ({
              ...d,
              routeGeometry: null,
              returnGeometry: null,
            })),
          ]);
          return [atual, historico, aguardando, fontes] as const;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
    // Ja voltou: nao ha tracado a desenhar, e o mapa nao recebe geometria de
    // quem esta na loja (o mesmo que o historico retornado faz).
    const awaiting: DeliveryRow[] = awaitingSettlement.map((d) => ({
      ...d,
      routeGeometry: null,
      returnGeometry: null,
    }));
    const awaitingIds = new Set(awaiting.map((d) => d.id));
    const porChegada = (a: DeliveryRow, b: DeliveryRow) =>
      a.placedAt.getTime() - b.placedAt.getTime() || a.id.localeCompare(b.id);
    if (!includeReturned) {
      // O historico (retornadas de hoje, so numeros) TAMBEM tem as pendentes
      // entregues hoje; `readOverview` as conta uma vez so.
      const countedInHistory = new Set(
        awaiting
          .filter(
            (d) =>
              d.deliveredAt != null &&
              d.deliveredAt.getTime() >= dayStart.getTime(),
          )
          .map((d) => d.id),
      );
      return {
        // Sem pendentes, a projecao atual volta como o banco a ordenou; com
        // pendentes, as duas se intercalam pela chegada, como o instantaneo
        // com historico ja faz.
        deliveries:
          awaiting.length === 0
            ? current
            : [...current, ...awaiting].sort(porChegada),
        history,
        countedInHistory,
        runSources,
      };
    }
    const returned = history as Array<
      Omit<DeliveryRow, 'routeGeometry' | 'returnGeometry'>
    >;
    return {
      deliveries: [
        ...current,
        ...awaiting,
        ...returned
          .filter((d) => !awaitingIds.has(d.id))
          .map((d) => ({
            ...d,
            routeGeometry: null,
            returnGeometry: null,
          })),
      ].sort(porChegada),
      history: [],
      countedInHistory: new Set<string>(),
      runSources,
    };
  }

  /**
   * O estado do link de cada entregador, numa consulta so para a lista.
   *
   * Uma linha viva por entregador e regra de codigo, nao de indice: a leitura
   * pega a mais recente entre as vivas. Lista vazia devolve mapa vazio sem ir
   * ao banco — o `overview` de uma filial sem entregador nao paga a consulta.
   */
  private async courierLinkStates(
    tenantId: string,
    branchId: string,
    courierIds: readonly string[],
    now: Date,
  ): Promise<Map<string, CourierLinkState>> {
    const states = new Map<string, CourierLinkState>();
    if (courierIds.length === 0) return states;
    const rows = await this.prisma.courierRunToken.findMany({
      where: {
        tenantId,
        branchId,
        courierId: { in: [...courierIds] },
        revokedAt: null,
        expiresAt: { gt: now },
      },
      select: {
        courierId: true,
        lastSeenAt: true,
        lastLatitude: true,
        lastLongitude: true,
        lastPositionAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    for (const row of rows) {
      if (states.has(row.courierId)) continue;
      const fresh =
        positionIsFresh(row.lastPositionAt, now) &&
        row.lastLatitude != null &&
        row.lastLongitude != null;
      states.set(row.courierId, {
        linkActive: true,
        lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
        lastPositionAt: row.lastPositionAt?.toISOString() ?? null,
        position: fresh
          ? { lat: row.lastLatitude!, lng: row.lastLongitude! }
          : null,
      });
    }
    return states;
  }

  /** Dashboard badges do not need route geometry, customer details or routing. */
  async summary(tenantId: string, branchId: string, now: Date = new Date()) {
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, id: branchId },
      select: { timezone: true, latitude: true, longitude: true },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada');
    const { startAt } = resolveBranchDateRange({
      timeZone: branch.timezone,
      now,
    });
    const where: Prisma.DeliveryOrderWhereInput = {
      tenantId,
      branchId,
      OR: [
        { status: { in: ACTIVE_STATUSES } },
        { status: 'DELIVERED', deliveredAt: { gte: startAt } },
      ],
    };
    const [
      groups,
      fees,
      awaitingReturn,
      dispatched,
      returnsDue,
      awaitingSettlement,
      openIncidents,
    ] = await this.prisma.$transaction(
      (tx) =>
        Promise.all([
          tx.deliveryOrder.groupBy({
            by: ['status'],
            where: { ...where, tenantId, branchId },
            _count: { _all: true },
            _sum: { totalCents: true },
          }),
          tx.deliveryOrder.aggregate({
            where: {
              ...where,
              tenantId,
              branchId,
              placedAt: { gte: startAt },
            },
            _sum: { deliveryFeeCents: true },
          }),
          tx.deliveryOrder.count({
            where: {
              tenantId,
              branchId,
              status: 'DELIVERED',
              returnedAt: null,
              OR: [
                { courierId: { not: null } },
                { deliveredAt: { gte: startAt } },
              ],
            },
          }),
          // A parada VOLTANDO (tentativa encerrada, 4.5) nao e atraso de
          // entrega: a mesma regra do mapa (`deliveryMapLate`, 4.8).
          tx.deliveryOrder.findMany({
            where: {
              tenantId,
              branchId,
              status: 'DISPATCHED',
              attemptEndedAt: null,
            },
            select: {
              id: true,
              dispatchedAt: true,
              etaMinutes: true,
              plannedEtaMinutes: true,
              latitude: true,
              longitude: true,
            },
          }),
          // Retornos com previsao e sem confirmacao: o atraso e decidido
          // aqui, pelo relogio do servidor, e nao no banco — a folga de
          // 10 minutos mora no modulo puro e nao vira SQL.
          tx.deliveryOrder.findMany({
            where: {
              tenantId,
              branchId,
              status: { in: ['DISPATCHED', 'DELIVERED'] },
              returnedAt: null,
              returnDueAt: { not: null },
            },
            select: { status: true, returnDueAt: true, returnedAt: true },
          }),
          // ACERTO PENDENTE E CONTA PROPRIA, e nao um recorte do `groupBy`
          // por status. A pergunta e de DINHEIRO ("quanto falta receber?") e
          // quem a responde e `settledAt`; o status so delimita quem ja saiu
          // da loja. Nao pode sair do `groupBy` porque ele agrupa por status
          // e nao enxerga `settledAt`.
          //
          // Identico ao `count('DISPATCHED')` de antes enquanto nenhum
          // caminho gravar `deliveredAt` sem `settledAt`: todo DISPATCHED
          // tem `settledAt` nulo e todo DELIVERED tem `settledAt` gravado.
          tx.deliveryOrder.count({
            where: {
              tenantId,
              branchId,
              status: { in: ['DISPATCHED', 'DELIVERED'] },
              settledAt: null,
            },
          }),
          // As ocorrencias ATIVAS (Entregas V3 4.8): o mesmo numero da pilula
          // da doca (`readActiveIncidentOverview`).
          tx.deliveryIncident.count({
            where: {
              tenantId,
              branchId,
              status: { in: [...ACTIVE_INCIDENT_STATUSES] },
            },
          }),
        ]),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const count = (status: DeliveryStatus) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    const totalCount = groups.reduce(
      (sum, group) => sum + group._count._all,
      0,
    );
    const totalValue = groups.reduce(
      (sum, group) => sum + (group._sum.totalCents ?? 0),
      0,
    );
    const origin =
      branch.latitude != null && branch.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude }
        : null;
    const lateCount = origin
      ? lateDeliveries(
          dispatched
            .filter((d) => d.dispatchedAt != null)
            .map((d) => ({
              id: d.id,
              minutesOut: Math.round(
                (now.getTime() - d.dispatchedAt!.getTime()) / 60_000,
              ),
              etaMinutes:
                d.etaMinutes ??
                d.plannedEtaMinutes ??
                Math.max(
                  1,
                  Math.round(
                    Math.round(
                      haversineMeters(origin, {
                        lat: d.latitude,
                        lng: d.longitude,
                      }),
                    ) / 420,
                  ),
                ),
            })),
        ).length
      : 0;
    return {
      stats: {
        pending: count('PENDING'),
        assigned: count('ASSIGNED'),
        dispatched: count('DISPATCHED'),
        deliveredToday: count('DELIVERED'),
        awaitingSettlement,
        awaitingReturn,
        awaitingReturnLate: (returnsDue ?? []).filter((d) => returnLate(d, now))
          .length,
        pendingValueCents:
          groups.find((group) => group.status === 'PENDING')?._sum.totalCents ??
          0,
        avgTicketCents: totalCount ? Math.round(totalValue / totalCount) : 0,
        feesTodayCents: fees._sum.deliveryFeeCents ?? 0,
        openIncidents,
      },
      lateCount,
    };
  }

  async listCouriers(tenantId: string, branchId: string) {
    const couriers = await this.prisma.courier.findMany({
      where: { tenantId, branchId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    const active = await this.prisma.deliveryOrder.groupBy({
      by: ['courierId'],
      where: {
        tenantId,
        branchId,
        courierId: { not: null },
        status: { in: ['ASSIGNED', 'DISPATCHED'] },
      },
      _count: { _all: true },
    });
    const countById = new Map(
      active.map((row) => [row.courierId, row._count._all]),
    );
    return couriers.map((courier) => ({
      ...courier,
      activeCount: countById.get(courier.id) ?? 0,
    }));
  }

  /**
   * O modelo de pagamento so entra no banco com o campo que ELE usa preenchido.
   *
   * A alternativa seria aceitar e deixar o calculo devolver "nao configurado"
   * depois — mas ai a falta so apareceria no acerto, quando o entregador ja
   * rodou. Recusar no cadastro custa um segundo; descobrir no fim do mes custa
   * uma conversa ruim com quem trabalhou.
   *
   * A mensagem diz QUAL campo falta. "Dados invalidos" obrigaria o dono a
   * adivinhar entre quatro possibilidades.
   */
  private assertPayModelCompleto(input: {
    payModel?: string | null;
    payFixedCents?: number | null;
    payPerKmCents?: number | null;
    payPercentBps?: number | null;
    payZoneCents?: number[] | null;
  }) {
    switch (input.payModel) {
      case 'FIXED_PER_DELIVERY':
        if (input.payFixedCents == null) {
          throw new BadRequestException(
            'Informe o valor fixo por entrega para este entregador.',
          );
        }
        break;
      case 'PER_KM':
        if (input.payPerKmCents == null) {
          throw new BadRequestException(
            'Informe o valor por quilômetro para este entregador.',
          );
        }
        break;
      case 'PERCENT_OF_FEE':
        if (input.payPercentBps == null) {
          throw new BadRequestException(
            'Informe o percentual da taxa para este entregador.',
          );
        }
        break;
      case 'PER_ZONE':
        if (!input.payZoneCents || input.payZoneCents.length === 0) {
          throw new BadRequestException(
            'Informe o valor de cada faixa de distância para este entregador.',
          );
        }
        break;
      default:
        // `UNSET` e ausencia sao a mesma coisa aqui: cadastrar sem definir o
        // pagamento e legitimo (o dono acerta depois), e o calculo avisa.
        break;
    }
  }

  async createCourier(user: JwtPayload, input: CreateCourierDto) {
    const branchId = this.requireBranch(user);
    this.assertPayModelCompleto(input);
    const courier = await this.prisma.courier.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        name: input.name.trim(),
        phone: cleanOptional(input.phone),
        vehicle: input.vehicle ?? 'MOTO',
        plate: cleanOptional(input.plate)?.toUpperCase() ?? null,
        document: cleanOptional(input.document),
        notes: cleanOptional(input.notes),
        photoUrl: cleanOptional(input.photoUrl),
        ...(input.payModel ? { payModel: input.payModel } : {}),
        ...(input.payFixedCents != null
          ? { payFixedCents: input.payFixedCents }
          : {}),
        ...(input.payPerKmCents != null
          ? { payPerKmCents: input.payPerKmCents }
          : {}),
        ...(input.payPercentBps != null
          ? { payPercentBps: input.payPercentBps }
          : {}),
        ...(input.payZoneCents ? { payZoneCents: input.payZoneCents } : {}),
        // Sinapse (8.4): sem valor, herda o padrao da filial.
        capacityUnits: input.capacityUnits ?? null,
        maxStops: input.maxStops ?? null,
      },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.created',
      entity: 'Courier',
      entityId: courier.id,
      after: this.courierAuditSnapshot(courier),
    });
    return { ...courier, activeCount: 0 };
  }

  async updateCourier(user: JwtPayload, id: string, input: UpdateCourierDto) {
    const branchId = this.requireBranch(user);
    const before = await this.findCourier(user.tenantId, branchId, id);
    if (input.isActive === false)
      await this.assertCourierWithoutActiveDeliveries(
        user.tenantId,
        branchId,
        id,
      );
    /*
     * A checagem roda sobre o estado RESULTANTE, e nao sobre o que veio no
     * corpo: trocar so o `payModel` de fixo para por-km precisa encontrar um
     * valor por km — que pode ja estar salvo de uma configuracao anterior.
     * Validar so o payload recusaria uma edicao valida, e validar so o banco
     * deixaria passar uma edicao que apaga o valor.
     */
    this.assertPayModelCompleto({
      payModel: input.payModel ?? before.payModel,
      payFixedCents: input.payFixedCents ?? before.payFixedCents,
      payPerKmCents: input.payPerKmCents ?? before.payPerKmCents,
      payPercentBps: input.payPercentBps ?? before.payPercentBps,
      payZoneCents: input.payZoneCents ?? before.payZoneCents,
    });
    const courier = await this.prisma.courier.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.phone !== undefined
          ? { phone: cleanOptional(input.phone) }
          : {}),
        ...(input.vehicle !== undefined ? { vehicle: input.vehicle } : {}),
        ...(input.plate !== undefined
          ? { plate: cleanOptional(input.plate)?.toUpperCase() ?? null }
          : {}),
        ...(input.document !== undefined
          ? { document: cleanOptional(input.document) }
          : {}),
        ...(input.notes !== undefined
          ? { notes: cleanOptional(input.notes) }
          : {}),
        /* Mandar string vazia APAGA a foto — e a unica forma de o dono tirar
           um link que quebrou. `cleanOptional` transforma "" em null; omitir
           o campo mantem o que estava. */
        ...(input.photoUrl !== undefined
          ? { photoUrl: cleanOptional(input.photoUrl) }
          : {}),
        ...(input.isActive !== undefined
          ? {
              isActive: input.isActive,
              ...(!input.isActive ? { status: CourierStatus.OFFLINE } : {}),
            }
          : {}),
        ...(input.payModel !== undefined ? { payModel: input.payModel } : {}),
        ...(input.payFixedCents !== undefined
          ? { payFixedCents: input.payFixedCents }
          : {}),
        ...(input.payPerKmCents !== undefined
          ? { payPerKmCents: input.payPerKmCents }
          : {}),
        ...(input.payPercentBps !== undefined
          ? { payPercentBps: input.payPercentBps }
          : {}),
        ...(input.payZoneCents !== undefined
          ? { payZoneCents: input.payZoneCents }
          : {}),
        // Sinapse (8.4): `null` limpa (volta a herdar o padrao da filial);
        // omitido mantem.
        ...(input.capacityUnits !== undefined
          ? { capacityUnits: input.capacityUnits }
          : {}),
        ...(input.maxStops !== undefined ? { maxStops: input.maxStops } : {}),
      },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.updated',
      entity: 'Courier',
      entityId: id,
      // Os DOIS lados: um conserto que so tratasse `after` deixaria a placa
      // antiga gravada para sempre, e o sintoma seria zero.
      before: this.courierAuditSnapshot(before),
      after: this.courierAuditSnapshot(courier),
      // O que ESTA edicao mudou, pelo nome: mexer so na capacidade nao pode
      // parecer mexida na remuneracao (8.4).
      metadata: { changed: changedCourierFields(before, courier) },
    });
    return courier;
  }

  async updateCourierStatus(
    user: JwtPayload,
    id: string,
    status: CourierStatus,
  ) {
    const branchId = this.requireBranch(user);
    const before = await this.findCourier(user.tenantId, branchId, id);
    if (!before.isActive)
      throw new BadRequestException(
        'Ative o entregador antes de alterar o status',
      );
    if (status === CourierStatus.OFFLINE)
      await this.assertCourierWithoutActiveDeliveries(
        user.tenantId,
        branchId,
        id,
      );
    const courier = await this.prisma.courier.update({
      where: { id },
      data: { status },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.status_changed',
      entity: 'Courier',
      entityId: id,
      metadata: { from: before.status, to: status },
    });
    return courier;
  }

  async courierSummary(
    tenantId: string,
    branchId: string,
    query: CourierSummaryQueryDto,
    now: Date = new Date(),
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, id: branchId },
      select: {
        deliveryConfig: true,
        timezone: true,
        currency: true,
        locale: true,
      },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada');
    const regionalization = {
      timeZone: branch.timezone,
      currency: branch.currency,
      locale: branch.locale,
    };
    const localDay = resolveBranchDateRange({
      timeZone: branch.timezone,
      now,
    });
    let source: 'DAY' | 'CUSTOM' | 'CASH_REGISTER' = 'DAY';
    let cashRegister: {
      id: string;
      name: string;
      openedAt: Date | null;
      closedAt: Date | null;
    } | null = null;
    let from = localDay.startAt;
    let to = now;
    if (query.cashRegisterId) {
      cashRegister = await this.prisma.cashRegister.findFirst({
        where: { id: query.cashRegisterId, tenantId, branchId },
        select: { id: true, name: true, openedAt: true, closedAt: true },
      });
      if (!cashRegister?.openedAt)
        throw new NotFoundException('Caixa não encontrado ou ainda não aberto');
      source = 'CASH_REGISTER';
      from = cashRegister.openedAt;
      to = cashRegister.closedAt ?? now;
    } else if (query.from || query.to) {
      source = 'CUSTOM';
      from = query.from
        ? courierRangeBoundary(query.from, 'start', branch.timezone)
        : from;
      to = query.to
        ? courierRangeBoundary(query.to, 'end', branch.timezone)
        : to;
    }
    if (from >= to) throw new BadRequestException('Período inválido');

    const inRange = { gte: from, lte: to };
    const [couriers, deliveries, payments] = await Promise.all([
      this.prisma.courier.findMany({
        where: { tenantId, branchId },
        orderBy: { name: 'asc' },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          courierId: { not: null },
          // `settledAt` ENTRA NESTA BUSCA PORQUE ELE PODE SER O UNICO CARIMBO
          // DENTRO DA JANELA.
          //
          // Enquanto `deliveredAt` e `settledAt` nasciam no mesmo instante,
          // procurar por um achava o outro. Com o toque do motoboy marcando a
          // entrega, os dois se separam: uma entrega tocada as 23h55 e baixada
          // as 00h10 tem TODOS os outros carimbos no dia anterior. Sem esta
          // linha ela nao seria nem lida — e o dinheiro dela sumiria do
          // relatorio do dia em que entrou na gaveta, sem deixar rastro.
          OR: [
            { assignedAt: inRange },
            { dispatchedAt: inRange },
            { deliveredAt: inRange },
            { settledAt: inRange },
          ],
        },
        select: {
          id: true,
          code: true,
          courierId: true,
          status: true,
          totalCents: true,
          deliveryFeeCents: true,
          // O "% da taxa" do entregador e sobre a COTADA (decisao 11/11).
          quotedFeeCents: true,
          distanceMeters: true,
          // A ida medida por maquina. Entra no relatorio porque, com a
          // distancia cobrada congelada, ela e a UNICA ida que existe em
          // pedido nascido sem cotacao previa — sem ela o entregador do
          // canal do parceiro apareceria com zero km rodado.
          plannedLegMeters: true,
          assignedAt: true,
          dispatchedAt: true,
          deliveredAt: true,
          arrivedAt: true,
          settledAt: true,
          returnedAt: true,
          // O relato do motoboy pelo link: o atraso de retorno por entregador
          // sai daqui, pelo relogio do servidor.
          courierReportedDeliveredAt: true,
          courierReportedReturnAt: true,
          returnDueAt: true,
          etaMinutes: true,
          // O prazo congelado no aceite. Sem ele a pontualidade compara o
          // ETA do despacho com ele mesmo.
          promisedDeadlineAt: true,
          returnDistanceMeters: true,
          totalTravelMeters: true,
          paymentStatus: true,
          paymentMethod: true,
          amountReceivedCents: true,
          changeCents: true,
        },
      }),
      this.prisma.externalPaymentRecord.findMany({
        where: {
          tenantId,
          branchId,
          createdAt: inRange,
          ...(query.cashRegisterId
            ? { cashRegisterId: query.cashRegisterId }
            : {}),
          bill: { order: { delivery: { courierId: { not: null } } } },
        },
        select: {
          id: true,
          amountCents: true,
          tenderedCents: true,
          changeCents: true,
          method: true,
          createdAt: true,
          cashRegisterId: true,
          bill: {
            select: {
              order: {
                select: {
                  delivery: { select: { id: true, courierId: true } },
                },
              },
            },
          },
        },
      }),
    ]);

    const paymentsByCourier = new Map<
      string,
      { totalCents: number; byMethod: Record<string, number> }
    >();
    const paymentsByDelivery = new Map<string, typeof payments>();
    for (const payment of payments) {
      const linkedDelivery = payment.bill.order?.delivery;
      const courierId = linkedDelivery?.courierId;
      if (!courierId) continue;
      const bucket = paymentsByCourier.get(courierId) ?? {
        totalCents: 0,
        byMethod: {},
      };
      bucket.totalCents += payment.amountCents;
      bucket.byMethod[payment.method] =
        (bucket.byMethod[payment.method] ?? 0) + payment.amountCents;
      paymentsByCourier.set(courierId, bucket);
      if (linkedDelivery?.id) {
        const ownPayments = paymentsByDelivery.get(linkedDelivery.id) ?? [];
        ownPayments.push(payment);
        paymentsByDelivery.set(linkedDelivery.id, ownPayments);
      }
    }

    // The same frozen bands used to charge the customer determine zone pay.
    const faixasDaFilial = branch.deliveryConfig;
    const linkStates = await this.courierLinkStates(
      tenantId,
      branchId,
      couriers.map((courier) => courier.id),
      now,
    );

    /*
     * TODAS as linhas de pagamento do periodo, de todos os entregadores. E o
     * mesmo array que alimenta cada `row.pay`: uma conta so, uma verdade so.
     */
    const linhasDePagamento: CourierPayResult[] = [];

    const rows = couriers.map((courier) => {
      const own = deliveries.filter(
        (delivery) => delivery.courierId === courier.id,
      );
      /*
       * DUAS COORTES, PORQUE ESTA TELA FAZ DUAS PERGUNTAS DIFERENTES.
       *
       * Ate 19/09/2026 uma coorte so respondia as duas, e isso funcionava por
       * ACIDENTE: `deliveredAt` e `settledAt` nasciam no mesmo instante, no
       * mesmo objeto `data`, nas duas baixas. Com o toque do motoboy os dois
       * relogios se separam de verdade — a porta as 23h55, a gaveta as 00h10 —
       * e uma coorte so passa a responder errado uma das perguntas, sempre.
       *
       * `delivered` e a coorte da PORTA. Ela responde "o que esta pessoa fez
       * no periodo": quantas entregou, quanto tempo levou, se cumpriu o prazo,
       * quantos km rodou, e QUANTO RECEBE por isso. O trabalho dela aconteceu
       * na hora em que ela tocou, e e nessa hora que ele conta.
       *
       * `acertadas` e a coorte da GAVETA. Ela responde "quanto dinheiro desta
       * pessoa passou pelo caixa no periodo": bruto, taxas, e — a mais
       * importante — a DIFERENCA DE CONCILIACAO. Essa tem de sair daqui
       * obrigatoriamente, porque o outro lado da subtracao sao os
       * `ExternalPaymentRecord`, que ja sao janelados por `createdAt`, o
       * instante da baixa. Subtrair recebimento-da-gaveta de bruto-da-porta
       * produziria, TODA NOITE, uma diferenca fantasma nos dois dias: sobra no
       * dia da porta, falta no dia da gaveta. E essa diferenca nao e um numero
       * qualquer — ela acusa alguem de estar com dinheiro no bolso, e dispara
       * o insight "Ha R$ X entre vendas entregues e recebimentos". Acusar um
       * motoboy honesto por causa de um relogio e o pior defeito que esta tela
       * pode ter.
       *
       * O que caiu entre as duas — entregue e ainda nao acertado — nao some e
       * nao vira diferenca: ele aparece com nome e VALOR proprios em
       * `awaitingSettlement` / `awaitingSettlementCents`, que e a fila, nao a
       * divergencia.
       */
      const delivered = own.filter(
        (delivery) =>
          delivery.deliveredAt &&
          delivery.deliveredAt >= from &&
          delivery.deliveredAt <= to,
      );
      const acertadas = own.filter(
        (delivery) =>
          delivery.settledAt &&
          delivery.settledAt >= from &&
          delivery.settledAt <= to,
      );
      const durations = delivered
        .filter((delivery) => delivery.dispatchedAt)
        .map((delivery) =>
          Math.max(
            0,
            (delivery.deliveredAt!.getTime() -
              delivery.dispatchedAt!.getTime()) /
              60_000,
          ),
        );
      /*
       * ATRASO MEDIDO CONTRA A PROMESSA, quando ela existe.
       *
       * O prazo antigo nascia no DESPACHO (`dispatchedAt + etaMinutes`): todo
       * minuto perdido na cozinha e na bancada sumia da conta, e uma entrega
       * que ficou 40 minutos parada e saiu voando aparecia como pontual. Pior:
       * e este numero que alimenta o insight de "concentracao de atrasos", que
       * aponta o dedo para o entregador que cumpriu a parte dele.
       *
       * O fallback legado fica porque toda entrega criada antes desta frente
       * tem `promisedDeadlineAt` nulo — remover o fallback zeraria o historico
       * de pontualidade em vez de corrigi-lo.
       */
      const lateCount = delivered.filter((delivery) => {
        const deadline = deliveryDeadline(delivery);
        return deadline.at
          ? delivery.deliveredAt!.getTime() > deadline.at.getTime()
          : false;
      }).length;
      const payment = paymentsByCourier.get(courier.id) ?? {
        totalCents: 0,
        byMethod: {},
      };
      return {
        courier: {
          id: courier.id,
          name: courier.name,
          vehicle: courier.vehicle,
          plate: courier.plate,
          isActive: courier.isActive,
          ...(linkStates.get(courier.id) ?? NO_COURIER_LINK),
        },
        assigned: own.filter(
          (delivery) =>
            delivery.assignedAt &&
            delivery.assignedAt >= from &&
            delivery.assignedAt <= to,
        ).length,
        dispatched: own.filter(
          (delivery) =>
            delivery.dispatchedAt &&
            delivery.dispatchedAt >= from &&
            delivery.dispatchedAt <= to,
        ).length,
        delivered: delivered.length,
        // BRUTO E TAXA SAO DINHEIRO, entao saem da coorte da gaveta. Somar o
        // bruto da PORTA contra o recebido da GAVETA e a subtracao que produz
        // a diferenca fantasma.
        grossCents: acertadas.reduce(
          (sum, delivery) => sum + delivery.totalCents,
          0,
        ),
        deliveryFeesCents: acertadas.reduce(
          (sum, delivery) => sum + (delivery.deliveryFeeCents ?? 0),
          0,
        ),
        receivedCents: payment.totalCents,
        receivedByMethod: payment.byMethod,
        outboundDistanceMeters: delivered.reduce(
          (sum, delivery) => sum + (outboundDistance(delivery).meters ?? 0),
          0,
        ),
        /*
         * DE ONDE VEIO A QUILOMETRAGEM que este relatorio esta somando.
         *
         * `CHARGED` significa distancia COBRADA do cliente (pedido do link
         * publico, congelada na cotacao), nao distancia rodada. E a melhor
         * aproximacao disponivel enquanto nao houver GPS do entregador, mas
         * quem vai PAGAR essa pessoa precisa ler isso na tela — descobrir
         * depois, no acerto, e como a conversa sobre dinheiro azeda.
         */
        outboundDistanceSources: distanceSourceTally(delivered),
        returnDistanceMeters: delivered.reduce(
          (sum, delivery) => sum + (delivery.returnDistanceMeters ?? 0),
          0,
        ),
        totalDistanceMeters: delivered.reduce(
          (sum, delivery) => sum + travelledMeters(delivery),
          0,
        ),
        distanceMeters: delivered.reduce(
          (sum, delivery) => sum + travelledMeters(delivery),
          0,
        ),
        // A LINHA QUE O DONO ABRE PARA ACERTAR COM O MOTOBOY. Ela ja
        // perguntava por `settledAt`; o que sobrava era a amarra ao status
        // DISPATCHED, uma conjuncao que ESTREITA o conjunto e derrubaria dele
        // justamente a entrega relatada e ainda nao prestada contas. O status
        // fica apenas para delimitar quem ja saiu da loja.
        awaitingSettlement: own.filter(
          (delivery) =>
            (delivery.status === 'DISPATCHED' ||
              delivery.status === 'DELIVERED') &&
            !delivery.settledAt,
        ).length,
        /*
         * QUANTO ESTA NA RUA, EM REAIS — e nao so quantas entregas.
         *
         * Este campo nasce junto com a separacao das duas coortes, e existe
         * para que a tela nao precise de aritmetica de cabeca. Com o toque do
         * motoboy, "entregues" (a porta) e "bruto" (a gaveta) deixam de casar
         * numero a numero, e sem este valor o dono veria 12 entregas ao lado
         * de um bruto de 11 e nao teria como saber onde foi parar a decima
         * segunda. Agora tem: ela esta aqui, com nome e valor.
         *
         * Conta pelo `totalCents`, o mesmo campo do bruto, para que
         * `grossCents + awaitingSettlementCents` seja uma soma que fecha.
         */
        awaitingSettlementCents: own
          .filter(
            (delivery) =>
              (delivery.status === 'DISPATCHED' ||
                delivery.status === 'DELIVERED') &&
              !delivery.settledAt,
          )
          .reduce((sum, delivery) => sum + delivery.totalCents, 0),
        awaitingReturn: own.filter(
          (delivery) => delivery.status === 'DELIVERED' && !delivery.returnedAt,
        ).length,
        awaitingReturnLate: own.filter((delivery) => returnLate(delivery, now))
          .length,
        // A DIFERENCA E DOS DOIS LADOS DA GAVETA. Ver a nota das duas coortes
        // acima: e esta subtracao, e so ela, que acusa alguem.
        reconciliationDifferenceCents:
          acertadas.reduce((sum, delivery) => sum + delivery.totalCents, 0) -
          payment.totalCents,
        averageDeliveryMinutes: durations.length
          ? Math.round(
              durations.reduce((sum, duration) => sum + duration, 0) /
                durations.length,
            )
          : null,
        lateCount,
        onTimeRate: delivered.length
          ? Math.round(
              ((delivered.length - lateCount) / delivered.length) * 100,
            )
          : null,
        /*
         * QUANTO PAGAR A ESTA PESSOA pelas entregas concluidas no periodo.
         *
         * So conta `delivered`: pagar por entrega em rota seria adiantamento, e
         * adiantamento e decisao do dono, nao efeito colateral de um relatorio.
         *
         * `pendentes` e `motivos` viajam junto com o total de proposito. Um
         * numero sozinho pareceria completo, e a parte que precisa de decisao
         * humana — "duas entregas sem valor porque falta X" — e justamente a
         * que sumiria.
         */
        pay: (() => {
          const config = {
            payModel: courier.payModel,
            payFixedCents: courier.payFixedCents,
            payPerKmCents: courier.payPerKmCents,
            payPercentBps: courier.payPercentBps,
            payZoneCents: courier.payZoneCents,
          };
          const linhas = delivered.map((delivery) =>
            courierPayForDelivery(
              config,
              {
                totalTravelMeters: delivery.totalTravelMeters,
                // Mesma regra do relatorio: cobrada quando existe, planejada
                // quando nao. Ler so `distanceMeters` deixaria de pagar o km
                // do pedido de canal, que nunca teve cotacao previa.
                outboundMeters: outboundDistance(delivery).meters,
                deliveryFeeCents: delivery.deliveryFeeCents,
                quotedFeeCents: delivery.quotedFeeCents,
              },
              faixasDaFilial as never,
              regionalization,
            ),
          );
          /*
           * AS MESMAS LINHAS somam o total do periodo, logo abaixo. Somar de
           * novo a partir dos totais por entregador daria duas contas que
           * divergem na primeira mudanca aqui — e a que o dono le seria a
           * errada.
           */
          linhasDePagamento.push(...linhas);
          return { model: courier.payModel, ...courierPayTotal(linhas) };
        })(),
        deliveries: delivered.map((delivery) => {
          const ownPayments = paymentsByDelivery.get(delivery.id) ?? [];
          const deliveredAt = delivery.deliveredAt!;
          const deadline = deliveryDeadline(delivery);
          const outbound = outboundDistance(delivery);
          const travelMinutes = delivery.dispatchedAt
            ? Math.max(
                0,
                Math.round(
                  (deliveredAt.getTime() - delivery.dispatchedAt.getTime()) /
                    60_000,
                ),
              )
            : null;
          const returnMinutes = delivery.returnedAt
            ? Math.max(
                0,
                Math.round(
                  (delivery.returnedAt.getTime() - deliveredAt.getTime()) /
                    60_000,
                ),
              )
            : null;
          return {
            id: delivery.id,
            code: delivery.code,
            totalCents: delivery.totalCents,
            deliveryFeeCents: delivery.deliveryFeeCents ?? 0,
            dispatchedAt: delivery.dispatchedAt?.toISOString() ?? null,
            arrivedAt: delivery.arrivedAt?.toISOString() ?? null,
            deliveredAt: deliveredAt.toISOString(),
            returnedAt: delivery.returnedAt?.toISOString() ?? null,
            travelMinutes,
            returnMinutes,
            onTime: deadline.at
              ? deliveredAt.getTime() <= deadline.at.getTime()
              : null,
            // Contra QUE prazo a linha foi julgada. `DISPATCH_ETA` e o legado:
            // ele nao enxerga o tempo de cozinha, e a tela precisa poder dizer
            // isso em vez de apresentar os dois como a mesma medida.
            deadlineSource: deadline.source,
            deadlineAt: deadline.at?.toISOString() ?? null,
            outboundMeters: outbound.meters ?? 0,
            outboundSource: outbound.source,
            returnMeters: delivery.returnDistanceMeters ?? 0,
            totalMeters: travelledMeters(delivery),
            paymentStatus: delivery.paymentStatus,
            paymentMethod: delivery.paymentMethod,
            receivedCents: ownPayments.reduce(
              (sum, entry) => sum + entry.amountCents,
              0,
            ),
            tenderedCents: ownPayments.reduce(
              (sum, entry) => sum + entry.tenderedCents,
              0,
            ),
            changeCents: ownPayments.reduce(
              (sum, entry) => sum + entry.changeCents,
              0,
            ),
            cashRegisterId: ownPayments[0]?.cashRegisterId ?? null,
          };
        }),
      };
    });

    const observed = rows.filter((row) => row.delivered > 0);
    const worstDelay = [...observed].sort(
      (left, right) =>
        right.lateCount - left.lateCount || right.delivered - left.delivered,
    )[0];
    const reconciliationDifferenceCents = rows.reduce(
      (sum, row) => sum + row.reconciliationDifferenceCents,
      0,
    );
    const awaitingReturn = rows.reduce(
      (sum, row) => sum + row.awaitingReturn,
      0,
    );
    /*
     * QUANTO PAGAR NO PERIODO INTEIRO — a pergunta que o dono faz quando abre
     * este relatorio, e que este objeto nao respondia.
     *
     * O total sai discriminado (`nada` / `parcial` / `completo`): somar so o
     * que deu certo e apresentar como total do periodo seria o mesmo defeito do
     * "R$ 0,00", em escala maior — um numero com cara de fechado cobrindo as
     * entregas que ninguem sabe quanto valem.
     */
    const pay = courierPayTotal(linhasDePagamento);
    const couriersComPagamentoPendente = rows.filter(
      (row) => row.pay.pendentes > 0,
    ).length;

    /*
     * A ESCADA DA SINAPSE, E POR QUE ELA GANHOU UM DEGRAU.
     *
     * Ela olhava diferenca de caixa, retorno pendente e atraso. Nenhum desses
     * olha pagamento — entao um quadro com tudo zerado e DUAS entregas sem
     * saber quanto pagar caia no ramo saudavel, em verde. Verde e uma
     * afirmacao: "esta tudo certo". Com pendencia de pagamento em qualquer
     * linha, nao esta, e o degrau novo fica logo acima do saudavel para nao
     * esconder os avisos que ja existiam.
     *
     * `code` e `data` SAO O CONTRATO: a tela monta a frase com `t()` a partir
     * deles. `title`, `message` e `evidence` em portugues continuam aqui como
     * caminho legado — texto pronto vindo do servidor nunca entra no catalogo e
     * nunca troca de idioma, e sai quando as telas passarem a montar pelo
     * codigo.
     */
    const insight =
      reconciliationDifferenceCents > 0
        ? {
            status: 'ATTENTION' as const,
            code: 'RECONCILIATION_DIFFERENCE' as const,
            data: {
              differenceCents: reconciliationDifferenceCents,
              delivered: rows.reduce((sum, row) => sum + row.delivered, 0),
              receivedCents: rows.reduce(
                (sum, row) => sum + row.receivedCents,
                0,
              ),
            },
            title: 'ALI encontrou valor ainda não conciliado',
            message: `Há ${formatMoney(reconciliationDifferenceCents, regionalization)} entre vendas entregues e recebimentos vinculados ao período. Revise baixas, pré-pagamentos e caixa.`,
            evidence: [
              `${rows.reduce((sum, row) => sum + row.delivered, 0)} entrega(s) concluída(s)`,
              `${formatMoney(
                rows.reduce((sum, row) => sum + row.receivedCents, 0),
                regionalization,
              )} recebido(s)`,
            ],
          }
        : awaitingReturn > 0
          ? {
              status: 'ATTENTION' as const,
              code: 'AWAITING_RETURN' as const,
              data: { awaitingReturn },
              title: 'ALI aguarda retorno operacional',
              message: `${awaitingReturn} entrega(s) já foram baixadas, mas o retorno à loja ainda não foi confirmado. A quilometragem do turno permanece provisória.`,
              evidence: [
                `${awaitingReturn} retorno(s) pendente(s)`,
                'Distância total ainda estimada',
              ],
            }
          : !worstDelay
            ? {
                status: 'INSUFFICIENT_EVIDENCE' as const,
                code: 'NO_EVIDENCE' as const,
                data: {},
                title: 'ALI aguardando evidência',
                message:
                  'Ainda não há entregas concluídas neste período para comparar desempenho.',
                evidence: ['0 entregas concluídas no intervalo'],
              }
            : worstDelay.lateCount > 0
              ? {
                  status: 'ATTENTION' as const,
                  code: 'LATE_CONCENTRATION' as const,
                  data: {
                    courierName: worstDelay.courier.name,
                    lateCount: worstDelay.lateCount,
                    delivered: worstDelay.delivered,
                    onTimeRate: worstDelay.onTimeRate ?? 0,
                    averageMinutes: worstDelay.averageDeliveryMinutes ?? 0,
                  },
                  title: 'ALI detectou concentração de atrasos',
                  message: `${worstDelay.courier.name} concentrou ${worstDelay.lateCount} atraso(s). Revise sequência, raio e carga antes da próxima saída.`,
                  evidence: [
                    `${worstDelay.delivered} entrega(s) concluída(s)`,
                    `${worstDelay.onTimeRate ?? 0}% no prazo`,
                    `${worstDelay.averageDeliveryMinutes ?? 0} min de tempo médio`,
                  ],
                }
              : pay.pendentes > 0
                ? {
                    status: 'ATTENTION' as const,
                    code: 'PAY_PENDING' as const,
                    data: {
                      pendingDeliveries: pay.pendentes,
                      couriers: couriersComPagamentoPendente,
                    },
                    title: 'ALI encontrou entrega sem valor de entregador',
                    message: `${pay.pendentes} entrega(s) concluída(s) ainda não têm quanto pagar ao entregador. O acerto do período fica incompleto até isso ser resolvido.`,
                    evidence: [
                      `${pay.pendentes} entrega(s) sem valor`,
                      `${couriersComPagamentoPendente} entregador(es) afetado(s)`,
                    ],
                  }
                : {
                    status: 'HEALTHY' as const,
                    code: 'ON_TIME' as const,
                    data: {
                      delivered: observed.reduce(
                        (sum, row) => sum + row.delivered,
                        0,
                      ),
                    },
                    title: 'ALI confirma operação no prazo',
                    message:
                      'As entregas observadas no período foram concluídas dentro do ETA registrado.',
                    evidence: [
                      `${observed.reduce((sum, row) => sum + row.delivered, 0)} entrega(s) analisada(s)`,
                      '0 atrasos observados',
                    ],
                  };

    return {
      source,
      from: from.toISOString(),
      to: to.toISOString(),
      cashRegister: cashRegister
        ? {
            ...cashRegister,
            openedAt: cashRegister.openedAt?.toISOString(),
            closedAt: cashRegister.closedAt?.toISOString() ?? null,
          }
        : null,
      totals: {
        couriers: rows.filter(
          (row) => row.assigned || row.dispatched || row.delivered,
        ).length,
        delivered: rows.reduce((sum, row) => sum + row.delivered, 0),
        grossCents: rows.reduce((sum, row) => sum + row.grossCents, 0),
        deliveryFeesCents: rows.reduce(
          (sum, row) => sum + row.deliveryFeesCents,
          0,
        ),
        receivedCents: rows.reduce((sum, row) => sum + row.receivedCents, 0),
        outboundDistanceMeters: rows.reduce(
          (sum, row) => sum + row.outboundDistanceMeters,
          0,
        ),
        returnDistanceMeters: rows.reduce(
          (sum, row) => sum + row.returnDistanceMeters,
          0,
        ),
        totalDistanceMeters: rows.reduce(
          (sum, row) => sum + row.totalDistanceMeters,
          0,
        ),
        awaitingSettlement: rows.reduce(
          (sum, row) => sum + row.awaitingSettlement,
          0,
        ),
        awaitingReturn: rows.reduce((sum, row) => sum + row.awaitingReturn, 0),
        awaitingReturnLate: rows.reduce(
          (sum, row) => sum + row.awaitingReturnLate,
          0,
        ),
        reconciliationDifferenceCents: rows.reduce(
          (sum, row) => sum + row.reconciliationDifferenceCents,
          0,
        ),
        /*
         * O TOTAL A PAGAR DO PERIODO. Os cartoes falavam de venda, caixa e km e
         * nenhum respondia "quanto eu pago". A parte incompleta viaja junto de
         * proposito: sem ela este numero pareceria fechado.
         */
        pay,
      },
      insight,
      rows,
    };
  }

  // -------- Ações reais (transições + timestamps) --------

  async assign(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    courierId: string,
    actorId?: string,
    expectedVersion: number | null = null,
  ) {
    const outcome = await this.prisma.$transaction(async (tx) => {
      /*
       * AS TRAVAS EM ORDEM DE ID (Entregas V3 8.7). Sob o recibo HTTP (a
       * transacao ambiente do kernel), a otimizacao abaixo roda na MESMA
       * transacao e reescreve a fila deste entregador. Travar a entrega e,
       * depois, as linhas da fila na ordem da fila cruzaria com a saida que
       * trava as mesmas linhas por id. Entao a fila e a entrega sao travadas
       * juntas, por id, ANTES do entregador — e a otimizacao so escreve linha
       * ja travada.
       */
      const fila = await tx.deliveryOrder.findMany({
        where: { tenantId, branchId, courierId, status: 'ASSIGNED' },
        select: { id: true },
      });
      await lockDeliveriesInIdOrder(tx, tenantId, branchId, [
        deliveryId,
        ...fila.map((parada) => parada.id),
      ]);
      return this.assignWithin(tx, {
        tenantId,
        branchId,
        deliveryId,
        courierId,
        actorId: actorId ?? null,
        expectedVersion,
      });
    });
    // O aviso sai DEPOIS da otimizacao, que tambem escreve (`routeSeq`,
    // `etaMinutes`): avisar antes faria a outra tela buscar uma rota com a
    // ordem das paradas ainda pela metade.
    const optimized = await this.optimizeCourierRoute(
      tenantId,
      branchId,
      courierId,
    );
    this.announce(tenantId, branchId, deliveryId, 'assign');
    // O otimizador reescreve a fila com `version + 1` (Entregas V3, 5.1): a
    // versao devolvida e a que a linha tem DEPOIS dele.
    return {
      ...optimized,
      ...outcome,
      version:
        outcome.version +
        (optimized.rewrittenStopIds.includes(deliveryId) ? 1 : 0),
    };
  }

  /**
   * O NUCLEO DA ATRIBUICAO (Entregas V3 8.7): guardas, CAS da versao e a
   * trilha, na transacao de quem chama. Dois chamadores, a MESMA regra:
   *
   *   - `assign` (o operador, parada a parada);
   *   - a aplicacao do plano da Sinapse, para as paradas PENDING da corrida
   *     aprovada (`source: 'SINAPSE'`), dentro da transacao da saida.
   *
   * AS TRAVAS: a entrega `FOR UPDATE` (reentrante: quem chama pode ja te-la
   * travado na ordem de id) e, depois dela, o entregador `FOR SHARE`. A saida
   * que monta a corrida deste entregador segura a linha dele
   * `FOR NO KEY UPDATE` enquanto confere a composicao: com a trava compartilhada aqui, uma
   * atribuicao ou termina antes da conferencia (e a saida a ve) ou espera o
   * commit da saida (e a parada fica na fila, fora da corrida). Nunca meia
   * composicao. Nenhuma entrega e travada depois do entregador aqui dentro.
   */
  async assignWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      deliveryId: string;
      courierId: string;
      actorId?: string | null;
      expectedVersion: number | null;
      /** Quem decidiu: o operador (padrao) ou o plano aplicado da Sinapse. */
      source?: 'MANUAL' | 'SINAPSE';
      /** A decisao da Sinapse aplicada, para a trilha. */
      decisionId?: string;
    },
  ): Promise<{ version: number; replayed: boolean }> {
    const { tenantId, branchId, deliveryId, courierId, expectedVersion } =
      input;
    const locked = await lockDeliveryForUpdate(
      tx,
      tenantId,
      branchId,
      deliveryId,
    );
    if (!locked) throw new NotFoundException('Entrega não encontrada');
    await lockCourierForShare(tx, tenantId, branchId, courierId);

    const delivery = await tx.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: {
        status: true,
        courierId: true,
        version: true,
        // De quem e a logistica (C08): lida sob a trava da entrega.
        order: { select: { channelLink: { select: { deliveredBy: true } } } },
      },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    if (expectedVersion !== null && delivery.version !== expectedVersion) {
      throw new PreconditionFailedException({
        code: 'DELIVERY_VERSION_MISMATCH',
        message: 'A entrega mudou. Recarregue antes de atribuir.',
        currentVersion: delivery.version,
      });
    }
    if (delivery.status === 'ASSIGNED') {
      if (delivery.courierId === courierId) {
        return { version: delivery.version, replayed: true };
      }
      throw new ConflictException({
        code: 'DELIVERY_REASSIGN_REQUIRED',
        message:
          'A entrega já tem outro entregador. Use a troca explícita, com motivo e a versão atual.',
        currentVersion: delivery.version,
        currentCourierId: delivery.courierId,
      });
    }
    if (delivery.status !== 'PENDING') {
      throw new BadRequestException('Só dá para atribuir uma entrega pendente');
    }
    /*
     * A ENTREGA E DO PARCEIRO (27/09/2026, C08). O aceite nao cria rota
     * para pedido com `deliveredBy = IFOOD`, mas o vinculo e reescrito pelo
     * polling: a logistica pode passar para o parceiro DEPOIS de a entrega
     * nascer aqui. Atribuir alguem da casa entao manda duas motos ao mesmo
     * endereco — a do parceiro, que a loja paga, e a propria.
     */
    if (isPartnerLogistics(delivery.order?.channelLink)) {
      throw partnerLogisticsConflict(deliveryId);
    }

    const [courier, partnerDriver] = await Promise.all([
      tx.courier.findFirst({
        where: { id: courierId, tenantId, branchId },
      }),
      tx.channelDriverRequest.findFirst({
        where: {
          tenantId,
          branchId,
          deliveryOrderId: deliveryId,
          status: { in: ['REQUESTED', 'ASSIGNED'] },
        },
        select: { status: true },
      }),
    ]);
    if (!courier) throw new NotFoundException('Entregador não encontrado');
    if (!courier.isActive || courier.status === CourierStatus.OFFLINE) {
      throw new BadRequestException(
        'Entregador precisa estar ativo e disponível',
      );
    }
    if (partnerDriver) {
      throw new ConflictException({
        code: 'DELIVERY_PARTNER_DRIVER_LIVE',
        message:
          'Esta entrega já tem entregador do iFood em andamento. Cancele o entregador do parceiro antes de atribuir alguém da casa.',
      });
    }

    const assigned = await tx.deliveryOrder.updateMany({
      where: {
        id: deliveryId,
        tenantId,
        branchId,
        status: 'PENDING',
        courierId: null,
        version: delivery.version,
      },
      data: {
        status: 'ASSIGNED',
        courierId,
        assignedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (assigned.count !== 1) {
      throw new ConflictException({
        code: 'DELIVERY_ASSIGN_RACE',
        message:
          'Outro entregador venceu esta atribuição. Recarregue a Central de Rotas.',
      });
    }
    await this.audit.createWithin(tx, {
      tenantId,
      branchId,
      userId: input.actorId ?? undefined,
      action: 'delivery.assigned',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      metadata: {
        courierId,
        previousVersion: delivery.version,
        version: delivery.version + 1,
        // Quem decidiu a atribuicao (8.7): o operador ou o plano aplicado.
        ...(input.source === 'SINAPSE'
          ? { source: 'SINAPSE', decisionId: input.decisionId ?? null }
          : {}),
      },
    });
    return { version: delivery.version + 1, replayed: false };
  }

  async reassign(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    courierId: string,
    rawReason: string,
    actorId: string | undefined,
    expectedVersion: number,
  ) {
    const reason = rawReason.trim();
    const outcome = await this.prisma.$transaction(async (tx) => {
      /*
       * AS TRAVAS EM ORDEM DE ID (Entregas V3 8.7), pelo mesmo motivo da
       * atribuicao: sob o recibo HTTP, as duas otimizacoes abaixo reescrevem
       * as filas do entregador antigo e do novo na MESMA transacao. A entrega
       * e as duas filas sao travadas juntas, por id, antes de qualquer linha
       * de entregador.
       */
      const filaNova = await tx.deliveryOrder.findMany({
        where: { tenantId, branchId, status: 'ASSIGNED', courierId },
        select: { id: true },
      });
      const atual = await tx.deliveryOrder.findFirst({
        where: { id: deliveryId, tenantId, branchId },
        select: { courierId: true },
      });
      const filaAntiga = atual?.courierId
        ? await tx.deliveryOrder.findMany({
            where: {
              tenantId,
              branchId,
              status: 'ASSIGNED',
              courierId: atual.courierId,
            },
            select: { id: true },
          })
        : [];
      await lockDeliveriesInIdOrder(tx, tenantId, branchId, [
        deliveryId,
        ...filaNova.map((parada) => parada.id),
        ...filaAntiga.map((parada) => parada.id),
      ]);
      const locked = await lockDeliveryForUpdate(
        tx,
        tenantId,
        branchId,
        deliveryId,
      );
      if (!locked) throw new NotFoundException('Entrega não encontrada');
      const delivery = await tx.deliveryOrder.findFirst({
        where: { id: deliveryId, tenantId, branchId },
        select: {
          status: true,
          courierId: true,
          version: true,
          order: { select: { channelLink: { select: { deliveredBy: true } } } },
        },
      });
      if (!delivery) throw new NotFoundException('Entrega não encontrada');
      if (delivery.version !== expectedVersion) {
        throw new PreconditionFailedException({
          code: 'DELIVERY_VERSION_MISMATCH',
          message: 'A entrega mudou. Recarregue antes de trocar o entregador.',
          currentVersion: delivery.version,
        });
      }
      if (delivery.status !== 'ASSIGNED' || !delivery.courierId) {
        throw new ConflictException({
          code: 'DELIVERY_REASSIGN_INVALID_STATE',
          message: 'Somente uma entrega atribuída pode trocar de entregador.',
          currentVersion: delivery.version,
        });
      }
      if (delivery.courierId === courierId) {
        return {
          previousCourierId: delivery.courierId,
          version: delivery.version,
          replayed: true,
        } as const;
      }
      // A logistica passou para o parceiro depois da atribuicao (C08): trocar
      // por outra pessoa da casa manteria a duplicidade. A saida e liberar.
      if (isPartnerLogistics(delivery.order?.channelLink)) {
        throw partnerLogisticsConflict(deliveryId);
      }

      const [courier, partnerDriver] = await Promise.all([
        tx.courier.findFirst({
          where: { id: courierId, tenantId, branchId },
        }),
        tx.channelDriverRequest.findFirst({
          where: {
            tenantId,
            branchId,
            deliveryOrderId: deliveryId,
            status: { in: ['REQUESTED', 'ASSIGNED'] },
          },
          select: { id: true },
        }),
      ]);
      if (!courier) throw new NotFoundException('Entregador não encontrado');
      if (!courier.isActive || courier.status === CourierStatus.OFFLINE) {
        throw new BadRequestException(
          'Entregador precisa estar ativo e disponível',
        );
      }
      if (partnerDriver) {
        throw new ConflictException({
          code: 'DELIVERY_PARTNER_DRIVER_LIVE',
          message:
            'Cancele o entregador do parceiro antes de trocar o entregador da casa.',
        });
      }

      const changed = await tx.deliveryOrder.updateMany({
        where: {
          id: deliveryId,
          tenantId,
          branchId,
          status: 'ASSIGNED',
          courierId: delivery.courierId,
          version: delivery.version,
        },
        data: {
          courierId,
          assignedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException({
          code: 'DELIVERY_REASSIGN_RACE',
          message: 'A troca perdeu a disputa para outra alteração da entrega.',
        });
      }
      await releaseCourierIfIdle(
        tx,
        tenantId,
        branchId,
        delivery.courierId,
        deliveryId,
      );
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId: actorId,
        action: 'delivery.reassigned',
        entity: 'DeliveryOrder',
        entityId: deliveryId,
        metadata: {
          fromCourierId: delivery.courierId,
          toCourierId: courierId,
          reason,
          previousVersion: delivery.version,
          version: delivery.version + 1,
        },
      });
      return {
        previousCourierId: delivery.courierId,
        version: delivery.version + 1,
        replayed: false,
      } as const;
    });

    const [, optimized] = await Promise.all([
      this.optimizeCourierRoute(tenantId, branchId, outcome.previousCourierId),
      this.optimizeCourierRoute(tenantId, branchId, courierId),
    ]);
    this.announce(tenantId, branchId, deliveryId, 'reassign');
    return {
      ...optimized,
      ...outcome,
      version:
        outcome.version +
        (optimized.rewrittenStopIds.includes(deliveryId) ? 1 : 0),
    };
  }

  /**
   * DESPACHO POR CORRIDA — o motoboy sai UMA VEZ, com tudo o que esta pronto.
   *
   * O DONO MANDOU PRINT: o mesmo entregador aparecia com DUAS linhas azuis
   * SEPARADAS saindo da loja, uma para cada casa, as duas marcadas "EM ROTA -
   * 2 DE 2". A frase dele foi "ainda esta com duas indo em duas ao mesmo
   * tempo". O mapa nao estava errado sobre o banco: era o banco que dizia
   * isso. Este metodo media `filial -> ESTA entrega` e gravava a linha em
   * `routeGeometry`; despachar duas entregas gravava duas idas da loja, e
   * nenhuma delas era o caminho que a moto faz.
   *
   * O QUE MUDA AQUI, e so aqui: as pernas passam a ser ENCADEADAS. Perna 1 =
   * filial -> parada 1; perna k = parada k-1 -> parada k. O encadeamento JA
   * existia no banco (`routeSeq`, gravado por `optimizeCourierRoute`) e o
   * portal do motoboy JA lia uma corrida so (`courier-run.ts`). Quem nao sabia
   * disso era o despacho.
   *
   * A ORDEM E LIDA, NAO INVENTADA. `optimizeCourierRoute` roda antes para a
   * fila estar fresca, e ela ja tem a regra que importa aqui: quem esta
   * DISPATCHED nao e renumerado (ver `a-rota-de-quem-ja-saiu-nao-muda.spec.ts`).
   * Sem essa regra, encadear seria mudar a rota debaixo de uma moto que ja
   * esta na rua.
   *
   * COMIDA NO FORNO NAO DERRUBA A CORRIDA — decisao do dono. A entrega do
   * CLIQUE precisa estar pronta (e ela que autoriza a saida); as outras
   * paradas que ainda nao sairam do forno ficam ASSIGNED e voltam NOMEADAS em
   * `skipped`, para o operador ver quem ficou em vez de descobrir depois. Um
   * despacho que recusasse a corrida inteira por causa de um pedido atrasado
   * seria o sistema segurando tres entregas prontas na bancada.
   *
   * O DINHEIRO NAO MUDA. `distanceMeters` continua congelada quando existe e,
   * quando e nula, e preenchida com MEDICAO PROPRIA LOJA->CASA — nunca com a
   * perna. A perna da segunda parada sai da primeira casa, e cobrar por ela
   * seria cobrar o cliente 2 pelo trecho que o cliente 1 ja gerou.
   */
  async dispatch(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    routeIndex = 0,
    actorId?: string,
    /**
     * O FUNDO DE TROCO que saiu com o motoboy, em centavos (26/09/2026).
     * Custodia, nao receita: volta na especie recolhida e nunca entra na
     * venda. `null`/ausente quer dizer "a loja nao registrou fundo" — nao
     * zero: o resumo do recolhimento soma zero, mas a coluna diz que ninguem
     * informou.
     */
    changeFundCents: number | null = null,
    /**
     * A PRESENCA DECLARADA (Entregas V3, 5.1, V2-C07): o operador afirma que o
     * entregador esta na loja. So e pedida quando a corrida anterior dele
     * ainda esta VOLTANDO; ai ela registra a presenca naquela corrida
     * (`returnSource = DISPATCH_ATTESTED`) e mais nada — nenhum dinheiro.
     */
    options: {
      courierPresent?: boolean;
      /**
       * A composicao que o operador viu no planejador (Entregas V3 5.2,
       * V2-U05). Diferente da que sairia agora: 409
       * `DELIVERY_DISPATCH_COMPOSITION_CHANGED`, sem escrita nenhuma.
       */
      expectedStopIds?: readonly string[];
    } = {},
  ) {
    const delivery = await this.find(tenantId, branchId, deliveryId);
    if (delivery.status !== 'ASSIGNED') {
      throw new BadRequestException(
        'Só despacha entrega atribuída a um entregador',
      );
    }

    // A ENTREGA DO CLIQUE E A QUE AUTORIZA A SAIDA: o guard do pedido PRONTO
    // continua sendo dela, inteiro, como sempre foi. As outras paradas passam
    // pela mesma pergunta mais abaixo, mas com outra consequencia — elas ficam,
    // a corrida sai.
    const agoraDoDespacho = new Date();
    if (delivery.orderId) {
      const order = await this.prisma.order.findFirst({
        where: { id: delivery.orderId, tenantId, branchId },
        select: {
          status: true,
          origin: true,
          channelLink: { select: DISPATCH_CHANNEL_LINK_SELECT },
        },
      });
      /*
       * ANTES DO FORNO, DUAS PERGUNTAS QUE O FORNO NAO RESPONDE (27/09/2026).
       *
       * C08 — de quem e a logistica. Pedido cuja entrega e do parceiro nao
       * sai com a frota da casa, pronto ou nao: seriam duas motos no mesmo
       * endereco. A atribuicao ja recusa; o despacho recusa tambem, porque o
       * vinculo pode ter mudado depois da atribuicao.
       *
       * C02 — o agendado so sai na janela. "Pronto" nao basta: a cozinha que
       * adiantou o pedido de amanha as 20h nao autoriza a moto a sair hoje. A
       * barreira e a MESMA politica que ja segura a comanda e o aceite (ver
       * `dispatchNotBeforeOf`), e o 409 traz a hora agendada e a partir de
       * quando a saida e liberada.
       */
      if (order) {
        // As tres perguntas vem do predicado UNICO (`departureEligibility`,
        // 8.2): o mesmo que as outras paradas desta corrida e a Sinapse leem.
        const [agenda] = isPartnerLogistics(order.channelLink)
          ? [{ scheduledFor: null, notBefore: null }]
          : await this.scheduleFactsByOrder(
              tenantId,
              branchId,
              [{ orderId: delivery.orderId, ...order }],
              agoraDoDespacho,
            );
        const bloqueio = departureEligibility(
          {
            orderId: delivery.orderId,
            orderStatus: order.status,
            channelLink: order.channelLink,
            notBefore: agenda.notBefore,
          },
          agoraDoDespacho,
        );
        if (bloqueio === 'PARTNER_LOGISTICS') {
          throw partnerLogisticsConflict(deliveryId);
        }
        if (bloqueio === 'SCHEDULED_NOT_DUE' && agenda.notBefore) {
          throw scheduledNotDueConflict(
            deliveryId,
            agenda.scheduledFor,
            agenda.notBefore,
          );
        }
        if (bloqueio === 'ORDER_NOT_READY') {
          throw new BadRequestException(
            'O pedido precisa estar pronto antes de sair para entrega',
          );
        }
      }
    }

    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    /*
     * DESPACHO CEGO: RECUSADO.
     *
     * Este bloco era um `if` sem `else`. Sem coordenada da filial nao ha de
     * onde medir, entao o update saia gravando apenas `status` e
     * `dispatchedAt`: a entrega ia para a rua sem geometria, sem ETA, sem
     * prazo, fora do calculo de atrasadas e com `totalTravelMeters` nulo no
     * relatorio — ou seja, a entrega que ninguem cobra e que ninguem descobre.
     * Duas rotas do PROPRIO arquivo (`routeOptions` e `optimizeCourierRoute`)
     * ja recusam esse caso com esta mesma frase; o despacho era a excecao que
     * passava, e era justamente a acao que manda gente para a rua.
     *
     * CONTINUA ANTES DE QUALQUER CHAMADA AO ROTEIRIZADOR, e agora isso vale
     * ainda mais: uma corrida de quatro paradas gastaria cinco chamadas de
     * cota para descobrir que nao havia origem.
     */
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const origin = { lat: branch.latitude, lng: branch.longitude };

    /*
     * UMA SAIDA FISICA POR VEZ (Entregas V3, 5.1, V2-C07). O despacho nunca
     * perguntou se a pessoa ja estava na rua: pegava a fila ASSIGNED e criava
     * uma segunda corrida ao lado da primeira. A pergunta agora e a do estado
     * fisico (`activeRunOf`), ANTES de qualquer escrita e de qualquer chamada
     * ao roteirizador:
     *   - corrida anterior ON_ROUTE: 409 `DELIVERY_COURIER_RUN_ACTIVE`;
     *   - VOLTANDO sem `courierPresent`: 409 `DELIVERY_COURIER_PRESENCE_REQUIRED`;
     *   - VOLTANDO com `courierPresent`: a presenca e registrada naquela
     *     corrida, na transacao da saida, e mais nada.
     * A mesma pergunta e refeita dentro da transacao, sob a trava da linha do
     * entregador — ver abaixo.
     */
    const anterior = delivery.courierId
      ? await readActiveRun(this.prisma, tenantId, branchId, delivery.courierId)
      : null;
    if (anterior?.phase === 'ON_ROUTE') {
      throw courierRunActiveConflict(anterior);
    }
    if (anterior && options.courierPresent !== true) {
      throw courierPresenceRequired(anterior);
    }

    /*
     * QUEM EMBARCA (a fila planejada, as paradas prontas e as que ficam, com
     * o motivo): `planDispatchComposition`, a MESMA conta que o planejador
     * mostra antes do clique (`routeOptions`, V2-U05).
     */
    const { planoDaFila, embarcam, skipped } =
      await this.planDispatchComposition(
        tenantId,
        branchId,
        delivery,
        deliveryId,
        origin,
        agoraDoDespacho,
      );

    /*
     * A COMPOSICAO QUE O OPERADOR VIU (Entregas V3 5.2, V2-U05). O planejador
     * mostra quais sacolas vao sair; se entre a tela e o clique uma parada
     * ficou pronta, deixou de ficar, entrou ou saiu da fila, a corrida que
     * sairia nao e a que ele aprovou. Com `expectedStopIds`, a diferenca
     * recusa ANTES de qualquer escrita e de qualquer chamada ao roteirizador,
     * com a composicao atual para a tela mostrar. Sem ele, o comportamento de
     * sempre (o painel antigo nao manda).
     */
    if (options.expectedStopIds) {
      const esperadas = new Set(options.expectedStopIds);
      const atuais = embarcam.map((parada) => parada.id);
      const igual =
        esperadas.size === atuais.length &&
        atuais.every((id) => esperadas.has(id));
      if (!igual) {
        throw dispatchCompositionChanged(atuais, skipped);
      }
    }

    /*
     * TODAS AS MEDICOES NUMA RODADA SO.
     *
     *  - `pernas[i]`: perna i da cadeia. i = 0 sai da FILIAL; i > 0 sai da
     *    parada anterior. E isto que faz a moto ter UMA linha continua.
     *  - `retornoRotas`: a volta, medida UMA vez, da ULTIMA parada. Parada do
     *    meio nao tem volta — dela ele vai para a proxima casa.
     *  - `idasDaLoja`: a medicao LOJA->CASA de quem ainda nao tem distancia
     *    cobrada. E propria, e nunca a perna: a perna da segunda parada sai da
     *    casa do cliente anterior, e cobrar por ela cobraria do cliente 2 um
     *    trecho que o cliente 1 gerou. Quem ja tem `distanceMeters` nao gasta
     *    chamada nenhuma, e a parada 1 reaproveita a propria perna (que E
     *    loja->casa).
     */
    const medidas = await this.measureRunLegs(origin, embarcam);
    const { legs: pernas } = medidas;

    /*
     * `routeIndex` E A ESCOLHA DE ROTA ALTERNATIVA DO PLANEJADOR, e ela so
     * existe para a PERNA 1. O operador escolheu entre as opcoes de
     * `routeOptions`, que mede loja->endereco; nao ha escolha humana nenhuma
     * sobre o trecho casa 1 -> casa 2, e aplicar o mesmo indice ali pegaria
     * "a terceira alternativa" de uma rota que ele nunca viu.
     *
     * E A ESCOLHA E DE UM ENDERECO, NAO DA CORRIDA (19/09/2026). `routeOptions`
     * so responde por UMA entrega — a do clique —, e mede loja -> a casa DELA.
     * A perna 1, desde o encadeamento, e loja -> PRIMEIRA PARADA DA FILA, que
     * nem sempre e a do clique: quem clica na linha da parada 2 e escolhe "a
     * segunda alternativa" estaria mandando essa alternativa para o trecho ate
     * a casa do cliente 1, um caminho que o operador nao viu e sobre o qual
     * nao opinou. A escolha so vale quando a entrega clicada E a parada 1; nos
     * outros casos ela e IGNORADA em silencio no traco e DECLARADA na
     * auditoria, com `routeIndexRequested`, para ninguem descobrir depois que
     * o clique nao valeu.
     */
    const indiceDoClique = embarcam.findIndex(
      (parada) => parada.id === deliveryId,
    );
    const escolhaVale = indiceDoClique === 0;
    const primeira =
      (escolhaVale ? pernas[0][routeIndex] : pernas[0][0]) ?? pernas[0][0];
    if (!primeira) {
      throw new BadRequestException(
        'Nenhuma rota disponível para esta entrega',
      );
    }
    const agora = new Date();

    // O codigo da porta, decidido por parada (`doorCodeDecisions`).
    const codigos = await this.doorCodeDecisions(tenantId, branchId, embarcam);

    // As escritas de cada parada: a perna encadeada, o relogio cumulativo, a
    // volta so na ultima e a proveniencia (`buildDispatchWrites`).
    const escritas = buildDispatchWrites({
      stops: embarcam,
      firstLeg: primeira,
      measured: medidas,
      codes: codigos,
      now: agora,
    });

    /*
     * FORMA DE CALLBACK, E NAO ARRAY. `$transaction([...])` e INCOMPATIVEL com
     * a transacao ambiente que a idempotencia abre em volta de toda mutacao
     * HTTP — o proxy do `PrismaService` lanca
     * `IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK` quando o argumento nao
     * e funcao. Ver o comentario longo em `optimizeCourierRoute`: foi esse
     * mesmo erro que virou "clico em atribuir e nao acontece nada".
     *
     * A CORRIDA SAI INTEIRA OU NAO SAI. Se uma parada perder o CAS no meio, a
     * transacao cai com ela: meia cadeia gravada deixaria a perna 3 saindo de
     * uma casa que nao esta mais na ida.
     *
     * O DESPACHO TAMBEM E UMA REIVINDICACAO, porque ele ARMA o predicado da
     * baixa. Entre o guard de status la em cima e esta escrita houve chamadas
     * HTTP de roteirizacao (segundos): nesse intervalo a entrega pode ter sido
     * baixada. Um update incondicional aqui devolveria a entrega para
     * `DISPATCHED` depois de `DELIVERED` — regressao de estado terminal que
     * rearma o claim de `completeDelivery` e reabre a porta do recebimento
     * duplicado que aquele claim existe para fechar.
     */
    /*
     * A CORRIDA GANHA IDENTIDADE AQUI (26/09/2026). Uma `DeliveryRun` por
     * saida, na MESMA transacao que carimba DISPATCHED: a corrida existe se e
     * somente se as paradas sairam. E ela que o recolhimento trava, versiona e
     * fecha; antes dela o painel so tinha o par `courierId + dispatchedAt`.
     *
     * ENTREGA SEM ENTREGADOR NA COLUNA continua sem corrida (`runId` nulo):
     * a corrida e de UMA pessoa, e inventar uma pessoa para poder criar a
     * linha seria pior do que a linha nao existir. O caso nao deveria
     * acontecer em ASSIGNED, e quando acontecer fica identificavel.
     */
    const runId = delivery.courierId ? randomUUID() : null;
    /*
     * A SAIDA PELO NUCLEO CANONICO (Entregas V3 8.7): `dispatchRunWithin`
     * trava as entregas por id, a corrida anterior (presenca declarada) e o
     * entregador, nessa ordem, e so entao grava corrida, plano, fila e
     * paradas. A aplicacao do plano da Sinapse passa pelo MESMO nucleo.
     */
    const presenca = await this.prisma.$transaction(async (tx) => {
      const saida = await this.dispatchRunWithin(tx, {
        tenantId,
        branchId,
        courierId: delivery.courierId,
        runId,
        actorId: actorId ?? null,
        now: agora,
        changeFundCents: changeFundCents ?? null,
        writes: escritas,
        returnLeg: medidas.returnLeg,
        queueWrites: planoDaFila?.writes ?? [],
        previousRun: anterior,
        plan: { source: 'MANUAL' },
      });
      return saida.attested;
    });

    if (presenca && delivery.courierId) {
      await this.audit.create({
        tenantId,
        branchId,
        userId: actorId,
        action: 'delivery.run.presence_attested',
        entity: 'DeliveryRun',
        entityId: presenca.runId,
        metadata: {
          courierId: delivery.courierId,
          source: 'DISPATCH_ATTESTED',
          departureRunId: runId,
          version: presenca.version,
        },
      });
      this.announceRunUpdated(
        tenantId,
        branchId,
        presenca.runId,
        presenca.version,
      );
    }

    for (const escrita of escritas) {
      await this.audit.create({
        tenantId,
        branchId,
        userId: actorId,
        action: 'delivery.dispatched',
        entity: 'DeliveryOrder',
        entityId: escrita.id,
        metadata: {
          courierId: delivery.courierId,
          // A CORRIDA PERSISTIDA: e por este id que o recolhimento sera
          // auditado, e a trilha do despacho precisa apontar para ele.
          runId,
          changeFundCents: changeFundCents ?? null,
          // A presenca declarada na corrida anterior (V2-C07), quando houve.
          previousRunPresence: presenca
            ? { runId: presenca.runId, source: 'DISPATCH_ATTESTED' }
            : null,
          // A CORRIDA INTEIRA no log de cada parada: sem isto, tres linhas de
          // auditoria no mesmo segundo nao contam que foram UMA ida so.
          runDeliveryIds: escritas.map((item) => item.id),
          runTriggeredBy: deliveryId,
          runStopIndex: escritas.indexOf(escrita) + 1,
          runStopCount: escritas.length,
          skippedDeliveryIds: skipped.map((item) => item.id),
          // O QUE FOI PEDIDO e O QUE VALEU, separados. `routeIndex` e a
          // alternativa que a perna 1 REALMENTE usou; `routeIndexRequested` e
          // o que o operador clicou. Os dois divergem quando a entrega do
          // clique nao era a parada 1 — e e essa divergencia que o log tem de
          // contar, senao a escolha some sem deixar rastro.
          routeIndex: escolhaVale && escrita.id === deliveryId ? routeIndex : 0,
          routeIndexRequested: routeIndex,
          routeIndexApplied: escolhaVale,
          routeSource: escrita.legSource,
          // O que o provedor MEDIU agora, e nao o que ficou na coluna: quando a
          // entrega ja tinha distancia cobrada, a coluna nao foi tocada, e um
          // log que so contasse a escrita esconderia a medicao do despacho.
          legMeters: escrita.legMeters,
          outboundMeters: escrita.outboundMeters,
          chargedDistanceKept: escrita.chargedDistanceKept,
          etaMinutesCumulative: escrita.etaMinutes,
        },
      });
      this.announce(tenantId, branchId, escrita.id, 'dispatch');
    }

    return {
      ok: true as const,
      deliveryId,
      courierId: delivery.courierId,
      // A corrida que acabou de nascer, para o painel ja poder abrir a ficha
      // dela (e recolhe-la depois) sem esperar o proximo snapshot.
      runId,
      stops: escritas.map((escrita) => ({
        id: escrita.id,
        code: escrita.code,
        customerName: escrita.customerName,
        routeSeq: escrita.routeSeq,
        etaMinutes: escrita.etaMinutes,
        legMeters: escrita.legMeters,
      })),
      skipped,
      /*
       * A corrida anterior que ganhou a presenca declarada nesta saida
       * (V2-C07), ou nulo. Aditivo: o painel de hoje nao le.
       */
      previousRunPresence: presenca
        ? { runId: presenca.runId, source: 'DISPATCH_ATTESTED' as const }
        : null,
    };
  }

  /**
   * AS PERNAS DE UMA SAIDA NA ORDEM DADA (Entregas V3 8.7), medidas FORA de
   * qualquer transacao e de qualquer trava. O despacho manual mede a fila que
   * o otimizador ordenou; a aplicacao do plano da Sinapse mede EXATAMENTE a
   * ordem aprovada — nunca reordena (V3-AI08).
   */
  async measureRunLegs(
    origin: { lat: number; lng: number },
    stops: ReadonlyArray<{
      latitude: number;
      longitude: number;
      distanceMeters: number | null;
    }>,
  ): Promise<MeasuredRunLegs> {
    const pontos = stops.map((parada) => ({
      lat: parada.latitude,
      lng: parada.longitude,
    }));
    const [legs, retornoRotas, outboundFromStore] = await Promise.all([
      Promise.all(
        pontos.map((ponto, indice) =>
          this.routing.routes(
            indice === 0 ? origin : pontos[indice - 1],
            ponto,
          ),
        ),
      ),
      this.routing.routes(pontos[pontos.length - 1], origin),
      Promise.all(
        stops.map((parada, indice) =>
          parada.distanceMeters == null && indice > 0
            ? this.routing.routes(origin, pontos[indice])
            : Promise.resolve(null),
        ),
      ),
    ]);
    return { legs, returnLeg: retornoRotas[0] ?? null, outboundFromStore };
  }

  /*
   * O CODIGO DA PORTA NASCE AQUI, E CONGELADO AQUI (19/09/2026).
   *
   * POR QUE NO DESPACHO. O "quanto receber na porta" e recalculado a cada
   * leitura do Portal do Motoboy, sobre a conta daquele instante — se o
   * cliente pagar R$ 60 de uma conta de R$ 130 enquanto a moto esta na rua,
   * o numero cai de R$ 130 para R$ 70 entre dois refreshes. Uma exigencia
   * que aparece e some sozinha e pior que exigencia nenhuma: o motoboy
   * aprende a ignora-la. O despacho e o momento mais cedo em que a entrega
   * esta na rua, ja tem escrita propria e ja e protegido por CAS.
   *
   * O PRECO DISSO, escrito porque e real: a foto pode envelhecer. Pedido que
   * for pago online depois do despacho continua pedindo codigo na porta. A
   * saida existe e e auditada — a liberacao da loja, com motivo escrito —,
   * e ela e melhor que uma regra que oscila.
   *
   * AGORA E UMA DECISAO POR PARADA, e tem de ser: cada casa tem a propria
   * conta e o proprio ticket. Uma decisao so para a corrida exigiria codigo
   * na casa de R$ 30 porque a outra parada era de R$ 300.
   *
   * `temLastro` e a pergunta que `stopPayment` nao faz: ha conta ou ticket
   * sustentando o numero? Sem nenhum dos dois o valor e uma afirmacao sem
   * prova, e a decisao do dono foi proteger onde o sistema esta cego.
   */
  doorCodeDecisions(
    tenantId: string,
    branchId: string,
    stops: ReadonlyArray<DispatchStop>,
  ): Promise<DecisaoDoCodigo[]> {
    return Promise.all(
      stops.map(async (parada) => {
        const [ticketDoCodigo, contaDoCodigo] = parada.orderId
          ? await Promise.all([
              this.prisma.publicOrderTicket.findFirst({
                where: { tenantId, branchId, orderId: parada.orderId },
                select: {
                  paymentIntent: true,
                  cashTenderedCents: true,
                  cashChangeCents: true,
                },
              }),
              this.prisma.bill.findFirst({
                where: { tenantId, branchId, orderId: parada.orderId },
                select: { totalCents: true, paidCents: true },
              }),
            ])
          : [null, null];
        const naPorta = stopPayment(
          {
            totalCents: parada.totalCents,
            paymentStatus: parada.paymentStatus,
            paymentMethod: parada.paymentMethod,
          },
          ticketDoCodigo ?? undefined,
          contaDoCodigo ?? undefined,
        );
        return decidirCodigoDaPorta({
          totalCents: naPorta.totalCents,
          temLastro: Boolean(ticketDoCodigo || contaDoCodigo),
          /*
           * O TICKET E A UNICA SUPERFICIE DO CODIGO, e por isso ele — e nao a
           * conta — responde esta pergunta. O numero sorteado aqui so alcanca
           * uma pessoa pela tela publica de acompanhamento, que existe so onde
           * existe `PublicOrderTicket`. Ver a guarda zero em
           * `decidirCodigoDaPorta`.
           */
          clientePodeLer: Boolean(ticketDoCodigo),
        });
      }),
    );
  }

  /**
   * O NUCLEO CANONICO DA SAIDA (Entregas V3 8.7). O despacho manual e a
   * aplicacao do plano da Sinapse gravam a corrida por aqui, na transacao de
   * quem chama.
   *
   * A PRIMEIRA ESCRITA E A LINHA NOVA DA CORRIDA, como sempre foi: um
   * INSERT com id novo nao trava linha existente nenhuma — so a KEY SHARE que
   * o Postgres toma nas chaves estrangeiras, compativel com todas as travas
   * abaixo. Ela vem ANTES das travas de proposito: ate esta saida chegar a
   * elas, atribuir outra parada ao mesmo entregador nao espera por ela
   * (V2-C07 sob concorrencia); quem sai depois ve a corrida desta na
   * checagem final.
   *
   * AS TRAVAS, NESTA ORDEM, E SEMPRE ANTES DE QUALQUER OUTRA ESCRITA:
   *   1. todas as entregas que a saida escreve (as que embarcam e a fila
   *      replanejada), por id (`lockDeliveriesInIdOrder`);
   *   2. a corrida anterior, quando a presenca e declarada (so o manual);
   *   3. o entregador, `FOR NO KEY UPDATE` (`lockCourierForNoKeyUpdate`).
   * E a ordem do Recolher (conta -> entregas por id -> corrida ->
   * entregador). Antes o despacho escrevia as paradas na ordem da rota e o
   * Recolher as travava por id: duas saidas com paradas em comum podiam se
   * travar em cruz. Depois do entregador, nenhuma entrega nova e travada.
   *
   * `revalidate` roda sob as tres travas, antes das escritas das paradas: e
   * onde a aplicacao do plano confere versao, prontidao, presenca (sem contar
   * a corrida que esta saida acabou de inserir), composicao e carga (tudo ou
   * nada). O despacho manual nao passa nada: o CAS por parada continua sendo
   * a guarda dele, como sempre.
   */
  async dispatchRunWithin(
    tx: Prisma.TransactionClient,
    input: DispatchRunInput,
  ): Promise<{ attested: { runId: string; version: number } | null }> {
    const { tenantId, branchId, courierId, runId, now: agora } = input;
    const escritas = input.writes;
    const actorId = input.actorId;

    // A CORRIDA NOVA PRIMEIRO, antes das travas (ver acima): linha nova, sem
    // trava em linha existente.
    if (runId && courierId) {
      const plano = input.plan ?? { source: 'MANUAL' as const };
      await tx.deliveryRun.create({
        data: {
          id: runId,
          tenantId,
          branchId,
          courierId,
          dispatchedAt: agora,
          dispatchedBy: actorId,
          changeFundCents: input.changeFundCents,
          planRevision: 1,
          /*
           * DE ONDE VEIO A COMPOSICAO (8.7, V3-AI08): o operador montou
           * (`MANUAL`) ou a decisao da Sinapse aprovada virou esta saida
           * (`SINAPSE`, com a decisao, o plano, a ordem aprovada e o digest).
           * Uma decisao, no maximo uma corrida (indice unico parcial).
           */
          planSource: plano.source,
          ...(plano.source === 'SINAPSE'
            ? {
                planDecisionId: plano.decisionId,
                planId: plano.planId,
                planStopIds: [...plano.stopIds],
                planDigest: plano.digest,
              }
            : {}),
        },
      });
    }

    await lockDeliveriesInIdOrder(tx, tenantId, branchId, [
      ...escritas.map((escrita) => escrita.id),
      ...(courierId ? (input.queueWrites ?? []).map((write) => write.id) : []),
    ]);

    /*
     * A PRESENCA DECLARADA na corrida que estava voltando: `returnedAt`,
     * quem viu e por onde (`DISPATCH_ATTESTED`). First-write-wins — se o
     * Recolher registrou antes, a hora dele fica. A versao sobe para o
     * If-Match do cartao envelhecer. NADA de dinheiro: nenhuma parada, conta
     * ou caixa e tocado, e a corrida continua aberta para o Recolher.
     *
     * ANTES da linha do entregador, de proposito: e a ordem do Recolher
     * (corrida -> entregador, ao liberar a pessoa). As duas escritas em
     * ordens opostas poderiam se travar em cruz.
     */
    let attested: { runId: string; version: number } | null = null;
    if (courierId && runId && input.previousRun) {
      const marcou = await markRunReturnedWithin(tx, {
        tenantId,
        branchId,
        runId: input.previousRun.runId,
        returnedAt: agora,
        returnedBy: actorId,
        source: 'DISPATCH_ATTESTED',
      });
      if (marcou) {
        await tx.deliveryRun.updateMany({
          where: { id: input.previousRun.runId, tenantId, branchId },
          data: { version: { increment: 1 } },
        });
        const linha = await tx.deliveryRun.findFirst({
          where: { id: input.previousRun.runId, tenantId, branchId },
          select: { version: true },
        });
        attested = {
          runId: input.previousRun.runId,
          version: linha?.version ?? 0,
        };
      }
    }

    if (courierId) {
      await lockCourierForNoKeyUpdate(tx, tenantId, branchId, courierId);
    }
    if (input.revalidate) await input.revalidate(tx);

    if (runId && courierId) {
      /*
       * A REVISAO 1 DO PLANO (Entregas V3 5.2), na mesma transacao que cria
       * a corrida: o que foi publicado ao entregador na saida — sequencia,
       * pernas medidas agora e a volta. E contra ela que o replanejamento
       * (5.5) compara e numera.
       */
      const documento = buildDispatchPlanDocument({
        departedAt: agora,
        stops: escritas.map((escrita) => ({
          id: escrita.id,
          code: escrita.code,
          attemptNo: escrita.attemptNo + 1,
          leg: escrita.leg,
        })),
        returnLeg: input.returnLeg,
      });
      await tx.deliveryRunPlanRevision.create({
        data: {
          tenantId,
          branchId,
          runId,
          courierId,
          revision: documento.revision,
          baseRevision: documento.baseRevision,
          state: documento.state,
          reason: documento.reason,
          startPoint: documento.startPoint as unknown as Prisma.InputJsonValue,
          sequence: documento.sequence as unknown as Prisma.InputJsonValue,
          legs: documento.legs as unknown as Prisma.InputJsonValue,
          createdBy: actorId,
          createdAt: agora,
          appliedBy: actorId,
          appliedAt: agora,
        },
      });
    }
    /*
     * A FILA PLANEJADA ANTES DA ROTEIRIZACAO e gravada so agora, sob a mesma
     * transacao da saida (CAS da fila: so linha que continua ASSIGNED para
     * este entregador). As paradas que embarcam ganham `DISPATCHED` logo
     * abaixo, com a mesma `routeSeq`; a que fica na bancada guarda a posicao
     * planejada.
     */
    if (courierId && input.queueWrites && input.queueWrites.length > 0) {
      await persistQueueOrder(
        tx,
        { tenantId, branchId, courierId },
        input.queueWrites,
      );
    }
    for (const escrita of escritas) {
      const esperada = input.expectedVersions?.get(escrita.id);
      const gravada = await tx.deliveryOrder.updateMany({
        where: {
          id: escrita.id,
          tenantId,
          branchId,
          status: 'ASSIGNED',
          // A aplicacao do plano confere tambem a versao (8.7).
          ...(esperada === undefined ? {} : { version: esperada }),
        },
        // `runId` fica FORA de `escrita.data` de proposito: aquele objeto e
        // conferido como `DeliveryOrderUpdateInput` (a forma relacional), e a
        // chave estrangeira crua so cabe na forma "unchecked" do
        // `updateMany` — que e exatamente a que este `data` assume aqui.
        data: { ...escrita.data, runId },
      });
      if (gravada.count !== 1) {
        throw new ConflictException(
          'Esta entrega mudou de estado durante o despacho. Recarregue a Central de Rotas.',
        );
      }
    }
    if (!courierId || !runId) return { attested: null };
    // `updateMany` com tenant/filial no WHERE: a escrita e sobre uma pessoa,
    // cuja linha esta travada desde antes da primeira escrita.
    await tx.courier.updateMany({
      where: { id: courierId, tenantId, branchId },
      data: { status: 'ON_ROUTE' },
    });
    /*
     * A CHECAGEM REFEITA SOB A TRAVA. Entre a pergunta la em cima e esta
     * transacao houve roteirizacao (segundos): outra saida do MESMO
     * entregador pode ter commitado nesse intervalo com uma fila que nao
     * cruza a desta (a parada atribuida depois da leitura dela). O CAS de
     * ASSIGNED nao ve isso. Com a linha do entregador travada, a outra ja
     * commitou ou ainda vai esperar por esta — e a corrida dela, se estiver
     * na rua, aparece aqui. A corrida que esta saida acabou de criar e a
     * mais recente, entao qualquer corrida VOLTANDO de antes esta superada
     * por ela; so uma corrida ainda ON_ROUTE sobra, e ela derruba esta
     * saida inteira.
     */
    const concorrente = await readActiveRun(tx, tenantId, branchId, courierId, {
      excludeRunId: runId,
    });
    if (concorrente) throw courierRunActiveConflict(concorrente);
    return { attested };
  }

  /**
   * A AGENDA DOS PEDIDOS QUE O DESPACHO VAI EMBARCAR (27/09/2026, C02): a hora
   * agendada e a partir de quando cada um pode sair, pelas fontes reais e
   * pela politica que ja existe (`dispatchNotBeforeOf`).
   *
   * Em lote e so quando precisa: o ticket publico e lido numa consulta para
   * todos os pedidos do link, filtrada aos agendados (indice
   * `[tenantId, branchId, scheduledFor]`); o preparo da filial so e lido se
   * algum deles for agendado. Pedido imediato nao custa consulta nenhuma.
   */
  private async scheduleFactsByOrder(
    tenantId: string,
    branchId: string,
    orders: ReadonlyArray<{
      orderId: string;
      origin?: OrderOrigin | null;
      channelLink?: ChannelScheduleFact | null;
    }>,
    now: Date,
  ): Promise<
    Array<{
      orderId: string;
      scheduledFor: Date | null;
      notBefore: Date | null;
    }>
  > {
    const publicOrderIds = orders
      .filter((order) => order.origin === OrderOrigin.PUBLIC_LINK)
      .map((order) => order.orderId);
    const ticketScheduledFor = new Map<string, Date>();
    if (publicOrderIds.length > 0) {
      const tickets = await this.prisma.publicOrderTicket.findMany({
        where: {
          tenantId,
          branchId,
          orderId: { in: publicOrderIds },
          scheduledFor: { not: null },
        },
        select: { orderId: true, scheduledFor: true },
      });
      for (const ticket of tickets) {
        if (ticket.orderId && ticket.scheduledFor) {
          ticketScheduledFor.set(ticket.orderId, ticket.scheduledFor);
        }
      }
    }
    // O MESMO preparo maximo que a caixa de entrada usa para promover o
    // ticket agendado (`publicStorePrepMinutesMax`, padrao 40).
    const prepMinutesMax =
      ticketScheduledFor.size > 0
        ? ((
            await this.prisma.branchSettings.findFirst({
              where: { tenantId, branchId },
              select: { publicStorePrepMinutesMax: true },
            })
          )?.publicStorePrepMinutesMax ?? DEFAULT_PREP_MINUTES_MAX)
        : DEFAULT_PREP_MINUTES_MAX;
    return orders.map((order) => {
      const facts = {
        ticketScheduledFor: ticketScheduledFor.get(order.orderId) ?? null,
        channelLink: order.channelLink ?? null,
      };
      return {
        orderId: order.orderId,
        scheduledFor: scheduledForOf(facts),
        notBefore: dispatchNotBeforeOf({ ...facts, prepMinutesMax, now }),
      };
    });
  }

  /**
   * A COMPOSICAO DA SAIDA, sem escrever nada (Entregas V3 5.6, V2-U05): a fila
   * planejada deste entregador, as paradas que embarcam e as que ficam, com o
   * motivo. O despacho decide por ela, e o planejador a mostra antes do
   * clique (`routeOptions`), para o `expectedStopIds` que volta no despacho
   * ser exatamente o que o operador viu.
   */
  private async planDispatchComposition(
    tenantId: string,
    branchId: string,
    delivery: Awaited<ReturnType<DeliveryService['find']>>,
    deliveryId: string,
    origin: { lat: number; lng: number },
    agoraDoDespacho: Date,
  ) {
    /*
     * A ORDEM FRESCA VEM PRIMEIRO. O otimizador e quem sabe encaixar uma
     * entrega atribuida ha dez segundos na fila deste entregador; despachar
     * sobre uma `routeSeq` velha encadearia as pernas na ordem de ontem.
     *
     * PLANEJADA, E NAO GRAVADA (Entregas V3 5.2). Ate aqui o despacho chamava
     * `optimizeCourierRoute`, que ESCREVIA a fila dentro da transacao ambiente
     * da idempotencia e deixava as linhas ASSIGNED travadas enquanto o
     * roteirizador respondia (segundos). Agora a fila e so planejada aqui
     * (`planQueueOrder`, puro), a roteirizacao corre sem trava nenhuma, e a
     * escrita da fila entra na transacao da saida, junto com o resto.
     */
    const planoDaFila = delivery.courierId
      ? planQueueOrder(
          origin,
          await this.prisma.deliveryOrder.findMany({
            where: {
              tenantId,
              branchId,
              courierId: delivery.courierId,
              status: { in: ['ASSIGNED', 'DISPATCHED'] },
            },
            select: {
              id: true,
              latitude: true,
              longitude: true,
              status: true,
              routeSeq: true,
            },
          }),
        )
      : null;
    const seqPlanejada = new Map(
      (planoDaFila?.writes ?? []).map((w) => [w.id, w.routeSeq] as const),
    );

    /*
     * A CORRIDA E O CONJUNTO ASSIGNED DESTE ENTREGADOR, na ordem da fila.
     *
     * ASSIGNED quer dizer "a comida esta na loja e e dele": e exatamente o que
     * cabe na bolsa desta ida. Quem ja esta DISPATCHED e a ida ANTERIOR — foi
     * despachado com a propria cadeia e nao se mexe mais nele (a regra de
     * `a-rota-de-quem-ja-saiu-nao-muda.spec.ts`).
     *
     * `routeSeq` manda e o id desempata: a MESMA regra de `buildCourierRunView`
     * (`courier-run.ts`). Duas verdades sobre "qual e a proxima parada" seriam
     * o mesmo defeito por outro caminho.
     */
    const lidas = delivery.courierId
      ? await this.prisma.deliveryOrder.findMany({
          where: {
            tenantId,
            branchId,
            courierId: delivery.courierId,
            status: 'ASSIGNED',
          },
          orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            code: true,
            customerName: true,
            orderId: true,
            latitude: true,
            longitude: true,
            distanceMeters: true,
            totalCents: true,
            paymentStatus: true,
            paymentMethod: true,
            routeSeq: true,
            attemptNo: true,
          },
        })
      : [];
    /*
     * NA ORDEM DO PLANO DA FILA, e nao na do banco: a fila planejada ainda nao
     * foi gravada. A parada que o plano nao conhece (atribuida entre as duas
     * leituras) vai para o fim, na ordem de antes — e o CAS da fila, na
     * transacao, nao a toca.
     */
    const corrida = lidas
      .map((parada) => ({
        ...parada,
        routeSeq: seqPlanejada.get(parada.id) ?? parada.routeSeq,
      }))
      .sort(
        (a, b) =>
          (seqPlanejada.has(a.id) ? 0 : 1) - (seqPlanejada.has(b.id) ? 0 : 1) ||
          (a.routeSeq ?? Number.MAX_SAFE_INTEGER) -
            (b.routeSeq ?? Number.MAX_SAFE_INTEGER) ||
          a.id.localeCompare(b.id),
      );
    /*
     * ENTREGA SEM ENTREGADOR NA COLUNA nao deveria existir em ASSIGNED, mas se
     * existir ela ainda pode sair: vira uma corrida de uma parada so, com a
     * mesma cadeia trivial de antes. Inventar um entregador aqui seria pior.
     */
    const paradas =
      corrida.length > 0
        ? corrida
        : [
            {
              id: delivery.id,
              code: delivery.code,
              customerName: delivery.customerName,
              orderId: delivery.orderId,
              latitude: delivery.latitude,
              longitude: delivery.longitude,
              distanceMeters: delivery.distanceMeters,
              totalCents: delivery.totalCents,
              paymentStatus: delivery.paymentStatus,
              paymentMethod: delivery.paymentMethod,
              routeSeq: delivery.routeSeq,
              attemptNo: delivery.attemptNo,
            },
          ];
    if (!paradas.some((parada) => parada.id === deliveryId)) {
      // A entrega do clique saiu da fila entre a leitura e agora (outro tablet
      // tirou o entregador, cancelou ou despachou). Recarregar e a saida.
      throw new ConflictException(
        'Esta entrega mudou de estado durante o despacho. Recarregue a Central de Rotas.',
      );
    }

    /*
     * O FORNO DECIDE QUEM EMBARCA, E NAO QUEM CANCELA A IDA.
     *
     * A pergunta e a mesma do guard la em cima; a consequencia e outra. A
     * entrega do clique ja respondeu — nao se pergunta duas vezes. Parada sem
     * pedido vinculado (balcao, telefone) nao tem forno para esperar. Pedido
     * que nao aparece na consulta segue a MESMA leniencia do guard (`order &&`):
     * quem nao existe nao segura ninguem.
     */
    const pedidosDaCorrida = paradas
      .map((parada) => parada.orderId)
      .filter(
        (orderId): orderId is string =>
          typeof orderId === 'string' && orderId !== delivery.orderId,
      );
    const pedidos =
      pedidosDaCorrida.length > 0
        ? await this.prisma.order.findMany({
            where: { id: { in: pedidosDaCorrida }, tenantId, branchId },
            select: {
              id: true,
              status: true,
              origin: true,
              channelLink: { select: DISPATCH_CHANNEL_LINK_SELECT },
            },
          })
        : [];
    const statusDoPedido = new Map<string, string>(
      pedidos.map((pedido) => [pedido.id, pedido.status as string]),
    );
    /*
     * A MESMA PERGUNTA DO CLIQUE, com a consequencia das outras paradas
     * (27/09/2026, C02/C08): a parada cuja logistica e do parceiro, ou cujo
     * pedido agendado ainda nao chegou a janela, FICA — nomeada em `skipped`
     * com o motivo — e a corrida sai com o resto. Recusar a ida inteira por
     * causa de um agendado de amanha seria segurar na bancada o que esta
     * pronto para agora.
     */
    const vinculoDoPedido = new Map(
      pedidos.map((pedido) => [pedido.id, pedido.channelLink] as const),
    );
    const agendaDoPedido = new Map(
      (
        await this.scheduleFactsByOrder(
          tenantId,
          branchId,
          pedidos.map((pedido) => ({ orderId: pedido.id, ...pedido })),
          agoraDoDespacho,
        )
      ).map((agenda) => [agenda.orderId, agenda]),
    );
    // O predicado UNICO do despacho e da Sinapse (8.2), com a consequencia
    // das outras paradas: o motivo nomeia quem fica. Na juncao com o 5.6 ele
    // mora aqui, na composicao que o despacho E o planejador leem.
    const motivoParaFicar = (
      parada: (typeof paradas)[number],
    ): DepartureBlockReason | null => {
      if (parada.id === deliveryId) return null;
      if (!parada.orderId) return null;
      return departureEligibility(
        {
          orderId: parada.orderId,
          orderStatus: statusDoPedido.get(parada.orderId),
          channelLink: vinculoDoPedido.get(parada.orderId) ?? null,
          notBefore: agendaDoPedido.get(parada.orderId)?.notBefore ?? null,
        },
        agoraDoDespacho,
      );
    };
    const prontaParaSair = (parada: (typeof paradas)[number]) =>
      motivoParaFicar(parada) === null;
    const embarcam = paradas.filter(prontaParaSair);
    const skipped = paradas.flatMap((parada) => {
      const reason = motivoParaFicar(parada);
      if (reason === null) return [];
      const agenda = parada.orderId
        ? agendaDoPedido.get(parada.orderId)
        : undefined;
      return [
        {
          id: parada.id,
          // NOMEADO de proposito: "uma entrega ficou" nao e informacao. O
          // operador precisa saber QUAL sacola continua na bancada.
          code: parada.code,
          customerName: parada.customerName,
          orderStatus: parada.orderId
            ? (statusDoPedido.get(parada.orderId) ?? null)
            : null,
          reason,
          // So no agendado: a hora combinada e a partir de quando sai.
          ...(reason === 'SCHEDULED_NOT_DUE' && agenda?.notBefore
            ? {
                scheduledFor: agenda.scheduledFor?.toISOString() ?? null,
                notBefore: agenda.notBefore.toISOString(),
              }
            : {}),
        },
      ];
    });
    return { planoDaFila, embarcam, skipped };
  }

  async routeOptions(tenantId: string, branchId: string, deliveryId: string) {
    const [delivery, branch] = await Promise.all([
      this.find(tenantId, branchId, deliveryId),
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: { latitude: true, longitude: true },
      }),
    ]);
    if (!['PENDING', 'ASSIGNED'].includes(delivery.status)) {
      throw new BadRequestException(
        'Rotas alternativas só podem ser escolhidas antes do despacho',
      );
    }
    if (branch?.latitude == null || branch.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const origin = { lat: branch.latitude, lng: branch.longitude };
    /*
     * A COMPOSICAO DA SAIDA (Entregas V3 5.6, V2-U05): as sacolas que saem
     * junto e as que ficam, pela MESMA conta do despacho. O planejador mostra
     * a lista e devolve os ids em `expectedStopIds`; se ela mudar ate o
     * clique, o despacho recusa sem escrever nada. Sem entregador (PENDING)
     * nao ha corrida para compor.
     */
    const [routes, composition] = await Promise.all([
      this.routing.routes(origin, {
        lat: delivery.latitude,
        lng: delivery.longitude,
      }),
      delivery.status === 'ASSIGNED' && delivery.courierId
        ? this.planDispatchComposition(
            tenantId,
            branchId,
            delivery,
            deliveryId,
            origin,
            new Date(),
          )
        : null,
    ]);
    const fastest = routes[0]?.durationSec ?? 0;
    return {
      deliveryId,
      computedAt: new Date().toISOString(),
      composition: composition
        ? {
            stops: composition.embarcam.map((stop) => ({
              id: stop.id,
              code: stop.code,
              customerName: stop.customerName,
            })),
            skipped: composition.skipped.map((stop) => ({
              id: stop.id,
              code: stop.code,
              customerName: stop.customerName,
              reason: stop.reason,
            })),
          }
        : null,
      options: routes.map((route) => ({
        ...route,
        geometry: thinGeometry(route.geometry, 600),
        deltaMinutes: Math.max(
          0,
          Math.round((route.durationSec - fastest) / 60),
        ),
      })),
    };
  }

  /**
   * BAIXA NA PORTA — a porta por onde o dinheiro da entrega entra.
   *
   * Uma DeliveryOrder produz NO MÁXIMO UM recebimento. O guard de status vivia
   * fora da transação e o update final não tinha condição nenhuma: dois cliques
   * (ou dois operadores) liam `DISPATCHED` antes de qualquer commit e gravavam
   * DOIS ExternalPaymentRecord do mesmo valor. A conta não denunciava — ela
   * escreve `paidCents` por valor ABSOLUTO — e a duplicata só aparecia no
   * fechamento do caixa, como quebra do tamanho exato da entrega.
   *
   * A chave de idempotência é o segundo cinto: ela amarra o recebimento ao
   * comando (armando o unique [tenantId, branchId, idempotencyKeyId], inerte
   * enquanto o campo ia nulo) e faz um retry de rede REPETIR a resposta em vez
   * de esbarrar no guard de status.
   */
  async completeDelivery(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: CompleteDeliveryDto,
    actor: JwtPayload,
    idempotencyKey?: unknown,
  ): Promise<DeliverySettlementResult> {
    // O ator vem INTEIRO do JWT porque o fechamento canônico resolve a filial
    // pelo payload. Um payload montado à mão poderia apontar para outra filial
    // e baixar o estoque errado; comparar aqui é o que torna isso impossível.
    if (actor.tenantId !== tenantId || actor.branchId !== branchId) {
      throw new BadRequestException(
        'O operador não pertence à filial desta entrega',
      );
    }
    const key = normalizeIdempotencyKey(idempotencyKey);
    if (key && this.idempotency) {
      return this.idempotency.run<DeliverySettlementResult>({
        tenantId,
        branchId,
        scope: SETTLEMENT_SCOPE,
        key,
        request: { deliveryId, input },
        expiresAt: PERMANENT_SETTLEMENT_IDEMPOTENCY_EXPIRY,
        resourceType: 'DeliveryOrder',
        resourceId: deliveryId,
        recoverResult: ({ id }) =>
          this.recoverSettlement(tenantId, branchId, deliveryId, id),
        handler: ({ id }) =>
          this.settleDelivery(tenantId, branchId, deliveryId, input, actor, id),
      });
    }
    // Sem chave o claim atômico continua sendo a garantia: ele é o que impede
    // a duplicata, não o journal.
    return this.settleDelivery(
      tenantId,
      branchId,
      deliveryId,
      input,
      actor,
      null,
    );
  }

  private async settleDelivery(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: CompleteDeliveryDto,
    actor: JwtPayload,
    idempotencyKeyId: string | null,
  ): Promise<DeliverySettlementResult> {
    const actorId = actor.sub;
    const now = new Date();
    // A leitura externa descobre a conta; ela nunca autoriza a baixa. Dentro
    // da transacao as duas linhas sao travadas e relidas na ordem global.
    const preflight = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: {
        orderId: true,
        order: {
          select: {
            origin: true,
            bill: { select: { id: true } },
            channelLink: { select: { prepaid: true } },
          },
        },
      },
    });
    if (!preflight) throw new NotFoundException('Entrega não encontrada');
    const preflightBillId = preflight.order?.bill?.id;
    if (!preflightBillId) {
      // PEDIDO DE CANAL SEM CONTA AQUI. Acontece quando a matriz de
      // autoridade da conexao deixa a conta com o parceiro (`ownsBilling`
      // desligado): o dinheiro nao e nosso, nao ha o que registrar no caixa
      // — mas a entrega existe, o motoboy esta na rua e precisa voltar. Ate
      // 22/08/2026 esta baixa era recusada com "nao possui conta vinculada",
      // e a corrida ficava em rota para sempre.
      //
      // So o caso PAGO NO APLICATIVO passa sem conta: e o unico em que "nao
      // registrar dinheiro" e a verdade. Cobrar na porta sem conta e
      // recusado — o recebimento precisa de onde entrar.
      if (
        isChannelOrderOrigin(preflight.order?.origin) &&
        preflight.order?.channelLink?.prepaid === true
      ) {
        return this.settlePartnerPaidDelivery(
          tenantId,
          branchId,
          deliveryId,
          input,
          actor,
        );
      }
      throw new BadRequestException({
        code: 'DELIVERY_BILL_REQUIRED',
        message: isChannelOrderOrigin(preflight.order?.origin)
          ? `Este pedido do ${channelOriginLabel(preflight.order?.origin)} nao abriu conta aqui (a matriz de autoridade da conexao deixa a conta com o parceiro) e nao esta pago no aplicativo: nao ha onde registrar o recebimento. Ative "Conta" em Integracoes > ${channelOriginLabel(preflight.order?.origin)} > Autoridade para os proximos pedidos.`
          : 'A entrega não possui uma conta vinculada',
      });
    }

    const settlement = await this.prisma.$transaction(async (tx) => {
      const lockedBill = await lockBillForUpdate(
        tx,
        tenantId,
        branchId,
        preflightBillId,
      );
      if (!lockedBill) throw new NotFoundException('Conta não encontrada');
      const lockedDelivery = await lockDeliveryForUpdate(
        tx,
        tenantId,
        branchId,
        deliveryId,
      );
      if (!lockedDelivery)
        throw new NotFoundException('Entrega não encontrada');
      /*
       * OS INSUMOS DO PEDIDO INTEIRO, UMA VEZ, EM ORDEM GLOBAL (V3). A baixa
       * pode consumir em DOIS momentos na mesma transacao: `ON_ITEM_DELIVERED`
       * (a conclusao fisica, quando o motoboy ainda nao tocou) e
       * `ON_BILL_CLOSED` (dentro de `closeBillWithin`). Cada um ordena as
       * travas so dentro de si; a pre-trava do superconjunto (todo item ainda
       * nao baixado) faz as duas escreverem so em linha ja segura, na ordem
       * conta -> entrega -> insumos da hierarquia.
       */
      if (preflight.orderId) {
        await this.lockSettlementStockWithin(tx, actor, [preflight.orderId]);
      }
      /*
       * O NUCLEO DA BAIXA E UM SO (26/09/2026). Tudo o que acontece daqui ate
       * a conta fechada — codigo da porta, claim CAS, estoque, conclusao do
       * pedido, parcelas, caixa — mora em `settleDeliveryWithin`, que o
       * recolhimento por corrida chama parada a parada dentro da transacao
       * DELE. Uma segunda copia da regra de dinheiro divergiria na primeira
       * correcao feita so numa; aqui a baixa unitaria e a corrida sao o mesmo
       * caminho com travas de tamanhos diferentes.
       */
      return this.settleDeliveryWithin(tx, {
        tenantId,
        branchId,
        deliveryId,
        actor,
        now,
        input,
        idempotencyKeyId,
        billId: preflightBillId,
        source: 'OPERATOR_SETTLE',
        ingredientsPreLocked: true,
      });
    });

    await this.audit.create(
      this.settlementAuditEntry(tenantId, branchId, actorId, settlement),
    );
    await this.afterSettlementCommitted(tenantId, branchId, actor, settlement);
    return this.settlementResponse(settlement.settled);
  }

  /**
   * O NUCLEO DA BAIXA COM DINHEIRO, sobre o `tx` do chamador.
   *
   * PRE-CONDICAO: a conta (`params.billId`) e a entrega ja estao TRAVADAS
   * `FOR UPDATE` por quem chama, nesta ordem (conta -> entrega). A baixa
   * unitaria trava as duas logo antes; o recolhimento trava TODAS as contas e
   * TODAS as paradas da corrida, em ordem determinista, e so entao entra aqui
   * para cada parada.
   *
   * O CAIXA e a unica trava decidida por parametro: `undefined` quer dizer
   * "trave aqui, se houver dinheiro" (a baixa unitaria); `{ id }` quer dizer
   * "ja travei FOR SHARE, use este" (o recolhimento, que trava o caixa uma
   * vez para a corrida inteira); `null` quer dizer "nao ha caixa aberto" — e
   * se mesmo assim a parada tiver saldo, a baixa recusa como sempre recusou.
   *
   * `refreshRun` (padrao verdadeiro): a baixa unitaria de uma parada COM
   * corrida recalcula o fechamento da corrida (`refreshRunClosureWithin`),
   * para o caminho legado e o novo convergirem na mesma linha. O
   * recolhimento passa `false` porque fecha a corrida ele mesmo, no fim.
   */
  async settleDeliveryWithin(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      branchId: string;
      deliveryId: string;
      actor: JwtPayload;
      now: Date;
      input: CompleteDeliveryDto;
      idempotencyKeyId: string | null;
      billId: string;
      /** Quem aceita o fato quando a parada ainda estava em rota (V3). */
      source?: Extract<
        PhysicalEffectsSource,
        'OPERATOR_SETTLE' | 'RUN_COLLECT'
      >;
      /** O chamador ja pre-travou os insumos do pedido (V3). */
      ingredientsPreLocked?: boolean;
      cashRegister?: { id: string } | null;
      /** A nota do `ExternalPaymentRecord`; sem ela vale a prova/`Recebido na entrega`. */
      paymentNote?: string | null;
      refreshRun?: boolean;
    },
  ): Promise<SettlementOutcome> {
    const { tenantId, branchId, deliveryId, actor, now, input } = params;
    const actorId = actor.sub;
    const delivery = await tx.deliveryOrder.findFirstOrThrow({
      where: { id: deliveryId, tenantId, branchId },
      include: { order: { select: { bill: { select: { id: true } } } } },
    });
    const billRef = delivery.order?.bill;
    if (!billRef) {
      throw new BadRequestException('A entrega não possui uma conta vinculada');
    }
    if (billRef.id !== params.billId) {
      throw new ConflictException({
        code: 'DELIVERY_BILL_CHANGED',
        message: 'A conta da entrega mudou. Recarregue antes de baixar.',
      });
    }

    /*
     * O CODIGO DA PORTA VALE TAMBEM AQUI — e esta e a porta que ele nao
     * cobrava.
     *
     * Havia DUAS portas para terminar a mesma entrega, com atrito
     * diferente. O "Entreguei" do motoboy consulta as colunas do codigo e
     * recusa com `DELIVERY_CODE_REQUIRED`; esta baixa nao olhava NENHUMA
     * delas e fechava com `DELIVERED` + `settledAt` com o codigo pendente,
     * sem motivo escrito e sem autor. O operador que clica "Baixar" —
     * cinquenta vezes por noite, sem mais nada em mente — passava por cima
     * da prova, e em dezembro nao havia uma linha dizendo por que aquela
     * entrega passou sem ela. Entre duas portas, a operacao escolhe sempre
     * a mais facil; se a mais facil e a que nao deixa rastro, a prova morre
     * sozinha, sem ninguem decidir mata-la.
     *
     * ENTAO A PORTA E UMA SO, e ela deixa rastro. A recusa NOMEIA a saida:
     * quem precisa mesmo terminar (cliente sem bateria, tentativas
     * estouradas) usa "Liberar sem o código", que grava autor, hora e
     * motivo. Nao ha menos caminhos do que antes — ha o mesmo caminho, com
     * a assinatura de quem assumiu.
     *
     * A LEITURA E A TRAVADA, nao a do preflight: entre uma e outra o
     * motoboy pode ter acertado o codigo, e recusar uma entrega ja provada
     * seria mandar o operador recarregar a toa.
     *
     * O VALOR DO CODIGO NAO ENTRA NA MENSAGEM. Quem baixa no balcao nao
     * precisa saber o numero para decidir — precisa saber que ele nao foi
     * conferido.
     *
     * A OUTRA SAIDA DESTE METODO, `settlePartnerPaidWithin`, nao precisa
     * da mesma guarda: pedido de parceiro nao abre `PublicOrderTicket`,
     * entao ele nunca recebe codigo no despacho (ver `clientePodeLer` la).
     */
    if (codigoPendente(delivery)) {
      throw new ConflictException({
        code: 'DELIVERY_CODE_REQUIRED',
        message:
          'Esta entrega ainda espera o código da porta: o entregador não confirmou com o cliente. Se ela precisa seguir assim mesmo, use "Liberar sem o código" e escreva o motivo.',
      });
    }
    /*
     * A TENTATIVA ENCERRADA NAO SE BAIXA (Entregas V3 4.5, §2.3). A loja
     * autorizou a volta da mercadoria: a comida esta na moto, a caminho da
     * loja, e "baixar" aqui registraria dinheiro e estoque de uma entrega que
     * nao aconteceu. Se o cliente apareceu e recebeu (D9), quem diz e o
     * "Entreguei" do motoboy, que limpa a marca; senao o Recolher recebe a
     * comida de volta.
     */
    if (delivery.attemptEndedAt) {
      throw new ConflictException({
        code: 'DELIVERY_ATTEMPT_ENDED',
        message:
          'A loja encerrou esta tentativa e a mercadoria está voltando. Receba-a no recolhimento; se o cliente recebeu, o entregador conclui pelo portal.',
      });
    }

    // O CAS continua sendo a prova de um vencedor, mesmo com as linhas
    // travadas: qualquer caminho novo que ignore o lock ainda perde no WHERE.
    //
    // ELE PERGUNTA DUAS COISAS, E PERGUNTA CADA UMA PELO CAMPO DELA.
    // "Ja saiu da loja?" e estado, e o status responde. "Ninguem recebeu
    // ainda?" e DINHEIRO, e quem responde e `settledAt`. Esta e A PORTA POR
    // ONDE O DINHEIRO ENTRA: se ela perguntasse so o status, bastaria a marca
    // de entrega existir sem acerto (o toque do motoboy, desde 19/09/2026)
    // para o claim afetar zero linhas e o operador levar 409 "ja foi baixada"
    // sobre dinheiro que nunca entrou.
    const claimed = await tx.deliveryOrder.updateMany({
      where: {
        id: deliveryId,
        tenantId,
        branchId,
        status: { in: ['DISPATCHED', 'DELIVERED'] },
        settledAt: null,
        // A tentativa encerrada perde aqui tambem, mesmo que o guard acima
        // tenha lido antes de outra escrita (4.5).
        attemptEndedAt: null,
      },
      data: {
        status: 'DELIVERED',
        // PRESERVA a chegada real quando ela existe.
        //
        // Ate o link do entregador existir, ninguem estava na porta para
        // reportar e `arrivedAt` era um marcador gravado junto com a entrega.
        // Agora ele pode ser a hora de verdade, e sobrescreve-la custaria
        // duas coisas: o TEMPO DE PORTA (chegou -> entregou), que e a unica
        // medida que separa "a rua esta lenta" de "o predio nao atende"; e a
        // ORDEM no parceiro — `dueTransitions` dispara
        // REPORT_ARRIVED_AT_DESTINATION por este campo, e reescreve-lo aqui
        // faria o iFood receber "cheguei" DEPOIS de "entreguei".
        //
        // E, quando nem a chegada foi relatada mas a ENTREGA foi, a porta
        // ainda tem hora: quem disse "entreguei" estava la. `deliveredAt` e
        // um limite superior honesto para `arrivedAt`, e infinitamente
        // melhor que `now` — que e a hora em que o operador abriu a gaveta,
        // as vezes uma hora depois, e faria o tempo de porta nascer negativo.
        arrivedAt: delivery.arrivedAt ?? delivery.deliveredAt ?? now,
        // PRESERVA O RELOGIO DA PORTA, pelo mesmo motivo da chegada.
        //
        // Quando o motoboy tocou "Entreguei", a entrega tem hora — a dele, na
        // porta do cliente. Esta baixa e o momento do DINHEIRO, que pode
        // acontecer muito depois, quando ele volta e o operador conta o que
        // veio. Sobrescrever aqui apagaria a unica hora real de entrega que o
        // sistema tem e devolveria a mentira antiga, em que toda entrega
        // parece ter acontecido no instante em que o caixa foi conferido:
        // o tempo medio de entrega inflaria pela espera da volta, e a
        // pontualidade reprovaria motoboy que chegou no prazo.
        deliveredAt: delivery.deliveredAt ?? now,
        settledAt: now,
        version: { increment: 1 },
      },
    });
    if (claimed.count !== 1) {
      await this.rejectLostSettlementClaim(tx, tenantId, branchId, deliveryId);
    }

    /*
     * A CONCLUSAO FISICA E DO NUCLEO, E NAO DESTA BAIXA (V3, 27/09/2026).
     *
     * Ate a V3 era aqui — e SO aqui — que o pedido da loja com corrida virava
     * ENTREGUE e o estoque `ON_ITEM_DELIVERED` saia: com o caixa fechado ou o
     * pagamento nao recebido, o pedido ficava PRONTO para sempre enquanto o
     * cliente ja via "Entregue". Agora o fato fisico conclui na propria
     * transacao do "Entreguei" (`CourierLinkService.reportDelivered`), e esta
     * baixa chama o MESMO nucleo como consumidor idempotente:
     *
     *   - o motoboy ja tocou: tudo ja esta concluido e baixado; no-op;
     *   - a parada ainda estava em rota: esta baixa E o aceite do fato (o
     *     claim acima acabou de gravar DELIVERED com a hora), e o nucleo
     *     conclui e baixa agora, com a mesma regra.
     *
     * Quem decide se ha efeito e a matriz de autoridade do passe, nao a
     * origem lida aqui: iFood e pedido interno recebem so o fato. Uma recusa
     * DETERMINISTICA do estoque nao reverte mais a baixa — o dinheiro entra, a
     * pendencia fica gravada e alertada (politica de falha da V3). O
     * `ON_BILL_CLOSED` continua no fechamento canonico logo abaixo, e so ele
     * pode recusar a baixa inteira: e o momento financeiro.
     */
    const physical = await this.physical.applyEffectsWithin(tx, {
      tenantId,
      branchId,
      deliveryId,
      actor: userDomainActor(actor),
      source: params.source ?? 'OPERATOR_SETTLE',
      ingredientsPreLocked: params.ingredientsPreLocked,
    });
    const stockChanges = physical.stockChanges;

    // O DINHEIRO É RELIDO AQUI DENTRO, sob a trava da conta adquirida antes
    // da entrega. Cancelamento e pagamento seguem a mesma ordem.
    const bill = await tx.bill.findFirstOrThrow({
      where: { id: billRef.id, tenantId, branchId },
      select: { id: true, status: true, totalCents: true, paidCents: true },
    });

    const remainingCents = Math.max(0, bill.totalCents - bill.paidCents);
    const prepaid = remainingCents === 0;
    const parts = prepaid ? [] : settlementParts(input, remainingCents);

    const tenderedCents = parts.reduce(
      (sum, part) => sum + part.tenderedCents,
      0,
    );
    const changeCents = parts.reduce((sum, part) => sum + part.changeCents, 0);

    let cashRegisterId: string | null = null;
    const paymentIds: string[] = [];
    if (!prepaid) {
      // O caixa é travado FOR SHARE dentro da mesma transação: fechar o caixa
      // pede trava de update, então nenhum fechamento passa na frente de um
      // recebimento que está prestes a se vincular a ele. Quando o chamador
      // ja travou (o recolhimento, uma vez para a corrida), reusa-se a trava.
      const openCashRegister =
        params.cashRegister === undefined
          ? await lockOpenCashRegisterForPayment(tx, tenantId, branchId)
          : params.cashRegister;
      if (!openCashRegister) {
        throw new BadRequestException(
          'Abra o caixa antes de receber e baixar uma entrega',
        );
      }
      cashRegisterId = openCashRegister.id;
      /*
       * UM REGISTRO POR PARCELA, na MESMA transacao ja travada.
       *
       * "Metade PIX, metade dinheiro" nao tinha representacao: o DTO tinha um
       * metodo escalar e a baixa exigia que ele cobrisse o saldo inteiro. A
       * saida de campo era fechar a conta por outro caminho e deixar a
       * entrega inconsistente — a venda aparecia no caixa e a corrida ficava
       * em `awaitingSettlement` para sempre.
       *
       * SO A PRIMEIRA PARCELA CARREGA A CHAVE DE IDEMPOTENCIA. Nao e
       * descuido: `ExternalPaymentRecord` tem unique
       * `[tenantId, branchId, idempotencyKeyId]`, entao duas parcelas com a
       * mesma chave sao fisicamente impossiveis sem afrouxar um unique que
       * protege TODOS os outros caminhos de pagamento do sistema. O que amarra
       * as parcelas umas as outras e a transacao: ou entram todas, ou nao
       * entra nenhuma. A recuperacao do retry acha a primeira e a confere
       * contra `settlementPaymentId` da entrega. No recolhimento por corrida
       * vale o mesmo unique: a chave do comando so entra na primeira parcela
       * da PRIMEIRA parada, e as demais ficam amarradas pela transacao e pelo
       * recibo da corrida na nota.
       */
      for (const [index, part] of parts.entries()) {
        const payment = await tx.externalPaymentRecord.create({
          data: {
            tenantId,
            branchId,
            billId: bill.id,
            idempotencyKeyId: index === 0 ? params.idempotencyKeyId : null,
            cashRegisterId: openCashRegister.id,
            method: part.method,
            amountCents: part.amountCents,
            tenderedCents: part.tenderedCents,
            changeCents: part.changeCents,
            note:
              params.paymentNote ??
              (input.proofNote?.trim() ||
                `Recebido na entrega ${delivery.code}`),
            createdBy: actorId,
          },
          select: { id: true },
        });
        paymentIds.push(payment.id);
      }
    }
    const paymentId = paymentIds[0] ?? null;

    // 3. FECHAMENTO PELO CAMINHO CANÔNICO. Um `tx.bill.update` aqui fecharia
    // a conta sem o gatilho de estoque da filial (`ON_BILL_CLOSED`) e sem o
    // evento `bill.closed` — o pedido saía, o dinheiro entrava e o insumo
    // continuava no sistema até o inventário do fim do mês. Na MESMA
    // transação: se a baixa de estoque recusar, a baixa da entrega reverte
    // inteira, dinheiro incluído.
    if (bill.status !== BillStatus.CLOSED) {
      await this.bills.closeBillWithin(tx, actor, {
        billId: bill.id,
        orderId: delivery.orderId,
        tableSessionId: null,
        source: DELIVERY_CLOSE_SOURCE,
        closedAt: now,
        ...(prepaid ? {} : { paidCents: bill.totalCents }),
      });
    } else if (!prepaid) {
      // Conta já fechada por outro caminho com saldo em aberto. O dinheiro
      // que acabou de entrar precisa aparecer, mas o gatilho e o evento de
      // fechamento já rodaram: repeti-los duplicaria o evento sem fechar
      // nada de novo.
      await tx.bill.update({
        where: { id: bill.id, tenantId, branchId },
        data: { paidCents: bill.totalCents },
      });
    }

    /*
     * A PARTE QUE JA ENTROU NA PORTA (Entregas V3 4.5, PAY03). A parada
     * recebida em parte num recolhimento anterior (`PARTIAL_AT_DOOR`) e
     * quitada agora — pelo resto na porta ou porque o resto chegou pela conta
     * — continua sendo dinheiro DA PORTA: `PAID_AT_DOOR`, com o recebido
     * somando a parte de antes. Rotular como pre-pago apagaria o que o motoboy
     * recebeu.
     */
    const doorPartBefore =
      delivery.paymentStatus === 'PARTIAL_AT_DOOR'
        ? (delivery.amountReceivedCents ?? 0)
        : 0;
    const settled = await tx.deliveryOrder.update({
      where: { id: deliveryId, tenantId, branchId },
      data: {
        paymentStatus:
          prepaid && doorPartBefore === 0 ? 'PREPAID' : 'PAID_AT_DOOR',
        // Uma parcela, um metodo. Em pagamento dividido a coluna fica nula de
        // proposito: escolher um dos dois nomearia como forma de pagamento da
        // entrega algo que cobriu metade dela. As parcelas inteiras estao nos
        // `ExternalPaymentRecord`, que e onde o caixa le.
        paymentMethod: parts.length === 1 ? parts[0].method : null,
        amountReceivedCents: (prepaid ? 0 : remainingCents) + doorPartBefore,
        changeCents,
        settlementPaymentId: paymentId,
        deliveryProofNote: input.proofNote?.trim() || null,
      },
    });

    // A PARADA TEM CORRIDA: a baixa unitaria recalcula o fechamento dela, para
    // a corrida fechar tambem quando o operador acerta parada a parada — o
    // caminho legado e o novo convergem na mesma linha.
    let runUpdate: SettlementOutcome['runUpdate'] = null;
    if (settled.runId && (params.refreshRun ?? true)) {
      const refreshed = await refreshRunClosureWithin(tx, {
        tenantId,
        branchId,
        runId: settled.runId,
        now,
        actorId,
        // Se esta baixa fechar a corrida, o recibo leva as referencias exatas
        // dela (todas as parcelas, o caixa), e nao uma releitura por conta.
        settledStop: {
          deliveryId,
          paymentIds: [...paymentIds],
          cashRegisterId,
          parts: parts.map((part) => ({ ...part })),
          commandId: params.idempotencyKeyId,
        },
      });
      if (refreshed.version !== null) {
        runUpdate = {
          runId: settled.runId,
          version: refreshed.version,
          receipt: refreshed.receipt,
        };
      }
    }

    return {
      settled,
      prepaid,
      remainingCents,
      tenderedCents,
      changeCents,
      cashRegisterId,
      paymentId,
      paymentIds,
      parts,
      stockChanges,
      physical,
      runUpdate,
    };
  }

  /**
   * A LINHA DE AUDITORIA DA BAIXA, uma para os dois caminhos. As parcelas
   * INTEIRAS no diario: numa baixa dividida, um metodo escalar aqui esconderia
   * metade do dinheiro de quem for auditar. `extra` e o que o recolhimento
   * acrescenta (a corrida, o recibo); nunca PII.
   */
  settlementAuditEntry(
    tenantId: string,
    branchId: string,
    actorId: string,
    outcome: SettlementOutcome,
    extra: Record<string, string | number | boolean | null> = {},
  ): CreateAuditLogInput {
    return {
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.settled',
      entity: 'DeliveryOrder',
      entityId: outcome.settled.id,
      metadata: {
        courierId: outcome.settled.courierId,
        runId: outcome.settled.runId ?? null,
        paymentStatus: outcome.prepaid ? 'PREPAID' : 'PAID_AT_DOOR',
        payments: outcome.parts.map((part) => ({
          method: part.method,
          amountCents: part.amountCents,
          tenderedCents: part.tenderedCents,
          changeCents: part.changeCents,
        })),
        receivedCents: outcome.prepaid ? 0 : outcome.remainingCents,
        tenderedCents: outcome.tenderedCents,
        changeCents: outcome.changeCents,
        cashRegisterId: outcome.cashRegisterId,
        ...extra,
      },
    };
  }

  /**
   * A PRE-TRAVA DO ESTOQUE DE VARIAS BAIXAS NA MESMA TRANSACAO (27/09/2026,
   * R1-4). O recolhimento chama `settleDeliveryWithin` parada a parada, e cada
   * baixa trava os ingredientes do SEU pedido em ordem — em ordem por parada,
   * nao no total. Duas corridas com ingredientes cruzados, recolhidas ao mesmo
   * tempo, fechavam um ciclo (40P01). Com esta chamada UMA vez, antes do laco,
   * todo ingrediente que as baixas podem tocar ja esta travado na ordem global
   * do estoque, e cada baixa so escreve em linha que a transacao ja segura.
   *
   * PRE-CONDICAO: as contas e as paradas ja travadas (conta -> entrega), como
   * na baixa; o estoque vem depois delas, como sempre veio. Nao baixa nada.
   * Sem `StockService` injetado (specs por posicao) nao ha baixa de estoque
   * neste servico, e nao ha o que pre-travar.
   */
  async lockSettlementStockWithin(
    tx: Prisma.TransactionClient,
    actor: StockActor,
    orderIds: readonly string[],
  ): Promise<string[]> {
    if (!this.stock || orderIds.length === 0) return [];
    return this.stock.lockPendingIngredientsWithin(tx, actor, orderIds);
  }

  /**
   * O QUE SO PODE ACONTECER DEPOIS DO COMMIT da baixa: a trilha de estoque
   * (como faz o passe da cozinha) e o aviso a Central. Publico porque o
   * recolhimento por corrida commita UMA transacao e so entao roda isto para
   * cada parada que baixou.
   */
  async afterSettlementCommitted(
    tenantId: string,
    branchId: string,
    actor: JwtPayload,
    outcome: SettlementOutcome,
  ) {
    if (this.stock && outcome.stockChanges.length > 0) {
      await this.stock.auditConsumption(actor, outcome.stockChanges, {
        deliveryId: outcome.settled.id,
        scope: 'delivery',
      });
    }
    this.announce(tenantId, branchId, outcome.settled.id, 'settle');
    // O que a conclusao fisica fez nesta baixa (quando fez): comanda e pedido
    // para a cozinha e o salao, e o alerta de pendencia.
    this.physical.announce(outcome.physical);
    // A corrida mudou junto (fechamento recalculado pelo caminho unitario): a
    // ficha dela no painel precisa saber, com a versao nova — e o caixa, com a
    // revisao que o fechamento acrescentou ao recibo.
    if (outcome.runUpdate) {
      this.announceRunUpdated(
        tenantId,
        branchId,
        outcome.runUpdate.runId,
        outcome.runUpdate.version,
      );
      if (outcome.runUpdate.receipt) {
        this.announceRunReceiptRevised(
          tenantId,
          branchId,
          outcome.runUpdate.receipt,
        );
      }
    }
  }

  /**
   * QUAIS PARADAS DESTE CONJUNTO JA ACONTECERAM E NAO CONCLUIRAM (V3) — o
   * predicado unico de `physical-completion-selector.ts`, sobre o `tx` do
   * chamador. O recolhimento pergunta pelas paradas da corrida dele.
   */
  pendingPhysicalEffectsWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    deliveryIds: readonly string[],
  ): Promise<PendingPhysicalEffect[]> {
    return findPendingPhysicalEffects(
      tx,
      { tenantId, branchId },
      { deliveryIds, limit: Math.max(1, deliveryIds.length) },
    );
  }

  /**
   * RECUPERAR OS EFEITOS DE UM FATO JA ACEITO (V3) —
   * `POST /delivery/:id/physical-effects/apply`.
   *
   * A saida de uma pendencia: o insumo que faltou entrou no estoque, ou a
   * entrega e legada. Trava conta -> entrega, rele e chama o MESMO nucleo do
   * "Entreguei", com o operador como autor. Idempotente: sem nada pendente, e
   * um no-op. Nao cria fato: entrega que nao esta entregue recebe 409.
   */
  async applyPhysicalEffects(
    user: JwtPayload,
    deliveryId: string,
  ): Promise<PhysicalEffectsReceipt> {
    const actor = userDomainActor(user);
    const { tenantId, branchId } = actor;
    const preflight = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: { order: { select: { bill: { select: { id: true } } } } },
    });
    if (!preflight) throw new NotFoundException('Entrega não encontrada');
    const billId = preflight.order?.bill?.id ?? null;

    const outcome = await this.prisma.$transaction(async (tx) => {
      if (billId && !(await lockBillForUpdate(tx, tenantId, branchId, billId)))
        throw new NotFoundException('Conta não encontrada');
      if (!(await lockDeliveryForUpdate(tx, tenantId, branchId, deliveryId)))
        throw new NotFoundException('Entrega não encontrada');
      const current = await tx.deliveryOrder.findFirst({
        where: { id: deliveryId, tenantId, branchId },
        select: {
          status: true,
          deliveredAt: true,
          order: { select: { bill: { select: { id: true } } } },
        },
      });
      if (!current) throw new NotFoundException('Entrega não encontrada');
      if ((current.order?.bill?.id ?? null) !== billId) {
        throw new ConflictException({
          code: 'DELIVERY_BILL_CHANGED',
          message: 'A conta da entrega mudou. Recarregue antes de reaplicar.',
        });
      }
      if (current.status !== 'DELIVERED' || !current.deliveredAt) {
        throw new ConflictException({
          code: 'DELIVERY_PHYSICAL_FACT_MISSING',
          message:
            'Esta entrega ainda não foi entregue: não há fato físico para aplicar.',
        });
      }
      return this.physical.applyEffectsWithin(tx, {
        tenantId,
        branchId,
        deliveryId,
        actor,
        source: 'OPERATOR_RECOVERY',
      });
    });

    await this.physical.recordStockAudit(outcome);
    if (DeliveryPhysicalCompletion.changed(outcome) || outcome.pending) {
      await this.audit.create({
        tenantId,
        branchId,
        userId: user.sub,
        action: 'delivery.physical_effects.recovered',
        entity: 'DeliveryOrder',
        entityId: deliveryId,
        metadata: {
          orderId: outcome.orderId,
          authority: outcome.authority,
          concludedItemIds: outcome.concludedItemIds,
          consumedItemIds: outcome.consumedItemIds,
          pendingReason: outcome.pending?.reason ?? null,
        },
      });
    }
    this.physical.announce(outcome);
    return {
      ok: true,
      deliveryId,
      authority: outcome.authority,
      skipped: outcome.skipped,
      concludedTicketCount: outcome.concludedTickets.length,
      concludedItemCount: outcome.concludedItemIds.length,
      orderStatus: outcome.orderStatus,
      consumedItemCount: outcome.consumedItemIds.length,
      pending: outcome.pending,
    };
  }

  /**
   * Baixa de entrega de pedido de canal PAGO NO APLICATIVO sem conta local.
   *
   * Mesmo CAS e mesmas travas da baixa com dinheiro, menos o dinheiro: nenhum
   * `ExternalPaymentRecord`, nenhum caixa, nenhuma conta fechada — porque nao
   * existe conta. A auditoria registra `settledBy: PARTNER` para o relatorio
   * nao confundir esta baixa com um recebimento em zero.
   */
  private async settlePartnerPaidDelivery(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: CompleteDeliveryDto,
    actor: JwtPayload,
  ): Promise<DeliverySettlementResult> {
    const now = new Date();
    let runUpdate: SettlementOutcome['runUpdate'] = null;
    const settled = await this.prisma.$transaction(async (tx) => {
      const lockedDelivery = await lockDeliveryForUpdate(
        tx,
        tenantId,
        branchId,
        deliveryId,
      );
      if (!lockedDelivery)
        throw new NotFoundException('Entrega não encontrada');
      return this.settlePartnerPaidWithin(tx, {
        tenantId,
        branchId,
        deliveryId,
        actor,
        now,
        input,
        onRunUpdate: (update) => {
          runUpdate = update;
        },
      });
    });

    await this.audit.create(
      this.partnerSettlementAuditEntry(tenantId, branchId, actor.sub, settled),
    );
    this.announce(tenantId, branchId, deliveryId, 'settle');
    // A baixa do pago no aplicativo tambem pode fechar a corrida (6.4): a
    // ficha no painel e o caixa ficam sabendo, depois do commit.
    const committedRunUpdate = runUpdate as SettlementOutcome['runUpdate'];
    if (committedRunUpdate) {
      this.announceRunUpdated(
        tenantId,
        branchId,
        committedRunUpdate.runId,
        committedRunUpdate.version,
      );
      if (committedRunUpdate.receipt) {
        this.announceRunReceiptRevised(
          tenantId,
          branchId,
          committedRunUpdate.receipt,
        );
      }
    }
    return this.settlementResponse(settled);
  }

  /**
   * O NUCLEO da baixa do pedido pago no aplicativo, sobre o `tx` do chamador
   * (a entrega ja travada). Mesma porta de dinheiro da baixa normal, mesma
   * separacao: o status diz que ja saiu da loja, `settledAt` diz que ninguem
   * baixou ainda. E os mesmos dois relogios preservados, pelos mesmos motivos
   * escritos em `settleDeliveryWithin`: a chegada real do motoboy e a hora em
   * que ele disse "entreguei". Esta copia existe porque o pedido pago no
   * aplicativo nao abre conta aqui e nao passa pela baixa normal — mas a
   * verdade sobre QUANDO a comida chegou na porta e a mesma nos dois caminhos.
   */
  async settlePartnerPaidWithin(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      branchId: string;
      deliveryId: string;
      actor: JwtPayload;
      now: Date;
      input: CompleteDeliveryDto;
      refreshRun?: boolean;
      /**
       * A corrida que esta baixa recalculou (versao e revisao do recibo),
       * para quem chama avisar depois do commit. Chamado DENTRO da transacao:
       * se ela desfizer, o aviso nunca sai.
       */
      onRunUpdate?: (
        update: NonNullable<SettlementOutcome['runUpdate']>,
      ) => void;
    },
  ) {
    const { tenantId, branchId, deliveryId, now, input } = params;
    const delivery = await tx.deliveryOrder.findFirstOrThrow({
      where: { id: deliveryId, tenantId, branchId },
      select: { arrivedAt: true, deliveredAt: true },
    });
    const claimed = await tx.deliveryOrder.updateMany({
      where: {
        id: deliveryId,
        tenantId,
        branchId,
        status: { in: ['DISPATCHED', 'DELIVERED'] },
        settledAt: null,
      },
      data: {
        status: 'DELIVERED',
        arrivedAt: delivery.arrivedAt ?? delivery.deliveredAt ?? now,
        deliveredAt: delivery.deliveredAt ?? now,
        settledAt: now,
        version: { increment: 1 },
      },
    });
    if (claimed.count !== 1) {
      await this.rejectLostSettlementClaim(tx, tenantId, branchId, deliveryId);
    }
    const settled = await tx.deliveryOrder.update({
      where: { id: deliveryId, tenantId, branchId },
      data: {
        paymentStatus: 'PREPAID',
        paymentMethod: null,
        amountReceivedCents: 0,
        changeCents: 0,
        settlementPaymentId: null,
        deliveryProofNote: input.proofNote?.trim() || null,
      },
    });
    if (settled.runId && (params.refreshRun ?? true)) {
      const refreshed = await refreshRunClosureWithin(tx, {
        tenantId,
        branchId,
        runId: settled.runId,
        now,
        actorId: params.actor.sub,
        // Pago no aplicativo: nenhuma parcela, nenhum caixa.
        settledStop: {
          deliveryId,
          paymentIds: [],
          cashRegisterId: null,
          parts: [],
          commandId: null,
        },
      });
      if (refreshed.version !== null) {
        params.onRunUpdate?.({
          runId: settled.runId,
          version: refreshed.version,
          receipt: refreshed.receipt,
        });
      }
    }
    return settled;
  }

  /** A trilha da baixa do parceiro: zero dinheiro, `settledBy: PARTNER`. */
  partnerSettlementAuditEntry(
    tenantId: string,
    branchId: string,
    actorId: string,
    settled: { id: string; courierId: string | null; runId?: string | null },
    extra: Record<string, string | number | boolean | null> = {},
  ): CreateAuditLogInput {
    return {
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.settled',
      entity: 'DeliveryOrder',
      entityId: settled.id,
      metadata: {
        courierId: settled.courierId,
        runId: settled.runId ?? null,
        paymentStatus: 'PREPAID',
        settledBy: 'PARTNER',
        payments: [],
        receivedCents: 0,
        tenderedCents: 0,
        changeCents: 0,
        cashRegisterId: null,
        ...extra,
      },
    };
  }

  /**
   * O perdedor da corrida não grava efeito nenhum. Conflito (409) e não 400:
   * "já foi baixada" é estado que mudou embaixo de quem pediu, não pedido mal
   * formado — a tela precisa recarregar, não corrigir o formulário.
   */
  private async rejectLostSettlementClaim(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    deliveryId: string,
  ): Promise<never> {
    const current = await tx.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: { settledAt: true },
    });
    if (!current) throw new NotFoundException('Entrega não encontrada');
    // "JA FOI BAIXADA" E AFIRMACAO SOBRE DINHEIRO, e quem a sustenta e
    // `settledAt`. Ler o status aqui responderia "a entrega chegou", que e
    // outra pergunta: a marca de entrega sem acerto e justamente o caso em
    // que o operador AINDA PRECISA registrar o dinheiro, e manda-lo embora
    // com 409 fecharia a unica porta de entrada do recebimento. Hoje as duas
    // leituras coincidem, porque os dois carimbos nascem juntos.
    if (current.settledAt) {
      throw new ConflictException({
        code: 'DELIVERY_ALREADY_SETTLED',
        message:
          'Esta entrega já foi baixada. Recarregue a entrega antes de tentar de novo.',
      });
    }
    throw new BadRequestException(
      'A baixa só pode ser feita depois do despacho',
    );
  }

  /**
   * Retry com a MESMA chave depois de um efeito confirmado: o recebimento
   * existe, a resposta se perdeu. Devolver a mesma baixa é a única saída que
   * não recusa o operador nem cria um segundo recebimento.
   */
  private async recoverSettlement(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    idempotencyKeyId: string,
  ): Promise<{ result: DeliverySettlementResult } | null> {
    const payment = await this.prisma.externalPaymentRecord.findFirst({
      where: { tenantId, branchId, idempotencyKeyId },
      select: { id: true },
    });
    if (!payment) return null;
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
    });
    if (!delivery || delivery.settlementPaymentId !== payment.id) {
      throw new ConflictException({
        code: 'DELIVERY_SETTLEMENT_EFFECT_CONFLICT',
        message:
          'O recebimento deste comando não está vinculado a esta entrega. Escale para investigação antes de tentar de novo.',
      });
    }
    return { result: this.settlementResponse(delivery) };
  }

  private settlementResponse(delivery: {
    id: string;
    paymentStatus: string;
    amountReceivedCents: number | null;
    changeCents: number;
    courierId: string | null;
    returnedAt: Date | null;
  }): DeliverySettlementResult {
    return {
      ok: true,
      deliveryId: delivery.id,
      paymentStatus: delivery.paymentStatus,
      receivedCents: delivery.amountReceivedCents,
      changeCents: delivery.changeCents,
      awaitingCourierReturn: Boolean(
        delivery.courierId && !delivery.returnedAt,
      ),
    };
  }

  async confirmReturn(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: ConfirmCourierReturnDto,
    actorId?: string,
  ) {
    const returnedAt = new Date();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await lockDeliveryForUpdate(
        tx,
        tenantId,
        branchId,
        deliveryId,
      );
      if (!locked) throw new NotFoundException('Entrega não encontrada');
      const delivery = await tx.deliveryOrder.findFirst({
        where: { id: deliveryId, tenantId, branchId },
      });
      if (!delivery) throw new NotFoundException('Entrega não encontrada');
      /*
       * PRESENCA NAO E DINHEIRO (26/09/2026). Ate aqui o retorno exigia
       * `settledAt`: "recebida e baixada antes do retorno". A exigencia
       * misturava dois fatos independentes — o motoboy pode estar parado no
       * balcao, de volta, com o caixa fechado e o acerto pendente. Recusar a
       * presenca dele por causa do caixa deixava a corrida "na rua" no mapa
       * com a moto estacionada na porta, e o entregador preso em ON_ROUTE sem
       * poder receber o proximo pedido. Quem responde por dinheiro e
       * `settledAt`, sozinho (`awaitingSettlement` continua contando esta
       * parada); quem responde por presenca e `returnedAt`. O que continua
       * exigido e a ENTREGA: ninguem volta de uma parada que nao aconteceu.
       */
      if (delivery.status !== 'DELIVERED') {
        throw new BadRequestException(
          'A entrega precisa estar entregue antes do retorno',
        );
      }
      if (delivery.returnedAt) {
        throw new ConflictException({
          code: 'DELIVERY_RETURN_ALREADY_CONFIRMED',
          message: 'O retorno desta entrega já foi confirmado',
          returnedAt: delivery.returnedAt.toISOString(),
        });
      }

      // A regra da distancia da volta (qual numero vale, em que ordem) e a
      // escrita CAS moram em `delivery-run-return.ts`, partilhadas com o
      // recolhimento por corrida: sao dinheiro do entregador, e nao podem ter
      // duas copias.
      const { updated, returnMeters, totalTravelMeters } =
        await registerStopReturnWithin(tx, {
          tenantId,
          branchId,
          delivery,
          returnedAt,
          actualReturnMeters: input.actualReturnMeters,
        });
      if (!updated) {
        throw new ConflictException({
          code: 'DELIVERY_RETURN_RACE',
          message: 'Outro operador já confirmou o retorno desta entrega.',
        });
      }
      if (delivery.courierId) {
        await releaseCourierIfIdle(
          tx,
          tenantId,
          branchId,
          delivery.courierId,
          deliveryId,
        );
      }
      // A PARADA TEM CORRIDA: promove o retorno para a corrida quando toda
      // parada entregue voltou (`returnSource = LEGACY_STOP`) e recalcula o
      // fechamento — o caminho unitario e o recolhimento convergem na mesma
      // linha.
      let runVersion: number | null = null;
      let runReceipt: RunReceiptRevised | null = null;
      if (delivery.runId) {
        const refreshed = await refreshRunClosureWithin(tx, {
          tenantId,
          branchId,
          runId: delivery.runId,
          now: returnedAt,
          actorId: actorId ?? null,
        });
        runVersion = refreshed.version;
        runReceipt = refreshed.receipt;
      }
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId: actorId,
        action: 'delivery.courier_returned',
        entity: 'DeliveryOrder',
        entityId: deliveryId,
        metadata: {
          courierId: delivery.courierId,
          runId: delivery.runId ?? null,
          returnMeters,
          totalTravelMeters,
          note: input.note?.trim() || null,
          previousVersion: delivery.version,
          version: delivery.version + 1,
        },
      });
      return {
        returnMeters,
        totalTravelMeters,
        runUpdate:
          delivery.runId && runVersion !== null
            ? {
                runId: delivery.runId,
                version: runVersion,
                receipt: runReceipt,
              }
            : null,
      };
    });
    // O retorno e a transicao que LIBERA o entregador. Sem o aviso, a outra
    // tela continuava mostrando a moto na rua e o proximo pedido ia para
    // alguem que ja estava carregado.
    this.announce(tenantId, branchId, deliveryId, 'return');
    // E a CORRIDA mudou junto (retorno promovido, fechamento recalculado): a
    // ficha dela no painel recebe `delivery.run.updated` com a versao nova —
    // e o caixa, a revisao do recibo, quando o retorno fechou a corrida.
    if (outcome.runUpdate) {
      this.announceRunUpdated(
        tenantId,
        branchId,
        outcome.runUpdate.runId,
        outcome.runUpdate.version,
      );
      if (outcome.runUpdate.receipt) {
        this.announceRunReceiptRevised(
          tenantId,
          branchId,
          outcome.runUpdate.receipt,
        );
      }
    }
    return {
      ok: true,
      returnedAt: returnedAt.toISOString(),
      returnMeters: outcome.returnMeters,
      totalTravelMeters: outcome.totalTravelMeters,
    };
  }

  /**
   * CANCELAR A CORRIDA — a saida que nao existia.
   *
   * `DeliveryStatus.CANCELLED` estava no enum desde sempre e nao tinha UM
   * escritor em `src`. Cliente desiste, endereco nao existe, moto quebra: a
   * entrega ficava em `stats.pending` e em `awaitingSettlement` para sempre, e a
   * unica saida era a baixa — que EXIGE receber dinheiro e fechar a conta. Nao
   * existia "entrega que voltou com a mercadoria". O proprio codigo do parceiro
   * mandava o operador "tirar a atribuicao antes de chamar o entregador do
   * iFood": uma instrucao que a API nao permitia cumprir.
   *
   * A REGRA DE DINHEIRO E O QUE TORNA ISTO SEGURO (K4 do plano, metade de C3).
   * Cancelar uma entrega cuja conta JA RECEBEU dinheiro seria um caminho novo
   * para dinheiro sumir: a corrida sai da lista, o pagamento fica na conta e
   * ninguem devolve nada ao cliente. Devolver dinheiro tem caminho canonico
   * proprio (estorno da conta, com permissao propria, motivo, chave de
   * idempotencia e vinculo ao pagamento original) e ele NAO pode ser
   * reimplementado aqui. Entao a porta fecha com instrucao, em vez de abrir um
   * segundo caminho.
   *
   * O QUE ELE NAO FAZ: nao cancela o pedido nem a conta. A mercadoria voltou,
   * mas quem decide o destino da venda e o modulo de pedidos — e a propagacao
   * na direcao contraria (pedido cancelado derruba a corrida) tem porta propria
   * em `cancelDeliveryForOrderWithin`.
   */
  async cancelDelivery(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: CancelDeliveryDto,
    actorId?: string,
  ) {
    const reason = input.reason.trim();
    // Esta leitura so descobre qual Bill deve ser a primeira trava. A decisao
    // inteira e refeita dentro da transacao, depois de Bill -> Delivery.
    const preflight = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: { order: { select: { bill: { select: { id: true } } } } },
    });
    if (!preflight) throw new NotFoundException('Entrega não encontrada');
    const preflightBillId = preflight.order?.bill?.id ?? null;
    const requestedAt = new Date();

    const outcome = await this.prisma.$transaction(async (tx) => {
      if (preflightBillId) {
        const lockedBill = await lockBillForUpdate(
          tx,
          tenantId,
          branchId,
          preflightBillId,
        );
        if (!lockedBill) throw new NotFoundException('Conta não encontrada');
      }
      const lockedDelivery = await lockDeliveryForUpdate(
        tx,
        tenantId,
        branchId,
        deliveryId,
      );
      if (!lockedDelivery)
        throw new NotFoundException('Entrega não encontrada');

      const delivery = await tx.deliveryOrder.findFirst({
        where: { id: deliveryId, tenantId, branchId },
        include: { order: { select: { bill: { select: { id: true } } } } },
      });
      if (!delivery) throw new NotFoundException('Entrega não encontrada');
      const currentBillId = delivery.order?.bill?.id ?? null;
      if (currentBillId !== preflightBillId) {
        throw new ConflictException({
          code: 'DELIVERY_BILL_CHANGED',
          message: 'A conta da entrega mudou. Tente o cancelamento novamente.',
        });
      }

      const bill = currentBillId
        ? await tx.bill.findFirst({
            where: { id: currentBillId, tenantId, branchId },
            select: {
              id: true,
              status: true,
              paidCents: true,
              totalCents: true,
            },
          })
        : null;
      if (currentBillId && !bill) {
        throw new NotFoundException('Conta não encontrada');
      }
      if (delivery.status === 'CANCELLED') {
        return {
          replayed: true,
          cancelledAt: delivery.cancelledAt,
          courierReleased: false,
          courierId: delivery.courierId,
          bill,
          refundIntentId: null as string | null,
          incidentNotices: [] as IncidentNotice[],
          runOnTheRoad: null as string | null,
        };
      }
      // QUEM DECIDE AQUI E O CARIMBO DO DINHEIRO, SOZINHO. A mensagem fala de
      // estorno e de recebimento: o que fecha esta porta e dinheiro que ja
      // entrou, nao mercadoria que ja chegou. O disjunto por status saiu
      // porque ele recusaria cancelar uma entrega apenas marcada como entregue
      // e sem acerto — endereco errado, cliente que sumiu, toque por engano —
      // mentindo sobre um recebimento que nunca existiu e deixando a corrida
      // presa: sem cancelamento e sem baixa. Hoje o resultado e identico,
      // porque `DELIVERED` nunca existe sem `settledAt`.
      if (delivery.settledAt) {
        throw new ConflictException({
          code: 'DELIVERY_ALREADY_SETTLED',
          message:
            'Esta entrega já foi baixada. Devolver o dinheiro é estorno da conta, no caixa — cancelar aqui não desfaria o recebimento.',
        });
      }
      const partnerDriver = await tx.channelDriverRequest.findFirst({
        where: {
          tenantId,
          branchId,
          deliveryOrderId: deliveryId,
          status: { in: ['REQUESTED', 'ASSIGNED'] },
        },
        select: { status: true },
      });
      if (partnerDriver) {
        throw new ConflictException({
          code: 'DELIVERY_PARTNER_DRIVER_LIVE',
          message:
            'Esta entrega tem entregador do iFood em andamento. Cancele o entregador do parceiro antes de cancelar a entrega.',
        });
      }

      /*
       * AS OCORRENCIAS DA ENTREGA (Entregas V3 4.5, §2.3), sob a trava da
       * entrega e ANTES do estorno e da liberacao do entregador (conta ->
       * entrega -> ocorrencia -> estorno -> entregador). A que o operador
       * estava tratando fecha com `CANCELLED`; as outras que aceitam tambem.
       * Com a comida na rua, alguem carrega a custodia `WITH_COURIER` — e e
       * ela que impede `releaseCourierIfIdle` de soltar a pessoa com a
       * mercadoria na garupa, ate o Recolher receber a comida.
       */
      const incidentRows = await cancelStopIncidentsWithin(tx, {
        tenantId,
        branchId,
        deliveryId,
        runId: delivery.runId,
        attemptNo: delivery.attemptNo,
        courierId: delivery.courierId,
        // A custodia so existe onde ha Recolher para recebe-la: a parada
        // legada (sem corrida) segue a regra do 5.1 — nao prende ninguem.
        goodsOut: delivery.status === 'DISPATCHED' && delivery.runId !== null,
        incidentId: input.incidentId ?? null,
        actor: actorId ?? 'system:delivery-cancel',
        now: requestedAt,
      });

      let refundIntentId: string | null = null;
      if (bill && this.refunds) {
        const intent = await this.refunds.createForPaidDeliveryWithin(tx, {
          tenantId,
          branchId,
          billId: bill.id,
          deliveryOrderId: deliveryId,
          paidCents: bill.paidCents,
          reason,
          createdBy: actorId ?? 'system',
        });
        refundIntentId = intent?.id ?? null;
      } else if (bill && bill.paidCents > 0) {
        throw new ServiceUnavailableException({
          code: 'REFUND_SAGA_UNAVAILABLE',
          message:
            'O cancelamento pago está bloqueado até o journal de estorno estar disponível.',
        });
      }

      const applied = await applyDeliveryCancellation(tx, {
        tenantId,
        branchId,
        deliveryId,
        courierId: delivery.courierId,
        reason,
        cancelledById: actorId ?? null,
        cancelledAt: requestedAt,
      });
      if (!applied.cancelled) {
        throw new ConflictException({
          code: 'DELIVERY_CANCEL_RACE',
          message:
            'Esta entrega mudou de estado durante o cancelamento. Recarregue a Central de Rotas.',
        });
      }
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId: actorId,
        action: 'delivery.cancelled',
        entity: 'DeliveryOrder',
        entityId: deliveryId,
        metadata: {
          reason,
          previousStatus: delivery.status,
          courierId: delivery.courierId,
          courierReleased: applied.courierReleased,
          billId: bill?.id ?? null,
          refundIntentId,
          incidentIds: incidentRows.map((row) => row.id),
        },
      });
      return {
        replayed: false,
        cancelledAt: requestedAt,
        courierReleased: applied.courierReleased,
        courierId: delivery.courierId,
        bill,
        refundIntentId,
        incidentNotices: incidentRows.map(incidentNotice),
        // A corrida que perdeu uma parada NA RUA (Entregas V3 5.3): a volta
        // dela pode ter mudado de origem.
        runOnTheRoad: delivery.status === 'DISPATCHED' ? delivery.runId : null,
      };
    });
    // As ocorrencias fechadas ou abertas pelo cancelamento chegam a Central.
    await notifyIncidentsAfterCommit(
      { prisma: this.prisma, realtime: this.realtime, logger: this.logger },
      { tenantId, branchId },
      outcome.incidentNotices,
    );
    if (!outcome.replayed) {
      /*
       * A CADEIA E REFEITA PARA QUEM FICOU, pelo mesmo motivo de `unassign`: a
       * parada cancelada saiu do meio da fila e `routeSeq` ficou com um vao.
       * `applyDeliveryCancellation` ja limpou a perna dela (`ROUTE_LEG_RESET`);
       * aqui a fila que sobrou e renumerada, depois do commit.
       *
       * O QUE ISTO NAO ALCANCA, e esta escrito porque e verdade: a parada
       * cancelada que JA ESTAVA NA RUA. `optimizeCourierRoute` nao toca em
       * DISPATCHED de proposito (a rota de quem ja saiu nao muda debaixo da
       * moto), entao a proxima parada daquela ida continua com a perna que
       * saia do endereco cancelado. Redesenhar a cadeia com o motoboy no meio
       * do caminho seria trocar a rota dele por telefone.
       */
      if (outcome.courierId) {
        await this.optimizeCourierRoute(tenantId, branchId, outcome.courierId);
      }
      this.announce(tenantId, branchId, deliveryId, 'cancel');
      /*
       * A VOLTA DA CORRIDA PODE TER MUDADO DE ORIGEM (Entregas V3 5.3): era a
       * ultima que saiu, e a volta planejada saia dela. A derivacao a partir
       * da parada onde a execucao terminou roda depois do commit.
       */
      if (outcome.runOnTheRoad) {
        this.scheduleRunReturnLeg(tenantId, branchId, outcome.runOnTheRoad);
      }
    }
    return {
      ok: true as const,
      deliveryId,
      cancelledAt: outcome.cancelledAt?.toISOString() ?? null,
      courierReleased: outcome.courierReleased,
      billStillOpen: outcome.bill
        ? outcome.bill.status !== BillStatus.CLOSED
        : null,
      refundIntentId: outcome.refundIntentId,
    };
  }

  /**
   * A LIBERACAO DE EMERGENCIA: a loja deixa a entrega SEGUIR sem a prova.
   *
   * POR QUE ELA EXISTE. O codigo da porta e sorteado no despacho e lido pelo
   * CLIENTE no link publico do pedido. Quando o cliente nao consegue chegar
   * ate ele — celular sem bateria, sem internet, o pedido foi feito por outra
   * pessoa que nao esta no apartamento — ou quando o motoboy estoura as
   * `MAX_TENTATIVAS` digitando errado de luva, o "Entreguei" dele para de
   * passar e a entrega fica PRESA NA RUA: sem baixa, sem retorno, com a
   * comida na garupa e o cliente na porta. Sem esta porta, a unica saida seria
   * cancelar — jogar fora uma venda que ja aconteceu — ou inventar um jeito de
   * o codigo ceder sozinho, que e o mesmo que nao ter codigo.
   *
   * LIBERAR TEM DONO, HORA E MOTIVO. Os tres campos andam juntos porque o ato
   * e exatamente "assumo que esta entrega passou sem prova": sem autor a
   * decisao nao tem responsavel, e sem motivo escrito ela nao se explica para
   * quem abrir a trilha meses depois. E o mesmo desenho do cancelamento, e por
   * isso o DTO e o mesmo molde.
   *
   * O CAS E UNICO E ELE E O PONTO INTEIRO. `deliveryCodeWaivedAt: null` no
   * `where` faz duas liberacoes simultaneas — dois tablets, o gerente e o
   * atendente, o mesmo minuto — resolverem em UMA escrita. A segunda afeta
   * zero linhas e vira 409, em vez de reescrever autor, hora e motivo por cima
   * de quem decidiu primeiro. Quem assumiu a entrega foi o primeiro; a trilha
   * precisa dizer o nome dele, nao o do ultimo que clicou.
   *
   * O CAS NAO OLHA O `status`, e isso e deliberado. A pergunta aqui e "ha
   * codigo pendente?", e ela se responde nas colunas do codigo — as MESMAS
   * tres que o portal do motoboy consulta antes de deixar o "Entreguei"
   * passar. Um guard de status aqui seria uma SEGUNDA verdade sobre a mesma
   * pergunta, livre para discordar da primeira; e quem paga a discordancia e o
   * motoboy parado na porta com uma liberacao que o servidor nao honra.
   *
   * O VALOR DO CODIGO NAO APARECE EM LUGAR NENHUM DESTE METODO: nem na leitura
   * (o `select` abaixo nao o pede), nem na metadata da trilha, nem no log. Ele
   * e segredo da porta; quem libera declara que a conferencia NAO vai
   * acontecer, e para isso nao precisa saber qual era o numero.
   */
  async waiveDeliveryCode(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: WaiveDeliveryCodeDto,
    actorId?: string,
  ) {
    const reason = input.reason.trim();
    /*
     * MOTIVO EM BRANCO NAO E MOTIVO, e o DTO sozinho nao fecha esta porta:
     * `@MinLength(3)` conta CARACTERES, e espaco e caractere — "   " passa
     * pela validacao e chega aqui como "" depois do `trim`. Gravar isso seria
     * uma liberacao sem explicacao com aparencia de liberacao explicada, que e
     * pior do que recusar o clique.
     */
    if (reason.length < 3) {
      throw new BadRequestException(
        'Escreva por que esta entrega vai seguir sem o código da porta.',
      );
    }
    /*
     * A LEITURA NAO PEDE `deliveryCode`. Ela existe para duas coisas: separar
     * "entrega que nao existe" (404) de "entrega sem codigo pendente" (409), e
     * dar a trilha o estado de ANTES — em que status a entrega estava, por que
     * ela exigia codigo e quantas tentativas o motoboy ja tinha gasto. Nenhum
     * desses tres e o numero, e e por isso que ele nao esta no `select`: o que
     * a consulta nao traz nao pode vazar para o log de ninguem.
     */
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: {
        status: true,
        courierId: true,
        deliveryCodeReason: true,
        deliveryCodeAttempts: true,
      },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');

    const waivedAt = new Date();
    const liberada = await this.prisma.deliveryOrder.updateMany({
      where: {
        id: deliveryId,
        tenantId,
        branchId,
        // Ha codigo, ninguem conferiu, ninguem liberou. O terceiro e o CAS.
        deliveryCode: { not: null },
        deliveryCodeVerifiedAt: null,
        deliveryCodeWaivedAt: null,
      },
      data: {
        deliveryCodeWaivedAt: waivedAt,
        // `?? null` porque a coluna aceita, mas a rota sempre tem gente do
        // outro lado: ela passa por JWT e por `delivery.code.waive`. O nulo
        // alcanca so quem chamar este metodo de dentro do servidor.
        deliveryCodeWaivedBy: actorId ?? null,
        deliveryCodeWaiveReason: reason,
        version: { increment: 1 },
      },
    });
    if (liberada.count === 0) {
      /*
       * UMA MENSAGEM PARA TRES CAMINHOS, e de proposito: ja liberada, ja
       * conferida, ou nunca exigiu. Do ponto de vista de quem clicou o
       * resultado e o mesmo — nao ha nada para liberar — e detalhar qual dos
       * tres e contaria, para quem so tem o id da entrega, se aquela corrida
       * tinha codigo e se ele ja foi acertado.
       */
      throw new ConflictException({
        code: 'DELIVERY_CODE_NOT_PENDING',
        message:
          'Esta entrega não tem código pendente: ela já foi liberada, o entregador já acertou o código, ou ela nunca exigiu um. Recarregue a Central de Rotas.',
      });
    }

    await this.audit.create({
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.code_waived',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      metadata: {
        // QUEM, QUANDO e POR QUE. `userId` e a hora da linha da trilha
        // respondem os dois primeiros; o motivo escrito e o unico que so uma
        // pessoa sabe. O NUMERO DO CODIGO NAO ENTRA AQUI — a trilha e lida por
        // mais gente do que a porta, e um codigo gravado nela sobrevive a
        // entrega que ele deveria provar.
        reason,
        previousStatus: delivery.status,
        courierId: delivery.courierId,
        codeReason: delivery.deliveryCodeReason,
        attemptsUsed: delivery.deliveryCodeAttempts,
      },
    });
    this.announce(tenantId, branchId, deliveryId, 'code_waived');
    return {
      ok: true as const,
      deliveryId,
      waivedAt: waivedAt.toISOString(),
      reason,
    };
  }

  /**
   * TIRAR O ENTREGADOR — rota irma do cancelamento.
   *
   * Nao da para reaproveitar `assign` com nulo: `AssignDeliveryDto.courierId` e
   * `@IsNotEmpty`. E sem esta porta, "entregador furou o turno" e "moto quebrou
   * no meio da rota" nao tinham gesto nenhum: a entrega ficava presa naquele
   * nome ate ser baixada.
   *
   * VOLTA PARA `PENDING`, E NAO PARA `ASSIGNED`. Uma entrega ASSIGNED com
   * `courierId` nulo desaparece da unica lista que o operador olha (a de
   * pendentes) e continua aceitando despacho — a Central mandaria para a rua
   * uma entrega que ninguem esta levando. `PENDING` e a verdade: ela esta
   * esperando alguem.
   *
   * A GEOMETRIA JA CALCULADA FICA. Origem e destino nao mudaram; recalcular
   * rota a cada troca de entregador so gastaria cota do roteirizador para
   * chegar ao mesmo desenho.
   *
   * O RELATO DO ENTREGADOR ANTERIOR NAO FICA (18/09/2026). Geometria descreve
   * a RUA; `arrivedAt`, `courierReportedDeliveredAt`, `courierReportedReturnAt`,
   * `returnDueAt` e o ponto da chegada descrevem UMA PESSOA que nao esta mais
   * nesta entrega. Deixa-los era o bug: o motoboy relata "Entreguei" por
   * engano, o operador o tira e redespacha para outro, e o painel mostra
   * "Entregue pelo motoboy · confirmar" numa entrega que acabou de sair — ao
   * lado do botao que registra dinheiro — enquanto no portal do segundo a
   * parada nasce relatada, sem botao nenhum para tocar.
   */
  async unassign(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    actorId?: string,
    /** Por que tirou (troca de quem leva um pedido que ja saiu). Opcional. */
    rawReason?: string,
  ) {
    const reason = rawReason?.trim() || null;
    const delivery = await this.find(tenantId, branchId, deliveryId);
    /*
     * A ENTREGA RELATADA E A QUE MAIS PRECISA DESTA SAIDA.
     *
     * O roteiro descrito logo acima — "o motoboy relata Entreguei por engano,
     * o operador o tira e redespacha para outro" — deixou de caber na lista
     * branca no dia em que o toque virou a entrega: aquela entrega nao esta
     * mais em DISPATCHED, esta em DELIVERED sem acerto. Se o guard continuasse
     * so com os dois status antigos, ele recusaria com 400 exatamente o caso
     * que ele foi escrito para atender, e a entrega ficaria presa naquele
     * nome: sem tirar, sem redespachar, e com duas unicas saidas erradas —
     * baixar dinheiro que nunca entrou, ou cancelar um pedido que existe.
     *
     * `settledAt` nulo e a linha que nao se cruza. Dinheiro que entrou nao
     * volta para a fila.
     */
    const relatadaSemAcerto =
      delivery.status === 'DELIVERED' && !delivery.settledAt;
    if (
      delivery.status !== 'ASSIGNED' &&
      delivery.status !== 'DISPATCHED' &&
      !relatadaSemAcerto
    ) {
      throw new BadRequestException(
        delivery.status === 'DELIVERED'
          ? 'Esta entrega já foi baixada: o dinheiro entrou e ela não volta para a fila'
          : 'Só dá para tirar o entregador de uma entrega atribuída, despachada ou marcada como entregue sem acerto',
      );
    }

    /*
     * O TOQUE DESFEITO LEVA JUNTO O QUE ELE CONCLUIU (V3, R1).
     *
     * Desde a V3 o "Entreguei" conclui pedido, itens e comanda e baixa o
     * estoque no mesmo commit. Devolver so a entrega para a fila deixaria o
     * pedido ENTREGUE com a parada de novo esperando entregador — e o passe,
     * que recusa pedido com corrida viva, sem nada a concluir. Entao, quando a
     * entrega esta relatada sem acerto, a retirada reverte, na MESMA transacao,
     * so o que aquele fato concluiu; o estoque baixado fica
     * (`DeliveryPhysicalCompletion.retractWithin`).
     *
     * A DECISAO E TOMADA SOB A TRAVA, NUNCA NA LEITURA DE CIMA (27/09/2026).
     * A leitura de cima so serve para o 400 rapido. Ela nao decide se ha fato
     * a desfazer: com o "Entreguei" do motoboy ainda sem commit (ou segurando a
     * trava que esta retirada vai esperar), ela ve DISPATCHED — e a versao
     * anterior, que so travava e so retratava quando ESTA leitura ja via
     * DELIVERED, seguia sem trava ate um CAS que aceitava DELIVERED sem acerto
     * de qualquer jeito. O toque commitava, o CAS casava a linha recem
     * entregue, a parada voltava para a fila com `deliveredAt` apagado e o
     * pedido, os itens, a comanda e o estoque ficavam ENTREGUES e baixados,
     * sem `delivery.physical_fact.retracted` — um estado que nada mais
     * conserta. Agora TODA retirada trava conta -> entrega (a hierarquia do
     * toque, da baixa e do pagamento; o toque tambem trava a conta primeiro,
     * entao os dois se enfileiram na conta), rele sob a trava — a conta
     * inclusive, como o toque e a recuperacao fazem, com o mesmo
     * `DELIVERY_BILL_CHANGED` — e so entao escolhe entre a retirada simples e
     * a retratacao. O CAS repete EXATAMENTE o estado escolhido.
     */
    const retractActor = actorId
      ? userDomainActor({ sub: actorId, tenantId, branchId })
      : systemDomainActor(tenantId, branchId, 'delivery-unassign');

    const outcome = await this.prisma.$transaction(async (tx) => {
      const billRef = delivery.orderId
        ? await tx.bill.findFirst({
            where: { tenantId, branchId, orderId: delivery.orderId },
            select: { id: true },
          })
        : null;
      const billId = billRef?.id ?? null;
      if (
        billId &&
        !(await lockBillForUpdate(tx, tenantId, branchId, billId))
      ) {
        throw new NotFoundException('Conta não encontrada');
      }
      if (!(await lockDeliveryForUpdate(tx, tenantId, branchId, deliveryId)))
        throw new NotFoundException('Entrega não encontrada');
      const current = await tx.deliveryOrder.findFirst({
        where: { id: deliveryId, tenantId, branchId },
        select: {
          status: true,
          settledAt: true,
          deliveredAt: true,
          orderId: true,
          courierId: true,
          attemptEndedAt: true,
          order: { select: { bill: { select: { id: true } } } },
        },
      });
      if (!current) throw new NotFoundException('Entrega não encontrada');
      /*
       * A TENTATIVA QUE A LOJA ENCERROU (Entregas V3 4.5, §2.3): a comida esta
       * VOLTANDO com o motoboy. Tirar o entregador aqui devolveria a parada a
       * fila com a mercadoria ainda na moto — e com o carimbo da tentativa
       * encerrada numa parada que ninguem esta levando. A volta e recebida no
       * Recolher (`GOODS_RETURN`), que devolve a parada a fila sozinho.
       */
      if (
        current.status === 'DISPATCHED' &&
        (current.attemptEndedAt ?? null) !== null
      ) {
        throw new ConflictException({
          code: 'DELIVERY_ATTEMPT_ENDED',
          message:
            'A loja encerrou esta tentativa e a mercadoria está voltando com o entregador. Receba a volta no Recolher: a parada volta sozinha para a fila.',
        });
      }
      // A trava foi tirada na conta que o pedido tinha na leitura. Se ela
      // trocou no meio, a trava protege a conta ERRADA: 409, e o operador tenta
      // de novo com a leitura nova.
      if ((current.order?.bill?.id ?? null) !== billId) {
        throw new ConflictException({
          code: 'DELIVERY_BILL_CHANGED',
          message:
            'A conta da entrega mudou enquanto o entregador era retirado. Recarregue a Central de Rotas.',
        });
      }
      const decision = unassignDecision(current);
      if (!decision) {
        // Baixada, cancelada ou ja de volta a fila entre a leitura e a trava.
        throw new ConflictException(
          'Esta entrega mudou de estado enquanto o entregador era retirado. Recarregue a Central de Rotas.',
        );
      }
      const retraction =
        decision.kind === 'RETRACT'
          ? await this.physical.retractWithin(tx, {
              tenantId,
              branchId,
              deliveryId,
              orderId: current.orderId,
              physicalDeliveredAt: decision.physicalDeliveredAt,
              actor: retractActor,
              reason: 'UNASSIGN',
            })
          : null;
      const released = await tx.deliveryOrder.updateMany({
        where: {
          id: deliveryId,
          tenantId,
          branchId,
          // O CAS E O ESTADO DECIDIDO, e nao uma lista de estados aceitaveis.
          // A linha esta travada desde a releitura, entao ele casa sempre; se
          // um dia nao casar, a retirada perde (409) em vez de devolver para a
          // fila um estado que ninguem decidiu. No ramo da retratacao,
          // `settledAt: null` continua sendo o que impede uma entrega baixada
          // de voltar para PENDING e reabrir o recebimento em dobro, e a hora
          // fisica amarra o CAS ao MESMO fato que acabou de ser desfeito.
          ...(decision.kind === 'RETRACT'
            ? {
                status: 'DELIVERED' as const,
                settledAt: null,
                deliveredAt: decision.physicalDeliveredAt,
              }
            : { status: decision.status }),
        },
        data: {
          status: 'PENDING',
          courierId: null,
          assignedAt: null,
          dispatchedAt: null,
          routeSeq: null,
          // A CORRIDA SAI COM O ENTREGADOR (26/09/2026). A parada retirada
          // deixa a `DeliveryRun` daquela saida: mante-la apontando para a
          // corrida faria o recolhimento cobrar do motoboy uma parada que
          // voltou para a fila e saira com outra pessoa. Chave estrangeira
          // crua, e nao `run: { disconnect }`, porque este `data` e a forma
          // "unchecked" do `updateMany` (as outras chaves ja sao escalares).
          runId: null,
          // O que o entregador anterior relatou sai com ele.
          ...COURIER_REPORT_RESET,
          // E A PERNA SAI COM A PARADA. Desde que as pernas sao encadeadas, o
          // `routeGeometry` desta linha e o trecho que vinha da parada
          // ANTERIOR daquele entregador; deixa-lo aqui faria a entrega voltar
          // para a fila carregando um caminho que nao e dela, e o ETA
          // cumulativo de uma corrida que ela nao integra mais.
          ...ROUTE_LEG_RESET,
          version: { increment: 1 },
        },
      });
      if (released.count !== 1) {
        throw new ConflictException(
          'Esta entrega mudou de estado enquanto o entregador era retirado. Recarregue a Central de Rotas.',
        );
      }
      // O entregador liberado e o que estava na entrega SOB A TRAVA, e nao o
      // da leitura de cima: foi dele que a parada saiu.
      const courierReleased = current.courierId
        ? await releaseCourierIfIdle(
            tx,
            tenantId,
            branchId,
            current.courierId,
            deliveryId,
          )
        : false;
      return {
        courierReleased,
        retraction,
        previousStatus: current.status,
        courierId: current.courierId,
      };
    });

    /*
     * A CADEIA E REFEITA PARA QUEM FICOU. Tirar uma parada renumera a fila do
     * entregador; sem esta chamada, `routeSeq` continuaria com um vao no meio e
     * o proximo despacho encadearia as pernas na ordem antiga. Quem ja esta na
     * rua nao e tocado — essa e a regra de `optimizeCourierRoute`, e ela e o
     * que torna seguro re-otimizar aqui.
     *
     * DEPOIS DO COMMIT, e nao dentro dele: a entrega precisa ja estar fora da
     * lista do entregador quando a otimizacao ler o banco.
     *
     * E DEPOIS DA AUDITORIA, com a falha VIRANDO AVISO (19/09/2026). A ordem
     * antiga colocava a re-otimizacao na frente do `audit.create`, e ela pode
     * lancar por motivo que nao e desta operacao — `optimizeCourierRoute`
     * comeca exigindo coordenada na filial e responde 400 sem ela. O retirar ja
     * tinha COMMITADO: a excecao so apagava o registro de auditoria, matava o
     * aviso de tempo real e devolvia erro ao operador por um fato que
     * aconteceu. Ele recarregava, via a entrega ja na fila, e nao tinha como
     * saber se o clique valeu.
     *
     * A fila com um vao em `routeSeq` nao e um estado perdido: `dispatch`
     * reotimiza como primeira coisa que faz, e `assign` tambem. O que NAO se
     * recupera e o registro de quem tirou o entregador — por isso ele vem
     * primeiro.
     */
    await this.audit.create({
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.unassigned',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      metadata: {
        previousStatus: outcome.previousStatus,
        courierId: outcome.courierId,
        courierReleased: outcome.courierReleased,
        reason,
        // O que a retirada reverteu do fato fisico (V3, R1). So ids.
        retractedTicketIds:
          outcome.retraction?.revertedTickets.map((ticket) => ticket.id) ?? [],
        retractedItemIds: outcome.retraction?.revertedItemIds ?? [],
        keptConsumedItemIds: outcome.retraction?.keptConsumedItemIds ?? [],
      },
    });
    this.announce(tenantId, branchId, deliveryId, 'unassign');
    this.physical.announceRetraction(outcome.retraction);
    // A parada saiu da corrida na rua: a volta pode ter mudado de origem
    // (Entregas V3 5.3). Derivada depois do commit, nunca prende o retirar.
    if (delivery.runId && delivery.status !== 'ASSIGNED') {
      this.scheduleRunReturnLeg(tenantId, branchId, delivery.runId);
    }
    const releasedCourierId = outcome.courierId;
    if (releasedCourierId) {
      try {
        await this.optimizeCourierRoute(tenantId, branchId, releasedCourierId);
      } catch (error) {
        const detalhe = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Fila do entregador ${releasedCourierId} nao reotimizada apos o retirar de ${deliveryId} (${detalhe})`,
        );
      }
    }
    return {
      ok: true as const,
      deliveryId,
      status: 'PENDING' as const,
      courierReleased: outcome.courierReleased,
    };
  }

  /**
   * PROPAGACAO: o pedido interno foi cancelado, a corrida cai junto — NA MESMA
   * TRANSACAO de quem cancelou (C3(c) do plano do link publico).
   *
   * Recebe o `tx` do chamador de proposito: um cancelamento de pedido que
   * commita e SO DEPOIS derruba a corrida deixa uma janela em que a comida esta
   * cancelada e o entregador ainda esta a caminho do cliente. Se a transacao do
   * pedido reverter, este cancelamento reverte junto.
   *
   * Devolve `null` quando nao ha o que cancelar (pedido sem corrida, ou corrida
   * ja cancelada) e LANCA quando a corrida ja foi baixada — porque ai o
   * cancelamento do pedido esta mexendo com dinheiro recebido e mercadoria
   * entregue, e isso precisa parar a transacao inteira, nao virar aviso.
   *
   * A BUSCA E POR `orderId` porque quem propaga e o cancelamento do PEDIDO, e
   * ele nao conhece o id da corrida.
   *
   * `cancelledById` aceita `null` porque nem todo cancelamento tem humano: a
   * propagacao vinda do canal do parceiro nao tem operador da casa. O motivo,
   * esse, e sempre obrigatorio — e ele que explica a corrida que sumiu.
   *
   * O aviso de tempo real NAO sai daqui: ele tem de sair depois do commit do
   * chamador. Use `announceDeliveryUpdated` logo apos commitar.
   *
   * A IMPLEMENTACAO MORA EM `cancel-delivery-within.ts`, como funcao. Quem
   * cancela pedido e `OrdersService`; quem cancela pedido de canal e
   * `IntegrationSyncService`. Nenhum dos dois pode injetar este servico:
   * `DeliveryModule` ja importa `OrdersModule`, e a seta de volta fecharia um
   * ciclo. Como a operacao e pura em relacao ao servico — so mexe no `tx` do
   * chamador —, a funcao atende os tres sem `forwardRef` e sem uma segunda
   * implementacao, que e o que o §8.2/K4 proibe.
   */
  cancelDeliveryWithin(
    tx: Prisma.TransactionClient,
    scope: CancelDeliveryScope,
    motivo: CancelDeliveryReason,
  ): Promise<CancelDeliveryOutcome | null> {
    return cancelDeliveryWithin(tx, scope, motivo);
  }

  /**
   * O aviso da Central para quem cancelou dentro da PROPRIA transacao (a
   * propagacao acima). Publico porque o commit e de quem chamou: so ele sabe
   * quando o fato passou a existir para os outros tablets.
   */
  announceDeliveryUpdated(
    tenantId: string,
    branchId: string,
    deliveryId: string,
  ) {
    this.announce(tenantId, branchId, deliveryId, 'cancel');
  }

  /** Otimiza (e PERSISTE) a rota do entregador: sequência + distância + ETA. */
  async optimizeCourierRoute(
    tenantId: string,
    branchId: string,
    courierId: string,
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const origin = { lat: branch.latitude, lng: branch.longitude };

    const stops = await this.prisma.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        courierId,
        status: { in: ['ASSIGNED', 'DISPATCHED'] },
      },
      select: {
        id: true,
        latitude: true,
        longitude: true,
        status: true,
        routeSeq: true,
      },
    });
    if (stops.length === 0)
      return {
        courierId,
        order: [],
        legs: [],
        totalMeters: 0,
        totalMinutes: 0,
        rewrittenStopIds: [] as string[],
      };

    /*
     * QUEM JA SAIU NAO E REORDENADO. NUNCA.
     *
     * Esta consulta sempre leu ASSIGNED e DISPATCHED juntas e reescrevia
     * `routeSeq` de TODAS, da primeira a ultima. Hoje isso passa despercebido
     * porque cada entrega carrega a propria geometria loja->casa: trocar o
     * numero dela nao muda o caminho de ninguem.
     *
     * Deixa de passar no minuto em que as pernas forem ENCADEADAS (parada
     * anterior -> esta parada). Ali o `routeSeq` deixa de ser rotulo e vira a
     * cadeia: atribuir uma entrega nova a um motoboy que JA ESTA NA RUA
     * renumeraria as paradas dele e a rota mudaria DEBAIXO DA MOTO — ele
     * seguindo para um endereco enquanto o servidor passa a achar que ele vai
     * para outro, com o cliente esperando no primeiro.
     *
     * Entao a regra entra ANTES da causa: o despachado guarda o lugar que ja
     * tinha, na ordem que ja tinha, e so a FILA e reordenada, depois dele. A
     * ordem de desempate e a mesma de `buildCourierRunView`
     * (`courier-run.ts`): `routeSeq` manda, sem sequencia vai para o fim, e o
     * id desempata — duas verdades diferentes sobre "qual e a proxima parada"
     * seriam o mesmo defeito por outro caminho.
     *
     * Essa regra, a fila saindo da LOJA e a numeracao depois do maior
     * `routeSeq` de quem ja saiu moram em `planQueueOrder`, puro, desde o 5.2 —
     * o despacho planeja com ela SEM gravar e so grava a fila na transacao da
     * saida, depois de roteirizar.
     *
     * PLANEJAMENTO GRAVA EM COLUNA DE PLANEJAMENTO: nunca `distanceMeters`
     * (a distancia COBRADA, congelada na criacao) nem `etaMinutes` (a medicao
     * do despacho). Ver `delivery-charged-distance.spec.ts`.
     *
     * FORMA DE CALLBACK, E NAO DE ARRAY — e isto e o conserto de "nao consigo
     * atribuir nenhuma entrega". `$transaction([...])` (lote) e INCOMPATIVEL
     * com a transacao ambiente que a camada de idempotencia abre em volta de
     * toda mutacao HTTP: o proxy do `PrismaService` lanca
     * `IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK`, o `assign` estourava
     * com 500 e a entrega VOLTAVA a pendente. A forma de callback funciona nos
     * DOIS mundos: com ambiente reusa o `tx`, sem ambiente abre um proprio.
     *
     * A ESCRITA E UM CAS, COM ESCOPO LITERAL E VERSAO (Entregas V3, 5.1): ver
     * `persistQueueOrder`.
     */
    const plano = planQueueOrder(origin, stops);
    const rewrittenStopIds =
      plano.writes.length === 0
        ? []
        : await this.prisma.$transaction((tx) =>
            persistQueueOrder(
              tx,
              { tenantId, branchId, courierId },
              plano.writes,
            ),
          );

    return {
      courierId,
      // A corrida INTEIRA na ordem que o motoboy vai cumprir: quem ja esta na
      // rua primeiro, e a fila otimizada atras. Devolver so a fila faria a
      // tela achar que a corrida encolheu.
      order: plano.order,
      legs: plano.route.legs,
      totalMeters: plano.route.totalMeters,
      totalMinutes: plano.route.totalMinutes,
      // As linhas que esta escrita reescreveu (e cuja `version` subiu): quem
      // devolve a versao de uma delas ao painel soma a escrita daqui.
      rewrittenStopIds,
    };
  }

  // -------- Localização real da filial (origem das entregas) --------

  async location(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: {
        name: true,
        latitude: true,
        longitude: true,
        addressLabel: true,
        deliveryConfig: true,
      },
    });
    return {
      name: branch?.name ?? null,
      lat: branch?.latitude ?? null,
      lng: branch?.longitude ?? null,
      addressLabel: branch?.addressLabel ?? null,
      // Onde a loja fica, até onde ela entrega e com que token desenhar o mapa
      // são a MESMA pergunta para quem vai montar um minimapa de endereço.
      // Separá-las custaria três chamadas para abrir um modal.
      deliveryConfig: normalizeConfig(branch?.deliveryConfig),
      mapboxToken: this.routing.publicMapboxToken,
    };
  }

  /** Geocodifica o endereço REAL e grava como origem das rotas desta filial. */
  async setLocation(
    tenantId: string,
    branchId: string,
    address: string,
    point?: { lat: number; lng: number } | null,
  ) {
    if (point && !validAddressCoordinate(point.lat, point.lng)) {
      throw new BadRequestException('Coordenada da loja inválida.');
    }
    /*
     * A LOJA MARCANDO O PROPRIO PONTO NAO E RECORTADA, de proposito: aqui o
     * dono pode estar MUDANDO de cidade, e prender a busca na cidade antiga
     * impediria a mudanca. O recorte vale para o endereco do CLIENTE.
     */
    const geo = await this.geocoding
      .geocode(address)
      .catch((error: unknown) => {
        if (!point) throw error;
        this.logger.warn(
          'Geocoder indisponível ao salvar ponto confirmado da loja.',
        );
        return null;
      });
    const location = point ?? geo;
    if (!location) {
      throw new BadRequestException(
        'Endereço não encontrado. Tente ser mais específico (rua, número, cidade).',
      );
    }
    const atual = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { deliveryConfig: true },
    });
    /*
     * E AQUI A CIDADE ATENDIDA NASCE, sem o dono ter de digitar nada: marcar o
     * ponto da loja ja diz em que municipio ela esta, e e esse municipio que a
     * busca de endereco do cliente passa a exigir. Ele continua podendo
     * corrigir e acrescentar cidades vizinhas em Configuracoes > Entrega — o
     * que nao existe mais e a loja sem area nenhuma depois de ter endereco.
     *
     * Provedor que nao devolveu cidade nao apaga a area que ja existia: um
     * silencio do geocodificador nao pode desfazer uma regra que o dono ja
     * tinha.
     */
    const config = normalizeConfig(atual?.deliveryConfig);
    const serviceArea = serviceAreaFromPlace(
      geo ?? { city: null, state: null },
      config.serviceArea,
    );
    await this.prisma.branch.update({
      where: { id: branchId },
      data: {
        latitude: location.lat,
        longitude: location.lng,
        addressLabel: address.trim(),
        /*
         * O OBJETO VAI POR EXTENSO, e nao por espalhamento com `as`.
         *
         * `Prisma.InputJsonValue` e uma uniao que inclui `string`, e uma
         * INTERFACE do TypeScript nao casa estruturalmente com ela (interface
         * nao ganha indice implicito). Forcar com `as` compilava no incremental
         * e reprovava no build limpo do portao — que foi o que aconteceu aqui.
         *
         * Escrever campo a campo custa quatro linhas e diz, sem interpretacao,
         * exatamente o que e gravado nesta coluna JSON.
         */
        deliveryConfig: {
          maxKm: config.maxKm,
          zones: config.zones.map((z) => ({
            maxKm: z.maxKm,
            feeCents: z.feeCents,
          })),
          serviceArea: {
            cities: serviceArea.cities.map((c) => ({
              name: c.name,
              state: c.state,
            })),
          },
        },
      },
    });
    return {
      lat: location.lat,
      lng: location.lng,
      addressLabel: address.trim(),
      serviceArea,
    };
  }

  // -------- Criar pedido de entrega (a partir de "Pedidos") --------

  async create(
    user: JwtPayload,
    input: {
      customerName: string;
      phone?: string;
      address: string;
      lat?: number;
      lng?: number;
      outOfRangeReason?: string;
      /** Observacao livre da entrega. Ver `deliveryFulfillmentNote`. */
      note?: string;
      brandId?: string;
      /** Como o cliente vai pagar na porta (escolhido no painel). */
      paymentIntent?: PanelPaymentIntentInput;
      /** Desconto e acrescimo do painel (ver `order-adjustments.ts`). */
      panelAdjustments?: DirectOrderInput['panelAdjustments'];
      /**
       * TAXA TROCADA NO PAINEL: a taxa cobrada no lugar da cotacao, com
       * motivo. `authorize` roda DENTRO da transacao do pedido (comprovante do
       * gerente, ou a permissao de quem lanca).
       */
      feeOverride?: {
        cents: number;
        reason: string | null;
        note: string | null;
        authorize: (
          tx: Prisma.TransactionClient,
          cents: number,
          orderId: string,
        ) => Promise<Approver>;
      };
      items: Array<{
        productId: string;
        qty: number;
        /** Complementos da linha; o preco sai do banco em `resolveModifiers`. */
        modifiers?: Array<{ modifierId: string; quantity?: number }>;
        /** Observacao do item; vai para `OrderItem.notes`. */
        notes?: string;
      }>;
    },
  ) {
    const tenantId = user.tenantId;
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuário sem filial ativa.');
    if (
      !Array.isArray(input.items) ||
      input.items.length === 0 ||
      input.items.length > 50
    ) {
      throw new BadRequestException('A entrega deve ter entre 1 e 50 itens.');
    }
    for (const line of input.items) {
      if (
        !line.productId ||
        !Number.isInteger(line.qty) ||
        line.qty < 1 ||
        line.qty > 100
      ) {
        throw new BadRequestException(
          'Produto ou quantidade inválida na entrega.',
        );
      }
      // Mesma forma que o DTO cobra na porta (teto por linha; opcao e
      // quantidade conferidas em `resolveModifiers`): o unico chamador hoje e o
      // controlador, e um segundo nao pode entrar com lista sem teto.
      if (line.modifiers !== undefined) {
        if (!Array.isArray(line.modifiers) || line.modifiers.length > 30) {
          throw new BadRequestException(
            'Complementos inválidos na linha da entrega.',
          );
        }
        for (const modifier of line.modifiers) {
          if (
            !modifier.modifierId ||
            (modifier.quantity !== undefined &&
              (!Number.isInteger(modifier.quantity) ||
                modifier.quantity < 1 ||
                modifier.quantity > 10))
          ) {
            throw new BadRequestException(
              'Complementos inválidos na linha da entrega.',
            );
          }
        }
      }
      // Mesmo argumento dos complementos: o teto da porta vale para quem
      // chamar este metodo sem passar pelo DTO.
      if (
        line.notes !== undefined &&
        (typeof line.notes !== 'string' ||
          line.notes.trim().length > ITEM_NOTE_MAX_LENGTH)
      ) {
        throw new BadRequestException(
          `Observação do item com mais de ${ITEM_NOTE_MAX_LENGTH} caracteres.`,
        );
      }
    }
    if (
      input.note !== undefined &&
      (typeof input.note !== 'string' ||
        input.note.trim().length > DELIVERY_NOTE_MAX_LENGTH)
    ) {
      throw new BadRequestException(
        `Observação da entrega com mais de ${DELIVERY_NOTE_MAX_LENGTH} caracteres.`,
      );
    }

    // Taxa de entrega pela ZONA (distância real da loja até o endereço).
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: {
        latitude: true,
        longitude: true,
        deliveryConfig: true,
        // O preparo maximo declarado pela filial e o primeiro termo da promessa
        // (ver `delivery-promise.ts`). E o MESMO numero que a loja publica no
        // link: dois numeros de preparo para a mesma cozinha seriam duas
        // promessas para a mesma comida.
        settings: { select: { publicStorePrepMinutesMax: true } },
      },
    });

    // Ponto confirmado na tela vence o geocoding: o que o operador viu no mapa
    // é o que a entrega guarda. Só quando ele não existe é que voltamos a
    // adivinhar a partir do texto.
    if (
      (input.lat != null || input.lng != null) &&
      (input.lat == null ||
        input.lng == null ||
        !validAddressCoordinate(input.lat, input.lng))
    ) {
      throw new BadRequestException(
        'Informe latitude e longitude válidas para o ponto confirmado.',
      );
    }
    const confirmed =
      input.lat != null && input.lng != null
        ? {
            lat: input.lat,
            lng: input.lng,
            label: input.address,
          }
        : null;
    const geo =
      confirmed ?? (await this.resolveAddressPoint(input.address, branch));
    if (!geo) {
      throw new BadRequestException(
        'Endereço de entrega não encontrado. Revise rua/número/cidade, ou marque o ponto no mapa.',
      );
    }

    const cfg = normalizeConfig(branch?.deliveryConfig);
    let deliveryFeeCents: number | null = null;
    let distanceMeters: number | null = null;
    /** Minutos de rota medidos — `null` quando nao houve medicao nenhuma. */
    let routeEtaMinutes: number | null = null;
    if (branch?.latitude != null && branch?.longitude != null) {
      /*
       * A MESMA MEDICAO QUE O CLIENTE VIU NO LINK — e a mesma que a cotacao
       * deste modal acabou de mostrar ao operador.
       *
       * Antes eram duas contas: rua no link, linha reta aqui. Alem do preco
       * divergente, este numero e o que fica GRAVADO em `distanceMeters` — a
       * prova do que foi cobrado. Congelar aqui uma linha reta seria congelar
       * o numero errado para sempre, em toda entrega de balcao.
       */
      const measured = await this.measureToPoint(
        { lat: branch.latitude, lng: branch.longitude },
        { lat: geo.lat, lng: geo.lng },
      );
      distanceMeters = measured.distanceMeters;
      routeEtaMinutes = measured.etaMinutes;
      const q = feeForDistance(distanceMeters / 1000, cfg);
      if (q.outOfRange && !input.outOfRangeReason) {
        throw new BadRequestException(
          `Endereço a ${q.distanceKm} km — fora do raio de entrega (${cfg.maxKm} km). ` +
            'Confirme o endereço na busca ou libere a entrega informando o motivo.',
        );
      }
      // Fora do raio liberado: cobra a faixa mais distante. Cobrar zero seria a
      // loja pagar a exceção que ela mesma abriu, e ninguém notaria até o
      // fechamento do mês.
      deliveryFeeCents = q.feeCents;
    } else {
      /*
       * A LOJA SEM COORDENADA COBRAVA ZERO, EM SILÊNCIO.
       *
       * Todo o bloco acima depende de `branch.latitude/longitude`. Sem eles não
       * há de onde medir, então distância e taxa ficavam `null`, e a entrega
       * era criada com `extraFeeCents: 0` sem uma linha de aviso em lugar
       * nenhum. Uma filial que nunca marcou o próprio ponto no mapa entrega de
       * graça o dia inteiro e só descobre no fechamento do mês.
       *
       * É exatamente o defeito que o comentário logo acima já nomeia para o
       * caso "fora do raio" — "cobrar zero seria a loja pagar a exceção que ela
       * mesma abriu, e ninguém notaria" —, só que aqui não há exceção nenhuma:
       * há configuração faltando.
       *
       * NÃO recuso a entrega de propósito. Recusar pararia de vender numa loja
       * que hoje opera assim, e essa decisão é do dono, não minha — ela está
       * registrada como frente no plano de entregas. O que muda agora é que
       * para de ser silencioso: o evento nomeia a filial e o motivo, e a
       * observabilidade pode alarmar em cima dele.
       */
      this.logger.error(
        JSON.stringify({
          event: 'delivery_fee_skipped_branch_without_coordinates',
          branchRef: branchId,
          consequencia: 'entrega criada com taxa zero e sem distancia',
          acao: 'marcar o ponto da filial em Configuracoes > Entrega',
        }),
      );
    }

    /*
     * A PROMESSA NASCE COM A ENTREGA, e nao no despacho.
     *
     * Ate aqui `promisedDeadlineAt` tinha coluna, indice e dois leitores
     * (`impact-metrics` e `impact-aggregation`) — e nenhum escritor. Sem ela, a
     * pontualidade e medida como `deliveredAt > dispatchedAt + etaMinutes`: o
     * relogio so comeca quando a moto sai, e o tempo da cozinha desaparece da
     * conta. Congelar aqui e o que faz "atrasado" significar atrasado para o
     * CLIENTE, que e quem esperou.
     *
     * `promisedAt` fica de fora de proposito: naquela coluna, `null` significa
     * "pedido imediato" e um valor significa hora AGENDADA (e o que o canal do
     * parceiro grava). Repetir `placedAt` ali nao acrescenta informacao e
     * destruiria a unica forma de distinguir o pedido de agora do pedido de
     * amanha as 20h. A explicacao inteira esta em `delivery-promise.ts`.
     */
    const promise = computeDeliveryPromise({
      baseInstant: new Date(),
      prepMinutesMax:
        branch?.settings?.publicStorePrepMinutesMax ?? DEFAULT_PREP_MINUTES_MAX,
      routeEtaMinutes,
    });

    /*
     * A TAXA TROCADA NO PAINEL (10/11/2026). A cotacao fica guardada em
     * `quotedFeeCents`; a conta, o motoboy e a comanda usam a taxa nova. Igual
     * a cotacao nao e troca: segue sem motivo e sem gerente.
     */
    const quotedFeeCents = deliveryFeeCents;
    const feeOverride =
      input.feeOverride && input.feeOverride.cents !== quotedFeeCents
        ? input.feeOverride
        : null;
    if (feeOverride) {
      if (
        !Number.isInteger(feeOverride.cents) ||
        feeOverride.cents < 0 ||
        feeOverride.cents > DELIVERY_FEE_OVERRIDE_MAX_CENTS
      ) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'DELIVERY_FEE_INVALID',
          message: 'Taxa de entrega inválida.',
        });
      }
      deliveryFeeCents = feeOverride.cents;
    }
    const feeReason = feeOverride
      ? normalizeAdjustmentReason(feeOverride.reason, feeOverride.note)
      : null;

    const { extension } = await this.directOrders.create(
      user,
      {
        channel: OrderChannel.DELIVERY,
        ...(input.brandId ? { brandId: input.brandId } : {}),
        customerName: input.customerName,
        customerPhone: input.phone,
        customerAddress: { label: geo.label, lat: geo.lat, lng: geo.lng },
        // O motivo da exceção viaja COM o pedido, não só no log de auditoria:
        // quem monta, quem despacha e quem confere o fechamento leem a mesma
        // frase, sem precisar cruzar duas telas para entender a taxa. A
        // observação livre do operador vem depois dele, e o endereço continua
        // primeiro (a ordem é contrato: ver `deliveryFulfillmentNote`).
        fulfillmentNote: deliveryFulfillmentNote({
          addressLabel: geo.label,
          outOfRangeReason: input.outOfRangeReason,
          note: input.note,
        }),
        extraFeeCents: deliveryFeeCents ?? 0,
        // O troco e conferido contra o total COM a taxa, dentro da transacao.
        ...(input.paymentIntent ? { paymentIntent: input.paymentIntent } : {}),
        ...(input.panelAdjustments
          ? { panelAdjustments: input.panelAdjustments }
          : {}),
        items: input.items.map((item) => ({
          productId: item.productId,
          quantity: item.qty,
          // Omitir a lista e diferente de mandar lista vazia: `resolveModifiers`
          // recebe exatamente o que o operador escolheu. Quantidade ausente e
          // UMA unidade, como na venda de balcao.
          ...(item.modifiers
            ? {
                modifiers: item.modifiers.map((modifier) => ({
                  modifierId: modifier.modifierId,
                  quantity: modifier.quantity ?? 1,
                })),
              }
            : {}),
          // O recado do item segue para `OrderItem.notes`, como no balcao.
          ...(item.notes?.trim() ? { notes: item.notes.trim() } : {}),
        })),
      },
      async (tx, order) => {
        const feeApprover = feeOverride
          ? await feeOverride.authorize(tx, feeOverride.cents, order.orderId)
          : null;
        if (feeOverride) {
          // A trilha da taxa trocada (revisao do #527): a cotada, a cobrada,
          // o motivo e quem aprovou.
          // Pela REDACAO da trilha: `note` redigida, quem aprovou so por id.
          await this.audit.createWithin(tx, {
            tenantId,
            branchId,
            userId: effectiveActorId(user),
            action: 'order.delivery_fee_overridden',
            entity: 'Order',
            entityId: order.orderId,
            metadata: {
              quotedFeeCents,
              chargedFeeCents: feeOverride.cents,
              reason: feeReason?.reason ?? null,
              note: feeReason?.note ?? null,
              approvedById: feeApprover?.id ?? null,
            },
          });
        }
        return tx.deliveryOrder.create({
          data: {
            tenantId,
            branchId,
            orderId: order.orderId,
            code: order.code,
            customerName: input.customerName.trim(),
            phone: input.phone?.trim() || null,
            addressLine: geo.label,
            neighborhood: null,
            latitude: geo.lat,
            longitude: geo.lng,
            items: order.lines.map((line) => ({
              name: line.name,
              qty: line.quantity,
            })),
            totalCents: order.totalCents,
            deliveryFeeCents,
            quotedFeeCents,
            feeOverrideReason: feeReason?.reason ?? null,
            feeOverrideNote: feeReason?.note ?? null,
            feeApprovedById: feeApprover?.id ?? null,
            feeApprovedByName: feeApprover?.name ?? null,
            distanceMeters,
            promisedDeadlineAt: promise.promisedDeadlineAt,
            // A forma que o entregador recebe na porta, pela MESMA regra do
            // link: dinheiro, Pix e vale gravados; cartao fica para quem ve o
            // comprovante. E isso que a Central, o portal e o recolhimento leem.
            paymentMethod: doorPaymentMethodOf(order.paymentIntent),
            status: 'PENDING',
          },
          select: {
            id: true,
            orderId: true,
            code: true,
            totalCents: true,
            deliveryFeeCents: true,
            addressLine: true,
          },
        });
      },
    );
    return extension;
  }

  // -------- Zonas de entrega (raio + taxa) + cotação --------

  async getConfig(tenantId: string, branchId: string): Promise<DeliveryConfig> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { deliveryConfig: true },
    });
    return normalizeConfig(branch?.deliveryConfig ?? DEFAULT_DELIVERY_CONFIG);
  }

  async setConfig(
    tenantId: string,
    branchId: string,
    raw: unknown,
  ): Promise<DeliveryConfig> {
    /*
     * SALVAR AS FAIXAS NAO PODE APAGAR A CIDADE ATENDIDA.
     *
     * Este metodo gravava `normalizeConfig(raw)` INTEIRO por cima, e isso era
     * inofensivo enquanto a configuracao so tinha `maxKm` e `zones`. Com a
     * area atendida morando no mesmo JSON (PR #284), virou apagamento
     * silencioso: `DeliveryConfigDto` (delivery.dto.ts) tem so os dois campos
     * antigos, a tela manda o objeto literal `{ maxKm, zones }`, e o campo
     * ausente vira `{ cities: [] }` na normalizacao. Resultado: o dono marca o
     * endereco da loja, a area nasce, ele abre Configuracoes > Entrega, salva
     * as faixas — e a busca volta a ser nacional sem nenhuma mensagem.
     *
     * E o TypeScript nao teria como avisar: o campo nao existe no DTO nem no
     * tipo do cliente, entao nao ha o que checar. Por isso a defesa e aqui, na
     * escrita, e nao na borda.
     *
     * A REGRA: o que chega manda, e o que NAO chega e preservado. Quem um dia
     * quiser mudar a cidade atendida vai mandar `serviceArea` de proposito, e
     * ai ela troca.
     */
    const atual = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { deliveryConfig: true },
    });
    const anterior = normalizeConfig(atual?.deliveryConfig);
    const recebido = normalizeConfig(raw);
    const cfg: DeliveryConfig = {
      ...recebido,
      serviceArea: hasServiceArea(recebido.serviceArea)
        ? recebido.serviceArea
        : anterior.serviceArea,
    };
    await this.prisma.branch.update({
      where: { id: branchId },
      data: {
        deliveryConfig: {
          maxKm: cfg.maxKm,
          zones: cfg.zones.map((z) => ({
            maxKm: z.maxKm,
            feeCents: z.feeCents,
          })),
          serviceArea: {
            cities: cfg.serviceArea.cities.map((c) => ({
              name: c.name,
              state: c.state,
            })),
          },
        },
      },
    });
    return cfg;
  }

  /**
   * ISOCHRONE da filial ("raio inteligente"): polígonos da área alcançável em
   * 10/20/30 min pela rua COM trânsito, a partir da origem real. null sem token.
   */
  async isochrone(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const geojson = await this.routing.isochrone(
      { lat: branch.latitude, lng: branch.longitude },
      [10, 20, 30],
    );
    return { available: geojson !== null, geojson };
  }

  /**
   * BUSCA DE ENDEREÇO conforme o operador digita.
   *
   * Devolve CANDIDATOS já precificados: cada linha da lista mostra distância,
   * taxa e se está dentro do raio, porque essas três coisas são o que decide
   * qual candidato é o certo. Uma lista de endereços sem a distância obrigaria
   * o operador a escolher, cotar, descobrir que errou e voltar — com o cliente
   * esperando no telefone.
   */
  async searchAddress(tenantId: string, branchId: string, query: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true, deliveryConfig: true },
    });
    const origin =
      branch?.latitude != null && branch?.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude }
        : null;

    const config = normalizeConfig(branch?.deliveryConfig);
    /*
     * A BUSCA VAI PRESA NA CIDADE DA LOJA. Antes desta linha ela ia com
     * `proximity` e mais nada — e proximidade ORDENA, nao FILTRA: bastava o
     * texto nao casar com nada perto para a lista encher de endereco de outro
     * estado. Era a reclamacao do dono, com todas as letras.
     *
     * Enquanto `config.serviceArea` estiver vazia nada e recusado: a peneira
     * nao age sem area declarada, e a tela pede ao dono que confirme a cidade.
     */
    const candidates = await this.addressSearch.search(
      query,
      origin,
      config.serviceArea,
      boxRadiusKm(config.maxKm),
    );

    return {
      // Sem origem, a busca não tem viés de proximidade e a distância não
      // existe. A tela precisa saber para pedir o cadastro em vez de mostrar
      // uma lista silenciosamente pior.
      originConfigured: origin !== null,
      maxKm: config.maxKm,
      candidates: candidates.map((candidate) => {
        const priced = origin
          ? feeForDistance(
              haversineMeters(origin, {
                lat: candidate.lat,
                lng: candidate.lng,
              }) / 1000,
              config,
            )
          : null;
        return {
          ...candidate,
          distanceKm: priced?.distanceKm ?? null,
          // A taxa vem MESMO fora do raio: se o gerente liberar a entrega, é
          // esta que vai ser cobrada. Esconder aqui e cobrar depois seria o
          // cliente ouvir um preço no telefone e ver outro na comanda.
          feeCents: priced?.feeCents ?? null,
          outOfRange: priced?.outOfRange ?? false,
          // Linha reta, ANTES de escolher: a taxa final do ponto escolhido e
          // cotada por rota (`measureToPoint`), a mesma regua do link publico.
          feeEstimated: true as const,
        };
      }),
    };
  }

  /**
   * Cotação ao vivo: distância + taxa para o modal.
   *
   * Com `lat/lng` o ponto já foi decidido por um humano (candidato escolhido ou
   * pino arrastado) e só precisa ser precificado. Sem eles, cai no geocoding de
   * texto livre — que é o caminho antigo e o menos confiável dos dois.
   *
   * A DISTANCIA E DE RUA, e e a mesma medicao do link publico. Enquanto o
   * balcao media em linha reta, o mesmo endereco tinha dois precos conforme
   * quem digitou — e quem atendia o telefone nao conseguia explicar a diferenca
   * para o cliente que estava olhando o outro numero no celular. O `estimated`
   * viaja junto porque uma taxa chutada precisa chegar a tela marcada como
   * chute: e o que impede o operador de prometer um preco que o roteirizador
   * caido inventou.
   *
   * So o candidato CONFIRMADO e cotado por rua. A lista de `searchAddress`
   * continua em linha reta de proposito: cotar por rua cada sugestao
   * multiplicaria a chamada paga ao roteirizador por tecla digitada.
   */
  async quote(
    tenantId: string,
    branchId: string,
    address: string,
    point?: { lat: number; lng: number } | null,
    courierId?: string | null,
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: {
        latitude: true,
        longitude: true,
        deliveryConfig: true,
        timezone: true,
        currency: true,
        locale: true,
      },
    });

    if (point && !validAddressCoordinate(point.lat, point.lng)) {
      throw new BadRequestException('Coordenada de entrega inválida.');
    }
    const resolved = point ?? (await this.resolveAddressPoint(address, branch));
    if (!resolved) throw new BadRequestException('Endereço não encontrado.');

    /*
     * A FAIXA SAI ANTES DA MEDIÇÃO, porque ela não depende de medir.
     *
     * `maxKm` é configuração da filial: o dono sabe qual é o raio dele mesmo
     * sem origem cadastrada. Dizer "não sei" aí esconderia dele justamente o
     * número que explica por que a tela não conseguiu cotar.
     */
    const cfg = normalizeConfig(branch?.deliveryConfig);

    const label = address.trim();
    const precision = {
      precisionMeters:
        'precisionMeters' in resolved ? resolved.precisionMeters : null,
    };
    if (branch?.latitude == null || branch?.longitude == null) {
      return {
        lat: resolved.lat,
        lng: resolved.lng,
        label,
        ...precision,
        distanceKm: null,
        feeCents: null,
        outOfRange: false,
        originConfigured: false,
        // Sem origem nao houve medicao nenhuma — e "nao medido" nao e
        // "estimado". Devolver `true` aqui faria a tela mostrar o selo de
        // estimativa sobre uma taxa que sequer existe (`feeCents: null`).
        estimated: false,
        // Sem o ponto da loja nao ha de onde partir: nem minuto, nem traçado.
        etaMinutes: null,
        geometry: null,
        // Sem distância não há faixa — e `null` aqui é diferente de `-1`, que
        // adiante significa "medido, e além da última faixa".
        zoneIndex: null,
        maxKm: cfg.maxKm,
        /*
         * SEM ORIGEM O REPASSE NÃO SAI, mesmo com entregador escolhido — e
         * essa recusa é a mesma do relatório, não uma regra do ensaio. Todo
         * modelo de pagamento que não seja fixo depende da distância, e a
         * distância é exatamente o que falta aqui. Devolver o fixo e calar
         * sobre os outros ensinaria que o ensaio às vezes responde por um
         * modelo e às vezes por outro.
         */
        courierPay: null,
      };
    }
    const measured = await this.measureToPoint(
      { lat: branch.latitude, lng: branch.longitude },
      { lat: resolved.lat, lng: resolved.lng },
    );
    const q = feeForDistance(measured.distanceMeters / 1000, cfg);

    /*
     * O REPASSE DO ENSAIO SAI PELA MESMA PORTA DO RELATÓRIO — e os argumentos
     * são copiados de lá de propósito, um a um (veja o chamador do fechamento,
     * `faixasDaFilial as never` + `regionalization`).
     *
     * O terceiro argumento é a COLUNA CRUA `branch.deliveryConfig`, NUNCA a
     * versão normalizada. `normalizeConfig` nunca devolve nulo: passá-la aqui
     * faria a guarda de faixas ausentes de `courierPayForDelivery` nunca
     * disparar, e o ensaio diria um número onde o relatório recusa. Duas
     * réguas que divergem é pior do que uma régua que às vezes se cala.
     *
     * A leitura do entregador fica ATRÁS do `if`: quem não escolheu ninguém
     * não paga uma consulta ao banco para ouvir `null`.
     */
    let courierPay: (CourierPayTotal & { model: CourierPayModel }) | null =
      null;
    if (courierId) {
      const courier = await this.prisma.courier.findFirst({
        where: { id: courierId, tenantId, branchId },
        select: {
          payModel: true,
          payFixedCents: true,
          payPerKmCents: true,
          payPercentBps: true,
          payZoneCents: true,
        },
      });
      if (courier) {
        const linha = courierPayForDelivery(
          courier,
          {
            // A corrida não aconteceu: não há volta registrada, e a ida é o
            // que acabamos de medir. É a mesma leitura que o relatório faz
            // de uma entrega ainda sem retorno.
            totalTravelMeters: null,
            outboundMeters: measured.distanceMeters,
            deliveryFeeCents: q.feeCents,
          },
          branch.deliveryConfig as never,
          // O relatório passa o objeto inteiro de regionalização; aqui só
          // moeda e idioma, que é tudo que a assinatura aceita. Mesmos
          // valores, mesma formatação — o `timeZone` nunca foi lido.
          { currency: branch.currency, locale: branch.locale },
        );
        /*
         * O `switch` de `courierPayForDelivery` não tem `default`: um modelo
         * de pagamento fora do enum sai de lá como `undefined`. Sem esta
         * guarda o `undefined` viajaria pela resposta vestido de resultado.
         */
        courierPay = linha
          ? { model: courier.payModel, ...courierPayTotal([linha]) }
          : null;
      }
    }

    return {
      lat: resolved.lat,
      lng: resolved.lng,
      label,
      ...precision,
      distanceKm: q.distanceKm,
      feeCents: q.feeCents,
      outOfRange: q.outOfRange,
      originConfigured: true,
      estimated: measured.estimated,
      /*
       * O MINUTO E O TRACADO JA ESTAVAM PAGOS E ERAM JOGADOS FORA.
       *
       * A mesma resposta do roteirizador que deu a distancia traz a duracao e
       * a linha da rua; ate 18/09/2026 esta cotacao lia so os metros. Quem
       * quisesse desenhar a rota (a lupa de rotas, pedido do dono: "quero
       * saber como ficaria rotas, para meu restaurante ate algum lugar")
       * teria de pedir ao roteirizador OUTRA VEZ, e ele e pago por chamada.
       *
       * Os dois saem `null` no caminho degradado, e isso e regra e nao falta
       * de dado: sem rota de rua nao ha duracao honesta para prometer nem rua
       * para desenhar. Ligar os dois pinos com um risco reto diria ao dono
       * que o motoboy corta quarteirao.
       */
      etaMinutes: measured.etaMinutes,
      geometry: measured.geometry ? thinGeometry(measured.geometry, 600) : null,
      /*
       * QUAL FAIXA COBROU, e não só quanto. A tela do ensaio precisa poder
       * dizer "faixa 2 de 3" em vez de mostrar um valor sem explicar de onde
       * ele veio. `-1` é o que `feeForDistance` devolve quando a distância
       * passa do raio máximo: não é faixa nenhuma, é fora.
       */
      zoneIndex: q.zoneIndex,
      maxKm: cfg.maxKm,
      courierPay,
    };
  }

  /**
   * A MESMA medicao do link publico, com o log de degradacao do balcao.
   *
   * O medidor mora em `delivery-distance.service.ts` e nao sabe quem o chamou;
   * o aviso de que o roteirizador caiu e que muda de dono. Aqui ele e `warn` e
   * nao `debug`: no balcao a taxa estimada vira comanda impressa e dinheiro
   * cobrado na porta, entao a queda do provedor precisa aparecer na
   * observabilidade sem alguem ter que ligar o log verboso.
   */
  private measureToPoint(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
  ) {
    return measureRouteDistance(this.routing, origin, destination, (detail) => {
      this.logger.warn(
        JSON.stringify({
          event: 'delivery_routing_unavailable',
          detail,
          consequencia: 'taxa medida em linha reta ate o roteador voltar',
        }),
      );
    });
  }

  /**
   * Texto livre → ponto, tentando a busca com viés de proximidade ANTES do
   * geocoder antigo. A ordem importa: o geocoder antigo responde sempre, então
   * se ele viesse primeiro nunca daria vez ao caminho que usa a loja como
   * referência — que é exatamente o que fazia "Rua das Flores 100" cair a 1.263
   * km daqui.
   */
  private async resolveAddressPoint(
    address: string,
    branch: {
      latitude: number | null;
      longitude: number | null;
      deliveryConfig?: unknown;
    } | null,
  ): Promise<{
    lat: number;
    lng: number;
    label: string;
    precisionMeters: number;
  } | null> {
    const origin =
      branch?.latitude != null && branch?.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude }
        : null;
    const config = normalizeConfig(branch?.deliveryConfig);
    const raioDaCaixa = boxRadiusKm(config.maxKm);

    if (origin) {
      const [best] = await this.addressSearch.search(
        address,
        origin,
        config.serviceArea,
        raioDaCaixa,
      );
      if (best) {
        return {
          lat: best.lat,
          lng: best.lng,
          label: address.trim(),
          precisionMeters: best.precisionMeters,
        };
      }
    }

    /*
     * O CAMINHO MAIS SORRATEIRO DOS DOIS, e por isso ele tambem vai recortado.
     *
     * Este geocoder so roda quando a busca com vies NAO achou nada — ou seja,
     * nunca no teste feliz, e sempre no endereco dificil, que e o do cliente
     * novo. Deixa-lo nacional significaria que toda vez que a busca boa
     * falhasse, a resposta viria de qualquer lugar do Brasil, calada. A caixa
     * e o vies vao junto; a palavra final continua sendo da cidade, cobrada
     * logo abaixo.
     */
    const geo = await this.geocoding.geocode(address, {
      origin,
      boxRadiusKm: origin ? raioDaCaixa : null,
    });
    if (!geo) return null;
    if (
      hasServiceArea(config.serviceArea) &&
      classifyAddress(geo, config.serviceArea) === 'fora'
    ) {
      // Achado, e de outra cidade. Devolver o ponto gravaria uma entrega fora
      // da area sem ninguem decidir isso; devolver `null` faz o chamador dizer
      // "nao encontrado", que e o comportamento que o dono espera de um
      // endereco que ele nao atende.
      this.logger.debug(
        JSON.stringify({
          event: 'delivery_address_outside_service_area',
          cidade: geo.city,
          uf: geo.state,
        }),
      );
      return null;
    }
    return {
      lat: geo.lat,
      lng: geo.lng,
      label: address.trim(),
      precisionMeters: geo.precisionMeters ?? 800,
    };
  }

  /**
   * O AVISO QUE FAZ O SEGUNDO TABLET CONVERGIR — sempre DEPOIS do commit.
   *
   * A Central roda em varios aparelhos ao mesmo tempo (balcao, cozinha, o
   * tablet do gerente). Sem este aviso, quem nao clicou so descobria a
   * transicao no proximo `GET /delivery/overview` — a consulta mais cara do
   * modulo, e ainda assim tarde: dois operadores atribuiam o mesmo pedido a
   * dois entregadores porque as duas telas mostravam "pendente".
   *
   * POR QUE DEPOIS DO COMMIT, E NUNCA DENTRO. Um evento emitido dentro da
   * transacao chega antes de o dado existir para quem ler: o cliente recebe o
   * aviso, refaz a consulta e ve o estado ANTIGO — pior que nao avisar, porque
   * agora ele acredita que esta atualizado. Se a transacao ainda por cima
   * reverter, o aviso ficou de pe sobre um fato que nunca aconteceu.
   *
   * POR QUE `delivery.updated` E NAO UM NOME NOVO. O evento ja existe (o canal
   * do parceiro emite em `channel-order-review` e `channel-shipping`) e o
   * roteador do front ja invalida as raizes `delivery` e `channel-shipping`
   * para qualquer `delivery.*`. Um nome novo exigiria mudar o front para
   * ganhar exatamente o mesmo efeito.
   *
   * QUEM RECEBE: A SALA DE `delivery.view`, NAO A FILIAL INTEIRA.
   * `RealtimeService.branchEventPermissions` roteia todo `delivery.*` (e
   * `courier.*`) para a sala de permissao `delivery.view`. Duas consequencias,
   * e as duas importam:
   *
   *   - o payload continua SO COM IDENTIFICADORES. Nome, telefone e endereco
   *     de cliente nao viajam num evento de socket, nem para quem tem
   *     permissao: a sala e um filtro grosso (permissao no momento da
   *     conexao), o corpo vem pela rota autenticada, que checa de novo. Um
   *     payload rico aqui seria PII atravessando um canal que ninguem reauditou.
   *   - uma tela SEM `delivery.view` nunca recebe este aviso. Ela nao quebra:
   *     converge no proximo refetch — mas nao converge NA HORA, e essa e a
   *     forma de "o painel nao reagiu" que nao deixa rastro em lugar nenhum.
   *     Quem investigar um aviso que "nao chegou" comeca conferindo a
   *     permissao de quem estava olhando.
   *
   * A FALHA DO AVISO NAO DERRUBA A TRANSICAO. O efeito ja esta commitado: uma
   * excecao do socket depois disso transformaria uma entrega atribuida com
   * sucesso em erro 500 na tela de quem atribuiu, e o refetch periodico da
   * Central cobre a perda do aviso.
   */
  private announce(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    transition:
      | 'assign'
      | 'reassign'
      | 'unassign'
      | 'dispatch'
      | 'settle'
      | 'return'
      | 'cancel'
      /**
       * O RELATO DO MOTOBOY pelo link (cheguei, entreguei, voltei).
       *
       * "Cheguei" e "Voltei" sao so carimbo. "ENTREGUEI" MUDA O STATUS para
       * `DELIVERED` desde 19/09/2026 — sem `settledAt`, porque o dinheiro
       * ainda esta com ele. Ate ali este doc dizia "o `status` da entrega nao
       * muda", e deixar a frase de pe seria pior que nao ter comentario: o
       * proximo leitor confiaria nela para decidir se precisa reagir.
       *
       * O payload segue com identificadores e nada mais, e e por isso que a
       * mudanca de status nao pediu evento novo: a Central re-le a entrega e
       * ACRESCENTA a frase do relato
       * ("entregue pelo motoboy · confirmar") ao cartao — ela NAO substitui o
       * selo do timer, que continua desenhado ao lado dela no mesmo cartao
       * (`RoutesDeliveries.tsx`: a frase em `rd-row-report`, o selo em
       * `rd-row-eta`). Quem decide o que o cartao mostra e a Central; o
       * servidor so avisa que a entrega mudou.
       */
      | 'courier_report'
      /**
       * A LOJA LIBEROU a entrega sem o codigo da porta (19/09/2026).
       *
       * Transicao propria e nao um `courier_report` emprestado: quem mexeu foi
       * o operador, no painel, e a Central precisa poder distinguir o aviso que
       * nasce de um toque do motoboy do que nasce de uma decisao da casa. O
       * payload continua so com identificadores — a tela re-le a entrega e
       * descobre que `requiresCode` virou falso; o codigo nunca viajou por
       * aqui e nao passa a viajar agora.
       */
      | 'code_waived'
      /**
       * A LOJA REPLANEJOU A CORRIDA (Entregas V3 5.5): a perna, a posicao na
       * rua ou a volta desta parada mudaram. So ids, como sempre.
       */
      | 'replan',
  ) {
    try {
      this.realtime.emitToBranch(tenantId, branchId, 'delivery.updated', {
        deliveryOrderId: deliveryId,
        transition,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Aviso de entrega nao emitido (${detail})`);
    }
  }

  /**
   * O aviso do relato do entregador, para o `CourierLinkService`. Passa pela
   * MESMA `announce` das transicoes do operador: um segundo emissor com outro
   * nome de evento obrigaria o front a aprender um evento novo para ganhar
   * exatamente a mesma invalidacao.
   */
  announceCourierReport(
    tenantId: string,
    branchId: string,
    deliveryId: string,
  ) {
    this.announce(tenantId, branchId, deliveryId, 'courier_report');
  }

  /**
   * As transicoes por parada que o RECOLHIMENTO produz (26/09/2026): a baixa
   * ('settle') e o retorno ('return') de cada parada, pela MESMA `announce`
   * das transicoes unitarias. O `DeliveryRunService` commita uma transacao so
   * e depois chama isto por parada — um segundo emissor com outro nome
   * obrigaria o painel a aprender um evento novo para a mesma invalidacao.
   */
  announceStopTransition(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    // 'unassign': a mercadoria voltou e a parada foi para a fila (4.5).
    transition: 'settle' | 'return' | 'unassign',
  ) {
    this.announce(tenantId, branchId, deliveryId, transition);
  }

  /**
   * O RECEBIMENTO EM PARTE NA PORTA (Entregas V3 4.5, PAY03), dentro do
   * recolhimento. PRE-CONDICOES: conta -> entrega travadas e o caixa aberto
   * travado FOR SHARE pelo chamador.
   *
   * As partes ditas entram no razao pela conta (`recordDoorPaymentsWithin`,
   * que recalcula para `PARTIALLY_PAID`); a parada fica `PARTIAL_AT_DOOR`,
   * com o recebido e o troco da porta, e SEM `settledAt` — ela continua
   * devendo o resto. Nada de fechar a conta, nada de estoque (o fato fisico ja
   * aconteceu no "Entreguei"), nada de desconto. Idempotente: a parada ja
   * `PARTIAL_AT_DOOR` nao registra de novo.
   */
  async settlePartialDoorPaymentWithin(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      branchId: string;
      deliveryId: string;
      billId: string;
      actor: JwtPayload;
      parts: ReadonlyArray<{
        method: PaymentMethod;
        amountCents: number;
        tenderedCents: number;
        changeCents: number;
      }>;
      cashRegisterId: string;
      idempotencyKeyId: string | null;
      paymentNote: string;
    },
  ): Promise<{
    paymentIds: string[];
    row: {
      id: string;
      paymentStatus: string;
      amountReceivedCents: number | null;
      changeCents: number;
    };
  }> {
    const { tenantId, branchId, deliveryId } = params;
    const delivery = await tx.deliveryOrder.findFirstOrThrow({
      where: { id: deliveryId, tenantId, branchId },
      select: {
        id: true,
        status: true,
        settledAt: true,
        paymentStatus: true,
        amountReceivedCents: true,
        changeCents: true,
        order: { select: { bill: { select: { id: true } } } },
      },
    });
    if ((delivery.order?.bill?.id ?? null) !== params.billId) {
      throw new ConflictException({
        code: 'DELIVERY_BILL_CHANGED',
        message: 'A conta da entrega mudou. Recarregue antes de recolher.',
      });
    }
    if (delivery.status !== 'DELIVERED' || delivery.settledAt) {
      throw new ConflictException({
        code: 'DELIVERY_PARTIAL_NOT_ALLOWED',
        message:
          'Só uma entrega concluída e ainda sem acerto recebe pagamento em parte.',
      });
    }
    const current = {
      id: delivery.id,
      paymentStatus: delivery.paymentStatus,
      amountReceivedCents: delivery.amountReceivedCents,
      changeCents: delivery.changeCents,
    };
    if (delivery.paymentStatus === 'PARTIAL_AT_DOOR') {
      return { paymentIds: [], row: current };
    }
    const recorded = await this.bills.recordDoorPaymentsWithin(
      tx,
      params.actor,
      {
        billId: params.billId,
        parts: params.parts,
        cashRegisterId: params.cashRegisterId,
        note: params.paymentNote,
        idempotencyKeyId: params.idempotencyKeyId,
      },
    );
    const row = await tx.deliveryOrder.update({
      where: { id: deliveryId, tenantId, branchId },
      data: {
        paymentStatus: 'PARTIAL_AT_DOOR',
        paymentMethod:
          params.parts.length === 1 ? params.parts[0].method : null,
        amountReceivedCents: params.parts.reduce(
          (sum, part) => sum + part.amountCents,
          0,
        ),
        changeCents: params.parts.reduce(
          (sum, part) => sum + part.changeCents,
          0,
        ),
        version: { increment: 1 },
      },
      select: {
        id: true,
        paymentStatus: true,
        amountReceivedCents: true,
        changeCents: true,
      },
    });
    return { paymentIds: recorded.paymentIds, row };
  }

  /**
   * A MERCADORIA VOLTOU (Entregas V3 4.5, §2.3): a parada cuja tentativa a
   * loja encerrou sai da corrida e volta para a fila, para uma NOVA tentativa.
   *
   * E a transicao do `unassign` sem a liberacao do entregador (quem decide a
   * liberacao e o Recolher, depois de receber a comida): PENDING, sem
   * entregador e sem corrida, com os relatos e a perna limpos e a marca da
   * tentativa encerrada apagada. O proximo despacho soma a tentativa
   * (`attemptNo`). Nunca DELIVERED, nunca estoque, nunca dinheiro: nada disso
   * aconteceu. PRE-CONDICAO: a entrega travada pelo chamador.
   */
  async detachStopForRetryWithin(
    tx: Prisma.TransactionClient,
    params: { tenantId: string; branchId: string; deliveryId: string },
  ): Promise<boolean> {
    const detached = await tx.deliveryOrder.updateMany({
      where: {
        id: params.deliveryId,
        tenantId: params.tenantId,
        branchId: params.branchId,
        status: 'DISPATCHED',
        courierReportedDeliveredAt: null,
        settledAt: null,
      },
      data: {
        status: 'PENDING',
        courierId: null,
        assignedAt: null,
        dispatchedAt: null,
        routeSeq: null,
        runId: null,
        ...COURIER_REPORT_RESET,
        ...ROUTE_LEG_RESET,
        attemptEndedAt: null,
        attemptEndedBy: null,
        attemptEndIncidentId: null,
        version: { increment: 1 },
      },
    });
    return detached.count === 1;
  }

  /**
   * A CUSTODIA NA GAVETA (Entregas V3 4.4, D3): o `CashMovement` IN que nao e
   * receita, pelo unico escritor (`cash-custody.ts`) e com o mesmo evento de
   * dominio do movimento manual. PRE-CONDICAO: o caixa aberto travado FOR
   * SHARE pelo chamador (o recolhimento) — nunca sobe para UPDATE aqui.
   */
  recordDoorCustodyWithin(tx: Prisma.TransactionClient, input: CustodyInInput) {
    return recordCustodyInWithin(tx, this.domainEvents, input);
  }

  /**
   * O caixa fica sabendo da custodia depois do commit: o mesmo evento do
   * movimento manual (`cash_register.movement_created`), so com ids.
   */
  announceCustodyRecorded(
    tenantId: string,
    branchId: string,
    cashRegisterId: string,
    movementIds: readonly string[],
  ) {
    for (const movementId of movementIds) {
      try {
        this.realtime.emitToBranch(
          tenantId,
          branchId,
          'cash_register.movement_created',
          { cashRegisterId, movementId },
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Aviso da custodia nao emitido (${detail})`);
      }
    }
  }

  /**
   * A parada que o REPLANEJAMENTO tocou (Entregas V3 5.5), pela mesma
   * `announce`: o painel re-le a entrega e a corrida.
   */
  announceStopReplanned(
    tenantId: string,
    branchId: string,
    deliveryId: string,
  ) {
    this.announce(tenantId, branchId, deliveryId, 'replan');
  }

  /**
   * A CORRIDA MUDOU — `delivery.run.updated` { runId, version } (26/09/2026).
   *
   * Alem do `delivery.updated` por parada, e nao no lugar dele: a ficha da
   * corrida no painel tem versao propria (If-Match do recolhimento) e precisa
   * saber que ela andou sem reler todas as paradas. O prefixo `delivery.` cai
   * na MESMA sala de `delivery.view` (`RealtimeService.branchEventPermissions`)
   * e o roteador do painel ja invalida por prefixo. Payload so com
   * identificadores, como sempre.
   */
  /**
   * A SAIDA APLICADA PELA SINAPSE (Entregas V3 8.7): o mesmo aviso de
   * `delivery.updated` por parada que o despacho manual emite, e a corrida
   * nova. Quem chama agenda para DEPOIS do commit (`deferAfterCommit`).
   */
  announceDispatched(
    tenantId: string,
    branchId: string,
    deliveryIds: readonly string[],
  ) {
    for (const deliveryId of deliveryIds) {
      this.announce(tenantId, branchId, deliveryId, 'dispatch');
    }
  }

  /**
   * O PREDICADO UNICO DA SAIDA PARA UM LOTE DE PARADAS (Entregas V3 8.7):
   * pedido, vinculo do canal e agenda lidos com tenant e filial literais, e
   * `departureEligibility` (8.2) aplicado a cada uma. A aplicacao do plano le
   * isto SOB a trava das paradas; a consequencia (recusar a corrida inteira)
   * e dela, e nao do predicado.
   */
  async departureBlocksFor(
    tenantId: string,
    branchId: string,
    stops: ReadonlyArray<{ id: string; orderId: string | null }>,
    now: Date,
  ): Promise<Map<string, DepartureBlockReason | null>> {
    const orderIds = [
      ...new Set(
        stops
          .map((stop) => stop.orderId)
          .filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const pedidos =
      orderIds.length > 0
        ? await this.prisma.order.findMany({
            where: { id: { in: orderIds }, tenantId, branchId },
            select: {
              id: true,
              status: true,
              origin: true,
              channelLink: { select: DISPATCH_CHANNEL_LINK_SELECT },
            },
          })
        : [];
    const agenda = new Map(
      (
        await this.scheduleFactsByOrder(
          tenantId,
          branchId,
          pedidos.map((pedido) => ({ orderId: pedido.id, ...pedido })),
          now,
        )
      ).map((fact) => [fact.orderId, fact] as const),
    );
    const byOrder = new Map(pedidos.map((pedido) => [pedido.id, pedido]));
    const blocks = new Map<string, DepartureBlockReason | null>();
    for (const stop of stops) {
      if (!stop.orderId) {
        blocks.set(stop.id, null);
        continue;
      }
      const pedido = byOrder.get(stop.orderId);
      blocks.set(
        stop.id,
        departureEligibility(
          {
            orderId: stop.orderId,
            orderStatus: pedido?.status,
            channelLink: pedido?.channelLink ?? null,
            notBefore: agenda.get(stop.orderId)?.notBefore ?? null,
          },
          now,
        ),
      );
    }
    return blocks;
  }

  announceRunUpdated(
    tenantId: string,
    branchId: string,
    runId: string,
    version: number,
  ) {
    try {
      this.realtime.emitToBranch(tenantId, branchId, 'delivery.run.updated', {
        runId,
        version,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Aviso de corrida nao emitido (${detail})`);
    }
  }

  /**
   * O RECIBO DA CORRIDA GANHOU REVISAO — `cash_register.delivery_run.updated`
   * { runId, receiptId, seq } (Entregas V3 6.4).
   *
   * Sai DEPOIS do commit do fato (recolhimento, acerto do pendente ou
   * fechamento pelo caminho unitario), ao lado do `delivery.run.updated`, e
   * nao no lugar dele: o caixa nao esta na sala de `delivery.view`, e a doca
   * nao esta na de `cash_register.view`. O prefixo `cash_register.` leva o
   * aviso SO para a sala de `cash_register.view`
   * (`RealtimeService.branchEventPermissions`), e o painel do caixa o
   * refaz pelo prefixo `"cash-registers"` que o roteador ja invalida. Se ainda
   * houver transacao ambiente, o proprio `RealtimeService` adia para o commit.
   * So ids e o numero da revisao: nada de dinheiro nem de nome no socket.
   */
  announceRunReceiptRevised(
    tenantId: string,
    branchId: string,
    receipt: RunReceiptRevised,
  ) {
    try {
      this.realtime.emitToBranch(
        tenantId,
        branchId,
        'cash_register.delivery_run.updated',
        {
          runId: receipt.runId,
          receiptId: receipt.receiptId,
          seq: receipt.seq,
        },
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Aviso do recibo da corrida nao emitido (${detail})`);
    }
  }

  private async find(tenantId: string, branchId: string, id: string) {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id, tenantId, branchId },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    return delivery;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }

  private async findCourier(tenantId: string, branchId: string, id: string) {
    const courier = await this.prisma.courier.findFirst({
      where: { id, tenantId, branchId },
    });
    if (!courier) throw new NotFoundException('Entregador não encontrado');
    return courier;
  }

  /**
   * A LINHA DO ENTREGADOR COMO ELA PODE IR PARA A TRILHA.
   *
   * `courier.created` e `courier.updated` despejam a linha inteira em
   * `AuditLog.before`/`after`, e a rede de redacao pega quase tudo pelo nome:
   * `name`, `phone`, `document` e `notes` viram `<redigido>` antes da
   * gravacao. `plate` atravessa — e nao ha nome que a pegue: "placa" nao e
   * palavra de dado pessoal em regra nenhuma, e um radical `plate` redigiria
   * qualquer `plateCount` futuro sem nunca ter sido escrito para pessoas. O
   * unico lugar que sabe que ali mora a placa de uma pessoa e aqui.
   *
   * POR QUE PSEUDONIMO E NAO `<redigido>`. O CPF do entregador ja e redigido
   * pela rede, e para o CPF isso basta: ninguem audita frota por CPF. A placa
   * responde duas perguntas que a trilha existe para responder — "a placa
   * mudou nesta edicao?" (as duas referencias diferem) e "este veiculo ja esta
   * cadastrado em outro nome?" (as duas referencias coincidem). `<redigido>`
   * responderia so a primeira, e mal.
   *
   * A DECISAO DE POLITICA NAO E DESTE ARQUIVO. Se o dono decidir que placa e
   * dado operacional da empresa e nao dado pessoal, o caminho de volta e uma
   * linha: devolver `plate` cru. O que nao pode e o valor cru entrar em uma
   * tabela ARCHIVE_ONLY de 1.825 dias por omissao, que era o estado ate aqui.
   */
  private courierAuditSnapshot<T extends { plate: string | null }>(courier: T) {
    const { plate, ...resto } = courier;
    return {
      ...resto,
      plateRef: plate ? this.identityRef(plate) : null,
    };
  }

  /**
   * O pseudonimo da trilha, na mesma forma de `auth/**` — `auth.service.ts`,
   * `identity-action.service.ts` e `mfa.service.ts` tem este mesmo metodo, e e
   * dele que sai o sufixo `Ref` que a rede de redacao ja reconhece como
   * "pseudonimo pronto". Deterministico com a chave configurada, que em
   * producao e obrigatoria (`production-deploy-preflight.ts`).
   */
  private identityRef(value: string) {
    return pseudonymousOperationalRef(
      value,
      this.config.get<string>('LOG_PSEUDONYM_KEY'),
    );
  }

  /**
   * O entregador so sai de servico com a rota vazia.
   *
   * `tenantId`/`branchId` no `where` nao e paranoia com colisao de UUID — e a
   * disciplina que todas as outras consultas deste arquivo seguem. Estas duas
   * eram as unicas fora dela, e sao justamente as que decidem sobre a
   * disponibilidade de uma pessoa.
   */
  private async assertCourierWithoutActiveDeliveries(
    tenantId: string,
    branchId: string,
    courierId: string,
  ) {
    const active = await this.prisma.deliveryOrder.count({
      where: {
        tenantId,
        branchId,
        courierId,
        OR: [
          { status: { in: ['ASSIGNED', 'DISPATCHED'] } },
          { status: 'DELIVERED', returnedAt: null },
        ],
      },
    });
    if (active > 0) {
      throw new BadRequestException(
        'Conclua ou reatribua as entregas ativas antes de deixar o entregador offline',
      );
    }
  }
}

function cleanOptional(value?: string): string | null {
  const clean = value?.trim();
  return clean ? clean : null;
}

function thinGeometry(
  points: [number, number][],
  max = 800,
): [number, number][] {
  if (points.length <= max) return points;
  const result: [number, number][] = [points[0]];
  const step = (points.length - 1) / (max - 1);
  for (let index = 1; index < max - 1; index += 1) {
    result.push(points[Math.round(index * step)]);
  }
  result.push(points[points.length - 1]);
  return result;
}

/**
 * O limite de um periodo pedido pela tela: data local (`YYYY-MM-DD`, no fuso
 * da FILIAL) ou instante com offset explicito. Exportado para o historico de
 * corridas (Entregas V3 6.2) ler "de/ate" com a MESMA regra do relatorio.
 */
export function courierRangeBoundary(
  value: string,
  boundary: 'start' | 'end',
  timeZone: string,
): Date {
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const day = resolveBranchDateRange({ from: value, timeZone });
      return boundary === 'start'
        ? day.startAt
        : new Date(day.endExclusiveAt.getTime() - 1);
    }
    return parseExplicitInstant(value);
  } catch {
    throw new BadRequestException(
      'Período inválido; use uma data local ou um instante com offset explícito.',
    );
  }
}

/**
 * O QUE O CLIENTE PAGOU NA PORTA, EM ATE N FORMAS — conferido antes de virar
 * dinheiro no caixa.
 *
 * O caso comum "metade no PIX, metade em dinheiro" nao tinha representacao: o
 * DTO tinha um metodo escalar e a baixa exigia que ele cobrisse o saldo
 * inteiro. Quem estava na porta fechava a conta por outro caminho e a entrega
 * ficava inconsistente — venda no caixa, corrida em `awaitingSettlement` para
 * sempre.
 *
 * A CONTA E FECHADA, E NAO "PELO MENOS". A soma das parcelas tem de dar
 * EXATAMENTE o saldo: o excedente em dinheiro e troco e viaja em
 * `tenderedCents`, que e o campo que diz quanto o cliente entregou na mao.
 * Aceitar soma maior faria uma nota de R$ 50 num saldo de R$ 43 virar
 * recebimento de R$ 50 no fechamento do caixa, e a diferenca so apareceria na
 * conferencia da gaveta.
 *
 * Funcao pura de proposito: e conta de dinheiro, e conta de dinheiro precisa
 * ser exercitavel sem transacao, sem caixa aberto e sem banco.
 */
function settlementParts(
  input: CompleteDeliveryDto,
  remainingCents: number,
): SettlementPart[] {
  const declared = input.payments?.length
    ? input.payments.map((part) => ({
        method: part.method,
        amountCents: part.amountCents,
        // Sem `tenderedCents` declarado, o cliente entregou exatamente a
        // parcela — nao ha troco a calcular.
        tenderedCents: part.tenderedCents ?? part.amountCents,
      }))
    : input.paymentMethod
      ? [
          {
            method: input.paymentMethod,
            amountCents: remainingCents,
            // Compatibilidade com o campo escalar: fora do dinheiro, o
            // recebido e o saldo, e `tenderedCents` do corpo e ignorado como
            // sempre foi.
            tenderedCents:
              input.paymentMethod === PaymentMethod.CASH
                ? (input.tenderedCents ?? remainingCents)
                : remainingCents,
          },
        ]
      : [];

  if (declared.length === 0) {
    throw new BadRequestException(
      'Informe como o cliente pagou antes de baixar o pedido',
    );
  }

  const parts: SettlementPart[] = declared.map((part) => {
    if (part.amountCents <= 0) {
      throw new BadRequestException(
        'Cada forma de pagamento precisa de um valor maior que zero',
      );
    }
    if (part.tenderedCents < part.amountCents) {
      throw new BadRequestException(
        'O valor recebido não cobre o saldo da entrega',
      );
    }
    if (
      part.method !== PaymentMethod.CASH &&
      part.tenderedCents !== part.amountCents
    ) {
      throw new BadRequestException(
        'Troco só pode ser registrado em pagamento em dinheiro',
      );
    }
    return {
      method: part.method,
      amountCents: part.amountCents,
      tenderedCents: part.tenderedCents,
      changeCents: part.tenderedCents - part.amountCents,
    };
  });

  const total = parts.reduce((sum, part) => sum + part.amountCents, 0);
  if (total < remainingCents) {
    throw new BadRequestException(
      'O valor recebido não cobre o saldo da entrega',
    );
  }
  if (total > remainingCents) {
    throw new BadRequestException(
      'A soma das formas de pagamento passa do saldo da entrega. O que sobra em dinheiro é troco: informe o valor entregue pelo cliente.',
    );
  }
  return parts;
}

/** Ida cobrada, ida planejada, e nada medido — nesta ordem de preferencia. */
type OutboundSource = 'CHARGED' | 'PLANNED' | null;

interface DistanceColumns {
  distanceMeters: number | null;
  plannedLegMeters: number | null;
}

/**
 * A IDA DESTA ENTREGA, E DE ONDE O NUMERO VEIO.
 *
 * `distanceMeters` e a distancia COBRADA, congelada na criacao; ela existe em
 * todo pedido que passou por cotacao (link publico e balcao). `plannedLegMeters`
 * e a ultima perna medida por maquina — otimizador ou despacho — e e a unica
 * que existe em pedido nascido sem cotacao (canal do parceiro, filial que ainda
 * nao tinha coordenada).
 *
 * A origem viaja junto de proposito. Somar as duas como se fossem a mesma coisa
 * e o que faz a quilometragem do turno parecer medida quando parte dela e
 * preco. Quem paga o entregador precisa ver a diferenca na tela, e nao
 * descobri-la no acerto do mes.
 */
function outboundDistance(delivery: DistanceColumns): {
  meters: number | null;
  source: OutboundSource;
} {
  if (delivery.distanceMeters != null) {
    return { meters: delivery.distanceMeters, source: 'CHARGED' };
  }
  if (delivery.plannedLegMeters != null) {
    return { meters: delivery.plannedLegMeters, source: 'PLANNED' };
  }
  return { meters: null, source: null };
}

/** Ida + volta, com o total real do despacho na frente quando ele existe. */
function travelledMeters(
  delivery: DistanceColumns & {
    totalTravelMeters: number | null;
    returnDistanceMeters: number | null;
  },
): number {
  return (
    delivery.totalTravelMeters ??
    (outboundDistance(delivery).meters ?? 0) +
      (delivery.returnDistanceMeters ?? 0)
  );
}

/** Quantas entregas do periodo sustentam o total com cada tipo de numero. */
function distanceSourceTally(deliveries: readonly DistanceColumns[]) {
  const tally = { charged: 0, planned: 0, unmeasured: 0 };
  for (const delivery of deliveries) {
    const source = outboundDistance(delivery).source;
    if (source === 'CHARGED') tally.charged += 1;
    else if (source === 'PLANNED') tally.planned += 1;
    else tally.unmeasured += 1;
  }
  return tally;
}

/**
 * O PRAZO CONTRA O QUAL A ENTREGA E JULGADA.
 *
 * `promisedDeadlineAt` e a promessa congelada no momento em que a loja assumiu
 * o pedido — inclui a cozinha. O legado (`dispatchedAt + etaMinutes`) so comeca
 * a contar quando a moto sai, entao ele mede o ETA do despacho contra ele
 * mesmo: uma entrega parada 40 minutos na bancada aparece pontual. O fallback
 * continua existindo porque toda entrega anterior a esta frente tem a promessa
 * nula, e apagar o historico nao e corrigi-lo.
 */
function deliveryDeadline(delivery: {
  promisedDeadlineAt: Date | null;
  dispatchedAt: Date | null;
  etaMinutes: number | null;
}): { at: Date | null; source: 'PROMISE' | 'DISPATCH_ETA' | null } {
  if (delivery.promisedDeadlineAt) {
    return { at: delivery.promisedDeadlineAt, source: 'PROMISE' };
  }
  if (delivery.dispatchedAt && delivery.etaMinutes != null) {
    return {
      at: new Date(
        delivery.dispatchedAt.getTime() + delivery.etaMinutes * 60_000,
      ),
      source: 'DISPATCH_ETA',
    };
  }
  return { at: null, source: null };
}

function emptyIntel() {
  return {
    batches: [] as Array<{
      stopIds: string[];
      count: number;
      label: string;
      totalMeters: number;
      totalMinutes: number;
      suggestedCourierId: string | null;
      suggestedCourierName: string | null;
    }>,
    routes: [] as Array<{
      courierId: string;
      courierName: string;
      order: string[];
      totalMeters: number;
      totalMinutes: number;
    }>,
    late: [] as Array<{ id: string; overdueMin: number; code: string }>,
  };
}

/**
 * O QUE A RETIRADA DO ENTREGADOR FAZ COM A ENTREGA COMO ELA ESTA SOB A TRAVA
 * (V3, R1). `RELEASE` devolve para a fila a entrega que ainda esta na mao do
 * entregador; `RETRACT` desfaz antes o que o "Entreguei" concluiu (so a
 * entrega sem acerto); `null` e a entrega que nao volta mais para a fila
 * (baixada, cancelada, ou ja de volta nela). Pura de proposito: quem decide e
 * a releitura feita com conta e entrega travadas, nunca a leitura de fora.
 */
type UnassignDecision =
  | { kind: 'RELEASE'; status: 'ASSIGNED' | 'DISPATCHED' }
  | { kind: 'RETRACT'; physicalDeliveredAt: Date | null };

function unassignDecision(current: {
  status: DeliveryStatus;
  settledAt: Date | null;
  deliveredAt: Date | null;
}): UnassignDecision | null {
  if (current.status === 'ASSIGNED' || current.status === 'DISPATCHED') {
    return { kind: 'RELEASE', status: current.status };
  }
  if (current.status === 'DELIVERED' && current.settledAt === null) {
    return { kind: 'RETRACT', physicalDeliveredAt: current.deliveredAt };
  }
  return null;
}

/**
 * AS ESCRITAS DE CADA PARADA DE UMA SAIDA (Entregas V3 8.7), puras: a perna
 * encadeada (a primeira sai da loja; as outras, da parada anterior DESTA
 * corrida), o relogio cumulativo desde a loja, a volta so na ultima, o codigo
 * da porta ja decidido e a proveniencia. O despacho manual e a aplicacao do
 * plano da Sinapse montam a corrida com a MESMA conta — a unica diferenca e
 * quem decidiu a ordem de `stops`.
 */
export function buildDispatchWrites(input: {
  stops: ReadonlyArray<DispatchStop>;
  /** A perna 1 escolhida (o manual pode trocar a alternativa da parada 1). */
  firstLeg: RouteOption;
  measured: MeasuredRunLegs;
  codes: readonly DecisaoDoCodigo[];
  now: Date;
}) {
  const { stops, firstLeg, measured, codes, now } = input;
  const returnLeg = measured.returnLeg;
  /*
   * O RELOGIO E CUMULATIVO DESDE A LOJA, e o docblock de `etaMinutes` no
   * schema foi reescrito para dizer isso. Todo leitor do campo mede
   * `dispatchedAt + etaMinutes`, e `dispatchedAt` e o instante em que a moto
   * saiu — o MESMO para as paradas desta ida. Gravar a perna isolada faria a
   * segunda casa prometer como se a moto teleportasse da loja ate la.
   * A duracao da perna sozinha continua em `routeDurationSec`, que e o que
   * anima o tracado.
   */
  let acumuladoSec = 0;
  return stops.map((parada, indice) => {
    const perna = indice === 0 ? firstLeg : measured.legs[indice][0];
    acumuladoSec += perna.durationSec;
    const etaCumulativo = Math.max(1, Math.round(acumuladoSec / 60));
    const ultima = indice === stops.length - 1;
    const idaDaLoja =
      indice === 0
        ? firstLeg.distanceMeters
        : (measured.outboundFromStore[indice]?.[0]?.distanceMeters ?? null);
    /*
     * `distanceMeters` SO QUANDO ESTA NULA, e sempre com a medicao propria
     * loja->casa. Ela e a distancia COBRADA, congelada na criacao — para o
     * pedido do link publico e a prova do que o cliente pagou. Nula significa
     * pedido que nasceu sem cotacao previa (balcao de filial sem coordenada
     * na epoca, canal do parceiro): ai o despacho e a primeira e unica
     * medicao que existe, e ele preenche.
     */
    const cobradaAgora =
      parada.distanceMeters == null && idaDaLoja != null
        ? { distanceMeters: idaDaLoja }
        : {};
    /*
     * A VOLTA E MEDIDA SO NA ULTIMA PARADA — E A PARADA DO MEIO DIZ ISSO
     * COM UM ZERO, NAO COM UM NULO (19/09/2026).
     *
     * A parada do meio nao tem retorno: dela o motoboy vai para a proxima
     * casa. Escrever uma volta ali afirmaria uma viagem que ninguem faz.
     *
     * O QUE O NULO CUSTAVA, e por isso ele saiu. `confirmReturn` resolve a
     * volta por `input.actualReturnMeters ?? returnDistanceMeters ??
     * distanceMeters ?? 0`. Numa coluna NULA o `??` ATRAVESSA e pousa em
     * `distanceMeters` — a ida cobrada —, e o operador que confere a volta
     * de uma parada do meio grava um retorno FANTASMA do tamanho da ida e um
     * `totalTravelMeters` de ida em dobro. Corrida loja -> A (5.000 m) ->
     * B (1.000 m) -> loja (6.000 m): 12.000 m rodados viram 10.000 m so em A
     * mais a conta de B. O motoboy recebe por uma volta que nao existiu, e e
     * dinheiro de verdade saindo do caixa do Luiz.
     *
     * ZERO NAO ATRAVESSA: `0 ?? x` e `0`. E o zero tambem e a verdade — a
     * volta desta parada mede zero metro. O nulo continua querendo dizer
     * "nao sei", e fica so onde ninguem mediu: as linhas nascidas antes
     * desta frente, onde a queda para `distanceMeters` e o acerto certo
     * (entrega sozinha, o motoboy foi e voltou).
     *
     * `totalTravelMeters` fica NULO na parada do meio de proposito, e
     * EXPLICITO: `travelledMeters` entao soma ida + 0 e acerta sozinho se a
     * ida cobrada for corrigida depois. Explicito porque a linha pode chegar
     * aqui carregando o total de uma corrida ANTERIOR (foi despachada, saiu
     * da corrida, voltou para a fila): sem esta escrita o total velho
     * sobreviveria e o entregador novo receberia a quilometragem do antigo.
     *
     * O PRECO, escrito porque e real: se a ULTIMA parada sair da corrida
     * depois do despacho (cancelada, ou o entregador retirado), a que virou
     * ultima continua com zero e a volta dela nao entra na conta —
     * subestima. E o lado seguro de errar, e a saida existe e e do operador:
     * `actualReturnMeters` no fecho do retorno.
     *
     * Quando o roteirizador nao devolve a volta, `returnGeometry` fica NULA
     * (nao ha tracado para inventar) e a distancia cai para a ida da loja —
     * a MESMA queda que `confirmReturn` ja faz.
     */
    const retorno = ultima
      ? {
          returnGeometry: returnLeg ? returnLeg.geometry : Prisma.DbNull,
          returnDistanceMeters: returnLeg?.distanceMeters ?? idaDaLoja,
          returnRouteDurationSec: returnLeg?.durationSec ?? perna.durationSec,
          totalTravelMeters:
            (parada.distanceMeters ?? idaDaLoja) == null
              ? null
              : (parada.distanceMeters ?? idaDaLoja ?? 0) +
                (returnLeg?.distanceMeters ?? idaDaLoja ?? 0),
        }
      : {
          returnGeometry: Prisma.DbNull,
          returnDistanceMeters: 0,
          returnRouteDurationSec: null,
          totalTravelMeters: null,
        };
    const codigo = codes[indice];
    /*
     * A PROVENIENCIA DA PERNA (Entregas V3 5.2): de onde ela sai (a loja ou
     * a parada anterior DESTA corrida), qual revisao do plano a gravou e a
     * coordenada da casa quando foi medida. E isso que deixa a leitura
     * recusar desenhar uma perna que comeca numa parada que saiu da corrida.
     */
    const anteriorNaCorrida = indice > 0 ? stops[indice - 1] : null;
    const proveniencia = {
      legFromKind: anteriorNaCorrida ? 'STOP' : 'STORE',
      legFromDeliveryId: anteriorNaCorrida?.id ?? null,
      legPlanRevision: 1,
      legTargetLatitude: parada.latitude,
      legTargetLongitude: parada.longitude,
      // A origem da volta: rua (mapbox/osrm) ou linha reta. Nula onde
      // nenhuma volta foi medida (parada do meio, ou sem resposta).
      returnRouteSource: ultima && returnLeg ? returnLeg.source : null,
    };
    return {
      id: parada.id,
      code: parada.code,
      customerName: parada.customerName,
      routeSeq: parada.routeSeq,
      attemptNo: parada.attemptNo,
      latitude: parada.latitude,
      longitude: parada.longitude,
      leg: {
        geometry: perna.geometry,
        source: perna.source,
        durationSec: perna.durationSec,
        distanceMeters: perna.distanceMeters,
      },
      etaMinutes: etaCumulativo,
      legMeters: perna.distanceMeters,
      legSource: perna.source,
      outboundMeters: idaDaLoja,
      chargedDistanceKept: parada.distanceMeters,
      data: {
        status: 'DISPATCHED' as const,
        dispatchedAt: now,
        // A ENTREGA SAI LIMPA. Hoje isto e no-op — `unassign` ja zera os
        // carimbos e nenhum outro caminho leva DISPATCHED de volta a ASSIGNED
        // —, e e de proposito que esteja nos DOIS lugares: quem sair para a
        // rua com relato de outra pessoa nasce mentindo no painel e no
        // portal, e o proximo caminho que devolver uma entrega para a fila
        // nao vai lembrar desta lista.
        ...COURIER_REPORT_RESET,
        // O codigo sai do sorteio ja decidido. Quando a regra nao exige, os
        // dois campos ficam NULOS de proposito: nulo quer dizer "nao exige".
        deliveryCode: codigo.exige ? sortearCodigoDaPorta() : null,
        deliveryCodeReason: codigo.motivo,
        version: { increment: 1 },
        // A TENTATIVA SOBE NA MESMA ESCRITA QUE GRAVA A CORRIDA (Entregas
        // V3): cada saida da loja e uma tentativa nova da mesma entrega, e
        // e esse numero que separa o relato da saida anterior do desta.
        // Incremento, e nao "1": a linha que voltou para a fila e sai de
        // novo ja carrega as saidas anteriores. Zero continua sendo legado.
        attemptNo: { increment: 1 },
        // A PERNA, e nao a ida da loja: e ela que desenha a linha continua.
        routeGeometry: perna.geometry,
        routeDurationSec: perna.durationSec,
        plannedLegMeters: perna.distanceMeters,
        plannedEtaMinutes: etaCumulativo,
        etaMinutes: etaCumulativo,
        ...cobradaAgora,
        routeSource: perna.source,
        routeChoiceIndex: perna.index,
        routeLabel: perna.label,
        routeCongestion: perna.congestion,
        routeComputedAt: now,
        ...retorno,
        ...proveniencia,
        // A posicao na corrida vem do plano da fila (ainda nao gravado).
        routeSeq: parada.routeSeq,
      } satisfies Prisma.DeliveryOrderUpdateInput,
    };
  });
}
