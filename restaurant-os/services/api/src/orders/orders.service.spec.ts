import { BillStatus, TableSessionStatus, TableStatus } from '@prisma/client';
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
});
