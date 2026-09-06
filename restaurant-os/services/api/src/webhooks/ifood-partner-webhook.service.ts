import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import type { AdapterContext } from '../integrations/contracts/integration-adapter';
import { AdapterRegistryService } from '../integrations/adapter-registry.service';
import { IntegrationConnectionsService } from '../integrations/integration-connections.service';
import { IntegrationSyncService } from '../integrations/integration-sync.service';
import { TenantContextService } from '../database/tenant-context.service';
import { normalizeIfoodEvent } from '../integrations/adapters/ifood.adapter';
import { IntegrationProviderWebhookService } from './integration-provider-webhook.service';
import {
  ifoodWebhookIpAllowed,
  IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS,
  parseIfoodWebhookAllowedIps,
} from './ifood-webhook-ip-allowlist';

/**
 * Teto do corpo aceito. O parceiro manda UM evento por requisicao (algumas
 * dezenas de bytes); 256 KiB e folga larga sobre isso e ainda assim impede que
 * a rota publica vire um ralo de memoria. Vale ANTES de qualquer HMAC: assinar
 * um corpo enorme e trabalho que um atacante nao autenticado nao pode nos
 * obrigar a fazer.
 */
export const MAX_IFOOD_WEBHOOK_BODY_BYTES = 256 * 1024;

/** Teto de eventos por requisicao quando o corpo vem em lote. */
export const MAX_IFOOD_WEBHOOK_EVENTS = 50;

const IFOOD_PROVIDER = 'ifood';

/**
 * O que uma porta precisa da conexao: escopo, versoes verificadas e o
 * `publicId` que o `receiveWebhook` usa para reabrir a conexao no tenant.
 * `config` carrega o merchantId (resposta do KEEPALIVE).
 */
type WebhookConnection = NonNullable<
  Awaited<
    ReturnType<
      IntegrationProviderWebhookService['resolveConnectionForSignature']
    >
  >
>;

type VerifiableAdapter = {
  verifyWebhookSignature?: (
    context: AdapterContext,
    request: {
      rawBody: Buffer;
      signature: string | null;
      headers: Record<string, string>;
    },
  ) => boolean | Promise<boolean>;
};

/**
 * Webhook do iFood.
 *
 * Nao e um segundo pipeline: tudo o que esta rota faz e AUTENTICAR (HMAC SHA256
 * do corpo cru com o clientSecret, do jeito que o parceiro assina) e entregar o
 * evento ao MESMO `IntegrationSyncService.receiveWebhook` que o webhook
 * generico ja usa — com a mesma idempotencia por `providerEventId`, o mesmo
 * recibo e a mesma materializacao. Duplicar a materializacao criaria dois
 * caminhos capazes de gravar o mesmo pedido com regras diferentes, que e
 * exatamente o defeito que a idempotencia por recibo existe para impedir.
 *
 * A diferenca em relacao ao webhook generico e so a prova de identidade: la o
 * segredo e NOSSO (emitido por `rotateSecret`, assinatura sobre provider +
 * publicId + eventId + corpo); aqui o segredo e o do PARCEIRO e o escopo da
 * assinatura e o corpo cru puro, porque e o iFood quem escolhe o formato.
 */
@Injectable()
export class IfoodPartnerWebhookService {
  private readonly logger = new Logger(IfoodPartnerWebhookService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly registry: AdapterRegistryService,
    private readonly connections: IntegrationConnectionsService,
    private readonly sync: IntegrationSyncService,
    private readonly tenantContext: TenantContextService,
    private readonly providerWebhooks: IntegrationProviderWebhookService,
  ) {}

