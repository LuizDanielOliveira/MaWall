import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import {
  feeForDistance,
  normalizeConfig,
} from '../delivery/delivery-zones';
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
};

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
