import { Inject, Injectable, Optional } from '@nestjs/common';
import type { ProviderCommandType } from '@prisma/client';
import type {
  CanonicalPage,
  CanonicalRecord,
} from '../contracts/canonical-contract';
import {
  INTEGRATION_HTTP_TRANSPORT,
  INTEGRATION_SECRET_RESOLVER,
  IntegrationAdapterError,
  commandOutcomeFromError,
  type AdapterContext,
  type AdapterHealth,
  type AdapterWebhookRequest,
  type AdapterWebhookResult,
  type HttpResponse,
  type IntegrationAdapter,
  type IntegrationHttpTransport,
  type IntegrationSecretResolver,
  type PullRequest,
} from '../contracts/integration-adapter';
import type { IntegrationProviderManifest } from '../contracts/integration-provider-manifest';
import type { CommandOutcome } from '../provider-command-journal';
import { FetchHttpTransport } from './fetch-http.transport';
import {
  NINETYNINE_FOOD_CANCEL_REASON_IDS,
  NINETYNINE_FOOD_PROVIDER,
  NINETYNINE_FOOD_SIGNATURE_HEADER,
  ninetyNineFoodWebhookSignatureMatches,
  normalizeNinetyNineFoodEvent,
} from './ninetynine-food.protocol';

/**
 * Adapter da 99Food (plataforma aberta DiDi Food) — ETAPA 2 de 4.
 *
 * O QUE ELE FAZ HOJE: autentica o webhook, transforma `orderNew` e os eventos
 * de status em registro canonico de pedido (ESPELHO), mantem o `auth_token`
 * por loja e sabe mandar confirmar, cancelar, pronto e entregue.
 *
 * O QUE ELE NAO FAZ, de proposito: o pedido da 99Food ainda NAO vira venda
 * (comanda, estoque, conta). A materializacao do kernel grava origem iFood
 * fixa e le campos do iFood; ligar isso para um segundo canal e a etapa 3, e
 * ate la a matriz de autoridade recusa `RESTAURANT_OS_SOR` para este provider
 * (ver `integration-authority-policy.service.ts`).
 *
 * ISOLAMENTO DO IFOOD: este arquivo nao importa nada do adapter do iFood e
 * nao compartilha cache, token nem contador com ele. Em producao o sync
 * ignora todo provider que nao seja `ifood` (`integration-sync.service.ts`),
 * entao este adapter so trabalha em ambiente de homologacao.
 *
 * Fonte: `swagger.yaml` da plataforma e o portal `developer-food.99app.com`,
 * lidos em 12/11/2026. Marcado NAO CONFIRMADO o que so a sonda no sandbox diz.
 */

const NINETYNINE_FOOD_BASE_URL = 'https://openapi.didi-food.com';

const PATH = {
  tokenGet: '/v1/auth/authtoken/get',
  tokenRefresh: '/v1/auth/authtoken/refresh',
  orderDetail: '/v1/order/order/detail',
  orderConfirm: '/v1/order/order/confirm',
  orderCancel: '/v1/order/order/cancel',
  orderReady: '/v1/order/order/ready',
  orderDelivered: '/v1/order/order/delivered',
} as const;

/**
 * `errno` de token recusado (fluxograma "Token expire refresh process" do
 * portal). E o unico erro em que repetir a chamada depois de renovar o token
 * e seguro: a 99Food recusou na porta, nada foi processado.
 */
const ERRNO_AUTH_TOKEN_INVALID = 10100;

/** Renova antes de vencer: um token que vence no meio do confirm perde o pedido. */
const TOKEN_REFRESH_MARGIN_MS = 10 * 60_000;

/**
 * Evento -> status canonico. O vocabulario e o MESMO que o adapter do iFood
 * emite (`PLACED`, `CONFIRMED`, `READY`, `CONCLUDED`, `CANCELLED`), porque e
 * ele que o resto do kernel entende.
 *
 * A fonte e o TIPO do evento, nao o `status` numerico do pedido: a tabela de
 * codigos (100 = novo, no exemplo) nao esta na documentacao lida. NAO
 * CONFIRMADO o significado dos demais codigos.
 */
const STATUS_BY_EVENT: Readonly<Record<string, string>> = {
  orderNew: 'PLACED',
  orderConfirm: 'CONFIRMED',
  orderReady: 'READY',
  orderFinish: 'CONCLUDED',
  orderCancel: 'CANCELLED',
};

