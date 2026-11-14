import type { ProviderCommandType } from '@prisma/client';
import type { CanonicalEntityType, CanonicalPage } from './canonical-contract';
import type { IntegrationProviderManifest } from './integration-provider-manifest';
import type { CommandOutcome } from '../provider-command-journal';

export const INTEGRATION_SECRET_RESOLVER = Symbol(
  'INTEGRATION_SECRET_RESOLVER',
);
export const INTEGRATION_HTTP_TRANSPORT = Symbol('INTEGRATION_HTTP_TRANSPORT');
export const CSV_SOURCE_LOADER = Symbol('CSV_SOURCE_LOADER');

export interface IntegrationSecretResolver {
  resolve(
    secretRef: string,
    scope: { tenantId: string; branchId: string; provider: string },
  ): Promise<string>;
}

export interface HttpRequest {
  /**
   * `PUT` e `PATCH` entraram para o catalogo do parceiro: publicar item e
   * `PUT /items`, e pausar item e `PATCH /items/status`. `DELETE` entrou na
   * Onda 2 do merchant: reabrir a loja e `DELETE /interruptions/{id}` (204).
   * Emular com POST receberia 405 do provedor.
   */
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  deadlineAt?: Date;
  maxResponseBytes?: number;
}

export interface HttpResponse {
  status: number;
  body: unknown;
  /**
   * Cabecalhos da resposta com chave em minusculas. Opcional porque nem todo
   * transporte (nem todo fake de teste) os captura; quem depende de um
   * cabecalho — o rate limiter le `retry-after` do 429 — trata a ausencia
   * como "nao informado", nunca como erro.
   */
  headers?: Record<string, string>;
}

export interface IntegrationHttpTransport {
  request(request: HttpRequest): Promise<HttpResponse>;
}

export interface CsvSourceLoader {
  load(sourceRef: string): Promise<string>;
}

export interface AdapterContext {
  tenantId: string;
  branchId: string;
  connectionId: string;
  secretRef: string | null;
  config: Record<string, unknown>;
  executionRevision?: number;
  adapterVersion?: number;
  /** Internal diagnostic intent: token + merchant listing only, never polling. */
  ifoodConnectionTest?: boolean;
  /**
   * Desfecho do ultimo Verificar acesso desta conexao
   * (`IntegrationConnection.ifoodMerchantProbe`). `MODULE_REFUSED` diz ao
   * adapter que o app nao tem o modulo Merchant: um 403 no polling entao
   * significa "a loja nao autorizou o app", e nao uma falha generica.
   */
  ifoodMerchantProbe?: string | null;
  ifoodProductionExecution?: boolean;
}

export interface PullRequest {
  stream: string;
  cursor: string | null;
  limit: number;
  /**
   * `externalId`s de pedidos que o sync JA VINCULOU a um pedido local.
   *
   * O adapter usa isto para NAO reler o detalhe do pedido a cada evento de
   * STATUS (CFM/RTP/DSP/CON/CAN) de um pedido conhecido: o iFood conta
   * "consultar o mesmo pedido mais de 10 vezes" como uso indevido, e o ciclo
   * completo de um pedido (PLC + 4 status + releituras de 404) ja passava
   * disso. Para esses, o adapter emite so o evento (`channelEvents`) e o
   * sync aplica o status por ele. Ausente = comportamento antigo (rele tudo).
   */
  knownExternalIds?: ReadonlySet<string>;
  /**
   * Cancelamento do prazo da pagina. `withTimeout` do sync abandona a
   * promessa, mas a pagina continuava rodando por baixo (sleeps de 404 e
   * GETs) — e o run seguinte disputava o mesmo polling. O adapter honra o
   * sinal nas esperas: sinal disparado = para de dormir e devolve o que tem.
   */
  signal?: AbortSignal;
}

export interface AdapterHealth {
  ok: boolean;
  code: string;
  details?: Record<string, unknown>;
}

