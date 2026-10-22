import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { claimCatalogCommands } from './catalog-command-claim';
import {
  drainProviderCommands,
  IntegrationSyncService,
  prismaProviderCommandStore,
} from './integration-sync.service';
import { dispatchCatalogCommandBatch } from './provider-command-dispatch';
import {
  expireCatalogClaims,
  reconcileCatalogCommands,
  writeCatalogOutcome,
} from './catalog-command-settlement';
import type {
  AdapterContext,
  AdapterCommand,
  CatalogBatchHooks,
  CatalogCommandReceipt,
  IntegrationAdapter,
} from './contracts/integration-adapter';

jest.setTimeout(30_000);

describe('catalog batch claims in PostgreSQL', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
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
        DATABASE_POOL_SIZE: 4,
      }),
    );
    await prisma.onModuleInit();
  });
  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });
  afterEach(() => jest.restoreAllMocks());

  async function setup() {
    const tenantId = randomUUID(),
      branchId = randomUUID(),
      connectionId = randomUUID();
    const now = new Date();
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Batch claims', slug: randomUUID() },
    });
    const run = <T>(operation: () => Promise<T>) =>
      fixture.runInTenant(tenantId, operation);
    await run(async () => {
      await prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Centro', slug: randomUUID() },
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
          displayName: 'Batch fixture',
          mode: 'READ_ONLY',
          status: 'ACTIVE',
          config: { merchantId: 'merchant' },
        },
      });
      await prisma.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: 'ORDER',
          authorityMode: 'ASSISTED_WRITE',
          reason: 'Disposable catalog claim fixture',
        },
      });
    });
    const add = (
      externalId: string,
      options: {
        batchId?: string;
        status?: ProviderCommandStatus;
        nextAttemptAt?: Date;
        type?: ProviderCommandType;
        executionRevision?: number;
        createdAt?: Date;
      } = {},
    ) =>
      run(() =>
        prisma.providerCommandJournal.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            executionRevision: options.executionRevision ?? 1,
            merchantRef: 'merchant',
            externalId,
            type: options.type ?? 'UPDATE_CATALOG_ITEM_PRICE',
            idempotencyKey: randomUUID(),
            status: options.status ?? 'PENDING',
            nextAttemptAt: options.nextAttemptAt,
            createdAt: options.createdAt ?? now,
            payload: {
              priceCents: 2000,
              ...(options.batchId ? { catalogBatchId: options.batchId } : {}),
            },
          },
        }),
      );
    return {
      tenantId,
      branchId,
      connectionId,
      now,
      run,
      add,
      rows: () =>
        run(() =>
          prisma.providerCommandJournal.findMany({
            where: { tenantId, connectionId },
            orderBy: { sequence: 'asc' },
          }),
        ),
    };
  }

  function contextFor(
    s: Awaited<ReturnType<typeof setup>>,
    revision = 1,
  ): AdapterContext {
    return {
      tenantId: s.tenantId,
      branchId: s.branchId,
      connectionId: s.connectionId,
      executionRevision: revision,
      secretRef: null,
      config: { merchantId: 'merchant' },
    };
  }

  it('holds an accepted batch across restart and rotation, then releases only GET-confirmed resources', async () => {
    const s = await setup(),
      batchId = randomUUID();
    const old = [await s.add('a', { batchId }), await s.add('b', { batchId })];
    const sendCatalogBatch = jest.fn(
      async (
        _context: AdapterContext,
        commands: readonly AdapterCommand[],
        hooks: CatalogBatchHooks,
      ) => {
        const receipts = commands.map(
          (row: { idempotencyKey: string; externalId: string }) => ({
            idempotencyKey: row.idempotencyKey,
            receipt: {
              batchId: 'remote-still-running',
              resourceId: `remote-${row.externalId}`,
            },
          }),
        );
        await hooks.onAccepted(receipts);
        const saved = await s.rows();
        expect(
          saved.every(
            (row) =>
              row.providerRef === 'remote-still-running' &&
              row.status === 'IN_FLIGHT',
          ),
        ).toBe(true);
        return receipts.map((entry: CatalogCommandReceipt) => ({
          ...entry,
          outcome: { kind: 'UNKNOWN' as const, error: 'still processing' },
        }));
      },
    );
    await s.run(() =>
      dispatchCatalogCommandBatch({
        adapter: {
          provider: 'ifood',
          supportedCommands: ['UPDATE_CATALOG_ITEM_PRICE'],
          sendCatalogBatch,
        } as unknown as IntegrationAdapter,
        context: contextFor(s),
        commands: old,
        store: prismaProviderCommandStore(prisma, s.tenantId, s.now),
        now: s.now,
      }),
    );
    expect(
      (await s.rows()).every(
        (row) => row.status === 'FAILED' && row.attempts === 1,
      ),
    ).toBe(true);
    const operatorToken = (await s.rows())[1].updatedAt;
    await s.run(() =>
      prisma.integrationConnection.updateMany({
        where: { tenantId: s.tenantId, id: s.connectionId },
        data: { executionRevision: 2 },
      }),
    );
    const a = await s.add('a', { executionRevision: 2 }),
      b = await s.add('b', { executionRevision: 2 }),
      independent = await s.add('independent', { executionRevision: 2 });
    await s.run(() =>
      prisma.providerCommandJournal.updateMany({
        where: {
          tenantId: s.tenantId,
          id: { in: [a.id, b.id, independent.id] },
        },
        data: { executionRevision: 2 },
      }),
    );
    const rows = (await s.rows()).slice(2);
    for (const row of rows.slice(0, 2))
      expect(
        await s.run(() =>
          claimCatalogCommands(prisma, s.tenantId, [row], s.now),
        ),
      ).toBe(false);
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [rows[2]], s.now),
      ),
    ).toBe(true);
    const reconcileCatalogBatch = jest.fn(
      (_ctx, receipts: readonly CatalogCommandReceipt[]) =>
        Promise.resolve(
          receipts.map((entry) => ({
            ...entry,
            outcome:
              entry.receipt.resourceId === 'remote-a'
                ? {
                    kind: 'SUCCESS' as const,
                    providerRef: entry.receipt.batchId!,
                  }
                : { kind: 'UNKNOWN' as const, error: 'processing' },
          })),
        ),
    );
    await s.run(() =>
      reconcileCatalogCommands(
        prisma,
        { reconcileCatalogBatch } as unknown as IntegrationAdapter,
        contextFor(s, 2),
        new Date(s.now.getTime() + 31_000),
      ),
    );
    expect(reconcileCatalogBatch).toHaveBeenCalledTimes(1);
    expect(sendCatalogBatch).toHaveBeenCalledTimes(1);
    // The operator can spend >30s filling evidence without an inconclusive
    // GET invalidating the decision token. Terminal confirmation still does.
    expect((await s.rows())[1].updatedAt).toEqual(operatorToken);
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [rows[0]], s.now),
      ),
    ).toBe(true);
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [rows[1]], s.now),
      ),
    ).toBe(false);
    const issues = await s.run(() =>
      prisma.integrationReconciliationIssue.findMany({
        where: { tenantId: s.tenantId, connectionId: s.connectionId },
        orderBy: { externalId: 'asc' },
      }),
    );
    expect(issues.find((issue) => issue.externalId === old[0].id)?.status).toBe(
      'RESOLVED',
    );
    expect(issues.find((issue) => issue.externalId === old[1].id)?.status).toBe(
      'OPEN',
    );
  });

  it.each(['IN_FLIGHT', 'PENDING', 'FAILED'] as const)(
    'quarantines %s legacy without replay and blocks it before sweeping',
    async (status) => {
      const s = await setup();
      const old = await s.add('a', { status });
      await s.run(() =>
        prisma.providerCommandJournal.updateMany({
          where: { tenantId: s.tenantId, id: old.id },
          data: {
            attempts: 1,
            updatedAt: new Date(s.now.getTime() - 360_000),
            lastError: 'legacy unknown',
          },
        }),
      );
      const attempted = (await s.rows())[0];
      if (status === 'PENDING')
        expect(
          await s.run(() =>
            claimCatalogCommands(prisma, s.tenantId, [attempted], s.now),
          ),
        ).toBe(false);
      await s.run(() =>
        prisma.integrationConnection.updateMany({
          where: { tenantId: s.tenantId, id: s.connectionId },
          data: { executionRevision: 2 },
        }),
      );
      const newer = await s.add('a', { executionRevision: 2 });
      await s.run(() =>
        prisma.providerCommandJournal.updateMany({
          where: { tenantId: s.tenantId, id: newer.id },
          data: { executionRevision: 2 },
        }),
      );
      const reread = (await s.rows())[1];
      expect(
        await s.run(() =>
          claimCatalogCommands(prisma, s.tenantId, [reread], s.now),
        ),
      ).toBe(false);
      await s.run(() =>
        expireCatalogClaims(
          prisma,
          contextFor(s, 2),
          s.now,
          new Date(s.now.getTime() - 300_000),
        ),
      );
      expect((await s.rows())[0]).toMatchObject({
        status: 'FAILED',
        payload: { catalogUncertainty: true },
        nextAttemptAt: null,
      });
    },
  );

  it('does not block a new command after exhausted proven preflight failure', async () => {
    const s = await setup();
    const old = await s.add('a', { status: 'IN_FLIGHT' });
    await s.run(() =>
      writeCatalogOutcome(
        prisma,
        s.tenantId,
        old,
        {
          status: 'FAILED',
          attempts: 5,
          nextAttemptAt: null,
          lastError: 'never dispatched',
          requiresReconciliation: false,
        },
        s.now,
      ),
    );
    const newer = await s.add('a');
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [newer], s.now),
      ),
    ).toBe(true);
  });

  it('keeps option uncertainty scoped to options even when a product has the same ID', async () => {
    const s = await setup();
    await s.add('same-id', {
      status: 'FAILED',
      type: 'UPDATE_CATALOG_OPTION_PRICE',
    });
    const option = await s.add('same-id', { type: 'PAUSE_CATALOG_OPTION' });
    const item = await s.add('same-id', { type: 'PAUSE_CATALOG_ITEM' });
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [option], s.now),
      ),
    ).toBe(false);
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [item], s.now),
      ),
    ).toBe(true);
  });

  it('claims a 25-item batch once even with competing workers', async () => {
    const s = await setup(),
      batchId = randomUUID();
    const rows = await Promise.all(
      Array.from({ length: 25 }, (_, i) => s.add(`product-${i}`, { batchId })),
    );
    const claims = await Promise.all(
      [0, 1].map(() =>
        s.run(() => claimCatalogCommands(prisma, s.tenantId, rows, s.now)),
      ),
    );
    expect(claims.sort()).toEqual([false, true]);
    expect((await s.rows()).every((row) => row.status === 'IN_FLIGHT')).toBe(
      true,
    );
  });

  it.each(['PENDING', 'IN_FLIGHT'] as const)(
    'does not overtake an older %s command, including backoff',
    async (status) => {
      const s = await setup();
      await s.add('a', {
        status,
        nextAttemptAt: new Date(s.now.getTime() + 60_000),
      });
      const batchId = randomUUID();
      const newer = [
        await s.add('a', { batchId }),
        await s.add('b', { batchId }),
      ];
      expect(
        await s.run(() =>
          claimCatalogCommands(prisma, s.tenantId, newer, s.now),
        ),
      ).toBe(false);
      expect(
        (await s.rows()).slice(1).every((row) => row.status === 'PENDING'),
      ).toBe(true);
      const other = await s.add('unrelated');
      expect(
        await s.run(() =>
          claimCatalogCommands(prisma, s.tenantId, [other], s.now),
        ),
      ).toBe(true);
    },
  );

  it('orders a single status change behind an older price batch and releases it after settlement', async () => {
    const s = await setup(),
      batchId = randomUUID();
    const old = [await s.add('a', { batchId }), await s.add('b', { batchId })];
    const newer = await s.add('a', { type: 'PAUSE_CATALOG_ITEM' });
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [newer], s.now),
      ),
    ).toBe(false);
    expect(
      await s.run(() => claimCatalogCommands(prisma, s.tenantId, old, s.now)),
    ).toBe(true);
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [newer], s.now),
      ),
    ).toBe(false);
    await s.run(() =>
      prisma.providerCommandJournal.updateMany({
        where: { tenantId: s.tenantId, id: { in: old.map((row) => row.id) } },
        data: { status: 'SUCCEEDED' },
      }),
    );
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [newer], s.now),
      ),
    ).toBe(true);
  });

  it('holds the whole retry until every pending member is due', async () => {
    const s = await setup(),
      batchId = randomUUID();
    const a = await s.add('a', { batchId });
    const b = await s.add('b', {
      batchId,
      nextAttemptAt: new Date(s.now.getTime() + 60_000),
    });
    expect(
      await s.run(() => claimCatalogCommands(prisma, s.tenantId, [a], s.now)),
    ).toBe(false);
    expect(
      await s.run(() =>
        claimCatalogCommands(prisma, s.tenantId, [a, b], s.now),
      ),
    ).toBe(false);
    expect((await s.rows()).every((row) => row.status === 'PENDING')).toBe(
      true,
    );
    expect(
      await s.run(() =>
        claimCatalogCommands(
          prisma,
          s.tenantId,
          [a, b],
          new Date(s.now.getTime() + 61_000),
        ),
      ),
    ).toBe(true);
  });

  it.each(['pause', 'revision', 'merchant', 'policy'] as const)(
    'rechecks %s after election and holds all members',
    async (change) => {
      const s = await setup(),
        batchId = randomUUID();
      const rows = [
        await s.add('a', { batchId }),
        await s.add('b', { batchId }),
      ];
      await s.run(async () => {
        if (change === 'policy')
          await prisma.integrationAuthorityPolicy.updateMany({
            where: { tenantId: s.tenantId, connectionId: s.connectionId },
            data: { authorityMode: 'CONTROL_PLANE_READ' },
          });
        else
          await prisma.integrationConnection.updateMany({
            where: { tenantId: s.tenantId, id: s.connectionId },
            data:
              change === 'pause'
                ? { status: 'PAUSED' }
                : change === 'revision'
                  ? { executionRevision: 2 }
                  : { config: { merchantId: 'changed' } },
          });
      });
      expect(
        await s.run(() =>
          claimCatalogCommands(prisma, s.tenantId, rows, s.now),
        ),
      ).toBe(false);
      expect((await s.rows()).every((row) => row.status === 'PENDING')).toBe(
        true,
      );
    },
  );

  it('does not partially claim stale rows or accept a different tenant', async () => {
    const s = await setup(),
      batchId = randomUUID();
    const rows = [await s.add('a', { batchId }), await s.add('b', { batchId })];
    await s.run(() =>
      prisma.providerCommandJournal.updateMany({
        where: { tenantId: s.tenantId, id: rows[1].id },
        data: { status: 'SUCCEEDED' },
      }),
    );
    expect(
      await s.run(() => claimCatalogCommands(prisma, s.tenantId, rows, s.now)),
    ).toBe(false);
    expect((await s.rows())[0].status).toBe('PENDING');
    const other = await setup();
    expect(
      await other.run(() =>
        claimCatalogCommands(prisma, other.tenantId, rows, s.now),
      ),
    ).toBe(false);
  });

  it('defers immediate drains until HTTP commit and never sends on rollback', async () => {
    const s = await setup();
    const row = await s.add('a');
    const sync = new IntegrationSyncService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const connectionRead = jest.spyOn(
      prisma.integrationConnection,
      'findFirst',
    );
    const afterCommit: Array<() => void | Promise<void>> = [];
    await expect(
      s.run(() =>
        prisma.$transaction((tx) =>
          prisma.runWithTransaction(
            tx,
            async () => {
              expect(
                await claimCatalogCommands(prisma, s.tenantId, [row], s.now),
              ).toBe(false);
              expect(
                await sync.drainConnectionNow(s.connectionId, s.tenantId),
              ).toBe(false);
              expect(connectionRead).not.toHaveBeenCalled();
              expect(afterCommit).toHaveLength(1);
              throw new Error('rollback fixture');
            },
            afterCommit,
          ),
        ),
      ),
    ).rejects.toThrow('rollback fixture');
    expect((await s.rows())[0].status).toBe('PENDING');
  });

  it('drains the entire batch beyond the ordinary 20-row page in one send', async () => {
    const s = await setup(),
      batchId = randomUUID();
    await Promise.all(
      Array.from({ length: 25 }, (_, i) => s.add(`product-${i}`, { batchId })),
    );
    const sendCatalogBatch = jest.fn<
      Promise<Array<{ idempotencyKey: string; outcome: { kind: 'SUCCESS' } }>>,
      [unknown, ReadonlyArray<{ idempotencyKey: string }>]
    >((_ctx, commands) =>
      Promise.resolve(
        commands.map((command) => ({
          idempotencyKey: command.idempotencyKey,
          outcome: { kind: 'SUCCESS' },
        })),
      ),
    );
    const sendCommand = jest.fn();
    await s.run(() =>
      drainProviderCommands(
        prisma,
        {
          provider: 'ifood',
          contractVersion: 1,
          supportedCommands: ['UPDATE_CATALOG_ITEM_PRICE'],
          sendCommand,
          sendCatalogBatch,
        } as never,
        {
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          executionRevision: 1,
          secretRef: null,
          config: { merchantId: 'merchant' },
        },
        { id: s.connectionId, tenantId: s.tenantId },
        s.now,
      ),
    );
    expect(sendCatalogBatch).toHaveBeenCalledTimes(1);
    expect(sendCatalogBatch.mock.calls[0][1]).toHaveLength(25);
    expect(sendCommand).not.toHaveBeenCalled();
    expect((await s.rows()).every((row) => row.status === 'SUCCEEDED')).toBe(
      true,
    );
  });
  it('advances past 20 held rows to an independent item, then wraps to retry the held batch', async () => {
    const s = await setup(),
      batchId = randomUUID();
    const predecessors = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        s.add(`product-${i}`, {
          nextAttemptAt: new Date(s.now.getTime() + 60_000),
        }),
      ),
    );
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => s.add(`product-${i}`, { batchId })),
    );
    const independent = await s.add('independent', { batchId: randomUUID() });
    const sendCatalogBatch = jest.fn<
      Promise<Array<{ idempotencyKey: string; outcome: { kind: 'SUCCESS' } }>>,
      [unknown, ReadonlyArray<{ idempotencyKey: string }>]
    >((_ctx, commands) =>
      Promise.resolve(
        commands.map((command) => ({
          idempotencyKey: command.idempotencyKey,
          outcome: { kind: 'SUCCESS' },
        })),
      ),
    );
    const drain = () =>
      s.run(() =>
        drainProviderCommands(
          prisma,
          {
            provider: 'ifood',
            contractVersion: 1,
            supportedCommands: ['UPDATE_CATALOG_ITEM_PRICE'],
            sendCommand: jest.fn(),
            sendCatalogBatch,
          } as never,
          {
            tenantId: s.tenantId,
            branchId: s.branchId,
            connectionId: s.connectionId,
            executionRevision: 1,
            secretRef: null,
            config: { merchantId: 'merchant' },
          },
          { id: s.connectionId, tenantId: s.tenantId },
          s.now,
        ),
      );
    await drain();
    expect(sendCatalogBatch).not.toHaveBeenCalled();
    await drain();
    expect(sendCatalogBatch).toHaveBeenCalledTimes(1);
    expect(
      sendCatalogBatch.mock.calls[0][1].map((row) => row.idempotencyKey),
    ).toEqual([independent.idempotencyKey]);
    await s.run(() =>
      prisma.providerCommandJournal.updateMany({
        where: {
          tenantId: s.tenantId,
          id: { in: predecessors.map((row) => row.id) },
        },
        data: { status: 'SUCCEEDED' },
      }),
    );
    await drain();
    expect(sendCatalogBatch).toHaveBeenCalledTimes(2);
    expect(sendCatalogBatch.mock.calls[1][1]).toHaveLength(20);
    expect((await s.rows()).every((row) => row.status === 'SUCCEEDED')).toBe(
      true,
    );
  });
});
