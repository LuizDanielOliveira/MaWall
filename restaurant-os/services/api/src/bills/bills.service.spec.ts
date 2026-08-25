import {
  BillStatus,
  PaymentMethod,
  PaymentReversalKind,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { BillsService } from './bills.service';

describe('BillsService workflow guards', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  const bill = {
    id: 'bill-1',
    tenantId: user.tenantId,
    branchId: user.branchId,
    tableSessionId: 'session-1',
    status: BillStatus.OPEN,
    closedAt: null,
    session: {
      id: 'session-1',
      status: TableSessionStatus.OPEN,
      tableId: 'table-1',
      table: {
        id: 'table-1',
        status: TableStatus.OCCUPIED,
      },
      customer: null,
      events: [],
    },
    items: [],
    payments: [],
    splits: [],
  };

  function createService(
    overrides: Record<string, unknown> = {},
    settingOverrides: Record<string, unknown> = {},
    releaseOverrides: Record<string, unknown> = {},
  ) {
    const prisma = {
      bill: {
        findFirst: jest.fn().mockResolvedValue(bill),
      },
      order: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      externalPaymentRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      ...overrides,
    };
    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    };
    const domainEvents = {
      appendWithin: jest.fn().mockResolvedValue(undefined),
    };
    const idempotency = {
      run: jest.fn(
        ({
          handler,
        }: {
          handler: (command: { id: string }) => Promise<unknown>;
        }) => handler({ id: 'idempotency-command-1' }),
      ),
    };

    const service = new BillsService(
      prisma as never,
      audit as never,
      realtime as never,
      {
        getRegionalization: jest.fn().mockResolvedValue({
          branchId: user.branchId,
          tenantId: user.tenantId,
          locale: 'pt-BR',
          currency: 'BRL',
          timeZone: 'America/Sao_Paulo',
        }),
        ensureBranchSettings: jest.fn().mockResolvedValue({
          blockBillRequestWithPendingProduction: true,
          allowCourtesy: false,
          requireCourtesyReason: true,
          requireOpenCashRegisterForPayments: false,
          allowPartialPayments: true,
          allowOverpayment: false,
          serviceFeePercent: 10,
          ...settingOverrides,
        }),
      } as never,
      {} as never,
      {
        holdWithin: jest.fn(),
        // O estorno trava a entrada da carteira dentro da mesma transação: o
        // saldo dela é derivado deste lançamento compensatório.
        lockEntryForCompensation: jest.fn().mockResolvedValue(undefined),
      } as never,
      domainEvents as never,
      idempotency as never,
      {
        get: (key: string) => releaseOverrides[key],
      } as never,
    );

    return { audit, domainEvents, idempotency, prisma, realtime, service };
  }

  it('uses a permanent minimal domain journal for payment idempotency', async () => {
    const { idempotency, service } = createService();
    idempotency.run.mockResolvedValue({ id: bill.id, status: BillStatus.PAID });

    await service.registerPayment(
      user as never,
      bill.id,
      { method: PaymentMethod.PIX_EXTERNAL, amountCents: 2_000 },
      'payment-command-123',
    );

    expect(idempotency.run).toHaveBeenCalledTimes(1);
    const command = idempotency.run.mock.calls[0]?.[0] as {
      expiresAt: Date;
      serializeResult: (value: { id: string; secret: string }) => unknown;
      replayResult: () => Promise<unknown>;
      recoverResult: (command: { id: string }) => Promise<unknown>;
    };
    expect(command.expiresAt.toISOString()).toBe('9999-12-31T23:59:59.999Z');
    expect(
      command.serializeResult({ id: bill.id, secret: 'not-persisted' }),
    ).toEqual({ billId: bill.id });
    await expect(command.replayResult()).resolves.toMatchObject({
      id: bill.id,
    });
    await expect(
      command.recoverResult({ id: 'idempotency-command-1' }),
    ).resolves.toBeNull();
  });

  it.each([undefined, '', '   ', 'short', 'payment key with spaces'])(
    'rejects missing or malformed payment idempotency key %p',
    async (key) => {
      const { idempotency, service } = createService();

      await expect(
        service.registerPayment(
          user as never,
          bill.id,
          { method: PaymentMethod.PIX_EXTERNAL, amountCents: 2_000 },
          key,
        ),
      ).rejects.toThrow(/Idempotency-Key/);
      expect(idempotency.run).not.toHaveBeenCalled();
    },
  );

  it('aborts before the financial effect when reconciliation won the command lock', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      externalPaymentRecord: { create: jest.fn() },
      idempotencyKey: { updateMany: jest.fn() },
    };
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });

    await expect(
      service.registerPayment(
        user as never,
        bill.id,
        { method: PaymentMethod.PIX_EXTERNAL, amountCents: 2_000 },
        'payment-reconciled-first-001',
      ),
    ).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_COMMAND_NOT_EXECUTABLE' },
    });
    expect(tx.externalPaymentRecord.create).not.toHaveBeenCalled();
    expect(tx.idempotencyKey.updateMany).not.toHaveBeenCalled();
  });

  it('blocks requesting the bill while a draft order exists', async () => {
    const { service } = createService({
      order: {
        findFirst: jest.fn().mockResolvedValue({ id: 'order-1' }),
      },
    });

    await expect(
      service.requestPayment(user as never, bill.id, {}),
    ).rejects.toThrow('Existe um pedido em rascunho');
  });

  it('blocks requesting the bill while production is pending', async () => {
    const { service } = createService({
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({ id: 'ticket-1' }),
      },
    });

    await expect(
      service.requestPayment(user as never, bill.id, {}),
    ).rejects.toThrow('Existem itens em produção');
  });

  it('blocks payment before the bill is requested', async () => {
    const { service } = createService();

    await expect(
      service.registerPayment(
        user as never,
        bill.id,
        {
          method: 'PIX_EXTERNAL',
          amountCents: 1000,
        } as never,
        'payment-before-request-001',
      ),
    ).rejects.toThrow('Solicite a conta antes de registrar um pagamento');
  });

  /*
   * A ENV DO PIX VIROU 'false' EM 25/08/2026, e a mudanca e so de fixture.
   *
   * O caso pedia `PUBLIC_PIX_ONLINE: 'true'` e contava com a parede de catalogo
   * para derruba-lo em producao — a parede virou canario
   * (release-capabilities.ts), entao a recusa passa a vir da propria env. O que
   * este teste guarda nao mudou: a porta HUMANA de recebimento recusa o metodo
   * ANTES de tocar o banco, e nao depois. `PUBLIC_CARD_ONLINE` continua 'true'
   * de proposito — ali a parede segue de pe, e o caso do cartao ainda prova
   * que ela vence a env.
   */
  it.each([
    [PaymentMethod.PIX_ONLINE, 'Pix online', 'false'],
    [PaymentMethod.CARD_ONLINE, 'Cartao online', 'true'],
  ] as const)(
    'bloqueia %s no registro central quando a capacidade esta desligada',
    async (method, message, pixEnv) => {
      const { prisma, service } = createService(
        {
          bill: {
            findFirst: jest.fn().mockResolvedValue({
              ...bill,
              status: BillStatus.PAYMENT_REQUESTED,
            }),
          },
        },
        {},
        {
          NODE_ENV: 'production',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PIX_ONLINE: pixEnv,
          PUBLIC_CARD_ONLINE: 'true',
        },
      );

      expect(() => service.assertManualOnlinePaymentEnabled(method)).toThrow(
        message,
      );
      expect(prisma.bill.findFirst).not.toHaveBeenCalled();
    },
  );

  it('permite exercitar PIX_ONLINE fora de producao quando a capability esta ligada', async () => {
    const { service } = createService(
      {},
      {},
      {
        NODE_ENV: 'test',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PIX_ONLINE: 'true',
      },
    );

    await expect(
      Promise.resolve(
        service.assertManualOnlinePaymentEnabled(PaymentMethod.PIX_ONLINE),
      ),
    ).resolves.toBeUndefined();
  });

  it('nao bloqueia a convergencia interna de uma cobranca online ja paga', async () => {
    const { service } = createService(
      {},
      {},
      {
        NODE_ENV: 'production',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PIX_ONLINE: 'true',
      },
    );

    await expect(
      service.registerPayment(
        user as never,
        bill.id,
        { method: PaymentMethod.PIX_ONLINE, amountCents: 2_000 },
        'payment-pix-online-settlement-001',
      ),
    ).rejects.toThrow('Solicite a conta antes de registrar um pagamento');
  });

  it('blocks closing a bill before it is requested', async () => {
    const { service } = createService();

    await expect(service.close(user as never, bill.id, {})).rejects.toThrow(
      'Solicite a conta antes de fechá-la',
    );
  });

  it('blocks requesting a bill that already entered payment flow', async () => {
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
          session: {
            ...bill.session,
            table: {
              ...bill.session.table,
              status: TableStatus.WAITING_PAYMENT,
            },
          },
        }),
      },
    });

    await expect(
      service.requestPayment(user as never, bill.id, {}),
    ).rejects.toThrow('A conta já foi solicitada');
  });

  it.each([
    [BillStatus.CLOSED, new Date('2026-07-25T12:00:00.000Z')],
    [BillStatus.CANCELLED, null],
  ] as const)(
    'does not reopen a bill that became %s while resume waited for the lock',
    async (terminalStatus, closedAt) => {
      const resumableBill = {
        ...bill,
        status: BillStatus.PAYMENT_REQUESTED,
      };
      const terminalBill = {
        ...resumableBill,
        status: terminalStatus,
        closedAt,
        items: [],
        payments: [],
      };
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: bill.id }]),
        tableSession: {
          findFirst: jest.fn().mockResolvedValue({
            id: resumableBill.tableSessionId,
            status: TableSessionStatus.OPEN,
            tableId: resumableBill.session.tableId,
            table: {
              ...resumableBill.session.table,
              currentSessionId: resumableBill.tableSessionId,
            },
          }),
        },
        bill: {
          findUnique: jest.fn().mockResolvedValue(terminalBill),
          update: jest.fn(),
        },
        restaurantTable: { update: jest.fn() },
        tableStatusHistory: { create: jest.fn() },
        tableSessionEvent: { create: jest.fn() },
      };
      const { service } = createService({
        bill: {
          findFirst: jest.fn().mockResolvedValue(resumableBill),
        },
        $transaction: jest
          .fn()
          .mockImplementation(
            (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
          ),
      });

      await expect(service.resume(user as never, bill.id)).rejects.toThrow(
        'A conta mudou enquanto era retomada. Atualize e tente novamente.',
      );

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.tableSession.findFirst).not.toHaveBeenCalled();
      expect(tx.bill.findUnique).toHaveBeenCalled();
      expect(tx.bill.update).not.toHaveBeenCalled();
      expect(tx.restaurantTable.update).not.toHaveBeenCalled();
      expect(tx.tableSessionEvent.create).not.toHaveBeenCalled();
    },
  );

  it('records resume history from the table snapshot read under lock', async () => {
    const resumableBill = {
      ...bill,
      status: BillStatus.PAYMENT_REQUESTED,
      subtotalCents: 1_000,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 1_000,
      paidCents: 0,
    };
    const lockedBill = {
      ...resumableBill,
      items: [{ totalCents: 1_000 }],
      payments: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      bill: {
        findUnique: jest.fn().mockResolvedValue(lockedBill),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...lockedBill, ...data }),
        ),
      },
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: resumableBill.tableSessionId,
          status: TableSessionStatus.OPEN,
          tableId: resumableBill.session.tableId,
          table: {
            ...resumableBill.session.table,
            status: TableStatus.WAITING_PAYMENT,
            currentSessionId: resumableBill.tableSessionId,
          },
        }),
      },
      restaurantTable: {
        update: jest.fn().mockResolvedValue({
          ...resumableBill.session.table,
          status: TableStatus.OCCUPIED,
        }),
      },
      tableStatusHistory: { create: jest.fn().mockResolvedValue({}) },
      tableSessionEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue(resumableBill),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...resumableBill,
      status: BillStatus.OPEN,
    } as never);

    await service.resume(user as never, resumableBill.id);

    expect(tx.tableStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tableId: resumableBill.session.tableId,
        fromStatus: TableStatus.WAITING_PAYMENT,
        toStatus: TableStatus.OCCUPIED,
      }),
    });
    const lockTargets = tx.$queryRaw.mock.calls.map(
      ([query]) => (query as { values: unknown[] }).values[0],
    );
    expect(lockTargets).toEqual([
      resumableBill.id,
      resumableBill.session.tableId,
    ]);
  });

  it('locks bill before table and rejects payment request after a concurrent transfer', async () => {
    const requestableBill = {
      ...bill,
      status: BillStatus.OPEN,
      serviceFeeCents: 0,
      discountCents: 0,
      paidCents: 0,
    };
    const lockedBill = {
      ...requestableBill,
      items: [{ totalCents: 1_000 }],
      payments: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      bill: {
        findUnique: jest.fn().mockResolvedValue(lockedBill),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...lockedBill, ...data }),
        ),
      },
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: requestableBill.tableSessionId,
          status: TableSessionStatus.OPEN,
          tableId: 'table-moved',
          table: {
            id: 'table-moved',
            status: TableStatus.OCCUPIED,
            currentSessionId: requestableBill.tableSessionId,
          },
          bill: { id: requestableBill.id },
        }),
      },
      order: { findFirst: jest.fn() },
      kitchenTicket: { findFirst: jest.fn() },
      restaurantTable: { update: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue(requestableBill),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });

    await expect(
      service.requestPayment(user as never, requestableBill.id, {}),
    ).rejects.toThrow(
      'O atendimento mudou enquanto a conta era solicitada. Atualize e tente novamente.',
    );

    const lockTargets = tx.$queryRaw.mock.calls.map(
      ([query]) => (query as { values: unknown[] }).values[0],
    );
    expect(lockTargets).toEqual([
      requestableBill.id,
      requestableBill.session.tableId,
    ]);
    expect(tx.order.findFirst).not.toHaveBeenCalled();
    expect(tx.kitchenTicket.findFirst).not.toHaveBeenCalled();
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.tableStatusHistory.create).not.toHaveBeenCalled();
  });

  it('locks and revalidates the table before closing a paid dine-in bill', async () => {
    const paidBill = {
      ...bill,
      status: BillStatus.PAID,
      subtotalCents: 1_000,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 1_000,
      paidCents: 1_000,
      orderId: null,
      session: {
        ...bill.session,
        table: {
          ...bill.session.table,
          status: TableStatus.WAITING_PAYMENT,
        },
      },
    };
    const lockedBill = {
      ...paidBill,
      items: [{ totalCents: 1_000 }],
      payments: [
        {
          method: PaymentMethod.PIX_EXTERNAL,
          amountCents: 1_000,
          reversals: [],
        },
      ],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      bill: {
        findUnique: jest.fn().mockResolvedValue(lockedBill),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...lockedBill, ...data }),
        ),
      },
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: paidBill.tableSessionId,
          status: TableSessionStatus.OPEN,
          tableId: 'table-moved',
          table: {
            id: 'table-moved',
            status: TableStatus.OCCUPIED,
            currentSessionId: paidBill.tableSessionId,
          },
          bill: { id: paidBill.id },
        }),
      },
      orderItem: { findMany: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue(paidBill),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });

    await expect(service.close(user as never, paidBill.id, {})).rejects.toThrow(
      'O atendimento mudou enquanto a conta era fechada. Atualize e tente novamente.',
    );

    const lockTargets = tx.$queryRaw.mock.calls.map(
      ([query]) => (query as { values: unknown[] }).values[0],
    );
    expect(lockTargets).toEqual([paidBill.id, paidBill.session.tableId]);
    expect(tx.bill.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: BillStatus.CLOSED,
        }) as unknown,
      }),
    );
    expect(tx.orderItem.findMany).not.toHaveBeenCalled();
    expect(tx.tableSessionEvent.create).not.toHaveBeenCalled();
  });

  it('commits the AI receipt in the same transaction as requesting the bill', async () => {
    const lease = { executionId: 'execution-1', leaseToken: 'lease-1' };
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([
          {
            id: lease.executionId,
            status: 'EXECUTING',
            leaseToken: lease.leaseToken,
            leaseExpiresAt: new Date(Date.now() + 60_000),
            effectCommittedAt: null,
          },
        ])
        .mockResolvedValueOnce([{ id: bill.id }])
        .mockResolvedValueOnce([{ id: bill.session.tableId }]),
      bill: {
        findUnique: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.OPEN,
          serviceFeeCents: 0,
          discountCents: 0,
          paidCents: 0,
          items: [{ totalCents: 2_000 }],
          payments: [],
        }),
        update: jest.fn(({ data }: { data: { status: BillStatus } }) =>
          Promise.resolve({ ...bill, ...data }),
        ),
      },
      restaurantTable: {
        update: jest.fn().mockResolvedValue({
          ...bill.session.table,
          status: TableStatus.WAITING_PAYMENT,
        }),
      },
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: bill.tableSessionId,
          status: TableSessionStatus.OPEN,
          tableId: bill.session.tableId,
          table: {
            ...bill.session.table,
            currentSessionId: bill.tableSessionId,
          },
          bill: { id: bill.id },
        }),
      },
      order: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      tableStatusHistory: {
        create: jest.fn().mockResolvedValue({ id: 'history-1' }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
      aiActionExecution: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const { audit, domainEvents, service } = createService({
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...bill,
      status: BillStatus.PAYMENT_REQUESTED,
    } as never);

    await service.requestPayment(user as never, bill.id, {}, lease);

    expect(audit.createWithin.mock.lastCall?.[0]).toBe(tx);
    expect(audit.createWithin.mock.lastCall?.[1]).toEqual(
      expect.objectContaining({ userId: user.sub }),
    );
    expect(audit.createWithin.mock.lastCall?.[1]).not.toHaveProperty(
      'metadata.subjectUserId',
    );

    audit.createWithin.mockClear();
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
      .mockResolvedValueOnce([{ id: bill.id }])
      .mockResolvedValueOnce([{ id: bill.session.tableId }]);
    await service.requestPayment(
      { ...user, act: { sub: 'support-1' } } as never,
      bill.id,
      {},
      lease,
    );
    expect(audit.createWithin).toHaveBeenLastCalledWith(
      tx,
      expect.objectContaining({
        userId: 'support-1',
        metadata: { subjectUserId: user.sub },
      }),
    );
    expect(JSON.stringify(audit.createWithin.mock.calls)).not.toMatch(
      /token|password|@/i,
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(6);
    expect(tx.tableStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: bill.session.table.status,
        toStatus: TableStatus.WAITING_PAYMENT,
      }),
    });
    expect(domainEvents.appendWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        eventType: 'bill.payment_requested',
        causationId: lease.executionId,
      }),
    );
    expect(tx.aiActionExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: lease.executionId,
          leaseToken: lease.leaseToken,
          effectCommittedAt: null,
        }) as unknown,
      }),
    );
  });

  it('builds an item split from the locked bill snapshot', async () => {
    const outerBill = {
      ...bill,
      status: BillStatus.PAYMENT_REQUESTED,
      totalCents: 1_000,
      paidCents: 0,
      items: [
        {
          id: 'item-1',
          nameSnapshot: 'Cafe',
          quantity: 2,
          totalCents: 1_000,
        },
      ],
      payments: [],
      splits: [],
    };
    const lockedBill = {
      ...outerBill,
      subtotalCents: 1_500,
      totalCents: 1_500,
      serviceFeeCents: 0,
      discountCents: 0,
      items: [
        {
          id: 'item-1',
          nameSnapshot: 'Cafe',
          quantity: 3,
          totalCents: 1_500,
        },
      ],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: bill.id }]),
      bill: {
        findUnique: jest.fn().mockResolvedValue(lockedBill),
        findFirst: jest.fn().mockResolvedValue(lockedBill),
        update: jest.fn().mockResolvedValue(lockedBill),
      },
      paymentCharge: { count: jest.fn().mockResolvedValue(0) },
      billSplit: {
        deleteMany: jest.fn(),
        create: jest.fn(),
      },
    };
    const { service } = createService({
      bill: { findFirst: jest.fn().mockResolvedValue(outerBill) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });

    await expect(
      service.split(user as never, bill.id, {
        mode: 'BY_ITEM',
        groups: [
          { name: 'A', items: [{ billItemId: 'item-1', quantity: 1 }] },
          { name: 'B', items: [{ billItemId: 'item-1', quantity: 1 }] },
        ],
      } as never),
    ).rejects.toThrow('integralmente alocado');
    expect(tx.billSplit.deleteMany).not.toHaveBeenCalled();
  });

  it('links a registered payment to the open cash register', async () => {
    const payment = {
      id: 'payment-1',
      method: PaymentMethod.PIX_EXTERNAL,
      amountCents: 2_000,
      // O calculo do pago abate estorno por pagamento. Lista vazia = nenhum
      // estorno; ausente quebrava a soma em vez de somar errado.
      reversals: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'cash-1' }]),
      bill: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            ...bill,
            status: BillStatus.PAYMENT_REQUESTED,
            serviceFeeCents: 0,
            discountCents: 0,
            items: [{ totalCents: 2_000 }],
            payments: [],
          })
          .mockResolvedValueOnce({
            ...bill,
            status: BillStatus.PAYMENT_REQUESTED,
            serviceFeeCents: 0,
            discountCents: 0,
            items: [{ totalCents: 2_000 }],
            payments: [payment],
          }),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({
            ...bill,
            ...data,
          }),
        ),
      },
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({ id: 'cash-1' }),
      },
      externalPaymentRecord: {
        create: jest.fn().mockResolvedValue(payment),
      },
      // Conta sem divisao: o pagamento abate o total inteiro. O servico
      // consulta a contagem de quinhoes para escolher entre abater o split e
      // abater a conta, entao o zero aqui e o que caracteriza este cenario.
      billSplit: { count: jest.fn().mockResolvedValue(0) },
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(null) },
      idempotencyKey: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
    };
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...bill,
      status: BillStatus.PAID,
    } as never);

    await service.registerPayment(
      user as never,
      bill.id,
      {
        method: PaymentMethod.PIX_EXTERNAL,
        amountCents: 2_000,
      },
      'payment-happy-path-001',
    );

    // `objectContaining` TAMBEM no topo: o que este teste prova e o vinculo do
    // pagamento ao caixa aberto e a chave de idempotencia. Fixar o objeto de
    // chamada inteiro fazia a assercao reprovar quando o servico passou a pedir
    // um `select` — mudanca que nao toca em nada do que esta sendo verificado.
    expect(tx.externalPaymentRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          cashRegisterId: 'cash-1',
          idempotencyKeyId: 'idempotency-command-1',
          method: PaymentMethod.PIX_EXTERNAL,
          amountCents: 2_000,
        }) as unknown,
      }),
    );
    expect(tx.idempotencyKey.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'idempotency-command-1',
          status: 'IN_PROGRESS',
        }) as unknown,
        data: expect.objectContaining({
          status: 'COMPLETED',
          response: { billId: bill.id },
        }) as unknown,
      }),
    );
  });

  it('credits only the remaining amount and records cash change', async () => {
    const payment = {
      id: 'payment-change',
      method: PaymentMethod.CASH,
      amountCents: 2_000,
      tenderedCents: 2_500,
      changeCents: 500,
      reversals: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'cash-1' }]),
      bill: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            ...bill,
            status: BillStatus.PAYMENT_REQUESTED,
            serviceFeeCents: 0,
            discountCents: 0,
            items: [{ totalCents: 2_000 }],
            payments: [],
          })
          .mockResolvedValueOnce({
            ...bill,
            status: BillStatus.PAYMENT_REQUESTED,
            serviceFeeCents: 0,
            discountCents: 0,
            items: [{ totalCents: 2_000 }],
            payments: [payment],
          }),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ ...bill, ...data }),
          ),
      },
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({ id: 'cash-1' }),
      },
      externalPaymentRecord: { create: jest.fn().mockResolvedValue(payment) },
      billSplit: { count: jest.fn().mockResolvedValue(0) },
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(null) },
      idempotencyKey: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
    };
    const { service } = createService(
      {
        bill: {
          findFirst: jest.fn().mockResolvedValue({
            ...bill,
            status: BillStatus.PAYMENT_REQUESTED,
            totalCents: 2_000,
            paidCents: 0,
          }),
        },
        $transaction: jest
          .fn()
          .mockImplementation(
            (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
          ),
      },
      { allowOverpayment: true },
    );
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue({ ...bill, status: BillStatus.PAID } as never);

    await service.registerPayment(
      user as never,
      bill.id,
      {
        method: PaymentMethod.CASH,
        amountCents: 2_500,
      },
      'payment-cash-change-001',
    );

    // Mesma razao do teste anterior: aqui o contrato e "credita so o devido e
    // registra o troco", nao a forma exata da chamada ao Prisma.
    expect(tx.externalPaymentRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amountCents: 2_000,
          idempotencyKeyId: 'idempotency-command-1',
          tenderedCents: 2_500,
          changeCents: 500,
        }) as unknown,
      }),
    );
  });

  it('serializes concurrent payments and credits the bill only once', async () => {
    const sharedPayments: Array<{
      id: string;
      method: PaymentMethod;
      amountCents: number;
      tenderedCents: number;
      changeCents: number;
    }> = [];
    let sharedStatus: BillStatus = BillStatus.PAYMENT_REQUESTED;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked-row' }]),
      bill: {
        findUnique: jest.fn().mockImplementation(() =>
          Promise.resolve({
            ...bill,
            status: sharedStatus,
            serviceFeeCents: 0,
            discountCents: 0,
            items: [{ totalCents: 2_000 }],
            payments: [...sharedPayments],
          }),
        ),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: { status?: BillStatus } }) => {
            sharedStatus = data.status ?? sharedStatus;
            return Promise.resolve({
              ...bill,
              ...data,
              status: sharedStatus,
            });
          }),
      },
      externalPaymentRecord: {
        create: jest
          .fn()
          .mockImplementation(
            ({
              data,
            }: {
              data: Omit<(typeof sharedPayments)[number], 'id'>;
            }) => {
              const payment = {
                id: `payment-${sharedPayments.length + 1}`,
                method: data.method,
                amountCents: data.amountCents,
                tenderedCents: data.tenderedCents,
                changeCents: data.changeCents,
                reversals: [],
              };
              sharedPayments.push(payment);
              return Promise.resolve(payment);
            },
          ),
      },
      billSplit: { count: jest.fn().mockResolvedValue(0) },
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(null) },
      idempotencyKey: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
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
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
        }),
      },
      $transaction: transaction,
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...bill,
      status: BillStatus.PAID,
    } as never);

    const results = await Promise.allSettled([
      service.registerPayment(
        user as never,
        bill.id,
        {
          method: PaymentMethod.PIX_EXTERNAL,
          amountCents: 2_000,
        },
        'payment-concurrent-001',
      ),
      service.registerPayment(
        user as never,
        bill.id,
        {
          method: PaymentMethod.PIX_EXTERNAL,
          amountCents: 2_000,
        },
        'payment-concurrent-002',
      ),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    expect(sharedPayments).toHaveLength(1);
    expect(sharedPayments[0].amountCents).toBe(2_000);
  });

  it('rechecks reversal idempotency after the bill lock', async () => {
    const reversal = {
      id: 'reversal-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      billId: bill.id,
      paymentId: 'payment-1',
      kind: PaymentReversalKind.VOID,
      amountCents: 1_000,
      reason: 'Pagamento duplicado',
      providerReference: null,
      idempotencyKey: 'reversal-concurrent-001',
      createdBy: user.sub,
      createdAt: new Date(),
    };
    let persistedReversal: typeof reversal | null = null;
    const payment = {
      id: 'payment-1',
      billId: bill.id,
      billSplitId: null,
      method: PaymentMethod.CASH,
      amountCents: 1_000,
      reversals: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: bill.id }]),
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          status: BillStatus.PAYMENT_REQUESTED,
          closedAt: null,
        }),
        findUnique: jest.fn().mockImplementation(() =>
          Promise.resolve({
            ...bill,
            status: BillStatus.PAYMENT_REQUESTED,
            serviceFeeCents: 0,
            discountCents: 0,
            items: [{ totalCents: 1_000 }],
            payments: persistedReversal
              ? [{ ...payment, reversals: [persistedReversal] }]
              : [payment],
          }),
        ),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({
            ...bill,
            ...data,
          }),
        ),
      },
      externalPaymentRecord: {
        findFirst: jest.fn().mockImplementation(() =>
          Promise.resolve({
            ...payment,
            reversals: persistedReversal ? [persistedReversal] : [],
          }),
        ),
      },
      paymentReversal: {
        findFirst: jest
          .fn()
          .mockImplementation(() => Promise.resolve(persistedReversal)),
        create: jest.fn().mockImplementation(() => {
          persistedReversal = reversal;
          return Promise.resolve(reversal);
        }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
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
    const { audit, service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
        }),
      },
      paymentReversal: {
        // Deliberately stale preflight: only the in-transaction check sees the
        // first writer after the row lock.
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $transaction: transaction,
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...bill,
      status: BillStatus.PAYMENT_REQUESTED,
    } as never);

    const results = await Promise.allSettled([
      service.reversePayment(
        user as never,
        bill.id,
        payment.id,
        {
          kind: PaymentReversalKind.VOID,
          amountCents: 1_000,
          reason: 'Pagamento duplicado',
        },
        reversal.idempotencyKey,
      ),
      service.reversePayment(
        user as never,
        bill.id,
        payment.id,
        {
          kind: PaymentReversalKind.VOID,
          amountCents: 1_000,
          reason: 'Pagamento duplicado',
        },
        reversal.idempotencyKey,
      ),
    ]);

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    expect(tx.paymentReversal.create).toHaveBeenCalledTimes(1);
    expect(audit.createWithin).toHaveBeenCalledTimes(1);
    expect(audit.createWithin.mock.calls[0]?.[0]).toBe(tx);
  });
});
