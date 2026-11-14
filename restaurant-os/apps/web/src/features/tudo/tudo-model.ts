import type {
  AwaitingChannelOrder,
  DeliveryCourier,
  DeliveryDto,
  DeliveryOverview,
  DeliveryRunDto,
  KitchenTicket,
  Order,
  OrderStatus,
  PublicOrderTicket,
  RestaurantTable,
  TableStatus,
} from "../../lib/api";
import { getActiveFormatting } from "../../ui/formatters";
import { tudoCollectCta, type TudoCollectCta } from "./tudo-collect";
import { isMarketplaceOrigin, isPartnerDelivery } from "../../lib/channel-origin.js";

/*
 * TELA DE TUDO: AS DECISOES, SEM REACT E SEM REDE (07/11/2026).
 *
 * Tudo o que a tela decide mora aqui, puro e testado: em que coluna cada
 * pedido cai, qual o proximo passo de cada cartao, em que fase esta cada
 * motoboy, que acoes valem para a selecao e por qual caminho cada pedido se
 * cancela. A tela so desenha o que este modulo diz.
 *
 * Tres regras que este modulo nao quebra:
 *
 *  1. AS COLUNAS SAO AS DO SISTEMA. A coluna do pedido vem de `orderGroup`
 *     (a mesma tabela da tela de Pedidos) e o proximo passo do pronto vem de
 *     `passReleaseOf` (a mesma do KDS). A Tela de Tudo nao inventa etapa.
 *  2. NENHUM DINHEIRO E SOMADO AQUI. Total, pago e restante vem da conta do
 *     servidor; o recolher do motoboy vem do resumo da saida (`collectCta`).
 *  3. ENTREGA COM MOTOBOY SAI DE PRONTOS. Atribuida, na rua ou entregue sem
 *     acerto, ela mora no bloco do motoboy: o mesmo pedido em dois lugares
 *     seria dois botoes para a mesma decisao.
 */

export type TudoKind = "delivery" | "takeaway" | "counter" | "table";
export type TudoSource = "ifood" | "ninetynine" | "link" | "house";
export type TudoStage = "new" | "prep" | "ready" | "courier";

/** O botao do cartao. `null` = o cartao so informa. */
export type TudoNext =
  | "accept"
  | "dispatch"
  | "handOff"
  | "serve"
  | "notifyIfood"
  | "awaitIfoodCourier"
  | "awaitCustomer"
  | null;

/** Por onde o pedido se cancela. */
export type CancelPath =
  /** iFood ainda nao aceito: recusa com o motivo da lista do iFood. */
  | { kind: "ifoodReject" }
  /** Outro canal externo ainda nao aceito: recusa com motivo livre. */
  | { kind: "channelReject" }
  /** Link publico ainda na caixa de entrada: recusa (estorno automatico). */
  | { kind: "linkReject" }
  /** iFood ja aceito: pede o cancelamento ao iFood com o motivo da lista. */
  | { kind: "ifoodCancel" }
  /** Pedido da casa ou do link ja aceito (#506): cancela de uma vez. */
  | { kind: "void" }
  /**
   * A entrega ja saiu: o servidor so cancela depois de o pedido sair do
   * motoboy. Sao DOIS gestos, cada um com o proprio resultado na tela --
   * juntar os dois deixava, quando o cancelamento era recusado (cobranca
   * armada na maquininha, Pix ativo), um pedido fora da saida e com a comida
   * na moto, sem ninguem saber (revisao independente, 07/11/2026).
   */
  | { kind: "leftStore" }
  /** Pedido de mesa: cancela pela mesa. */
  | { kind: "table" }
  /** O servidor recusaria: a tela diz por que antes do toque. */
  | { kind: "blocked"; reason: "paid" | "delivered" | "requested" | "deliveryCancelled" };

export type TudoCard = {
  key: string;
  stage: TudoStage;
  orderId: string | null;
  /** Ticket do link publico ainda na caixa de entrada. */
  ticketId: string | null;
  deliveryId: string | null;
  deliveryStatus: DeliveryDto["status"] | null;
  deliveryVersion: number | null;
  courierId: string | null;
  source: TudoSource;
  kind: TudoKind;
  code: string | null;
  name: string;
  phone: string | null;
  brand: string | null;
  totalCents: number;
  paidCents: number;
  /** Restante da conta; `null` quando o servidor nao mandou a conta. */
  remainingCents: number | null;
  /** O cliente ja pagou tudo (online ou no canal). */
  prepaid: boolean;
  /**
   * Pix ou cartao do link cujo dinheiro ainda nao caiu: o cartao nao diz
   * "ja pago" nem "cobrar na entrega"; diz que o pagamento esta pendente.
   */
  payPending: boolean;
  /**
   * Pago no link com a conta ainda sem o registro: e pago (nunca cobrar), mas
   * em alerta, como o carimbo de Pedidos -- a conta fica aberta com saldo ate
   * alguem conferir no caixa.
   */
  paidUnsettled: boolean;
  tableCode: string | null;
  tableId: string | null;
  place: string | null;
  itemsCount: number;
  itemsReady: number;
  /** Instante que ordena a coluna: chegada, envio a cozinha ou pronto. */
  at: number;
  /** Prazo do aceite (ms). */
  deadlineAt: number | null;
  scheduledFor: string | null;
  late: boolean;
  next: TudoNext;
  cancel: CancelPath;
  /** Cancelamento ja pedido ao iFood: o cartao espera a resposta. */
  cancelRequested: boolean;
  /** O iFood cancelou: o cartao avisa e manda conferir em Pedidos. */
  cancelledByPartner: boolean;
  /** Texto em minusculas para a busca (nome, codigo, telefone, mesa). */
  haystack: string;
  order: Order | null;
  awaiting: AwaitingChannelOrder | null;
  ticket: PublicOrderTicket | null;
  tickets: KitchenTicket[];
};

