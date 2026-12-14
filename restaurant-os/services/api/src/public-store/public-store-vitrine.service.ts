import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CouponType } from '@prisma/client';
import type { ReleaseCapabilities } from '../config/release-capabilities';
import { PrismaService } from '../database/prisma.service';
import { PublicBranchesService } from './public-branches.service';
import type { ResolvedStore } from './public-store-resolver.service';
import { publicStoreTokenKeyring } from './public-store-token-keyring';
import {
  projectLoyaltyTeaser,
  type LoyaltyTeaser,
} from './storefront-loyalty-teaser';
import {
  deriveFreeAboveCents,
  isLiveWindow,
  isPubliclyListable,
  loyaltyLevelsOf,
  projectWelcomeCoupon,
  publicScheduleOf,
  ratingOf,
  tenantRefOf,
  type LoyaltyLevel,
  type PublicBanner,
  type PublicStory,
  type WelcomeCoupon,
  MAX_BANNERS_PER_BRANCH,
  MAX_STORIES_PER_BRANCH,
} from './storefront-vitrine';
import { couponBrandScope } from '../coupons/coupons.service';

/**
 * As colunas de `BranchSettings` que a vitrine v5 le. O controller as seleciona
 * na MESMA consulta que ja fazia; este tipo e o contrato entre os dois.
 */
export type VitrineSettings = {
  publicLoyaltyTeaser?: unknown;
  publicHomeVariant?: string | null;
  publicProductVariant?: string | null;
  publicCheckoutVariant?: string | null;
  publicShowRating?: boolean | null;
  publicRatingMinReviews?: number | null;
  publicRatingSum?: number | null;
  publicRatingCount?: number | null;
  publicShowDistance?: boolean | null;
  publicShowBranchSwitcher?: boolean | null;
  publicNewBadgeDays?: number | null;
  publicUpsellProductIds?: string[] | null;
  publicOrderAcceptsTable?: boolean | null;
  publicDeliveryExtraMinutes?: number | null;
  publicScheduleEnabled?: boolean | null;
  publicScheduleMinLeadMinutes?: number | null;
  publicScheduleMaxDays?: number | null;
  publicScheduleSlotMinutes?: number | null;
  publicTrackingShowsItems?: boolean | null;
  publicTrackingShowsCourier?: boolean | null;
  publicTrackingShowsMap?: boolean | null;
  publicReviewsEnabled?: boolean | null;
  publicCustomerLoginEnabled?: boolean | null;
  publicContactViaWhatsApp?: boolean | null;
};

/**
 * O QUE A LOJA v5 GANHOU NO CABECALHO (plano §3.2, `GET /s/:slug`).
 *
 * Toda chave e aditiva e "ausente/null = desligado": um bundle antigo da loja
 * ignora o que nao conhece, e um bundle novo contra uma API antiga cai nos
 * padroes da tela. Nada de `iconUrl` (D21) e nunca `publicStorePauseReason`
 * (S-22 — texto livre do gerente nao e publicacao).
 */
export type VitrinePayload = {
  loyaltyTeaser: LoyaltyTeaser;
  tenantRef: string;
  network: { name: string };
  branchLabel: string;
  tagline: string | null;
  contactViaWhatsApp: boolean;
  variants: { home: string; product: string; checkout: string };
  banners: PublicBanner[];
  stories: PublicStory[];
  openingHours: Array<{ weekday: number; opensAt: string; closesAt: string }>;
  location: { latitude: number; longitude: number } | null;
  rating: { average: number; count: number } | null;
  loyalty: {
    name: string;
    pointsPerReal: number;
    levels: LoyaltyLevel[];
  } | null;
  schedule: {
    enabled: boolean;
    minLeadMinutes: number;
    maxDays: number;
    slotMinutes: number;
  };
  delivery: { extraMinutes: number; freeAboveCents: number | null };
  upsellProductIds: string[];
  newBadgeDays: number;
  tracking: { showsItems: boolean; showsCourier: boolean; showsMap: boolean };
  welcomeCoupon: WelcomeCoupon | null;
  /** As seis chaves novas de `capabilities`, resolvidas release × settings. */
  capabilities: {
    customerLogin: boolean;
    customerPasswordLogin: boolean;
    customerOtpLogin: boolean;
    reviews: boolean;
    loyalty: boolean;
    branches: boolean;
    couponsList: boolean;
    table: boolean;
  };
  /** `fulfillment.table`, ao lado de pickup/delivery. */
  fulfillmentTable: boolean;
};

