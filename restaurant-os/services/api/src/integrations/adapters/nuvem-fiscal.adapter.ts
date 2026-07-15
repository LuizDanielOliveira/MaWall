import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  INTEGRATION_HTTP_TRANSPORT,
  INTEGRATION_SECRET_RESOLVER,
  IntegrationAdapterError,
  type AdapterContext,
  type IntegrationAdapter,
  type IntegrationHttpTransport,
  type IntegrationSecretResolver,
  type PullRequest,
} from '../contracts/integration-adapter';
import type { CanonicalRecord } from '../contracts/canonical-contract';
import { FetchHttpTransport } from './fetch-http.transport';

const TOKEN_URL = 'https://auth.nuvemfiscal.com.br/oauth/token';
const SANDBOX_URL = 'https://api.sandbox.nuvemfiscal.com.br';
const PRODUCTION_URL = 'https://api.nuvemfiscal.com.br';
const TOKEN_CACHE_SAFETY_MS = 30_000;
export const NUVEM_FISCAL_MAX_DOCUMENT_IDS = 1_000;

@Injectable()
export class NuvemFiscalAdapter implements IntegrationAdapter {
  readonly provider = 'nuvem-fiscal';
  readonly contractVersion = 1;
  readonly mode = 'SHADOW_READ_ONLY' as const;
  readonly streams = ['fiscal-documents'] as const;
  readonly baselineStreams = ['fiscal-documents'] as const;
  readonly streamContracts = [
    {
      stream: 'fiscal-documents',
      mode: 'SNAPSHOT',
      entityTypes: ['FISCAL_DOCUMENT'],
    },
  ] as const;
  private readonly tokenCache = new Map<
    string,
    { accessToken: string; expiresAt: number }
  >();
  private readonly tokenRequests = new Map<string, Promise<string>>();

  constructor(
    @Optional()
    @Inject(INTEGRATION_SECRET_RESOLVER)
    private readonly secrets?: IntegrationSecretResolver,
    @Optional()
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly configuredHttp?: IntegrationHttpTransport,
  ) {}

  async testConnection(context: AdapterContext) {
    const environment = this.environment(context);
    const documentIds = this.documentIds(context);
    const accessToken = await this.accessToken(context, true);
    const probe = documentIds[0]
      ? await this.queryDocument(
          context,
          documentIds[0],
          environment,
          accessToken,
          true,
        )
      : null;
    return {
      ok: true,
      code: 'NUVEM_FISCAL_AUTHENTICATED_READ_ONLY',
      details: {
        environment,
        adapterVersion: this.contractVersion,
        documentProbe:
          documentIds.length === 0 ? 'SKIPPED' : probe ? 'FOUND' : 'NOT_FOUND',
      },
    };
  }

  async pull(context: AdapterContext, request: PullRequest) {
    if (request.stream !== 'fiscal-documents') {
      throw new IntegrationAdapterError(
        'NUVEM_FISCAL_STREAM_UNSUPPORTED',
        'Somente o espelho de documentos fiscais esta habilitado.',
      );
    }
    const environment = this.environment(context);
    const documentIds = this.documentIds(context);
    const offset = request.cursor ? Number(request.cursor) : 0;
    const safeOffset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
    const selected = documentIds.slice(safeOffset, safeOffset + request.limit);
    const accessToken = await this.accessToken(context);
    const records = await mapWithConcurrency(selected, 5, (documentId) =>
      this.queryDocument(context, documentId, environment, accessToken, true),
    );
    const next = safeOffset + selected.length;
    return {
      records: records.filter(
        (record): record is CanonicalRecord => record !== null,
      ),
      nextCursor: next < documentIds.length ? String(next) : null,
      watermark: new Date().toISOString(),
    };
  }

