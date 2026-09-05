import { ConflictException } from '@nestjs/common';
import { PaymentChargeStatus, Prisma } from '@prisma/client';

export const LIVE_PAYMENT_CHARGE_STATUSES: PaymentChargeStatus[] = [
  PaymentChargeStatus.PENDING,
  PaymentChargeStatus.PAID,
  PaymentChargeStatus.DISPUTED,
];

/** Caller holds Bill FOR UPDATE; amounts still payable outside the ledger reserve balance. */
export async function reservedPaymentCentsWithin(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    branchId: string;
    billId: string;
    excludeTarget?: { billSplitId: string | null };
    excludeChargeId?: string;
  },
): Promise<number> {
  const charges = await tx.paymentCharge.findMany({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      billId: input.billId,
      status: { in: LIVE_PAYMENT_CHARGE_STATUSES },
    },
    select: {
      id: true,
      billSplitId: true,
      amountCents: true,
      status: true,
      settledAt: true,
    },
  });
  return charges.reduce((total, charge) => {
    // Mediation preserves an existing ledger receipt. Its amount is already
    // deducted from the bill balance and must not reserve it a second time.
    // A dispute before settlement still reserves the captured provider money.
    if (charge.status === PaymentChargeStatus.DISPUTED && charge.settledAt) {
      return total;
    }
    if (charge.id === input.excludeChargeId) return total;
    if (
      input.excludeTarget &&
      charge.billSplitId === input.excludeTarget.billSplitId
    ) {
      return total;
    }
    return total + charge.amountCents;
  }, 0);
}

export function assertPaymentReservationCapacity(input: {
  remainingCents: number;
  reservedCents: number;
  receivingCents: number;
}): void {
  if (input.receivingCents + input.reservedCents > input.remainingCents) {
    throw new ConflictException({
      code: 'PAYMENT_TARGET_OVERLAP',
      message:
        'Existe uma cobranca online reservando este saldo. Concilie ou cancele a cobranca antes de receber em outro alvo.',
    });
  }
}
