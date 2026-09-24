import { PaymentMethod, type Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';

const REFUND_DETAIL_LIMIT = 100;

export function summarizePaymentReceipts(
  records: ReadonlyArray<{
    method: PaymentMethod;
    amountCents: number;
    reversals: ReadonlyArray<{ amountCents: number }>;
  }>,
) {
  const payments = Object.fromEntries(
    Object.values(PaymentMethod).map((method) => {
      const matching = records.filter((row) => row.method === method);
      const grossCents = matching.reduce(
        (sum, row) => sum + row.amountCents,
        0,
      );
      const reversedCents = matching.reduce(
        (sum, row) =>
          sum +
          row.reversals.reduce(
            (subtotal, reversal) => subtotal + reversal.amountCents,
            0,
          ),
        0,
      );
      return [
        method,
        {
          count: matching.length,
          grossCents,
          reversedCents,
          reversedCount: matching.reduce(
            (sum, row) => sum + row.reversals.length,
            0,
          ),
          amountCents: grossCents - reversedCents,
        },
      ];
    }),
  ) as Record<
    PaymentMethod,
    {
      count: number;
      grossCents: number;
      reversedCents: number;
      reversedCount: number;
      amountCents: number;
    }
  >;
  const settled = Object.entries(payments)
    .filter(([method]) => method !== PaymentMethod.PENDING)
    .map(([, values]) => values);
  return {
    payments,
    receivedPaymentsCents: settled.reduce(
      (sum, row) => sum + row.grossCents,
      0,
    ),
    reversedPaymentsCents: settled.reduce(
      (sum, row) => sum + row.reversedCents,
      0,
    ),
    reversedPaymentsCount: settled.reduce(
      (sum, row) => sum + row.reversedCount,
      0,
    ),
    netPaymentsCents: settled.reduce((sum, row) => sum + row.amountCents, 0),
  };
}

/** Read the immutable compensation ledger, never a requested/pending refund. */
export async function readPaymentReversals(
  prisma: Pick<PrismaService, 'paymentReversal'>,
  scope: { tenantId: string; branchId: string },
  createdAt: Prisma.DateTimeFilter,
  originalCashRegisterId?: string,
) {
  const rows = await prisma.paymentReversal.findMany({
    where: { tenantId: scope.tenantId, branchId: scope.branchId, createdAt },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      billId: true,
      paymentId: true,
      kind: true,
      amountCents: true,
      reason: true,
      createdAt: true,
      payment: {
        select: {
          method: true,
          cashRegisterId: true,
          reviewedOutsideCashAt: true,
          ignoredAt: true,
          walletEntry: { select: { id: true } },
        },
      },
    },
  });
  const byMethod = new Map<PaymentMethod, number>();
  let totalCents = 0;
  let cashCents = 0;
  let cashFromOtherRegistersCents = 0;
  let inCashRegisterCents = 0;
  let reviewedOutsideCents = 0;
  let inWalletCents = 0;
  let pendingOutsideCents = 0;
  for (const row of rows) {
    const payment = row.payment;
    totalCents += row.amountCents;
    byMethod.set(
      payment.method,
      (byMethod.get(payment.method) ?? 0) + row.amountCents,
    );
    if (payment.method === PaymentMethod.CASH) {
      cashCents += row.amountCents;
      if (
        originalCashRegisterId &&
        payment.cashRegisterId !== originalCashRegisterId
      ) {
        cashFromOtherRegistersCents += row.amountCents;
      }
    }
    // Preserve the mutually exclusive payment destination order.
    if (payment.cashRegisterId !== null) inCashRegisterCents += row.amountCents;
    else if (
      payment.reviewedOutsideCashAt !== null ||
      payment.ignoredAt !== null
    )
      reviewedOutsideCents += row.amountCents;
    else if (payment.walletEntry !== null) inWalletCents += row.amountCents;
    else pendingOutsideCents += row.amountCents;
  }
  return {
    count: rows.length,
    totalCents,
    byMethod,
    inCashRegisterCents,
    reviewedOutsideCents,
    inWalletCents,
    pendingOutsideCents,
    detail: {
      basis: 'REVERSAL_DATE' as const,
      count: rows.length,
      totalCents,
      cashCents,
      electronicCents: totalCents - cashCents,
      // A source payment is not proof of which physical drawer paid a later
      // refund. Surface this amount for review; do not create a movement.
      cashFromOtherRegistersCents,
      items: rows.slice(0, REFUND_DETAIL_LIMIT).map((row) => ({
        id: row.id,
        billId: row.billId,
        paymentId: row.paymentId,
        kind: row.kind,
        amountCents: row.amountCents,
        reason: row.reason,
        createdAt: row.createdAt,
        method: row.payment.method,
        originalCashRegisterId: row.payment.cashRegisterId,
      })),
      truncated: rows.length > REFUND_DETAIL_LIMIT,
    },
  };
}
