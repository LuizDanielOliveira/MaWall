import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin, MapPinOff } from "lucide-react";
import {
  loadMapboxGl,
  type FeatureCollection,
  type MapboxMap,
  type MapboxMarker,
  type PolygonFeature,
} from "../../lib/mapbox-gl-loader";
import { deliveryPalette } from "./geo-sim";
import { ADDRESS_NUMBER_SOURCE, applyAddressNumberLabels } from "./map-address-labels";
import { stepAddressPoint, type AddressDirection } from "./address-keyboard";
import "./address-keyboard.css";

/**
 * MINIMAPA DO ENDERECO — o mapa ao lado de quem esta digitando.
 *
 * POR QUE UM MAPA E NAO SO UM TEXTO. "Rua das Flores 100, Sao Paulo" e uma
 * frase verdadeira para cinco ruas diferentes nesta cidade. Nenhuma lista de
 * texto distingue as cinco; um pino a 800 m da loja e um pino a 16 km
 * distinguem na hora, sem ler nada. O mapa nao e enfeite: e o unico jeito de o
 * operador CONFERIR o que a maquina entendeu enquanto o cliente ainda esta na
 * linha.
 *
 * O PINO ARRASTAVEL e a saida para o caso que nenhum geocoder resolve — o
 * condominio cujo portao fica na travessa, o sitio sem numero, a rua nova que a
 * base ainda nao tem. Arrastar o pino e uma afirmacao humana e vale mais que
 * qualquer palpite do provedor, entao ela vence: `onPinMove` devolve a
 * coordenada e o pedido nasce com ela.
 *
 * SEM TOKEN o componente nao some — desenha os aneis de zona e o pino num
 * plano cartesiano local. Um croqui e pior que um mapa e infinitamente melhor
 * que uma caixa cinza escrito "mapa indisponivel" na hora do pedido.
 */

type Point = { lat: number; lng: number };
type MapSourceEvent = {
  sourceId?: string;
  sourceDataType?: string;
  isSourceLoaded?: boolean;
  coord?: { canonical?: { z: number; x: number; y: number }; wrap?: number; overscaledZ?: number };
  tile?: { tileID?: MapSourceEvent["coord"]; state?: string };
};

function tileIdentity(event: MapSourceEvent): string {
  const coordinate = event.coord ?? event.tile?.tileID;
  const tile = coordinate?.canonical;
  return tile && [tile.z, tile.x, tile.y].every(Number.isFinite)
    ? [tile.z, tile.x, tile.y, coordinate?.wrap ?? 0, coordinate?.overscaledZ ?? tile.z].join("/")
    : "source";
}

const MAP_STYLE = "mapbox://styles/mapbox/standard";

export function AddressMiniMap({
  token,
  origin,
  point,
  zones,
  maxKm,
  outOfRange,
  onPinMove,
  onReadyChange,
}: {
  /** Token PUBLICO do Mapbox (`GET /delivery/location`). Ausente → croqui. */
  token: string | null;
  origin: Point | null;
  point: Point | null;
  zones: Array<{ maxKm: number; feeCents: number }>;
  maxKm: number;
  outOfRange: boolean;
  onPinMove: (next: Point) => void;
  onReadyChange?: (ready: boolean) => void;
}) {
  const { t } = useTranslation();
  const [glFailed, setGlFailed] = useState(false);
  useEffect(() => {
    if (!token || glFailed) onReadyChange?.(false);
  }, [token, glFailed, onReadyChange]);

  if (token && !glFailed) {
    return (
      <GlMiniMap
        token={token}
        origin={origin}
        point={point}
        zones={zones}
        maxKm={maxKm}
        outOfRange={outOfRange}
        onPinMove={onPinMove}
        onReadyChange={onReadyChange}
        onFail={() => setGlFailed(true)}
      />
    );
  }

  return (
    <SketchMiniMap
      origin={origin}
      point={point}
      zones={zones}
      maxKm={maxKm}
      outOfRange={outOfRange}
      note={
        origin
          ? t("delivery.address.map.sketchNote")
          : t("delivery.address.map.unavailableNote")
      }
    />
  );
}

