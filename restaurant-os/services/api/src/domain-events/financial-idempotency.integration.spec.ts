import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { IdempotencyKeyStatus, PaymentMethod, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

jest.setTimeout(20_000);

describe('financial idempotency transaction boundary', () => {
  let prismaHandler: PrismaService;
  let prismaReconciler: PrismaService;
  let prismaControl: PrismaService;
  const tenantIds = new Set<string>();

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
    prismaHandler = new PrismaService(config);
    prismaReconciler = new PrismaService(config);
    prismaControl = new PrismaService(config);
    await Promise.all([
      prismaHandler.onModuleInit(),
      prismaReconciler.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    const tenantId = { in: [...tenantIds] };
    await prismaControl.externalPaymentRecord.deleteMany({
      where: { tenantId },
    });
    await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
    await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([
      prismaHandler.onModuleDestroy(),
      prismaReconciler.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  it('makes a concurrent reconciler observe the payment and completed journal', async () => {
    const fixture = await seedFinancialCommand(prismaControl);
    tenantIds.add(fixture.tenantId);
    const acquired = deferred<number>();
    const release = deferred<void>();
    const waiting = deferred<number>();

    const handler = prismaHandler.$transaction(
      async (tx) => {
        const holderPid = await backendPid(tx);
        const command = await lockExecutableCommand(tx, fixture);
        expect(command).toHaveLength(1);
        acquired.resolve(holderPid);
        await release.promise;
        await tx.externalPaymentRecord.create({
          data: {
            tenantId: fixture.tenantId,
            branchId: fixture.branchId,
            billId: fixture.billId,
            idempotencyKeyId: fixture.commandId,
            method: PaymentMethod.PIX_EXTERNAL,
            amountCents: 2_000,
            tenderedCents: 2_000,
            createdBy: 'integration-actor',
          },
        });
        await tx.idempotencyKey.update({
          where: { id: fixture.commandId },
          data: {
            status: IdempotencyKeyStatus.COMPLETED,
            response: { billId: fixture.billId },
          },
        });
      },
      { timeout: 10_000 },
    );
    const holderPid = await acquired.promise;

    const reconciler = prismaReconciler.$transaction(
      async (tx) => {
        waiting.resolve(await backendPid(tx));
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "IdempotencyKey"
            WHERE "id" = ${fixture.commandId}
              AND "tenantId" = ${fixture.tenantId}
            FOR UPDATE`,
        );
        const [command, payment] = await Promise.all([
          tx.idempotencyKey.findUniqueOrThrow({
            where: { id: fixture.commandId },
            select: { status: true, response: true },
          }),
          tx.externalPaymentRecord.findFirst({
            where: { idempotencyKeyId: fixture.commandId },
            select: { billId: true },
          }),
        ]);
        return { command, payment };
      },
      { timeout: 10_000 },
    );
    const waitingPid = await waiting.promise;

    let waiterError: unknown;
    try {
      await waitForLockWaiter(prismaControl, waitingPid, holderPid);
    } catch (error) {
      waiterError = error;
    } finally {
      release.resolve();
      await handler;
    }
    const observed = await reconciler;
    if (waiterError) {
      throw waiterError instanceof Error
        ? waiterError
        : new Error('Failed to observe the reconciler lock waiter');
    }
    expect(observed).toEqual({
      command: {
        status: IdempotencyKeyStatus.COMPLETED,
        response: { billId: fixture.billId },
      },
      payment: { billId: fixture.billId },
    });
  });

  it('prevents a late payment effect after reconciliation closes the command', async () => {
    const fixture = await seedFinancialCommand(prismaControl);
    tenantIds.add(fixture.tenantId);
    const acquired = deferred<number>();
    const release = deferred<void>();
    const waiting = deferred<number>();

    const reconciler = prismaReconciler.$transaction(
      async (tx) => {
        const holderPid = await backendPid(tx);
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "IdempotencyKey"
            WHERE "id" = ${fixture.commandId}
              AND "tenantId" = ${fixture.tenantId}
            FOR UPDATE`,
        );
        acquired.resolve(holderPid);
        await release.promise;
        await tx.idempotencyKey.update({
          where: { id: fixture.commandId },
          data: {
            status: IdempotencyKeyStatus.COMPLETED,
            response: {
              _idempotencyOutcome: 'RECONCILED_NO_REEXECUTE',
            },
          },
        });
      },
      { timeout: 10_000 },
    );
    const holderPid = await acquired.promise;

    const lateHandler = prismaHandler.$transaction(
      async (tx) => {
        waiting.resolve(await backendPid(tx));
        const command = await lockExecutableCommand(tx, fixture);
        if (command.length !== 1) return false;
        await tx.externalPaymentRecord.create({
          data: {
            tenantId: fixture.tenantId,
            branchId: fixture.branchId,
            billId: fixture.billId,
            idempotencyKeyId: fixture.commandId,
            method: PaymentMethod.PIX_EXTERNAL,
            amountCents: 2_000,
            tenderedCents: 2_000,
            createdBy: 'integration-actor',
          },
        });
        return true;
      },
      { timeout: 10_000 },
    );
    const waitingPid = await waiting.promise;

    let waiterError: unknown;
    try {
      await waitForLockWaiter(prismaControl, waitingPid, holderPid);
    } catch (error) {
      waiterError = error;
    } finally {
      release.resolve();
      await reconciler;
    }
    const effectCreated = await lateHandler;
    if (waiterError) {
      throw waiterError instanceof Error
        ? waiterError
        : new Error('Failed to observe the payment lock waiter');
    }
    expect(effectCreated).toBe(false);
    await expect(
      prismaControl.externalPaymentRecord.count({
        where: { idempotencyKeyId: fixture.commandId },
      }),
    ).resolves.toBe(0);
  });
});

function lockExecutableCommand(
  tx: Prisma.TransactionClient,
  fixture: FinancialFixture,
) {
  return tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT "id" FROM "IdempotencyKey"
      WHERE "id" = ${fixture.commandId}
        AND "tenantId" = ${fixture.tenantId}
        AND "branchId" = ${fixture.branchId}
        AND "scope" = 'bill.register-payment'
        AND "status" = 'IN_PROGRESS'
      FOR UPDATE`,
  );
}

async function seedFinancialCommand(prisma: PrismaService) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const orderId = randomUUID();
  const billId = randomUUID();
  const commandId = randomUUID();
  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: 'Financial idempotency tenant',
      slug: `financial-idempotency-${randomUUID()}`,
      branches: {
        create: {
          id: branchId,
          name: 'Principal',
          slug: `financial-branch-${randomUUID()}`,
        },
      },
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `FIN-IDEMP-${randomUUID()}`,
      channel: 'COUNTER',
      createdBy: 'integration-actor',
      subtotalCents: 2_000,
      totalCents: 2_000,
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      orderId,
      channel: 'COUNTER',
      status: 'PAYMENT_REQUESTED',
      totalCents: 2_000,
    },
  });
  await prisma.idempotencyKey.create({
    data: {
      id: commandId,
      tenantId,
      branchId,
      scope: 'bill.register-payment',
      key: `integration-${randomUUID()}`,
      requestHash: 'a'.repeat(64),
      expiresAt: new Date('9999-12-31T23:59:59.999Z'),
      leaseExpiresAt: new Date(Date.now() + 15 * 60_000),
      resourceType: 'Bill',
      resourceId: billId,
    },
  });
  return { tenantId, branchId, orderId, billId, commandId };
}

type FinancialFixture = Awaited<ReturnType<typeof seedFinancialCommand>>;

async function backendPid(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<Array<{ pid: number }>>`
    SELECT pg_backend_pid()::int AS "pid"
  `;
  if (!row) throw new Error('Expected a PostgreSQL backend PID');
  return row.pid;
}

async function waitForLockWaiter(
  prisma: PrismaService,
  waitingPid: number,
  holderPid: number,
) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [row] = await prisma.$queryRaw<Array<{ blockedByHolder: boolean }>>`
      SELECT ${holderPid} = ANY(pg_blocking_pids(${waitingPid}))
        AS "blockedByHolder"
    `;
    if (row?.blockedByHolder) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    'Expected the transaction to wait on the idempotency row lock holder',
  );
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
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