export const LATE_AFTER_MS = 20 * 60 * 1000;

/** Nomes e codigos de mesa pelo idioma ativo da filial ("Mesa 2" antes de "Mesa 10"). */
function byName(a: string, b: string): number {
  return a.localeCompare(b, activeLocale(), { numeric: true, sensitivity: "base" });
}

/**
 * O idioma da filial; antes de a filial carregar a regionalizacao (ou num
 * teste), `getActiveFormatting` lanca -- ai vale o padrao do navegador, que so
 * muda a ordem de nomes empatados, nunca um dado.
 */
function activeLocale(): string | undefined {
  try {
    return getActiveFormatting().locale;
  } catch {
    return undefined;
  }
}

/** Os status que a Tela de Tudo pede ao servidor, um por consulta. */
export const ACTIVE_STATUSES = [
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
] as const satisfies readonly OrderStatus[];

const ACCEPT_SLA_MS = 8 * 60 * 1000;

/*
 * AS REGRAS DE COLUNA E DE PASSE, COPIADAS DE PROPOSITO (07/11/2026).
 *
 * As originais sao `orderGroup` (components/orders/orders-next-action.ts) e
 * `passReleaseOf` / `channelReadySignalApplies` (kds/kds-pass-release.ts).
 * Importa-las daqui obrigava o empacotador a tira-las de dentro de Pedidos
 * (junto com os modais de novo pedido) para um pedaco compartilhado, e cada
 * pedaco novo e um caminho a mais na lista de carregadores que TODA rota
 * baixa -- a rota de Entregas mora a 0,2 KiB do teto. A copia cobre so o que
 * a Tela de Tudo pede ao servidor (SENT, IN_PREPARATION, PARTIALLY_READY,
 * READY) e `lib/tudo-model.test.mjs` compara as duas respostas, caso a caso,
 * contra as originais: divergiu, reprova.
 */
const PARTNER_DISPATCHED = ["DISPATCHED", "DSP", "CONCLUDED", "CON"];
const PARTNER_CONCLUDED = ["CONCLUDED", "CON"];
const PARTNER_CANCELLED = ["CANCELLED", "CAN"];

/**
 * `partnerCancelled`: o iFood cancelou e o pedido ainda esta ativo aqui -- em
 * Pedidos ele vai para "decidir" (alguem precisa olhar). Na Tela de Tudo ele
 * fica na coluna do proprio status, com o aviso e sem botao de acao.
 */
type ActiveColumn = "prep" | "scheduled" | "ready" | "route" | "closed" | "partnerCancelled";

/** A coluna de um pedido ativo, pela mesma ordem de `orderGroup`. */
export function activeColumnOf(
  order: Pick<Order, "status" | "delivery" | "channelLink">,
  scheduledAhead: boolean,
): ActiveColumn {
  const partner = order.channelLink?.externalStatus;
  const status = typeof partner === "string" ? partner : null;
  if (status !== null && PARTNER_CANCELLED.includes(status)) return "partnerCancelled";
  if (status !== null && PARTNER_CONCLUDED.includes(status)) return "closed";
  if (scheduledAhead && order.status === "SENT") return "scheduled";
  const dispatched =
    order.delivery?.status === "DISPATCHED" ||
    order.delivery?.status === "DELIVERED" ||
    (status !== null && PARTNER_DISPATCHED.includes(status));
  if (dispatched) return "route";
  if (order.status === "READY") return "ready";
  return "prep";
}

type PassRelease =
  | "floor"
  | "customerPickup"
  | "customerHandoff"
  | "awaitDispatch"
  | "awaitCourier"
  | "awaitPartner";

/** Quem leva o pronto embora: a mesma tabela de `passReleaseOf`. */
export function passReleaseFor(input: {
  origin?: Order["origin"] | null;
  channel?: Order["channel"] | null;
  deliveryStatus?: DeliveryDto["status"] | null;
  deliveredBy?: string | null;
}): PassRelease {
  if (isMarketplaceOrigin(input.origin)) {
    if (input.channel !== "DELIVERY") return "awaitPartner";
    return isPartnerDelivery(input.deliveredBy) ? "awaitCourier" : "awaitDispatch";
  }
  if (input.origin !== "PUBLIC_LINK") return "floor";
  if (input.channel === "TAKEAWAY") return "customerPickup";
  if (input.channel !== "DELIVERY") return "floor";
  return input.deliveryStatus && input.deliveryStatus !== "CANCELLED"
    ? "awaitDispatch"
    : "customerHandoff";
}

/** O iFood quer saber que esta pronto: a mesma regra de `channelReadySignalApplies`. */
export function readySignalFor(input: {
  origin?: Order["origin"] | null;
  channel?: Order["channel"] | null;
  status?: Order["status"] | null;
  deliveredBy?: string | null;
}): boolean {
  if (!isMarketplaceOrigin(input.origin)) return false;
  if (input.status === "DRAFT" || input.status === "CANCELLED") return false;
  if (input.channel === "DELIVERY") return isPartnerDelivery(input.deliveredBy);
  return input.channel === "TAKEAWAY" || input.channel === "DINE_IN";
}
const COURIER_DELIVERY_STATUSES = new Set(["ASSIGNED", "DISPATCHED", "DELIVERED"]);
const PAID_INTENTS = new Set(["PIX_ONLINE", "CARD_ONLINE"]);

