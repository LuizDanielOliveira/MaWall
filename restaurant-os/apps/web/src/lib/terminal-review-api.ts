import { apiFetch } from "./api";

/** Server-owned state; a human verdict alone never proves settlement. */
export type TerminalReviewView = {
  chargeId: string;
  protocol: "orders";
  phase: string;
  revision: string;
  amountCents: number;
  billId: string | null;
  billSplitId: string | null;
  settled: boolean;
  connection: "live" | "stale";
  device: { label: string; publicId: string; virtual: boolean } | null;
};
export type TerminalReviewVerdict =
  "approved_on_device" | "not_approved_on_device";
export const terminalReviewApi = {
  read(token: string, id: string, signal?: AbortSignal) {
    return apiFetch<TerminalReviewView>(
      `/payments/charges/${encodeURIComponent(id)}/terminal`,
      { token, signal },
    );
  },
  review(
    token: string,
    id: string,
    verdict: TerminalReviewVerdict,
    idempotencyKey: string,
    signal?: AbortSignal,
  ) {
    return apiFetch<TerminalReviewView>(
      `/payments/charges/${encodeURIComponent(id)}/terminal/review`,
      { token, method: "POST", body: { verdict }, idempotencyKey, signal },
    );
  },
  adopt(
    token: string,
    id: string,
    idempotencyKey: string,
    signal?: AbortSignal,
    orderId?: string,
  ) {
    return apiFetch<TerminalReviewView>(
      `/payments/charges/${encodeURIComponent(id)}/terminal/late-payment/adopt`,
      {
        token,
        method: "POST",
        body: orderId ? { orderId } : undefined,
        idempotencyKey,
        signal,
      },
    );
  },
  refund(
    token: string,
    id: string,
    reason: string,
    idempotencyKey: string,
    signal?: AbortSignal,
    orderId?: string,
  ) {
    return apiFetch<{ chargeId: string; refundIntentId: string; queued: true }>(
      `/payments/charges/${encodeURIComponent(id)}/terminal/late-payment/refund`,
      {
        token,
        method: "POST",
        body: { reason, ...(orderId ? { orderId } : {}) },
        idempotencyKey,
        signal,
      },
    );
  },
};
