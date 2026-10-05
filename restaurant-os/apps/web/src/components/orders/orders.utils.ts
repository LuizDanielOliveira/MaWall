import { ApiError } from "../../lib/api-error";
import { periodRangeFrom } from "../../lib/business-day";
import { operatorErrorMessage, serverErrorCode } from "../../lib/operator-error";
import type {
  KitchenTicket,
  Order,
  OrderItem,
  OrderStatus,
  OrderChannel,
} from "../../lib/api";
import type { OrderTimelineEntry, OrdersPeriod } from "./orders.types";
import { orderItemTotalCents, resolveOrderTotal } from "./orders.money";
import {
  formatCurrency,
  formatDate,
  formatTime,
  getActiveFormatting,
} from "../../ui/formatters";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

const orderStatusKey: Record<OrderStatus, string> = {
  DRAFT: "orders.status.draft",
  SENT: "orders.status.sent",
  IN_PREPARATION: "orders.status.inPreparation",
  PARTIALLY_READY: "orders.status.partiallyReady",
  READY: "orders.status.ready",
  DELIVERED: "orders.status.delivered",
  CANCELLED: "orders.status.cancelled",
};

export function orderStatusLabel(t: Translator, status: OrderStatus) {
  return t(orderStatusKey[status]);
}

const orderChannelKey: Record<OrderChannel, string> = {
  DINE_IN: "orders.channel.dineIn",
  COUNTER: "orders.channel.counter",
  TAKEAWAY: "orders.channel.takeaway",
  DELIVERY: "orders.channel.delivery",
};

export function orderChannelLabel(t: Translator, channel: OrderChannel) {
  return t(orderChannelKey[channel]);
}

export const activeOrderStatuses = new Set<OrderStatus>([
  "DRAFT",
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
]);

/**
 * Hora marcada deste pedido, quando existe.
 *
 * `preparationStartAt` e a hora de COMECAR o preparo (o que o backend usa
 * para adiar a comanda); `scheduledTo` e a janela prometida ao cliente e so
 * entra como reserva, quando o parceiro omitiu a primeira. Pedido imediato
 * devolve null — e ausencia de campo nunca vira agendamento.
 */
export function getOrderScheduledStart(order: Order): Date | null {
  const link = order.channelLink;
  if (!link) return null;
  const declared = link.preparationStartAt
    ? new Date(link.preparationStartAt)
    : null;
  if (declared && Number.isFinite(declared.getTime())) return declared;
  if ((link.orderTiming ?? "").toUpperCase() !== "SCHEDULED") return null;
  if (!link.scheduledTo) return null;
  const promised = new Date(link.scheduledTo);
  return Number.isFinite(promised.getTime()) ? promised : null;
}

/**
 * O pedido esta AGENDADO para uma hora que ainda nao chegou?
 *
 * Enquanto for verdade, o pedido nao esta parado por descuido: ele esta
 * esperando a hora certa, e nenhuma leitura de atraso pode se aplicar.
 */
export function isOrderScheduledAhead(order: Order, now = Date.now()) {
  const start = getOrderScheduledStart(order);
  return start !== null && start.getTime() > now;
}

/**
 * Minutos que o pedido leva NA PRODUCAO.
 *
 * A referencia e o mais TARDE entre `sentAt` e a hora marcada do preparo. O
 * aceite grava `sentAt = agora` mesmo quando a cozinha fica adiada — aceitar
 * e assumir o compromisso, produzir e outra decisao — entao contar a partir
 * do `sentAt` transformava um agendado para amanha as 20h, aceito as 10h, num
 * "atraso" de 10 horas que nunca existiu.
 */
export function getOrderElapsedMinutes(order: Order, now = Date.now()) {
  const sent = order.sentAt ?? order.createdAt;
  const scheduled = getOrderScheduledStart(order);
  const reference = Math.max(
    new Date(sent).getTime(),
    scheduled ? scheduled.getTime() : 0,
  );
  return Math.max(0, Math.floor((now - reference) / 60_000));
}

