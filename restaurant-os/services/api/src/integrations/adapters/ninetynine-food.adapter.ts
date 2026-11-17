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
  NINETYNINE_FOOD_CANCEL_REASONS,
  NINETYNINE_FOOD_PROVIDER,
  NINETYNINE_FOOD_SIGNATURE_HEADER,
  ninetyNineFoodWebhookSignatureMatches,
  normalizeNinetyNineFoodEvent,
} from './ninetynine-food.protocol';
import { NINETYNINE_FOOD_DELIVERED_BY } from '../../orders/channel-origin';

/**
 * Adapter da 99Food (plataforma aberta DiDi Food).
 *
 * O QUE ELE FAZ: autentica o webhook, transforma `orderNew` e os eventos de
 * status em registro canonico de pedido, mantem o `auth_token` por loja e
 * sabe mandar confirmar, cancelar, pronto e entregue.
 *
 * VENDA (reescrito em 15/11/2026; o texto antigo dizia que o pedido da 99Food
 * ainda nao virava venda, o que deixou de valer no #543). O pedido vira venda
 * (comanda, estoque, conta) com origem propria (`NINETYNINE_FOOD`) quando a
 * matriz da conexao concede `RESTAURANT_OS_SOR`. A matriz so aceita isso com
 * `NINETYNINE_FOOD_ORDER_SALE_ENABLED` ligada, e em producao so com
 * `NINETYNINE_FOOD_PRODUCTION_ENABLED` tambem
 * (`assertProviderMaySellOrders`, `integration-authority-policy.service.ts`).
 * Fiscal e recusado sempre: a nota do marketplace e so a do iFood.
 *
 * PRONTO E SAIDA SAO A MESMA CHAMADA: `/v1/order/order/ready` serve ao pronto
 * da retirada e ao "saiu para entrega" da entrega propria (ver
 * `READY_TO_PICKUP` e `DISPATCH_ORDER` em `sendCommand`). Por isso, com
 * entregador DA 99Food, o confirmar do pronto (pronto pelo tempo) nunca manda
 * o comando sozinho: fica o "Avisar a 99Food" manual, ate medirmos o que a
 * 99Food faz com o aviso na entrega dela (`readySignalPlan`, linha 6).
 *
 * ISOLAMENTO DO IFOOD: este arquivo nao importa nada do adapter do iFood e
 * nao compartilha cache, token nem contador com ele. Em producao o sync so
 * trabalha com a 99Food quando `NINETYNINE_FOOD_PRODUCTION_ENABLED` esta
 * ligada (`ninetynine-food-production.ts`); desligada, como antes, so o
 * iFood roda em producao e este adapter fica para a homologacao.
 *
 * Fonte: `swagger.yaml` da plataforma e o portal `developer-food.99app.com`,
 * lidos em 12/11/2026. Marcado NAO CONFIRMADO o que so a sonda no sandbox diz.
 */

const NINETYNINE_FOOD_BASE_URL = 'https://openapi.didi-food.com';

/** `providerRef` do comando que a 99Food nao tem: nenhuma chamada saiu. */
const NO_CALL_START_PREPARATION =
  'sem-chamada:99food-nao-tem-inicio-de-preparo';

const PATH = {
  tokenGet: '/v1/auth/authtoken/get',
  tokenRefresh: '/v1/auth/authtoken/refresh',
  orderDetail: '/v1/order/order/detail',
  orderConfirm: '/v1/order/order/confirm',
  orderCancel: '/v1/order/order/cancel',
  orderReady: '/v1/order/order/ready',
  orderDelivered: '/v1/order/order/delivered',
  applyCancel: '/v1/order/apply/cancel',
  applyRefund: '/v1/order/apply/refund',
  shopDetail: '/v1/shop/shop/detail',
  shopSetStatus: '/v1/shop/shop/setStatus',
  shopApplySet: '/v1/shop/apply/set',
  menuUpload: '/v1/item/item/uploadV2',
  authorizationPage: '/v1/auth/authorizationpage/getUrl',
  menuTask: '/v1/item/item/getMenuTaskInfo',
  verifyDeliveryCode: '/v1/order/selfdelivery/verifyDeliveryCode',
} as const;

/**
 * `errno` de token recusado (fluxograma "Token expire refresh process" do
 * portal). E o unico erro em que repetir a chamada depois de renovar o token
 * e seguro: a 99Food recusou na porta, nada foi processado.
 */
const ERRNO_AUTH_TOKEN_INVALID = 10100;

/** Renova antes de vencer: um token que vence no meio do confirm perde o pedido. */
const TOKEN_REFRESH_MARGIN_MS = 10 * 60_000;

