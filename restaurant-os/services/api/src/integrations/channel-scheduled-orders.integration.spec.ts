import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { ChannelScheduledOrdersService } from './channel-scheduled-orders.service';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { ifoodCredentialFingerprint } from './ifood-production-policy';

jest.setTimeout(180_000);

describe('scheduled kitchen fairness and grant races (PostgreSQL)', () => {
  const fixture = new TenantIntegrationHarness();
  const credentials = {
    clientId: 'scheduled-fixture-client',
    clientSecret: 'scheduled-fixture-secret',
  };
  const grantKey = Buffer.alloc(32, 7).toString('base64');
  const createdTenants: string[] = [];
  let prisma: PrismaService;
  let grants: IfoodProductionGrantsService;
  let previousEnvironment: string | undefined;
  type Store = {
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
    stationId: string;
    productId: string;
    grantId: string;
  };
  const system = <T>(fn: () => T) =>
    fixture.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Exercise scheduled kitchen election and locks',
      },
      fn,
    );

  beforeAll(async () => {
    const url = process.env.DATABASE_URL;
    if (
      !url ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    prisma = fixture.createPrisma({
      getOrThrow: () => url,
      get: (key: string, fallback: unknown) =>
        key === 'DATABASE_URL' ? url : key === 'NODE_ENV' ? 'test' : fallback,
    } as ConfigService);
    await prisma.onModuleInit();
    grants = new IfoodProductionGrantsService(
      prisma,
      {
        get: (key: string, fallback?: unknown) =>
          ({
            NODE_ENV: 'production',
            IFOOD_ORDERS_ENABLED: 'true',
            INTEGRATION_SYNC_ENABLED: 'true',
            IFOOD_PRODUCTION_GRANT_KEY: grantKey,
          })[key] ?? fallback,
      } as ConfigService,
      { resolve: () => Promise.resolve(JSON.stringify(credentials)) } as never,
      {} as never,
    );
  });
  beforeEach(() => {
    previousEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
  });
  afterEach(async () => {
    process.env.NODE_ENV = previousEnvironment;
    for (const tenantId of createdTenants.splice(0)) {
      await fixture.runInTenant(tenantId, async () => {
        await prisma.channelOrderLink.deleteMany({ where: { tenantId } });
        await prisma.integrationConnection.updateMany({
          where: { tenantId },
          data: { status: 'PAUSED' },
        });
      });
    }
  });
  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  async function store(expired = false): Promise<Store> {
    const row = {
      tenantId: randomUUID(),
      branchId: randomUUID(),
      connectionId: randomUUID(),
      merchantRef: randomUUID(),
      stationId: randomUUID(),
      productId: randomUUID(),
      grantId: randomUUID(),
    };
    createdTenants.push(row.tenantId);
    await fixture.createTenant(prisma, {
      data: { id: row.tenantId, name: 'Scheduled fixture', slug: randomUUID() },
    });
    await fixture.runInTenant(row.tenantId, async () => {
      await prisma.branch.create({
        data: {
          id: row.branchId,
          tenantId: row.tenantId,
          name: 'Branch',
          slug: randomUUID(),
        },
      });
      await prisma.kitchenStation.create({
        data: {
          id: row.stationId,
          tenantId: row.tenantId,
          branchId: row.branchId,
          name: 'Kitchen',
        },
      });
      await prisma.product.create({
        data: {
          id: row.productId,
          tenantId: row.tenantId,
          branchId: row.branchId,
          name: 'Meal',
          priceCents: 1000,
          kitchenStationId: row.stationId,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: row.connectionId,
          tenantId: row.tenantId,
          branchId: row.branchId,
          publicId: randomUUID(),
          provider: 'ifood',
          displayName: 'iFood fixture',
          status: 'ACTIVE',
          mode: 'READ_ONLY',
          secretRef: 'secret://scheduled-fixture',
          config: { merchantId: row.merchantRef },
          externalAccountRef: row.merchantRef,
          adapterVersion: 1,
          executionRevision: 1,
        },
      });
      await prisma.integrationAuthorityPolicy.create({
        data: {
          tenantId: row.tenantId,
          branchId: row.branchId,
          connectionId: row.connectionId,
          entityType: 'ORDER',
          authorityMode: 'RESTAURANT_OS_SOR',
          ownsOrderLifecycle: true,
          ownsKitchenTickets: true,
          reason: 'Scheduled kitchen fixture',
        },
      });
      await prisma.integrationProductionGrant.create({
        data: {
          id: row.grantId,
          tenantId: row.tenantId,
          branchId: row.branchId,
          connectionId: row.connectionId,
          provider: 'ifood',
          clientId: credentials.clientId,
          merchantId: row.merchantRef,
          adapterVersion: 1,
          executionRevision: 1,
          credentialFingerprint: ifoodCredentialFingerprint(
            credentials,
            grantKey,
          ),
          applicationApprovalEvidence: 'fixture approval',
          merchantAuthorizationEvidence: 'fixture authorization',
          reason: 'Fixture only, no provider call',
          grantedBy: 'fixture',
          grantedAt: new Date(Date.now() - 3_600_000),
          expiresAt: new Date(Date.now() + (expired ? -1000 : 3_600_000)),
        },
      });
    });
    return row;
  }

  async function order(shop: Store, preparationStartAt: Date) {
    const id = randomUUID();
    return fixture.runInTenant(shop.tenantId, async () => {
      await prisma.order.create({
        data: {
          id,
          tenantId: shop.tenantId,
          branchId: shop.branchId,
          channel: 'DELIVERY',
          origin: 'IFOOD',
          status: 'SENT',
          createdBy: 'fixture',
        },
      });
      await prisma.orderItem.create({
        data: {
          tenantId: shop.tenantId,
          branchId: shop.branchId,
          orderId: id,
          productId: shop.productId,
          kitchenStationId: shop.stationId,
          quantity: 1,
          unitPriceCents: 1000,
          status: 'SENT',
        },
      });
      const link = await prisma.channelOrderLink.create({
        data: {
          tenantId: shop.tenantId,
          branchId: shop.branchId,
          connectionId: shop.connectionId,
          merchantRef: shop.merchantRef,
          externalId: id,
          orderId: id,
          externalStatus: 'CONFIRMED',
          authorityMode: 'RESTAURANT_OS_SOR',
          sourceChecksum: id,
          preparationStartAt,
        },
      });
      await prisma.integrationExternalRecord.create({
        data: {
          tenantId: shop.tenantId,
          branchId: shop.branchId,
          connectionId: shop.connectionId,
          entityType: 'ORDER',
          externalId: id,
          payload: {},
          checksum: id,
          ingestedAt: new Date(Date.now() - 60_000),
          committedAt: new Date(),
          adapterVersion: 1,
          executionRevision: 1,
        },
      });
      return { id, linkId: link.id };
    });
  }
  const service = (client = prisma, authority = grants) =>
    new ChannelScheduledOrdersService(
      client,
      { emitToBranch: jest.fn() } as never,
      authority,
    );
  const tickets = (shop: Store) =>
    fixture.runInTenant(shop.tenantId, () =>
      prisma.kitchenTicket.count({ where: { tenantId: shop.tenantId } }),
    );
  const handled = (shop: Store) =>
    fixture.runInTenant(shop.tenantId, () =>
      prisma.channelOrderLink.count({
        where: { tenantId: shop.tenantId, preparationHandledAt: { not: null } },
      }),
    );

  it('passes 51 expired-grant orders, then revisits them after renewal without a terminal mark', async () => {
    const denied = await store(true);
    const valid = await store();
    for (let index = 0; index < 51; index += 1)
      await order(denied, new Date(Date.now() - 180_000));
    await order(valid, new Date(Date.now() - 60_000));
    const scheduler = service();
    const first = await system(() => scheduler.openDuePreparations());
    expect(first.opened).toBe(1);
    expect(first.scanned).toBeGreaterThanOrEqual(52);
    expect(await tickets(valid)).toBe(1);
    expect(await handled(denied)).toBe(0);
    await fixture.runInTenant(denied.tenantId, () =>
      prisma.integrationProductionGrant.update({
        where: { id: denied.grantId, tenantId: denied.tenantId },
        data: { expiresAt: new Date(Date.now() + 3_600_000) },
      }),
    );
    await system(() => scheduler.openDuePreparations());
    await system(() => scheduler.openDuePreparations());
    expect(await tickets(denied)).toBe(51);
    expect(await handled(denied)).toBe(51);
  });

  it.each(['pause', 'revoke'] as const)(
    'rechecks after concurrent %s wins the connection lock',
    async (change) => {
      const shop = await store();
      await order(shop, new Date(Date.now() - 60_000));
      let unlock!: () => void;
      let locked!: () => void;
      const lockReady = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const release = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      const revoker = fixture.runInTenant(shop.tenantId, () =>
        prisma.$transaction(async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "IntegrationConnection" WHERE "id"=${shop.connectionId} AND "tenantId"=${shop.tenantId} FOR UPDATE`,
          );
          locked();
          await release;
          if (change === 'pause')
            await tx.integrationConnection.update({
              where: { id: shop.connectionId, tenantId: shop.tenantId },
              data: { status: 'PAUSED' },
            });
          else
            await tx.integrationProductionGrant.update({
              where: { id: shop.grantId, tenantId: shop.tenantId },
              data: {
                revokedAt: new Date(),
                revocationReason: 'Fixture revocation',
              },
            });
        }),
      );
      await lockReady;
      const checks: boolean[] = [];
      const authority = {
        mayProcessOrder: async (
          input: Parameters<IfoodProductionGrantsService['mayProcessOrder']>[0],
        ) => {
          const allowed = await grants.mayProcessOrder(input);
          checks.push(allowed);
          if (checks.length === 1) unlock();
          return allowed;
        },
      } as IfoodProductionGrantsService;
      try {
        await system(() => service(prisma, authority).openDuePreparations());
        await revoker;
        expect(checks).toEqual([true, false]);
        expect(await tickets(shop)).toBe(0);
        expect(await handled(shop)).toBe(0);
      } finally {
        unlock();
        await revoker;
      }
    },
  );

  it('two replicas that elected the same order create exactly one kitchen ticket', async () => {
    const shop = await store();
    await order(shop, new Date(Date.now() - 60_000));
    let elections = 0;
    let release!: () => void;
    const bothElected = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client = new Proxy(prisma, {
      get(target, property) {
        if (property === '$queryRaw')
          return async (query: Prisma.Sql) => {
            const rows = await target.$queryRaw(query);
            if (query.strings.join('').includes('FROM "ChannelOrderLink"')) {
              elections += 1;
              if (elections === 2) release();
              await bothElected;
            }
            return rows;
          };
        const value: unknown = Reflect.get(target, property);
        return typeof value === 'function'
          ? (value.bind(target) as unknown)
          : value;
      },
    });
    const results = await system(() =>
      Promise.all([
        service(client).openDuePreparations(),
        service(client).openDuePreparations(),
      ]),
    );
    expect(results.reduce((sum, result) => sum + result.opened, 0)).toBe(1);
    expect(await tickets(shop)).toBe(1);
    expect(await handled(shop)).toBe(1);
  });
});
