import type { Prisma } from '@prisma/client';
import { IdempotencyService } from './idempotency.service';

type Row = Record<string, unknown> & {
  id: string;
  tenantId: string;
  branchId: string | null;
  scope: string;
  key: string;
  status: string;
  requestHash: string | null;
  fingerprintVersion: number | null;
  receiptVersion: number | null;
  response: unknown;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  attemptCount: number;
};

const base = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  actorId: 'actor-1',
  scope: 'order.create',
  key: 'kernel-key-0001',
  request: { items: [{ productId: 'burger', quantity: 1 }] },
};

describe('IdempotencyService transactional kernel', () => {
  it('returns one stable receipt for sequential replay', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const handler = jest.fn().mockResolvedValue({
      orderId: 'order-1',
      createdAt: new Date('2026-08-12T12:00:00.000Z'),
    });

    const first = await service.runTransactional({ ...base, handler });
    const replay = await service.runTransactional({ ...base, handler });

    expect(first).toEqual({
      orderId: 'order-1',
      createdAt: '2026-08-12T12:00:00.000Z',
    });
    expect(replay).toEqual(first);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(database.rows()).toHaveLength(1);
    expect(database.rows()[0]).toMatchObject({
      status: 'COMPLETED',
      attemptCount: 1,
      leaseOwner: null,
      leaseExpiresAt: null,
      fingerprintVersion: 1,
      receiptVersion: 1,
    });
  });

  it('persists a reduced receipt and reconstructs the same bearer on first return and replay', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const handler = jest.fn().mockResolvedValue({
      ticketId: 'ticket-1',
      trackingToken: 'bearer-must-never-be-journaled',
      totalCents: 4_500,
    });
    const codec = {
      receiptVersion: 2,
      serializeResult: (result: {
        ticketId: string;
        trackingToken: string;
        totalCents: number;
      }) => ({ ticketId: result.ticketId, totalCents: result.totalCents }),
      replayResult: (stored: unknown) => {
        const receipt = stored as { ticketId: string; totalCents: number };
        return {
          ticketId: receipt.ticketId,
          trackingToken: `derived:${receipt.ticketId}`,
          totalCents: receipt.totalCents,
        };
      },
    };

    const first = await service.runTransactional({
      ...base,
      ...codec,
      handler,
    });
    const replay = await service.runTransactional({
      ...base,
      ...codec,
      handler,
    });

    expect(first).toEqual(replay);
    expect(first.trackingToken).toBe('derived:ticket-1');
    expect(handler).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(database.rows()[0].response)).not.toContain(
      'bearer-must-never-be-journaled',
    );
    expect(JSON.stringify(database.rows()[0].response)).not.toContain(
      'trackingToken',
    );
  });

  it('wrong receipt version fails closed without handler reexecution', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const handler = jest.fn().mockResolvedValue({ secret: 'not-stored' });
    const codec = {
      receiptVersion: 2,
      serializeResult: () => ({ reference: 'resource-1' }),
      replayResult: () => ({ secret: 'reconstructed' }),
    };

    await service.runTransactional({ ...base, ...codec, handler });
    const response = database.rows()[0].response as Record<string, unknown>;
    database.rows()[0].response = { ...response, version: 1 };

    await expect(
      service.runTransactional({ ...base, ...codec, handler }),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'IDEMPOTENCY_RECEIPT_INVALID' },
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('runs deferred effects only after the first successful commit', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const afterCommit = jest.fn();
    const handler = jest.fn(() => {
      database.prisma.deferAfterCommit(afterCommit);
      return Promise.resolve({ orderId: 'order-1' });
    });

    await service.runTransactional({ ...base, handler });
    await service.runTransactional({ ...base, handler });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(afterCommit).toHaveBeenCalledTimes(1);
  });

  it('drops deferred effects when the transaction rolls back', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const afterCommit = jest.fn();

    await expect(
      service.runTransactional({
        ...base,
        handler: () => {
          database.prisma.deferAfterCommit(afterCommit);
          return Promise.reject(new Error('rollback'));
        },
      }),
    ).rejects.toThrow('rollback');

    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('returns 409 for the same key with a different semantic payload', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    await service.runTransactional({
      ...base,
      handler: () => Promise.resolve({ orderId: 'order-1' }),
    });

    await expect(
      service.runTransactional({
        ...base,
        request: { items: [{ productId: 'pasta', quantity: 1 }] },
        handler: () => Promise.resolve({ orderId: 'order-2' }),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'IDEMPOTENCY_FINGERPRINT_MISMATCH' },
    });
    expect(database.rows()).toHaveLength(1);
  });

  it('partitions scope by branch and never by user', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    await service.runTransactional({
      ...base,
      handler: () => Promise.resolve({ orderId: 'order-1' }),
    });
    await service.runTransactional({
      ...base,
      branchId: 'branch-2',
      actorId: 'actor-2',
      handler: () => Promise.resolve({ orderId: 'order-2' }),
    });

    expect(
      database
        .rows()
        .map((row) => row.scope)
        .sort(),
    ).toEqual(['branch:branch-1:order.create', 'branch:branch-2:order.create']);
    expect(database.rows().some((row) => row.scope.includes('actor'))).toBe(
      false,
    );
  });

  it('persists versioned FAILED after rollback and fences the retry as attempt 2', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const error = new Error('effect transaction rolled back');

    await expect(
      service.runTransactional({
        ...base,
        handler: () => Promise.reject(error),
      }),
    ).rejects.toBe(error);
    expect(database.rows()[0]).toMatchObject({
      status: 'FAILED',
      attemptCount: 1,
      lastFailureCode: 'COMMAND_FAILED',
      leaseOwner: null,
    });

    const retry = await service.runTransactional({
      ...base,
      handler: ({ attempt }) =>
        Promise.resolve({ orderId: 'order-1', attempt }),
    });
    expect(retry).toEqual({ orderId: 'order-1', attempt: 2 });
    expect(database.rows()[0]).toMatchObject({
      status: 'COMPLETED',
      attemptCount: 2,
    });
  });

  it('returns pending without executing while an exact active lease exists', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    await expect(
      service.runTransactional({
        ...base,
        waitTimeoutMs: 0,
        handler: () => Promise.resolve({ orderId: 'order-1' }),
      }),
    ).resolves.toEqual({ orderId: 'order-1' });
    const completed = database.rows()[0];
    if (!completed) throw new Error('missing completed row');
    completed.status = 'IN_PROGRESS';
    completed.response = null;
    completed.leaseOwner = 'other-replica';
    completed.leaseExpiresAt = new Date(Date.now() + 60_000);

    const handler = jest.fn();
    await expect(
      service.runTransactional({ ...base, waitTimeoutMs: 0, handler }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'IDEMPOTENCY_COMMAND_PENDING' },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('applies execute-only policy before journaling and never blocks a completed replay', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    let allowed = false;
    const executePrecondition = jest.fn(() => {
      if (!allowed) throw new Error('CAPABILITY_OFF');
    });
    const handler = jest.fn().mockResolvedValue({ chargeId: 'charge-1' });
    const options = { ...base, executePrecondition, handler };

    await expect(service.runTransactional(options)).rejects.toThrow(
      'CAPABILITY_OFF',
    );
    expect(database.rows()).toHaveLength(0);
    expect(handler).not.toHaveBeenCalled();

    allowed = true;
    const first = await service.runTransactional(options);
    expect(first).toEqual({ chargeId: 'charge-1' });
    expect(database.rows()).toHaveLength(1);

    allowed = false;
    const replay = await service.runTransactional(options);
    expect(replay).toEqual(first);
    expect(executePrecondition).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

function fakeDatabase() {
  let committedRows: Row[] = [];
  let queue = Promise.resolve();
  let deferredContext: Array<() => void | Promise<void>> | null = null;

  const prisma = {
    $transaction: jest.fn(
      <T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) => {
        const execute = async () => {
          const workingRows = structuredClone(committedRows);
          const tx = transactionClient(workingRows);
          const result = await operation(tx as never);
          committedRows = workingRows;
          return result;
        };
        const pending = queue.then(execute, execute);
        queue = pending.then(
          () => undefined,
          () => undefined,
        );
        return pending;
      },
    ),
    runWithTransaction: jest.fn(
      async <T>(
        _tx: Prisma.TransactionClient,
        operation: () => Promise<T>,
        afterCommit: Array<() => void | Promise<void>> = [],
      ) => {
        const previous = deferredContext;
        deferredContext = afterCommit;
        try {
          return await operation();
        } finally {
          deferredContext = previous;
        }
      },
    ),
    deferAfterCommit: jest.fn((operation: () => void | Promise<void>) => {
      if (!deferredContext) throw new Error('missing transaction context');
      deferredContext.push(operation);
    }),
  };

  return { prisma, rows: () => committedRows };
}

function transactionClient(rows: Row[]) {
  return {
    $queryRaw: jest.fn().mockResolvedValue([{ acquired: true }]),
    idempotencyKey: {
      findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(rows.find((row) => matches(row, where))),
      ),
      create: jest.fn(({ data }: { data: Row }) => {
        const row = structuredClone(data);
        rows.push(row);
        return Promise.resolve(row);
      }),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const targets = rows.filter((row) => matches(row, where));
          for (const row of targets) applyData(row, data);
          return Promise.resolve({ count: targets.length });
        },
      ),
    },
  };
}

function matches(row: Row, where: Record<string, unknown>) {
  return Object.entries(where).every(([field, expected]) => {
    if (
      expected &&
      typeof expected === 'object' &&
      'in' in expected &&
      Array.isArray(expected.in)
    ) {
      return expected.in.includes(row[field]);
    }
    return row[field] === expected;
  });
}

function applyData(row: Row, data: Record<string, unknown>) {
  for (const [field, value] of Object.entries(data)) {
    if (
      value &&
      typeof value === 'object' &&
      'increment' in value &&
      typeof value.increment === 'number'
    ) {
      row[field] = Number(row[field] ?? 0) + value.increment;
    } else {
      row[field] = structuredClone(value);
    }
  }
}
