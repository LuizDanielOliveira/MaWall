import type { ProviderCommandType } from '@prisma/client';
import type { CanonicalEntityType, CanonicalPage } from './canonical-contract';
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
}

export interface PullRequest {
  stream: string;
  cursor: string | null;
  limit: number;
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

export interface IntegrationAdapter {
  readonly provider: string;
  readonly contractVersion: number;
  readonly mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  readonly streams: readonly string[];
  readonly baselineStreams: readonly string[];
  readonly streamContracts: readonly {
    stream: string;
    mode: 'SNAPSHOT' | 'DELTA';
    entityTypes: readonly CanonicalEntityType[];
  }[];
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
  ): Promise<CommandOutcome>;
}

export class IntegrationAdapterError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'IntegrationAdapterError';
  }
}
