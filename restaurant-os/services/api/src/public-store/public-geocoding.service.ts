import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource } from '@prisma/client';
import {
  IMPRECISE_ABOVE_METERS,
  pickCoordinate,
  type Coordinate,
  type PrecisionCandidate,
} from './address-precision';
import {
  lookupPostalCodeDetailed,
  normalizePostalCode,
  type BrazilianAddress,
  type PostalCodeLookup,
} from './brazilian-address';
import {
  mapboxAddressPrecision,
  mapboxHouseNumber,
  validAddressCoordinate,
  type MapboxAddressProperties,
} from '../delivery/mapbox-address-precision';
export { estimateMeters } from '../delivery/mapbox-address-precision';

export type GeocodeRequest = {
  postalCode: string;
  number: string;
  /** Coordenada que o CLIENTE confirmou arrastando o pino. */
  pin?: Coordinate | null;
  /** Leitura do GPS do aparelho, com o raio de erro que o proprio GPS declara. */
  gps?: (Coordinate & { accuracyMeters: number }) | null;
};

export type ResolvedLocation = {
  /** Estrutura do endereco (vem do CEP, nao do geocoder). */
  address: BrazilianAddress | null;
  /** A coordenada que venceu a hierarquia de precisao. */
  coordinate: PrecisionCandidate | null;
  /**
   * O que as bases de CEP disseram. `not_found` e o cliente que precisa
   * corrigir o CEP; `unavailable` e nenhuma base respondeu (tentar de novo).
   */
  postalCodeStatus: PostalCodeLookup['status'];
};

const CENTROID_METERS = 800;

/** O cliente esta digitando no celular numa rede movel. Nao ha segunda chance. */
const GEOCODER_TIMEOUT_MS = 4_000;

type MapboxContextEntry = { name?: string; region_code?: string };

type MapboxForwardProperties = MapboxAddressProperties & {
  coordinates?: {
    latitude?: number;
    longitude?: number;
    accuracy?: string;
  };
  context?: {
    address?: { street_name?: string };
    street?: MapboxContextEntry;
    neighborhood?: MapboxContextEntry;
    locality?: MapboxContextEntry;
    postcode?: MapboxContextEntry;
    place?: MapboxContextEntry;
    region?: MapboxContextEntry;
  };
};

type MapboxForwardResponse = {
  features?: Array<{ properties?: MapboxForwardProperties }>;
};

const FORWARD_URL = 'https://api.mapbox.com/search/geocode/v6/forward';

/**
 * Onde o endereco vira um ponto no mapa.
 *
 * A divisao de trabalho e deliberada e esta explicada em `brazilian-address.ts`:
 * o CEP da a ESTRUTURA (logradouro, bairro, cidade, UF — o que o entregador le)
 * e o geocoder da so a COORDENADA (o que o aplicativo de rota consome). Nenhum
 * dos dois manda no outro, e a coordenada final nem sempre e a do geocoder:
 * `pickCoordinate` deixa o pino do cliente e o GPS do aparelho competirem com
 * ela por hierarquia de confianca.
 */
@Injectable()
export class PublicGeocodingService {
  private readonly logger = new Logger(PublicGeocodingService.name);

  private tokenWarned = false;

  constructor(private readonly config: ConfigService) {}

  /**
   * NUNCA o `MAPBOX_PUBLIC_TOKEN`.
   *
   * O token publico correto e restrito por URL de origem, e uma chamada
   * server-side com ele toma 403 — que este arquivo engoliria em silencio,
   * degradando toda cotacao para centro de CEP sem nenhum sintoma visivel
   * alem de taxas erradas. Ver o comentario de `publicMapboxToken` no
   * `RoutingProvider`, que documenta o mesmo acidente do outro lado.
   */
  private get token(): string {
    const token = this.config.get<string>('MAPBOX_TOKEN') ?? '';
    if (!token && !this.tokenWarned) {
      // Sem token a loja inteira cota sem geocoder, e isso nao aparecia em
      // lugar nenhum: toda cotacao sem pino nem GPS vira 503. Uma vez por
      // processo, para nao inundar o log.
      this.tokenWarned = true;
      this.logger.warn(
        'MAPBOX_TOKEN ausente: a cotacao da loja publica esta sem geocoder',
      );
    }
    return token;
  }

