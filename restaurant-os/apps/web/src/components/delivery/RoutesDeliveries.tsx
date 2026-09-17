import { invalidateDeliveryQueries } from "../../realtime/delivery-query-invalidation";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
// Import proprio, de proposito: os contratos de dialogo (lib/operational-
// dialogs-contract.test.mjs:152 e irmaos) casam a linha exata
// `import { createPortal } from "react-dom"` em toda tela que abre portal.
import { flushSync } from "react-dom";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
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
  UserMinus,
  XCircle,
  UserPlus,
  WalletCards,
  X,
} from "lucide-react";
import { ApiError } from "../../lib/api-error";
import {
  api,
  type ChannelDriverRequestStatus,
  type DeliveryCourier,
  type DeliveryDto,
  type DeliveryRouteOption,
  type PaymentMethod,
} from "../../lib/api";
import { useToast } from "../../ui/components";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { emberPointerDown } from "../../ui/press-ember";
import { applyPressOrigin } from "../../ui/press-origin";
import { Skeleton } from "../../ui/components/Skeleton";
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
  PENDING_LONG_WAIT_MINUTES,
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
  deliveryPalette,
  km,
  simulationArrived,
} from "./geo-sim";
import { createLiveClock, type LiveClock } from "../../lib/live-clock.js";
import type {
  LeafletDeliveryMapHandle,
  LeafletMapData,
} from "./LeafletDeliveryMap";
const LeafletDeliveryMap = lazy(() =>
  import("./LeafletDeliveryMap").then((module) => ({
    default: module.LeafletDeliveryMap,
  })),
);
import "./delivery-v2.css";