export function isOrderLate(order: Order, now = Date.now()) {
  return (
    Boolean(order.sentAt) &&
    activeOrderStatuses.has(order.status) &&
    order.status !== "DRAFT" &&
    // Hora marcada no futuro: o pedido esta esperando, nao atrasando.
    !isOrderScheduledAhead(order, now) &&
    getOrderElapsedMinutes(order, now) >= 20
  );
}

export function isOrderCritical(order: Order, now = Date.now()) {
  return isOrderLate(order, now) && getOrderElapsedMinutes(order, now) >= 35;
}

export function getOrderTableLabel(t: Translator, order: Order) {
  const table = order.session?.table;
  // Pedido de salao que VEIO DO PARCEIRO (Totem/autoatendimento do iFood)
  // nao tem mesa aberta aqui: chama-lo de "Mesa" mandava o garcom procurar
  // uma mesa que nao existe. O rotulo diz de onde ele veio.
  if (order.channel === "DINE_IN" && order.origin === "IFOOD" && !table) {
    const identity = order.customerName || order.code;
    const label = t("orders.channel.partnerDineIn");
    return identity ? `${label} · ${identity}` : label;
  }
  if (order.channel === "DINE_IN") {
    return (
      table?.name ||
      (table?.code
        ? t("orders.common.table", { code: table.code })
        : t("orders.common.tableFallback"))
    );
  }
  const identity = order.customerName || order.code;
  return identity
    ? `${orderChannelLabel(t, order.channel)} · ${identity}`
    : orderChannelLabel(t, order.channel);
}

export function getOrderItemsCount(order: Order) {
  return (order.items ?? [])
    .filter((item) => item.status !== "CANCELLED")
    .reduce((total, item) => total + item.quantity, 0);
}

/**
 * Quantos itens a LINHA da lista anuncia.
 *
 * Um pedido CANCELADO inteiro tem todos os itens cancelados junto, e a regra
 * acima o fazia ler "0 item · R$ 27,00": um total de dinheiro ao lado de um
 * pedido que parecia vazio. Para ele a linha conta o que foi PEDIDO (a mesma
 * base do total que ela mostra); nos demais, o cancelado continua de fora.
 */
export function getOrderRowItemsCount(order: Order) {
  if (order.status !== "CANCELLED") return getOrderItemsCount(order);
  return (order.items ?? []).reduce((total, item) => total + item.quantity, 0);
}

export function getOrderItemTotalCents(item: OrderItem) {
  return orderItemTotalCents(item);
}

/**
 * `null` quando NAO da para saber o total (pedido de mesa cujo payload veio sem
 * itens). Zero e um valor de dinheiro legitimo e nao pode ser usado como
 * "desconhecido": era exatamente assim que todo pedido de salao aparecia como
 * R$ 0,00. Quem renderiza precisa tratar o `null` como ausencia explicita.
 *
 * A regra por canal mora em `orders.money.js`, com teste proprio.
 */
export function getOrderTotalCents(order: Order): number | null {
  return resolveOrderTotal(order).cents;
}

export function getOrderStations(order: Order) {
  const stations = new Set(
    (order.kitchenTickets ?? [])
      .map((ticket) => ticket.kitchenStation?.name)
      .filter((name): name is string => Boolean(name)),
  );

  return [...stations];
}

/** "Hoje" no fuso da filial — a mesma regua de `billing.utils.ts`. */
export function getOrderPeriodRange(period: OrdersPeriod) {
  // A civil midnight cannot inherit the observation's millisecond fraction.
  // Normalize only this orders read filter; rolling windows keep exact time.
  if (period === "today") {
    const now = new Date();
    // UTC setter preserves the instant's seconds even in a device DST fold.
    now.setUTCMilliseconds(0);
    return periodRangeFrom(period, { now, timeZone: getActiveFormatting().timeZone });
  }
  return periodRangeFrom(period, { timeZone: getActiveFormatting().timeZone });
}

