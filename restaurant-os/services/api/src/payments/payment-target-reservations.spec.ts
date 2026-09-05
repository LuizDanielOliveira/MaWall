import { ConflictException } from '@nestjs/common';
import { PaymentChargeStatus, Prisma } from '@prisma/client';
import {
  assertPaymentReservationCapacity,
  reservedPaymentCentsWithin,
} from './payment-target-reservations';

describe('payment reservations outside the ledger', () => {
  it('does not reserve a settled receipt again when its provider opens a dispute', async () => {
    const tx = {
      paymentCharge: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'settled-dispute',
            billSplitId: 'paid-part',
            amountCents: 2000,
            status: PaymentChargeStatus.DISPUTED,
            settledAt: new Date(),
          },
        ]),
      },
    } as unknown as Prisma.TransactionClient;
    const reservedCents = await reservedPaymentCentsWithin(tx, {
      tenantId: 'tenant',
      branchId: 'branch',
      billId: 'bill',
    });
    expect(reservedCents).toBe(0);
    expect(() =>
      assertPaymentReservationCapacity({
        remainingCents: 2000,
        receivingCents: 2000,
        reservedCents,
      }),
    ).not.toThrow();
  });

  it.each([
    PaymentChargeStatus.PENDING,
    PaymentChargeStatus.PAID,
    PaymentChargeStatus.DISPUTED,
  ])('keeps an unledgered %s charge reserved', async (status) => {
    const tx = {
      paymentCharge: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'unsettled',
            billSplitId: 'other-part',
            amountCents: 2000,
            status,
            settledAt: null,
          },
        ]),
      },
    } as unknown as Prisma.TransactionClient;
    const reservedCents = await reservedPaymentCentsWithin(tx, {
      tenantId: 'tenant',
      branchId: 'branch',
      billId: 'bill',
    });
    expect(reservedCents).toBe(2000);
    expect(() =>
      assertPaymentReservationCapacity({
        remainingCents: 2000,
        receivingCents: 1,
        reservedCents,
      }),
    ).toThrow(ConflictException);
  });
});
