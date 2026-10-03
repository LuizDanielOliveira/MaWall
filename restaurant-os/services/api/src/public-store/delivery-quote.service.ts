import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource } from '@prisma/client';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  totalWithCoupon,
  type CouponCustomerReason,
} from '../coupons/coupon-rules';
import {
  CouponsService,
  type AppliedCoupon,
  type QuotedCouponOutcome,
} from '../coupons/coupons.service';
import { PrismaService } from '../database/prisma.service';
import { measureRouteDistance } from '../delivery/delivery-distance.service';
import { feeForDistance, normalizeConfig } from '../delivery/delivery-zones';
import { RoutingProvider } from '../delivery/routing-provider';
import { isPreciseEnough, type PrecisionCandidate } from './address-precision';
import type { BrazilianAddress } from './brazilian-address';
import type { ResolvedStore } from './public-store-resolver.service';
import { publicStoreTokenKeyring } from './public-store-token-keyring';

/** Cotacao vale 30 min: o suficiente para escolher a comida, nao para o CEP mudar de faixa. */
const QUOTE_TTL_MS = 30 * 60_000;

export const DELIVERY_LOCATION_UNAVAILABLE = 'DELIVERY_LOCATION_UNAVAILABLE';
const LOCATION_UNAVAILABLE_MESSAGE =
  'Não foi possível localizar este endereço agora. Confira o CEP e o número e tente novamente.';

export type QuoteAddress = {
  street: string;
  number: string;
  complement: string | null;
  district: string;
  city: string;
  state: string;
  postalCode: string;
  reference: string | null;
};

/**
 * O que o token CARREGA — e portanto o que ninguem consegue mexer sem a chave.
 *
 * Tudo que decide dinheiro (taxa), obrigacao (dentro da area) e destino
 * (coordenada, endereco) esta aqui dentro. O corpo do POST /orders manda so o
 * token; se um destes campos viesse do corpo, o cliente escolheria a propria
 * taxa de entrega.
 */
export type QuoteTokenPayload = {
  tenantId: string;
  branchId: string;
  /** Verified session that requested the address; never taken from the body. */
  accountId?: string | null;
  rewardProductId?: string | null;
  latitude: number | null;
  longitude: number | null;
  precisionSource: GeocodePrecisionSource | null;
  precisionMeters: number | null;
  distanceMeters: number;
  feeCents: number;
  withinRange: boolean;
  /** Taxa calculada por linha reta porque o roteador nao respondeu. */
  estimated: boolean;
  address: QuoteAddress;
  /** Epoch em ms. */
  exp: number;
  /**
   * Minutos prometidos, quando houve rota de verdade.
   *
   * Nao entra em nenhuma decisao de dinheiro — esta aqui para o
   * reaproveitamento (`reuse`) conseguir devolver a MESMA tela que a cotacao
   * original devolveu. Sem ele o cliente veria a previsao sumir no caminho
   * degradado e acharia que algo quebrou.
   */
  etaMinutes?: number | null;
  /**
   * Impressao digital dos insumos que DECIDEM a taxa: CEP, numero, pino e GPS.
   *
   * Existe para uma pergunta so, respondida em `reuse`: "esta requisicao pede
   * exatamente o que esta cotacao ja respondeu?". Guardar a coordenada
   * vencedora nao bastaria — ela e o RESULTADO da disputa entre geocoder, GPS e
   * pino, e duas entradas diferentes podem produzir a mesma vencedora enquanto
   * uma terceira entrada, com o pino movido, produziria outra taxa.
   *
   * Opcional porque token emitido antes desta mudanca nao tem o campo. O efeito
   * de faltar e o correto: `reuse` recusa e a cotacao segue o caminho normal.
   */
  inputsFingerprint?: string;
  /**
   * O CUPOM (D1) — pelo mesmo motivo da taxa, e com uma diferenca importante.
   *
   * O que viaja assinado e a IDENTIDADE do cupom, nao o valor dele. `couponId`
   * e o que o `POST /orders` obedece; `discountCents` e `subtotalCents` sao o
   * que o cliente VIU, e existem para o registro e para a conferencia, nao para
   * a conta. O valor final e recalculado no envio contra o subtotal de verdade
   * (ver `CouponsService.resolveForOrder`), porque o subtotal da cotacao vem da
   * tela: aceita-lo como dinheiro deixaria o cliente informar um subtotal
   * inflado e ganhar um desconto percentual maior que a propria sacola.
   *
   * O QUE ISTO IMPEDE, EM UMA FRASE: o corpo do pedido nao carrega nem o codigo
   * nem o valor do cupom. Sem o token, nao ha desconto — do mesmo jeito que sem
   * o token nao ha taxa.
   *
   * Opcionais porque token de antes desta frente nao os tem, e a ausencia
   * significa exatamente "pedido sem cupom", que e o caminho da maioria.
   */
  couponId?: string | null;
  couponCode?: string | null;
  discountCents?: number;
  /** O subtotal contra o qual o desconto acima foi calculado. Previsao da tela. */
  subtotalCents?: number;
  /**
   * A modalidade desta cotacao.
   *
   * Registrada para o token dizer o que ele e: uma cotacao de RETIRADA nao tem
   * endereco nem taxa, e sem este campo ela seria indistinguivel de uma cotacao
   * de entrega degradada (aquela em que o geocoder falhou e tudo veio zerado).
   * A decisao de dinheiro nao depende dele — `resolveForOrder` reconfere a
   * modalidade REAL do pedido contra `appliesToPickup`/`appliesToDelivery`.
   */
  fulfillment?: 'PICKUP' | 'DELIVERY';
};

