export type StorefrontAdminRequest = {
  signal?: AbortSignal;
  idempotencyKey?: string;
};
import {
  apiFetch,
  type CouponRefusals,
  type StorefrontAccessReset,
  type StorefrontAccount,
  type StorefrontAccountErasure,
  type StorefrontAccountExport,
  type StorefrontBrand,
  type StorefrontBrandInput,
  type StorefrontBanner,
  type StorefrontBannerInput,
  type StorefrontLoyalty,
  type StorefrontLoyaltyInput,
  type StorefrontLoyaltyReward,
  type StorefrontLoyaltyRewardInput,
  type StorefrontReviews,
  type StorefrontReviewSummary,
  type StorefrontStory,
  type StorefrontStoryInput,
  type StorefrontTableQrIssue,
  type StorefrontTableQrList,
  type CouponInput,
  type CouponSummary,
  type CouponDetail,
  type CouponListPage,
  type CouponQuery,
} from "./api";

/** Loja da marca no parceiro (hoje so o iFood), como o GET de marcas devolve. */
export type BrandStockStart = "ZERO" | "HALF" | "ALL";

export type BrandSeparationPreview = {
  menu: {
    categories: number;
    products: number;
    groups: number;
    options: number;
    withRecipe: number;
    alreadyOwnCategories: number;
    partnerLinks: number;
    channelPrices: number;
  };
  stock: {
    ingredients: Array<{
      id: string;
      name: string;
      unit: string;
      currentStock: number;
    }>;
  };
};

export type BrandSeparationResult = {
  separated: { menu: boolean; stock: boolean };
  categories: number;
  products: number;
  groups: number;
  options: number;
  recipes: number;
  ingredients: number;
  moved: number;
};

/** Um cartao da central por loja (`GET /v1/storefront/stores/overview`). */
export type StoreCard = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: string;
    brandId: string | null;
    brandName: string | null;
    lastSuccessfulSyncAt: string | null;
    lastErrorCode: string | null;
  };
  receiving: boolean;
  partner: {
    state: "OPEN" | "CLOSED" | "PAUSED" | "UNKNOWN";
    pausedUntil: string | null;
    pauseDescription: string | null;
    reason: string | null;
  };
  publicStore: {
    pausedUntil: string | null;
    /** A pausa da filial inteira, quando viva: reabrir so esta loja nao a desfaz. */
    branchPausedUntil: string | null;
    live: boolean;
  };
  /** `grossCents` so vem com `report.view`. */
  today: { orders: number; grossCents: number | null };
  awaiting: number;
  held: number;
  disputes: number;
  reviewsUnanswered: number;
  grant: {
    state: "VALID" | "EXPIRING" | "EXPIRED" | "STALE" | "NONE";
    daysLeft: number;
    expiresAt: string | null;
  };
};

export type StoresOverview = {
  generatedAt: string;
  day: string;
  branchName: string;
  branchPausedUntil: string | null;
  stores: StoreCard[];
  totals: {
    stores: number;
    receiving: number;
    paused: number;
    orders: number;
    grossCents: number | null;
    awaiting: number;
    held: number;
    disputes: number;
    reviewsUnanswered: number;
  };
};

export type StoresPauseInput = {
  minutes: number;
  reason?: string;
  publicStore?: boolean;
  target?: "all" | "main";
};

export type BrandPauseInput = {
  minutes: number;
  reason?: string;
  partner?: boolean;
  publicStore?: boolean;
};

export type BrandPauseResult = {
  pausedUntil: string | null;
  reason: string | null;
  /** A filial inteira segue pausada ate aqui: reabrir a marca nao reabre o link. */
  branchPausedUntil: string | null;
  partnerStores: StorefrontBrandPartnerResult[];
};

export type StoresPauseResult = {
  minutes: number;
  publicStore: boolean;
  target: "all" | "main";
  stores: Array<{
    brandId: string | null;
    name: string | null;
    pausedUntil: string | null;
    partnerStores: StorefrontBrandPartnerResult[];
    /** A marca que falhou inteira (apagada, erro): as outras seguem. */
    error: string | null;
  }>;
};

type StoreHead = {
  publicId: string;
  provider: string;
  displayName: string;
  brandId: string | null;
  brandName: string | null;
};

