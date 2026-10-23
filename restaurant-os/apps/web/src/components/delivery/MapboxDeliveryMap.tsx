import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { MapLightDestinationsSlot } from "./MapLightDestinations";
import { createLightPinsStore } from "./light-pins-store";
import type {
  DeliveryCourier,
  DeliveryDto,
  DeliveryRunDto,
  DeliveryZone,
} from "../../lib/api";
import {
  loadMapboxGl,
  type FeatureCollection,
  type GeoFeature,
  type LayerSpec,
  type LineFeature,
  type LngLatLike,
  type MapboxGL,
  type MapboxMap,
  type MapboxMarker,
} from "../../lib/mapbox-gl-loader";
import {
  createMapAnimationLoop,
  MAP_LOOP_STEP_LITE_MS,
  MAP_LOOP_STEP_MS,
  MAP_POSITION_STEP_LITE_MS,
  MAP_POSITION_STEP_MS,
  metersPerCssPixel,
  movedAtLeastPixel,
} from "../../lib/map-animation";
import {
  createMapBusyFlag,
  mapBusyTarget,
  type MapBusyFlag,
} from "../../lib/map-busy";
import { mapDiagnostics } from "../../lib/map-diagnostics";
import { loadMapFieldProbe } from "../../lib/map-field-probe-loader";
import { createMapPixelRatioController, readMapDevicePixelRatio } from "../../lib/map-pixel-ratio";
import { refitMapPixelRatio } from "../../lib/map-dpr-refit";
import { isLowPowerMode } from "../../design-system/v2/theme";
import { looksLikeModestHardware } from "../../lib/modest-hardware";
import {
  applyMapQualityAttribute,
  clearMapQualityAttribute,
  createMapQualityMeter,
  MAX_RICH_MARKERS,
  observeLongTasks,
  pickRichMarkers,
  type EffectiveMapQuality,
  type MapQualityMeter,
  type MapQualityMode,
} from "../../lib/map-quality";
import {
  withinViewport,
  routeBounds,
  routeIntersectsViewport,
  type ViewportBounds,
} from "../../lib/map-viewport";
import type { ReachabilityFeature } from "./delivery-reachability";
import {
  deliveryCameraTransition,
  deliveryPerspectiveCamera,
  type DeliveryMapPerspective,
} from "./delivery-map-camera";
import { PENDING_LONG_WAIT_MINUTES } from "./delivery-triage.js";
import { couriersWithLivePosition } from "./courier-report.js";
import { createCourierGpsMotion } from "./courier-gps-motion";
import { createDeliveryPreviewHighlight } from "./delivery-preview-highlight";
import { applyAddressNumberLabels } from "./map-address-labels";
import { createMapPaintWriter, mapColorExpression } from "./map-appearance";
import {
  STATUS_META,
  brl,
  capRoutePoints,
  courierLiveMarkerHtml,
  createRouteGeometryCache,
  cumulative,
  deliveryPalette,
  deliveryPinHtml,
  type DeliveryRun,
  escapeHtml,
  framePadding,
  type MapFrame,
  movementPath,
  movementStart,
  originMarkerHtml,
  planRuns,
  pointAt,
  ROUTE_DETAIL_FULL,
  ROUTE_DETAIL_MIN_LEVEL,
  type RouteGeometryCache,
  routeDetailLevel,
  routeToleranceMeters,
  RUN_LINE_MAX_POINTS,
  lineSignature,
  simplifyRoutePath,
  simTargetMarkerHtml,
  unwrapBearing,
  vehicleMarkerHtml,
  vehicleTagKey,
} from "./geo-sim";

/**
 * Motor Mapbox GL JS v3 da Central de Rotas & Entregas — PARIDADE TOTAL com o
 * fallback Leaflet de RoutesDeliveries.tsx: zonas, origem, pins por status,
 * preview de rota e o veiculo AO VIVO da simulacao honesta (mesmo relogio
 * server-synced, mesmos helpers de geo-sim.ts, mesmo markup HTML — o CSS
 * rd-pin/rd-veh existente vale nos dois motores e nos dois temas).
 *
 * Estilo flagship `mapbox/standard`: vetorial, predios 3D, projecao globo e
 * iluminacao dinamica por tema. O tema NAO recria o Map: observamos data-theme
 * via MutationObserver e trocamos so o lightPreset via setConfigProperty. As
 * camadas de vetor (zonas/rotas) sao GeoJSON sources; origem/veiculo sao
 * mapboxgl.Marker com elemento HTML proprio. Reconciliacao por assinatura: um
 * refetch com os mesmos dados nao recria markers nem reescreve sources.
 *
 * O QUE MUDOU EM 26/09/2026 (lib/map-quality.ts, lib/map-diagnostics.ts):
 *
 *  - UMA INSTANCIA. O `Map` nasce uma vez por montagem (e renasce so quando a
 *    loja muda de lugar ou o contexto WebGL morre sem voltar — no maximo duas
 *    vezes). Refetch, dinheiro, selecao, tema, GPS e relogio nunca criam
 *    outro `Map` nem recarregam o SDK; com `data-map-diag="on"` na raiz do
 *    documento os contadores em `window.__mawallMapDiag` provam isso.
 *  - FONTES POR FREQUENCIA. A geometria das corridas so e reescrita quando o
 *    PLANO muda (assinatura de `planRuns`, que nao le dinheiro nem baixa),
 *    quando a selecao muda (a rota selecionada sobe para detalhe cheio) ou
 *    quando o zoom troca de NIVEL (detalhe progressivo, um `setData` por
 *    nivel, do cache). Posicao das motos e `line-trim-offset`: paint, nunca
 *    fonte.
 *  - PODA SO DO DESENHO. Marcadores fora da tela (com 12% de margem) saem do
 *    DOM em `refreshMarkerVisibility`; as linhas fora da tela o proprio GL
 *    descarta por tile — nao ha `setData` por arraste para "cortar" rota. O
 *    plano (`planRuns`) fica inteiro: a parada A continua sendo a origem da
 *    perna B mesmo quando A esta fora da tela, e a simplificacao ancora nas
 *    paradas (`run.junctions`).
 *  - TETO DE MARCADORES RICOS. No maximo `MAX_RICH_MARKERS` pinos de destino
 *    sao elemento HTML: o selecionado, o focado e os mais proximos do centro.
 *    Os demais sao circulos/rotulos da camada `rd-pins-light`, com a mesma
 *    cor de estado e uma lista textual completa para teclado e leitor de
 *    tela. Motos, ponto ao vivo e loja continuam HTML: sao uma por
 *    entregador em operacao, e a arte SVG nao cabe num circulo.
 *  - QUALIDADE ADAPTATIVA. `qualityMode` ('auto' | 'full' | 'lite'); em
 *    'auto' o medidor de janelas de 2 s decide, com histerese, e o modo
 *    efetivo volta por `onEffectiveQualityChange`. 'lite' desliga decoracao
 *    (tracejado, pulso de parado, blur do vidro, rotulos secundarios, 3D) e
 *    reduz a frequencia da interpolacao — nunca dado, controle ou valor.
 */

export interface MapboxDeliveryMapHandle {
  recenter(): void;
}

// AJAXError exposes status and url in GL JS 3.9. Inspect only those fields:
// error messages/URLs may contain access tokens and must never reach the UI.
function isMapboxSourceAccessError(event: unknown): boolean {
  const error = (
    event as { error?: { status?: unknown; url?: unknown } } | undefined
  )?.error;
  if (error?.status !== 401 && error?.status !== 403) return false;
  if (typeof error.url !== "string") return false;
  try {
    const url = new URL(error.url);
    const mapboxHost =
      url.hostname === "api.mapbox.com" ||
      url.hostname === "tiles.mapbox.com" ||
      url.hostname.endsWith(".tiles.mapbox.com");
    if (url.protocol !== "https:" || !mapboxHost) return false;
    // TileJSON and vector/raster tiles, not glyphs, sprites or style documents.
    return (
      /^\/(?:v4|raster\/v1|rasterarrays\/v1)\//.test(url.pathname) ||
      /^\/styles\/v1\/[^/]+\/[^/]+\/tiles\//.test(url.pathname)
    );
  } catch {
    return false;
  }
}

interface MapboxDeliveryMapProps {
  token: string;
  origin: { lat: number; lng: number };
  zones: DeliveryZone[];
  maxKm: number | null;
  deliveries: DeliveryDto[];
  /**
   * As corridas do SERVIDOR (Entregas V3 5.4): identidade e referencia de
   * cada uma. Ausente (servidor anterior): sem corrida, sem moto.
   */
  runs?: DeliveryRunDto[];
  couriers: DeliveryCourier[];
  courierColor: ReadonlyMap<string, string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Volta ao mapa geral sem interferir no planejamento de uma rota. */
  onClearSelection?: () => void;
  showDelivered: boolean;
  showZones: boolean;
  /** Geometria [lng, lat] da opcao de rota destacada no planner (ou null). */
  previewGeometry: [number, number][] | null;
  /**
   * O ENSAIO DE ROTA: destino imaginado e, quando o roteirizador respondeu,
   * a linha da rua ate ele. `geometry: null` desenha SO o pino — ligar os
   * dois pontos com um risco reto diria ao dono que o motoboy corta
   * quarteirao.
   */
  simRoute: {
    lat: number;
    lng: number;
    geometry: [number, number][] | null;
  } | null;
  /** Planner aberto: suprime pan/tooltip da selecao, como no Leaflet. */
  planningActive: boolean;
  /** Tipo de mapa funcional (operacional / foco / satelite). */
  mapKind: MapKind;
  /** Perspectiva real do Mapbox; independente da densidade de informacao. */
  perspective?: DeliveryMapPerspective;
  clockOffsetMs: number;
  simSpeed: number;
  /**
   * Movimento reduzido pedido pelo PAI. O motor tambem observa a media query
   * ao vivo (`matchMedia` change): a preferencia do sistema vale mesmo que o
   * pai ainda nao a tenha propagado. Qualquer um dos dois desliga a animacao.
   */
  reduceMotion: boolean;
  /**
   * Area coberta pela doca e pelos controles. Orienta o enquadramento e
   * mantem a selecao visivel quando o operador abre ou recolhe a doca.
   */
  frame: MapFrame;
  /**
   * A qualidade pedida (lib/map-quality.ts). 'auto' (padrao) deixa o medidor
   * decidir; 'full'/'lite' sao a escolha do operador por aparelho e vencem.
   */
  qualityMode?: MapQualityMode;
  /** O modo EFETIVO, a cada transicao, com a razao curta (ver o medidor). */
  onEffectiveQualityChange?: (
    mode: EffectiveMapQuality,
    reason: string,
  ) => void;
  /**
   * F13(a). Chamado UMA vez quando este motor nao consegue operar: o script do
   * CDN nao veio (rede da loja, bloqueio corporativo, CDN fora) ou o estilo
   * nunca carregou. O pai troca para o Leaflet — sem isto o operador perde o
   * mapa inteiro no meio do despacho e a unica saida seria remover a variavel
   * de ambiente do servidor.
   */
  onFail?: () => void;
  /**
   * F13(b). Contornos de alcance REAL (isochrone), do maior para o menor. O
   * circulo de raio fixo ignora rio, ponte, viaduto e mao unica; estes
   * poligonos sao a area que o entregador de fato cobre no tempo. `null` = a
   * camada esta desligada ou indisponivel — nunca desenhamos "quase certo".
   */
  reachability?: ReachabilityFeature[] | null;
}

interface MarkerHandle {
  readonly marker: MapboxMarker;
  readonly root: HTMLDivElement;
  setLngLat(lng: number, lat: number): void;
  setHtml(html: string): void;
  /** Cor somente: conserva SVG, foco, selecao e animacoes do mesmo no. */
  setColor(color: string): void;
  setLabel(label: string): void;
  setTip(html: string): void;
  setTipOpen(open: boolean): void;
  setSelected(selected: boolean): void;
  setMoving(moving: boolean): void;
  hide(): void;
  syncVisibility(
    bounds: ViewportBounds | null,
    keepVisible: boolean,
    focused: Element | null,
  ): void;
  /** Rumo do veiculo. O elemento .rd-veh e cacheado — nada de querySelector por frame. */
  setBearing(deg: number): void;
  /**
   * Veiculo PARADO no destino (dado real: `frac` chegou a 1 e a posicao nao
   * muda mais). Recebe ha quanto tempo esta parado; a folha espera o minuto
   * e poe o halo a respirar devagar — a classe entra UMA vez, a espera e
   * `animation-delay`, nenhum timer. `null` tira a classe (voltou a andar).
   */
  setParked(parkedForMs: number | null): void;
  /**
   * Um movimento de UMA vez (chegada, queda do pino, anel de despacho): poe a
   * classe e a tira no `animationend` daquela animacao — sem timer, e sem
   * ficar presa se a animacao nem existir (quem chama ja checa reduce-motion).
   */
  flash(className: string, animationName: string): void;
  destroy(): void;
}

interface VehicleEntry {
  signature: string;
  contentSignature: string;
  /** A parada da vez desta corrida (a moto e da corrida, o toque e dela). */
  leadId: string;
  geometrySignature: string;
  fullLine: LngLatLike[];
  bounds: ViewportBounds;
  /** Pontos em [lat, lng] (convencao do geo-sim); GL recebe [lng, lat]. */
  pts: [number, number][];
  cum: number[];
  total: number;
  durationSec: number;
  dispatchedMs: number;
  /**
   * Relogio do carimbo que PAROU a moto (`movementStart().haltAt`): "Cheguei",
   * "Entreguei" ou "Voltei", ditos pelo motoboy e gravados pelo servidor.
   * `null` = ela ainda esta a caminho e quem manda e o ETA.
   */
  haltMs: number | null;
  /**
   * A posicao REAL daquele entregador esta no ar: o marcador simulado sai da
   * tela (o ponto ao vivo ja diz onde a pessoa esta), mas a ENTRADA fica —
   * source, layer e `fullLine` de pe, porque a rota e o tracado do OSRM e nao
   * depende de simulacao nenhuma.
   */
  live: boolean;
  color: string;
  marker: MarkerHandle;
  baseSourceId: string;
  layerIds: string[];
  /** Progresso por rota: no SDK 3.9 o trim aceita somente valores constantes. */
  traveledLayerId: string;
  lastFrac: number;
  /**
   * O inicio do trim ESCRITO na camada (0 = nada desenhado como percorrido).
   * Separado de `lastFrac` (M09, 27/09/2026): a troca de assinatura zera
   * `lastFrac` para a proxima escrita de posicao, mas a camada continua com o
   * trim que tinha — e a posicao real que chegasse no mesmo instantaneo nao
   * limpava o percorrido simulado por baixo dela.
   */
  traveledTrim: number;
  /** Rumo continuo (unwrapBearing) da ultima escrita; NaN antes da primeira. */
  lastBearing: number;
  /** Relogio da ultima escrita de posicao no marcador (<= 4 Hz). */
  lastPositionMs: number;
  /** A corrida a que esta parada pertence: o realce acende por CORRIDA. */
  runId: string;
  /** Esmaecido porque OUTRA rota esta selecionada — escrito so na transicao. */
  dimmed: boolean;
}

/**
 * A LINHA DA CORRIDA no source compartilhado: o caminho encadeado e a cor do
 * entregador. Ela nao depende de haver moto — a rota e o tracado do OSRM, e
 * ela continua na tela quando a parada da vez nao tem relogio para andar.
 *
 * Desde 26/09/2026 a linha e pedida POR NIVEL DE DETALHE (`lineAt`): a
 * corrida selecionada em detalhe cheio, as outras simplificadas para o zoom
 * (Douglas-Peucker com as paradas de ancora — ver `simplifyRoutePath` no
 * geo-sim). O resultado fica num cache por (assinatura da corrida, nivel),
 * entao trocar de selecao ou de nivel nao refaz geometria ja feita.
 */
interface RunLine {
  color: string;
  lineAt(level: number): LngLatLike[];
  /** Os trechos em linha reta, pontilhados e sem moto (Entregas V3 5.4). */
  straight: LngLatLike[][];
}

/**
 * O registro das linhas por corrida, com o NIVEL de detalhe vigente para as
 * corridas que nao estao selecionadas. E um `Map` (a limpeza do Map do GL o
 * esvazia como sempre esvaziou) que carrega o nivel junto, porque
 * `routesCollection` recebe o registro e decide sozinha o nivel de cada
 * feature — a selecionada em cheio, as outras no nivel do zoom.
 */
class RunLineRegistry extends Map<string, RunLine> {
  level = ROUTE_DETAIL_MIN_LEVEL;
}

/** A linha de uma corrida com cache por nivel; a geometria so e refeita no miss. */
function runLineFor(
  run: DeliveryRun,
  color: string,
  cache: RouteGeometryCache<LngLatLike[]>,
  onRebuild: () => void,
): RunLine {
  const anchorLat = run.path[0]?.[1] ?? 0;
  // A linha em [lat, lng] e UMA por corrida: o geo-sim guarda nela a
  // importancia do Douglas-Peucker, e trocar de nivel so recorta (V2-P11,
  // 29/09/2026 — o par de `runLatLngsAt` do Leaflet).
  let latLng: [number, number][] | null = null;
  return {
    color,
    // Ja em [lng, lat] (`LngLat` do geo-sim), a ordem do GL.
    straight: run.straight.map((segment) =>
      segment.map(([lng, lat]) => [lng, lat] as LngLatLike),
    ),
    lineAt(level) {
      const key = `${run.pathSignature}#${level}`;
      const cached = cache.get(key);
      if (cached) return cached;
      onRebuild();
      latLng ??= run.path.map(([lng, lat]) => [lat, lng] as [number, number]);
      const simplified = simplifyRoutePath(latLng, {
        toleranceMeters: routeToleranceMeters(level, anchorLat),
        maxPoints: RUN_LINE_MAX_POINTS,
        anchors: run.junctions,
      });
      return cache.set(key, simplified.map(toLngLat));
    },
  };
}

/**
 * O PINO DE DESTINO, tal como o reconcile o descreveu — rico (HTML) ou leve
 * (camada do GL), quem decide e `reconcileRichPins`, pelo teto
 * `MAX_RICH_MARKERS` e pela distancia ao centro da tela.
 */
interface PinRecord {
  id: string;
  lng: number;
  lat: number;
  status: DeliveryDto["status"];
  /** `<b>N</b>`, `<b>✓</b>` ou vazio — o mesmo rotulo do pino rico. */
  label: string;
  /** So o texto do rotulo, para a camada de simbolo do pino leve. */
  labelText: string;
  waitingLong: boolean;
  aria: string;
  tipHtml: string;
  signature: string;
}

/**
 * O NASCIMENTO de um pino rico, visto pelo reconcile que o descreveu: e com
 * isto que `reconcileRichPins` decide se o pino CAI (`is-new`) — so depois
 * do enquadramento inicial, so na mesma camada (`showDelivered`) e so se o id
 * nao estava no snapshot anterior. Fora do reconcile (moveend, selecao) nao
 * ha nascimento: um destino que virou rico porque a camera chegou perto nao
 * e novidade.
 */
interface PinBirth {
  settled: boolean;
  sameLayer: boolean;
  prevSnapshot: { ids: ReadonlySet<string> };
}
const NO_BIRTH: PinBirth = Object.freeze({
  settled: false,
  sameLayer: false,
  prevSnapshot: { ids: new Set<string>() },
});

/**
 * Recuperacao do contexto WebGL (26/09/2026). O navegador pode tirar o
 * contexto do canvas (troca de GPU, memoria, aba de fundo por muito tempo) e
 * devolve-lo em seguida — o GL JS re-cria o que e dele no `webglcontextrestored`.
 * Quando o restaurado NAO chega dentro da carencia, este motor recria o `Map`
 * (mesmo motor, mesma camera), no maximo `MAX_CONTEXT_RECOVERIES` vezes por
 * montagem; depois desiste (`onFail`) e o pai troca para o Leaflet — uma vez,
 * sem oscilar de volta.
 */
const MAX_CONTEXT_RECOVERIES = 2;
const CONTEXT_RESTORE_GRACE_MS = 6_000;

const STANDARD_STYLE = "mapbox://styles/mapbox/standard";
const SATELLITE_STYLE = "mapbox://styles/mapbox/standard-satellite";