/**
 * A VITRINE v5 — as leituras a mais do `GET /s/:slug`, num servico proprio.
 *
 * POR QUE NAO DENTRO DO CONTROLLER. `PublicStoreController.store()` carrega o
 * bloco congelado do trilho de pagamento, e os specs de contrato o constroem
 * por POSICAO com um `prisma` que so conhece `branchSettings`. Cada consulta
 * nova la dentro seria uma linha a mais no diff congelado e um `TypeError` em
 * vinte testes. Aqui as sete leituras novas moram juntas, o controller as
 * recebe como UM objeto e as espalha no payload — e quem constroi o controller
 * a mao sem este servico recebe a vitrine "desligada" (ver `VITRINE_OFF`),
 * que e o mesmo comportamento da API antes desta frente existir.
 *
 * Toda consulta leva `tenantId` E `branchId` literais (gate zero), exceto duas
 * autorizadas em `TENANT_WIDE_ALLOWLIST`: o programa do clube (modelo do
 * tenant, presa por `enabled`) e a contagem de filiais irmas, que vem de
 * `PublicBranchesService` e ja esta autorizada la. `Tenant` e modelo GLOBAL.
 */
@Injectable()
export class PublicStoreVitrineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly branches: PublicBranchesService,
  ) {}

  /**
   * Na loja de uma marca separada, o destaque da filial aponta para a COPIA
   * dela: o id original nao esta naquele cardapio e sumiria da vitrine.
   */
  private async upsellFor(store: ResolvedStore, ids: string[]) {
    if (!store.brandId || ids.length === 0) return ids;
    const copies = await this.prisma.product.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        sourceProductId: { in: ids },
        category: { brands: { some: { brandId: store.brandId } } },
      },
      select: { id: true, sourceProductId: true },
    });
    if (copies.length === 0) return ids;
    const copyOf = new Map(
      copies.map((copy) => [copy.sourceProductId as string, copy.id]),
    );
    return ids.map((id) => copyOf.get(id) ?? id);
  }

  async build(
    store: ResolvedStore,
    settings: VitrineSettings | null,
    release: Pick<
      ReleaseCapabilities,
      | 'PUBLIC_CUSTOMER_LOGIN'
      | 'PUBLIC_CUSTOMER_PASSWORD_LOGIN'
      | 'PUBLIC_TABLE'
      | 'PUBLIC_COUPON'
    >,
    now = new Date(),
  ): Promise<VitrinePayload> {
    const [
      tenant,
      branch,
      banners,
      stories,
      openingHours,
      loyaltyProgram,
      welcome,
      freeShipping,
      publishedBranches,
    ] = await Promise.all([
      // `Tenant` e modelo global: nao ha `tenantId` a filtrar, o `id` E o tenant.
      this.prisma.tenant.findUnique({
        where: { id: store.tenantId },
        select: { name: true, publicNetworkName: true },
      }),
      this.prisma.branch.findFirst({
        where: { tenantId: store.tenantId, id: store.branchId },
        select: {
          publicStoreLabel: true,
          publicStoreTagline: true,
          latitude: true,
          longitude: true,
        },
      }),
      this.prisma.storefrontBanner.findMany({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          brandId: store.brandId ?? null,
          active: true,
        },
        select: {
          id: true,
          eyebrow: true,
          title: true,
          subtitle: true,
          imageUrl: true,
          focalX: true,
          focalY: true,
          gradientKey: true,
          emoji: true,
          targetKind: true,
          targetRef: true,
          startsAt: true,
          endsAt: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        // Um a mais que o teto para a janela poder filtrar sem faltar cartao.
        take: MAX_BANNERS_PER_BRANCH * 2,
      }),
      this.prisma.storefrontStory.findMany({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          brandId: store.brandId ?? null,
          active: true,
        },
        select: {
          id: true,
          label: true,
          imageUrl: true,
          gradientKey: true,
          emoji: true,
          targetKind: true,
          targetRef: true,
          startsAt: true,
          endsAt: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        take: MAX_STORIES_PER_BRANCH * 2,
      }),
      this.prisma.branchOpeningHours.findMany({
        where: { tenantId: store.tenantId, branchId: store.branchId },
        select: { weekday: true, opensAt: true, closesAt: true },
        orderBy: [{ weekday: 'asc' }, { opensAt: 'asc' }],
      }),
      // Leitura de tenant inteiro autorizada (TENANT_WIDE_ALLOWLIST): o clube e
      // da REDE, nao da filial. `enabled` e a chave de identidade declarada —
      // a linha e unica por tenant, e so o programa LIGADO interessa aqui.
      this.prisma.loyaltyProgram.findFirst({
        where: { tenantId: store.tenantId, enabled: true },
        select: { name: true, pointsPerReal: true, levels: true },
      }),
      this.prisma.coupon.findFirst({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          ...couponBrandScope(store.brandId),
          isWelcome: true,
          isPublic: true,
          active: true,
          storeCustomerAccountId: null,
        },
        select: {
          code: true,
          type: true,
          active: true,
          isPublic: true,
          isWelcome: true,
          firstOrderOnly: true,
          headline: true,
          description: true,
          percentOff: true,
          amountOffCents: true,
          minSubtotalCents: true,
          appliesToPickup: true,
          appliesToDelivery: true,
          startsAt: true,
          endsAt: true,
          maxRedemptions: true,
          redeemedCount: true,
          maxRedemptionsPerPhone: true,
          storeCustomerAccountId: true,
        },
      }),
      this.prisma.coupon.findMany({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          ...couponBrandScope(store.brandId),
          type: CouponType.FREE_SHIPPING,
          active: true,
          appliesToDelivery: true,
          maxRedemptionsPerPhone: 0,
          storeCustomerAccountId: null,
        },
        select: {
          type: true,
          active: true,
          appliesToDelivery: true,
          minSubtotalCents: true,
          startsAt: true,
          endsAt: true,
          maxRedemptions: true,
          redeemedCount: true,
          maxRedemptionsPerPhone: true,
          storeCustomerAccountId: true,
        },
        take: 10,
      }),
      this.branches.publishedBranchCount(store).catch(() => 1),
    ]);

    const showDistance = settings?.publicShowDistance ?? false;
    const hasCoordinates = branch?.latitude != null && branch.longitude != null;
    const acceptsTable =
      release.PUBLIC_TABLE && (settings?.publicOrderAcceptsTable ?? false);
    const customerLogin =
      (release.PUBLIC_CUSTOMER_LOGIN ||
        release.PUBLIC_CUSTOMER_PASSWORD_LOGIN === true) &&
      (settings?.publicCustomerLoginEnabled ?? false);

    return {
      tenantRef: tenantRefOf(
        store.tenantId,
        publicStoreTokenKeyring(this.config).current,
      ),
      // `null` cai no nome da filial, como a tela do dono promete (§2.1).
      // Na loja de uma marca, nada revela a loja principal nem a rede: para o
      // cliente, a Dona Helena e so a Dona Helena.
      network: {
        name: store.brandId
          ? store.name
          : (tenant?.publicNetworkName ?? store.name),
      },
      branchLabel: store.brandId
        ? store.name
        : (branch?.publicStoreLabel ?? store.name),
      tagline: store.brandId ? null : (branch?.publicStoreTagline ?? null),
      contactViaWhatsApp: settings?.publicContactViaWhatsApp ?? false,
      variants: {
        home: settings?.publicHomeVariant ?? 'CAPA',
        product: settings?.publicProductVariant ?? 'PAGE',
        checkout: settings?.publicCheckoutVariant ?? 'SINGLE',
      },
      banners: banners
        .filter((row) => isLiveWindow(now, row))
        .slice(0, MAX_BANNERS_PER_BRANCH)
        .map((row) => ({
          id: row.id,
          eyebrow: row.eyebrow,
          title: row.title,
          subtitle: row.subtitle,
          imageUrl: row.imageUrl,
          focalX: row.focalX,
          focalY: row.focalY,
          gradientKey: row.gradientKey,
          emoji: row.emoji,
          targetKind: row.targetKind,
          targetRef: row.targetRef,
        })),
      stories: stories
        .filter((row) => isLiveWindow(now, row))
        .slice(0, MAX_STORIES_PER_BRANCH)
        .map((row) => ({
          id: row.id,
          label: row.label,
          imageUrl: row.imageUrl,
          gradientKey: row.gradientKey,
          emoji: row.emoji,
          targetKind: row.targetKind,
          targetRef: row.targetRef,
        })),
      openingHours,
      // A coordenada da filial SO sai quando ela ligou a distancia (D12): e a
      // unica coisa deste payload que nao esta em nenhum cartao de visita.
      location:
        showDistance && hasCoordinates
          ? { latitude: branch.latitude!, longitude: branch.longitude! }
          : null,
      // A nota e da filial: marca nova nao herda a reputacao de outra loja.
      rating: ratingOf({
        showRating: !store.brandId && (settings?.publicShowRating ?? false),
        minReviews: settings?.publicRatingMinReviews ?? 10,
        sum: settings?.publicRatingSum ?? 0,
        count: settings?.publicRatingCount ?? 0,
      }),
      // O clube so aparece com login: pontos exigem telefone verificado (D7).
      loyalty:
        loyaltyProgram && customerLogin
          ? {
              name: store.brandId ? store.name : loyaltyProgram.name,
              pointsPerReal: loyaltyProgram.pointsPerReal,
              levels: loyaltyLevelsOf(loyaltyProgram.levels),
            }
          : null,
      schedule: publicScheduleOf(settings ?? {}),
      loyaltyTeaser: projectLoyaltyTeaser(
        store.brandId ? null : settings?.publicLoyaltyTeaser,
        this.config.get<string>('MEDIA_PUBLIC_BASE_URL'),
      ),
      delivery: {
        extraMinutes: settings?.publicDeliveryExtraMinutes ?? 15,
        freeAboveCents: release.PUBLIC_COUPON
          ? deriveFreeAboveCents(freeShipping, now)
          : null,
      },
      upsellProductIds: await this.upsellFor(
        store,
        settings?.publicUpsellProductIds ?? [],
      ),
      newBadgeDays: settings?.publicNewBadgeDays ?? 14,
      tracking: {
        showsItems: settings?.publicTrackingShowsItems ?? true,
        showsCourier: settings?.publicTrackingShowsCourier ?? false,
        showsMap: settings?.publicTrackingShowsMap ?? false,
      },
      welcomeCoupon:
        release.PUBLIC_COUPON && welcome && isPubliclyListable(welcome, now)
          ? projectWelcomeCoupon(welcome)
          : null,
      capabilities: {
        customerLogin,
        customerPasswordLogin:
          customerLogin && release.PUBLIC_CUSTOMER_PASSWORD_LOGIN === true,
        customerOtpLogin: customerLogin && release.PUBLIC_CUSTOMER_LOGIN,
        reviews: settings?.publicReviewsEnabled ?? false,
        loyalty: loyaltyProgram !== null && customerLogin,
        // O seletor so faz sentido com DUAS filiais publicando; desligar aqui
        // esconde a folha nesta filial, e a lista continua respondendo (S-15).
        branches:
          !store.brandId &&
          (settings?.publicShowBranchSwitcher ?? true) &&
          publishedBranches >= 2,
        couponsList: release.PUBLIC_COUPON,
        table: acceptsTable,
      },
      fulfillmentTable: acceptsTable,
    };
  }
}

