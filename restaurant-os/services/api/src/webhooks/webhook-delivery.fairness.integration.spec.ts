import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { WebhookDeliveryService } from './webhook-delivery.service';

describe('WebhookDeliveryService tenant fairness', () => {
  let prisma: PrismaService;
  const tenantHarness = new TenantIntegrationHarness();
  const tenantIds: string[] = [];

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await tenantHarness.runInTenant(tenantId, async () => {
        await prisma.webhookDelivery.deleteMany({ where: { tenantId } });
        await prisma.webhookSubscription.deleteMany({ where: { tenantId } });
        await prisma.webhookEndpoint.deleteMany({ where: { tenantId } });
        await prisma.partnerApplication.deleteMany({ where: { tenantId } });
        await prisma.branch.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    if (prisma) await prisma.onModuleDestroy();
  });

  it('inclui tenant com backlog recente mesmo quando outro ocupa toda a fila antiga', async () => {
    const tenantA = await createWebhookTenant(tenantHarness, prisma, 'a');
    const tenantB = await createWebhookTenant(tenantHarness, prisma, 'b');
    tenantIds.push(tenantA.tenantId, tenantB.tenantId);
    const now = Date.now();
    await tenantHarness.runInTenant(tenantA.tenantId, () =>
      prisma.webhookDelivery.createMany({
        data: Array.from({ length: 10 }, (_, index) => ({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          endpointId: tenantA.endpointId,
          subscriptionId: tenantA.subscriptionId,
          eventId: `tenant-a-event-${index}`,
          eventType: 'order.created',
          eventVersion: 1,
          payload: { orderId: `a-${index}` },
          availableAt: new Date(now - 2 * 60 * 60_000 + index),
          createdAt: new Date(now - 2 * 60 * 60_000 + index),
        })),
      }),
    );
    await tenantHarness.runInTenant(tenantB.tenantId, () =>
      prisma.webhookDelivery.createMany({
        data: Array.from({ length: 10 }, (_, index) => ({
          tenantId: tenantB.tenantId,
          branchId: tenantB.branchId,
          endpointId: tenantB.endpointId,
          subscriptionId: tenantB.subscriptionId,
          eventId: `tenant-b-event-${index}`,
          eventType: 'order.created',
          eventVersion: 1,
          payload: { orderId: `b-${index}` },
          availableAt: new Date(now - 60 * 60_000 + index),
          createdAt: new Date(now - 60 * 60_000 + index),
        })),
      }),
    );

    const http = { post: jest.fn().mockResolvedValue(204) };
    const service = new WebhookDeliveryService(
      prisma,
      {
        get: jest.fn((key: string, fallback: unknown) => {
          const values: Record<string, unknown> = {
            NODE_ENV: 'test',
            WEBHOOKS_ENABLED: 'true',
            INTEGRATION_WRITES_ENABLED: 'true',
            INTEGRATION_SYNC_ENABLED: 'true',
          };
          return values[key] ?? fallback;
        }),
      } as never,
      { resolve: jest.fn().mockResolvedValue('signing-secret') } as never,
      http as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const outcomes = await tenantHarness.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        reason: 'Executar job global allowlisted webhook.delivery',
        subject: 'webhook.delivery',
      },
      () =>
        Promise.all([
          service.processDue('worker-fairness-a', 4),
          service.processDue('worker-fairness-b', 4),
        ]),
    );
    expect(outcomes.reduce((sum, outcome) => sum + outcome.claimed, 0)).toBe(8);
    expect(outcomes.reduce((sum, outcome) => sum + outcome.delivered, 0)).toBe(
      8,
    );
    expect(outcomes.reduce((sum, outcome) => sum + outcome.failed, 0)).toBe(0);
    expect(http.post).toHaveBeenCalledTimes(8);
    const calledTenants = http.post.mock.calls.map(
      ([request]) => (request as { tenantId: string }).tenantId,
    );
    expect(calledTenants).toContain(tenantA.tenantId);
    expect(calledTenants).toContain(tenantB.tenantId);
  });
});

async function createWebhookTenant(
  tenantHarness: TenantIntegrationHarness,
  prisma: PrismaService,
  suffix: string,
) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const applicationId = randomUUID();
  const endpointId = randomUUID();
  const subscriptionId = randomUUID();
  await tenantHarness.createTenant(prisma, {
    data: {
      id: tenantId,
      name: `Tenant ${suffix}`,
      slug: `tenant-${randomUUID()}`,
    },
  });
  await tenantHarness.runInTenant(tenantId, async () => {
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: `Branch ${suffix}`,
        slug: `branch-${randomUUID()}`,
      },
    });
    await prisma.partnerApplication.create({
      data: {
        id: applicationId,
        tenantId,
        branchId,
        name: `App ${suffix}`,
      },
    });
    await prisma.webhookEndpoint.create({
      data: {
        id: endpointId,
        tenantId,
        branchId,
        applicationId,
        url: `https://hooks-${suffix}.example.com/events`,
        secretRef: 'sealed:v1:test',
        signingKeyId: `key-${suffix}`,
      },
    });
    await prisma.webhookSubscription.create({
      data: {
        id: subscriptionId,
        tenantId,
        endpointId,
        eventType: 'order.created',
      },
    });
  });
  return { tenantId, branchId, endpointId, subscriptionId };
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
