import type { ConfigService } from '@nestjs/config';
import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
} from '@prisma/client';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { AuditLogService } from '../audit/audit.service';
import { TenantContextService } from '../database/tenant-context.service';
import { PrismaService } from '../database/prisma.service';
import { BackgroundDeadLetterResolutionStore } from './background-dead-letter-resolution.store';
import { BackgroundJobsService } from './background-jobs.service';
import {
  BACKGROUND_DLQ_NAME,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobName,
  DeadLetterDiscardCategory,
  type BackgroundJobData,
  type DeadLetterJobData,
} from './background-jobs.types';
import { deadLetterDataFromFailedJob, deadLetterJobId } from './dead-letter';
import {
  DEAD_LETTER_SWEEP_ACTOR,
  DEAD_LETTER_SWEEP_REASON,
} from './dead-letter-sweep';
import { DeadLetterSweepScheduler } from './dead-letter-sweep.scheduler';

describe('dead-letter resolution with real Redis, BullMQ and PostgreSQL', () => {
  const runId = randomUUID().replaceAll('-', '').slice(0, 20);
  const queuePrefix = `mawall-dlq-proof-${runId}`;
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const redisUrl = process.env.REDIS_URL ?? '';
  const actor = {
    tenantId: randomUUID(),
    branchId: null,
    userId: randomUUID(),
  };
  let tenantContext: TenantContextService;
  let prisma: PrismaService;
  let redis: Redis;
  let producerQueue: Queue<BackgroundJobData>;
  let deadLetterQueue: Queue<DeadLetterJobData>;
  let queueEvents: QueueEvents;
  let failingWorker: Worker | null = null;

  function platformIt(
    name: string,
    callback: () => void | Promise<void>,
  ): void {
    it(name, () =>
      tenantContext.runWithSystemScope(
        {
          name: 'platform-administration',
          owner: 'SuperAdminGuard.canActivate',
          reason: 'Provar resolucao administrativa de dead-letter em producao',
          subject: 'BackgroundJobsAdminController.integration',
        },
        callback,
      ),
    );
  }

  function buildService(options?: {
    redriveEnabled?: boolean;
    discardEnabled?: boolean;
    store?: BackgroundDeadLetterResolutionStore;
  }) {
    const observability = {
      status: jest.fn().mockReturnValue({ ready: false }),
      refreshNow: jest.fn().mockResolvedValue(undefined),
    };
    const store =
      options?.store ??
      new BackgroundDeadLetterResolutionStore(
        prisma,
        new AuditLogService(prisma),
      );
    const service = new BackgroundJobsService(
      testConfig(databaseUrl, redisUrl, queuePrefix, {
        redriveEnabled: options?.redriveEnabled ?? true,
        discardEnabled: options?.discardEnabled ?? true,
      }),
      {} as never,
      observability as never,
      store,
    );
    const internals = service as unknown as {
      producerState: string;
      producerQueue: Queue<BackgroundJobData>;
      producerQueues: Map<string, Queue<BackgroundJobData>>;
      deadLetterQueue: Queue<DeadLetterJobData>;
    };
    internals.producerState = 'up';
    internals.producerQueue = producerQueue;
    internals.producerQueues.set(BACKGROUND_QUEUE_NAME, producerQueue);
    internals.deadLetterQueue = deadLetterQueue;
    return { service, store, observability };
  }

  async function addKnownEnvelope(label: string) {
    const sourceJobRef = digest(`${runId}:${label}`).slice(0, 24);
    const data: DeadLetterJobData = {
      schemaVersion: 2,
      sourceQueue: BACKGROUND_QUEUE_NAME,
      sourceJobName: BackgroundJobName.DeadlineScan,
      sourceJobRef,
      scheduledAt: '2026-07-14T10:00:00.000Z',
      attempts: 5,
      failedAt: '2026-07-14T10:01:00.000Z',
      errorType: 'ExpectedIntegrationFailure',
      errorFingerprint: digest(`failure:${runId}:${label}`),
    };
    const id = deadLetterJobId(data);
    await deadLetterQueue.add('dead-letter', data, retainedJob(id));
    return { id, data };
  }

  async function seedRequestedRedrive(
    store: BackgroundDeadLetterResolutionStore,
    fixture: Awaited<ReturnType<typeof addKnownEnvelope>>,
    preview: Awaited<
      ReturnType<BackgroundJobsService['previewDeadLetterResolution']>
    >,
  ) {
    const legacyId = `dlq-unknown-${fixture.data.sourceJobRef}-${fixture.data.attempts}`;
    const begun = await store.begin({
      groupKey: preview.groupKey,
      scopeRevision: preview.scopeRevision,
      requestedDeadLetterId: fixture.id,
      sourceQueue: fixture.data.sourceQueue,
      sourceJobRef: fixture.data.sourceJobRef,
      sourceJobName: fixture.data.sourceJobName,
      scheduledAt: fixture.data.scheduledAt
        ? new Date(fixture.data.scheduledAt)
        : null,
      attempts: fixture.data.attempts,
      outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
      category: null,
      reason: 'Retomada controlada depois de crash comprovado',
      actor,
      redriveJobId: deterministicRedriveJobId(preview.groupKey),
      observedSourceCount: 0,
      items: [
        {
          deadLetterId: fixture.id,
          schemaVersion: fixture.data.schemaVersion,
          sourceJobName: fixture.data.sourceJobName,
          observed: true,
        },
        {
          deadLetterId: legacyId,
          schemaVersion: 1,
          sourceJobName: 'unknown',
          observed: false,
        },
      ],
    });
    return begun.record;
  }

  beforeAll(async () => {
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (!disposableDb || !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)) {
      throw new Error('Disposable test database context is required');
    }
    const parsedRedis = new URL(redisUrl);
    if (
      !['localhost', '127.0.0.1', '::1', 'redis'].includes(parsedRedis.hostname)
    ) {
      throw new Error('Resolution proof requires a local/CI Redis');
    }
    if (!/^mawall-dlq-proof-[a-f0-9]{20}$/.test(queuePrefix)) {
      throw new Error('Unsafe Redis namespace');
    }

    const config = testConfig(databaseUrl, redisUrl, queuePrefix);
    tenantContext = new TenantContextService();
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();
    redis = new Redis(redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    await redis.connect();
    const connection = bullMqConnection(parsedRedis);
    producerQueue = new Queue<BackgroundJobData>(BACKGROUND_QUEUE_NAME, {
      connection,
      prefix: queuePrefix,
    });
    deadLetterQueue = new Queue<DeadLetterJobData>(BACKGROUND_DLQ_NAME, {
      connection,
      prefix: queuePrefix,
    });
    queueEvents = new QueueEvents(BACKGROUND_QUEUE_NAME, {
      connection,
      prefix: queuePrefix,
    });
    await Promise.all([
      producerQueue.waitUntilReady(),
      deadLetterQueue.waitUntilReady(),
      queueEvents.waitUntilReady(),
    ]);
  });

  afterAll(async () => {
    await Promise.allSettled([
      failingWorker?.close(true),
      queueEvents?.close(),
      producerQueue?.close(),
      deadLetterQueue?.close(),
    ]);
    if (redis) {
      await deleteNamespace(redis, queuePrefix);
      redis.disconnect();
    }
    if (prisma) await prisma.onModuleDestroy();
  });

  platformIt(
    'descarta o grupo, repete sem efeitos e repara rollback do Redis',
    async () => {
      const sourceJobId = `resolution-source-${runId}`;
      const scheduledAt = new Date('2026-07-14T09:30:00.000Z').toISOString();
      const failedJobPromise = waitForFailedJob(queueEvents, sourceJobId);
      failingWorker = new Worker(
        BACKGROUND_QUEUE_NAME,
        () => {
          throw new Error('Expected version-skew failure');
        },
        {
          connection: bullMqConnection(new URL(redisUrl)),
          prefix: queuePrefix,
        },
      );
      await failingWorker.waitUntilReady();
      await producerQueue.add(
        BackgroundJobName.OperationalLoadCapture,
        {
          schemaVersion: 2,
          source: 'manual-redrive',
          scheduledAt,
        } satisfies BackgroundJobData,
        {
          jobId: sourceJobId,
          attempts: 1,
          removeOnFail: false,
          removeOnComplete: false,
        },
      );
      await failedJobPromise;
      await failingWorker.close();
      failingWorker = null;

      const sourceJob = await producerQueue.getJob(sourceJobId);
      if (!sourceJob) throw new Error('Expected retained failed source job');
      const v2 = deadLetterDataFromFailedJob(sourceJob);
      const v2Id = deadLetterJobId(v2);
      const v1: DeadLetterJobData = {
        schemaVersion: 1,
        sourceQueue: v2.sourceQueue,
        sourceJobName: 'unknown',
        sourceJobRef: v2.sourceJobRef,
        attempts: v2.attempts,
        failedAt: v2.failedAt,
        errorType: v2.errorType,
        errorFingerprint: v2.errorFingerprint,
      };
      const v1Id = deadLetterJobId(v1);
      await Promise.all([
        deadLetterQueue.add('dead-letter', v1, retainedJob(v1Id)),
        deadLetterQueue.add('dead-letter', v2, retainedJob(v2Id)),
      ]);

      const observability = {
        status: jest.fn().mockReturnValue({ ready: false }),
        refreshNow: jest.fn().mockResolvedValue(undefined),
      };
      const store = new BackgroundDeadLetterResolutionStore(
        prisma,
        new AuditLogService(prisma),
      );
      const service = new BackgroundJobsService(
        testConfig(databaseUrl, redisUrl, queuePrefix),
        {} as never,
        observability as never,
        store,
      );
      const internals = service as unknown as {
        producerState: string;
        producerQueue: Queue<BackgroundJobData>;
        deadLetterQueue: Queue<DeadLetterJobData>;
      };
      internals.producerState = 'up';
      internals.producerQueue = producerQueue;
      internals.deadLetterQueue = deadLetterQueue;

      const preview = await service.previewDeadLetterResolution(v2Id);
      expect(preview).toMatchObject({
        deadLetterCount: 2,
        sourceFailureCount: 1,
        discardEnabled: true,
      });
      expect(
        preview.envelopes.map((item) => item.schemaVersion).sort(),
      ).toEqual([1, 2]);
      const request = {
        deadLetterJobId: v2Id,
        confirmation: preview.confirmation,
        expectedGroupKey: preview.groupKey,
        expectedScopeRevision: preview.scopeRevision,
        reason: 'Incompatibilidade de versao comprovada no rollout controlado',
        category: DeadLetterDiscardCategory.DeploymentVersionSkew,
        actor,
      };

      const first = await service.discardDeadLetter(request);
      expect(first).toMatchObject({
        discarded: true,
        alreadyResolved: false,
        resolvedEnvelopeCount: 2,
        removedDeadLetterCount: 2,
        removedSourceCount: 1,
      });
      await expect(producerQueue.getJob(sourceJobId)).resolves.toBeUndefined();
      await expect(deadLetterQueue.getJob(v1Id)).resolves.toBeUndefined();
      await expect(deadLetterQueue.getJob(v2Id)).resolves.toBeUndefined();

      const journal =
        await prisma.backgroundDeadLetterResolution.findUniqueOrThrow({
          where: { groupKey: preview.groupKey },
          include: { items: true },
        });
      expect(journal).toMatchObject({
        status: 'COMPLETED',
        scopeRevision: preview.scopeRevision,
        observedSourceCount: 1,
        removedDeadLetterCount: 2,
        removedSourceCount: 1,
      });
      expect(journal.items.filter((item) => item.observed)).toHaveLength(2);
      await expect(
        prisma.auditLog.count({
          where: {
            entityId: v2Id,
            action: {
              in: [
                'background_job.discard_requested',
                'background_job.discard_completed',
              ],
            },
          },
        }),
      ).resolves.toBe(2);

      const marker = `discard:${journal.id}`;
      for (const id of [v1Id, v2Id]) {
        const terminalKey = tombstoneKey(queuePrefix, 'terminal', id);
        const legacyKey = tombstoneKey(queuePrefix, 'legacy', id);
        await expect(redis.get(terminalKey)).resolves.toBe(marker);
        await expect(redis.get(legacyKey)).resolves.toBe(marker);
        await expect(redis.pttl(terminalKey)).resolves.toBeGreaterThan(
          29 * 24 * 60 * 60 * 1_000,
        );
      }

      const retry = await service.discardDeadLetter(request);
      expect(retry).toMatchObject({ discarded: true, alreadyResolved: true });
      await expect(
        prisma.auditLog.count({
          where: { action: 'background_job.resolution_repaired' },
        }),
      ).resolves.toBe(0);

      await redis.del(
        tombstoneKey(queuePrefix, 'terminal', v2Id),
        tombstoneKey(queuePrefix, 'legacy', v2Id),
      );
      await deadLetterQueue.add('dead-letter', v2, retainedJob(v2Id));
      const repaired = await service.discardDeadLetter(request);
      expect(repaired).toMatchObject({
        discarded: true,
        alreadyResolved: true,
      });
      await expect(deadLetterQueue.getJob(v2Id)).resolves.toBeUndefined();
      await expect(
        prisma.auditLog.count({
          where: { action: 'background_job.resolution_repaired' },
        }),
      ).resolves.toBe(1);
      await expect(
        redis.get(tombstoneKey(queuePrefix, 'terminal', v2Id)),
      ).resolves.toBe(marker);

      await service.discardDeadLetter(request);
      await expect(
        prisma.auditLog.count({
          where: { action: 'background_job.resolution_repaired' },
        }),
      ).resolves.toBe(1);
      expect(observability.refreshNow).toHaveBeenCalledTimes(4);
    },
  );

  platformIt(
    'faz redrive real, remove a falha fonte e repete sem duplicar o job',
    async () => {
      const sourceJobId = `redrive-source-${runId}`;
      const scheduledAt = '2026-07-14T11:00:00.000Z';
      const failedJobPromise = waitForFailedJob(queueEvents, sourceJobId);
      failingWorker = new Worker(
        BACKGROUND_QUEUE_NAME,
        () => {
          throw new Error('Expected redrive integration failure');
        },
        {
          connection: bullMqConnection(new URL(redisUrl)),
          prefix: queuePrefix,
        },
      );
      await failingWorker.waitUntilReady();
      await producerQueue.add(
        BackgroundJobName.OperationalLoadCapture,
        {
          schemaVersion: 2,
          source: 'manual-redrive',
          scheduledAt,
        } satisfies BackgroundJobData,
        {
          jobId: sourceJobId,
          attempts: 1,
          removeOnFail: false,
          removeOnComplete: false,
        },
      );
      await failedJobPromise;
      await failingWorker.close();
      failingWorker = null;

      const sourceJob = await producerQueue.getJob(sourceJobId);
      if (!sourceJob) throw new Error('Expected retained failed source job');
      const envelope = deadLetterDataFromFailedJob(sourceJob);
      const deadLetterId = deadLetterJobId(envelope);
      await deadLetterQueue.add(
        'dead-letter',
        envelope,
        retainedJob(deadLetterId),
      );
      const { service } = buildService();
      const request = {
        deadLetterJobId: deadLetterId,
        confirmation: `REDRIVE:${deadLetterId}`,
        reason: 'Falha corrigida e validada antes da retomada manual',
        actor,
      };

      const result = await service.redriveDeadLetter(request);
      expect(result).toMatchObject({
        redriven: true,
        alreadyResolved: false,
        sourceJobName: BackgroundJobName.OperationalLoadCapture,
        resolvedEnvelopeCount: 1,
      });
      if (!result.redriveJobId) throw new Error('Missing redrive job id');
      await expect(producerQueue.getJob(sourceJobId)).resolves.toBeUndefined();
      await expect(
        deadLetterQueue.getJob(deadLetterId),
      ).resolves.toBeUndefined();

      const redriveJob = await producerQueue.getJob(result.redriveJobId);
      expect(redriveJob).toMatchObject({
        id: result.redriveJobId,
        name: BackgroundJobName.OperationalLoadCapture,
        data: {
          schemaVersion: 2,
          source: 'manual-redrive',
          scheduledAt,
        },
      });
      expect(await redriveJob?.getState()).toBe('prioritized');
      await expect(
        countQueueJobId(producerQueue, result.redriveJobId),
      ).resolves.toBe(1);

      const journal =
        await prisma.backgroundDeadLetterResolution.findUniqueOrThrow({
          where: { id: result.resolutionId },
          include: { items: true },
        });
      expect(journal).toMatchObject({
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
        outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
        observedSourceCount: 1,
        removedDeadLetterCount: 1,
        removedSourceCount: 1,
      });
      const marker = `redrive:${journal.id}`;
      for (const item of journal.items) {
        await expect(
          redis.get(tombstoneKey(queuePrefix, 'terminal', item.deadLetterId)),
        ).resolves.toBe(marker);
        await expect(
          redis.get(tombstoneKey(queuePrefix, 'legacy', item.deadLetterId)),
        ).resolves.toBe(marker);
      }
      await expect(
        prisma.auditLog.count({
          where: {
            entityId: deadLetterId,
            action: {
              in: [
                'background_job.redrive_requested',
                'background_job.redrive_queued',
              ],
            },
          },
        }),
      ).resolves.toBe(2);

      await expect(service.redriveDeadLetter(request)).resolves.toMatchObject({
        redriven: true,
        alreadyResolved: true,
        resolutionId: journal.id,
        redriveJobId: result.redriveJobId,
      });
      await expect(
        countQueueJobId(producerQueue, result.redriveJobId),
      ).resolves.toBe(1);
      await expect(
        prisma.auditLog.count({
          where: {
            entityId: deadLetterId,
            action: 'background_job.redrive_queued',
          },
        }),
      ).resolves.toBe(1);
    },
  );

  platformIt(
    'serializa a corrida REDRIVE x DISCARD no lock real e fixa um unico outcome',
    async () => {
      const fixture = await addKnownEnvelope('redrive-discard-race');
      const storeA = new BackgroundDeadLetterResolutionStore(
        prisma,
        new AuditLogService(prisma),
      );
      const storeB = new BackgroundDeadLetterResolutionStore(
        prisma,
        new AuditLogService(prisma),
      );
      const { service: redriveService } = buildService({ store: storeA });
      const { service: discardService } = buildService({ store: storeB });
      const preview = await redriveService.previewDeadLetterResolution(
        fixture.id,
      );
      const beginEntered = deferred();
      const allowBegin = deferred();
      const originalBegin = storeA.begin.bind(storeA);
      const beginSpy = jest
        .spyOn(storeA, 'begin')
        .mockImplementationOnce(async (input) => {
          beginEntered.resolve();
          await allowBegin.promise;
          return originalBegin(input);
        });
      const redriveRequest = {
        deadLetterJobId: fixture.id,
        confirmation: `REDRIVE:${fixture.id}`,
        reason: 'Corrida controlada depois da correcao operacional',
        actor,
      };
      const redrivePromise = redriveService.redriveDeadLetter(redriveRequest);
      await withTimeout(
        beginEntered.promise,
        5_000,
        'Redrive did not reach the durable journal',
      );

      let discardAssertionError: unknown;
      try {
        await expect(
          discardService.discardDeadLetter({
            deadLetterJobId: fixture.id,
            confirmation: `DISCARD:${fixture.id}`,
            expectedGroupKey: preview.groupKey,
            expectedScopeRevision: preview.scopeRevision,
            reason: 'Descarte concorrente para provar exclusao terminal',
            category: DeadLetterDiscardCategory.OperatorConfirmedNoReplay,
            actor,
          }),
        ).rejects.toThrow('Resolucao da DLQ ja esta em andamento');
      } catch (error) {
        discardAssertionError = error;
      } finally {
        allowBegin.resolve();
      }
      const redriveResult = await redrivePromise;
      beginSpy.mockRestore();
      if (discardAssertionError) {
        if (discardAssertionError instanceof Error) {
          throw discardAssertionError;
        }
        throw new Error('Unexpected non-error discard assertion failure');
      }

      expect(redriveResult).toMatchObject({
        redriven: true,
        alreadyResolved: false,
      });
      const journal =
        await prisma.backgroundDeadLetterResolution.findUniqueOrThrow({
          where: { groupKey: preview.groupKey },
        });
      expect(journal).toMatchObject({
        outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
      });
      await expect(
        prisma.backgroundDeadLetterResolution.count({
          where: { groupKey: preview.groupKey },
        }),
      ).resolves.toBe(1);
      await expect(
        prisma.auditLog.count({
          where: {
            entityId: fixture.id,
            action: 'background_job.discard_requested',
          },
        }),
      ).resolves.toBe(0);
      if (!journal.redriveJobId) throw new Error('Missing race redrive job id');
      await expect(
        countQueueJobId(producerQueue, journal.redriveJobId),
      ).resolves.toBe(1);
      await expect(
        redis.get(`${queuePrefix}:ops:resolution:lock-v1:${preview.groupKey}`),
      ).resolves.toBeNull();
      await expect(
        discardService.discardDeadLetter({
          deadLetterJobId: fixture.id,
          confirmation: `DISCARD:${fixture.id}`,
          expectedGroupKey: preview.groupKey,
          expectedScopeRevision: preview.scopeRevision,
          reason: 'Nova tentativa depois da decisao terminal persistida',
          category: DeadLetterDiscardCategory.OperatorConfirmedNoReplay,
          actor,
        }),
      ).rejects.toThrow('O grupo da DLQ ja possui outra decisao terminal');
    },
  );

  platformIt(
    'trata tombstone legado v1 como prova terminal e falha antes do journal',
    async () => {
      const fixture = await addKnownEnvelope('legacy-v1-tombstone');
      const { service } = buildService();
      const preview = await service.previewDeadLetterResolution(fixture.id);
      const legacyKey = tombstoneKey(queuePrefix, 'legacy', fixture.id);
      await redis.set(legacyKey, 'v1', 'PX', 30 * 24 * 60 * 60 * 1_000);

      await expect(
        service.redriveDeadLetter({
          deadLetterJobId: fixture.id,
          confirmation: `REDRIVE:${fixture.id}`,
          reason: 'Tentativa bloqueada pelo redrive realizado antes do journal',
          actor,
        }),
      ).rejects.toThrow('LEGACY_RESOLUTION_CONFLICT');

      await expect(
        prisma.backgroundDeadLetterResolution.count({
          where: { groupKey: preview.groupKey },
        }),
      ).resolves.toBe(0);
      await expect(deadLetterQueue.getJob(fixture.id)).resolves.toBeDefined();
      await expect(
        producerQueue.getJob(deterministicRedriveJobId(preview.groupKey)),
      ).resolves.toBeUndefined();
      await expect(
        redis.get(tombstoneKey(queuePrefix, 'terminal', fixture.id)),
      ).resolves.toBeNull();
      await expect(redis.get(legacyKey)).resolves.toBe('v1');
      await expect(
        redis.get(`${queuePrefix}:ops:resolution:lock-v1:${preview.groupKey}`),
      ).resolves.toBeNull();
    },
  );

  platformIt(
    'retoma REQUESTED, cerca no Redis e conclui exatamente um redrive',
    async () => {
      const fixture = await addKnownEnvelope('resume-requested');
      const { service, store } = buildService();
      const preview = await service.previewDeadLetterResolution(fixture.id);
      const requested = await seedRequestedRedrive(store, fixture, preview);
      expect(requested.status).toBe(
        BackgroundDeadLetterResolutionStatus.REQUESTED,
      );
      await expect(
        redis.get(tombstoneKey(queuePrefix, 'terminal', fixture.id)),
      ).resolves.toBeNull();

      const result = await service.redriveDeadLetter({
        deadLetterJobId: fixture.id,
        confirmation: `REDRIVE:${fixture.id}`,
        reason: 'Retomada controlada depois de crash comprovado',
        actor,
      });
      expect(result).toMatchObject({
        redriven: true,
        alreadyResolved: false,
        resolutionId: requested.id,
        redriveJobId: requested.redriveJobId,
      });
      const completed =
        await prisma.backgroundDeadLetterResolution.findUniqueOrThrow({
          where: { id: requested.id },
          include: { items: true },
        });
      expect(completed).toMatchObject({
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
        removedDeadLetterCount: 1,
        removedSourceCount: 0,
      });
      expect(completed.fencedAt).toBeInstanceOf(Date);
      expect(completed.completedAt).toBeInstanceOf(Date);
      if (!completed.redriveJobId) throw new Error('Missing resumed job id');
      await expect(
        countQueueJobId(producerQueue, completed.redriveJobId),
      ).resolves.toBe(1);
      const marker = `redrive:${completed.id}`;
      for (const item of completed.items) {
        await expect(
          redis.get(tombstoneKey(queuePrefix, 'terminal', item.deadLetterId)),
        ).resolves.toBe(marker);
        await expect(
          redis.get(tombstoneKey(queuePrefix, 'legacy', item.deadLetterId)),
        ).resolves.toBe(marker);
      }
      await expect(
        prisma.auditLog.count({
          where: {
            entityId: fixture.id,
            action: {
              in: [
                'background_job.redrive_requested',
                'background_job.redrive_queued',
              ],
            },
          },
        }),
      ).resolves.toBe(2);
    },
  );

  platformIt(
    'retoma REDIS_FENCED depois do enqueue e deduplica o job do crash',
    async () => {
      const fixture = await addKnownEnvelope('resume-redis-fenced');
      const { service, store } = buildService();
      const preview = await service.previewDeadLetterResolution(fixture.id);
      const requested = await seedRequestedRedrive(store, fixture, preview);
      const fenced = await store.markRedisFenced(requested.id);
      expect(fenced.status).toBe(
        BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
      );
      if (!fenced.redriveJobId || !fenced.sourceJobName) {
        throw new Error('Incomplete fenced redrive journal');
      }
      const marker = `redrive:${fenced.id}`;
      await Promise.all(
        fenced.items.flatMap((item) => [
          redis.set(
            tombstoneKey(queuePrefix, 'terminal', item.deadLetterId),
            marker,
            'PX',
            30 * 24 * 60 * 60 * 1_000,
          ),
          redis.set(
            tombstoneKey(queuePrefix, 'legacy', item.deadLetterId),
            marker,
            'PX',
            30 * 24 * 60 * 60 * 1_000,
          ),
        ]),
      );
      const preexisting = await producerQueue.add(
        fenced.sourceJobName,
        {
          schemaVersion: 2,
          source: 'manual-redrive',
          scheduledAt: fenced.scheduledAt?.toISOString() ?? null,
        },
        retainedJob(fenced.redriveJobId),
      );
      await redis.del(tombstoneKey(queuePrefix, 'terminal', fixture.id));

      const result = await service.redriveDeadLetter({
        deadLetterJobId: fixture.id,
        confirmation: `REDRIVE:${fixture.id}`,
        reason: 'Retomada do fence depois de crash durante o enqueue',
        actor,
      });
      expect(result).toMatchObject({
        redriven: true,
        alreadyResolved: false,
        resolutionId: fenced.id,
        redriveJobId: fenced.redriveJobId,
      });
      const completed =
        await prisma.backgroundDeadLetterResolution.findUniqueOrThrow({
          where: { id: fenced.id },
        });
      expect(completed.status).toBe(
        BackgroundDeadLetterResolutionStatus.COMPLETED,
      );
      const resumedJob = await producerQueue.getJob(fenced.redriveJobId);
      expect(resumedJob?.id).toBe(preexisting.id);
      await expect(
        countQueueJobId(producerQueue, fenced.redriveJobId),
      ).resolves.toBe(1);
      await expect(
        redis.get(tombstoneKey(queuePrefix, 'terminal', fixture.id)),
      ).resolves.toBe(marker);
      await expect(deadLetterQueue.getJob(fixture.id)).resolves.toBeUndefined();
      await expect(
        prisma.auditLog.count({
          where: {
            entityId: fixture.id,
            action: 'background_job.redrive_queued',
          },
        }),
      ).resolves.toBe(1);
    },
  );

  platformIt(
    'falha explicitamente quando a conexao Redis cai durante enqueue critico',
    async () => {
      const outageQueue = new Queue<BackgroundJobData>(
        `${BACKGROUND_QUEUE_NAME}-outage-${runId}`,
        {
          connection: bullMqConnection(new URL(redisUrl)),
          prefix: queuePrefix,
        },
      );
      await outageQueue.waitUntilReady();

      // 29/08/2026: esta fotografia precisa ser COMPLETA e saudavel. O teste
      // prova a queda do Redis DENTRO do `queue.add` (por isso exige
      // producerState='down' no fim), e para chegar la o enqueue tem que
      // passar pela sonda de prontidao `criticalProcessingGuaranteed`, que le
      // `state` e a lane da topologia (aqui `legacy`, pois testConfig nao liga
      // BACKGROUND_JOBS_TOPOLOGY=lanes). O dublê antigo devolvia so
      // `{ ready: true }` e recusava antes do `add` — ou seja, media a recusa
      // errada.
      const observability = {
        status: jest.fn().mockReturnValue({
          ready: true,
          state: 'up',
          workerLanes: {
            legacy: { required: true, activeWorkers: 1 },
            critical: { required: false, activeWorkers: 0 },
            outbound: { required: false, activeWorkers: 0 },
            analytics: { required: false, activeWorkers: 0 },
          },
        }),
        refreshNow: jest.fn().mockResolvedValue(undefined),
      };
      const service = new BackgroundJobsService(
        testConfig(databaseUrl, redisUrl, queuePrefix),
        {} as never,
        observability as never,
        {} as never,
      );
      const internals = service as unknown as {
        producerState: string;
        producerQueues: Map<string, Queue<BackgroundJobData>>;
      };
      internals.producerState = 'up';
      internals.producerQueues.set(BACKGROUND_QUEUE_NAME, outageQueue);
      await outageQueue.close();

      await expect(
        service.enqueueCritical(BackgroundJobName.DeadlineScan, {
          schemaVersion: 2,
          source: 'manual-redrive',
          scheduledAt: null,
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'BACKGROUND_JOBS_ENQUEUE_UNAVAILABLE',
          job: BackgroundJobName.DeadlineScan,
        },
      });
      expect(internals.producerState).toBe('down');
    },
  );

  /**
   * A FAXINA contra Redis e Postgres REAIS.
   *
   * O que se prova aqui e a promessa do subtitulo da tela — "descartar
   * preserva journal e auditoria permanentemente" — para o descarte que
   * acontece SEM humano: as linhas duraveis e as duas entradas de auditoria
   * existem no banco depois que os envelopes sumiram da fila. E se prova a
   * fronteira no caminho quente: o envelope de `payment.reconcile`, igualmente
   * expirado, continua la.
   */
  platformIt(
    'a faxina automatica descarta o expirado auto-superavel e deixa o dinheiro',
    async () => {
      const sweepable = await addSweepEnvelope(
        'faxina-relay',
        BackgroundJobName.OutboxRelay,
      );
      const money = await addSweepEnvelope(
        'faxina-dinheiro',
        BackgroundJobName.PaymentReconcile,
      );

      const { service } = buildService();
      const scheduler = new DeadLetterSweepScheduler(
        testConfig(databaseUrl, redisUrl, queuePrefix),
        service,
        new TenantContextService(),
      );
      const report = await scheduler.tick();

      expect(report.skipped).toBeNull();
      expect(await deadLetterQueue.getJob(sweepable.id)).toBeUndefined();
      expect(await deadLetterQueue.getJob(money.id)).toBeDefined();

      const resolution = await prisma.backgroundDeadLetterResolution.findFirst({
        where: { requestedDeadLetterId: sweepable.id },
      });
      expect(resolution).toMatchObject({
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
        outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
        category: DeadLetterDiscardCategory.ObsoleteJob,
        actorTenantId: DEAD_LETTER_SWEEP_ACTOR.tenantId,
        actorUserId: DEAD_LETTER_SWEEP_ACTOR.userId,
        reason: DEAD_LETTER_SWEEP_REASON,
      });
      // Pedido E conclusao: a trilha diz que a decisao foi tomada e cumprida.
      await expect(
        prisma.auditLog.count({
          where: {
            entity: 'BackgroundDeadLetter',
            entityId: sweepable.id,
            action: {
              in: [
                'background_job.discard_requested',
                'background_job.discard_completed',
              ],
            },
            tenantId: DEAD_LETTER_SWEEP_ACTOR.tenantId,
          },
        }),
      ).resolves.toBe(2);
      // O dinheiro nao gerou decisao nenhuma — nem descarte, nem registro.
      await expect(
        prisma.auditLog.count({
          where: { entity: 'BackgroundDeadLetter', entityId: money.id },
        }),
      ).resolves.toBe(0);
    },
  );

  /** Envelope expirado (falha alem do horizonte de replay de 7 dias). */
  async function addSweepEnvelope(
    label: string,
    sourceJobName: BackgroundJobName,
  ) {
    const sourceJobRef = digest(`${runId}:${label}`).slice(0, 24);
    const data: DeadLetterJobData = {
      schemaVersion: 2,
      sourceQueue: BACKGROUND_QUEUE_NAME,
      sourceJobName,
      sourceJobRef,
      scheduledAt: null,
      attempts: 5,
      failedAt: '2026-07-14T10:01:00.000Z',
      errorType: 'ExpectedIntegrationFailure',
      errorFingerprint: digest(`sweep:${runId}:${label}`),
    };
    const id = deadLetterJobId(data);
    await deadLetterQueue.add('dead-letter', data, retainedJob(id));
    return { id, data };
  }
});