  /**
   * Junta CEP, geocoder, GPS e pino e devolve o vencedor.
   *
   * Nao lanca. Um geocoder fora do ar nao pode virar um pedido perdido: o
   * cliente ja escolheu a comida, ja digitou o endereco, e a loja prefere um
   * pedido com coordenada grosseira (que o operador confere por telefone) a
   * nenhum pedido.
   */
  async resolve(input: GeocodeRequest): Promise<ResolvedLocation> {
    const lookup = await lookupPostalCodeDetailed(input.postalCode);
    let address = lookup.address;
    const postalCodeStatus = lookup.status;

    const candidates: PrecisionCandidate[] = [];

    const confirmedPin = input.pin
      ? pickCoordinate([
          {
            ...input.pin,
            source: GeocodePrecisionSource.PIN_CONFIRMED,
            // Legacy ranking only: manual confirmation is not a sensor measurement.
            meters: 10,
          },
        ])
      : null;
    if (confirmedPin)
      return { address, coordinate: confirmedPin, postalCodeStatus };
    if (address) {
      const geocoded = await this.forward(address, input.number);
      if (geocoded) candidates.push(geocoded);
    } else if (postalCodeStatus === 'unavailable') {
      /*
       * NENHUMA BASE DE CEP RESPONDEU (28/09/2026). Antes a cotacao parava
       * aqui: sem estrutura o geocoder nem era chamado, e a loja respondia 503
       * para todo endereco valido enquanto o ViaCEP estivesse fora. A Mapbox
       * tambem conhece o CEP: a pergunta so pelo CEP (e o numero) devolve o
       * ponto do CEP e, no contexto, cidade, UF e bairro. O ponto volta
       * rotulado como centro de CEP — serve para a taxa, e a tela pede o pino.
       */
      const byPostcode = await this.byPostcode(input.postalCode, input.number);
      if (byPostcode) {
        candidates.push(byPostcode.candidate);
        address = byPostcode.address;
      }
    }

    if (input.gps) {
      // O GPS entra na disputa SO quando ele proprio afirma localizar uma casa.
      // Sem este filtro, uma leitura de 3 km (triangulacao de antena, que o
      // navegador entrega com a mesma cara de uma leitura de satelite) venceria
      // um geocode de telhado, porque a hierarquia poe GPS acima de GEOCODE.
      // A hierarquia pressupoe um sensor funcionando; aqui e onde isso e
      // verificado.
      const accuracy = Math.max(1, Math.round(input.gps.accuracyMeters));
      if (accuracy <= IMPRECISE_ABOVE_METERS) {
        candidates.push({
          latitude: input.gps.latitude,
          longitude: input.gps.longitude,
          source: GeocodePrecisionSource.GPS,
          meters: accuracy,
        });
      }
    }

    return {
      address,
      coordinate: pickCoordinate(candidates),
      postalCodeStatus,
    };
  }

  /**
   * A pergunta so pelo CEP, para quando nenhuma base de CEP respondeu. So
   * aceita o ponto que a propria Mapbox diz estar NESTE CEP.
   */
  private async byPostcode(
    rawPostalCode: string,
    number: string,
  ): Promise<{
    address: BrazilianAddress | null;
    candidate: PrecisionCandidate;
  } | null> {
    const postalCode = normalizePostalCode(rawPostalCode);
    const token = this.token;
    if (!postalCode || !token) return null;
    const houseNumber = mapboxHouseNumber(number);
    const url = new URL(FORWARD_URL);
    url.searchParams.set('postcode', postalCode);
    if (houseNumber) url.searchParams.set('address_number', houseNumber);
    url.searchParams.set('autocomplete', 'false');
    url.searchParams.set('language', 'pt');
    url.searchParams.set('country', 'br');
    url.searchParams.set('types', 'address,street,postcode');
    url.searchParams.set('limit', '1');
    url.searchParams.set('access_token', token);

    const feature = await this.fetchFeature(url, 'postcode-only');
    if (!feature) return null;
    const context = feature.properties.context ?? {};
    const answered = normalizePostalCode(context.postcode?.name ?? '');
    if (answered !== null && answered !== postalCode) {
      this.logger.warn('Geocoder devolveu outro CEP (types=postcode-only)');
      return null;
    }
    const city = (context.place?.name ?? '').trim();
    const state = (context.region?.region_code ?? '').trim().toUpperCase();
    const address: BrazilianAddress | null =
      city && state
        ? {
            postalCode,
            street: (
              context.street?.name ??
              context.address?.street_name ??
              ''
            ).trim(),
            district: (
              context.neighborhood?.name ??
              context.locality?.name ??
              ''
            ).trim(),
            city,
            state,
          }
        : null;
    return {
      address,
      candidate: {
        latitude: feature.latitude,
        longitude: feature.longitude,
        // A rua nao veio de base de CEP nenhuma: no maximo o centro do CEP.
        source: GeocodePrecisionSource.CEP_CENTROID,
        meters: Math.max(
          CENTROID_METERS,
          mapboxAddressPrecision(feature.properties, 'structured', false),
        ),
      },
    };
  }

