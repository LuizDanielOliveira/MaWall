import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource } from '@prisma/client';
import {
  IMPRECISE_ABOVE_METERS,
  pickCoordinate,
  type Coordinate,
  type PrecisionCandidate,
} from './address-precision';
import { lookupPostalCode, type BrazilianAddress } from './brazilian-address';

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
};

/**
 * MAPEAMENTO NOSSO, APROXIMADO, E NAO OFICIAL.
 *
 * O vocabulario (`rooftop`, `parcel`, `point`, `interpolated`, `street`) e da
 * Mapbox e descreve COMO o ponto foi obtido — nunca um raio de erro. Os metros
 * abaixo sao a nossa leitura do que cada palavra significa na pratica para
 * achar uma porta no Brasil, e existem porque o resto do sistema raciocina em
 * metros (`IMPRECISE_ABOVE_METERS`, `pickCoordinate`) e nao em adjetivos.
 *
 * Consequencia: quando a Mapbox mudar o vocabulario — e ela ja mudou entre a v5
 * e a v6 — este mapa fica desatualizado em SILENCIO, caindo no `default`. O
 * default e conservador de proposito: valor desconhecido vira centro de CEP, que
 * marca o pedido como impreciso em vez de fingir precisao que nao existe.
 */
const ACCURACY_METERS: Record<string, number> = {
  // A Mapbox achou o telhado ou o lote. E a porta.
  rooftop: 15,
  parcel: 15,
  // Ponto conhecido do endereco, sem garantia de ser a entrada.
  point: 30,
  // O numero foi INTERPOLADO ao longo da quadra: "se o 100 e aqui e o 200 e ali,
  // o 150 e no meio". Acerta a quadra, erra a casa com frequencia.
  interpolated: 90,
  intersection: 150,
  street: 150,
  block: 800,
  approximate: 800,
};

/** Acima disto a coordenada nao localiza uma casa: e o centro do CEP. */
const CENTROID_METERS = 800;

/**
 * A Mapbox tambem devolve `match_code.confidence`, que responde outra pergunta:
 * "o que voce me deu bate com o que eu achei?". Um `rooftop` com confianca
 * `low` costuma ser o telhado de OUTRO endereco parecido — entao a confianca
 * funciona como PISO de erro, nunca como teto.
 */
const CONFIDENCE_FLOOR_METERS: Record<string, number> = {
  exact: 0,
  high: 0,
  medium: 150,
  low: CENTROID_METERS,
};

/** O cliente esta digitando no celular numa rede movel. Nao ha segunda chance. */
const GEOCODER_TIMEOUT_MS = 4_000;

type MapboxForwardResponse = {
  features?: Array<{
    properties?: {
      coordinates?: {
        latitude?: number;
        longitude?: number;
        accuracy?: string;
      };
      match_code?: { confidence?: string };
    };
  }>;
};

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
    return this.config.get<string>('MAPBOX_TOKEN') ?? '';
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
    const address = await lookupPostalCode(input.postalCode);

    const candidates: PrecisionCandidate[] = [];

    if (address) {
      const geocoded = await this.forward(address, input.number);
      if (geocoded) candidates.push(geocoded);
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

    if (input.pin) {
      // Um humano olhou o mapa e disse "a porta e aqui". Os 10 m sao o erro de
      // arrastar com o dedo numa tela — o unico erro que sobra depois disso.
      candidates.push({
        latitude: input.pin.latitude,
        longitude: input.pin.longitude,
        source: GeocodePrecisionSource.PIN_CONFIRMED,
        meters: 10,
      });
    }

    return { address, coordinate: pickCoordinate(candidates) };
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
     */
    const preciso = await this.askMapbox(address, number, 'address');
    if (preciso) return preciso;
    return this.askMapbox(address, number, 'address,street,postcode');
  }

  /** Uma pergunta a Mapbox, com o recorte de `types` que o chamador decidiu. */
  private async askMapbox(
    address: BrazilianAddress,
    number: string,
    types: string,
  ): Promise<PrecisionCandidate | null> {
    const token = this.token;
    if (!token) return null;

    const url = new URL('https://api.mapbox.com/search/geocode/v6/forward');
    url.searchParams.set(
      'address_line1',
      [address.street, number].filter(Boolean).join(', '),
    );
    url.searchParams.set('place', address.city);
    url.searchParams.set('region', address.state);
    url.searchParams.set('postcode', address.postalCode);
    url.searchParams.set('country', 'br');
    url.searchParams.set('types', types);
    url.searchParams.set('limit', '1');
    url.searchParams.set('access_token', token);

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
      const feature = body.features?.[0]?.properties;
      const latitude = feature?.coordinates?.latitude;
      const longitude = feature?.coordinates?.longitude;
      if (typeof latitude !== 'number' || typeof longitude !== 'number') {
        // Resposta VAZIA e diferente de resposta com erro, e a diferenca
        // importa para quem vai ler o log amanha: esta e a que o recorte
        // `types=address` produzia o dia inteiro sem ninguem ver.
        this.logger.warn(`Geocoder sem resultado (types=${types})`);
        return null;
      }

      const meters = estimateMeters(
        feature?.coordinates?.accuracy,
        feature?.match_code?.confidence,
      );

      return {
        latitude,
        longitude,
        // Acima do limiar a coordenada nao aponta uma casa, e chamar isso de
        // GEOCODE mentiria para `pickCoordinate`: a hierarquia poe GEOCODE
        // acima de CEP_CENTROID e um "street" de 150 m ganharia de um GPS bom.
        source:
          meters >= CENTROID_METERS
            ? GeocodePrecisionSource.CEP_CENTROID
            : GeocodePrecisionSource.GEOCODE,
        meters,
      };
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

/**
 * Traduz o vocabulario da Mapbox em metros. Exportada para o teste conseguir
 * fixar o mapeamento — e para quem for atualiza-lo ver, num lugar so, tudo que
 * depende dele.
 */
export function estimateMeters(
  accuracy: string | undefined,
  confidence: string | undefined,
): number {
  const fromAccuracy =
    ACCURACY_METERS[String(accuracy).toLowerCase()] ?? CENTROID_METERS;
  const floor = CONFIDENCE_FLOOR_METERS[String(confidence).toLowerCase()] ?? 0;
  return Math.max(fromAccuracy, floor);
}
