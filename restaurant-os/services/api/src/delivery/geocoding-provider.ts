import { Injectable, Logger } from '@nestjs/common';

import { boundingBox } from './service-area';
import {
  mapboxAddressPrecision,
  validAddressCoordinate,
  type MapboxAddressProperties,
} from './mapbox-address-precision';

/**
 * GEOCODING REAL — endereço → coordenadas, em CADEIA.
 *
 * 1. MAPBOX (principal). É o provedor que o sistema já paga, já usa para rota e
 *    área de entrega, e o mesmo que o storefront público usa. Um provedor só
 *    significa uma conta, um limite e um comportamento para entender.
 * 2. NOMINATIM (reserva). Entra quando o Mapbox não responde ou não acha, e
 *    SOMENTE quando `NOMINATIM_URL` aponta para uma instância própria.
 *
 * POR QUE UMA CADEIA E NÃO UMA ESCOLHA: uma cotação de entrega que falha porque
 * um provedor caiu é pior que uma cotação um pouco menos precisa. O operador
 * está com o cliente no telefone.
 *
 * A RESERVA VAZAVA O ENDEREÇO DO CLIENTE — corrigido em 29/08/2026.
 *
 * Até esta data, sem `NOMINATIM_URL` configurada a reserva apontava para
 * `https://nominatim.openstreetmap.org`. Medido em 29/08/2026: a variável NÃO
 * está configurada em produção. Ou seja, toda vez que o Mapbox não respondia ou
 * não achava — que é justamente o caso do endereço difícil, o do cliente novo —
 * a rua, o número, o bairro e a cidade daquela pessoa saíam na QUERY STRING
 * para um servidor público de terceiro. Sem contrato, sem operador definido,
 * sem acordo de tratamento, e registrados no log de acesso de quem hospeda.
 *
 * Não havia sintoma. A cotação respondia certo — melhor, até, do que responder
 * "não achei". Um vazamento de dado pessoal que MELHORA a experiência é o mais
 * difícil de encontrar depois.
 *
 * FAIL-CLOSED: sem instância própria declarada, a reserva não sai. A cotação
 * degrada para "sem coordenada", que é um resultado pior e é o resultado certo.
 * O comportamento anterior continua disponível — para quem hospeda o próprio
 * Nominatim, ou para quem decide, por escrito, apontar para um terceiro.
 * O que deixou de existir é o vazamento por PADRÃO.
 *
 * A ALTERNATIVA, para o dono: subir um Nominatim próprio (contêiner com o
 * extrato do Brasil, ~20 GB) e declarar `NOMINATIM_URL`. Aí a reserva volta,
 * com o endereço nunca saindo da infraestrutura do restaurante.
 */

export interface GeocodeResult {
  lat: number;
  lng: number;
  label: string;
  precisionMeters?: number;
  accuracy?: string | null;
  /**
   * O MUNICIPIO, DITO PELO PROVEDOR — e nao deduzido do rotulo.
   *
   * Existe porque a regra da area atendida e por NOME DE CIDADE (decisao do
   * dono, 18/09/2026), e um rotulo de endereco e texto livre: "Sorocaba"
   * aparece dentro de "Rua Sorocaba, Sao Paulo". Adivinhar cidade a partir do
   * rotulo aceitaria a rua errada e recusaria a certa.
   *
   * `null` quando o provedor nao disse. Nesse caso NINGUEM decide por
   * geometria: quem classifica e `classifyAddress`, que devolve "incerto" — e
   * incerto e mostrado marcado, nunca escondido.
   */
  city: string | null;
  /** A UF, como o provedor a escreveu. `normalizeState` concilia as formas. */
  state: string | null;
}

/**
 * O recorte que acompanha a busca.
 *
 * A CAIXA NAO E A REGRA, E ECONOMIA: ela faz o provedor gastar as linhas da
 * resposta perto da loja em vez de em Manaus. Um provedor pode ignora-la, e
 * por isso ela nunca decide sozinha — quem decide e `classifyAddress`, do lado
 * de ca, sobre a cidade que o provedor respondeu.
 */
/** A caixa ja calculada, ou `null` quando a loja nao tem coordenada. */
type Caixa = {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
} | null;

export interface GeocodeOptions {
  countryCode?: string;
  /** Coordenada da loja: vies de proximidade e centro da caixa. */
  origin?: { lat: number; lng: number } | null;
  /** Raio da CAIXA em km (nao e o raio de entrega — ver `boxRadiusKm`). */
  boxRadiusKm?: number | null;
}

/** Entrada de cache com validade: endereço muda pouco, mas não é eterno. */
type CacheEntry = { value: GeocodeResult | null; expiresAt: number };

const CACHE_LIMIT = 5_000;
const CACHE_TTL_MS = 7 * 24 * 3_600_000;

