import type { PaymentCharge } from '@prisma/client';
import {
  IntegrationAdapterError,
  type HttpResponse,
} from '../integrations/contracts/integration-adapter';
import { MercadoPagoCardClient } from './mercadopago-card.client';
import { MercadoPagoPixClient } from './mercadopago.client';
import {
  isMercadoPagoAccountMismatch,
  MERCADOPAGO_CAUSE_MALFORMED,
  MERCADOPAGO_CAUSES_TRUNCATED,
  mercadoPagoErrorCauses,
  PAYMENT_ACCOUNT_MISMATCH_MARKER,
  PaymentAccountMismatchError,
} from './payment-account-mismatch';
import { PaymentChargesService } from './payment-charges.service';

const REFUSAL = {
  error: 'bad_request',
  status: 400,
  cause: [{ code: 2034, description: 'sensitive-provider-description' }],
};
const CREDENTIAL = {
  accessToken: 'fixture-not-a-real-token',
  publicKey: 'TEST-fixture',
  accountRef: '12345',
  environment: 'sandbox' as const,
  notificationUrl: 'https://example.test/webhook',
};
const SCOPE = { tenantId: 't1', branchId: 'b1', chargeId: 'charge-1' };
const CARD = {
  ...SCOPE,
  cardToken: 'token-fixture',
  paymentMethodId: 'master',
};
const AMBIGUOUS: HttpResponse[] = [
  { status: 500, body: REFUSAL },
  { status: 429, body: REFUSAL },
  { status: 200, body: REFUSAL },
  ...[
    null,
    'unreadable',
    [],
    { cause: [{ code: 2034 }] },
    { ...REFUSAL, id: 987 },
    { ...REFUSAL, id: null },
    { ...REFUSAL, payment_id: 987 },
    { ...REFUSAL, status: '400' },
    { ...REFUSAL, status: 'approved' },
    { ...REFUSAL, error: 'internal_server_error' },
    { ...REFUSAL, status_detail: 'accredited' },
    { ...REFUSAL, transaction_amount: 4 },
    { ...REFUSAL, transaction_details: { total_paid_amount: 4 } },
    { ...REFUSAL, paidAt: '2026-09-22T00:00:00Z' },
    { ...REFUSAL, charges: [{ id: 'payment-987' }] },
    { ...REFUSAL, cause: [] },
    { ...REFUSAL, cause: [{ code: 999 }] },
    { ...REFUSAL, cause: [{ code: 2034 }, { code: 999 }] },
    { ...REFUSAL, cause: [{ code: 2034 }, { code: 2131 }] },
    { ...REFUSAL, cause: [{ code: 2131 }, { code: 2034 }] },
    { ...REFUSAL, cause: [{ code: 2034 }, null] },
    { ...REFUSAL, cause: [{ code: 2034 }, { code: 2034 }] },
    {
      ...REFUSAL,
      cause: [
        ...Array.from({ length: 8 }, () => ({ code: 2034 })),
        { code: 2131 },
      ],
    },
    { ...REFUSAL, cause: [{ code: '2034\n' }] },
    { ...REFUSAL, cause: [{ code: 2034, payment_id: 987 }] },
    { ...REFUSAL, cause: [{ code: 2034, data: { id: 987 } }] },
    { ...REFUSAL, cause: [{ code: 2034, data: [{ id: 987 }] }] },
    {
      ...REFUSAL,
      cause: [{ code: 2034, description: { status: 'approved' } }],
    },
    { ...REFUSAL, message: { status: 'approved' } },
  ].map((body) => ({ status: 400, body })),
];

