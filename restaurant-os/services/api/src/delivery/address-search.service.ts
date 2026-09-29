import { Injectable, Logger } from '@nestjs/common';

import {
  EMPTY_SERVICE_AREA,
  boundingBox,
  serviceAreaCacheKey,
  siftAddresses,
  type ServiceArea,
} from './service-area';
import {
  lookupPostalCode,
  normalizePostalCode,
  type BrazilianAddress,
} from '../public-store/brazilian-address';
import {
  mapboxAddressPrecision,
  mapboxHouseNumber,
  validAddressCoordinate,
} from './mapbox-address-precision';

/**
 * BUSCA DE ENDEREÇO DO BALCÃO — o operador está com o cliente na linha.
 *
 * POR QUE ESTE ARQUIVO EXISTE. O `GeocodingProvider` faz uma pergunta fechada
 * ("qual é a coordenada deste texto?") e devolve UMA resposta, sempre. A Mapbox
 * sempre acha alguma coisa: `zzzzqqqxxx nao existe 999` volta como uma cidade a
 * 75 km, e `Rua das Flores 100` — sem cidade, que é como um brasileiro fala o
 * endereço da própria rua — volta como uma rua de mesmo nome a 1.263 km. O
 * resultado chegava na tela como "fora do raio de entrega" e o pedido morria ali.
 *
 * A correção não é um provedor melhor: é fazer uma pergunta melhor.
 *
 * 1. VIÉS DE PROXIMIDADE. Toda busca leva `proximity` = a coordenada da loja.
 *    A Mapbox reordena por perto, e "Rua das Flores 100" volta como a rua desse
 *    nome no bairro do cliente — não a homônima em outro estado. Sozinho, isto
 *    resolve o caso que quebrava a operação.
 * 2. CANDIDATOS, NÃO UM PALPITE. Devolvemos até 5 e deixamos o humano escolher.
 *    Endereço brasileiro é ambíguo por natureza (rua com o mesmo nome em três
 *    bairros); escolher sozinho é onde a máquina erra e o operador não percebe.
 * 3. CEP QUANDO É CEP. Oito dígitos não são busca livre: o ViaCEP dá logradouro,
 *    bairro, cidade e UF de graça, e aí a Mapbox recebe entrada ESTRUTURADA em
 *    vez de um texto para re-adivinhar. Mesma divisão de trabalho que a loja
 *    pública já usa em `public-geocoding.service`.
 * 4. PRECISÃO DECLARADA. Cada candidato diz em quantos metros ele acredita
 *    (`estimateMeters`, o mesmo mapeamento da loja pública). Rua != porta, e a
 *    tela precisa poder dizer isso em vez de fingir.
 */

/** Candidato de endereço pronto para virar linha na lista da UI. */
export interface AddressCandidate {
  /** Estável dentro de uma busca — a UI usa como key e como seleção. */
  id: string;
  /** Linha curta: o que distingue este candidato dos outros. */
  label: string;
  /** Linha completa, a que vai para a comanda e para o entregador. */
  fullLabel: string;
  lat: number;
  lng: number;
  /** Raio de erro estimado, em metros. */
  precisionMeters: number;
  /** `address` = tem número; `street` = só a via; `place` = cidade/bairro. */
  kind: 'address' | 'street' | 'place';
  postalCode: string | null;
  city: string | null;
  state: string | null;
  district: string | null;
  /** Separate provider components; never inferred from an address label. */
  street?: string | null;
  houseNumber?: string | null;
  accuracy?: string | null;
  numberMatched?: boolean | null;
}

const SEARCH_TIMEOUT_MS = 4_000;
const CACHE_LIMIT = 2_000;
const CACHE_TTL_MS = 6 * 3_600_000;

type CacheEntry = { value: AddressCandidate[]; expiresAt: number };

