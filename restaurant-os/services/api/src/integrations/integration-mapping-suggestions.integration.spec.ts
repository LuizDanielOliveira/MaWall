import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { IntegrationReconciliationService } from './integration-reconciliation.service';

describe('integration exact mapping suggestions', () => {
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let publicId: string;
  let productId: string;
  let issueId: string;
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
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    publicId = randomUUID();
    productId = randomUUID();
    issueId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Mapping suggestion tenant',
        slug: `mapping-suggestion-${randomUUID()}`,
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
      await prisma.product.create({
        data: {
          id: productId,
          tenantId,
          branchId,
          sku: 'SKU-EXACT-1',
          name: 'Produto exato',
          priceCents: 1_500,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId,
          tenantId,
          branchId,
          provider: 'fixture-br-pos',
          displayName: 'Fixture',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: {},
        },
      });
      await prisma.integrationExternalRecord.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          sourceStream: 'products',
          entityType: IntegrationEntityType.PRODUCT,
          externalId: 'external-product-1',
          operation: 'UPSERT',
          schemaVersion: 1,
          payload: {
            name: 'Produto exato',
            sku: 'SKU-EXACT-1',
            priceCents: 1_500,
          },
          checksum: 'a'.repeat(64),
          sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
          committedAt: new Date('2026-07-14T12:00:01.000Z'),
        },
      });
      await prisma.integrationReconciliationIssue.create({
        data: {
          id: issueId,
          tenantId,
          branchId,
          connectionId,
          executionRevision: 1,
          issueKey: 'mapping-missing:product:external-product-1',
          issueType: 'MAPPING_MISSING',
          severity: 'WARNING',
          entityType: IntegrationEntityType.PRODUCT,
          externalId: 'external-product-1',
          expected: {
            localEntityType: 'Product',
            sourceChecksum: 'a'.repeat(64),
          },
        },
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'recomputes and applies an exact SKU match atomically with audit',
    async () => {
      const service = subject();
      const suggestions = await service.mappingSuggestions(
        tenantId,
        branchId,
        connectionId,
      );
      expect(suggestions).toEqual([
        expect.objectContaining({
          issueId,
          entityType: 'PRODUCT',
          localEntityType: 'Product',
          localEntityId: productId,
          strategy: 'EXACT_SKU',
          confidence: 1,
        }),
      ]);

      const result = await service.applyMappingSuggestions({
        tenantId,
        branchId,
        connectionId,
        publicId,
        suggestionIds: suggestions.map(({ id }) => id),
        confirm: publicId,
        actorId: 'operator-1',
        reason: 'Aplicar correspondencia exata de SKU revisada.',
      });

      expect(result).toMatchObject({
        applied: 1,
        assessment: { reconciled: 1, drifted: 0 },
      });
      await expect(
        prisma.integrationMapping.findFirstOrThrow({
          where: { connectionId, archivedAt: null },
        }),
      ).resolves.toMatchObject({
        externalId: 'external-product-1',
        localEntityId: productId,
      });
      await expect(
        prisma.auditLog.findFirstOrThrow({
          where: {
            tenantId,
            entityId: connectionId,
            action: 'integration.mapping.bulk_resolved',
          },
        }),
      ).resolves.toMatchObject({ userId: 'operator-1' });

      await prisma.product.update({
        where: { id: productId },
        data: { priceCents: 1_999 },
      });
      await expect(
        service.reconcile(tenantId, branchId, connectionId),
      ).resolves.toMatchObject({ reconciled: 0, drifted: 1 });
      await expect(
        prisma.integrationReconciliationIssue.findFirstOrThrow({
          where: {
            connectionId,
            issueType: 'LOCAL_VALUE_DRIFT',
            status: 'OPEN',
          },
        }),
      ).resolves.toMatchObject({ externalId: 'external-product-1' });
    },
  );

  ti('does not suggest an ambiguous SKU', async () => {
    await prisma.product.create({
      data: {
        tenantId,
        branchId,
        sku: 'SKU-EXACT-1',
        name: 'Produto duplicado',
        priceCents: 1_500,
      },
    });
    await expect(
      subject().mappingSuggestions(tenantId, branchId, connectionId),
    ).resolves.toEqual([]);
  });

  ti(
    'does not offer two external identities for the same exact local target',
    async () => {
      await prisma.integrationExternalRecord.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          sourceStream: 'products',
          entityType: IntegrationEntityType.PRODUCT,
          externalId: 'external-product-2',
          operation: 'UPSERT',
          schemaVersion: 1,
          payload: {
            name: 'Produto exato duplicado na fonte',
            sku: 'SKU-EXACT-1',
            priceCents: 1_500,
          },
          checksum: 'b'.repeat(64),
          sourceUpdatedAt: new Date('2026-07-14T12:00:00.000Z'),
          committedAt: new Date('2026-07-14T12:00:02.000Z'),
        },
      });
      await prisma.integrationReconciliationIssue.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          executionRevision: 1,
          issueKey: 'mapping-missing:product:external-product-2',
          issueType: 'MAPPING_MISSING',
          severity: 'WARNING',
          entityType: IntegrationEntityType.PRODUCT,
          externalId: 'external-product-2',
          expected: {
            localEntityType: 'Product',
            sourceChecksum: 'b'.repeat(64),
          },
        },
      });

      await expect(
        subject().mappingSuggestions(tenantId, branchId, connectionId),
      ).resolves.toEqual([]);
    },
  );

  ti(
    'rejects a stale suggestion when the local target changes after review',
    async () => {
      const service = subject();
      const suggestions = await service.mappingSuggestions(
        tenantId,
        branchId,
        connectionId,
      );
      await prisma.product.update({
        where: { id: productId },
        data: { name: 'Produto alterado apos a revisao' },
      });

      await expect(
        service.applyMappingSuggestions({
          tenantId,
          branchId,
          connectionId,
          publicId,
          suggestionIds: suggestions.map(({ id }) => id),
          confirm: publicId,
          actorId: 'operator-1',
          reason: 'Revisao que ficou obsoleta antes da aplicacao.',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        prisma.integrationMapping.count({ where: { connectionId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.auditLog.count({
          where: {
            tenantId,
            action: 'integration.mapping.bulk_resolved',
          },
        }),
      ).resolves.toBe(0);
      await expect(
        prisma.integrationReconciliationIssue.findUniqueOrThrow({
          where: { id: issueId },
        }),
      ).resolves.toMatchObject({ status: 'OPEN' });
    },
  );

  ti(
    'rolls the mapping, issue and audit back when post-apply reconciliation fails',
    async () => {
      const service = subject();
      const suggestions = await service.mappingSuggestions(
        tenantId,
        branchId,
        connectionId,
      );
      jest
        .spyOn(service, 'reconcile')
        .mockRejectedValueOnce(new Error('forced reconciliation failure'));

      await expect(
        service.applyMappingSuggestions({
          tenantId,
          branchId,
          connectionId,
          publicId,
          suggestionIds: suggestions.map(({ id }) => id),
          confirm: publicId,
          actorId: 'operator-1',
          reason: 'Validar rollback integral do lote de mapeamento.',
        }),
      ).rejects.toThrow('forced reconciliation failure');
      await expect(
        prisma.integrationMapping.count({ where: { connectionId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.auditLog.count({
          where: {
            tenantId,
            action: 'integration.mapping.bulk_resolved',
          },
        }),
      ).resolves.toBe(0);
      await expect(
        prisma.integrationReconciliationIssue.findUniqueOrThrow({
          where: { id: issueId },
        }),
      ).resolves.toMatchObject({ status: 'OPEN', resolvedAt: null });
    },
  );

  function subject() {
    return new IntegrationReconciliationService(prisma, {
      get: jest.fn().mockReturnValue({
        provider: 'fixture-br-pos',
        contractVersion: 1,
        streams: ['products'],
        baselineStreams: ['products'],
        streamContracts: [
          {
            stream: 'products',
            mode: 'SNAPSHOT',
            entityTypes: ['PRODUCT'],
          },
        ],
      }),
    } as never);
  }
});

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
