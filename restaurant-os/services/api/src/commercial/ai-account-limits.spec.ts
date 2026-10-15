import { SubscriptionStatus } from '@prisma/client';
import { EntitlementsService } from './entitlements.service';
import { UsageReservationsService } from './usage-reservations.service';

const metrics = [
  'ai.cost.daily.cents',
  'ai.requests.month',
  'ai.recommendations.monthly',
  'ai.executions.monthly',
];

function fixture(
  capability: string,
  options: {
    enabled?: boolean;
    override?: boolean;
    subscription?: boolean;
  } = {},
) {
  const now = new Date();
  const periodStart = new Date(now.getTime() - 60_000);
  const periodEnd = new Date(now.getTime() + 86_400_000);
  const entitlement = {
    capability,
    enabled: options.enabled ?? true,
    limit: 1,
    config: null,
  };
  const subscription = {
    id: 'subscription-1',
    status: SubscriptionStatus.ACTIVE,
    startsAt: periodStart,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    trialEndsAt: null,
    graceEndsAt: null,
    planVersion: {
      plan: { code: 'FOUNDATION' },
      entitlements: [entitlement],
    },
  };
  const override = options.override
    ? { ...entitlement, id: 'override-1' }
    : null;
  const tx = {
    $queryRaw: jest.fn(),
    tenantSubscription: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          options.subscription === false ? [] : [subscription],
        ),
      findFirst: jest.fn().mockResolvedValue(subscription),
    },
    subscriptionOverride: {
      findFirst: jest.fn().mockResolvedValue(override),
      findMany: jest.fn().mockResolvedValue(override ? [override] : []),
    },
    usageEvent: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: 1_000_000 } }),
    },
    usageReservation: {
      findUnique: jest.fn().mockResolvedValue(null),
      aggregate: jest.fn().mockResolvedValue({ _sum: { reserved: 100_000 } }),
      create: jest.fn((input: { data: Record<string, unknown> }) =>
        Promise.resolve(input.data),
      ),
    },
  };
  const entitlements = new EntitlementsService(tx as never);
  const usage = new UsageReservationsService({} as never, entitlements);
  const input = {
    tenantId: 'tenant-1',
    metric: capability,
    reservationKey: 'request-1',
    quantity: 100,
    expiresAt: new Date(now.getTime() + 60_000),
  };
  return { tx, entitlements, usage, input, now };
}

describe('AI account allowances removed globally', () => {
  it.each(metrics)(
    'reserves and accounts for %s beyond an existing plan limit',
    async (metric) => {
      const { tx, usage, input } = fixture(metric);
      await expect(
        usage.reserveWithin(tx as never, input),
      ).resolves.toMatchObject({
        metric,
        reserved: 100,
        subscriptionId: 'subscription-1',
      });
      expect(tx.usageEvent.aggregate).toHaveBeenCalled();
      expect(tx.usageReservation.create).toHaveBeenCalledTimes(1);
    },
  );

  it.each(metrics)(
    'also ignores a numeric account override for %s',
    async (metric) => {
      const { tx, usage, input, entitlements, now } = fixture(metric, {
        override: true,
      });
      await expect(
        usage.reserveWithin(tx as never, input),
      ).resolves.toMatchObject({ reserved: 100 });
      await expect(
        entitlements.resolve('tenant-1', metric, now),
      ).resolves.toMatchObject({
        enabled: true,
        limit: null,
        source: 'OVERRIDE',
      });
      const summary = await entitlements.subscriptionSummary('tenant-1', now);
      expect(summary.entitlements[0].limit).toBeNull();
      expect(summary.overrides[0].limit).toBeNull();
    },
  );

  it.each(metrics)('preserves a disabled %s capability', async (metric) => {
    const { tx, usage, input } = fixture(metric, { enabled: false });
    await expect(usage.reserveWithin(tx as never, input)).rejects.toMatchObject(
      {
        response: { code: 'COMMERCIAL_QUOTA_EXCEEDED' },
      },
    );
    expect(tx.usageReservation.create).not.toHaveBeenCalled();
  });

  it('preserves the subscription requirement', async () => {
    const { tx, usage, input } = fixture(metrics[0], {
      subscription: false,
      override: true,
    });
    await expect(usage.reserveWithin(tx as never, input)).rejects.toMatchObject(
      {
        response: { code: 'COMMERCIAL_QUOTA_EXCEEDED' },
      },
    );
  });

  it('preserves quotas for non-AI services', async () => {
    const { tx, usage, input } = fixture('partner_api.requests.monthly');
    await expect(usage.reserveWithin(tx as never, input)).rejects.toMatchObject(
      {
        response: { code: 'COMMERCIAL_QUOTA_EXCEEDED', limit: 1 },
      },
    );
  });
});
