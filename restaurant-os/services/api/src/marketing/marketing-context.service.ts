import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { PrismaService } from '../database/prisma.service';
import { courierPortalOrigin } from '../delivery/courier-run';
import { PublicMenuService } from '../public-store/public-menu.service';
import {
  couponForMarketing,
  eligibleMarketingCoupon,
  english,
  marketingMoney,
  marketingText,
} from './marketing.rules';
import type {
  MarketingContext,
  MarketingProduct,
  MarketingStore,
} from './marketing.types';

export type MarketingScope = { tenantId: string; branchId: string };

export function marketingScope(user: JwtPayload): MarketingScope {
  if (!user.tenantId || !user.branchId)
    throw new BadRequestException({
      code: 'MARKETING_BRANCH_REQUIRED',
      message: 'Selecione uma filial.',
    });
  return { tenantId: user.tenantId, branchId: user.branchId };
}

function publicImage(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

@Injectable()
export class MarketingContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly menu: PublicMenuService,
    private readonly config: ConfigService,
  ) {}

  async load(scope: MarketingScope, now = new Date()) {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    const [branch, settings, menu, slug, coupons] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { tenantId: scope.tenantId, id: scope.branchId },
        select: {
          name: true,
          publicStoreLogoUrl: true,
          publicOrderingEnabled: true,
          currency: true,
          locale: true,
          timezone: true,
        },
      }),
      this.prisma.branchSettings.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { currency: true, locale: true, timezone: true },
      }),
      this.menu.build({ ...scope, allBrands: true }),
      this.prisma.branchStorefrontSlug.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'ACTIVE',
        },
        select: { slug: true },
        orderBy: [
          { brandId: { sort: 'asc', nulls: 'first' } },
          { createdAt: 'asc' },
        ],
      }),
      release.PUBLIC_COUPON
        ? this.prisma.coupon.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              active: true,
              // O link divulgado aqui e o da loja principal: cupom de marca
              // daria "cupom invalido" para quem clicasse.
              brandId: null,
              storeCustomerAccountId: null,
              rewardProductId: null,
              OR: [{ endsAt: null }, { endsAt: { gt: now } }],
            },
            orderBy: { code: 'asc' },
            take: 100,
          })
        : Promise.resolve([]),
    ]);
    if (!branch) throw new NotFoundException('Filial não encontrada.');
    const orderingEnabled =
      release.PUBLIC_STOREFRONT && branch.publicOrderingEnabled;
    const store: MarketingStore = {
      name: marketingText(branch.name),
      slug: slug?.slug ?? null,
      publicUrl: orderingEnabled ? this.storeUrl(slug?.slug ?? null) : null,
      logoUrl: publicImage(branch.publicStoreLogoUrl),
      orderingEnabled,
      currency: settings?.currency ?? branch.currency,
      locale: settings?.locale ?? branch.locale,
      timeZone: settings?.timezone ?? branch.timezone,
    };
    // Reuse the checkout's public price projection, including required choices.
    const visible = menu.categories.flatMap((category) =>
      category.items.map((item) => ({ categoryId: category.id, item })),
    );
    const records = visible.length
      ? await this.prisma.product.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: { in: visible.map(({ item }) => item.id) },
          },
          select: { id: true, type: true },
        })
      : [];
    const types = new Map(records.map((product) => [product.id, product.type]));
    const products: MarketingProduct[] = visible
      .filter(({ item }) => types.has(item.id))
      .map(({ categoryId, item }) => ({
        id: item.id,
        categoryId,
        type: types.get(item.id)!,
        name: marketingText(item.name),
        description: item.description ? marketingText(item.description) : null,
        imageUrl: publicImage(item.imageUrl),
        priceCents: item.priceCents,
        priceFromCents: item.priceFromCents,
        priceLabel: `${item.modifierGroups.length ? (english(store) ? 'From ' : 'A partir de ') : ''}${marketingMoney(item.priceFromCents, store)}`,
        available: item.available,
        hasModifiers: item.modifierGroups.length > 0,
      }));
    const couponRows = coupons.filter((coupon) =>
      eligibleMarketingCoupon(coupon, now),
    );
    const context: MarketingContext = {
      store,
      products,
      categories: menu.categories.map(({ id, name }) => ({ id, name })),
      coupons: couponRows.map((coupon) => couponForMarketing(coupon, store)),
      ai: { available: false },
      limitations: english(store)
        ? [
            'No external publication or message is sent automatically.',
            'Campaign quantities are planning limits; they do not reserve inventory or add checkout restrictions.',
            'Costs, contribution margin and available kitchen capacity have not been verified for this campaign.',
          ]
        : [
            'Nenhuma publicação externa ou mensagem é enviada automaticamente.',
            'A quantidade da campanha é um limite de planejamento; não reserva estoque nem cria restrição no checkout.',
            'Custos, margem de contribuição e capacidade disponível da cozinha não foram verificados para esta campanha.',
          ],
    };
    return { context, couponRows, couponsEnabled: release.PUBLIC_COUPON };
  }

  private storeUrl(slug: string | null): string | null {
    if (!slug) return null;
    const configured = courierPortalOrigin(
      this.config.get<string>('PUBLIC_STORE_ORIGIN'),
    );
    if (!configured) return null;
    try {
      const origin = new URL(configured);
      const local =
        this.config.get<string>('NODE_ENV') !== 'production' &&
        origin.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
      if (
        (origin.protocol !== 'https:' && !local) ||
        origin.username ||
        origin.password
      )
        return null;
      return new URL(`/pedir/${encodeURIComponent(slug)}`, origin.origin).href;
    } catch {
      return null;
    }
  }
}
