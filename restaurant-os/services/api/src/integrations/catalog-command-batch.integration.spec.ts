import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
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
  recordCatalogAcceptance,
  writeCatalogOutcome,
} from './catalog-command-settlement';
import { findCatalogResourceBlocker } from './catalog-publication-journal-state';
import { reserveCatalogPublication } from './catalog-publication-command';
import type { ItemPlan, PartnerCatalogSnapshot } from './catalog-publication';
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

  it('keeps a publication barrier over its item and shared options, but not unrelated resources', async () => {
    const s = await setup();
    const parent = await s.add('meal', {
      type: 'PUBLISH_CATALOG_ITEM',
      status: 'IN_FLIGHT',
    });
    await s.run(() =>
      prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: parent.id },
        data: { payload: { resourceKeys: ['ITEM:meal', 'OPTION:shared'] } },
      }),
    );
    const item = await s.add('meal');
    const option = await s.add('shared', { type: 'PAUSE_CATALOG_OPTION' });
    const independent = await s.add('shared');
    await s.run(async () => {
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [item], s.now),
      ).toBe(false);
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [option], s.now),
      ).toBe(false);
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [independent], s.now),
      ).toBe(true);
    });
  });

  it.each(['snapshot', 'confirmed-chain'] as const)(
    'reserves a real publication and its %s option children atomically before a competing publisher',
    async (optionSource) => {
      const s = await setup();
      const item: ItemPlan = {
        action: optionSource === 'snapshot' ? 'UPDATE' : 'CREATE',
        localProductId: 'meal',
        externalCode: 'meal',
        partnerItemId: optionSource === 'snapshot' ? 'partner-meal' : null,
        name: 'Updated meal',
        description: null,
        priceCents: 2500,
        priceSource: 'HOUSE',
        status: 'UNAVAILABLE',
        localCategoryId: 'category',
        categoryName: 'Meals',
        priceDeltaCents: 500,
        imageUrl: null,
        optionGroups: [
          {
            localGroupId: 'group',
            name: 'Extras',
            min: 0,
            max: 1,
            sequence: 0,
            options: [
              {
                localModifierId: 'shared',
                name: 'Extra',
                priceCents: 300,
                sequence: 0,
              },
            ],
          },
        ],
      };
      const partner: PartnerCatalogSnapshot = {
        categories: [],
        items: [
          {
            id: 'partner-meal',
            externalCode: 'meal',
            name: 'Meal',
            priceCents: 2000,
            status: 'AVAILABLE',
            categoryId: 'category',
            optionGroups: [
              {
                id: 'group',
                name: 'Extras',
                min: 0,
                max: 1,
                options: [
                  {
                    id: 'shared',
                    name: 'Extra',
                    priceCents: 200,
                    status: 'UNAVAILABLE',
                  },
                ],
              },
            ],
          },
        ],
      };
      const results = await Promise.allSettled(
        [0, 1].map(() =>
          s.run(() =>
            reserveCatalogPublication(
              prisma,
              contextFor(s),
              item,
              optionSource === 'snapshot'
                ? partner
                : { categories: [], items: [] },
              'operator',
              'Confirmed publication',
              true,
              optionSource === 'confirmed-chain'
                ? new Set(['shared'])
                : new Set(),
            ),
          ),
        ),
      );
      const succeeded = results.filter(
        (result) => result.status === 'fulfilled',
      );
      expect(succeeded).toHaveLength(1);
      expect(
        results.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1);
      const reservation = succeeded[0].value;
      expect(reservation.children).toHaveLength(
        optionSource === 'snapshot' ? 3 : 1,
      );
      expect(reservation.children.at(-1)).toMatchObject({
        type: 'UPDATE_CATALOG_OPTION_PRICE',
        externalId: 'shared',
        payload: {
          priceCents: 300,
          publicationCommandId: reservation.parent.id,
        },
      });
      expect(
        reservation.children.every(
          (child) => child.sequence > reservation.parent.sequence,
        ),
      ).toBe(true);
      expect((await s.rows()).map((row) => row.status)).toEqual([
        'IN_FLIGHT',
        ...reservation.children.map(() => 'PENDING'),
      ]);
      for (const child of reservation.children)
        await s.run(async () =>
          expect(
            await claimCatalogCommands(prisma, s.tenantId, [child], s.now),
          ).toBe(false),
        );
    },
  );

  it('does not let an earlier transaction timestamp overtake an in-flight publication or an older sequence', async () => {
    const s = await setup();
    const parent = await s.add('meal', {
      type: 'PUBLISH_CATALOG_ITEM',
      status: 'IN_FLIGHT',
    });
    await s.run(() =>
      prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: parent.id },
        data: { payload: { resourceKeys: ['ITEM:meal'] } },
      }),
    );
    const first = await s.add('meal');
    const later = await s.add('meal', {
      createdAt: new Date(s.now.getTime() - 10_000),
    });
    await s.run(async () => {
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [later], s.now),
      ).toBe(false);
      await prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: parent.id },
        data: { status: 'SUCCEEDED' },
      });
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [later], s.now),
      ).toBe(false);
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [first], s.now),
      ).toBe(true);
      await prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: first.id },
        data: { status: 'SUCCEEDED' },
      });
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [later], s.now),
      ).toBe(true);
    });
  });

  it('publication reservation sees an uncertain old-revision option before a new PUT', async () => {
    const s = await setup();
    const predecessor = await s.add('shared', {
      type: 'UPDATE_CATALOG_OPTION_PRICE',
      status: 'FAILED',
    });
    await s.run(() =>
      prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: predecessor.id },
        data: { attempts: 1, payload: { catalogUncertainty: true } },
      }),
    );
    await s.run(() =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "IntegrationConnection"
        WHERE "tenantId"=${s.tenantId} AND "id"=${s.connectionId} FOR UPDATE`);
        const scope = { ...predecessor, executionRevision: 2 };
        expect(
          await findCatalogResourceBlocker(tx, scope, [
            'ITEM:meal',
            'OPTION:shared',
          ]),
        ).toEqual({ id: predecessor.id });
        expect(
          await findCatalogResourceBlocker(
            tx,
            { ...scope, merchantRef: 'different-store' },
            ['OPTION:shared'],
          ),
        ).toBeNull();
      }),
    );
  });

  it('holds publication children until GET confirms the complete accepted PUT, without resending it', async () => {
    const s = await setup();
    const parent = await s.add('meal', {
      type: 'PUBLISH_CATALOG_ITEM',
      status: 'IN_FLIGHT',
    });
    await s.run(() =>
      prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: parent.id },
        data: { payload: { resourceKeys: ['ITEM:meal'] } },
      }),
    );
    const child = await s.add('meal');
    await s.run(() =>
      prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: child.id },
        data: {
          payload: { priceCents: 2500, publicationCommandId: parent.id },
        },
      }),
    );
    const receipt = {
      batchId: 'publication-batch',
      resourceId: null,
      wholeBatch: true as const,
      expectedResourceIds: ['partner-meal'],
      expectedPublication: {
        itemId: 'partner-meal',
        productId: 'meal',
        externalCode: 'meal',
        categoryId: 'category',
        name: 'Meal',
        description: null,
        imagePath: null,
        priceCents: 2000,
        status: 'AVAILABLE',
        groups: [],
      },
    };
    await s.run(async () => {
      await recordCatalogAcceptance(
        prisma,
        s.tenantId,
        [parent],
        [{ idempotencyKey: parent.idempotencyKey, receipt }],
      );
      await writeCatalogOutcome(
        prisma,
        s.tenantId,
        parent,
        {
          status: 'FAILED',
          attempts: 1,
          nextAttemptAt: null,
          lastError: 'Publication still processing',
          requiresReconciliation: true,
        },
        s.now,
        receipt,
      );
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [child], s.now),
      ).toBe(false);
    });
    const sendCommand = jest.fn();
    const reconcileCatalogBatch = jest
      .fn<
        ReturnType<NonNullable<IntegrationAdapter['reconcileCatalogBatch']>>,
        Parameters<NonNullable<IntegrationAdapter['reconcileCatalogBatch']>>
      >()
      .mockResolvedValue([
        {
          idempotencyKey: parent.idempotencyKey,
          outcome: { kind: 'SUCCESS', providerRef: 'publication-batch' },
        },
      ]);
    await s.run(() =>
      reconcileCatalogCommands(
        prisma,
        {
          provider: 'ifood',
          sendCommand,
          reconcileCatalogBatch,
        } as unknown as IntegrationAdapter,
        contextFor(s),
        new Date(s.now.getTime() + 31_000),
      ),
    );
    expect(reconcileCatalogBatch.mock.calls[0][1][0].receipt).toEqual(receipt);
    expect(sendCommand).not.toHaveBeenCalled();
    expect((await s.rows()).find((row) => row.id === parent.id)?.status).toBe(
      'SUCCEEDED',
    );
    await s.run(async () =>
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [child], s.now),
      ).toBe(true),
    );
  });

  it('cancels only never-sent children atomically when a complete publication is refused', async () => {
    const s = await setup();
    const parent = await s.add('meal', {
      type: 'PUBLISH_CATALOG_ITEM',
      status: 'IN_FLIGHT',
    });
    const child = await s.add('meal'),
      independent = await s.add('unrelated');
    await s.run(() =>
      prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: child.id },
        data: {
          payload: { publicationCommandId: parent.id, priceCents: 9000 },
        },
      }),
    );
    await s.run(() =>
      writeCatalogOutcome(
        prisma,
        s.tenantId,
        parent,
        {
          status: 'REJECTED',
          attempts: 1,
          nextAttemptAt: null,
          lastError: 'Definitive publication validation failure',
          requiresReconciliation: false,
        },
        s.now,
      ),
    );
    const rows = await s.rows();
    expect(rows.find((row) => row.id === child.id)).toMatchObject({
      status: 'ABANDONED',
      attempts: 0,
    });
    expect(rows.find((row) => row.id === independent.id)?.status).toBe(
      'PENDING',
    );
  });

  it('does not automatically claim publication receipts and fails closed on missing child parents', async () => {
    const s = await setup();
    const parent = await s.add('meal', { type: 'PUBLISH_CATALOG_ITEM' });
    const child = await s.add('unrelated');
    await s.run(() =>
      prisma.providerCommandJournal.update({
        where: { tenantId: s.tenantId, id: child.id },
        data: { payload: { publicationCommandId: randomUUID() } },
      }),
    );
    await s.run(async () => {
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [parent], s.now),
      ).toBe(false);
      expect(
        await claimCatalogCommands(prisma, s.tenantId, [child], s.now),
      ).toBe(false);
    });
  });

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
