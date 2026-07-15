import {
  assertRunOwned,
  incomingFiscalVersionWins,
  parseProviderWebhookRecords,
  PROVIDER_WEBHOOK_LIMITS_BY_VERSION,
  renewRunLease,
  resolveSyncLimits,
  stableStringify,
} from './integration-sync.service';

describe('IntegrationSyncService primitives', () => {
  it('produces stable checksums independent of object key insertion order', () => {
    expect(stableStringify({ b: 2, a: { y: 2, x: 1 } })).toBe(
      stableStringify({ a: { x: 1, y: 2 }, b: 2 }),
    );
  });

  it('never lets an older fiscal observation overwrite a newer mirror', () => {
    const newer = new Date('2026-07-14T12:00:00.000Z');
    const older = new Date('2026-07-14T11:59:59.000Z');
    expect(incomingFiscalVersionWins(newer, 'aaa', older, 'zzz')).toBe(false);
    expect(incomingFiscalVersionWins(older, 'zzz', newer, 'aaa')).toBe(true);
  });

  it('uses checksum as a deterministic tie breaker', () => {
    const time = new Date('2026-07-14T12:00:00.000Z');
    expect(incomingFiscalVersionWins(time, 'bbb', time, 'aaa')).toBe(false);
    expect(incomingFiscalVersionWins(time, 'aaa', time, 'bbb')).toBe(true);
  });

  it('renews only the lease still owned by the worker', async () => {
    let capturedUpdate: LeaseUpdateInput | undefined;
    const updateMany = jest.fn((input: LeaseUpdateInput) => {
      capturedUpdate = input;
      return Promise.resolve({ count: 1 });
    });
    await renewRunLease(
      { integrationSyncRun: { updateMany } } as never,
      'run-1',
      'lease-1',
      120_000,
    );
    expect(capturedUpdate?.where.id).toBe('run-1');
    expect(capturedUpdate?.where.leaseToken).toBe('lease-1');
    expect(capturedUpdate?.where.leaseUntil.gt).toBeInstanceOf(Date);
    expect(capturedUpdate?.data.leaseUntil).toBeInstanceOf(Date);
  });

  it('fences a slow worker after another worker owns or expires the lease', async () => {
    await expect(
      renewRunLease(
        {
          integrationSyncRun: {
            updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          },
        } as never,
        'run-1',
        'stale-lease',
        120_000,
      ),
    ).rejects.toMatchObject({ code: 'INTEGRATION_SYNC_FENCED' });

    await expect(
      assertRunOwned(
        {
          $queryRaw: jest.fn().mockResolvedValue([
            {
              status: 'RUNNING',
              leaseToken: 'stale-lease',
              leaseUntil: new Date(Date.now() - 1),
            },
          ]),
        } as never,
        'run-1',
        'stale-lease',
      ),
    ).rejects.toMatchObject({ code: 'INTEGRATION_SYNC_FENCED' });
  });

  it('bounds operator-provided sync limits and keeps lease above pull timeout', () => {
    const limits = resolveSyncLimits({
      syncPageSize: 999,
      syncMaxPages: 999,
      syncMaxItems: 999_999,
      syncMaxWallClockMs: 99_999_999,
      syncPullTimeoutMs: 60_000,
      syncLeaseMs: 60_000,
    });
    expect(limits).toMatchObject({
      pageSize: 100,
      maxPages: 100,
      maxItems: 5_000,
      maxWallClockMs: 15 * 60_000,
      pullTimeoutMs: 60_000,
      leaseMs: 90_000,
    });
  });

  it('accepts exactly the versioned provider webhook fan-out limit', () => {
    const records = Array.from(
      { length: PROVIDER_WEBHOOK_LIMITS_BY_VERSION[1].maxRecords },
      (_, index) => canonicalProduct(index),
    );

    expect(parseProviderWebhookRecords(records)).toHaveLength(100);
  });

  it('rejects provider webhook fan-out above v1 before parsing records', () => {
    const records: unknown[] = Array.from({ length: 101 }, (_, index) =>
      canonicalProduct(index),
    );
    records[0] = { invalid: true };

    expectThrownCode(
      () => parseProviderWebhookRecords(records),
      'INTEGRATION_WEBHOOK_RECORD_LIMIT_EXCEEDED',
    );
  });
});

interface LeaseUpdateInput {
  where: {
    id: string;
    leaseToken: string;
    leaseUntil: { gt: Date };
  };
  data: { leaseUntil: Date };
}

function expectThrownCode(
  operation: () => unknown,
  expectedCode: string,
): void {
  try {
    operation();
  } catch (error: unknown) {
    if (!hasCode(error)) throw error;
    expect(error.code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected operation to throw ${expectedCode}`);
}

function hasCode(value: unknown): value is { code: unknown } {
  return typeof value === 'object' && value !== null && 'code' in value;
}

function canonicalProduct(index: number) {
  return {
    entityType: 'PRODUCT',
    externalId: `product-${index}`,
    operation: 'UPSERT',
    schemaVersion: 1,
    payload: { name: `Produto ${index}` },
  };
}
