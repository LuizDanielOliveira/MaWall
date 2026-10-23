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
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./leaflet-map-theme.css";
import { MapLightDestinations } from "./MapLightDestinations";
import type { DeliveryOverview, DeliveryRouteOption } from "../../lib/api";
import {
  MAP_LOOP_STEP_LITE_MS,
  MAP_LOOP_STEP_MS,
  MAP_POSITION_STEP_LITE_MS,
  MAP_POSITION_STEP_MS,
} from "../../lib/map-animation";
import {
  createMapBusyFlag,
  mapBusyTarget,
  type MapBusyFlag,
} from "../../lib/map-busy";
import { mapDiagnostics } from "../../lib/map-diagnostics";
import { loadMapFieldProbe } from "../../lib/map-field-probe-loader";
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
import { PENDING_LONG_WAIT_MINUTES } from "./delivery-triage.js";
import { couriersWithLivePosition } from "./courier-report.js";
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
  ROUTE_DETAIL_FULL,
  ROUTE_DETAIL_MIN_LEVEL,
  type RouteGeometryCache,
  routeDetailLevel,
  routeToleranceMeters,
  RUN_LINE_MAX_POINTS,
  simplifyRoutePath,
  simTargetMarkerHtml,
  pointAt,
  routeGeometrySignature,
  unwrapBearing,
  vehicleMarkerHtml,
  vehicleTagKey,
} from "./geo-sim";

export interface LeafletDeliveryMapHandle {
  recenter: () => void;
}
export type LeafletMapData = Pick<
  DeliveryOverview,
  "origin" | "deliveryConfig" | "deliveries" | "couriers"
> &
  // As corridas do SERVIDOR (Entregas V3 5.4): a identidade e a referencia
  // de cada uma. Opcional so para o servidor anterior (sem moto, sem corrida).
  Partial<Pick<DeliveryOverview, "runs">>;
interface Props {
  data: LeafletMapData;
  courierColor: Map<string, string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Mesmo retorno ao mapa geral do motor Mapbox. */
  onClearSelection?: () => void;
  showDelivered: boolean;
  showZones: boolean;
  routeOptions: DeliveryRouteOption[] | undefined;
  /*
   * O ENSAIO DE ROTA chega por caminho PROPRIO, e nao pelo `previewGeometry`
   * do Mapbox: este motor nao recebe aquele prop, e os dois desenhos podem
   * existir ao mesmo tempo na tela.
   */
  simRoute: {
    lat: number;
    lng: number;
    geometry: [number, number][] | null;
  } | null;
  routePlanningId: string | null;
  selectedRouteIndex: number;
  clockOffsetMs: number;
  simSpeed: number;
  /** Area coberta pela doca/controles, para enquadramento e selecao visivel. */
  frame: MapFrame;
  /**
   * A qualidade pedida (lib/map-quality.ts): 'auto' (padrao) deixa o medidor
   * decidir; 'full'/'lite' sao a escolha do operador e vencem. Mesmo contrato
   * do motor Mapbox.
   */
  qualityMode?: MapQualityMode;
  /** O modo EFETIVO, a cada transicao, com a razao curta. */
  onEffectiveQualityChange?: (
    mode: EffectiveMapQuality,
    reason: string,
  ) => void;
}

/**
 * O DESTINO como o reconcile o descreveu — rico (`L.marker` com divIcon) ou
 * leve (`L.circleMarker` em canvas), quem decide e `reconcileRichPins`, pelo
 * teto `MAX_RICH_MARKERS` e pela distancia ao centro. Par do `PinRecord` do
 * Mapbox.
 */
interface PinRecord {
  id: string;
  lat: number;
  lng: number;
  status: DeliveryOverview["deliveries"][number]["status"];
  label: string;
  waitingLong: boolean;
  aria: string;
  tooltip: string;
  signature: string;
}

/**
 * O NASCIMENTO de um pino rico, visto pelo reconcile (par do Mapbox): decide
 * se o pino CAI (`is-new`) — so depois do enquadramento, na mesma camada e
 * se o id nao estava no snapshot anterior. Fora do reconcile nao ha
 * nascimento: virar rico porque a camera chegou perto nao e novidade.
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

/** A borda branca do pino rico (`.rd-pin-drop`), no pino leve. */
const LIGHT_PIN_STROKE = "rgb(255, 255, 255)";
// Acima deste volume, linhas completas continuam presentes em um canvas.
// O SVG fica para as previas e conjuntos pequenos, onde o fluxo animado nao
// invalida centenas de paths a cada degrau (V4-PER01/07).
const MAX_SVG_RUNS = 24;

// O listener vive tanto quanto o marcador. Fora do reconcile, seu contexto
// guarda apenas ref + id, sem reter os arrays/snapshots daquela reconciliacao.
function selectDelivery(ref: { current: (id: string) => void }, id: string) {
  return () => ref.current(id);
}

// So escreve o que mudou (V3-PER02, incremento 7): o reconcile de cada
// batida de GPS passa por todos os pinos ricos, e dois atributos iguais por
// pino, duas vezes por batida, eram escrita de DOM que nao mudava a tela.
function nameInteractiveMarker(marker: L.Marker, label: string) {
  const element = marker.getElement();
  if (!element || element.getAttribute("aria-label") === label) return;
  element.setAttribute("aria-label", label);
  element.setAttribute("title", label);
}

interface Vehicle {
  signature: string;
  pts: [number, number][];
  cum: number[];
  total: number;
  durationSec: number;
  dispatchedMs: number;
  /**
   * Relogio do carimbo que PAROU a moto (`movementStart().haltAt`): "Cheguei",
   * "Entreguei" ou "Voltei". `null` = ela ainda esta a caminho, e quem manda
   * e o ETA. O par do `haltMs` do Mapbox.
   */
  haltMs: number | null;
  /**
   * Posicao REAL daquele entregador no ar: o marcador simulado sai da CAMADA,
   * as tres polilinhas da rota ficam. O par do `live` do Mapbox.
   */
  live: boolean;
  color: string;
  marker: L.Marker;
  traveled: L.Polyline;
  remaining: L.Polyline;
  lastIdx: number;
  lastFraction: number;
  /** Rumo continuo (unwrapBearing) da ultima escrita; NaN antes da primeira. */
  lastBearing: number;
  /** Relogio da ultima escrita de posicao no marcador (<= 4 Hz). */
  lastPositionMs: number;
  /** Parado no destino (classe `is-parked`, trocada so na transicao). */
  parked: boolean;
  /**
   * O DESENHO da moto (`.rd-vehicle-art`): o laco gira ELE, pelo `transform`
   * (o mesmo `rotate()` da folha). Escrever `--bearing` no `.rd-veh` fazia o
   * marcador inteiro herdar a mudanca a cada passo (V2-P11, 29/09/2026).
   */
  element: SVGElement | null;
  /** A raiz do marcador (o `leaflet-marker-icon`): e nela que as classes de
   *  movimento entram, como na raiz `rd-mbx-marker` do Mapbox. */
  root: HTMLElement | null;
  moving: boolean;
}

/*
 * PARIDADE DE MOVIMENTO COM O MAPBOX (MapboxDeliveryMap.tsx). Os mesmos quatro
 * sinais, pelos mesmos criterios, com a MESMA folha (delivery-v2.css, seletores
 * `.rd-lf-marker.is-*` ao lado dos `.rd-mbx-marker.is-*`):
 *
 *  1. `is-moving`  — trocada SO na transicao (setVehicleMoving com early
 *     return), nunca por quadro; o laco de 10 fps que ja existia e o unico.
 *  2. `is-arrived-burst` — quando `fraction` cruza 1 nesta vida do laco
 *     (lastFraction -1 e o veiculo que ja nasceu chegado: sem burst).
 *  3. `is-new` — pino cujo id nao estava no snapshot anterior com o MESMO
 *     showDelivered, e so depois do enquadramento inicial.
 *  4. `is-dispatch-ping` — veiculo novo na malha depois do enquadramento
 *     inicial: a origem dispara um anel.
 *
 * O que acontece uma vez sai no `animationend`/`animationcancel` do keyframe
 * nomeado, sem timer. O Leaflet nao tira marcador do DOM por viewport (o
 * Mapbox tira), entao o "so quem esta na tela cai" do Mapbox e aqui "todo pino
 * presente cai": um pino fora da tela anima fora da tela, na hora, e nunca
 * depois no meio de um arraste. Sem movimento (prefers-reduced-motion) nenhuma
 * classe entra — a primeira tranca e o JS, a segunda e a folha.
 *
 * Unica classe do Mapbox sem par aqui (sem paridade: is-open): e a do
 * tooltip proprio dele (`.rd-mbx-tip`); o Leaflet usa o `bindTooltip` nativo,
 * com `openTooltip`/`closeTooltip` no efeito de selecao mais abaixo.
 */
function flashMarkerClass(
  root: HTMLElement | null | undefined,
  className: string,
  animationName: string,
) {
  if (!root?.isConnected) return;
  if (root.classList.contains(className)) return;
  root.classList.add(className);
  const done = (event: Event) => {
    if ((event as AnimationEvent).animationName !== animationName) return;
    root.removeEventListener("animationend", done);
    root.removeEventListener("animationcancel", done);
    root.classList.remove(className);
  };
  root.addEventListener("animationend", done);
  root.addEventListener("animationcancel", done);
}

function setVehicleMoving(vehicle: Vehicle, nextMoving: boolean) {
  if (vehicle.moving === nextMoving) return;
  vehicle.moving = nextMoving;
  vehicle.root?.classList.toggle("is-moving", nextMoving);
}

/**
 * PARADO no destino (o par de `setParked` do Mapbox): a classe entra UMA vez
 * com ha quanto tempo esta parado em `--rd-parked-for`; a folha desconta isso
 * do minuto de espera (`animation-delay`) e poe o halo a respirar devagar.
 * `null` tira a classe. Nenhum timer.
 */
function setVehicleParked(vehicle: Vehicle, parkedForMs: number | null) {
  const nextParked = parkedForMs !== null;
  if (vehicle.parked === nextParked) return;
  vehicle.parked = nextParked;
  const root = vehicle.root;
  if (!root) return;
  if (parkedForMs !== null) {
    root.style.setProperty(
      "--rd-parked-for",
      `${Math.max(0, Math.round(parkedForMs))}ms`,
    );
  } else {
    root.style.removeProperty("--rd-parked-for");
  }
  root.classList.toggle("is-parked", nextParked);
}