  /**
   * Entrada do webhook nas DUAS formas de URL.
   *
   * `publicId` presente = forma antiga, uma URL por conexao (compat).
   * `publicId` nulo = URL UNICA por app (P1-3), a que o Portal do parceiro
   * aceita: a conexao dona e resolvida pelo `merchantId` do corpo, e a
   * assinatura e conferida contra o clientSecret dela (o segredo e por
   * conexao, selado). Ha no maximo UMA candidata por merchant — duas conexoes
   * vivas reivindicando o mesmo merchant fazem `resolveConnectionsForMerchant`
   * RECUSAR o evento, porque o clientSecret do app fecha em qualquer uma das
   * duas e "a primeira que fecha" era, na pratica, "a editada por ultimo".
   *
   * Ordem das defesas, da mais barata para a mais cara: flag do ambiente,
   * allowlist de IP (P2-6), teto de tamanho, forma do corpo, HMAC. O
   * KEEPALIVE (P2-7) sai logo depois do HMAC, sem tocar o banco de recibos.
   */
  async receive(input: {
    publicId: string | null;
    signature: string | null;
    headers: Record<string, string>;
    rawBody: Buffer;
    body: unknown;
    /** `req.ip` (ja resolvido pelo trust proxy). */
    ip: string | null;
  }) {
    this.assertEnabled();
    this.assertIpAllowed(input.ip);

    if (input.rawBody.length > MAX_IFOOD_WEBHOOK_BODY_BYTES) {
      throw new PayloadTooLargeException('Corpo do webhook excede o limite.');
    }

    const events = readEvents(input.body, input.rawBody);
    if (events.length === 0) {
      throw new BadRequestException('Evento sem identificador.');
    }
    const keepalive = isKeepalive(input.body);
    const merchantId = readMerchantId(events);
    if (merchantId === MIXED_MERCHANTS) {
      // Lote com merchants diferentes nao tem UMA conexao dona; o parceiro
      // manda um evento por requisicao e isto nunca acontece de verdade.
      throw new BadRequestException('Lote com mais de um merchant.');
    }

    const candidates = await this.resolveCandidates(
      input.publicId,
      merchantId,
      keepalive,
    );
    if (candidates.length === 0) {
      if (input.publicId === null && merchantId) {
        // URL unica: o parceiro entrega nela os eventos de TODOS os merchants
        // do app, inclusive os que ainda nao tem conexao aqui. Recusar com
        // 401 faria o iFood reentregar e contaria contra o ACK ratio do app
        // inteiro; o evento e descartado com rastro. Sem assinatura
        // conferida (nao ha segredo para conferir), a resposta nao carrega
        // nada alem do proprio descarte.
        this.logger.warn(
          `Evento ${describeEventCode(events)} do merchant ${merchantId} descartado: nenhuma conexao iFood ativa para ele.`,
        );
        return keepalive
          ? { merchantIds: [] as string[] }
          : { received: true, events: 0, discarded: true };
      }
      // Conexao inexistente, desligada ou fora de politica respondem igual a
      // assinatura errada: quem esta do lado de fora nao aprende nada sobre
      // quais publicIds existem.
      throw rejected();
    }

    const verified = await this.verifyAgainst(candidates, input, {
      // KEEPALIVE por app: a resposta lista os merchants da CREDENCIAL, que e
      // o conjunto de conexoes cuja assinatura fecha com o mesmo segredo.
      collectAll: keepalive && input.publicId === null && !merchantId,
    });
    if (verified.length === 0) throw rejected();
    const connection = verified[0];

    if (keepalive) {
      // Atalho do KEEPALIVE (P2-7): o parceiro so quer saber que a URL esta
      // viva e quais merchants ela atende. Sem claim, sem transacao, sem
      // FOR UPDATE — a cada 30 s isto seria a carga dominante da rota.
      return { merchantIds: uniqueMerchantIds(verified) };
    }

    // O 202 e um acknowledgment DEFINITIVO: o iFood nao reentrega evento
    // confirmado. Por isso a resposta espera o CLAIM DURAVEL dentro de um
    // ORCAMENTO — o recibo com o corpo autenticado existindo no banco e o
    // unico jeito de um restart no meio da requisicao nao apagar o evento da
    // existencia. Parser (GET do detalhe no parceiro) e persistencia correm
    // DEPOIS do 202, no processador assincrono do sync (P1-4).
    //
    // Estourar o orcamento NAO autoriza 202: o claim pode ainda nem ter
    // commitado, e so a redelivery preserva o evento depois de um crash.
    const ingestions = events.map((event) =>
      this.ingest(connection, event, input.headers),
    );
    const settled = await withinBudget(
      Promise.allSettled(ingestions),
      this.ackBudgetMs(),
    );
    if (
      !settled ||
      settled.some(
        (result) =>
          result.status === 'rejected' ||
          (result.status === 'fulfilled' &&
            isReceiptInFlightWithoutPayload(result.value)),
      )
    ) {
      // 503, nao o erro cru: o parceiro decide reentregar pelo status, e
      // detalhar a causa numa rota publica entregaria configuracao de graca.
      throw ingestionUnavailable();
    }

    return { received: true, events: events.length };
  }

