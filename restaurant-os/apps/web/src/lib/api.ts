import { config } from "./config";
import type {
  SaveStudioLayoutInput,
  StudioPersistenceResponse,
} from "../components/floor-map/salon-studio-persistence";
import type { Regionalization } from "@restaurant-os/money-core";
import i18n from "../i18n";
import {
  clearPaymentIntentIdempotencyKey,
  paymentIntentIdempotencyKey,
} from "./payment-intent-idempotency.js";
import {
  MalformedCursorPageError,
  parseCursorPage,
  type CursorCompatiblePayload,
  type CursorPageEnvelope,
} from "./cursor-page.js";
import { shouldEndSessionAfterRefreshFailure } from "./auth-refresh-policy.js";
import type { EffectiveFeatureFlagsResponse } from "./effective-feature-flags.js";
import {
  ENDPOINT_TIMEOUT_MS,
  endpointClassFor,
  fetchJson,
  HttpRequestFailure,
  type EndpointClass,
  type RuntimeSchema,
} from "./http-contract";
import { apiErrorFromHttpFailure, ApiError } from "./api-error.ts";

export { ApiError } from "./api-error.ts";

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
  signal?: AbortSignal;
  endpointClass?: EndpointClass;
  timeoutMs?: number;
  schema?: RuntimeSchema<unknown>;
};

type MfaStepUpHandler = () => Promise<void>;

export function buildUrl(path: string, query?: QueryParams) {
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
    // 401 aqui e veredito sobre o FATOR, nao access token vencido: repetir
    // depois do refresh nao ajuda e gasta o contador do bloqueio da conta.
    path.startsWith("/auth/mfa/step-up") ||
    // O codigo do gerente no aparelho do caixa: o 401 e do codigo dele.
    path.startsWith("/auth/step-up/approve") ||
    path.startsWith("/auth/mfa/enrollment/confirm") ||
    path.startsWith("/auth/refresh") ||
    path.startsWith("/auth/logout") ||
    path.startsWith("/auth/support/stop")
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

export function csrfHeader(): Record<string, string> {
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

export function tryRefresh(): Promise<boolean> {
  if (refreshBlocked) {
    return Promise.resolve(false);
  }

  if (!refreshPromise) {
    refreshPromise = fetchJson<unknown>(
      buildUrl("/auth/refresh"),
      {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", ...csrfHeader() },
      },
      { timeoutMs: ENDPOINT_TIMEOUT_MS.auth },
    )
      .then((payload) => {
        if (payload && typeof payload === "object" && "csrfToken" in payload) {
          rememberCsrfToken(payload.csrfToken);
        }
        resetAuthSessionState();
        return true;
      })
      .catch((error: unknown) => {
        if (
          error instanceof HttpRequestFailure &&
          shouldEndSessionAfterRefreshFailure(error.status)
        ) {
          refreshBlocked = true;
          notifyAuthExpired();
        }
        return false;
      })
      // Falha de rede ou 5xx nao prova que a credencial morreu. Manter o
      // estado permite tentar novamente quando a conectividade voltar, em vez
      // de expulsar o operador do turno com uma falsa "sessao expirada".
      .catch(() => false)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

/**
 * Exportada para os modulos SOB DEMANDA fazerem as proprias leituras sem
 * crescer o objeto `api`, que viaja no fecho estatico de toda rota do painel:
 * o recibo da corrida (Entregas V3 6.3, `run-receipt-api.ts`) e os paineis
 * da Sinapse buscados por `import()` (8.3).
 */
export async function apiFetch<T>(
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
    // Copy instead of mutating the caller object. Recursive auth/MFA retries
    // receive this resolved copy and therefore replay the exact same command.
    options = { ...options, idempotencyKey: randomRequestKey() };
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.body === undefined
      ? {}
      : { "Content-Type": "application/json" }),
    ...(isUnsafeMethod(method) ? csrfHeader() : {}),
    ...(options.idempotencyKey
      ? { "Idempotency-Key": options.idempotencyKey }
      : {}),
    ...(options.headers ?? {}),
  };

  let data: T;

  try {
    data = await fetchJson<T>(
      buildUrl(path, options.query),
      {
        method,
        headers,
        // Envia/recebe os cookies httpOnly de autenticacao.
        credentials: "include",
        cache: options.cache,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
      },
      {
        timeoutMs:
          options.timeoutMs ??
          ENDPOINT_TIMEOUT_MS[
            options.endpointClass ?? endpointClassFor(path, method)
          ],
        signal: options.signal,
        schema: options.schema as RuntimeSchema<T> | undefined,
      },
    );
  } catch (error) {
    if (!(error instanceof HttpRequestFailure)) throw error;

    // Access token expirado: tenta renovar uma vez via refresh cookie e repete.
    if (error.status === 401 && !retried && !isAuthFlowPath(path)) {
      const refreshed = await tryRefresh();
      if (refreshed) {
        return apiFetch<T>(path, options, true, stepUpRetried);
      }
    }

    const failurePayload = error.payload;
    if (
      error.status === 403 &&
      failurePayload !== null &&
      typeof failurePayload === "object" &&
      "code" in failurePayload &&
      failurePayload.code === "MFA_STEP_UP_REQUIRED" &&
      !stepUpRetried &&
      path !== "/auth/mfa/step-up" &&
      mfaStepUpHandler
    ) {
      await mfaStepUpHandler();
      return apiFetch<T>(path, options, retried, true);
    }

    const rawMessage =
      failurePayload !== null && typeof failurePayload === "object"
        ? "message" in failurePayload
          ? failurePayload.message
          : "error" in failurePayload
            ? failurePayload.error
            : null
        : null;
    const fallbackMessage =
      error.kind === "network"
        ? i18n.t("api.errors.network")
        : error.kind === "timeout"
          ? i18n.t("api.errors.timeout")
          : error.kind === "malformed"
            ? i18n.t("api.errors.malformed")
            : error.kind === "unavailable"
              ? i18n.t("api.errors.unavailable")
              : i18n.t("api.errors.http", { status: error.status, path });
    const message = Array.isArray(rawMessage)
      ? rawMessage.join(", ")
      : rawMessage == null
        ? fallbackMessage
        : String(rawMessage);

    throw apiErrorFromHttpFailure(message, error);
  }

  if (data && typeof data === "object" && "csrfToken" in data) {
    rememberCsrfToken(data.csrfToken);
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
  // Pix que caiu no gateway, nao na chave da casa: nasce da cobranca
  // integrada, nunca de uma escolha do operador — por isso aparece nos
  // rotulos e nos relatorios, e em nenhuma lista de "registrar pagamento".
  | "PIX_ONLINE"
  // Cartao cobrado no link, nao na maquininha da casa. Como o Pix online,
  // nasce da cobranca integrada e nunca de uma escolha do operador — aparece
  // em rotulo e relatorio, e em nenhuma lista de "registrar pagamento".
  | "CARD_ONLINE"
  // Cartao encostado na maquininha DA CASA, mas cobrado pelo sistema: a ordem
  // saiu do MaWall e o dinheiro caiu na conta Mercado Pago da filial. Nao e
  // `CREDIT_MACHINE`/`DEBIT_MACHINE` — aqueles sao a maquininha de outra
  // adquirente, digitados a mao, e o dono os confere no extrato dela. Nao e
  // `CARD_ONLINE` — aquele nunca encostou em aparelho nenhum. Sao tres origens
  // de dinheiro com tres conferencias diferentes, e por isso tres nomes.
  //
  // Sao DOIS e nao um porque debito liquida em D+1 e credito em D+30 (ou por
  // parcela): um nome so somaria dinheiro que ja esta na conta com dinheiro
  // que o provedor ainda deve.
  //
  // Como o Pix online e o cartao do link, nascem de uma cobranca integrada e
  // nunca de uma escolha do operador — aparecem em rotulo e relatorio, e em
  // nenhuma lista de "registrar pagamento".
  | "CARD_TERMINAL_CREDIT"
  | "CARD_TERMINAL_DEBIT"
  // Dinheiro que o MARKETPLACE ja recebeu (pedido pre-pago do parceiro): entra
  // no faturamento do dia, mas nunca na maquininha nem no Pix da casa. O
  // servidor sempre o contou no resumo do caixa, mas o tipo do painel nao o
  // conhecia, e a visao geral somava um total que a lista nao explicava.
  | "CHANNEL_PREPAID"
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

/**
 * Duas respostas possiveis, e o booleano e o que separa uma da outra.
 *
 * `accepted: false` nao e erro: e o servidor dizendo que nao existe canal de
 * envio, portanto ninguem recebera e-mail nenhum. Antes de 15/08/2026 o tipo so
 * tinha o ramo `true` e a tela prometia o envio sempre — inclusive em producao,
 * onde nada era enviado. A uniao obriga quem consome a decidir qual das duas
 * frases mostrar.
 */
export type PasswordResetRequestResult =
  | {
      accepted: true;
      message: string;
      previewUrl?: string;
      expiresAt?: string;
    }
  | {
      accepted: false;
      code: "PASSWORD_RESET_EMAIL_UNAVAILABLE";
      message: string;
    };

export type OneTimeActionLink = {
  success: true;
  email: string;
  expiresAt: string;
  actionUrl: string;
  /** Presente desde 29/08/2026: o aviso ao titular tambem sai por aqui. */
  notice?: PlatformNotice;
};

/**
 * DESFECHO DECLARADO DO AVISO AO TITULAR.
 *
 * Sete estados, e sete e o numero certo: so `SENT` autoriza a tela a dizer
 * "avisamos". Achatar os outros seis num booleano faria a plataforma afirmar um
 * e-mail que nao saiu — a mesma familia de mentira do "Marcar resolvida" que
 * comemorava sobre `{resolved:false}`.
 */
export type PlatformNoticeStatus =
  | "SENT"
  | "FAILED"
  | "SKIPPED_DISABLED"
  | "SUPPRESSED"
  | "DEDUPLICATED"
  | "IN_FLIGHT"
  | "SUPERSEDED";

export type PlatformNotice = {
  status: PlatformNoticeStatus;
  recipient: string;
};

/**
 * Resposta de `POST /platform/users/:id/password`. A senha NAO volta.
 *
 * `hadOwnCredential` e o campo que muda o que a tela precisa dizer: `false` e
 * entregar a primeira credencial a quem nunca entrou; `true` e TOMAR a conta de
 * alguem que ja estava dentro — a pessoa foi desconectada e avisada. As duas
 * acoes tem a mesma chamada e consequencias completamente diferentes.
 */
export type PlatformPasswordChange = {
  success: boolean;
  userId: string;
  email: string;
  tenantId: string;
  hadOwnCredential: boolean;
  requireChange: boolean;
  changedAt: string;
  notice: PlatformNotice;
};

/**
 * Retrato da fila de falhas para a tela — `GET
 * /platform/background-jobs/dead-letter/summary`.
 *
 * Ele existe porque a lista administrativa devolve no maximo 100 envelopes e
 * nunca disse quantos sao: em 29/08/2026 mediu-se uma fila de 71.024 que o
 * painel exibia como "100". `total` e a fila real; `scanExhausted` diz se os
 * numeros derivados sao exatos ou um PISO.
 */
export type PlatformDeadLetterSummary = {
  measuredAt: string;
  total: number;
  scannedEnvelopes: number;
  scanExhausted: boolean;
  groups: number;
  automaticGroups: number;
  awaitingHumanGroups: number;
  awaitingHumanReasons: Record<string, number>;
  oldestAwaitingHumanAt: string | null;
  newestAwaitingHumanAt: string | null;
  byJob: Record<string, { envelopes: number; groups: number }>;
  automatic: { enabled: boolean; reason: string | null };
  classifierHorizon: { maxSlotAgeMs: number; maxReplayAgeMs: number };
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
  /**
   * Recorte do produto que este usuario enxerga — NAO e autoridade.
   *
   * Opcional de proposito: um backend anterior a este campo simplesmente nao o
   * manda, e `undefined` cai no comportamento de sempre (FULL). A navegacao
   * final e a INTERSECAO desta visao com `permissions`, entao ela nunca revela
   * secao que o RBAC ja nao liberava.
   */
  operationalView?: OperationalView;
  /**
   * A SENHA EM USO FOI ENTREGUE PELA PLATAFORMA E AINDA E DELA.
   *
   * `true` enquanto o titular nao escolheu a propria credencial. Vem do login E
   * do `GET /auth/me` — os dois, e isso nao e redundancia: uma tela que so
   * lesse a resposta do login perderia o aviso no primeiro F5, justamente na
   * sessao em que a senha ainda e a que o operador digitou.
   *
   * Opcional porque um backend anterior a este campo simplesmente nao o manda,
   * e `undefined` precisa cair no comportamento de sempre — travar a operacao
   * inteira por causa de um campo ausente seria falhar FECHADO num sinal que
   * nao e de autoridade.
   */
  mustChangePassword?: boolean;
  isSuperAdmin?: boolean;
  supportSession?: {
    id: string;
    actorUserId: string;
    subjectUserId: string;
    subjectName: string;
    subjectEmail: string;
    ticketId: string;
    expiresAt: string;
    scope: "READ_ONLY";
  };
};

/** FULL = o produto inteiro. STREET = quem vende na rua, sem salao nem mesa. */
export type OperationalView = "FULL" | "STREET";

export type PlatformTenant = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  _count: { users: number; branches: number };
};

/**
 * DESFECHO DECLARADO DO ROLLBACK DE PROVISIONAMENTO.
 *
 * Os tres campos existem porque os tres desfechos sao DIFERENTES e a tela nao
 * pode dizer a mesma frase para todos:
 *
 *  - `alreadyRolledBack: true` — outra pessoa (ou outra aba) ja desfez. Nada
 *    foi apagado agora, e `deleted` vem `null`. Comemorar "removido" aqui
 *    seria atribuir a quem clicou um estrago que ele nao fez.
 *  - `deleted: null` com `alreadyRolledBack: false` — RECONCILIACAO: o tenant
 *    ja nao existia por outro caminho e o registro do run foi apenas fechado.
 *  - `deleted` com numeros — a remocao real, e os numeros sao o que o operador
 *    confere: quantos usuarios, filiais, runs e assinaturas sairam.
 */
export type PlatformProvisionRollback = {
  onboardingRunId: string;
  tenantId: string;
  status: string;
  rolledBackAt: string | null;
  alreadyRolledBack: boolean;
  deleted: {
    users: number;
    onboardingRuns: number;
    subscriptions: number;
    branches: number;
  } | null;
};

export type BackgroundDeadLetterDiscardCategory =
  | "DEPLOYMENT_VERSION_SKEW"
  | "OBSOLETE_JOB"
  | "INVALID_LEGACY_ENVELOPE"
  | "OPERATOR_CONFIRMED_NO_REPLAY";

export type BackgroundDeadLetterClassification =
  "REPLAY_SAFE" | "POISON" | "EXPIRED";

/**
 * Veredito do classificador da DLQ, calculado NO SERVIDOR pelas mesmas 7 regras
 * que a campanha de drenagem usa. A tela nunca reimplementa a classificacao —
 * duas copias divergem, e o dia da divergencia e o dia do descarte errado.
 * `severity` vem junto para que a tela escolha o pior veredito de um grupo sem
 * uma segunda copia da ordem de severidade.
 */
export type BackgroundDeadLetterVerdict = {
  classification: BackgroundDeadLetterClassification;
  rule: string;
  reason: string;
  recommendedAction: "redrive" | "discard" | "quarantine";
  suggestedDiscardCategory: BackgroundDeadLetterDiscardCategory | null;
  severity: number;
};

export type PlatformBackgroundDeadLetter = {
  id: string | null;
  state: string;
  actionable: boolean;
  queuedAt: string;
  verdict: BackgroundDeadLetterVerdict;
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
    verdict: BackgroundDeadLetterVerdict;
  }>;
  /** O mais severo do grupo: resolver o grupo age sobre todos os envelopes. */
  groupVerdict: BackgroundDeadLetterVerdict | null;
  /** A regua que produziu o veredito, para "expirado" ter referencia na tela. */
  classifierHorizon: { maxSlotAgeMs: number; maxReplayAgeMs: number };
  discardEnabled: boolean;
  redriveEnabled: boolean;
  confirmation: string;
  redriveConfirmation: string;
};

export type BackgroundDeadLetterRedriveResult = {
  redriven: true;
  alreadyResolved: boolean;
  resolutionId: string;
  sourceJobName: string | null;
  redriveJobId: string | null;
  resolvedEnvelopeCount: number;
  removedDeadLetterCount: number;
  removedSourceCount: number;
  queuedAt: string;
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
  /** Recorte de tela do usuario; ausente em backend antigo = FULL. */
  operationalView?: OperationalView;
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
    | "integrations"
    | "alerts"
    /** O Cardapio: ligar a praca de um pedido que ficou sem comanda. */
    | "menu"
    /**
     * A Tela de Tudo com o pedido em foco: o pronto que passou do prazo sem
     * confirmacao (ORDER_READY_OVERDUE, pronto pelo tempo, 15/11/2026).
     */
    | "tudo"
    /** A ocorrencia da entrega na Central (Entregas V3 4.8). */
    | "delivery";
  entity: string | null;
  entityId: string | null;
  label: string;
  date?: string;
  /** `/app/delivery?run=<corrida>&incident=<ocorrencia>` (4.8). */
  href?: string;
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
  // Torre de controle: responsavel, adiamento, nota, motivo/auto da resolucao.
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

export type CursorPage<T> = CursorPageEnvelope<T>;

/**
 * Adapta o defeito de forma da fronteira de cursor ao erro de transporte.
 *
 * O que mudou: um envelope irreconhecivel deixou de virar
 * `ApiError("Invalid cursor response", 502)`. Aquele 502 era FABRICADO no
 * cliente — nenhum gateway respondeu isso — e, por `kindForHttpStatus(502)`,
 * carimbava kind "unavailable": a tela prometia indisponibilidade transitoria
 * ("tente de novo") para um defeito deterministico de contrato, que responde
 * igual em toda tentativa. Agora o erro carrega o status REAL da resposta
 * (200), kind "malformed", code "cursor_shape_mismatch" e o schemaId
 * diagnosticavel, alem da mensagem traduzida de resposta incompativel em vez
 * do literal em ingles que vazava para o operador.
 */
function normalizeCursorPage<T>(
  payload: CursorCompatiblePayload<T>,
): CursorPage<T> {
  try {
    return parseCursorPage<T>(payload);
  } catch (error) {
    if (!(error instanceof MalformedCursorPageError)) throw error;
    throw new ApiError(
      i18n.t("api.errors.malformed"),
      error.status,
      error.payload,
      error.kind,
      error.code,
      null,
      error.schemaId,
    );
  }
}

export type CursorQuery = {
  pagination: "cursor";
  limit?: number;
  cursor?: string;
};

export type IntegrationProviderCapability =
  | "orders"
  | "store"
  | "catalog"
  | "reviews"
  | "finance"
  | "activity"
  | "health"
  | "settings";

export type IntegrationProviderSetupField = {
  key: string;
  label: string;
  type: "text" | "secret" | "select" | "multiline";
  required: boolean;
  configTarget: "config" | "secret";
  options?: Array<{ value: string; label: string }>;
};

export type IntegrationProvider = {
  provider: string;
  displayName: string;
  contractVersion: number;
  supportedVersions: number[];
  streams: string[];
  baselineStreams: string[];
  mode: IntegrationMode;
  capabilities: IntegrationProviderCapability[];
  setupSchema: {
    version: 1;
    fields: IntegrationProviderSetupField[];
  };
};

export type IntegrationConnection = {
  publicId: string;
  brandId?: string | null;
  hasSecret?: boolean;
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
  /**
   * Ultimo "Verificar acesso" do iFood, resumido pelo servidor (26/09/2026):
   * `MODULE_REFUSED` = o token saiu, mas o iFood nao liberou a consulta de
   * lojas (modulo Merchant, 403/404); a conexao fica em rascunho e so o grant
   * com a confirmacao do dono a libera. Opcional: backend anterior nao manda.
   */
  merchantProbe?:
    "OWNED" | "MODULE_REFUSED" | "NOT_OWNED" | "FAILED" | "UNKNOWN";
  /**
   * Primeira leitura de eventos do iFood com sucesso (200/204) depois de um
   * grant com a confirmacao do dono; `null` antes disso. E a prova de que a
   * loja autorizou o MaWall quando o iFood nao deixa consultar a loja.
   */
  merchantAuthorizationConfirmedAt?: string | null;
  /**
   * Espelho do config editavel da conexao, em basis points inteiros
   * (1250 = 12,5%) — estimativas configuradas, congeladas por pedido na
   * materializacao; ausente = "nao configurada" (nunca 0). Opcional porque
   * conexoes antigas e outros providers nao tem.
   *
   * `commissionBps` = comissao quando O RESTAURANTE entrega;
   * `commissionBpsIfoodDelivery` = comissao quando o IFOOD entrega;
   * `paymentFeeBps` = taxa de pagamento online, so em pedido prepaid.
   */
  config?: {
    merchantId?: string;
    clientId?: string;
    onboardingMode?: "MAWALL";
    commissionBps?: number | null;
    commissionBpsIfoodDelivery?: number | null;
    paymentFeeBps?: number | null;
    /** URL do Widget oficial do iFood; so existe se o Portal configurar. */
    widgetUrl?: string | null;
    /**
     * Aceite automatico de pedido de canal: aceita e envia para producao
     * sozinho assim que o pedido materializa, pelo MESMO pipeline do aceite
     * humano. Ausente/null = desligado — o padrao e um humano decidir.
     */
    autoAcceptOrders?: boolean | null;
  } | null;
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

export type IntegrationInboundReceipt = {
  id: string;
  providerEventId: string;
  source: string;
  status: string;
  attempts: number;
  errorCode: string | null;
  receivedAt: string;
  processedAt: string | null;
  updatedAt: string;
};

export type IntegrationProviderCommand = {
  id: string;
  merchantRef: string | null;
  externalId: string | null;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  lastErrorAt: string | null;
  nextAttemptAt: string | null;
  providerRef: string | null;
  respondedAt: string | null;
  abandonReason: string | null;
  requestedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CatalogUncertainCommand = {
  id: string;
  type: string;
  externalId: string;
  merchantRef: string;
  executionRevision: number | null;
  updatedAt: string;
  createdAt: string;
  lastError: string | null;
  providerRef: string | null;
};

export type CatalogCommandResolutionInput = {
  confirm: string;
  expectedUpdatedAt: string;
  expectedExecutionRevision: number;
  expectedCommandRevision: number | null;
  merchantRef: string;
  outcome: "APPLIED" | "NOT_APPLIED";
  reason: string;
  evidence: string;
  finalityConfirmed: true;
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
  /**
   * Evidencia da pendencia, gravada pela sincronizacao.
   *
   * Para produto de marketplace e o que torna a pendencia ACIONAVEL: sem o
   * nome, a tela mostra so um codigo como "3397" e nao ha como o operador
   * saber que produto local escolher.
   */
  expected?: {
    productName?: string;
    mappableByReference?: boolean;
    /*
     * A partir daqui, o que a CONFERENCIA DE CARDAPIO grava (issueTypes
     * `CATALOG_*`). Campos proprios e nao reaproveitamento de `productName`:
     * ali o nome e do item DO PARCEIRO (e vira `externalNameKey` do vinculo),
     * aqui e o nome do produto DAQUI, que e o lado que o operador reconhece.
     */
    /** Nome do produto local, quando a escada de identidade casou. */
    localProductName?: string;
    /** O preco que a casa espera ver publicado neste canal, em centavos. */
    priceCents?: number;
    /** De onde veio esse numero. `HOUSE_PRICE` = o preco do salao esta vazando. */
    priceSource?: CatalogPriceSource;
    /** Nome que a casa cadastrou. Comparado LITERALMENTE com o do parceiro. */
    name?: string;
    /** `isActive && isAvailable` aqui. */
    sellable?: boolean;
    isActive?: boolean;
    isAvailable?: boolean;
  } | null;
  actual?: {
    externalOrderId?: string;
    quantity?: number;
    /** O que esta PUBLICADO no parceiro — o outro lado de cada campo acima. */
    priceCents?: number;
    name?: string;
    sellable?: boolean;
    status?: string;
    /** Pendencia de praca do pedido de canal: uma linha por produto desviado. */
    items?: Array<{ productName: string; toStationName: string | null }>;
  } | null;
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

/**
 * "Loja no iFood": estado, pausas e horarios da loja DO PARCEIRO, lidos ao
 * vivo por conexao. Shapes TOLERANTES de proposito — o payload e do iFood e
 * muda sem avisar; o backend normaliza o essencial e descarta o resto.
 *
 * Quando o parceiro nao responde, os endpoints devolvem
 * `{ unavailable: true, reason }` em vez de 500: indisponibilidade e um
 * ESTADO da tela, nunca uma tela quebrada.
 */
export type MerchantUnavailable = { unavailable: true; reason: string };

export type MerchantStatusState =
  "OK" | "WARNING" | "CLOSED" | "ERROR" | "UNAVAILABLE";

export type MerchantStatusValidation = {
  /** Ex.: is-connected, opening-hours, delivery-area — traduzidos na tela. */
  id: string;
  state: string;
  message?: string | null;
};

export type MerchantStatus = {
  /** Operacao da loja (delivery/takeout/indoor). */
  operation: string;
  salesChannel?: string | null;
  state: MerchantStatusState;
  validations: MerchantStatusValidation[];
  /**
   * A loja esta ACEITANDO PEDIDO agora, NESTA operacao (29/08/2026).
   *
   * Criterio literal do checklist Merchant do iFood: loja ABERTA responde
   * `state OK|WARNING` com `available: true`; loja FECHADA responde
   * `state CLOSED` com `available: false`. E a resposta de "da para pedir?",
   * que o `state` sozinho nao da: o `state` conta a SITUACAO e as
   * `validations` contam o PORQUE.
   *
   * TRES estados: `true`, `false` e ausente/`null` = "o iFood nao informou".
   * A tela mostra os tres separados — ler ausencia como `false` anunciaria
   * uma loja fechada que ninguem fechou.
   */
  available?: boolean | null;
  /**
   * `false` num estado fechado = fechamento por PENALIDADE do iFood: NAO
   * reabre pela API, so pelo Portal do Parceiro.
   *
   * O sinal vive AQUI, na operacao — e o unico lugar onde o parceiro o emite.
   * A lista de pausas nunca o traz (o adapter monta id/description/start/end),
   * entao um aviso lido de `pause.reopenable` fica morto para sempre: o botao
   * "Reabrir agora" continua na tela e cada clique volta com erro generico,
   * sem nunca dizer que so o Portal do Parceiro resolve.
   */
  reopenable?: boolean | null;
};

export type MerchantInterruption = {
  id: string;
  description: string;
  /**
   * ISO do parceiro ou `null` (ele omite o campo as vezes). Nunca formatar
   * sem checar: `Intl.DateTimeFormat().format(new Date(null))` LANCA
   * RangeError e derruba o painel inteiro no meio do render.
   */
  start: string | null;
  end: string | null;
  /**
   * `false` = pausa aplicada PELO iFood (penalidade automatica): nao reabre
   * via API, so expira. Ausente = pausa nossa, reabre com o DELETE.
   */
  reopenable?: boolean | null;
};

export type OpeningHoursDayOfWeek =
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY"
  | "SUNDAY";

export type OpeningHoursShift = {
  dayOfWeek: OpeningHoursDayOfWeek;
  /** "HH:MM:SS" no fuso da loja. */
  start: string;
  /** Duracao em MINUTOS. Dia sem turno no PUT = loja FECHADA nesse dia. */
  duration: number;
};

export type MerchantOpeningHours = {
  storeId?: string | null;
  shifts: OpeningHoursShift[];
};

/**
 * "Uso da API do iFood": o que a politica de uso indevido do parceiro mede
 * nas ultimas 24 h, visto do nosso lado (gravador por conexao, mesclado
 * entre processos). Espelho de `IfoodMisuseSnapshot` +
 * `IfoodMisuseReport` do backend (services/api/src/integrations/
 * ifood-misuse-metrics.ts e .service.ts).
 *
 * `sampled: false` = nenhuma chamada na janela (conexao parada ou processo
 * recem-subido sem espelho) — e um ESTADO da tela, nao um retrato zerado.
 */
export type IfoodEndpointFamily =
  | "polling"
  | "ack"
  | "order-detail"
  | "confirm"
  | "startPreparation"
  | "readyToPickup"
  | "dispatch"
  | "requestCancellation"
  | "merchants"
  | "merchant-status"
  | "interruptions"
  | "catalog"
  | "financial"
  | "other"
  | "opening-hours"
  | "token";

export type IfoodMisuseFamilyStats = {
  requests: number;
  ok: number;
  errors4xx: number;
  errors5xx: number;
  /** 400 e 403 sao infracoes NOMEADAS pela politica, e nao 4xx generico. */
  status400: number;
  status401: number;
  status403: number;
  status404: number;
  status429: number;
  transportFailures: number;
  /** `null` = sem resposta do parceiro na janela. */
  errorRatePct: number | null;
  /** `null` = a politica nao mede taxa nesta familia. */
  thresholdPct: number | null;
  /** Faixa de aviso (70% do limite); `null` onde nao ha limite. */
  warnThresholdPct: number | null;
  violated: boolean;
  /** Passou do aviso e ainda nao do limite. */
  warned: boolean;
};

export type IfoodMisuseViolation =
  | {
      type: "ERROR_RATE_ENDPOINT";
      family: IfoodEndpointFamily;
      ratePct: number;
      thresholdPct: number;
      requests: number;
      errors: number;
    }
  | {
      type: "ACK_RATIO_LOW";
      ratioPct: number;
      thresholdPct: number;
      received: number;
      acknowledged: number;
    }
  | {
      type: "ORDER_DETAIL_OVERREAD";
      orders: number;
      maxReads: number;
      limit: number;
    }
  | {
      type: "POLLING_TOO_FAST";
      minIntervalMs: number;
      limitMs: number;
      fastIntervals: number;
    }
  | { type: "INACTIVITY"; lastActivityAtMs: number | null; limitMs: number };

export type IfoodMisuseViolationType = IfoodMisuseViolation["type"];

/**
 * AVISO: ainda NAO e infracao. Ou chega antes do limite da politica (70% do
 * caminho, ack em 97%, inatividade aos 60 dias), ou vem do criterio de
 * homologacao do modulo Shipping — polling falhando seguido e token sem
 * renovar. Lista separada de `violations` de proposito: a tela nao pode dizer
 * "fora da politica" para quem ainda esta dentro.
 */
export type IfoodMisuseWarning =
  | {
      type: "ERROR_RATE_NEAR_LIMIT";
      family: IfoodEndpointFamily;
      ratePct: number;
      warnThresholdPct: number;
      thresholdPct: number;
      requests: number;
      errors: number;
    }
  | {
      type: "ACK_RATIO_NEAR_LIMIT";
      ratioPct: number;
      warnThresholdPct: number;
      thresholdPct: number;
      received: number;
      acknowledged: number;
    }
  | {
      type: "INACTIVITY_NEAR";
      lastActivityAtMs: number | null;
      warnLimitMs: number;
      limitMs: number;
    }
  | {
      type: "POLLING_FAILURE_STREAK";
      consecutiveFailures: number;
      limit: number;
      lastStatus: number;
    }
  | {
      type: "TOKEN_REFRESH_FAILING";
      consecutiveFailures: number;
      failures: number;
      requests: number;
      lastStatus: number;
    };

export type IfoodMisuseWarningType = IfoodMisuseWarning["type"];

export type IfoodMisuseReport = {
  connectionId: string;
  observedAtMs: number;
  windowMs: number;
  sampled: boolean;
  firstSampleAtMs: number | null;
  lastActivityAtMs: number | null;
  totals: {
    requests: number;
    errors4xx: number;
    errors5xx: number;
    transportFailures: number;
  };
  families: Record<IfoodEndpointFamily, IfoodMisuseFamilyStats>;
  ack: {
    eventsReceived: number;
    eventsAcknowledged: number;
    ratioPct: number | null;
    redeliveredEvents: number;
  };
  orderDetail: {
    orders: number;
    reads: number;
    overReadOrders: number;
    maxReadsPerOrder: number;
    topOrders: Array<{ orderId: string; reads: number }>;
  };
  polling: {
    requests: number;
    lastAtMs: number | null;
    minIntervalMs: number | null;
    fastIntervals: number;
    /** Falhas seguidas ATE AGORA; um polling bom zera. */
    consecutiveFailures: number;
    maxConsecutiveFailures: number;
    lastFailureStatus: number | null;
  };
  /** `POST /oauth/token`: sem isto a falta de renovacao era invisivel. */
  token: {
    requests: number;
    failures: number;
    consecutiveFailures: number;
    lastFailureStatus: number | null;
    lastSuccessAtMs: number | null;
  };
  violations: IfoodMisuseViolation[];
  warnings: IfoodMisuseWarning[];
  thresholds: {
    errorRatePctByFamily: Partial<Record<IfoodEndpointFamily, number>>;
    errorRateWarnPctByFamily: Partial<Record<IfoodEndpointFamily, number>>;
    minRequestsForErrorRate: number;
    ackRatioMinPct: number;
    ackRatioWarnPct: number;
    minEventsForAckRatio: number;
    orderDetailMaxReads: number;
    pollingMinIntervalMs: number;
    pollingFastIntervalsTolerated: number;
    pollingFailureStreakTolerated: number;
    tokenFailureStreakTolerated: number;
    inactivityMs: number;
    inactivityWarnMs: number;
  };
  /** De quantos processos as amostras vieram; `configured: false` = sem Redis. */
  mirror: { configured: boolean; processes: number; error: string | null };
};

/**
 * O total do APLICATIVO (Client ID), somando as conexoes do tenant que
 * compartilham a credencial — que e a unidade em que o iFood pune: o nivel
 * III do bloqueio tira TODOS os merchants do aplicativo do ar.
 *
 * `applicationRef` NUNCA e o Client ID: e a impressao digital irreversivel.
 */
export type IfoodApplicationMisuseReport = Omit<
  IfoodMisuseReport,
  "connectionId"
> & {
  applicationRef: string;
  connectionIds: string[];
};

export type IfoodMisuseResponse = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: string;
    lastSuccessfulSyncAt: string | null;
  };
  /** `false` = provedor sem politica de uso indevido medida (nao e iFood). */
  supported: boolean;
  report: IfoodMisuseReport | null;
  /** `null` quando o Client ID desta conexao nao e compartilhado. */
  application: {
    ref: string;
    connections: number;
    report: IfoodApplicationMisuseReport;
  } | null;
};

/**
 * "Cadastro no iFood" (checklist Merchant, item 1): o que o parceiro tem da
 * loja — nome, razao social, operacoes declaradas e endereco — mais a lista
 * do que a credencial enxerga. Shapes da DOC PUBLICA do iFood, ainda NAO
 * confirmados por sonda: todo campo alem do `id` e nullable e a tela so
 * mostra o que veio.
 */
export type MerchantListing = {
  id: string;
  name: string | null;
  corporateName: string | null;
};

/**
 * Financeiro do canal lido do PARCEIRO (Financial v3), por conexao. Os tipos
 * espelham `channel-finance.service.ts` (contrato em
 * `channel-finance-contract.test.mjs`). Dinheiro em CENTAVOS com sinal: o
 * parceiro grava debito negativo (comissao -7.18) e credito positivo.
 */
export type ChannelFinanceUnavailable = {
  unavailable: true;
  reason: string;
  detail: string | null;
};

export type ChannelFinanceRange = { beginDate: string; endDate: string };

export type ChannelFinanceSale = {
  id: string;
  shortId: string | null;
  createdAt: string | null;
  type: string | null;
  category: string | null;
  salesChannel: string | null;
  currentStatus: string | null;
  merchantId: string | null;
  gross: {
    bagCents: number | null;
    deliveryFeeCents: number | null;
    serviceFeeCents: number | null;
  };
  benefits: {
    totalCents: number | null;
    entries: Array<{
      target: string | null;
      valueCents: number | null;
      sponsorships: Array<{ name: string | null; valueCents: number | null }>;
    }>;
  };
  delivery: {
    type: string | null;
    logisticProvider: string | null;
    deliveryProduct: string | null;
    schedulingType: string | null;
    grossCents: number | null;
    discountCents: number | null;
    netCents: number | null;
  };
  payments: Array<{
    method: string | null;
    type: string | null;
    valueCents: number | null;
    liability: string | null;
    currency: string | null;
  }>;
  statusHistory: Array<{ value: string | null; createdAt: string | null }>;
  billing: {
    saleBalanceCents: number | null;
    entries: Array<{ name: string | null; valueCents: number | null }>;
  };
};

export type ChannelFinanceSaleRow = {
  sale: ChannelFinanceSale;
  partner: {
    commissionCents: number | null;
    paymentFeeCents: number | null;
    serviceFeeCents: number | null;
    subsidyCents: number | null;
    deliveryFeeCents: number | null;
    balanceCents: number | null;
  };
  local: {
    orderId: string | null;
    orderCode: string | null;
    grossCents: number | null;
    commissionCents: number | null;
    paymentFeeCents: number | null;
    netCents: number | null;
    financeSource: string | null;
    commissionDivergenceCents: number | null;
  } | null;
};

export type ChannelFinanceSalesReport = {
  range: ChannelFinanceRange;
  fetchedAt: string;
  pages: { read: number; announced: number | null; truncated: boolean };
  summary: {
    count: number;
    concluded: number;
    cancelled: number;
    grossBagCents: number;
    commissionCents: number;
    paymentFeeCents: number;
    serviceFeeCents: number;
    subsidyCents: number;
    deliveryFeeCents: number;
    balanceCents: number;
    unmatched: number;
  };
  rows: ChannelFinanceSaleRow[];
};

export type ChannelFinanceEvent = {
  name: string | null;
  description: string | null;
  product: string | null;
  trigger: string | null;
  competence: string | null;
  period: {
    beginDate: string | null;
    endDate: string | null;
    balanceId: string | null;
  };
  amount: { value: string | null };
  billing: { baseValue: string | null; feePercentage: string | null };
  reference: { type: string | null; id: string | null; date: string | null };
  hasTransferImpact: boolean | null;
  settlement: { expectedDate: string | null };
  payment: { method: string | null; liability: string | null };
};

export type ChannelFinanceEventsReport = {
  range: ChannelFinanceRange;
  fetchedAt: string;
  pages: { read: number; truncated: boolean };
  summary: {
    count: number;
    transferImpactCents: number;
    byName: Array<{
      name: string;
      count: number;
      valueCents: number;
      transferImpact: boolean;
    }>;
    expectedSettlementDates: string[];
  };
  events: ChannelFinanceEvent[];
};

export type ChannelFinanceSettlementItem = {
  id: string | null;
  type: string | null;
  product: string | null;
  status: string | null;
  /** Recebido: `amount` na liquidacao, valor ANTECIPADO na antecipacao. */
  amountCents: number | null;
  paymentDate: string | null;
  account: { bank: string | null; suffix: string | null } | null;
  /** Janela de calculo do repasse (antecipacoes a trazem). */
  calculationStartDate: string | null;
  calculationEndDate: string | null;
  /**
   * So a ANTECIPACAO traz: valor original, o que a antecipacao custou (valor
   * e percentual) e a data em que o repasse cairia sem ela. `null` e
   * ILEGIVEL — a tabela imprime "—", nunca R$ 0,00.
   */
  originalAmountCents: number | null;
  feeCents: number | null;
  feePercentage: number | null;
  originalPaymentDate: string | null;
};

/**
 * A separacao REPASSE NORMAL x REPASSE ANTECIPADO do mesmo envelope, com a
 * TAXA somada a parte. Opcional: backend anterior ao campo nao o devolve e a
 * tela degrada para a tabela sem o resumo.
 */
export type ChannelFinanceSettlementSplit = {
  regular: { count: number; amountCents: number | null; unreadable: number };
  anticipated: {
    count: number;
    amountCents: number | null;
    unreadable: number;
    originalAmountCents: number | null;
    feeCents: number | null;
  };
  /** Linhas antecipadas cujos tres numeros nao fecham (`original - taxa != antecipado`). */
  mismatches: Array<{
    reason: "INCOMPLETE" | "DOES_NOT_ADD_UP";
    type: string | null;
    paymentDate: string | null;
    originalAmountCents: number | null;
    feeCents: number | null;
    amountCents: number | null;
    differenceCents: number | null;
  }>;
};

export type ChannelFinanceSettlementsReport = {
  range: ChannelFinanceRange;
  fetchedAt: string;
  beginDate: string | null;
  endDate: string | null;
  balanceCents: number | null;
  merchantId: string | null;
  settlements: ChannelFinanceSettlementItem[];
  split?: ChannelFinanceSettlementSplit;
};

export type ChannelFinanceReconciliationSummary = {
  rows: number;
  transferImpactRows: number;
  transferImpactCents: number;
  byType: Array<{ type: string; count: number; valueCents: number }>;
  orders: number;
  columns: string[];
  sample: Array<Record<string, string>>;
};

export type ChannelFinanceReconciliationReport = {
  competence: string;
  fetchedAt: string;
  file: {
    competence: string;
    downloadPath: string | null;
    downloadAvailable?: boolean;
    createdAt: string | null;
  };
  summary: ChannelFinanceReconciliationSummary | null;
  summaryReason: string | null;
};

export type ChannelFinanceOnDemandReport = {
  requestId: string;
  status: string | null;
  competence: string | null;
  downloadPath: string | null;
  downloadAvailable?: boolean;
  fetchedAt: string;
  summary: ChannelFinanceReconciliationSummary | null;
  summaryReason: string | null;
};

/**
 * Pedido de conciliacao sob demanda PERSISTIDO no servidor. O `requestId`
 * deixa de viver so no estado da aba: a lista sobrevive ao F5 e a tela
 * sonda cada pedido sem `downloadPath` com backoff ate o arquivo existir.
 */
export type ChannelFinanceOnDemandRequestRow = {
  id: string;
  requestId: string;
  beginDate: string;
  endDate: string;
  competence: string | null;
  status: string | null;
  downloadPath: string | null;
  downloadAvailable?: boolean;
  requestedById: string | null;
  createdAt: string;
  updatedAt: string;
  lastCheckedAt: string | null;
};

export type ChannelFinanceOnDemandList = {
  fetchedAt: string;
  items: ChannelFinanceOnDemandRequestRow[];
};

export type ChannelFinanceResult<T> = T | ChannelFinanceUnavailable;

export type MerchantProfileOperation = {
  /** delivery / takeout / indoor… — traduzido na tela; desconhecido sai cru. */
  name: string;
  salesChannels: string[];
  salesChannelAvailability?: Array<{ name: string; enabled: boolean | null }>;
};

export type MerchantProfileAddress = {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type MerchantProfileDetails = {
  id: string;
  name: string | null;
  corporateName: string | null;
  description: string | null;
  type: string | null;
  status: string | null;
  averageTicketCents?: number;
  exclusive?: boolean;
  createdAt?: string;
  operations: MerchantProfileOperation[];
  address: MerchantProfileAddress | null;
};

/**
 * Detalhe e lista falham SEPARADOS: `merchant: null` + `merchantReason`
 * quando so o detalhe falhou (um 404 aqui e merchantId errado na conexao, e
 * a lista que respondeu e a pista para corrigir); `listedMerchantsReason`
 * quando so a lista falhou. As duas falhando = `MerchantUnavailable`.
 */
export type MerchantProfile = {
  merchant: MerchantProfileDetails | null;
  merchantReason: string | null;
  listedMerchants: MerchantListing[];
  listedMerchantsReason: string | null;
  listedPage: { page: number; size: number };
  fetchedAt: string;
};

/**
 * Matriz de autoridade da conexao: quem manda em que.
 *
 * E a decisao que governa se o pedido do canal MATERIALIZA aqui — se vira
 * pedido de verdade, se baixa estoque, se abre comanda, se emite nota. O
 * default e fechado (modo espelho) porque o erro na direcao permissiva nao se
 * desfaz: baixa de estoque e documento fiscal duplicados nao voltam com
 * rollback de deploy.
 */
export type IntegrationAuthorityMode =
  "CONTROL_PLANE_READ" | "ASSISTED_WRITE" | "RESTAURANT_OS_SOR";

/**
 * O que a politica PRODUZ hoje, calculado no servidor pela MESMA funcao que o
 * processamento do pedido usa (resolveAuthority). A tela nunca deriva isso
 * sozinha: um resumo calculado no cliente discordaria do servidor no primeiro
 * caso torto — interruptores ligados com o modo ainda em espelho, por exemplo
 * — e o dono confiaria no resumo errado.
 */
export type IntegrationAuthorityEffects = {
  /** Espelhar e sempre permitido: e leitura, nao efeito. */
  mayMirror: true;
  mayMaterializeOrder: boolean;
  mayApplyStockEffects: boolean;
  mayCreateKitchenTickets: boolean;
  mayCreateBilling: boolean;
  mayIssueFiscal: boolean;
  mayCommandProvider: boolean;
  /** Codigo do porque (authority_policy_absent, authority_restaurant_os_sor…). */
  decisionReason: string;
};

export type IntegrationAuthorityPolicy = {
  /** Sempre ORDER: e a unica entidade com ponto de decisao no sistema. */
  entityType: string;
  /**
   * `true` = NAO existe linha gravada, e os campos abaixo sao o padrao do
   * sistema. A tela precisa dizer isso com todas as letras: sem a marca, o
   * painel faz o dono acreditar que alguem escolheu espelhar quando o que
   * houve foi omissao — e omissao e o estado de toda instalacao nova.
   */
  isDefault: boolean;
  authorityMode: IntegrationAuthorityMode;
  ownsOrderLifecycle: boolean;
  ownsStockEffects: boolean;
  ownsKitchenTickets: boolean;
  ownsBilling: boolean;
  ownsFiscal: boolean;
  /** `null` enquanto for o default: ninguem justificou coisa nenhuma ainda. */
  reason: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  /** Token de versao para o `expectedUpdatedAt` do PUT. */
  updatedAt: string | null;
  effects: IntegrationAuthorityEffects;
};

/**
 * Corpo do PUT. Os interruptores sao TODOS opcionais e o servidor MESCLA o que
 * veio sobre o que ja estava: campo ausente nao pode desligar, em silencio, a
 * materializacao de pedido de uma loja que esta vendendo. `omitted: "reset"` e
 * a unica forma de apagar por omissao — e ela e pedida em voz alta.
 */
export type SaveIntegrationAuthorityBody = {
  authorityMode?: IntegrationAuthorityMode;
  ownsOrderLifecycle?: boolean;
  ownsStockEffects?: boolean;
  ownsKitchenTickets?: boolean;
  ownsBilling?: boolean;
  ownsFiscal?: boolean;
  /** Justificativa OBRIGATORIA (8..500): a matriz e decisao revisavel. */
  reason: string;
  omitted?: "keep" | "reset";
  /** `updatedAt` que a tela leu; `null` afirma "li o default". */
  expectedUpdatedAt?: string | null;
};

/**
 * Vinculo item do iFood -> produto daqui, no piloto de pedidos. `partnerName`
 * e o nome como aparece no cardapio do iFood; `partnerCode` e o "Codigo PDV",
 * quando a loja preencheu.
 */
export type IntegrationProductLink = {
  id: string;
  partnerName: string | null;
  partnerCode: string | null;
  linkedAt: string;
};

/**
 * Leitura da tela "Preparar os pedidos". `held` sao os itens de pedidos
 * RETIDOS: sem produto daqui, o pedido nao entra na fila de aceite, e o iFood
 * cancela o pedido nao confirmado em 8 minutos.
 */
export type IntegrationProductLinks = {
  connection: { publicId: string; status: string; executionRevision: number };
  products: Array<{
    id: string;
    name: string;
    sku: string | null;
    isActive: boolean;
    /** Sem estacao, o pedido entra mas nao sai comanda na cozinha. */
    hasKitchenStation: boolean;
    link: IntegrationProductLink | null;
  }>;
  truncated: boolean;
  otherLinks: Array<IntegrationProductLink & { productId: string }>;
  held: Array<{
    issueId: string;
    partnerName: string | null;
    partnerCode: string | null;
    externalOrderId: string | null;
    quantity: number | null;
    firstSeenAt: string;
    lastSeenAt: string;
  }>;
  summary: { linked: number; held: number };
  /**
   * Categorias ativas da marca desta conexao: onde "Criar produto e vincular"
   * pode cadastrar o item retido sem ele sumir do cardapio da marca.
   */
  categories: Array<{ id: string; name: string }>;
};

/**
 * "Criar produto e vincular" um item retido (MFA recente, `product.manage`).
 * O nome e o codigo do item o servidor le da pendencia; a tela so escolhe a
 * categoria e o preco.
 */
export type CreateProductFromHeldBody = {
  issueId: string;
  categoryId: string;
  priceCents: number;
  /** Justificativa OBRIGATORIA (12..500): fica na trilha de auditoria. */
  reason: string;
};

export type SaveIntegrationProductLinksBody = {
  links: Array<{
    productId: string;
    partnerName: string;
    partnerCode?: string | null;
  }>;
  /** Justificativa OBRIGATORIA (12..500): fica na trilha de auditoria. */
  reason: string;
  /** Item retido que este vinculo precisa resolver (um vinculo por vez). */
  issueId?: string;
};

export type CatalogItemPlanAction = "CREATE" | "UPDATE" | "UNCHANGED";

export type CatalogPublicationItemPlan = {
  action: CatalogItemPlanAction;
  localProductId: string;
  /** O NOSSO id de produto, que e o que volta no pedido do canal. */
  externalCode: string;
  partnerItemId: string | null;
  name: string;
  description: string | null;
  /** Preco que sera publicado, em CENTAVOS inteiros. */
  priceCents: number;
  /** `HOUSE` significa que nao ha preco especifico deste canal cadastrado. */
  priceSource: "CHANNEL" | "HOUSE";
  /** Indisponivel aqui sobe PAUSADO no parceiro, nao e omitido. */
  status: "AVAILABLE" | "UNAVAILABLE";
  localCategoryId: string;
  categoryName: string;
  /** Diferenca contra o que esta publicado hoje. `null` = item novo. */
  priceDeltaCents: number | null;
  /**
   * Grupos de complementos que sobem COM o item, como o servidor os envia
   * (`ItemPlan.optionGroups`): so grupos com ao menos uma opcao ativa, ja na
   * ordem e com os precos (em CENTAVOS) que serao escritos no parceiro. O fio
   * NAO manda contagens prontas — quem resume para o selo da revisao e
   * `itemModifierSummary`, no modulo puro testado. Um espelho com campos
   * inventados aqui ja deixou os selos mortos na tela sem nenhum sintoma.
   */
  optionGroups: Array<{
    localGroupId: string;
    name: string;
    min: number;
    max: number;
    sequence: number;
    options: Array<{
      localModifierId: string;
      name: string;
      priceCents: number;
      sequence: number;
    }>;
  }>;
  /**
   * Foto local que o pipeline de imagem sobe junto do PUT (`ItemPlan.imageUrl`
   * no servidor). `null` = produto sem foto aqui.
   */
  imageUrl: string | null;
};

/**
 * Motivo estruturado que impede publicar. Codigo de maquina, nunca frase
 * pronta: o texto que o operador le nasce no catalogo de traducao daqui —
 * frase montada no servidor chegaria crua e num idioma so.
 */
export type CatalogPublicationBlocker = {
  /**
   * `REQUIRED_GROUP_WITHOUT_OPTIONS` substitui o blocker antigo de
   * complementos obrigatorios: produto com grupo obrigatorio agora PUBLICA os
   * grupos. O que ainda trava e grupo obrigatorio sem NENHUMA opcao ativa —
   * publicado assim, o cliente nao conseguiria completar o pedido no parceiro.
   */
  /**
   * `ZERO_PRICE`, `NAME_TOO_LONG` e `DESCRIPTION_TOO_LONG` sao os limites que o
   * parceiro cobra por item (preco > 0, nome <= 100, descricao <= 500): o
   * planejador os pega ANTES do PUT para a faixa dizer o que cortar, em vez
   * de um 400 em ingles depois do clique.
   */
  code:
    | "INVALID_PRICE"
    | "ZERO_PRICE"
    | "NAME_TOO_LONG"
    | "DESCRIPTION_TOO_LONG"
    | "MISSING_CATEGORY"
    | "REQUIRED_GROUP_WITHOUT_OPTIONS";
  name: string;
  priceCents?: number;
  /** Tamanho atual do campo que estourou, em caracteres. */
  length?: number;
  /** Teto do parceiro para esse campo, em caracteres. */
  limit?: number;
  /**
   * Grupo que causou o impedimento, quando o alvo e um grupo. Sem ele um
   * produto com DOIS grupos obrigatorios vazios rende duas linhas identicas
   * na faixa de bloqueio — e o operador nao sabe QUAL grupo reativar.
   */
  groupName?: string;
};

/** Aviso que nao trava a publicacao, mas muda a decisao de quem revisa. */
export type CatalogPublicationWarning = {
  code: "PARTNER_CATEGORY_PAUSED";
  name: string;
};

export type CatalogPublicationPlan = {
  categories: Array<{
    action: "CREATE" | "REUSE";
    name: string;
    partnerCategoryId: string | null;
    localCategoryId: string;
  }>;
  items: CatalogPublicationItemPlan[];
  /** Existem no parceiro e nao no nosso cardapio. NAO sao removidos. */
  orphans: Array<{
    partnerItemId: string;
    name: string;
    externalCode: string | null;
    priceCents: number;
  }>;
  preview: {
    categoriesToCreate: number;
    itemsToCreate: number;
    itemsToUpdate: number;
    itemsUnchanged: number;
    itemsPublishedPaused: number;
    priceIncreases: number;
    priceDecreases: number;
    largestPriceSwingCents: number;
    orphans: number;
  };
  /** Motivos que impedem publicar. Vazio = plano executavel. */
  blockers: CatalogPublicationBlocker[];
  warnings: CatalogPublicationWarning[];
};

/**
 * Envelope EXATO de `GET /catalog-publication/connections/:publicId/preview`.
 * O plano vem ANINHADO em `plan`; achatar aqui ja quebrou esta tela uma vez —
 * o contrato em `catalog-publication-contract.test.mjs` compara este tipo com
 * o servico para o desalinhamento aparecer no teste, nao no operador.
 */
export type CatalogPublicationPreview = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: IntegrationConnection["status"];
    adapterVersion: number;
  };
  catalogId: string;
  plan: CatalogPublicationPlan;
  categoriesToCreate: Array<{
    name: string;
    localCategoryIds: string[];
    sequence: number;
  }>;
  /**
   * Assinatura da decisao. Volta obrigatoria no publish: prova que o operador
   * confirmou ESTE conjunto de precos, e nao outro que apareceu no meio.
   */
  planFingerprint: string;
  readAt: string;
  /** Motivos de CONEXAO, distintos dos impedimentos de cardapio. */
  connectionBlockers: string[];
  itemsOverCap: number;
  publishable: boolean;
};

/**
 * O `PUT /items` do parceiro nao e transacional em lote: cada item e uma
 * chamada, e o resultado da publicacao e por item — nunca um booleano.
 * Vocabulario identico ao do servidor: `UNCHANGED` nao subiu porque ja estava
 * igual, e `RETRYABLE`/`UNKNOWN` nao colapsam — transitorio significa que o
 * parceiro NAO processou; desconhecido significa que pode ter processado.
 */
export type CatalogPublicationOutcome =
  | "PUBLISHED"
  | "UNCHANGED"
  | "QUEUED"
  | "PARTIAL"
  | "REJECTED"
  | "RETRYABLE"
  | "UNKNOWN"
  | "SKIPPED";

export type CatalogPublicationCategoryResult = {
  name: string;
  localCategoryIds: string[];
  /**
   * `UNCONFIRMED` nao e falha: a secao PODE ter sido criada no parceiro e a
   * resposta se perdeu. Tratar como falha convidaria a repetir a publicacao, e
   * repetir e o que poe a segunda secao igual na vitrine.
   */
  outcome: "CREATED" | "REUSED" | "FAILED" | "UNCONFIRMED";
  partnerCategoryId: string | null;
  error: string | null;
};

export type CatalogPublicationRejectionKey =
  | "PARTNER_CONFLICT"
  | "PARTNER_NOT_FOUND"
  | "PARTNER_VALIDATION"
  | "PARTNER_REJECTED";

export type CatalogPublicationItemResult = {
  localProductId: string;
  externalCode: string;
  name: string;
  categoryName: string;
  action: CatalogItemPlanAction;
  outcome: CatalogPublicationOutcome;
  skipReason: "CATEGORY_FAILED" | "DEADLINE" | "CAP" | "LEASE_LOST" | null;
  priceCents: number;
  priceSource: "CHANNEL" | "HOUSE";
  priceDeltaCents: number | null;
  status: "AVAILABLE" | "UNAVAILABLE";
  providerRef: string | null;
  error: string | null;
  /**
   * Classe da recusa do parceiro, so em REJECTED (conflito / nao encontrado /
   * validacao / outra): e o que a tela traduz. O 4xx do iFood vem em ingles e
   * com nome de DTO; a homologacao cobra que o operador leia uma frase.
   */
  outcomeKey: CatalogPublicationRejectionKey | null;
  /** O texto do parceiro sem o prefixo de status, em fonte pequena sob a classe. */
  detail: string | null;
  mappingWritten: boolean;
  mappingError: string | null;
  /**
   * Foto que falhou num item que SUBIU. Aviso, nunca falha do item: preco e
   * disponibilidade sao essenciais e estao na loja; a foto e acessorio, e
   * derrubar o item por causa dela deixaria o cardapio desatualizado inteiro.
   * O nome e o do SERVIDOR (`PublishedItemResult.photoWarning`): o apelido
   * `imageWarning` que vivia aqui nunca chegava do fio e o aviso nao
   * renderizava nunca.
   */
  photoWarning: string | null;
};

export type CatalogPublicationResult = {
  connectionPublicId: string;
  catalogId: string;
  planFingerprint: string;
  startedAt: string;
  finishedAt: string;
  categories: CatalogPublicationCategoryResult[];
  items: CatalogPublicationItemResult[];
  orphans: CatalogPublicationPlan["orphans"];
  summary: {
    published: number;
    unchanged: number;
    queued: number;
    partial: number;
    rejected: number;
    retryable: number;
    unknown: number;
    skipped: number;
    categoriesCreated: number;
    categoriesFailed: number;
    categoriesUnconfirmed: number;
    mappingsWritten: number;
  };
  /** Verdadeiro quando a tela deve mandar reler o preview antes de concluir. */
  requiresReview: boolean;
};

// ── Espelho INVERSO do cardapio: parceiro -> nosso ──────────────────────────
//
// Vocabulario deliberadamente distinto do da publicacao, porque as operacoes
// sao distintas: la o efeito e na loja do cliente e o resultado e por item
// (nao ha transacao possivel contra um sistema de terceiros); aqui o efeito e
// no nosso banco e e ATOMICO — ou o cardapio inteiro entra, ou nada entra.

/** Como o item do parceiro foi reconhecido como um produto que ja e nosso. */
export type CatalogImportMatchSource = "EXTERNAL_CODE" | "MAPPING" | "NAME";

/** Campo que a importacao vai PREENCHER num produto que ja existe. */
export type CatalogImportFill =
  "CATEGORY" | "DESCRIPTION" | "IMAGE" | "CHANNEL_PRICE";

/**
 * Observacao por item. Nao trava — muda o que o operador revisa.
 * Uniao DISCRIMINADA porque cada codigo carrega campos proprios: achatar em
 * `{code, a?, b?}` faria a tela ler um numero que pode nao existir.
 */
export type CatalogImportNote =
  | { code: "HOUSE_PRICE_FROM_PARTNER"; partnerCents: number }
  | { code: "CHANNEL_PRICE_DIVERGES"; localCents: number; partnerCents: number }
  | { code: "HOUSE_PRICE_DIFFERS"; localCents: number; partnerCents: number }
  | { code: "LOCAL_PRODUCT_INACTIVE" }
  | { code: "PARTNER_ITEM_PAUSED" }
  /**
   * O produto vai vender no canal sem baixar insumo — nasce sem ficha tecnica,
   * ou ja existia sem. O parceiro nao conhece a sua ficha; nao ha de onde tirar.
   */
  | { code: "SELLS_WITHOUT_STOCK" };

export type CatalogImportBlocker = {
  code:
    | "PARTNER_ITEM_WITHOUT_NAME"
    | "PARTNER_ITEM_INVALID_PRICE"
    | "DUPLICATE_PARTNER_NAME";
  partnerItemId: string;
  name: string;
};

export type CatalogImportItemAction =
  "CREATE" | "COMPLETE" | "LINK" | "UNCHANGED";

export type CatalogImportOptionPlan = {
  action: "CREATE" | "REUSE";
  partnerOptionId: string;
  name: string;
  priceCents: number;
  localModifierId: string | null;
};

export type CatalogImportGroupPlan = {
  action: "CREATE" | "REUSE";
  partnerGroupId: string;
  name: string;
  min: number;
  max: number;
  isRequired: boolean;
  localGroupId: string | null;
  linkToProduct: boolean;
  options: CatalogImportOptionPlan[];
};

export type CatalogImportItemPlan = {
  action: CatalogImportItemAction;
  partnerItemId: string;
  partnerExternalCode: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  matchedBy: CatalogImportMatchSource | null;
  localProductId: string | null;
  partnerPriceCents: number;
  housePriceCents: number | null;
  channelPriceCents: number | null;
  partnerCategoryId: string | null;
  categoryName: string | null;
  isAvailable: boolean;
  /**
   * A importacao grava vinculo para este item?
   *
   * Falso para item que NOS publicamos: aquele vinculo ja e mais forte
   * (`externalId` = o nosso id de produto, que e a chave que o pedido carrega)
   * e sobrescreve-lo o degradaria para casamento por nome.
   */
  linkMapping: boolean;
  fills: CatalogImportFill[];
  groups: CatalogImportGroupPlan[];
  notes: CatalogImportNote[];
};

export type CatalogImportPlan = {
  categories: Array<{
    action: "CREATE" | "REUSE";
    partnerCategoryId: string;
    name: string;
    localCategoryId: string | null;
    sortOrder: number;
  }>;
  items: CatalogImportItemPlan[];
  /** Categorias de outra loja que passam a aparecer na marca desta conexao. */
  sharedCategories?: Array<{ localCategoryId: string; name: string }>;
  /** Opcoes do parceiro que nao entram: o grupo tambem serve a outra loja. */
  skippedSharedOptions?: Array<{
    groupName: string;
    optionName: string;
    itemName: string;
  }>;
  /** Existem aqui e nao no parceiro. Apontados, nunca apagados nem publicados. */
  localOnly: Array<{
    localProductId: string;
    name: string;
    priceCents: number;
    isActive: boolean;
  }>;
  preview: {
    itemsToCreate: number;
    itemsToComplete: number;
    itemsToLink: number;
    itemsUnchanged: number;
    categoriesToCreate: number;
    groupsToCreate: number;
    optionsToCreate: number;
    housePricesFromPartner: number;
    channelPriceDivergences: number;
    itemsPaused: number;
    /** Produtos que passarao a vender no canal SEM baixar insumo. */
    productsWithoutRecipe: number;
    localOnly: number;
  };
  blockers: CatalogImportBlocker[];
};

export type CatalogImportPreview = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: IntegrationConnection["status"];
    adapterVersion: number;
  };
  catalogId: string;
  plan: CatalogImportPlan;
  planFingerprint: string;
  readAt: string;
  connectionBlockers: string[];
  itemsOverCap: number;
  importable: boolean;
};

export type CatalogImportOutcome =
  "CREATED" | "COMPLETED" | "LINKED" | "UNCHANGED" | "SKIPPED";

export type CatalogImportItemResult = {
  partnerItemId: string;
  name: string;
  action: CatalogImportItemAction;
  outcome: CatalogImportOutcome;
  skipReason: "CAP" | null;
  localProductId: string | null;
};

export type CatalogImportResult = {
  connectionPublicId: string;
  catalogId: string;
  planFingerprint: string;
  startedAt: string;
  finishedAt: string;
  items: CatalogImportItemResult[];
  localOnly: CatalogImportPlan["localOnly"];
  summary: {
    created: number;
    completed: number;
    linked: number;
    unchanged: number;
    skipped: number;
    categoriesCreated: number;
    groupsCreated: number;
    optionsCreated: number;
    channelPricesWritten: number;
    mappingsWritten: number;
  };
  /**
   * Itens vinculados que ainda NAO carregam o nosso codigo no parceiro. Enquanto
   * for maior que zero, publicar e o passo que falta — e a tela precisa dizer
   * isso, porque e o unico jeito de o vinculo deixar de ser necessario.
   */
  claimPending: number;
};

/** De onde saiu o numero que o cliente DO CANAL paga hoje. */
export type CatalogPriceSource = "CHANNEL_PRICE" | "HOUSE_PRICE";

/**
 * Uma linha do cardapio com os dois precos lado a lado.
 *
 * `channelPriceCents: null` significa "nao existe linha decidida, o canal
 * publica o preco da casa" e NUNCA "preco zero" — zero e uma decisao (brinde,
 * campanha). A distincao esta no schema desde o primeiro dia e e a razao de
 * `DELETE` e `PUT { priceCents: 0 }` serem duas rotas com efeitos diferentes.
 */
export type ChannelPriceRow = {
  productId: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  isActive: boolean;
  isAvailable: boolean;
  /** Preco do salao. Estas rotas nunca o tocam. */
  housePriceCents: number;
  channelPriceCents: number | null;
  /**
   * O que o cliente do canal paga hoje. Redundante de proposito: e o numero que
   * importa, e derivar na tela seria pedir que cada leitor refizesse a regra do
   * `??` — que e exatamente onde o zero se perde.
   */
  publishedPriceCents: number;
  priceSource: CatalogPriceSource;
  decidedBy: string | null;
  decidedAt: string | null;
};

export type ChannelPriceList = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: IntegrationConnection["status"];
  };
  products: ChannelPriceRow[];
  summary: {
    products: number;
    withChannelPrice: number;
    usingHousePrice: number;
  };
};

/**
 * Quadro dos grants de pedidos do iFood de uma conta (console da plataforma).
 * `clientId` e o identificador publico do aplicativo da credencial selada;
 * `identityError` diz por que ele nao pode ser lido (sem credencial, chave do
 * grant ausente). `grant.valid` e o mesmo veredito do agendador.
 */
export type PlatformIfoodProductionModule =
  "ORDERS" | "MERCHANT" | "REVIEW" | "CATALOG";
export type PlatformIfoodProductionGrant = {
  module?: PlatformIfoodProductionModule;
  id: string;
  grantedAt: string;
  expiresAt: string;
  valid: boolean;
  expired: boolean;
  clientId: string;
  merchantId: string;
  executionRevision: number;
  adapterVersion: number;
  applicationApprovalEvidence: string;
  merchantAuthorizationEvidence: string;
  reason: string;
  /**
   * Grant emitido com a consulta de lojas recusada pelo iFood (modulo
   * Merchant): o dono confirmou a autorizacao da loja e deixou o motivo.
   */
  merchantProbeWaiver?: { reason: string; grantedAt: string } | null;
};

/** A loja e o modulo de uma linha da conta, com a marca que a tela mostra. */
type PlatformIfoodRenewalLineIdentity = {
  branchId: string;
  branchName: string | null;
  publicId: string;
  displayName: string;
  brandName: string | null;
  mainStore: boolean;
  module: PlatformIfoodProductionModule;
  grantId: string | null;
};

export type PlatformIfoodRenewalPlanLine = PlatformIfoodRenewalLineIdentity & {
  expiresAt: string | null;
  /** Por que a linha fica de fora; nulo = vai renovar. */
  code: string | null;
};

/** O desfecho de "Renovar todas desta conta", linha a linha. */
export type PlatformIfoodRenewAllResult = {
  generatedAt: string;
  expiresAt: string;
  totals: { renewed: number; skipped: number; failed: number };
  /** O orcamento de tempo acabou antes das ultimas lojas: clicar de novo. */
  incomplete: boolean;
  lines: Array<
    PlatformIfoodRenewalLineIdentity & {
      outcome: "RENEWED" | "SKIPPED" | "FAILED";
      expiresAt: string | null;
      code: string | null;
    }
  >;
};

export type PlatformIfoodProductionOverview = {
  generatedAt: string;
  /** A previa de "Renovar todas desta conta": o servidor decide cada linha. */
  renewalPlan?: PlatformIfoodRenewalPlanLine[];
  connections: Array<{
    branchId: string;
    branchName: string | null;
    publicId: string;
    displayName: string;
    /** A marca dona da loja; sem marca, `mainStore` numa filial com marcas. */
    brandName?: string | null;
    mainStore?: boolean;
    status: string;
    executionRevision: number;
    adapterVersion: number;
    merchantId: string | null;
    clientId: string | null;
    identityError: string | null;
    merchantProbe?: IntegrationConnection["merchantProbe"];
    merchantAuthorizationConfirmedAt?: string | null;
    grant: PlatformIfoodProductionGrant | null;
    moduleGrants?: Array<{
      module: PlatformIfoodProductionModule;
      grant: PlatformIfoodProductionGrant | null;
    }>;
  }>;
};

export type PlatformIssueIfoodProductionGrantBody = {
  module?: PlatformIfoodProductionModule;
  expectedExecutionRevision: number;
  clientId: string;
  merchantId: string;
  /** ISO; no maximo 30 dias a frente. */
  expiresAt: string;
  applicationApprovalEvidence: string;
  merchantAuthorizationEvidence: string;
  reason: string;
  /**
   * So com a conexao em rascunho por IFOOD_MERCHANT_MODULE_REFUSED: o dono
   * confirma que a loja autorizou o MaWall (motivo >= 20 caracteres) e o
   * grant a libera. Fora desse estado o servidor recusa com 400
   * IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE.
   */
  merchantProbeWaiver?: { reason: string };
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

/**
 * Espelho MANUAL do enum `SubscriptionStatus` do servidor. Ele nao e gerado —
 * quando a regua de inadimplencia ganhou `LIMITED` (D+15) e
 * `SUSPENSION_SCHEDULED` (D+25) em 25/08/2026, o TypeScript so reclamou onde
 * havia narrowing exaustivo; na maioria dos pontos o valor viaja como string e
 * passaria calado, chegando a tela em caixa alta e em ingles.
 */
export type CommercialSubscriptionStatus =
  | "TRIAL"
  | "ACTIVE"
  | "PAST_DUE"
  | "LIMITED"
  | "SUSPENSION_SCHEDULED"
  | "SUSPENDED"
  | "CANCELLED";

/**
 * Espelho de `SubscriptionAccessState` do servidor
 * (services/api/src/commercial/subscription-access.ts). Descreve o PORTAO: se
 * ha acesso agora e, quando nao ha, por que. Nunca e fonte de permissao no
 * cliente — so de texto.
 */
export type CommercialSubscriptionAccessState =
  | "ACTIVE"
  | "TRIAL"
  | "GRACE"
  | "NOT_STARTED"
  | "PERIOD_EXPIRED"
  | "TRIAL_EXPIRED"
  | "GRACE_EXPIRED"
  | "SUSPENDED"
  | "CANCELLED"
  | "NONE";

export type CommercialSubscriptionBlocker =
  | "status"
  | "startsAt"
  | "currentPeriodStart"
  | "currentPeriodEnd"
  | "trialEndsAt"
  | "graceEndsAt";

export type CommercialSubscriptionAccess = {
  effective: boolean;
  state: CommercialSubscriptionAccessState;
  blockedBy: CommercialSubscriptionBlocker | null;
  blockedAt: string | null;
  /** false = terminal (CANCELLED): reabrir cria assinatura nova. */
  repairable: boolean;
};

export type CommercialSubscriptionLine = {
  id: string;
  status: CommercialSubscriptionStatus;
  planCode: string;
  periodStart: string;
  periodEnd: string;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  /** Desligamento agendado para o fim do periodo. */
  cancelAtPeriodEnd?: boolean;
};

/**
 * PORTE DO CLIENTE — espelho de `TenantScale`
 * (services/api/src/commercial/tenant-scale.ts).
 *
 * O tipo nao tem campo capaz de carregar um valor, e isso e a decisao: a faixa
 * e a direcao respondem as perguntas comerciais do dono da plataforma sem
 * republicar o faturamento apurado de um cliente numa tela de terceiro. Se
 * algum dia alguem quiser vazar o numero, tera de acrescentar um campo AQUI —
 * uma mudanca visivel em revisao.
 */
export type TenantRevenueBand =
  | "UP_TO_50K"
  | "FROM_50K_TO_150K"
  | "FROM_150K_TO_400K"
  | "FROM_400K_TO_1M"
  | "ABOVE_1M";

export type TenantScaleTrend = "RISING" | "STEADY" | "FALLING" | "NO_BASELINE";

export type TenantScale = {
  /** Ultimo mes de calendario FECHADO, em UTC. `end` e exclusivo. */
  window: { start: string; end: string };
  /** Contas fechadas na janela. Volume, nunca valor. Zero e um FATO. */
  closedBills: number;
  /** A faixa, ou `null` quando o piso nao foi atingido. */
  band: TenantRevenueBand | null;
  /** Por que a faixa nao saiu. `BELOW_FLOOR` nao e erro: e sinal de churn. */
  withheld: "BELOW_FLOOR" | null;
  /** O piso, publicado junto — a tela nao pode explicar regra que nao recebeu. */
  floorBills: number;
  trend: TenantScaleTrend;
  /** A definicao de faturamento usada, para a tela nunca precisar adivinhar. */
  revenueSource: string;
};

export type CommercialSubscription = {
  /**
   * Assinatura EFETIVA — null quando o portao esta fechado. Continua sendo a
   * unica leitura de autoridade: `subscription !== null` e "tem acesso agora".
   */
  subscription: CommercialSubscriptionLine | null;
  /**
   * Porte do cliente. So a rota da PLATAFORMA devolve (a irma do tenant nao
   * recebe), e opcional porque o web pode subir antes da API numa janela de
   * deploy — sem o campo o cartao some, em vez de a aba inteira quebrar.
   */
  scale?: TenantScale | null;
  /**
   * Assinatura que EXISTE no banco, inclusive suspensa, vencida ou cancelada.
   * Exclusivamente para exibir e administrar. Opcional porque o web pode subir
   * antes da API numa janela de deploy — sem o campo a tela cai no contrato
   * antigo em vez de quebrar.
   */
  current?:
    | (CommercialSubscriptionLine & {
        cancelledAt: string | null;
        access: CommercialSubscriptionAccess;
      })
    | null;
  /** Estado do acesso da CONTA (nao de uma linha). Ver `current`. */
  access?: CommercialSubscriptionAccess & {
    hasSubscription: boolean;
    now: string;
  };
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

/**
 * EXTRATO DE MENSALIDADE — espelho do `ledger` de `billing.service.ts`.
 *
 * A forma vem do Prisma sem `select`: sao as colunas de `BillingInvoice` mais
 * `payments`, ja ordenados (fatura por `createdAt` desc, pagamento por
 * `occurredAt` desc) e limitados a 100 pela rota. O que a tela NAO pode fazer e
 * inventar totais: `amountCents` da fatura e `amountCents` do pagamento sao
 * dinheiros diferentes (o segundo pode ser parcial, falho ou estornado), e
 * soma-los aqui seria criar um terceiro numero que o servidor nunca afirmou.
 */
export type PlatformBillingPayment = {
  id: string;
  invoiceId: string;
  provider: string;
  externalPaymentId: string;
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "REFUNDED";
  amountCents: number;
  occurredAt: string;
  failureCode: string | null;
  createdAt: string;
};

export type PlatformBillingInvoice = {
  id: string;
  tenantId: string;
  subscriptionId: string;
  provider: string;
  externalInvoiceId: string;
  status: "DRAFT" | "OPEN" | "PAID" | "VOID" | "UNCOLLECTIBLE";
  currency: string;
  amountCents: number;
  chargeAttempts: number;
  periodStart: string | null;
  periodEnd: string | null;
  dueAt: string | null;
  paidAt: string | null;
  /** Cobranca emitida e ainda nao paga (Pix e boleto). Cartao nunca chega aqui. */
  pendingChargeId: string | null;
  pendingChargeExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  payments: PlatformBillingPayment[];
};

/**
 * Desfecho DECLARADO da reativacao. `reactivated: false` nao e erro nem
 * sucesso mudo: e "o portao ja estava aberto e nada foi escrito". `created`
 * distingue reabrir a mesma assinatura de abrir uma nova a partir de uma
 * cancelada (terminal). `access.effective` e a prova de que o acesso voltou.
 */
export type CommercialSubscriptionReactivation = {
  subscription: {
    id: string;
    status: CommercialSubscriptionStatus;
    currentPeriodStart: string;
    currentPeriodEnd: string;
  };
  reactivated: boolean;
  created: boolean;
  access: CommercialSubscriptionAccess;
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
    pixOnlineCents: number;
    cardOnlineCents: number;
    /*
     * MAQUININHA DA CASA COBRADA PELO SISTEMA — duas linhas, e nem uma nem
     * tres. `totalCents` ja SOMA estes dois valores (ele so exclui `PENDING`),
     * entao a tela precisa desenhar as duas barras: sem elas o grafico nao
     * fecha com o proprio total impresso ao lado, e nao ha nada vermelho para
     * avisar — o dono simplesmente le um grafico que discorda de si mesmo.
     *
     * Separadas de `creditMachineCents`/`debitMachineCents` (maquininha de
     * outra adquirente, digitada a mao) e de `cardOnlineCents` (cartao do
     * link, sem aparelho): tres origens de dinheiro, tres conferencias.
     *
     * Duas entre si porque debito liquida em D+1 e credito em D+30 — somar as
     * duas misturaria dinheiro que ja esta na conta com dinheiro que o
     * provedor ainda deve, que e a pergunta que esta linha existe para
     * responder.
     */
    cardTerminalCreditCents: number;
    cardTerminalDebitCents: number;
    voucherCents: number;
    /*
     * AS DUAS QUE FALTAVAM. `totalCents` soma todo metodo que nao e `PENDING`,
     * e as barras sao montadas a partir das linhas NOMEADAS: enquanto estas
     * duas nao existiam, um periodo com cortesia ou com pedido pre-pago de
     * canal desenhava um grafico cuja soma era menor que o total ao lado, sem
     * nada vermelho.
     */
    courtesyCents: number;
    channelPrepaidCents: number;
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
    /**
     * QUANTO VOLTOU no periodo — dinheiro que a casa recebeu e devolveu.
     *
     * Opcionais porque so o SERVIDOR sabe somar `PaymentReversal`: quando a
     * resposta nao traz os indicadores, o calculo de retaguarda da tela
     * (`fallbackOverviewIndicators`) consegue refazer todos os outros a partir
     * do payload e este NAO — e imprimir "R$ 0,00 devolvido" por nao saber
     * seria afirmar que nada voltou.
     */
    reversedPaymentsCents?: number;
    reversedPaymentsCount?: number;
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

/**
 * O EXTRATO DO GATEWAY — quanto ele reteve, quanto sobra e QUANDO cai.
 *
 * Espelha `ReportsService.gatewayStatement`. So cobrancas `SETTLED` entram: e
 * o unico conjunto cujo bruto e o MESMO que as linhas de metodo somam.
 *
 * NULO NUNCA VIRA ZERO no servidor, e a tela herda a regra: uma cobranca sem
 * taxa informada pelo provedor fica FORA de `feeCents`/`netCents` e entra em
 * `unreportedCount`. Somar zero no lugar afirmaria "nao houve taxa", que e a
 * mentira mais cara possivel num relatorio de taxa.
 */
export type GatewayStatement = {
  chargesCount: number;
  grossCents: number;
  /** Soma das taxas INFORMADAS. Ver `unreportedCount` para o que falta. */
  feeCents: number;
  netCents: number;
  /** Percentual sobre o bruto QUE TEVE TAXA INFORMADA, nao sobre o bruto todo. */
  feePercent: number;
  /** Cobrancas liquidadas cujo provedor ainda nao informou taxa nem liquido. */
  unreportedCount: number;
  unreportedGrossCents: number;
  byMethod: Array<{
    method: string;
    count: number;
    grossCents: number;
    feeCents: number;
    netCents: number;
    unreportedCount: number;
  }>;
  /** O previsto a receber, por data de repasse (fuso da filial). */
  expectedSettlements: Array<{
    date: string;
    count: number;
    netCents: number;
    unreportedCount: number;
  }>;
  /** Ja e nosso, sem data de repasse prometida pelo provedor. */
  unscheduledCount: number;
  unscheduledNetCents: number;
};

/** Confirmed canonical reversals, selected by refund date within the branch. */
export type RefundReport = {
  basis: "REVERSAL_DATE";
  count: number;
  totalCents: number;
  cashCents: number;
  electronicCents: number;
  cashFromOtherRegistersCents: number;
  items: Array<{
    id: string;
    billId: string;
    paymentId: string;
    kind: string;
    amountCents: number;
    reason: string;
    createdAt: string;
    method: string;
    originalCashRegisterId: string | null;
  }>;
  truncated: boolean;
};

export type PaymentsReport = {
  grossCents?: number;
  refunds?: RefundReport;
  period: ReportPeriod;
  /** Ja LIQUIDO de estorno. Ver `reversedCents`, que diz quanto foi abatido. */
  totalCents: number;
  /**
   * QUANTO VOLTOU. `totalCents` ja esta liquido; sem esta linha na tela o dono
   * le um total menor sem nenhuma explicacao na folha.
   */
  reversedCents: number;
  reversedCount: number;
  /** Ver `GatewayStatement`. */
  gateway: GatewayStatement;
  reconciliation: {
    receivedCents: number;
    inCashRegisterCents: number;
    outsideCashCents: number;
    reviewedOutsideCents: number;
    /**
     * Dinheiro cujo destino foi a carteira da filial. Sai de dentro de
     * `pendingOutsideCents` — dinheiro com destino nao e pendencia — e continua
     * somando em `outsideCashCents`, que e tudo o que nao esta numa gaveta.
     */
    inWalletCents: number;
    pendingOutsideCents: number;
  };
  methods: Array<{
    method: string;
    count: number;
    /** LIQUIDO do estorno deste mesmo metodo. Pode ser NEGATIVO. */
    amountCents: number;
    grossCents?: number;
    /** Quanto deste metodo voltou para o cliente no periodo. */
    reversedCents: number;
    percent: number;
  }>;
};

export type ChannelsReport = {
  withoutBrand?: { orders: number; totalCents: number };
  byBrand?: Array<{ brandId: string; name: string; orders: number; totalCents: number }>;
  period: ReportPeriod;
  totals: {
    orders: number;
    cancelledOrders: number;
    revenueCents: number;
  };
  channels: Array<{
    origin: OrderOrigin;
    orders: number;
    cancelledOrders: number;
    cancellationRate: number;
    revenueCents: number;
    costCents: number;
    marginCents: number;
    marginPercent: number;
    itemsSold: number;
    averageTicketCents: number;
    revenueSharePercent: number;
    /** Nulo quando nenhum pedido do canal chegou ao marco — nao e zero. */
    medianAcceptanceSeconds: number | null;
    medianFulfillmentSeconds: number | null;
    /**
     * Financeiro do canal, somado dos valores CONGELADOS por pedido na
     * materializacao (ChannelOrderLink) — mudar a comissao configurada nao
     * reescreve o passado. A comissao e ESTIMATIVA configurada na conexao:
     * o iFood nao expoe a comissao real pela API.
     *
     * ANINHADO como o backend emite (`ReportsService.channels`) — declarar os
     * campos achatados aqui ja fez a tela imprimir R$ 0,00 para tudo, porque
     * undefined passa por `?? 0` no formatador. Null no bloco inteiro quando a
     * origem nao tem vinculo de canal: pedido interno e de link publico nao
     * paga comissao, e "R$ 0 de taxa" diria outra coisa.
     */
    finance: {
      /** Soma dos totais informados; null quando NENHUM pedido informou o total. */
      grossCents: number | null;
      /** Null = "nenhum pedido tinha comissao configurada", nunca "taxa zero". */
      commissionCents: number | null;
      /**
       * Taxa de pagamento online (prepaid pelo app). Null = "nenhum pedido
       * tinha a taxa configurada/apuravel"; zero e valor real (pedido pago na
       * entrega nao paga esta taxa).
       */
      paymentFeeCents: number | null;
      /** Soma das taxas informadas; null quando nenhum pedido informou. */
      deliveryFeeCents: number | null;
      netCents: number | null;
      /** Pedidos que entraram sem comissao configurada — o relatorio avisa. */
      ordersWithoutCommission: number;
      /** Pedidos cujo payload nao informou o total — o Bruto exibido e parcial. */
      ordersWithoutTotal: number;
      /**
       * Pedidos cujo financeiro foi CONCILIADO com os eventos reais do
       * parceiro (financeSource='PARTNER'). Enquanto for menor que o total de
       * pedidos do canal, os valores exibidos seguem sendo estimativa.
       */
      reconciledOrders: number;
    } | null;
    /**
     * `revenueCents` chegou com o app do dono (20/11/2026): opcional porque o
     * painel pode ser publicado antes do servidor que o devolve.
     */
    byChannel: Array<{ channel: OrderChannel; orders: number; revenueCents?: number }>;
    topProducts: Array<{
      productId: string;
      name: string;
      quantity: number;
      revenueCents: number;
    }>;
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
    /**
     * COGS pela autoridade unica do servidor (congelado no pedido > receita >
     * custo manual). E a MESMA BASE POR UNIDADE que a baixa de estoque grava
     * no razao — mas NAO espere que a soma disto bata com
     * `overview.inventory.cmvCents`: os agregados diferem por escopo (este
     * relatorio so conta venda com sessao de mesa e recorta por
     * `bill.closedAt`; o CMV recorta por `stockMovement.createdAt` e inclui
     * balcao e delivery) e por cobertura (prato sem receita nao gera movimento
     * de estoque nenhum). A diferenca e esperada, nao e bug.
     */
    costCents: number;
    /** Degraus que responderam no periodo: FROZEN | RECIPE | MANUAL | UNKNOWN. */
    costSources?: Array<"FROZEN" | "RECIPE" | "MANUAL" | "UNKNOWN">;
    /** Unidades vendidas sem custo cadastrado em nenhum degrau. */
    unitsWithoutCost?: number;
    /**
     * Unidades cujo custo e um PISO: a receita respondeu, mas parte dos
     * ingredientes esta sem preco. A margem delas esta SUPERESTIMADA.
     */
    unitsWithPartialCost?: number;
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
  refunds?: RefundReport;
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
  cohort: "created-in-period";
  observedUntil: string;
  summary: {
    ticketsCreated: number;
    ticketsDelivered: number;
    avgPrepMinutes: number | null;
    avgToReadyMinutes: number | null;
    avgToDeliverMinutes: number | null;
    prepSampleCount: number;
    prepExcludedCount: number;
    toReadySampleCount: number;
    toReadyExcludedCount: number;
    toDeliverSampleCount: number;
    toDeliverExcludedCount: number;
    /**
     * Comandas do periodo que passaram do limite de atraso da filial. Opcional:
     * servidor anterior ao app do dono (20/11/2026) nao devolve.
     */
    lateTickets?: number;
  };
  /**
   * Pronto pelo tempo (R4-3): as comandas prontas no periodo, pela origem do
   * pronto. `timeConfirmed` e `early` (confirmadas na Tela de Tudo) ficam
   * fora das medias do pronto e so aparecem aqui. Servidor antigo nao manda.
   */
  readyHowCounts?: {
    kitchen: number;
    timeConfirmed: number;
    early: number;
    legacy: number;
  };
  stations: Array<{
    station: string;
    tickets: number;
    avgMinutes: number | null;
    sampleCount: number;
    excludedCount: number;
  }>;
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
  /** Teto de troco por pedido (link e pedido do painel). */
  publicOrderMaxChangeCents?: number;
  /** A filial recebe vale-refeicao na maquininha. */
  publicOrderAcceptsVoucher?: boolean;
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
  /** Vias da impressao automatica: comandas (1-5) e via do entregador (0-5). */
  autoPrintTicketCopies: number;
  autoPrintCourierCopies: number;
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
  /** Personalizacao: cor de acao do sistema (hex #rrggbb). null = coral padrao. */
  accentColor: string | null;
  /**
   * PRONTO PELO TEMPO (15/11/2026). Quem diz que o pedido ficou pronto:
   * a tela da cozinha (o padrao, o comportamento de antes) ou o tempo de
   * preparo da loja, com a confirmacao de uma pessoa na Tela de Tudo.
   */
  readyAuthority: ReadyAuthority;
  /** O balcao tambem entra no relogio (so as comandas que nascerem depois). */
  readyClockCounter: boolean;
  /** Quando a Central avisa o gerente do pronto que ninguem confirmou. */
  readyOverdueAlert: ReadyOverdueAlert;
  /**
   * O tempo de preparo da loja, que o relogio le (o "40 a 60"). Mora na
   * Loja (`PUT v1/storefront/config`); aqui so para ler. Ausente na API antiga.
   */
  publicStorePrepMinutesMin?: number;
  publicStorePrepMinutesMax?: number;
  /** Os minutos de rua que a loja soma na entrega (a cozinha nao soma). */
  publicDeliveryExtraMinutes?: number;
  createdAt: string;
  updatedAt: string;
};

/** Quem diz que o pedido ficou pronto (`BranchSettings.readyAuthority`). */
export type ReadyAuthority = "KITCHEN_SCREEN" | "TIME_CONFIRM";

/** Quando a Central avisa do pronto sem confirmacao (`readyOverdueAlert`). */
export type ReadyOverdueAlert = "AT_DEADLINE" | "AFTER_5" | "AFTER_10" | "OFF";

/**
 * Como a comanda ficou pronta: a cozinha marcou (`KITCHEN`), uma pessoa
 * confirmou depois do "deve estar pronta" (`TIME_CONFIRMED`) ou antes dele
 * (`EARLY`). Nulo no pronto de antes da mudanca.
 */
export type ReadyHow = "KITCHEN" | "TIME_CONFIRMED" | "EARLY";

/**
 * GET /kitchen/ready-clock: a hora do servidor e o modo do pronto da filial,
 * para quem tem `order.view` (Cozinha e Bar nao leem Configuracoes).
 */
export type ReadyClock = {
  serverNow: string;
  authority: ReadyAuthority;
  counterOnClock: boolean;
  overdueAlert: ReadyOverdueAlert;
  /** "Pedido atrasado apos" da filial: o atraso de quem esta fora do relogio. */
  lateAfterMinutes: number;
  prepMinutes: { min: number; max: number };
  deliveryExtraMinutes: number;
  snoozeMinutes: number;
  snoozeUndoWindowMs: number;
};

/** Para o que serve o toque (so auditoria: o `readyHow` e do servidor). */
export type ReadyConfirmIntent = "DUE" | "EARLY";

/** De onde veio o toque: cartao, lote do grupo, selecao, folha ou polegar. */
export type ReadyConfirmVia = "card" | "batch" | "selection" | "sheet" | "thumb";

/** Corpo de PATCH /kitchen/orders/:orderId/ready. */
export type ReadyConfirmInput = {
  /** As comandas vivas que a tela via no toque (1 a 20). */
  ticketIds: string[];
  intent: ReadyConfirmIntent;
  via: ReadyConfirmVia;
};

/**
 * O que o confirmar diz que aconteceu com o parceiro:
 * `IFOOD_COURIER_QUEUED` (o entregador do iFood vem buscar), `PARTNER_SWEEP`
 * (a varredura avisa a retirada), `ON_DISPATCH` (so na saida), `MANUAL`
 * (nada saiu; "Avisar" depois), `HELD` (ha cancelamento aberto: nada foi
 * avisado) e `NONE` (nao ha a quem avisar, ou o parceiro ja sabe).
 */
export type ReadyChannelNotice =
  | "IFOOD_COURIER_QUEUED"
  | "PARTNER_SWEEP"
  | "ON_DISPATCH"
  | "MANUAL"
  | "HELD"
  | "NONE";

export type ReadyTicketView = {
  id: string;
  status: KitchenTicketStatus;
  readyAt: string | null;
  readyHow: ReadyHow | null;
  readyByName: string | null;
};

/** Resposta de PATCH /kitchen/orders/:orderId/ready. */
export type ReadyConfirmResult = {
  orderId: string;
  /** `ALREADY_READY`: outro aparelho (ou a cozinha) confirmou antes. */
  outcome: "CONFIRMED" | "ALREADY_READY";
  orderStatus: OrderStatus;
  tickets: ReadyTicketView[];
  channelNotice: ReadyChannelNotice;
  serverNow: string;
};

/** Resposta de PATCH /kitchen/orders/:orderId/snooze (o +5 min). */
export type ReadySnoozeResult = {
  orderId: string;
  /** `ALREADY_SNOOZED`: outro aparelho ja deu o +5; `snoozeToken` nulo. */
  outcome: "SNOOZED" | "ALREADY_SNOOZED";
  dueAt: string;
  deadlineAt: string;
  /** Leva ao desfazer (PATCH .../snooze/undo) por ate 15 s. */
  snoozeToken: string | null;
  serverNow: string;
};

/** Resposta de PATCH /kitchen/orders/:orderId/snooze/undo. */
export type ReadyUndoResult = {
  orderId: string;
  outcome: "UNDONE";
  dueAt: string | null;
  serverNow: string;
};

/** Contexto minimo, nao sensivel e autoritativo da filial autenticada. */
export type BranchRegionalization = Regionalization & {
  tenantId: string;
  branchId: string;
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
  brands?: Array<{ brandId: string }>;
  /** Tirada da loja principal: so vende nas marcas ligadas. */
  mainStoreHidden?: boolean;
  publicNote?: string | null;
  isFeatured?: boolean;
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
  /** A que recebe o produto sem estacao. Ausente em servidor anterior. */
  isDefault?: boolean;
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
    bill?:
      | (Pick<Bill, "id" | "status" | "totalCents" | "paidCents"> & {
          receiptDeclarations?: Array<
            Pick<
              BillReceiptDeclaration,
              "id" | "version" | "status" | "amountCents"
            >
          >;
        })
      | null;
    orders?: Array<{
      id: string;
      status: OrderStatus;
      createdAt: string;
      sentAt?: string | null;
      items?: Array<{
        id: string;
        quantity: number;
        status: OrderItemStatus;
        readyAt?: string | null;
      }>;
      kitchenTickets?: Array<{
        id: string;
        status: KitchenTicketStatus;
        createdAt?: string;
        readyAt?: string | null;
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
  tags?: string[];
  builderKind?: "NONE" | "HALF_AND_HALF";
  id: string;
  tenantId: string;
  branchId: string;
  categoryId: string | null;
  kitchenStationId: string | null;
  /**
   * Para onde vai o produto sem estacao, segundo o servidor. So na lista, e so no
   * produto que depende dela. `null`: a filial nao tem nenhuma estacao ativa e a
   * venda e recusada. Ver `lib/station-sale.js`.
   */
  fallbackStation?: { id: string; name: string } | null;
  type: ProductType;
  sku: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  /** Optional during rolling deployments and for legacy product fixtures. */
  videoUrl?: string | null;
  galleryImageUrls?: string[];
  priceCents: number;
  /**
   * Preco de antes (Loja publica 2.0): o "De R$ X" riscado na loja. `null` =
   * sem promocao. Ausente quando o servidor e anterior a esta versao.
   */
  compareAtCents?: number | null;
  /**
   * Custo MANUAL — o campo editavel do formulario, e apenas o ultimo degrau da
   * precedencia. NAO derive margem daqui: use `effectiveCostCents`.
   */
  costCents: number;
  /**
   * Veredito da autoridade unica de custo do servidor
   * (services/api/src/costing/cogs.ts): receita > custo manual. `null` quando
   * nenhum degrau tem custo cadastrado. Ausente quando o servidor e anterior
   * a esta versao.
   */
  effectiveCostCents?: number | null;
  /** Degrau que respondeu pelo custo acima. */
  costSource?: "RECIPE" | "MANUAL" | "UNKNOWN";
  preparationTimeMinutes: number | null;
  isActive: boolean;
  isAvailable: boolean;
  /**
   * ORDEM DA VITRINE. O cardapio publico ordena por (sortOrder, nome), entao
   * este numero e a posicao do item dentro da secao dele — nao um peso, nao uma
   * prioridade de cozinha.
   *
   * Vale `0` para todo produto que nunca foi organizado (o default da coluna).
   * Uma secao inteira em `0` NAO significa "sem ordem": significa que o
   * desempate por nome decide, e ai a ordem e a do banco, nao a que o dono
   * imagina — ver `menu.showcase.js`.
   */
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  category?: Category | null;
  kitchenStation?: KitchenStation | null;
  modifierGroups?: ProductModifierGroup[];
};

export type Modifier = {
  priceMultiplierBps?: number;
  imageUrl?: string | null;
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
  builderRole?: "STANDARD" | "SIZE" | "HALVES";
  pricingMode?: "ADDITIVE" | "MAX_OF_SELECTED";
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
  builderRole?: "STANDARD" | "SIZE" | "HALVES";
  pricingMode?: "ADDITIVE" | "MAX_OF_SELECTED";
  name: string;
  description?: string | null;
  minSelected: number;
  maxSelected: number;
  isRequired?: boolean;
  isActive?: boolean;
  sortOrder?: number;
};

export type ModifierInput = {
  priceMultiplierBps?: number;
  imageUrl?: string | null;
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
  tags?: string[];
  builderKind?: "NONE" | "HALF_AND_HALF";
  categoryId?: string | null;
  kitchenStationId?: string | null;
  type?: ProductType;
  sku?: string | null;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  videoUrl?: string | null;
  galleryImageUrls?: string[];
  priceCents: number;
  /** `null` limpa. So vai quando a API conhece o campo (ver ProductForm). */
  compareAtCents?: number | null;
  costCents?: number;
  preparationTimeMinutes?: number | null;
  /**
   * Posicao de UM produto. Serve para nascer numa posicao escolhida; para
   * reordenar a secao inteira existe `api.reorderProducts`, que grava a lista
   * toda de uma vez.
   */
  sortOrder?: number;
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
  /**
   * Vinculo do item com a comanda, como o DETALHE do pedido devolve
   * (`findOne`: `kitchenTicketItems.kitchenTicket.kitchenStation`). E daqui
   * que sai a praca do item; a lista nao traz o vinculo.
   */
  kitchenTicketItems?: Array<{
    id: string;
    kitchenTicketId: string;
    orderItemId: string;
    kitchenTicket?: {
      id: string;
      status: KitchenTicketStatus;
      kitchenStation?: Pick<KitchenStation, "id" | "name" | "type"> | null;
    } | null;
  }>;
};

export type Order = {
  id: string;
  /** A marca da loja que vendeu; nulo na filial sem marca. */
  brand?: { name: string } | null;
  tenantId: string;
  branchId: string;
  tableSessionId: string | null;
  channel: OrderChannel;
  /**
   * Origem COMERCIAL, distinta de `channel`.
   *
   * `channel` diz mesa/balcao/retirada/entrega; nao diz por onde a venda
   * entrou. Um pedido do iFood e um do link publico sao ambos `DELIVERY` e
   * seriam indistinguiveis na lista sem este campo.
   */
  origin?: OrderOrigin;
  originRef?: string | null;
  code?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  subtotalCents?: number;
  totalCents?: number;
  fulfillmentNote?: string | null;
  /** Como o cliente vai pagar (pedido feito no painel). */
  paymentIntent?: PublicOrderPaymentIntent | null;
  /** Dinheiro: com quanto o cliente vai pagar; nulo = leva contado. */
  cashTenderedCents?: number | null;
  /**
   * Como o pedido da LOJA ONLINE foi pago, lido do ticket do link (PR S2).
   * `null` fora do link, na mesa do link ou sem ticket; AUSENTE na API
   * antiga (tratar como `null`). Ver `components/orders/link-payment.ts`.
   */
  linkPayment?: OrderLinkPayment | null;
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
  /**
   * Agendamento congelado no vinculo de canal (iFood).
   *
   * Vem na LISTA e no DETALHE porque a fila de aceite
   * (`channelOrdersAwaiting`) so devolve pedidos DRAFT: assim que o pedido e
   * aceito ele sai de la, e sem este campo o chip AGENDADO sumia no exato
   * instante em que o relogio de atraso comecava a contar.
   *
   * Ausente/null = pedido imediato (ou sem canal). Null nunca vira IMMEDIATE.
   */
  channelLink?: OrderChannelSchedule | null;
};

/**
 * Minimal, PII-free order projection used by the bounded auto-print feed.
 * It intentionally is not an `Order`: callers must not assume that customer,
 * totals, items, tenant or branch fields were transferred just to print a
 * kitchen ticket.
 */
export type AutoPrintCandidateOrder = Pick<
  Order,
  "id" | "origin" | "status" | "sentAt"
> & {
  kitchenTickets: Array<{
    id: string;
    createdAt: string;
    kitchenStation: { type: string } | null;
    /** Comanda de alteracao; o aviso CANCELADO sai mesmo de pedido cancelado. */
    changeKind?: string | null;
    /** Uma Central do MaWall Desktop ja pegou esta comanda. */
    printedByCentral?: boolean;
    /** A filial tem Central ativa: o navegador espera ela reservar. */
    centralActive?: boolean;
  }>;
};

export type AutoPrintCandidate = {
  ticketId: string;
  candidateAt: string;
  order: AutoPrintCandidateOrder;
};

export type ProductionReceiptCandidate = {
  orderId: string;
  candidateAt: string;
  documentType: "ORDER_RECEIPT";
  order: Pick<Order, "id" | "origin" | "status" | "sentAt">;
};

/**
 * Quem esta consumindo o feed de impressao nesta filial, AGORA.
 *
 * `configured: false` (ambiente sem espelho) e `error` chegam de proposito:
 * "ninguem imprimindo" e "nao consegui perguntar" levam a acoes opostas, e uma
 * tela que confunde os dois manda o operador conferir a impressora que esta boa.
 */
export type PrintFeedWatchStatus = {
  watchers: Array<{
    deviceId: string;
    atMs: number;
    watchingSinceMs: number | null;
  }>;
  lastBeatAtMs: number | null;
  configured: boolean;
  error: string | null;
  attended: boolean;
  unattendedSinceMs: number | null;
  heartbeatIntervalMs: number;
};

/** Agendamento do pedido de canal, como a lista de pedidos o recebe. */
export type OrderChannelSchedule = {
  /** 'IMMEDIATE' | 'SCHEDULED' do parceiro. Null = nao informado. */
  orderTiming: string | null;
  /** Inicio da janela de entrega prometida ao cliente. */
  scheduledTo: string | null;
  /** Momento de COMECAR o preparo. O atraso conta a partir daqui. */
  preparationStartAt: string | null;
  /**
   * Instante em que o PARCEIRO criou o pedido. O SLA de aceite (8 min do
   * iFood) conta daqui — `createdAt` local nasce no polling, ate 30 s depois.
   * Opcional: backend anterior a coluna nao o devolve.
   */
  partnerCreatedAt?: string | null;
  /** Ultimo status publicado pelo parceiro (ex.: CONFIRMED, CANCELLED). */
  externalStatus?: string | null;
  /**
   * Quem entrega: 'MERCHANT' (frota propria) ou 'IFOOD'. Vem na comanda do KDS
   * (`ticketInclude` do servidor) para o passe dizer "aguardando despacho" ou
   * "o entregador do iFood coleta" no lugar do botao. Null = nao informado, que
   * conta como frota propria.
   */
  deliveredBy?: string | null;
  /**
   * Estado do cancelamento de canal, SO para pedido CANCELLED (o cartao da
   * lista precisa distinguir "solicitado ao iFood" de "cancelado pelo iFood"
   * e de "o iFood recusou" sem uma chamada de logistica por pedido).
   */
  cancellation?: ChannelCancellationState | null;
  /**
   * Cancelamento pedido pelo CLIENTE, como a LISTA o traz (`GET /orders`).
   * `null` = nunca houve; ausente = API antiga ou o detalhe (que le a
   * logistica). `pending` e o `canDecide` da logistica.
   */
  consumerCancellation?: OrderListConsumerCancellation | null;
  /**
   * O aviso de pronto ao parceiro (pronto pelo tempo, 15/11/2026): a ultima
   * linha `READY_TO_PICKUP` do diario, so em pedido READY/DELIVERED com
   * vinculo. Nulo antes do pronto e sem linha; ausente na API antiga.
   */
  readyNotice?: OrderChannelReadyNotice | null;
};

/** Estado do aviso de pronto no diario de comandos ao parceiro. */
export type OrderChannelReadyNotice = {
  status:
    | "PENDING"
    | "IN_FLIGHT"
    | "SUCCEEDED"
    | "REJECTED"
    | "FAILED"
    | "ABANDONED";
  /** Quando o aviso foi pedido (ISO). */
  at: string;
};

export type OrderListConsumerCancellation = {
  state:
    | "PENDING"
    | "DECISION_SENT"
    | "DECISION_REFUSED"
    | "ACCEPTED"
    | "DENIED"
    | "EXPIRED";
  pending: boolean;
  requestedAt: string;
  /** Prazo para decidir, so se o parceiro o publicou. */
  expiresAt: string | null;
};

export type DeliveryOrderSummary = {
  id: string;
  code: string;
  addressLine: string;
  status: "PENDING" | "ASSIGNED" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
  deliveryFeeCents: number | null;
  courierId: string | null;
  /** Quando a corrida saiu da loja ("saiu ha N min"). Ja vem na lista. */
  dispatchedAt?: string | null;
};

export type OrdersPage = {
  data: Order[];
  total: number;
  page: number;
  limit: number;
  /**
   * A hora do SERVIDOR na resposta (pronto pelo tempo): o "deve estar
   * pronta" de cada comanda conta contra ela. Ausente na API antiga.
   */
  serverNow?: string;
};

export type OrderOrigin =
  | "INTERNAL"
  | "PUBLIC_LINK"
  | "IFOOD"
  | "NINETYNINE_FOOD";

export type OrdersSummary = {
  asOf: string;
  total: number;
  byStatus: Partial<Record<OrderStatus, number>>;
  byOrigin: Partial<Record<OrderOrigin, number>>;
  /** Additive: absent while this frontend is served with an older API. */
  activeByOrigin?: Record<OrderOrigin, number>;
  awaitingChannel: number;
  lateCount: number;
};

export type AwaitingChannelOrdersPage = CursorPage<AwaitingChannelOrder> & {
  summary: {
    total: number;
    oldestCreatedAt: string | null;
    overdueCount: number;
    overdueAfterSeconds: number;
  };
};

/** Lastro de estoque de um produto do cardapio. */
export type StockCoverage = "OK" | "AT_RISK" | "OUT" | "UNTRACKED";

export type MenuStockDiagnosis = {
  summary: {
    products: number;
    /** Vende sem baixar estoque: nao tem ficha tecnica. */
    untracked: number;
    /** Publicado em canal externo sem lastro — o caso mais caro. */
    publishedWithoutStock: number;
    atRisk: number;
    out: number;
    ingredientsBelowMinimum: number;
  };
  products: Array<{
    productId: string;
    name: string;
    isActive: boolean;
    isAvailable: boolean;
    coverage: StockCoverage;
    /** Vazio = so vende aqui. */
    channels: string[];
    limitingIngredients: Array<{
      ingredientId: string;
      name: string;
      unit: string;
      currentStock: number;
      minimumStock: number;
    }>;
  }>;
  ingredients: Array<{
    ingredientId: string;
    name: string;
    unit: string;
    currentStock: number;
    minimumStock: number;
    /** Produtos que param de sair quando este insumo acabar. */
    supports: Array<{
      productId: string;
      name: string;
      publishedOn: string[];
    }>;
  }>;
};

/** Pedido de canal externo aguardando aceite — o que a chamada mostra. */
export type AwaitingChannelOrder = {
  id: string;
  brandId?: string | null;
  brand?: { name: string } | null;
  code: string | null;
  origin: OrderOrigin;
  originRef: string | null;
  channel: OrderChannel;
  customerName: string | null;
  customerPhone: string | null;
  fulfillmentNote: string | null;
  subtotalCents: number;
  totalCents: number;
  createdAt: string;
  /**
   * Agendamento na fila de aceite (opcional: a chamada degrada sem chip se o
   * backend ainda nao devolver).
   *
   * CORRIGIDO EM 29/08/2026 — o texto anterior dizia que "SCHEDULED muda o
   * SLA: a confirmacao conta de `preparationStartAt`, nao da chegada". E
   * FALSO, e era a semente documental do defeito. O criterio do portal
   * (/pt-BR/docs/food/guides/modules/order/homologation) e literal:
   * "Confirme pedidos dentro do SLA maximo de 8 minutos para pedidos DELIVERY
   * e TAKEOUT, INDEPENDENTE do orderTiming (imediato ou agendado)". O relogio
   * de ACEITE conta SEMPRE da chegada (`partnerCreatedAt ?? createdAt`) — ver
   * `channelAcceptanceDeadlineMs` em components/orders/orders.utils.ts, que
   * nem aceita mais `orderTiming`/`preparationStartAt` na entrada.
   * `preparationStartAt` e outro relogio: o de nao abrir a cozinha cedo.
   */
  orderTiming?: string | null;
  scheduledTo?: string | null;
  /** Momento de COMECAR o preparo — o backend ja o resolve para o agendado. */
  preparationStartAt?: string | null;
  /** Relogio do PARCEIRO: o SLA de aceite conta daqui (ver OrderChannelSchedule). */
  partnerCreatedAt?: string | null;
  /**
   * Exibicao OBRIGATORIA na chamada de aceite (homologacao iFood). Todos
   * opcionais: a chamada degrada sem eles num backend anterior.
   *
   * `deliveryObservations` e o delivery.observations do parceiro, lido da
   * nota do pedido (`Obs.:`) pelo backend — pode ter varias linhas.
   */
  deliveryObservations?: string | null;
  /** Observacao do PEDIDO (extraInfo, linha `Obs. do pedido:`) — para a loja. */
  orderObservations?: string | null;
  pickupCode?: string | null;
  /** Localizador que o ENTREGADOR digita no 0800 do iFood. */
  customerPhoneLocalizer?: string | null;
  customerDocument?: string | null;
  payment?: ChannelOrderLogistics["payment"];
  benefits?: ChannelOrderLogistics["benefits"];
  items: Array<{
    id: string;
    quantity: number;
    unitPriceCents: number;
    notes: string | null;
    product: { name: string };
  }>;
};

/**
 * Logistica do pedido de canal (GET /channel-orders/:orderId/logistics).
 *
 * `pickupCode` e o codigo que o ENTREGADOR informa na COLETA — a tela exibe
 * para conferencia, sem assumir comprimento fixo. `customerPhoneLocalizer` e o
 * localizador de 8 digitos que o cliente usa na entrega propria (expira 3h
 * apos a entrega). `courier` so existe quando o iFood alocou entregador
 * (evento ASSIGN_DRIVER) — a API do parceiro NAO expoe telefone nem placa.
 */
export type ChannelOrderLogistics = {
  pickupCode: string | null;
  customerPhoneLocalizer: string | null;
  deliveredBy: string | null;
  /**
   * O pedido pode "Sair para entrega" no parceiro: pronto (READY/DELIVERED) ou
   * sem etapa de preparo aqui. Calculado no servidor pela MESMA regra com que
   * `notifyDispatched` recusa (`channelDispatchReady`). Ausente na API antiga.
   * Fica DEPOIS dos tres primeiros campos: `channel-logistics-contract` fixa
   * que o tipo comeca por eles.
   */
  dispatchReady?: boolean;
  /**
   * O "Avisar" manual do pronto vale agora: a cozinha terminou (S7, pronto
   * pelo tempo, 15/11/2026). A MESMA regra com que `notifyReady` recusa com
   * 409; ausente na API antiga.
   */
  readySignalReady?: boolean;
  courier: {
    name: string | null;
    vehicleType: string | null;
    photoUrl: string | null;
  } | null;
  /** Eventos DELIVERY em ordem de chegada — append-only no backend. */
  timeline: Array<{ fullCode: string; at: string }>;
  trackingAvailable: boolean;
  /**
   * Agendamento congelado no espelho na materializacao (homologacao iFood):
   * `orderTiming` IMMEDIATE|SCHEDULED; `preparationStartAt` e a hora de ABRIR
   * a cozinha — antes dela o preparo NAO pode comecar.
   *
   * CORRIGIDO EM 29/08/2026: a frase que vinha aqui ("o SLA de confirmacao de
   * agendado conta a partir dela, nao do createdAt") esta ERRADA. O criterio
   * do portal (/pt-BR/docs/food/guides/modules/order/homologation) diz
   * "Confirme pedidos dentro do SLA maximo de 8 minutos para pedidos DELIVERY
   * e TAKEOUT, INDEPENDENTE do orderTiming (imediato ou agendado)". Sao DOIS
   * relogios diferentes: o de ACEITE conta da CHEGADA (sempre), e este aqui
   * so decide quando a cozinha pode abrir. Confundi-los atrasava o aceite de
   * todo pedido agendado ate o iFood cancelar com penalidade.
   */
  schedule: {
    orderTiming: string | null;
    scheduledTo: string | null;
    preparationStartAt: string | null;
  } | null;
  /**
   * Exibicao obrigatoria de homologacao: bandeira do cartao, pre-pago no app
   * ou cobranca na entrega, e troco em dinheiro (`changeForCents`). Campo
   * ausente e null LEGITIMO — o payload do parceiro nem sempre traz bandeira.
   */
  payment: {
    methods: Array<{
      method: string | null;
      brand: string | null;
      prepaid: boolean | null;
      changeForCents: number | null;
    }>;
  } | null;
  /** Cupons/beneficios com patrocinador (IFOOD paga vs LOJA paga). */
  benefits: Array<{
    valueCents: number;
    sponsor: string | null;
    description: string | null;
  }> | null;
  /** CPF/CNPJ que o cliente pediu na nota — exibicao obrigatoria. */
  customerDocument: string | null;
  /**
   * Disputa ABERTA da Plataforma de Negociacao, se houver. `alternatives`
   * sao as CONTRAPROPOSTAS que o proprio HANDSHAKE_DISPUTE trouxe, com os
   * limites do parceiro: a tela monta um botao por alternativa — nunca por
   * cenario. Opcional: backend anterior ao campo nao o devolve (sem ele, so
   * aceitar/rejeitar existem).
   */
  dispute: {
    disputeId: string;
    action: string | null;
    scenario: string | null;
    expiresAt: string | null;
    alternatives?: ChannelDisputeAlternative[];
    /**
     * Motivos que o PROPRIO evento ofereceu para aceitar o cancelamento
     * (`metadata.acceptCancellationReasons`). Lista vazia = o aceite vai sem
     * motivo. Nunca uma lista local: hardcode reprova a homologacao.
     */
    acceptReasons?: string[];
    /**
     * O que o iFood faz sozinho se ninguem responder ate o prazo
     * (`REJECT_CANCELLATION`, `ACCEPT_CANCELLATION`...). `null` = o evento
     * nao disse, e a tela nao inventa.
     */
    timeoutAction?: string | null;
  } | null;
  /**
   * Codigos de cancelamento desta conexao que ja estao na faixa de aviso ou
   * ESGOTADOS nas ultimas 12 h. Lista vazia num dia normal — o alerta so
   * aparece quando ha o que alertar, e antes de abrir o formulario.
   */
  cancellationQuota?: ChannelCancellationQuota[];
  /**
   * O estado HONESTO do cancelamento pedido daqui (POST :id/cancel): o
   * pedido cancela localmente na hora e o veredito do iFood chega depois.
   * `null` = nenhum cancelamento de canal em curso. `canReopen` e o backend
   * dizendo que o parceiro NAO cancelou e que ha estado anterior guardado.
   */
  cancellation: ChannelOrderCancellation | null;
  /**
   * O cancelamento pedido pelo CLIENTE (CONSUMER_CANCELLATION_REQUESTED) e a
   * resposta da loja a ele. `null` = o cliente nao pediu. Opcional: backend
   * anterior ao campo nao o devolve.
   */
  consumerCancellation?: ChannelConsumerCancellation | null;
};

/**
 * Uma contraproposta oferecida pelo iFood na disputa. `type` e o do parceiro
 * (REFUND, ADDITIONAL_TIME, BENEFIT...); o backend so traduz REFUND e
 * ADDITIONAL_TIME — os outros aparecem como informacao, sem botao que
 * devolveria 400. Limites `null` = o parceiro nao limitou.
 */
export type ChannelDisputeAlternative = {
  id: string;
  type: string;
  maxAmountCents: number | null;
  allowedAmountsCents: number[] | null;
  allowedMinutes: number[] | null;
};

export type ChannelConsumerCancellationState =
  | "PENDING"
  | "DECISION_SENT"
  | "DECISION_REFUSED"
  | "ACCEPTED"
  | "DENIED"
  | "EXPIRED";

export type ChannelConsumerCancellation = {
  state: ChannelConsumerCancellationState;
  requestedAt: string;
  reason: string | null;
  code: string | null;
  stage: string | null;
  /** Prazo para decidir, SO se o parceiro o publicou — nunca inventado. */
  expiresAt: string | null;
  decision: "ACCEPT" | "DENY" | null;
  commandStatus: string | null;
  partnerReason: string | null;
  /** Os dois botoes fazem sentido: pendente, no prazo e sem decisao. */
  canDecide: boolean;
};

export type ChannelCancellationState =
  | "REQUESTED"
  | "CANCELLED_BY_PARTNER"
  | "REFUSED_BY_PARTNER"
  | "UNCONFIRMED_BY_PARTNER"
  | "NOT_DELIVERED_TO_PARTNER";

export type ChannelOrderCancellation = {
  state: ChannelCancellationState;
  commandStatus: string | null;
  requestedAt: string | null;
  requestedBy: string | null;
  requestedByName: string | null;
  reason: string | null;
  cancellationCode: string | null;
  partnerReason: string | null;
  canReopen: boolean;
};

/**
 * A COTA DO PARCEIRO para um codigo de cancelamento: o iFood aceita no
 * maximo 5 cancelamentos com o MESMO codigo a cada 12 h e IGNORA a partir do
 * sexto — sem erro util, o pedido simplesmente segue vivo la. Opcional:
 * backend anterior ao campo nao o devolve e a tela degrada para a lista sem
 * numero nenhum.
 */
export type ChannelCancellationQuota = {
  code: string;
  used: number;
  remaining: number;
  exhausted: boolean;
  /** Faixa de aviso (4 de 5): ainda cabe uma tentativa. */
  warning: boolean;
  maxPerCode: number;
  /** Quando a cota volta a subir. `null` quando nao houve tentativa. */
  resetsAt: string | null;
};

/**
 * Motivo de cancelamento vindo DIRETO do iFood. A lista e dinamica por pedido
 * — hardcode de codigos/textos REPROVA a homologacao, entao este tipo nunca
 * vira enum e a tela nunca inventa um item que a API nao devolveu.
 */
export type ChannelCancellationReason = {
  code: string;
  description: string;
  quota?: ChannelCancellationQuota;
};

/** Disputa da Plataforma de Negociacao (HANDSHAKE_DISPUTE) vista da central. */
export type ChannelDisputeSummary = {
  brandId?: string | null;
  disputeId: string;
  /** Pedido espelhado local; null quando a disputa chegou antes do espelho. */
  orderId: string | null;
  externalId: string;
  action: string | null;
  scenario: string | null;
  expiresAt: string | null;
  status: string;
  createdAt: string;
};

/**
 * Resposta a uma disputa. Valores monetarios em CENTAVOS inteiros e tempo em
 * minutos inteiros — o BACKEND traduz para o dialeto do parceiro: resolve o
 * `alternativeId` no metadata do HANDSHAKE_DISPUTE guardado na disputa e
 * converte centavos/minutos. REJECT exige `reason` (o parceiro devolve 400
 * DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT sem ele — provado por sonda).
 */
export type ChannelDisputeResponse =
  /**
   * ACCEPT com `reason` quando o evento trouxe `acceptCancellationReasons`:
   * a doc do accept exige um dos codigos DAQUELA disputa, e o backend recusa
   * antes da rede o que estiver fora da lista. Sem lista, aceite sem corpo.
   */
  | { kind: "ACCEPT"; body?: { reason: string; detailReason?: string } }
  | { kind: "REJECT"; body: { reason: string } }
  | {
      kind: "ALTERNATIVE";
      body:
        | { type: "REFUND"; amountCents: number }
        | { type: "ADDITIONAL_TIME"; minutes: number };
    };

/**
 * `source` diz QUEM validou: 'LOCAL' compara com o valor do pedido no nosso
 * espelho; 'PARTNER' significa que o endpoint do iFood confirmou. Parceiro
 * indisponivel nao derruba a conferencia local.
 */
export type PickupCodeValidation = {
  valid: boolean;
  source: "LOCAL" | "PARTNER";
};

/**
 * Confirmacao de entrega na porta. `unavailable` marca erro do parceiro —
 * o backend nunca devolve 500 cru aqui; a tela mostra o estado honesto.
 */
export type DeliveryCodeVerification = {
  valid: boolean;
  unavailable?: boolean;
  message?: string;
};

/**
 * Posicao do entregador (so logistica do iFood, so apos ASSIGN_DRIVER; o
 * backend cacheia 30s por causa do rate limit do parceiro). Shape parcial
 * confirmado na doc — campos opcionais de proposito, o parser e tolerante.
 * Sandbox nao mobiliza entregador fisico: `unavailable` e o estado esperado
 * em loja de teste, nunca um erro a esconder.
 */
export type TrackingInfo =
  | {
      unavailable: true;
      reason: "NOT_ALLOCATED" | "NOT_IFOOD_LOGISTICS" | "PROVIDER_ERROR";
    }
  | {
      unavailable?: false;
      /**
       * Nulos LEGITIMOS num 2xx: o adapter zera coordenada ausente ou 0,0
       * (Golfo da Guine — comportamento provado do sandbox). Renderizar exige
       * guarda de tipo; `latitude.toFixed` sem ela derruba o painel.
       */
      latitude?: number | null;
      longitude?: number | null;
      expectedDelivery?: string | null;
      trackDate?: string | null;
      pickupEtaStart?: string | null;
      deliveryEtaEnd?: string | null;
    };

/* ------------------------------------------------------------------ *
 * ONDA 3 — Avaliacoes, Sob Demanda (shipping) e Prontidao de producao *
 * ------------------------------------------------------------------ */

/**
 * Avaliacao da loja no parceiro, espelhada em ChannelReview.
 *
 * `rating` e `comment` sao NULOS legitimos: o iFood permite nota sem texto e
 * (em pesquisas) texto sem nota. Renderizar `rating ?? 0` mentiria uma nota
 * zero que o cliente nunca deu — por isso o tipo carrega o null ate a tela.
 * `answered` e a verdade LOCAL: vira true quando a nossa resposta foi gravada,
 * e o sync do parceiro nunca a sobrescreve para false.
 */
export type ChannelReview = {
  id: string;
  /** Id da avaliacao no parceiro — util para suporte, nunca para chave de UI. */
  externalId: string;
  /** Pedido local vinculado; null quando a avaliacao chegou sem pedido nosso. */
  orderId: string | null;
  rating: number | null;
  comment: string | null;
  customerName: string | null;
  publishedAt: string | null;
  answered: boolean;
  answerText: string | null;
  answeredAt: string | null;
  /**
   * Estado do ENVIO da resposta ao parceiro, calculado no backend a partir do
   * diario de comandos. Separado de `answered` (gravacao LOCAL) de proposito:
   * "respondido aqui, ainda nao publicado la" e o estado normal enquanto a
   * homologacao do modulo Review nao sai, e sem este campo a tela mostrava a
   * resposta com data como se o cliente ja a tivesse lido.
   *
   * `null` = nunca houve comando (a resposta veio do proprio parceiro).
   */
  answerDelivery: ChannelReviewAnswerDelivery | null;
  /** Motivo tecnico da recusa do parceiro; null quando nao houve. */
  answerError: string | null;
};

/**
 * REJECTED/FAILED/ABANDONED sao finais e SEM resposta publicada — o backend
 * aceita uma tentativa nova nesses tres, e so nesses tres.
 *
 * ALREADY_ANSWERED e final COM resposta publicada: o parceiro recusou o
 * envio (409/422) porque ja existe resposta la. Nao ha "enviar de novo".
 */
export type ChannelReviewAnswerDelivery =
  | "PENDING"
  | "IN_FLIGHT"
  | "SENT"
  | "REJECTED"
  | "FAILED"
  | "ABANDONED"
  | "NOT_ANSWERABLE"
  | "ALREADY_ANSWERED";

/** A avaliacao como o PARCEIRO a ve agora, ao lado do nosso espelho. */
export type ChannelReviewPartnerView = {
  fetchedAt: string;
  unavailable: boolean;
  reason: string | null;
  partner: {
    id: string;
    rating: number | null;
    comment: string | null;
    customerName: string | null;
    orderId: string | null;
    createdAt: string | null;
    answered: boolean;
    answer: { text: string; createdAt: string | null } | null;
  } | null;
  mirror: {
    id: string;
    answered: boolean;
    answerText: string | null;
    answeredAt: string | null;
    answeredByUserId: string | null;
  };
};

/**
 * Resumo das avaliacoes. Todos os campos anulaveis: quando o parceiro nao
 * expoe o sumario o backend devolve `null` no lugar do objeto inteiro, e
 * `average: null` nunca pode virar 0,0 estrelas na tela.
 */
export type ChannelReviewSummary = {
  average: number | null;
  count: number | null;
  /** Nota (como texto, ex. "5") -> quantidade. Ausente = sem distribuicao. */
  distribution: Record<string, number> | null;
  validCount?: number | null;
};

/**
 * O espelho de avaliacoes esta REALMENTE alimentado?
 *
 * Lista vazia e ambigua: "nenhuma avaliacao esperando resposta" e "o modulo
 * Review nunca devolveu uma linha (403 no Portal do parceiro)" produzem a
 * MESMA resposta `items: []`. Sem este campo a tela escolhia a leitura
 * otimista e afirmava "nada pendente com o cliente" para uma loja com
 * avaliacoes de 1-2 estrelas acumuladas sem resposta no app do iFood.
 */
export type ChannelReviewMirrorState = {
  ok: boolean;
  /** Motivo tecnico do skip quando `ok` e false. Null so quando `ok`. */
  reason: string | null;
  /** Ultima varredura COMPLETA. Null = nenhuma ate agora. */
  syncedAt: string | null;
};

export type ChannelReviewsPage = {
  connections?: { publicId: string; displayName: string }[];
  items: ChannelReview[];
  page: number;
  size: number;
  total: number;
  summary: ChannelReviewSummary | null;
  mirror: ChannelReviewMirrorState;
};

export type ChannelReviewsQuery = {
  answered?: boolean;
  minRating?: number;
  page?: number;
  size?: number;
};

/**
 * Resposta a uma avaliacao. O backend grava a resposta local e ENFILEIRA
 * ANSWER_REVIEW no diario de comandos (retry + auditoria) — o 2xx aqui prova
 * gravacao local e enfileiramento, NAO que o iFood ja publicou, e e por isso
 * que `answerDelivery` volta `PENDING` e nao "enviado".
 *
 * Os campos sao os que o backend REALMENTE devolve (`{ok, answeredAt,
 * answerDelivery}`); os opcionais que existiam aqui antes (`id`, `answered`,
 * `enqueued`) nunca chegaram em nenhuma resposta.
 */
export type ChannelReviewAnswerResult = {
  ok: boolean;
  answeredAt: string;
  answerDelivery: ChannelReviewAnswerDelivery;
};

/**
 * CONSULTA AO VIVO NO IFOOD (homologacao do modulo Review).
 *
 * Diferente da lista acima (o ESPELHO no nosso banco), estas rotas falam com
 * o parceiro a cada chamada: os filtros `page`/`pageSize`/`dateFrom`/`dateTo`
 * chegam a ele, a resposta e publicada na hora e a recusa DELE volta na
 * resposta de erro (`payload.code`, `payload.message`, `payload.partnerStatus`).
 */
export type ChannelReviewReply = {
  text: string;
  from: string | null;
  createdAt: string | null;
};
export type ChannelReviewQuestion = {
  id: string | null;
  type: string | null;
  title: string | null;
  answers: { id: string | null; title: string | null }[];
};
export type ChannelReviewLiveItem = {
  externalId: string;
  mirrorId: string | null;
  rating: number | null;
  comment: string | null;
  customerName: string | null;
  orderId: string | null;
  createdAt: string | null;
  answered: boolean;
  answer: { text: string; createdAt: string | null } | null;
  status: string | null;
  visibility: string | null;
  version: string | null;
  replies: ChannelReviewReply[];
  order: {
    id: string | null;
    shortId: string | null;
    createdAt: string | null;
  } | null;
  questions: ChannelReviewQuestion[];
  surveyId: string | null;
};
export type ChannelReviewLivePage = {
  connectionId: string;
  fetchedAt: string;
  dateFrom: string | null;
  dateTo: string | null;
  page: number;
  pageSize: number;
  requestedPageSize: number;
  returnedCount: number;
  total: number | null;
  pageCount: number | null;
  hasNextPage: boolean;
  items: ChannelReviewLiveItem[];
};
export type ChannelReviewLiveQuery = {
  connectionPublicId?: string;
  connectionId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
};
export type ChannelReviewLiveDetail = {
  connectionId: string;
  fetchedAt: string;
  item: ChannelReviewLiveItem;
};
export type ChannelReviewLiveAnswerResult = {
  ok: true;
  connectionId: string;
  externalId: string;
  answeredAt: string;
  length: number;
};

/**
 * Cotacao do Sob Demanda: entregador do iFood para um pedido do NOSSO canal.
 *
 * `unavailable` e resposta legitima (sem cobertura, fora de horario, modulo
 * nao habilitado) — nunca excecao. No ramo disponivel, `feeCents` e
 * `etaMinutes` sao anulaveis: preco desconhecido nao vira "R$ 0,00" nem
 * "chega agora".
 */
export type ChannelShippingQuote =
  | { unavailable: true; reason: string }
  | {
      unavailable?: false;
      quoteId: string;
      feeCents: number | null;
      etaMinutes: number | null;
      expiresAt: string | null;
    };

/**
 * Estado do pedido de entregador. O 202 do parceiro NAO promete entregador:
 * REQUESTED e "procurando", e so o evento REQUEST_DRIVER_SUCCESS promove para
 * ASSIGNED. Tratar 202 como sucesso final seria prometer ao cliente um
 * entregador que talvez nunca apareca.
 */
export type ChannelDriverRequestStatus =
  "QUOTED" | "REQUESTED" | "ASSIGNED" | "FAILED" | "CANCELLED";

export type ChannelDriverRequest = {
  id: string;
  deliveryOrderId: string | null;
  /** UUID do pedido no iFood — base do trackingUrl publico do cliente. */
  externalOrderId: string | null;
  /**
   * Quando o pedido passou a EXISTIR no iFood. Registrar nao e ter entregador:
   * o entregador continua sendo `status`, e so REQUEST_DRIVER_SUCCESS o promove.
   */
  externalOrderAt: string | null;
  quoteId: string | null;
  feeCents: number | null;
  etaMinutes: number | null;
  status: ChannelDriverRequestStatus;
  trackingUrl: string | null;
  failureReason: string | null;
  /** Score do Safe Delivery quando o parceiro expoe; null = nao ha leitura. */
  safeDeliveryScore: number | null;
  createdAt: string;
  updatedAt: string;
};

/** Resposta do POST de solicitacao — `id` alimenta o cancelamento. */
export type ChannelDriverRequestResult = {
  status: ChannelDriverRequestStatus;
  id?: string;
  trackingUrl?: string | null;
  externalOrderId?: string | null;
};

/**
 * O DADO que falta para registrar o pedido no iFood.
 *
 * Vocabulario FECHADO, espelho de `ExternalOrderGap` no backend: cada codigo
 * vira um campo do formulario e um texto em portugues. "Pedido incompleto" sem
 * dizer o que falta obriga o dono a adivinhar entre uma duzia de campos.
 */
export type ChannelExternalOrderGap =
  | "CUSTOMER_NAME"
  | "PHONE"
  | "STREET"
  | "NUMBER"
  | "DISTRICT"
  | "CITY"
  | "STATE"
  | "POSTAL_CODE"
  | "COORDINATES"
  | "ITEMS"
  | "ITEM_PRICE"
  | "MERCHANT_FEE";

/** O endereco estruturado que o operador completa na tela. */
export type ChannelExternalOrderDraft = {
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  /** So digitos (55 + DDD + numero). `null` = telefone inutilizavel. */
  phone: string | null;
};

/**
 * O que a tela precisa saber ANTES do clique de confirmar.
 *
 * `required: false` = a entrega JA existe no iFood (nasceu la) e nao ha o que
 * registrar — o formulario nem aparece. `merchantFeeCents` e `unitPriceCents`
 * sao anulaveis porque desconhecido nao vira "R$ 0,00": zero e entrega gratis.
 */
export type ChannelExternalOrderRequirement = {
  required: boolean;
  missing: ChannelExternalOrderGap[];
  draft: ChannelExternalOrderDraft;
  addressLine: string;
  deliveryPhone: string | null;
  merchantFeeCents: number | null;
  items: Array<{
    name: string;
    quantity: number;
    unitPriceCents: number | null;
    externalCode: string | null;
  }>;
  externalOrderId: string | null;
  registeredAt: string | null;
};

/**
 * Item do checklist de prontidao para producao.
 *
 * `status` e computado de DADO REAL no backend; `UNKNOWN` significa "nao da
 * para saber daqui" e NUNCA pode ser pintado como pronto. `owner` diz quem
 * resolve: SYSTEM (nos) ou MERCHANT (o dono, no Portal do iFood).
 */
export type IntegrationReadinessItem = {
  key: string;
  title: string;
  status: "READY" | "BLOCKED" | "ACTION_REQUIRED" | "UNKNOWN";
  detail: string;
  /** State-specific copy selected by the server, with item.detail as fallback. */
  detailCode?: string;
  owner: "SYSTEM" | "MERCHANT";
  /**
   * O DADO que sustenta o status, como o backend calculou: `{
   * lastSuccessfulSyncAt, ageMs }`, `{ productsWithoutMapping: 12 }`,
   * `{ open: 3 }`. E um OBJETO — tipar como string fazia a tela descartar a
   * evidencia de todos os itens e o operador nao distinguia uma parada de 6
   * minutos de uma de 6 dias.
   */
  evidence?: Record<string, unknown> | null;
};

export type IntegrationReadiness = {
  items: IntegrationReadinessItem[];
  readyCount: number;
  totalCount: number;
};

export type OrdersQuery = {
  status?: OrderStatus;
  origin?: OrderOrigin;
  /**
   * `MARKETPLACE` = iFood e 99Food juntos. So vai ao servidor por
   * `originQueryOf` (lib/channel-origin.js), que sabe quando e seguro mandar.
   */
  originGroup?: "MARKETPLACE";
  brandId?: string;
  /** Public ID only; tenant/branch remain server-authoritative. */
  connectionPublicId?: string;
  tableId?: string;
  tableSessionId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  sort?: "recent" | "oldest" | "late" | "table" | "status";
  lateOnly?: boolean;
  /**
   * O recorte da fila no servidor: `open` = Agora e Agendados, `done` =
   * Concluidos. So na paginacao por pagina, e sempre com `from`.
   */
  view?: "open" | "done";
  pagination?: "cursor" | "offset";
  cursor?: string;
};

export type OrdersSummaryQuery = Pick<
  OrdersQuery,
  "status" | "origin" | "originGroup" | "brandId" | "connectionPublicId" | "from" | "to" | "lateOnly" | "view"
>;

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
  /**
   * O comprovante lido do Mercado Pago quando o cartao passou na Point Mini
   * NFC 2 e o caixa vinculou o pagamento (15/10/2026). Ausente em todo outro
   * metodo e em API anterior.
   */
  cardMachineReceipt?: CardMachineReceiptView | null;
};

/** Credito, debito ou pre-pago, como o Mercado Pago diz em `payment_type_id`. */
export type CardMachineCardType = "credit" | "debit" | "prepaid";

/** Um pagamento da conta do Mercado Pago que pode ser o cartao desta conta. */
export type CardMachineCandidate = {
  providerPaymentId: string;
  approvedAt: string;
  cardType: CardMachineCardType;
  cardBrand: string | null;
  cardLast4: string | null;
  installments: number | null;
};

export type CardMachineReceiptView = {
  providerPaymentId: string;
  cardType: CardMachineCardType;
  cardBrand: string | null;
  cardLast4: string | null;
  installments: number | null;
  authorizationCode: string | null;
};

/*
 * A CAIXA DE ENTRADA DA POINT MINI (PK-30, especificacao-v2 secao 4). Espelho
 * de `services/api/src/payments/card-machine-inbox.service.ts` e de
 * `card-machine-inbox-match.ts`: a sugestao de conta e calculada pelo
 * servidor a cada leitura; a tela so desenha a fase de cada linha.
 */
export type CardMachineInboxMatchKind =
  | "TERMINAL_SUSPECT"
  | "EXACT_REQUESTED"
  | "AMBIGUOUS"
  | "EXACT_OPEN"
  | "EXACT_PART"
  | "DUPLICATE_SUSPECT"
  | "MANUAL_TWIN"
  | "SUM_GROUP"
  | "FITS"
  | "OVER"
  | "NONE";

export type CardMachineInboxTarget = {
  billId: string;
  billSplitId: string | null;
  kind: "BILL" | "SPLIT" | "UNALLOCATED";
  splitIndex: number | null;
  splitCount: number | null;
  /** Nulo na conta sem mesa (balcao, entrega): ela nunca e "pedida". */
  tableNumber: string | null;
  /** O canal da conta (`OrderChannel`) e o codigo do pedido, se sem mesa. */
  channel: string | null;
  orderCode: string | null;
  requestedAt: string | null;
  remainingCents: number;
  freeCents: number;
};

/** O 409 ALREADY_LINKED (S194): quem vinculou e a que conta, se houver. */
export type CardMachineAlreadyLinked = {
  code: "CARD_MACHINE_PAYMENT_ALREADY_LINKED";
  message: string;
  linkedBy: { userId: string; name: string | null } | null;
  linkedTo: { billId: string; tableNumber: string | null } | null;
};

export type CardMachineInboxMatch = {
  itemId: string;
  matchKind: CardMachineInboxMatchKind;
  targets: CardMachineInboxTarget[];
  hint: boolean;
  missingCents: number | null;
  overCents: number | null;
  duplicateOf: string | null;
  sumGroup: {
    leaderItemId: string;
    itemIds: string[];
    totalCents: number;
    role: "leader" | "member";
  } | null;
  twin: {
    paymentId: string;
    billId: string;
    billSplitId: string | null;
    tableNumber: string | null;
    amountCents: number;
  } | null;
  suspect: { chargeId: string; terminalName: string | null } | null;
  autoCandidate: boolean;
};

export type CardMachineInboxItem = {
  itemId: string;
  providerPaymentId: string;
  amountCents: number;
  approvedAt: string;
  cardType: CardMachineCardType;
  cardBrand: string | null;
  cardLast4: string | null;
  installments: number | null;
  tableHint: string | null;
  firstSeenAt: string;
  autoLinkEligibleAt: string | null;
  autoLinkHeld: boolean;
  match: CardMachineInboxMatch;
};

export type CardMachineInboxDismissReason =
  "NOT_A_BILL" | "TIP" | "OTHER_BRANCH" | "TEST" | "OVER_BILL" | "OTHER";

export type CardMachineInbox = {
  serverNow: string;
  /** Token de igualdade: so se compara com `===`. */
  revision: string;
  count: number;
  connection: {
    state: "fresh" | "stale" | "revoked" | "off";
    syncedAt: string | null;
    lastSuccessAt: string | null;
    errorCode: string | null;
  };
  items: CardMachineInboxItem[];
  recent: Array<{
    itemId: string;
    providerPaymentId: string;
    amountCents: number;
    status: "LINKED" | "DISMISSED" | "GONE" | "EXPIRED";
    goneReason:
      "NOT_APPROVED" | "NOT_FOUND" | "OTHER_BRANCH" | "TERMINAL_CHARGE" | null;
    linkMode: "TAP" | "AUTO" | "ATTACH" | null;
    linkedTo: { billId: string; tableNumber: string | null } | null;
    /** Quem vinculou (S194); `name` nulo para ator de sistema. */
    linkedBy: { userId: string; name: string | null } | null;
    changedAt: string;
  }>;
  foot: {
    dismissed: {
      count: number;
      amountCents: number;
      items: Array<{
        itemId: string;
        amountCents: number;
        approvedAt: string;
        cardType: CardMachineCardType;
        cardLast4: string | null;
        reason: CardMachineInboxDismissReason;
        note: string | null;
        dismissedBy: string | null;
        dismissedAt: string;
        canRestore: boolean;
      }>;
    };
    expired: { count: number; amountCents: number };
  };
};

export type CardMachineInboxItemOutcome = {
  itemId: string;
  status: string;
  dismissReason: CardMachineInboxDismissReason | null;
  dismissedAt: string | null;
  autoLinkHeld: boolean;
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
    method: PaymentMethod;
    amountCents: number;
    reversals?: Array<{ amountCents: number }>;
  }>;
};

export type BillReceiptMethod =
  "CASH" | "PIX_EXTERNAL" | "DEBIT_MACHINE" | "CREDIT_MACHINE" | "VOUCHER";

export type BillReceiptDeclaration = {
  id: string;
  version: number;
  intentId: string;
  billSplitId: string | null;
  method: BillReceiptMethod;
  amountCents: number;
  status: "PENDING_REVIEW" | "CONFIRMED" | "REJECTED";
  note: string | null;
  proofReference: string | null;
  declaredBy: string;
  declaredByName: string;
  declaredAt: string;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  paymentId: string | null;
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
  /** Declarations awaiting review do not change paidCents or settle the bill. */
  receiptDeclarations?: BillReceiptDeclaration[];
  /**
   * As cobrancas integradas desta conta: Pix do QR, cartao do link publico e
   * maquininha da casa.
   *
   * PRESENTE desde 28/08/2026: `bills.service.billInclude()` passou a carregar
   * a relacao com um `select` ENXUTO — id, provedor, trilho, estado, valor,
   * `settleError`, bandeira/final do cartao e as datas. Era isto que faltava
   * para o estorno integrado existir na tela: a rota `POST /payments/charges/
   * :id/refund` sempre esteve la, e ninguem no navegador sabia o `id` que ela
   * pede.
   *
   * OPCIONAL continua sendo o contrato certo — API mais velha nao manda o
   * campo, e o bloco de devolucao simplesmente nao renderiza. Para uma acao
   * que TIRA dinheiro da loja, sem saber qual cobranca nao ha o que oferecer.
   *
   * CUIDADO ao ler campos daqui: o `select` do servidor e menor que o tipo
   * `PaymentCharge` cheio. O que vem garantido e o que o painel de conta usa;
   * qualquer campo novo precisa entrar no `select` do `billInclude()` antes de
   * ser lido aqui, senao chega `undefined` com o compilador dizendo que nao.
   */
  paymentCharges?: PaymentCharge[];
  splits?: BillSplit[];
  session?: TableSession | null;
  order?: Order | null;
};

export type BillsQuery = {
  status?: BillStatus;
  tableId?: string;
  tableSessionId?: string;
  search?: string;
  /**
   * Janela de ABERTURA (`createdAt`). Continua existindo para quem pergunta "o
   * que abriu no periodo".
   */
  from?: string;
  to?: string;
  /**
   * Janela de FECHAMENTO (`closedAt`), separada da de abertura de proposito.
   *
   * Ate 17/09/2026 so havia `from`/`to`, e por isso o painel rotulava
   * "fechadas no periodo" uma contagem de contas ABERTAS no periodo: a conta
   * aberta ontem e fechada hoje sumia do fechamento do dia. Trocar o
   * significado de `from`/`to` nao resolvia — `closedAt` e anulavel, e um
   * `gte` sobre coluna nula excluiria toda conta viva, apagando a fila.
   */
  closedFrom?: string;
  closedTo?: string;
  /**
   * O recorte por conceito: `live` e a fila (o que ainda espera dinheiro ou
   * fechamento), `closed` e o historico. `status` explicito vence `scope`.
   */
  scope?: "live" | "closed";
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

/**
 * Saldo devido a filial AGORA, vindo inteiro do servidor: toda conta aberta,
 * solicitada ou parcialmente paga, sem janela de data e sem teto de pagina.
 * `overpaidCents` e dinheiro a devolver (pago acima do total), nao "resta zero".
 */
export type BillsOutstanding = {
  owedCents: number;
  overpaidCents: number;
  counts: {
    open: number;
    paymentRequested: number;
    partiallyPaid: number;
  };
  measuredAt: string;
};

/*
 * A COMANDA DA FILA TRAZ SO O QUE A TELA LE (19/10/2026).
 *
 * `GET /kitchen/tickets` e `GET /bar/tickets` sao relidos a cada evento de
 * pedido em toda tela de producao. Com o pedido, a mesa e o produto inteiros
 * cada leitura chegava a 1,7 MB e ~100 ms de CPU no servidor para 400 comandas
 * ativas. Os tipos abaixo sao o contrato do `ticketSelect()` do servidor
 * (services/api/src/kitchen/kitchen-ticket-select.ts): campo que a tela passar
 * a ler precisa entrar nos dois lados, e o `tsc` acusa quem esquecer deste.
 */
export type KitchenTicketOrderItem = Pick<
  OrderItem,
  | "id"
  | "orderId"
  | "productId"
  | "quantity"
  | "status"
  | "notes"
  | "sentAt"
  | "startedAt"
  | "readyAt"
  | "deliveredAt"
  | "cancelledAt"
  | "createdAt"
  | "updatedAt"
  | "modifiers"
> & {
  product?: Pick<Product, "id" | "name" | "preparationTimeMinutes">;
};

export type KitchenTicketOrder = Pick<
  Order,
  | "id"
  | "tableSessionId"
  | "channel"
  | "origin"
  | "code"
  | "brand"
  | "customerName"
  | "fulfillmentNote"
  | "status"
  | "sentAt"
  | "createdAt"
  | "updatedAt"
> & {
  session?:
    | (Pick<
        TableSession,
        "id" | "tableId" | "status" | "partySize" | "waiterId" | "waiterName"
      > & {
        table?: Pick<RestaurantTable, "id" | "code" | "name">;
      })
    | null;
  delivery?: Pick<DeliveryOrderSummary, "status"> | null;
  channelLink?: Pick<OrderChannelSchedule, "deliveredBy"> | null;
};

export type KitchenTicketItem = {
  id: string;
  kitchenTicketId: string;
  orderItemId: string;
  status?: OrderItemStatus;
  orderItem?: KitchenTicketOrderItem;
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
  /**
   * PRONTO PELO TEMPO (15/11/2026): congelados quando a comanda nasce. Quando
   * ela deve estar pronta e o prazo da loja (ISO); nulos fora do relogio
   * (mesa, balcao desligado, comanda de antes da mudanca). Ausentes na API
   * antiga.
   */
  readyDueAt?: string | null;
  readyDeadlineAt?: string | null;
  /** Como ficou pronta; nulo enquanto viva e no pronto de antes da mudanca. */
  readyHow?: ReadyHow | null;
  /**
   * Quem deu o pronto (so na lista e no detalhe do pedido, comanda READY ou
   * DELIVERED); nulo na viva e no autor que nao e mais da conta.
   */
  readyByName?: string | null;
  kitchenStation?: Pick<KitchenStation, "id" | "name" | "type">;
  order?: KitchenTicketOrder;
  items?: KitchenTicketItem[];
};

export type ProductionTicketQuery = {
  view?: "dashboard";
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
  orders?: {
    activeCount: number;
    createdLastHour: number;
    windowStartsAt: string;
    windowEndsAt: string;
  };
  riskLevel: OperationalRiskLevel;
  pulse: number;
  stages: BrainStage[];
  flow: BrainEdge[];
};

// Fase 8-A: perfil operacional aprendido do historico da filial.
export type BrainBucketStat = { medianMin: number; sample: number };
export type BrainOperatingProfile = {
  version: number;
  timeZone?: string;
  occupancyMeta?: {
    method: "duration-weighted";
    coverage: "closed-shift-hours";
    truncated: boolean;
    sampleDates: Record<string, string[]>;
  };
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
  freshness?: "fresh" | "stale";
  validUntil?: string;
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
export type AiFeedbackReason =
  "INCORRECT" | "INCOMPLETE" | "IRRELEVANT" | "SLOW" | "UNCLEAR" | "OTHER";
export type AiSeverity = "info" | "warning" | "critical";
export type AiStatement = {
  text: string;
  evidenceRefs: string[];
  severity?: AiSeverity;
};
/**
 * Estado do motor de linguagem COM a causa. A tela mostrava "Fallback
 * deterministico" e nada mais; o motivo so existia no log do servidor, onde
 * quem opera o restaurante nao chega.
 */
export type AssistantBriefingEngine = {
  configured: boolean;
  reasonCode: string | null;
  reasonShort: string | null;
  reason: string | null;
  fix: { label: string; href: string } | null;
  since: string | null;
};
export type AssistantBriefing = {
  decisionId: string;
  riskLevel: OperationalRiskLevel;
  generatedAt: string;
  source: "llm" | "deterministic";
  /** Opcional: uma API mais antiga que a tela nao manda este bloco. */
  engine?: AssistantBriefingEngine | null;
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
  /**
   * A VERSAO OTIMISTA DA ENTREGA — a trava de `POST /delivery/:id/reassign`.
   *
   * O servidor SEMPRE mandou este numero (`delivery.service.ts` DeliveryDto),
   * e este tipo e que nao o declarava. O efeito pratico era o mesmo de nao
   * existir: nenhum codigo do navegador podia le-lo, e a troca explicita de
   * entregador — que exige `If-Match` com a versao atual — ficava inalcancavel.
   * A tela oferecia "Trocar entregador", chamava `/assign`, e o servidor
   * recusava com 409 `DELIVERY_REASSIGN_REQUIRED`.
   */
  version: number;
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
  /**
   * A VOLTA PARA A LOJA, E SO NA ULTIMA PARADA DA CORRIDA.
   *
   * `routeGeometry` deixou de ser "loja -> casa": ela e a PERNA (parada
   * anterior -> esta parada, a primeira saindo da loja). Por isso a volta
   * ganhou coluna propria — inverter a perna mandaria a moto para a casa do
   * cliente ANTERIOR, que e o caminho que ela acabou de fazer ao contrario, e
   * nao o caminho de casa.
   *
   * `null` nas paradas do meio (elas nao voltam para lugar nenhum: a moto
   * segue para a proxima) e tambem quando o roteirizador nao mediu a volta.
   * Sem esta linha NAO HA movimento de volta no mapa — "nao sei por onde ela
   * volta" e uma resposta, desenhar um palpite nao e.
   */
  returnGeometry: [number, number][] | null;
  /**
   * De onde sai a perna gravada (`STORE`/`STOP`/`POINT`) e a origem da volta
   * (`mapbox`/`osrm`/`straight`) — Entregas V3 5.4. Opcionais: o servidor
   * anterior nao manda, e a linha anterior ao 5.2 vem nula (cadeia inferida
   * pela ordem).
   */
  legFromKind?: string | null;
  legFromDeliveryId?: string | null;
  returnRouteSource?: string | null;
  /** A tentativa desta saida (0 = legado). Opcional para o servidor antigo. */
  attemptNo?: number;
  /**
   * A TENTATIVA ENCERRADA PELA LOJA (Entregas V3 4.5, lida no 4.8): a parada
   * segue DISPATCHED com a comida na moto, mas ninguem vai mais ao cliente —
   * nada de perna, previsao, contagem ou "Baixar" ate ele. Ausente = servidor
   * anterior, que nunca encerra tentativa.
   */
  attemptEndedAt?: string | null;
  arrivedAt: string | null;
  settledAt: string | null;
  returnedAt: string | null;
  /**
   * O RELATO DO MOTOBOY pelo link (18/09/2026), ao lado do acerto do operador.
   *
   * Desde 19/09/2026 "Entreguei" E a entrega: o toque grava `status:
   * DELIVERED` e `deliveredAt` com o relogio da porta, e
   * `courierReportedDeliveredAt` fica como auditoria de QUEM marcou. O que o
   * toque nao grava e `settledAt` (dinheiro conferido pela loja): "entregue,
   * dinheiro na rua" e `DELIVERED` com `settledAt` nulo. A perna seguinte da
   * corrida e a volta partem desse fato (`geo-sim.ts`, `completionStamp`),
   * nunca da baixa. `courierReportedReturnAt` e "motoboy disse que voltou";
   * `returnDueAt` e o retorno PREVISTO e `returnLate` e o SERVIDOR dizendo
   * que passaram 10 min dele sem confirmacao: a tela nao calcula atraso com o
   * relogio do tablet.
   */
  courierReportedDeliveredAt: string | null;
  courierReportedReturnAt: string | null;
  returnDueAt: string | null;
  returnLate: boolean;
  paymentStatus: "PENDING" | "PAID_AT_DOOR" | "PREPAID";
  paymentMethod: PaymentMethod | null;
  amountReceivedCents: number | null;
  changeCents: number;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  deadlineAt: string | null;
  /**
   * Sob Demanda: estado do pedido de entregador do PARCEIRO para esta entrega.
   * `null` = nunca se pediu (estado normal). Vem na LISTA de proposito — sem
   * ele, um segundo tablet nao via pilula nenhuma e oferecia "Chamar
   * entregador iFood" numa entrega que ja tinha motoboy do parceiro a caminho.
   */
  channelDriverStatus: ChannelDriverRequestStatus | null;
  /**
   * O ESTADO DE PAGAMENTO DA CONTA DESTA ENTREGA.
   *
   * `null` quando nao ha conta vinculada — e ai a tela cai no total do pedido,
   * como sempre fez. Nunca zero inventado: "nao sei quanto falta" e "nao falta
   * nada" sao respostas diferentes na porta do cliente.
   *
   * O total da CONTA viaja junto com o restante porque conta e pedido podem
   * divergir (desconto, taxa de servico): sem ele, "total menos ja pago" nao
   * fecharia com "cobrar" na tela.
   */
  bill: {
    totalCents: number;
    paidCents: number;
    remainingCents: number;
  } | null;
  /**
   * O CODIGO DA PORTA VISTO DO PAINEL — tres campos, e NENHUM deles e o codigo.
   *
   * O servidor ja mandava os tres (`DeliveryDto` de `delivery.service.ts`) e
   * este tipo nao os declarava: campo que o servidor manda e o cliente nao
   * declara e campo que ninguem le, e o operador ficava sem saber por que o
   * "Entreguei" do motoboy nao passava.
   *
   * O VALOR DO CODIGO NAO ESTA AQUI, e isso nao e omissao a corrigir. Quem le o
   * codigo e o CLIENTE, no rastreio publico, e o motoboy o recebe da boca dele
   * na porta. Um codigo no painel viraria um codigo ditado por telefone — e ai
   * ele nao prova mais que alguem chegou. `requiresCode` responde a unica
   * pergunta que a tela tem.
   *
   * `codeReason` e POR QUE aquela entrega exige. O servidor manda `VALOR_ALTO`
   * ou `VALOR_DESCONHECIDO`, mas o tipo e `string | null` porque e uma coluna:
   * `null` (e qualquer motivo que esta versao da tela nao conheca) quer dizer
   * "nao sei por que", e a tela precisa poder dizer isso em vez de escolher um
   * dos dois no chute.
   *
   * `codeAttemptsLeft` e quantos erros o motoboy ainda pode cometer. Zero quer
   * dizer que so a loja resolve agora; `null` quer dizer que NAO HA codigo
   * pendente — e nao "cinco tentativas". Onde nao ha contador, nao se inventa
   * um cheio.
   */
  requiresCode: boolean;
  codeReason: string | null;
  codeAttemptsLeft: number | null;
  /**
   * A CORRIDA DESTA PARADA E O QUE O MOTOBOY DECLAROU NA PORTA (26/09/2026).
   *
   * `runId` liga a parada a `DeliveryOverview.runs[]` — a identidade
   * persistida da corrida (ou a legada, `legacy:<courierId>@<dispatchedAt>`,
   * para linhas de antes da tabela existir). `null` fora da rua.
   *
   * Os tres `courierDeclared*` sao o RELATO do portal sobre o dinheiro: a
   * forma que o cliente usou e, em dinheiro, quanto entregou. Sao declaracao,
   * nunca recebimento — quem recebe e a loja, no recolhimento da corrida, e e
   * la que estes campos entram como pre-preenchimento (nunca como fato).
   */
  runId: string | null;
  courierDeclaredPaymentMethod: PaymentMethod | null;
  courierDeclaredTenderedCents: number | null;
  courierDeclaredAt: string | null;
  /**
   * O MOTIVO DA FILA DE SAIDAS, lido da cozinha e da reserva (27/09/2026, U04).
   *
   * `kitchenState` e o estado da comanda na cozinha (`READY` = pronta,
   * `IN_KITCHEN` = em preparo) e `kitchenReadyAt` e quando ela ficou pronta;
   * `scheduledFor` e a hora pedida pelo cliente num pedido agendado. Os tres
   * sao OPCIONAIS de proposito: servidor anterior a esta frente nao os manda,
   * e ausencia (ou `null`) quer dizer "nao sei" — a fila nunca diz "pronto"
   * por falta de dado. Nada disto e presenca do motoboy.
   */
  kitchenState?: "READY" | "IN_KITCHEN" | null;
  kitchenReadyAt?: string | null;
  scheduledFor?: string | null;
  /**
   * A PORTA COMO O PORTAL A LE (Entregas V3 4.2) — a mesma projecao do
   * servidor para as duas telas. OPCIONAL: servidor anterior nao a manda, e
   * ausencia quer dizer "leia os campos de sempre". So tipo: nenhuma tela a le
   * ainda (a Central ganha os blocos no 4.8).
   */
  doorPayment?: DeliveryDoorPayment | null;
  /** A loja do pedido quando a filial vende por marcas. */
  brandName?: string | null;
};
/**
 * O ESTADO DA PORTA do servidor: `PAID` so com prova (V3-PAY05); o Pix online
 * nao confirmado e `ONLINE_PENDING`, nunca "pago".
 */
export type DeliveryDoorPaymentState =
  "DUE" | "ONLINE_PENDING" | "PAID" | "COURTESY" | "PARTNER" | "UNKNOWN";
export type DeliveryDoorPaymentPart = {
  method: PaymentMethod;
  amountCents: number;
  tenderedCents: number | null;
};
export type DeliveryDoorPayment = {
  method: string;
  changeForCents: number | null;
  totalCents: number | null;
  needsDeclaration: boolean;
  state: DeliveryDoorPaymentState;
  dueCents: number | null;
  expected: string;
  allowedMethods: PaymentMethod[];
  basis: {
    dueCents: number | null;
    state: DeliveryDoorPaymentState;
    declarationRevision: number | null;
  };
  declaration: {
    id: string;
    revision: number;
    outcome: "RECEIVED" | "PARTIAL" | "NOT_RECEIVED" | "METHOD_UNKNOWN";
    reasonCode: string | null;
    parts: DeliveryDoorPaymentPart[];
    receivedCents: number;
    changeCents: number;
    at: string;
    correctable: boolean;
  } | null;
  proven: { paidCents: number; online: "NONE" | "PENDING" | "PAID" };
};
/**
 * UMA PARADA DA CORRIDA QUE ACABOU DE SAIR — o que o despacho devolve.
 *
 * `routeSeq` e a ordem em que a moto passa (1 = a que sai da loja) e
 * `etaMinutes` e CUMULATIVO desde a loja, o mesmo numero que volta depois no
 * `DeliveryDto`: a tela nao soma pernas por conta propria em lugar nenhum.
 * `legMeters` e a PERNA medida agora — nao e a distancia cobrada, que
 * continua congelada loja->casa em `distanceMeters`.
 */
export type DeliveryDispatchStop = {
  id: string;
  code: string;
  customerName: string;
  routeSeq: number | null;
  etaMinutes: number;
  legMeters: number;
};
/**
 * A PARADA QUE NAO ENTROU NA CORRIDA, com NOME — "uma entrega ficou" nao e
 * informacao; o operador precisa saber qual sacola continua na bancada.
 *
 * `reason` e `orderStatus` sao colunas, nao frases prontas: esta versao da
 * tela pode nao conhecer o valor que chegar, e "nao sei por que ficou de
 * fora" e melhor do que escolher um motivo no chute.
 */
export type DeliveryDispatchSkipped = {
  id: string;
  code: string;
  customerName: string;
  orderStatus: string | null;
  reason: string;
};
export type DeliveryDispatchResult = {
  ok: true;
  /** A entrega em que o operador clicou; a corrida pode levar outras junto. */
  deliveryId: string;
  courierId: string | null;
  stops: DeliveryDispatchStop[];
  skipped: DeliveryDispatchSkipped[];
};
export type DeliveryZone = { maxKm: number; feeCents: number };
export type DeliveryConfig = { maxKm: number; zones: DeliveryZone[] };
/**
 * O QUE `POST /delivery/quote` REALMENTE DEVOLVE.
 *
 * Este tipo vinha mentindo por omissao: o servidor ja mandava `estimated`,
 * `etaMinutes` e `geometry`, e nenhum dos tres estava declarado aqui — entao o
 * TypeScript deixava a tela ignorar o selo de estimativa sem reclamar. Campo
 * que o servidor manda e o cliente nao declara e campo que ninguem le.
 */
export type DeliveryQuote = {
  lat: number;
  lng: number;
  label: string;
  distanceKm: number | null;
  feeCents: number | null;
  outOfRange: boolean;
  /** Ha ponto da loja cadastrado? Sem ele nao ha de onde partir. */
  originConfigured: boolean;
  /**
   * A distancia saiu de linha reta (roteirizador degradado), nao da rua.
   * Distinto de "nao medido": sem origem isto e `false` E `feeCents` e `null`.
   */
  estimated: boolean;
  /** Minutos por RUA. `null` no caminho degradado: nao ha promessa honesta. */
  etaMinutes: number | null;
  /** A linha da rua, [lng, lat]. `null` quando o roteirizador degradou. */
  geometry: [number, number][] | null;
  /**
   * Qual faixa cobrou. `null` = nao houve medicao; `-1` = medido, e passou do
   * raio maximo. Os dois sao ausencias diferentes e a tela diz coisas
   * diferentes sobre elas.
   */
  zoneIndex: number | null;
  /** O raio da filial, em km. Sabivel mesmo sem origem: e configuracao. */
  maxKm: number;
  /**
   * Quanto o entregador escolhido receberia por esta corrida — pela MESMA
   * regua do fechamento do dia. `null` quando ninguem foi escolhido, quando
   * nao houve medicao, ou quando o entregador nao e desta loja.
   */
  courierPay: (CourierPayTotal & { model: CourierPayModel }) | null;
};

/** Um endereco possivel, ja com distancia e taxa — ver `AddressSearchService`. */
export type AddressCandidate = {
  id: string;
  label: string;
  fullLabel: string;
  lat: number;
  lng: number;
  precisionMeters: number;
  street?: string | null;
  houseNumber?: string | null;
  accuracy?: string | null;
  numberMatched?: boolean | null;
  kind: "address" | "street" | "place";
  postalCode: string | null;
  city: string | null;
  state: string | null;
  district: string | null;
  distanceKm: number | null;
  feeCents: number | null;
  outOfRange: boolean;
  /** Preco previo em linha reta; o ponto escolhido e cotado por rota. */
  feeEstimated?: boolean;
};

export type AddressSearchResult = {
  originConfigured: boolean;
  maxKm: number;
  candidates: AddressCandidate[];
};
/**
 * Resposta da isocrona. `available: false` = o servidor nao tem token de
 * roteirizacao — e a tela DIZ isso, em vez de mostrar mapa sem camada e deixar
 * o operador achar que a filial nao alcanca ninguem.
 */
export type DeliveryReachabilityResponse = {
  available: boolean;
  geojson: {
    type: "FeatureCollection";
    features: {
      type: "Feature";
      geometry: { type: "Polygon"; coordinates: [number, number][][] };
      properties?: { contour?: number };
    }[];
  } | null;
};

export type DeliveryCourier = {
  id: string;
  name: string;
  phone: string | null;
  vehicle: string;
  plate: string | null;
  document: string | null;
  notes: string | null;
  /**
   * A FOTO DA PESSOA, por link (19/09/2026).
   *
   * `null` e o caso normal, nao uma falha: a ficha cai nas iniciais, que e o
   * que ela sempre mostrou. Somente `https://` chega aqui — a API recusa o
   * resto, porque a CSP do painel so admite `https:` em `img-src` e um link
   * `http://` sumiria em silencio na tela.
   */
  photoUrl?: string | null;
  isActive: boolean;
  status: "AVAILABLE" | "ON_ROUTE" | "OFFLINE";
  activeCount: number;
  payModel?: CourierPayModel;
  payFixedCents?: number | null;
  payPerKmCents?: number | null;
  payPercentBps?: number | null;
  payZoneCents?: number[];
  /**
   * DA PARA PAGAR ESTA PESSOA? Um booleano, e so ele.
   *
   * Vem de `/delivery/overview` e `/delivery/map-snapshot`, onde a tela de
   * despacho precisa marcar quem ainda nao tem regua — e para isso ninguem
   * precisa do valor por km, do percentual ou da tabela de faixas de ninguem:
   * nenhum valor de dinheiro viaja junto. Opcional porque a lista crua de
   * `/delivery/couriers` nao o carrega (ela carrega a configuracao inteira, e
   * `courierPayReady` decide por ela).
   */
  payConfigured?: boolean;
} & Partial<CourierLinkState>;

/**
 * O LINK DO ENTREGADOR, como o overview e o resumo por entregador o veem.
 *
 * `position` so vem quando a posicao e FRESCA (ate 3 min): o mapa troca a
 * simulacao pelo ponto real apenas com ela presente. `lastPositionAt` continua
 * vindo para a tela dizer "ha 12 min" em vez de desenhar um ponto parado.
 * Opcional em `DeliveryCourier` porque `deliveryCouriers` (a lista crua) nao o
 * carrega — so o overview e o resumo.
 */
export type CourierLinkState = {
  linkActive: boolean;
  lastSeenAt: string | null;
  lastPositionAt: string | null;
  position: { lat: number; lng: number } | null;
};

/** A resposta de MANDAR o link: a unica em que o token cru sai. */
export type CourierLinkIssue = {
  /** `<origem publica>/pedir/e/<token>` — entra no `wa.me/<fone>?text=`. */
  href: string;
  expiresAt: string;
  /** Texto pt-BR pronto: filial, paradas (codigo + bairro) e o link. */
  message: string;
  sentAt: string;
  sentVia: "WA_ME" | "CLOUD_API";
  sentCount: number;
};

export type CourierLinkStatus = {
  active: boolean;
  expiresAt: string | null;
  sentAt: string | null;
  sentVia: "WA_ME" | "CLOUD_API" | null;
  sentCount: number;
  lastSeenAt: string | null;
  lastPositionAt: string | null;
};
/**
 * Como cada entregador ganha. A escolha e por PESSOA: no mesmo restaurante
 * convivem o fixo do contratado, o por-km do autonomo e o percentual de quem
 * entra so no fim de semana.
 */
export type CourierPayModel =
  "UNSET" | "FIXED_PER_DELIVERY" | "PER_KM" | "PER_ZONE" | "PERCENT_OF_FEE";

export type CourierPayFields = {
  payModel?: CourierPayModel;
  payFixedCents?: number;
  payPerKmCents?: number;
  /** Pontos-base: 1250 = 12,5%. Inteiro porque dinheiro nao usa float. */
  payPercentBps?: number;
  /** Um valor por faixa, na mesma ordem das faixas de entrega da filial. */
  payZoneCents?: number[];
};

/**
 * POR QUE O MOTIVO VIAJA COMO CODIGO E COMO FRASE AO MESMO TEMPO.
 *
 * O painel tem catalogo e monta a frase com `t()` a partir do `codigo` — frase
 * pronta em portugues vinda do servidor nunca entra no catalogo e nunca troca
 * de idioma. O portal do entregador NAO tem catalogo, entao a frase pt-BR
 * continua no mesmo objeto. `faixa` so existe em `ZONE_WITHOUT_AMOUNT`: e o
 * numero que a frase precisa, separado do texto para a tela poder monta-la no
 * idioma dela.
 */
export type CourierPayReasonCode =
  | "PAY_MODEL_UNSET"
  | "MISSING_FIXED_AMOUNT"
  | "MISSING_PER_KM_AMOUNT"
  | "MISSING_ZONE_AMOUNTS"
  | "MISSING_PERCENT"
  | "DISTANCE_NOT_MEASURED"
  | "BRANCH_ZONES_MISSING"
  | "ZONE_WITHOUT_AMOUNT"
  | "DELIVERY_WITHOUT_FEE";

export type CourierPayReason = {
  codigo: CourierPayReasonCode;
  /** Frase pt-BR pronta, para quem consome sem catalogo de traducao. */
  motivo: string;
  /** Numero da faixa, base 1. So em `ZONE_WITHOUT_AMOUNT`. */
  faixa?: number;
};

/**
 * O TOTAL DE UM TURNO, DISCRIMINADO — e o tipo que impede a proxima tela de
 * repetir o "R$ 0,00".
 *
 * Duas telas diferentes, em dois aplicativos diferentes, leram `cents` de um
 * turno em que NADA foi calculado e imprimiram "R$ 0,00" em fonte grande. O
 * servidor nunca disse zero: com o entregador sem regua de pagamento ele
 * devolve `calculado: false` com o motivo por escrito, porque zero "parece um
 * valor" e ninguem questiona um valor. Enquanto o TIPO permitir ler centavos
 * sem tratar o caso "nada calculado", cada tela nova repete o mesmo erro.
 *
 * Por isso os tres estados, e por isso o do meio tem OUTRO NOME de campo:
 *
 * - `nada`: nao existe campo de centavos. Nao ha numero a apresentar — ha
 *   motivos a resolver.
 * - `parcial`: `centsCalculados`, e nao `cents`, de proposito. NAO e o total do
 *   periodo; apresentar sozinho seria o mesmo defeito em escala maior. Vai
 *   sempre acompanhado de `pendentes`.
 * - `completo`: o unico com `cents`, e o unico que e o total do periodo. Turno
 *   com ZERO entrega cai aqui com zero — esse zero e verdade.
 *
 * `calculadas`, `pendentes` e `motivos` viajam nos tres. Os motivos ja vem
 * deduplicados por codigo + faixa: duas entregas paradas pela mesma causa sao
 * um problema, nao dois.
 */
export type CourierPayTotal =
  | {
      estado: "nada";
      calculadas: 0;
      pendentes: number;
      motivos: CourierPayReason[];
    }
  | {
      estado: "parcial";
      centsCalculados: number;
      calculadas: number;
      pendentes: number;
      motivos: CourierPayReason[];
    }
  | {
      estado: "completo";
      cents: number;
      calculadas: number;
      pendentes: 0;
      motivos: CourierPayReason[];
    };

export type CourierInput = {
  name?: string;
  phone?: string;
  vehicle?: "MOTO" | "BIKE" | "CAR";
  plate?: string;
  document?: string;
  notes?: string;
  /**
   * O link da foto. String vazia APAGA a foto gravada — e a unica forma de o
   * dono tirar um link que quebrou; omitir o campo mantem o que estava.
   */
  photoUrl?: string;
  isActive?: boolean;
} & CourierPayFields;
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
    /** Retornos com previsao vencida ha mais de 10 min, sem confirmacao. */
    awaitingReturnLate: number;
    reconciliationDifferenceCents: number;
    /*
     * O TOTAL A PAGAR DO PERIODO — a pergunta que o dono faz quando abre este
     * relatorio, e que os dez cartoes de venda, caixa e km nao respondiam. Sai
     * discriminado porque somar so o que deu certo e apresentar como total do
     * periodo e o mesmo defeito do "R$ 0,00" numa escala maior.
     */
    pay: CourierPayTotal;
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
    } & CourierLinkState;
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
    /**
     * QUANTO ESTA NA RUA, em centavos — o valor das entregas ja entregues e
     * ainda nao baixadas. Existe porque, desde que o toque do motoboy marca a
     * entrega, `delivered` conta pelo relogio da PORTA e `grossCents` soma
     * pelo relogio da GAVETA: sem este campo os dois numeros deixariam de
     * casar na tela e nada explicaria a diferenca.
     */
    awaitingSettlementCents: number;
    awaitingReturn: number;
    awaitingReturnLate: number;
    reconciliationDifferenceCents: number;
    averageDeliveryMinutes: number | null;
    lateCount: number;
    onTimeRate: number | null;
    /**
     * QUANTO PAGAR A ESTA PESSOA pelas entregas concluidas no periodo.
     *
     * DISCRIMINADO (`CourierPayTotal`): so o estado `completo` tem `cents`, e
     * so ele e o total do periodo. Enquanto este tipo dizia `cents: number`
     * sempre, a celula chamava o formatador de moeda sem uma unica condicional
     * e imprimia "R$ 0,00" para um entregador que o servidor tinha declarado
     * incalculavel — na mesma linha em que "R$ 0,00 diferenca" quer dizer
     * "tudo bateu".
     *
     * `model` continua aqui porque a tela marca a pessoa sem regua de
     * pagamento; os motivos agora sao OBJETO, com `codigo` para o painel
     * montar a frase no catalogo e `motivo` em pt-BR para quem nao tem
     * catalogo.
     */
    pay: { model: CourierPayModel } & CourierPayTotal;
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
  /**
   * A COMPOSICAO DA SAIDA (Entregas V3 5.6, V2-U05), pela mesma conta do
   * despacho: as sacolas que saem junto e as que ficam, com o motivo. `null`
   * sem entregador. Os ids voltam em `expectedStopIds` no despacho.
   */
  composition?: DeliveryDispatchComposition | null;
  options: DeliveryRouteOption[];
};
export type DeliveryDispatchComposition = {
  stops: Array<{ id: string; code: string; customerName: string }>;
  skipped: Array<{
    id: string;
    code: string;
    customerName: string;
    reason: "ORDER_NOT_READY" | "PARTNER_LOGISTICS" | "SCHEDULED_NOT_DUE";
  }>;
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
    /**
     * Quantos retornos passaram do previsto (+10 min) sem confirmacao —
     * decidido pelo relogio do SERVIDOR, e o que a faixa "retorno atrasado,
     * confirmar" mostra.
     */
    awaitingReturnLate: number;
    pendingValueCents: number;
    avgTicketCents: number;
    feesTodayCents: number;
    /** Ocorrencias ativas da filial (Entregas V3 4.8): a pilula da doca. */
    openIncidents?: number;
  };
  intel: {
    batches: DeliveryBatch[];
    routes: DeliveryRoutePlan[];
    late: DeliveryLate[];
  };
  /**
   * AS CORRIDAS NA RUA, uma por moto (26/09/2026).
   *
   * Persistidas ou legadas (`legacy: true`, id `legacy:<courierId>@<ISO>`),
   * cada uma ja traz o RESUMO DO RECOLHIMENTO (`collect`) calculado pelo
   * servidor sobre o mesmo instantaneo: a doca nao soma dinheiro por conta
   * propria. Um servidor anterior a esta frente nao manda o campo, e a tela
   * trata a ausencia como "resumo indisponivel" — nunca como zero.
   */
  runs: DeliveryRunDto[];
  /**
   * O modo da Sinapse Chegada nesta filial (Entregas V3 8.2). A doca so monta
   * o cartao de saida em ASSIST; ausente (servidor anterior) conta como "nao
   * monta" — o cartao nao aparece em OBSERVE mesmo, e nao se baixa um chunk
   * para descobrir isso.
   */
  sinapse?: { mode: SinapseDeparturesMode };
  /**
   * AS OCORRENCIAS ATIVAS da filial (Entregas V3 4.8), as mais novas primeiro:
   * ids, tipo, estado, carimbos e versao — nunca texto livre. A pilula da doca
   * conta `stats.openIncidents`; os chips do cartao de corrida e a ordem da
   * doca leem daqui. Ausente = servidor anterior (nenhuma pilula).
   */
  incidents?: DeliveryIncidentBrief[];
};

/** Uma ocorrencia ATIVA no instantaneo da Central (Entregas V3 4.8). */
export type DeliveryIncidentBrief = {
  id: string;
  kind: string;
  severity: "INFO" | "WARNING" | "CRITICAL" | string;
  status: "OPEN" | "IN_REVIEW" | "ROUTED" | string;
  deliveryId: string | null;
  runId: string | null;
  createdAt: string;
  /** Alguem da loja abriu a ocorrencia (D5); nulo = ninguem viu ainda. */
  seenAt: string | null;
  /** Sobe a cada mudanca: o painel aberto rele o detalhe por ela. */
  version: number;
};

/** A fase FISICA da corrida, decidida pelo servidor a partir dos carimbos. */
export type DeliveryRunPhase = "ON_ROUTE" | "RETURNING" | "AT_STORE" | "CLOSED";

/**
 * O QUE IMPEDE O RECOLHIMENTO AGORA, por codigo. `deliveryId` aponta a parada
 * quando o bloqueio e de uma parada (codigo pendente, entrega ainda na rua).
 */
export type DeliveryRunCollectBlocker = {
  code:
    | "STOP_PENDING"
    | "CODE_PENDING"
    | "ALREADY_COLLECTED"
    | "PAYMENT_UNKNOWN"
    /**
     * Parada na rua com ocorrencia aberta de mercadoria (Entregas V3 4.5): o
     * proprio Recolher resolve com "Mercadoria voltou" (`GOODS_RETURNED`).
     */
    | "INCIDENT_OPEN";
  deliveryId?: string;
  message: string;
};

/**
 * O RESUMO DO RECOLHIMENTO, calculado pelo servidor.
 *
 * `expectedCashCents` e `null` quando alguma parada tem metodo DESCONHECIDO
 * (`unknown`): sem saber como o cliente pagou, nao existe "especie esperada"
 * — e a tela pede a resolucao em vez de mostrar um numero. `summaryVersion`
 * viaja de volta no POST para o servidor recusar um recolhimento montado
 * sobre um resumo que ja mudou.
 */
export type DeliveryRunCollectSummary = {
  eligible: boolean;
  blockers: DeliveryRunCollectBlocker[];
  expectedCashCents: number | null;
  cashSalesCents: number;
  changeFundCents: number;
  electronic: Array<{
    deliveryId: string;
    method: PaymentMethod;
    cents: number;
    /** Declarado pelo motoboy no portal, ainda nao conferido pela loja. */
    declared: boolean;
  }>;
  prepaidCents: number;
  alreadySettledCents: number;
  /**
   * As paradas que o servidor NAO sabe fechar. `reason` diz por que
   * (`StopUnknownReason` do servidor); `declaredTenderedCents` e a nota que o
   * motoboy declarou quando a razao e `UNDERPAID_DECLARED`.
   */
  unknown: Array<{
    deliveryId: string;
    remainingCents: number;
    reason: DeliveryRunUnknownReason | null;
    declaredTenderedCents: number | null;
  }>;
  /*
   * AS LINHAS DA PORTA E DAS OCORRENCIAS (Entregas V3 4.4/4.5, lidas no 4.8).
   * Opcionais: o servidor anterior nao as manda, e ausencia e "nenhuma".
   * `expectedCashCents` = vendas + fundo + custodia, os tres separados.
   */
  /** Dinheiro da porta que a conta nao deve mais: custodia, nunca venda. */
  custodyCents?: number;
  custody?: Array<{
    deliveryId: string;
    incidentId: string | null;
    amountCents: number;
  }>;
  /** Recebido em parte na porta: o resto continua devendo. */
  partial?: Array<{
    deliveryId: string;
    receivedCents: number;
    openCents: number;
  }>;
  /** Nada recebido nesta porta (declaracao do motoboy ou decisao da loja). */
  notReceived?: Array<{
    deliveryId: string;
    openCents: number;
    source: "OPERATOR" | "DECLARATION";
    reasonCode: string | null;
  }>;
  /** A mercadoria que volta para a loja (tentativa encerrada). */
  goodsToReturn?: Array<{ deliveryId: string; incidentId: string | null }>;
  /**
   * As paradas do bloqueio `INCIDENT_OPEN` com o dinheiro que cada uma soma
   * no esperado (Entregas V3 4.8): o que sai do botao com "Mercadoria voltou".
   */
  incidentOpen?: Array<{
    deliveryId: string;
    incidentIds: string[];
    cashCents: number;
  }>;
  summaryVersion: string;
};

/** Por que uma parada e desconhecida no resumo (`StopUnknownReason`). */
export type DeliveryRunUnknownReason =
  | "NO_METHOD"
  | "CARD_BRAND_UNKNOWN"
  | "ONLINE_NOT_CONFIRMED"
  | "NO_ACCOUNT"
  | "UNDERPAID_DECLARED"
  /** Entregas V3 4.3: a declaracao da porta passa do saldo de agora. */
  | "DECLARED_ABOVE_DUE";

export type DeliveryRunDto = {
  /** Id persistido, ou `legacy:<courierId>@<dispatchedAt ISO>`. */
  id: string;
  legacy: boolean;
  /** Versao otimista: vai em `If-Match` (com aspas; `"0"` no legado). */
  version: number;
  courierId: string;
  dispatchedAt: string;
  /** Ids das paradas na ORDEM DA RUA. */
  stopIds: string[];
  changeFundCents: number | null;
  returnDueAt: string | null;
  courierReportedReturnAt: string | null;
  returnedAt: string | null;
  collectedAt: string | null;
  collectionReceiptId: string | null;
  /** Ex.: `CASH_REGISTER_CLOSED` — retorno registrado, acerto ainda pendente. */
  settlementPendingReason: string | null;
  closedAt: string | null;
  phase: DeliveryRunPhase;
  collect: DeliveryRunCollectSummary;
  /** O plano em vigor (Entregas V3 5.3). Ausente no grupo legado. */
  plan?: DeliveryRunPlanDto;
  /**
   * A REFERENCIA OPERACIONAL (Entregas V3 5.3): a mesma do servidor para o
   * mapa, o portal e a previsao de volta. Ausente = "sem moto" no mapa.
   */
  progress?: DeliveryRunProgressDto;
};

export type DeliveryRunPlanDto = {
  revision: number;
  appliedAt: string | null;
  reason: string;
  receivedAt: string | null;
  acknowledgedAt: string | null;
  ackRequired: boolean;
  limitations: string[];
};

export type DeliveryRunProgressAnchor = {
  kind: "STORE" | "STOP" | "POINT";
  deliveryId?: string;
};

export type DeliveryRunProgressDto = {
  planRevision: number;
  reference: {
    kind: "STORE_DEPARTURE" | "STOP_COMPLETED" | "REPLAN_START";
    deliveryId?: string;
    at: string;
  };
  next: { kind: "STOP"; deliveryId: string } | { kind: "RETURN" } | null;
  activeLeg: null | {
    kind: "TO_STOP" | "RETURN";
    toDeliveryId: string | null;
    from: DeliveryRunProgressAnchor;
    startsAt: string | null;
    startsAtBasis:
      | "DEPARTURE"
      | "STOP_COMPLETED"
      | "REPLAN_APPLIED"
      | "GPS_OBSERVED"
      | "PLAN_CHANGED"
      | null;
    geometry: { deliveryId: string; column: "route" | "return" } | null;
    geometryQuality: "ROUTED" | "STRAIGHT" | "NONE";
    durationSec: number | null;
    positionState: "ON_PLAN" | "UNCERTAIN";
  };
  removed: Array<{
    deliveryId: string;
    reason: "CANCELLED" | "UNASSIGNED";
    visited: boolean;
    goodsOnBoard: boolean;
  }>;
  divergence: string[];
  needsReview: boolean;
  returnEstimate: {
    fromDeliveryId: string | null;
    dueAt: string | null;
    basis: "ROUTER" | "PENDING" | "UNKNOWN_ORIGIN";
  } | null;
};

/** A forma que o operador escolhe ao resolver uma parada de metodo desconhecido. */
export type DeliveryRunResolutionMethod =
  "CASH" | "CREDIT_MACHINE" | "DEBIT_MACHINE" | "PIX_EXTERNAL" | "VOUCHER";

export type DeliveryRunCollectBody = {
  summaryVersion: string;
  expectedCashCents: number | null;
  /** So quando o operador contou OUTRO valor ("Registrar diferenca"). */
  receivedCashCents?: number;
  resolutions?: Array<{
    deliveryId: string;
    /** "Mercadoria voltou" (Entregas V3 4.5): a parada volta a fila. */
    outcome?: "GOODS_RETURNED";
    paymentMethod?: DeliveryRunResolutionMethod;
    tenderedCents?: number;
  }>;
  note?: string;
};

export type DeliveryRunCollectResult = {
  ok: true;
  receiptId: string;
  runId: string;
  collectedAt: string;
  returnedAt: string;
  /** `PENDING` = retorno registrado, acerto adiado (ex.: caixa fechado). */
  settlement: "SETTLED" | "PENDING";
  settlementPendingReason: string | null;
  cashCollectedCents: number;
  changeFundReturnedCents: number;
  differenceCents: number;
  closed: boolean;
  stops: Array<{
    deliveryId: string;
    settled: boolean;
    paymentStatus: string;
    receivedCents: number | null;
    changeCents: number;
  }>;
};

/*
 * O RECIBO DA CORRIDA (v2, Entregas V3 6.3) nao tem tipo nem metodo aqui: a
 * leitura e os tipos moram em `components/delivery/run-receipt/
 * run-receipt-api.ts`, que viaja so com o chunk que desenha o recibo. Este
 * arquivo esta no fecho estatico de toda rota do painel.
 */

/*
 * A SINAPSE NA DOCA (26/09/2026): a sugestao de SAIDA calculada no servidor.
 *
 * `mode` diz se a loja so OBSERVA (nenhuma sugestao chega, `suggestion` e
 * null) ou se ASSISTE (uma sugestao por vez, com a decisao registrada em
 * `decisionId`). Os ids sao de `DeliveryOrder`: nome, codigo e endereco vem
 * do instantaneo do mapa que a doca ja tem — este DTO nao os repete.
 *
 * `expiresAt` e o prazo de validade do plano: passado, a tela NAO pode mostrar
 * a sugestao como atual. `dataQuality` e `missing` dizem de onde veio a conta
 * (matriz do roteirizador ou estimada) e o que faltou — nunca se escondem.
 */
/** OFF desde 8.3: desligada pelo servidor ou pela filial; nada calculado. */
export type SinapseDeparturesMode = "OFF" | "OBSERVE" | "ASSIST";

export type SinapseStopQuality = "LOW" | "ATTENTION" | "HIGH" | "UNKNOWN";

/*
 * `arriveAt`, `departAt` e `lateSec` chegam `null` a partir do primeiro arco
 * sem tempo da corrida, e `travelSecFromPrev` e `null` no trecho ausente
 * (Entregas V3, 8.1): sem o trecho nao ha hora que seja estimativa. A doca ja
 * le `null` como "chegada sem previsao" / "atraso sem previsao".
 */
export type SinapsePlanStopDto = {
  id: string;
  sequence: number;
  arriveAt: string | null;
  departAt: string | null;
  waitSec: number;
  lateSec: number | null;
  travelSecFromPrev: number | null;
  metersFromPrev: number | null;
};

/**
 * MOTIVO COMO CODIGO (R2-B6, 27/09/2026): o que o painel TRADUZ. `reasons`
 * continua vindo em portugues (registro e servidor antigo); `reasonCodes` traz
 * o nome fechado e os parametros crus (ids, contagens, horas ISO). Opcional:
 * servidor anterior nao o manda, e ai a tela cai para `reasons`.
 */
export type SinapseReasonCodeDto = {
  code: string;
  params: Record<string, string | number>;
};

export type SinapsePlanRunDto = {
  courierId: string;
  departAt: string;
  returnAt: string | null;
  totalTravelSec: number;
  totalLateSec: number;
  loadUnits: number;
  /**
   * A carga contra o limite do entregador, em itens (aprox.) e paradas, com
   * a fonte de cada limite (8.4). Ausente em servidor anterior.
   */
  capacity?: {
    unit: "ITEMS_APPROX";
    load: number;
    limit: number;
    limitSource: "COURIER" | "BRANCH" | "SYSTEM";
    stops: number;
    maxStops: number;
    maxStopsSource: "COURIER" | "BRANCH" | "SYSTEM";
  } | null;
  reasons: string[];
  /** Paralelo a `reasons` (mesmo tamanho e ordem) quando existe. */
  reasonCodes?: SinapseReasonCodeDto[];
  stops: SinapsePlanStopDto[];
};

export type SinapsePlanDto = {
  id: string;
  status: "FEASIBLE" | "PARTIAL" | "INFEASIBLE";
  runs: SinapsePlanRunDto[];
  unassigned: Array<{ id: string; reason: string }>;
  violations: Array<{
    code: string;
    detail: string;
    stopId?: string;
    courierId?: string;
  }>;
  dataQuality: {
    matrixSource: "provider" | "estimate" | "mixed";
    missingArcs: number;
    stopsWithoutReadyAt: number;
    stopsWithoutPromise: number;
    /** Arcos por fonte e o roteirizador (8.6); ausentes em servidor anterior. */
    providerArcs?: number;
    estimatedArcs?: number;
    unreachableArcs?: number;
    matrixProvider?: {
      status: string;
      disabledBy: string | null;
      until: string | null;
      oldestCellAgeSec: number | null;
    };
  };
};

export type SinapseSuggestionKind =
  "DEPART_NOW" | "WAIT_FOR_READY" | "NO_COURIER";

export type SinapseSuggestionDto = {
  kind: SinapseSuggestionKind;
  courierId: string | null;
  stopIds: string[];
  departAt: string | null;
  waitingForStopIds: string[];
  reasons: string[];
  /** Sem repeticao e NAO paralelo a `reasons`; ausente em servidor antigo. */
  reasonCodes?: SinapseReasonCodeDto[];
  /**
   * A sugestao PODE ser aplicada como esta (8.1/8.7): ASSIST, DEPART_NOW com
   * prontidao OBSERVADA, entregador presente, plano na validade e nenhuma
   * parada dele fora da corrida. So com `true` o cartao oferece "Despachar
   * esta corrida". Ausente em servidor anterior: vale `false`.
   */
  applicable?: boolean;
  /** O que segura a corrida sugerida, por fonte (8.1); ausente em servidor antigo. */
  blockers?: Array<{
    kind: string;
    stopId?: string;
    courierId?: string;
    at?: string;
  }>;
};

export type SinapseDepartureStopDto = {
  id: string;
  readyAt: string | null;
  readyBasis: "observed" | "forecast" | "unknown";
  /**
   * A previsao de prontidao ja venceu e o pedido segue em preparo (8.2):
   * `readyAt` fica preso em "agora" e a tela diz "previsao vencida, ainda em
   * preparo", nunca "pronto ~HH:MM". Ausente em servidor anterior.
   */
  forecastExpired?: boolean;
  promisedAt: string | null;
  /** O nivel de RISCO na chegada (8.5), nao de confianca. */
  quality: SinapseStopQuality;
  /**
   * De onde o risco veio (8.5): `source` NONE (sem regra da loja), CONFIG
   * (regra) ou OBSERVED (amostra). `observedIssueRate` so com `minSamples`
   * observacoes, e a tela a diria como "N de M", nunca percentual. Ausente em
   * servidor anterior.
   */
  qualityDetail?: {
    level: SinapseStopQuality;
    source: "CONFIG" | "OBSERVED" | "NONE";
    confidence: "INSUFFICIENT" | "RULE" | "OBSERVED";
    limitMinutes: number | null;
    minutesAfterReady: number | null;
    sampleSize: number;
    minSamples: number;
    observedIssueRate: number | null;
    incompatibleTags: string[];
  };
};

export type SinapseDeparturesDto = {
  mode: SinapseDeparturesMode;
  basedOnNow: string;
  computedAt: string;
  expiresAt: string;
  decisionId: string | null;
  plan: SinapsePlanDto | null;
  /** Sempre `null` em OBSERVE. */
  suggestion: SinapseSuggestionDto | null;
  stops: SinapseDepartureStopDto[];
  /** O que faltou para a conta, nomeado; nunca preenchido por estimativa. */
  missing: string[];
};

export type SinapseDecisionOperatorAction =
  "ACCEPTED" | "OVERRIDDEN" | "IGNORED";

export type SinapseDecisionActionBody = {
  action: SinapseDecisionOperatorAction;
  overrideReason?: string;
};

export type SinapseDecisionActionResult = {
  decisionId: string;
  operatorAction: SinapseDecisionOperatorAction;
  overrideReason: string | null;
};

/**
 * A DICA DE SAIDA NO KDS: para cada pedido de entrega que a Sinapse ja colocou
 * numa corrida, a hora em que a moto sai e ate quando o prato precisa estar
 * pronto. `blocking` = a corrida inteira espera este pedido. Vazio quando a
 * loja nao esta em ASSIST. E uma dica, nunca um comando: a fila da cozinha nao
 * se reordena por ela.
 */
export type KitchenDepartureHintDto = {
  orderId: string;
  deliveryId: string;
  courierId: string | null;
  departAt: string;
  readyBy: string;
  runStopCount: number;
  blocking: boolean;
  /**
   * Quem segura a saida da corrida agora (8.2): o entregador, a cozinha, ou
   * sem hora comparavel. Ausente em servidor anterior.
   */
  blockedBy?: "KITCHEN" | "COURIER" | "UNKNOWN";
};

export type KitchenDepartureHintsDto = {
  basedOnNow: string;
  expiresAt: string;
  hints: KitchenDepartureHintDto[];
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
/** `url` so existe na fonte da internet (`web:N`): o link da pagina citada. */
export type ChatSource = { ref: string; label: string; url?: string };
export type ChatClaim = {
  text: string;
  refs: string[];
  figures: Array<{
    ref: string;
    path: string;
    value: number;
    display: string;
    kind: "count" | "number" | "currency_minor" | "percent" | "duration";
    unit: string | null;
  }>;
  entities: Array<{ ref: string; path: string; label: string }>;
};
export type ChatClarificationField = {
  id: string;
  label: string;
  type: "choice" | "text" | "number";
  required: boolean;
  options?: Array<{ value: string; label: string; description?: string }>;
  placeholder?: string;
  description?: string;
  unit?: string;
  value?: string;
  allowOther?: boolean;
};
export type ChatClarification = {
  id: string;
  title: string;
  description?: string;
  context?: string;
  fields: ChatClarificationField[];
  submitLabel?: string;
};
export type ChatMemoryProposal = {
  texto: string;
  scope: "BRANCH" | "TENANT";
  kind: "META" | "REGRA" | "PREFERENCIA" | "FATO";
};
export type ChatRestaurantMemory = ChatMemoryProposal & {
  id: string;
  sourceConversationId: string | null;
  validUntil?: string | null;
  validity?:
    | "active"
    | "expired"
    | "source_changed"
    | "source_missing"
    | "source_revoked";
  requiredPermissions?: string[];
  createdAt: string;
  updatedAt: string;
};
export type ChatStreamClaim = ChatClaim & {
  index: number;
  kind: "fact" | "suggestion";
  sources: ChatSource[];
};
export type ChatReply = {
  clarification?: ChatClarification;
  memoryProposal?: ChatMemoryProposal;
  answer: string;
  source: "llm" | "deterministic";
  toolsUsed: string[];
  sources: ChatSource[];
  claims: ChatClaim[];
  uncertainty: string;
  feedbackDecisionId: string | null;
  conversationId: string;
  messageId: string;
  requestId: string;
  /** Acoes preparadas pela Sinapse que a pessoa confirma (AI_MODE=confirm). */
  actions?: ChatActionCard[];
  /** Ate 3 perguntas de continuacao, sem ref nem promessa. */
  followUps?: string[];
  /** Graficos montados PELO SERVIDOR a partir dos dados lidos (API antiga nao traz). */
  charts?: ChatChart[];
};
/**
 * Um grafico da resposta. Os pontos sao do servidor (a ferramenta de dados do
 * grafico), nunca do texto do modelo: a tela so desenha. Dinheiro em centavos.
 */
export type ChatChart = {
  id: string;
  kind: "bar" | "line";
  title: string;
  unit: "currency_minor" | "count" | "percent";
  currency?: string | null;
  points: Array<{ label: string; value: number }>;
  ref: string;
  note?: string | null;
  period?: { from: string; to: string } | null;
};
/** O que a conversa pode oferecer a esta conta, antes da primeira pergunta. */
export type ChatCapabilities = {
  webSearch: boolean;
  deepThinking: boolean;
  streaming?: boolean;
  memory?: boolean;
  memoryManage?: boolean;
  attachments?: boolean;
};
/** Um passo real da resposta (pensar, ler o cardapio, pesquisar, escrever). */
export type ChatProgressStep = {
  key: string;
  tool: string | null;
  state: "running" | "done" | "failed";
  detail: string | null;
};
export type ChatProgress = {
  status: "running" | "completed" | "stopped" | "unknown";
  steps: ChatProgressStep[];
};
export type ChatActionDishItem = {
  nome: string;
  quantidade: string;
  situacao: "estoque" | "pouco" | "sem_estoque" | "novo";
  nota: string;
  custo: string | null;
};
export type ChatActionChange = {
  campo: string;
  antes: string | null;
  depois: string;
  nota: string | null;
};
/** Os mesmos fatos das linhas do cartao, em campos; `etapas` na ordem real. */
export type ChatActionDetail =
  | {
      tipo: "prato";
      nome: string;
      preco: string;
      partes: string[];
      itens: ChatActionDishItem[];
      custo: string | null;
      margem: string | null;
      cmv: number | null;
      porcoes: number;
      etapas: string[];
    }
  | {
      tipo: "mudancas";
      alvo: string | null;
      mudancas: ChatActionChange[];
      etapas: string[];
    };
/**
 * `PREVIEW`: previa de prato da Sinapse em modo so leitura. Nada foi gravado
 * e o cartao nunca tem confirmar (o id nem e de acao).
 */
export type ChatActionStatus =
  | "PROPOSED"
  | "EXECUTING"
  | "EXECUTED"
  | "CANCELLED"
  | "FAILED"
  | "EXPIRED"
  | "PREVIEW";
export type ChatDishComparison = {
  snapshotToken: string;
  currency?: string;
  observedAt: string;
  expiresAt: string;
  variantes: {
    indice: number;
    nome: string;
    status: "pronta" | "faltam_dados";
    precoCents: number | null;
    custoInsumosCents: number | null;
    contribuicaoParcialCents: number | null;
    cmvPercent: number | null;
    porcoes: number | null;
    dadosFaltantes: string[];
    avisos: string[];
    fontes: string[];
  }[];
};
export type ChatActionCard = {
  id: string;
  actionKey: string;
  status: ChatActionStatus;
  titulo: string;
  linhas: string[];
  avisos: string[];
  expiresAt: string;
  resultado: string | null;
  link: string | null;
  /** Rascunho antigo (ou API antiga) nao traz: o cartao usa as linhas. */
  detalhe?: ChatActionDetail | null;
  comparacao?: ChatDishComparison | null;
};
export type ChatConversationSummary = {
  id: string;
  title: string;
  createdByUserId: string;
  shared: boolean;
  createdAt: string;
  updatedAt: string;
  preview: string;
};
export type ChatHistoryMessage = ChatMessage & {
  clarification?: ChatClarification;
  memoryProposal?: ChatMemoryProposal;
  id: string;
  createdAt: string;
  actions?: ChatActionCard[];
  /** So na resposta da Sinapse: o que a tela mostrou quando ela chegou. */
  source?: "llm" | "deterministic";
  sources?: ChatSource[];
  claims?: ChatClaim[];
  followUps?: string[];
  feedbackDecisionId?: string | null;
  charts?: ChatChart[];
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

/**
 * O documento de acesso e portabilidade. A forma vem do servidor
 * (`data-subject.service.ts`) e a tela nao interpreta o conteudo: ela serializa
 * e entrega. Por isso os blocos internos ficam abertos — congelar a forma aqui
 * faria a tela ESCONDER um campo novo que o servidor passasse a exportar, e um
 * relatorio de acesso incompleto e pior que nenhum.
 */
export type CustomerPersonalDataExport = {
  geradoEm: string;
  politicaDeRetencao: string;
  titular: Record<string, unknown>;
  vinculadosPorTelefone: {
    aviso: string;
    telefonesConsiderados: string[];
    entregas: Array<Record<string, unknown>>;
    pedidosDoLink: Array<Record<string, unknown>>;
    /**
     * Os PEDIDOS ligados pelo telefone — 02/09/2026 (LGPD-03).
     *
     * OPCIONAL porque o painel pode estar mais novo que a API: uma tela que
     * exigisse o bloco quebraria a exportacao inteira contra um servidor
     * anterior a esta frente, e o titular ficaria sem documento nenhum.
     */
    pedidos?: Array<Record<string, unknown>>;
  };
  /** O escopo por filial, dito em vez de assumido. Opcional pelo mesmo motivo. */
  outrasFiliais?: {
    aviso: string;
    cadastros: number;
    registrosPorTelefone: number;
  };
  [key: string]: unknown;
};

/** O que sobrou depois da eliminacao, e a razao de cada linha. */
export type CustomerErasureReport = {
  customerId: string;
  erasedAt: string;
  policyVersion: string;
  deletedRows: Record<string, number>;
  redactedRows: Record<string, number>;
  remainders: Array<{
    resource: string;
    count: number;
    basis: "FISCAL_OBLIGATION" | "RETENTION_CLOCK";
    clearsAt: string | null;
    explanation: string;
  }>;
  /**
   * O QUE ESTA ELIMINACAO NAO ALCANCOU POR ESCOPO — 02/09/2026 (LGPD-09).
   *
   * `Customer` e por filial, e a rota le a filial ativa do operador. Sem isto,
   * quem atendia o titular respondia "pronto, apagamos" sem saber que a unidade
   * ao lado continuava com tudo.
   *
   * OPCIONAL: o painel pode estar mais novo que a API, e um campo exigido
   * quebraria a tela de RESULTADO depois de a eliminacao ja ter acontecido —
   * o pior momento possivel para uma tela quebrar.
   */
  elsewhere?: {
    customers: number;
    recordsByPhone: number;
    instruction: string;
  };
};

/**
 * DIREITOS DO TITULAR DE QUEM TRABALHA AQUI — funcionario e entregador.
 *
 * As formas espelham `users/user-data-subject.service.ts` e
 * `couriers/courier-data-subject.service.ts`. Os documentos ficam ABERTOS pela
 * mesma razao escrita no irmao de `Customer`: congelar a forma aqui faria a
 * tela esconder um campo novo que o servidor passasse a exportar.
 *
 * O que NAO fica aberto e o cabecalho do titular, porque a tela le tres campos
 * dele para desenhar o resumo — e um resumo que le campo inexistente imprime
 * "undefined" com cara de dado.
 */
export type EmployeePersonalDataExport = {
  geradoEm: string;
  politicaDeRetencao: string;
  /** true quando a rota foi `me/personal-data`: o titular pediu sobre si. */
  pedidoPeloProprioTitular: boolean;
  titular: {
    id: string;
    nome: string;
    email: string;
    situacao: string;
    ultimoLoginEm: string | null;
    cadastradoEm: string;
  } & Record<string, unknown>;
  cargos: Array<{ chave: string; nome: string }>;
  permissoes: string[];
  acesso: {
    sessoesAtivas: number;
    segundoFatorAtivo: boolean;
    aparelhos: Array<Record<string, unknown>>;
  };
  trabalhoRegistrado: {
    aviso: string;
    pedidosCriados: number;
    caixasAbertos: number;
    caixasFechados: number;
    avisosRecebidos: number;
  };
  trilhaDeAuditoria: {
    aviso: string;
    linhasComEstaAutoria: number;
    primeiraEm: string | null;
    ultimaEm: string | null;
  };
  [key: string]: unknown;
};

/** O que sobra depois da anonimizacao de um funcionario, e a razao de cada linha. */
export type EmployeeAnonymizationReport = {
  userId: string;
  anonymizedAt: string;
  policyVersion: string;
  redactedRows: Record<string, number>;
  deletedRows: Record<string, number>;
  revokedRows: Record<string, number>;
  remainders: Array<{
    resource: string;
    count: number;
    basis: "AUDIT_AUTHORSHIP" | "FISCAL_OBLIGATION" | "OPERATIONAL_HISTORY";
    explanation: string;
  }>;
};

export type CourierPersonalDataExport = {
  geradoEm: string;
  politicaDeRetencao: string;
  /** O aviso de procedencia: quem gerou foi um operador, nao o titular. */
  pedidoOperadoPeloRestaurante: { aviso: string };
  titular: {
    id: string;
    nome: string;
    telefone: string | null;
    documento: string | null;
    placa: string | null;
    ativo: boolean;
    situacao: string;
  } & Record<string, unknown>;
  entregas: {
    aviso: string;
    porSituacao: Record<string, number>;
    registros: Array<Record<string, unknown>>;
  };
  [key: string]: unknown;
};

export type CourierAnonymizationReport = {
  courierId: string;
  anonymizedAt: string;
  policyVersion: string;
  redactedRows: Record<string, number>;
  deletedRows: Record<string, number>;
  remainders: Array<{
    resource: string;
    count: number;
    basis: "SERVICE_EVIDENCE" | "FISCAL_OBLIGATION";
    explanation: string;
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
  /** Estoque proprio de uma marca separada; nulo e o estoque da operacao. */
  brandId?: string | null;
  brand?: { name: string } | null;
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
  brandId?: string;
  name: string;
  unit: UnitOfMeasure;
  currentStock?: number;
  minimumStock?: number;
  averageCostCents?: number;
  isActive?: boolean;
};

export type IngredientsQuery = QueryParams & {
  brandId?: string;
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
  /** Veredito da autoridade unica (src/costing/cogs.ts). */
  effectiveCostCents: number;
  /** Degrau que respondeu. */
  costSource?: "RECIPE" | "MANUAL" | "UNKNOWN";
  /** Falso = custo nao cadastrado; a margem abaixo e ilustrativa. */
  costKnown?: boolean;
  /**
   * Verdadeiro = o custo e um PISO: parte dos ingredientes esta sem preco.
   * A margem esta SUPERESTIMADA.
   */
  costPartial?: boolean;
  /** Quantos ingredientes da receita estao sem preco cadastrado. */
  unpricedIngredientCount?: number;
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
    grossCents?: number;
    reversedCents?: number;
    reversedCount?: number;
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
  /** Entrega cancelada: pagamento comum e recusado; o caixa decide explicitamente. */
  deliveryCancelled?: boolean;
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
  refunds?: RefundReport;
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
    receivedPaymentsCents?: number;
    reversedPaymentsCents?: number;
    reversedPaymentsCount?: number;
    netPaymentsCents?: number;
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
  | "ORDER_RECEIPT"
  | "CUSTOMER_PRE_BILL"
  | "CUSTOMER_FINAL_BILL"
  | "PAYMENT_RECEIPT"
  | "CASH_REGISTER_SUMMARY"
  | "DAILY_REPORT"
  | "PURCHASE_ORDER"
  | "NFCE_DANFE";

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
/**
 * `DISPUTED` e `CHARGED_BACK` entraram em 02/09/2026: o cliente contestou no
 * provedor (o valor pode voltar) e o chargeback consumado (o dinheiro saiu).
 * Nenhum dos dois aceita estorno pela tela — o dinheiro ja esta em disputa ou
 * ja foi embora, e devolver por cima seria pagar duas vezes.
 */
export type PaymentChargeStatus =
  | "PENDING"
  | "PAID"
  | "SETTLED"
  | "EXPIRED"
  | "CANCELLED"
  | "FAILED"
  | "DISPUTED"
  | "CHARGED_BACK";

/**
 * ONDE O DINHEIRO PASSOU. Espelha `PaymentChargeRail` do servidor.
 *
 * `TERMINAL` e trilho proprio e nao um `CARD` com marcador: quem inicia, como
 * o desfecho chega e o que se cancela sao diferentes nos dois. Um aviso de
 * estorno que chamasse a maquininha da casa de "cartao online" mandaria o
 * operador conferir o extrato errado.
 */
export type PaymentChargeRail = "PIX" | "CARD" | "TERMINAL";

/**
 * O ALVO DA COBRANCA E UM DOS DOIS, NUNCA OS DOIS.
 *
 * `billId` era declarado `string` e a API ja devolve `null` para cobranca de
 * pre-pagamento do link publico, que nasce apontando para o TICKET porque
 * conta ainda nao existe. Este tipo e escrito a mao, nao gerado do schema —
 * entao o compilador nao pegava a divergencia, e um leitor que fizesse
 * `charge.billId.slice(...)` explodiria so em producao, no unico fluxo novo.
 *
 * A invariante e do banco (`PaymentCharge_exactly_one_target`): exatamente um
 * preenchido. No aceite, a cobranca migra do ticket para a conta.
 */
export type PaymentCharge = {
  id: string;
  billId: string | null;
  publicOrderTicketId: string | null;
  billSplitId?: string | null;
  provider: string;
  providerChargeId: string | null;
  /**
   * O trilho desta cobranca. Opcional porque este tipo e escrito a mao e
   * nasceu sem ele — API mais velha que uma aba aberta ha horas nao o manda.
   * Quem exibe trata a ausencia como "nao sei", nunca como Pix.
   */
  rail?: PaymentChargeRail;
  amountCents: number;
  /**
   * Quanto o gateway reteve, quanto sobrou e quando o dinheiro chega — os tres
   * numeros que respondem "quanto o Pix online me custou este mes".
   *
   * `null` significa QUE O PROVEDOR NAO INFORMOU, nunca "taxa zero": zero e o
   * que `PIX_EXTERNAL` afirma, e o oposto do que esta cobranca e. Quem exibir
   * estes campos precisa distinguir os dois, senao a tela mente com aparencia
   * de precisao.
   */
  feeCents: number | null;
  netCents: number | null;
  settlementDate: string | null;
  qrText: string | null;
  qrImageUrl: string | null;
  status: PaymentChargeStatus;
  settleError: string | null;
  expiresAt: string | null;
  createdAt: string;
  /** Desfecho persistido; SETTLED continua descrevendo a captura original. */
  refundIntent?: {
    status: RefundIntentStatus;
    outcome: RefundIntentOutcome | null;
    providerConfirmedAt: string | null;
    providerRefundedCents: number | null;
  } | null;
};

/** Journal da devolucao, do jeito que o servidor o devolve. */
export type RefundIntentStatus =
  "PENDING" | "PROCESSING" | "RETRYING" | "SUCCEEDED" | "DEAD_LETTER";

/** `NOT_CAPTURED` = nao havia o que devolver; a cobranca nunca capturou. */
export type RefundIntentOutcome = "REFUNDED" | "NOT_CAPTURED";

/**
 * O QUE O ESTORNO INTEGRADO DEVOLVE — e o que ele NAO promete.
 *
 * `queued` e sempre `true`, e isso nao e enfeite: o request grava a intencao
 * no journal e volta. Quem fala com o provedor e o worker, depois do commit;
 * o dinheiro sai da conta da loja e o razao recebe o lancamento
 * compensatorio DEPOIS. Uma tela que anunciar "estornado" com esta resposta
 * na mao esta prometendo em nome de uma rede que ainda nao foi chamada.
 *
 * `replayed` diz que esta cobranca JA tinha estorno registrado — a unica
 * resposta possivel para um segundo pedido, porque `RefundIntent` e unico por
 * cobranca. E a prova de que o segundo clique nao devolve dinheiro duas vezes.
 */
export type ChargeRefundResult = {
  queued: true;
  replayed: boolean;
  refundIntent: {
    id: string;
    status: RefundIntentStatus;
    amountCents: number;
    outcome: RefundIntentOutcome | null;
    createdAt: string;
  };
};

/**
 * O QUE VOLTA DAS DUAS SAIDAS DE UM ESTORNO MORTO.
 *
 * `alertsResolved` e o campo que fecha o laco com a central: o servidor encerra
 * o aviso na MESMA transacao da acao, e devolve quantos fechou. A tela le esse
 * numero em vez de assumir — foi assumir que produziu o defeito que este
 * caminho conserta.
 */
export type RefundDeadLetterResult = {
  refundIntentId: string;
  status: RefundIntentStatus;
  outcome: RefundIntentOutcome | null;
  deadLetteredAt: null;
  nextAttemptAt?: string;
  closeReason?: "SEM_CAPTURA";
  alertsResolved: number;
};

/**
 * AS QUATRO FORMAS DE DINHEIRO PRESO. Espelha `ATTENTION_KINDS` do servidor
 * (`payments/payment-attention.query.ts`) e a chave que o alerta
 * `PAYMENT_CHARGE_STUCK` carrega em `metadata.attention` — e o que liga o
 * aviso a linha da listagem.
 *
 *  - `SETTLE_BLOCKED`: o provedor confirmou e o dominio recusou registrar. O
 *    dinheiro esta na conta e NAO esta no razao;
 *  - `AMOUNT_UNVERIFIED`: o provedor diz pago com centavos diferentes dos
 *    cobrados, ou sem centavos legiveis;
 *  - `REFUND_IN_FLIGHT`: estorno com desfecho desconhecido no provedor;
 *  - `REFUND_DEAD_LETTER`: a devolucao esgotou as tentativas. O cliente pediu
 *    o dinheiro de volta e ele nao voltou.
 */
export const CHARGE_ATTENTION_KINDS = [
  "TERMINAL_REVIEW",
  "TERMINAL_LATE_PAYMENT",
  "SETTLE_BLOCKED",
  "AMOUNT_UNVERIFIED",
  "REFUND_IN_FLIGHT",
  "REFUND_DEAD_LETTER",
  // O cliente contestou no provedor, ou o chargeback ja foi consumado. A unica
  // classe decidida pelo STATUS da cobranca, e nao por um marcador nosso.
  "DISPUTE",
] as const;

export type ChargeAttentionKind = (typeof CHARGE_ATTENTION_KINDS)[number];

/**
 * UMA COBRANCA COMO A LISTAGEM DE ATENCAO A DEVOLVE.
 *
 * Nao e `PaymentCharge`: o `select` da rota nao traz QR nem expiracao (nada
 * disso ajuda a destravar dinheiro) e traz o que aquela nao tem — os instantes
 * do provedor, o cartao e o journal do estorno.
 *
 * `feeCents`, `netCents` e `settlementDate` NULOS significam "o provedor ainda
 * nao informou", NUNCA "taxa zero". Quem exibe precisa distinguir os dois.
 */
export type ChargeNeedingAttention = {
  terminalProtocol?: string | null;
  terminalOrderStatus?: string | null;
  id: string;
  provider: string;
  providerChargeId: string | null;
  rail: PaymentChargeRail;
  status: PaymentChargeStatus;
  amountCents: number;
  feeCents: number | null;
  netCents: number | null;
  settlementDate: string | null;
  /** O marcador cru que classificou a linha. E o "por que" da pendencia. */
  settleError: string | null;
  billId: string | null;
  billSplitId: string | null;
  publicOrderTicketId: string | null;
  cardBrand: string | null;
  cardLast4: string | null;
  installments: number | null;
  createdAt: string;
  paidAt: string | null;
  settledAt: string | null;
  /**
   * A disputa (02/09/2026): quando o provedor a confirmou, quando consumou o
   * chargeback e o status cru dele. Opcionais porque este tipo e escrito a
   * mao e uma API mais velha que uma aba aberta ha horas nao os manda.
   */
  disputedAt?: string | null;
  chargedBackAt?: string | null;
  disputeDetail?: string | null;
  updatedAt: string;
  refundIntent: {
    /** Missing on older APIs: review actions must remain unavailable. */
    id?: string;
    status: RefundIntentStatus;
    outcome: RefundIntentOutcome | null;
    amountCents: number;
    attempts: number;
    lastErrorCode: string | null;
    nextAttemptAt: string | null;
    deadLetteredAt: string | null;
    providerRefundedCents: number | null;
  } | null;
  attention: ChargeAttentionKind;
};

/**
 * A PAGINA DE DINHEIRO PRESO.
 *
 * `summary.byKind` IGNORA o filtro escolhido de proposito — e a bussola da
 * tela. E as quatro contagens NAO SE SOMAM: uma cobranca com estorno
 * interrompido cuja devolucao tambem morreu aparece em duas. Por isso nao ha
 * "total" no resumo; o total do conjunto pedido e `total`.
 */
export type ChargeAttentionPage = {
  data: ChargeNeedingAttention[];
  total: number;
  page: number;
  limit: number;
  summary: { byKind: Record<ChargeAttentionKind, number> };
};

/**
 * A MAQUININHA COMO PERIFERICO — o retrato de um aparelho pareado com a filial.
 *
 * `deviceId` e o numero de serie e NAO e segredo: ele vai impresso na etiqueta
 * de baixo do aparelho e o proprio provedor o exibe no painel dele. Mostrar na
 * tela e o que permite ao lojista conferir que pareou a maquininha do salao, e
 * nao a do balcao. O que nunca aparece aqui e a credencial da conta, que mora
 * no cofre do servidor — igual ao vinculo de recebimento.
 */
export type PaymentTerminal = {
  publicId: string;
  /** Apelido escolhido pelo lojista. E o que o garcom le na hora de cobrar. */
  label: string;
  deviceId: string;
  /**
   * O aparelho aceita ordens vindas da rede?
   *
   * `false` e o estado que mais engana deste fluxo inteiro: a maquininha esta
   * pareada, ativa e aparece na lista, mas ignora tudo o que o sistema manda.
   * O garcom toca "Debito", nada acende no aparelho, e nao ha erro em lugar
   * nenhum. Por isso o modo viaja no retrato em vez de ficar implicito.
   */
  acceptsRemoteOrders: boolean;
  active: boolean;
  /**
   * Quando o provedor CONFIRMOU este aparelho pela ultima vez: no pareamento,
   * na reativacao e a cada "Procurar maquininhas" (que reconcilia o modo).
   * Null = nunca conferido. Nao e telemetria do aparelho.
   */
  lastSeenAt: string | null;
};

export type PaymentTerminalsView = {
  /**
   * Sem conta vinculada nao ha como falar com aparelho nenhum.
   *
   * Vem no mesmo retrato de proposito: a tela precisa distinguir "nao ha
   * maquininha" de "nao ha nem por onde procurar", e sao acoes diferentes em
   * telas diferentes.
   */
  accountLinked: boolean;
  terminals: PaymentTerminal[];
};

/**
 * O que aconteceu com o APARELHO ao desparear. `failed` = a linha saiu, mas a
 * maquininha continua no modo integrado (nem recebe ordem, nem aceita valor
 * digitado) e alguem precisa mudar o modo no menu do proprio aparelho.
 */
export type PaymentTerminalUnpaired = {
  deviceId: string;
  label: string;
  modeRestored: "restored" | "failed";
  reason: string | null;
};

/** Um aparelho como o PROVEDOR o descreve — ainda nao pareado com a filial. */
export type PaymentTerminalDevice = {
  id: string;
  label: string;
  acceptsRemoteOrders: boolean;
};

/**
 * Debito e credito sao trilhos DIFERENTES para o dinheiro, e nao um detalhe de
 * apresentacao: debito liquida em D+1 e nao parcela; credito liquida em D+30 e
 * tem taxa maior. Colapsar os dois faria o fechamento do mes somar dinheiro
 * que ainda nao existe.
 */
export type TerminalChargeKind = "credit" | "debit";

/**
 * ONDE A COBRANCA ESTA NA MAQUININHA. Espelha `PointIntentState` do servidor.
 *
 * `FINISHED` e o UNICO estado em que existe dinheiro. Nao ha "desconhecido"
 * nesta lista de proposito: um estado que o servidor nao reconhece derruba a
 * leitura la, e a cobranca fica aberta — em vez de virar um balde onde estados
 * novos do provedor caem e param de ser notados.
 */
export type TerminalChargeState =
  "OPEN" | "ON_TERMINAL" | "PROCESSING" | "FINISHED" | "CANCELED" | "ERROR";

export type TerminalChargeView = {
  chargeId: string;
  protocol?: "orders";
  phase?: string;
  revision?: string;
  billId?: string | null;
  billSplitId?: string | null;
  cancelHint?: "API" | "ON_DEVICE" | null;
  connection?: "live" | "stale";
  device?: { publicId: string; label: string; virtual: boolean } | null;
  state: TerminalChargeState;
  amountCents: number;
  kind: TerminalChargeKind;
  installments: number;
  /**
   * JA VIROU PAGAMENTO NA COMANDA — diferente de `state === "FINISHED"`.
   *
   * Entre o aparelho aprovar e a conta receber o pagamento existe uma gravacao
   * no servidor. Quem liquida a tela e este campo, nunca o estado: tratar
   * `FINISHED` como liquidado faria o garcom liberar a mesa antes de a conta
   * saber que foi paga.
   */
  settled: boolean;
  /** Apelido do aparelho, para o garcom saber para onde olhar. */
  deviceLabel?: string;
  /**
   * O retrato do cartao. Cartao PRESENTE tem NSU e tem comprovante — e o que
   * separa este trilho de uma anotacao a mao. Nunca contem o numero do cartao.
   */
  card: {
    brand: string | null;
    last4: string | null;
    authorizationCode: string | null;
  } | null;
};

/**
 * O VEREDITO DO CANCELAMENTO, em tres valores e nao num booleano.
 *
 * `ALREADY_PAID` significa "chegou tarde, o cliente ja pagou" e e a informacao
 * mais importante que esta chamada pode devolver: quem a trata como erro
 * cobraria o mesmo cliente duas vezes. `UNKNOWN` nao afirma nem uma coisa nem
 * outra — a cobranca fica aberta e a conciliacao resolve.
 */
export type TerminalCancelVerdict =
  | "CANCELED"
  | "CANCEL_REQUESTED"
  | "CANCEL_ON_DEVICE"
  | "ALREADY_PAID"
  | "UNKNOWN";

export type TerminalChargeCancelResult = TerminalChargeView & {
  verdict: TerminalCancelVerdict;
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
  /** `priceCents`: adicional por unidade do item (so na comanda com valores). */
  modifiers: { group: string; name: string; priceCents?: number }[];
  /** Valor da linha; so em balcao, retirada e entrega. */
  totalCents?: number;
  /** Pizza do montador: os sabores, um por fracao ("1/2", "INTEIRA"). */
  flavors?: Array<{ portion: string; name: string }>;
};

/**
 * Bloco ENTREGA da comanda de pedido de canal (espelha
 * `TicketChannelInfo` do backend). Tudo anulavel: null = o parceiro nao
 * mandou, nunca valor inventado.
 */
export type TicketChannelInfo = {
  provider: string;
  /** Numero curto do pedido no app do parceiro (displayId). */
  displayId: string | null;
  /**
   * Numero LONGO do pedido no parceiro. So a 99Food manda: ela exige o longo
   * junto do curto na tela e no papel. Ausente no iFood.
   */
  partnerOrderId?: string | null;
  customerName: string | null;
  customerPhone: string | null;
  /** Localizador que o ENTREGADOR digita no 0800 do parceiro. */
  localizer: string | null;
  pickupCode: string | null;
  deliveredBy: string | null;
  address: {
    line: string | null;
    complement: string | null;
    neighborhood: string | null;
    reference: string | null;
  } | null;
  payment: Array<{
    method: string | null;
    brand: string | null;
    prepaid: boolean | null;
    changeForCents: number | null;
  }>;
  benefits: Array<{
    valueCents: number;
    sponsor: string | null;
    description: string | null;
  }>;
  customerDocument: string | null;
  schedule: {
    orderTiming: string | null;
    scheduledTo: string | null;
    scheduledToEnd: string | null;
    preparationStartAt: string | null;
  } | null;
  deliveryObservations: string | null;
  /** Observacao do PEDIDO (extraInfo) — para a loja, nao para o entregador. */
  orderObservations?: string | null;
};

/** Via do entregador — espelho de `CourierSlip` da API. */
export type CourierSlip = {
  orderCode: string;
  itemCount: number;
  customerName: string | null;
  customerPhone: string | null;
  address: {
    line: string | null;
    complement: string | null;
    district: string | null;
    city: string | null;
    reference: string | null;
  };
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
  customerNote: string | null;
  payment: {
    kind: "PREPAID" | "CASH" | "CARD" | "PIX" | "VOUCHER" | "UNKNOWN";
    totalCents: number;
    cashTenderedCents: number | null;
    cashChangeCents: number | null;
  };
};

export type OrderAmendBody = {
  items: Array<{
    productId: string;
    quantity: number;
    modifiers?: Array<{ modifierId: string; quantity: number }>;
  }>;
  reason?: string;
  /** Itens ativos quando a edicao abriu: o servidor recusa se outro mexeu. */
  baseItemIds?: string[];
};

export type OrderAmendPaperKind =
  | "ADDITION"
  | "REPLACEMENT"
  | "REMOVAL"
  | "CANCELLATION";

export type OrderAmendLine = { name: string; quantity: number; detail: string };

export type OrderAmendPreview = {
  unchanged: boolean;
  beforeCents: number;
  afterCents: number;
  papers: Array<{
    stationName: string;
    kind: OrderAmendPaperKind;
    lines: OrderAmendLine[];
  }>;
  counter: { added: OrderAmendLine[]; removed: OrderAmendLine[] };
};

export type OrderCustomerSuggestion = {
  id: string;
  name: string;
  phone: string | null;
  lastDelivery: { label: string; lat: number; lng: number; at: string } | null;
};

export type TicketDocumentData = {
  ticketCode: string;
  station: string;
  table: string;
  orderCode: string;
  attendant: string | null;
  origin?: OrderOrigin;
  channelType?: OrderChannel;
  billCode?: string | null;
  customerName?: string | null;
  /** Telefone do cliente (pedido da casa ou do link). */
  customerPhone?: string | null;
  orderNotes?: string | null;
  sentAt: string;
  /** Hora COMBINADA do pedido agendado; nulo e "para agora". */
  scheduledFor?: string | null;
  /** Prazo prometido ao cliente no pedido para agora. */
  promisedBy?: string | null;
  /** Comanda de alteracao do pedido (editar pedido em Pedidos). */
  change?: {
    kind: OrderAmendPaperKind;
    replaces?: string | null;
    /** Titulo e frase do papel, as mesmas da termica (vem do servidor). */
    title?: string;
    hint?: string;
  };
  itemCount: number;
  items: TicketDocumentItem[];
  /** Presente SO em pedido de canal (iFood). */
  channel?: TicketChannelInfo;
  /** Via do entregador (entrega do cardapio digital, primeira comanda). */
  courier?: CourierSlip;
  /** Valores e pagamento (balcao, retirada e entrega; a mesa nao tem). */
  charge?: TicketCharge;
};

/** Valores do pedido inteiro, na primeira comanda dele. */
export type TicketChargeFull = {
  kind: "FULL";
  orderItemCount: number;
  otherTicketItems: number;
  subtotalCents: number;
  extras: { label: string; cents: number }[];
  discountCents: number;
  discountLabel: string | null;
  totalCents: number;
  paidCents: number;
  dueCents: number;
  status: "PAID" | "TO_CHARGE";
  paidLabel: string | null;
  paidMethods: string[];
  method: "CASH" | "CARD" | "PIX" | "VOUCHER" | "UNKNOWN" | null;
  cashTenderedCents: number | null;
  cashChangeCents: number | null;
};

export type TicketCharge =
  | TicketChargeFull
  | { kind: "ELSEWHERE"; ticketCode: string };

export type ProductionPrintDispatch = {
  id: string;
  state: "RESERVED" | "SUBMITTED" | "FAILED" | "UNCERTAIN" | "CONFIRMED";
  documentType: string;
  ticketId: string | null;
  orderId: string;
  referenceCode: string;
  printerName: string;
  deviceId: string;
  attempt: number;
  claimedAt: string;
  updatedAt: string;
  failureCode?: string | null;
};

export type OrderReceiptDocumentData = Omit<
  TicketDocumentData,
  "ticketCode" | "station" | "table" | "attendant"
> & {
  orderId: string;
  receiptCode: string;
  billId: string | null;
  table: string | null;
  registeredBy: string | null;
};

export type ProductionPrintClaim = {
  claimed: boolean;
  dispatch: ProductionPrintDispatch;
  claimToken?: string;
  payload?: {
    encoding: "escpos";
    base64: string;
    byteLength: number;
    sha256: string;
    version: 1;
  };
};

export type ProductionPrintDocument =
  "kitchen-ticket" | "bar-ticket" | "order-receipt";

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
  refunds?: RefundReport;
  totals?: {
    receivedPaymentsCents: number;
    reversedPaymentsCents: number;
    reversedPaymentsCount: number;
    netPaymentsCents: number;
  };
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
    // Ajuste liquido do turno. Vem COM sinal: positivo aumenta o esperado,
    // negativo reduz. Sem esta linha, a folha impressa mostrava um esperado que
    // nao fechava com as proprias parcelas em todo caixa que teve ajuste.
    ajustes: number;
    expected: number;
    counted: number | null;
    difference: number | null;
  };
  payments: {
    method: PaymentMethod;
    amountCents: number;
    grossCents?: number;
    reversedCents?: number;
    reversedCount?: number;
  }[];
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

/**
 * O corpo 2xx do login prova apenas que a senha foi aceita. A sessao so existe
 * no navegador depois que ele persiste e reapresenta o cookie httpOnly. Essa
 * confirmacao evita o flash "entrou -> sessao expirada" e trava regressao de
 * proxy/cookie antes de liberar qualquer tela operacional.
 */
async function confirmCookieSession(response: LoginSuccessResponse) {
  try {
    const user = await apiFetch<AuthUser>("/auth/me");
    return { ...response, user };
  } catch {
    throw new Error(i18n.t("auth.errors.sessionEstablishment"));
  }
}

/**
 * CSV de exportacao: texto, nao JSON. Mesmos cookies de sessao e a mesma
 * renovacao unica de token; erro HTTP vira ApiError com o texto do servidor.
 */
/**
 * A conta fechou neste aparelho: o vigia da nota fiscal (que abre a impressao
 * do DANFE quando a SEFAZ autoriza) passa a acompanhar esta conta, mesmo que a
 * tela que fechou ja tenha saido (o modal da mesa fecha junto).
 */
function announceBillClosed(billId: string | null | undefined) {
  if (billId && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("mawall:bill-closed", { detail: { billId } }),
    );
  }
}

/** O CSV autenticado (sessao, renovacao do token); reaproveitado por `fiscal-api.ts`. */
export async function fetchCsv(path: string, retried = false): Promise<string> {
  return (await fetchExportResponse(path, "text/csv", retried)).text();
}

/** Arquivo autenticado; conserva cookies, renovacao unica e erros estruturados. */
export async function fetchBlob(
  path: string,
  accept = "application/zip",
): Promise<Blob> {
  return (await fetchExportResponse(path, accept)).blob();
}

async function fetchExportResponse(
  path: string,
  accept: string,
  retried = false,
): Promise<Response> {
  const response = await fetch(buildUrl(path), {
    credentials: "include",
    cache: "no-store",
    headers: { Accept: `${accept}, application/json` },
  });
  if (response.status === 401 && !retried && (await tryRefresh())) {
    return fetchExportResponse(path, accept, true);
  }
  if (!response.ok) {
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = JSON.parse(text);
    } catch {
      /* Erro sem JSON. */
    }
    throw new ApiError(
      text.slice(0, 300) || response.statusText,
      response.status,
      payload,
    );
  }
  return response;
}

function channelFinancePath(
  publicId: string,
  resource: string,
  range: ChannelFinanceRange & { refresh?: boolean },
) {
  const query = new URLSearchParams({
    beginDate: range.beginDate,
    endDate: range.endDate,
  });
  if (range.refresh) query.set("refresh", "1");
  return `/integrations/connections/${encodeURIComponent(publicId)}/finance/${resource}?${query.toString()}`;
}

export const api = {
  request: apiFetch,

  login(email: string, password: string, remember = false) {
    return apiFetch<LoginResponse>("/auth/login", {
      method: "POST",
      body: { email, password, remember },
    }).then(async (response) => {
      resetAuthSessionState();
      return response.mfaRequired ? response : confirmCookieSession(response);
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
    }).then(async (response) => {
      resetAuthSessionState();
      return confirmCookieSession(response);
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

  effectiveFeatureFlags(token: string) {
    return apiFetch<EffectiveFeatureFlagsResponse>("/feature-flags/effective", {
      token,
      cache: "no-store",
    });
  },

  /**
   * Liga e desliga um recurso para a conta inteira.
   *
   * A rota existia desde 10/08/2026 e NENHUMA tela a chamava: a chave do GPT
   * estava paga e parada atras de um botao que ninguem tinha construido. O
   * `reason` nao e enfeite — ele entra na trilha de auditoria e e a unica forma
   * de, meses depois, saber por que um recurso foi desligado.
   */
  setFeatureFlag(
    token: string,
    key: string,
    body: { enabled: boolean; reason?: string },
  ) {
    return apiFetch<{ key: string; enabled: boolean }>(
      `/feature-flags/${encodeURIComponent(key)}`,
      { method: "PATCH", token, body },
    );
  },

  /**
   * Corta as sessoes do usuario sem desativar a conta — o gesto do meio entre
   * "nao fazer nada" e "tirar a pessoa do sistema".
   */
  revokeUserSessions(token: string, userId: string) {
    return apiFetch<{ revoked: boolean }>(
      `/users/${encodeURIComponent(userId)}/revoke-sessions`,
      { method: "POST", token },
    );
  },

  /**
   * DIREITOS DO TITULAR FUNCIONARIO (LGPD art. 18).
   *
   * As duas portas sao diferentes de proposito e por isso sao dois metodos:
   * `myPersonalData` nao tem id — o alvo e sempre a propria sessao, sob
   * `system.access`, o piso que todo cargo tem. `userPersonalData` responde ao
   * encarregado sobre um terceiro, sob `user.manage`.
   */
  myPersonalData(token: string) {
    return apiFetch<EmployeePersonalDataExport>("/users/me/personal-data", {
      token,
    });
  },

  /** Correcao do proprio nome (art. 18, III). So `name`: ver o DTO do servidor. */
  correctMyPersonalData(token: string, body: { name: string }) {
    return apiFetch<{ id: string; nome: string; corrigidoEm: string }>(
      "/users/me/personal-data",
      { method: "PATCH", token, body },
    );
  },

  userPersonalData(token: string, userId: string) {
    return apiFetch<EmployeePersonalDataExport>(
      `/users/${encodeURIComponent(userId)}/personal-data`,
      { token },
    );
  },

  /**
   * ELIMINACAO, que para um funcionario e ANONIMIZACAO — e o caminho diz isso.
   * `DELETE /users/:id` prometeria que a linha some, e ela nao some: a autoria
   * de todo movimento de dinheiro aponta para ela.
   */
  anonymizeUser(
    token: string,
    userId: string,
    body: { confirmation: string; reason: string },
  ) {
    return apiFetch<EmployeeAnonymizationReport>(
      `/users/${encodeURIComponent(userId)}/personal-data`,
      { method: "DELETE", token, body },
    );
  },

  /**
   * DIREITOS DO TITULAR ENTREGADOR — exercidos PELO restaurante.
   *
   * Nao ha rota `me` aqui, e a ausencia e medida: o entregador nao tem
   * credencial neste sistema. Por isso `reason` e obrigatorio tambem na
   * exportacao do lado da tela — e o unico lugar onde fica registrado COMO o
   * pedido chegou.
   */
  courierPersonalData(token: string, courierId: string) {
    return apiFetch<CourierPersonalDataExport>(
      `/couriers/${encodeURIComponent(courierId)}/personal-data`,
      { token },
    );
  },

  anonymizeCourier(
    token: string,
    courierId: string,
    body: { confirmation: string; reason: string },
  ) {
    return apiFetch<CourierAnonymizationReport>(
      `/couriers/${encodeURIComponent(courierId)}/personal-data`,
      { method: "DELETE", token, body },
    );
  },

  logout() {
    return apiFetch<{ success: boolean }>("/auth/logout", {
      method: "POST",
    }).finally(() => {
      clearCsrfToken();
    });
  },

  stopSupportSession() {
    return apiFetch<{ success: true; supportSessionStopped: true }>(
      "/auth/support/stop",
      { method: "POST" },
    );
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

  /** Retrato da fila inteira; ver `PlatformDeadLetterSummary`. */
  platformBackgroundDeadLetterSummary(token: string) {
    return apiFetch<PlatformDeadLetterSummary>(
      "/platform/background-jobs/dead-letter/summary",
      { token },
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

  /**
   * Reprocessamento de UM grupo. Mesmas travas do descarte ao lado: step-up,
   * confirmacao digitada (`REDRIVE:<id>`, publicada pelo preview) e motivo.
   */
  platformRedriveBackgroundDeadLetter(
    token: string,
    deadLetterId: string,
    body: { confirmation: string; reason: string },
  ) {
    return apiFetch<BackgroundDeadLetterRedriveResult>(
      `/platform/background-jobs/dead-letter/${encodeURIComponent(deadLetterId)}/redrive`,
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

  /**
   * Extrato de mensalidade do cliente. A rota existe desde sempre e nunca teve
   * tela: e o unico lugar do produto que responde "este cliente pagou?".
   */
  platformTenantBilling(token: string, tenantId: string) {
    return apiFetch<PlatformBillingInvoice[]>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/billing`,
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
      status: CommercialSubscriptionStatus;
      currentPeriodStart?: string;
      currentPeriodEnd?: string;
      graceEndsAt?: string | null;
      /**
       * A data e hora prometida ao restaurante no aviso de D+25. O servidor
       * RECUSA `SUSPENSION_SCHEDULED` sem ela — um aviso formal sem data e pior
       * do que aviso nenhum.
       */
      suspensionScheduledFor?: string | null;
    },
  ) {
    return apiFetch<{ id: string; status: string }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/subscription`,
      { method: "PATCH", token, body },
    );
  },

  /**
   * Reativacao — a unica operacao que DEVOLVE ACESSO. O PATCH de status grava
   * o rotulo e nao mexe no periodo vencido: e por isso que "reativar" pelo
   * editor de status dizia Ativo com o cliente ainda trancado.
   *
   * Passa por step-up (o apiFetch resolve o desafio e repete a chamada) e e
   * idempotente: com o portao ja aberto o servidor nao escreve nada e responde
   * `reactivated: false`.
   */
  platformReactivateTenantSubscription(
    token: string,
    tenantId: string,
    body: { currentPeriodEnd?: string; reason?: string } = {},
  ) {
    return apiFetch<CommercialSubscriptionReactivation>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/commercial/subscription/reactivate`,
      { method: "POST", token, body },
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

  /** Quadro dos grants de pedidos do iFood da conta (so leitura). */
  platformIfoodProductionGrants(token: string, tenantId: string) {
    return apiFetch<PlatformIfoodProductionOverview>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/integrations/ifood-production-grants`,
      { token },
    );
  },
  /**
   * Emite ou renova o grant (MFA recente). O servidor repete o diagnostico da
   * conexao no iFood antes: se a listagem de lojas falhar, nada e emitido.
   */
  platformIssueIfoodProductionGrant(
    token: string,
    tenantId: string,
    branchId: string,
    publicId: string,
    body: PlatformIssueIfoodProductionGrantBody,
  ) {
    return apiFetch<{
      renewed: boolean;
      id: string;
      executionRevision: number;
      expiresAt: string;
      modules: string[];
    }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/integrations/branches/${encodeURIComponent(branchId)}/connections/${encodeURIComponent(publicId)}/ifood-production-grants`,
      { method: "POST", token, body },
    );
  },
  /** Revoga o grant (MFA recente): o polling da loja para. */
  platformRevokeIfoodProductionGrant(
    token: string,
    tenantId: string,
    branchId: string,
    grantId: string,
    body: { reason: string },
  ) {
    return apiFetch<{ revoked: boolean }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/integrations/branches/${encodeURIComponent(branchId)}/ifood-production-grants/${encodeURIComponent(grantId)}/revoke`,
      { method: "POST", token, body },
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

  /**
   * DEFINIR A SENHA DE UM USUARIO DE QUALQUER CLIENTE, sem link.
   *
   * `confirmation` REPETE O E-MAIL DO ALVO e o servidor recusa se divergir.
   * Nao e cerimonia: o erro imperdoavel desta rota e trocar a senha da conta
   * errada, e digitar o e-mail e a unica confirmacao que exige olhar para QUEM
   * vai ser afetado — diferente de um "sim" generico, que so exige olhar para o
   * botao.
   *
   * A senha NAO volta na resposta. O que volta e o que a tela precisa dizer
   * depois: se a pessoa ja tinha credencial propria (ou seja, se isto foi
   * tomar a conta de alguem que ja estava dentro) e se o aviso ao titular saiu
   * de fato.
   */
  platformSetUserPassword(
    token: string,
    userId: string,
    body: {
      password: string;
      reason: string;
      confirmation: string;
      requireChange?: boolean;
    },
  ) {
    return apiFetch<PlatformPasswordChange>(
      `/platform/users/${encodeURIComponent(userId)}/password`,
      { method: "POST", token, body },
    );
  },

  platformUpdateEmail(token: string, userId: string, email: string) {
    return apiFetch<{ id: string; email: string }>(
      `/platform/users/${userId}/email`,
      { method: "PATCH", token, body: { email } },
    );
  },

  impersonate(
    token: string,
    body: {
      userId: string;
      reason: string;
      ticketId: string;
      consentGranted: true;
      consentReference: string;
    },
  ) {
    return apiFetch<{
      user: { id: string; name: string; email: string };
      supportSession: {
        id: string;
        actorUserId: string;
        subjectUserId: string;
        ticketId: string;
        expiresAt: string;
        scope: "READ_ONLY";
      };
    }>("/auth/impersonate", { method: "POST", token, body });
  },

  /**
   * `onboardingRunId` e obrigatorio no cliente de proposito: sem ele o servidor
   * sorteia uma chave por tentativa e o replay idempotente vira codigo morto —
   * um POST interrompido deixa conta orfa que o operador acredita nao existir.
   * Ver `provision-run-key.ts`.
   *
   * `activation` e nulo quando nao ha convite a emitir (replay de conta cujo
   * dono ja definiu a senha): recibo sem link e um desfecho legitimo, nao um
   * campo que sempre chega.
   */
  provisionTenant(
    token: string,
    body: {
      name: string;
      ownerName: string;
      ownerEmail: string;
      branchName?: string;
      onboardingRunId: string;
      /**
       * Senha do dono definida no ato. Ausente/vazia = o convite de sempre.
       * Ela NAO entra no fingerprint de idempotencia: um replay devolve o
       * tenant original e ignora a senha, para que reenviar o formulario nunca
       * troque a credencial de uma conta que ja existe.
       */
      ownerPassword?: string;
      /** Ausente = true no servidor. */
      ownerPasswordRequireChange?: boolean;
    },
  ) {
    return apiFetch<{
      id: string;
      name: string;
      slug: string;
      ownerEmail: string;
      /** Permite encadear criar-conta -> definir-senha sem um segundo GET. */
      ownerUserId?: string;
      onboardingRunId: string;
      replayed: boolean;
      activation: {
        expiresAt: string;
        actionUrl: string;
      } | null;
    }>("/platform/tenants", { method: "POST", token, body });
  },

  /** Journal do run: em que etapa um provisionamento sem resposta parou. */
  platformProvisionRun(token: string, onboardingRunId: string) {
    return apiFetch<{
      onboardingRunId: string;
      status: "COMPLETED" | "ROLLED_BACK" | string;
      tenantId: string;
      tenantName: string;
      tenantSlug: string;
      ownerEmail: string;
      completedAt: string | null;
    }>(`/platform/provision-runs/${encodeURIComponent(onboardingRunId)}`, {
      token,
    });
  },

  /**
   * DESFAZ um provisionamento que ninguem ativou (fail-closed, auditado,
   * step-up). Existia na API desde sempre e nunca teve botao: a conta orfa que
   * `platformProvisionRun` acabou de revelar so podia ser removida por alguem
   * com acesso ao banco.
   *
   * `reason` vai no corpo e o servidor recusa acima de 500 caracteres. Ele e
   * o que separa "limpei um teste" de "apaguei a conta de um cliente": o
   * journal do run guarda a frase junto com `rollback.requested`.
   */
  platformRollbackProvisionRun(
    token: string,
    onboardingRunId: string,
    reason: string,
  ) {
    return apiFetch<PlatformProvisionRollback>(
      `/platform/provision-runs/${encodeURIComponent(onboardingRunId)}/rollback`,
      { method: "POST", token, body: { reason } },
    );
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

  /**
   * Reordena a vitrine de UMA secao, com a lista inteira numa requisicao.
   *
   * Tres regras do servidor que a tela precisa respeitar, e nenhuma delas e
   * detalhe de implementacao:
   *
   * 1. `productIds` tem de conter TODOS os produtos daquela secao, inclusive os
   *    INATIVOS. O servidor devolve 409 quando o conjunto nao bate — porque
   *    aplicar so metade deixaria o resto com a posicao antiga, empatando com as
   *    novas, e a ordem final seria decidida pelo desempate alfabetico em
   *    pedacos aleatorios da lista.
   * 2. A POSICAO no array vira o `sortOrder`. Nao se envia numero: um numero
   *    vindo da tela seria uma segunda fonte de verdade sobre a mesma coisa.
   * 3. `categoryId: null` e a secao dos produtos sem categoria — ela existe no
   *    cardapio publico e tambem precisa de ordem.
   *
   * Devolve a secao relida do banco, ja na ordem nova.
   */
  reorderProducts(
    token: string,
    body: { categoryId: string | null; productIds: string[] },
  ) {
    return apiFetch<Product[]>("/products/reorder", {
      method: "PUT",
      token,
      body,
    });
  },

  modifierGroups(
    token: string,
    query?: {
      search?: string;
      isActive?: boolean;
    },
    options?: { signal?: AbortSignal },
  ) {
    return apiFetch<ModifierGroup[]>("/modifier-groups", {
      token,
      query,
      signal: options?.signal,
    });
  },

  modifierGroup(token: string, id: string) {
    return apiFetch<ModifierGroup>(`/modifier-groups/${id}`, { token });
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

  /**
   * "Esgotar em todo lugar" (Loja publica 2.0): toda opcao com este NOME nos
   * grupos do mesmo cardapio da filial. `groupId` e o grupo de onde o gesto
   * partiu (decide o cardapio quando ha marca separada).
   */
  setOptionAvailabilityByName(
    token: string,
    body: { name: string; isActive: boolean; groupId: string },
    options?: { signal?: AbortSignal },
  ) {
    return apiFetch<{
      name: string;
      isActive: boolean;
      matched: number;
      changed: number;
      groups: number;
    }>("/modifier-groups/options/availability-by-name", {
      method: "POST",
      token,
      body,
      signal: options?.signal,
    });
  },

  syncModifierAvailability(
    token: string,
    groupId: string,
    modifierId: string,
    options?: { signal?: AbortSignal },
  ) {
    return apiFetch<{
      optionId: string;
      isActive: boolean;
      enqueued: number;
      skipped: number;
    }>(
      `/modifier-groups/${encodeURIComponent(groupId)}/modifiers/${encodeURIComponent(modifierId)}/sync-availability`,
      { method: "POST", token, body: {}, signal: options?.signal },
    );
  },

  productModifierGroups(
    token: string,
    productId: string,
    options?: { signal?: AbortSignal },
  ) {
    return apiFetch<ProductModifierGroup[]>(
      `/products/${productId}/modifier-groups`,
      { token, signal: options?.signal },
    );
  },

  updateProductModifierGroups(
    token: string,
    productId: string,
    groups: Array<{
      modifierGroupId: string;
      sortOrder: number;
    }>,
    options?: { signal?: AbortSignal },
  ) {
    return apiFetch<ProductModifierGroup[]>(
      `/products/${productId}/modifier-groups`,
      {
        method: "PUT",
        token,
        body: { groups },
        signal: options?.signal,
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

  /*
   * Removidos em 17/08/2026 junto com `removeOrderItem`: os tres chamavam
   * rotas que o servidor NUNCA declarou (`GET /tables/:id/status-history`,
   * `PATCH /floor-maps/:id/activate`, `PATCH /floor-objects/:id`) e nenhum
   * componente os usava. Codigo morto que so falharia no dia em que alguem
   * confiasse nele. O contrato `api-routes-exist` agora impede a recaida.
   */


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

  floorMapStudio(token: string, id: string, signal?: AbortSignal) {
    return apiFetch<StudioPersistenceResponse>(`/floor-maps/${id}/studio`, {
      token,
      signal,
    });
  },

  saveFloorMapStudio(
    token: string,
    id: string,
    body: SaveStudioLayoutInput,
    signal?: AbortSignal,
  ) {
    return apiFetch<StudioPersistenceResponse>(`/floor-maps/${id}/studio`, {
      method: "PUT",
      token,
      body,
      signal,
    });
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
    }).then((session) => {
      announceBillClosed(session.bill?.id);
      return session;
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

  ordersCursor(token: string, query: OrdersQuery = {}) {
    return apiFetch<CursorCompatiblePayload<Order>>("/orders", {
      token,
      query: { ...query, pagination: "cursor" },
    }).then((payload) => normalizeCursorPage(payload));
  },

  orderAutoPrintCandidates(
    token: string,
    query: {
      since: string;
      limit?: number;
      cursor?: string;
      scope?: "central";
    },
  ) {
    return apiFetch<CursorPage<AutoPrintCandidate>>(
      "/orders/auto-print-candidates",
      { token, query },
    );
  },

  orderAutoPrintReceipts(
    token: string,
    query: { since: string; limit?: number; cursor?: string; scope: "central" },
  ) {
    return apiFetch<CursorPage<ProductionReceiptCandidate>>(
      "/orders/auto-print-receipts",
      { token, query },
    );
  },

  /**
   * Batimento do VIGIA do feed de impressao: enquanto esta aba consome as
   * comandas candidatas, ela declara que existe navegador imprimindo. O
   * servidor so consegue perceber que a impressao parou pela AUSENCIA deste
   * sinal — a aba que caiu nao avisa que caiu.
   */
  printFeedHeartbeat(
    token: string,
    body: { deviceId: string; watchingSinceMs?: number },
  ) {
    return apiFetch<PrintFeedWatchStatus>("/edge-print/watch/heartbeat", {
      method: "POST",
      token,
      body,
    });
  },

  printFeedWatchStatus(token: string) {
    return apiFetch<PrintFeedWatchStatus>("/edge-print/watch/status", {
      token,
    });
  },

  ordersSummary(token: string, query?: OrdersSummaryQuery) {
    return apiFetch<OrdersSummary>("/orders/summary", { token, query });
  },

  order(token: string, id: string) {
    return apiFetch<Order>(`/orders/${id}`, { token });
  },

  /** Cruza cardapio, ficha tecnica, estoque e publicacao em canal. */
  menuStockDiagnosis(token: string) {
    return apiFetch<MenuStockDiagnosis>(
      "/channel-orders/menu-stock-diagnosis",
      { token },
    );
  },


  channelOrdersAwaitingCursor(
    token: string,
    query: Omit<CursorQuery, "pagination"> & {
      sort?: "oldest" | "recent";
    } = {},
  ) {
    return apiFetch<AwaitingChannelOrdersPage>("/channel-orders/awaiting", {
      token,
      query: { ...query, pagination: "cursor" },
    });
  },

  /**
   * Aceita um pedido vindo de canal externo.
   *
   * Confirma no parceiro, promove o pedido e abre as comandas — os tres num
   * passo so, porque separa-los deixaria o pedido aceito aqui e nao la.
   */
  acceptChannelOrder(token: string, id: string) {
    return apiFetch<Order>(`/channel-orders/${id}/accept`, {
      method: "POST",
      token,
    });
  },

  /**
   * Recusa um pedido de canal. Para conexao que suporta cancelamento no
   * parceiro (iFood), `cancellationCode` e OBRIGATORIO — o backend responde
   * 400 sem ele, porque recusar la exige um codigo da lista dinamica.
   */
  rejectChannelOrder(
    token: string,
    id: string,
    body: { reason: string; cancellationCode?: string },
  ) {
    return apiFetch<Order>(`/channel-orders/${id}/reject`, {
      method: "POST",
      token,
      body,
    });
  },

  /**
   * Cancela um pedido do iFood JA ACEITO pedindo o cancelamento ao parceiro
   * (o passo "confirmar -> cancelar" da homologacao). Mesmo corpo da recusa:
   * `cancellationCode` da lista dinamica e obrigatorio, e o backend cancela
   * pedido, comandas e corrida localmente enquanto enfileira o pedido ao
   * iFood — o desfecho la chega depois, como evento. Nunca `cancelOrder`
   * para pedido do iFood: aquele cancela so aqui e o backend responde 409.
   */
  cancelChannelOrder(
    token: string,
    id: string,
    body: { reason: string; cancellationCode?: string },
  ) {
    return apiFetch<Order>(`/channel-orders/${id}/cancel`, {
      method: "POST",
      token,
      body,
    });
  },

  /**
   * REABRE o pedido do iFood cujo cancelamento o parceiro recusou (ou nao
   * confirmou): o pedido esta cancelado aqui e vivo la. O backend devolve
   * pedido, itens, comandas e corrida ao estado guardado no pedido de
   * cancelamento. So e oferecido quando `logistics.cancellation.canReopen`.
   */
  reopenChannelOrder(token: string, id: string) {
    return apiFetch<Order>(`/channel-orders/${id}/reopen`, {
      method: "POST",
      token,
    });
  },

  /**
   * Motivos de cancelamento aceitos AGORA para este pedido — direto do iFood,
   * sem cache maior que 60s no backend. A lista muda por pedido e por hora do
   * dia; exibir qualquer motivo que nao veio daqui reprova a homologacao.
   */
  fetchChannelCancellationReasons(token: string, orderId: string) {
    return apiFetch<ChannelCancellationReason[]>(
      `/channel-orders/${orderId}/cancellation-reasons`,
      { token },
    );
  },

  /** Disputas ABERTAS do branch (Plataforma de Negociacao), com prazo. */
  channelDisputes(token: string) {
    return apiFetch<ChannelDisputeSummary[]>("/channel-orders/disputes", {
      token,
    });
  },

  /**
   * Responde uma disputa antes do `expiresAt`. Disputa expirada devolve 409 —
   * a partir dai quem decide e o iFood, e a tela mostra isso como estado.
   */
  respondChannelDispute(
    token: string,
    disputeId: string,
    body: ChannelDisputeResponse,
  ) {
    return apiFetch<{ disputeId: string; status: string }>(
      `/channel-orders/disputes/${disputeId}/respond`,
      { method: "POST", token, body },
    );
  },

  /**
   * Avisa o parceiro que o pedido esta pronto (readyToPickup). OBRIGATORIO em
   * TAKEOUT (notifica o cliente); em DELIVERY com entregador do iFood serve
   * de aviso de coleta. O resultado real chega como evento no polling.
   */
  notifyChannelOrderReady(token: string, orderId: string) {
    // O backend responde { enqueued: true } — o tipo aqui espelha o fio real,
    // senao um consumidor checando `res.enqueued` via tipo errado leria
    // undefined e reenviaria o aviso (cliente notificado duas vezes).
    return apiFetch<{ enqueued: boolean }>(`/channel-orders/${orderId}/ready`, {
      method: "POST",
      token,
    });
  },

  /**
   * "Saiu para entrega" com frota PROPRIA (dispatch do modulo Order no
   * parceiro). 202: o comando e assincrono (diario -> parceiro). Quem usa a
   * Central de Rotas nao precisa disto — a varredura enfileira o MESMO
   * comando com a mesma chave quando a entrega vai a DISPATCHED; chamar os
   * dois nao duplica. Exige `delivery.dispatch`.
   */
  dispatchChannelOrder(token: string, orderId: string) {
    return apiFetch<{ enqueued: boolean }>(
      `/channel-orders/${orderId}/dispatch`,
      { method: "POST", token },
    );
  },

  /**
   * Resposta da loja ao cancelamento pedido pelo CLIENTE
   * (CONSUMER_CANCELLATION_REQUESTED): aceitar ou negar ANTES do prazo. 202:
   * o desfecho chega como evento do parceiro (e o CAN, no aceite). Exige
   * `order.item.cancel` — aceitar cancela o pedido.
   */
  decideConsumerCancellation(
    token: string,
    orderId: string,
    decision: "accept" | "deny",
  ) {
    // Dois caminhos LITERAIS (e nao `/${decision}`): o contrato que cruza o
    // cliente com os controllers so enxerga rota escrita por extenso.
    return decision === "accept"
      ? apiFetch<{ enqueued: boolean; decision: "ACCEPT" | "DENY" }>(
          `/channel-orders/${orderId}/consumer-cancellation/accept`,
          { method: "POST", token },
        )
      : apiFetch<{ enqueued: boolean; decision: "ACCEPT" | "DENY" }>(
          `/channel-orders/${orderId}/consumer-cancellation/deny`,
          { method: "POST", token },
        );
  },

  /** Codigo de coleta, localizador, entregador e timeline DELIVERY do pedido. */
  fetchChannelOrderLogistics(token: string, orderId: string) {
    return apiFetch<ChannelOrderLogistics>(
      `/channel-orders/${orderId}/logistics`,
      { token },
    );
  },

  /**
   * Confere o codigo que o entregador informou na coleta. O backend compara
   * LOCAL sempre e so consulta o parceiro quando o pedido pediu validacao por
   * CODE — a resposta diz qual das duas fontes respondeu.
   */
  validatePickupCode(token: string, orderId: string, code: string) {
    return apiFetch<PickupCodeValidation>(
      `/channel-orders/${orderId}/validate-pickup-code`,
      { method: "POST", token, body: { code } },
    );
  },

  /**
   * Confirma a ENTREGA com o codigo do cliente (entrega propria). Apos o
   * sucesso o iFood conclui o pedido sozinho — por isso nao ha "desfazer".
   */
  verifyDeliveryCode(token: string, orderId: string, code: string) {
    return apiFetch<DeliveryCodeVerification>(
      `/channel-orders/${orderId}/verify-delivery-code`,
      { method: "POST", token, body: { code } },
    );
  },

  /** Posicao do entregador do iFood — indisponivel e resposta, nao erro. */
  fetchChannelOrderTracking(token: string, orderId: string) {
    return apiFetch<TrackingInfo>(`/channel-orders/${orderId}/tracking`, {
      token,
    });
  },

  /* ---------------------------------------------------------------- *
   * ONDA 3 — Avaliacoes                                              *
   * ---------------------------------------------------------------- */

  /**
   * Avaliacoes espelhadas da loja no parceiro, paginadas.
   *
   * `answered` filtra respondidas/nao respondidas — o filtro que o dono usa
   * todo dia. `summary` pode vir null: o parceiro nem sempre expoe o sumario,
   * e inventar media a partir da pagina atual daria um numero que muda quando
   * o operador vira a pagina.
   */
  channelReviews(token: string, query?: ChannelReviewsQuery) {
    return apiFetch<ChannelReviewsPage>("/channel-reviews", { token, query });
  },

  /**
   * Responde uma avaliacao em nome da loja. Resposta ja enviada devolve 409 —
   * o parceiro nao aceita reescrever, e a tela trata isso como estado.
   */
  answerChannelReview(token: string, id: string, text: string) {
    return apiFetch<ChannelReviewAnswerResult>(
      `/channel-reviews/${id}/answer`,
      { method: "POST", token, body: { text } },
    );
  },

  /**
   * A avaliacao lida AO VIVO no parceiro. Quando o iFood ja mostra resposta
   * e o espelho nao, o backend marca a avaliacao como respondida.
   */
  channelReviewPartner(token: string, id: string) {
    return apiFetch<ChannelReviewPartnerView>(
      `/channel-reviews/${id}/partner`,
      { token },
    );
  },

  /** Lista de avaliacoes lida AGORA no iFood, com os filtros do parceiro. */
  channelReviewsLive(token: string, query?: ChannelReviewLiveQuery) {
    return apiFetch<ChannelReviewLivePage>("/channel-reviews/live", {
      token,
      query,
    });
  },

  /** Uma avaliacao lida AGORA no iFood pelo id dele. */
  channelReviewLiveDetail(
    token: string,
    externalId: string,
    connectionId?: string,
    connectionPublicId?: string,
  ) {
    return apiFetch<ChannelReviewLiveDetail>(
      `/channel-reviews/live/${encodeURIComponent(externalId)}`,
      {
        token,
        query: {
          ...(connectionId ? { connectionId } : {}),
          ...(connectionPublicId ? { connectionPublicId } : {}),
        },
      },
    );
  },
  answerChannelReviewLive(
    token: string,
    externalId: string,
    text: string,
    connectionId: string,
  ) {
    return apiFetch<ChannelReviewLiveAnswerResult>(
      `/channel-reviews/live/${encodeURIComponent(externalId)}/answer`,
      { method: "POST", token, query: { connectionId }, body: { text } },
    );
  },

  /* ---------------------------------------------------------------- *
   * ONDA 3 — Sob Demanda (entregador do iFood no nosso pedido)        *
   * ---------------------------------------------------------------- */

  /**
   * Cota o entregador do iFood para uma entrega NOSSA (link publico/balcao).
   * O backend usa lat/lng da propria DeliveryOrder — a tela nunca manda
   * coordenada, para nao existir caminho de cotar endereco diferente do que
   * vai ser entregue.
   */
  requestChannelShippingQuote(token: string, deliveryOrderId: string) {
    return apiFetch<ChannelShippingQuote>("/channel-shipping/quotes", {
      method: "POST",
      token,
      body: { deliveryOrderId },
    });
  },

  /**
   * Solicita o entregador com a cotacao aceita. O parceiro responde 202
   * ASSINCRONO: o retorno REQUESTED significa "procurando", e so o evento
   * REQUEST_DRIVER_SUCCESS promove para ASSIGNED.
   */
  requestChannelDriver(
    token: string,
    body: {
      deliveryOrderId: string;
      quoteId: string;
    },
  ) {
    return apiFetch<ChannelDriverRequestResult>("/channel-shipping/requests", {
      method: "POST",
      token,
      body,
    });
  },

  /** Cancela SO o entregador — o pedido do cliente continua de pe. */
  cancelChannelDriverRequest(token: string, id: string) {
    return apiFetch<{ ok: boolean; status?: ChannelDriverRequestStatus }>(
      `/channel-shipping/requests/${id}`,
      { method: "DELETE", token },
    );
  },

  /**
   * Estado atual do pedido de entregador desta entrega. `null` = nunca foi
   * pedido entregador do iFood para ela (estado normal, nao erro).
   */
  channelDriverRequest(token: string, deliveryOrderId: string) {
    return apiFetch<ChannelDriverRequest | null>(
      `/channel-shipping/requests/${deliveryOrderId}`,
      { token },
    );
  },

  /**
   * O que falta para REGISTRAR o pedido no iFood.
   *
   * Uma entrega que nasceu aqui (link publico, balcao, telefone) nao existe do
   * lado do iFood: antes de pedir entregador e preciso criar o pedido la, e o
   * parceiro cobra endereco ESTRUTURADO que a entrega nao guarda. Esta leitura
   * e separada do confirmar de proposito — descobrir que falta o CEP depois de
   * cotar queima a cotacao, que vale minutos.
   */
  channelExternalOrder(token: string, deliveryOrderId: string) {
    return apiFetch<ChannelExternalOrderRequirement>(
      `/channel-shipping/external-order/${deliveryOrderId}`,
      { token },
    );
  },

  /**
   * Grava o endereco estruturado que o dono completou na tela.
   *
   * Salvar PARCIAL e o caso normal: o servidor recalcula o que ainda falta e
   * devolve a lista atualizada, entao a tela nunca precisa adivinhar se o que
   * foi digitado ja basta.
   */
  saveChannelExternalOrder(
    token: string,
    deliveryOrderId: string,
    body: Partial<ChannelExternalOrderDraft>,
  ) {
    return apiFetch<ChannelExternalOrderRequirement>(
      `/channel-shipping/external-order/${deliveryOrderId}`,
      { method: "PUT", token, body },
    );
  },

  /* ---------------------------------------------------------------- *
   * ONDA 3 — Prontidao para producao                                 *
   * ---------------------------------------------------------------- */

  /**
   * Checklist do dia da virada: cada item com status computado de dado real,
   * quem resolve (SYSTEM/MERCHANT) e o passo exato. `UNKNOWN` e um estado
   * legitimo — significa que daqui nao da para provar, e nunca conta como
   * pronto no placar.
   */
  integrationReadiness(token: string, connection?: string) {
    return apiFetch<IntegrationReadiness>("/integrations/readiness", {
      token,
      ...(connection ? { query: { connection } } : {}),
    });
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
      brandId?: string;
      customerName?: string;
      customerPhone?: string;
      fulfillmentNote?: string;
      /** Como o cliente vai pagar; o troco e o servidor quem calcula. */
      payment?: PanelPaymentChoice;
      items: Array<{
        productId: string;
        quantity: number;
        /**
         * Complementos escolhidos NESTA linha. So ids e quantidades: o preco
         * sai das linhas do banco (`resolveModifiers`), nunca daqui.
         *
         * Sem eles, todo produto com grupo obrigatorio devolvia 400 ("Ponto da
         * carne: escolha 1 opcao.") em Vender e em Novo Pedido — a venda de
         * balcao nao tinha caminho feliz para o hamburguer da casa.
         */
        modifiers?: Array<{ modifierId: string; quantity: number }>;
      }>;
    },
    /*
     * A CHAVE VEM DE FORA, E ISSO E O CONSERTO.
     *
     * Sem ela, `apiFetch` carimba `crypto.randomUUID()` para todo metodo
     * inseguro — uma chave NOVA por tentativa. O servidor exige idempotencia
     * nesta rota (`@RequireIdempotency`, escopo `order.direct.create`) e
     * deduplica por (escopo, chave) mais a impressao digital do corpo; com
     * chave nova nao ha o que deduplicar, e uma resposta perdida seguida de
     * retentativa vira SEGUNDA venda de balcao e SEGUNDA conta.
     *
     * Obrigatoria: o Vender passa a chave do rascunho da venda; o "Novo
     * pedido" tem o cliente proprio (`features/novo-pedido/api`), sempre com
     * a chave do rascunho. Venda de balcao sem chave nao existe mais.
     */
    options: { idempotencyKey: string },
  ) {
    return apiFetch<{ order: Order }>("/orders/direct", {
      method: "POST",
      token,
      body,
      idempotencyKey: options.idempotencyKey,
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

  /*
   * `removeOrderItem` saiu daqui em 17/08/2026.
   *
   * Ele fazia `DELETE /orders/:id/items/:itemId`, uma rota que NUNCA existiu:
   * `orders.controller` so expoe `PATCH :id/items/:itemId` e
   * `PATCH :id/items/:itemId/cancel`. Tirar um item do rascunho respondia
   * "Cannot DELETE ..." e o item ficava na comanda.
   *
   * Ninguem via porque este cliente declara o metodo como STRING e o servidor
   * declara as rotas por DECORATOR — os dois lados nao se conferem em tempo de
   * build. Quem remove item de rascunho usa `cancelOrderItem`, que existe.
   */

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
  /**
   * A DICA DE SAIDA DO KDS (26/09/2026): lida no MESMO ciclo dos tickets.
   * Falha aqui nao e erro da cozinha — o selo simplesmente nao aparece.
   */
  kitchenDepartureHints(token: string, options: { signal?: AbortSignal } = {}) {
    return apiFetch<KitchenDepartureHintsDto>("/kitchen/departure-hints", {
      token,
      signal: options.signal,
    });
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

  deliveryOverview(token: string, options: { signal?: AbortSignal } = {}) {
    return apiFetch<DeliveryOverview>("/delivery/overview", {
      token,
      signal: options.signal,
    });
  },
  /**
   * `geometry: "ref"` (V2-P23): as pernas gravadas vem por referencia, e quem
   * pede hidrata (`components/delivery/snapshot-geometry.ts`). Sem ele, a
   * resposta inteira, como sempre.
   */
  deliveryMapSnapshot(
    token: string,
    options: {
      includeReturned?: boolean;
      geometry?: "ref";
      signal?: AbortSignal;
    } = {},
  ) {
    return apiFetch<DeliveryOverview>("/delivery/map-snapshot", {
      token,
      query: {
        includeReturned: options.includeReturned ?? false,
        geometry: options.geometry,
      },
      signal: options.signal,
    });
  },
  deliveryMapGeometry(token: string, refs: string[], signal?: AbortSignal) {
    return apiFetch<Record<string, [number, number][]>>(
      "/delivery/map-geometry",
      { token, query: { refs: refs.join() }, signal },
    );
  },
  deliverySummary(token: string, options: { signal?: AbortSignal } = {}) {
    return apiFetch<{ stats: DeliveryOverview["stats"]; lateCount: number }>(
      "/delivery/summary",
      { token, signal: options.signal },
    );
  },
  deliveryCouriers(token: string) {
    return apiFetch<DeliveryCourier[]>("/delivery/couriers", { token });
  },
  /**
   * Alcance REAL da filial dirigindo 10/20/30 min, com transito.
   *
   * Passa a viver aqui — e nao num `fetch` proprio — porque o `fetch` cru nao
   * renova o token apos 401: a camada sumia da tela no meio do turno e o
   * operador voltava a decidir pedido de borda por circulo de raio fixo, que
   * ignora rio, ponte e mao unica.
   */
  deliveryReachability(token: string, options: { signal?: AbortSignal } = {}) {
    return apiFetch<DeliveryReachabilityResponse>("/delivery/isochrone", {
      token,
      signal: options.signal,
    });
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
  /**
   * TROCAR de entregador e uma decisao propria, nunca um segundo `assign`.
   *
   * `/assign` recusa com 409 `DELIVERY_REASSIGN_REQUIRED` quando a entrega ja
   * tem OUTRO entregador, e a mensagem do servidor diz o que fazer: "Use a
   * troca explicita, com motivo e a versao atual." Esta e a troca explicita.
   *
   * `If-Match` carrega a versao que a tela viu. Sem ela dois tablets trocariam
   * o entregador da mesma entrega ao mesmo tempo, cada um achando que ganhou —
   * e o motoboy que aparecesse primeiro levaria um pedido que ja era de outro.
   * O servidor responde 412 `DELIVERY_VERSION_MISMATCH` quando a linha mudou.
   */
  deliveryReassign(
    token: string,
    id: string,
    body: { courierId: string; reason: string },
    version: number,
  ) {
    return apiFetch<DeliveryRoutePlan>(`/delivery/${id}/reassign`, {
      token,
      method: "POST",
      body,
      headers: { "If-Match": String(version) },
    });
  },
  /**
   * Tirar o entregador e devolver a entrega para a fila de pendentes. Herda
   * `delivery.assign` no servidor pela razao escrita la: e a mesma autoridade,
   * e um cargo que pode tirar e nao pode devolver seria pior que nenhum.
   */
  deliveryUnassign(token: string, id: string) {
    return apiFetch<DeliveryRoutePlan>(`/delivery/${id}/unassign`, {
      token,
      method: "POST",
      body: {},
    });
  },
  /**
   * DESISTIR DA ENTREGA — a unica saida de uma entrega que ninguem vai levar.
   *
   * A rota existe no servidor desde antes e NENHUMA tela a chamava: uma
   * entrega em PENDING so andava para a frente (atribuir, chamar o parceiro).
   * Sem entregador, com o cliente desistindo ou com endereco errado, ela ficava
   * na fila do operador para sempre.
   *
   * A permissao e PROPRIA (`delivery.cancel`) e nao herda de `delivery.deliver`
   * — o controlador explica: "baixar e receber dinheiro por uma venda que
   * aconteceu; cancelar e decidir perder a venda".
   *
   * O motivo e obrigatorio (3 a 200 no servidor) porque e ele que responde
   * "por que este pedido nao foi" no fim do turno, e e ele que viaja para o
   * estorno quando a conta ja tinha dinheiro.
   *
   * O servidor recusa, com codigo, tres casos que a tela precisa saber dizer:
   * entrega ja baixada (`DELIVERY_ALREADY_SETTLED` — devolver dinheiro e
   * estorno no caixa, nao cancelamento aqui), entregador de parceiro em campo
   * (`DELIVERY_PARTNER_DRIVER_LIVE`) e a conta ter mudado no meio
   * (`DELIVERY_BILL_CHANGED`).
   */
  deliveryCancel(token: string, id: string, body: { reason: string }) {
    return apiFetch<DeliveryRoutePlan>(`/delivery/${id}/cancel`, {
      token,
      method: "POST",
      body,
    });
  },
  /**
   * LIBERAR A ENTREGA SEM O CODIGO DA PORTA — a saida da entrega presa na rua.
   *
   * Mesmo molde de `deliveryCancel` logo acima (POST com motivo, erro cru para
   * quem chamou, invalidacao na tela), com uma diferenca deliberada e UMA so.
   *
   * A PERMISSAO E OUTRA. O controlador escreve a razao: "cancelar MATA a
   * entrega e perde a venda; liberar deixa ela SEGUIR sem a prova de que o
   * motoboy chegou". Quem pode uma nao necessariamente pode a outra, entao a
   * tela cobra `delivery.code.waive` e nunca `delivery.cancel`.
   *
   * A CHAVE DE IDEMPOTENCIA E SORTEADA POR ENVIO, igual ao cancelamento logo
   * acima: `apiFetch` sorteia uma chave nova em todo metodo inseguro e esta
   * rota nao pede excecao.
   *
   * ELA JA FOI ESTAVEL (`delivery-code-waive:${id}:${version}`, ate 19/09/2026)
   * para que a retentativa de um timeout voltasse com a primeira resposta em
   * vez de um 409. So que o kernel de idempotencia fecha a impressao digital
   * sobre o CORPO (`idempotency.service.ts`) e devolve `CONFLICT_FINGERPRINT`
   * quando a mesma chave volta com corpo diferente — e o corpo daqui e um
   * MOTIVO ESCRITO A MAO. O operador libera com "Cliente sem bateria", a
   * resposta se perde num timeout de gateway (o servidor ja gravou), ele reabre
   * a tela — a `version` nao mudou, porque nada voltou para mudar — escreve
   * "sem bateria" e toca de novo: mesma chave, corpo diferente, conflito de
   * impressao digital. A entrega segue travada na rua e a tela mostra um erro
   * que nao explica nada a ninguem.
   *
   * Com a chave sorteada, esse segundo toque chega ao CAS do servidor e volta
   * como 409 `DELIVERY_CODE_NOT_PENDING` — um erro NOMEADO, que a tela sabe
   * traduzir para "esta entrega ja foi liberada". Um conflito mudo virou uma
   * frase verdadeira; e o preco, repetir uma liberacao que ja deu certo, e o
   * mesmo preco que o cancelamento paga ha muito tempo.
   *
   * O CODIGO NAO ENTRA NESTE CORPO, so o motivo: conferir e o caminho do
   * motoboy, pelo portal dele. Aqui se declara que a conferencia NAO vai
   * acontecer, e quem declara assina — por isso o motivo e obrigatorio, de 3 a
   * 200 caracteres, o mesmo piso do cancelamento.
   */
  deliveryCodeWaive(token: string, id: string, reason: string) {
    return apiFetch<{
      ok: true;
      deliveryId: string;
      waivedAt: string;
      reason: string;
    }>(`/delivery/${id}/code/waive`, {
      token,
      method: "POST",
      body: { reason },
    });
  },
  deliveryRouteOptions(
    token: string,
    id: string,
    options: { signal?: AbortSignal } = {},
  ) {
    return apiFetch<DeliveryRouteOptions>(`/delivery/${id}/route-options`, {
      token,
      method: "POST",
      signal: options.signal,
    });
  },
  /**
   * DESPACHAR E MANDAR UMA CORRIDA PARA A RUA, nao uma entrega.
   *
   * O clique continua sendo numa entrega, mas quem sai e a MOTO: o servidor
   * encadeia as paradas daquele entregador (loja -> p1 -> p2), mede cada
   * PERNA e devolve o que de fato foi para a rua.
   *
   * `skipped` e a parte honesta da resposta: parada que o roteirizador nao
   * soube ligar a corrida NAO vira uma perna inventada — ela volta aqui, com
   * o id, para que ninguem confunda "ficou de fora" com "saiu junto".
   *
   * `courierPresent` E A PRESENCA DECLARADA (Entregas V3, 5.6, V2-C07). O
   * servidor recusa com 409 `DELIVERY_COURIER_PRESENCE_REQUIRED` a saida de
   * quem ainda esta VOLTANDO da corrida anterior; com `true`, ele grava na
   * corrida anterior so que a pessoa esta na loja — nenhum dinheiro, o acerto
   * continua no Recolher. Ausente, o corpo e o de sempre (`{ routeIndex }`).
   *
   * `expectedStopIds` E A COMPOSICAO QUE O PLANEJADOR MOSTROU (Entregas V3
   * 5.6, V2-U05): se ela mudou ate o clique, 409
   * `DELIVERY_DISPATCH_COMPOSITION_CHANGED` sem escrita nenhuma.
   *
   * A CHAVE CONTINUA SORTEADA POR ENVIO (`apiFetch`). O kernel fecha a
   * impressao digital sobre o CORPO: repetir a chave do envio recusado com
   * `courierPresent` seria `CONFLICT_FINGERPRINT`. Por isso a confirmacao e um
   * GESTO NOVO, com chave nova, e nunca uma retentativa automatica.
   */
  deliveryDispatch(
    token: string,
    id: string,
    routeIndex = 0,
    options: { courierPresent?: boolean; expectedStopIds?: string[] } = {},
  ) {
    return apiFetch<DeliveryDispatchResult>(`/delivery/${id}/dispatch`, {
      token,
      method: "POST",
      body: {
        routeIndex,
        courierPresent: options.courierPresent,
        expectedStopIds: options.expectedStopIds,
      },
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
  /**
   * A CORRIDA, LIDA SOZINHA (26/09/2026). Serve a doca depois de um resultado
   * INCERTO do recolhimento (timeout, rede caiu com o POST no ar): antes de
   * qualquer novo gesto a tela releia o `run` e decida pelo que o servidor
   * gravou, nunca pelo que ela achou que mandou.
   */
  deliveryRun(
    token: string,
    runId: string,
    options: { signal?: AbortSignal } = {},
  ) {
    return apiFetch<DeliveryRunDto>(
      `/delivery/runs/${encodeURIComponent(runId)}`,
      { token, signal: options.signal },
    );
  },
  /**
   * RECOLHER A CORRIDA EM UM COMANDO (26/09/2026): o entregador voltou, o
   * dinheiro e os materiais entram, as paradas acertam de uma vez.
   *
   * DUAS TRAVAS VIAJAM NO CABECALHO, e as duas sao de quem chama:
   *
   *  - `If-Match: "<version>"` (com aspas; `"0"` na corrida legada) e a
   *    versao da corrida que a tela MOSTROU. Dois tablets recolhendo a mesma
   *    moto: o segundo recebe 409 `DELIVERY_RUN_VERSION_CONFLICT` com o
   *    `current` dentro, e a tela redesenha o cartao com ele.
   *  - `Idempotency-Key` e a chave DO GESTO (`run-collect.ts`,
   *    `createRunCollectAttempts`): o duplo clique e a retentativa depois de
   *    um timeout carregam a MESMA chave e o servidor grava UM recolhimento.
   *    `apiFetch` sortearia uma chave nova por chamada, e cada retentativa
   *    viraria um segundo recibo sobre dinheiro ja contado.
   *
   * `summaryVersion` no corpo e a terceira trava: o resumo que o operador
   * viu. Mudou o resumo (outra parada foi baixada, o motoboy declarou outra
   * forma), o servidor recusa com 409 `DELIVERY_RUN_SUMMARY_CHANGED` e
   * devolve o `current` para a tela mostrar o valor novo e pedir OUTRO gesto.
   *
   * Caixa fechado NAO e erro: 200 com `settlement: "PENDING"` e
   * `settlementPendingReason: "CASH_REGISTER_CLOSED"` — o retorno fica
   * registrado, o acerto espera o caixa abrir. A tela nunca marca isso como
   * recolhido.
   */
  deliveryRunCollect(
    token: string,
    runId: string,
    body: DeliveryRunCollectBody,
    options: { version: number; idempotencyKey: string; signal?: AbortSignal },
  ) {
    return apiFetch<DeliveryRunCollectResult>(
      `/delivery/runs/${encodeURIComponent(runId)}/collect`,
      {
        token,
        method: "POST",
        body,
        idempotencyKey: options.idempotencyKey,
        headers: { "If-Match": `"${options.version}"` },
        signal: options.signal,
      },
    );
  },
  /**
   * A SUGESTAO DE SAIDA DA SINAPSE (26/09/2026), no ritmo do instantaneo do
   * mapa. Em OBSERVE a resposta vem sem `suggestion` e a doca nao desenha
   * cartao nenhum; em ASSIST a sugestao chega com o `decisionId` que a acao
   * do operador referencia.
   */
  sinapseDepartures(token: string, options: { signal?: AbortSignal } = {}) {
    return apiFetch<SinapseDeparturesDto>("/delivery/sinapse/departures", {
      token,
      signal: options.signal,
    });
  },
  /**
   * O QUE O OPERADOR FEZ COM A SUGESTAO. `ACCEPTED` NAO despacha: e o registro
   * de que a doca vai preparar o despacho pela sugestao. `OVERRIDDEN` leva o
   * motivo; fechar sem motivo e `IGNORED`.
   */
  sinapseDecisionAction(
    token: string,
    decisionId: string,
    body: SinapseDecisionActionBody,
  ) {
    return apiFetch<SinapseDecisionActionResult>(
      `/delivery/sinapse/decisions/${encodeURIComponent(decisionId)}/action`,
      { token, method: "POST", body },
    );
  },
  /**
   * O LINK DO ENTREGADOR (18/09/2026). Mandar garante um link vivo (cria ou
   * renova por 30 dias sem trocar o token) e devolve `href` + `message` para
   * `wa.me/<fone>?text=`; e a UNICA resposta em que o token cru sai. O estado
   * e a revogacao nunca o carregam. As tres respondem 404 com `COURIER_LINK`
   * desligada.
   *
   * AS DUAS ESCRITAS EXIGEM A CHAVE DE QUEM CHAMA. Sem ela, `apiFetch` sorteia
   * uma nova a cada chamada e uma retentativa depois de timeout vira um
   * SEGUNDO comando: outro recibo, outro `sentCount++`, outro `expiresAt` — e
   * o operador que tocou uma vez conta dois envios. A chave vem de
   * `createCourierLinkAttempts` (courier-link-attempt.js): ela e da TENTATIVA,
   * entao toda retentativa daquele toque recebe o MESMO link de volta, e o
   * reenvio deliberado, que e outra intencao, continua contando.
   */
  deliveryCourierLinkIssue(
    token: string,
    courierId: string,
    idempotencyKey: string,
    body: { via?: "WA_ME" | "CLOUD_API" } = {},
  ) {
    return apiFetch<CourierLinkIssue>(`/delivery/couriers/${courierId}/link`, {
      token,
      method: "POST",
      idempotencyKey,
      body,
    });
  },
  deliveryCourierLinkStatus(
    token: string,
    courierId: string,
    options: { signal?: AbortSignal } = {},
  ) {
    return apiFetch<CourierLinkStatus>(`/delivery/couriers/${courierId}/link`, {
      token,
      signal: options.signal,
    });
  },
  deliveryCourierLinkRevoke(
    token: string,
    courierId: string,
    idempotencyKey: string,
  ) {
    return apiFetch<{ ok: true; revoked: number }>(
      `/delivery/couriers/${courierId}/link/revoke`,
      { token, method: "POST", idempotencyKey, body: {} },
    );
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
  deliverySetLocation(
    token: string,
    address: string,
    point?: { lat: number; lng: number },
  ) {
    return apiFetch<{ lat: number; lng: number; addressLabel: string }>(
      "/delivery/location",
      {
        token,
        method: "POST",
        body: { address, ...(point ? { lat: point.lat, lng: point.lng } : {}) },
      },
    );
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

  /**
   * Cota um ponto JA escolhido — nao re-geocodifica o texto.
   *
   * `courierId` e opcional e so o ENSAIO de rota o manda: com ele a resposta
   * traz tambem quanto aquele entregador receberia pela corrida. O modal de
   * criar pedido continua chamando sem ele e recebe exatamente o que recebia.
   */
  deliveryQuotePoint(
    token: string,
    address: string,
    point: { lat: number; lng: number },
    options?: { courierId?: string; signal?: AbortSignal },
  ) {
    return apiFetch<DeliveryQuote>("/delivery/quote", {
      token,
      method: "POST",
      body: {
        address,
        lat: point.lat,
        lng: point.lng,
        ...(options?.courierId ? { courierId: options.courierId } : {}),
      },
      signal: options?.signal,
    });
  },

  deliveryAddressSearch(
    token: string,
    query: string,
    options?: { signal?: AbortSignal },
  ) {
    return apiFetch<AddressSearchResult>("/delivery/address/search", {
      token,
      method: "POST",
      body: { query },
      signal: options?.signal,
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
      reasonCode?: AiFeedbackReason;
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
    body: {
      question: string;
      conversationId?: string;
      brandId?: string;
      clientRequestId: string;
    },
    signal?: AbortSignal,
  ) {
    return apiFetch<ChatReply>("/assistant/chat", {
      method: "POST",
      token,
      body,
      idempotencyKey: body.clientRequestId,
      timeoutMs: 25_000,
      signal,
    });
  },

  assistantChatHistory(token: string) {
    return apiFetch<ChatConversationSummary[]>("/assistant/chat/history", {
      token,
    });
  },

  assistantChatMessages(token: string, conversationId: string) {
    return apiFetch<ChatHistoryMessage[]>(
      `/assistant/chat/conversations/${conversationId}/messages`,
      { token },
    );
  },



  cancelAssistantChat(token: string, requestId: string) {
    return apiFetch<{ cancelled: boolean }>(
      `/assistant/chat/requests/${requestId}`,
      { method: "DELETE", token },
    );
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
  billsOutstanding(token: string) {
    return apiFetch<BillsOutstanding>("/bills/outstanding", { token });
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
      reason?: "CORTESIA" | "ERRO_DA_CASA" | "CLIENTE_FREQUENTE" | "OUTRO";
      approvalToken?: string;
    },
    idempotencyKey?: string,
  ) {
    return apiFetch<Bill>(`/bills/${billId}/discount`, {
      method: "PATCH",
      token,
      body,
      idempotencyKey,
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
      /** "Receber mesmo assim" a conta de uma entrega cancelada. */
      acknowledgeCancelledDelivery?: boolean;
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
      // Registrar pagamento pode deixar a conta PAID. So CLOSED anuncia o fechamento fiscal.
      if (bill.status === "CLOSED") announceBillClosed(bill.id);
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
      /** Faz parte da identidade do intent; sem ele a chave limpa e outra. */
      walletReason?: string;
      acknowledgeCancelledDelivery?: boolean;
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
      /** "Fechar sem receber": conta de entrega cancelada, sem pagamento. */
      voidCancelledDelivery?: boolean;
    },
  ) {
    return apiFetch<Bill>(`/bills/${billId}/close`, {
      method: "PATCH",
      token,
      body: body ?? {},
    }).then((bill) => {
      // "Fechar sem receber" devolve a conta CANCELADA: sem nota fiscal a vigiar.
      if (bill.status === "CLOSED") announceBillClosed(bill.id);
      return bill;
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


  /**
   * Direitos do titular (LGPD art. 18) — 29/08/2026.
   *
   * `customerPersonalData` devolve o documento inteiro como objeto: quem baixa
   * e a tela, com `JSON.stringify` e um `Blob`, do mesmo jeito que o CSV do
   * iFood ja faz. Nao ha helper de download nesta camada, e nao deveria haver:
   * transformar em arquivo e decisao de apresentacao.
   */
  customerPersonalData(token: string, id: string) {
    return apiFetch<CustomerPersonalDataExport>(
      `/customers/${encodeURIComponent(id)}/personal-data`,
      { token },
    );
  },

  eraseCustomer(
    token: string,
    id: string,
    body: { confirmation: string; reason: string },
  ) {
    return apiFetch<CustomerErasureReport>(
      `/customers/${encodeURIComponent(id)}`,
      { method: "DELETE", token, body },
    );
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
    body: { name?: string; email?: string; operationalView?: OperationalView },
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

  /**
   * BLOQUEAR e diferente de desativar, e a lista conta essa diferenca depois.
   *
   * Desativar e administrativo e rotineiro (saiu da empresa, esta de licenca).
   * Bloquear e suspensao deliberada, normalmente por seguranca. Para o login os
   * dois barram igual; o que muda e o que a trilha diz a quem investigar. O
   * estado `BLOCKED` existia no banco e na tela desde sempre — faltava a rota
   * que o escrevesse. Voltar de bloqueado usa `setUserActive(true)`.
   */
  blockUser(token: string, id: string) {
    return apiFetch<AdminUserDetail>(`/users/${id}/block`, {
      method: "PATCH",
      token,
    });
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

  // ---- Aviso de alerta fora da tela (Web Push) ------------------------------
  // `configured: false` e resposta legitima e precisa chegar a tela: sem chave
  // VAPID o servidor nao tem canal, e oferecer o botao assim mesmo criaria a
  // impressao de que alguem vai ser avisado.
  alertPushPublicKey(token: string) {
    return apiFetch<{ configured: boolean; publicKey: string | null }>(
      "/alerts/push/public-key",
      { token },
    );
  },
  alertPushSubscribe(
    token: string,
    body: {
      endpoint: string;
      p256dh: string;
      auth: string;
      deviceLabel?: string;
    },
  ) {
    return apiFetch<{ subscribed: boolean; reason?: string }>(
      "/alerts/push/subscribe",
      { method: "POST", token, body },
    );
  },
  alertPushUnsubscribe(token: string, body: { endpoint: string }) {
    return apiFetch<{ unsubscribed: boolean }>("/alerts/push/unsubscribe", {
      method: "POST",
      token,
      body,
    });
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
  /** Atribui um responsavel (userId) ou remove (null). */
  assignAlert(token: string, id: string, assignedTo: string | null) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/assign`, {
      method: "PATCH",
      token,
      body: { assignedTo },
    });
  },
  /** Adia ate o ISO informado (null = retomar agora). */
  snoozeAlert(token: string, id: string, until: string | null) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/snooze`, {
      method: "PATCH",
      token,
      body: { until },
    });
  },
  /** Adiciona/atualiza a observacao do operador (string vazia limpa). */
  noteAlert(token: string, id: string, note: string) {
    return apiFetch<OperationalAlert>(`/operational-alerts/${id}/note`, {
      method: "PATCH",
      token,
      body: { note },
    });
  },
  /** Usuarios da filial que podem receber a atribuicao de uma ocorrencia. */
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
  reportChannels(token: string, range: ReportRange & { brandId?: string }) {
    return apiFetch<ChannelsReport>("/reports/channels", {
      token,
      query: range,
    });
  },
  reportProducts(token: string, range: ReportRange & { brandId?: string }) {
    return apiFetch<ProductsReport>("/reports/products", {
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
  ifoodOnboarding(token: string) {
    return apiFetch<{
      managedCredentialsAvailable: boolean;
      clientId: string | null;
    }>("/integrations/ifood/onboarding", { token });
  },
  createManagedIfoodConnection(
    token: string,
    body: { displayName: string; merchantId: string; brandId?: string | null },
  ) {
    return apiFetch<IntegrationConnectionProvisioned>(
      "/integrations/ifood/connections",
      { method: "POST", token, body },
    );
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
      brandId?: string | null;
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
      brandId?: string | null;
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
  integrationRunsCursor(
    token: string,
    publicId: string,
    query: Omit<CursorQuery, "pagination"> = {},
  ) {
    return apiFetch<CursorCompatiblePayload<IntegrationSyncRun>>(
      `/integrations/connections/${encodeURIComponent(publicId)}/runs`,
      { token, query: { ...query, pagination: "cursor" } },
    ).then((payload) => normalizeCursorPage(payload));
  },
  integrationReconciliationIssues(token: string, publicId: string) {
    return apiFetch<IntegrationReconciliationIssue[]>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/issues`,
      { token },
    );
  },
  integrationReconciliationIssuesCursor(
    token: string,
    publicId: string,
    query: Omit<CursorQuery, "pagination"> = {},
  ) {
    return apiFetch<CursorCompatiblePayload<IntegrationReconciliationIssue>>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/issues`,
      { token, query: { ...query, pagination: "cursor" } },
    ).then((payload) => normalizeCursorPage(payload));
  },
  integrationReceiptsCursor(
    token: string,
    publicId: string,
    query: Omit<CursorQuery, "pagination"> = {},
  ) {
    return apiFetch<CursorPage<IntegrationInboundReceipt>>(
      `/integrations/connections/${encodeURIComponent(publicId)}/receipts`,
      { token, query: { ...query, pagination: "cursor" } },
    );
  },
  integrationCommandsCursor(
    token: string,
    publicId: string,
    query: Omit<CursorQuery, "pagination"> = {},
  ) {
    return apiFetch<CursorPage<IntegrationProviderCommand>>(
      `/integrations/connections/${encodeURIComponent(publicId)}/commands`,
      { token, query: { ...query, pagination: "cursor" } },
    );
  },
  integrationMappingSuggestions(token: string, publicId: string) {
    return apiFetch<IntegrationMappingSuggestion[]>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/mapping-suggestions`,
      { token },
    );
  },
  catalogUncertainCommands(token: string, publicId: string, page = 1) {
    return apiFetch<{
      executionRevision: number;
      page: number;
      hasMore: boolean;
      items: CatalogUncertainCommand[];
    }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/catalog-commands/unresolved`,
      { token, query: { page } },
    );
  },
  resolveCatalogCommand(
    token: string,
    publicId: string,
    commandId: string,
    body: CatalogCommandResolutionInput,
    idempotencyKey: string,
  ) {
    return apiFetch<{
      id: string;
      status: "ABANDONED";
      outcome: "APPLIED" | "NOT_APPLIED";
      resolvedAt: string;
    }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/catalog-commands/${encodeURIComponent(commandId)}/resolve`,
      { token, method: "POST", body, idempotencyKey },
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
      /**
       * `null` quando o adapter nao tem baseline reconciliavel (o iFood e
       * DELTA): o vinculo foi salvo, mas nao existe avaliacao completa.
       */
      assessment: IntegrationReconciliationResult | null;
    }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/reconciliation/issues/${encodeURIComponent(issueId)}/map`,
      { method: "POST", token, body },
    );
  },

  /**
   * Estado da loja no iFood por operacao, com as validacoes explicaveis
   * (is-connected, opening-hours, ...). O backend guarda cache curto (30s):
   * pode ser re-consultado sem medo de esgotar a cota do parceiro.
   *
   * `refresh` e a releitura FORCADA — o clique em "Tentar novamente" e o
   * instante seguinte a pausar/reabrir. Sem ela, a resposta podia vir do
   * cache em memoria de uma replica que nem soube da pausa (ou do cache
   * negativo de um blip de 2s que ja passou), e a tela afirmava o contrario
   * do que o operador acabou de fazer. O servidor poe um piso de 5s.
   */
  fetchMerchantStatus(
    token: string,
    publicId: string,
    options: { refresh?: boolean } = {},
  ) {
    const path = `/integrations/connections/${encodeURIComponent(publicId)}/merchant/status`;
    return apiFetch<MerchantStatus[] | MerchantUnavailable>(
      options.refresh ? `${path}?refresh=1` : path,
      { token },
    );
  },
  /**
   * Cadastro do merchant no iFood (nome, razao social, operacoes, endereco)
   * + lista do que a credencial enxerga. Cache de 60s no backend; `refresh`
   * e o botao "Atualizar" da tela e atravessa o cache (piso de 5s no
   * servidor), pelo mesmo desenho do status.
   */
  fetchMerchantProfile(
    token: string,
    publicId: string,
    options: { refresh?: boolean; page?: number; size?: number } = {},
  ) {
    const path = `/integrations/connections/${encodeURIComponent(publicId)}/merchant/profile`;
    // `page`/`size` sao o criterio de paginacao do checklist Merchant
    // (29/08/2026): `?page=1&size=10` devolve no maximo 10 lojas. Sem opcao
    // nenhuma a URL continua limpa — o servidor usa pagina 1 com ate 50.
    const query = new URLSearchParams();
    if (options.refresh) query.set("refresh", "1");
    if (options.page !== undefined) query.set("page", String(options.page));
    if (options.size !== undefined) query.set("size", String(options.size));
    const search = query.toString();
    return apiFetch<MerchantProfile | MerchantUnavailable>(
      search ? `${path}?${search}` : path,
      { token },
    );
  },
  /**
   * Pausas da loja no parceiro que ainda VALEM (o backend descarta as
   * encerradas: a lista crua do iFood guarda pausa expirada por horas).
   */
  /** Financeiro do canal (Financial v3 do parceiro), por conexao. */
  channelFinanceSales(
    token: string,
    publicId: string,
    range: ChannelFinanceRange & { refresh?: boolean },
  ) {
    return apiFetch<ChannelFinanceResult<ChannelFinanceSalesReport>>(
      channelFinancePath(publicId, "sales", range),
      { token },
    );
  },
  channelFinanceEvents(
    token: string,
    publicId: string,
    range: ChannelFinanceRange & { refresh?: boolean },
  ) {
    return apiFetch<ChannelFinanceResult<ChannelFinanceEventsReport>>(
      channelFinancePath(publicId, "events", range),
      { token },
    );
  },
  channelFinanceSettlements(
    token: string,
    publicId: string,
    range: ChannelFinanceRange & { refresh?: boolean },
  ) {
    return apiFetch<ChannelFinanceResult<ChannelFinanceSettlementsReport>>(
      channelFinancePath(publicId, "settlements", range),
      { token },
    );
  },
  channelFinanceAnticipations(
    token: string,
    publicId: string,
    range: ChannelFinanceRange & { refresh?: boolean },
  ) {
    return apiFetch<ChannelFinanceResult<ChannelFinanceSettlementsReport>>(
      channelFinancePath(publicId, "anticipations", range),
      { token },
    );
  },
  channelFinanceReconciliation(
    token: string,
    publicId: string,
    competence: string,
    options: { refresh?: boolean } = {},
  ) {
    const query = new URLSearchParams({ competence });
    if (options.refresh) query.set("refresh", "1");
    return apiFetch<ChannelFinanceResult<ChannelFinanceReconciliationReport>>(
      `/integrations/connections/${encodeURIComponent(publicId)}/finance/reconciliation?${query.toString()}`,
      { token },
    );
  },
  channelFinanceRequestOnDemand(
    token: string,
    publicId: string,
    range: ChannelFinanceRange,
  ) {
    return apiFetch<ChannelFinanceResult<ChannelFinanceOnDemandReport>>(
      `/integrations/connections/${encodeURIComponent(publicId)}/finance/reconciliation/on-demand`,
      { token, method: "POST", body: range },
    );
  },
  channelFinanceOnDemandStatus(
    token: string,
    publicId: string,
    requestId: string,
  ) {
    return apiFetch<ChannelFinanceResult<ChannelFinanceOnDemandReport>>(
      `/integrations/connections/${encodeURIComponent(publicId)}/finance/reconciliation/on-demand/${encodeURIComponent(requestId)}`,
      { token },
    );
  },
  /** Pedidos sob demanda persistidos da conexao (os 20 mais recentes). */
  channelFinanceOnDemandList(token: string, publicId: string) {
    return apiFetch<ChannelFinanceOnDemandList>(
      `/integrations/connections/${encodeURIComponent(publicId)}/finance/reconciliation/on-demand`,
      { token },
    );
  },
  /** Baixa a exportacao CSV (nossa) das vendas do periodo como texto. */
  channelFinanceSalesCsv(
    token: string,
    publicId: string,
    range: ChannelFinanceRange,
  ) {
    return fetchCsv(channelFinancePath(publicId, "sales.csv", range));
  },
  listMerchantInterruptions(token: string, publicId: string) {
    return apiFetch<MerchantInterruption[] | MerchantUnavailable>(
      `/integrations/connections/${encodeURIComponent(publicId)}/merchant/interruptions`,
      { token },
    );
  },
  /**
   * Pausa a loja AGORA por `minutes` minutos (1..10080) com motivo
   * obrigatorio. O SERVIDOR monta start/end — relogio do navegador nao entra
   * na janela da pausa. 409 = ja existe pausa sobreposta.
   */
  createMerchantInterruption(
    token: string,
    publicId: string,
    body: { description: string; minutes: number },
  ) {
    return apiFetch<{ id: string }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/merchant/interruptions`,
      { method: "POST", token, body },
    );
  },
  /**
   * Remove a pausa: a loja reabre na hora no iFood.
   *
   * `removed:false` = o iFood respondeu 404, a pausa ja nao existia — ninguem
   * reabriu nada. Dizer "Loja reaberta" nesse caso e confirmar uma acao que
   * nao aconteceu.
   */
  deleteMerchantInterruption(
    token: string,
    publicId: string,
    interruptionId: string,
  ) {
    return apiFetch<{ removed: boolean }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/merchant/interruptions/${encodeURIComponent(interruptionId)}`,
      { method: "DELETE", token },
    );
  },
  /** Horarios de funcionamento publicados no iFood (sem cache no backend). */
  fetchMerchantOpeningHours(token: string, publicId: string) {
    return apiFetch<MerchantOpeningHours | MerchantUnavailable>(
      `/integrations/connections/${encodeURIComponent(publicId)}/merchant/opening-hours`,
      { token },
    );
  },
  /**
   * PUT SUBSTITUI a semana inteira no iFood: dia ausente do body fica
   * FECHADO la. Por isso a tela monta os 7 dias sempre — enviar so o dia
   * editado fecharia a loja nos outros seis em silencio.
   *
   * `baseline` e a semana que ESTA TELA leu antes de editar. O servidor
   * compara com o que esta no parceiro agora e recusa (409) quando alguem
   * mudou o horario no meio: uma aba aberta desde de manha nao pode fechar,
   * sem erro nenhum, o domingo criado no Portal do Parceiro a tarde.
   */
  saveMerchantOpeningHours(
    token: string,
    publicId: string,
    body: { shifts: OpeningHoursShift[]; baseline?: OpeningHoursShift[] },
  ) {
    return apiFetch<void>(
      `/integrations/connections/${encodeURIComponent(publicId)}/merchant/opening-hours`,
      { method: "PUT", token, body },
    );
  },
  /**
   * Uso da API do iFood nas ultimas 24 h (politica de uso indevido do
   * parceiro): taxa de erro por endpoint, ACK de eventos, leituras por
   * pedido, cadencia do polling e inatividade. `settings.view` no servidor,
   * pelo mesmo motivo do status da loja: ver que o polling esta rapido
   * demais nao e reconfigurar integracao.
   */
  fetchIfoodMisuse(token: string, publicId: string) {
    return apiFetch<IfoodMisuseResponse>(
      `/integrations/connections/${encodeURIComponent(publicId)}/misuse`,
      { token },
    );
  },

  /**
   * Matriz de autoridade DESTA conexao: quem manda em que.
   *
   * `settings.view` no servidor — descobrir por que o pedido do iFood nao
   * abriu comanda nao pode exigir a permissao de reconfigurar integracoes.
   * Quando ninguem decidiu, o servidor devolve o PADRAO com
   * `isDefault: true`: e a diferenca entre "escolheram espelhar" e "ninguem
   * configurou", e ela e a informacao mais importante da tela.
   */
  fetchIntegrationAuthority(token: string, publicId: string) {
    return apiFetch<IntegrationAuthorityPolicy>(
      `/integrations/connections/${encodeURIComponent(publicId)}/authority`,
      { token },
    );
  },
  /**
   * Grava a matriz (`settings.manage`).
   *
   * O servidor recusa a combinacao incoerente — efeito de pedido (estoque,
   * comanda, conta, nota) sem "abrir o pedido aqui" — com 400
   * `INTEGRATION_AUTHORITY_INCOHERENT` e a lista de campos culpados em
   * `fields`. A tela bloqueia antes de mandar; esta e a segunda barreira, e a
   * que vale para qualquer outro cliente.
   *
   * 409 `INTEGRATION_AUTHORITY_STALE` = alguem decidiu entre a leitura desta
   * tela e o clique. Sobrescrever calado desfaria a decisao do outro.
   */
  saveIntegrationAuthority(
    token: string,
    publicId: string,
    body: SaveIntegrationAuthorityBody,
  ) {
    return apiFetch<IntegrationAuthorityPolicy>(
      `/integrations/connections/${encodeURIComponent(publicId)}/authority`,
      { method: "PUT", token, body },
    );
  },

  /**
   * Produtos da filial com o vinculo ao item do iFood e os itens retidos.
   * `settings.manage` e o gate do piloto (`IFOOD_ORDERS_ENABLED`) no servidor.
   */
  integrationProductLinks(token: string, publicId: string, search = "") {
    return apiFetch<IntegrationProductLinks>(
      `/integrations/connections/${encodeURIComponent(publicId)}/product-links`,
      { token, query: search.trim() ? { search: search.trim() } : undefined },
    );
  },
  /**
   * Grava vinculos (MFA recente). Trocar o item de um produto arquiva o
   * vinculo antigo. 409 `INTEGRATION_PRODUCT_LINK_TAKEN` = o item do iFood ja
   * e de outro produto; a resposta traz o nome dele.
   */
  saveIntegrationProductLinks(
    token: string,
    publicId: string,
    body: SaveIntegrationProductLinksBody,
  ) {
    return apiFetch<{
      saved: number;
      unchanged: number;
      archived: number;
      resolvedIssues: number;
    }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/product-links`,
      { method: "PUT", token, body },
    );
  },
  /**
   * Cria o produto com o nome do item retido do iFood, na categoria da marca,
   * e ja vincula (MFA recente). Produto e vinculo sao uma transacao so.
   */
  createIntegrationProductFromHeld(
    token: string,
    publicId: string,
    body: CreateProductFromHeldBody,
  ) {
    return apiFetch<{
      productId: string;
      productName: string;
      saved: number;
      unchanged: number;
      archived: number;
      resolvedIssues: number;
    }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/product-links/create-from-held`,
      { method: "POST", token, body },
    );
  },
  /** Desfaz o vinculo do produto (MFA recente); a linha fica arquivada. */
  unlinkIntegrationProduct(
    token: string,
    publicId: string,
    productId: string,
    body: { reason: string },
  ) {
    return apiFetch<{ removed: number }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/product-links/${encodeURIComponent(productId)}/unlink`,
      { method: "POST", token, body },
    );
  },

  /**
   * Le o catalogo do parceiro AO VIVO e devolve o plano de publicacao.
   *
   * Chamada carissima (OAuth + paginacao na Merchant API) e sujeita a 429:
   * dispare somente por acao explicita do operador, nunca por render ou por
   * invalidacao em cascata.
   */
  integrationCatalogPreview(token: string, publicId: string) {
    // O prefixo e `catalog-publication`, NAO `integrations`: o controlador
    // vive fora do IntegrationsController porque a permissao de classe de la
    // (`settings.manage`) substituiria a de cardapio via getAllAndOverride.
    // Apontar para `/integrations/.../catalog/...` ja deixou esta tela 404
    // inteira uma vez.
    return apiFetch<CatalogPublicationPreview>(
      `/catalog-publication/connections/${encodeURIComponent(publicId)}/preview`,
      { token },
    );
  },
  /**
   * Publica o cardapio na loja do cliente. Operacao perigosa: o servidor exige
   * `confirm` igual ao publicId, justificativa de 12 a 500 caracteres E o
   * `planFingerprint` devolvido pelo preview — sem a assinatura o DTO recusa
   * com 400, porque ela e o que prova O QUE o operador confirmou.
   */
  publishIntegrationCatalog(
    token: string,
    publicId: string,
    body: { confirm: string; reason: string; planFingerprint: string },
  ) {
    return apiFetch<CatalogPublicationResult>(
      `/catalog-publication/connections/${encodeURIComponent(publicId)}/publish`,
      { method: "POST", token, body },
    );
  },

  /**
   * Le o catalogo do parceiro AO VIVO e devolve o plano de IMPORTACAO — o
   * sentido inverso do preview de publicacao.
   *
   * Mesma advertencia: OAuth + paginacao na Merchant API, sujeita a 429.
   * Dispare somente por acao explicita do operador.
   */
  integrationCatalogImportPreview(token: string, publicId: string) {
    return apiFetch<CatalogImportPreview>(
      `/catalog-import/connections/${encodeURIComponent(publicId)}/preview`,
      { token },
    );
  },

  /**
   * Traz o cardapio do parceiro para o nosso. Atomica no servidor: ou entra
   * tudo, ou nao entra nada. Mesmas tres trancas do publish — `confirm` igual
   * ao publicId, justificativa de 12 a 500 caracteres e o `planFingerprint`
   * devolvido pelo preview.
   */
  importIntegrationCatalog(
    token: string,
    publicId: string,
    body: {
      confirm: string;
      reason: string;
      planFingerprint: string;
      /**
       * Praca de producao dos produtos que NASCEM aqui. Produto sem praca nao
       * chega na cozinha — o pedido do canal materializa e ninguem prepara
       * nada. Omitido quando a filial nao tem praca cadastrada.
       */
      kitchenStationId?: string;
    },
  ) {
    return apiFetch<CatalogImportResult>(
      `/catalog-import/connections/${encodeURIComponent(publicId)}/import`,
      { method: "POST", token, body },
    );
  },

  /**
   * O cardapio da filial com o preco DESTE canal ao lado.
   *
   * Prefixo `channel-prices` e nao `integrations`, pelo mesmo motivo dos dois
   * vizinhos de catalogo: o controlador vive fora do `IntegrationsController`
   * porque a permissao de classe de la (`settings.manage`) substituiria a de
   * cardapio via `getAllAndOverride`. Exige `product.view` + `settings.view`.
   *
   * Sem paginacao por decisao do servidor: o operador ajusta varios precos de
   * uma vez e os dois numeros so fazem sentido lado a lado.
   */
  channelPrices(token: string, publicId: string) {
    return apiFetch<ChannelPriceList>(
      `/channel-prices/connections/${encodeURIComponent(publicId)}`,
      { token },
    );
  },

  /**
   * Decide o preco deste produto neste canal (cria ou substitui).
   *
   * PUT porque o alvo `(conexao, produto)` e a chave unica da tabela e repetir
   * a chamada produz o mesmo estado. Exige `menu.manage` + `product.view`.
   *
   * `priceCents: 0` e LEGITIMO e significa brinde. Quem quer voltar ao preco da
   * casa chama `clearChannelPrice` — ver a doc daquele metodo.
   *
   * 409 `INTEGRATION_CONNECTION_TERMINAL` = conexao desconectada nao aceita
   * decisao nova; apagar continua permitido.
   */
  setChannelPrice(
    token: string,
    publicId: string,
    productId: string,
    body: { priceCents: number },
  ) {
    return apiFetch<ChannelPriceRow>(
      `/channel-prices/connections/${encodeURIComponent(publicId)}/products/${encodeURIComponent(productId)}`,
      { method: "PUT", token, body },
    );
  },

  /**
   * Apaga a decisao: o canal volta a publicar o preco da casa.
   *
   * NAO E "gravar zero", e a diferenca e a razao de existir das duas rotas:
   * ausencia de linha significa "usa o preco da casa" e zero significa "de
   * graca". Uma tela que mandasse `priceCents: 0` para limpar transformaria
   * todo produto limpo em brinde na vitrine do parceiro.
   *
   * 404 `CHANNEL_PRICE_NOT_SET` = nao havia decisao. 409
   * `CHANNEL_PRICE_ALREADY_CLEARED` = outro operador apagou entre a leitura
   * desta tela e o clique.
   */
  clearChannelPrice(token: string, publicId: string, productId: string) {
    return apiFetch<ChannelPriceRow>(
      `/channel-prices/connections/${encodeURIComponent(publicId)}/products/${encodeURIComponent(productId)}`,
      { method: "DELETE", token },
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
  webhookDeliveriesCursor(
    token: string,
    endpointId: string,
    query: Omit<CursorQuery, "pagination"> & {
      status?: WebhookDeliveryStatus;
    } = {},
  ) {
    return apiFetch<CursorCompatiblePayload<WebhookDelivery>>(
      `/webhook-endpoints/${encodeURIComponent(endpointId)}/deliveries`,
      { token, query: { ...query, pagination: "cursor" } },
    ).then((payload) => normalizeCursorPage(payload));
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

  commercialSubscription(token: string) {
    return apiFetch<CommercialSubscription>("/commercial/subscription", {
      token,
    });
  },
  commercialUsage(token: string) {
    return apiFetch<CommercialUsage>("/commercial/usage", { token });
  },

  /**
   * AS TRES ACOES DA PROPRIA ASSINATURA (`tenant.manage` + step-up).
   *
   * Elas existiam no servidor com lock, auditoria e idempotencia — e sem uma
   * unica linha de cliente. Nenhuma delas recebe `idempotencyKey` explicito:
   * `apiFetch` ja carimba um `Idempotency-Key` novo em todo metodo inseguro, e
   * a COPIA das opcoes (e nao mutacao) garante que o replay pos-step-up leve a
   * MESMA chave — que e exatamente o que a troca de plano exige para nao
   * cobrar pro-rata duas vezes quando o segundo fator interrompe o comando.
   */
  requestSubscriptionCancellation(token: string) {
    return apiFetch<CommercialSubscriptionLine>(
      "/commercial/subscription/cancellation",
      { method: "POST", token },
    );
  },
  revokeSubscriptionCancellation(token: string) {
    return apiFetch<CommercialSubscriptionLine>(
      "/commercial/subscription/cancellation/revoke",
      { method: "POST", token },
    );
  },
  changeSubscriptionPlan(
    token: string,
    body: { planCode: string; planVersion?: number },
  ) {
    return apiFetch<{
      replay: boolean;
      subscription: CommercialSubscriptionLine | null;
      deltaCents: number;
      amountDueCents: number;
    }>("/commercial/subscription/plan-change", {
      method: "POST",
      token,
      body,
    });
  },

  /**
   * Funil publico de conta nova. Sem token de proposito: quem chama ainda nao
   * tem conta. DEFAULT-OFF no servidor — o `SelfSignupGuard` responde 404
   * enquanto `SELF_SIGNUP_ENABLED` nao for true, e esse 404 e um DESFECHO
   * previsto ("o cadastro ainda nao abriu"), nao um erro de rota.
   */
  selfSignup(body: {
    clientRequestId: string;
    restaurantName: string;
    ownerName: string;
    email: string;
    /**
     * A ISCA do formulario, e por isso ela viaja. Preenchida, o servico
     * responde o recibo 202 identico ao de sucesso e nao grava NADA — recusar
     * com erro ensinaria o autor do robo a omitir o campo. Vazia (o caso de
     * toda pessoa real) e apenas um campo a mais no corpo.
     */
    website?: string;
  }) {
    return apiFetch<{
      status: "RECEIVED";
      clientRequestId: string;
      message: string;
    }>("/public/v1/signup", { method: "POST", body });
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

  branchRegionalization(token: string) {
    return apiFetch<BranchRegionalization>("/settings/regionalization", {
      token,
    });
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
      /**
       * Atropela os bloqueios OPERACIONAIS do fechamento (mesa aberta, conta
       * em aberto, comanda em producao). Desde 02/09/2026 o servidor EXIGE
       * `forceReason` junto: sem ele a resposta e 400 com
       * `code: "SHIFT_FORCE_REASON_REQUIRED"`.
       *
       * NAO atropela caixa aberto: desde 03/09/2026 o servidor recusa esse
       * caso com `code: "SHIFT_CLOSE_CASH_OPEN"` antes de olhar o motivo —
       * dinheiro nao conferido nao sai por um clique, e a saida dele e fechar
       * o caixa.
       */
      force?: boolean;
      /** Motivo do fechamento forcado (>= 10 caracteres). Vai para a auditoria. */
      forceReason?: string;
    } = {},
  ) {
    return apiFetch<ShiftSummary>(`/shifts/${id}/close`, {
      method: "POST",
      token,
      body,
    });
  },


  auditLogs(token: string, query?: QueryParams) {
    return apiFetch<AuditLog[]>("/audit-logs", { token, query });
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

    /*
     * COBRAR NA MAQUININHA — o unico trilho em que o cartao esta PRESENTE.
     *
     * As tres chamadas abaixo tem o mesmo desenho do Pix online e pelo mesmo
     * motivo: o POST devolve "a maquininha recebeu a ordem", nunca "o cliente
     * pagou". Entre uma coisa e outra existe uma pessoa procurando o cartao na
     * carteira. Quem carimba pago e a consulta autoritativa do servidor.
     */
    async createTerminalCharge(
      token: string,
      billId: string,
      input: {
        amountCents: number;
        kind: TerminalChargeKind;
        installments?: number;
        billSplitId?: string;
        terminalPublicId?: string;
        surface?: "WAITER" | "TABLE" | "SELL" | "BILLING" | "CASH";
      },
    ) {
      /*
       * A CHAVE DE IDEMPOTENCIA CARREGA O TRILHO E AS PARCELAS.
       *
       * `canonicalIntent` so entra com conta, metodo, valor e parte. Sem
       * codificar `kind` e `installments` no metodo, um debito de R$ 45,00 e um
       * credito de R$ 45,00 na mesma conta teriam a MESMA identidade — o
       * segundo comando seria recusado como repeticao do primeiro, e o cliente
       * que pediu para trocar de trilho ficaria olhando um aparelho apagado.
       *
       * Sobreviver ao F5 e o que essa chave compra: sem ela, recarregar a tela
       * entre o toque e a resposta manda uma SEGUNDA ordem para o aparelho.
       */
      const installments = input.installments ?? 1;
      const intent = {
        billId,
        method: `POINT_TERMINAL:${input.kind}:${installments}${input.terminalPublicId || input.surface ? `:${input.terminalPublicId ?? "auto"}:${input.surface ?? "auto"}` : ""}`,
        amountCents: input.amountCents,
        billSplitId: input.billSplitId,
      };
      const idempotencyKey = await paymentIntentIdempotencyKey(intent);
      const charge = await apiFetch<TerminalChargeView>(
        `/payments/bills/${billId}/terminal-charges`,
        {
          method: "POST",
          token,
          body: {
            amountCents: input.amountCents,
            kind: input.kind,
            installments,
            billSplitId: input.billSplitId,
            terminalPublicId: input.terminalPublicId,
            surface: input.surface,
          },
          idempotencyKey,
        },
      );
      await clearPaymentIntentIdempotencyKey(intent, idempotencyKey);
      return charge;
    },

    refreshTerminalCharge(token: string, chargeId: string) {
      return apiFetch<TerminalChargeView>(
        `/payments/charges/${chargeId}/terminal/refresh`,
        { method: "POST", token },
      );
    },

    /**
     * Cancelar e uma CORRIDA com o cliente encostando o cartao, e por isso a
     * resposta traz um veredito alem do retrato. Ver `TerminalCancelVerdict`.
     */
    cancelTerminalCharge(token: string, chargeId: string) {
      return apiFetch<TerminalChargeCancelResult>(
        `/payments/charges/${chargeId}/terminal/cancel`,
        { method: "POST", token },
      );
    },

    /**
     * DEVOLVER O DINHEIRO PELO PROVEDOR — o comando que so existia no servidor.
     *
     * `POST /payments/charges/:id/refund` esta na API desde o piloto do Pix e
     * nenhuma tela o chamava: para devolver o dinheiro de um pedido pago no
     * link, o operador abria o painel do Mercado Pago, estornava la, copiava o
     * NSU e colava no estorno manual da conta.
     *
     * ESTORNO TOTAL, SEMPRE: `amountCents` fica de fora de proposito. O piloto
     * do servidor so aceita o valor cheio da cobranca, e mandar um numero
     * calculado aqui daria duas formas novas de errar — valor velho na tela e
     * conta de centavos — para ganhar nada. Sem o campo, quem decide quanto
     * volta e a propria linha da cobranca.
     *
     * Sem chave de idempotencia derivada, ao contrario da criacao de cobranca:
     * a protecao contra o segundo pedido nao e local, e do banco — o
     * `RefundIntent` e unico por cobranca, entao o segundo pedido reencontra o
     * primeiro e volta com `replayed`. A `Idempotency-Key` que a rota exige
     * `apiFetch` ja gera; ela so nao precisa sobreviver ao F5.
     */
    refundCharge(token: string, chargeId: string, input: { reason: string }) {
      return apiFetch<ChargeRefundResult>(
        `/payments/charges/${chargeId}/refund`,
        { method: "POST", token, body: { reason: input.reason } },
      );
    },

    /**
     * AS DUAS SAIDAS DE UM ESTORNO MORTO — o que nao existia em porta nenhuma.
     *
     * `redriveRefundDeadLetter` recoloca a devolucao na fila do worker;
     * `closeRefundDeadLetter` declara que nao ha o que devolver porque a
     * cobranca nunca foi capturada. As duas exigem `bill.payment.reverse`, a
     * mesma chave do estorno que originou a linha.
     *
     * A CONFIRMACAO E DERIVADA AQUI, e nao pedida ao operador. O servidor
     * recusa qualquer corpo que nao carregue o id da linha — nao como senha (a
     * permissao ja foi cobrada), mas como prova de que quem chamou sabia QUAL
     * estorno estava mexendo. Fazer o dono de restaurante digitar
     * `CLOSE:REFUND:<uuid>` seria transformar uma protecao de API em obstaculo
     * de tela; quem confirma na tela e um botao destrutivo com o efeito escrito
     * em portugues do lado.
     *
     * O `refundIntentId` sai de `alert.entityId`, que o servidor grava em claro
     * (`refund-intent.service.ts`, `recordFailure`). O `refundRef` do metadata
     * NAO serve: e digest irreversivel, existe para log e nao para navegar.
     */
    redriveRefundDeadLetter(
      token: string,
      refundIntentId: string,
      input: { reason: string; signal?: AbortSignal },
    ) {
      return apiFetch<RefundDeadLetterResult>(
        `/payments/refund-intents/${refundIntentId}/redrive`,
        {
          method: "POST",
          token,
          signal: input.signal,
          body: {
            confirmation: `REDRIVE:REFUND:${refundIntentId}`,
            reason: input.reason,
          },
        },
      );
    },

    closeRefundDeadLetter(
      token: string,
      refundIntentId: string,
      input: { reason: string; signal?: AbortSignal },
    ) {
      return apiFetch<RefundDeadLetterResult>(
        `/payments/refund-intents/${refundIntentId}/close`,
        {
          method: "POST",
          token,
          signal: input.signal,
          body: {
            confirmation: `CLOSE:REFUND:${refundIntentId}`,
            reason: input.reason,
            // Vocabulario fechado do servidor. Hoje ha um valor so, e ele e o
            // significado do botao: "nao ha o que devolver".
            closeReason: "SEM_CAPTURA",
          },
        },
      );
    },

    /**
     * O DINHEIRO PRESO, LISTADO — a leitura que so existia em log.
     *
     * `GET /payments/charges` classifica cobranca paga e nao registrada, valor
     * nao conferido, estorno em voo e devolucao morta em dead-letter. Sem
     * `kind` a rota devolve AS QUATRO classes, que e a pergunta honesta de
     * quem abre a tela sem filtro ("o que esta preso?").
     *
     * Exige `bill.payment.register`, a mesma chave de quem registra dinheiro
     * entrando: quem pode receber e quem precisa saber qual dinheiro nao
     * entrou. Quem chama sem a permissao leva 403 — a tela pergunta antes.
     */
    chargesNeedingAttention(
      token: string,
      query?: { kind?: ChargeAttentionKind; page?: number; limit?: number },
    ) {
      return apiFetch<ChargeAttentionPage>("/payments/charges", {
        token,
        query: {
          kind: query?.kind,
          page: query?.page,
          limit: query?.limit,
        },
      });
    },
  },

  documents: {
    activateProductionPrint(token: string) {
      return apiFetch<{ watchingSince: string }>(
        "/documents/production-print/activate",
        { token, method: "POST", body: {} },
      );
    },
    orderReceipt(token: string, orderId: string) {
      return apiFetch<DocumentEnvelope<OrderReceiptDocumentData>>(
        `/documents/order-receipt/${encodeURIComponent(orderId)}`,
        { token },
      );
    },
    productionPrintDispatches(token: string, state?: "SUBMITTED") {
      return apiFetch<{ items: ProductionPrintDispatch[] }>(
        "/documents/production-print/dispatches",
        { token, query: state ? { state } : undefined },
      );
    },
    claimProductionPrint(
      token: string,
      kind: ProductionPrintDocument,
      ticketId: string,
      body: { deviceId: string; printerName: string },
    ) {
      return apiFetch<ProductionPrintClaim>(
        `/documents/${kind}/${encodeURIComponent(ticketId)}/dispatch/claim`,
        { token, method: "POST", body },
      );
    },
    productionPrintResult(
      token: string,
      kind: ProductionPrintDocument,
      ticketId: string,
      body: {
        deviceId: string;
        claimToken: string;
        outcome: "SUBMITTED" | "FAILED" | "UNCERTAIN";
        failureCode?: string;
      },
    ) {
      return apiFetch<ProductionPrintDispatch>(
        `/documents/${kind}/${encodeURIComponent(ticketId)}/dispatch/result`,
        { token, method: "POST", body },
      );
    },
    reprintProductionPrint(
      token: string,
      kind: ProductionPrintDocument,
      ticketId: string,
      body: {
        deviceId: string;
        printerName: string;
        acknowledgeDuplicateRisk: true;
        reason: string;
        requestId: string;
        expectedAttempt: number;
      },
    ) {
      return apiFetch<ProductionPrintClaim>(
        `/documents/${kind}/${encodeURIComponent(ticketId)}/dispatch/reprint`,
        { token, method: "POST", body },
      );
    },
    confirmProductionPrint(
      token: string,
      kind: ProductionPrintDocument,
      ticketId: string,
      expectedAttempt: number,
    ) {
      return apiFetch<ProductionPrintDispatch>(
        `/documents/${kind}/${encodeURIComponent(ticketId)}/dispatch/confirm`,
        {
          token,
          method: "POST",
          body: { paperConfirmed: true, expectedAttempt },
        },
      );
    },
    kitchenTicket(token: string, ticketId: string) {
      return apiFetch<DocumentEnvelope<TicketDocumentData>>(
        `/documents/kitchen-ticket/${ticketId}`,
        { token },
      );
    },

    // M4: bytes ESC/POS do mesmo documento, para impressao termica direta.
    /** `vias: "auto"`: comanda com as vias da impressao automatica da filial. */
    escpos(token: string, path: string, query?: { vias: "auto" }) {
      return apiFetch<EscPosDocumentPayload>(`/documents/${path}/escpos`, {
        token,
        query,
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
   * A CONTA QUE RECEBE o dinheiro das vendas desta filial.
   *
   * Tres chamadas e nenhuma delas passa perto de uma credencial. `link` devolve
   * uma URL do Mercado Pago para onde mandar o lojista; `status` devolve o
   * retrato do vinculo; `unlink` desliga. O token do lojista nunca atravessa o
   * navegador em nenhum sentido — quem o guarda e o cofre do servidor, e quem
   * o entrega e o proprio Mercado Pago, direto para nos, no callback.
   */
  paymentAccount: {
    mercadoPagoStatus(token: string) {
      return apiFetch<MercadoPagoAccountStatus>(
        "/payments/accounts/mercadopago",
        { token },
      );
    },
    /**
     * Comeca o vinculo. Devolve a URL de autorizacao; quem navega e a tela.
     *
     * Pode exigir segundo fator — `apiFetch` ja intercepta
     * `MFA_STEP_UP_REQUIRED` e repete o comando depois do codigo, entao aqui
     * nao ha nada de especial a fazer.
     */
    linkMercadoPago(
      token: string,
      environment: "production" | "sandbox" = "production",
    ) {
      return apiFetch<{ authorizationUrl: string; accountPublicId: string }>(
        "/payments/accounts/mercadopago/link",
        { method: "POST", token, body: { environment } },
      );
    },
    unlinkMercadoPago(token: string, reason?: string) {
      return apiFetch<MercadoPagoAccountStatus>(
        "/payments/accounts/mercadopago/unlink",
        { method: "POST", token, body: reason ? { reason } : {} },
      );
    },
    /** A conta PagBank da filial (Connect), segunda opcao ao lado do MP. */
    pagBankStatus(token: string) {
      return apiFetch<PagBankAccountStatus>("/payments/accounts/pagbank", {
        token,
      });
    },
    linkPagBank(token: string) {
      return apiFetch<{ authorizationUrl: string; accountPublicId: string }>(
        "/payments/accounts/pagbank/link",
        { method: "POST", token, body: {} },
      );
    },
    unlinkPagBank(token: string, reason?: string) {
      return apiFetch<PagBankAccountStatus>(
        "/payments/accounts/pagbank/unlink",
        { method: "POST", token, body: reason ? { reason } : {} },
      );
    },
    savePagBankIdentity(token: string, body: { email: string; taxId: string }) {
      return apiFetch<PagBankAccountStatus>(
        "/payments/accounts/pagbank/identity",
        { method: "PUT", token, body },
      );
    },
    /** Quem recebe Pix e cartao do link publico: Mercado Pago ou PagBank. */
    routing(token: string) {
      return apiFetch<OnlineRailRouting>("/payments/accounts/routing", {
        token,
      });
    },
    saveRouting(token: string, body: Partial<OnlineRailSelection>) {
      return apiFetch<OnlineRailRouting>("/payments/accounts/routing", {
        method: "PUT",
        token,
        body,
      });
    },
  },

  /**
   * A CONCILIACAO D+1 — o relatorio de liberacoes do Mercado Pago, importado e
   * casado com o razao, dia a dia.
   *
   * `importMercadoPago` manda o CSV inteiro como texto (o servidor abre 6 MiB
   * so nessa rota) com o SHA-256 que a tela calculou: se um byte mudar no
   * caminho, o servidor recusa em vez de gravar o que o operador nao viu.
   * Pode exigir segundo fator — `apiFetch` ja repete depois do codigo — e vai
   * com `Idempotency-Key` como toda mutacao. A resposta e o RESUMO (contagens,
   * hash, saldo), nunca as linhas; quem quer as linhas le `import(id)`.
   */
  paymentSettlements: {
    importMercadoPago(
      token: string,
      body: {
        csvText: string;
        reason: string;
        fileName?: string;
        expectedSha256?: string;
      },
    ) {
      return apiFetch<SettlementImportReceipt>(
        "/payments/settlements/mercadopago/imports",
        { method: "POST", token, body },
      );
    },
    imports(token: string, query: { page?: number; limit?: number } = {}) {
      return apiFetch<{
        data: SettlementImportView[];
        total: number;
        page: number;
        limit: number;
      }>("/payments/settlements/mercadopago/imports", { token, query });
    },
    import(
      token: string,
      id: string,
      query: { page?: number; limit?: number } = {},
    ) {
      return apiFetch<SettlementImportDetail>(
        `/payments/settlements/mercadopago/imports/${id}`,
        { token, query },
      );
    },
    days(token: string, query: { from: string; to: string }) {
      return apiFetch<SettlementDaysView>(
        "/payments/settlements/mercadopago/days",
        { token, query },
      );
    },
  },

  /**
   * O PAREAMENTO DA MAQUININHA — quatro comandos, nenhum deles com credencial.
   *
   * Toda resposta devolve o retrato INTEIRO (`PaymentTerminalsView`) e nao um
   * delta, de proposito: parear, ativar e desparear mudam o que a filial
   * consegue cobrar, e uma tela que costura o proprio estado a partir de
   * respostas parciais fica dizendo "pareada" sobre um aparelho que outro
   * aparelho ja desligou. O retrato completo faz o painel voltar do servidor.
   */
  paymentTerminals: {
    list(token: string) {
      return apiFetch<PaymentTerminalsView>("/payments/terminals", { token });
    },

    /**
     * Pergunta ao PROVEDOR quais aparelhos existem naquela conta.
     *
     * E uma chamada de rede para fora, e nao uma leitura do nosso banco: o
     * lojista acabou de tirar a maquininha da caixa e ela ainda nao existe em
     * lugar nenhum aqui. Por isso e POST — tem efeito la fora (custo, limite
     * de chamadas) e nao pode ser repetida por um pre-fetch de navegador.
     */
    discover(token: string) {
      // Traz o retrato junto: o servidor reconcilia o modo real dos aparelhos
      // ja pareados com o que o provedor acabou de listar, e a tela adota o
      // retrato novo em vez de continuar mostrando o do dia do pareamento.
      return apiFetch<{
        devices: PaymentTerminalDevice[];
        panel: PaymentTerminalsView;
      }>("/payments/terminals/discover", { method: "POST", token });
    },

    pair(token: string, deviceId: string, label: string) {
      return apiFetch<PaymentTerminalsView>("/payments/terminals/pair", {
        method: "POST",
        token,
        body: { deviceId, label },
      });
    },

    activate(token: string, publicId: string) {
      return apiFetch<PaymentTerminalsView>(
        `/payments/terminals/${publicId}/activate`,
        { method: "POST", token },
      );
    },

    /**
     * Desparear NAO apaga historico: as cobrancas que aquele aparelho capturou
     * continuam na comanda, com NSU e comprovante. O que some e a permissao de
     * mandar ordem nova para ele — e o aparelho volta ao modo autonomo, o que
     * `unpaired.modeRestored` confirma (ou nega, com o motivo).
     */
    unpair(token: string, publicId: string) {
      return apiFetch<
        PaymentTerminalsView & { unpaired: PaymentTerminalUnpaired }
      >(`/payments/terminals/${publicId}`, {
        method: "DELETE",
        token,
      });
    },
  },

  /**
   * Link publico de pedidos. Dois lados: a caixa de entrada (onde um humano
   * aceita ou recusa o que chegou do link) e a configuracao do endereco.
   */
  storefront: {
    /**
     * `queue` escolhe QUAL das duas filas o servidor devolve: `"now"` (padrao,
     * o que sempre existiu) ou `"scheduled"` — o pedido marcado para depois,
     * que sai da fila de agora para nao ser produzido com um dia de
     * antecedencia. Valor desconhecido cai no padrao no servidor, entao uma
     * tela antiga continua vendo a fila e nao um 400.
     */
    inbox(
      token: string,
      status?: PublicOrderTicketStatus,
      queue?: PublicOrderInboxQueue,
    ) {
      return apiFetch<PublicOrderTicket[]>("/v1/storefront/orders", {
        token,
        query: status || queue ? { status, queue } : undefined,
      });
    },

    /**
     * `deliveryCreated: false` num ticket de ENTREGA significa que a comida foi
     * para a cozinha e NAO ha corrida na Central de Rotas. O campo e opcional
     * porque uma API mais velha que a A1 nao o manda — e ausencia nao pode ser
     * lida como "sem corrida", que acenderia alarme falso em toda retirada.
     */
    accept(token: string, ticketId: string) {
      return apiFetch<{
        ticketId: string;
        orderId: string;
        deliveryCreated?: boolean;
        /** Pedido pago cuja comanda saiu fora da praca do cadastro. */
        stationNotice?: string;
      }>(`/v1/storefront/orders/${ticketId}/accept`, {
        method: "POST",
        token,
      });
    },

    reject(token: string, ticketId: string, reason: string) {
      return apiFetch<{ ticketId: string }>(
        `/v1/storefront/orders/${ticketId}/reject`,
        { method: "POST", token, body: { reason } },
      );
    },

    /** Le a projecao anonima sem cookies, CSRF, Bearer ou refresh de operador. */
    publishedState(slug: string, signal?: AbortSignal) {
      return fetchJson<StorefrontPublishedState>(
        buildUrl(`/public/v1/s/${encodeURIComponent(slug)}`),
        {
          credentials: "omit",
          headers: { Accept: "application/json" },
        },
        { timeoutMs: 20_000, signal },
      );
    },
    setFreeDelivery(
      token: string,
      minSubtotalCents: number | null,
      signal?: AbortSignal,
    ) {
      return apiFetch<{ freeDeliveryAboveCents: number | null }>(
        "/v1/storefront/config/free-delivery",
        { token, method: "PUT", body: { minSubtotalCents }, signal },
      );
    },
    config(token: string, signal?: AbortSignal) {
      return apiFetch<StorefrontConfig>("/v1/storefront/config", {
        token,
        signal,
      });
    },

    claimSlug(token: string, slug: string, signal?: AbortSignal) {
      return apiFetch<{ slug: string }>("/v1/storefront/config/slug", {
        method: "PUT",
        token,
        body: { slug },
        signal,
      });
    },

    update(
      token: string,
      body: Partial<StorefrontConfigInput>,
      signal?: AbortSignal,
    ) {
      return apiFetch<StorefrontConfig>("/v1/storefront/config", {
        method: "PUT",
        token,
        body,
        signal,
      });
    },

    /*
     * HORARIO DE FUNCIONAMENTO DA LOJA PUBLICA.
     *
     * Todas as mutacoes devolvem o MESMO retrato completo do GET (grade +
     * excecoes + fuso + pausa vigente): a tela nunca costura o proprio estado
     * a partir de respostas parciais — depois de gravar, o que aparece e o que
     * o servidor leu de volta.
     */
    openingHours(token: string, signal?: AbortSignal) {
      return apiFetch<StorefrontOpeningHours>(
        "/v1/storefront/config/opening-hours",
        { token, signal },
      );
    },

    /**
     * A semana INTEIRA de uma vez, espelhando `ReplaceOpeningHoursDto`: ou a
     * grade nova toda vale, ou a antiga continua. Lista vazia apaga a grade —
     * e sem grade a loja volta a abrir e fechar junto com o turno do caixa.
     */
    saveOpeningHours(
      token: string,
      windows: StorefrontOpeningWindowInput[],
      signal?: AbortSignal,
    ) {
      return apiFetch<StorefrontOpeningHours>(
        "/v1/storefront/config/opening-hours",
        { method: "PUT", token, body: { windows }, signal },
      );
    },

    /** Upsert pela data: marcar o mesmo dia duas vezes substitui, nao duplica. */
    saveOpeningException(
      token: string,
      exception: StorefrontOpeningExceptionInput,
      signal?: AbortSignal,
    ) {
      return apiFetch<StorefrontOpeningHours>(
        "/v1/storefront/config/opening-exceptions",
        { method: "PUT", token, body: exception, signal },
      );
    },

    deleteOpeningException(token: string, date: string, signal?: AbortSignal) {
      return apiFetch<StorefrontOpeningHours>(
        `/v1/storefront/config/opening-exceptions/${date}`,
        { method: "DELETE", token, signal },
      );
    },

    /**
     * Pausar e despausar pelo MESMO comando: `minutes: 0` despausa. O teto de
     * 480 min e do DTO — acima disso nao e pausa, e excecao por data.
     */
    pause(
      token: string,
      minutes: number,
      reason?: string,
      signal?: AbortSignal,
    ) {
      return apiFetch<StorefrontOpeningHours>("/v1/storefront/config/pause", {
        method: "PUT",
        token,
        body: reason ? { minutes, reason } : { minutes },
        signal,
      });
    },

    /*
     * ── Promocoes (cupom) ────────────────────────────────────────────────
     *
     * Cinco rotas que existiam, testadas, sem UMA tela que as chamasse.
     * Todas exigem `branch.manage` — decidir quanto a loja deixa de receber e
     * gerir a filial, nao ajustar uma preferencia.
     *
     * As tres mutacoes exigem `Idempotency-Key` (`@RequireTransactionalMutations`
     * no controller): cupom e comando de dinheiro com efeito adiado, e o duplo
     * clique do dono nao pode virar duas promocoes. `apiFetch` semeia a chave
     * quando o metodo nao e GET.
     */

    /**
     * A lista, com A PAREDE junto (`capabilities.coupon`). Ler o campo e
     * obrigatorio: com ele `false`, a loja publica recusa `couponCode` em
     * silencio e a tela precisa dizer isso antes de o dono divulgar o codigo.
     */
    coupons(token: string, query: CouponQuery = {}) {
      return apiFetch<CouponListPage>("/v1/storefront/coupons", {
        token,
        query: {
          status: query.status,
          search: query.search,
          page: query.page,
          limit: query.limit,
        },
      });
    },

    /** O consumo de UMA promocao: o contador, o livro e o ultimo resgate. */
    coupon(token: string, id: string) {
      return apiFetch<CouponDetail>(
        `/v1/storefront/coupons/${encodeURIComponent(id)}`,
        { token },
      );
    },

    /**
     * 400 com `code` de `COUPON_DRAFT_REFUSAL` quando o cupom nao pode existir
     * (tipo sem o proprio valor, janela invertida, sem modalidade...); 409
     * quando o codigo ja esta em uso na filial.
     */
    createCoupon(token: string, body: CouponInput) {
      return apiFetch<CouponSummary>("/v1/storefront/coupons", {
        method: "POST",
        token,
        body,
      });
    },

    /**
     * `active` NAO entra aqui: pausar tem rota propria, porque e o gesto que o
     * dono faz sozinho quando a promocao esta custando caro, e dois caminhos
     * para o mesmo interruptor sao dois lugares onde ele pode divergir.
     *
     * O CODIGO so muda enquanto ninguem resgatou — depois do primeiro uso ele e
     * a identidade da promocao no relatorio, e renomear reescreveria o passado.
     */
    updateCoupon(token: string, id: string, body: Partial<CouponInput>) {
      return apiFetch<CouponSummary>(
        `/v1/storefront/coupons/${encodeURIComponent(id)}`,
        { method: "PATCH", token, body },
      );
    },

    /** Pausar e reativar pelo MESMO endpoint (`active: false` pausa). */
    setCouponActive(token: string, id: string, active: boolean) {
      return apiFetch<CouponSummary>(
        `/v1/storefront/coupons/${encodeURIComponent(id)}/active`,
        { method: "PUT", token, body: { active } },
      );
    },
  },
};

// ── Link publico de pedidos ────────────────────────────────────────────────

export type PublicOrderTicketStatus =
  "PENDING_REVIEW" | "ACCEPTED" | "REJECTED" | "EXPIRED";

/**
 * As DUAS filas do operador (`GET /v1/storefront/orders?queue=`).
 *
 * `"now"` e o que precisa de decisao agora; `"scheduled"` e o que ainda nao
 * chegou a hora. O agendado SAI da fila de agora no servidor e volta sozinho
 * `prepMinutesMax` antes da hora prometida — sem esta segunda fila, o pedido
 * pago para sabado fica INVISIVEL no admin ate a janela de preparo.
 */
export type PublicOrderInboxQueue = "now" | "scheduled";

/** Uma linha do que o cliente montou, com preco CONGELADO no momento do pedido. */
export type PublicOrderSnapshotLine = {
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  note: string | null;
};

/**
 * Como o cliente PROMETEU pagar — intencao, nao registro do caixa.
 *
 * Os dois `_ONLINE` ja chegam liquidados; os `_ON_DELIVERY` ainda vao
 * acontecer na porta, e so o de dinheiro carrega troco combinado.
 */
export type PublicOrderPaymentIntent =
  | "CASH_ON_DELIVERY"
  | "CARD_ON_DELIVERY"
  | "PIX_ON_DELIVERY"
  | "VOUCHER_ON_DELIVERY"
  | "PIX_ONLINE"
  | "CARD_ONLINE";

/** O pagamento do pedido do link, como `GET /orders` o manda. */
export type OrderLinkPayment = {
  paymentIntent: PublicOrderPaymentIntent;
  /** "Paga com", so em dinheiro; `null` = leva contado ou outra forma. */
  cashTenderedCents: number | null;
  /**
   * `true`: o provedor confirmou o dinheiro do link (NAO quer dizer conta
   * quitada); `false`: forma online sem dinheiro confirmado; `null`: forma
   * da porta.
   */
  onlinePaid: boolean | null;
};

/** As formas que o painel escolhe: so as da porta, nunca online. */
export type PanelPaymentIntent = Exclude<
  PublicOrderPaymentIntent,
  "PIX_ONLINE" | "CARD_ONLINE"
>;

/** A forma escolhida ao criar o pedido no painel. */
export type PanelPaymentChoice = {
  paymentIntent: PanelPaymentIntent;
  /** Dinheiro: com quanto o cliente vai pagar; nulo = leva contado. */
  cashTenderedCents: number | null;
};

/** De onde saiu a coordenada da entrega, do mais confiavel para o menos. */
export type PublicOrderPrecisionSource =
  "PIN_CONFIRMED" | "GPS" | "GEOCODE" | "CEP_CENTROID";

/**
 * O ticket como a fila do operador o recebe.
 *
 * TUDO abaixo de `expiresAt` e OPCIONAL, e nao por ser "campo futuro": o
 * servidor seleciona cada um deles desde sempre (`public-order-inbox.service`)
 * e era esta declaracao curta que os jogava fora antes de chegarem a tela. O
 * opcional cobre a API mais velha que uma aba aberta ha horas — nenhum
 * consumidor pode assumir presenca, e nenhum pode quebrar na ausencia.
 */
export type PublicOrderTicket = {
  id: string;
  /** A marca do ticket (o servidor ja a manda): a lente de marca da fila. */
  brandId?: string | null;
  brandName?: string | null;
  /** O endereco da loja da marca: o link de acompanhar precisa ser o dela. */
  brandSlug?: string | null;
  status: PublicOrderTicketStatus;
  customerName: string;
  customerPhone: string;
  customerNote: string | null;
  itemsSnapshot: PublicOrderSnapshotLine[];
  subtotalCents: number;
  totalCents: number;
  createdAt: string;
  expiresAt: string;
  /** Entrega ou retirada: sem isto as duas chegam na fila com a mesma cara. */
  channel?: OrderChannel;
  /** Para quando o cliente pediu. Ausente ou `null` significa "para agora". */
  scheduledFor?: string | null;
  /**
   * Quando o agendado entra na fila de agora (`scheduledFor` menos o preparo
   * maximo da filial). `null` sem `scheduledFor`; ausente na API antiga.
   */
  promotesAt?: string | null;
  addressLabel?: string | null;
  /** "Portao verde ao lado da farmacia" — o que salva a entrega no fim. */
  addressReference?: string | null;
  deliveryFeeCents?: number;
  /** A taxa veio de linha reta, nao da rota real. */
  deliveryFeeEstimated?: boolean;
  distanceMeters?: number | null;
  precisionSource?: PublicOrderPrecisionSource | null;
  /** Raio de erro da coordenada em metros: 12 m e a porta, 800 m e o bairro. */
  precisionMeters?: number | null;
  paymentIntent?: PublicOrderPaymentIntent;
  /** Quanto o cliente entrega em dinheiro. `null` e "levo contado", nao zero. */
  cashTenderedCents?: number | null;
  /** Troco COMBINADO, congelado pelo servidor no instante do pedido. */
  cashChangeCents?: number | null;
  paymentIntentNote?: string | null;
  /**
   * O dinheiro da forma online foi confirmado pelo provedor (PR S2). `null`
   * nas formas da porta; AUSENTE na API antiga (o carimbo fica como era).
   */
  onlinePaid?: boolean | null;
  /** Pedidos do mesmo remetente na ultima hora, este incluso. Marca, nao barra. */
  repeatFromSender?: number;
  /** O mesmo, pelo telefone informado — pega quem troca de rede. */
  repeatFromPhone?: number;
  /**
   * Token de acompanhamento do cliente, quando a API o expuser ao operador.
   *
   * O banco guarda so o SHA-256 (`trackingTokenHash`) e o token cru so aparece
   * uma vez, na resposta ao cliente. Enquanto este campo nao vier, o aviso de
   * WhatsApp sai SEM link — melhor que sair com um que abre "nao encontrado".
   */
  trackingToken?: string | null;
};

/**
 * Os oito tetos do link publico, sempre em conjunto.
 *
 * Estao num tipo proprio porque a tela precisa dos MESMOS oito de dois lados:
 * mostrar o valor de hoje (leitura) e gravar o valor novo (escrita). Separar em
 * duas listas escritas a mao era como um teto entrava numa e sumia da outra.
 *
 * O `0` NAO tem a mesma semantica nos oito — a tela e quem diz, campo a campo,
 * o que acontece quando cada um fecha. Ver `StorefrontDefenseBlock`.
 */
export type StorefrontCaps = {
  hourlyCap: number;
  hourlyValueCapCents: number;
  maxOrderCents: number;
  maxItems: number;
  maxChangeCents: number;
  changeHourlyCapCents: number;
  quoteHourlyCap: number;
  autoAcceptHourlyCap: number;
};

/** Chaves gravaveis: nomes exatos do UpdateStorefrontDto, sem campos do GET. */
export type StorefrontLoyaltyTeaser = {
  enabled: boolean;
  eyebrow: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  backgroundFrom: string;
  backgroundTo: string;
  textColor: string;
  accentColor: string;
  buttonLabel: string;
  destination: "ACCOUNT" | "COUPONS";
  showPoints: boolean;
  showRate: boolean;
};
export type StorefrontV5ConfigInput = {
  loyaltyTeaser?: StorefrontLoyaltyTeaser | null;
  networkName: string | null;
  branchLabel: string | null;
  tagline: string | null;
  contactWhatsApp: boolean;
  homeVariant: "CAPA" | "PROMO";
  productVariant: "PAGE" | "SHEET";
  checkoutVariant: "SINGLE" | "STEPS";
  featuredCategoryId: string | null;
  showRating: boolean;
  ratingMinReviews: number;
  showDistance: boolean;
  showBranchSwitcher: boolean;
  newBadgeDays: number;
  upsellProductIds: string[];
  acceptsTable: boolean;
  deliveryExtraMinutes: number;
  scheduleEnabled: boolean;
  scheduleMinLeadMinutes: number;
  scheduleMaxDays: number;
  scheduleSlotMinutes: 15 | 30 | 60;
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
};
export type StorefrontGradientKey =
  | "fry"
  | "ember"
  | "shrimp"
  | "beer"
  | "soda"
  | "broth"
  | "flan"
  | "mand"
  | "sea";
export type StorefrontBrandInput = {
  name?: string;
  slug?: string;
  menuMode?: "ALL" | "SOME" | "NONE";
  categoryIds?: string[];
  logoUrl?: string | null;
  coverUrl?: string | null;
  description?: string | null;
  accentColor?: string | null;
  isActive?: boolean;
};

export type StorefrontBrand = {
  id: string;
  name: string;
  slug: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  description: string | null;
  accentColor: string | null;
  isActive: boolean;
  /** Separada da operacao: tem os proprios produtos e, depois, os proprios insumos. */
  ownMenuAt?: string | null;
  ownStockAt?: string | null;
  categoryCount: number;
  /** So na criacao com "Mesmo cardapio": itens sem categoria nao entram na marca. */
  productsWithoutCategory?: number;
  createdAt: string;
};

export type StorefrontBannerInput = {
  brandId?: string | null;
  title: string;
  eyebrow?: string | null;
  subtitle?: string | null;
  imageUrl?: string | null;
  focalX?: number | null;
  focalY?: number | null;
  gradientKey?: StorefrontGradientKey | null;
  emoji?: string | null;
  targetKind?:
    "PRODUCT" | "CATEGORY" | "COUPON" | "BUILDER" | "SCREEN" | "NONE";
  targetRef?: string | null;
  active?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  sortOrder?: number;
};
export type StorefrontBanner = StorefrontBannerInput & {
  id: string;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};
export type StorefrontStoryInput = {
  brandId?: string | null;
  label: string;
  imageUrl?: string | null;
  gradientKey?: StorefrontGradientKey | null;
  emoji?: string | null;
  targetKind: "PRODUCT" | "CATEGORY";
  targetRef: string;
  active?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  sortOrder?: number;
};
export type StorefrontStory = StorefrontStoryInput & {
  id: string;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};
export type StorefrontLoyaltyRewardInput = {
  name: string;
  emoji?: string | null;
  imageUrl?: string | null;
  costPoints: number;
  productId: string;
  active?: boolean;
  sortOrder?: number;
};
export type StorefrontLoyaltyReward = StorefrontLoyaltyRewardInput & {
  id: string;
  active: boolean;
  sortOrder: number;
};
export type StorefrontLoyaltyInput = {
  enabled: boolean;
  name: string;
  pointsPerReal: number;
  ratingBonusPoints: number;
  maxPointsPerDay: number;
  levels: { name: string; minPoints: number }[];
  pointsExpireMonths: number;
};
export type StorefrontLoyalty = StorefrontLoyaltyInput & {
  customerLoginResolved: boolean;
  rewards: StorefrontLoyaltyReward[];
};
export type StorefrontReview = {
  id: string;
  rating: number;
  tags: string[];
  comment: string | null;
  displayCode: string;
  createdAt: string;
};
export type StorefrontReviews = {
  items: StorefrontReview[];
  page: number;
  limit: number;
  total: number;
};
export type StorefrontReviewSummary = {
  average: number | null;
  count: number;
  tags: Record<string, number>;
  minReviews: number;
  enabled: boolean;
  windowDays: number;
};
export type StorefrontAccount = {
  id: string;
  phoneMasked: string;
  name: string | null;
  since: string;
  lastLoginAt: string | null;
  erased: boolean;
  /**
   * Consentimento de marketing (contrato c5). `marketingOptInUsable` e falso
   * enquanto o telefone nao foi verificado: o aceite digitado por quem nao
   * provou ser dono do numero nao autoriza mandar nada (decisao D5).
   * Opcionais: uma API anterior nao as manda.
   */
  marketingOptIn?: boolean;
  marketingOptInUsable?: boolean;
  /** O telefone foi provado (codigo). Sem isso o marketing nao vale (D5). */
  phoneVerified?: boolean;
  /** A conta tem senha (pode entrar sem codigo). */
  hasPassword?: boolean;
  /** Ha e-mail de recuperacao confirmado. */
  recoveryEmailVerified?: boolean;
};

/** Link de redefinicao de acesso emitido pela equipe (contrato c1). */
export type StorefrontAccessReset = {
  /** Uso unico, 30 minutos: `https://<loja>/pedir/<slug>#redefinir=<token>`. */
  resetUrl: string;
  expiresAt: string;
};

/** Os motivos de recusa de cupom contados por cupom (contrato c4). */
export type CouponRefusalReason =
  | "NOT_FIRST_ORDER"
  | "PER_PHONE_CAP"
  | "BELOW_MINIMUM"
  | "EXPIRED"
  | "NOT_STARTED"
  | "INACTIVE"
  | "GLOBAL_CAP"
  | "WRONG_FULFILLMENT"
  | "QUOTE_STALE"
  | "ACCOUNT_MISMATCH";

/** Recusas de UM cupom na janela pedida — nunca por cliente (contrato c4). */
export type CouponRefusals = {
  since: string;
  /** A janela pedida, em dias (o servidor limita). */
  days: number;
  total: number;
  byReason: Record<CouponRefusalReason, number>;
};
export type StorefrontAccountExport = {
  generatedAt: string;
  policyVersion: string;
  subject: "StoreCustomerAccount";
  account: Record<string, unknown>;
  addresses: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
  orders: { basis: string; tickets: Record<string, unknown>[] };
  loyalty: { pointsBalance: number; ledger: Record<string, unknown>[] };
  reviews: Record<string, unknown>[];
  coupons: Record<string, unknown>[];
};
export type StorefrontAccountErasure = {
  accountId: string;
  erasedAt: string;
  policyVersion: string;
  deletedRows: Record<string, number>;
  redactedRows: Record<string, number>;
  loyalty: { pointsZeroed: number };
  remainders: unknown[];
};
export type StorefrontTableQrList = {
  activeCount: number;
  tables: {
    tableId: string;
    tableLabel: string;
    code: string;
    active: { tokenHash: string; createdAt: string } | null;
    rotatedCount: number;
  }[];
};
export type StorefrontTableQrIssue = {
  tableId: string;
  tableLabel: string;
  token: string;
  tokenHash: string;
  createdAt: string;
  rotated: boolean;
  fragment: string;
};
export type StorefrontPublishedState = {
  name: string;
  slug: string;
  accentColor: string | null;
  welcomeCoupon: { id: string; code: string; headline: string | null } | null;
  capabilities: {
    coupon: boolean;
    customerLogin: boolean;
    reviews: boolean;
    loyalty: boolean;
    branches: boolean;
    couponsList: boolean;
    table: boolean;
  };
  fulfillment: { pickup: boolean; delivery: boolean; table: boolean };
  rating: { average: number; count: number } | null;
  banners: StorefrontBanner[];
  stories: StorefrontStory[];
  /*
   * O QUE A LOJA PUBLICADA OFERECE PARA PAGAR — a mesma projecao que o cliente
   * le (services/api/src/public-store/public-store.controller.ts, blocos
   * congelados `onlinePayment` e `onDeliveryPayment`). Declarado so com o que o
   * painel le, e OPCIONAL: e o servidor que publica, e uma API anterior sem o
   * campo vira "nao conferido" em `storefront-payment-status.ts`, nunca
   * "desligado".
   */
  onlinePayment?: {
    pix?: "disabled" | "offered" | "required";
    /** `null` = liberacao do cartao fechada: a loja nao oferece cartao. */
    card?: { mode: "offered" | "disabled" } | null;
    /**
     * `true` = a filial EXIGE Pix antes do pedido e o Pix esta desligado na
     * plataforma: o servidor recusa TODO pedido publico (409), e a loja nao
     * oferece forma nenhuma. Ver `storefrontPaymentState` ("blocked").
     */
    unavailable?: boolean;
  };
  onDeliveryPayment?: {
    cash?: boolean;
    card?: boolean;
    pix?: boolean;
    voucher?: boolean;
  };
  /** Ponto focal da capa publicado (contrato c3); ausente = centro. */
  coverFocal?: { x: number; y: number };
  /**
   * O endereco da filial que a loja mostra embaixo de "Retirada" (o mesmo
   * campo do payload publico que a loja le). Opcional: API anterior.
   */
  addressLabel?: string | null;
};

export type StorefrontConfig = StorefrontCaps &
  StorefrontV5ConfigInput & {
    /** Marcas ligadas com endereco proprio; ausente em API anterior. */
    brandStoreCount?: number;
    rating: { average: number | null; count: number };
    activeTableQrCount: number;
    freeDeliveryAboveCents: number | null;
    imageStorageActive: boolean;
    enabled: boolean;
    slug: string | null;
    /** Enderecos aposentados: seguem reservados e redirecionam para o atual. */
    retiredSlugs: string[];
    logoUrl: string | null;
    /** Capa larga da loja e o texto de "sobre" — a identidade fora do logo. */
    coverUrl: string | null;
    description: string | null;
    /**
     * Telefone de contato da loja publica. O servidor grava, devolve e a vitrine
     * consome em cinco pontos (bloco de contato, becos de erro) desde que o campo
     * nasceu — mas este tipo NAO o declarava e a tela nunca teve input: o unico
     * caminho de escrita era o PUT na mao. Com menos de 8 digitos a loja esconde
     * o numero (`apps/menu/src/components/StoreContact.tsx`).
     */
    contactPhone: string | null;
    autoAccept: boolean;
    /**
     * Aceite automatico NA ENTREGA: nunca, so a ja paga pelo link, ou toda.
     * So tem efeito com `autoAccept` ligado; a retirada nao depende dele.
     */
    autoAcceptDelivery: StorefrontAutoAcceptDelivery;
    /** Modalidades aceitas hoje. A entrega vem desligada; a retirada, ligada. */
    acceptsDelivery: boolean;
    acceptsPickup: boolean;
    minOrderCents: number;
    prepMinutesMin: number;
    prepMinutesMax: number;
    notice: string | null;
    /**
     * O TEMA DA VITRINE — decisao da marca, nao do aparelho do cliente.
     *
     * Ate 17/08/2026 a loja publica aplicava o escuro so por
     * `prefers-color-scheme`, com os mesmos tokens do sistema de gestao: toda
     * loja aberta num celular no modo escuro virava um painel administrativo com
     * a logo do restaurante, e filial nenhuma podia escolher.
     */
    theme: "light" | "dark" | "auto";
    /**
     * Pix online. Lido pelo servico de pedidos desde sempre e ate agora sem
     * NENHUMA tela que gravasse — so dava para ligar com SQL direto.
     *
     * Gravar aqui nao faz a loja anunciar Pix: a capacidade de release manda, e o
     * payload publico devolve `disabled` enquanto ela estiver desligada.
     */
    onlinePixMode: "DISABLED" | "OFFERED" | "REQUIRED";
    prepayAboveCents: number;
    /**
     * VALE-REFEICAO NA PORTA (Sodexo, Alelo, VR, Ticket).
     *
     * `PaymentMethod.VOUCHER` ja existia no PDV, no fechamento de caixa e no
     * relatorio; o link publico era a UNICA superficie que nao oferecia, e no
     * almoco de dia util isso e venda perdida em silencio.
     *
     * Booleano e nao um modo de tres estados como o Pix: nao existe "exigir
     * vale". Nasce desligado — anunciar vale sem credenciamento com a operadora
     * manda o entregador ate a porta para descobrir la que a maquininha recusa.
     */
    acceptsVoucher: boolean;
    /**
     * CARTAO PAGO DENTRO DO LINK.
     *
     * Booleano e nao um modo de tres estados como o Pix porque nao existe
     * "exigir cartao": quem quer o dinheiro antes de produzir usa o Pix, que cai
     * na conta na hora, sem taxa de adquirente e sem contestacao.
     *
     * Gravar aqui NAO faz a loja anunciar cartao. A capability
     * `PUBLIC_CARD_ONLINE` continua por cima (fechada ate BLK-CARD-001 ser
     * aprovado por gente) e o payload publico devolve `card: null` enquanto ela
     * estiver fechada — a configuracao fica pronta, a capacidade continua sendo
     * decisao de release.
     */
    acceptsOnlineCard: boolean;
    /**
     * AS TRES FORMAS QUE SE PAGAM NA PORTA — dinheiro, cartao e Pix na entrega.
     *
     * Elas ganharam interruptor porque uma loja pode decidir que so recebe pago
     * dentro do link: sem troco na rua, sem maquininha com o entregador, sem
     * ninguem cobrando na porta. Antes disso a decisao nao existia — as tres eram
     * aceitas sempre, e a unica forma de recusa-las era despublicar a loja.
     *
     * NASCEM LIGADAS, ao contrario do vale e do cartao acima. Aquelas duas sao
     * formas NOVAS, que ninguem pode prometer sem ter combinado com uma
     * operadora; estas ja estavam vendendo em toda filial desde o primeiro dia.
     */
    acceptsCashOnDelivery: boolean;
    acceptsCardOnDelivery: boolean;
    acceptsPixOnDelivery: boolean;
    /**
     * O PEDIDO PAGO ONLINE SO CHEGA A LOJA DEPOIS QUE O DINHEIRO ENTRA.
     *
     * Ligado, o ticket de Pix ou cartao no link nasce RETIDO: fora da fila, sem
     * aviso em tempo real, sem aceite automatico. A liquidacao da cobranca e quem
     * o entrega a loja. Ele continua expirando no mesmo prazo — quem nao pagou
     * nao virou pedido.
     *
     * SO VALE PARA QUEM PAGA AGORA. Ligar isto sem oferecer Pix ou cartao no link
     * nao muda nada, e nao e erro: e uma loja preparando a configuracao antes de
     * vincular a conta de recebimento.
     */
    paymentFirst: boolean;
    /** Teto de parcelas oferecido no link. `1` = so a vista. */
    cardMaxInstallments: number;
    /** Piso por parcela, em centavos. `0` = sem piso (politica legitima). */
    cardMinInstallmentCents: number;
    /**
     * Consumo da hora corrente no unico teto que o servidor mede por filial: o
     * de cotacoes de entrega. `limit: 0` = teto desligado, e ai `remaining` e
     * nulo. Os outros sete tetos nao tem contador exposto — a tela NAO inventa um.
     */
    quoteQuota: {
      limit: number;
      used: number;
      remaining: number | null;
      resetInSeconds: number;
    };
    /**
     * O funil da janela recente. Visita e CONTADA no servidor; pedido e derivado
     * da tabela de tickets — contar pedido de novo criaria uma segunda verdade.
     *
     * `conversionPercent` e nulo, e nao zero, quando nao houve visita: zero por
     * cento afirmaria que ninguem que entrou comprou.
     */
    /*
     * OPCIONAL PORQUE O SERVIDOR O TORNA OPCIONAL. `StorefrontFunnelService` entra
     * no controller como `@Optional()`, entao esta chave PODE nao vir — e declara-la
     * obrigatoria aqui era uma promessa que o backend nunca fez. O tipo mentindo
     * fazia o compilador aprovar `data.funnel.windowHours`, e o `TypeError` so
     * aparecia em runtime, derrubando a tela inteira de Configuracoes.
     */
    funnel?: {
      windowHours: number;
      visits: number;
      orders: number;
      conversionPercent: number | null;
      startsAt?: string;
      endsAt?: string;
      summarizedAt?: string;
      resolution?: "closed_hour";
      coverage?: "unknown";
      visitsMeaning?: "page_openings";
      ordersMeaning?: "created_tickets";
    };
    /*
     * LEITURAS DO PAINEL QUE NASCERAM COM A ABA NOVA (contrato c3, 02/10/2026).
     *
     * Todas OPCIONAIS pelo mesmo motivo do funil logo acima: uma API anterior nao
     * as manda, e a tela precisa tratar "nao veio" como "nao sei" — nunca como
     * zero, falso ou centro. Nenhuma delas e gravavel por este tipo; o ponto
     * focal da capa entra em `StorefrontConfigInput` so quando o DTO do servidor
     * o aceitar (o contrato `storefront-dto-contract` reprova chave de escrita
     * que o servidor nao declara).
     */
    /** Ticket medio dos ultimos 30 dias, em centavos. `null` = sem pedido. */
    avgTicketCents30d?: number | null;
    /**
     * A API esta vendo o IP PUBLICO do cliente nas rotas da loja (janela movel
     * em memoria, a mesma classificacao do diagnostico da R0). Enquanto for
     * falso, nenhuma frase do painel pode prometer "mesma internet".
     */
    clientIpTrusted?: boolean;
    /** Ponto focal da capa, 0-100 em cada eixo. Ausente = centro (50/50). */
    coverFocal?: { x: number; y: number };
    /**
     * Por que "Exigir conta" nao pode valer agora: o login da filial esta
     * desligado, ou a capacidade de login da plataforma esta indisponivel.
     * `null` = a exigencia vale (ou nao foi ligada).
     */
    /**
     * Por que "exigir conta" nao vale agora. `REGISTRATION_CAPPED` (revisao de
     * seguranca da R1+R2, M1): o teto de cadastro da hora fechou — cliente NOVO
     * pede como visitante ate a hora virar; quem tem conta continua entrando.
     */
    requireAccountBlockedReason?:
      null | "LOGIN_DISABLED" | "LOGIN_UNAVAILABLE" | "REGISTRATION_CAPPED";
  };

export type StorefrontAutoAcceptDelivery = "OFF" | "PAID_ONLINE" | "ALL";

export type StorefrontConfigInput = StorefrontCaps &
  StorefrontV5ConfigInput & {
    enabled: boolean;
    autoAccept: boolean;
    autoAcceptDelivery: StorefrontAutoAcceptDelivery;
    acceptsDelivery: boolean;
    acceptsPickup: boolean;
    minOrderCents: number;
    prepMinutesMin: number;
    prepMinutesMax: number;
    notice: string | null;
    theme: "light" | "dark" | "auto";
    onlinePixMode: "DISABLED" | "OFFERED" | "REQUIRED";
    prepayAboveCents: number;
    acceptsVoucher: boolean;
    acceptsOnlineCard: boolean;
    acceptsCashOnDelivery: boolean;
    acceptsCardOnDelivery: boolean;
    acceptsPixOnDelivery: boolean;
    paymentFirst: boolean;
    cardMaxInstallments: number;
    cardMinInstallmentCents: number;
    logoUrl: string | null;
    coverUrl: string | null;
    description: string | null;
    /** `null` limpa o telefone; ausente nao mexe — a mesma regra de `notice`. */
    contactPhone: string | null;
    /**
     * Gesto, nao estado: o servidor aplica o conjunto conservador e nao guarda
     * "estou em modo defensivo". Guardar criaria uma segunda verdade sobre os
     * mesmos tetos, e as duas divergiriam no primeiro ajuste manual.
     */
    defensiveMode: boolean;
    /**
     * Ponto focal da CAPA, inteiros 0-100 (contrato c3, `CoverFocalDto`). O
     * servidor grava e a loja publicada o usa como `object-position` do topo.
     * Ausente nao mexe. O logo NAO tem ponto focal: a loja o recorta no
     * circulo, e nenhum servidor guardaria um ponto inventado aqui.
     */
    coverFocal?: { x: number; y: number };
  };

// ── Promocoes da filial (cupom) ────────────────────────────────────────────

export type CouponType = "PERCENT" | "FIXED" | "FREE_SHIPPING";

/**
 * Os quatro estados que o servidor consegue calcular sozinho.
 *
 * NAO existe `EXHAUSTED` aqui, e a ausencia e deliberada (ver `couponLifecycle`
 * no servidor): teto atingido e uma comparacao entre duas colunas, e um filtro
 * que a lista mostra mas a consulta nao encontra e uma tela que mente. O
 * consumo viaja como numero em `usage`, que a tela pinta sem inventar um quinto
 * estado.
 */
export type CouponLifecycle = "ACTIVE" | "PAUSED" | "SCHEDULED" | "EXPIRED";

export type CouponSummary = {
  brandId?: string | null;
  id: string;
  isPublic: boolean;
  isWelcome: boolean;
  firstOrderOnly: boolean;
  headline: string | null;
  description: string | null;
  code: string;
  type: CouponType;
  active: boolean;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  startsAt: string | null;
  endsAt: string | null;
  /** `0` = sem teto por telefone. O default da coluna e `1`. */
  maxRedemptionsPerPhone: number;
  appliesToPickup: boolean;
  appliesToDelivery: boolean;
  createdAt: string;
  updatedAt: string;
  status: CouponLifecycle;
  usage: {
    redeemed: number;
    /** `0` = sem teto global. */
    cap: number;
    /** `null` quando nao ha teto — e diferente de "zero restantes". */
    remaining: number | null;
  };
};

export type CouponDetail = CouponSummary & {
  usage: CouponSummary["usage"] & {
    /** Resgates no LIVRO. Diverge do contador so se algo estiver errado. */
    ledger: number;
    lastRedeemedAt: string | null;
  };
};

export type CouponListPage = {
  data: CouponSummary[];
  total: number;
  page: number;
  limit: number;
  /**
   * A PAREDE, DITA EM VOZ ALTA — o campo mais importante desta resposta.
   *
   * `coupon: false` significa que a loja publica NAO aplica cupom hoje, por
   * capacidade de release desligada. O cadastro continua liberado de proposito
   * (preparar promocao antes de a parede cair e trabalho legitimo), mas a tela
   * TEM que dizer isso: o dono nao pode anunciar no Instagram um codigo que a
   * loja recusa em silencio.
   */
  capabilities: { coupon: boolean };
};

export type CouponInput = {
  brandId?: string | null;
  code: string;
  isPublic?: boolean;
  isWelcome?: boolean;
  firstOrderOnly?: boolean;
  headline?: string | null;
  description?: string | null;
  type: CouponType;
  percentOff?: number;
  amountOffCents?: number;
  minSubtotalCents?: number;
  startsAt?: string | null;
  endsAt?: string | null;
  maxRedemptions?: number;
  maxRedemptionsPerPhone?: number;
  appliesToPickup?: boolean;
  appliesToDelivery?: boolean;
};

export type CouponQuery = {
  status?: "ALL" | CouponLifecycle;
  search?: string;
  page?: number;
  limit?: number;
};

// ── Horario de funcionamento da loja publica ───────────────────────────────

/**
 * Uma faixa da grade semanal. `weekday` segue `Date.getDay()`: 0 = domingo …
 * 6 = sabado. Horarios em "HH:MM" (24 h), o mesmo formato que o CHECK do banco
 * exige. `closesAt` MENOR que `opensAt` e legitimo: e a faixa que atravessa a
 * meia-noite ("18:00 as 02:00") — recusa-la fecharia todo bar deste sistema.
 */
export type StorefrontOpeningWindow = {
  id: string;
  weekday: number;
  opensAt: string;
  closesAt: string;
};

/** O que ENTRA no PUT (`OpeningWindowDto`): sem `id`, o servidor recria tudo. */
export type StorefrontOpeningWindowInput = {
  weekday: number;
  opensAt: string;
  closesAt: string;
};

/**
 * Excecao por data ("AAAA-MM-DD" no fuso da filial). Fechada tem horarios
 * nulos; aberta em horario especial tem os dois preenchidos — o servidor limpa
 * um lado ao gravar o outro para o dia nunca ter duas leituras.
 */
export type StorefrontOpeningException = {
  id: string;
  date: string;
  closed: boolean;
  opensAt: string | null;
  closesAt: string | null;
  note: string | null;
};

/** Espelha `OpeningExceptionDto`: `closed: false` exige os dois horarios. */
export type StorefrontOpeningExceptionInput = {
  date: string;
  closed: boolean;
  opensAt?: string;
  closesAt?: string;
  note?: string;
};

/**
 * O retrato inteiro que o GET devolve — e que TODA mutacao devolve de novo.
 * `pause` so vem quando ainda vigora; o texto do motivo aparece para quem
 * administra e NUNCA na rota anonima da loja (decisao do servidor, nao daqui).
 */
export type StorefrontOpeningHours = {
  timezone: string;
  windows: StorefrontOpeningWindow[];
  exceptions: StorefrontOpeningException[];
  pause: { until: string; reason: string | null } | null;
};

/**
 * O RETRATO DO VINCULO. Espelha `MercadoPagoAccountStatus` do servidor.
 *
 * Sem nenhum campo de credencial, e a ausencia e o contrato: o que nao existe
 * neste tipo nao pode ser lido por engano numa tela, num log de navegador ou
 * num relatorio de erro que alguem cole num chat.
 */
export type OnlineRailProvider = "mercadopago" | "pagbank";
export type OnlineRailSelection = {
  pix: OnlineRailProvider;
  card: OnlineRailProvider;
};
/** A escolha e quem cobra de fato: sem a escolhida pronta, cobra a outra. */
export type OnlineRailRouting = OnlineRailSelection & {
  effective?: OnlineRailSelection;
};

export type PagBankAccountStatus = {
  configured: boolean;
  linked: boolean;
  cardReady: boolean;
  identityReady: boolean;
  state:
    | "NEVER_LINKED"
    | "PENDING_AUTHORIZATION"
    | "ACTIVE"
    | "REVOKED"
    | "SUSPENDED";
  accountPublicId: string | null;
  /** `ACCO_...` — a conta que recebe, nao segredo. */
  accountRef: string | null;
  environment: string | null;
  displayName: string | null;
  accountEmailHint: string | null;
  accountTaxIdHint: string | null;
  authorizedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastErrorCode: string | null;
};

export type MercadoPagoAccountStatus = {
  /** O AMBIENTE tem OAuth configurado. Sem isso, o botao nao deve aparecer. */
  configured: boolean;
  /** Cobra AGORA. Diferente de "existe uma linha": ver `state`. */
  linked: boolean;
  /**
   * Cobra AGORA NO CARTAO — pergunta diferente de `linked`.
   *
   * Uma filial vinculada antes de a chave publica passar a ser gravada tem Pix
   * de pe e cartao nao. Sem este campo a tela mostraria "conta conectada" e o
   * lojista concluiria que esta tudo certo, ate um cliente reclamar que a loja
   * nao oferece cartao. A chave em si nao sobe: quem precisa dela e o navegador
   * do cliente final, servido pela loja publica, e nao este painel.
   */
  cardReady: boolean;
  state:
    | "NEVER_LINKED"
    | "PENDING_AUTHORIZATION"
    | "ACTIVE"
    | "REVOKED"
    | "SUSPENDED";
  accountPublicId: string | null;
  /** `collector_id` do Mercado Pago. Endereco de recebimento, nao segredo. */
  accountRef: string | null;
  environment: string | null;
  displayName: string | null;
  authorizedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  /**
   * Ultima recusa. `OPERATOR:` prefixa o que alguem daqui escreveu ao
   * desvincular; sem prefixo, veio do provedor. `BRANCH_REQUIRED` e o caso
   * especial da sessao de escopo de conta, que nao esta em filial nenhuma.
   */
  lastErrorCode: string | null;
  /** Dias ate o token vencer. Negativo = vencido. Null = nao ha token. */
  renewalDueInDays: number | null;
  /**
   * O que a loja desta filial oferece DE FATO, pela regua da vitrine. "Conta
   * vinculada" e "Pix oferecido" sao perguntas diferentes. `null` so na sessao
   * sem filial.
   */
  storefront: {
    pixMode: "disabled" | "offered" | "required";
    cardOffered: boolean;
  } | null;
};

/**
 * A CONCILIACAO D+1 — o vocabulario FECHADO do casamento, igual ao CHECK no
 * banco (`PaymentSettlementEntry_status_check`). Cada linha do relatorio de
 * liberacoes cai em exatamente um destes.
 */
export type SettlementMatchStatus =
  | "MATCHED"
  | "UNMATCHED_NO_CHARGE"
  | "AMOUNT_MISMATCH"
  | "REFUND_MATCHED"
  | "REFUND_MISMATCH"
  | "REFUND_WITHOUT_INTENT"
  | "RESERVE"
  | "BALANCE_ROW"
  | "IGNORED";

export type SettlementDay = {
  day: string;
  rows: number;
  creditsCents: number;
  debitsCents: number;
  feesCents: number;
  matched: number;
  unmatchedNoCharge: number;
  amountMismatch: number;
  refundMatched: number;
  refundMismatch: number;
  refundWithoutIntent: number;
  reserve: number;
  ignored: number;
  chargesWithoutRelease: number;
  /** Chargeback/disputa e saque: IGNORED na linha, mas no fechamento do dia. */
  chargebacks: number;
  chargebackDebitsCents: number;
  chargebackCreditsCents: number;
  withdrawals: number;
  withdrawalDebitsCents: number;
  withdrawalCreditsCents: number;
  otherDebitsCents: number;
  otherCreditsCents: number;
  /** Credito menos debito de toda linha do razao do dia. */
  netCents: number;
};

export type SettlementImportView = {
  id: string;
  fileName: string | null;
  fileSha256: string;
  rowCount: number;
  ledgerRowCount: number;
  periodStart: string | null;
  periodEnd: string | null;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  balanceConsistent: boolean;
  importedAt: string;
  importedBy: string;
  byStatus: Record<SettlementMatchStatus, number>;
  chargesWithoutRelease: number;
  ignoredColumns: string[];
  warnings: string[];
};

export type SettlementImportReceipt = SettlementImportView & {
  duplicate: boolean;
  /** So no reenvio do mesmo arquivo: o casamento refeito contra o razao. */
  rematch?: {
    status: "UNCHANGED" | "UPDATED" | "SKIPPED_FILE_NOT_ACCEPTED";
    changedRows: number;
  };
};

export type SettlementEntryView = {
  id: string;
  lineNumber: number;
  sourceId: string | null;
  description: string;
  occurredAt: string | null;
  settlementDay: string | null;
  grossCents: number;
  netCreditCents: number;
  netDebitCents: number;
  feeCents: number;
  paymentMethod: string | null;
  paymentMethodType: string | null;
  matchStatus: SettlementMatchStatus;
  paymentChargeId: string | null;
  refundIntentId: string | null;
  mismatchDetail: string | null;
};

export type SettlementImportDetail = {
  import: SettlementImportView & { days: SettlementDay[] };
  entries: {
    data: SettlementEntryView[];
    total: number;
    page: number;
    limit: number;
  };
};

export type SettlementDaysView = {
  from: string;
  to: string;
  days: SettlementDay[];
  imports: number;
  lastImportedAt: string | null;
};
