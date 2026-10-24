import { SubscriptionStatus, TenantLifecycleStatus } from '@prisma/client';
import { TenantsService } from './tenants.service';

const start = new Date('2020-01-01T00:00:00Z');
const end = new Date('2099-01-01T00:00:00Z');
function tenant(id: string, lifecycleStatus = TenantLifecycleStatus.ACTIVE) {
  return {
    id,
    name: id,
    slug: id,
    createdAt: start,
    lifecycleStatus,
    lifecycleChangedAt:
      lifecycleStatus === TenantLifecycleStatus.ACTIVE ? null : start,
    anonymizedAt:
      lifecycleStatus === TenantLifecycleStatus.ANONYMIZED ? start : null,
    _count: { users: 2, branches: 1 },
  };
}
function subscription(
  tenantId: string,
  status = SubscriptionStatus.ACTIVE,
  id = `${tenantId}-sub`,
) {
  return {
    id,
    tenantId,
    status,
    startsAt: start,
    trialEndsAt: null,
    currentPeriodStart: start,
    currentPeriodEnd: end,
    graceEndsAt: end,
    planVersion: { plan: { code: 'FULL' } },
  };
}
function setup(
  tenants: ReturnType<typeof tenant>[],
  subscriptions: ReturnType<typeof subscription>[],
) {
  const prisma = {
    tenant: {
      findMany: jest
        .fn<Promise<typeof tenants>, [unknown]>()
        .mockResolvedValue(tenants),
    },
    tenantSubscription: {
      findMany: jest.fn().mockResolvedValue(subscriptions),
    },
  };
  const service = new TenantsService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { prisma, service };
}

describe('platform tenant list aggregate', () => {
  it('does not query subscriptions for an empty portfolio', async () => {
    const { prisma, service } = setup([], []);
    expect(await service.listAll()).toEqual([]);
    expect(prisma.tenant.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.tenantSubscription.findMany).not.toHaveBeenCalled();
  });

  it('uses two aggregate reads and the server account precedence for every tenant', async () => {
    const tenants = [
      tenant('active'),
      tenant('suspended', TenantLifecycleStatus.SUSPENDED),
      tenant('inactive', TenantLifecycleStatus.INACTIVE),
      tenant('anonymous', TenantLifecycleStatus.ANONYMIZED),
      tenant('missing'),
      tenant('blocked'),
      tenant('limited'),
      tenant('scheduled'),
    ];
    const subscriptions = tenants
      .filter((row) => row.id !== 'missing')
      .map((row) =>
        subscription(
          row.id,
          row.id === 'blocked'
            ? SubscriptionStatus.SUSPENDED
            : row.id === 'limited'
              ? SubscriptionStatus.LIMITED
              : row.id === 'scheduled'
                ? SubscriptionStatus.SUSPENSION_SCHEDULED
                : SubscriptionStatus.ACTIVE,
        ),
      );
    const { prisma, service } = setup(tenants, subscriptions);
    const rows = await service.listAll();
    expect(
      rows.map((row) => [row.id, row.account.state, row.account.canOperate]),
    ).toEqual([
      ['active', 'OPERATING', true],
      ['suspended', 'SUSPENDED', false],
      ['inactive', 'INACTIVE', false],
      ['anonymous', 'ANONYMIZED', false],
      ['missing', 'NO_SUBSCRIPTION', false],
      ['blocked', 'BILLING_BLOCKED', false],
      ['limited', 'OPERATING', true],
      ['scheduled', 'OPERATING', true],
    ]);
    expect(rows.find((row) => row.id === 'missing')?.subscription).toBeNull();
    expect(rows.find((row) => row.id === 'anonymous')).toMatchObject({
      anonymizedAt: start,
      account: {
        terminal: true,
        decidedBy: 'PLATFORM',
        subscriptionState: 'ACTIVE',
      },
    });
    expect(rows.find((row) => row.id === 'limited')?.subscription?.state).toBe(
      'LIMITED',
    );
    expect(
      rows.find((row) => row.id === 'scheduled')?.subscription?.state,
    ).toBe('SUSPENSION_SCHEDULED');
    expect(prisma.tenant.findMany).toHaveBeenCalledTimes(1);
    const tenantQuery: unknown = prisma.tenant.findMany.mock.calls[0]?.[0];
    expect(tenantQuery).toMatchObject({
      select: {
        lifecycleStatus: true,
        lifecycleChangedAt: true,
        anonymizedAt: true,
        _count: { select: { users: true, branches: true } },
      },
    });
    expect(prisma.tenantSubscription.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.tenantSubscription.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: { in: tenants.map((row) => row.id) } },
      }),
    );
  });

  it('prefers a current subscription over newer cancelled rows and otherwise keeps the most recent cancelled row', async () => {
    const { service } = setup(
      [tenant('a'), tenant('b')],
      [
        subscription('a', SubscriptionStatus.CANCELLED, 'a-new'),
        subscription('b', SubscriptionStatus.CANCELLED, 'b-new'),
        subscription('a', SubscriptionStatus.ACTIVE, 'a-current'),
        subscription('b', SubscriptionStatus.CANCELLED, 'b-old'),
      ],
    );
    const rows = await service.listAll();
    expect(rows[0].subscription?.id).toBe('a-current');
    expect(rows[1].subscription?.id).toBe('b-new');
    expect(rows[1].account).toMatchObject({
      state: 'BILLING_BLOCKED',
      subscriptionState: 'CANCELLED',
    });
  });

  it('does not translate failed reads into missing subscriptions', async () => {
    const { prisma, service } = setup([tenant('a')], []);
    const failure = new Error('read failed');
    prisma.tenantSubscription.findMany.mockRejectedValue(failure);
    await expect(service.listAll()).rejects.toBe(failure);
  });
});
