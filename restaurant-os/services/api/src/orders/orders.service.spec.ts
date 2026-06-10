import {
  BillStatus,
  OrderStatus,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { OrdersService } from './orders.service';

describe('OrdersService workflow guards', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(tableStatus: TableStatus) {
    const prisma = {
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'session-1',
          status: TableSessionStatus.OPEN,
          table: {
            status: tableStatus,
          },
          bill: {
            status: BillStatus.OPEN,
            closedAt: null,
          },
        }),
      },
      order: {
        create: jest.fn(),
      },
    };

    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
    );

    return { prisma, service };
  }

  it('blocks creating an order after the bill is requested', async () => {
    const { prisma, service } = createService(TableStatus.WAITING_PAYMENT);

    await expect(
      service.create(user as never, { tableSessionId: 'session-1' }),
    ).rejects.toThrow('A conta já foi solicitada');

    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it('returns paginated orders with relational filters', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'order-1' }]);
    const count = jest.fn().mockResolvedValue(1);
    const prisma = {
      order: {
        findMany,
        count,
      },
      $transaction: jest
        .fn()
        .mockImplementation((operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
    );

    const result = await service.findAll(user as never, {
      status: OrderStatus.READY,
      tableId: 'table-1',
      search: 'burger',
      page: 2,
      limit: 10,
      sort: 'oldest' as never,
    });

    expect(result).toEqual({
      data: [{ id: 'order-1' }],
      total: 1,
      page: 2,
      limit: 10,
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        orderBy: [{ createdAt: 'asc' }],
        where: expect.objectContaining({
          status: OrderStatus.READY,
          session: {
            tableId: 'table-1',
          },
          OR: expect.any(Array),
        }),
      }),
    );
  });

  it('cancels a draft order with audit and timeline', async () => {
    const draftOrder = {
      id: 'order-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableSessionId: 'session-1',
      status: OrderStatus.DRAFT,
      items: [{ id: 'item-1' }],
    };
    const fullOrder = {
      ...draftOrder,
      status: OrderStatus.CANCELLED,
      session: {
        table: {},
        bill: null,
        events: [],
      },
      kitchenTickets: [],
    };
    const tx = {
      orderItem: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      order: {
        update: jest.fn().mockResolvedValue({
          ...draftOrder,
          status: OrderStatus.CANCELLED,
        }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
    };
    const prisma = {
      order: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(draftOrder)
          .mockResolvedValueOnce(fullOrder),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    };
    const service = new OrdersService(
      prisma as never,
      audit as never,
      realtime as never,
    );

    const result = await service.cancel(user as never, draftOrder.id, {
      reason: 'Cliente desistiu',
    });

    expect(result.status).toBe(OrderStatus.CANCELLED);
    expect(tx.orderItem.updateMany).toHaveBeenCalled();
    expect(tx.tableSessionEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'order.cancelled',
          tableSessionId: 'session-1',
        }),
      }),
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'order.cancelled',
        entityId: draftOrder.id,
      }),
    );
    expect(realtime.emitToBranch).toHaveBeenCalled();
  });

  it('blocks cancellation after the draft stage', async () => {
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.IN_PREPARATION,
          items: [],
        }),
      },
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
    );

    await expect(
      service.cancel(user as never, 'order-1', {
        reason: 'Tentativa inválida',
      }),
    ).rejects.toThrow('Somente pedidos em rascunho');
  });
});