/**
 * Tipos de mapa FUNCIONAIS (nao cosmeticos), todos sobre o flagship Standard:
 *  - operacional: basemap completo, o padrao de despacho.
 *  - foco: theme "faded" + POIs/transito ocultos — o basemap recua e a camada
 *    operacional (rotas/pins/veiculos) domina; para horario de pico com muitos
 *    pedidos na tela.
 *  - satelite: Standard Satellite (imagem real + rede viaria) — conferir
 *    telhado/portaria/acesso do endereco antes de despachar.
 * Trocas de operacional<->foco sao so setConfigProperty (sem recriar nada);
 * satelite troca o style e o effect de reconcile reconstroi sources/layers.
 */
export type MapKind = "operational" | "focus" | "satellite";
/**
 * A projecao do mapa de Rotas, em qualquer modo. O globo (padrao do estilo
 * Standard) so muda o desenho abaixo do zoom ~6; a Central trabalha no 13.
 */
const MAP_PROJECTION = "mercator";

const MAP_KIND_STYLE: Record<MapKind, string> = {
  operational: STANDARD_STYLE,
  focus: STANDARD_STYLE,
  satellite: SATELLITE_STYLE,
};

const ZONES_SOURCE = "rd-zones";
const ZONES_FILL = "rd-zones-fill";
const ZONES_LINE = "rd-zones-line";
const REACH_SOURCE = "rd-reach";
const REACH_FILL = "rd-reach-fill";
const REACH_LINE = "rd-reach-line";
const ROUTES_SOURCE = "rd-routes-base";
/*
 * TRES CAMADAS, E CADA UMA RESPONDE POR UMA COISA SO.
 *
 * O QUE ESTAVA ERRADO, medido em 19/09/2026 num Chromium sobre os dois temas:
 * a rota que FALTA andar tinha nucleo de 4px a 0,46 de opacidade, tracejado
 * com 61,1% de buraco. Contra o basemap isso da 2,02:1 no claro e 2,35:1 no
 * escuro; descontando o buraco do tracejado, a tinta que o olho integra cai
 * para 1,29:1 e 1,34:1 — abaixo de qualquer piso. O trecho JA PERCORRIDO, no
 * mesmo quadro, media 5,59:1 e 6,03:1. Ou seja: o mapa mostrava com forca o
 * que ja passou e quase apagava o que falta andar, que e exatamente a metade
 * que o operador precisa ver.
 *
 * O halo antigo nao ajudava: ele era da MESMA COR da linha, a 0,11. Cor sobre
 * cor nao cria aresta — e por isso o ensaio do #294, que usa a mesma receita,
 * continua em 2,43:1 no tema claro. A aresta tem de ser NEUTRA e oposta ao
 * fundo, e e isso que `ROUTES_CASING` e.
 *
 *   ROUTES_CASING     aresta neutra por baixo, a cor do tema (nao da rota).
 *                     E ela que da contraste contra QUALQUER basemap: claro,
 *                     escuro, satelite.
 *   ROUTES_REMAINING  o nucleo, na cor do entregador, SOLIDO. Sem tracejado:
 *                     o buraco era 61% da tinta.
 *   ROUTES_FLOW       o tracejado, que sobrou com o unico trabalho que
 *                     sempre foi dele — dizer que a rota esta VIVA. Fino, na
 *                     cor neutra, por cima do nucleo: le como marca andando
 *                     pela linha, e nao como a linha inteira piscando.
 */
const ROUTES_CASING = "rd-routes-casing";
const ROUTES_REMAINING = "rd-routes-remaining";
const ROUTES_FLOW = "rd-routes-flow";
const ROUTES_STRAIGHT = "rd-routes-straight";
/*
 * O TRECHO QUE FALTA ESCORRE NO SENTIDO DA ENTREGA.
 *
 * O trecho JA PERCORRIDO ja encolhia sozinho (`line-trim-offset`, abaixo no
 * laco de veiculos). O que faltava era o outro lado: a parte restante ficava
 * parada, e uma rota parada nao diz para onde a entrega esta indo.
 *
 * Sao FASES PRE-CALCULADAS de `line-dasharray`, nao um calculo por quadro:
 * cada passo e `[traco, espaco, traco]` somando sempre 4.5 — o mesmo ritmo do
 * tracejado original `[1.75, 2.75]` —, entao o desenho nao muda, so a fase. A
 * fase anda UM passo por passo do laco (`MAP_LOOP_STEP_MS`, 8 por segundo, o
 * ritmo em que o olho ainda le fluxo), e so quando existe alguem EM ROTA NA
 * TELA: parado, ou fora da tela, nao ha escrita nenhuma.
 */
const ROUTE_FLOW_STEPS: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([0, 2.75, 1.75]),
  Object.freeze([0.35, 2.75, 1.4]),
  Object.freeze([0.7, 2.75, 1.05]),
  Object.freeze([1.05, 2.75, 0.7]),
  Object.freeze([1.4, 2.75, 0.35]),
  Object.freeze([1.75, 2.75, 0]),
]);
/** Fase de repouso: e o tracejado que `ensureRouteLayers` cria. */
const ROUTE_FLOW_REST: readonly number[] = Object.freeze([1.75, 2.75]);
/**
 * O TRACEJADO ESCORRE TRES VOLTAS E PARA (04/10/2026), para todo aparelho.
 *
 * O QUE CUSTAVA. Com alguem em rota na tela, a fase mudava 8 vezes por
 * segundo para sempre — e cada `setPaintProperty` e um repaint do mapa
 * INTEIRO no WebGL. Num MacBook Intel com Retina, o dono viu a GPU integrada
 * a 93-95% com a tela parada em Entregas. Um enfeite infinito nao diz nada
 * depois da terceira volta: o sentido da entrega ja foi lido.
 *
 * O QUE VALE AGORA. A cada vida do laco que NASCE de um fato (rota nova,
 * despacho, mudanca de estado, aba de volta — o effect do laco reroda por
 * eles), o tracejado escorre `ROUTE_FLOW_BURST_CYCLES` voltas inteiras e
 * volta a fase de repouso, que e o desenho original. Mexer a camera NAO
 * reacende: arrastar o mapa nao e noticia.
 */
const ROUTE_FLOW_BURST_CYCLES = 3;
const ROUTE_FLOW_BURST_STEPS = ROUTE_FLOW_BURST_CYCLES * ROUTE_FLOW_STEPS.length;
/**
 * Os eventos de camera que ligam/desligam a razao `camera` de
 * `data-map-busy` (lib/map-busy.ts) e suspendem/acordam o laco de rotas.
 */
const CAMERA_EVENTS = [
  "movestart",
  "moveend",
  "zoomstart",
  "zoomend",
  "idle",
] as const;
/*
 * OS PINOS LEVES (26/09/2026). Acima do teto de marcadores HTML, o destino e
 * um circulo na cor do estado com o numero da parada por cima, desenhado pelo
 * proprio GL: zero elementos, zero listeners, e o arraste nao paga nada por
 * ele. O clique chega por `queryRenderedFeatures` no clique do mapa.
 */
const PINS_LIGHT_SOURCE = "rd-pins-light";
const PINS_LIGHT_CIRCLE = "rd-pins-light-circle";
const PINS_LIGHT_LABEL = "rd-pins-light-label";
/** A borda branca do pino rico (`.rd-pin-drop`), no pino leve. */
const LIGHT_PIN_STROKE = "rgb(255, 255, 255)";
const PREVIEW_SOURCE = "rd-preview";
const PREVIEW_HALO = "rd-preview-halo";
const PREVIEW_LINE = "rd-preview-line";
const PREVIEW_FLOW = "rd-preview-flow";
/* O ENSAIO DE ROTA tem fonte e camada PROPRIAS, nunca as do preview: os dois
   podem existir ao mesmo tempo (o dono abre o ensaio com um planner aberto) e
   compartilhar a fonte faria um apagar o outro. */
const SIM_SOURCE = "rd-sim";
const SIM_HALO = "rd-sim-halo";
const SIM_LINE = "rd-sim-line";
/*
 * SELECIONAR UMA ROTA ACENDE ELA E ESMAECE AS OUTRAS.
 *
 * O realce e DATA-DRIVEN: cada feature de `ROUTES_SOURCE` carrega `selected`
 * e `muted` (0/1) e as camadas de halo/restante decidem opacidade e largura
 * por expressao `case`. Mudar a selecao e UM `setData` (as features ja sao
 * reescritas assim quando uma rota nasce ou morre), nunca N setPaintProperty
 * — e por quadro, nada. O trecho percorrido e uma camada POR veiculo (o
 * `line-trim-offset` do SDK 3.9 so aceita constante, entao nao da para
 * juntar num source so): la o esmaecer e um `setPaintProperty` por veiculo
 * cujo estado MUDOU, na troca de selecao, e zero fora dela.
 */
const TRAVELED_OPACITY = 0.98;
const TRAVELED_MUTED_OPACITY = 0.3;
/** `[selecionada, esmaecida, repouso]` para uma paint property da rota. */
function routeCase(selected: number, muted: number, rest: number): unknown[] {
  return [
    "case",
    ["==", ["get", "selected"], 1],
    selected,
    ["==", ["get", "muted"], 1],
    muted,
    rest,
  ];
}

// [lat, lng] (geo-sim) -> [lng, lat] (Mapbox GL).
const toLngLat = ([lat, lng]: [number, number]): LngLatLike => [lng, lat];

const emptyCollection = (): FeatureCollection => ({
  type: "FeatureCollection",
  features: [],
});

function lineFeature(
  coordinates: LngLatLike[],
  props: Record<string, string | number> = {},
): LineFeature {
  return {
    type: "Feature",
    geometry: { type: "LineString", coordinates },
    properties: props,
  };
}

// Circulo aproximado (poligono de N lados) em torno da origem, em [lng, lat].
// Correcao pela latitude para o raio horizontal nao esticar longe do equador.
function circleRing(
  lng: number,
  lat: number,
  radiusKm: number,
  steps = 72,
): LngLatLike[] {
  const earthKm = 6371;
  const latDelta = (radiusKm / earthKm) * (180 / Math.PI);
  const lngDelta = latDelta / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const ring: LngLatLike[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * 2 * Math.PI;
    ring.push([
      lng + lngDelta * Math.cos(theta),
      lat + latDelta * Math.sin(theta),
    ]);
  }
  return ring;
}

/** Um numero por OBJETO (identidade), para assinar geometria sem le-la. */
const objectIds = new WeakMap<object, number>();
let lastObjectId = 0;
function objectId(value: object): number {
  let id = objectIds.get(value);
  if (id === undefined) {
    lastObjectId += 1;
    id = lastObjectId;
    objectIds.set(value, id);
  }
  return id;
}

function readThemeAttribute(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}

/** A preferencia de movimento do SISTEMA, lida na hora (o effect a observa). */
function readReducedMotionMedia(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A ARESTA NEUTRA DA ROTA, por tema.
 *
 * Nao e a cor da rota nem a cor da marca: e o OPOSTO DO FUNDO. No tema claro o
 * basemap e claro, entao a aresta e tinta; no escuro e papel. Uma so cor nao
 * serve para os dois, e foi essa a falha do halo antigo — ele copiava a cor da
 * linha e por isso desaparecia junto com ela.
 *
 * `rgba()` e nao hex de proposito: a catraca de adocao de tokens
 * (`scripts/check-token-adoption.mjs`) conta literais `#rrggbb` em TSX, e o
 * teto de `components/delivery` e 13 e nao pode subir. Um token CSS tambem nao
 * serviria aqui sem `getComputedStyle` por quadro — e a aresta precisa existir
 * antes do primeiro quadro, dentro do Mapbox, que nao le CSS.
 *
 * O ALFA ESTA NA CAMADA, nao aqui: `line-opacity` decide selecionada,
 * esmaecida e repouso por expressao, e uma cor ja com alfa multiplicaria os
 * dois. Aqui so mora o TOM.
 */
const casingColorFor = (theme: "dark" | "light") =>
  theme === "dark" ? "rgb(246, 243, 238)" : "rgb(24, 21, 19)";

const lightPresetFor = (theme: "dark" | "light") =>
  theme === "dark" ? "night" : "day";

/**
 * Config do basemap por tipo de mapa. Foco: theme "faded" (basemap dessaturado
 * de fabrica — a camada operacional salta) + sem POI/transito. A perspectiva
 * 3D e uma escolha independente e explicita. Satelite nao
 * suporta theme/3D (doc do Standard Satellite); os demais toggles valem.
 *
 * `lite` (modo leve, 26/09/2026): predios 3D e rotulos secundarios (POI,
 * transito) saem por `setConfigProperty` — o estilo Standard permite isso
 * sem recriar o mapa. A camera (pitch) NAO muda: e do operador.
 */
function applyMapKindConfig(
  target: MapboxMap,
  kind: MapKind,
  perspective: DeliveryMapPerspective,
  lite = false,
): void {
  // GL JS 3.9 reavalia as dependencias ate quando recebe o mesmo valor.
  // Ler a configuracao do estilo vigente tambem cobre style.load/context restore
  // sem um cache local que pudesse esconder uma escrita recusada pelo SDK.
  const setConfig = (name: string, value: string | boolean) => {
    if (target.getConfigProperty?.("basemap", name) !== value)
      target.setConfigProperty("basemap", name, value);
  };
  try {
    setConfig("lightPreset", lightPresetFor(readThemeAttribute()));
    if (kind !== "satellite") {
      setConfig("theme", kind === "focus" ? "faded" : "default");
      setConfig("show3dObjects", perspective === "tilted" && !lite);
    }
    setConfig("showPointOfInterestLabels", kind === "operational" && !lite);
    setConfig("showTransitLabels", kind === "operational" && !lite);
  } catch {
    // estilo em transicao; o proximo style.load/effect reaplica.
  }
  try {
    applyAddressNumberLabels(target, readThemeAttribute() === "dark");
  } catch {
    // An unavailable optional house-number layer must not prevent night mode.
    // The full address remains visible on the selected destination.
  }
}

// Renderiza markup CONFIAVEL (gerado pelos builders internos deliveryPinHtml/
// rd-veh, que ja passam TODO dado do usuario por escapeHtml) dentro de um
// elemento. Usa Range.createContextualFragment em vez dos sinks de HTML crus
// proibidos pela regra no-untrusted-html-sinks, mantendo exatamente o mesmo
// resultado. Nunca chamar com conteudo de terceiros sem escape.
function renderTrustedMarkup(target: HTMLElement, markup: string): void {
  const range = document.createRange();
  range.selectNodeContents(target);
  target.replaceChildren(range.createContextualFragment(markup));
}

// Marcador HTML sobre o GL: reutiliza o MESMO markup do fallback (rd-pin/rd-veh)
// dentro de um mapboxgl.Marker, com tooltip por hover (CSS rd-mbx-tip). A Mapbox
// posiciona o elemento pelo ancora; nao aplicamos transform manual.
function createMarker(
  gl: MapboxGL,
  map: MapboxMap,
  options: {
    lng: number;
    lat: number;
    html: string;
    anchor: string;
    interactive: boolean;
    label?: string;
    tipHtml?: string;
    onPress?: () => void;
    bounds?: ViewportBounds | null;
    keepVisible?: boolean;
    /** Pino que chegou DEPOIS do enquadramento inicial: cai ao montar. */
    enter?: boolean;
  },
): MarkerHandle {
  const root = document.createElement("div");
  root.className = `rd-mbx-marker ${options.interactive ? "is-interactive" : "is-static"}`;
  const content = document.createElement("div");
  content.className = "rd-mbx-content";
  renderTrustedMarkup(content, options.html);
  root.appendChild(content);
  // Elemento girado pelo bearing, cacheado na criacao/setHtml — o loop de
  // animacao NUNCA consulta o DOM.
  let vehicleEl = content.querySelector<HTMLElement>(".rd-veh");
  let colorEl = content.firstElementChild as HTMLElement | null;
  let lastHtml = options.html;
  let lastLabel = options.label;
  let lastTip: string | undefined;
  let tip: HTMLSpanElement | null = null;
  const setTip = (html: string) => {
    if (lastTip === html) return;
    if (!tip) {
      tip = document.createElement("span");
      tip.className = "rd-mbx-tip";
      root.appendChild(tip);
    }
    renderTrustedMarkup(tip, html);
    lastTip = html;
  };
  if (options.label) {
    root.setAttribute("aria-label", options.label);
    root.setAttribute("title", options.label);
  }
  if (options.tipHtml) setTip(options.tipHtml);
  if (options.interactive) {
    root.setAttribute("role", "button");
    root.tabIndex = 0;
    const press = options.onPress;
    if (press) {
      root.addEventListener("click", (event) => {
        event.stopPropagation();
        press();
      });
      root.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          press();
        }
      });
    }
  } else {
    root.setAttribute("aria-hidden", "true");
  }
  let lng = options.lng;
  let lat = options.lat;
  let visible =
    options.keepVisible || withinViewport(lng, lat, options.bounds ?? null);
  let moving = false;
  let parked = false;
  let selected = false;
  let bearing = "";
  const marker = new gl.Marker({
    element: root,
    anchor: options.anchor,
  }).setLngLat([options.lng, options.lat]);
  if (visible) marker.addTo(map);
  // Movimentos de UMA vez em andamento (classe -> quem a tira). `detach`
  // limpa todos ao tirar o marcador do DOM: sem isso a classe ficava presa
  // no elemento solto, a animacao nao rodava, `animationend` nunca chegava e
  // o burst tocava minutos depois, no arraste que trazia o pino de volta.
  const pendingFlashes = new Map<string, (event: Event) => void>();
  const clearFlash = (className: string) => {
    const done = pendingFlashes.get(className);
    if (!done) return;
    pendingFlashes.delete(className);
    root.removeEventListener("animationend", done);
    root.removeEventListener("animationcancel", done);
    root.classList.remove(className);
  };
  const flash = (className: string, animationName: string) => {
    // Fora do DOM (syncVisibility tirou o ponto da tela) a animacao nao
    // roda: nao ha o que acender, e a classe presa tocaria depois.
    if (!root.isConnected) return;
    if (root.classList.contains(className)) return;
    root.classList.add(className);
    // `animationend` de pseudo-elemento chega ao dono e sobe ate a raiz;
    // o nome filtra os outros movimentos do marcador (sinal, chegada). O
    // `animationcancel` cobre o marcador removido no meio do movimento.
    const done = (event: Event) => {
      if ((event as AnimationEvent).animationName !== animationName) return;
      clearFlash(className);
    };
    pendingFlashes.set(className, done);
    root.addEventListener("animationend", done);
    root.addEventListener("animationcancel", done);
  };
  const detach = () => {
    for (const className of [...pendingFlashes.keys()]) clearFlash(className);
    marker.remove();
  };
  // So quem ja esta na tela cai: um pino criado fora da viewport cairia
  // depois, no meio de um arraste, sem motivo visivel.
  if (options.enter && visible) flash("is-new", "rd-pin-drop");
  return {
    marker,
    root,
    setLngLat: (nextLng, nextLat) => {
      if (lng === nextLng && lat === nextLat) return;
      lng = nextLng;
      lat = nextLat;
      marker.setLngLat([lng, lat]);
    },
    syncVisibility: (bounds, keepVisible, focused) => {
      const nextVisible =
        keepVisible ||
        (focused !== null && root.contains(focused)) ||
        withinViewport(lng, lat, bounds);
      if (nextVisible === visible) return;
      visible = nextVisible;
      if (visible) marker.addTo(map);
      else detach();
    },
    hide: () => {
      if (!visible) return;
      visible = false;
      detach();
    },
    setMoving: (nextMoving) => {
      if (moving === nextMoving) return;
      moving = nextMoving;
      root.classList.toggle("is-moving", moving);
    },
    setParked: (parkedForMs) => {
      const nextParked = parkedForMs !== null;
      if (parked === nextParked) return;
      parked = nextParked;
      // A folha le `--rd-parked-for` para descontar o tempo ja parado do
      // minuto de espera (`animation-delay: calc(60s - var(--rd-parked-for))`):
      // quem ja esta ha dois minutos na porta respira de imediato.
      if (parkedForMs !== null) {
        root.style.setProperty(
          "--rd-parked-for",
          `${Math.max(0, Math.round(parkedForMs))}ms`,
        );
      } else {
        root.style.removeProperty("--rd-parked-for");
      }
      root.classList.toggle("is-parked", parked);
    },
    setHtml: (html) => {
      if (html === lastHtml) return;
      renderTrustedMarkup(content, html);
      lastHtml = html;
      vehicleEl = content.querySelector<HTMLElement>(".rd-veh");
      colorEl = content.firstElementChild as HTMLElement | null;
      bearing = "";
      // O markup novo nasce sem a classe: a selecao vigente volta com ele.
      if (selected)
        content.querySelector(".rd-pin-drop")?.classList.add("rd-pin-sel");
    },
    setColor: (color) => {
      if (colorEl?.style.getPropertyValue("--rd") !== color)
        colorEl?.style.setProperty("--rd", color);
    },
    // So escreve rumo NOVO (V3-PER07, incremento 7): o reconcile de um
    // pagamento ou de um tema reaplica a pose de toda moto ao vivo
    // (`gpsMotion.refresh`), e o mesmo `--bearing` reescrito era estilo
    // tocado em todas elas por um evento que nao era delas. O markup novo
    // (`setHtml`) zera o valor lembrado: o elemento novo recebe o rumo.
    setBearing: (deg) => {
      const value = `${deg}deg`;
      if (value === bearing) return;
      bearing = value;
      vehicleEl?.style.setProperty("--bearing", value);
    },
    setLabel: (label) => {
      if (lastLabel === label) return;
      root.setAttribute("aria-label", label);
      root.setAttribute("title", label);
      lastLabel = label;
    },
    setTip,
    setTipOpen: (open) => tip?.classList.toggle("is-open", open),
    flash,
    // So a TRANSICAO escreve (como `setMoving`): o reconcile de cada batida
    // de GPS passa por todos os pinos ricos, e uma consulta ao DOM mais um
    // `toggle` por pino, sem nada mudar, e trabalho que nao aparece na tela.
    setSelected: (nextSelected) => {
      if (selected === nextSelected) return;
      selected = nextSelected;
      content
        .querySelector(".rd-pin-drop")
        ?.classList.toggle("rd-pin-sel", selected);
    },
    destroy: () => {
      detach();
    },
  };
}

