import { Injectable, Logger } from '@nestjs/common';

/**
 * GEOCODING REAL — endereço → coordenadas via Nominatim (OpenStreetMap, grátis,
 * sem chave). Respeita a política de uso: User-Agent identificado + cache. É o
 * que permite o operador digitar um endereço de verdade (da filial ou do cliente)
 * e o sistema achar o ponto real no mapa.
 */

export interface GeocodeResult {
  lat: number;
  lng: number;
  label: string;
}

@Injectable()
export class GeocodingProvider {
  private readonly logger = new Logger(GeocodingProvider.name);
  private readonly cache = new Map<string, GeocodeResult | null>();
  private readonly base =
    process.env.NOMINATIM_URL ?? 'https://nominatim.openstreetmap.org';

  async geocode(
    query: string,
    countryCode = 'br',
  ): Promise<GeocodeResult | null> {
    const q = query.trim();
    if (q.length < 4) return null;
    const key = `${countryCode}:${q.toLowerCase()}`;
    if (this.cache.has(key)) return this.cache.get(key) ?? null;

    const url = `${this.base}/search?format=json&limit=1&addressdetails=0&countrycodes=${countryCode}&q=${encodeURIComponent(q)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'RestaurantOS/1.0 (delivery geocoding)',
          'Accept-Language': 'pt-BR',
        },
      });
      if (!res.ok) {
        this.cache.set(key, null);
        return null;
      }
      const data = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const first = data?.[0];
      if (!first?.lat || !first?.lon) {
        this.cache.set(key, null);
        return null;
      }
      const result: GeocodeResult = {
        lat: Number(first.lat),
        lng: Number(first.lon),
        label: first.display_name ?? q,
      };
      this.cache.set(key, result);
      return result;
    } catch (error) {
      const m = error instanceof Error ? error.message : String(error);
      this.logger.debug(`Geocoding falhou (${m})`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
