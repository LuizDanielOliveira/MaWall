import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import {
  FiscalDocumentStatus,
  FiscalDocumentType,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  IntegrationRecordOperation,
  IntegrationSyncRunStatus,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  readSystemScopeAudits,
  resetSystemScopeAudits,
} from '../database/tenant-context.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { productNameKey } from './channel-order-materializer';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationReconciliationService } from './integration-reconciliation.service';
import {
  archiveMappingsForWinningDeletes,
  IntegrationSyncService,
} from './integration-sync.service';

describe('integration replay and reconciliation gate', () => {
  let prisma: PrismaService;
  let client: Client;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let publicId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = fixture.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
    const url = new URL(connectionString);
    url.searchParams.delete('schema');
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    publicId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Integration replay tenant',
        slug: `integration-replay-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId,
          tenantId,
          branchId,
          provider: 'fixture-br-pos',
          adapterVersion: 1,
          displayName: 'Fixture versionada',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: {},
        },
      });
      await seedCompletedBaseline({ adapterVersion: 1, executionRevision: 1 });
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await tenantFixture.runInTenant(async () => {
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      // O razão financeiro deixou de cair junto com a raiz operacional: desde a
      // migração `financial_cascade_restrict`, as FKs de dinheiro são RESTRICT.
      // Apagar a filial sem antes remover o recebimento agora falha — que é
      // exatamente o ponto. Este teardown declara a remoção do lançamento em vez
      // de recebê-la como efeito colateral silencioso de um DELETE em cascata.
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (client) await client.end();
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'resets the cursor, creates a version-bound run and audits replay atomically',
    async () => {
      await prisma.integrationSyncCursor.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          stream: 'orders',
          cursor: 'cursor-42',
          watermark: new Date('2026-07-14T12:00:00.000Z'),
          version: 7,
        },
      });
      const service = replayService(prisma);

      const run = await service.replay({
        tenantId,
        branchId,
        publicId,
        stream: 'orders',
        trigger: 'test',
        actorId: 'operator-1',
        reason: 'Reprocessar após corrigir o mapeamento do catálogo.',
      });

      expect(run).toMatchObject({
        status: 'PENDING',
        adapterVersion: 1,
        replayFromStart: true,
        cursorBefore: 'cursor-42',
      });
      await expect(
        prisma.integrationSyncCursor.findUniqueOrThrow({
          where: { connectionId_stream: { connectionId, stream: 'orders' } },
        }),
      ).resolves.toMatchObject({ cursor: null, watermark: null, version: 8 });
      await expect(
        prisma.auditLog.findFirstOrThrow({
          where: {
            tenantId,
            entityId: connectionId,
            action: 'integration.sync.replay_requested',
          },
        }),
      ).resolves.toMatchObject({ userId: 'operator-1' });
      await expect(
        service.replay({
          tenantId,
          branchId,
          publicId,
          stream: 'orders',
          trigger: 'test',
          actorId: 'operator-1',
          reason: 'Tentativa duplicada enquanto a execução permanece ativa.',
        }),
      ).rejects.toMatchObject({
        response: { code: 'INTEGRATION_REPLAY_ALREADY_RUNNING' },
      });
    },
  );

  ti(
    'passes a null first cursor to the real processing path after a full replay',
    async () => {
      await prisma.integrationSyncCursor.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          stream: 'orders',
          cursor: 'cursor-that-must-not-be-reused',
          version: 3,
        },
      });
      const pull = jest.fn().mockResolvedValue({
        records: [],
        nextCursor: null,
        watermark: '2026-07-14T12:00:00.000Z',
      });
      const service = replayService(prisma, pull);

      await service.replay({
        tenantId,
        branchId,
        publicId,
        stream: 'orders',
        trigger: 'test',
        actorId: 'operator-1',
        reason: 'Validar replay integral desde o início da fonte.',
      });
      await processPendingAsScheduler(service);

      expect(pull).toHaveBeenCalledTimes(1);
      const calls = pull.mock.calls as unknown[][];
      expect(calls[0]?.[1]).toMatchObject({ cursor: null });
      await expect(
        prisma.integrationSyncRun.findFirstOrThrow({
          where: { connectionId, replayFromStart: true },
        }),
      ).resolves.toMatchObject({
        status: 'SUCCEEDED',
        cursorBefore: 'cursor-that-must-not-be-reused',
        cursorAfter: null,
        pagesProcessed: 1,
        sourceExhausted: true,
      });
    },
  );

  ti(
    'resumes a replay from its durable page checkpoint after an expired lease',
    async () => {
      await prisma.integrationSyncCursor.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          stream: 'orders',
          cursor: 'cursor-before-replay',
          version: 1,
        },
      });
      const pull = jest.fn().mockResolvedValue({
        records: [],
        nextCursor: null,
        watermark: '2026-07-14T12:02:00.000Z',
      });
      const service = replayService(prisma, pull);
      const run = await service.replay({
        tenantId,
        branchId,
        publicId,
        stream: 'orders',
        trigger: 'test',
        actorId: 'operator-1',
        reason: 'Comprovar retomada pelo checkpoint durável do replay.',
      });
      await prisma.$transaction([
        prisma.integrationSyncCursor.update({
          where: { connectionId_stream: { connectionId, stream: 'orders' } },
          data: { cursor: 'cursor-page-1', version: { increment: 1 } },
        }),
        prisma.integrationSyncRun.update({
          where: { id: run.id },
          data: {
            status: IntegrationSyncRunStatus.RUNNING,
            attempts: 1,
            leaseToken: 'expired-lease',
            leaseUntil: new Date(Date.now() - 1_000),
            startedAt: new Date(Date.now() - 2_000),
            cursorAfter: 'cursor-page-1',
            pagesProcessed: 1,
          },
        }),
      ]);

      await processPendingAsScheduler(service);

      expect(pull).toHaveBeenCalledTimes(1);
      const calls = pull.mock.calls as unknown[][];
      expect(calls[0]?.[1]).toMatchObject({ cursor: 'cursor-page-1' });
      await expect(
        prisma.integrationSyncRun.findUniqueOrThrow({ where: { id: run.id } }),
      ).resolves.toMatchObject({
        status: 'SUCCEEDED',
        pagesProcessed: 2,
        sourceExhausted: true,
      });
    },
  );

  ti(
    'finalizes a terminal page checkpoint after a crash without pulling from the source again',
    async () => {
      await prisma.integrationSyncCursor.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          stream: 'orders',
          cursor: 'cursor-before-replay',
          version: 1,
        },
      });
      const pull = jest.fn();
      const service = replayService(prisma, pull);
      const run = await service.replay({
        tenantId,
        branchId,
        publicId,
        stream: 'orders',
        trigger: 'test',
        actorId: 'operator-1',
        reason: 'Comprovar recuperação após o checkpoint terminal.',
      });
      await prisma.integrationSyncRun.update({
        where: { id: run.id },
        data: {
          status: IntegrationSyncRunStatus.RUNNING,
          attempts: 1,
          leaseToken: 'expired-terminal-lease',
          leaseUntil: new Date(Date.now() - 1_000),
          startedAt: new Date(Date.now() - 2_000),
          cursorAfter: null,
          pagesProcessed: 1,
          sourceExhausted: true,
        },
      });

      await processPendingAsScheduler(service);

      expect(pull).not.toHaveBeenCalled();
      await expect(
        prisma.integrationSyncRun.findUniqueOrThrow({ where: { id: run.id } }),
      ).resolves.toMatchObject({
        status: 'SUCCEEDED',
        pagesProcessed: 1,
        sourceExhausted: true,
      });
    },
  );

  ti(
    'proves exact fiscal mirror and mapping coverage before passing 95 percent',
    async () => {
      const localProduct = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Produto local reconciliado',
          priceCents: 1_000,
        },
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'product-1',
        checksum: 'product-checksum',
        payload: { name: 'Produto local reconciliado' },
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.FISCAL_DOCUMENT,
        externalId: 'nfce-1',
        checksum: 'fiscal-checksum',
        sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
        payload: {
          type: 'NFCE',
          status: 'AUTHORIZED',
          environment: 'sandbox',
          totalCents: 4_200,
        },
      });
      await prisma.integrationMapping.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: 'product-1',
          localEntityType: 'Product',
          localEntityId: localProduct.id,
        },
      });
      await prisma.fiscalDocumentMirror.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          adapterVersion: 1,
          externalId: 'nfce-1',
          type: FiscalDocumentType.NFCE,
          status: FiscalDocumentStatus.AUTHORIZED,
          environment: 'sandbox',
          totalCents: 4_200,
          sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
          sourceChecksum: 'fiscal-checksum',
        },
      });

      const service = reconciliationService(prisma);
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({
        totalExternalIdentities: 2,
        reconciled: 2,
        missing: 0,
        drifted: 0,
        coverage: 1,
        targetCoverage: 0.95,
        sampleSufficient: true,
        fiscalCoverage: 1,
        fiscalGatePassed: true,
        gatePassed: true,
        adapterVersion: 1,
      });

      await prisma.fiscalDocumentMirror.update({
        where: {
          connectionId_externalId: { connectionId, externalId: 'nfce-1' },
        },
        data: { totalCents: 9_999 },
      });
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({
        totalExternalIdentities: 2,
        reconciled: 1,
        drifted: 1,
        coverage: 0.5,
        gatePassed: false,
      });
      const health = await new IntegrationConnectionsService(
        prisma,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ).dataHealth(tenantId, branchId);
      expect(health[0]?.reconciliation).toMatchObject({
        status: 'BLOCKED',
        gatePassed: false,
      });
      await expect(
        prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: { connectionId, issueType: 'FISCAL_MIRROR_DRIFT' },
        }),
      ).resolves.toMatchObject({ severity: 'CRITICAL', status: 'OPEN' });
      await expect(
        prisma.integrationReconciliationAssessment.count({
          where: { connectionId },
        }),
      ).resolves.toBe(2);
    },
  );

  ti(
    'does not approve an empty sample or stale records from another adapter version',
    async () => {
      const service = reconciliationService(prisma);
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({
        totalExternalIdentities: 0,
        coverage: 0,
        sampleSufficient: false,
        gatePassed: false,
      });

      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'legacy-product',
        checksum: 'legacy-checksum',
        adapterVersion: 1,
      });
      await prisma.integrationConnection.update({
        where: { id: connectionId },
        data: { adapterVersion: 2 },
      });
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({
        totalExternalIdentities: 0,
        reconciled: 0,
        drifted: 0,
        coverage: 0,
        gatePassed: false,
        adapterVersion: 2,
      });
    },
  );

  ti(
    'rejects cross-branch mapping targets and resolves them through an audited operator workflow',
    async () => {
      const otherBranch = await prisma.branch.create({
        data: {
          tenantId,
          name: 'Outra filial',
          slug: `outra-${randomUUID()}`,
        },
      });
      const foreignProduct = await prisma.product.create({
        data: {
          tenantId,
          branchId: otherBranch.id,
          name: 'Produto de outra filial',
          priceCents: 900,
        },
      });
      const localProduct = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Produto correto',
          sku: 'MAP-001',
          priceCents: 1_000,
        },
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'external-product-map',
        checksum: 'mapping-checksum',
        payload: { name: 'Produto correto' },
      });
      await expect(
        prisma.integrationMapping.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            externalEntityType: IntegrationEntityType.PRODUCT,
            externalId: 'external-product-map',
            localEntityType: 'Product',
            localEntityId: foreignProduct.id,
          },
        }),
      ).rejects.toThrow();
      const service = reconciliationService(prisma);
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ gatePassed: false, missing: 1 });
      const issue =
        await prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: { connectionId, issueType: 'MAPPING_MISSING' },
        });

      await expect(
        service.mappingTargets(tenantId, branchId, 'PRODUCT', 'MAP-001'),
      ).resolves.toEqual([
        expect.objectContaining({
          id: localProduct.id,
          localEntityType: 'Product',
        }),
      ]);
      await expect(
        service.mapIssue({
          tenantId,
          branchId,
          connectionId,
          issueId: issue.id,
          localEntityId: localProduct.id,
          confirm: 'external-product-map',
          actorId: 'operator-1',
          reason: 'Vincular ao SKU validado na filial principal.',
        }),
      ).resolves.toMatchObject({
        mapping: { localEntityId: localProduct.id },
        assessment: { gatePassed: true, coverage: 1 },
      });
      await expect(
        prisma.auditLog.findFirstOrThrow({
          where: { tenantId, action: 'integration.mapping.resolved' },
        }),
      ).resolves.toMatchObject({ userId: 'operator-1' });
    },
  );

  ti(
    'does not dilute a completely broken fiscal sample behind 95 percent mapped products',
    async () => {
      const products = Array.from({ length: 19 }, (_, index) => ({
        id: randomUUID(),
        tenantId,
        branchId,
        name: `Produto ${index + 1}`,
        priceCents: 100 + index,
      }));
      await prisma.product.createMany({ data: products });
      await prisma.integrationExternalRecord.createMany({
        data: [
          ...products.map((product, index) => ({
            tenantId,
            branchId,
            connectionId,
            entityType: IntegrationEntityType.PRODUCT,
            externalId: `external-${index + 1}`,
            operation: IntegrationRecordOperation.UPSERT,
            adapterVersion: 1,
            schemaVersion: 1,
            payload: { name: product.name },
            checksum: `product-${String(index).padStart(2, '0')}`,
            sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
            committedAt: new Date('2026-07-14T12:00:01.000Z'),
          })),
          {
            tenantId,
            branchId,
            connectionId,
            entityType: IntegrationEntityType.FISCAL_DOCUMENT,
            externalId: 'missing-fiscal-mirror',
            operation: IntegrationRecordOperation.UPSERT,
            adapterVersion: 1,
            schemaVersion: 1,
            payload: {
              type: 'NFCE',
              status: 'AUTHORIZED',
              environment: 'sandbox',
            },
            checksum: 'missing-fiscal-checksum',
            sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
            committedAt: new Date('2026-07-14T12:00:01.000Z'),
          },
        ],
      });
      await prisma.integrationMapping.createMany({
        data: products.map((product, index) => ({
          tenantId,
          branchId,
          connectionId,
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: `external-${index + 1}`,
          localEntityType: 'Product',
          localEntityId: product.id,
        })),
      });

      const result = await reconciliationService(prisma).reconcile(
        tenantId,
        branchId,
        connectionId,
      );
      expect(result).toMatchObject({
        coverage: 0.95,
        fiscalTotal: 1,
        fiscalReconciled: 0,
        fiscalCoverage: 0,
        fiscalGatePassed: false,
        gatePassed: false,
      });
    },
  );

  ti(
    'uses the same deterministic fiscal winner for equal source timestamps',
    async () => {
      const sourceUpdatedAt = new Date('2026-07-14T12:00:00.000Z');
      const payload = {
        type: 'NFCE',
        status: 'AUTHORIZED',
        environment: 'sandbox',
        totalCents: 7_700,
      };
      await seedExternalRecord({
        entityType: IntegrationEntityType.FISCAL_DOCUMENT,
        externalId: 'fiscal-tie',
        checksum: 'z-winner',
        sourceUpdatedAt,
        payload: { ...payload, extension: 'first' },
        committedAt: new Date('2026-07-14T12:00:01.000Z'),
        ingestedAt: new Date('2026-07-14T12:00:02.000Z'),
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.FISCAL_DOCUMENT,
        externalId: 'fiscal-tie',
        checksum: 'a-loser',
        sourceUpdatedAt,
        payload: { ...payload, extension: 'second' },
        committedAt: new Date('2026-07-14T12:00:01.000Z'),
        ingestedAt: new Date('2026-07-14T12:00:02.000Z'),
      });
      await prisma.fiscalDocumentMirror.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          adapterVersion: 1,
          externalId: 'fiscal-tie',
          type: FiscalDocumentType.NFCE,
          status: FiscalDocumentStatus.AUTHORIZED,
          environment: 'sandbox',
          totalCents: 7_700,
          sourceUpdatedAt,
          sourceChecksum: 'z-winner',
        },
      });

      await expect(
        reconciliationService(prisma).reconcile(
          tenantId,
          branchId,
          connectionId,
        ),
      ).resolves.toMatchObject({ gatePassed: true, fiscalCoverage: 1 });
    },
  );

  ti(
    'reconciles order-item topology and does not drift when only the product name changes',
    async () => {
      const product = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Nome original',
          sku: 'REL-001',
          priceCents: 2_500,
        },
      });
      const order = await prisma.order.create({
        data: {
          tenantId,
          branchId,
          code: 'ORDER-REL-001',
          createdBy: 'operator-1',
          subtotalCents: 5_000,
          totalCents: 5_000,
        },
      });
      const item = await prisma.orderItem.create({
        data: {
          tenantId,
          branchId,
          orderId: order.id,
          productId: product.id,
          quantity: 2,
          unitPriceCents: 2_500,
        },
      });
      await prisma.integrationMapping.createMany({
        data: [
          {
            tenantId,
            branchId,
            connectionId,
            externalEntityType: IntegrationEntityType.ORDER,
            externalId: 'external-order-rel-1',
            localEntityType: 'Order',
            localEntityId: order.id,
          },
          {
            tenantId,
            branchId,
            connectionId,
            externalEntityType: IntegrationEntityType.PRODUCT,
            externalId: 'external-product-rel-1',
            localEntityType: 'Product',
            localEntityId: product.id,
          },
          {
            tenantId,
            branchId,
            connectionId,
            externalEntityType: IntegrationEntityType.ORDER_ITEM,
            externalId: 'external-item-rel-1',
            localEntityType: 'OrderItem',
            localEntityId: item.id,
          },
        ],
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.ORDER_ITEM,
        externalId: 'external-item-rel-1',
        checksum: 'item-topology-v1',
        sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
        payload: {
          orderExternalId: 'external-order-rel-1',
          productExternalId: 'external-product-rel-1',
          quantity: 2,
          unitPriceCents: 2_500,
          totalCents: 5_000,
        },
      });
      const service = reconciliationService(prisma);

      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ reconciled: 1, drifted: 0 });
      await prisma.product.update({
        where: { id: product.id },
        data: { name: 'Nome alterado depois da venda' },
      });
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ reconciled: 1, drifted: 0 });

      await seedExternalRecord({
        entityType: IntegrationEntityType.ORDER_ITEM,
        externalId: 'external-item-rel-1',
        checksum: 'item-topology-v2',
        sourceUpdatedAt: new Date('2026-07-14T12:01:00.000Z'),
        payload: {
          orderExternalId: 'external-order-rel-1',
          productExternalId: 'wrong-external-product',
          quantity: 2,
          unitPriceCents: 2_500,
          totalCents: 5_000,
        },
      });
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ reconciled: 0, drifted: 1 });
      const issue =
        await prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: {
            connectionId,
            entityType: IntegrationEntityType.ORDER_ITEM,
            issueType: 'LOCAL_VALUE_DRIFT',
            status: 'OPEN',
          },
        });
      expect(issue.expected).toMatchObject({
        productExternalId: 'wrong-external-product',
      });
      expect(issue.actual).toMatchObject({
        productExternalId: 'external-product-rel-1',
      });
    },
  );

  ti(
    'reconciles payment ownership and status instead of comparing amount alone',
    async () => {
      const order = await prisma.order.create({
        data: {
          tenantId,
          branchId,
          code: 'ORDER-PAYMENT-001',
          channel: 'COUNTER',
          createdBy: 'operator-1',
          subtotalCents: 4_200,
          totalCents: 4_200,
        },
      });
      const bill = await prisma.bill.create({
        data: {
          tenantId,
          branchId,
          orderId: order.id,
          channel: 'COUNTER',
          subtotalCents: 4_200,
          totalCents: 4_200,
          paidCents: 4_200,
        },
      });
      const paidAt = new Date('2026-07-14T12:05:00.000Z');
      const payment = await prisma.externalPaymentRecord.create({
        data: {
          tenantId,
          branchId,
          billId: bill.id,
          method: 'PIX_EXTERNAL',
          amountCents: 4_200,
          tenderedCents: 4_200,
          createdBy: 'operator-1',
          createdAt: paidAt,
        },
      });
      await prisma.integrationMapping.createMany({
        data: [
          {
            tenantId,
            branchId,
            connectionId,
            externalEntityType: IntegrationEntityType.ORDER,
            externalId: 'external-order-payment-1',
            localEntityType: 'Order',
            localEntityId: order.id,
          },
          {
            tenantId,
            branchId,
            connectionId,
            externalEntityType: IntegrationEntityType.PAYMENT,
            externalId: 'external-payment-1',
            localEntityType: 'ExternalPaymentRecord',
            localEntityId: payment.id,
          },
        ],
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.PAYMENT,
        externalId: 'external-payment-1',
        checksum: 'payment-projection-v1',
        sourceUpdatedAt: new Date('2026-07-14T12:05:01.000Z'),
        payload: {
          orderExternalId: 'external-order-payment-1',
          method: 'PIX_EXTERNAL',
          status: 'PAID',
          amountCents: 4_200,
          paidAt: paidAt.toISOString(),
        },
      });
      const service = reconciliationService(prisma);

      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ reconciled: 1, drifted: 0 });
      await prisma.externalPaymentRecord.update({
        where: { id: payment.id },
        data: {
          ignoredAt: new Date('2026-07-14T12:06:00.000Z'),
          ignoredBy: 'operator-2',
        },
      });
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ reconciled: 0, drifted: 1 });
      const issue =
        await prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: {
            connectionId,
            entityType: IntegrationEntityType.PAYMENT,
            issueType: 'LOCAL_VALUE_DRIFT',
            status: 'OPEN',
          },
        });
      expect(issue.expected).toMatchObject({ status: 'PAID' });
      expect(issue.actual).toMatchObject({
        orderExternalId: 'external-order-payment-1',
        status: 'IGNORED',
      });
    },
  );

  ti(
    'prefers records from the current adapter contract over newer legacy rows',
    async () => {
      const localProduct = await prisma.product.create({
        data: { tenantId, branchId, name: 'Produto v2', priceCents: 1_000 },
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'versioned-product',
        checksum: 'z-legacy',
        adapterVersion: 1,
        sourceUpdatedAt: new Date('2026-07-15T12:00:00.000Z'),
      });
      await prisma.integrationConnection.update({
        where: { id: connectionId },
        data: { adapterVersion: 2 },
      });
      await seedCompletedBaseline({ adapterVersion: 2, executionRevision: 2 });
      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'versioned-product',
        checksum: 'a-current',
        adapterVersion: 2,
        executionRevision: 2,
        sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
        payload: { name: 'Produto v2' },
      });
      await prisma.integrationMapping.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          executionRevision: 2,
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: 'versioned-product',
          localEntityType: 'Product',
          localEntityId: localProduct.id,
        },
      });

      await expect(
        reconciliationService(prisma).reconcile(
          tenantId,
          branchId,
          connectionId,
        ),
      ).resolves.toMatchObject({
        adapterVersion: 2,
        reconciled: 1,
        drifted: 0,
        gatePassed: true,
      });
    },
  );

  ti(
    'bulk-materializes one thousand findings inside the bounded reconciliation transaction',
    async () => {
      await prisma.integrationExternalRecord.createMany({
        data: Array.from({ length: 1_000 }, (_, index) => ({
          tenantId,
          branchId,
          connectionId,
          entityType: IntegrationEntityType.PRODUCT,
          externalId: `bulk-${String(index).padStart(4, '0')}`,
          operation: IntegrationRecordOperation.UPSERT,
          adapterVersion: 1,
          schemaVersion: 1,
          payload: { name: `Produto externo ${index}` },
          checksum: `bulk-checksum-${String(index).padStart(4, '0')}`,
          sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
          committedAt: new Date('2026-07-14T12:00:01.000Z'),
        })),
      });

      await expect(
        reconciliationService(prisma).reconcile(
          tenantId,
          branchId,
          connectionId,
        ),
      ).resolves.toMatchObject({
        totalExternalIdentities: 1_000,
        missing: 1_000,
        gatePassed: false,
      });
      await expect(
        prisma.integrationReconciliationIssue.count({
          where: { connectionId },
        }),
      ).resolves.toBe(1_000);
    },
  );

  ti(
    'ignores a deleted source identity and rejects mismatched new versions at the database boundary',
    async () => {
      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'removed-product',
        checksum: 'upsert-checksum',
        sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'removed-product',
        checksum: 'delete-checksum',
        operation: IntegrationRecordOperation.DELETE,
        sourceUpdatedAt: new Date('2026-07-14T12:01:00.000Z'),
      });

      const service = reconciliationService(prisma);
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({
        totalExternalIdentities: 0,
        coverage: 0,
        gatePassed: false,
      });
      const healthAfterDelete = await new IntegrationConnectionsService(
        prisma,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ).dataHealth(tenantId, branchId);
      expect(healthAfterDelete[0]?.reconciliation.status).toBe('BLOCKED');

      await expect(
        client.query(
          `INSERT INTO "IntegrationSyncRun"
          ("id", "tenantId", "branchId", "connectionId", "stream", "trigger", "adapterVersion", "updatedAt")
         VALUES ($1, $2, $3, $4, 'orders', 'invalid-version-test', 2, NOW())`,
          [randomUUID(), tenantId, branchId, connectionId],
        ),
      ).rejects.toMatchObject({
        code: '23514',
        constraint:
          'IntegrationSyncRun_adapter_version_matches_connection_check',
      });
      await expect(
        client.query(
          `INSERT INTO "IntegrationExternalRecord"
          ("id", "tenantId", "branchId", "connectionId", "entityType", "externalId", "operation", "payload", "checksum")
         VALUES ($1, $2, $3, $4, 'PRODUCT', 'invalid-delete', 'DELETE', '{}'::jsonb, 'invalid-delete-checksum')`,
          [randomUUID(), tenantId, branchId, connectionId],
        ),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'IntegrationExternalRecord_delete_timestamp_check',
      });
    },
  );

  ti(
    'archives an explicit DELETE only when it is the authoritative winner',
    async () => {
      const product = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Produto com ciclo externo',
          priceCents: 1_000,
        },
      });
      const externalId = 'explicit-delete-product';
      await prisma.integrationMapping.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId,
          localEntityType: 'Product',
          localEntityId: product.id,
        },
      });
      await prisma.integrationExternalRecord.createMany({
        data: [
          {
            tenantId,
            branchId,
            connectionId,
            sourceStream: 'products',
            entityType: IntegrationEntityType.PRODUCT,
            externalId,
            operation: IntegrationRecordOperation.UPSERT,
            payload: { name: 'Produto vigente' },
            checksum: 'winner-upsert',
            sourceUpdatedAt: new Date('2026-07-14T12:02:00.000Z'),
            committedAt: new Date('2026-07-14T12:02:01.000Z'),
          },
          {
            tenantId,
            branchId,
            connectionId,
            sourceStream: 'products',
            entityType: IntegrationEntityType.PRODUCT,
            externalId,
            operation: IntegrationRecordOperation.DELETE,
            payload: { reason: 'provider_deleted' },
            checksum: 'older-delete',
            sourceUpdatedAt: new Date('2026-07-14T12:01:00.000Z'),
            committedAt: new Date('2026-07-14T12:03:00.000Z'),
          },
        ],
      });

      await expect(
        archiveWinningDeletes(prisma, {
          tenantId,
          branchId,
          connectionId,
          externalId,
        }),
      ).resolves.toBe(0);
      await expect(
        prisma.integrationMapping.findFirstOrThrow({
          where: { connectionId, externalId },
        }),
      ).resolves.toMatchObject({ archivedAt: null, archiveReason: null });

      await prisma.integrationExternalRecord.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          sourceStream: 'products',
          entityType: IntegrationEntityType.PRODUCT,
          externalId,
          operation: IntegrationRecordOperation.DELETE,
          payload: { reason: 'provider_deleted' },
          checksum: 'newer-delete',
          sourceUpdatedAt: new Date('2026-07-14T12:02:00.000Z'),
          committedAt: new Date('2026-07-14T12:04:00.000Z'),
        },
      });
      await expect(
        archiveWinningDeletes(prisma, {
          tenantId,
          branchId,
          connectionId,
          externalId,
        }),
      ).resolves.toBe(1);
      await expect(
        prisma.integrationMapping.findFirstOrThrow({
          where: { connectionId, externalId },
        }),
      ).resolves.toMatchObject({
        archivedAt: new Date('2026-07-14T12:04:00.000Z'),
        archiveReason: 'source_delete',
      });
    },
  );

  ti(
    'resolves an order-born product mapping issue for a DELTA adapter without baseline inside the HTTP kernel transaction',
    async () => {
      // Homologacao do iFood, 11/09/2026: "Mapear" respondia 409 e o rollback
      // da transacao do kernel HTTP levava o vinculo, a resolucao e a auditoria.
      const product = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'X-Burger Duplo',
          priceCents: 3_290,
        },
      });
      const issue = await seedOrderBornProductIssue({
        externalId: '7847',
        productName: 'X-Burger Duplo',
      });
      const service = ifoodLikeReconciliationService();

      const result = await inHttpKernelTransaction(() =>
        service.mapIssue({
          tenantId,
          branchId,
          connectionId,
          issueId: issue.id,
          localEntityId: product.id,
          confirm: '7847',
          actorId: 'operator-1',
          reason: 'Vincular item do pedido iFood ao produto local.',
        }),
      );

      expect(result.assessment).toBeNull();
      // Tudo abaixo e lido DEPOIS do commit da transacao do kernel.
      await expect(
        prisma.integrationMapping.findFirstOrThrow({
          where: {
            connectionId,
            externalEntityType: IntegrationEntityType.PRODUCT,
            externalId: '7847',
            archivedAt: null,
          },
        }),
      ).resolves.toMatchObject({
        localEntityType: 'Product',
        localEntityId: product.id,
        externalNameKey: productNameKey('X-Burger Duplo'),
      });
      await expect(
        prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: { id: issue.id, tenantId },
        }),
      ).resolves.toMatchObject({
        status: 'RESOLVED',
        resolvedBy: 'operator-1',
      });
      await expect(
        prisma.auditLog.findFirstOrThrow({
          where: { tenantId, action: 'integration.mapping.resolved' },
        }),
      ).resolves.toMatchObject({
        userId: 'operator-1',
        entity: 'IntegrationMapping',
      });
      await expect(
        prisma.integrationReconciliationAssessment.count({
          where: { connectionId },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'keeps refusing the full reconciliation for a DELTA adapter without baseline',
    async () => {
      const service = ifoodLikeReconciliationService();

      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).rejects.toThrow(
        'O adapter nao declarou streams de baseline reconciliaveis.',
      );
      await expect(
        prisma.integrationReconciliationAssessment.count({
          where: { connectionId },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'still reconciles inside the HTTP kernel transaction when the adapter has a baseline',
    async () => {
      const localProduct = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Produto com baseline',
          sku: 'MAP-002',
          priceCents: 1_000,
        },
      });
      await seedExternalRecord({
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'external-product-kernel',
        checksum: 'kernel-mapping-checksum',
        payload: { name: 'Produto com baseline' },
      });
      const service = reconciliationService(prisma);
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ gatePassed: false, missing: 1 });
      const issue =
        await prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: { connectionId, issueType: 'MAPPING_MISSING' },
        });

      await expect(
        inHttpKernelTransaction(() =>
          service.mapIssue({
            tenantId,
            branchId,
            connectionId,
            issueId: issue.id,
            localEntityId: localProduct.id,
            confirm: 'external-product-kernel',
            actorId: 'operator-1',
            reason: 'Vincular ao SKU validado na filial principal.',
          }),
        ),
      ).resolves.toMatchObject({
        mapping: { localEntityId: localProduct.id },
        assessment: { gatePassed: true, coverage: 1 },
      });
      await expect(
        prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: { id: issue.id, tenantId },
        }),
      ).resolves.toMatchObject({ status: 'RESOLVED' });
      await expect(
        prisma.integrationReconciliationAssessment.count({
          where: { connectionId },
        }),
      ).resolves.toBe(2);
    },
  );

  /**
   * Topologia REAL da rota: `@RequireTransactionalMutations('integration')`
   * faz o kernel HTTP de idempotencia abrir UMA transacao e rodar o handler
   * dentro de `runWithTransaction`. Todo `$transaction` do servico vira o
   * mesmo `tx` — um throw depois das escritas desfaz tudo.
   */
  function inHttpKernelTransaction<T>(operation: () => Promise<T>) {
    return prisma.$transaction(
      (tx) => prisma.runWithTransaction(tx, operation),
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  /** Registro com o contrato de stream do iFood: DELTA e sem baseline. */
  function ifoodLikeReconciliationService() {
    return new IntegrationReconciliationService(prisma, {
      get: jest.fn().mockReturnValue({
        provider: 'ifood',
        contractVersion: 1,
        mode: 'READ_ONLY',
        streams: ['orders'],
        baselineStreams: [],
        streamContracts: [
          { stream: 'orders', mode: 'DELTA', entityTypes: ['ORDER'] },
        ],
      }),
    } as never);
  }

  /** Mesma forma que `raiseProductMappingIssues` grava ao ler um pedido. */
  function seedOrderBornProductIssue(input: {
    externalId: string;
    productName: string;
  }) {
    return prisma.integrationReconciliationIssue.create({
      data: {
        tenantId,
        branchId,
        connectionId,
        executionRevision: 1,
        issueKey: `PRODUCT_MAPPING_MISSING:${input.externalId}`,
        issueType: 'MAPPING_MISSING',
        severity: 'WARNING',
        entityType: IntegrationEntityType.PRODUCT,
        externalId: input.externalId,
        expected: {
          productName: input.productName,
          mappableByReference: true,
        },
        actual: {
          externalOrderId: `ifood-order-${input.externalId}`,
          quantity: 1,
        },
      },
    });
  }

  function seedExternalRecord(input: {
    entityType: IntegrationEntityType;
    externalId: string;
    checksum: string;
    adapterVersion?: number;
    executionRevision?: number;
    operation?: IntegrationRecordOperation;
    sourceUpdatedAt?: Date;
    ingestedAt?: Date;
    committedAt?: Date;
    payload?: Record<string, unknown>;
  }) {
    return prisma.integrationExternalRecord.create({
      data: {
        tenantId,
        branchId,
        connectionId,
        entityType: input.entityType,
        externalId: input.externalId,
        operation: input.operation ?? IntegrationRecordOperation.UPSERT,
        adapterVersion: input.adapterVersion ?? 1,
        executionRevision: input.executionRevision ?? 1,
        schemaVersion: 1,
        payload: input.payload ?? { name: input.externalId },
        checksum: input.checksum,
        sourceUpdatedAt: input.sourceUpdatedAt,
        ingestedAt: input.ingestedAt,
        committedAt:
          input.committedAt ??
          input.sourceUpdatedAt ??
          input.ingestedAt ??
          new Date(),
      },
    });
  }

  function seedCompletedBaseline(input: {
    adapterVersion: number;
    executionRevision: number;
  }) {
    return prisma.integrationSyncRun.create({
      data: {
        tenantId,
        branchId,
        connectionId,
        stream: 'fixture',
        trigger: 'integration-test-baseline',
        adapterVersion: input.adapterVersion,
        executionRevision: input.executionRevision,
        status: IntegrationSyncRunStatus.SUCCEEDED,
        pagesProcessed: 1,
        sourceExhausted: true,
        startedAt: new Date('2026-07-14T10:59:00.000Z'),
        finishedAt: new Date('2026-07-14T11:00:00.000Z'),
      },
    });
  }

  async function processPendingAsScheduler(service: IntegrationSyncService) {
    // Replay/checkpoint de uma conexao: a eleicao global de outras fixtures
    // nao faz parte desta prova. O drain da conexao capturada continua real.
    const scope = { tenantId, connectionId };
    const scopedDrain = jest.spyOn(service, 'drainConnectionNow');
    const scopedSweep = jest
      .spyOn(service, 'drainDueConnections')
      .mockImplementation(async (nowValue = new Date()) => {
        const drained = await service.drainConnectionNow(
          scope.connectionId,
          scope.tenantId,
          nowValue,
        );
        return { drained: drained ? 1 : 0, connections: 1 };
      });
    resetSystemScopeAudits();
    const result = await fixture.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        subject: 'integration.sync',
        reason:
          'Executar o scheduler global de sincronizacao no gate PostgreSQL',
      },
      () => service.processPending(1),
    );
    expect(scopedSweep).toHaveBeenCalledTimes(1);
    expect(scopedDrain.mock.calls).toEqual([
      [scope.connectionId, scope.tenantId, expect.any(Date)],
    ]);
    await expect(scopedSweep.mock.results[0].value).resolves.toEqual({
      drained: 1,
      connections: 1,
    });
    expect(readSystemScopeAudits()).toContainEqual({
      name: 'background-job-execution',
      owner: 'BackgroundJobProcessor.process',
      subject: 'integration.sync',
      reason: 'Executar o scheduler global de sincronizacao no gate PostgreSQL',
      count: 1,
    });
    return result;
  }
});

function replayService(prisma: PrismaService, pull: jest.Mock = jest.fn()) {
  const connections = {
    findScoped: (tenantId: string, branchId: string, publicId: string) =>
      prisma.integrationConnection.findFirstOrThrow({
        where: { tenantId, branchId, publicId },
      }),
    assertConnectionSecretScope: jest.fn(),
    assertConnectionExecutionPolicy: jest.fn(),
    context: jest.fn().mockReturnValue({}),
  };
  const registry = {
    get: jest.fn().mockReturnValue({
      provider: 'fixture-br-pos',
      contractVersion: 1,
      mode: 'SHADOW_READ_ONLY',
      streams: ['orders'],
      baselineStreams: ['orders'],
      streamContracts: [
        {
          stream: 'orders',
          mode: 'SNAPSHOT',
          entityTypes: ['ORDER'],
        },
      ],
      pull,
    }),
  };
  const entitlements = {
    resolveMany: jest
      .fn()
      .mockResolvedValue([
        { capability: 'integrations.connections.max', enabled: true },
      ]),
  };
  return new IntegrationSyncService(
    prisma,
    connections as never,
    registry as never,
    entitlements as never,
  );
}

function reconciliationService(prisma: PrismaService) {
  return new IntegrationReconciliationService(prisma, {
    get: jest.fn().mockReturnValue({
      provider: 'fixture-br-pos',
      contractVersion: 1,
      streams: ['fixture'],
      baselineStreams: ['fixture'],
      streamContracts: [
        {
          stream: 'fixture',
          mode: 'SNAPSHOT',
          entityTypes: [
            'PRODUCT',
            'ORDER',
            'ORDER_ITEM',
            'PAYMENT',
            'FISCAL_DOCUMENT',
          ],
        },
      ],
    }),
  } as never);
}

function configService(connectionString: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}

function archiveWinningDeletes(
  prisma: PrismaService,
  input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    externalId: string;
  },
) {
  return prisma.$transaction((tx) =>
    archiveMappingsForWinningDeletes(tx, {
      connection: {
        id: input.connectionId,
        tenantId: input.tenantId,
        branchId: input.branchId,
      },
      adapterVersion: 1,
      executionRevision: 1,
      identities: [
        {
          entityType: IntegrationEntityType.PRODUCT,
          externalId: input.externalId,
        },
      ],
    }),
  );
}
