import { BillStatus } from '@prisma/client';
import { CashRegistersService } from './cash-registers.service';

describe('CashRegistersService pending closure recovery', () => {
  const user = {
    sub: 'cashier',
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    email: 'cashier@example.invalid',
  };
  const base = {
    tenantId: user.tenantId,
    branchId: user.branchId,
    totalCents: 10_000,
    createdAt: new Date('2026-09-05T10:00:00Z'),
    tableSessionId: null,
    session: null,
    order: { code: 'COUNTER-42', channel: 'COUNTER' },
  };

  function setup() {
    const rows = [
      {
        ...base,
        id: 'awaiting-payment',
        status: BillStatus.PAYMENT_REQUESTED,
        paidCents: 0,
      },
      {
        ...base,
        id: 'part-paid',
        status: BillStatus.PARTIALLY_PAID,
        paidCents: 2_000,
      },
      {
        ...base,
        id: 'paid-close-pending',
        status: BillStatus.PAID,
        paidCents: 10_000,
      },
      { ...base, id: 'closed', status: BillStatus.CLOSED, paidCents: 10_000 },
      {
        ...base,
        id: 'other-tenant',
        tenantId: 'tenant-b',
        status: BillStatus.PAID,
        paidCents: 10_000,
      },
      {
        ...base,
        id: 'other-branch',
        branchId: 'branch-b',
        status: BillStatus.PAID,
        paidCents: 10_000,
      },
    ];
    const findMany = jest.fn(
      ({
        where,
      }: {
        where: {
          tenantId: string;
          branchId: string;
          status: { in: BillStatus[] };
        };
      }) =>
        Promise.resolve(
          rows.filter(
            (row) =>
              row.tenantId === where.tenantId &&
              row.branchId === where.branchId &&
              where.status.in.includes(row.status),
          ),
        ),
    );
    const service = new CashRegistersService(
      { bill: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, findMany };
  }

  it('keeps a recorded payment with pending closure visible after a fresh read', async () => {
    const { service } = setup();
    const result = await service.findPendingBills(user);

    expect(result.count).toBe(3);
    expect(result.remainingCents).toBe(18_000);
    expect(
      result.bills.find((bill) => bill.id === 'paid-close-pending'),
    ).toEqual(
      expect.objectContaining({
        status: BillStatus.PAID,
        totalCents: 10_000,
        paidCents: 10_000,
        remainingCents: 0,
        orderCode: 'COUNTER-42',
        channel: 'COUNTER',
      }),
    );
  });

  it('limits recovery to the cashier tenant and branch and excludes closed bills', async () => {
    const { service, findMany } = setup();
    const result = await service.findPendingBills(user);

    expect(result.bills.map((bill) => bill.id)).toEqual([
      'awaiting-payment',
      'part-paid',
      'paid-close-pending',
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
      }),
    );
  });

  it('does not query recovery data without an active branch', async () => {
    const { service, findMany } = setup();
    await expect(
      service.findPendingBills({ ...user, branchId: null }),
    ).rejects.toThrow('Usuário sem filial ativa.');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('flags the bill whose delivery was cancelled so the cashier gets both exits', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        ...base,
        id: 'cancelled-delivery',
        status: BillStatus.PAYMENT_REQUESTED,
        paidCents: 0,
        order: {
          code: 'D-6D6DE2',
          channel: 'DELIVERY',
          delivery: { status: 'CANCELLED' },
        },
      },
      {
        ...base,
        id: 'live-delivery',
        status: BillStatus.PAYMENT_REQUESTED,
        paidCents: 0,
        order: {
          code: 'D-C62866',
          channel: 'DELIVERY',
          delivery: { status: 'DISPATCHED' },
        },
      },
    ]);
    const service = new CashRegistersService(
      { bill: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.findPendingBills(user);

    expect(
      result.bills.map((bill) => [bill.id, bill.deliveryCancelled]),
    ).toEqual([
      ['cancelled-delivery', true],
      ['live-delivery', false],
    ]);
  });
});