const MAX_ITEMS = 100;
const MAX_OPTIONS = 60;
const MAX_OPTION_DEPTH = 6;

type Credentials = { appId: string; appSecret: string; appShopId: string };

type CachedToken = { token: string; expiresAtMs: number };

type ApiResult =
  | { kind: 'OK'; data: unknown }
  | { kind: 'API_ERROR'; errno: number; errmsg: string }
  | { kind: 'HTTP_ERROR'; status: number }
  | { kind: 'UNREADABLE'; status: number };

const commandType = (name: string) => name as unknown as ProviderCommandType;

@Injectable()
export class NinetyNineFoodAdapter implements IntegrationAdapter {
  readonly provider = NINETYNINE_FOOD_PROVIDER;
  readonly contractVersion = 1;
  readonly mode = 'READ_ONLY' as const;

  /**
   * Um stream so, e DELTA sem baseline: a 99Food entrega pedido por webhook e
   * nao tem endpoint de listagem. O `pull` existe porque o registro exige ao
   * menos um stream, e devolve pagina vazia sem tocar a rede — sem baseline,
   * pagina vazia nunca vira "a fonte esvaziou".
   */
  readonly streams = ['orders'] as const;
  readonly baselineStreams = [] as const;
  readonly streamContracts = [
    { stream: 'orders', mode: 'DELTA', entityTypes: ['ORDER'] },
  ] as const;

  readonly supportedCommands = [
    commandType('ACCEPT_ORDER'),
    commandType('REQUEST_CANCELLATION'),
    commandType('READY_TO_PICKUP'),
    commandType('CONCLUDE_ORDER'),
  ] as const;

  readonly manifest: IntegrationProviderManifest = {
    displayName: '99Food',
    // So o que existe de verdade nesta etapa. `store` e `catalog` entram
    // quando abrir/fechar loja e envio de cardapio forem escritos.
    capabilities: ['orders', 'activity', 'health', 'settings'],
    setupSchema: {
      version: 1,
      fields: [
        {
          // A chave e `merchantId` porque e por ela que o kernel acha a
          // conexao dona de um evento e torna o `externalId` unico. Para a
          // 99Food o valor e o AppShopID: o ID da loja no NOSSO sistema, o
          // mesmo cadastrado no portal deles.
          key: 'merchantId',
          label: 'AppShopID (ID da loja cadastrado na 99Food)',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'appId',
          label: 'APP ID',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'appSecret',
          label: 'Secret do aplicativo',
          type: 'secret',
          required: true,
          configTarget: 'secret',
        },
      ],
    },
  };

  private readonly tokens = new Map<string, CachedToken>();

  constructor(
    @Optional()
    @Inject(INTEGRATION_SECRET_RESOLVER)
    private readonly secrets?: IntegrationSecretResolver,
    @Optional()
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly configuredHttp?: IntegrationHttpTransport,
    /** Relogio injetavel: o vencimento do token se prova sem `sleep`. */
    @Optional()
    private readonly now: () => number = () => Date.now(),
  ) {}

  async testConnection(context: AdapterContext): Promise<AdapterHealth> {
    try {
      await this.authToken(context, { forceRefresh: false });
      return { ok: true, code: 'NINETYNINE_FOOD_TOKEN_OK' };
    } catch (error) {
      return {
        ok: false,
        code:
          error instanceof IntegrationAdapterError
            ? error.code
            : 'NINETYNINE_FOOD_UNAVAILABLE',
      };
    }
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- contrato async
  async pull(
    _context: AdapterContext,
    request: PullRequest,
  ): Promise<CanonicalPage> {
    if (request.stream !== 'orders') {
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_STREAM_UNSUPPORTED',
        `Stream nao suportado: ${request.stream}.`,
      );
    }
    return { records: [], nextCursor: null };
  }