export interface AdapterWebhookRequest {
  providerEventId: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Resultado RICO do parser de webhook.
 *
 * A forma antiga (`CanonicalPage['records']` cru) so sabia falar de estado de
 * pedido, e por isso o webhook DESCARTAVA em silencio tudo o que nao vira
 * registro canonico: HANDSHAKE_DISPUTE (com prazo correndo), ASSIGN_DRIVER,
 * DELIVERY_PICKUP_CODE_REQUESTED, REQUEST_DRIVER_SUCCESS/FAILED. Como o
 * controller responde 202 — que o parceiro trata como confirmacao definitiva
 * e nunca reentrega — esses eventos sumiam para sempre.
 *
 * `channelEvents` e o MESMO canal que o polling ja usa (`CanonicalPage`), com
 * o mesmo contrato: eventos CRUS da entrega, gravados na transacao da pagina
 * ANTES de qualquer confirmacao.
 */
export interface AdapterWebhookResult {
  records: CanonicalPage['records'];
  channelEvents?: unknown;
}

export interface AdapterCommand {
  type: ProviderCommandType;
  externalId: string;
  idempotencyKey: string;
  payload?: Record<string, unknown>;
}

export interface CatalogCommandOutcome {
  idempotencyKey: string;
  outcome: CommandOutcome;
  receipt?: CatalogRemoteReceipt;
}

export interface CatalogRemoteReceipt {
  batchId: string | null;
  resourceId: string | null;
  /** PUT /items owns the complete batch, including its groups and options. */
  wholeBatch?: true;
  /** Complete PUT resource set, fixed before dispatch; missing coverage is UNKNOWN. */
  expectedResourceIds?: string[];
  /** JSON projection of the actual PUT, never of its later PATCH children. */
  expectedPublication?: CatalogPublicationExpectation;
  /**
   * O valor que um PATCH de preco/status pediu para UM recurso. So serve de
   * prova quando o parceiro respondeu 2xx sem lote: ai a confirmacao e uma
   * leitura nova do catalogo com exatamente este valor.
   */
  expectedValue?: CatalogValueExpectation;
}

export type CatalogValueExpectation = {
  target: 'ITEM' | 'OPTION';
  priceCents?: number;
  status?: 'AVAILABLE' | 'UNAVAILABLE';
};

export type CatalogPublicationExpectation = {
  itemId: string;
  productId: string;
  externalCode: string;
  categoryId: string;
  name: string;
  description: string | null;
  imagePath: string | null;
  priceCents: number;
  status: string;
  groups: Array<{
    id: string;
    min: number;
    max: number;
    sequence: number;
    name?: string;
    status?: string;
    options?: Array<{
      id: string;
      productId: string;
      name: string;
      imagePath: string | null;
      priceCents: number;
      status: string;
      sequence: number;
    }>;
  }>;
};

export interface CatalogCommandReceipt {
  idempotencyKey: string;
  receipt: CatalogRemoteReceipt;
}

export interface CatalogBatchHooks {
  /** Durable receipt before confirmation polling; never a remote write. */
  onAccepted(receipts: readonly CatalogCommandReceipt[]): Promise<void>;
}

export interface IntegrationAdapter {
  readonly provider: string;
  readonly contractVersion: number;
  readonly mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  readonly streams: readonly string[];
  /**
   * `true` = os eventos so chegam por webhook e nao ha o que buscar: o
   * agendador nao cria execucao de polling (ela sairia vazia a cada ciclo).
   * O stream continua declarado porque o registro exige ao menos um.
   */
  readonly webhookOnly?: boolean;
  readonly baselineStreams: readonly string[];
  readonly streamContracts: readonly {
    stream: string;
    mode: 'SNAPSHOT' | 'DELTA';
    entityTypes: readonly CanonicalEntityType[];
  }[];
  /**
   * Manifesto de apresentacao declarado pelo PROPRIO adapter.
   *
   * Opcional: os adapters que a UI ja conhece continuam sendo servidos pela
   * tabela de `integration-provider-manifest.ts`, e quem nao declara nada
   * recebe a apresentacao generica. Existe para que um adapter fora daquela
   * tabela consiga dizer o que sabe fazer em vez de herdar em silencio as tres
   * capabilities comuns — e para que o registro tenha o que VALIDAR no boot:
   * o que ninguem declara tambem nao pode ser recusado.
   */
  readonly manifest?: IntegrationProviderManifest;
  testConnection(context: AdapterContext): Promise<AdapterHealth>;
  pull(context: AdapterContext, request: PullRequest): Promise<CanonicalPage>;
  /**
   * Aceita a forma antiga (so registros) e a rica (`AdapterWebhookResult`):
   * adapter que nao tem eventos de canal continua devolvendo a lista.
   */
  handleWebhook?(
    context: AdapterContext,
    request: AdapterWebhookRequest,
  ): Promise<CanonicalPage['records'] | AdapterWebhookResult>;

  /**
   * Comandos de saida que ESTE adapter sabe executar.
   *
   * Ausente ou vazio significa somente-leitura. A lista e explicita porque os
   * marketplaces nao sao simetricos — um aceita cancelamento, outro so informa
   * — e `assertCommandSupported` recusa o que nao estiver aqui em vez de
   * deixar a acao falhar calada na UI.
   */
  readonly supportedCommands?: readonly ProviderCommandType[];

