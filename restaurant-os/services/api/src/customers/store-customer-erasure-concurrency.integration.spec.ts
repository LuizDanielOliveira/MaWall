import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { LoyaltyService } from '../public-store/loyalty/loyalty.service';
import { anonymizeStoreCustomerAccount } from './data-subject.service';

jest.setTimeout(30_000);

function signal<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('customer erasure serializes the loyalty balance and journal', () => {
  let context: TenantContextService;
  let writer: PrismaService;
  let eraser: PrismaService;
  let observer: PrismaService;
  let config: ConfigService;
  const tenants = new Set<string>();

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database required');
    }
    config = {
      get: (key: string, fallback?: unknown) =>
        key === 'DATABASE_URL'
          ? databaseUrl
          : key === 'DATABASE_POOL_SIZE'
            ? 2
            : key === 'NODE_ENV'
              ? 'test'
              : fallback,
      getOrThrow: () => databaseUrl,
    } as ConfigService;
    context = new TenantContextService();
    writer = new PrismaService(config, context);
    eraser = new PrismaService(config, context);
    observer = new PrismaService(config, context);
    await Promise.all([
      writer.onModuleInit(),
      eraser.onModuleInit(),
      observer.onModuleInit(),
    ]);
  });

  afterEach(async () => {
    for (const tenantId of tenants)
      await context.runWithTenant(tenantId, async () => {
        await observer.loyaltyLedgerEntry.deleteMany({ where: { tenantId } });
        await observer.storeOrderReview.deleteMany({ where: { tenantId } });
        await observer.publicOrderTicket.deleteMany({ where: { tenantId } });
        await observer.order.deleteMany({ where: { tenantId } });
        await observer.storeCustomerAccount.deleteMany({ where: { tenantId } });
        await observer.loyaltyProgram.deleteMany({ where: { tenantId } });
        await observer.tenant.deleteMany({ where: { id: tenantId } });
      });
    tenants.clear();
  });

  afterAll(async () => {
    await Promise.all([
      writer.onModuleDestroy(),
      eraser.onModuleDestroy(),
      observer.onModuleDestroy(),
    ]);
  });

  async function fixture() {
    const currentScope = context.current()?.scope;
    if (currentScope?.kind !== 'tenant')
      throw new Error('Tenant fixture scope required');
    const scope = currentScope.tenantId;
    tenants.add(scope);
    await context.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Disposable erasure concurrency fixture',
      },
      () =>
        writer.tenant.create({
          data: { id: scope, name: 'Erasure fixture', slug: randomUUID() },
        }),
    );
    const branch = await writer.branch.create({
      data: { tenantId: scope, name: 'Branch', slug: 'branch' },
    });
    const account = await writer.storeCustomerAccount.create({
      data: {
        tenantId: scope,
        phoneE164: '+5511987654321',
        name: 'Customer',
        pointsBalance: 40,
      },
    });
    await writer.loyaltyProgram.create({
      data: { tenantId: scope, enabled: true, ratingBonusPoints: 20 },
    });
    await writer.loyaltyLedgerEntry.create({
      data: {
        tenantId: scope,
        accountId: account.id,
        kind: 'ADJUST',
        deltaPoints: 40,
        availableAt: new Date(),
      },
    });
    const order = await writer.order.create({
      data: {
        tenantId: scope,
        branchId: branch.id,
        channel: 'TAKEAWAY',
        status: 'DELIVERED',
        createdBy: randomUUID(),
        subtotalCents: 100,
        totalCents: 100,
      },
    });
    const ticket = await writer.publicOrderTicket.create({
      data: {
        tenantId: scope,
        branchId: branch.id,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
        status: 'ACCEPTED',
        channel: 'TAKEAWAY',
        customerName: 'Customer',
        customerPhone: '11987654321',
        paymentIntent: 'CASH_ON_DELIVERY',
        itemsSnapshot: [
          {
            productId: randomUUID(),
            name: 'Item',
            quantity: 1,
            unitPriceCents: 100,
            modifiers: [],
          },
        ],
        subtotalCents: 100,
        totalCents: 100,
        menuEtag: 'test-etag',
        expiresAt: new Date(Date.now() + 60_000),
        sourceIpHash: 'a'.repeat(64),
        reviewedAt: new Date(),
        orderId: order.id,
        storeCustomerAccountId: account.id,
      },
    });
    const review = await writer.storeOrderReview.create({
      data: {
        tenantId: scope,
        branchId: branch.id,
        ticketId: ticket.id,
        accountId: account.id,
        rating: 5,
      },
    });
    return {
      tenantId: scope,
      branchId: branch.id,
      accountId: account.id,
      ticketId: ticket.id,
      reviewId: review.id,
      customerPhone: '11987654321',
    };
  }

  async function waitForBlocked(pid?: number) {
    return context.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason:
          'Inspect only disposable database lock state for the concurrency barrier',
      },
      async () => {
        const until = Date.now() + 5_000;
        while (Date.now() < until) {
          const rows =
            pid === undefined
              ? await observer.$queryRaw<
                  Array<{ blocked: boolean }>
                >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%pg_advisory_xact_lock%') AS "blocked"`
              : await observer.$queryRaw<
                  Array<{ blocked: boolean }>
                >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = ${pid} AND wait_event_type = 'Lock') AS "blocked"`;
          if (rows[0]?.blocked) return;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error('Expected transaction did not wait on a database lock');
      },
    );
  }

  async function expectErased(
    tenantId: string,
    accountId: string,
    expectedDebit: number,
  ) {
    const account = await observer.storeCustomerAccount.findFirstOrThrow({
      where: { tenantId, id: accountId },
    });
    expect(account.erasedAt).not.toBeNull();
    expect(account.pointsBalance).toBe(0);
    expect(account.name).toBeNull();
    expect(account.phoneE164).toMatch(/^#[a-f0-9]{15}$/);
    const ledger = await observer.loyaltyLedgerEntry.findMany({
      where: { tenantId, accountId },
    });
    expect(ledger.reduce((sum, row) => sum + row.deltaPoints, 0)).toBe(0);
    expect(
      ledger
        .filter((row) => row.kind === 'EXPIRE')
        .map((row) => row.deltaPoints),
    ).toEqual([-expectedDebit]);
  }

  it('journals the committed balance even when a row-only writer was already in flight', () =>
    context.runWithTenant(randomUUID(), async () => {
      const world = await fixture();
      const updated = signal<void>();
      const release = signal<void>();
      const eraserPid = signal<number>();
      const credit = writer.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId" = ${world.tenantId} AND "id" = ${world.accountId} FOR UPDATE`;
          await tx.storeCustomerAccount.updateMany({
            where: { tenantId: world.tenantId, id: world.accountId },
            data: { pointsBalance: { increment: 20 } },
          });
          await tx.loyaltyLedgerEntry.create({
            data: {
              tenantId: world.tenantId,
              accountId: world.accountId,
              kind: 'ADJUST',
              deltaPoints: 20,
              availableAt: new Date(),
            },
          });
          updated.resolve();
          await release.promise;
        },
        { timeout: 15_000 },
      );
      await Promise.race([updated.promise, credit]);
      const deletion = eraser.$transaction(
        async (tx) => {
          const [{ pid }] = await context.runWithSystemScope(
            {
              name: 'test-fixture',
              owner: 'TenantIsolationTestHarness',
              reason:
                'Identify the disposable erasure connection for the lock barrier',
            },
            () =>
              tx.$queryRaw<
                Array<{ pid: number }>
              >`SELECT pg_backend_pid() AS "pid"`,
          );
          eraserPid.resolve(pid);
          return anonymizeStoreCustomerAccount(tx, {
            ...world,
            ledgerKind: 'EXPIRE',
            now: new Date(),
          });
        },
        { timeout: 15_000 },
      );
      try {
        await waitForBlocked(
          await Promise.race([eraserPid.promise, deletion.then(() => 0)]),
        );
      } finally {
        release.resolve();
        await Promise.all([credit, deletion]);
      }
      const [, result] = await Promise.all([credit, deletion]);
      expect(result.pointsZeroed).toBe(60);
      await expectErased(world.tenantId, world.accountId, 60);
    }));

  it('two concurrent erasures debit the balance once', () =>
    context.runWithTenant(randomUUID(), async () => {
      const world = await fixture();
      const input = {
        ...world,
        ledgerKind: 'EXPIRE' as const,
        now: new Date(),
      };
      const results = await Promise.all([
        writer.$transaction((tx) => anonymizeStoreCustomerAccount(tx, input)),
        eraser.$transaction((tx) => anonymizeStoreCustomerAccount(tx, input)),
      ]);
      expect(results.filter((result) => !result.skipped)).toHaveLength(1);
      expect(
        results.reduce((sum, result) => sum + result.pointsZeroed, 0),
      ).toBe(40);
      await expectErased(world.tenantId, world.accountId, 40);
    }));

  it('a review credit queued behind erasure cannot resurrect the account balance', () =>
    context.runWithTenant(randomUUID(), async () => {
      const world = await fixture();
      const erased = signal<void>();
      const release = signal<void>();
      const deletion = eraser.$transaction(
        async (tx) => {
          const result = await anonymizeStoreCustomerAccount(tx, {
            ...world,
            ledgerKind: 'EXPIRE',
            now: new Date(),
          });
          erased.resolve();
          await release.promise;
          return result;
        },
        { timeout: 15_000 },
      );
      await Promise.race([erased.promise, deletion.then(() => undefined)]);
      const credit = new LoyaltyService(writer, config).creditReviewBonus(
        world,
      );
      try {
        await waitForBlocked();
      } finally {
        release.resolve();
        await Promise.all([deletion, credit]);
      }
      const [, points] = await Promise.all([deletion, credit]);
      expect(points).toBe(0);
      await expectErased(world.tenantId, world.accountId, 40);
    }));
});