  /**
   * Evento ja autenticado -> registros canonicos.
   *
   * `orderNew` traz o pedido inteiro no corpo: vira registro sem ir a rede.
   * Os eventos de status trazem so o `order_id`, entao o detalhe e relido —
   * um UPSERT so com o status apagaria do espelho os valores do pedido.
   *
   * Tipo que este parser nao interpreta (pedido de cancelamento ou de
   * reembolso do cliente, cancelamento parcial, status de entrega, tipo novo)
   * devolve lista vazia: o corpo ja esta gravado no recibo do webhook, entao
   * nada se perde, e inventar um status para eles sobrescreveria o espelho.
   */
  async handleWebhook(
    context: AdapterContext,
    request: AdapterWebhookRequest,
  ): Promise<AdapterWebhookResult> {
    const event = normalizeNinetyNineFoodEvent(request.body);
    const status = event.type ? STATUS_BY_EVENT[event.type] : undefined;
    if (!status || !event.orderId) return { records: [] };

    const embedded = orderInfoOf(event.data);
    const info =
      event.type === 'orderNew' && embedded
        ? embedded
        : await this.fetchOrderInfo(context, event.orderId);
    return {
      records: [
        orderRecord({
          orderId: event.orderId,
          status,
          eventType: event.type ?? 'unknown',
          eventTimestamp: event.timestamp,
          info,
        }),
      ],
    };
  }

  /**
   * O webhook veio da 99Food? MD5(corpo cru + app_secret) contra o header
   * `didi-header-sign`. Credencial ilegivel nao autoriza ninguem, e a resposta
   * nunca diz por que recusou.
   */
  async verifyWebhookSignature(
    context: AdapterContext,
    input: {
      rawBody: string | Buffer | Uint8Array;
      signature?: string | null;
      headers?: Record<string, string | string[] | undefined>;
    },
  ): Promise<boolean> {
    const header = input.headers?.[NINETYNINE_FOOD_SIGNATURE_HEADER];
    const signature =
      input.signature ?? (typeof header === 'string' ? header : null);
    if (!signature) return false;
    let appSecret: string;
    try {
      ({ appSecret } = await this.resolveCredentials(context));
    } catch {
      return false;
    }
    return ninetyNineFoodWebhookSignatureMatches(
      input.rawBody,
      signature,
      appSecret,
    );
  }

