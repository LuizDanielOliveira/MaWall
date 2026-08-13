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
import { IntegrationProviderWebhookService } from './integration-provider-webhook.service';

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

  async receive(input: {
    publicId: string;
    signature: string | null;
    headers: Record<string, string>;
    rawBody: Buffer;
    body: unknown;
  }) {
    this.assertEnabled();

    if (input.rawBody.length > MAX_IFOOD_WEBHOOK_BODY_BYTES) {
      throw new PayloadTooLargeException('Corpo do webhook excede o limite.');
    }

    let connection: Awaited<
      ReturnType<
        IntegrationProviderWebhookService['resolveConnectionForSignature']
      >
    >;
    try {
      connection = await this.providerWebhooks.resolveConnectionForSignature(
        IFOOD_PROVIDER,
        input.publicId,
      );
    } catch {
      // Uma falha de banco antes de resolver a conexao significa que nenhum
      // receipt foi provado. 401 seria mentira (nao conferimos a assinatura) e
      // 202 perderia o evento; 503 pede a redelivery segura do parceiro.
      throw ingestionUnavailable();
    }
    // Conexao inexistente, desligada ou fora de politica respondem igual a
    // assinatura errada: quem esta do lado de fora nao aprende nada sobre
    // quais publicIds existem.
    if (!connection) throw rejected();

    let context: AdapterContext;
    let adapter: VerifiableAdapter;
    try {
      context = this.connections.context(connection);
      adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      ) as VerifiableAdapter;
    } catch {
      throw rejected();
    }

    // Adapter sem verificador NAO libera a rota: sem quem confira a assinatura
    // esta porta nao tem autenticacao nenhuma, e o unico comportamento correto
    // e recusar todo mundo. Degradar para "aceita sem conferir" trocaria um
    // recurso ausente por um buraco aberto.
    if (typeof adapter.verifyWebhookSignature !== 'function') {
      throw rejected();
    }

    let valid = false;
    try {
      valid = await adapter.verifyWebhookSignature(context, {
        rawBody: input.rawBody,
        signature: input.signature,
        headers: input.headers,
      });
    } catch {
      valid = false;
    }
    if (!valid) throw rejected();

    const events = readEvents(input.body, input.rawBody);
    if (events.length === 0) {
      throw new BadRequestException('Evento sem identificador.');
    }

    // O 202 e um acknowledgment DEFINITIVO: o iFood nao reentrega evento
    // confirmado. Por isso a resposta espera a ingestao dentro de um ORCAMENTO
    // — o suficiente para o recibo do `receiveWebhook` existir no banco antes
    // do ack, que e o unico jeito de um restart no meio da requisicao nao
    // apagar o evento da existencia. Falha conhecida dentro do orcamento vira
    // 5xx e o parceiro reentrega.
    //
    // Estourar o orcamento NAO autoriza 202. O claim pode ainda nem ter
    // commitado, ou pode ter gravado apenas um lease sem o payload. Em ambos os
    // casos so a redelivery preserva o evento depois de um crash.
    const ingestions = events.map((event) =>
      this.ingest(connection, input.publicId, event, input.headers),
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
          (result.status === 'fulfilled' && isReceiptInFlight(result.value)),
      )
    ) {
      // 503, nao o erro cru: o parceiro decide reentregar pelo status, e
      // detalhar a causa numa rota publica entregaria configuracao de graca.
      throw ingestionUnavailable();
    }

    return { received: true, events: events.length };
  }

  /** Orcamento de espera do ack duravel, em ms. Nunca admite 202 imediato. */
  private ackBudgetMs(): number {
    const raw = Number(
      this.config.get<string | number>('IFOOD_WEBHOOK_ACK_BUDGET_MS', 2_500),
    );
    return Number.isFinite(raw) ? Math.min(4_500, Math.max(1, raw)) : 2_500;
  }

  private ingest(
    connection: {
      tenantId: string;
      branchId: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
    },
    publicId: string,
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
          publicId,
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

function isReceiptInFlight(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'inFlight' in value &&
    (value as { inFlight?: unknown }).inFlight === true,
  );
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
