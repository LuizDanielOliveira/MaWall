import type { PaymentCharge } from '@prisma/client';
import {
  IntegrationAdapterError,
  type HttpResponse,
} from '../integrations/contracts/integration-adapter';
import { MercadoPagoCardClient } from './mercadopago-card.client';
import { MercadoPagoPixClient } from './mercadopago.client';
import { PaymentAccountMismatchError } from './payment-account-mismatch';
import { PaymentChargesService } from './payment-charges.service';
import {
  hasPaymentMethodUnresolved,
  isMercadoPagoPaymentMethodUnresolved,
  PAYMENT_METHOD_UNRESOLVED_MARKER,
  PaymentMethodUnresolvedError,
} from './payment-method-unresolved';

const REFUSAL = {
  error: 'bad_request',
  status: 400,
  message: 'private-provider-message',
  cause: [{ code: 2131, description: 'private-provider-description' }],
};
const CREDENTIAL = {
  accessToken: 'TEST-fixture-only',
  publicKey: 'TEST-fixture-public',
  accountRef: 'fixture-collector',
  environment: 'sandbox' as const,
  notificationUrl: 'https://example.test/webhook',
};
const INPUT = {
  referenceId: 'charge-2131',
  amountCents: 100,
  installments: 1,
  cardToken: 'fixture-card-token',
  paymentMethodId: 'visa',
  payerEmail: 'fixture@example.test',
  idempotencyKey: 'charge-2131',
};
const AMBIGUOUS: HttpResponse[] = [
  { status: 500, body: REFUSAL },
  { status: 429, body: REFUSAL },
  { status: 200, body: REFUSAL },
  ...[
    null,
    'unreadable',
    [],
    { cause: [{ code: 2131 }] },
    { ...REFUSAL, error: 'internal_server_error' },
    { ...REFUSAL, status: '400' },
    { ...REFUSAL, status: 'approved' },
    { ...REFUSAL, id: 123 },
    { ...REFUSAL, payment_id: 123 },
    { ...REFUSAL, status_detail: 'accredited' },
    { ...REFUSAL, transaction_amount: 1 },
    { ...REFUSAL, transaction_details: { total_paid_amount: 1 } },
    { ...REFUSAL, paidAt: '2026-09-22T00:00:00Z' },
    { ...REFUSAL, charges: [{ id: 'payment-123' }] },
    { ...REFUSAL, cause: [] },
    { ...REFUSAL, cause: [{ code: 2131 }, { code: 999 }] },
    { ...REFUSAL, cause: [{ code: 2131 }, { code: 2034 }] },
    { ...REFUSAL, cause: [{ code: 2034 }, null, { code: 2131 }] },
    {
      ...REFUSAL,
      cause: [
        ...Array.from({ length: 8 }, () => ({ code: 2034 })),
        { code: 2131 },
      ],
    },
    { ...REFUSAL, cause: [{ code: 2131 }, { code: 2131 }] },
    { ...REFUSAL, cause: [{ code: '2131\n' }] },
    { ...REFUSAL, cause: [{ code: 2131, payment_id: 123 }] },
    { ...REFUSAL, cause: [{ code: 2131, data: { id: 123 } }] },
    {
      ...REFUSAL,
      cause: [{ code: 2131, description: { status: 'approved' } }],
    },
    { ...REFUSAL, message: { status: 'approved' } },
  ].map((body) => ({ status: 400, body })),
];

