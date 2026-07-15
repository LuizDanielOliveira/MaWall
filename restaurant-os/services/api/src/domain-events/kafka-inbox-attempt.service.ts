import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

const CONSUMER_PATTERN = /^[a-z][a-z0-9._-]{2,127}$/;
const TOPIC_PATTERN = /^[A-Za-z0-9._-]{1,249}$/;
const OFFSET_PATTERN = /^(0|[1-9][0-9]{0,19})$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const TRANSACTION_MAX_WAIT_MS = 5_000;
const TRANSACTION_TIMEOUT_MS = 10_000;
const QUARANTINE_TRANSACTION_TIMEOUT_MS = 120_000;

export type KafkaInboxAttemptStatus = 'RETRYING' | 'QUARANTINED';

export type KafkaInboxAttemptKey = {
  tenantId: string;
  branchId: string | null;
  consumer: string;
  topic: string;
  partition: number;
  offset: string;
  deliveryFingerprint: string;
};

export type KafkaInboxFailure = KafkaInboxAttemptKey & {
  errorFingerprint: string;
};

export type KafkaInboxAttemptState = {
  attemptCount: number;
  status: KafkaInboxAttemptStatus;
};

export type KafkaInboxAttemptInspection = KafkaInboxAttemptState & {
  matchesDelivery: boolean;
  existingKey: KafkaInboxAttemptKey;
};

export type KafkaInboxAttemptCleanupResult = {
  outcome: 'deleted' | 'already-absent';
};

export type KafkaInboxQuarantineResult = KafkaInboxAttemptState & {
  published: boolean;
};

export class InvalidKafkaInboxAttemptError extends Error {
  readonly code = 'KAFKA_INBOX_ATTEMPT_INVALID';

  constructor() {
    super('Kafka Inbox attempt identity is invalid.');
    this.name = 'InvalidKafkaInboxAttemptError';
  }
}

export class KafkaInboxAttemptMissingError extends Error {
  readonly code = 'KAFKA_INBOX_ATTEMPT_MISSING';

  constructor() {
    super('Kafka Inbox attempt could not be quarantined.');
    this.name = 'KafkaInboxAttemptMissingError';
  }
}

export class KafkaInboxDeliveryConflictError extends Error {
  readonly code = 'KAFKA_INBOX_DELIVERY_CONFLICT';

  constructor(
    readonly existing: {
      tenantId: string;
      branchId: string | null;
      deliveryFingerprint: string;
    },
  ) {
    super('Kafka source position was observed with conflicting delivery data.');
    this.name = 'KafkaInboxDeliveryConflictError';
  }
}

export class KafkaInboxAttemptCleanupBlockedError extends Error {
  readonly code = 'KAFKA_INBOX_ATTEMPT_CLEANUP_BLOCKED';

  constructor() {
    super('Kafka Inbox retry cleanup was blocked by durable state.');
    this.name = 'KafkaInboxAttemptCleanupBlockedError';
  }
}

/**
 * Contador tenant-scoped de falhas desconhecidas do handler Inbox. A posicao
 * Kafka e globalmente unica; o fingerprint e imutavel e verificado sob lock
 * transacional, impedindo duas linhas para um offset adulterado.
 */
@Injectable()
export class KafkaInboxAttemptService {
  constructor(private readonly prisma: PrismaService) {}

  async inspectDelivery(
    input: KafkaInboxAttemptKey,
  ): Promise<KafkaInboxAttemptInspection | null> {
    const delivery = normalizeAttemptKey(input);
    const existing = await this.prisma.kafkaInboxAttempt.findUnique({
      where: {
        consumer_topic_partition_offset: sourceIdentity(delivery),
      },
      select: {
        tenantId: true,
        branchId: true,
        deliveryFingerprint: true,
        attemptCount: true,
        status: true,
      },
    });
    if (!existing) return null;

    return {
      attemptCount: existing.attemptCount,
      status: existing.status,
      matchesDelivery:
        existing.tenantId === delivery.tenantId &&
        existing.branchId === delivery.branchId &&
        existing.deliveryFingerprint === delivery.deliveryFingerprint,
      existingKey: {
        tenantId: existing.tenantId,
        branchId: existing.branchId,
        consumer: delivery.consumer,
        topic: delivery.topic,
        partition: delivery.partition,
        offset: delivery.offset.toString(),
        deliveryFingerprint: existing.deliveryFingerprint,
      },
    };
  }

