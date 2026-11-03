import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type { PublicMenuService } from '../public-store/public-menu.service';
import { MarketingContextService } from './marketing-context.service';

const scope = { tenantId: 'tenant-a', branchId: 'branch-a' };
function fixture(
  origin: string,
  environment = 'production',
  imageUrl: string | null = 'https://example.com/photo.png',
  release: Record<string, unknown> = {},
  branchOrderingEnabled = true,
) {
  const prisma = {
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Loja',
        publicStoreLogoUrl: imageUrl,
        publicOrderingEnabled: branchOrderingEnabled,
        currency: 'BRL',
        locale: 'pt-BR',
        timezone: 'America/Sao_Paulo',
      }),
    },
    branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    branchStorefrontSlug: {
      findFirst: jest.fn().mockResolvedValue({ slug: 'loja' }),
    },
    coupon: { findMany: jest.fn().mockResolvedValue([]) },
    product: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'product-a', type: 'COMBO' }]),
    },
  };
  const menu = {
    build: jest.fn().mockResolvedValue({
      categories: [
        {
          id: 'category-a',
          name: 'Pizzas',
          items: [
            {
              id: 'product-a',
              name: 'Pizza',
              description: null,
              imageUrl,
              priceCents: 1000,
              priceFromCents: 2000,
              available: true,
              modifierGroups: [{}],
            },
          ],
        },
      ],
    }),
  };
  const service = new MarketingContextService(
    prisma as unknown as PrismaService,
    menu as unknown as PublicMenuService,
    new ConfigService({
      PUBLIC_STORE_ORIGIN: origin,
      NODE_ENV: environment,
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_COUPON: 'true',
      ...release,
    }),
  );
  return { service, prisma, menu };
}
describe('marketing public context', () => {
  it.each([
    [{ PUBLIC_STOREFRONT: 'false' }, true],
    [{ PUBLIC_STOREFRONT: undefined, PUBLIC_STORE_ENABLED: undefined }, true],
    [{ PUBLIC_STOREFRONT: 'true', PUBLIC_STORE_ENABLED: 'false' }, true],
    [{ PUBLIC_STOREFRONT: 'true' }, false],
  ] as const)(
    'does not advertise a usable public link when release or branch disables the store: %j, branch=%s',
    async (release, branchEnabled) => {
      const { context } = await fixture(
        'https://example.com',
        'production',
        null,
        release,
        branchEnabled,
      ).service.load(scope);
      expect(context.store.orderingEnabled).toBe(false);
      expect(context.store.publicUrl).toBeNull();
      expect(context.store.slug).toBe('loja');
      expect(context.products).toHaveLength(1);
    },
  );
  it('enables public links only when both effective release and branch allow ordering', async () => {
    const { context } = await fixture('https://example.com').service.load(
      scope,
    );
    expect(context.store.orderingEnabled).toBe(true);
    expect(context.store.publicUrl).toBe('https://example.com/pedir/loja');
  });
  it.each([{ PUBLIC_COUPON: 'false' }, { PUBLIC_STOREFRONT: 'false' }])(
    'omits coupons and does not query them when their effective release is off: %j',
    async (release) => {
      const { service, prisma } = fixture(
        'https://example.com',
        'production',
        null,
        release,
      );
      const loaded = await service.load(scope);
      expect(loaded.couponsEnabled).toBe(false);
      expect(loaded.context.coupons).toEqual([]);
      expect(loaded.couponRows).toEqual([]);
      expect(prisma.coupon.findMany).not.toHaveBeenCalled();
    },
  );
  it('uses the existing public-domain list convention, taking the last valid origin', async () => {
    const { service } = fixture(
      'https://legacy.example.com, https://pedir.example.com',
    );
    expect((await service.load(scope)).context.store.publicUrl).toBe(
      'https://pedir.example.com/pedir/loja',
    );
  });
  it.each([
    '',
    'javascript:alert(1)',
    'https://user:password@example.com',
    'https://example.com/path',
    'https://example.com?token=x',
    'http://localhost:5174',
  ])('does not fabricate unsafe production share URLs: %s', async (origin) => {
    expect(
      (await fixture(origin).service.load(scope)).context.store.publicUrl,
    ).toBeNull();
  });
  it('allows explicitly configured local HTTP only during development', async () => {
    expect(
      (
        await fixture('http://localhost:5174', 'development').service.load(
          scope,
        )
      ).context.store.publicUrl,
    ).toBe('http://localhost:5174/pedir/loja');
  });
  it.each([
    'javascript:alert(1)',
    'https://user:password@example.com/photo',
    'data:image/svg+xml,hello',
    'not a URL',
  ])('does not expose unsafe media URLs: %s', async (imageUrl) => {
    const { context } = await fixture(
      'https://example.com',
      'production',
      imageUrl,
    ).service.load(scope);
    expect(context.store.logoUrl).toBeNull();
    expect(context.products[0].imageUrl).toBeNull();
  });
  it('uses scoped public-menu prices, product type, regionalization and explicit economic limits', async () => {
    const { service, prisma, menu } = fixture('https://example.com');
    const { context } = await service.load(scope);
    expect(menu.build).toHaveBeenCalledWith({ ...scope, allBrands: true });
    expect(prisma.product.findMany).toHaveBeenCalledWith({
      where: { ...scope, id: { in: ['product-a'] } },
      select: { id: true, type: true },
    });
    expect(context.products[0]).toMatchObject({
      type: 'COMBO',
      priceCents: 1000,
      priceFromCents: 2000,
      hasModifiers: true,
    });
    expect(context.products[0].priceLabel).toContain('A partir de');
    expect(context.store).toMatchObject({
      locale: 'pt-BR',
      timeZone: 'America/Sao_Paulo',
      currency: 'BRL',
    });
    expect(context.limitations.join(' ')).toContain('margem');
  });
});