describe('MP 2131 — exact creation refusal only', () => {
  it.each([2131, '2131'])(
    'accepts one complete cause %s without payment evidence',
    (code) => {
      expect(
        isMercadoPagoPaymentMethodUnresolved({
          status: 400,
          body: {
            ...REFUSAL,
            cause: [{ code, description: 'private', data: [] }],
          },
        }),
      ).toBe(true);
    },
  );

  it.each(AMBIGUOUS.map((response, index) => [index, response] as const))(
    'keeps ambiguous response %s out of every terminal card classifier',
    async (_index, response) => {
      expect(isMercadoPagoPaymentMethodUnresolved(response)).toBe(false);
      const http = { request: jest.fn().mockResolvedValue(response) };
      const request = new MercadoPagoCardClient(
        CREDENTIAL,
        http,
      ).createCardCharge(INPUT);
      await expect(request).rejects.not.toBeInstanceOf(
        PaymentMethodUnresolvedError,
      );
      await expect(request).rejects.not.toBeInstanceOf(
        PaymentAccountMismatchError,
      );
      expect(http.request).toHaveBeenCalledTimes(1);
    },
  );

  it('returns a sanitized typed refusal without changing the request or retrying', async () => {
    const http = {
      request: jest.fn().mockResolvedValue({ status: 400, body: REFUSAL }),
    };
    const request = new MercadoPagoCardClient(
      CREDENTIAL,
      http,
    ).createCardCharge(INPUT);
    await expect(request).rejects.toBeInstanceOf(PaymentMethodUnresolvedError);
    await expect(request).rejects.toMatchObject({
      code: 'PAYMENT_METHOD_UNRESOLVED',
      providerCauses: ['2131'],
      retryable: false,
    });
    await expect(request).rejects.not.toThrow('private-provider');
    expect(http.request).toHaveBeenCalledTimes(1);
    const sent = http.request.mock.calls[0] as [
      { body: string; headers: Record<string, string> },
    ];
    expect(JSON.parse(sent[0].body) as unknown).toMatchObject({
      transaction_amount: 1,
      token: INPUT.cardToken,
      payment_method_id: 'visa',
      capture: true,
      three_d_secure_mode: 'optional',
      external_reference: INPUT.referenceId,
    });
    expect(sent[0].headers['X-Idempotency-Key']).toBe(INPUT.idempotencyKey);
  });

  it('does not classify a lookup as a refused creation', async () => {
    const http = {
      request: jest.fn().mockResolvedValue({ status: 400, body: REFUSAL }),
    };
    await expect(
      new MercadoPagoCardClient(CREDENTIAL, http).consultCharge(
        'provider-123',
        {
          referenceId: 'charge-1',
          amountCents: 100,
        },
      ),
    ).rejects.not.toBeInstanceOf(PaymentMethodUnresolvedError);
  });

  it('does not expand the Pix refusal contract', async () => {
    const http = {
      request: jest.fn().mockResolvedValue({ status: 400, body: REFUSAL }),
    };
    await expect(
      new MercadoPagoPixClient(CREDENTIAL, http).createPixCharge({
        referenceId: INPUT.referenceId,
        amountCents: 100,
        expiresAtIso: '2026-09-22T01:00:00Z',
        idempotencyKey: INPUT.idempotencyKey,
      }),
    ).rejects.not.toBeInstanceOf(PaymentMethodUnresolvedError);
  });
});

function harness() {
  const charge = {
    id: INPUT.referenceId,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicOrderTicketId: 'ticket-1',
    rail: 'CARD',
    provider: 'mercadopago',
    accountRef: CREDENTIAL.accountRef,
    environment: 'sandbox',
    amountCents: 100,
    installments: 1,
    status: 'PENDING',
    providerChargeId: null,
    paidAt: null,
    settleError: null,
  } as PaymentCharge;
  const prisma = {
    hasAmbientTransaction: jest.fn().mockReturnValue(false),
    paymentCharge: {
      findFirst: jest
        .fn()
        .mockImplementation(() => Promise.resolve({ ...charge })),
      updateMany: jest
        .fn()
        .mockImplementation(
          (args: {
            where: Partial<PaymentCharge>;
            data: Partial<PaymentCharge>;
          }) => {
            if (
              Object.entries(args.where).some(
                ([key, value]) => charge[key as keyof PaymentCharge] !== value,
              )
            )
              return Promise.resolve({ count: 0 });
            Object.assign(charge, args.data);
            return Promise.resolve({ count: 1 });
          },
        ),
      update: jest.fn(),
    },
    publicOrderTicket: {
      findFirst: jest.fn().mockResolvedValue({ customerName: 'Fixture' }),
    },
  };
  const provider = {
    provider: 'mercadopago',
    accountRef: CREDENTIAL.accountRef,
    environment: 'sandbox',
    createCardCharge: jest
      .fn()
      .mockRejectedValue(new PaymentMethodUnresolvedError()),
  };
  const registry = { for: jest.fn().mockResolvedValue(provider) };
  const release = { releaseAfterPayment: jest.fn() };
  const service = new PaymentChargesService(
    prisma as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    undefined,
    registry as never,
  );
  const scope = {
    tenantId: charge.tenantId,
    branchId: charge.branchId,
    chargeId: charge.id,
  };
  const send = () =>
    service.chargeReservedCard({
      ...scope,
      cardToken: INPUT.cardToken,
      paymentMethodId: INPUT.paymentMethodId,
    });
  return { charge, prisma, provider, service, scope, send, release };
}

