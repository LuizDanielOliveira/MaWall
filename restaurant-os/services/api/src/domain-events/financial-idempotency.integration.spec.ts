import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { IdempotencyKeyStatus, PaymentMethod, Prisma } from '@prisma/client';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';

jest.setTimeout(20_000);

describe('financial idempotency transaction boundary', () => {
  let prismaHandler: PrismaService;
  let prismaReconciler: PrismaService;
  let prismaControl: PrismaService;
  let lockObserver: Client;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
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
    const observerUrl = new URL(databaseUrl);
    observerUrl.searchParams.delete('schema');
    lockObserver = new Client({ connectionString: observerUrl.toString() });
    prismaHandler = harness.createPrisma(config);
    prismaReconciler = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([
      lockObserver.connect(),
      prismaHandler.onModuleInit(),
      prismaReconciler.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Financial idempotency tenant',
        slug: `financial-idempotency-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      lockObserver.end(),
      prismaHandler.onModuleDestroy(),
      prismaReconciler.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti(
    'makes a concurrent reconciler observe the payment and completed journal',
    async () => {
      const fixture = await seedFinancialCommand(prismaControl, tenantId);
      const acquired = deferred<void>();
      const release = deferred<void>();
      const waiting = deferred<void>();

      const handler = prismaHandler.$transaction(
        async (tx) => {
          const command = await lockExecutableCommand(tx, fixture);
          expect(command).toHaveLength(1);
          acquired.resolve();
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
      await acquired.promise;

      const reconciler = prismaReconciler.$transaction(
        async (tx) => {
          waiting.resolve();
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
      await waiting.promise;

      let waiterError: unknown;
      try {
        await waitForLockWaiter(lockObserver);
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
    },
  );

  ti(
    'prevents a late payment effect after reconciliation closes the command',
    async () => {
      const fixture = await seedFinancialCommand(prismaControl, tenantId);
      const acquired = deferred<void>();
      const release = deferred<void>();
      const waiting = deferred<void>();

      const reconciler = prismaReconciler.$transaction(
        async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "IdempotencyKey"
            WHERE "id" = ${fixture.commandId}
              AND "tenantId" = ${fixture.tenantId}
            FOR UPDATE`,
          );
          acquired.resolve();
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
      await acquired.promise;

      const lateHandler = prismaHandler.$transaction(
        async (tx) => {
          waiting.resolve();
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
      await waiting.promise;

      let waiterError: unknown;
      try {
        await waitForLockWaiter(lockObserver);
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
    },
  );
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

async function seedFinancialCommand(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const orderId = randomUUID();
  const billId = randomUUID();
  const commandId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `financial-branch-${randomUUID()}`,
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

async function waitForLockWaiter(observer: Client) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const result = await observer.query<{ blocked: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM pg_stat_activity AS waiting
        WHERE waiting.datname = current_database()
          AND waiting.pid <> pg_backend_pid()
          AND waiting.wait_event_type = 'Lock'
          AND cardinality(pg_blocking_pids(waiting.pid)) > 0
          AND waiting.query ILIKE '%"IdempotencyKey"%'
      ) AS "blocked"
    `);
    if (result.rows[0]?.blocked) return;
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
