import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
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

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const schema = process.env.TEST_DATABASE_SCHEMA;
    if (!databaseUrl || !schema || !/^mawall_test_[a-z0-9_]+$/i.test(schema)) {
      throw new Error('Disposable test database context is required');
    }

    const config = configService(databaseUrl);
    prismaA = new PrismaService(config);
    prismaB = new PrismaService(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
    attemptsA = new KafkaInboxAttemptService(prismaA);
    attemptsB = new KafkaInboxAttemptService(prismaB);
    tenantId = randomUUID();
    branchId = randomUUID();
    await prismaA.tenant.create({
      data: {
        id: tenantId,
        name: 'Kafka attempt tenant',
        slug: `kafka-attempt-${randomUUID()}`,
        branches: {
          create: {
            id: branchId,
            name: 'Kafka attempt branch',
            slug: `kafka-attempt-${randomUUID()}`,
          },
        },
      },
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  it('serializa duas replicas e incrementa uma unica posicao', async () => {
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

  it('recusa fingerprint divergente na mesma posicao sem segunda linha', async () => {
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
  });

  it('torna QUARANTINED idempotente e nao incrementa em retry de commit', async () => {
    const input = failure('103', 'd');
    await attemptsA.recordFailure(input);

    await expect(attemptsA.markQuarantined(input)).resolves.toEqual({
      attemptCount: 1,
      status: 'QUARANTINED',
    });
    await expect(attemptsB.markQuarantined(input)).resolves.toEqual({
      attemptCount: 1,
      status: 'QUARANTINED',
    });
    await expect(attemptsB.recordFailure(input)).resolves.toEqual({
      attemptCount: 1,
      status: 'QUARANTINED',
    });
  });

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
