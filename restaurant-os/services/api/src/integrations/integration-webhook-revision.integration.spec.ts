import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { IntegrationConnectionStatus, IntegrationMode } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { canonicalChecksum } from './fiscal-projection';
import { IntegrationSyncService } from './integration-sync.service';

describe('integration webhook revision and contract', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let publicId: string;

  function ti(name: string, callback: () => Promise<void>) {
    it(name, () => tenantContext.runWithTenant(tenantId, callback));
  }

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
    tenantContext = new TenantContextService();
    prisma = new PrismaService(configService(connectionString), tenantContext);
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    publicId = randomUUID();
    await tenantContext.runWithTenant(tenantId, async () => {
      await tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Criar tenant global da fixture no banco descartavel',
        },
        () =>
          prisma.tenant.create({
            data: {
              id: tenantId,
              name: 'Webhook revision tenant',
              slug: `webhook-revision-${randomUUID()}`,
            },
          }),
      );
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
          provider: 'webhook-products',
          displayName: 'Webhook products',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: {},
        },
      });
    });
  });

  afterEach(async () => {
    await tenantContext.runWithTenant(tenantId, async () => {
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'deduplicates within a revision and permits the same event id after HMAC rotation',
    async () => {
      const service = subject();
      const body = [canonicalProduct('product-1')];
      const first = await service.receiveWebhook({
        ...request('event-1', body),
        verifiedAdapterVersion: 1,
        verifiedExecutionRevision: 1,
        verifiedWebhookSecretRevision: 0,
      });
      expect(first).toMatchObject({ duplicate: false, persisted: 1 });
      await expect(
        service.receiveWebhook({
          ...request('event-1', body),
          verifiedAdapterVersion: 1,
          verifiedExecutionRevision: 1,
          verifiedWebhookSecretRevision: 0,
        }),
      ).resolves.toMatchObject({ duplicate: true, inFlight: false });

      await prisma.integrationConnection.update({
        where: { id: connectionId },
        data: { webhookSecretRef: 'scoped-secret-v2' },
      });
      const rotated = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: connectionId },
      });
      expect(rotated).toMatchObject({
        executionRevision: 1,
        webhookSecretRevision: 1,
        status: 'ACTIVE',
      });
      await expect(
        service.receiveWebhook({
          ...request('event-1', body),
          verifiedAdapterVersion: 1,
          verifiedExecutionRevision: 1,
          verifiedWebhookSecretRevision: 1,
        }),
      ).resolves.toMatchObject({ duplicate: false, persisted: 0 });
      await expect(
        prisma.integrationWebhookReceipt.count({
          where: { connectionId, providerEventId: 'event-1' },
        }),
      ).resolves.toBe(2);
      await expect(
        prisma.integrationExternalRecord.count({ where: { connectionId } }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'reclaims an expired receipt after crash and processes the replay once',
    async () => {
      const body = [canonicalProduct('product-after-crash')];
      await prisma.integrationWebhookReceipt.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          adapterVersion: 1,
          executionRevision: 1,
          webhookSecretRevision: 0,
          providerEventId: 'event-after-crash',
          bodyHash: canonicalChecksum(body),
          source: 'PARTNER',
          status: 'PROCESSING',
          attempts: 1,
          leaseToken: 'dead-process-lease',
          leaseUntil: new Date(Date.now() - 1_000),
        },
      });

      await expect(
        subject().receiveWebhook({
          ...request('event-after-crash', body),
          verifiedAdapterVersion: 1,
          verifiedExecutionRevision: 1,
          verifiedWebhookSecretRevision: 0,
        }),
      ).resolves.toMatchObject({ duplicate: false, persisted: 1 });

      await expect(
        prisma.integrationWebhookReceipt.findFirstOrThrow({
          where: { connectionId, providerEventId: 'event-after-crash' },
        }),
      ).resolves.toMatchObject({
        status: 'PROCESSED',
        attempts: 2,
        leaseToken: null,
        leaseUntil: null,
      });
      await expect(
        prisma.integrationExternalRecord.count({
          where: { connectionId, externalId: 'product-after-crash' },
        }),
      ).resolves.toBe(1);
    },
  );

  ti('rejects an entity outside the adapter manifest atomically', async () => {
    const service = subject();
    await expect(
      service.receiveWebhook({
        ...request('event-invalid', [
          canonicalProduct('product-allowed'),
          {
            entityType: 'PAYMENT',
            externalId: 'payment-forbidden',
            operation: 'UPSERT',
            schemaVersion: 1,
            payload: {
              method: 'PIX',
              status: 'PAID',
              amountCents: 1_500,
            },
          },
        ]),
        verifiedAdapterVersion: 1,
        verifiedExecutionRevision: 1,
        verifiedWebhookSecretRevision: 0,
      }),
    ).rejects.toMatchObject({
      code: 'INTEGRATION_WEBHOOK_ENTITY_TYPE_VIOLATION',
    });
    await expect(
      prisma.integrationExternalRecord.count({ where: { connectionId } }),
    ).resolves.toBe(0);
    await expect(
      prisma.integrationWebhookReceipt.findFirstOrThrow({
        where: { connectionId, providerEventId: 'event-invalid' },
      }),
    ).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'INTEGRATION_WEBHOOK_ENTITY_TYPE_VIOLATION',
    });
  });

  function subject() {
    const connections = {
      findScoped: () =>
        prisma.integrationConnection.findFirstOrThrow({
          where: { tenantId, branchId, publicId },
        }),
      assertConnectionSecretScope: jest.fn(),
      assertConnectionExecutionPolicy: jest.fn(),
      context: jest.fn().mockReturnValue({}),
    };
    const registry = {
      get: jest.fn().mockReturnValue({
        provider: 'webhook-products',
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
        handleWebhook: (_context: unknown, input: { body: unknown }) =>
          Promise.resolve(input.body),
      }),
    };
    return new IntegrationSyncService(
      prisma,
      connections as never,
      registry as never,
      {
        resolveMany: jest
          .fn()
          .mockResolvedValue([
            { capability: 'integrations.connections.max', enabled: true },
          ]),
      } as never,
    );
  }

  function request(providerEventId: string, body: unknown) {
    return { tenantId, branchId, publicId, providerEventId, headers: {}, body };
  }
});

function canonicalProduct(externalId: string) {
  return {
    entityType: 'PRODUCT',
    externalId,
    operation: 'UPSERT',
    schemaVersion: 1,
    payload: { name: 'Produto webhook', sku: 'WEBHOOK-1', priceCents: 1_500 },
  };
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
