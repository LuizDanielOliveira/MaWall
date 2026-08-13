import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { OutboxEventStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { readSystemScopeAudits } from '../database/tenant-context.service';
import { MetricsService } from '../observability/metrics.service';
import {
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { executeOutboxDatabaseTransaction } from './outbox-database-execution';
import { OutboxObservabilityService } from './outbox-observability.service';
import { OutboxService } from './outbox.service';

describe('distributed outbox publisher quarantine', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantId: string;
  const quarantineWorkerIds = new Set<string>();
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };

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
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Outbox quarantine tenant',
        slug: `outbox-quarantine-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      if (quarantineWorkerIds.size > 0) {
        await prismaA.outboxPublisherQuarantine.deleteMany({
          where: { workerId: { in: [...quarantineWorkerIds] } },
        });
      }
      await prismaA.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaA.tenant.deleteMany({ where: { id: tenantId } });
    });
    quarantineWorkerIds.clear();
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  it('pausa todas as replicas ate o heartbeat do processo afetado expirar', async () => {
    const branchId = randomUUID();
    const eventId = randomUUID();
    // A suite de integracao compartilha um schema descartavel entre os arquivos.
    // Como o relay reivindica a fila global por createdAt, um evento pendente de
    // outro teste poderia consumir o unico slot deste flush e deixar este
    // fixture em PENDING. Uma data sentinela torna a selecao deterministica sem
    // alterar a politica do publisher em producao.
    const fixtureCreatedAt = new Date('2000-01-01T00:00:00.000Z');
    await tenantFixture.runInTenant(async () => {
      await prismaA.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Outbox quarantine branch',
          slug: `outbox-quarantine-${randomUUID()}`,
        },
      });
      await prismaA.outboxEvent.create({
        data: {
          id: eventId,
          tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: randomUUID(),
          eventType: 'order.sent',
          eventVersion: 1,
          topic: 'orders.v1',
          partitionKey: `${tenantId}:${branchId}:Order:${eventId}`,
          payload: { proof: 'distributed-quarantine' },
          createdAt: fixtureCreatedAt,
          availableAt: fixtureCreatedAt,
        },
      });
    });

    const runtime = runtimeConfig();
    const stalledPublisher = {
      publish: jest.fn(() => new Promise<void>(() => undefined)),
    };
    const healthyPublisher = {
      publish: jest.fn().mockResolvedValue(undefined),
    };
    const relayA = new OutboxService(prismaA, runtime, stalledPublisher);
    const relayB = new OutboxService(prismaB, runtime, healthyPublisher);
    const quarantineWorkerId = (relayA as unknown as { workerId: string })
      .workerId;
    quarantineWorkerIds.add(quarantineWorkerId);
    const observability = new OutboxObservabilityService(
      prismaB,
      runtime,
      new MetricsService(),
    );
    observability.onModuleInit();

    try {
      await expect(
        runOutboxRelaySystemScope(harness, () => relayA.flushPending(1)),
      ).resolves.toEqual({
        claimed: 1,
        published: 0,
        failed: 1,
        ownershipLost: 0,
      });
      await expect(
        tenantFixture.runInTenant(() =>
          prismaA.outboxPublisherQuarantine.count({
            where: {
              workerId: quarantineWorkerId,
              expiresAt: { gt: new Date() },
            },
          }),
        ),
      ).resolves.toBe(1);
      await observability.refreshNow();
      expect(observability.getReadiness()).toMatchObject({
        ready: false,
        reason: 'publisher_quarantined',
      });

      await expect(
        runOutboxRelaySystemScope(harness, () => relayB.flushPending(1)),
      ).resolves.toEqual({
        claimed: 0,
        published: 0,
        failed: 0,
        ownershipLost: 0,
        paused: 'publisher_quarantined',
      });
      expect(healthyPublisher.publish).not.toHaveBeenCalled();

      // Simula o processo afetado encerrado: sem heartbeat, o registro expira.
      await relayA.onModuleDestroy();
      const expiredHeartbeat = new Date(Date.now() - 2_000);
      await tenantFixture.runInTenant(async () => {
        await prismaA.outboxPublisherQuarantine.updateMany({
          where: { workerId: quarantineWorkerId },
          data: {
            quarantinedAt: expiredHeartbeat,
            heartbeatAt: expiredHeartbeat,
            expiresAt: new Date(Date.now() - 1_000),
          },
        });
        await prismaA.outboxEvent.update({
          where: { id: eventId },
          data: { availableAt: new Date(0) },
        });
      });

      await expect(
        runOutboxRelaySystemScope(harness, () => relayB.flushPending(1)),
      ).resolves.toEqual({
        claimed: 1,
        published: 1,
        failed: 0,
        ownershipLost: 0,
      });
      expect(healthyPublisher.publish).toHaveBeenCalledTimes(1);
      expect(healthyPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({ id: eventId }),
      );
      const published = await tenantFixture.runInTenant(() =>
        prismaA.outboxEvent.findUnique({
          where: { id: eventId },
          select: { status: true, publishedAt: true },
        }),
      );
      expect(published?.status).toBe(OutboxEventStatus.PUBLISHED);
      expect(published?.publishedAt).toBeInstanceOf(Date);
      await observability.refreshNow();
      expect(observability.getReadiness()).toMatchObject({
        ready: true,
        reason: 'ready',
      });
    } finally {
      await observability.onModuleDestroy();
      await relayA.onModuleDestroy();
      await relayB.onModuleDestroy();
    }
  });

  it('cancela no PostgreSQL uma query outbox acima do statement timeout', async () => {
    const startedAt = Date.now();

    await expect(
      runOutboxRelaySystemScope(harness, () =>
        executeOutboxDatabaseTransaction(
          prismaA,
          runtimeConfig(),
          (tx) => tx.$queryRaw`SELECT pg_sleep(10)`,
        ),
      ),
    ).rejects.toBeDefined();

    expect(Date.now() - startedAt).toBeLessThan(3_500);
    await expect(
      tenantFixture.runInTenant(() =>
        prismaA.tenant.count({ where: { id: tenantId } }),
      ),
    ).resolves.toBe(1);
  });
});

const OUTBOX_RELAY_SCOPE = {
  name: 'background-job-execution',
  owner: 'BackgroundJobProcessor.process',
  subject: 'outbox.relay',
  reason: 'Executar relay global do outbox em fixture PostgreSQL descartável',
} as const;

async function runOutboxRelaySystemScope<T>(
  harness: TenantIntegrationHarness,
  callback: () => T,
): Promise<Awaited<T>> {
  const before = outboxRelayScopeAuditCount();
  try {
    return await harness.tenantContext.runWithSystemScope(
      OUTBOX_RELAY_SCOPE,
      callback,
    );
  } finally {
    expect(outboxRelayScopeAuditCount()).toBe(before + 1);
  }
}

function outboxRelayScopeAuditCount() {
  return (
    readSystemScopeAudits().find(
      (entry) =>
        entry.name === OUTBOX_RELAY_SCOPE.name &&
        entry.owner === OUTBOX_RELAY_SCOPE.owner &&
        entry.subject === OUTBOX_RELAY_SCOPE.subject &&
        entry.reason === OUTBOX_RELAY_SCOPE.reason,
    )?.count ?? 0
  );
}

function runtimeConfig(): ConfigService {
  const values: Record<string, string | number> = {
    OUTBOX_LOCK_TIMEOUT_MS: 2_000,
    OUTBOX_LOCK_HEARTBEAT_MS: 200,
    OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS: 1_000,
    OUTBOX_PUBLISH_MAX_WAIT_MS: 100,
    OUTBOX_QUARANTINE_HEARTBEAT_MS: 200,
    OUTBOX_QUARANTINE_TTL_MS: 1_000,
    OUTBOX_MAX_ATTEMPTS: 10,
    OUTBOX_RETRY_BASE_MS: 100,
    OUTBOX_RETRY_MAX_MS: 1_000,
    OUTBOX_OBSERVABILITY_INTERVAL_MS: 60_000,
    OUTBOX_SNAPSHOT_MAX_AGE_MS: 120_000,
    KAFKA_ENABLED: 'true',
  };
  return {
    get: jest.fn(
      (key: string, fallback?: string | number) => values[key] ?? fallback,
    ),
  } as unknown as ConfigService;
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