  /**
   * Conexoes que PODEM ser donas do evento. Falha de banco aqui e 503: nenhum
   * recibo foi provado, 401 seria mentira (nao conferimos a assinatura) e 202
   * perderia o evento.
   */
  private async resolveCandidates(
    publicId: string | null,
    merchantId: string | null,
    keepalive: boolean,
  ): Promise<WebhookConnection[]> {
    try {
      if (publicId !== null) {
        const connection =
          await this.providerWebhooks.resolveConnectionForSignature(
            IFOOD_PROVIDER,
            publicId,
          );
        return connection ? [connection] : [];
      }
      if (merchantId) {
        return await this.providerWebhooks.resolveConnectionsForMerchant(
          IFOOD_PROVIDER,
          merchantId,
        );
      }
      // Sem publicId e sem merchantId so o KEEPALIVE por app faz sentido:
      // qualquer conexao viva da credencial confere a assinatura. Evento de
      // pedido sem merchantId nao tem dono e cai na recusa uniforme.
      if (keepalive) {
        return await this.providerWebhooks.listLiveConnectionsForProvider(
          IFOOD_PROVIDER,
        );
      }
      return [];
    } catch {
      throw ingestionUnavailable();
    }
  }

  /**
   * Confere a assinatura contra cada candidata; devolve as que fecham (a
   * primeira, ou todas com `collectAll`). Adapter sem verificador NAO libera
   * a rota: sem quem confira a assinatura esta porta nao tem autenticacao
   * nenhuma, e o unico comportamento correto e recusar todo mundo.
   */
  private async verifyAgainst(
    candidates: WebhookConnection[],
    input: {
      rawBody: Buffer;
      signature: string | null;
      headers: Record<string, string>;
    },
    options: { collectAll: boolean },
  ): Promise<WebhookConnection[]> {
    const verified: WebhookConnection[] = [];
    for (const connection of candidates) {
      let valid: boolean;
      try {
        const context: AdapterContext = this.connections.context(connection);
        const adapter = this.registry.get(
          connection.provider,
          connection.adapterVersion,
        ) as VerifiableAdapter;
        if (typeof adapter.verifyWebhookSignature !== 'function') continue;
        valid = await adapter.verifyWebhookSignature(context, {
          rawBody: input.rawBody,
          signature: input.signature,
          headers: input.headers,
        });
      } catch {
        valid = false;
      }
      if (!valid) continue;
      verified.push(connection);
      if (!options.collectAll) break;
    }
    return verified;
  }

  /**
   * Allowlist de IPs de origem (P2-6), ANTES do HMAC. Fora da lista e a
   * mesma recusa 401 de assinatura errada; o log leva so o IP e a rota —
   * nunca corpo nem headers.
   */
  private assertIpAllowed(ip: string | null) {
    const allowlist = parseIfoodWebhookAllowedIps(
      this.config.get<string>(
        'IFOOD_WEBHOOK_ALLOWED_IPS',
        IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS.join(','),
      ),
    );
    if (ifoodWebhookIpAllowed(ip, allowlist)) return;
    this.logger.warn(
      `Webhook do iFood recusado: origem ${ip ?? 'desconhecida'} fora da allowlist de IPs.`,
    );
    throw rejected();
  }