  /**
   * Mapbox Geocoding v6, entrada ESTRUTURADA.
   *
   * Entrada estruturada e nao busca livre porque o endereco ja esta separado em
   * campos pelo CEP. Jogar tudo num `q` faria a Mapbox re-adivinhar cidade e UF
   * que o ViaCEP ja afirmou — e errar isso poe a entrega em outro municipio de
   * mesmo nome de rua, que no Brasil e a regra e nao a excecao.
   */
  private async forward(
    address: BrazilianAddress,
    number: string,
  ): Promise<PrecisionCandidate | null> {
    /*
     * DUAS PERGUNTAS, E A SEGUNDA E A QUE MANTEM A LOJA DE PE (19/09/2026).
     *
     * A PRIMEIRA e `types=address`: so casa, com numero. E o que se quer.
     *
     * O QUE ELA CUSTAVA. Quando a Mapbox nao tem aquela casa — e no Brasil ela
     * frequentemente nao tem, principalmente em rua nova e em bairro que
     * cresceu depois do ultimo levantamento —, `types=address` nao devolve uma
     * resposta pior: nao devolve resposta NENHUMA, `features: []`. Dali para
     * baixo nao sobrava nada: sem coordenada, `pickCoordinate` devolve nulo e
     * `DeliveryQuoteService` responde 503 `DELIVERY_LOCATION_UNAVAILABLE`. A
     * tela dizia "tente calcular novamente" e o cliente tentava, oito vezes,
     * contra um resultado que nunca ia mudar. A loja inteira virava parede por
     * endereco — medido em producao em 19/09/2026, com a conta da Mapbox
     * saudavel e o token valido: 70 consultas no periodo, teto de 100 mil.
     *
     * A SEGUNDA pergunta remove `types=address` e aceita `street` e `postcode`.
     * Ela nao inventa precisao: o ponto volta rotulado pelo que ele e, e
     * `estimateMeters` ja rebaixa qualquer coisa acima de 800 m para
     * `CEP_CENTROID`. Um quarteirao serve para CALCULAR A TAXA e nao serve para
     * achar a porta — e e exatamente isso que `isPreciseEnough` marca e que a
     * tela transforma em "confirme o ponto da entrega" com o mapa e o pino.
     * O caminho degradado que o docblock desta classe promete desde sempre
     * ("centro de CEP + pino") passa a EXISTIR.
     *
     * `place` e `region` ficam de FORA de proposito. Eles respondem "Sorocaba"
     * e "Sao Paulo" — o centro da cidade a quilometros da casa — e virariam uma
     * taxa cobrada de um ponto onde ninguem mora. Entre nao saber e afirmar um
     * numero errado sobre dinheiro, esta base escolhe nao saber.
     *
     * O CUSTO, medido: uma chamada a mais SO quando a primeira volta vazia.
     *
     * SEM NUMERO ("S/N", 28/09/2026) nao ha casa para achar: a pergunta
     * precisa e pulada (seria uma chamada paga que so volta vazia) e a larga
     * sai sem `address_number`. Ver `mapboxHouseNumber`.
     */
    const houseNumber = mapboxHouseNumber(number);
    if (houseNumber) {
      const preciso = await this.askMapbox(address, houseNumber, 'address');
      if (preciso) return preciso;
    }
    return this.askMapbox(address, houseNumber, 'address,street,postcode');
  }

