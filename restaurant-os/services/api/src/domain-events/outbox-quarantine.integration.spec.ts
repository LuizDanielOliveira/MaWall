import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { OutboxEventStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../observability/metrics.service';
import { executeOutboxDatabaseTransaction } from './outbox-database-execution';
import { OutboxObservabilityService } from './outbox-observability.service';
import { OutboxService } from './outbox.service';

describe('distributed outbox publisher quarantine', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;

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
    prismaA = new PrismaService(config);
    prismaB = new PrismaService(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  it('pausa todas as replicas ate o heartbeat do processo afetado expirar', async () => {
    const tenantId = randomUUID();
    const branchId = randomUUID();
    const eventId = randomUUID();
    // A suite de integracao compartilha um schema descartavel entre os arquivos.
    // Como o relay reivindica a fila global por createdAt, um evento pendente de
    // outro teste poderia consumir o unico slot deste flush e deixar este
    // fixture em PENDING. Uma data sentinela torna a selecao deterministica sem
    // alterar a politica do publisher em producao.
    const fixtureCreatedAt = new Date('2000-01-01T00:00:00.000Z');
    await prismaA.tenant.create({
      data: {
        id: tenantId,
        name: 'Outbox quarantine tenant',
        slug: `outbox-quarantine-${randomUUID()}`,
      },
    });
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

    const runtime = runtimeConfig();
    const stalledPublisher = {
      publish: jest.fn(() => new Promise<void>(() => undefined)),
    };
    const healthyPublisher = {
      publish: jest.fn().mockResolvedValue(undefined),
    };
    const relayA = new OutboxService(prismaA, runtime, stalledPublisher);
    const relayB = new OutboxService(prismaB, runtime, healthyPublisher);
    const observability = new OutboxObservabilityService(
      prismaB,
      runtime,
      new MetricsService(),
    );
    observability.onModuleInit();

    try {
      await expect(relayA.flushPending(1)).resolves.toEqual({
        claimed: 1,
        published: 0,
        failed: 1,
        ownershipLost: 0,
      });
      await expect(
        prismaA.outboxPublisherQuarantine.count({
          where: { expiresAt: { gt: new Date() } },
        }),
      ).resolves.toBe(1);
      await observability.refreshNow();
      expect(observability.getReadiness()).toMatchObject({
        ready: false,
        reason: 'publisher_quarantined',
      });

      await expect(relayB.flushPending(1)).resolves.toEqual({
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
      await prismaA.outboxPublisherQuarantine.updateMany({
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

      await expect(relayB.flushPending(1)).resolves.toEqual({
        claimed: 1,
        published: 1,
        failed: 0,
        ownershipLost: 0,
      });
      expect(healthyPublisher.publish).toHaveBeenCalledTimes(1);
      expect(healthyPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({ id: eventId }),
      );
      const published = await prismaA.outboxEvent.findUnique({
        where: { id: eventId },
        select: { status: true, publishedAt: true },
      });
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
      await prismaA.outboxPublisherQuarantine.deleteMany();
      await prismaA.outboxEvent.deleteMany({ where: { id: eventId } });
    }
  });

  it('cancela no PostgreSQL uma query outbox acima do statement timeout', async () => {
    const startedAt = Date.now();

    await expect(
      executeOutboxDatabaseTransaction(
        prismaA,
        runtimeConfig(),
        (tx) => tx.$queryRaw`SELECT pg_sleep(10)`,
      ),
    ).rejects.toBeDefined();

    expect(Date.now() - startedAt).toBeLessThan(3_500);
    await expect(prismaA.$queryRaw`SELECT 1`).resolves.toHaveLength(1);
  });
});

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
