import { BillingInvoiceStatus, BillingPaymentStatus } from '@prisma/client';
import { BillingService } from './billing.service';

function fixture(input: {
  invoiceByExternalId?: Record<string, unknown> | null;
  invoice?: Record<string, unknown> | null;
  payment?: Record<string, unknown> | null;
}) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    billingEventReceipt: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'receipt-1' }),
      update: jest.fn().mockResolvedValue({ id: 'receipt-1' }),
    },
    tenantSubscription: {
      findFirst: jest.fn().mockResolvedValue({ id: 'subscription-1' }),
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ id: 'subscription-1', graceEndsAt: null }),
      updateMany: jest.fn(),
    },
    billingInvoice: {
      findUnique: jest
        .fn()
        .mockResolvedValue(input.invoiceByExternalId ?? null),
      findFirst: jest.fn().mockResolvedValue(input.invoice ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
    },
    billingPayment: {
      findUnique: jest.fn().mockResolvedValue(input.payment ?? null),
      create: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
      operation(tx),
    ),
  };
  return {
    service: new BillingService(
      prisma as never,
      {
        createWithin: jest.fn().mockResolvedValue({}),
      } as never,
    ),
    tx,
  };
}

const base = {
  tenantId: 'tenant-1',
  subscriptionId: 'subscription-1',
  invoiceId: 'invoice-1',
};