export function getOrderTimeline(
  t: Translator,
  order: Order,
): OrderTimelineEntry[] {
  const entries: OrderTimelineEntry[] = [
    {
      id: "created",
      at: order.createdAt,
      label: t("orders.timelineEvents.created"),
      tone: "neutral",
    },
  ];

  if (order.sentAt) {
    entries.push({
      id: "sent",
      at: order.sentAt,
      label: t("orders.timelineEvents.sentToProduction"),
      tone: "info",
    });
  }

  for (const ticket of order.kitchenTickets ?? []) {
    addTicketTimeline(t, entries, ticket);
  }

  if (order.cancelledAt) {
    entries.push({
      id: "cancelled",
      at: order.cancelledAt,
      label: order.cancelReason
        ? t("orders.timelineEvents.cancelledWithReason", {
            reason: order.cancelReason,
          })
        : t("orders.timelineEvents.cancelled"),
      tone: "danger",
    });
  }

  return entries.sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
  );
}

function addTicketTimeline(
  t: Translator,
  entries: OrderTimelineEntry[],
  ticket: KitchenTicket,
) {
  const station =
    ticket.kitchenStation?.name ?? t("orders.timelineEvents.stationFallback");

  entries.push({
    id: `${ticket.id}-created`,
    at: ticket.createdAt,
    label: t("orders.timelineEvents.ticketCreated", { station }),
    tone: "neutral",
  });

  if (ticket.startedAt) {
    entries.push({
      id: `${ticket.id}-started`,
      at: ticket.startedAt,
      label: t("orders.timelineEvents.ticketStarted", { station }),
      tone: "warning",
    });
  }

  if (ticket.readyAt) {
    entries.push({
      id: `${ticket.id}-ready`,
      at: ticket.readyAt,
      label: t("orders.timelineEvents.ticketReady", { station }),
      tone: "success",
    });
  }

  if (ticket.deliveredAt) {
    entries.push({
      id: `${ticket.id}-delivered`,
      at: ticket.deliveredAt,
      label: t("orders.timelineEvents.ticketDelivered", { station }),
      tone: "success",
    });
  }
}

export function formatOrderMoney(cents: number) {
  return formatCurrency(cents);
}

/**
 * Data humana curta para pedido AGENDADO ("hoje as 19:30"). O operador decide
 * com o relogio da loja na cabeca: dia relativo + hora local comunica mais
 * rapido que uma data completa — e para depois de amanha a data explicita
 * volta, porque "sexta" ambiguo custa um preparo no dia errado.
 */
export function formatScheduleWhen(
  t: Translator,
  iso: string,
  now = new Date(),
) {
  const date = new Date(iso);
  const time = formatOrderTime(iso);
  if (date.toDateString() === now.toDateString()) {
    return t("orders.channelSchedule.whenToday", { time });
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) {
    return t("orders.channelSchedule.whenTomorrow", { time });
  }
  return t("orders.channelSchedule.whenDate", {
    date: formatDate(iso),
    time,
  });
}

export function formatOrderTime(value?: string | null) {
  if (!value) return "-";
  return formatTime(value);
}

export function shortOrderId(value: string) {
  return value.slice(-6).toUpperCase();
}

export function getOrderErrorMessage(t: Translator, error: unknown) {
  // Por codigo e por status, nao por substring da frase do servidor.
  if (serverErrorCode(error) === "ORDER_DRAFT_ONLY") {
    return t("orders.errors.draftOnly");
  }
  if (error instanceof ApiError && error.status === 404) {
    return t("orders.errors.notFound");
  }
  if (error instanceof ApiError && error.status === 403) {
    return t("orders.errors.permission");
  }
  return operatorErrorMessage(error, t, t("orders.errors.update"));
}

/**
 * SLA de ACEITE do pedido de canal, em segundos — espelho de
 * `CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS` do backend (8 min do iFood). Quando
 * a fila devolve `summary.overdueAfterSeconds`, ele vence esta constante; ela
 * existe para o card da lista, que nao tem o summary a mao.
 */
export const CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS = 8 * 60;

/** Janela de aviso antes do vencimento ("vencendo"): 2 minutos. */
export const CHANNEL_ORDER_ACCEPTANCE_WARNING_MS = 2 * 60_000;

