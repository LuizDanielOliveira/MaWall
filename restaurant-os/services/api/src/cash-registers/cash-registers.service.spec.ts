import {
  CashMovementType,
  CashRegisterStatus,
  PaymentMethod,
} from '@prisma/client';
import { CashRegistersService } from './cash-registers.service';

describe('CashRegistersService', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };
  const cashRegister = {
    id: 'cash-1',
    tenantId: user.tenantId,
    branchId: user.branchId,
    shiftId: null,
    name: 'Caixa Principal',
    status: CashRegisterStatus.OPEN,
    openedBy: user.sub,
    closedBy: null,
    openedAt: new Date('2026-06-10T10:00:00Z'),
    closedAt: null,
    openingAmountCents: 20_000,
    closingAmountCents: 0,
    expectedCashCents: null,
    differenceCents: null,
    note: null,
    createdAt: new Date('2026-06-10T10:00:00Z'),
    updatedAt: new Date('2026-06-10T10:00:00Z'),
  };

  function createService(overrides: Record<string, unknown> = {}) {
    const prisma = {
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue(cashRegister),
        count: jest.fn().mockResolvedValue(1),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({
            ...cashRegister,
            ...data,
          }),
        ),
      },
      externalPaymentRecord: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      cashMethodReconciliation: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 5 }),
      },
      cashMovement: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 'movement-new', ...data }),
          ),
      },
      bill: {
        count: jest.fn().mockResolvedValue(0),
      },
      tableSession: {
        count: jest.fn().mockResolvedValue(0),
      },
      user: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: user.sub, name: 'Admin', email: 'admin@demo.com' },
          ]),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: cashRegister.id }]),
      $transaction: jest.fn(),
      ...overrides,
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof prisma) => Promise<unknown>) =>
        callback(prisma),
    );
    const service = new CashRegistersService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      {
        getEffectiveSettings: jest.fn().mockResolvedValue({
          blockCashCloseWithPendingBills: true,
          requireCloseNoteOnCashDifference: true,
        }),
      } as never,
      { createOrUpdate: jest.fn() } as never,
    );
    return { prisma, service };
  }

  it('calculates expected physical cash without card and Pix payments', async () => {
    const { service } = createService({
      externalPaymentRecord: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'payment-1',
            method: PaymentMethod.CASH,
            amountCents: 50_000,
          },
          {
            id: 'payment-2',
            method: PaymentMethod.CREDIT_MACHINE,
            amountCents: 30_000,
          },
          {
            id: 'payment-3',
            method: PaymentMethod.PIX_EXTERNAL,
            amountCents: 20_000,
          },
        ]),
      },
      cashMovement: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'movement-1',
            type: CashMovementType.IN,
            amountCents: 10_000,
            createdBy: user.sub,
          },
          {
            id: 'movement-2',
            type: CashMovementType.OUT,
            amountCents: 5_000,
            createdBy: user.sub,
          },
          {
            id: 'movement-3',
            type: CashMovementType.WITHDRAWAL,
            amountCents: 30_000,
            createdBy: user.sub,
          },
        ]),
      },
    });

    const summary = await service.calculateSummary(user as never, cashRegister);

    expect(summary.cash.expectedCashCents).toBe(45_000);
    expect(summary.payments.CREDIT_MACHINE.amountCents).toBe(30_000);
    expect(summary.payments.PIX_EXTERNAL.amountCents).toBe(20_000);
    expect(summary.totals.grossPaymentsCents).toBe(100_000);
  });

  it('keeps Pix outside the physical drawer difference', async () => {
    const closedRegister = {
      ...cashRegister,
      status: CashRegisterStatus.CLOSED,
      closedAt: new Date('2026-06-10T18:00:00Z'),
      closingAmountCents: 20_000,
      expectedCashCents: 20_000,
      differenceCents: 0,
    };
    const { service } = createService({
      externalPaymentRecord: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: 'payment-pix',
              method: PaymentMethod.PIX_EXTERNAL,
              amountCents: 72_900,
            },
          ])
          .mockResolvedValueOnce([]),
      },
    });

    const summary = await service.calculateSummary(
      user as never,
      closedRegister,
    );

    expect(summary.cash.expectedCashCents).toBe(20_000);
    expect(summary.cash.countedCashCents).toBe(20_000);
    expect(summary.cash.differenceCents).toBe(0);
    expect(summary.payments.PIX_EXTERNAL.amountCents).toBe(72_900);
  });

  it('blocks manual movement on a closed cash register', async () => {
    const { service } = createService({
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({
          ...cashRegister,
          status: CashRegisterStatus.CLOSED,
        }),
      },
    });

    await expect(
      service.createMovement(user as never, cashRegister.id, {
        type: CashMovementType.IN,
        amountCents: 1_000,
      }),
    ).rejects.toThrow('Este caixa já foi fechado');
  });

  it('requires a reason for withdrawals', async () => {
    const { service } = createService();

    await expect(
      service.createMovement(user as never, cashRegister.id, {
        type: CashMovementType.WITHDRAWAL,
        amountCents: 1_000,
      }),
    ).rejects.toThrow('Informe o motivo da movimentação');
  });

  it('blocks closing while a bill is in payment flow', async () => {
    const { service } = createService({
      bill: {
        count: jest.fn().mockResolvedValue(1),
      },
    });

    await expect(
      service.close(user as never, cashRegister.id, {
        countedCashCents: 20_000,
      }),
    ).rejects.toThrow('Resolva as contas em pagamento antes de fechar o caixa');
  });

  it('requires a note when the drawer has a difference', async () => {
    const { service } = createService();

    await expect(
      service.close(user as never, cashRegister.id, {
        countedCashCents: 19_000,
      }),
    ).rejects.toThrow('Explique a diferença da gaveta antes de fechar o caixa');
  });

  it('locks the register before accepting a manual movement', async () => {
    const { prisma, service } = createService();

    await service.createMovement(user as never, cashRegister.id, {
      type: CashMovementType.IN,
      amountCents: 1_000,
    });

    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.cashMovement.create.mock.invocationCallOrder[0],
    );
  });

  it('uses the financial snapshot taken after the close lock', async () => {
    const { prisma, service } = createService();
    prisma.cashMovement.findMany.mockResolvedValue([
      {
        id: 'movement-late',
        type: CashMovementType.IN,
        amountCents: 1_000,
        createdBy: user.sub,
      },
    ]);

    await service.close(user as never, cashRegister.id, {
      countedCashCents: 21_000,
    });

    expect(prisma.cashRegister.update).toHaveBeenCalledWith({
      where: { id: cashRegister.id },
      data: expect.objectContaining({
        status: CashRegisterStatus.CLOSED,
        expectedCashCents: 21_000,
        differenceCents: 0,
      }) as unknown,
    });
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.cashMovement.findMany.mock.invocationCallOrder[0],
    );
  });
});