describe('MP account mismatch — evidence boundary', () => {
  it.each([2034, '2034'])(
    'accepts one complete cause %s without payment evidence',
    (code) => {
      expect(
        isMercadoPagoAccountMismatch({
          status: 400,
          body: {
            ...REFUSAL,
            message: 'sensitive-provider-message',
            cause: [{ code, description: 'private', data: [] }],
          },
        }),
      ).toBe(true);
    },
  );

  describe.each(['CARD', 'PIX'] as const)('%s creation', (rail) => {
    it.each(AMBIGUOUS.map((response, index) => [index, response] as const))(
      'keeps ambiguous response %s outside terminal classifiers',
      async (_index, response) => {
        expect(isMercadoPagoAccountMismatch(response)).toBe(false);
        const http = { request: jest.fn().mockResolvedValue(response) };
        const request =
          rail === 'CARD'
            ? new MercadoPagoCardClient(CREDENTIAL, http).createCardCharge({
                referenceId: 'charge-1',
                amountCents: 400,
                installments: 1,
                cardToken: CARD.cardToken,
                paymentMethodId: 'master',
                payerEmail: 'fixture@example.test',
                idempotencyKey: 'charge-1',
              })
            : new MercadoPagoPixClient(CREDENTIAL, http).createPixCharge({
                referenceId: 'charge-1',
                amountCents: 400,
                expiresAtIso: new Date(Date.now() + 600_000).toISOString(),
                idempotencyKey: 'charge-1',
              });
        await expect(request).rejects.not.toBeInstanceOf(
          PaymentAccountMismatchError,
        );
        expect(http.request).toHaveBeenCalledTimes(1);
      },
    );
  });

  it('preserves only sanitized cause codes, and marks what it cannot read', () => {
    // O texto de fora continua sem atravessar; o que muda (R4, N1 da revisao
    // de pagamento da R3) e que o item ilegivel deixa uma MARCA em vez de
    // sumir — senao o classificador veria so a parte legivel.
    const causes = mercadoPagoErrorCauses({
      cause: [
        { code: 2034 },
        { code: 'SECRET\nvalue' },
        { description: 'secret' },
        null,
        ['4037'],
        { code: { nested: 1 } },
      ],
    });
    expect(causes).toEqual([
      '2034',
      MERCADOPAGO_CAUSE_MALFORMED,
      MERCADOPAGO_CAUSE_MALFORMED,
      MERCADOPAGO_CAUSE_MALFORMED,
      MERCADOPAGO_CAUSE_MALFORMED,
      MERCADOPAGO_CAUSE_MALFORMED,
    ]);
    expect(JSON.stringify(causes)).not.toMatch(/SECRET|secret|nested/);
  });

  it('cuts at eight causes and says it cut (never silently)', () => {
    const nove = mercadoPagoErrorCauses({
      cause: Array.from({ length: 9 }, () => ({ code: 4037 })),
    });
    expect(nove).toEqual([
      ...Array.from({ length: 8 }, () => '4037'),
      MERCADOPAGO_CAUSES_TRUNCATED,
    ]);
    const oito = mercadoPagoErrorCauses({
      cause: Array.from({ length: 8 }, () => ({ code: 4037 })),
    });
    expect(oito).toEqual(Array.from({ length: 8 }, () => '4037'));
    // Sem lista legivel continua sem causa nenhuma: o classificador ja trata
    // "sem causa" como desconhecido.
    expect(mercadoPagoErrorCauses({ cause: { code: 4037 } })).toEqual([]);
    expect(mercadoPagoErrorCauses('<html/>')).toEqual([]);
    expect(mercadoPagoErrorCauses({ cause: [] })).toEqual([]);
  });

  it.each(['CARD', 'PIX'] as const)(
    '%s recognizes only refused creation',
    async (rail) => {
      const http = {
        request: jest.fn().mockResolvedValue({ status: 400, body: REFUSAL }),
      };
      const call =
        rail === 'CARD'
          ? new MercadoPagoCardClient(CREDENTIAL, http).createCardCharge({
              referenceId: 'charge-1',
              amountCents: 400,
              installments: 1,
              cardToken: CARD.cardToken,
              paymentMethodId: 'master',
              payerEmail: 'fixture@example.test',
              idempotencyKey: 'charge-1',
            })
          : new MercadoPagoPixClient(CREDENTIAL, http).createPixCharge({
              referenceId: 'charge-1',
              amountCents: 400,
              expiresAtIso: new Date(Date.now() + 600_000).toISOString(),
              idempotencyKey: 'charge-1',
            });
      await expect(call).rejects.toBeInstanceOf(PaymentAccountMismatchError);
      await expect(call).rejects.not.toThrow('sensitive-provider-description');
    },
  );

  it.each(['CARD', 'PIX'] as const)(
    '%s does not classify a consultation as refused creation',
    async (rail) => {
      const http = {
        request: jest.fn().mockResolvedValue({ status: 400, body: REFUSAL }),
      };
      const client =
        rail === 'CARD'
          ? new MercadoPagoCardClient(CREDENTIAL, http)
          : new MercadoPagoPixClient(CREDENTIAL, http);
      await expect(
        client.consultCharge('987', {
          referenceId: 'charge-1',
          amountCents: 400,
        }),
      ).rejects.not.toBeInstanceOf(PaymentAccountMismatchError);
    },
  );

  it.each(['CARD', 'PIX'] as const)(
    '%s keeps HTTP500/2034 ambiguous',
    async (rail) => {
      const http = {
        request: jest.fn().mockResolvedValue({ status: 500, body: REFUSAL }),
      };
      const call =
        rail === 'CARD'
          ? new MercadoPagoCardClient(CREDENTIAL, http).createCardCharge({
              referenceId: 'charge-1',
              amountCents: 400,
              installments: 1,
              cardToken: CARD.cardToken,
              paymentMethodId: 'master',
              payerEmail: 'fixture@example.test',
              idempotencyKey: 'charge-1',
            })
          : new MercadoPagoPixClient(CREDENTIAL, http).createPixCharge({
              referenceId: 'charge-1',
              amountCents: 400,
              expiresAtIso: new Date(Date.now() + 600_000).toISOString(),
              idempotencyKey: 'charge-1',
            });
      await expect(call).rejects.toMatchObject({
        retryable: true,
        providerCauses: ['2034'],
      });
      await expect(call).rejects.not.toBeInstanceOf(
        PaymentAccountMismatchError,
      );
    },
  );
});

