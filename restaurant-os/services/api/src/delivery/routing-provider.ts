import { Injectable, Logger } from '@nestjs/common';
import { haversineMeters, type LatLng } from '../core-ai/routing/route-optimizer';

/**
 * ROTEAMENTO DE RUA REAL — provedor plugável, COM TRÂNSITO.
 * Ordem de preferência (o primeiro que tiver credencial/responder vence):
 *  1. MAPBOX `driving-traffic` — geometria de rua + duração COM TRÂNSITO AO VIVO
 *     (congestionamento real agora). Precisa de MAPBOX_TOKEN (grátis).
 *  2. OSRM público — rua real, mas fluxo livre (sem trânsito).
 *  3. Linha reta (haversine × sinuosidade) — só se tudo falhar; a página nunca quebra.
 * Sempre devolve `source` para a UI ser honesta ("trânsito ao vivo" vs "estimado").
 */

const DETOUR = 1.3;
const AVG_KMH = 18;

export type RouteSource = 'mapbox' | 'osrm' | 'straight';

export interface RealRoute {
  geometry: [number, number][]; // [lng, lat]
  durationSec: number;
  distanceMeters: number;
  source: RouteSource;
  /** true quando a duração considera trânsito ao vivo. */
  liveTraffic: boolean;
}

@Injectable()
export class RoutingProvider {
  private readonly logger = new Logger(RoutingProvider.name);
  private readonly cache = new Map<string, { route: RealRoute; at: number }>();
  private readonly TTL = 3 * 60_000; // trânsito muda: cache curto
  private readonly osrmBase = process.env.OSRM_URL ?? 'https://router.project-osrm.org';
  private readonly mapboxToken = process.env.MAPBOX_TOKEN ?? '';

  /** Há provedor de trânsito ao vivo configurado? (para a UI e diagnósticos) */
  get hasLiveTraffic(): boolean {
    return Boolean(this.mapboxToken);
  }

  /** Token Mapbox PÚBLICO (pk.*) para o mapa do frontend. Nunca vaza secret (sk.*). */
  get publicMapboxToken(): string | null {
    return this.mapboxToken.startsWith('pk.') ? this.mapboxToken : null;
  }

  /**
   * ISOCHRONE ("raio inteligente"): a área REALMENTE alcançável em N minutos
   * dirigindo pelas ruas COM trânsito — não um círculo geométrico. GeoJSON
   * FeatureCollection (um polígono por contorno). Cache 10min; null sem token.
   */
  async isochrone(
    origin: LatLng,
    minutes: number[] = [10, 20, 30],
  ): Promise<Record<string, unknown> | null> {
    if (!this.mapboxToken) return null;
    const contours = [...new Set(minutes.map((m) => Math.max(1, Math.min(60, Math.round(m)))))]
      .sort((a, b) => a - b)
      .slice(0, 4);
    const key = `iso:${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}:${contours.join(',')}`;
    const cached = this.isoCache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.data;

    const url = `https://api.mapbox.com/isochrone/v1/mapbox/driving-traffic/${origin.lng},${origin.lat}?contours_minutes=${contours.join(',')}&polygons=true&denoise=1&access_token=${this.mapboxToken}`;
    const data = await this.getJson<Record<string, unknown>>(url);
    if (!data || !Array.isArray((data as { features?: unknown[] }).features)) return null;
    this.isoCache.set(key, { data, at: Date.now() });
    return data;
  }

  private readonly isoCache = new Map<string, { data: Record<string, unknown>; at: number }>();

  async route(origin: LatLng, dest: LatLng): Promise<RealRoute> {
    const key = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < this.TTL) return cached.route;

    const route =
      (this.mapboxToken ? await this.fetchMapbox(origin, dest).catch(() => null) : null) ??
      (await this.fetchOsrm(origin, dest).catch(() => null)) ??
      this.straight(origin, dest);
    this.cache.set(key, { route, at: Date.now() });
    return route;
  }

  /** Mapbox Directions `driving-traffic`: duração já reflete o trânsito atual. */
  private async fetchMapbox(origin: LatLng, dest: LatLng): Promise<RealRoute | null> {
    const coords = `${origin.lng},${origin.lat};${dest.lng},${dest.lat}`;
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${coords}?geometries=geojson&overview=full&access_token=${this.mapboxToken}`;
    const data = await this.getJson<{
      routes?: Array<{ duration?: number; distance?: number; geometry?: { coordinates?: [number, number][] } }>;
    }>(url);
    const r = data?.routes?.[0];
    const c = r?.geometry?.coordinates;
    if (!Array.isArray(c) || c.length < 2) return null;
    return {
      geometry: c,
      durationSec: Math.round(r?.duration ?? 0),
      distanceMeters: Math.round(r?.distance ?? 0),
      source: 'mapbox',
      liveTraffic: true,
    };
  }

  private async fetchOsrm(origin: LatLng, dest: LatLng): Promise<RealRoute | null> {
    const url = `${this.osrmBase}/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}?overview=full&geometries=geojson`;
    const data = await this.getJson<{
      routes?: Array<{ duration?: number; distance?: number; geometry?: { coordinates?: [number, number][] } }>;
    }>(url);
    const r = data?.routes?.[0];
    const c = r?.geometry?.coordinates;
    if (!Array.isArray(c) || c.length < 2) return null;
    return {
      geometry: c,
      durationSec: Math.round(r?.duration ?? 0),
      distanceMeters: Math.round(r?.distance ?? 0),
      source: 'osrm',
      liveTraffic: false,
    };
  }

  private async getJson<T>(url: string): Promise<T | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch (error) {
      const m = error instanceof Error ? error.message : String(error);
      this.logger.debug(`Roteamento indisponível (${m})`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private straight(origin: LatLng, dest: LatLng): RealRoute {
    const distanceMeters = Math.round(haversineMeters(origin, dest) * DETOUR);
    return {
      geometry: [
        [origin.lng, origin.lat],
        [dest.lng, dest.lat],
      ],
      durationSec: Math.round(((distanceMeters / 1000) / AVG_KMH) * 3600),
      distanceMeters,
      source: 'straight',
      liveTraffic: false,
    };
  }
}