/**
 * ROTAS & ENTREGAS — mapa VIVO. Roteamento de rua real (OSRM, vindo do backend),
 * um veiculo (moto/carro) andando pela geometria da rua como um TIMER (posicao =
 * tempo decorrido desde que saiu / ETA), tracado percorrido vs restante, prazo em
 * contagem regressiva e confirmacao de chegada. Nao e GPS do entregador — e uma
 * simulacao honesta do tempo prometido, computada do dispatchedAt persistido.
 *
 * DOIS MOTORES, uma so tela: Mapbox GL v3 e preferido; Leaflet + CartoDB
 * e carregado em chunk separado apenas quando necessario. A simulacao e o
 * relogio da lista seguem a mesma base de tempo sincronizada com o servidor.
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

export const RoutesDeliveries = memo(function RoutesDeliveries({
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
  const mapboxMapRef = useRef<MapboxDeliveryMapHandle | null>(null);
  const leafletMapRef = useRef<LeafletDeliveryMapHandle | null>(null);
  const [clock] = useState(() => createLiveClock());
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  /*
   * OS NUMEROS DO DESPACHO SAO FILTROS, NAO CARTOES DE METRICA (17/09/2026).
   *
   * "Pendentes", "em rota" e "entregues hoje" eram quatro caixas de leitura
   * passiva. Agora o mesmo numero mora no controle que o usa: tocar filtra a
   * lista por aquele estado, e a busca e o entregador continuam valendo por
   * cima (o filtro de estado e mais uma dimensao de `triageDeliveries`, nao
   * um substituto). "Entregues hoje" inclui quem JA VOLTOU, e essas so vem
   * no snapshot com o historico ligado — por isso ligar esse filtro liga
   * tambem a camada de entregues do mapa, em vez de mostrar 3 de um "12".
   * Mesma regra de Mesas (`TablesSection.tsx`, chips com `aria-pressed`).
   */
  const [statusFilter, setStatusFilter] = useState<DeliveryStatusFilter>("");
  const panelRef = useRef<HTMLElement | null>(null);
  const toggleStatusFilter = (status: DeliveryStatusFilter) => {
    const next = statusFilter === status ? "" : status;
    if (next === "DELIVERED") setShowDelivered(true);
    withQueueTransition(panelRef.current, () => setStatusFilter(next));
  };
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
  /*
   * Cancelar tem permissao PROPRIA e nao herda de `delivery.deliver`. O
   * controlador escreve a razao: "baixar e receber dinheiro por uma venda que
   * aconteceu; cancelar e decidir perder a venda. Quem entrega na porta nao
   * precisa decidir isso, e quem decide isso nem sempre esta na porta."
   */
  const canCancel = permissions.includes("delivery.cancel");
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
    queryKey: ["delivery", "map-snapshot", showDelivered],
    queryFn: ({ signal }) =>
      api.deliveryMapSnapshot(token as string, {
        includeReturned: showDelivered,
        signal,
      }),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 20_000,
    // Toggling returned history must not temporarily remove origin/data and
    // unmount the map while its new snapshot is loading.
    placeholderData: keepPreviousData,
  });
  const data = overviewQuery.data ?? null;
  const routeOptionsQuery = useQuery({
    queryKey: ["delivery", "route-options", routePlanningId],
    queryFn: ({ signal }) =>
      api.deliveryRouteOptions(token as string, routePlanningId as string, {
        signal,
      }),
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
    queryFn: ({ signal }) => fetchDeliveryReachability(token as string, signal),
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

  const invalidate = () => invalidateDeliveryQueries(queryClient);
  /*
   * TODA RECUSA DESTA TELA ERA SILENCIOSA (17/09/2026).
   *
   * As cinco mutacoes daqui nasceram sem `onError`. O operador tocava
   * "Despachar", "Trocar entregador" ou "Baixar", o botao voltava ao normal, e
   * nada era dito — nem a recusa do servidor, nem a falta de permissao, que
   * `requireCurrentPermission` lanca no proprio cliente. A linha continuava
   * mostrando o estado anterior, que agora era indistinguivel de "o comando
   * nao chegou".
   *
   * `operatorErrorMessage` e a mesma regra do resto da operacao: codigo
   * estruturado do servidor, depois a frase dele quando ela e frase de gente,
   * nunca `error.message` nem "Erro HTTP ... em /path". O toast `danger` e o
   * mesmo canal que dez outras telas ja usam.
   */
  const toast = useToast();
  const failed = (fallbackKey: string) => (error: unknown) => {
    toast.danger(operatorErrorMessage(error, t, t(fallbackKey)));
  };
  /*
   * A recusa de permissao vira `ApiError`, e nao `new Error("FORBIDDEN")`.
   *
   * `operatorErrorMessage` so traduz `ApiError` — um `Error` cru cairia no
   * texto de reserva e diria "nao deu" onde a resposta certa e "seu perfil nao
   * pode fazer isso". O 403 aqui e local (a tela ja sabe as permissoes), mas o
   * operador nao precisa saber a diferenca.
   */
  const requireCurrentPermission = (permission: string) => {
    if (!permissionsRef.current.includes(permission)) {
      throw new ApiError("forbidden", 403, { code: "FORBIDDEN" });
    }
  };
  const assignMut = useMutation({
    mutationFn: (v: { id: string; courierId: string }) => {
      requireCurrentPermission("delivery.assign");
      return api.deliveryAssign(token as string, v.id, v.courierId);
    },
    onSuccess: invalidate,
    onError: failed("delivery.routes.assignError"),
  });
  /*
   * A TROCA EXPLICITA, QUE ATE HOJE NAO EXISTIA NO NAVEGADOR.
   *
   * O botao "Trocar entregador" chamava `/assign` — e `/assign` recusa com 409
   * `DELIVERY_REASSIGN_REQUIRED` justamente quando a entrega ja tem OUTRO
   * entregador, que e o unico estado em que o botao aparece. A tela oferecia o
   * controle exatamente onde ele nao podia funcionar, e engolia a recusa.
   *
   * `/reassign` pede motivo (o servidor exige 3 a 200 caracteres) e a versao
   * da linha via `If-Match`. A versao sempre veio no DTO do servidor; era o
   * TIPO do cliente que a descartava.
   */
  const reassignMut = useMutation({
    mutationFn: (v: {
      id: string;
      courierId: string;
      reason: string;
      version: number;
    }) => {
      requireCurrentPermission("delivery.assign");
      return api.deliveryReassign(
        token as string,
        v.id,
        { courierId: v.courierId, reason: v.reason },
        v.version,
      );
    },
    onSuccess: invalidate,
    onError: failed("delivery.routes.reassignError"),
  });
  /*
   * Tirar o entregador devolve a entrega para a fila de pendentes. A rota
   * existia no servidor desde sempre, com a permissao e a justificativa
   * escritas la, e nenhuma tela a chamava: quem atribuia errado tinha de
   * resolver por fora do sistema.
   */
  const unassignMut = useMutation({
    mutationFn: (id: string) => {
      requireCurrentPermission("delivery.assign");
      return api.deliveryUnassign(token as string, id);
    },
    onSuccess: invalidate,
    onError: failed("delivery.routes.unassignError"),
  });
  /*
   * DESISTIR: A UNICA SAIDA DE UMA ENTREGA QUE NINGUEM VAI LEVAR.
   *
   * Uma entrega em PENDING so andava para a FRENTE — atribuir entregador ou
   * chamar o parceiro. Sem entregador disponivel, com o cliente desistindo ou
   * com endereco errado, ela ficava na fila do operador para sempre, e a
   * unica saida era mexer no banco.
   *
   * A rota existia no servidor desde antes, com a permissao propria e a
   * justificativa escritas la, e nenhuma tela a chamava.
   *
   * O erro NAO e engolido: o servidor recusa com codigo quando a entrega ja
   * foi baixada (devolver dinheiro e estorno no caixa, nao cancelamento aqui),
   * quando ha entregador de parceiro em campo, e quando a conta mudou no meio
   * da operacao. `operatorErrorMessage` ja prefere a frase do servidor.
   */
  const cancelMut = useMutation({
    mutationFn: (v: { id: string; reason: string }) => {
      requireCurrentPermission("delivery.cancel");
      return api.deliveryCancel(token as string, v.id, { reason: v.reason });
    },
    onSuccess: invalidate,
    onError: failed("delivery.routes.cancelError"),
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
    onError: failed("delivery.routes.dispatchError"),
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
    /*
     * A baixa ja mostrava o erro DENTRO do modal de acerto, e continua
     * mostrando: e la que o operador esta olhando. O toast entra junto porque
     * o modal pode fechar antes da resposta chegar.
     */
    onError: failed("delivery.settlement.error"),
  });
  const returnMut = useMutation({
    mutationFn: (id: string) => {
      requireCurrentPermission("delivery.return");
      return api.deliveryConfirmReturn(token as string, id);
    },
    onSuccess: invalidate,
    onError: failed("delivery.routes.returnError"),
  });
  const optimizeMut = useMutation({
    mutationFn: (courierId: string) => {
      requireCurrentPermission("delivery.dispatch");
      return api.deliveryOptimize(token as string, courierId);
    },
    onSuccess: invalidate,
    onError: failed("delivery.routes.optimizeError"),
  });
  const busy =
    assignMut.isPending ||
    reassignMut.isPending ||
    unassignMut.isPending ||
    dispatchMut.isPending ||
    deliverMut.isPending ||
    returnMut.isPending ||
    optimizeMut.isPending;

  /*
   * A COR DO ENTREGADOR SEGUIA O TEMA DA PRIMEIRA PINTURA, E SO ELE.
   *
   * `deliveryPalette()` tem cache por tema e o invalida sozinho — mas este memo
   * dependia so de `data?.couriers`. Trocar claro/escuro nao muda a lista de
   * entregadores, entao o memo nao recalculava: as cores ficavam congeladas no
   * tema anterior, e todo veiculo CRIADO depois da troca nascia na paleta
   * velha. Num tablet que vira para o modo escuro as 18h, o mapa passava a
   * noite com as cores do dia.
   *
   * `themeName` entra nas dependencias como o gatilho que faltava.
   */
  const themeName = useThemeName();
  const courierColor = useMemo(() => {
    const m = new Map<string, string>();
    const courierPalette = deliveryPalette().couriers;
    (data?.couriers ?? []).forEach((c, i) =>
      m.set(c.id, courierPalette[i % courierPalette.length]),
    );
    return m;
  }, [data?.couriers, themeName]);

  useEffect(() => clock.setOffset(clockOffsetMs), [clock, clockOffsetMs]);

  const stats = data?.stats;
  const allDeliveries = data?.deliveries ?? EMPTY_DELIVERIES;
  const couriers = data?.couriers ?? EMPTY_COURIERS;
  const assignableCouriers = useMemo(
    () => couriers.filter((courier) => courier.status !== "OFFLINE"),
    [couriers],
  );
  const origin = data?.origin ?? null;
  const deliveryConfig = data?.deliveryConfig;
  const leafletData = useMemo<LeafletMapData | null>(
    () =>
      deliveryConfig
        ? {
            origin,
            deliveryConfig,
            deliveries: allDeliveries,
            couriers,
          }
        : null,
    [origin, deliveryConfig, allDeliveries, couriers],
  );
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
    if (usingMapbox) mapboxMapRef.current?.recenter();
    else leafletMapRef.current?.recenter();
  };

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
  const noticeHrefFor = useCallback(
    (delivery: DeliveryDto) => {
      /*
       * O AVISO DIZ O QUE FALTA, NAO O QUE A ROTA INTEIRA LEVA (17/09/2026).
       *
       * `etaMinutes` e o tempo TOTAL da rota, congelado no despacho. O aviso o
       * mandava cru: um cliente avisado no minuto 20 de uma rota de 25 lia
       * "cerca de 25 minutos" — e a MESMA tela, na mesma linha, ja mostrava o
       * cronometro decrescente certo. A tela se contradizia, e quem levava a
       * conta errada era o cliente.
       *
       * `minutesOut` conta desde a saida, entao o que falta e a subtracao. E
       * quando ela nao e mais positiva, o aviso NAO leva numero nenhum:
       * prometer um tempo ja estourado e pior que nao prometer. A frase "saiu
       * para entrega" continua indo, que e o que o cliente precisa saber.
       */
      const remaining =
        delivery.status === "DISPATCHED" &&
        delivery.etaMinutes != null &&
        delivery.minutesOut != null
          ? delivery.etaMinutes - delivery.minutesOut
          : null;
      const eta =
        remaining != null && remaining > 0
          ? t("delivery.routes.noticeEta", { count: remaining })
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
    },
    [t, data?.origin?.name],
  );

  /*
   * O ERRO DA BAIXA ANTERIOR NAO PODE RECEBER A PROXIMA ENTREGA.
   *
   * `deliverMut.error` sobrevive ao fechamento do modal: no react-query, o
   * resultado so e limpo por `reset()` ou por uma nova `mutate()`, e o
   * `RoutesDeliveries` nunca desmonta enquanto o operador anda pela lista.
   * Entao, depois de uma baixa que falhou na entrega A, abrir o acerto da
   * entrega B mostrava a tarja vermelha de A — um erro de DINHEIRO sobre uma
   * entrega em que ninguem tinha tocado ainda. O padrao de `reset()` ja e usado
   * em tres paineis desta casa (importacao de catalogo, publicacao, fila
   * morta); aqui ele faltava.
   */
  const { reset: resetSettlementError } = deliverMut;
  const openSettlement = useCallback(
    (id: string) => {
      resetSettlementError();
      setSettlementId(id);
    },
    [resetSettlementError],
  );
  const closeSettlement = useCallback(() => {
    resetSettlementError();
    setSettlementId(null);
  }, [resetSettlementError]);
  const { mutate: assignDelivery } = assignMut;
  const { mutate: reassignDelivery } = reassignMut;
  const { mutate: unassignDelivery } = unassignMut;
  const { mutate: returnDelivery } = returnMut;
  /*
   * Desistir da entrega. Fica ao lado de `assign` de proposito: sao as duas
   * saidas de PENDING, e ate hoje so uma delas existia.
   */
  const giveUp = useCallback(
    (id: string, reason: string) => {
      cancelMut.mutate({ id, reason });
    },
    [cancelMut],
  );
  const assign = useCallback(
    (id: string, courierId: string) => assignDelivery({ id, courierId }),
    [assignDelivery],
  );
  const reassign = useCallback(
    (id: string, courierId: string, reason: string, version: number) =>
      reassignDelivery({ id, courierId, reason, version }),
    [reassignDelivery],
  );
  const unassign = useCallback(
    (id: string) => unassignDelivery(id),
    [unassignDelivery],
  );
  const openIfoodDriver = useCallback((id: string) => {
    setSelectedId(id);
    setIfoodDriverId(id);
  }, []);
  const planDispatch = useCallback((id: string) => {
    setSelectedId(id);
    setSelectedRouteIndex(0);
    setRoutePlanningId(id);
  }, []);
  const confirmReturn = useCallback(
    (id: string) => returnDelivery(id),
    [returnDelivery],
  );

  if (!token) return null;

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
            zones={data.deliveryConfig?.zones ?? EMPTY_ZONES}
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
        ) : leafletData?.origin ? (
          <Suspense fallback={<div className="rd-map" aria-busy="true" />}>
            <LeafletDeliveryMap
              ref={leafletMapRef}
              data={leafletData}
              courierColor={courierColor}
              selectedId={selectedId}
              onSelect={setSelectedId}
              showDelivered={showDelivered}
              showZones={showZones}
              routeOptions={routeOptionsQuery.data?.options}
              routePlanningId={routePlanningId}
              selectedRouteIndex={selectedRouteIndex}
              clockOffsetMs={clockOffsetMs}
              simSpeed={simSpeed}
            />
          </Suspense>
        ) : (
          <div className="rd-map" />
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
              onPointerDown={emberPointerDown}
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
          {/* O MESMO sinal da lista (`data-waiting="long"`, idade de
              `placedAt`): a legenda so ganha entrada porque o pino a emite. */}
          <span>
            <i className="rd-legend-wait" />{" "}
            {t("delivery.routes.legendLongWait")}
          </span>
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

      <aside className="rd-panel" ref={panelRef}>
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

        {/* A FAIXA DE CONTADORES RESERVA O LUGAR ANTES DO DADO CHEGAR. Sem
            isto, os quatro contadores (dois por linha no tablet, 2,75 rem
            cada) nasciam junto com o snapshot e empurravam entregadores e
            lista ~130 px para baixo: o portao do navegador mediu CLS 0,1018
            em tablet-landscape, acima do teto de 0,1. O esqueleto tem a
            mesma grade e a mesma altura dos botoes, entao o dado chega sem
            mover nada. So enquanto carrega — em erro nao ha o que reservar. */}
        {!stats && overviewQuery.isLoading && (
          <div className="rd-stats" aria-hidden="true">
            {[0, 1, 2, 3].map((slot) => (
              <Skeleton key={slot} height="2.75rem" radius={10} />
            ))}
          </div>
        )}
        {stats && (
          <div className="rd-stats">
            <StatFilter
              value={stats.pending}
              label={t("delivery.routes.statPending")}
              title={t("delivery.routes.statFilterTitle")}
              tone="pending"
              active={statusFilter === "PENDING"}
              onClick={() => toggleStatusFilter("PENDING")}
            />
            <StatFilter
              value={stats.dispatched}
              label={t("delivery.routes.statDispatched")}
              title={t("delivery.routes.statFilterTitle")}
              tone="dispatched"
              active={statusFilter === "DISPATCHED"}
              onClick={() => toggleStatusFilter("DISPATCHED")}
            />
            <StatFilter
              value={stats.deliveredToday}
              label={t("delivery.routes.statDeliveredToday")}
              title={t("delivery.routes.statFilterTitle")}
              tone="delivered"
              active={statusFilter === "DELIVERED"}
              onClick={() => toggleStatusFilter("DELIVERED")}
            />
            {/* Dinheiro parado na bancada continua sendo leitura, nao filtro:
                nao existe "lista das entregas que somam este valor" que a
                busca ja nao mostre — e o conjunto e o dos pendentes. */}
            <div className="rd-stat is-info">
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
                        onPointerDown={emberPointerDown}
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
                          onPointerDown={emberPointerDown}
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
                      onPointerDown={emberPointerDown}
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

        <section className="rd-couriers ros-cascade">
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
              <div
                key={c.id}
                className="rd-courier"
                // BORDA DE INICIO = ESTADO (disponivel/em rota/fora). O anel do
                // icone fica com a cor do MARCADOR deste entregador no mapa —
                // que e por indice em `deliveryPalette().couriers`, nao por
                // estado — para o operador achar no mapa quem esta lendo
                // aqui. Os dois tons convivem: o do mapa identifica, o do
                // estado informa.
                data-status={c.status}
              >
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
                    onPointerDown={emberPointerDown}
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

        <DeliveryLists
          deliveries={allDeliveries}
          assignableCouriers={assignableCouriers}
          query={query}
          courierFilter={courierFilter}
          statusFilter={statusFilter}
          sort={sort}
          selectedId={selectedId}
          busy={busy}
          clock={clock}
          simSpeed={simSpeed}
          canAssign={canAssign}
          canCancel={canCancel}
          canCallIfoodDriver={canCallIfoodDriver}
          canDispatch={canDispatch}
          canDeliver={canDeliver}
          canConfirmReturn={canConfirmReturn}
          ifoodDriverStatus={ifoodDriverStatus}
          noticeHrefFor={noticeHrefFor}
          onSelect={setSelectedId}
          onAssign={assign}
          onCancel={giveUp}
          onReassign={reassign}
          onUnassign={unassign}
          onCallIfoodDriver={openIfoodDriver}
          onDispatch={planDispatch}
          onDeliver={openSettlement}
          onReturn={confirmReturn}
        />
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
          onClose={closeSettlement}
          onConfirm={(body) =>
            deliverMut.mutate({ id: settlementDelivery.id, body })
          }
        />
      )}
    </div>
  );
});

