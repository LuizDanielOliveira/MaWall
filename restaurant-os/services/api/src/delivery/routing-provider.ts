import { Injectable, Logger } from '@nestjs/common';
import {
  haversineMeters,
  type LatLng,
} from '../core-ai/routing/route-optimizer';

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
  congestion?: 'LOW' | 'MODERATE' | 'HEAVY' | 'UNKNOWN';
  trafficDelaySec?: number | null;
}

function summarizeCongestion(values: string[]): RouteOption['congestion'] {
  const known = values.filter((value) => value && value !== 'unknown');
  if (known.length === 0) return 'UNKNOWN';
  const heavy = known.filter(
    (value) => value === 'heavy' || value === 'severe',
  ).length;
  const moderate = known.filter((value) => value === 'moderate').length;
  if (heavy / known.length >= 0.15) return 'HEAVY';
  if ((heavy + moderate) / known.length >= 0.25) return 'MODERATE';
  return 'LOW';
}

export interface RouteOption extends RealRoute {
  index: number;
  label: string;
  congestion: 'LOW' | 'MODERATE' | 'HEAVY' | 'UNKNOWN';
  trafficDelaySec: number | null;
}

@Injectable()
export class RoutingProvider {
  private readonly logger = new Logger(RoutingProvider.name);
  private readonly cache = new Map<string, { route: RealRoute; at: number }>();
  private readonly alternativesCache = new Map<
    string,
    { routes: RouteOption[]; at: number }
  >();
  private readonly TTL = 3 * 60_000; // trânsito muda: cache curto
  /** Quantas vezes cada host de roteamento falhou desde o boot do processo. */
  private readonly quedasPorHost = new Map<string, number>();
  private readonly osrmBase =
    process.env.OSRM_URL ?? 'https://router.project-osrm.org';
  private readonly mapboxToken = process.env.MAPBOX_TOKEN ?? '';

  /** Há provedor de trânsito ao vivo configurado? (para a UI e diagnósticos) */
  get hasLiveTraffic(): boolean {
    return Boolean(this.mapboxToken);
  }

  /**
   * Token Mapbox PÚBLICO (`pk.*`) para o mapa do frontend.
   *
   * Prefere `MAPBOX_PUBLIC_TOKEN`. O fallback para `MAPBOX_TOKEN` existe só
   * para não quebrar quem já roda com uma variável só — e continua filtrando
   * por `pk.`, então um segredo `sk.*` nunca sai daqui.
   *
   * A separação importa: um `pk.` restrito por URL (o correto para o navegador)
   * faz as chamadas server-side de Directions e Isochrone tomarem 403, e o
   * `if (!res.ok) return null` deste arquivo engole o erro em silêncio. O
   * sintoma seria taxa de entrega e área de cobertura piorando sem nenhum log.
   */
  get publicMapboxToken(): string | null {
    const explicit = process.env.MAPBOX_PUBLIC_TOKEN ?? '';
    if (explicit.startsWith('pk.')) return explicit;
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
    const contours = [
      ...new Set(minutes.map((m) => Math.max(1, Math.min(60, Math.round(m))))),
    ]
      .sort((a, b) => a - b)
      .slice(0, 4);
    const key = `iso:${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}:${contours.join(',')}`;
    const cached = this.isoCache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.data;

    const url = `https://api.mapbox.com/isochrone/v1/mapbox/driving-traffic/${origin.lng},${origin.lat}?contours_minutes=${contours.join(',')}&polygons=true&denoise=1&access_token=${this.mapboxToken}`;
    const data = await this.getJson<Record<string, unknown>>(url);
    if (!data || !Array.isArray((data as { features?: unknown[] }).features))
      return null;
    this.isoCache.set(key, { data, at: Date.now() });
    return data;
  }

  private readonly isoCache = new Map<
    string,
    { data: Record<string, unknown>; at: number }
  >();

  async route(origin: LatLng, dest: LatLng): Promise<RealRoute> {
    const key = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < this.TTL) return cached.route;

