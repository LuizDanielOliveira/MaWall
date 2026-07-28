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

  /** Token de SERVIDOR. O público é restrito por URL e tomaria 403 aqui. */
  private get token(): string {
    return process.env.MAPBOX_TOKEN ?? '';
  }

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

    const postalCode = normalizePostalCode(q);
    const candidates = postalCode
      ? await this.searchByPostalCode(postalCode)
      : await this.searchFreeText(q, origin);

    this.writeCache(key, candidates);
    return candidates;
  }

  /**
   * CEP puro: o ViaCEP resolve a estrutura e a Mapbox só põe no mapa. Um CEP de
   * logradouro devolve UM candidato, que é o certo — melhor que cinco chutes.
   */
  private async searchByPostalCode(
    postalCode: string,
  ): Promise<AddressCandidate[]> {
    const address = await lookupPostalCode(postalCode);
    if (!address) return [];

    const coordinate = await this.forwardStructured(address, '');
    if (!coordinate) return [];

    return [
      {
        id: `cep:${postalCode}`,
        label: address.street || address.city,
        fullLabel: composeLabel(address, null),
        lat: coordinate.lat,
        lng: coordinate.lng,
        // Sem número, o CEP localiza a via — não a porta. Dizer isso é o que
        // permite a tela pedir o número em vez de mandar o entregador adivinhar.
        precisionMeters: Math.max(coordinate.meters, 150),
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
    if (!token) return [];

    const url = new URL('https://api.mapbox.com/search/geocode/v6/forward');
    url.searchParams.set('q', query);
    url.searchParams.set('country', 'br');
    url.searchParams.set('language', 'pt');
    url.searchParams.set('limit', '5');
    url.searchParams.set('types', 'address,street,place,locality,neighborhood');
    // O parâmetro que resolve o bug: sem ele a Mapbox ordena por relevância
    // textual global e uma rua homônima em outro estado ganha da rua ao lado.
    if (origin) url.searchParams.set('proximity', `${origin.lng},${origin.lat}`);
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

function composeLabel(address: BrazilianAddress, number: string | null) {
  const street = [address.street, number].filter(Boolean).join(', ');
  return [street, address.district, `${address.city}/${address.state}`]
    .filter((part) => Boolean(part) && String(part).trim().length > 0)
    .join(' — ');
}