/*
 * O DINHEIRO DO LINK, COPIADO DE PROPOSITO (14/11/2026).
 *
 * A regra original e `orderLinkPaymentStamp` / `ticketLinkPaymentStamp`
 * (components/orders/link-payment.ts), a que carimba a comanda em Pedidos.
 * Importa-la daqui obrigaria o empacotador a criar um pedaco compartilhado
 * entre as duas rotas (ver "AS REGRAS DE COLUNA E DE PASSE", acima). A copia
 * responde so o que a Tela de Tudo precisa: o dinheiro do link esta
 * confirmado ("paid") ou ainda nao caiu ("pending"); o resto e como antes.
 * `lib/tudo-model.test.mjs` compara as duas respostas, caso a caso: divergiu,
 * reprova.
 *
 * Antes desta regra a Tela de Tudo chamava de "ja pago" qualquer Pix ou cartao
 * do link, mesmo sem o dinheiro (o ticket olhava so a forma escolhida), e
 * mandava cobrar o pedido ja pago no link cuja conta ainda nao registrou o
 * pagamento ("cobrar na entrega", "falta R$ X" e "Receber"): cobranca em dobro.
 */
export type LinkMoney = "paid" | "pending" | null;

/** As contas que nao recebem mais (`BILL_DONE` de link-payment.ts). */
const LINK_BILL_DONE: ReadonlySet<string> = new Set(["CANCELLED", "CLOSED"]);

export function linkMoneyOfOrder(
  order: Pick<Order, "linkPayment" | "channel">,
  bill: { totalCents: number; paidCents: number; status?: string | null } | null | undefined,
): LinkMoney {
  const link = order.linkPayment;
  // Sem o dado (API antiga), mesa, conta nao lida ou cancelada: como antes.
  if (!link || order.channel === "DINE_IN" || !bill || bill.status === "CANCELLED") return null;
  if (!PAID_INTENTS.has(link.paymentIntent)) return null;
  const due = Math.max(0, bill.totalCents - Math.max(0, bill.paidCents));
  const done = typeof bill.status === "string" && LINK_BILL_DONE.has(bill.status);
  // Confirmado: pago, com ou sem a conta registrada; conta encerrada com
  // saldo fica como antes.
  if (link.onlinePaid === true) return due === 0 || !done ? "paid" : null;
  // Sem o dinheiro: pendente enquanto a conta deve.
  if (link.onlinePaid === false) return due > 0 && !done ? "pending" : null;
  return null;
}

export function linkMoneyOfTicket(
  ticket: Pick<PublicOrderTicket, "paymentIntent" | "onlinePaid">,
): LinkMoney {
  if (!ticket.paymentIntent || !PAID_INTENTS.has(ticket.paymentIntent)) return null;
  // Ausente (API antiga) fica como era: "ja pago".
  return ticket.onlinePaid === false ? "pending" : "paid";
}

function parse(value: string | null | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

function digits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D+/g, "");
}

function haystackOf(parts: Array<string | null | undefined>): string {
  const text = parts.filter(Boolean).join(" ").toLowerCase();
  const phones = parts.map(digits).filter((value) => value.length >= 4);
  return phones.length ? `${text} ${phones.join(" ")}` : text;
}

/** A busca casa nome, codigo, mesa e telefone (so digitos). */
export function cardMatches(card: Pick<TudoCard, "haystack">, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (card.haystack.includes(needle)) return true;
  const number = digits(needle);
  return number.length >= 3 && card.haystack.includes(number);
}

export function kindOfChannel(
  channel: Order["channel"] | null | undefined,
): TudoKind {
  if (channel === "DELIVERY") return "delivery";
  if (channel === "TAKEAWAY") return "takeaway";
  if (channel === "DINE_IN") return "table";
  return "counter";
}

export function sourceOf(origin: Order["origin"] | null | undefined): TudoSource {
  if (origin === "IFOOD") return "ifood";
  if (origin === "NINETYNINE_FOOD") return "ninetynine";
  if (origin === "PUBLIC_LINK") return "link";
  return "house";
}

function liveItems(order: Pick<Order, "items">) {
  return (order.items ?? []).filter((item) => item.status !== "CANCELLED");
}

function itemCount(order: Pick<Order, "items">): number {
  return liveItems(order).reduce((sum, item) => sum + Math.max(0, item.quantity), 0);
}

function itemsReadyCount(order: Pick<Order, "items">): number {
  return liveItems(order)
    .filter((item) => item.status === "READY" || item.status === "DELIVERED")
    .reduce((sum, item) => sum + Math.max(0, item.quantity), 0);
}

function readyAtOf(order: Order): number | null {
  let latest: number | null = null;
  for (const ticket of order.kitchenTickets ?? []) {
    if (ticket.status === "CANCELLED") continue;
    const at = parse(ticket.readyAt);
    if (at !== null && (latest === null || at > latest)) latest = at;
  }
  return latest;
}

/**
 * Balcao e retirada com a conta aberta ("Cobrar depois", recebimento que
 * falhou): o cartao diz "falta R$ X" em alerta enquanto a conta deve, como no
 * prototipo, e a folha oferece "Receber" (#21). Entrega cobra na porta; iFood
 * e link nao trazem a conta (`remainingCents` nulo).
 */
export function counterOwes(card: TudoCard) {
  return (
    (card.kind === "counter" || card.kind === "takeaway") &&
    !card.prepaid &&
    card.remainingCents !== null &&
    card.remainingCents > 0
  );
}