/**
 * AO VIVO (o par do `live` do Mapbox): a posicao REAL daquele entregador
 * chegou fresca. Sai o MARCADOR simulado — duas motos suas no mapa contariam
 * duas historias sobre a mesma pessoa —, mas a ROTA fica: ela e o tracado do
 * OSRM, dado real, e nada nela depende da simulacao. O trilho volta inteiro ao
 * "por percorrer": desenhar percorrido simulado por cima de uma posicao real
 * seria a terceira historia.
 *
 * O Leaflet recria o elemento do marcador ao devolve-lo a camada, entao as
 * referencias de DOM (`root`, `element`) sao relidas na volta — sem isso as
 * classes de movimento passariam a mexer num orfao.
 */
function setVehicleLive(layer: L.LayerGroup, vehicle: Vehicle, live: boolean) {
  if (vehicle.live === live) return;
  vehicle.live = live;
  if (live) {
    setVehicleMoving(vehicle, false);
    setVehicleParked(vehicle, null);
    layer.removeLayer(vehicle.marker);
    vehicle.traveled.setLatLngs([vehicle.pts[0]]);
    vehicle.remaining.setLatLngs(vehicle.pts);
    vehicle.lastIdx = -1;
    vehicle.lastFraction = -1;
    return;
  }
  vehicle.marker.addTo(layer);
  vehicle.root = vehicle.marker.getElement() ?? null;
  vehicle.element =
    vehicle.root?.querySelector<SVGElement>(".rd-vehicle-art") ?? null;
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface ZoneShape {
  signature: string;
  layer: L.Circle;
}

interface OriginShape {
  signature: string;
  marker: L.Marker;
}

interface RunLines {
  signature: string;
  /** Arremate ESCURO por baixo (o basemap do Leaflet e sempre claro). */
  casing: L.Polyline;
  /** Tracejado da corrida: animado no SVG, estatico no renderer de volume. */
  flow: L.Polyline;
  /** A corrida, para pedir a geometria em OUTRO nivel de detalhe. */
  run: DeliveryRun;
  /** O nivel com que as duas polilinhas estao escritas agora. */
  writtenLevel: number;
  /** Os trechos em linha reta: pontilhados, sem moto (Entregas V3 5.4, D5). */
  straight: L.Polyline | null;
}

/**
 * A linha da corrida no NIVEL pedido, do cache por (assinatura, nivel) — o
 * par de `runLineFor` do Mapbox, em [lat, lng]. Douglas-Peucker com as
 * paradas de ancora: a poda e do desenho, o plano fica inteiro. A linha em
 * [lat, lng] e UMA por corrida: e nela que o geo-sim guarda a importancia,
 * e trocar de nivel so recorta (V2-P11, 29/09/2026).
 */
const runLatLngs = new WeakMap<DeliveryRun, [number, number][]>();
function runLatLngsAt(
  run: DeliveryRun,
  level: number,
  cache: RouteGeometryCache<[number, number][]>,
  onRebuild: () => void,
): [number, number][] {
  const key = `${run.pathSignature}#${level}`;
  const cached = cache.get(key);
  if (cached) return cached;
  onRebuild();
  let latLng = runLatLngs.get(run);
  if (!latLng) {
    latLng = run.path.map(([lng, lat]) => [lat, lng] as [number, number]);
    runLatLngs.set(run, latLng);
  }
  return cache.set(
    key,
    simplifyRoutePath(latLng, {
      toleranceMeters: routeToleranceMeters(level, run.path[0]?.[1] ?? 0),
      maxPoints: RUN_LINE_MAX_POINTS,
      anchors: run.junctions,
    }),
  );
}

function removeVehicleLayers(layer: L.LayerGroup, vehicle: Vehicle) {
  layer.removeLayer(vehicle.remaining);
  layer.removeLayer(vehicle.traveled);
  layer.removeLayer(vehicle.marker);
}

/**
 * O TRACO DA CORRIDA — arremate e fluxo —, que e da CORRIDA e nao da moto.
 *
 * POR QUE ELE TEM CICLO DE VIDA PROPRIO (19/09/2026). Ate aqui as duas linhas
 * nasciam dentro do bloco do veiculo, e o veiculo so existe quando
 * `movementStart` devolve movimento para a parada da VEZ (`stop.lead`) — uma
 * corrida tem UMA moto. Bastava a parada da vez nao ter movimento calculavel
 * para a corrida INTEIRA ficar sem linha nenhuma no mapa, com as outras
 * paradas ainda na rua.
 *
 * E isso nao e caso de laboratorio: `movementStart` devolve nulo sempre que a
 * duracao da perna nao da para calcular — e `legDurationSec` recusa delta
 * <= 0, que e o que acontece quando duas casas proximas caem no MESMO minuto
 * de ETA cumulativo (o campo e inteiro, em minutos). Duas entregas no mesmo
 * quarteirao apagavam o caminho da corrida toda.
 *
 * A moto continua sendo da parada da vez. O CAMINHO e de todo mundo.
 */
function removeRunLines(layer: L.LayerGroup, lines: RunLines) {
  layer.removeLayer(lines.casing);
  layer.removeLayer(lines.flow);
  if (lines.straight) layer.removeLayer(lines.straight);
}

// Separate lazy chunk: Leaflet and its CSS are downloaded only if this engine
// is actually mounted (missing Mapbox token or explicit engine fallback).
export const LeafletDeliveryMap = memo(
  forwardRef<LeafletDeliveryMapHandle, Props>(function LeafletDeliveryMap(
    {
      data,
      courierColor,
      selectedId,
      onSelect,
      onClearSelection,
      showDelivered,
      showZones,
      routeOptions,
      simRoute,
      routePlanningId,
      selectedRouteIndex,
      clockOffsetMs,
      simSpeed,
      frame,
      qualityMode = "auto",
      onEffectiveQualityChange,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const diag = mapDiagnostics();
    const mapRef = useRef<HTMLDivElement | null>(null);
    const mapObj = useRef<L.Map | null>(null);
    /**
     * `onSelect` por ref: os cliques dos marcadores sao registrados na
     * criacao e o marcador sobrevive a varios snapshots. Sem o ref, um
     * `onSelect` novo do pai deixaria o pino chamando o antigo.
     */
    const onSelectRef = useRef(onSelect);
    useEffect(() => {
      onSelectRef.current = onSelect;
    }, [onSelect]);
    /**
     * O MODO EFETIVO de qualidade (lib/map-quality.ts) — o mesmo medidor e a
     * mesma histerese do Mapbox, alimentado pelo tick do rAF deste motor.
     */
    const [quality, setQuality] = useState<EffectiveMapQuality>(
      qualityMode === "lite" ? "lite" : "full",
    );
    const lite = quality === "lite";
    const liteRef = useRef(lite);
    liteRef.current = lite;
    const qualityMeter = useRef<MapQualityMeter | null>(null);
    const qualityModeRef = useRef(qualityMode);
    qualityModeRef.current = qualityMode;
    const onQualityChangeRef = useRef(onEffectiveQualityChange);
    useEffect(() => {
      onQualityChangeRef.current = onEffectiveQualityChange;
    }, [onEffectiveQualityChange]);
    useEffect(() => {
      // A preferencia inicial vem por ref (a vigente no nascimento); as
      // seguintes entram pelo effect abaixo, sem recriar o medidor.
      const meter = createMapQualityMeter({
        preference: qualityModeRef.current,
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
      return () => {
        stopLongTasks();
        meter.dispose();
        if (qualityMeter.current === meter) qualityMeter.current = null;
      };
    }, [diag]);
    useEffect(() => {
      qualityMeter.current?.setPreference(qualityMode);
    }, [qualityMode]);
    /** O nivel de detalhe do zoom vigente (`routeDetailLevel`). */
    const [detailLevel, setDetailLevel] = useState(ROUTE_DETAIL_MIN_LEVEL);
    const detailLevelRef = useRef(detailLevel);
    detailLevelRef.current = detailLevel;
    /** Os pinos LEVES, para a lista textual (teclado e leitor de tela). */
    const [lightPins, setLightPins] = useState<
      ReadonlyArray<{ id: string; label: string }>
    >([]);
    /**
     * Camera em transicao (movestart -> moveend): o laco de rotas nao
     * renderiza e o vidro fica sem blur (`data-map-busy`, lib/map-busy.ts).
     * `moveend` retoma pelo `resumeMotion` que o laco publica.
     */
    const cameraMoving = useRef(false);
    /**
     * O ARRASTE DO OPERADOR (V2-M12): `dragstart`/`dragend` do mapa so vem
     * da mao. Enquanto dura, a moldura nova (inspetor) nao move a camera.
     */
    const userDragging = useRef(false);
    const busyFlag = useRef<MapBusyFlag | null>(null);
    const resumeMotion = useRef<(() => void) | null>(null);
    const frameRef = useRef(frame);
    const clearSelectionRef = useRef({
      onClearSelection,
      selectedId,
      routePlanningId,
    });
    useEffect(() => {
      clearSelectionRef.current = {
        onClearSelection,
        selectedId,
        routePlanningId,
      };
    }, [onClearSelection, selectedId, routePlanningId]);
    useEffect(() => {
      frameRef.current = frame;
    }, [frame]);
    // O padding do enquadramento no vocabulario do Leaflet (canto a canto).
    const fitPadding = (map: L.Map, inner: number) => {
      const size = map.getSize();
      const pad = framePadding(
        frameRef.current,
        { width: size.x, height: size.y },
        inner,
      );
      return {
        paddingTopLeft: [pad.left, pad.top] as [number, number],
        paddingBottomRight: [pad.right, pad.bottom] as [number, number],
      };
    };
    const tileRef = useRef<L.TileLayer | null>(null);
    const zoneLayer = useRef<L.LayerGroup | null>(null);
    const staticLayer = useRef<L.LayerGroup | null>(null);
    const vehicleLayer = useRef<L.LayerGroup | null>(null);
    const previewLayer = useRef<L.LayerGroup | null>(null);
    const simLayer = useRef<L.LayerGroup | null>(null);
    const previewRenderer = useRef<L.SVG | null>(null);
    const routeRenderer = useRef<L.Canvas | null>(null);
    const vehicles = useRef<Map<string, Vehicle>>(new Map());
    /** Uma entrada por CORRIDA (`run.id`), viva enquanto a corrida existir. */
    const runLines = useRef<Map<string, RunLines>>(new Map());
    /** Geometria simplificada por (assinatura da corrida, nivel). */
    const routeCache = useRef<RouteGeometryCache<[number, number][]>>(
      createRouteGeometryCache(),
    );
    /** Os pinos RICOS (`L.marker`) vivos — nunca mais que `MAX_RICH_MARKERS`. */
    const deliveryMarkers = useRef<Map<string, L.Marker>>(new Map());
    const deliveryMarkerSignatures = useRef<Map<string, string>>(new Map());
    /** TODOS os destinos do snapshot, ricos ou leves, como o reconcile os viu. */
    const pinData = useRef<Map<string, PinRecord>>(new Map());
    /** Os pinos LEVES (`L.circleMarker` em canvas) vivos, por id. */
    const lightMarkers = useRef<Map<string, L.CircleMarker>>(new Map());
    const lightSignatures = useRef<Map<string, string>>(new Map());
    /**
     * O renderizador em CANVAS dos pinos leves, criado no primeiro uso: um so
     * elemento canvas para todos eles, em vez de um path SVG por pino. Nasce
     * tarde de proposito — sem pino leve nao ha canvas nenhum.
     */
    const lightRenderer = useRef<L.Canvas | null>(null);
    const lightLayer = useRef<L.LayerGroup | null>(null);
    const zoneShapes = useRef<Map<string, ZoneShape>>(new Map());
    /**
     * O entregador ONDE ELE ESTA, por id de entregador — marcador estatico
     * que so muda quando o servidor manda outra posicao fresca. O laco de
     * animacao nao o toca.
     */
    const liveMarkers = useRef<Map<string, L.Marker>>(new Map());
    const liveSignatures = useRef<Map<string, string>>(new Map());
    const originShape = useRef<OriginShape | null>(null);
    const lastFitSignature = useRef("");
    // Ids do snapshot anterior, com o showDelivered que os produziu: e contra
    // ele que `is-new` decide (ligar o historico nao faz as entregues cairem).
    const prevSnapshotIds = useRef<{
      ids: Set<string>;
      showDelivered: boolean;
    } | null>(null);
    const couriersById = useMemo(
      () => new Map(data.couriers.map((courier) => [courier.id, courier])),
      [data.couriers],
    );
    /*
     * AS CORRIDAS DO INSTANTANEO — o MESMO `planRuns` do Mapbox.
     *
     * Este motor ja reimplementou uma regra do outro uma vez (o relato do
     * motoboy) e as duas copias divergiram. A corrida nao repete o erro: quem
     * decide qual parada carrega a moto, quando ela parte e por onde a linha
     * passa e o geo-sim, para os dois.
     */
    const runPlan = useMemo(
      () => planRuns(data?.deliveries ?? [], data?.origin ?? null, data?.runs),
      [data?.deliveries, data?.origin, data?.runs],
    );
    // A MESMA regra do Mapbox, do MESMO `movementStart`: este motor chegou a
    // reimplementa-la e as duas copias divergiram — o relato do motoboy so
    // entrou numa delas.
    const movingSignature = useMemo(
      () =>
        (data?.deliveries ?? [])
          .filter(
            (delivery) =>
              movementStart(
                delivery,
                runPlan.byDelivery.get(delivery.id)?.stop ?? null,
              ) !== null,
          )
          .map((delivery) =>
            [
              delivery.id,
              // A corrida manda no relogio da moto: quando a parada da vez
              // troca, o laco tem de renascer.
              runPlan.byDelivery.get(delivery.id)?.run.motionSignature ?? "",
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
          )
          .sort()
          .join("|"),
      [data?.deliveries, runPlan],
    );
    /*
     * QUEM TEM POSICAO REAL, como chave (Entregas V3, incremento 7 —
     * V3-PER02). O laco das motos simuladas renasce quando o CONJUNTO muda (a
     * moto de alguem sai da tela ou volta a ela). Ate aqui ele dependia do
     * array `couriers` inteiro: cada batida de GPS de quem ja estava ao vivo
     * derrubava e reerguia o laco, e o primeiro passo reescrevia a posicao
     * de todas as motos simuladas.
     */
    const liveCouriersKey = useMemo(
      () =>
        [
          ...couriersWithLivePosition(
            data?.couriers ?? [],
            Date.now() + clockOffsetMs,
          ),
        ]
          .sort()
          .join("|"),
      [data?.couriers, clockOffsetMs],
    );

    /*
     * QUEM E RICO E QUEM E LEVE — o par de `reconcileRichPins` do Mapbox. No
     * maximo `MAX_RICH_MARKERS` destinos sao `L.marker` com o divIcon de
     * sempre (o selecionado, o focado e os mais proximos do centro); os
     * demais sao `L.circleMarker` num unico canvas, com a MESMA cor de estado,
     * borda mais grossa quando a espera e longa, balao e clique. Quem sai do
     * conjunto rico e REMOVIDO da camada, nao escondido. Roda no reconcile,
     * no `moveend` e na selecao — nunca por quadro.
     */
    const reconcileRichPins = useCallback(
      (reason: string, birth: PinBirth | null = null) => {
        const map = mapObj.current;
        const stat = staticLayer.current;
        if (!map || !stat) return;
        const { settled, sameLayer, prevSnapshot } = birth ?? NO_BIRTH;
        const records = [...pinData.current.values()];
        const focusedEl = document.activeElement;
        let focusedId: string | null = null;
        if (focusedEl) {
          for (const [id, marker] of deliveryMarkers.current) {
            if (marker.getElement()?.contains(focusedEl)) {
              focusedId = id;
              break;
            }
          }
        }
        const center = map.getCenter();
        const rich = pickRichMarkers(records, {
          selectedId: clearSelectionRef.current.selectedId,
          focusedId,
          center: { lng: center.lng, lat: center.lat },
          max: MAX_RICH_MARKERS,
        });
        for (const [id, marker] of deliveryMarkers.current) {
          if (rich.has(id) && pinData.current.has(id)) continue;
          stat.removeLayer(marker);
          deliveryMarkers.current.delete(id);
          deliveryMarkerSignatures.current.delete(id);
        }
        for (const id of rich) {
          const d = pinData.current.get(id);
          if (!d) continue;
          const meta = STATUS_META[d.status];
          const { label, waitingLong } = d;
          const markerLabel = d.aria;
          const markerTooltip = d.tooltip;
          const markerSignature = d.signature;
          let marker = deliveryMarkers.current.get(d.id);
          if (!marker) {
            marker = L.marker([d.lat, d.lng], {
              icon: L.divIcon({
                className: "rd-lf-marker",
                html: deliveryPinHtml(meta.color, label, waitingLong),
                iconSize: [26, 26],
                iconAnchor: [13, 26],
              }),
              title: markerLabel,
              alt: markerLabel,
            }).addTo(stat);
            marker.bindTooltip(markerTooltip, {
              direction: "top",
              offset: [0, -24],
            });
            marker.on("click", selectDelivery(onSelectRef, d.id));
            deliveryMarkers.current.set(d.id, marker);
            // Pino NOVO no mesmo snapshot, depois do enquadramento: cai.
            const enter = settled && sameLayer && !prevSnapshot.ids.has(d.id);
            if (enter) {
              flashMarkerClass(marker.getElement(), "is-new", "rd-pin-drop");
            }
          } else if (
            deliveryMarkerSignatures.current.get(d.id) !== markerSignature
          ) {
            marker.options.title = markerLabel;
            marker.options.alt = markerLabel;
            marker.setLatLng([d.lat, d.lng]);
            marker.setIcon(
              L.divIcon({
                className: "rd-lf-marker",
                html: deliveryPinHtml(meta.color, label, waitingLong),
                iconSize: [26, 26],
                iconAnchor: [13, 26],
              }),
            );
            marker.setTooltipContent(markerTooltip);
          }
          deliveryMarkerSignatures.current.set(d.id, markerSignature);
          nameInteractiveMarker(marker, markerLabel);
        }
        diag.note(`pins:${reason}:rich=${rich.size}`);
        // Os leves: circulos em canvas, reconciliados por assinatura. Quem sai
        // da camada leve e quem virou rico ou sumiu — as duas perguntas por
        // conjunto: `light.some` aqui dentro eram ~1 milhao de comparacoes por
        // chamada com mil paradas, e esta funcao roda em todo `moveend`
        // (V2-P11, 29/09/2026).
        const light = records.filter((record) => !rich.has(record.id));
        for (const [id, marker] of lightMarkers.current) {
          if (!rich.has(id) && pinData.current.has(id)) continue;
          lightLayer.current?.removeLayer(marker);
          lightMarkers.current.delete(id);
          lightSignatures.current.delete(id);
        }
        if (light.length > 0 && !lightLayer.current) {
          lightRenderer.current = L.canvas({ padding: 0.5 });
          lightLayer.current = L.layerGroup().addTo(map);
        }
        for (const record of light) {
          const color = STATUS_META[record.status].color;
          const signature = [
            record.lat,
            record.lng,
            color,
            record.waitingLong ? "wait" : "",
            record.tooltip,
            record.aria,
          ].join(":");
          if (lightSignatures.current.get(record.id) === signature) continue;
          const existing = lightMarkers.current.get(record.id);
          if (existing) {
            existing.setLatLng([record.lat, record.lng]);
            existing.setStyle({
              fillColor: color,
              weight: record.waitingLong ? 3 : 2,
            });
            existing.setTooltipContent(record.tooltip);
          } else {
            const marker = L.circleMarker([record.lat, record.lng], {
              renderer: lightRenderer.current ?? undefined,
              radius: 6,
              color: LIGHT_PIN_STROKE,
              weight: record.waitingLong ? 3 : 2,
              opacity: 1,
              fillColor: color,
              fillOpacity: 0.95,
              className: "rd-lf-light",
            });
            marker.bindTooltip(record.tooltip, {
              direction: "top",
              offset: [0, -8],
            });
            const id = record.id;
            marker.on("click", selectDelivery(onSelectRef, id));
            if (lightLayer.current) marker.addTo(lightLayer.current);
            lightMarkers.current.set(id, marker);
          }
          lightSignatures.current.set(record.id, signature);
        }
        setLightPins((current) =>
          current.length === light.length &&
          current.every(
            (entry, index) =>
              entry.id === light[index].id && entry.label === light[index].aria,
          )
            ? current
            : light.map((record) => ({ id: record.id, label: record.aria })),
        );
        diag.gauge("markersRich", deliveryMarkers.current.size);
        diag.gauge("markersLight", light.length);
      },
      [diag],
    );

    /**
     * O NIVEL DE CADA CORRIDA: a selecionada em detalhe cheio, as outras no
     * nivel do zoom. So reescreve a polilinha cujo nivel escrito difere — um
     * `setLatLngs` por corrida por troca de nivel/selecao, do cache.
     */
    const applyRunDetail = useCallback(
      (focusRunId: string | null) => {
        const level = detailLevelRef.current;
        const rebuilt = () => diag.count("sourceGeometryRebuilds");
        for (const [id, lines] of runLines.current) {
          const wanted = id === focusRunId ? ROUTE_DETAIL_FULL : level;
          if (lines.writtenLevel === wanted) continue;
          const latLngs = runLatLngsAt(
            lines.run,
            wanted,
            routeCache.current,
            rebuilt,
          );
          lines.casing.setLatLngs(latLngs);
          lines.flow.setLatLngs(latLngs);
          lines.writtenLevel = wanted;
          diag.count("setDataCalls");
        }
      },
      [diag],
    );

    // Init do mapa (uma vez). O tile-layer e gerido por outro effect (troca de estilo).
    const originLat = data?.origin?.lat;
    const originLng = data?.origin?.lng;
    useEffect(() => {
      if (
        !mapRef.current ||
        mapObj.current ||
        originLat == null ||
        originLng == null
      )
        return;
      const mountedZoneShapes = zoneShapes.current;
      const mountedVehicles = vehicles.current;
      const mountedRunLines = runLines.current;
      const mountedRouteCache = routeCache.current;
      const mountedDeliveryMarkers = deliveryMarkers.current;
      const mountedDeliveryMarkerSignatures = deliveryMarkerSignatures.current;
      const mountedPinData = pinData.current;
      const mountedLightMarkers = lightMarkers.current;
      const mountedLightSignatures = lightSignatures.current;
      const mountedLiveMarkers = liveMarkers.current;
      const mountedLiveSignatures = liveSignatures.current;
      const map = L.map(mapRef.current, {
        center: [originLat, originLng],
        zoom: 13,
        zoomControl: true,
        zoomAnimation: !prefersReducedMotion(),
        fadeAnimation: !prefersReducedMotion(),
        markerZoomAnimation: !prefersReducedMotion(),
        // Previa, ensaio e zonas conservam SVG. O volume de corridas usa um
        // renderer dedicado, com a vida do mapa, nunca um Canvas por rota.
        preferCanvas: false,
      });
      // Markers do Leaflet nao propagam cliques ao mapa. A selecao so sai
      // pelo fundo/Escape, sem descartar uma rota que esta sendo planejada.
      const host = mapRef.current;
      const clearSelection = () => {
        const current = clearSelectionRef.current;
        if (!current.selectedId || current.routePlanningId) return false;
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
      map.on("click", onMapClick);
      host.addEventListener("keydown", onMapKeyDown);
      diag.count("listeners");
      diag.count("mapCreated");
      const disposeFieldProbe = loadMapFieldProbe({ enabled: diag.enabled, host, events: map, engine: "leaflet", quality: () => liteRef.current ? "lite" : "full" });
      zoneLayer.current = L.layerGroup().addTo(map);
      staticLayer.current = L.layerGroup().addTo(map);
      previewLayer.current = L.layerGroup().addTo(map);
      simLayer.current = L.layerGroup().addTo(map);
      vehicleLayer.current = L.layerGroup().addTo(map);
      previewRenderer.current = L.svg({ padding: 0.5 });
      mapObj.current = map;
      // M12: todo `invalidateSize` do motor e contado no diagnostico.
      const invalidateSize = () => {
        map.invalidateSize();
        diag.count("resizes");
      };
      const invalidateTimer = window.setTimeout(invalidateSize, 120);
      // `invalidateSize` so quando a dimensao do host de fato mudou: o
      // observador tambem dispara por mudancas que nao alteram o tamanho, e o
      // Leaflet re-projeta tudo a cada chamada.
      const observedHost = mapRef.current;
      const lastSize = { width: -1, height: -1 };
      const resizeObserver =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => {
              const width = observedHost.clientWidth;
              const height = observedHost.clientHeight;
              if (width === lastSize.width && height === lastSize.height)
                return;
              lastSize.width = width;
              lastSize.height = height;
              invalidateSize();
            });
      resizeObserver?.observe(observedHost);
      // A CAMERA OCUPA O MAPA (paridade com o Mapbox): `movestart`/`zoomstart`
      // ligam a razao `camera` de `data-map-busy` e pausam o laco; `moveend`
      // (o Leaflet fecha todo zoom com um `moveend`) desliga e retoma.
      const busy = createMapBusyFlag(mapBusyTarget(mapRef.current));
      busyFlag.current = busy;
      // O modo leve ja vigente entra na razao `quality` ao nascer a flag.
      busy.set("quality", liteRef.current);
      // O centro mudou: reescolhe quem e HTML e quem e circulo, no fim do
      // gesto. O zoom trocou de NIVEL: as corridas nao selecionadas trocam
      // de detalhe (effect de `detailLevel`), do cache.
      const refreshRichPins = () => reconcileRichPins("moveend");
      const syncDetailLevel = () => {
        const level = routeDetailLevel(map.getZoom());
        if (level === detailLevelRef.current) return;
        // O ref na hora: o reconcile do mesmo commit ja desenha no nivel certo.
        detailLevelRef.current = level;
        setDetailLevel(level);
      };
      map.on("moveend", refreshRichPins);
      map.on("zoomend", syncDetailLevel);
      const cameraStart = () => {
        if (cameraMoving.current) return;
        cameraMoving.current = true;
        busy.set("camera", true);
        // A pausa da camera nao e passo lento: o medidor de qualidade nao
        // pode ler a duracao do arraste como engasgo (26/09/2026).
        qualityMeter.current?.markGap();
      };
      const cameraEnd = () => {
        if (!cameraMoving.current) return;
        cameraMoving.current = false;
        busy.set("camera", false);
        resumeMotion.current?.();
      };
      map.on("movestart", cameraStart);
      map.on("zoomstart", cameraStart);
      map.on("moveend", cameraEnd);
      const drag = (event: L.LeafletEvent) => {
        userDragging.current = event.type === "dragstart";
      };
      map.on("dragstart dragend", drag);

      return () => {
        map.off("dragstart dragend", drag);
        disposeFieldProbe();
        userDragging.current = false;
        window.clearTimeout(invalidateTimer);
        resizeObserver?.disconnect();
        map.off("click", onMapClick);
        host.removeEventListener("keydown", onMapKeyDown);
        diag.count("listeners", -1);
        map.off("movestart", cameraStart);
        map.off("zoomstart", cameraStart);
        map.off("moveend", cameraEnd);
        map.off("moveend", refreshRichPins);
        map.off("zoomend", syncDetailLevel);
        cameraMoving.current = false;
        busy.clear();
        if (busyFlag.current === busy) busyFlag.current = null;
        /*
         * O MARCADOR AO VIVO SAI DA CAMADA E DO REGISTRO JUNTO COM O MAPA.
         *
         * Este effect depende de `[originLat, originLng]`: quando o dono
         * corrige o pino da loja (`POST /delivery/location`), o mapa e
         * destruido e recriado. Se a assinatura sobrevivesse, o reconcile leria
         * a mesma e daria `continue` — o marcador nunca nasceria no mapa novo e
         * `setLatLng`/`setIcon` passariam a mexer num orfao. Pior: o id
         * continuaria em `couriersWithLivePosition`, que SUPRIME o veiculo
         * simulado daquela pessoa. O entregador sumiria da tela — sem ponto ao
         * vivo e sem moto — ate o componente desmontar. O Mapbox ja limpava os
         * dois (`mountedLiveMarkers`/`mountedLiveSignatures`); aqui faltava.
         */
        for (const [, marker] of mountedLiveMarkers) marker.remove();
        map.remove();
        // Leaflet 1.9 conserva o scroll do host; Activity conserva o host.
        // Soltar o registro do SDK impede que ele retenha o mapa destruido.
        // @types/leaflet omite a sobrecarga publica off(elemento, tipos).
        (L.DomEvent.off as (element: HTMLElement, types: string) => typeof L.DomEvent)(
          host,
          "scroll",
        );
        diag.count("mapDestroyed");
        mapObj.current = null;
        tileRef.current = null;
        zoneLayer.current = null;
        staticLayer.current = null;
        previewLayer.current = null;
        simLayer.current = null;
        vehicleLayer.current = null;
        previewRenderer.current = null;
        routeRenderer.current = null;
        lightLayer.current = null;
        lightRenderer.current = null;
        mountedZoneShapes.clear();
        originShape.current = null;
        mountedVehicles.clear();
        mountedRunLines.clear();
        mountedRouteCache.clear();
        mountedDeliveryMarkers.clear();
        mountedDeliveryMarkerSignatures.clear();
        mountedPinData.clear();
        mountedLightMarkers.clear();
        mountedLightSignatures.clear();
        mountedLiveMarkers.clear();
        mountedLiveSignatures.clear();
        lastFitSignature.current = "";
        prevSnapshotIds.current = null;
      };
    }, [originLat, originLng, reconcileRichPins, diag]);

    /*
     * O MODO EFETIVO NA RAIZ (par do Mapbox): `data-map-quality` para a folha
     * desligar decoracao (radar, pulso de parado, tracejado do Leaflet); a
     * razao `quality` de `data-map-busy` para o vidro perder o blur. O alvo e
     * capturado na montagem porque na desmontagem o ref ja esta nulo.
     */
    useEffect(() => {
      const target = mapBusyTarget(mapRef.current);
      applyMapQualityAttribute(target, quality);
      busyFlag.current?.set("quality", quality === "lite");
      return () => {
        clearMapQualityAttribute(target);
      };
    }, [quality, originLat, originLng]);

    // Fallback interativo sem chave. O raster CARTO exige API key e serve
    // marca-d'agua sem ela. OSM Standard fica no cache HTTP do navegador;
    // nao ha download offline, prefetch de areas ou proxy de tiles.
    useEffect(() => {
      const map = mapObj.current;
      if (!map) return;
      if (tileRef.current) {
        map.removeLayer(tileRef.current);
        tileRef.current = null;
      }
      const layer = L.tileLayer(
        "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          className: "rd-leaflet-basemap",
          maxZoom: 19,
          detectRetina: false,
          updateWhenIdle: true,
          keepBuffer: 2,
          referrerPolicy: "strict-origin-when-cross-origin",
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
        },
      );
      layer.addTo(map);
      layer.bringToBack();
      tileRef.current = layer;
    }, [originLat, originLng]);

    // Reconcilia pins + rotas + veiculos por identidade. Refetches que trazem os
    // mesmos dados preservam as instancias Leaflet, o foco, os tooltips e a
    // animacao em curso; somente itens novos, alterados ou removidos tocam o DOM.
    useEffect(() => {
      const map = mapObj.current;
      if (
        !map ||
        !staticLayer.current ||
        !vehicleLayer.current ||
        !zoneLayer.current ||
        !data?.origin
      )
        return;

      const stat = staticLayer.current;
      const vlayer = vehicleLayer.current;
      const zonesLayer = zoneLayer.current;
      if (!routeRenderer.current && runPlan.runs.length > MAX_SVG_RUNS) {
        const pane = map.createPane("deliveryRoutes");
        // Sob pinos, zonas e previas; sobre os tiles. Um renderer nao pode
        // cobrir os controles nem mudar quem recebe o clique do destino.
        pane.style.zIndex = "399";
        const renderer = L.canvas({ pane: "deliveryRoutes", padding: 0.1 });
        // O tracejado continua desenhado. No volume ele nao anima sozinho:
        // posicao, percurso e tempo continuam pelo unico laco das motos.
        // O renderer fica ate a desmontagem, mesmo se o volume baixar; nao
        // oscila a cada despacho/recolhimento e cancela seu redraw ao sair.
        routeRenderer.current = renderer;
        // A carga pode crescer com a Central aberta. Migra so os desenhos,
        // conservando os registros de progresso e os marcadores das motos.
        // Substituir o Path libera tambem o antigo elemento SVG destacado.
        const migrate = (path: L.Polyline) => {
          const next = L.polyline(
            path.getLatLngs() as L.LatLngExpression[] | L.LatLngExpression[][],
            { ...path.options, renderer },
          );
          vlayer.removeLayer(path);
          return next.addTo(vlayer);
        };
        for (const lines of runLines.current.values()) {
          lines.casing = migrate(lines.casing);
          lines.flow = migrate(lines.flow);
          if (lines.straight) lines.straight = migrate(lines.straight);
        }
        for (const vehicle of vehicles.current.values()) {
          vehicle.remaining = migrate(vehicle.remaining);
          vehicle.traveled = migrate(vehicle.traveled);
        }
        for (const lines of runLines.current.values())
          lines.flow.bringToFront();
      }
      const renderer = routeRenderer.current ?? undefined;
      diag.count("reconciles");
      diag.gauge("uncoveredStops", runPlan.uncovered);
      // Relogio do servidor (mesmo offset das linhas da lista). A idade da
      // pendente so e reavaliada aqui, a cada snapshot — o pino pode acender
      // ate meio minuto depois da linha, nunca antes. Mesmo criterio do motor
      // Mapbox: a legenda "esperando ha muito" vale para os dois mapas.
      const nowMs = Date.now() + clockOffsetMs;
      // Depois do enquadramento inicial, o que chega e novidade: pino novo
      // cai, veiculo novo dispara o anel da origem. Na primeira carga nada
      // disso — trinta pinos caindo juntos e desfile, nao informacao. Mesmo
      // criterio do Mapbox (`settled`), com a mesma tranca de movimento.
      const settled =
        lastFitSignature.current === "fitted" && !prefersReducedMotion();
      // So e "novo" o que nao estava no snapshot anterior com o MESMO
      // showDelivered; o reconcile causado pela troca da camada nao faz
      // nada cair (prevSnapshot de outra camada nao serve de base).
      const prevSnapshot = prevSnapshotIds.current;
      const sameLayer =
        prevSnapshot !== null && prevSnapshot.showDelivered === showDelivered;

      // Aneis das ZONAS de entrega (raio + taxa) — maior por baixo.
      const zones = [...(data.deliveryConfig?.zones ?? [])].sort(
        (a, b) => b.maxKm - a.maxKm,
      );
      const desiredZoneIds = new Set<string>();
      if (showZones) {
        const zoneColors = deliveryPalette().zones;
        zones.forEach((zone, index) => {
          // maxKm e a identidade semantica da faixa; inserir uma nova zona nao
          // desloca/recria as demais como aconteceria com uma chave por indice.
          const id = `zone:${zone.maxKm}`;
          const color =
            zoneColors[(zones.length - 1 - index) % zoneColors.length];
          const signature = [
            data.origin!.lat,
            data.origin!.lng,
            zone.maxKm,
            zone.feeCents,
            color,
          ].join(":");
          desiredZoneIds.add(id);
          const current = zoneShapes.current.get(id);
          if (current?.signature === signature) return;
          if (current) zonesLayer.removeLayer(current.layer);
          const layer = L.circle([data.origin!.lat, data.origin!.lng], {
            radius: zone.maxKm * 1000,
            color,
            weight: 1.5,
            opacity: 0.55,
            fillColor: color,
            fillOpacity: 0.05,
            dashArray: "5 6",
            interactive: false,
          })
            .bindTooltip(
              t("delivery.map.zoneTooltip", {
                km: zone.maxKm,
                fee: brl(zone.feeCents),
              }),
              {
                permanent: false,
                direction: "center",
              },
            )
            .addTo(zonesLayer);
          zoneShapes.current.set(id, { signature, layer });
        });
      }
      for (const [id, shape] of zoneShapes.current) {
        if (desiredZoneIds.has(id)) continue;
        zonesLayer.removeLayer(shape.layer);
        zoneShapes.current.delete(id);
      }

      const bounds: L.LatLngExpression[] = [[data.origin.lat, data.origin.lng]];
      const focusRadiusMeters =
        (data.deliveryConfig?.maxKm ?? 10) * 1000 * 1.25;

      // Origem.
      const originSignature = `${data.origin.lat}:${data.origin.lng}`;
      if (originShape.current?.signature !== originSignature) {
        if (originShape.current) stat.removeLayer(originShape.current.marker);
        const marker = L.marker([data.origin.lat, data.origin.lng], {
          icon: L.divIcon({
            className: "rd-lf-marker",
            html: originMarkerHtml(),
            iconSize: [36, 36],
            iconAnchor: [18, 18],
          }),
          zIndexOffset: 1000,
          interactive: false,
          keyboard: false,
        }).addTo(stat);
        originShape.current = { signature: originSignature, marker };
      }

      // Entregadores com posicao REAL fresca: o servidor so a manda quando e
      // fresca, e com ela o veiculo simulado daquela pessoa nao e desenhado.
      const liveCourierIds = couriersWithLivePosition(
        data.couriers,
        Date.now() + clockOffsetMs,
      );
      for (const courier of data.couriers) {
        const position = courier.position;
        if (!position || !liveCourierIds.has(courier.id)) continue;
        const color =
          courierColor.get(courier.id) ?? STATUS_META.DISPATCHED.color;
        const liveLabel = t("delivery.map.tagLive");
        const signature = [
          position.lat,
          position.lng,
          color,
          courier.vehicle,
          courier.name,
          liveLabel,
        ].join(":");
        if (liveSignatures.current.get(courier.id) === signature) continue;
        const html = courierLiveMarkerHtml(
          courier.vehicle,
          color,
          courier.name,
          liveLabel,
        );
        const icon = L.divIcon({
          className: "rd-vehicle-marker rd-lf-marker",
          html,
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        });
        const label = t("delivery.map.courierLiveAria", {
          courier: courier.name,
        });
        const existing = liveMarkers.current.get(courier.id);
        if (existing) {
          existing.setLatLng([position.lat, position.lng]);
          existing.setIcon(icon);
          existing.options.title = label;
          existing.options.alt = label;
        } else {
          const marker = L.marker([position.lat, position.lng], {
            icon,
            zIndexOffset: 900,
            interactive: false,
            keyboard: false,
            title: label,
            alt: label,
          }).addTo(stat);
          liveMarkers.current.set(courier.id, marker);
        }
        liveSignatures.current.set(courier.id, signature);
      }
      for (const [id, marker] of liveMarkers.current) {
        if (liveCourierIds.has(id)) continue;
        stat.removeLayer(marker);
        liveMarkers.current.delete(id);
        liveSignatures.current.delete(id);
      }

      const desiredDeliveryIds = new Set<string>();
      const desiredVehicleIds = new Set<string>();
      const desiredRunIds = new Set<string>();
      // As corridas cujo tracejado precisa subir de novo (ver `elevarFluxo`).
      const fluxosParaSubir = new Set<string>();
      // A corrida da entrega selecionada nasce em detalhe CHEIO; as outras,
      // no nivel do zoom (ver `applyRunDetail`). A selecao e lida do ref, e
      // NAO e dependencia deste efeito (V2-P11, 29/09/2026): trocar o
      // destaque relia as mil entregas, traduzia e formatava mil rotulos e
      // reconciliava tudo. Quem acompanha a selecao sao os efeitos dela
      // (`reconcileRichPins("selection")`, o balao e `applyRunDetail`).
      const focusId = clearSelectionRef.current.selectedId;
      const selectedRunId = focusId
        ? (runPlan.byDelivery.get(focusId)?.run.id ?? null)
        : null;
      const rebuilt = () => diag.count("sourceGeometryRebuilds");

      /*
       * O TRACO DA CORRIDA VEM PRIMEIRO, E VEM SOZINHO. Ver `removeRunLines`
       * para o porque de ele ter deixado de morar dentro do veiculo.
       *
       * Primeiro tambem no sentido do desenho: quem nasce antes fica por
       * baixo no SVG do Leaflet, e e ai que o arremate escuro tem de ficar —
       * sob o nucleo colorido da perna que a moto esta andando.
       */
      for (const run of runPlan.runs) {
        if (run.path.length < 2 && run.straight.length === 0) continue;
        desiredRunIds.add(run.id);
        const existente = runLines.current.get(run.id);
        if (existente?.signature === run.pathSignature) continue;
        if (existente) removeRunLines(vlayer, existente);
        const runLevel =
          run.id === selectedRunId ? ROUTE_DETAIL_FULL : detailLevelRef.current;
        const runPts = runLatLngsAt(run, runLevel, routeCache.current, rebuilt);
        // Arremate escuro separa a rota colorida do raster nos dois temas.
        // O filtro de tema afeta apenas tiles, nunca esta geometria.
        const casing = L.polyline(runPts, {
          renderer,
          color: "rgb(24, 21, 19)",
          weight: 9,
          opacity: 0.45,
          lineCap: "round",
          interactive: false,
          className: "rd-live-route-casing",
        }).addTo(vlayer);
        // O FLUXO: o unico trabalho que o tracejado sempre teve — dizer que a
        // rota esta VIVA. Fino, escuro, por cima do nucleo — e e por isso que
        // ele precisa SUBIR depois que o nucleo da perna nascer.
        const flow = L.polyline(runPts, {
          renderer,
          color: "rgb(24, 21, 19)",
          weight: 2,
          opacity: 0.6,
          dashArray: "7 11",
          lineCap: "round",
          interactive: false,
          className: "rd-live-route-flow",
        }).addTo(vlayer);
        // O TRECHO EM LINHA RETA (D5): pontilhado, apagado, sem moto — nao e
        // rua medida, e o desenho nao pode fingir que e.
        const straight =
          run.straight.length > 0
            ? L.polyline(
                run.straight.map((segment) =>
                  segment.map(([lng, lat]) => [lat, lng] as [number, number]),
                ),
                {
                  renderer,
                  color: "rgb(24, 21, 19)",
                  weight: 2.5,
                  opacity: 0.5,
                  dashArray: "2 8",
                  lineCap: "round",
                  interactive: false,
                  className: "rd-live-route-straight",
                },
              ).addTo(vlayer)
            : null;
        runLines.current.set(run.id, {
          signature: run.pathSignature,
          casing,
          flow,
          run,
          writtenLevel: runLevel,
          straight,
        });
        fluxosParaSubir.add(run.id);
      }

      for (const d of data.deliveries) {
        if (d.status === "DELIVERED" && d.returnedAt && !showDelivered)
          continue;
        desiredDeliveryIds.add(d.id);
        // Um registro legado fora da area nao pode achatar todas as rotas validas.
        if (d.distanceMeters == null || d.distanceMeters <= focusRadiusMeters) {
          bounds.push([d.lat, d.lng]);
        }
        const meta = STATUS_META[d.status];
        const label = d.routeSeq
          ? `<b>${d.routeSeq}</b>`
          : d.status === "DELIVERED"
            ? "<b>✓</b>"
            : "";
        // O MESMO sinal de `data-waiting="long"` da linha da lista: idade de
        // `placedAt` (dado real) acima do limite compartilhado.
        const waitingLong =
          d.status === "PENDING" &&
          (nowMs - Date.parse(d.placedAt)) / 60_000 >=
            PENDING_LONG_WAIT_MINUTES;
        const markerLabel = `${d.code}, ${d.customerName}, ${t(meta.labelKey)}`;
        // O balao liga o cartao ao pino: codigo em mono (a folha o pinta no tom
        // de pendente), nome e valor — o mesmo trio do cartao selecionado.
        const markerTooltip = `<b>${escapeHtml(d.code)}</b>${escapeHtml(d.customerName)} · ${brl(d.totalCents)}`;
        const markerSignature = [
          d.lat,
          d.lng,
          d.status,
          d.routeSeq ?? "",
          d.code,
          d.customerName,
          d.neighborhood ?? d.addressLine,
          d.totalCents,
          waitingLong ? "wait" : "",
        ].join(":");
        // O pino e DESCRITO aqui e MATERIALIZADO em `reconcileRichPins`:
        // rico (`L.marker`) ou leve (circulo em canvas), conforme o teto e o
        // centro da tela. A queda do pino novo (`is-new`) e decidida la, com
        // o nascimento deste snapshot (`PinBirth`).
        pinData.current.set(d.id, {
          id: d.id,
          lat: d.lat,
          lng: d.lng,
          status: d.status,
          label,
          waitingLong,
          aria: markerLabel,
          tooltip: markerTooltip,
          signature: markerSignature,
        });

        // Veiculo simulado para entregas em rota com geometria real, pela
        // MESMA regra do Mapbox (`movementStart`, no geo-sim).
        //
        // Com posicao REAL fresca daquele entregador so o MARCADOR cala — o
        // ponto "ao vivo" acima ja diz onde a pessoa esta. A entrada continua
        // desejada, e com ela as tres polilinhas: tirar a entrada apagava a
        // rota inteira daquela entrega, e como a frescura da posicao e
        // reavaliada a cada snapshot, sinal instavel a destruia e recriava
        // em ciclo.
        const placed = runPlan.byDelivery.get(d.id) ?? null;
        const movement = placed ? movementStart(d, placed.stop) : null;
        const live = Boolean(d.courierId && liveCourierIds.has(d.courierId));
        if (movement && placed) {
          const returning = movement.returning;
          const movementStartedAt = movement.startedAt;
          // UMA moto por CORRIDA (V2-A03): a chave e a corrida, e a troca da
          // parada da vez (A -> B) nao cria outra moto nem outro aviso.
          desiredVehicleIds.add(placed.run.id);
          const color = d.courierId
            ? (courierColor.get(d.courierId) ?? STATUS_META.ASSIGNED.color)
            : STATUS_META.DISPATCHED.color;
          const vehName =
            (d.courierId ? couriersById.get(d.courierId)?.vehicle : null) ??
            "MOTO";
          const durationSec = movement.durationSec;
          const haltMs = movement.haltAt ? Date.parse(movement.haltAt) : null;
          // O cracha da moto parada diz o que o motoboy ja relatou; andando,
          // diz o rumo de sempre. Chave i18n, nunca texto cru.
          const stateLabel = t(vehicleTagKey(movement));
          /*
           * OS CARIMBOS DO MOTOBOY ENTRAM NA ASSINATURA.
           *
           * Sem eles, um snapshot em que SO o relato mudou casava com a
           * assinatura anterior e caia no `continue` abaixo: a moto so
           * congelaria no proximo snapshot que mudasse outra coisa.
           */
          // A PERNA EM RISCO RETO nasce da parada ANTERIOR, e a corrida
          // inteira entra na assinatura: quando a parada da vez troca ou a
          // ordem muda, o movimento de ontem nao pode ser reusado.
          const path = movementPath(movement, placed.stop);
          const vehicleSignature = [
            d.id,
            placed.run.motionSignature,
            returning ? "return" : "delivery",
            movementStartedAt,
            durationSec,
            d.arrivedAt ?? "",
            d.courierReportedDeliveredAt ?? "",
            d.courierReportedReturnAt ?? "",
            color,
            vehName,
            d.courierName ?? "",
            d.customerName,
            stateLabel,
            routeGeometrySignature(d),
          ].join(":");
          const currentVehicle = vehicles.current.get(placed.run.id);
          // O CICLO DE VIDA DO MARCADOR, separado do da ROTA: trocar de
          // simulado para ao vivo (e de volta) so tira ou devolve o marcador.
          // Fica FORA da assinatura, e antes do `continue`, senao um snapshot
          // que so muda a frescura da posicao nao chegaria aqui — e aqui a
          // troca de assinatura reconstroi tudo, o que apagaria a rota.
          if (currentVehicle) setVehicleLive(vlayer, currentVehicle, live);
          if (currentVehicle?.signature === vehicleSignature) continue;
          if (currentVehicle) removeVehicleLayers(vlayer, currentVehicle);
          // Veiculo NOVO na malha (nao a troca de assinatura de um que ja
          // existia): a origem avisa com um anel, uma vez.
          if (!currentVehicle && settled) {
            flashMarkerClass(
              originShape.current?.marker.getElement(),
              "is-dispatch-ping",
              "rd-dispatch-ping",
            );
          }

          /*
           * NADA DE INVERTER. Ate 19/09/2026 a volta era a geometria da
           * entrega ao contrario. Com pernas, o inverso da ultima perna e
           * "p2 -> p1" — o caminho da casa do cliente ANTERIOR, nao o da
           * loja. A volta tem linha propria agora, e sem ela nao ha volta.
           */
          const pts = capRoutePoints(
            path.map(([lng, lat]) => [lat, lng] as [number, number]),
          );
          const { cum, total } = cumulative(pts);
          /*
           * O TRACO E DA CORRIDA, A COR E DA PERNA.
           *
           * O arremate e o tracejado desenham o caminho INTEIRO encadeado
           * (loja -> p1 -> p2, e -> loja quando a volta esta no ar), e por
           * isso nasceram LA EM CIMA, na passada das corridas: eles nao
           * dependem de haver moto calculavel nesta parada. O nucleo colorido
           * e o trilho percorrido continuam sendo da PERNA que a moto esta
           * andando — eles sao o progresso dela, e progresso de uma moto so se
           * conta numa perna de cada vez.
           */
          fluxosParaSubir.add(placed.run.id);
          // O NUCLEO, SOLIDO. O tracejado tirava 61% da tinta e derrubava a
          // rota para 1,29:1; ele nao sumiu, mudou de camada (o fluxo da
          // corrida, que sobe por cima no fim da passada).
          const remaining = L.polyline(pts, {
            renderer,
            color,
            weight: 4.5,
            opacity: 0.9,
            lineCap: "round",
            interactive: false,
            className: "rd-live-route-remaining",
          }).addTo(vlayer);
          const traveled = L.polyline([pts[0]], {
            renderer,
            color,
            weight: 6,
            opacity: 0.98,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
            className: "rd-live-route-traveled",
          }).addTo(vlayer);
          const courierDisplayName =
            d.courierName ?? t("delivery.map.courierFallback");
          const vehicleLabel = returning
            ? t("delivery.map.vehicleReturningAria", {
                courier: courierDisplayName,
              })
            : t("delivery.map.vehicleEnRouteAria", {
                courier: courierDisplayName,
                customer: d.customerName,
              });
          const marker = L.marker(pts[0], {
            icon: L.divIcon({
              className: "rd-vehicle-marker rd-lf-marker",
              html: vehicleMarkerHtml(
                vehName,
                color,
                courierDisplayName,
                returning,
                stateLabel,
              ),
              iconSize: [72, 72],
              iconAnchor: [36, 36],
            }),
            zIndexOffset: 900,
            title: vehicleLabel,
            alt: vehicleLabel,
          }).addTo(vlayer);
          nameInteractiveMarker(marker, vehicleLabel);
          marker.on("click", selectDelivery(onSelectRef, d.id));
          const entry: Vehicle = {
            signature: vehicleSignature,
            pts,
            cum,
            total,
            durationSec,
            dispatchedMs: Date.parse(movementStartedAt),
            haltMs,
            live: false,
            color,
            marker,
            traveled,
            remaining,
            lastIdx: -1,
            lastFraction: -1,
            lastBearing: Number.NaN,
            lastPositionMs: 0,
            parked: false,
            element:
              marker
                .getElement()
                ?.querySelector<SVGElement>(".rd-vehicle-art") ?? null,
            root: marker.getElement() ?? null,
            moving: false,
          };
          vehicles.current.set(placed.run.id, entry);
          // Nasceu (ou renasceu) com posicao real no ar: a rota entra, o
          // marcador nao.
          setVehicleLive(vlayer, entry, live);
        }
      }
      prevSnapshotIds.current = { ids: desiredDeliveryIds, showDelivered };

      // Os destinos que sumiram do snapshot saem do registro; quem ficou e
      // rico ou leve pelo teto e pelo centro da tela. O nascimento deste
      // snapshot decide a queda do pino novo.
      for (const id of [...pinData.current.keys()]) {
        if (!desiredDeliveryIds.has(id)) pinData.current.delete(id);
      }
      reconcileRichPins("reconcile", {
        settled,
        sameLayer,
        prevSnapshot: prevSnapshot ?? NO_BIRTH.prevSnapshot,
      });
      for (const [id, vehicle] of vehicles.current) {
        if (desiredVehicleIds.has(id)) continue;
        removeVehicleLayers(vlayer, vehicle);
        vehicles.current.delete(id);
      }
      for (const [id, lines] of runLines.current) {
        if (desiredRunIds.has(id)) continue;
        removeRunLines(vlayer, lines);
        runLines.current.delete(id);
      }
      /*
       * O TRACEJADO SOBE POR ULTIMO, e so nas corridas que mudaram.
       *
       * Ele e o unico traco que tem de ficar ACIMA do nucleo da perna, e o
       * nucleo nasce depois dele (o arremate precisa estar embaixo, entao a
       * corrida inteira nasce antes do veiculo). `bringToFront` e a ordem do
       * SVG do Leaflet: chamar em todo snapshot remexeria o DOM a cada pulso
       * por nada, entao so sobe quem nasceu ou renasceu neste.
       */
      for (const id of fluxosParaSubir) {
        runLines.current.get(id)?.flow.bringToFront();
      }
      // As corridas que ja existiam ganham o nivel que o zoom/selecao pedem.
      applyRunDetail(selectedRunId);

      // Background updates leave the camera with the operator. Only the
      // initial fit and explicit selection/planning/recenter may move it.
      if (!lastFitSignature.current) {
        lastFitSignature.current = "fitted";
        if (bounds.length > 1)
          map.fitBounds(L.latLngBounds(bounds).pad(0.18), {
            animate: false,
            ...fitPadding(map, 16),
          });
        else
          map.setView([data.origin.lat, data.origin.lng], 14, {
            animate: false,
          });
      }
    }, [
      data,
      runPlan,
      courierColor,
      couriersById,
      showDelivered,
      reconcileRichPins,
      applyRunDetail,
      diag,
      // `onSelect` continua na lista embora os cliques leiam `onSelectRef`
      // (um marcador vive varios snapshots; o ref evita o handler velho): um
      // `onSelect` novo re-roda o reconcile, que e guardado por assinatura e
      // nao toca em nada — e a ordem destes quatro e pinada por
      // entregas-nao-falham-em-silencio.contract.test.mjs.
      showZones,
      clockOffsetMs,
      t,
      onSelect,
    ]);

    // O zoom trocou de NIVEL: as corridas nao selecionadas trocam de
    // detalhe, do cache. Um `setLatLngs` por corrida, nunca por quadro.
    useEffect(() => {
      applyRunDetail(
        selectedId
          ? (runPlan.byDelivery.get(selectedId)?.run.id ?? null)
          : null,
      );
    }, [detailLevel, selectedId, runPlan, applyRunDetail]);

    useEffect(() => {
      const map = mapObj.current;
      const layer = previewLayer.current;
      const renderer = previewRenderer.current;
      layer?.clearLayers();
      const options = routeOptions;
      if (!map || !layer || !renderer || !routePlanningId || !options?.length)
        return;

      const ordered = [...options].sort((left, right) =>
        left.index === selectedRouteIndex
          ? 1
          : right.index === selectedRouteIndex
            ? -1
            : 0,
      );
      const routePalette = deliveryPalette();
      for (const option of ordered) {
        const points = capRoutePoints(
          option.geometry.map(([lng, lat]) => [lat, lng] as [number, number]),
        );
        const selected = option.index === selectedRouteIndex;
        /*
         * O ARREMATE VALE PARA AS DUAS, e para a alternativa vale MAIS.
         *
         * A alternativa era `--ros-text-muted` a 0,42 sobre o CartoDB Voyager,
         * que e claro em qualquer tema. No tema escuro esse token clareia — e
         * a medicao de 19/09 deu 1,01:1: a linha existia no SVG e nao existia
         * para o olho. Um arremate escuro por baixo resolve os dois temas de
         * uma vez, porque o que ele contrasta e o BASEMAP, que nao muda.
         */
        L.polyline(points, {
          renderer,
          color: "rgb(24, 21, 19)",
          weight: selected ? 11 : 8,
          opacity: selected ? 0.5 : 0.4,
          lineCap: "round",
          interactive: false,
          className: "rd-route-casing",
        }).addTo(layer);
        if (selected) {
          L.polyline(points, {
            renderer,
            color: routePalette.routeSelected,
            weight: 13,
            opacity: 0.16,
            lineCap: "round",
            interactive: false,
            className: "rd-route-halo",
          }).addTo(layer);
        }
        L.polyline(points, {
          renderer,
          color: selected
            ? routePalette.routeSelected
            : routePalette.routeAlternative,
          weight: selected ? 6 : 4.5,
          // A alternativa sobe de 0,42 para 0,85: ela e uma ESCOLHA que o
          // operador precisa comparar com a selecionada, nao um fantasma. O
          // que a distingue continua sendo o tracejado e a cor, nao o sumico.
          opacity: selected ? 0.98 : 0.85,
          dashArray: selected ? undefined : "8 10",
          lineCap: "round",
          lineJoin: "round",
          className: selected ? "rd-route-primary" : "rd-route-alternative",
        }).addTo(layer);
        if (selected) {
          L.polyline(points, {
            renderer,
            color: "white",
            weight: 2,
            opacity: 0.82,
            dashArray: "2 15",
            lineCap: "round",
            interactive: false,
            className: "rd-route-flow",
          }).addTo(layer);
        }
      }
      const selected =
        options.find((option) => option.index === selectedRouteIndex) ??
        options[0];
      if (selected) {
        const bounds = L.latLngBounds(
          selected.geometry.map(([lng, lat]) => [lat, lng] as [number, number]),
        );
        map.fitBounds(bounds.pad(0.2), {
          animate: !prefersReducedMotion(),
          duration: 0.45,
          ...fitPadding(map, 16),
        });
      }
    }, [
      routeOptions,
      routePlanningId,
      selectedRouteIndex,
      originLat,
      originLng,
    ]);

    /*
     * O ENSAIO DE ROTA no Leaflet — a mesma verdade do outro motor.
     *
     * Fica FORA do laco de animacao: este desenho nao se mexe, entao nao paga
     * quadro nenhum. O pino sai sempre; a linha, so quando ha rua medida.
     * Ligar origem e destino com um risco reto quando o roteirizador caiu
     * diria ao dono que o motoboy corta quarteirao — e e exatamente o que o
     * servidor se recusa a afirmar quando devolve `geometry: null`.
     */
    useEffect(() => {
      const map = mapObj.current;
      const layer = simLayer.current;
      if (!map || !layer) return;
      layer.clearLayers();
      if (!simRoute) return;
      L.marker([simRoute.lat, simRoute.lng], {
        icon: L.divIcon({
          className: "rd-mk",
          html: simTargetMarkerHtml(deliveryPalette().routeSimulated),
          iconSize: [20, 20],
          iconAnchor: [10, 10],
        }),
        interactive: false,
      }).addTo(layer);
      if (!simRoute.geometry || simRoute.geometry.length < 2) {
        map.panTo([simRoute.lat, simRoute.lng], {
          animate: !prefersReducedMotion(),
          duration: 0.3,
        });
        return;
      }
      const pontos = simRoute.geometry.map(
        ([lng, lat]) => [lat, lng] as [number, number],
      );
      /* HALO POR BAIXO, LINHA POR CIMA. O tracejado sozinho compete com os
         nomes de rua do mapa; o halo escuro e largo abre espaco para ele e faz
         o ensaio ler tambem no satelite, onde o fundo e foto. */
      const tomDoEnsaio = deliveryPalette().routeSimulated;
      L.polyline(pontos, {
        renderer: previewRenderer.current ?? undefined,
        color: tomDoEnsaio,
        weight: 11,
        opacity: 0.22,
        lineCap: "round",
        interactive: false,
        className: "rd-sim-route-halo",
      }).addTo(layer);
      L.polyline(pontos, {
        renderer: previewRenderer.current ?? undefined,
        color: tomDoEnsaio,
        weight: 4,
        opacity: 0.95,
        dashArray: "3 6",
        lineCap: "round",
        interactive: false,
        className: "rd-sim-route-line",
      }).addTo(layer);
      map.fitBounds(L.latLngBounds(pontos).pad(0.2), {
        animate: !prefersReducedMotion(),
        duration: 0.35,
        ...fitPadding(map, 16),
      });
    }, [simRoute]);

    useEffect(() => {
      // O selecionado tem de ser RICO (e nele que o balao abre e que a
      // camera mede visibilidade): a troca de selecao reescolhe o conjunto.
      reconcileRichPins("selection");
      for (const [id, marker] of deliveryMarkers.current) {
        marker
          .getElement()
          ?.querySelector(".rd-pin-drop")
          ?.classList.toggle("rd-pin-sel", id === selectedId);
        if (id !== selectedId) marker.closeTooltip();
      }
    }, [selectedId, routePlanningId, data, reconcileRichPins]);

    useEffect(() => {
      const selected = selectedId
        ? deliveryMarkers.current.get(selectedId)
        : null;
      const map = mapObj.current;
      if (map && selected && !routePlanningId) {
        selected.openTooltip();
        const size = map.getSize();
        const point = map.latLngToContainerPoint(selected.getLatLng());
        const padding = fitPadding(map, 32);
        const [left, top] = padding.paddingTopLeft;
        const [right, bottom] = padding.paddingBottomRight;
        const visible =
          point.x >= left &&
          point.x <= size.x - right &&
          point.y >= top &&
          point.y <= size.y - bottom;
        // Com o dedo no mapa a vista e do operador (V2-M12).
        if (!visible && !userDragging.current) {
          // Desloca o centro para o meio da area livre, sem alterar o zoom.
          const center = map.containerPointToLatLng([
            point.x + (right - left) / 2,
            point.y + (bottom - top) / 2,
          ]);
          map.panTo(center, {
            animate: !prefersReducedMotion(),
            duration: 0.3,
          });
        }
      }
    }, [selectedId, routePlanningId, originLat, originLng, frame]);

    // Atualiza movimento a 8 fps no fallback (MAP_LOOP_STEP_MS, a mesma
    // cadencia do Mapbox; a posicao do marcador a 4 Hz). Ao terminar, nenhum
    // rAF continua acordando; voltar a aba, sincronizar relogio ou trocar
    // velocidade recalcula; entre `movestart` e `moveend` nada e renderizado.
    useEffect(() => {
      if (!movingSignature) return;
      const loopVehicles = vehicles.current;
      let frame = 0;
      let reducedTimer = 0;
      let lastFrameAt = 0;
      const motionPreference = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      );
      /*
       * A VIDA DO LACO (M10, 27/09/2026), como no Mapbox: cada despertar
       * (`syncMotion`: aba de volta, camera parada, laco nascendo) abre uma
       * vida nova, e a chegada so e anunciada quando a moto foi vista A
       * CAMINHO nesta mesma vida. A que se deu com a aba oculta ja e passado.
       */
      let life = 0;
      const seenInLife = new WeakMap<Vehicle, number>();
      const renderVehicles = () => {
        const now = Date.now() + clockOffsetMs;
        const reduceMotion = motionPreference.matches;
        // O MODO LEVE, lido por passo: alonga o passo e o intervalo da
        // posicao; nao mexe em dado nenhum. O medidor ve cada passo.
        const lite = liteRef.current;
        const positionStepMs = lite
          ? MAP_POSITION_STEP_LITE_MS
          : MAP_POSITION_STEP_MS;
        qualityMeter.current?.recordStep(
          performance.now(),
          lite ? MAP_LOOP_STEP_LITE_MS : MAP_LOOP_STEP_MS,
        );
        let moving = false;
        for (const vehicle of loopVehicles.values()) {
          // POSICAO REAL no ar: o marcador simulado esta fora da camada e o
          // trilho ja voltou inteiro ao "por percorrer". Nada a animar — e a
          // rota continua desenhada.
          if (vehicle.live) continue;
          const elapsed = ((now - vehicle.dispatchedMs) / 1000) * simSpeed;
          // O RELATO DO MOTOBOY MANDA NO ETA: com carimbo ("Cheguei",
          // "Entreguei", "Voltei") o percurso acabou ali, e a moto para na
          // porta em vez de rastejar ate o fim do tempo prometido.
          const fraction =
            vehicle.haltMs !== null
              ? 1
              : Math.max(
                  0,
                  Math.min(
                    1,
                    vehicle.durationSec > 0 ? elapsed / vehicle.durationSec : 1,
                  ),
                );
          // Carimbo ilegivel (`dispatchedMs` NaN): sem posicao para escrever.
          // O Mapbox ja guardava isto; aqui `setLatLng([NaN, NaN])` lancava
          // dentro do tick e matava o laco inteiro (26/09/2026).
          if (!Number.isFinite(fraction)) continue;
          const seenBefore = seenInLife.get(vehicle) === life;
          seenInLife.set(vehicle, life);
          // EM MOVIMENTO: o mesmo criterio do Mapbox (andando, relogio
          // correndo, rota com comprimento). E o MESMO criterio que mantem o
          // laco vivo: com `simSpeed` 0 o relogio simulado nao anda, e um
          // laco acordado para nao mover nada era rAF a 8 Hz por nada
          // (26/09/2026; o Mapbox ja exigia `simSpeed > 0`).
          const inMotion = fraction < 1 && simSpeed > 0 && vehicle.total > 0;
          moving ||= inMotion;
          setVehicleMoving(vehicle, inMotion && !reduceMotion);
          // PARADO no destino (dado real: chegou e a posicao nao muda mais).
          // Ha quanto tempo: o carimbo do motoboy quando ele existe — parada
          // relatada e dado real, nao simulacao —, senao o mesmo relogio
          // simulado de chegada. Sem movimento, sem classe.
          const arrivalMs =
            vehicle.haltMs ??
            (simSpeed > 0
              ? vehicle.dispatchedMs + (vehicle.durationSec * 1000) / simSpeed
              : Number.NaN);
          setVehicleParked(
            vehicle,
            fraction === 1 && !reduceMotion && Number.isFinite(arrivalMs)
              ? Math.max(0, now - arrivalMs)
              : null,
          );
          if (fraction === vehicle.lastFraction) continue;
          // A posicao (DOM + SVG) anda a <= 4 Hz; a primeira escrita desta
          // vida do laco e a chegada nao esperam.
          if (
            fraction < 1 &&
            vehicle.lastFraction >= 0 &&
            now - vehicle.lastPositionMs < positionStepMs
          )
            continue;
          vehicle.lastPositionMs = now;
          const { pos, idx, brg } = pointAt(
            vehicle.pts,
            vehicle.cum,
            fraction * vehicle.total,
          );
          vehicle.marker.setLatLng(pos);
          // Rumo continuo: a folha suaviza a rotacao (transition 400 ms) e a
          // virada de 359 para 1 grau nao gira ao contrario. O giro vai no
          // desenho, nao herdado (ver `Vehicle.element`).
          const bearing = unwrapBearing(vehicle.lastBearing, brg);
          if (!(Math.abs(bearing - vehicle.lastBearing) < 0.5)) {
            vehicle.lastBearing = bearing;
            if (vehicle.element)
              vehicle.element.style.transform = `rotate(${bearing}deg)`;
          }
          if (idx !== vehicle.lastIdx || fraction >= 1) {
            vehicle.traveled.setLatLngs([
              ...vehicle.pts.slice(0, idx + 1),
              pos,
            ]);
            vehicle.remaining.setLatLngs([pos, ...vehicle.pts.slice(idx + 1)]);
            vehicle.lastIdx = idx;
          }
          // CHEGADA: `fraction` cruza 1 pela primeira vez NESTA vida do laco
          // (lastFraction -1 e o veiculo que ja nasceu chegado — sem burst; e
          // `seenBefore` falso e a chegada que se deu com o laco dormindo).
          // A classe entra uma vez e sai no `animationend`; nada por quadro.
          if (
            seenBefore &&
            fraction === 1 &&
            vehicle.lastFraction >= 0 &&
            vehicle.lastFraction < 1 &&
            !reduceMotion
          ) {
            flashMarkerClass(vehicle.root, "is-arrived-burst", "rd-veh-arrive");
          }
          vehicle.lastFraction = fraction;
        }
        // O laco vivo repinta o SVG a cada passo: vidro sem blur ate parar.
        // Sob movimento reduzido o passo e de 1 s — nao vale tirar o vidro.
        busyFlag.current?.set("routes", moving && !reduceMotion);
        return moving;
      };
      const tick = (timestamp: number) => {
        frame = 0;
        // Aba oculta ou camera em transicao: o laco dorme; `visibilitychange`
        // e `moveend` (resumeMotion) o acordam.
        if (document.hidden || cameraMoving.current) return;
        // A cadencia: 125 ms; no modo leve, 250 ms. Lida por quadro do rAF —
        // o modo troca sem rearmar o laco.
        const loopStepMs = liteRef.current
          ? MAP_LOOP_STEP_LITE_MS
          : MAP_LOOP_STEP_MS;
        if (timestamp - lastFrameAt >= loopStepMs) {
          if (!renderVehicles()) return;
          lastFrameAt = timestamp;
        }
        frame = window.requestAnimationFrame(tick);
      };
      const reducedTick = () => {
        reducedTimer = 0;
        if (!document.hidden && renderVehicles()) {
          reducedTimer = window.setTimeout(reducedTick, 1_000);
        }
      };
      const syncMotion = () => {
        if (frame) window.cancelAnimationFrame(frame);
        if (reducedTimer) window.clearTimeout(reducedTimer);
        frame = 0;
        reducedTimer = 0;
        // O laco (re)acorda: aba voltou, camera parou, laco renasceu. O que
        // se passou desde o ultimo passo foi pausa, nao passo lento — e nao
        // se reproduz: uma vida nova do laco (M10).
        life += 1;
        qualityMeter.current?.markGap();
        if (document.hidden || cameraMoving.current || !renderVehicles())
          return;
        if (motionPreference.matches) {
          reducedTimer = window.setTimeout(reducedTick, 1_000);
        } else {
          frame = window.requestAnimationFrame(tick);
        }
      };
      syncMotion();
      resumeMotion.current = syncMotion;
      motionPreference.addEventListener("change", syncMotion);
      document.addEventListener("visibilitychange", syncMotion);
      diag.count("listeners");
      diag.count("loopsAlive");
      return () => {
        if (resumeMotion.current === syncMotion) resumeMotion.current = null;
        motionPreference.removeEventListener("change", syncMotion);
        document.removeEventListener("visibilitychange", syncMotion);
        diag.count("listeners", -1);
        diag.count("loopsAlive", -1);
        if (frame) window.cancelAnimationFrame(frame);
        if (reducedTimer) window.clearTimeout(reducedTimer);
        busyFlag.current?.set("routes", false);
        // O laco morre: nenhum halo fica aceso num veiculo que ninguem move.
        for (const vehicle of loopVehicles.values())
          setVehicleMoving(vehicle, false);
      };
    }, [
      movingSignature,
      clockOffsetMs,
      simSpeed,
      liveCouriersKey,
      courierColor,
      originLat,
      originLng,
      t,
      diag,
    ]);

    useImperativeHandle(
      ref,
      () => ({
        recenter() {
          const map = mapObj.current;
          if (!map || !data.origin) return;
          const focusRadius = (data.deliveryConfig?.maxKm ?? 10) * 1000 * 1.25;
          const visible = data.deliveries.filter(
            (delivery) =>
              (showDelivered ||
                delivery.status !== "DELIVERED" ||
                !delivery.returnedAt) &&
              (delivery.distanceMeters == null ||
                delivery.distanceMeters <= focusRadius),
          );
          const bounds = L.latLngBounds([
            [data.origin.lat, data.origin.lng],
            ...visible.map(
              (delivery) => [delivery.lat, delivery.lng] as [number, number],
            ),
          ]);
          map.fitBounds(bounds.pad(0.18), {
            animate: !prefersReducedMotion(),
            duration: 0.4,
            ...fitPadding(map, 16),
          });
        },
      }),
      [data, showDelivered],
    );
    return (
      <>
        <div ref={mapRef} className="rd-map rd-leaflet-map" />
        {lightPins.length > 0 ? (
          <MapLightDestinations
            pins={lightPins}
            label={t("delivery.map.lightPinsList")}
            onSelect={onSelectRef}
          />
        ) : null}
      </>
    );
  }),
);
