import { PaymentChargeRail } from '@prisma/client';
import { PaymentChargesService } from './payment-charges.service';
import type { CardOnlineChargeStatus } from './card-online-provider.port';

const NOW = new Date('2026-09-21T22:00:00.000Z');
const SCOPE = { tenantId: 'tenant-card', branchId: 'branch-card' };
const CALL = { ...SCOPE, chargeId: 'charge-card' };
const PENDING: CardOnlineChargeStatus = {
  paid: false,
  paidCents: null,
  feeCents: null,
  settlementDateIso: null,
  providerStatus: 'in_process',
  providerStatusDetail: 'pending_review_manual',
};

// Exercise the real service through settlement/expiry. Only persistence and
// provider transport are doubles; an empty search must not bypass expiry.
function build(options: { expired?: boolean; knownId?: boolean } = {}) {
  const row = {
    id: CALL.chargeId,
    ...SCOPE,
    publicOrderTicketId: 'ticket-card',
    billId: null,
    provider: 'mercadopago',
    providerChargeId: options.knownId ? 'mp-card' : null,
    environment: 'production',
    accountRef: 'account-card',
    rail: PaymentChargeRail.CARD,
    status: 'PENDING',
    paidAt: null as Date | null,
    amountCents: 100,
    settleError: null,
    expiresAt: new Date(NOW.getTime() + (options.expired ? -60_000 : 60_000)),
  };
  type Update = {
    where: {
      tenantId: string;
      branchId: string;
      id: string;
      status: string;
      providerChargeId: null;
    };
    data: { status?: string; providerChargeId?: string };
  };
  const updateMany = jest.fn((args: Update) => {
    const matches = Object.entries(args.where).every(
      ([key, value]) => row[key as keyof typeof row] === value,
    );
    if (matches) Object.assign(row, args.data);
    return Promise.resolve({ count: matches ? 1 : 0 });
  });
  const prisma = {
    paymentCharge: {
      findUnique: jest.fn(() => Promise.resolve({ ...row })),
      findMany: jest.fn(() => Promise.resolve([{ ...row }])),
      update: jest.fn(({ data }: { data: Partial<typeof row> }) => {
        Object.assign(
          row,
          Object.fromEntries(
            Object.entries(data).filter(([, value]) => value !== undefined),
          ),
        );
        return Promise.resolve({ ...row });
      }),
      updateMany,
    },
    publicOrderTicket: {
      findFirst: jest.fn(() => Promise.resolve({ status: 'PENDING_REVIEW' })),
    },
  };
  const findChargeByReference = jest.fn<
    Promise<(CardOnlineChargeStatus & { providerChargeId: string }) | null>,
    [string]
  >(() => Promise.resolve(null));
  const consultCharge = jest.fn<Promise<CardOnlineChargeStatus>, [string]>(() =>
    Promise.resolve(PENDING),
  );
  const provider = {
    environment: 'production' as const,
    accountRef: 'account-card',
    findChargeByReference,
    consultCharge,
  };
  const registry = { for: jest.fn(() => Promise.resolve(provider)) };
  const bills = { registerPayment: jest.fn() };
  const release = { releaseAfterPayment: jest.fn(() => Promise.resolve()) };
  const service = new PaymentChargesService(
    prisma as never,
    { enabled: () => false } as never,
    bills as never,
    undefined,
    undefined,
    undefined,
    registry as never,
    undefined,
    release as never,
  );
  return {
    service,
    row,
    prisma,
    registry,
    findChargeByReference,
    consultCharge,
    bills,
    release,
  };
}

