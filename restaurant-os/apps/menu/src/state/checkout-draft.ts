import type { Fulfillment, PaymentIntent } from "../api";

/** One purchase, in memory only. Never put card fields, tokens or consent here. */
export type CheckoutDraft = {
  note: string;
  intent: PaymentIntent | null;
  /** Choice for the physical terminal; no online card data. */
  terminalCardKind: "CREDIT" | "DEBIT";
  needsChange: boolean | null;
  tendered: string;
  cashChangeContext: {
    fulfillment: Fulfillment;
    maxChangeCents: number;
  } | null;
  scheduleMode: "now" | "later";
  scheduleAt: string;
  couponDraft: string;
  contactConfirmed: boolean;
  /** Visual progress only; never persisted with the payment transaction. */
  stepIndex: 0 | 1 | 2;
};

export function createCheckoutDraft(): CheckoutDraft {
  return {
    note: "",
    intent: "CASH_ON_DELIVERY",
    terminalCardKind: "CREDIT",
    needsChange: null,
    tendered: "",
    cashChangeContext: null,
    scheduleMode: "now",
    scheduleAt: "",
    couponDraft: "",
    contactConfirmed: false,
    stepIndex: 0,
  };
}
