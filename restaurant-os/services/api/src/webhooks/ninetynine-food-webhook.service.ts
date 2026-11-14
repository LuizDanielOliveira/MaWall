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
import { ninetyNineFoodProductionOpen } from '../integrations/ninetynine-food-production';
import type { AdapterContext } from '../integrations/contracts/integration-adapter';
import { AdapterRegistryService } from '../integrations/adapter-registry.service';
import { IntegrationConnectionsService } from '../integrations/integration-connections.service';
import { IntegrationSyncService } from '../integrations/integration-sync.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  NINETYNINE_FOOD_PROVIDER,
  NINETYNINE_FOOD_WEBHOOK_ACK,
  ninetyNineFoodEventKey,
  normalizeNinetyNineFoodEvent,
  parseNinetyNineFoodJson,
} from '../integrations/adapters/ninetynine-food.protocol';
import { IntegrationProviderWebhookService } from './integration-provider-webhook.service';

/**
 * Teto do corpo aceito, conferido ANTES do MD5: um `orderNew` com dezenas de
 * itens fica na casa de poucos KiB, e assinar um corpo enorme e trabalho que
 * um chamador nao autenticado nao pode nos obrigar a fazer.
 */
export const MAX_NINETYNINE_FOOD_WEBHOOK_BODY_BYTES = 512 * 1024;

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
 * Webhook da 99Food.
 *
 * Como o do iFood, NAO e um segundo pipeline: a rota so AUTENTICA (MD5 do
 * corpo cru + segredo do app, que e como a 99Food assina) e entrega o evento
 * ao MESMO `IntegrationSyncService.receiveWebhook`, com o mesmo recibo e a
 * mesma idempotencia. O que e proprio daqui:
 *
 * - o corpo e relido do texto CRU por `parseNinetyNineFoodJson`. O
 *   `request.body` do Express ja passou por `JSON.parse` e tem os IDs de 64
 *   bits arredondados; usa-lo gravaria no recibo um `order_id` que nao existe;
 * - a conexao dona vem do `app_shop_id` do corpo (guardado em
 *   `config.merchantId` da conexao);
 * - a 99Food nao manda ID de evento: a chave de dedupe e derivada do corpo;
 * - a resposta de sucesso e `{"errno":0,"errmsg":"ok"}`, e ela espera 6 s.
 *
 * Nada aqui toca a rota, a flag, a allowlist ou o servico do iFood.
 */
@Injectable()
export class NinetyNineFoodWebhookService {
  private readonly logger = new Logger(NinetyNineFoodWebhookService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly registry: AdapterRegistryService,
    private readonly connections: IntegrationConnectionsService,
    private readonly sync: IntegrationSyncService,
    private readonly tenantContext: TenantContextService,
    private readonly providerWebhooks: IntegrationProviderWebhookService,
  ) {}

  /**
   * Ordem das defesas, da mais barata para a mais cara: flag do ambiente,
   * teto de tamanho, forma do corpo, conexao, MD5.
   */
  async receive(input: {
    signature: string | null;
    headers: Record<string, string>;
    rawBody: Buffer;
  }) {
    this.assertEnabled();

    if (input.rawBody.length > MAX_NINETYNINE_FOOD_WEBHOOK_BODY_BYTES) {
      throw new PayloadTooLargeException('Corpo do webhook excede o limite.');
    }

    let body: unknown;
    try {
      body = parseNinetyNineFoodJson(input.rawBody);
    } catch {
      throw new BadRequestException('Corpo do webhook nao e JSON.');
    }
    const event = normalizeNinetyNineFoodEvent(body);
    if (!event.appShopId || !event.type) {
      throw new BadRequestException('Evento sem loja ou sem tipo.');
    }

    let candidates: WebhookConnection[];
    try {
      candidates = await this.providerWebhooks.resolveConnectionsForMerchant(
        NINETYNINE_FOOD_PROVIDER,
        event.appShopId,
      );
    } catch {
      // Banco fora, ou duas conexoes vivas reivindicando a mesma loja: nada
      // foi provado, e so a reentrega preserva o evento.
      throw ingestionUnavailable();
    }
    if (candidates.length === 0) {
      // A URL e UMA por app: a 99Food manda nela os eventos de todas as lojas
      // vinculadas, inclusive as que ainda nao tem conexao aqui. Recusar faria
      // ela reenviar sem fim. O evento e descartado com rastro; a resposta nao
      // carrega nada alem do proprio ack, entao quem esta de fora nao aprende
      // quais lojas existem.
      this.logger.warn(
        `Evento ${event.type} da loja ${event.appShopId} descartado: nenhuma conexao 99Food ativa para ela.`,
      );
      return NINETYNINE_FOOD_WEBHOOK_ACK;
    }

    const connection = await this.verified(candidates, input);
    if (!connection) throw rejected();

    const providerEventId = ninetyNineFoodEventKey(event, input.rawBody);
    const ingestion = this.ingest(connection, providerEventId, body, {
      headers: input.headers,
      eventType: event.type,
    });
    // O ack e definitivo do lado deles: so sai depois do CLAIM duravel do
    // recibo. Estourar o orcamento vira 503 (ela reenvia), nunca ack.
    const settled = await withinBudget(
      ingestion.then(
        (value) => ({ ok: true as const, value }),
        () => ({ ok: false as const }),
      ),
      this.ackBudgetMs(),
    );
    if (!settled || !settled.ok || isInFlightWithoutPayload(settled.value)) {
      throw ingestionUnavailable();
    }
    return NINETYNINE_FOOD_WEBHOOK_ACK;
  }

