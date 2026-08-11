import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource } from '@prisma/client';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { feeForDistance, normalizeConfig } from '../delivery/delivery-zones';
import { RoutingProvider } from '../delivery/routing-provider';
import {
  haversineMeters,
  isPreciseEnough,
  type PrecisionCandidate,
} from './address-precision';
import type { BrazilianAddress } from './brazilian-address';
import type { ResolvedStore } from './public-store-resolver.service';

/** Cotacao vale 30 min: o suficiente para escolher a comida, nao para o CEP mudar de faixa. */
const QUOTE_TTL_MS = 30 * 60_000;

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
  quoteToken: string;
};

export type QuoteRequest = {
  address: BrazilianAddress | null;
  number: string;
  complement: string | null;
  reference: string | null;
  coordinate: PrecisionCandidate | null;
  /** Ver `quoteInputsFingerprint`. Viaja assinado dentro do token. */
  inputsFingerprint: string;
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
    let estimated = false;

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
      // Sem coordenada nenhuma (geocoder fora do ar, CEP que ele nao conhece, e
      // o cliente nao arrastou o pino) nao existe entrega possivel: o
      // entregador receberia um endereco sem destino. A tela usa este
      // `withinRange: false` para pedir o pino, que e o caminho de volta.
      withinRange = false;
      estimated = true;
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

    const payload: QuoteTokenPayload = {
      tenantId: store.tenantId,
      branchId: store.branchId,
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
  ): PublicDeliveryQuote | null {
    const payload = this.verifyQuoteToken(token, store);
    if (!payload?.inputsFingerprint) return null;
    if (!safeEquals(payload.inputsFingerprint, inputsFingerprint)) return null;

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
      quoteToken: this.issueQuoteToken(refreshed),
    };
  }

  /**
   * Distancia de rua. Cai para linha reta e marca quando o roteador nao ajuda.
   *
   * `RoutingProvider.route()` nunca rejeita: ele proprio degrada para
   * `source: 'straight'`. Se olhassemos so a excecao, um roteador fora do ar
   * passaria despercebido e a taxa estimada seria apresentada como taxa real.
   * Por isso a checagem e do `source`, e o `catch` existe so para o caso de o
   * provedor mudar esse contrato.
   */
  private async measure(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
  ) {
    const route = await this.routing
      .route(origin, destination)
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        this.logger.debug(`Roteador indisponivel (${detail})`);
        return null;
      });

    if (route && route.source !== 'straight' && route.distanceMeters > 0) {
      return {
        distanceMeters: route.distanceMeters,
        etaMinutes: Math.max(1, Math.round(route.durationSec / 60)),
        estimated: false,
      };
    }

    return {
      distanceMeters: haversineMeters(
        { latitude: origin.lat, longitude: origin.lng },
        { latitude: destination.lat, longitude: destination.lng },
      ),
      // Sem rota nao ha duracao honesta para prometer. Preferimos nao dizer
      // nada a dizer um numero que a cozinha vai usar como promessa.
      etaMinutes: null,
      estimated: true,
    };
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

    if (!safeEquals(signature, this.sign(body))) return null;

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
    if (!safeEquals(session.slice(separator + 1), this.sign(body)))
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

  private sign(body: string) {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }

  /**
   * Mesmo segredo que sala o hash de IP do `PublicOrderService`. O fallback de
   * desenvolvimento existe para o `pnpm dev` subir sem `.env` completo; em
   * producao a variavel e obrigatoria pela configuracao de ambiente.
   */
  private get secret() {
    return this.config.get<string>('PUBLIC_STORE_TOKEN_SECRET') ?? 'dev-only';
  }
}

/** Comparacao em tempo constante, mesmo padrao do token de acompanhamento. */
function safeEquals(candidate: string, expected: string) {
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