export type StoresReviewsSummary = {
  days: number;
  stores: Array<
    StoreHead & {
      reviews: number;
      rated: number;
      averageRating: number | null;
      unanswered: number;
    }
  >;
  totals: { reviews: number; averageRating: number | null; unanswered: number };
};

export type StoresFinanceSummary = {
  days: number;
  stores: Array<
    StoreHead & {
      orders: number;
      grossCents: number;
      deliveryFeeCents: number;
      commissionCents: number;
      paymentFeeCents: number;
      netCents: number;
    }
  >;
  totals: {
    orders: number;
    grossCents: number;
    deliveryFeeCents: number;
    commissionCents: number;
    paymentFeeCents: number;
    netCents: number;
  };
};

export type StorefrontBrandPartnerStore = {
  publicId: string;
  displayName: string;
  provider: string;
};

/** O que aconteceu com cada loja ao fechar (pausa de 7 dias) ou reabrir o iFood. */
export type StorefrontBrandPartnerResult = StorefrontBrandPartnerStore & {
  done: boolean;
  /**
   * Ate quando a loja fica pausada (ISO). Ao fechar, o fim da nossa pausa; ao
   * reabrir, o maior fim das pausas que nao sao nossas. Null se nao ha ou nao se
   * sabe.
   */
  until: string | null;
  /** Segue pausada por uma pausa que nao e nossa, com ou sem data conhecida. */
  pausedByOther: boolean;
  /** Frase curta do servidor, pronta para a linha da loja; null sem resposta dele. */
  error: string | null;
};

export type StorefrontBrandPartnerAnswer = {
  partnerStores: StorefrontBrandPartnerResult[];
};

/*
 * A marca como este chunk a conhece. `StorefrontBrand` (pacote de entrada, pela
 * lente) nao traz as lojas do parceiro: elas so interessam aqui, e tipa-las
 * aqui nao custa um byte na entrada.
 */
export type StorefrontBrandWithPartners = StorefrontBrand & {
  partnerStores?: StorefrontBrandPartnerStore[];
};

/** Importar somente nas secoes sob demanda de Loja publica (A2/A3).
 * O cliente compartilhado conserva os mesmos cookies, CSRF, MFA e UUID por comando.
 * Os editores de conta e QR nao devem persistir respostas privadas nem tokens de QR.
 */