function testConfig(
  databaseUrl: string,
  redisUrl: string,
  queuePrefix: string,
  options?: {
    redriveEnabled?: boolean;
    discardEnabled?: boolean;
  },
): ConfigService {
  const values: Record<string, unknown> = {
    NODE_ENV: 'production',
    TENANT_GUARD_MODE: 'enforce',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'api',
    BACKGROUND_JOBS_QUEUE_PREFIX: queuePrefix,
    BACKGROUND_JOBS_REDRIVE_ENABLED:
      options?.redriveEnabled === true ? 'true' : 'false',
    BACKGROUND_JOBS_DISCARD_ENABLED:
      options?.discardEnabled === false ? 'false' : 'true',
  };
  return {
    get: <T>(key: string, fallback?: T) =>
      (values[key] === undefined ? fallback : values[key]) as T,
    getOrThrow: <T>(key: string) => {
      if (values[key] === undefined) throw new Error(`Missing ${key}`);
      return values[key] as T;
    },
  } as ConfigService;
}

function bullMqConnection(url: URL) {
  const database = url.pathname.replace(/^\//, '');
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    maxRetriesPerRequest: null,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(database ? { db: Number(database) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

function retainedJob(jobId: string) {
  return {
    jobId,
    removeOnComplete: false,
    removeOnFail: false,
  };
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function deterministicRedriveJobId(groupKey: string): string {
  return `redrive-${digest(groupKey)}`;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function countQueueJobId(
  queue: Queue<BackgroundJobData>,
  jobId: string,
): Promise<number> {
  const jobs = await queue.getJobs(
    [
      'wait',
      'active',
      'delayed',
      'prioritized',
      'paused',
      'completed',
      'failed',
      'waiting-children',
    ],
    0,
    -1,
    true,
  );
  return jobs.filter((job) => String(job.id) === jobId).length;
}

function waitForFailedJob(events: QueueEvents, expectedJobId: string) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for the failed source job'));
    }, 15_000);
    const onFailed = ({ jobId }: { jobId: string }) => {
      if (jobId !== expectedJobId) return;
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      clearTimeout(timer);
      events.off('failed', onFailed);
      events.off('error', onError);
    };
    events.on('failed', onFailed);
    events.on('error', onError);
  });
}

function tombstoneKey(
  prefix: string,
  kind: 'terminal' | 'legacy',
  deadLetterId: string,
) {
  const digest = createHash('sha256').update(deadLetterId).digest('hex');
  return kind === 'terminal'
    ? `${prefix}:ops:resolution:terminal-v1:${digest}`
    : `${prefix}:ops:redrive:completed-v1:${digest}`;
}

async function deleteNamespace(client: Redis, prefix: string) {
  if (!/^mawall-dlq-proof-[a-f0-9]{20}$/.test(prefix)) {
    throw new Error(`Unsafe Redis cleanup prefix ${prefix}`);
  }
  let cursor = '0';
  do {
    const [next, keys] = await client.scan(
      cursor,
      'MATCH',
      `${prefix}:*`,
      'COUNT',
      200,
    );
    cursor = next;
    if (keys.length > 0) await client.unlink(...keys);
  } while (cursor !== '0');
  const leftovers = await client.keys(`${prefix}:*`);
  if (leftovers.length > 0) {
    throw new Error(`Redis cleanup left ${leftovers.length} key(s)`);
  }
}
