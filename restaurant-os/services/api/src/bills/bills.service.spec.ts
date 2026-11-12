import {
  BillStatus,
  PaymentMethod,
  PaymentReversalKind,
  Prisma,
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

  it.each(['findOne', 'findBySession'] as const)(
    '%s exposes the persisted refund outcome without changing the original capture',
    async (method) => {
      const refundIntent = {
        status: 'SUCCEEDED',
        outcome: 'REFUNDED',
        providerConfirmedAt: new Date('2026-09-23T02:56:39Z'),
        providerRefundedCents: 100,
      };
      const { service, prisma } = createService();
      prisma.bill.findFirst.mockResolvedValue({
        ...bill,
        paymentCharges: [{ id: 'charge-1', status: 'SETTLED', refundIntent }],
      });

      const result = await service[method](user as never, 'target-1');

      const calls = prisma.bill.findFirst.mock.calls as [
        Prisma.BillFindFirstArgs,
      ][];
      const query = calls[0]?.[0];
      expect(query?.where).toEqual({
        [method === 'findOne' ? 'id' : 'tableSessionId']: 'target-1',
        tenantId: user.tenantId,
        branchId: user.branchId,
      });
      const charges = query?.include?.paymentCharges;
      expect(charges).toBeTruthy();
      if (!charges || typeof charges === 'boolean')
        throw new Error('Missing charge projection');
      expect(charges.select?.refundIntent).toEqual({
        select: {
          status: true,
          outcome: true,
          providerConfirmedAt: true,
          providerRefundedCents: true,
        },
      });
      expect(result.paymentCharges).toEqual([
        { id: 'charge-1', status: 'SETTLED', refundIntent },
      ]);
    },
  );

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

  it('refuses a second payment on a bill that is already paid', async () => {
    const { service } = createService({
      bill: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ ...bill, status: 'PAID', paidCents: 1000 }),
      },
    });

    await expect(
      service.registerPayment(
        user as never,
        bill.id,
        {
          method: 'CASH',
          amountCents: 1000,
        } as never,
        'payment-after-paid-001',
      ),
    ).rejects.toThrow('Esta conta já está paga');
  });

  /*
   * AS DUAS ENVS VIRARAM 'false', UMA DE CADA VEZ, E POR MOTIVOS IGUAIS.
   *
   * Em 25/08/2026 foi a do Pix: o caso pedia `PUBLIC_PIX_ONLINE: 'true'` e
   * contava com a parede de catalogo para derruba-lo em producao. A parede
   * virou canario e a recusa passou a vir da propria env. Na epoca ficou
   * escrito aqui que `PUBLIC_CARD_ONLINE` continuava 'true' de proposito,
   * "porque ali a parede segue de pe".
   *
   * Em 26/08/2026 ela nao segue mais: o dono aprovou BLK-CARD-001 e o cartao
   * saiu da lista (ver docs/releases/cartao-online-decisao-do-dono-2026-08-26.md).
   * O caso do cartao virou o unico vermelho da suite inteira — e virou pelo
   * motivo certo, porque ele afirmava exatamente a parede que acabou de cair.
   *
   * O QUE ESTE TESTE GUARDA NAO MUDOU NAS DUAS VEZES: a porta HUMANA de
   * recebimento recusa o metodo ANTES de tocar o banco, e nao depois. Um garcom
   * nao anota "cartao online" numa comanda quando o trilho esta desligado — e
   * se anotasse, fecharia a conta como paga sem dinheiro nenhum em lugar nenhum.
   * O que mudou foi so DE ONDE vem a recusa: do catalogo para a env.
   */
  it.each([
    [PaymentMethod.PIX_ONLINE, 'Pix online', 'false', 'true'],
    [PaymentMethod.CARD_ONLINE, 'Cartao online', 'true', 'false'],
  ] as const)(
    'bloqueia %s no registro central quando a capacidade esta desligada',
    async (method, message, pixEnv, cardEnv) => {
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
          PUBLIC_CARD_ONLINE: cardEnv,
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
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(null) },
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

  /*
   * Auditoria de testes (item 12, fase 2, continuacao): a mesa que SAIU de
   * "aguardando pagamento" (consumo retomado por outro garcom) recusa o
   * fechamento mesmo na mesma mesa e sessao — antes so o texto
   * `currentSession.table.status !== TableStatus.WAITING_PAYMENT` era
   * procurado (waiter-backend-concurrency-contract).
   */
  it('refuses to close when the locked table is no longer waiting for payment', async () => {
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
        table: { ...bill.session.table, status: TableStatus.WAITING_PAYMENT },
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
          tableId: paidBill.session.tableId,
          table: {
            id: paidBill.session.tableId,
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
      bill: { findFirst: jest.fn().mockResolvedValue(paidBill) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });

    await expect(service.close(user as never, paidBill.id, {})).rejects.toThrow(
      'O atendimento mudou enquanto a conta era fechada. Atualize e tente novamente.',
    );
    expect(tx.bill.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: BillStatus.CLOSED,
        }) as unknown,
      }),
    );
    expect(tx.tableSessionEvent.create).not.toHaveBeenCalled();
  });

  it('refuses to resume when the locked table already belongs to another session', async () => {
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
            currentSessionId: 'session-other',
          },
        }),
      },
      restaurantTable: { update: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const { service } = createService({
      bill: { findFirst: jest.fn().mockResolvedValue(resumableBill) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    });

    await expect(
      service.resume(user as never, resumableBill.id),
    ).rejects.toThrow(
      'O atendimento mudou enquanto a conta era retomada. Atualize e tente novamente.',
    );
    expect(tx.bill.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: BillStatus.OPEN }) as unknown,
      }),
    );
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
  });

  it('commits the AI receipt in the same transaction as requesting the bill', async () => {
    const lease = { executionId: 'execution-1', leaseToken: 'lease-1' };
    const tx = {
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(null) },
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
      paymentCharge: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
      },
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
      // Legacy direct-payment scenario: no waiter receipts await review.
      billReceiptDeclaration: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: null } }),
      },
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
      paymentCharge: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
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
      // Legacy direct-payment scenario: no waiter receipts await review.
      billReceiptDeclaration: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: null } }),
      },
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
      paymentCharge: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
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
      // Legacy direct-payment scenario: no waiter receipts await review.
      billReceiptDeclaration: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: null } }),
      },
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
      paymentCharge: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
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

  /*
   * A PORTA HUMANA NAO EMITE COBRANCA NA MAQUININHA — enquanto o trilho estiver
   * fechado, e ela abre junto com ele.
   *
   * O valor novo entra no enum e a tela de conta passaria a aceita-lo como
   * qualquer outro: o garcom toca "Debito", a conta fecha como PAGA, e o
   * dinheiro nao esta em lugar nenhum — nao na gaveta (o valor esta fora de
   * `reconciliationMethods`) e nao no extrato do provedor, porque cobranca
   * nenhuma foi criada. Diferenca de gaveta o operador procura; conta paga com
   * dinheiro que nunca existiu ninguem procura.
   *
   * A recusa consulta `TERMINAL_PAYMENTS`, simetrica as duas de cima. Os tres
   * casos abaixo cobrem as tres situacoes que existem de verdade, e a ordem
   * importa para ler: hoje, producao, e o dia seguinte a certificacao.
   */
  it.each([
    PaymentMethod.CARD_TERMINAL_CREDIT,
    PaymentMethod.CARD_TERMINAL_DEBIT,
  ])('recusa %s enquanto o trilho da maquininha estiver fechado', (method) => {
    const { service } = createService(
      {},
      {},
      {
        NODE_ENV: 'test',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_CARD_ONLINE: 'true',
      },
    );

    // Ligar todos os OUTROS trilhos e parte da prova: nenhuma chave vizinha
    // abre esta porta por tabela.
    expect(() => service.assertManualOnlinePaymentEnabled(method)).toThrow(
      'Cartao na maquininha indisponivel',
    );
  });

  it.each([
    PaymentMethod.CARD_TERMINAL_CREDIT,
    PaymentMethod.CARD_TERMINAL_DEBIT,
  ])('recusa %s em PRODUCAO mesmo com a chave ligada por escrito', (method) => {
    /*
     * A parede beta de BLK-TEF-001. Configurar `TERMINAL_PAYMENTS=true` num
     * processo de producao nao abre nada: `resolveReleaseCapabilities` resolve
     * `false` para toda capacidade daquela lista, e o preflight ainda recusa o
     * boot nomeando a contradicao. Este caso e o que impede alguem "destravar"
     * o trilho por variavel de ambiente antes do hardware existir.
     */
    const { service } = createService(
      {},
      {},
      {
        NODE_ENV: 'production',
        TERMINAL_PAYMENTS: 'true',
      },
    );

    expect(() => service.assertManualOnlinePaymentEnabled(method)).toThrow(
      'Cartao na maquininha indisponivel',
    );
  });

  it.each([
    PaymentMethod.CARD_TERMINAL_CREDIT,
    PaymentMethod.CARD_TERMINAL_DEBIT,
  ])('deixa passar %s quando o trilho estiver certificado', (method) => {
    /*
     * O dia seguinte a BLK-TEF-001 fechar. A porta humana precisa abrir junto,
     * e nao continuar fechada por uma linha que ninguem lembraria de procurar:
     * quando a maquininha estiver em producao, um pagamento que o sistema
     * perdeu (cobranca criada, resposta perdida, dinheiro na conta) so entra na
     * comanda por aqui.
     */
    const { service } = createService(
      {},
      {},
      {
        NODE_ENV: 'test',
        TERMINAL_PAYMENTS: 'true',
      },
    );

    expect(() =>
      service.assertManualOnlinePaymentEnabled(method),
    ).not.toThrow();
  });

  it('a recusa da maquininha nao respinga nos metodos da casa', () => {
    const { service } = createService({}, {}, { NODE_ENV: 'test' });

    // Sem esta assercao, "fechar a porta" poderia ter fechado o turno de todo
    // mundo — que e a regressao mais cara que uma parede pode causar.
    for (const method of [
      PaymentMethod.CASH,
      PaymentMethod.CREDIT_MACHINE,
      PaymentMethod.DEBIT_MACHINE,
      PaymentMethod.PIX_EXTERNAL,
      PaymentMethod.VOUCHER,
      PaymentMethod.COURTESY,
    ]) {
      expect(() =>
        service.assertManualOnlinePaymentEnabled(method),
      ).not.toThrow();
    }
  });

  /*
   * ESTORNO DE CARTAO DA MAQUININHA EXIGE O COMPROVANTE DO PROVEDOR.
   *
   * O comprovante EXISTE e tem NSU — e por isso exigi-lo custa nada. Sem a
   * exigencia, o estorno acontece so no razao: a conta fecha aqui e o cliente
   * continua vendo a cobranca na fatura. O passo seguinte dele e o chargeback,
   * que custa taxa e reputacao na adquirente, e ai ja nao ha o que conciliar.
   */
  it.each([
    PaymentMethod.CARD_TERMINAL_CREDIT,
    PaymentMethod.CARD_TERMINAL_DEBIT,
  ])('estorno manual de %s sem NSU do provedor e recusado', async (method) => {
    const payment = {
      id: 'payment-terminal',
      billId: bill.id,
      billSplitId: null,
      method,
      amountCents: 4_000,
      reversals: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: bill.id }]),
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          status: BillStatus.PAYMENT_REQUESTED,
          closedAt: null,
        }),
      },
      paymentReversal: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      externalPaymentRecord: {
        findFirst: jest.fn().mockResolvedValue(payment),
      },
    };
    const { service } = createService({
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
        }),
      },
      paymentReversal: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          Promise.resolve(callback(tx)),
        ),
    });

    await expect(
      service.reversePayment(
        user as never,
        bill.id,
        payment.id,
        {
          kind: PaymentReversalKind.VOID,
          amountCents: 4_000,
          reason: 'Cliente desistiu',
        },
        'reversal-terminal-sem-nsu',
      ),
    ).rejects.toThrow('NSU');
    expect(tx.paymentReversal.create).not.toHaveBeenCalled();
  });

  it('estorno de dinheiro continua sem exigir comprovante de provedor', async () => {
    // O contraponto: `CASH` nao tem provedor nenhum, e exigir NSU dele
    // travaria o troco de uma cobranca em duplicidade no balcao.
    const payment = {
      id: 'payment-cash',
      billId: bill.id,
      billSplitId: null,
      method: PaymentMethod.CASH,
      amountCents: 4_000,
      reversals: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: bill.id }]),
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          status: BillStatus.PAYMENT_REQUESTED,
          closedAt: null,
        }),
        findUnique: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
          serviceFeeCents: 0,
          discountCents: 0,
          items: [{ totalCents: 4_000 }],
          payments: [payment],
        }),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ ...bill, ...data }),
          ),
      },
      paymentReversal: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'reversal-cash',
          billId: bill.id,
          paymentId: payment.id,
          amountCents: 4_000,
        }),
      },
      externalPaymentRecord: {
        findFirst: jest.fn().mockResolvedValue(payment),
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
      paymentReversal: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          Promise.resolve(callback(tx)),
        ),
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...bill,
      status: BillStatus.PAYMENT_REQUESTED,
    } as never);

    await service.reversePayment(
      user as never,
      bill.id,
      payment.id,
      {
        kind: PaymentReversalKind.VOID,
        amountCents: 4_000,
        reason: 'Cobranca em duplicidade',
      },
      'reversal-cash-001',
    );

    expect(tx.paymentReversal.create).toHaveBeenCalledTimes(1);
  });

  /*
   * ESTORNOS SE SOMAM: o saldo reversivel e o pagamento MENOS o que ja foi
   * estornado dele. Sem isto, dois estornos parciais de R$ 30 num pagamento de
   * R$ 40 devolveriam R$ 60 — a gaveta paga a diferenca. Nenhum teste prendia
   * a soma (mutante B5 da auditoria de testes, 10/10/2026): o unico caso de
   * teto media um estorno maior que o pagamento inteiro.
   */
  function cashPaymentWithEarlierReversal() {
    const payment = {
      id: 'payment-cash-parcial',
      billId: bill.id,
      billSplitId: null,
      method: PaymentMethod.CASH,
      amountCents: 4_000,
      reversals: [{ id: 'reversal-anterior', amountCents: 3_000 }],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: bill.id }]),
      bill: {
        findFirst: jest.fn().mockResolvedValue({
          status: BillStatus.PAYMENT_REQUESTED,
          closedAt: null,
        }),
        findUnique: jest.fn().mockResolvedValue({
          ...bill,
          status: BillStatus.PAYMENT_REQUESTED,
          serviceFeeCents: 0,
          discountCents: 0,
          items: [{ totalCents: 4_000 }],
          payments: [payment],
        }),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ ...bill, ...data }),
          ),
      },
      paymentReversal: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'reversal-nova',
          billId: bill.id,
          paymentId: payment.id,
          amountCents: 1_000,
        }),
      },
      externalPaymentRecord: {
        findFirst: jest.fn().mockResolvedValue(payment),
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
      paymentReversal: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          Promise.resolve(callback(tx)),
        ),
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...bill,
      status: BillStatus.PAYMENT_REQUESTED,
    } as never);
    const reverse = (amountCents: number, key: string) =>
      service.reversePayment(
        user as never,
        bill.id,
        payment.id,
        {
          kind: PaymentReversalKind.VOID,
          amountCents,
          reason: 'Troco devolvido em partes',
        },
        key,
      );
    return { tx, reverse };
  }

  it('estorno que passa do saldo depois de um estorno anterior e recusado', async () => {
    const { tx, reverse } = cashPaymentWithEarlierReversal();

    await expect(reverse(1_500, 'reversal-parcial-002')).rejects.toThrow(
      'Estorno excede o saldo reversivel',
    );
    expect(tx.paymentReversal.create).not.toHaveBeenCalled();
  });

  it('estorno do saldo exato que sobrou depois de um estorno anterior passa', async () => {
    const { tx, reverse } = cashPaymentWithEarlierReversal();

    await reverse(1_000, 'reversal-parcial-003');

    expect(tx.paymentReversal.create).toHaveBeenCalledTimes(1);
  });

  /*
   * "MAQUININHA" TEM DE ACHAR AS DUAS MAQUININHAS.
   *
   * A busca da lista de contas nao e um filtro tecnico: e o operador digitando a
   * palavra que ele usa para o aparelho. Se 'maquininha' so estivesse nos dois
   * valores novos, quem procurasse a venda cobrada na maquininha da OUTRA
   * adquirente — a que ele mesmo digitou — nao acharia nada, e a palavra
   * generica passaria a significar um trilho so. Quem precisa separar digita
   * "point" ou "mercado pago", e ai sim a busca estreita.
   */
  it('saldo em aberto soma o restante de toda conta viva, sem janela, e separa o pago a mais', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { status: BillStatus.OPEN, totalCents: 10_000, paidCents: 0 },
      { status: BillStatus.PAYMENT_REQUESTED, totalCents: 5_000, paidCents: 0 },
      {
        status: BillStatus.PARTIALLY_PAID,
        totalCents: 8_000,
        paidCents: 3_000,
      },
      // Pago acima do total: nao e "resta zero", e dinheiro a devolver.
      {
        status: BillStatus.PARTIALLY_PAID,
        totalCents: 2_000,
        paidCents: 2_500,
      },
    ]);
    const { service } = createService({ bill: { findMany } });

    const saldo = await service.outstanding(user as never);

    expect(saldo.owedCents).toBe(10_000 + 5_000 + 5_000);
    expect(saldo.overpaidCents).toBe(500);
    expect(saldo.counts).toEqual({
      open: 1,
      paymentRequested: 1,
      partiallyPaid: 2,
    });
    expect(typeof saldo.measuredAt).toBe('string');

    const [{ where }] = findMany.mock.calls[0] as [
      { where: Record<string, unknown> },
    ];
    // Escopo de tenant e filial, os tres estados vivos, e NENHUM recorte de data.
    expect(where).toEqual({
      tenantId: user.tenantId,
      branchId: user.branchId,
      status: {
        in: [
          BillStatus.OPEN,
          BillStatus.PAYMENT_REQUESTED,
          BillStatus.PARTIALLY_PAID,
        ],
      },
    });
    expect('createdAt' in where).toBe(false);
  });

  /*
   * "FECHADAS NO PERIODO" CONTAVA AS ABERTAS NO PERIODO.
   *
   * `from`/`to` filtram `createdAt`. O painel rotulava a contagem como
   * "fechadas no periodo", entao uma conta aberta ontem e fechada hoje sumia
   * do relatorio do dia, e uma aberta hoje e fechada amanha ja aparecia hoje.
   * O dono fecha o caixa com um numero que nao e o que ele pensa que e.
   *
   * Trocar o significado de `from`/`to` nao resolve: destroi. `closedAt` e
   * anulavel, e `gte` sobre coluna nula EXCLUI toda conta viva — a fila
   * inteira desapareceria. Por isso a janela de fechamento e um parametro
   * NOVO, e os dois convivem.
   */
  function servicoDeLista() {
    const { prisma, service } = createService({
      bill: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn().mockResolvedValue([[], 0]),
    });
    const onde = () =>
      (
        (prisma.bill as unknown as { findMany: jest.Mock }).findMany.mock
          .calls[0] as [{ where: Record<string, unknown> }]
      )[0].where;
    return { service, onde };
  }

  it('closedFrom filtra pelo fechamento e NAO toca a janela de abertura', async () => {
    const { service, onde } = servicoDeLista();
    await service.findAll(
      user as never,
      {
        closedFrom: '2026-09-17T00:00:00.000Z',
      } as never,
    );
    const where = onde();
    expect(where.closedAt).toEqual({
      gte: new Date('2026-09-17T00:00:00.000Z'),
    });
    expect('createdAt' in where).toBe(false);
  });

  it('from continua filtrando pela abertura, sem tocar o fechamento', async () => {
    const { service, onde } = servicoDeLista();
    await service.findAll(
      user as never,
      {
        from: '2026-09-17T00:00:00.000Z',
      } as never,
    );
    const where = onde();
    expect(where.createdAt).toEqual({
      gte: new Date('2026-09-17T00:00:00.000Z'),
    });
    expect('closedAt' in where).toBe(false);
  });

  it('scope live traz a fila inteira; scope closed traz so o historico', async () => {
    const vivo = servicoDeLista();
    await vivo.service.findAll(user as never, { scope: 'live' } as never);
    expect(vivo.onde().status).toEqual({
      in: [
        BillStatus.OPEN,
        BillStatus.PAYMENT_REQUESTED,
        BillStatus.PARTIALLY_PAID,
        BillStatus.PAID,
      ],
    });

    const fechado = servicoDeLista();
    await fechado.service.findAll(user as never, { scope: 'closed' } as never);
    expect(fechado.onde().status).toEqual({
      in: [BillStatus.CLOSED, BillStatus.CANCELLED],
    });
  });

  it('status explicito vence o scope, para nenhum chamador de hoje mudar', async () => {
    const { service, onde } = servicoDeLista();
    await service.findAll(
      user as never,
      {
        scope: 'live',
        status: BillStatus.OPEN,
      } as never,
    );
    expect(onde().status).toBe(BillStatus.OPEN);
  });

  /*
   * A RELACAO ENTRE A FILA E O NUMERO DO TOPO, ESCRITA.
   *
   * O heroi da tela soma o que `outstanding()` considera devido. Se a fila
   * (`scope: live`) deixasse de conter algum desses estados, a soma da tela e
   * o numero do topo passariam a contar historias diferentes — e ninguem
   * perceberia, porque as duas continuariam "funcionando".
   */
  it('a fila contem todo estado que compoe o saldo devido', async () => {
    const vivo = servicoDeLista();
    await vivo.service.findAll(user as never, { scope: 'live' } as never);
    const daFila = (vivo.onde().status as { in: BillStatus[] }).in;
    for (const estado of [
      BillStatus.OPEN,
      BillStatus.PAYMENT_REQUESTED,
      BillStatus.PARTIALLY_PAID,
    ]) {
      expect(daFila).toContain(estado);
    }
  });

  /*
   * Emparelhar `closedFrom` com `scope: 'live'` devolve VAZIO por construcao:
   * conta viva tem `closedAt` nulo. O teste existe para que ninguem "conserte"
   * isso afrouxando o filtro — a combinacao e uma pergunta sem resposta, nao
   * um defeito.
   */
  it('closedFrom com scope live e vazio por construcao, e isso e correto', async () => {
    const { service, onde } = servicoDeLista();
    await service.findAll(
      user as never,
      {
        scope: 'live',
        closedFrom: '2026-09-17T00:00:00.000Z',
      } as never,
    );
    const where = onde();
    expect(where.closedAt).toEqual({
      gte: new Date('2026-09-17T00:00:00.000Z'),
    });
    expect((where.status as { in: BillStatus[] }).in).not.toContain(
      BillStatus.CLOSED,
    );
  });

  it('busca por "maquininha" alcanca os quatro metodos de aparelho', async () => {
    const { prisma, service } = createService({
      bill: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn().mockResolvedValue([[], 0]),
    });

    await service.findAll(user as never, { search: 'maquininha' } as never);

    const [{ where }] = (prisma.bill as unknown as { findMany: jest.Mock })
      .findMany.mock.calls[0] as [
      { where: { OR: Array<Record<string, unknown>> } },
    ];
    const porMetodo = where.OR.find((clause) => 'payments' in clause) as
      { payments: { some: { method: { in: PaymentMethod[] } } } } | undefined;
    expect(porMetodo?.payments.some.method.in).toEqual([
      PaymentMethod.CREDIT_MACHINE,
      PaymentMethod.DEBIT_MACHINE,
      PaymentMethod.CARD_TERMINAL_CREDIT,
      PaymentMethod.CARD_TERMINAL_DEBIT,
    ]);
  });

  it('busca por "point" separa a maquininha cobrada pelo sistema', async () => {
    const { prisma, service } = createService({
      bill: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn().mockResolvedValue([[], 0]),
    });

    await service.findAll(user as never, { search: 'point' } as never);

    const [{ where }] = (prisma.bill as unknown as { findMany: jest.Mock })
      .findMany.mock.calls[0] as [
      { where: { OR: Array<Record<string, unknown>> } },
    ];
    const porMetodo = where.OR.find((clause) => 'payments' in clause) as
      { payments: { some: { method: { in: PaymentMethod[] } } } } | undefined;
    expect(porMetodo?.payments.some.method.in).toEqual([
      PaymentMethod.CARD_TERMINAL_CREDIT,
      PaymentMethod.CARD_TERMINAL_DEBIT,
    ]);
  });

  describe('conta de entrega cancelada', () => {
    const deliveryBill = {
      ...bill,
      orderId: 'order-1',
      status: BillStatus.PAYMENT_REQUESTED,
      totalCents: 2_000,
      paidCents: 0,
    };

    function cancelledDeliveryTx(
      options: {
        deliveryStatus?: string;
        payments?: Array<Record<string, unknown>>;
        refundInProgress?: boolean;
        /** A conta relida e sempre a mesma (o "fechar sem receber" rele duas vezes). */
        stable?: boolean;
      } = {},
    ) {
      const payments = options.payments ?? [];
      const recorded = {
        id: 'payment-cancelled',
        method: PaymentMethod.PIX_EXTERNAL,
        amountCents: 2_000,
        tenderedCents: 2_000,
        changeCents: 0,
        reversals: [],
      };
      return {
        billReceiptDeclaration: {
          aggregate: jest
            .fn()
            .mockResolvedValue({ _sum: { amountCents: null } }),
        },
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked-row' }]),
        bill: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({
              ...deliveryBill,
              serviceFeeCents: 0,
              discountCents: 0,
              items: [{ totalCents: 2_000 }],
              payments,
            })
            .mockResolvedValue({
              ...deliveryBill,
              serviceFeeCents: 0,
              discountCents: 0,
              items: [{ totalCents: 2_000 }],
              payments: options.stable ? payments : [...payments, recorded],
            }),
          update: jest
            .fn()
            .mockImplementation(({ data }) =>
              Promise.resolve({ ...deliveryBill, ...data }),
            ),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        deliveryOrder: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'delivery-1',
            status: options.deliveryStatus ?? 'CANCELLED',
          }),
        },
        cashRegister: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cash-1' }),
        },
        externalPaymentRecord: {
          create: jest.fn().mockResolvedValue(recorded),
        },
        billSplit: { count: jest.fn().mockResolvedValue(0) },
        paymentCharge: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
        },
        idempotencyKey: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        tableSessionEvent: {
          create: jest.fn().mockResolvedValue({ id: 'event-1' }),
        },
        publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
        refundIntent: {
          findFirst: jest
            .fn()
            .mockResolvedValue(
              options.refundInProgress ? { id: 'refund-1' } : null,
            ),
        },
      };
    }

    /**
     * O cancelamento do pedido de verdade e de `OrderAmendService` (provado com
     * banco em `conta-de-entrega-cancelada.integration.spec.ts`); aqui o duble
     * so roda o `within` da conta na MESMA transacao, como a porta real.
     */
    function serviceFor(
      tx: ReturnType<typeof cancelledDeliveryTx>,
      preflightStatus = 'CANCELLED',
    ) {
      const created = createService({
        bill: { findFirst: jest.fn().mockResolvedValue(deliveryBill) },
        deliveryOrder: {
          findFirst: jest.fn().mockResolvedValue({ status: preflightStatus }),
        },
        // Pedido vivo e cancelavel: o caminho e o do cancelamento do pedido.
        order: {
          findFirst: jest.fn().mockResolvedValue({
            status: 'SENT',
            origin: 'INTERNAL',
            items: [{ status: 'SENT', kitchenStationId: 'cozinha-1' }],
          }),
        },
        $transaction: jest
          .fn()
          .mockImplementation(
            (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
          ),
      });
      const orderCancellation = {
        cancel: jest.fn(
          async (
            _user: unknown,
            _orderId: string,
            _input: { reason: string },
            options: {
              within?: (
                client: typeof tx,
                order: { id: string; billId: string | null },
              ) => Promise<void>;
            },
          ) => {
            await options.within?.(tx, {
              id: 'order-1',
              billId: deliveryBill.id,
            });
          },
        ),
      };
      (
        created.service as unknown as { orderCancellation: unknown }
      ).orderCancellation = orderCancellation;
      jest
        .spyOn(created.service, 'findOne')
        .mockResolvedValue({ ...deliveryBill } as never);
      return { ...created, orderCancellation };
    }

    it('keeps refusing a payment without the explicit acknowledgement', async () => {
      const tx = cancelledDeliveryTx();
      const { service } = serviceFor(tx);

      await expect(
        service.registerPayment(
          user as never,
          deliveryBill.id,
          { method: PaymentMethod.PIX_EXTERNAL, amountCents: 2_000 },
          'payment-cancelled-delivery-001',
        ),
      ).rejects.toMatchObject({
        response: { code: 'DELIVERY_CANCELLED_PAYMENT_BLOCKED' },
      });
      expect(tx.externalPaymentRecord.create).not.toHaveBeenCalled();
    });

    it('records the payment with acknowledgeCancelledDelivery and audits it', async () => {
      const tx = cancelledDeliveryTx();
      const { service, audit } = serviceFor(tx);

      await service.registerPayment(
        user as never,
        deliveryBill.id,
        {
          method: PaymentMethod.PIX_EXTERNAL,
          amountCents: 2_000,
          acknowledgeCancelledDelivery: true,
        },
        'payment-cancelled-delivery-002',
      );

      expect(tx.externalPaymentRecord.create).toHaveBeenCalledTimes(1);
      // A entrega foi relida sob a trava: o "sim" nao pula a protecao da corrida.
      expect(tx.deliveryOrder.findFirst).toHaveBeenCalledTimes(2);
      expect(audit.createWithin).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          action: 'bill.payment_on_cancelled_delivery',
          entityId: deliveryBill.id,
        }),
      );
    });

    it('refuses "receive anyway" while a refund is in progress for the bill', async () => {
      const tx = cancelledDeliveryTx({ refundInProgress: true });
      const { service } = serviceFor(tx);

      await expect(
        service.registerPayment(
          user as never,
          deliveryBill.id,
          {
            method: PaymentMethod.PIX_EXTERNAL,
            amountCents: 2_000,
            acknowledgeCancelledDelivery: true,
          },
          'payment-cancelled-delivery-003',
        ),
      ).rejects.toMatchObject({
        response: { code: 'BILL_REFUND_IN_PROGRESS' },
      });
      expect(tx.externalPaymentRecord.create).not.toHaveBeenCalled();
      // A busca alcanca a devolucao da ENTREGA (nasce com billId nulo).
      expect(tx.refundIntent.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              { billId: deliveryBill.id },
              { deliveryOrderId: 'delivery-1' },
            ]) as unknown,
          }) as unknown,
        }),
      );
    });

    it('closes without receiving by cancelling the ORDER, auditing who and how much', async () => {
      const tx = cancelledDeliveryTx({ stable: true });
      const { service, audit, domainEvents, realtime, orderCancellation } =
        serviceFor(tx);

      await service.close(user as never, deliveryBill.id, {
        voidCancelledDelivery: true,
        note: 'cliente desistiu',
      });

      // O pedido cai pela porta do cancelamento, com o motivo do caixa.
      expect(orderCancellation.cancel).toHaveBeenCalledWith(
        user,
        'order-1',
        { reason: 'cliente desistiu' },
        expect.objectContaining({
          source: 'BillsService.voidCancelledDelivery',
        }),
      );
      // A conta nao cai mais por um CAS proprio daqui: quem a cancela e o
      // cancelamento do pedido (`paidCents: 0`), na mesma transacao.
      expect(tx.bill.updateMany).not.toHaveBeenCalled();
      expect(audit.createWithin).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          action: 'bill.voided_cancelled_delivery',
          userId: user.sub,
          metadata: expect.objectContaining({
            forgivenCents: 2_000,
            totalCents: 2_000,
            orderId: 'order-1',
            reason: 'cliente desistiu',
          }) as unknown,
        }),
      );
      expect(domainEvents.appendWithin).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          aggregateType: 'Bill',
          aggregateId: deliveryBill.id,
          eventType: 'bill.cancelled',
        }),
      );
      expect(realtime.emitToBranch).toHaveBeenCalledWith(
        user.tenantId,
        user.branchId,
        'bill.updated',
        expect.anything(),
      );
    });

    it('closes without receiving with the default reason when the cashier writes none', async () => {
      const tx = cancelledDeliveryTx({ stable: true });
      const { service, orderCancellation } = serviceFor(tx);

      await service.close(user as never, deliveryBill.id, {
        voidCancelledDelivery: true,
      });

      expect(orderCancellation.cancel).toHaveBeenCalledWith(
        user,
        'order-1',
        { reason: 'Entrega cancelada: conta fechada sem receber' },
        expect.anything(),
      );
    });

    it('refuses to close without receiving while a refund is in progress', async () => {
      const tx = cancelledDeliveryTx({ refundInProgress: true, stable: true });
      const { service, audit } = serviceFor(tx);

      await expect(
        service.close(user as never, deliveryBill.id, {
          voidCancelledDelivery: true,
        }),
      ).rejects.toMatchObject({
        response: { code: 'BILL_REFUND_IN_PROGRESS' },
      });
      expect(audit.createWithin).not.toHaveBeenCalled();
    });

    it('refuses to close without receiving when money already came in', async () => {
      const tx = cancelledDeliveryTx({
        stable: true,
        payments: [
          {
            id: 'payment-partial',
            method: PaymentMethod.CASH,
            amountCents: 500,
            reversals: [],
          },
        ],
      });
      const { service } = serviceFor(tx);

      await expect(
        service.close(user as never, deliveryBill.id, {
          voidCancelledDelivery: true,
        }),
      ).rejects.toMatchObject({ response: { code: 'BILL_HAS_PAYMENT' } });
      expect(tx.bill.updateMany).not.toHaveBeenCalled();
    });

    it('refuses to close without receiving when the delivery is not cancelled', async () => {
      const tx = cancelledDeliveryTx({
        deliveryStatus: 'DISPATCHED',
        stable: true,
      });
      const { service, orderCancellation } = serviceFor(tx, 'DISPATCHED');

      await expect(
        service.close(user as never, deliveryBill.id, {
          voidCancelledDelivery: true,
        }),
      ).rejects.toMatchObject({ response: { code: 'DELIVERY_NOT_CANCELLED' } });
      // A recusa sai antes de tocar no pedido.
      expect(orderCancellation.cancel).not.toHaveBeenCalled();
    });

    it('refuses under the lock when the delivery stopped being cancelled', async () => {
      const tx = cancelledDeliveryTx({
        deliveryStatus: 'PENDING',
        stable: true,
      });
      const { service, audit } = serviceFor(tx);

      await expect(
        service.close(user as never, deliveryBill.id, {
          voidCancelledDelivery: true,
        }),
      ).rejects.toMatchObject({ response: { code: 'DELIVERY_NOT_CANCELLED' } });
      expect(audit.createWithin).not.toHaveBeenCalled();
    });
  });
});
