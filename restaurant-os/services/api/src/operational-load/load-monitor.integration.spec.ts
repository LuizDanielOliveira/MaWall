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
import { LoadMonitorService } from './load-monitor.service';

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
        events: 0,
        outbox: 0,
      });

      const retryMonitor = new LoadMonitorService(prismaB, eventsB);
      await expect(
        retryMonitor.captureBranchOnce(tenantId, branchId, scheduledAt),
      ).resolves.toMatchObject({ status: 'captured' });
      await expect(loadEffectCounts(branchId)).resolves.toEqual({
        snapshots: 1,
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
        events: 1,
        outbox: 1,
      });
    },
  );

  async function createOverloadedBranch(): Promise<string> {
    const branchId = randomUUID();
    await prismaA.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Load monitor transaction branch',
        slug: `load-transaction-${randomUUID()}`,
      },
    });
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
    return branchId;
  }

  async function loadEffectCounts(branchId: string) {
    const [snapshots, events, outbox] = await Promise.all([
      prismaA.operationalMetricSnapshot.count({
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
    return { snapshots, events, outbox };
  }
});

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
                    return Reflect.apply(value, txTarget, args);
                  };
                }
                return typeof value === 'function'
                  ? (...args: unknown[]) => Reflect.apply(value, txTarget, args)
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
