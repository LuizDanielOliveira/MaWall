import { config } from "./config";
import i18n from "../i18n";
import {
  clearPaymentIntentIdempotencyKey,
  paymentIntentIdempotencyKey,
} from "./payment-intent-idempotency.js";

type QueryPrimitive = string | number | boolean | null | undefined;
type QueryParams = Record<string, QueryPrimitive>;

type ApiOptions = {
  method?: string;
  token?: string | null;
  body?: unknown;
  query?: QueryParams;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  cache?: RequestCache;
};

type MfaStepUpHandler = () => Promise<void>;

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

function buildUrl(path: string, query?: QueryParams) {
  const url = new URL(`${config.apiUrl}${path}`);

  if (query) {
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    });
  }

  return url.toString();
}

// Caminhos de auth que NAO devem disparar o fluxo de refresh em caso de 401.
function isAuthFlowPath(path: string) {
  return (
    path.startsWith("/auth/login") ||
    path.startsWith("/auth/mfa/login/complete") ||
    path.startsWith("/auth/refresh") ||
    path.startsWith("/auth/logout")
  );
}

// Refresh compartilhado: varios 401 simultaneos dividem uma unica renovacao.
let refreshPromise: Promise<boolean> | null = null;
let refreshBlocked = false;
let authExpiredNotified = false;
const AUTH_EXPIRED_EVENT = "restaurant-os:auth-expired";
const CSRF_COOKIE = "csrf_token";
const CSRF_STORAGE_KEY = "restaurant-os:csrf-token";
let csrfTokenMemory: string | null = null;
let mfaStepUpHandler: MfaStepUpHandler | null = null;

/** Registra o coordenador visual sem expor o fator MFA ao cliente HTTP. */
export function registerMfaStepUpHandler(handler: MfaStepUpHandler | null) {
  mfaStepUpHandler = handler;
  return () => {
    if (mfaStepUpHandler === handler) mfaStepUpHandler = null;
  };
}

function notifyAuthExpired() {
  if (authExpiredNotified || typeof window === "undefined") return;
  authExpiredNotified = true;
  clearCsrfToken();
  window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
}

function isUnsafeMethod(method: string) {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
}

function cookieValue(name: string) {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function storedCsrfToken() {
  if (csrfTokenMemory) return csrfTokenMemory;
  if (typeof window === "undefined") return null;
  try {
    csrfTokenMemory = window.sessionStorage.getItem(CSRF_STORAGE_KEY);
  } catch {
    csrfTokenMemory = null;
  }
  return csrfTokenMemory;
}

function rememberCsrfToken(token: unknown) {
  if (typeof token !== "string" || token.length === 0) return;
  csrfTokenMemory = token;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(CSRF_STORAGE_KEY, token);
    } catch {
      // O token em memoria ainda cobre a aba atual.
    }
  }
}

function clearCsrfToken() {
  csrfTokenMemory = null;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(CSRF_STORAGE_KEY);
    } catch {
      // Sem acao: limpar a copia em memoria ja basta para a sessao atual.
    }
  }
}

function csrfHeader(): Record<string, string> {
  const token = storedCsrfToken() ?? cookieValue(CSRF_COOKIE);
  return token ? { "X-CSRF-Token": token } : {};
}

function randomRequestKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function resetAuthSessionState() {
  refreshBlocked = false;
  authExpiredNotified = false;
}

export function onAuthExpired(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(AUTH_EXPIRED_EVENT, listener);
  return () => window.removeEventListener(AUTH_EXPIRED_EVENT, listener);
}

function tryRefresh(): Promise<boolean> {
  if (refreshBlocked) {
    return Promise.resolve(false);
  }

  if (!refreshPromise) {
    refreshPromise = fetch(buildUrl("/auth/refresh"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...csrfHeader() },
    })
      .then(async (response) => {
        if (response.ok) {
          const payload = await response.json().catch(() => null);
          rememberCsrfToken(payload?.csrfToken);
          resetAuthSessionState();
          return true;
        }

        refreshBlocked = true;
        notifyAuthExpired();
        return false;
      })
      .catch(() => {
        refreshBlocked = true;
        notifyAuthExpired();
        return false;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

async function apiFetch<T>(
  path: string,
  options: ApiOptions = {},
  retried = false,
  stepUpRetried = false,
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  if (
    isUnsafeMethod(method) &&
    !isAuthFlowPath(path) &&
    !options.idempotencyKey
  ) {
    options.idempotencyKey = randomRequestKey();
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(isUnsafeMethod(method) ? csrfHeader() : {}),
    ...(options.idempotencyKey
      ? { "Idempotency-Key": options.idempotencyKey }
      : {}),
    ...(options.headers ?? {}),
  };

  let response: Response;

  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers,
      // Envia/recebe os cookies httpOnly de autenticacao.
      credentials: "include",
      cache: options.cache,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(i18n.t("api.errors.network"), 0, null);
  }

  // Access token expirado: tenta renovar uma vez via refresh cookie e repete.
  if (response.status === 401 && !retried && !isAuthFlowPath(path)) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return apiFetch<T>(path, options, true, stepUpRetried);
    }
  }

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  rememberCsrfToken(data?.csrfToken);

  if (
    response.status === 403 &&
    data?.code === "MFA_STEP_UP_REQUIRED" &&
    !stepUpRetried &&
    path !== "/auth/mfa/step-up" &&
    mfaStepUpHandler
  ) {
    await mfaStepUpHandler();
    return apiFetch<T>(path, options, retried, true);
  }

  if (!response.ok) {
    const rawMessage =
      data?.message ??
      data?.error ??
      i18n.t("api.errors.http", { status: response.status, path });

    const message = Array.isArray(rawMessage)
      ? rawMessage.join(", ")
      : String(rawMessage);

    throw new ApiError(message, response.status, data);
  }

  return data as T;
}

export type Id = string;

export type UserStatus = "ACTIVE" | "INACTIVE" | "BLOCKED";

export type TableStatus =
  | "AVAILABLE"
  | "OCCUPIED"
  | "WAITING_SERVICE"
  | "ORDER_IN_PROGRESS"
  | "WAITING_PAYMENT"
  | "DIRTY"
  | "BLOCKED";

export type TableSessionStatus =
  "OPEN" | "CLOSED" | "CANCELLED" | "TRANSFERRED";

export type OrderStatus =
  | "DRAFT"
  | "SENT"
  | "IN_PREPARATION"
  | "PARTIALLY_READY"
  | "READY"
  | "DELIVERED"
  | "CANCELLED";

export type OrderChannel = "DINE_IN" | "COUNTER" | "TAKEAWAY" | "DELIVERY";

export type OrderItemStatus =
  | "DRAFT"
  | "QUEUED"
  | "SENT"
  | "IN_PREPARATION"
  | "READY"
  | "DELIVERED"
  | "CANCELLED";

export type KitchenTicketStatus =
  "OPEN" | "IN_PREPARATION" | "READY" | "DELIVERED" | "CANCELLED";

export type BillStatus =
  | "OPEN"
  | "PAYMENT_REQUESTED"
  | "PARTIALLY_PAID"
  | "PAID"
  | "CLOSED"
  | "CANCELLED";

export type PaymentMethod =
  | "CASH"
  | "CREDIT_MACHINE"
  | "DEBIT_MACHINE"
  | "PIX_EXTERNAL"
  | "VOUCHER"
  | "COURTESY"
  | "PENDING";

export type KitchenStationType =
  "KITCHEN" | "BAR" | "GRILL" | "DESSERT" | "COFFEE" | "OTHER";

export type ProductType = "SIMPLE" | "COMBO" | "SERVICE";

// Auth agora e por cookie httpOnly — o login so devolve o usuario.
export type LoginSuccessResponse = {
  mfaRequired: false;
  user: AuthUser;
  csrfToken?: string;
};

export type LoginMfaChallenge = {
  mfaRequired: true;
  challengeToken: string;
  expiresAt: string;
};

export type LoginResponse = LoginSuccessResponse | LoginMfaChallenge;

export type PasswordResetRequestResult = {
  accepted: true;
  message: string;
  previewUrl?: string;
  expiresAt?: string;
};

export type OneTimeActionLink = {
  success: true;
  email: string;
  expiresAt: string;
  actionUrl: string;
};

export type MfaFactorType = "totp" | "recovery";

export type MfaStatus = {
  enabled: boolean;
  enabledAt: string | null;
  enrollmentExpiresAt: string | null;
  recoveryCodesRemaining: number;
};

export type MfaEnrollment = {
  otpauthUri: string;
  expiresAt: string;
};

export type MfaRecoveryCodes = {
  recoveryCodes: string[];
};

export type AuthUser = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  name: string;
  status?: UserStatus;
  roles: string[];
  permissions: string[];
  isSuperAdmin?: boolean;
};

export type PlatformTenant = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  _count: { users: number; branches: number };
};

export type BackgroundDeadLetterDiscardCategory =
  | "DEPLOYMENT_VERSION_SKEW"
  | "OBSOLETE_JOB"
  | "INVALID_LEGACY_ENVELOPE"
  | "OPERATOR_CONFIRMED_NO_REPLAY";

export type PlatformBackgroundDeadLetter = {
  id: string | null;
  state: string;
  actionable: boolean;
  queuedAt: string;
  data: {
    schemaVersion: 1 | 2;
    sourceQueue: "background-v1";
    sourceJobName: string;
    sourceJobRef: string;
    scheduledAt?: string | null;
    attempts: number;
    failedAt: string;
    errorType: string;
    errorFingerprint: string;
  } | null;
};

export type BackgroundDeadLetterResolutionPreview = {
  requestedDeadLetterId: string;
  groupKey: string;
  scopeRevision: string;
  sourceQueue: "background-v1";
  sourceJobRef: string;
  sourceJobName: string;
  scheduledAt: string | null;
  attempts: number;
  deadLetterCount: number;
  sourceFailureCount: number;
  envelopes: Array<{
    id: string;
    state: string;
    schemaVersion: 1 | 2;
    sourceJobName: string;
    failedAt: string;
    errorType: string;
    errorFingerprint: string;
  }>;
  discardEnabled: boolean;
  confirmation: string;
};

export type BackgroundDeadLetterDiscardResult = {
  discarded: true;
  alreadyResolved: boolean;
  resolutionId: string;
  category: BackgroundDeadLetterDiscardCategory;
  resolvedEnvelopeCount: number;
  removedDeadLetterCount: number;
  removedSourceCount: number;
  completedAt: string;
};

export type RoleRef = { id: string; key: string; name: string };

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  roles: RoleRef[];
};

export type AdminUserDetail = AdminUser & {
  permissions: string[];
};

export type AdminRole = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  protected: boolean;
  usersCount: number;
  permissionsCount: number;
};

export type AdminRoleDetail = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  protected: boolean;
  permissionIds: string[];
  permissionKeys: string[];
};

export type PermissionDef = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  module: string;
};

export type AlertSeverity = "INFO" | "WARNING" | "CRITICAL";
export type AlertStatus = "OPEN" | "ACKNOWLEDGED" | "RESOLVED" | "DISMISSED";
export type AlertModule =
  | "KITCHEN"
  | "BAR"
  | "TABLES"
  | "BILLS"
  | "CASH"
  | "INVENTORY"
  | "RESERVATIONS"
  | "WAITLIST"
  | "SYSTEM";

export type OperationalAlertTarget = {
  section:
    | "floor"
    | "kitchen"
    | "bar"
    | "billing"
    | "cash"
    | "inventory"
    | "reservations"
    | "alerts";
  entity: string | null;
  entityId: string | null;
  label: string;
  date?: string;
};

export type OperationalAlert = {
  id: string;
  severity: AlertSeverity;
  status: AlertStatus;
  type: string;
  title: string;
  message: string;
  entity: string | null;
  entityId: string | null;
  metadata: Record<string, unknown> | null;
  module: AlertModule;
  target: OperationalAlertTarget;
  createdAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  // Torre de controle: responsável, adiamento, nota, motivo/auto da resolução.
  assignedTo: string | null;
  assignedAt: string | null;
  snoozedUntil: string | null;
  snoozedBy: string | null;
  note: string | null;
  resolvedReason: string | null;
  autoResolved: boolean;
};

export type OperationalAlertContext = {
  alert: OperationalAlert;
  conditionActive: boolean;
  target: OperationalAlertTarget;
  message: string;
  details: Record<string, unknown>;
};

export type OperationalAlertResolution = OperationalAlertContext & {
  resolved: boolean;
};

export type AlertSummary = {
  totalOpen: number;
  totalCritical: number;
  totalWarning: number;
  byModule: Record<AlertModule, number>;
  bySeverity: Record<AlertSeverity, number>;
};

export type ReportRange = { from?: string; to?: string };
export type ReportPeriod = { from: string; to: string };

export type ImpactQualityGrade =
  "EXCELLENT" | "GOOD" | "LIMITED" | "INSUFFICIENT";

export type ImpactMetric = {
  key:
    | "production_delay_rate"
    | "table_turnover_minutes"
    | "stockout_now"
    | "cancellation_rate"
    | "cash_divergence_rate"
    | "delivery_delay_rate"
    | "ai_acceptance_rate"
    | "sinapse_estimated_value";
  label: string;
  definition: string;
  value: number | null;
  unit: "percent" | "minutes" | "ingredients" | "cents";
  lowerIsBetter: boolean;
  numerator: number | null;
  denominator: number | null;
  sampleSize: number;
  coverage: number;
  quality: {
    grade: ImpactQualityGrade;
    score: number;
    issues: string[];
  };
  formulaVersion: string;
  attributionMethod: string;
  baseline: { value: number; from: string; to: string } | null;
  comparison: {
    absoluteDelta: number;
    relativeDeltaPercent: number | null;
    direction: "IMPROVED" | "WORSENED" | "STABLE";
  } | null;
  evidence: Record<string, number | string | null>;
  breakdown: Array<{
    key: string;
    label: string;
    value: number;
    sampleSize?: number;
  }>;
};

export type ImpactCockpit = {
  generatedAt: string;
  tenantId: string;
  branchId: string;
  timezone: string;
  window: ReportPeriod & {
    days: number;
    startAt: string;
    endExclusiveAt: string;
  };
  baselineWindow: ReportPeriod & {
    days: number;
    startAt: string;
    endExclusiveAt: string;
  };
  dataCoverage: {
    currentEndExclusiveAt: string;
    baselineEndExclusiveAt: string;
    isCurrentPartial: boolean;
    comparisonBasis: "MATCHED_ELAPSED_TIME";
  };
  semantics: {
    impactLabel: "ESTIMATE_AND_OBSERVATIONAL_ASSOCIATION";
    causalClaim: false;
    note: string;
  };
  summary: {
    improved: number;
    worsened: number;
    stable: number;
    insufficient: number;
    averageQualityScore: number;
  };
  metrics: ImpactMetric[];
};

export type IntegrationMode = "SHADOW_READ_ONLY" | "READ_ONLY";
export type IntegrationConnectionStatus =
  "DRAFT" | "ACTIVE" | "DEGRADED" | "PAUSED" | "DISCONNECTED";
export type IntegrationSyncStatus =
  "PENDING" | "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED" | "CANCELLED";

export type IntegrationProvider = {
  provider: string;
  contractVersion: number;
  supportedVersions: number[];
  streams: string[];
  baselineStreams: string[];
  mode: IntegrationMode;
};

export type IntegrationConnection = {
  publicId: string;
  provider: string;
  adapterVersion: number;
  executionRevision: number;
  reconciliationRevision: number;
  displayName: string;
  mode: IntegrationMode;
  status: IntegrationConnectionStatus;
  externalAccountRef: string | null;
  lastHealthAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastErrorCode: string | null;
  createdAt: string;
  updatedAt: string;
};