function billOf(order: Order) {
  return order.bill ?? order.session?.bill ?? null;
}

/**
 * O caminho do cancelamento de um pedido ja aceito. Espelha as recusas do
 * servidor (`order-amend.service.ts`, `assertEditable`): o que ele recusaria
 * por regra fixa a tela ja diz antes do toque; o resto (Pix ativo, link pago
 * online) volta como frase do servidor.
 */
export function cancelPathOf(order: Order): CancelPath {
  if (order.status === "DELIVERED") return { kind: "blocked", reason: "delivered" };
  if (order.origin === "IFOOD") {
    const state = order.channelLink?.cancellation;
    if (state) return { kind: "blocked", reason: "requested" };
    return { kind: "ifoodCancel" };
  }
  if (order.tableSessionId || order.channel === "DINE_IN") return { kind: "table" };
  // As mesmas regras de `assertEditable`, na mesma ordem: sem conta, conta
  // fora de OPEN/PAYMENT_REQUESTED ou com pagamento -> "estorne no caixa".
  const bill = order.bill;
  if (!bill || !EDITABLE_BILL.has(bill.status) || bill.paidCents > 0) {
    return { kind: "blocked", reason: "paid" };
  }
  const delivery = order.delivery?.status;
  if (delivery === "CANCELLED") return { kind: "blocked", reason: "deliveryCancelled" };
  if (delivery === "DISPATCHED" || delivery === "DELIVERED") return { kind: "leftStore" };
  return { kind: "void" };
}

/** `EDITABLE_BILL_STATUSES` de order-amend.service.ts. */
const EDITABLE_BILL = new Set(["OPEN", "PAYMENT_REQUESTED"]);

function nextOfReady(order: Order): TudoNext {
  const deliveredBy = order.channelLink?.deliveredBy ?? null;
  /*
   * ENTREGA PROPRIA ESPERANDO MOTOBOY e sempre "Despachar", de qualquer
   * origem: a regra do KDS (`passReleaseOf`) responde "balcao" para o pedido
   * de entrega lancado na casa, porque o KDS nao despacha -- mas aqui a
   * entrega existe e o proximo passo e escolher quem leva.
   */
  if (order.delivery && order.delivery.status === "PENDING" && !isPartnerDelivery(deliveredBy)) {
    return "dispatch";
  }
  if (isMarketplaceOrigin(order.origin) && order.channel === "DELIVERY" && !deliveredBy) {
    return "awaitCustomer";
  }
  const release = passReleaseFor({
    origin: order.origin,
    channel: order.channel,
    deliveryStatus: order.delivery?.status,
    deliveredBy,
  });
  switch (release) {
    case "floor":
      return order.channel === "DINE_IN" ? "serve" : "handOff";
    case "customerPickup":
    case "customerHandoff":
      return "handOff";
    case "awaitDispatch":
      return order.delivery && order.delivery.status === "PENDING" ? "dispatch" : null;
    case "awaitCourier":
      return readySignalFor({
        origin: order.origin,
        channel: order.channel,
        status: order.status,
        deliveredBy,
      }) && !partnerNotified(order)
        ? "notifyIfood"
        : "awaitIfoodCourier";
    case "awaitPartner":
      return readySignalFor({
        origin: order.origin,
        channel: order.channel,
        status: order.status,
        deliveredBy,
      }) && !partnerNotified(order)
        ? "notifyIfood"
        : "awaitCustomer";
  }
}

const PARTNER_NOTIFIED = ["RTP", "READY_TO_PICKUP", "READY", "DSP", "DISPATCHED", "CON", "CONCLUDED"];

function partnerNotified(order: Pick<Order, "channelLink">): boolean {
  const status = order.channelLink?.externalStatus;
  return typeof status === "string" && PARTNER_NOTIFIED.includes(status.toUpperCase());
}

