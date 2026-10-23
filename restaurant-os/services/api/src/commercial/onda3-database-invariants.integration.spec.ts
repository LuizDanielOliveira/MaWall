import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import { CommercialProvisioningService } from './commercial-provisioning.service';
import { BillingService } from './billing.service';
import { FixtureBrPosAdapter } from '../integrations/adapters/fixture-br-pos.adapter';
import { IntegrationSyncService } from '../integrations/integration-sync.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { EntitlementsService } from './entitlements.service';
import { ResourceCapacityService } from './resource-capacity.service';

describe('Onda 3 database invariants', () => {
  let client: Client;
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  const tenantHarness = new TenantIntegrationHarness();
  const pti = (
    name: string,
    callback: (scopedTenantId: string) => void | Promise<void>,
  ) => {
    it(name, () => {
      const scopedTenantId = randomUUID();
      return tenantHarness
        .createTenant(prisma, {
          data: {
            id: scopedTenantId,
            name: 'Onda 3 Prisma invariant tenant',
            slug: `onda3-prisma-${randomUUID()}`,
          },
        })
        .then(() =>
          tenantHarness.runInTenant(scopedTenantId, () =>
            callback(scopedTenantId),
          ),
        );
    });
  };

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
    const url = new URL(connectionString);
    url.searchParams.delete('schema');
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    // Banco descartavel proprio: as tabelas nascem no `public` dele, e a URL ja
    // aponta para o banco certo. Fixar search_path num nome de schema que nao
    // existe mais deixaria a conexao cega para as proprias tabelas.
    await client.query(`SET search_path TO public`);
    prisma = tenantHarness.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO "Tenant" ("id", "name", "slug", "updatedAt")
       VALUES ($1, 'Onda 3 invariant tenant', $2, NOW())`,
      [tenantId, `onda3-${randomUUID()}`],
    );
    await client.query(
      `INSERT INTO "Branch" ("id", "tenantId", "name", "slug", "updatedAt")
       VALUES ($1, $2, 'Principal', $3, NOW())`,
      [branchId, tenantId, `branch-${randomUUID()}`],
    );
    await client.query(
      `INSERT INTO "IntegrationConnection"
         ("id", "publicId", "tenantId", "branchId", "provider", "displayName", "config", "updatedAt")
       VALUES ($1, $2, $3, $4, 'fixture-br-pos', 'Fixture', '{}'::jsonb, NOW())`,
      [connectionId, randomUUID(), tenantId, branchId],
    );
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await client.query('ROLLBACK');
  });

  afterAll(async () => {
    if (client) await client.end();
    if (prisma) await prisma.onModuleDestroy();
  });

  it('rejects RUNNING sync runs without a complete lease', async () => {
    await expect(
      client.query(
        `INSERT INTO "IntegrationSyncRun"
           ("id", "tenantId", "branchId", "connectionId", "stream", "trigger", "status", "attempts", "updatedAt")
         VALUES ($1, $2, $3, $4, 'orders', 'test', 'RUNNING', 1, NOW())`,
        [randomUUID(), tenantId, branchId, connectionId],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'IntegrationSyncRun_state_check',
    });
  });

  it('separates source, operational tuning and webhook-secret revisions', async () => {
    const snapshot = () =>
      client.query<{
        executionRevision: number;
        reconciliationRevision: number;
        webhookSecretRevision: number;
      }>(
        `SELECT "executionRevision", "reconciliationRevision", "webhookSecretRevision"
         FROM "IntegrationConnection" WHERE "id" = $1`,
        [connectionId],
      );
    const initial = (await snapshot()).rows[0];

    await client.query(
      `UPDATE "IntegrationConnection"
       SET "config" = '{"syncPageSize":100,"syncMaxPages":10}'::jsonb,
           "updatedAt" = NOW()
       WHERE "id" = $1`,
      [connectionId],
    );
    expect((await snapshot()).rows[0]).toEqual(initial);

    await client.query(
      `UPDATE "IntegrationConnection"
       SET "webhookSecretRef" = 'scoped-secret-ref', "updatedAt" = NOW()
       WHERE "id" = $1`,
      [connectionId],
    );
    expect((await snapshot()).rows[0]).toEqual({
      ...initial,
      webhookSecretRevision: initial.webhookSecretRevision + 1,
    });

    await client.query(
      `UPDATE "IntegrationConnection"
       SET "config" = '{"syncPageSize":100,"sourceRef":"source-v2"}'::jsonb,
           "updatedAt" = NOW()
       WHERE "id" = $1`,
      [connectionId],
    );
    expect((await snapshot()).rows[0]).toEqual({
      executionRevision: initial.executionRevision + 1,
      reconciliationRevision: initial.reconciliationRevision + 1,
      webhookSecretRevision: initial.webhookSecretRevision + 1,
    });
  });

  it('enforces scoped polymorphic IntegrationMapping targets on insert and update', async () => {
    const productId = randomUUID();
    const orderId = randomUUID();
    const orderItemId = randomUUID();
    const billId = randomUUID();
    const paymentId = randomUUID();
    const otherBranchId = randomUUID();
    const foreignProductId = randomUUID();
    await client.query(
      `INSERT INTO "Branch" ("id", "tenantId", "name", "slug", "updatedAt")
       VALUES ($1, $2, 'Outra filial', $3, NOW())`,
      [otherBranchId, tenantId, `other-${randomUUID()}`],
    );
    await client.query(
      `INSERT INTO "Product" ("id", "tenantId", "branchId", "name", "priceCents", "updatedAt")
       VALUES
         ($1, $2, $3, 'Produto local', 1000, NOW()),
         ($4, $2, $5, 'Produto de outra filial', 1000, NOW())`,
      [productId, tenantId, branchId, foreignProductId, otherBranchId],
    );
    await client.query(
      `INSERT INTO "Order" ("id", "tenantId", "branchId", "channel", "createdBy", "updatedAt")
       VALUES ($1, $2, $3, 'COUNTER', 'integration-test', NOW())`,
      [orderId, tenantId, branchId],
    );
    await client.query(
      `INSERT INTO "OrderItem"
         ("id", "tenantId", "branchId", "orderId", "productId", "quantity", "unitPriceCents", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 1, 1000, NOW())`,
      [orderItemId, tenantId, branchId, orderId, productId],
    );
    await client.query(
      `INSERT INTO "Bill" ("id", "tenantId", "branchId", "orderId", "channel", "updatedAt")
       VALUES ($1, $2, $3, $4, 'COUNTER', NOW())`,
      [billId, tenantId, branchId, orderId],
    );
    await client.query(
      `INSERT INTO "ExternalPaymentRecord"
         ("id", "tenantId", "branchId", "billId", "method", "amountCents", "tenderedCents", "createdBy")
       VALUES ($1, $2, $3, $4, 'CASH', 1000, 1000, 'integration-test')`,
      [paymentId, tenantId, branchId, billId],
    );

    const mappingIds = Array.from({ length: 4 }, () => randomUUID());
    await expect(
      client.query(
        `INSERT INTO "IntegrationMapping"
           ("id", "tenantId", "branchId", "connectionId", "externalEntityType", "externalId",
            "localEntityType", "localEntityId", "updatedAt")
         VALUES
           ($1, $5, $6, $7, 'PRODUCT', 'product-1', 'Product', $8, NOW()),
           ($2, $5, $6, $7, 'ORDER', 'order-1', 'Order', $9, NOW()),
           ($3, $5, $6, $7, 'ORDER_ITEM', 'item-1', 'OrderItem', $10, NOW()),
           ($4, $5, $6, $7, 'PAYMENT', 'payment-1', 'ExternalPaymentRecord', $11, NOW())`,
        [
          ...mappingIds,
          tenantId,
          branchId,
          connectionId,
          productId,
          orderId,
          orderItemId,
          paymentId,
        ],
      ),
    ).resolves.toMatchObject({ rowCount: 4 });

    await client.query('SAVEPOINT mapping_wrong_type');
    await expect(
      client.query(
        `INSERT INTO "IntegrationMapping"
           ("id", "tenantId", "branchId", "connectionId", "externalEntityType", "externalId",
            "localEntityType", "localEntityId", "updatedAt")
         VALUES ($1, $2, $3, $4, 'PRODUCT', 'wrong-type', 'Order', $5, NOW())`,
        [randomUUID(), tenantId, branchId, connectionId, orderId],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'IntegrationMapping_local_target_type_check',
    });
    await client.query('ROLLBACK TO SAVEPOINT mapping_wrong_type');
    await client.query('RELEASE SAVEPOINT mapping_wrong_type');

    await client.query('SAVEPOINT mapping_cross_branch');
    await expect(
      client.query(
        `INSERT INTO "IntegrationMapping"
           ("id", "tenantId", "branchId", "connectionId", "externalEntityType", "externalId",
            "localEntityType", "localEntityId", "updatedAt")
         VALUES ($1, $2, $3, $4, 'PRODUCT', 'cross-branch', 'Product', $5, NOW())`,
        [randomUUID(), tenantId, branchId, connectionId, foreignProductId],
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'IntegrationMapping_local_target_scope_check',
    });
    await client.query('ROLLBACK TO SAVEPOINT mapping_cross_branch');
    await client.query('RELEASE SAVEPOINT mapping_cross_branch');

    await client.query('SAVEPOINT mapping_cross_branch_update');
    await expect(
      client.query(
        `UPDATE "IntegrationMapping"
         SET "localEntityId" = $1, "updatedAt" = NOW()
         WHERE "id" = $2`,
        [foreignProductId, mappingIds[0]],
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'IntegrationMapping_local_target_scope_check',
    });
    await client.query('ROLLBACK TO SAVEPOINT mapping_cross_branch_update');
    await client.query('RELEASE SAVEPOINT mapping_cross_branch_update');

    await expect(
      client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM "IntegrationMapping" WHERE "connectionId" = $1`,
        [connectionId],
      ),
    ).resolves.toMatchObject({ rows: [{ count: '4' }] });
  });

  it('invalidates mappings once per statement and ignores historical revisions', async () => {
    const productIds = [randomUUID(), randomUUID()];
    const mappingIds = [randomUUID(), randomUUID()];
    const externalRecordId = randomUUID();
    await client.query(
      `INSERT INTO "Product" ("id", "tenantId", "branchId", "name", "priceCents", "updatedAt")
       VALUES
         ($1, $3, $4, 'Produto A', 1000, NOW()),
         ($2, $3, $4, 'Produto B', 2000, NOW())`,
      [...productIds, tenantId, branchId],
    );
    const snapshot = () =>
      client.query<{
        executionRevision: number;
        reconciliationRevision: number;
      }>(
        `SELECT "executionRevision", "reconciliationRevision"
         FROM "IntegrationConnection" WHERE "id" = $1`,
        [connectionId],
      );
    const initial = (await snapshot()).rows[0];

    await client.query(
      `INSERT INTO "IntegrationMapping"
         ("id", "tenantId", "branchId", "connectionId", "externalEntityType", "externalId",
          "localEntityType", "localEntityId", "updatedAt")
       VALUES
         ($1, $3, $4, $5, 'PRODUCT', 'bulk-a', 'Product', $6, NOW()),
         ($2, $3, $4, $5, 'PRODUCT', 'bulk-b', 'Product', $7, NOW())`,
      [...mappingIds, tenantId, branchId, connectionId, ...productIds],
    );
    expect((await snapshot()).rows[0]?.reconciliationRevision).toBe(
      initial.reconciliationRevision + 1,
    );

    await client.query(
      `UPDATE "IntegrationMapping"
       SET "metadata" = '{"verified":true}'::jsonb, "updatedAt" = NOW()
       WHERE "connectionId" = $1`,
      [connectionId],
    );
    expect((await snapshot()).rows[0]?.reconciliationRevision).toBe(
      initial.reconciliationRevision + 2,
    );

    await client.query(
      `INSERT INTO "IntegrationExternalRecord"
         ("id", "tenantId", "branchId", "connectionId", "sourceStream", "entityType",
          "externalId", "payload", "checksum", "committedAt")
       VALUES ($1, $2, $3, $4, 'products', 'PRODUCT', 'history-a',
               '{"name":"Produto A"}'::jsonb, 'history-checksum-a', NOW())`,
      [externalRecordId, tenantId, branchId, connectionId],
    );

    await client.query(
      `UPDATE "IntegrationConnection"
       SET "config" = '{"sourceRef":"revision-2"}'::jsonb, "updatedAt" = NOW()
       WHERE "id" = $1`,
      [connectionId],
    );
    const current = (await snapshot()).rows[0];
    expect(current.executionRevision).toBe(initial.executionRevision + 1);

    await client.query(
      `UPDATE "IntegrationMapping"
       SET "metadata" = '{"historical":true}'::jsonb, "updatedAt" = NOW()
       WHERE "connectionId" = $1 AND "executionRevision" = $2`,
      [connectionId, initial.executionRevision],
    );
    await client.query(
      `UPDATE "IntegrationExternalRecord"
       SET "payload" = '{"name":"Historico"}'::jsonb
       WHERE "id" = $1`,
      [externalRecordId],
    );
    expect((await snapshot()).rows[0]?.reconciliationRevision).toBe(
      current.reconciliationRevision,
    );
  });

  it('rejects Nuvem Fiscal connections outside sandbox shadow mode', async () => {
    await expect(
      client.query(
        `INSERT INTO "IntegrationConnection"
           ("id", "publicId", "tenantId", "branchId", "provider", "displayName", "mode", "config", "updatedAt")
         VALUES ($1, $2, $3, $4, 'nuvem-fiscal', 'Unsafe fiscal', 'READ_ONLY', '{"environment":"production"}'::jsonb, NOW())`,
        [randomUUID(), randomUUID(), tenantId, branchId],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'IntegrationConnection_provider_policy_check',
    });
  });

  it('enforces the executable Nuvem Fiscal snapshot size in the database', async () => {
    const insert = (documentCount: number) =>
      client.query(
        `INSERT INTO "IntegrationConnection"
           ("id", "publicId", "tenantId", "branchId", "provider", "displayName", "config", "updatedAt")
         VALUES ($1, $2, $3, $4, 'nuvem-fiscal', 'Fiscal baseline', $5::jsonb, NOW())`,
        [
          randomUUID(),
          randomUUID(),
          tenantId,
          branchId,
          JSON.stringify({
            environment: 'sandbox',
            documentIds: Array.from(
              { length: documentCount },
              (_, index) => `nfce-${index}`,
            ),
          }),
        ],
      );

    await expect(insert(1_000)).resolves.toMatchObject({ rowCount: 1 });
    await expect(insert(1_001)).rejects.toMatchObject({
      code: '23514',
      constraint: 'IntegrationConnection_provider_policy_check',
    });
  });

  it('keeps DISCONNECTED integration connections terminal in the database', async () => {
    await client.query(
      `UPDATE "IntegrationConnection" SET "status" = 'DISCONNECTED', "updatedAt" = NOW()
       WHERE "id" = $1`,
      [connectionId],
    );
    await expect(
      client.query(
        `UPDATE "IntegrationConnection" SET "status" = 'PAUSED', "updatedAt" = NOW()
         WHERE "id" = $1`,
        [connectionId],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'IntegrationConnection_terminal_state_check',
    });
  });

  it('rejects processed webhook receipts without processedAt and a cleared lease', async () => {
    await expect(
      client.query(
        `INSERT INTO "IntegrationWebhookReceipt"
           ("id", "tenantId", "branchId", "connectionId", "providerEventId", "bodyHash", "status", "attempts", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, 'hash', 'PROCESSED', 1, NOW())`,
        [randomUUID(), tenantId, branchId, connectionId, randomUUID()],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'IntegrationWebhookReceipt_state_check',
    });
  });

  it('fences in-flight webhooks and namespaces event ids across secret rotations', async () => {
    const oldReceiptId = randomUUID();
    await client.query(
      `INSERT INTO "IntegrationWebhookReceipt"
         ("id", "tenantId", "branchId", "connectionId", "providerEventId", "bodyHash",
          "status", "attempts", "leaseToken", "leaseUntil", "updatedAt")
       VALUES ($1, $2, $3, $4, 'event-1', 'body-v1', 'PROCESSING', 1,
               'lease-v1', NOW() + INTERVAL '10 minutes', NOW())`,
      [oldReceiptId, tenantId, branchId, connectionId],
    );

    await client.query(
      `UPDATE "IntegrationConnection"
       SET "webhookSecretRef" = 'scoped-secret-v2', "updatedAt" = NOW()
       WHERE "id" = $1`,
      [connectionId],
    );
    await expect(
      client.query(
        `SELECT "status", "errorCode", "leaseToken"
         FROM "IntegrationWebhookReceipt" WHERE "id" = $1`,
        [oldReceiptId],
      ),
    ).resolves.toMatchObject({
      rows: [
        {
          status: 'FAILED',
          errorCode: 'INTEGRATION_WEBHOOK_SECRET_ROTATED',
          leaseToken: null,
        },
      ],
    });

    const current = await client.query<{
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
    }>(
      `SELECT "adapterVersion", "executionRevision", "webhookSecretRevision"
       FROM "IntegrationConnection" WHERE "id" = $1`,
      [connectionId],
    );
    const revision = current.rows[0];
    await client.query(
      `INSERT INTO "IntegrationWebhookReceipt"
         ("id", "tenantId", "branchId", "connectionId", "adapterVersion",
          "executionRevision", "webhookSecretRevision", "providerEventId", "bodyHash",
          "status", "attempts", "leaseToken", "leaseUntil", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'event-1', 'body-v2', 'PROCESSING', 1,
               'lease-v2', NOW() + INTERVAL '10 minutes', NOW())`,
      [
        randomUUID(),
        tenantId,
        branchId,
        connectionId,
        revision.adapterVersion,
        revision.executionRevision,
        revision.webhookSecretRevision,
      ],
    );
    await expect(
      client.query(
        `SELECT COUNT(*)::int AS count FROM "IntegrationWebhookReceipt"
         WHERE "connectionId" = $1 AND "providerEventId" = 'event-1'`,
        [connectionId],
      ),
    ).resolves.toMatchObject({ rows: [{ count: 2 }] });
  });

  it('rejects completed onboarding steps without evidence', async () => {
    const runId = randomUUID();
    await client.query(
      `INSERT INTO "OnboardingRun"
         ("id", "tenantId", "branchId", "status", "updatedAt")
       VALUES ($1, $2, $3, 'IN_PROGRESS', NOW())`,
      [runId, tenantId, branchId],
    );
    await expect(
      client.query(
        `INSERT INTO "OnboardingStep"
           ("id", "tenantId", "runId", "key", "label", "status", "evidence", "completedAt", "completedBy", "updatedAt")
         VALUES ($1, $2, $3, 'menu', 'Cardapio', 'COMPLETED', '{}'::jsonb, NOW(), 'actor', NOW())`,
        [randomUUID(), tenantId, runId],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'OnboardingStep_state_check',
    });
  });

  it('rejects incoherent subscription and onboarding run terminal states', async () => {
    const version = await client.query<{ id: string }>(
      `SELECT version."id"
       FROM "PlanVersion" version
       JOIN "Plan" plan ON plan."id" = version."planId"
       WHERE plan."code" = 'FOUNDATION_TRIAL' AND version."version" = 1`,
    );
    await expect(
      client.query(
        `INSERT INTO "TenantSubscription"
           ("id", "tenantId", "planVersionId", "status", "startsAt", "trialEndsAt", "currentPeriodStart", "currentPeriodEnd", "updatedAt")
         VALUES ($1, $2, $3, 'TRIAL', NOW(), NOW() + INTERVAL '31 days', NOW(), NOW() + INTERVAL '30 days', NOW())`,
        [randomUUID(), tenantId, version.rows[0].id],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'TenantSubscription_state_check',
    });
  });

  it('rejects completed onboarding runs without a completion timestamp', async () => {
    await expect(
      client.query(
        `INSERT INTO "OnboardingRun"
           ("id", "tenantId", "branchId", "status", "updatedAt")
         VALUES ($1, $2, $3, 'COMPLETED', NOW())`,
        [randomUUID(), tenantId, branchId],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'OnboardingRun_state_check',
    });
  });

  it('requires usage events to carry a coherent contracted period', async () => {
    const version = await client.query<{ id: string }>(
      `SELECT version."id"
       FROM "PlanVersion" version
       JOIN "Plan" plan ON plan."id" = version."planId"
       WHERE plan."code" = 'LEGACY_FULL' AND version."version" = 1`,
    );
    const subscriptionId = randomUUID();
    await client.query(
      `INSERT INTO "TenantSubscription"
         ("id", "tenantId", "planVersionId", "status", "startsAt", "currentPeriodStart", "currentPeriodEnd", "updatedAt")
       VALUES ($1, $2, $3, 'ACTIVE', NOW(), NOW() - INTERVAL '1 day', NOW() + INTERVAL '30 days', NOW())`,
      [subscriptionId, tenantId, version.rows[0].id],
    );
    await expect(
      client.query(
        `INSERT INTO "UsageEvent"
           ("id", "tenantId", "branchId", "subscriptionId", "metric", "quantity", "sourceType", "sourceId", "periodStart", "periodEnd")
         VALUES ($1, $2, $3, $4, 'partner_api.requests.monthly', 1, 'test', $5, NOW(), NOW() - INTERVAL '1 second')`,
        [randomUUID(), tenantId, branchId, subscriptionId, randomUUID()],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'UsageEvent_period_check',
    });
  });

  it('rejects paused endpoints without disabledAt', async () => {
    const applicationId = randomUUID();
    await client.query(
      `INSERT INTO "PartnerApplication"
         ("id", "tenantId", "branchId", "name", "updatedAt")
       VALUES ($1, $2, $3, 'Aplicacao', NOW())`,
      [applicationId, tenantId, branchId],
    );
    await expect(
      client.query(
        `INSERT INTO "WebhookEndpoint"
           ("id", "tenantId", "branchId", "applicationId", "url", "status", "secretRef", "signingKeyId", "updatedAt")
         VALUES ($1, $2, $3, $4, 'https://hooks.example.test/paused', 'PAUSED', 'sealed:v1:test', 'key-1', NOW())`,
        [randomUUID(), tenantId, branchId, applicationId],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'WebhookEndpoint_state_check',
    });
  });

  it('rejects processing webhook deliveries without a complete lease', async () => {
    const applicationId = randomUUID();
    const endpointId = randomUUID();
    await client.query(
      `INSERT INTO "PartnerApplication"
         ("id", "tenantId", "branchId", "name", "updatedAt")
       VALUES ($1, $2, $3, 'Aplicacao', NOW())`,
      [applicationId, tenantId, branchId],
    );
    await client.query(
      `INSERT INTO "WebhookEndpoint"
         ("id", "tenantId", "branchId", "applicationId", "url", "secretRef", "signingKeyId", "updatedAt")
       VALUES ($1, $2, $3, $4, 'https://hooks.example.test/processing', 'sealed:v1:test', 'key-1', NOW())`,
      [endpointId, tenantId, branchId, applicationId],
    );
    await expect(
      client.query(
        `INSERT INTO "WebhookDelivery"
           ("id", "tenantId", "branchId", "endpointId", "eventId", "eventType", "payload", "status", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, 'order.created', '{}'::jsonb, 'PROCESSING', NOW())`,
        [randomUUID(), tenantId, branchId, endpointId, randomUUID()],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'WebhookDelivery_state_check',
    });
  });

  it('builds a valid online delivery promise index that is safe to retry', async () => {
    const index = await client.query<{
      indisvalid: boolean;
      indisready: boolean;
    }>(
      `SELECT pg_index.indisvalid, pg_index.indisready
       FROM pg_index
       JOIN pg_class ON pg_class.oid = pg_index.indexrelid
       WHERE pg_class.relname = 'DeliveryOrder_tenantId_branchId_promisedDeadlineAt_idx'
         AND pg_class.relnamespace = current_schema()::regnamespace`,
    );
    expect(index.rows).toEqual([{ indisvalid: true, indisready: true }]);
  });

  it('rejects partner credentials whose nullable branch differs from the application', async () => {
    const otherBranchId = randomUUID();
    const applicationId = randomUUID();
    await client.query(
      `INSERT INTO "Branch" ("id", "tenantId", "name", "slug", "updatedAt")
       VALUES ($1, $2, 'Outra', $3, NOW())`,
      [otherBranchId, tenantId, `branch-${randomUUID()}`],
    );
    await client.query(
      `INSERT INTO "PartnerApplication"
         ("id", "tenantId", "branchId", "name", "updatedAt")
       VALUES ($1, $2, $3, 'Aplicacao', NOW())`,
      [applicationId, tenantId, branchId],
    );
    await expect(
      client.query(
        `INSERT INTO "ApiCredential"
           ("id", "tenantId", "branchId", "applicationId", "name", "prefix", "secretHash", "scopes", "updatedAt")
         VALUES ($1, $2, $3, $4, 'Credencial', $5, 'hash', ARRAY['orders:read'], NOW())`,
        [randomUUID(), tenantId, otherBranchId, applicationId, randomUUID()],
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'PartnerChild_application_branch_scope_check',
    });
  });

  it('rejects new credentials and webhook endpoints for an inactive Partner App', async () => {
    const applicationId = randomUUID();
    await client.query(
      `INSERT INTO "PartnerApplication"
         ("id", "tenantId", "branchId", "name", "status", "updatedAt")
       VALUES ($1, $2, $3, 'Suspensa', 'SUSPENDED', NOW())`,
      [applicationId, tenantId, branchId],
    );

    for (const operation of [
      () =>
        client.query(
          `INSERT INTO "ApiCredential"
             ("id", "tenantId", "branchId", "applicationId", "name", "prefix", "secretHash", "scopes", "updatedAt")
           VALUES ($1, $2, $3, $4, 'Credencial', $5, 'hash', ARRAY['orders:read'], NOW())`,
          [randomUUID(), tenantId, branchId, applicationId, randomUUID()],
        ),
      () =>
        client.query(
          `INSERT INTO "WebhookEndpoint"
             ("id", "tenantId", "branchId", "applicationId", "url", "secretRef", "signingKeyId", "updatedAt")
           VALUES ($1, $2, $3, $4, 'https://hooks.example.test/inactive', 'sealed:v1:test', 'key-1', NOW())`,
          [randomUUID(), tenantId, branchId, applicationId],
        ),
    ]) {
      await client.query('SAVEPOINT inactive_partner_child');
      await expect(operation()).rejects.toMatchObject({
        code: '23514',
        constraint: 'PartnerChild_application_active_check',
      });
      await client.query('ROLLBACK TO SAVEPOINT inactive_partner_child');
      await client.query('RELEASE SAVEPOINT inactive_partner_child');
    }
  });

  it('binds a webhook delivery subscription to the same endpoint', async () => {
    const applicationId = randomUUID();
    const endpointA = randomUUID();
    const endpointB = randomUUID();
    const subscriptionId = randomUUID();
    await client.query(
      `INSERT INTO "PartnerApplication"
         ("id", "tenantId", "branchId", "name", "updatedAt")
       VALUES ($1, $2, $3, 'Aplicacao', NOW())`,
      [applicationId, tenantId, branchId],
    );
    for (const endpointId of [endpointA, endpointB]) {
      await client.query(
        `INSERT INTO "WebhookEndpoint"
           ("id", "tenantId", "branchId", "applicationId", "url", "secretRef", "signingKeyId", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, 'sealed:v1:test', 'key-1', NOW())`,
        [
          endpointId,
          tenantId,
          branchId,
          applicationId,
          `https://hooks.example.test/${endpointId}`,
        ],
      );
    }
    await client.query(
      `INSERT INTO "WebhookSubscription"
         ("id", "tenantId", "endpointId", "eventType", "updatedAt")
       VALUES ($1, $2, $3, 'order.created', NOW())`,
      [subscriptionId, tenantId, endpointA],
    );
    await expect(
      client.query(
        `INSERT INTO "WebhookDelivery"
           ("id", "tenantId", "branchId", "endpointId", "subscriptionId", "eventId", "eventType", "payload", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, 'order.created', '{}'::jsonb, NOW())`,
        [
          randomUUID(),
          tenantId,
          branchId,
          endpointB,
          subscriptionId,
          randomUUID(),
        ],
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'WebhookDelivery_subscription_scope_fkey',
    });
  });

  it('provisions one trial idempotently and rolls tenant plus subscription back together', async () => {
    await tenantHarness.tenantContext.runWithSystemScope(
      {
        name: 'tenant-provisioning',
        owner: 'TenantsService.provision',
        reason: 'Provar rollback atomico de tenant e trial provisionado',
      },
      async () => {
        const provisioning = new CommercialProvisioningService();
        const provisionedTenantId = randomUUID();
        const slug = `trial-${randomUUID()}`;
        const trialStart = await trialCatalogStart(prisma);
        await expect(
          prisma.$transaction(async (tx) => {
            await tx.tenant.create({
              data: {
                id: provisionedTenantId,
                name: 'Trial atomico',
                slug,
              },
            });
            const first = await provisioning.provisionTrialWithin(
              tx,
              provisionedTenantId,
              'integration-test',
              trialStart,
            );
            const replay = await provisioning.provisionTrialWithin(
              tx,
              provisionedTenantId,
              'integration-test',
              addDays(trialStart, 1),
            );
            expect(replay.id).toBe(first.id);
            expect(
              await tx.tenantSubscription.count({
                where: { tenantId: provisionedTenantId },
              }),
            ).toBe(1);
            throw new Error('ROLLBACK_PROVISIONING_PROOF');
          }),
        ).rejects.toThrow('ROLLBACK_PROVISIONING_PROOF');
        await expect(
          prisma.tenant.findUnique({ where: { id: provisionedTenantId } }),
        ).resolves.toBeNull();
        await expect(
          prisma.tenantSubscription.count({
            where: { tenantId: provisionedTenantId },
          }),
        ).resolves.toBe(0);
      },
    );
  });

  pti(
    'processes billing events idempotently and reconciles invoice/payment state',
    async (billingTenantId) => {
      const billing = new BillingService(prisma, {
        createWithin: jest.fn().mockResolvedValue({}),
      } as never);
      const trialStart = await trialCatalogStart(prisma);
      const subscription = await prisma.$transaction((tx) =>
        new CommercialProvisioningService().provisionTrialWithin(
          tx,
          billingTenantId,
          'integration-test',
          trialStart,
        ),
      );
      const invoice = {
        type: 'invoice.opened',
        tenantId: billingTenantId,
        subscriptionId: subscription.id,
        invoiceId: `invoice-${randomUUID()}`,
        amountCents: 12900,
        currency: 'BRL',
        dueAt: addDays(trialStart, 6).toISOString(),
        periodStart: trialStart.toISOString(),
        periodEnd: addDays(trialStart, 30).toISOString(),
      };
      const first = await billing.ingest(
        'manual-sandbox',
        'event-invoice-1',
        invoice,
        'actor-1',
      );
      expect(first.duplicate).toBe(false);
      await expect(
        billing.ingest('manual-sandbox', 'event-invoice-1', invoice, 'actor-1'),
      ).resolves.toMatchObject({ duplicate: true });
      await expect(
        billing.ingest(
          'manual-sandbox',
          'event-invoice-1',
          { ...invoice, amountCents: 1 },
          'actor-1',
        ),
      ).rejects.toMatchObject({
        response: { code: 'BILLING_EVENT_ID_REUSED' },
      });

      await billing.ingest(
        'manual-sandbox',
        'event-payment-1',
        {
          type: 'payment.succeeded',
          tenantId: billingTenantId,
          subscriptionId: subscription.id,
          invoiceId: invoice.invoiceId,
          paymentId: `payment-${randomUUID()}`,
          amountCents: invoice.amountCents,
          occurredAt: addDays(trialStart, 1).toISOString(),
        },
        'actor-1',
      );
      const paidInvoice = await prisma.billingInvoice.findUnique({
        where: {
          provider_externalInvoiceId: {
            provider: 'manual-sandbox',
            externalInvoiceId: invoice.invoiceId,
          },
        },
      });
      expect(paidInvoice?.status).toBe('PAID');
      expect(paidInvoice?.paidAt).toBeInstanceOf(Date);
      await expect(
        billing.reconcile(billingTenantId, 'actor-1', addDays(trialStart, 2)),
      ).resolves.toEqual({
        inspected: 1,
        paid: 0,
        overdue: 0,
        reactivated: 0,
        paidButNotReactivated: 0,
        dunned: 0,
      });
    },
  );

  pti(
    'serializes distinct partial payments for the same invoice and settles it exactly once',
    async (billingTenantId) => {
      const billing = new BillingService(prisma, {
        createWithin: jest.fn().mockResolvedValue({}),
      } as never);
      const trialStart = await trialCatalogStart(prisma);
      const subscription = await prisma.$transaction((tx) =>
        new CommercialProvisioningService().provisionTrialWithin(
          tx,
          billingTenantId,
          'integration-test',
          trialStart,
        ),
      );
      const externalInvoiceId = `invoice-concurrent-${randomUUID()}`;
      await billing.ingest(
        'manual-sandbox',
        `event-open-${randomUUID()}`,
        {
          type: 'invoice.opened',
          tenantId: billingTenantId,
          subscriptionId: subscription.id,
          invoiceId: externalInvoiceId,
          amountCents: 12_900,
        },
        'actor-1',
      );

      const invoiceLock = `billing-invoice:manual-sandbox:${externalInvoiceId}`;
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        invoiceLock,
      ]);
      let settled = false;
      const firstEventId = `event-partial-${randomUUID()}`;
      const secondEventId = `event-partial-${randomUUID()}`;
      const eventIds = [firstEventId, secondEventId];
      const settlement = Promise.all([
        billing.ingest(
          'manual-sandbox',
          firstEventId,
          {
            type: 'payment.succeeded',
            tenantId: billingTenantId,
            subscriptionId: subscription.id,
            invoiceId: externalInvoiceId,
            paymentId: `payment-partial-${randomUUID()}`,
            amountCents: 6_400,
          },
          'actor-1',
        ),
        billing.ingest(
          'manual-sandbox',
          secondEventId,
          {
            type: 'payment.succeeded',
            tenantId: billingTenantId,
            subscriptionId: subscription.id,
            invoiceId: externalInvoiceId,
            paymentId: `payment-partial-${randomUUID()}`,
            amountCents: 6_500,
          },
          'actor-1',
        ),
      ]).finally(() => {
        settled = true;
      });

      let waitError: unknown;
      try {
        await waitForAdvisoryWaiters(client, 2);
      } catch (error) {
        waitError = error;
      } finally {
        await client.query(
          'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
          [invoiceLock],
        );
      }
      await expect(settlement).resolves.toHaveLength(2);
      if (waitError) {
        throw new Error(
          'Falha ao aguardar os concorrentes bloqueados na fatura.',
          { cause: waitError },
        );
      }
      expect(settled).toBe(true);

      const invoice = await prisma.billingInvoice.findUniqueOrThrow({
        where: {
          provider_externalInvoiceId: {
            provider: 'manual-sandbox',
            externalInvoiceId,
          },
        },
        include: { payments: true },
      });
      expect(invoice).toMatchObject({ status: 'PAID' });
      expect(invoice.paidAt).toBeInstanceOf(Date);
      expect(invoice.payments).toHaveLength(2);
      expect(
        invoice.payments.reduce(
          (total, payment) => total + payment.amountCents,
          0,
        ),
      ).toBe(invoice.amountCents);
      await expect(
        prisma.billingEventReceipt.count({
          where: {
            provider: 'manual-sandbox',
            eventId: { in: eventIds },
            status: 'PROCESSED',
          },
        }),
      ).resolves.toBe(2);
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: 'ACTIVE', graceEndsAt: null });
    },
  );

  pti(
    'rolls back a payment that would overcollect an invoice',
    async (billingTenantId) => {
      const billing = new BillingService(prisma, {
        createWithin: jest.fn().mockResolvedValue({}),
      } as never);
      const trialStart = await trialCatalogStart(prisma);
      const subscription = await prisma.$transaction((tx) =>
        new CommercialProvisioningService().provisionTrialWithin(
          tx,
          billingTenantId,
          'integration-test',
          trialStart,
        ),
      );
      const externalInvoiceId = `invoice-overpayment-${randomUUID()}`;
      await billing.ingest(
        'manual-sandbox',
        `event-open-${randomUUID()}`,
        {
          type: 'invoice.opened',
          tenantId: billingTenantId,
          subscriptionId: subscription.id,
          invoiceId: externalInvoiceId,
          amountCents: 12_900,
        },
        'actor-1',
      );
      await billing.ingest(
        'manual-sandbox',
        `event-first-partial-${randomUUID()}`,
        {
          type: 'payment.succeeded',
          tenantId: billingTenantId,
          subscriptionId: subscription.id,
          invoiceId: externalInvoiceId,
          paymentId: `payment-first-partial-${randomUUID()}`,
          amountCents: 6_400,
        },
        'actor-1',
      );
      const rejectedEventId = `event-overpayment-${randomUUID()}`;
      await expect(
        billing.ingest(
          'manual-sandbox',
          rejectedEventId,
          {
            type: 'payment.succeeded',
            tenantId: billingTenantId,
            subscriptionId: subscription.id,
            invoiceId: externalInvoiceId,
            paymentId: `payment-overpayment-${randomUUID()}`,
            amountCents: 6_600,
          },
          'actor-1',
        ),
      ).rejects.toMatchObject({
        response: { code: 'BILLING_INVOICE_OVERPAYMENT' },
      });

      const invoice = await prisma.billingInvoice.findUniqueOrThrow({
        where: {
          provider_externalInvoiceId: {
            provider: 'manual-sandbox',
            externalInvoiceId,
          },
        },
        include: { payments: true },
      });
      expect(invoice.status).toBe('OPEN');
      expect(invoice.paidAt).toBeNull();
      expect(invoice.payments).toHaveLength(1);
      expect(invoice.payments[0]?.amountCents).toBe(6_400);
      await expect(
        prisma.billingEventReceipt.findUniqueOrThrow({
          where: {
            provider_eventId: {
              provider: 'manual-sandbox',
              eventId: rejectedEventId,
            },
          },
        }),
      ).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'BILLING_INVOICE_OVERPAYMENT',
      });
    },
  );

  pti(
    'moves a queued fixture sync from PENDING to SUCCEEDED durably',
    async (syncTenantId) => {
      const syncBranchId = randomUUID();
      await prisma.branch.create({
        data: {
          id: syncBranchId,
          tenantId: syncTenantId,
          name: 'Matriz',
          slug: `matriz-${randomUUID()}`,
        },
      });
      const connection = await prisma.integrationConnection.create({
        data: {
          tenantId: syncTenantId,
          branchId: syncBranchId,
          provider: 'fixture-br-pos',
          displayName: 'Fixture proof',
          status: 'ACTIVE',
          config: {},
        },
      });
      const fixture = new FixtureBrPosAdapter();
      const connections = {
        findScoped: jest.fn().mockResolvedValue(connection),
        assertConnectionSecretScope: jest.fn(),
        assertConnectionExecutionPolicy: jest.fn(),
        context: jest.fn((value: typeof connection) => ({
          tenantId: value.tenantId,
          branchId: value.branchId,
          connectionId: value.id,
          secretRef: value.secretRef,
          config: {},
        })),
      };
      const registry = { get: jest.fn().mockReturnValue(fixture) };
      const entitlements = {
        resolveMany: jest.fn().mockResolvedValue([
          {
            capability: 'integrations.connections.max',
            enabled: true,
          },
        ]),
      };
      const service = new IntegrationSyncService(
        prisma,
        connections as never,
        registry as never,
        entitlements as never,
      );
      // Esta prova e da execucao duravel de uma conexao. A frota global inclui
      // fixtures alheias no banco compartilhado; somente sua eleicao e dublada.
      const scopedDrain = jest.spyOn(service, 'drainConnectionNow');
      const scopedSweep = jest
        .spyOn(service, 'drainDueConnections')
        .mockImplementation(async (nowValue = new Date()) => {
          const drained = await service.drainConnectionNow(
            connection.id,
            syncTenantId,
            nowValue,
          );
          return { drained: drained ? 1 : 0, connections: 1 };
        });
      const queued = await service.start({
        tenantId: syncTenantId,
        branchId: syncBranchId,
        publicId: connection.publicId,
        stream: 'products',
        trigger: 'integration-test',
      });
      expect(queued.status).toBe('PENDING');
      await expect(
        tenantHarness.tenantContext.runWithSystemScope(
          {
            name: 'background-job-execution',
            owner: 'BackgroundJobProcessor.process',
            reason: 'Executar job global allowlisted integration.sync',
            subject: 'integration.sync',
          },
          () => service.processPending(1),
        ),
      ).resolves.toEqual([
        expect.objectContaining({ id: queued.id, status: 'SUCCEEDED' }),
      ]);
      expect(scopedSweep).toHaveBeenCalledTimes(1);
      expect(scopedDrain.mock.calls).toEqual([
        [connection.id, syncTenantId, expect.any(Date)],
      ]);
      await expect(scopedSweep.mock.results[0].value).resolves.toEqual({
        drained: 1,
        connections: 1,
      });
      const persistedRun = await prisma.integrationSyncRun.findUnique({
        where: { id: queued.id },
      });
      expect(persistedRun).toMatchObject({
        status: 'SUCCEEDED',
        received: 1,
        persisted: 1,
        deduplicated: 0,
        leaseToken: null,
        leaseUntil: null,
      });
      expect(persistedRun?.finishedAt).toBeInstanceOf(Date);
      await expect(
        prisma.integrationExternalRecord.count({
          where: { connectionId: connection.id, syncRunId: queued.id },
        }),
      ).resolves.toBe(1);
    },
  );

  pti(
    'settles an old invoice without resurrecting its cancelled subscription',
    async (lateTenantId) => {
      const billing = new BillingService(prisma, {
        createWithin: jest.fn().mockResolvedValue({}),
      } as never);
      const trialStart = await trialCatalogStart(prisma);
      const oldSubscription = await prisma.$transaction((tx) =>
        new CommercialProvisioningService().provisionTrialWithin(
          tx,
          lateTenantId,
          'integration-test',
          trialStart,
        ),
      );
      const externalInvoiceId = `old-invoice-${randomUUID()}`;
      await billing.ingest(
        'manual-sandbox',
        `old-open-${randomUUID()}`,
        {
          type: 'invoice.opened',
          tenantId: lateTenantId,
          subscriptionId: oldSubscription.id,
          invoiceId: externalInvoiceId,
          amountCents: 9900,
        },
        'actor-1',
      );
      await prisma.tenantSubscription.update({
        where: { id: oldSubscription.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      const replacement = await prisma.tenantSubscription.create({
        data: {
          tenantId: lateTenantId,
          planVersionId: oldSubscription.planVersionId,
          status: 'ACTIVE',
          startsAt: addDays(trialStart, 31),
          currentPeriodStart: addDays(trialStart, 31),
          currentPeriodEnd: addDays(trialStart, 61),
          createdBy: 'integration-test',
        },
      });
      await billing.ingest(
        'manual-sandbox',
        `old-paid-${randomUUID()}`,
        {
          type: 'payment.succeeded',
          tenantId: lateTenantId,
          subscriptionId: oldSubscription.id,
          invoiceId: externalInvoiceId,
          paymentId: `late-payment-${randomUUID()}`,
          amountCents: 9900,
        },
        'actor-1',
      );
      await expect(
        prisma.tenantSubscription.findUnique({
          where: { id: oldSubscription.id },
        }),
      ).resolves.toMatchObject({ status: 'CANCELLED' });
      await expect(
        prisma.tenantSubscription.findUnique({ where: { id: replacement.id } }),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
      await expect(
        prisma.billingInvoice.findUnique({
          where: {
            provider_externalInvoiceId: {
              provider: 'manual-sandbox',
              externalInvoiceId,
            },
          },
        }),
      ).resolves.toMatchObject({ status: 'PAID' });
    },
  );

  pti(
    'serializes concurrent branch capacity checks at the trial limit',
    async (limitedTenantId) => {
      const trialStart = await trialCatalogStart(prisma);
      await prisma.$transaction((tx) =>
        new CommercialProvisioningService().provisionTrialWithin(
          tx,
          limitedTenantId,
          'integration-test',
          trialStart,
        ),
      );
      const capacity = new ResourceCapacityService(
        new EntitlementsService(prisma),
      );

      const attempts = await Promise.allSettled(
        ['first', 'second'].map((suffix) =>
          prisma.$transaction(async (tx) => {
            await capacity.assertBranchCreationAllowedWithin(
              tx,
              limitedTenantId,
            );
            return tx.branch.create({
              data: {
                tenantId: limitedTenantId,
                name: suffix,
                slug: `${suffix}-${randomUUID()}`,
              },
            });
          }),
        ),
      );

      expect(
        attempts.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        attempts.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1);
      await expect(
        prisma.branch.count({ where: { tenantId: limitedTenantId } }),
      ).resolves.toBe(1);
    },
  );

  pti(
    'serializes concurrent active-user creation at the trial limit',
    async (limitedTenantId) => {
      const limitedBranchId = randomUUID();
      const trialStart = await trialCatalogStart(prisma);
      await prisma.$transaction((tx) =>
        new CommercialProvisioningService().provisionTrialWithin(
          tx,
          limitedTenantId,
          'integration-test',
          trialStart,
        ),
      );
      await prisma.branch.create({
        data: {
          id: limitedBranchId,
          tenantId: limitedTenantId,
          name: 'Matriz',
          slug: `limited-users-branch-${randomUUID()}`,
        },
      });
      await prisma.user.createMany({
        data: Array.from({ length: 9 }, (_, index) => ({
          tenantId: limitedTenantId,
          branchId: limitedBranchId,
          name: `Existing ${index}`,
          email: `existing-${index}-${randomUUID()}@mawall.invalid`,
          passwordHash: 'not-used-in-test',
        })),
      });
      const capacity = new ResourceCapacityService(
        new EntitlementsService(prisma),
      );

      const attempts = await Promise.allSettled(
        ['first', 'second'].map((suffix) =>
          prisma.$transaction(async (tx) => {
            await capacity.assertUserActivationAllowedWithin(
              tx,
              limitedTenantId,
            );
            return tx.user.create({
              data: {
                tenantId: limitedTenantId,
                branchId: limitedBranchId,
                name: suffix,
                email: `${suffix}-${randomUUID()}@mawall.invalid`,
                passwordHash: 'not-used-in-test',
              },
            });
          }),
        ),
      );

      expect(
        attempts.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        attempts.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1);
      await expect(
        prisma.user.count({
          where: { tenantId: limitedTenantId, status: 'ACTIVE' },
        }),
      ).resolves.toBe(10);
    },
  );
});

async function trialCatalogStart(prisma: PrismaService) {
  const version = await prisma.planVersion.findFirst({
    where: {
      plan: { code: 'FOUNDATION_TRIAL', isActive: true },
      retiredAt: null,
    },
    orderBy: { version: 'desc' },
    select: { effectiveAt: true },
  });
  if (!version) throw new Error('FOUNDATION_TRIAL catalog seed is required');
  return new Date(version.effectiveAt.getTime() + 1_000);
}

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60_000);
}

function configService(databaseUrl: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}

async function waitForAdvisoryWaiters(client: Client, expected: number) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const result = await client.query<{ waiters: number }>(`
      SELECT COUNT(*)::int AS "waiters"
      FROM pg_locks
      WHERE locktype = 'advisory'
        AND database = (
          SELECT oid FROM pg_database WHERE datname = current_database()
        )
        AND granted = false
    `);
    if ((result.rows[0]?.waiters ?? 0) >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    `Expected ${expected} transactions waiting on the billing invoice lock`,
  );
}
