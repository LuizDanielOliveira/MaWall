import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  retentionPurgeConfirmation,
  retentionResourceScopePredicate,
  RetentionService,
} from './retention.service';

const NOW = new Date('2026-07-13T12:00:00.000Z');
const SCOPE = {
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  requestedBy: 'security@example.test',
} as const;

type MockContext = ReturnType<typeof createContext>;

describe('RetentionService', () => {
  it('excludes tenant-wide ledger resources from branch-scoped runs', () => {
    expect(retentionResourceScopePredicate({ branchScoped: false })).toBe(
      '$2::text IS NULL',
    );
    expect(retentionResourceScopePredicate({})).toContain('t."branchId"');
  });

  it('produces an audited dry-run without issuing a delete', async () => {
    const context = createContext();
    context.queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([
        {
          count: 2n,
          oldest: new Date('2026-01-01'),
          newest: new Date('2026-02-01'),
        },
      ])
      .mockResolvedValueOnce([{ rows: 100n, bytes: 4096n }]);

    const report = await context.service.dryRun({
      ...SCOPE,
      dataClass: 'OPERATIONAL_SNAPSHOT',
    });

    expect(report.totals.eligibleRows).toBe('2');
    expect(report.resources[0]).toEqual(
      expect.objectContaining({
        resource: 'operational-metric-snapshot',
        disposition: 'DELETE',
        blockedByHoldIds: [],
      }),
    );
    expect(context.tx.auditLog.create.mock.calls[0]?.[0].data.action).toBe(
      'data_retention.dry_run',
    );
    expect(rawSql(context)).not.toContain('DELETE FROM');
  });

  it('blocks purge behind both opt-in and exact scoped confirmation', async () => {
    const context = createContext();
    await expect(
      context.service.purge({
        ...SCOPE,
        dataClass: 'AI_RAW',
        batchSize: 100,
        purgeEnabled: false,
        confirmation: retentionPurgeConfirmation(SCOPE, 'AI_RAW'),
      }),
    ).rejects.toThrow('Purge is disabled');
    await expect(
      context.service.purge({
        ...SCOPE,
        dataClass: 'AI_RAW',
        batchSize: 100,
        purgeEnabled: true,
        confirmation: 'wrong-scope',
      }),
    ).rejects.toThrow('confirmation');
    expect(context.prisma.dataRetentionRun.create).not.toHaveBeenCalled();
  });

  it('checks legal hold inside the locked transaction and skips deletion', async () => {
    const context = createContext();
    context.tx.dataRetentionHold.findMany.mockResolvedValueOnce([
      {
        id: 'hold-1',
        branchId: null,
        dataClass: 'OPERATIONAL_SNAPSHOT',
        reason: 'incident response',
        expiresAt: null,
      },
    ]);
    context.queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([{ count: 3n, oldest: NOW, newest: NOW }])
      .mockResolvedValueOnce([{ rows: 100n, bytes: 4096n }]);

    const result = await context.service.purge({
      ...SCOPE,
      dataClass: 'OPERATIONAL_SNAPSHOT',
      batchSize: 100,
      purgeEnabled: true,
      confirmation: retentionPurgeConfirmation(SCOPE, 'OPERATIONAL_SNAPSHOT'),
    });

    expect(result.skippedByLegalHold).toBe(true);
    expect(result.deletedByResource).toEqual({});
    expect(
      context.tx.dataRetentionRun.update.mock.calls[0]?.[0].data.status,
    ).toBe('SKIPPED_HOLD');
    expect(rawSql(context)).not.toContain('DELETE FROM');
  });

  it('limits deletion to one audited batch for an explicitly deletable class', async () => {
    const context = createContext();
    context.queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([{ count: 2n, oldest: NOW, newest: NOW }])
      .mockResolvedValueOnce([{ rows: 100n, bytes: 4096n }])
      .mockResolvedValueOnce([{ id: 'one' }, { id: 'two' }]);

    const result = await context.service.purge({
      ...SCOPE,
      dataClass: 'OPERATIONAL_SNAPSHOT',
      batchSize: 2,
      purgeEnabled: true,
      confirmation: retentionPurgeConfirmation(SCOPE, 'OPERATIONAL_SNAPSHOT'),
    });

    expect(result.deletedByResource).toEqual({
      'operational-metric-snapshot': 2,
    });
    expect(rawSql(context)).toContain('FOR UPDATE SKIP LOCKED');
    expect(rawSql(context)).toContain('LIMIT $4');
    expect(context.tx.auditLog.create.mock.calls[0]?.[0].data.action).toBe(
      'data_retention.purge',
    );
  });

  it('has no purge path for private AI raw, event store, audit or AI decisions', async () => {
    for (const dataClass of [
      'AI_RAW',
      'DOMAIN_EVENT',
      'AUDIT',
      'AI_DECISION',
    ] as const) {
      const context = createContext();
      await expect(
        context.service.purge({
          ...SCOPE,
          dataClass,
          batchSize: 100,
          purgeEnabled: true,
          confirmation: retentionPurgeConfirmation(SCOPE, dataClass),
        }),
      ).rejects.toThrow('archive-only');
      expect(context.prisma.dataRetentionRun.create).not.toHaveBeenCalled();
    }
  });

  it('fails closed when the audit write fails after selecting a purge batch', async () => {
    const context = createContext();
    context.tx.auditLog.create.mockRejectedValueOnce(
      new Error('audit unavailable'),
    );
    context.queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([{ count: 1n, oldest: NOW, newest: NOW }])
      .mockResolvedValueOnce([{ rows: 100n, bytes: 4096n }])
      .mockResolvedValueOnce([{ id: 'one' }]);

    await expect(
      context.service.purge({
        ...SCOPE,
        dataClass: 'OPERATIONAL_SNAPSHOT',
        batchSize: 1,
        purgeEnabled: true,
        confirmation: retentionPurgeConfirmation(SCOPE, 'OPERATIONAL_SNAPSHOT'),
      }),
    ).rejects.toThrow('audit unavailable');
    expect(
      context.prisma.dataRetentionRun.updateMany.mock.calls[0]?.[0].data.status,
    ).toBe('FAILED');
  });
});

