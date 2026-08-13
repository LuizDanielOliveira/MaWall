import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  KafkaInboxAttemptCleanupBlockedError,
  KafkaInboxAttemptService,
  KafkaInboxDeliveryConflictError,
  type KafkaInboxFailure,
} from './kafka-inbox-attempt.service';

describe('durable Kafka Inbox attempt database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let attemptsA: KafkaInboxAttemptService;
  let attemptsB: KafkaInboxAttemptService;
  let tenantId: string;
  let branchId: string;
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
    attemptsA = new KafkaInboxAttemptService(prismaA);
    attemptsB = new KafkaInboxAttemptService(prismaB);
    tenantId = randomUUID();
    branchId = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Kafka attempt tenant',
        slug: `kafka-attempt-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(() =>
      prismaA.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Kafka attempt branch',
          slug: `kafka-attempt-${randomUUID()}`,
        },
      }),
    );
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti('serializa duas replicas e incrementa uma unica posicao', async () => {
    const input = failure('101', 'a');

    const states = await Promise.all([
      attemptsA.recordFailure(input),
      attemptsB.recordFailure(input),
    ]);

    expect(states.map(({ attemptCount }) => attemptCount).sort()).toEqual([
      1, 2,
    ]);
    await expect(
      prismaA.kafkaInboxAttempt.findMany({
        where: sourceWhere(input),
        select: {
          tenantId: true,
          branchId: true,
          deliveryFingerprint: true,
          attemptCount: true,
          status: true,
        },
      }),
    ).resolves.toEqual([
      {
        tenantId,
        branchId,
        deliveryFingerprint: input.deliveryFingerprint,
        attemptCount: 2,
        status: 'RETRYING',
      },
    ]);
  });

  ti(
    'recusa fingerprint divergente na mesma posicao sem segunda linha',
    async () => {
      const original = failure('102', 'b');
      await attemptsA.recordFailure(original);

      await expect(
        attemptsB.recordFailure({
          ...original,
          deliveryFingerprint: 'c'.repeat(64),
        }),
      ).rejects.toBeInstanceOf(KafkaInboxDeliveryConflictError);
      await expect(
        prismaA.kafkaInboxAttempt.count({ where: sourceWhere(original) }),
      ).resolves.toBe(1);
      await expect(
        prismaA.kafkaInboxAttempt.findFirst({
          where: sourceWhere(original),
          select: { deliveryFingerprint: true, attemptCount: true },
        }),
      ).resolves.toEqual({
        deliveryFingerprint: original.deliveryFingerprint,
        attemptCount: 1,
      });
    },
  );

  ti(
    'torna QUARANTINED idempotente e nao incrementa em retry de commit',
    async () => {
      const input = failure('103', 'd');
      await attemptsA.recordFailure(input);
      const publish = jest.fn().mockResolvedValue(undefined);

      await expect(
        attemptsA.publishAndMarkQuarantined(input, publish),
      ).resolves.toEqual({
        attemptCount: 1,
        status: 'QUARANTINED',
        published: true,
      });
      const duplicatePublish = jest.fn().mockResolvedValue(undefined);
      await expect(
        attemptsB.publishAndMarkQuarantined(input, duplicatePublish),
      ).resolves.toEqual({
        attemptCount: 1,
        status: 'QUARANTINED',
        published: false,
      });
      expect(publish).toHaveBeenCalledTimes(1);
      expect(duplicatePublish).not.toHaveBeenCalled();
      await expect(attemptsB.recordFailure(input)).resolves.toEqual({
        attemptCount: 1,
        status: 'QUARANTINED',
      });
      await expect(attemptsB.inspectDelivery(input)).resolves.toMatchObject({
        attemptCount: 1,
        status: 'QUARANTINED',
        matchesDelivery: true,
      });
      await expect(
        attemptsB.inspectDelivery({
          ...input,
          deliveryFingerprint: 'e'.repeat(64),
        }),
      ).resolves.toMatchObject({
        attemptCount: 1,
        status: 'QUARANTINED',
        matchesDelivery: false,
        existingKey: { deliveryFingerprint: input.deliveryFingerprint },
      });
    },
  );

  ti(
    'limpa somente RETRYING com tenant, source e fingerprint exatos',
    async () => {
      const input = failure('104', 'f');
      await attemptsA.recordFailure(input);

      await expect(
        attemptsB.clearMatchingRetryingAfterInboxSuccess({
          ...input,
          deliveryFingerprint: 'e'.repeat(64),
        }),
      ).rejects.toBeInstanceOf(KafkaInboxDeliveryConflictError);
      await expect(
        prismaA.kafkaInboxAttempt.count({ where: sourceWhere(input) }),
      ).resolves.toBe(1);
      await expect(
        attemptsB.clearMatchingRetryingAfterInboxSuccess(input),
      ).resolves.toEqual({ outcome: 'deleted' });
      await expect(
        attemptsB.clearMatchingRetryingAfterInboxSuccess(input),
      ).resolves.toEqual({ outcome: 'already-absent' });

      const quarantined = failure('105', 'a');
      await attemptsA.recordFailure(quarantined);
      await attemptsA.publishAndMarkQuarantined(quarantined, () =>
        Promise.resolve(),
      );
      await expect(
        attemptsB.clearMatchingRetryingAfterInboxSuccess(quarantined),
      ).rejects.toBeInstanceOf(KafkaInboxAttemptCleanupBlockedError);
      await expect(
        prismaA.kafkaInboxAttempt.count({ where: sourceWhere(quarantined) }),
      ).resolves.toBe(1);
    },
  );

  ti('mantem RETRYING quando a publicacao da quarentena falha', async () => {
    const input = failure('106', 'b');
    await attemptsA.recordFailure(input);
    const publishError = new Error('broker unavailable');

    await expect(
      attemptsA.publishAndMarkQuarantined(input, () =>
        Promise.reject(publishError),
      ),
    ).rejects.toBe(publishError);
    await expect(attemptsB.inspectDelivery(input)).resolves.toMatchObject({
      attemptCount: 1,
      status: 'RETRYING',
      matchesDelivery: true,
    });
  });

  ti(
    'serializa quarantine contra cleanup concorrente da mesma source',
    async () => {
      const input = failure('107', 'c');
      await attemptsA.recordFailure(input);
      let releasePublish: () => void = () => undefined;
      const publishGate = new Promise<void>((resolve) => {
        releasePublish = resolve;
      });
      let signalPublishStarted: () => void = () => undefined;
      const publishStarted = new Promise<void>((resolve) => {
        signalPublishStarted = resolve;
      });
      const publish = jest.fn(() => {
        signalPublishStarted();
        return publishGate;
      });
      const quarantine = attemptsA.publishAndMarkQuarantined(input, publish);
      await publishStarted;
      expect(publish).toHaveBeenCalledTimes(1);

      let cleanupSettled = false;
      const cleanup = attemptsB
        .clearMatchingRetryingAfterInboxSuccess(input)
        .then(
          (value) => {
            cleanupSettled = true;
            return { value, error: null };
          },
          (error: unknown) => {
            cleanupSettled = true;
            return { value: null, error };
          },
        );
      await new Promise((resolve) => setImmediate(resolve));
      expect(cleanupSettled).toBe(false);

      releasePublish();
      await expect(quarantine).resolves.toMatchObject({
        status: 'QUARANTINED',
        published: true,
      });
      expect((await cleanup).error).toBeInstanceOf(
        KafkaInboxAttemptCleanupBlockedError,
      );
      await expect(attemptsA.inspectDelivery(input)).resolves.toMatchObject({
        status: 'QUARANTINED',
        matchesDelivery: true,
      });
    },
  );

  function failure(offset: string, hashCharacter: string): KafkaInboxFailure {
    return {
      tenantId,
      branchId,
      consumer: 'restaurant-os.realtime-v1',
      topic: 'orders.v1',
      partition: 0,
      offset,
      deliveryFingerprint: hashCharacter.repeat(64),
      errorFingerprint: 'f'.repeat(64),
    };
  }
});

function sourceWhere(input: KafkaInboxFailure) {
  return {
    consumer: input.consumer,
    topic: input.topic,
    partition: input.partition,
    offset: BigInt(input.offset),
  };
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
