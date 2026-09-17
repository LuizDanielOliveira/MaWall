import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from "react";
import { useTranslation } from "react-i18next";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { DeliveryOverview, DeliveryRouteOption } from "../../lib/api";
import { PENDING_LONG_WAIT_MINUTES } from "./delivery-triage.js";
import {
  STATUS_META,
  brl,
  capRoutePoints,
  cumulative,
  deliveryPalette,
  deliveryPinHtml,
  escapeHtml,
  originMarkerHtml,
  pointAt,
  routeGeometrySignature,
  vehicleMarkerHtml,
} from "./geo-sim";

export interface LeafletDeliveryMapHandle {
  recenter: () => void;
}
export type LeafletMapData = Pick<
  DeliveryOverview,
  "origin" | "deliveryConfig" | "deliveries" | "couriers"
>;
interface Props {
  data: LeafletMapData;
  courierColor: Map<string, string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  showDelivered: boolean;
  showZones: boolean;
  routeOptions: DeliveryRouteOption[] | undefined;
  routePlanningId: string | null;
  selectedRouteIndex: number;
  clockOffsetMs: number;
  simSpeed: number;
}

function nameInteractiveMarker(marker: L.Marker, label: string) {
  const element = marker.getElement();
  element?.setAttribute("aria-label", label);
  element?.setAttribute("title", label);
}

interface Vehicle {
  signature: string;
  pts: [number, number][];
  cum: number[];
  total: number;
  durationSec: number;
  dispatchedMs: number;
  color: string;
  halo: L.Polyline;
  marker: L.Marker;
  traveled: L.Polyline;
  remaining: L.Polyline;
  lastIdx: number;
  lastFraction: number;
  element: HTMLElement | null;
}

interface ZoneShape {
  signature: string;
  layer: L.Circle;
}

interface OriginShape {
  signature: string;
  marker: L.Marker;
}