  async sendCommand(
    context: AdapterContext,
    command: {
      type: ProviderCommandType;
      externalId: string;
      idempotencyKey: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<CommandOutcome> {
    const type = command.type as string;
    if (!/^[0-9]{1,32}$/.test(command.externalId)) {
      return {
        kind: 'PERMANENT',
        error: 'NINETYNINE_FOOD_ORDER_ID_INVALID: order_id nao numerico.',
      };
    }
    try {
      switch (type) {
        case 'ACCEPT_ORDER':
          return await this.orderCommand(context, 'POST', PATH.orderConfirm, {
            order_id: rawInteger(command.externalId),
          });
        case 'REQUEST_CANCELLATION': {
          const reasonId = cancelReasonId(command.payload);
          if (reasonId === null) {
            return {
              kind: 'PERMANENT',
              error:
                'NINETYNINE_FOOD_CANCEL_REASON_REQUIRED: reason_id fora da lista aceita pela 99Food.',
            };
          }
          return await this.orderCommand(context, 'POST', PATH.orderCancel, {
            order_id: rawInteger(command.externalId),
            reason_id: reasonId,
            reason: cancelReasonText(command.payload),
          });
        }
        case 'READY_TO_PICKUP':
          return await this.orderCommand(context, 'GET', PATH.orderReady, {
            order_id: rawInteger(command.externalId),
          });
        case 'CONCLUDE_ORDER':
          // So vale para pedido com entrega da loja ("Only used for
          // self-delivery orders"); com entrega da plataforma a 99Food recusa
          // e a recusa volta como PERMANENT, com o motivo dela.
          return await this.orderCommand(context, 'GET', PATH.orderDelivered, {
            order_id: rawInteger(command.externalId),
          });
        default:
          return {
            kind: 'PERMANENT',
            error: `NINETYNINE_FOOD_COMMAND_UNSUPPORTED: ${type}.`,
          };
      }
    } catch (error) {
      return commandOutcomeFromError(
        error,
        'Falha ao enviar comando para a 99Food.',
      );
    }
  }

  // ===== chamadas autenticadas por loja =====

  /**
   * Uma chamada de pedido, com UMA repeticao quando a 99Food recusa o token.
   *
   * A repeticao so acontece no `errno` de token invalido: e recusa na porta,
   * entao nada foi processado e reenviar nao duplica efeito. Qualquer outro
   * desfecho e devolvido como esta.
   */
  private async orderCommand(
    context: AdapterContext,
    method: 'GET' | 'POST',
    path: string,
    params: Record<string, RawInteger | string | number | null>,
  ): Promise<CommandOutcome> {
    let result = await this.authedCall(context, method, path, params, false);
    if (isTokenRejected(result)) {
      result = await this.authedCall(context, method, path, params, true);
    }
    switch (result.kind) {
      case 'OK':
        return { kind: 'SUCCESS' };
      case 'API_ERROR':
        return {
          kind: 'PERMANENT',
          error: `NINETYNINE_FOOD_ERRNO_${result.errno}: ${result.errmsg}`,
        };
      case 'HTTP_ERROR':
        // 5xx e 429 sao recusa na porta. 4xx e recusa definitiva.
        return result.status >= 500 || result.status === 429
          ? {
              kind: 'TRANSIENT',
              error: `NINETYNINE_FOOD_HTTP_${result.status}`,
            }
          : {
              kind: 'PERMANENT',
              error: `NINETYNINE_FOOD_HTTP_${result.status}`,
            };
      case 'UNREADABLE':
        // 2xx sem `errno` legivel: a chamada PODE ter sido processada.
        return {
          kind: 'UNKNOWN',
          error: 'NINETYNINE_FOOD_RESPONSE_UNREADABLE',
        };
    }
  }

  private async fetchOrderInfo(
    context: AdapterContext,
    orderId: string,
  ): Promise<Record<string, unknown>> {
    const params = { order_id: rawInteger(orderId) };
    let result = await this.authedCall(
      context,
      'GET',
      PATH.orderDetail,
      params,
      false,
    );
    if (isTokenRejected(result)) {
      result = await this.authedCall(
        context,
        'GET',
        PATH.orderDetail,
        params,
        true,
      );
    }
    if (result.kind === 'OK') {
      const info = orderInfoOf(result.data);
      if (info) return info;
    }
    // Retentavel: o processador do recibo reagenda. Recusa definitiva da
    // 99Food (`errno`) nao melhora com repeticao e fica como falha do recibo.
    throw new IntegrationAdapterError(
      'NINETYNINE_FOOD_ORDER_DETAIL_UNAVAILABLE',
      `Detalhe do pedido ${orderId} indisponivel (${describeResult(result)}).`,
      result.kind !== 'API_ERROR',
    );
  }

  private async authedCall(
    context: AdapterContext,
    method: 'GET' | 'POST',
    path: string,
    params: Record<string, RawInteger | string | number | null>,
    forceRefresh: boolean,
  ): Promise<ApiResult> {
    const authToken = await this.authToken(context, { forceRefresh });
    const all = { auth_token: authToken, ...params };
    const response =
      method === 'GET'
        ? await this.http().request({
            method,
            url: `${NINETYNINE_FOOD_BASE_URL}${path}?${queryString(all)}`,
          })
        : await this.http().request({
            method,
            url: `${NINETYNINE_FOOD_BASE_URL}${path}`,
            headers: { 'Content-Type': 'application/json' },
            body: jsonBody(all),
          });
    return readApiResult(response);
  }

  // ===== token por loja =====

  /**
   * `auth_token` da loja, com cache em memoria ate perto do vencimento.
   *
   * O fluxo e o do portal: `get` devolve o token vigente; sem token ou com
   * token vencido, `refresh` gera um novo e um segundo `get` o le. O
   * `refresh` INVALIDA o token anterior, entao so e chamado quando o `get`
   * prova que nao ha token usavel, ou quando a 99Food recusou o que tinhamos.
   */
  private async authToken(
    context: AdapterContext,
    options: { forceRefresh: boolean },
  ): Promise<string> {
    const credentials = await this.resolveCredentials(context);
    const key = `${context.tenantId}:${context.branchId}:${context.connectionId}:${credentials.appId}:${credentials.appShopId}`;
    const cached = this.tokens.get(key);
    if (
      !options.forceRefresh &&
      cached &&
      cached.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > this.now()
    ) {
      return cached.token;
    }
    this.tokens.delete(key);

    let fresh = options.forceRefresh ? null : await this.readToken(credentials);
    if (!fresh || fresh.expiresAtMs - TOKEN_REFRESH_MARGIN_MS <= this.now()) {
      await this.refreshToken(credentials);
      fresh = await this.readToken(credentials);
    }
    if (!fresh) {
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_TOKEN_UNAVAILABLE',
        'A 99Food nao devolveu auth_token para esta loja.',
        true,
      );
    }
    this.tokens.set(key, fresh);
    return fresh.token;
  }

  private async readToken(
    credentials: Credentials,
  ): Promise<CachedToken | null> {
    const result = readApiResult(
      await this.http().request({
        method: 'GET',
        url: `${NINETYNINE_FOOD_BASE_URL}${PATH.tokenGet}?${credentialQuery(credentials)}`,
      }),
    );
    if (result.kind !== 'OK') {
      if (result.kind === 'API_ERROR') return null;
      throw tokenEndpointError(result);
    }
    const data = asRecord(result.data);
    const token = typeof data?.auth_token === 'string' ? data.auth_token : '';
    if (!token) return null;
    return {
      token,
      expiresAtMs: epochToMs(data?.token_expiration_time, this.now()),
    };
  }

  private async refreshToken(credentials: Credentials): Promise<void> {
    const result = readApiResult(
      await this.http().request({
        method: 'GET',
        url: `${NINETYNINE_FOOD_BASE_URL}${PATH.tokenRefresh}?${credentialQuery(credentials)}`,
      }),
    );
    if (result.kind === 'OK') return;
    if (result.kind === 'API_ERROR') {
      // Segredo errado, loja nao vinculada ao app: repetir nao resolve.
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_CREDENTIALS_REFUSED',
        `A 99Food recusou as credenciais da loja (errno ${result.errno}).`,
      );
    }
    throw tokenEndpointError(result);
  }