function lineLayer(
  id: string,
  source: string,
  color: string,
  width: number,
  opacity: number,
  extras: { dash?: number[]; filter?: unknown[] } = {},
): LayerSpec {
  const paint: Record<string, unknown> = {
    "line-color": color,
    "line-width": width,
    "line-opacity": opacity,
  };
  if (extras.dash) paint["line-dasharray"] = extras.dash;
  const layer: LayerSpec = {
    id,
    type: "line",
    source,
    layout: { "line-cap": "round", "line-join": "round" },
    paint,
  };
  if (extras.filter) layer.filter = extras.filter;
  return layer;
}

function removeVehicleEntry(map: MapboxMap, entry: VehicleEntry) {
  entry.marker.destroy();
  for (const layerId of entry.layerIds) {
    if (map.getLayer(layerId)) map.removeLayer(layerId);
  }
  if (map.getSource(entry.baseSourceId)) map.removeSource(entry.baseSourceId);
}

/** Gradiente uniforme: habilita line-trim-offset sem alterar a cor da linha. */
function uniformGradient(color: string): unknown[] {
  return ["interpolate", ["linear"], ["line-progress"], 0, color, 1, color];
}

/**
 * UMA FEATURE POR CORRIDA, nao por entrega — e e por isso que o traco deixou
 * de aparecer em duplicata.
 *
 * Cada corrida entra com o caminho JA ENCADEADO por `planRuns` (loja -> p1 ->
 * p2, e -> loja quando a volta esta no ar). Antes daqui saia uma linha por
 * entrega, cada uma partindo da loja: duas entregas do mesmo entregador
 * desenhavam duas rotas azuis sobrepostas saindo do mesmo ponto.
 *
 * `focusRunId` e a CORRIDA da entrega selecionada: selecionar a segunda
 * parada acende a corrida inteira, porque a linha e uma so. O realce continua
 * por expressao (`selected`/`muted` nas features) — um `setData`, nunca N
 * `setPaintProperty`, e nada por quadro.
 */
function routesCollection(
  runs: RunLineRegistry,
  focusRunId: string | null,
): FeatureCollection {
  const features: GeoFeature[] = [];
  for (const [id, run] of runs) {
    // A selecionada em detalhe CHEIO; as outras no nivel do zoom. A poda e
    // do desenho: o plano (`planRuns`) continua inteiro, com todas as paradas.
    const level = id === focusRunId ? ROUTE_DETAIL_FULL : runs.level;
    const line = run.lineAt(level);
    if (line.length >= 2) {
      features.push(
        lineFeature(line, {
          runId: id,
          selected: id === focusRunId ? 1 : 0,
          muted: focusRunId !== null && id !== focusRunId ? 1 : 0,
        }),
      );
    }
    // O trecho em linha reta vai para a MESMA fonte, marcado: as camadas de
    // rua o filtram fora e a camada pontilhada so desenha ele (D5).
    for (const segment of run.straight) {
      features.push(lineFeature(segment, { runId: id, straight: 1 }));
    }
  }
  return { type: "FeatureCollection", features };
}

/** A colecao dos pinos LEVES: um ponto por destino fora do teto de ricos. */
function lightPinsCollection(records: readonly PinRecord[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: records.map((record) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [record.lng, record.lat] },
      properties: {
        id: record.id,
        status: record.status,
        label: record.labelText,
        waiting: record.waitingLong ? 1 : 0,
      },
    })),
  };
}

