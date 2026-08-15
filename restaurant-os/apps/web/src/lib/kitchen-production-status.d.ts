/** Status de ticket que ainda prendem a mesa (espelha o servidor). */
export const ACTIVE_PRODUCTION_TICKET_STATUSES: readonly string[];

/** Status de pedido que ainda prendem a mesa (espelha o servidor). */
export const ACTIVE_PRODUCTION_ORDER_STATUSES: readonly string[];

export function isActiveProductionTicket(status: string): boolean;

export function isActiveProductionOrder(status: string): boolean;