/* -------------------------------------------------------------- Mapbox GL */

function GlMiniMap({
  token,
  origin,
  point,
  zones,
  maxKm,
  outOfRange,
  onPinMove,
  onFail,
  onReadyChange,
}: {
  token: string;
  origin: Point | null;
  point: Point | null;
  zones: Array<{ maxKm: number; feeCents: number }>;
  maxKm: number;
  outOfRange: boolean;
  onPinMove: (next: Point) => void;
  onFail: () => void;
  onReadyChange?: (ready: boolean) => void;
}) {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapboxMap | null>(null);
  const markerRef = useRef<MapboxMarker | null>(null);
  const originMarkerRef = useRef<MapboxMarker | null>(null);
  const readyRef = useRef(false);
  const usableRef = useRef(false);
  const [mapEpoch, setMapEpoch] = useState(0);
  const [usable, setUsable] = useState(false);
  const [step, setStep] = useState(10);
  const [draft, setDraft] = useState<{ basis: Point; point: Point } | null>(null);
  const adjustmentId = useId();
  const directionLabels = {
    north: t("delivery.address.map.keyboardNorth"),
    west: t("delivery.address.map.keyboardWest"),
    east: t("delivery.address.map.keyboardEast"),
    south: t("delivery.address.map.keyboardSouth"),
  };
  const adjustButton = useRef<HTMLButtonElement | null>(null);
  const firstDirection = useRef<HTMLButtonElement | null>(null);
  const adjustmentPanel = useRef<HTMLDivElement | null>(null);
  const editing = draft !== null && point !== null && draft.basis.lat === point.lat && draft.basis.lng === point.lng;
  const shownPoint = editing ? draft.point : point;
  const pointRef = useRef<Point | null>(null);
  pointRef.current = point;
  const zoneData = useRef({ origin, zones, maxKm });
  zoneData.current = { origin, zones, maxKm };
  useEffect(() => {
    if (editing) firstDirection.current?.focus();
    else if (adjustmentPanel.current?.contains(document.activeElement)) adjustButton.current?.focus();
  }, [editing]);
  function adjust(direction: AddressDirection) {
    if (!usableRef.current || !editing) return;
    setDraft((current) => current ? { ...current, point: stepAddressPoint(current.point, direction, step) } : null);
  }
  function finishAdjustment(apply: boolean) {
    if (apply && (!usableRef.current || !editing)) return;
    if (apply && draft) moveRef.current(draft.point);
    setDraft(null);
    adjustButton.current?.focus();
  }
  // O callback muda a cada render do pai; o listener do mapa e registrado uma
  // vez. A ref e o que impede o listener de chamar uma versao velha da funcao.
  const moveRef = useRef(onPinMove);
  moveRef.current = onPinMove;
  const readinessCallback = useRef(onReadyChange);
  readinessCallback.current = onReadyChange;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    // Mesmo motivo do MapboxDeliveryMap: o GL JS mede o container so na criacao.
    // Aqui o mapa nasce dentro de um modal que ainda esta abrindo, entao a casca
    // muda de tamanho DEPOIS — sem isto o canvas congela no tamanho da animacao.
    let resizeObserver: ResizeObserver | null = null;
    let recenterObserver: ResizeObserver | null = null;
    let themeObserver: MutationObserver | null = null;

    void loadMapboxGl(token)
      .then((gl) => {
        if (disposed || !hostRef.current) return;
        const center: [number, number] = point
          ? [point.lng, point.lat]
          : origin
            ? [origin.lng, origin.lat]
            : [-46.6333, -23.5505];

        const map = new gl.Map({
          container: hostRef.current,
          style: MAP_STYLE,
          center,
          zoom: point ? 17.5 : 13,
          attributionControl: { compact: true },
          // O minimapa vive dentro de um modal que rola. Sem isto, a rolagem do
          // formulario vira zoom do mapa e o operador perde o lugar na pagina.
          cooperativeGestures: true,
          logoPosition: "bottom-left",
        });
        mapRef.current = map;
        const failedSources = new Map<string, Set<string>>();
        let unscopedFailure = false;
        function publishReadiness(ready: boolean) {
          if (usableRef.current === ready) return;
          usableRef.current = ready;
          setUsable(ready);
          readinessCallback.current?.(ready);
        }
        function verifyReadiness() {
          if (disposed || !readyRef.current || unscopedFailure || failedSources.size > 0) return;
          // idle alone is insufficient: after a failure require successful
          // content for that exact source/tile, then a fully loaded frame.
          if (map.isStyleLoaded() && map.loaded()) publishReadiness(true);
        }
        // Mapa que nasce (ou volta) escondido mede 0x0: ao aparecer, mede de
        // novo E reenquadra o pino, senao a camera fica no centro padrao
        // (Sao Paulo, longe) mesmo com o ponto ja achado.
        resizeObserver = new ResizeObserver(() => map.resize());
        resizeObserver.observe(host);
        let lastWidth = host.clientWidth;
        recenterObserver = new ResizeObserver(() => {
          const width = host.clientWidth;
          const appeared = lastWidth === 0 && width > 0;
          lastWidth = width;
          const target = pointRef.current;
          if (appeared && target) {
            map.easeTo({ center: [target.lng, target.lat], zoom: 17.5, duration: 0 });
          }
        });
        recenterObserver.observe(host);

        const syncTheme = () => {
          if (disposed || !readyRef.current) return;
          const dark = document.documentElement.dataset.theme === "dark";
          map.setConfigProperty("basemap", "lightPreset", dark ? "night" : "day");
          map.setConfigProperty("basemap", "showPointOfInterestLabels", false);
          map.setConfigProperty("basemap", "showTransitLabels", false);
          map.setConfigProperty("basemap", "show3dObjects", false);
          // Optional number coverage must never prevent the basemap, zones or
          // draggable entrance from mounting if an extra layer is unavailable.
          try { applyAddressNumberLabels(map, dark); } catch { /* keep the usable basemap */ }
           const currentZones = zoneData.current;
           syncZones(map, currentZones.origin, currentZones.zones, currentZones.maxKm);
        };
        themeObserver = new MutationObserver(syncTheme);
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

        map.on("style.load", () => {
          if (disposed) return;
          readyRef.current = true;
          syncTheme();
          map.addSource("zones", { type: "geojson", data: emptyCollection() });
          map.addLayer({
            id: "zones-fill",
            type: "fill",
            source: "zones",
            paint: {
              "fill-color": ["get", "color"],
              "fill-opacity": 0.1,
            },
          });
          map.addLayer({
            id: "zones-line",
            type: "line",
            source: "zones",
            paint: {
              "line-color": ["get", "color"],
              "line-width": 1.2,
              "line-opacity": 0.55,
            },
          });
          syncZones(map, origin, zones, maxKm);
          // The map is loaded asynchronously; initial point/origin effects must
          // run again, even if their props did not change during script load.
          setMapEpoch((epoch) => epoch + 1);
          verifyReadiness();
        });
        map.on("error", (raw) => {
          if (disposed) return;
          const event = (raw ?? {}) as MapSourceEvent;
          if (event.sourceId === ADDRESS_NUMBER_SOURCE) return;
          if (event.sourceId) {
            const failures = failedSources.get(event.sourceId) ?? new Set<string>();
            failures.add(tileIdentity(event));
            failedSources.set(event.sourceId, failures);
          } else unscopedFailure = true;
          publishReadiness(false);
        });
        map.on("sourcedata", (raw) => {
          if (disposed) return;
          const event = (raw ?? {}) as MapSourceEvent;
          if (!event.sourceId || event.sourceId === ADDRESS_NUMBER_SOURCE || event.sourceDataType !== "content" || (event.tile?.state && event.tile.state !== "loaded")) return;
          const failures = failedSources.get(event.sourceId);
          if (!failures) return;
          failures.delete(tileIdentity(event));
          // A source metadata request can fail before any tile has an ID.
          // Successful content proves that source recovered, not another one.
          failures.delete("source");
          if (failures.size === 0) failedSources.delete(event.sourceId);
          verifyReadiness();
        });
        map.on("load", verifyReadiness);
        map.on("idle", verifyReadiness);

        // Clicar no mapa move o pino. E o gesto que um operador tenta primeiro,
        // antes de descobrir que o marcador arrasta.
        map.on("click", (event) => {
          const lngLat = (event as { lngLat?: { lng: number; lat: number } })
            ?.lngLat;
          if (lngLat && usableRef.current) {
            setDraft(null);
            moveRef.current({ lat: lngLat.lat, lng: lngLat.lng });
          }
        });
      })
      .catch(() => {
        if (!disposed) onFail();
      });

    return () => {
      disposed = true;
      usableRef.current = false;
      readinessCallback.current?.(false);
      resizeObserver?.disconnect();
      recenterObserver?.disconnect();
      themeObserver?.disconnect();
      readyRef.current = false;
      markerRef.current?.remove();
      originMarkerRef.current?.remove();
      markerRef.current = null;
      originMarkerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // Montagem unica: o token nao muda em vida do modal e as demais props sao
    // reconciliadas pelos efeitos abaixo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Origem (a loja).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!origin) {
      originMarkerRef.current?.remove();
      originMarkerRef.current = null;
      return;
    }
    let cancelled = false;
    void loadMapboxGl(token).then((gl) => {
      if (cancelled || mapRef.current !== map) return;
      if (!originMarkerRef.current) {
        const element = document.createElement("div");
        element.className = "amm-origin";
        element.setAttribute("aria-hidden", "true");
        originMarkerRef.current = new gl.Marker({ element }).setLngLat([origin.lng, origin.lat]).addTo(map);
      }
      originMarkerRef.current.setLngLat([origin.lng, origin.lat]);
    });
    return () => { cancelled = true; };
  }, [origin, token, mapEpoch]);

  // Pino do cliente: criado sob demanda, arrastavel, e some quando nao ha ponto.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!shownPoint) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }

    let cancelled = false;
    void loadMapboxGl(token).then((gl) => {
      if (cancelled || mapRef.current !== map) return;
      const firstPlacement = !markerRef.current;
      if (!markerRef.current) {
        const element = document.createElement("div");
        element.className = "amm-pin";
        element.setAttribute("aria-hidden", "true");
        const marker = new gl.Marker({
          element,
          anchor: "bottom",
          draggable: true,
        } as never) as MapboxMarker & {
          on?: (type: string, listener: () => void) => void;
          getLngLat?: () => { lng: number; lat: number };
        };
        marker.on?.("dragend", () => {
          const next = marker.getLngLat?.();
          if (next && usableRef.current) {
            setDraft(null);
            moveRef.current({ lat: next.lat, lng: next.lng });
          }
        });
        marker.setLngLat([shownPoint.lng, shownPoint.lat]).addTo(map);
        markerRef.current = marker;
      }
      markerRef.current.setLngLat([shownPoint.lng, shownPoint.lat]);
      markerRef.current
        .getElement()
        .classList.toggle("is-out", Boolean(outOfRange));
      mapRef.current.resize();
      if (firstPlacement) {
        // Primeira vez: pula direto para o ponto. Animar a partir do centro
        // padrao mostrava um zoom-out do pais inteiro antes de chegar.
        mapRef.current.easeTo({
          center: [shownPoint.lng, shownPoint.lat],
          zoom: Math.max(17.5, mapRef.current.getZoom()),
          duration: 0,
        });
      } else {
        mapRef.current.easeTo({
          center: [shownPoint.lng, shownPoint.lat], zoom: Math.max(17.5, mapRef.current.getZoom()),
          duration: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 420,
        });
      }
    });
    return () => { cancelled = true; };
  }, [shownPoint, outOfRange, token, mapEpoch]);

  // Aneis de zona: mudam quando a loja muda a configuracao de entrega.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    syncZones(map, origin, zones, maxKm);
  }, [origin, zones, maxKm, mapEpoch]);

  return (
    <div className="amm-shell">
      <div ref={hostRef} className="amm-canvas" />
      <p className="amm-hint">
        <MapPin size={12} /> {t("delivery.address.map.dragHint")}
      </p>
      <button
        ref={adjustButton}
        type="button"
        className="amm-adjust-button"
        aria-expanded={editing}
        aria-controls={adjustmentId}
        aria-disabled={!usable || !point}
        onClick={() => {
          if (usableRef.current && point) setDraft({ basis: { ...point }, point: { ...point } });
        }}
      >{t("delivery.address.map.keyboardAdjust")}</button>
      <div ref={adjustmentPanel} id={adjustmentId} hidden={!editing} className="amm-adjust" role="group"
        aria-label={t("delivery.address.map.keyboardAdjust")}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finishAdjustment(false); return; }
          if (event.target instanceof HTMLSelectElement || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
          const directions: Record<string, AddressDirection> = { ArrowUp: "north", ArrowRight: "east", ArrowDown: "south", ArrowLeft: "west" };
          const direction = directions[event.key];
          if (direction && editing && usableRef.current) { event.preventDefault(); event.stopPropagation(); adjust(direction); }
        }}>
        <p>{t("delivery.address.map.keyboardHint", { meters: step })}</p>
        <label>{t("delivery.address.map.keyboardStep")}
          <select value={step} onChange={(event) => setStep(Number(event.target.value))} disabled={!usable}>
            {[1, 10, 50].map((meters) => <option key={meters} value={meters}>{t("delivery.address.map.keyboardMeters", { meters })}</option>)}
          </select>
        </label>
        <div className="amm-adjust-directions">
          {(["north", "west", "east", "south"] as const).map((direction, index) => <button
            key={direction} ref={index === 0 ? firstDirection : undefined} type="button" disabled={!usable}
            onClick={() => adjust(direction)}>{directionLabels[direction]}</button>)}
        </div>
        <output aria-live="polite">{shownPoint && t("delivery.address.map.keyboardPosition", { lat: shownPoint.lat.toFixed(6), lng: shownPoint.lng.toFixed(6) })}</output>
        {!usable && <p role="status">{t("delivery.address.map.unavailableNote")}</p>}
        <div className="amm-adjust-actions">
          <button type="button" disabled={!usable || !editing} onClick={() => finishAdjustment(true)}>{t("delivery.address.map.keyboardApply")}</button>
          <button type="button" onClick={() => finishAdjustment(false)}>{t("common.cancel")}</button>
        </div>
      </div>
    </div>
  );
}

