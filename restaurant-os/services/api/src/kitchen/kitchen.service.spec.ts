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