describe('card 2131 — durable failure without financial invention', () => {
  it('uses scoped CARD/PENDING/no-payment CAS and replays without sending another payment', async () => {
    const { charge, prisma, provider, service, scope, send } = harness();
    await expect(send()).rejects.toBeInstanceOf(PaymentMethodUnresolvedError);
    expect(charge).toMatchObject({
      status: 'FAILED',
      settleError: PAYMENT_METHOD_UNRESOLVED_MARKER,
      providerChargeId: null,
      paidAt: null,
    });
    expect(prisma.paymentCharge.updateMany).toHaveBeenCalledWith({
      where: {
        id: charge.id,
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        provider: 'mercadopago',
        rail: 'CARD',
        status: 'PENDING',
        providerChargeId: null,
        paidAt: null,
      },
      data: { status: 'FAILED', settleError: PAYMENT_METHOD_UNRESOLVED_MARKER },
    });
    await expect(send()).rejects.toBeInstanceOf(PaymentMethodUnresolvedError);
    await expect(
      service.assertTicketPaymentNotRefused(scope),
    ).rejects.toBeInstanceOf(PaymentMethodUnresolvedError);
    expect(provider.createCardCharge).toHaveBeenCalledTimes(1);
    expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
  });

  it.each([
    'PAID',
    'SETTLED',
    'PENDING',
    'DISPUTED',
    'CHARGED_BACK',
    'EXPIRED',
    'CANCELLED',
  ] as const)(
    'does not replace concurrent %s with a definitive refusal',
    async (status) => {
      const { charge, prisma, send } = harness();
      prisma.paymentCharge.updateMany.mockImplementationOnce(() => {
        Object.assign(charge, {
          status,
          providerChargeId: 'provider-authoritative',
          paidAt: status === 'PAID' || status === 'SETTLED' ? new Date() : null,
        });
        return Promise.resolve({ count: 0 });
      });
      await expect(send()).resolves.toMatchObject({
        outcome: status === 'PAID' || status === 'SETTLED' ? 'paid' : 'unknown',
      });
      expect(charge).toMatchObject({
        status,
        providerChargeId: 'provider-authoritative',
        settleError: null,
      });
      expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
    },
  );

  it('does not treat a generic exception containing 2131 as proof', async () => {
    const { charge, prisma, provider, send } = harness();
    provider.createCardCharge.mockRejectedValueOnce(
      Object.assign(
        new IntegrationAdapterError(
          'MERCADOPAGO_CARD_CHARGE_FAILED',
          'HTTP500',
          true,
        ),
        { providerCauses: ['2131'] },
      ),
    );
    await expect(send()).resolves.toMatchObject({ outcome: 'unknown' });
    expect(charge.status).toBe('PENDING');
    expect(prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    { rail: 'PIX' },
    { status: 'PAID' },
    { paidAt: new Date() },
    { providerChargeId: 'provider-123' },
  ])(
    'does not use the durable marker when another fact contradicts it: %s',
    (override) => {
      expect(
        hasPaymentMethodUnresolved({
          rail: 'CARD',
          status: 'FAILED',
          settleError: PAYMENT_METHOD_UNRESOLVED_MARKER,
          providerChargeId: null,
          paidAt: null,
          ...override,
        }),
      ).toBe(false);
    },
  );
});