/** A 99Food permite 1 leitura por minuto da ficha da loja. */
const SHOP_DETAIL_TTL_MS = 60_000;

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
  | { kind: 'OK'; data: unknown; requestId: string | null }
  | {
      kind: 'API_ERROR';
      errno: number;
      errmsg: string;
      requestId: string | null;
    }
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
  /** A 99Food nao tem listagem de pedidos: nada de polling vazio a cada 30 s. */
  readonly webhookOnly = true;
  readonly baselineStreams = [] as const;
  readonly streamContracts = [
    { stream: 'orders', mode: 'DELTA', entityTypes: ['ORDER'] },
  ] as const;

  readonly supportedCommands = [
    commandType('ACCEPT_ORDER'),
    commandType('REQUEST_CANCELLATION'),
    // Resposta ao "cliente pediu para cancelar" (orderCancelApply): a 99Food
    // da 5 minutos e, sem resposta, RECUSA por padrao.
    commandType('ACCEPT_CONSUMER_CANCELLATION'),
    commandType('DENY_CONSUMER_CANCELLATION'),
    // O andamento do pedido (`channel-order-progress`) enfileira estes dois
    // para todo pedido de canal. Fora da lista eles ficavam PENDING para
    // sempre no diario — foi o que o primeiro pedido de teste mostrou.
    commandType('START_PREPARATION'),
    commandType('DISPATCH_ORDER'),
    commandType('READY_TO_PICKUP'),
    commandType('CONCLUDE_ORDER'),
  ] as const;

  readonly manifest: IntegrationProviderManifest = {
    displayName: '99Food',
    // `store`: estado da loja, fechar e reabrir (Set Store Status). O envio
    // do cardapio mora no painel da loja (envio inteiro, sem o fluxo de
    // publicacao do iFood), por isso nao declara `catalog`.
    capabilities: ['orders', 'store', 'activity', 'health', 'settings'],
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
  /**
   * Ficha da loja por conexao. A 99Food permite UMA leitura por minuto
   * (`/v1/shop/shop/detail`, tabela "API Rate Limit"); o painel pede estado,
   * ficha e pausas juntos. Leitura compartilhada, em voo unica.
   */
  private readonly shops = new Map<
    string,
    {
      at: number;
      shop?: Record<string, unknown>;
      pending?: Promise<Record<string, unknown>>;
    }
  >();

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

  /**
   * Motivos de cancelamento para o modal de recusa/cancelamento.
   *
   * Lista fixa porque a 99Food nao expoe uma por API (ver
   * `NINETYNINE_FOOD_CANCEL_REASONS`). Nenhuma chamada de rede.
   */
  fetchCancellationReasons(): Promise<
    Array<{ code: string; description: string }>
  > {
    return Promise.resolve(
      NINETYNINE_FOOD_CANCEL_REASONS.map((reason) => ({
        code: String(reason.id),
        description: reason.selfDeliveryOnly
          ? `${reason.description} (so entrega propria)`
          : reason.description,
      })),
    );
  }

  /**
   * Codigo de ENTREGA ditado pelo cliente (entrega propria). Com o codigo
   * certo a 99Food conclui o pedido (status 600) — quem chama nao manda
   * "entregue" em cima.
   *
   * Codigo errado volta como `errno` diferente de zero: e resposta, nao falha
   * (`valid: false`). Rede, porta ou corpo ilegivel LANCAM: inventar `false`
   * negaria uma entrega legitima na porta, e a rota ja transforma o erro em
   * "tente de novo".
   */
  async verifyDeliveryCode(
    context: AdapterContext,
    externalId: string,
    code: string,
  ): Promise<{ valid: boolean }> {
    const informed = typeof code === 'string' ? code.trim() : '';
    if (!/^[0-9]{1,32}$/.test(externalId) || !/^[0-9]{1,9}$/.test(informed)) {
      return { valid: false };
    }
    const params = {
      order_id: rawInteger(externalId),
      delivery_code: Number(informed),
    };
    let result = await this.authedCall(
      context,
      'POST',
      PATH.verifyDeliveryCode,
      params,
      false,
    );
    if (isTokenRejected(result)) {
      result = await this.authedCall(
        context,
        'POST',
        PATH.verifyDeliveryCode,
        params,
        true,
      );
    }
    if (result.kind === 'OK') return { valid: true };
    if (result.kind === 'API_ERROR') return { valid: false };
    throw new IntegrationAdapterError(
      'NINETYNINE_FOOD_DELIVERY_CODE_UNAVAILABLE',
      `Codigo de entrega do pedido ${externalId} nao conferido (${describeResult(result)}).`,
      true,
    );
  }

  /**
   * Resposta ao pedido de REEMBOLSO do cliente (orderRefundApply), que chega
   * como disputa (`channelEventsOf`). O `disputeId` e `pedido:apply_id`: a
   * rota de resposta so entrega o id da disputa, e a 99Food precisa dos dois.
   *
   * A 99Food reembolsa sozinha se a loja nao responder. Recusar exige motivo:
   * vai o "Other" da lista dela com o texto do operador.
   */
  async respondDispute(
    context: AdapterContext,
    disputeId: string,
    response:
      | { kind: 'ACCEPT' }
      | { kind: 'REJECT'; body?: Record<string, unknown> }
      | { kind: 'ALTERNATIVE'; body: Record<string, unknown> },
  ): Promise<{ ok: boolean; raw?: unknown }> {
    const match = /^([0-9]{1,32}):([0-9]{1,32})$/.exec(disputeId);
    if (!match) {
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_REFUND_ID_INVALID',
        'Disputa sem pedido e apply_id da 99Food.',
        false,
      );
    }
    if (response.kind === 'ALTERNATIVE') {
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_REFUND_NO_ALTERNATIVE',
        'A 99Food so aceita ou recusa o reembolso.',
        false,
      );
    }
    const agree = response.kind === 'ACCEPT';
    const custom =
      !agree && typeof response.body?.reason === 'string'
        ? response.body.reason.trim().slice(0, 255)
        : '';
    const outcome = await this.orderCommand(context, 'POST', PATH.applyRefund, {
      order_id: rawInteger(match[1]),
      apply_id: rawInteger(match[2]),
      agree: agree,
      ...(agree
        ? {}
        : {
            base_reason_id: REFUND_DENY_BASE_REASON_ID,
            base_reason: 'Other',
            custom_reason: custom || null,
          }),
    });
    if (outcome.kind === 'SUCCESS')
      return { ok: true, raw: outcome.providerRef };
    throw new IntegrationAdapterError(
      'NINETYNINE_FOOD_REFUND_RESPONSE_FAILED',
      outcome.error ?? 'A 99Food nao confirmou a resposta do reembolso.',
      outcome.kind === 'TRANSIENT' || outcome.kind === 'UNKNOWN',
    );
  }

  // ===== autorizacao da loja =====

  /**
   * Link de AUTOATENDIMENTO para a loja autorizar este aplicativo
   * (`/v1/auth/authorizationpage/getUrl`): o super-administrador da loja na
   * 99Food entra, escolhe a loja e autoriza. E o caminho que a 99Food
   * recomenda para sistema de loja; o vinculo em lote e restrito e so existe
   * em producao. Vai o AppShopID desta conexao, para a loja autorizada ja
   * nascer ligada a ela.
   */
  async authorizationUrl(context: AdapterContext): Promise<{ url: string }> {
    const { appId, appShopId } = await this.resolveCredentials(context);
    const result = readApiResult(
      await this.http().request({
        method: 'POST',
        url: `${NINETYNINE_FOOD_BASE_URL}${PATH.authorizationPage}`,
        headers: { 'Content-Type': 'application/json' },
        body: jsonBody({
          app_id: rawInteger(appId),
          app_shop_id: appShopId,
        }),
      }),
    );
    if (result.kind === 'OK') {
      const data = result.data;
      const url = typeof data === 'string' ? data : text(asRecord(data)?.url);
      if (url && /^https:\/\//.test(url)) return { url };
    }
    throw new IntegrationAdapterError(
      `NINETYNINE_FOOD_AUTHORIZATION_URL_${failureTag(result)}`,
      `A 99Food nao devolveu o link de autorizacao (${describeResult(result)}${result.kind === 'API_ERROR' ? `: ${result.errmsg}` : ''}).`,
      result.kind !== 'API_ERROR',
    );
  }

  // ===== cardapio =====

  /**
   * Envia o cardapio INTEIRO (uploadV2): a 99Food responde na hora com uma
   * tarefa e processa em segundo plano. O resultado se le em `menuTask`.
   */
  async uploadMenu(
    context: AdapterContext,
    menu: { menus: unknown[]; categories: unknown[]; items: unknown[] },
  ): Promise<{ taskId: string | null }> {
    const params = {
      menus: rawJson(menu.menus),
      categories: rawJson(menu.categories),
      items: rawJson(menu.items),
    };
    let result = await this.authedCall(
      context,
      'POST',
      PATH.menuUpload,
      params,
      false,
    );
    if (isTokenRejected(result)) {
      result = await this.authedCall(
        context,
        'POST',
        PATH.menuUpload,
        params,
        true,
      );
    }
    if (result.kind === 'OK') {
      return { taskId: menuTaskIdOf(result.data) };
    }
    throw new IntegrationAdapterError(
      'NINETYNINE_FOOD_MENU_UPLOAD_FAILED',
      `A 99Food nao aceitou o cardapio (${describeResult(result)}${result.kind === 'API_ERROR' ? `: ${result.errmsg}` : ''}).`,
      result.kind !== 'API_ERROR',
    );
  }

  /** Andamento da tarefa de envio: 0 esperando, 1 ok, 2 falhou, 3 vai repetir, 4 rodando. */
  async menuTask(
    context: AdapterContext,
    taskId: string,
  ): Promise<{ status: number | null; message: string | null; raw: unknown }> {
    let result = await this.authedCall(
      context,
      'GET',
      PATH.menuTask,
      { task_id: taskId },
      false,
    );
    if (isTokenRejected(result)) {
      result = await this.authedCall(
        context,
        'GET',
        PATH.menuTask,
        { task_id: taskId },
        true,
      );
    }
    if (result.kind === 'OK') {
      const data = asRecord(result.data) ?? {};
      return {
        status: typeof data.status === 'number' ? data.status : null,
        message: text(data.message),
        raw: data,
      };
    }
    throw new IntegrationAdapterError(
      'NINETYNINE_FOOD_MENU_TASK_UNAVAILABLE',
      `Andamento do cardapio indisponivel (${describeResult(result)}).`,
      result.kind !== 'API_ERROR',
    );
  }

  // ===== loja (painel "Loja" da integracao) =====

  /** Ficha da loja na 99Food. */
  async fetchMerchantDetails(context: AdapterContext): Promise<{
    id: string;
    name?: string | null;
    status?: string | null;
    address?: Record<string, unknown> | null;
  }> {
    const shop = await this.shopDetail(context);
    return {
      id: idText(shop.shop_id) ?? idText(shop.app_shop_id) ?? '',
      name: text(shop.name),
      status: shop.biz_status === 1 ? 'AVAILABLE' : 'UNAVAILABLE',
      address: text(shop.addr) ? { formattedAddress: text(shop.addr) } : null,
    };
  }

  /**
   * "A loja aceita pedido agora?" — uma operacao so (a 99Food nao separa
   * entrega de retirada). `biz_status` 1 = no ar; `sub_biz_status` diz o
   * detalhe (pausada, fechada no dia, bloqueada, sem entregador...).
   */
  async fetchMerchantStatus(context: AdapterContext): Promise<
    Array<{
      operation: string;
      state: string;
      available?: boolean | null;
      validations: Array<{ id: string; state: string; message?: string }>;
    }>
  > {
    const shop = await this.shopDetail(context);
    const online = shop.biz_status === 1;
    const sub =
      typeof shop.sub_biz_status === 'number' ? shop.sub_biz_status : null;
    const subLabel = sub === null ? null : (SUB_BIZ_STATUS_LABEL[sub] ?? null);
    const available = online && (sub === null || sub === 0 || sub === 1);
    return [
      {
        operation: 'DELIVERY',
        state: available ? 'OK' : 'CLOSED',
        available,
        validations: subLabel
          ? [
              {
                id: 'sub_biz_status',
                state: available ? 'OK' : 'CLOSED',
                message: subLabel,
              },
            ]
          : [],
      },
    ];
  }

  /**
   * A 99Food nao tem pausa com hora para acabar: a loja fechada por aqui
   * (`biz_status` 2) fica fechada ate alguem reabrir. A "pausa" listada e
   * esse estado, sem inicio nem fim.
   */
  async listInterruptions(context: AdapterContext): Promise<
    Array<{
      id: string;
      description: string | null;
      start: string | null;
      end: string | null;
    }>
  > {
    const shop = await this.shopDetail(context);
    if (shop.biz_status !== 2) return [];
    return [
      {
        id: NINETYNINE_FOOD_CLOSED_ID,
        description: 'Loja fechada na 99Food ate reabrir',
        start: null,
        end: null,
      },
    ];
  }

  /** Fecha a loja na 99Food AGORA. O fim pedido nao vale: ela nao reabre sozinha. */
  async createInterruption(context: AdapterContext): Promise<{ id: string }> {
    await this.shopWrite(context, PATH.shopSetStatus, {
      biz_status: 2,
      auto_switch: 1,
    });
    this.patchShop(context, false);
    return { id: NINETYNINE_FOOD_CLOSED_ID };
  }

  /** Reabre a loja: no ar, com a abertura automatica pelo horario ligada. */
  async deleteInterruption(
    context: AdapterContext,
    id: string,
  ): Promise<{ removed: boolean }> {
    if (id !== NINETYNINE_FOOD_CLOSED_ID) return { removed: false };
    await this.shopWrite(context, PATH.shopSetStatus, {
      biz_status: 1,
      auto_switch: 1,
    });
    this.patchShop(context, true);
    return { removed: true };
  }

  /**
   * Liga ou desliga o recebimento dos pedidos de CANCELAMENTO e REEMBOLSO do
   * cliente (`/v1/shop/apply/set`). Desligado (padrao da 99Food), quem
   * decide e o atendimento dela; ligado, chegam como orderCancelApply e
   * orderRefundApply e a loja responde pelo painel.
   */
  async setCustomerRequests(
    context: AdapterContext,
    input: { cancel: boolean; refund: boolean },
  ): Promise<void> {
    await this.shopWrite(context, PATH.shopApplySet, {
      receive_cancel_apply: input.cancel ? 1 : 0,
      receive_refund_apply: input.refund ? 1 : 0,
    });
  }

  private async shopDetail(
    context: AdapterContext,
  ): Promise<Record<string, unknown>> {
    const key = context.connectionId;
    const entry = this.shops.get(key);
    if (entry?.shop && this.now() - entry.at < SHOP_DETAIL_TTL_MS) {
      return entry.shop;
    }
    if (entry?.pending) return entry.pending;
    const pending = this.readShopDetail(context).then(
      (shop) => {
        this.shops.set(key, { at: this.now(), shop });
        return shop;
      },
      (error: unknown) => {
        // Limite da 99Food (errno 10005) com leitura anterior guardada: a
        // ultima ficha vale mais que nenhuma.
        const stale = this.shops.get(key)?.shop;
        if (
          stale &&
          error instanceof IntegrationAdapterError &&
          error.code.endsWith('ERRNO_10005')
        ) {
          this.shops.set(key, { at: entry?.at ?? 0, shop: stale });
          return stale;
        }
        this.shops.set(key, { at: entry?.at ?? 0, shop: stale });
        throw error;
      },
    );
    this.shops.set(key, { at: entry?.at ?? 0, shop: entry?.shop, pending });
    return pending;
  }

  /** Depois de fechar/reabrir: a ficha guardada passa a dizer o novo estado. */
  private patchShop(context: AdapterContext, open: boolean) {
    const entry = this.shops.get(context.connectionId);
    if (!entry?.shop) return;
    this.shops.set(context.connectionId, {
      at: entry.at,
      shop: {
        ...entry.shop,
        biz_status: open ? 1 : 2,
        sub_biz_status: open ? 1 : 3,
      },
    });
  }

  private async readShopDetail(
    context: AdapterContext,
  ): Promise<Record<string, unknown>> {
    let result = await this.authedCall(
      context,
      'GET',
      PATH.shopDetail,
      {},
      false,
    );
    if (isTokenRejected(result)) {
      result = await this.authedCall(context, 'GET', PATH.shopDetail, {}, true);
    }
    const shop = result.kind === 'OK' ? asRecord(result.data) : null;
    if (shop) return shop;
    // O codigo leva o motivo (errno, status HTTP, formato): e ele que o painel
    // mostra, e "indisponivel" sozinho nao deixa ninguem resolver.
    throw new IntegrationAdapterError(
      `NINETYNINE_FOOD_SHOP_UNAVAILABLE_${failureTag(result)}`,
      `Ficha da loja indisponivel (${describeResult(result)}).`,
      result.kind !== 'API_ERROR',
    );
  }

  private async shopWrite(
    context: AdapterContext,
    path: string,
    params: Record<
      string,
      RawInteger | RawJson | string | number | boolean | null
    >,
  ): Promise<void> {
    const outcome = await this.orderCommand(context, 'POST', path, params);
    if (outcome.kind === 'SUCCESS') return;
    // errno 10005 = limite da 99Food (1 mudanca da loja por minuto).
    if (
      outcome.kind === 'PERMANENT' &&
      /ERRNO_10005/.test(outcome.error ?? '')
    ) {
      throw new IntegrationAdapterError(
        'NINETYNINE_FOOD_RATE_LIMIT',
        'A 99Food permite uma mudanca da loja por minuto.',
        true,
      );
    }
    throw new IntegrationAdapterError(
      'NINETYNINE_FOOD_SHOP_WRITE_FAILED',
      outcome.error ?? 'A 99Food nao confirmou a mudanca da loja.',
      outcome.kind === 'TRANSIENT' || outcome.kind === 'UNKNOWN',
    );
  }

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
    // Pedidos do CLIENTE e mudancas parciais nao sao estado de pedido: entram
    // como eventos de canal (linha do tempo, disputa), a mesma ponte que o
    // polling do iFood usa.
    const channelEvents = channelEventsOf(event);
    if (channelEvents) return { records: [], channelEvents };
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
        case 'ACCEPT_CONSUMER_CANCELLATION':
        case 'DENY_CONSUMER_CANCELLATION': {
          // `consumerCode` e o `apply_id` do orderCancelApply, guardado como
          // CANCEL_CODE na linha do tempo (`channelEventsOf`).
          const applyId = idText(command.payload?.consumerCode);
          if (!applyId || !/^[0-9]{1,32}$/.test(applyId)) {
            return {
              kind: 'PERMANENT',
              error:
                'NINETYNINE_FOOD_APPLY_ID_MISSING: pedido de cancelamento sem apply_id.',
            };
          }
          const agree = type === 'ACCEPT_CONSUMER_CANCELLATION';
          return await this.orderCommand(context, 'POST', PATH.applyCancel, {
            order_id: rawInteger(command.externalId),
            apply_id: rawInteger(applyId),
            agree: agree,
            // A doc pede um motivo da `reason_list` do proprio evento; o
            // generico "preparing" e o que vale em qualquer estagio da loja.
            reason: agree ? null : CONSUMER_CANCEL_DENY_REASON,
          });
        }
        case 'START_PREPARATION':
          // A 99Food nao tem chamada de "comecou o preparo": o pedido
          // confirmado ja conta como em preparo do lado dela. Sucesso SEM
          // rede, e o diario diz isso em vez de fingir uma chamada.
          return { kind: 'SUCCESS', providerRef: NO_CALL_START_PREPARATION };
        case 'READY_TO_PICKUP':
        case 'DISPATCH_ORDER':
          // "Order Ready" e a unica chamada da 99Food entre confirmar e
          // entregar ("ready for pickup/delivery"): serve ao pronto da
          // retirada e ao "saiu para entrega" da entrega propria.
          return await this.statusCommand(context, PATH.orderReady, {
            order_id: rawInteger(command.externalId),
          });
        case 'CONCLUDE_ORDER':
          // So vale para pedido com entrega da loja ("Only used for
          // self-delivery orders"); com entrega da plataforma a 99Food recusa
          // e a recusa volta como PERMANENT, com o motivo dela.
          return await this.statusCommand(context, PATH.orderDelivered, {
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
    params: Record<
      string,
      RawInteger | RawJson | string | number | boolean | null
    >,
  ): Promise<CommandOutcome> {
    let result = await this.authedCall(context, method, path, params, false);
    if (isTokenRejected(result)) {
      result = await this.authedCall(context, method, path, params, true);
    }
    switch (result.kind) {
      case 'OK':
        return result.requestId
          ? { kind: 'SUCCESS', providerRef: `requestId:${result.requestId}` }
          : { kind: 'SUCCESS' };
      case 'API_ERROR':
        return {
          kind: 'PERMANENT',
          error: `NINETYNINE_FOOD_ERRNO_${result.errno}: ${result.errmsg}${result.requestId ? ` (requestId ${result.requestId})` : ''}`,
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

  /**
   * Pronto e entregue: POST, com UMA tentativa por GET se a porta recusar o
   * metodo.
   *
   * As duas fontes da 99Food discordam: a pagina do portal diz POST e o
   * arquivo de especificacao diz GET. 404 e 405 sao recusa na porta — nada foi
   * processado —, entao repetir com o outro metodo nao duplica efeito.
   */
  private async statusCommand(
    context: AdapterContext,
    path: string,
    params: Record<
      string,
      RawInteger | RawJson | string | number | boolean | null
    >,
  ): Promise<CommandOutcome> {
    const posted = await this.orderCommand(context, 'POST', path, params);
    if (
      posted.kind === 'PERMANENT' &&
      /NINETYNINE_FOOD_HTTP_40[45]$/.test(posted.error ?? '')
    ) {
      return this.orderCommand(context, 'GET', path, params);
    }
    return posted;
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
    params: Record<
      string,
      RawInteger | RawJson | string | number | boolean | null
    >,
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

/**
 * JSON ja serializado (listas aninhadas do cardapio), escrito como esta no
 * corpo. So para valores sem inteiro de 64 bits: os ids do cardapio sao os
 * uuids do MaWall, texto.
 */
type RawJson = { readonly rawJson: string };

function rawJson(value: unknown): RawJson {
  return { rawJson: JSON.stringify(value) };
}

function isRawJson(value: unknown): value is RawJson {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as RawJson).rawJson === 'string'
  );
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
  params: Record<
    string,
    RawInteger | RawJson | string | number | boolean | null
  >,
): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    parts.push(
      `${JSON.stringify(key)}:${isRawInteger(value) ? value.rawInteger : isRawJson(value) ? value.rawJson : JSON.stringify(value)}`,
    );
  }
  return `{${parts.join(',')}}`;
}

function queryString(
  params: Record<
    string,
    RawInteger | RawJson | string | number | boolean | null
  >,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    query.set(
      key,
      isRawInteger(value)
        ? value.rawInteger
        : isRawJson(value)
          ? value.rawJson
          : String(value),
    );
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
  // `requestId` de cada resposta: e o que a 99Food pede ao abrir chamado
  // ("keep these request ids saved at least for some days"). Vai para o
  // diario de comandos, no sucesso e na recusa.
  const requestId = requestIdText(body?.requestId);
  if (errno !== 0) {
    return {
      kind: 'API_ERROR',
      errno,
      // So o texto curto deles; nunca o corpo, que pode ecoar o token.
      errmsg:
        typeof body?.errmsg === 'string' ? body.errmsg.slice(0, 200) : 'erro',
      requestId,
    };
  }
  return { kind: 'OK', data: body?.data ?? null, requestId };
}

/** `requestId` como texto curto e inofensivo (so letras, digitos e hifen). */
function requestIdText(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return /^[A-Za-z0-9_-]{1,80}$/.test(text) ? text : null;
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
  // `description` e o texto que o operador escreveu na recusa/cancelamento
  // (`channel-order-review`: `{ code, description }`).
  const value =
    text(payload?.reason) ??
    text(payload?.description) ??
    text(payload?.details);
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
 * materializador do kernel le (`ChannelOrderPayload`): e o MESMO contrato do
 * iFood, entao a venda (comanda, estoque, conta) sai pelo mesmo caminho.
 * Valores ja vem em CENTAVOS do lado deles.
 *
 * Os codigos abaixo vem da pagina "Get Order Details" do portal (lida em
 * 13/11/2026):
 * - `delivery_type`: 0 = cliente retira, 1 = entrega da 99Food, 2 = entrega
 *   da loja; `fulfillment_mode`: 1 = retirada;
 * - `pay_method`: 1 = pago online, 2 = pago na entrega;
 * - `pay_channel`: 153 dinheiro, 212/280 PIX, 150 cartao, 154 e 262-264
 *   maquininha, 257-260 vale-refeicao.
 *
 * O que continua cru em `providerFields`: tudo o que nao tem lugar no
 * contrato do kernel. Nada ali e interpretado.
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
  const otherFees = asRecord(price.others_fees) ?? {};
  const address = asRecord(info.receive_address) ?? {};
  const items = Array.isArray(info.order_items) ? info.order_items : [];
  const orderIndex = scalar(info.order_index);
  const displayId =
    orderIndex === null ? null : String(orderIndex).slice(0, 60) || null;
  const createdAt = isoFromEpoch(info.create_time);

  const deliveryType = scalar(info.delivery_type);
  const selfPickup = info.fulfillment_mode === 1 || deliveryType === 0;
  const partnerDelivers = !selfPickup && deliveryType === 1;
  const paidOnline = info.pay_method === 1;

  // Quanto a LOJA ainda tem a receber na porta. Pago online = nada. Pago na
  // entrega: com entrega da loja e `customer_need_paying_money`; com entrega
  // da 99Food e `shop_paid_money` (o que o entregador deixa na loja), que so
  // aparece depois de alocado o entregador — ausente fica `null`, que o
  // kernel le como "nao sei", nunca como zero.
  const pendingCents = paidOnline
    ? 0
    : info.pay_method === 2
      ? (cents(price.customer_need_paying_money) ??
        cents(price.shop_paid_money))
      : null;

  const itemsDiscountCents = cents(price.items_discount);
  const deliveryDiscountCents = cents(price.delivery_discount);
  const benefitsCents =
    itemsDiscountCents === null && deliveryDiscountCents === null
      ? null
      : (itemsDiscountCents ?? 0) + (deliveryDiscountCents ?? 0);
  const feeParts = [
    cents(otherFees.small_order_price),
    cents(otherFees.service_price) ?? cents(price.service_price),
    cents(otherFees.meal_top_up_price) ?? cents(price.meal_top_up_price),
  ];
  const additionalFeesCents = feeParts.every((part) => part === null)
    ? null
    : feeParts.reduce<number>((total, part) => total + (part ?? 0), 0);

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
      // `real_price` (o que a loja recebe, com entrega) so existe no modelo de
      // preco da entrega da loja. Na entrega da 99Food sobra a soma dos itens.
      totalCents: cents(price.real_price) ?? cents(price.order_price),
      subTotalCents: cents(price.order_price),
      deliveryFeeCents: cents(price.delivery_price),
      additionalFeesCents,
      benefitsCents,
      benefits: promotionBenefits(info.promotions),
      pendingCents,
      itemCount: items.length,
      orderType: selfPickup ? 'TAKEOUT' : 'DELIVERY',
      deliveredBy: selfPickup
        ? null
        : partnerDelivers
          ? NINETYNINE_FOOD_DELIVERED_BY
          : 'MERCHANT',
      customerName:
        text(address.name) ??
        text(
          [text(address.first_name), text(address.last_name)]
            .filter(Boolean)
            .join(' '),
        ),
      customerPhone: text(address.virtual_phone_number) ?? text(address.phone),
      // Ramal que acompanha o telefone intermediado.
      customerPhoneLocalizer: text(address.locator),
      customerDocument: cpfText(address.cpf),
      // Codigo que a loja confere na entrega do pedido a quem vem buscar:
      // o cliente na retirada, o entregador da 99Food na entrega dela.
      pickupCode: selfPickup
        ? text(info.takeaway_code)
        : (text(info.handover_code) ?? text(info.pickup_code)),
      orderObservations: text(info.remark),
      deliveryAddress: selfPickup
        ? null
        : {
            formatted:
              text(address.formatted_address) ?? text(address.poi_address),
            street: text(address.street_name),
            number: text(address.street_number) ?? text(address.house_number),
            complement: text(address.complement),
            neighborhood: text(address.district),
            city: text(address.city),
            state: text(address.state),
            postalCode: text(address.postal_code) ?? text(address.postalCode),
            reference: text(address.reference),
            latitude: coordinate(address.poi_lat, 90),
            longitude: coordinate(address.poi_lng, 180),
          },
      paymentMethodsDetail: [
        {
          method: paymentMethodName(info.pay_channel),
          brand: null,
          prepaid:
            info.pay_method === 1 ? true : info.pay_method === 2 ? false : null,
          changeForCents: cents(info.change_for),
        },
      ],
      providerFields: {
        status: scalar(info.status),
        payType: scalar(info.pay_type),
        payMethod: scalar(info.pay_method),
        payChannel: scalar(info.pay_channel),
        deliveryType,
        fulfillmentMode: scalar(info.fulfillment_mode),
        needCutlery: info.need_cutlery === true,
        realPayCents: cents(price.real_pay_price),
        customerNeedPayingCents: cents(price.customer_need_paying_money),
        shopPaidCents: cents(price.shop_paid_money),
        logisticsCostCents: cents(info.logistics_cost),
        tipCents: cents(otherFees.total_tip_money),
        couponDiscountCents: cents(otherFees.coupon_discount),
        expectedCookEta: scalar(info.expected_cook_eta),
        expectedArrivedEta: scalar(info.expected_arrived_eta),
      },
      items: items.slice(0, MAX_ITEMS).map((entry) => {
        const item = asRecord(entry) ?? {};
        return {
          // `app_item_id` e "o ID do item no sistema da loja/integrador": o
          // codigo que NOS enviamos no cardapio, e por ele que o item casa
          // com o produto local. `app_external_id` e um campo livre (a doc
          // mostra JSON dentro dele) e so entra quando o primeiro falta.
          externalRef: text(item.app_item_id) ?? text(item.app_external_id),
          name: text(item.name) ?? 'Item',
          quantity: positiveInteger(item.amount) ?? 1,
          unitPriceCents: cents(item.sku_price),
          // A 99Food nao declara a soma dos complementos; o kernel soma as
          // opcoes e usa `totalPriceCents` como arbitro.
          optionsPriceCents: null,
          totalPriceCents: cents(item.total_price),
          observations: text(item.remark),
          options: flattenOptions(item.sub_item_list),
        };
      }),
    },
  };
}