  /** Uma pergunta a Mapbox, com o recorte de `types` que o chamador decidiu. */
  private async askMapbox(
    address: BrazilianAddress,
    houseNumber: string | null,
    types: string,
  ): Promise<PrecisionCandidate | null> {
    const token = this.token;
    if (!token) return null;

    const url = new URL(FORWARD_URL);
    if (address.street) url.searchParams.set('street', address.street);
    if (houseNumber) url.searchParams.set('address_number', houseNumber);
    url.searchParams.set('autocomplete', 'false');
    url.searchParams.set('language', 'pt');
    url.searchParams.set('place', address.city);
    url.searchParams.set('region', address.state);
    url.searchParams.set('postcode', address.postalCode);
    url.searchParams.set('country', 'br');
    url.searchParams.set('types', types);
    url.searchParams.set('limit', '1');
    url.searchParams.set('access_token', token);

    const found = await this.fetchFeature(url, types);
    if (!found) return null;
    const meters = mapboxAddressPrecision(
      found.properties,
      'structured',
      houseNumber !== null,
    );

    return {
      latitude: found.latitude,
      longitude: found.longitude,
      // Acima do limiar a coordenada nao aponta uma casa, e chamar isso de
      // GEOCODE mentiria para `pickCoordinate`: a hierarquia poe GEOCODE
      // acima de CEP_CENTROID e um "street" de 150 m ganharia de um GPS bom.
      source:
        meters >= CENTROID_METERS
          ? GeocodePrecisionSource.CEP_CENTROID
          : GeocodePrecisionSource.GEOCODE,
      meters,
    };
  }

  /** Uma chamada a Mapbox: a primeira feicao com coordenada valida, ou nulo. */
  private async fetchFeature(
    url: URL,
    types: string,
  ): Promise<{
    latitude: number;
    longitude: number;
    properties: MapboxForwardProperties;
  } | null> {
    const controller = new AbortController();
    // Sem retry DA MESMA pergunta: repetir identico dobra a espera do cliente
    // para recuperar o caso em que o provedor ja esta com problema. A segunda
    // pergunta de `forward` e outra coisa — ela muda o recorte, e por isso vale
    // a pena.
    const timer = setTimeout(() => controller.abort(), GEOCODER_TIMEOUT_MS);

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        /*
         * WARN, E NAO DEBUG — e este nivel e metade do conserto de hoje.
         *
         * Em 19/09/2026 a loja parou de localizar endereco e ninguem conseguiu
         * ler POR QUE: a unica linha que sabia a resposta saia em `debug`, que
         * producao nao emite. O diagnostico virou adivinhacao. Uma recusa do
         * geocoder e um fato operacional — ela derruba venda — e tem de
         * aparecer no log da loja.
         *
         * O ENDERECO DO CLIENTE NAO ENTRA AQUI. Nem rua, nem numero, nem CEP:
         * o log diz o que o provedor respondeu e com que recorte, e nada sobre
         * quem perguntou. O motivo e o mesmo que tirou o Nominatim publico
         * desta cadeia em 29/08.
         */
        this.logger.warn(
          `Geocoder recusou (HTTP ${response.status}, types=${types})`,
        );
        return null;
      }

      const body = (await response.json()) as MapboxForwardResponse;
      const properties = body.features?.[0]?.properties;
      const latitude = properties?.coordinates?.latitude;
      const longitude = properties?.coordinates?.longitude;
      if (
        !properties ||
        typeof latitude !== 'number' ||
        typeof longitude !== 'number' ||
        !validAddressCoordinate(latitude, longitude)
      ) {
        // Resposta VAZIA e diferente de resposta com erro, e a diferenca
        // importa para quem vai ler o log amanha: esta e a que o recorte
        // `types=address` produzia o dia inteiro sem ninguem ver.
        this.logger.warn(`Geocoder sem resultado (types=${types})`);
        return null;
      }
      return { latitude, longitude, properties };
    } catch (error) {
      // Timeout, DNS, rede, JSON quebrado: tudo cai aqui e vira "sem
      // coordenada do geocoder". Quem decide o que fazer com isso e o
      // chamador, que ainda tem o pino e o GPS na mao.
      const detail = error instanceof Error ? error.message : String(error);
      // WARN pelo mesmo motivo do bloco acima: timeout de geocoder derruba
      // venda, e em `debug` ninguem descobre isso a tempo.
      this.logger.warn(`Geocoder indisponivel (${detail}, types=${types})`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
