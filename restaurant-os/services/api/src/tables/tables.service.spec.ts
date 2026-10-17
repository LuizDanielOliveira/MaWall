import { BadRequestException } from '@nestjs/common';
import { TableStatus, type Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { TablesService } from './tables.service';

describe('TablesService.findAll waiter event clocks', () => {
  it.each([true, false])(
    'selects persisted preparation clocks while respecting bill.view=%s',
    async (canViewBill) => {
      const queries: Prisma.RestaurantTableFindManyArgs[] = [];
      const findMany = jest.fn((query: Prisma.RestaurantTableFindManyArgs) => {
        queries.push(query);
        return Promise.resolve([]);
      });
      const service = new TablesService(
        { restaurantTable: { findMany } } as never,
        {} as never,
        {} as never,
      );
      const user = {
        sub: 'waiter-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        email: 'waiter@example.com',
      } satisfies JwtPayload;
      await service.findAll(
        user,
        canViewBill ? ['table.view', 'bill.view'] : ['table.view'],
      );
      expect(queries).toHaveLength(1);
      expect(queries[0].where).toEqual({
        tenantId: user.tenantId,
        branchId: user.branchId,
      });
      const sessions = queries[0].select?.sessions;
      if (!sessions || typeof sessions !== 'object')
        throw new Error('Session projection missing');
      expect(sessions.where).toEqual({ status: 'OPEN' });
      expect(sessions.select?.bill).toEqual(
        canViewBill
          ? {
              select: {
                id: true,
                status: true,
                totalCents: true,
                paidCents: true,
                receiptDeclarations: {
                  where: { status: 'PENDING_REVIEW' },
                  select: {
                    id: true,
                    status: true,
                    amountCents: true,
                    version: true,
                  },
                },
              },
            }
          : false,
      );
      const orders = sessions.select?.orders;
      if (!orders || typeof orders !== 'object')
        throw new Error('Order projection missing');
      expect(orders.where).toEqual({ status: { not: 'CANCELLED' } });
      expect(orders.select?.createdAt).toBe(true);
      expect(orders.select?.sentAt).toBe(true);
      expect(orders.select?.items).toEqual({
        select: { id: true, quantity: true, status: true, readyAt: true },
      });
      expect(orders.select?.kitchenTickets).toEqual({
        select: {
          id: true,
          status: true,
          createdAt: true,
          readyAt: true,
          kitchenStation: { select: { type: true } },
        },
      });
    },
  );
});

describe('TablesService.updateStatus concurrency guards', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'user@example.com',
  } satisfies JwtPayload;

  type TableState = {
    id: string;
    tenantId: string;
    branchId: string;
    code: string;
    status: TableStatus;
    currentSessionId: string | null;
  };

  const initialTable: TableState = {
    id: 'table-1',
    tenantId: user.tenantId,
    branchId: user.branchId,
    code: '01',
    status: TableStatus.DIRTY,
    currentSessionId: null,
  };

  function createService(lockedTable: TableState = initialTable) {
    let transactionOpen = false;
    const eventTransactionStates: boolean[] = [];

    const tx = {
      $queryRaw: jest.fn(() => Promise.resolve([{ id: initialTable.id }])),
      restaurantTable: {
        findFirst: jest.fn(() => Promise.resolve(lockedTable)),
        update: jest.fn(({ data }: { data: { status: TableStatus } }) =>
          Promise.resolve({
            ...lockedTable,
            ...data,
          }),
        ),
      },
      tableStatusHistory: {
        create: jest.fn(() => Promise.resolve({ id: 'history-1' })),
      },
      aiActionExecution: {
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
    };

    const prisma = {
      restaurantTable: {
        findFirst: jest.fn(() => Promise.resolve(initialTable)),
      },
      $transaction: jest.fn(
        async (callback: (transaction: typeof tx) => Promise<unknown>) => {
          transactionOpen = true;
          try {
            return await callback(tx);
          } finally {
            transactionOpen = false;
          }
        },
      ),
    };
    const audit = {
      create: jest.fn(() => Promise.resolve(undefined)),
    };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTable: jest.fn(),
    };
    const domainEvents = {
      appendWithin: jest.fn((transaction: unknown) => {
        expect(transaction).toBe(tx);
        eventTransactionStates.push(transactionOpen);
        return Promise.resolve();
      }),
    };
    const service = new TablesService(
      prisma as never,
      audit as never,
      realtime as never,
      domainEvents as never,
    );

    return {
      audit,
      domainEvents,
      eventTransactionStates,
      prisma,
      realtime,
      service,
      tx,
    };
  }

  it('locks, rereads, and refuses to overwrite a concurrent table opening', async () => {
    const { audit, domainEvents, realtime, service, tx } = createService({
      ...initialTable,
      status: TableStatus.OCCUPIED,
      currentSessionId: 'session-winner',
    });

    await expect(
      service.updateStatus(user, initialTable.id, {
        status: TableStatus.AVAILABLE,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.restaurantTable.findFirst).toHaveBeenCalledWith({
      where: {
        id: initialTable.id,
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.restaurantTable.findFirst.mock.invocationCallOrder[0],
    );
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.tableStatusHistory.create).not.toHaveBeenCalled();
    expect(domainEvents.appendWithin).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
    expect(realtime.emitToTable).not.toHaveBeenCalled();
  });

  it('updates history and appends the domain event inside the same transaction', async () => {
    const {
      audit,
      domainEvents,
      eventTransactionStates,
      realtime,
      service,
      tx,
    } = createService();

    const result = await service.updateStatus(user, initialTable.id, {
      status: TableStatus.AVAILABLE,
      reason: 'Limpeza concluída',
    });

    expect(result).toEqual({
      ...initialTable,
      status: TableStatus.AVAILABLE,
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.restaurantTable.update).toHaveBeenCalledWith({
      where: { id: initialTable.id },
      data: { status: TableStatus.AVAILABLE },
    });
    expect(tx.tableStatusHistory.create).toHaveBeenCalledWith({
      data: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        tableId: initialTable.id,
        fromStatus: TableStatus.DIRTY,
        toStatus: TableStatus.AVAILABLE,
        reason: 'Limpeza concluída',
        createdBy: user.sub,
      },
    });
    expect(domainEvents.appendWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        tenantId: user.tenantId,
        branchId: user.branchId,
        aggregateType: 'RestaurantTable',
        aggregateId: initialTable.id,
        correlationId: initialTable.id,
        eventType: 'table.status_changed',
        payload: {
          tableId: initialTable.id,
          fromStatus: TableStatus.DIRTY,
          toStatus: TableStatus.AVAILABLE,
          reason: 'Limpeza concluída',
        },
        metadata: { source: 'TablesService.updateStatus' },
        createdBy: user.sub,
      }),
    );
    expect(eventTransactionStates).toEqual([true]);
    expect(tx.restaurantTable.update.mock.invocationCallOrder[0]).toBeLessThan(
      domainEvents.appendWithin.mock.invocationCallOrder[0],
    );
    expect(audit.create).toHaveBeenCalledTimes(1);
    expect(realtime.emitToBranch).toHaveBeenCalledTimes(1);
    expect(realtime.emitToTable).toHaveBeenCalledTimes(1);
  });

  it('commits the AI effect marker atomically with the table transition', async () => {
    const { domainEvents, service, tx } = createService();
    const lease = { executionId: 'execution-1', leaseToken: 'lease-1' };
    tx.$queryRaw
      .mockResolvedValueOnce([
        {
          id: lease.executionId,
          status: 'EXECUTING',
          leaseToken: lease.leaseToken,
          leaseExpiresAt: new Date(Date.now() + 60_000),
          effectCommittedAt: null,
        },
      ])
      .mockResolvedValueOnce([{ id: initialTable.id }]);

    await service.updateStatus(
      user,
      initialTable.id,
      {
        status: TableStatus.AVAILABLE,
        reason: 'Ação vinculada da IA',
      },
      lease,
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(domainEvents.appendWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ causationId: lease.executionId }),
    );
    expect(tx.aiActionExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: lease.executionId,
          tenantId: user.tenantId,
          branchId: user.branchId,
          status: 'EXECUTING',
          leaseToken: lease.leaseToken,
          effectCommittedAt: null,
        },
      }),
    );
    expect(domainEvents.appendWithin.mock.invocationCallOrder[0]).toBeLessThan(
      tx.aiActionExecution.updateMany.mock.invocationCallOrder[0],
    );
  });
});
