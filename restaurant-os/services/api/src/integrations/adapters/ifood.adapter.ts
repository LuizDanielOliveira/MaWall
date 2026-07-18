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

/**
 * M2 — espelho READ_ONLY de pedidos do iFood (Merchant API).
 *
 * Mesma arquitetura dos demais adapters: OAuth client_credentials com o
 * segredo fora do banco, transporte injetável (testável sem rede) e registros
 * canônicos ORDER. O stream usa o endpoint de polling de eventos do
 * marketplace; cada evento de pedido vira um GET de detalhes e um UPSERT
 * canônico. Confirmação de recebimento (acknowledgment) é um WRITE no
 * provedor e fica DESLIGADA nesta versão read-only — sem ack, eventos
 * reaparecem no polling e o UPSERT idempotente absorve a repetição.
 */

const IFOOD_BASE_URL = 'https://merchant-api.ifood.com.br';
const TOKEN_PATH = '/authentication/v1.0/oauth/token';
const EVENTS_PATH = '/events/v1.0/events:polling';
const ORDER_PATH = (id: string) => `/order/v1.0/orders/${id}`;
const MERCHANTS_PATH = '/merchant/v1.0/merchants';
const TOKEN_CACHE_SAFETY_MS = 30_000;
export const IFOOD_MAX_EVENTS_PER_PULL = 100;

const ORDER_EVENT_CODES = new Set([
  'PLC', // placed
  'CFM', // confirmed
  'RTP', // ready to pickup
  'DSP', // dispatched
  'CON', // concluded
  'CAN', // cancelled
]);

const STATUS_BY_CODE: Record<string, string> = {
  PLC: 'PLACED',
  CFM: 'CONFIRMED',
  RTP: 'READY',
  DSP: 'DISPATCHED',
  CON: 'CONCLUDED',
  CAN: 'CANCELLED',
};

