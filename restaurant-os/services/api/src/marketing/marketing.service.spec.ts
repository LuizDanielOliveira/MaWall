import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { MarketingCampaign } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { MarketingAiService } from './marketing-ai.service';
import type { MarketingContextService } from './marketing-context.service';
import { marketingFactsHash } from './marketing.rules';
import { MarketingService } from './marketing.service';
import type { MarketingContext, MarketingProduct } from './marketing.types';

const user = {
  sub: 'actor-a',
  tenantId: 'tenant-a',
  branchId: 'branch-a',
} as JwtPayload;
const now = new Date('2026-10-26T12:00:00Z');
const product: MarketingProduct = {
  id: 'product-a',
  categoryId: null,
  type: 'SIMPLE',
  name: 'Pizza',
  description: null,
  imageUrl: null,
  priceCents: 1000,
  priceFromCents: 1500,
  priceLabel: 'A partir de R$ 15,00',
  available: true,
  hasModifiers: true,
};
function fixture() {
  const context: MarketingContext = {
    store: {
      name: 'Loja',
      slug: 'loja',
      publicUrl: 'https://example.com/pedir/loja',
      logoUrl: null,
      orderingEnabled: true,
      currency: 'BRL',
      locale: 'pt-BR',
      timeZone: 'America/Sao_Paulo',
    },
    products: [{ ...product }],
    categories: [],
    coupons: [],
    ai: { available: false },
    limitations: ['Sem envio automático.'],
  };
  let row: MarketingCampaign = {
    id: 'campaign-a',
    tenantId: user.tenantId,
    branchId: user.branchId!,
    productId: product.id,
    couponId: null,
    title: 'Pizza',
    objective: 'product',
    channel: 'instagram_feed',
    tone: 'friendly',
    status: 'DRAFT',
    version: 1,
    approvedAt: null,
    startsAt: null,
    endsAt: null,
    quantityLimit: null,
    brief: '',
    productSnapshot: product,
    factsHash: marketingFactsHash(product, null, context.store),
    aiHeadline: null,
    aiOpening: null,
    publicToken: 'a'.repeat(48),
    createdBy: user.sub,
    createdAt: now,
    updatedAt: now,
  };
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: user.branchId }]),
    marketingCampaign: {
      findFirst: jest
        .fn()
        .mockImplementation(() => Promise.resolve({ ...row })),
      findMany: jest
        .fn()
        .mockImplementation(() => Promise.resolve([{ ...row }])),
      count: jest.fn().mockResolvedValue(0),
      create: jest
        .fn()
        .mockImplementation(
          ({ data }: { data: Partial<MarketingCampaign> }) => {
            row = { ...row, ...data };
            return Promise.resolve({ ...row });
          },
        ),
      updateMany: jest.fn().mockImplementation(
        ({
          data,
        }: {
          data: Partial<Omit<MarketingCampaign, 'version'>> & {
            version?: { increment: number };
          };
        }) => {
          const { version, ...fields } = data;
          row = {
            ...row,
            ...fields,
            version: row.version + (version?.increment ?? 0),
          };
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    coupon: { findFirst: jest.fn().mockResolvedValue(null) },
    publicOrderTicket: {
      groupBy: jest.fn().mockResolvedValue([
        { status: 'ACCEPTED', _count: { _all: 2 }, _sum: { totalCents: 6000 } },
        {
          status: 'CANCELLED',
          _count: { _all: 1 },
          _sum: { totalCents: 2000 },
        },
      ]),
    },
  };
  const contexts = {
    load: jest
      .fn()
      .mockResolvedValue({ context, couponRows: [], couponsEnabled: true }),
  };
  const ai = {
    availability: jest
      .fn()
      .mockResolvedValue({ available: false, reasonCode: 'disabled' }),
    refine: jest
      .fn()
      .mockResolvedValue({ creative: null, reasonCode: 'credit_exhausted' }),
  };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new MarketingService(
    prisma as unknown as PrismaService,
    contexts as unknown as MarketingContextService,
    ai as unknown as MarketingAiService,
    audit as unknown as AuditLogService,
  );
  return {
    service,
    prisma,
    context,
    contexts,
    ai,
    audit,
    row: () => row,
    patch: (patch: Partial<MarketingCampaign>) => {
      row = { ...row, ...patch };
    },
  };
}

describe('marketing campaign lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
  });
  afterEach(() => jest.useRealTimers());
  it('requires branch scope before reading any data', async () => {
    const { service, prisma } = fixture();
    await expect(
      service.findOne({ ...user, branchId: null }, 'campaign-a'),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.marketingCampaign.findFirst).not.toHaveBeenCalled();
  });
  it('uses tenant and branch on reads, cursor resolution and mutations', async () => {
    const { service, prisma } = fixture();
    await service.update(user, 'campaign-a', { version: 1, title: 'Outro' });
    expect(prisma.marketingCampaign.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        id: 'campaign-a',
      },
    });
    expect(prisma.marketingCampaign.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          id: 'campaign-a',
          version: 1,
          status: { not: 'ARCHIVED' },
        },
      }),
    );
    await service.list(user, { cursor: 'campaign-a', limit: 2 });
    expect(prisma.marketingCampaign.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: user.tenantId,
          branchId: user.branchId,
        }) as unknown,
        take: 3,
      }),
    );
  });
  it('returns not found for an inaccessible campaign without leaking its data', async () => {
    const { service, prisma } = fixture();
    prisma.marketingCampaign.findFirst.mockResolvedValue(null);
    await expect(service.results(user, 'foreign-id')).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.publicOrderTicket.groupBy).not.toHaveBeenCalled();
  });
  it('stores server prices, a random token and draft state; audit omits token and content', async () => {
    const { service, prisma, audit, row } = fixture();
    const view = await service.create(user, {
      objective: 'product',
      productId: product.id,
      channel: 'instagram_feed',
      priceCents: 1,
      status: 'READY',
    } as never);
    expect(row().publicToken).toMatch(/^[a-f0-9]{48}$/u);
    expect(row().publicToken).not.toBe('a'.repeat(48));
    expect(view.product.priceFromCents).toBe(1500);
    expect(view.status).toBe('DRAFT');
    expect(view.shareUrl).toBeNull();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.marketingCampaign.create).toHaveBeenCalledWith({
      data: expect.not.objectContaining({ priceCents: 1 }) as unknown,
    });
    expect(JSON.stringify(audit.create.mock.calls)).not.toContain(
      row().publicToken,
    );
  });
  it('limits persisted campaigns before creating another', async () => {
    const { service, prisma } = fixture();
    prisma.marketingCampaign.count.mockResolvedValue(1000);
    await expect(
      service.create(user, {
        objective: 'product',
        productId: product.id,
        channel: 'instagram_feed',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.marketingCampaign.create).not.toHaveBeenCalled();
  });
  it('cannot invent a combo from a simple product or use a foreign product', async () => {
    const { service, prisma } = fixture();
    for (const patch of [
      { objective: 'combo' },
      { productId: 'foreign-product' },
    ]) {
      await expect(
        service.create(user, {
          objective: 'product',
          productId: product.id,
          channel: 'instagram_feed',
          ...patch,
        } as never),
      ).rejects.toThrow(BadRequestException);
    }
    expect(prisma.marketingCampaign.create).not.toHaveBeenCalled();
  });
  it('allows a promotion draft but blocks readiness without a real coupon', async () => {
    const { service, patch, prisma } = fixture();
    patch({ objective: 'promotion' });
    expect(
      (await service.findOne(user, 'campaign-a')).warnings.join(' '),
    ).toContain('cupom válido');
    await expect(service.ready(user, 'campaign-a', 1)).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
  });
  it('rejects a coupon outside this tenant and branch', async () => {
    const { service, prisma } = fixture();
    await expect(
      service.update(user, 'campaign-a', {
        version: 1,
        couponId: 'foreign-coupon',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.coupon.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        id: 'foreign-coupon',
      },
    });
    expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'cannot recover or advertise a coupon from fallback/cache when its public release is off (cached=%s)',
    async (cached) => {
      const { service, context, contexts, patch, prisma, ai } = fixture();
      const coupon = {
        id: 'coupon-a',
        code: 'DISABLED-OFFER',
        active: true,
        type: 'PERCENT',
        percentOff: 10,
        amountOffCents: null,
        minSubtotalCents: 0,
        startsAt: null,
        endsAt: null,
        maxRedemptions: null,
        redeemedCount: 0,
        maxRedemptionsPerPhone: null,
        storeCustomerAccountId: null,
        rewardProductId: null,
        appliesToPickup: true,
        appliesToDelivery: true,
        firstOrderOnly: false,
      };
      patch({
        objective: 'promotion',
        couponId: coupon.id,
        status: 'READY',
        approvedAt: now,
      });
      contexts.load.mockResolvedValue({
        context,
        couponRows: cached ? [coupon] : [],
        couponsEnabled: false,
      });
      prisma.coupon.findFirst.mockResolvedValue(coupon);
      const view = await service.findOne(user, 'campaign-a');
      expect(view.couponId).toBe(coupon.id);
      expect(view.coupon).toBeNull();
      expect(view.readyForUse).toBe(false);
      expect(view.shareUrl).toBeNull();
      expect(view.kit.caption).not.toContain(coupon.code);
      for (const attempt of [
        () => service.ready(user, 'campaign-a', 1),
        () => service.refine(user, 'campaign-a', 1),
        () =>
          service.update(user, 'campaign-a', { version: 1, title: 'Review' }),
        () =>
          service.create(user, {
            objective: 'promotion',
            productId: product.id,
            channel: 'instagram_feed',
            couponId: coupon.id,
          }),
      ]) {
        await expect(attempt()).rejects.toMatchObject({
          response: { code: 'MARKETING_COUPON_DISABLED' },
        });
      }
      expect(prisma.coupon.findFirst).not.toHaveBeenCalled();
      expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
      expect(prisma.marketingCampaign.create).not.toHaveBeenCalled();
      expect(ai.refine).not.toHaveBeenCalled();
    },
  );
  it('keeps a promotion without a coupon as a draft, but does not spend AI credit while coupons are disabled', async () => {
    const { service, context, contexts, ai } = fixture();
    contexts.load.mockResolvedValue({
      context,
      couponRows: [],
      couponsEnabled: false,
    });
    const draft = await service.create(user, {
      objective: 'promotion',
      productId: product.id,
      channel: 'instagram_feed',
    });
    expect(draft.status).toBe('DRAFT');
    expect(draft.readyForUse).toBe(false);
    expect(draft.shareUrl).toBeNull();
    await expect(
      service.refine(user, draft.id, draft.version),
    ).rejects.toMatchObject({
      response: { code: 'MARKETING_COUPON_DISABLED' },
    });
    await expect(service.ready(user, draft.id, draft.version)).rejects.toThrow(
      BadRequestException,
    );
    expect(ai.refine).not.toHaveBeenCalled();
  });
  it('keeps non-coupon draft refinement available when public coupons are disabled', async () => {
    const { service, context, contexts, ai } = fixture();
    contexts.load.mockResolvedValue({
      context,
      couponRows: [],
      couponsEnabled: false,
    });
    expect((await service.refine(user, 'campaign-a', 1)).ai.status).toBe(
      'unavailable',
    );
    expect(ai.refine).toHaveBeenCalledTimes(1);
  });
  it('approves with a timestamp and fresh token only after validation', async () => {
    const { service, row } = fixture();
    const view = await service.ready(user, 'campaign-a', 1);
    expect(view.approvedAt).toBe(now.toISOString());
    expect(view.readyForUse).toBe(true);
    expect(new URL(view.shareUrl!).searchParams.get('mc')).toBe(
      row().publicToken,
    );
    expect(row().publicToken).not.toBe('a'.repeat(48));
  });
  it.each(['DRAFT', 'READY'])(
    'blocks readiness and sharing for %s campaigns when the public store is disabled',
    async (status) => {
      const { service, context, patch, prisma } = fixture();
      patch({ status, approvedAt: status === 'READY' ? now : null });
      // Keep the configured URL to prove the effective ordering flag itself
      // blocks old approved campaigns, independently of catalog fact changes.
      context.store.orderingEnabled = false;
      const view = await service.findOne(user, 'campaign-a');
      expect(view.readyForUse).toBe(false);
      expect(view.shareUrl).toBeNull();
      expect(view.warnings.join(' ')).toContain('loja pública');
      await expect(service.ready(user, 'campaign-a', 1)).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
    },
  );
  it('does not reset approval time when an unchanged ready campaign is reconfirmed', async () => {
    const { service, patch, prisma } = fixture();
    const approvedAt = new Date(now.getTime() - 1000);
    patch({ status: 'READY', approvedAt });
    expect((await service.ready(user, 'campaign-a', 1)).approvedAt).toBe(
      approvedAt.toISOString(),
    );
    expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
  });
  it('invalidates ready state and old links on edit and clears prior AI text', async () => {
    const { service, patch, row } = fixture();
    patch({
      status: 'READY',
      approvedAt: now,
      aiHeadline: 'Conheça o cardápio',
      aiOpening: 'Escolha seu favorito.',
    });
    const view = await service.update(user, 'campaign-a', {
      version: 1,
      title: 'Revisão',
    });
    expect(view).toMatchObject({
      status: 'DRAFT',
      approvedAt: null,
      shareUrl: null,
      version: 2,
    });
    expect(row().publicToken).not.toBe('a'.repeat(48));
    expect(row().aiHeadline).toBeNull();
  });
  it('refuses stale catalog facts even on a second readiness request', async () => {
    const { service, context, patch, prisma } = fixture();
    patch({ status: 'READY', approvedAt: now });
    context.products[0].priceFromCents = 1700;
    const view = await service.findOne(user, 'campaign-a');
    expect(view.readyForUse).toBe(false);
    expect(view.shareUrl).toBeNull();
    await expect(service.ready(user, 'campaign-a', 1)).rejects.toThrow(
      ConflictException,
    );
    expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
  });
  it.each([{ version: 2 }, { status: 'ARCHIVED' }])(
    'rejects stale or archived updates %j',
    async (patchValue) => {
      const { service, patch, prisma } = fixture();
      patch(patchValue);
      await expect(
        service.update(user, 'campaign-a', { version: 1, title: 'Attempt' }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
    },
  );
  it('reports a concurrent lost CAS instead of overwriting a new version', async () => {
    const { service, prisma } = fixture();
    prisma.marketingCampaign.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.update(user, 'campaign-a', { version: 1 }),
    ).rejects.toThrow(ConflictException);
  });
  it('keeps the deterministic kit and all persisted fields when credits are exhausted', async () => {
    const { service, prisma, row } = fixture();
    const before = { ...row() };
    const result = await service.refine(user, 'campaign-a', 1);
    expect(result.ai).toMatchObject({
      status: 'unavailable',
      reasonCode: 'credit_exhausted',
    });
    expect(result.ai.message).toContain('sem crédito');
    expect(result.campaign.kit.source).toBe('deterministic');
    expect(row()).toEqual(before);
    expect(prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
  });
  it('returns the current campaign if another edit completes while AI fails', async () => {
    const { service, ai, patch } = fixture();
    ai.refine.mockImplementation(() => {
      patch({ version: 2, title: 'Concurrent edit' });
      return Promise.resolve({
        creative: null,
        reasonCode: 'credit_exhausted',
      });
    });
    expect(
      (await service.refine(user, 'campaign-a', 1)).campaign,
    ).toMatchObject({ version: 2, title: 'Concurrent edit' });
  });
  it('a successful AI suggestion returns to draft and requires owner approval', async () => {
    const { service, ai, patch, row } = fixture();
    patch({ status: 'READY', approvedAt: now });
    ai.refine.mockResolvedValue({
      creative: {
        headline: 'Conheça o cardápio',
        opening: 'Escolha seu favorito.',
      },
    });
    const result = await service.refine(user, 'campaign-a', 1);
    expect(result.campaign).toMatchObject({
      status: 'DRAFT',
      approvedAt: null,
      readyForUse: false,
      shareUrl: null,
    });
    expect(result.campaign.product.priceFromCents).toBe(1500);
    expect(row().publicToken).not.toBe('a'.repeat(48));
    expect(result.campaign.warnings.join(' ')).toContain('não verificada');
  });
  it('rejects a late successful AI response after a concurrent edit without overwriting it', async () => {
    const { service, ai, patch, prisma, row } = fixture();
    ai.refine.mockImplementation(() => {
      patch({
        version: 2,
        title: 'Concurrent edit',
        publicToken: 'b'.repeat(48),
      });
      return Promise.resolve({
        creative: {
          headline: 'Conheça nosso cardápio',
          opening: 'Escolha seu favorito.',
        },
      });
    });
    prisma.marketingCampaign.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.refine(user, 'campaign-a', 1)).rejects.toThrow(
      ConflictException,
    );
    expect(row()).toMatchObject({
      version: 2,
      title: 'Concurrent edit',
      publicToken: 'b'.repeat(48),
      aiHeadline: null,
      aiOpening: null,
    });
  });
  it('results are scoped aggregates without customer details or fabricated payment/incremental metrics', async () => {
    const { service, prisma } = fixture();
    const results = await service.results(user, 'campaign-a');
    expect(prisma.publicOrderTicket.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          marketingCampaignId: 'campaign-a',
        },
      }),
    );
    expect(results).toMatchObject({
      ordersCreated: 3,
      ordersAccepted: 2,
      ordersCancelled: 1,
      associatedOrderValueCents: 8000,
      acceptedOrderValueCents: 6000,
      paidRevenueCents: null,
      incrementalRevenueCents: null,
      visits: null,
      conversionPercent: null,
    });
    expect(results).not.toHaveProperty('customers');
  });
});