describe('BillingService financial ledger boundaries', () => {
  it('nao permite trocar a moeda de um invoice externo existente', async () => {
    const { service, tx } = fixture({
      invoiceByExternalId: {
        id: 'invoice-db-1',
        tenantId: base.tenantId,
        subscriptionId: base.subscriptionId,
        amountCents: 10_000,
        currency: 'USD',
        status: BillingInvoiceStatus.OPEN,
      },
    });

    await expect(
      service.ingest(
        'manual-sandbox',
        'event-open-1',
        {
          type: 'invoice.opened',
          ...base,
          amountCents: 10_000,
          currency: 'BRL',
        },
        'actor-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'BILLING_INVOICE_ID_REUSED' },
    });
    expect(tx.billingInvoice.update).not.toHaveBeenCalled();
    const failureWrites = tx.billingEventReceipt.create.mock
      .calls as unknown as Array<
      [{ data: { status: string; errorCode: string } }]
    >;
    const failureWrite = failureWrites.at(-1)?.[0];
    if (!failureWrite) throw new Error('failure receipt was not recorded');
    expect(failureWrite.data).toMatchObject({
      status: 'FAILED',
      errorCode: 'BILLING_INVOICE_ID_REUSED',
    });
  });

  it('nao liquida invoice com pagamento em outra moeda', async () => {
    const { service, tx } = fixture({
      invoice: {
        id: 'invoice-db-1',
        tenantId: base.tenantId,
        subscriptionId: base.subscriptionId,
        currency: 'USD',
        amountCents: 10_000,
        status: BillingInvoiceStatus.OPEN,
      },
    });

    await expect(
      service.ingest(
        'manual-sandbox',
        'event-payment-1',
        {
          type: 'payment.succeeded',
          ...base,
          paymentId: 'payment-1',
          amountCents: 10_000,
          currency: 'BRL',
        },
        'actor-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'BILLING_CURRENCY_MISMATCH' },
    });
    expect(tx.billingPayment.findUnique).not.toHaveBeenCalled();
  });

  it('rejeita novo sucesso que sobrecoletaria um invoice ja pago', async () => {
    const { service, tx } = fixture({
      invoice: {
        id: 'invoice-db-1',
        tenantId: base.tenantId,
        subscriptionId: base.subscriptionId,
        currency: 'BRL',
        amountCents: 10_000,
        status: BillingInvoiceStatus.PAID,
      },
      payment: null,
    });

    await expect(
      service.ingest(
        'manual-sandbox',
        'event-payment-2',
        {
          type: 'payment.succeeded',
          ...base,
          paymentId: 'payment-2',
          amountCents: 10_000,
          currency: 'BRL',
        },
        'actor-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'BILLING_INVOICE_ALREADY_PAID' },
    });
    expect(tx.billingPayment.create).not.toHaveBeenCalled();
    expect(tx.billingPayment.update).not.toHaveBeenCalled();
    expect(tx.billingInvoice.update).not.toHaveBeenCalled();
    expect(tx.tenantSubscription.updateMany).not.toHaveBeenCalled();
  });

  it('rejeita sobrepagamento e nao liquida o invoice', async () => {
    const { service, tx } = fixture({
      invoice: {
        id: 'invoice-db-1',
        tenantId: base.tenantId,
        subscriptionId: base.subscriptionId,
        currency: 'BRL',
        amountCents: 10_000,
        status: BillingInvoiceStatus.OPEN,
      },
      payment: null,
    });
    tx.billingPayment.create.mockResolvedValue({
      id: 'payment-db-2',
      status: BillingPaymentStatus.SUCCEEDED,
    });
    tx.billingPayment.aggregate.mockResolvedValue({
      _sum: { amountCents: 10_001 },
    });

    await expect(
      service.ingest(
        'manual-sandbox',
        'event-overpayment-1',
        {
          type: 'payment.succeeded',
          ...base,
          paymentId: 'payment-overpayment-1',
          amountCents: 10_001,
          currency: 'BRL',
        },
        'actor-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'BILLING_INVOICE_OVERPAYMENT' },
    });
    expect(tx.billingInvoice.update).not.toHaveBeenCalled();
    expect(tx.tenantSubscription.updateMany).not.toHaveBeenCalled();
  });

  it('mantem replay de pagamento ja sucedido idempotente em invoice pago', async () => {
    const succeeded = {
      id: 'payment-db-1',
      tenantId: base.tenantId,
      invoiceId: 'invoice-db-1',
      amountCents: 10_000,
      status: BillingPaymentStatus.SUCCEEDED,
    };
    const { service, tx } = fixture({
      invoice: {
        id: 'invoice-db-1',
        tenantId: base.tenantId,
        subscriptionId: base.subscriptionId,
        currency: 'BRL',
        amountCents: 10_000,
        status: BillingInvoiceStatus.PAID,
      },
      payment: succeeded,
    });
    tx.billingPayment.aggregate.mockResolvedValue({
      _sum: { amountCents: 10_000 },
    });
    tx.billingInvoice.update.mockResolvedValue({ id: 'invoice-db-1' });

    await expect(
      service.ingest(
        'manual-sandbox',
        'event-payment-replay',
        {
          type: 'payment.succeeded',
          ...base,
          paymentId: 'payment-1',
          amountCents: 10_000,
          currency: 'BRL',
        },
        'actor-1',
      ),
    ).resolves.toMatchObject({ paymentId: 'payment-db-1' });
    expect(tx.billingPayment.create).not.toHaveBeenCalled();
    expect(tx.billingPayment.update).not.toHaveBeenCalled();
    expect(tx.billingInvoice.update).not.toHaveBeenCalled();
    expect(tx.tenantSubscription.updateMany).not.toHaveBeenCalled();
  });

  it.each([BillingInvoiceStatus.OPEN, BillingInvoiceStatus.PAID])(
    'falha a reconciliacao quando um invoice %s ja contem sobrepagamento',
    async (status) => {
      const invoice = {
        id: 'invoice-db-corrupt',
        tenantId: base.tenantId,
        subscriptionId: base.subscriptionId,
        provider: 'manual-sandbox',
        externalInvoiceId: base.invoiceId,
        currency: 'BRL',
        amountCents: 10_000,
        status,
        dueAt: null,
      };
      const { service, tx } = fixture({ invoice });
      tx.billingInvoice.findMany.mockResolvedValue([invoice]);
      tx.billingPayment.aggregate.mockResolvedValue({
        _sum: { amountCents: 10_001 },
      });

      await expect(
        service.reconcile(base.tenantId, 'actor-1'),
      ).rejects.toMatchObject({
        response: { code: 'BILLING_INVOICE_OVERPAYMENT' },
      });
      expect(tx.billingInvoice.update).not.toHaveBeenCalled();
      expect(tx.tenantSubscription.updateMany).not.toHaveBeenCalled();
    },
  );
});
