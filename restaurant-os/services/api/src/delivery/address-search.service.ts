import { Injectable, Logger } from '@nestjs/common';
import {
  lookupPostalCode,
  normalizePostalCode,
  type BrazilianAddress,
} from '../public-store/brazilian-address';
import { estimateMeters } from '../public-store/public-geocoding.service';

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
}

const SEARCH_TIMEOUT_MS = 4_000;
const CACHE_LIMIT = 2_000;
const CACHE_TTL_MS = 6 * 3_600_000;

/**
 * Precisão de um resultado de BUSCA LIVRE — deliberadamente diferente de
 * `estimateMeters`, que a loja pública usa.
 *
 * `estimateMeters` trata `match_code.confidence: low` como piso de 800 m, e
 * está certo lá: a entrada é ESTRUTURADA (rua, cidade, UF e CEP todos
 * informados), então "baixa confiança" quer dizer que a Mapbox achou algo que
 * DISCORDA do que foi afirmado — provavelmente o telhado de outro endereço.
 *
 * Aqui a entrada é o que o operador digitou. "Rua das Flores 100" volta com
 * `postcode/place/region: unmatched` pelo motivo trivial de que ninguém digitou
 * CEP, cidade nem estado. Aplicar o piso transformaria todo resultado de balcão
 * em "impreciso", e a tela passaria a gritar sobre um endereço que a Mapbox
 * localizou no telhado. O que importa nesta chamada é se a RUA e o NÚMERO
 * bateram; o resto é ruído de uma busca curta.
 */
function freeTextPrecisionMeters(properties: {
  coordinates?: { accuracy?: string };
  match_code?: { street?: string; address_number?: string };
}): number {
  const base =
    ACCURACY_METERS[String(properties.coordinates?.accuracy).toLowerCase()] ??
    DEFAULT_PRECISION_METERS;
  const match = properties.match_code;
  if (!match) return base;
  // A rua não bateu: a Mapbox devolveu uma via parecida, não a que foi pedida.
  if (match.street && match.street !== 'matched') {
    return Math.max(base, 800);
  }
  // A rua bateu mas o número não: acerta a quadra, erra a casa.
  if (match.address_number && match.address_number !== 'matched') {
    return Math.max(base, 150);
  }
  return base;
}

/** Mesmo vocabulário da Mapbox lido em `public-geocoding.service`. */
const ACCURACY_METERS: Record<string, number> = {
  rooftop: 15,
  parcel: 15,
  point: 30,
  interpolated: 90,
  intersection: 150,
  street: 150,
  block: 800,
  approximate: 800,
};

