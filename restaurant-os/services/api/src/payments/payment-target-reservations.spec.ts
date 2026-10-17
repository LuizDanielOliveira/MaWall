import { ConflictException } from '@nestjs/common';
import { PaymentChargeStatus, Prisma } from '@prisma/client';
import {
  assertPaymentReservationCapacity,
  pendingReceiptCentsWithin,
  reservedPaymentCentsWithin,
} from './payment-target-reservations';

describe('payment reservations outside the ledger', () => {
  it('does not reserve a settled receipt again when its provider opens a dispute', async () => {
    const tx = {
      billReceiptDeclaration: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: null } }),
      },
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
      billReceiptDeclaration: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: 0 } }),
      },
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

  it('reserves a pending receipt even when a provider charge on the same target is excluded', async () => {
    const aggregate = jest
      .fn()
      .mockResolvedValue({ _sum: { amountCents: 4000 } });
    const tx = {
      billReceiptDeclaration: { aggregate },
      paymentCharge: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'same-target-charge',
            billSplitId: 'part-a',
            amountCents: 5000,
            status: PaymentChargeStatus.PENDING,
            settledAt: null,
          },
          {
            id: 'other-target-charge',
            billSplitId: 'part-b',
            amountCents: 2000,
            status: PaymentChargeStatus.PENDING,
            settledAt: null,
          },
        ]),
      },
    } as unknown as Prisma.TransactionClient;

    const reservedCents = await reservedPaymentCentsWithin(tx, {
      tenantId: 'tenant',
      branchId: 'branch',
      billId: 'bill',
      excludeTarget: { billSplitId: 'part-a' },
    });

    expect(reservedCents).toBe(6000);
    expect(aggregate).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        billId: 'bill',
        status: 'PENDING_REVIEW',
      },
      _sum: { amountCents: true },
    });
    expect(() =>
      assertPaymentReservationCapacity({
        remainingCents: 10000,
        receivingCents: 5000,
        reservedCents,
      }),
    ).toThrow(ConflictException);
  });

  it('excludes only the receipt being confirmed and keeps sibling declarations reserved', async () => {
    const aggregate = jest
      .fn()
      .mockResolvedValue({ _sum: { amountCents: 2000 } });
    const tx = {
      billReceiptDeclaration: { aggregate },
      paymentCharge: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as Prisma.TransactionClient;
    const reservedCents = await reservedPaymentCentsWithin(tx, {
      tenantId: 'tenant',
      branchId: 'branch',
      billId: 'bill',
      excludeDeclarationId: 'confirming-receipt',
    });
    expect(reservedCents).toBe(2000);
    expect(aggregate).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        billId: 'bill',
        status: 'PENDING_REVIEW',
        id: { not: 'confirming-receipt' },
      },
      _sum: { amountCents: true },
    });
    expect(() =>
      assertPaymentReservationCapacity({
        remainingCents: 5000,
        receivingCents: 3000,
        reservedCents,
      }),
    ).not.toThrow();
  });

  it.each(['part-a', null])(
    'keeps target capacity separate for %s',
    async (billSplitId) => {
      const aggregate = jest
        .fn()
        .mockResolvedValue({ _sum: { amountCents: 4000 } });
      const tx = {
        billReceiptDeclaration: { aggregate },
      } as unknown as Prisma.TransactionClient;
      const reservedCents = await pendingReceiptCentsWithin(tx, {
        tenantId: 'tenant',
        branchId: 'branch',
        billId: 'bill',
        billSplitId,
        excludeDeclarationId: 'confirmed-now',
      });
      expect(aggregate).toHaveBeenCalledWith({
        where: {
          tenantId: 'tenant',
          branchId: 'branch',
          billId: 'bill',
          billSplitId,
          status: 'PENDING_REVIEW',
          id: { not: 'confirmed-now' },
        },
        _sum: { amountCents: true },
      });
      // The global bill has room, but this target has only 1000 available.
      expect(() =>
        assertPaymentReservationCapacity({
          remainingCents: 5000,
          receivingCents: 5000,
          reservedCents,
        }),
      ).toThrow(ConflictException);
    },
  );
});