  /** Serializa publish + estado terminal contra retry e cleanup da source. */
  async publishAndMarkQuarantined(
    input: KafkaInboxAttemptKey,
    publish: () => Promise<void>,
    options: { publishIfAlreadyQuarantined?: boolean } = {},
  ): Promise<KafkaInboxQuarantineResult> {
    const delivery = normalizeAttemptKey(input);
    return this.prisma.$transaction(
      async (tx) => {
        const lockIdentity = JSON.stringify([
          delivery.consumer,
          delivery.topic,
          delivery.partition,
          delivery.offset.toString(),
        ]);
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );
        const existing = await tx.kafkaInboxAttempt.findUnique({
          where: {
            consumer_topic_partition_offset: sourceIdentity(delivery),
          },
          select: {
            tenantId: true,
            branchId: true,
            deliveryFingerprint: true,
            attemptCount: true,
            status: true,
          },
        });
        if (!existing) throw new KafkaInboxAttemptMissingError();
        if (
          existing.tenantId !== delivery.tenantId ||
          existing.branchId !== delivery.branchId ||
          existing.deliveryFingerprint !== delivery.deliveryFingerprint
        ) {
          throw new KafkaInboxDeliveryConflictError({
            tenantId: existing.tenantId,
            branchId: existing.branchId,
            deliveryFingerprint: existing.deliveryFingerprint,
          });
        }
        if (existing.status === 'QUARANTINED') {
          const shouldPublish = options.publishIfAlreadyQuarantined === true;
          if (shouldPublish) await publish();
          return {
            attemptCount: existing.attemptCount,
            status: existing.status,
            published: shouldPublish,
          };
        }

        await publish();
        const updated = await tx.kafkaInboxAttempt.updateMany({
          where: { ...delivery, status: 'RETRYING' },
          data: {
            status: 'QUARANTINED',
            quarantinedAt: new Date(),
            lastAttemptAt: new Date(),
          },
        });
        if (updated.count !== 1) {
          throw new KafkaInboxAttemptCleanupBlockedError();
        }
        return {
          attemptCount: existing.attemptCount,
          status: 'QUARANTINED',
          published: true,
        };
      },
      {
        maxWait: TRANSACTION_MAX_WAIT_MS,
        timeout: QUARANTINE_TRANSACTION_TIMEOUT_MS,
      },
    );
  }

  /** Remove apenas o RETRYING exato confirmado pelo Inbox. */
  async clearMatchingRetryingAfterInboxSuccess(
    input: KafkaInboxAttemptKey,
  ): Promise<KafkaInboxAttemptCleanupResult> {
    const delivery = normalizeAttemptKey(input);
    return this.prisma.$transaction(
      async (tx) => {
        const lockIdentity = JSON.stringify([
          delivery.consumer,
          delivery.topic,
          delivery.partition,
          delivery.offset.toString(),
        ]);
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );
        const existing = await tx.kafkaInboxAttempt.findUnique({
          where: {
            consumer_topic_partition_offset: sourceIdentity(delivery),
          },
          select: {
            tenantId: true,
            branchId: true,
            deliveryFingerprint: true,
            status: true,
          },
        });
        if (!existing) return { outcome: 'already-absent' };
        if (
          existing.tenantId !== delivery.tenantId ||
          existing.branchId !== delivery.branchId ||
          existing.deliveryFingerprint !== delivery.deliveryFingerprint
        ) {
          throw new KafkaInboxDeliveryConflictError({
            tenantId: existing.tenantId,
            branchId: existing.branchId,
            deliveryFingerprint: existing.deliveryFingerprint,
          });
        }
        if (existing.status !== 'RETRYING') {
          throw new KafkaInboxAttemptCleanupBlockedError();
        }

        const deleted = await tx.kafkaInboxAttempt.deleteMany({
          where: { ...delivery, status: 'RETRYING' },
        });
        if (deleted.count !== 1) {
          throw new KafkaInboxAttemptCleanupBlockedError();
        }
        return { outcome: 'deleted' };
      },
      {
        maxWait: TRANSACTION_MAX_WAIT_MS,
        timeout: TRANSACTION_TIMEOUT_MS,
      },
    );
  }

  async recordFailure(
    input: KafkaInboxFailure,
  ): Promise<KafkaInboxAttemptState> {
    const delivery = normalizeAttemptKey(input);
    if (!SHA256_PATTERN.test(input.errorFingerprint)) invalid();

    return this.prisma.$transaction(
      async (tx) => {
        const lockIdentity = JSON.stringify([
          delivery.consumer,
          delivery.topic,
          delivery.partition,
          delivery.offset.toString(),
        ]);
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );

        const existing = await tx.kafkaInboxAttempt.findUnique({
          where: {
            consumer_topic_partition_offset: sourceIdentity(delivery),
          },
          select: {
            tenantId: true,
            branchId: true,
            deliveryFingerprint: true,
            attemptCount: true,
            status: true,
          },
        });
        if (existing) {
          if (
            existing.tenantId !== delivery.tenantId ||
            existing.branchId !== delivery.branchId ||
            existing.deliveryFingerprint !== delivery.deliveryFingerprint
          ) {
            throw new KafkaInboxDeliveryConflictError({
              tenantId: existing.tenantId,
              branchId: existing.branchId,
              deliveryFingerprint: existing.deliveryFingerprint,
            });
          }
          if (existing.status === 'QUARANTINED') {
            return {
              attemptCount: existing.attemptCount,
              status: existing.status,
            };
          }
          return tx.kafkaInboxAttempt.update({
            where: {
              consumer_topic_partition_offset: sourceIdentity(delivery),
            },
            data: {
              attemptCount: { increment: 1 },
              lastErrorFingerprint: input.errorFingerprint,
              lastAttemptAt: new Date(),
            },
            select: { attemptCount: true, status: true },
          });
        }

        return tx.kafkaInboxAttempt.create({
          data: {
            ...delivery,
            lastErrorFingerprint: input.errorFingerprint,
            attemptCount: 1,
            status: 'RETRYING',
          },
          select: { attemptCount: true, status: true },
        });
      },
      {
        maxWait: TRANSACTION_MAX_WAIT_MS,
        timeout: TRANSACTION_TIMEOUT_MS,
      },
    );
  }

  async markQuarantined(
    input: KafkaInboxAttemptKey,
  ): Promise<KafkaInboxAttemptState> {
    const delivery = normalizeAttemptKey(input);
    const updated = await this.prisma.kafkaInboxAttempt.updateMany({
      where: {
        ...delivery,
        status: 'RETRYING',
      },
      data: {
        status: 'QUARANTINED',
        quarantinedAt: new Date(),
        lastAttemptAt: new Date(),
      },
    });
    const attempt = await this.prisma.kafkaInboxAttempt.findUnique({
      where: {
        consumer_topic_partition_offset: sourceIdentity(delivery),
      },
      select: {
        tenantId: true,
        branchId: true,
        deliveryFingerprint: true,
        attemptCount: true,
        status: true,
      },
    });
    if (
      (updated.count === 1 || attempt?.status === 'QUARANTINED') &&
      attempt?.tenantId === delivery.tenantId &&
      attempt.branchId === delivery.branchId &&
      attempt.deliveryFingerprint === delivery.deliveryFingerprint
    ) {
      return {
        attemptCount: attempt.attemptCount,
        status: attempt.status,
      };
    }
    throw new KafkaInboxAttemptMissingError();
  }
}

