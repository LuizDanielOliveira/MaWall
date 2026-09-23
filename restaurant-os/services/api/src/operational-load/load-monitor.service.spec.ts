import { Logger } from '@nestjs/common';
import { BackgroundJobLeaseLostError } from '../background-jobs/background-job-lease.service';
import {
  LoadMonitorService,
  LoadMonitorTickError,
  loadMetricsEqual,
  operationalLoadSnapshotId,
} from './load-monitor.service';
import type { LoadSnapshot } from './load-metrics';

const scheduledAt = new Date('2026-07-13T12:00:00.000Z');
const snapshot: LoadSnapshot = {
  riskLevel: 'OVERLOAD',
  pendingItems: 12,
  lateItems: 0,
  breachedDeadlines: 0,
  prepP50: null,
  prepP90: null,
  prepP95: null,
  prepP99: null,
  sampleSize: 0,
};

describe('LoadMonitorService queue semantics', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each(Object.keys(snapshot) as Array<keyof LoadSnapshot>)(
    'persiste a mudanca da metrica %s, mesmo sem mudar de risco',
    (key) => {
      const other = { ...snapshot, [key]: key === 'riskLevel' ? 'NORMAL' : 1 };
      expect(loadMetricsEqual(snapshot, snapshot)).toBe(true);
      expect(loadMetricsEqual(snapshot, other)).toBe(false);
    },
  );

  it('deriva identidade estavel por tenant, filial e slot agendado', () => {
    const first = operationalLoadSnapshotId(
      'tenant-a',
      'branch-a',
      scheduledAt,
    );

    expect(first).toBe(
      operationalLoadSnapshotId('tenant-a', 'branch-a', scheduledAt),
    );
    expect(first).not.toBe(
      operationalLoadSnapshotId(
        'tenant-a',
        'branch-a',
        new Date(scheduledAt.getTime() + 1),
      ),
    );
  });

  it('confirma snapshot e evento na mesma tx e deduplica o retry', async () => {
    const existing = {
      ...snapshot,
      riskLevel: snapshot.riskLevel,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      operationalMetricCaptureCheckpoint: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
      },
      operationalMetricSnapshot: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existing),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn((input: unknown) => {
          void input;
          return Promise.resolve({ id: 'snapshot-id' });
        }),
      },
      orderItemStateView: { count: jest.fn().mockResolvedValue(12) },
      operationalDeadline: {
        count: jest.fn().mockResolvedValue(0),
      },
      eventStoreEntry: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const domainEvents = {
      appendWithin: jest.fn((txInput: unknown, eventInput: unknown) => {
        void txInput;
        void eventInput;
        return Promise.resolve({});
      }),
    };
    const service = new LoadMonitorService(
      prisma as never,
      domainEvents as never,
    );
    const execution = {
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn().mockResolvedValue(undefined),
    };

    await expect(
      service.captureBranchOnce(
        'tenant-a',
        'branch-a',
        scheduledAt,
        execution as never,
      ),
    ).resolves.toMatchObject({ status: 'captured', snapshot });
    await expect(
      service.captureBranchOnce(
        'tenant-a',
        'branch-a',
        scheduledAt,
        execution as never,
      ),
    ).resolves.toMatchObject({ status: 'deduplicated', snapshot });

    const expectedId = operationalLoadSnapshotId(
      'tenant-a',
      'branch-a',
      scheduledAt,
    );
    expect(tx.operationalMetricSnapshot.create).toHaveBeenCalledTimes(1);
    const createInput = tx.operationalMetricSnapshot.create.mock
      .calls[0]?.[0] as {
      data: { id: string; capturedAt: Date };
    };
    expect(createInput.data.id).toBe(expectedId);
    expect(createInput.data.capturedAt).toBe(scheduledAt);
    expect(domainEvents.appendWithin).toHaveBeenCalledTimes(1);
    expect(domainEvents.appendWithin.mock.calls[0]?.[0]).toBe(tx);
    expect(tx.operationalMetricCaptureCheckpoint.upsert).toHaveBeenCalledTimes(
      1,
    );
    expect(execution.assertOwnedWithin).toHaveBeenCalledTimes(2);
    expect(execution.assertOwnedWithin).toHaveBeenNthCalledWith(1, tx);
  });

  it('descarta slot tardio quando snapshot mais novo ja existe', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      operationalMetricCaptureCheckpoint: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn(),
      },
      operationalMetricSnapshot: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue({
          ...snapshot,
          capturedAt: new Date(scheduledAt.getTime() + 15 * 60_000),
        }),
        create: jest.fn(),
      },
      orderItemStateView: { count: jest.fn() },
      operationalDeadline: { count: jest.fn() },
      eventStoreEntry: { findMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const domainEvents = { appendWithin: jest.fn() };
    const service = new LoadMonitorService(
      prisma as never,
      domainEvents as never,
    );

    await expect(
      service.captureBranchOnce('tenant-a', 'branch-a', scheduledAt),
    ).resolves.toMatchObject({ status: 'superseded', snapshot });
    expect(tx.orderItemStateView.count).not.toHaveBeenCalled();
    expect(tx.operationalMetricSnapshot.create).not.toHaveBeenCalled();
    expect(domainEvents.appendWithin).not.toHaveBeenCalled();
  });

  it('propaga falha parcial e retoma o mesmo slot sem duplicar filial pronta', async () => {
    const prisma = {
      branch: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'branch-a', tenantId: 'tenant-a' },
          { id: 'branch-b', tenantId: 'tenant-a' },
        ]),
      },
    };
    const service = new LoadMonitorService(prisma as never, {} as never);
    const capture = jest.spyOn(service, 'captureBranchOnce');
    capture
      .mockResolvedValueOnce({ snapshot, status: 'captured' })
      .mockRejectedValueOnce(new Error('database unavailable'));

    await expect(
      service.tick(scheduledAt, { throwOnFailure: true }),
    ).rejects.toEqual(
      new LoadMonitorTickError({
        branches: 2,
        captured: 1,
        calculated: 1,
        changed: 1,
        heartbeats: 0,
        coalesced: 0,
        deduplicated: 0,
        superseded: 0,
        failed: 1,
      }),
    );

    capture.mockReset();
    capture
      .mockResolvedValueOnce({ snapshot, status: 'deduplicated' })
      .mockResolvedValueOnce({ snapshot, status: 'captured' });
    await expect(
      service.tick(scheduledAt, { throwOnFailure: true }),
    ).resolves.toEqual({
      branches: 2,
      captured: 1,
      calculated: 1,
      changed: 1,
      heartbeats: 0,
      coalesced: 0,
      deduplicated: 1,
      superseded: 0,
      failed: 0,
    });
    expect(capture).toHaveBeenNthCalledWith(
      1,
      'tenant-a',
      'branch-a',
      scheduledAt,
    );
  });

  it('propaga perda da lease durante a enumeracao sem agrega-la como falha comum', async () => {
    const controller = new AbortController();
    const lost = new BackgroundJobLeaseLostError();
    const prisma = {
      branch: {
        findMany: jest.fn().mockImplementation(() => {
          controller.abort(lost);
          return Promise.reject(new Error('enumeration interrupted'));
        }),
      },
    };
    const service = new LoadMonitorService(prisma as never, {} as never);

    await expect(
      service.tick(scheduledAt, {
        throwOnFailure: true,
        execution: {
          leaseName: 'operational-load.capture',
          fence: 5n,
          signal: controller.signal,
          assertOwnedWithin: jest.fn(),
        },
      }),
    ).rejects.toBe(lost);
  });

  it('nao registra PII, mensagem ou identificador bruto em falha', async () => {
    const prisma = {
      branch: {
        findMany: jest
          .fn()
          .mockRejectedValue(
            new Error('cliente Maria telefone +55 11 99999-0000 branch-secret'),
          ),
      },
    };
    const service = new LoadMonitorService(prisma as never, {} as never);

    await service.tick(scheduledAt);

    const serialized = jest
      .mocked(Logger.prototype)
      .error.mock.calls.flat()
      .join(' ');
    expect(serialized).toContain('operational_load_capture_failed');
    expect(serialized).toContain('errorFingerprint');
    expect(serialized).not.toContain('Maria');
    expect(serialized).not.toContain('99999-0000');
    expect(serialized).not.toContain('branch-secret');
  });
});
