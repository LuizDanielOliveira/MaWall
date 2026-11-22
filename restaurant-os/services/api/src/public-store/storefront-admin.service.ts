import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CouponType,
  Prisma,
  PublicOrderTicketStatus,
  StorefrontSlugStatus,
} from '@prisma/client';
import {
  localDateKey,
  MAX_PUBLIC_ORDER_CENTS,
} from '@restaurant-os/money-core';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { PrismaService } from '../database/prisma.service';
import { READY_CLOCK_DEFAULTS } from '../kitchen/ready-clock';
import { ClientIpTrustObserver } from '../observability/client-ip-trust.observer';
import { RealtimeService } from '../realtime/realtime.service';
import { ensureBranchSettingsWithin } from '../settings/ensure-branch-settings';
import { CustomerRegistrationCapService } from './customer/customer-registration-cap';
import {
  accountRequirementOf,
  blocksTurningRequirementOn,
  customerLoginAvailable,
  requireAccountNeedsLoginMessage,
  STOREFRONT_REQUIRE_ACCOUNT_NEEDS_LOGIN,
  type AccountRequirementBlockedReason,
} from './store-account-requirement';
import {
  normalizeSlug,
  PublicStoreResolverService,
} from './public-store-resolver.service';
import { QuoteQuotaService } from './quote-quota.service';
import { StorefrontFunnelService } from './storefront-funnel.service';
import { normalizeImageUrlInput } from './storefront-image-url';
import {
  normalizeLoyaltyTeaserInput,
  projectLoyaltyTeaser,
  type LoyaltyTeaser,
} from './storefront-loyalty-teaser';
import {
  deriveFreeAboveCents,
  MAX_UPSELL_PRODUCTS,
  type AutoAcceptDeliveryMode,
  type CheckoutVariant,
  type HomeVariant,
  type ProductVariant,
} from './storefront-vitrine';

/**
 * O CODIGO do cupom automatico de "frete gratis acima de X" (D11). Fixo e
 * reservado: e assim que o helper encontra a promocao da casa para ajusta-la em
 * vez de criar uma segunda, e e assim que a tela do dono a reconhece na lista.
 * Nenhum cliente digita este codigo — o cupom e automatico e nao e publico.
 */
export const FREE_DELIVERY_COUPON_CODE = 'FRETEGRATISAUTO';

export type StorefrontConfig = {
  loyaltyTeaser: LoyaltyTeaser;
  enabled: boolean;
  brandStoreCount: number;
  slug: string | null;
  retiredSlugs: string[];
  logoUrl: string | null;
  coverUrl: string | null;
  description: string | null;
  contactPhone: string | null;
  autoAccept: boolean;
  acceptsDelivery: boolean;
  acceptsPickup: boolean;
  minOrderCents: number;
  prepMinutesMin: number;
  prepMinutesMax: number;
  notice: string | null;
  /** Tema da vitrine — no vocabulario minusculo que a loja publica consome. */
  theme: 'light' | 'dark' | 'auto';
  /** Pix online: lido pelo servico de pedidos e ate agora sem tela que gravasse. */
  onlinePixMode: 'DISABLED' | 'OFFERED' | 'REQUIRED';
  prepayAboveCents: number;
  /**
   * Vale-refeicao na porta. Booleano porque nao existe "exigir vale" — ver
   * `publicOrderAcceptsVoucher` no schema.
   */
  acceptsVoucher: boolean;
  /**
   * Cartao pago dentro do link. Booleano pelo mesmo motivo do vale: nao existe
   * "exigir cartao" — quem quer o dinheiro antes de produzir usa o Pix, que e
   * mais barato para a loja e nao vira contestacao meses depois.
   */
  acceptsOnlineCard: boolean;
  /** As tres formas que se pagam na porta. Nascem LIGADAS — ver o schema. */
  acceptsCashOnDelivery: boolean;
  acceptsCardOnDelivery: boolean;
  acceptsPixOnDelivery: boolean;
  /** O pedido pago online so chega a loja depois que o dinheiro entra. */
  paymentFirst: boolean;
  /** Teto de parcelas da filial. `1` = so a vista. */
  cardMaxInstallments: number;
  /** Piso por parcela, em centavos. `0` desliga o piso. */
  cardMinInstallmentCents: number;
  /** Os oito tetos, na MESMA nomenclatura que a tela usa para escreve-los. */
  hourlyCap: number;
  hourlyValueCapCents: number;
  maxOrderCents: number;
  maxItems: number;
  maxChangeCents: number;
  changeHourlyCapCents: number;
  quoteHourlyCap: number;
  autoAcceptHourlyCap: number;
  /** Aceite automatico na entrega: nunca, so a paga pelo link, ou toda. */
  autoAcceptDelivery: AutoAcceptDeliveryMode;
  /**
   * Consumo da hora corrente no teto agregado de cotacoes de entrega.
   *
   * E AQUI, e nao no `/metrics`, que o consumo por filial aparece: este
   * endpoint ja exige `branch.manage` e ja e escopado ao tenant de quem chama,
   * enquanto uma serie Prometheus rotulada por filial cresceria com o numero de
   * clientes da plataforma e colocaria identificador de cliente na telemetria —
   * o que `metrics.service.spec.ts` afirma que este sistema nao faz.
   *
   * `limit: 0` significa teto desligado; `remaining` e nulo no mesmo caso.
   */
  quoteQuota: {
    limit: number;
    used: number;
    remaining: number | null;
    resetInSeconds: number;
  };
  /**
   * O FUNIL da janela recente. Ver `StorefrontFunnelService`: visita e contada,
   * pedido e DERIVADO da tabela de tickets — contar pedido de novo criaria uma
   * segunda verdade sobre o mesmo numero.
   */
  funnel: {
    windowHours: number;
    visits: number;
    orders: number;
    /** `null` sem visita: zero por cento afirmaria que ninguem que entrou comprou. */
    conversionPercent: number | null;
  };
  /*
   * LOJA APP v5 (plano §2) — os campos novos da aba, na MESMA nomenclatura do
   * `UpdateStorefrontDto`, para a tela ler e escrever pela mesma chave.
   */
  networkName: string | null;
  branchLabel: string | null;
  tagline: string | null;
  contactWhatsApp: boolean;
  homeVariant: HomeVariant;
  productVariant: ProductVariant;
  checkoutVariant: CheckoutVariant;
  /** A categoria ATIVA em destaque, ou `null`. Le `Category.isFeatured`. */
  featuredCategoryId: string | null;
  showRating: boolean;
  ratingMinReviews: number;
  /** O agregado materializado, para o dono ver o que a loja publicaria. */
  rating: { average: number | null; count: number };
  showDistance: boolean;
  showBranchSwitcher: boolean;
  newBadgeDays: number;
  upsellProductIds: string[];
  acceptsTable: boolean;
  /** Quantos QRs de mesa ATIVOS a filial tem — a pre-condicao de `acceptsTable`. */
  activeTableQrCount: number;
  deliveryExtraMinutes: number;
  scheduleEnabled: boolean;
  scheduleMinLeadMinutes: number;
  scheduleMaxDays: number;
  scheduleSlotMinutes: number;
  scheduleSlotCapacity: number;
  reviewsEnabled: boolean;
  reviewWindowDays: number;
  customerLoginEnabled: boolean;
  requireCustomerAccountBeforePayment: boolean;
  customerSavedCardsEnabled: boolean;
  otpHourlyCap: number;
  trackingShowsItems: boolean;
  trackingShowsCourier: boolean;
  trackingShowsMap: boolean;
  trackingMapMonthlyCap: number;
  acceptsDebitOnDelivery: boolean;
  /** "Frete gratis acima de X" DERIVADO do cupom automatico (D11); `null` = off. */
  freeDeliveryAboveCents: number | null;
  /**
   * O armazenamento de imagens esta ativo? Sem `MEDIA_PUBLIC_BASE_URL` nenhum
   * campo de imagem pode ser gravado, e a tela precisa dizer isso ANTES do
   * upload — nao depois do 400.
   */
  imageStorageActive: boolean;
  /*
   * ONDA R1 (02/10/2026, contrato c3) — o que a aba nova precisa para mostrar
   * VERDADE em vez de configuracao:
   */
  /**
   * Ticket medio dos pedidos do link ACEITOS nos ultimos 30 dias, em centavos
   * inteiros. `null` sem pedido aceito na janela: zero afirmaria um ticket que
   * nao existe.
   */
  avgTicketCents30d: number | null;
  /**
   * A API esta vendo o IP de verdade do cliente nas rotas publicas? MEDIDO numa
   * janela de 60 min em memoria (`ClientIpTrustObserver`), nunca lido da
   * env. `false` tambem quando ainda nao ha amostra suficiente.
   */
  clientIpTrusted: boolean;
  /** Ponto focal da capa, 0-100 em X e Y (centro = 50/50). */
  coverFocal: { x: number; y: number };
  /**
   * Por que "exigir conta" NAO PODE valer agora, ligada ou nao:
   * `LOGIN_DISABLED` (o login de clientes desta loja esta desligado),
   * `LOGIN_UNAVAILABLE` (a plataforma esta sem login) ou
   * `REGISTRATION_CAPPED` (o teto de cadastro da hora fechou: cliente novo
   * pede como visitante ate a hora virar — M1). `null` = pode valer.
   */
  requireAccountBlockedReason: AccountRequirementBlockedReason | null;
};

/** A janela do ticket medio da aba (c3). */
const AVG_TICKET_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;

