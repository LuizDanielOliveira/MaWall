import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { IntegrationConnectionStatus, IntegrationMode } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { canonicalChecksum } from './fiscal-projection';
import { IntegrationAdapterError } from './contracts/integration-adapter';
import {
  IntegrationSyncService,
  WEBHOOK_RECEIPT_MAX_ATTEMPTS,
} from './integration-sync.service';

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

  /**
   * 202 imediato com recibo duravel (P1-4): o claim diferido grava o corpo
   * e o processador do scheduler faz o resto. Estes testes provam, contra o
   * Postgres real, as tres propriedades que a rota do parceiro passa a
   * depender: o 202 sai ANTES de qualquer GET ao parceiro; um crash entre o
   * claim e o processamento nao perde o evento; a dedupe por
   * `providerEventId` continua valendo nos dois lados do 202.
   */
  describe('claim diferido e processador assincrono (P1-4)', () => {
    ti(
      'o claim diferido devolve antes do parser e o processador fecha o recibo',
      async () => {
        const body = [canonicalProduct('product-deferred')];
        const handleWebhook = jest.fn(
          (_context: unknown, input: { body: unknown }) =>
            Promise.resolve(input.body),
        );
        const service = subject({ handleWebhook });

        await expect(
          service.receiveWebhook({
            ...request('event-deferred', body),
            headers: { 'content-type': 'application/json' },
            verifiedAdapterVersion: 1,
            verifiedExecutionRevision: 1,
            verifiedWebhookSecretRevision: 0,
            source: 'PARTNER',
            defer: true,
          }),
        ).resolves.toMatchObject({ duplicate: false, deferred: true });

        // Nenhum GET ao parceiro antes do 202: o parser nao rodou.
        expect(handleWebhook).not.toHaveBeenCalled();
        const claimed = await prisma.integrationWebhookReceipt.findFirstOrThrow(
          {
            where: { connectionId, providerEventId: 'event-deferred' },
          },
        );
        expect(claimed).toMatchObject({
          status: 'PROCESSING',
          attempts: 1,
          source: 'PARTNER',
          payload: body,
          headers: { 'content-type': 'application/json' },
        });
        expect(claimed.leaseToken).not.toBeNull();
        // Lease ja vencido = "pronto para o processador".
        expect(claimed.leaseUntil!.getTime()).toBeLessThanOrEqual(Date.now());
        await expect(
          prisma.integrationExternalRecord.count({ where: { connectionId } }),
        ).resolves.toBe(0);

        await expect(service.processWebhookReceipts()).resolves.toEqual([
          { id: claimed.id, outcome: 'PROCESSED' },
        ]);

        expect(handleWebhook).toHaveBeenCalledTimes(1);
        expect(handleWebhook).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            providerEventId: 'event-deferred',
            headers: { 'content-type': 'application/json' },
            body,
          }),
        );
        await expect(
          prisma.integrationWebhookReceipt.findUniqueOrThrow({
            where: { id: claimed.id },
          }),
        ).resolves.toMatchObject({
          status: 'PROCESSED',
          attempts: 2,
          leaseToken: null,
          leaseUntil: null,
          // O corpo ja virou registro: o recibo volta a ser minimizado.
          payload: null,
          headers: null,
        });
        await expect(
          prisma.integrationExternalRecord.count({
            where: { connectionId, externalId: 'product-deferred' },
          }),
        ).resolves.toBe(1);
        // Segundo tick: nada a fazer.
        await expect(service.processWebhookReceipts()).resolves.toEqual([]);
      },
    );

    ti(
      'crash entre o claim e o processamento: o recibo continua processavel',
      async () => {
        // O processo que respondeu 202 morreu antes do tick (ou no meio do
        // processamento, com o lease do processador ainda valido). O que
        // sobra no banco e um PROCESSING com payload; outro processo, mais
        // tarde, precisa conseguir fecha-lo SEM nova entrega do parceiro.
        const body = [canonicalProduct('product-after-202-crash')];
        await prisma.integrationWebhookReceipt.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            adapterVersion: 1,
            executionRevision: 1,
            webhookSecretRevision: 0,
            providerEventId: 'event-after-202-crash',
            bodyHash: canonicalChecksum(body),
            source: 'PARTNER',
            status: 'PROCESSING',
            attempts: 2,
            leaseToken: 'dead-processor-lease',
            leaseUntil: new Date(Date.now() - 1_000),
            payload: body,
            headers: {},
          },
        });

        const processed = await subject().processWebhookReceipts();

        expect(processed).toEqual([
          { id: expect.any(String), outcome: 'PROCESSED' },
        ]);
        await expect(
          prisma.integrationWebhookReceipt.findFirstOrThrow({
            where: { connectionId, providerEventId: 'event-after-202-crash' },
          }),
        ).resolves.toMatchObject({
          status: 'PROCESSED',
          attempts: 3,
          payload: null,
        });
        await expect(
          prisma.integrationExternalRecord.count({
            where: { connectionId, externalId: 'product-after-202-crash' },
          }),
        ).resolves.toBe(1);
      },
    );

    ti(
      'lease do processador ainda valido: outro tick NAO rouba o recibo',
      async () => {
        const body = [canonicalProduct('product-in-flight')];
        await prisma.integrationWebhookReceipt.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            adapterVersion: 1,
            executionRevision: 1,
            webhookSecretRevision: 0,
            providerEventId: 'event-in-flight',
            bodyHash: canonicalChecksum(body),
            source: 'PARTNER',
            status: 'PROCESSING',
            attempts: 2,
            leaseToken: 'live-processor-lease',
            leaseUntil: new Date(Date.now() + 60_000),
            payload: body,
            headers: {},
          },
        });

        await expect(subject().processWebhookReceipts()).resolves.toEqual([]);
        await expect(
          prisma.integrationExternalRecord.count({ where: { connectionId } }),
        ).resolves.toBe(0);
      },
    );

    ti('recibo legado (sem payload) fica fora do processador', async () => {
      await prisma.integrationWebhookReceipt.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          adapterVersion: 1,
          executionRevision: 1,
          webhookSecretRevision: 0,
          providerEventId: 'event-legacy',
          bodyHash: 'legacy',
          status: 'PROCESSING',
          attempts: 1,
          leaseToken: 'legacy-lease',
          leaseUntil: new Date(Date.now() - 1_000),
        },
      });

      await expect(subject().processWebhookReceipts()).resolves.toEqual([]);
      await expect(
        prisma.integrationWebhookReceipt.findFirstOrThrow({
          where: { connectionId, providerEventId: 'event-legacy' },
        }),
      ).resolves.toMatchObject({ status: 'PROCESSING', attempts: 1 });
    });

    ti(
      'dedupe por providerEventId vale antes e depois do processamento',
      async () => {
        const body = [canonicalProduct('product-dedupe')];
        const service = subject();
        const deferred = () =>
          service.receiveWebhook({
            ...request('event-dedupe', body),
            verifiedAdapterVersion: 1,
            verifiedExecutionRevision: 1,
            verifiedWebhookSecretRevision: 0,
            source: 'PARTNER',
            defer: true,
          });

        await expect(deferred()).resolves.toMatchObject({
          duplicate: false,
          deferred: true,
        });
        // Redelivery ANTES do tick: o recibo ja e duravel — 202, sem novo claim.
        await expect(deferred()).resolves.toMatchObject({
          duplicate: true,
          inFlight: true,
          durable: true,
        });
        await expect(
          prisma.integrationWebhookReceipt.findFirstOrThrow({
            where: { connectionId, providerEventId: 'event-dedupe' },
          }),
        ).resolves.toMatchObject({ attempts: 1 });

        await expect(service.processWebhookReceipts()).resolves.toHaveLength(1);
        // Redelivery DEPOIS: processado, nada a fazer.
        await expect(deferred()).resolves.toMatchObject({
          duplicate: true,
          inFlight: false,
        });
        await expect(
          prisma.integrationWebhookReceipt.count({
            where: { connectionId, providerEventId: 'event-dedupe' },
          }),
        ).resolves.toBe(1);
        await expect(
          prisma.integrationExternalRecord.count({
            where: { connectionId, externalId: 'product-dedupe' },
          }),
        ).resolves.toBe(1);
      },
    );

    ti(
      '404 do detalhe: reagenda 1 s, 2 s, 4 s e depois deixa FAILED para o polling',
      async () => {
        // Antes (W7): o 404 virava `records: []` e o recibo fechava PROCESSED
        // em silencio — um pedido confirmado ao parceiro que o PDV nunca viu.
        const body = [canonicalProduct('product-404')];
        const handleWebhook = jest.fn(() =>
          Promise.reject(
            new IntegrationAdapterError(
              'IFOOD_ORDER_DETAIL_UNAVAILABLE',
              'Detalhe do pedido respondeu 404.',
              true,
            ),
          ),
        );
        const service = subject({ handleWebhook });
        await service.receiveWebhook({
          ...request('event-404', body),
          verifiedAdapterVersion: 1,
          verifiedExecutionRevision: 1,
          verifiedWebhookSecretRevision: 0,
          source: 'PARTNER',
          defer: true,
        });
        const where = { connectionId, providerEventId: 'event-404' };

        const expectedDelays = [1_000, 2_000, 4_000];
        for (const [index, delayMs] of expectedDelays.entries()) {
          const before = Date.now();
          await expect(service.processWebhookReceipts()).resolves.toEqual([
            { id: expect.any(String), outcome: 'RESCHEDULED' },
          ]);
          const receipt =
            await prisma.integrationWebhookReceipt.findFirstOrThrow({
              where,
            });
          expect(receipt).toMatchObject({
            status: 'PROCESSING',
            attempts: index + 2,
            errorCode: 'IFOOD_ORDER_DETAIL_UNAVAILABLE',
          });
          expect(receipt.payload).toEqual(body);
          expect(receipt.leaseUntil!.getTime()).toBeGreaterThanOrEqual(
            before + delayMs,
          );
          expect(receipt.leaseUntil!.getTime()).toBeLessThan(
            before + delayMs + 5_000,
          );
          // Lease no futuro: o tick seguinte nao o pega...
          await expect(service.processWebhookReceipts()).resolves.toEqual([]);
          // ...ate vencer (encurtado aqui para o teste nao dormir).
          await prisma.integrationWebhookReceipt.updateMany({
            where: { ...where, tenantId },
            data: { leaseUntil: new Date(Date.now() - 1) },
          });
        }

        await expect(service.processWebhookReceipts()).resolves.toEqual([
          { id: expect.any(String), outcome: 'FAILED' },
        ]);
        await expect(
          prisma.integrationWebhookReceipt.findFirstOrThrow({ where }),
        ).resolves.toMatchObject({
          status: 'FAILED',
          attempts: WEBHOOK_RECEIPT_MAX_ATTEMPTS,
          errorCode: 'IFOOD_ORDER_DETAIL_UNAVAILABLE',
          leaseToken: null,
          leaseUntil: null,
          payload: null,
        });
        expect(handleWebhook).toHaveBeenCalledTimes(4);
        await expect(
          prisma.integrationExternalRecord.count({ where: { connectionId } }),
        ).resolves.toBe(0);

        // Redelivery do parceiro depois do FAILED reabre o recibo com corpo
        // fresco (a outra saida e o polling).
        await expect(
          service.receiveWebhook({
            ...request('event-404', body),
            verifiedAdapterVersion: 1,
            verifiedExecutionRevision: 1,
            verifiedWebhookSecretRevision: 0,
            source: 'PARTNER',
            defer: true,
          }),
        ).resolves.toMatchObject({ duplicate: false, deferred: true });
        await expect(
          prisma.integrationWebhookReceipt.findFirstOrThrow({ where }),
        ).resolves.toMatchObject({ status: 'PROCESSING', errorCode: null });
      },
    );

    ti(
      'erro permanente do parser fecha FAILED de imediato, com payload limpo',
      async () => {
        const body = [canonicalProduct('product-permanent')];
        const service = subject({
          handleWebhook: jest.fn(() =>
            Promise.reject(
              new IntegrationAdapterError(
                'IFOOD_ORDER_INVALID',
                'Corpo invalido.',
              ),
            ),
          ),
        });
        await service.receiveWebhook({
          ...request('event-permanent', body),
          verifiedAdapterVersion: 1,
          verifiedExecutionRevision: 1,
          verifiedWebhookSecretRevision: 0,
          source: 'PARTNER',
          defer: true,
        });

        await expect(service.processWebhookReceipts()).resolves.toEqual([
          { id: expect.any(String), outcome: 'FAILED' },
        ]);
        await expect(
          prisma.integrationWebhookReceipt.findFirstOrThrow({
            where: { connectionId, providerEventId: 'event-permanent' },
          }),
        ).resolves.toMatchObject({
          status: 'FAILED',
          attempts: 2,
          errorCode: 'IFOOD_ORDER_INVALID',
          payload: null,
        });
      },
    );
  });

  function subject(
    overrides: {
      handleWebhook?: (
        context: unknown,
        input: { body: unknown },
      ) => Promise<unknown>;
    } = {},
  ) {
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
        handleWebhook:
          overrides.handleWebhook ??
          ((_context: unknown, input: { body: unknown }) =>
            Promise.resolve(input.body)),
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
