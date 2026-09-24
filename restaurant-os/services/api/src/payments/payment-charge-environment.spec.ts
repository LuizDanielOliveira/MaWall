import type { PaymentCharge } from '@prisma/client';
import { PaymentChargesService } from './payment-charges.service';

const scope = {
  tenantId: 'tenant-env',
  branchId: 'branch-env',
  chargeId: 'charge-env',
};
type Environment = 'production' | 'sandbox';

function build(
  rail: 'CARD' | 'PIX',
  reservedEnvironment: Environment,
  currentEnvironment: Environment,
) {
  const charge = {
    id: scope.chargeId,
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    publicOrderTicketId: 'ticket-env',
    rail,
    provider: 'mercadopago',
    accountRef: 'same-provider-account',
    environment: reservedEnvironment,
    amountCents: 400,
    installments: 1,
    status: 'PENDING',
    providerChargeId: null,
    paidAt: null,
    settleError: null,
    expiresAt: new Date(Date.now() + 600_000),
    qrText: null,
  } as PaymentCharge;
  const prisma = {
    hasAmbientTransaction: jest.fn().mockReturnValue(false),
    paymentCharge: {
      findFirst: jest.fn(() => Promise.resolve({ ...charge })),
      update: jest.fn(({ data }: { data: Partial<PaymentCharge> }) => {
        Object.assign(charge, data);
        return Promise.resolve({ ...charge });
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    publicOrderTicket: {
      findFirst: jest.fn().mockResolvedValue({ customerName: 'Fixture' }),
    },
  };
  const cardResult = {
    outcome: 'AUTHORIZED',
    providerChargeId: 'mp-env',
    paidCents: 400,
    feeCents: 10,
    settlementDateIso: null,
    accountRef: charge.accountRef,
    providerStatus: 'approved/accredited',
    providerStatusDetail: 'accredited',
    card: {
      brand: 'master',
      last4: '1111',
      threeDSStatus: null,
      authorizationCode: 'fixture',
    },
  };
  const provider = {
    provider: 'mercadopago',
    accountRef: charge.accountRef,
    environment: currentEnvironment,
    createCardCharge: jest.fn().mockResolvedValue(cardResult),
    createPixCharge: jest.fn().mockResolvedValue({
      providerChargeId: 'mp-env',
      accountRef: charge.accountRef,
      qrText: 'pix-fixture',
      qrImageUrl: null,
    }),
  };
  const registry = { for: jest.fn().mockResolvedValue(provider) };
  const releaseAfterPayment = jest.fn().mockResolvedValue(undefined);
  const service = new PaymentChargesService(
    prisma as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    registry as never,
    registry as never,
    undefined,
    { releaseAfterPayment } as never,
  );
  const send = () =>
    rail === 'CARD'
      ? service.chargeReservedCard({
          ...scope,
          cardToken: 'fixture-token',
          paymentMethodId: 'master',
          payerEmail: 'fixture@example.test',
        })
      : service.issueTicketPixChargeQr(scope);
  return { charge, prisma, provider, registry, releaseAfterPayment, send };
}

describe('reserva financeira permanece no ambiente original após refazer vínculo', () => {
  it.each([
    ['CARD', 'production', 'sandbox'],
    ['CARD', 'sandbox', 'production'],
    ['PIX', 'production', 'sandbox'],
    ['PIX', 'sandbox', 'production'],
  ] as const)(
    '%s %s→%s recusa antes de qualquer envio e não declara pagamento ou recusa financeira',
    async (rail, reserved, current) => {
      const h = build(rail, reserved, current);
      await expect(h.send()).rejects.toMatchObject({
        response: { code: `${rail}_ENVIRONMENT_CHANGED` },
      });
      expect(h.provider.createCardCharge).not.toHaveBeenCalled();
      expect(h.provider.createPixCharge).not.toHaveBeenCalled();
      expect(h.prisma.paymentCharge.update).not.toHaveBeenCalled();
      expect(h.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
      expect(h.releaseAfterPayment).not.toHaveBeenCalled();
      expect(h.charge).toMatchObject({
        environment: reserved,
        status: 'PENDING',
        providerChargeId: null,
        paidAt: null,
      });
    },
  );

  it.each(['production', 'sandbox'] as const)(
    'cartão %s aprovado no mesmo ambiente conserva captura por valor exato e liberação',
    async (environment) => {
      const h = build('CARD', environment, environment);
      await expect(h.send()).resolves.toEqual({
        outcome: 'paid',
        chargeId: scope.chargeId,
      });
      expect(h.provider.createCardCharge).toHaveBeenCalledWith(
        expect.objectContaining({
          referenceId: scope.chargeId,
          idempotencyKey: scope.chargeId,
          amountCents: 400,
        }),
      );
      expect(h.charge).toMatchObject({
        environment,
        status: 'PAID',
        providerChargeId: 'mp-env',
        feeCents: 10,
        netCents: 390,
      });
      expect(h.releaseAfterPayment).toHaveBeenCalledWith({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        ticketId: 'ticket-env',
      });
    },
  );

  it.each(['production', 'sandbox'] as const)(
    'Pix %s no mesmo ambiente emite QR sem declarar pagamento',
    async (environment) => {
      const h = build('PIX', environment, environment);
      await h.send();
      expect(h.provider.createPixCharge).toHaveBeenCalledWith(
        expect.objectContaining({
          referenceId: scope.chargeId,
          idempotencyKey: scope.chargeId,
          amountCents: 400,
        }),
      );
      expect(h.charge).toMatchObject({
        environment,
        status: 'PENDING',
        qrText: 'pix-fixture',
        paidAt: null,
      });
      expect(h.releaseAfterPayment).not.toHaveBeenCalled();
    },
  );

  it('uma captura de produção já confirmada conserva PAID após alteração de ambiente, sem cobrar novamente', async () => {
    const h = build('CARD', 'production', 'sandbox');
    h.charge.status = 'PAID';
    h.charge.paidAt = new Date();
    h.charge.providerChargeId = 'mp-already-paid';
    await expect(h.send()).resolves.toEqual({
      outcome: 'paid',
      chargeId: scope.chargeId,
    });
    expect(h.registry.for).not.toHaveBeenCalled();
    expect(h.prisma.paymentCharge.update).not.toHaveBeenCalled();
    expect(h.provider.createCardCharge).not.toHaveBeenCalled();
  });

  it('conta diferente continua recusada pelo código anterior independentemente do ambiente', async () => {
    const h = build('CARD', 'production', 'sandbox');
    h.provider.accountRef = 'another-provider-account';
    await expect(h.send()).rejects.toMatchObject({
      response: { code: 'CARD_ACCOUNT_CHANGED' },
    });
    expect(h.provider.createCardCharge).not.toHaveBeenCalled();
  });
});
