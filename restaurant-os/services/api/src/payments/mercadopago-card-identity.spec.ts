import type { CardOnlineProvider } from './card-online-provider.port';
import { MercadoPagoCardClient } from './mercadopago-card.client';
import {
  isAmountUnverifiedMarker,
  PaymentChargesService,
} from './payment-charges.service';

const SCOPE = { tenantId: 'tenant-card', branchId: 'branch-card' };
const INPUT = {
  referenceId: 'charge-card',
  amountCents: 100,
  installments: 1,
  cardToken: 'one-use-token',
  paymentMethodId: 'master',
  payerEmail: 'buyer@example.invalid',
  idempotencyKey: 'charge-card',
};
const CREDENTIAL = {
  accessToken: 'APP_USR-private-fixture',
  publicKey: 'APP_USR-public-fixture',
  accountRef: '123456',
  environment: 'production' as const,
  notificationUrl: 'https://example.invalid/webhook',
};
function payment(extra: Record<string, unknown> = {}) {
  return {
    id: 'mp-card',
    status: 'approved',
    status_detail: 'accredited',
    transaction_amount: 1,
    currency_id: 'BRL',
    collector_id: 123456,
    external_reference: INPUT.referenceId,
    live_mode: true,
    ...extra,
  };
}
function buildClient(body: unknown, search = false, sandbox = false) {
  const request = jest.fn().mockResolvedValue({
    status: 200,
    headers: {},
    body: search ? { results: [body] } : body,
  });
  const provider: CardOnlineProvider = new MercadoPagoCardClient(
    sandbox ? { ...CREDENTIAL, environment: 'sandbox' } : CREDENTIAL,
    { request },
  );
  return { provider, request };
}
const IDENTITY_FAILURES: Array<[string, Record<string, unknown>]> = [
  ['other currency', { currency_id: 'USD' }],
  ['missing currency', { currency_id: undefined }],
  ['other collector', { collector_id: 654321 }],
  ['malformed collector', { collector_id: {} }],
  ['other reference', { external_reference: 'another-charge' }],
  ['missing reference', { external_reference: undefined }],
  ['other environment', { live_mode: false }],
  ['missing environment', { live_mode: undefined }],
  ['malformed environment', { live_mode: 'true' }],
  ['malformed payment id', { id: {} }],
];

