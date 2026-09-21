import type { PaymentCharge } from '@prisma/client';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { MercadoPagoCardClient } from './mercadopago-card.client';
import { MercadoPagoPixClient } from './mercadopago.client';
import {
  isMercadoPagoAccountMismatch,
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

describe('MP account mismatch — evidence boundary', () => {
  it.each([
    [500, REFUSAL],
    [429, REFUSAL],
    [400, null],
    [400, 'unreadable'],
    [400, { ...REFUSAL, id: 987 }],
    [400, { ...REFUSAL, payment_id: 987 }],
    [400, { ...REFUSAL, status: 'approved' }],
    [400, { ...REFUSAL, error: 'internal_server_error' }],
    [400, { cause: [{ code: 2034 }] }],
    [400, { ...REFUSAL, cause: [{ code: 999 }] }],
  ])(
    'HTTP %s with ambiguous evidence is not a terminal refusal',
    (status, body) => {
      expect(isMercadoPagoAccountMismatch({ status, body })).toBe(false);
    },
  );

  it('preserves only sanitized cause codes', () => {
    expect(
      mercadoPagoErrorCauses({
        cause: [
          { code: 2034 },
          { code: 'SECRET\nvalue' },
          { description: 'secret' },
        ],
      }),
    ).toEqual(['2034']);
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
      await expect(client.consultCharge('987')).rejects.not.toBeInstanceOf(
        PaymentAccountMismatchError,
      );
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
