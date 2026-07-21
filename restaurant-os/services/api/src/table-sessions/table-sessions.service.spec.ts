import { BillStatus, TableSessionStatus, TableStatus } from '@prisma/client';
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

  it('rejects a transfer when the session moved after the preflight locks were chosen', async () => {
    const initialSession = {
      id: 'session-transfer',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId: 'table-source',
      status: TableSessionStatus.OPEN,
      table: {
        id: 'table-source',
        code: '01',
        status: TableStatus.OCCUPIED,
        currentSessionId: 'session-transfer',
      },
    };
    const target = {
      id: 'table-target',
      tenantId: user.tenantId,
      branchId: user.branchId,
      code: '02',
      status: TableStatus.AVAILABLE,
      currentSessionId: null,
    };
    const movedSession = {
      ...initialSession,
      tableId: 'table-intermediate',
      table: {
        id: 'table-intermediate',
        code: '03',
        status: TableStatus.OCCUPIED,
        currentSessionId: initialSession.id,
      },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(movedSession),
        update: jest.fn(),
      },
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue(target),
        update: jest.fn(),
      },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: { findFirst: jest.fn().mockResolvedValue(initialSession) },
      restaurantTable: { findFirst: jest.fn().mockResolvedValue(target) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new TableSessionsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
    );

    await expect(
      service.transfer(user as never, initialSession.id, {
        toTableId: target.id,
      }),
    ).rejects.toThrow('A sessao mudou. Atualize o salao antes de transferir.');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.tableSession.update).not.toHaveBeenCalled();
    expect(tx.tableStatusHistory.create).not.toHaveBeenCalled();
  });
});

describe('TableSessionsService merge', () => {
  const user = {
    sub: 'manager-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function session(
    id: string,
    tableId: string,
    tableCode: string,
    billId: string,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      id,
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId,
      customerId: null,
      partySize: 2,
      status: TableSessionStatus.OPEN,
      table: {
        id: tableId,
        code: tableCode,
        status: TableStatus.OCCUPIED,
        currentSessionId: id,
      },
      bill: {
        id: billId,
        status: BillStatus.OPEN,
        subtotalCents: 2_000,
        serviceFeeCents: 200,
        discountCents: 0,
        totalCents: 2_200,
        paidCents: 0,
        items: [],
        payments: [],
        splits: [],
        paymentCharges: [],
      },
      ...overrides,
    };
  }

  function createMergeService(sourceOverride: Record<string, unknown> = {}) {
    const source = session(
      'session-source',
      'table-source',
      '01',
      'bill-source',
      sourceOverride,
    );
    const target = session(
      'session-target',
      'table-target',
      '02',
      'bill-target',
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findMany: jest.fn().mockResolvedValue([source, target]),
        update: jest.fn().mockResolvedValue({}),
      },
      billItem: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      order: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      bill: { update: jest.fn().mockResolvedValue({}) },
      restaurantTable: { update: jest.fn().mockResolvedValue({}) },
      tableStatusHistory: { create: jest.fn().mockResolvedValue({}) },
      tableSessionEvent: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    const prisma = {
      tableSession: { findMany: jest.fn().mockResolvedValue([source, target]) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = { emitToBranch: jest.fn(), emitToSession: jest.fn() };
    const events = { appendWithin: jest.fn().mockResolvedValue({}) };
    const service = new TableSessionsService(
      prisma as never,
      audit as never,
      realtime as never,
      events as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: target.id,
      tableId: target.tableId,
      table: target.table,
    } as never);
    return { audit, events, prisma, realtime, service, source, target, tx };
  }

  it('preserves the source bill history and moves the operational truth once', async () => {
    const sourceItem = {
      id: 'source-item',
      tenantId: user.tenantId,
      branchId: user.branchId,
      billId: 'bill-source',
      orderItemId: 'order-item-1',
      nameSnapshot: 'Prato',
      quantity: 1,
      unitPriceCents: 2_000,
      totalCents: 2_000,
    };
    const fixture = createMergeService({
      bill: {
        ...session('x', 'x', 'x', 'bill-source').bill,
        items: [sourceItem],
      },
    });

    const result = await fixture.service.merge(
      user as never,
      fixture.source.id,
      {
        targetSessionId: fixture.target.id,
        reason: 'Juntar grupo',
      },
    );

    expect(fixture.tx.billItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          billId: fixture.target.bill.id,
          orderItemId: sourceItem.orderItemId,
        }),
      ],
    });
    expect(fixture.tx.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { tableSessionId: fixture.target.id },
      }),
    );
    expect(fixture.tx.bill.update).toHaveBeenCalledWith({
      where: { id: fixture.source.bill.id },
      data: expect.objectContaining({ status: BillStatus.CANCELLED }),
    });
    expect(fixture.tx.restaurantTable.update).toHaveBeenCalledWith({
      where: { id: fixture.source.tableId },
      data: { status: TableStatus.DIRTY, currentSessionId: null },
    });
    expect(fixture.events.appendWithin).toHaveBeenCalledWith(
      fixture.tx,
      expect.objectContaining({ eventType: 'table_session.merged' }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        mergedSessionId: fixture.source.id,
        releasedTableId: fixture.source.tableId,
      }),
    );
  });

  it('refuses to merge after a payment, split or external charge exists', async () => {
    const fixture = createMergeService({
      bill: {
        ...session('x', 'x', 'x', 'bill-source').bill,
        paidCents: 500,
        payments: [{ id: 'payment-1' }],
      },
    });

    await expect(
      fixture.service.merge(user as never, fixture.source.id, {
        targetSessionId: fixture.target.id,
      }),
    ).rejects.toThrow(
      'Nao e possivel juntar mesas depois de dividir, cobrar ou receber a conta.',
    );
    expect(fixture.prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['origem', 'source'],
    ['destino', 'target'],
  ] as const)(
    'rejects merge when the %s session moved to an unlocked table after preflight',
    async (_label, movedSide) => {
      const fixture = createMergeService();
      const moved = session(
        movedSide === 'source' ? fixture.source.id : fixture.target.id,
        `table-intermediate-${movedSide}`,
        movedSide === 'source' ? '03' : '04',
        movedSide === 'source'
          ? fixture.source.bill.id
          : fixture.target.bill.id,
      );
      fixture.tx.tableSession.findMany.mockResolvedValue(
        movedSide === 'source'
          ? [moved, fixture.target]
          : [fixture.source, moved],
      );

      await expect(
        fixture.service.merge(user as never, fixture.source.id, {
          targetSessionId: fixture.target.id,
        }),
      ).rejects.toThrow(
        'As sessoes mudaram de mesa ou conta. Atualize o salao antes de juntar.',
      );

      expect(fixture.tx.$queryRaw).toHaveBeenCalledTimes(4);
      expect(fixture.tx.order.updateMany).not.toHaveBeenCalled();
      expect(fixture.tx.bill.update).not.toHaveBeenCalled();
      expect(fixture.tx.restaurantTable.update).not.toHaveBeenCalled();
      expect(fixture.events.appendWithin).not.toHaveBeenCalled();
    },
  );
});
