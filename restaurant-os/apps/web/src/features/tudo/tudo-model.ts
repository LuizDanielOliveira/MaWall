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
  ReadyClock,
  ReadyConfirmIntent,
  ReadyConfirmVia,
  ReadyHow,
  RestaurantTable,
  TableStatus,
} from "../../lib/api";
import { getActiveFormatting } from "../../ui/formatters";
import { tudoCollectCta, type TudoCollectCta } from "./tudo-collect";
import {
  acceptanceSlaSecondsOf,
  isMarketplaceOrigin,
  isPartnerDelivery,
} from "../../lib/channel-origin.js";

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
 *
 * PRONTO PELO TEMPO (15/11/2026): O RELOGIO NUNCA GRAVA PRONTO. Ele so diz em
 * que ponto do tempo de preparo cada pedido esta (`due`) e se o cartao pede a
 * confirmacao de uma pessoa (`inGroup`). O cartao continua em Preparando, sem
 * proximo passo do sistema (T1), e a coluna continua a de Pedidos (T14): o
 * grupo "Deve estar pronto" e so uma ordem e um cabecalho dentro de
 * Preparando. Nada aqui leva um pedido a Prontos, ao Despachar ou ao
 * "Despachar N" do motoboy antes do toque (T24).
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

/** O marketplace dono do ciclo do pedido (`isMarketplaceOrigin`). */
export type TudoPartner = "IFOOD" | "NINETYNINE_FOOD";

/** Por onde o pedido se cancela. */
export type CancelPath =
  /**
   * iFood ou 99Food ainda nao aceito: recusa com o motivo da lista do
   * parceiro (o servidor exige o codigo dos dois).
   */
  | { kind: "partnerReject"; partner: TudoPartner }
  /** Outro canal externo ainda nao aceito: recusa com motivo livre. */
  | { kind: "channelReject" }
  /** Link publico ainda na caixa de entrada: recusa (estorno automatico). */
  | { kind: "linkReject" }
  /**
   * iFood ou 99Food ja aceito: pede o cancelamento ao parceiro com o motivo
   * da lista dele. Antes a 99Food aceita caia no `void`, que o servidor
   * recusa (15/11/2026).
   */
  | { kind: "partnerCancel"; partner: TudoPartner }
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

/** "kitchen": tenho tela na cozinha (o padrao). "clock": o tempo avisa e a Tela de Tudo confirma. */
export type TudoReadyMode = "kitchen" | "clock";

/**
 * Em que ponto do tempo de preparo o pedido esta:
 *  - off: fora do relogio (mesa, sem comanda viva, sem prazo, agendado
 *    futuro, cancelado, cliente pedindo cancelamento);
 *  - fire: no fogo; near: chegando ("pronto em N min" em negrito);
 *  - due: deve estar pronto; overdue: passou do prazo;
 *  - recheck: o +5 depois do prazo, "confere em N min" (volta ao fogo).
 */
export type TudoDue = "off" | "fire" | "near" | "due" | "overdue" | "recheck";

/** O relogio do cartao: a comanda viva que vence por ultimo. Instantes em ms. */
export type TudoClock = {
  /** Quando a comanda que governa entrou na cozinha. */
  startAt: number;
  /** Deve estar pronto. */
  dueAt: number;
  /** Prazo da loja. */
  deadlineAt: number;
  /** "Chegando": 5 min, ou a metade do minimo quando ele e menor que 10 min. */
  nearMs: number;
  /** Item acrescentado: quando a comanda que governa nasceu, se depois da primeira. */
  addedAt: number | null;
  /** Agendado que chegou sem tempo de preparo: ja nasce "deve estar pronto". */
  noPrep: boolean;
};

/** O que o cartao precisa saber da filial (GET /kitchen/ready-clock). */
export type TudoClockConfig = {
  mode: TudoReadyMode;
  /** "Pedido atrasado apos" da filial: o atraso de quem esta fora do relogio. */
  lateAfterMs: number;
};

/**
 * Os 12 fluxos do toque de confirmar (espec. secao 5): cada um tem o proprio
 * "antes", "na espera", retorno, linha da folha e proximo passo.
 */
export type TudoReadyFlow =
  | "linkTakeaway"
  | "linkDelivery"
  | "ifoodTakeaway"
  | "ifoodOwn"
  | "ifoodCourier"
  | "ninetyNineTakeaway"
  | "ninetyNineOwn"
  | "ninetyNineCourier"
  | "houseTakeaway"
  | "houseDelivery"
  | "counter"
  | "table";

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
  /**
   * Atrasado: no relogio, passou do prazo; fora dele, o "Pedido atrasado
   * apos" da filial (20 min de fabrica).
   */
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
  /** Em que ponto do tempo de preparo o pedido esta (`off` fora de Preparando). */
  due: TudoDue;
  /** O relogio do cartao; `null` fora do relogio. */
  clock: TudoClock | null;
  /**
   * No grupo do topo de Preparando, pedindo confirmacao: no modo "clock",
   * "deve estar pronto" e "passou do prazo"; no modo "kitchen", so "passou
   * do prazo". No grupo e sem `confirmable` = segurando o lugar (o +5).
   */
  inGroup: boolean;
  /**
   * A rota do pronto aceitaria este pedido (no relogio, em Preparando, sem
   * cancelamento). A permissao de cada praca e `confirmWhyOf`.
   */
  confirmable: boolean;
  /** O fluxo do toque de confirmar: os textos de antes, da espera e do retorno. */
  flow: TudoReadyFlow;
  /** Pronto: quando, como e por quem (a comanda que ficou pronta por ultimo). */
  readyAt: number | null;
  readyHow: ReadyHow | null;
  readyByName: string | null;
  /**
   * "Avisando o iFood..." (ou a 99Food) no lugar do "Avisar" ate este
   * instante; depois volta o botao. `null` quando nada avisa sozinho.
   */
  notifyUntil: number | null;
  /** O aviso de pronto ao parceiro falhou: o "Avisar" volta, em alerta. */
  notifyFailed: boolean;
  /**
   * O entregador do parceiro ja levou (DSP) com comanda viva: o cartao fica
   * em Preparando para alguem confirmar e fechar a cozinha.
   */
  leftEarly: boolean;
};

