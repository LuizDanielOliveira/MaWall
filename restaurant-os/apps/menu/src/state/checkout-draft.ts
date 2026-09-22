import type { PaymentIntent } from '../api';

/** One purchase, in memory only. Never put card fields, tokens or consent here. */
export type CheckoutDraft = {
  note: string;
  intent: PaymentIntent | null;
  needsChange: boolean | null;
  tendered: string;
  scheduleMode: 'now' | 'later';
  scheduleAt: string;
  couponDraft: string;
  contactConfirmed: boolean;
};

export function createCheckoutDraft(): CheckoutDraft {
  return {
    note: '',
    intent: 'CASH_ON_DELIVERY',
    needsChange: null,
    tendered: '',
    scheduleMode: 'now',
    scheduleAt: '',
    couponDraft: '',
    contactConfirmed: false,
  };
}
