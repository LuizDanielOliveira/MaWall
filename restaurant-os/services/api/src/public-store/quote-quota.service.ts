import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import {
  MetricsService,
  type PublicQuoteQuotaOutcome,
} from '../observability/metrics.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { opaqueOperationalRef } from '../observability/safe-log';
import type { ResolvedStore } from './public-store-resolver.service';
import type {
  QuotaReservation,
  QuoteQuotaStore,
} from '../common/quota-window.store';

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
        // A ESPERA REAL, e nao "alguns minutos".
        //
        // A janela desta cota e de uma HORA. Mandar o cliente "tentar em alguns
        // minutos" contra ela e pior que nao dizer nada: ele volta, recebe a
        // mesma recusa e desiste da loja achando que o site esta quebrado —
        // quando a saida honesta (pedir para retirar) estava disponivel o tempo
        // todo. O numero sai da MESMA reserva que virou o `Retry-After`.
        // "Toque em Mudar para retirada": e o botao que ja esta na tela
        // (`switchToPickup` no storefront), nao um pedido a um humano.
        message:
          'A loja atingiu o limite de consultas de entrega desta hora. ' +
          `Tente de novo em ${describeWait(retryAfterSeconds)}, ou toque em Mudar para retirada e envie agora.`,
        retryAfterSeconds,
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}

/**
 * Espera em portugues de gente, arredondada PARA CIMA.
 *
 * Arredondar para baixo produziria "1 minuto" para 119 segundos e o cliente
 * voltaria cedo demais, para a mesma recusa. Prometer a mais e barato; prometer
 * a menos e o que queima a confianca na frase seguinte.
 */
function describeWait(seconds: number) {
  if (seconds <= 90) return 'um minuto';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} minutos`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? 'uma hora' : `${hours} horas`;
}

/** Definido em `MetricsService` porque e la que a serie e escrita. */
export type QuoteQuotaOutcome = PublicQuoteQuotaOutcome;

/**
 * A reserva, mais os dois numeros que a RESPOSTA precisa e que ate aqui cada
 * chamador tinha de derivar sozinho.
 *
 * `resetInMs` sempre existiu, mas cru: quem responde ao cliente precisa de
 * segundos inteiros (o cabecalho `Retry-After` do HTTP so aceita isso) e quem
 * escreve a mensagem precisa de um INSTANTE, para dizer "ate 20:15" em vez de
 * "aguarde alguns segundos" contra uma janela de uma hora. Derivar nos dois
 * lugares e como ter dois relogios: eles divergem no dia em que alguem
 * arredondar diferente.
 */
export type QuoteQuotaReservation = QuotaReservation & {
  /**
   * Pronto para `Retry-After`: inteiro e nunca zero.
   *
   * Zero significaria "tente de novo agora" e devolveria o cliente direto para
   * a mesma recusa. So faz sentido quando `allowed` e falso — com a reserva
   * aceita ele e apenas quanto falta para a janela virar.
   */
  retryAfterSeconds: number;
  /** Quando a janela reabre (epoch ms). Vira o "ate HH:MM" do alerta. */
  resetAtMs: number;
};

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

  /**
   * `signals` e `@Optional()` porque tres specs deste modulo constroem este
   * serviço com dois argumentos e eles nao sao meus para reescrever. Ausente,
   * o teto continua recusando igual — o que se perde e so o aviso, e um teto
   * que enforca sem avisar ainda e melhor que um teste quebrado em massa. Em
   * producao ele SEMPRE chega: vem de `ObservabilityModule`, que e `@Global`.
   */
  constructor(
    @Inject(QUOTE_QUOTA_STORE) private readonly store: QuoteQuotaStore,
    private readonly metrics: MetricsService,
    @Optional()
    private readonly signals?: PublicStorefrontSignalsService,
  ) {}

  /**
   * Tenta gastar uma cotacao do orcamento da filial.
   *
   * `cap <= 0` desliga o teto, igual ao `publicOrderHourlyCap`. Duas
   * configuracoes vizinhas com semanticas opostas para o mesmo numero seriam
   * pior que a folga: quem escrever 0 na coluna do lado espera a mesma coisa
   * dos dois lados.
   */
  async reserve(
    store: StoreScope,
    cap: number,
  ): Promise<QuoteQuotaReservation> {
    if (!Number.isFinite(cap) || cap <= 0) {
      return decorate({
        allowed: true,
        used: 0,
        limit: 0,
        resetInMs: 0,
        degraded: false,
      });
    }

    const limit = Math.trunc(cap);
    const reservation = await this.store.reserve(
      keyFor(store),
      limit,
      QUOTE_QUOTA_WINDOW_MS,
    );

    if (reservation.degraded) this.metrics.observeQuoteQuotaDegraded();

    if (!reservation.allowed) {
      // O AVISO QUE FALTAVA. Ate aqui a unica marca de que a loja tinha ficado
      // sem cotacao de entrega era o `logger.warn` abaixo — e log nao acorda
      // ninguem. Enquanto a janela nao vira, TODO cliente que informar endereco
      // recebe 503; a loja vira so-retirada sem que o dono tenha decidido isso,
      // e sem que ele fique sabendo. Agora vira alerta na mesma central onde ele
      // ja olha mesa atrasada, com a hora em que a cotacao volta.
      //
      // Sem `await` e sem poder lancar: `PublicStorefrontSignalsService` isola a
      // falha do assinante. A recusa nao pode depender de o alerta ter dado
      // certo — ela e a defesa.
      this.signals?.deliveryQuoteQuotaExhausted(store, reservation.resetInMs);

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

    return decorate(reservation);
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

/**
 * UM lugar so converte `resetInMs` no que a borda precisa.
 *
 * A tela dizia "aguarde alguns segundos" contra uma janela de uma hora porque
 * o numero verdadeiro nunca saia daqui em forma utilizavel. Agora sai: o
 * controller le `retryAfterSeconds` e o alerta le `resetAtMs`, e os dois estao
 * olhando para a MESMA reserva.
 *
 * O piso de 1 segundo e do protocolo, nao da regra: `Retry-After: 0` manda o
 * cliente tentar imediatamente e recebe a mesma recusa — um laco educado.
 */
function decorate(reservation: QuotaReservation): QuoteQuotaReservation {
  const resetInMs =
    Number.isFinite(reservation.resetInMs) && reservation.resetInMs > 0
      ? reservation.resetInMs
      : 0;
  return {
    ...reservation,
    retryAfterSeconds: Math.max(1, Math.ceil(resetInMs / 1000)),
    resetAtMs: Date.now() + resetInMs,
  };
}