  private async resolveCredentials(
    context: AdapterContext,
  ): Promise<Credentials> {
    if (!this.secrets || !context.secretRef) {
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_CREDENTIALS_DISABLED',
        'Credenciais da 99Food nao foram configuradas.',
      );
    }
    const rawSecret = await this.secrets.resolve(context.secretRef, {
      tenantId: context.tenantId,
      branchId: context.branchId,
      provider: this.provider,
    });
    const credentials = readCredentials(rawSecret, context.config);
    if (!credentials) {
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_SECRET_INVALID',
        'APP ID, secret ou AppShopID da 99Food ausentes.',
      );
    }
    return credentials;
  }

  private http(): IntegrationHttpTransport {
    return this.configuredHttp ?? new FetchHttpTransport();
  }
}

// ===== funcoes puras =====

/**
 * Inteiro de 64 bits que precisa ir ao fio como NUMERO JSON sem passar por
 * `number` do JavaScript. `JSON.stringify` nao sabe escrever isso; o corpo e
 * montado a mao por `jsonBody`, que escreve os digitos crus.
 */
type RawInteger = { readonly rawInteger: string };

function rawInteger(digits: string): RawInteger {
  return { rawInteger: digits };
}

function isRawInteger(value: unknown): value is RawInteger {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as RawInteger).rawInteger === 'string' &&
    /^[0-9]{1,32}$/.test((value as RawInteger).rawInteger)
  );
}

/** Corpo JSON de um objeto raso, com `RawInteger` escrito como numero. */
export function jsonBody(
  params: Record<string, RawInteger | string | number | null>,
): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    parts.push(
      `${JSON.stringify(key)}:${isRawInteger(value) ? value.rawInteger : JSON.stringify(value)}`,
    );
  }
  return `{${parts.join(',')}}`;
}

function queryString(
  params: Record<string, RawInteger | string | number | null>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    query.set(key, isRawInteger(value) ? value.rawInteger : String(value));
  }
  return query.toString();
}

function credentialQuery(credentials: Credentials): string {
  return new URLSearchParams({
    app_id: credentials.appId,
    app_secret: credentials.appSecret,
    app_shop_id: credentials.appShopId,
  }).toString();
}

/**
 * Le a resposta padrao da 99Food (`errno`/`errmsg`/`data`).
 *
 * Um 200 so e sucesso com `errno === 0`: a API responde 200 tambem para
 * recusa de negocio, e tratar o status HTTP como veredito faria um confirm
 * recusado parecer aceito.
 */
function readApiResult(response: HttpResponse): ApiResult {
  if (response.status < 200 || response.status >= 300) {
    return { kind: 'HTTP_ERROR', status: response.status };
  }
  const body = asRecord(response.body);
  const errno = body?.errno;
  if (typeof errno !== 'number' || !Number.isInteger(errno)) {
    return { kind: 'UNREADABLE', status: response.status };
  }
  if (errno !== 0) {
    return {
      kind: 'API_ERROR',
      errno,
      // So o texto curto deles; nunca o corpo, que pode ecoar o token.
      errmsg:
        typeof body?.errmsg === 'string' ? body.errmsg.slice(0, 200) : 'erro',
    };
  }
  return { kind: 'OK', data: body?.data ?? null };
}