export const MapboxDeliveryMap = memo(
  forwardRef<MapboxDeliveryMapHandle, MapboxDeliveryMapProps>(
    function MapboxDeliveryMap(
      {
        token,
        origin,
        zones,
        maxKm,
        deliveries,
        runs,
        couriers,
        courierColor,
        selectedId,
        onSelect,
        onClearSelection,
        showDelivered,
        showZones,
        previewGeometry,
        simRoute,
        planningActive,
        mapKind,
        perspective = "flat",
        clockOffsetMs,
        simSpeed,
        reduceMotion: reduceMotionProp,
        frame,
        onFail,
        reachability = null,
        qualityMode = "auto",
        onEffectiveQualityChange,
      },
      ref,
    ) {
      const { t } = useTranslation();
      const diag = mapDiagnostics();
      const hostRef = useRef<HTMLDivElement | null>(null);
      const [gl, setGl] = useState<MapboxGL | null>(null);
      const [map, setMap] = useState<MapboxMap | null>(null);
      const liveMapRef = useRef<MapboxMap | null>(null);
      const [styleReady, setStyleReady] = useState(false);
      const [styleEpoch, setStyleEpoch] = useState(0);
      const [vehicleEpoch, setVehicleEpoch] = useState(0);
      /**
       * Sobe quando o contexto WebGL morreu e nao voltou: o effect do Map
       * recria a instancia (mesma camera). E a UNICA razao, alem da loja
       * mudar de lugar, para um segundo `new gl.Map` nesta montagem.
       */
      const [mapEpoch, setMapEpoch] = useState(0);
      const [surfaceVisible, setSurfaceVisible] = useState(true);
      const [loadFailed, setLoadFailed] = useState(false);
      const [mapAccessDenied, setMapAccessDenied] = useState(false);
      const [theme, setTheme] = useState<"dark" | "light">(readThemeAttribute);
      const [paintWriter] = useState(createMapPaintWriter);
      // A media query do sistema, observada ao vivo; o prop do pai OU ela.
      const [reducedByMedia, setReducedByMedia] = useState(
        readReducedMotionMedia,
      );
      const reduceMotion = reduceMotionProp || reducedByMedia;
      /**
       * O MODO EFETIVO de qualidade. Nasce da preferencia ('lite' explicito
       * nasce leve) ou do aparelho (04/10/2026: 'auto' num Mac Intel, com
       * `data-ros-power="lite"`, ja nasce leve — o contexto WebGL e o MSAA
       * sao decididos na criacao do Map e nao trocam depois; 18/10/2026:
       * 'auto' num aparelho que se anuncia modesto tambem, pelo mesmo piso,
       * ver lib/modest-hardware.ts); depois quem o move e o medidor, em
       * 'auto'.
       */
      const [modestAtMount] = useState(looksLikeModestHardware);
      const [quality, setQuality] = useState<EffectiveMapQuality>(() =>
        qualityMode === "lite" ||
        (qualityMode === "auto" && (isLowPowerMode() || modestAtMount))
          ? "lite"
          : "full",
      );
      const lite = quality === "lite";
      const liteRef = useRef(lite);
      liteRef.current = lite;
      const qualityMeter = useRef<MapQualityMeter | null>(null);
      const qualityModeRef = useRef(qualityMode);
      qualityModeRef.current = qualityMode;
      const onQualityChangeRef = useRef(onEffectiveQualityChange);
      /**
       * O nivel de detalhe do zoom vigente (ver `routeDetailLevel`). Estado,
       * e nao ref, de proposito: e a troca dele que faz o effect de selecao
       * reescrever a colecao de rotas — um `setData` por nivel, do cache.
       */
      const [detailLevel, setDetailLevel] = useState(ROUTE_DETAIL_MIN_LEVEL);
      const detailLevelRef = useRef(detailLevel);
      detailLevelRef.current = detailLevel;
      /**
       * Os pinos LEVES, para a lista textual (teclado e leitor de tela). Num
       * armazem, e nao em estado do motor: ver `createLightPinsStore`.
       */
      const [lightPinsStore] = useState(createLightPinsStore);

      const originShape = useRef<{
        signature: string;
        marker: MarkerHandle;
      } | null>(null);
      /** Os pinos RICOS (HTML) vivos — nunca mais que `MAX_RICH_MARKERS`. */
      const pinMarkers = useRef<Map<string, MarkerHandle>>(new Map());
      const pinSignatures = useRef<Map<string, string>>(new Map());
      /** TODOS os destinos do snapshot, ricos ou leves, como o reconcile os viu. */
      const pinData = useRef<Map<string, PinRecord>>(new Map());
      /** Assinatura do que esta escrito em PINS_LIGHT_SOURCE. */
      const lightWritten = useRef("");
      const vehicles = useRef<Map<string, VehicleEntry>>(new Map());
      /** As linhas encadeadas por corrida, na ordem em que foram escritas. */
      const runLines = useRef<RunLineRegistry>(new RunLineRegistry());
      /** Geometria simplificada por (assinatura da corrida, nivel). */
      const routeCache = useRef<RouteGeometryCache<LngLatLike[]>>(
        createRouteGeometryCache(),
      );
      /** Assinatura geometrica de ROUTES_SOURCE; cores pertencem a pintura. */
      const routesWritten = useRef("");
      /** O nivel de detalhe com que ROUTES_SOURCE foi escrito por ultimo. */
      const routeLevelWritten = useRef(ROUTE_DETAIL_MIN_LEVEL);
      /**
       * O ENTREGADOR ONDE ELE ESTA, por id de entregador.
       *
       * So se move entre posicoes confirmadas pelo servidor, num burst curto.
       * Sem nova amostra ele para; o relogio da simulacao nunca o toca.
       */
      const liveMarkers = useRef<Map<string, MarkerHandle>>(new Map());
      const liveSignatures = useRef<Map<string, string>>(new Map());
      const gpsMotion = useRef<ReturnType<
        typeof createCourierGpsMotion
      > | null>(null);
      const gpsMotionPreferences = useRef({ reduceMotion, surfaceVisible });
      gpsMotionPreferences.current = { reduceMotion, surfaceVisible };
      /** Ultima fase escrita no tracejado; -1 = em repouso. */
      const routeFlowStep = useRef(-1);
      /**
       * A rajada do tracejado (`ROUTE_FLOW_BURST_STEPS`): quantas fases ainda
       * escorrem, e para qual conjunto de rotas em andamento ela foi acesa.
       * Ref da montagem, e nao variavel do laco, porque o laco renasce por
       * motivos que nao sao noticia (tema, relogio, cadastro de entregadores,
       * aba de volta); so uma assinatura de movimento NOVA reacende.
       */
      const routeFlowBurst = useRef({ signature: "", stepsLeft: 0 });
      const lastZonesSignature = useRef("");
      const previewFitSignature = useRef("");
      const initialFitDone = useRef(false);
      const lastCameraSelection = useRef<string | null>(null);
      const lastCameraFrame = useRef("");
      /**
       * A CORRIDA gravada como selecionada nas features de ROUTES_SOURCE (ver
       * routesCollection). E corrida, nao entrega: a linha e uma so.
       */
      const routesFocusWritten = useRef<string | null>(null);
      const viewportBounds = useRef<ViewportBounds | null>(null);
      /**
       * Os ids do snapshot ANTERIOR e o `showDelivered` que o produziu. "Pino
       * novo cai" so vale para id ausente no snapshot anterior da MESMA
       * camada: ligar o historico (showDelivered) traz todas as entregues do
       * dia de uma vez, e elas nao sao novidade — sao a camada acendendo.
       */
      const prevSnapshotIds = useRef<{
        ids: Set<string>;
        showDelivered: boolean;
      } | null>(null);
      const animationLoop = useRef<ReturnType<
        typeof createMapAnimationLoop
      > | null>(null);
      const animationHasFrames = useRef(false);
      /**
       * Camera em transicao (movestart -> moveend/idle). Enquanto e verdade o
       * laco de rotas fica suspenso e o vidro sem blur (`data-map-busy`): o
       * arraste ja repinta o WebGL a cada quadro, e nada do laco precisa
       * competir com ele. `refreshMarkerVisibility` nao acorda o laco no
       * meio do arraste; `moveend` acorda.
       */
      const cameraMoving = useRef(false);
      /**
       * O GESTO DO OPERADOR (V2-M12): o SDK marca arraste, pinca e roda com
       * `originalEvent`; a animacao do proprio painel vem sem ele. Enquanto
       * ele dura, a moldura nova (inspetor abrindo/fechando) nao move a
       * camera por baixo do dedo.
       */
      const userGesture = useRef(false);
      /** Escreve `data-map-busy` na raiz `.rd-page` (ver lib/map-busy.ts). */
      const busyFlag = useRef<MapBusyFlag | null>(null);
      const selectedIdRef = useRef(selectedId);
      const previewDataSignature = useRef("");
      const simDataSignature = useRef("");
      const simMarker = useRef<MarkerHandle | null>(null);
      const clockOffsetRef = useRef(clockOffsetMs);
      const simSpeedRef = useRef(simSpeed);
      const frameRef = useRef(frame);
      /*
       * O TAMANHO DO HOST VEM DO OBSERVADOR (19/10/2026), nao de
       * `clientWidth` na hora do enquadramento. O enquadramento roda logo
       * depois de o reconcile pendurar dezenas de marcadores no DOM, e ler o
       * tamanho ali obrigava o navegador a refazer o layout da pagina inteira
       * (doca incluida) no meio do script — ~86 ms no celular simulado, no
       * caminho do primeiro pino. O ResizeObserver abaixo ja le o host quando
       * o layout esta fresco; `-1` (ainda nao observado) cai na leitura antiga.
       */
      const hostSize = useRef({ width: -1, height: -1 });
      // O padding do enquadramento: a moldura mais um respiro, se couber.
      const fitPadding = (inner: number) =>
        framePadding(
          frameRef.current,
          hostSize.current.width >= 0
            ? hostSize.current
            : {
                width: hostRef.current?.clientWidth ?? 0,
                height: hostRef.current?.clientHeight ?? 0,
              },
          inner,
        );
      const onSelectRef = useRef(onSelect);
      const clearSelectionRef = useRef({ onClearSelection, planningActive });
      const mapKindRef = useRef(mapKind);
      const perspectiveRef = useRef(perspective);
      const appliedPerspective = useRef<{
        map: MapboxMap;
        perspective: DeliveryMapPerspective;
      } | null>(null);
      const activeStyleRef = useRef(MAP_KIND_STYLE[mapKind]);
      const lastReachSignature = useRef("");
      // F13(a): a desistencia derruba o motor por toda a vida desta montagem —
      // a volta ao Mapbox e por ACAO EXPLICITA do operador (o pai ganha um botao
      // de retry em outra frente), nunca por refetch: uma CDN intermitente nao
      // pode ficar trocando o motor debaixo do dedo do operador no meio do
      // despacho. E os prazos que levam ate aqui nao correm as escuras — aba
      // oculta ou host 0x0 pausam o relogio (ver arm() no effect do Map).
      const failedRef = useRef(false);
      const onFailRef = useRef(onFail);
      /** Recriacoes por contexto WebGL perdido nesta montagem (teto: 2). */
      const recoveryAttempts = useRef(0);
      /** A camera do Map que morreu, para o substituto nascer no mesmo lugar. */
      const recoveryCamera = useRef<{
        center: LngLatLike;
        zoom: number;
        pitch: number;
        bearing: number;
      } | null>(null);
      useEffect(() => {
        clockOffsetRef.current = clockOffsetMs;
      }, [clockOffsetMs]);
      useEffect(() => {
        onQualityChangeRef.current = onEffectiveQualityChange;
      }, [onEffectiveQualityChange]);
      useEffect(() => {
        simSpeedRef.current = simSpeed;
      }, [simSpeed]);
      useEffect(() => {
        frameRef.current = frame;
      }, [frame]);
      useEffect(() => {
        onSelectRef.current = onSelect;
      }, [onSelect]);
      useEffect(() => {
        clearSelectionRef.current = { onClearSelection, planningActive };
      }, [onClearSelection, planningActive]);
      useEffect(() => {
        selectedIdRef.current = selectedId;
      }, [selectedId]);
      useEffect(() => {
        mapKindRef.current = mapKind;
      }, [mapKind]);
      useEffect(() => {
        perspectiveRef.current = perspective;
      }, [perspective]);
      useEffect(() => {
        onFailRef.current = onFail;
      }, [onFail]);

      const giveUp = useCallback(() => {
        if (failedRef.current) return;
        failedRef.current = true;
        setLoadFailed(true);
        onFailRef.current?.();
      }, []);

      const originLat = origin.lat;
      const originLng = origin.lng;

      /*
       * AS CORRIDAS DO INSTANTANEO — montadas UMA vez por snapshot.
       *
       * O reconcile, a assinatura do laco e o realce da selecao leem daqui: se
       * cada um montasse a corrida por conta propria, a parada da vez podia ser
       * uma no traco e outra na moto, que e como duas motos voltam a aparecer.
       * O ponto da loja entra porque a perna sem geometria e um risco reto —
       * e ele so tem de onde sair com a loja (na primeira) ou com a parada
       * anterior (nas demais).
       */
      const runPlan = useMemo(
        () => planRuns(deliveries, { lat: originLat, lng: originLng }, runs),
        [deliveries, originLat, originLng, runs],
      );

      // Carrega o script/CSS do CDN uma unica vez (Promise cacheada no loader).
      useEffect(() => {
        let disposed = false;
        // F13(a): a fase do script tambem tem prazo. Num proxy que aceita a
        // conexao e nunca responde, o <script> fica pendurado por minutos sem
        // disparar onerror — 10 s sem resolver nem rejeitar e desistencia (o
        // loader limpa o cache na rejeicao; a volta e por acao explicita do
        // operador, via retry do pai).
        const scriptDeadline = window.setTimeout(() => {
          if (!disposed) giveUp();
        }, 10_000);
        loadMapboxGl(token).then(
          (loaded) => {
            window.clearTimeout(scriptDeadline);
            if (disposed || failedRef.current) return;
            setGl(loaded);
          },
          () => {
            window.clearTimeout(scriptDeadline);
            if (!disposed) giveUp();
          },
        );
        return () => {
          disposed = true;
          window.clearTimeout(scriptDeadline);
        };
      }, [token, giveUp]);

      // Mesmo gatilho de tema que invalida o cache da deliveryPalette.
      useEffect(() => {
        const observer = new MutationObserver(() =>
          setTheme(readThemeAttribute()),
        );
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-theme"],
        });
        return () => observer.disconnect();
      }, []);

      // A preferencia de movimento do sistema, ao vivo: o operador liga
      // "reduzir movimento" com o mapa aberto e a animacao para na hora.
      useEffect(() => {
        if (typeof window.matchMedia !== "function") return;
        const preference = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        );
        const sync = () => setReducedByMedia(preference.matches);
        sync();
        preference.addEventListener("change", sync);
        return () => preference.removeEventListener("change", sync);
      }, []);

      /*
       * O MEDIDOR DE QUALIDADE vive a montagem inteira (nao morre com o Map:
       * um contexto recriado herda o veredito). O laco de rotas alimenta os
       * passos; o observador de tarefas longas do navegador, quando existe,
       * alimenta o resto. Cada transicao do modo efetivo vira estado aqui e
       * aviso ao pai.
       */
      useEffect(() => {
        // A preferencia inicial vem por ref (a vigente no nascimento); as
        // seguintes entram pelo effect abaixo, sem recriar o medidor.
        const meter = createMapQualityMeter({
          preference: qualityModeRef.current,
          // O Mac Intel (modo leve do painel) e piso de 'auto' — ver
          // `deviceLite` em lib/map-quality.ts.
          // 18/10/2026: o aparelho que se anuncia modesto (pouca memoria)
          // entra no mesmo piso — ver lib/modest-hardware.ts.
          deviceLite: isLowPowerMode() || modestAtMount,
          onChange: (mode, reason) => {
            setQuality(mode);
            diag.setQuality(mode);
            diag.note(`quality:${mode}:${reason}`);
            onQualityChangeRef.current?.(mode, reason);
          },
        });
        qualityMeter.current = meter;
        const stopLongTasks = observeLongTasks((durationMs, nowMs) =>
          meter.recordLongTask(durationMs, nowMs),
        );
        // O dono troca o modo do aparelho nas Configuracoes com o mapa aberto:
        // o piso acompanha sem recriar nada.
        const powerObserver = new MutationObserver(() =>
          meter.setDeviceLite(isLowPowerMode() || modestAtMount),
        );
        powerObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-ros-power"],
        });
        return () => {
          powerObserver.disconnect();
          stopLongTasks();
          meter.dispose();
          if (qualityMeter.current === meter) qualityMeter.current = null;
        };
      }, [diag, modestAtMount]);
      useEffect(() => {
        qualityMeter.current?.setPreference(qualityMode);
      }, [qualityMode]);

      // Cria o Map UMA vez (o tema nao recria — trocamos so o lightPreset).
      useEffect(() => {
        const host = hostRef.current;
        if (!gl || !host) return;
        const mountedPinMarkers = pinMarkers.current;
        const mountedPinSignatures = pinSignatures.current;
        const mountedPinData = pinData.current;
        const mountedVehicles = vehicles.current;
        const mountedRunLines = runLines.current;
        const mountedRouteCache = routeCache.current;
        const mountedLiveMarkers = liveMarkers.current;
        const mountedLiveSignatures = liveSignatures.current;
        const canvas = document.createElement("div");
        canvas.className = "rd-mbx-canvas";
        host.appendChild(canvas);
        // Depois de um contexto WebGL perdido o substituto nasce onde o
        // anterior estava: a camera e do operador, nao da recriacao.
        const resumed = recoveryCamera.current;
        recoveryCamera.current = null;
        /*
         * SEM WEBGL, O MAPA SIMPLES (Entregas V3, incremento 7 — V3-PER08).
         * O GL JS lanca no construtor quando nao ha contexto ("Failed to
         * initialize WebGL": GPU bloqueada, driver na lista negra, aceleracao
         * desligada). A excecao subia do efeito ate a fronteira do motor, e a
         * Central mostrava "Mapa indisponivel" — o Leaflet, que nao precisa de
         * WebGL, nunca era tentado. Agora e a mesma desistencia de um SDK que
         * nao carrega: UMA vez, e a volta e do operador.
         */
        /*
         * O CONTEXTO WEBGL E A PROJECAO NASCEM COM O MAP (04/10/2026) e nao
         * trocam depois — por isso sao decididos aqui, com o modo leve
         * vigente na criacao:
         *  - MSAA (`antialias`) so onde ele compensa: tela comum (1x) e
         *    aparelho que nao e leve. Em tela Retina (2x) sao 4 amostras de
         *    4x mais pixels por quadro para suavizar uma aresta que ja tem
         *    meio pixel de largura; e numa GPU Intel o proprio Chromium
         *    marca "MSAA is slow" (workaround `msaa_is_slow`, visto no
         *    brave://gpu do dono). Linhas, rotulos e poligonos do Mapbox tem
         *    suavizacao propria no shader e nao dependem do MSAA; o que ele
         *    suaviza e a aresta dos predios 3D, que so aparecem inclinado.
         *  - PROJECAO: sempre `mercator` (18/10/2026; antes, so no modo
         *    leve). O globo so difere abaixo do zoom ~6 (o mapa abre no 13 e
         *    a loja limita o enquadramento), mas mantem o caminho de
         *    transicao e a atmosfera em todo quadro — custo sem nada na tela
         *    de quem despacha. Ver `MAP_PROJECTION`.
         *  - A GPU de alto desempenho no Mac e pedida no carregador
         *    (`preferHighPerformanceGpuOnMac`), por ser atributo do contexto
         *    que o GL JS monta sozinho.
         */
        const liteAtBirth = liteRef.current;
        const msaa = !liteAtBirth && readMapDevicePixelRatio() < 2;
        let created: MapboxMap;
        try {
          created = new gl.Map({
            container: canvas,
            style: activeStyleRef.current,
            center: resumed?.center ?? [originLng, originLat],
            zoom: resumed?.zoom ?? 13,
            pitch:
              resumed?.pitch ?? (perspectiveRef.current === "tilted" ? 48 : 0),
            bearing: resumed?.bearing ?? 0,
            projection: MAP_PROJECTION,
            attributionControl: { compact: true },
            antialias: msaa,
            // O SDK desenha por dados/gestos; nunca pede quadros de depuracao.
            repaint: false,
            logoPosition: "bottom-right",
            // Cross-fade curto dos tiles: percebido como carregamento mais rapido.
            fadeDuration: 150,
          });
        } catch {
          canvas.remove();
          diag.note("map:construct-failed");
          giveUp();
          return;
        }
        diag.count("mapCreated");
        const disposeFieldProbe = loadMapFieldProbe({ enabled: diag.enabled, host, events: created, engine: "mapbox", quality: () => liteRef.current ? "lite" : "full" });
        diag.note(resumed ? "map:recreated-after-context-loss" : "map:created");
        // O enquadramento inicial ja aconteceu na vida anterior deste mapa.
        if (resumed) initialFitDone.current = true;
        liveMapRef.current = created;
        setMapAccessDenied(false);
        /*
         * CONTEXTO WEBGL PERDIDO. O GL JS restaura sozinho quando o navegador
         * devolve o contexto (`webglcontextrestored`); o que este motor cobre
         * e o contexto que NAO volta dentro da carencia: recria o Map (no
         * maximo `MAX_CONTEXT_RECOVERIES` vezes) e, esgotado o teto, desiste
         * uma vez so — o pai troca de motor e nao volta por conta propria.
         */
        const contextLoss = { timer: 0 };
        const onContextLost = () => {
          if (liveMapRef.current !== created) return;
          diag.note("webgl:context-lost");
          window.clearTimeout(contextLoss.timer);
          contextLoss.timer = window.setTimeout(() => {
            contextLoss.timer = 0;
            if (liveMapRef.current !== created || failedRef.current) return;
            if (recoveryAttempts.current >= MAX_CONTEXT_RECOVERIES) {
              diag.note("webgl:gave-up");
              giveUp();
              return;
            }
            recoveryAttempts.current += 1;
            const center = created.getCenter();
            recoveryCamera.current = {
              center: [center.lng, center.lat],
              zoom: created.getZoom(),
              pitch: created.getPitch(),
              bearing: created.getBearing(),
            };
            setMapEpoch((epoch) => epoch + 1);
          }, CONTEXT_RESTORE_GRACE_MS);
        };
        const onContextRestored = () => {
          window.clearTimeout(contextLoss.timer);
          contextLoss.timer = 0;
          diag.note("webgl:context-restored");
          paintWriter.clear();
          applyMapKindConfig(created, mapKindRef.current, perspectiveRef.current, liteRef.current);
          setStyleEpoch((epoch) => epoch + 1);
        };
        created.on("webglcontextlost", onContextLost);
        created.on("webglcontextrestored", onContextRestored);
        const mountedGpsMotion = createCourierGpsMotion({
          now: () => performance.now(),
          wallNow: () => Date.now() + clockOffsetRef.current,
          requestFrame: (callback) => window.requestAnimationFrame(callback),
          cancelFrame: (id) => window.cancelAnimationFrame(id),
          canAnimate: () =>
            liveMapRef.current === created &&
            !gpsMotionPreferences.current.reduceMotion &&
            gpsMotionPreferences.current.surfaceVisible &&
            document.visibilityState === "visible" &&
            !cameraMoving.current,
        });
        gpsMotion.current = mountedGpsMotion;
        // Os marcadores interativos interrompem a propagacao do clique. Um
        // toque no fundo volta a visao geral; o planner mantem sua selecao.
        const clearSelection = () => {
          const current = clearSelectionRef.current;
          if (!selectedIdRef.current || current.planningActive) return false;
          if (!current.onClearSelection) return false;
          current.onClearSelection();
          return true;
        };
        const onMapClick = (event?: unknown) => {
          // Um clique num pino LEVE (camada do GL, sem elemento) seleciona a
          // entrega dele; so o fundo limpa a selecao.
          const point = (event as { point?: { x: number; y: number } } | null)
            ?.point;
          if (
            point &&
            typeof created.queryRenderedFeatures === "function" &&
            created.getLayer(PINS_LIGHT_CIRCLE)
          ) {
            const hit = created.queryRenderedFeatures(point, {
              layers: [PINS_LIGHT_CIRCLE],
            })[0];
            const id = hit?.properties?.id;
            if (typeof id === "string") {
              onSelectRef.current(id);
              return;
            }
          }
          clearSelection();
        };
        const onMapKeyDown = (event: KeyboardEvent) => {
          if (event.key !== "Escape" || !clearSelection()) return;
          event.preventDefault();
          event.stopPropagation();
        };
        created.on("click", onMapClick);
        host.addEventListener("keydown", onMapKeyDown);
        diag.count("listeners");
        /**
         * F13(a) — o script pode vir do cache e o ESTILO nao vir.
         *
         * Bloqueio corporativo de `api.mapbox.com`, proxy da loja e token publico
         * recusado (403) produzem o mesmo quadro: `mapbox-gl.js` na memoria, Map
         * criado, e nenhum `style.load` — tela cinza no meio do despacho. Duas
         * redes de seguranca, ambas com prazo: um erro do DOCUMENTO do estilo (ou
         * de um import dele) encurta a espera para 1,5 s, e um teto de 8 s cobre
         * o caso em que a requisicao do estilo nem responde.
         *
         * Nenhum prazo corre as escuras: aba oculta (visibilityState) ou canvas
         * 0x0 (painel oculto com documento 'visible' — gotcha real do projeto)
         * limpam o timer pendente, e a volta a luz re-arma o prazo VIGENTE por
         * inteiro — o navegador pausa rede/render em background e um timer que
         * corre nessas condicoes condenaria o motor sem culpa. O holder mutavel
         * existe para o cleanup limpar o timer ATUAL: um `const` capturado por
         * closure apontaria para o id antigo apos um re-arme.
         */
        const styleLoaded = { done: false };
        // Prazo vigente: id do timer armado + duracao a re-armar (8s = teto;
        // 1,5s = grace apos erro classificado do estilo).
        const deadline = { id: 0, ms: 8_000 };
        // A grace arma UMA vez — um temporal de erros nao re-estica o prazo.
        const graceArmed = { value: false };
        // Area do canvas (o ResizeObserver abaixo mantem): 0x0 conta como oculto.
        const canvasHasArea = {
          value: canvas.clientWidth > 0 && canvas.clientHeight > 0,
        };
        const arm = (ms: number) => {
          window.clearTimeout(deadline.id);
          deadline.id = 0;
          deadline.ms = ms;
          if (styleLoaded.done || failedRef.current) return;
          if (document.visibilityState !== "visible" || !canvasHasArea.value)
            return;
          deadline.id = window.setTimeout(() => {
            if (!styleLoaded.done) giveUp();
          }, ms);
        };
        // Rearbitra apos mudanca de visibilidade (aba OU area do canvas): oculto
        // limpa o timer; visivel re-arma o prazo vigente CHEIO. Auto-neutraliza
        // quando o estilo carregou (ou o motor ja desistiu).
        const refreshDeadline = () => {
          if (styleLoaded.done || failedRef.current) {
            window.clearTimeout(deadline.id);
            deadline.id = 0;
            return;
          }
          arm(deadline.ms);
        };
        document.addEventListener("visibilitychange", refreshDeadline);
        diag.count("listeners");
        arm(8_000);
        const onMapError = (event?: unknown) => {
          if (liveMapRef.current !== created) return;
          if (isMapboxSourceAccessError(event)) {
            // A style can load while its street sources are forbidden. Keep
            // the working map/selection and disclose the missing basemap.
            // Remember errors racing style.load too; render only once ready.
            setMapAccessDenied(true);
            return;
          }
          if (styleLoaded.done || graceArmed.value) return;
          // Classificacao: so a falha do documento do ESTILO (ou de um import
          // dele) justifica encurtar a espera — com qualquer status, ou sem
          // status (o AJAXError do mapbox-gl carrega a url do recurso). Sprite,
          // glyph e tile falhando nao provam nada sobre o estilo: esses casos
          // ficam para o teto de 8 s.
          const err = (event as { error?: { url?: unknown } } | undefined)
            ?.error;
          const url = typeof err?.url === "string" ? err.url : "";
          if (!url.includes("/styles/v1/")) return;
          graceArmed.value = true;
          arm(1_500);
        };
        created.on("error", onMapError);
        // style.load dispara a CADA setStyle (troca de tipo de mapa): sources e
        // layers proprios morrem com o estilo antigo — purga os registros para o
        // reconcile reconstruir tudo, e reaplica a config do tipo atual. Tem
        // nome para ter dono: a limpeza o remove como remove os demais.
        const onStyleLoad = () => {
          styleLoaded.done = true;
          paintWriter.clear();
          window.clearTimeout(deadline.id);
          applyMapKindConfig(
            created,
            mapKindRef.current,
            perspectiveRef.current,
            liteRef.current,
          );
          for (const [, entry] of mountedVehicles)
            removeVehicleEntry(created, entry);
          mountedVehicles.clear();
          lastZonesSignature.current = "";
          lastReachSignature.current = "";
          // As linhas das corridas morrem com o Map: o proximo reconcile as
          // reescreve do zero. Sem zerar a assinatura, o source novo nasceria
          // vazio e o traco so voltaria quando a corrida mudasse.
          mountedRunLines.clear();
          routesWritten.current = "";
          // A camada dos pinos leves tambem morre com o estilo; os pinos
          // ricos sao DOM e sobrevivem.
          lightWritten.current = "";
          previewDataSignature.current = "";
          setStyleReady(true);
          setStyleEpoch((epoch) => epoch + 1);
        };
        created.on("style.load", onStyleLoad);
        /**
         * O GL JS mede o container UMA vez, na criacao. Quando o mapa nasce antes
         * da casca ter a altura final (grid da pagina assentando, painel lateral
         * entrando, troca de breakpoint, DevTools abrindo), o canvas congela no
         * tamanho antigo: medido em producao, canvas de 704x300 dentro de um host
         * de 704x764. O que sobra nao e mapa nenhum — e o fundo da casca, que no
         * tema escuro le como "o mapa nao carregou".
         *
         * O ResizeObserver dispara tambem na primeira observacao, entao ele ja
         * corrige o tamanho inicial errado sem precisar de um resize manual.
         */
        // O contrato de fluidez pina a forma `new ResizeObserver(() => X.resize())`;
        // este proxy preserva a forma e aproveita o MESMO observador para manter
        // o estado de area do canvas — 0x0 e "oculto" para o arm() acima.
        // O tamanho e lido no callback do observador (uma vez por quadro em
        // que a casca mudou, pelo proprio navegador), nunca no laco; e
        // `resize()` do GL so roda quando a dimensao de fato mudou — o
        // observador tambem dispara por mudancas que nao alteram o canvas.
        const lastSize = { width: -1, height: -1 };
        const watchedCanvas = {
          resize() {
            const width = canvas.clientWidth;
            const height = canvas.clientHeight;
            if (width !== lastSize.width || height !== lastSize.height) {
              lastSize.width = width;
              lastSize.height = height;
              created.resize();
              // M12: todo resize do GL e contado (nunca por quadro).
              diag.count("resizes");
            }
            const hasArea = width > 0 && height > 0;
            if (hasArea !== canvasHasArea.value) {
              canvasHasArea.value = hasArea;
              refreshDeadline();
            }
          },
        };
        const resizeObserver = new ResizeObserver(() => watchedCanvas.resize());
        resizeObserver.observe(canvas);
        setMap(created);
        return () => {
          // Holder mutavel: limpa o timer VIGENTE (nao o id de quando o effect
          // rodou) e desregistra o arbitro de visibilidade.
          window.clearTimeout(deadline.id);
          window.clearTimeout(contextLoss.timer);
          document.removeEventListener("visibilitychange", refreshDeadline);
          disposeFieldProbe();
          diag.count("listeners", -1);
          // React disposes this effect before the animation effect. Mapbox
          // deletes its style in remove(), so later cleanup must not query it.
          if (liveMapRef.current === created) liveMapRef.current = null;
          mountedGpsMotion.dispose();
          if (gpsMotion.current === mountedGpsMotion) gpsMotion.current = null;
          animationLoop.current?.dispose();
          animationLoop.current = null;
          created.off("error", onMapError);
          created.off("click", onMapClick);
          created.off("style.load", onStyleLoad);
          created.off("webglcontextlost", onContextLost);
          created.off("webglcontextrestored", onContextRestored);
          host.removeEventListener("keydown", onMapKeyDown);
          diag.count("listeners", -1);
          resizeObserver.disconnect();
          setMap(null);
          setStyleReady(false);
          for (const [, entry] of mountedVehicles)
            removeVehicleEntry(created, entry);
          mountedVehicles.clear();
          for (const [, marker] of mountedPinMarkers) marker.destroy();
          mountedPinMarkers.clear();
          mountedPinSignatures.clear();
          mountedPinData.clear();
          lightWritten.current = "";
          for (const [, marker] of mountedLiveMarkers) marker.destroy();
          mountedLiveMarkers.clear();
          mountedLiveSignatures.clear();
          originShape.current?.marker.destroy();
          originShape.current = null;
          // O pino do ensaio tem effect proprio sem limpeza de desmontagem:
          // e aqui que ele morre junto com o mapa.
          simMarker.current?.destroy();
          simMarker.current = null;
          simDataSignature.current = "";
          mountedRunLines.clear();
          mountedRouteCache.clear();
          routesWritten.current = "";
          lastZonesSignature.current = "";
          lastReachSignature.current = "";
          previewFitSignature.current = "";
          initialFitDone.current = false;
          lastCameraSelection.current = null;
          lastCameraFrame.current = "";
          viewportBounds.current = null;
          previewDataSignature.current = "";
          created.remove();
          paintWriter.clear();
          canvas.remove();
          diag.count("mapDestroyed");
        };
      }, [gl, originLat, originLng, giveUp, mapEpoch, diag, paintWriter]);

      // Tema + tipo de mapa: operacional<->foco e so setConfigProperty (nada e
      // recriado); satelite troca o style (setStyle) e o style.load acima purga
      // e o reconcile reconstroi. styleReady na dep fecha o ciclo: apos o load
      // do novo estilo este effect reaplica a config do tipo vigente.
      useEffect(() => {
        if (!map || !styleReady || liveMapRef.current !== map) return;
        const desiredStyle = MAP_KIND_STYLE[mapKind];
        if (desiredStyle !== activeStyleRef.current) {
          activeStyleRef.current = desiredStyle;
          setStyleReady(false);
          map.setStyle(desiredStyle);
          return;
        }
        applyMapKindConfig(map, mapKind, perspective, lite);
      }, [map, styleReady, theme, mapKind, perspective, lite]);

      /*
       * RESOLUCAO DO CANVAS NO MODO LEVE (04/10/2026, lib/map-pixel-ratio.ts).
       * O GL JS 3.9 nao tem opcao `pixelRatio`: o teto e posto no
       * `devicePixelRatio` enquanto este mapa leve esta visivel. O adaptador
       * 3.9 reajusta canvas/painter quando o resize publico ignora uma troca
       * de DPR com tamanho CSS igual (Retina a 1,5x: ~44% menos pixels).
       * Saindo do modo leve (ou do mapa), o valor original volta e o canvas
       * volta a 2x. Canvas/viewport mudam juntos; a camera nao se mexe.
       */
      useEffect(() => {
        if (!map || !lite || liveMapRef.current !== map) return;
        const visible = () =>
          gpsMotionPreferences.current.surfaceVisible &&
          document.visibilityState !== "hidden" &&
          (hostRef.current?.clientWidth ?? 0) > 0 &&
          (hostRef.current?.clientHeight ?? 0) > 0;
        const refit = () => {
          if (liveMapRef.current !== map || !visible()) return;
          try {
            refitMapPixelRatio(map, {
              canRefit: () => liveMapRef.current === map && visible(),
              readPixelRatio: () => window.devicePixelRatio,
            });
          } catch {
            // Contexto em perda/desmontagem: nao pede um repaint de sucesso.
          }
        };
        const ratio = createMapPixelRatioController({ onChange: refit });
        const syncVisibility = () => ratio.setVisible(visible());
        document.addEventListener("visibilitychange", syncVisibility);
        syncVisibility();
        return () => {
          document.removeEventListener("visibilitychange", syncVisibility);
          ratio.dispose();
        };
      }, [map, lite, surfaceVisible]);

      /*
       * A PROJECAO FICA EM `mercator` (18/10/2026). Ate aqui ela seguia o modo
       * leve (globo no completo) e trocava com o mapa aberto; na escala da
       * operacao (zoom 13) as duas desenham o mesmo mapa e o globo so custa
       * mais por quadro. O Map ja nasce em `MAP_PROJECTION`; este effect so
       * garante que um estilo novo (troca de tipo de mapa) nao traga outra.
       */
      useEffect(() => {
        if (!map || !styleReady || liveMapRef.current !== map) return;
        try {
          if (map.getProjection?.()?.name !== MAP_PROJECTION)
            map.setProjection?.(MAP_PROJECTION);
        } catch {
          // Estilo em transicao: o proximo styleReady reaplica.
        }
      }, [map, styleReady]);

      /*
       * O MODO EFETIVO NA RAIZ. `data-map-quality` para a folha desligar a
       * decoracao (radar da origem, pulso de parado, rotulo secundario do
       * balao); a razao `quality` de `data-map-busy` para o vidro perder o
       * blur pela MESMA lista de superficies que a camera ja usa. O alvo e
       * capturado na montagem porque na desmontagem o ref ja esta nulo.
       */
      useEffect(() => {
        const target = mapBusyTarget(hostRef.current);
        applyMapQualityAttribute(target, quality);
        busyFlag.current?.set("quality", quality === "lite");
        return () => {
          clearMapQualityAttribute(target);
        };
      }, [quality, map]);

      // Viewport refs prevent pan/zoom from rendering the React tree. Pins outside
      // the area leave the DOM/Mapbox listeners, preserving selection and keyboard focus.
      const refreshMarkerVisibility = useCallback(() => {
        if (!map || liveMapRef.current !== map) return;
        const bounds = map.getBounds();
        if (bounds) {
          const horizontalPad = (bounds.getEast() - bounds.getWest()) * 0.12;
          const verticalPad = (bounds.getNorth() - bounds.getSouth()) * 0.12;
          viewportBounds.current = {
            west: bounds.getWest() - horizontalPad,
            east: bounds.getEast() + horizontalPad,
            south: bounds.getSouth() - verticalPad,
            north: bounds.getNorth() + verticalPad,
          };
        }
        const focused = document.activeElement;
        for (const [id, marker] of pinMarkers.current) {
          marker.syncVisibility(
            viewportBounds.current,
            id === selectedIdRef.current,
            focused,
          );
        }
        // A moto e da CORRIDA; selecionada e a parada da vez dela. A moto
        // SIMULADA de quem tem posicao real fica fora da tela (o laco a
        // esconde): devolve-la aqui a punha de volta no DOM a cada reconcile
        // e a cada `moveend`, para o laco tirar de novo no passo seguinte —
        // duas motos da mesma pessoa entre um e outro (V3-PER02, inc. 7).
        for (const entry of vehicles.current.values()) {
          if (entry.live) continue;
          entry.marker.syncVisibility(
            viewportBounds.current,
            entry.leadId === selectedIdRef.current,
            focused,
          );
        }
        for (const marker of liveMarkers.current.values()) {
          marker.syncVisibility(viewportBounds.current, false, focused);
        }
        gpsMotion.current?.refresh();
        // Um passo ja agendado consumira os novos bounds no mesmo ciclo.
        // Despertar novamente aqui duplicaria o trabalho durante o arraste —
        // e durante o arraste o laco fica suspenso de proposito: `moveend`
        // (syncCamera) e quem o acorda.
        if (!animationHasFrames.current && !cameraMoving.current)
          animationLoop.current?.wake();
      }, [map]);

      /*
       * QUEM E RICO E QUEM E LEVE (26/09/2026).
       *
       * Um `mapboxgl.Marker` por destino era um elemento HTML posicionado
       * por `transform` a cada quadro de arraste — com trinta pedidos na tela
       * eram trinta elementos, trinta listeners e trinta baloes, e o arraste
       * engasgava num tablet. Agora no maximo `MAX_RICH_MARKERS` destinos sao
       * HTML: o selecionado, o que carrega o foco do teclado e os mais
       * proximos do centro da tela. Os demais vao para `PINS_LIGHT_SOURCE`
       * — circulo na cor do estado e numero da parada, desenhados pelo GL.
       *
       * Roda no reconcile (o snapshot mudou), no `moveend` (o centro mudou)
       * e na selecao (o selecionado tem de ser HTML: e nele que o balao abre
       * e a camera mede visibilidade). Nunca por quadro. Quem sai do conjunto
       * rico e DESTRUIDO, nao escondido: nao sobra elemento com listener vivo.
       *
       * Os registros `pinMarkers`/`pinSignatures` continuam sendo a verdade
       * sobre os pinos ricos vivos; `pinData` e a verdade sobre TODOS os
       * destinos do snapshot, e e daqui que a lista textual (teclado, leitor
       * de tela) e a camada leve nascem.
       */
      const reconcileRichPins = useCallback(
        (reason: string, birth: PinBirth | null = null) => {
          if (!map || !gl || liveMapRef.current !== map) return;
          const { settled, sameLayer, prevSnapshot } = birth ?? NO_BIRTH;
          const records = [...pinData.current.values()];
          const focusedEl = document.activeElement;
          let focusedId: string | null = null;
          if (focusedEl) {
            for (const [id, marker] of pinMarkers.current) {
              if (marker.root.contains(focusedEl)) {
                focusedId = id;
                break;
              }
            }
          }
          const center = map.getCenter();
          const rich = pickRichMarkers(records, {
            selectedId: selectedIdRef.current,
            focusedId,
            center: { lng: center.lng, lat: center.lat },
            max: MAX_RICH_MARKERS,
          });
          for (const [id, marker] of pinMarkers.current) {
            if (rich.has(id) && pinData.current.has(id)) continue;
            marker.destroy();
            pinMarkers.current.delete(id);
            pinSignatures.current.delete(id);
          }
          // Uma leitura da paleta por passada, nao uma por pino (o getter
          // `STATUS_META[x].color` refaz a assinatura das folhas a cada uso).
          const statusColors = deliveryPalette().status;
          for (const deliveryId of rich) {
            const record = pinData.current.get(deliveryId);
            if (!record) continue;
            const color = statusColors[record.status];
            const { label, waitingLong } = record;
            let marker = pinMarkers.current.get(deliveryId);
            if (!marker) {
              marker = createMarker(gl, map, {
                lng: record.lng,
                lat: record.lat,
                html: deliveryPinHtml(color, label, waitingLong),
                anchor: "bottom",
                interactive: true,
                label: record.aria,
                tipHtml: record.tipHtml,
                onPress: () => onSelectRef.current(deliveryId),
                bounds: viewportBounds.current,
                keepVisible: deliveryId === selectedIdRef.current,
                enter:
                  settled && sameLayer && !prevSnapshot.ids.has(deliveryId),
              });
              pinMarkers.current.set(deliveryId, marker);
            } else if (
              pinSignatures.current.get(deliveryId) !== record.signature
            ) {
              marker.setLngLat(record.lng, record.lat);
              marker.setHtml(deliveryPinHtml(color, label, waitingLong));
              marker.setTip(record.tipHtml);
              marker.setLabel(record.aria);
            }
            pinSignatures.current.set(deliveryId, record.signature);
            marker.setColor(color);
            marker.setSelected(deliveryId === selectedIdRef.current);
          }
          diag.note(`pins:${reason}:rich=${rich.size}`);
          const light = records.filter((record) => !rich.has(record.id));
          const lightSignature = light
            .map(
              (record) =>
                `${record.id}:${record.lng}:${record.lat}:${record.status}:${record.labelText}:${record.waitingLong ? "w" : ""}`,
            )
            .join("|");
          if (lightWritten.current !== lightSignature) {
            const source = map.getSource(PINS_LIGHT_SOURCE);
            if (source) {
              lightWritten.current = lightSignature;
              source.setData(lightPinsCollection(light));
              diag.count("setDataCalls");
            }
          }
          lightPinsStore.update((current) =>
            current.length === light.length &&
            current.every(
              (entry, index) =>
                entry.id === light[index].id &&
                entry.label === light[index].aria,
            )
              ? current
              : light.map((record) => ({ id: record.id, label: record.aria })),
          );
          diag.gauge("markersRich", pinMarkers.current.size);
          diag.gauge("markersLight", light.length);
        },
        [map, gl, diag, lightPinsStore],
      );

      useEffect(() => {
        if (!map || liveMapRef.current !== map) return;
        let viewportFrame: number | null = null;
        const scheduleViewportRefresh = () => {
          if (viewportFrame !== null) return;
          viewportFrame = window.requestAnimationFrame(() => {
            viewportFrame = null;
            refreshMarkerVisibility();
          });
        };
        const onMapResize = () => {
          // O SDK pode atualizar o canvas antes da entrega do ResizeObserver.
          // O proximo enquadramento precisa usar esse tamanho ja vigente.
          const host = hostRef.current;
          if (host)
            hostSize.current = {
              width: host.clientWidth,
              height: host.clientHeight,
            };
          refreshMarkerVisibility();
        };
        refreshMarkerVisibility();
        map.on("move", scheduleViewportRefresh);
        map.on("moveend", refreshMarkerVisibility);
        map.on("resize", onMapResize);
        /*
         * A CAMERA OCUPA O MAPA. `movestart`/`zoomstart` ligam a razao
         * `camera` de `data-map-busy` e suspendem o laco; `moveend`/`zoomend`
         * desligam quando `isMoving()` diz que nenhuma transicao continua
         * (um zoom no meio do arraste nao solta o vidro cedo), e `idle` — o
         * ultimo quadro antes do mapa parar de verdade — desliga sem
         * consulta. So a TRANSICAO escreve: `idle` dispara a cada repaint do
         * laco, e acorda-lo a cada `idle` seria um segundo laco.
         */
        const busy = createMapBusyFlag(mapBusyTarget(hostRef.current));
        busyFlag.current = busy;
        // O modo leve ja vigente entra na razao `quality` ao nascer a flag.
        busy.set("quality", liteRef.current);
        /*
         * O ZOOM TROCA DE NIVEL -> a colecao de rotas e reescrita UMA vez, do
         * cache (effect de selecao, dep `detailLevel`). `zoomend`, nunca
         * `zoom`: durante o gesto o GL escala o que ja tem, e reescrever no
         * meio seria pagar tesselacao por quadro para desenhar o mesmo traco.
         */
        const syncDetailLevel = () => {
          if (liveMapRef.current !== map) return;
          const level = routeDetailLevel(map.getZoom());
          if (level === detailLevelRef.current) return;
          // O ref na hora: o reconcile do MESMO commit (definido depois deste
          // effect) ja escreve as rotas no nivel certo, em vez de escrever no
          // antigo e reescrever quando o estado chegar.
          detailLevelRef.current = level;
          setDetailLevel(level);
        };
        syncDetailLevel();
        map.on("zoomend", syncDetailLevel);
        // Os pinos ricos sao os mais proximos do CENTRO: um arraste que parou
        // reescolhe quem e HTML e quem e circulo — no fim do gesto, nunca
        // por quadro dele.
        const refreshRichPins = () => reconcileRichPins("moveend");
        map.on("moveend", refreshRichPins);
        const syncCamera = (event?: unknown) => {
          const { type, originalEvent } =
            (event as { type?: string; originalEvent?: unknown } | undefined) ??
            {};
          if (liveMapRef.current !== map) return;
          const moving = type === "idle" ? false : map.isMoving();
          if (type === "movestart" && originalEvent) userGesture.current = true;
          if (!moving) userGesture.current = false;
          if (cameraMoving.current === moving) return;
          cameraMoving.current = moving;
          busy.set("camera", moving);
          if (moving) {
            animationLoop.current?.suspend();
            gpsMotion.current?.settle();
          } else animationLoop.current?.wake();
        };
        for (const type of CAMERA_EVENTS) map.on(type, syncCamera);
        return () => {
          if (viewportFrame !== null)
            window.cancelAnimationFrame(viewportFrame);
          map.off("move", scheduleViewportRefresh);
          map.off("moveend", refreshMarkerVisibility);
          map.off("moveend", refreshRichPins);
          map.off("zoomend", syncDetailLevel);
          map.off("resize", onMapResize);
          for (const type of CAMERA_EVENTS) map.off(type, syncCamera);
          cameraMoving.current = false;
          userGesture.current = false;
          busy.clear();
          if (busyFlag.current === busy) busyFlag.current = null;
        };
      }, [map, refreshMarkerVisibility, reconcileRichPins]);

      // Suspende o trabalho proprio quando a aba/painel esta oculto. Ao reaparecer,
      // a posicao volta diretamente ao relogio sincronizado, sem replay de frames.
      useEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        let intersects = true;
        const update = () => {
          const width = host.clientWidth;
          const height = host.clientHeight;
          hostSize.current = { width, height };
          const visible =
            document.visibilityState === "visible" &&
            intersects &&
            width > 0 &&
            height > 0;
          if (!visible) gpsMotion.current?.settle();
          setSurfaceVisible(visible);
        };
        const resize = new ResizeObserver(update);
        resize.observe(host);
        const observer =
          typeof IntersectionObserver === "undefined"
            ? null
            : new IntersectionObserver(([entry]) => {
                intersects = entry?.isIntersecting ?? true;
                update();
              });
        observer?.observe(host);
        document.addEventListener("visibilitychange", update);
        /*
         * A PRIMEIRA LEITURA VEM DO OBSERVADOR (19/10/2026). Ler `clientWidth`
         * aqui, no effect da montagem, forcava o layout da pagina inteira no
         * meio do commit que monta o motor (159 ms de CPU no celular simulado,
         * perfil do banco). O IntersectionObserver SEMPRE entrega a primeira
         * observacao — inclusive com o host oculto, que o ResizeObserver de
         * 0x0 nao entrega — e ela chega com o layout ja feito. Sem ele, a
         * leitura de antes.
         */
        if (!observer) update();
        return () => {
          observer?.disconnect();
          resize.disconnect();
          document.removeEventListener("visibilitychange", update);
        };
      }, []);

      useEffect(() => {
        if (reduceMotion || !surfaceVisible) gpsMotion.current?.settle();
      }, [reduceMotion, surfaceVisible]);

      const courierById = useMemo(
        () => new Map(couriers.map((courier) => [courier.id, courier])),
        [couriers],
      );

      // Reconcilia zonas + origem + pins + veiculos por identidade/assinatura.
      // Identidade e geometria nao dependem do tema: cores mudam por paint ou
      // --rd no mesmo no. Requer o estilo pronto (layers so apos style.load).
      useEffect(() => {
        if (!map || !gl || !styleReady || liveMapRef.current !== map) return;
        diag.count("reconciles");
        diag.gauge("uncoveredStops", runPlan.uncovered);
        const palette = deliveryPalette();

        // --- ZONAS (raio + taxa) como um unico source GeoJSON, cor por feature.
        // A assinatura (raio + taxa) evita
        // reescrever o source quando um refetch traz as mesmas zonas — e os
        // aneis so sao calculados quando ela muda (V3-PER02: uma batida de GPS
        // reconcilia, e nao ha geometria de zona a refazer por isso).
        const sortedZones = showZones
          ? [...zones].sort((a, b) => b.maxKm - a.maxKm)
          : [];
        let zonesSignature = `${originLng}:${originLat}|`;
        sortedZones.forEach((zone) => {
          zonesSignature += `${zone.maxKm}:${zone.feeCents}|`;
        });
        ensureZoneLayers(map);
        const zonesSource = map.getSource(ZONES_SOURCE);
        if (zonesSource && lastZonesSignature.current !== zonesSignature) {
          lastZonesSignature.current = zonesSignature;
          zonesSource.setData({
            type: "FeatureCollection",
            features: sortedZones.map((zone, index) => ({
              type: "Feature",
              geometry: {
                type: "Polygon",
                coordinates: [circleRing(originLng, originLat, zone.maxKm)],
              },
              properties: { paletteIndex: (sortedZones.length - 1 - index) % palette.zones.length },
            })),
          });
          diag.count("setDataCalls");
        }

        // --- ALCANCE REAL (isochrone). Vem pronto do pai, ja ordenado do maior
        // contorno para o menor, porque desenhar o de 30 min por cima do de 10
        // esconderia justamente a area que da para atender rapido. A cor sai da
        // MESMA paleta de zonas para o operador nao ler duas linguagens de cor.
        //
        // A GEOMETRIA ENTRA NA ASSINATURA PELA IDENTIDADE, NAO PELO TEXTO
        // (Entregas V3, incremento 7 — V3-PER02). Era `JSON.stringify` de cada
        // contorno a CADA reconcile — inclusive o de uma batida de GPS: 771
        // vertices lidos por rodada com tres contornos de 257 pontos
        // (`o-gps-no-mapa-toca-so-a-moto.behavior`). O pai entrega os
        // contornos memoizados, e o structural sharing do TanStack mantem a
        // referencia quando a resposta vem igual.
        ensureReachLayers(map);
        const reachFeatures: GeoFeature[] = [];
        let reachSignature = "";
        (reachability ?? []).forEach((feature, index) => {
          const minutes = feature.properties?.contour ?? 0;
          reachSignature += `${minutes}:${objectId(feature.geometry)}|`;
          reachFeatures.push({
            type: "Feature",
            geometry: feature.geometry,
            properties: { paletteIndex: index % palette.zones.length, minutes },
          });
        });
        const reachSource = map.getSource(REACH_SOURCE);
        if (reachSource && lastReachSignature.current !== reachSignature) {
          lastReachSignature.current = reachSignature;
          reachSource.setData({
            type: "FeatureCollection",
            features: reachFeatures,
          });
          diag.count("setDataCalls");
        }

        const boundsPoints: LngLatLike[] = [[originLng, originLat]];
        const focusRadiusMeters = (maxKm ?? 10) * 1000 * 1.25;

        // --- ORIGEM.
        const originSignature = `${originLat}:${originLng}`;
        if (originShape.current?.signature !== originSignature) {
          originShape.current?.marker.destroy();
          originShape.current = {
            signature: originSignature,
            marker: createMarker(gl, map, {
              lng: originLng,
              lat: originLat,
              html: originMarkerHtml(),
              anchor: "center",
              interactive: false,
            }),
          };
        }

        // --- ENTREGADORES COM POSICAO REAL FRESCA.
        //
        // O servidor so manda `position` quando ela e fresca. Com ela, o
        // marcador vai para onde a pessoa esta e o veiculo SIMULADO dela nao
        // e desenhado (abaixo): duas motos suas no mapa, uma no tempo
        // prometido e outra no ponto real, contariam duas historias.
        const liveCourierIds = couriersWithLivePosition(
          couriers,
          Date.now() + clockOffsetRef.current,
        );
        for (const courier of couriers) {
          const position = courier.position;
          if (
            !position ||
            !liveCourierIds.has(courier.id) ||
            Math.abs(position.lat) > 90 ||
            Math.abs(position.lng) > 180
          )
            continue;
          const color =
            courierColor.get(courier.id) ?? palette.status.DISPATCHED;
          const liveLabel = t("delivery.map.tagLive");
          const signature = [
            courier.vehicle,
            courier.name,
            liveLabel,
          ].join(":");
          let marker = liveMarkers.current.get(courier.id);
          const markupChanged =
            liveSignatures.current.get(courier.id) !== signature;
          if (!marker || markupChanged) {
            const html = courierLiveMarkerHtml(
              courier.vehicle,
              color,
              courier.name,
              liveLabel,
            );
            const label = t("delivery.map.courierLiveAria", {
              courier: courier.name,
            });
            if (marker) {
              marker.setHtml(html);
              marker.setLabel(label);
            } else {
              marker = createMarker(gl, map, {
                lng: position.lng,
                lat: position.lat,
                html,
                anchor: "center",
                interactive: false,
                label,
                bounds: viewportBounds.current,
              });
              liveMarkers.current.set(courier.id, marker);
            }
            liveSignatures.current.set(courier.id, signature);
          }
          marker.setColor(color);
          const currentMarker = marker;
          gpsMotion.current?.update(
            courier.id,
            {
              lng: position.lng,
              lat: position.lat,
              at: courier.lastPositionAt,
            },
            {
              render: (pose) => {
                currentMarker.setLngLat(pose.lng, pose.lat);
                // SVG is viewport-aligned. Keep its geographic heading when
                // the operator rotates the map, without rotating the label.
                currentMarker.setBearing(
                  pose.bearing === null ? 0 : pose.bearing - map.getBearing(),
                );
              },
              setMoving: (moving) => currentMarker.setMoving(moving),
              isVisible: () => currentMarker.root.isConnected,
            },
          );
          if (markupChanged) gpsMotion.current?.refresh(courier.id);
        }
        for (const [id, marker] of liveMarkers.current) {
          if (liveCourierIds.has(id)) continue;
          gpsMotion.current?.remove(id);
          marker.destroy();
          liveMarkers.current.delete(id);
          liveSignatures.current.delete(id);
        }

        const desiredDeliveryIds = new Set<string>();
        const desiredVehicleIds = new Set<string>();
        let routesChanged = !map.getSource(ROUTES_SOURCE);
        let vehiclesChanged = false;
        ensureRouteLayers(map);
        ensureLightPinLayers(map);

        /*
         * AS LINHAS, UMA POR CORRIDA.
         *
         * Aqui o traco deixa de ser por entrega. `planRuns` ja encadeou as
         * pernas (loja -> p1 -> p2, e -> loja quando a volta esta no ar); o
         * que sobra e escolher a cor do entregador e escrever. A linha NAO
         * depende de haver moto: rota e tracado do OSRM, e uma parada sem
         * relogio para andar continua tendo caminho desenhado.
         *
         * A geometria e pedida POR NIVEL na escrita (`runLineFor`): a
         * corrida selecionada em cheio, as outras simplificadas para o zoom,
         * com as paradas de ancora e o teto de `RUN_LINE_MAX_POINTS`. O
         * cache por (assinatura, nivel) faz um refetch com o mesmo plano nao
         * refazer geometria nenhuma — e a assinatura do plano nao le dinheiro,
         * baixa nem conta.
         */
        // O registro e MUTADO, nao trocado: a limpeza do Map prende esta
        // mesma referencia, e um registro trocado por baixo dela sobreviveria
        // ao remount cheio de linhas de um mapa morto.
        const nextRunLines = runLines.current;
        nextRunLines.clear();
        nextRunLines.level = detailLevelRef.current;
        const rebuilt = () => diag.count("sourceGeometryRebuilds");
        let routeSignature = "";
        for (const run of runPlan.runs) {
          if (run.path.length < 2 && run.straight.length === 0) continue;
          const color = run.courierId
            ? (courierColor.get(run.courierId) ?? palette.status.ASSIGNED)
            : palette.status.DISPATCHED;
          nextRunLines.set(
            run.id,
            runLineFor(run, color, routeCache.current, rebuilt),
          );
          routeSignature += `${run.id}#${run.pathSignature}|`;
        }
        // Os destinos deste snapshot, do zero: quem e rico e quem e leve e
        // decisao de `reconcileRichPins`, ao fim.
        const nextPinData = pinData.current;
        nextPinData.clear();
        // Depois do enquadramento inicial, o que chega e novidade: pino novo
        // cai, veiculo novo dispara o anel da origem. Na primeira carga nada
        // disso — trinta pinos caindo juntos e desfile, nao informacao.
        const settled = initialFitDone.current && !reduceMotion;
        // So e "novo" o que nao estava no snapshot anterior com o MESMO
        // showDelivered; o reconcile causado pela troca da camada nao faz
        // nada cair (prevSnapshot de outra camada nao serve de base).
        const prevSnapshot = prevSnapshotIds.current;
        const sameLayer =
          prevSnapshot !== null && prevSnapshot.showDelivered === showDelivered;
        // Relogio do servidor (mesmo offset das linhas da lista). A idade da
        // pendente so e reavaliada aqui, a cada snapshot (20-30 s): o pino
        // pode acender ate meio minuto depois da linha, e nunca antes dela.
        const nowMs = Date.now() + clockOffsetRef.current;

        for (const d of deliveries) {
          if (d.status === "DELIVERED" && d.returnedAt && !showDelivered)
            continue;
          desiredDeliveryIds.add(d.id);
          if (
            d.distanceMeters == null ||
            d.distanceMeters <= focusRadiusMeters
          ) {
            boundsPoints.push([d.lng, d.lat]);
          }
          const label = d.routeSeq
            ? `<b>${d.routeSeq}</b>`
            : d.status === "DELIVERED"
              ? "<b>✓</b>"
              : "";
          // O MESMO sinal de `data-waiting="long"` da linha da lista: idade
          // de `placedAt` (dado real) acima do limite compartilhado.
          const waitingLong =
            d.status === "PENDING" &&
            (nowMs - Date.parse(d.placedAt)) / 60_000 >=
              PENDING_LONG_WAIT_MINUTES;
          const markerLabel = `${d.code}, ${d.customerName}, ${d.addressLine}, ${t(STATUS_META[d.status].labelKey)}`;
          // O balao liga o cartao ao pino: codigo em mono (a folha o pinta no tom
          // de pendente), nome e valor — o mesmo trio do cartao selecionado.
          const markerTooltip = `<b>${escapeHtml(d.code)}</b>${escapeHtml(d.customerName)} · ${brl(d.totalCents)}<span class="rd-mbx-address">${escapeHtml(d.addressLine)}</span>`;
          const markerSignature = [
            d.lat,
            d.lng,
            d.status,
            d.routeSeq ?? "",
            d.code,
            d.customerName,
            d.addressLine,
            d.neighborhood ?? d.addressLine,
            d.totalCents,
            markerLabel,
            waitingLong ? "wait" : "",
          ].join(":");
          const deliveryId = d.id;
          // O pino e DESCRITO aqui e MATERIALIZADO em `reconcileRichPins`:
          // rico (HTML) ou leve (camada do GL), conforme o teto e o centro
          // da tela. A queda do pino novo (`is-new`) e decidida la, com o
          // nascimento deste snapshot (`PinBirth`).
          nextPinData.set(deliveryId, {
            id: deliveryId,
            lng: d.lng,
            lat: d.lat,
            status: d.status,
            label,
            labelText: d.routeSeq
              ? String(d.routeSeq)
              : d.status === "DELIVERED"
                ? "✓"
                : "",
            waitingLong,
            aria: markerLabel,
            tipHtml: markerTooltip,
            signature: markerSignature,
          });

          // --- VEICULO SIMULADO para entregas em rota com geometria real.
          //
          // Com posicao REAL fresca daquele entregador, a simulacao dele
          // cala: o marcador "ao vivo" acima ja diz onde a pessoa esta. Mas
          // so o MARCADOR cala — a entrada continua desejada, e com ela a
          // rota (source + layer + a linha em `routesCollection`). Tirar a
          // entrada apagava a rota inteira daquela entrega, e como a frescura
          // da posicao e reavaliada a cada snapshot, sinal instavel destruia e
          // recriava source e layer em ciclo.
          const placed = runPlan.byDelivery.get(deliveryId) ?? null;
          const movement = placed ? movementStart(d, placed.stop) : null;
          const live = Boolean(d.courierId && liveCourierIds.has(d.courierId));
          if (movement && placed) {
            // UMA moto por CORRIDA (V2-A03): a chave, o source e a camada sao
            // da corrida; a troca da parada da vez so faz `setData`.
            desiredVehicleIds.add(placed.run.id);
            const color = d.courierId
              ? (courierColor.get(d.courierId) ?? palette.status.ASSIGNED)
              : palette.status.DISPATCHED;
            const vehName =
              (d.courierId
                ? courierById.get(d.courierId)?.vehicle
                : undefined) ?? "MOTO";
            const runId = placed.run.id;
            // A PERNA EM RISCO RETO nasce da parada ANTERIOR: ela muda quando
            // a corrida se reordena, sem que a geometria da entrega mude uma
            // virgula. Sem o ponto de partida aqui, o reconcile reusaria a
            // linha velha e a moto sairia do lugar errado.
            const path = movementPath(movement, placed.stop);
            const geometrySignature = [
              movement.returning ? "volta" : "ida",
              lineSignature(path),
            ].join(":");
            // O cracha da moto parada diz o que o motoboy ja relatou; andando,
            // diz o rumo de sempre. Chave i18n, nunca texto cru.
            const stateLabel = t(vehicleTagKey(movement));
            /*
             * OS CARIMBOS DO MOTOBOY ENTRAM NA ASSINATURA.
             *
             * Sem eles, um snapshot em que SO o relato mudou casava com a
             * assinatura anterior e caia no `continue` abaixo: a moto so
             * congelaria no proximo snapshot que mudasse outra coisa. O
             * conserto passaria no teste e falharia na rua.
             */
            const vehicleSignature = [
              runId,
              deliveryId,
              movement.returning ? "return" : "delivery",
              movement.startedAt,
              movement.durationSec,
              d.arrivedAt ?? "",
              d.courierReportedDeliveredAt ?? "",
              d.courierReportedReturnAt ?? "",
              vehName,
              d.courierName ?? "",
              d.customerName,
              geometrySignature,
              stateLabel,
              /*
               * A CORRIDA INTEIRA ENTRA NA ASSINATURA.
               *
               * `movement.startedAt` ja carrega a soma das pernas anteriores,
               * mas ele sozinho nao conta quando a parada da vez TROCA (a
               * primeira foi baixada e a moto passou para a segunda) nem
               * quando o entregador ganha ou perde uma parada. Sem a corrida
               * aqui, o React reusa o movimento de uma corrida que nao existe
               * mais — a moto continua andando na perna de ontem.
               */
              placed.run.motionSignature,
              t("delivery.map.tagReturn"),
              t("delivery.map.tagDelivery"),
            ].join(":");
            const contentSignature = JSON.stringify([
              vehName,
              d.courierName ?? "",
              d.customerName,
              movement.returning,
              stateLabel,
            ]);
            const haltMs = movement.haltAt ? Date.parse(movement.haltAt) : null;
            const currentVehicle = vehicles.current.get(runId);
            // O CICLO DE VIDA DO MARCADOR, separado do da ROTA: trocar de
            // simulado para ao vivo (e de volta) so esconde ou devolve o
            // marcador. Fica FORA da assinatura, e antes do `continue`, senao
            // um snapshot que so muda a frescura da posicao nao chegaria aqui.
            if (currentVehicle && currentVehicle.live !== live) {
              currentVehicle.live = live;
              if (live) currentVehicle.marker.hide();
              vehiclesChanged = true;
            }
            if (currentVehicle && currentVehicle.color !== color) {
              map.setPaintProperty(
                currentVehicle.traveledLayerId,
                "line-gradient",
                uniformGradient(color),
              );
              currentVehicle.color = color;
              currentVehicle.marker.setColor(color);
            }
            if (currentVehicle?.signature === vehicleSignature) continue;

            // Somente geometria nova sofre inversao/amostragem/acumulacao. Tema,
            // texto e refetch identico reutilizam o trabalho anterior.
            let pts = currentVehicle?.pts;
            let cum = currentVehicle?.cum;
            let total = currentVehicle?.total;
            let fullLine = currentVehicle?.fullLine;
            let bounds = currentVehicle?.bounds;
            const geometryChanged =
              !currentVehicle ||
              currentVehicle.geometrySignature !== geometrySignature;
            if (geometryChanged) {
              /*
               * NADA DE INVERTER. Ate 19/09/2026 a volta era a geometria da
               * entrega ao contrario; com pernas, o inverso da ultima perna e
               * "p2 -> p1", o caminho da casa do cliente ANTERIOR. A volta
               * agora tem linha propria (`returnGeometry`) — e sem ela nao ha
               * volta, nem desenhada nem andada.
               */
              const routePoints = path.map(
                ([lng, lat]) => [lat, lng] as [number, number],
              );
              pts = capRoutePoints(routePoints);
              ({ cum, total } = cumulative(pts));
              fullLine = pts.map(toLngLat);
              bounds = routeBounds(fullLine);
            }
            if (!pts || !cum || total === undefined || !fullLine || !bounds)
              continue;
            vehiclesChanged = true;
            const courierDisplayName =
              d.courierName ?? t("delivery.map.courierFallback");
            const vehicleLabel = movement.returning
              ? t("delivery.map.vehicleReturningAria", {
                  courier: courierDisplayName,
                })
              : t("delivery.map.vehicleEnRouteAria", {
                  courier: courierDisplayName,
                  customer: d.customerName,
                });
            const vehicleHtml = vehicleMarkerHtml(
              vehName,
              color,
              courierDisplayName,
              movement.returning,
              stateLabel,
            );
            // Conserva o Marker (incluindo foco) e o source quando apenas texto,
            // tema, veiculo ou duracao mudou. Geometria so vai ao worker se mudou.
            if (currentVehicle) {
              if (geometryChanged) {
                map.getSource(currentVehicle.baseSourceId)?.setData({
                  type: "FeatureCollection",
                  features: [lineFeature(fullLine)],
                });
                diag.count("setDataCalls");
                diag.count("sourceGeometryRebuilds");
              }
              Object.assign(currentVehicle, {
                signature: vehicleSignature,
                geometrySignature,
                runId,
                leadId: deliveryId,
                pts,
                cum,
                total,
                fullLine,
                bounds,
                color,
                durationSec: movement.durationSec,
                dispatchedMs: Date.parse(movement.startedAt),
                haltMs,
                live,
                lastFrac: -1,
                lastBearing: Number.NaN,
                lastPositionMs: 0,
              });
              if (live) currentVehicle.marker.hide();
              if (currentVehicle.contentSignature !== contentSignature) {
                currentVehicle.marker.setHtml(vehicleHtml);
                currentVehicle.contentSignature = contentSignature;
              }
              currentVehicle.marker.setColor(color);
              currentVehicle.marker.setLabel(vehicleLabel);
              routesChanged ||= geometryChanged;
              continue;
            }
            routesChanged = true;
            // Veiculo NOVO na malha: a origem avisa com um anel (uma vez).
            if (settled)
              originShape.current?.marker.flash(
                "is-dispatch-ping",
                "rd-dispatch-ping",
              );
            // Nasce ja esmaecido se outra rota estiver selecionada — senao a
            // camada percorrida acenderia por um snapshot ate o efeito de
            // selecao escrever de novo.
            const focusAtBirth = selectedIdRef.current;
            const focusRunAtBirth =
              focusAtBirth !== null
                ? (runPlan.byDelivery.get(focusAtBirth)?.run.id ?? null)
                : null;
            const dimmed =
              focusRunAtBirth !== null && focusRunAtBirth !== runId;
            const baseSourceId = `rd-veh-${runId}-base`;
            const traveledLayerId = `rd-veh-${runId}-traveled`;
            // UM source, geometria escrita UMA vez. lineMetrics habilita
            // line-progress; a linha percorrida anima por line-trim-offset
            // (paint-only, resolvido na GPU) — zero re-tesselacao por frame.
            map.addSource(baseSourceId, {
              type: "geojson",
              lineMetrics: true,
              data: {
                type: "FeatureCollection",
                features: [lineFeature(fullLine)],
              },
            });
            map.addLayer({
              id: traveledLayerId,
              type: "line",
              source: baseSourceId,
              layout: { "line-cap": "round", "line-join": "round" },
              paint: {
                "line-width": 6,
                "line-opacity": dimmed
                  ? TRAVELED_MUTED_OPACITY
                  : TRAVELED_OPACITY,
                "line-gradient": uniformGradient(color),
                // [frac, 1] transparente => visivel so o percorrido [0, frac].
                "line-trim-offset": [0, 1],
              },
            });

            const marker = createMarker(gl, map, {
              lng: pts[0][1],
              lat: pts[0][0],
              html: vehicleHtml,
              anchor: "center",
              interactive: true,
              label: vehicleLabel,
              // A parada da vez muda sem recriar a moto: o toque le a atual.
              onPress: () =>
                onSelectRef.current(
                  vehicles.current.get(runId)?.leadId ?? deliveryId,
                ),
              bounds: viewportBounds.current,
              keepVisible: deliveryId === selectedIdRef.current,
            });
            vehicles.current.set(runId, {
              signature: vehicleSignature,
              contentSignature,
              geometrySignature,
              runId,
              leadId: deliveryId,
              fullLine,
              bounds,
              pts,
              cum,
              total,
              durationSec: movement.durationSec,
              dispatchedMs: Date.parse(movement.startedAt),
              haltMs,
              live,
              color,
              marker,
              baseSourceId,
              layerIds: [traveledLayerId],
              traveledLayerId,
              lastFrac: -1,
              traveledTrim: 0,
              lastBearing: Number.NaN,
              lastPositionMs: 0,
              dimmed,
            });
            // Nasceu com posicao real no ar: a rota entra, o marcador nao.
            if (live) marker.hide();
          }
        }

        prevSnapshotIds.current = { ids: desiredDeliveryIds, showDelivered };

        // Os pinos: quem sumiu do snapshot morre, quem ficou e rico ou leve
        // pelo teto e pelo centro da tela — e a camada leve e reescrita so se
        // o conjunto dela mudou. O nascimento deste snapshot decide a queda.
        reconcileRichPins("reconcile", {
          settled,
          sameLayer,
          prevSnapshot: prevSnapshot ?? NO_BIRTH.prevSnapshot,
        });
        for (const [id, entry] of vehicles.current) {
          if (desiredVehicleIds.has(id)) continue;
          removeVehicleEntry(map, entry);
          vehicles.current.delete(id);
          routesChanged = true;
          vehiclesChanged = true;
        }
        if (vehiclesChanged) setVehicleEpoch((epoch) => epoch + 1);
        if (routesChanged || routesWritten.current !== routeSignature) {
          routesWritten.current = routeSignature;
          routeLevelWritten.current = runLines.current.level;
          const selected = selectedIdRef.current;
          // A selecao acende a CORRIDA, nao a entrega: a linha e uma so, e
          // selecionar a segunda parada tem de acender o caminho inteiro.
          const selectedRun =
            selected !== null
              ? (runPlan.byDelivery.get(selected)?.run.id ?? null)
              : null;
          const focusRunId =
            selectedRun !== null && runLines.current.has(selectedRun)
              ? selectedRun
              : null;
          routesFocusWritten.current = focusRunId;
          map
            .getSource(ROUTES_SOURCE)
            ?.setData(routesCollection(runLines.current, focusRunId));
          diag.count("setDataCalls");
        }

        // Apenas o enquadramento inicial e automatico. Atualizacao de pedido,
        // filtros e refetch nunca tomam a camera de quem esta arrastando o mapa.
        // (Um Map recriado apos contexto perdido ja nasce enquadrado: ver o
        // effect de criacao.)
        if (!initialFitDone.current) {
          initialFitDone.current = true;
          if (boundsPoints.length > 1) {
            const box = new gl.LngLatBounds();
            for (const point of boundsPoints) box.extend(point);
            map.fitBounds(box, {
              pitch: map.getPitch(),
              bearing: map.getBearing(),
              padding: fitPadding(24),
              animate: false,
              retainPadding: false,
              maxZoom: 16,
            });
          } else {
            map.jumpTo({ center: [originLng, originLat], zoom: 14 });
          }
        }
        refreshMarkerVisibility();
        applyOverlayPalette(map, paintWriter, runLines.current, palette, theme);
        simMarker.current?.setColor(palette.routeSimulated);
      }, [
        map,
        gl,
        styleReady,
        styleEpoch,
        deliveries,
        runPlan,
        couriers,
        courierById,
        courierColor,
        zones,
        maxKm,
        showDelivered,
        showZones,
        reachability,
        originLat,
        originLng,
        theme,
        reduceMotion,
        t,
        refreshMarkerVisibility,
        reconcileRichPins,
        diag,
        paintWriter,
      ]);

      // --- PREVIEW da opcao de rota destacada no planner (halo + traco + fluxo).
      // A perspectiva responde a intencao, nao a polling, tema ou style.load.
      // O ajuste inicial acima termina antes dela para nao cancelar o gesto 3D.
      useEffect(() => {
        if (!map || !styleReady || liveMapRef.current !== map) return;
        const previous = appliedPerspective.current;
        if (previous?.map === map && previous.perspective === perspective)
          return;
        const explicitTilt =
          previous?.map === map &&
          previous.perspective === "flat" &&
          perspective === "tilted";
        appliedPerspective.current = { map, perspective };
        const options = deliveryPerspectiveCamera(
          perspective,
          reduceMotion,
          map.getZoom(),
          explicitTilt,
        );
        if (
          Math.abs(map.getPitch() - (options.pitch ?? 0)) < 0.5 &&
          !options.zoom
        )
          return;
        map.easeTo({ ...options, padding: fitPadding(24) });
      }, [map, styleReady, perspective, reduceMotion]);

      const previewHighlight = useRef<ReturnType<
        typeof createDeliveryPreviewHighlight
      > | null>(null);
      useEffect(() => {
        if (!map) return;
        const highlight = createDeliveryPreviewHighlight(map, PREVIEW_FLOW);
        previewHighlight.current = highlight;
        return () => {
          highlight.dispose();
          if (previewHighlight.current === highlight)
            previewHighlight.current = null;
        };
      }, [map, styleEpoch]);

      useEffect(() => {
        if (!map || !gl || !styleReady || liveMapRef.current !== map) return;
        ensurePreviewLayers(map);
        const source = map.getSource(PREVIEW_SOURCE);
        if (!source) return;
        if (!previewGeometry || previewGeometry.length < 2) {
          previewHighlight.current?.clear();
          if (previewDataSignature.current) source.setData(emptyCollection());
          previewDataSignature.current = "";
          previewFitSignature.current = "";
          return;
        }
        const rawSignature = previewGeometry
          .map((point) => point.join(","))
          .join(";");
        previewHighlight.current?.show(rawSignature, {
          reduceMotion,
          visible: surfaceVisible,
        });
        if (rawSignature === previewDataSignature.current) return;
        previewDataSignature.current = rawSignature;
        const pts = capRoutePoints(
          previewGeometry.map(([lng, lat]) => [lat, lng] as [number, number]),
        );
        const line = pts.map(toLngLat);
        source.setData({
          type: "FeatureCollection",
          features: [lineFeature(line)],
        });

        const signature = line.map((point) => point.join(",")).join(";");
        if (signature !== previewFitSignature.current) {
          previewFitSignature.current = signature;
          const box = new gl.LngLatBounds();
          for (const point of line) box.extend(point);
          map.fitBounds(box, {
            ...deliveryCameraTransition(reduceMotion),
            padding: fitPadding(32),
            pitch: map.getPitch(),
            bearing: map.getBearing(),
          });
        }
      }, [
        map,
        gl,
        styleReady,
        styleEpoch,
        previewGeometry,
        reduceMotion,
        surfaceVisible,
      ]);

      /*
       * --- O ENSAIO DE ROTA. Fora do laco de animacao, de proposito.
       *
       * Este effect nao chama `requestAnimationFrame`, nao cria laco e nao
       * toca `setPaintProperty`: ele escreve os dados UMA vez por ensaio e
       * para. O orcamento de quadro desta tela ja foi pago uma vez (o dono
       * relatou o mapa travando) e nao sera gasto de novo por um desenho que
       * nao se mexe.
       *
       * `styleEpoch` esta nas dependencias porque a troca de estilo do mapa
       * apaga toda fonte propria: sem ele, mudar de mapa operacional para
       * satelite com o ensaio aberto apagaria a rota em silencio.
       */
      useEffect(() => {
        if (!map || !gl || !styleReady || liveMapRef.current !== map) return;
        ensureSimLayers(map);
        const source = map.getSource(SIM_SOURCE);
        if (!source) return;
        if (!simRoute) {
          if (simDataSignature.current) source.setData(emptyCollection());
          simDataSignature.current = "";
          simMarker.current?.destroy();
          simMarker.current = null;
          return;
        }
        const assinatura = `${simRoute.lat},${simRoute.lng}:${
          simRoute.geometry?.map((point) => point.join(",")).join(";") ?? ""
        }`;
        if (assinatura === simDataSignature.current) return;
        simDataSignature.current = assinatura;

        // O PINO SEMPRE; a linha so quando ha rua medida. `destroy()` e nao
        // `marker.remove()`: o handle tambem solta os listeners de animacao
        // pendentes do elemento.
        simMarker.current?.destroy();
        simMarker.current = createMarker(gl, map, {
          lng: simRoute.lng,
          lat: simRoute.lat,
          html: simTargetMarkerHtml(deliveryPalette().routeSimulated),
          anchor: "center",
          interactive: false,
        });

        if (!simRoute.geometry || simRoute.geometry.length < 2) {
          source.setData(emptyCollection());
          // Sem rua medida nao ha trajeto para animar: a camera so pousa.
          map.jumpTo({ center: [simRoute.lng, simRoute.lat] });
          return;
        }
        const pontos = capRoutePoints(
          simRoute.geometry.map(([lng, lat]) => [lat, lng] as [number, number]),
        );
        const linha = pontos.map(toLngLat);
        source.setData({
          type: "FeatureCollection",
          features: [lineFeature(linha)],
        });
        const caixa = new gl.LngLatBounds();
        for (const ponto of linha) caixa.extend(ponto);
        map.fitBounds(caixa, {
          ...deliveryCameraTransition(reduceMotion),
          pitch: map.getPitch(),
          bearing: map.getBearing(),
          padding: fitPadding(32),
        });
      }, [map, gl, styleReady, styleEpoch, reduceMotion, simRoute]);

      // Selecao: classe do pin, tooltip, realce da rota e camera — camera e
      // tooltip suprimidos durante o planner.
      useEffect(() => {
        if (!map || liveMapRef.current !== map) return;
        // O selecionado tem de ser RICO (e nele que o balao abre e que a
        // camera mede visibilidade): a troca de selecao reescolhe o conjunto.
        reconcileRichPins("selection");
        for (const [id, marker] of pinMarkers.current) {
          marker.setSelected(id === selectedId);
          if (id !== selectedId) marker.setTipOpen(false);
        }
        /*
         * REALCE: a rota selecionada acende, as outras esmaecem. UM setData
         * em ROUTES_SOURCE quando a selecao gravada nas features muda (o
         * reconcile ja grava a selecao vigente ao reescrever rotas, entao
         * aqui so entra a troca de selecao com rotas paradas) — ou quando o
         * zoom trocou de NIVEL de detalhe (a colecao vem do cache). A rota
         * selecionada sobe para detalhe cheio na mesma escrita. O percorrido
         * de cada veiculo so recebe escrita quando o SEU estado muda.
         *
         * POR QUE NAO `setFeatureState` (26/09/2026): ele trocaria so a
         * PINTURA (opacidade/largura) sem tesselar de novo, e para o realce
         * puro bastaria. Mas selecionar tambem muda a GEOMETRIA — a corrida
         * selecionada passa a detalhe cheio e a que saiu da selecao volta ao
         * nivel do zoom —, e geometria so entra por `setData`. Uma escrita
         * por intencao do operador, com o realce dentro dela, e o minimo.
         */
        const selectedRun =
          selectedId !== null
            ? (runPlan.byDelivery.get(selectedId)?.run.id ?? null)
            : null;
        const focusRunId =
          selectedRun !== null && runLines.current.has(selectedRun)
            ? selectedRun
            : null;
        if (
          routesFocusWritten.current !== focusRunId ||
          routeLevelWritten.current !== detailLevel
        ) {
          routesFocusWritten.current = focusRunId;
          routeLevelWritten.current = detailLevel;
          runLines.current.level = detailLevel;
          map
            .getSource(ROUTES_SOURCE)
            ?.setData(routesCollection(runLines.current, focusRunId));
          diag.count("setDataCalls");
        }
        for (const entry of vehicles.current.values()) {
          const dimmed = focusRunId !== null && entry.runId !== focusRunId;
          if (entry.dimmed === dimmed) continue;
          entry.dimmed = dimmed;
          if (map.getLayer(entry.traveledLayerId)) {
            map.setPaintProperty(
              entry.traveledLayerId,
              "line-opacity",
              dimmed ? TRAVELED_MUTED_OPACITY : TRAVELED_OPACITY,
            );
          }
        }
        const selectedDelivery = selectedId
          ? (deliveries.find((delivery) => delivery.id === selectedId) ?? null)
          : null;
        const selectedMarker = selectedId
          ? pinMarkers.current.get(selectedId)
          : null;
        if (selectedMarker && selectedDelivery && !planningActive) {
          selectedMarker.setTipOpen(true);
          const cameraFrame = `${frame.top}:${frame.right}:${frame.bottom}:${frame.left}`;
          if (
            lastCameraSelection.current !== selectedId ||
            lastCameraFrame.current !== cameraFrame
          ) {
            lastCameraSelection.current = selectedId;
            lastCameraFrame.current = cameraFrame;
            /*
             * A CAMERA SO ANDA SE O QUE FOI SELECIONADO NAO ESTA NA TELA.
             *
             * Quem seleciona uma linha com a rota ja a vista esta olhando
             * para ela; puxar a camera por baixo do dedo e o que o comentario
             * do enquadramento inicial proibe para refetch, e vale aqui
             * tambem. Fora da tela, a rota inteira entra (fitBounds) — ou so
             * o pino, quando a entrega ainda nao tem rota. A conta usa os
             * espaco UTIL, descontando a doca e os controles medidos. Um
             * pino atras da doca ainda esta nos limites geograficos, mas nao
             * esta visivel. A moldura so reavalia em mudancas reais de layout;
             * refetch nao rouba a camera. Sob movimento reduzido ela pula.
             */
            const host = hostRef.current?.getBoundingClientRect();
            const pin = selectedMarker.root.getBoundingClientRect();
            // O layout ja esta fresco (as duas leituras acima): o tamanho do
            // host sai de graca e nao depende do observador ter rodado.
            if (hostRef.current)
              hostSize.current = {
                width: hostRef.current.clientWidth,
                height: hostRef.current.clientHeight,
              };
            const padding = fitPadding(32);
            const visible =
              selectedMarker.root.isConnected &&
              host &&
              pin.left >= host.left + padding.left &&
              pin.right <= host.right - padding.right &&
              pin.top >= host.top + padding.top &&
              pin.bottom <= host.bottom - padding.bottom;
            // A moto e da CORRIDA (V2-A03): ela enquadra a selecao so quando
            // a parada selecionada e a da vez — a perna dela e a da moto.
            const runEntry =
              selectedRun !== null
                ? vehicles.current.get(selectedRun)
                : undefined;
            const entry =
              runEntry && runEntry.leadId === selectedId ? runEntry : undefined;
            // Com o dedo no mapa a vista e do operador: nada agora e nada
            // guardado para o fim do gesto (V2-M12).
            if (!visible && !userGesture.current) {
              if (entry) {
                map.fitBounds(
                  [
                    [entry.bounds.west, entry.bounds.south],
                    [entry.bounds.east, entry.bounds.north],
                  ],
                  {
                    ...deliveryCameraTransition(reduceMotion),
                    pitch: map.getPitch(),
                    bearing: map.getBearing(),
                    padding,
                    maxZoom: 16,
                  },
                );
              } else {
                map.panTo([selectedDelivery.lng, selectedDelivery.lat], {
                  ...deliveryCameraTransition(reduceMotion),
                  padding,
                });
              }
            }
          }
        }
        if (selectedId === null) lastCameraSelection.current = null;
        refreshMarkerVisibility();
      }, [
        map,
        selectedId,
        deliveries,
        runPlan,
        planningActive,
        reduceMotion,
        theme,
        styleEpoch,
        frame,
        detailLevel,
        refreshMarkerVisibility,
        reconcileRichPins,
        diag,
      ]);

      // Assinatura de quem esta em movimento — reinicia o loop so quando muda.
      const movingSignature = useMemo(() => {
        const parts: string[] = [];
        for (const delivery of deliveries) {
          const placed = runPlan.byDelivery.get(delivery.id) ?? null;
          if (!placed || !movementStart(delivery, placed.stop)) continue;
          parts.push(
            [
              delivery.id,
              // A corrida manda no relogio da moto: quando a parada da vez
              // troca, o laco tem de renascer, ainda que a entrega em si nao
              // tenha mudado nada.
              placed.run.motionSignature,
              delivery.status,
              delivery.returnedAt ?? "",
              delivery.dispatchedAt ?? "",
              delivery.deliveredAt ?? "",
              // Os carimbos do motoboy param a moto: o laco tem de renascer
              // quando eles chegam, nao so quando o percurso muda.
              delivery.arrivedAt ?? "",
              delivery.courierReportedDeliveredAt ?? "",
              delivery.courierReportedReturnAt ?? "",
              delivery.routeDurationSec ?? "",
              delivery.returnRouteDurationSec ?? "",
            ].join(":"),
          );
        }
        return parts.sort().join("|");
      }, [deliveries, runPlan]);

      /*
       * O LACO DE ROTAS — existe so enquanto ha percurso pendente NA TELA e a
       * superficie esta visivel (aba visivel, host com area). Posicao deriva do
       * tempo absoluto; velocidade/offset/estilo rearmam o scheduler
       * mesmo depois de uma chegada. Reduced motion recebe a posicao atual a
       * cada segundo, sem congelar entregadores em movimento.
       *
       * ORCAMENTO DE REPAINT (o "trava" do notebook de GPU integrada):
       *  - um passo a cada MAP_LOOP_STEP_MS (8/s), por timer — nunca por
       *    quadro: a fase do tracejado e o `line-trim-offset` mudam nesse ritmo
       *    e todas as escritas de um passo caem no MESMO repaint do WebGL, com
       *    1 ou com 5 rotas;
       *  - a posicao do marcador (DOM) a cada MAP_POSITION_STEP_MS (4 Hz);
       *  - PARA de verdade (nenhum timer) quando nenhuma rota em andamento
       *    intersecta o viewport — `moveend`/`resize` acordam; PAUSA entre
       *    `movestart` e `moveend` (syncCamera) e com a aba oculta
       *    (`surfaceVisible`, de `document.visibilityState`);
       *  - enquanto vivo, marca `data-map-busy="routes"`: o vidro fica sem
       *    blur ate o laco parar.
       * O halo e o esmaecer nao ganham quadro: continuam por evento.
       */
      useEffect(() => {
        if (!map || !styleReady || !movingSignature || !surfaceVisible) return;
        if (liveMapRef.current !== map) return;
        const animatedVehicles = vehicles.current;
        /*
         * A VIDA DO LACO (M10, 27/09/2026). Cada `wake` (aba de volta, camera
         * parada, laco recriado) abre uma vida nova: o que aconteceu enquanto
         * o laco dormia nao e reproduzido. A CHEGADA so e anunciada quando a
         * moto foi vista A CAMINHO nesta mesma vida — uma chegada que se deu
         * com a aba oculta ja e passado, e o burst dela minutos depois seria
         * um evento atrasado com cara de agora.
         */
        let life = 0;
        const seenInLife = new WeakMap<VehicleEntry, number>();
        // A rajada do tracejado so reacende com movimento NOVO (ver
        // `ROUTE_FLOW_BURST_CYCLES`): o laco que renasce pelo mesmo conjunto
        // de rotas continua de onde a rajada estava — normalmente, parada.
        const burst = routeFlowBurst.current;
        if (burst.signature !== movingSignature) {
          burst.signature = movingSignature;
          burst.stepsLeft = ROUTE_FLOW_BURST_STEPS;
        }
        /*
         * O PASSO QUE FOI AGENDADO (04/10/2026). Escorrendo, o laco anda a
         * MAP_LOOP_STEP_MS (8/s), o ritmo do tracejado; depois da rajada so
         * resta a posicao, e o passo vira o da posicao (4/s; 2/s no leve). O
         * medidor de qualidade recebe o passo que de fato foi agendado — com o
         * passo antigo ele leria 250 ms como "atraso" de um passo de 125.
         */
        let scheduledDelayMs = liteRef.current
          ? MAP_LOOP_STEP_LITE_MS
          : MAP_LOOP_STEP_MS;
        let wantsFlowStep = true;
        const renderVehicles = () => {
          if (liveMapRef.current !== map) return false;
          const now = Date.now() + clockOffsetRef.current;
          const focused = document.activeElement;
          const simSpeed = simSpeedRef.current;
          // O MODO LEVE, lido por passo: ele alonga o passo e o intervalo da
          // posicao e cala o tracejado; nao mexe em dado nenhum.
          const lite = liteRef.current;
          const positionStepMs = lite
            ? MAP_POSITION_STEP_LITE_MS
            : MAP_POSITION_STEP_MS;
          // O medidor de qualidade ve cada passo (relogio monotono) e o passo
          // que se tentou cumprir; e dele que o veredito 'lite' nasce.
          qualityMeter.current?.recordStep(performance.now(), scheduledDelayMs);
          // A escala da tela neste passo: quantos metros cabem num pixel CSS
          // no centro do mapa. E ela que decide se a moto andou o bastante
          // para valer um repaint (`movedAtLeastPixel`).
          let metersPerPx = Number.NaN;
          try {
            metersPerPx = metersPerCssPixel(map.getCenter().lat, map.getZoom());
          } catch {
            // Estilo em transicao: o criterio antigo (0,05% do percurso) vale.
          }
          // Alguem em rota NA TELA: e so isto que mantem o laco vivo.
          let activeVisible = false;
          for (const [id, entry] of animatedVehicles) {
            // POSICAO REAL no ar: o marcador simulado fica fora da tela e o
            // trilho volta inteiro ao "por percorrer" — progresso simulado por
            // cima de uma posicao real seria uma terceira historia. A ROTA
            // continua desenhada (source e layer nunca sairam).
            if (entry.live) {
              entry.marker.hide();
              entry.lastFrac = -1;
              if (
                entry.traveledTrim !== 0 &&
                map.getLayer(entry.traveledLayerId)
              ) {
                entry.traveledTrim = 0;
                map.setPaintProperty(
                  entry.traveledLayerId,
                  "line-trim-offset",
                  [0, 1],
                );
              }
              continue;
            }
            const elapsed = ((now - entry.dispatchedMs) / 1000) * simSpeed;
            // O RELATO DO MOTOBOY MANDA NO ETA: com carimbo ("Cheguei",
            // "Entreguei", "Voltei") o percurso acabou ali, e a moto para na
            // porta em vez de rastejar ate o fim do tempo prometido.
            const frac =
              entry.haltMs !== null
                ? 1
                : Math.max(
                    0,
                    Math.min(
                      1,
                      entry.durationSec > 0 ? elapsed / entry.durationSec : 1,
                    ),
                  );
            if (!Number.isFinite(frac)) continue;
            const moving = frac < 1 && simSpeed > 0 && entry.total > 0;
            const visible =
              id === selectedIdRef.current ||
              (focused !== null && entry.marker.root.contains(focused)) ||
              routeIntersectsViewport(entry.bounds, viewportBounds.current);
            entry.marker.setMoving(moving && visible && !reduceMotion);
            // PARADO no destino (dado real: chegou e a posicao nao muda
            // mais). Ha quanto tempo: o carimbo do motoboy quando ele existe
            // — parada relatada e dado real, nao simulacao —, senao o relogio
            // simulado de chegada, o mesmo de `simulationArrived`. Sem
            // movimento, nenhuma classe.
            const arrivalMs =
              entry.haltMs ??
              (simSpeed > 0
                ? entry.dispatchedMs + (entry.durationSec * 1000) / simSpeed
                : Number.NaN);
            entry.marker.setParked(
              frac === 1 && !reduceMotion && Number.isFinite(arrivalMs)
                ? Math.max(0, now - arrivalMs)
                : null,
            );
            // Rota inteira fora da tela: nenhum calculo de posicao ou write.
            // O laco para; `moveend` o acorda e o relogio traz a posicao atual.
            if (!visible) {
              entry.marker.hide();
              continue;
            }
            activeVisible ||= moving;
            const seenBefore = seenInLife.get(entry) === life;
            seenInLife.set(entry, life);
            // Terminado ja desenhado: nenhum pointAt, Marker ou paint extra.
            if (frac === 1 && entry.lastFrac === 1) continue;
            // A posicao (DOM) e o trim (WebGL) andam JUNTOS, a <= 4 Hz e so
            // quando a moto andou ao menos um pixel na tela desde a ultima
            // escrita (lib/map-animation.ts, `MAP_MIN_MOVE_PX`): no zoom 13 a
            // 30 km/h e ~1 escrita por segundo, e nao 8. A primeira escrita
            // desta vida do laco e a chegada nao esperam.
            const due =
              frac === 1 ||
              entry.lastFrac < 0 ||
              (now - entry.lastPositionMs >= positionStepMs &&
                movedAtLeastPixel(
                  entry.lastFrac,
                  frac,
                  entry.total,
                  metersPerPx,
                ));
            if (due) {
              entry.lastPositionMs = now;
              const { pos, brg } = pointAt(
                entry.pts,
                entry.cum,
                frac * entry.total,
              );
              entry.marker.setLngLat(pos[1], pos[0]);
              entry.marker.syncVisibility(
                viewportBounds.current,
                id === selectedIdRef.current,
                focused,
              );
              // Rumo continuo: a folha suaviza a rotacao com `transition`
              // (400 ms), e um salto de 359 para 1 grau nao gira ao contrario.
              const bearing = unwrapBearing(entry.lastBearing, brg);
              if (!(Math.abs(bearing - entry.lastBearing) < 0.5)) {
                entry.lastBearing = bearing;
                entry.marker.setBearing(bearing);
              }
            }
            // CHEGADA: `frac` cruza 1 pela primeira vez NESTA vida do laco
            // (lastFrac -1 e o veiculo que ja nasceu chegado — sem burst; e
            // `seenBefore` falso e a chegada que se deu com o laco dormindo).
            // A classe entra uma vez e sai no `animationend`; nada por quadro.
            if (
              seenBefore &&
              frac === 1 &&
              entry.lastFrac >= 0 &&
              entry.lastFrac < 1 &&
              !reduceMotion
            ) {
              entry.marker.flash("is-arrived-burst", "rd-veh-arrive");
            }
            if (
              (due || frac === 0) &&
              frac !== entry.lastFrac &&
              map.getLayer(entry.traveledLayerId)
            ) {
              entry.lastFrac = frac;
              entry.traveledTrim = frac;
              map.setPaintProperty(entry.traveledLayerId, "line-trim-offset", [
                frac,
                1,
              ]);
            }
          }
          // O tracejado so escorre com alguem EM ROTA NA TELA, e so durante a
          // rajada (`ROUTE_FLOW_BURST_CYCLES` voltas depois de movimento
          // novo). Fora disso, repouso: uma rota "viva" para sempre e enfeite
          // que gasta repaint para nao dizer nada. No modo leve ele nem
          // comeca: e a primeira decoracao a sair.
          const flowing =
            activeVisible &&
            !reduceMotion &&
            !lite &&
            burst.stepsLeft > 0 &&
            Boolean(map.getLayer(ROUTES_FLOW));
          wantsFlowStep = flowing;
          if (flowing) {
            const step =
              Math.floor(now / MAP_LOOP_STEP_MS) % ROUTE_FLOW_STEPS.length;
            if (step !== routeFlowStep.current) {
              routeFlowStep.current = step;
              burst.stepsLeft -= 1;
              map.setPaintProperty(ROUTES_FLOW, "line-dasharray", [
                ...ROUTE_FLOW_STEPS[step],
              ]);
            }
          } else if (routeFlowStep.current !== -1) {
            // Voltar a fase de repouso: sem isso a rota congelaria numa fase
            // qualquer, e a proxima entrega comecaria com o tracejado torto.
            routeFlowStep.current = -1;
            if (map.getLayer(ROUTES_FLOW)) {
              map.setPaintProperty(ROUTES_FLOW, "line-dasharray", [
                ...ROUTE_FLOW_REST,
              ]);
            }
          }
          animationHasFrames.current = activeVisible && !reduceMotion;
          // O laco vivo repinta o mapa a cada passo: vidro sem blur ate parar.
          // Sob movimento reduzido o passo e de 1 s — nao vale tirar o vidro.
          busyFlag.current?.set("routes", activeVisible && !reduceMotion);
          return activeVisible;
        };
        const loop = createMapAnimationLoop({
          render: renderVehicles,
          requestFrame: (tick) => window.requestAnimationFrame(tick),
          cancelFrame: (frame) => window.cancelAnimationFrame(frame),
          setTimer: (tick, delay) => window.setTimeout(tick, delay),
          clearTimer: (timer) => window.clearTimeout(timer),
          reducedMotion: reduceMotion,
          // Cadencia maxima por construcao: um passo a cada 125 ms, por timer,
          // so enquanto o tracejado escorre; depois, o passo da posicao
          // (250 ms; no modo leve 250 e 500 ms). Lido por passo — o modo
          // troca sem rearmar.
          getDelayMs: () => {
            const lite = liteRef.current;
            scheduledDelayMs = wantsFlowStep
              ? lite
                ? MAP_LOOP_STEP_LITE_MS
                : MAP_LOOP_STEP_MS
              : lite
                ? MAP_POSITION_STEP_LITE_MS
                : MAP_POSITION_STEP_MS;
            return scheduledDelayMs;
          },
          // Todo `wake` (moveend, superficie de volta, laco recriado) vem
          // depois de uma pausa deliberada: o medidor nao pode ler a duracao
          // do arraste como um passo lento (26/09/2026).
          onWake: () => {
            life += 1;
            qualityMeter.current?.markGap();
          },
        });
        animationLoop.current = loop;
        diag.count("loopsAlive");
        // No meio de um arraste o laco nasce suspenso; `moveend` o acorda.
        if (!cameraMoving.current) loop.wake();
        return () => {
          loop.dispose();
          diag.count("loopsAlive", -1);
          animationHasFrames.current = false;
          busyFlag.current?.set("routes", false);
          if (animationLoop.current === loop) animationLoop.current = null;
          for (const entry of animatedVehicles.values())
            entry.marker.setMoving(false);
          // O laco morre com a fase que estava escrita; devolver o repouso
          // evita que a proxima montagem herde um tracejado no meio do passo.
          if (routeFlowStep.current !== -1) {
            routeFlowStep.current = -1;
            if (liveMapRef.current === map && map.getLayer(ROUTES_FLOW)) {
              map.setPaintProperty(ROUTES_FLOW, "line-dasharray", [
                ...ROUTE_FLOW_REST,
              ]);
            }
          }
        };
      }, [
        map,
        styleReady,
        styleEpoch,
        vehicleEpoch,
        movingSignature,
        reduceMotion,
        surfaceVisible,
        clockOffsetMs,
        simSpeed,
        courierById,
        showDelivered,
        t,
        diag,
      ]);

      useImperativeHandle(
        ref,
        () => ({
          recenter: () => {
            if (!map || !gl || liveMapRef.current !== map) return;
            const visible = deliveries.filter(
              (delivery) =>
                showDelivered ||
                delivery.status !== "DELIVERED" ||
                !delivery.returnedAt,
            );
            const box = new gl.LngLatBounds();
            box.extend([originLng, originLat]);
            for (const delivery of visible)
              box.extend([delivery.lng, delivery.lat]);
            if (box.isEmpty()) {
              map.jumpTo({ center: [originLng, originLat], zoom: 14 });
            } else {
              map.fitBounds(box, {
                ...deliveryCameraTransition(reduceMotion),
                pitch: map.getPitch(),
                bearing: map.getBearing(),
                padding: fitPadding(24),
                maxZoom: 16,
              });
            }
          },
        }),
        [
          map,
          gl,
          deliveries,
          showDelivered,
          originLat,
          originLng,
          reduceMotion,
        ],
      );

      return (
        <>
          <div className="rd-map rd-mbx-root" data-map-engine="mapbox">
            <div ref={hostRef} className="rd-mbx-host" />
            {loadFailed ? (
              <div className="rd-mbx-status is-error" role="alert">
                {t("delivery.map.mapboxError")}
              </div>
            ) : !styleReady ? (
              <div className="rd-mbx-status">
                {t("delivery.map.mapboxLoading")}
              </div>
            ) : null}
            {styleReady && !loadFailed && mapAccessDenied ? (
              <div
                className="rd-mbx-access-warning"
                role="status"
                aria-live="polite"
              >
                {t("delivery.map.accessError")}
              </div>
            ) : null}
          </div>
          <MapLightDestinationsSlot
            store={lightPinsStore}
            label={t("delivery.map.lightPinsList")}
            onSelect={onSelectRef}
          />
        </>
      );
    },
  ),
);