export const LATE_AFTER_MS = 20 * 60 * 1000;

/** Sem a consulta do relogio (ou com erro nela): o comportamento de antes. */
export const DEFAULT_READY_CLOCK: TudoClockConfig = { mode: "kitchen", lateAfterMs: LATE_AFTER_MS };

/** A espera antes de gravar: a mesma do KDS (`UNDO_WINDOW_MS` de kds-pending.ts). */
export const READY_UNDO_WINDOW_MS = 5_000;
/** Quem volta em ate 2 min ainda envia (`PENDING_RESTORE_GRACE_MS`). */
export const READY_RESTORE_GRACE_MS = 120_000;
/** O Desfazer (e o botao que acabou de mudar de lugar) so aceita toque depois disto. */
export const READY_ARM_MS = 300;
/** "Pronto" e "A cozinha marcou" seguram a leitura; o +5 segura o lugar. */
export const READY_HOLD_MS = 1_400;
/** O retorno de cada gesto fica escrito por isto. */
export const READY_FB_MS = 2_400;
/** O confirmado fica no topo de Prontos ate alguem agir nele, ou por isto. */
export const READY_TOP_MS = 120_000;
/** "Avisando o iFood..." espera o parceiro por isto; depois volta o "Avisar". */
export const NOTIFY_WAIT_MS = 60_000;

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
/** O parceiro levou, mas o pedido ainda nao foi concluido (a excecao `leftEarly`). */
const PARTNER_LEFT = ["DISPATCHED", "DSP"];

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

