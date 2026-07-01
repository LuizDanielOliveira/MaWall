/**
 * Catálogo tipado dos eventos do agregado CashRegister (A4). opened/closed já
 * eram emitidos; reopened foi adicionado para a projeção refletir a reabertura.
 * (Movimentos usam aggregateType 'CashMovement' — fora desta projeção.)
 */
export const CASH_REGISTER_AGGREGATE_TYPE = 'CashRegister';

export const CashRegisterEventType = {
  Opened: 'cash_register.opened',
  Closed: 'cash_register.closed',
  Reopened: 'cash_register.reopened',
} as const;

export type CashRegisterEventType =
  (typeof CashRegisterEventType)[keyof typeof CashRegisterEventType];

export interface CashRegisterOpenedPayload {
  cashRegisterId: string;
  shiftId?: string | null;
  openingAmountCents: number;
}

export interface CashRegisterClosedPayload {
  cashRegisterId: string;
  expectedCashCents: number;
  countedCashCents: number;
  differenceCents: number;
}
