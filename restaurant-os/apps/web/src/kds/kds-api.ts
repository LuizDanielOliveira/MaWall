import { api, type KitchenTicket, type ProductionTicketQuery } from "../lib/api";
import type { KdsKind } from "./kds-model";

/**
 * Adaptador de fila do KDS. Cozinha e Bar têm endpoints espelhados
 * (/kitchen/tickets e /bar/tickets, mesmas transições start/ready/deliver e
 * bump por item); este mapa é o ÚNICO lugar que conhece essa diferença.
 */
export type KdsQueueApi = {
  tickets: (token: string, query?: ProductionTicketQuery) => Promise<KitchenTicket[]>;
  start: (token: string, ticketId: string) => Promise<KitchenTicket>;
  ready: (token: string, ticketId: string) => Promise<KitchenTicket>;
  deliver: (token: string, ticketId: string) => Promise<KitchenTicket>;
  itemReady: (
    token: string,
    ticketId: string,
    orderItemId: string,
  ) => Promise<KitchenTicket>;
};

const KITCHEN_QUEUE: KdsQueueApi = {
  tickets: (token, query) => api.kitchenTickets(token, query),
  start: (token, ticketId) => api.startKitchenTicket(token, ticketId),
  ready: (token, ticketId) => api.markKitchenTicketReady(token, ticketId),
  deliver: (token, ticketId) => api.deliverKitchenTicket(token, ticketId),
  itemReady: (token, ticketId, orderItemId) =>
    api.markKitchenItemReady(token, ticketId, orderItemId),
};

const BAR_QUEUE: KdsQueueApi = {
  tickets: (token, query) => api.barTickets(token, query),
  start: (token, ticketId) => api.startBarTicket(token, ticketId),
  ready: (token, ticketId) => api.markBarTicketReady(token, ticketId),
  deliver: (token, ticketId) => api.deliverBarTicket(token, ticketId),
  itemReady: (token, ticketId, orderItemId) =>
    api.markBarItemReady(token, ticketId, orderItemId),
};

export function kdsQueueApi(kind: KdsKind): KdsQueueApi {
  return kind === "bar" ? BAR_QUEUE : KITCHEN_QUEUE;
}

/** Prefixo do React Query — invalidação realtime cobre ["kitchen"]/["bar"]. */
export function kdsQueueKey(kind: KdsKind): "kitchen" | "bar" {
  return kind === "bar" ? "bar" : "kitchen";
}

/** Permissões espelhadas (kitchen.* / bar.*). */
export function kdsQueuePermissions(kind: KdsKind, granted: string[]) {
  const prefix = kind === "bar" ? "bar" : "kitchen";
  return {
    canView: granted.includes(`${prefix}.queue.view`),
    canStart: granted.includes(`${prefix}.item.start`),
    canReady: granted.includes(`${prefix}.item.ready`),
    canDeliver: granted.includes(`${prefix}.item.ready`),
    // NAO tem prefixo de fila: avisar o canal que o pedido esta pronto
    // (readyToPickup) e a MESMA acao vindo da cozinha ou do bar, e o backend
    // exige `order.notify_ready` — permissao propria, porque
    // `order.send_to_kitchen` tambem ACEITA pedido de canal.
    canSignalReady: granted.includes("order.notify_ready"),
  };
}