/**
 * Instante-limite para aceitar um pedido de canal (ms), ou null se nao der
 * para saber.
 *
 * CONTA DA CHEGADA, SEMPRE — inclusive no AGENDADO (29/08/2026).
 *
 * A homologacao do iFood (guides/modules/order/homologation, "Confirmacao de
 * pedidos") exige confirmar DELIVERY e TAKEOUT dentro de 8 minutos
 * "independente do orderTiming (imediato ou agendado)". Ate aqui o agendado
 * tinha prazo `preparationStartAt + 8 min`: um pedido que chegava agora para
 * entregar amanha nascia com prazo para amanha — nao acionava cronometro, nao
 * virava chip de "vencendo" e nao entrava em nenhuma contagem de vencidos. O
 * avaliador cria um agendado, espera 8 minutos, e ninguem na loja e avisado.
 *
 * SAO DOIS RELOGIOS E OS DOIS ESTAO CERTOS NO QUE MEDEM. Este mede ACEITAR, e
 * so vive enquanto o pedido esta em DRAFT (a fila de aceite). Quem mede
 * COMECAR O PREPARO — e impede a cozinha de abrir horas antes — e
 * `getOrderScheduledStart` / `isOrderScheduledAhead` /
 * `getOrderElapsedMinutes`, que continuam em `preparationStartAt`. Trocar um
 * pelo outro foi a confusao que produziu o furo; por isso `orderTiming` e
 * `preparationStartAt` saem daqui, em vez de ficarem aceitos e ignorados.
 */
export function channelAcceptanceDeadlineMs(
  input: {
    createdAt: string;
    /**
     * Relogio do PARCEIRO: quando presente, vence o `createdAt` local — o
     * parceiro conta os 8 min de quando o cliente fechou o pedido, e o nosso
     * `createdAt` nasce ate 30 s depois, no polling.
     */
    partnerCreatedAt?: string | null;
  },
  slaSeconds = CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
): number | null {
  const base = Date.parse(channelReceivedAt(input));
  if (!Number.isFinite(base)) return null;
  return base + slaSeconds * 1_000;
}

/**
 * Quando o pedido de canal foi RECEBIDO: o relogio do parceiro quando ele
 * existe, senao o local. E o que o card e o painel mostram como "recebido
 * as", e o que o SLA do imediato conta.
 */
export function channelReceivedAt(input: {
  createdAt: string;
  partnerCreatedAt?: string | null;
}): string {
  const partner = input.partnerCreatedAt;
  return partner && Number.isFinite(Date.parse(partner))
    ? partner
    : input.createdAt;
}

export type ChannelAcceptanceSla = {
  /** 'ok' = folga; 'warning' = vencendo (< 2 min); 'overdue' = vencido. */
  state: "ok" | "warning" | "overdue";
  /** mm:ss que faltam (ou que ja passaram, quando vencido). */
  clock: string;
};