/** Um pedido ja aceito vira cartao (ou `null` quando nao e da tela). */
export function cardOfOrder(order: Order, now: number): TudoCard | null {
  if (order.status === "CANCELLED" || order.status === "DRAFT") return null;
  const sentAt = parse(order.sentAt) ?? parse(order.createdAt) ?? now;
  const prepStart = parse(order.channelLink?.preparationStartAt ?? null);
  const scheduledAhead =
    prepStart !== null && prepStart > now ? new Date(prepStart).toISOString() : null;
  const lateBase = prepStart !== null && prepStart > sentAt ? prepStart : sentAt;
  const column = activeColumnOf(order, Boolean(scheduledAhead));
  const delivery = order.delivery ?? null;
  const withCourier = Boolean(
    delivery && delivery.courierId && COURIER_DELIVERY_STATUSES.has(delivery.status),
  );
  const partnerCancelled = column === "partnerCancelled";
  // Ainda na cozinha fica em Preparando, mesmo com motoboy escolhido: some de
  // la so quando fica pronto. Sem isso, quem nao ve o painel de motoboys
  // perdia o pedido (e o "Marcar pronto") da tela.
  const cooking = column === "prep" || column === "scheduled";
  let stage: TudoStage;
  if (withCourier && !cooking) stage = "courier";
  else if (cooking) stage = "prep";
  else if (column === "ready") stage = "ready";
  else if (partnerCancelled) stage = order.status === "READY" ? "ready" : "prep";
  else return null;

  const bill = billOf(order);
  const total = bill?.totalCents ?? order.totalCents ?? 0;
  const paid = bill?.paidCents ?? 0;
  const remaining = bill ? Math.max(0, bill.totalCents - bill.paidCents) : null;
  const linkMoney = linkMoneyOfOrder(order, bill);
  const table = order.session?.table ?? null;
  const readyAt = readyAtOf(order);
  const at =
    stage === "ready" ? (readyAt ?? parse(order.updatedAt) ?? sentAt) : sentAt;
  const late =
    stage === "prep" && !scheduledAhead && now - lateBase >= LATE_AFTER_MS;
  const name =
    order.customerName?.trim() ||
    (table ? (table.name?.trim() || table.code) : "") ||
    order.code ||
    "";
  return {
    key: `order:${order.id}`,
    stage,
    orderId: order.id,
    ticketId: null,
    deliveryId: delivery?.id ?? null,
    deliveryStatus: delivery?.status ?? null,
    deliveryVersion: null,
    courierId: delivery?.courierId ?? null,
    source: sourceOf(order.origin),
    kind: kindOfChannel(order.channel),
    code: order.code ?? null,
    name,
    phone: order.customerPhone ?? null,
    brand: order.brand?.name ?? null,
    totalCents: total,
    paidCents: paid,
    remainingCents: remaining,
    // Pago no link com a conta ainda sem o registro tambem e pago: o dinheiro
    // ja esta no provedor, e cobrar seria cobrar duas vezes.
    prepaid: (remaining === 0 && total > 0) || linkMoney === "paid",
    payPending: linkMoney === "pending",
    paidUnsettled: linkMoney === "paid" && remaining !== null && remaining > 0,
    tableCode: table?.code ?? null,
    tableId: table?.id ?? null,
    place: delivery?.addressLine ?? null,
    itemsCount: itemCount(order),
    itemsReady: itemsReadyCount(order),
    at,
    deadlineAt: null,
    scheduledFor: scheduledAhead,
    late,
    next: stage === "ready" && !partnerCancelled ? nextOfReady(order) : null,
    cancel: cancelPathOf(order),
    cancelRequested: Boolean(order.channelLink?.cancellation),
    cancelledByPartner: partnerCancelled,
    haystack: haystackOf([
      order.customerName,
      order.code,
      order.customerPhone,
      table?.code,
      table?.name,
      delivery?.addressLine,
      order.brand?.name,
    ]),
    order,
    awaiting: null,
    ticket: null,
    tickets: (order.kitchenTickets ?? []).filter((ticket) => ticket.status !== "CANCELLED"),
  };
}

/** Pedido de canal esperando aceite (iFood e afins). */
export function cardOfAwaiting(order: AwaitingChannelOrder, now: number): TudoCard {
  const arrived = parse(order.partnerCreatedAt ?? null) ?? parse(order.createdAt) ?? now;
  const prepaid = order.payment ? isChannelPrepaid(order.payment) : false;
  return {
    key: `awaiting:${order.id}`,
    stage: "new",
    orderId: order.id,
    ticketId: null,
    deliveryId: null,
    deliveryStatus: null,
    deliveryVersion: null,
    courierId: null,
    source: sourceOf(order.origin),
    kind: kindOfChannel(order.channel),
    code: order.code ?? null,
    name: order.customerName?.trim() || order.code || "",
    phone: order.customerPhone ?? null,
    brand: order.brand?.name ?? null,
    totalCents: order.totalCents,
    paidCents: prepaid ? order.totalCents : 0,
    remainingCents: null,
    prepaid,
    payPending: false,
    paidUnsettled: false,
    tableCode: null,
    tableId: null,
    place: null,
    itemsCount: order.items.reduce((sum, item) => sum + Math.max(0, item.quantity), 0),
    itemsReady: 0,
    at: arrived,
    deadlineAt: arrived + ACCEPT_SLA_MS,
    scheduledFor: order.orderTiming === "SCHEDULED" ? (order.scheduledTo ?? null) : null,
    late: false,
    next: "accept",
    cancel: order.origin === "IFOOD" ? { kind: "ifoodReject" } : { kind: "channelReject" },
    cancelRequested: false,
    cancelledByPartner: false,
    haystack: haystackOf([order.customerName, order.code, order.customerPhone, order.pickupCode]),
    order: null,
    awaiting: order,
    ticket: null,
    tickets: [],
  };
}

type ChannelPayment = NonNullable<AwaitingChannelOrder["payment"]>;

/**
 * O canal ja cobrou o cliente: TODA forma informada veio paga no app do
 * parceiro. Forma sem a marca (`prepaid: null`) conta como "cobrar na
 * entrega" -- dizer "ja pago" sem saber faria o motoboy sair sem cobrar.
 */
function isChannelPrepaid(payment: ChannelPayment): boolean {
  const methods = payment.methods ?? [];
  return methods.length > 0 && methods.every((method) => method.prepaid === true);
}

/**
 * Pedido do link publico ainda na caixa de entrada. Sem prazo de aceite: o
 * `expiresAt` do bilhete e a validade dele (horas), nao um SLA -- o cartao
 * mostra ha quanto tempo o cliente espera.
 */
