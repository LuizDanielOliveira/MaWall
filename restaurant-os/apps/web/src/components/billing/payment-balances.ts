import type { Bill, BillSplit } from '../../lib/api';

/** PENDING records debt; it never represents money received. */
export function splitPaidCents(split: BillSplit): number {
  return (split.payments ?? []).reduce((total, payment) => total + (
    payment.method === 'PENDING' ? 0 : Math.max(0, payment.amountCents -
      (payment.reversals ?? []).reduce((sum, reversal) => sum + reversal.amountCents, 0))
  ), 0);
}

export function splitRemainingCents(split: BillSplit): number {
  return Math.max(0, split.totalCents - splitPaidCents(split));
}

export type BillPaymentTarget = { billSplitId?: string; name?: string | null; amountCents: number };

export function billPaymentTargets(bill: Bill): BillPaymentTarget[] {
  const remaining = Math.max(0, bill.totalCents - bill.paidCents);
  const splits = bill.splits ?? [];
  const targets: BillPaymentTarget[] = splits
    .filter((split) => splitRemainingCents(split) > 0)
    .map((split) => ({
      billSplitId: split.id,
      name: split.name,
      amountCents: Math.min(remaining, splitRemainingCents(split)),
    }));
  const unallocated = Math.max(0, remaining - splits.reduce(
    (total, split) => total + splitRemainingCents(split), 0,
  ));
  if (unallocated > 0) targets.push({ amountCents: unallocated });
  return targets.filter((target) => target.amountCents > 0);
}
