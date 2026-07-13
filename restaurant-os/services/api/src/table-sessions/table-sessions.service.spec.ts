import { TableSessionStatus, TableStatus } from '@prisma/client';
import { TableSessionsService } from './table-sessions.service';

describe('TableSessionsService concurrency guards', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };
  const table = {
    id: 'table-1',
    tenantId: user.tenantId,
    branchId: user.branchId,
    code: '01',
    status: TableStatus.AVAILABLE,
    currentSessionId: null,
  };

  function createService(
    currentTable: {
      id: string;
      tenantId: string;
      branchId: string;
      code: string;
      status: TableStatus;
      currentSessionId: string | null;
    } = table,
  ) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: table.id }]),
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue(currentTable),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ ...currentTable, ...data }),
          ),
      },
      tableSession: {
        create: jest.fn().mockResolvedValue({
          id: 'session-1',
          tenantId: user.tenantId,
          branchId: user.branchId,
          tableId: table.id,
          status: TableSessionStatus.OPEN,
        }),
      },
      bill: {
        create: jest.fn().mockResolvedValue({ id: 'bill-1' }),
      },
      tableStatusHistory: {
        create: jest.fn().mockResolvedValue({ id: 'history-1' }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
    };
    const prisma = {
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue(table),
      },
      branchSettings: {
        findUnique: jest.fn().mockResolvedValue({
          requireCleanBeforeNewSession: true,
        }),
      },
      customer: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    };
    const service = new TableSessionsService(
      prisma as never,
      audit as never,
      realtime as never,
    );
    return { audit, prisma, realtime, service, tx };
  }

  it('rechecks the table after locking and rejects a concurrent open', async () => {
    const { service, tx } = createService({
      ...table,
      status: TableStatus.OCCUPIED,
      currentSessionId: 'session-winner',
    });

    await expect(
      service.open(user as never, { tableId: table.id }),
    ).rejects.toThrow('Mesa já possui sessão aberta');

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.tableSession.create).not.toHaveBeenCalled();
  });

  it('takes the row lock before creating the open session', async () => {
    const { service, tx } = createService();
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'session-1',
      table: { ...table, status: TableStatus.OCCUPIED },
    } as never);

    await service.open(user as never, { tableId: table.id });

    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.tableSession.create.mock.invocationCallOrder[0],
    );
  });
});