/** O cupom como a TELA o recebe. Ver `AppliedCoupon` para o porque de `rule`. */
export type QuotedCoupon = {
  applied: boolean;
  code: string | null;
  discountCents: number;
  rule: AppliedCoupon['rule'] | null;
  /**
   * POR QUE O CUPOM DIGITADO NAO VALE PARA ESTA CONTA (02/10/2026). Opcional e
   * presente SO com `applied: false` + sessao de conta valida + cupom que
   * existe, e de quem pede e e PUBLICO — ver `COUPON_CUSTOMER_REASON`. A tela
   * mostra a frase dela (nunca "aplicado") e oferece "Remover cupom". Sem as
   * condicoes a chave nem existe, e a recusa anonima segue byte a byte igual.
   */
  reason?: CouponCustomerReason;
  /**
   * QUANTO FALTA (contrato c7, onda R1): o piso do cupom, presente SO junto de
   * `reason: 'MIN_SUBTOTAL'` (conta logada + cupom publico dela). A sacola
   * calcula "faltam R$ X" com o proprio subtotal. Sem o motivo, a chave nem
   * existe.
   */
  minSubtotalCents?: number;
};

export type PublicDeliveryQuote = {
  address: {
    street: string;
    district: string;
    city: string;
    state: string;
    postalCode: string;
  };
  coordinate: { latitude: number; longitude: number } | null;
  precision: { source: string; meters: number; preciseEnough: boolean };
  delivery: {
    withinRange: boolean;
    feeCents: number;
    distanceMeters: number;
    etaMinutes: number | null;
    /**
     * `true` = taxa por linha reta, roteador fora do ar. Vai para a tela e
     * para a caixa de entrada: o operador precisa saber que o numero e um
     * palpite antes de mandar o entregador.
     */
    estimated: boolean;
  };
  /**
   * O cupom desta cotacao. `null` = a loja nao tem promocao aplicavel E o
   * cliente nao digitou codigo nenhum.
   *
   * `applied: false` com `discountCents: 0` e a resposta de TODA recusa —
   * codigo inexistente, expirado, esgotado, fora da modalidade ou abaixo do
   * piso. Uma frase por motivo seria um oraculo de enumeracao: bastaria um
   * dicionario para descobrir quais promocoes a loja tem no ar.
   */
  coupon: QuotedCoupon | null;
  /**
   * A conta fechada, do jeito que a tela mostra.
   *
   * Existe porque o cliente precisa ver TRES numeros que vem de tres lugares
   * diferentes (cardapio, medidor de distancia, cupom) somando um so. Deixar a
   * tela somar sozinha e como o total do botao e o total cobrado divergem em um
   * centavo de arredondamento e ninguem descobre ate a reclamacao.
   */
  totals: {
    subtotalCents: number;
    feeCents: number;
    discountCents: number;
    totalCents: number;
  };
  quoteToken: string;
};

export type QuoteRequest = {
  items?: { productId: string; quantity: number }[];
  address: BrazilianAddress | null;
  number: string;
  complement: string | null;
  reference: string | null;
  coordinate: PrecisionCandidate | null;
  /** Ver `quoteInputsFingerprint`. Viaja assinado dentro do token. */
  inputsFingerprint: string;
  /**
   * O CUPOM digitado pelo cliente, cru. `normalizeCouponCode` limpa.
   *
   * Ausente e o caminho da maioria e nao desliga nada: a promocao automatica da
   * filial (frete gratis acima de X) e avaliada do mesmo jeito.
   */
  couponCode?: string | null;
  /**
   * O subtotal da sacola COMO A TELA A SOMA. Previsao, nunca dinheiro.
   *
   * Serve a uma coisa so: mostrar o desconto antes de existir pedido. O valor
   * que vale e recalculado no envio contra o cardapio. Ausente conta como zero,
   * e o efeito e o correto — nenhum cupom com piso de subtotal se aplica.
   */
  subtotalCents?: number;
  /**
   * A CONTA DO CLIENTE por tras do Bearer OPCIONAL de `POST /quote` (Loja App
   * v5, S-13) — `null`/ausente e visitante. Quem consome e `resolveForQuote`
   * (B1): um cupom preso a OUTRA conta responde `applied: false`, uniforme.
   * A cotacao em si (taxa, distancia, coordenada) nao depende dele.
   */
  accountId?: string | null;
};

