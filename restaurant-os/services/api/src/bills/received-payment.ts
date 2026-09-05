/** A pending record is a promise to pay, never a receipt. */
export type ReceivedPayment = {
  method: string;
  amountCents: number;
  reversals?: ReadonlyArray<{ amountCents: number }>;
};

export function netReceivedCents(payment: ReceivedPayment): number {
  if (payment.method === 'PENDING') return 0;
  const reversedCents = (payment.reversals ?? []).reduce(
    (total, reversal) => total + reversal.amountCents,
    0,
  );
  return Math.max(0, payment.amountCents - reversedCents);
}

export function receivedCents(
  payments: ReadonlyArray<ReceivedPayment>,
): number {
  return payments.reduce(
    (total, payment) => total + netReceivedCents(payment),
    0,
  );
}

/** Reconstruct legacy isPaid flags on reads without changing payment history. */
export function withReceivedSplitState<
  T extends {
    splits: Array<{
      totalCents: number;
      isPaid: boolean;
      payments: ReceivedPayment[];
    }>;
  },
>(bill: T): T {
  return {
    ...bill,
    splits: bill.splits.map((split) => ({
      ...split,
      isPaid: receivedCents(split.payments) >= split.totalCents,
    })),
  };
}