export function cardOfTicket(ticket: PublicOrderTicket, now: number): TudoCard {
  const created = parse(ticket.createdAt) ?? now;
  // A forma escolhida nao basta: Pix ou cartao do link so e pago quando o
  // dinheiro foi confirmado (`onlinePaid`).
  const linkMoney = linkMoneyOfTicket(ticket);
  const prepaid = linkMoney === "paid";
  const qty = ticket.itemsSnapshot.reduce((sum, line) => sum + Math.max(0, line.quantity), 0);
  return {
    key: `ticket:${ticket.id}`,
    stage: "new",
    orderId: null,
    ticketId: ticket.id,
    deliveryId: null,
    deliveryStatus: null,
    deliveryVersion: null,
    courierId: null,
    source: "link",
    kind: kindOfChannel(ticket.channel ?? "DELIVERY"),
    code: null,
    name: ticket.customerName?.trim() || "",
    phone: ticket.customerPhone ?? null,
    brand: ticket.brandName ?? null,
    totalCents: ticket.totalCents,
    paidCents: prepaid ? ticket.totalCents : 0,
    remainingCents: null,
    prepaid,
    payPending: linkMoney === "pending",
    paidUnsettled: false,
    tableCode: null,
    tableId: null,
    place: ticket.addressLabel ?? null,
    itemsCount: qty,
    itemsReady: 0,
    at: created,
    deadlineAt: null,
    scheduledFor: ticket.scheduledFor ?? null,
    late: false,
    next: "accept",
    cancel: { kind: "linkReject" },
    cancelRequested: false,
    cancelledByPartner: false,
    haystack: haystackOf([ticket.customerName, ticket.customerPhone, ticket.addressLabel, ticket.brandName]),
    order: null,
    awaiting: null,
    ticket,
    tickets: [],
  };
}

export type TudoBoard = {
  novos: TudoCard[];
  prep: TudoCard[];
  ready: TudoCard[];
  /** Pedidos com motoboy, por id da entrega: o bloco do motoboy le daqui. */
  byDelivery: Map<string, TudoCard>;
  /** Todo cartao por chave, para a selecao e as folhas. */
  byKey: Map<string, TudoCard>;
};

export function buildBoard(input: {
  orders: readonly Order[];
  awaiting: readonly AwaitingChannelOrder[];
  tickets: readonly PublicOrderTicket[];
  now: number;
  /**
   * O cartao com o pouso do novo pedido ("Lancado · na cozinha", troco):
   * primeiro na coluna enquanto o pouso dura, para nunca ficar atras do
   * "+ N pedidos" (prototipo: `S.landed` no topo; Mesa 8/43).
   */
  landedKey?: string | null;
}): TudoBoard {
  const { now } = input;
  const novos: TudoCard[] = [];
  const prep: TudoCard[] = [];
  const ready: TudoCard[] = [];
  const byDelivery = new Map<string, TudoCard>();
  const byKey = new Map<string, TudoCard>();
  const seen = new Set<string>();

  for (const awaiting of input.awaiting) {
    const card = cardOfAwaiting(awaiting, now);
    novos.push(card);
    byKey.set(card.key, card);
    seen.add(awaiting.id);
  }
  for (const ticket of input.tickets) {
    if (ticket.status !== "PENDING_REVIEW") continue;
    const card = cardOfTicket(ticket, now);
    novos.push(card);
    byKey.set(card.key, card);
  }
  for (const order of input.orders) {
    if (seen.has(order.id)) continue;
    seen.add(order.id);
    const card = cardOfOrder(order, now);
    if (!card) continue;
    byKey.set(card.key, card);
    if (card.deliveryId) byDelivery.set(card.deliveryId, card);
    if (card.stage === "prep") prep.push(card);
    else if (card.stage === "ready") ready.push(card);
  }

  // Novos: o prazo que vence primeiro no topo. Preparando: quem esta ha mais
  // tempo na cozinha. Prontos: quem esta pronto ha mais tempo.
  novos.sort((a, b) => (a.deadlineAt ?? a.at + ACCEPT_SLA_MS) - (b.deadlineAt ?? b.at + ACCEPT_SLA_MS));
  prep.sort((a, b) => Number(b.late) - Number(a.late) || a.at - b.at);
  ready.sort((a, b) => a.at - b.at);
  if (input.landedKey) {
    for (const column of [novos, prep, ready]) {
      const at = column.findIndex((card) => card.key === input.landedKey);
      if (at > 0) column.unshift(...column.splice(at, 1));
    }
  }
  return { novos, prep, ready, byDelivery, byKey };
}

/* ------------------------------------------------------------------ */
/* Motoboys                                                            */
/* ------------------------------------------------------------------ */

export type CourierPhase =
  | "free"
  | "queue"
  | "onRoute"
  | "returning"
  | "atStore"
  | "pending";

export type CourierStop = {
  delivery: DeliveryDto;
  card: TudoCard | null;
  done: boolean;
};

export type CourierBlock = {
  courier: DeliveryCourier;
  phase: CourierPhase;
  run: DeliveryRunDto | null;
  stops: CourierStop[];
  queue: CourierStop[];
  collect: TudoCollectCta | null;
};

export type CourierPanel = {
  blocks: CourierBlock[];
  /** Entregas prontas sem motoboy (o que "Despachar" pode levar). */
  pending: DeliveryDto[];
  offline: number;
  counts: { free: number; onRoute: number; collect: number };
};

const RUN_PHASE: Record<DeliveryRunDto["phase"], CourierPhase | null> = {
  ON_ROUTE: "onRoute",
  RETURNING: "returning",
  AT_STORE: "atStore",
  CLOSED: null,
};

function stopOf(delivery: DeliveryDto, board: TudoBoard): CourierStop {
  return {
    delivery,
    card: board.byDelivery.get(delivery.id) ?? null,
    done: delivery.status === "DELIVERED",
  };
}

function bySeq(a: CourierStop, b: CourierStop): number {
  const sa = a.delivery.routeSeq ?? Number.MAX_SAFE_INTEGER;
  const sb = b.delivery.routeSeq ?? Number.MAX_SAFE_INTEGER;
  return sa - sb || a.delivery.placedAt.localeCompare(b.delivery.placedAt);
}