/** Keep the exact palette while leaving coordinates in the SDK worker. */
function zoneColorExpression(palette: ReturnType<typeof deliveryPalette>) {
  return mapColorExpression(
    "paletteIndex",
    palette.zones.map((color, index) => [index, color]),
    palette.zones[0],
  );
}

function applyOverlayPalette(
  map: MapboxMap,
  writer: ReturnType<typeof createMapPaintWriter>,
  runs: RunLineRegistry,
  palette: ReturnType<typeof deliveryPalette>,
  theme: "dark" | "light",
) {
  const zones = zoneColorExpression(palette);
  for (const layer of [ZONES_FILL, REACH_FILL]) {
    writer.set(map, layer, "fill-color", zones);
  }
  for (const layer of [ZONES_LINE, REACH_LINE]) {
    writer.set(map, layer, "line-color", zones);
  }
  writer.set(
    map,
    PINS_LIGHT_CIRCLE,
    "circle-color",
    mapColorExpression(
      "status",
      Object.entries(palette.status),
      palette.status.PENDING,
    ),
  );
  writer.set(
    map,
    ROUTES_REMAINING,
    "line-color",
    mapColorExpression(
      "runId",
      [...runs].map(([id, run]) => [id, run.color]),
      palette.status.DISPATCHED,
    ),
  );
  for (const layer of [ROUTES_CASING, ROUTES_FLOW, ROUTES_STRAIGHT]) {
    writer.set(map, layer, "line-color", casingColorFor(theme));
  }
  for (const layer of [PREVIEW_HALO, PREVIEW_LINE]) {
    writer.set(map, layer, "line-color", palette.routeSelected);
  }
  for (const layer of [SIM_HALO, SIM_LINE]) {
    writer.set(map, layer, "line-color", palette.routeSimulated);
  }
}