/** Os insumos que mudam a TAXA. Complemento e referencia nao estao aqui. */
export type QuoteInputs = {
  postalCode: string;
  number: string;
  pin?: { latitude: number; longitude: number } | null;
  gps?: {
    latitude: number;
    longitude: number;
    accuracyMeters: number;
  } | null;
};

/**
 * Impressao digital dos insumos que decidem a taxa.
 *
 * Nao e segredo e nao precisa ser: ela viaja dentro de um token assinado, e
 * quem forjasse uma impressao digital diferente so conseguiria fazer o
 * reaproveitamento RECUSAR. Coordenadas entram arredondadas em 6 casas (~11 cm)
 * para que ruido de ponto flutuante do JSON nao transforme a mesma tela em duas
 * entradas diferentes.
 */
export function quoteInputsFingerprint(inputs: QuoteInputs) {
  const round = (value: number) => Number(value.toFixed(6));
  const canonical = JSON.stringify([
    inputs.postalCode.replace(/\D/g, ''),
    inputs.number.trim().toLowerCase(),
    inputs.pin
      ? [round(inputs.pin.latitude), round(inputs.pin.longitude)]
      : null,
    inputs.gps
      ? [
          round(inputs.gps.latitude),
          round(inputs.gps.longitude),
          Math.round(inputs.gps.accuracyMeters),
        ]
      : null,
  ]);
  return createHash('sha256')
    .update(canonical)
    .digest('base64url')
    .slice(0, 32);
}

/**
 * Quanto custa levar ate ali — e como congelar essa resposta.
 *
 * Duas decisoes moram aqui:
 *
 *   1. A taxa sai da distancia de ROTA, nao da linha reta. Um rio, uma via
 *      expressa sem retorno ou um muro entre a loja e o cliente nao aparecem na
 *      geometria e aparecem na gasolina do entregador. Quando o roteador cai,
 *      caimos para linha reta e MARCAMOS — taxa estimada e um fato operacional,
 *      nao um detalhe de implementacao.
 *
 *   2. A cotacao vira um token ASSINADO em vez de uma linha no banco. Cotar e
 *      barato e anonimo: um robo pediria mil cotacoes e encheria uma tabela que
 *      alguem teria que limpar. O token carrega o proprio estado, expira
 *      sozinho e nao deixa lixo.
 */
@Injectable()
export class DeliveryQuoteService {
  private readonly logger = new Logger(DeliveryQuoteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingProvider,
    private readonly config: ConfigService,
    /*
     * O CUPOM ENTRA AQUI, ACIMA DO MEDIDOR — e nunca dentro dele (K6).
     *
     * `measureRouteDistance` devolve metros e nao sabe o que e promocao. A
     * separacao nao e estetica: o BALCAO usa o mesmo medidor para cotar uma
     * entrega tirada no PDV, entao um medidor que conhecesse cupom levaria
     * desconto do link publico para dentro de uma venda onde ninguem digitou
     * codigo. Desconto e camada do storefront; distancia e camada de entregas.
     *
     * Ultimo parametro de proposito, como `PaymentChargesService` em
     * `PublicOrderService`: este servico e montado a mao em specs, e uma
     * dependencia no meio da lista deslocaria em silencio todas as outras.
     */
    private readonly coupons: CouponsService,
  ) {}