/** Valor desconhecido → conservador: não finge precisão que não foi declarada. */
const DEFAULT_PRECISION_METERS = 800;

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

  /** Mesmo padrão do `GeocodingProvider`: self-host quando configurado. */
  private readonly nominatimBase =
    process.env.NOMINATIM_URL ?? 'https://nominatim.openstreetmap.org';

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
  ): Promise<AddressCandidate[]> {
    const q = query.trim();
    if (q.length < 3) return [];

    const key = `${origin ? `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}` : 'no-origin'}:${q.toLowerCase()}`;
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
    const promise = this.resolveSearch(q, origin, key).finally(() =>
      this.inFlight.delete(key),
    );
    this.inFlight.set(key, promise);
    return promise;
  }

  private async resolveSearch(
    q: string,
    origin: { lat: number; lng: number } | null,
    key: string,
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
      const byCep = await this.searchByPostalCode(postalCode, extractNumber(q));
      if (byCep.length > 0) {
        this.writeCache(key, byCep);
        return byCep;
      }
    }

    const candidates = await this.searchFreeText(q, origin);
    this.writeCache(key, candidates);
    return candidates;
  }

  /**
   * CEP puro: o ViaCEP resolve a estrutura e a Mapbox só põe no mapa. Um CEP de
   * logradouro devolve UM candidato, que é o certo — melhor que cinco chutes.
   */
  private async searchByPostalCode(
    postalCode: string,
    houseNumber: string,
  ): Promise<AddressCandidate[]> {
    const address = await lookupPostalCode(postalCode);
    if (!address) return [];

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
        id: `cep:${postalCode}`,
        label: address.street || address.city,
        fullLabel: composeLabel(address, houseNumber || null),
        lat: coordinate.lat,
        lng: coordinate.lng,
        // Sem número, o CEP localiza a via — não a porta. Dizer isso é o que
        // permite a tela pedir o número em vez de mandar o entregador adivinhar.
        precisionMeters: houseNumber
          ? coordinate.meters
          : Math.max(coordinate.meters, 150),
        kind: address.street ? 'street' : 'place',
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
  ): Promise<AddressCandidate[]> {
    const token = this.token;
    // Sem token pago, cai no Nominatim em vez de devolver lista vazia. O
    // geocoder ANTIGO já degradava assim; a busca nova nasceu só-Mapbox e por
    // isso uma instalação sem token virou "Nada encontrado" para tudo.
    if (!token) return this.nominatimFreeText(query, origin);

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
  ): Promise<{ lat: number; lng: number; meters: number } | null> {
    const token = this.token;
    if (!token) return null;

    const url = new URL('https://api.mapbox.com/search/geocode/v6/forward');
    const line1 = [address.street, number].filter(Boolean).join(', ');
    if (line1) url.searchParams.set('address_line1', line1);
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
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    return {
      lat,
      lng,
      meters: estimateMeters(
        feature?.properties?.coordinates?.accuracy,
        feature?.properties?.match_code?.confidence,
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
  ): Promise<{ lat: number; lng: number; meters: number } | null> {
    const number = houseNumber.trim();
    if (!number || !candidate.city || !candidate.state) return null;

    return this.forwardStructured(
      {
        postalCode: candidate.postalCode ?? '',
        street: candidate.label,
        district: candidate.district ?? '',
        city: candidate.city,
        state: candidate.state,
      },
      number,
    );
  }

  /* ------------------------------------------------- Nominatim (gratuito) */

  /**
   * O plano B de todo o serviço.
   *
   * `NOMINATIM_URL` aceita self-host; sem ela aponta para o serviço público do
   * OSM, cuja política proíbe volume. Como plano B de um Mapbox que responde, o
   * tráfego é residual — mas uma instalação SEM token pago passa a depender
   * dele de verdade, e aí configurar uma URL própria deixa de ser opcional.
   */
  private async nominatimSearch(
    params: Record<string, string>,
  ): Promise<Array<{ lat: string; lon: string; display_name?: string }>> {
    const url = new URL(`${this.nominatimBase}/search`);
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
  ): Promise<AddressCandidate[]> {
    // `viewbox` é o `proximity` dos pobres: o Nominatim não tem viés por ponto,
    // mas aceita uma caixa. ~0,6° ≈ 60 km de lado, folgado para uma área de
    // entrega e apertado o bastante para não trazer outro estado.
    const viewbox = origin
      ? [
          origin.lng - 0.6,
          origin.lat + 0.6,
          origin.lng + 0.6,
          origin.lat - 0.6,
        ].join(',')
      : '';

    const rows = await this.nominatimSearch({
      q: query,
      limit: '5',
      ...(viewbox ? { viewbox, bounded: '0' } : {}),
    });

    return rows
      .map((row, index): AddressCandidate | null => {
        const lat = Number(row.lat);
        const lng = Number(row.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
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
  ): Promise<{ lat: number; lng: number; meters: number } | null> {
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
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng, meters: houseNumber ? 90 : 150 };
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
  private async nominatimArea(
    address: BrazilianAddress,
  ): Promise<{ lat: number; lng: number; meters: number } | null> {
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
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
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
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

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
      precisionMeters: freeTextPrecisionMeters(properties),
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
  const match = /(?:,|n[º°.]?\s*)\s*(\d{1,6})\b/i.exec(withoutCep);
  return match?.[1] ?? '';
}

function composeLabel(address: BrazilianAddress, number: string | null) {
  const street = [address.street, number].filter(Boolean).join(', ');
  return [street, address.district, `${address.city}/${address.state}`]
    .filter((part) => Boolean(part) && String(part).trim().length > 0)
    .join(' — ');
}