export const storefrontAdminApi = {
  coupons(
    token: string,
    query: CouponQuery,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<CouponListPage>("/v1/storefront/coupons", {
      token,
      query: { ...query },
      ...options,
    });
  },
  coupon(token: string, id: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<CouponDetail>(
      `/v1/storefront/coupons/${encodeURIComponent(id)}`,
      { token, ...options },
    );
  },
  createCoupon(
    token: string,
    body: CouponInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<CouponSummary>("/v1/storefront/coupons", {
      token,
      method: "POST",
      body,
      ...options,
    });
  },
  updateCoupon(
    token: string,
    id: string,
    body: Partial<CouponInput>,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<CouponSummary>(
      `/v1/storefront/coupons/${encodeURIComponent(id)}`,
      { token, method: "PATCH", body, ...options },
    );
  },
  setCouponActive(
    token: string,
    id: string,
    active: boolean,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<CouponSummary>(
      `/v1/storefront/coupons/${encodeURIComponent(id)}/active`,
      { token, method: "PUT", body: { active }, ...options },
    );
  },
  /** A central por loja, recortada pela lente (`brandId`: `none` = principal). */
  storesOverview(
    token: string,
    query: { brandId?: string } = {},
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StoresOverview>(`/v1/storefront/stores/overview`, {
      ...options,
      token,
      query: { brandId: query.brandId },
    });
  },
  storesReviewsSummary(
    token: string,
    query: { brandId?: string; days?: number } = {},
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StoresReviewsSummary>(
      `/v1/storefront/stores/reviews-summary`,
      { ...options, token, query: { brandId: query.brandId, days: query.days } },
    );
  },
  storesFinanceSummary(
    token: string,
    query: { brandId?: string; days?: number } = {},
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StoresFinanceSummary>(
      `/v1/storefront/stores/finance-summary`,
      { ...options, token, query: { brandId: query.brandId, days: query.days } },
    );
  },
  /** "Pausar todas" (ou so a principal); `minutes: 0` reabre. */
  pauseStores(
    token: string,
    body: StoresPauseInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StoresPauseResult>(`/v1/storefront/stores/pause`, {
      ...options,
      token,
      method: "POST",
      body,
    });
  },
  /** "Volto em 40 min" so nesta marca; `minutes: 0` reabre. */
  pauseBrand(
    token: string,
    id: string,
    body: BrandPauseInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<BrandPauseResult>(
      `/v1/storefront/brands/${encodeURIComponent(id)}/pause`,
      { ...options, token, method: "POST", body },
    );
  },
  brands(token: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<StorefrontBrandWithPartners[]>("/v1/storefront/brands", {
      ...options,
      token,
    });
  },
  createBrand(
    token: string,
    body: StorefrontBrandInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontBrand>("/v1/storefront/brands", {
      ...options,
      token,
      method: "POST",
      body,
    });
  },
  /** O que separar esta marca faria, sem gravar nada. */
  brandSeparation(token: string, id: string) {
    return apiFetch<BrandSeparationPreview>(
      `/v1/storefront/brands/${encodeURIComponent(id)}/separation`,
      { token },
    );
  },
  separateBrand(
    token: string,
    id: string,
    body: { menu?: boolean; stock?: boolean; stockStart?: BrandStockStart },
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<BrandSeparationResult>(
      `/v1/storefront/brands/${encodeURIComponent(id)}/separation`,
      { ...options, token, method: "POST", body },
    );
  },
  updateBrand(
    token: string,
    id: string,
    body: StorefrontBrandInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontBrandWithPartners>(
      `/v1/storefront/brands/${encodeURIComponent(id)}`,
      { ...options, token, method: "PATCH", body },
    );
  },
  /*
   * Fechar e reabrir o iFood da marca sao chamadas proprias, DEPOIS do
   * `updateBrand`: o PATCH roda na transacao do recibo e nao pode esperar a rede
   * do parceiro. A recusa de uma loja vem na linha dela, com status 200.
   */
  closeBrandPartnerStores(
    token: string,
    id: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontBrandPartnerAnswer>(
      `/v1/storefront/brands/${encodeURIComponent(id)}/partner-stores/close`,
      { ...options, token, method: "POST", body: {} },
    );
  },
  reopenBrandPartnerStores(
    token: string,
    id: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontBrandPartnerAnswer>(
      `/v1/storefront/brands/${encodeURIComponent(id)}/partner-stores/reopen`,
      { ...options, token, method: "POST", body: {} },
    );
  },
  banners(token: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<StorefrontBanner[]>("/v1/storefront/banners", {
      ...options,
      token,
    });
  },
  createBanner(
    token: string,
    body: StorefrontBannerInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontBanner>("/v1/storefront/banners", {
      ...options,
      token,
      method: "POST",
      body: body,
    });
  },
  updateBanner(
    token: string,
    id: string,
    body: Partial<StorefrontBannerInput>,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontBanner>(
      `/v1/storefront/banners/${encodeURIComponent(id)}`,
      { ...options, token, method: "PATCH", body: body },
    );
  },
  deleteBanner(
    token: string,
    id: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<{ id: string }>(
      `/v1/storefront/banners/${encodeURIComponent(id)}`,
      { ...options, token, method: "DELETE" },
    );
  },
  reorderBanners(
    token: string,
    ids: string[],
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontBanner[]>("/v1/storefront/banners/order", {
      ...options,
      token,
      method: "PUT",
      body: { ids },
    });
  },
  stories(token: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<StorefrontStory[]>("/v1/storefront/stories", {
      ...options,
      token,
    });
  },
  createStory(
    token: string,
    body: StorefrontStoryInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontStory>("/v1/storefront/stories", {
      ...options,
      token,
      method: "POST",
      body: body,
    });
  },
  updateStory(
    token: string,
    id: string,
    body: Partial<StorefrontStoryInput>,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontStory>(
      `/v1/storefront/stories/${encodeURIComponent(id)}`,
      { ...options, token, method: "PATCH", body: body },
    );
  },
  deleteStory(token: string, id: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<{ id: string }>(
      `/v1/storefront/stories/${encodeURIComponent(id)}`,
      { ...options, token, method: "DELETE" },
    );
  },
  reorderStories(
    token: string,
    ids: string[],
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontStory[]>("/v1/storefront/stories/order", {
      ...options,
      token,
      method: "PUT",
      body: { ids },
    });
  },
  loyalty(token: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<StorefrontLoyalty>("/v1/storefront/loyalty", {
      ...options,
      token,
    });
  },
  updateLoyalty(
    token: string,
    body: Partial<StorefrontLoyaltyInput>,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontLoyalty>("/v1/storefront/loyalty", {
      ...options,
      token,
      method: "PUT",
      body: body,
    });
  },
  loyaltyRewards(token: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<StorefrontLoyaltyReward[]>(
      "/v1/storefront/loyalty/rewards",
      { ...options, token },
    );
  },
  createLoyaltyReward(
    token: string,
    body: StorefrontLoyaltyRewardInput,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontLoyaltyReward>("/v1/storefront/loyalty/rewards", {
      ...options,
      token,
      method: "POST",
      body: body,
    });
  },
  updateLoyaltyReward(
    token: string,
    id: string,
    body: Partial<StorefrontLoyaltyRewardInput>,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontLoyaltyReward>(
      `/v1/storefront/loyalty/rewards/${encodeURIComponent(id)}`,
      { ...options, token, method: "PATCH", body: body },
    );
  },
  deleteLoyaltyReward(
    token: string,
    id: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<{ deleted: true }>(
      `/v1/storefront/loyalty/rewards/${encodeURIComponent(id)}`,
      { ...options, token, method: "DELETE" },
    );
  },
  reviews(
    token: string,
    page = 1,
    limit = 20,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontReviews>("/v1/storefront/reviews", {
      ...options,
      token,
      query: { page, limit },
    });
  },
  reviewsSummary(token: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<StorefrontReviewSummary>("/v1/storefront/reviews/summary", {
      ...options,
      token,
    });
  },
  accounts(
    token: string,
    search: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<{ accounts: StorefrontAccount[] }>(
      "/v1/storefront/accounts",
      { ...options, token, query: { search }, cache: "no-store" },
    );
  },
  accountPersonalData(
    token: string,
    id: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontAccountExport>(
      `/v1/storefront/accounts/${encodeURIComponent(id)}/personal-data`,
      { ...options, token, cache: "no-store" },
    );
  },
  eraseAccount(
    token: string,
    id: string,
    body: { confirmation: string; reason: string },
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontAccountErasure>(
      `/v1/storefront/accounts/${encodeURIComponent(id)}`,
      { ...options, token, method: "DELETE", body: body },
    );
  },
  revokeAccountSessions(
    token: string,
    id: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<{ accountId: string; revoked: number; at: string }>(
      `/v1/storefront/accounts/${encodeURIComponent(id)}/sessions/revoke`,
      { ...options, token, method: "POST" },
    );
  },
  /**
   * "Redefinir acesso" pela equipe (contrato c1): um link de uso unico, 30
   * minutos, que a equipe entrega ao cliente. Pontos, historico e enderecos
   * ficam; as sessoes da conta caem quando a senha nova e gravada. A resposta
   * carrega um segredo de uso unico — nao vai para cache nem para log.
   */
  /**
   * "Redefinir acesso" (c1) com a conferencia da pessoa (revisao de seguranca
   * da R1+R2, M2): os 4 ultimos digitos do telefone da conta e o motivo vao no
   * corpo; o servidor confere os digitos e guarda o motivo na trilha.
   */
  resetAccountAccess(
    token: string,
    id: string,
    body: { phoneLast4: string; reason: string },
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontAccessReset>(
      `/v1/storefront/accounts/${encodeURIComponent(id)}/reset-access`,
      { ...options, token, method: "POST", cache: "no-store", body },
    );
  },
  /** Recusas de um cupom por motivo na janela (contrato c4). */
  couponRefusals(
    token: string,
    id: string,
    days = 7,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<CouponRefusals>(
      `/v1/storefront/coupons/${encodeURIComponent(id)}/refusals`,
      { ...options, token, query: { days }, cache: "no-store" },
    );
  },
  tableQrList(token: string, options: StorefrontAdminRequest = {}) {
    return apiFetch<StorefrontTableQrList>("/v1/storefront/tables/qr", {
      ...options,
      token,
      cache: "no-store",
    });
  },
  issueTableQr(
    token: string,
    tableId: string,
    options: StorefrontAdminRequest = {},
  ) {
    return apiFetch<StorefrontTableQrIssue>(
      `/v1/storefront/tables/${encodeURIComponent(tableId)}/qr`,
      { ...options, token, method: "POST" },
    );
  },
};