  async quote(
    store: ResolvedStore,
    request: QuoteRequest,
  ): Promise<PublicDeliveryQuote> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: store.branchId, tenantId: store.tenantId },
      select: { latitude: true, longitude: true, deliveryConfig: true },
    });

    const config = normalizeConfig(branch?.deliveryConfig);
    const destination = request.coordinate;

    let distanceMeters = 0;
    let etaMinutes: number | null = null;
    let feeCents = 0;
    let withinRange = true;
    let estimated: boolean;

    const origin =
      branch?.latitude != null && branch?.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude }
        : null;

    if (!origin) {
      // A filial nunca marcou onde fica. Nao da para cobrar por distancia que
      // nao existe, e recusar o pedido puniria o cliente por uma configuracao
      // que so o dono do restaurante consegue arrumar. Mesma escolha do
      // `DeliveryService.create`: taxa zero e o acerto acontece na porta.
      estimated = true;
    } else if (!destination) {
      // Sem destino nao medimos distancia. Uma falha do geocoder nao prova
      // que o endereco fica fora da area e nao pode virar uma recusa assinada
      // por 30 minutos. O cliente pode tentar de novo sem mudar de endereco.
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: DELIVERY_LOCATION_UNAVAILABLE,
        message: LOCATION_UNAVAILABLE_MESSAGE,
        userMessage: LOCATION_UNAVAILABLE_MESSAGE,
      });
    } else {
      const measured = await this.measure(origin, {
        lat: destination.latitude,
        lng: destination.longitude,
      });
      distanceMeters = measured.distanceMeters;
      etaMinutes = measured.etaMinutes;
      estimated = measured.estimated;

      const zone = feeForDistance(distanceMeters / 1000, config);
      feeCents = zone.outOfRange ? 0 : zone.feeCents;
      withinRange = !zone.outOfRange;
    }

    const address: QuoteAddress = {
      street: request.address?.street ?? '',
      number: request.number,
      complement: request.complement,
      district: request.address?.district ?? '',
      city: request.address?.city ?? '',
      state: request.address?.state ?? '',
      postalCode: request.address?.postalCode ?? '',
      reference: request.reference,
    };

    /*
     * O CUPOM, DEPOIS DA TAXA E SO DEPOIS DELA.
     *
     * A ordem e obrigatoria e nao e detalhe: `FREE_SHIPPING` desconta
     * exatamente `feeCents`, entao um cupom avaliado antes da medicao daria
     * zero de desconto em toda entrega — e o cliente veria "frete gratis
     * aplicado" com a taxa cheia na linha de baixo.
     *
     * FORA DA AREA NAO GANHA CUPOM. `withinRange: false` significa que este
     * pedido nao vai virar entrega nenhuma; aplicar promocao ali so serviria
     * para o cliente ver um desconto numa tela que ja o esta mandando para a
     * retirada.
     */
    /*
     * A PROMOCAO SO E APLICADA QUANDO A TELA CONSEGUE MOSTRA-LA.
     *
     * `subtotalCents` ausente nao e "sacola vazia": e uma tela que nao conhece
     * o campo (aba aberta desde antes desta frente, cache, um cliente da API
     * escrito por terceiro). Aplicar desconto para ela produziria o pior
     * desfecho possivel — o servidor gravando um total menor do que o que a
     * pessoa esta lendo na propria tela, sem uma linha explicando de onde veio
     * a diferenca. Sem o campo, nenhuma consulta de cupom acontece.
     */
    const wantsCouponAwareQuote = request.subtotalCents !== undefined;
    const subtotalCents = Math.max(0, Math.trunc(request.subtotalCents ?? 0));
    const outcome: QuotedCouponOutcome | null =
      withinRange && wantsCouponAwareQuote
        ? await this.coupons.quoteCoupon(store, {
            code: request.couponCode,
            fulfillment: 'DELIVERY',
            subtotalCents,
            deliveryFeeCents: feeCents,
            // O Bearer opcional da conta (S-13): sem ele o cupom preso a
            // conta e recusado na cotacao, e a tela nao promete um desconto
            // que o envio vai negar. Com ele, tambem "so no 1o pedido" e a
            // cota por telefone ja decidem aqui (02/10/2026).
            accountId: request.accountId ?? null,
            items: request.items,
          })
        : null;
    const coupon = outcome?.coupon ?? null;
    const discountCents = coupon?.discountCents ?? 0;

    const payload: QuoteTokenPayload = {
      tenantId: store.tenantId,
      branchId: store.branchId,
      accountId: request.accountId ?? null,
      rewardProductId: coupon?.rule.rewardProductId ?? null,
      latitude: destination?.latitude ?? null,
      longitude: destination?.longitude ?? null,
      precisionSource: destination?.source ?? null,
      precisionMeters: destination?.meters ?? null,
      distanceMeters,
      feeCents,
      withinRange,
      estimated,
      address,
      exp: Date.now() + QUOTE_TTL_MS,
      etaMinutes,
      inputsFingerprint: request.inputsFingerprint,
      couponId: coupon?.couponId ?? null,
      couponCode: coupon?.code ?? null,
      discountCents,
      subtotalCents,
      fulfillment: 'DELIVERY',
    };

    return {
      address: {
        street: address.street,
        district: address.district,
        city: address.city,
        state: address.state,
        postalCode: address.postalCode,
      },
      coordinate: destination
        ? { latitude: destination.latitude, longitude: destination.longitude }
        : null,
      precision: {
        source: destination?.source ?? GeocodePrecisionSource.CEP_CENTROID,
        meters: destination?.meters ?? 0,
        preciseEnough: isPreciseEnough(destination),
      },
      delivery: {
        withinRange,
        feeCents,
        distanceMeters,
        etaMinutes,
        estimated,
      },
      coupon: quotedCoupon(
        request.couponCode,
        coupon,
        outcome?.reason,
        outcome?.minSubtotalCents,
      ),
      totals: {
        subtotalCents,
        feeCents,
        discountCents,
        totalCents: totalWithCoupon({
          subtotalCents,
          deliveryFeeCents: feeCents,
          discountCents,
        }),
      },
      quoteToken: this.issueQuoteToken(payload),
    };
  }

  /**
   * A COTACAO DA RETIRADA — a mesma porta, sem o geocoder.
   *
   * Existe porque cupom nao e assunto de entrega: quem busca no balcao tambem
   * digita `BEMVINDO10`, e sem este caminho a unica forma de precificar um
   * cupom seria mandar quem vai retirar preencher um CEP que ninguem vai usar.
   *
   * O QUE ELA NAO FAZ, e e por isso que ela e barata: nao resolve endereco, nao
   * chama roteador, nao consome a cota agregada da filial. Cotar retirada custa
   * uma consulta ao banco e nada de terceiro — e por isso ela NAO pode passar
   * pelo mesmo teto que existe para proteger a fatura da Mapbox (regra de porta
   * do plano, §3: o teto agregado vale "so quando `fulfillment=DELIVERY`").
   *
   * O token que sai daqui carrega `withinRange: true` e taxa zero. Ele nao e
   * aceito como cotacao de entrega: o `POST /orders` de uma entrega exige
   * endereco e coordenada, e um token de retirada nao tem nenhum dos dois.
   */
  async quotePickup(
    store: ResolvedStore,
    request: {
      couponCode?: string | null;
      items?: { productId: string; quantity: number }[];
      subtotalCents?: number;
      /** TABLE previews retain their subtotal but must never resolve a coupon. */
      allowCoupons?: boolean;
      /** Ver `QuoteRequest.accountId` — o Bearer opcional da conta (S-13). */
      accountId?: string | null;
    },
  ): Promise<PublicDeliveryQuote> {
    const subtotalCents = Math.max(0, Math.trunc(request.subtotalCents ?? 0));
    // `subtotalCents` ausente ou allowCoupons=false impede consultar
    // cupons. O controller usa o segundo para TABLE e o primeiro quando PUBLIC_COUPON esta off; assim nem
    // codigo digitado, nem promocao automatica/free-shipping escapam pela rota
    // de cotacao.
    const outcome: QuotedCouponOutcome | null =
      request.subtotalCents !== undefined && request.allowCoupons !== false
        ? await this.coupons.quoteCoupon(store, {
            code: request.couponCode,
            fulfillment: 'PICKUP',
            subtotalCents,
            deliveryFeeCents: 0,
            // Mesma regra da entrega: a conta do Bearer opcional decide se um
            // cupom preso a conta pode ser cotado (S-13) e, desde 02/10, se o
            // "so no 1o pedido"/cota por telefone ja recusam na sacola.
            accountId: request.accountId ?? null,
            items: request.items,
          })
        : null;
    const coupon = outcome?.coupon ?? null;
    const discountCents = coupon?.discountCents ?? 0;

    const address: QuoteAddress = {
      street: '',
      number: '',
      complement: null,
      district: '',
      city: '',
      state: '',
      postalCode: '',
      reference: null,
    };

    const payload: QuoteTokenPayload = {
      tenantId: store.tenantId,
      branchId: store.branchId,
      latitude: null,
      accountId: request.accountId ?? null,
      rewardProductId: coupon?.rule.rewardProductId ?? null,
      longitude: null,
      precisionSource: null,
      precisionMeters: null,
      distanceMeters: 0,
      feeCents: 0,
      withinRange: true,
      estimated: false,
      address,
      exp: Date.now() + QUOTE_TTL_MS,
      etaMinutes: null,
      couponId: coupon?.couponId ?? null,
      couponCode: coupon?.code ?? null,
      discountCents,
      subtotalCents,
      fulfillment: 'PICKUP',
    };

    return {
      address: {
        street: '',
        district: '',
        city: '',
        state: '',
        postalCode: '',
      },
      coordinate: null,
      precision: {
        source: GeocodePrecisionSource.CEP_CENTROID,
        meters: 0,
        preciseEnough: false,
      },
      delivery: {
        withinRange: true,
        feeCents: 0,
        distanceMeters: 0,
        etaMinutes: null,
        estimated: false,
      },
      coupon: quotedCoupon(
        request.couponCode,
        coupon,
        outcome?.reason,
        outcome?.minSubtotalCents,
      ),
      totals: {
        subtotalCents,
        feeCents: 0,
        discountCents,
        totalCents: totalWithCoupon({
          subtotalCents,
          deliveryFeeCents: 0,
          discountCents,
        }),
      },
      quoteToken: this.issueQuoteToken(payload),
    };
  }

  /**
   * O CAMINHO DE VOLTA quando o teto agregado da filial estourou.
   *
   * O que NAO pode acontecer quando a quota fecha: o cliente montar a sacola,
   * digitar o endereco e ficar sem saida. Para a maior parte de quem esta no
   * meio do checkout, a resposta ja existe e ja foi paga — o token que ele
   * recebeu na consulta anterior congela taxa, distancia e coordenada por 30
   * minutos, e devolve-lo custa uma verificacao de HMAC e nenhuma chamada
   * externa.
   *
   * TRES CONDICOES, e a terceira e a que importa:
   *
   *   1. o token e valido, e desta loja, e ainda nao expirou (`verifyQuoteToken`
   *      ja responde as tres);
   *   2. ele carrega `inputsFingerprint` — token velho, de antes desta mudanca,
   *      nao carrega e por isso nao e reaproveitado;
   *   3. a impressao digital dos insumos desta requisicao e IGUAL a dele. CEP,
   *      numero, pino e GPS sao o que decide a taxa; se qualquer um mudou, esta
   *      e outra entrega e devolver a taxa antiga mandaria o entregador para um
   *      lugar por um preco de outro.
   *
   * O QUE MUDA NO TOKEN DEVOLVIDO: apenas complemento e referencia, que o
   * cliente pode ter digitado depois da ultima cotacao e que nao entram em
   * nenhuma conta — sao o que o entregador le na porta. `exp` NAO e renovado:
   * congelar taxa por 30 minutos e a regra, e estender a validade a cada
   * reaproveitamento faria uma cotacao viver para sempre enquanto a loja
   * estivesse com o teto cheio, inclusive depois de o dono reajustar as zonas.
   *
   * Nada aqui e devolvido "por baixo dos panos": a resposta e byte a byte a
   * mesma que a cotacao original produziu para os mesmos insumos, inclusive o
   * `estimated`, que continua dizendo se a taxa foi medida ou chutada.
   */
  reuse(
    store: Pick<ResolvedStore, 'tenantId' | 'branchId'>,
    token: unknown,
    inputsFingerprint: string,
    text: { complement: string | null; reference: string | null },
    couponsEnabled = true,
    accountId: string | null = null,
  ): PublicDeliveryQuote | null {
    const payload = this.verifyQuoteToken(token, store);
    if (!payload?.inputsFingerprint) return null;
    if ((payload.accountId ?? null) !== accountId) return null;
    // A reward preview also depends on the basket. Recalculate instead of
    // replaying a discount after its product was removed or changed.
    if (payload.rewardProductId) return null;
    if (!safeEquals(payload.inputsFingerprint, inputsFingerprint)) return null;
    // Versoes antigas assinavam `withinRange: false` tambem quando o geocoder
    // falhava. Nao perpetue esse negativo sem distancia pelo caminho de quota.
    if (
      !payload.withinRange &&
      (payload.latitude == null || payload.longitude == null)
    ) {
      return null;
    }
    // Um token assinado antes de PUBLIC_COUPON ser desligado nao pode
    // reativar o desconto pelo caminho degradado de quota.
    if (!couponsEnabled && payload.couponId) return null;

    const address: QuoteAddress = {
      ...payload.address,
      complement: text.complement,
      reference: text.reference,
    };
    const refreshed: QuoteTokenPayload = { ...payload, address };

    const hasCoordinate =
      payload.latitude !== null && payload.longitude !== null;

    return {
      address: {
        street: address.street,
        district: address.district,
        city: address.city,
        state: address.state,
        postalCode: address.postalCode,
      },
      coordinate: hasCoordinate
        ? {
            latitude: payload.latitude as number,
            longitude: payload.longitude as number,
          }
        : null,
      precision: {
        source: payload.precisionSource ?? GeocodePrecisionSource.CEP_CENTROID,
        meters: payload.precisionMeters ?? 0,
        preciseEnough: isPreciseEnough(
          hasCoordinate && payload.precisionSource
            ? {
                latitude: payload.latitude as number,
                longitude: payload.longitude as number,
                source: payload.precisionSource,
                meters: payload.precisionMeters ?? 0,
              }
            : null,
        ),
      },
      delivery: {
        withinRange: payload.withinRange,
        feeCents: payload.feeCents,
        distanceMeters: payload.distanceMeters,
        etaMinutes: payload.etaMinutes ?? null,
        estimated: payload.estimated,
      },
      /*
       * O CUPOM ATRAVESSA CONGELADO, sem uma consulta a mais.
       *
       * Este e o caminho degradado: a filial estourou o teto de consultas pagas
       * da hora e a resposta e a cotacao que ELA JA PAGOU. Reavaliar o cupom
       * aqui daria uma resposta diferente da original — o cliente veria o
       * desconto mudar sozinho no meio do checkout, num momento em que nada do
       * que ele fez mudou. E nao ha risco em reaproveitar: o valor que vale e
       * recalculado no envio, contra o banco e contra o subtotal de verdade.
       */
      coupon: payload.couponId
        ? {
            applied: true,
            code: payload.couponCode ?? null,
            discountCents: payload.discountCents ?? 0,
            // A regra nao viaja no token (ela nao decide nada do lado do
            // servidor) e por isso nao volta aqui. A tela mantem a que recebeu
            // na cotacao original — e se ela nao tiver nenhuma, mostra o valor
            // congelado sem recalcular, que e o certo neste caminho.
            rule: null,
          }
        : null,
      totals: {
        subtotalCents: payload.subtotalCents ?? 0,
        feeCents: payload.feeCents,
        discountCents: payload.discountCents ?? 0,
        totalCents: totalWithCoupon({
          subtotalCents: payload.subtotalCents ?? 0,
          deliveryFeeCents: payload.feeCents,
          discountCents: payload.discountCents ?? 0,
        }),
      },
      quoteToken: this.issueQuoteToken(refreshed),
    };
  }

  /**
   * Distancia de rua. Cai para linha reta e marca quando o roteador nao ajuda.
   *
   * A CONTA MUDOU DE ENDERECO, NAO DE VALOR. Ela vive em
   * `delivery/delivery-distance.service.ts` porque o balcao passou a usar a
   * mesma medicao: enquanto eram duas contas, o mesmo endereco custava dois
   * precos conforme quem digitou. Aqui fica so a chamada — e o `logger.debug`,
   * que e o unico pedaco que depende de quem esta medindo.
   */
  private measure(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
  ) {
    return measureRouteDistance(this.routing, origin, destination, (detail) =>
      this.logger.debug(`Roteador indisponivel (${detail})`),
    );
  }

  /** `<payload em base64url>.<HMAC-SHA256 em base64url>`. */
  issueQuoteToken(payload: QuoteTokenPayload): string {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    return `${body}.${this.sign(body)}`;
  }

  /**
   * Devolve o payload ou `null`. Nunca lanca e nunca explica o motivo.
   *
   * Quem chama trata todo `null` como "cote de novo". Distinguir "assinatura
   * invalida" de "expirado" so ajudaria quem esta tentando forjar.
   */
  verifyQuoteToken(
    token: unknown,
    store: Pick<ResolvedStore, 'tenantId' | 'branchId'>,
  ): QuoteTokenPayload | null {
    if (typeof token !== 'string' || token.length > 4_096) return null;

    const separator = token.lastIndexOf('.');
    if (separator <= 0) return null;

    const body = token.slice(0, separator);
    const signature = token.slice(separator + 1);
    if (!signature) return null;

    if (!this.signatureMatches(body, signature)) return null;

    let payload: QuoteTokenPayload;
    try {
      payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as QuoteTokenPayload;
    } catch {
      return null;
    }

    // Token de OUTRA loja: a assinatura confere (o segredo e da plataforma), o
    // destinatario nao. Sem esta checagem, uma cotacao barata da loja da
    // esquina pagaria a entrega da loja do outro bairro.
    if (
      payload?.tenantId !== store.tenantId ||
      payload?.branchId !== store.branchId
    ) {
      return null;
    }

    if (!Number.isFinite(payload.exp) || payload.exp <= Date.now()) return null;

    return payload;
  }

  /**
   * SESSAO DE CARRINHO — o vinculo que faz a cotacao custar alguma coisa.
   *
   * O ATAQUE QUE ISTO ENCARECE (medido no plano, §2.2-d). `POST /quote` nao
   * grava nada, entao escapa de TODOS os tetos de pedido — e cada chamada
   * aceita gasta um geocode E uma rota PAGOS da Mapbox. Com IP rotacionado, o
   * teto por IP some, e a filial queima os 240/h em minutos. Duas perdas ao
   * mesmo tempo: a fatura, e a loja virando so-retirada pelo resto da hora sem
   * ninguem ter decidido isso.
   *
   * A sessao e emitida no payload da loja — a PRIMEIRA chamada que qualquer
   * cliente faz — e nao numa rota nova: a superficie anonima tem seis rotas
   * declaradas nominalmente no contrato de CI, e uma setima exige justificativa
   * propria. Reaproveitar a porta que ja existe custa zero superficie.
   *
   * O QUE ELA E E O QUE ELA NAO E. Ela nao e identidade nem prova de humanidade
   * — quem quiser continua conseguindo uma. O que ela da e um IDENTIFICADOR
   * ESTAVEL que sobrevive a troca de IP, e e sobre ele que a cota passa a poder
   * ser contada. Sem isso a unica chave era o IP, que e gratis de trocar.
   *
   * O TTL acompanha o do ticket (6h): a sessao precisa durar o tempo de uma
   * escolha de comida com a aba aberta, e nada alem disso.
   */
  issueCartSession(store: Pick<ResolvedStore, 'tenantId' | 'branchId'>) {
    const body = Buffer.from(
      JSON.stringify({
        tenantId: store.tenantId,
        branchId: store.branchId,
        exp: Date.now() + 6 * 3_600_000,
      }),
      'utf8',
    ).toString('base64url');
    return `${body}.${this.sign(body)}`;
  }

  /**
   * `true` se a sessao e desta loja e ainda vale. Nunca explica o motivo, pelo
   * mesmo raciocinio de `verifyQuoteToken`: distinguir "assinatura invalida" de
   * "expirada" so ajuda quem esta tentando forjar.
   */
  verifyCartSession(
    session: unknown,
    store: Pick<ResolvedStore, 'tenantId' | 'branchId'>,
  ): boolean {
    if (typeof session !== 'string' || session.length > 4_096) return false;
    const separator = session.lastIndexOf('.');
    if (separator <= 0) return false;

    const body = session.slice(0, separator);
    if (!this.signatureMatches(body, session.slice(separator + 1)))
      return false;

    try {
      const payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as { tenantId?: string; branchId?: string; exp?: number };
      return (
        payload.tenantId === store.tenantId &&
        payload.branchId === store.branchId &&
        Number.isFinite(payload.exp) &&
        (payload.exp as number) > Date.now()
      );
    } catch {
      return false;
    }
  }

  private sign(body: string, secret = this.tokenKeyring.current) {
    return createHmac('sha256', secret).update(body).digest('base64url');
  }

  private signatureMatches(body: string, signature: string) {
    return this.tokenKeyring.verification.some((secret) =>
      safeEquals(signature, this.sign(body, secret)),
    );
  }

  /**
   * Mesmo segredo que sala o hash de IP do `PublicOrderService`. O fallback de
   * desenvolvimento existe para o `pnpm dev` subir sem `.env` completo; em
   * producao a variavel e obrigatoria pela configuracao de ambiente.
   */
  private get tokenKeyring() {
    return publicStoreTokenKeyring(this.config);
  }
}

