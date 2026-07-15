export interface ApiClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  getCsrfToken?: () => string | undefined;
  defaultHeaders?: Record<string, string>;
}

export interface Entitlement {
  capability: string;
  enabled: boolean;
  limit: number | null;
  source: 'PLAN' | 'OVERRIDE' | 'NONE';
  subscriptionId: string | null;
  planCode: string | null;
  periodStart: string | null;
  periodEnd: string | null;
}

export interface IntegrationProvider {
  provider: string;
  mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
}

export interface IntegrationConnectionSummary {
  publicId: string;
  provider: string;
  displayName: string;
  mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  status: 'DRAFT' | 'ACTIVE' | 'DEGRADED' | 'PAUSED' | 'DISCONNECTED';
  lastHealthAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastErrorCode: string | null;
}

export interface OnboardingStep {
  key: string;
  label: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'SKIPPED';
  required: boolean;
  sortOrder: number;
  blockedReason: string | null;
}

export interface OnboardingRun {
  id: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'BLOCKED' | 'READY' | 'COMPLETED' | 'CANCELLED';
  targetAt: string | null;
  completedAt: string | null;
  steps: OnboardingStep[];
}

export interface PartnerOsClientOptions {
  /** Base da API, por exemplo https://restaurant.example/api. */
  baseUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  defaultHeaders?: Record<string, string>;
  /** Somente para desenvolvimento local explicito. Nunca habilite em rede. */
  allowInsecureLocalhost?: boolean;
}

export class RestaurantOsApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string | null,
    readonly details: unknown,
  ) {
    super(message);
    this.name = 'RestaurantOsApiError';
  }
}

export class PartnerOsApiError extends Error {
  constructor(readonly problem: PartnerProblemDetails) {
    super(problem.detail || problem.title);
    this.name = 'PartnerOsApiError';
  }

  get status() {
    return this.problem.status;
  }

  get requestId() {
    return this.problem.requestId ?? null;
  }
}

/** Cliente publico X-API-Key. Nunca envia cookies e rejeita redirects. */
export class PartnerOsClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;

  constructor(private readonly options: PartnerOsClientOptions) {
    this.baseUrl = normalizeApiBaseUrl(
      options.baseUrl,
      options.allowInsecureLocalhost === true,
    );
    if (
      !/^ros_(?:live|test)_[A-Za-z0-9]{10}_[A-Za-z0-9_-]{43}$/.test(
        options.apiKey,
      )
    ) {
      throw new TypeError('Partner API key has an invalid format.');
    }
    this.fetcher = options.fetch ?? fetch;
    this.defaultHeaders = sanitizePartnerHeaders(options.defaultHeaders);
  }

  branches(query: Omit<PartnerPageQuery, 'from' | 'to'> = {}) {
    return this.list<PartnerBranch>('/v1/branches', query);
  }

  products(query: Omit<PartnerPageQuery, 'from' | 'to'> = {}) {
    return this.list<PartnerProduct>('/v1/products', query);
  }

  orders(query: PartnerPageQuery = {}) {
    return this.list<PartnerOrder>('/v1/orders', query);
  }

  order(id: string) {
    return this.request<PartnerOrder>(`/v1/orders/${encodeURIComponent(id)}`);
  }

  payments(query: PartnerPageQuery = {}) {
    return this.list<PartnerPayment>('/v1/payments', query);
  }

  private list<T>(path: string, query: PartnerPageQuery): Promise<PartnerPage<T>> {
    const search = new URLSearchParams();
    if (query.limit !== undefined) search.set('limit', String(query.limit));
    if (query.cursor) search.set('cursor', query.cursor);
    if (query.branchId) search.set('branchId', query.branchId);
    if (query.from) search.set('from', query.from);
    if (query.to) search.set('to', query.to);
    const suffix = search.size > 0 ? `?${search.toString()}` : '';
    return this.request<PartnerPage<T>>(`${path}${suffix}`);
  }

  private async request<T>(path: string): Promise<T> {
    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        ...this.defaultHeaders,
        Accept: 'application/json, application/problem+json',
        'X-API-Key': this.options.apiKey,
      },
    });
    const body = await parseResponseBody(response);
    if (!response.ok) {
      throw new PartnerOsApiError(toProblemDetails(response, body));
    }
    return body as T;
  }
}