function isTokenRejected(result: ApiResult): boolean {
  return (
    result.kind === 'API_ERROR' && result.errno === ERRNO_AUTH_TOKEN_INVALID
  );
}

function describeResult(result: ApiResult): string {
  switch (result.kind) {
    case 'OK':
      return 'sem dados do pedido';
    case 'API_ERROR':
      return `errno ${result.errno}`;
    case 'HTTP_ERROR':
      return `HTTP ${result.status}`;
    case 'UNREADABLE':
      return 'resposta ilegivel';
  }
}

function tokenEndpointError(
  result: Exclude<ApiResult, { kind: 'OK' } | { kind: 'API_ERROR' }>,
) {
  return new IntegrationAdapterError(
    'NINETYNINE_FOOD_TOKEN_ENDPOINT_UNAVAILABLE',
    `Endpoint de token da 99Food indisponivel (${describeResult(result)}).`,
    true,
  );
}

/**
 * `token_expiration_time` em ms. NAO CONFIRMADO se vem em segundos ou em
 * milissegundos; valor abaixo de 1e12 e lido como segundos. Ausente ou
 * invalido vira "ja vencido", que forca a renovacao em vez de confiar num
 * token sem prazo conhecido.
 */
function epochToMs(value: unknown, nowMs: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return nowMs;
  }
  return value < 1e12 ? value * 1000 : value;
}

export function readCredentials(
  rawSecret: string,
  config: Record<string, unknown>,
): Credentials | null {
  let secret: Record<string, unknown> | null;
  try {
    secret = asRecord(JSON.parse(rawSecret) as unknown);
  } catch {
    secret = null;
  }
  // Segredo guardado como JSON (`{"appSecret": "..."}`) ou como texto puro.
  const appSecret =
    text(secret?.appSecret) ?? (secret ? null : text(rawSecret));
  const appId = idText(config.appId) ?? idText(secret?.appId);
  const appShopId = text(config.merchantId);
  return appSecret && appId && appShopId
    ? { appId, appSecret, appShopId }
    : null;
}

function cancelReasonId(payload?: Record<string, unknown>): number | null {
  const raw = payload?.reasonId ?? payload?.reason_id ?? payload?.code;
  const value = typeof raw === 'string' ? Number(raw) : raw;
  return typeof value === 'number' &&
    (NINETYNINE_FOOD_CANCEL_REASON_IDS as readonly number[]).includes(value)
    ? value
    : null;
}

function cancelReasonText(payload?: Record<string, unknown>): string | null {
  const value = text(payload?.reason) ?? text(payload?.details);
  return value ? value.slice(0, 255) : null;
}

/** `order_info` de um `data` de evento ou de detalhe (com ou sem invólucro). */
function orderInfoOf(data: unknown): Record<string, unknown> | null {
  const record = asRecord(data);
  if (!record) return null;
  const wrapped = asRecord(record.order_info);
  if (wrapped && Object.keys(wrapped).length > 1) return wrapped;
  // Detalhe sem invólucro: reconhecido por carregar campos de pedido.
  return 'order_items' in record || 'price' in record ? record : null;
}

/**
 * Pedido da 99Food -> registro canonico, no vocabulario de payload que o
 * kernel ja le do iFood (`totalCents`, `items[].externalRef`, `customerName`,
 * `deliveryAddress`...). Valores ja vem em CENTAVOS do lado deles.
 *
 * Campos cujo significado nao esta documentado (`pay_type`, `pay_method`,
 * `delivery_type`, `status` numerico) seguem crus em `providerFields`, sem
 * interpretacao: chutar "pago online" a partir de um codigo desconhecido e o
 * tipo de erro que so aparece no fechamento do caixa.
 */