/**
 * Promocoes do pedido -> lista de beneficios com PATROCINADOR.
 *
 * Cada promocao traz o desconto que o cliente viu (`promo_discount`) e a
 * parte que a LOJA banca (`shop_subside_price`). O resto e da 99Food. A
 * divisao importa: so o que a loja banca sai do liquido dela, e o kernel
 * separa isso pelo `sponsor` (`MERCHANT` x outro nome).
 *
 * O `promo_type` segue no texto, sem interpretacao: a tabela de tipos nao
 * esta na documentacao lida, e "cupom" ou "frete gratis" chutado na comanda
 * seria uma afirmacao sobre dinheiro que ninguem confirmou.
 */
function promotionBenefits(promotions: unknown) {
  if (!Array.isArray(promotions)) return [];
  const benefits: Array<{
    valueCents: number;
    sponsor: string;
    description: string;
  }> = [];
  for (const entry of promotions.slice(0, 40)) {
    const promo = asRecord(entry);
    if (!promo) continue;
    const discount = cents(promo.promo_discount);
    if (discount === null || discount === 0) continue;
    const merchantPart = Math.min(
      cents(promo.shop_subside_price) ?? 0,
      discount,
    );
    const partnerPart = discount - merchantPart;
    const type = scalar(promo.promo_type);
    const description =
      type === null ? 'Promocao 99Food' : `Promocao 99Food (tipo ${type})`;
    if (merchantPart > 0) {
      benefits.push({
        valueCents: merchantPart,
        sponsor: 'MERCHANT',
        description,
      });
    }
    if (partnerPart > 0) {
      benefits.push({
        valueCents: partnerPart,
        sponsor: NINETYNINE_FOOD_DELIVERED_BY,
        description,
      });
    }
  }
  return benefits;
}