  /**
   * A primeira candidata cuja assinatura fecha. Adapter sem verificador NAO
   * libera a rota: sem quem confira, o correto e recusar todo mundo.
   */
  private async verified(
    candidates: WebhookConnection[],
    input: {
      rawBody: Buffer;
      signature: string | null;
      headers: Record<string, string>;
    },
  ): Promise<WebhookConnection | null> {
    for (const connection of candidates) {
      try {
        const adapter = this.registry.get(
          connection.provider,
          connection.adapterVersion,
        ) as VerifiableAdapter;
        if (typeof adapter.verifyWebhookSignature !== 'function') continue;
        const valid = await adapter.verifyWebhookSignature(
          this.connections.context(connection),
          {
            rawBody: input.rawBody,
            signature: input.signature,
            headers: input.headers,
          },
        );
        if (valid) return connection;
      } catch {
        // Credencial ilegivel ou adapter ausente nao autoriza ninguem.
      }
    }
    return null;
  }

  private ingest(
    connection: WebhookConnection,
    providerEventId: string,
    body: unknown,
    meta: { headers: Record<string, string>; eventType: string },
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
          providerEventId,
          headers: meta.headers,
          body,
          verifiedAdapterVersion: connection.adapterVersion,
          verifiedExecutionRevision: connection.executionRevision,
          verifiedWebhookSecretRevision: connection.webhookSecretRevision,
          source: 'PARTNER',
          // Recibo duravel agora, parser e persistencia depois: o detalhe do
          // pedido pode exigir uma ida a 99Food que nao cabe nos 6 s dela.
          defer: true,
        }),
    );
    running.catch((error: unknown) => {
      // So tipo do evento e codigo do erro. O corpo carrega nome, telefone e
      // endereco do cliente, e a assinatura e material de credencial.
      this.logger.error(
        `Falha ao ingerir evento ${meta.eventType} da 99Food: ${errorCode(error)}`,
      );
    });
    return running;
  }

  /** Espera do claim duravel, em ms, sempre abaixo dos 6 s da 99Food. */
  private ackBudgetMs(): number {
    const raw = Number(
      this.config.get<string | number>(
        'NINETYNINE_FOOD_WEBHOOK_ACK_BUDGET_MS',
        4_000,
      ),
    );
    return Number.isFinite(raw) ? Math.min(5_000, Math.max(1, raw)) : 4_000;
  }

  /**
   * Flag PROPRIA e desligada por padrao. Fora dela a rota responde 404, como
   * se nao existisse.
   *
   * Producao fica fechada aqui tambem, e nao so na flag: o kernel ja recusa
   * webhook e sync de qualquer provider que nao seja o iFood em producao, e
   * abrir esta porta la sem aquela revisao deixaria uma rota publica que
   * autentica e depois falha — pior que nao existir.
   */
  private assertEnabled() {
    const production =
      (this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production';
    // Producao so abre com a chave propria da 99Food
    // (`ninetyNineFoodProductionOpen`); sem ela, como sempre: fechada.
    const productionOpen = ninetyNineFoodProductionOpen(
      (key) => this.config.get<string>(key) ?? process.env[key],
    );
    if (
      (production && !productionOpen) ||
      this.config.get<string>('NINETYNINE_FOOD_WEBHOOK_ENABLED', 'false') !==
        'true'
    ) {
      throw new NotFoundException('Recurso indisponivel');
    }
  }
}

/** Espera `work` por no maximo `budgetMs`; `null` = prazo vencido. */
async function withinBudget<T>(
  work: Promise<T>,
  budgetMs: number,
): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const expiry = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([work, expiry]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Recibo em voo sem corpo gravado nao sobrevive a um crash: nao e ack. */
function isInFlightWithoutPayload(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as { inFlight?: unknown; durable?: unknown };
  return receipt.inFlight === true && receipt.durable !== true;
}

function errorCode(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return error instanceof Error ? error.name : 'UNKNOWN';
}

/** UMA resposta para toda recusa de autenticacao. */
function rejected() {
  return new UnauthorizedException('Webhook recusado.');
}

function ingestionUnavailable() {
  return new ServiceUnavailableException(
    'Evento nao pode ser confirmado de forma duravel agora.',
  );
}