  private async accessToken(context: AdapterContext, forceRefresh = false) {
    if (!this.secrets || !context.secretRef) {
      throw new IntegrationAdapterError(
        'NUVEM_FISCAL_CREDENTIALS_DISABLED',
        'Credenciais Nuvem Fiscal nao foram configuradas.',
      );
    }
    const cacheKey = this.tokenCacheKey(context);
    if (forceRefresh) this.tokenCache.delete(cacheKey);
    const cached = this.tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + TOKEN_CACHE_SAFETY_MS) {
      return cached.accessToken;
    }
    const inFlight = this.tokenRequests.get(cacheKey);
    if (inFlight) return inFlight;
    const request = this.requestAccessToken(context, cacheKey);
    this.tokenRequests.set(cacheKey, request);
    try {
      return await request;
    } finally {
      this.tokenRequests.delete(cacheKey);
    }
  }

  private async requestAccessToken(context: AdapterContext, cacheKey: string) {
    const rawSecret = await this.secrets!.resolve(context.secretRef!, {
      tenantId: context.tenantId,
      branchId: context.branchId,
      provider: this.provider,
    });
    const credentials = parseCredentials(rawSecret, context.config.clientId);
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      scope: 'nfce',
    });
    const response = await this.http().request({
      method: 'POST',
      url: TOKEN_URL,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      timeoutMs: 8_000,
    });
    const body = objectOrEmpty(response.body);
    if (
      response.status < 200 ||
      response.status >= 300 ||
      typeof body.access_token !== 'string' ||
      body.access_token.length < 1
    ) {
      throw new IntegrationAdapterError(
        'NUVEM_FISCAL_AUTH_FAILED',
        `OAuth Nuvem Fiscal recusado com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    const expiresIn = boundedExpiresIn(body.expires_in);
    this.tokenCache.set(cacheKey, {
      accessToken: body.access_token,
      expiresAt: Date.now() + expiresIn * 1_000,
    });
    return body.access_token;
  }

  private async queryDocument(
    context: AdapterContext,
    documentId: string,
    environment: 'sandbox' | 'production',
    accessToken: string,
    allowTokenRefresh: boolean,
  ): Promise<CanonicalRecord | null> {
    const response = await this.http().request({
      method: 'GET',
      url: `${SANDBOX_URL}/nfce/${encodeURIComponent(documentId)}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      timeoutMs: 10_000,
    });
    if (response.status === 401 || response.status === 403) {
      this.evictAccessToken(context, accessToken);
      if (allowTokenRefresh) {
        const refreshedToken = await this.accessToken(context);
        return this.queryDocument(
          context,
          documentId,
          environment,
          refreshedToken,
          false,
        );
      }
      throw new IntegrationAdapterError(
        'NUVEM_FISCAL_AUTH_FAILED',
        `A credencial Nuvem Fiscal foi recusada com HTTP ${response.status}.`,
      );
    }
    if (response.status === 404) return null;
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'NUVEM_FISCAL_QUERY_FAILED',
        `Consulta NFC-e recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    return this.toCanonical(documentId, response.body, environment);
  }

  private tokenCacheKey(context: AdapterContext) {
    return `${context.connectionId}:${context.secretRef}:${firstText(context.config.clientId)}`;
  }

  private evictAccessToken(context: AdapterContext, rejectedToken: string) {
    const cacheKey = this.tokenCacheKey(context);
    const cached = this.tokenCache.get(cacheKey);
    if (cached?.accessToken === rejectedToken) this.tokenCache.delete(cacheKey);
  }

  private toCanonical(
    requestedDocumentId: string,
    body: unknown,
    environment: 'sandbox' | 'production',
  ): CanonicalRecord {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw invalidNuvemResponse('Resposta NFC-e nao e um objeto JSON.');
    }
    const document = body as Record<string, unknown>;
    const externalId = firstText(document.id).trim();
    if (!externalId || externalId !== requestedDocumentId) {
      throw invalidNuvemResponse(
        'O id retornado nao corresponde ao documento solicitado.',
      );
    }
    if (typeof document.status !== 'string' || !document.status.trim()) {
      throw invalidNuvemResponse('Status NFC-e ausente ou invalido.');
    }
    const providerStatus = document.status.trim().toLowerCase();
    const status = normalizeStatus(providerStatus);
    if (status === null) {
      throw invalidNuvemResponse('Status NFC-e nao reconhecido pelo contrato.');
    }
    const sourceUpdatedAt = optionalProviderIso(
      firstDefined(document.created_at, document.createdAt),
      'created_at',
    );
    const providerReference = firstDefined(
      document.referencia,
      document.reference,
      document.ref,
    );
    const reference =
      providerReference === undefined || providerReference === null
        ? requestedDocumentId
        : requiredText(providerReference, 'referencia', 191);
    const accessKey = optionalAccessKey(
      firstDefined(document.chave, document.access_key),
    );
    const series = optionalIntegerText(
      firstDefined(document.serie, document.series),
      'serie',
    );
    const number = optionalIntegerText(
      firstDefined(document.numero, document.number),
      'numero',
    );
    const totalCents = optionalCents(
      firstDefined(document.valor_total, document.total),
      'valor_total',
    );
    const issuedAt = optionalProviderIso(
      firstDefined(document.data_emissao, document.issued_at),
      'data_emissao',
    );
    const cancelledAt = optionalProviderIso(
      firstDefined(document.data_cancelamento, document.cancelled_at),
      'data_cancelamento',
    );
    if (
      status === 'AUTHORIZED' &&
      (!accessKey || totalCents === null || issuedAt === null)
    ) {
      throw invalidNuvemResponse(
        'NFC-e autorizada exige chave, data_emissao e valor_total validos.',
      );
    }
    return {
      entityType: 'FISCAL_DOCUMENT',
      externalId,
      reference,
      operation: 'UPSERT',
      schemaVersion: 1,
      sourceUpdatedAt,
      payload: {
        type: 'NFCE',
        status,
        providerStatus,
        environment,
        accessKey,
        series,
        number,
        totalCents,
        issuedAt,
        cancelledAt,
      },
    };
  }

  private documentIds(context: AdapterContext) {
    const value = context.config.documentIds;
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > NUVEM_FISCAL_MAX_DOCUMENT_IDS) {
      throw invalidNuvemConfig('Lista de IDs NFC-e invalida.');
    }
    const documentIds = value.map((entry) => {
      if (typeof entry !== 'string') {
        throw invalidNuvemConfig('ID NFC-e invalido.');
      }
      const documentId = entry.trim();
      if (!documentId || documentId.length > 191) {
        throw invalidNuvemConfig('ID NFC-e invalido.');
      }
      return documentId;
    });
    return [...new Set(documentIds)];
  }

  private environment(context: AdapterContext): 'sandbox' {
    if (context.config.environment === 'production') {
      throw new IntegrationAdapterError(
        'NUVEM_FISCAL_PRODUCTION_DISABLED',
        'Nuvem Fiscal permanece restrita ao sandbox nesta versao read-only.',
      );
    }
    if (
      context.config.environment !== undefined &&
      context.config.environment !== 'sandbox'
    ) {
      throw invalidNuvemConfig('Environment invalido.');
    }
    return 'sandbox';
  }

  private http() {
    return this.configuredHttp ?? new FetchHttpTransport();
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  operation: (item: T) => Promise<R>,
) {
  const output = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        output[index] = await operation(items[index]);
      }
    }),
  );
  return output;
}

function boundedExpiresIn(value: unknown) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(24 * 60 * 60, Math.max(1, Math.floor(seconds)))
    : 0;
}

function parseCredentials(rawSecret: string, configuredClientId: unknown) {
  let parsed: Record<string, unknown> = {};
  const encodedCredentials = rawSecret.trim().startsWith('{');
  if (encodedCredentials) {
    try {
      parsed = objectOrEmpty(JSON.parse(rawSecret));
    } catch {
      throw new IntegrationAdapterError(
        'NUVEM_FISCAL_SECRET_INVALID',
        'O segredo referenciado possui formato invalido.',
      );
    }
  }
  const clientId = firstText(
    parsed.clientId,
    parsed.client_id,
    configuredClientId,
  ).trim();
  const clientSecret = firstText(
    parsed.clientSecret,
    parsed.client_secret,
    encodedCredentials ? undefined : rawSecret,
  ).trim();
  if (
    clientId.length < 3 ||
    clientId.length > 191 ||
    !clientSecret ||
    clientSecret.length > 65_536
  ) {
    throw new IntegrationAdapterError(
      'NUVEM_FISCAL_SECRET_INVALID',
      'clientId/clientSecret ausentes.',
    );
  }
  return { clientId, clientSecret };
}

function invalidNuvemConfig(message: string) {
  return new IntegrationAdapterError(
    'INTEGRATION_PROVIDER_CONFIG_INVALID',
    message,
  );
}

function invalidNuvemResponse(message: string) {
  return new IntegrationAdapterError('NUVEM_FISCAL_RESPONSE_INVALID', message);
}

function objectOrEmpty(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function firstText(...values: unknown[]): string {
  return (
    values.find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    ) ?? ''
  );
}

function firstDefined(...values: unknown[]) {
  return values.find((value) => value !== undefined && value !== null);
}

function requiredText(value: unknown, field: string, max: number) {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.length < 1 ||
    value.length > max
  ) {
    throw invalidNuvemResponse(`${field} NFC-e invalido.`);
  }
  return value;
}

function optionalAccessKey(value: unknown) {
  if (value === undefined || value === null) return null;
  const accessKey = requiredText(value, 'chave', 44);
  if (!/^\d{44}$/.test(accessKey)) {
    throw invalidNuvemResponse('chave NFC-e invalida.');
  }
  return accessKey;
}

function optionalIntegerText(value: unknown, field: string) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value.toString();
  }
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) return value;
  throw invalidNuvemResponse(`${field} NFC-e invalido.`);
}

function optionalProviderIso(value: unknown, field: string) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value || value.length > 64) {
    throw invalidNuvemResponse(`${field} NFC-e invalido.`);
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw invalidNuvemResponse(`${field} NFC-e invalido.`);
  }
  return parsed.toISOString();
}

function optionalCents(value: unknown, field: string) {
  if (value === undefined || value === null) return null;
  if (
    (typeof value !== 'number' && typeof value !== 'string') ||
    (typeof value === 'string' && !/^\d{1,15}(?:\.\d{1,2})?$/.test(value))
  ) {
    throw invalidNuvemResponse(`${field} NFC-e invalido.`);
  }
  const numeric = Number(value);
  const exactCents = numeric * 100;
  const cents = Math.round(exactCents);
  if (
    !Number.isFinite(numeric) ||
    numeric < 0 ||
    !Number.isSafeInteger(cents) ||
    Math.abs(exactCents - cents) > 1e-6
  ) {
    throw invalidNuvemResponse(`${field} NFC-e invalido.`);
  }
  return cents;
}

function normalizeStatus(value: unknown) {
  const status = typeof value === 'string' ? value.toLowerCase() : '';
  if (['cancelado', 'cancelada', 'cancelled'].includes(status)) {
    return 'CANCELLED' as const;
  }
  if (['autorizado', 'autorizada', 'authorized'].includes(status)) {
    return 'AUTHORIZED' as const;
  }
  if (['denegado', 'denegada', 'denied'].includes(status)) {
    return 'DENIED' as const;
  }
  if (['rejeitado', 'rejeitada', 'rejected'].includes(status)) {
    return 'REJECTED' as const;
  }
  if (['processando', 'processing', 'pendente', 'pending'].includes(status)) {
    return 'PROCESSING' as const;
  }
  if (status === 'erro' || status === 'error') return 'UNKNOWN' as const;
  return null;
}

export const NUVEM_FISCAL_ENDPOINTS = {
  token: TOKEN_URL,
  sandbox: SANDBOX_URL,
  production: PRODUCTION_URL,
} as const;