/**
 * A camada dos pinos LEVES: circulo na cor do estado (a mesma `--rd` do pino
 * rico), borda branca (a mesma borda) — mais grossa quando a espera e longa,
 * que e o anel do pino rico — e o numero da parada por cima. Slot "top":
 * acima do basemap, abaixo dos marcadores HTML. `circle-emissive-strength`
 * pela mesma razao das rotas: o preset `night` escureceria a cor do estado.
 */
function ensureLightPinLayers(map: MapboxMap): void {
  if (map.getSource(PINS_LIGHT_SOURCE)) return;
  const palette = deliveryPalette();
  map.addSource(PINS_LIGHT_SOURCE, {
    type: "geojson",
    data: emptyCollection(),
  });
  map.addLayer({
    id: PINS_LIGHT_CIRCLE,
    type: "circle",
    source: PINS_LIGHT_SOURCE,
    slot: "top",
    paint: {
      "circle-color": mapColorExpression(
        "status",
        Object.entries(palette.status),
        palette.status.PENDING,
      ),
      "circle-radius": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        4,
        14,
        6.5,
        17,
        8,
      ],
      "circle-stroke-color": LIGHT_PIN_STROKE,
      "circle-stroke-width": ["case", ["==", ["get", "waiting"], 1], 3, 2],
      "circle-emissive-strength": 1,
    },
  });
  map.addLayer({
    id: PINS_LIGHT_LABEL,
    type: "symbol",
    source: PINS_LIGHT_SOURCE,
    slot: "top",
    layout: {
      "text-field": ["get", "label"],
      "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
      "text-size": 10,
      "text-allow-overlap": true,
      "text-ignore-placement": true,
    },
    paint: {
      "text-color": LIGHT_PIN_STROKE,
      "text-emissive-strength": 1,
    },
  });
}