/** A saida viva de cada motoboy: a mais nova que ainda nao fechou. */
function liveRunOf(runs: readonly DeliveryRunDto[], courierId: string): DeliveryRunDto | null {
  let chosen: DeliveryRunDto | null = null;
  for (const run of runs) {
    if (run.courierId !== courierId) continue;
    if (run.phase === "CLOSED" && !run.settlementPendingReason) continue;
    if (run.collectedAt && !run.settlementPendingReason) continue;
    if (!chosen || run.dispatchedAt > chosen.dispatchedAt) chosen = run;
  }
  return chosen;
}

export function buildCourierPanel(
  overview: Pick<DeliveryOverview, "couriers" | "deliveries" | "runs"> | null | undefined,
  board: TudoBoard,
): CourierPanel {
  const empty: CourierPanel = {
    blocks: [],
    pending: [],
    offline: 0,
    counts: { free: 0, onRoute: 0, collect: 0 },
  };
  if (!overview) return empty;
  const runs = overview.runs ?? [];
  const pending = overview.deliveries
    .filter((delivery) => delivery.status === "PENDING" && !delivery.courierId)
    .filter((delivery) => board.byDelivery.get(delivery.id)?.stage === "ready" || isReadyFromBoard(delivery, board))
    .sort((a, b) => a.placedAt.localeCompare(b.placedAt));

  const blocks: CourierBlock[] = [];
  let offline = 0;
  const counts = { free: 0, onRoute: 0, collect: 0 };
  for (const courier of overview.couriers) {
    if (!courier.isActive) continue;
    const run = liveRunOf(runs, courier.id);
    const runStops = run
      ? overview.deliveries
          .filter((delivery) => delivery.runId === run.id || run.stopIds.includes(delivery.id))
          .filter((delivery) => delivery.status === "DISPATCHED" || delivery.status === "DELIVERED")
          .map((delivery) => stopOf(delivery, board))
          .sort(bySeq)
      : [];
    const queue = overview.deliveries
      .filter((delivery) => delivery.courierId === courier.id && delivery.status === "ASSIGNED")
      .map((delivery) => stopOf(delivery, board))
      .sort(bySeq);
    let phase: CourierPhase;
    if (run) {
      phase = run.settlementPendingReason ? "pending" : (RUN_PHASE[run.phase] ?? "atStore");
    } else if (queue.length > 0) {
      phase = "queue";
    } else {
      if (courier.status === "OFFLINE") {
        offline += 1;
        continue;
      }
      phase = "free";
    }
    if (phase === "free" || phase === "queue") counts.free += 1;
    if (phase === "onRoute") counts.onRoute += 1;
    if (phase === "returning" || phase === "atStore" || phase === "pending") counts.collect += 1;
    blocks.push({
      courier,
      phase,
      run,
      stops: runStops,
      queue,
      collect: run && phase !== "onRoute" ? tudoCollectCta(run.collect) : null,
    });
  }
  const rank: Record<CourierPhase, number> = {
    returning: 0,
    atStore: 0,
    pending: 1,
    queue: 2,
    free: 3,
    onRoute: 4,
  };
  blocks.sort(
    (a, b) => rank[a.phase] - rank[b.phase] || byName(a.courier.name, b.courier.name),
  );
  return { blocks, pending, offline, counts };
}

/*
 * Uma entrega PENDING cujo pedido nao veio nas consultas da tela (pedido de
 * mais de 24 h, por exemplo) ainda aparece para despachar quando o servidor
 * diz que a cozinha terminou. Sem o campo, so entra o que a tela sabe pronto.
 */
function isReadyFromBoard(delivery: DeliveryDto, board: TudoBoard): boolean {
  if (board.byDelivery.has(delivery.id)) return false;
  const kitchen = (delivery as DeliveryDto & { kitchenState?: string | null }).kitchenState;
  return kitchen === "READY";
}

/** Quem pode receber uma entrega agora (para o "Despachar" e o "Trocar"). */
export type CourierChoice = {
  courier: DeliveryCourier;
  /** Livre na loja: o despacho sai agora. */
  leavesNow: boolean;
  /** Volta prevista quando esta na rua. */
  backAt: string | null;
  phase: CourierPhase | "offline";
};

export function courierChoices(
  overview: Pick<DeliveryOverview, "couriers" | "deliveries" | "runs"> | null | undefined,
  panel: CourierPanel,
  /** Quem ja leva algum dos pedidos nao aparece como destino da troca. */
  except: readonly string[] = [],
): CourierChoice[] {
  if (!overview) return [];
  const byId = new Map(panel.blocks.map((block) => [block.courier.id, block]));
  const choices: CourierChoice[] = [];
  for (const courier of overview.couriers) {
    if (!courier.isActive || except.includes(courier.id)) continue;
    const block = byId.get(courier.id);
    const phase: CourierChoice["phase"] = block ? block.phase : "offline";
    const leavesNow = phase === "free" || phase === "queue";
    choices.push({
      courier,
      leavesNow,
      backAt: block?.run?.returnDueAt ?? null,
      phase,
    });
  }
  const rank = (choice: CourierChoice) =>
    choice.leavesNow ? 0 : choice.phase === "offline" ? 3 : choice.phase === "onRoute" ? 1 : 2;
  return choices.sort(
    (a, b) => rank(a) - rank(b) || byName(a.courier.name, b.courier.name),
  );
}

/* ------------------------------------------------------------------ */
/* Selecao                                                             */
/* ------------------------------------------------------------------ */

