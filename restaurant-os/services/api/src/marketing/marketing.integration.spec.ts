import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MarketingCampaign } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { PublicMenuService } from '../public-store/public-menu.service';
import {
  TenantIntegrationHarness,
  defineTenantIntegrationTest,
} from '../testing/tenant-integration-harness';
import type { MarketingAiService } from './marketing-ai.service';
import { associateMarketingAttribution } from './marketing-attribution.service';
import { MarketingContextService } from './marketing-context.service';
import { MarketingService } from './marketing.service';

jest.setTimeout(60_000);

describe('Marketing Studio PostgreSQL isolation and lifecycle', () => {
  const harness = new TenantIntegrationHarness();
  const tenantId = `marketing-${randomUUID()}`;
  const foreignTenantId = `marketing-foreign-${randomUUID()}`;
  const scoped = {
    runInTenant: <T>(operation: () => T) =>
      harness.runInTenant(tenantId, operation),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  let prisma: PrismaService;
  let service: MarketingService;
  let kernel: IdempotencyService;
  let branchId: string;
  let otherBranchId: string;
  let foreignBranchId: string;
  let productId: string;
  let otherProductId: string;
  let foreignProductId: string;
  let couponId: string;
  let user: JwtPayload;

  beforeAll(async () => {
    const databaseName = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !/^mawall_test_[a-z0-9_]+$/iu.test(databaseName) ||
      !process.env.DATABASE_URL ||
      new URL(process.env.DATABASE_URL).pathname !== `/${databaseName}`
    )
      throw new Error('Disposable database required');
    const config = new ConfigService({
      ...process.env,
      DATABASE_POOL_SIZE: 5,
      PUBLIC_STORE_ORIGIN: 'https://example.com',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_COUPON: 'true',
      AI_MODE: 'off',
    });
    prisma = harness.createPrisma(config);
    await prisma.$connect();
    await harness.createTenant(prisma, {
      data: { id: tenantId, name: 'Synthetic Marketing', slug: tenantId },
    });
    await harness.createTenant(prisma, {
      data: {
        id: foreignTenantId,
        name: 'Synthetic Foreign',
        slug: foreignTenantId,
      },
    });
    await scoped.runInTenant(async () => {
      branchId = (
        await prisma.branch.create({
          data: {
            tenantId,
            name: 'Synthetic A',
            slug: randomUUID(),
            publicOrderingEnabled: true,
          },
        })
      ).id;
      otherBranchId = (
        await prisma.branch.create({
          data: {
            tenantId,
            name: 'Synthetic B',
            slug: randomUUID(),
            publicOrderingEnabled: true,
          },
        })
      ).id;
      await prisma.branchStorefrontSlug.create({
        data: {
          tenantId,
          branchId,
          slug: `marketing-${randomUUID()}`,
          status: 'ACTIVE',
          createdBy: 'synthetic-marketing-actor',
        },
      });
      // Sem nenhuma praca ativa o cardapio da filial sai esgotado.
      await prisma.kitchenStation.create({
        data: { tenantId, branchId, name: 'Cozinha' },
      });
      productId = (
        await prisma.product.create({
          data: {
            tenantId,
            branchId,
            name: 'Synthetic Pizza',
            priceCents: 2500,
          },
        })
      ).id;
      otherProductId = (
        await prisma.product.create({
          data: {
            tenantId,
            branchId: otherBranchId,
            name: 'Other branch product',
            priceCents: 5000,
          },
        })
      ).id;
      couponId = (
        await prisma.coupon.create({
          data: {
            tenantId,
            branchId,
            code: 'SYNTHETIC',
            type: 'PERCENT',
            percentOff: 10,
            minSubtotalCents: 3000,
            maxRedemptions: 2,
          },
        })
      ).id;
    });
    await harness.runInTenant(foreignTenantId, async () => {
      foreignBranchId = (
        await prisma.branch.create({
          data: {
            tenantId: foreignTenantId,
            name: 'Foreign',
            slug: randomUUID(),
          },
        })
      ).id;
      foreignProductId = (
        await prisma.product.create({
          data: {
            tenantId: foreignTenantId,
            branchId: foreignBranchId,
            name: 'Foreign product',
            priceCents: 9999,
          },
        })
      ).id;
    });
    const contexts = new MarketingContextService(
      prisma,
      new PublicMenuService(prisma),
      config,
    );
    const ai = {
      availability: () =>
        Promise.resolve({ available: false, reasonCode: 'disabled' }),
      refine: () => Promise.resolve({ creative: null, reasonCode: 'disabled' }),
    } as unknown as MarketingAiService;
    service = new MarketingService(
      prisma,
      contexts,
      ai,
      new AuditLogService(prisma),
    );
    kernel = new IdempotencyService(prisma);
    user = {
      sub: 'synthetic-marketing-actor',
      tenantId,
      branchId,
    } as JwtPayload;
  });
  afterAll(async () => {
    // The managed runner owns and drops the entire disposable database.
    if (prisma) await prisma.onModuleDestroy();
  });

  function atomic<T>(operation: () => Promise<T>): Promise<T> {
    return prisma.$transaction(
      (tx) => prisma.runWithTransaction(tx, operation),
      { timeout: 15_000 },
    );
  }
  const draft = () =>
    atomic(() =>
      service.create(user, {
        title: 'Synthetic campaign',
        objective: 'product',
        productId,
        channel: 'instagram_feed',
      }),
    );
  async function campaignRow(id: string) {
    return prisma.marketingCampaign.findFirstOrThrow({
      where: { tenantId, branchId, id },
    });
  }
  async function readyCampaign() {
    const created = await draft();
    await atomic(() => service.ready(user, created.id, created.version));
    return campaignRow(created.id);
  }
  async function ticket(createdAt = new Date(), ticketBranchId = branchId) {
    return prisma.publicOrderTicket.create({
      data: {
        tenantId,
        branchId: ticketBranchId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomBytes(32).toString('hex'),
        channel: 'TAKEAWAY',
        customerName: 'Synthetic',
        customerPhone: '11999999999',
        paymentIntent: 'CASH_ON_DELIVERY',
        itemsSnapshot: [],
        subtotalCents: 2500,
        totalCents: 2500,
        menuEtag: 'synthetic',
        expiresAt: new Date(createdAt.getTime() + 86_400_000),
        sourceIpHash: 'synthetic',
        createdAt,
      },
    });
  }
  async function associate(
    ticketId: string,
    campaign: MarketingCampaign,
    now = new Date(),
  ) {
    await prisma.$transaction((tx) =>
      associateMarketingAttribution(tx, {
        tenantId,
        branchId,
        ticketId,
        token: campaign.publicToken,
        now,
      }),
    );
  }

  ti(
    'migration keeps existing order creation compatible and unattributed by default',
    async () => {
      expect((await ticket()).marketingCampaignId).toBeNull();
    },
  );
  ti(
    'uses public catalog truth and returns only the current branch',
    async () => {
      const context = await service.context(user);
      expect(context.products.map((product) => product.id)).toContain(
        productId,
      );
      expect(context.products.map((product) => product.id)).not.toContain(
        otherProductId,
      );
      expect(context.products.map((product) => product.id)).not.toContain(
        foreignProductId,
      );
      expect(
        context.products.find((product) => product.id === productId)
          ?.priceFromCents,
      ).toBe(2500);
      expect(context.ai.available).toBe(false);
    },
  );
  ti(
    'cannot read or update a campaign through another branch or tenant identity',
    async () => {
      const campaign = await draft();
      await expect(
        service.findOne({ ...user, branchId: otherBranchId }, campaign.id),
      ).rejects.toThrow(NotFoundException);
      await harness.runInTenant(foreignTenantId, async () => {
        const foreignUser = {
          ...user,
          tenantId: foreignTenantId,
          branchId: foreignBranchId,
        };
        await expect(
          service.update(foreignUser, campaign.id, {
            version: campaign.version,
            title: 'Intrusion',
          }),
        ).rejects.toThrow(NotFoundException);
      });
      expect((await campaignRow(campaign.id)).title).toBe('Synthetic campaign');
    },
  );
  ti(
    'database rejects a product or coupon from a different branch even if service validation is bypassed',
    async () => {
      const campaign = await draft();
      await expect(
        prisma.marketingCampaign.updateMany({
          where: { tenantId, branchId, id: campaign.id },
          data: { productId: otherProductId },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
      const foreignCoupon = await prisma.coupon.create({
        data: {
          tenantId,
          branchId: otherBranchId,
          code: 'OTHER',
          type: 'PERCENT',
          percentOff: 10,
        },
      });
      await expect(
        prisma.marketingCampaign.updateMany({
          where: { tenantId, branchId, id: campaign.id },
          data: { couponId: foreignCoupon.id },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    },
  );
  ti(
    'database rejects attribution to a campaign in another branch',
    async () => {
      const campaign = await draft();
      const otherTicket = await ticket(new Date(), otherBranchId);
      await expect(
        prisma.publicOrderTicket.updateMany({
          where: { tenantId, branchId: otherBranchId, id: otherTicket.id },
          data: { marketingCampaignId: campaign.id },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    },
  );
  ti(
    'idempotent retries commit one campaign and audit, and reject a changed body for the same key',
    async () => {
      const request = {
        objective: 'product' as const,
        productId,
        channel: 'instagram_feed' as const,
      };
      const options = {
        tenantId,
        branchId,
        actorId: user.sub,
        scope: 'marketing-campaign.create',
        key: randomUUID(),
        request,
        handler: () => service.create(user, request),
      };
      const [first, second] = await Promise.all([
        kernel.runTransactional(options),
        kernel.runTransactional(options),
      ]);
      expect(first.id).toBe(second.id);
      expect(
        await prisma.marketingCampaign.count({
          where: { tenantId, branchId, id: first.id },
        }),
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            branchId,
            entity: 'MarketingCampaign',
            entityId: first.id,
            action: 'marketing.campaign_created',
          },
        }),
      ).toBe(1);
      await expect(
        kernel.runTransactional({
          ...options,
          request: { ...request, title: 'Changed' },
        }),
      ).rejects.toThrow(ConflictException);
    },
  );
  ti(
    'concurrent edits with one version yield one commit and one conflict',
    async () => {
      const campaign = await draft();
      const results = await Promise.allSettled(
        ['First', 'Second'].map((title) =>
          atomic(() =>
            service.update(user, campaign.id, {
              version: campaign.version,
              title,
            }),
          ),
        ),
      );
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const rejected = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );
      expect(rejected?.reason).toBeInstanceOf(ConflictException);
      expect((await campaignRow(campaign.id)).version).toBe(
        campaign.version + 1,
      );
    },
  );
  ti('rechecks catalog and coupon truth at readiness and export', async () => {
    const campaign = await draft();
    await prisma.product.updateMany({
      where: { tenantId, branchId, id: productId },
      data: { priceCents: 2600 },
    });
    await expect(
      atomic(() => service.ready(user, campaign.id, campaign.version)),
    ).rejects.toThrow(ConflictException);
    const updated = await atomic(() =>
      service.update(user, campaign.id, {
        version: campaign.version,
        objective: 'promotion',
        couponId,
      }),
    );
    const ready = await atomic(() =>
      service.ready(user, campaign.id, updated.version),
    );
    expect(ready.readyForUse).toBe(true);
    expect(ready.product.priceFromCents).toBe(2600);
    await prisma.coupon.updateMany({
      where: { tenantId, branchId, id: couponId },
      data: { redeemedCount: 2 },
    });
    expect((await service.findOne(user, campaign.id)).readyForUse).toBe(false);
    await expect(
      atomic(() => service.ready(user, campaign.id, ready.version)),
    ).rejects.toThrow(BadRequestException);
    await prisma.coupon.updateMany({
      where: { tenantId, branchId, id: couponId },
      data: { redeemedCount: 0 },
    });
  });
  ti(
    'associates a valid ticket once and does not overwrite it with another link',
    async () => {
      const campaign = await readyCampaign();
      const other = await readyCampaign();
      const order = await ticket();
      await Promise.all([
        associate(order.id, campaign),
        associate(order.id, campaign),
      ]);
      await associate(order.id, other);
      const saved = await prisma.publicOrderTicket.findFirstOrThrow({
        where: { tenantId, branchId, id: order.id },
      });
      expect(saved.marketingCampaignId).toBe(campaign.id);
      const results = await service.results(user, campaign.id);
      expect(results.ordersCreated).toBe(1);
      expect(results.paidRevenueCents).toBeNull();
      expect(results.incrementalRevenueCents).toBeNull();
    },
  );
  ti(
    'requires approval before the order, not merely creation of a draft',
    async () => {
      const campaign = await readyCampaign();
      const order = await ticket(new Date(campaign.approvedAt!.getTime() - 1));
      await prisma.marketingCampaign.updateMany({
        where: { tenantId, branchId, id: campaign.id },
        data: { createdAt: new Date(order.createdAt.getTime() - 1000) },
      });
      await associate(order.id, campaign);
      expect(
        (
          await prisma.publicOrderTicket.findFirstOrThrow({
            where: { tenantId, branchId, id: order.id },
          })
        ).marketingCampaignId,
      ).toBeNull();
    },
  );
  ti(
    'ignores expired retries, future orders, foreign branch orders and old tokens after edits',
    async () => {
      const campaign = await readyCampaign();
      const now = new Date();
      for (const order of [
        await ticket(new Date(now.getTime() - 86_400_001)),
        await ticket(new Date(now.getTime() + 1000)),
        await ticket(now, otherBranchId),
      ]) {
        await associate(order.id, campaign, now);
        expect(
          (
            await prisma.publicOrderTicket.findFirstOrThrow({
              where: { tenantId, branchId: order.branchId, id: order.id },
            })
          ).marketingCampaignId,
        ).toBeNull();
      }
      const order = await ticket();
      await atomic(() =>
        service.update(user, campaign.id, {
          version: campaign.version,
          title: 'New revision',
        }),
      );
      await associate(order.id, campaign);
      expect(
        (
          await prisma.publicOrderTicket.findFirstOrThrow({
            where: { tenantId, branchId, id: order.id },
          })
        ).marketingCampaignId,
      ).toBeNull();
    },
  );
  ti(
    'AI unavailable preserves the persisted campaign and deterministic kit',
    async () => {
      const campaign = await draft();
      const result = await atomic(() =>
        service.refine(user, campaign.id, campaign.version),
      );
      expect(result.ai.status).toBe('unavailable');
      expect(result.campaign.kit.source).toBe('deterministic');
      expect((await campaignRow(campaign.id)).version).toBe(campaign.version);
    },
  );
});
