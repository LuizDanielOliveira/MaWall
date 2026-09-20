import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  haversineMeters,
  type LatLng,
} from '../core-ai/routing/route-optimizer';
import {
  MetricsService,
  type RoutingFailureReason,
  type RoutingProviderLabel,
} from '../observability/metrics.service';
import { safeErrorDescriptor } from '../observability/safe-log';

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

/**
 * Por que a queda de REDE/PRAZO precisa carregar o erro e a de HTTP nao: o
 * status ja e a causa inteira (`HTTP 429` nao tem segunda leitura), enquanto
 * "nao respondeu" pode ser DNS, TLS, socket fechado ou corpo ilegivel — e sem
 * a classe do erro o operador so sabe que algo aconteceu.
 */
type QuedaDeRoteamento =
  | { tipo: 'http_error'; status: number }
  | { tipo: Exclude<RoutingFailureReason, 'http_error'>; error: unknown };

/** Prazo do aborto e janela do aviso: um numero por linha, nao dois magicos. */
const PRAZO_DE_ABORTO_MS = 6_000;
const JANELA_DE_AVISO_MS = 60_000;
const ROUTE_TTL_MS = 3 * 60_000;
const ISOCHRONE_TTL_MS = 10 * 60_000;

/** Cache local limitado; hits promovem LRU sem prolongar o trânsito armazenado. */
class RoutingCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>();
  private nextSweepAt = 0;

  constructor(
    private readonly capacity: number,
    private readonly ttlMs: number,
  ) {}

  get(key: string): T | undefined {
    const now = Date.now();
    this.sweep(now);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    const now = Date.now();
    this.sweep(now);
    this.entries.delete(key);
    while (this.entries.size >= this.capacity) {
      const [oldest] = this.entries.keys();
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: now + this.ttlMs });
  }

  private sweep(now: number): void {
    if (now < this.nextSweepAt) return;
    this.nextSweepAt = now + Math.min(this.ttlMs, 60_000);
    // LRU não ordena por expiração; uma entrada recente pode vencer antes.
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }
}

@Injectable()
export class RoutingProvider {
  private readonly logger = new Logger(RoutingProvider.name);
  private readonly cache = new RoutingCache<RealRoute>(512, ROUTE_TTL_MS);
  private readonly alternativesCache = new RoutingCache<RouteOption[]>(
    256,
    ROUTE_TTL_MS,
  );
  /** Quantas vezes cada host de roteamento falhou desde o boot do processo. */
  private readonly quedasPorHost = new Map<string, number>();
  /** Instante do ultimo aviso emitido por host, e o que ficou sem linha. */
  private readonly ultimoAvisoPorHost = new Map<string, number>();
  private readonly quedasSilenciadasPorHost = new Map<string, number>();
  /**
   * A RESERVA DE ROTEIRIZACAO VAZAVA PARA ONDE O CLIENTE MORA.
   *
   * Ate aqui, sem `OSRM_URL` a reserva apontava para
   * `https://router.project-osrm.org` — o servidor de DEMONSTRACAO do projeto
   * OSRM, publico e sem contrato. E a URL da rota nao leva um endereco: leva o
   * PAR de coordenadas, `origem;destino`, na query string. A origem e a loja,
   * fixa. O destino e a porta da casa de quem pediu, com precisao de metros.
   * Sai no log de acesso de quem hospeda, junto do IP do servidor da loja, a
   * cada cotacao — e a sequencia de destinos ao longo de um dia desenha a
   * carteira de clientes do restaurante para um terceiro.
   *
   * O geocoder fechou esta mesma porta em 29/08/2026 (`geocoding-provider.ts`),
   * e a decisao de la vale identica aqui: o vazamento por PADRAO deixa de
   * existir, e quem hospeda o proprio OSRM — ou decide, por escrito, apontar
   * para um terceiro — declara `OSRM_URL` e recupera a reserva inteira.
   *
   * O QUE ISTO CUSTA, DITO SEM MAQUIAGEM. `resolveRoutes` encadeia
   * `mapbox ?? osrm ?? [straight]`. Sem OSRM, a queda do Mapbox cai direto na
   * linha reta, que MEDE MENOS que a rua — e distancia e taxa de entrega e
   * pagamento de entregador. Nao e uma degradacao de enfeite.
   *
   * Tres coisas sustentam a escolha assim mesmo: producao TEM `MAPBOX_TOKEN`,
   * entao este ramo so acende quando o Mapbox cai; a queda do Mapbox ja grita
   * no log (ver `avisarQueda`, logo abaixo); e a linha reta ja se identifica
   * como `source: 'straight'`, entao o sistema continua dizendo o que ele nao
   * sabe em vez de inventar uma rua. Trocar "mede menos quando o Mapbox cai"
   * por "publica a casa do cliente sempre" seria o negocio errado.
   *
   * Lido a cada chamada, e nao uma vez na construcao: o provedor e singleton do
   * Nest, e um valor capturado no boot tornaria impossivel provar os dois lados
   * desta decisao sem reconstruir o container — foi o mesmo motivo do geocoder.
   */
  private get osrmBase(): string | null {
    const configured = process.env.OSRM_URL?.trim();
    return configured ? configured.replace(/\/+$/, '') : null;
  }

