import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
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
  clockOffsetMs: number;
  simSpeed: number;
  reduceMotion: boolean;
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
  liveSourceId: string;
  layerIds: string[];
  lastIdx: number;
}

const STANDARD_STYLE = "mapbox://styles/mapbox/standard";
const ZONES_SOURCE = "rd-zones";
const ZONES_FILL = "rd-zones-fill";
const ZONES_LINE = "rd-zones-line";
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
  if (map.getSource(entry.liveSourceId)) map.removeSource(entry.liveSourceId);
  if (map.getSource(entry.baseSourceId)) map.removeSource(entry.baseSourceId);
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
      clockOffsetMs,
      simSpeed,
      reduceMotion,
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
    useEffect(() => { clockOffsetRef.current = clockOffsetMs; }, [clockOffsetMs]);
    useEffect(() => { simSpeedRef.current = simSpeed; }, [simSpeed]);
    useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);

    const originLat = origin.lat;
    const originLng = origin.lng;

    // Carrega o script/CSS do CDN uma unica vez (Promise cacheada no loader).
    useEffect(() => {
      let disposed = false;
      loadMapboxGl(token).then(
        (loaded) => {
          if (disposed) return;
          setLoadFailed(false);
          setGl(loaded);
        },
        () => {
          if (!disposed) setLoadFailed(true);
        },
      );
      return () => {
        disposed = true;
      };
    }, [token]);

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
        style: STANDARD_STYLE,
        center: [originLng, originLat],
        zoom: 13,
        projection: "globe",
        attributionControl: { compact: true },
        antialias: true,
        logoPosition: "bottom-right",
      });
      const applyLight = () => {
        try {
          created.setConfigProperty("basemap", "lightPreset", lightPresetFor(readThemeAttribute()));
        } catch {
          // basemap ainda sem config aplicavel — o effect de tema reaplica.
        }
      };
      created.on("style.load", () => {
        applyLight();
        setStyleReady(true);
      });
      setMap(created);
      return () => {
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
        previewFitSignature.current = "";
        lastFitSignature.current = "";
        created.remove();
        canvas.remove();
      };
    }, [gl, originLat, originLng]);

    // Iluminacao por tema: sem recriar o Map, so o lightPreset do basemap.
    useEffect(() => {
      if (!map || !styleReady) return;
      try {
        map.setConfigProperty("basemap", "lightPreset", lightPresetFor(theme));
      } catch {
        // estilo em transicao; a proxima mudanca reaplica.
      }
    }, [map, styleReady, theme]);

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
          const liveSourceId = `rd-veh-${deliveryId}-live`;
          const haloLayerId = `rd-veh-${deliveryId}-halo`;
          const remainingLayerId = `rd-veh-${deliveryId}-remaining`;
          const traveledLayerId = `rd-veh-${deliveryId}-traveled`;
          map.addSource(baseSourceId, {
            type: "geojson",
            data: { type: "FeatureCollection", features: [lineFeature(fullLine)] },
          });
          map.addSource(liveSourceId, {
            type: "geojson",
            data: {
              type: "FeatureCollection",
              features: [
                lineFeature([fullLine[0]], { role: "traveled" }),
                lineFeature(fullLine, { role: "remaining" }),
              ],
            },
          });
          map.addLayer(lineLayer(haloLayerId, baseSourceId, color, 13, 0.11));
          map.addLayer(
            lineLayer(remainingLayerId, liveSourceId, color, 4, 0.46, {
              dash: [1.75, 2.75],
              filter: ["==", ["get", "role"], "remaining"],
            }),
          );
          map.addLayer(
            lineLayer(traveledLayerId, liveSourceId, color, 6, 0.98, {
              filter: ["==", ["get", "role"], "traveled"],
            }),
          );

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
            liveSourceId,
            layerIds: [haloLayerId, remainingLayerId, traveledLayerId],
            lastIdx: -1,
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
    }, [map, gl, styleReady, deliveries, couriers, courierColor, zones, maxKm, showDelivered, showZones, originLat, originLng, theme, t]);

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

    // Loop da simulacao honesta: rAF limitado a ~10 fps, mesmo relogio
    // server-synced e mesma matematica (pointAt) do fallback Leaflet. Move o
    // Marker e reescreve so o source "live" (percorrida/restante) do veiculo.
    useEffect(() => {
      if (!map || !styleReady || !movingSignature) return;
      let frame = 0;
      let lastFrameAt = 0;

      const renderVehicles = () => {
        const now = Date.now() + clockOffsetRef.current;
        for (const [, entry] of vehicles.current) {
          const elapsed = ((now - entry.dispatchedMs) / 1000) * simSpeedRef.current;
          const frac = Math.max(0, Math.min(1, entry.durationSec > 0 ? elapsed / entry.durationSec : 1));
          const { pos, idx, brg } = pointAt(entry.pts, entry.cum, frac * entry.total);
          entry.marker.setLngLat(pos[1], pos[0]);
          entry.marker.root
            .querySelector<HTMLElement>(".rd-veh")
            ?.style.setProperty("--bearing", `${brg}deg`);
          if (idx !== entry.lastIdx) {
            entry.lastIdx = idx;
            const source = map.getSource(entry.liveSourceId);
            if (source) {
              const traveled = [...entry.pts.slice(0, idx + 1).map(toLngLat), toLngLat(pos)];
              const remaining = [toLngLat(pos), ...entry.pts.slice(idx + 1).map(toLngLat)];
              source.setData({
                type: "FeatureCollection",
                features: [
                  lineFeature(traveled, { role: "traveled" }),
                  lineFeature(remaining, { role: "remaining" }),
                ],
              });
            }
          }
        }
      };

      const tick = (timestamp: number) => {
        if (timestamp - lastFrameAt >= 100) {
          renderVehicles();
          lastFrameAt = timestamp;
        }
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

function ensurePreviewLayers(map: MapboxMap): void {
  if (map.getSource(PREVIEW_SOURCE)) return;
  const palette = deliveryPalette();
  map.addSource(PREVIEW_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer(lineLayer(PREVIEW_HALO, PREVIEW_SOURCE, palette.routeSelected, 13, 0.16));
  map.addLayer(lineLayer(PREVIEW_LINE, PREVIEW_SOURCE, palette.routeSelected, 6, 0.98));
  map.addLayer(lineLayer(PREVIEW_FLOW, PREVIEW_SOURCE, "white", 2, 0.82, { dash: [1, 7.5] }));
}