type MapboxFeature = {
  id?: string;
  geometry?: { coordinates?: [number, number] };
  properties?: {
    mapbox_id?: string;
    name?: string;
    name_preferred?: string;
    place_formatted?: string;
    full_address?: string;
    feature_type?: string;
    coordinates?: { accuracy?: string };
    match_code?: {
      confidence?: string;
      street?: string;
      address_number?: string;
    };
    context?: {
      address?: { street_name?: string; address_number?: string };
      postcode?: { name?: string };
      place?: { name?: string };
      region?: { region_code?: string; name?: string };
      neighborhood?: { name?: string };
      locality?: { name?: string };
    };
  };
};

@Injectable()
export class AddressSearchService {
  private readonly logger = new Logger(AddressSearchService.name);
  private readonly cache = new Map<string, CacheEntry>();
  /** Buscas identicas ainda em voo, por chave de cache. Ver `search`. */
  private readonly inFlight = new Map<string, Promise<AddressCandidate[]>>();

  /** Token de SERVIDOR. O público é restrito por URL e tomaria 403 aqui. */
  private get token(): string {
    return process.env.MAPBOX_TOKEN ?? '';
  }

  /*
   * A PORTA QUE FICOU ABERTA NESTE ARQUIVO (fechada em 18/09/2026).
   *
   * O irmao `GeocodingProvider` passou a FECHAR em 29/08/2026: sem
   * `NOMINATIM_URL` apontando para uma instancia propria, a reserva desliga e
   * o endereco nao sai. Este arquivo ficou para tras com o padrao antigo
   * (`?? 'https://nominatim.openstreetmap.org'`) — e ele e o que roda a cada
   * TECLA que o operador digita no balcao.
   *
   * O que isso mandava para fora: o endereco residencial de um cliente
   * identificavel, para um servidor de terceiro, sem contrato, sem base legal
   * declarada e sem o cliente saber. `docs/lgpd-inventario-dados-pessoais.md`
   * nao lista esse destino porque ele nao devia existir.
   *
   * FECHAR E A ESCOLHA CERTA mesmo custando a reserva: o plano B so entra
   * quando o Mapbox ja falhou, entao o que se perde e uma segunda chance de
   * achar o endereco — e quem perde essa chance ve a tela dizer que nao
   * achou, o que e recuperavel. Um vazamento nao e.
   *
   * Lido a cada chamada (getter, nao campo): o servico e singleton do Nest, e
   * um valor capturado no boot impediria provar os dois lados sem reconstruir
   * o container — a mesma razao do irmao.
   */
  private get nominatimBase(): string | null {
    const configured = process.env.NOMINATIM_URL?.trim();
    return configured ? configured.replace(/\/+$/, '') : null;
  }

  /** Um aviso por processo. Busca por tecla nao pode virar carimbo por tecla. */
  private avisouSemNominatim = false;

  /**
   * Busca conforme o operador digita.
   *
   * `origin` é a coordenada da loja e é o parâmetro que mais muda o resultado.
   * Quando a filial ainda não tem coordenada cadastrada a busca continua
   * funcionando — só volta a ser tão ambígua quanto era antes, e a tela avisa.
   */
  async search(
    query: string,
    origin: { lat: number; lng: number } | null,
    area: ServiceArea = EMPTY_SERVICE_AREA,
    boxRadiusKm: number | null = null,
  ): Promise<AddressCandidate[]> {
    const q = query.trim();
    if (q.length < 3) return [];

    /*
     * A AREA ENTRA NA CHAVE DE CACHE, e isto nao e afinacao.
     *
     * Ate aqui a chave era origem+texto. A origem entra arredondada a tres
     * casas (~110 m), entao duas lojas proximas ja compartilhavam resposta — e
     * enquanto a resposta era a mesma lista nacional, ninguem via. No instante
     * em que ela passa a depender da CIDADE ATENDIDA, a mesma chave devolve a
     * lista peneirada da loja errada.
     *
     * E tem o caso do dono: ele muda a cidade atendida em Configuracoes e,
     * sem isto, continuaria vendo a lista velha por ate seis horas — o tempo
     * de vida desta entrada. Uma configuracao que nao surte efeito e pior do
     * que uma que nao existe.
     */
    const key = `${origin ? `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}` : 'no-origin'}:${serviceAreaCacheKey(area)}:${q.toLowerCase()}`;
    const cached = this.readCache(key);
    if (cached) return cached;