/**
 * `pay_channel` -> nome do meio de pagamento. So os codigos documentados e
 * sem ambiguidade ganham nome; o resto segue como `99FOOD_<codigo>` para a
 * comanda nao afirmar um meio que ninguem confirmou.
 */
function paymentMethodName(channel: unknown): string | null {
  if (typeof channel !== 'number' || !Number.isSafeInteger(channel)) {
    return null;
  }
  if (channel === 153) return 'CASH';
  if (channel === 212 || channel === 280) return 'PIX';
  if (channel === 150) return 'CARD';
  if (channel === 154 || (channel >= 262 && channel <= 264)) return 'POS';
  if (channel >= 257 && channel <= 260) return 'MEAL_VOUCHER';
  return `99FOOD_${channel}`;
}

/** CPF como texto de 11 digitos (a 99Food manda numero, sem zeros a esquerda). */
function cpfText(value: unknown): string | null {
  const digits =
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0
      ? String(value)
      : typeof value === 'string'
        ? value.replace(/\D/g, '')
        : '';
  return digits.length >= 1 && digits.length <= 11
    ? digits.padStart(11, '0')
    : null;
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

/** Motivo da recusa ao cancelamento pedido pelo cliente (`reason_list`). */
const CONSUMER_CANCEL_DENY_REASON = 'preparing';

/** "Other" da `base_reason_list` do orderRefundApply. */
const REFUND_DENY_BASE_REASON_ID = '430008';

/**
 * Eventos da 99Food que nao sao estado de pedido, no formato que o kernel ja
 * entende (`groupLogisticsEventsByOrder`, `extractChannelDisputeEvents`):
 *
 * - orderCancelApply -> CONSUMER_CANCELLATION_REQUESTED, com o `apply_id` em
 *   CANCEL_CODE. E o que liga o painel ("cliente pediu cancelamento", Aceitar
 *   e Negar) a resposta. Sem prazo: a 99Food reenvia o evento a cada 2
 *   minutos e o corpo nao diz quando o pedido nasceu — prazo inventado seria
 *   pior que nenhum.
 * - orderRefundApply -> HANDSHAKE_DISPUTE (a "disputa" do painel), com o id
 *   `pedido:apply_id`.
 * - orderPartialCancel -> ORDER_PARTIALLY_CANCELLED na linha do tempo.
 *
 * `null` = nao e um desses; o webhook segue o caminho de pedido.
 */
function channelEventsOf(event: {
  type: string | null;
  orderId: string | null;
  applyId: string | null;
  timestamp: number | null;
  data: unknown;
}): Array<Record<string, unknown>> | null {
  if (!event.orderId) return null;
  const at = isoFromEpoch(event.timestamp) ?? new Date().toISOString();
  const data = asRecord(event.data) ?? {};
  switch (event.type) {
    case 'orderCancelApply':
      if (!event.applyId) return null;
      return [
        {
          orderId: event.orderId,
          fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
          at,
          metadata: {
            CANCEL_CODE: event.applyId,
            ...(text(data.apply_reason)
              ? { CANCEL_REASON: text(data.apply_reason) }
              : {}),
          },
        },
      ];
    case 'orderRefundApply':
      if (!event.applyId) return null;
      return [
        {
          orderId: event.orderId,
          fullCode: 'HANDSHAKE_DISPUTE',
          createdAt: at,
          metadata: {
            disputeId: `${event.orderId}:${event.applyId}`,
            action: 'REFUND',
            scenario: 'REFUND',
            message: text(data.apply_reason),
            images: Array.isArray(data.images)
              ? data.images
                  .filter((url) => typeof url === 'string')
                  .slice(0, 10)
              : [],
          },
        },
      ];
    case 'orderPartialCancel':
      return [
        {
          orderId: event.orderId,
          fullCode: 'ORDER_PARTIALLY_CANCELLED',
          at,
        },
      ];
    default:
      return null;
  }
}

/** Id da "pausa" que representa a loja fechada na 99Food. */
const NINETYNINE_FOOD_CLOSED_ID = '99food-loja-fechada';

/** `sub_biz_status` da ficha da loja (Get Store Details / ShopModel). */
const SUB_BIZ_STATUS_LABEL: Readonly<Record<number, string>> = {
  1: 'Loja aberta',
  2: 'Vendas pausadas',
  3: 'Loja fechada',
  4: 'Loja desconectada',
  5: 'Loja fechada hoje',
  6: 'Loja bloqueada pela 99Food',
  7: 'Fechada pela 99Food (sem entregador)',
};

/** Motivo curto de uma chamada que nao deu certo, para codigo de erro. */
function failureTag(result: ApiResult): string {
  switch (result.kind) {
    case 'OK':
      return 'FORMATO';
    case 'API_ERROR':
      return `ERRNO_${result.errno}`;
    case 'HTTP_ERROR':
      return `HTTP_${result.status}`;
    case 'UNREADABLE':
      return 'ILEGIVEL';
  }
}

/**
 * Numero da tarefa do envio do cardapio. A especificacao mostra `data` como
 * TaskInfo, mas declara "items": pode vir objeto, lista, ou embrulhado. Le
 * os formatos plausiveis; nenhum = `null` (o envio valeu, so nao da para
 * acompanhar).
 */
export function menuTaskIdOf(data: unknown): string | null {
  const candidates: unknown[] = Array.isArray(data) ? data : [data];
  for (const candidate of candidates) {
    const record = asRecord(candidate);
    if (!record) continue;
    for (const key of ['taskID', 'taskId', 'task_id', 'TaskID']) {
      const value = idText(record[key]) ?? text(record[key]);
      if (value) return value;
    }
    const nested = asRecord(record.taskInfo) ?? asRecord(record.task_info);
    if (nested) {
      const value = menuTaskIdOf(nested);
      if (value) return value;
    }
  }
  return null;
}
