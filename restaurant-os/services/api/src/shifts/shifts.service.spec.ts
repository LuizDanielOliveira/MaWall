import { CashRegisterStatus, ShiftStatus } from '@prisma/client';
import { ShiftsService } from './shifts.service';

describe('ShiftsService', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };
  const shift = {
    id: 'shift-1',
    tenantId: user.tenantId,
    branchId: user.branchId,
    name: 'Almoço',
    status: ShiftStatus.OPEN,
    openedBy: user.sub,
    closedBy: null,
    openedAt: new Date(),
    closedAt: null,
    note: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it('requires the linked cash register to be closed first', async () => {
    const prisma = {
      shift: {
        findFirst: jest.fn().mockResolvedValue(shift),
      },
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cash-1',
          status: CashRegisterStatus.OPEN,
        }),
      },
    };
    const service = new ShiftsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
    );

    await expect(service.close(user as never, shift.id, {})).rejects.toThrow(
      'Feche o caixa vinculado antes de encerrar o turno',
    );
  });
});