@Injectable()
export class IfoodAdapter implements IntegrationAdapter {
  readonly provider = 'ifood';
  readonly contractVersion = 1;
  readonly mode = 'READ_ONLY' as const;
  readonly streams = ['orders'] as const;
  readonly baselineStreams = ['orders'] as const;
  // O registro de adapters e SNAPSHOT-first por construcao: todo baseline
  // reconcilia por instantaneo (registry valida no boot). O polling do iFood
  // e a fonte incremental; cada pull entrega o conjunto de pedidos com evento
  // pendente AGORA e sempre faz UPSERT — nunca aciona o caminho de baseline
  // com fonte esgotada que geraria tombstone (ver `pull`: cursor estavel).
  readonly streamContracts = [
    {
      stream: 'orders',
      mode: 'SNAPSHOT',
      entityTypes: ['ORDER'],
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
    const accessToken = await this.accessToken(context, true);
    const response = await this.http().request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${MERCHANTS_PATH}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_PROBE_FAILED',
        `Sondagem de merchants recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    const merchants = Array.isArray(response.body) ? response.body.length : 0;
    return {
      ok: true,
      code: 'IFOOD_AUTHENTICATED_READ_ONLY',
      details: { merchants, adapterVersion: this.contractVersion },
    };
  }

  async pull(context: AdapterContext, request: PullRequest) {
    if (request.stream !== 'orders') {
      throw new IntegrationAdapterError(
        'IFOOD_STREAM_UNSUPPORTED',
        'Somente o espelho de pedidos esta habilitado.',
      );
    }
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);

    const events = await this.pollEvents(accessToken, merchantId);
    const orderIds = [
      ...new Set(
        events
          .filter((event) => ORDER_EVENT_CODES.has(event.code))
          .map((event) => event.orderId)
          .filter((id): id is string => Boolean(id)),
      ),
    ].slice(0, Math.max(1, Math.min(request.limit, IFOOD_MAX_EVENTS_PER_PULL)));

    const records: CanonicalRecord[] = [];
    for (const orderId of orderIds) {
      const record = await this.fetchOrder(accessToken, orderId);
      if (record) records.push(record);
    }

    return {
      records,
      // Sem ack (read-only), o polling e a propria fonte incremental; cada
      // pull faz UPSERT dos pedidos com evento pendente. Na integracao real
      // com credenciais, o snapshot completo (listar pedidos ativos por
      // status) substitui o polling puro para reconciliar sem perdas.
      nextCursor: null,
      watermark: new Date().toISOString(),
    };
  }

  private async pollEvents(accessToken: string, merchantId: string) {
    const response = await this.http().request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${EVENTS_PATH}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-polling-merchants': merchantId,
      },
    });
    // 204 = sem eventos novos: pagina vazia, nunca erro.
    if (response.status === 204) return [];
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_EVENT_POLL_FAILED',
        `Polling de eventos recusado com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (!Array.isArray(response.body)) {
      throw new IntegrationAdapterError(
        'IFOOD_EVENTS_INVALID',
        'Resposta de eventos nao e uma lista.',
      );
    }
    return response.body.map((entry) => {
      const event = (entry ?? {}) as Record<string, unknown>;
      return {
        code: typeof event.code === 'string' ? event.code : '',
        orderId:
          typeof event.orderId === 'string'
            ? event.orderId
            : typeof event.order_id === 'string'
              ? event.order_id
              : null,
      };
    });
  }

  private async fetchOrder(
    accessToken: string,
    orderId: string,
  ): Promise<CanonicalRecord | null> {
    const response = await this.http().request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${ORDER_PATH(encodeURIComponent(orderId))}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404) return null;
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_ORDER_FETCH_FAILED',
        `Detalhe do pedido recusado com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    return this.toCanonical(orderId, response.body);
  }

  private toCanonical(orderId: string, body: unknown): CanonicalRecord {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new IntegrationAdapterError(
        'IFOOD_ORDER_INVALID',
        'Detalhe do pedido nao e um objeto JSON.',
      );
    }
    const order = body as Record<string, unknown>;
    const externalId =
      typeof order.id === 'string' && order.id.trim() ? order.id.trim() : null;
    if (!externalId || externalId !== orderId) {
      throw new IntegrationAdapterError(
        'IFOOD_ORDER_INVALID',
        'O id retornado nao corresponde ao pedido solicitado.',
      );
    }
    const displayId =
      typeof order.displayId === 'string' ? order.displayId : externalId;
    const createdAt =
      typeof order.createdAt === 'string' ? order.createdAt : null;
    const providerStatus =
      typeof order.orderStatus === 'string'
        ? order.orderStatus
        : typeof order.status === 'string'
          ? order.status
          : 'UNKNOWN';
    const items = Array.isArray(order.items) ? order.items : [];
    const totalCents = this.totalCents(order);

    return {
      entityType: 'ORDER',
      externalId,
      reference: displayId,
      operation: 'UPSERT',
      schemaVersion: 1,
      sourceUpdatedAt: createdAt,
      payload: {
        channel: 'IFOOD',
        providerStatus,
        status: STATUS_BY_CODE[providerStatus] ?? providerStatus,
        displayId,
        createdAt,
        totalCents,
        itemCount: items.length,
        items: items.slice(0, 100).map((entry) => {
          const item = (entry ?? {}) as Record<string, unknown>;
          return {
            name: typeof item.name === 'string' ? item.name : 'Item',
            quantity: Number(item.quantity) || 1,
            unitPriceCents: this.cents(item.unitPrice ?? item.price),
          };
        }),
      },
    };
  }

  private totalCents(order: Record<string, unknown>): number | null {
    const total = order.total as Record<string, unknown> | undefined;
    const candidate =
      total && typeof total === 'object' ? total.orderAmount : order.orderAmount;
    return this.cents(candidate);
  }

  private cents(value: unknown): number | null {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) return null;
    return Math.round(amount * 100);
  }

  private merchantId(context: AdapterContext): string {
    const merchantId =
      typeof context.config.merchantId === 'string'
        ? context.config.merchantId.trim()
        : '';
    if (!merchantId || merchantId.length > 191) {
      throw new IntegrationAdapterError(
        'IFOOD_CONFIG_INVALID',
        'merchantId do iFood ausente ou invalido na conexao.',
      );
    }
    return merchantId;
  }

  private tokenCacheKey(context: AdapterContext) {
    return `${context.connectionId}:${context.secretRef}`;
  }

  private async accessToken(context: AdapterContext, forceRefresh = false) {
    if (!this.secrets || !context.secretRef) {
      throw new IntegrationAdapterError(
        'IFOOD_CREDENTIALS_DISABLED',
        'Credenciais iFood nao foram configuradas.',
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
    let clientId = '';
    let clientSecret = '';
    if (rawSecret.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(rawSecret) as Record<string, unknown>;
        clientId =
          typeof parsed.clientId === 'string' ? parsed.clientId.trim() : '';
        clientSecret =
          typeof parsed.clientSecret === 'string'
            ? parsed.clientSecret.trim()
            : '';
      } catch {
        throw new IntegrationAdapterError(
          'IFOOD_SECRET_INVALID',
          'O segredo referenciado possui formato invalido.',
        );
      }
    } else {
      clientId =
        typeof context.config.clientId === 'string'
          ? context.config.clientId.trim()
          : '';
      clientSecret = rawSecret.trim();
    }
    if (!clientId || !clientSecret) {
      throw new IntegrationAdapterError(
        'IFOOD_SECRET_INVALID',
        'clientId/clientSecret do iFood ausentes.',
      );
    }

    const response = await this.http().request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${TOKEN_PATH}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grantType: 'client_credentials',
        clientId,
        clientSecret,
      }).toString(),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_AUTH_FAILED',
        `Autenticacao iFood recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    const bodyObject = (response.body ?? {}) as Record<string, unknown>;
    const accessToken =
      typeof bodyObject.accessToken === 'string'
        ? bodyObject.accessToken
        : typeof bodyObject.access_token === 'string'
          ? bodyObject.access_token
          : '';
    if (!accessToken) {
      throw new IntegrationAdapterError(
        'IFOOD_AUTH_INVALID',
        'Resposta de token sem accessToken.',
      );
    }
    const expiresIn = Number(bodyObject.expiresIn ?? bodyObject.expires_in);
    const boundedSeconds =
      Number.isFinite(expiresIn) && expiresIn > 0
        ? Math.min(6 * 60 * 60, Math.max(60, Math.floor(expiresIn)))
        : 60;
    this.tokenCache.set(this.tokenCacheKey(context), {
      accessToken,
      expiresAt: Date.now() + boundedSeconds * 1000,
    });
    return accessToken;
  }

  private http() {
    return this.configuredHttp ?? new FetchHttpTransport();
  }
}
