import { CostGuardService } from './cost-guard.service';

function build(aggregate: jest.Mock = jest.fn()) {
  const prisma = { aiPromptLog: { aggregate } };
  return {
    service: new CostGuardService(prisma as never),
    aggregate,
  };
}

describe('CostGuardService without account allowances', () => {
  it.each([0, -1, NaN, Infinity, -Infinity])(
    'refuses an invalid maximum call cost %p',
    async (maximumCallCostCents) => {
      const { service, aggregate } = build();
      await expect(
        service.withinBudget('tenant-1', maximumCallCostCents),
      ).resolves.toBe(false);
      expect(aggregate).not.toHaveBeenCalled();
    },
  );

  it('does not block existing or new accounts based on accumulated spend', async () => {
    const { service, aggregate } = build(
      jest.fn().mockResolvedValue({ _sum: { costCents: 1_000_000_000 } }),
    );
    for (const tenant of ['existing-account', 'new-account']) {
      await expect(service.withinBudget(tenant, 500)).resolves.toBe(true);
    }
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('keeps the read-only usage report scoped to the account', async () => {
    const { service, aggregate } = build(
      jest.fn().mockResolvedValue({ _sum: { costCents: 5_001 } }),
    );
    await expect(service.spentToday('tenant-1')).resolves.toBe(5_001);
    const calls = aggregate.mock.calls as unknown as Array<
      [{ where: { tenantId: string; createdAt: { gte: Date } } }]
    >;
    const query = calls[0][0];
    expect(query.where.tenantId).toBe('tenant-1');
    expect(query.where.createdAt.gte).toBeInstanceOf(Date);
  });
});