// Sources/layers estaticos criados uma vez por Map (idempotente por getSource).
function ensureRouteLayers(map: MapboxMap): void {
  if (map.getSource(ROUTES_SOURCE)) return;
  map.addSource(ROUTES_SOURCE, { type: "geojson", data: emptyCollection() });
  // A rua fica fora do trecho em linha reta; ele tem camada propria (D5).
  const street = ["!=", ["get", "straight"], 1];
  const casing = lineLayer(ROUTES_CASING, ROUTES_SOURCE, "", 9, 0.45, {
    filter: street,
  });
  const remaining = lineLayer(ROUTES_REMAINING, ROUTES_SOURCE, "", 4.5, 0.9, {
    filter: street,
  });
  const flow = lineLayer(ROUTES_FLOW, ROUTES_SOURCE, "", 2, 0.7, {
    dash: [...ROUTE_FLOW_REST],
    filter: street,
  });
  // O TRECHO EM LINHA RETA: pontilhado, apagado, sem moto — "sem tracado de
  // rua", e nao uma rua desenhada (Entregas V3 5.4).
  const straight = lineLayer(
    ROUTES_STRAIGHT,
    ROUTES_SOURCE,
    casingColorFor(readThemeAttribute()),
    2.5,
    0.55,
    { dash: [0.5, 3], filter: ["==", ["get", "straight"], 1] },
  );
  /*
   * A ARESTA. Cor do TEMA (nao da rota) e 2,25px de sobra de cada lado do
   * nucleo — o bastante para o olho ler uma borda, pouco o bastante para nao
   * virar um borrao quando duas rotas se cruzam.
   */
  casing.paint = {
    ...casing.paint,
    "line-color": casingColorFor(readThemeAttribute()),
    "line-opacity": routeCase(0.6, 0.12, 0.45),
    "line-width": routeCase(12, 9, 9),
  };
  /*
   * O NUCLEO, agora com a MESMA presenca do trecho ja percorrido: 0,98 contra
   * os 0,98 de `TRAVELED_OPACITY`, e 0,3 esmaecido contra os 0,3 de
   * `TRAVELED_MUTED_OPACITY`. A rota deixa de ser duas metades com forcas
   * diferentes e passa a ser uma linha so, em que o percorrido e o que falta
   * pesam igual — que e a verdade: as duas metades sao o mesmo caminho.
   *
   * `line-emissive-strength` existe porque o preset `night` do Mapbox Standard
   * aplica a iluminacao da cena a TODA linha customizada: sem ele a rota nasce
   * escurecida no tema escuro, que e metade do defeito que este bloco conserta.
   */
  remaining.paint = {
    ...remaining.paint,
    "line-color": deliveryPalette().status.DISPATCHED,
    "line-opacity": routeCase(TRAVELED_OPACITY, TRAVELED_MUTED_OPACITY, 0.9),
    "line-width": routeCase(6, 4.5, 4.5),
    "line-emissive-strength": 1,
  };
  /*
   * O FLUXO. Fino e na cor da aresta, por cima do nucleo solido: o que anda e
   * uma marca sobre a linha, e nao mais a linha inteira aparecendo e sumindo.
   * E a unica camada das tres que o laco de animacao escreve.
   */
  flow.paint = {
    ...flow.paint,
    "line-color": casingColorFor(readThemeAttribute()),
    "line-opacity": routeCase(0.85, 0.12, 0.6),
    "line-width": routeCase(2.5, 2, 2),
    "line-emissive-strength": 1,
  };
  map.addLayer(casing);
  map.addLayer(remaining);
  map.addLayer(flow);
  map.addLayer(straight);
}

