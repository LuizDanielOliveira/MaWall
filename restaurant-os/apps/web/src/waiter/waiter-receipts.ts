import type { Bill } from "../lib/api";
import { billPaymentTargets } from "../components/billing/payment-balances";

/** Missing receipt data is unknown, never permission to collect again. */
export function waiterReceiptBalance(
  bill:
    | (Pick<Bill, "totalCents" | "paidCents"> & {
        receiptDeclarations?: Array<{ status: string; amountCents: number }>;
      })
    | null
    | undefined,
) {
  const known = Array.isArray(bill?.receiptDeclarations);
  const remaining = Math.max(
    0,
    (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0),
  );
  const pending = (bill?.receiptDeclarations ?? [])
    .filter((receipt) => receipt.status === "PENDING_REVIEW")
    .reduce((sum, receipt) => sum + receipt.amountCents, 0);
  return { known, pending, available: Math.max(0, remaining - pending) };
}

export function waiterReceiptTargets(bill: Bill) {
  return billPaymentTargets(bill)
    .map((target) => ({
      ...target,
      amountCents: Math.max(
        0,
        target.amountCents -
          (bill.receiptDeclarations ?? [])
            .filter(
              (receipt) =>
                receipt.status === "PENDING_REVIEW" &&
                (receipt.billSplitId ?? undefined) === target.billSplitId,
            )
            .reduce((sum, receipt) => sum + receipt.amountCents, 0),
      ),
    }))
    .filter((target) => target.amountCents > 0);
}