@Injectable()
export class GeocodingProvider {
  private readonly logger = new Logger(GeocodingProvider.name);
  private readonly cache = new Map<string, CacheEntry>();
  /**
   * DEDUPE EM VOO. O cache so e escrito DEPOIS que a resposta chega, entao duas
   * perguntas identicas disparadas ao mesmo tempo erram o cache as DUAS e viram
   * duas chamadas pagas. A segunda passa a esperar a primeira.
   */
  private readonly inFlight = new Map<string, Promise<GeocodeResult | null>>();
  /**
   * Lido a cada chamada, e não uma vez na construção: o provedor é um singleton
   * do Nest, e um valor capturado no boot tornaria impossível provar os dois
   * lados desta decisão sem reconstruir o container.
   */
  private get nominatimBase(): string | null {
    const configured = process.env.NOMINATIM_URL?.trim();
    return configured ? configured.replace(/\/+$/, '') : null;
  }

  /** Um aviso por processo. O log de cotação não pode virar carimbo por pedido. */
  private avisouSemNominatim = false;

  /** Token de SERVIDOR. Nunca o público — este processo não roda no navegador. */
  private get mapboxToken() {
    return process.env.MAPBOX_TOKEN ?? '';
  }

  async geocode(
    query: string,
    options: GeocodeOptions = {},
  ): Promise<GeocodeResult | null> {
    const q = query.trim();
    if (q.length < 4) return null;

    const countryCode = options.countryCode ?? 'br';
    const box =
      options.origin && options.boxRadiusKm
        ? boundingBox(options.origin, options.boxRadiusKm)
        : null;

    /*
     * A CHAVE DE CACHE CARREGA O RECORTE, e isto e correcao de VAZAMENTO ENTRE
     * FILIAIS, nao afinacao. Este provider e singleton do Nest e o cache e um
     * Map de instancia: com a chave sendo so pais+texto, a filial de Sorocaba e
     * a de Campinas compartilhavam a resposta de "Rua das Flores" — e a segunda
     * recebia a coordenada da primeira. Enquanto a busca era nacional as duas
     * respostas eram iguais e ninguem via; no instante em que ela passa a
     * depender da loja, a colisao vira endereco errado gravado na entrega.
     *
     * A caixa entra arredondada: duas lojas a algumas centenas de metros
     * compartilham cache de proposito, senao ele nunca acertaria.
     */
    const recorte = box
      ? `${box.minLng.toFixed(2)},${box.minLat.toFixed(2)},${box.maxLng.toFixed(2)},${box.maxLat.toFixed(2)}`
      : 'sem-caixa';
    const key = `${countryCode}:${recorte}:${q.toLowerCase()}`;
    const cached = this.readCache(key);
    if (cached !== undefined) return cached;

    const running = this.inFlight.get(key);
    if (running) return running;
    const promise = this.resolve(
      q,
      countryCode,
      key,
      box,
      options.origin ?? null,
    ).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, promise);
    return promise;
  }

  /** A cadeia de verdade: principal, reserva, e o cache escrito no fim. */
  private async resolve(
    q: string,
    countryCode: string,
    key: string,
    box: Caixa,
    origin: { lat: number; lng: number } | null,
  ): Promise<GeocodeResult | null> {
    const viaMapbox = await this.geocodeWithMapbox(q, countryCode, box, origin);
    if (viaMapbox) {
      this.writeCache(key, viaMapbox);
      return viaMapbox;
    }

    /*
     * A TRAVA NAO PODE VAZAR PELO PLANO B. Se o recorte fosse so na Mapbox, o
     * dia em que ela falhar seria o dia em que a busca volta a ser nacional —
     * e em silencio, porque a resposta continua vindo.
     */
    const viaNominatim = await this.geocodeWithNominatim(q, countryCode, box);
    this.writeCache(key, viaNominatim);
    return viaNominatim;
  }

  /**
   * Mapbox Geocoding v6. Mesmo endpoint que o storefront público usa, para os
   * dois caminhos concordarem sobre onde fica um endereço — o balcão e o link
   * cotando pontos diferentes para a mesma casa seria pior que qualquer
   * imprecisão isolada.
   */
  private async geocodeWithMapbox(
    query: string,
    countryCode: string,
    box: Caixa,
    origin: { lat: number; lng: number } | null,
  ): Promise<GeocodeResult | null> {
    if (!this.mapboxToken) return null;

    const url =
      `https://api.mapbox.com/search/geocode/v6/forward` +
      `?q=${encodeURIComponent(query)}` +
      `&country=${encodeURIComponent(countryCode)}` +
      `&limit=1&language=pt&autocomplete=false&types=address,street,postcode` +
      (box
        ? `&bbox=${box.minLng},${box.minLat},${box.maxLng},${box.maxLat}`
        : '') +
      (origin ? `&proximity=${origin.lng},${origin.lat}` : '') +
      `&access_token=${encodeURIComponent(this.mapboxToken)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        // 403 aqui costuma significar token restrito por URL usado no servidor
        // — a falha mais silenciosa desta integração. Registrar o status é o
        // que diferencia "endereço não existe" de "credencial errada".
        this.logger.debug(`Mapbox geocoding respondeu ${response.status}`);
        return null;
      }

      const body = (await response.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: MapboxAddressProperties & {
            full_address?: string;
            name?: string;
            context?: {
              place?: { name?: string };
              locality?: { name?: string };
              region?: { name?: string; region_code?: string };
            };
          };
        }>;
      };

      const feature = body.features?.[0];
      const coordinates = feature?.geometry?.coordinates;
      if (!coordinates || coordinates.length < 2) return null;

      // GeoJSON é [longitude, latitude] — a ordem inversa da intuição, e a
      // origem clássica de um pino no meio do oceano.
      const [lng, lat] = coordinates;
      if (!validAddressCoordinate(lat, lng)) return null;

      /*
       * O MUNICIPIO E `context.place`, e nao `locality`. Na v6 da Mapbox,
       * `place` e a cidade (Sorocaba) e `locality` e a subdivisao dela
       * (distrito, vila) — que existe em algumas capitais e nao em Sorocaba.
       * Ler `locality` primeiro daria "Brooklin" onde a resposta e "Sao
       * Paulo", e a comparacao por nome recusaria a cidade certa.
       */
      const contexto = feature?.properties?.context;
      return {
        lat,
        lng,
        label: feature?.properties?.full_address ?? query,
        precisionMeters: mapboxAddressPrecision(
          feature?.properties,
          'free-text',
        ),
        accuracy: feature?.properties?.coordinates?.accuracy ?? null,
        city: contexto?.place?.name ?? null,
        state: contexto?.region?.region_code ?? contexto?.region?.name ?? null,
      };
    } catch (error) {
      this.logger.debug(
        `Mapbox geocoding falhou (${error instanceof Error ? error.message : 'erro'})`,
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async geocodeWithNominatim(
    query: string,
    countryCode: string,
    box: Caixa,
  ): Promise<GeocodeResult | null> {
    const base = this.nominatimBase;
    if (!base) {
      /*
       * A PORTA FECHADA. `query` aqui é o endereço da pessoa, e ele NÃO entra
       * nesta linha de log — registrar o que a gente acabou de recusar a
       * mandar para fora seria trocar um vazamento por outro.
       */
      if (!this.avisouSemNominatim) {
        this.avisouSemNominatim = true;
        this.logger.warn(
          'Reserva de geocoding desligada: NOMINATIM_URL nao configurada. ' +
            'O endereco do cliente nao sai para o servidor publico do OpenStreetMap. ' +
            'Para reativar a reserva, aponte NOMINATIM_URL para uma instancia propria.',
        );
      }
      return null;
    }

    /*
     * `addressdetails=1` DEIXOU DE SER OPCIONAL: sem ele a resposta nao traz
     * `address.city` nem `address.state`, e a reserva devolveria um ponto sem
     * cidade — que `classifyAddress` classifica como "incerto" e a tela mostra
     * marcado. Funcionaria, e seria pior todo dia em que a Mapbox falhasse.
     *
     * `bounded=1` so acompanha a `viewbox`: no Nominatim a caixa sozinha e
     * sugestao, e `bounded` e o que a torna limite. Era exatamente assim que a
     * outra metade do sistema deixava passar endereco de fora.
     */
    const url =
      `${base}/search?format=json&limit=1&addressdetails=1` +
      `&countrycodes=${encodeURIComponent(countryCode)}` +
      (box
        ? `&viewbox=${box.minLng},${box.maxLat},${box.maxLng},${box.minLat}&bounded=1`
        : '') +
      `&q=${encodeURIComponent(query)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7_000);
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
      if (!response.ok) return null;

      const data = (await response.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
        address?: {
          city?: string;
          town?: string;
          village?: string;
          municipality?: string;
          state?: string;
        };
      }>;
      const first = data?.[0];
      if (!first?.lat || !first?.lon) return null;

      const lat = Number(first.lat);
      const lng = Number(first.lon);
      if (!validAddressCoordinate(lat, lng)) return null;

      /*
       * O OSM NAO TEM UM CAMPO SO PARA MUNICIPIO. Cidade grande vem em `city`,
       * cidade pequena em `town`, distrito em `village`, e `municipality` e o
       * termo administrativo que aparece quando os outros faltam. Ler um so
       * deixaria metade do interior sem cidade — e sem cidade o endereco cai em
       * "incerto", que e honesto mas inutil quando acontece sempre.
       */
      const endereco = first.address;
      return {
        lat,
        lng,
        label: first.display_name ?? query,
        precisionMeters: 800,
        accuracy: null,
        city:
          endereco?.city ??
          endereco?.town ??
          endereco?.municipality ??
          endereco?.village ??
          null,
        state: endereco?.state ?? null,
      };
    } catch (error) {
      this.logger.debug(
        `Nominatim falhou (${error instanceof Error ? error.message : 'erro'})`,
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

  /**
   * Cache com TETO. A versão anterior era um `Map` sem limite: num processo
   * longo, cada endereço já consultado ficava na memória para sempre.
   */
  private writeCache(key: string, value: GeocodeResult | null) {
    if (this.cache.size >= CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  }
}