export type SelectionActions = {
  accept: boolean;
  dispatch: boolean;
  swap: boolean;
  remove: boolean;
  cancel: boolean;
  /** Por que o cancelar em lote nao vale (iFood vai um por vez). */
  cancelWhy: "ifoodMany" | "blocked" | null;
};

export type SelectionAccess = {
  accept: boolean;
  dispatch: boolean;
  assign: boolean;
  cancel: boolean;
};

/** O que vale para TODOS os selecionados: uma acao que falha em um nao aparece. */
export function selectionActions(
  cards: readonly TudoCard[],
  access: SelectionAccess,
): SelectionActions {
  const none: SelectionActions = {
    accept: false,
    dispatch: false,
    swap: false,
    remove: false,
    cancel: false,
    cancelWhy: null,
  };
  if (cards.length === 0) return none;
  const all = (test: (card: TudoCard) => boolean) => cards.every(test);
  const withCourier = (card: TudoCard) =>
    Boolean(card.courierId) &&
    (card.deliveryStatus === "ASSIGNED" || card.deliveryStatus === "DISPATCHED");
  const ifoodCount = cards.filter(
    (card) => card.cancel.kind === "ifoodReject" || card.cancel.kind === "ifoodCancel",
  ).length;
  const blocked = cards.some(
    (card) =>
      card.cancel.kind === "blocked" ||
      card.cancel.kind === "table" ||
      card.cancel.kind === "leftStore",
  );
  const cancelWhy = blocked ? "blocked" : ifoodCount > 0 && cards.length > 1 ? "ifoodMany" : null;
  return {
    accept: access.accept && all((card) => card.stage === "new"),
    dispatch:
      access.assign && access.dispatch && all((card) => card.next === "dispatch"),
    swap: access.assign && all(withCourier),
    remove: access.assign && all(withCourier),
    cancel: access.cancel && cancelWhy === null,
    cancelWhy: access.cancel ? cancelWhy : null,
  };
}

/* ------------------------------------------------------------------ */
/* Mesas                                                               */
/* ------------------------------------------------------------------ */

export type TableTone = "free" | "busy" | "kitchen" | "bill" | "call" | "dirty" | "blocked";

const TABLE_TONE: Record<TableStatus, TableTone> = {
  AVAILABLE: "free",
  OCCUPIED: "busy",
  WAITING_SERVICE: "call",
  ORDER_IN_PROGRESS: "kitchen",
  WAITING_PAYMENT: "bill",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

export function tableTone(table: Pick<RestaurantTable, "status">): TableTone {
  return TABLE_TONE[table.status] ?? "busy";
}

/** As mesas na ordem do salao; quem pede atencao primeiro no resumo. */
export function tablesSummary(tables: readonly RestaurantTable[]): {
  sorted: RestaurantTable[];
  occupied: number;
  free: number;
  calling: RestaurantTable | null;
} {
  const sorted = [...tables].sort(
    (a, b) => a.sortOrder - b.sortOrder || byName(a.code, b.code),
  );
  let occupied = 0;
  let free = 0;
  let calling: RestaurantTable | null = null;
  for (const table of sorted) {
    const tone = tableTone(table);
    if (tone === "free") free += 1;
    else if (tone !== "blocked") occupied += 1;
    if (!calling && (tone === "bill" || tone === "call")) calling = table;
  }
  return { sorted, occupied, free, calling };
}

/* ------------------------------------------------------------------ */
/* Pequenas contas de exibicao                                         */
/* ------------------------------------------------------------------ */

/** Minutos inteiros desde `at` (nunca negativo). */
export function minutesSince(at: number, now: number): number {
  return Math.max(0, Math.floor((now - at) / 60_000));
}

/** Minutos ate `at`, arredondando para cima (0 quando ja passou). */
export function minutesUntil(at: number, now: number): number {
  return Math.max(0, Math.ceil((at - now) / 60_000));
}

/** Sugestoes de fundo de troco: nenhuma, e notas redondas. */
export const CHANGE_FUND_CHOICES = [0, 2000, 5000, 10000] as const;

/** Bar usa a rota do bar; o resto, a da cozinha (mesma regra da mesa). */
export function ticketLane(ticket: Pick<KitchenTicket, "kitchenStation">): "bar" | "kitchen" {
  return ticket.kitchenStation?.type === "BAR" ? "bar" : "kitchen";
}

/**
 * A FORMA QUE O "ENTREGUE NA PORTA" JA TRAZ MARCADA (08/11/2026).
 *
 * Desde o #513 a entrega lancada no painel grava em `paymentMethod` como o
 * cliente disse que paga na porta (dinheiro, Pix ou vale), pela mesma regra do
 * link (`door-payment-method.ts`). A folha comeca nessa forma: sugerir
 * "Dinheiro" para quem escolheu Pix e um toque de distancia de lancar na
 * gaveta um dinheiro que nao existe. Cartao fica sem forma gravada (so o
 * comprovante diz credito ou debito) e continua comecando em Dinheiro, como na
 * tela de Entregas. Conta ja paga comeca em "Ja estava pago".
 */
export type SettleStart = "CASH" | "PIX_EXTERNAL" | "VOUCHER" | "PREPAID";

export function settleStartMethod(
  delivery: Pick<DeliveryDto, "paymentStatus" | "paymentMethod" | "totalCents" | "bill">,
): SettleStart {
  const due = delivery.bill?.remainingCents ?? delivery.totalCents;
  if (delivery.paymentStatus === "PREPAID" || due <= 0) return "PREPAID";
  if (delivery.paymentMethod === "PIX_EXTERNAL" || delivery.paymentMethod === "VOUCHER") {
    return delivery.paymentMethod;
  }
  return "CASH";
}
