import type { PrismaService } from '../database/prisma.service';
import { ProjectionDriftService } from './projection-drift.service';

describe('ProjectionDriftService', () => {
  function fixture() {
    const now = new Date('2026-07-13T12:00:00.000Z');
    const tx = {
      orderItem: {
        groupBy: jest.fn().mockResolvedValue([
          { orderId: 'order-1', status: 'SENT', _count: { _all: 1 } },
          { orderId: 'order-1', status: 'CANCELLED', _count: { _all: 1 } },
        ]),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-1',
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            tableSessionId: 'session-1',
            channel: 'DINE_IN',
            status: 'SENT',
            sentAt: now,
            cancelledAt: null,
            items: [{ status: 'SENT' }, { status: 'CANCELLED' }],
          },
        ]),
      },
      orderStateView: {
        findMany: jest.fn().mockResolvedValue([
          {
            orderId: 'order-1',
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            tableSessionId: 'session-1',
            channel: 'DINE_IN',
            status: 'SENT',
            itemCount: 1,
            cancelledItems: 1,
            sentAt: now,
            cancelledAt: null,
          },
        ]),
      },
      bill: { findMany: jest.fn().mockResolvedValue([]) },
      billStateView: { findMany: jest.fn().mockResolvedValue([]) },
      tableSession: { findMany: jest.fn().mockResolvedValue([]) },
      tableSessionStateView: { findMany: jest.fn().mockResolvedValue([]) },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      cashRegisterStateView: { findMany: jest.fn().mockResolvedValue([]) },
      projectionCheckpoint: {
        findMany: jest.fn().mockResolvedValue([
          ...[
            'order_state',
            'bill_state',
            'table_session_state',
            'cash_register_state',
          ].map((name) => ({
            name,
            lastGlobalSeq: name === 'order_state' ? 10n : 0n,
            generation: 0,
            subscriptionActive: true,
            repairRequired: false,
            backfillCursor: 10n,
            backfillUntil: 10n,
          })),
        ]),
      },
      eventStoreEntry: {
        findMany: jest.fn().mockResolvedValue([
          {
            aggregateType: 'Order',
            aggregateId: 'order-1',
            eventType: 'order.created',
          },
        ]),
        findFirst: jest
          .fn()
          .mockImplementation((query: { where: { aggregateType: string } }) =>
            Promise.resolve(
              query.where.aggregateType === 'Order'
                ? { globalSequence: 10n }
                : null,
            ),
          ),
        count: jest.fn().mockResolvedValue(0),
      },
      projectionEventApplication: { count: jest.fn().mockResolvedValue(0) },
    };

    const transaction = jest.fn(
      <T>(
        callback: (client: typeof tx) => Promise<T>,
        options?: unknown,
      ): Promise<T> => {
        void options;
        return callback(tx);
      },
    );
    const prisma = { $transaction: transaction } as unknown as PrismaService;

    return { tx, transaction, service: new ProjectionDriftService(prisma) };
  }

  it('measures all four critical projections in one consistent snapshot', async () => {
    const { service, transaction } = fixture();

    const report = await service.inspect({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });

    expect(report.status).toBe('CONSISTENT');
    expect(report.totals).toEqual({
      projections: 4,
      canonicalRows: 1,
      projectionRows: 1,
      missingOpeningEvents: 0,
      eventsBehind: 0,
      driftRows: 0,
      mismatchedFields: 0,
    });
    expect(
      report.projections.find((item) => item.name === 'order_state'),
    ).toMatchObject({
      status: 'CONSISTENT',
      coverage: { openingEventCoveragePercent: 100 },
      drift: { totalDriftRows: 0 },
    });
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
      timeout: 15000,
    });
  });

  it('surfaces a canonical update that did not reach the projection', async () => {
    const { service, tx } = fixture();
    tx.orderStateView.findMany.mockResolvedValueOnce([
      {
        orderId: 'order-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        tableSessionId: 'session-1',
        channel: 'DINE_IN',
        status: 'DRAFT',
        itemCount: 1,
        cancelledItems: 1,
        sentAt: null,
        cancelledAt: null,
      },
    ]);

    const report = await service.inspect({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });

    expect(report.status).toBe('DRIFTED');
    expect(report.totals).toMatchObject({
      driftRows: 1,
      mismatchedFields: 2,
    });
    expect(report.projections[0].drift.samples[0]).toMatchObject({
      entityId: 'order-1',
      kind: 'FIELD_MISMATCH',
      differences: expect.arrayContaining([
        { field: 'status', expected: 'SENT', actual: 'DRAFT' },
        { field: 'sentAtSet', expected: true, actual: false },
      ]) as unknown,
    });
  });

  it('rejects an unscoped inspection before touching the database', async () => {
    const { service, transaction } = fixture();

    await expect(
      service.inspect({ tenantId: 'tenant-1', branchId: null }),
    ).rejects.toThrow('Usuário sem filial ativa');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('counts pending receipts below high-water and keeps tenant scope', async () => {
    const { service, tx } = fixture();
    tx.projectionEventApplication.count.mockResolvedValueOnce(1);
    const result = await service.inspect({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    expect(result.status).toBe('LAGGING');
    expect(tx.projectionEventApplication.count).toHaveBeenCalledWith({
      where: {
        projectionName: 'order_state',
        generation: 0,
        appliedAt: null,
        event: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          aggregateType: 'Order',
        },
      },
    });
  });

  it('never certifies a migrated unverified checkpoint even with an empty queue', async () => {
    const { service, tx } = fixture();
    tx.projectionCheckpoint.findMany.mockResolvedValueOnce([
      {
        name: 'order_state',
        lastGlobalSeq: 10n,
        generation: 0,
        subscriptionActive: true,
        repairRequired: true,
        backfillCursor: 10n,
        backfillUntil: 10n,
      },
    ]);
    const result = await service.inspect({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    expect(result.status).toBe('REPAIR_REQUIRED');
    expect(result.projections[0].drift.verifiedWhileCaughtUp).toBe(false);
  });

  it('rejects excess cardinality without returning a partial consistent report', async () => {
    const { service, tx } = fixture();
    tx.bill.findMany.mockResolvedValueOnce(
      Array.from({ length: 5001 }, () => ({})) as never,
    );
    await expect(
      service.inspect({ tenantId: 'tenant-1', branchId: 'branch-1' }),
    ).rejects.toThrow('Inspeção excede');
    expect(tx.bill.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 5001 }),
    );
    expect(tx.projectionEventApplication.count).not.toHaveBeenCalled();
  });
});