/** Cronometro do SLA de aceite: mm:ss (ou Hh MMmin quando falta mais de 1h). */
export function describeChannelAcceptanceSla(
  deadlineMs: number,
  nowMs: number,
): ChannelAcceptanceSla {
  const delta = deadlineMs - nowMs;
  const abs = Math.abs(delta);
  const totalSeconds = Math.floor(abs / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const clock =
    hours > 0
      ? `${hours}h ${String(minutes).padStart(2, "0")}min`
      : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  if (delta <= 0) return { state: "overdue", clock };
  if (delta <= CHANNEL_ORDER_ACCEPTANCE_WARNING_MS) {
    return { state: "warning", clock };
  }
  return { state: "ok", clock };
}

/**
 * Leitura da nota operacional do pedido de canal (`Order.fulfillmentNote`).
 *
 * Gemea do leitor do backend (documents/channel-fulfillment-note-reader):
 * a nota e montada pelo sync como linhas com prefixo fixo, e `Obs.:` e o UNICO
 * lugar onde as observacoes da entrega sobrevivem depois da materializacao.
 * A observacao pode ter varias linhas — continua ate o proximo prefixo
 * conhecido, nunca corta no primeiro `\n`. O que nao e observacao volta em
 * `rest`, na ordem, para a tela nao esconder nada da nota.
 */
const NOTE_OBSERVATION_PREFIX = /^Obs\.?:\s*/i;
const NOTE_ORDER_OBSERVATION_PREFIX = /^Obs\.? do pedido:\s*/i;
const NOTE_KNOWN_PREFIXES = [
  /^Entrega:/i,
  NOTE_OBSERVATION_PREFIX,
  NOTE_ORDER_OBSERVATION_PREFIX,
  /^Taxas adicionais do parceiro:/i,
  /^Logistica do parceiro/i,
  /^Taxa de entrega:/i,
  /^Pago no aplicativo/i,
  /^A receber na entrega:/i,
  /^Divergencia de /i,
  /^Ref\.?:/i,
];

export function readChannelFulfillmentNote(
  note: string | null | undefined,
): {
  deliveryObservations: string | null;
  /** Observacao do PEDIDO (`Obs. do pedido:`, extraInfo) — para a loja. */
  orderObservations: string | null;
  rest: string | null;
} {
  if (typeof note !== "string" || !note.trim()) {
    return { deliveryObservations: null, orderObservations: null, rest: null };
  }
  const observation: string[] = [];
  const orderObservation: string[] = [];
  const rest: string[] = [];
  // Qual observacao multilinha esta aberta (cada uma no seu balde).
  let open: string[] | null = null;
  for (const raw of note.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const startsKnown = NOTE_KNOWN_PREFIXES.some((prefix) =>
      prefix.test(line),
    );
    if (open && !startsKnown) {
      open.push(line);
      continue;
    }
    open = null;
    if (NOTE_ORDER_OBSERVATION_PREFIX.test(line)) {
      orderObservation.push(line.replace(NOTE_ORDER_OBSERVATION_PREFIX, ""));
      open = orderObservation;
      continue;
    }
    if (NOTE_OBSERVATION_PREFIX.test(line)) {
      observation.push(line.replace(NOTE_OBSERVATION_PREFIX, ""));
      open = observation;
      continue;
    }
    if (line.trim()) rest.push(line);
  }
  const text = observation.join("\n").trim();
  const orderText = orderObservation.join("\n").trim();
  return {
    deliveryObservations: text || null,
    orderObservations: orderText || null,
    rest: rest.length > 0 ? rest.join("\n") : null,
  };
}

/**
 * The FACTS inside the rest of the channel note (after the observations left).
 *
 * The server writes the note as prefixed lines because address complement,
 * neighbourhood, reference, fees and the amount still to collect have no
 * field of their own (buildChannelFulfillmentNote, integration-sync). The
 * panel used to print that block raw: five lines of Portuguese in a cramped
 * grid, repeating the payment section. Here each known prefix becomes a fact
 * the panel can place where the operator looks for it (address in the
 * delivery card, fees and "do not collect" in the payment card).
 *
 * Nothing is hidden: a line this reader does not recognise goes to
 * `unknown`, in order, and the panel still prints it. Money values stay as
 * the server formatted them (already regionalised), never re-parsed.
 */
export type ChannelNoteFacts = {
  /** `Entrega: <line> (<complement . neighbourhood>)`. */
  address: { line: string; detail: string | null } | null;
  /** `Ref.: <reference>`: what the courier reads at the door. */
  reference: string | null;
  /** `Logistica do parceiro ...`: the partner's courier delivers. */
  partnerLogistics: boolean;
  /** `Taxa de entrega: <money>`. */
  deliveryFee: string | null;
  /** `Taxas adicionais do parceiro: <money>`. */
  partnerFees: string | null;
  /** `Pago no aplicativo ...`: nothing to collect at the door. */
  prepaid: boolean;
  /** `A receber na entrega: <money>`. */
  collect: string | null;
  /** `Divergencia de <money> entre ...`. */
  divergence: string | null;
  /** Lines with no known prefix, kept in order so the panel shows them. */
  unknown: string[];
};

const NOTE_FACT_ADDRESS = /^Entrega:\s*(.*)$/i;
const NOTE_FACT_ADDRESS_DETAIL = /^(.*\S)\s+\(([^()]*)\)$/;
const NOTE_FACT_REFERENCE = /^Ref\.?:\s*(.*)$/i;
const NOTE_FACT_PARTNER_LOGISTICS = /^Logistica do parceiro/i;
const NOTE_FACT_DELIVERY_FEE = /^Taxa de entrega:\s*(.*)$/i;
const NOTE_FACT_PARTNER_FEES = /^Taxas adicionais do parceiro:\s*(.*)$/i;
const NOTE_FACT_PREPAID = /^Pago no aplicativo/i;
const NOTE_FACT_COLLECT = /^A receber na entrega:\s*(.*)$/i;
const NOTE_FACT_DIVERGENCE = /^Divergencia de\s+(.+?)\s+entre\b/i;

export function readChannelNoteFacts(
  rest: string | null | undefined,
): ChannelNoteFacts {
  const facts: ChannelNoteFacts = {
    address: null,
    reference: null,
    partnerLogistics: false,
    deliveryFee: null,
    partnerFees: null,
    prepaid: false,
    collect: null,
    divergence: null,
    unknown: [],
  };
  if (typeof rest !== "string" || !rest.trim()) return facts;

  /**
   * A value-bearing prefix counts only once and only with a value: a second
   * `Entrega:` line, or `Taxa de entrega:` with nothing after it, is not a
   * fact this reader can place, so it goes to `unknown` instead of vanishing.
   */
  const take = (
    line: string,
    pattern: RegExp,
    current: string | null,
  ): string | null => {
    const value = line.match(pattern)?.[1]?.trim() ?? "";
    if (current !== null || !value) {
      facts.unknown.push(line);
      return current;
    }
    return value;
  };

  for (const raw of rest.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (NOTE_FACT_ADDRESS.test(line)) {
      const value = line.match(NOTE_FACT_ADDRESS)?.[1]?.trim() ?? "";
      if (facts.address !== null || !value) {
        facts.unknown.push(line);
        continue;
      }
      const split = value.match(NOTE_FACT_ADDRESS_DETAIL);
      const detail = split?.[2]?.trim() ?? "";
      facts.address =
        split && detail
          ? { line: split[1].trim(), detail }
          : { line: value, detail: null };
      continue;
    }
    if (NOTE_FACT_REFERENCE.test(line)) {
      facts.reference = take(line, NOTE_FACT_REFERENCE, facts.reference);
      continue;
    }
    if (NOTE_FACT_PARTNER_LOGISTICS.test(line)) {
      facts.partnerLogistics = true;
      continue;
    }
    if (NOTE_FACT_PARTNER_FEES.test(line)) {
      facts.partnerFees = take(line, NOTE_FACT_PARTNER_FEES, facts.partnerFees);
      continue;
    }
    if (NOTE_FACT_DELIVERY_FEE.test(line)) {
      facts.deliveryFee = take(line, NOTE_FACT_DELIVERY_FEE, facts.deliveryFee);
      continue;
    }
    if (NOTE_FACT_PREPAID.test(line)) {
      facts.prepaid = true;
      continue;
    }
    if (NOTE_FACT_COLLECT.test(line)) {
      facts.collect = take(line, NOTE_FACT_COLLECT, facts.collect);
      continue;
    }
    if (NOTE_FACT_DIVERGENCE.test(line)) {
      facts.divergence = take(line, NOTE_FACT_DIVERGENCE, facts.divergence);
      continue;
    }
    facts.unknown.push(line);
  }
  return facts;
}

/**
 * The PARTNER cancel reason without the machine parenthesis.
 *
 * When the partner cancels, the server composes `order.cancelReason` as
 * `Cancelado no canal pelo parceiro (origem: X, codigo Y, ocorrencia: Z): <free
 * text>` (describePartnerCancellation, channel-order-materializer). The order
 * history interpolated it whole, so raw codes such as
 * ORDER_CANCELLED_BY_CONSUMER reached the operator. This keeps only the free
 * text the partner wrote; the translated label comes from the caller.
 *
 * `partner: false` means the reason was not written by that composer and must
 * be shown as it is.
 */
const PARTNER_CANCEL_HEAD = /^Cancelado no canal pelo parceiro(?:\s*\([^)]*\))?\s*/;

export function readPartnerCancelReason(value: string | null | undefined): {
  partner: boolean;
  reason: string | null;
} {
  if (typeof value !== "string") return { partner: false, reason: null };
  const head = value.match(PARTNER_CANCEL_HEAD);
  if (!head) return { partner: false, reason: value.trim() || null };
  const tail = value.slice(head[0].length);
  if (!tail.startsWith(":")) return { partner: true, reason: null };
  return { partner: true, reason: tail.slice(1).trim() || null };
}