  /** Orcamento de espera do claim duravel, em ms. Nunca admite 202 sem recibo. */
  private ackBudgetMs(): number {
    const raw = Number(
      this.config.get<string | number>('IFOOD_WEBHOOK_ACK_BUDGET_MS', 2_500),
    );
    return Number.isFinite(raw) ? Math.min(4_500, Math.max(1, raw)) : 2_500;
  }

  private ingest(
    connection: {
      publicId: string;
      tenantId: string;
      branchId: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
    },
    event: { providerEventId: string; body: unknown },
    headers: Record<string, string>,
  ) {
    const running = this.tenantContext.runWithTenantScope(
      {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        source: 'provider-webhook',
      },
      () =>
        this.sync.receiveWebhook({
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          publicId: connection.publicId,
          providerEventId: event.providerEventId,
          headers,
          body: event.body,
          verifiedAdapterVersion: connection.adapterVersion,
          verifiedExecutionRevision: connection.executionRevision,
          verifiedWebhookSecretRevision: connection.webhookSecretRevision,
          // Recibo carimbado com a PORTA: o checklist de prontidao precisa
          // provar que foi o PARCEIRO que alcancou a URL publica — recibo da
          // porta generica (assinada com o nosso segredo) nao prova nada
          // sobre o cadastro no Portal.
          source: 'PARTNER',
          // 202 imediato com recibo duravel: o claim grava o corpo e devolve;
          // o processador assincrono do sync faz o resto.
          defer: true,
        }),
    );
    // A rede de seguranca fica presa a promise que devolvemos: se o orcamento
    // estourar, ela continua correndo destacada e o erro ainda e registrado em
    // vez de virar rejeicao nao tratada.
    running.catch((error: unknown) => {
      // So codigo e identificador do evento. Corpo de webhook do iFood
      // carrega nome, telefone e endereco do cliente, e assinatura e
      // material de credencial — nenhum dos dois entra em log.
      this.logger.error(
        `Falha ao ingerir evento ${event.providerEventId} do iFood: ${errorCode(error)}`,
      );
    });
    return running;
  }

  private assertEnabled() {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    if (
      !release.IFOOD_ENABLED ||
      !release.INTEGRATION_WRITES_ENABLED ||
      this.config.get<string>('IFOOD_WEBHOOK_ENABLED', 'false') !== 'true'
    ) {
      // Flag PROPRIA, separada de `WEBHOOKS_ENABLED`: esta rota so faz sentido
      // depois que existe URL publica HTTPS registrada no Portal do parceiro e
      // allowlist de IP no proxy. Ate la ela fica fechada, e o polling de
      // eventos que ja roda continua sendo a fonte — o parceiro nao depende
      // desta porta para operar.
      throw new NotFoundException('Recurso indisponivel');
    }
  }
}

/**
 * Espera `work` por no maximo `budgetMs` e devolve `null` quando o prazo
 * vence — `work` NAO e cancelado, so deixa de ser esperado.
 *
 * O chamador transforma `null` em 503: expirar este timer nunca prova commit.
 */