  private get osrmHost(): string | null {
    const base = this.osrmBase;
    return base ? hostDe(base) : null;
  }

  /** Um aviso por processo: a cotacao nao pode virar carimbo por pedido. */
  private avisouSemOsrm = false;
  private readonly mapboxToken = process.env.MAPBOX_TOKEN ?? '';

  /**
   * `metrics` e `@Optional()` porque este provedor nasce A MAO em mais de
   * vinte pontos de spec e num stub da jornada, e nenhum deles conhece o
   * container. Em producao ele SEMPRE chega: vem de `ObservabilityModule`,
   * que e `@Global()` e e importado pelo `AppModule` que sobe a API e os
   * workers — os dois modulos que declaram este provider (`DeliveryModule` e
   * `PublicStoreModule`) estao dentro desse alcance.
   */
  constructor(@Optional() private readonly metrics?: MetricsService) {}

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
    if (cached) return cached;

    return this.dedupe(this.inFlightIsochrone, key, async () => {
      const url = `https://api.mapbox.com/isochrone/v1/mapbox/driving-traffic/${origin.lng},${origin.lat}?contours_minutes=${contours.join(',')}&polygons=true&denoise=1&access_token=${this.mapboxToken}`;
      const data = await this.getJson<Record<string, unknown>>(url);
      if (!data || !Array.isArray((data as { features?: unknown[] }).features))
        return null;
      this.isoCache.set(key, data);
      return data;
    });
  }

  private readonly isoCache = new RoutingCache<Record<string, unknown>>(
    128,
    ISOCHRONE_TTL_MS,
  );

  /**
   * DEDUPE EM VOO — a segunda pergunta identica ESPERA, nao compra de novo.
   *
   * O cache so e escrito DEPOIS que a resposta chega. Duas chamadas iguais
   * disparadas no mesmo instante (a Central abrindo desenha o mapa e recalcula
   * a taxa; o operador clica duas vezes) erram o cache as DUAS e viram duas
   * chamadas pagas. O `finally` solta a chave inclusive quando a producao
   * rejeita, para uma falha nao envenenar o proximo pedido.
   */
  private dedupe<T>(
    inFlight: Map<string, Promise<T>>,
    key: string,
    produce: () => Promise<T>,
  ): Promise<T> {
    const running = inFlight.get(key);
    if (running) return running;
    const promise = produce().finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  }

  private readonly inFlightRoute = new Map<string, Promise<RealRoute>>();
  private readonly inFlightRoutes = new Map<string, Promise<RouteOption[]>>();
  private readonly inFlightIsochrone = new Map<
    string,
    Promise<Record<string, unknown> | null>
  >();

  async route(origin: LatLng, dest: LatLng): Promise<RealRoute> {
    const key = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    return this.dedupe(this.inFlightRoute, key, async () => {
      const route =
        (this.mapboxToken
          ? await this.fetchMapbox(origin, dest).catch(() => null)
          : null) ??
        (await this.fetchOsrm(origin, dest).catch(() => null)) ??
        this.straight(origin, dest);
      this.cache.set(key, route);
      return route;
    });
  }

  async routes(origin: LatLng, dest: LatLng): Promise<RouteOption[]> {
    const key = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}`;
    const cached = this.alternativesCache.get(key);
    if (cached) return cached;

    return this.dedupe(this.inFlightRoutes, key, () =>
      this.resolveRoutes(origin, dest, key),
    );
  }

  private async resolveRoutes(
    origin: LatLng,
    dest: LatLng,
    key: string,
  ): Promise<RouteOption[]> {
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
    this.alternativesCache.set(key, options);
    if (options[0]) this.cache.set(key, options[0]);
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
    /*
     * FAIL-CLOSED, E ANTES DE MONTAR A URL. Sem instancia declarada a reserva
     * nao sai — e a recusa mora aqui, no unico ponto por onde as duas portas
     * de OSRM passam (`fetchOsrm` chama `fetchOsrmRoutes`). Montar a URL e so
     * entao desistir deixaria o par de coordenadas do cliente numa string viva
     * no processo, pronta para o primeiro log de depuracao que alguem
     * acrescentasse aqui sem ler este comentario.
     */
    const base = this.osrmBase;
    if (!base) {
      if (!this.avisouSemOsrm) {
        this.avisouSemOsrm = true;
        this.logger.warn(
          JSON.stringify({
            event: 'routing.osrm_not_configured',
            provider: 'osrm',
            reason: 'missing_url',
            outcome: 'no_fallback_route',
          }),
        );
      }
      return null;
    }
    const url = `${base}/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}?alternatives=3&overview=full&geometries=geojson`;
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
    const timer = setTimeout(() => ctrl.abort(), PRAZO_DE_ABORTO_MS);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) {
        this.registrarQueda(url, { tipo: 'http_error', status: res.status });
        return null;
      }
      return (await res.json()) as T;
    } catch (error) {
      // QUEM ABORTOU FOI ESTE ARQUIVO. A classificacao le o proprio sinal, e
      // nao o nome do erro: `AbortError` chega de bibliotecas diferentes com
      // nomes diferentes, e o unico motivo de aborto aqui e o prazo acima.
      this.registrarQueda(url, {
        tipo: ctrl.signal.aborted ? 'timeout' : 'network',
        error,
      });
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
   *
   * OS NOMES DOS CAMPOS SAO OS DO ALLOWLIST, E ISSO NAO E ESTILO. O logger do
   * processo e o `SafeStructuredLogger` (api.bootstrap.ts): ele reparseia este
   * JSON e troca por impressao digital sha256 todo campo de texto cujo NOME nao
   * esteja em `SAFE_TEXT_FIELDS`. Com `host`/`detalhe`/`consequencia` o
   * operador via `hostFingerprint` e `detalheFingerprint` — ou seja, sabia que
   * caiu, e nao QUAL provedor caiu nem POR QUE, que e a unica coisa que este
   * aviso existe para dizer. `provider`, `reason` e `outcome` estao no
   * allowlist e chegam legiveis ao agregador.
   *
   * REDE FORA E PRAZO ESTOURADO PASSAM PELA MESMA PORTA. Ate aqui esse ramo
   * so fazia `logger.debug(texto livre)`, e texto livre vira
   * `{event:'application.message', messageFingerprint}` no saneador: nada
   * legivel chegava ao agregador. E o aborto e de 6 s, entao toda janela lenta
   * da Mapbox cai exatamente ali — a taxa de entrega degradava para linha reta
   * durante a queda inteira sem um sinal que o operador conseguisse ler.
   *
   * O MOTIVO DE ELE TER FICADO EM `debug` CONTINUA VALENDO, E E RESOLVIDO
   * AQUI. Queda de rede acontece em rajada e um `warn` por tentativa afogaria
   * o log justamente quando ele importa; por isso a linha e limitada a uma por
   * host por minuto, e o que foi suprimido viaja em `quedasSilenciadas` — a
   * rajada nunca fica invisivel, so deixa de ser N linhas. A contagem cheia
   * sai pela metrica, que nao tem esse teto.
   *
   * `quedas` e `quedasSilenciadas` sao NUMEROS: o saneador so exige allowlist
   * de nome para campo de TEXTO, entao eles chegam inteiros sem entrar na
   * lista. `errorType`/`errorCode`/`errorFingerprint` vem de
   * `safeErrorDescriptor`, que publica a classe do erro por um canal ja
   * allowlisted e joga a mensagem so no hash — a mensagem de um `fetch` que
   * falhou pode carregar a URL, e a URL carrega o `access_token`.
   */
  private registrarQueda(url: string, queda: QuedaDeRoteamento) {
    const host = this.contarQueda(url);
    // O rotulo da metrica e o PROVEDOR, nao o host: `OSRM_URL` vem do
    // ambiente e uma serie nova por configuracao inutilizaria o painel.
    this.metrics?.observeRoutingFailure(
      this.rotuloDoProvedor(host),
      queda.tipo,
    );

    const agora = Date.now();
    const silenciadas = this.quedasSilenciadasPorHost.get(host) ?? 0;
    if (agora - (this.ultimoAvisoPorHost.get(host) ?? 0) < JANELA_DE_AVISO_MS) {
      this.quedasSilenciadasPorHost.set(host, silenciadas + 1);
      return;
    }
    this.ultimoAvisoPorHost.set(host, agora);
    this.quedasSilenciadasPorHost.set(host, 0);
    this.logger.warn(
      JSON.stringify({
        event: 'routing_provider_unavailable',
        provider: host,
        reason:
          queda.tipo === 'http_error' ? `HTTP ${queda.status}` : queda.tipo,
        quedas: this.quedasPorHost.get(host) ?? 0,
        quedasSilenciadas: silenciadas,
        outcome: 'rota cai para linha reta ate o provedor voltar',
        ...(queda.tipo === 'http_error'
          ? {}
          : safeErrorDescriptor(queda.error)),
      }),
    );
  }

  private rotuloDoProvedor(host: string): RoutingProviderLabel {
    // `osrmHost` e null quando ninguem declarou a instancia; sem a guarda, um
    // host vazio casaria com o null e toda queda de terceiro viraria "osrm".
    const osrm = this.osrmHost;
    if (osrm !== null && host === osrm) return 'osrm';
    if (host === 'api.mapbox.com' || host.endsWith('.mapbox.com')) {
      return 'mapbox';
    }
    return 'other';
  }

  private contarQueda(url: string): string {
    const host = hostDe(url);
    this.quedasPorHost.set(host, (this.quedasPorHost.get(host) ?? 0) + 1);
    return host;
  }

  /**
   * Quedas por host desde o boot — leitura de DIAGNOSTICO, num processo so.
   *
   * Nao e (e nunca foi) o que o operador le: este getter nao tinha nenhum
   * chamador de producao, e um contador em memoria de uma instancia nao
   * atravessa o balanceador. Quem alimenta painel e alerta e
   * `restaurant_os_routing_provider_failures_total` no `/metrics`, escrita em
   * `registrarQueda`. O getter fica porque continua util para depurar um
   * processo isolado e porque separa host a host, coisa que a serie (de
   * proposito) nao faz.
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
