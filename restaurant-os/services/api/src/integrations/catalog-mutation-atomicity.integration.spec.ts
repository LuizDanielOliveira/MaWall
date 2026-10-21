import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { ModifierGroupsService } from '../modifier-groups/modifier-groups.service';
import { ProductsService } from '../products/products.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { ChannelAvailabilityService } from './channel-availability.service';

jest.setTimeout(30_000);

describe('catalog mutations and outbox atomicity in PostgreSQL', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  const config = new ConfigService({
    NODE_ENV: 'test',
    INTEGRATION_WRITES_ENABLED: 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
  });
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
        DATABASE_POOL_SIZE: 3,
      }),
    );
    await prisma.onModuleInit();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  async function store() {
    const tenantId = randomUUID(),
      branchId = randomUUID(),
      connectionId = randomUUID(),
      productId = randomUUID(),
      groupId = randomUUID(),
      optionId = randomUUID(),
      userId = randomUUID();
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Catalog atomicity', slug: randomUUID() },
    });
    await fixture.runInTenant(tenantId, async () => {
      await prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Centro', slug: randomUUID() },
      });
      await prisma.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          name: 'Fixture',
          email: `${userId}@example.invalid`,
          passwordHash: 'fixture-only',
        },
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
          displayName: 'Catalog fixture',
          mode: 'READ_ONLY',
          status: 'ACTIVE',
          config: { merchantId: 'fixture-merchant' },
        },
      });
      await prisma.product.create({
        data: {
          id: productId,
          tenantId,
          branchId,
          name: 'Produto',
          priceCents: 1000,
          isAvailable: true,
        },
      });
      await prisma.modifierGroup.create({
        data: { id: groupId, tenantId, branchId, name: 'Extras' },
      });
      await prisma.modifier.create({
        data: {
          id: optionId,
          tenantId,
          branchId,
          modifierGroupId: groupId,
          name: 'Bacon',
          priceCents: 100,
          isActive: true,
        },
      });
      await prisma.productModifierGroup.create({
        data: { tenantId, branchId, productId, modifierGroupId: groupId },
      });
      await prisma.integrationMapping.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          executionRevision: 1,
          externalEntityType: 'PRODUCT',
          externalId: productId,
          localEntityType: 'Product',
          localEntityId: productId,
          confidence: 1,
        },
      });
    });
    const audit = new AuditLogService(prisma);
    const channel = new ChannelAvailabilityService(prisma, audit, config);
    const drain = jest
      .spyOn(channel, 'drainNow')
      .mockImplementation(() => undefined);
    const realtime = { emitToBranch: jest.fn() };
    const user = { sub: userId, tenantId, branchId } as JwtPayload;
    return {
      tenantId,
      branchId,
      connectionId,
      productId,
      groupId,
      optionId,
      channel,
      drain,
      user,
      products: new ProductsService(prisma, realtime as never, audit, channel),
      modifiers: new ModifierGroupsService(
        prisma,
        audit,
        realtime as never,
        channel,
        config,
      ),
      run: <T>(operation: () => Promise<T>) =>
        fixture.runInTenant(tenantId, operation),
    };
  }

  it('commits product and option price/status with four dedicated command types', async () => {
    const s = await store();
    await s.run(() =>
      s.products.update(s.user, s.productId, {
        priceCents: 1200,
        isAvailable: false,
      }),
    );
    await s.run(() =>
      s.modifiers.updateModifier(s.user, s.groupId, s.optionId, {
        priceCents: 250,
        isActive: false,
      }),
    );
    const commands = await s.run(() =>
      prisma.providerCommandJournal.findMany({
        where: { tenantId: s.tenantId, branchId: s.branchId },
      }),
    );
    expect(commands.map((entry) => entry.type).sort()).toEqual([
      'PAUSE_CATALOG_ITEM',
      'PAUSE_CATALOG_OPTION',
      'UPDATE_CATALOG_ITEM_PRICE',
      'UPDATE_CATALOG_OPTION_PRICE',
    ]);
    expect(commands.every((entry) => entry.executionRevision === 1)).toBe(true);
    expect(s.drain).toHaveBeenCalledTimes(4);
  });

  it('rolls back product, earlier status command and audit when price enqueue fails', async () => {
    const s = await store();
    const original = s.channel.propagatePrice.bind(s.channel);
    jest
      .spyOn(s.channel, 'propagatePrice')
      .mockImplementation(async (...args) => {
        expect((await original(...args)).enqueued).toBe(1);
        throw new Error('synthetic enqueue failure');
      });
    await expect(
      s.run(() =>
        s.products.update(s.user, s.productId, {
          priceCents: 1200,
          isAvailable: false,
        }),
      ),
    ).rejects.toThrow('synthetic enqueue failure');
    const product = await s.run(() =>
      prisma.product.findFirstOrThrow({
        where: { tenantId: s.tenantId, branchId: s.branchId, id: s.productId },
      }),
    );
    expect(product).toMatchObject({ priceCents: 1000, isAvailable: true });
    expect(
      await s.run(() =>
        prisma.providerCommandJournal.count({
          where: { tenantId: s.tenantId },
        }),
      ),
    ).toBe(0);
    expect(
      await s.run(() =>
        prisma.auditLog.count({ where: { tenantId: s.tenantId } }),
      ),
    ).toBe(0);
    expect(s.drain).not.toHaveBeenCalled();
  });

  it('rolls back option, status/price commands and option audit together', async () => {
    const s = await store();
    const original = s.channel.propagateOptionPrice.bind(s.channel);
    jest
      .spyOn(s.channel, 'propagateOptionPrice')
      .mockImplementation(async (...args) => {
        expect((await original(...args)).enqueued).toBe(1);
        throw new Error('synthetic option failure');
      });
    await expect(
      s.run(() =>
        s.modifiers.updateModifier(s.user, s.groupId, s.optionId, {
          priceCents: 250,
          isActive: false,
        }),
      ),
    ).rejects.toThrow('synthetic option failure');
    const option = await s.run(() =>
      prisma.modifier.findFirstOrThrow({
        where: { tenantId: s.tenantId, branchId: s.branchId, id: s.optionId },
      }),
    );
    expect(option).toMatchObject({ priceCents: 100, isActive: true });
    expect(
      await s.run(() =>
        prisma.providerCommandJournal.count({
          where: { tenantId: s.tenantId },
        }),
      ),
    ).toBe(0);
    expect(
      await s.run(() =>
        prisma.auditLog.count({ where: { tenantId: s.tenantId } }),
      ),
    ).toBe(0);
    expect(s.drain).not.toHaveBeenCalled();
  });
});
