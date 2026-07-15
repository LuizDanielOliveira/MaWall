import { SubscriptionStatus } from '@prisma/client';
import { EntitlementsService } from './entitlements.service';

describe('EntitlementsService fail-closed overrides', () => {
  const override = {
    id: 'override-1',
    tenantId: 'tenant-1',
    capability: 'feature.public_api',
    enabled: true,
    limit: null,
    config: null,
    reason: 'temporary',
    actorId: 'actor-1',
    operationKey: 'operation-1',
    operationFingerprint: 'a'.repeat(64),
    expiresAt: null,
    revokedAt: null,
    revokedBy: null,
    createdAt: new Date(),
  };

  function db(candidates: unknown[]) {
    return {
      subscriptionOverride: {
        findFirst: jest.fn().mockResolvedValue(override),
      },
      tenantSubscription: {
        findMany: jest.fn().mockResolvedValue(candidates),
      },
    };
  }

  it('ignores a live override after the trial has expired', async () => {
    const now = new Date('2026-07-14T12:00:00.000Z');
    const database = db([
      {
        id: 'subscription-1',
        status: SubscriptionStatus.TRIAL,
        trialEndsAt: new Date('2026-07-14T11:59:59.000Z'),
        currentPeriodStart: new Date('2026-06-14T12:00:00.000Z'),
        currentPeriodEnd: new Date('2026-07-14T12:00:00.000Z'),
        planVersion: {
          plan: { code: 'TRIAL' },
          entitlements: [],
        },
      },
    ]);
    await expect(
      new EntitlementsService({} as never).resolveWithin(
        database as never,
        'tenant-1',
        'feature.public_api',
        now,
      ),
    ).resolves.toMatchObject({ enabled: false, source: 'NONE' });
  });

  it('ignores a live override when cancellation leaves no effective subscription', async () => {
    await expect(
      new EntitlementsService({} as never).resolveWithin(
        db([]) as never,
        'tenant-1',
        'feature.public_api',
      ),
    ).resolves.toMatchObject({ enabled: false, source: 'NONE' });
  });

  it('closes a trial exactly at the subscription period boundary', async () => {
    const now = new Date('2026-07-14T12:00:00.000Z');
    await expect(
      new EntitlementsService({} as never).resolveWithin(
        db([
          {
            id: 'subscription-1',
            status: SubscriptionStatus.TRIAL,
            trialEndsAt: new Date('2026-07-15T12:00:00.000Z'),
            currentPeriodStart: new Date('2026-06-14T12:00:00.000Z'),
            currentPeriodEnd: now,
            planVersion: {
              plan: { code: 'TRIAL' },
              entitlements: [],
            },
          },
        ]) as never,
        'tenant-1',
        'feature.public_api',
        now,
      ),
    ).resolves.toMatchObject({ enabled: false, source: 'NONE' });
  });

  it('keeps PAST_DUE access only before the exclusive grace boundary', async () => {
    const graceEndsAt = new Date('2026-07-21T12:00:00.000Z');
    const candidate = {
      id: 'subscription-1',
      status: SubscriptionStatus.PAST_DUE,
      trialEndsAt: null,
      graceEndsAt,
      currentPeriodStart: new Date('2026-06-14T12:00:00.000Z'),
      currentPeriodEnd: new Date('2026-07-14T12:00:00.000Z'),
      planVersion: {
        plan: { code: 'FOUNDATION' },
        entitlements: [],
      },
    };
    const service = new EntitlementsService({} as never);
    await expect(
      service.resolveWithin(
        db([candidate]) as never,
        'tenant-1',
        'feature.public_api',
        new Date(graceEndsAt.getTime() - 1),
      ),
    ).resolves.toMatchObject({ enabled: true, source: 'OVERRIDE' });
    await expect(
      service.resolveWithin(
        db([candidate]) as never,
        'tenant-1',
        'feature.public_api',
        graceEndsAt,
      ),
    ).resolves.toMatchObject({ enabled: false, source: 'NONE' });
  });
});

describe('EntitlementsService usage summary', () => {
  it('nao apresenta reservas ACTIVE que ja expiraram', async () => {
    const now = new Date('2026-07-14T12:00:00.000Z');
    const periodStart = new Date('2026-07-01T00:00:00.000Z');
    const periodEnd = new Date('2026-08-01T00:00:00.000Z');
    const groupByReservations = jest.fn().mockResolvedValue([]);
    const prisma = {
      tenantSubscription: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'subscription-1',
            status: SubscriptionStatus.ACTIVE,
            startsAt: periodStart,
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            trialEndsAt: null,
            graceEndsAt: null,
            planVersion: {
              plan: { code: 'FOUNDATION' },
              entitlements: [],
            },
          },
        ]),
      },
      usageEvent: { groupBy: jest.fn().mockResolvedValue([]) },
      usageReservation: { groupBy: groupByReservations },
    };

    await new EntitlementsService(prisma as never).usageSummary(
      'tenant-1',
      now,
    );

    const [reservationQuery] = groupByReservations.mock.calls[0] as unknown as [
      {
        where: {
          tenantId: string;
          subscriptionId: string;
          status: string;
          expiresAt: { gt: Date };
        };
      },
    ];
    expect(reservationQuery.where).toMatchObject({
      tenantId: 'tenant-1',
      subscriptionId: 'subscription-1',
      status: 'ACTIVE',
      expiresAt: { gt: now },
    });
  });
});