/**
 * O bloco de cupom da resposta — e a UNICA frase que o cliente recebe.
 *
 * TRES ESTADOS, e a diferenca entre o segundo e o terceiro e o que impede o
 * oraculo:
 *
 *   - nada digitado e nenhuma promocao automatica: `null`. A tela nao mostra
 *     linha de desconto nenhuma;
 *   - aplicado: `applied: true` com o valor e a regra;
 *   - RECUSADO, por qualquer motivo: `applied: false` com desconto zero. Codigo
 *     que nao existe, codigo vencido, cupom esgotado, cupom de entrega usado na
 *     retirada e sacola abaixo do piso produzem BYTE A BYTE a mesma resposta.
 *
 * O custo dessa uniformidade e real e foi escolhido: o cliente que esta a R$ 12
 * do piso do cupom nao e avisado disso, e vai achar que o codigo esta quebrado.
 * A alternativa e pior — "faltam R$ 12" confirma que o codigo EXISTE, e a
 * confirmacao e tudo de que um robo com um dicionario precisa para levantar o
 * catalogo de promocoes da loja antes do fim de semana.
 */
function quotedCoupon(
  requested: string | null | undefined,
  applied: AppliedCoupon | null,
  reason?: CouponCustomerReason | null,
  minSubtotalCents?: number | null,
): QuotedCoupon | null {
  if (applied) {
    return {
      applied: true,
      code: applied.code,
      discountCents: applied.discountCents,
      rule: applied.rule,
    };
  }
  // Sem codigo digitado nao houve pergunta, entao nao ha o que responder. Uma
  // recusa aqui faria a tela acusar um cupom invalido para quem nunca digitou
  // um.
  if (!requested || !requested.trim()) return null;
  // A excecao ao "byte a byte a mesma resposta" acima e so esta, e so para a
  // conta logada diante de um cupom publico (ver `QuotedCoupon.reason`).
  return {
    applied: false,
    code: null,
    discountCents: 0,
    rule: null,
    ...(reason ? { reason } : {}),
    ...(reason === 'MIN_SUBTOTAL' && typeof minSubtotalCents === 'number'
      ? { minSubtotalCents }
      : {}),
  };
}

/** Comparacao em tempo constante, mesmo padrao do token de acompanhamento. */
function safeEquals(candidate: string, expected: string) {
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
