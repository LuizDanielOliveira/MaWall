import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  MetricsService,
  type PublicQuoteQuotaOutcome,
} from '../observability/metrics.service';
import { opaqueOperationalRef } from '../observability/safe-log';
import type { ResolvedStore } from './public-store-resolver.service';
import type { QuotaReservation, QuoteQuotaStore } from './quote-quota.store';

/** Toda decisao deste servico precisa das duas chaves de escopo, e so delas. */
type StoreScope = Pick<ResolvedStore, 'tenantId' | 'branchId'>;

export const QUOTE_QUOTA_STORE = 'QUOTE_QUOTA_STORE';

/** A janela do teto. Mesma unidade do `publicOrderHourlyCap`, por simetria. */
export const QUOTE_QUOTA_WINDOW_MS = 3_600_000;

/**
 * Codigo de erro proprio.
 *
 * A tela do storefront precisa distinguir "voce esta pedindo rapido demais"
 * (teto por IP, 429) de "a loja gastou o orcamento de consultas desta hora" —
 * a segunda nao e culpa de quem esta na tela e a saida dela e outra: esperar
 * alguns minutos ou trocar para retirada. Sem um codigo, a unica pista seria a
 * frase em portugues, que muda quando alguem melhora o texto.
 */
export const DELIVERY_QUOTE_QUOTA_EXCEEDED = 'DELIVERY_QUOTE_QUOTA_EXCEEDED';

/**
 * 503 e nao 429, pela MESMA razao ja escrita em
 * `PublicOrderService.assertWithinHourlyCap`: o problema nao e a taxa DESTE
 * cliente, que pode estar cotando pela primeira vez na vida. A loja e que esta
 * sem capacidade de consultar o provedor de mapas agora.
 */
export class DeliveryQuoteQuotaExceededException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: DELIVERY_QUOTE_QUOTA_EXCEEDED,
        message:
          'A loja atingiu o limite de consultas de entrega desta hora. ' +
          'Tente de novo em alguns minutos ou peca para retirar no balcao.',
        retryAfterSeconds,
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}

/** Definido em `MetricsService` porque e la que a serie e escrita. */
export type QuoteQuotaOutcome = PublicQuoteQuotaOutcome;

/**
 * Teto AGREGADO por filial sobre a unica rota publica que gasta dinheiro de
 * terceiro.
 *
 * O QUE FALTAVA. `POST /public/v1/s/:slug/quote` tinha apenas `@Throttle` por
 * IP (20 em 10 min). O slug de toda loja publicada e publico por definicao, e
 * um IP e a coisa mais barata que existe: com CGNAT ou um /64 IPv6 o mesmo
 * autor troca de endereco a cada requisicao e o teto por IP nunca chega a
 * disparar. Cada chamada que passa consome um geocode E uma rota da Mapbox,
 * ambos cobrados por requisicao — entao o teto por IP protegia o ritmo de UM
 * visitante e nao protegia a conta de ninguem.
 *
 * O que este servico acrescenta olha a LOJA, nao quem pede. E o mesmo desenho
 * do `publicOrderHourlyCap` e do `publicOrderChangeHourlyCapCents`, os dois
 * tetos agregados que ja existiam do lado do pedido; a diferenca e que ali
 * havia linha no banco para contar e aqui nao ha (cotar nao grava nada, de
 * proposito), entao a contagem mora no Redis.
 *
 * A RESERVA VEM ANTES DO PROVEDOR. Recusar depois do geocoder daria a mesma
 * resposta ao cliente e a MESMA fatura a plataforma — que e precisamente o
 * custo que o teto existe para conter.
 */
@Injectable()
export class QuoteQuotaService implements OnModuleDestroy {
  private readonly logger = new Logger(QuoteQuotaService.name);

  constructor(
    @Inject(QUOTE_QUOTA_STORE) private readonly store: QuoteQuotaStore,
    private readonly metrics: MetricsService,
  ) {}

  /**
   * Tenta gastar uma cotacao do orcamento da filial.
   *
   * `cap <= 0` desliga o teto, igual ao `publicOrderHourlyCap`. Duas
   * configuracoes vizinhas com semanticas opostas para o mesmo numero seriam
   * pior que a folga: quem escrever 0 na coluna do lado espera a mesma coisa
   * dos dois lados.
   */
  async reserve(store: StoreScope, cap: number): Promise<QuotaReservation> {
    if (!Number.isFinite(cap) || cap <= 0) {
      return {
        allowed: true,
        used: 0,
        limit: 0,
        resetInMs: 0,
        degraded: false,
      };
    }

    const limit = Math.trunc(cap);
    const reservation = await this.store.reserve(
      keyFor(store),
      limit,
      QUOTE_QUOTA_WINDOW_MS,
    );

    if (reservation.degraded) this.metrics.observeQuoteQuotaDegraded();

    if (!reservation.allowed) {
      // A filial vai para o LOG e nao para o rotulo da metrica: o `/metrics`
      // desta API e afirmado por teste como livre de identificador de cliente,
      // e uma serie por filial faria a cardinalidade crescer com o numero de
      // clientes da plataforma. Quem precisa do numero por filial tem
      // `GET /v1/storefront/config`, que ja e autenticado e escopado.
      //
      // E vai HASHEADA (`opaqueOperationalRef`): correlacionar duas linhas do
      // mesmo restaurante e o que o plantao precisa; saber qual restaurante e,
      // nao — e a coleta de logs ainda nao tem redacao provada por gate.
      this.logger.warn(
        JSON.stringify({
          event: 'public_quote_quota_exceeded',
          branchRef: opaqueOperationalRef(
            `${store.tenantId}:${store.branchId}`,
          ),
          used: reservation.used,
          limit,
          resetInSeconds: Math.ceil(reservation.resetInMs / 1000),
        }),
      );
    }

    return reservation;
  }

  /** Leitura para painel. Nunca decide nada — ver o comentario da interface. */
  async snapshot(store: StoreScope, cap: number) {
    const limit = Number.isFinite(cap) && cap > 0 ? Math.trunc(cap) : 0;
    const snapshot = await this.store.peek(keyFor(store));
    return {
      limit,
      used: snapshot.used,
      remaining: limit > 0 ? Math.max(0, limit - snapshot.used) : null,
      resetInSeconds: Math.ceil(snapshot.resetInMs / 1000),
    };
  }

  /**
   * O contador que o dono da plataforma le no scrape.
   *
   * Sem rotulo de tenant nem de filial, pelo motivo acima. O que ele responde
   * e a pergunta que paga a conta: quantas chamadas pagas sairam, quantas
   * foram recusadas pelo teto e quantas foram servidas de graca pela cotacao
   * ja congelada.
   */
  record(outcome: QuoteQuotaOutcome) {
    this.metrics.observeQuoteQuota(outcome);
  }

  async onModuleDestroy() {
    await this.store.close();
  }
}

/**
 * A chave carrega tenant E filial.
 *
 * Sem o tenant, dois restaurantes diferentes com o mesmo `branchId` (o id e
 * uuid, mas o invariante nao pode depender disso) dividiriam orcamento — uma
 * loja fecharia a cotacao da outra. Com ele, o isolamento e o mesmo de toda
 * consulta deste modulo.
 */
function keyFor(store: StoreScope) {
  return `restaurant-os:quote-quota:${store.tenantId}:${store.branchId}`;
}
