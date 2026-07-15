import { ManualSandboxBillingProvider } from './billing-provider';
import { BillingInvoiceStatus, BillingPaymentStatus } from '@prisma/client';
import { nextInvoiceStatus, nextPaymentStatus } from './billing.service';

describe('ManualSandboxBillingProvider', () => {
  const provider = new ManualSandboxBillingProvider();

  it('normalizes an invoice event into the provider-independent contract', () => {
    expect(
      provider.normalize({
        type: 'invoice.opened',
        tenantId: 'tenant-1',
        subscriptionId: 'subscription-1',
        invoiceId: 'invoice-1',
        amountCents: 12900,
        currency: 'brl',
        periodStart: '2026-07-01T00:00:00.000Z',
        periodEnd: '2026-08-01T00:00:00.000Z',
      }),
    ).toMatchObject({
      type: 'invoice.opened',
      tenantId: 'tenant-1',
      invoiceId: 'invoice-1',
      amountCents: 12900,
      currency: 'BRL',
    });
  });

  it('requires payment identity and a failure code for failed payments', () => {
    expect(() =>
      provider.normalize({
        type: 'payment.failed',
        tenantId: 'tenant-1',
        subscriptionId: 'subscription-1',
        invoiceId: 'invoice-1',
        amountCents: 12900,
      }),
    ).toThrow('paymentId e obrigatorio.');
  });

  it('never regresses paid invoices or successful payments on late events', () => {
    expect(nextInvoiceStatus(BillingInvoiceStatus.PAID, 'open')).toBe(
      BillingInvoiceStatus.PAID,
    );
    expect(() => nextInvoiceStatus(BillingInvoiceStatus.PAID, 'void')).toThrow(
      'Invoice paga nao pode ser anulada',
    );
    expect(
      nextPaymentStatus(
        BillingPaymentStatus.SUCCEEDED,
        BillingPaymentStatus.FAILED,
      ),
    ).toBe(BillingPaymentStatus.SUCCEEDED);
    expect(
      nextPaymentStatus(
        BillingPaymentStatus.FAILED,
        BillingPaymentStatus.SUCCEEDED,
      ),
    ).toBe(BillingPaymentStatus.SUCCEEDED);
  });
});