function emptyCollection(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

/** Aneis de faixa como poligonos — o GL nao desenha circulo em metros reais. */
function syncZones(
  map: MapboxMap,
  origin: Point | null,
  zones: Array<{ maxKm: number }>,
  maxKm: number,
) {
  const source = map.getSource("zones");
  if (!source) return;
  if (!origin) {
    source.setData(emptyCollection());
    return;
  }
  const rings = [...zones.map((zone) => zone.maxKm), maxKm]
    .filter((km) => Number.isFinite(km) && km > 0)
    .sort((a, b) => a - b);
  const unique = rings.filter((km, index) => rings.indexOf(km) === index);

  source.setData({
    type: "FeatureCollection",
    features: unique.map((km, index) => circlePolygon(origin, km, index, maxKm)),
  });
}

function circlePolygon(
  center: Point,
  radiusKm: number,
  index: number,
  maxKm: number,
): PolygonFeature {
  const palette = deliveryPalette();
  const steps = 64;
  const coordinates: Array<[number, number]> = [];
  // 1 grau de latitude ~ 111,32 km; longitude encolhe com o cosseno da latitude.
  const dLat = radiusKm / 111.32;
  const dLng = radiusKm / (111.32 * Math.cos((center.lat * Math.PI) / 180) || 1);
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    coordinates.push([
      center.lng + Math.cos(angle) * dLng,
      center.lat + Math.sin(angle) * dLat,
    ]);
  }
  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [coordinates] },
    properties: {
      // O anel do raio maximo e o limite comercial: cor de aviso, nao de faixa.
      //
      // Vem da paleta, nao de hex fixo. O Mapbox pinta por valor concreto (nao
      // le CSS var), entao `deliveryPalette()` resolve o token e guarda o
      // resultado por tema — com hex cravado aqui, o minimapa ficava com a cor
      // do tema claro tambem no escuro. Os tokens escolhidos sao exatamente os
      // que ja tinham estes valores como fallback: --ros-attention e --ros-info.
      color: radiusKm >= maxKm ? palette.zones[2] : palette.routeSelected,
      index,
    },
  };
}