/*
 * O TEMA COMO FONTE EXTERNA DE VERDADE.
 *
 * `theme.ts` estampa `data-theme` no `<html>` para escolha explicita E para a
 * preferencia do sistema (ele resolve a media query e estampa). Observar o
 * atributo cobre, portanto, os tres caminhos — e `useSyncExternalStore` deixa o
 * React reavaliar os memos que dependem de cor sem nenhum estado a mais.
 *
 * O `getServerSnapshot` devolve "light" porque na renderizacao de servidor nao
 * ha documento; o primeiro quadro no navegador ja le o atributo real.
 */
function subscribeToThemeAttribute(onChange: () => void) {
  if (typeof document === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

function readThemeName() {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") ?? "light";
}

function useThemeName() {
  return useSyncExternalStore(
    subscribeToThemeAttribute,
    readThemeName,
    () => "light",
  );
}

const EMPTY_DELIVERIES: DeliveryDto[] = [];
const EMPTY_COURIERS: DeliveryCourier[] = [];
const EMPTY_ZONES: NonNullable<LeafletMapData["deliveryConfig"]>["zones"] = [];
const subscribeNever = () => () => {};
const getInactiveClockSnapshot = () => 0;

/** Filtro de estado dos contadores do topo; `""` mostra as duas faixas. */
type DeliveryStatusFilter = "" | "PENDING" | "DISPATCHED" | "DELIVERED";

/*
 * TROCAR O FILTRO TROCA A LISTA INTEIRA — com transicao de vista.
 *
 * Mesma mecanica de `TablesSection.tsx` (withQueueTransition): o navegador
 * fotografa o quadro atual, o React troca a lista dentro de `flushSync` e o
 * compositor interpola — linha que sai desvanece, linha que fica desliza.
 * Nada permanece no DOM depois; quem segura o quadro antigo e o navegador.
 *
 * O nome de transicao so existe enquanto `data-vt="on"` esta no painel
 * (`delivery-v2.css`), porque `view-transition-name` e persistente e a troca
 * de tema anima o `root`: com o nome fixo nas linhas, trocar o tema fatiaria
 * a lista em dezenas de grupos. Movimento reduzido pula a transicao aqui E
 * na folha.
 */
type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => {
    finished?: Promise<unknown>;
  };
};

function withQueueTransition(panel: HTMLElement | null, update: () => void) {
  const doc = globalThis.document as ViewTransitionDocument | undefined;
  const reduced = globalThis.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  )?.matches;
  if (!doc?.startViewTransition || reduced || !panel) {
    update();
    return;
  }
  panel.setAttribute("data-vt", "on");
  const clear = () => panel.removeAttribute("data-vt");
  try {
    const transition = doc.startViewTransition(() => flushSync(update));
    const finished = transition?.finished;
    if (finished && typeof finished.then === "function") {
      finished.then(clear, clear);
    } else {
      clear();
    }
  } catch {
    clear();
    update();
  }
}