async function withinBudget<T>(
  work: Promise<T>,
  budgetMs: number,
): Promise<T | null> {
  if (budgetMs <= 0) return null;
  let timer: NodeJS.Timeout | undefined;
  const expiry = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
    // Um webhook lento nao pode segurar o desligamento do processo.
    timer.unref?.();
  });
  try {
    return await Promise.race([work, expiry]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Replay de um recibo em voo SEM payload (legado do caminho sincrono): nao e
 * recuperavel depois de um crash, entao a redelivery espera o dono concluir
 * ou o lease vencer (503). Em voo COM payload e duravel — 202.
 */
function isReceiptInFlightWithoutPayload(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as { inFlight?: unknown; durable?: unknown };
  return receipt.inFlight === true && receipt.durable !== true;
}

/** `code` ou `fullCode` KEEPALIVE num corpo de evento unico. */
export function isKeepalive(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const event = body as Record<string, unknown>;
  return event.code === 'KEEPALIVE' || event.fullCode === 'KEEPALIVE';
}

const MIXED_MERCHANTS = Symbol('MIXED_MERCHANTS');

/**
 * O merchantId comum aos eventos do corpo (pelo MESMO saneador do polling),
 * `null` quando nenhum evento o traz e `MIXED_MERCHANTS` quando o lote
 * mistura merchants.
 */
function readMerchantId(
  events: Array<{ body: unknown }>,
): string | null | typeof MIXED_MERCHANTS {
  const ids = new Set(
    events
      .map((event) => normalizeIfoodEvent(event.body).merchantId)
      .filter((id): id is string => id !== null),
  );
  if (ids.size > 1) return MIXED_MERCHANTS;
  return ids.size === 1 ? [...ids][0] : null;
}

function uniqueMerchantIds(connections: WebhookConnection[]): string[] {
  const ids = new Set<string>();
  for (const connection of connections) {
    const id = connectionMerchantId(connection.config);
    if (id) ids.add(id);
  }
  return [...ids];
}

function connectionMerchantId(config: unknown): string | null {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return null;
  }
  const value = (config as Record<string, unknown>).merchantId;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Codigos dos eventos, para log — nunca o corpo. */
function describeEventCode(events: Array<{ body: unknown }>): string {
  const codes = new Set(
    events.map((event) => {
      const normalized = normalizeIfoodEvent(event.body);
      return normalized.fullCode ?? normalized.code ?? '?';
    }),
  );
  return [...codes].filter(Boolean).join(',') || '?';
}

/** Extrai os eventos do corpo ja verificado, cada um com sua chave de dedupe. */
export function readEvents(
  body: unknown,
  rawBody: Buffer,
): Array<{ providerEventId: string; body: unknown }> {
  // O parceiro entrega UM evento por requisicao. O array e tolerancia: se um
  // dia vier lote, cada evento vira um recibo proprio, porque idempotencia por
  // lote perderia o evento do meio quando o lote falhasse pela metade.
  const items = Array.isArray(body) ? body : [body];
  if (items.length === 0 || items.length > MAX_IFOOD_WEBHOOK_EVENTS) return [];

  const events: Array<{ providerEventId: string; body: unknown }> = [];
  for (const item of items) {
    const id = readEventId(item);
    if (id) {
      events.push({ providerEventId: id, body: item });
      continue;
    }
    // Sem `id` proprio nao ha o que deduplicar, e aceitar sem chave faria a
    // retentativa do parceiro materializar o mesmo pedido duas vezes. O hash
    // do corpo cru e uma chave DERIVADA e marcada como tal: dois envios do
    // mesmo evento colidem (que e o comportamento desejado) e nada finge ser
    // um identificador que o parceiro nao mandou.
    if (!Array.isArray(body)) {
      events.push({
        providerEventId: `sha256:${createHash('sha256').update(rawBody).digest('hex')}`,
        body: item,
      });
      continue;
    }
    // LOTE com um item sem `id`: o hash derivado seria do lote INTEIRO, entao
    // nao serve de chave para o item. Descartar o item em silencio devolveria
    // 202 contando so os sobreviventes — o parceiro consideraria o lote
    // entregue e um cancelamento perdido deixaria o pedido aberto na cozinha.
    // O lote inteiro e recusado (o chamador responde 400) para que ele
    // reentregue.
    return [];
  }
  return events;
}

function readEventId(item: unknown): string | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const value = (item as Record<string, unknown>).id;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 191) return null;
  return trimmed;
}

function errorCode(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return error instanceof Error ? error.name : 'UNKNOWN';
}

/**
 * UMA resposta para toda recusa de autenticacao. Diferenciar "conexao nao
 * existe" de "assinatura errada" entregaria de graca a enumeracao de conexoes
 * validas a quem so tem a URL.
 */
function rejected() {
  return new UnauthorizedException('Webhook recusado.');
}

function ingestionUnavailable() {
  return new ServiceUnavailableException(
    'Evento nao pode ser confirmado de forma duravel agora.',
  );
}
