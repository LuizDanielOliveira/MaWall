import {
  netReceivedCents,
  receivedCents,
  withReceivedSplitState,
} from './received-payment';

describe('received money contract', () => {
  it('keeps pending promises out of receipts and clamps each reversed receipt independently', () => {
    const payments = [
      { method: 'PENDING', amountCents: 5000 },
      { method: 'CASH', amountCents: 3000, reversals: [{ amountCents: 500 }] },
      {
        method: 'PIX_ONLINE',
        amountCents: 2000,
        reversals: [{ amountCents: 2000 }],
      },
      {
        method: 'CARD_ONLINE',
        amountCents: 1000,
        reversals: [{ amountCents: 1500 }],
      },
      { method: 'COURTESY', amountCents: 700 },
    ];
    expect(receivedCents(payments)).toBe(3200);
    expect(netReceivedCents(payments[0])).toBe(0);
  });

  it('repairs both false paid and false unpaid legacy projections without mutating history', () => {
    const bill = {
      splits: [
        {
          id: 'pending',
          totalCents: 1000,
          isPaid: true,
          payments: [{ method: 'PENDING', amountCents: 1000 }],
        },
        {
          id: 'received',
          totalCents: 1000,
          isPaid: false,
          payments: [{ method: 'PIX_ONLINE', amountCents: 1000 }],
        },
      ],
    };
    const projected = withReceivedSplitState(bill);
    expect(projected.splits.map((split) => split.isPaid)).toEqual([
      false,
      true,
    ]);
    expect(bill.splits.map((split) => split.isPaid)).toEqual([true, false]);
    expect(projected.splits[0].payments).toBe(bill.splits[0].payments);
  });
});
