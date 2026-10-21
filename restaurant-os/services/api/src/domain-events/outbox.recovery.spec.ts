import { Logger } from '@nestjs/common';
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
    OUTBOX_QUARANTINE_HEARTBEAT_MS: 20_000,
    OUTBOX_QUARANTINE_TTL_MS: 120_000,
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
    activeQuarantine?: boolean;
    executeRawPending?: boolean;
  } = {},
) {
  const capture: {
    heartbeatSql?: string;
    querySql: string;
    update?: UpdateManyInput;
  } = {
    querySql: '',
  };
  let claimCount = 0;
  const queryRaw = jest.fn((query: { sql: string }) => {
    if (/set_config\(\s*'statement_timeout'/.test(query.sql)) {
      return Promise.resolve([{ statementTimeout: '5s' }]);
    }
    if (query.sql.includes('SELECT EXISTS')) {
      return Promise.resolve([{ active: options.activeQuarantine ?? false }]);
    }
    if (query.sql.includes('WITH candidates AS')) {
      capture.querySql = query.sql;
      claimCount += 1;
      return Promise.resolve(claimCount === 1 ? [{ ...EVENT }] : []);
    }
    return Promise.resolve([]);
  });
  const updateMany = jest.fn((input: UpdateManyInput) => {
    capture.update = input;
    return Promise.resolve({ count: options.updateCount ?? 1 });
  });
  const executeRaw = jest.fn((query: { sql: string }) => {
    capture.heartbeatSql = query.sql;
    if (options.executeRawPending) {
      return new Promise<number>(() => undefined);
    }
    return Promise.resolve(options.updateCount ?? 1);
  });
  const transactionClient = {
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
    outboxEvent: { updateMany },
  };
  const transaction = jest.fn((operation: (tx: unknown) => unknown) =>
    operation(transactionClient),
  );
  const publish = options.publishPending
    ? jest.fn(() => new Promise<void>(() => undefined))
    : options.publishError
      ? jest.fn().mockRejectedValue(options.publishError)
      : jest.fn().mockResolvedValue(undefined);
  const prisma = {
    $transaction: transaction,
    outboxEvent: { updateMany },
  } as unknown as PrismaService;
  const service = new OutboxService(prisma, config(options.configValues), {
    publish,
  });
  return {
    capture,
    executeRaw,
    service,
    publish,
    transaction,
    updateMany,
  };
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
    expect(capture.querySql).toContain('"OutboxPublisherQuarantine"');
    expect(capture.querySql).toContain('predecessor."partitionKey"');
    expect(capture.querySql).toContain(
      "predecessor.\"status\" NOT IN ('PUBLISHED', 'SUPERSEDED_NOTIFICATION')",
    );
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
      const { capture, executeRaw, service, transaction, updateMany } = fixture(
        {
          configValues: {
            OUTBOX_MAX_ATTEMPTS: 1,
            OUTBOX_PUBLISH_MAX_WAIT_MS: 100,
          },
          publishPending: true,
        },
      );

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
      expect(capture.heartbeatSql).toContain(
        'INSERT INTO "OutboxPublisherQuarantine"',
      );
      expect(capture.heartbeatSql).toContain('ON CONFLICT ("workerId")');
      expect(transaction).toHaveBeenCalledTimes(3);
      expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        updateMany.mock.invocationCallOrder[0],
      );
      expect(jest.getTimerCount()).toBe(1);
      await expect(service.flushPending(1)).resolves.toEqual({
        claimed: 0,
        published: 0,
        failed: 0,
        ownershipLost: 0,
        paused: 'publisher_quarantined',
      });
      await service.onModuleDestroy();
      expect(jest.getTimerCount()).toBe(0);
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

  it('pausa outra replica quando a quarentena distribuida esta ativa', async () => {
    const { publish, service, transaction } = fixture({
      activeQuarantine: true,
    });

    await expect(service.flushPending()).resolves.toEqual({
      claimed: 0,
      published: 0,
      failed: 0,
      ownershipLost: 0,
      paused: 'publisher_quarantined',
    });
    // A leitura da quarentena também é limitada por statement_timeout e,
    // portanto, usa uma única transação curta antes de pausar o ciclo.
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it('limita heartbeat SQL pendente antes de stop e shutdown', async () => {
    jest.useFakeTimers();
    const logger = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    try {
      const { service } = fixture({
        executeRawPending: true,
        configValues: {
          OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS: 1_000,
          OUTBOX_LOCK_HEARTBEAT_MS: 100,
        },
      });
      const access = service as unknown as LeaseHeartbeatTestAccess & {
        persistPublisherQuarantineSafely(): Promise<void>;
      };

      const lease = access.startLeaseHeartbeat(EVENT.id);
      await jest.advanceTimersByTimeAsync(100);
      const stopped = lease.stop();
      await jest.advanceTimersByTimeAsync(4_000);
      await expect(stopped).resolves.toBe(true);

      const quarantine = access.persistPublisherQuarantineSafely();
      const shutdown = service.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(4_000);
      await expect(quarantine).resolves.toBeUndefined();
      await expect(shutdown).resolves.toBeUndefined();
      expect(logger).toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
      jest.useRealTimers();
    }
  });

  it('produces a stable descriptor without exposing the original message', () => {
    const first = outboxErrorDescriptor(new TypeError('email=a@b.com'));
    const second = outboxErrorDescriptor(new TypeError('email=a@b.com'));
    expect(first).toBe(second);
    expect(first).not.toContain('a@b.com');
  });
});