    /**
     * DEDUPE EM VOO — esta e a tela onde a repeticao SIMULTANEA acontece.
     *
     * Aqui e busca por tecla digitada: com debounce curto, a tecla seguinte
     * dispara antes de a anterior voltar. O cache so e escrito DEPOIS da
     * resposta, entao todas as chamadas iguais em voo o erram e a loja paga N
     * vezes pela MESMA pergunta. A segunda passa a esperar a primeira.
     */
    const running = this.inFlight.get(key);
    if (running) return running;
    const promise = this.resolveSearch(
      q,
      origin,
      key,
      area,
      boxRadiusKm,
    ).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, promise);
    return promise;
  }

  private async resolveSearch(
    q: string,
    origin: { lat: number; lng: number } | null,
    key: string,
    area: ServiceArea,
    boxRadiusKm: number | null,
  ): Promise<AddressCandidate[]> {
    /**
     * CEP DENTRO da frase, não só a frase inteira.
     *
     * O operador cola o endereço completo do cliente — "R. Caimaioré, 160 -
     * Vila Margarida, São Vicente - SP, 11330-703". Exigir que a busca INTEIRA
     * fosse um CEP jogava fora o dado mais confiável da linha. E ele é o mais
     * confiável por dois motivos: o ViaCEP é gratuito e não depende de token, e
     * ele corrige o nome — a rua ali chama "Caiamoré", não "Caimaioré", e
     * nenhuma busca por texto acha um nome digitado errado.
     */
    const postalCode = normalizePostalCode(q) ?? extractPostalCode(q);
    if (postalCode) {
      const byCep = await this.searchByPostalCode(
        postalCode,
        extractNumber(q),
        q,
      );
      /*
       * O CAMINHO DO CEP PASSAVA POR CIMA DE QUALQUER RECORTE, e ele vem
       * ANTES do texto livre. O ViaCEP responde qualquer CEP do Brasil, e
       * nenhuma caixa geografica entra nessa consulta — colar um CEP de outra
       * cidade devolvia o endereco de la, peneira nenhuma.
       *
       * E este e, ao mesmo tempo, o caminho mais FACIL de peneirar bem: o
       * ViaCEP devolve municipio e UF ESTRUTURADOS, que ja viajam dentro do
       * candidato. Comparar nome com nome aqui e mais confiavel do que
       * qualquer caixa desenhada no mapa.
       */
      const peneirado = this.peneirar(byCep, area);
      if (peneirado.length > 0) {
        this.writeCache(key, peneirado);
        return peneirado;
      }
      // CEP achado e descartado inteiro: nao cai para o texto livre com o
      // mesmo CEP, porque o texto livre acharia o mesmo endereco de fora.
      if (byCep.length > 0) {
        this.writeCache(key, []);
        return [];
      }
    }

    const candidates = await this.searchFreeText(q, origin, boxRadiusKm);
    const peneirado = this.peneirar(candidates, area);
    this.writeCache(key, peneirado);
    return peneirado;
  }

  /**
   * A ULTIMA PALAVRA SOBRE A CIDADE É NOSSA, e nao do provedor.
   *
   * A caixa que vai na URL e economia: ela faz a Mapbox gastar as cinco linhas
   * perto da loja em vez de em Manaus. Mas `proximity` so ORDENA, a `bbox` a
   * Mapbox pode relaxar quando nada casa dentro dela, e o ViaCEP nem recebe
   * recorte. Por isso a regra de verdade e aplicada aqui, sobre a cidade que o
   * provedor respondeu — o unico ponto por onde os tres caminhos passam.
   *
   * O INCERTO FICA. Candidato sem cidade declarada nao e recusado: ele volta
   * junto, e a tela o mostra marcado. Esconder o que nao se sabe tiraria da
   * lista um endereco que talvez fosse o certo, sem dizer por que — o mesmo
   * defeito de cabeca para baixo.
   */
  private peneirar(
    candidates: AddressCandidate[],
    area: ServiceArea,
  ): AddressCandidate[] {
    const r = siftAddresses(candidates, area);
    if (r.descartados > 0) {
      this.logger?.debug?.(
        `[area] ${r.descartados} candidato(s) fora da area atendida: ${r.cidadesDescartadas.join(', ')}`,
      );
    }
    return [...r.dentro, ...r.incertos];
  }

  /**
   * CEP puro: o ViaCEP resolve a estrutura e a Mapbox só põe no mapa. Um CEP de
   * logradouro devolve UM candidato, que é o certo — melhor que cinco chutes.
   */
  private async searchByPostalCode(
    postalCode: string,
    houseNumber: string,
    query: string,
  ): Promise<AddressCandidate[]> {
    const address = await lookupPostalCode(postalCode);
    if (!address) return [];
    houseNumber ||= numberAfterKnownStreet(query, address.street);

    /**
     * A coordenada, em cascata. O ViaCEP dá a ESTRUTURA e nunca a coordenada,
     * então ela vem de fora — e cada degrau é pior e mais barato que o
     * anterior:
     *   1. Mapbox estruturada (com o número da casa) — a porta;
     *   2. Nominatim estruturada, gratuita — costuma achar a via;
     *   3. Nominatim pelo bairro/cidade — não é a casa, e a precisão declarada
     *      diz isso para a tela pedir o pino.
     *
     * O degrau 3 existe porque sem ele, uma instalação sem token pago devolvia
     * lista VAZIA para um endereço que o ViaCEP conhece perfeitamente — que é
     * exatamente o "Nada encontrado" visto em produção.
     */
    const coordinate =
      (await this.forwardStructured(address, houseNumber)) ??
      (await this.nominatimStructured(address, houseNumber)) ??
      (await this.nominatimArea(address));
    if (!coordinate) return [];

    return [
      {
        id: `cep:${postalCode}:${houseNumber}`,
        label: address.street || address.city,
        fullLabel: composeLabel(address, houseNumber || null),
        lat: coordinate.lat,
        lng: coordinate.lng,
        // Sem número, o CEP localiza a via — não a porta. Dizer isso é o que
        // permite a tela pedir o número em vez de mandar o entregador adivinhar.
        precisionMeters: houseNumber
          ? coordinate.meters
          : Math.max(coordinate.meters, 150),
        kind:
          houseNumber && coordinate.meters < 120
            ? 'address'
            : address.street
              ? 'street'
              : 'place',
        street: address.street || null,
        houseNumber: houseNumber || null,
        accuracy: coordinate.accuracy ?? null,
        numberMatched: coordinate.numberMatched ?? null,
        postalCode: address.postalCode,
        city: address.city,
        state: address.state,
        district: address.district || null,
      },
    ];
  }

  /** Busca livre com viés de proximidade — o caminho normal do balcão. */
  private async searchFreeText(
    query: string,
    origin: { lat: number; lng: number } | null,
    boxRadiusKm: number | null,
  ): Promise<AddressCandidate[]> {
    const token = this.token;
    const box = origin && boxRadiusKm ? boundingBox(origin, boxRadiusKm) : null;
    // Sem token pago, cai no Nominatim em vez de devolver lista vazia. O
    // geocoder ANTIGO já degradava assim; a busca nova nasceu só-Mapbox e por
    // isso uma instalação sem token virou "Nada encontrado" para tudo.
    if (!token) return this.nominatimFreeText(query, origin, box);

    const url = new URL('https://api.mapbox.com/search/geocode/v6/forward');
    url.searchParams.set('q', query);
    url.searchParams.set('country', 'br');
    url.searchParams.set('language', 'pt');
    url.searchParams.set('limit', '5');
    url.searchParams.set('types', 'address,street,place,locality,neighborhood');
    // O parâmetro que resolve o bug: sem ele a Mapbox ordena por relevância
    // textual global e uma rua homônima em outro estado ganha da rua ao lado.
    if (origin)
      url.searchParams.set('proximity', `${origin.lng},${origin.lat}`);
    /*
     * `proximity` ORDENA; `bbox` RECORTA. O dono reclamou de ver endereço do
     * Brasil inteiro mesmo com a proximidade ligada, e a explicação é essa: a
     * Mapbox continua livre para gastar as cinco linhas longe daqui quando
     * nada perto casa com o texto. A caixa reduz esse desperdício — e quem
     * recusa de fato é a peneira por cidade, do nosso lado.
     */
    if (box)
      url.searchParams.set(
        'bbox',
        `${box.minLng},${box.minLat},${box.maxLng},${box.maxLat}`,
      );
    url.searchParams.set('access_token', token);

    const body = await this.fetchJson(url);
    const features = body?.features ?? [];

    return features
      .map((feature, index) => this.toCandidate(feature, index))
      .filter((candidate): candidate is AddressCandidate => candidate !== null);
  }

  /**
   * Entrada ESTRUTURADA (rua/cidade/UF/CEP separados). Existe pelo mesmo motivo
   * documentado em `public-geocoding.service`: jogar tudo num `q` faz a Mapbox
   * re-adivinhar cidade e UF que o ViaCEP já afirmou.
   */
  private async forwardStructured(
    address: BrazilianAddress,
    number: string,
  ): Promise<{
    lat: number;
    lng: number;
    meters: number;
    accuracy?: string | null;
    numberMatched?: boolean | null;
  } | null> {
    const token = this.token;
    if (!token) return null;

    const url = new URL('https://api.mapbox.com/search/geocode/v6/forward');
    // "S/N" nao casa casa nenhuma: sem numero, a pergunta e pela rua e pelo
    // CEP (ver `mapboxHouseNumber`).
    const houseNumber = mapboxHouseNumber(number);
    if (address.street) url.searchParams.set('street', address.street);
    if (houseNumber) url.searchParams.set('address_number', houseNumber);
    url.searchParams.set('autocomplete', 'false');
    url.searchParams.set('types', 'address,street,postcode');
    url.searchParams.set('place', address.city);
    url.searchParams.set('region', address.state);
    url.searchParams.set('postcode', address.postalCode);
    url.searchParams.set('country', 'br');
    url.searchParams.set('limit', '1');
    url.searchParams.set('access_token', token);

    const body = await this.fetchJson(url);
    const feature = body?.features?.[0];
    const coordinates = feature?.geometry?.coordinates;
    if (!coordinates || coordinates.length < 2) return null;

    const [lng, lat] = coordinates;
    if (!validAddressCoordinate(lat, lng)) return null;

    return {
      lat,
      lng,
      meters: mapboxAddressPrecision(
        feature?.properties,
        'structured',
        houseNumber !== null,
      ),
      accuracy: feature?.properties?.coordinates?.accuracy ?? null,
      numberMatched: numberMatch(
        feature?.properties?.match_code?.address_number,
      ),
    };
  }

  /**
   * Refina um endereço já escolhido acrescentando o número da casa.
   *
   * O candidato de rua conhece a via; o número é o que transforma "a rua é
   * essa" em "a porta é essa". Quando o refino falha (número que a base não
   * conhece, que é comum em rua nova), devolvemos null e o chamador fica com a
   * coordenada da via — pior, mas honesta, e o pino ainda pode ser arrastado.
   */
  async refineWithNumber(
    candidate: AddressCandidate,
    houseNumber: string,
  ): Promise<{
    lat: number;
    lng: number;
    meters: number;
    accuracy?: string | null;
    numberMatched?: boolean | null;
  } | null> {
    const number = houseNumber.trim();
    if (!number || !candidate.city || !candidate.state) return null;

    return this.forwardStructured(
      {
        postalCode: candidate.postalCode ?? '',
        street: candidate.street ?? candidate.label,
        district: candidate.district ?? '',
        city: candidate.city,
        state: candidate.state,
      },
      number,
    );
  }

  /* ------------------------------------------------- Nominatim (gratuito) */

  /**
   * O plano B de todo o serviço — e ele SÓ EXISTE com instância própria.
   *
   * Todo caminho que fala com o Nominatim passa por aqui (texto livre, CEP e
   * o complemento do CEP): fechar neste único ponto fecha os três, e um quarto
   * caminho que alguém escreva amanhã nasce fechado junto.
   *
   * Lista vazia, e não exceção: o chamador já trata "não achei" — é o caso
   * normal dele. Uma exceção nova aqui viraria erro na tela do operador para
   * dizer "a reserva está desligada", que não é problema dele.
   */
  private async nominatimSearch(
    params: Record<string, string>,
  ): Promise<Array<{ lat: string; lon: string; display_name?: string }>> {
    const base = this.nominatimBase;
    if (!base) {
      /*
       * A PORTA FECHADA. O endereço da pessoa NÃO entra nesta linha de log —
       * registrar o que a gente acabou de recusar a mandar para fora seria
       * trocar um vazamento por outro. (Mesma decisão, mesma frase, do
       * `GeocodingProvider`.)
       */
      if (!this.avisouSemNominatim) {
        this.avisouSemNominatim = true;
        this.logger.warn(
          'Reserva de busca de endereco desligada: NOMINATIM_URL nao configurada. ' +
            'O endereco do cliente nao sai para o servidor publico do OpenStreetMap. ' +
            'Para reativar a reserva, aponte NOMINATIM_URL para uma instancia propria.',
        );
      }
      return [];
    }
    const url = new URL(`${base}/search`);
    url.searchParams.set('format', 'json');
    url.searchParams.set('countrycodes', 'br');
    url.searchParams.set('addressdetails', '0');
    for (const [key, value] of Object.entries(params)) {
      if (value) url.searchParams.set(key, value);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          // Exigido pela política de uso do OSM: pedido sem identificação é
          // bloqueado, e o bloqueio não avisa.
          'User-Agent': 'RestaurantOS/1.0 (delivery geocoding)',
          'Accept-Language': 'pt-BR',
        },
      });
      if (!response.ok) return [];
      const body: unknown = await response.json();
      return Array.isArray(body) ? body : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  private async nominatimFreeText(
    query: string,
    origin: { lat: number; lng: number } | null,
    box: {
      minLng: number;
      minLat: number;
      maxLng: number;
      maxLat: number;
    } | null,
  ): Promise<AddressCandidate[]> {
    /*
     * A CAIXA ERA UMA SUGESTÃO, E VIROU LIMITE.
     *
     * Aqui havia `viewbox` de ±0,6° com `bounded: '0'` — e `bounded: '0'` é
     * literalmente "considere esta caixa e traga o de fora também". Era metade
     * da razão de o dono ver endereço de outra cidade: o parâmetro estava lá,
     * escrito, e não recusava nada.
     *
     * A caixa agora vem calculada do raio da loja (`boundingBox`), com a folga
     * que cabe a cidade inteira, e vai com `bounded: '1'`. Sem coordenada da
     * loja não há caixa — e aí a busca segue como era, porque inventar uma
     * caixa recusaria o endereço certo.
     */
    const caixa =
      box ??
      (origin
        ? {
            minLng: origin.lng - 0.6,
            minLat: origin.lat - 0.6,
            maxLng: origin.lng + 0.6,
            maxLat: origin.lat + 0.6,
          }
        : null);
    const viewbox = caixa
      ? [caixa.minLng, caixa.maxLat, caixa.maxLng, caixa.minLat].join(',')
      : '';

    const rows = await this.nominatimSearch({
      q: query,
      limit: '5',
      ...(viewbox ? { viewbox, bounded: '1' } : {}),
    });

    return rows
      .map((row, index): AddressCandidate | null => {
        const lat = Number(row.lat);
        const lng = Number(row.lon);
        if (!validAddressCoordinate(lat, lng)) return null;
        const label = row.display_name ?? query;
        return {
          id: `osm:${index}:${lat.toFixed(5)},${lng.toFixed(5)}`,
          label: label.split(',').slice(0, 2).join(',').trim(),
          fullLabel: label,
          lat,
          lng,
          // O Nominatim não declara precisão de forma comparável à Mapbox.
          // 150 m é a leitura honesta: acerta a via, não a porta.
          precisionMeters: 150,
          kind: 'street' as const,
          postalCode: null,
          city: null,
          state: null,
          district: null,
        };
      })
      .filter((candidate): candidate is AddressCandidate => candidate !== null);
  }

  /** Entrada estruturada com o nome de rua que o ViaCEP corrigiu. */
  private async nominatimStructured(
    address: BrazilianAddress,
    houseNumber: string,
  ): Promise<{
    lat: number;
    lng: number;
    meters: number;
    accuracy?: string | null;
    numberMatched?: boolean | null;
  } | null> {
    if (!address.street) return null;
    const [row] = await this.nominatimSearch({
      street: [houseNumber, address.street].filter(Boolean).join(' '),
      city: address.city,
      state: address.state,
      postalcode: address.postalCode,
      limit: '1',
    });
    if (!row) return null;
    const lat = Number(row.lat);
    const lng = Number(row.lon);
    if (!validAddressCoordinate(lat, lng)) return null;
    return { lat, lng, meters: 150 };
  }

  /**
   * O último degrau: bairro, senão cidade.
   *
   * NÃO é a casa, e a precisão declarada (800 m) diz isso — a tela mostra "o
   * mapa achou a rua, não a porta" e o operador arrasta o pino. Devolver isto é
   * melhor que devolver nada: o pedido continua possível e a taxa sai de uma
   * distância aproximada que o operador pode corrigir, em vez de o atendimento
   * parar com "Nada encontrado".
   */
  private async nominatimArea(address: BrazilianAddress): Promise<{
    lat: number;
    lng: number;
    meters: number;
    accuracy?: string | null;
    numberMatched?: boolean | null;
  } | null> {
    for (const q of [
      [address.district, address.city, address.state]
        .filter(Boolean)
        .join(', '),
      [address.city, address.state].filter(Boolean).join(', '),
    ]) {
      if (!q) continue;
      const [row] = await this.nominatimSearch({ q, limit: '1' });
      if (!row) continue;
      const lat = Number(row.lat);
      const lng = Number(row.lon);
      if (!validAddressCoordinate(lat, lng)) continue;
      return { lat, lng, meters: 800 };
    }
    return null;
  }

  private toCandidate(
    feature: MapboxFeature,
    index: number,
  ): AddressCandidate | null {
    const coordinates = feature.geometry?.coordinates;
    if (!coordinates || coordinates.length < 2) return null;
    const [lng, lat] = coordinates;
    if (!validAddressCoordinate(lat, lng)) return null;

    const properties = feature.properties ?? {};
    const context = properties.context ?? {};
    const featureType = String(properties.feature_type ?? '');
    const kind: AddressCandidate['kind'] =
      featureType === 'address'
        ? 'address'
        : featureType === 'street'
          ? 'street'
          : 'place';

    const name =
      properties.name_preferred ?? properties.name ?? properties.full_address;
    if (!name) return null;

    return {
      id: String(properties.mapbox_id ?? feature.id ?? `f${index}`),
      label: name,
      fullLabel:
        properties.full_address ??
        [name, properties.place_formatted].filter(Boolean).join(', '),
      lat,
      lng,
      precisionMeters: mapboxAddressPrecision(properties, 'free-text'),
      street: context.address?.street_name ?? (kind === 'street' ? name : null),
      houseNumber: context.address?.address_number ?? null,
      accuracy: properties.coordinates?.accuracy ?? null,
      numberMatched: numberMatch(properties.match_code?.address_number),
      kind,
      postalCode: normalizePostalCode(context.postcode?.name ?? '') ?? null,
      city: context.place?.name ?? context.locality?.name ?? null,
      state: context.region?.region_code ?? context.region?.name ?? null,
      district: context.neighborhood?.name ?? null,
    };
  }

  /**
   * Uma requisição, um timeout, sem retry. O operador está com o cliente na
   * linha: uma segunda tentativa dobra a espera para recuperar o caso em que o
   * provedor já está com problema — a lista vazia com aviso é mais rápida e
   * mais honesta, e o operador ainda pode marcar o ponto no mapa com o dedo.
   */
  private async fetchJson(
    url: URL,
  ): Promise<{ features?: MapboxFeature[] } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        // 403 aqui costuma ser token público usado no servidor — a falha mais
        // silenciosa desta integração. O status é o que separa "endereço não
        // existe" de "credencial errada".
        this.logger.debug(`Mapbox search respondeu ${response.status}`);
        return null;
      }
      return (await response.json()) as { features?: MapboxFeature[] };
    } catch (error) {
      this.logger.debug(
        `Mapbox search falhou (${error instanceof Error ? error.message : 'erro'})`,
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private readCache(key: string) {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt < Date.now()) {
      this.cache.delete(key);
      return undefined;
    }
    return hit.value;
  }

  private writeCache(key: string, value: AddressCandidate[]) {
    if (this.cache.size >= CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  }
}

/**
 * Acha um CEP DENTRO de uma frase.
 *
 * "…, São Vicente - SP, 11330-703" tem o dado mais confiável da linha no fim.
 * Aceita com e sem hífen; exige a fronteira de palavra para não recortar oito
 * dígitos do meio de um telefone ou de um número de casa comprido.
 */
export function extractPostalCode(query: string): string | null {
  const match = /(?:^|[^\d])(\d{5})-?(\d{3})(?:[^\d]|$)/.exec(query);
  return match ? `${match[1]}${match[2]}` : null;
}

/**
 * O número da casa numa frase de endereço.
 *
 * Pega o primeiro número curto que venha depois de uma vírgula ou de "nº" — o
 * lugar onde o brasileiro escreve o número. Ignora o CEP (que já saiu) e
 * qualquer sequência longa demais para ser porta.
 */
export function extractNumber(query: string): string {
  const withoutCep = query.replace(/\d{5}-?\d{3}/g, ' ');
  const match = /(?:,|\bn[º°.]?\s*)\s*(\d{1,6}[a-z]?)\b/i.exec(withoutCep);
  return match?.[1] ?? '';
}

function composeLabel(address: BrazilianAddress, number: string | null) {
  const street = [address.street, number].filter(Boolean).join(', ');
  return [street, address.district, `${address.city}/${address.state}`]
    .filter((part) => Boolean(part) && String(part).trim().length > 0)
    .join(' — ');
}

function numberMatch(match?: string): boolean | null {
  return match ? match === 'matched' : null;
}

function numberAfterKnownStreet(query: string, street: string): string {
  if (!street.trim()) return '';
  const normalize = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const q = normalize(query);
  const knownStreet = normalize(street.trim());
  if (!q.startsWith(knownStreet)) return '';
  return (
    /^\s+(\d{1,6}[a-z]?)(?=\s*(?:,| - |$))/i.exec(
      q.slice(knownStreet.length),
    )?.[1] ?? ''
  );
}
