import { CostGuardService } from './cost-guard.service';

function build(cap: unknown, aggregate: jest.Mock = jest.fn()) {
  const prisma = { aiPromptLog: { aggregate } };
  const config = {
    get: jest.fn((_key: string, fallback?: unknown) => cap ?? fallback),
  };
  return {
    service: new CostGuardService(prisma as never, config as never),
    aggregate,
  };
}

describe('CostGuardService fail-closed boundary', () => {
  it.each([undefined, 0, '0', -1, 'invalid'])(
    'refuses a billable call when the cap is %p',
    async (cap) => {
      const { service, aggregate } = build(cap);
      await expect(service.withinBudget('tenant-1', 1)).resolves.toBe(false);
      expect(aggregate).not.toHaveBeenCalled();
    },
  );

  it('refuses a call when spend cannot be measured', async () => {
    const { service, aggregate } = build(
      1_000,
      jest.fn().mockRejectedValue(new Error('private database detail')),
    );
    await expect(service.withinBudget('tenant-1', 1)).resolves.toBe(false);
    expect(aggregate).toHaveBeenCalledTimes(1);
  });

  it('allows only measured spend below a positive cap', async () => {
    const { service } = build(
      1_000,
      jest.fn().mockResolvedValue({ _sum: { costCents: 999 } }),
    );
    await expect(service.withinBudget('tenant-1', 1)).resolves.toBe(true);
  });

  it('reserves headroom for the whole maximum call cost', async () => {
    const { service } = build(
      1_000,
      jest.fn().mockResolvedValue({ _sum: { costCents: 999 } }),
    );
    await expect(service.withinBudget('tenant-1', 2)).resolves.toBe(false);
  });
});
