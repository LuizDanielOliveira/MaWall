import { CashRegisterStatus, PaymentMethod } from '@prisma/client';
import { CashRegistersService } from '../cash-registers/cash-registers.service';
import { DocumentsService } from '../documents/documents.service';
import type { PrismaService } from '../database/prisma.service';
import { ReportsService } from './reports.service';

const user = {
  sub: 'owner',
  tenantId: 'tenant',
  branchId: 'branch',
  email: 'owner@example.test',
};
const start = new Date('2026-09-23T03:00:00Z');
const end = new Date('2026-09-24T03:00:00Z');

function reversal(
  id: string,
  amountCents: number,
  method = PaymentMethod.CARD_ONLINE,
) {
  return {
    id,
    billId: 'bill-old',
    paymentId: 'payment-old',
    kind: 'REFUND',
    amountCents,
    reason: 'Devolução confirmada',
    createdAt: new Date('2026-09-23T14:00:00Z'),
    payment: {
      method,
      cashRegisterId: null,
      reviewedOutsideCashAt: null,
      ignoredAt: null,
      walletEntry: null,
    },
  };
}

function setup(
  reversals = [reversal('refund-1', 2000)],
  paymentReversalAt = new Date('2026-09-23T14:00:00Z'),
) {
  const prisma = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'branch',
        tenantId: 'tenant',
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
    paymentReversal: { findMany: jest.fn().mockResolvedValue(reversals) },
    cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    externalPaymentRecord: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'cash-payment',
          method: PaymentMethod.CASH,
          amountCents: 10000,
          reversals: [{ amountCents: 1500, createdAt: paymentReversalAt }],
        },
        {
          id: 'card-payment',
          method: PaymentMethod.CARD_ONLINE,
          amountCents: 5000,
          reversals: [
            { amountCents: 2000, createdAt: paymentReversalAt },
            { amountCents: 1000, createdAt: paymentReversalAt },
          ],
        },
      ]),
    },
    cashMovement: { findMany: jest.fn().mockResolvedValue([]) },
    cashMethodReconciliation: { findMany: jest.fn().mockResolvedValue([]) },
    bill: { count: jest.fn().mockResolvedValue(0) },
    tableSession: { count: jest.fn().mockResolvedValue(0) },
  };
  return {
    prisma,
    reports: new ReportsService(prisma as unknown as PrismaService),
    cash: new CashRegistersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ),
  };
}

describe('confirmed refunds are visible without inventing cash movements', () => {
  it('reports an old unlinked card payment refunded today even with no register closure today', async () => {
    const { prisma, reports } = setup();
    const report = await reports.cash(user, {
      from: '2026-09-23',
      to: '2026-09-23',
    });
    expect(report).toMatchObject({
      registers: [],
      refunds: {
        count: 1,
        totalCents: 2000,
        cashCents: 0,
        electronicCents: 2000,
        items: [{ id: 'refund-1', originalCashRegisterId: null }],
      },
    });
    expect(prisma.paymentReversal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant',
          branchId: 'branch',
          createdAt: { gte: start, lt: end },
        },
      }),
    );
  });

  it('keeps linked gross, partial refunds and net separate; electronic refunds never reduce the drawer', async () => {
    const { cash } = setup();
    const register = {
      id: 'register',
      branchId: 'branch',
      status: CashRegisterStatus.OPEN,
      openedBy: null,
      closedBy: null,
      openedAt: start,
      closedAt: null,
      openingAmountCents: 3000,
      closingAmountCents: 0,
      expectedCashCents: null,
      differenceCents: null,
      note: null,
      createdAt: start,
      updatedAt: start,
    };
    const summary = await cash.calculateSummary(user, register);
    expect(summary).toMatchObject({
      totals: {
        receivedPaymentsCents: 15000,
        reversedPaymentsCents: 4500,
        reversedPaymentsCount: 3,
        netPaymentsCents: 10500,
      },
      payments: {
        CARD_ONLINE: {
          grossCents: 5000,
          reversedCents: 3000,
          reversedCount: 2,
          amountCents: 2000,
        },
      },
      cash: { expectedCashCents: 11500 },
      refunds: { totalCents: 2000, electronicCents: 2000, cashCents: 0 },
    });
  });

  it('limits displayed rows without truncating total refunded and count', async () => {
    const { reports } = setup(
      Array.from({ length: 103 }, (_, index) =>
        reversal(`refund-${index}`, 100),
      ),
    );
    const report = await reports.cash(user, {
      from: '2026-09-23',
      to: '2026-09-23',
    });
    expect(report).toMatchObject({
      refunds: { count: 103, totalCents: 10300, truncated: true },
    });
    expect(
      (report as unknown as { refunds: { items: unknown[] } }).refunds.items,
    ).toHaveLength(100);
  });

  it('keeps a closed drawer snapshot while reporting later refunds of its receipts explicitly', async () => {
    const { cash } = setup([], new Date(end.getTime() + 1000));
    const summary = await cash.calculateSummary(user, {
      id: 'register',
      branchId: 'branch',
      status: CashRegisterStatus.CLOSED,
      openedBy: null,
      closedBy: null,
      openedAt: start,
      closedAt: end,
      openingAmountCents: 3000,
      closingAmountCents: 13000,
      expectedCashCents: 13000,
      differenceCents: 0,
      note: null,
      createdAt: start,
      updatedAt: end,
    });
    expect(summary.totals).toMatchObject({
      receivedPaymentsCents: 15000,
      reversedPaymentsCents: 4500,
      netPaymentsCents: 10500,
    });
    expect(summary.cash).toMatchObject({
      cashPaymentsCents: 10000,
      expectedCashCents: 13000,
      countedCashCents: 13000,
      differenceCents: 0,
    });
  });

  it('prints the same canonical gross/refund/net and period refund detail without a second financial calculation', async () => {
    const { prisma } = setup();
    const records = (await prisma.externalPaymentRecord.findMany()) as Array<{
      method: PaymentMethod;
      amountCents: number;
      reversals: Array<{ amountCents: number }>;
    }>;
    const documentsPrisma = {
      ...prisma,
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'register',
          name: 'Caixa',
          status: 'CLOSED',
          openedAt: start,
          closedAt: end,
          createdAt: start,
          openedBy: null,
          closedBy: null,
          openingAmountCents: 3000,
          expectedCashCents: 11500,
          closingAmountCents: 11500,
          differenceCents: 0,
          paymentRecords: records,
          movements: [],
        }),
      },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          name: 'Design',
          locale: 'pt-BR',
          currency: 'BRL',
          timezone: 'America/Sao_Paulo',
        }),
      },
    };
    const document = await new DocumentsService(
      documentsPrisma as never,
      {} as never,
      {} as never,
    ).cashSummary(user, 'register');
    expect(document.data).toMatchObject({
      totals: {
        receivedPaymentsCents: 15000,
        reversedPaymentsCents: 4500,
        reversedPaymentsCount: 3,
        netPaymentsCents: 10500,
      },
      refunds: { count: 1, totalCents: 2000, items: [{ id: 'refund-1' }] },
      drawer: { expected: 11500, cashReceived: 8500 },
    });
  });
});