type NormalizedAttemptKey = Omit<KafkaInboxAttemptKey, 'offset'> & {
  offset: bigint;
};

function normalizeAttemptKey(
  input: KafkaInboxAttemptKey,
): NormalizedAttemptKey {
  if (
    !validText(input.tenantId, 191) ||
    (input.branchId !== null && !validText(input.branchId, 191)) ||
    !CONSUMER_PATTERN.test(input.consumer) ||
    !TOPIC_PATTERN.test(input.topic) ||
    !Number.isSafeInteger(input.partition) ||
    input.partition < 0 ||
    !OFFSET_PATTERN.test(input.offset) ||
    !SHA256_PATTERN.test(input.deliveryFingerprint)
  ) {
    invalid();
  }

  const offset = BigInt(input.offset);
  if (offset < 0n || offset > 9_223_372_036_854_775_807n) invalid();
  return {
    tenantId: input.tenantId,
    branchId: input.branchId,
    consumer: input.consumer,
    topic: input.topic,
    partition: input.partition,
    offset,
    deliveryFingerprint: input.deliveryFingerprint,
  };
}

function sourceIdentity(input: NormalizedAttemptKey) {
  return {
    consumer: input.consumer,
    topic: input.topic,
    partition: input.partition,
    offset: input.offset,
  };
}

function validText(value: string, maximumLength: number): boolean {
  return (
    value.length > 0 &&
    value.length <= maximumLength &&
    value.trim() === value &&
    !hasControlCharacter(value)
  );
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127;
  });
}

function invalid(): never {
  throw new InvalidKafkaInboxAttemptError();
}