/** O marketplace do pedido, ou `null` fora deles. */
export function partnerOf(origin: Order["origin"] | null | undefined): TudoPartner | null {
  if (!isMarketplaceOrigin(origin)) return null;
  return origin === "NINETYNINE_FOOD" ? "NINETYNINE_FOOD" : "IFOOD";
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

/** O ultimo pronto do pedido: quando, como e por quem. */
function readyMarkOf(order: Order): { at: number | null; how: ReadyHow | null; by: string | null } {
  let latest: KitchenTicket | null = null;
  let latestAt: number | null = null;
  for (const ticket of order.kitchenTickets ?? []) {
    if (ticket.status === "CANCELLED") continue;
    const at = parse(ticket.readyAt);
    if (at !== null && (latestAt === null || at > latestAt)) {
      latestAt = at;
      latest = ticket;
    }
  }
  return { at: latestAt, how: latest?.readyHow ?? null, by: latest?.readyByName ?? null };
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
  // iFood e 99Food pedem o cancelamento ao parceiro (`cancelAccepted` aceita os
  // dois); o `void` da casa o servidor recusa para pedido de marketplace.
  const partner = partnerOf(order.origin);
  if (partner) {
    if (order.channelLink?.cancellation) return { kind: "blocked", reason: "requested" };
    return { kind: "partnerCancel", partner };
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

/* ------------------------------------------------------------------ */
/* Pronto pelo tempo: o relogio de cada pedido                         */
/* ------------------------------------------------------------------ */

const MINUTE_MS = 60_000;
const NEAR_MS = 5 * MINUTE_MS;
/** As comandas ainda na praca (as que o confirmar leva a pronto). */
const LIVE_TICKETS: ReadonlySet<string> = new Set(["OPEN", "IN_PREPARATION"]);
/** O aviso de pronto que o parceiro nao recebeu (o "Avisar" volta, em alerta). */
const NOTICE_FAILED: ReadonlySet<string> = new Set(["REJECTED", "FAILED", "ABANDONED"]);

/** O que o cartao precisa de `GET /kitchen/ready-clock`; sem resposta, o padrao. */
export function readyClockConfigOf(
  clock: Pick<ReadyClock, "authority" | "lateAfterMinutes"> | null | undefined,
): TudoClockConfig {
  if (!clock) return DEFAULT_READY_CLOCK;
  const minutes =
    Number.isFinite(clock.lateAfterMinutes) && clock.lateAfterMinutes > 0 ? clock.lateAfterMinutes : 20;
  return {
    mode: clock.authority === "TIME_CONFIRM" ? "clock" : "kitchen",
    lateAfterMs: minutes * MINUTE_MS,
  };
}

/** A comanda como a lista de pedidos a manda: o tipo da alteracao e a queda vem junto. */
type AmendedTicket = Pick<KitchenTicket, "status" | "kitchenStationId" | "createdAt" | "readyDueAt"> & {
  changeKind?: string | null;
  cancelledAt?: string | null;
};

/**
 * QUANDO A COMANDA ENTROU NA COZINHA, `[comeco, primeira entrada]` (H3a-2 e
 * H3a-3, 16/11/2026). A SUBSTITUICAO (`changeKind` REPLACEMENT) nasce na hora
 * da alteracao, mas herda o relogio das vivas da mesma praca que ela troca, e
 * essas caem CANCELLED naquele instante (`order-amend.service.ts`,
 * `writeTickets`). O comeco dela e o da antecessora que vencia por ultimo; a
 * primeira entrada, a da mais antiga -- seguindo a cadeia. O aviso de remocao
 * nunca foi trabalho da cozinha, e a que caiu antes (outra alteracao) nao e
 * antecessora. Sem antecessora na lista, a propria criacao. Antes o cartao
 * dizia "Chegou sem tempo de preparo" com o "deve" perto, "Item acrescentado"
 * com a bebida do bar viva, e a linha do tempo recomecava.
 */
function entryOf(ticket: AmendedTicket, all: readonly AmendedTicket[]): [number | null, number | null] {
  const at = parse(ticket.createdAt);
  if (at === null || ticket.changeKind !== "REPLACEMENT") return [at, at];
  let start: number | null = at;
  let first = at;
  let lastDue: number | null = null;
  for (const prev of all) {
    const prevAt = parse(prev.createdAt);
    const goneAt = parse(prev.cancelledAt);
    if (
      prev.status !== "CANCELLED" ||
      prev.kitchenStationId !== ticket.kitchenStationId ||
      prevAt === null ||
      prevAt >= at ||
      (goneAt !== null && goneAt < at) ||
      prev.changeKind === "REMOVAL" ||
      prev.changeKind === "CANCELLATION"
    ) {
      continue;
    }
    const [prevStart, prevFirst] = entryOf(prev, all);
    const due = parse(prev.readyDueAt) ?? Number.NEGATIVE_INFINITY;
    if (lastDue === null || due > lastDue) {
      start = prevStart;
      lastDue = due;
    }
    if (prevFirst !== null && prevFirst < first) first = prevFirst;
  }
  return [start, first];
}

/**
 * O RELOGIO DO PEDIDO: a comanda viva que vence por ultimo. Fica fora
 * (`null`): mesa (sessao ou DINE_IN), agendado cuja hora de preparo nao
 * chegou, sem comanda viva, e qualquer viva sem prazo (pedido de antes da
 * mudanca, balcao desligado) -- metade do pedido no relogio e metade fora
 * seria um "deve estar pronto" mentiroso. A cozinha governa; o bar so sem
 * cozinha viva (D7). E a regra de `governingClock` do servidor, provada pela
 * fixture compartilhada (T33).
 */
export function clockOfOrder(
  order: Pick<Order, "channel" | "tableSessionId" | "kitchenTickets" | "channelLink">,
  now: number,
): TudoClock | null {
  if (order.tableSessionId || order.channel === "DINE_IN") return null;
  const prepStart = parse(order.channelLink?.preparationStartAt ?? null);
  if (prepStart !== null && prepStart > now) return null;
  const tickets = (order.kitchenTickets ?? []).filter((ticket) => ticket.status !== "CANCELLED");
  const timed: Array<{ ticket: KitchenTicket; dueAt: number; deadlineAt: number; bar: boolean }> = [];
  for (const ticket of tickets) {
    if (!LIVE_TICKETS.has(ticket.status)) continue;
    const dueAt = parse(ticket.readyDueAt);
    const deadlineAt = parse(ticket.readyDeadlineAt);
    if (dueAt === null || deadlineAt === null) return null;
    timed.push({ ticket, dueAt, deadlineAt, bar: ticketLane(ticket) === "bar" });
  }
  const kitchen = timed.filter((entry) => !entry.bar);
  const governing = kitchen.length > 0 ? kitchen : timed;
  if (governing.length === 0) return null;
  let last = governing[0];
  let dueAt = last.dueAt;
  let deadlineAt = last.deadlineAt;
  for (const entry of governing) {
    if (entry.dueAt > last.dueAt) last = entry;
    dueAt = Math.max(dueAt, entry.dueAt);
    deadlineAt = Math.max(deadlineAt, entry.deadlineAt);
  }
  // A SUBSTITUICAO conta da entrada da comanda que ela trocou (`entryOf`).
  const all = order.kitchenTickets ?? [];
  const startAt = entryOf(last.ticket, all)[0] ?? last.dueAt;
  let firstAt = startAt;
  for (const ticket of tickets) {
    const at = entryOf(ticket, all)[1];
    if (at !== null && at < firstAt) firstAt = at;
  }
  const minMs = last.dueAt - startAt;
  return {
    startAt,
    dueAt,
    deadlineAt,
    nearMs: Math.max(0, Math.min(NEAR_MS, minMs / 2)),
    addedAt: startAt - firstAt >= MINUTE_MS ? startAt : null,
    // O agendado sem folga nasce com o "deve estar pronta" na entrada.
    noPrep: Math.abs(minMs) < MINUTE_MS,
  };
}

/** Em que ponto do tempo o pedido esta. Na fronteira ja conta (como o servidor). */
export function dueOf(clock: TudoClock | null, now: number): TudoDue {
  if (!clock) return "off";
  if (now >= clock.dueAt) return now >= clock.deadlineAt ? "overdue" : "due";
  if (now >= clock.deadlineAt) return "recheck";
  return clock.dueAt - now <= clock.nearMs ? "near" : "fire";
}

/**
 * Para o que serve o toque, como o servidor decide o `readyHow`: no
 * "deve estar pronta" ou depois, `DUE`; antes (e fora do relogio), `EARLY`.
 */
export function readyIntentOf(clock: TudoClock | null, now: number): ReadyConfirmIntent {
  return clock !== null && now >= clock.dueAt ? "DUE" : "EARLY";
}

/**
 * O cartao sobe para o grupo do topo de Preparando. Nunca com cancelamento
 * (pelo parceiro, pedido ao parceiro ou pedido pelo cliente). No modo
 * "kitchen" (a cozinha tem tela) so o que passou do prazo sobe (K3); no modo
 * "clock", tambem o "deve estar pronto" (E3) e o que o entregador do
 * parceiro ja levou (`leftEarly`: confirmar fecha a cozinha).
 */
export function inGroupOf(
  card: Pick<TudoCard, "stage" | "due" | "cancelledByPartner" | "cancelRequested" | "leftEarly" | "order">,
  mode: TudoReadyMode,
): boolean {
  if (card.stage !== "prep" || card.due === "off") return false;
  if (card.cancelledByPartner || card.cancelRequested) return false;
  if (card.order?.channelLink?.consumerCancellation?.pending) return false;
  if (card.due === "overdue") return true;
  return mode === "clock" && (card.due === "due" || card.leftEarly);
}

/** O fluxo do toque de confirmar, pelo canal, pela origem e por quem entrega. */
export function readyFlowOf(input: {
  origin?: Order["origin"] | null;
  channel?: Order["channel"] | null;
  tableSessionId?: string | null;
  deliveredBy?: string | null;
}): TudoReadyFlow {
  if (input.tableSessionId || input.channel === "DINE_IN") return "table";
  const partner = partnerOf(input.origin);
  if (partner) {
    const ifood = partner === "IFOOD";
    if (input.channel === "DELIVERY") {
      if (isPartnerDelivery(input.deliveredBy)) return ifood ? "ifoodCourier" : "ninetyNineCourier";
      return ifood ? "ifoodOwn" : "ninetyNineOwn";
    }
    if (input.channel === "TAKEAWAY") return ifood ? "ifoodTakeaway" : "ninetyNineTakeaway";
    return "counter";
  }
  if (input.origin === "PUBLIC_LINK" && input.channel === "DELIVERY") return "linkDelivery";
  if (input.origin === "PUBLIC_LINK" && input.channel === "TAKEAWAY") return "linkTakeaway";
  if (input.channel === "DELIVERY") return "houseDelivery";
  if (input.channel === "TAKEAWAY") return "houseTakeaway";
  return "counter";
}

const OWN_DELIVERY_FLOWS: ReadonlySet<TudoReadyFlow> = new Set<TudoReadyFlow>([
  "linkDelivery",
  "houseDelivery",
  "ifoodOwn",
  "ninetyNineOwn",
]);

/**
 * Entrega com motoboy da loja: depois do pronto vai para o Despachar. Sem a
 * corrida (`deliveryId` nulo) o cartao diz "Crie a corrida em Entregas", e o
 * Confirmar continua.
 */
export function isOwnDeliveryFlow(flow: TudoReadyFlow): boolean {
  return OWN_DELIVERY_FLOWS.has(flow);
}

/** Quem pode confirmar o pronto de cada praca (a mesma regra do servidor, por comanda viva). */
export type ReadyAccess = { kitchen: boolean; bar: boolean };

/**
 * Por que esta pessoa nao confirma este pedido: falta a permissao da
 * cozinha ("Quem cuida da cozinha confirma.") ou a do bar ("Quem cuida do bar
 * confirma a bebida."). `null`: pode.
 */
export function confirmWhyOf(card: Pick<TudoCard, "tickets">, can: ReadyAccess): "kitchen" | "bar" | null {
  let kitchen = false;
  let bar = false;
  for (const ticket of card.tickets) {
    if (!LIVE_TICKETS.has(ticket.status)) continue;
    if (ticketLane(ticket) === "bar") bar = true;
    else kitchen = true;
  }
  if (kitchen && !can.kitchen) return "kitchen";
  if (bar && !can.bar) return "bar";
  return null;
}

/** As comandas vivas que a tela ve agora: o `ticketIds` do confirmar e do +5. */
export function liveTicketIdsOf(card: Pick<TudoCard, "tickets">): string[] {
  return card.tickets.filter((ticket) => LIVE_TICKETS.has(ticket.status)).map((ticket) => ticket.id);
}

/** Um pedido ja aceito vira cartao (ou `null` quando nao e da tela). */
export function cardOfOrder(
  order: Order,
  now: number,
  config: TudoClockConfig = DEFAULT_READY_CLOCK,
): TudoCard | null {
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
  const tickets = (order.kitchenTickets ?? []).filter((ticket) => ticket.status !== "CANCELLED");
  /*
   * O ENTREGADOR DO PARCEIRO JA LEVOU (DSP) COM COMANDA VIVA (15/11/2026): a
   * coluna de Pedidos e "na rua" (`activeColumnOf` nao muda: o T14 compara so
   * ele), mas aqui o cartao sumia com a cozinha aberta. Ele fica em
   * Preparando ate alguem confirmar; o confirmar nao avisa o parceiro (ele ja
   * passou do pronto). Concluido (CON) continua fora.
   */
  const external = order.channelLink?.externalStatus;
  const leftEarly =
    column === "route" &&
    typeof external === "string" &&
    PARTNER_LEFT.includes(external) &&
    tickets.some((ticket) => LIVE_TICKETS.has(ticket.status));
  // Ainda na cozinha fica em Preparando, mesmo com motoboy escolhido: some de
  // la so quando fica pronto. Sem isso, quem nao ve o painel de motoboys
  // perdia o pedido (e o "Marcar pronto") da tela.
  const cooking = column === "prep" || column === "scheduled" || leftEarly;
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
  const mark = readyMarkOf(order);
  const at =
    stage === "ready" ? (mark.at ?? parse(order.updatedAt) ?? sentAt) : sentAt;
  const cancelRequested = Boolean(order.channelLink?.cancellation);
  const customerCancelling = order.channelLink?.consumerCancellation?.pending === true;
  // Cancelado, cancelamento pedido ou cliente pedindo: fora do relogio.
  const clock =
    stage === "prep" && !partnerCancelled && !cancelRequested && !customerCancelling
      ? clockOfOrder(order, now)
      : null;
  const due = dueOf(clock, now);
  // No relogio, atrasado e passar do prazo; fora dele, o "Pedido atrasado apos".
  const late =
    stage === "prep" &&
    (clock ? due === "overdue" : !scheduledAhead && now - lateBase >= config.lateAfterMs);
  const next = stage === "ready" && !partnerCancelled ? nextOfReady(order) : null;
  /*
   * O AVISO DE PRONTO AO PARCEIRO. Onde o sistema avisa sozinho (a retirada
   * pela varredura, o entregador do iFood pelo confirmar), o "Avisar" do
   * cartao espera NOTIFY_WAIT_MS pelo eco do parceiro e mostra "Avisando...";
   * depois volta o botao. O entregador da 99Food e manual (dois toques) e o
   * cancelamento aberto segura tudo (HELD).
   */
  const notice = order.channelLink?.readyNotice ?? null;
  const noticeFailed = notice !== null && NOTICE_FAILED.has(notice.status);
  const autoNotice =
    next === "notifyIfood" &&
    !(order.origin === "NINETYNINE_FOOD" && order.channel === "DELIVERY") &&
    !cancelRequested &&
    !customerCancelling;
  const settled = stage !== "prep";
  const name =
    order.customerName?.trim() ||
    (table ? (table.name?.trim() || table.code) : "") ||
    order.code ||
    "";
  const card: TudoCard = {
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
    next,
    cancel: cancelPathOf(order),
    cancelRequested,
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
    tickets,
    due,
    clock,
    inGroup: false,
    confirmable: stage === "prep" && clock !== null,
    flow: readyFlowOf({
      origin: order.origin,
      channel: order.channel,
      tableSessionId: order.tableSessionId,
      deliveredBy: order.channelLink?.deliveredBy ?? null,
    }),
    readyAt: settled ? mark.at : null,
    readyHow: settled ? mark.how : null,
    readyByName: settled ? mark.by : null,
    notifyUntil:
      autoNotice && !noticeFailed ? Math.max(at, parse(notice?.at) ?? at) + NOTIFY_WAIT_MS : null,
    notifyFailed: next === "notifyIfood" && noticeFailed,
    leftEarly,
  };
  card.inGroup = inGroupOf(card, config.mode);
  return card;
}

/** Os campos do pronto de quem ainda nao entrou na cozinha (Novos). */
const NOT_COOKING = {
  due: "off",
  clock: null,
  inGroup: false,
  confirmable: false,
  readyAt: null,
  readyHow: null,
  readyByName: null,
  notifyUntil: null,
  notifyFailed: false,
  leftEarly: false,
} as const;

/** Pedido de canal esperando aceite (iFood, 99Food e afins). */
export function cardOfAwaiting(order: AwaitingChannelOrder, now: number): TudoCard {
  const arrived = parse(order.partnerCreatedAt ?? null) ?? parse(order.createdAt) ?? now;
  const prepaid = order.payment ? isChannelPrepaid(order.payment) : false;
  const partner = partnerOf(order.origin);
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
    // O iFood cancela sozinho aos 8 min; a 99Food, aos 5 (`acceptanceSlaSecondsOf`).
    deadlineAt: arrived + acceptanceSlaSecondsOf(order.origin, ACCEPT_SLA_MS / 1000) * 1000,
    scheduledFor: order.orderTiming === "SCHEDULED" ? (order.scheduledTo ?? null) : null,
    late: false,
    next: "accept",
    cancel: partner ? { kind: "partnerReject", partner } : { kind: "channelReject" },
    cancelRequested: false,
    cancelledByPartner: false,
    haystack: haystackOf([order.customerName, order.code, order.customerPhone, order.pickupCode]),
    order: null,
    awaiting: order,
    ticket: null,
    tickets: [],
    ...NOT_COOKING,
    flow: readyFlowOf({ origin: order.origin, channel: order.channel }),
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
  const channel = ticket.channel ?? "DELIVERY";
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
    kind: kindOfChannel(channel),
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
    ...NOT_COOKING,
    flow: readyFlowOf({ origin: "PUBLIC_LINK", channel }),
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

/** O lugar que o cartao tinha no grupo antes do +5 (o relogio de antes do toque). */
export type TudoPrepHold = { due: TudoDue; clock: TudoClock };

/**
 * O que so o aparelho sabe e muda a ordem das colunas por instantes. Cada
 * entrada vale enquanto o gesto dura; quem cuida do tempo e o gancho do gesto.
 */
export type TudoBoardHints = {
  /**
   * O +5 segura o cartao no lugar por READY_HOLD_MS (no grupo, sem botao),
   * mesmo que o servidor ja tenha empurrado o prazo.
   */
  holdPrep?: ReadonlyMap<string, TudoPrepHold>;
  /** O recusado fica no topo do grupo enquanto a linha vermelha esta escrita. */
  failTop?: ReadonlySet<string>;
  /** O adiado e o primeiro do fogo enquanto o retorno dele esta escrito. */
  snoozedFirst?: ReadonlySet<string>;
  /** Os recem-confirmados pousam no topo de Prontos, na ordem do toque. */
  readyTop?: readonly string[];
  /**
   * "Pronto" no botao (1,4 s) e "A cozinha marcou" (espec. 3.2 e E8): o
   * cartao que JA ficou pronto segura a leitura NO LUGAR que tinha em
   * Preparando, como copia sem botao (`confirmable` falso, `next` nulo), e so
   * depois desliza para Prontos (ou para o bloco do motoboy). As chaves sao
   * as do `flash` de `use-tudo-ready` (e, se a tela quiser, as esperas ja em
   * envio). `byKey` e `byDelivery` continuam com o cartao de verdade.
   */
  holdReady?: ReadonlySet<string>;
};

/** O toque e o eco do servidor caem no mesmo instante; folga entre comandas do mesmo pronto. */
const SAME_READY_MS = 2_000;

/**
 * O lugar que o cartao pronto tinha em Preparando: o relogio das comandas que
 * acabaram de ficar prontas (o ultimo pronto, com folga), lidas como vivas. A
 * comanda que ficou pronta antes (o pedido original de um acrescimo) ja nao
 * governava e fica fora, como estava.
 */
function heldClockOf(order: Order, now: number): TudoClock | null {
  let latest: number | null = null;
  for (const ticket of order.kitchenTickets ?? []) {
    const at = ticket.status === "CANCELLED" ? null : parse(ticket.readyAt);
    if (at !== null && (latest === null || at > latest)) latest = at;
  }
  if (latest === null) return null;
  const last = latest;
  const tickets = (order.kitchenTickets ?? []).map((ticket) => {
    const at = parse(ticket.readyAt);
    const justReady =
      (ticket.status === "READY" || ticket.status === "DELIVERED") && at !== null && last - at <= SAME_READY_MS;
    return justReady ? { ...ticket, status: "IN_PREPARATION" as const } : ticket;
  });
  return clockOfOrder({ ...order, kitchenTickets: tickets }, now);
}

/** A copia que segura a leitura em Preparando (nunca confirma, nunca tem proximo passo). */
function heldReadyCard(order: Order, card: TudoCard, now: number, config: TudoClockConfig): TudoCard {
  const clock = card.cancelledByPartner || card.cancelRequested ? null : heldClockOf(order, now);
  const due = dueOf(clock, now);
  const held: TudoCard = {
    ...card,
    stage: "prep",
    next: null,
    clock,
    due,
    late: clock ? due === "overdue" : false,
    inGroup: false,
    confirmable: false,
    notifyUntil: null,
    notifyFailed: false,
  };
  held.inGroup = inGroupOf(held, config.mode);
  return held;
}

/**
 * A ORDEM DE PREPARANDO (pronto pelo tempo, espec. 2.6): o grupo primeiro
 * (passou do prazo pelo prazo mais antigo, depois deve estar pronto por quem
 * venceu primeiro), depois o fogo por quem vence primeiro, por ultimo quem
 * esta fora do relogio -- pelo comparador de antes (atrasado primeiro, depois
 * o mais antigo), com o "Pedido atrasado apos" da filial.
 */
function prepRank(card: TudoCard, hints: TudoBoardHints): [number, number, number, number] {
  if (card.inGroup) {
    const hold = hints.holdPrep?.get(card.key);
    const due = hold ? hold.due : card.due;
    const clock = hold ? hold.clock : card.clock;
    const overdue = due === "overdue";
    return [
      0,
      hints.failTop?.has(card.key) ? 0 : 1,
      overdue ? 0 : 1,
      (overdue ? clock?.deadlineAt : clock?.dueAt) ?? card.at,
    ];
  }
  if (card.clock) return [1, hints.snoozedFirst?.has(card.key) ? 0 : 1, 0, card.clock.dueAt];
  return [2, card.late ? 0 : 1, 0, card.at];
}

export function buildBoard(input: {
  orders: readonly Order[];
  awaiting: readonly AwaitingChannelOrder[];
  tickets: readonly PublicOrderTicket[];
  now: number;
  /**
   * O cartao com o pouso do novo pedido ("Lancado · na cozinha", troco):
   * primeiro na coluna enquanto o pouso dura, para nunca ficar atras do
   * "+ N pedidos" (prototipo: `S.landed` no topo; Mesa 8/43). Em Preparando
   * ele fica acima do grupo.
   */
  landedKey?: string | null;
  /** O modo e o atraso da filial; sem eles, o comportamento de antes. */
  clock?: TudoClockConfig;
  hints?: TudoBoardHints;
  /**
   * As entregas da visao de Entregas, a MESMA do bloco do motoboy. Quando ela
   * traz a entrega do pedido, o motoboy e o status do cartao saem dela: a
   * lista de pedidos so e relida no intervalo, e o motoboy escolhido em outro
   * aparelho (ou pela rota de Entregas) chegava ao bloco e nao ao cartao
   * ("Despachar · 2 livres" e "Escolha o motoboy em Despachar" com o Zeca ja
   * escolhido; defeito T-5 de 16/11/2026). Sem ela, o que a lista diz.
   */
  deliveries?: ReadonlyArray<Pick<DeliveryDto, "id" | "courierId" | "status">> | null;
}): TudoBoard {
  const { now } = input;
  const config = input.clock ?? DEFAULT_READY_CLOCK;
  const hints = input.hints ?? {};
  const liveDeliveries = new Map((input.deliveries ?? []).map((delivery) => [delivery.id, delivery]));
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
    let card = cardOfOrder(order, now, config);
    if (!card) continue;
    const live = card.deliveryId ? liveDeliveries.get(card.deliveryId) : undefined;
    if (live && (live.courierId !== card.courierId || live.status !== card.deliveryStatus)) {
      card = { ...card, courierId: live.courierId ?? null, deliveryStatus: live.status };
    }
    // Segurando o lugar (+5): no grupo, sem botao, ate o gesto soltar.
    if (card.stage === "prep" && hints.holdPrep?.has(card.key)) {
      card = { ...card, inGroup: true, confirmable: false };
    }
    byKey.set(card.key, card);
    if (card.deliveryId) byDelivery.set(card.deliveryId, card);
    // Ja pronto, segurando a leitura: fica em Preparando, no lugar de antes.
    if (card.stage !== "prep" && card.stage !== "new" && hints.holdReady?.has(card.key)) {
      prep.push(heldReadyCard(order, card, now, config));
      continue;
    }
    if (card.stage === "prep") prep.push(card);
    else if (card.stage === "ready") ready.push(card);
  }

  // Novos: o prazo que vence primeiro no topo. Preparando: a ordem do pronto
  // pelo tempo (`prepRank`). Prontos: quem esta pronto ha mais tempo.
  novos.sort((a, b) => (a.deadlineAt ?? a.at + ACCEPT_SLA_MS) - (b.deadlineAt ?? b.at + ACCEPT_SLA_MS));
  const ranked = prep.map((card) => ({ card, rank: prepRank(card, hints) }));
  ranked.sort((a, b) => {
    for (let index = 0; index < a.rank.length; index += 1) {
      const diff = a.rank[index] - b.rank[index];
      if (diff !== 0) return diff;
    }
    return a.card.at - b.card.at;
  });
  prep.splice(0, prep.length, ...ranked.map((entry) => entry.card));
  ready.sort((a, b) => a.at - b.at);
  if (hints.readyTop?.length) {
    const top = hints.readyTop
      .map((key) => ready.find((card) => card.key === key))
      .filter((card): card is TudoCard => Boolean(card));
    const rest = ready.filter((card) => !top.includes(card));
    ready.splice(0, ready.length, ...top, ...rest);
  }
  if (input.landedKey) {
    for (const column of [novos, prep, ready]) {
      const at = column.findIndex((card) => card.key === input.landedKey);
      if (at > 0) column.unshift(...column.splice(at, 1));
    }
  }
  return { novos, prep, ready, byDelivery, byKey };
}

/* ------------------------------------------------------------------ */
/* Pronto pelo tempo: lote, "+ N", despertador                         */
/* ------------------------------------------------------------------ */

/**
 * O "Confirmar os N" do cabecalho do grupo: so os cartoes A VISTA que esta
 * pessoa pode confirmar (o que esta no "+ N" fica de fora). O botao so
 * aparece com 2 ou mais.
 */
export function visibleBatch(
  cards: readonly TudoCard[],
  hidden: ReadonlySet<string>,
  can: ReadyAccess,
): TudoCard[] {
  return cards.filter(
    (card) => card.inGroup && card.confirmable && !hidden.has(card.key) && confirmWhyOf(card, can) === null,
  );
}

/** O "+ N" de Preparando: quantos do grupo e quantos do resto ficaram escondidos. */
export function hiddenSplit(
  cards: readonly TudoCard[],
  hidden: ReadonlySet<string>,
): { group: number; rest: number } {
  let group = 0;
  let rest = 0;
  for (const card of cards) {
    if (!hidden.has(card.key)) continue;
    if (card.inGroup) group += 1;
    else rest += 1;
  }
  return { group, rest };
}

export type SelectionConfirm = {
  /** "Confirmar pronto (N)": todos devem estar prontos e a pessoa confirma todos. */
  confirm: boolean;
  /** Fogo misturado: "So pedidos que ja deram o tempo se confirmam juntos." */
  why: "notDue" | null;
};

/** O confirmar da selecao (a barra do Selecionar). `selectionActions` nao muda. */
export function selectionConfirm(cards: readonly TudoCard[], can: ReadyAccess): SelectionConfirm {
  if (cards.length === 0) return { confirm: false, why: null };
  const ok = (card: TudoCard) => card.inGroup && card.confirmable && confirmWhyOf(card, can) === null;
  if (cards.every(ok)) return { confirm: true, why: null };
  const mixedWithFire =
    cards.every((card) => card.stage === "prep" && card.confirmable) &&
    cards.some((card) => card.inGroup) &&
    cards.some((card) => !card.inGroup);
  return { confirm: false, why: mixedWithFire ? "notDue" : null };
}

/**
 * As entregas da loja que esperam a confirmacao do pronto: a secao "Falta
 * confirmar o pronto (N)" do Despachar (so informativa, sem botao) e o
 * "N a confirmar" do motoboy livre na loja. Quem ja tem motoboy esta no
 * bloco dele.
 */
export function awaitingOwnDelivery(cards: readonly TudoCard[]): TudoCard[] {
  return cards.filter(
    (card) =>
      card.stage === "prep" &&
      card.inGroup &&
      card.deliveryId !== null &&
      card.courierId === null &&
      isOwnDeliveryFlow(card.flow),
  );
}

/** O que a parada do motoboy diz da cozinha. */
export type StopReadiness = "ready" | "due" | "cooking" | "unknown";

export function stopReadinessOf(stop: Pick<CourierStop, "card" | "delivery">): StopReadiness {
  const card = stop.card;
  if (!card) return stop.delivery.kitchenState === "READY" ? "ready" : "unknown";
  if (card.stage !== "prep") return "ready";
  return card.due === "due" || card.due === "overdue" ? "due" : "cooking";
}

/**
 * O "Despachar N" do motoboy com fila: so o que a cozinha ja deu pronto.
 * O "deve estar pronto" nunca sai antes do toque.
 */
export function readyQueueCount(stops: readonly CourierStop[]): number {
  return stops.filter((stop) => !stop.done && stopReadinessOf(stop) === "ready").length;
}

/**
 * O despertador: o proximo instante em que algum cartao muda sozinho
 * (chegando, deve estar pronto, passou do prazo, atrasado fora do relogio,
 * fim do "Avisando..."). `null` quando nada muda.
 */
export function nextClockChangeAt(
  cards: Iterable<TudoCard>,
  now: number,
  config: TudoClockConfig = DEFAULT_READY_CLOCK,
): number | null {
  let next: number | null = null;
  const take = (at: number | null) => {
    if (at !== null && at > now && (next === null || at < next)) next = at;
  };
  for (const card of cards) {
    if (card.stage === "prep" && card.clock) {
      take(card.clock.dueAt - card.clock.nearMs);
      take(card.clock.dueAt);
      take(card.clock.deadlineAt);
    } else if (card.stage === "prep") {
      take(card.scheduledFor ? parse(card.scheduledFor) : card.at + config.lateAfterMs);
    } else if (card.stage === "ready") {
      take(card.notifyUntil);
    }
  }
  return next;
}

/* ------------------------------------------------------------------ */
/* Pronto pelo tempo: a espera de 5 s antes de gravar                  */
/* ------------------------------------------------------------------ */

/*
 * A ESPERA, COPIADA DE PROPOSITO DO KDS (`kds/kds-pending.ts`, 15/11/2026).
 * Importa-la traria o modulo do KDS para o pedaco da Tela de Tudo; a copia
 * tem as mesmas regras (5 s; hora do envio absoluta; depois de um F5 conta o
 * que faltava; quem volta em ate 2 min ainda envia; passou disso, descarta e
 * avisa) e `lib/tudo-model.test.mjs` compara as duas respostas (T27).
 *
 * A diferenca: aqui a espera e por PEDIDO (o confirmar leva todas as
 * comandas vivas), e o envelope e por conta, filial e pessoa -- outra pessoa
 * no mesmo aparelho descarta o que nao e dela.
 */

export type ReadyPendingEntry = {
  orderId: string;
  /** As comandas vivas que a tela via no toque. */
  ticketIds: string[];
  intent: ReadyConfirmIntent;
  via: ReadyConfirmVia;
  /** Epoch ms do fim da espera (absoluto). */
  commitAt: number;
  /** A chave do gesto: o reenvio do mesmo gesto usa a mesma. */
  idempotencyKey: string;
};

/**
 * A MARCA DO DESFEITO (H1-4, 16/11/2026). Outra aba do mesmo navegador que
 * recarregou (ou abriu) no meio da espera restaura a espera guardada e a
 * conta sozinha; o Desfazer da aba que tocou so tirava a espera dela. A marca
 * fica no envelope ate a carencia acabar, e toda aba que segura aquela chave
 * desiste dela em vez de enviar.
 */
export type ReadyUndoneMark = {
  /** A chave do gesto desfeito. */
  idempotencyKey: string;
  /** O fim da espera desfeita: a marca vale ate a carencia depois dele. */
  commitAt: number;
};

type ReadyPendingEnvelope = {
  version: 1;
  scope: string;
  entries: ReadyPendingEntry[];
  /** So quando ha marca: sem ela o envelope e o mesmo de antes. */
  undone?: ReadyUndoneMark[];
};

const READY_INTENTS: ReadonlySet<string> = new Set(["DUE", "EARLY"]);
const READY_VIAS: ReadonlySet<string> = new Set(["card", "batch", "selection", "sheet", "thumb"]);
/** O teto de comandas do confirmar (`READY_TICKET_IDS_MAX` do servidor). */
const READY_TICKETS_MAX = 20;

/** O escopo do envelope: conta, filial e pessoa. */
export function readyPendingScope(tenantId: string, branchId: string, userId: string): string {
  return `${tenantId}:${branchId}:${userId}`;
}

export function readyPendingKey(scope: string): string {
  return `tudo-ready-pending-v1:${scope}`;
}

export function serializeReadyPending(
  scope: string,
  entries: readonly ReadyPendingEntry[],
  undone: readonly ReadyUndoneMark[] = [],
): string {
  const envelope: ReadyPendingEnvelope = {
    version: 1,
    scope,
    entries: entries.map((entry) => ({
      orderId: entry.orderId,
      ticketIds: [...entry.ticketIds],
      intent: entry.intent,
      via: entry.via,
      commitAt: entry.commitAt,
      idempotencyKey: entry.idempotencyKey,
    })),
  };
  if (undone.length > 0) {
    envelope.undone = undone.map((mark) => ({ idempotencyKey: mark.idempotencyKey, commitAt: mark.commitAt }));
  }
  return JSON.stringify(envelope);
}

/** As marcas do desfeito guardadas, com a mesma desconfianca da espera. */
export function parseReadyUndone(raw: string | null, scope: string): ReadyUndoneMark[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const envelope = parsed as Partial<ReadyPendingEnvelope>;
  if (envelope.version !== 1 || envelope.scope !== scope) return [];
  if (!Array.isArray(envelope.undone)) return [];
  const seen = new Set<string>();
  const marks: ReadyUndoneMark[] = [];
  for (const candidate of envelope.undone) {
    if (!candidate || typeof candidate !== "object") continue;
    const mark = candidate as Partial<ReadyUndoneMark>;
    if (!isText(mark.idempotencyKey) || seen.has(mark.idempotencyKey)) continue;
    if (typeof mark.commitAt !== "number" || !Number.isFinite(mark.commitAt)) continue;
    seen.add(mark.idempotencyKey);
    marks.push({ idempotencyKey: mark.idempotencyKey, commitAt: mark.commitAt });
  }
  return marks;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * Le o que foi guardado, com desconfianca (o armazenamento e editavel): cada
 * entrada precisa ter a forma exata, e o envelope de outra pessoa, filial ou
 * versao e descartado inteiro.
 */
export function parseReadyPending(raw: string | null, scope: string): ReadyPendingEntry[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const envelope = parsed as Partial<ReadyPendingEnvelope>;
  if (envelope.version !== 1 || envelope.scope !== scope) return [];
  if (!Array.isArray(envelope.entries)) return [];
  const seen = new Set<string>();
  const entries: ReadyPendingEntry[] = [];
  for (const candidate of envelope.entries) {
    if (!candidate || typeof candidate !== "object") continue;
    const entry = candidate as Partial<ReadyPendingEntry>;
    if (!isText(entry.orderId) || seen.has(entry.orderId)) continue;
    const ids = entry.ticketIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > READY_TICKETS_MAX) continue;
    if (!ids.every(isText)) continue;
    if (typeof entry.intent !== "string" || !READY_INTENTS.has(entry.intent)) continue;
    if (typeof entry.via !== "string" || !READY_VIAS.has(entry.via)) continue;
    if (typeof entry.commitAt !== "number" || !Number.isFinite(entry.commitAt)) continue;
    if (!isText(entry.idempotencyKey)) continue;
    seen.add(entry.orderId);
    entries.push({
      orderId: entry.orderId,
      ticketIds: [...ids],
      intent: entry.intent,
      via: entry.via,
      commitAt: entry.commitAt,
      idempotencyKey: entry.idempotencyKey,
    });
  }
  return entries;
}

export type ReadyRestorePlan = {
  /** Espera ainda aberta: volta a contar o tempo que falta. */
  rearm: ReadyPendingEntry[];
  /** A espera venceu durante o recarregamento, dentro da carencia: envia agora. */
  commitNow: ReadyPendingEntry[];
  /** Passou da carencia: descartado, e o cartao avisa. */
  expired: ReadyPendingEntry[];
  /** O pedido sumiu, ficou pronto por outro caminho ou foi cancelado: nada a fazer. */
  dropped: ReadyPendingEntry[];
};

/**
 * O destino de cada espera guardada contra o quadro que acabou de chegar. So
 * o pedido ainda em Preparando, no relogio e sem cancelamento e reenviado
 * (`confirmable`, sem olhar o +5 segurando o lugar); o resto e de outro
 * caminho, e reenviar seria uma recusa (ou um pronto que ninguem pediu).
 */
export function planReadyRestore(
  entries: readonly ReadyPendingEntry[],
  cards: ReadonlyArray<Pick<TudoCard, "orderId" | "stage" | "clock">>,
  now: number,
  graceMs: number = READY_RESTORE_GRACE_MS,
): ReadyRestorePlan {
  const alive = new Set<string>();
  for (const card of cards) {
    if (card.orderId && card.stage === "prep" && card.clock !== null) alive.add(card.orderId);
  }
  const plan: ReadyRestorePlan = { rearm: [], commitNow: [], expired: [], dropped: [] };
  for (const entry of entries) {
    if (!alive.has(entry.orderId)) plan.dropped.push(entry);
    else if (entry.commitAt > now) plan.rearm.push(entry);
    else if (now - entry.commitAt <= graceMs) plan.commitNow.push(entry);
    else plan.expired.push(entry);
  }
  return plan;
}

/**
 * Quanto da espera ainda resta, para o pavio e o "Desfazer (4s)".
 * `fraction` e 1 no inicio e 0 no fim; nunca sai de [0, 1].
 */
export function readyUndoProgress(
  pending: { commitAt: number },
  now: number,
  windowMs: number = READY_UNDO_WINDOW_MS,
): { secondsLeft: number; fraction: number } {
  const remaining = Math.max(0, pending.commitAt - now);
  return {
    secondsLeft: Math.ceil(remaining / 1000),
    fraction: Math.min(1, remaining / windowMs),
  };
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
  /** Por que o cancelar em lote nao vale (iFood e 99Food vao um por vez). */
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
  // O motivo vem da lista do parceiro, um pedido por vez.
  const partnerCount = cards.filter(
    (card) => card.cancel.kind === "partnerReject" || card.cancel.kind === "partnerCancel",
  ).length;
  const blocked = cards.some(
    (card) =>
      card.cancel.kind === "blocked" ||
      card.cancel.kind === "table" ||
      card.cancel.kind === "leftStore",
  );
  const cancelWhy = blocked ? "blocked" : partnerCount > 0 && cards.length > 1 ? "ifoodMany" : null;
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
