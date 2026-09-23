import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { DeadlineStatus, type Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  LOAD_HISTORY_HEARTBEAT_MS,
  LoadMonitorService,
  LoadMonitorTickError,
} from './load-monitor.service';

describe('LoadMonitor transactional database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let eventsA: DomainEventsService;
  let eventsB: DomainEventsService;
  let tenantId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const config = configService(databaseUrl);
    prismaA = fixture.createPrisma(config);
    prismaB = fixture.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
    eventsA = new DomainEventsService(prismaA, config);
    eventsB = new DomainEventsService(prismaB, config);

    tenantId = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Load monitor transaction tenant',
        slug: `load-transaction-${randomUUID()}`,
      },
    });
  });

  afterAll(async () => {
    try {
      if (tenantId) {
        // Nao deixa eventos PENDING deste arquivo influenciarem relays globais
        // exercitados por outras suites que compartilham o mesmo schema.
        await tenantFixture.runInTenant(() =>
          prismaA.$transaction([
            prismaA.outboxEvent.deleteMany({ where: { tenantId } }),
            prismaA.eventStoreEntry.deleteMany({ where: { tenantId } }),
            prismaA.operationalMetricSnapshot.deleteMany({
              where: { tenantId },
            }),
            prismaA.operationalMetricCaptureCheckpoint.deleteMany({
              where: { tenantId },
            }),
            prismaA.operationalDeadline.deleteMany({ where: { tenantId } }),
            prismaA.branch.deleteMany({ where: { tenantId } }),
            prismaA.tenant.deleteMany({ where: { id: tenantId } }),
          ]),
        );
      }
    } finally {
      await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
    }
  });

  ti(
    'rolls snapshot, event store and outbox back together after append fails',
    async () => {
      const branchId = await createOverloadedBranch();
      const scheduledAt = new Date('2026-07-14T01:10:00.000Z');
      const appendThenFail = {
        appendWithin: async (
          tx: Prisma.TransactionClient,
          input: Parameters<DomainEventsService['appendWithin']>[1],
        ) => {
          await eventsA.appendWithin(tx, input);
          throw new Error('SIMULATED_CRASH_AFTER_EVENT_APPEND');
        },
      } as DomainEventsService;
      const failingMonitor = new LoadMonitorService(prismaA, appendThenFail);

      await expect(
        failingMonitor.captureBranchOnce(tenantId, branchId, scheduledAt),
      ).rejects.toThrow('SIMULATED_CRASH_AFTER_EVENT_APPEND');

      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 0,
        checkpoints: 0,
        events: 0,
        outbox: 0,
      });

      const retryMonitor = new LoadMonitorService(prismaB, eventsB);
      await expect(
        retryMonitor.captureBranchOnce(tenantId, branchId, scheduledAt),
      ).resolves.toMatchObject({ status: 'captured' });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 1,
        checkpoints: 1,
        events: 1,
        outbox: 1,
      });
    },
  );

  ti(
    'serializes two replicas in the same slot without duplicating any effect',
    async () => {
      const branchId = await createOverloadedBranch();
      const scheduledAt = new Date('2026-07-14T01:20:00.000Z');
      const appended = deferred<void>();
      const release = deferred<void>();
      const blockingEvents = {
        appendWithin: async (
          tx: Prisma.TransactionClient,
          input: Parameters<DomainEventsService['appendWithin']>[1],
        ) => {
          const result = await eventsA.appendWithin(tx, input);
          appended.resolve();
          await release.promise;
          return result;
        },
      } as DomainEventsService;
      const monitorA = new LoadMonitorService(prismaA, blockingEvents);
      const lockAttempted = deferred<void>();
      const monitorB = new LoadMonitorService(
        observeFirstTransactionRawAttempt(prismaB, lockAttempted.resolve),
        eventsB,
      );

      const first = monitorA.captureBranchOnce(tenantId, branchId, scheduledAt);
      await appended.promise;

      const second = monitorB.captureBranchOnce(
        tenantId,
        branchId,
        scheduledAt,
      );
      // O primeiro owner ainda segura o lock. A sonda local confirma que a
      // segunda transação chegou ao statement de lock, sem consultar pg_locks
      // globalmente nem abrir SystemScope no teste tenant-scoped.
      await lockAttempted.promise;
      release.resolve();

      const results = await Promise.all([first, second]);
      expect(results.map(({ status }) => status).sort()).toEqual([
        'captured',
        'deduplicated',
      ]);
      expect(results[0].snapshot).toEqual(results[1].snapshot);
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 1,
        checkpoints: 1,
        events: 1,
        outbox: 1,
      });
    },
  );

  ti(
    'coalesces identical observations and retains a real five-minute heartbeat',
    async () => {
      const branchId = await createBranch();
      const monitor = new LoadMonitorService(prismaA, eventsA);
      const now = new Date('2026-07-14T02:00:00Z');
      await expect(
        monitor.captureBranchOnce(tenantId, branchId, now),
      ).resolves.toMatchObject({
        status: 'captured',
        historyReason: 'changed',
      });
      for (const offset of [15_000, LOAD_HISTORY_HEARTBEAT_MS - 1]) {
        await expect(
          monitor.captureBranchOnce(
            tenantId,
            branchId,
            new Date(+now + offset),
          ),
        ).resolves.toMatchObject({ status: 'coalesced' });
      }
      const heartbeatAt = new Date(+now + LOAD_HISTORY_HEARTBEAT_MS);
      await expect(
        monitor.captureBranchOnce(tenantId, branchId, heartbeatAt),
      ).resolves.toMatchObject({
        status: 'captured',
        historyReason: 'heartbeat',
      });
      const rows = await prismaA.operationalMetricSnapshot.findMany({
        where: { tenantId, branchId },
        orderBy: { capturedAt: 'asc' },
      });
      expect(rows.map((row) => row.capturedAt)).toEqual([now, heartbeatAt]);
      await expect(checkpoint(branchId)).resolves.toMatchObject({
        observedAt: heartbeatAt,
        lastSnapshotAt: heartbeatAt,
        riskLevel: 'NORMAL',
      });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 2,
        checkpoints: 1,
        events: 0,
        outbox: 0,
      });
    },
  );

  ti(
    'persists a coalesced receipt across restart and rejects older slots after data changes',
    async () => {
      const branchId = await createBranch();
      const now = new Date('2026-07-14T02:10:00Z');
      const monitor = new LoadMonitorService(prismaA, eventsA);
      await monitor.captureBranchOnce(tenantId, branchId, now);
      const slot = new Date(+now + 15_000);
      await monitor.captureBranchOnce(tenantId, branchId, slot);
      await createBreach(branchId);
      const restarted = new LoadMonitorService(prismaB, eventsB);
      await expect(
        restarted.captureBranchOnce(tenantId, branchId, slot),
      ).resolves.toMatchObject({
        status: 'deduplicated',
        snapshot: { riskLevel: 'NORMAL' },
      });
      await expect(
        restarted.captureBranchOnce(
          tenantId,
          branchId,
          new Date(+now + 10_000),
        ),
      ).resolves.toMatchObject({
        status: 'superseded',
        snapshot: { riskLevel: 'NORMAL' },
      });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 1,
        checkpoints: 1,
        events: 0,
        outbox: 0,
      });
      await expect(
        restarted.captureBranchOnce(
          tenantId,
          branchId,
          new Date(+now + 30_000),
        ),
      ).resolves.toMatchObject({
        status: 'captured',
        snapshot: { riskLevel: 'OVERLOAD' },
      });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 2,
        checkpoints: 1,
        events: 1,
        outbox: 1,
      });
    },
  );

  ti(
    'retries a partially completed tick without recapturing a coalesced branch',
    async () => {
      const a = await createBranch();
      const b = await createBranch();
      const now = new Date('2026-07-14T02:20:00Z');
      const monitor = new LoadMonitorService(prismaA, eventsA);
      await monitor.captureBranchOnce(tenantId, a, now);
      await monitor.captureBranchOnce(tenantId, b, now);
      const original = monitor.captureBranchOnce.bind(monitor);
      // Each branch still runs a real transaction. The second branch fails
      // after the first has durably committed its no-history receipt.
      const enumeration = jest
        .spyOn(prismaA.branch, 'findMany')
        .mockResolvedValue([
          { id: a, tenantId },
          { id: b, tenantId },
        ] as never);
      const capture = jest
        .spyOn(monitor, 'captureBranchOnce')
        .mockImplementation((tenant, branch, time, execution) =>
          branch === b
            ? Promise.reject(new Error('SECOND_BRANCH_FAILED'))
            : original(tenant, branch, time, execution),
        );
      const slot = new Date(+now + 15_000);
      try {
        await expect(
          monitor.tick(slot, { throwOnFailure: true }),
        ).rejects.toBeInstanceOf(LoadMonitorTickError);
      } finally {
        capture.mockRestore();
        enumeration.mockRestore();
      }
      await createBreach(a);
      const restarted = new LoadMonitorService(prismaB, eventsB);
      const enumRetry = jest
        .spyOn(prismaB.branch, 'findMany')
        .mockResolvedValue([
          { id: a, tenantId },
          { id: b, tenantId },
        ] as never);
      try {
        await expect(
          restarted.tick(slot, { throwOnFailure: true }),
        ).resolves.toEqual({
          branches: 2,
          captured: 0,
          calculated: 1,
          changed: 0,
          heartbeats: 0,
          coalesced: 1,
          deduplicated: 1,
          superseded: 0,
          failed: 0,
        });
      } finally {
        enumRetry.mockRestore();
      }
      await expect(checkpoint(a)).resolves.toMatchObject({
        observedAt: slot,
        riskLevel: 'NORMAL',
      });
      await expect(loadEffectCounts(a)).resolves.toEqual({
        snapshots: 1,
        checkpoints: 1,
        events: 0,
        outbox: 0,
      });
    },
  );

  ti('serializes two replicas coalescing the same slot', async () => {
    const branchId = await createBranch();
    const now = new Date('2026-07-14T02:30:00Z');
    await new LoadMonitorService(prismaA, eventsA).captureBranchOnce(
      tenantId,
      branchId,
      now,
    );
    const written = deferred<void>();
    const release = deferred<void>();
    const monitorA = new LoadMonitorService(
      afterCheckpointWrite(prismaA, async () => {
        written.resolve();
        await release.promise;
      }),
      eventsA,
    );
    const lockAttempted = deferred<void>();
    const monitorB = new LoadMonitorService(
      observeFirstTransactionRawAttempt(prismaB, lockAttempted.resolve),
      eventsB,
    );
    const slot = new Date(+now + 15_000);
    const first = monitorA.captureBranchOnce(tenantId, branchId, slot);
    await written.promise;
    const second = monitorB.captureBranchOnce(tenantId, branchId, slot);
    await lockAttempted.promise;
    release.resolve();
    const results = await Promise.all([first, second]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'coalesced',
      'deduplicated',
    ]);
    await expect(loadEffectCounts(branchId)).resolves.toEqual({
      snapshots: 1,
      checkpoints: 1,
      events: 0,
      outbox: 0,
    });
  });

  ti(
    'rolls a checkpoint-only update back and retries its slot from current data',
    async () => {
      const branchId = await createBranch();
      const now = new Date('2026-07-14T02:40:00Z');
      await new LoadMonitorService(prismaA, eventsA).captureBranchOnce(
        tenantId,
        branchId,
        now,
      );
      const crashing = new LoadMonitorService(
        afterCheckpointWrite(prismaA, () => {
          throw new Error('CRASH_AFTER_COALESCED_RECEIPT');
        }),
        eventsA,
      );
      const slot = new Date(+now + 15_000);
      await expect(
        crashing.captureBranchOnce(tenantId, branchId, slot),
      ).rejects.toThrow('CRASH_AFTER_COALESCED_RECEIPT');
      await expect(checkpoint(branchId)).resolves.toMatchObject({
        observedAt: now,
      });
      await createBreach(branchId);
      await expect(
        new LoadMonitorService(prismaB, eventsB).captureBranchOnce(
          tenantId,
          branchId,
          slot,
        ),
      ).resolves.toMatchObject({
        status: 'captured',
        snapshot: { riskLevel: 'OVERLOAD' },
      });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 2,
        checkpoints: 1,
        events: 1,
        outbox: 1,
      });
    },
  );

  ti(
    'preserves overload recovery and reentry with exactly one event per entry',
    async () => {
      const branchId = await createOverloadedBranch();
      const monitor = new LoadMonitorService(prismaA, eventsA);
      const now = new Date('2026-07-14T02:50:00Z');
      await monitor.captureBranchOnce(tenantId, branchId, now);
      await prismaA.operationalDeadline.deleteMany({
        where: { tenantId, branchId },
      });
      await expect(
        monitor.captureBranchOnce(tenantId, branchId, new Date(+now + 15_000)),
      ).resolves.toMatchObject({
        snapshot: { riskLevel: 'NORMAL' },
        historyReason: 'changed',
      });
      await createBreach(branchId);
      await monitor.captureBranchOnce(
        tenantId,
        branchId,
        new Date(+now + 30_000),
      );
      await expect(
        monitor.captureBranchOnce(tenantId, branchId, new Date(+now + 45_000)),
      ).resolves.toMatchObject({ status: 'coalesced' });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 3,
        checkpoints: 1,
        events: 2,
        outbox: 2,
      });
    },
  );

  ti(
    'keeps current fresh between scheduled captures instead of returning heartbeat history',
    async () => {
      const branchId = await createBranch();
      const monitor = new LoadMonitorService(prismaA, eventsA);
      const now = new Date('2026-07-14T03:00:00Z');
      await expect(
        monitor.captureBranch(tenantId, branchId, now),
      ).resolves.toMatchObject({ riskLevel: 'NORMAL' });
      await createBreach(branchId);
      await expect(
        monitor.captureBranch(tenantId, branchId, new Date(+now + 1)),
      ).resolves.toMatchObject({ riskLevel: 'OVERLOAD', breachedDeadlines: 1 });
    },
  );

  ti(
    'adopts a newer legacy-writer snapshot instead of emitting a duplicate transition',
    async () => {
      const branchId = await createBranch();
      const monitor = new LoadMonitorService(prismaA, eventsA);
      const now = new Date('2026-07-14T03:10:00Z');
      await monitor.captureBranchOnce(tenantId, branchId, now);
      await createBreach(branchId);
      const legacyAt = new Date(+now + 15_000);
      await prismaA.operationalMetricSnapshot.create({
        data: {
          tenantId,
          branchId,
          capturedAt: legacyAt,
          riskLevel: 'OVERLOAD',
          breachedDeadlines: 1,
        },
      });
      await expect(
        monitor.captureBranchOnce(tenantId, branchId, new Date(+now + 30_000)),
      ).resolves.toMatchObject({
        status: 'coalesced',
        snapshot: { riskLevel: 'OVERLOAD' },
      });
      await expect(checkpoint(branchId)).resolves.toMatchObject({
        lastSnapshotAt: legacyAt,
        riskLevel: 'OVERLOAD',
      });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 2,
        checkpoints: 1,
        events: 0,
        outbox: 0,
      });
    },
  );

  async function createBranch(): Promise<string> {
    const branchId = randomUUID();
    await prismaA.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Load monitor transaction branch',
        slug: `load-transaction-${randomUUID()}`,
      },
    });
    return branchId;
  }

  async function createOverloadedBranch(): Promise<string> {
    const branchId = await createBranch();
    await createBreach(branchId);
    return branchId;
  }

  async function createBreach(branchId: string): Promise<void> {
    await prismaA.operationalDeadline.create({
      data: {
        tenantId,
        branchId,
        streamType: 'Order',
        streamId: randomUUID(),
        eventType: 'order.item.ready',
        triggeredBy: randomUUID(),
        expectedAt: new Date('2026-07-14T00:00:00.000Z'),
        breachedAt: new Date('2026-07-14T00:30:00.000Z'),
        status: DeadlineStatus.BREACHED,
      },
    });
  }

  function checkpoint(branchId: string) {
    return prismaA.operationalMetricCaptureCheckpoint.findUnique({
      where: { tenantId_branchId: { tenantId, branchId } },
    });
  }

  async function loadEffectCounts(branchId: string) {
    const [snapshots, checkpoints, events, outbox] = await Promise.all([
      prismaA.operationalMetricSnapshot.count({
        where: { tenantId, branchId },
      }),
      prismaA.operationalMetricCaptureCheckpoint.count({
        where: { tenantId, branchId },
      }),
      prismaA.eventStoreEntry.count({
        where: {
          tenantId,
          branchId,
          aggregateType: 'OperationalLoad',
          aggregateId: branchId,
          eventType: 'overload.detected',
        },
      }),
      prismaA.outboxEvent.count({
        where: {
          tenantId,
          branchId,
          aggregateType: 'OperationalLoad',
          aggregateId: branchId,
          eventType: 'overload.detected',
        },
      }),
    ]);
    return { snapshots, checkpoints, events, outbox };
  }
});