  /**
   * Executa um comando no provedor.
   *
   * Devolve `CommandOutcome` em vez de lancar para que o chamador possa
   * distinguir "recusado" de "nao sabemos": um `throw` generico colapsaria as
   * duas coisas, e e justamente essa diferenca que decide entre repetir e
   * abrir reconciliacao.
   */
  sendCommand?(
    context: AdapterContext,
    command: {
      type: ProviderCommandType;
      externalId: string;
      idempotencyKey: string;
      payload?: Record<string, unknown>;
    },
    hooks?: CatalogBatchHooks,
  ): Promise<CommandOutcome>;
  /** One remote catalog PATCH; every command retains its own journal outcome. */
  sendCatalogBatch?(
    context: AdapterContext,
    commands: readonly AdapterCommand[],
    hooks?: CatalogBatchHooks,
  ): Promise<CatalogCommandOutcome[]>;
  /** Read an already accepted batch, without resending its mutations. */
  reconcileCatalogBatch?(
    context: AdapterContext,
    receipts: readonly CatalogCommandReceipt[],
  ): Promise<CatalogCommandOutcome[]>;
}

export class IntegrationAdapterError extends Error {
  /**
   * Codigos de causa que o PROVEDOR anexou a recusa (ex.: `cause[].code` do
   * Mercado Pago). So codigos sanitizados — nunca descricao nem payload, que
   * podem ecoar dados do pagador. Opcional: quem lanca preenche quando o
   * provedor os deu; quem loga exibe sem medo de vazamento.
   */
  providerCauses?: readonly string[];
  /**
   * O status HTTP da resposta do provedor que originou a recusa, quando houve
   * resposta. Opcional e so informativo para quem lanca; quem CLASSIFICA
   * recusa como prova de "nada foi criado" exige o 400 de validacao, e nao
   * qualquer 4xx nao retentavel — 404, 408 (timeout) e 409 (conflito de
   * idempotencia) nao provam nada (revisao de pagamento da onda R3, m2).
   */
  httpStatus?: number;

  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
    /**
     * Verdadeiro APENAS quando quem lancou GARANTE que a requisicao nunca
     * alcancou o fio — rejeicao pre-flight do rate limiter, do disjuntor ou de
     * um prazo ja vencido antes do envio. `retryable` sozinho NAO da essa
     * garantia: um timeout no meio do voo tambem e retryable e o efeito do
     * outro lado e desconhecido. E esta flag, nao o `retryable`, que autoriza
     * o desfecho TRANSIENT num comando de dinheiro.
     */
    readonly neverDispatched = false,
  ) {
    super(message);
    this.name = 'IntegrationAdapterError';
  }
}

/**
 * A requisicao comprovadamente NUNCA saiu do processo?
 *
 * E a pergunta que separa TRANSIENT de UNKNOWN nos catch genericos dos
 * comandos: o embargo de 429 do rate limiter vale tambem para a lane de
 * escrita, e sem esta distincao o throw pre-flight dele caia no mesmo UNKNOWN
 * de um timeout — abrindo reconciliacao humana para uma requisicao que nao
 * existiu.
 */
export function requestNeverDispatched(error: unknown): boolean {
  return error instanceof IntegrationAdapterError && error.neverDispatched;
}

/**
 * O parceiro RECUSOU de forma comprovada?
 *
 * A pergunta e feita ao contrario de proposito: so um `IntegrationAdapterError`
 * com `retryable === false` (4xx do parceiro, validacao local do adapter)
 * prova que nada foi mobilizado. Qualquer outra coisa — 5xx, rate limit,
 * `fetch` estourando, erro sem tipo — significa EFEITO DESCONHECIDO, e o
 * default precisa ser o lado seguro: assumir que pode haver motoboy a caminho.
 * Invertido (perguntar "e retryable?"), um erro de rede cru cairia em
 * "recusado" e liberaria um segundo pedido.
 *
 * Mora aqui, e nao mais em `channel-shipping.service.ts`, porque a pergunta e a
 * mesma para toda escrita SINCRONA que nao pode sair duas vezes: chamar
 * entregador, aceitar Sob Demanda e — desde 16/08/2026 — criar secao no
 * catalogo. Duas copias divergentes desta funcao seriam duas respostas
 * diferentes para "pode tentar de novo?" no mesmo repositorio.
 */
export function partnerDefinitelyRefused(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if (!('retryable' in error) || !('code' in error)) return false;
  return (error as { retryable?: unknown }).retryable === false;
}

/**
 * Mapa unico "excecao -> desfecho de comando" para catch genericos.
 *
 * So ha UMA afirmacao segura sobre uma excecao qualquer: se ela veio marcada
 * `neverDispatched`, o provedor nao viu nada e TRANSIENT e um fato; qualquer
 * outra — timeout, socket cortado, JSON ilegivel — vira UNKNOWN, porque a
 * requisicao PODE ter chegado. Colapsar em TRANSIENT afirmaria "nada
 * aconteceu", que nao sabemos; colapsar em UNKNOWN abriria reconciliacao para
 * o que nunca saiu daqui.
 */
export function commandOutcomeFromError(
  error: unknown,
  fallbackMessage: string,
): CommandOutcome {
  if (requestNeverDispatched(error)) {
    const typed = error as IntegrationAdapterError;
    return { kind: 'TRANSIENT', error: `${typed.code}: ${typed.message}` };
  }
  return {
    kind: 'UNKNOWN',
    error: error instanceof Error ? error.message : fallbackMessage,
  };
}
