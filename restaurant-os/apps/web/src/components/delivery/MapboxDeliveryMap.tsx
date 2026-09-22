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
import type { DeliveryCourier, DeliveryDto, DeliveryZone } from "../../lib/api";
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
  MAP_LOOP_STEP_MS,
  MAP_POSITION_STEP_MS,
} from "../../lib/map-animation";
import {
  createMapBusyFlag,
  mapBusyTarget,
  type MapBusyFlag,
} from "../../lib/map-busy";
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
import {
  STATUS_META,
  brl,
  capRoutePoints,
  courierLiveMarkerHtml,
  cumulative,
  deliveryPalette,
  deliveryPinHtml,
  escapeHtml,
  framePadding,
  type MapFrame,
  movementPath,
  movementStart,
  originMarkerHtml,
  planRuns,
  pointAt,
  RUN_LINE_MAX_POINTS,
  routeGeometrySignature,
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
 * camadas de vetor (zonas/rotas) sao GeoJSON sources; origem/pins/veiculo sao
 * mapboxgl.Marker com elemento HTML proprio. Reconciliacao por assinatura: um
 * refetch com os mesmos dados nao recria markers nem reescreve sources.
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
  reduceMotion: boolean;
  /**
   * Area coberta pela doca e pelos controles. Orienta o enquadramento e
   * mantem a selecao visivel quando o operador abre ou recolhe a doca.
   */
  frame: MapFrame;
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
 */
interface RunLine {
  line: LngLatLike[];
  color: string;
}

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

function readThemeAttribute(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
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
 */
function applyMapKindConfig(
  target: MapboxMap,
  kind: MapKind,
  perspective: DeliveryMapPerspective,
): void {
  try {
    target.setConfigProperty(
      "basemap",
      "lightPreset",
      lightPresetFor(readThemeAttribute()),
    );
    if (kind !== "satellite") {
      target.setConfigProperty(
        "basemap",
        "theme",
        kind === "focus" ? "faded" : "default",
      );
      target.setConfigProperty(
        "basemap",
        "show3dObjects",
        perspective === "tilted",
      );
    }
    target.setConfigProperty(
      "basemap",
      "showPointOfInterestLabels",
      kind === "operational",
    );
    target.setConfigProperty(
      "basemap",
      "showTransitLabels",
      kind === "operational",
    );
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
  let tip: HTMLSpanElement | null = null;
  const setTip = (html: string) => {
    if (!tip) {
      tip = document.createElement("span");
      tip.className = "rd-mbx-tip";
      root.appendChild(tip);
    }
    renderTrustedMarkup(tip, html);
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
      renderTrustedMarkup(content, html);
      vehicleEl = content.querySelector<HTMLElement>(".rd-veh");
    },
    setBearing: (deg) => {
      vehicleEl?.style.setProperty("--bearing", `${deg}deg`);
    },
    setLabel: (label) => {
      root.setAttribute("aria-label", label);
      root.setAttribute("title", label);
    },
    setTip,
    setTipOpen: (open) => tip?.classList.toggle("is-open", open),
    flash,
    setSelected: (selected) => {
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
  runs: ReadonlyMap<string, RunLine>,
  focusRunId: string | null,
): FeatureCollection {
  const features: GeoFeature[] = [];
  for (const [id, run] of runs) {
    features.push(
      lineFeature(run.line, {
        color: run.color,
        selected: id === focusRunId ? 1 : 0,
        muted: focusRunId !== null && id !== focusRunId ? 1 : 0,
      }),
    );
  }
  return { type: "FeatureCollection", features };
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
        reduceMotion,
        frame,
        onFail,
        reachability = null,
      },
      ref,
    ) {
      const { t } = useTranslation();
      const hostRef = useRef<HTMLDivElement | null>(null);
      const [gl, setGl] = useState<MapboxGL | null>(null);
      const [map, setMap] = useState<MapboxMap | null>(null);
      const liveMapRef = useRef<MapboxMap | null>(null);
      const [styleReady, setStyleReady] = useState(false);
      const [styleEpoch, setStyleEpoch] = useState(0);
      const [vehicleEpoch, setVehicleEpoch] = useState(0);
      const [surfaceVisible, setSurfaceVisible] = useState(true);
      const [loadFailed, setLoadFailed] = useState(false);
      const [mapAccessDenied, setMapAccessDenied] = useState(false);
      const [theme, setTheme] = useState<"dark" | "light">(readThemeAttribute);

      const originShape = useRef<{
        signature: string;
        marker: MarkerHandle;
      } | null>(null);
      const pinMarkers = useRef<Map<string, MarkerHandle>>(new Map());
      const pinSignatures = useRef<Map<string, string>>(new Map());
      const vehicles = useRef<Map<string, VehicleEntry>>(new Map());
      /** As linhas encadeadas por corrida, na ordem em que foram escritas. */
      const runLines = useRef<Map<string, RunLine>>(new Map());
      /** Assinatura do que esta escrito em ROUTES_SOURCE (corridas + cores). */
      const routesWritten = useRef("");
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
      /** Escreve `data-map-busy` na raiz `.rd-page` (ver lib/map-busy.ts). */
      const busyFlag = useRef<MapBusyFlag | null>(null);
      const selectedIdRef = useRef(selectedId);
      const previewDataSignature = useRef("");
      const simDataSignature = useRef("");
      const simMarker = useRef<MarkerHandle | null>(null);
      const clockOffsetRef = useRef(clockOffsetMs);
      const simSpeedRef = useRef(simSpeed);
      const frameRef = useRef(frame);
      // O padding do enquadramento: a moldura mais um respiro, se couber.
      const fitPadding = (inner: number) =>
        framePadding(
          frameRef.current,
          {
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
      useEffect(() => {
        clockOffsetRef.current = clockOffsetMs;
      }, [clockOffsetMs]);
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
        () => planRuns(deliveries, { lat: originLat, lng: originLng }),
        [deliveries, originLat, originLng],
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

      // Cria o Map UMA vez (o tema nao recria — trocamos so o lightPreset).
      useEffect(() => {
        const host = hostRef.current;
        if (!gl || !host) return;
        const mountedPinMarkers = pinMarkers.current;
        const mountedPinSignatures = pinSignatures.current;
        const mountedVehicles = vehicles.current;
        const mountedRunLines = runLines.current;
        const mountedLiveMarkers = liveMarkers.current;
        const mountedLiveSignatures = liveSignatures.current;
        const canvas = document.createElement("div");
        canvas.className = "rd-mbx-canvas";
        host.appendChild(canvas);
        const created = new gl.Map({
          container: canvas,
          style: activeStyleRef.current,
          center: [originLng, originLat],
          zoom: 13,
          pitch: perspectiveRef.current === "tilted" ? 48 : 0,
          projection: "globe",
          attributionControl: { compact: true },
          antialias: true,
          logoPosition: "bottom-right",
          // Cross-fade curto dos tiles: percebido como carregamento mais rapido.
          fadeDuration: 150,
        });
        liveMapRef.current = created;
        setMapAccessDenied(false);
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
        const onMapClick = () => {
          clearSelection();
        };
        const onMapKeyDown = (event: KeyboardEvent) => {
          if (event.key !== "Escape" || !clearSelection()) return;
          event.preventDefault();
          event.stopPropagation();
        };
        created.on("click", onMapClick);
        host.addEventListener("keydown", onMapKeyDown);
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
        // reconcile reconstruir tudo, e reaplica a config do tipo atual.
        created.on("style.load", () => {
          styleLoaded.done = true;
          window.clearTimeout(deadline.id);
          applyMapKindConfig(
            created,
            mapKindRef.current,
            perspectiveRef.current,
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
          previewDataSignature.current = "";
          setStyleReady(true);
          setStyleEpoch((epoch) => epoch + 1);
        });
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
        const watchedCanvas = {
          resize() {
            created.resize();
            const hasArea = canvas.clientWidth > 0 && canvas.clientHeight > 0;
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
          document.removeEventListener("visibilitychange", refreshDeadline);
          // React disposes this effect before the animation effect. Mapbox
          // deletes its style in remove(), so later cleanup must not query it.
          if (liveMapRef.current === created) liveMapRef.current = null;
          mountedGpsMotion.dispose();
          if (gpsMotion.current === mountedGpsMotion) gpsMotion.current = null;
          animationLoop.current?.dispose();
          animationLoop.current = null;
          created.off("error", onMapError);
          created.off("click", onMapClick);
          host.removeEventListener("keydown", onMapKeyDown);
          resizeObserver.disconnect();
          setMap(null);
          setStyleReady(false);
          for (const [, entry] of mountedVehicles)
            removeVehicleEntry(created, entry);
          mountedVehicles.clear();
          for (const [, marker] of mountedPinMarkers) marker.destroy();
          mountedPinMarkers.clear();
          mountedPinSignatures.clear();
          for (const [, marker] of mountedLiveMarkers) marker.destroy();
          mountedLiveMarkers.clear();
          mountedLiveSignatures.clear();
          originShape.current?.marker.destroy();
          originShape.current = null;
          lastZonesSignature.current = "";
          lastReachSignature.current = "";
          previewFitSignature.current = "";
          initialFitDone.current = false;
          lastCameraSelection.current = null;
          lastCameraFrame.current = "";
          viewportBounds.current = null;
          previewDataSignature.current = "";
          created.remove();
          canvas.remove();
        };
      }, [gl, originLat, originLng, giveUp]);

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
        applyMapKindConfig(map, mapKind, perspective);
        /*
         * A ARESTA DA ROTA SEGUE O TEMA, e precisa ser reescrita AQUI.
         *
         * `ensureRouteLayers` roda uma vez por Map: ela pinta a aresta com o
         * tema do nascimento e nunca mais. Trocar o tema nao recria o Map (so
         * o `lightPreset` muda), entao sem estas duas linhas a rota ficaria
         * com aresta escura sobre o mapa escuro — invisivel, que e exatamente
         * o defeito que a aresta existe para consertar, so que ao contrario.
         *
         * Duas escritas de paint numa troca de tema. Nao e por quadro.
         */
        const casingColor = casingColorFor(theme);
        for (const layerId of [ROUTES_CASING, ROUTES_FLOW]) {
          if (map.getLayer(layerId)) {
            map.setPaintProperty(layerId, "line-color", casingColor);
          }
        }
      }, [map, styleReady, theme, mapKind, perspective]);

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
        for (const [id, entry] of vehicles.current) {
          entry.marker.syncVisibility(
            viewportBounds.current,
            id === selectedIdRef.current,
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
        refreshMarkerVisibility();
        map.on("move", scheduleViewportRefresh);
        map.on("moveend", refreshMarkerVisibility);
        map.on("resize", refreshMarkerVisibility);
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
        const syncCamera = (event?: unknown) => {
          const type = (event as { type?: string } | undefined)?.type;
          if (liveMapRef.current !== map) return;
          const moving = type === "idle" ? false : map.isMoving();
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
          map.off("resize", refreshMarkerVisibility);
          for (const type of CAMERA_EVENTS) map.off(type, syncCamera);
          cameraMoving.current = false;
          busy.clear();
          if (busyFlag.current === busy) busyFlag.current = null;
        };
      }, [map, refreshMarkerVisibility]);

      // Suspende o trabalho proprio quando a aba/painel esta oculto. Ao reaparecer,
      // a posicao volta diretamente ao relogio sincronizado, sem replay de frames.
      useEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        let intersects = true;
        const update = () => {
          const visible =
            document.visibilityState === "visible" &&
            intersects &&
            host.clientWidth > 0 &&
            host.clientHeight > 0;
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
        update();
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
      // As assinaturas incluem a cor da paleta, entao ao trocar o tema (dep theme)
      // markers/rotas/zonas renascem na cor certa. Refetch com os mesmos dados nao
      // recria nada. Requer o estilo pronto (sources/layers so apos style.load).
      useEffect(() => {
        if (!map || !gl || !styleReady || liveMapRef.current !== map) return;
        const palette = deliveryPalette();

        // --- ZONAS (raio + taxa) como um unico source GeoJSON, cor por feature.
        // A assinatura (raio + taxa + cor da paleta, que muda com o tema) evita
        // reescrever o source quando um refetch traz as mesmas zonas.
        const sortedZones = [...zones].sort((a, b) => b.maxKm - a.maxKm);
        const zoneFeatures: GeoFeature[] = [];
        let zonesSignature = `${originLng}:${originLat}|`;
        if (showZones) {
          sortedZones.forEach((zone, index) => {
            const color =
              palette.zones[
                (sortedZones.length - 1 - index) % palette.zones.length
              ];
            zonesSignature += `${zone.maxKm}:${zone.feeCents}:${color}|`;
            zoneFeatures.push({
              type: "Feature",
              geometry: {
                type: "Polygon",
                coordinates: [circleRing(originLng, originLat, zone.maxKm)],
              },
              properties: { color },
            });
          });
        }
        ensureZoneLayers(map);
        const zonesSource = map.getSource(ZONES_SOURCE);
        if (zonesSource && lastZonesSignature.current !== zonesSignature) {
          lastZonesSignature.current = zonesSignature;
          zonesSource.setData({
            type: "FeatureCollection",
            features: zoneFeatures,
          });
        }

        // --- ALCANCE REAL (isochrone). Vem pronto do pai, ja ordenado do maior
        // contorno para o menor, porque desenhar o de 30 min por cima do de 10
        // esconderia justamente a area que da para atender rapido. A cor sai da
        // MESMA paleta de zonas para o operador nao ler duas linguagens de cor.
        ensureReachLayers(map);
        const reachFeatures: GeoFeature[] = [];
        let reachSignature = "";
        (reachability ?? []).forEach((feature, index) => {
          const minutes = feature.properties?.contour ?? 0;
          const color = palette.zones[index % palette.zones.length];
          reachSignature += `${minutes}:${color}:${JSON.stringify(feature.geometry)}|`;
          reachFeatures.push({
            type: "Feature",
            geometry: feature.geometry,
            properties: { color, minutes },
          });
        });
        const reachSource = map.getSource(REACH_SOURCE);
        if (reachSource && lastReachSignature.current !== reachSignature) {
          lastReachSignature.current = reachSignature;
          reachSource.setData({
            type: "FeatureCollection",
            features: reachFeatures,
          });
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
        const liveCourierIds = couriersWithLivePosition(couriers);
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
            courierColor.get(courier.id) ?? STATUS_META.DISPATCHED.color;
          const liveLabel = t("delivery.map.tagLive");
          const signature = [
            color,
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

        /*
         * AS LINHAS, UMA POR CORRIDA.
         *
         * Aqui o traco deixa de ser por entrega. `planRuns` ja encadeou as
         * pernas (loja -> p1 -> p2, e -> loja quando a volta esta no ar); o
         * que sobra e escolher a cor do entregador e escrever. A linha NAO
         * depende de haver moto: rota e tracado do OSRM, e uma parada sem
         * relogio para andar continua tendo caminho desenhado.
         *
         * O teto de pontos e o mesmo por perna que sempre existiu (350) vezes
         * duas: uma corrida de muitas paradas nao pode virar uma malha que o
         * WebGL tesselha a cada escrita.
         */
        // O registro e MUTADO, nao trocado: a limpeza do Map prende esta
        // mesma referencia, e um registro trocado por baixo dela sobreviveria
        // ao remount cheio de linhas de um mapa morto.
        const nextRunLines = runLines.current;
        nextRunLines.clear();
        let routeSignature = "";
        for (const run of runPlan.runs) {
          if (run.path.length < 2) continue;
          const color = run.courierId
            ? (courierColor.get(run.courierId) ?? STATUS_META.ASSIGNED.color)
            : STATUS_META.DISPATCHED.color;
          nextRunLines.set(run.id, {
            line: capRoutePoints(run.path, RUN_LINE_MAX_POINTS),
            color,
          });
          routeSignature += `${run.signature}#${color}|`;
        }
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
          const meta = STATUS_META[d.status];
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
          const markerLabel = `${d.code}, ${d.customerName}, ${d.addressLine}, ${t(meta.labelKey)}`;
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
            meta.color,
            markerLabel,
            waitingLong ? "wait" : "",
          ].join(":");
          const deliveryId = d.id;
          let marker = pinMarkers.current.get(deliveryId);
          if (!marker) {
            marker = createMarker(gl, map, {
              lng: d.lng,
              lat: d.lat,
              html: deliveryPinHtml(meta.color, label, waitingLong),
              anchor: "bottom",
              interactive: true,
              label: markerLabel,
              tipHtml: markerTooltip,
              onPress: () => onSelectRef.current(deliveryId),
              bounds: viewportBounds.current,
              keepVisible: deliveryId === selectedIdRef.current,
              enter: settled && sameLayer && !prevSnapshot.ids.has(deliveryId),
            });
            pinMarkers.current.set(deliveryId, marker);
          } else if (
            pinSignatures.current.get(deliveryId) !== markerSignature
          ) {
            marker.setLngLat(d.lng, d.lat);
            marker.setHtml(deliveryPinHtml(meta.color, label, waitingLong));
            marker.setTip(markerTooltip);
            marker.setLabel(markerLabel);
          }
          pinSignatures.current.set(deliveryId, markerSignature);
          marker.setSelected(deliveryId === selectedIdRef.current);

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
            desiredVehicleIds.add(deliveryId);
            const color = d.courierId
              ? (courierColor.get(d.courierId) ?? STATUS_META.ASSIGNED.color)
              : STATUS_META.DISPATCHED.color;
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
              routeGeometrySignature(d),
              placed.stop.legStraight ? `reta:${path[0]?.join(",") ?? ""}` : "",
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
              deliveryId,
              movement.returning ? "return" : "delivery",
              movement.startedAt,
              movement.durationSec,
              d.arrivedAt ?? "",
              d.courierReportedDeliveredAt ?? "",
              d.courierReportedReturnAt ?? "",
              color,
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
              placed.run.signature,
              t("delivery.map.tagReturn"),
              t("delivery.map.tagDelivery"),
            ].join(":");
            const haltMs = movement.haltAt ? Date.parse(movement.haltAt) : null;
            const currentVehicle = vehicles.current.get(deliveryId);
            // O CICLO DE VIDA DO MARCADOR, separado do da ROTA: trocar de
            // simulado para ao vivo (e de volta) so esconde ou devolve o
            // marcador. Fica FORA da assinatura, e antes do `continue`, senao
            // um snapshot que so muda a frescura da posicao nao chegaria aqui.
            if (currentVehicle && currentVehicle.live !== live) {
              currentVehicle.live = live;
              if (live) currentVehicle.marker.hide();
              vehiclesChanged = true;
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
              const colorChanged = currentVehicle.color !== color;
              if (geometryChanged) {
                map.getSource(currentVehicle.baseSourceId)?.setData({
                  type: "FeatureCollection",
                  features: [lineFeature(fullLine)],
                });
              }
              if (colorChanged) {
                map.setPaintProperty(
                  currentVehicle.traveledLayerId,
                  "line-gradient",
                  uniformGradient(color),
                );
              }
              Object.assign(currentVehicle, {
                signature: vehicleSignature,
                geometrySignature,
                runId,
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
              currentVehicle.marker.setHtml(vehicleHtml);
              currentVehicle.marker.setLabel(vehicleLabel);
              routesChanged ||= geometryChanged || colorChanged;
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
            const baseSourceId = `rd-veh-${deliveryId}-base`;
            const traveledLayerId = `rd-veh-${deliveryId}-traveled`;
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
              onPress: () => onSelectRef.current(deliveryId),
              bounds: viewportBounds.current,
              keepVisible: deliveryId === selectedIdRef.current,
            });
            vehicles.current.set(deliveryId, {
              signature: vehicleSignature,
              geometrySignature,
              runId,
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
              lastBearing: Number.NaN,
              lastPositionMs: 0,
              dimmed,
            });
            // Nasceu com posicao real no ar: a rota entra, o marcador nao.
            if (live) marker.hide();
          }
        }

        prevSnapshotIds.current = { ids: desiredDeliveryIds, showDelivered };

        for (const [id, marker] of pinMarkers.current) {
          if (desiredDeliveryIds.has(id)) continue;
          marker.destroy();
          pinMarkers.current.delete(id);
          pinSignatures.current.delete(id);
        }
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
        }

        // Apenas o enquadramento inicial e automatico. Atualizacao de pedido,
        // filtros e refetch nunca tomam a camera de quem esta arrastando o mapa.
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
          simMarker.current?.marker.remove();
          simMarker.current = null;
          return;
        }
        const assinatura = `${simRoute.lat},${simRoute.lng}:${
          simRoute.geometry?.map((point) => point.join(",")).join(";") ?? ""
        }`;
        if (assinatura === simDataSignature.current) return;
        simDataSignature.current = assinatura;

        // O PINO SEMPRE; a linha so quando ha rua medida.
        simMarker.current?.marker.remove();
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
        for (const [id, marker] of pinMarkers.current) {
          marker.setSelected(id === selectedId);
          if (id !== selectedId) marker.setTipOpen(false);
        }
        /*
         * REALCE: a rota selecionada acende, as outras esmaecem. UM setData
         * em ROUTES_SOURCE quando a selecao gravada nas features muda (o
         * reconcile ja grava a selecao vigente ao reescrever rotas, entao
         * aqui so entra a troca de selecao com rotas paradas). O percorrido
         * de cada veiculo so recebe escrita quando o SEU estado muda.
         */
        const selectedRun =
          selectedId !== null
            ? (runPlan.byDelivery.get(selectedId)?.run.id ?? null)
            : null;
        const focusRunId =
          selectedRun !== null && runLines.current.has(selectedRun)
            ? selectedRun
            : null;
        if (routesFocusWritten.current !== focusRunId) {
          routesFocusWritten.current = focusRunId;
          map
            .getSource(ROUTES_SOURCE)
            ?.setData(routesCollection(runLines.current, focusRunId));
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
            const padding = fitPadding(32);
            const visible =
              selectedMarker.root.isConnected &&
              host &&
              pin.left >= host.left + padding.left &&
              pin.right <= host.right - padding.right &&
              pin.top >= host.top + padding.top &&
              pin.bottom <= host.bottom - padding.bottom;
            const entry = vehicles.current.get(selectedId as string);
            if (!visible) {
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
        refreshMarkerVisibility,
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
              placed.run.signature,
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
              routeGeometrySignature(delivery),
            ].join(":"),
          );
        }
        return parts.sort().join("|");
      }, [deliveries, runPlan]);

      /*
       * O LACO DE ROTAS — existe so enquanto ha percurso pendente NA TELA e a
       * superficie esta visivel (aba visivel, host com area). Posicao deriva do
       * tempo absoluto; velocidade/offset/tema/estilo rearmam o scheduler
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
        const renderVehicles = () => {
          if (liveMapRef.current !== map) return false;
          const now = Date.now() + clockOffsetRef.current;
          const focused = document.activeElement;
          const simSpeed = simSpeedRef.current;
          // Alguem em rota NA TELA: e so isto que mantem o laco vivo.
          let activeVisible = false;
          for (const [id, entry] of animatedVehicles) {
            // POSICAO REAL no ar: o marcador simulado fica fora da tela e o
            // trilho volta inteiro ao "por percorrer" — progresso simulado por
            // cima de uma posicao real seria uma terceira historia. A ROTA
            // continua desenhada (source e layer nunca sairam).
            if (entry.live) {
              entry.marker.hide();
              if (entry.lastFrac !== -1) {
                entry.lastFrac = -1;
                if (map.getLayer(entry.traveledLayerId)) {
                  map.setPaintProperty(
                    entry.traveledLayerId,
                    "line-trim-offset",
                    [0, 1],
                  );
                }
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
            // Terminado ja desenhado: nenhum pointAt, Marker ou paint extra.
            if (frac === 1 && entry.lastFrac === 1) continue;
            // A posicao (DOM) anda a <= 4 Hz; a primeira escrita desta vida
            // do laco e a chegada nao esperam.
            if (
              frac === 1 ||
              entry.lastFrac < 0 ||
              now - entry.lastPositionMs >= MAP_POSITION_STEP_MS
            ) {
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
            // (lastFrac -1 e o veiculo que ja nasceu chegado — sem burst). A
            // classe entra uma vez e sai no `animationend`; nada por quadro.
            if (
              frac === 1 &&
              entry.lastFrac >= 0 &&
              entry.lastFrac < 1 &&
              !reduceMotion
            ) {
              entry.marker.flash("is-arrived-burst", "rd-veh-arrive");
            }
            if (
              (frac === 0 ||
                frac === 1 ||
                Math.abs(frac - entry.lastFrac) >= 0.0005) &&
              frac !== entry.lastFrac &&
              map.getLayer(entry.traveledLayerId)
            ) {
              entry.lastFrac = frac;
              map.setPaintProperty(entry.traveledLayerId, "line-trim-offset", [
                frac,
                1,
              ]);
            }
          }
          // O tracejado so escorre com alguem EM ROTA NA TELA. Sem isso a
          // tela ficaria com uma rota "viva" sem entrega nenhuma andando, que
          // e enfeite — e gastaria repaint para nao dizer nada.
          if (activeVisible && !reduceMotion && map.getLayer(ROUTES_FLOW)) {
            const step =
              Math.floor(now / MAP_LOOP_STEP_MS) % ROUTE_FLOW_STEPS.length;
            if (step !== routeFlowStep.current) {
              routeFlowStep.current = step;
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
          // Cadencia maxima por construcao: um passo a cada 125 ms, por timer.
          getDelayMs: () => MAP_LOOP_STEP_MS,
        });
        animationLoop.current = loop;
        // No meio de um arraste o laco nasce suspenso; `moveend` o acorda.
        if (!cameraMoving.current) loop.wake();
        return () => {
          loop.dispose();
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
        theme,
        courierById,
        courierColor,
        showDelivered,
        t,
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
      );
    },
  ),
);

// Sources/layers estaticos criados uma vez por Map (idempotente por getSource).
function ensureRouteLayers(map: MapboxMap): void {
  if (map.getSource(ROUTES_SOURCE)) return;
  map.addSource(ROUTES_SOURCE, { type: "geojson", data: emptyCollection() });
  const casing = lineLayer(ROUTES_CASING, ROUTES_SOURCE, "", 9, 0.45);
  const remaining = lineLayer(ROUTES_REMAINING, ROUTES_SOURCE, "", 4.5, 0.9);
  const flow = lineLayer(ROUTES_FLOW, ROUTES_SOURCE, "", 2, 0.7, {
    dash: [...ROUTE_FLOW_REST],
  });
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
    "line-color": ["get", "color"],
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
}

function ensureZoneLayers(map: MapboxMap): void {
  if (map.getSource(ZONES_SOURCE)) return;
  map.addSource(ZONES_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: ZONES_FILL,
    type: "fill",
    source: ZONES_SOURCE,
    slot: "bottom",
    paint: { "fill-color": ["get", "color"], "fill-opacity": 0.06 },
  });
  map.addLayer({
    id: ZONES_LINE,
    type: "line",
    source: ZONES_SOURCE,
    slot: "bottom",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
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
  map.addSource(REACH_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: REACH_FILL,
    type: "fill",
    source: REACH_SOURCE,
    slot: "bottom",
    paint: { "fill-color": ["get", "color"], "fill-opacity": 0.1 },
  });
  map.addLayer({
    id: REACH_LINE,
    type: "line",
    source: REACH_SOURCE,
    slot: "bottom",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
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
