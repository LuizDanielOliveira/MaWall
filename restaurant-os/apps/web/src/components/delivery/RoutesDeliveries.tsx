import { operatorErrorMessage } from "../../lib/operator-error";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Banknote,
  BarChart3,
  Bike,
  CheckCircle2,
  Clock3,
  CreditCard,
  Eye,
  EyeOff,
  Crosshair,
  Layers3,
  LocateFixed,
  MessageCircle,
  Navigation,
  PackageCheck,
  RotateCcw,
  Route as RouteIcon,
  Search,
  Sparkles,
  Timer,
  TriangleAlert,
  Truck,
  UserPlus,
  WalletCards,
  X,
} from "lucide-react";
import {
  api,
  type ChannelDriverRequestStatus,
  type DeliveryCourier,
  type DeliveryDto,
  type DeliveryRouteOption,
  type PaymentMethod,
} from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import {
  MAX_MONEY_INPUT_CENTS,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { CourierOperationsModal } from "./CourierOperationsModal";
import { IfoodDriverModal } from "./IfoodDriverModal";
import { joinNoticeLines, whatsAppNoticeHref } from "./customer-notice.js";
import {
  fetchDeliveryReachability,
  sortReachabilityFeatures,
} from "./delivery-reachability";
import {
  summarizeBatchAssign,
  triageDeliveries,
  type DeliverySort,
} from "./delivery-triage.js";
import {
  MapboxDeliveryMap,
  type MapboxDeliveryMapHandle,
  type MapKind,
} from "./MapboxDeliveryMap";
import {
  STATUS_META,
  brl,
  capRoutePoints,
  cumulative,
  deliveryPalette,
  deliveryPinHtml,
  escapeHtml,
  km,
  originMarkerHtml,
  pointAt,
  routeGeometrySignature,
  simulationArrived,
  vehicleMarkerHtml,
} from "./geo-sim";
import "./delivery-v2.css";

/**
 * ROTAS & ENTREGAS — mapa VIVO. Roteamento de rua real (OSRM, vindo do backend),
 * um veiculo (moto/carro) andando pela geometria da rua como um TIMER (posicao =
 * tempo decorrido desde que saiu / ETA), tracado percorrido vs restante, prazo em
 * contagem regressiva e confirmacao de chegada. Nao e GPS do entregador — e uma
 * simulacao honesta do tempo prometido, computada do dispatchedAt persistido.
 *
 * DOIS MOTORES, uma so tela: com mapboxToken no overview o mapa preferido e o
 * Mapbox GL v3 (MapboxDeliveryMap — estilo Standard, vetorial, predios 3D,
 * globo, luz por tema); sem token, o Leaflet + CartoDB abaixo segue como
 * fallback permanente. Paleta, markup dos marcadores e geometria da simulacao
 * vivem em geo-sim.ts e valem para os dois. Todos os effects Leaflet ficam
 * inertes sob o motor Mapbox (guard `usingMapbox` no topo de cada um).
 *
 * F13(a) — O MOTOR CAI PARA O LEAFLET, NAO PARA UMA TELA CINZA. Ate aqui o pai
 * escolhia o motor olhando SO para a existencia do token: com token e a CDN da
 * Mapbox inacessivel (rede da loja, bloqueio corporativo, CDN fora), o filho
 * pintava um overlay de erro e o operador perdia o mapa inteiro no meio do
 * despacho — a unica saida seria remover a variavel do servidor. Agora o filho
 * avisa por `onFail` e `mapboxFailed` troca o motor UMA vez, com selo visivel.
 *
 * PONTOS DE MONTAGEM DA F1 (cancelar entrega / desatribuir entregador).
 * A F1 e de outra frente e ainda nao existe; os tres lugares onde os botoes
 * entram estao marcados no codigo com `PONTO DE MONTAGEM F1` e ja tem tudo o
 * que eles precisam em maos:
 *   1. `ActiveRow` — dentro de `.rd-row-actions`, ao lado de "Escolher rota".
 *      Recebe `d` inteiro e `busy`; `onUnassign`/`onCancel` entram como props
 *      irmas de `onDispatch`, e o seletor de entregador ja esta la (trocar de
 *      entregador e desatribuir sao o MESMO controle com valor vazio).
 *   2. `DeliveryRow` (pendentes) — mesma faixa de acoes, ao lado de "Atribuir".
 *   3. Card de entrega atrasada (`rd-intel-card.is-late`) — a acao de cancelar
 *      fecha o trio "focar, reatribuir, cancelar" que a F6 abriu ali.
 * NENHUMA chamada de API foi inventada aqui: quem fizer a F1 escreve a mutation
 * e liga nos tres pontos. O que a F6 garante e que os tres ja tem lugar, largura
 * e alvo de toque de 44 px — nao vai ser preciso reescrever a linha de novo.
 */

function nameInteractiveMarker(marker: L.Marker, label: string) {
  const element = marker.getElement();
  element?.setAttribute("aria-label", label);
  element?.setAttribute("title", label);
}

function CourierVehicleIcon({ vehicle }: { vehicle: string }) {
  if (vehicle === "CAR") {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="m7 18 2.4-7.2A2.7 2.7 0 0 1 12 9h8a2.7 2.7 0 0 1 2.6 1.8L25 18" />
        <path d="M5.5 18.5h21v6h-21z" />
        <circle cx="9" cy="25" r="2" />
        <circle cx="23" cy="25" r="2" />
        <path d="M9 17h14" />
      </svg>
    );
  }
  if (vehicle === "BIKE") {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="8" cy="23" r="5" />
        <circle cx="24" cy="23" r="5" />
        <path d="m8 23 5-10 5 10H8Zm5-10h6l5 10m-8-14h4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="7" cy="23" r="4" />
      <circle cx="25" cy="23" r="4" />
      <path d="m7 23 6-9h6l6 9M13 14l3 9m1-12h5m-3 3 3 4" />
    </svg>
  );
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

export function RoutesDeliveries({
  token,
  realtimeActive,
  permissions,
}: {
  token: string | null;
  realtimeActive?: boolean;
  permissions: readonly string[];
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const permissionsRef = useRef(permissions);
  // Atualize durante o render: depois de uma revogacao, nem a janela entre o
  // commit do React e o proximo effect pode conservar autoridade antiga.
  permissionsRef.current = permissions;
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapboxMapRef = useRef<MapboxDeliveryMapHandle | null>(null);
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
  const clockOffset = useRef(0); // serverNow - clientNow
  const [activeClockMs, setActiveClockMs] = useState(() => Date.now());
  const arrivedRef = useRef<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [arrivedVersion, setArrivedVersion] = useState(0);
  const [courierModal, setCourierModal] = useState<"team" | "summary" | null>(
    null,
  );
  const [routePlanningId, setRoutePlanningId] = useState<string | null>(null);
  const [settlementId, setSettlementId] = useState<string | null>(null);
  const [ifoodDriverId, setIfoodDriverId] = useState<string | null>(null);
  /**
   * Estado do entregador do iFood por entrega, aprendido enquanto o painel
   * esteve aberto NESTA sessao. Nao ha endpoint de lote — consultar linha por
   * linha faria N chamadas ao parceiro so por abrir a tela. Depois de um F5 a
   * pilula some ate reabrir o painel; a verdade viva mora dentro dele, que le
   * o estado real toda vez que abre.
   */
  const [ifoodDriverStatus, setIfoodDriverStatus] = useState<
    Record<string, ChannelDriverRequestStatus | null>
  >({});
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [showDelivered, setShowDelivered] = useState(false);
  const [showZones, setShowZones] = useState(true);
  /**
   * F6 — triagem no pico. Estado LOCAL de proposito: filtro que sobrevive ao
   * refetch e nao vai para a URL nem para o servidor. Quem pesquisa "98765" no
   * meio do almoco quer o pedido daquela ligacao, nao uma preferencia salva.
   */
  const [query, setQuery] = useState("");
  const [courierFilter, setCourierFilter] = useState("");
  const [sort, setSort] = useState<DeliverySort>("backend");
  const [batchSummary, setBatchSummary] = useState<string | null>(null);
  /** F13(b): a camada de alcance real e OPT-IN — nao gasta cota sem pedido. */
  const [showReach, setShowReach] = useState(false);
  /**
   * F13(a): o motor Mapbox desistiu nesta sessao. A ida e automatica (ver
   * `onFail`); a volta so acontece por acao explicita do operador, no botao do
   * selo degradado — nunca por refetch.
   */
  const [mapboxFailed, setMapboxFailed] = useState(false);
  // Tipo de mapa funcional (operacional/foco/satelite), lembrado por operador.
  const [mapKind, setMapKind] = useState<MapKind>(() => {
    const stored =
      typeof window === "undefined"
        ? null
        : window.localStorage.getItem("rd-map-kind");
    return stored === "focus" || stored === "satellite"
      ? stored
      : "operational";
  });
  const changeMapKind = (kind: MapKind) => {
    setMapKind(kind);
    try {
      window.localStorage.setItem("rd-map-kind", kind);
    } catch {
      // storage cheio/bloqueado: preferencia so nao persiste.
    }
  };
  const canAssign = permissions.includes("delivery.assign");
  const canDispatch = permissions.includes("delivery.dispatch");
  const canDeliver = permissions.includes("delivery.deliver");
  const canConfirmReturn = permissions.includes("delivery.return");
  const canManageCouriers = permissions.includes("delivery.courier.manage");
  // Sob Demanda escreve no parceiro (cotar, chamar e cancelar entregador) — o
  // backend cobra 'delivery.manage' nas quatro rotas de /channel-shipping.
  // Oferecer o botao sem ela seria vender um clique que volta 403.
  const canCallIfoodDriver = permissions.includes("delivery.manage");
  useEffect(() => {
    if (!canDispatch) setRoutePlanningId(null);
    if (!canDeliver) setSettlementId(null);
    if (!canCallIfoodDriver) setIfoodDriverId(null);
    if (!canManageCouriers && courierModal === "team") setCourierModal(null);
  }, [
    canCallIfoodDriver,
    canDeliver,
    canDispatch,
    canManageCouriers,
    courierModal,
  ]);
  // Velocidade da SIMULACAO do timer (o ETA e real; aqui so aceleramos a
  // visualizacao do trajeto para dar pra assistir a moto percorrer a rua).
  const [simSpeed, setSimSpeed] = useState(1);
  const simRef = useRef(1);
  useEffect(() => {
    simRef.current = simSpeed;
  }, [simSpeed]);
  // O motor Mapbox recebe reduce-motion por prop (o Leaflet escuta a media
  // query dentro do proprio loop de animacao).
  const [reduceMotion, setReduceMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduceMotion(preference.matches);
    sync();
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);

  const overviewQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: () => api.deliveryOverview(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 20_000,
  });
  const data = overviewQuery.data ?? null;
  const routeOptionsQuery = useQuery({
    queryKey: ["delivery", "route-options", routePlanningId],
    queryFn: () =>
      api.deliveryRouteOptions(token as string, routePlanningId as string),
    enabled: Boolean(token && routePlanningId && canDispatch),
    staleTime: 2 * 60_000,
  });

  // Motor preferido: Mapbox GL v3 quando o backend expoe o token publico; sem
  // token — OU quando o motor Mapbox desistiu (F13a) — o Leaflet abaixo
  // permanece intacto como fallback permanente.
  // Latch do token: "ultimo nao-nulo vence". Um refetch que volte SEM o token
  // (backend reiniciando, resposta parcial) nao pode rebaixar o motor em
  // silencio no meio do turno; ja um token ROTACIONADO chega nao-nulo e faz o
  // hot-swap normalmente.
  const serverMapboxToken = data?.mapboxToken ?? null;
  const mapboxTokenLatch = useRef<string | null>(null);
  if (serverMapboxToken) mapboxTokenLatch.current = serverMapboxToken;
  const mapboxToken = mapboxTokenLatch.current;
  const usingMapbox = Boolean(mapboxToken) && !mapboxFailed;
  const onMapboxFail = useCallback(() => setMapboxFailed(true), []);

  /**
   * F13(b) — ALCANCE REAL (isochrone), a resposta que ja era calculada e
   * jogada fora. Opt-in: nenhuma chamada acontece com a camada desligada, e o
   * `staleTime` alto existe porque a malha viaria da filial nao muda no turno
   * (o transito muda, e por isso nao e cache eterno). Cai junto com o motor
   * Mapbox: sob Leaflet a camada nao e oferecida, com o motivo escrito na tela.
   */
  const reachabilityQuery = useQuery({
    queryKey: ["delivery", "reachability"],
    queryFn: () => fetchDeliveryReachability(token as string),
    enabled: Boolean(token) && usingMapbox && showReach,
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const reachabilityFeatures = useMemo(
    () =>
      showReach && reachabilityQuery.data?.available
        ? sortReachabilityFeatures(reachabilityQuery.data.geojson)
        : null,
    [showReach, reachabilityQuery.data],
  );
  /** Selo honesto: por que a camada pedida nao esta desenhando. */
  const reachNotice = !showReach
    ? null
    : !usingMapbox
      ? t("delivery.routes.reachNoEngine")
      : reachabilityQuery.isLoading
        ? t("delivery.routes.reachLoading")
        : reachabilityQuery.isError
          ? t("delivery.routes.reachError")
          : reachabilityQuery.data && !reachabilityQuery.data.available
            ? t("delivery.routes.reachUnavailable")
            : null;
  // Offset server-sincronizado tambem por valor (prop do motor Mapbox); o
  // Leaflet segue lendo o ref clockOffset dentro do loop.
  const clockOffsetMs = useMemo(
    () => (data?.serverNow ? Date.parse(data.serverNow) - Date.now() : 0),
    [data?.serverNow],
  );
  // Geometria da opcao de rota destacada no planner — camada de preview do
  // motor Mapbox (o Leaflet desenha as alternativas no proprio effect).
  const previewGeometry = useMemo(() => {
    if (!routePlanningId) return null;
    const options = routeOptionsQuery.data?.options;
    if (!options?.length) return null;
    const selected =
      options.find((option) => option.index === selectedRouteIndex) ??
      options[0];
    return selected?.geometry ?? null;
  }, [routePlanningId, routeOptionsQuery.data, selectedRouteIndex]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["delivery"] });
  const requireCurrentPermission = (permission: string) => {
    if (!permissionsRef.current.includes(permission)) {
      throw new Error("FORBIDDEN");
    }
  };
  const assignMut = useMutation({
    mutationFn: (v: { id: string; courierId: string }) => {
      requireCurrentPermission("delivery.assign");
      return api.deliveryAssign(token as string, v.id, v.courierId);
    },
    onSuccess: invalidate,
  });
  const dispatchMut = useMutation({
    mutationFn: (value: { id: string; routeIndex: number }) => {
      requireCurrentPermission("delivery.dispatch");
      return api.deliveryDispatch(token as string, value.id, value.routeIndex);
    },
    onSuccess: () => {
      setRoutePlanningId(null);
      void invalidate();
    },
  });
  const deliverMut = useMutation({
    mutationFn: (value: {
      id: string;
      body: {
        paymentMethod?: PaymentMethod;
        tenderedCents?: number;
        proofNote?: string;
      };
    }) => {
      requireCurrentPermission("delivery.deliver");
      return api.deliveryDeliver(token as string, value.id, value.body);
    },
    onSuccess: () => {
      setSettlementId(null);
      void invalidate();
    },
  });
  const returnMut = useMutation({
    mutationFn: (id: string) => {
      requireCurrentPermission("delivery.return");
      return api.deliveryConfirmReturn(token as string, id);
    },
    onSuccess: invalidate,
  });
  const optimizeMut = useMutation({
    mutationFn: (courierId: string) => {
      requireCurrentPermission("delivery.dispatch");
      return api.deliveryOptimize(token as string, courierId);
    },
    onSuccess: invalidate,
  });
  const busy =
    assignMut.isPending ||
    dispatchMut.isPending ||
    deliverMut.isPending ||
    returnMut.isPending ||
    optimizeMut.isPending;

  const courierColor = useMemo(() => {
    const m = new Map<string, string>();
    const courierPalette = deliveryPalette().couriers;
    (data?.couriers ?? []).forEach((c, i) =>
      m.set(c.id, courierPalette[i % courierPalette.length]),
    );
    return m;
  }, [data?.couriers]);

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

  const activeClockSignature = useMemo(
    () =>
      (data?.deliveries ?? [])
        .filter(
          (delivery) =>
            (delivery.status === "DISPATCHED" &&
              Boolean(delivery.dispatchedAt)) ||
            (delivery.status === "DELIVERED" &&
              !delivery.returnedAt &&
              Boolean(delivery.deliveredAt)),
        )
        .map((delivery) => `${delivery.id}:${delivery.status}`)
        .sort()
        .join("|"),
    [data?.deliveries],
  );

  useEffect(() => {
    if (!data?.serverNow) return;
    clockOffset.current = Date.parse(data.serverNow) - Date.now();
  }, [data?.serverNow]);

  // Um unico relogio atende todas as linhas ativas. A quantidade de timers nao
  // cresce com a frota e o tick mantem lista, ETA e animacao na mesma base.
  useEffect(() => {
    if (!activeClockSignature) return;
    const updateActiveClock = () =>
      setActiveClockMs(Date.now() + clockOffset.current);
    updateActiveClock();
    const activeClockTimer = window.setInterval(updateActiveClock, 1_000);
    return () => window.clearInterval(activeClockTimer);
  }, [activeClockSignature]);

  // Init do mapa (uma vez). O tile-layer e gerido por outro effect (troca de estilo).
  const originLat = data?.origin?.lat;
  const originLng = data?.origin?.lng;
  useEffect(() => {
    if (usingMapbox) return;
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
    const invalidateTimer = window.setTimeout(() => map.invalidateSize(), 120);
    return () => {
      window.clearTimeout(invalidateTimer);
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
  }, [originLat, originLng, usingMapbox]);

  // Tile-layer do fallback: CartoDB Voyager. Com token, o motor Mapbox GL
  // substitui o Leaflet e este effect fica inerte (guard usingMapbox).
  useEffect(() => {
    if (usingMapbox) return;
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
  }, [originLat, originLng, usingMapbox]);

  // Reconcilia pins + rotas + veiculos por identidade. Refetches que trazem os
  // mesmos dados preservam as instancias Leaflet, o foco, os tooltips e a
  // animacao em curso; somente itens novos, alterados ou removidos tocam o DOM.
  useEffect(() => {
    if (usingMapbox) return;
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
    const focusRadiusMeters = (data.deliveryConfig?.maxKm ?? 10) * 1000 * 1.25;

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
      if (d.status === "DELIVERED" && d.returnedAt && !showDelivered) continue;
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
      ].join(":");
      let marker = deliveryMarkers.current.get(d.id);
      if (!marker) {
        marker = L.marker([d.lat, d.lng], {
          icon: L.divIcon({
            className: "",
            html: deliveryPinHtml(meta.color, label),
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
        marker.on("click", () => setSelectedId(d.id));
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
            html: deliveryPinHtml(meta.color, label),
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
        const routePoints = d.routeGeometry.map(
          ([lng, lat]) => [lat, lng] as [number, number],
        );
        const pts = capRoutePoints(
          returning ? routePoints.reverse() : routePoints,
        );
        const color = d.courierId
          ? (courierColor.get(d.courierId) ?? STATUS_META.ASSIGNED.color)
          : STATUS_META.DISPATCHED.color;
        const vehName =
          data.couriers.find((c) => c.id === d.courierId)?.vehicle ?? "MOTO";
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
        marker.on("click", () => setSelectedId(d.id));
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
      arrivedRef.current.delete(id);
    }

    const fitSignature = bounds
      .map((point) => (Array.isArray(point) ? point.join(",") : String(point)))
      .sort()
      .join("|");
    if (fitSignature !== lastFitSignature.current) {
      lastFitSignature.current = fitSignature;
      if (bounds.length > 1)
        map.fitBounds(L.latLngBounds(bounds).pad(0.18), { animate: false });
      else
        map.setView([data.origin.lat, data.origin.lng], 14, { animate: false });
    }
  }, [data, courierColor, showDelivered, showZones, t, usingMapbox]);

  useEffect(() => {
    if (usingMapbox) return;
    const map = mapObj.current;
    const layer = previewLayer.current;
    const renderer = previewRenderer.current;
    layer?.clearLayers();
    const options = routeOptionsQuery.data?.options;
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
    routeOptionsQuery.data,
    routePlanningId,
    selectedRouteIndex,
    usingMapbox,
  ]);

  useEffect(() => {
    if (usingMapbox) return;
    for (const [id, marker] of deliveryMarkers.current) {
      marker
        .getElement()
        ?.querySelector(".rd-pin-drop")
        ?.classList.toggle("rd-pin-sel", id === selectedId);
      if (id !== selectedId) marker.closeTooltip();
    }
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
  }, [selectedId, data, routePlanningId, usingMapbox]);

  // Renderiza apenas enquanto existe uma rota ativa. O rAF acompanha a janela,
  // pausa em abas ocultas e e limitado a 10 fps para preservar a thread principal.
  useEffect(() => {
    if (usingMapbox) return;
    if (!movingSignature) return;

    const motionPreference = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    let frame = 0;
    let lastFrameAt = 0;

    const renderVehicles = () => {
      const t = Date.now() + clockOffset.current;
      for (const [id, v] of vehicles.current) {
        const elapsed = ((t - v.dispatchedMs) / 1000) * simRef.current;
        const frac = Math.max(
          0,
          Math.min(1, v.durationSec > 0 ? elapsed / v.durationSec : 1),
        );
        const { pos, idx, brg } = pointAt(v.pts, v.cum, frac * v.total);
        v.marker.setLatLng(pos);
        v.marker
          .getElement()
          ?.querySelector<HTMLElement>(".rd-veh")
          ?.style.setProperty("--bearing", `${brg}deg`);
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

    const tick = (timestamp: number) => {
      if (timestamp - lastFrameAt >= 100) {
        renderVehicles();
        lastFrameAt = timestamp;
      }
      frame = window.requestAnimationFrame(tick);
    };

    const syncMotion = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      renderVehicles();
      if (!motionPreference.matches) {
        frame = window.requestAnimationFrame(tick);
      }
    };

    syncMotion();
    motionPreference.addEventListener("change", syncMotion);
    return () => {
      motionPreference.removeEventListener("change", syncMotion);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [movingSignature, usingMapbox]);

  if (!token) return null;

  const stats = data?.stats;
  const allDeliveries = data?.deliveries ?? [];
  const triage = {
    query,
    courierId: courierFilter,
    sort,
    nowMs: activeClockMs,
  };
  // F6: busca/filtro/ordenacao aplicados as DUAS listas. O contador da secao
  // passa a mostrar "3 de 18" quando ha filtro — sem isso o operador acha que
  // a fila esvaziou e para de despachar.
  const pendingAll = allDeliveries.filter((d) => d.status === "PENDING");
  const activeAll = allDeliveries.filter(
    (d) =>
      d.status === "ASSIGNED" ||
      d.status === "DISPATCHED" ||
      (d.status === "DELIVERED" && !d.returnedAt),
  );
  const pending = triageDeliveries({ deliveries: pendingAll, ...triage });
  const active = triageDeliveries({ deliveries: activeAll, ...triage });
  const filtering = query.trim().length > 0 || courierFilter !== "";
  const couriers = data?.couriers ?? [];
  /**
   * F6 — o dropdown deixa de esconder quem esta na rua.
   *
   * Listar so `AVAILABLE` tornava impossivel pela tela empilhar uma segunda
   * parada em quem ja saiu — que e exatamente o ganho que o otimizador de rota
   * promete. Quem esta em rota aparece num grupo separado e com a carga ao
   * lado ("2 ativas"), para empilhar ser uma decisao e nao um acidente.
   */
  const assignableCouriers = couriers.filter((c) => c.status !== "OFFLINE");
  const assignBatch = async (ids: string[], courierId: string | null) => {
    if (!courierId) return;
    setBatchSummary(null);
    /**
     * F6 — o lote para de mentir.
     *
     * O laco anterior disparava N `mutate` sem `await` e sem tratamento por
     * item: falhando a terceira de cinco, o lote ficava meio atribuido e a tela
     * nao dizia quais entraram. `allSettled` espera todas e o resumo nomeia o
     * que falhou; nao ha transacao no servidor, entao a tela e a unica chance
     * de o operador saber o que ainda precisa de mao.
     */
    const results = await Promise.allSettled(
      ids.map((id) => assignMut.mutateAsync({ id, courierId })),
    );
    const summary = summarizeBatchAssign(results);
    setBatchSummary(
      summary.failed === 0
        ? t("delivery.routes.batchAllOk", { count: summary.assigned })
        : t("delivery.routes.batchPartial", {
            assigned: summary.assigned,
            total: summary.total,
            failed: summary.failed,
            reasons: summary.reasons.join(" · "),
          }),
    );
  };
  const planningDelivery =
    data?.deliveries.find((delivery) => delivery.id === routePlanningId) ??
    null;
  const settlementDelivery =
    data?.deliveries.find((delivery) => delivery.id === settlementId) ?? null;
  const ifoodDriverDelivery =
    data?.deliveries.find((delivery) => delivery.id === ifoodDriverId) ?? null;

  /**
   * F6 — "focar no mapa" a partir do card de atraso.
   *
   * O card de entrega atrasada era texto puro enquanto o card de lote, menos
   * urgente, tinha botao. Selecionar limpa o filtro que estaria escondendo a
   * linha: focar num pedido que a busca filtrou fora deixaria o mapa apontando
   * para uma entrega sem linha correspondente na lista.
   */
  const focusDelivery = (id: string) => {
    setQuery("");
    setCourierFilter("");
    setSelectedId(id);
  };

  const recenterMap = () => {
    if (usingMapbox) {
      mapboxMapRef.current?.recenter();
      return;
    }
    const map = mapObj.current;
    if (!map || !data?.origin) return;
    const visible = data.deliveries.filter(
      (delivery) =>
        showDelivered ||
        delivery.status !== "DELIVERED" ||
        !delivery.returnedAt,
    );
    const bounds = L.latLngBounds([
      [data.origin.lat, data.origin.lng],
      ...visible.map(
        (delivery) => [delivery.lat, delivery.lng] as [number, number],
      ),
    ]);
    map.fitBounds(bounds.pad(0.18), { animate: true, duration: 0.4 });
  };

  // Chegada por engine: o Leaflet marca via loop rAF (arrivedRef); o Mapbox
  // deriva do MESMO relogio simulado compartilhado com os cronometros da lista.
  const deliveryArrived = (delivery: DeliveryDto) =>
    usingMapbox
      ? simulationArrived(delivery, activeClockMs, simSpeed)
      : arrivedRef.current.has(delivery.id);

  /**
   * B4 camada 1 — a mensagem pronta para o WhatsApp DO OPERADOR.
   *
   * O sistema nao envia: monta o texto e abre o `wa.me`. Sem credencial de
   * mensageria neste produto, um botao que fingisse enviar seria pior que a
   * ausencia do botao. O aviso da Central nao carrega link de acompanhamento
   * porque uma entrega nao guarda o token do ticket do link publico (o token
   * cru so existe na resposta ao cliente; ver o relatorio da frente) — quem
   * carrega o link e a caixa de entrada, que nasce do proprio ticket.
   */
  const noticeHrefFor = (delivery: DeliveryDto) => {
    const eta =
      delivery.status === "DISPATCHED" && delivery.etaMinutes
        ? t("delivery.routes.noticeEta", { count: delivery.etaMinutes })
        : null;
    const body =
      delivery.status === "DISPATCHED"
        ? t("delivery.routes.noticeDispatched", { code: delivery.code })
        : t("delivery.routes.noticePreparing", { code: delivery.code });
    return whatsAppNoticeHref({
      phone: delivery.phone,
      message: joinNoticeLines([
        t("delivery.routes.noticeHello", { name: delivery.customerName }),
        body,
        eta,
        data?.origin?.name ?? null,
      ]),
    });
  };

  return (
    <div className="rd-page">
      <div className="rd-map-wrap">
        {!data?.origin && !overviewQuery.isLoading && (
          <div className="rd-map-empty">{t("delivery.routes.noOrigin")}</div>
        )}
        {usingMapbox && mapboxToken && data?.origin ? (
          <MapboxDeliveryMap
            ref={mapboxMapRef}
            token={mapboxToken}
            origin={data.origin}
            zones={data.deliveryConfig?.zones ?? []}
            maxKm={data.deliveryConfig?.maxKm ?? null}
            deliveries={data.deliveries}
            couriers={data.couriers}
            courierColor={courierColor}
            selectedId={selectedId}
            onSelect={setSelectedId}
            showDelivered={showDelivered}
            showZones={showZones}
            previewGeometry={previewGeometry}
            planningActive={Boolean(routePlanningId)}
            mapKind={mapKind}
            clockOffsetMs={clockOffsetMs}
            simSpeed={simSpeed}
            reduceMotion={reduceMotion}
            onFail={onMapboxFail}
            reachability={reachabilityFeatures}
          />
        ) : (
          <div ref={mapRef} className="rd-map" />
        )}
        {/* F13(a): degradado com SELO, nunca em silencio. O operador precisa
            saber que esta vendo o mapa simples antes de decidir por ele — e a
            volta ao motor completo e este botao, nunca um refetch por baixo. */}
        {mapboxFailed && (
          <p className="rd-map-degraded" role="status">
            <TriangleAlert size={13} aria-hidden="true" />{" "}
            {t("delivery.routes.mapDegraded")}{" "}
            <button
              type="button"
              className="rd-map-retry"
              onClick={() => setMapboxFailed(false)}
            >
              {t("delivery.routes.mapRetry")}
            </button>
          </p>
        )}
        <div
          className="rd-map-tools"
          aria-label={t("delivery.routes.mapLayersAria")}
        >
          <button
            className={showDelivered ? "is-on" : ""}
            onClick={() => setShowDelivered((value) => !value)}
            title={t("delivery.routes.toggleDeliveredTitle")}
          >
            {showDelivered ? <Eye size={14} /> : <EyeOff size={14} />}{" "}
            {t("delivery.routes.deliveredToggle")}
          </button>
          <button
            className={showZones ? "is-on" : ""}
            onClick={() => setShowZones((value) => !value)}
            title={t("delivery.routes.toggleZonesTitle")}
          >
            <Layers3 size={14} /> {t("delivery.routes.zonesToggle")}
          </button>
          {/* F13(b): alcance REAL pela rua, nao circulo de raio fixo. O
              circulo diz que o outro lado do rio esta perto; o isochrone diz
              que sao 40 min de carro. So aparece sob o motor que sabe
              desenhar poligono vetorial. */}
          {usingMapbox && (
            <button
              className={showReach ? "is-on" : ""}
              onClick={() => setShowReach((value) => !value)}
              title={t("delivery.routes.reachToggleTitle")}
              aria-pressed={showReach}
            >
              <Timer size={14} /> {t("delivery.routes.reachToggle")}
            </button>
          )}
          <button
            onClick={recenterMap}
            title={t("delivery.routes.recenterTitle")}
          >
            <LocateFixed size={14} /> {t("delivery.routes.recenter")}
          </button>
          {usingMapbox && (
            <div
              className="rd-map-kind"
              role="group"
              aria-label={t("delivery.map.kindAria")}
            >
              {(["operational", "focus", "satellite"] as const).map((kind) => (
                <button
                  key={kind}
                  className={mapKind === kind ? "is-on" : ""}
                  onClick={() => changeMapKind(kind)}
                  title={t(`delivery.map.kind.${kind}Title`)}
                >
                  {t(`delivery.map.kind.${kind}`)}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="rd-legend">
          {(["PENDING", "ASSIGNED", "DISPATCHED", "DELIVERED"] as const).map(
            (s) => (
              <span key={s}>
                <i style={{ background: STATUS_META[s].color }} />{" "}
                {t(STATUS_META[s].labelKey)}
              </span>
            ),
          )}
          <span className="rd-legend-live">
            <i className="rd-live-dot" /> {t("delivery.routes.liveRoute")}
          </span>
          {reachabilityFeatures && (
            <span>
              <i className="rd-legend-reach" />{" "}
              {t("delivery.routes.reachLegend")}
            </span>
          )}
        </div>
        {/* F13(b): a camada foi pedida e nao esta desenhando — a tela DIZ o
            motivo. Selo silencioso vira "a cobertura mudou" na cabeca de quem
            recusa o pedido de borda. */}
        {reachNotice && (
          <p className="rd-map-notice" role="status">
            {reachNotice}
          </p>
        )}
        {routePlanningId && canDispatch && (
          <RoutePlannerPanel
            delivery={planningDelivery}
            options={routeOptionsQuery.data?.options ?? []}
            loading={routeOptionsQuery.isLoading}
            error={routeOptionsQuery.isError}
            selectedIndex={selectedRouteIndex}
            busy={dispatchMut.isPending}
            onSelect={setSelectedRouteIndex}
            onConfirm={() =>
              dispatchMut.mutate({
                id: routePlanningId,
                routeIndex: selectedRouteIndex,
              })
            }
            onClose={() => setRoutePlanningId(null)}
          />
        )}
      </div>

      <aside className="rd-panel">
        <header className="rd-head">
          <div>
            <span className="rd-head-kicker">
              <Bike size={15} /> {t("delivery.routes.kicker")}
            </span>
            <strong className="rd-head-title">
              {t("delivery.routes.title")}
            </strong>
            <p>
              {t("delivery.routes.liveMap")} · {data?.origin?.name ?? "—"}
              {data && (
                <span
                  className={`rd-traffic ${data.liveTraffic ? "is-live" : ""}`}
                >
                  {data.liveTraffic
                    ? t("delivery.routes.liveTraffic")
                    : t("delivery.routes.etaEstimated")}
                </span>
              )}
            </p>
          </div>
          <button
            className="rd-refresh"
            onClick={() => overviewQuery.refetch()}
            disabled={overviewQuery.isFetching}
          >
            <Navigation size={14} /> {t("delivery.routes.refresh")}
          </button>
        </header>

        {stats && stats.dispatched > 0 && (
          <div className="rd-sim">
            <span>{t("delivery.routes.simulation")}</span>
            <div className="rd-sim-speeds">
              {[1, 10, 60].map((s) => (
                <button
                  key={s}
                  className={simSpeed === s ? "is-on" : ""}
                  onClick={() => setSimSpeed(s)}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        )}

        {stats && (
          <div className="rd-stats">
            <div className="rd-stat">
              <strong>{stats.pending}</strong>
              <span>{t("delivery.routes.statPending")}</span>
            </div>
            <div className="rd-stat">
              <strong>{stats.dispatched}</strong>
              <span>{t("delivery.routes.statDispatched")}</span>
            </div>
            <div className="rd-stat">
              <strong>{stats.deliveredToday}</strong>
              <span>{t("delivery.routes.statDeliveredToday")}</span>
            </div>
            <div className="rd-stat">
              <strong>{brl(stats.pendingValueCents)}</strong>
              <span>{t("delivery.routes.statOnTheWay")}</span>
            </div>
          </div>
        )}

        {data &&
          (data.intel.batches.length > 0 || data.intel.late.length > 0) && (
            <section className="rd-intel">
              <span className="rd-intel-title">
                <Sparkles size={13} /> {t("delivery.routes.intelTitle")}
              </span>
              {/* F6 — o card mais urgente da tela era o unico sem acao: texto
                  puro, enquanto o card de lote (menos urgente) tinha botao.
                  Agora ele leva ao pedido em vez de so anunciar o problema. */}
              {data.intel.late.map((l) => {
                const lateDelivery = allDeliveries.find((d) => d.id === l.id);
                const lateNotice = lateDelivery
                  ? noticeHrefFor(lateDelivery)
                  : null;
                return (
                  <div key={l.id} className="rd-intel-card is-late">
                    <TriangleAlert size={15} aria-hidden="true" />
                    <div className="rd-intel-body">
                      <span>
                        {t("delivery.routes.lateEntry")} <b>{l.code}</b>{" "}
                        {t("delivery.routes.lateOverdue")}{" "}
                        <b>{l.overdueMin} min</b>{" "}
                        {t("delivery.routes.latePrioritize")}
                      </span>
                    </div>
                    <div className="rd-intel-actions">
                      <button
                        className="rd-btn"
                        type="button"
                        onClick={() => focusDelivery(l.id)}
                        title={t("delivery.routes.focusTitle", {
                          code: l.code,
                        })}
                      >
                        <Crosshair size={13} aria-hidden="true" />{" "}
                        {t("delivery.routes.focus")}
                      </button>
                      {lateNotice && (
                        <a
                          className="rd-btn rd-btn-notice"
                          href={lateNotice}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <MessageCircle size={13} aria-hidden="true" />{" "}
                          {t("delivery.routes.notice")}
                        </a>
                      )}
                      {/* PONTO DE MONTAGEM F1 (3/3) — cancelar a entrega
                          atrasada entra AQUI, fechando o trio focar/avisar/
                          cancelar. Tudo o que falta e a mutation; a linha ja
                          tem largura, ordem e alvo de toque. */}
                    </div>
                  </div>
                );
              })}
              {data.intel.batches.map((b, i) => (
                <div key={i} className="rd-intel-card">
                  <div className="rd-intel-body">
                    <strong>
                      {t("delivery.routes.batchTitle", { count: b.count })}
                    </strong>
                    <span>
                      {b.label} · {km(b.totalMeters)} km / ~{b.totalMinutes} min
                    </span>
                    {b.suggestedCourierName && (
                      <em>
                        {t("delivery.routes.suggested", {
                          name: b.suggestedCourierName,
                        })}
                      </em>
                    )}
                  </div>
                  {canAssign && (
                    <button
                      className="rd-btn rd-btn-primary"
                      disabled={busy || !b.suggestedCourierId}
                      onClick={() =>
                        void assignBatch(b.stopIds, b.suggestedCourierId)
                      }
                    >
                      {t("delivery.routes.assignBatch")}
                    </button>
                  )}
                </div>
              ))}
              {/* F6 — o resultado do lote, item a item. `role="status"` porque
                  o operador dispara e ja olha para a lista; se o resumo nao
                  for anunciado, o lote parcial passa despercebido. */}
              {batchSummary && (
                <p className="rd-batch-summary" role="status">
                  {batchSummary}
                </p>
              )}
            </section>
          )}

        <section className="rd-couriers">
          <div className="rd-section-head">
            <span className="rd-section-title">
              <Truck size={13} /> {t("delivery.routes.couriersTitle")}
            </span>
            <div>
              <button onClick={() => setCourierModal("summary")}>
                <BarChart3 size={13} /> {t("delivery.routes.summary")}
              </button>
              {canManageCouriers && (
                <button onClick={() => setCourierModal("team")}>
                  <UserPlus size={13} /> {t("delivery.routes.register")}
                </button>
              )}
            </div>
          </div>
          {couriers.map((c) => {
            const route =
              data?.intel.routes.find((r) => r.courierId === c.id) ?? null;
            return (
              <div key={c.id} className="rd-courier">
                <span
                  className="rd-courier-dot"
                  style={{ color: courierColor.get(c.id) }}
                >
                  <CourierVehicleIcon vehicle={c.vehicle} />
                </span>
                <div className="rd-courier-body">
                  <strong>{c.name}</strong>
                  <span className={`rd-courier-st st-${c.status}`}>
                    {c.status === "ON_ROUTE"
                      ? t("delivery.routes.courierOnRoute")
                      : c.status === "AVAILABLE"
                        ? t("delivery.routes.courierAvailable")
                        : t("delivery.routes.courierOff")}
                    {route
                      ? ` · ${t("delivery.routes.routeSummary", { km: km(route.totalMeters), minutes: route.totalMinutes, stops: route.order.length })}`
                      : c.activeCount
                        ? ` · ${t("delivery.routes.activeCount", { count: c.activeCount })}`
                        : ""}
                  </span>
                </div>
                {canDispatch && c.activeCount > 0 && (
                  <button
                    className="rd-btn"
                    disabled={busy}
                    onClick={() => optimizeMut.mutate(c.id)}
                    title={t("delivery.routes.optimizeTitle")}
                  >
                    {t("delivery.routes.optimize")}
                  </button>
                )}
              </div>
            );
          })}
        </section>

        {/* F6 — a triagem do pico. Sem ela, achar "o pedido do cliente que
            acabou de ligar" numa lista de 40 era rolar com o olho, e a entrega
            mais atrasada podia estar em qualquer posicao. */}
        <div className="rd-triage" role="search">
          <label className="rd-triage-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("delivery.routes.searchPlaceholder")}
              aria-label={t("delivery.routes.searchAria")}
            />
          </label>
          <label className="rd-triage-filter">
            <span className="rd-sr-only">
              {t("delivery.routes.filterCourierAria")}
            </span>
            <select
              value={courierFilter}
              onChange={(event) => setCourierFilter(event.target.value)}
            >
              <option value="">{t("delivery.routes.filterAll")}</option>
              <option value="__none">{t("delivery.routes.filterNone")}</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={
              sort === "urgency" ? "rd-triage-sort is-on" : "rd-triage-sort"
            }
            aria-pressed={sort === "urgency"}
            onClick={() =>
              setSort((value) => (value === "urgency" ? "backend" : "urgency"))
            }
            title={t("delivery.routes.sortUrgencyTitle")}
          >
            <Clock3 size={13} aria-hidden="true" />{" "}
            {t("delivery.routes.sortUrgency")}
          </button>
        </div>

        <section className="rd-list">
          <span className="rd-section-title">
            {t("delivery.routes.pendingSection")}{" "}
            {filtering
              ? t("delivery.routes.countFiltered", {
                  shown: pending.length,
                  total: pendingAll.length,
                })
              : `(${pending.length})`}
          </span>
          {pending.map((d) => (
            <DeliveryRow
              key={d.id}
              d={d}
              selected={d.id === selectedId}
              couriers={assignableCouriers}
              busy={busy}
              canAssign={canAssign}
              canCallIfoodDriver={canCallIfoodDriver}
              ifoodStatus={ifoodDriverStatus[d.id] ?? null}
              noticeHref={noticeHrefFor(d)}
              onSelect={() => setSelectedId(d.id)}
              onAssign={(cid) => assignMut.mutate({ id: d.id, courierId: cid })}
              onCallIfoodDriver={() => {
                setSelectedId(d.id);
                setIfoodDriverId(d.id);
              }}
            />
          ))}
          {pending.length === 0 && (
            <p className="rd-empty">
              {filtering
                ? t("delivery.routes.emptyFiltered")
                : t("delivery.routes.emptyPending")}
            </p>
          )}
        </section>

        <section className="rd-list">
          <span className="rd-section-title">
            {t("delivery.routes.activeSection")}{" "}
            {filtering
              ? t("delivery.routes.countFiltered", {
                  shown: active.length,
                  total: activeAll.length,
                })
              : `(${active.length})`}
          </span>
          {active.map((d) => (
            <ActiveRow
              key={d.id}
              d={d}
              selected={d.id === selectedId}
              couriers={assignableCouriers}
              busy={busy}
              arrived={deliveryArrived(d)}
              nowMs={activeClockMs}
              simSpeed={simSpeed}
              canAssign={canAssign}
              canDispatch={canDispatch}
              canDeliver={canDeliver}
              canConfirmReturn={canConfirmReturn}
              noticeHref={noticeHrefFor(d)}
              onSelect={() => setSelectedId(d.id)}
              onReassign={(cid) =>
                assignMut.mutate({ id: d.id, courierId: cid })
              }
              onDispatch={() => {
                setSelectedId(d.id);
                setSelectedRouteIndex(0);
                setRoutePlanningId(d.id);
              }}
              onDeliver={() => setSettlementId(d.id)}
              onReturn={() => returnMut.mutate(d.id)}
            />
          ))}
          {active.length === 0 && (
            <p className="rd-empty">
              {filtering
                ? t("delivery.routes.emptyFiltered")
                : t("delivery.routes.emptyActive")}
            </p>
          )}
        </section>
        {/* arrivedVersion forca re-render quando alguem chega */}
        <span hidden>{arrivedVersion}</span>
      </aside>
      {courierModal && (courierModal === "summary" || canManageCouriers) && (
        <CourierOperationsModal
          token={token as string}
          initialTab={courierModal}
          canManage={canManageCouriers}
          canViewCashRegisters={permissions.includes("cash_register.view")}
          onClose={() => setCourierModal(null)}
        />
      )}
      {canCallIfoodDriver && ifoodDriverDelivery && (
        <IfoodDriverModal
          token={token as string}
          delivery={ifoodDriverDelivery}
          onClose={() => setIfoodDriverId(null)}
          onState={(status) =>
            setIfoodDriverStatus((current) =>
              current[ifoodDriverDelivery.id] === status
                ? current
                : { ...current, [ifoodDriverDelivery.id]: status },
            )
          }
        />
      )}
      {canDeliver && settlementDelivery && (
        <DeliverySettlementModal
          delivery={settlementDelivery}
          busy={deliverMut.isPending}
          error={
            deliverMut.error
              ? operatorErrorMessage(
                  deliverMut.error,
                  t,
                  t("delivery.settlement.error"),
                )
              : null
          }
          onClose={() => setSettlementId(null)}
          onConfirm={(body) =>
            deliverMut.mutate({ id: settlementDelivery.id, body })
          }
        />
      )}
    </div>
  );
}

function RoutePlannerPanel({
  delivery,
  options,
  loading,
  error,
  selectedIndex,
  busy,
  onSelect,
  onConfirm,
  onClose,
}: {
  delivery: DeliveryDto | null;
  options: DeliveryRouteOption[];
  loading: boolean;
  error: boolean;
  selectedIndex: number;
  busy: boolean;
  onSelect: (index: number) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const selected =
    options.find((option) => option.index === selectedIndex) ?? options[0];
  const congestionKey: Record<DeliveryRouteOption["congestion"], string> = {
    LOW: "delivery.planner.congestionLow",
    MODERATE: "delivery.planner.congestionModerate",
    HEAVY: "delivery.planner.congestionHeavy",
    UNKNOWN: "delivery.planner.congestionUnknown",
  };

  return (
    <aside className="rd-route-planner" aria-label={t("delivery.planner.aria")}>
      <header>
        <div>
          <span>
            <RouteIcon size={13} /> {t("delivery.planner.kicker")}
          </span>
          <strong>
            {delivery?.code ?? t("delivery.planner.deliveryFallback")} ·{" "}
            {delivery?.customerName ?? t("delivery.planner.customerFallback")}
          </strong>
          <small>{delivery?.neighborhood ?? delivery?.addressLine}</small>
        </div>
        <button aria-label={t("delivery.planner.closeAria")} onClick={onClose}>
          <X size={16} />
        </button>
      </header>

      {loading && (
        <div className="rd-route-loading">
          <i />
          <span>{t("delivery.planner.calculating")}</span>
        </div>
      )}
      {error && (
        <div className="rd-route-error">
          <TriangleAlert size={16} /> {t("delivery.planner.error")}
        </div>
      )}

      {options.length > 0 && (
        <div
          className="rd-route-options"
          role="radiogroup"
          aria-label={t("delivery.planner.optionsAria")}
        >
          {options.map((option) => (
            <button
              key={option.index}
              role="radio"
              aria-checked={option.index === selectedIndex}
              className={option.index === selectedIndex ? "is-selected" : ""}
              onClick={() => onSelect(option.index)}
            >
              <span className="rd-route-swatch" />
              <div>
                <strong>{option.label}</strong>
                <small>{t(congestionKey[option.congestion])}</small>
              </div>
              <b>{Math.max(1, Math.round(option.durationSec / 60))} min</b>
              <em>
                {km(option.distanceMeters)} km
                {option.deltaMinutes ? ` · +${option.deltaMinutes} min` : ""}
              </em>
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="rd-route-decision">
          <div>
            <Clock3 size={14} />
            <span>{t("delivery.planner.eta")}</span>
            <strong>
              {Math.max(1, Math.round(selected.durationSec / 60))} min
            </strong>
          </div>
          <div>
            <Navigation size={14} />
            <span>{t("delivery.planner.distance")}</span>
            <strong>{km(selected.distanceMeters)} km</strong>
          </div>
          <small>
            {selected.liveTraffic
              ? t("delivery.planner.liveTrafficNote")
              : selected.source === "osrm"
                ? t("delivery.planner.osrmNote")
                : t("delivery.planner.fallbackNote")}
          </small>
        </div>
      )}

      <footer>
        <button onClick={onClose}>{t("delivery.planner.cancel")}</button>
        <button
          className="is-primary"
          disabled={!selected || busy}
          onClick={onConfirm}
        >
          <Truck size={15} />{" "}
          {busy
            ? t("delivery.planner.dispatching")
            : t("delivery.planner.confirm")}
        </button>
      </footer>
    </aside>
  );
}

/**
 * F6 — o seletor de entregador das duas linhas, com quem esta NA RUA visivel.
 *
 * Antes so `AVAILABLE` era listado, e empilhar uma segunda parada em quem ja
 * saiu — o ganho que o proprio otimizador da tela promete — era impossivel por
 * aqui. Os dois grupos ficam separados e a carga (`activeCount`) aparece ao
 * lado do nome: empilhar vira uma decisao informada, nao um acidente.
 */
function CourierPicker({
  couriers,
  value,
  disabled,
  ariaLabel,
  onChange,
}: {
  couriers: DeliveryCourier[];
  value: string;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (courierId: string) => void;
}) {
  const { t } = useTranslation();
  const available = couriers.filter((c) => c.status === "AVAILABLE");
  const onRoute = couriers.filter((c) => c.status === "ON_ROUTE");
  const label = (c: DeliveryCourier) =>
    c.activeCount > 0
      ? `${c.name} · ${t("delivery.routes.activeCount", { count: c.activeCount })}`
      : c.name;
  return (
    <select
      className="rd-courier-picker"
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{t("delivery.routes.courierPlaceholder")}</option>
      {available.length > 0 && (
        <optgroup label={t("delivery.routes.groupAvailable")}>
          {available.map((c) => (
            <option key={c.id} value={c.id}>
              {label(c)}
            </option>
          ))}
        </optgroup>
      )}
      {onRoute.length > 0 && (
        <optgroup label={t("delivery.routes.groupOnRoute")}>
          {onRoute.map((c) => (
            <option key={c.id} value={c.id}>
              {label(c)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

function DeliveryRow({
  d,
  selected,
  couriers,
  busy,
  canAssign,
  canCallIfoodDriver,
  ifoodStatus,
  noticeHref,
  onSelect,
  onAssign,
  onCallIfoodDriver,
}: {
  d: DeliveryDto;
  selected: boolean;
  couriers: DeliveryCourier[];
  busy: boolean;
  canAssign: boolean;
  canCallIfoodDriver: boolean;
  /** Estado conhecido do entregador do iFood; null = nunca foi chamado. */
  ifoodStatus: ChannelDriverRequestStatus | null;
  /** B4: `null` quando o telefone nao permite montar o `wa.me` com certeza. */
  noticeHref: string | null;
  onSelect: () => void;
  onAssign: (courierId: string) => void;
  onCallIfoodDriver: () => void;
}) {
  const { t } = useTranslation();
  const [courierId, setCourierId] = useState("");
  return (
    <div
      className={`rd-row${selected ? " is-sel" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={t("delivery.routes.selectDeliveryAria", {
        code: d.code,
        customer: d.customerName,
      })}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <span
        className="rd-row-dot"
        style={{ background: STATUS_META[d.status].color }}
      />
      <div className="rd-row-body">
        <strong>
          {d.code} · {d.customerName}
        </strong>
        <span>
          {d.neighborhood ?? d.addressLine} · {brl(d.totalCents)}
          {d.distanceMeters != null ? ` · ${km(d.distanceMeters)} km` : ""}
        </span>
        {/* Pilula do Sob Demanda: REQUESTED e "procurando", nunca "resolvido".
            So aparece quando ha estado conhecido — ausencia de dado nao vira
            pilula fantasma. */}
        {ifoodStatus !== null && (
          <span className={`rd-ifood-pill is-${ifoodStatus.toLowerCase()}`}>
            {t(`delivery.ifoodDriver.pill.${ifoodStatus}`)}
          </span>
        )}
      </div>
      {(canAssign || canCallIfoodDriver || noticeHref) && (
        <div className="rd-row-actions" onClick={(e) => e.stopPropagation()}>
          {canAssign && (
            <>
              <CourierPicker
                couriers={couriers}
                value={courierId}
                ariaLabel={t("delivery.routes.assignAria", { code: d.code })}
                onChange={setCourierId}
              />
              <button
                className="rd-btn rd-btn-primary"
                disabled={busy || !courierId}
                onClick={() => onAssign(courierId)}
              >
                {t("delivery.routes.assign")}
              </button>
            </>
          )}
          {canCallIfoodDriver && (
            <button
              className="rd-btn rd-btn-ifood"
              type="button"
              onClick={onCallIfoodDriver}
            >
              <Bike size={13} aria-hidden="true" />{" "}
              {t("delivery.ifoodDriver.rowCta")}
            </button>
          )}
          {/* B4 camada 1: abre o WhatsApp DO OPERADOR com o texto pronto. E um
              link e nao um botao de proposito — o alvo e outro aplicativo, e o
              operador precisa poder abrir em outra aba. */}
          {noticeHref && (
            <a
              className="rd-btn rd-btn-notice"
              href={noticeHref}
              target="_blank"
              rel="noopener noreferrer"
              title={t("delivery.routes.noticeTitle")}
            >
              <MessageCircle size={13} aria-hidden="true" />{" "}
              {t("delivery.routes.notice")}
            </a>
          )}
          {/* PONTO DE MONTAGEM F1 (2/3) — cancelar a entrega pendente entra
              AQUI, ao lado de "Atribuir". `d` e `busy` ja estao em maos. */}
        </div>
      )}
    </div>
  );
}

const SETTLEMENT_METHODS: Array<{
  value: PaymentMethod | "PREPAID";
  labelKey: string;
  icon: typeof Banknote;
}> = [
  { value: "CASH", labelKey: "delivery.settlement.methodCash", icon: Banknote },
  {
    value: "PIX_EXTERNAL",
    labelKey: "delivery.settlement.methodPix",
    icon: CheckCircle2,
  },
  {
    value: "CREDIT_MACHINE",
    labelKey: "delivery.settlement.methodCredit",
    icon: CreditCard,
  },
  {
    value: "DEBIT_MACHINE",
    labelKey: "delivery.settlement.methodDebit",
    icon: WalletCards,
  },
  {
    value: "VOUCHER",
    labelKey: "delivery.settlement.methodVoucher",
    icon: PackageCheck,
  },
  {
    value: "PREPAID",
    labelKey: "delivery.settlement.methodPrepaid",
    icon: CheckCircle2,
  },
];

function DeliverySettlementModal({
  delivery,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  delivery: DeliveryDto;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (body: {
    paymentMethod?: PaymentMethod;
    tenderedCents?: number;
    proofNote?: string;
  }) => void;
}) {
  const { t } = useTranslation();
  const [method, setMethod] = useState<PaymentMethod | "PREPAID">("CASH");
  const [tendered, setTendered] = useState(() => brl(delivery.totalCents));
  const [proofNote, setProofNote] = useState("");
  const dialogRef = useRef<HTMLFormElement>(null);
  useDialogLifecycle(dialogRef, onClose);
  const tenderedResult = parseMoneyInput(tendered, {
    minCents: 0,
    maxCents: MAX_MONEY_INPUT_CENTS,
  });
  const tenderedCents = tenderedResult.ok ? tenderedResult.cents : null;
  const changeCents =
    method === "CASH" && tenderedCents !== null
      ? Math.max(0, tenderedCents - delivery.totalCents)
      : null;

  return createPortal(
    <div
      className="rd-modal-backdrop rd-settlement-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      role="presentation"
      onMouseDown={onClose}
    >
      <form
        ref={dialogRef}
        className="rd-settlement"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rd-settlement-title"
        aria-describedby="rd-settlement-description"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (method === "PREPAID") {
            onConfirm({ proofNote });
            return;
          }
          if (method === "CASH") {
            if (!tenderedResult.ok) return;
            onConfirm({
              paymentMethod: method,
              tenderedCents: tenderedResult.cents,
              proofNote,
            });
            return;
          }
          onConfirm({
            paymentMethod: method,
            tenderedCents: delivery.totalCents,
            proofNote,
          });
        }}
      >
        <header>
          <div>
            <span>{t("delivery.settlement.kicker")}</span>
            <h2 id="rd-settlement-title">
              {delivery.code} · {delivery.customerName}
            </h2>
            <p id="rd-settlement-description">{delivery.addressLine}</p>
          </div>
          <button
            type="button"
            aria-label={t("delivery.settlement.closeAria")}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="rd-settlement-body">
          <div className="rd-settlement-total">
            <span>{t("delivery.settlement.total")}</span>
            <strong>{brl(delivery.totalCents)}</strong>
            <small>
              {t("delivery.settlement.includesFee", {
                fee: brl(delivery.deliveryFeeCents ?? 0),
              })}
            </small>
          </div>

          <fieldset>
            <legend>{t("delivery.settlement.howPaid")}</legend>
            <div className="rd-payment-grid">
              {SETTLEMENT_METHODS.map((option) => {
                const Icon = option.icon;
                return (
                  <button
                    type="button"
                    key={option.value}
                    className={method === option.value ? "is-selected" : ""}
                    onClick={() => setMethod(option.value)}
                  >
                    <Icon size={17} />
                    <span>{t(option.labelKey)}</span>
                    {method === option.value && <CheckCircle2 size={14} />}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {method === "CASH" && (
            <div className="rd-cash-received">
              <label>
                {t("delivery.settlement.tendered")}
                <input
                  autoFocus
                  data-autofocus
                  inputMode="decimal"
                  value={tendered}
                  aria-invalid={!tenderedResult.ok}
                  onChange={(event) =>
                    setTendered(event.target.value.slice(0, 128))
                  }
                />
                {!tenderedResult.ok && (
                  <small role="alert">
                    {t(moneyInputErrorKey(tenderedResult.code))}
                  </small>
                )}
              </label>
              <div>
                <span>{t("delivery.settlement.change")}</span>
                <strong>
                  {changeCents === null ? "—" : brl(changeCents)}
                </strong>
              </div>
            </div>
          )}
          <label className="rd-proof-note">
            {t("delivery.settlement.proofNote")}
            <textarea
              rows={2}
              maxLength={300}
              placeholder={t("delivery.settlement.proofPlaceholder")}
              value={proofNote}
              onChange={(event) => setProofNote(event.target.value)}
            />
          </label>
          {error && (
            <div className="rd-settlement-error">
              <TriangleAlert size={15} /> {error}
            </div>
          )}

          <div className="rd-settlement-rule">
            <Sparkles size={15} />
            <p>
              <strong>{t("delivery.settlement.ruleTitle")}</strong>
              <span>{t("delivery.settlement.ruleText")}</span>
            </p>
          </div>
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            {t("delivery.settlement.cancel")}
          </button>
          <button
            className="is-primary"
            disabled={
              busy ||
              (method === "CASH" &&
                (tenderedCents === null ||
                  tenderedCents < delivery.totalCents))
            }
            type="submit"
          >
            <PackageCheck size={16} />{" "}
            {busy
              ? t("delivery.settlement.settling")
              : t("delivery.settlement.confirm")}
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

function ActiveRow({
  d,
  selected,
  couriers,
  busy,
  arrived,
  nowMs,
  simSpeed,
  canAssign,
  canDispatch,
  canDeliver,
  canConfirmReturn,
  noticeHref,
  onSelect,
  onReassign,
  onDispatch,
  onDeliver,
  onReturn,
}: {
  d: DeliveryDto;
  selected: boolean;
  couriers: DeliveryCourier[];
  busy: boolean;
  arrived: boolean;
  nowMs: number;
  simSpeed: number;
  canAssign: boolean;
  canDispatch: boolean;
  canDeliver: boolean;
  canConfirmReturn: boolean;
  /** B4: `null` quando o telefone nao permite montar o `wa.me` com certeza. */
  noticeHref: string | null;
  onSelect: () => void;
  onReassign: (courierId: string) => void;
  onDispatch: () => void;
  onDeliver: () => void;
  onReturn: () => void;
}) {
  const { t } = useTranslation();
  /**
   * F6 — reatribuir na linha ATIVA, que era a linha sem clique.
   *
   * A troca so existia na linha pendente: entregador que furou o turno com uma
   * entrega ja atribuida obrigava o operador a resolver por fora do sistema. A
   * mutation e o endpoint sao os MESMOS da atribuicao — o que faltava era o
   * controle. Trocar so e oferecido antes do despacho: com a moto na rua, a
   * troca precisa passar por cancelar/desatribuir (F1), que sabe o que fazer
   * com a rota, o prazo e o dinheiro ja em campo.
   */
  const [swapping, setSwapping] = useState(false);
  const canReassign = canAssign && d.status === "ASSIGNED";
  // Contagem regressiva do prazo — no MESMO relogio simulado do marcador, para
  // marcador e cronometro contarem a mesma historia (ETA real acelerado a vista).
  let timer: { text: string; tone: "ok" | "warn" | "late" | "arrived" } | null =
    null;
  if (d.status === "DISPATCHED" && d.dispatchedAt && d.routeDurationSec) {
    const elapsedSec = ((nowMs - Date.parse(d.dispatchedAt)) / 1000) * simSpeed;
    const remMin = (d.routeDurationSec - elapsedSec) / 60;
    if (arrived || remMin <= 0.2)
      timer = { text: t("delivery.routes.timerArrived"), tone: "arrived" };
    else if (remMin < 3)
      timer = {
        text: t("delivery.routes.timerEta", {
          count: Math.max(1, Math.round(remMin)),
        }),
        tone: "warn",
      };
    else
      timer = {
        text: t("delivery.routes.timerEta", { count: Math.round(remMin) }),
        tone: "ok",
      };
  } else if (
    d.status === "DELIVERED" &&
    !d.returnedAt &&
    d.deliveredAt &&
    d.returnRouteDurationSec
  ) {
    const elapsedSec = ((nowMs - Date.parse(d.deliveredAt)) / 1000) * simSpeed;
    const remMin = (d.returnRouteDurationSec - elapsedSec) / 60;
    if (arrived || remMin <= 0.2)
      timer = { text: t("delivery.routes.timerReturned"), tone: "arrived" };
    else
      timer = {
        text: t("delivery.routes.timerReturnEta", {
          count: Math.max(1, Math.round(remMin)),
        }),
        tone: remMin < 3 ? "warn" : "ok",
      };
  }
  return (
    <div
      className={`rd-row${selected ? " is-sel" : ""}${arrived ? " is-arrived" : ""}${timer?.tone === "late" ? " is-late" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={t("delivery.routes.selectDeliveryAria", {
        code: d.code,
        customer: d.customerName,
      })}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <span
        className="rd-row-dot"
        style={{ background: STATUS_META[d.status].color }}
      >
        {d.routeSeq ?? ""}
      </span>
      <div className="rd-row-body">
        <strong>
          {d.code} · {d.customerName}
        </strong>
        <span>
          {d.courierName ?? t("delivery.routes.noCourier")} ·{" "}
          {t(STATUS_META[d.status].labelKey)}
          {d.status === "DISPATCHED" && d.routeLabel
            ? ` · ${d.routeLabel}`
            : ""}
          {timer && (
            <em className={`rd-timer tone-${timer.tone}`}> · {timer.text}</em>
          )}
        </span>
      </div>
      <div className="rd-row-actions" onClick={(e) => e.stopPropagation()}>
        {canReassign &&
          (swapping ? (
            <>
              <CourierPicker
                couriers={couriers}
                value=""
                disabled={busy}
                ariaLabel={t("delivery.routes.reassignAria", { code: d.code })}
                onChange={(courierId) => {
                  if (!courierId) return;
                  setSwapping(false);
                  onReassign(courierId);
                }}
              />
              <button
                className="rd-btn"
                type="button"
                onClick={() => setSwapping(false)}
              >
                {t("delivery.routes.reassignCancel")}
              </button>
            </>
          ) : (
            <button
              className="rd-btn"
              type="button"
              disabled={busy}
              onClick={() => setSwapping(true)}
              title={t("delivery.routes.reassignTitle")}
            >
              <UserPlus size={13} aria-hidden="true" />{" "}
              {t("delivery.routes.reassign")}
            </button>
          ))}
        {canDispatch && d.status === "ASSIGNED" && (
          <button
            className="rd-btn rd-btn-primary"
            disabled={busy}
            onClick={onDispatch}
          >
            <RouteIcon size={13} /> {t("delivery.routes.chooseRoute")}
          </button>
        )}
        {canDeliver && d.status === "DISPATCHED" && (
          <button
            className={`rd-btn ${arrived ? "rd-btn-arrived" : "rd-btn-ok"}`}
            disabled={busy}
            onClick={onDeliver}
          >
            <PackageCheck size={13} />{" "}
            {arrived
              ? t("delivery.routes.confirmArrival")
              : t("delivery.routes.deliver")}
          </button>
        )}
        {canConfirmReturn && d.status === "DELIVERED" && !d.returnedAt && (
          <button
            className="rd-btn rd-btn-return"
            disabled={busy}
            onClick={onReturn}
          >
            <RotateCcw size={13} />{" "}
            {arrived
              ? t("delivery.routes.confirmReturn")
              : t("delivery.routes.returningToStore")}
          </button>
        )}
        {/* B4 camada 1 — o aviso que mais importa: "saiu para entrega". */}
        {noticeHref && (
          <a
            className="rd-btn rd-btn-notice"
            href={noticeHref}
            target="_blank"
            rel="noopener noreferrer"
            title={t("delivery.routes.noticeTitle")}
          >
            <MessageCircle size={13} aria-hidden="true" />{" "}
            {t("delivery.routes.notice")}
          </a>
        )}
        {/* PONTO DE MONTAGEM F1 (1/3) — cancelar a entrega e desatribuir o
            entregador entram AQUI, como irmaos de `onDispatch`. `d` traz
            status, entregador e prazo; `busy` ja cobre o estado ocupado; o
            seletor de entregador acima e o MESMO controle que a F1 reusa para
            desatribuir (valor vazio). Nenhuma chamada foi inventada. */}
      </div>
    </div>
  );
}
