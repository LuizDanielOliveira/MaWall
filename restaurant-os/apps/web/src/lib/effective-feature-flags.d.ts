export const EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS: number;

export const EFFECTIVE_FEATURE_FLAG_KEYS: readonly [
  "AI_LLM_ENABLED",
  "AI_CONVERSATIONS_V2_ENABLED",
  "AI_CONTEXTUAL_DRAWER_ENABLED",
  "INTEGRATION_HUB_V2_ENABLED",
  "HELP_CENTER_ENABLED",
  "SINAPSE_ARRIVAL_ASSIST_ENABLED",
];

export type EffectiveFeatureFlagKey =
  (typeof EFFECTIVE_FEATURE_FLAG_KEYS)[number];

export type EffectiveFeatureFlags = Readonly<
  Record<EffectiveFeatureFlagKey, boolean>
>;

export type EffectiveFeatureFlagsResponse = Readonly<{
  flags: EffectiveFeatureFlags;
  /**
   * True somente quando a resposta do servidor trouxe `releaseCapabilities`.
   * False = os valores abaixo sao defaults fechados de seguranca (API antiga
   * ou estado nao-ready), nunca uma decisao conhecida do servidor.
   */
  releaseCapabilitiesKnown: boolean;
  releaseCapabilities: ReleaseCapabilities;
}>;

export type ReleaseCapabilities = Readonly<{
  PUBLIC_STOREFRONT: boolean;
  PUBLIC_PICKUP: boolean;
  PUBLIC_DELIVERY: boolean;
  PUBLIC_PIX_ONLINE: boolean;
  PUBLIC_CARD_ONLINE: boolean;
  /**
   * Cobrar no cartao PRESENTE, na maquininha da loja.
   *
   * O runtime ja normalizava esta chave (ver `booleanReleaseKeys`) e o tipo nao
   * a declarava: qualquer tela que quisesse consulta-la lia um erro do
   * compilador sobre uma capacidade que o servidor de fato envia, e a saida
   * facil seria um cast — que apagaria a checagem justamente onde ela protege
   * dinheiro.
   */
  TERMINAL_PAYMENTS: boolean;
  /**
   * A Smart pela API de Orders do Mercado Pago: chave propria, separada do
   * legado acima (um nao liga o outro). Fechada sem resposta do servidor.
   */
  TERMINAL_ORDERS: boolean;
  PUBLIC_VOUCHER_ON_DELIVERY: boolean;
  AI_MODE: "off" | "shadow" | "read-only" | "confirm" | "autonomous";
  IFOOD_ENABLED: boolean;
  IFOOD_ORDERS_ENABLED: boolean;
  IFOOD_MANAGEMENT_ENABLED: boolean;
  INTEGRATION_WRITES_ENABLED: boolean;
  IMPERSONATION_ENABLED: boolean;
  SELF_SERVICE_ONBOARDING: boolean;
  DELIVERY_ENABLED: boolean;
  PUBLIC_COUPON: boolean;
  PUBLIC_ADDRESS_MAP: boolean;
  /**
   * O portal do entregador por link: a emissao do link no painel
   * (`POST /delivery/couriers/:id/link`) e as rotas publicas `/public/v1/run/*`
   * respondem 404 enquanto isto for `false`.
   */
  COURIER_LINK: boolean;
  /**
   * Optional customer login by phone verification code. It resolves false
   * without a configured challenge and delivery provider; password login is
   * a separate capability and does not implicitly enable SMS.
   */
  PUBLIC_CUSTOMER_LOGIN: boolean;
  /** Password-backed customer accounts; independent from the optional SMS capability. */
  PUBLIC_CUSTOMER_PASSWORD_LOGIN: boolean;
  /** Pedido na mesa pelo QR (D5); a filial ainda decide por `publicOrderAcceptsTable`. */
  PUBLIC_TABLE: boolean;
}>;

export const CLOSED_EFFECTIVE_FEATURE_FLAGS: EffectiveFeatureFlags;
export const CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE: EffectiveFeatureFlagsResponse;

export function normalizeEffectiveFeatureFlagsResponse(
  value: unknown,
): EffectiveFeatureFlagsResponse;

export type EffectiveFeatureFlagsIdentity = Readonly<{
  tenantId: string;
  userId: string;
  branchId?: string | null;
}>;

export function effectiveFeatureFlagsQueryKey(
  identity: EffectiveFeatureFlagsIdentity,
): readonly ["feature-flags", "effective", string, string, string];

export type EffectiveFeatureFlagsStatus =
  "anonymous" | "pending" | "ready" | "error";

export type EffectiveFeatureFlagsState = Readonly<{
  status: EffectiveFeatureFlagsStatus;
  flags: EffectiveFeatureFlags;
  releaseCapabilitiesKnown: boolean;
  releaseCapabilities: ReleaseCapabilities;
}>;

export function resolveEffectiveFeatureFlagsState(input: {
  authenticated: boolean;
  queryStatus: "pending" | "error" | "success";
  response?: unknown;
}): EffectiveFeatureFlagsState;

export function releaseCapabilitiesAllowDashboardSection(
  section: string,
  releaseCapabilities: ReleaseCapabilities,
): boolean;

export type ReleaseCapabilityQueryPolicy = "mount" | "hold" | "unavailable";

export function channelOrdersQueryPolicy(
  state: Pick<
    EffectiveFeatureFlagsState,
    "status" | "releaseCapabilitiesKnown" | "releaseCapabilities"
  >,
): ReleaseCapabilityQueryPolicy;

export function releaseCapabilityQueryPolicy(
  state: Pick<
    EffectiveFeatureFlagsState,
    "status" | "releaseCapabilitiesKnown" | "releaseCapabilities"
  >,
  key: keyof ReleaseCapabilities,
  allowed?: readonly unknown[],
): ReleaseCapabilityQueryPolicy;
