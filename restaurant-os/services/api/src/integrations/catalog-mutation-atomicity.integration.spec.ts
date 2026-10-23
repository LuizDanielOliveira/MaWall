import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { defer, lastValueFrom } from 'rxjs';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { HttpIdempotencyInterceptor } from '../domain-events/http-idempotency.interceptor';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { ModifierGroupsController } from '../modifier-groups/modifier-groups.controller';
import { ModifierGroupsService } from '../modifier-groups/modifier-groups.service';
import { ProductsService } from '../products/products.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { ChannelAvailabilityService } from './channel-availability.service';

jest.setTimeout(30_000);

describe('catalog mutations and outbox atomicity in PostgreSQL', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  const config = new ConfigService({
    NODE_ENV: 'test',
    INTEGRATION_WRITES_ENABLED: 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
  });
  beforeAll(async () => {
    const url = process.env.DATABASE_URL;
    const name = process.env.TEST_DATABASE_NAME;
    if (
      !url ||
      !name ||
      !/^mawall_test_[a-z0-9_]+$/i.test(name) ||
      decodeURIComponent(new URL(url).pathname.slice(1)) !== name
    )
      throw new Error('Disposable test database required');
    prisma = fixture.createPrisma(
      new ConfigService({
        DATABASE_URL: url,
        NODE_ENV: 'test',
        DATABASE_POOL_SIZE: 3,
      }),
    );
    await prisma.onModuleInit();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  async function store() {
    const tenantId = randomUUID(),
      branchId = randomUUID(),
      connectionId = randomUUID(),
      productId = randomUUID(),
      groupId = randomUUID(),
      optionId = randomUUID(),
      userId = randomUUID();
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Catalog atomicity', slug: randomUUID() },
    });
    await fixture.runInTenant(tenantId, async () => {
      await prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Centro', slug: randomUUID() },
      });
      await prisma.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          name: 'Fixture',
          email: `${userId}@example.invalid`,
          passwordHash: 'fixture-only',
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          tenantId,
          branchId,
          publicId: randomUUID(),
          provider: 'ifood',
          adapterVersion: 1,
          executionRevision: 1,
          displayName: 'Catalog fixture',
          mode: 'READ_ONLY',
          status: 'ACTIVE',
          config: { merchantId: 'fixture-merchant' },
        },
      });
      await prisma.product.create({
        data: {
          id: productId,
          tenantId,
          branchId,
          name: 'Produto',
          priceCents: 1000,
          isAvailable: true,
        },
      });
      await prisma.modifierGroup.create({
        data: { id: groupId, tenantId, branchId, name: 'Extras' },
      });
      await prisma.modifier.create({
        data: {
          id: optionId,
          tenantId,
          branchId,
          modifierGroupId: groupId,
          name: 'Bacon',
          priceCents: 100,
          isActive: true,
        },
      });
      await prisma.productModifierGroup.create({
        data: { tenantId, branchId, productId, modifierGroupId: groupId },
      });
      await prisma.integrationMapping.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          executionRevision: 1,
          externalEntityType: 'PRODUCT',
          externalId: productId,
          localEntityType: 'Product',
          localEntityId: productId,
          confidence: 1,
        },
      });
    });
    const audit = new AuditLogService(prisma);
    const channel = new ChannelAvailabilityService(prisma, audit, config);
    const drain = jest
      .spyOn(channel, 'drainNow')
      .mockImplementation(() => undefined);
    const realtime = { emitToBranch: jest.fn() };
    const user = { sub: userId, tenantId, branchId } as JwtPayload;
    return {
      tenantId,
      branchId,
      connectionId,
      productId,
      groupId,
      optionId,
      channel,
      drain,
      realtime,
      user,
      audit,
      products: new ProductsService(prisma, realtime as never, audit, channel),
      modifiers: new ModifierGroupsService(
        prisma,
        audit,
        realtime as never,
        channel,
        config,
      ),
      run: <T>(operation: () => Promise<T>) =>
        fixture.runInTenant(tenantId, operation),
    };
  }

  async function optionSyncState(s: Awaited<ReturnType<typeof store>>) {
    return s.run(async () => ({
      option: await prisma.modifier.findFirstOrThrow({
        where: { tenantId: s.tenantId, branchId: s.branchId, id: s.optionId },
      }),
      commands: await prisma.providerCommandJournal.findMany({
        where: { tenantId: s.tenantId, branchId: s.branchId },
        orderBy: { sequence: 'asc' },
      }),
      audits: await prisma.auditLog.findMany({
        where: { tenantId: s.tenantId, branchId: s.branchId },
      }),
    }));
  }

  function syncOptionThroughHttp(
    s: Awaited<ReturnType<typeof store>>,
    key: string,
    failAfterHandler = false,
  ) {
    const controller = new ModifierGroupsController(s.modifiers);
    const interceptor = new HttpIdempotencyInterceptor(
      new IdempotencyService(prisma),
      new Reflector(),
    );
    const context = {
      getType: () => 'http',
      getHandler: () =>
        // eslint-disable-next-line @typescript-eslint/unbound-method -- Nest requires the original method identity for metadata; it is not invoked here.
        ModifierGroupsController.prototype.syncModifierAvailability,
      getClass: () => ModifierGroupsController,
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          params: { id: s.groupId, modifierId: s.optionId },
          query: {},
          body: {},
          user: s.user,
          header: (name: string) =>
            name.toLowerCase() === 'idempotency-key' ? key : undefined,
        }),
      }),
    } as unknown as ExecutionContext;
    return s.run(() =>
      lastValueFrom(
        interceptor.intercept(context, {
          handle: () =>
            defer(async () => {
              const result = await controller.syncModifierAvailability(
                s.user,
                s.groupId,
                s.optionId,
                {},
              );
              expect(s.drain).not.toHaveBeenCalled();
              if (failAfterHandler)
                throw new Error('synthetic receipt rollback');
              return result;
            }),
        }),
      ),
    );
  }

  it('explicit option sync preserves the active local record and queues a fresh resume even after a successful resume', async () => {
    const s = await store();
    await s.run(() =>
      prisma.providerCommandJournal.create({
        data: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          merchantRef: 'fixture-merchant',
          executionRevision: 1,
          externalId: s.optionId,
          type: 'RESUME_CATALOG_OPTION',
          status: 'SUCCEEDED',
          attempts: 1,
          idempotencyKey: randomUUID(),
          payload: { catalogUncertainty: false },
        },
      }),
    );
    const before = await optionSyncState(s);
    const result = await s.run(() =>
      s.modifiers.syncModifierAvailability(s.user, s.groupId, s.optionId),
    );
    const after = await optionSyncState(s);
    expect(result).toEqual({
      optionId: s.optionId,
      isActive: true,
      enqueued: 1,
      skipped: 0,
    });
    expect(after.option).toEqual(before.option);
    expect(after.commands).toHaveLength(2);
    expect(after.commands[1]).toMatchObject({
      type: 'RESUME_CATALOG_OPTION',
      status: 'PENDING',
      attempts: 0,
    });
    expect(after.commands[1].idempotencyKey).not.toBe(
      after.commands[0].idempotencyKey,
    );
    expect(
      after.audits.filter(
        (row) => row.action === 'modifier.availability_sync_requested',
      ),
    ).toHaveLength(1);
    expect(s.drain).toHaveBeenCalledTimes(1);
  });

  it('explicit option sync rolls back its real outbox and both audits if the action audit fails', async () => {
    const s = await store();
    const before = await optionSyncState(s);
    const original = s.audit.createWithin.bind(s.audit);
    jest.spyOn(s.audit, 'createWithin').mockImplementation(async (...args) => {
      const result = await original(...args);
      if (args[1].action === 'modifier.availability_sync_requested')
        throw new Error('synthetic sync audit failure');
      return result;
    });
    await expect(
      s.run(() =>
        s.modifiers.syncModifierAvailability(s.user, s.groupId, s.optionId),
      ),
    ).rejects.toThrow('synthetic sync audit failure');
    expect(await optionSyncState(s)).toEqual(before);
    expect(s.drain).not.toHaveBeenCalled();
  });

  it('explicit option sync does not drain or retain outbox/audit after an outer HTTP receipt rollback', async () => {
    const s = await store();
    const before = await optionSyncState(s);
    await expect(syncOptionThroughHttp(s, randomUUID(), true)).rejects.toThrow(
      'synthetic receipt rollback',
    );
    expect(await optionSyncState(s)).toEqual(before);
    expect(s.drain).not.toHaveBeenCalled();
  });

  it('the real HTTP idempotency kernel replays option sync with one command and one action audit', async () => {
    const s = await store();
    const key = randomUUID();
    const first = await syncOptionThroughHttp(s, key);
    const replay = await syncOptionThroughHttp(s, key);
    expect(replay).toEqual(first);
    expect(first).toEqual({
      optionId: s.optionId,
      isActive: true,
      enqueued: 1,
      skipped: 0,
    });
    const after = await optionSyncState(s);
    expect(after.commands).toHaveLength(1);
    expect(after.audits).toHaveLength(2);
    expect(
      after.audits.filter(
        (row) => row.action === 'modifier.availability_sync_requested',
      ),
    ).toHaveLength(1);
    expect(s.drain).toHaveBeenCalledTimes(1);
    const receipt = await s.run(() =>
      prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId: s.tenantId, key },
      }),
    );
    expect(receipt.status).toBe('COMPLETED');
  });

  function checkpoint() {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }

  async function awaitJournalWriterLock() {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const [row] = await fixture.tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Observar bloqueio do enqueue no banco descartavel',
        },
        () =>
          prisma.$queryRaw<Array<{ waiting: boolean }>>(Prisma.sql`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE datname=current_database() AND pid<>pg_backend_pid()
            AND wait_event_type='Lock'
            AND (query LIKE '%IntegrationConnection%' OR query LIKE '%ProviderCommandJournal%')) AS waiting
      `),
      );
      if (row.waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(
      'Expected catalog writer to wait on publication/queue connection lock',
    );
  }

  it('serializes two concurrent item prices before epoch allocation without swallowing either value', async () => {
    const s = await store();
    const firstQueued = checkpoint(),
      releaseFirst = checkpoint();
    const context = {
      reason: 'Concurrent catalog price proof',
      requestedBy: 'integration-test',
    };
    const first = s.run(() =>
      prisma.$transaction(
        async (tx) => {
          await s.channel.propagatePrice(tx, s, s.productId, 2500, context);
          firstQueued.resolve();
          await releaseFirst.promise;
        },
        { timeout: 15_000 },
      ),
    );
    void first.catch(firstQueued.reject);
    await firstQueued.promise;
    const second = s.run(() =>
      s.channel.propagatePrice(prisma, s, s.productId, 2900, context),
    );
    void second.catch(() => undefined);
    try {
      await s.run(awaitJournalWriterLock);
    } finally {
      releaseFirst.resolve();
      await Promise.all([first, second]);
    }
    const rows = await s.run(() =>
      prisma.providerCommandJournal.findMany({
        where: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          externalId: s.productId,
          type: 'UPDATE_CATALOG_ITEM_PRICE',
        },
        orderBy: { sequence: 'asc' },
      }),
    );
    expect(
      rows.map((row) => (row.payload as Prisma.JsonObject).priceCents),
    ).toEqual([2500, 2900]);
    expect(new Set(rows.map((row) => row.idempotencyKey)).size).toBe(2);
  });

  it('allocates a concurrent enqueue sequence only after a publication parent and all of its children', async () => {
    const s = await store();
    const parentCreated = checkpoint(),
      enqueueWaiting = checkpoint();
    let parentId!: string, childId!: string;
    const publication = s.run(() =>
      prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "IntegrationConnection"
        WHERE "tenantId"=${s.tenantId} AND "branchId"=${s.branchId} AND "id"=${s.connectionId} FOR UPDATE`);
          const common = {
            tenantId: s.tenantId,
            branchId: s.branchId,
            connectionId: s.connectionId,
            executionRevision: 1,
            merchantRef: 'fixture-merchant',
            externalId: s.productId,
          };
          const parent = await tx.providerCommandJournal.create({
            data: {
              ...common,
              type: 'PUBLISH_CATALOG_ITEM',
              status: 'IN_FLIGHT',
              idempotencyKey: randomUUID(),
              payload: {
                resourceKeys: [`ITEM:${s.productId}`],
                catalogUncertainty: true,
              },
            },
          });
          parentId = parent.id;
          parentCreated.resolve();
          await enqueueWaiting.promise;
          const child = await tx.providerCommandJournal.create({
            data: {
              ...common,
              type: 'UPDATE_CATALOG_ITEM_PRICE',
              idempotencyKey: randomUUID(),
              payload: {
                publicationCommandId: parent.id,
                catalogUncertainty: false,
                priceCents: 2500,
              },
            },
          });
          childId = child.id;
        },
        { timeout: 15_000 },
      ),
    );
    void publication.catch(parentCreated.reject);
    await parentCreated.promise;
    const successor = s.run(() =>
      s.channel.propagatePrice(prisma, s, s.productId, 2900, {
        reason: 'Price after publication reservation',
        requestedBy: 'integration-test',
      }),
    );
    void successor.catch(() => undefined);
    try {
      await s.run(awaitJournalWriterLock);
    } finally {
      enqueueWaiting.resolve();
      await Promise.all([publication, successor]);
    }
    const rows = await s.run(() =>
      prisma.providerCommandJournal.findMany({
        where: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
        },
        orderBy: { sequence: 'asc' },
      }),
    );
    expect(rows).toHaveLength(3);
    expect(rows[0].id).toBe(parentId);
    expect(rows[1].id).toBe(childId);
    expect((rows[2].payload as Prisma.JsonObject).priceCents).toBe(2900);
    expect(rows[1].sequence).toBeLessThan(rows[2].sequence);
  });

  async function addProduct(s: Awaited<ReturnType<typeof store>>) {
    const id = randomUUID();
    await s.run(async () => {
      await prisma.product.create({
        data: {
          id,
          tenantId: s.tenantId,
          branchId: s.branchId,
          name: 'Segundo',
          priceCents: 1000,
          isAvailable: true,
        },
      });
      await prisma.integrationMapping.create({
        data: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          executionRevision: 1,
          externalEntityType: 'PRODUCT',
          externalId: id,
          localEntityType: 'Product',
          localEntityId: id,
          confidence: 1,
        },
      });
    });
    return id;
  }

  async function bulkState(s: Awaited<ReturnType<typeof store>>) {
    return s.run(async () => ({
      products: await prisma.product.findMany({
        where: { tenantId: s.tenantId, branchId: s.branchId },
        orderBy: { id: 'asc' },
      }),
      commands: await prisma.providerCommandJournal.findMany({
        where: { tenantId: s.tenantId, branchId: s.branchId },
      }),
      audits: await prisma.auditLog.count({
        where: { tenantId: s.tenantId, branchId: s.branchId },
      }),
    }));
  }

  it('bulk commits both products and two price commands under one batch before one drain', async () => {
    const s = await store();
    const ids = [s.productId, await addProduct(s)].sort();
    await expect(
      s.run(() =>
        s.products.bulkUpdate(s.user, {
          productIds: [...ids].reverse(),
          action: 'price',
          priceCents: 1400,
        }),
      ),
    ).resolves.toEqual({ updatedIds: ids, unchangedIds: [] });
    const state = await bulkState(s);
    expect(state.products.map((product) => product.priceCents)).toEqual([
      1400, 1400,
    ]);
    expect(state.commands).toHaveLength(2);
    expect(
      state.commands.every(
        (command) => command.type === 'UPDATE_CATALOG_ITEM_PRICE',
      ),
    ).toBe(true);
    const batches = state.commands.map(
      (command) =>
        (command.payload as { catalogBatchId: string }).catalogBatchId,
    );
    expect(batches[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(batches).size).toBe(1);
    expect(s.drain).toHaveBeenCalledTimes(1);
    expect(s.realtime.emitToBranch).toHaveBeenCalledTimes(4);
  });

  it('bulk rolls back every product, command and audit if the second real enqueue fails', async () => {
    const s = await store();
    const ids = [s.productId, await addProduct(s)].sort();
    const original = s.channel.propagatePrice.bind(s.channel);
    let enqueued = 0;
    jest
      .spyOn(s.channel, 'propagatePrice')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        expect(result.enqueued).toBe(1);
        if (++enqueued === 2) throw new Error('second bulk enqueue failure');
        return result;
      });
    await expect(
      s.run(() =>
        s.products.bulkUpdate(s.user, {
          productIds: ids,
          action: 'price',
          priceCents: 1400,
        }),
      ),
    ).rejects.toThrow('second bulk enqueue failure');
    expect(enqueued).toBe(2);
    const state = await bulkState(s);
    expect(state.products.map((product) => product.priceCents)).toEqual([
      1000, 1000,
    ]);
    expect(state.commands).toHaveLength(0);
    expect(state.audits).toBe(0);
    expect(s.drain).not.toHaveBeenCalled();
    expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('bulk leaves unchanged products, timestamps, commands and audit untouched', async () => {
    const s = await store();
    const ids = [s.productId, await addProduct(s)].sort();
    const before = await bulkState(s);
    await expect(
      s.run(() =>
        s.products.bulkUpdate(s.user, {
          productIds: ids,
          action: 'price',
          priceCents: 1000,
        }),
      ),
    ).resolves.toEqual({ updatedIds: [], unchangedIds: ids });
    expect(await bulkState(s)).toEqual(before);
    expect(s.drain).not.toHaveBeenCalled();
    expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('accepts the complete 100-product batch within one local transaction', async () => {
    const s = await store();
    const addedIds = Array.from({ length: 99 }, () => randomUUID());
    await s.run(async () => {
      await prisma.product.createMany({
        data: addedIds.map((id) => ({
          id,
          tenantId: s.tenantId,
          branchId: s.branchId,
          name: `Produto ${id}`,
          priceCents: 1000,
        })),
      });
      await prisma.integrationMapping.createMany({
        data: addedIds.map((id) => ({
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          executionRevision: 1,
          externalEntityType: 'PRODUCT',
          externalId: id,
          localEntityType: 'Product',
          localEntityId: id,
          confidence: 1,
        })),
      });
    });
    const ids = [s.productId, ...addedIds].sort();
    await expect(
      s.run(() =>
        s.products.bulkUpdate(s.user, {
          productIds: [...ids].reverse(),
          action: 'price',
          priceCents: 1750,
        }),
      ),
    ).resolves.toEqual({ updatedIds: ids, unchangedIds: [] });
    const state = await bulkState(s);
    expect(state.products).toHaveLength(100);
    expect(state.products.every((product) => product.priceCents === 1750)).toBe(
      true,
    );
    expect(state.commands).toHaveLength(100);
    expect(
      new Set(
        state.commands.map(
          (command) =>
            (command.payload as { catalogBatchId: string }).catalogBatchId,
        ),
      ).size,
    ).toBe(1);
    expect(s.drain).toHaveBeenCalledTimes(1);
  });

  it('a concurrent resume waits for the complete pause and rereads its committed state', async () => {
    const s = await store();
    const ids = [s.productId, await addProduct(s)].sort();
    let entered!: () => void;
    let release!: () => void;
    const paused = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const proceed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = s.channel.propagate.bind(s.channel);
    jest.spyOn(s.channel, 'propagate').mockImplementation(async (...args) => {
      const result = await original(...args);
      if (!args[3]) {
        entered();
        await proceed;
      }
      return result;
    });
    const pause = s.run(() =>
      s.products.bulkUpdate(s.user, {
        productIds: ids,
        action: 'pause',
      }),
    );
    await paused;
    const resume = s.run(() =>
      s.products.bulkUpdate(s.user, {
        productIds: [...ids].reverse(),
        action: 'resume',
      }),
    );
    const settled = Promise.allSettled([pause, resume]);
    let observedLock = false;
    try {
      const deadline = Date.now() + 5000;
      while (!observedLock && Date.now() < deadline) {
        const blocked = await fixture.tenantContext.runWithSystemScope(
          {
            name: 'test-fixture',
            owner: 'TenantIsolationTestHarness',
            reason: 'Observar bloqueio entre transacoes no banco descartavel',
          },
          () => prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database()
              AND cardinality(pg_blocking_pids(pid)) > 0
              AND query LIKE '%ORDER BY "id" FOR UPDATE%'
          ) AS blocked
        `,
        );
        observedLock = blocked[0]?.blocked === true;
        if (!observedLock)
          await new Promise((resolve) => setTimeout(resolve, 10));
      }
    } finally {
      release();
    }
    const outcomes = await settled;
    expect(observedLock).toBe(true);
    expect(outcomes).toEqual([
      { status: 'fulfilled', value: { updatedIds: ids, unchangedIds: [] } },
      { status: 'fulfilled', value: { updatedIds: ids, unchangedIds: [] } },
    ]);
    const state = await bulkState(s);
    expect(state.products.every((product) => product.isAvailable)).toBe(true);
    expect(state.commands.map((command) => command.type).sort()).toEqual([
      'PAUSE_CATALOG_ITEM',
      'PAUSE_CATALOG_ITEM',
      'RESUME_CATALOG_ITEM',
      'RESUME_CATALOG_ITEM',
    ]);
    expect(s.drain).toHaveBeenCalledTimes(2);
  });

  it.each(['commit', 'rollback'] as const)(
    'bulk effects follow the real ambient receipt %s',
    async (outcome) => {
      const s = await store();
      const ids = [s.productId, await addProduct(s)].sort();
      const afterCommit: Array<() => void | Promise<void>> = [];
      const transaction = s.run(() =>
        prisma.$transaction(
          (tx) =>
            prisma.runWithTransaction(
              tx,
              async () => {
                const result = await s.products.bulkUpdate(s.user, {
                  productIds: ids,
                  action: 'price',
                  priceCents: 1400,
                });
                expect(result.updatedIds).toEqual(ids);
                expect(s.drain).not.toHaveBeenCalled();
                expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
                if (outcome === 'rollback') throw new Error('receipt rejected');
              },
              afterCommit,
            ),
          { timeout: 30000 },
        ),
      );
      if (outcome === 'rollback')
        await expect(transaction).rejects.toThrow('receipt rejected');
      else {
        await transaction;
        for (const effect of afterCommit) await effect();
      }
      expect(afterCommit).toHaveLength(1);
      const state = await bulkState(s);
      expect(state.products.map((product) => product.priceCents)).toEqual(
        outcome === 'commit' ? [1400, 1400] : [1000, 1000],
      );
      expect(state.commands).toHaveLength(outcome === 'commit' ? 2 : 0);
      if (outcome === 'rollback') expect(state.audits).toBe(0);
      expect(s.drain).toHaveBeenCalledTimes(outcome === 'commit' ? 1 : 0);
      expect(s.realtime.emitToBranch).toHaveBeenCalledTimes(
        outcome === 'commit' ? 4 : 0,
      );
    },
  );

  it.each(['tenant', 'branch'] as const)(
    'bulk rejects a foreign %s product and preserves the entire selection',
    async (foreign) => {
      const s = await store();
      let foreignProductId: string;
      if (foreign === 'tenant') foreignProductId = (await store()).productId;
      else {
        foreignProductId = randomUUID();
        await s.run(async () => {
          const branch = await prisma.branch.create({
            data: {
              tenantId: s.tenantId,
              name: 'Outra filial',
              slug: randomUUID(),
            },
          });
          await prisma.product.create({
            data: {
              id: foreignProductId,
              tenantId: s.tenantId,
              branchId: branch.id,
              name: 'Outra filial',
              priceCents: 1000,
            },
          });
        });
      }
      await expect(
        s.run(() =>
          s.products.bulkUpdate(s.user, {
            productIds: [s.productId, foreignProductId],
            action: 'price',
            priceCents: 1400,
          }),
        ),
      ).rejects.toThrow('não foram encontrados');
      const state = await bulkState(s);
      expect(state.products.map((product) => product.priceCents)).toEqual([
        1000,
      ]);
      expect(state.commands).toHaveLength(0);
      expect(state.audits).toBe(0);
      expect(s.drain).not.toHaveBeenCalled();
      expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
    },
  );

  it('commits product and option price/status with four dedicated command types', async () => {
    const s = await store();
    await s.run(() =>
      s.products.update(s.user, s.productId, {
        priceCents: 1200,
        isAvailable: false,
      }),
    );
    await s.run(() =>
      s.modifiers.updateModifier(s.user, s.groupId, s.optionId, {
        priceCents: 250,
        isActive: false,
      }),
    );
    const commands = await s.run(() =>
      prisma.providerCommandJournal.findMany({
        where: { tenantId: s.tenantId, branchId: s.branchId },
      }),
    );
    expect(commands.map((entry) => entry.type).sort()).toEqual([
      'PAUSE_CATALOG_ITEM',
      'PAUSE_CATALOG_OPTION',
      'UPDATE_CATALOG_ITEM_PRICE',
      'UPDATE_CATALOG_OPTION_PRICE',
    ]);
    expect(commands.every((entry) => entry.executionRevision === 1)).toBe(true);
    expect(s.drain).toHaveBeenCalledTimes(4);
  });

  it('rolls back product, earlier status command and audit when price enqueue fails', async () => {
    const s = await store();
    const original = s.channel.propagatePrice.bind(s.channel);
    jest
      .spyOn(s.channel, 'propagatePrice')
      .mockImplementation(async (...args) => {
        expect((await original(...args)).enqueued).toBe(1);
        throw new Error('synthetic enqueue failure');
      });
    await expect(
      s.run(() =>
        s.products.update(s.user, s.productId, {
          priceCents: 1200,
          isAvailable: false,
        }),
      ),
    ).rejects.toThrow('synthetic enqueue failure');
    const product = await s.run(() =>
      prisma.product.findFirstOrThrow({
        where: { tenantId: s.tenantId, branchId: s.branchId, id: s.productId },
      }),
    );
    expect(product).toMatchObject({ priceCents: 1000, isAvailable: true });
    expect(
      await s.run(() =>
        prisma.providerCommandJournal.count({
          where: { tenantId: s.tenantId },
        }),
      ),
    ).toBe(0);
    expect(
      await s.run(() =>
        prisma.auditLog.count({ where: { tenantId: s.tenantId } }),
      ),
    ).toBe(0);
    expect(s.drain).not.toHaveBeenCalled();
  });

  it('rolls back option, status/price commands and option audit together', async () => {
    const s = await store();
    const original = s.channel.propagateOptionPrice.bind(s.channel);
    jest
      .spyOn(s.channel, 'propagateOptionPrice')
      .mockImplementation(async (...args) => {
        expect((await original(...args)).enqueued).toBe(1);
        throw new Error('synthetic option failure');
      });
    await expect(
      s.run(() =>
        s.modifiers.updateModifier(s.user, s.groupId, s.optionId, {
          priceCents: 250,
          isActive: false,
        }),
      ),
    ).rejects.toThrow('synthetic option failure');
    const option = await s.run(() =>
      prisma.modifier.findFirstOrThrow({
        where: { tenantId: s.tenantId, branchId: s.branchId, id: s.optionId },
      }),
    );
    expect(option).toMatchObject({ priceCents: 100, isActive: true });
    expect(
      await s.run(() =>
        prisma.providerCommandJournal.count({
          where: { tenantId: s.tenantId },
        }),
      ),
    ).toBe(0);
    expect(
      await s.run(() =>
        prisma.auditLog.count({ where: { tenantId: s.tenantId } }),
      ),
    ).toBe(0);
    expect(s.drain).not.toHaveBeenCalled();
  });
});
