import { Logger } from '@nestjs/common';
import {
  PatternCycleService,
  PatternCycleTickError,
} from './pattern-cycle.service';

const scheduledAt = new Date('2026-07-14T12:00:00.000Z');

function build() {
  const prisma = {
    branch: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'branch-a', tenantId: 'tenant-a' },
        { id: 'branch-b', tenantId: 'tenant-b' },
      ]),
    },
  };
  const patterns = { computeAndStore: jest.fn().mockResolvedValue({}) };
  const forecast = { computeAndStore: jest.fn().mockResolvedValue({}) };
  const accuracy = { computeAndStore: jest.fn().mockResolvedValue({}) };
  const menu = { latest: jest.fn().mockResolvedValue({}) };
  const demand = { latest: jest.fn().mockResolvedValue({}) };
  const bandit = { ingest: jest.fn().mockResolvedValue({}) };
  return {
    cycle: new PatternCycleService(
      prisma as never,
      patterns as never,
      forecast as never,
      accuracy as never,
      menu as never,
      demand as never,
      bandit as never,
    ),
    prisma,
    patterns,
    forecast,
    accuracy,
    menu,
    demand,
    bandit,
  };
}

describe('PatternCycleService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses one canonical instant in every stage and branch', async () => {
    const services = build();

    await expect(services.cycle.tick(scheduledAt)).resolves.toEqual({
      branches: 2,
      completedBranches: 2,
      failedBranches: 0,
      completedStages: 12,
      failedStages: 0,
    });
    expect(services.patterns.computeAndStore).toHaveBeenNthCalledWith(
      1,
      'tenant-a',
      'branch-a',
      scheduledAt,
    );
    expect(services.bandit.ingest).toHaveBeenNthCalledWith(
      2,
      'tenant-b',
      'branch-b',
      scheduledAt,
    );
  });

  it('propaga a capability cercada para todos os efeitos da Sinapse', async () => {
    const services = build();
    services.prisma.branch.findMany.mockResolvedValueOnce([
      { id: 'branch-a', tenantId: 'tenant-a' },
    ]);
    const execution = {
      leaseName: 'sinapse.pattern.refresh',
      fence: 9n,
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn(),
    };

    await services.cycle.tick(scheduledAt, { execution });

    expect(services.patterns.computeAndStore).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      scheduledAt,
      undefined,
      execution,
    );
    expect(services.forecast.computeAndStore).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      scheduledAt,
      execution,
    );
    expect(services.accuracy.computeAndStore).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      scheduledAt,
      execution,
    );
    expect(services.menu.latest).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      scheduledAt,
      { throwOnFailure: undefined, execution },
    );
    expect(services.demand.latest).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      scheduledAt,
      { throwOnFailure: undefined, execution },
    );
    expect(services.bandit.ingest).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      scheduledAt,
      undefined,
      execution,
    );
  });

  it('tries the full batch before surfacing a retryable failure', async () => {
    const services = build();
    services.forecast.computeAndStore.mockRejectedValueOnce(
      new Error('sensitive database details'),
    );
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(
      services.cycle.tick(scheduledAt, { throwOnFailure: true }),
    ).rejects.toBeInstanceOf(PatternCycleTickError);

    expect(services.bandit.ingest).toHaveBeenCalledTimes(2);
    expect(services.patterns.computeAndStore).toHaveBeenCalledTimes(2);
    const serialized = errorLog.mock.calls.flat().join(' ');
    expect(serialized).not.toContain('branch-a');
    expect(serialized).not.toContain('sensitive database details');
  });

  it('turns enumeration failure into a retry in strict mode', async () => {
    const services = build();
    services.prisma.branch.findMany.mockRejectedValueOnce(new Error('offline'));
    jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(
      services.cycle.tick(scheduledAt, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      result: { branches: 0, failedStages: 1 },
    });
  });
});
