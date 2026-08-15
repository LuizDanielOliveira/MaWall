/** Sessao/conta ja ancoradas na tela de recebimento. */
export interface CheckoutAnchor {
  sessionId: string | null;
  billId: string | null;
}

/** O alvo de cobranca lido nesta renderizacao. */
export interface CheckoutAnchorTarget {
  sessionId: string | null | undefined;
  billId: string | null | undefined;
  remainingCents: number;
}

/** O que a tela deve fazer diante do alvo atual. */
export interface CheckoutAnchorDecision {
  changed: boolean;
  anchor: CheckoutAnchor;
  resetSession: boolean;
  seedCents: number | null;
  clearAmount: boolean;
}

export const EMPTY_CHECKOUT_ANCHOR: CheckoutAnchor;

export function nextCheckoutAnchor(
  anchor: CheckoutAnchor,
  target: CheckoutAnchorTarget,
): CheckoutAnchorDecision;
