import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import { OutboxService, outboxErrorDescriptor } from './outbox.service';

const EVENT = {
  id: 'event-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  aggregateType: 'Order',
  aggregateId: 'order-1',
  eventType: 'order.sent',
  eventVersion: 1,
  topic: 'orders.v1',
  partitionKey: 'tenant-1:branch-1:Order:order-1',
  payload: { orderId: 'order-1' },
  metadata: {},
  status: 'PROCESSING',
  attempts: 1,
  lastError: null,
  availableAt: new Date('2026-07-13T12:00:00.000Z'),
  lockedAt: new Date('2026-07-13T12:00:00.000Z'),
  lockedBy: 'relay-test',
  publishedAt: null,
  createdAt: new Date('2026-07-13T12:00:00.000Z'),
  updatedAt: new Date('2026-07-13T12:00:00.000Z'),
};

type UpdateManyInput = {
  where: { id: string; status: string; lockedBy: string };
  data: { lastError?: string | null; [key: string]: unknown };
};

function config(
  overrides: Record<string, string | number> = {},
): ConfigService {
  const values: Record<string, string | number> = {
    OUTBOX_LOCK_TIMEOUT_MS: 120_000,
    OUTBOX_LOCK_HEARTBEAT_MS: 20_000,
    OUTBOX_PUBLISH_MAX_WAIT_MS: 300_000,
    OUTBOX_MAX_ATTEMPTS: 10,
    OUTBOX_RETRY_BASE_MS: 1_000,
    OUTBOX_RETRY_MAX_MS: 60_000,
    ...overrides,
  };
  return {
    get: jest.fn(
      (key: string, fallback?: string | number) => values[key] ?? fallback,
    ),
  } as unknown as ConfigService;
}

function fixture(
  options: {
    configValues?: Record<string, string | number>;
    publishError?: Error;
    publishPending?: boolean;
    updateCount?: number;
  } = {},
) {
  const capture: {
    heartbeatSql?: string;
    querySql: string;
    update?: UpdateManyInput;
  } = {
    querySql: '',
  };
  let queryCount = 0;
  const queryRaw = jest.fn((query: { sql: string }) => {
    capture.querySql = query.sql;
    queryCount += 1;
    return Promise.resolve(queryCount === 1 ? [{ ...EVENT }] : []);
  });
  const updateMany = jest.fn((input: UpdateManyInput) => {
    capture.update = input;
    return Promise.resolve({ count: options.updateCount ?? 1 });
  });
  const transaction = jest.fn((operation: (tx: unknown) => unknown) =>
    operation({ $queryRaw: queryRaw }),
  );
  const executeRaw = jest.fn((query: { sql: string }) => {
    capture.heartbeatSql = query.sql;
    return Promise.resolve(options.updateCount ?? 1);
  });
  const publish = options.publishPending
    ? jest.fn(() => new Promise<void>(() => undefined))
    : options.publishError
      ? jest.fn().mockRejectedValue(options.publishError)
      : jest.fn().mockResolvedValue(undefined);
  const prisma = {
    $transaction: transaction,
    $executeRaw: executeRaw,
    outboxEvent: { updateMany },
  } as unknown as PrismaService;
  const service = new OutboxService(prisma, config(options.configValues), {
    publish,
  });
  return { capture, executeRaw, service, publish, updateMany };
}

type LeaseHeartbeatTestAccess = {
  startLeaseHeartbeat(id: string): { stop(): Promise<boolean> };
};

describe('OutboxService recovery and fencing', () => {
  it('claims stale PROCESSING rows and concludes only through ownership CAS', async () => {
    const { capture, service } = fixture();

    await expect(service.flushPending()).resolves.toEqual({
      claimed: 1,
      published: 1,
      failed: 0,
      ownershipLost: 0,
    });

    expect(capture.querySql).toContain('"status" = \'PROCESSING\'');
    expect(capture.querySql).toContain('FOR UPDATE SKIP LOCKED');
    expect(capture.querySql).toContain('CURRENT_TIMESTAMP');
    expect(capture.querySql).toContain('predecessor."partitionKey"');
    expect(capture.querySql).toContain('predecessor."status" <> \'PUBLISHED\'');
    expect(capture.update?.where).toMatchObject({
      id: EVENT.id,
      status: 'PROCESSING',
    });
    expect(capture.update?.where.lockedBy).toMatch(/^relay-/);
  });

  it('does not let an expired owner overwrite the new lease', async () => {
    const { service } = fixture({ updateCount: 0 });

    await expect(service.flushPending()).resolves.toEqual({
      claimed: 1,
      published: 0,
      failed: 0,
      ownershipLost: 1,
    });
  });

  it('renews a live publish lease and detects ownership loss through CAS', async () => {
    jest.useFakeTimers();
    try {
      const active = fixture();
      const activeLease = (
        active.service as unknown as LeaseHeartbeatTestAccess
      ).startLeaseHeartbeat(EVENT.id);

      await jest.advanceTimersByTimeAsync(20_000);

      expect(active.executeRaw).toHaveBeenCalledTimes(1);
      expect(active.capture.heartbeatSql).toContain('CURRENT_TIMESTAMP');
      await expect(activeLease.stop()).resolves.toBe(true);

      const stale = fixture({ updateCount: 0 });
      const staleLease = (
        stale.service as unknown as LeaseHeartbeatTestAccess
      ).startLeaseHeartbeat(EVENT.id);

      await jest.advanceTimersByTimeAsync(20_000);

      await expect(staleLease.stop()).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('abandona publish pendente no limite absoluto sem renovar a lease para sempre', async () => {
    jest.useFakeTimers();
    try {
      const { capture, service, updateMany } = fixture({
        configValues: {
          OUTBOX_MAX_ATTEMPTS: 1,
          OUTBOX_PUBLISH_MAX_WAIT_MS: 100,
        },
        publishPending: true,
      });

      const flush = service.flushPending(1);
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(100);

      await expect(flush).resolves.toEqual({
        claimed: 1,
        published: 0,
        failed: 1,
        ownershipLost: 0,
      });
      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(capture.update?.data).toMatchObject({
        status: 'DEAD_LETTER',
        lockedAt: null,
        lockedBy: null,
      });
      expect(capture.update?.data.lastError).toMatch(
        /^class=OutboxPublishDeadlineExceeded fingerprint=[a-f0-9]{16}$/,
      );
      expect(jest.getTimerCount()).toBe(0);
      await expect(service.flushPending(1)).rejects.toThrow(
        'OutboxPublisherQuarantined',
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('persists only a safe error class and fingerprint', async () => {
    const { capture, service } = fixture({
      publishError: new Error('broker failed token=super-secret'),
    });

    await expect(service.flushPending()).resolves.toEqual({
      claimed: 1,
      published: 0,
      failed: 1,
      ownershipLost: 0,
    });
    const lastError = capture.update?.data.lastError;
    expect(typeof lastError).toBe('string');
    expect(lastError).toMatch(/^class=Error fingerprint=[a-f0-9]{16}$/);
    expect(lastError).not.toContain('super-secret');
  });

  it('produces a stable descriptor without exposing the original message', () => {
    const first = outboxErrorDescriptor(new TypeError('email=a@b.com'));
    const second = outboxErrorDescriptor(new TypeError('email=a@b.com'));
    expect(first).toBe(second);
    expect(first).not.toContain('a@b.com');
  });
});
