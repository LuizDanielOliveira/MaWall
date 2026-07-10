import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { BarChart3, Bike, Navigation, PackageCheck, Sparkles, TriangleAlert, Truck, UserPlus } from "lucide-react";
import {
  api,
  type DeliveryCourier,
  type DeliveryDto,
  type DeliveryOverview,
} from "../../lib/api";
import { CourierOperationsModal } from './CourierOperationsModal';

/**
 * ROTAS & ENTREGAS — mapa VIVO. Roteamento de rua real (OSRM, vindo do backend),
 * um veículo (moto/carro) andando pela geometria da rua como um TIMER (posição =
 * tempo decorrido desde que saiu ÷ ETA), traçado percorrido vs restante, prazo em
 * contagem regressiva e confirmação de chegada. Não é GPS do entregador — é uma
 * simulação honesta do tempo prometido, computada do dispatchedAt persistido.
 */

const STATUS_META: Record<DeliveryDto["status"], { label: string; color: string }> = {
  PENDING: { label: "Pendente", color: "#f59e0b" },
  ASSIGNED: { label: "Atribuída", color: "#3b82f6" },
  DISPATCHED: { label: "Em rota", color: "#8b5cf6" },
  DELIVERED: { label: "Entregue", color: "#16a34a" },
  CANCELLED: { label: "Cancelada", color: "#94a3b8" },
};
const COURIER_COLORS = ["#2563eb", "#db2777", "#0891b2", "#ca8a04", "#7c3aed"];
const VEH_EMOJI: Record<string, string> = { MOTO: "🛵", BIKE: "🚲", CAR: "🚗" };

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const km = (m: number) => (m / 1000).toFixed(1);
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>'"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char] ?? char,
  );

// Estilos de mapa da Mapbox (bonitos) — usados quando há token público.
const MAP_STYLES: { id: string; label: string }[] = [
  { id: "streets-v12", label: "Ruas" },
  { id: "navigation-night-v1", label: "Noite" },
  { id: "satellite-streets-v12", label: "Satélite" },
  { id: "light-v11", label: "Claro" },
  { id: "dark-v11", label: "Escuro" },
];
const ZONE_COLORS = ["#22c55e", "#eab308", "#f97316", "#ef4444"];

