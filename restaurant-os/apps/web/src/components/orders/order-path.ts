import type { ChannelOrderLogistics, Order } from "../../lib/api";
import { channelOrderCancelledByPartner } from "./channel-dispatch-gate";
import { orderReadyAt } from "./order-clock";

/*
 * O CAMINHO DO PEDIDO (Onda 1, 11/11/2026): os passos que o pedido percorre,
 * cada um com a hora em que de fato aconteceu.
 *
 * Tudo sai do que o pedido ja traz. Passo sem hora registrada aparece sem
 * hora: nunca se usa `updatedAt` e nunca se inventa um instante. Hoje nao ha
 * hora de "saiu" nem de "entregue" para a entrega da casa (a corrida nao
 * carrega carimbo), e o iFood so tem as que chegam como evento.
 */

export type OrderPathStepKey =
  | "draft"
  | "received"
  | "accepted"
  | "sent"
  | "ready"
  | "dispatched"
  | "delivered"
  | "pickedUp"
  | "served"
  | "cancelled"
  | "cancelRequested"
  | "cancelRefused"
  | "cancelledHere"
  | "cancelledByPartner";

export type OrderPathStepState = "done" | "now" | "todo";

export type OrderPathStep = {
  key: OrderPathStepKey;
  labelKey: string;
  at: string | null;
  state: OrderPathStepState;
};

/**
 * Chaves LITERAIS: a varredura dos catalogos precisa enxerga-las. As duas
 * ultimas (A3, Onda 3) moram na parte da rota (`parts/*.ordersQueue.ts`),
 * que viaja no chunk de Pedidos, e nao no nucleo.
 */
const STEP_LABEL_KEYS: Record<OrderPathStepKey, string> = {
  draft: "orders.detail.path.draft",
  received: "orders.detail.path.received",
  accepted: "orders.detail.path.accepted",
  sent: "orders.detail.path.sent",
  ready: "orders.detail.path.ready",
  dispatched: "orders.detail.path.dispatched",
  delivered: "orders.detail.path.delivered",
  pickedUp: "orders.detail.path.pickedUp",
  served: "orders.detail.path.served",
  cancelled: "orders.detail.path.cancelled",
  cancelRequested: "orders.detail.path.cancelRequested",
  cancelRefused: "orders.detail.path.cancelRefused",
  cancelledHere: "orders.detailAction.path.cancelledHere",
  cancelledByPartner: "orders.detailAction.path.cancelledByPartner",
};

export type OrderPathInput = {
  order: Pick<
    Order,
    | "origin"
    | "channel"
    | "status"
    | "createdAt"
    | "sentAt"
    | "cancelledAt"
    | "kitchenTickets"
    | "delivery"
    | "channelLink"
  >;
  logistics?: Pick<ChannelOrderLogistics, "timeline" | "cancellation"> | null;
};

const PARTNER_DISPATCHED = new Set(["DSP", "DISPATCHED"]);
const PARTNER_CONCLUDED = new Set(["CON", "CONCLUDED"]);

function eventAt(
  logistics: OrderPathInput["logistics"],
  fullCode: string,
): string | null {
  const events = logistics?.timeline ?? [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].fullCode === fullCode) return events[index].at;
  }
  return null;
}

function latestTicketDeliveredAt(order: OrderPathInput["order"]): string | null {
  let latest: number | null = null;
  let iso: string | null = null;
  for (const ticket of order.kitchenTickets ?? []) {
    if (!ticket.deliveredAt) continue;
    const at = Date.parse(ticket.deliveredAt);
    if (!Number.isFinite(at)) continue;
    if (latest === null || at > latest) {
      latest = at;
      iso = ticket.deliveredAt;
    }
  }
  return iso;
}

/*
 * O CANCELAMENTO QUE O iFOOD AINDA NAO FECHOU (ou recusou), como passo de
 * agora. A3 (Onda 3): quando o pedido nem chegou ao iFood
 * (`NOT_DELIVERED_TO_PARTNER`: a conexao nao envia cancelamento), o fato e
 * "Cancelado so aqui", e nao "Cancelamento pedido" -- ninguem pediu nada la.
 */
function pendingCancelStep(
  state: string,
  order: OrderPathInput["order"],
  logistics: OrderPathInput["logistics"],
): Omit<OrderPathStep, "state"> {
  const cancellation = logistics?.cancellation ?? null;
  if (state === "REFUSED_BY_PARTNER") {
    return step("cancelRefused", eventAt(logistics, "CANCELLATION_REQUEST_FAILED"));
  }
  if (state === "NOT_DELIVERED_TO_PARTNER") {
    return step("cancelledHere", order.cancelledAt ?? cancellation?.requestedAt ?? null);
  }
  return step("cancelRequested", cancellation?.requestedAt ?? null);
}

function step(
  key: OrderPathStepKey,
  at: string | null,
): Omit<OrderPathStep, "state"> {
  return { key, labelKey: STEP_LABEL_KEYS[key], at };
}

function withStates(
  steps: Array<Omit<OrderPathStep, "state">>,
  current: number,
): OrderPathStep[] {
  return steps.map((entry, index) => ({
    ...entry,
    state: index < current ? "done" : index === current ? "now" : "todo",
  }));
}