/**
 * A VITRINE "DESLIGADA" — o que o payload publica quando o controller foi
 * montado sem este servico (specs por posicao). Cada chave no seu padrao de
 * "ausente/nulo = desligado", e nunca `undefined`: chave que some conforme o
 * caso e o que faz a tela do cliente virar `undefined`.
 */
export const VITRINE_OFF: VitrinePayload = {
  loyaltyTeaser: projectLoyaltyTeaser(null),
  tenantRef: '',
  network: { name: '' },
  branchLabel: '',
  tagline: null,
  contactViaWhatsApp: false,
  variants: { home: 'CAPA', product: 'PAGE', checkout: 'SINGLE' },
  banners: [],
  stories: [],
  openingHours: [],
  location: null,
  rating: null,
  loyalty: null,
  // `enabled: false` desde 03/10/2026 (R4): o agendamento saiu da loja por
  // decisao do dono, e o padrao do schema virou `false` — "desligado" aqui
  // tambem, como o resto desta vitrine.
  schedule: { enabled: false, minLeadMinutes: 30, maxDays: 7, slotMinutes: 30 },
  delivery: { extraMinutes: 15, freeAboveCents: null },
  upsellProductIds: [],
  newBadgeDays: 14,
  tracking: { showsItems: true, showsCourier: false, showsMap: false },
  welcomeCoupon: null,
  capabilities: {
    customerLogin: false,
    customerPasswordLogin: false,
    customerOtpLogin: false,
    reviews: false,
    loyalty: false,
    branches: false,
    couponsList: false,
    table: false,
  },
  fulfillmentTable: false,
};