/**
 * Um contador do "Despacho ao vivo" que FILTRA. Numero grande em mono,
 * rotulo embaixo, `aria-pressed` para o leitor de tela e 44 px de alvo
 * (`delivery-v2.css`, `.rd-stats > button`). O tom vem por `data-tone` e a
 * folha decide a cor — o TSX nunca escolhe cor.
 */
function StatFilter({
  value,
  label,
  title,
  tone,
  active,
  onClick,
}: {
  value: number;
  label: string;
  title: string;
  tone: "pending" | "dispatched" | "delivered";
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="rd-stat"
      data-tone={tone}
      aria-pressed={active}
      title={title}
      onPointerDown={emberPointerDown}
      onClick={onClick}
    >
      <strong>{value}</strong>
      <span>{label}</span>
    </button>
  );
}

/**
 * Inicio do dia civil LOCAL do navegador. E o mesmo dia do contador
 * "entregues hoje" do servidor (`delivery.service.ts`, `localDay`: o dia da
 * filial), porque o navegador que abre esta tela e o do balcao da filial. A
 * lista sob o filtro DELIVERED usa este limite sobre `deliveredAt` — dado
 * real do snapshot — para mostrar exatamente o conjunto que o numero conta.
 */
function localDayStartMs(): number {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

// Only time-dependent leaves subscribe. One page-scoped timer serves the
// fleet; only the map and the header stay out of the tick. Pending rows DO
// subscribe (DeliveryRow): they measure the age of `placedAt` to say
// "pending for N min" and to raise `data-waiting="long"`.
function useDeliveryClock(clock: LiveClock, enabled: boolean) {
  return useSyncExternalStore(
    enabled ? clock.subscribe : subscribeNever,
    enabled ? clock.getSnapshot : getInactiveClockSnapshot,
    enabled ? clock.getSnapshot : getInactiveClockSnapshot,
  );
}

interface DeliveryListsProps {
  deliveries: DeliveryDto[];
  assignableCouriers: DeliveryCourier[];
  query: string;
  courierFilter: string;
  statusFilter: DeliveryStatusFilter;
  sort: DeliverySort;
  selectedId: string | null;
  busy: boolean;
  clock: LiveClock;
  simSpeed: number;
  canAssign: boolean;
  canCancel: boolean;
  canCallIfoodDriver: boolean;
  canDispatch: boolean;
  canDeliver: boolean;
  canConfirmReturn: boolean;
  ifoodDriverStatus: Record<string, ChannelDriverRequestStatus | null>;
  noticeHrefFor: (delivery: DeliveryDto) => string | null;
  onSelect: (id: string) => void;
  onAssign: (id: string, courierId: string) => void;
  onCancel: (id: string, reason: string) => void;
  onReassign: (
    id: string,
    courierId: string,
    reason: string,
    version: number,
  ) => void;
  onUnassign: (id: string) => void;
  onCallIfoodDriver: (id: string) => void;
  onDispatch: (id: string) => void;
  onDeliver: (id: string) => void;
  onReturn: (id: string) => void;
}

const DeliveryLists = memo(function DeliveryLists({
  deliveries,
  assignableCouriers,
  query,
  courierFilter,
  statusFilter,
  sort,
  selectedId,
  busy,
  clock,
  simSpeed,
  canAssign,
  canCancel,
  canCallIfoodDriver,
  canDispatch,
  canDeliver,
  canConfirmReturn,
  ifoodDriverStatus,
  noticeHrefFor,
  onSelect,
  onAssign,
  onCancel,
  onReassign,
  onUnassign,
  onCallIfoodDriver,
  onDispatch,
  onDeliver,
  onReturn,
}: DeliveryListsProps) {
  const { t } = useTranslation();
  const nowMs = useDeliveryClock(clock, sort === "urgency");
  const pendingAll = useMemo(
    () => deliveries.filter((delivery) => delivery.status === "PENDING"),
    [deliveries],
  );
  const activeAll = useMemo(
    () =>
      deliveries.filter(
        (delivery) =>
          delivery.status === "ASSIGNED" ||
          delivery.status === "DISPATCHED" ||
          // Sob o filtro "entregues hoje" a lista conta o MESMO que o numero
          // do topo: `deliveredAt` no dia civil de hoje (quem ja voltou
          // inclusive). Fora do filtro, so quem ainda nao voltou — de
          // qualquer dia, porque "Retornou" continua sendo uma acao.
          (delivery.status === "DELIVERED" &&
            (statusFilter === "DELIVERED"
              ? delivery.deliveredAt !== null &&
                Date.parse(delivery.deliveredAt) >= localDayStartMs()
              : !delivery.returnedAt)),
      ),
    [deliveries, statusFilter],
  );
  // Search normalization and courier filtering do not depend on time. Urgency
  // alone is refreshed by the clock, including deadline/minutesOut crossings.
  const pendingFiltered = useMemo(
    () =>
      triageDeliveries({
        deliveries: pendingAll,
        query,
        courierId: courierFilter,
      }),
    [pendingAll, query, courierFilter],
  );
  const activeFiltered = useMemo(() => {
    const list = triageDeliveries({
      deliveries: activeAll,
      query,
      courierId: courierFilter,
    });
    // O filtro de estado e uma dimensao a MAIS sobre busca e entregador,
    // nunca no lugar deles: "em rota do Joao que casa com 98765" continua
    // sendo uma pergunta valida.
    return statusFilter === "DISPATCHED" || statusFilter === "DELIVERED"
      ? list.filter((delivery) => delivery.status === statusFilter)
      : list;
  }, [activeAll, query, courierFilter, statusFilter]);
  const pending = useMemo(
    () =>
      sort === "urgency"
        ? triageDeliveries({ deliveries: pendingFiltered, sort, nowMs })
        : pendingFiltered,
    [pendingFiltered, sort, nowMs],
  );
  const active = useMemo(
    () =>
      sort === "urgency"
        ? triageDeliveries({ deliveries: activeFiltered, sort, nowMs })
        : activeFiltered,
    [activeFiltered, sort, nowMs],
  );
  const filtering =
    query.trim().length > 0 || courierFilter !== "" || statusFilter !== "";
  // Uma faixa que o filtro de estado exclui inteira nao aparece vazia: a
  // ausencia dela ja e a resposta. A faixa "em operacao" cobre atribuidas, em
  // rota e entregues; a de pendentes so as pendentes.
  const showPendingBand = statusFilter === "" || statusFilter === "PENDING";
  const showActiveBand = statusFilter !== "PENDING";
  const notices = useMemo(
    () =>
      new Map(
        deliveries.map((delivery) => [delivery.id, noticeHrefFor(delivery)]),
      ),
    [deliveries, noticeHrefFor],
  );
  /*
   * CABECALHO DE FAIXA no padrao de Mesas (`tables-v2.css`, `.tbl-band-head`):
   * ponto no tom + rotulo + divisor + contagem. A contagem e VERDADEIRA: o
   * snapshot do mapa (`readMapDeliveries`) traz todas as entregas vivas da
   * filial numa consulta so, sem `take` nem pagina — entao "5" sao cinco.
   */
  const bandCount = (shown: number, total: number) =>
    filtering
      ? t("delivery.routes.bandCountFiltered", { shown, total })
      : String(total);
  return (
    <>
      {showPendingBand && (
        <section className="rd-list ros-cascade" data-band="pending">
          <h3 className="rd-band-head">
            <span className="rd-band-dot" aria-hidden="true" />
            <span>{t("delivery.routes.pendingSection")}</span>
            <i aria-hidden="true" />
            <b>{bandCount(pending.length, pendingAll.length)}</b>
          </h3>
          {pending.map((d) => (
            <DeliveryRow
              key={d.id}
              d={d}
              selected={d.id === selectedId}
              couriers={assignableCouriers}
              busy={busy}
              clock={clock}
              canAssign={canAssign}
              canCancel={canCancel}
              canCallIfoodDriver={canCallIfoodDriver}
              ifoodStatus={ifoodDriverStatus[d.id] ?? null}
              noticeHref={notices.get(d.id) ?? null}
              onSelect={onSelect}
              onAssign={onAssign}
              onCancel={onCancel}
              onCallIfoodDriver={onCallIfoodDriver}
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
      )}

      {showActiveBand && (
        <section className="rd-list ros-cascade" data-band="active">
          <h3 className="rd-band-head">
            <span className="rd-band-dot" aria-hidden="true" />
            <span>{t("delivery.routes.activeSection")}</span>
            <i aria-hidden="true" />
            <b>{bandCount(active.length, activeAll.length)}</b>
          </h3>
          {active.map((d) => (
            <ActiveRow
              key={d.id}
              d={d}
              selected={d.id === selectedId}
              couriers={assignableCouriers}
              busy={busy}
              clock={clock}
              simSpeed={simSpeed}
              canAssign={canAssign}
              canDispatch={canDispatch}
              canDeliver={canDeliver}
              canConfirmReturn={canConfirmReturn}
              noticeHref={notices.get(d.id) ?? null}
              onSelect={onSelect}
              onReassign={onReassign}
              onUnassign={onUnassign}
              onDispatch={onDispatch}
              onDeliver={onDeliver}
              onReturn={onReturn}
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
      )}
    </>
  );
});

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
const CourierPicker = memo(function CourierPicker({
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
});

const DeliveryRow = memo(function DeliveryRow({
  d,
  selected,
  couriers,
  busy,
  clock,
  canAssign,
  canCancel,
  canCallIfoodDriver,
  ifoodStatus,
  noticeHref,
  onSelect,
  onAssign,
  onCancel,
  onCallIfoodDriver,
}: {
  d: DeliveryDto;
  selected: boolean;
  couriers: DeliveryCourier[];
  busy: boolean;
  clock: LiveClock;
  canAssign: boolean;
  canCancel: boolean;
  canCallIfoodDriver: boolean;
  /** Estado conhecido do entregador do iFood; null = nunca foi chamado. */
  ifoodStatus: ChannelDriverRequestStatus | null;
  /** B4: `null` quando o telefone nao permite montar o `wa.me` com certeza. */
  noticeHref: string | null;
  onSelect: (id: string) => void;
  onAssign: (id: string, courierId: string) => void;
  onCancel: (id: string, reason: string) => void;
  onCallIfoodDriver: (id: string) => void;
}) {
  const { t } = useTranslation();
  /*
   * A ESPERA LONGA E MEDIDA DE `placedAt`, DADO REAL DO SERVIDOR.
   *
   * A linha pendente passou a assinar o relogio (o mesmo tique por tela de
   * `live-clock.js`) so por isto: "pendente ha 17 min" e o unico tempo
   * honesto que uma entrega parada tem. O tom "late" do cronometro da linha
   * ativa NAO serve aqui nem la — ele deriva de `simulationArrived`, que
   * roda no MESMO relogio simulado do ETA e por isso nunca atrasa.
   */
  const nowMs = useDeliveryClock(clock, true);
  const waitedMinutes = Math.max(
    0,
    Math.floor((nowMs - Date.parse(d.placedAt)) / 60_000),
  );
  const waitingLong =
    Number.isFinite(waitedMinutes) &&
    waitedMinutes >= PENDING_LONG_WAIT_MINUTES;
  const [courierId, setCourierId] = useState("");
  const [giving, setGiving] = useState(false);
  const [giveReason, setGiveReason] = useState("");
  // Mesmo minimo do servidor (3 a 200). Pedir menos aqui so empurraria a
  // recusa para depois do toque.
  const giveReady = giveReason.trim().length >= 3;
  const closeGive = () => {
    setGiving(false);
    setGiveReason("");
  };
  return (
    <div
      className={`rd-row${selected ? " is-sel" : ""}`}
      // O ESTADO VAI PARA O CSS, nao a cor. `delivery-v2.css` escolhe
      // `--rd-tone` a partir daqui e o propaga para borda, selo e
      // cronometro, do mesmo jeito que `data-reason` faz em Mesas. A cor
      // continua nascendo uma vez so, em `geo-sim.ts`, entao a legenda do
      // mapa e a lista nao tem como divergir.
      data-status={d.status}
      // Passou do limite de espera: a folha troca o tom para perigo e o
      // ponto respira. O pino do mapa recebe o MESMO atributo (geo-sim.ts,
      // deliveryPinHtml) pelo mesmo limite.
      data-waiting={waitingLong ? "long" : undefined}
      style={{ "--rd-vt": `rd-${d.id}` } as CSSProperties}
      role="button"
      tabIndex={0}
      onPointerDown={emberPointerDown}
      aria-pressed={selected}
      aria-label={t("delivery.routes.selectDeliveryAria", {
        code: d.code,
        customer: d.customerName,
      })}
      onClick={() => onSelect(d.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(d.id);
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
          {waitedMinutes >= 1 && (
            <em className="rd-timer">
              {" "}
              · {t("delivery.routes.pendingFor", { count: waitedMinutes })}
            </em>
          )}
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
      {(canAssign || canCancel || canCallIfoodDriver || noticeHref) && (
        <div
          className="rd-row-actions"
          // O clique ja nao sobe (abaixo); o pointerdown tambem nao, senao
          // apertar "Atribuir" acenderia a brasa do botao E a da linha.
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/*
            DESISTIR DA ENTREGA. Enquanto isto nao existia, PENDING so andava
            para a frente: sem entregador, com o cliente desistindo ou com
            endereco errado, a entrega ficava na fila para sempre e a unica
            saida era mexer no banco.

            O motivo e obrigatorio porque e ele que responde "por que este
            pedido nao foi" no fim do turno, e e ele que viaja para o estorno
            quando a conta ja tinha dinheiro.
          */}
          {canCancel && giving && (
            <>
              <input
                className="rd-swap-reason"
                value={giveReason}
                disabled={busy}
                maxLength={200}
                placeholder={t("delivery.routes.cancelReason")}
                aria-label={t("delivery.routes.cancelReasonAria", {
                  code: d.code,
                })}
                onChange={(event) => setGiveReason(event.target.value)}
              />
              <button
                className="rd-btn rd-btn-danger"
                onPointerDown={emberPointerDown}
                type="button"
                disabled={busy || !giveReady}
                onClick={() => {
                  if (!giveReady) return;
                  onCancel(d.id, giveReason.trim());
                  closeGive();
                }}
              >
                {t("delivery.routes.cancelConfirm")}
              </button>
              <button
                className="rd-btn"
                type="button"
                onPointerDown={emberPointerDown}
                onClick={closeGive}
              >
                {t("delivery.routes.cancelBack")}
              </button>
            </>
          )}
          {canAssign && !giving && (
            <>
              <CourierPicker
                couriers={couriers}
                value={courierId}
                ariaLabel={t("delivery.routes.assignAria", { code: d.code })}
                onChange={setCourierId}
              />
              <button
                className="rd-btn rd-btn-primary"
                onPointerDown={emberPointerDown}
                disabled={busy || !courierId}
                onClick={() => onAssign(d.id, courierId)}
              >
                {t("delivery.routes.assign")}
              </button>
            </>
          )}
          {canCallIfoodDriver && (
            <button
              className="rd-btn rd-btn-ifood"
              onPointerDown={emberPointerDown}
              type="button"
              onClick={() => onCallIfoodDriver(d.id)}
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
              onPointerDown={emberPointerDown}
              href={noticeHref}
              target="_blank"
              rel="noopener noreferrer"
              title={t("delivery.routes.noticeTitle")}
            >
              <MessageCircle size={13} aria-hidden="true" />{" "}
              {t("delivery.routes.notice")}
            </a>
          )}
          {/* F1 (2/3) montado em 17/09/2026. Fica por ULTIMO na fileira: a
              acao comum e atribuir, e desistir e a saida — nao pode competir
              pelo mesmo canto da tela que o botao usado o tempo todo. */}
          {canCancel && !giving && (
            <button
              className="rd-btn"
              onPointerDown={emberPointerDown}
              type="button"
              disabled={busy}
              onClick={() => setGiving(true)}
              title={t("delivery.routes.cancelTitle")}
            >
              <XCircle size={13} aria-hidden="true" />{" "}
              {t("delivery.routes.cancel")}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/*
 * O TOM DO METODO E O MESMO DA CONTA. `tone` vira `data-method` no botao e
 * `delivery-v2.css` escolhe `--rd-tone` por ele — dinheiro, Pix e cartao com
 * os MESMOS tokens que pintam a lista de pagamentos da Conta
 * (`billing-v2.css`, `.bil-pay-list li[data-method]`). E so a cor da borda de
 * inicio e do icone: o valor enviado ao servidor continua sendo `value`.
 */
type SettlementTone = "cash" | "pix" | "card" | "voucher" | "prepaid";
const SETTLEMENT_METHODS: Array<{
  value: PaymentMethod | "PREPAID";
  tone: SettlementTone;
  labelKey: string;
  icon: typeof Banknote;
}> = [
  {
    value: "CASH",
    tone: "cash",
    labelKey: "delivery.settlement.methodCash",
    icon: Banknote,
  },
  {
    value: "PIX_EXTERNAL",
    tone: "pix",
    labelKey: "delivery.settlement.methodPix",
    icon: CheckCircle2,
  },
  {
    value: "CREDIT_MACHINE",
    tone: "card",
    labelKey: "delivery.settlement.methodCredit",
    icon: CreditCard,
  },
  {
    value: "DEBIT_MACHINE",
    tone: "card",
    labelKey: "delivery.settlement.methodDebit",
    icon: WalletCards,
  },
  {
    value: "VOUCHER",
    tone: "voucher",
    labelKey: "delivery.settlement.methodVoucher",
    icon: PackageCheck,
  },
  {
    value: "PREPAID",
    tone: "prepaid",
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
  /*
   * A BAIXA COBRA O QUE FALTA, NAO O TOTAL DO PEDIDO.
   *
   * Ate 17/09/2026 este modal nascia com `delivery.totalCents` — o total BRUTO
   * — e travava o botao de confirmar enquanto o valor digitado fosse menor que
   * ele. Numa conta de R$ 120,00 com R$ 50,00 ja pagos no Pix, o operador
   * mandava o motoboy cobrar R$ 120,00; o servidor, que rele a conta sob trava,
   * registrava R$ 70,00 e devolvia R$ 50,00 de "troco". A gaveta espera
   * `abertura + soma dos pagamentos` e nunca subtrai troco — entao o caixa
   * fechava com R$ 50,00 de sobra inexplicada, e o unico registro que explicava
   * a sobra era um troco que ninguem devolveu. Quem ficou no prejuizo foi o
   * CLIENTE, que pagou 50 + 120 contra uma conta de 120.
   *
   * O `?? delivery.totalCents` cobre a entrega SEM conta vinculada, que e o
   * unico caso em que o total do pedido e a melhor resposta disponivel. Nao e
   * fallback de erro: e a mesma pergunta com uma fonte a menos.
   */
  const dueCents = delivery.bill?.remainingCents ?? delivery.totalCents;
  const alreadyPaidCents = delivery.bill?.paidCents ?? 0;
  const [method, setMethod] = useState<PaymentMethod | "PREPAID">("CASH");
  const [tendered, setTendered] = useState(() => brl(dueCents));
  const [proofNote, setProofNote] = useState("");
  const dialogRef = useRef<HTMLFormElement>(null);
  useDialogLifecycle(dialogRef, onClose);
  // ORIGEM (Movimento Brasa): antes do primeiro quadro, o acerto descobre
  // onde foi o toque em "Entregue" e escala a partir dali (a folha le
  // `--ros-origin-x/y`; sem toque recente, nasce do centro).
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);
  const tenderedResult = parseMoneyInput(tendered, {
    minCents: 0,
    maxCents: MAX_MONEY_INPUT_CENTS,
  });
  const tenderedCents = tenderedResult.ok ? tenderedResult.cents : null;
  const changeCents =
    method === "CASH" && tenderedCents !== null
      ? Math.max(0, tenderedCents - dueCents)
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
            tenderedCents: dueCents,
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
          {/*
            OS TRES NUMEROS FECHAM ENTRE SI quando ha conta: total da conta,
            quanto ja entrou e quanto cobrar. O numero GRANDE e o que o motoboy
            tem de pedir — era ali que estava o total cheio.
          */}
          <div className="rd-settlement-total">
            <span>{t("delivery.settlement.due")}</span>
            <strong>{brl(dueCents)}</strong>
            {alreadyPaidCents > 0 && delivery.bill ? (
              <small className="rd-settlement-paid">
                {t("delivery.settlement.alreadyPaid", {
                  total: brl(delivery.bill.totalCents),
                  paid: brl(alreadyPaidCents),
                })}
              </small>
            ) : (
              <small>
                {t("delivery.settlement.includesFee", {
                  fee: brl(delivery.deliveryFeeCents ?? 0),
                })}
              </small>
            )}
          </div>

          <fieldset>
            <legend>{t("delivery.settlement.howPaid")}</legend>
            <div className="rd-payment-grid">
              {SETTLEMENT_METHODS.map((option) => {
                const Icon = option.icon;
                const selected = method === option.value;
                return (
                  <button
                    type="button"
                    key={option.value}
                    className={`rd-settlement-method${selected ? " is-selected" : ""}`}
                    data-method={option.tone}
                    aria-pressed={selected}
                    onPointerDown={emberPointerDown}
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
                <strong>{changeCents === null ? "—" : brl(changeCents)}</strong>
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
          <button
            type="button"
            className="rd-settlement-action"
            onPointerDown={emberPointerDown}
            onClick={onClose}
          >
            {t("delivery.settlement.cancel")}
          </button>
          <button
            className="rd-settlement-action is-primary"
            onPointerDown={emberPointerDown}
            disabled={
              busy ||
              (method === "CASH" &&
                (tenderedCents === null || tenderedCents < dueCents))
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

const ActiveRow = memo(function ActiveRow({
  d,
  selected,
  couriers,
  busy,
  clock,
  simSpeed,
  canAssign,
  canDispatch,
  canDeliver,
  canConfirmReturn,
  noticeHref,
  onSelect,
  onReassign,
  onUnassign,
  onDispatch,
  onDeliver,
  onReturn,
}: {
  d: DeliveryDto;
  selected: boolean;
  couriers: DeliveryCourier[];
  busy: boolean;
  clock: LiveClock;
  simSpeed: number;
  canAssign: boolean;
  canDispatch: boolean;
  canDeliver: boolean;
  canConfirmReturn: boolean;
  /** B4: `null` quando o telefone nao permite montar o `wa.me` com certeza. */
  noticeHref: string | null;
  onSelect: (id: string) => void;
  onReassign: (
    id: string,
    courierId: string,
    reason: string,
    version: number,
  ) => void;
  onUnassign: (id: string) => void;
  onDispatch: (id: string) => void;
  onDeliver: (id: string) => void;
  onReturn: (id: string) => void;
}) {
  const { t } = useTranslation();
  const nowMs = useDeliveryClock(
    clock,
    d.status === "DISPATCHED" || (d.status === "DELIVERED" && !d.returnedAt),
  );
  const arrived = simulationArrived(d, nowMs, simSpeed);
  /**
   * F6 — reatribuir na linha ATIVA, que era a linha sem clique.
   *
   * A troca so existia na linha pendente: entregador que furou o turno com uma
   * entrega ja atribuida obrigava o operador a resolver por fora do sistema.
   * Trocar so e oferecido antes do despacho: com a moto na rua, a troca precisa
   * passar por cancelar/desatribuir, que sabe o que fazer com a rota, o prazo e
   * o dinheiro ja em campo.
   *
   * O COMENTARIO ANTIGO DIZIA QUE O ENDPOINT ERA O MESMO DA ATRIBUICAO. Nao
   * era, e essa frase e que explicava o defeito: `/assign` recusa com 409
   * `DELIVERY_REASSIGN_REQUIRED` exatamente quando a entrega ja tem outro
   * entregador — o unico estado em que este botao aparece. O controle era
   * oferecido onde nao podia funcionar, e a recusa nao aparecia em lugar
   * nenhum. Agora a troca chama `/reassign`, que pede MOTIVO (o servidor exige
   * de 3 a 200 caracteres, e ele vai para a trilha de auditoria) e a versao da
   * linha.
   */
  const [swapping, setSwapping] = useState(false);
  const [swapCourierId, setSwapCourierId] = useState("");
  const [swapReason, setSwapReason] = useState("");
  const closeSwap = () => {
    setSwapping(false);
    setSwapCourierId("");
    setSwapReason("");
  };
  const swapReady = Boolean(swapCourierId) && swapReason.trim().length >= 3;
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
      // Mesmo contrato da fila de pendentes: o estado desce como dado e o
      // tom e decidido na folha.
      data-status={d.status}
      style={{ "--rd-vt": `rd-${d.id}` } as CSSProperties}
      role="button"
      tabIndex={0}
      onPointerDown={emberPointerDown}
      aria-pressed={selected}
      aria-label={t("delivery.routes.selectDeliveryAria", {
        code: d.code,
        customer: d.customerName,
      })}
      onClick={() => onSelect(d.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(d.id);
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
      <div
        className="rd-row-actions"
        // O clique ja nao sobe (abaixo); o pointerdown tambem nao, senao
        // apertar "Atribuir" acenderia a brasa do botao E a da linha.
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {canReassign &&
          (swapping ? (
            <>
              <CourierPicker
                couriers={couriers}
                value={swapCourierId}
                disabled={busy}
                ariaLabel={t("delivery.routes.reassignAria", { code: d.code })}
                onChange={setSwapCourierId}
              />
              {/*
                O MOTIVO NAO E BUROCRACIA: e o que o servidor grava na trilha de
                auditoria da troca, e e o que responde "por que este pedido
                trocou de entregador" no fim do turno. Minimo de 3 caracteres
                porque e o minimo que o servidor aceita — pedir menos aqui so
                empurraria a recusa para depois do toque.
              */}
              <input
                className="rd-swap-reason"
                value={swapReason}
                disabled={busy}
                maxLength={200}
                placeholder={t("delivery.routes.reassignReason")}
                aria-label={t("delivery.routes.reassignReasonAria", {
                  code: d.code,
                })}
                onChange={(event) => setSwapReason(event.target.value)}
              />
              <button
                className="rd-btn rd-btn-primary"
                onPointerDown={emberPointerDown}
                type="button"
                disabled={busy || !swapReady}
                onClick={() => {
                  if (!swapReady) return;
                  onReassign(d.id, swapCourierId, swapReason.trim(), d.version);
                  closeSwap();
                }}
              >
                {t("delivery.routes.reassignConfirm")}
              </button>
              <button
                className="rd-btn"
                type="button"
                onPointerDown={emberPointerDown}
                onClick={closeSwap}
              >
                {t("delivery.routes.reassignCancel")}
              </button>
            </>
          ) : (
            <>
              <button
                className="rd-btn"
                onPointerDown={emberPointerDown}
                type="button"
                disabled={busy}
                onClick={() => setSwapping(true)}
                title={t("delivery.routes.reassignTitle")}
              >
                <UserPlus size={13} aria-hidden="true" />{" "}
                {t("delivery.routes.reassign")}
              </button>
              {/*
                Tirar o entregador devolve a entrega para a fila de pendentes. A
                rota existia no servidor e nenhuma tela a chamava: quem atribuia
                errado tinha de resolver por fora do sistema.
              */}
              <button
                className="rd-btn"
                onPointerDown={emberPointerDown}
                type="button"
                disabled={busy}
                onClick={() => onUnassign(d.id)}
                title={t("delivery.routes.unassignTitle")}
              >
                <UserMinus size={13} aria-hidden="true" />{" "}
                {t("delivery.routes.unassign")}
              </button>
            </>
          ))}
        {canDispatch && d.status === "ASSIGNED" && (
          <button
            className="rd-btn rd-btn-primary"
            onPointerDown={emberPointerDown}
            disabled={busy}
            onClick={() => onDispatch(d.id)}
          >
            <RouteIcon size={13} /> {t("delivery.routes.chooseRoute")}
          </button>
        )}
        {canDeliver && d.status === "DISPATCHED" && (
          <button
            className={`rd-btn ${arrived ? "rd-btn-arrived" : "rd-btn-ok"}`}
            onPointerDown={emberPointerDown}
            disabled={busy}
            onClick={() => onDeliver(d.id)}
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
            onPointerDown={emberPointerDown}
            disabled={busy}
            onClick={() => onReturn(d.id)}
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
            onPointerDown={emberPointerDown}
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
});