describe('public card reconciliation without a provider payment id', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it('expires an overdue reservation after the authoritative search finds nothing', async () => {
    const target = build({ expired: true });

    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.findChargeByReference).toHaveBeenCalledWith(
      CALL.chargeId,
      100,
    );
    expect(target.row.status).toBe('EXPIRED');
    expect(target.prisma.paymentCharge.updateMany).toHaveBeenCalledWith({
      where: {
        ...SCOPE,
        id: CALL.chargeId,
        status: 'PENDING',
        providerChargeId: null,
      },
      data: { status: 'EXPIRED' },
    });
    expect(target.consultCharge).not.toHaveBeenCalled();
    expect(target.bills.registerPayment).not.toHaveBeenCalled();
  });

  it('keeps an unexpired reservation pending when the search finds nothing', async () => {
    const target = build();

    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.row.status).toBe('PENDING');
    expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
    expect(target.bills.registerPayment).not.toHaveBeenCalled();
  });

  it('does not convert a failed search into evidence for expiration', async () => {
    const target = build({ expired: true });
    target.findChargeByReference.mockRejectedValueOnce(
      new Error('gateway 502'),
    );

    await expect(
      target.service.reconcilePublicOrderCharge(CALL),
    ).rejects.toThrow('gateway 502');

    expect(target.row.status).toBe('PENDING');
    expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
    expect(target.bills.registerPayment).not.toHaveBeenCalled();
  });

  it('does not expire without an authoritative provider', async () => {
    const target = build({ expired: true });
    target.registry.for.mockRejectedValue(new Error('credential unavailable'));

    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.row.status).toBe('PENDING');
    expect(target.findChargeByReference).not.toHaveBeenCalled();
    expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
  });

  it('persists a recovered provider id with CAS before consulting its current state', async () => {
    const target = build();
    target.findChargeByReference.mockResolvedValueOnce({
      ...PENDING,
      providerChargeId: 'mp-recovered',
    });

    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.row.providerChargeId).toBe('mp-recovered');
    expect(target.row.status).toBe('PENDING');
    expect(target.consultCharge).toHaveBeenCalledWith('mp-recovered', {
      referenceId: CALL.chargeId,
      amountCents: 100,
    });
    expect(
      target.prisma.paymentCharge.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(target.consultCharge.mock.invocationCallOrder[0]);
    expect(target.bills.registerPayment).not.toHaveBeenCalled();
  });

  it.each([
    { provider: 'pagseguro' },
    { environment: 'sandbox' },
    { accountRef: 'account-before-relink' },
  ])(
    'does not expire from a search in the wrong provider/account/environment: %j',
    async (original) => {
      const target = build({ expired: true });
      Object.assign(target.row, original);

      await target.service.reconcilePublicOrderCharge(CALL);

      expect(target.row.status).toBe('PENDING');
      expect(target.findChargeByReference).not.toHaveBeenCalled();
      expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
    },
  );

  it('preserves a webhook that wins the race with reference recovery', async () => {
    const target = build({ expired: true });
    target.findChargeByReference.mockImplementationOnce(() => {
      target.row.providerChargeId = 'mp-webhook';
      target.row.status = 'PAID';
      return Promise.resolve({ ...PENDING, providerChargeId: 'mp-recovered' });
    });

    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.row).toMatchObject({
      status: 'PAID',
      providerChargeId: 'mp-webhook',
    });
    expect(target.consultCharge).not.toHaveBeenCalled();
    expect(target.bills.registerPayment).not.toHaveBeenCalled();
  });

  it('re-reads the charge after an empty search instead of expiring a concurrent payment', async () => {
    const target = build({ expired: true });
    target.findChargeByReference.mockImplementationOnce(() => {
      target.row.providerChargeId = 'mp-webhook';
      target.row.status = 'PAID';
      return Promise.resolve(null);
    });

    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.row).toMatchObject({
      status: 'PAID',
      providerChargeId: 'mp-webhook',
    });
    expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
    expect(target.bills.registerPayment).not.toHaveBeenCalled();
  });

  it('does not search by reference when the payment id is already known', async () => {
    const target = build({ knownId: true });

    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.findChargeByReference).not.toHaveBeenCalled();
    expect(target.consultCharge).toHaveBeenCalledWith('mp-card', {
      referenceId: CALL.chargeId,
      amountCents: 100,
    });
    expect(target.row.status).toBe('PENDING');
  });

  it('replaying expiry neither searches again nor creates a ledger payment', async () => {
    const target = build({ expired: true });

    await target.service.reconcilePublicOrderCharge(CALL);
    await target.service.reconcilePublicOrderCharge(CALL);

    expect(target.row.status).toBe('EXPIRED');
    expect(target.findChargeByReference).toHaveBeenCalledTimes(1);
    expect(target.prisma.paymentCharge.updateMany).toHaveBeenCalledTimes(1);
    expect(target.bills.registerPayment).not.toHaveBeenCalled();
  });

  describe('the general payment reconciliation job uses the same authority', () => {
    it('recovers an approved payment even when its local reservation expired', async () => {
      const target = build({ expired: true });
      const approved = {
        ...PENDING,
        providerChargeId: 'mp-recovered',
        paid: true,
        paidCents: 100,
        providerStatus: 'approved',
        providerStatusDetail: 'accredited',
      };
      target.findChargeByReference.mockResolvedValueOnce(approved);
      target.consultCharge.mockResolvedValueOnce(approved);

      const summary = await target.service.reconcileStuckCharges({
        scope: SCOPE,
      });

      expect(summary).toMatchObject({
        scanned: 1,
        prepaidAwaitingReview: 1,
        expired: 0,
        failed: 0,
      });
      expect(target.row).toMatchObject({
        status: 'PAID',
        providerChargeId: 'mp-recovered',
      });
      expect(target.release.releaseAfterPayment).toHaveBeenCalledWith({
        ...SCOPE,
        ticketId: 'ticket-card',
      });
      // The public ticket has no bill yet; acceptance owns the ledger entry.
      expect(target.bills.registerPayment).not.toHaveBeenCalled();
    });

    it('expires only after a successful empty search, with the card registry alone', async () => {
      const target = build({ expired: true });

      const summary = await target.service.reconcileStuckCharges({
        scope: SCOPE,
      });

      expect(summary).toMatchObject({ scanned: 1, expired: 1, failed: 0 });
      expect(target.findChargeByReference).toHaveBeenCalledWith(
        CALL.chargeId,
        100,
      );
      expect(target.row.status).toBe('EXPIRED');
      expect(target.bills.registerPayment).not.toHaveBeenCalled();
    });

    it('reports a provider transport failure and keeps the overdue reservation pending', async () => {
      const target = build({ expired: true });
      target.findChargeByReference.mockRejectedValueOnce(
        new Error('gateway 502'),
      );

      const summary = await target.service.reconcileStuckCharges({
        scope: SCOPE,
      });

      expect(summary).toMatchObject({ scanned: 1, failed: 1, expired: 0 });
      expect(target.row.status).toBe('PENDING');
      expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      { environment: 'sandbox' },
      { accountRef: 'account-before-relink' },
    ])(
      'does not expire when the original account is unavailable: %j',
      async (original) => {
        const target = build({ expired: true });
        Object.assign(target.row, original);

        const summary = await target.service.reconcileStuckCharges({
          scope: SCOPE,
        });

        expect(summary).toMatchObject({
          scanned: 1,
          stillPending: 1,
          expired: 0,
        });
        expect(target.findChargeByReference).not.toHaveBeenCalled();
        expect(target.row.status).toBe('PENDING');
        expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
      },
    );

    it('does not bypass an unavailable provider by settling again after the recovery returns', async () => {
      const target = build({ expired: true });
      target.registry.for.mockRejectedValue(
        new Error('credential unavailable'),
      );

      const summary = await target.service.reconcileStuckCharges({
        scope: SCOPE,
      });

      expect(summary).toMatchObject({
        scanned: 1,
        stillPending: 1,
        expired: 0,
      });
      expect(target.row.status).toBe('PENDING');
      expect(target.prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
    });
  });
});