describe('Mercado Pago CARD financial identity', () => {
  describe.each(['create', 'consult', 'search'] as const)('%s', (operation) => {
    function invoke(provider: CardOnlineProvider) {
      if (operation === 'create') return provider.createCardCharge(INPUT);
      if (operation === 'consult')
        return provider.consultCharge('mp-card', INPUT);
      return provider.findChargeByReference(
        INPUT.referenceId,
        INPUT.amountCents,
      );
    }
    it.each(IDENTITY_FAILURES)('keeps %s uncertain', async (_name, patch) => {
      const { provider } = buildClient(payment(patch), operation === 'search');
      await expect(invoke(provider)).rejects.toMatchObject({
        code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED',
        retryable: true,
      });
    });
    it('accepts the matching production identity', async () => {
      const { provider } = buildClient(payment(), operation === 'search');
      await expect(invoke(provider)).resolves.toMatchObject({ paidCents: 100 });
    });
    it('accepts the matching sandbox identity', async () => {
      const { provider } = buildClient(
        payment({ live_mode: false }),
        operation === 'search',
        true,
      );
      await expect(invoke(provider)).resolves.toMatchObject({ paidCents: 100 });
    });
    it('preserves a captured amount mismatch for the existing money-held guard', async () => {
      const { provider } = buildClient(
        payment({ transaction_amount: 2 }),
        operation === 'search',
      );
      await expect(invoke(provider)).resolves.toMatchObject({ paidCents: 200 });
    });
    it.each(['rejected', 'pending', 'in_process', 'refunded'])(
      'does not interpret %s from a different amount',
      async (status) => {
        const { provider } = buildClient(
          payment({ status, status_detail: 'other', transaction_amount: 2 }),
          operation === 'search',
        );
        await expect(invoke(provider)).rejects.toMatchObject({
          code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED',
          retryable: true,
        });
      },
    );
  });
  it('does not trust a GET that returns a different payment id', async () => {
    const { provider } = buildClient(payment({ id: 'another-payment' }));
    await expect(
      provider.consultCharge('mp-card', INPUT),
    ).rejects.toMatchObject({
      code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED',
      retryable: true,
    });
  });
  it('does not turn a malformed search item into evidence of absence', async () => {
    const { provider } = buildClient(null, true);
    await expect(
      provider.findChargeByReference(INPUT.referenceId, 100),
    ).rejects.toMatchObject({ code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED' });
  });
  it.each(['in_mediation', 'charged_back', 'refunded'])(
    'preserves %s for an already captured divergent amount',
    async (status) => {
      const { provider } = buildClient(
        payment({ status, transaction_amount: 2 }),
      );
      await expect(
        provider.consultCharge('mp-card', {
          ...INPUT,
          hasCapturedPayment: true,
        }),
      ).resolves.toMatchObject({ paid: false, providerStatus: status });
    },
  );
  it.each(['rejected', 'pending', 'in_process'])(
    'a prior capture does not authorize mismatched %s evidence',
    async (status) => {
      const { provider } = buildClient(
        payment({ status, transaction_amount: 2 }),
      );
      await expect(
        provider.consultCharge('mp-card', {
          ...INPUT,
          hasCapturedPayment: true,
        }),
      ).rejects.toMatchObject({ code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED' });
    },
  );
  it.each(IDENTITY_FAILURES)(
    'prior capture does not bypass %s in a dispute',
    async (_name, patch) => {
      const { provider } = buildClient(
        payment({ status: 'refunded', transaction_amount: 2, ...patch }),
      );
      await expect(
        provider.consultCharge('mp-card', {
          ...INPUT,
          hasCapturedPayment: true,
        }),
      ).rejects.toMatchObject({ code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED' });
    },
  );
});

function buildService(body: unknown, knownId: boolean) {
  const { provider, request } = buildClient(body, !knownId);
  const row = {
    ...SCOPE,
    id: INPUT.referenceId,
    publicOrderTicketId: 'ticket-card',
    billId: null,
    provider: 'mercadopago',
    environment: 'production',
    accountRef: CREDENTIAL.accountRef,
    rail: 'CARD',
    status: 'PENDING',
    providerChargeId: knownId ? 'mp-card' : null,
    paidAt: null,
    amountCents: 100,
    installments: 1,
    settleError: null as string | null,
    expiresAt: new Date(Date.now() - 60_000),
  };
  const prisma = {
    hasAmbientTransaction: () => false,
    paymentCharge: {
      findFirst: jest.fn(() => Promise.resolve({ ...row })),
      findUnique: jest.fn(() => Promise.resolve({ ...row })),
      update: jest.fn(({ data }: { data: Partial<typeof row> }) => {
        Object.assign(row, data);
        return Promise.resolve({ ...row });
      }),
      updateMany: jest.fn(({ data }: { data: Partial<typeof row> }) => {
        Object.assign(row, data);
        return Promise.resolve({ count: 1 });
      }),
    },
    publicOrderTicket: {
      findFirst: jest.fn(() => Promise.resolve({ status: 'PENDING_REVIEW' })),
    },
    refundIntent: { count: jest.fn(() => Promise.resolve(0)) },
  };
  const release = { releaseAfterPayment: jest.fn() };
  const bills = { registerPayment: jest.fn() };
  const registry = { for: jest.fn(() => Promise.resolve(provider)) };
  const service = new PaymentChargesService(
    prisma as never,
    { enabled: () => false } as never,
    bills as never,
    undefined,
    undefined,
    undefined,
    registry,
    undefined,
    release as never,
  );
  return { service, row, prisma, release, bills, request, registry };
}

describe('CARD identity mismatches keep the order unpaid', () => {
  it.each(['in_mediation', 'charged_back', 'refunded'])(
    'keeps the captured amount marker and later processes %s',
    async (status) => {
      const target = buildService(payment(), true);
      target.row.providerChargeId = null;
      target.request.mockResolvedValue({
        status: 201,
        body: payment({ transaction_amount: 2 }),
      });
      await expect(
        target.service.chargeReservedCard({
          ...SCOPE,
          chargeId: INPUT.referenceId,
          cardToken: INPUT.cardToken,
          paymentMethodId: INPUT.paymentMethodId,
          payerEmail: INPUT.payerEmail,
        }),
      ).resolves.toEqual({ outcome: 'unknown', chargeId: INPUT.referenceId });
      expect(target.row.providerChargeId).toBe('mp-card');
      expect(isAmountUnverifiedMarker(target.row.settleError)).toBe(true);
      target.request.mockResolvedValue({
        status: 200,
        body: payment({
          status,
          transaction_amount: 2,
          transaction_amount_refunded: 2,
        }),
      });
      await target.service.reconcilePublicOrderCharge({
        ...SCOPE,
        chargeId: INPUT.referenceId,
      });
      expect(target.row.status).toBe(
        status === 'in_mediation' ? 'DISPUTED' : 'CHARGED_BACK',
      );
      expect(target.release.releaseAfterPayment).not.toHaveBeenCalled();
      expect(target.bills.registerPayment).not.toHaveBeenCalled();
    },
  );
  it('does not mark a successful but unrelated creation paid or declined', async () => {
    const target = buildService(payment(), true);
    target.row.providerChargeId = null;
    target.request.mockResolvedValue({
      status: 201,
      body: payment({ collector_id: 654321 }),
    });
    await expect(
      target.service.chargeReservedCard({
        ...SCOPE,
        chargeId: INPUT.referenceId,
        cardToken: INPUT.cardToken,
        paymentMethodId: INPUT.paymentMethodId,
        payerEmail: INPUT.payerEmail,
      }),
    ).resolves.toEqual({ outcome: 'unknown', chargeId: INPUT.referenceId });
    expect(target.prisma.paymentCharge.update).not.toHaveBeenCalled();
    expect(target.row.status).toBe('PENDING');
    expect(target.release.releaseAfterPayment).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    'does not release or expire a mismatched response (known ID: %s)',
    async (knownId) => {
      const target = buildService(
        payment({ external_reference: 'another-charge' }),
        knownId,
      );
      await expect(
        target.service.reconcilePublicOrderCharge({
          ...SCOPE,
          chargeId: INPUT.referenceId,
        }),
      ).rejects.toMatchObject({ code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED' });
      expect(target.row.status).toBe('PENDING');
      expect(target.row.providerChargeId).toBe(knownId ? 'mp-card' : null);
      expect(target.prisma.paymentCharge.update).not.toHaveBeenCalled();
      expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
      expect(target.release.releaseAfterPayment).not.toHaveBeenCalled();
      expect(target.bills.registerPayment).not.toHaveBeenCalled();
    },
  );
  it('does not consult an old payment through the branch new receiver', async () => {
    const target = buildService(payment(), true);
    target.registry.for.mockResolvedValue(
      new MercadoPagoCardClient(
        { ...CREDENTIAL, accountRef: 'another-account' },
        { request: target.request },
      ),
    );
    await target.service.reconcilePublicOrderCharge({
      ...SCOPE,
      chargeId: INPUT.referenceId,
    });
    expect(target.request).not.toHaveBeenCalled();
    expect(target.row.status).toBe('PENDING');
    expect(target.prisma.paymentCharge.update).not.toHaveBeenCalled();
  });
});