function createContext() {
  const queryRaw = jest.fn();
  const auditCreate = jest.fn(
    (input: { data: { action: string } }): Promise<{ id: string }> => {
      void input;
      return Promise.resolve({ id: 'audit-1' });
    },
  );
  const runUpdate = jest.fn(
    (input: { data: { status: string } }): Promise<{ id: string }> => {
      void input;
      return Promise.resolve({ id: 'run-1' });
    },
  );
  const runUpdateMany = jest.fn(
    (input: { data: { status: string } }): Promise<{ count: number }> => {
      void input;
      return Promise.resolve({ count: 1 });
    },
  );
  const tx = {
    $queryRawUnsafe: queryRaw,
    tenant: {
      findUnique: jest.fn().mockResolvedValue({ id: SCOPE.tenantId }),
    },
    branch: {
      findFirst: jest.fn().mockResolvedValue({ id: SCOPE.branchId }),
    },
    dataRetentionHold: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    dataRetentionRun: {
      update: runUpdate,
    },
    auditLog: {
      create: auditCreate,
    },
  };
  const prisma = {
    dataRetentionRun: {
      create: jest.fn().mockResolvedValue({ id: 'run-1' }),
      updateMany: runUpdateMany,
    },
    $transaction: jest.fn(
      async (
        callback: (client: Prisma.TransactionClient) => Promise<unknown>,
      ) => callback(tx as unknown as Prisma.TransactionClient),
    ),
  };
  return {
    queryRaw,
    tx,
    prisma,
    service: new RetentionService(
      prisma as unknown as PrismaService,
      () => new Date(NOW),
    ),
  };
}

function rawSql(context: MockContext): string {
  return context.queryRaw.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .join('\n');
}