export function orderPath({ order, logistics = null }: OrderPathInput): OrderPathStep[] {
  const fromPartner = Boolean(order.origin) && order.origin !== "INTERNAL";
  const houseDraft = !fromPartner && order.status === "DRAFT";
  const cancellation = logistics?.cancellation ?? null;
  const external = order.channelLink?.externalStatus ?? null;

  // O primeiro passo: rascunho da casa, ou o pedido recebido.
  const first = houseDraft
    ? step("draft", order.createdAt)
    : step("received", order.createdAt);
  // O segundo: aceito (canal e link) ou enviado (casa). Mesa e balcao da
  // casa vao direto para a cozinha e nao tem esse passo.
  const sentKey: OrderPathStepKey = fromPartner ? "accepted" : "sent";
  const hasSentStep =
    houseDraft ||
    fromPartner ||
    order.channel === "DELIVERY" ||
    order.channel === "TAKEAWAY";

  if (order.status === "CANCELLED") {
    const steps = [first];
    if (order.sentAt && hasSentStep) steps.push(step(sentKey, order.sentAt));
    /*
     * O CANCELLED LOCAL DO iFOOD NAO E FATO ATE O PARCEIRO CONFIRMAR. O
     * servidor poe o pedido em CANCELLED aqui enquanto o cancelamento la esta
     * pedido, recusado ou sem confirmacao (`channel-cancellation-state.ts`):
     * o passo de agora e o pedido ou a recusa, nunca "Cancelado".
     */
    const pendingState =
      cancellation?.state ?? order.channelLink?.cancellation ?? null;
    // A3 (Onda 3): o pedido esta cancelado NO iFood (CAN la), seja porque o
    // iFood cancelou, seja porque a casa pediu e ele confirmou: "Cancelado
    // no iFood". Vence um estado pendente atrasado da lista.
    const byPartner =
      pendingState === "CANCELLED_BY_PARTNER" ||
      channelOrderCancelledByPartner(order);
    if (pendingState !== null && !byPartner) {
      steps.push(pendingCancelStep(pendingState, order, logistics));
      return withStates(steps, steps.length - 1);
    }
    steps.push(
      step(byPartner ? "cancelledByPartner" : "cancelled", order.cancelledAt ?? null),
    );
    return withStates(steps, steps.length - 1);
  }

  // A hora do "Pronto" so quando o pedido INTEIRO ficou pronto: parcialmente
  // pronto (uma praca sim, outra nao), o passo ainda esta por fazer e nao
  // carrega a hora da primeira praca.
  const readyAt =
    order.status === "PARTIALLY_READY" ||
    order.status === "IN_PREPARATION" ||
    order.status === "SENT"
      ? null
      : orderReadyAt(order);
  const steps = [first];
  if (hasSentStep) steps.push(step(sentKey, order.sentAt));
  const readyIndex = steps.length;
  steps.push(step("ready", readyAt));

  let lastKey: OrderPathStepKey;
  let lastAt: string | null;
  let dispatchedIndex = -1;
  if (order.channel === "DELIVERY") {
    dispatchedIndex = steps.length;
    steps.push(step("dispatched", eventAt(logistics, "COLLECTED")));
    lastKey = "delivered";
    lastAt =
      eventAt(logistics, "DELIVERY_DROP_CODE_VALIDATION_SUCCESS") ??
      (fromPartner ? null : latestTicketDeliveredAt(order));
  } else if (order.channel === "TAKEAWAY") {
    lastKey = "pickedUp";
    lastAt = fromPartner ? null : latestTicketDeliveredAt(order);
  } else if (order.channel === "DINE_IN") {
    lastKey = "served";
    lastAt = latestTicketDeliveredAt(order);
  } else {
    lastKey = "delivered";
    lastAt = fromPartner ? null : latestTicketDeliveredAt(order);
  }
  const lastIndex = steps.length;
  steps.push(step(lastKey, lastAt));

  const concluded =
    (external !== null && PARTNER_CONCLUDED.has(external)) ||
    (order.status === "DELIVERED" &&
      !(fromPartner && order.channel === "DELIVERY" && external !== null &&
        PARTNER_DISPATCHED.has(external)));
  const dispatched =
    dispatchedIndex >= 0 &&
    ((external !== null && PARTNER_DISPATCHED.has(external)) ||
      eventAt(logistics, "COLLECTED") !== null ||
      order.delivery?.status === "DISPATCHED" ||
      order.delivery?.status === "DELIVERED");

  let current: number;
  if (concluded) current = lastIndex;
  else if (dispatched) current = dispatchedIndex;
  else if (order.status === "READY") current = readyIndex;
  else if (order.status === "DRAFT") current = 0;
  else current = hasSentStep ? 1 : 0;

  // O cancelamento pedido daqui que o iFood ainda nao fechou, ou recusou:
  // vira o passo de agora, depois do ultimo que aconteceu.
  if (cancellation && cancellation.state !== "CANCELLED_BY_PARTNER") {
    const done = withStates(steps.slice(0, current + 1), current + 1);
    done.push({
      ...pendingCancelStep(cancellation.state, order, logistics),
      state: "now",
    });
    return done;
  }

  return withStates(steps, current);
}
