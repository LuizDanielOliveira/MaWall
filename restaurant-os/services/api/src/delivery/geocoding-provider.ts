import { Injectable, Logger } from '@nestjs/common';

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
    countryCode = 'br',
  ): Promise<GeocodeResult | null> {
    const q = query.trim();
    if (q.length < 4) return null;

    const key = `${countryCode}:${q.toLowerCase()}`;
    const cached = this.readCache(key);
    if (cached !== undefined) return cached;

    const running = this.inFlight.get(key);
    if (running) return running;
    const promise = this.resolve(q, countryCode, key).finally(() =>
      this.inFlight.delete(key),
    );
    this.inFlight.set(key, promise);
    return promise;
  }

  /** A cadeia de verdade: principal, reserva, e o cache escrito no fim. */
  private async resolve(
    q: string,
    countryCode: string,
    key: string,
  ): Promise<GeocodeResult | null> {
    const viaMapbox = await this.geocodeWithMapbox(q, countryCode);
    if (viaMapbox) {
      this.writeCache(key, viaMapbox);
      return viaMapbox;
    }

    const viaNominatim = await this.geocodeWithNominatim(q, countryCode);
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
  ): Promise<GeocodeResult | null> {
    if (!this.mapboxToken) return null;

    const url =
      `https://api.mapbox.com/search/geocode/v6/forward` +
      `?q=${encodeURIComponent(query)}` +
      `&country=${encodeURIComponent(countryCode)}` +
      `&limit=1&language=pt` +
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
          properties?: { full_address?: string; name?: string };
        }>;
      };

      const feature = body.features?.[0];
      const coordinates = feature?.geometry?.coordinates;
      if (!coordinates || coordinates.length < 2) return null;

      // GeoJSON é [longitude, latitude] — a ordem inversa da intuição, e a
      // origem clássica de um pino no meio do oceano.
      const [lng, lat] = coordinates;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

      return {
        lat,
        lng,
        label: feature?.properties?.full_address ?? query,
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

    const url =
      `${base}/search?format=json&limit=1&addressdetails=0` +
      `&countrycodes=${encodeURIComponent(countryCode)}` +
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
      }>;
      const first = data?.[0];
      if (!first?.lat || !first?.lon) return null;

      const lat = Number(first.lat);
      const lng = Number(first.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

      return { lat, lng, label: first.display_name ?? query };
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