/* ------------------------------------------------------------------ croqui */

/**
 * Plano local sem provedor: a loja no centro, os aneis em escala, o pino onde a
 * coordenada cai. Escala em metros de verdade (nao e um desenho decorativo), e
 * Sem ruas nem portas, o croqui apenas orienta: nunca confirma uma entrada.
 */
function SketchMiniMap({
  origin,
  point,
  zones,
  maxKm,
  outOfRange,
  note,
}: {
  origin: Point | null;
  point: Point | null;
  zones: Array<{ maxKm: number; feeCents: number }>;
  maxKm: number;
  outOfRange: boolean;
  note: string;
}) {
  const size = 240;
  const half = size / 2;
  // A escala acomoda o pino mesmo fora do raio: um ponto invisivel nao ajuda
  // ninguem a perceber que a entrega esta longe demais.
  const pointKm =
    origin && point ? haversineKm(origin, point) : 0;
  const spanKm = Math.max(maxKm, pointKm * 1.15, 1);
  const pxPerKm = (half - 16) / spanKm;

  const projected = origin && point ? project(origin, point, pxPerKm) : null;

  // Sem a loja nao ha centro, escala nem pino: o croqui seria um quadrado
  // vazio no meio de uma moldura larga. A nota sozinha diz o que falta.
  if (!origin) {
    return (
      <div className="amm-shell">
        <p className="amm-hint">
          <MapPinOff size={12} aria-hidden="true" /> {note}
        </p>
      </div>
    );
  }

  return (
    <div className="amm-shell">
      <svg
        className="amm-sketch"
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={note}
      >
        <rect width={size} height={size} className="amm-sketch-bg" />
        {[...zones.map((zone) => zone.maxKm), maxKm]
          .filter((km, index, all) => km > 0 && all.indexOf(km) === index)
          .sort((a, b) => b - a)
          .map((km) => (
            <circle
              key={km}
              cx={half}
              cy={half}
              r={km * pxPerKm}
              className={km >= maxKm ? "amm-ring is-limit" : "amm-ring"}
            />
          ))}
        {origin && <circle cx={half} cy={half} r={5} className="amm-sketch-origin" />}
        {projected && (
          <g
            className={outOfRange ? "amm-sketch-pin is-out" : "amm-sketch-pin"}
            transform={`translate(${half + projected.x} ${half + projected.y})`}
          >
            <circle r={7} />
            <circle r={2.5} className="amm-sketch-pin-core" />
          </g>
        )}
      </svg>
      <p className="amm-hint">
        <MapPinOff size={12} /> {note}
      </p>
    </div>
  );
}

function project(origin: Point, point: Point, pxPerKm: number) {
  const northKm = (point.lat - origin.lat) * 111.32;
  const eastKm =
    (point.lng - origin.lng) *
    111.32 *
    Math.cos((origin.lat * Math.PI) / 180);
  return { x: eastKm * pxPerKm, y: -northKm * pxPerKm };
}

function haversineKm(a: Point, b: Point) {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