function chargeHarness(rail: 'CARD' | 'PIX') {
  const charge = {
    id: SCOPE.chargeId,
    tenantId: SCOPE.tenantId,
    branchId: SCOPE.branchId,
    publicOrderTicketId: 'ticket-1',
    rail,
    provider: 'mercadopago',
    accountRef: CREDENTIAL.accountRef,
    environment: 'sandbox',
    amountCents: 400,
    installments: 1,
    status: 'PENDING',
    providerChargeId: null,
    paidAt: null,
    settleError: null,
    expiresAt: new Date(Date.now() + 600_000),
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
      update: jest
        .fn()
        .mockImplementation((args: { data: Partial<PaymentCharge> }) => {
          Object.assign(charge, args.data);
          return Promise.resolve({ ...charge });
        }),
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
      .mockRejectedValue(new PaymentAccountMismatchError()),
    createPixCharge: jest
      .fn()
      .mockRejectedValue(new PaymentAccountMismatchError()),
  };
  const registry = { for: jest.fn().mockResolvedValue(provider) };
  const service = new PaymentChargesService(
    prisma as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    registry as never,
    registry as never,
  );
  const send = () =>
    rail === 'CARD'
      ? service.chargeReservedCard(CARD)
      : service.issueTicketPixChargeQr(SCOPE);
  const create =
    rail === 'CARD' ? provider.createCardCharge : provider.createPixCharge;
  return { service, prisma, provider, charge, send, create };
}

describe.each(['CARD', 'PIX'] as const)(
  '%s — durable refusal and financial CAS',
  (rail) => {
    it('marks FAILED without invented payment identity and replays without another creation', async () => {
      const { service, prisma, charge, send, create } = chargeHarness(rail);
      await expect(send()).rejects.toBeInstanceOf(PaymentAccountMismatchError);
      expect(charge).toMatchObject({
        status: 'FAILED',
        providerChargeId: null,
        paidAt: null,
        settleError: PAYMENT_ACCOUNT_MISMATCH_MARKER,
      });
      expect(prisma.paymentCharge.updateMany).toHaveBeenCalledWith({
        where: {
          id: SCOPE.chargeId,
          tenantId: 't1',
          branchId: 'b1',
          provider: 'mercadopago',
          status: 'PENDING',
          providerChargeId: null,
          paidAt: null,
        },
        data: {
          status: 'FAILED',
          settleError: PAYMENT_ACCOUNT_MISMATCH_MARKER,
        },
      });
      await expect(send()).rejects.toBeInstanceOf(PaymentAccountMismatchError);
      await expect(
        service.assertTicketPaymentNotRefused(SCOPE),
      ).rejects.toBeInstanceOf(PaymentAccountMismatchError);
      expect(create).toHaveBeenCalledTimes(1);
      expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
    });

    it.each(['PAID', 'SETTLED', 'PENDING'] as const)(
      'does not overwrite a concurrent %s payment',
      async (status) => {
        const { prisma, charge, send } = chargeHarness(rail);
        prisma.paymentCharge.updateMany.mockImplementationOnce(() => {
          Object.assign(charge, {
            status,
            providerChargeId: 'provider-123',
            paidAt: status === 'PENDING' ? null : new Date(),
          });
          return Promise.resolve({ count: 0 });
        });
        const result = await send();
        expect(charge).toMatchObject({
          status,
          providerChargeId: 'provider-123',
          settleError: null,
        });
        if (rail === 'CARD')
          expect(result).toMatchObject({
            outcome: status === 'PENDING' ? 'unknown' : 'paid',
          });
        else
          expect(result).toMatchObject({
            status,
            providerChargeId: 'provider-123',
          });
        expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      new Error('socket hang up'),
      Object.assign(new IntegrationAdapterError('MP_FAILED', 'HTTP500', true), {
        providerCauses: ['2034'],
      }),
    ])('keeps ambiguous failure pending', async (error) => {
      const { prisma, charge, send, create } = chargeHarness(rail);
      create.mockRejectedValueOnce(error);
      if (rail === 'CARD')
        await expect(send()).resolves.toMatchObject({ outcome: 'unknown' });
      else await expect(send()).rejects.toBe(error);
      expect(charge.status).toBe('PENDING');
      expect(charge.providerChargeId).toBeNull();
      if (rail === 'CARD') {
        expect(prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
      } else {
        expect(prisma.paymentCharge.updateMany).toHaveBeenCalledWith({
          where: {
            tenantId: 't1',
            branchId: 'b1',
            id: SCOPE.chargeId,
            status: 'PENDING',
            providerChargeId: null,
          },
          data: { settleError: error.name },
        });
      }
    });

    if (rail === 'PIX') {
      it('a late transport failure cannot erase a concurrent definitive marker', async () => {
        const { charge, create, send } = chargeHarness(rail);
        create.mockImplementationOnce(() => {
          Object.assign(charge, {
            status: 'FAILED',
            settleError: PAYMENT_ACCOUNT_MISMATCH_MARKER,
          });
          return Promise.reject(new Error('late HTTP500'));
        });
        await expect(send()).rejects.toThrow('late HTTP500');
        expect(charge).toMatchObject({
          status: 'FAILED',
          settleError: PAYMENT_ACCOUNT_MISMATCH_MARKER,
        });
      });
    }
  },
);
