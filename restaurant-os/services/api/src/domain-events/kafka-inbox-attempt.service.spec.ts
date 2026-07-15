import type { PrismaService } from '../database/prisma.service';
import {
  InvalidKafkaInboxAttemptError,
  KafkaInboxAttemptService,
  KafkaInboxDeliveryConflictError,
  type KafkaInboxAttemptKey,
} from './kafka-inbox-attempt.service';

const key: KafkaInboxAttemptKey = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  consumer: 'restaurant-os.realtime-v1',
  topic: 'orders.v1',
  partition: 2,
  offset: '41',
  deliveryFingerprint: 'a'.repeat(64),
};

function fixture(existing: Record<string, unknown> | null = null) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    kafkaInboxAttempt: {
      findUnique: jest.fn().mockResolvedValue(existing),
      create: jest
        .fn()
        .mockResolvedValue({ attemptCount: 1, status: 'RETRYING' }),
      update: jest
        .fn()
        .mockResolvedValue({ attemptCount: 2, status: 'RETRYING' }),
    },
  };
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findUnique = jest.fn().mockResolvedValue({
    tenantId: key.tenantId,
    branchId: key.branchId,
    deliveryFingerprint: key.deliveryFingerprint,
    attemptCount: 3,
    status: 'QUARANTINED',
  });
  const prisma = {
    $transaction: jest.fn(
      (operation: (client: typeof tx) => Promise<unknown>) => operation(tx),
    ),
    kafkaInboxAttempt: { updateMany, findUnique },
  } as unknown as PrismaService;
  return {
    service: new KafkaInboxAttemptService(prisma),
    tx,
    updateMany,
    findUnique,
  };
}

describe('KafkaInboxAttemptService', () => {
  it('cria contador tenant-scoped sob lock e unique da posicao Kafka', async () => {
    const { service, tx } = fixture();
    await expect(
      service.recordFailure({ ...key, errorFingerprint: 'b'.repeat(64) }),
    ).resolves.toEqual({ attemptCount: 1, status: 'RETRYING' });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.kafkaInboxAttempt.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          consumer_topic_partition_offset: {
            consumer: key.consumer,
            topic: key.topic,
            partition: key.partition,
            offset: 41n,
          },
        },
      }),
    );
    const createCall = tx.kafkaInboxAttempt.create.mock.calls[0] as unknown as [
      {
        data: {
          tenantId: string;
          branchId: string | null;
          deliveryFingerprint: string;
          lastErrorFingerprint: string;
        };
      },
    ];
    expect(createCall[0].data).toMatchObject({
      tenantId: key.tenantId,
      branchId: key.branchId,
      deliveryFingerprint: key.deliveryFingerprint,
      lastErrorFingerprint: 'b'.repeat(64),
    });
    expect(createCall[0].data).not.toHaveProperty('errorFingerprint');
  });

  it('incrementa o mesmo fingerprint e preserva QUARANTINED sem novo incremento', async () => {
    const retrying = fixture({
      tenantId: key.tenantId,
      branchId: key.branchId,
      deliveryFingerprint: key.deliveryFingerprint,
      attemptCount: 1,
      status: 'RETRYING',
    });
    await expect(
      retrying.service.recordFailure({
        ...key,
        errorFingerprint: 'b'.repeat(64),
      }),
    ).resolves.toEqual({ attemptCount: 2, status: 'RETRYING' });
    expect(retrying.tx.kafkaInboxAttempt.update).toHaveBeenCalledTimes(1);

    const quarantined = fixture({
      tenantId: key.tenantId,
      branchId: key.branchId,
      deliveryFingerprint: key.deliveryFingerprint,
      attemptCount: 3,
      status: 'QUARANTINED',
    });
    await expect(
      quarantined.service.recordFailure({
        ...key,
        errorFingerprint: 'c'.repeat(64),
      }),
    ).resolves.toEqual({ attemptCount: 3, status: 'QUARANTINED' });
    expect(quarantined.tx.kafkaInboxAttempt.update).not.toHaveBeenCalled();
  });

  it('falha fechado se a mesma posicao reaparecer com tenant ou fingerprint diferente', async () => {
    const { service, tx } = fixture({
      tenantId: key.tenantId,
      branchId: key.branchId,
      deliveryFingerprint: 'c'.repeat(64),
      attemptCount: 1,
      status: 'RETRYING',
    });

    await expect(
      service.recordFailure({ ...key, errorFingerprint: 'b'.repeat(64) }),
    ).rejects.toBeInstanceOf(KafkaInboxDeliveryConflictError);
    expect(tx.kafkaInboxAttempt.create).not.toHaveBeenCalled();
    expect(tx.kafkaInboxAttempt.update).not.toHaveBeenCalled();
  });

  it('marca quarentena de forma idempotente e vinculada ao fingerprint', async () => {
    const { service, updateMany, findUnique } = fixture();

    await expect(service.markQuarantined(key)).resolves.toEqual({
      attemptCount: 3,
      status: 'QUARANTINED',
    });
    const updateCall = updateMany.mock.calls[0] as unknown as [
      {
        where: {
          status: string;
          offset: bigint;
          deliveryFingerprint: string;
        };
        data: { status: string };
      },
    ];
    expect(updateCall[0].where).toMatchObject({
      status: 'RETRYING',
      offset: 41n,
      deliveryFingerprint: key.deliveryFingerprint,
    });
    expect(updateCall[0].data.status).toBe('QUARANTINED');

    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.markQuarantined(key)).resolves.toEqual({
      attemptCount: 3,
      status: 'QUARANTINED',
    });
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('falha antes do banco para offset ou fingerprint invalido', async () => {
    const { service, tx } = fixture();

    await expect(
      service.recordFailure({
        ...key,
        offset: '-1',
        errorFingerprint: 'not-a-hash',
      }),
    ).rejects.toBeInstanceOf(InvalidKafkaInboxAttemptError);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});
