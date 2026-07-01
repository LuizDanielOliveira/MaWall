/**
 * Catálogo tipado dos eventos do agregado TableSession (A3). Os 3 eventos de
 * status (opened/closed/cancelled) já eram emitidos pelo service — A3 só
 * adiciona a projeção. transfer/setCustomer ainda NÃO são eventados (gap
 * conhecido: a projeção reflete a mesa/cliente do momento da abertura).
 */
export const TABLE_SESSION_AGGREGATE_TYPE = 'TableSession';

export const TableSessionEventType = {
  Opened: 'table_session.opened',
  Closed: 'table_session.closed',
  Cancelled: 'table_session.cancelled',
} as const;

export type TableSessionEventType =
  (typeof TableSessionEventType)[keyof typeof TableSessionEventType];

export interface TableSessionOpenedPayload {
  tableSessionId: string;
  tableId: string;
  tableCode?: string | null;
  partySize?: number | null;
  customerId?: string | null;
  waiterId?: string | null;
}