function afterCheckpointWrite(
  prisma: PrismaService,
  afterWrite: () => void | Promise<void>,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property === '$transaction') {
        return (
          callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options?: object,
        ) =>
          target.$transaction(
            (tx) =>
              callback(
                new Proxy(tx, {
                  get(client, key) {
                    if (key === 'operationalMetricCaptureCheckpoint') {
                      return new Proxy(
                        client.operationalMetricCaptureCheckpoint,
                        {
                          get(delegate, method) {
                            if (method === 'upsert') {
                              return async (...args: unknown[]) => {
                                const method: unknown = Reflect.get(
                                  delegate,
                                  'upsert',
                                  delegate,
                                );
                                if (typeof method !== 'function')
                                  throw new Error('UPSERT_METHOD_REQUIRED');
                                const result: unknown = await Reflect.apply(
                                  method,
                                  delegate,
                                  args,
                                );
                                await afterWrite();
                                return result;
                              };
                            }
                            return Reflect.get(
                              delegate,
                              method,
                              delegate,
                            ) as unknown;
                          },
                        },
                      );
                    }
                    const value: unknown = Reflect.get(client, key, client);
                    return typeof value === 'function'
                      ? (value.bind(client) as unknown)
                      : value;
                  },
                }),
              ),
            options,
          );
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value.bind(target) as unknown)
        : value;
    },
  });
}

function observeFirstTransactionRawAttempt(
  prisma: PrismaService,
  signal: () => void,
): PrismaService {
  let signaled = false;
  return new Proxy(prisma, {
    get(target, property) {
      if (property === '$transaction') {
        return (
          callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options?: { maxWait?: number; timeout?: number },
        ) =>
          target.$transaction(async (tx) => {
            const observedTx = new Proxy(tx, {
              get(txTarget, txProperty) {
                const value: unknown = Reflect.get(
                  txTarget,
                  txProperty,
                  txTarget,
                );
                if (txProperty === '$queryRaw' && typeof value === 'function') {
                  return (...args: unknown[]) => {
                    if (!signaled) {
                      signaled = true;
                      signal();
                    }
                    return Reflect.apply(value, txTarget, args) as unknown;
                  };
                }
                return typeof value === 'function'
                  ? (...args: unknown[]) =>
                      Reflect.apply(value, txTarget, args) as unknown
                  : value;
              },
            });
            return callback(observedTx);
          }, options);
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function'
        ? (...args: unknown[]) =>
            Reflect.apply(
              value as (...args: unknown[]) => unknown,
              target,
              args,
            )
        : value;
    },
  });
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
