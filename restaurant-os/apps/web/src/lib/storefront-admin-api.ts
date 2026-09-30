import {
  apiFetch,
  type StorefrontAccount,
  type StorefrontAccountErasure,
  type StorefrontAccountExport,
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
} from "./api";

/** Importar somente nas secoes sob demanda de Loja publica (A2/A3).
 * O cliente compartilhado conserva os mesmos cookies, CSRF, MFA e UUID por comando.
 * Os editores de conta e QR nao devem persistir respostas privadas nem tokens de QR.
 */
export const storefrontAdminApi = {
  banners(token: string) {
    return apiFetch<StorefrontBanner[]>("/v1/storefront/banners", { token });
  },
  createBanner(token: string, body: StorefrontBannerInput) {
    return apiFetch<StorefrontBanner>("/v1/storefront/banners", {
      token,
      method: "POST",
      body: body,
    });
  },
  updateBanner(
    token: string,
    id: string,
    body: Partial<StorefrontBannerInput>,
  ) {
    return apiFetch<StorefrontBanner>(
      `/v1/storefront/banners/${encodeURIComponent(id)}`,
      { token, method: "PATCH", body: body },
    );
  },
  deleteBanner(token: string, id: string) {
    return apiFetch<{ id: string }>(
      `/v1/storefront/banners/${encodeURIComponent(id)}`,
      { token, method: "DELETE" },
    );
  },
  reorderBanners(token: string, ids: string[]) {
    return apiFetch<StorefrontBanner[]>("/v1/storefront/banners/order", {
      token,
      method: "PUT",
      body: { ids },
    });
  },
  stories(token: string) {
    return apiFetch<StorefrontStory[]>("/v1/storefront/stories", { token });
  },
  createStory(token: string, body: StorefrontStoryInput) {
    return apiFetch<StorefrontStory>("/v1/storefront/stories", {
      token,
      method: "POST",
      body: body,
    });
  },
  updateStory(token: string, id: string, body: Partial<StorefrontStoryInput>) {
    return apiFetch<StorefrontStory>(
      `/v1/storefront/stories/${encodeURIComponent(id)}`,
      { token, method: "PATCH", body: body },
    );
  },
  deleteStory(token: string, id: string) {
    return apiFetch<{ id: string }>(
      `/v1/storefront/stories/${encodeURIComponent(id)}`,
      { token, method: "DELETE" },
    );
  },
  reorderStories(token: string, ids: string[]) {
    return apiFetch<StorefrontStory[]>("/v1/storefront/stories/order", {
      token,
      method: "PUT",
      body: { ids },
    });
  },
  loyalty(token: string) {
    return apiFetch<StorefrontLoyalty>("/v1/storefront/loyalty", { token });
  },
  updateLoyalty(token: string, body: Partial<StorefrontLoyaltyInput>) {
    return apiFetch<StorefrontLoyalty>("/v1/storefront/loyalty", {
      token,
      method: "PUT",
      body: body,
    });
  },
  loyaltyRewards(token: string) {
    return apiFetch<StorefrontLoyaltyReward[]>(
      "/v1/storefront/loyalty/rewards",
      { token },
    );
  },
  createLoyaltyReward(token: string, body: StorefrontLoyaltyRewardInput) {
    return apiFetch<StorefrontLoyaltyReward>("/v1/storefront/loyalty/rewards", {
      token,
      method: "POST",
      body: body,
    });
  },
  updateLoyaltyReward(
    token: string,
    id: string,
    body: Partial<StorefrontLoyaltyRewardInput>,
  ) {
    return apiFetch<StorefrontLoyaltyReward>(
      `/v1/storefront/loyalty/rewards/${encodeURIComponent(id)}`,
      { token, method: "PATCH", body: body },
    );
  },
  deleteLoyaltyReward(token: string, id: string) {
    return apiFetch<{ deleted: true }>(
      `/v1/storefront/loyalty/rewards/${encodeURIComponent(id)}`,
      { token, method: "DELETE" },
    );
  },
  reviews(token: string, page = 1, limit = 20) {
    return apiFetch<StorefrontReviews>("/v1/storefront/reviews", {
      token,
      query: { page, limit },
    });
  },
  reviewsSummary(token: string) {
    return apiFetch<StorefrontReviewSummary>("/v1/storefront/reviews/summary", {
      token,
    });
  },
  accounts(token: string, search: string) {
    return apiFetch<{ accounts: StorefrontAccount[] }>(
      "/v1/storefront/accounts",
      { token, query: { search }, cache: "no-store" },
    );
  },
  accountPersonalData(token: string, id: string) {
    return apiFetch<StorefrontAccountExport>(
      `/v1/storefront/accounts/${encodeURIComponent(id)}/personal-data`,
      { token, cache: "no-store" },
    );
  },
  eraseAccount(
    token: string,
    id: string,
    body: { confirmation: string; reason: string },
  ) {
    return apiFetch<StorefrontAccountErasure>(
      `/v1/storefront/accounts/${encodeURIComponent(id)}`,
      { token, method: "DELETE", body: body },
    );
  },
  revokeAccountSessions(token: string, id: string) {
    return apiFetch<{ accountId: string; revoked: number; at: string }>(
      `/v1/storefront/accounts/${encodeURIComponent(id)}/sessions/revoke`,
      { token, method: "POST" },
    );
  },
  tableQrList(token: string) {
    return apiFetch<StorefrontTableQrList>("/v1/storefront/tables/qr", {
      token,
      cache: "no-store",
    });
  },
  issueTableQr(token: string, tableId: string) {
    return apiFetch<StorefrontTableQrIssue>(
      `/v1/storefront/tables/${encodeURIComponent(tableId)}/qr`,
      { token, method: "POST" },
    );
  },
};