/**
 * Administração do link público.
 *
 * Definir o endereço de uma loja é uma ação privilegiada e irreversível na
 * prática: o slug entra em cartão, em bio de Instagram e em conversa de
 * WhatsApp, e nunca mais é liberado para ninguém. Por isso tudo aqui é
 * auditado e exige `branch.manage`.
 */
@Injectable()
export class StorefrontAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly resolver: PublicStoreResolverService,
    private readonly quota: QuoteQuotaService,
    private readonly funnel: StorefrontFunnelService,
    /*
     * A CONFIGURACAO, por ultimo e opcional (Loja App v5): so para ler
     * `MEDIA_PUBLIC_BASE_URL`, a origem que toda imagem da loja precisa ter.
     * Opcional porque o harness de jornada e a suite de integracao constroem
     * este servico por posicao com cinco argumentos; sem ela, nenhuma imagem
     * pode ser gravada — o mesmo comportamento da instalacao sem R2.
     */
    @Optional() private readonly config?: ConfigService,
    /*
     * A medida do IP real (onda R1, c3). Por ULTIMO e opcional pelo mesmo motivo
     * da configuracao acima; sem ela o painel le `clientIpTrusted: false`
     * ("ainda medindo"), que e o lado honesto.
     */
    @Optional() private readonly clientIpTrust?: ClientIpTrustObserver,
    /*
     * O teto de cadastro por filial (M1), para o painel dizer por que "exigir
     * conta" esta suspensa nesta hora. Por ULTIMO e opcional pela regra acima;
     * sem ele o painel nao afirma o motivo (le como aberto).
     */
    @Optional()
    private readonly registrationCap?: CustomerRegistrationCapService,
    /*
     * O TEMPO REAL, para avisar a cozinha quando a faixa de preparo ou a folga
     * da rua mudam (pronto pelo tempo, 15/11/2026): sao numeros do relogio do
     * pronto. Por ULTIMO e opcional pela regra acima (o harness de jornada e
     * os specs montam este servico por posicao); sem ele, nada e avisado e a
     * tela da cozinha rele a faixa na proxima consulta.
     */
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async get(user: JwtPayload): Promise<StorefrontConfig> {
    const branchId = this.requireBranch(user);

    const branch = await this.prisma.branch.findFirst({
      where: { tenantId: user.tenantId, id: branchId },
      select: {
        publicOrderingEnabled: true,
        publicStoreLogoUrl: true,
        publicStoreCoverUrl: true,
        publicStoreDescription: true,
        publicStoreContactPhone: true,
        publicStoreLabel: true,
        publicStoreTagline: true,
      },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada');

    // `Tenant` e modelo global: o `id` E o tenant, nao ha `tenantId` a filtrar.
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: user.tenantId },
      select: { publicNetworkName: true },
    });

    const slugs = await this.prisma.branchStorefrontSlug.findMany({
      where: { tenantId: user.tenantId, branchId, brandId: null },
      select: { slug: true, status: true },
      orderBy: [{ createdAt: 'desc' }],
    });

    // A filial que so vende pelas marcas tem endereco: o delas.
    const brandStoreCount = await this.prisma.brand.count({
      where: {
        tenantId: user.tenantId,
        branchId,
        isActive: true,
        storefronts: { some: { status: StorefrontSlugStatus.ACTIVE } },
      },
    });

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: user.tenantId, branchId },
      select: {
        publicOrderAutoAccept: true,
        publicOrderAcceptsDelivery: true,
        publicOrderAcceptsPickup: true,
        publicOrderMinTotalCents: true,
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
        publicStoreNotice: true,
        publicStoreTheme: true,
        publicOrderOnlinePixMode: true,
        publicOrderPrepayAboveCents: true,
        publicOrderAcceptsVoucher: true,
        publicOrderAcceptsOnlineCard: true,
        publicOrderCardMaxInstallments: true,
        publicOrderCardMinInstallmentCents: true,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        publicOrderPaymentFirst: true,
        publicQuoteHourlyCap: true,
        publicOrderHourlyCap: true,
        publicOrderHourlyValueCapCents: true,
        publicOrderMaxTotalCents: true,
        publicOrderMaxItems: true,
        publicOrderMaxChangeCents: true,
        publicOrderChangeHourlyCapCents: true,
        publicOrderAutoAcceptHourlyCap: true,
        publicOrderAutoAcceptDelivery: true,
        // Loja App v5 (plano §3.1) — toda coluna nova entra na leitura, senao o
        // dono grava e nao confere.
        publicContactViaWhatsApp: true,
        publicHomeVariant: true,
        publicProductVariant: true,
        publicCheckoutVariant: true,
        publicShowRating: true,
        publicRatingMinReviews: true,
        publicRatingSum: true,
        publicRatingCount: true,
        publicShowDistance: true,
        publicShowBranchSwitcher: true,
        publicNewBadgeDays: true,
        publicUpsellProductIds: true,
        publicLoyaltyTeaser: true,
        publicOrderAcceptsTable: true,
        publicDeliveryExtraMinutes: true,
        publicScheduleEnabled: true,
        publicScheduleMinLeadMinutes: true,
        publicScheduleMaxDays: true,
        publicScheduleSlotMinutes: true,
        publicScheduleSlotCapacity: true,
        publicReviewsEnabled: true,
        publicReviewWindowDays: true,
        publicCustomerLoginEnabled: true,
        publicRequireCustomerAccountBeforePayment: true,
        publicCustomerSavedCardsEnabled: true,
        publicOtpHourlyCap: true,
        publicTrackingShowsItems: true,
        publicTrackingShowsCourier: true,
        publicTrackingShowsMap: true,
        publicTrackingMapMonthlyCap: true,
        publicOrderAcceptsDebitOnDelivery: true,
        publicStoreCoverFocalX: true,
        publicStoreCoverFocalY: true,
      },
    });

    /*
     * AS TRES LEITURAS A MAIS DA LOJA APP v5, em paralelo: a categoria em
     * destaque (a coluna existia sem tela), quantos QRs de mesa estao ativos
     * (pre-condicao de `acceptsTable`) e o cupom automatico de frete gratis
     * (de onde `freeDeliveryAboveCents` e DERIVADO — D11, uma verdade so).
     */
    const [featured, activeTableQrCount, freeShipping] = await Promise.all([
      this.prisma.category.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          isFeatured: true,
          isActive: true,
        },
        select: { id: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.tableQrToken.count({
        where: { tenantId: user.tenantId, branchId, active: true },
      }),
      this.prisma.coupon.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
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
    ]);

    /*
     * O TICKET MEDIO (c3): dos tickets ACEITOS — os que viraram pedido — nos
     * ultimos 30 dias. Recusado, vencido e cancelado nao venderam nada e
     * puxariam a media para um numero que nao aconteceu.
     */
    const ticket = await this.prisma.publicOrderTicket.aggregate({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: PublicOrderTicketStatus.ACCEPTED,
        createdAt: { gte: new Date(Date.now() - AVG_TICKET_WINDOW_MS) },
      },
      _avg: { totalCents: true },
      _count: { _all: true },
    });
    const avgTicketCents30d =
      ticket._count._all > 0 && ticket._avg.totalCents !== null
        ? Math.round(ticket._avg.totalCents)
        : null;

    const quoteQuota = await this.quota.snapshot(
      { tenantId: user.tenantId, branchId },
      settings?.publicQuoteHourlyCap ?? 0,
    );

    // 24h e a janela que responde "o link vendeu ontem?", que e a pergunta que
    // o dono faz. Uma janela de 7 dias esconderia a queda de hoje na media.
    const funnel = await this.funnel.summary({
      tenantId: user.tenantId,
      branchId,
    });

    return {
      enabled: branch.publicOrderingEnabled,
      brandStoreCount,
      slug:
        slugs.find((item) => item.status === StorefrontSlugStatus.ACTIVE)
          ?.slug ?? null,
      retiredSlugs: slugs
        .filter((item) => item.status === StorefrontSlugStatus.RETIRED)
        .map((item) => item.slug),
      logoUrl: branch.publicStoreLogoUrl,
      coverUrl: branch.publicStoreCoverUrl,
      description: branch.publicStoreDescription,
      contactPhone: branch.publicStoreContactPhone,
      autoAccept: settings?.publicOrderAutoAccept ?? false,
      // Os mesmos padrões do schema: sem linha de settings, a entrega nasce
      // desligada e a retirada ligada. Repeti-los aqui evita que a tela mostre
      // o contrário do que o storefront público responde ao cliente.
      acceptsDelivery: settings?.publicOrderAcceptsDelivery ?? false,
      acceptsPickup: settings?.publicOrderAcceptsPickup ?? true,
      minOrderCents: settings?.publicOrderMinTotalCents ?? 0,
      prepMinutesMin: settings?.publicStorePrepMinutesMin ?? 20,
      prepMinutesMax: settings?.publicStorePrepMinutesMax ?? 40,
      notice: settings?.publicStoreNotice ?? null,
      theme: (settings?.publicStoreTheme ?? 'LIGHT').toLowerCase() as
        'light' | 'dark' | 'auto',
      /*
       * D20 (Loja App v5, 29/09/2026) — A DERIVA DE DEFAULT, CORRIGIDA.
       *
       * Tres fallbacks abaixo diziam "os mesmos padroes do schema" e nao eram:
       * `onlinePixMode` caia em DISABLED (schema: OFFERED), `acceptsOnlineCard`
       * em `false` (schema: `true`) e `paymentFirst` em `false` (schema: `true`,
       * desde 27/08/2026). Uma filial sem linha de settings lia no painel o
       * CONTRARIO do que o storefront respondia ao cliente — e a primeira coisa
       * que o dono faria seria "corrigir" gravando o oposto do que ja valia.
       * Agora os tres apontam para o default da coluna, e `store-appearance.spec`
       * le os dois lados.
       */
      onlinePixMode: settings?.publicOrderOnlinePixMode ?? 'OFFERED',
      prepayAboveCents: settings?.publicOrderPrepayAboveCents ?? 0,
      // O mesmo padrao do schema, pelo motivo que `acceptsDelivery` acima ja
      // registra: filial sem linha de settings nao pode ver na tela o contrario
      // do que o storefront responde ao cliente.
      acceptsVoucher: settings?.publicOrderAcceptsVoucher ?? false,
      // O cartao no link nasce LIGADO no schema (a segunda chave e o vinculo
      // OAuth da filial, que o payload publico confere) — ver D20 acima.
      acceptsOnlineCard: settings?.publicOrderAcceptsOnlineCard ?? true,
      /*
       * OS MESMOS DEFAULTS DO SCHEMA, e aqui eles sao `true` — ao contrario de
       * todos os vizinhos.
       *
       * Repetir o default certo importa mais neste bloco do que nos outros: se
       * a tela lesse `false` para uma filial sem linha de settings, o dono veria
       * tres interruptores desligados numa loja que aceita dinheiro na porta
       * agora mesmo, e a primeira coisa que ele faria seria liga-los — gravando
       * uma linha para "corrigir" algo que ja estava certo. Um painel que
       * mostra o contrario do que o cliente ve ensina a nao confiar no painel.
       */
      acceptsCashOnDelivery: settings?.publicOrderAcceptsCashOnDelivery ?? true,
      acceptsCardOnDelivery: settings?.publicOrderAcceptsCardOnDelivery ?? true,
      acceptsPixOnDelivery: settings?.publicOrderAcceptsPixOnDelivery ?? true,
      // `true` e o default do schema desde 27/08/2026 (D20).
      paymentFirst: settings?.publicOrderPaymentFirst ?? true,
      cardMaxInstallments: settings?.publicOrderCardMaxInstallments ?? 1,
      cardMinInstallmentCents:
        settings?.publicOrderCardMinInstallmentCents ?? 500,
      /*
       * OS TETOS VOLTAM NA LEITURA, e nao so na escrita.
       *
       * Sem isto o dono GRAVA e nao CONFERE: a tela nao consegue mostrar o
       * valor atual, e o resumo que diz "conjunto defensivo aplicado" nunca
       * acende, porque ele deriva dos valores lidos. Um painel que aceita
       * comando e nao mostra estado obriga a decorar o que foi digitado — e no
       * dia do ataque ninguem lembra.
       *
       * Os padroes repetidos aqui sao os MESMOS do schema, pelo motivo que o
       * comentario de `acceptsDelivery` acima ja registra: filial sem linha de
       * settings nao pode ver na tela o contrario do que o storefront responde.
       */
      hourlyCap: settings?.publicOrderHourlyCap ?? 120,
      hourlyValueCapCents: settings?.publicOrderHourlyValueCapCents ?? 0,
      /*
       * O TETO PARA FILIAL SEM LINHA DE SETTINGS.
       *
       * Aponta para `MAX_PUBLIC_ORDER_CENTS` e nao para um literal: este
       * fallback ja divergiu do default do schema uma vez — o schema subiu para
       * o teto da plataforma e este numero ficou em R$ 500, entao a filial sem
       * settings continuaria recusando encomenda grande enquanto a vizinha
       * aceitava. Duas fontes para o mesmo numero e garantia de divergir.
       */
      maxOrderCents:
        settings?.publicOrderMaxTotalCents ?? MAX_PUBLIC_ORDER_CENTS,
      maxItems: settings?.publicOrderMaxItems ?? 30,
      maxChangeCents: settings?.publicOrderMaxChangeCents ?? 10_000,
      changeHourlyCapCents: settings?.publicOrderChangeHourlyCapCents ?? 30_000,
      quoteHourlyCap: settings?.publicQuoteHourlyCap ?? 240,
      autoAcceptHourlyCap: settings?.publicOrderAutoAcceptHourlyCap ?? 20,
      autoAcceptDelivery: (settings?.publicOrderAutoAcceptDelivery ??
        'OFF') as AutoAcceptDeliveryMode,
      quoteQuota,
      funnel,
      /*
       * LOJA APP v5 — cada fallback e o DEFAULT DA COLUNA (plano §3.1), pela
       * regra que este metodo inteiro segue: filial sem linha de settings nao
       * pode ler no painel o contrario do que a loja publica.
       */
      networkName: tenant?.publicNetworkName ?? null,
      branchLabel: branch.publicStoreLabel,
      tagline: branch.publicStoreTagline,
      contactWhatsApp: settings?.publicContactViaWhatsApp ?? false,
      homeVariant: (settings?.publicHomeVariant ?? 'CAPA') as HomeVariant,
      productVariant: (settings?.publicProductVariant ??
        'PAGE') as ProductVariant,
      checkoutVariant: (settings?.publicCheckoutVariant ??
        'STEPS') as CheckoutVariant,
      featuredCategoryId: featured?.id ?? null,
      showRating: settings?.publicShowRating ?? false,
      ratingMinReviews: settings?.publicRatingMinReviews ?? 10,
      rating: {
        average:
          (settings?.publicRatingCount ?? 0) > 0
            ? Math.round(
                ((settings?.publicRatingSum ?? 0) /
                  (settings?.publicRatingCount ?? 1)) *
                  10,
              ) / 10
            : null,
        count: settings?.publicRatingCount ?? 0,
      },
      showDistance: settings?.publicShowDistance ?? false,
      showBranchSwitcher: settings?.publicShowBranchSwitcher ?? true,
      newBadgeDays: settings?.publicNewBadgeDays ?? 14,
      upsellProductIds: settings?.publicUpsellProductIds ?? [],
      loyaltyTeaser: projectLoyaltyTeaser(
        settings?.publicLoyaltyTeaser,
        this.mediaPublicBaseUrl(),
      ),
      acceptsTable: settings?.publicOrderAcceptsTable ?? false,
      activeTableQrCount,
      deliveryExtraMinutes: settings?.publicDeliveryExtraMinutes ?? 15,
      // `false` e o default do schema desde 03/10/2026 (R4, agendamento
      // desligado por decisao do dono) — a mesma regra D20 dos outros.
      scheduleEnabled: settings?.publicScheduleEnabled ?? false,
      scheduleMinLeadMinutes: settings?.publicScheduleMinLeadMinutes ?? 30,
      scheduleMaxDays: settings?.publicScheduleMaxDays ?? 7,
      scheduleSlotMinutes: settings?.publicScheduleSlotMinutes ?? 30,
      scheduleSlotCapacity: settings?.publicScheduleSlotCapacity ?? 0,
      reviewsEnabled: settings?.publicReviewsEnabled ?? false,
      reviewWindowDays: settings?.publicReviewWindowDays ?? 7,
      customerLoginEnabled: settings?.publicCustomerLoginEnabled ?? false,
      requireCustomerAccountBeforePayment:
        settings?.publicRequireCustomerAccountBeforePayment ?? false,
      customerSavedCardsEnabled:
        settings?.publicCustomerSavedCardsEnabled ?? false,
      otpHourlyCap: settings?.publicOtpHourlyCap ?? 30,
      trackingShowsItems: settings?.publicTrackingShowsItems ?? true,
      trackingShowsCourier: settings?.publicTrackingShowsCourier ?? false,
      trackingShowsMap: settings?.publicTrackingShowsMap ?? false,
      trackingMapMonthlyCap: settings?.publicTrackingMapMonthlyCap ?? 2000,
      acceptsDebitOnDelivery:
        settings?.publicOrderAcceptsDebitOnDelivery ?? true,
      freeDeliveryAboveCents: deriveFreeAboveCents(freeShipping, new Date()),
      imageStorageActive: Boolean(this.mediaPublicBaseUrl()),
      avgTicketCents30d,
      clientIpTrusted: this.clientIpTrust?.trusted() ?? false,
      coverFocal: {
        x: settings?.publicStoreCoverFocalX ?? 50,
        y: settings?.publicStoreCoverFocalY ?? 50,
      },
      requireAccountBlockedReason: accountRequirementOf({
        required: settings?.publicRequireCustomerAccountBeforePayment ?? false,
        branchLoginEnabled: settings?.publicCustomerLoginEnabled ?? false,
        loginAvailable: this.customerLoginAvailable(),
        registrationOpen: this.registrationCap
          ? (await this.registrationCap.state({
              tenantId: user.tenantId,
              branchId,
            })) === 'OPEN'
          : undefined,
      }).blockedReason,
    };
  }

  /** A capacidade de login do cliente DA PLATAFORMA, pela mesma leitura da loja. */
  private customerLoginAvailable(): boolean {
    return customerLoginAvailable(
      resolveReleaseCapabilitiesFrom((key) => this.config?.get(key)),
    );
  }

  /**
   * Reivindica um endereço. O anterior é APOSENTADO, nunca apagado: enquanto a
   * linha existir, nenhum outro restaurante consegue reivindicá-lo, e o link
   * antigo continua redirecionando para o novo.
   */
  async claimSlug(
    user: JwtPayload,
    rawSlug: string,
    brandId: string | null = null,
  ) {
    const branchId = this.requireBranch(user);
    const slug = normalizeSlug(rawSlug);

    if (!slug) {
      throw new BadRequestException(
        'Use de 3 a 50 caracteres: letras minusculas, numeros e hifen',
      );
    }

    const reserved = await this.prisma.storefrontReservedSlug.findUnique({
      where: { slug },
      select: { slug: true },
    });
    if (reserved) {
      throw new ConflictException('Este endereco e reservado do sistema');
    }

    const current = await this.prisma.branchStorefrontSlug.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        brandId,
        status: StorefrontSlugStatus.ACTIVE,
      },
      select: { id: true, slug: true },
    });

    if (current?.slug === slug) return { slug };

    // A pergunta "alguém já tomou este endereço?" é global por natureza. Ela
    // mora no resolver, que é a única exceção de escopo sancionada do módulo.
    const owner = await this.resolver.ownerOf(slug);
    // Dentro da filial, o endereco de uma marca tambem nao passa para outra.
    if (owner && (owner.branchId !== branchId || owner.brandId !== brandId)) {
      // Não diz de quem é. Um "já pertence ao Restaurante X" transformaria a
      // tela num diretório de concorrentes.
      throw new ConflictException('Este endereco ja esta em uso');
    }

    await this.prisma.$transaction(async (tx) => {
      if (current) {
        // Aposenta ANTES de criar: o índice parcial só admite um ACTIVE por
        // filial, então a ordem inversa colidiria com ela mesma.
        //
        // `updateMany` e não `update`: por chave primária o `where` não aceita
        // tenant, e uma escrita sem escopo neste módulo é justamente o que o
        // gate proíbe. Com `updateMany` o escopo entra no filtro de verdade.
        await tx.branchStorefrontSlug.updateMany({
          where: { tenantId: user.tenantId, branchId, id: current.id },
          data: {
            status: StorefrontSlugStatus.RETIRED,
            retiredAt: new Date(),
          },
        });
      }

      const reclaimable = owner?.branchId === branchId;
      if (reclaimable) {
        await tx.branchStorefrontSlug.updateMany({
          where: { tenantId: user.tenantId, branchId, slug },
          data: { status: StorefrontSlugStatus.ACTIVE, retiredAt: null },
        });
      } else {
        await tx.branchStorefrontSlug.create({
          data: {
            slug,
            tenantId: user.tenantId,
            branchId,
            brandId,
            createdBy: user.sub,
          },
        });
      }
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.slug_changed',
      entity: 'BranchStorefrontSlug',
      entityId: slug,
      before: current ? { slug: current.slug } : undefined,
      after: { slug },
    });

    return { slug };
  }

  async update(
    user: JwtPayload,
    input: {
      enabled?: boolean;
      storeName?: string;
      autoAccept?: boolean;
      acceptsDelivery?: boolean;
      acceptsPickup?: boolean;
      minOrderCents?: number;
      prepMinutesMin?: number;
      prepMinutesMax?: number;
      notice?: string | null;
      /*
       * APARENCIA E PRE-PAGAMENTO. As faixas moram no DTO, como os tetos acima:
       * quem recusa `theme: 'sepia'` ou um modo de Pix inexistente e o
       * `@IsIn` de la, antes de chegar aqui.
       */
      theme?: 'light' | 'dark' | 'auto';
      onlinePixMode?: 'DISABLED' | 'OFFERED' | 'REQUIRED';
      prepayAboveCents?: number;
      acceptsVoucher?: boolean;
      acceptsOnlineCard?: boolean;
      acceptsCashOnDelivery?: boolean;
      acceptsCardOnDelivery?: boolean;
      acceptsPixOnDelivery?: boolean;
      paymentFirst?: boolean;
      cardMaxInstallments?: number;
      cardMinInstallmentCents?: number;
      logoUrl?: string | null;
      coverUrl?: string | null;
      description?: string | null;
      contactPhone?: string | null;
      /*
       * OS TETOS, AGORA GRAVAVEIS. As faixas moram no DTO
       * (`update-storefront.dto.ts`), que e quem recusa valor fora do
       * intervalo antes de chegar aqui — validar de novo neste ponto criaria
       * duas verdades sobre o mesmo limite.
       */
      hourlyCap?: number;
      hourlyValueCapCents?: number;
      maxOrderCents?: number;
      maxItems?: number;
      maxChangeCents?: number;
      changeHourlyCapCents?: number;
      quoteHourlyCap?: number;
      autoAcceptHourlyCap?: number;
      autoAcceptDelivery?: AutoAcceptDeliveryMode;
      defensiveMode?: boolean;
      /* Loja App v5 — ver `UpdateStorefrontDto`; as faixas moram la. */
      networkName?: string | null;
      branchLabel?: string | null;
      tagline?: string | null;
      contactWhatsApp?: boolean;
      homeVariant?: HomeVariant;
      productVariant?: ProductVariant;
      checkoutVariant?: CheckoutVariant;
      featuredCategoryId?: string | null;
      showRating?: boolean;
      ratingMinReviews?: number;
      showDistance?: boolean;
      showBranchSwitcher?: boolean;
      newBadgeDays?: number;
      upsellProductIds?: string[];
      loyaltyTeaser?: LoyaltyTeaser | null;
      acceptsTable?: boolean;
      deliveryExtraMinutes?: number;
      scheduleEnabled?: boolean;
      scheduleMinLeadMinutes?: number;
      scheduleMaxDays?: number;
      scheduleSlotMinutes?: number;
      scheduleSlotCapacity?: number;
      reviewsEnabled?: boolean;
      reviewWindowDays?: number;
      customerLoginEnabled?: boolean;
      requireCustomerAccountBeforePayment?: boolean;
      customerSavedCardsEnabled?: boolean;
      otpHourlyCap?: number;
      trackingShowsItems?: boolean;
      trackingShowsCourier?: boolean;
      trackingShowsMap?: boolean;
      trackingMapMonthlyCap?: number;
      acceptsDebitOnDelivery?: boolean;
      /** Onda R1 (c3): ponto focal da capa; as faixas moram no DTO e no CHECK. */
      coverFocal?: { x: number; y: number };
    },
    permissions: readonly string[] = [],
  ) {
    // PermissionGuard recarrega a autoridade no servidor; JWT/DTO nao sao
    // fonte de permissoes. Recusar o payload misto ANTES de qualquer escrita.
    if (
      input.networkName !== undefined &&
      !permissions.includes('tenant.manage')
    ) {
      throw new ForbiddenException('Permissão insuficiente');
    }
    const branchId = this.requireBranch(user);
    // Antes de qualquer leitura de regra e de qualquer escrita (16/11/2026).
    const storedBand = await this.lockBranchSettings(user.tenantId, branchId);

    if (input.enabled === true) {
      // Publicar sem endereço deixaria a loja num estado que não existe: ligada
      // e inalcançável.
      const active = await this.prisma.branchStorefrontSlug.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: StorefrontSlugStatus.ACTIVE,
          // Endereco de marca fora do ar nao abre: nao conta como loja alcancavel.
          OR: [{ brandId: null }, { brand: { isActive: true } }],
        },
      });
      if (active === 0) {
        throw new BadRequestException(
          'Defina o endereco do link antes de publicar',
        );
      }
    }

    if (
      input.acceptsDelivery !== undefined ||
      input.acceptsPickup !== undefined
    ) {
      // As duas modalidades se contradizem entre si, então o que vale é o
      // estado RESULTANTE — o que fica no banco DEPOIS deste PUT. Comparar o
      // payload com o estado anterior deixava passar o corpo que desliga as
      // duas de uma vez: nenhuma estava desligada quando a checagem rodava.
      //
      // ACEITE AUTOMÁTICO + ENTREGA DEIXOU DE SER RECUSADO AQUI (22/11/2026).
      // A recusa existia porque as duas chaves juntas significavam "todo
      // pedido de entrega vira comida e entregador sem ninguém olhar". Agora
      // quem decide a entrega é `publicOrderAutoAcceptDelivery`, que nasce em
      // OFF: ligar as duas chaves sozinho não aceita NENHUMA entrega. O nível
      // é escolha explícita da loja e é aplicado em
      // `PublicOrderInboxService.aceitarAutomaticamente`.
      const settings = await this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: {
          publicOrderAcceptsDelivery: true,
          publicOrderAcceptsPickup: true,
        },
      });

      const acceptsDelivery =
        input.acceptsDelivery ?? settings?.publicOrderAcceptsDelivery ?? false;
      const acceptsPickup =
        input.acceptsPickup ?? settings?.publicOrderAcceptsPickup ?? true;

      if (!acceptsDelivery && !acceptsPickup) {
        // Sem nenhuma modalidade a loja continua no ar, o cliente monta a
        // sacola inteira e leva a recusa só no envio. Quem quer parar de
        // receber pedido despublica o link, que é uma porta fechada honesta.
        throw new BadRequestException(
          'A loja precisa aceitar retirada ou entrega: para parar de receber pedidos, despublique o link',
        );
      }
    }

    if (
      input.acceptsCashOnDelivery !== undefined ||
      input.acceptsCardOnDelivery !== undefined ||
      input.acceptsPixOnDelivery !== undefined ||
      input.acceptsVoucher !== undefined ||
      input.acceptsOnlineCard !== undefined ||
      input.onlinePixMode !== undefined
    ) {
      /*
       * A LOJA PRECISA DE PELO MENOS UMA FORMA DE SER PAGA.
       *
       * Pelo ESTADO RESULTANTE, e nao pelo payload — a mesma licao que o bloco
       * de modalidade acima ja pagou: comparar o corpo com o estado anterior
       * deixa passar o PUT que desliga a ultima forma junto com as outras, em
       * que nenhuma delas estava desligada quando a checagem rodou.
       *
       * SEM ISTO O DESFECHO E O PIOR DA TELA. A loja fica no ar, o cliente
       * escolhe os pratos, digita nome, telefone e endereco — e ai a lista de
       * pagamento vem vazia. Ele nao tem o que tocar e nao ha mensagem que
       * explique; ele fecha a aba. Nada disso aparece em relatorio nenhum.
       *
       * O QUE ESTA CONTAGEM NAO PROMETE. Ligar `onlinePixMode` ou
       * `acceptsOnlineCard` conta como "a filial declarou uma forma", e nao
       * como "o cliente consegue pagar por ela": a capability de release e o
       * vinculo OAuth continuam por cima, e sao duas paredes que este servico
       * nao enxerga. Exigir a conta vinculada aqui impediria o dono de
       * PREPARAR a configuracao antes de autorizar no painel do provedor — que
       * e a ordem natural de quem esta montando a loja.
       */
      const settings = await this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: {
          publicOrderAcceptsCashOnDelivery: true,
          publicOrderAcceptsCardOnDelivery: true,
          publicOrderAcceptsPixOnDelivery: true,
          publicOrderAcceptsVoucher: true,
          publicOrderAcceptsOnlineCard: true,
          publicOrderOnlinePixMode: true,
        },
      });

      // Os fallbacks sao os DEFAULTS DO SCHEMA (D20): filial sem linha de
      // settings tem cartao e Pix no link ligados por coluna.
      const formas = [
        input.acceptsCashOnDelivery ??
          settings?.publicOrderAcceptsCashOnDelivery ??
          true,
        input.acceptsCardOnDelivery ??
          settings?.publicOrderAcceptsCardOnDelivery ??
          true,
        input.acceptsPixOnDelivery ??
          settings?.publicOrderAcceptsPixOnDelivery ??
          true,
        input.acceptsVoucher ?? settings?.publicOrderAcceptsVoucher ?? false,
        input.acceptsOnlineCard ??
          settings?.publicOrderAcceptsOnlineCard ??
          true,
        (input.onlinePixMode ??
          settings?.publicOrderOnlinePixMode ??
          'OFFERED') !== 'DISABLED',
      ];

      if (!formas.some(Boolean)) {
        // A frase nomeia a saida que continua existindo, como a da modalidade
        // acima: quem quer parar de receber pedido despublica o link, que e uma
        // porta fechada honesta.
        throw new BadRequestException(
          'A loja precisa aceitar pelo menos uma forma de pagamento: ligue o Pix ou o cartao no link, ou mantenha uma forma na entrega. Para parar de receber pedidos, despublique o link',
        );
      }
    }

    if (input.acceptsDelivery === true) {
      // Sem a coordenada da filial o `DeliveryQuoteService` não tem origem para
      // medir: ele cai em taxa estimada de R$ 0 e nenhuma faixa de distância
      // chega a ser avaliada. Ligar entrega assim é publicar frete grátis e sem
      // limite de raio para qualquer CEP do país.
      const branch = await this.prisma.branch.findFirst({
        where: { tenantId: user.tenantId, id: branchId },
        select: { latitude: true, longitude: true },
      });
      if (branch?.latitude == null || branch.longitude == null) {
        throw new BadRequestException(
          'Marque no mapa onde a filial fica, em Entregas, antes de ligar a entrega: sem a origem a taxa sai zerada e sem limite de distancia',
        );
      }
    }

    // Pelo ESTADO RESULTANTE, como as tres opcoes de pedido acima (16/11/2026):
    // com um campo so, o outro e o gravado. So o corpo com os dois era
    // conferido, e `{prepMinutesMin: 90}` sobre 20/40 gravava 90/40 em
    // silencio; o relogio do pronto passava a valer 90/90.
    if (
      (input.prepMinutesMin !== undefined ||
        input.prepMinutesMax !== undefined) &&
      (input.prepMinutesMin ?? storedBand.min) >
        (input.prepMinutesMax ?? storedBand.max)
    ) {
      throw new BadRequestException(
        'O tempo minimo nao pode ser maior que o maximo',
      );
    }

    /*
     * AS REGRAS CRUZADAS DA LOJA APP v5 (plano §3.3), todas ANTES de qualquer
     * escrita — uma configuracao meio gravada e uma loja que promete o que nao
     * consegue cumprir.
     */
    if (input.showDistance === true) {
      // Mostrar distancia publica a coordenada da filial (D12); sem coordenada
      // nao ha distancia, e a tela mostraria "a 0 km" de todo mundo. Mesma
      // regra e mesma tela (Entregas) que `acceptsDelivery` ja exige.
      const branch = await this.prisma.branch.findFirst({
        where: { tenantId: user.tenantId, id: branchId },
        select: { latitude: true, longitude: true },
      });
      if (branch?.latitude == null || branch.longitude == null) {
        throw new BadRequestException(
          'Marque no mapa onde a filial fica, em Entregas, antes de mostrar a distancia na loja',
        );
      }
    }

    if (input.requireCustomerAccountBeforePayment === true) {
      /*
       * A TRAVA DO "EXIGIR CONTA" (X8, contrato c6): pelo ESTADO RESULTANTE,
       * como as regras de modalidade e de pagamento acima — o PUT que liga o
       * login e a exigencia no mesmo corpo passa. Sem login na filial ou na
       * plataforma, ligar a exigencia nao tem efeito (o envio aceita visitante
       * para a loja nunca ficar sem pedido); recusar aqui e dizer isso ao dono
       * na hora, em vez de deixar o interruptor ligado e mentindo.
       */
      const login = await this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: { publicCustomerLoginEnabled: true },
      });
      const blockedReason = accountRequirementOf({
        required: true,
        branchLoginEnabled:
          input.customerLoginEnabled ??
          login?.publicCustomerLoginEnabled ??
          false,
        loginAvailable: this.customerLoginAvailable(),
      }).blockedReason;
      if (blocksTurningRequirementOn(blockedReason)) {
        throw new ConflictException({
          code: STOREFRONT_REQUIRE_ACCOUNT_NEEDS_LOGIN,
          reason: blockedReason,
          message: requireAccountNeedsLoginMessage(blockedReason),
        });
      }
    }

    if (input.acceptsTable === true) {
      // Pedido na mesa sem QR ativo e uma porta que nao leva a mesa nenhuma:
      // o cliente nunca conseguiria chegar ao pedido. O QR e emitido em Mesas.
      const qrs = await this.prisma.tableQrToken.count({
        where: { tenantId: user.tenantId, branchId, active: true },
      });
      if (qrs === 0) {
        throw new BadRequestException(
          'Gere o QR de pelo menos uma mesa antes de aceitar pedido na mesa. O pedido so entra com a mesa ABERTA pelo garcom',
        );
      }
    }

    if (input.featuredCategoryId) {
      const category = await this.prisma.category.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          id: input.featuredCategoryId,
          isActive: true,
        },
        select: { id: true },
      });
      if (!category) {
        // 400 e nao 404: o corpo aponta uma categoria que nao e desta filial
        // (ou esta inativa), e dizer "existe, mas nao e sua" ja e responder
        // sobre o cardapio de outra loja.
        throw new BadRequestException(
          'A categoria em destaque precisa ser uma categoria ativa desta filial',
        );
      }
    }

    const upsellProductIds =
      input.upsellProductIds === undefined
        ? undefined
        : [...new Set(input.upsellProductIds)].slice(0, MAX_UPSELL_PRODUCTS);
    if (upsellProductIds && upsellProductIds.length > 0) {
      const owned = await this.prisma.product.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          id: { in: upsellProductIds },
          isActive: true,
        },
      });
      if (owned !== upsellProductIds.length) {
        throw new BadRequestException(
          'Os produtos sugeridos na sacola precisam ser produtos ativos desta filial',
        );
      }
    }

    /*
     * TODA IMAGEM DA LOJA PASSA PELA REGRA DE ORIGEM (S-12) — inclusive as
     * duas legadas, `logoUrl` e `coverUrl`, que ate aqui iam para o banco
     * verbatim. Ver `storefront-image-url.ts` para o buraco que isso fechava e
     * para a consequencia enquanto o R2 nao esta ativo.
     */
    const mediaBase = this.mediaPublicBaseUrl();
    const loyaltyTeaser = normalizeLoyaltyTeaserInput(
      input.loyaltyTeaser,
      mediaBase,
    );
    const logoUrl = normalizeImageUrlInput(input.logoUrl, 'A logo', mediaBase);
    const coverUrl = normalizeImageUrlInput(
      input.coverUrl,
      'A capa',
      mediaBase,
    );

    const storeName = input.storeName?.trim();
    if (input.storeName !== undefined && (!storeName || storeName.length < 2)) {
      throw new BadRequestException('Informe o nome da loja.');
    }
    const identidadePatch = {
      ...(input.enabled !== undefined
        ? { publicOrderingEnabled: input.enabled }
        : {}),
      ...(storeName ? { name: storeName } : {}),
      ...(logoUrl !== undefined ? { publicStoreLogoUrl: logoUrl } : {}),
      // A identidade da loja mora em `Branch`, e nao em `BranchSettings`,
      // porque ela e o que a loja E — nao uma regra de operacao que muda de
      // turno para turno.
      ...(coverUrl !== undefined ? { publicStoreCoverUrl: coverUrl } : {}),
      ...(input.branchLabel !== undefined
        ? { publicStoreLabel: input.branchLabel?.trim() || null }
        : {}),
      ...(input.tagline !== undefined
        ? { publicStoreTagline: input.tagline?.trim() || null }
        : {}),
      ...(input.description !== undefined
        ? { publicStoreDescription: input.description }
        : {}),
      ...(input.contactPhone !== undefined
        ? { publicStoreContactPhone: input.contactPhone }
        : {}),
    };

    if (Object.keys(identidadePatch).length > 0) {
      await this.prisma.branch.updateMany({
        where: { tenantId: user.tenantId, id: branchId },
        data: identidadePatch,
      });
    }

    /*
     * O NOME DA REDE mora no `Tenant` (§2.1): e uma decisao da rede, escrita
     * apenas com `tenant.manage`, conferido antes de qualquer escrita. `Tenant`
     * e modelo global: o `id` e o proprio tenant do JWT.
     */
    if (input.networkName !== undefined) {
      await this.prisma.tenant.update({
        where: { id: user.tenantId },
        data: { publicNetworkName: input.networkName?.trim() || null },
      });
    }

    /*
     * A CATEGORIA EM DESTAQUE E UMA SO: a anterior e limpa na MESMA transacao
     * em que a nova e marcada. `isFeatured` ja move a secao para o topo do
     * cardapio publico (`public-menu.service.ts`), entao duas marcadas seriam
     * duas secoes disputando o mesmo cartao da vitrine.
     */
    if (input.featuredCategoryId !== undefined) {
      const featuredId = input.featuredCategoryId;
      await this.prisma.$transaction(async (tx) => {
        await tx.category.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            isFeatured: true,
            ...(featuredId ? { NOT: { id: featuredId } } : {}),
          },
          data: { isFeatured: false },
        });
        if (featuredId) {
          await tx.category.updateMany({
            where: { tenantId: user.tenantId, branchId, id: featuredId },
            data: { isFeatured: true },
          });
        }
      });
    }

    const settingsPatch = {
      ...(input.autoAccept !== undefined
        ? { publicOrderAutoAccept: input.autoAccept }
        : {}),
      ...(input.acceptsDelivery !== undefined
        ? { publicOrderAcceptsDelivery: input.acceptsDelivery }
        : {}),
      ...(input.acceptsPickup !== undefined
        ? { publicOrderAcceptsPickup: input.acceptsPickup }
        : {}),
      ...(input.minOrderCents !== undefined
        ? { publicOrderMinTotalCents: input.minOrderCents }
        : {}),
      ...(input.prepMinutesMin !== undefined
        ? { publicStorePrepMinutesMin: input.prepMinutesMin }
        : {}),
      ...(input.prepMinutesMax !== undefined
        ? { publicStorePrepMinutesMax: input.prepMinutesMax }
        : {}),
      ...(input.notice !== undefined
        ? { publicStoreNotice: input.notice }
        : {}),
      // MAIUSCULA na volta: a fronteira fala minusculo, o banco fala o enum.
      ...(input.theme !== undefined
        ? {
            publicStoreTheme: input.theme.toUpperCase() as
              'LIGHT' | 'DARK' | 'AUTO',
          }
        : {}),
      ...(input.onlinePixMode !== undefined
        ? { publicOrderOnlinePixMode: input.onlinePixMode }
        : {}),
      ...(input.prepayAboveCents !== undefined
        ? { publicOrderPrepayAboveCents: input.prepayAboveCents }
        : {}),
      /*
       * VALE-REFEICAO. Fica FORA do `defensiveMode` de proposito: o modo
       * defensivo existe para conter fraude e gasto, e recusar vale nao contem
       * nem um nem outro — o vale passa pela maquininha do entregador, com
       * senha, e nao ha troco a entregar. Desligar a forma mais usada no almoco
       * durante um ataque so tiraria venda legitima.
       */
      ...(input.acceptsVoucher !== undefined
        ? { publicOrderAcceptsVoucher: input.acceptsVoucher }
        : {}),

      /*
       * CARTAO ONLINE. Tambem FORA do `defensiveMode`, e por um motivo DIFERENTE
       * do vale: durante um ataque o cartao com 3DS e antifraude do provedor e a
       * forma mais defendida que a loja tem — desliga-la deixaria de pe
       * justamente as que dependem so do nosso teto por hora.
       *
       * As tres chaves gravam mesmo com `PUBLIC_CARD_ONLINE` fechada, igual ao
       * Pix: a configuracao fica pronta e o payload publico continua devolvendo
       * `card: null` ate a capability abrir. Guardar preferencia nao e anunciar
       * recurso.
       */
      ...(input.acceptsOnlineCard !== undefined
        ? { publicOrderAcceptsOnlineCard: input.acceptsOnlineCard }
        : {}),

      /*
       * AS TRES DA PORTA E A RETENCAO. Tambem FORA do `defensiveMode`, e por um
       * motivo que vale escrever: durante um ataque, desligar dinheiro na porta
       * parece defesa e nao e — quem faz trote nao paga de jeito nenhum, e quem
       * paga em dinheiro e o cliente legitimo do bairro. O que contem trote e o
       * teto por hora e o pre-pagamento, que ja tem os proprios comandos.
       */
      ...(input.acceptsCashOnDelivery !== undefined
        ? { publicOrderAcceptsCashOnDelivery: input.acceptsCashOnDelivery }
        : {}),
      ...(input.acceptsCardOnDelivery !== undefined
        ? { publicOrderAcceptsCardOnDelivery: input.acceptsCardOnDelivery }
        : {}),
      ...(input.acceptsPixOnDelivery !== undefined
        ? { publicOrderAcceptsPixOnDelivery: input.acceptsPixOnDelivery }
        : {}),
      /*
       * ESTA CHAVE NAO DECIDE MAIS A RETENCAO DO PAGAMENTO ONLINE.
       *
       * Ate 01/09/2026 ela decidia, e por isso um `false` gravado aqui — por
       * quem desmarcasse a opcao, por um seed, ou por uma restauracao de backup
       * antigo — fazia pedido de Pix e cartao online chegar a cozinha antes de
       * o dinheiro entrar. Segurança financeira nao pode depender de uma
       * caixinha de configuracao.
       *
       * `PublicOrderService.create` agora retem TODO metodo online por
       * invariante. A coluna continua gravavel porque a tela de configuracao a
       * le e o inventario a reporta; ela simplesmente nao consegue mais
       * enfraquecer a regra do dinheiro.
       */
      ...(input.paymentFirst !== undefined
        ? { publicOrderPaymentFirst: input.paymentFirst }
        : {}),
      ...(input.cardMaxInstallments !== undefined
        ? { publicOrderCardMaxInstallments: input.cardMaxInstallments }
        : {}),
      ...(input.cardMinInstallmentCents !== undefined
        ? { publicOrderCardMinInstallmentCents: input.cardMinInstallmentCents }
        : {}),

      /*
       * OS TETOS PASSAM A SER GRAVAVEIS — e isto e o que tira do atacante o
       * poder de decidir quando a loja sai do ar.
       *
       * Seis tetos existiam no schema, eram lidos pelo codigo e NENHUM tinha
       * rota de escrita: este `settingsPatch` gravava sete chaves e nenhuma
       * delas era um teto. Durante um ataque o dono nao conseguia baixar 120/h
       * para 10/h, nem baixar o teto por pedido, nem subir o minimo. A unica
       * acao disponivel era DESPUBLICAR O LINK — ou seja, o atacante escolhia
       * a hora em que a loja fechava.
       *
       * A faixa de cada campo e validada no DTO, e nao aqui: `0` desliga (a
       * semantica ja uniforme neste modulo) e o teto de cima impede que um
       * erro de digitacao vire um limite que nunca dispara.
       */
      ...(input.hourlyCap !== undefined
        ? { publicOrderHourlyCap: input.hourlyCap }
        : {}),
      ...(input.hourlyValueCapCents !== undefined
        ? { publicOrderHourlyValueCapCents: input.hourlyValueCapCents }
        : {}),
      ...(input.maxOrderCents !== undefined
        ? { publicOrderMaxTotalCents: input.maxOrderCents }
        : {}),
      ...(input.maxItems !== undefined
        ? { publicOrderMaxItems: input.maxItems }
        : {}),
      ...(input.maxChangeCents !== undefined
        ? { publicOrderMaxChangeCents: input.maxChangeCents }
        : {}),
      ...(input.changeHourlyCapCents !== undefined
        ? { publicOrderChangeHourlyCapCents: input.changeHourlyCapCents }
        : {}),
      ...(input.quoteHourlyCap !== undefined
        ? { publicQuoteHourlyCap: input.quoteHourlyCap }
        : {}),
      ...(input.autoAcceptHourlyCap !== undefined
        ? { publicOrderAutoAcceptHourlyCap: input.autoAcceptHourlyCap }
        : {}),
      ...(input.autoAcceptDelivery !== undefined
        ? { publicOrderAutoAcceptDelivery: input.autoAcceptDelivery }
        : {}),

      /*
       * MODO DEFENSIVO — um gesto, e reversivel por outro.
       *
       * Sob ataque ninguem tem calma para ajustar seis campos um a um. Este
       * atalho aplica um conjunto conservador de uma vez: tetos baixos,
       * autoaceite desligado e revisao humana obrigatoria. Ele NAO despublica
       * o link — fechar a loja e o que o atacante quer, e continuar vendendo
       * devagar e melhor que nao vender.
       *
       * A auditoria ja grava autor e horario logo abaixo, com o `input`
       * inteiro: quem ligou e quando fica registrado sem campo novo.
       */
      ...(input.defensiveMode === true
        ? {
            publicOrderHourlyCap: 10,
            publicOrderAutoAccept: false,
            publicOrderMaxChangeCents: 0,
            publicOrderChangeHourlyCapCents: 0,
          }
        : {}),

      /*
       * LOJA APP v5 (plano §2) — as colunas novas, uma a uma, com a mesma
       * gramatica "ausente nao mexe". As faixas ja foram recusadas no DTO e as
       * regras cruzadas logo acima; aqui e so a escrita.
       */
      ...(input.contactWhatsApp !== undefined
        ? { publicContactViaWhatsApp: input.contactWhatsApp }
        : {}),
      ...(input.homeVariant !== undefined
        ? { publicHomeVariant: input.homeVariant }
        : {}),
      ...(input.productVariant !== undefined
        ? { publicProductVariant: input.productVariant }
        : {}),
      ...(input.checkoutVariant !== undefined
        ? { publicCheckoutVariant: input.checkoutVariant }
        : {}),
      ...(input.showRating !== undefined
        ? { publicShowRating: input.showRating }
        : {}),
      ...(input.ratingMinReviews !== undefined
        ? { publicRatingMinReviews: input.ratingMinReviews }
        : {}),
      ...(input.showDistance !== undefined
        ? { publicShowDistance: input.showDistance }
        : {}),
      ...(input.showBranchSwitcher !== undefined
        ? { publicShowBranchSwitcher: input.showBranchSwitcher }
        : {}),
      ...(input.newBadgeDays !== undefined
        ? { publicNewBadgeDays: input.newBadgeDays }
        : {}),
      ...(upsellProductIds !== undefined
        ? { publicUpsellProductIds: upsellProductIds }
        : {}),
      ...(loyaltyTeaser !== undefined
        ? {
            publicLoyaltyTeaser:
              loyaltyTeaser === null ? Prisma.DbNull : { ...loyaltyTeaser },
          }
        : {}),
      ...(input.acceptsTable !== undefined
        ? { publicOrderAcceptsTable: input.acceptsTable }
        : {}),
      ...(input.deliveryExtraMinutes !== undefined
        ? { publicDeliveryExtraMinutes: input.deliveryExtraMinutes }
        : {}),
      ...(input.scheduleEnabled !== undefined
        ? { publicScheduleEnabled: input.scheduleEnabled }
        : {}),
      ...(input.scheduleMinLeadMinutes !== undefined
        ? { publicScheduleMinLeadMinutes: input.scheduleMinLeadMinutes }
        : {}),
      ...(input.scheduleMaxDays !== undefined
        ? { publicScheduleMaxDays: input.scheduleMaxDays }
        : {}),
      ...(input.scheduleSlotMinutes !== undefined
        ? { publicScheduleSlotMinutes: input.scheduleSlotMinutes }
        : {}),
      ...(input.scheduleSlotCapacity !== undefined
        ? { publicScheduleSlotCapacity: input.scheduleSlotCapacity }
        : {}),
      ...(input.reviewsEnabled !== undefined
        ? { publicReviewsEnabled: input.reviewsEnabled }
        : {}),
      ...(input.reviewWindowDays !== undefined
        ? { publicReviewWindowDays: input.reviewWindowDays }
        : {}),
      ...(input.customerLoginEnabled !== undefined
        ? { publicCustomerLoginEnabled: input.customerLoginEnabled }
        : {}),
      ...(input.requireCustomerAccountBeforePayment !== undefined
        ? {
            publicRequireCustomerAccountBeforePayment:
              input.requireCustomerAccountBeforePayment,
          }
        : {}),
      ...(input.customerSavedCardsEnabled !== undefined
        ? { publicCustomerSavedCardsEnabled: input.customerSavedCardsEnabled }
        : {}),
      ...(input.otpHourlyCap !== undefined
        ? { publicOtpHourlyCap: input.otpHourlyCap }
        : {}),
      ...(input.trackingShowsItems !== undefined
        ? { publicTrackingShowsItems: input.trackingShowsItems }
        : {}),
      ...(input.trackingShowsCourier !== undefined
        ? { publicTrackingShowsCourier: input.trackingShowsCourier }
        : {}),
      ...(input.trackingShowsMap !== undefined
        ? { publicTrackingShowsMap: input.trackingShowsMap }
        : {}),
      ...(input.trackingMapMonthlyCap !== undefined
        ? { publicTrackingMapMonthlyCap: input.trackingMapMonthlyCap }
        : {}),
      ...(input.acceptsDebitOnDelivery !== undefined
        ? { publicOrderAcceptsDebitOnDelivery: input.acceptsDebitOnDelivery }
        : {}),
      // Onda R1 (c3): o ponto focal da capa, os dois eixos juntos.
      ...(input.coverFocal !== undefined
        ? {
            publicStoreCoverFocalX: input.coverFocal.x,
            publicStoreCoverFocalY: input.coverFocal.y,
          }
        : {}),
    };

    /*
     * PRONTO PELO TEMPO (15/11/2026): a faixa de preparo e a folga da rua sao
     * numeros do relogio do pronto (`GET /kitchen/ready-clock`). O valor de
     * antes so e lido quando um deles vem no corpo e ha quem avisar; filial sem
     * linha le os padroes do schema, que e o que o relogio usava.
     */
    const readyClockNext = {
      publicStorePrepMinutesMin: input.prepMinutesMin,
      publicStorePrepMinutesMax: input.prepMinutesMax,
      publicDeliveryExtraMinutes: input.deliveryExtraMinutes,
    };
    const readyClockSent = (
      Object.keys(readyClockNext) as Array<keyof typeof readyClockNext>
    ).filter((field) => readyClockNext[field] !== undefined);
    const readyClockBefore =
      this.realtime && readyClockSent.length > 0
        ? ((await this.prisma.branchSettings.findFirst({
            where: { tenantId: user.tenantId, branchId },
            select: {
              publicStorePrepMinutesMin: true,
              publicStorePrepMinutesMax: true,
              publicDeliveryExtraMinutes: true,
            },
          })) ?? {
            publicStorePrepMinutesMin: READY_CLOCK_DEFAULTS.prepMin,
            publicStorePrepMinutesMax: READY_CLOCK_DEFAULTS.prepMax,
            publicDeliveryExtraMinutes: READY_CLOCK_DEFAULTS.deliveryExtra,
          })
        : null;

    if (Object.keys(settingsPatch).length > 0) {
      // `upsert` e não `updateMany`: a linha de configuração da filial nasce
      // sob demanda (`SettingsService.ensureBranchSettings`), então uma filial
      // recém-criada pode não ter nenhuma. Com `updateMany` o toggle não
      // gravava nada, não dava erro, e voltava sozinho ao recarregar a tela.
      // Os campos ausentes no `create` caem nos padrões do schema — os mesmos
      // que o `ensureBranchSettings` usaria.
      await this.prisma.branchSettings.upsert({
        where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
        create: { tenantId: user.tenantId, branchId, ...settingsPatch },
        update: settingsPatch,
      });
    }

    // Depois da gravacao (o upsert ja esta no banco): `kitchen.*` vai para a
    // sala da filial, e a Cozinha e o Bar releem a faixa sem F5.
    if (this.realtime && readyClockBefore) {
      const changedFields = readyClockSent.filter(
        (field) => readyClockBefore[field] !== readyClockNext[field],
      );
      if (changedFields.length > 0) {
        this.realtime.emitToBranch(
          user.tenantId,
          branchId,
          'kitchen.ready_clock.updated',
          { changedFields },
        );
      }
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.updated',
      entity: 'Branch',
      entityId: branchId,
      after: input,
    });

    return this.get(user);
  }

  /**
   * A grade da semana e as excecoes, como a tela precisa delas.
   *
   * Duas consultas separadas e cruzamento em memoria, e nao um `include`: o
   * guard de runtime do Prisma so inspeciona linhas de topo, entao um registro
   * trazido por relacao atravessaria o isolamento entre clientes sem que
   * nenhuma consulta parecesse errada. O gate deste modulo proibe `include` por
   * isso.
   */
  async openingHours(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    const branch = await this.prisma.branch.findUnique({
      where: {
        tenantId_id: { tenantId: user.tenantId, id: branchId },
      },
      select: { timezone: true },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada');
    const today = new Date(
      `${localDateKey(new Date(), branch.timezone)}T00:00:00.000Z`,
    );

    const [windows, exceptions, settings] = await Promise.all([
      this.prisma.branchOpeningHours.findMany({
        where: { tenantId: user.tenantId, branchId },
        select: { id: true, weekday: true, opensAt: true, closesAt: true },
        orderBy: [{ weekday: 'asc' }, { opensAt: 'asc' }],
      }),
      this.prisma.branchOpeningException.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          // So o que ainda decide alguma coisa. Feriado do ano passado e
          // historia, e uma lista que cresce para sempre vira uma tela que
          // ninguem consegue usar.
          date: { gte: today },
        },
        select: {
          id: true,
          date: true,
          closed: true,
          opensAt: true,
          closesAt: true,
          note: true,
        },
        orderBy: [{ date: 'asc' }],
      }),
      this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: {
          publicStorePausedUntil: true,
          publicStorePauseReason: true,
        },
      }),
    ]);

    const pausedUntil = settings?.publicStorePausedUntil ?? null;
    return {
      timezone: branch.timezone,
      windows,
      exceptions: exceptions.map((exception) => ({
        ...exception,
        date: exception.date.toISOString().slice(0, 10),
      })),
      pause:
        pausedUntil && pausedUntil.getTime() > Date.now()
          ? {
              until: pausedUntil.toISOString(),
              // O texto do gerente aparece para QUEM ADMINISTRA, e nunca na
              // rota anonima: mandar texto livre do banco para o storefront
              // transformaria um campo de configuracao em publicacao aberta.
              reason: settings?.publicStorePauseReason ?? null,
            }
          : null,
    };
  }

  /**
   * Substitui a semana INTEIRA numa transacao.
   *
   * `deleteMany` + `createMany` no mesmo commit, e nao um diff linha a linha: a
   * tela edita a grade toda, e um diff que falha no meio deixa a filial com
   * meia grade — uma loja que fecha na hora errada, sem nada na tela indicando
   * que faltou salvar. Ou a semana nova inteira vale, ou a antiga continua.
   *
   * O par (abre, fecha) NAO e validado como "fecha depois de abre" de
   * proposito: fechar antes de abrir e como se escreve a faixa que atravessa a
   * meia-noite ("18:00 as 02:00"), e recusa-la fecharia todo bar deste sistema.
   */
  async replaceOpeningHours(user: JwtPayload, windows: OpeningWindowInput[]) {
    const branchId = this.requireBranch(user);

    // Duas faixas iguais no mesmo dia sao erro de digitacao, e o banco recusa
    // com a unique — mas a mensagem dele nao serve para humano nenhum.
    const chaves = new Set(
      windows.map((window) => `${window.weekday}:${window.opensAt}`),
    );
    if (chaves.size !== windows.length) {
      throw new BadRequestException(
        'Ha duas faixas comecando no mesmo horario no mesmo dia',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.branchOpeningHours.deleteMany({
        where: { tenantId: user.tenantId, branchId },
      });
      if (windows.length === 0) return;
      await tx.branchOpeningHours.createMany({
        data: windows.map((window) => ({
          tenantId: user.tenantId,
          branchId,
          weekday: window.weekday,
          opensAt: window.opensAt,
          closesAt: window.closesAt,
        })),
      });
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.opening_hours_replaced',
      entity: 'Branch',
      entityId: branchId,
      after: { windows },
    });

    return this.openingHours(user);
  }

  /**
   * Feriado, folga, ou um dia que abre em horario diferente.
   *
   * `upsert` pela data: a tela marca e desmarca o mesmo dia varias vezes, e um
   * `create` cru bateria na unique com uma mensagem de banco que ninguem
   * entende. Fechada com horario preenchido tem os horarios LIMPOS — deixar
   * lixo ali daria duas leituras possiveis para o mesmo dia.
   */
  async upsertOpeningException(user: JwtPayload, input: OpeningExceptionInput) {
    const branchId = this.requireBranch(user);
    const date = new Date(`${input.date}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime())) {
      throw new BadRequestException('Data invalida');
    }
    if (!input.closed && (!input.opensAt || !input.closesAt)) {
      throw new BadRequestException(
        'Um dia aberto em horario diferente precisa dizer qual horario',
      );
    }

    const linha = {
      closed: input.closed,
      opensAt: input.closed ? null : (input.opensAt ?? null),
      closesAt: input.closed ? null : (input.closesAt ?? null),
      note: input.note ?? null,
    };

    await this.prisma.branchOpeningException.upsert({
      where: {
        tenantId_branchId_date: {
          tenantId: user.tenantId,
          branchId,
          date,
        },
      },
      create: { tenantId: user.tenantId, branchId, date, ...linha },
      update: linha,
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.opening_exception_set',
      entity: 'Branch',
      entityId: branchId,
      after: { date: input.date, ...linha },
    });

    return this.openingHours(user);
  }

  async removeOpeningException(user: JwtPayload, date: string) {
    const branchId = this.requireBranch(user);
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime())) {
      throw new BadRequestException('Data invalida');
    }

    await this.prisma.branchOpeningException.deleteMany({
      where: { tenantId: user.tenantId, branchId, date: parsed },
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.opening_exception_removed',
      entity: 'Branch',
      entityId: branchId,
      after: { date },
    });

    return this.openingHours(user);
  }

  /**
   * "Estamos lotados, volto em 40 min" — e o botao que a desfaz.
   *
   * A PAUSA EXPIRA SOZINHA, e essa e a decisao inteira. Um botao de pausar que
   * dependesse de alguem lembrar de despausar deixaria a loja fechada a noite
   * inteira depois do rush — e o prejuizo seria invisivel, porque o pedido que
   * nao aconteceu nao aparece em relatorio nenhum. `minutes: 0` e o
   * "despausar" explicito.
   */
  async pausePublicStore(user: JwtPayload, minutes: number, reason?: string) {
    const branchId = this.requireBranch(user);
    const until = minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null;
    const patch = {
      publicStorePausedUntil: until,
      publicStorePauseReason: until
        ? (reason?.trim().slice(0, 140) ?? null)
        : null,
    };

    // `upsert` pelo mesmo motivo do resto desta tela: a linha de configuracao
    // nasce sob demanda, e uma filial recem-criada pode nao ter nenhuma —
    // `updateMany` nao gravaria nada e nao daria erro.
    await this.prisma.branchSettings.upsert({
      where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
      create: { tenantId: user.tenantId, branchId, ...patch },
      update: patch,
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: until ? 'storefront.paused' : 'storefront.resumed',
      entity: 'Branch',
      entityId: branchId,
      after: { until: until?.toISOString() ?? null, minutes },
    });

    return this.openingHours(user);
  }

  /**
   * "FRETE GRATIS ACIMA DE X" (Loja App v5, D11) — UM cupom automatico, e nao
   * uma segunda tabela de taxa.
   *
   * Dois caminhos que dao desconto sao dois lugares para o total divergir do
   * que a conta fecha, e uma promocao automatica fora do relatorio de cupons e
   * uma que o dono nunca mede. Entao o helper monta (ou ajusta) um `Coupon`
   * `FREE_SHIPPING` com o que a promocao da casa precisa e ninguem lembraria:
   * `maxRedemptionsPerPhone 0` (vale sempre, nao "primeira compra"), so entrega,
   * sem janela, sem teto global, NAO publico (a faixa da loja ja a anuncia
   * via `delivery.freeAboveCents`) e com codigo fixo para o helper reencontra-la.
   * `null` PAUSA o cupom em vez de apaga-lo: o livro de resgates e o historico
   * (`coupons-admin.service.ts`: "nao ha apagar").
   */
  async setFreeDelivery(user: JwtPayload, minSubtotalCents: number | null) {
    const branchId = this.requireBranch(user);

    const current = await this.prisma.coupon.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        code: FREE_DELIVERY_COUPON_CODE,
      },
      select: { id: true, active: true, minSubtotalCents: true },
    });

    if (minSubtotalCents === null) {
      if (current?.active) {
        await this.prisma.coupon.updateMany({
          where: { tenantId: user.tenantId, branchId, id: current.id },
          data: { active: false },
        });
      }
    } else if (current) {
      await this.prisma.coupon.updateMany({
        where: { tenantId: user.tenantId, branchId, id: current.id },
        data: {
          active: true,
          type: CouponType.FREE_SHIPPING,
          percentOff: null,
          amountOffCents: null,
          minSubtotalCents,
          startsAt: null,
          endsAt: null,
          maxRedemptions: 0,
          maxRedemptionsPerPhone: 0,
          appliesToPickup: false,
          appliesToDelivery: true,
          isPublic: false,
          isWelcome: false,
          firstOrderOnly: false,
        },
      });
    } else {
      await this.prisma.coupon.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          code: FREE_DELIVERY_COUPON_CODE,
          type: CouponType.FREE_SHIPPING,
          active: true,
          minSubtotalCents,
          maxRedemptions: 0,
          maxRedemptionsPerPhone: 0,
          appliesToPickup: false,
          appliesToDelivery: true,
          isPublic: false,
          headline: 'Frete gratis',
        },
        select: { id: true },
      });
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action:
        minSubtotalCents === null
          ? 'storefront.free_delivery_disabled'
          : 'storefront.free_delivery_set',
      entity: 'Coupon',
      entityId: FREE_DELIVERY_COUPON_CODE,
      before: {
        minSubtotalCents: current?.active ? current.minSubtotalCents : null,
      },
      after: { minSubtotalCents },
    });

    return { freeDeliveryAboveCents: minSubtotalCents };
  }

  /** A origem que toda imagem da loja precisa ter; ausente = sem armazenamento. */
  private mediaPublicBaseUrl(): string | undefined {
    return (
      this.config?.get<string>('MEDIA_PUBLIC_BASE_URL')?.trim() || undefined
    );
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial');
    return user.branchId;
  }

  /**
   * A LINHA DE BranchSettings TRAVADA ANTES DA Branch (16/11/2026), a ordem do
   * `PATCH /settings/branch` (`SettingsService.updateBranchSettings`). O PUT
   * escrevia a Branch (identidade) e so depois a linha de configuracao; um
   * PATCH em curso segurava a linha e esperava a Branch, e um dos dois levava
   * 40P01 (500). A linha que falta nasce pela receita unica, como no PATCH.
   * Devolve a faixa de preparo gravada, para a regra cruzada da faixa.
   */
  private async lockBranchSettings(tenantId: string, branchId: string) {
    const lock = () =>
      this.prisma.$queryRaw<Array<{ min: number; max: number }>>(Prisma.sql`
        SELECT "publicStorePrepMinutesMin" AS "min",
               "publicStorePrepMinutesMax" AS "max"
        FROM "BranchSettings"
        WHERE "tenantId" = ${tenantId} AND "branchId" = ${branchId}
        FOR UPDATE
      `);
    let rows = await lock();
    if (rows.length === 0) {
      await ensureBranchSettingsWithin(this.prisma, { tenantId, branchId });
      rows = await lock();
    }
    return (
      rows[0] ?? {
        min: READY_CLOCK_DEFAULTS.prepMin,
        max: READY_CLOCK_DEFAULTS.prepMax,
      }
    );
  }
}

export type OpeningWindowInput = {
  weekday: number;
  opensAt: string;
  closesAt: string;
};

export type OpeningExceptionInput = {
  date: string;
  closed: boolean;
  opensAt?: string;
  closesAt?: string;
  note?: string;
};