function removeVehicleLayers(layer: L.LayerGroup, vehicle: Vehicle) {
  layer.removeLayer(vehicle.halo);
  layer.removeLayer(vehicle.remaining);
  layer.removeLayer(vehicle.traveled);
  layer.removeLayer(vehicle.marker);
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
      showDelivered,
      showZones,
      routeOptions,
      routePlanningId,
      selectedRouteIndex,
      clockOffsetMs,
      simSpeed,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const mapRef = useRef<HTMLDivElement | null>(null);
    const mapObj = useRef<L.Map | null>(null);
    const tileRef = useRef<L.TileLayer | null>(null);
    const zoneLayer = useRef<L.LayerGroup | null>(null);
    const staticLayer = useRef<L.LayerGroup | null>(null);
    const vehicleLayer = useRef<L.LayerGroup | null>(null);
    const previewLayer = useRef<L.LayerGroup | null>(null);
    const previewRenderer = useRef<L.SVG | null>(null);
    const vehicles = useRef<Map<string, Vehicle>>(new Map());
    const deliveryMarkers = useRef<Map<string, L.Marker>>(new Map());
    const deliveryMarkerSignatures = useRef<Map<string, string>>(new Map());
    const zoneShapes = useRef<Map<string, ZoneShape>>(new Map());
    const originShape = useRef<OriginShape | null>(null);
    const lastFitSignature = useRef("");
    const couriersById = useMemo(
      () => new Map(data.couriers.map((courier) => [courier.id, courier])),
      [data.couriers],
    );
    const movingSignature = useMemo(
      () =>
        (data?.deliveries ?? [])
          .filter((delivery) => {
            const returning =
              delivery.status === "DELIVERED" && !delivery.returnedAt;
            const moving = delivery.status === "DISPATCHED" || returning;
            const startedAt = returning
              ? delivery.deliveredAt
              : delivery.dispatchedAt;
            return (
              moving &&
              Boolean(startedAt) &&
              Array.isArray(delivery.routeGeometry) &&
              delivery.routeGeometry.length >= 2
            );
          })
          .map((delivery) =>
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
          )
          .sort()
          .join("|"),
      [data?.deliveries],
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
      const mountedDeliveryMarkers = deliveryMarkers.current;
      const mountedDeliveryMarkerSignatures = deliveryMarkerSignatures.current;
      const map = L.map(mapRef.current, {
        center: [originLat, originLng],
        zoom: 13,
        zoomControl: true,
        // SVG evita o race de redraw do Canvas do Leaflet ao trocar rapidamente
        // rotas/camadas; as geometrias ja sao limitadas a 350 pontos.
        preferCanvas: false,
      });
      zoneLayer.current = L.layerGroup().addTo(map);
      staticLayer.current = L.layerGroup().addTo(map);
      previewLayer.current = L.layerGroup().addTo(map);
      vehicleLayer.current = L.layerGroup().addTo(map);
      previewRenderer.current = L.svg({ padding: 0.5 });
      mapObj.current = map;
      const invalidateTimer = window.setTimeout(
        () => map.invalidateSize(),
        120,
      );
      const resizeObserver =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => map.invalidateSize());
      resizeObserver?.observe(mapRef.current);

      return () => {
        window.clearTimeout(invalidateTimer);
        resizeObserver?.disconnect();
        map.remove();
        mapObj.current = null;
        tileRef.current = null;
        zoneLayer.current = null;
        staticLayer.current = null;
        previewLayer.current = null;
        vehicleLayer.current = null;
        previewRenderer.current = null;
        mountedZoneShapes.clear();
        originShape.current = null;
        mountedVehicles.clear();
        mountedDeliveryMarkers.clear();
        mountedDeliveryMarkerSignatures.clear();
        lastFitSignature.current = "";
      };
    }, [originLat, originLng]);

    // Tile-layer do fallback: CartoDB Voyager, recriado junto com o mapa.
    useEffect(() => {
      const map = mapObj.current;
      if (!map) return;
      if (tileRef.current) {
        map.removeLayer(tileRef.current);
        tileRef.current = null;
      }
      const layer = L.tileLayer(
        "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
        {
          maxZoom: 20,
          subdomains: "abcd",
          detectRetina: true,
          updateWhenIdle: true,
          keepBuffer: 2,
          attribution: "© OpenStreetMap © CARTO",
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
      // Relogio do servidor (mesmo offset das linhas da lista). A idade da
      // pendente so e reavaliada aqui, a cada snapshot — o pino pode acender
      // ate meio minuto depois da linha, nunca antes. Mesmo criterio do motor
      // Mapbox: a legenda "esperando ha muito" vale para os dois mapas.
      const nowMs = Date.now() + clockOffsetMs;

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
            className: "",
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

      const desiredDeliveryIds = new Set<string>();
      const desiredVehicleIds = new Set<string>();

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
          waitingLong ? "wait" : "",
        ].join(":");
        let marker = deliveryMarkers.current.get(d.id);
        if (!marker) {
          marker = L.marker([d.lat, d.lng], {
            icon: L.divIcon({
              className: "",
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
          marker.on("click", () => onSelect(d.id));
          deliveryMarkers.current.set(d.id, marker);
        } else if (
          deliveryMarkerSignatures.current.get(d.id) !== markerSignature
        ) {
          marker.options.title = markerLabel;
          marker.options.alt = markerLabel;
          marker.setLatLng([d.lat, d.lng]);
          marker.setIcon(
            L.divIcon({
              className: "",
              html: deliveryPinHtml(meta.color, label, waitingLong),
              iconSize: [26, 26],
              iconAnchor: [13, 26],
            }),
          );
          marker.setTooltipContent(markerTooltip);
        }
        deliveryMarkerSignatures.current.set(d.id, markerSignature);
        nameInteractiveMarker(marker, markerLabel);

        // Veiculo ao vivo para entregas em rota com geometria real.
        const returning = d.status === "DELIVERED" && !d.returnedAt;
        const movementStartedAt = returning ? d.deliveredAt : d.dispatchedAt;
        if (
          (d.status === "DISPATCHED" || returning) &&
          Array.isArray(d.routeGeometry) &&
          d.routeGeometry.length >= 2 &&
          movementStartedAt
        ) {
          desiredVehicleIds.add(d.id);
          const color = d.courierId
            ? (courierColor.get(d.courierId) ?? STATUS_META.ASSIGNED.color)
            : STATUS_META.DISPATCHED.color;
          const vehName =
            (d.courierId ? couriersById.get(d.courierId)?.vehicle : null) ??
            "MOTO";
          const durationSec = returning
            ? (d.returnRouteDurationSec ?? d.routeDurationSec ?? 600)
            : (d.routeDurationSec ?? (d.etaMinutes ?? 15) * 60);
          const vehicleSignature = [
            d.id,
            returning ? "return" : "delivery",
            movementStartedAt,
            durationSec,
            color,
            vehName,
            d.courierName ?? "",
            d.customerName,
            routeGeometrySignature(d),
          ].join(":");
          const currentVehicle = vehicles.current.get(d.id);
          if (currentVehicle?.signature === vehicleSignature) continue;
          if (currentVehicle) removeVehicleLayers(vlayer, currentVehicle);

          const routePoints = d.routeGeometry.map(
            ([lng, lat]) => [lat, lng] as [number, number],
          );
          const pts = capRoutePoints(
            returning ? routePoints.reverse() : routePoints,
          );
          const { cum, total } = cumulative(pts);
          const halo = L.polyline(pts, {
            color,
            weight: 13,
            opacity: 0.11,
            lineCap: "round",
            interactive: false,
            className: "rd-live-route-halo",
          }).addTo(vlayer);
          const remaining = L.polyline(pts, {
            color,
            weight: 4,
            opacity: 0.46,
            dashArray: "7 11",
            lineCap: "round",
            className: "rd-live-route-remaining",
          }).addTo(vlayer);
          const traveled = L.polyline([pts[0]], {
            color,
            weight: 6,
            opacity: 0.98,
            lineCap: "round",
            lineJoin: "round",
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
              className: "rd-vehicle-marker",
              html: vehicleMarkerHtml(
                vehName,
                color,
                courierDisplayName,
                returning,
                returning
                  ? t("delivery.map.tagReturn")
                  : t("delivery.map.tagDelivery"),
              ),
              iconSize: [72, 72],
              iconAnchor: [36, 36],
            }),
            zIndexOffset: 900,
            title: vehicleLabel,
            alt: vehicleLabel,
          }).addTo(vlayer);
          nameInteractiveMarker(marker, vehicleLabel);
          marker.on("click", () => onSelect(d.id));
          vehicles.current.set(d.id, {
            signature: vehicleSignature,
            pts,
            cum,
            total,
            durationSec,
            dispatchedMs: Date.parse(movementStartedAt),
            color,
            halo,
            marker,
            traveled,
            remaining,
            lastIdx: -1,
            lastFraction: -1,
            element:
              marker.getElement()?.querySelector<HTMLElement>(".rd-veh") ??
              null,
          });
        }
      }

      for (const [id, marker] of deliveryMarkers.current) {
        if (desiredDeliveryIds.has(id)) continue;
        stat.removeLayer(marker);
        deliveryMarkers.current.delete(id);
        deliveryMarkerSignatures.current.delete(id);
      }
      for (const [id, vehicle] of vehicles.current) {
        if (desiredVehicleIds.has(id)) continue;
        removeVehicleLayers(vlayer, vehicle);
        vehicles.current.delete(id);
      }

      // Background updates leave the camera with the operator. Only the
      // initial fit and explicit selection/planning/recenter may move it.
      if (!lastFitSignature.current) {
        lastFitSignature.current = "fitted";
        if (bounds.length > 1)
          map.fitBounds(L.latLngBounds(bounds).pad(0.18), { animate: false });
        else
          map.setView([data.origin.lat, data.origin.lng], 14, {
            animate: false,
          });
      }
    }, [
      data,
      courierColor,
      couriersById,
      showDelivered,
      showZones,
      clockOffsetMs,
      t,
      onSelect,
    ]);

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
          weight: selected ? 6 : 4,
          opacity: selected ? 0.98 : 0.42,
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
        map.fitBounds(bounds.pad(0.2), { animate: true, duration: 0.45 });
      }
    }, [
      routeOptions,
      routePlanningId,
      selectedRouteIndex,
      originLat,
      originLng,
    ]);

    useEffect(() => {
      for (const [id, marker] of deliveryMarkers.current) {
        marker
          .getElement()
          ?.querySelector(".rd-pin-drop")
          ?.classList.toggle("rd-pin-sel", id === selectedId);
        if (id !== selectedId) marker.closeTooltip();
      }
    }, [selectedId, routePlanningId, data]);

    useEffect(() => {
      const selected = selectedId
        ? deliveryMarkers.current.get(selectedId)
        : null;
      if (selected && !routePlanningId) {
        selected.openTooltip();
        mapObj.current?.panTo(selected.getLatLng(), {
          animate: true,
          duration: 0.3,
        });
      }
    }, [selectedId, routePlanningId, originLat, originLng]);

    // Atualiza movimento a 10 fps no fallback. Ao terminar, nenhum rAF continua
    // acordando; voltar a aba/sincronizar relogio ou trocar velocidade recalcula.
    useEffect(() => {
      if (!movingSignature) return;
      let frame = 0;
      let reducedTimer = 0;
      let lastFrameAt = 0;
      const motionPreference = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      );
      const renderVehicles = () => {
        const now = Date.now() + clockOffsetMs;
        let moving = false;
        for (const vehicle of vehicles.current.values()) {
          const elapsed = ((now - vehicle.dispatchedMs) / 1000) * simSpeed;
          const fraction = Math.max(
            0,
            Math.min(
              1,
              vehicle.durationSec > 0 ? elapsed / vehicle.durationSec : 1,
            ),
          );
          moving ||= fraction < 1;
          if (fraction === vehicle.lastFraction) continue;
          const { pos, idx, brg } = pointAt(
            vehicle.pts,
            vehicle.cum,
            fraction * vehicle.total,
          );
          vehicle.marker.setLatLng(pos);
          vehicle.element?.style.setProperty("--bearing", `${brg}deg`);
          if (idx !== vehicle.lastIdx || fraction >= 1) {
            vehicle.traveled.setLatLngs([
              ...vehicle.pts.slice(0, idx + 1),
              pos,
            ]);
            vehicle.remaining.setLatLngs([pos, ...vehicle.pts.slice(idx + 1)]);
            vehicle.lastIdx = idx;
          }
          vehicle.lastFraction = fraction;
        }
        return moving;
      };
      const tick = (timestamp: number) => {
        frame = 0;
        if (document.hidden) return;
        if (timestamp - lastFrameAt >= 100) {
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
        if (document.hidden || !renderVehicles()) return;
        if (motionPreference.matches) {
          reducedTimer = window.setTimeout(reducedTick, 1_000);
        } else {
          frame = window.requestAnimationFrame(tick);
        }
      };
      syncMotion();
      motionPreference.addEventListener("change", syncMotion);
      document.addEventListener("visibilitychange", syncMotion);
      return () => {
        motionPreference.removeEventListener("change", syncMotion);
        document.removeEventListener("visibilitychange", syncMotion);
        if (frame) window.cancelAnimationFrame(frame);
        if (reducedTimer) window.clearTimeout(reducedTimer);
      };
    }, [
      movingSignature,
      clockOffsetMs,
      simSpeed,
      data.couriers,
      courierColor,
      originLat,
      originLng,
      t,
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
          map.fitBounds(bounds.pad(0.18), { animate: true, duration: 0.4 });
        },
      }),
      [data, showDelivered],
    );
    return <div ref={mapRef} className="rd-map" />;
  }),
);