// ---- geometria (frontend) ----
const toRad = (d: number) => (d * Math.PI) / 180;
function haversine(a: [number, number], b: [number, number]): number {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function cumulative(pts: [number, number][]): { cum: number[]; total: number } {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversine(pts[i - 1], pts[i]));
  return { cum, total: cum[cum.length - 1] || 0 };
}
function bearing(a: [number, number], b: [number, number]): number {
  const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
  const x =
    Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
    Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
function pointAt(pts: [number, number][], cum: number[], target: number): { pos: [number, number]; brg: number; idx: number } {
  if (target <= 0) return { pos: pts[0], brg: pts.length > 1 ? bearing(pts[0], pts[1]) : 0, idx: 0 };
  const total = cum[cum.length - 1];
  if (target >= total) {
    const n = pts.length;
    return { pos: pts[n - 1], brg: n > 1 ? bearing(pts[n - 2], pts[n - 1]) : 0, idx: n - 1 };
  }
  let low = 1;
  let high = cum.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (cum[mid] < target) low = mid + 1;
    else high = mid;
  }
  const i = low;
  const t = (target - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  const pos: [number, number] = [
    pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
    pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
  ];
  return { pos, brg: bearing(pts[i - 1], pts[i]), idx: i - 1 };
}

function capRoutePoints(points: [number, number][], max = 350): [number, number][] {
  if (points.length <= max) return points;
  const result: [number, number][] = [points[0]];
  const step = (points.length - 1) / (max - 1);
  for (let i = 1; i < max - 1; i += 1) result.push(points[Math.round(i * step)]);
  result.push(points[points.length - 1]);
  return result;
}

interface Vehicle {
  pts: [number, number][];
  cum: number[];
  total: number;
  durationSec: number;
  dispatchedMs: number;
  color: string;
  emoji: string;
  marker: L.Marker;
  traveled: L.Polyline;
  remaining: L.Polyline;
  lastIdx: number;
}

export function RoutesDeliveries({ token, realtimeActive }: { token: string | null; realtimeActive?: boolean }) {
  const queryClient = useQueryClient();
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapObj = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const zoneLayer = useRef<L.LayerGroup | null>(null);
  const staticLayer = useRef<L.LayerGroup | null>(null);
  const vehicleLayer = useRef<L.LayerGroup | null>(null);
  const [mapStyle, setMapStyle] = useState("streets-v12");
  const vehicles = useRef<Map<string, Vehicle>>(new Map());
  const deliveryMarkers = useRef<Map<string, L.Marker>>(new Map());
  const lastFitSignature = useRef('');
  const clockOffset = useRef(0); // serverNow - clientNow
  const arrivedRef = useRef<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [arrivedVersion, setArrivedVersion] = useState(0);
  const [courierModal, setCourierModal] = useState<'team' | 'summary' | null>(null);
  // Velocidade da SIMULAÇÃO do timer (o ETA é real; aqui só aceleramos a
  // visualização do trajeto para dar pra assistir a moto percorrer a rua).
  const [simSpeed, setSimSpeed] = useState(1);
  const simRef = useRef(1);
  useEffect(() => { simRef.current = simSpeed; }, [simSpeed]);

  const overviewQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: () => api.deliveryOverview(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 20_000,
  });
  const data = overviewQuery.data ?? null;

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["delivery"] });
  const assignMut = useMutation({ mutationFn: (v: { id: string; courierId: string }) => api.deliveryAssign(token as string, v.id, v.courierId), onSuccess: invalidate });
  const dispatchMut = useMutation({ mutationFn: (id: string) => api.deliveryDispatch(token as string, id), onSuccess: invalidate });
  const deliverMut = useMutation({ mutationFn: (id: string) => api.deliveryDeliver(token as string, id), onSuccess: invalidate });
  const optimizeMut = useMutation({ mutationFn: (courierId: string) => api.deliveryOptimize(token as string, courierId), onSuccess: invalidate });
  const busy = assignMut.isPending || dispatchMut.isPending || deliverMut.isPending || optimizeMut.isPending;

  const courierColor = useMemo(() => {
    const m = new Map<string, string>();
    (data?.couriers ?? []).forEach((c, i) => m.set(c.id, COURIER_COLORS[i % COURIER_COLORS.length]));
    return m;
  }, [data?.couriers]);

  const serverNow = () => Date.now() + clockOffset.current;

  // Init do mapa (uma vez). O tile-layer é gerido por outro effect (troca de estilo).
  useEffect(() => {
    if (!mapRef.current || mapObj.current || !data?.origin) return;
    const map = L.map(mapRef.current, {
      center: [data.origin.lat, data.origin.lng],
      zoom: 13,
      zoomControl: true,
      preferCanvas: true,
    });
    zoneLayer.current = L.layerGroup().addTo(map);
    staticLayer.current = L.layerGroup().addTo(map);
    vehicleLayer.current = L.layerGroup().addTo(map);
    mapObj.current = map;
    setTimeout(() => map.invalidateSize(), 120);
    return () => {
      map.remove();
      mapObj.current = null;
      tileRef.current = null;
    };
  }, [data?.origin?.lat, data?.origin?.lng]);

  // Tile-layer: estilos Mapbox (bonitos) com token; senão CartoDB Voyager.
  useEffect(() => {
    const map = mapObj.current;
    if (!map) return;
    if (tileRef.current) { map.removeLayer(tileRef.current); tileRef.current = null; }
    let layer: L.TileLayer;
    if (data?.mapboxToken) {
      layer = L.tileLayer(
        `https://api.mapbox.com/styles/v1/mapbox/${mapStyle}/tiles/512/{z}/{x}/{y}?access_token=${data.mapboxToken}`,
        { maxZoom: 20, tileSize: 512, zoomOffset: -1, detectRetina: true, updateWhenIdle: true, keepBuffer: 2, attribution: "© Mapbox © OpenStreetMap" },
      );
    } else {
      layer = L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
        maxZoom: 20, subdomains: "abcd", detectRetina: true, updateWhenIdle: true, keepBuffer: 2, attribution: "© OpenStreetMap © CARTO",
      });
    }
    layer.addTo(map);
    layer.bringToBack();
    tileRef.current = layer;
  }, [data?.mapboxToken, mapStyle]);

  // (Re)desenha pins + rotas + veículos quando os dados mudam.
  useEffect(() => {
    const map = mapObj.current;
    if (!map || !staticLayer.current || !vehicleLayer.current || !data?.origin) return;
    clockOffset.current = Date.parse(data.serverNow) - Date.now();

    const stat = staticLayer.current;
    const vlayer = vehicleLayer.current;
    stat.clearLayers();
    vlayer.clearLayers();
    zoneLayer.current?.clearLayers();
    vehicles.current.clear();
    deliveryMarkers.current.clear();

    // Anéis das ZONAS de entrega (raio + taxa) — maior por baixo.
    const zones = [...(data.deliveryConfig?.zones ?? [])].sort((a, b) => b.maxKm - a.maxKm);
    zones.forEach((z, idx) => {
      const color = ZONE_COLORS[(zones.length - 1 - idx) % ZONE_COLORS.length];
      L.circle([data.origin!.lat, data.origin!.lng], {
        radius: z.maxKm * 1000,
        color,
        weight: 1.5,
        opacity: 0.55,
        fillColor: color,
        fillOpacity: 0.05,
        dashArray: "5 6",
        interactive: false,
      })
        .bindTooltip(`Até ${z.maxKm} km · ${brl(z.feeCents)}`, { permanent: false, direction: "center" })
        .addTo(zoneLayer.current!);
    });

    const bounds: L.LatLngExpression[] = [[data.origin.lat, data.origin.lng]];
    const focusRadiusMeters = (data.deliveryConfig?.maxKm ?? 10) * 1000 * 1.25;

    // Origem.
    L.marker([data.origin.lat, data.origin.lng], {
      icon: L.divIcon({ className: "", html: `<div class="rd-pin rd-pin-origin">🏠</div>`, iconSize: [32, 32], iconAnchor: [16, 16] }),
      zIndexOffset: 1000,
    }).addTo(stat);

    for (const d of data.deliveries) {
      // Um registro legado fora da área não pode achatar todas as rotas válidas.
      if (d.distanceMeters == null || d.distanceMeters <= focusRadiusMeters) {
        bounds.push([d.lat, d.lng]);
      }
      const meta = STATUS_META[d.status];
      const label = d.routeSeq ? `<b>${d.routeSeq}</b>` : "";
      const m = L.marker([d.lat, d.lng], {
        icon: L.divIcon({ className: "", html: `<div class="rd-pin rd-pin-drop" style="--rd:${meta.color}">${label}</div>`, iconSize: [26, 26], iconAnchor: [13, 26] }),
      }).addTo(stat);
      deliveryMarkers.current.set(d.id, m);
      m.bindTooltip(
        `${escapeHtml(d.code)} · ${escapeHtml(d.customerName)}<br>${escapeHtml(d.neighborhood ?? d.addressLine)} · ${brl(d.totalCents)}`,
        { direction: "top", offset: [0, -24] },
      );
      m.on("click", () => setSelectedId(d.id));

      // Veículo ao vivo para entregas em rota com geometria real.
      if (d.status === "DISPATCHED" && Array.isArray(d.routeGeometry) && d.routeGeometry.length >= 2 && d.dispatchedAt) {
        const pts = capRoutePoints(d.routeGeometry.map(([lng, lat]) => [lat, lng] as [number, number]));
        const { cum, total } = cumulative(pts);
        const color = d.courierId ? courierColor.get(d.courierId) ?? "#2563eb" : "#8b5cf6";
        const vehName = data.couriers.find((c) => c.id === d.courierId)?.vehicle ?? "MOTO";
        const remaining = L.polyline(pts, { color, weight: 4, opacity: 0.35, dashArray: "6 8" }).addTo(vlayer);
        const traveled = L.polyline([pts[0]], { color, weight: 5, opacity: 0.95 }).addTo(vlayer);
        const marker = L.marker(pts[0], {
          icon: L.divIcon({ className: "", html: `<div class="rd-veh" style="--rd:${color}"><span>${VEH_EMOJI[vehName] ?? "🛵"}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
          zIndexOffset: 900,
        }).addTo(vlayer);
        marker.on("click", () => setSelectedId(d.id));
        vehicles.current.set(d.id, {
          pts, cum, total,
          durationSec: d.routeDurationSec ?? (d.etaMinutes ?? 15) * 60,
          dispatchedMs: Date.parse(d.dispatchedAt),
          color, emoji: VEH_EMOJI[vehName] ?? "🛵",
          marker, traveled, remaining, lastIdx: -1,
        });
      }
    }

    const fitSignature = bounds.map((point) => Array.isArray(point) ? point.join(',') : String(point)).sort().join('|');
    if (fitSignature !== lastFitSignature.current) {
      lastFitSignature.current = fitSignature;
      if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds).pad(0.18), { animate: false });
      else map.setView([data.origin.lat, data.origin.lng], 14, { animate: false });
    }
  }, [data, courierColor]);

  useEffect(() => {
    for (const [id, marker] of deliveryMarkers.current) {
      marker.getElement()?.querySelector('.rd-pin-drop')?.classList.toggle('rd-pin-sel', id === selectedId);
    }
  }, [selectedId, data]);

  // Atualização limitada a 10 fps: visualmente fluida sem ocupar a thread principal.
  useEffect(() => {
    const step = () => {
      const t = serverNow();
      for (const [id, v] of vehicles.current) {
        const elapsed = ((t - v.dispatchedMs) / 1000) * simRef.current;
        const frac = Math.max(0, Math.min(1, v.durationSec > 0 ? elapsed / v.durationSec : 1));
        const { pos, idx } = pointAt(v.pts, v.cum, frac * v.total);
        v.marker.setLatLng(pos);
        if (idx !== v.lastIdx) {
          v.traveled.setLatLngs([...v.pts.slice(0, idx + 1), pos]);
          v.remaining.setLatLngs([pos, ...v.pts.slice(idx + 1)]);
          v.lastIdx = idx;
        }
        if (frac >= 1 && !arrivedRef.current.has(id)) {
          arrivedRef.current.add(id);
          setArrivedVersion((x) => x + 1);
        } else if (frac < 1 && arrivedRef.current.has(id)) {
          arrivedRef.current.delete(id);
          setArrivedVersion((x) => x + 1);
        }
      }
    };
    const timer = window.setInterval(step, 100);
    return () => window.clearInterval(timer);
  }, []);

  if (!token) return null;

  const stats = data?.stats;
  const pending = (data?.deliveries ?? []).filter((d) => d.status === "PENDING");
  const active = (data?.deliveries ?? []).filter((d) => d.status === "ASSIGNED" || d.status === "DISPATCHED");
  const couriers = data?.couriers ?? [];
  const availableCouriers = couriers.filter((c) => c.status === "AVAILABLE");
  const assignBatch = (ids: string[], courierId: string | null) => {
    if (!courierId) return;
    for (const id of ids) assignMut.mutate({ id, courierId });
  };

  return (
    <div className="rd-page">
      <div className="rd-map-wrap">
        {!data?.origin && !overviewQuery.isLoading && (
          <div className="rd-map-empty">Esta filial ainda não tem coordenadas de origem. Rode o seed de entregas.</div>
        )}
        <div ref={mapRef} className="rd-map" />
        {data?.mapboxToken && (
          <div className="rd-style-switch">
            {MAP_STYLES.map((s) => (
              <button key={s.id} className={mapStyle === s.id ? "is-on" : ""} onClick={() => setMapStyle(s.id)}>{s.label}</button>
            ))}
          </div>
        )}
        <div className="rd-legend">
          {(["PENDING", "ASSIGNED", "DISPATCHED", "DELIVERED"] as const).map((s) => (
            <span key={s}><i style={{ background: STATUS_META[s].color }} /> {STATUS_META[s].label}</span>
          ))}
          <span className="rd-legend-live"><i className="rd-live-dot" /> rota ao vivo</span>
        </div>
      </div>

      <aside className="rd-panel">
        <header className="rd-head">
          <div>
            <h2><Bike size={18} /> Rotas &amp; Entregas</h2>
            <p>
              Mapa vivo · {data?.origin?.name ?? "—"}
              {data && (
                <span className={`rd-traffic ${data.liveTraffic ? "is-live" : ""}`}>
                  {data.liveTraffic ? "trânsito ao vivo" : "ETA estimado"}
                </span>
              )}
            </p>
          </div>
          <button className="rd-refresh" onClick={() => overviewQuery.refetch()} disabled={overviewQuery.isFetching}>
            <Navigation size={14} /> Atualizar
          </button>
        </header>

        {stats && stats.dispatched > 0 && (
          <div className="rd-sim">
            <span>Simulação do trajeto</span>
            <div className="rd-sim-speeds">
              {[1, 10, 60].map((s) => (
                <button key={s} className={simSpeed === s ? "is-on" : ""} onClick={() => setSimSpeed(s)}>{s}×</button>
              ))}
            </div>
          </div>
        )}

        {stats && (
          <div className="rd-stats">
            <div className="rd-stat"><strong>{stats.pending}</strong><span>pendentes</span></div>
            <div className="rd-stat"><strong>{stats.dispatched}</strong><span>em rota</span></div>
            <div className="rd-stat"><strong>{stats.deliveredToday}</strong><span>entregues hoje</span></div>
            <div className="rd-stat"><strong>{brl(stats.pendingValueCents)}</strong><span>a caminho</span></div>
          </div>
        )}

        {data && (data.intel.batches.length > 0 || data.intel.late.length > 0) && (
          <section className="rd-intel">
            <span className="rd-intel-title"><Sparkles size={13} /> A Sinapse recomenda</span>
            {data.intel.late.map((l) => (
              <div key={l.id} className="rd-intel-card is-late">
                <TriangleAlert size={15} />
                <span>Entrega <b>{l.code}</b> atrasou <b>{l.overdueMin} min</b> — priorize.</span>
              </div>
            ))}
            {data.intel.batches.map((b, i) => (
              <div key={i} className="rd-intel-card">
                <div className="rd-intel-body">
                  <strong>Agrupar {b.count} entregas</strong>
                  <span>{b.label} · {km(b.totalMeters)} km / ~{b.totalMinutes} min</span>
                  {b.suggestedCourierName && <em>Sugerido: {b.suggestedCourierName}</em>}
                </div>
                <button className="rd-btn rd-btn-primary" disabled={busy || !b.suggestedCourierId} onClick={() => assignBatch(b.stopIds, b.suggestedCourierId)}>Atribuir lote</button>
              </div>
            ))}
          </section>
        )}

        <section className="rd-couriers">
          <div className="rd-section-head">
            <span className="rd-section-title"><Truck size={13} /> Entregadores</span>
            <div>
              <button onClick={() => setCourierModal('summary')}><BarChart3 size={13} /> Resumo</button>
              <button onClick={() => setCourierModal('team')}><UserPlus size={13} /> Cadastrar</button>
            </div>
          </div>
          {couriers.map((c) => {
            const route = data?.intel.routes.find((r) => r.courierId === c.id) ?? null;
            return (
              <div key={c.id} className="rd-courier">
                <span className="rd-courier-dot" style={{ background: courierColor.get(c.id) }}>{VEH_EMOJI[c.vehicle] ?? "🛵"}</span>
                <div className="rd-courier-body">
                  <strong>{c.name}</strong>
                  <span className={`rd-courier-st st-${c.status}`}>
                    {c.status === "ON_ROUTE" ? "em rota" : c.status === "AVAILABLE" ? "disponível" : "fora"}
                    {route ? ` · ${km(route.totalMeters)} km / ${route.totalMinutes} min · ${route.order.length} paradas` : c.activeCount ? ` · ${c.activeCount} ativa(s)` : ""}
                  </span>
                </div>
                {c.activeCount > 0 && (
                  <button className="rd-btn" disabled={busy} onClick={() => optimizeMut.mutate(c.id)} title="Otimizar a rota deste entregador">Otimizar</button>
                )}
              </div>
            );
          })}
        </section>

        <section className="rd-list">
          <span className="rd-section-title">Pendentes ({pending.length})</span>
          {pending.map((d) => (
            <DeliveryRow key={d.id} d={d} selected={d.id === selectedId} couriers={availableCouriers} busy={busy} onSelect={() => setSelectedId(d.id)} onAssign={(cid) => assignMut.mutate({ id: d.id, courierId: cid })} />
          ))}
          {pending.length === 0 && <p className="rd-empty">Nenhuma entrega pendente.</p>}
        </section>

        <section className="rd-list">
          <span className="rd-section-title">Em operação ({active.length})</span>
          {active.map((d) => (
            <ActiveRow
              key={d.id}
              d={d}
              selected={d.id === selectedId}
              busy={busy}
              arrived={arrivedRef.current.has(d.id)}
              clockOffset={clockOffset.current}
              simSpeed={simSpeed}
              onSelect={() => setSelectedId(d.id)}
              onDispatch={() => dispatchMut.mutate(d.id)}
              onDeliver={() => deliverMut.mutate(d.id)}
            />
          ))}
          {active.length === 0 && <p className="rd-empty">Nada em rota agora.</p>}
        </section>
        {/* arrivedVersion força re-render quando alguém chega */}
        <span hidden>{arrivedVersion}</span>
      </aside>
      {courierModal && (
        <CourierOperationsModal
          token={token}
          initialTab={courierModal}
          onClose={() => setCourierModal(null)}
        />
      )}
    </div>
  );
}

function DeliveryRow({ d, selected, couriers, busy, onSelect, onAssign }: { d: DeliveryDto; selected: boolean; couriers: DeliveryCourier[]; busy: boolean; onSelect: () => void; onAssign: (courierId: string) => void }) {
  const [courierId, setCourierId] = useState("");
  return (
    <div className={`rd-row${selected ? " is-sel" : ""}`} onClick={onSelect}>
      <span className="rd-row-dot" style={{ background: STATUS_META[d.status].color }} />
      <div className="rd-row-body">
        <strong>{d.code} · {d.customerName}</strong>
        <span>{d.neighborhood ?? d.addressLine} · {brl(d.totalCents)}{d.distanceMeters != null ? ` · ${km(d.distanceMeters)} km` : ""}</span>
      </div>
      <div className="rd-row-actions" onClick={(e) => e.stopPropagation()}>
        <select value={courierId} onChange={(e) => setCourierId(e.target.value)}>
          <option value="">Entregador…</option>
          {couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="rd-btn rd-btn-primary" disabled={busy || !courierId} onClick={() => onAssign(courierId)}>Atribuir</button>
      </div>
    </div>
  );
}

function ActiveRow({ d, selected, busy, arrived, clockOffset, simSpeed, onSelect, onDispatch, onDeliver }: { d: DeliveryDto; selected: boolean; busy: boolean; arrived: boolean; clockOffset: number; simSpeed: number; onSelect: () => void; onDispatch: () => void; onDeliver: () => void }) {
  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffset);
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now() + clockOffset), 1_000);
    return () => window.clearInterval(timer);
  }, [clockOffset]);
  // Contagem regressiva do prazo — no MESMO relógio simulado do marcador, para
  // marcador e cronômetro contarem a mesma história (ETA real acelerado à vista).
  let timer: { text: string; tone: "ok" | "warn" | "late" | "arrived" } | null = null;
  if (d.status === "DISPATCHED" && d.dispatchedAt && d.routeDurationSec) {
    const elapsedSec = ((nowMs - Date.parse(d.dispatchedAt)) / 1000) * simSpeed;
    const remMin = (d.routeDurationSec - elapsedSec) / 60;
    if (arrived || remMin <= 0.2) timer = { text: "chegou ao destino", tone: "arrived" };
    else if (remMin < 3) timer = { text: `chega em ${Math.max(1, Math.round(remMin))} min`, tone: "warn" };
    else timer = { text: `chega em ${Math.round(remMin)} min`, tone: "ok" };
  }
  return (
    <div className={`rd-row${selected ? " is-sel" : ""}${arrived ? " is-arrived" : ""}${timer?.tone === "late" ? " is-late" : ""}`} onClick={onSelect}>
      <span className="rd-row-dot" style={{ background: STATUS_META[d.status].color }}>{d.routeSeq ?? ""}</span>
      <div className="rd-row-body">
        <strong>{d.code} · {d.customerName}</strong>
        <span>
          {d.courierName ?? "sem entregador"} · {STATUS_META[d.status].label}
          {timer && <em className={`rd-timer tone-${timer.tone}`}> · {timer.text}</em>}
        </span>
      </div>
      <div className="rd-row-actions" onClick={(e) => e.stopPropagation()}>
        {d.status === "ASSIGNED" && (
          <button className="rd-btn rd-btn-primary" disabled={busy} onClick={onDispatch}><Truck size={13} /> Saiu p/ entrega</button>
        )}
        {d.status === "DISPATCHED" && (
          <button className={`rd-btn ${arrived ? "rd-btn-arrived" : "rd-btn-ok"}`} disabled={busy} onClick={onDeliver}>
            <PackageCheck size={13} /> {arrived ? "Confirmar chegada" : "Entregar"}
          </button>
        )}
      </div>
    </div>
  );
}
