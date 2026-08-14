import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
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
import type { ReachabilityFeature } from "./delivery-reachability";
import {
  STATUS_META,
  brl,
  capRoutePoints,
  cumulative,
  deliveryPalette,
  deliveryPinHtml,
  escapeHtml,
  movementStart,
  originMarkerHtml,
  pointAt,
  routeGeometrySignature,
  vehicleMarkerHtml,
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
  showDelivered: boolean;
  showZones: boolean;
  /** Geometria [lng, lat] da opcao de rota destacada no planner (ou null). */
  previewGeometry: [number, number][] | null;
  /** Planner aberto: suprime pan/tooltip da selecao, como no Leaflet. */
  planningActive: boolean;
  /** Tipo de mapa funcional (operacional / foco / satelite). */
  mapKind: MapKind;
  clockOffsetMs: number;
  simSpeed: number;
  reduceMotion: boolean;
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
  /** Rumo do veiculo. O elemento .rd-veh e cacheado — nada de querySelector por frame. */
  setBearing(deg: number): void;
  destroy(): void;
}

interface VehicleEntry {
  signature: string;
  /** Pontos em [lat, lng] (convencao do geo-sim); GL recebe [lng, lat]. */
  pts: [number, number][];
  cum: number[];
  total: number;
  durationSec: number;
  dispatchedMs: number;
  color: string;
  marker: MarkerHandle;
  baseSourceId: string;
  layerIds: string[];
  /** Camadas percorrida/restante animadas por line-trim-offset (paint-only). */
  traveledLayerId: string;
  remainingLayerId: string;
  lastFrac: number;
  lastBearing: number;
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
const PREVIEW_SOURCE = "rd-preview";
const PREVIEW_HALO = "rd-preview-halo";
const PREVIEW_LINE = "rd-preview-line";
const PREVIEW_FLOW = "rd-preview-flow";

// [lat, lng] (geo-sim) -> [lng, lat] (Mapbox GL).
const toLngLat = ([lat, lng]: [number, number]): LngLatLike => [lng, lat];

const emptyCollection = (): FeatureCollection => ({ type: "FeatureCollection", features: [] });

function lineFeature(coordinates: LngLatLike[], props: Record<string, string | number> = {}): LineFeature {
  return { type: "Feature", geometry: { type: "LineString", coordinates }, properties: props };
}

// Circulo aproximado (poligono de N lados) em torno da origem, em [lng, lat].
// Correcao pela latitude para o raio horizontal nao esticar longe do equador.
function circleRing(lng: number, lat: number, radiusKm: number, steps = 72): LngLatLike[] {
  const earthKm = 6371;
  const latDelta = (radiusKm / earthKm) * (180 / Math.PI);
  const lngDelta = latDelta / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const ring: LngLatLike[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * 2 * Math.PI;
    ring.push([lng + lngDelta * Math.cos(theta), lat + latDelta * Math.sin(theta)]);
  }
  return ring;
}

function readThemeAttribute(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

const lightPresetFor = (theme: "dark" | "light") => (theme === "dark" ? "night" : "day");

/**
 * Config do basemap por tipo de mapa. Foco: theme "faded" (basemap dessaturado
 * de fabrica — a camada operacional salta) + sem 3D/POI/transito. Satelite nao
 * suporta theme/3D (doc do Standard Satellite); os demais toggles valem.
 */
function applyMapKindConfig(target: MapboxMap, kind: MapKind): void {
  try {
    target.setConfigProperty("basemap", "lightPreset", lightPresetFor(readThemeAttribute()));
    if (kind !== "satellite") {
      target.setConfigProperty("basemap", "theme", kind === "focus" ? "faded" : "default");
      target.setConfigProperty("basemap", "show3dObjects", kind !== "focus");
    }
    target.setConfigProperty("basemap", "showPointOfInterestLabels", kind === "operational");
    target.setConfigProperty("basemap", "showTransitLabels", kind === "operational");
  } catch {
    // estilo em transicao; o proximo style.load/effect reaplica.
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
  const marker = new gl.Marker({ element: root, anchor: options.anchor })
    .setLngLat([options.lng, options.lat])
    .addTo(map);
  return {
    marker,
    root,
    setLngLat: (lng, lat) => marker.setLngLat([lng, lat]),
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
    setSelected: (selected) => {
      content.querySelector(".rd-pin-drop")?.classList.toggle("rd-pin-sel", selected);
    },
    destroy: () => {
      marker.remove();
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

export const MapboxDeliveryMap = forwardRef<MapboxDeliveryMapHandle, MapboxDeliveryMapProps>(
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
      showDelivered,
      showZones,
      previewGeometry,
      planningActive,
      mapKind,
      clockOffsetMs,
      simSpeed,
      reduceMotion,
      onFail,
      reachability = null,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const hostRef = useRef<HTMLDivElement | null>(null);
    const [gl, setGl] = useState<MapboxGL | null>(null);
    const [map, setMap] = useState<MapboxMap | null>(null);
    const [styleReady, setStyleReady] = useState(false);
    const [loadFailed, setLoadFailed] = useState(false);
    const [theme, setTheme] = useState<"dark" | "light">(readThemeAttribute);

    const originShape = useRef<{ signature: string; marker: MarkerHandle } | null>(null);
    const pinMarkers = useRef<Map<string, MarkerHandle>>(new Map());
    const pinSignatures = useRef<Map<string, string>>(new Map());
    const vehicles = useRef<Map<string, VehicleEntry>>(new Map());
    const lastZonesSignature = useRef("");
    const previewFitSignature = useRef("");
    const lastFitSignature = useRef("");
    const clockOffsetRef = useRef(clockOffsetMs);
    const simSpeedRef = useRef(simSpeed);
    const onSelectRef = useRef(onSelect);
    const mapKindRef = useRef(mapKind);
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
    useEffect(() => { clockOffsetRef.current = clockOffsetMs; }, [clockOffsetMs]);
    useEffect(() => { simSpeedRef.current = simSpeed; }, [simSpeed]);
    useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
    useEffect(() => { mapKindRef.current = mapKind; }, [mapKind]);
    useEffect(() => { onFailRef.current = onFail; }, [onFail]);

    const giveUp = useCallback(() => {
      if (failedRef.current) return;
      failedRef.current = true;
      setLoadFailed(true);
      onFailRef.current?.();
    }, []);

    const originLat = origin.lat;
    const originLng = origin.lng;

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
      const observer = new MutationObserver(() => setTheme(readThemeAttribute()));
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
      const canvas = document.createElement("div");
      canvas.className = "rd-mbx-canvas";
      host.appendChild(canvas);
      const created = new gl.Map({
        container: canvas,
        style: activeStyleRef.current,
        center: [originLng, originLat],
        zoom: 13,
        projection: "globe",
        attributionControl: { compact: true },
        antialias: true,
        logoPosition: "bottom-right",
        // Cross-fade curto dos tiles: percebido como carregamento mais rapido.
        fadeDuration: 150,
      });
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
      const canvasHasArea = { value: canvas.clientWidth > 0 && canvas.clientHeight > 0 };
      const arm = (ms: number) => {
        window.clearTimeout(deadline.id);
        deadline.id = 0;
        deadline.ms = ms;
        if (styleLoaded.done || failedRef.current) return;
        if (document.visibilityState !== "visible" || !canvasHasArea.value) return;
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
      created.on("error", (event) => {
        if (styleLoaded.done || graceArmed.value) return;
        // Classificacao: so a falha do documento do ESTILO (ou de um import
        // dele) justifica encurtar a espera — com qualquer status, ou sem
        // status (o AJAXError do mapbox-gl carrega a url do recurso). Sprite,
        // glyph e tile falhando nao provam nada sobre o estilo: esses casos
        // ficam para o teto de 8 s.
        const err = (event as { error?: { url?: unknown } } | undefined)?.error;
        const url = typeof err?.url === "string" ? err.url : "";
        if (!url.includes("/styles/v1/")) return;
        graceArmed.value = true;
        arm(1_500);
      });
      // style.load dispara a CADA setStyle (troca de tipo de mapa): sources e
      // layers proprios morrem com o estilo antigo — purga os registros para o
      // reconcile reconstruir tudo, e reaplica a config do tipo atual.
      created.on("style.load", () => {
        styleLoaded.done = true;
        window.clearTimeout(deadline.id);
        applyMapKindConfig(created, mapKindRef.current);
        for (const [, entry] of mountedVehicles) removeVehicleEntry(created, entry);
        mountedVehicles.clear();
        lastZonesSignature.current = "";
        lastReachSignature.current = "";
        setStyleReady(true);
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
        resizeObserver.disconnect();
        setMap(null);
        setStyleReady(false);
        for (const [, entry] of mountedVehicles) removeVehicleEntry(created, entry);
        mountedVehicles.clear();
        for (const [, marker] of mountedPinMarkers) marker.destroy();
        mountedPinMarkers.clear();
        mountedPinSignatures.clear();
        originShape.current?.marker.destroy();
        originShape.current = null;
        lastZonesSignature.current = "";
        lastReachSignature.current = "";
        previewFitSignature.current = "";
        lastFitSignature.current = "";
        created.remove();
        canvas.remove();
      };
    }, [gl, originLat, originLng, giveUp]);

    // Tema + tipo de mapa: operacional<->foco e so setConfigProperty (nada e
    // recriado); satelite troca o style (setStyle) e o style.load acima purga
    // e o reconcile reconstroi. styleReady na dep fecha o ciclo: apos o load
    // do novo estilo este effect reaplica a config do tipo vigente.
    useEffect(() => {
      if (!map || !styleReady) return;
      const desiredStyle = MAP_KIND_STYLE[mapKind];
      if (desiredStyle !== activeStyleRef.current) {
        activeStyleRef.current = desiredStyle;
        setStyleReady(false);
        map.setStyle(desiredStyle);
        return;
      }
      applyMapKindConfig(map, mapKind);
    }, [map, styleReady, theme, mapKind]);

    // Reconcilia zonas + origem + pins + veiculos por identidade/assinatura.
    // As assinaturas incluem a cor da paleta, entao ao trocar o tema (dep theme)
    // markers/rotas/zonas renascem na cor certa. Refetch com os mesmos dados nao
    // recria nada. Requer o estilo pronto (sources/layers so apos style.load).
    useEffect(() => {
      if (!map || !gl || !styleReady) return;
      const palette = deliveryPalette();

      // --- ZONAS (raio + taxa) como um unico source GeoJSON, cor por feature.
      // A assinatura (raio + taxa + cor da paleta, que muda com o tema) evita
      // reescrever o source quando um refetch traz as mesmas zonas.
      const sortedZones = [...zones].sort((a, b) => b.maxKm - a.maxKm);
      const zoneFeatures: GeoFeature[] = [];
      let zonesSignature = "";
      if (showZones) {
        sortedZones.forEach((zone, index) => {
          const color = palette.zones[(sortedZones.length - 1 - index) % palette.zones.length];
          zonesSignature += `${zone.maxKm}:${zone.feeCents}:${color}|`;
          zoneFeatures.push({
            type: "Feature",
            geometry: { type: "Polygon", coordinates: [circleRing(originLng, originLat, zone.maxKm)] },
            properties: { color },
          });
        });
      }
      ensureZoneLayers(map);
      const zonesSource = map.getSource(ZONES_SOURCE);
      if (zonesSource && lastZonesSignature.current !== zonesSignature) {
        lastZonesSignature.current = zonesSignature;
        zonesSource.setData({ type: "FeatureCollection", features: zoneFeatures });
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
        reachSignature += `${minutes}:${color}|`;
        reachFeatures.push({
          type: "Feature",
          geometry: feature.geometry,
          properties: { color, minutes },
        });
      });
      const reachSource = map.getSource(REACH_SOURCE);
      if (reachSource && lastReachSignature.current !== reachSignature) {
        lastReachSignature.current = reachSignature;
        reachSource.setData({ type: "FeatureCollection", features: reachFeatures });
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

      const desiredDeliveryIds = new Set<string>();
      const desiredVehicleIds = new Set<string>();

      for (const d of deliveries) {
        if (d.status === "DELIVERED" && d.returnedAt && !showDelivered) continue;
        desiredDeliveryIds.add(d.id);
        if (d.distanceMeters == null || d.distanceMeters <= focusRadiusMeters) {
          boundsPoints.push([d.lng, d.lat]);
        }
        const meta = STATUS_META[d.status];
        const label = d.routeSeq ? `<b>${d.routeSeq}</b>` : d.status === "DELIVERED" ? "<b>✓</b>" : "";
        const markerLabel = `${d.code}, ${d.customerName}, ${t(meta.labelKey)}`;
        const markerTooltip = `${escapeHtml(d.code)} · ${escapeHtml(d.customerName)}<br>${escapeHtml(d.neighborhood ?? d.addressLine)} · ${brl(d.totalCents)}`;
        const markerSignature = [
          d.lat,
          d.lng,
          d.status,
          d.routeSeq ?? "",
          d.code,
          d.customerName,
          d.neighborhood ?? d.addressLine,
          d.totalCents,
          meta.color,
        ].join(":");
        const deliveryId = d.id;
        let marker = pinMarkers.current.get(deliveryId);
        if (!marker) {
          marker = createMarker(gl, map, {
            lng: d.lng,
            lat: d.lat,
            html: deliveryPinHtml(meta.color, label),
            anchor: "bottom",
            interactive: true,
            label: markerLabel,
            tipHtml: markerTooltip,
            onPress: () => onSelectRef.current(deliveryId),
          });
          pinMarkers.current.set(deliveryId, marker);
        } else if (pinSignatures.current.get(deliveryId) !== markerSignature) {
          marker.setLngLat(d.lng, d.lat);
          marker.setHtml(deliveryPinHtml(meta.color, label));
          marker.setTip(markerTooltip);
          marker.setLabel(markerLabel);
        }
        pinSignatures.current.set(deliveryId, markerSignature);

        // --- VEICULO ao vivo para entregas em rota com geometria real.
        const movement = movementStart(d);
        if (movement) {
          desiredVehicleIds.add(deliveryId);
          const routePoints = (d.routeGeometry ?? []).map(([lng, lat]) => [lat, lng] as [number, number]);
          const pts = capRoutePoints(movement.returning ? routePoints.reverse() : routePoints);
          const color = d.courierId
            ? courierColor.get(d.courierId) ?? STATUS_META.ASSIGNED.color
            : STATUS_META.DISPATCHED.color;
          const vehName = couriers.find((c) => c.id === d.courierId)?.vehicle ?? "MOTO";
          const vehicleSignature = [
            deliveryId,
            movement.returning ? "return" : "delivery",
            movement.startedAt,
            movement.durationSec,
            color,
            vehName,
            d.courierName ?? "",
            d.customerName,
            routeGeometrySignature(d),
          ].join(":");
          const currentVehicle = vehicles.current.get(deliveryId);
          if (currentVehicle?.signature === vehicleSignature) continue;
          if (currentVehicle) removeVehicleEntry(map, currentVehicle);

          const { cum, total } = cumulative(pts);
          const fullLine = pts.map(toLngLat);
          const baseSourceId = `rd-veh-${deliveryId}-base`;
          const haloLayerId = `rd-veh-${deliveryId}-halo`;
          const remainingLayerId = `rd-veh-${deliveryId}-remaining`;
          const traveledLayerId = `rd-veh-${deliveryId}-traveled`;
          // UM source, geometria escrita UMA vez. lineMetrics habilita
          // line-progress; a linha percorrida anima por line-trim-offset
          // (paint-only, resolvido na GPU) — zero re-tesselacao por frame.
          map.addSource(baseSourceId, {
            type: "geojson",
            lineMetrics: true,
            data: { type: "FeatureCollection", features: [lineFeature(fullLine)] },
          });
          map.addLayer(lineLayer(haloLayerId, baseSourceId, color, 13, 0.11));
          // Restante: tracejada, estatica — a percorrida (mais larga e opaca)
          // cobre o trecho ja vencido por cima.
          map.addLayer(lineLayer(remainingLayerId, baseSourceId, color, 4, 0.46, { dash: [1.75, 2.75] }));
          map.addLayer({
            id: traveledLayerId,
            type: "line",
            source: baseSourceId,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-width": 6,
              "line-opacity": 0.98,
              "line-gradient": uniformGradient(color),
              // [frac, 1] transparente => visivel so o percorrido [0, frac].
              "line-trim-offset": [0, 1],
            },
          });

          const courierDisplayName = d.courierName ?? t("delivery.map.courierFallback");
          const vehicleLabel = movement.returning
            ? t("delivery.map.vehicleReturningAria", { courier: courierDisplayName })
            : t("delivery.map.vehicleEnRouteAria", { courier: courierDisplayName, customer: d.customerName });
          const marker = createMarker(gl, map, {
            lng: pts[0][1],
            lat: pts[0][0],
            html: vehicleMarkerHtml(
              vehName,
              color,
              courierDisplayName,
              movement.returning,
              movement.returning ? t("delivery.map.tagReturn") : t("delivery.map.tagDelivery"),
            ),
            anchor: "center",
            interactive: true,
            label: vehicleLabel,
            onPress: () => onSelectRef.current(deliveryId),
          });
          vehicles.current.set(deliveryId, {
            signature: vehicleSignature,
            pts,
            cum,
            total,
            durationSec: movement.durationSec,
            dispatchedMs: Date.parse(movement.startedAt),
            color,
            marker,
            baseSourceId,
            layerIds: [haloLayerId, remainingLayerId, traveledLayerId],
            traveledLayerId,
            remainingLayerId,
            lastFrac: -1,
            lastBearing: Number.NaN,
          });
        }
      }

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
      }

      const fitSignature = boundsPoints
        .map((point) => `${point[0]},${point[1]}`)
        .sort()
        .join("|");
      if (fitSignature !== lastFitSignature.current) {
        lastFitSignature.current = fitSignature;
        if (boundsPoints.length > 1) {
          const box = new gl.LngLatBounds();
          for (const point of boundsPoints) box.extend(point);
          map.fitBounds(box, { padding: 56, animate: false, maxZoom: 16 });
        } else {
          map.jumpTo({ center: [originLng, originLat], zoom: 14 });
        }
      }
    }, [map, gl, styleReady, deliveries, couriers, courierColor, zones, maxKm, showDelivered, showZones, reachability, originLat, originLng, theme, t]);

    // --- PREVIEW da opcao de rota destacada no planner (halo + traco + fluxo).
    useEffect(() => {
      if (!map || !gl || !styleReady) return;
      ensurePreviewLayers(map);
      const source = map.getSource(PREVIEW_SOURCE);
      if (!source) return;
      if (!previewGeometry || previewGeometry.length < 2) {
        source.setData(emptyCollection());
        previewFitSignature.current = "";
        return;
      }
      const pts = capRoutePoints(previewGeometry.map(([lng, lat]) => [lat, lng] as [number, number]));
      const line = pts.map(toLngLat);
      source.setData({ type: "FeatureCollection", features: [lineFeature(line)] });

      const signature = line.map((point) => point.join(",")).join(";");
      if (signature !== previewFitSignature.current) {
        previewFitSignature.current = signature;
        const box = new gl.LngLatBounds();
        for (const point of line) box.extend(point);
        map.fitBounds(box, { padding: 64, animate: true, duration: 450 });
      }
    }, [map, gl, styleReady, previewGeometry]);

    // Selecao: classe do pin, tooltip e pan — suprimidos durante o planner.
    useEffect(() => {
      if (!map) return;
      for (const [id, marker] of pinMarkers.current) {
        marker.setSelected(id === selectedId);
        if (id !== selectedId) marker.setTipOpen(false);
      }
      const selectedDelivery = selectedId
        ? deliveries.find((delivery) => delivery.id === selectedId) ?? null
        : null;
      const selectedMarker = selectedId ? pinMarkers.current.get(selectedId) : null;
      if (selectedMarker && selectedDelivery && !planningActive) {
        selectedMarker.setTipOpen(true);
        map.panTo([selectedDelivery.lng, selectedDelivery.lat], { duration: 300 });
      }
    }, [map, selectedId, deliveries, planningActive]);

    // Assinatura de quem esta em movimento — reinicia o loop so quando muda.
    const movingSignature = useMemo(() => {
      const parts: string[] = [];
      for (const delivery of deliveries) {
        if (!movementStart(delivery)) continue;
        parts.push(
          [
            delivery.id,
            delivery.status,
            delivery.returnedAt ?? "",
            delivery.dispatchedAt ?? "",
            delivery.deliveredAt ?? "",
            delivery.routeDurationSec ?? "",
            delivery.returnRouteDurationSec ?? "",
            routeGeometrySignature(delivery),
          ].join(":"),
        );
      }
      return parts.sort().join("|");
    }, [deliveries]);

    // Loop da simulacao honesta: mesmo relogio server-synced e mesma matematica
    // (pointAt) do fallback Leaflet, agora a 60 fps REAIS. O frame so faz tres
    // coisas baratas: move o Marker (transform), gira o veiculo (elemento
    // cacheado) e ajusta line-trim-offset (paint-only, GPU). A geometria nunca
    // e reescrita — era o setData por frame que serrilhava o mapa.
    useEffect(() => {
      if (!map || !styleReady || !movingSignature) return;
      let frame = 0;

      const renderVehicles = () => {
        const now = Date.now() + clockOffsetRef.current;
        for (const [, entry] of vehicles.current) {
          const elapsed = ((now - entry.dispatchedMs) / 1000) * simSpeedRef.current;
          const frac = Math.max(0, Math.min(1, entry.durationSec > 0 ? elapsed / entry.durationSec : 1));
          const { pos, brg } = pointAt(entry.pts, entry.cum, frac * entry.total);
          entry.marker.setLngLat(pos[1], pos[0]);
          if (!(Math.abs(brg - entry.lastBearing) < 0.5)) {
            entry.lastBearing = brg;
            entry.marker.setBearing(brg);
          }
          if (Math.abs(frac - entry.lastFrac) >= 0.0005 && map.getLayer(entry.traveledLayerId)) {
            entry.lastFrac = frac;
            map.setPaintProperty(entry.traveledLayerId, "line-trim-offset", [frac, 1]);
          }
        }
      };

      const tick = () => {
        renderVehicles();
        frame = window.requestAnimationFrame(tick);
      };

      renderVehicles();
      if (!reduceMotion) frame = window.requestAnimationFrame(tick);
      return () => {
        if (frame) window.cancelAnimationFrame(frame);
      };
    }, [map, styleReady, movingSignature, reduceMotion]);

    useImperativeHandle(
      ref,
      () => ({
        recenter: () => {
          if (!map || !gl) return;
          const visible = deliveries.filter(
            (delivery) => showDelivered || delivery.status !== "DELIVERED" || !delivery.returnedAt,
          );
          const box = new gl.LngLatBounds();
          box.extend([originLng, originLat]);
          for (const delivery of visible) box.extend([delivery.lng, delivery.lat]);
          if (box.isEmpty()) {
            map.jumpTo({ center: [originLng, originLat], zoom: 14 });
          } else {
            map.fitBounds(box, { padding: 56, animate: true, duration: 400, maxZoom: 16 });
          }
        },
      }),
      [map, gl, deliveries, showDelivered, originLat, originLng],
    );

    return (
      <div className="rd-map rd-mbx-root" data-map-engine="mapbox">
        <div ref={hostRef} className="rd-mbx-host" />
        {loadFailed ? (
          <div className="rd-mbx-status is-error" role="alert">
            {t("delivery.map.mapboxError")}
          </div>
        ) : !styleReady ? (
          <div className="rd-mbx-status">{t("delivery.map.mapboxLoading")}</div>
        ) : null}
      </div>
    );
  },
);

// Sources/layers estaticos criados uma vez por Map (idempotente por getSource).
function ensureZoneLayers(map: MapboxMap): void {
  if (map.getSource(ZONES_SOURCE)) return;
  map.addSource(ZONES_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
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
    paint: { "line-color": ["get", "color"], "line-opacity": 0.5, "line-width": 1.5, "line-dasharray": [2, 2] },
  });
}

/**
 * F13(b) — camada do alcance real. Fica no slot "bottom", junto das zonas, para
 * nunca cobrir pin, rota ou veiculo: e contexto de decisao, nao operacao.
 */
function ensureReachLayers(map: MapboxMap): void {
  if (map.getSource(REACH_SOURCE)) return;
  map.addSource(REACH_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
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
    paint: { "line-color": ["get", "color"], "line-opacity": 0.75, "line-width": 2 },
  });
}

function ensurePreviewLayers(map: MapboxMap): void {
  if (map.getSource(PREVIEW_SOURCE)) return;
  const palette = deliveryPalette();
  map.addSource(PREVIEW_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer(lineLayer(PREVIEW_HALO, PREVIEW_SOURCE, palette.routeSelected, 13, 0.16));
  map.addLayer(lineLayer(PREVIEW_LINE, PREVIEW_SOURCE, palette.routeSelected, 6, 0.98));
  map.addLayer(lineLayer(PREVIEW_FLOW, PREVIEW_SOURCE, "white", 2, 0.82, { dash: [1, 7.5] }));
}