export class RestaurantOsClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.fetcher = options.fetch ?? fetch;
  }

  entitlements() {
    return this.request<Entitlement[]>('/commercial/entitlements');
  }

  integrationProviders() {
    return this.request<IntegrationProvider[]>('/integrations/providers');
  }

  integrationConnections() {
    return this.request<IntegrationConnectionSummary[]>('/integrations/connections');
  }

  createIntegration(input: {
    provider: string;
    displayName: string;
    mode?: 'SHADOW_READ_ONLY' | 'READ_ONLY';
    externalAccountRef?: string;
    secretRef?: string;
    config?: unknown;
  }) {
    return this.request<IntegrationConnectionSummary>('/integrations/connections', {
      method: 'POST',
      body: input,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  testIntegration(publicId: string) {
    return this.request<{ ok: boolean; code: string }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/test`,
      { method: 'POST', body: {} },
    );
  }

  syncIntegration(publicId: string, stream: string) {
    return this.request<{ id: string; status: string }>(
      `/integrations/connections/${encodeURIComponent(publicId)}/sync/${encodeURIComponent(stream)}`,
      { method: 'POST', body: {}, idempotencyKey: crypto.randomUUID() },
    );
  }

  currentOnboarding() {
    return this.request<OnboardingRun | null>('/onboarding/current');
  }

  startOnboarding(targetAt?: string) {
    return this.request<OnboardingRun>('/onboarding/start', {
      method: 'POST',
      body: { targetAt },
      idempotencyKey: crypto.randomUUID(),
    });
  }

  updateOnboardingStep(
    runId: string,
    key: string,
    input: {
      status: OnboardingStep['status'];
      evidence?: unknown;
      blockedReason?: string;
    },
  ) {
    return this.request<OnboardingRun>(
      `/onboarding/${encodeURIComponent(runId)}/steps/${encodeURIComponent(key)}`,
      { method: 'POST', body: input },
    );
  }

  private async request<T>(
    path: string,
    input: {
      method?: 'GET' | 'POST';
      body?: unknown;
      idempotencyKey?: string;
    } = {},
  ): Promise<T> {
    const csrf = this.options.getCsrfToken?.();
    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      method: input.method ?? 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(input.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
        ...this.options.defaultHeaders,
      },
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
    });
    const body = await parseResponseBody(response);
    if (!response.ok) {
      const details = body && typeof body === 'object' ? body as Record<string, unknown> : {};
      throw new RestaurantOsApiError(
        response.status,
        typeof details.code === 'string' ? details.code : 'API_REQUEST_FAILED',
        typeof details.message === 'string' ? details.message : `HTTP ${response.status}`,
        response.headers.get('x-request-id'),
        body,
      );
    }
    return body as T;
  }
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const responseType = response.headers.get('content-type') ?? '';
  if (/^application\/(?:[a-z0-9._-]+\+)?json\b/i.test(responseType)) {
    return response.json();
  }
  return response.text();
}

function toProblemDetails(
  response: Response,
  body: unknown,
): PartnerProblemDetails {
  const value = isRecord(body) ? body : {};
  return {
    type:
      typeof value.type === 'string'
        ? value.type
        : `https://restaurant-os.dev/problems/http-${response.status}`,
    title:
      typeof value.title === 'string' ? value.title : `HTTP ${response.status}`,
    status:
      typeof value.status === 'number' ? value.status : response.status,
    detail:
      typeof value.detail === 'string'
        ? value.detail
        : typeof body === 'string' && body
          ? body
          : `HTTP ${response.status}`,
    ...(typeof value.instance === 'string'
      ? { instance: value.instance }
      : {}),
    ...(typeof value.requestId === 'string'
      ? { requestId: value.requestId }
      : response.headers.get('x-request-id')
        ? { requestId: response.headers.get('x-request-id')! }
        : {}),
    ...(typeof value.code === 'string' ? { code: value.code } : {}),
    ...(typeof value.limit === 'number' || value.limit === null
      ? { limit: value.limit as number | null }
      : {}),
    ...(typeof value.remaining === 'number' || value.remaining === null
      ? { remaining: value.remaining as number | null }
      : {}),
  };
}

function normalizeApiBaseUrl(
  value: string,
  allowInsecureLocalhost: boolean,
): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('Partner API baseUrl is invalid.');
  }
  const localHostname = ['localhost', '127.0.0.1', '[::1]'].includes(
    url.hostname.toLowerCase(),
  );
  if (
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        allowInsecureLocalhost &&
        localHostname
      )) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new TypeError('Partner API baseUrl is unsafe.');
  }
  return url.toString().replace(/\/+$/, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const FORBIDDEN_PARTNER_HEADERS = new Set([
  'authorization',
  'connection',
  'content-length',
  'cookie',
  'host',
  'proxy-authorization',
  'set-cookie',
  'transfer-encoding',
  'x-api-key',
]);

function sanitizePartnerHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> {
  if (!headers) return {};
  const safe: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const normalized = name.toLowerCase();
    if (
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ||
      FORBIDDEN_PARTNER_HEADERS.has(normalized) ||
      /[\r\n]/.test(value)
    ) {
      throw new TypeError(`Partner API default header is unsafe: ${name}`);
    }
    safe[name] = value;
  }
  return safe;
}
import type {
  PartnerBranch,
  PartnerOrder,
  PartnerPage,
  PartnerPageQuery,
  PartnerPayment,
  PartnerProblemDetails,
  PartnerProduct,
} from '@restaurant-os/contracts';

export type {
  PartnerBranch,
  PartnerOrder,
  PartnerOrderItem,
  PartnerPage,
  PartnerPageQuery,
  PartnerPayment,
  PartnerProblemDetails,
  PartnerProduct,
} from '@restaurant-os/contracts';
