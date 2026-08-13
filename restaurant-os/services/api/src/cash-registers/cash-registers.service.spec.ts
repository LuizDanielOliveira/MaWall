import {
  type CashRegister,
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

  function createService(
    overrides: Record<string, unknown> = {},
    settingOverrides: Record<string, unknown> = {},
  ) {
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
    // So instala o `$transaction` padrao quando o teste NAO trouxe o seu.
    // Antes a atribuicao era incondicional e apagava o dublê que o proprio
    // teste montou: o callback passava a receber `prisma` em vez do `tx`
    // controlado, e como `prisma.cashRegister.findFirst` responde o mesmo
    // registro para QUALQUER filtro, a sondagem de "ja existe caixa aberto"
    // dava positivo sempre. O teste de concorrencia reprovava por causa do
    // harness, nao do servico.
    if (!overrides.$transaction) {
      prisma.$transaction.mockImplementation(
        (callback: (client: typeof prisma) => Promise<unknown>) =>
          callback(prisma),
      );
    }
    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    };
    const realtime = { emitToBranch: jest.fn() };
    const service = new CashRegistersService(
      prisma as never,
      audit as never,
      realtime as never,
      {
        getEffectiveSettings: jest.fn().mockResolvedValue({
          blockCashCloseWithPendingBills: true,
          requireCloseNoteOnCashDifference: true,
          allowCashRegisterReopen: false,
          ...settingOverrides,
        }),
      } as never,
      { createOrUpdate: jest.fn() } as never,
    );
    return { audit, prisma, realtime, service };
  }

  it('calculates expected physical cash without card and Pix payments', async () => {
    const { service } = createService({
      externalPaymentRecord: {
        // `reversals` acompanha todo pagamento desde que o estorno passou a
        // abater o liquido do caixa. Sem a lista, o servico nao consegue
        // distinguir "sem estorno" de "estorno nao carregado" — e o mock
        // omisso quebrava na soma em vez de somar errado, que e o desfecho
        // preferivel.
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'payment-1',
            method: PaymentMethod.CASH,
            amountCents: 50_000,
            reversals: [],
          },
          {
            id: 'payment-2',
            method: PaymentMethod.CREDIT_MACHINE,
            amountCents: 30_000,
            reversals: [],
          },
          {
            id: 'payment-3',
            method: PaymentMethod.PIX_EXTERNAL,
            amountCents: 20_000,
            reversals: [],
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
              reversals: [],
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

    // Assercao no CODIGO, nao no texto. O proprio servico documenta que a tela
    // usa `PENDING_BILLS_BLOCK_CLOSE` para abrir a lista das contas, e que
    // reconhecer a frase quebraria na primeira traducao. Um teste preso ao
    // texto reprovava quando a mensagem melhorou — passou a dizer QUANTAS
    // contas — sem que nada do comportamento tivesse regredido.
    await expect(
      service.close(user as never, cashRegister.id, {
        countedCashCents: 20_000,
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'PENDING_BILLS_BLOCK_CLOSE',
        pendingBills: 1,
      },
    });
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

  it('rejects the financial command before publish when transactional audit fails', async () => {
    const { audit, prisma, realtime, service } = createService();
    audit.createWithin.mockRejectedValueOnce(new Error('audit unavailable'));

    await expect(
      service.createMovement(user as never, cashRegister.id, {
        type: CashMovementType.IN,
        amountCents: 1_000,
      }),
    ).rejects.toThrow('audit unavailable');

    expect(prisma.cashMovement.create).toHaveBeenCalledTimes(1);
    expect(audit.createWithin).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ action: 'cash_register.movement_created' }),
    );
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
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

  it('reopens append-only without deleting the prior closing evidence', async () => {
    const closed = {
      ...cashRegister,
      status: CashRegisterStatus.CLOSED,
      closedBy: user.sub,
      closedAt: new Date('2026-06-10T18:00:00Z'),
      closingAmountCents: 20_000,
      expectedCashCents: 20_000,
      differenceCents: 0,
      reopenCount: 0,
    };
    const { prisma, service } = createService(
      {
        cashRegister: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce(closed)
            .mockResolvedValueOnce(closed)
            .mockResolvedValueOnce(null),
          count: jest.fn().mockResolvedValue(1),
          update: jest.fn().mockResolvedValue({
            ...closed,
            status: CashRegisterStatus.OPEN,
            reopenCount: 1,
          }),
        },
      },
      { allowCashRegisterReopen: true },
    );

    await service.reopen(user as never, cashRegister.id);

    expect(prisma.cashRegister.update).toHaveBeenCalledWith({
      where: { id: cashRegister.id },
      data: expect.objectContaining({
        status: CashRegisterStatus.OPEN,
        reopenCount: { increment: 1 },
      }) as unknown,
    });
    expect(
      (prisma.cashMethodReconciliation as Record<string, unknown>).deleteMany,
    ).toBeUndefined();
    expect(
      (prisma.cashMovement as Record<string, unknown>).deleteMany,
    ).toBeUndefined();
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.cashRegister.update.mock.invocationCallOrder[0],
    );
  });

  it('serializes concurrent reopen attempts and increments only once', async () => {
    const closed = {
      ...cashRegister,
      status: CashRegisterStatus.CLOSED,
      closedBy: user.sub,
      closedAt: new Date('2026-06-10T18:00:00Z'),
      closingAmountCents: 20_000,
      expectedCashCents: 20_000,
      differenceCents: 0,
      reopenCount: 0,
    };
    let current: CashRegister = closed;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: closed.id }]),
      cashRegister: {
        findFirst: jest
          .fn()
          .mockImplementation(
            ({
              where,
            }: {
              where: { id?: string; status?: CashRegisterStatus };
            }) => {
              if (where.id) return Promise.resolve(current);
              return Promise.resolve(
                current.status === CashRegisterStatus.OPEN
                  ? { id: current.id }
                  : null,
              );
            },
          ),
        update: jest.fn().mockImplementation(() => {
          current = {
            ...current,
            status: CashRegisterStatus.OPEN,
            closedBy: null,
            closedAt: null,
            closingAmountCents: 0,
            expectedCashCents: null,
            differenceCents: null,
            reopenCount: current.reopenCount + 1,
          };
          return Promise.resolve(current);
        }),
      },
    };
    let transactionQueue = Promise.resolve();
    const transaction = jest
      .fn()
      .mockImplementation(
        (callback: (client: typeof tx) => Promise<unknown>) => {
          const result = transactionQueue.then(() => callback(tx));
          transactionQueue = result.then(
            () => undefined,
            () => undefined,
          );
          return result;
        },
      );
    const { service } = createService(
      {
        cashRegister: {
          findFirst: jest.fn().mockResolvedValue(closed),
          count: jest.fn().mockResolvedValue(1),
          update: jest.fn(),
        },
        $transaction: transaction,
      },
      { allowCashRegisterReopen: true },
    );
    jest
      .spyOn(service, 'calculateSummary')
      .mockResolvedValue({ cashRegister: current } as never);

    const results = await Promise.allSettled([
      service.reopen(user as never, closed.id),
      service.reopen(user as never, closed.id),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    expect(tx.cashRegister.update).toHaveBeenCalledTimes(1);
    expect(current.reopenCount).toBe(1);
  });
});
