import {
  AI_COST_METRIC,
  AI_REQUESTS_METRIC,
  AiUsageQuotaService,
} from './ai-usage-quota.service';

describe('AiUsageQuotaService', () => {
  function fixture(timezone = 'America/Sao_Paulo') {
    const tx = { kind: 'transaction' };
    const prisma = {
      $transaction: jest.fn((operation: (client: unknown) => unknown) =>
        operation(tx),
      ),
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          timezone,
        }),
      },
    };
    const usage = {
      reserveWithin: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
      finalizeWithin: jest.fn().mockResolvedValue({
        expired: false,
        reservation: { status: 'FINALIZED' },
      }),
      releaseWithin: jest.fn().mockResolvedValue({ count: 1 }),
    };
    return {
      service: new AiUsageQuotaService(prisma as never, usage as never),
      prisma,
      usage,
      tx,
    };
  }

  it('reserves monthly requests and daily cost with server-generated keys', async () => {
    const { service, usage, tx } = fixture();
    const lease = await service.reserveCall({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      maximumCostCents: 12,
      now: new Date('2026-07-14T12:00:00.000Z'),
    });

    expect(lease.requestReservationKey).toMatch(/^ai-request:[0-9a-f-]+$/);
    expect(lease.costReservationKey).toMatch(/^ai-cost:[0-9a-f-]+$/);
    expect(usage.reserveWithin).toHaveBeenNthCalledWith(
      2,
      tx,
      expect.objectContaining({
        metric: AI_REQUESTS_METRIC,
        quantity: 1,
        reservationKey: lease.requestReservationKey,
      }),
    );
    expect(usage.reserveWithin).toHaveBeenNthCalledWith(
      1,
      tx,
      expect.objectContaining({
        metric: AI_COST_METRIC,
        quantity: 12,
        reservationKey: lease.costReservationKey,
      }),
      {
        periodStart: new Date('2026-07-14T03:00:00.000Z'),
        periodEnd: new Date('2026-07-15T03:00:00.000Z'),
      },
    );
  });

  it('rolls back before reserving requests when daily cost is unavailable', async () => {
    const { service, usage } = fixture();
    usage.reserveWithin.mockRejectedValueOnce(new Error('cost quota'));

    await expect(
      service.reserveCall({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        maximumCostCents: 10,
      }),
    ).rejects.toThrow('cost quota');
    expect(usage.reserveWithin).toHaveBeenCalledTimes(1);
    expect(usage.releaseWithin).not.toHaveBeenCalled();
  });

  it('finalizes the daily actual and exactly one provider request', async () => {
    const { service, usage, tx } = fixture();
    const lease = await service.reserveCall({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      maximumCostCents: 50,
    });

    await service.finalizeCall(lease, 7);
    expect(usage.finalizeWithin).toHaveBeenNthCalledWith(
      1,
      tx,
      'tenant-1',
      AI_COST_METRIC,
      lease.costReservationKey,
      7,
      { kind: 'ai_provider_cost' },
    );
    expect(usage.finalizeWithin).toHaveBeenNthCalledWith(
      2,
      tx,
      'tenant-1',
      AI_REQUESTS_METRIC,
      lease.requestReservationKey,
      1,
      { kind: 'ai_provider_request' },
    );
  });

  it('charges the reserved ceiling when provider failure has unknown usage', async () => {
    const { service, usage, tx } = fixture();
    const lease = await service.reserveCall({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      maximumCostCents: 50,
    });

    await service.finalizeFailedCall(lease);

    expect(usage.finalizeWithin).toHaveBeenNthCalledWith(
      1,
      tx,
      'tenant-1',
      AI_COST_METRIC,
      lease.costReservationKey,
      50,
      { kind: 'ai_provider_cost' },
    );
    expect(usage.finalizeWithin).toHaveBeenNthCalledWith(
      2,
      tx,
      'tenant-1',
      AI_REQUESTS_METRIC,
      lease.requestReservationKey,
      1,
      { kind: 'ai_provider_request' },
    );
  });

  it('uses DST-safe local-day boundaries for the daily cost quota', async () => {
    const { service, usage, tx } = fixture('America/New_York');

    await service.reserveCall({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      maximumCostCents: 10,
      now: new Date('2026-03-08T16:00:00.000Z'),
    });

    expect(usage.reserveWithin).toHaveBeenNthCalledWith(
      1,
      tx,
      expect.objectContaining({ metric: AI_COST_METRIC }),
      {
        periodStart: new Date('2026-03-08T05:00:00.000Z'),
        periodEnd: new Date('2026-03-09T04:00:00.000Z'),
      },
    );
  });
});