    const route =
      (this.mapboxToken
        ? await this.fetchMapbox(origin, dest).catch(() => null)
        : null) ??
      (await this.fetchOsrm(origin, dest).catch(() => null)) ??
      this.straight(origin, dest);
    this.cache.set(key, { route, at: Date.now() });
    return route;
  }

  async routes(origin: LatLng, dest: LatLng): Promise<RouteOption[]> {
    const key = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}`;
    const cached = this.alternativesCache.get(key);
    if (cached && Date.now() - cached.at < this.TTL) return cached.routes;

    const found = (this.mapboxToken
      ? await this.fetchMapboxRoutes(origin, dest).catch(() => null)
      : null) ??
      (await this.fetchOsrmRoutes(origin, dest).catch(() => null)) ?? [
        this.straight(origin, dest),
      ];
    const distinct = found.filter(
      (route, index, all) =>
        all.findIndex(
          (candidate) =>
            Math.abs(candidate.distanceMeters - route.distanceMeters) < 50 &&
            Math.abs(candidate.durationSec - route.durationSec) < 30,
        ) === index,
    );
    const shortestMeters = Math.min(
      ...distinct.map((route) => route.distanceMeters),
    );
    const options = distinct.slice(0, 3).map((route, index) => ({
      ...route,
      index,
      label:
        index === 0
          ? 'Mais rápida'
          : route.distanceMeters === shortestMeters
            ? 'Mais curta'
            : `Alternativa ${index + 1}`,
      congestion: route.congestion ?? 'UNKNOWN',
      trafficDelaySec: route.trafficDelaySec ?? null,
    }));
    this.alternativesCache.set(key, { routes: options, at: Date.now() });
    if (options[0]) this.cache.set(key, { route: options[0], at: Date.now() });
    return options;
  }

  /** Mapbox Directions `driving-traffic`: duração já reflete o trânsito atual. */
  private async fetchMapbox(
    origin: LatLng,
    dest: LatLng,
  ): Promise<RealRoute | null> {
    return (await this.fetchMapboxRoutes(origin, dest))?.[0] ?? null;
  }

  private async fetchMapboxRoutes(
    origin: LatLng,
    dest: LatLng,
  ): Promise<Array<
    RealRoute & {
      congestion?: RouteOption['congestion'];
      trafficDelaySec?: number | null;
    }
  > | null> {
    const coords = `${origin.lng},${origin.lat};${dest.lng},${dest.lat}`;
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${coords}?alternatives=true&annotations=congestion&geometries=geojson&overview=full&access_token=${this.mapboxToken}`;
    const data = await this.getJson<{
      routes?: Array<{
        duration?: number;
        duration_typical?: number;
        distance?: number;
        geometry?: { coordinates?: [number, number][] };
        legs?: Array<{ annotation?: { congestion?: string[] } }>;
      }>;
    }>(url);
    const routes = (data?.routes ?? []).flatMap((route) => {
      const coordinates = route.geometry?.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length < 2) return [];
      const congestion =
        route.legs?.flatMap((leg) => leg.annotation?.congestion ?? []) ?? [];
      return [
        {
          geometry: coordinates,
          durationSec: Math.round(route.duration ?? 0),
          distanceMeters: Math.round(route.distance ?? 0),
          source: 'mapbox' as const,
          liveTraffic: true,
          congestion: summarizeCongestion(congestion),
          trafficDelaySec:
            route.duration_typical != null && route.duration != null
              ? Math.max(0, Math.round(route.duration - route.duration_typical))
              : null,
        },
      ];
    });
    return routes.length ? routes : null;
  }

  private async fetchOsrm(
    origin: LatLng,
    dest: LatLng,
  ): Promise<RealRoute | null> {
    return (await this.fetchOsrmRoutes(origin, dest))?.[0] ?? null;
  }

  private async fetchOsrmRoutes(
    origin: LatLng,
    dest: LatLng,
  ): Promise<RealRoute[] | null> {
    const url = `${this.osrmBase}/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}?alternatives=3&overview=full&geometries=geojson`;
    const data = await this.getJson<{
      routes?: Array<{
        duration?: number;
        distance?: number;
        geometry?: { coordinates?: [number, number][] };
      }>;
    }>(url);
    const routes = (data?.routes ?? []).flatMap((route) => {
      const coordinates = route.geometry?.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length < 2) return [];
      return [
        {
          geometry: coordinates,
          durationSec: Math.round(route.duration ?? 0),
          distanceMeters: Math.round(route.distance ?? 0),
          source: 'osrm' as const,
          liveTraffic: false,
        },
      ];
    });
    return routes.length ? routes : null;
  }

  private async getJson<T>(url: string): Promise<T | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) {
        this.registrarQueda(url, `HTTP ${res.status}`);
        return null;
      }
      return (await res.json()) as T;
    } catch (error) {
      const m = error instanceof Error ? error.message : String(error);
      // Rede fora e timeout continuam em `debug`: eles acontecem em rajada e um
      // `warn` por tentativa afogaria o log justamente quando ele importa. O
      // contador sobe do mesmo jeito — e ele e quem alimenta o alerta.
      this.logger.debug(`Roteamento indisponível (${m})`);
      this.contarQueda(url);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * A QUEDA DO ROTEIRIZADOR DEIXA DE SER INVISIVEL.
   *
   * `if (!res.ok) return null` engolia tudo em silencio, e `routes()` encadeia
   * `mapbox ?? osrm ?? [straight]`: com o provedor fora do ar o sistema continua
   * respondendo, so que em linha reta. O sintoma nao aparece como erro — aparece
   * como taxa de entrega e area de cobertura piorando sem uma linha de log, que
   * e o pior formato possivel para um defeito de dinheiro.
   *
   * SO O HOST VAI PARA O LOG, NUNCA A URL. A chamada do Mapbox leva
   * `access_token` na query string: logar a URL publicaria o segredo no arquivo
   * de log, no agregador e em qualquer print que alguem colar num chamado.
   */
  private registrarQueda(url: string, detalhe: string) {
    const host = this.contarQueda(url);
    this.logger.warn(
      JSON.stringify({
        event: 'routing_provider_unavailable',
        host,
        detalhe,
        quedas: this.quedasPorHost.get(host) ?? 0,
        consequencia: 'rota cai para linha reta ate o provedor voltar',
      }),
    );
  }

  private contarQueda(url: string): string {
    const host = hostDe(url);
    this.quedasPorHost.set(host, (this.quedasPorHost.get(host) ?? 0) + 1);
    return host;
  }

  /**
   * Quedas por host desde o boot. Leitura para diagnostico e para a regra de
   * alerta operacional que compara despachos em `straight` com o total.
   */
  get routingFailures(): Record<string, number> {
    return Object.fromEntries(this.quedasPorHost);
  }

  private straight(origin: LatLng, dest: LatLng): RealRoute {
    const distanceMeters = Math.round(haversineMeters(origin, dest) * DETOUR);
    return {
      geometry: [
        [origin.lng, origin.lat],
        [dest.lng, dest.lat],
      ],
      durationSec: Math.round((distanceMeters / 1000 / AVG_KMH) * 3600),
      distanceMeters,
      source: 'straight',
      liveTraffic: false,
    };
  }
}

/** Host da URL, ou um rotulo — nunca a URL, que carrega o token na query. */
function hostDe(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'url-invalida';
  }
}
