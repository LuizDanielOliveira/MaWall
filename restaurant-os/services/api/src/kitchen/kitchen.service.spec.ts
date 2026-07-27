import { KitchenTicketStatus, StationType } from '@prisma/client';
import { KitchenService } from './kitchen.service';

describe('KitchenService ticket filters', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService() {
    const prisma = {
      kitchenTicket: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const service = new KitchenService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        consumeOrderItems: jest.fn().mockResolvedValue([]),
        auditConsumption: jest.fn(),
      } as never,
    );

    return { prisma, service };
  }

  it('loads only active kitchen tickets by default', async () => {
    const { prisma, service } = createService();

    await service.findTickets(user as never, 'kitchen');

    expect(prisma.kitchenTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: {
            in: [
              KitchenTicketStatus.OPEN,
              KitchenTicketStatus.IN_PREPARATION,
              KitchenTicketStatus.READY,
            ],
          },
          kitchenStation: {
            type: {
              in: expect.arrayContaining([
                StationType.KITCHEN,
                StationType.GRILL,
              ]) as unknown,
            },
          },
        }) as unknown,
      }),
    );
  });

  it('applies status, station and table filters to the bar queue', async () => {
    const { prisma, service } = createService();

    await service.findTickets(user as never, 'bar', {
      status: KitchenTicketStatus.READY,
      stationId: 'station-1',
      tableId: 'table-1',
    });

    expect(prisma.kitchenTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: KitchenTicketStatus.READY,
          kitchenStation: {
            type: StationType.BAR,
            id: 'station-1',
          },
          order: {
            session: {
              tableId: 'table-1',
            },
          },
        }) as unknown,
      }),
    );
  });
});

describe('KitchenService delivery concurrency guards', () => {
  const user = {
    sub: 'waiter-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(tx: Record<string, unknown>) {
    const prisma = {
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new KitchenService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      {
        consumeOrderItemsAtTiming: jest.fn(),
        auditConsumption: jest.fn(),
      } as never,
    );

    return { prisma, service };
  }

  it('rechecks READY after locking and prevents duplicate delivery effects', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: KitchenTicketStatus.DELIVERED,
        }),
        update: jest.fn(),
      },
      orderItem: { updateMany: jest.fn() },
    };
    const { service } = createService(tx);

    await expect(
      service.deliverTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).rejects.toThrow('Apenas tickets READY podem ser entregues');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.kitchenTicket.findFirst).toHaveBeenCalled();
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
  });

  it('locks delivery within the waiter table-session scope', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      kitchenTicket: {
        findFirst: jest.fn(),
        update: jest.fn(),
      },
    };
    const { service } = createService(tx);

    await expect(
      service.deliverTicket(
        user as never,
        'kitchen',
        'ticket-1',
        {},
        'session-expected',
      ),
    ).rejects.toThrow(
      'O ticket mudou de sessao. Atualize a mesa antes de entregar.',
    );

    const lockQuery = tx.$queryRaw.mock.calls[0]?.[0] as {
      values: unknown[];
    };
    expect(lockQuery.values).toEqual(
      expect.arrayContaining([
        'ticket-1',
        user.tenantId,
        user.branchId,
        'session-expected',
      ]),
    );
    expect(tx.kitchenTicket.findFirst).not.toHaveBeenCalled();
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
  });

  it('treats a repeated waiter delivery for the same session as success', async () => {
    const deliveredTicket = {
      id: 'ticket-1',
      status: KitchenTicketStatus.DELIVERED,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue(deliveredTicket),
        update: jest.fn(),
      },
      orderItem: { updateMany: jest.fn() },
    };
    const { service } = createService(tx);
    const findOne = jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(deliveredTicket as never);

    await expect(
      service.deliverTicket(
        user as never,
        'kitchen',
        'ticket-1',
        {},
        'session-expected',
      ),
    ).resolves.toBe(deliveredTicket);

    expect(findOne).toHaveBeenCalledWith(user, 'kitchen', 'ticket-1');
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
  });
});
