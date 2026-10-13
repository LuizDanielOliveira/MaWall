import { Prisma } from '@prisma/client';
import { BillStateProjection } from './bill-state.projection';
import { ProjectionRegistry } from '../projections/projection-registry.service';
import type { StoredEvent } from '../projections/projection.types';

const now = new Date('2026-10-13T12:00:00Z');
const event = (sequence: number, payload: object): StoredEvent =>
  ({
    id: `event-${sequence}`,
    tenantId: 'tenant',
    branchId: null,
    aggregateType: 'Bill',
    aggregateId: 'bill',
    aggregateVersion: sequence,
    globalSequence: BigInt(sequence),
    eventType: 'bill.payment_reversed',
    eventVersion: 1,
    payload,
    occurredAt: now,
  }) as StoredEvent;

describe('Bill reversal projection convergence corpus', () => {
  function fixture(status = 'PAID', paidCents = 1000) {
    let row = {
      billId: 'bill',
      tenantId: 'tenant',
      status,
      paidCents,
      totalCents: 1000,
      paidAt: now as Date | null,
      closedAt: status === 'CLOSED' ? now : null,
      lastGlobalSeq: 2n,
    };
    const tx = {
      billStateView: {
        findFirst: jest.fn(async () => ({ ...row })),
        updateMany: jest.fn(async (query: { data: object }) => {
          row = { ...row, ...query.data };
          return { count: 1 };
        }),
      },
    };
    return {
      row: () => row,
      tx,
      projection: new BillStateProjection(new ProjectionRegistry()),
    };
  }
  it.each([
    ['PAID', 1000, 400, 'PARTIALLY_PAID', 600],
    ['PAID', 1000, 1000, 'PAYMENT_REQUESTED', 0],
    ['CLOSED', 1000, 400, 'CLOSED', 600],
    ['OPEN', 1000, 400, 'OPEN', 600],
  ])(
    'replays v1 %s refund %i - %i without reopening terminals',
    async (status, paid, amount, expectedStatus, expectedPaid) => {
      const f = fixture(status as string, paid as number);
      const reversal = event(3, { billId: 'bill', amountCents: amount });
      await f.projection.handle(
        reversal,
        f.tx as unknown as Prisma.TransactionClient,
      );
      const first = { ...f.row() };
      await f.projection.handle(
        reversal,
        f.tx as unknown as Prisma.TransactionClient,
      );
      expect(f.row()).toEqual(first);
      expect(first).toMatchObject({
        status: expectedStatus,
        paidCents: expectedPaid,
        paidAt: null,
        lastGlobalSeq: 3n,
      });
      if (status === 'CLOSED') expect(first.closedAt).toEqual(now);
      expect(f.tx.billStateView.updateMany).toHaveBeenCalledTimes(1);
    },
  );
  it('v2 absolute values repair an incomplete old balance without subtracting twice', async () => {
    const f = fixture('CLOSED', 50);
    const reversal = event(3, {
      billId: 'bill',
      amountCents: 300,
      status: 'CLOSED',
      totalCents: 1000,
      paidCents: 700,
    });
    await f.projection.handle(
      reversal,
      f.tx as unknown as Prisma.TransactionClient,
    );
    expect(f.row()).toMatchObject({
      status: 'CLOSED',
      paidCents: 700,
      totalCents: 1000,
      paidAt: null,
      closedAt: now,
    });
  });
  it('partial stream with impossible v1 delta is explicit instead of fabricating a balance', async () => {
    const f = fixture('PAID', 50);
    await expect(
      f.projection.handle(
        event(3, { billId: 'bill', amountCents: 400 }),
        f.tx as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toThrow('reconcile the incomplete stream');
    expect(f.tx.billStateView.updateMany).not.toHaveBeenCalled();
  });
  it('repayment after reversal restores paidAt at the new settlement event', async () => {
    const f = fixture();
    await f.projection.handle(
      event(3, { billId: 'bill', amountCents: 400 }),
      f.tx as unknown as Prisma.TransactionClient,
    );
    const repayment = {
      ...event(4, {
        billId: 'bill',
        status: 'PAID',
        totalCents: 1000,
        paidCents: 1000,
      }),
      eventType: 'bill.payment_registered',
    };
    await f.projection.handle(
      repayment,
      f.tx as unknown as Prisma.TransactionClient,
    );
    expect(f.row()).toMatchObject({
      status: 'PAID',
      paidCents: 1000,
      paidAt: now,
    });
  });
});