export type IntegrationSyncRun = {
  id: string;
  stream: string;
  trigger: string;
  adapterVersion: number;
  executionRevision: number;
  replayFromStart: boolean;
  pagesProcessed: number;
  sourceExhausted: boolean;
  tombstoned: number;
  discarded: number;
  availableAt: string;
  status: IntegrationSyncStatus;
  cursorBefore: string | null;
  cursorAfter: string | null;
  watermarkAfter: string | null;
  received: number;
  persisted: number;
  deduplicated: number;
  rejected: number;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type IntegrationReconciliationIssue = {
  id: string;
  issueKey: string;
  issueType: string;
  severity: string;
  entityType: string | null;
  externalId: string | null;
  localEntityType: string | null;
  localEntityId: string | null;
  status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED" | "IGNORED";
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
};

export type IntegrationMappingTarget = {
  id: string;
  localEntityType: string;
  label: string;
  description: string;
};

export type IntegrationMappingSuggestion = {
  id: string;
  issueId: string;
  entityType: string;
  externalId: string;
  localEntityType: "Product" | "Order";
  localEntityId: string;
  label: string;
  strategy: "EXACT_SKU" | "EXACT_ORDER_CODE";
  confidence: number;
  sourceChecksum: string;
};

export type IntegrationDataHealth = {
  publicId: string;
  provider: string;
  adapterVersion: number;
  displayName: string;
  status: IntegrationConnectionStatus;
  records: number;
  openIssues: number;
  lastSuccessfulSyncAt: string | null;
  lastErrorCode: string | null;
  lastRun: Pick<
    IntegrationSyncRun,
    | "id"
    | "stream"
    | "status"
    | "received"
    | "persisted"
    | "rejected"
    | "errorCode"
    | "startedAt"
    | "finishedAt"
  > | null;
  reconciliation:
    | {
        status: "PASSED" | "BLOCKED" | "STALE";
        assessmentId: string;
        evaluatedAt: string;
        totalExternalIdentities: number;
        reconciled: number;
        missing: number;
        drifted: number;
        coverage: number;
        fiscalTotal: number;
        fiscalReconciled: number;
        fiscalCoverage: number;
        sampleSufficient: boolean;
        baselineRunId: string | null;
        baselineComplete: boolean;
        fiscalSampleSufficient: boolean;
        gatePassed: boolean;
      }
    | {
        status: "NOT_EVALUATED";
        assessmentId: null;
        evaluatedAt: null;
        gatePassed: false;
      };
};

export type PlatformIntegrationDataHealth = {
  tenantId: string;
  branches: Array<{
    branchId: string;
    connections: IntegrationDataHealth[];
  }>;
  totals: {
    branches: number;
    connections: number;
    openIssues: number;
  };
};

export type IntegrationConnectionCreated = Pick<
  IntegrationConnection,
  | "publicId"
  | "provider"
  | "adapterVersion"
  | "displayName"
  | "mode"
  | "status"
  | "createdAt"
> & { adapterMode: IntegrationMode };
// The server also returns the immutable adapter contract selected at creation.
export type IntegrationConnectionProvisioned = IntegrationConnectionCreated & {
  adapterContractVersion: number;
};

export type IntegrationConnectionUpdated = Omit<
  IntegrationConnection,
  "createdAt"
>;

export type IntegrationHealthResult = {
  ok: boolean;
  code: string;
  details?: Record<string, unknown>;
};

export type IntegrationReconciliationResult = {
  assessmentId: string;
  evaluatedAt: string;
  totalExternalIdentities: number;
  reconciled: number;
  mapped: number;
  missing: number;
  drifted: number;
  coverage: number;
  targetCoverage: number;
  sampleSufficient: boolean;
  baselineRunId: string | null;
  baselineComplete: boolean;
  baselineManifest: Array<{
    stream: string;
    runId: string | null;
    finishedAt: string | null;
  }>;
  fiscalTotal: number;
  fiscalReconciled: number;
  fiscalCoverage: number;
  fiscalSampleSufficient: boolean;
  fiscalGatePassed: boolean;
  gatePassed: boolean;
  adapterVersion: number;
  executionRevision: number;
  sourceFingerprint: string;
};

export type PartnerApplicationSummary = {
  id: string;
  tenantId: string;
  branchId: string | null;
  name: string;
  description: string | null;
  status: "ACTIVE" | "SUSPENDED" | "REVOKED";
  createdAt: string;
  updatedAt: string;
  credentials: Array<{
    id: string;
    name: string;
    prefix: string;
    scopes: PartnerScope[];
    expiresAt: string | null;
    lastUsedAt: string | null;
    revokedAt: string | null;
    createdAt: string;
  }>;
};

export type PartnerScope =
  "branches:read" | "products:read" | "orders:read" | "payments:read";

export type PartnerCredentialOneTimeSecret = {
  id: string;
  name: string;
  prefix: string;
  scopes: PartnerScope[];
  expiresAt?: string | null;
  createdAt?: string;
  key: string;
  displayedOnce: true;
};

export type WebhookEndpointStatus = "ACTIVE" | "PAUSED" | "DISABLED";
export type WebhookDeliveryStatus =
  "PENDING" | "PROCESSING" | "DELIVERED" | "FAILED" | "DEAD_LETTER";

export type WebhookEndpoint = {
  id: string;
  applicationId: string;
  branchId: string | null;
  url: string;
  description: string | null;
  status: WebhookEndpointStatus;
  signingKeyId: string;
  consecutiveFailures: number;
  disabledAt: string | null;
  createdAt: string;
  updatedAt: string;
  subscriptions: Array<{
    id: string;
    eventType: string;
    eventVersion: number;
    isActive: boolean;
  }>;
  _count: { deliveries: number };
};

export type WebhookDelivery = {
  id: string;
  branchId: string | null;
  eventId: string;
  eventType: string;
  eventVersion: number;
  status: WebhookDeliveryStatus;
  attempts: number;
  availableAt: string;
  responseStatus: number | null;
  lastErrorCode: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type WebhookOneTimeSecret = {
  id: string;
  signingKeyId: string;
  secret: string;
  displayedOnce: true;
  previousSigningKeyId?: string;
  previousKeyValidUntil?: string;
};

export type CommercialEntitlement = {
  capability: string;
  enabled: boolean;
  limit: number | null;
  config: unknown;
  source?: "PLAN" | "OVERRIDE" | "NONE";
  subscriptionId?: string | null;
  planCode?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
};

export type CommercialSubscription = {
  subscription: {
    id: string;
    status: "TRIAL" | "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELLED";
    planCode: string;
    periodStart: string;
    periodEnd: string;
    trialEndsAt: string | null;
    graceEndsAt: string | null;
  } | null;
  entitlements: CommercialEntitlement[];
  overrides: Array<{
    id: string;
    capability: string;
    enabled: boolean | null;
    limit: number | null;
    config: unknown;
    reason: string;
    expiresAt: string | null;
    createdAt: string;
  }>;
};

export type CommercialPlan = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  versions: Array<{
    id: string;
    planId: string;
    version: number;
    currency: string;
    monthlyPriceCents: number;
    effectiveAt: string;
    retiredAt: string | null;
    createdAt: string;
    entitlements: Array<{
      id: string;
      planVersionId: string;
      capability: string;
      enabled: boolean;
      limit: number | null;
      config: unknown;
    }>;
  }>;
};

export type CommercialUsage = {
  periodStart: string;
  periodEnd: string;
  metrics: Array<{
    metric: string;
    consumed: number;
    activeReserved: number;
  }>;
};

export type OnboardingStepStatus =
  "PENDING" | "IN_PROGRESS" | "COMPLETED" | "BLOCKED" | "SKIPPED";
export type OnboardingRun = {
  id: string;
  tenantId: string;
  branchId: string | null;
  status:
    | "NOT_STARTED"
    | "IN_PROGRESS"
    | "BLOCKED"
    | "READY"
    | "COMPLETED"
    | "CANCELLED";
  ownerId: string | null;
  startedAt: string | null;
  targetAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  steps: Array<{
    id: string;
    key: string;
    label: string;
    status: OnboardingStepStatus;
    required: boolean;
    sortOrder: number;
    evidence: unknown;
    blockedReason: string | null;
    completedAt: string | null;
    completedBy: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
};

export type ReportOverview = {
  period: ReportPeriod;
  sales: {
    grossSalesCents: number;
    netSalesCents: number;
    serviceFeeCents: number;
    discountCents: number;
    billsClosed: number;
    itemsSold: number;
    averageTicketCents: number;
  };
  payments: {
    cashCents: number;
    creditMachineCents: number;
    debitMachineCents: number;
    pixExternalCents: number;
    voucherCents: number;
    pendingCents: number;
    totalCents: number;
  };
  operations: {
    sessionsCount: number;
    averageSessionMinutes: number;
    ticketsDelivered: number;
    tablesServed: number;
    reservationsCount: number;
    noShowCount: number;
  };
  inventory: {
    cmvCents: number;
    cmvPercent: number;
    marginCents: number;
    wasteCostCents: number;
    purchasesCents: number;
    lowStockCount: number;
  };
  indicators?: {
    paymentCoveragePercent: number;
    grossMarginPercent: number;
    serviceFeePercent: number;
    averageItemsPerBill: number;
    receiptsVsClosedBillsDeltaCents: number;
    noShowRate: number;
  };
  diagnostics?: {
    status: "OK" | "ATTENTION" | "CRITICAL";
    title: string;
    message: string;
    items: Array<{
      key: string;
      severity: "LOW" | "MEDIUM" | "HIGH";
      title: string;
      message: string;
      reason: string;
      action: string;
      source: string;
    }>;
  };
};

export type ReconciliationCheck = {
  key: string;
  label: string;
  ok: boolean;
  leftLabel?: string;
  leftCents?: number;
  rightLabel?: string;
  rightCents?: number;
  deltaCents?: number;
  note?: string;
  driftCents?: number;
};

export type ConsistencySeverity =
  "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type ConsistencyCheck = {
  key: string;
  label: string;
  severity: ConsistencySeverity;
  count: number;
  message: string;
  action?: string;
};

export type ConsistencyReport = {
  status: "OK" | "WARNING" | "CRITICAL";
  checkedAt: string;
  totals: { checks: number; ok: number; issues: number };
  checks: ConsistencyCheck[];
};

export type ReconciliationReport = {
  period: ReportPeriod;
  allOk: boolean;
  checks: ReconciliationCheck[];
  summary: {
    sales: { closedBills: number; totalCents: number; paidCents: number };
    payments: { totalCents: number; inCashCents: number; outCashCents: number };
    cost: { cmvCents: number; wasteCents: number; purchasesCents: number };
    cash: { closedRegisters: number; driftCount: number; driftCents: number };
  };
};

export type PaymentsReport = {
  period: ReportPeriod;
  totalCents: number;
  reconciliation: {
    receivedCents: number;
    inCashRegisterCents: number;
    outsideCashCents: number;
    reviewedOutsideCents: number;
    pendingOutsideCents: number;
  };
  methods: Array<{
    method: string;
    count: number;
    amountCents: number;
    percent: number;
  }>;
};

export type ProductsReport = {
  period: ReportPeriod;
  products: Array<{
    productId: string;
    name: string;
    category: string;
    quantitySold: number;
    revenueCents: number;
    costCents: number;
    marginCents: number;
    marginPercent: number;
  }>;
};

export type CategoriesReport = {
  period: ReportPeriod;
  categories: Array<{
    category: string;
    quantitySold: number;
    revenueCents: number;
    marginCents: number;
    percent: number;
  }>;
};

export type CashReport = {
  period: ReportPeriod;
  registers: Array<{
    id: string;
    openedByUser: string | null;
    closedByUser: string | null;
    openedAt: string;
    closedAt: string | null;
    openingAmountCents: number;
    expectedCashCents: number;
    countedCashCents: number;
    differenceCents: number;
    withdrawalsCents: number;
    manualInCents: number;
    manualOutCents: number;
  }>;
  summary: {
    closedCount: number;
    positiveDifferenceCents: number;
    negativeDifferenceCents: number;
    withdrawalsCents: number;
    manualInCents: number;
    manualOutCents: number;
  };
};

export type TablesReport = {
  period: ReportPeriod;
  tables: Array<{
    tableId: string;
    label: string;
    sessions: number;
    revenueCents: number;
    averageTicketCents: number;
    averageMinutes: number;
  }>;
};

export type ProductionReport = {
  period: ReportPeriod;
  summary: {
    ticketsCreated: number;
    ticketsDelivered: number;
    avgPrepMinutes: number;
    avgToReadyMinutes: number;
    avgToDeliverMinutes: number;
  };
  stations: Array<{ station: string; tickets: number; avgMinutes: number }>;
};

export type InventoryReport = {
  period: ReportPeriod;
  cmvCents: number;
  wasteCostCents: number;
  purchasesCents: number;
  consumption: Array<{
    name: string;
    unit: string;
    quantity: number;
    costCents: number;
  }>;
  waste: Array<{
    name: string;
    unit: string;
    quantity: number;
    costCents: number;
  }>;
  purchases: Array<{
    name: string;
    unit: string;
    quantity: number;
    costCents: number;
  }>;
};

export type CustomersReport = {
  period: ReportPeriod;
  customers: Array<{
    customerId: string;
    name: string;
    visits: number;
    totalSpentCents: number;
    averageTicketCents: number;
    lastVisitAt: string | null;
  }>;
};

export type ReservationsReport = {
  period: ReportPeriod;
  total: number;
  confirmed: number;
  seated: number;
  cancelled: number;
  noShow: number;
  noShowRate: number;
  conversionRate: number;
};

/** O que esta em aberto NESTE instante — independe do periodo escolhido. */
export type LiveOperationSnapshot = {
  at: string;
  openSessions: number;
  openBills: number;
  ticketsInProduction: number;
  deliveriesInFlight: number;
  cashRegisterOpen: boolean;
  cashRegisterOpenedAt: string | null;
  unresolvedPaymentsCount: number;
  unresolvedPaymentsCents: number;
};

/** Todas as secoes lidas juntas — ver `ReportsService.full`. */
export type FullReport = {
  generatedAt: string;
  period: ReportPeriod;
  branch: { name: string | null; addressLabel: string | null };
  now: LiveOperationSnapshot;
  overview: ReportOverview;
  payments: PaymentsReport;
  products: ProductsReport;
  categories: CategoriesReport;
  cash: CashReport;
  tables: TablesReport;
  production: ProductionReport;
  inventory: InventoryReport;
  customers: CustomersReport;
  reservations: ReservationsReport;
  reconciliation: ReconciliationReport;
};

export type OperationalFlags = {
  allowCourtesy: boolean;
  requireCourtesyReason: boolean;
  allowDiscounts: boolean;
  requireDiscountReason: boolean;
  allowPartialPayments: boolean;
  allowOverpayment: boolean;
  requireOpenCashRegisterForPayments: boolean;
  blockBillRequestWithPendingProduction: boolean;
  allowNewOrdersAfterBillRequested: boolean;
  allowNegativeStock: boolean;
};

export type BranchSettings = {
  id: string;
  branchId: string;
  timezone: string;
  currency: string;
  locale: string;
  serviceFeePercent: number;
  allowDiscounts: boolean;
  defaultDiscountLimitPercent: number;
  requireDiscountReason: boolean;
  allowCourtesy: boolean;
  requireCourtesyReason: boolean;
  allowPartialPayments: boolean;
  allowOverpayment: boolean;
  requireOpenCashRegisterForPayments: boolean;
  blockCashCloseWithPendingBills: boolean;
  requireCloseNoteOnCashDifference: boolean;
  allowCashRegisterReopen: boolean;
  allowNegativeStock: boolean;
  blockSaleWithoutStock: boolean;
  autoMarkProductUnavailableWithoutStock: boolean;
  lowStockAlertEnabled: boolean;
  stockConsumptionTiming: string;
  blockBillRequestWithPendingProduction: boolean;
  allowNewOrdersAfterBillRequested: boolean;
  allowCancelSentOrderBeforePreparation: boolean;
  requireCancelReason: boolean;
  defaultReservationDurationMinutes: number;
  reservationArrivalToleranceMinutes: number;
  reservationNoShowAfterMinutes: number;
  allowReservationWithoutCustomer: boolean;
  allowReservationWithoutTable: boolean;
  blockReservationConflict: boolean;
  lateOrderThresholdMinutes: number;
  criticalOrderThresholdMinutes: number;
  allowDirectReadyFromOpen: boolean;
  showDeliveredTicketsInKds: boolean;
  dirtyTableAlertMinutes: number;
  occupiedTableAlertMinutes: number;
  waitingPaymentAlertMinutes: number;
  autoSetTableDirtyAfterSessionClose: boolean;
  requireCleanBeforeNewSession: boolean;
  printKitchenTickets: boolean;
  printBarTickets: boolean;
  printCustomerBill: boolean;
  autoPrintKitchenOnOrderSent: boolean;
  autoPrintBarOnOrderSent: boolean;
  showTableTimers: boolean;
  showReservationBadgesOnMap: boolean;
  showCustomerNameOnOccupiedTable: boolean;
  floorMapGridSize: number;
  floorMapSnapToGrid: boolean;
  enableOperationalAlerts: boolean;
  enableSoundAlerts: boolean;
  enableBrowserNotifications: boolean;
  sessionTimeoutMinutes: number;
  requireStrongPassword: boolean;
  /** Personalização: cor de ação do sistema (hex #rrggbb). null = coral padrão. */
  accentColor: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Tenant = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
  branches?: Branch[];
};

export type Branch = {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  createdAt: string;
  updatedAt: string;
};

export type Role = {
  id: string;
  tenantId: string;
  name: string;
  key: string;
  description: string | null;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Permission = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  module: string;
  createdAt: string;
  updatedAt: string;
};

export type User = {
  id: string;
  tenantId: string;
  branchId: string | null;
  name: string;
  email: string;
  status: UserStatus;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  roles?: Array<{
    role: Role;
  }>;
};

export type Category = {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: {
    products: number;
  };
};

export type KitchenStation = {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  type: KitchenStationType;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type FloorArea = {
  id: string;
  tenantId?: string;
  branchId?: string;
  floorMapId?: string | null;
  name: string;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
};

export type FloorObject = {
  id: string;
  tenantId?: string;
  branchId?: string;
  floorMapId: string;
  tableId?: string | null;
  type?: string;
  label?: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  locked?: boolean;
  metadata: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
  table?: {
    id: string;
    code: string;
    name: string | null;
    capacity: number;
    status: TableStatus;
    currentSessionId: string | null;
  } | null;
};

export type FloorMap = {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  version: number;
  isActive: boolean;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  areas?: FloorArea[];
  objects?: FloorObject[];
};

export type FloorMapLayoutObjectInput = {
  tableId?: string | null;
  type: string;
  label?: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
  locked?: boolean;
  metadata?: Record<string, unknown> | null;
};

export type SaveFloorMapLayoutInput = {
  expectedVersion: number;
  objects: FloorMapLayoutObjectInput[];
  data?: Record<string, unknown>;
};

export type UpdateFloorMapInput = {
  name?: string;
  isActive?: boolean;
};

export type RestaurantTable = {
  id: string;
  tenantId: string;
  branchId: string;
  floorAreaId: string | null;
  code: string;
  name: string | null;
  capacity: number;
  minCapacity: number | null;
  status: TableStatus;
  currentSessionId: string | null;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
  floorArea?: FloorArea | null;
  floorObjects?: FloorObject[];
  sessions?: Array<{
    id: string;
    partySize: number | null;
    waiterId: string | null;
    openedAt: string;
    status: TableSessionStatus;
    customer?: { id: string; name: string } | null;
    bill?: Pick<Bill, "id" | "status" | "totalCents" | "paidCents"> | null;
    orders?: Array<{
      id: string;
      status: OrderStatus;
      createdAt: string;
      items?: Array<{
        id: string;
        quantity: number;
        status: OrderItemStatus;
      }>;
      kitchenTickets?: Array<{
        id: string;
        status: KitchenTicketStatus;
        kitchenStation?: Pick<KitchenStation, "type"> | null;
      }>;
    }>;
  }>;
};

export type TableStatusHistory = {
  id: string;
  tenantId: string;
  branchId: string;
  tableId: string;
  fromStatus: TableStatus | null;
  toStatus: TableStatus;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
};

export type Product = {
  id: string;
  tenantId: string;
  branchId: string;
  categoryId: string | null;
  kitchenStationId: string | null;
  type: ProductType;
  sku: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  costCents: number;
  preparationTimeMinutes: number | null;
  isActive: boolean;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
  category?: Category | null;
  kitchenStation?: KitchenStation | null;
  modifierGroups?: ProductModifierGroup[];
};

export type Modifier = {
  id: string;
  tenantId: string;
  branchId: string;
  modifierGroupId: string;
  name: string;
  description: string | null;
  priceCents: number;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type ModifierGroup = {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  description: string | null;
  minSelected: number;
  maxSelected: number;
  isRequired: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  modifiers: Modifier[];
  products?: ProductModifierGroup[];
  _count?: {
    modifiers: number;
    products: number;
  };
};

export type ProductModifierGroup = {
  id: string;
  productId: string;
  modifierGroupId: string;
  sortOrder: number;
  createdAt: string;
  modifierGroup: ModifierGroup;
  product?: Pick<Product, "id" | "name" | "isActive" | "isAvailable">;
};

export type ModifierGroupInput = {
  name: string;
  description?: string | null;
  minSelected: number;
  maxSelected: number;
  isRequired?: boolean;
  isActive?: boolean;
  sortOrder?: number;
};

export type ModifierInput = {
  name: string;
  description?: string | null;
  priceCents?: number;
  isActive?: boolean;
  sortOrder?: number;
};

export type CategoriesQuery = QueryParams & {
  search?: string;
  isActive?: boolean;
};

export type ProductsQuery = QueryParams & {
  categoryId?: string;
  kitchenStationId?: string;
  isActive?: boolean;
  isAvailable?: boolean;
  search?: string;
  type?: ProductType;
};

export type ProductInput = {
  categoryId?: string | null;
  kitchenStationId?: string | null;
  type?: ProductType;
  sku?: string | null;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  priceCents: number;
  costCents?: number;
  preparationTimeMinutes?: number | null;
  isActive?: boolean;
  isAvailable?: boolean;
};

export type TableSessionEvent = {
  id: string;
  tenantId: string;
  branchId: string;
  tableSessionId: string;
  type: string;
  message: string;
  metadata: Record<string, unknown> | null;
  createdBy: string | null;
  createdAt: string;
};

export type TableSession = {
  id: string;
  tenantId: string;
  branchId: string;
  tableId: string;
  customerId?: string | null;
  status: TableSessionStatus;
  partySize: number | null;
  openedBy: string;
  closedBy: string | null;
  waiterId?: string | null;
  waiterName?: string | null;
  openedAt: string;
  closedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
  table?: RestaurantTable;
  customer?: Customer | null;
  bill?: Bill | null;
  orders?: Order[];
  events?: TableSessionEvent[];
};

export type OrderItem = {
  id: string;
  tenantId?: string;
  branchId?: string;
  orderId: string;
  productId: string;
  quantity: number;
  unitPriceCents: number;
  totalCents?: number;
  status: OrderItemStatus;
  notes: string | null;
  sentAt?: string | null;
  startedAt?: string | null;
  readyAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  createdAt?: string;
  updatedAt?: string;
  product?: Product;
  modifiers?: Array<{
    id: string;
    modifierId?: string;
    groupNameSnapshot: string;
    nameSnapshot: string;
    priceCents: number;
    quantity: number;
  }>;
  kitchenTicketItems?: KitchenTicketItem[];
};

export type Order = {
  id: string;
  tenantId: string;
  branchId: string;
  tableSessionId: string | null;
  channel: OrderChannel;
  code?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  subtotalCents?: number;
  totalCents?: number;
  fulfillmentNote?: string | null;
  status: OrderStatus;
  createdBy?: string;
  sentAt: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  createdAt: string;
  updatedAt?: string;
  session?: TableSession | null;
  delivery?: DeliveryOrderSummary | null;
  bill?: Bill | null;
  items?: OrderItem[];
  kitchenTickets?: KitchenTicket[];
};

export type DeliveryOrderSummary = {
  id: string;
  code: string;
  addressLine: string;
  status: "PENDING" | "ASSIGNED" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
  deliveryFeeCents: number | null;
  courierId: string | null;
};

export type OrdersPage = {
  data: Order[];
  total: number;
  page: number;
  limit: number;
};

export type OrdersQuery = {
  status?: OrderStatus;
  tableId?: string;
  tableSessionId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  sort?: "recent" | "oldest" | "late" | "table" | "status";
  lateOnly?: boolean;
};

export type BillItem = {
  id: string;
  tenantId: string;
  branchId: string;
  billId: string;
  orderItemId?: string | null;
  nameSnapshot: string;
  description?: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  createdAt: string;
  orderItem?:
    | (OrderItem & {
        order?: {
          id: string;
        };
      })
    | null;
};

export type ExternalPaymentRecord = {
  id: string;
  tenantId: string;
  branchId: string;
  billId: string;
  billSplitId?: string | null;
  cashRegisterId?: string | null;
  method: PaymentMethod;
  amountCents: number;
  tenderedCents?: number | null;
  changeCents?: number;
  note: string | null;
  createdBy: string;
  createdAt: string;
  reversals?: PaymentReversal[];
};

export type PaymentReversal = {
  id: string;
  tenantId: string;
  branchId: string;
  billId: string;
  paymentId: string;
  kind: "VOID" | "REFUND";
  amountCents: number;
  reason: string;
  providerReference?: string | null;
  createdBy: string;
  createdAt: string;
};

export type BillSplit = {
  id: string;
  tenantId: string;
  branchId: string;
  billId: string;
  mode: "EQUAL" | "BY_SEAT" | "BY_ITEM";
  name?: string | null;
  totalCents: number;
  isPaid: boolean;
  items?: Array<{
    id: string;
    billItemId: string;
    quantity: number;
    totalCents: number;
  }>;
  payments?: Array<{
    id: string;
    amountCents: number;
    reversals?: Array<{ amountCents: number }>;
  }>;
};

export type Bill = {
  id: string;
  tenantId: string;
  branchId: string;
  tableSessionId: string | null;
  orderId: string | null;
  channel: OrderChannel;
  status: BillStatus;
  subtotalCents: number;
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
  paidCents: number;
  closedBy?: string | null;
  closedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  items?: BillItem[];
  payments?: ExternalPaymentRecord[];
  splits?: BillSplit[];
  session?: TableSession | null;
  order?: Order | null;
};

export type BillsQuery = {
  status?: BillStatus;
  tableId?: string;
  tableSessionId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  sort?:
    | "recent"
    | "oldest"
    | "highest"
    | "lowest"
    | "remaining"
    | "table"
    | "status";
};

export type PaginatedBills = {
  data: Bill[];
  total: number;
  page: number;
  limit: number;
};

export type KitchenTicketItem = {
  id: string;
  kitchenTicketId: string;
  orderItemId: string;
  status?: OrderItemStatus;
  orderItem?: OrderItem;
};

export type KitchenTicket = {
  id: string;
  tenantId: string;
  branchId: string;
  orderId: string;
  kitchenStationId: string;
  status: KitchenTicketStatus;
  priority: number;
  startedAt?: string | null;
  readyAt?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  kitchenStation?: KitchenStation;
  order?: Order;
  items?: KitchenTicketItem[];
};

export type ProductionTicketQuery = {
  status?: KitchenTicketStatus;
  stationId?: string;
  tableId?: string;
  orderId?: string;
  includeFinished?: boolean;
};

// Ranking de cozinha servido do spine (projecao item-level). Cada item traz os
// fatores que explicam sua posicao na fila — deterministico e auditavel.
export type RankedKitchenFactor = {
  factor: "wait" | "overdue" | "quantity" | "breach";
  points: number;
  detail: string;
};

export type RankedKitchenItem = {
  orderItemId: string;
  orderId: string;
  productName: string | null;
  score: number;
  waitedMinutes: number;
  targetMinutes: number;
  overdueMinutes: number;
  factors: RankedKitchenFactor[];
};

// Carga/risco operacional (Fase 3), metrica de pior caso (p95/p99).
export type OperationalRiskLevel =
  "NORMAL" | "ATTENTION" | "OVERLOAD" | "CRITICAL";

export type OperationalLoadSnapshot = {
  riskLevel: OperationalRiskLevel;
  pendingItems: number;
  lateItems: number;
  breachedDeadlines: number;
  prepP50: number | null;
  prepP90: number | null;
  prepP95: number | null;
  prepP99: number | null;
  sampleSize: number;
};

// Brain View (Fase 8): estado do cerebro operacional derivado do spine.
export type BrainStage = { id: string; label: string; count: number };
export type BrainEdge = { from: string; to: string; intensity: number };
export type BrainState = {
  capturedAt: string;
  riskLevel: OperationalRiskLevel;
  pulse: number;
  stages: BrainStage[];
  flow: BrainEdge[];
};

// Fase 8-A: perfil operacional aprendido do historico da filial.
export type BrainBucketStat = { medianMin: number; sample: number };
export type BrainOperatingProfile = {
  version: number;
  computedAt: string;
  windowDays: number;
  sessionsSampled: number;
  stayByBucket: Record<string, BrainBucketStat>;
  stayOverallMin: number | null;
  cleaningMedianMin: number | null;
  paymentMedianMin: number | null;
  prepByStation: Record<string, BrainBucketStat>;
  ticketByDaypart: Record<string, { avgCents: number; sample: number }>;
  occupancyCurve: Record<string, { avgActive: number; sample: number }>;
};

// Fase 8-A: previsao de ocupacao (janelas de 30min, 120min de horizonte).
export type BrainForecastWindow = {
  atMin: number;
  expectedActive: number;
  expectedFree: number;
  departures: number;
  reservations: number;
  walkins: number;
};
// Degrau 1: mira medida do forecast (backtest contra a ocupacao realizada).
export type BrainForecastAccuracy = {
  version: number;
  computedAt: string;
  samples: number;
  forecasts: number;
  maeMesas: number | null;
  bias: number | null;
  directionalRate: number | null;
  byHorizon: Record<string, { mae: number; samples: number }>;
};

export type BrainOccupancyForecast = {
  generatedAt: string;
  totalTables: number;
  activeNow: number;
  windows: BrainForecastWindow[];
  fillsInMin: number | null;
  freeingBeforeFill: number;
  staleSessions?: number;
  confidence: number;
  accuracy?: BrainForecastAccuracy | null;
};

// CoreAI (Fase 6/7): assistente operacional + feedback.
export type AiVerdict = "ACCEPTED" | "REJECTED" | "IGNORED";
export type AiSeverity = "info" | "warning" | "critical";
export type AiStatement = {
  text: string;
  evidenceRefs: string[];
  severity?: AiSeverity;
};
export type AssistantBriefing = {
  decisionId: string;
  riskLevel: OperationalRiskLevel;
  generatedAt: string;
  source: "llm" | "deterministic";
  evidenceCount: number;
  recommendations: AiStatement[];
  refused: Array<{ statement: AiStatement; reason: string }>;
  refusedAll: boolean;
};
// Fase 8-B: desfecho OBSERVADO das recomendacoes no mundo real.
export type AssistantResolution = {
  observed: number;
  resolved: number;
  rate: number | null;
  avgMinutes: number | null;
  byKind: Record<
    string,
    { observed: number; resolved: number; rate: number | null }
  >;
};

export type AssistantEval = {
  total: number;
  accepted: number;
  rejected: number;
  ignored: number;
  acceptanceRate: number | null;
  resolution: AssistantResolution;
};

// SINAPSE: status vivo dos agentes reais da inteligencia.
export type AgentState = "alert" | "working" | "idle";
export type AgentStatus = {
  key: string;
  name: string;
  role: string;
  tone: string;
  state: AgentState;
  metric: string;
  detail: string;
};

// SINAPSE: o Conselho — a deliberacao multi-agente ao vivo.
export type CouncilAct =
  | "observa"
  | "contextualiza"
  | "antecipa"
  | "propoe"
  | "questiona"
  | "protege"
  | "decide";
export type DeliberationStep = {
  agentKey: string;
  agentName: string;
  tone: string;
  act: CouncilAct;
  text: string;
  refs: string[];
  addressed?: string;
};
export type Deliberation = {
  generatedAt: string;
  question: string;
  steps: DeliberationStep[];
  conclusion: string;
  decisionId: string | null;
};

// Degrau 4: engenharia de cardapio (matriz margem × popularidade).
export type MenuClass = "star" | "plowhorse" | "puzzle" | "dog" | "unknown";
export type MenuItemScore = {
  productId: string;
  name: string;
  categoryId: string | null;
  priceCents: number;
  costCents: number;
  unitsSold: number;
  marginCents: number;
  marginPct: number | null;
  hasCost: boolean;
  popularityShare: number;
  highPop: boolean;
  highMargin: boolean;
  classification: MenuClass;
  revenueCents: number;
  marginTotalCents: number;
};
export type MenuMatrix = {
  version: number;
  computedAt: string;
  windowDays: number;
  itemsSampled: number;
  totalUnits: number;
  withCost: number;
  avgMarginCents: number;
  popularityThreshold: number;
  items: MenuItemScore[];
  byClass: Record<MenuClass, number>;
};

// Degrau 4: demanda + estoque (risco de ruptura + sugestao de compra).
export type StockRiskLevel = "ok" | "watch" | "rupture";
export type IngredientRisk = {
  ingredientId: string;
  name: string;
  unit: string;
  currentStock: number;
  minimumStock: number;
  averageCostCents: number;
  dailyRate: number;
  daysOfStock: number | null;
  belowMinimum: boolean;
  risk: StockRiskLevel;
  suggestQty: number;
  suggestCostCents: number;
};
export type StockForecast = {
  version: number;
  computedAt: string;
  windowDays: number;
  ingredientsSampled: number;
  atRisk: number;
  ruptureDays: number;
  targetDays: number;
  items: IngredientRisk[];
};

// Degrau 5: resumo do dia (narrativa gerencial + custo da propria IA).
export type DailySummary = {
  version: number;
  date: string;
  computedAt: string;
  revenue: {
    cents: number;
    bills: number;
    avgTicketCents: number;
    vsRefPct: number | null;
  };
  operation: {
    sessionsClosed: number;
    guests: number;
    avgStayMin: number | null;
    itemsMade: number;
    avgPrepMin: number | null;
  };
  ai: {
    decisions: number;
    feedbacks: number;
    acceptanceRate: number | null;
    resolutionRate: number | null;
    briefings: number;
    costCents: number;
    calls: number;
    cacheHitRate: number | null;
  };
  highlights: string[];
  narrative: string;
  source: "llm" | "deterministic";
};

// Degrau 5: benchmark multi-filial.
export type BenchmarkRow = {
  branchId: string;
  name: string;
  stayOverallMin: number | null;
  avgTicketCents: number | null;
  acceptanceRate: number | null;
  resolutionRate: number | null;
  sessionsSampled: number;
  stayRank: number | null;
  vsNetworkStayPct: number | null;
  vsNetworkTicketPct: number | null;
};
export type Benchmark = {
  version: number;
  computedAt: string;
  branches: number;
  withData: number;
  network: {
    avgStayMin: number | null;
    avgTicketCents: number | null;
    avgAcceptance: number | null;
    avgResolution: number | null;
  };
  rows: BenchmarkRow[];
  highlights: string[];
};

// Fase 9: memoria episodica (a IA recorda casos parecidos).
export type Episode = {
  kind: "episode";
  version: number;
  id: string;
  at: string;
  trigger: string;
  signature: {
    weekday: number;
    daypart: string;
    occupancyBand: string;
    kitchenLoadBand: string;
    riskLevel: string;
  };
  context: {
    activeTables: number;
    freeTables: number;
    guests: number;
    prepQueue: number;
    overdue: number;
    waitingPayment: number;
    revenueCents: number;
    evidenceRefs: string[];
    note: string;
  };
  action: { kind: string; ref?: string; title?: string; by: string } | null;
  outcome: {
    resolved: boolean;
    minutesToResolve?: number;
    delta?: Record<string, number>;
    verdict: "good" | "bad" | "neutral" | "pending";
  };
  salience: number;
  recalledCount: number;
  tags: string[];
};
export type RankedEpisode = {
  episode: Episode;
  similarity: number;
  score: number;
};

// Fase 9 (Salto 4): metacognicao — a IA sabe o que sabe e o que nao sabe.
export type TrustLevel = "trusted" | "tentative" | "blind";
export type CalibrationDomain = {
  domain: string;
  label: string;
  sample: number;
  accuracy: number | null;
  metricLabel: string;
  detail?: string;
  trust: TrustLevel;
  note: string;
};
export type SelfAssessment = {
  version: number;
  computedAt: string;
  domains: CalibrationDomain[];
  gaps: string[];
  curiosities: string[];
  trustedCount: number;
  tentativeCount: number;
  blindCount: number;
  overallConfidence: number | null;
  headline: string;
};

// Padroes observacionais detectados no historico; recorrencia nao prova causa.
export type ObservedPatternStatus = "detected" | "recurring";
export type ObservedPattern = {
  kind: "hypothesis";
  version: number;
  key: string;
  statement: string;
  factor: string;
  outcome: string;
  direction: "up" | "down";
  deltaPct: number;
  sample: number;
  signalStrength: number;
  status: ObservedPatternStatus;
  seenCount: number;
  firstSeen: string;
  lastSeen: string;
};
export type HypothesisSet = {
  version: number;
  computedAt: string;
  items: ObservedPattern[];
  pruned?: number;
};

// Fase 9 (Salto 3): iniciativa / proatividade — a IA te procura (governada).
export type NudgeCategory = "surge" | "memory" | "drift" | "risk";
export type InitiativeNudge = {
  id: string;
  category: NudgeCategory | string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  priority: number;
  title: string;
  message: string;
  refs: string[];
  createdAt: string;
};
export type InitiativeConfig = {
  version: number;
  enabled: boolean;
  minPriority: number;
  maxPerHour: number;
  quietHours: number[];
  mutedCategories: NudgeCategory[];
};
export type InitiativeState = {
  config: InitiativeConfig;
  nudges: InitiativeNudge[];
};

// Passo 3 (camada economica): impacto medido da IA — tempo/R$ que se
// concretizaram (valor esperado × realizado).
export type EconomicsByKind = {
  kind: string;
  observed: number;
  resolved: number;
  realizedMinutes: number;
  realizedCents: number;
};
export type EconomicsImpact = {
  version: number;
  windowDays: number;
  avgTicketCents: number | null;
  observed: number;
  resolved: number;
  hitRate: number | null;
  expectedMinutes: number;
  realizedMinutes: number;
  expectedCents: number;
  realizedCents: number;
  byKind: EconomicsByKind[];
};

// Associacao observada entre aceitar uma recomendacao e o desfecho posterior.
export type ObservedAssociationArm = {
  key: string;
  kind: string;
  bucket: string;
  treated: number;
  treatedResolved: number;
  treatedRate: number;
  control: number;
  controlResolved: number;
  controlRate: number;
  upliftPp: number;
  sample: number;
  confident: boolean;
};

// Escada de autonomia por MERITO: cada acao conquista/perde autonomia sozinha.
export type AutonomyLevel =
  "observe" | "suggest" | "assist" | "confirm" | "auto";
export type AutonomyRung = {
  actionKey: string;
  label: string;
  kind: string;
  level: AutonomyLevel;
  levelLabel: string;
  earned: AutonomyLevel;
  ceiling: AutonomyLevel;
  direction: "up" | "down" | "hold";
  readyForMore: boolean;
  merit: number; // 0..1
  reason: string;
  reasons: string[];
  blockers: string[];
  signals: {
    resolveRate: number | null;
    sample: number;
    manualApplied: number;
    upliftPp: number | null;
    upliftConfident: boolean;
    trust: number | null;
  };
  updatedAt: string;
};
export type AutonomyTransition = {
  at: string;
  actionKey: string;
  label: string;
  from: AutonomyLevel;
  to: AutonomyLevel;
  direction: "up" | "down";
  reason: string;
};
export type AutonomyLadder = {
  version: number;
  computedAt: string;
  rungs: AutonomyRung[];
  transitions: AutonomyTransition[];
};

// Rotas & Entregas: mapa vivo de delivery + inteligencia de rota da Sinapse.
export type DeliveryStatus =
  "PENDING" | "ASSIGNED" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
export type DeliveryItem = { name: string; qty: number };
export type DeliveryDto = {
  id: string;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  lat: number;
  lng: number;
  items: DeliveryItem[];
  totalCents: number;
  status: DeliveryStatus;
  courierId: string | null;
  courierName: string | null;
  routeSeq: number | null;
  distanceMeters: number | null;
  etaMinutes: number | null;
  placedAt: string;
  minutesOut: number | null;
  routeGeometry: [number, number][] | null;
  routeDurationSec: number | null;
  routeSource: string | null;
  routeChoiceIndex: number | null;
  routeLabel: string | null;
  routeCongestion: string | null;
  deliveryFeeCents: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
  returnRouteDurationSec: number | null;
  arrivedAt: string | null;
  settledAt: string | null;
  returnedAt: string | null;
  paymentStatus: "PENDING" | "PAID_AT_DOOR" | "PREPAID";
  paymentMethod: PaymentMethod | null;
  amountReceivedCents: number | null;
  changeCents: number;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  deadlineAt: string | null;
};
export type DeliveryZone = { maxKm: number; feeCents: number };
export type DeliveryConfig = { maxKm: number; zones: DeliveryZone[] };
export type DeliveryQuote = {
  lat: number;
  lng: number;
  label: string;
  distanceKm: number | null;
  feeCents: number | null;
  outOfRange: boolean;
  originConfigured?: boolean;
};

/** Um endereco possivel, ja com distancia e taxa — ver `AddressSearchService`. */
export type AddressCandidate = {
  id: string;
  label: string;
  fullLabel: string;
  lat: number;
  lng: number;
  precisionMeters: number;
  kind: "address" | "street" | "place";
  postalCode: string | null;
  city: string | null;
  state: string | null;
  district: string | null;
  distanceKm: number | null;
  feeCents: number | null;
  outOfRange: boolean;
};

export type AddressSearchResult = {
  originConfigured: boolean;
  maxKm: number;
  candidates: AddressCandidate[];
};
export type DeliveryCourier = {
  id: string;
  name: string;
  phone: string | null;
  vehicle: string;
  plate: string | null;
  document: string | null;
  notes: string | null;
  isActive: boolean;
  status: "AVAILABLE" | "ON_ROUTE" | "OFFLINE";
  activeCount: number;
};
export type CourierInput = {
  name?: string;
  phone?: string;
  vehicle?: "MOTO" | "BIKE" | "CAR";
  plate?: string;
  document?: string;
  notes?: string;
  isActive?: boolean;
};
export type CourierSummary = {
  source: "DAY" | "CUSTOM" | "CASH_REGISTER";
  from: string;
  to: string;
  cashRegister: {
    id: string;
    name: string;
    openedAt: string;
    closedAt: string | null;
  } | null;
  totals: {
    couriers: number;
    delivered: number;
    grossCents: number;
    deliveryFeesCents: number;
    receivedCents: number;
    outboundDistanceMeters: number;
    returnDistanceMeters: number;
    totalDistanceMeters: number;
    awaitingSettlement: number;
    awaitingReturn: number;
    reconciliationDifferenceCents: number;
  };
  insight: {
    status: "INSUFFICIENT_EVIDENCE" | "ATTENTION" | "HEALTHY";
    title: string;
    message: string;
    evidence: string[];
  };
  rows: Array<{
    courier: {
      id: string;
      name: string;
      vehicle: string;
      plate: string | null;
      isActive: boolean;
    };
    assigned: number;
    dispatched: number;
    delivered: number;
    grossCents: number;
    deliveryFeesCents: number;
    receivedCents: number;
    receivedByMethod: Record<string, number>;
    distanceMeters: number;
    outboundDistanceMeters: number;
    returnDistanceMeters: number;
    totalDistanceMeters: number;
    awaitingSettlement: number;
    awaitingReturn: number;
    reconciliationDifferenceCents: number;
    averageDeliveryMinutes: number | null;
    lateCount: number;
    onTimeRate: number | null;
    deliveries: Array<{
      id: string;
      code: string;
      totalCents: number;
      deliveryFeeCents: number;
      dispatchedAt: string | null;
      arrivedAt: string | null;
      deliveredAt: string;
      returnedAt: string | null;
      travelMinutes: number | null;
      returnMinutes: number | null;
      onTime: boolean | null;
      outboundMeters: number;
      returnMeters: number;
      totalMeters: number;
      paymentStatus: string;
      paymentMethod: PaymentMethod | null;
      receivedCents: number;
      tenderedCents: number;
      changeCents: number;
      cashRegisterId: string | null;
    }>;
  }>;
};
export type DeliveryRouteLeg = {
  id: string;
  legMeters: number;
  cumulativeMeters: number;
  etaMinutes: number;
};
export type DeliveryBatch = {
  stopIds: string[];
  count: number;
  label: string;
  totalMeters: number;
  totalMinutes: number;
  suggestedCourierId: string | null;
  suggestedCourierName: string | null;
};
export type DeliveryRoutePlan = {
  courierId: string;
  courierName: string;
  order: string[];
  legs?: DeliveryRouteLeg[];
  totalMeters: number;
  totalMinutes: number;
};
export type DeliveryRouteOption = {
  index: number;
  label: string;
  geometry: [number, number][];
  durationSec: number;
  distanceMeters: number;
  source: "mapbox" | "osrm" | "straight";
  liveTraffic: boolean;
  congestion: "LOW" | "MODERATE" | "HEAVY" | "UNKNOWN";
  trafficDelaySec: number | null;
  deltaMinutes: number;
};
export type DeliveryRouteOptions = {
  deliveryId: string;
  computedAt: string;
  options: DeliveryRouteOption[];
};
export type DeliveryLate = { id: string; overdueMin: number; code: string };
export type DeliveryLocation = {
  name: string | null;
  lat: number | null;
  lng: number | null;
  addressLabel: string | null;
  deliveryConfig: DeliveryConfig;
  mapboxToken: string | null;
};
export type DeliveryOverview = {
  serverNow: string;
  liveTraffic: boolean;
  mapboxToken: string | null;
  deliveryConfig: DeliveryConfig;
  origin: {
    lat: number;
    lng: number;
    name: string;
    addressLabel: string | null;
  } | null;
  couriers: DeliveryCourier[];
  deliveries: DeliveryDto[];
  stats: {
    pending: number;
    assigned: number;
    dispatched: number;
    deliveredToday: number;
    awaitingSettlement: number;
    awaitingReturn: number;
    pendingValueCents: number;
    avgTicketCents: number;
    feesTodayCents: number;
  };
  intel: {
    batches: DeliveryBatch[];
    routes: DeliveryRoutePlan[];
    late: DeliveryLate[];
  };
};

// Passo 2 (atribuicao de credito): o que a IA aprendeu que funciona por
// tipo de recomendacao × contexto (bandit contextual).
export type LearningArm = {
  key: string;
  kind: string;
  bucket: string;
  successes: number;
  failures: number;
  sample: number;
  rate: number; // 0..1 (media Laplace)
};

// Degrau 3: "Pergunte ao cerebro" (chat com tool-use, read-only).
export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ChatSource = { ref: string; label: string };
export type ChatReply = {
  answer: string;
  source: "llm" | "deterministic";
  toolsUsed: string[];
  sources: ChatSource[];
};
export type ChatHistoryItem = {
  id: string;
  question: string;
  answer: string;
  source: "llm" | "deterministic";
  createdAt: string;
};

// Catalogo fechado de acoes executaveis da IA (v2 — mesa, cozinha, cardapio, compra).
export type AiActionKey =
  | "table.request_bill"
  | "table.mark_clean"
  | "kitchen.prioritize_ticket"
  | "menu.pause_item"
  | "inventory.create_purchase_draft";

// Degrau 2: governanca do piloto automatico (autonomia graduada, opt-in).
export type AutopilotActionGovernance = {
  actionKey: AiActionKey;
  label: string;
  enabled: boolean;
  eligible: boolean;
  manualApplied: number;
  autoApplied: number;
  minManual: number;
};
export type AutopilotGovernance = {
  killSwitch: boolean;
  globalEnabled: boolean;
  emergencyStopped: boolean;
  emergencyStoppedAt: string | null;
  inFlightExecutions: number;
  actions: AutopilotActionGovernance[];
};

// Fase 8-C: recomendacao executavel (catalogo fechado, 1 clique).
export type AiRecommendationAction = {
  id: string;
  title: string;
  description: string;
  actionKey: AiActionKey;
  actionData: { tableId?: string; ref: string; decisionId: string };
  status: "PENDING" | "APPLIED" | "DISMISSED" | "EXPIRED";
  expiresAt: string | null;
  createdAt: string;
};

// Memoria de aprendizado da IA (Fase 7.5): o que o feedback humano ensinou.
export type AssistantLearningKind = {
  kind: "load" | "deadline_breach" | "ranking" | "table" | "salon" | "other";
  accepted: number;
  rejected: number;
  ignored: number;
  total: number;
  acceptanceRate: number | null;
};
export type AssistantLearning = {
  windowDays: number;
  decisions: number;
  feedbacks: number;
  memorySize: number;
  kinds: AssistantLearningKind[];
  recentNotes: Array<{ verdict: AiVerdict; note: string; createdAt: string }>;
  lastAdjustments: string[];
  resolution: AssistantResolution;
};

export type CustomerStatus = "ACTIVE" | "BLOCKED";

export type CustomerNote = {
  id: string;
  customerId: string;
  note: string;
  isImportant: boolean;
  createdBy?: string | null;
  createdAt: string;
};

export type Customer = {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  status: CustomerStatus;
  birthDate?: string | null;
  createdAt: string;
  updatedAt: string;
  // enriquecido pelo backend (lista/detalhe)
  notes?: CustomerNote[];
  notesCount?: number;
  reservationsCount?: number;
  visitsCount?: number;
  lastVisitAt?: string | null;
  totalSpentCents?: number;
  averageTicketCents?: number | null;
};

export type CustomerHistory = {
  visitsCount: number;
  openSessionsCount: number;
  reservationsCount: number;
  noShowCount: number;
  cancelledReservationsCount: number;
  totalSpentCents: number;
  averageTicketCents: number | null;
  lastVisitAt: string | null;
  favoriteTable: string | null;
  recentSessions: Array<{
    id: string;
    openedAt: string;
    closedAt: string | null;
    status: string;
    partySize: number | null;
    table: { code: string; name: string | null } | null;
    ordersCount: number;
    billStatus: string | null;
    totalCents: number;
    paidCents: number;
  }>;
  recentReservations: Array<{
    id: string;
    startsAt: string;
    status: string;
    partySize: number;
    table: { code: string; name: string | null } | null;
  }>;
};

export type ReservationStatus =
  "PENDING" | "CONFIRMED" | "SEATED" | "CANCELLED" | "NO_SHOW";

export type ReservationTableRef = {
  id: string;
  code: string;
  name: string | null;
  capacity: number;
};

export type Reservation = {
  id: string;
  tenantId: string;
  branchId: string;
  customerId?: string | null;
  tableId?: string | null;
  name: string;
  phone?: string | null;
  partySize: number;
  startsAt: string;
  endsAt?: string | null;
  status: ReservationStatus;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  customer?: Pick<Customer, "id" | "name" | "phone" | "email"> | null;
  table?: ReservationTableRef | null;
};

export type TableSuggestion = {
  id: string;
  code: string;
  name: string | null;
  capacity: number;
  status: TableStatus;
  area: string | null;
  free: boolean;
  hasConflict: boolean;
  fitScore: number;
};

export type WaitlistStatus =
  "WAITING" | "CALLED" | "SEATED" | "CANCELLED" | "EXPIRED";

export type WaitlistEntry = {
  id: string;
  tenantId: string;
  branchId: string;
  customerId?: string | null;
  name: string;
  phone?: string | null;
  partySize: number;
  status: WaitlistStatus;
  quotedWaitMinutes?: number | null;
  calledAt?: string | null;
  seatedAt?: string | null;
  cancelledAt?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  customer?: Pick<Customer, "id" | "name" | "phone"> | null;
};

export type Supplier = {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  document?: string | null;
  notes?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: {
    purchaseOrders: number;
  };
};

export type UnitOfMeasure =
  "UNIT" | "KG" | "G" | "L" | "ML" | "BOX" | "PACKAGE";

export type StockMovementType =
  | "PURCHASE"
  | "SALE_CONSUMPTION"
  | "MANUAL_IN"
  | "MANUAL_OUT"
  | "WASTE"
  | "ADJUSTMENT"
  | "TRANSFER_IN"
  | "TRANSFER_OUT";

export type WasteReason =
  | "EXPIRED"
  | "DAMAGED"
  | "PRODUCTION_ERROR"
  | "CUSTOMER_RETURN"
  | "SPILLAGE"
  | "OTHER";

export type Ingredient = {
  id: string;
  tenantId: string;
  branchId: string;
  name: string;
  unit: UnitOfMeasure;
  currentStock: number;
  minimumStock: number;
  averageCostCents: number;
  stockValueCents: number;
  stockStatus: "OK" | "LOW" | "OUT";
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: {
    recipeItems: number;
    stockMovements: number;
  };
};

export type IngredientInput = {
  name: string;
  unit: UnitOfMeasure;
  currentStock?: number;
  minimumStock?: number;
  averageCostCents?: number;
  isActive?: boolean;
};

export type IngredientsQuery = QueryParams & {
  search?: string;
  unit?: UnitOfMeasure;
  lowStock?: boolean;
  zeroStock?: boolean;
  sort?: "name" | "low-stock" | "highest-stock";
  page?: number;
  limit?: number;
};

export type IngredientsPage = {
  data: Ingredient[];
  total: number;
  page: number;
  limit: number;
};

export type StockMovement = {
  id: string;
  tenantId: string;
  branchId: string;
  ingredientId: string;
  type: StockMovementType;
  quantity: number;
  unitCostCents?: number | null;
  totalCostCents?: number | null;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  createdBy?: string | null;
  createdAt: string;
  ingredient: Ingredient;
};

export type StockMovementsPage = {
  data: StockMovement[];
  total: number;
  page: number;
  limit: number;
};

export type IngredientDetail = Ingredient & {
  stockMovements: Array<Omit<StockMovement, "ingredient">>;
  recipeItems: Array<{
    id: string;
    quantity: number;
    recipe: {
      product: Pick<Product, "id" | "name" | "priceCents" | "isActive">;
    };
  }>;
  wasteRecords: Array<{
    id: string;
    quantity: number;
    reason: WasteReason;
    note?: string | null;
    costCents: number;
    createdAt: string;
  }>;
};

export type ProductRecipe = {
  product: {
    id: string;
    name: string;
    priceCents: number;
    manualCostCents: number;
  };
  recipe: {
    id: string;
    productId: string;
    instructions?: string | null;
    createdAt: string;
    updatedAt: string;
    items: Array<{
      id: string;
      ingredientId: string;
      quantity: number;
      lineCostCents: number;
      ingredient: Ingredient;
    }>;
  } | null;
  recipeCostCents: number;
  effectiveCostCents: number;
  marginCents: number;
  marginPercent: number | null;
};

export type PurchaseOrderStatus =
  "DRAFT" | "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";

export type PurchaseOrder = {
  id: string;
  tenantId: string;
  branchId: string;
  supplierId?: string | null;
  status: PurchaseOrderStatus;
  totalCents: number;
  notes?: string | null;
  orderedAt?: string | null;
  receivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  supplier?: Supplier | null;
  items: Array<{
    id: string;
    ingredientId: string;
    quantity: number;
    receivedQuantity: number;
    unitCostCents: number;
    totalCents: number;
    ingredient: Ingredient;
  }>;
};

export type CashRegisterStatus = "OPEN" | "CLOSED";
export type CashMovementType =
  "OPENING" | "IN" | "OUT" | "WITHDRAWAL" | "CLOSING" | "ADJUSTMENT";

export type CashRegister = {
  id: string;
  tenantId: string;
  branchId: string;
  shiftId?: string | null;
  name: string;
  openedBy?: string | null;
  closedBy?: string | null;
  openedByUser?: Pick<User, "id" | "name" | "email"> | null;
  closedByUser?: Pick<User, "id" | "name" | "email"> | null;
  status: CashRegisterStatus;
  openingAmountCents: number;
  closingAmountCents: number;
  expectedCashCents?: number | null;
  differenceCents?: number | null;
  reopenCount?: number;
  note?: string | null;
  openedAt?: string | null;
  closedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CashMovement = {
  id: string;
  tenantId: string;
  branchId: string;
  cashRegisterId: string;
  type: CashMovementType;
  amountCents: number;
  reason?: string | null;
  note?: string | null;
  createdBy: string;
  createdByUser?: Pick<User, "id" | "name" | "email"> | null;
  createdAt: string;
};

export type PaymentMethodSummary = Record<
  PaymentMethod,
  {
    count: number;
    amountCents: number;
  }
>;

export type CashMethodReconciliation = {
  id: string;
  tenantId: string;
  branchId: string;
  cashRegisterId: string;
  closureSequence?: number;
  method: PaymentMethod;
  systemAmountCents: number;
  confirmedAmountCents: number;
  differenceCents: number;
  note?: string | null;
  confirmedBy: string;
  createdAt: string;
  updatedAt: string;
};

export type UnlinkedPaymentRecord = {
  id: string;
  method: PaymentMethod;
  amountCents: number;
  note: string | null;
  createdAt: string;
  createdBy: string;
  createdByName: string | null;
  billId: string;
  billStatus: BillStatus | null;
  tableCode: string | null;
};

export type UnlinkedPaymentSummary = {
  count: number;
  amountCents: number;
  records: UnlinkedPaymentRecord[];
};

/** Uma conta que trava o fechamento do caixa — ver `findPendingBills`. */
export type PendingBill = {
  id: string;
  status: BillStatus;
  totalCents: number;
  paidCents: number;
  remainingCents: number;
  createdAt: string;
  tableSessionId: string | null;
  tableId: string | null;
  tableCode: string | null;
  orderCode: string | null;
  channel: string | null;
};

export type PendingBillsSummary = {
  count: number;
  remainingCents: number;
  bills: PendingBill[];
};

/** Carteira da filial — ver `CashWalletService` no backend. */
export type CashWalletEntryStatus = "HELD" | "SETTLED" | "WITHDRAWN";

export type CashWalletEntry = {
  id: string;
  paymentId: string;
  method: PaymentMethod;
  amountCents: number;
  reason: string;
  status: CashWalletEntryStatus;
  tableCode: string | null;
  createdAt: string;
  createdByName: string | null;
  settledAt: string | null;
  settledByName: string | null;
  settledCashRegisterId: string | null;
  withdrawnAt: string | null;
  withdrawnByName: string | null;
  withdrawNote: string | null;
};

export type CashWalletOverview = {
  balanceCents: number;
  heldCount: number;
  byMethod: Array<{
    method: PaymentMethod;
    amountCents: number;
    count: number;
  }>;
  entries: CashWalletEntry[];
};

export type CashRegisterSummary = {
  cashRegister: CashRegister;
  period: {
    openedAt: string;
    closedAt?: string | null;
  };
  payments: PaymentMethodSummary;
  cash: {
    openingAmountCents: number;
    cashPaymentsCents: number;
    manualInCents: number;
    manualOutCents: number;
    withdrawalsCents: number;
    adjustmentsCents: number;
    expectedCashCents: number;
    countedCashCents?: number | null;
    differenceCents?: number | null;
  };
  totals: {
    grossPaymentsCents: number;
    paymentRecordsCount: number;
    closedBillsCount: number;
    openBillsCount: number;
    pendingBillsCount: number;
    paymentRequestedBillsCount: number;
    partiallyPaidBillsCount: number;
    paidUnclosedBillsCount: number;
    openSessionsCount: number;
  };
  reconciliations: CashMethodReconciliation[];
  movements: CashMovement[];
};

export type ShiftStatus = "OPEN" | "CLOSED";

export type Shift = {
  id: string;
  tenantId: string;
  branchId: string;
  name?: string | null;
  status: ShiftStatus;
  openedBy: string;
  closedBy?: string | null;
  openedByUser?: Pick<User, "id" | "name" | "email"> | null;
  closedByUser?: Pick<User, "id" | "name" | "email"> | null;
  openedAt: string;
  closedAt?: string | null;
  note?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ShiftSummary = {
  shift: Shift;
  period: {
    openedAt: string;
    closedAt?: string | null;
  };
  payments: PaymentMethodSummary;
  totals: {
    grossPaymentsCents: number;
    closedBillsCount: number;
    salesCents: number;
    discountsCents: number;
    ordersCount: number;
    cancelledOrdersCount: number;
    cashRegistersCount: number;
    cashDifferenceCents: number;
  };
  cashRegisters: CashRegister[];
};

export type AiInsight = {
  id: string;
  tenantId: string;
  branchId: string;
  type: string;
  severity: string;
  title: string;
  message: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

export type AuditLog = {
  id: string;
  tenantId: string;
  branchId: string | null;
  userId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  metadata?: unknown;
  createdAt: string;
  userName?: string | null;
};

export type Paginated<T> = {
  data: T[];
  total: number;
  page: number;
  limit: number;
};

export type DashboardSummary = {
  tables: {
    total: number;
    available: number;
    occupied: number;
    inPreparation: number;
    waitingPayment: number;
    dirty: number;
    blocked: number;
  };
  orders: {
    open: number;
    sent: number;
    inPreparation: number;
    ready: number;
  };
  bills: {
    open: number;
    waitingPayment: number;
    totalOpenCents: number;
  };
  kitchen: {
    openTickets: number;
    readyTickets: number;
  };
  bar: {
    openTickets: number;
    readyTickets: number;
  };
};

export type RealtimeEventPayload<T = unknown> = {
  event: string;
  data: T;
  emittedAt: string;
};

// ---- Documentos operacionais (impressao) ---------------------------------

export type DocumentType =
  | "KITCHEN_TICKET"
  | "BAR_TICKET"
  | "CUSTOMER_PRE_BILL"
  | "CUSTOMER_FINAL_BILL"
  | "PAYMENT_RECEIPT"
  | "CASH_REGISTER_SUMMARY"
  | "DAILY_REPORT"
  | "PURCHASE_ORDER";

export type DocumentLayout = "thermal-80mm" | "a4";

export type DocumentBranchInfo = {
  name: string;
  timezone: string;
  currency: string;
};

// M4: replay de mutacoes enfileiradas offline (waiter). A MESMA chave de
// idempotencia da tentativa original garante exactly-once no servidor.
export type QueuedMutationSpec = {
  path: string;
  method: "POST" | "PATCH";
  body?: unknown;
};

export function replayQueuedMutation<T>(
  token: string,
  spec: QueuedMutationSpec,
  idempotencyKey: string,
): Promise<T> {
  return apiFetch<T>(spec.path, {
    method: spec.method,
    token,
    body: spec.body,
    idempotencyKey,
  });
}

export function newIdempotencyKey(): string {
  return randomRequestKey();
}

// M3: cobranca Pix integrada (PagSeguro) — jornal + QR + liquidacao.
export type PaymentChargeStatus =
  "PENDING" | "PAID" | "SETTLED" | "EXPIRED" | "CANCELLED" | "FAILED";

export type PaymentCharge = {
  id: string;
  billId: string;
  billSplitId?: string | null;
  provider: string;
  providerChargeId: string | null;
  amountCents: number;
  qrText: string | null;
  qrImageUrl: string | null;
  status: PaymentChargeStatus;
  settleError: string | null;
  expiresAt: string | null;
  createdAt: string;
};

// A4: plano de equipe sugerido pelo forecast de ocupacao.
export type AiLaborPlan = {
  generatedAt: string;
  basedOnForecastAt: string;
  confidence: number;
  ratios: {
    tablesPerWaiter: number;
    tablesPerKitchen: number;
    minWaiters: number;
    minKitchen: number;
  };
  now: { activeTables: number; waiters: number; kitchen: number };
  windows: Array<{
    atMin: number;
    expectedActiveTables: number;
    arrivals: number;
    departures: number;
    waiters: number;
    kitchen: number;
    waitersDelta: number;
    kitchenDelta: number;
  }>;
  peak: { waiters: number; kitchen: number; atMin: number };
};

// M4: payload dos endpoints /documents/... /escpos (impressao termica).
export type EscPosDocumentPayload = {
  type: string;
  title: string;
  encoding: "escpos";
  base64: string;
  byteLength: number;
};

export type DocumentEnvelope<T = unknown> = {
  type: DocumentType;
  title: string;
  issuedAt: string;
  layout: DocumentLayout;
  branch: DocumentBranchInfo;
  data: T;
  footer: string[];
};

export type TicketDocumentItem = {
  quantity: number;
  name: string;
  notes: string | null;
  modifiers: { group: string; name: string }[];
};

export type TicketDocumentData = {
  ticketCode: string;
  station: string;
  table: string;
  orderCode: string;
  attendant: string | null;
  sentAt: string;
  itemCount: number;
  items: TicketDocumentItem[];
};

export type BillDocumentItem = {
  quantity: number;
  name: string;
  unitPriceCents: number;
  totalCents: number;
};

export type PreBillDocumentData = {
  table: string;
  openedAt: string;
  items: BillDocumentItem[];
  subtotalCents: number;
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
};

export type FinalBillDocumentData = PreBillDocumentData & {
  billCode: string;
  closedAt: string | null;
  paidCents: number;
  status: string;
  payments: { method: PaymentMethod; amountCents: number }[];
};

export type PaymentReceiptDocumentData = {
  table: string;
  billCode: string;
  method: PaymentMethod;
  amountCents: number;
  tenderedCents: number;
  changeCents: number;
  createdAt: string;
  registeredBy: string | null;
  note: string | null;
  cashRegister: string | null;
};

export type CashSummaryDocumentData = {
  registerCode: string;
  name: string;
  partial: boolean;
  openedBy: string | null;
  closedBy: string | null;
  openedAt: string | null;
  closedAt: string | null;
  drawer: {
    opening: number;
    cashReceived: number;
    entradas: number;
    saidas: number;
    sangrias: number;
    expected: number;
    counted: number | null;
    difference: number | null;
  };
  payments: { method: PaymentMethod; amountCents: number }[];
  note: string | null;
};

export type DailyReportDocumentData = {
  overview: ReportOverview;
  payments: PaymentsReport;
  topProducts: ProductsReport["products"];
};

export type PurchaseOrderDocumentData = {
  code: string;
  supplier: string;
  status: string;
  createdAt: string;
  expectedAt: string | null;
  receivedAt: string | null;
  items: {
    name: string;
    unit: string;
    quantity: number;
    unitCostCents: number;
    totalCents: number;
  }[];
  totalCents: number;
  notes: string | null;
};

export type PrintLogInput = {
  action: "document.previewed" | "document.printed" | "document.reprinted";
  documentType: string;
  referenceType: string;
  referenceId: string;
  layout?: string;
};

export const api = {
  request: apiFetch,

  login(email: string, password: string, remember = false) {
    return apiFetch<LoginResponse>("/auth/login", {
      method: "POST",
      body: { email, password, remember },
    }).then((response) => {
      resetAuthSessionState();
      return response;
    });
  },

  requestPasswordReset(email: string) {
    return apiFetch<PasswordResetRequestResult>(
      "/auth/password-reset/request",
      {
        method: "POST",
        body: { email },
      },
    );
  },

  completeAccountAction(token: string, password: string) {
    return apiFetch<{ success: true }>("/auth/account-action/complete", {
      method: "POST",
      body: { token, password },
    });
  },

  completeMfaLogin(challengeToken: string, type: MfaFactorType, code: string) {
    return apiFetch<LoginSuccessResponse>("/auth/mfa/login/complete", {
      method: "POST",
      body: { challengeToken, type, code },
    }).then((response) => {
      resetAuthSessionState();
      return response;
    });
  },

  mfaStatus(token?: string) {
    return apiFetch<MfaStatus>("/auth/mfa", { token });
  },

  startMfaEnrollment(token: string, currentPassword: string) {
    return apiFetch<MfaEnrollment>("/auth/mfa/enrollment", {
      method: "POST",
      token,
      body: { currentPassword },
    });
  },

  confirmMfaEnrollment(token: string, code: string) {
    return apiFetch<
      MfaRecoveryCodes & { enabled: true; reauthenticationRequired: true }
    >("/auth/mfa/enrollment/confirm", {
      method: "POST",
      token,
      body: { code },
    });
  },

  mfaStepUp(type: MfaFactorType, code: string) {
    return apiFetch<{ success: true; verifiedAt: number }>(
      "/auth/mfa/step-up",
      {
        method: "POST",
        body: { type, code },
      },
    );
  },

  regenerateMfaRecoveryCodes(token: string) {
    return apiFetch<MfaRecoveryCodes>("/auth/mfa/recovery-codes/regenerate", {
      method: "POST",
      token,
    });
  },

  disableMfa(token: string) {
    return apiFetch<{ success: true; reauthenticationRequired: true }>(
      "/auth/mfa",
      { method: "DELETE", token },
    );
  },

  me(token?: string) {
    return apiFetch<AuthUser>("/auth/me", { token });
  },

  logout() {
    return apiFetch<{ success: boolean }>("/auth/logout", {
      method: "POST",
    }).finally(() => {
      clearCsrfToken();
    });
  },

  platformTenants(token: string) {
    return apiFetch<PlatformTenant[]>("/platform/tenants", { token });
  },

  platformOverview(token: string) {
    return apiFetch<{
      tenants: number;
      users: number;
      branches: number;
      openSessions: number;
      openRegisters: number;
    }>("/platform/overview", { token });
  },

  platformBackgroundDeadLetters(token: string, limit = 100) {
    return apiFetch<PlatformBackgroundDeadLetter[]>(
      "/platform/background-jobs/dead-letter",
      { token, query: { limit } },
    );
  },

  platformBackgroundDeadLetterPreview(token: string, deadLetterId: string) {
    return apiFetch<BackgroundDeadLetterResolutionPreview>(
      `/platform/background-jobs/dead-letter/${encodeURIComponent(deadLetterId)}/preview`,
      { token },
    );
  },

  platformDiscardBackgroundDeadLetter(
    token: string,
    deadLetterId: string,
    body: {
      confirmation: string;
      expectedGroupKey: string;
      expectedScopeRevision: string;
      reason: string;
      category: BackgroundDeadLetterDiscardCategory;
    },
  ) {
    return apiFetch<BackgroundDeadLetterDiscardResult>(
      `/platform/background-jobs/dead-letter/${encodeURIComponent(deadLetterId)}/discard`,
      { method: "POST", token, body },
    );
  },

  platformTenantDetail(token: string, id: string) {
    return apiFetch<{
      id: string;
      name: string;
      slug: string;
      createdAt: string;
      branches: Array<{ id: string; name: string }>;
      users: Array<{
        id: string;
        name: string;
        email: string;
        status: string;
        createdAt: string;
        roles: string[];
      }>;
      stats: {
        users: number;
        branches: number;
        openSessions: number;
        openRegisters: number;
      };
    }>(`/platform/tenants/${id}`, { token });
  },

  platformTenantSubscription(token: string, tenantId: string) {
    return apiFetch<CommercialSubscription>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/subscription`,
      { token },
    );
  },

  platformTenantUsage(token: string, tenantId: string) {
    return apiFetch<CommercialUsage>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/usage`,
      { token },
    );
  },

  platformCommercialPlans(token: string) {
    return apiFetch<CommercialPlan[]>("/platform/commercial/plans", { token });
  },

  platformAssignTenantSubscription(
    token: string,
    tenantId: string,
    body: {
      planCode: string;
      planVersion?: number;
      status: "TRIAL" | "ACTIVE";
      startsAt: string;
      currentPeriodStart: string;
      currentPeriodEnd: string;
      trialEndsAt?: string | null;
      idempotencyKey: string;
    },
  ) {
    return apiFetch<{ id: string; status: string }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/subscription`,
      { method: "POST", token, body },
    );
  },

  platformUpdateTenantSubscription(
    token: string,
    tenantId: string,
    body: {
      status: "TRIAL" | "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELLED";
      currentPeriodStart?: string;
      currentPeriodEnd?: string;
      graceEndsAt?: string | null;
    },
  ) {
    return apiFetch<{ id: string; status: string }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/subscription`,
      { method: "PATCH", token, body },
    );
  },

  platformGrantTenantOverride(
    token: string,
    tenantId: string,
    body: {
      operationKey: string;
      capability: string;
      enabled?: boolean | null;
      limit?: number | null;
      reason: string;
      expiresAt?: string | null;
    },
  ) {
    return apiFetch<{ id: string }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/overrides`,
      { method: "POST", token, body },
    );
  },

  platformRevokeTenantOverride(
    token: string,
    tenantId: string,
    overrideId: string,
  ) {
    return apiFetch<{ id: string; revokedAt: string | null }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/overrides/${encodeURIComponent(overrideId)}/revoke`,
      { method: "POST", token },
    );
  },

  platformTenantIntegrationDataHealth(token: string, tenantId: string) {
    return apiFetch<PlatformIntegrationDataHealth>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/integrations/data-health`,
      { token },
    );
  },

  platformTenantOnboarding(token: string, tenantId: string) {
    return apiFetch<OnboardingRun[]>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/onboarding`,
      { token },
    );
  },

  platformPasswordResetLink(token: string, userId: string) {
    return apiFetch<OneTimeActionLink>(
      `/platform/users/${encodeURIComponent(userId)}/password-reset-link`,
      { method: "POST", token },
    );
  },

  platformUpdateEmail(token: string, userId: string, email: string) {
    return apiFetch<{ id: string; email: string }>(
      `/platform/users/${userId}/email`,
      { method: "PATCH", token, body: { email } },
    );
  },

  impersonate(token: string, userId: string) {
    return apiFetch<{ user: { id: string; name: string; email: string } }>(
      "/auth/impersonate",
      { method: "POST", token, body: { userId } },
    );
  },

  provisionTenant(
    token: string,
    body: {
      name: string;
      ownerName: string;
      ownerEmail: string;
      branchName?: string;
    },
  ) {
    return apiFetch<{
      id: string;
      name: string;
      slug: string;
      ownerEmail: string;
      activation: {
        expiresAt: string;
        actionUrl: string;
      };
    }>("/platform/tenants", { method: "POST", token, body });
  },

  tenantsCurrent(token: string) {
    return apiFetch<Tenant>("/tenants/current", { token });
  },

  branchesCurrent(token: string) {
    return apiFetch<Branch>("/branches/current", { token });
  },

  branches(token: string) {
    return apiFetch<Branch[]>("/branches", { token });
  },

  categories(token: string, query?: CategoriesQuery) {
    return apiFetch<Category[]>("/categories", { token, query });
  },

  createCategory(
    token: string,
    body: {
      name: string;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return apiFetch<Category>("/categories", {
      method: "POST",
      token,
      body,
    });
  },

  updateCategory(
    token: string,
    id: string,
    body: Partial<{
      name: string;
      sortOrder: number;
      isActive: boolean;
    }>,
  ) {
    return apiFetch<Category>(`/categories/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  products(token: string, query?: ProductsQuery) {
    return apiFetch<Product[]>("/products", { token, query });
  },

  product(token: string, id: string) {
    return apiFetch<Product>(`/products/${id}`, { token });
  },

  createProduct(token: string, body: ProductInput) {
    return apiFetch<Product>("/products", {
      method: "POST",
      token,
      body,
    });
  },

  updateProduct(token: string, id: string, body: Partial<ProductInput>) {
    return apiFetch<Product>(`/products/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  updateProductAvailability(token: string, id: string, isAvailable: boolean) {
    return apiFetch<Product>(`/products/${id}/availability`, {
      method: "PATCH",
      token,
      body: {
        isAvailable,
      },
    });
  },

  modifierGroups(
    token: string,
    query?: {
      search?: string;
      isActive?: boolean;
    },
  ) {
    return apiFetch<ModifierGroup[]>("/modifier-groups", { token, query });
  },

  modifierGroup(token: string, id: string) {
    return apiFetch<ModifierGroup>(`/modifier-groups/${id}`, { token });
  },

  createModifierGroup(token: string, body: ModifierGroupInput) {
    return apiFetch<ModifierGroup>("/modifier-groups", {
      method: "POST",
      token,
      body,
    });
  },

  updateModifierGroup(
    token: string,
    id: string,
    body: Partial<ModifierGroupInput>,
  ) {
    return apiFetch<ModifierGroup>(`/modifier-groups/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  createModifier(token: string, groupId: string, body: ModifierInput) {
    return apiFetch<Modifier>(`/modifier-groups/${groupId}/modifiers`, {
      method: "POST",
      token,
      body,
    });
  },

  updateModifier(
    token: string,
    groupId: string,
    modifierId: string,
    body: Partial<ModifierInput>,
  ) {
    return apiFetch<Modifier>(
      `/modifier-groups/${groupId}/modifiers/${modifierId}`,
      {
        method: "PATCH",
        token,
        body,
      },
    );
  },

  productModifierGroups(token: string, productId: string) {
    return apiFetch<ProductModifierGroup[]>(
      `/products/${productId}/modifier-groups`,
      { token },
    );
  },

  updateProductModifierGroups(
    token: string,
    productId: string,
    groups: Array<{
      modifierGroupId: string;
      sortOrder: number;
    }>,
  ) {
    return apiFetch<ProductModifierGroup[]>(
      `/products/${productId}/modifier-groups`,
      {
        method: "PUT",
        token,
        body: { groups },
      },
    );
  },

  kitchenStations(token: string) {
    return apiFetch<KitchenStation[]>("/kitchen-stations", { token });
  },

  createKitchenStation(
    token: string,
    body: {
      name: string;
      type: KitchenStationType;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return apiFetch<KitchenStation>("/kitchen-stations", {
      method: "POST",
      token,
      body,
    });
  },

  updateKitchenStation(
    token: string,
    id: string,
    body: Partial<{
      name: string;
      type: KitchenStationType;
      sortOrder: number;
      isActive: boolean;
    }>,
  ) {
    return apiFetch<KitchenStation>(`/kitchen-stations/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  tables(token: string) {
    return apiFetch<RestaurantTable[]>("/tables", { token });
  },

  table(token: string, id: string) {
    return apiFetch<RestaurantTable>(`/tables/${id}`, { token });
  },

  createTable(
    token: string,
    body: {
      floorAreaId?: string | null;
      code: string;
      name?: string | null;
      capacity: number;
      minCapacity?: number | null;
      sortOrder?: number;
    },
  ) {
    return apiFetch<RestaurantTable>("/tables", {
      method: "POST",
      token,
      body,
    });
  },

  updateTable(
    token: string,
    id: string,
    body: Partial<{
      floorAreaId: string | null;
      code: string;
      name: string | null;
      capacity: number;
      minCapacity: number | null;
      sortOrder: number;
    }>,
  ) {
    return apiFetch<RestaurantTable>(`/tables/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  deleteTable(token: string, id: string) {
    return apiFetch<{ deleted: true; id: string }>(`/tables/${id}`, {
      method: "DELETE",
      token,
    });
  },

  updateTableStatus(
    token: string,
    tableId: string,
    status: TableStatus,
    reason: string,
  ) {
    return apiFetch<RestaurantTable>(`/tables/${tableId}/status`, {
      method: "PATCH",
      token,
      body: { status, reason },
    });
  },

  tableStatusHistory(token: string, tableId: string) {
    return apiFetch<TableStatusHistory[]>(`/tables/${tableId}/status-history`, {
      token,
    });
  },

  floorMaps(token: string) {
    return apiFetch<FloorMap[]>("/floor-maps", { token });
  },

  activeFloorMap(token: string) {
    return apiFetch<FloorMap>("/floor-maps/active", { token });
  },

  seedDefaultFloorMap(token: string) {
    return apiFetch<FloorMap>("/floor-maps/seed-default", {
      method: "POST",
      token,
    });
  },

  floorMap(token: string, id: string) {
    return apiFetch<FloorMap>(`/floor-maps/${id}`, { token });
  },

  createFloorMap(
    token: string,
    body: {
      name: string;
      data?: Record<string, unknown>;
      isActive?: boolean;
    },
  ) {
    return apiFetch<FloorMap>("/floor-maps", {
      method: "POST",
      token,
      body,
    });
  },

  updateFloorMap(token: string, id: string, body: UpdateFloorMapInput) {
    return apiFetch<FloorMap>(`/floor-maps/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  saveFloorMapLayout(token: string, id: string, body: SaveFloorMapLayoutInput) {
    return apiFetch<FloorMap>(`/floor-maps/${id}/layout`, {
      method: "PUT",
      token,
      body,
    });
  },

  setActiveFloorMap(token: string, id: string) {
    return apiFetch<FloorMap>(`/floor-maps/${id}/activate`, {
      method: "PATCH",
      token,
    });
  },

  floorAreas(token: string, floorMapId?: string) {
    return apiFetch<FloorArea[]>("/floor-areas", {
      token,
      query: { floorMapId },
    });
  },

  floorObjects(token: string, floorMapId?: string) {
    return apiFetch<FloorObject[]>("/floor-objects", {
      token,
      query: { floorMapId },
    });
  },

  updateFloorObject(
    token: string,
    id: string,
    body: Partial<{
      tableId: string | null;
      type: string;
      x: number;
      y: number;
      width: number;
      height: number;
      rotation: number;
      zIndex: number;
      metadata: Record<string, unknown> | null;
    }>,
  ) {
    return apiFetch<FloorObject>(`/floor-objects/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  openSessions(token: string) {
    return apiFetch<TableSession[]>("/table-sessions/open", { token });
  },

  tableSession(token: string, id: string) {
    return apiFetch<TableSession>(`/table-sessions/${id}`, { token });
  },

  openTableSession(
    token: string,
    body: {
      tableId: string;
      partySize?: number;
      customerId?: string | null;
      waiterId?: string | null;
      note?: string;
    },
  ) {
    return apiFetch<TableSession>("/table-sessions/open", {
      method: "POST",
      token,
      body,
    });
  },

  setTableSessionCustomer(
    token: string,
    sessionId: string,
    customerId: string | null,
  ) {
    return apiFetch<TableSession>(`/table-sessions/${sessionId}/customer`, {
      method: "PATCH",
      token,
      body: { customerId },
    });
  },

  closeTableSession(
    token: string,
    sessionId: string,
    body?: {
      note?: string;
    },
  ) {
    return apiFetch<TableSession>(`/table-sessions/${sessionId}/close`, {
      method: "PATCH",
      token,
      body: body ?? {},
    });
  },

  cancelTableSession(
    token: string,
    sessionId: string,
    body: {
      reason: string;
    },
  ) {
    return apiFetch<TableSession>(`/table-sessions/${sessionId}/cancel`, {
      method: "PATCH",
      token,
      body,
    });
  },

  transferTableSession(
    token: string,
    sessionId: string,
    body: {
      toTableId: string;
      reason?: string;
    },
  ) {
    return apiFetch<TableSession>(`/table-sessions/${sessionId}/transfer`, {
      method: "PATCH",
      token,
      body,
    });
  },

  mergeTableSession(
    token: string,
    sourceSessionId: string,
    body: {
      targetSessionId: string;
      reason?: string;
    },
  ) {
    return apiFetch<{
      session: TableSession;
      mergedSessionId: string;
      releasedTableId: string;
    }>(`/table-sessions/${sourceSessionId}/merge`, {
      method: "PATCH",
      token,
      body,
    });
  },

  orders(token: string, query?: OrdersQuery) {
    return apiFetch<OrdersPage>("/orders", { token, query });
  },

  order(token: string, id: string) {
    return apiFetch<Order>(`/orders/${id}`, { token });
  },

  createOrder(token: string, tableSessionId: string) {
    return apiFetch<Order>("/orders", {
      method: "POST",
      token,
      body: { tableSessionId },
    });
  },

  createDirectOrder(
    token: string,
    body: {
      channel: "COUNTER" | "TAKEAWAY";
      customerName?: string;
      customerPhone?: string;
      fulfillmentNote?: string;
      items: Array<{ productId: string; quantity: number }>;
    },
  ) {
    return apiFetch<{ order: Order }>("/orders/direct", {
      method: "POST",
      token,
      body,
    });
  },

  addOrderItem(
    token: string,
    orderId: string,
    body: {
      productId: string;
      quantity: number;
      notes?: string;
      modifiers?: Array<{
        modifierId: string;
        quantity?: number;
      }>;
    },
  ) {
    return apiFetch<Order>(`/orders/${orderId}/items`, {
      method: "POST",
      token,
      body,
    });
  },

  updateOrderItem(
    token: string,
    orderId: string,
    itemId: string,
    body: Partial<{
      quantity: number;
      notes: string | null;
      status: OrderItemStatus;
    }>,
  ) {
    return apiFetch<Order>(`/orders/${orderId}/items/${itemId}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  removeOrderItem(token: string, orderId: string, itemId: string) {
    return apiFetch<Order>(`/orders/${orderId}/items/${itemId}`, {
      method: "DELETE",
      token,
    });
  },

  cancelOrderItem(
    token: string,
    orderId: string,
    itemId: string,
    body?: {
      reason?: string;
    },
  ) {
    return apiFetch<Order>(`/orders/${orderId}/items/${itemId}/cancel`, {
      method: "PATCH",
      token,
      body: body ?? {},
    });
  },

  sendOrder(token: string, orderId: string, note?: string) {
    return apiFetch<Order>(`/orders/${orderId}/send`, {
      method: "PATCH",
      token,
      body: {
        note: note ?? "Pedido enviado pelo dashboard web",
      },
    });
  },

  cancelOrder(
    token: string,
    orderId: string,
    body: {
      reason: string;
    },
  ) {
    return apiFetch<Order>(`/orders/${orderId}/cancel`, {
      method: "PATCH",
      token,
      body,
    });
  },

  kitchenTickets(token: string, query?: ProductionTicketQuery) {
    return apiFetch<KitchenTicket[]>("/kitchen/tickets", {
      token,
      query,
    });
  },

  kitchenRanking(token: string) {
    return apiFetch<RankedKitchenItem[]>("/kitchen/ranking", { token });
  },

  operationalLoadCurrent(token: string) {
    return apiFetch<OperationalLoadSnapshot>("/operational-load/current", {
      token,
    });
  },

  brainState(token: string) {
    return apiFetch<BrainState>("/brain/state", { token });
  },

  brainProfile(token: string) {
    return apiFetch<BrainOperatingProfile | null>("/brain/profile", { token });
  },

  brainForecast(token: string) {
    return apiFetch<BrainOccupancyForecast | null>("/brain/forecast", {
      token,
    });
  },

  brainAgents(token: string) {
    return apiFetch<AgentStatus[]>("/brain/agents", { token });
  },

  brainCouncil(token: string) {
    return apiFetch<Deliberation | null>("/brain/council", { token });
  },

  createBrainCouncilDeliberation(token: string) {
    return apiFetch<Deliberation>("/brain/council/deliberations", {
      method: "POST",
      token,
    });
  },

  brainMenu(token: string) {
    return apiFetch<MenuMatrix | null>("/brain/menu", { token });
  },

  brainStock(token: string) {
    return apiFetch<StockForecast | null>("/brain/stock", { token });
  },

  brainDaily(token: string) {
    return apiFetch<DailySummary | null>("/brain/daily", { token });
  },

  refreshBrainDaily(token: string) {
    return apiFetch<DailySummary>("/brain/daily/summaries", {
      method: "POST",
      token,
    });
  },

  brainBenchmark(token: string) {
    return apiFetch<Benchmark>("/brain/benchmark", { token });
  },

  brainEpisodes(token: string) {
    return apiFetch<Episode[]>("/brain/episodes", { token });
  },

  brainRecall(token: string) {
    return apiFetch<RankedEpisode[]>("/brain/memory/recall", { token });
  },

  brainMetacognition(token: string) {
    return apiFetch<SelfAssessment>("/brain/metacognition", { token });
  },

  brainHypotheses(token: string) {
    return apiFetch<HypothesisSet | null>("/brain/hypotheses", { token });
  },

  brainInitiative(token: string) {
    return apiFetch<InitiativeState>("/brain/initiative", { token });
  },

  brainLearning(token: string) {
    return apiFetch<LearningArm[]>("/brain/learning", { token });
  },

  brainObservedAssociation(token: string) {
    return apiFetch<ObservedAssociationArm[]>("/brain/observed-association", {
      token,
    });
  },

  brainEconomics(token: string) {
    return apiFetch<EconomicsImpact>("/brain/economics", { token });
  },

  brainAutonomy(token: string) {
    return apiFetch<AutonomyLadder>("/brain/autonomy", { token });
  },

  deliveryOverview(token: string) {
    return apiFetch<DeliveryOverview>("/delivery/overview", { token });
  },
  deliveryCouriers(token: string) {
    return apiFetch<DeliveryCourier[]>("/delivery/couriers", { token });
  },
  deliveryCreateCourier(token: string, body: CourierInput & { name: string }) {
    return apiFetch<DeliveryCourier>("/delivery/couriers", {
      token,
      method: "POST",
      body,
    });
  },
  deliveryUpdateCourier(token: string, id: string, body: CourierInput) {
    return apiFetch<DeliveryCourier>(`/delivery/couriers/${id}`, {
      token,
      method: "PATCH",
      body,
    });
  },
  deliveryUpdateCourierStatus(
    token: string,
    id: string,
    status: DeliveryCourier["status"],
  ) {
    return apiFetch<DeliveryCourier>(`/delivery/couriers/${id}/status`, {
      token,
      method: "PATCH",
      body: { status },
    });
  },
  deliveryCourierSummary(
    token: string,
    query?: { from?: string; to?: string; cashRegisterId?: string },
  ) {
    return apiFetch<CourierSummary>("/delivery/couriers/summary", {
      token,
      query,
    });
  },
  deliveryAssign(token: string, id: string, courierId: string) {
    return apiFetch<DeliveryRoutePlan>(`/delivery/${id}/assign`, {
      token,
      method: "POST",
      body: { courierId },
    });
  },
  deliveryRouteOptions(token: string, id: string) {
    return apiFetch<DeliveryRouteOptions>(`/delivery/${id}/route-options`, {
      token,
      method: "POST",
    });
  },
  deliveryDispatch(token: string, id: string, routeIndex = 0) {
    return apiFetch<{ ok: boolean }>(`/delivery/${id}/dispatch`, {
      token,
      method: "POST",
      body: { routeIndex },
    });
  },
  deliveryDeliver(
    token: string,
    id: string,
    body: {
      paymentMethod?: PaymentMethod;
      tenderedCents?: number;
      proofNote?: string;
    },
  ) {
    return apiFetch<{
      ok: boolean;
      paymentStatus: string;
      receivedCents: number | null;
      changeCents: number;
      awaitingCourierReturn: boolean;
    }>(`/delivery/${id}/deliver`, { token, method: "POST", body });
  },
  deliveryConfirmReturn(
    token: string,
    id: string,
    body?: { actualReturnMeters?: number; note?: string },
  ) {
    return apiFetch<{
      ok: boolean;
      returnedAt: string;
      returnMeters: number;
      totalTravelMeters: number;
    }>(`/delivery/${id}/return`, { token, method: "POST", body: body ?? {} });
  },
  deliveryOptimize(token: string, courierId: string) {
    return apiFetch<DeliveryRoutePlan>(
      `/delivery/courier/${courierId}/optimize`,
      {
        token,
        method: "POST",
      },
    );
  },
  deliveryLocation(token: string) {
    return apiFetch<DeliveryLocation>("/delivery/location", { token });
  },
  deliverySetLocation(token: string, address: string) {
    return apiFetch<{ lat: number; lng: number; addressLabel: string }>(
      "/delivery/location",
      {
        token,
        method: "POST",
        body: { address },
      },
    );
  },
  deliveryCreate(
    token: string,
    body: {
      customerName: string;
      phone?: string;
      address: string;
      lat?: number;
      lng?: number;
      outOfRangeReason?: string;
      items: Array<{ productId: string; qty: number }>;
    },
  ) {
    return apiFetch<{
      id: string;
      code: string;
      totalCents: number;
      deliveryFeeCents: number | null;
      addressLine: string;
    }>("/delivery", {
      token,
      method: "POST",
      body,
    });
  },
  deliveryConfig(token: string) {
    return apiFetch<DeliveryConfig>("/delivery/config", { token });
  },
  deliverySetConfig(token: string, config: DeliveryConfig) {
    return apiFetch<DeliveryConfig>("/delivery/config", {
      token,
      method: "POST",
      body: config,
    });
  },
  deliveryQuote(token: string, address: string) {
    return apiFetch<DeliveryQuote>("/delivery/quote", {
      token,
      method: "POST",
      body: { address },
    });
  },

  /** Cota um ponto JA escolhido — nao re-geocodifica o texto. */
  deliveryQuotePoint(
    token: string,
    address: string,
    point: { lat: number; lng: number },
  ) {
    return apiFetch<DeliveryQuote>("/delivery/quote", {
      token,
      method: "POST",
      body: { address, lat: point.lat, lng: point.lng },
    });
  },

  deliveryAddressSearch(token: string, query: string) {
    return apiFetch<AddressSearchResult>("/delivery/address/search", {
      token,
      method: "POST",
      body: { query },
    });
  },

  setInitiativeConfig(token: string, body: Partial<InitiativeConfig>) {
    return apiFetch<InitiativeConfig>("/brain/initiative/config", {
      token,
      method: "POST",
      body,
    });
  },

  assistantBriefing(token: string) {
    return apiFetch<AssistantBriefing>("/assistant/briefing", { token });
  },

  assistantFeedback(
    token: string,
    body: {
      decisionLogId: string;
      verdict: AiVerdict;
      note?: string;
      statementRef?: string;
    },
  ) {
    return apiFetch<{ id: string }>("/assistant/feedback", {
      method: "POST",
      token,
      body,
    });
  },

  assistantEval(token: string) {
    return apiFetch<AssistantEval>("/assistant/eval", { token });
  },

  assistantLearning(token: string) {
    return apiFetch<AssistantLearning>("/assistant/learning", { token });
  },

  assistantRecommendations(token: string) {
    return apiFetch<AiRecommendationAction[]>("/assistant/recommendations", {
      token,
    });
  },

  applyAssistantRecommendation(token: string, id: string) {
    return apiFetch<{ id: string; status: "APPLIED" }>(
      `/assistant/recommendations/${id}/apply`,
      { method: "POST", token },
    );
  },

  dismissAssistantRecommendation(token: string, id: string) {
    return apiFetch<{ id: string; status: "DISMISSED" }>(
      `/assistant/recommendations/${id}/dismiss`,
      { method: "POST", token },
    );
  },

  assistantChat(
    token: string,
    body: { question: string; history?: ChatMessage[] },
  ) {
    return apiFetch<ChatReply>("/assistant/chat", {
      method: "POST",
      token,
      body,
    });
  },

  assistantChatHistory(token: string) {
    return apiFetch<ChatHistoryItem[]>("/assistant/chat/history", { token });
  },

  autopilotGovernance(token: string) {
    return apiFetch<AutopilotGovernance>("/assistant/autopilot", { token });
  },

  setAutopilot(token: string, body: { actionKey: string; enabled: boolean }) {
    return apiFetch<AutopilotGovernance>("/assistant/autopilot", {
      method: "POST",
      token,
      body,
    });
  },

  emergencyStopAutopilot(token: string) {
    return apiFetch<AutopilotGovernance>(
      "/assistant/autopilot/emergency-stop",
      {
        method: "POST",
        token,
      },
    );
  },

  resumeAutopilotAfterEmergencyStop(token: string) {
    return apiFetch<AutopilotGovernance>(
      "/assistant/autopilot/emergency-stop",
      {
        method: "DELETE",
        token,
      },
    );
  },

  startKitchenTicket(token: string, ticketId: string) {
    return apiFetch<KitchenTicket>(`/kitchen/tickets/${ticketId}/start`, {
      method: "PATCH",
      token,
    });
  },

  markKitchenTicketReady(token: string, ticketId: string) {
    return apiFetch<KitchenTicket>(`/kitchen/tickets/${ticketId}/ready`, {
      method: "PATCH",
      token,
    });
  },

  deliverKitchenTicket(token: string, ticketId: string) {
    return apiFetch<KitchenTicket>(`/kitchen/tickets/${ticketId}/deliver`, {
      method: "PATCH",
      token,
    });
  },

  deliverWaiterTicket(token: string, tableSessionId: string, ticketId: string) {
    return apiFetch<KitchenTicket>(
      `/table-sessions/${tableSessionId}/tickets/${ticketId}/deliver`,
      { method: "PATCH", token },
    );
  },

  markKitchenItemReady(token: string, ticketId: string, itemId: string) {
    return apiFetch<KitchenTicket>(
      `/kitchen/tickets/${ticketId}/items/${itemId}/ready`,
      { method: "PATCH", token },
    );
  },

  barTickets(token: string, query?: ProductionTicketQuery) {
    return apiFetch<KitchenTicket[]>("/bar/tickets", {
      token,
      query,
    });
  },

  startBarTicket(token: string, ticketId: string) {
    return apiFetch<KitchenTicket>(`/bar/tickets/${ticketId}/start`, {
      method: "PATCH",
      token,
    });
  },

  markBarTicketReady(token: string, ticketId: string) {
    return apiFetch<KitchenTicket>(`/bar/tickets/${ticketId}/ready`, {
      method: "PATCH",
      token,
    });
  },

  markBarItemReady(token: string, ticketId: string, itemId: string) {
    return apiFetch<KitchenTicket>(
      `/bar/tickets/${ticketId}/items/${itemId}/ready`,
      { method: "PATCH", token },
    );
  },

  deliverBarTicket(token: string, ticketId: string) {
    return apiFetch<KitchenTicket>(`/bar/tickets/${ticketId}/deliver`, {
      method: "PATCH",
      token,
    });
  },

  bill(token: string, id: string) {
    return apiFetch<Bill>(`/bills/${id}`, { token });
  },

  bills(token: string, query?: BillsQuery) {
    return apiFetch<PaginatedBills>("/bills", { token, query });
  },

  billBySession(token: string, tableSessionId: string) {
    return apiFetch<Bill>(`/bills/session/${tableSessionId}`, {
      token,
    });
  },

  requestBill(
    token: string,
    billId: string,
    body?: {
      note?: string;
    },
  ) {
    return apiFetch<Bill>(`/bills/${billId}/request-payment`, {
      method: "PATCH",
      token,
      body: body ?? {},
    });
  },

  resumeBill(token: string, billId: string) {
    return apiFetch<Bill>(`/bills/${billId}/resume`, {
      method: "PATCH",
      token,
    });
  },

  applyBillDiscount(
    token: string,
    billId: string,
    body: {
      discountCents: number;
      note?: string;
    },
  ) {
    return apiFetch<Bill>(`/bills/${billId}/discount`, {
      method: "PATCH",
      token,
      body,
    });
  },

  splitBill(
    token: string,
    billId: string,
    body:
      | {
          mode: "EQUAL" | "BY_SEAT";
          count: number;
          names?: string[];
        }
      | {
          mode: "BY_ITEM";
          groups: Array<{
            name?: string;
            items: Array<{ billItemId: string; quantity: number }>;
          }>;
        },
  ) {
    return apiFetch<Bill>(`/bills/${billId}/splits`, {
      method: "PUT",
      token,
      body,
    });
  },

  async registerBillPayment(
    token: string,
    billId: string,
    body: {
      method: PaymentMethod;
      amountCents: number;
      note?: string;
      billSplitId?: string;
      /**
       * "Nao ha caixa aberto e eu quero receber assim mesmo — guarde na
       * carteira por este motivo." So surte efeito sem caixa aberto.
       */
      walletReason?: string;
    },
  ) {
    const intent = { billId, ...body };
    const idempotencyKey = await paymentIntentIdempotencyKey(intent);
    try {
      const bill = await apiFetch<Bill>(`/bills/${billId}/payments`, {
        method: "POST",
        token,
        body,
        idempotencyKey,
      });
      return { bill, idempotencyKey };
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      const payload =
        apiError?.payload &&
        typeof apiError.payload === "object" &&
        !Array.isArray(apiError.payload)
          ? (apiError.payload as Record<string, unknown>)
          : null;
      if (apiError && payload?.code === "IDEMPOTENCY_RECONCILED_NO_RETRY") {
        // O backend encerrou explicitamente a intencao sem reexecutar. Libera
        // somente a chave exata desta tentativa; o clique atual continua em
        // erro e uma nova chave nasce apenas em uma acao posterior do usuario.
        await clearPaymentIntentIdempotencyKey(intent, idempotencyKey);
        throw new ApiError(
          "Este pagamento foi reconciliado sem reexecucao. Confira o estado atual da conta e clique novamente somente se ainda precisar registrar o valor.",
          apiError.status,
          apiError.payload,
        );
      }
      throw error;
    }
  },

  async reverseBillPayment(
    token: string,
    billId: string,
    paymentId: string,
    body: {
      kind: "VOID" | "REFUND";
      amountCents: number;
      reason: string;
      providerReference?: string;
    },
  ) {
    const intent = {
      billId,
      method: [
        "PAYMENT_REVERSAL",
        paymentId,
        body.kind,
        body.providerReference?.trim() || "internal",
      ].join(":"),
      amountCents: body.amountCents,
      note: body.reason.trim(),
    };
    const idempotencyKey = await paymentIntentIdempotencyKey(intent);
    const bill = await apiFetch<Bill>(
      `/bills/${billId}/payments/${paymentId}/reversals`,
      {
        method: "POST",
        token,
        body,
        idempotencyKey,
      },
    );
    await clearPaymentIntentIdempotencyKey(intent, idempotencyKey);
    return bill;
  },

  async confirmBillPaymentIntent(
    billId: string,
    body: {
      method: PaymentMethod;
      amountCents: number;
      note?: string;
      billSplitId?: string;
    },
    idempotencyKey: string,
  ) {
    const intent = { billId, ...body };
    await clearPaymentIntentIdempotencyKey(intent, idempotencyKey);
  },

  closeBill(
    token: string,
    billId: string,
    body?: {
      note?: string;
      force?: boolean;
    },
  ) {
    return apiFetch<Bill>(`/bills/${billId}/close`, {
      method: "PATCH",
      token,
      body: body ?? {},
    });
  },

  customers(token: string, query?: QueryParams) {
    return apiFetch<Customer[]>("/customers", { token, query });
  },

  customer(token: string, id: string) {
    return apiFetch<Customer>(`/customers/${id}`, { token });
  },

  customerHistory(token: string, id: string) {
    return apiFetch<CustomerHistory>(`/customers/${id}/history`, { token });
  },

  createCustomer(
    token: string,
    body: {
      name: string;
      phone?: string | null;
      email?: string | null;
      birthDate?: string | null;
      note?: string | null;
      allowDuplicate?: boolean;
    },
  ) {
    return apiFetch<Customer>("/customers", {
      method: "POST",
      token,
      body,
    });
  },

  updateCustomer(
    token: string,
    id: string,
    body: {
      name?: string;
      phone?: string | null;
      email?: string | null;
      birthDate?: string | null;
      status?: CustomerStatus;
    },
  ) {
    return apiFetch<Customer>(`/customers/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  addCustomerNote(
    token: string,
    id: string,
    body: { note: string; isImportant?: boolean },
  ) {
    return apiFetch<CustomerNote>(`/customers/${id}/notes`, {
      method: "POST",
      token,
      body,
    });
  },

  updateCustomerNote(
    token: string,
    id: string,
    noteId: string,
    body: { note?: string; isImportant?: boolean },
  ) {
    return apiFetch<CustomerNote>(`/customers/${id}/notes/${noteId}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  reservations(token: string, query?: QueryParams) {
    return apiFetch<Reservation[]>("/reservations", { token, query });
  },

  createReservation(
    token: string,
    body: {
      customerId?: string | null;
      tableId?: string | null;
      name?: string;
      phone?: string | null;
      partySize: number;
      startsAt: string;
      durationMinutes?: number;
      notes?: string | null;
    },
  ) {
    return apiFetch<Reservation>("/reservations", {
      method: "POST",
      token,
      body,
    });
  },

  updateReservation(
    token: string,
    id: string,
    body: {
      tableId?: string | null;
      name?: string;
      phone?: string | null;
      partySize?: number;
      startsAt?: string;
      durationMinutes?: number;
      notes?: string | null;
    },
  ) {
    return apiFetch<Reservation>(`/reservations/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  reservationTableSuggestions(
    token: string,
    query: { partySize: number; startsAt?: string; durationMinutes?: number },
  ) {
    return apiFetch<TableSuggestion[]>("/reservations/suggestions/tables", {
      token,
      query,
    });
  },

  confirmReservation(token: string, id: string) {
    return apiFetch<Reservation>(`/reservations/${id}/confirm`, {
      method: "PATCH",
      token,
    });
  },

  seatReservation(token: string, id: string, tableId?: string) {
    return apiFetch<{ reservation: Reservation; session: TableSession }>(
      `/reservations/${id}/seat`,
      { method: "PATCH", token, body: tableId ? { tableId } : {} },
    );
  },

  cancelReservation(token: string, id: string) {
    return apiFetch<Reservation>(`/reservations/${id}/cancel`, {
      method: "PATCH",
      token,
    });
  },

  noShowReservation(token: string, id: string) {
    return apiFetch<Reservation>(`/reservations/${id}/no-show`, {
      method: "PATCH",
      token,
    });
  },

  waitlist(token: string, query?: QueryParams) {
    return apiFetch<WaitlistEntry[]>("/waitlist", { token, query });
  },

  createWaitlistEntry(
    token: string,
    body: {
      customerId?: string | null;
      name?: string;
      phone?: string | null;
      partySize: number;
      quotedWaitMinutes?: number | null;
      notes?: string | null;
    },
  ) {
    return apiFetch<WaitlistEntry>("/waitlist", {
      method: "POST",
      token,
      body,
    });
  },

  updateWaitlistEntry(
    token: string,
    id: string,
    body: {
      name?: string;
      phone?: string | null;
      partySize?: number;
      quotedWaitMinutes?: number | null;
      notes?: string | null;
    },
  ) {
    return apiFetch<WaitlistEntry>(`/waitlist/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  callWaitlist(token: string, id: string) {
    return apiFetch<WaitlistEntry>(`/waitlist/${id}/call`, {
      method: "PATCH",
      token,
    });
  },

  seatWaitlist(token: string, id: string, tableId: string) {
    return apiFetch<{ waitlist: WaitlistEntry; session: TableSession }>(
      `/waitlist/${id}/seat`,
      { method: "PATCH", token, body: { tableId } },
    );
  },

  cancelWaitlist(token: string, id: string) {
    return apiFetch<WaitlistEntry>(`/waitlist/${id}/cancel`, {
      method: "PATCH",
      token,
    });
  },

  noShowWaitlist(token: string, id: string) {
    return apiFetch<WaitlistEntry>(`/waitlist/${id}/no-show`, {
      method: "PATCH",
      token,
    });
  },

  adminUsers(token: string) {
    return apiFetch<AdminUser[]>("/users", { token });
  },

  adminUser(token: string, id: string) {
    return apiFetch<AdminUserDetail>(`/users/${id}`, { token });
  },

  createUser(
    token: string,
    body: { name: string; email: string; password: string; roleIds: string[] },
  ) {
    return apiFetch<AdminUserDetail>("/users", { method: "POST", token, body });
  },

  updateUser(
    token: string,
    id: string,
    body: { name?: string; email?: string },
  ) {
    return apiFetch<AdminUserDetail>(`/users/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  setUserActive(token: string, id: string, active: boolean) {
    return apiFetch<AdminUserDetail>(
      `/users/${id}/${active ? "activate" : "deactivate"}`,
      { method: "PATCH", token },
    );
  },

  resetUserPassword(token: string, id: string, newPassword: string) {
    return apiFetch<{ success: boolean }>(`/users/${id}/password`, {
      method: "PATCH",
      token,
      body: { newPassword },
    });
  },

  setUserRoles(token: string, id: string, roleIds: string[]) {
    return apiFetch<AdminUserDetail>(`/users/${id}/roles`, {
      method: "PUT",
      token,
      body: { roleIds },
    });
  },

  adminRoles(token: string) {
    return apiFetch<AdminRole[]>("/roles", { token });
  },

  adminRole(token: string, id: string) {
    return apiFetch<AdminRoleDetail>(`/roles/${id}`, { token });
  },

  createRole(
    token: string,
    body: { name: string; description?: string; permissionIds?: string[] },
  ) {
    return apiFetch<AdminRoleDetail>("/roles", { method: "POST", token, body });
  },

  updateRole(
    token: string,
    id: string,
    body: { name?: string; description?: string },
  ) {
    return apiFetch<AdminRoleDetail>(`/roles/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  setRolePermissions(token: string, id: string, permissionIds: string[]) {
    return apiFetch<AdminRoleDetail>(`/roles/${id}/permissions`, {
      method: "PUT",
      token,
      body: { permissionIds },
    });
  },

  permissions(token: string) {
    return apiFetch<PermissionDef[]>("/permissions", { token });
  },

  operationalAlerts(
    token: string,
    query?: {
      status?: AlertStatus;
      severity?: AlertSeverity;
      module?: AlertModule;
    },
  ) {
    return apiFetch<OperationalAlert[]>("/operational-alerts", {
      token,
      query,
    });
  },
  alertSummary(token: string) {
    return apiFetch<AlertSummary>("/operational-alerts/summary", { token });
  },
  alertContext(token: string, id: string) {
    return apiFetch<OperationalAlertContext>(
      `/operational-alerts/${id}/context`,
      {
        token,
      },
    );
  },
  acknowledgeAlert(token: string, id: string) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/acknowledge`, {
      method: "PATCH",
      token,
    });
  },
  resolveAlert(token: string, id: string) {
    return apiFetch<OperationalAlertResolution>(
      `/operational-alerts/${id}/resolve`,
      {
        method: "PATCH",
        token,
      },
    );
  },
  dismissAlert(token: string, id: string, reason?: string) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/dismiss`, {
      method: "PATCH",
      token,
      body: reason ? { reason } : undefined,
    });
  },
  /** Atribui um responsável (userId) ou remove (null). */
  assignAlert(token: string, id: string, assignedTo: string | null) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/assign`, {
      method: "PATCH",
      token,
      body: { assignedTo },
    });
  },
  /** Adia até o ISO informado (null = retomar agora). */
  snoozeAlert(token: string, id: string, until: string | null) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/snooze`, {
      method: "PATCH",
      token,
      body: { until },
    });
  },
  /** Adiciona/atualiza a observação do operador (string vazia limpa). */
  noteAlert(token: string, id: string, note: string) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/note`, {
      method: "PATCH",
      token,
      body: { note },
    });
  },
  /** Usuários da filial que podem receber a atribuição de uma ocorrência. */
  alertAssignableUsers(token: string) {
    return apiFetch<Array<{ id: string; name: string }>>(
      "/operational-alerts/assignable-users",
      { token },
    );
  },

  reportOverview(token: string, range: ReportRange) {
    return apiFetch<ReportOverview>("/reports/overview", {
      token,
      query: range,
    });
  },
  reportReconciliation(token: string, range: ReportRange) {
    return apiFetch<ReconciliationReport>("/reports/reconciliation", {
      token,
      query: range,
    });
  },
  reportConsistency(token: string) {
    return apiFetch<ConsistencyReport>("/reports/consistency", { token });
  },
  /** Todas as secoes com o MESMO carimbo de tempo — ver `ReportsService.full`. */
  reportFull(token: string, range: ReportRange) {
    return apiFetch<FullReport>("/reports/full", { token, query: range });
  },
  reportPayments(token: string, range: ReportRange) {
    return apiFetch<PaymentsReport>("/reports/payments", {
      token,
      query: range,
    });
  },
  reportProducts(token: string, range: ReportRange) {
    return apiFetch<ProductsReport>("/reports/products", {
      token,
      query: range,
    });
  },
  reportCategories(token: string, range: ReportRange) {
    return apiFetch<CategoriesReport>("/reports/categories", {
      token,
      query: range,
    });
  },
  reportCash(token: string, range: ReportRange) {
    return apiFetch<CashReport>("/reports/cash", { token, query: range });
  },
  reportTables(token: string, range: ReportRange) {
    return apiFetch<TablesReport>("/reports/tables", { token, query: range });
  },
  reportProduction(token: string, range: ReportRange) {
    return apiFetch<ProductionReport>("/reports/production", {
      token,
      query: range,
    });
  },
  reportInventory(token: string, range: ReportRange) {
    return apiFetch<InventoryReport>("/reports/inventory", {
      token,
      query: range,
    });
  },
  reportCustomers(token: string, range: ReportRange) {
    return apiFetch<CustomersReport>("/reports/customers", {
      token,
      query: range,
    });
  },
  reportReservations(token: string, range: ReportRange) {
    return apiFetch<ReservationsReport>("/reports/reservations", {
      token,
      query: range,
    });
  },
  impactCockpit(token: string, range: ReportRange) {
    return apiFetch<ImpactCockpit>("/impact/cockpit", {
      token,
      query: range,
    });
  },

  integrationProviders(token: string) {
    return apiFetch<IntegrationProvider[]>("/integrations/providers", {
      token,
    });
  },
  integrationConnections(token: string) {
    return apiFetch<IntegrationConnection[]>("/integrations/connections", {
      token,
    });
  },
  integrationDataHealth(token: string) {
    return apiFetch<IntegrationDataHealth[]>("/integrations/data-health", {
      token,
    });
  },
  registerIntegrationSecret(token: string, provider: string, secret: string) {
    return apiFetch<{ secretRef: string }>(
      `/integrations/secrets/${encodeURIComponent(provider)}`,
      { method: "POST", token, body: { secret } },
    );
  },
  createIntegrationConnection(
    token: string,
    body: {
      provider: string;
      displayName: string;
      mode: IntegrationMode;
      externalAccountRef?: string;
      secretRef?: string;
      config?: Record<string, unknown>;
    },
  ) {
    return apiFetch<IntegrationConnectionProvisioned>(
      "/integrations/connections",
      { method: "POST", token, body },
    );
  },
  updateIntegrationConnection(
    token: string,
    publicId: string,
    body: {
      displayName?: string;
      externalAccountRef?: string | null;
      secretRef?: string | null;
      config?: Record<string, unknown>;
      status?: "DRAFT" | "PAUSED" | "DISCONNECTED";
    },
  ) {
    return apiFetch<IntegrationConnectionUpdated>(
      `/integrations/connections/${encodeURIComponent(publicId)}`,
      { method: "PATCH", token, body },
    );
  },
  testIntegrationConnection(token: string, publicId: string) {
    return apiFetch<IntegrationHealthResult>(
      `/integrations/connections/${encodeURIComponent(publicId)}/test`,
      { method: "POST", token },
    );
  },
  syncIntegrationConnection(token: string, publicId: string, stream: string) {
    return apiFetch<IntegrationSyncRun>(
      `/integrations/connections/${encodeURIComponent(publicId)}/sync/${encodeURIComponent(stream)}`,
      { method: "POST", token },
    );
  },
  replayIntegrationConnection(
    token: string,
    publicId: string,
    stream: string,
    reason: string,
  ) {
    return apiFetch<IntegrationSyncRun>(
      `/integrations/connections/${encodeURIComponent(publicId)}/replay/${encodeURIComponent(stream)}`,
      {
        method: "POST",
        token,
        body: { confirm: publicId, reason },
      },
    );
  },
  reconcileIntegrationConnection(token: string, publicId: string) {
    return apiFetch<IntegrationReconciliationResult>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconcile`,
      { method: "POST", token },
    );
  },
  integrationRuns(token: string, publicId: string) {
    return apiFetch<IntegrationSyncRun[]>(
      `/integrations/connections/${encodeURIComponent(publicId)}/runs`,
      { token },
    );
  },
  integrationReconciliationIssues(token: string, publicId: string) {
    return apiFetch<IntegrationReconciliationIssue[]>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/issues`,
      { token },
    );
  },
  integrationMappingSuggestions(token: string, publicId: string) {
    return apiFetch<IntegrationMappingSuggestion[]>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/mapping-suggestions`,
      { token },
    );
  },
  applyIntegrationMappingSuggestions(
    token: string,
    publicId: string,
    body: { suggestionIds: string[]; confirm: string; reason: string },
  ) {
    return apiFetch<{
      applied: number;
      assessment: IntegrationReconciliationResult;
    }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/mapping-suggestions/apply`,
      { method: "POST", token, body },
    );
  },
  integrationMappingTargets(token: string, entityType: string, search = "") {
    return apiFetch<IntegrationMappingTarget[]>(
      `/integrations/mapping-targets/${encodeURIComponent(entityType)}`,
      { token, query: search ? { q: search } : undefined },
    );
  },
  mapIntegrationIssue(
    token: string,
    publicId: string,
    issueId: string,
    body: { localEntityId: string; confirm: string; reason: string },
  ) {
    return apiFetch<{
      mapping: {
        id: string;
        externalEntityType: string;
        externalId: string;
        localEntityType: string;
        localEntityId: string;
      };
      assessment: IntegrationReconciliationResult;
    }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/issues/${encodeURIComponent(issueId)}/map`,
      { method: "POST", token, body },
    );
  },

  partnerApplications(token: string) {
    return apiFetch<PartnerApplicationSummary[]>("/partner-applications", {
      token,
    });
  },
  createPartnerApplication(
    token: string,
    body: {
      name: string;
      description?: string;
      branchId?: string;
      credentialName?: string;
      scopes: PartnerScope[];
      environment?: "live" | "test";
      expiresAt?: string;
    },
  ) {
    return apiFetch<{
      application: Omit<PartnerApplicationSummary, "credentials">;
      credential: PartnerCredentialOneTimeSecret;
    }>("/partner-applications", {
      method: "POST",
      token,
      body,
      cache: "no-store",
    });
  },
  createPartnerCredential(
    token: string,
    applicationId: string,
    body: {
      name: string;
      scopes: PartnerScope[];
      environment?: "live" | "test";
      expiresAt?: string;
    },
  ) {
    return apiFetch<PartnerCredentialOneTimeSecret>(
      `/partner-applications/${encodeURIComponent(applicationId)}/credentials`,
      { method: "POST", token, body, cache: "no-store" },
    );
  },
  revokePartnerCredential(
    token: string,
    applicationId: string,
    credentialId: string,
  ) {
    return apiFetch<{ id: string; revokedAt: string }>(
      `/partner-applications/${encodeURIComponent(applicationId)}/credentials/${encodeURIComponent(credentialId)}`,
      { method: "DELETE", token },
    );
  },
  webhookEndpoints(token: string) {
    return apiFetch<WebhookEndpoint[]>("/webhook-endpoints", { token });
  },
  createWebhookEndpoint(
    token: string,
    body: {
      applicationId: string;
      url: string;
      description?: string;
      eventTypes: string[];
    },
  ) {
    return apiFetch<WebhookOneTimeSecret>("/webhook-endpoints", {
      method: "POST",
      token,
      body,
      cache: "no-store",
    });
  },
  webhookDeliveries(
    token: string,
    endpointId: string,
    status?: WebhookDeliveryStatus,
  ) {
    return apiFetch<WebhookDelivery[]>(
      `/webhook-endpoints/${encodeURIComponent(endpointId)}/deliveries`,
      { token, query: { limit: 50, status } },
    );
  },
  updateWebhookEndpoint(
    token: string,
    endpointId: string,
    body: { status?: WebhookEndpointStatus; description?: string },
  ) {
    return apiFetch<
      Pick<
        WebhookEndpoint,
        | "id"
        | "applicationId"
        | "branchId"
        | "url"
        | "description"
        | "status"
        | "signingKeyId"
        | "consecutiveFailures"
        | "disabledAt"
        | "createdAt"
        | "updatedAt"
      >
    >(`/webhook-endpoints/${encodeURIComponent(endpointId)}`, {
      method: "PATCH",
      token,
      body,
    });
  },
  rotateWebhookSigningSecret(token: string, endpointId: string) {
    return apiFetch<WebhookOneTimeSecret>(
      `/webhook-endpoints/${encodeURIComponent(endpointId)}/signing-secret/rotate`,
      { method: "POST", token, cache: "no-store" },
    );
  },
  replayWebhookDelivery(token: string, deliveryId: string) {
    return apiFetch<{ id: string; status: "PENDING" }>(
      `/webhook-endpoints/deliveries/${encodeURIComponent(deliveryId)}/replay`,
      { method: "POST", token },
    );
  },

  commercialEntitlements(token: string) {
    return apiFetch<CommercialEntitlement[]>("/commercial/entitlements", {
      token,
    });
  },
  commercialSubscription(token: string) {
    return apiFetch<CommercialSubscription>("/commercial/subscription", {
      token,
    });
  },
  commercialUsage(token: string) {
    return apiFetch<CommercialUsage>("/commercial/usage", { token });
  },

  onboardingCurrent(token: string) {
    return apiFetch<OnboardingRun | null>("/onboarding/current", { token });
  },
  startOnboarding(token: string, targetAt?: string) {
    return apiFetch<OnboardingRun>("/onboarding/start", {
      method: "POST",
      token,
      body: targetAt ? { targetAt } : {},
    });
  },
  updateOnboardingStep(
    token: string,
    runId: string,
    key: string,
    body: {
      status: OnboardingStepStatus;
      evidence?: unknown;
      blockedReason?: string;
    },
  ) {
    return apiFetch<OnboardingRun>(
      `/onboarding/${encodeURIComponent(runId)}/steps/${encodeURIComponent(key)}`,
      { method: "POST", token, body },
    );
  },
  verifyOnboardingStep(token: string, runId: string, key: string) {
    return apiFetch<OnboardingRun>(
      `/onboarding/${encodeURIComponent(runId)}/steps/${encodeURIComponent(key)}/verify`,
      { method: "POST", token },
    );
  },
  completeOnboarding(token: string, runId: string) {
    return apiFetch<OnboardingRun>(
      `/onboarding/${encodeURIComponent(runId)}/complete`,
      { method: "POST", token },
    );
  },

  branchSettings(token: string) {
    return apiFetch<BranchSettings>("/settings/branch", { token });
  },

  operationalFlags(token: string) {
    return apiFetch<OperationalFlags>("/settings/operational-flags", { token });
  },

  updateBranchSettings(token: string, body: Partial<BranchSettings>) {
    return apiFetch<BranchSettings>("/settings/branch", {
      method: "PATCH",
      token,
      body,
    });
  },

  ingredients(token: string, query?: IngredientsQuery) {
    return apiFetch<IngredientsPage>("/ingredients", { token, query });
  },

  ingredient(token: string, id: string) {
    return apiFetch<IngredientDetail>(`/ingredients/${id}`, { token });
  },

  createIngredient(token: string, body: IngredientInput) {
    return apiFetch<IngredientDetail>("/ingredients", {
      method: "POST",
      token,
      body,
    });
  },

  updateIngredient(
    token: string,
    id: string,
    body: Partial<Omit<IngredientInput, "currentStock">>,
  ) {
    return apiFetch<IngredientDetail>(`/ingredients/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  stockMovements(
    token: string,
    query?: {
      ingredientId?: string;
      type?: StockMovementType;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
    },
  ) {
    return apiFetch<StockMovementsPage>("/stock-movements", { token, query });
  },

  manualStockIn(
    token: string,
    body: {
      ingredientId: string;
      quantity: number;
      unitCostCents?: number;
      reason?: string;
    },
  ) {
    return apiFetch<StockMovement>("/stock-movements/manual-in", {
      method: "POST",
      token,
      body,
    });
  },

  manualStockOut(
    token: string,
    body: {
      ingredientId: string;
      quantity: number;
      reason: string;
    },
  ) {
    return apiFetch<StockMovement>("/stock-movements/manual-out", {
      method: "POST",
      token,
      body,
    });
  },

  adjustStock(
    token: string,
    body: {
      ingredientId: string;
      newQuantity: number;
      reason: string;
    },
  ) {
    return apiFetch<StockMovement>("/stock-movements/adjustment", {
      method: "POST",
      token,
      body,
    });
  },

  createWaste(
    token: string,
    body: {
      ingredientId: string;
      quantity: number;
      reason: WasteReason;
      note?: string;
    },
  ) {
    return apiFetch<IngredientDetail["wasteRecords"][number]>(
      "/stock-movements/waste",
      {
        method: "POST",
        token,
        body,
      },
    );
  },

  productRecipe(token: string, productId: string) {
    return apiFetch<ProductRecipe>(`/products/${productId}/recipe`, { token });
  },

  updateProductRecipe(
    token: string,
    productId: string,
    body: {
      instructions?: string | null;
      items: Array<{ ingredientId: string; quantity: number }>;
    },
  ) {
    return apiFetch<ProductRecipe>(`/products/${productId}/recipe`, {
      method: "PUT",
      token,
      body,
    });
  },

  suppliers(token: string) {
    return apiFetch<Supplier[]>("/suppliers", { token });
  },

  createSupplier(
    token: string,
    body: {
      name: string;
      phone?: string | null;
      email?: string | null;
      document?: string | null;
      notes?: string | null;
      isActive?: boolean;
    },
  ) {
    return apiFetch<Supplier>("/suppliers", {
      method: "POST",
      token,
      body,
    });
  },

  updateSupplier(
    token: string,
    id: string,
    body: Partial<{
      name: string;
      phone: string | null;
      email: string | null;
      document: string | null;
      notes: string | null;
      isActive: boolean;
    }>,
  ) {
    return apiFetch<Supplier>(`/suppliers/${id}`, {
      method: "PATCH",
      token,
      body,
    });
  },

  purchaseOrders(token: string) {
    return apiFetch<PurchaseOrder[]>("/purchase-orders", { token });
  },

  createPurchaseOrder(
    token: string,
    body: {
      supplierId?: string | null;
      notes?: string | null;
      items: Array<{
        ingredientId: string;
        quantity: number;
        unitCostCents: number;
      }>;
    },
  ) {
    return apiFetch<PurchaseOrder>("/purchase-orders", {
      method: "POST",
      token,
      body,
    });
  },

  receivePurchaseOrder(token: string, id: string) {
    return apiFetch<PurchaseOrder>(`/purchase-orders/${id}/receive`, {
      method: "PATCH",
      token,
    });
  },

  cashRegisterCurrent(token: string) {
    return apiFetch<CashRegisterSummary | null>("/cash-registers/current", {
      token,
    });
  },

  cashRegisterUnlinkedPayments(token: string) {
    return apiFetch<UnlinkedPaymentSummary>(
      "/cash-registers/unlinked-payments",
      { token },
    );
  },

  cashRegisterPendingBills(token: string) {
    return apiFetch<PendingBillsSummary>("/cash-registers/pending-bills", {
      token,
    });
  },

  cashWallet(token: string) {
    return apiFetch<CashWalletOverview>("/cash-registers/wallet", { token });
  },

  cashWalletHold(token: string, paymentIds: string[], reason: string) {
    return apiFetch<{ held: number; amountCents: number }>(
      "/cash-registers/wallet/hold",
      { token, method: "POST", body: { paymentIds, reason } },
    );
  },

  /** `entryIds` vazio = leve TUDO que esta na carteira para este caixa. */
  cashWalletSettle(
    token: string,
    cashRegisterId: string,
    entryIds: string[] = [],
  ) {
    return apiFetch<{ count: number; amountCents: number }>(
      "/cash-registers/wallet/settle",
      { token, method: "POST", body: { cashRegisterId, entryIds } },
    );
  },

  cashWalletWithdraw(token: string, entryIds: string[], note: string) {
    return apiFetch<{ withdrawn: number; amountCents: number }>(
      "/cash-registers/wallet/withdraw",
      { token, method: "POST", body: { entryIds, note } },
    );
  },

  linkCashRegisterPayments(
    token: string,
    cashRegisterId: string,
    paymentIds: string[],
  ) {
    return apiFetch<{ linked: number; cashRegisterId: string }>(
      `/cash-registers/${cashRegisterId}/link-payments`,
      { method: "POST", token, body: { paymentIds } },
    );
  },

  markPaymentsReviewedOutside(token: string, paymentIds: string[]) {
    return apiFetch<{ reviewed: number }>(
      "/cash-registers/payments/mark-reviewed-outside",
      { method: "POST", token, body: { paymentIds } },
    );
  },

  ignorePayments(token: string, paymentIds: string[], note: string) {
    return apiFetch<{ ignored: number }>("/cash-registers/payments/ignore", {
      method: "POST",
      token,
      body: { paymentIds, note },
    });
  },

  cashRegisters(
    token: string,
    query?: {
      status?: CashRegisterStatus;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
    },
  ) {
    return apiFetch<Paginated<CashRegisterSummary>>("/cash-registers", {
      token,
      query,
    });
  },

  cashRegister(token: string, id: string) {
    return apiFetch<CashRegisterSummary>(`/cash-registers/${id}`, { token });
  },

  cashRegisterSummary(token: string, id: string) {
    return apiFetch<CashRegisterSummary>(`/cash-registers/${id}/summary`, {
      token,
    });
  },

  openCashRegister(
    token: string,
    body: {
      openingAmountCents: number;
      note?: string;
    },
  ) {
    return apiFetch<CashRegisterSummary>("/cash-registers/open", {
      method: "POST",
      token,
      body,
    });
  },

  createCashMovement(
    token: string,
    cashRegisterId: string,
    body: {
      type: "IN" | "OUT" | "WITHDRAWAL" | "ADJUSTMENT";
      amountCents: number;
      adjustmentDirection?: "IN" | "OUT";
      reason?: string;
      note?: string;
    },
  ) {
    return apiFetch<CashRegisterSummary>(
      `/cash-registers/${cashRegisterId}/movements`,
      {
        method: "POST",
        token,
        body,
      },
    );
  },

  closeCashRegister(
    token: string,
    cashRegisterId: string,
    body: {
      countedCashCents: number;
      note?: string;
      methodConfirmations?: Array<{
        method: PaymentMethod;
        confirmedAmountCents: number;
      }>;
    },
  ) {
    return apiFetch<CashRegisterSummary>(
      `/cash-registers/${cashRegisterId}/close`,
      {
        method: "POST",
        token,
        body,
      },
    );
  },

  shiftCurrent(token: string) {
    return apiFetch<ShiftSummary | null>("/shifts/current", { token });
  },

  shifts(token: string) {
    return apiFetch<ShiftSummary[]>("/shifts", { token });
  },

  openShift(
    token: string,
    body: {
      name?: string;
      note?: string;
    },
  ) {
    return apiFetch<ShiftSummary>("/shifts/open", {
      method: "POST",
      token,
      body,
    });
  },

  closeShift(
    token: string,
    id: string,
    body: {
      note?: string;
      force?: boolean;
    } = {},
  ) {
    return apiFetch<ShiftSummary>(`/shifts/${id}/close`, {
      method: "POST",
      token,
      body,
    });
  },

  dashboardSummary(token: string) {
    return apiFetch<DashboardSummary>("/dashboard/summary", { token });
  },

  auditLogs(token: string, query?: QueryParams) {
    return apiFetch<AuditLog[]>("/audit-logs", { token, query });
  },

  aiInsights(token: string, query?: QueryParams) {
    return apiFetch<AiInsight[]>("/ai/insights", { token, query });
  },

  aiRecommendations(token: string, query?: QueryParams) {
    return apiFetch<AiInsight[]>("/ai/recommendations", {
      token,
      query,
    });
  },

  aiForecast(token: string, query?: QueryParams) {
    return apiFetch<AiInsight[]>("/ai/forecast", {
      token,
      query,
    });
  },

  // A4: escala sugerida a partir do forecast de ocupacao (null = sem forecast).
  aiLaborPlan(token: string) {
    return apiFetch<AiLaborPlan | null>("/assistant/labor-plan", { token });
  },

  // M3: Pix integrado (PagSeguro).
  payments: {
    async createPixCharge(
      token: string,
      billId: string,
      amountCents: number,
      billSplitId?: string,
    ) {
      const intent = {
        billId,
        method: "PIX_CHARGE",
        amountCents,
        billSplitId,
      };
      const idempotencyKey = await paymentIntentIdempotencyKey(intent);
      const charge = await apiFetch<PaymentCharge>(
        `/payments/bills/${billId}/pix-charges`,
        {
          method: "POST",
          token,
          body: { amountCents, billSplitId },
          idempotencyKey,
        },
      );
      await clearPaymentIntentIdempotencyKey(intent, idempotencyKey);
      return charge;
    },
    refreshCharge(token: string, chargeId: string) {
      return apiFetch<PaymentCharge>(`/payments/charges/${chargeId}/refresh`, {
        method: "POST",
        token,
      });
    },
  },

  documents: {
    kitchenTicket(token: string, ticketId: string) {
      return apiFetch<DocumentEnvelope<TicketDocumentData>>(
        `/documents/kitchen-ticket/${ticketId}`,
        { token },
      );
    },

    // M4: bytes ESC/POS do mesmo documento, para impressao termica direta.
    escpos(token: string, path: string) {
      return apiFetch<EscPosDocumentPayload>(`/documents/${path}/escpos`, {
        token,
      });
    },

    barTicket(token: string, ticketId: string) {
      return apiFetch<DocumentEnvelope<TicketDocumentData>>(
        `/documents/bar-ticket/${ticketId}`,
        { token },
      );
    },

    preBill(token: string, billId: string) {
      return apiFetch<DocumentEnvelope<PreBillDocumentData>>(
        `/documents/bills/${billId}/pre-bill`,
        { token },
      );
    },

    finalBill(token: string, billId: string) {
      return apiFetch<DocumentEnvelope<FinalBillDocumentData>>(
        `/documents/bills/${billId}/final-bill`,
        { token },
      );
    },

    paymentReceipt(token: string, paymentId: string) {
      return apiFetch<DocumentEnvelope<PaymentReceiptDocumentData>>(
        `/documents/payments/${paymentId}/receipt`,
        { token },
      );
    },

    cashSummary(token: string, cashRegisterId: string) {
      return apiFetch<DocumentEnvelope<CashSummaryDocumentData>>(
        `/documents/cash-registers/${cashRegisterId}/summary`,
        { token },
      );
    },

    dailyReport(token: string, query?: ReportRange) {
      return apiFetch<DocumentEnvelope<DailyReportDocumentData>>(
        "/documents/reports/daily",
        { token, query },
      );
    },

    purchaseOrder(token: string, id: string) {
      return apiFetch<DocumentEnvelope<PurchaseOrderDocumentData>>(
        `/documents/purchase-orders/${id}`,
        { token },
      );
    },

    logPrint(token: string, body: PrintLogInput) {
      return apiFetch<{ ok: boolean }>("/documents/print-log", {
        method: "POST",
        token,
        body,
      });
    },
  },

  /**
   * Link publico de pedidos. Dois lados: a caixa de entrada (onde um humano
   * aceita ou recusa o que chegou do link) e a configuracao do endereco.
   */
  storefront: {
    inbox(token: string, status?: PublicOrderTicketStatus) {
      return apiFetch<PublicOrderTicket[]>("/v1/storefront/orders", {
        token,
        query: status ? { status } : undefined,
      });
    },

    accept(token: string, ticketId: string) {
      return apiFetch<{ ticketId: string; orderId: string }>(
        `/v1/storefront/orders/${ticketId}/accept`,
        { method: "POST", token },
      );
    },

    reject(token: string, ticketId: string, reason: string) {
      return apiFetch<{ ticketId: string }>(
        `/v1/storefront/orders/${ticketId}/reject`,
        { method: "POST", token, body: { reason } },
      );
    },

    config(token: string) {
      return apiFetch<StorefrontConfig>("/v1/storefront/config", { token });
    },

    claimSlug(token: string, slug: string) {
      return apiFetch<{ slug: string }>("/v1/storefront/config/slug", {
        method: "PUT",
        token,
        body: { slug },
      });
    },

    update(token: string, body: Partial<StorefrontConfigInput>) {
      return apiFetch<StorefrontConfig>("/v1/storefront/config", {
        method: "PUT",
        token,
        body,
      });
    },
  },
};

// ── Link publico de pedidos ────────────────────────────────────────────────

export type PublicOrderTicketStatus =
  | "PENDING_REVIEW"
  | "ACCEPTED"
  | "REJECTED"
  | "EXPIRED";

/** Uma linha do que o cliente montou, com preco CONGELADO no momento do pedido. */
export type PublicOrderSnapshotLine = {
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  note: string | null;
};

export type PublicOrderTicket = {
  id: string;
  status: PublicOrderTicketStatus;
  customerName: string;
  customerPhone: string;
  customerNote: string | null;
  itemsSnapshot: PublicOrderSnapshotLine[];
  subtotalCents: number;
  totalCents: number;
  createdAt: string;
  expiresAt: string;
};

export type StorefrontConfig = {
  enabled: boolean;
  slug: string | null;
  /** Enderecos aposentados: seguem reservados e redirecionam para o atual. */
  retiredSlugs: string[];
  logoUrl: string | null;
  autoAccept: boolean;
  minOrderCents: number;
  prepMinutesMin: number;
  prepMinutesMax: number;
  notice: string | null;
};

export type StorefrontConfigInput = {
  enabled: boolean;
  autoAccept: boolean;
  minOrderCents: number;
  prepMinutesMin: number;
  prepMinutesMax: number;
  notice: string | null;
  logoUrl: string | null;
};
