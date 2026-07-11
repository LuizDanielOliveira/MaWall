import {
  BillStatus,
  PaymentMethod,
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
      ...overrides,
    };

    const service = new BillsService(
      prisma as never,
      { create: jest.fn() } as never,
      {
        emitToBranch: jest.fn(),
        emitToSession: jest.fn(),
      } as never,
      {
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
    );

    return { prisma, service };
  }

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
      service.registerPayment(user as never, bill.id, {
        method: 'PIX_EXTERNAL',
        amountCents: 1000,
      } as never),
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

  it('links a registered payment to the open cash register', async () => {
    const payment = {
      id: 'payment-1',
      method: PaymentMethod.PIX_EXTERNAL,
      amountCents: 2_000,
    };
    const tx = {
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
            status: BillStatus.PAID,
          }),
        ),
      },
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({ id: 'cash-1' }),
      },
      externalPaymentRecord: {
        create: jest.fn().mockResolvedValue(payment),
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
      $transaction: jest.fn().mockImplementation((callback) => callback(tx)),
    });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      ...bill,
      status: BillStatus.PAID,
    } as never);

    await service.registerPayment(user as never, bill.id, {
      method: PaymentMethod.PIX_EXTERNAL,
      amountCents: 2_000,
    });

    expect(tx.externalPaymentRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        cashRegisterId: 'cash-1',
        method: PaymentMethod.PIX_EXTERNAL,
        amountCents: 2_000,
      }),
    });
  });

  it('credits only the remaining amount and records cash change', async () => {
    const payment = {
      id: 'payment-change',
      method: PaymentMethod.CASH,
      amountCents: 2_000,
      tenderedCents: 2_500,
      changeCents: 500,
    };
    const tx = {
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
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...bill, ...data })),
      },
      cashRegister: { findFirst: jest.fn().mockResolvedValue({ id: 'cash-1' }) },
      externalPaymentRecord: { create: jest.fn().mockResolvedValue(payment) },
      tableSessionEvent: { create: jest.fn().mockResolvedValue({ id: 'event-1' }) },
    };
    const { service } = createService(
      {
        bill: { findFirst: jest.fn().mockResolvedValue({ ...bill, status: BillStatus.PAYMENT_REQUESTED, totalCents: 2_000, paidCents: 0 }) },
        $transaction: jest.fn().mockImplementation((callback) => callback(tx)),
      },
      { allowOverpayment: true },
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({ ...bill, status: BillStatus.PAID } as never);

    await service.registerPayment(user as never, bill.id, {
      method: PaymentMethod.CASH,
      amountCents: 2_500,
    });

    expect(tx.externalPaymentRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amountCents: 2_000,
        tenderedCents: 2_500,
        changeCents: 500,
      }),
    });
  });
});