export function orderRecord(input: {
  orderId: string;
  status: string;
  eventType: string;
  eventTimestamp: number | null;
  info: Record<string, unknown>;
}): CanonicalRecord {
  const { info } = input;
  const price = asRecord(info.price) ?? {};
  const address = asRecord(info.receive_address) ?? {};
  const items = Array.isArray(info.order_items) ? info.order_items : [];
  const orderIndex = scalar(info.order_index);
  const displayId =
    orderIndex === null ? null : String(orderIndex).slice(0, 60) || null;
  const createdAt = isoFromEpoch(info.create_time);

  return {
    entityType: 'ORDER',
    externalId: input.orderId,
    reference: displayId,
    operation: 'UPSERT',
    schemaVersion: 1,
    sourceUpdatedAt:
      isoFromEpoch(input.eventTimestamp) ?? createdAt ?? undefined,
    payload: {
      channel: '99FOOD',
      providerStatus: input.eventType,
      status: input.status,
      displayId,
      createdAt,
      totalCents: cents(price.real_price) ?? cents(price.order_price),
      subTotalCents: cents(price.order_price),
      deliveryFeeCents: cents(price.delivery_price),
      itemCount: items.length,
      customerName:
        text(address.name) ??
        text(
          [text(address.first_name), text(address.last_name)]
            .filter(Boolean)
            .join(' '),
        ),
      customerPhone: text(address.virtual_phone_number) ?? text(address.phone),
      pickupCode: text(info.pickup_code),
      orderObservations: text(info.remark),
      deliveryAddress: {
        formatted: text(address.poi_address),
        street: text(address.street_name),
        number: text(address.street_number) ?? text(address.house_number),
        complement: text(address.complement),
        neighborhood: text(address.district),
        city: text(address.city),
        state: text(address.state),
        postalCode: text(address.postalCode),
        reference: text(address.reference),
        latitude: coordinate(address.poi_lat, 90),
        longitude: coordinate(address.poi_lng, 180),
      },
      providerFields: {
        status: scalar(info.status),
        payType: scalar(info.pay_type),
        payMethod: scalar(info.pay_method),
        payChannel: scalar(info.pay_channel),
        changeForCents: cents(info.change_for),
        deliveryType: scalar(info.delivery_type),
        fulfillmentMode: scalar(info.fulfillment_mode),
        needCutlery: info.need_cutlery === true,
        realPayCents: cents(price.real_pay_price),
        customerNeedPayingCents: cents(price.customer_need_paying_money),
        itemsDiscountCents: cents(price.items_discount),
        deliveryDiscountCents: cents(price.delivery_discount),
      },
      items: items.slice(0, MAX_ITEMS).map((entry) => {
        const item = asRecord(entry) ?? {};
        return {
          // O codigo que o restaurante controla vem primeiro, como no iFood:
          // e por ele que o item casa com o produto local.
          externalRef: text(item.app_external_id) ?? text(item.app_item_id),
          name: text(item.name) ?? 'Item',
          quantity: positiveInteger(item.amount) ?? 1,
          unitPriceCents: cents(item.sku_price),
          optionsPriceCents: null,
          totalPriceCents: cents(item.total_price),
          observations: text(item.remark),
          options: flattenOptions(item.sub_item_list),
        };
      }),
    },
  };
}

function flattenOptions(list: unknown) {
  const flat: Array<{
    externalRef: string | null;
    name: string | null;
    quantity: number;
    unitPriceCents: number | null;
    groupName: string | null;
  }> = [];
  const walk = (entries: unknown, depth: number) => {
    if (!Array.isArray(entries) || depth > MAX_OPTION_DEPTH) return;
    for (const entry of entries) {
      if (flat.length >= MAX_OPTIONS) return;
      const option = asRecord(entry);
      if (!option) continue;
      flat.push({
        externalRef: text(option.app_external_id) ?? text(option.app_item_id),
        name: text(option.name),
        quantity: positiveInteger(option.amount) ?? 1,
        unitPriceCents: cents(option.sku_price),
        groupName: null,
      });
      walk(option.sub_item_list, depth + 1);
    }
  };
  walk(list, 0);
  return flat;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 500) : null;
}

function idText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  const candidate = text(value);
  return candidate && /^[0-9]{1,32}$/.test(candidate) ? candidate : null;
}

function scalar(value: unknown): string | number | null {
  return typeof value === 'number' || typeof value === 'string' ? value : null;
}

function cents(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function coordinate(value: unknown, limit: number): number | null {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    Math.abs(value) <= limit
    ? value
    : null;
}

/** Segundos desde a epoca -> ISO estrito (o contrato canonico exige). */
function isoFromEpoch(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const date = new Date(value < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