function ensureZoneLayers(map: MapboxMap): void {
  if (map.getSource(ZONES_SOURCE)) return;
  const color = zoneColorExpression(deliveryPalette());
  map.addSource(ZONES_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: ZONES_FILL,
    type: "fill",
    source: ZONES_SOURCE,
    slot: "bottom",
    paint: { "fill-color": color, "fill-opacity": 0.06 },
  });
  map.addLayer({
    id: ZONES_LINE,
    type: "line",
    source: ZONES_SOURCE,
    slot: "bottom",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": color,
      "line-opacity": 0.5,
      "line-width": 1.5,
      "line-dasharray": [2, 2],
    },
  });
}

/**
 * F13(b) — camada do alcance real. Fica no slot "bottom", junto das zonas, para
 * nunca cobrir pin, rota ou veiculo: e contexto de decisao, nao operacao.
 */
function ensureReachLayers(map: MapboxMap): void {
  if (map.getSource(REACH_SOURCE)) return;
  const color = zoneColorExpression(deliveryPalette());
  map.addSource(REACH_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: REACH_FILL,
    type: "fill",
    source: REACH_SOURCE,
    slot: "bottom",
    paint: { "fill-color": color, "fill-opacity": 0.1 },
  });
  map.addLayer({
    id: REACH_LINE,
    type: "line",
    source: REACH_SOURCE,
    slot: "bottom",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": color,
      "line-opacity": 0.75,
      "line-width": 2,
    },
  });
}

/*
 * UMA CAMADA SO, TRACEJADA — e nenhuma rota real e assim.
 *
 * O preview de despacho tem halo, traco e fluxo; a rota ensaiada tem uma
 * linha pontilhada e mais nada. A diferenca de FORMA e o que deixa o dono
 * distinguir o que existe do que ele imaginou sem precisar ler legenda
 * nenhuma, e sem gastar mais duas camadas de GL por ensaio.
 */
function ensureSimLayers(map: MapboxMap): void {
  if (map.getSource(SIM_SOURCE)) return;
  map.addSource(SIM_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  /* HALO POR BAIXO, LINHA POR CIMA — duas camadas, e a conta ja foi paga.
     O tracejado sozinho compete com os nomes de rua; o halo abre espaco para
     ele e faz o ensaio ler tambem no satelite, onde o fundo e foto. Sao duas
     camadas estaticas, escritas uma vez por ensaio: nao entram no laco. */
  const tomDoEnsaio = deliveryPalette().routeSimulated;
  map.addLayer(lineLayer(SIM_HALO, SIM_SOURCE, tomDoEnsaio, 11, 0.22));
  map.addLayer(
    lineLayer(SIM_LINE, SIM_SOURCE, tomDoEnsaio, 4, 0.95, {
      dash: [0.9, 1.6],
    }),
  );
}

function ensurePreviewLayers(map: MapboxMap): void {
  if (map.getSource(PREVIEW_SOURCE)) return;
  const palette = deliveryPalette();
  map.addSource(PREVIEW_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  const layers = [
    lineLayer(PREVIEW_HALO, PREVIEW_SOURCE, palette.routeSelected, 13, 0.16),
    lineLayer(PREVIEW_LINE, PREVIEW_SOURCE, palette.routeSelected, 6, 0.98),
    lineLayer(PREVIEW_FLOW, PREVIEW_SOURCE, "white", 2, 0.82, {
      dash: [1, 7.5],
    }),
  ];
  for (const layer of layers) {
    layer.paint = { ...layer.paint, "line-emissive-strength": 1 };
    map.addLayer(layer);
  }
}
