import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { ProviderCommandType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { CatalogCommandResolutionService } from './catalog-command-resolution.service';
import type { ResolveCatalogCommandDto } from './catalog-command-resolution.dto';
import { writeCatalogOutcome } from './catalog-command-settlement';
import { publicationDependencySatisfied } from './catalog-publication-journal-state';

jest.setTimeout(30_000);
describe('catalog disposition atomicity in PostgreSQL', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  beforeAll(async () => {
    const url = process.env.DATABASE_URL,
      name = process.env.TEST_DATABASE_NAME;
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

  async function setup(
    revision: number | null = 1,
    type: ProviderCommandType = 'UPDATE_CATALOG_ITEM_PRICE',
    resourceId: string | null = null,
  ) {
    const tenantId = randomUUID(),
      branchId = randomUUID(),
      connectionId = randomUUID(),
      publicId = randomUUID(),
      productRef = randomUUID();
    const dependentIds: string[] = [];
    const user = {
      sub: randomUUID(),
      tenantId,
      branchId,
      email: 'test@example.test',
    };
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Catalog disposition', slug: randomUUID() },
    });
    const run = <T>(work: () => Promise<T>) =>
      fixture.runInTenant(tenantId, work);
    const command = await run(async () => {
      await prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Centro', slug: randomUUID() },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId,
          tenantId,
          branchId,
          provider: 'ifood',
          adapterVersion: 1,
          executionRevision: 1,
          displayName: 'Catalog fixture',
          mode: 'READ_ONLY',
          status: 'ACTIVE',
          config: { merchantId: 'merchant' },
        },
      });
      const row = await prisma.providerCommandJournal.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          executionRevision: revision,
          merchantRef: 'merchant',
          externalId: productRef,
          type,
          status: 'FAILED',
          idempotencyKey: randomUUID(),
          payload: {
            priceCents: 1234,
            catalogUncertainty: true,
            catalogReceipt: { batchId: 'remote-batch', resourceId },
            ...(type === 'PUBLISH_CATALOG_ITEM'
              ? {
                  resourceKeys: [`ITEM:${productRef}`, `OPTION:${productRef}`],
                }
              : {}),
          },
          lastError: 'UNKNOWN_TIMEOUT',
          attempts: 1,
          providerRef: 'remote-batch',
        },
      });
      await prisma.integrationReconciliationIssue.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          executionRevision: 1,
          issueKey: `catalog-command:${row.id}`,
          issueType: 'CATALOG_COMMAND_OUTCOME_UNKNOWN',
          severity: 'CRITICAL',
          entityType: 'PRODUCT',
          externalId: row.id,
          localEntityId: row.externalId,
        },
      });
      if (type === 'PUBLISH_CATALOG_ITEM') {
        for (const child of [
          {
            type: 'UPDATE_CATALOG_ITEM_PRICE' as const,
            attempts: 0,
            parentId: row.id,
          },
          {
            type: 'PAUSE_CATALOG_OPTION' as const,
            attempts: 0,
            parentId: row.id,
          },
          {
            type: 'UPDATE_CATALOG_ITEM_PRICE' as const,
            attempts: 1,
            parentId: row.id,
          },
          {
            type: 'UPDATE_CATALOG_ITEM_PRICE' as const,
            attempts: 0,
            parentId: randomUUID(),
          },
        ]) {
          const created = await prisma.providerCommandJournal.create({
            data: {
              tenantId,
              branchId,
              connectionId,
              executionRevision: revision,
              merchantRef: 'merchant',
              externalId: productRef,
              type: child.type,
              status: 'PENDING',
              attempts: child.attempts,
              idempotencyKey: randomUUID(),
              payload: {
                publicationCommandId: child.parentId,
                priceCents: 1234,
              },
            },
          });
          dependentIds.push(created.id);
        }
      }
      await prisma.integrationConnection.updateMany({
        where: { tenantId, branchId, id: connectionId },
        data: { executionRevision: 3 },
      });
      return row;
    });
    const service = new CatalogCommandResolutionService(prisma);
    const input: ResolveCatalogCommandDto = {
      confirm: command.id,
      expectedUpdatedAt: command.updatedAt.toISOString(),
      expectedExecutionRevision: 3,
      expectedCommandRevision: revision,
      merchantRef: 'merchant',
      outcome: 'NOT_APPLIED',
      reason: 'Suporte encerrou definitivamente o lote',
      evidence:
        'Protocolo AB123, suporte do parceiro confirmou termino sem aplicacao em 22/10/2026 12h.',
      finalityConfirmed: true,
    };
    const resolve = () =>
      run(() => service.resolve(user, publicId, command.id, input));
    const state = () =>
      run(async () => ({
        command: await prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, branchId, id: command.id },
        }),
        issue: await prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: { tenantId, branchId, externalId: command.id },
        }),
        audits: await prisma.auditLog.findMany({
          where: {
            tenantId,
            branchId,
            entityId: command.id,
            action: 'integration.catalog-command.disposed',
          },
        }),
      }));
    return {
      tenantId,
      branchId,
      connectionId,
      publicId,
      user,
      command,
      input,
      service,
      run,
      resolve,
      state,
      dependentIds,
    };
  }

  async function publicationChildren(s: Awaited<ReturnType<typeof setup>>) {
    return s.run(() =>
      prisma.providerCommandJournal.findMany({
        where: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          id: { in: s.dependentIds },
        },
        orderBy: { sequence: 'asc' },
      }),
    );
  }

  it('NOT_APPLIED cancels only unsent publication children and preserves attempted or unrelated commands', async () => {
    const s = await setup(1, 'PUBLISH_CATALOG_ITEM');
    expect(
      (await s.run(() => s.service.list(s.user, s.publicId))).items[0]?.type,
    ).toBe('PUBLISH_CATALOG_ITEM');
    await s.resolve();
    expect((await publicationChildren(s)).map((row) => row.status)).toEqual([
      'ABANDONED',
      'ABANDONED',
      'PENDING',
      'PENDING',
    ]);
    const state = await s.state();
    expect(state.command.status).toBe('ABANDONED');
    expect(state.issue.status).toBe('RESOLVED');
    expect(state.audits[0]?.metadata).toMatchObject({
      cancelledUnsentChildren: 2,
      providerRequestSent: false,
    });
  });

  it('APPLIED preserves the reviewed publication children and satisfies their dependency without a provider write', async () => {
    const s = await setup(1, 'PUBLISH_CATALOG_ITEM');
    await s.run(() =>
      s.service.resolve(s.user, s.publicId, s.command.id, {
        ...s.input,
        outcome: 'APPLIED',
      }),
    );
    const children = await publicationChildren(s);
    expect(children.map((row) => row.status)).toEqual([
      'PENDING',
      'PENDING',
      'PENDING',
      'PENDING',
    ]);
    for (const row of children.slice(0, 2)) {
      expect(
        await s.run(() =>
          prisma.$transaction((tx) => publicationDependencySatisfied(tx, row)),
        ),
      ).toBe(true);
    }
    expect((await s.state()).audits[0]?.metadata).toMatchObject({
      cancelledUnsentChildren: 0,
      providerRequestSent: false,
    });
  });

  it('outer HTTP rollback restores publication parent, cancelled children, issue and audit together', async () => {
    const s = await setup(1, 'PUBLISH_CATALOG_ITEM');
    await expect(
      s.run(() =>
        prisma.$transaction((tx) =>
          prisma.runWithTransaction(tx, async () => {
            await s.service.resolve(s.user, s.publicId, s.command.id, s.input);
            throw new Error('receipt rejected');
          }, []),
        ),
      ),
    ).rejects.toThrow('receipt rejected');
    expect((await publicationChildren(s)).map((row) => row.status)).toEqual([
      'PENDING',
      'PENDING',
      'PENDING',
      'PENDING',
    ]);
    const state = await s.state();
    expect(state.command.status).toBe('FAILED');
    expect(state.issue.status).toBe('OPEN');
    expect(state.audits).toHaveLength(0);
  });

  it.each([1, null])(
    'lists and resolves revision %s for the same merchant after rotation',
    async (revision) => {
      const s = await setup(revision);
      const list = await s.run(() => s.service.list(s.user, s.publicId));
      expect(list).toMatchObject({
        executionRevision: 3,
        items: [{ id: s.command.id, executionRevision: revision }],
      });
      await s.resolve();
      const result = await s.state();
      expect(result.command).toMatchObject({
        status: 'ABANDONED',
        lastError: 'UNKNOWN_TIMEOUT',
        providerRef: 'remote-batch',
        payload: {
          priceCents: 1234,
          catalogUncertainty: false,
          catalogReceipt: { batchId: 'remote-batch', resourceId: null },
        },
      });
      expect(result.issue.status).toBe('RESOLVED');
      expect(result.audits).toHaveLength(1);
      expect(result.audits[0].before).toMatchObject({
        lastError: 'UNKNOWN_TIMEOUT',
        payload: { catalogUncertainty: true },
      });
      expect(
        (await s.run(() => s.service.list(s.user, s.publicId))).items,
      ).toHaveLength(0);
    },
  );
  it('concurrent operator clicks produce one disposition and one immutable audit', async () => {
    const s = await setup();
    const outcomes = await Promise.allSettled([s.resolve(), s.resolve()]);
    expect(outcomes.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((x) => x.status === 'rejected')).toHaveLength(1);
    expect((await s.state()).audits).toHaveLength(1);
  });
  it.each([
    'UPDATE_CATALOG_OPTION_PRICE',
    'PAUSE_CATALOG_OPTION',
    'RESUME_CATALOG_OPTION',
  ] as const)(
    'resolves uncertain option command %s without an item command',
    async (type) => {
      const s = await setup(1, type);
      expect(
        (await s.run(() => s.service.list(s.user, s.publicId))).items[0]?.type,
      ).toBe(type);
      await s.resolve();
      expect((await s.state()).command).toMatchObject({
        type,
        status: 'ABANDONED',
      });
    },
  );
  it('outer HTTP transaction rollback restores command, issue and audit together', async () => {
    const s = await setup();
    await expect(
      s.run(() =>
        prisma.$transaction((tx) =>
          prisma.runWithTransaction(tx, async () => {
            await s.service.resolve(s.user, s.publicId, s.command.id, s.input);
            throw new Error('receipt rejected');
          }, []),
        ),
      ),
    ).rejects.toThrow('receipt rejected');
    const state = await s.state();
    expect(state.command.status).toBe('FAILED');
    expect(state.issue.status).toBe('OPEN');
    expect(state.audits).toHaveLength(0);
  });
  it('rejects another branch or tenant without changing any row', async () => {
    const s = await setup(),
      other = await setup();
    await expect(
      s.run(() =>
        s.service.resolve(
          { ...s.user, branchId: other.branchId },
          s.publicId,
          s.command.id,
          s.input,
        ),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      other.run(() =>
        s.service.resolve(other.user, s.publicId, s.command.id, s.input),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect((await s.state()).command.status).toBe('FAILED');
  });
  it('does not resolve an old merchant after reconnecting a different store', async () => {
    const s = await setup();
    await s.run(() =>
      prisma.integrationConnection.updateMany({
        where: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          id: s.connectionId,
        },
        data: { config: { merchantId: 'other-merchant' } },
      }),
    );
    expect(
      (await s.run(() => s.service.list(s.user, s.publicId))).items,
    ).toHaveLength(0);
    await expect(s.resolve()).rejects.toBeInstanceOf(ConflictException);
  });
  it('a terminal worker update makes an older operator decision stale', async () => {
    const s = await setup();
    expect(
      await s.run(() =>
        writeCatalogOutcome(
          prisma,
          s.tenantId,
          s.command,
          {
            status: 'SUCCEEDED',
            attempts: s.command.attempts,
            nextAttemptAt: null,
            requiresReconciliation: false,
            respondedAt: new Date(),
            providerRef: 'remote-batch',
          },
          new Date(),
          undefined,
          { status: 'FAILED', updatedAt: s.command.updatedAt },
        ),
      ),
    ).toBe(true);
    await expect(s.resolve()).rejects.toBeInstanceOf(ConflictException);
    expect((await s.state()).audits).toHaveLength(0);
  });
  it('an operator disposition prevents a delayed GET from overwriting its decision', async () => {
    const s = await setup();
    await s.resolve();
    const result = await s.run(() =>
      writeCatalogOutcome(
        prisma,
        s.tenantId,
        s.command,
        {
          status: 'SUCCEEDED',
          attempts: s.command.attempts,
          nextAttemptAt: null,
          requiresReconciliation: false,
          respondedAt: new Date(),
          providerRef: 'remote-batch',
        },
        new Date(),
        undefined,
        { status: 'FAILED', updatedAt: s.command.updatedAt },
      ),
    );
    expect(result).toBe(false);
    expect((await s.state()).command.status).toBe('ABANDONED');
  });

  it('simultaneous operator and real GET settlement commit exactly one terminal outcome', async () => {
    const s = await setup();
    const [operator, worker] = await Promise.allSettled([
      s.resolve(),
      s.run(() =>
        writeCatalogOutcome(
          prisma,
          s.tenantId,
          s.command,
          {
            status: 'SUCCEEDED',
            attempts: s.command.attempts,
            nextAttemptAt: null,
            requiresReconciliation: false,
            respondedAt: new Date(),
            providerRef: 'remote-batch',
          },
          new Date(),
          undefined,
          { status: 'FAILED', updatedAt: s.command.updatedAt },
        ),
      ),
    ]);
    expect(worker.status).toBe('fulfilled');
    const final = await s.state();
    expect(final.issue.status).toBe('RESOLVED');
    if (operator.status === 'fulfilled') {
      expect(worker).toEqual({ status: 'fulfilled', value: false });
      expect(final.command.status).toBe('ABANDONED');
      expect(final.audits).toHaveLength(1);
    } else {
      expect(operator.reason).toBeInstanceOf(ConflictException);
      expect(worker).toEqual({ status: 'fulfilled', value: true });
      expect(final.command.status).toBe('SUCCEEDED');
      expect(final.audits).toHaveLength(0);
    }
  });

  it('an inconclusive GET after thirty seconds preserves the operator form token and evidence', async () => {
    const s = await setup(1, 'UPDATE_CATALOG_ITEM_PRICE', 'resource-id');
    const observedAt = new Date(s.command.updatedAt.getTime() + 31_000);
    expect(
      await s.run(() =>
        writeCatalogOutcome(
          prisma,
          s.tenantId,
          s.command,
          {
            status: 'FAILED',
            attempts: s.command.attempts,
            nextAttemptAt: null,
            requiresReconciliation: true,
            lastError: 'CATALOG_STILL_PROCESSING',
          },
          observedAt,
          { batchId: 'remote-batch', resourceId: 'resource-id' },
          { status: 'FAILED', updatedAt: s.command.updatedAt },
        ),
      ),
    ).toBe(true);
    const read = await s.state();
    expect(read.command.updatedAt.toISOString()).toBe(
      s.input.expectedUpdatedAt,
    );
    expect(read.command.nextAttemptAt!.getTime()).toBe(
      observedAt.getTime() + 30_000,
    );
    await expect(s.resolve()).resolves.toMatchObject({ status: 'ABANDONED' });
    const final = await s.state();
    expect(final.audits).toHaveLength(1);
    expect(final.audits[0].after).toMatchObject({ evidence: s.input.evidence });
    const issues = await s.run(() =>
      prisma.integrationReconciliationIssue.findMany({
        where: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          issueType: 'CATALOG_COMMAND_OUTCOME_UNKNOWN',
          externalId: s.command.id,
        },
      }),
    );
    expect(issues.map((issue) => issue.executionRevision).sort()).toEqual([
      1, 3,
    ]);
    expect(issues.every((issue) => issue.status === 'RESOLVED')).toBe(true);
  });
});
