import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  BellRing,
  CalendarClock,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  CircleCheck,
  CreditCard,
  Handshake,
  MapPin,
  Motorbike,
  Phone,
  ShoppingBag,
  Store,
  Truck,
  UserX,
  UtensilsCrossed,
  Wine,
  X,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type ChannelCancellationQuota,
  type ChannelDisputeAlternative,
  type ChannelDisputeResponse,
  type KitchenTicketStatus,
  type Order,
} from "../../lib/api";
import { useOperationalChangeMotion } from "../../ui/use-operational-change-motion";
import {
  canOfferChannelDispatch,
  channelDispatchAlreadyConcluded,
  channelDispatchErrorKey,
  channelDispatchRefusal,
  channelOrderClosedByPartner,
  channelReadyRefusal,
  readySignalAllowedNow,
} from "./channel-dispatch-gate";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "../../lib/remote-data-state";
import {
  MAX_MONEY_INPUT_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { channelReadySignalApplies } from "../../kds/kds-pass-release";
import { ChannelCancellationChip } from "./ChannelCancellationChip";
import { useComandaPrint } from "./comanda-print-motion";
import { orderLinkPaymentStamp, orderLinkStampText } from "./link-payment";
import { OrderItemsList } from "./OrderItemsList";
import { OrderOriginBadge } from "./OrderOriginBadge";
import { OrderTimeline } from "./OrderTimeline";
import { orderIsCancellable, orderIsEditable } from "./order-edit";
import {
  leadClockParts,
  leadToneOf,
  situationClockOf,
  orderReadyAt,
  sinceText,
  type ClockParts,
} from "./order-clock";
import { orderPath } from "./order-path";
import {
  delaySpeechOf,
  orderDisputeOf,
  orderGroup,
  orderNextAction,
} from "./orders-next-action";
import { withOrderEditLocale } from "./order-edit-locale";
// O texto novo da coluna da acao ("Responda em") mora na parte da rota, e o
// aviso a 99Food com o artigo dela tambem (`partnerNoticeTranslator`).
import { partnerNoticeTranslator } from "./orders-queue-locale";

// A forma de pagamento do pedido feito no painel, com o texto dela sob demanda
// (`ordersEdit`): o "Novo pedido" grava, o detalhe do pedido mostra.
const PaymentIntentDetailRow = lazy(
  withOrderEditLocale(() =>
    import("./PaymentIntentField").then((module) => ({
      default: module.PaymentIntentDetailRow,
    })),
  ),
);
// O que a conta de fato recebeu (L2-9), no mesmo pedaco e com o mesmo texto.
const BillReceivedLine = lazy(
  withOrderEditLocale(() =>
    import("./PaymentIntentField").then((module) => ({
      default: module.BillReceivedLine,
    })),
  ),
);

/** Quantos itens a comanda mostra antes do "+N itens". */
const ITEMS_ON_PAPER = 4;

/*
 * TELA BAIXA (PR 3.4, decisao A4 do dono, 13/11/2026): ate 819 px de
 * altura, com 1280 px ou mais de largura, o papel mostra 3 itens e anuncia o
 * resto, quando o resto e de 2 itens ou mais ("+1 item" mede o mesmo que a
 * linha que ele esconde). A mesma consulta das folhas (orders-v3.css e
 * orders-workbench.css; o contrato da faixa unica compara as tres).
 */
const SHORT_SCREEN_QUERY = "(min-width: 1280px) and (max-height: 819px)";
const ITEMS_ON_SHORT_PAPER = 3;
/** Um `MediaQueryList` por janela: o detalhe re-renderiza a cada segundo. */
let shortScreenList: { win: Window; list: MediaQueryList } | null = null;
function shortScreenQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return null;
  if (shortScreenList?.win !== window)
    shortScreenList = { win: window, list: window.matchMedia(SHORT_SCREEN_QUERY) };
  return shortScreenList.list;
}
function subscribeShortScreen(onChange: () => void) {
  const query = shortScreenQuery();
  if (!query) return () => {};
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function readShortScreen() {
  return shortScreenQuery()?.matches ?? false;
}
/** Quantos itens o papel mostra fechado. */
function itemsOnPaper(total: number, shortScreen: boolean): number {
  if (!shortScreen) return ITEMS_ON_PAPER;
  return total - ITEMS_ON_SHORT_PAPER >= 2 ? ITEMS_ON_SHORT_PAPER : ITEMS_ON_PAPER;
}
const readShortScreenOnServer = () => false;

/** Conta de balcao e retirada que ainda espera pagamento (#21). */
const RECEIVABLE_BILL = new Set(["OPEN", "PAYMENT_REQUESTED", "PARTIALLY_PAID"]);
import {
  activeOrderStatuses,
  CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
  channelAcceptanceDeadlineMs,
  formatOrderMoney,
  formatOrderTime,
  formatScheduleWhen,
  getOrderElapsedMinutes,
  getOrderItemsCount,
  getOrderScheduledStart,
  getOrderTableLabel,
  getOrderTotalCents,
  isOrderCritical,
  isOrderLate,
  orderChannelLabel,
  orderStatusLabel,
  channelReceivedAt,
  readChannelFulfillmentNote,
  readChannelNoteFacts,
  shortOrderId,
} from "./orders.utils";
import {
  acceptanceSlaSecondsOf,
  isMarketplaceOrigin,
  isPartnerDelivery,
  partnerTranslator,
} from "../../lib/channel-origin.js";

const billStatusKey: Record<string, string> = {
  OPEN: "orders.detail.billStatus.open",
  PAYMENT_REQUESTED: "orders.detail.billStatus.requested",
  PARTIALLY_PAID: "orders.detail.billStatus.partiallyPaid",
  PAID: "orders.detail.billStatus.paid",
  CLOSED: "orders.detail.billStatus.closed",
  CANCELLED: "orders.detail.billStatus.cancelled",
};

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

/**
 * Status em que o pedido do iFood JA ACEITO ainda pode ser cancelado NO
 * PARCEIRO (POST /channel-orders/:id/cancel). Espelho da lista branca do
 * backend: DRAFT e recusa, entregue/cancelado e terminal.
 */
const CHANNEL_CANCELLABLE_STATUSES: ReadonlySet<Order["status"]> = new Set<
  Order["status"]
>(["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"]);

/**
 * Eventos DELIVERY confirmados no polling do iFood (case por FULLCODE — os
 * codigos curtos nao estao todos confirmados na doc). Evento fora do mapa
 * aparece cru em vez de sumir: uma linha estranha e melhor que um buraco na
 * historia da entrega.
 */
const logisticsEventKeys: Record<string, string> = {
  ASSIGN_DRIVER: "orders.channelLogistics.events.assignDriver",
  GOING_TO_ORIGIN: "orders.channelLogistics.events.goingToOrigin",
  ARRIVED_AT_ORIGIN: "orders.channelLogistics.events.arrivedAtOrigin",
  COLLECTED: "orders.channelLogistics.events.collected",
  ARRIVED_AT_DESTINATION: "orders.channelLogistics.events.arrivedAtDestination",
  DELIVERY_DRIVER_DEALLOCATED:
    "orders.channelLogistics.events.driverDeallocated",
  DELIVERY_RETURNING_TO_ORIGIN:
    "orders.channelLogistics.events.returningToOrigin",
  DELIVERY_RETURNED_TO_ORIGIN:
    "orders.channelLogistics.events.returnedToOrigin",
  DELIVERY_ADDRESS_CHANGE_REQUESTED:
    "orders.channelLogistics.events.addressChangeRequested",
  DELIVERY_PICKUP_CODE_REQUESTED:
    "orders.channelLogistics.events.pickupCodeRequested",
  DELIVERY_DROP_CODE_REQUESTED:
    "orders.channelLogistics.events.dropCodeRequested",
  DELIVERY_PICKUP_CODE_VALIDATION_SUCCESS:
    "orders.channelLogistics.events.pickupCodeValidated",
  DELIVERY_DROP_CODE_VALIDATION_SUCCESS:
    "orders.channelLogistics.events.dropCodeValidated",
  // O parceiro RECUSOU o cancelamento que a recusa local pediu: o pedido
  // esta CANCELLED aqui e VIVO la — sem rotulo, a linha crua passa batida.
  CANCELLATION_REQUEST_FAILED:
    "orders.channelLogistics.events.cancellationRequestFailed",
  // Os PEDIDOS de cancelamento (antes so confirmados no polling e perdidos):
  // o nosso (eco do parceiro ou sintetico do diario), o do cliente pelo app
  // e o da logistica do iFood. Sem rotulo, o operador descobre pelo CAN.
  CANCELLATION_REQUESTED: "orders.channelLogistics.events.cancellationRequested",
  CONSUMER_CANCELLATION_REQUESTED:
    "orders.channelLogistics.events.consumerCancellationRequested",
  DELIVERY_CANCELLATION_REQUESTED:
    "orders.channelLogistics.events.deliveryCancellationRequested",
  CONSUMER_CANCELLATION_ACCEPTED:
    "orders.channelLogistics.events.consumerCancellationAccepted",
  CONSUMER_CANCELLATION_DENIED:
    "orders.channelLogistics.events.consumerCancellationDenied",
  // 99Food (orderPartialCancel): o evento nao diz quais itens.
  ORDER_PARTIALLY_CANCELLED:
    "orders.channelLogistics.events.orderPartiallyCancelled",
  // O CAN do parceiro tambem entra na linha do tempo do vinculo
  // (ORDER_TIMELINE_FULLCODES no backend). Sem rotulo, o ultimo evento de todo
  // pedido cancelado pelo iFood era o enum cru em caixa alta.
  CANCELLED: "orders.channelLogistics.events.cancelled",
};

function logisticsEventLabel(t: Translator, fullCode: string) {
  const key = logisticsEventKeys[fullCode];
  return key ? t(key) : fullCode.replaceAll("_", " ");
}

/** Eventos que encerram ou pedem o encerramento: o ponto da linha e danger. */
function isCancellationEvent(fullCode: string) {
  return fullCode === "CANCELLED" || fullCode.includes("CANCELLATION");
}

/**
 * STATUS DA COMANDA DE CADA PRACA, traduzido e com tom. A lista de producao
 * imprimia `ticket.status` cru ("IN PREPARATION", "CANCELLED") em caixa alta.
 * Record exaustivo: um status novo no tipo quebra o typecheck aqui, em vez de
 * vazar cru de novo.
 */
const ticketStatusKeys: Record<KitchenTicketStatus, string> = {
  OPEN: "orders.ticketStatus.open",
  IN_PREPARATION: "orders.ticketStatus.inPreparation",
  READY: "orders.ticketStatus.ready",
  DELIVERED: "orders.ticketStatus.delivered",
  CANCELLED: "orders.ticketStatus.cancelled",
};

const ticketStatusTones: Record<KitchenTicketStatus, string> = {
  OPEN: "info",
  IN_PREPARATION: "warning",
  READY: "success",
  DELIVERED: "done",
  CANCELLED: "cancelled",
};

/** Comanda que ainda tem trabalho na praca: so ela justifica "Ver cozinha". */
const LIVE_TICKET_STATUSES: ReadonlySet<KitchenTicketStatus> =
  new Set<KitchenTicketStatus>(["OPEN", "IN_PREPARATION", "READY"]);

/** Nome mascarado pelo parceiro ("****"): nao e nome, e ausencia de nome. */
function isMaskedCustomerName(value: string) {
  return value.length > 0 && /^[*\s.]+$/.test(value);
}

const courierVehicleKeys: Record<string, string> = {
  MOTORCYCLE: "orders.channelLogistics.vehicle.motorcycle",
  BICYCLE: "orders.channelLogistics.vehicle.bicycle",
  CAR: "orders.channelLogistics.vehicle.car",
};

function courierVehicleLabel(t: Translator, vehicleType: string | null) {
  if (!vehicleType) return null;
  const key = courierVehicleKeys[vehicleType];
  return key ? t(key) : vehicleType;
}

/**
 * Cenarios da Plataforma de Negociacao confirmados na doc do parceiro.
 * Cenario fora do mapa aparece cru — inventar semantica para um cenario novo
 * do iFood seria pior que mostrar o codigo.
 */
const disputeScenarioKeys: Record<string, string> = {
  AFTER_DELIVERY: "orders.channelDispute.scenario.afterDelivery",
  AFTER_DELIVERY_PARTIALLY:
    "orders.channelDispute.scenario.afterDeliveryPartially",
  PREPARATION_TIME: "orders.channelDispute.scenario.preparationTime",
  DELAY: "orders.channelDispute.scenario.delay",
  // 99Food (orderRefundApply): o cliente pediu reembolso depois de concluido.
  REFUND: "orders.channelDispute.scenario.refund",
};

function disputeScenarioLabel(t: Translator, scenario: string | null) {
  if (!scenario) return t("orders.channelDispute.scenario.unknown");
  const key = disputeScenarioKeys[scenario];
  return key ? t(key) : scenario.replaceAll("_", " ");
}

/*
 * O QUE O SILENCIO DECIDE (`metadata.timeoutAction`).
 *
 * A tela mostrava o relogio correndo e nada mais: deixar vencer podia
 * significar aceitar o cancelamento (e reembolsar) ou rejeita-lo — desfechos
 * financeiros OPOSTOS. Os dois codigos conhecidos ganham frase; qualquer
 * outro aparece CRU, como o cenario desconhecido ja faz, porque inventar
 * texto para um codigo novo do iFood seria pior que mostrar o codigo.
 */
const disputeTimeoutKeys: Record<string, string> = {
  ACCEPT_CANCELLATION: "orders.channelDispute.timeoutAccept",
  REJECT_CANCELLATION: "orders.channelDispute.timeoutReject",
};

function disputeTimeoutLabel(t: Translator, action: string | null | undefined) {
  if (!action) return null;
  const key = disputeTimeoutKeys[action];
  return key
    ? t(key)
    : t("orders.channelDispute.timeoutUnknown", {
        action: action.replaceAll("_", " "),
      });
}

/**
 * A COTA DO MOTIVO, ao lado do proprio motivo (03/09/2026).
 *
 * O iFood aceita no maximo 5 cancelamentos com o MESMO codigo a cada 12 h e
 * IGNORA a partir do sexto — sem erro util, o pedido simplesmente segue vivo
 * la com o cliente esperando. A tela nao dizia nada disso: o operador
 * escolhia no escuro e descobria o teto pelo pior caminho. Agora o numero
 * anda junto do motivo, o aviso aparece na quarta (quando ainda da para
 * trocar de codigo) e o esgotado fica visivelmente fora de jogo.
 *
 * Cota ausente (backend antigo) nao imprime nada: silencio e melhor que um
 * numero inventado sobre o limite de outra pessoa.
 */
function CancellationQuotaNote({
  quota,
  t,
}: {
  quota?: ChannelCancellationQuota;
  t: Translator;
}) {
  if (!quota) return null;
  if (quota.exhausted) {
    return (
      <em className="order-reject-reason__quota is-blocked">
        {quota.resetsAt
          ? t("orders.review.quotaExhausted", {
              at: formatOrderTime(quota.resetsAt),
            })
          : t("orders.review.quotaExhaustedNoDate")}
      </em>
    );
  }
  if (quota.warning) {
    return (
      <em className="order-reject-reason__quota is-warning">
        {t("orders.review.quotaWarning")}
      </em>
    );
  }
  // Cota intocada nao merece ruido: so quem ja gastou alguma tentativa
  // precisa saber quantas sobraram.
  if (quota.used === 0) return null;
  return (
    <em className="order-reject-reason__quota">
      {t("orders.review.quotaRemaining", {
        remaining: quota.remaining,
        max: quota.maxPerCode,
      })}
    </em>
  );
}

const paymentMethodKeys: Record<string, string> = {
  CREDIT: "orders.channelPayment.method.credit",
  DEBIT: "orders.channelPayment.method.debit",
  CASH: "orders.channelPayment.method.cash",
  PIX: "orders.channelPayment.method.pix",
  MEAL_VOUCHER: "orders.channelPayment.method.mealVoucher",
  FOOD_VOUCHER: "orders.channelPayment.method.foodVoucher",
};

function paymentMethodLabel(t: Translator, method: string | null) {
  if (!method) return t("orders.channelPayment.brandFallback");
  const key = paymentMethodKeys[method];
  return key ? t(key) : method.replaceAll("_", " ");
}

/**
 * Tipos de contraproposta que o BACKEND traduz para o parceiro. Alternativa
 * de outro tipo (BENEFIT...) aparece como informacao, nunca como botao: um
 * botao que sempre devolve 400 e pior que nenhum botao.
 */
const DISPUTE_REFUND_TYPE = "REFUND";
const DISPUTE_TIME_TYPE = "ADDITIONAL_TIME";

function disputeAlternativeOf(
  alternatives: readonly ChannelDisputeAlternative[],
  type: string,
) {
  return alternatives.find((entry) => entry.type === type) ?? null;
}

/** Estados do cancelamento pedido pelo CLIENTE que viram frase na tela. */
const consumerCancellationStateKeys: Record<string, string> = {
  DECISION_SENT: "orders.consumerCancel.decisionSent",
  DECISION_REFUSED: "orders.consumerCancel.decisionRefused",
  ACCEPTED: "orders.consumerCancel.accepted",
  DENIED: "orders.consumerCancel.denied",
  EXPIRED: "orders.consumerCancel.expired",
};

/** mm:ss ate o prazo — depois dele o iFood decide sozinho. */
function disputeCountdown(expiresAtMs: number, nowMs: number) {
  const seconds = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/*
 * A2 (Onda 3): O QUE CADA `data-focus` ESCONDE NA COLUNA DA ACAO. Espelho do
 * bloco `data-focus` de orders-v3.css: cada item e o resto do seletor depois
 * de `.orders-center .order-action[data-focus="<modo>"] `. O contrato em
 * `lib/orders-detail-foco.behavior.test.mjs` compara as duas listas. Lista, e
 * nao `checkVisibility()`, porque o jsdom nao calcula `display` de folha.
 */
const ACTION_FOCUS_HIDDEN: Record<string, readonly string[]> = {
  form: [
    ".order-action-lead",
    ".order-path",
    ".order-production-card",
    ".order-detail-body > .channel-ready",
    ".order-detail-body > .order-detail-section.channel-live-strip",
    ".order-timeline",
    "> .order-action-foot",
  ],
  decision: [
    ".order-production-card",
    ".order-detail-body > .channel-ready",
    ".order-detail-body > .order-detail-section.channel-live-strip",
    ".order-timeline",
    "> .order-action-foot",
  ],
  locked: [
    ".order-detail-body > .order-detail-section.channel-live-strip",
    ".order-timeline",
  ],
};

function hiddenByActionFocus(column: HTMLElement, mode: string, node: Element) {
  return (ACTION_FOCUS_HIDDEN[mode] ?? []).some((rest) =>
    Array.from(
      column.querySelectorAll(rest.startsWith(">") ? `:scope ${rest}` : rest),
    ).some((hidden) => hidden.contains(node)),
  );
}

export function OrderDetailPanel({
  token,
  order,
  loading,
  canCancel,
  canEdit,
  onEdit,
  cancelling,
  canReview,
  canSignalReady,
  canConfirmDelivery,
  canDispatch,
  remoteAuthorityKnown,
  reviewing,
  actionError = null,
  landing = null,
  onDismissActionError,
  onAccept,
  onReject,
  onCancel,
  onCancelChannel,
  onOpenTable,
  onGoToKitchen,
  onGoToBar,
  onGoToBilling,
  onGoToDelivery,
  onOpenBill,
  onClose,
  now,
}: {
  token: string | null;
  order: Order | null;
  loading: boolean;
  /**
   * `order.item.cancel`. Gate de TUDO que recusa ou responde disputa: o
   * backend exige esta permissao em `reject`, `cancellation-reasons` e
   * `disputes/:id/respond`, e sem o gate a tela oferecia botoes que so
   * devolviam 403 — com o SLA de 8 minutos correndo.
   */
  canCancel: boolean;
  cancelling: boolean;
  /** `order.send_to_kitchen`: aceitar pedido de canal. */
  canReview: boolean;
  /** `order.notify_ready`: avisar o canal que o pedido esta pronto. */
  canSignalReady: boolean;
  /** `delivery.deliver`: confirmar o codigo conclui a entrega no parceiro. */
  canConfirmDelivery: boolean;
  /**
   * `delivery.dispatch`: "saiu para entrega" do pedido do iFood com frota
   * propria — o mesmo ato (e a mesma permissao) do despacho na Central.
   */
  canDispatch: boolean;
  /** Autoridade da lista + detalhe, comprovada pelo pai via REST. */
  remoteAuthorityKnown: boolean;
  reviewing: boolean;
  /**
   * O QUE DEU ERRADO NESTE PEDIDO — estado, nao aviso.
   *
   * Aceite, recusa e cancelamento falhavam num cartao flutuante que sumia em
   * 6 s no canto da tela. O dono reprovou a pilha de cartoes ("nao pode poluir
   * a tela assim"), e havia um motivo alem do visual: sao decisoes com
   * dinheiro atras, e um aviso que se apaga deixa o operador sem saber se o
   * comando saiu. Aqui o erro e uma FAIXA presa a barra de acao do proprio
   * pedido, que so sai quando ele age ou a dispensa.
   */
  actionError?: string | null;
  /** O pouso do novo pedido (troco, falta receber), enquanto ele esta aberto. */
  landing?: { tone: "ok" | "warn"; text: string } | null;
  onDismissActionError?: () => void;
  onAccept: () => Promise<boolean>;
  onReject: (reason: string, cancellationCode?: string) => Promise<boolean>;
  onCancel: (reason: string) => Promise<boolean>;
  /** Editar o pedido sem mesa ja enviado (Pedidos abre o `EditOrderModal`). */
  canEdit?: boolean;
  onEdit?: (order: Order) => void;
  /**
   * Cancelar pedido do iFood JA ACEITO, pelo parceiro: o codigo e obrigatorio
   * (vem da mesma lista dinamica da recusa). Nunca `onCancel` para iFood —
   * aquele cancela so aqui e deixa o pedido vivo no marketplace.
   */
  onCancelChannel: (
    reason: string,
    cancellationCode: string,
  ) => Promise<boolean>;
  onOpenTable: (tableId: string) => void;
  onGoToKitchen: () => void;
  onGoToBar: () => void;
  onGoToBilling: () => void;
  /**
   * Abre a Central de Rotas (Rotas & Entregas). So chega quando a secao e
   * alcancavel; sem ele o atalho nao aparece.
   */
  onGoToDelivery?: () => void;
  /**
   * Abre a conta em Contas, onde o pagamento e registrado. So chega com
   * `bill.payment.register` (Pedidos decide).
   */
  onOpenBill?: (billId: string) => void;
  onClose: () => void;
  /**
   * O relogio da fila (Pedidos bate 1 s ou 30 s). O numero grande da acao
   * le o mesmo instante que a linha do pedido: duas leituras do mesmo pedido
   * nunca discordam. Sem ele, o relogio proprio do painel.
   */
  now?: number;
}) {
  const { t: plainT } = useTranslation();
  // Pedido da 99Food: os textos de canal saem com o nome dela, e o aviso do
  // pronto e da saida para entrega com o artigo dela ("Avisando a 99Food...",
  // "99Food avisada"), pelas chaves proprias da parte da rota. Fora dela `t`
  // e o proprio `plainT`.
  const t = partnerTranslator(
    partnerNoticeTranslator(plainT, order?.origin),
    order?.origin,
  );
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  // Ref atualizada em todo render: callbacks antigos nao podem conservar a
  // autoridade que existia quando o modal foi aberto.
  const cancelAuthorityRef = useRef(false);
  const channelAuthorityRef = useRef(false);
  const readyAuthorityRef = useRef(false);
  const deliveryConfirmAuthorityRef = useRef(false);
  const dispatchAuthorityRef = useRef(false);

  /*
   * A FAIXA DE ERRO TEM DE CHEGAR AO OLHO.
   *
   * O painel rola por dentro (styles.css: `max-height: calc(100vh - 276px)`
   * com `overflow-y: auto`) e a barra de acao e o ULTIMO elemento dele. Num
   * pedido comprido — seis itens, logistica, pagamento, linha do tempo — a
   * faixa do erro nascia ABAIXO DA DOBRA e nada a trazia para a vista: medido
   * em navegador a 1440x900. O operador clicava "Cancelar no iFood", o
   * parceiro recusava, e a recusa (que e decisao sobre dinheiro) ficava
   * invisivel.
   *
   * Sao duas curas, de proposito. A barra mora no BLOCO DO TOPO
   * (`.order-detail-top`, preso ao topo do painel por `position: sticky` em
   * orders-v3.css), junto do cabecalho — como no mockup aprovado. A barra
   * presa no FUNDO (12/09) deixava 18px de conteudo pintado por baixo dela e
   * abria o formulario de motivo abaixo da dobra. Este efeito e o cinto: se
   * alguma cascata derrubar o sticky, o erro ainda e trazido ao olho.
   * `block: "nearest"` rola o minimo necessario; sem `behavior`, e
   * instantaneo, entao nao compete com movimento reduzido.
   */
  const actionErrorRef = useRef<HTMLParagraphElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const actionRef = useRef<HTMLElement | null>(null);
  // O foco a entregar depois do proximo render: "form" (o formulario que
  // acabou de abrir) ou "back:<quem abriu>" (o Voltar).
  const pendingFocusRef = useRef<string | null>(null);
  // A disputa respondida fecha o formulario: o foco vai para a coluna, nao
  // volta ao botao que abriu.
  const disputeSentRef = useRef(false);
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    const column = actionRef.current;
    if (!column) return;
    // Depois de um envio que fecha o formulario, o foco pousa na propria
    // coluna da acao (o botao clicado sumiu com o formulario).
    if (pending === "column") {
      column.focus();
      return;
    }
    const target = pending.startsWith("back:")
      ? column.querySelector<HTMLElement>(
          `[data-focus-return="${pending.slice(5)}"]`,
        )
      : column.querySelector<HTMLElement>("[data-focus-start]");
    target?.focus();
  });
  useEffect(() => {
    if (!actionError) return;
    actionErrorRef.current?.scrollIntoView({ block: "nearest" });
  }, [actionError]);
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState("");
  const [showReject, setShowReject] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectDetail, setRejectDetail] = useState("");
  // `showReject` abre o formulario de motivos nos DOIS fluxos — recusa do
  // rascunho e cancelamento do pedido ja aceito — de proposito: e o MESMO
  // formulario (lista dinamica + detalhe), e qual dos dois aparece e decidido
  // pelo status do pedido (DRAFT recusa; aceito cancela no parceiro), que
  // nunca e os dois ao mesmo tempo.
  const [rejectCode, setRejectCode] = useState<string | null>(null);
  const [showPickupCheck, setShowPickupCheck] = useState(false);
  const [pickupInput, setPickupInput] = useState("");
  const [showDropConfirm, setShowDropConfirm] = useState(false);
  const [dropInput, setDropInput] = useState("");
  const [trackingRequested, setTrackingRequested] = useState(false);
  // "Entendi" do aviso de sem corrida: vale para ESTE pedido enquanto o
  // painel esta aberto (a linha da fila continua dizendo "Sem corrida").
  const [noRunDismissedFor, setNoRunDismissedFor] = useState<string | null>(null);
  const [disputeMode, setDisputeMode] = useState<
    "REFUND" | "ADDITIONAL_TIME" | "REJECT" | "ACCEPT" | null
  >(null);
  const [refundInput, setRefundInput] = useState("");
  const [minutesInput, setMinutesInput] = useState("");
  // Motivo da REJEICAO da disputa: o parceiro EXIGE {reason} no reject (400
  // sem ele), entao rejeitar sem coletar motivo nunca chegaria valido la.
  const [disputeRejectInput, setDisputeRejectInput] = useState("");
  // Motivo do ACEITE: quando o HANDSHAKE_DISPUTE traz
  // `acceptCancellationReasons`, a doc EXIGE `reason` entre os codigos DAQUELA
  // disputa — aceitar sem escolher voltaria 400 com o prazo correndo.
  const [disputeAcceptCode, setDisputeAcceptCode] = useState<string | null>(
    null,
  );
  const [disputeAcceptDetail, setDisputeAcceptDetail] = useState("");
  const [nowTs, setNowTs] = useState(() => Date.now());
  // A comanda mostra quatro itens e ANUNCIA o resto ("+N itens"); aberta,
  // a coluna da comanda rola. Por pedido: trocar de pedido fecha a lista.
  const [itemsExpanded, setItemsExpanded] = useState(false);
  const shortScreen = useSyncExternalStore(
    subscribeShortScreen,
    readShortScreen,
    readShortScreenOnServer,
  );

  const orderId = order?.id ?? null;
  useEffect(() => {
    if (!orderId || !window.matchMedia("(min-width: 761px) and (max-height: 700px)").matches) return;
    // Somente a troca explicita de pedido revela a area ampliada da janela
    // baixa. Atualizacoes do mesmo pedido nao roubam a posicao de leitura.
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [orderId]);
  // A comanda imprime a cada pedido ESCOLHIDO (Onda 3, decisao A10).
  const sheetRef = useComandaPrint<HTMLDivElement>(orderId);
  // Marketplace (iFood ou 99Food): o parceiro e dono do ciclo do pedido.
  const isMarketplaceOrder = isMarketplaceOrigin(order?.origin);
  // Recusa e cancelamento NO PARCEIRO exigem um motivo da lista dele, para
  // todo marketplace (iFood e 99Food). Para o iFood e o mesmo que
  // `isIfoodOrder`. Na 99Food o motivo 1080 ("Outro motivo") exige texto: o
  // portal dela pede que nunca va em branco.
  const usesPartnerReasons = isMarketplaceOrder;
  const partnerReasonNeedsDetail =
    order?.origin === "NINETYNINE_FOOD" && rejectCode === "1080";
  // "Canal" aqui significa marketplace COM vinculo (ChannelOrderLink) — hoje,
  // so o iFood. PUBLIC_LINK e a loja propria: por desenho nao existe vinculo e
  // o GET /channel-orders/:id/logistics responde 404 — consultar pintaria um
  // erro permanente em toda venda do link publico e encheria o log de 404.
  const isChannelOrder =
    Boolean(order?.origin) &&
    order?.origin !== "INTERNAL" &&
    order?.origin !== "PUBLIC_LINK";

  // A chave e invalidada pelo roteador realtime em todo `order.*` (o backend
  // emite `order.updated` pos-commit quando courier/timeline mudam). Mesmo
  // assim o polling W/2 fica de retaguarda: a autoridade abaixo usa
  // staleAfterMs de 60s e silencio de eventos nao pode revogar comandos.
  const logisticsQuery = useQuery({
    queryKey: ["channel-orders", "logistics", orderId],
    queryFn: () =>
      api.fetchChannelOrderLogistics(token as string, orderId as string),
    enabled: Boolean(token && orderId) && isChannelOrder,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const logisticsState = isChannelOrder
    ? deriveRemoteDataState({
        signals: [logisticsQuery],
        hasData: logisticsQuery.data != null,
        isEmpty: logisticsQuery.isSuccess && logisticsQuery.data == null,
        online,
        staleAfterMs: 60_000,
      })
    : "ready-empty";
  const logisticsAuthorityKnown =
    !isChannelOrder || isRemoteAuthorityKnown(logisticsState);
  const channelCommandAuthorityKnown =
    remoteAuthorityKnown && logisticsAuthorityKnown;
  channelAuthorityRef.current = channelCommandAuthorityKnown;
  cancelAuthorityRef.current = canCancel && channelCommandAuthorityKnown;
  readyAuthorityRef.current = canSignalReady && channelCommandAuthorityKnown;
  deliveryConfirmAuthorityRef.current =
    canConfirmDelivery && channelCommandAuthorityKnown;
  dispatchAuthorityRef.current = canDispatch && channelCommandAuthorityKnown;
  // 403/404/409 sao vereditos autoritativos: mesmo que o React Query ainda
  // retenha um payload anterior, ele nao pode continuar exposto como atual.
  // Falhas de disponibilidade preservam o snapshot como stale e a boundary
  // avisa explicitamente que nenhum comando de canal esta autorizado.
  const logisticsCanBeDisplayed =
    isRemoteAuthorityKnown(logisticsState) ||
    logisticsState === "stale-refetch" ||
    logisticsState === "offline-stale";
  const logistics = logisticsCanBeDisplayed
    ? (logisticsQuery.data ?? null)
    : null;

  const pickupCheck = useMutation({
    mutationFn: (code: string) => {
      if (!channelAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.validatePickupCode(token as string, orderId as string, code);
    },
  });
  const dropVerify = useMutation({
    mutationFn: (code: string) => {
      if (!deliveryConfirmAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.verifyDeliveryCode(token as string, orderId as string, code);
    },
  });

  // A lista de motivos vem SEMPRE da API do parceiro — os codigos mudam por
  // pedido e por horario, e exibir motivo que o iFood nao aceita agora reprova
  // a homologacao. staleTime ZERO: cada abertura do formulario pergunta de
  // novo. Os motivos validos para um pedido aceito nao sao os mesmos do
  // rascunho, e uma lista de 30s atras podia ser a do outro estado — por
  // isso o status tambem entra na chave: se o pedido mudar de estado com o
  // formulario aberto, a lista e refeita em vez de servir a do estado antigo.
  const reasonsQuery = useQuery({
    queryKey: [
      "channel-orders",
      "cancellation-reasons",
      orderId,
      order?.status ?? null,
    ],
    queryFn: () => {
      if (!cancelAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.fetchChannelCancellationReasons(
        token as string,
        orderId as string,
      );
    },
    // `canCancel` no gate: o GET tambem exige `order.item.cancel`, e sem
    // isto a tela pedia a lista, recebia 403 e mostrava "nao foi possivel
    // carregar os motivos" com um "Tentar de novo" que nunca funcionaria.
    enabled:
      Boolean(token && orderId) && usesPartnerReasons && showReject && canCancel,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const cancellationReasons = canCancel ? (reasonsQuery.data ?? []) : [];

  // Agendamento congelado no espelho: enquanto preparationStartAt esta no
  // futuro, NADA nesta tela empurra o pedido para producao nem avisa "pronto"
  // — o SLA do agendado conta a partir dessa hora, nao da chegada.
  const schedule = logistics?.schedule ?? null;
  const isScheduled = schedule?.orderTiming === "SCHEDULED";
  const preparationNotDue = Boolean(
    isScheduled &&
    schedule?.preparationStartAt &&
    Date.parse(schedule.preparationStartAt) > nowTs,
  );

  // Os codigos de cancelamento que ja bateram (ou quase) o teto do iFood nas
  // ultimas 12 h. Lista vazia num dia normal — o aviso so existe quando ha o
  // que avisar, e ele aparece ANTES de o operador abrir o formulario.
  const cancellationQuotaBlocked = (logistics?.cancellationQuota ?? []).filter(
    (quota) => quota.exhausted,
  );

  const dispute = logistics?.dispute ?? null;
  const disputeExpiresMs = dispute?.expiresAt
    ? Date.parse(dispute.expiresAt)
    : null;
  const disputeExpired = disputeExpiresMs !== null && disputeExpiresMs <= nowTs;
  // Os botoes vem das ALTERNATIVAS que o proprio HANDSHAKE_DISPUTE trouxe —
  // nunca de uma tabela por cenario: um cenario novo do parceiro, ou um
  // antigo com outra oferta, mostrava botao que so devolvia 400 ou escondia
  // a contraproposta que existia. Aceitar e rejeitar existem sempre.
  const disputeAlternatives = dispute?.alternatives ?? [];
  // A lista de motivos do ACEITE e SEMPRE a do evento. Vazia => aceite direto.
  const disputeAcceptReasons = dispute?.acceptReasons ?? [];
  const disputeTimeoutText = disputeTimeoutLabel(t, dispute?.timeoutAction);
  const refundAlternative = disputeAlternativeOf(
    disputeAlternatives,
    DISPUTE_REFUND_TYPE,
  );
  const timeAlternative = disputeAlternativeOf(
    disputeAlternatives,
    DISPUTE_TIME_TYPE,
  );
  const unsupportedAlternatives = disputeAlternatives.filter(
    (entry) =>
      entry.type !== DISPUTE_REFUND_TYPE && entry.type !== DISPUTE_TIME_TYPE,
  );

  // O cancelamento pedido pelo CLIENTE e a resposta da loja: o estado vem
  // do backend (a mesma funcao que a rota de decisao le) — a tela nunca o
  // deduz da linha do tempo.
  const consumerCancellation = logistics?.consumerCancellation ?? null;
  const consumerExpiresMs = consumerCancellation?.expiresAt
    ? Date.parse(consumerCancellation.expiresAt)
    : null;

  const paymentMethods = logistics?.payment?.methods ?? [];
  const benefits = logistics?.benefits ?? [];
  const customerDocument = logistics?.customerDocument ?? null;
  const hasChannelPayment =
    paymentMethods.length > 0 ||
    benefits.length > 0 ||
    customerDocument !== null;

  // Observacoes da ENTREGA vivem so na nota do pedido (`Obs.:`): separadas
  // aqui para ganhar secao propria; o resto da nota segue no cartao.
  const channelNote = readChannelFulfillmentNote(order?.fulfillmentNote);
  const fulfillmentNoteRest = isChannelOrder
    ? channelNote.rest
    : (order?.fulfillmentNote ?? null);

  // Relogio de 1s SO enquanto ha prazo correndo (disputa, agendado ou o
  // cancelamento do cliente com prazo) — e o que anima o contador regressivo
  // sem custar um re-render por segundo em todo pedido comum.
  const needsClock =
    Boolean(dispute) || isScheduled || consumerExpiresMs !== null;
  useEffect(() => {
    if (!needsClock) return;
    setNowTs(Date.now());
    const timer = window.setInterval(() => setNowTs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [needsClock]);

  const disputeRespond = useMutation({
    mutationFn: ({
      disputeId,
      response,
    }: {
      disputeId: string;
      response: ChannelDisputeResponse;
    }) => {
      if (!cancelAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.respondChannelDispute(token as string, disputeId, response);
    },
    onSuccess: () => {
      // Respondida, o formulario fecha: aberto, ele seguraria o foco da
      // coluna (relogio, caminho e o proximo passo escondidos) sem mais nada
      // a decidir.
      disputeSentRef.current = true;
      pendingFocusRef.current = "column";
      setDisputeMode(null);
      // Pos-resposta o backend grava status/respondedBy — a logistica e a
      // lista de disputas da central precisam refletir na hora.
      void queryClient.invalidateQueries({ queryKey: ["channel-orders"] });
    },
  });
  // Sucesso amarrado a ESTA disputa: um "respondida" da disputa do pedido
  // anterior sobre a disputa atual autorizaria ignorar um prazo real.
  const disputeAnswered =
    disputeRespond.isSuccess &&
    disputeRespond.variables?.disputeId === dispute?.disputeId;

  function respondDispute(response: ChannelDisputeResponse) {
    if (!dispute || disputeExpired) return;
    if (!cancelAuthorityRef.current) return;
    disputeRespond.mutate({ disputeId: dispute.disputeId, response });
  }

  // Dinheiro digitado vira CENTAVOS INTEIROS aqui. Entrada invalida continua
  // invalida: nunca e reinterpretada como zero nem enviada ao parceiro.
  const refundMaxCents = refundAlternative?.maxAmountCents ?? null;
  const refundResult = useMemo(
    () =>
      parseMoneyInput(refundInput, {
        minCents: 1,
        maxCents: Math.min(
          MAX_MONEY_INPUT_CENTS,
          // Total desconhecido nao vira teto zero (que bloquearia todo estorno)
          // nem teto infinito: cai no mesmo piso de 1 centavo que ja valia para
          // o pedido ausente, e o servidor continua sendo quem recusa o excesso.
          Math.max(1, (order ? getOrderTotalCents(order) : null) ?? 1),
          // O teto publicado pelo parceiro na alternativa, quando existe:
          // digitar acima dele so compraria o 400 com o prazo correndo.
          refundMaxCents ?? MAX_MONEY_INPUT_CENTS,
        ),
      }),
    [order, refundInput, refundMaxCents],
  );
  const refundAllowedCents = refundAlternative?.allowedAmountsCents ?? null;
  const refundCents =
    refundResult.ok &&
    (refundAllowedCents === null ||
      refundAllowedCents.includes(refundResult.cents))
      ? refundResult.cents
      : null;

  const allowedMinutes = timeAlternative?.allowedMinutes ?? null;
  const additionalMinutes = useMemo(() => {
    const value = Number(minutesInput.trim());
    if (!Number.isInteger(value) || value <= 0) return null;
    // Lista de minutos permitidos vale literalmente, como no backend.
    return allowedMinutes === null || allowedMinutes.includes(value)
      ? value
      : null;
  }, [allowedMinutes, minutesInput]);

  // Mesmo minimo do backend (3): travar aqui evita gastar a ida ao servidor
  // — e a chamada ao parceiro — para ouvir o mesmo 400.
  const disputeRejectReason = disputeRejectInput.trim();
  const disputeRejectValid = disputeRejectReason.length >= 3;

  // O estado HONESTO do cancelamento pedido daqui: "solicitado" ate o iFood
  // responder; "cancelado pelo iFood" no CAN; "recusou"/"nao confirmou" no
  // FAILED/REJECTED do diario. Vem do backend (uma unica leitura, a mesma da
  // lista) — a tela nunca deduz isso do status do pedido.
  const channelCancellation = logistics?.cancellation ?? null;
  // O parceiro recusou o cancelamento que a recusa local enfileirou
  // (CANCELLATION_REQUEST_FAILED na timeline): o pedido esta cancelado AQUI e
  // segue VIVO no iFood — sem alerta, ninguem produz e a loja e penalizada.
  const cancellationRefused = (logistics?.timeline ?? []).some(
    (event) => event.fullCode === "CANCELLATION_REQUEST_FAILED",
  ) || channelCancellation?.state === "REFUSED_BY_PARTNER";

  const reopenChannel = useMutation({
    mutationFn: () => {
      if (!cancelAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.reopenChannelOrder(token as string, orderId as string);
    },
    onSuccess: () => {
      // Pedido, comandas e corrida voltaram: lista, detalhe, logistica e KDS
      // precisam reler — e a pendencia do alerta fechou.
      void queryClient.invalidateQueries({ queryKey: ["channel-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["integrations"] });
    },
  });

  const readyNotify = useMutation({
    mutationFn: () => {
      if (!readyAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.notifyChannelOrderReady(token as string, orderId as string);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["channel-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  // "Saiu para entrega" (A-03): o dispatch do pedido no parceiro, pela tela,
  // para a loja que entrega com gente propria sem passar pela Central.
  const dispatchNotify = useMutation({
    mutationFn: () => {
      if (!dispatchAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.dispatchChannelOrder(token as string, orderId as string);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["channel-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  // Resposta ao cancelamento pedido pelo CLIENTE (A-04): a mesma permissao
  // e autoridade do cancelamento — aceitar cancela o pedido.
  const consumerDecide = useMutation({
    mutationFn: (decision: "accept" | "deny") => {
      if (!cancelAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.decideConsumerCancellation(
        token as string,
        orderId as string,
        decision,
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["channel-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  // Tracking so existe na logistica do IFOOD e so depois de alocar entregador
  // — o backend calcula `trackingAvailable` (ASSIGN_DRIVER na timeline)
  // exatamente para esta tela nao chamar o endpoint antes da alocacao. E e
  // sob demanda (botao), porque o parceiro limita a 1 leitura por 30 s.
  const trackingAvailable = logistics?.trackingAvailable === true;
  const trackingQuery = useQuery({
    queryKey: ["channel-orders", "tracking", orderId],
    queryFn: () => {
      if (!channelAuthorityRef.current) {
        throw new Error("REMOTE_AUTHORITY_UNKNOWN");
      }
      return api.fetchChannelOrderTracking(token as string, orderId as string);
    },
    enabled:
      Boolean(token && orderId && trackingRequested) &&
      logistics?.deliveredBy === "IFOOD" &&
      trackingAvailable,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const tracking = trackingQuery.data ?? null;

  // Trocar de pedido nao pode arrastar resultado de conferencia do anterior:
  // um "codigo confere" verde do pedido A sobre o pedido B entregaria a sacola
  // errada com a bencao da tela. O mesmo vale para disputa respondida, aviso
  // de pronto e motivo de recusa escolhido — tudo por pedido, nada herdado.
  const resetPickupCheck = pickupCheck.reset;
  const resetDropVerify = dropVerify.reset;
  const resetDisputeRespond = disputeRespond.reset;
  const resetReadyNotify = readyNotify.reset;
  const resetReopenChannel = reopenChannel.reset;
  const resetDispatchNotify = dispatchNotify.reset;
  const resetConsumerDecide = consumerDecide.reset;
  useEffect(() => {
    setShowCancel(false);
    setReason("");
    setShowPickupCheck(false);
    setPickupInput("");
    setShowDropConfirm(false);
    setDropInput("");
    setTrackingRequested(false);
    setShowReject(false);
    setRejectReason("");
    setRejectDetail("");
    setRejectCode(null);
    setDisputeMode(null);
    setRefundInput("");
    setMinutesInput("");
    setDisputeRejectInput("");
    setDisputeAcceptCode(null);
    setDisputeAcceptDetail("");
    setItemsExpanded(false);
    resetPickupCheck();
    resetDropVerify();
    resetDisputeRespond();
    resetReadyNotify();
    resetReopenChannel();
    resetDispatchNotify();
    resetConsumerDecide();
  }, [
    orderId,
    resetPickupCheck,
    resetDropVerify,
    resetDisputeRespond,
    resetReadyNotify,
    resetReopenChannel,
    resetDispatchNotify,
    resetConsumerDecide,
  ]);

  useEffect(() => {
    if (canCancel) return;
    setShowCancel(false);
    setReason("");
    setShowReject(false);
    setRejectReason("");
    setRejectDetail("");
    setRejectCode(null);
    setDisputeMode(null);
    setRefundInput("");
    setMinutesInput("");
    setDisputeRejectInput("");
  }, [canCancel]);

  useEffect(() => {
    if (canConfirmDelivery) return;
    setShowDropConfirm(false);
    setDropInput("");
    resetDropVerify();
  }, [canConfirmDelivery, resetDropVerify]);

  /*
   * MOVIMENTO SO EM EVENTO REAL (R1). Trocar de pedido e da impressao da
   * comanda (useComandaPrint, acima), que ja faz a coluna da acao entrar; um
   * evento NOVO do parceiro assenta so a linha do ultimo evento. Ao
   * montar, num refetch sem mudanca e com movimento reduzido nada se mexe: o
   * hook compara a revisao anterior e a WAAPI desiste sozinha nesses casos.
   */
  const timelineEvents = logistics?.timeline ?? [];
  const latestLogisticsEvent =
    timelineEvents.length > 0 ? timelineEvents[timelineEvents.length - 1] : null;
  const eventMotionRef = useOperationalChangeMotion<HTMLParagraphElement>(
    `order-detail-event:${orderId ?? ""}`,
    latestLogisticsEvent
      ? `${latestLogisticsEvent.fullCode}@${latestLogisticsEvent.at}`
      : "",
  );

  /*
   * Abrir um formulario de confirmacao (cancelar no iFood, cancelar pedido)
   * leva o painel ao topo NA HORA: o formulario nasce logo abaixo do bloco
   * preso, e com o painel rolado ele nasceria fora da vista. Instantaneo de
   * proposito — rolagem suave competiria com movimento reduzido.
   */
  /*
   * A8: quem rola e a COLUNA DA ACAO (o painel nao rola mais), e o teclado
   * vai junto: o foco entra no formulario (titulo ou primeiro campo, marcado
   * `data-focus-start`) e "Voltar" o devolve a quem abriu (`data-focus-return`).
   * Sem isto o botao clicado sumia sob o formulario e o foco caia no <body>.
   */
  /*
   * O MESMO FOCO NOS FORMULARIOS DA DISPUTA (R7). Abrir (aceitar com motivo,
   * rejeitar, propor reembolso ou tempo) leva o foco ao formulario; "Voltar"
   * o devolve ao botao que abriu (`data-focus-return="dispute-<modo>"`). O
   * envio com sucesso pousa na coluna (pendingFocusRef = "column").
   */
  const previousDisputeModeRef = useRef(disputeMode);
  useEffect(() => {
    const previous = previousDisputeModeRef.current;
    previousDisputeModeRef.current = disputeMode;
    if (previous === disputeMode) return;
    const column = actionRef.current;
    if (!column) return;
    if (disputeMode !== null) {
      column.querySelector<HTMLElement>("[data-focus-start]")?.focus();
      return;
    }
    // Fechou pelo envio: o foco ja pousou na coluna, nao volta ao botao.
    if (disputeSentRef.current) {
      disputeSentRef.current = false;
      return;
    }
    column
      .querySelector<HTMLElement>(`[data-focus-return="dispute-${previous}"]`)
      ?.focus();
  }, [disputeMode]);

  /*
   * A2 (Onda 3): QUANDO A DECISAO (OU UM FORMULARIO) TOMA A COLUNA, o foco
   * nao cai no <body>. Se `data-focus` passa a um modo que esconde o no em
   * foco (ex.: o campo da coleta, na faixa viva, quando chega a disputa), o
   * foco vai para o inicio da decisao (`data-focus-start`) ou para a coluna.
   * Foco fora da coluna nao e tocado. Layout effect: antes da pintura, o no
   * escondido ainda e o activeElement (o navegador o solta ao recalcular o
   * estilo). Le o atributo ja escrito no DOM porque o modo e calculado depois
   * dos retornos antecipados, onde hook nao entra.
   */
  const previousActionFocusRef = useRef<string | null>(null);
  /*
   * O foco esta (ou estava) dentro da coluna: liga no `focusin`, desliga no
   * `focusout` para fora (clicou fora, tabulou para a fila). O no REMOVIDO
   * pelo JSX nao dispara `focusout` (nem no navegador nem no jsdom): o foco
   * cai no <body> e a marca continua ligada. E assim que se distingue "o
   * formulario sumiu debaixo do operador" de "o operador saiu da coluna".
   */
  const focusInColumnRef = useRef(false);
  useLayoutEffect(() => {
    const column = actionRef.current;
    if (!column) {
      previousActionFocusRef.current = null;
      focusInColumnRef.current = false;
      return;
    }
    const mode = column.getAttribute("data-focus");
    const previous = previousActionFocusRef.current;
    previousActionFocusRef.current = mode;
    const startOrColumn = () => {
      const start = column.querySelector<HTMLElement>("[data-focus-start]");
      return start && !(mode && hiddenByActionFocus(column, mode, start)) ? start : column;
    };
    const doc = column.ownerDocument;
    const active = doc.activeElement;
    // Revisao do PR 3.1: o no em foco SAIU DO DOM (ex.: o formulario da
    // disputa some porque ela venceu ou foi respondida em outro aparelho).
    if (focusInColumnRef.current && (!active || active === doc.body)) {
      startOrColumn().focus();
      return;
    }
    if (!mode || mode === previous) return;
    if (!active || active === column || !column.contains(active)) return;
    if (!hiddenByActionFocus(column, mode, active)) return;
    startOrColumn().focus();
  });

  function revealFormBelowTop(opener?: string) {
    actionRef.current?.scrollTo({ top: 0, behavior: "instant" });
    pendingFocusRef.current = opener ? `form:${opener}` : "form";
  }
  function returnFocusTo(opener: string) {
    pendingFocusRef.current = `back:${opener}`;
  }

  /*
   * CAMINHO DE VOLTA — a folha nunca cobre a lista sem ele.
   *
   * Abaixo de 760px o painel deixa de ser coluna e vira FOLHA por cima da
   * lista (styles.css, `@media (max-width: 760px)`, `position: fixed`). Ali o
   * X do cabecalho e um icone sem palavra, e nos estados sem cabecalho
   * (carregando) nao havia saida nenhuma: a lista ficava coberta e o operador
   * sem porta. Este botao tem texto, mora no bloco preso do topo nos DOIS
   * estados e so aparece quando a folha cobre — a coluna larga continua sem
   * ele.
   */
  const backToList = (
    <button
      type="button"
      className="order-detail-back"
      onClick={onClose}
    >
      <ChevronLeft size={16} aria-hidden="true" />
      {t("orders.detail.backToList")}
    </button>
  );

  if (loading) {
    return (
      <aside className="order-detail-panel is-loading">
        <div className="order-detail-top">
          {backToList}
          <p className="order-detail-loading" role="status">
            {t("orders.detail.loading")}
          </p>
        </div>
      </aside>
    );
  }

  if (!order) {
    return (
      <aside className="order-detail-panel is-empty">
        <strong>{t("orders.detail.emptyTitle")}</strong>
        <span>{t("orders.detail.emptyBody")}</span>
      </aside>
    );
  }

  const table = order.session?.table;
  const bill = order.bill ?? order.session?.bill;
  // `null` = nao da para saber (pedido de mesa sem a lista de itens no
  // payload). Nunca zero: a coluna `Order.totalCents` nao e mantida no dine-in.
  const orderTotalCents = getOrderTotalCents(order);
  // Total desconhecido aparece COMO desconhecido: um R$ 0,00 no lugar onde o
  // operador confere a venda e pior que um travessao.
  const orderTotalText =
    orderTotalCents === null
      ? t("orders.common.totalUnknown")
      : formatOrderMoney(orderTotalCents);
  const orderTotalTitle =
    orderTotalCents === null ? t("orders.common.totalUnknownHint") : undefined;
  // "Ver cozinha"/"Ver bar" so enquanto a praca ainda tem trabalho: num pedido
  // cancelado, com a comanda cancelada, o atalho levava a uma tela vazia.
  const hasKitchen = (order.kitchenTickets ?? []).some(
    (ticket) =>
      ticket.kitchenStation?.type !== "BAR" &&
      LIVE_TICKET_STATUSES.has(ticket.status),
  );
  const hasBar = (order.kitchenTickets ?? []).some(
    (ticket) =>
      ticket.kitchenStation?.type === "BAR" &&
      LIVE_TICKET_STATUSES.has(ticket.status),
  );
  // Pedido da LOJA ONLINE: como foi pago, lido do ticket (PR S2). `null` = o
  // carimbo de hoje (situacao da conta ou CANCELADO). A regra e o texto moram
  // em `link-payment.ts`, a mesma do ticket antes do aceite.
  const linkStamp = orderLinkPaymentStamp({
    linkPayment: order.linkPayment,
    bill,
    cancelled: order.status === "CANCELLED",
    channel: order.channel,
  });
  const linkStampText = linkStamp
    ? orderLinkStampText(linkStamp, t, formatOrderMoney)
    : null;
  // Balcao e retirada que ficaram a receber ("Cobrar depois", recebimento
  // que falhou): o "Receber" leva a conta em Contas (#21). Mesa paga na mesa;
  // entrega, na porta. Pago no link e a conta ainda sem o registro: nada de
  // "Receber" ao lado do "conferir no caixa" (seria cobrar duas vezes).
  const receivable =
    onOpenBill &&
    linkStamp?.kind !== "PAID_UNSETTLED" &&
    !table &&
    order.bill &&
    order.channel !== "DELIVERY" &&
    order.channel !== "DINE_IN" &&
    RECEIVABLE_BILL.has(order.bill.status) &&
    order.bill.totalCents - order.bill.paidCents > 0
      ? order.bill
      : null;
  // O que a conta recebeu, liquido de estorno (L2-9). So `order.bill` traz
  // os pagamentos (a conta da mesa vem sem eles).
  const receivedPayments = (order.bill?.payments ?? []).filter(
    (payment) =>
      payment.amountCents - (payment.reversals ?? []).reduce((sum, reversal) => sum + reversal.amountCents, 0) > 0,
  );
  const hasPlaceLinks =
    Boolean(table?.id) ||
    hasKitchen ||
    hasBar ||
    table?.status === "WAITING_PAYMENT" ||
    Boolean(receivable);

  // O passe antigo podia marcar DELIVERED antes da entrega no parceiro.
  // A mesma excecao do despacho preserva a conferencia e a conclusao desse
  // pedido. CON/CAN do parceiro encerram os controles mesmo se o status
  // local ainda nao acompanhou o evento; os codigos ficam como historico.
  const orderIsLive =
    !channelOrderClosedByPartner(order) &&
    (activeOrderStatuses.has(order.status) ||
      (isMarketplaceOrder && order.channel === "DELIVERY" && order.status === "DELIVERED"));

  // Quem aparece na linha de baixo do cabecalho. O iFood mascara o nome
  // ("****"): ausencia de nome nao e um nome.
  const rawCustomerName = (order.customerName ?? "").trim();
  const whoMasked = isMaskedCustomerName(rawCustomerName);
  const whoLine = whoMasked
    ? t("orders.row.maskedCustomer")
    : rawCustomerName || null;
  const typeLabel =
    order.channel === "DINE_IN"
      ? getOrderTableLabel(t, order)
      : orderChannelLabel(t, order.channel);
  const TypeIcon =
    order.channel === "DELIVERY"
      ? Motorbike
      : order.channel === "TAKEAWAY"
        ? ShoppingBag
        : order.channel === "COUNTER"
          ? Store
          : UtensilsCrossed;

  /*
   * A NOTA DO CANAL VIRA FATO (endereco, referencia, taxas, pago no app). O
   * que o leitor nao reconhece continua impresso, cru, em `unknown`.
   */
  const noteFacts = readChannelNoteFacts(isChannelOrder ? channelNote.rest : null);
  const deliveredBy =
    logistics?.deliveredBy ??
    order.channelLink?.deliveredBy ??
    (noteFacts.partnerLogistics ? "IFOOD" : null);
  const fulfillmentMode =
    order.channel === "DELIVERY"
      ? isPartnerDelivery(deliveredBy)
        ? "ifood"
        : "merchant"
      : order.channel === "DINE_IN"
        ? "dinein"
        : "takeout";
  const fulfillmentTitle = t(
    order.channel === "DELIVERY"
      ? "orders.channelCard.deliveryTitle"
      : order.channel === "DINE_IN"
        ? "orders.channelCard.dineInTitle"
        : "orders.channelCard.takeoutTitle",
  );
  const fulfillmentModeLabel = t(
    fulfillmentMode === "ifood"
      ? "orders.channelCard.modeIfood"
      : fulfillmentMode === "merchant"
        ? "orders.channelCard.modeMerchant"
        : fulfillmentMode === "dinein"
          ? "orders.channel.partnerDineIn"
          : "orders.channelCard.modeTakeout",
  );
  // O endereco do cadastro da entrega vence o da nota; os dois nunca aparecem.
  const deliveryAddressLine =
    order.delivery?.addressLine ?? noteFacts.address?.line ?? null;

  /*
   * O PAGAMENTO DECIDE UMA COISA NA PORTA: cobrar ou nao. Um metodo com
   * `prepaid === false` ou a nota "A receber na entrega" = cobrar (aviso
   * warning, com o valor e o troco). Todos pre-pagos, ou a nota "Pago no
   * aplicativo" = nao cobrar (aviso success). Pre-pago desconhecido (null)
   * nao afirma nada: sem aviso.
   */
  const mustCollect =
    paymentMethods.some((method) => method.prepaid === false) ||
    noteFacts.collect !== null;
  const allPrepaid =
    !mustCollect &&
    ((paymentMethods.length > 0 &&
      paymentMethods.every((method) => method.prepaid === true)) ||
      noteFacts.prepaid);
  const hasPaymentCard =
    hasChannelPayment ||
    noteFacts.deliveryFee !== null ||
    noteFacts.partnerFees !== null ||
    noteFacts.collect !== null ||
    noteFacts.divergence !== null ||
    noteFacts.prepaid;

  /*
   * A FAIXA VIVA DA ENTREGA (entregador, conferencias, rastreio, eventos) so
   * monta quando tem o que mostrar: sem entregador, sem acao viva e sem evento,
   * uma faixa vazia seria um cartao em branco. As condicoes de cada acao
   * continuam escritas no proprio JSX; aqui so se pergunta se ALGUMA delas
   * desenha. Com dado velho a faixa fica inerte (a boundary do cartao ENTREGA
   * ja avisa e ja oferece o repetir).
   */
  const logisticsStale =
    logisticsState === "stale-refetch" || logisticsState === "offline-stale";
  // Antes do aceite nao ha o que coletar nem entregar: conferir a coleta e
  // confirmar a entrega voltam depois do aceite (retoque R2).
  const logisticsLiveActionsPresent =
    logistics !== null &&
    orderIsLive &&
    order.status !== "DRAFT" &&
    (logistics.pickupCode !== null ||
      isPartnerDelivery(logistics.deliveredBy) ||
      (logistics.deliveredBy === "MERCHANT" &&
        canConfirmDelivery &&
        channelCommandAuthorityKnown));
  const hasLogisticsStrip =
    logistics !== null &&
    (logistics.courier != null ||
      logisticsLiveActionsPresent ||
      logistics.timeline.length > 0);

  // A decisao so existe enquanto o pedido esta parado esperando: depois de
  // aceito ou recusado, mostrar os botoes convidaria a um segundo efeito.
  const awaitingReview =
    channelCommandAuthorityKnown &&
    canReview &&
    Boolean(order.origin) &&
    order.origin !== "INTERNAL" &&
    order.status === "DRAFT";

  // readyToPickup: OBRIGATORIO em retirada e consumo no local (avisa o
  // cliente); em entrega do iFood avisa que esta pronto para coleta. So depois
  // do aceite — e NUNCA enquanto um agendado ainda nao chegou na hora de
  // preparo: avisar "pronto" antes da hora e a mesma mentira que abrir a
  // cozinha cedo.
  //
  // QUEM DECIDE E `channelReadySignalApplies` (kds-pass-release.ts), a UNICA
  // escrita da regra do dono. O passe do KDS e a linha da Central leem dela
  // tambem: com as condicoes recopiadas aqui, o cartao da cozinha ja acendia o
  // sinal em CONSUMO NO LOCAL enquanto esta barra nao oferecia o botao.
  const canNotifyReady =
    // `canSignalReady` (order.notify_ready), NAO `canReview`: quem da o
    // passe e a cozinha, e `order.send_to_kitchen` e a permissao que ACEITA
    // pedido de canal — o papel 'Cozinha' nunca a teve e por isso o sinal
    // obrigatorio de TAKEOUT nao tinha dono nenhum.
    channelCommandAuthorityKnown &&
    canSignalReady &&
    channelReadySignalApplies({
      origin: order.origin,
      channel: order.channel,
      status: order.status,
      deliveredBy: logistics?.deliveredBy,
    }) &&
    // QUANDO (S7, pronto pelo tempo, 15/11/2026): so com a cozinha pronta.
    // Em preparo com comanda viva nao ha "Avisar": o servidor recusaria com
    // 409 e o parceiro chamaria o cliente para uma comida por terminar. O
    // pedido sem etapa de preparo aqui passa pelo `readySignalReady`.
    readySignalAllowedNow({
      status: order.status,
      readySignalReady: logistics?.readySignalReady,
    }) &&
    !preparationNotDue;

  // "Saiu para entrega" (A-03): o portao mora em `channel-dispatch-gate.ts`,
  // onde e avaliado em teste. Desde 11/09/2026 o DELIVERED local NAO esconde o
  // botao: os pedidos 6374, 6230 e 7936 da homologacao levaram "Entregue ao
  // salao" no passe sem despacho nenhum, e o despacho deles sumia daqui.
  const canDispatchOrder = canOfferChannelDispatch({
    authorityKnown: channelCommandAuthorityKnown,
    canDispatch,
    order,
    deliveredBy: logistics?.deliveredBy,
    preparationNotDue,
    dispatchReady: logistics?.dispatchReady,
  });

  // Cancelar NO PARCEIRO so existe para o pedido do iFood que JA foi aceito e
  // ainda nao saiu da producao. DRAFT e recusa; entregue/cancelado e terminal.
  // Lista branca de status, espelho da do backend: um status novo nao vira
  // cancelavel sem alguem decidir.
  const canCancelOnPartner =
    channelCommandAuthorityKnown &&
    canCancel &&
    usesPartnerReasons &&
    CHANNEL_CANCELLABLE_STATUSES.has(order.status);

  // O cancelamento GENERICO nunca aparece para pedido do iFood: ele cancela so
  // aqui (o backend responde 409), e o pedido seguiria vivo no marketplace.
  // Rascunho do iFood se RECUSA (painel de decisao); aceito se cancela NO
  // PARCEIRO (botao da barra).
  const canCancelDraft =
    order.status === "DRAFT" &&
    !isMarketplaceOrder &&
    canCancel &&
    channelCommandAuthorityKnown;
  // O pedido sem mesa JA ENVIADO (06/11/2026) tambem edita e cancela daqui:
  // ele nasce em preparo, e Pedidos manda o cancelamento pela rota que avisa
  // cada praca. Nunca iFood nem mesa (`orderIsEditable`).
  const editableSent = orderIsEditable(order) && channelCommandAuthorityKnown;
  const canCancelSent =
    orderIsCancellable(order) && channelCommandAuthorityKnown && canCancel;
  const canEditOrder = editableSent && Boolean(canEdit && onEdit);

  /*
   * A BARRA DE COMANDO SO EXISTE COM COMANDO. Num pedido cancelado pelo
   * iFood ela sobrava com um unico "Ver cozinha" flutuando sobre a linha do
   * tempo. O erro da acao mora nas linhas de retorno, no alto da coluna.
   */
  const hasCommandBar =
    canCancelDraft ||
    canCancelSent ||
    canCancelOnPartner ||
    canEditOrder;

  function resetReasonForm() {
    setRejectReason("");
    setRejectDetail("");
    setRejectCode(null);
  }

  async function confirmChannelCancellation() {
    if (!cancelAuthorityRef.current) return;
    // Mesma regra da recusa: o codigo vem da lista dinamica, o texto livre e
    // detalhe opcional que vira o motivo registrado aqui.
    const chosen = cancellationReasons.find((item) => item.code === rejectCode);
    if (!chosen) return;
    const detail = rejectDetail.trim();
    if (partnerReasonNeedsDetail && detail.length < 3) return;
    const reasonText = (detail.length >= 3 ? detail : chosen.description).slice(
      0,
      200,
    );
    const done = await onCancelChannel(reasonText, chosen.code);
    if (!done) return;
    pendingFocusRef.current = "column";
    setShowReject(false);
    resetReasonForm();
  }

  async function confirmRejection() {
    if (!cancelAuthorityRef.current) return;
    // Recusa de pedido do iFood EXIGE um codigo da lista dinamica do parceiro
    // (recusar la e requestCancellation); o texto livre e detalhe opcional.
    // Sem vinculo com codigos (link publico), o motivo livre continua bastando.
    if (usesPartnerReasons) {
      const chosen = cancellationReasons.find(
        (item) => item.code === rejectCode,
      );
      if (!chosen) return;
      const detail = rejectDetail.trim();
      if (partnerReasonNeedsDetail && detail.length < 3) return;
      const reasonText = (
        detail.length >= 3 ? detail : chosen.description
      ).slice(0, 200);
      const done = await onReject(reasonText, chosen.code);
      if (!done) return;
    } else {
      if (rejectReason.trim().length < 3) return;
      const done = await onReject(rejectReason.trim());
      if (!done) return;
    }
    pendingFocusRef.current = "column";
    setShowReject(false);
    setRejectReason("");
    setRejectDetail("");
    setRejectCode(null);
  }

  async function confirmCancellation() {
    if (!cancelAuthorityRef.current) return;
    if (reason.trim().length < 3) return;
    const cancelled = await onCancel(reason.trim());
    if (!cancelled) return;
    pendingFocusRef.current = "column";
    setShowCancel(false);
    setReason("");
  }

  // O MESMO formulario para recusar (DRAFT) e cancelar o aceito: um so lugar
  // que le a lista dinamica, para os dois nunca divergirem no que exibem.
  //
  // A lista NUNCA e local: cada item veio do GET cancellation-reasons deste
  // pedido. Hardcode de motivo reprova a homologacao — e pior, recusaria com
  // um codigo que o parceiro nao aceita naquele horario.
  //
  // "Tentar de novo" existe no erro E na lista vazia: o parceiro responde 200
  // com lista vazia quando ainda nao fechou o estado do pedido, e sem o botao
  // o operador fechava e reabria o painel para forcar outra consulta.
  const ifoodReasonPicker = (
    <>
      <span className="order-reject-pick" tabIndex={-1} data-focus-start="">
        {t("orders.review.reasonPick")}
        {/* A lista rola por dentro do formulario: o total vem dito no rotulo. */}
        {cancellationReasons.length > 0 && (
          <span className="order-reject-count">
            {t("orders.detail.reasonsCount", { count: cancellationReasons.length })}
          </span>
        )}
      </span>
      {/* O teto do parceiro dito de uma vez, antes da lista: cancelar com um
          motivo esgotado nao chega ao iFood e o pedido continuaria vivo la. */}
      {cancellationQuotaBlocked.length > 0 && (
        <p className="channel-code-result is-unavailable" role="status">
          {t("orders.review.quotaAlert", {
            count: cancellationQuotaBlocked.length,
          })}
        </p>
      )}
      {reasonsQuery.isLoading ? (
        <p className="channel-logistics-hint">
          {t("orders.review.reasonsLoading")}
        </p>
      ) : reasonsQuery.isError ? (
        <div className="order-reject-reasons-error">
          <p className="channel-code-result is-unavailable" role="status">
            {t("orders.review.reasonsError")}
          </p>
          <button
            className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
            onClick={() => void reasonsQuery.refetch()}
            disabled={!canCancel}
          >
            {t("orders.review.reasonsRetry")}
          </button>
        </div>
      ) : (
        <div
          className="order-reject-reasons"
          role="radiogroup"
          aria-label={t("orders.review.reasonPick")}
        >
          {cancellationReasons.map((reasonOption) => (
            <label key={reasonOption.code} className="order-reject-reason">
              <input
                type="radio"
                name="channel-reject-reason-code"
                value={reasonOption.code}
                checked={rejectCode === reasonOption.code}
                // MOTIVO ESGOTADO NAO E ESCOLHIVEL: o iFood ignoraria a
                // tentativa e o backend recusa com 409 antes de parar a
                // cozinha. Bloquear aqui poupa o operador da viagem.
                disabled={reasonOption.quota?.exhausted === true}
                onChange={() => setRejectCode(reasonOption.code)}
              />
              <span>
                {reasonOption.description}
                <CancellationQuotaNote quota={reasonOption.quota} t={t} />
              </span>
            </label>
          ))}
          {cancellationReasons.length === 0 && (
            <div className="order-reject-reasons-error">
              <p className="channel-logistics-hint" role="status">
                {t("orders.review.reasonsEmpty")}
              </p>
              <button
                className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                onClick={() => void reasonsQuery.refetch()}
                disabled={!canCancel || reasonsQuery.isFetching}
              >
                {t("orders.review.reasonsRetry")}
              </button>
            </div>
          )}
        </div>
      )}
      <label htmlFor="channel-reject-detail">
        {t("orders.review.reasonDetailLabel")}
      </label>
      <input
        id="channel-reject-detail"
        value={rejectDetail}
        onChange={(event) => setRejectDetail(event.target.value)}
        placeholder={t("orders.review.reasonDetailPlaceholder")}
        maxLength={200}
      />
    </>
  );

  // TROCO: um so lugar escreve a linha, e ela mora no aviso de COBRAR quando
  // ele existe (e ali que o entregador olha antes de sair).
  const changeNotes = paymentMethods.map((method, index) => {
    const note = typeof method.changeForCents === "number" && (
      <span key={`change-${index}`} className="channel-payment-change">
        {t("orders.channelPayment.changeFor", {
          amount: formatOrderMoney(method.changeForCents),
        })}
      </span>
    );
    return note;
  });
  const hasChangeNotes = changeNotes.some(Boolean);

  // OS ITENS DA COMANDA: quatro linhas e o resto anunciado, nunca cortado.
  const allItems = order.items ?? [];
  const itemsShown = itemsExpanded
    ? allItems
    : allItems.slice(0, itemsOnPaper(allItems.length, shortScreen));
  const itemsHidden = allItems.length - itemsShown.length;
  // Todos os itens na mesma situacao: o selo por item ("Enviado") repetiria
  // o caminho do pedido em cada linha. So quando divergem ele diz algo.
  const itemsUniformStatus = allItems.every(
    (item) => item.status === allItems[0]?.status,
  );
  // A praca por item so quando o pedido passa por MAIS DE UMA (D4): com todos
  // os itens na mesma situacao, a estacao continua dizendo qual vai ao bar.
  const itemsManyStations =
    new Set(
      (order.kitchenTickets ?? [])
        .map((ticket) => ticket.kitchenStation?.name)
        .filter(Boolean),
    ).size > 1;
  // A linha "Itens" so quando o servidor mandou o subtotal e ele difere do
  // Total (taxa, desconto): sem ela o papel nao inventa conta.
  const showItemsSubtotal =
    typeof order.subtotalCents === "number" &&
    orderTotalCents !== null &&
    order.subtotalCents !== orderTotalCents;

  /*
   * A VEZ DA ACAO (Onda 1, 11/11/2026). A ordem do corpo ja e a precedencia
   * (disputa, cancelamento do cliente, cancelamento daqui, aceite, pronto,
   * despacho): o que pede decisao do iFood vem na frente e e o UNICO primario.
   * Os outros primarios ficam com a cara de fantasma (CSS por `data-lead`),
   * com o mesmo handler e o mesmo desabilitado.
   */
  const disputePending = Boolean(dispute) && !disputeAnswered && !disputeExpired;
  const consumerPending =
    consumerCancellation?.state === "PENDING" && !consumerDecide.isSuccess;
  /*
   * O LIDER E O PRIMEIRO BLOCO ACIONAVEL (passe de acabamento). Um bloco sem
   * permissao, sem `canDecide` ou sem autoridade mostra a nota de bloqueio e
   * nao segura a vez: o proximo acionavel lidera. Entre a disputa e o
   * cancelamento do cliente, o de prazo mais proximo (sem prazo = por ultimo).
   */
  const disputeActionable =
    disputePending && canCancel && channelCommandAuthorityKnown;
  const consumerActionable =
    consumerPending &&
    canCancel &&
    channelCommandAuthorityKnown &&
    consumerCancellation?.canDecide === true;
  const consumerBeforeDispute =
    consumerActionable &&
    (!disputeActionable ||
      (consumerExpiresMs ?? Infinity) < (disputeExpiresMs ?? Infinity));
  const leadKey = consumerBeforeDispute
    ? "consumer"
    : disputeActionable
      ? "dispute"
      : consumerActionable
        ? "consumer"
        : awaitingReview
          ? "review"
          : null;

  /*
   * CANCELADO SO QUANDO E FATO (A5). O servidor poe o pedido do iFood em
   * CANCELLED aqui enquanto o cancelamento la esta pedido, recusado ou sem
   * confirmacao. Carimbo CANCELADO, "Cancelado as" e o passo "Cancelado" so
   * com o parceiro confirmando, ou fora do canal; antes disso quem fala e o
   * selo do cancelamento (rotulo da coluna) e o passo "Cancelamento pedido".
   */
  const cancellationInFlight =
    order.status === "CANCELLED" &&
    isChannelOrder &&
    (channelCancellation?.state ?? order.channelLink?.cancellation ?? null) !==
      null &&
    (channelCancellation?.state ?? order.channelLink?.cancellation) !==
      "CANCELLED_BY_PARTNER";
  const cancelConfirmed = order.status === "CANCELLED" && !cancellationInFlight;

  // O NUMERO GRANDE sai da mesma tabela e do mesmo relogio da linha da fila.
  const clockNow = needsClock ? nowTs : (now ?? nowTs);
  // O tom do atraso e o da fila, em todo grupo (pronto atrasado inclusive).
  const orderLate = isOrderLate(order, clockNow);
  const scheduledStart = getOrderScheduledStart(order);
  /*
   * SO O QUE AINDA PEDE DECISAO entra na tabela (Onda 2, 4b). Disputa
   * respondida ou vencida e cancelamento do cliente ja decidido nao seguram
   * mais o pedido em "decidir": sem isto o numero grande sumia ate o caso sair
   * da logistica, e o proximo passo ("Pronto ha", "Na cozinha ha") ficava sem
   * relogio.
   */
  const nextActionInput: Parameters<typeof orderNextAction>[0] = {
    order,
    deliveredBy: logistics?.deliveredBy,
    ...orderDisputeOf(
      order.id,
      new Map(
        dispute && disputePending ? [[order.id, dispute.expiresAt ?? null]] : [],
      ),
    ),
    consumerCancellation: consumerCancellation
      ? {
          pending: consumerPending,
          expiresAt: consumerCancellation.expiresAt ?? null,
        }
      : null,
    acceptanceDeadlineMs:
      isMarketplaceOrder && order.status === "DRAFT"
        ? channelAcceptanceDeadlineMs(
            {
              createdAt: order.createdAt,
              partnerCreatedAt: order.channelLink?.partnerCreatedAt ?? null,
            },
            acceptanceSlaSecondsOf(
              order.origin,
              CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
            ),
          )
        : null,
    late: orderLate,
    scheduledAheadAt:
      scheduledStart && scheduledStart.getTime() > clockNow
        ? scheduledStart.toISOString()
        : null,
    readyAt: orderReadyAt(order),
    arrivedAt: order.sentAt ?? order.createdAt,
    // "Saiu ha N min": a coleta registrada pelo iFood (a mesma hora do passo
    // "Saiu para entrega" do caminho) ou, na entrega da casa e da loja online,
    // a hora em que a corrida saiu -- a MESMA que a linha da fila le. Sem
    // nenhuma das duas, sem relogio.
    dispatchedAt:
      [...timelineEvents].reverse().find((event) => event.fullCode === "COLLECTED")
        ?.at ??
      order.delivery?.dispatchedAt ??
      null,
  };
  const nextAction = orderNextAction(nextActionInput);
  /*
   * LOJA ONLINE: A SITUACAO FALA NA LINHA, O RELOGIO NA COLUNA (Onda 2, 3a).
   * Na fila, "Sem corrida" e "Falta despachar" tomam o lugar do relogio (a
   * tabela os entrega sem relogio); aqui o numero grande continua sendo o
   * tempo do pedido, como no prototipo: "Na cozinha ha" e "Pronto ha".
   */
  const storefrontDelivery =
    order.origin === "PUBLIC_LINK" && order.channel === "DELIVERY";
  const awaitingStorefrontDispatch =
    storefrontDelivery && nextAction.kind === "awaitDispatch";
  const situationClock = situationClockOf(nextAction, nextActionInput);
  const noRunNotice =
    nextAction.kind === "noRun" && noRunDismissedFor !== order.id;
  // O atalho da Central de Rotas: a loja online sem corrida ou esperando o
  // despacho (a saida e feita la), so com a secao alcancavel.
  const deliveryLink =
    Boolean(onGoToDelivery) &&
    (nextAction.kind === "noRun" || awaitingStorefrontDispatch);
  const hasLinks = hasPlaceLinks || deliveryLink;
  // O pedido esta PRONTO PARA SAIR pelo mesmo criterio da fila (`orderGroup`),
  // tirando as decisoes do iFood (disputa, cancelamento do cliente), que tem
  // lider proprio e nao dizem nada sobre a cozinha.
  const groupWithoutDecision = orderGroup({
    ...nextActionInput,
    // Sem mapa de disputas: a mesma leitura unica, sem disputa nenhuma.
    ...orderDisputeOf(order.id),
    consumerCancellation: null,
  });
  const readyToLeave = groupWithoutDecision === "prontos";
  // "ATRASADO" PELA MESMA REGRA DA LINHA DA FILA (`delaySpeechOf`). Em rota o
  // atraso cala; "Sem corrida", "Falta despachar" e o "Pronto ha" falam no
  // lugar da palavra. Duas regras deixavam a linha e a coluna discordarem.
  const delaySpeech = delaySpeechOf(nextActionInput);
  const lateSpeaks = delaySpeech === "word";
  // A disputa e o cancelamento do cliente ja trazem o prazo grande na
  // propria secao: o numero grande nao repete.
  const nextClock = leadClockParts(
    t,
    situationClock ? { ...nextAction, clock: situationClock } : nextAction,
    clockNow,
  );
  const leadClock: ClockParts | null =
    disputePending || consumerPending
      ? null
      : order.status === "CANCELLED"
        ? cancelConfirmed && order.cancelledAt
          ? {
              eyebrowKey: "orders.detail.lead.cancelledAt",
              value: formatOrderTime(order.cancelledAt),
              tone: "plain",
            }
          : null
        : nextClock
          ? {
              ...nextClock,
              // O MESMO tom da linha da fila (`leadToneOf`): o do relogio,
              // subido pelo atraso.
              tone: leadToneOf(nextAction, nextActionInput, clockNow),
            }
          : nextClock;
  // Sem o numero grande (uma decisao do iFood na frente), o atraso nao some
  // da coluna: vira linha de alerta, com o texto da fila. So a PALAVRA e
  // regiao viva (4c): os minutos mudam a cada minuto e nao sao reanunciados.
  const lateSince =
    leadClock === null && lateSpeaks
      ? sinceText(t, getOrderElapsedMinutes(order, clockNow), "since")
      : null;

  // O caminho do pedido, e o FOCO: formulario aberto toma a coluna. Cada
  // condicao e a MESMA que desenha o formulario: um formulario que nao esta
  // na tela nao pode esconder o resto da coluna.
  const pathSteps = orderPath({ order, logistics });
  const disputeFormOpen =
    disputePending &&
    canCancel &&
    channelCommandAuthorityKnown &&
    disputeMode !== null;
  const partnerCancelFormOpen = showReject && canCancelOnPartner;
  const cancelFormOpen = showCancel && canCancel && channelCommandAuthorityKnown;
  const rejectFormOpen = awaitingReview && showReject && canCancel;
  const actionFocus =
    partnerCancelFormOpen || cancelFormOpen || rejectFormOpen || disputeFormOpen;
  const showPath = !actionFocus && !disputePending && !consumerPending;
  /*
   * A DECISAO DO iFOOD NA FRENTE TOMA A COLUNA (Onda 2, 2b; D5): com a
   * disputa ou o pedido do cliente ACIONAVEL na frente, saem de cena a
   * producao, a faixa viva (codigos, entregador), o "Avisar pronto"/"Saiu para
   * entrega", o historico e o pe -- so por atributo e CSS: os nos continuam no
   * DOM, na ordem que os contratos prendem, e voltam sozinhos quando a decisao
   * sai. Sem permissao (nenhum lider) nada some (A2). Formulario vence.
   */
  const decisionInFront = leadKey === "dispute" || leadKey === "consumer";
  /*
   * DECISAO PENDENTE SEM PERMISSAO: o proximo passo continua liderando e
   * nada da vez some (A2); saem so os codigos/entregador da faixa viva e o
   * historico, que empurravam a coluna para a rolagem (medido: 104 px a mais
   * em 1366x820 com o prazo grande).
   */
  const decisionLocked =
    !decisionInFront && (disputePending || consumerPending);
  /*
   * O PRAZO GRANDE (Onda 2, 2a): rotulo e numero separados, no tamanho do
   * numero grande, so no prazo da decisao da FRENTE. Sem permissao (nenhum
   * lider) o prazo continua grande: e o fato mais urgente da coluna. Com
   * formulario em foco, o prazo volta a frase pequena do cabecalho (D12).
   */
  const deadlineFront: "dispute" | "consumer" | null = actionFocus
    ? null
    : leadKey === "dispute" || leadKey === "consumer"
      ? leadKey
      : disputePending && consumerPending
        ? (consumerExpiresMs ?? Infinity) < (disputeExpiresMs ?? Infinity)
          ? "consumer"
          : "dispute"
        : disputePending
          ? "dispute"
          : consumerPending
            ? "consumer"
            : null;

  /*
   * UM BOTAO LIDER POR VEZ. Com um formulario em foco, o confirmar dele; senao
   * a decisao da frente (`leadKey`); senao o proximo passo acionavel (pronto,
   * despacho, reabrir). So o botao marcado com `data-lead-action` tem a cara
   * alta com a cor de destaque; todo outro primario da coluna e fantasma, com
   * o mesmo handler e o mesmo desabilitado.
   */
  const leadAction = partnerCancelFormOpen
    ? "cancelPartner"
    : cancelFormOpen
      ? "cancel"
      : rejectFormOpen
        ? "reject"
        : disputeFormOpen
          ? "disputeForm"
          : (leadKey ??
            // O aviso de sem corrida pede o "Entendi" (prototipo).
            (noRunNotice
              ? "noRun"
              : null) ??
            // O proximo passo do canal so LIDERA com o pedido pronto, pelo
            // mesmo criterio que o poe em "Pronto para sair" na fila
            // (`orderGroup`, em `readyToLeave`). Desde 14/11/2026 o "Saiu
            // para entrega" nem existe na cozinha (pedido 6124: despachado
            // em preparo, a comanda sumiu do passe): `canDispatchOrder` so e
            // verdadeiro com o pedido pronto ou sem etapa de preparo (R1).
            (readyToLeave &&
            canNotifyReady &&
            !readyNotify.isSuccess
              ? "ready"
              : readyToLeave &&
                  canDispatchOrder &&
                  !dispatchNotify.isSuccess &&
                  !channelDispatchAlreadyConcluded(dispatchNotify.error)
                ? "dispatch"
                : channelCancellation?.canReopen &&
                    canCancel &&
                    channelCommandAuthorityKnown &&
                    !reopenChannel.isSuccess
                  ? "reopen"
                  : null));
  const cancelChipState =
    channelCancellation?.state ??
    order.channelLink?.cancellation ??
    null;
  const leadMark = (key: string) =>
    leadAction === key ? "true" : undefined;

  return (
    <aside className="order-detail-panel" ref={panelRef}>
      {/*
        * A FOLHA DO PEDIDO (Onda 1, 11/11/2026, prototipo aprovado): a COMANDA
        * (o pedido como o papel que sai da impressora) e a ACAO (o que o
        * operador faz agora), lado a lado. O bloco do topo continua o primeiro
        * filho: so o caminho de volta da folha estreita mora nele.
        */}
      <div className="order-detail-top">{backToList}</div>
      <div className="order-sheet" ref={sheetRef}>
        <article
          className="order-comanda"
          aria-label={t("orders.detail.comandaAria")}
        >
          <div
            className="order-paper"
            data-cancelled={cancelConfirmed ? "true" : undefined}
            // Pedido a COBRAR: empilhado, o PAGAMENTO sobe para logo abaixo do
            // cabecalho (orders-workbench.css), e o valor da porta fica a vista.
            data-collect={isChannelOrder && hasPaymentCard && mustCollect ? "true" : undefined}
          >
            <header className="order-detail-header">
              <div className="order-detail-headline">
                {order.brand ? (
                  <span className="order-detail-brand">{order.brand.name}</span>
                ) : null}
                <span className="order-detail-code">
                  #{order.code?.replace(/^#+/, "") ?? shortOrderId(order.id)}
                </span>
                {/* Quem e: nome (ou "Cliente iFood" quando o parceiro mascara). */}
                {whoLine && (
                  <span
                    className={
                      whoMasked ? "order-detail-who-name is-muted" : "order-detail-who-name"
                    }
                  >
                    {whoLine}
                  </span>
                )}
              </div>
              <div className="order-detail-origin">
                <span className="order-detail-type">
                  <OrderOriginBadge origin={order.origin} originRef={order.originRef} />
                  <TypeIcon size={13} aria-hidden="true" />
                  {typeLabel}
                </span>
                <span className="order-detail-times">
                  {t("orders.detail.createdAt", {
                    time: formatOrderTime(order.createdAt),
                  })}
                </span>
                {order.origin === "NINETYNINE_FOOD" && order.originRef && (
                  <span className="order-detail-times order-detail-partner-order">
                    {t("orders.detail.partnerOrderId", { id: order.originRef })}
                  </span>
                )}
              </div>
            </header>

            {isChannelOrder && (
              <>
                {/* OBSERVACOES DA ENTREGA em secao propria, junto do endereco e
                    ANTES dos itens: e o que o cliente escreveu para o entregador
                    ("portao azul", "nao tocar a campainha"). Exibicao obrigatoria
                    da homologacao — ficava enterrada no meio da nota, sem destaque
                    e sem quebra de linha. */}
                {channelNote.deliveryObservations && (
                  <section
                    className="order-detail-section channel-delivery-observations"
                    role="status"
                  >
                    <header>
                      <strong>{t("orders.channelDelivery.observationsTitle")}</strong>
                    </header>
                    <p className="channel-delivery-observations-text">
                      {channelNote.deliveryObservations}
                    </p>
                  </section>
                )}
              </>
            )}

            <section className="order-detail-section order-items-card">
              <header>
                <strong>{t("orders.detail.orderItems")}</strong>
                <span>{t("orders.common.items", { count: getOrderItemsCount(order) })}</span>
              </header>
              {/* OBSERVACOES DO PEDIDO (extraInfo do parceiro): o que o cliente pediu
                  a LOJA ("sem talher", "cortar em 8"). Faixa propria em cima dos
                  itens — quem le esta e a cozinha, nao o entregador. */}
              {isChannelOrder && channelNote.orderObservations && (
                <section
                  className="order-detail-section channel-delivery-observations channel-order-observations"
                  role="status"
                >
                  <header>
                    <strong>{t("orders.channelDelivery.orderObservationsTitle")}</strong>
                  </header>
                  <p className="channel-delivery-observations-text">
                    {channelNote.orderObservations}
                  </p>
                </section>
              )}
              <OrderItemsList
                items={itemsShown}
                showStatus={!itemsUniformStatus}
                showStation={itemsManyStations}
              />
              {itemsHidden > 0 || itemsExpanded ? (
                <button
                  type="button"
                  className="order-items-toggle"
                  aria-expanded={itemsExpanded}
                  onClick={() => setItemsExpanded((open) => !open)}
                >
                  {itemsExpanded
                    ? t("orders.detail.lessItems")
                    : t("orders.detail.moreItems", { count: itemsHidden })}
                </button>
              ) : null}
            </section>

            {/* A CONTA DO PAPEL: carimbo e nota a esquerda, soma e Total a direita.
                Pedido de canal com pagamento tem a conta no cartao PAGAMENTO; o
                resto tem a linha do Total sozinha, com o carimbo da conta. */}
            {isChannelOrder && hasPaymentCard ? (
              <>
                {/* Exibicao obrigatoria de homologacao: bandeira do cartao, pre-pago
                    no app vs cobranca na entrega, TROCO em dinheiro, cupom com o
                    patrocinador dito (quem paga a conta do desconto muda a
                    conciliacao) e CPF/CNPJ para a nota. A decisao da porta — cobrar
                    ou nao — vem primeiro, num aviso so. */}
                {hasPaymentCard && (
                  <section className="order-detail-section channel-card channel-payment">
                    <header className="channel-card-head">
                      <span className="channel-card-kicker">
                        {t("orders.channelCard.paymentTitle")}
                      </span>
                    </header>
                    {cancelConfirmed && (
                      <span className="order-stamp" data-tone="danger">
                        {orderStatusLabel(t, "CANCELLED")}
                      </span>
                    )}

                    {mustCollect ? (
                      <div
                        className="channel-payment-callout"
                        data-tone="warning"
                        role="status"
                      >
                        <Banknote size={22} aria-hidden="true" />
                        <div className="channel-payment-callout-text">
                          <strong>
                            {noteFacts.collect
                              ? t("orders.channelPayment.collectAmount", {
                                  amount: noteFacts.collect,
                                })
                              : t("orders.channelPayment.payOnDelivery")}
                          </strong>
                          {changeNotes}
                        </div>
                      </div>
                    ) : allPrepaid ? (
                      <div className="channel-payment-callout" data-tone="success">
                        <CircleCheck size={22} aria-hidden="true" />
                        <div className="channel-payment-callout-text">
                          <strong>{t("orders.channelPayment.prepaid")}</strong>
                          <span>{t("orders.channelPayment.prepaidHint")}</span>
                        </div>
                      </div>
                    ) : null}

                    {paymentMethods.length > 0 && (
                      <ul className="channel-payment-methods">
                        {paymentMethods.map((method, index) => (
                          <li
                            key={`method-${index}`}
                            className="channel-payment-method"
                            data-prepaid={
                              method.prepaid === true
                                ? "true"
                                : method.prepaid === false
                                  ? "false"
                                  : undefined
                            }
                          >
                            {method.brand
                              ? `${method.brand} · ${paymentMethodLabel(t, method.method)}`
                              : paymentMethodLabel(t, method.method)}
                          </li>
                        ))}
                      </ul>
                    )}
                    {!mustCollect && hasChangeNotes && (
                      <div className="channel-payment-changes" role="status">
                        {changeNotes}
                      </div>
                    )}

                    <dl className="channel-payment-sum">
                      {noteFacts.deliveryFee && (
                        <div>
                          <dt>{t("orders.channelPayment.deliveryFee")}</dt>
                          <dd>{noteFacts.deliveryFee}</dd>
                        </div>
                      )}
                      {noteFacts.partnerFees && (
                        <div>
                          <dt>{t("orders.channelPayment.partnerFees")}</dt>
                          <dd>{noteFacts.partnerFees}</dd>
                        </div>
                      )}
                      {benefits.map((benefit, index) => (
                        <div key={`benefit-${index}`} className="is-benefit">
                          <dt>
                            {benefit.sponsor === "IFOOD"
                              ? t("orders.channelPayment.benefitIfood")
                              : benefit.sponsor === "MERCHANT"
                                ? t("orders.channelPayment.benefitMerchant")
                                : t("orders.channelPayment.benefitOther", {
                                    sponsor: benefit.sponsor ?? "?",
                                  })}
                            {benefit.description ? ` · ${benefit.description}` : ""}
                          </dt>
                          <dd>-{formatOrderMoney(benefit.valueCents)}</dd>
                        </div>
                      ))}
                      <div className="is-total">
                        <dt>{t("orders.detail.orderTotal")}</dt>
                        <dd title={orderTotalTitle}>{orderTotalText}</dd>
                      </div>
                    </dl>

                    {noteFacts.divergence && (
                      <p className="channel-payment-divergence" role="status">
                        {t("orders.channelPayment.divergence", {
                          amount: noteFacts.divergence,
                        })}
                      </p>
                    )}

                    {bill && (
                      <span className="order-comanda-pay-note order-comanda-bill">
                        {`${t("orders.detail.linkedBill")} · ${t(billStatusKey[bill.status])} · ${t(
                          "orders.detail.billTotal",
                          { amount: formatOrderMoney(bill.totalCents) },
                        )}`}
                      </span>
                    )}
                    {bill && receivedPayments.length ? (
                      <Suspense fallback={null}>
                        <BillReceivedLine payments={receivedPayments} />
                      </Suspense>
                    ) : null}

                    {customerDocument !== null && (
                      <div className="channel-payment-document-row">
                        <span>{t("orders.channelPayment.document")}</span>
                        <code className="channel-payment-document">
                          {customerDocument}
                        </code>
                      </div>
                    )}
                  </section>
                )}
              </>
            ) : (
              <section className="order-detail-section order-comanda-pay">
                <div className="order-comanda-stamp-area">
                  {cancelConfirmed ? (
                    <span className="order-stamp" data-tone="danger">
                      {orderStatusLabel(t, "CANCELLED")}
                    </span>
                  ) : linkStampText?.stamp ? (
                    <span className="order-stamp" data-tone={linkStampText.tone}>
                      {linkStampText.stamp}
                    </span>
                  ) : bill ? (
                    <span
                      className="order-stamp"
                      data-tone={
                        bill.status === "PAID" || bill.status === "CLOSED"
                          ? "success"
                          : bill.status === "CANCELLED"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {t(billStatusKey[bill.status])}
                    </span>
                  ) : null}
                  {/* Como o cliente vai pagar: o mesmo que sai na comanda. So o
                      pedido do painel guarda a forma no proprio pedido. */}
                  {order.origin === "INTERNAL" && order.paymentIntent && (
                    <Suspense fallback={null}>
                      <PaymentIntentDetailRow
                        paymentIntent={order.paymentIntent}
                        cashTenderedCents={order.cashTenderedCents}
                        agreed={receivedPayments.length > 0}
                      />
                    </Suspense>
                  )}
                  {/* O pedido do link: a forma, o troco ou a ressalva, no
                      lugar da linha da forma do pedido do painel. */}
                  {linkStampText && (
                    <span className="order-comanda-pay-note" data-link-pay={linkStamp?.kind}>
                      {linkStampText.note}
                    </span>
                  )}
                  {bill && (
                    <span className="order-comanda-pay-note">
                      {/* Cancelado com conta: o carimbo e o CANCELADO, e a
                          situacao da conta (paga? e a pista do estorno)
                          continua dita aqui. */}
                      {cancelConfirmed
                        ? `${t("orders.detail.linkedBill")} · ${t(billStatusKey[bill.status])} · `
                        : ""}
                      {t("orders.detail.billTotal", {
                        amount: formatOrderMoney(bill.totalCents),
                      })}
                    </span>
                  )}
                  {bill && receivedPayments.length ? (
                    <Suspense fallback={null}>
                      <BillReceivedLine payments={receivedPayments} />
                    </Suspense>
                  ) : null}
                </div>
                <dl className="order-comanda-sum">
                  {showItemsSubtotal && (
                    <div>
                      <dt>{t("orders.detail.items")}</dt>
                      <dd>{formatOrderMoney(order.subtotalCents ?? 0)}</dd>
                    </div>
                  )}
                  <div className="is-total">
                    <dt>{t("orders.detail.orderTotal")}</dt>
                    <dd>
                      <strong className="order-detail-total" title={orderTotalTitle}>
                        {orderTotalText}
                      </strong>
                    </dd>
                  </div>
                </dl>
              </section>
            )}

            {isChannelOrder && (
              <>
                <section className="order-detail-section channel-card channel-fulfillment channel-logistics">
                  <header className="channel-card-head">
                    <span className="channel-card-kicker">{fulfillmentTitle}</span>
                    <span className="channel-mode" data-mode={fulfillmentMode}>
                      {fulfillmentMode === "ifood" && (
                        <span className="channel-mode-dot" aria-hidden="true" />
                      )}
                      {fulfillmentModeLabel}
                    </span>
                  </header>

                  {deliveryAddressLine && (
                    <div className="channel-address">
                      <MapPin size={16} aria-hidden="true" />
                      <div>
                        <strong className="channel-address-line">
                          {deliveryAddressLine}
                        </strong>
                        {noteFacts.address?.detail && (
                          <span className="channel-address-detail">
                            {noteFacts.address.detail}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                  {noteFacts.reference && (
                    <p className="channel-reference">
                      {t("orders.channelCard.reference", {
                        reference: noteFacts.reference,
                      })}
                    </p>
                  )}

                  {/* Linha da nota que o leitor nao reconhece: continua impressa,
                      com as quebras do servidor (pre-line). Nada da nota some. */}
                  {noteFacts.unknown.length > 0 && (
                    <div className="channel-note-rest">
                      <span>{t("orders.detail.instruction")}</span>
                      <strong className="order-fulfillment-note">
                        {noteFacts.unknown.join("\n")}
                      </strong>
                    </div>
                  )}

                  {order.customerPhone && !logistics?.customerPhoneLocalizer && (
                    <p className="channel-customer-phone">
                      <Phone size={14} aria-hidden="true" />
                      <span>{order.customerPhone}</span>
                    </p>
                  )}

                  <RemoteDataBoundary
                    state={logisticsState}
                    updatedAt={logisticsQuery.dataUpdatedAt}
                    surface="order-logistics"
                    onRetry={() => logisticsQuery.refetch()}
                    blockInteractionWhenStale
                    empty={
                      <p className="channel-logistics-hint">
                        {t("orders.channelLogistics.empty")}
                      </p>
                    }
                  >
                    {logistics ? (
                      <>
                        {/* O codigo NUNCA vira texto corrido de status: fica num
                          <code> monospace GRANDE com user-select:all — quem confere
                          seleciona com um clique e compara digito a digito. Sem
                          assumir comprimento. Pedido encerrado: o ladrilho fica,
                          tracejado e apagado, como historico. */}
                        {(logistics.pickupCode !== null ||
                          logistics.customerPhoneLocalizer !== null) && (
                          <div className="channel-code-tiles">
                            {logistics.pickupCode !== null && (
                              <div
                                className="channel-code-tile"
                                data-muted={orderIsLive ? undefined : "true"}
                                title={t("orders.channelLogistics.pickupCodeHint")}
                              >
                                <span className="channel-code-label">
                                  {t("orders.channelCard.pickupLabel")}
                                </span>
                                <code className="channel-pickup-code">
                                  {logistics.pickupCode}
                                </code>
                                {orderIsLive && (
                                  <small>{t("orders.channelCard.pickupShortHint")}</small>
                                )}
                              </div>
                            )}
                            {logistics.customerPhoneLocalizer !== null && (
                              <div
                                className="channel-code-tile"
                                data-muted={orderIsLive ? undefined : "true"}
                                title={t("orders.channelLogistics.localizerHint")}
                              >
                                <span className="channel-code-label">
                                  {t("orders.channelCard.localizerLabel")}
                                </span>
                                <code className="channel-pickup-code">
                                  {logistics.customerPhoneLocalizer}
                                </code>
                                {order.customerPhone && (
                                  <span
                                    className="channel-code-phone"
                                    title={t("orders.detail.phone")}
                                  >
                                    <Phone size={13} aria-hidden="true" />
                                    {order.customerPhone}
                                  </span>
                                )}
                                {orderIsLive && (
                                  <small>
                                    {t("orders.channelCard.localizerShortHint")}
                                  </small>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        {!orderIsLive &&
                          (logistics.pickupCode !== null ||
                            logistics.customerPhoneLocalizer !== null) && (
                            <p className="channel-code-history">
                              {t("orders.channelCard.codeHistory")}
                            </p>
                          )}

                        {latestLogisticsEvent && (
                          <p
                            className="channel-event-latest"
                            ref={eventMotionRef}
                            data-tone={
                              isCancellationEvent(latestLogisticsEvent.fullCode)
                                ? "danger"
                                : undefined
                            }
                          >
                            <time>{formatOrderTime(latestLogisticsEvent.at)}</time>
                            <span>
                              {logisticsEventLabel(t, latestLogisticsEvent.fullCode)}
                            </span>
                          </p>
                        )}
                      </>
                    ) : null}
                  </RemoteDataBoundary>
                </section>
              </>
            )}

            {!isChannelOrder && order.channel !== "DINE_IN" && (
              <section className="order-detail-section order-fulfillment-card">
                <header>
                  <strong>{t("orders.detail.fulfillment")}</strong>
                </header>
                <div>
                  <span>{t("orders.detail.customer")}</span>
                  <strong>
                    {order.customerName || t("orders.detail.customerFallback")}
                  </strong>
                </div>
                {order.customerPhone && (
                  <div>
                    <span>{t("orders.detail.phone")}</span>
                    <strong>{order.customerPhone}</strong>
                  </div>
                )}
                {order.delivery?.addressLine && (
                  <div>
                    <span>{t("orders.detail.destination")}</span>
                    <strong>{order.delivery.addressLine}</strong>
                  </div>
                )}
                {/* Pedido do link publico e da casa: a nota nao tem prefixo
                    conhecido e cai inteira aqui, com as quebras de linha (pre-line). */}
                {fulfillmentNoteRest && (
                  <div>
                    <span>{t("orders.detail.instruction")}</span>
                    <strong className="order-fulfillment-note">
                      {fulfillmentNoteRest}
                    </strong>
                  </div>
                )}
              </section>
            )}
          </div>
        </article>

        <section
          className="order-action"
          ref={actionRef}
          tabIndex={-1}
          onFocus={() => {
            focusInColumnRef.current = true;
          }}
          onBlur={(event) => {
            // Blur de no ja desligado (algum navegador o dispara na remocao)
            // nao conta como saida: a marca fica para o efeito acima.
            if (!event.target.isConnected) return;
            const next = event.relatedTarget;
            focusInColumnRef.current = next instanceof Node && event.currentTarget.contains(next);
          }}
          aria-label={t("orders.detail.actionAria")}
          data-focus={
            actionFocus
              ? "form"
              : decisionInFront
                ? "decision"
                : decisionLocked
                  ? "locked"
                  : undefined
          }
        >
          {/* Fechar: no canto da coluna, na linha do rotulo pequeno, sem
              fileira propria. A situacao do pedido ja esta no caminho. */}
          <button
            type="button"
            className="order-detail-close"
            onClick={onClose}
            aria-label={t("orders.detail.closeAria")}
          >
            <X size={18} />
          </button>
          {/* O pedido CANCELLED do iFood nao e "cancelado" ate o parceiro
              confirmar: o chip diz em que pe o cancelamento esta, como o
              rotulo da coluna. Le o mesmo estado da lista
              (`order.channelLink.cancellation`) como retaguarda enquanto a
              logistica ainda nao respondeu. */}
          {cancelChipState ? (
            <div className="order-action-state">
              <ChannelCancellationChip
                state={cancelChipState}
                origin={order.origin}
              />
            </div>
          ) : null}
          {/*
            * AS LINHAS DE RETORNO: o pouso do novo pedido e a faixa do erro, no
            * alto da coluna de acao, que fica sempre a vista. O erro nao expira:
            * quem tira e o operador, agindo de novo ou dispensando. `role="alert"`
            * porque isto interrompe — e uma decisao pendente.
            */}
          {landing || actionError || lateSince || noRunNotice || awaitingStorefrontDispatch ? (
            <div className="order-action-lines">
            {noRunNotice ? (
              <p className="order-detail-landed" data-tone="danger" role="status">
                {t("orders.storefrontInbox.noRunTitle")}
              </p>
            ) : null}
            {awaitingStorefrontDispatch ? (
              <p className="order-detail-landed" data-tone="warn">
                {/* O rotulo vem da tabela (a mesma palavra da linha da fila). */}
                {t(nextAction.labelKey)}
              </p>
            ) : null}
            {lateSince ? (
              <p className="order-detail-landed order-action-late" data-tone="late">
                <span>
                  <span role="status">{t("orders.card.late")}</span>
                  {` · ${lateSince}`}
                </span>
              </p>
            ) : null}
            {landing ? (
              <p className="order-detail-landed" data-tone={landing.tone} role="status">
                {landing.text}
              </p>
            ) : null}
            {actionError && (
              <p
                className="order-detail-action-error"
                role="alert"
                ref={actionErrorRef}
              >
                <span>{actionError}</span>
                {onDismissActionError && (
                  <button
                    type="button"
                    className="order-detail-action-error-dismiss"
                    onClick={onDismissActionError}
                  >
                    {t("common.dismiss")}
                  </button>
                )}
              </p>
            )}
            </div>
          ) : null}

          {/* Cancelar NO PARCEIRO: mesmo formulario da recusa (lista dinamica +
              detalhe), logo abaixo do bloco preso. O rotulo diz "solicitar": o
              desfecho no iFood e assincrono e chega como evento — afirmar
              "cancelado" antes disso seria mentira. */}
          {showReject && canCancelOnPartner && (
            <section className="order-review-panel order-detail-confirm">
              <div className="order-review-headline">
                <strong tabIndex={-1} data-focus-start="">
                  {t("orders.review.cancelOnPartnerTitle")}
                </strong>
                <span>{t("orders.review.cancelOnPartnerSubtitle")}</span>
              </div>
              <div className="order-review-reject">
                {ifoodReasonPicker}
                <div className="order-review-actions">
                  <button
                    className="ros-button is-danger ds-btn ds-btn-danger ds-btn-md"
                    data-lead-action={leadMark("cancelPartner")}
                    onClick={() => void confirmChannelCancellation()}
                    // Sem codigo da lista nao ha cancelamento valido no parceiro
                    // (o backend responderia 400 CHANNEL_CANCELLATION_CODE_REQUIRED).
                    disabled={
                      !canCancel ||
                      cancelling ||
                      rejectCode === null ||
                      (partnerReasonNeedsDetail &&
                        rejectDetail.trim().length < 3)
                    }
                  >
                    {cancelling
                      ? t("orders.review.cancelOnPartnerSending")
                      : t("orders.review.cancelOnPartnerConfirm")}
                  </button>
                  <button
                    className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                    onClick={() => {
                      setShowReject(false);
                      resetReasonForm();
                      returnFocusTo("cancelPartner");
                    }}
                    disabled={cancelling}
                  >
                    {t("common.back")}
                  </button>
                </div>
              </div>
            </section>
          )}

          {showCancel && canCancel && channelCommandAuthorityKnown && (
            <div className="order-cancel-form order-detail-confirm">
              <label>
                {t("orders.detail.cancelReason")}
                <textarea
                  data-focus-start=""
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder={t("orders.detail.cancelReasonPlaceholder")}
                  rows={3}
                />
              </label>
              <div>
                <button
                  className="is-danger"
                  data-lead-action={leadMark("cancel")}
                  disabled={!canCancel || reason.trim().length < 3 || cancelling}
                  onClick={() => void confirmCancellation()}
                >
                  {cancelling
                    ? t("orders.detail.cancelling")
                    : t("orders.detail.confirmCancel")}
                </button>
                <button
                  onClick={() => {
                    setShowCancel(false);
                    returnFocusTo("cancel");
                  }}
                >
                  {t("orders.detail.back")}
                </button>
              </div>
            </div>
          )}

          <div className="order-detail-body" data-lead={leadKey ?? undefined}>
            {leadClock && (
              <div className="order-action-lead" data-tone={leadClock.tone}>
                <span className="order-action-eyebrow">{t(leadClock.eyebrowKey)}</span>
                <strong className="order-action-big">{leadClock.value}</strong>
                {/* O tom veio do atraso: a palavra tambem, para o leitor de
                    tela. Nunca o atraso so por cor (nada de regiao viva). */}
                {delaySpeech !== "silent" ? (
                  <span className="sr-only">
                    {t(
                      isOrderCritical(order, clockNow)
                        ? "orders.card.critical"
                        : "orders.card.late",
                    )}
                  </span>
                ) : null}
              </div>
            )}
            {/* LOJA ONLINE SEM CORRIDA (3a): o aviso pede o "Entendi". O
                atalho para a Central de Rotas mora no pe, com os outros
                atalhos (na pilha ele empurrava a coluna para a rolagem). */}
            {noRunNotice ? (
              <section className="order-detail-section order-storefront-run">
                <p className="channel-logistics-hint">
                  {t("orders.storefrontInbox.noRunBody", {
                    name: order.customerName ?? "",
                  })}
                </p>
                <div className="order-review-actions">
                  {noRunNotice ? (
                    <button
                      type="button"
                      className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                      data-lead-action={leadMark("noRun")}
                      onClick={() => {
                        // O botao sai da tela: o foco pousa na coluna.
                        pendingFocusRef.current = "column";
                        setNoRunDismissedFor(order.id);
                      }}
                    >
                      {t("orders.storefrontInbox.noRunDismiss")}
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}
            {/* Disputa vem ANTES de tudo: e a unica coisa da tela com prazo em
                minutos correndo — depois do expiresAt o iFood decide sozinho. */}
            {dispute && (
              /* A1 (Onda 3): a regiao viva e so o aviso fixo (o chip). O
                  contador muda a cada segundo: dentro do alerta, o leitor de
                  tela o reanunciaria sem parar. `role="timer"` (aria-live
                  "off") o deixa legivel para quem navega ate ele. A `key`
                  pela disputa recria o alerta quando OUTRA disputa entra (o
                  no reaproveitado com o mesmo texto nao seria reanunciado); o
                  estado do formulario mora no painel, nao na secao. */
              <section key={dispute.disputeId} className="order-detail-section channel-dispute">
                <header className="channel-dispute-header">
                  <span className="channel-dispute-chip" role="alert">
                    <Handshake size={13} />
                    {t("orders.channelDispute.title")}
                  </span>
                  {disputeExpiresMs !== null &&
                    !disputeExpired &&
                    !disputeAnswered &&
                    (deadlineFront === "dispute" ? (
                      <span className="channel-dispute-deadline">
                        <span className="channel-dispute-eyebrow">
                          {t("orders.detailAction.replyIn")}
                        </span>
                        <strong className="channel-dispute-countdown" role="timer">
                          {disputeCountdown(disputeExpiresMs, nowTs)}
                        </strong>
                      </span>
                    ) : (
                      <strong className="channel-dispute-countdown" role="timer">
                        {t("orders.channelDispute.deadline", {
                          time: disputeCountdown(disputeExpiresMs, nowTs),
                        })}
                      </strong>
                    ))}
                </header>
                <p className="channel-dispute-scenario">
                  {disputeScenarioLabel(t, dispute.scenario)}
                </p>
                {/* O prazo sozinho nao informa nada: o que decide e o que acontece
                    QUANDO ele vence. Some depois de respondido ou vencido — ai o
                    desfecho ja e passado. */}
                {disputeTimeoutText && !disputeAnswered && !disputeExpired && (
                  <p className="channel-dispute-limits" role="status">
                    {disputeTimeoutText}
                  </p>
                )}
                {disputeAnswered ? (
                  <p className="channel-code-result is-valid" role="status">
                    {t("orders.channelDispute.responded")}
                  </p>
                ) : disputeExpired ? (
                  <p className="channel-code-result is-unavailable" role="status">
                    {t("orders.channelDispute.expired")}
                  </p>
                ) : (
                  <>
                    {!canCancel ? (
                      <p className="channel-review-locked" role="status">
                        {t("orders.channelDispute.locked")}
                      </p>
                    ) : !channelCommandAuthorityKnown ? (
                      /* Responder disputa mexe em dinheiro no parceiro e exige
                         `order.item.cancel`. Sem a permissao a tela mostra o prazo
                         (a informacao continua sendo dele) e diz QUEM resolve — tres
                         botoes que sempre devolvem 403 com contagem regressiva sao
                         piores que nenhum botao. */
                      <p className="channel-review-locked" role="status">
                        {t("remoteData.authorityRequired", {
                          defaultValue:
                            "Atualize os dados antes de responder esta disputa.",
                        })}
                      </p>
                    ) : disputeMode === null ? (
                      <div className="channel-dispute-actions">
                        <button
                          className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                          data-lead-action={leadMark("dispute")}
                          data-focus-return="dispute-ACCEPT"
                          disabled={disputeRespond.isPending}
                          // Com lista de motivos no evento, o clique ABRE o
                          // formulario: aceitar sem `reason` volta 400
                          // DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT e gasta o prazo.
                          onClick={() =>
                            disputeAcceptReasons.length > 0
                              ? setDisputeMode("ACCEPT")
                              : respondDispute({ kind: "ACCEPT" })
                          }
                        >
                          {disputeRespond.isPending
                            ? t("orders.channelDispute.responding")
                            : t("orders.channelDispute.accept")}
                        </button>
                        <button
                          className="ros-button is-danger ds-btn ds-btn-danger ds-btn-md"
                          data-focus-return="dispute-REJECT"
                          disabled={disputeRespond.isPending}
                          // Rejeitar EXIGE motivo (o parceiro devolve 400
                          // DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT sem {reason}):
                          // o clique abre o formulario, nunca dispara vazio.
                          onClick={() => setDisputeMode("REJECT")}
                        >
                          {t("orders.channelDispute.reject")}
                        </button>
                        {/* Um botao por ALTERNATIVA que o parceiro ofereceu (e que o
                            backend traduz). Os limites aparecem no formulario. */}
                        {refundAlternative && (
                          <button
                            className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                            data-focus-return="dispute-REFUND"
                            disabled={disputeRespond.isPending}
                            onClick={() => setDisputeMode("REFUND")}
                          >
                            {t("orders.channelDispute.proposeRefund")}
                          </button>
                        )}
                        {timeAlternative && (
                          <button
                            className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                            data-focus-return="dispute-ADDITIONAL_TIME"
                            disabled={disputeRespond.isPending}
                            onClick={() => setDisputeMode("ADDITIONAL_TIME")}
                          >
                            {t("orders.channelDispute.proposeTime")}
                          </button>
                        )}
                        {unsupportedAlternatives.length > 0 && (
                          <p className="channel-dispute-limits" role="status">
                            {t("orders.channelDispute.unsupportedAlternatives", {
                              types: unsupportedAlternatives
                                .map((entry) => entry.type.replaceAll("_", " "))
                                .join(", "),
                            })}
                          </p>
                        )}
                      </div>
                    ) : disputeMode === "ACCEPT" ? (
                      <div className="channel-dispute-form">
                        <span className="order-reject-pick" tabIndex={-1} data-focus-start="">
                          {t("orders.channelDispute.acceptReasonLabel")}
                        </span>
                        {/* Os codigos sao do PARCEIRO e mudam por disputa: a tela
                            humaniza o texto (underscore -> espaco) e nunca traduz
                            por tabela fixa — hardcode reprova a homologacao. */}
                        <div
                          className="order-reject-reasons"
                          role="radiogroup"
                          aria-label={t("orders.channelDispute.acceptReasonLabel")}
                        >
                          {disputeAcceptReasons.map((code) => (
                            <label key={code} className="order-reject-reason">
                              <input
                                type="radio"
                                name="channel-dispute-accept-reason"
                                value={code}
                                checked={disputeAcceptCode === code}
                                onChange={() => setDisputeAcceptCode(code)}
                              />
                              <span>{code.replaceAll("_", " ")}</span>
                            </label>
                          ))}
                        </div>
                        <label htmlFor="channel-dispute-accept-detail">
                          {t("orders.channelDispute.acceptDetailLabel")}
                        </label>
                        <div className="channel-code-check-row">
                          <input
                            id="channel-dispute-accept-detail"
                            value={disputeAcceptDetail}
                            maxLength={200}
                            onChange={(event) =>
                              setDisputeAcceptDetail(event.target.value)
                            }
                          />
                          <button
                            className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                            data-lead-action={leadMark("disputeForm")}
                            disabled={!disputeAcceptCode || disputeRespond.isPending}
                            onClick={() =>
                              disputeAcceptCode &&
                              respondDispute({
                                kind: "ACCEPT",
                                body: {
                                  reason: disputeAcceptCode,
                                  ...(disputeAcceptDetail.trim()
                                    ? { detailReason: disputeAcceptDetail.trim() }
                                    : {}),
                                },
                              })
                            }
                          >
                            {disputeRespond.isPending
                              ? t("orders.channelDispute.responding")
                              : t("orders.channelDispute.acceptSend")}
                          </button>
                          <button
                            className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                            onClick={() => setDisputeMode(null)}
                          >
                            {t("common.back")}
                          </button>
                        </div>
                      </div>
                    ) : disputeMode === "REJECT" ? (
                      <div className="channel-dispute-form">
                        <label htmlFor="channel-dispute-reject-reason">
                          {t("orders.channelDispute.rejectReasonLabel")}
                        </label>
                        <div className="channel-code-check-row">
                          <input
                            id="channel-dispute-reject-reason"
                            data-focus-start=""
                            value={disputeRejectInput}
                            autoFocus
                            maxLength={200}
                            onChange={(event) =>
                              setDisputeRejectInput(event.target.value)
                            }
                          />
                          <button
                            className="ros-button is-danger ds-btn ds-btn-danger ds-btn-md"
                            data-lead-action={leadMark("disputeForm")}
                            disabled={!disputeRejectValid || disputeRespond.isPending}
                            onClick={() =>
                              disputeRejectValid &&
                              respondDispute({
                                kind: "REJECT",
                                body: { reason: disputeRejectReason.slice(0, 200) },
                              })
                            }
                          >
                            {disputeRespond.isPending
                              ? t("orders.channelDispute.responding")
                              : t("orders.channelDispute.rejectSend")}
                          </button>
                          <button
                            className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                            onClick={() => setDisputeMode(null)}
                          >
                            {t("common.back")}
                          </button>
                        </div>
                      </div>
                    ) : disputeMode === "REFUND" ? (
                      <div className="channel-dispute-form">
                        <label htmlFor="channel-dispute-refund">
                          {t("orders.channelDispute.refundLabel")}
                        </label>
                        <div className="channel-code-check-row">
                          <input
                            id="channel-dispute-refund"
                            data-focus-start=""
                            inputMode="decimal"
                            placeholder={formatCurrency(0)}
                            value={refundInput}
                            autoFocus
                            aria-invalid={!refundResult.ok}
                            onChange={(event) =>
                              setRefundInput(event.target.value.slice(0, 128))
                            }
                          />
                          <button
                            className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                            data-lead-action={leadMark("disputeForm")}
                            disabled={
                              refundCents === null || disputeRespond.isPending
                            }
                            onClick={() =>
                              refundCents !== null &&
                              respondDispute({
                                kind: "ALTERNATIVE",
                                body: { type: "REFUND", amountCents: refundCents },
                              })
                            }
                          >
                            {disputeRespond.isPending
                              ? t("orders.channelDispute.responding")
                              : t("orders.channelDispute.sendProposal")}
                          </button>
                          <button
                            className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                            onClick={() => setDisputeMode(null)}
                          >
                            {t("common.back")}
                          </button>
                        </div>
                        {!refundResult.ok && (
                          <span className="ros-field-error" role="alert">
                            {t(moneyInputErrorKey(refundResult.code))}
                          </span>
                        )}
                        {/* Os LIMITES da alternativa, antes de digitar: teto e/ou a
                            lista de valores que o parceiro aceita (clique preenche). */}
                        {refundMaxCents !== null && (
                          <p className="channel-dispute-limits">
                            {t("orders.channelDispute.refundMax", {
                              amount: formatOrderMoney(refundMaxCents),
                            })}
                          </p>
                        )}
                        {refundAllowedCents && (
                          <div className="channel-dispute-limits">
                            <span>{t("orders.channelDispute.refundAllowed")}</span>
                            {refundAllowedCents.map((cents) => (
                              <button
                                key={cents}
                                type="button"
                                className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-sm channel-dispute-limit-chip"
                                onClick={() =>
                                  setRefundInput((cents / 100).toFixed(2))
                                }
                              >
                                {formatOrderMoney(cents)}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="channel-dispute-form">
                        <label htmlFor="channel-dispute-minutes">
                          {t("orders.channelDispute.minutesLabel")}
                        </label>
                        <div className="channel-code-check-row">
                          <input
                            id="channel-dispute-minutes"
                            data-focus-start=""
                            inputMode="numeric"
                            value={minutesInput}
                            autoFocus
                            onChange={(event) => setMinutesInput(event.target.value)}
                          />
                          <button
                            className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                            data-lead-action={leadMark("disputeForm")}
                            disabled={
                              additionalMinutes === null || disputeRespond.isPending
                            }
                            onClick={() =>
                              additionalMinutes !== null &&
                              respondDispute({
                                kind: "ALTERNATIVE",
                                body: {
                                  type: "ADDITIONAL_TIME",
                                  minutes: additionalMinutes,
                                },
                              })
                            }
                          >
                            {disputeRespond.isPending
                              ? t("orders.channelDispute.responding")
                              : t("orders.channelDispute.sendProposal")}
                          </button>
                          <button
                            className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                            onClick={() => setDisputeMode(null)}
                          >
                            {t("common.back")}
                          </button>
                        </div>
                        {allowedMinutes && (
                          <div className="channel-dispute-limits">
                            <span>{t("orders.channelDispute.minutesAllowed")}</span>
                            {allowedMinutes.map((minutes) => (
                              <button
                                key={minutes}
                                type="button"
                                className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-sm channel-dispute-limit-chip"
                                onClick={() => setMinutesInput(String(minutes))}
                              >
                                {t("orders.channelDispute.minutesChip", {
                                  count: minutes,
                                })}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {disputeRespond.isError && (
                      <p className="channel-code-result is-unavailable" role="status">
                        {t("orders.channelDispute.respondError")}
                      </p>
                    )}
                  </>
                )}
              </section>
            )}

            {/* O CLIENTE pediu para cancelar (CONSUMER_CANCELLATION_REQUESTED): a
                loja responde aceitando ou negando — sem resposta, o iFood decide
                sozinho e a loja e penalizada. O estado vem do backend; o prazo so
                aparece se o parceiro o publicou. */}
            {consumerCancellation && (
              <section
                // O pedido do cliente nao tem id proprio: o do pedido (com a
                // hora do pedido do cliente) recria o alerta quando outro
                // pedido com o mesmo aviso e aberto.
                key={`${order.id}:${consumerCancellation.requestedAt ?? ""}`}
                className={`order-detail-section channel-consumer-cancel is-${consumerCancellation.state.toLowerCase().replaceAll("_", "-")}`}
                // A1 (Onda 3): pendente, o alerta e so o pedido do cliente (o
                // titulo); o contador corre fora dele, como `role="timer"`.
                role={consumerCancellation.state === "PENDING" ? undefined : "status"}
              >
                <header className="channel-dispute-header">
                  <span className="channel-dispute-chip is-consumer">
                    <UserX size={13} />
                    {t("orders.consumerCancel.chip")}
                  </span>
                  {consumerExpiresMs !== null &&
                    consumerCancellation.state === "PENDING" &&
                    consumerExpiresMs > nowTs && (deadlineFront === "consumer" ? (
                      <span className="channel-dispute-deadline">
                        <span className="channel-dispute-eyebrow">
                          {t("orders.detailAction.replyIn")}
                        </span>
                        <strong className="channel-dispute-countdown" role="timer">
                          {disputeCountdown(consumerExpiresMs, nowTs)}
                        </strong>
                      </span>
                    ) : (
                      <strong className="channel-dispute-countdown" role="timer">
                        {t("orders.consumerCancel.deadline", {
                          time: disputeCountdown(consumerExpiresMs, nowTs),
                        })}
                      </strong>
                    ))}
                </header>
                <strong role={consumerCancellation.state === "PENDING" ? "alert" : undefined}>
                  {t("orders.consumerCancel.title")}
                </strong>
                <p className="channel-logistics-hint">
                  {t("orders.consumerCancel.requestedAt", {
                    time: formatOrderTime(consumerCancellation.requestedAt),
                  })}
                  {consumerCancellation.reason
                    ? ` · ${t("orders.channelCancel.requestedReason", { reason: consumerCancellation.reason })}`
                    : ""}
                  {consumerCancellation.code
                    ? ` · ${t("orders.channelCancel.requestedCode", { code: consumerCancellation.code })}`
                    : ""}
                </p>
                {consumerCancellation.state !== "PENDING" ? (
                  <p
                    className={`channel-code-result ${
                      consumerCancellation.state === "DECISION_REFUSED" ||
                      consumerCancellation.state === "EXPIRED"
                        ? "is-unavailable"
                        : "is-valid"
                    }`}
                    role="status"
                  >
                    {t(
                      consumerCancellationStateKeys[consumerCancellation.state] ??
                        "orders.consumerCancel.decisionSent",
                      {
                        decision: t(
                          consumerCancellation.decision === "DENY"
                            ? "orders.consumerCancel.deny"
                            : "orders.consumerCancel.accept",
                        ),
                      },
                    )}
                    {consumerCancellation.partnerReason
                      ? ` ${t("orders.channelCancel.partnerReason", { reason: consumerCancellation.partnerReason })}`
                      : ""}
                  </p>
                ) : consumerDecide.isSuccess ? (
                  <p className="channel-code-result is-valid" role="status">
                    {t("orders.consumerCancel.decisionSent", {
                      decision: t(
                        consumerDecide.variables === "deny"
                          ? "orders.consumerCancel.deny"
                          : "orders.consumerCancel.accept",
                      ),
                    })}
                  </p>
                ) : !canCancel ? (
                  <p className="channel-review-locked" role="status">
                    {t("orders.consumerCancel.locked")}
                  </p>
                ) : (
                  <>
                    <div className="channel-dispute-actions">
                      {/* Negar e o lider (prototipo `ifood-cliente-cancelar`): vem
                          primeiro; aceitar o cancelamento e o fantasma de baixo. */}
                      <button
                        className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                        data-lead-action={leadMark("consumer")}
                        disabled={
                          consumerDecide.isPending ||
                          !consumerCancellation.canDecide ||
                          !channelCommandAuthorityKnown
                        }
                        onClick={() => {
                          if (!cancelAuthorityRef.current) return;
                          consumerDecide.mutate("deny");
                        }}
                      >
                        {consumerDecide.isPending
                          ? t("orders.consumerCancel.sending")
                          : t("orders.consumerCancel.deny")}
                      </button>
                      <button
                        className="ros-button is-danger ds-btn ds-btn-danger ds-btn-md"
                        disabled={
                          consumerDecide.isPending ||
                          !consumerCancellation.canDecide ||
                          !channelCommandAuthorityKnown
                        }
                        onClick={() => {
                          if (!cancelAuthorityRef.current) return;
                          consumerDecide.mutate("accept");
                        }}
                      >
                        {consumerDecide.isPending
                          ? t("orders.consumerCancel.sending")
                          : t("orders.consumerCancel.accept")}
                      </button>
                    </div>
                    {consumerDecide.isError && (
                      <p className="channel-code-result is-unavailable" role="status">
                        {t("orders.consumerCancel.error")}
                      </p>
                    )}
                  </>
                )}
              </section>
            )}

            {/* O iFood NEGOU o cancelamento pedido pela recusa local: o pedido
                segue vivo la, esperando producao — este e o unico aviso proativo
                entre "recusei" e "a loja foi penalizada". */}
            {cancellationRefused && (
              <section
                className="order-detail-section channel-cancel-refused"
                role="alert"
              >
                {/* Com o rotulo da coluna (chip) ja dizendo a RECUSA, o titulo
                    repetiria a frase (1b). Com outro rotulo (a recusa veio da
                    linha do tempo e o estado diz "sem resposta" ou "pedido"),
                    ou sem rotulo nenhum, o titulo e quem diz o fato. */}
                {cancelChipState === "REFUSED_BY_PARTNER" ? null : (
                  <strong>{t("orders.channelCancel.refusedTitle")}</strong>
                )}
                <p className="channel-code-result is-unavailable">
                  {t("orders.channelCancel.refusedBody")}
                </p>
                {channelCancellation?.partnerReason && (
                  <p className="channel-logistics-hint">
                    {t("orders.channelCancel.partnerReason", {
                      reason: channelCancellation.partnerReason,
                    })}
                  </p>
                )}
              </section>
            )}

            {/* O cancelamento pedido DAQUI, em cada fase: solicitado (o iFood ainda
                nao respondeu), confirmado pelo iFood, nao confirmado (timeout) ou
                nunca enviado. A recusa explicita tem a secao acima. Quem pediu e o
                motivo aparecem sempre — e a contestacao do cliente que pergunta.
                CONFIRMADO pelo iFood ja e dito UMA vez, no chip do cabecalho: a
                secao so aparece para acrescentar o que o iFood respondeu. */}
            {channelCancellation &&
              channelCancellation.state !== "REFUSED_BY_PARTNER" &&
              (channelCancellation.state !== "CANCELLED_BY_PARTNER" ||
                Boolean(channelCancellation.partnerReason)) && (
              <section
                className={`order-detail-section channel-cancel-state is-${channelCancellation.state.toLowerCase().replaceAll("_", "-")}`}
                role={
                  channelCancellation.state === "CANCELLED_BY_PARTNER"
                    ? undefined
                    : "status"
                }
              >
                {/* Sem titulo (1b): o rotulo da coluna (chip) ja diz o estado
                    UMA vez, para os olhos e para o leitor de tela. */}
                <p
                  className={
                    channelCancellation.state === "CANCELLED_BY_PARTNER"
                      ? "channel-logistics-hint"
                      : "channel-code-result is-unavailable"
                  }
                >
                  {t(
                    channelCancellation.state === "CANCELLED_BY_PARTNER"
                      ? "orders.channelCancel.cancelledByPartnerBody"
                      : channelCancellation.state === "UNCONFIRMED_BY_PARTNER"
                        ? "orders.channelCancel.unconfirmedBody"
                        : channelCancellation.state === "NOT_DELIVERED_TO_PARTNER"
                          ? "orders.channelCancel.notDeliveredBody"
                          : "orders.channelCancel.requestedBody",
                  )}
                </p>
                {channelCancellation.partnerReason && (
                  <p className="channel-logistics-hint">
                    {t("orders.channelCancel.partnerReason", {
                      reason: channelCancellation.partnerReason,
                    })}
                  </p>
                )}
              </section>
            )}

            {/* Quem pediu, quando e por que — a linha CANCELLATION_REQUESTED da
                timeline so tem hora; o detalhe vive aqui. Com quem pediu, a hora
                vai na mesma linha ("Pedido por Luiz · 19:58"): a linha propria
                repetia o rotulo da coluna (1b). */}
            {channelCancellation && (channelCancellation.requestedByName || channelCancellation.reason) && (
              <dl className="channel-cancel-request">
                {channelCancellation.requestedAt && !channelCancellation.requestedByName && (
                  <div>
                    <dt>{logisticsEventLabel(t, "CANCELLATION_REQUESTED")}</dt>
                    <dd>{formatOrderTime(channelCancellation.requestedAt)}</dd>
                  </div>
                )}
                {channelCancellation.requestedByName && (
                  <div>
                    <dd>
                      {t("orders.channelCancel.requestedBy", {
                        name: channelCancellation.requestedByName,
                      })}
                      {channelCancellation.requestedAt
                        ? ` · ${formatOrderTime(channelCancellation.requestedAt)}`
                        : null}
                    </dd>
                  </div>
                )}
                {channelCancellation.reason && (
                  <div>
                    <dd>
                      {t("orders.channelCancel.requestedReason", {
                        reason: channelCancellation.reason,
                      })}
                    </dd>
                  </div>
                )}
                {channelCancellation.cancellationCode && (
                  <div>
                    <dd>
                      {t("orders.channelCancel.requestedCode", {
                        code: channelCancellation.cancellationCode,
                      })}
                    </dd>
                  </div>
                )}
              </dl>
            )}

            {/* REABRIR: so quando o backend diz que o parceiro NAO cancelou e que
                o estado anterior foi guardado (`canReopen`). Mesma permissao do
                cancelamento (`order.item.cancel`) e mesma autoridade remota: um
                botao que devolve 403 e pior que nenhum. */}
            {channelCancellation?.canReopen && canCancel && (
              <section className="order-detail-section channel-cancel-reopen">
                <p className="channel-logistics-hint">
                  {t("orders.channelCancel.reopenHint")}
                </p>
                {reopenChannel.isSuccess ? (
                  <p className="channel-code-result is-valid" role="status">
                    {t("orders.channelCancel.reopened")}
                  </p>
                ) : (
                  <>
                    <button
                      className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                      data-lead-action={leadMark("reopen")}
                      onClick={() => {
                        if (!cancelAuthorityRef.current) return;
                        reopenChannel.mutate();
                      }}
                      disabled={
                        reopenChannel.isPending || !channelCommandAuthorityKnown
                      }
                    >
                      {reopenChannel.isPending
                        ? t("orders.channelCancel.reopening")
                        : t("orders.channelCancel.reopen")}
                    </button>
                    {reopenChannel.isError && (
                      <p className="channel-code-result is-unavailable" role="alert">
                        {t("orders.channelCancel.reopenError")}
                      </p>
                    )}
                  </>
                )}
              </section>
            )}

            {/* AGENDADO: o cliente escolheu a hora; o chip warning + as duas horas
                (entrega e inicio de preparo) ficam na frente de quem decide. */}
            {isScheduled && (
              <section className="order-detail-section channel-schedule">
                <header className="channel-schedule-header">
                  <span className="channel-schedule-chip">
                    <CalendarClock size={13} />
                    {t("orders.channelSchedule.chip")}
                  </span>
                  <strong>{t("orders.channelSchedule.title")}</strong>
                </header>
                {schedule?.scheduledTo && (
                  <div className="channel-schedule-row">
                    <span>{t("orders.channelSchedule.deliveryAtLabel")}</span>
                    <strong>{formatScheduleWhen(t, schedule.scheduledTo)}</strong>
                  </div>
                )}
                {schedule?.preparationStartAt && (
                  <div className="channel-schedule-row">
                    <span>{t("orders.channelSchedule.prepareAtLabel")}</span>
                    <strong>
                      {formatScheduleWhen(t, schedule.preparationStartAt)}
                    </strong>
                  </div>
                )}
                {/* Hora de RECEBIMENTO (relogio do parceiro quando existe): o SLA
                    do agendado conta do inicio do preparo, mas quem decide precisa
                    ver quando o cliente fechou o pedido. */}
                {order && (
                  <div className="channel-schedule-row">
                    <span>{t("orders.channelSchedule.receivedAtLabel")}</span>
                    <strong>
                      {formatScheduleWhen(
                        t,
                        channelReceivedAt({
                          createdAt: order.createdAt,
                          partnerCreatedAt:
                            order.channelLink?.partnerCreatedAt ?? null,
                        }),
                      )}
                    </strong>
                  </div>
                )}
                {preparationNotDue && (
                  <p className="channel-schedule-warning" role="status">
                    {t("orders.channelSchedule.dontStartBefore")}
                  </p>
                )}
              </section>
            )}

            {awaitingReview && (
              <section className="order-review-panel">
                <div className="order-review-headline">
                  <strong>{t("orders.review.title")}</strong>
                  <span>
                    {order.origin === "IFOOD"
                      ? t("orders.review.subtitleIfood")
                      : order.origin === "NINETYNINE_FOOD"
                        ? t("orders.review.subtitleNinetyNineFood")
                        : t("orders.review.subtitleLink")}
                  </span>
                </div>

                {showReject && canCancel ? (
                  <div className="order-review-reject">
                    {usesPartnerReasons ? (
                      ifoodReasonPicker
                    ) : (
                      <>
                        <label htmlFor="channel-reject-reason">
                          {t("orders.review.reasonLabel")}
                        </label>
                        <input
                          id="channel-reject-reason"
                          value={rejectReason}
                          onChange={(event) => setRejectReason(event.target.value)}
                          placeholder={t("orders.review.reasonPlaceholder")}
                          maxLength={200}
                          autoFocus
                        />
                      </>
                    )}
                    <div className="order-review-actions">
                      <button
                        className="ros-button is-danger ds-btn ds-btn-danger ds-btn-md"
                        data-lead-action={leadMark("reject")}
                        onClick={() => void confirmRejection()}
                        // iFood: sem codigo escolhido nao ha recusa valida (o
                        // backend responderia 400). Link: sem motivo o backend
                        // recusa de qualquer jeito; travar aqui evita a ida ate o
                        // servidor so para voltar com erro.
                        disabled={
                          !canCancel ||
                          reviewing ||
                          (usesPartnerReasons
                            ? rejectCode === null ||
                              (partnerReasonNeedsDetail &&
                                rejectDetail.trim().length < 3)
                            : rejectReason.trim().length < 3)
                        }
                      >
                        {/* O BOTAO conta que o comando esta indo. Era o cartao
                            flutuante que dizia isso, e ele sumia antes da resposta
                            do parceiro. */}
                        {reviewing
                          ? t("orders.review.rejecting")
                          : t("orders.review.confirmReject")}
                      </button>
                      <button
                        className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                        onClick={() => {
                          setShowReject(false);
                          setRejectReason("");
                          setRejectDetail("");
                          setRejectCode(null);
                          returnFocusTo("reject");
                        }}
                        disabled={reviewing || !canCancel}
                      >
                        {t("common.back")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="order-review-actions">
                    <button
                      className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                      data-lead-action={leadMark("review")}
                      onClick={() => {
                        if (!channelCommandAuthorityKnown) return;
                        void onAccept();
                      }}
                      disabled={reviewing || !channelCommandAuthorityKnown}
                    >
                      {reviewing
                        ? t("orders.review.accepting")
                        : t("orders.review.accept")}
                    </button>
                    {/* Recusar exige `order.item.cancel` no backend (a rota E a
                        lista de motivos). Sem a permissao o botao simplesmente nao
                        existe — oferece-lo levava a um 403 com o SLA correndo. */}
                    {canCancel && (
                      <button
                        className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                        data-focus-return="reject"
                        onClick={() => {
                          setShowReject(true);
                          revealFormBelowTop("reject");
                        }}
                        disabled={reviewing || !channelCommandAuthorityKnown}
                      >
                        {t("orders.review.reject")}
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* readyToPickup: um aviso, nao um estado local — o resultado real
                chega como evento do parceiro. Sucesso trava o botao: avisar duas
                vezes chamaria o cliente/entregador duas vezes. */}
            {canNotifyReady && (
              <section className="order-detail-section channel-ready">
                <button
                  className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                  data-lead-action={leadMark("ready")}
                  disabled={readyNotify.isPending || readyNotify.isSuccess}
                  onClick={() => {
                    if (!readyAuthorityRef.current) return;
                    readyNotify.mutate();
                  }}
                >
                  <BellRing size={15} />
                  {readyNotify.isPending
                    ? t("orders.channelReady.sending")
                    : readyNotify.isSuccess
                      ? t("orders.channelReady.done")
                      : t("orders.channelReady.button")}
                </button>
                {/* Quem o aviso chama, ao lado do botao: o entregador do iFood na
                    entrega, o cliente na retirada e no consumo no local. */}
                <p className="channel-logistics-hint">
                  {t(
                    order.channel === "DELIVERY"
                      ? "orders.channelCard.readyHintCourier"
                      : "orders.channelCard.readyHintCustomer",
                  )}
                </p>
                {/* A recusa do servidor (S7) diz o que falta: a praca viva, a
                    entrega propria ou o cancelamento aberto. "Tente de novo" so
                    para a falha que tentar de novo pode resolver. */}
                {readyNotify.isError && (
                  <p className="channel-code-result is-unavailable" role="status">
                    {channelReadyRefusal(readyNotify.error) ??
                      t("orders.channelReady.error")}
                  </p>
                )}
              </section>
            )}

            {/* "Saiu para entrega": o dispatch do pedido no parceiro, pela tela, para
                a loja que entrega com gente propria. Sucesso trava o botao — o
                desfecho real chega como evento; e a Central de Rotas, quando usada,
                enfileira o MESMO comando (mesma chave), sem duplicar. */}
            {canDispatchOrder && (
              <section className="order-detail-section channel-ready channel-dispatch">
                <button
                  className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                  data-lead-action={leadMark("dispatch")}
                  disabled={
                    dispatchNotify.isPending ||
                    dispatchNotify.isSuccess ||
                    // O parceiro ja encerrou o pedido: repetir so compra o mesmo 409.
                    channelDispatchAlreadyConcluded(dispatchNotify.error)
                  }
                  onClick={() => {
                    if (!dispatchAuthorityRef.current) return;
                    dispatchNotify.mutate();
                  }}
                >
                  <Truck size={15} />
                  {dispatchNotify.isPending
                    ? t("orders.channelDispatch.sending")
                    : dispatchNotify.isSuccess
                      ? t("orders.channelDispatch.done")
                      : t("orders.channelDispatch.button")}
                </button>
                <p className="channel-logistics-hint">
                  {t("orders.channelDispatch.hint")}
                </p>
                {dispatchNotify.isError && (
                  <p className="channel-code-result is-unavailable" role="status">
                    {channelDispatchRefusal(dispatchNotify.error) ??
                      t(channelDispatchErrorKey(dispatchNotify.error))}
                  </p>
                )}
              </section>
            )}

            {(order.kitchenTickets?.length ?? 0) > 0 && (
              <section className="order-detail-section order-production-card">
                <header>
                  <strong>{t("orders.detail.production")}</strong>
                </header>
                <div className="order-production-list">
                  {order.kitchenTickets?.map((ticket) => {
                    // A hora que conta para cada estado: quando ficou pronta, quando
                    // saiu, quando comecou. Sem carimbo, sem hora inventada.
                    const at =
                      ticket.status === "READY"
                        ? ticket.readyAt
                        : ticket.status === "DELIVERED"
                          ? ticket.deliveredAt
                          : ticket.status === "IN_PREPARATION"
                            ? ticket.startedAt
                            : null;
                    return (
                      <span
                        key={ticket.id}
                        className="order-production-chip"
                        data-tone={ticketStatusTones[ticket.status] ?? "info"}
                      >
                        <b>
                          {ticket.kitchenStation?.name ??
                            t("orders.detail.stationFallback")}
                        </b>
                        <span>
                          {ticketStatusKeys[ticket.status]
                            ? t(ticketStatusKeys[ticket.status])
                            : ticket.status}
                          {at ? ` ${formatOrderTime(at)}` : ""}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </section>
            )}

            {/* O caminho fica antes da faixa viva: assim o "N eventos do
                iFood" (ultimo da faixa) e o historico do pedido (ultimo do
                corpo) dividem uma linha so, colados. */}
            {showPath && (
              <ol className="order-path" aria-label={t("orders.detail.path.aria")}>
                {pathSteps.map((pathStep) => (
                  <li
                    key={pathStep.key}
                    className="order-path-step"
                    data-state={pathStep.state}
                  >
                    <span className="order-path-dot" aria-hidden="true" />
                    <span>{t(pathStep.labelKey)}</span>
                    {pathStep.at ? <time>{formatOrderTime(pathStep.at)}</time> : null}
                  </li>
                ))}
              </ol>
            )}

            {isChannelOrder && (
              <>
                {/*
                  * A FAIXA VIVA DA ENTREGA, na largura toda embaixo dos dois cartoes:
                  * quem coleta, o que ainda se confere ou rastreia, e a historia
                  * contada. Morava no pe do cartao ENTREGA e o esticava ate 600 px,
                  * empurrando a conta do PAGAMENTO para fora da tela. So existe com a
                  * logistica exibivel (o carregando e o indisponivel ja estao ditos
                  * pela boundary do cartao), e com dado velho fica inerte, como o
                  * conteudo da boundary com `blockInteractionWhenStale`.
                  */}
                {logistics && hasLogisticsStrip && (
                  <section
                    className="order-detail-section channel-live-strip"
                    inert={logisticsStale ? true : undefined}
                    aria-disabled={logisticsStale ? "true" : undefined}
                  >
                    {logistics.courier && (
                      <div className="channel-courier">
                        {logistics.courier.photoUrl ? (
                          <img
                            className="channel-courier-photo"
                            src={logistics.courier.photoUrl}
                            alt=""
                          />
                        ) : (
                          <span
                            className="channel-courier-avatar"
                            aria-hidden="true"
                          >
                            {(logistics.courier.name ?? "")
                              .trim()
                              .charAt(0)
                              .toUpperCase() || "?"}
                          </span>
                        )}
                        <div>
                          <strong>
                            {logistics.courier.name ??
                              t("orders.channelLogistics.courierFallback")}
                          </strong>
                          {courierVehicleLabel(
                            t,
                            logistics.courier.vehicleType,
                          ) && (
                            <span>
                              {courierVehicleLabel(
                                t,
                                logistics.courier.vehicleType,
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* As ACOES da entrega so existem com o pedido vivo: entregue
                      ou cancelado, conferir coleta, confirmar entrega e rastrear
                      entregador nao tem mais o que decidir. */}
                    {logisticsLiveActionsPresent && (
                      <div className="channel-live-actions">
                        {logistics.pickupCode !== null && (
                          <div className="channel-code-check">
                            {showPickupCheck ? (
                              <>
                                <label htmlFor="channel-pickup-check-input">
                                  {t("orders.channelLogistics.pickupCheckLabel")}
                                </label>
                                <div className="channel-code-check-row">
                                  {/* Sem assumir formato NEM comprimento: o
                                    contrato do parceiro manda nao assumir tamanho
                                    (o DTO aceita 1-32), e um codigo com letra ou
                                    7+ digitos precisa ser conferivel — filtrar
                                    digitos aqui bloquearia a coleta exatamente no
                                    caso que o backend suporta. */}
                                  <input
                                    id="channel-pickup-check-input"
                                    maxLength={32}
                                    value={pickupInput}
                                    autoFocus
                                    onChange={(event) => {
                                      setPickupInput(event.target.value);
                                      resetPickupCheck();
                                    }}
                                  />
                                  <button
                                    className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                                    disabled={
                                      !channelCommandAuthorityKnown ||
                                      pickupInput.trim().length === 0 ||
                                      pickupCheck.isPending
                                    }
                                    onClick={() => {
                                      if (!channelCommandAuthorityKnown) return;
                                      pickupCheck.mutate(pickupInput.trim());
                                    }}
                                  >
                                    {pickupCheck.isPending
                                      ? t("orders.channelLogistics.checking")
                                      : t("orders.channelLogistics.checkAction")}
                                  </button>
                                  <button
                                    className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                                    onClick={() => {
                                      setShowPickupCheck(false);
                                      setPickupInput("");
                                      resetPickupCheck();
                                    }}
                                  >
                                    {t("common.back")}
                                  </button>
                                </div>
                                {pickupCheck.data && (
                                  <p
                                    className={`channel-code-result ${
                                      pickupCheck.data.valid
                                        ? "is-valid"
                                        : "is-invalid"
                                    }`}
                                    role="status"
                                  >
                                    {pickupCheck.data.valid
                                      ? t("orders.channelLogistics.pickupValid")
                                      : t(
                                          "orders.channelLogistics.pickupInvalid",
                                        )}{" "}
                                    {pickupCheck.data.source === "PARTNER"
                                      ? t("orders.channelLogistics.sourcePartner")
                                      : t("orders.channelLogistics.sourceLocal")}
                                  </p>
                                )}
                                {pickupCheck.isError && (
                                  <p
                                    className="channel-code-result is-unavailable"
                                    role="status"
                                  >
                                    {t("orders.channelLogistics.checkUnavailable")}
                                  </p>
                                )}
                              </>
                            ) : (
                              <button
                                className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                                disabled={!channelCommandAuthorityKnown}
                                onClick={() => setShowPickupCheck(true)}
                              >
                                {t("orders.channelLogistics.checkPickup")}
                              </button>
                            )}
                          </div>
                        )}

                        {/* Confirmacao de entrega e da ENTREGA PROPRIA: com
                          logistica do iFood quem conclui e o parceiro, e
                          oferecer o botao aqui concluiria o pedido de outra
                          operacao. */}
                        {logistics.deliveredBy === "MERCHANT" &&
                          canConfirmDelivery &&
                          channelCommandAuthorityKnown && (
                            <div className="channel-code-check">
                              {showDropConfirm ? (
                                <>
                                  <label htmlFor="channel-drop-confirm-input">
                                    {t("orders.channelLogistics.dropConfirmLabel")}
                                  </label>
                                  <div className="channel-code-check-row">
                                    {/* Mesma regra do codigo de coleta: sem
                                      assumir formato nem comprimento (DTO aceita
                                      1-32). */}
                                    <input
                                      id="channel-drop-confirm-input"
                                      maxLength={32}
                                      value={dropInput}
                                      autoFocus
                                      onChange={(event) => {
                                        setDropInput(event.target.value);
                                        resetDropVerify();
                                      }}
                                    />
                                    <button
                                      className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                                      disabled={
                                        !deliveryConfirmAuthorityRef.current ||
                                        dropInput.trim().length === 0 ||
                                        dropVerify.isPending
                                      }
                                      onClick={() => {
                                        if (!deliveryConfirmAuthorityRef.current)
                                          return;
                                        dropVerify.mutate(dropInput.trim());
                                      }}
                                    >
                                      {dropVerify.isPending
                                        ? t("orders.channelLogistics.confirming")
                                        : t(
                                            "orders.channelLogistics.confirmAction",
                                          )}
                                    </button>
                                    <button
                                      className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                                      onClick={() => {
                                        setShowDropConfirm(false);
                                        setDropInput("");
                                        resetDropVerify();
                                      }}
                                    >
                                      {t("common.back")}
                                    </button>
                                  </div>
                                  {dropVerify.data &&
                                    (dropVerify.data.valid ? (
                                      <p
                                        className="channel-code-result is-valid"
                                        role="status"
                                      >
                                        {t("orders.channelLogistics.dropValid")}
                                      </p>
                                    ) : dropVerify.data.unavailable ? (
                                      <p
                                        className="channel-code-result is-unavailable"
                                        role="status"
                                      >
                                        {t(
                                          "orders.channelLogistics.dropUnavailable",
                                        )}
                                      </p>
                                    ) : (
                                      <p
                                        className="channel-code-result is-invalid"
                                        role="status"
                                      >
                                        {t("orders.channelLogistics.dropInvalid")}
                                      </p>
                                    ))}
                                  {dropVerify.isError && (
                                    <p
                                      className="channel-code-result is-unavailable"
                                      role="status"
                                    >
                                      {t("orders.channelLogistics.dropUnavailable")}
                                    </p>
                                  )}
                                </>
                              ) : (
                                <button
                                  className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                                  disabled={!deliveryConfirmAuthorityRef.current}
                                  onClick={() => setShowDropConfirm(true)}
                                >
                                  {t("orders.channelLogistics.confirmDelivery")}
                                </button>
                              )}
                            </div>
                          )}

                        {/* So logistica do IFOOD tem tracking — e so DEPOIS da
                          alocacao (`trackingAvailable`, calculado pelo backend a
                          partir do ASSIGN_DRIVER na timeline). Antes disso o
                          botao fica desabilitado com o motivo dito: chamar o
                          endpoint sem entregador so queimaria o rate limit para
                          ouvir 404. */}
                        {logistics.deliveredBy === "IFOOD" && (
                          <div className="channel-tracking">
                            <button
                              className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                              disabled={trackingQuery.isFetching || !trackingAvailable}
                              onClick={() => {
                                if (!channelAuthorityRef.current) return;
                                if (trackingRequested) void trackingQuery.refetch();
                                else setTrackingRequested(true);
                              }}
                            >
                              <MapPin size={15} />
                              {trackingQuery.isFetching
                                ? t("orders.channelLogistics.trackingLoading")
                                : t("orders.channelLogistics.trackingButton")}
                            </button>
                            {!trackingAvailable && (
                              <p
                                className="channel-code-result is-unavailable"
                                role="status"
                              >
                                {t("orders.channelLogistics.trackingNotAllocated")}
                              </p>
                            )}
                            {trackingRequested &&
                              tracking &&
                              (tracking.unavailable ? (
                                <p
                                  className="channel-code-result is-unavailable"
                                  role="status"
                                >
                                  {tracking.reason === "NOT_ALLOCATED"
                                    ? t("orders.channelLogistics.trackingNotAllocated")
                                    : tracking.reason === "NOT_IFOOD_LOGISTICS"
                                      ? t("orders.channelLogistics.trackingNotIfood")
                                      : t("orders.channelLogistics.trackingError")}
                                </p>
                              ) : typeof tracking.latitude === "number" &&
                                typeof tracking.longitude === "number" ? (
                                <div
                                  className="channel-tracking-position"
                                  role="status"
                                >
                                  <strong>
                                    {t("orders.channelLogistics.trackingPosition", {
                                      latitude: tracking.latitude.toFixed(5),
                                      longitude: tracking.longitude.toFixed(5),
                                    })}
                                  </strong>
                                  {tracking.expectedDelivery && (
                                    <span>
                                      {t("orders.channelLogistics.trackingEta", {
                                        time: formatOrderTime(
                                          tracking.expectedDelivery,
                                        ),
                                      })}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                /* 2xx sem coordenada utilizavel (sandbox manda
                                 0,0; o adapter zera para null): posicao ausente e
                                 estado, e null.toFixed derrubaria o painel
                                 inteiro. */
                                <div
                                  className="channel-tracking-position"
                                  role="status"
                                >
                                  <strong>
                                    {t("orders.channelLogistics.trackingNoPosition")}
                                  </strong>
                                  {tracking.expectedDelivery && (
                                    <span>
                                      {t("orders.channelLogistics.trackingEta", {
                                        time: formatOrderTime(
                                          tracking.expectedDelivery,
                                        ),
                                      })}
                                    </span>
                                  )}
                                </div>
                              ))}
                            {trackingRequested && trackingQuery.isError && (
                              <p
                                className="channel-code-result is-unavailable"
                                role="status"
                              >
                                {t("orders.channelLogistics.trackingError")}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* A historia da entrega, contada e recolhida: o ultimo
                      evento ja esta a vista no cartao ENTREGA. Evento fora do
                      mapa aparece cru em vez de sumir. */}
                    {logistics.timeline.length > 0 && (
                      <details className="channel-events">
                        <summary>
                          <ChevronDown size={14} aria-hidden="true" />
                          {t("orders.channelCard.events", {
                            count: logistics.timeline.length,
                          })}
                        </summary>
                        <ol className="channel-logistics-timeline">
                          {logistics.timeline.map((event, index) => (
                            <li
                              key={`${event.fullCode}-${event.at}-${index}`}
                              data-tone={
                                isCancellationEvent(event.fullCode)
                                  ? "danger"
                                  : index === logistics.timeline.length - 1
                                    ? "latest"
                                    : undefined
                              }
                            >
                              <span>{formatOrderTime(event.at)}</span>
                              <strong>
                                {logisticsEventLabel(t, event.fullCode)}
                              </strong>
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </section>
                )}
              </>
            )}

            <OrderTimeline order={order} />
          </div>

          {/* O PE DA COLUNA: atalhos e comandos quietos numa fileira so, que
              quebra; o destrutivo por ultimo. */}
          {hasLinks || hasCommandBar ? (
            <div className="order-action-foot">
            {hasLinks && (
              <nav
                className="order-detail-links"
                aria-label={t("orders.detail.linksAria")}
              >
                {table?.id && (
                  <button type="button" onClick={() => onOpenTable(table.id)}>
                    <MapPin size={14} aria-hidden="true" />
                    {t("orders.detail.openTable")}
                  </button>
                )}
                {deliveryLink && onGoToDelivery ? (
                  <button type="button" onClick={onGoToDelivery}>
                    <Truck size={14} aria-hidden="true" />
                    {t("nav.delivery.label")}
                  </button>
                ) : null}
                {hasKitchen && (
                  <button type="button" onClick={onGoToKitchen}>
                    <ChefHat size={14} aria-hidden="true" />
                    {t("orders.detail.viewKitchen")}
                  </button>
                )}
                {hasBar && (
                  <button type="button" onClick={onGoToBar}>
                    <Wine size={14} aria-hidden="true" />
                    {t("orders.detail.viewBar")}
                  </button>
                )}
                {table?.status === "WAITING_PAYMENT" && (
                  <button type="button" onClick={onGoToBilling}>
                    <CreditCard size={14} aria-hidden="true" />
                    {t("orders.detail.viewBill")}
                  </button>
                )}
                {receivable && onOpenBill ? (
                  <button type="button" id="order-detail-receive" className="order-detail-receive" onClick={() => onOpenBill(receivable.id)}>
                    <CreditCard size={14} aria-hidden="true" />
                    {t("orders.detail.receiveBill", {
                      amount: formatOrderMoney(receivable.totalCents - receivable.paidCents),
                    })}
                  </button>
                ) : null}
              </nav>
            )}
            {hasCommandBar && (
              <footer className="order-detail-actions">
                {canEditOrder && (
                  <button
                    type="button"
                    className="is-primary"
                    onClick={() => onEdit?.(order)}
                  >
                    {t("orders.edit.open")}
                  </button>
                )}
                {(canCancelDraft || canCancelSent) && (
                  <button
                    type="button"
                    className="is-danger"
                    data-focus-return="cancel"
                    onClick={() => {
                      const opening = !showCancel;
                      setShowCancel(opening);
                      if (opening) revealFormBelowTop("cancel");
                    }}
                  >
                    {t("orders.detail.cancelOrder")}
                  </button>
                )}
                {canCancelOnPartner && (
                  <button
                    type="button"
                    className="is-danger"
                    data-focus-return="cancelPartner"
                    onClick={() => {
                      const opening = !showReject;
                      setShowReject(opening);
                      resetReasonForm();
                      if (opening) revealFormBelowTop("cancelPartner");
                    }}
                    disabled={cancelling}
                  >
                    {t("orders.review.cancelOnPartner")}
                  </button>
                )}
              </footer>
            )}
            </div>
          ) : null}
        </section>
      </div>
    </aside>
  );
}
