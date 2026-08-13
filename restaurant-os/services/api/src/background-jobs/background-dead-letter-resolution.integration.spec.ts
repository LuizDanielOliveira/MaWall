import type { ConfigService } from '@nestjs/config';
import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BackgroundDeadLetterResolutionStore } from './background-dead-letter-resolution.store';

describe('durable dead-letter resolution journal', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let storeA: BackgroundDeadLetterResolutionStore;
  let storeB: BackgroundDeadLetterResolutionStore;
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
    storeA = new BackgroundDeadLetterResolutionStore(
      prismaA,
      new AuditLogService(prismaA),
    );
    storeB = new BackgroundDeadLetterResolutionStore(
      prismaB,
      new AuditLogService(prismaB),
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Dead-letter resolution tenant',
        slug: `dead-letter-resolution-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaA.backgroundDeadLetterResolution.deleteMany({
        where: { actorTenantId: tenantId },
      });
      await prismaA.auditLog.deleteMany({ where: { tenantId } });
      await prismaA.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all(
      [prismaA, prismaB]
        .filter((prisma): prisma is PrismaService => Boolean(prisma))
        .map((prisma) => prisma.onModuleDestroy()),
    );
  });

  ti(
    'persiste intencao, fence e conclusao idempotente com auditoria atomica',
    async () => {
      const input = resolutionInput(tenantId);
      const begun = await storeA.begin(input);

      expect(begun.created).toBe(true);
      expect(begun.record.status).toBe(
        BackgroundDeadLetterResolutionStatus.REQUESTED,
      );
      await expect(
        prismaA.auditLog.count({
          where: {
            entityId: input.requestedDeadLetterId,
            action: 'background_job.discard_requested',
          },
        }),
      ).resolves.toBe(1);

      const retried = await storeA.begin(input);
      expect(retried.created).toBe(false);
      expect(retried.record.id).toBe(begun.record.id);
      await expect(
        prismaA.auditLog.count({
          where: {
            entityId: input.requestedDeadLetterId,
            action: 'background_job.discard_requested',
          },
        }),
      ).resolves.toBe(1);

      const fenced = await storeA.markRedisFenced(begun.record.id);
      expect(fenced.status).toBe(
        BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
      );
      expect(fenced.fencedAt).toBeInstanceOf(Date);

      const [completed, concurrentCompletion] = await Promise.all([
        storeA.complete({
          resolutionId: begun.record.id,
          removedDeadLetterCount: 2,
          removedSourceCount: 1,
          actor: input.actor,
        }),
        storeB.complete({
          resolutionId: begun.record.id,
          removedDeadLetterCount: 2,
          removedSourceCount: 1,
          actor: input.actor,
        }),
      ]);
      expect(completed).toMatchObject({
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
        removedDeadLetterCount: 2,
        removedSourceCount: 1,
      });
      expect(completed.completedAt).toBeInstanceOf(Date);
      expect(concurrentCompletion.id).toBe(completed.id);

      const completedRetry = await storeA.complete({
        resolutionId: begun.record.id,
        removedDeadLetterCount: 99,
        removedSourceCount: 99,
        actor: input.actor,
      });
      expect(completedRetry).toMatchObject({
        removedDeadLetterCount: 2,
        removedSourceCount: 1,
      });
      await expect(
        prismaA.auditLog.count({
          where: {
            entityId: input.requestedDeadLetterId,
            action: 'background_job.discard_completed',
          },
        }),
      ).resolves.toBe(1);
      await expect(
        storeB.findByDeadLetterId(input.items[1].deadLetterId),
      ).resolves.toMatchObject({ id: begun.record.id });
    },
  );

  ti('serializa duas criacoes concorrentes pelo groupKey unico', async () => {
    const input = resolutionInput(tenantId);
    const [left, right] = await Promise.all([
      storeA.begin(input),
      storeB.begin(input),
    ]);

    expect(left.record.id).toBe(right.record.id);
    expect([left.created, right.created].sort()).toEqual([false, true]);
    await expect(
      prismaA.backgroundDeadLetterResolution.count({
        where: { groupKey: input.groupKey },
      }),
    ).resolves.toBe(1);
    await expect(
      prismaA.auditLog.count({
        where: {
          entityId: input.requestedDeadLetterId,
          action: 'background_job.discard_requested',
        },
      }),
    ).resolves.toBe(1);
  });

  ti('retoma e conclui um reparo concorrente com auditoria unica', async () => {
    const input = resolutionInput(tenantId);
    const begun = await storeA.begin(input);
    await storeA.markRedisFenced(begun.record.id);
    await storeA.complete({
      resolutionId: begun.record.id,
      removedDeadLetterCount: 2,
      removedSourceCount: 1,
      actor: input.actor,
    });

    const [left, right] = await Promise.all([
      storeA.beginRepair({
        resolutionId: begun.record.id,
        observedDeadLetterIds: [input.items[0].deadLetterId],
        observedSourceCount: 1,
        actor: input.actor,
      }),
      storeB.beginRepair({
        resolutionId: begun.record.id,
        observedDeadLetterIds: [input.items[0].deadLetterId],
        observedSourceCount: 1,
        actor: input.actor,
      }),
    ]);
    expect(left.record.id).toBe(right.record.id);
    expect([left.created, right.created].sort()).toEqual([false, true]);

    const fenced = await storeA.markRepairRedisFenced(left.record.id);
    expect(fenced.status).toBe(
      BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
    );
    const [completed, concurrentCompletion] = await Promise.all([
      storeA.completeRepair({ repairId: left.record.id, actor: input.actor }),
      storeB.completeRepair({ repairId: left.record.id, actor: input.actor }),
    ]);
    expect(completed.status).toBe(
      BackgroundDeadLetterResolutionStatus.COMPLETED,
    );
    expect(concurrentCompletion.id).toBe(completed.id);
    await expect(storeA.findActiveRepair(begun.record.id)).resolves.toBeNull();
    await expect(
      prismaA.auditLog.count({
        where: {
          entityId: input.requestedDeadLetterId,
          action: 'background_job.resolution_repair_requested',
        },
      }),
    ).resolves.toBe(1);
    await expect(
      prismaA.auditLog.count({
        where: {
          entityId: input.requestedDeadLetterId,
          action: 'background_job.resolution_repaired',
        },
      }),
    ).resolves.toBe(1);

    await storeA.completeRepair({
      repairId: left.record.id,
      actor: input.actor,
    });
    await expect(
      prismaA.auditLog.count({
        where: {
          entityId: input.requestedDeadLetterId,
          action: 'background_job.resolution_repaired',
        },
      }),
    ).resolves.toBe(1);
  });
});

function resolutionInput(tenantId: string) {
  const suffix = randomUUID().replaceAll('-', '');
  const sourceJobRef = suffix.slice(0, 24);
  const requestedDeadLetterId = `dlq-operational-load-capture-${sourceJobRef}-5`;
  return {
    groupKey: suffix.padEnd(64, 'a').slice(0, 64),
    scopeRevision: suffix.padEnd(64, 'b').slice(0, 64),
    requestedDeadLetterId,
    sourceQueue: 'background-v1',
    sourceJobRef,
    sourceJobName: 'operational-load.capture',
    scheduledAt: new Date('2026-07-14T08:13:26.000Z'),
    attempts: 5,
    outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
    category: 'DEPLOYMENT_VERSION_SKEW',
    reason: 'Incompatibilidade comprovada entre API e worker no deploy',
    actor: {
      tenantId,
      branchId: null,
      userId: randomUUID(),
    },
    redriveJobId: null,
    observedSourceCount: 1,
    items: [
      {
        deadLetterId: `dlq-unknown-${sourceJobRef}-5`,
        schemaVersion: 1,
        sourceJobName: 'unknown',
        observed: true,
      },
      {
        deadLetterId: requestedDeadLetterId,
        schemaVersion: 2,
        sourceJobName: 'operational-load.capture',
        observed: true,
      },
    ],
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
