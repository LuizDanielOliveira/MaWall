import { DialogPresence } from "../../ui/dialog-presence";
import { useShellTopbarHeight } from "../../lib/use-shell-topbar-height";
import { publishGutterCompensation } from "../../lib/scrollbar-gutter";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { invalidateDeliveryQueries } from "../../realtime/delivery-query-invalidation";
import {
  operatorErrorMessage,
  serverErrorCode,
} from "../../lib/operator-error";
import {
  Component,
  Fragment,
  lazy,
  memo,
  Suspense,
  useCallback,
  startTransition,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ErrorInfo,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { reportClientError } from "../../lib/client-error-telemetry";
import { createPortal } from "react-dom";
// Import proprio, de proposito: os contratos de dialogo (lib/operational-
// dialogs-contract.test.mjs:152 e irmaos) casam a linha exata
// `import { createPortal } from "react-dom"` em toda tela que abre portal.
import { flushSync } from "react-dom";
import { isLowPowerMode } from "../../design-system/v2/theme";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  BarChart3,
  Bike,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Crosshair,
  Eye,
  EyeOff,
  KeyRound,
  Layers3,
  LocateFixed,
  Lock,
  MessageCircle,
  MoreHorizontal,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Route as RouteIcon,
  Search,
  Sparkles,
  SlidersHorizontal,
  Timer,
  TriangleAlert,
  UserMinus,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import { ApiError } from "../../lib/api-error";
import {
  deriveRemoteDataState,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  api,
  type AddressCandidate,
  type ChannelDriverRequestStatus,
  type DeliveryCourier,
  type DeliveryDto,
  type DeliveryOverview,
  type DeliveryRunCollectBody,
  type DeliveryRunDto,
  type PaymentMethod,
} from "../../lib/api";
import { RealtimeConnectionContext } from "../../realtime/use-realtime";
import type { InspectorView } from "./RunInspector";
import type { ReplanApplied } from "./run-replan-api";
import { useToast } from "../../ui/components";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { afterPaint, emberPointerDown } from "../../ui/press-ember";
import { RollingNumber } from "../../ui/components/RollingNumber";
import { formatTime } from "../../ui/formatters";
import {
  retryableLazyComponent,
  retryRejectedLazy,
} from "../../lib/retryable-lazy";
import { withLocalePart } from "../../i18n";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
import {
  joinNoticeLines,
  normalizeWhatsAppPhone,
  whatsAppNoticeHref,
} from "./customer-notice.js";
import { useCourierLinkSender } from "./courier-link";
import {
  courierPositionState,
  courierReportRollup,
  courierReportState,
  type CourierReportState,
} from "./courier-report.js";
import { lastPositionText } from "./courier-position-text";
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
import type { MapboxDeliveryMapHandle, MapKind } from "./MapboxDeliveryMap";
import {
  STATUS_META,
  type MapFrame,
  brl,
  indexRunStops,
  km,
  promisedFromStoreSec,
  simulationArrived,
} from "./geo-sim";
import {
  anchorOrder,
  countRuns,
  courierIndex,
  dockRunMatches,
  projectDockRuns,
  runOfStopIndex,
  type DockRun,
} from "./delivery-dock-views";
import {
  IDLE_COLLECT_STATE,
  collectBaseChanged,
  collectFailure,
  createRunCollectAttempts,
  type CollectShownBase,
  type RunCollectUiState,
} from "./run-collect";
import {
  applyRunToSnapshot,
  monotonicSnapshot,
  shareRouteGeometry,
} from "./snapshot-monotonic";
import { mapSnapshotReader } from "./snapshot-geometry";
import { useFreshCourierPositions } from "./use-fresh-courier-positions";
import { useCourierColors } from "./use-courier-colors";
import {
  createDockDraftStore,
  dockDraftKey,
  collectDraftKey,
  collectGestureKey,
  useDockDraft,
  type DockDraftStore,
} from "./dock-drafts";
import { queueReasons } from "./queue-readiness";
import {
  createLiveClock,
  projectLiveClock,
  type LiveClock,
} from "../../lib/live-clock.js";
import type {
  LeafletDeliveryMapHandle,
  LeafletMapData,
} from "./LeafletDeliveryMap";
import type {
  DispatchIntent,
  DispatchRefusal,
} from "./DispatchPresenceConfirm";
const loadLeafletMap = () =>
  import("./LeafletDeliveryMap").then((module) => ({
    default: module.LeafletDeliveryMap,
  }));
const loadMapboxMap = () =>
  import("./MapboxDeliveryMap").then((module) => ({
    default: module.MapboxDeliveryMap,
  }));
// `let` DE PROPOSITO (27/09/2026): um `lazy` cujo import falhou fica rejeitado
// para sempre. "Tentar carregar o mapa" (`DeliveryChunkBoundary`) precisa de um
// `lazy` novo para buscar o chunk outra vez — remontar sozinho relancaria a
// mesma rejeicao.
let LeafletDeliveryMap = lazy(loadLeafletMap);
// OS DOIS MOTORES SAO ALTERNATIVAS, NUNCA SOMA (26/09/2026). Uma filial sem
// token do Mapbox nunca monta este involucro, e ate hoje ele viajava inteiro no
// chunk da rota como peso morto — ~7 KiB comprimidos que o gate de orcamento
// cobrava de TODA loja. Sob demanda, cada tela baixa so o motor que vai usar;
// o gate (`check-web-bundle-budget.mjs`) mede a rota com o MAIOR dos dois.
let MapboxDeliveryMap = lazy(loadMapboxMap);
/** O aquecimento do motor em voo (ver `warmMapboxEngine`). */
let mapboxEngineWarm: Promise<unknown> | null = null;
function reloadMapEngines() {
  LeafletDeliveryMap = lazy(loadLeafletMap);
  MapboxDeliveryMap = lazy(loadMapboxMap);
}

/*
 * O MOTOR DO MAPA SEM ESCADA (18/10/2026).
 *
 * O QUE ESPERAVA. O chunk do motor so era pedido quando o `lazy` renderizava
 * (dados da Central na mao), e o SDK do Mapbox (1,5 MB) so quando o motor ja
 * tinha baixado, renderizado e rodado o effect: dados -> chunk -> SDK -> estilo,
 * um degrau de cada vez. No build de producao, com CPU 4x mais lenta e rede de
 * celular, o SDK saia segundos depois da doca pronta
 * (`scripts/bench-delivery-mapbox-load.mjs`).
 *
 * O QUE FAZ. Assim que a tela sabe que vai usar o Mapbox, pede o chunk do
 * motor e faz o preload do SDK e do CSS EM PARALELO (`preloadMapboxGl` nao
 * executa nada: o `<script>` do carregador continua sendo quem executa). E na
 * VOLTA a tela (o operador abre Rotas todo dia) nem espera os dados: o
 * aparelho lembra que esta loja usa o Mapbox (`MAPBOX_HINT_KEY`, so um "1",
 * nunca o token) e aquece na montagem. Uma loja que perdeu o token baixa o
 * SDK uma vez a toa e a lembranca se apaga na primeira resposta.
 */
const MAPBOX_HINT_KEY = "rd-map-engine-mapbox";
function warmMapboxEngine() {
  if (mapboxEngineWarm) return;
  // O carregador vem por import() (o mesmo chunk que o motor ja pede):
  // estatico, pesaria tambem na loja que so usa o Leaflet, e a rota de
  // Entregas mora no teto do orcamento. A falha aqui e muda: o `lazy` pede o
  // MESMO import e cai na fronteira do motor, que sabe tentar de novo.
  mapboxEngineWarm = Promise.all([
    import("../../lib/mapbox-gl-loader").then((loader) =>
      loader.preloadMapboxGl(),
    ),
    loadMapboxMap(),
  ]).catch(() => (mapboxEngineWarm = null));
}
/** A lembranca do aparelho: sem argumento le; `true` grava, `false` apaga. */
function mapboxHint(usesMapbox?: boolean): boolean {
  try {
    const storage = window.localStorage;
    if (usesMapbox === undefined)
      return storage.getItem(MAPBOX_HINT_KEY) === "1";
    if (usesMapbox) storage.setItem(MAPBOX_HINT_KEY, "1");
    else storage.removeItem(MAPBOX_HINT_KEY);
  } catch {
    // Armazenamento bloqueado: so deixa de aquecer antes dos dados.
  }
  return false;
}

/*
 * SEM MAPA, A CENTRAL CONTINUA (P40, 27/09/2026).
 *
 * Com o chunk do motor bloqueado (`capture-delivery-evidence.mjs`, caso
 * "mapa indisponivel"), a rejeicao do `lazy` subia ate a fronteira da
 * APLICACAO e a Central inteira virava a tela de "modo seguro": a doca, a fila
 * e o Recolher sumiam junto com o mapa. Esta fronteira segura so o motor: o
 * lugar do mapa diz que ele esta indisponivel, a doca segue pela lista, e a
 * falha vai para a mesma telemetria da fronteira global.
 */
class DeliveryChunkBoundary extends Component<
  {
    children: ReactNode;
    renderFailure: (retry: () => void, failures: number) => ReactNode;
    /** Sem motor nenhum na tela (V3-PER08): o selo "simplificado" cala. */
    onDown?: (down: boolean) => void;
    surface: string;
    reload: (error: unknown) => void;
  },
  { failed: boolean; attempt: number; failures: number }
> {
  state = { failed: false, attempt: 0, failures: 0 };
  private failure: unknown;
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown, _info: ErrorInfo) {
    this.failure = error;
    reportClientError(error, this.props.surface);
    this.setState((state) => ({ failures: state.failures + 1 }));
    this.props.onDown?.(true);
  }
  /*
   * A nova tentativa recria o `lazy`, e isso basta onde o navegador nao guarda
   * a falha. O Chromium GUARDA: medido em 27/09/2026, depois de desbloquear o
   * chunk o mesmo `import()` continua rejeitando, e so outro endereco carrega.
   * Por isso a segunda falha oferece "Recarregar a tela" — a unica volta
   * confiavel —, sem recarregar por conta propria: o operador decide.
   */
  private retry = () => {
    this.props.reload(this.failure);
    this.props.onDown?.(false);
    this.setState((state) => ({ failed: false, attempt: state.attempt + 1 }));
  };
  render() {
    if (this.state.failed)
      return this.props.renderFailure(this.retry, this.state.failures);
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}
// The planner is requested with the route options, only after a dispatch gesture.
// Queue, map and queries stay in the route; a loading panel remains cancellable.
const RoutePlannerPanel = retryableLazyComponent(() =>
  import("./RoutePlannerPanel").then((module) => ({
    default: module.RoutePlannerPanel,
  })),
);

// Keep team management and partner logistics out of the map's initial transfer.
const CourierOperationsModal = retryableLazyComponent(
  withLocalePart("deliveryOnDemand", () =>
    import("./CourierOperationsModal").then((module) => ({
      default: module.CourierOperationsModal,
    })),
  ),
);
// O texto do painel e uma parte propria do catalogo (`ifoodDriver`), que chega
// junto com este chunk: nem o codigo nem as frases viajam na abertura da rota.
const IfoodDriverModal = retryableLazyComponent(
  withLocalePart("ifoodDriver", () =>
    import("./IfoodDriverModal").then((module) => ({
      default: module.IfoodDriverModal,
    })),
  ),
);
/*
 * O CARTAO DE CORRIDA E O INSPETOR FICAM FORA DA TRANSFERENCIA INICIAL
 * (26/09/2026). A rota de entregas ja encostava no teto de 400 KiB de script
 * (check-web-bundle-budget.mjs); a vista de casa e "Saidas", que nao desenha
 * corrida nenhuma, e o inspetor so existe depois de um toque. O chunk chega na
 * primeira troca para "Na rua"/"Recolher" — com o esqueleto da lista no lugar,
 * nunca uma lista vazia fingindo "nenhuma corrida".
 */
// O texto do replanejamento (`deliveryRun`, Entregas V3 5.6) chega com o
// cartao e com o inspetor: o chip, o "Revisar a corrida" e a linha "Rota
// publicada" moram neles. O das ocorrencias (`deliveryIncident`, 4.8) tambem:
// os chips, as linhas do Recolher e os fatos da parada.
const RunCard = retryableLazyComponent(
  withLocalePart(["deliveryRun", "deliveryIncident"], () =>
    import("./RunCard").then((module) => ({ default: module.RunCard })),
  ),
);
// O recibo e o historico de corridas (Entregas V3 6.3) chegam com o
// inspetor, junto com o texto deles (`runReceipt`).
const RunInspector = retryableLazyComponent(
  withLocalePart(["runReceipt", "deliveryRun", "deliveryIncident"], () =>
    import("./RunInspector").then((module) => ({
      default: module.RunInspector,
    })),
  ),
);

/*
 * A SINAPSE NA DOCA (26/09/2026): o cartao "Sair agora com X · N pedidos" da
 * vista "Saidas" chega por import() pelo mesmo motivo dos de cima — a rota
 * esta a 2 KiB do teto de script, e o cartao so existe em ASSIST. Desde 8.2
 * (28/09/2026) ele so e MONTADO quando o instantaneo diz `sinapse.mode`
 * ASSIST: em OBSERVE nem o chunk nem a consulta saem. O texto dele e a parte
 * `sinapse` do catalogo, que chega junto com o chunk.
 */
const SinapseDepartureCard = retryableLazyComponent(
  withLocalePart("sinapse", () =>
    import("./SinapseDepartureCard").then((module) => ({
      default: module.SinapseDepartureCard,
    })),
  ),
);
/*
 * O BOTAO "MANDAR PELO WHATSAPP" DA FAIXA "SAIU" TAMBEM E SOB DEMANDA
 * (27/09/2026). A faixa so nasce depois de um despacho, e o modulo
 * `CourierLinkActions` (~3 KiB comprimidos) ja e um chunk proprio por causa
 * do `CourierOperationsModal`, que e lazy e importa o `CourierLinkCard` dele:
 * os dois imports dinamicos dividem o MESMO chunk. O fallback e o botao
 * desativado com a mesma classe, o mesmo icone e o mesmo rotulo — a faixa nao
 * muda de tamanho quando o chunk chega.
 */
// O acerto na porta (baixa de excecao) chega no clique: fora do fecho estatico
// da rota (Entregas V3 5.4).
const DeliverySettlementModal = retryableLazyComponent(() =>
  import("./DeliverySettlementModal").then((module) => ({
    default: module.DeliverySettlementModal,
  })),
);
const CourierLinkSendButton = retryableLazyComponent(() =>
  import("./CourierLinkActions").then((module) => ({
    default: module.CourierLinkSendButton,
  })),
);
/*
 * O ENSAIO DE ROTA ("daqui ate onde?") so existe depois de um endereco
 * escolhido na busca da Ilha: o painel chega por import() nessa hora, com a
 * parte `deliveryOnDemand` do catalogo (28/09/2026, o corte previsto em
 * `inc5-replanejamento-mapa.md` §7), e a consulta ja esta em voo enquanto o
 * chunk chega. A linha do repasse (`RouteSimulationPay`) fica na rota: o
 * cabecalho dela conta por que.
 */
const RouteSimulationPanel = retryableLazyComponent(
  withLocalePart("deliveryOnDemand", () =>
    import("./RouteSimulationPanel").then((module) => ({
      default: module.RouteSimulationPanel,
    })),
  ),
);
/*
 * A RECUSA DO DESPACHO PELA CORRIDA ANTERIOR (Entregas V3, 5.6, V2-C07) so
 * existe depois de um 409 do servidor: a confirmacao de presenca e o "ainda
 * na rua" chegam por import() NESSA hora, com a parte `deliveryOnDemand` do
 * catalogo, e nunca entram no fecho estatico da rota (que estava a 0,75 KiB
 * do teto de script). Sem `lazy`/Suspense de proposito: o `onError` espera o
 * modulo, e se ele nao chegar o toast diz a frase do servidor — que ja aponta
 * o Recolher. Um chunk que falha nao derruba a Central.
 */
const DISPATCH_REFUSAL = /^DELIVERY_COURIER_(PRESENCE_REQUIRED|RUN_ACTIVE)$/;
const loadDispatchPresence = withLocalePart(
  "deliveryOnDemand",
  () => import("./DispatchPresenceConfirm"),
);
import "./delivery-v2.css";
import "./delivery-workspace.css";
import "./delivery-map-motion.css";
import "./delivery-flow.css";
import { courierPayReady } from "./courier-pay-view.js";
import { RouteSimulationPay } from "./RouteSimulationPay";

/**
 * ROTAS & ENTREGAS — mapa operacional e doca contextual.
 *
 * O mapa vivo ocupa a pagina inteira sob a barra do app; tudo o mais flutua
 * sobre ele: filtros, fila e equipe ficam na doca; camadas, perspectiva,
 * aparencia e legenda aparecem nas opcoes do mapa. A composicao mudou; a
 * LOGICA nao: atribuir, trocar, tirar, despachar, entregar, devolver e
 * desistir sao as mesmas mutacoes, com os mesmos guardas de permissao e o
 * mesmo `onError`.
 *
 * O mapa continua sendo roteamento de rua real (OSRM, vindo do backend), com
 * um veiculo andando pela geometria como um TIMER (posicao = tempo decorrido
 * desde que saiu / ETA), tracado percorrido vs restante, prazo em contagem
 * regressiva e confirmacao de chegada. Nao e GPS do entregador — e uma
 * simulacao honesta do tempo prometido, computada do dispatchedAt persistido.
 *
 * DOIS MOTORES, uma so tela: Mapbox GL v3 e preferido; Leaflet + OSM e
 * carregado em chunk separado apenas quando necessario. A simulacao e o
 * relogio da lista seguem a mesma base de tempo sincronizada com o servidor.
 *
 * F13(a) — O MOTOR CAI PARA O LEAFLET, NAO PARA UMA TELA CINZA. Com token e a
 * CDN da Mapbox inacessivel, o filho avisa por `onFail` e `mapboxFailed`
 * troca o motor UMA vez, com selo visivel; a volta e acao explicita.
 *
 * NADA AQUI E INVENTADO: cada dado desenhado vem do DTO do snapshot
 * (`api.deliveryMapSnapshot`) — contagens de `stats`, dinheiro parado de
 * `stats.pendingValueCents`, distancia de `distanceMeters`, espera de
 * `placedAt`, "saiu ha" de `dispatchedAt`, ETA e progresso de
 * `routeDurationSec` + `dispatchedAt`. O que o servidor nao da (hora da
 * ultima saida, ETA absoluto) nao e desenhado.
 */

export const RoutesDeliveries = memo(function RoutesDeliveries({
  token,
  realtimeActive,
  permissions,
  focusedIncident,
  focusedDeliveryId,
  onRemoteStateChange,
}: {
  token: string | null;
  realtimeActive?: boolean;
  permissions: readonly string[];
  /** A ocorrencia que o alerta abriu (Entregas V3 4.8, AlertTarget `delivery`). */
  focusedIncident?: string | null;
  /** Explicit source from a handoff, separate from an incident identifier. */
  focusedDeliveryId?: string | null;
  onRemoteStateChange?: (
    state: RemoteDataState | null,
    updatedAt: number,
  ) => void;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  // Geometria privada pertence a esta credencial e a esta montagem. A troca
  // de sessao nao reutiliza o cache nem aceita a hidratacao que ficou em voo.
  const readMapSnapshot = useMemo(
    () => (token ? mapSnapshotReader() : null),
    [token],
  );
  useEffect(() => () => readMapSnapshot?.clear(), [readMapSnapshot]);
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
  /**
   * A ficha que o dialogo abre JA ABERTA — o caminho do "sem telefone".
   *
   * Sem telefone nao ha `wa.me` possivel, e o botao passa a dizer isso e a
   * levar ao cadastro daquela pessoa. Cair no formulario vazio faria o
   * operador procurar o nome numa lista que ele acabou de apontar.
   */
  const [courierModalFocusId, setCourierModalFocusId] = useState<string | null>(
    null,
  );
  /**
   * O ENTREGADOR QUE ACABOU DE SAIR, para mandar o link na hora.
   *
   * Despachar e o momento em que a pessoa poe o capacete: e ali que o link
   * precisa chegar no celular dela.
   *
   * ESTE DOCBLOCO JA MENTIU. Ate 19/09/2026 ele dizia que a faixa fechava
   * "quando o link e mandado", e nada no codigo fazia isso: ela so morria no
   * X, no atalho para o cadastro, ou quando outro despacho reescrevia o id.
   * Uma faixa de vidro com desfoque, 63px de altura e ~520px de largura
   * ficava sobre o mapa ate alguem repara-la. Agora as quatro saidas sao
   * reais e estao listadas aqui:
   *
   *   1. o X;
   *   2. o atalho para o cadastro do entregador;
   *   3. o LINK MANDADO — o efeito abaixo observa `courierLink.issued` e
   *      fecha sozinho, que e o que este texto ja prometia;
   *   4. os 30 SEGUNDOS pedidos pelo dono — com uma condicao, escrita no
   *      efeito: so para quem tem outro caminho ate o botao.
   */
  const [dispatchedCourierId, setDispatchedCourierId] = useState<string | null>(
    null,
  );
  /**
   * O RELOGIO DA FAIXA PAUSA DEBAIXO DO MOUSE, e isso nao e capricho: aviso
   * que evapora no meio da leitura e pior que aviso que fica. Foco de teclado
   * conta como leitura pelo mesmo motivo.
   */
  const [linkPromptPaused, setLinkPromptPaused] = useState(false);
  const linkPromptLeftMs = useRef(LINK_PROMPT_MS);
  const [routePlanningId, setRoutePlanningId] = useState<string | null>(null);
  const plannerTriggerRef = useRef<HTMLElement | null>(null);
  /** A recusa do ultimo despacho: o MESMO pedido (entrega e rota) e a tela. */
  const [dispatchRefusal, setDispatchRefusal] =
    useState<DispatchRefusal | null>(null);
  /**
   * A composicao mudou entre a tela e o clique (5.6, V2-U05): a frase do
   * servidor fica no planejador ate o proximo gesto, com a lista ja relida.
   */
  const [compositionNotice, setCompositionNotice] = useState<{
    id: string;
    text: string;
  } | null>(null);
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
  const [showZones, setShowZones] = useState(false);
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
   *
   * "PENDENTES" E A VISTA DE CASA (o estado aprovado no mockup): pressionada
   * ao carregar, mostra a fila de saida (pendentes e atribuidas) E o fio
   * "Em rota" abaixo. "Em rota" e "Entregues" recortam. Sempre ha uma aba
   * pressionada, como num tablist: pressionar de novo a que ja esta volta
   * para casa.
   */
  const [statusFilter, setStatusFilter] =
    useState<DeliveryStatusFilter>("PENDING");
  /*
   * O INSPETOR DA CORRIDA (26/09/2026): UM painel, aberto no contexto de um
   * cartao, nunca modal sobre modal — com a corrida, o recibo dela ou o
   * historico de corridas (`InspectorView`). O botao que o abriu fica
   * guardado para o foco voltar a ele ao fechar.
   */
  const [inspector, setInspector] = useState<InspectorView | null>(null);
  const inspectorTriggerRef = useRef<HTMLElement | null>(null);
  /*
   * A ABA "SAIDAS" COMO PORTO DO FOCO: quando o cartao da Sinapse some depois
   * de respondido com o foco dentro dele, o foco volta para a aba da vista em
   * que o cartao vivia — um elemento estavel da doca, nunca o `body`.
   */
  const pendingTabRef = useRef<HTMLButtonElement | null>(null);
  /*
   * O ESTADO DO RECOLHIMENTO, POR CORRIDA. Bloqueia SO os comandos daquela
   * corrida; o resto da doca segue operavel. Nenhum estado de sucesso nasce
   * aqui antes da resposta do servidor (`collectMut.onSuccess`).
   */
  const [collectStates, setCollectStates] = useState<
    Record<string, RunCollectUiState>
  >({});
  const setCollectState = useCallback(
    (runId: string, state: RunCollectUiState) =>
      setCollectStates((current) => ({ ...current, [runId]: state })),
    [],
  );
  /*
   * "Recolhidas nesta sessao" SAIU (Entregas V3 6.3): a lista vivia so na
   * memoria da tela e sumia no reload. O caminho ate o recibo de uma corrida
   * que ja saiu da doca e o "Historico de corridas" (cabecalho de Recolher e
   * de Entregues), lido do servidor.
   */
  /*
   * ANCORAGEM: enquanto o ponteiro esta apertado sobre a doca, a lista nao
   * reordena debaixo do dedo (com selecao ou inspetor aberto tambem nao). O
   * `pointerup` e ouvido na janela porque o dedo pode soltar fora da doca.
   */
  /*
   * O DEDO SO VIRA ESTADO QUANDO MUDA A ORDEM (19/10/2026). Com uma parada
   * selecionada ou o inspetor aberto a lista ja esta congelada, e o par
   * `pointerdown`/`pointerup` so re-renderizava a Central inteira duas vezes
   * antes do clique (medido: 3 renders por toque num cartao, 1 deles util).
   * O dedo apertado fica num ref; vira estado quando e ele que segura a
   * ordem — no toque sem selecao, ou quando a selecao sai com o dedo ainda
   * apertado (efeito de layout abaixo, antes da pintura).
   */
  const [pointerActive, setPointerActive] = useState(false);
  const pointerHeld = useRef<(() => void) | null>(null);
  const frozenBySelection = selectedId !== null || inspector !== null;
  const frozenBySelectionRef = useRef(frozenBySelection);
  useLayoutEffect(() => {
    frozenBySelectionRef.current = frozenBySelection;
    if (!frozenBySelection && pointerHeld.current) setPointerActive(true);
  }, [frozenBySelection]);
  const holdPointer = useCallback(() => {
    if (pointerHeld.current) return;
    const release = () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      pointerHeld.current = null;
      setPointerActive(false);
    };
    pointerHeld.current = release;
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    if (!frozenBySelectionRef.current) setPointerActive(true);
  }, []);
  useEffect(
    () => () => {
      const release = pointerHeld.current;
      if (!release) return;
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      pointerHeld.current = null;
    },
    [],
  );
  /*
   * QUALIDADE DO MAPA, POR APARELHO. Preferencia LOCAL (nao e regra de
   * negocio): um tablet fraco escolhe "Leve" uma vez e o motor le daqui. O
   * modo EFETIVO volta do motor (`onEffectiveQualityChange`) e so e mostrado
   * quando o automatico caiu para "leve" — o operador precisa saber por que o
   * mapa esta mais simples.
   */
  const [mapQuality, setMapQuality] = useState<MapQualityMode>(() => {
    try {
      const stored = window.localStorage.getItem("rd-map-quality");
      return stored === "full" || stored === "lite" ? stored : "auto";
    } catch {
      return "auto";
    }
  });
  const changeMapQuality = (mode: MapQualityMode) => {
    setMapQuality(mode);
    try {
      window.localStorage.setItem("rd-map-quality", mode);
    } catch {
      // storage cheio/bloqueado: preferencia so nao persiste.
    }
  };
  const [effectiveQuality, setEffectiveQuality] = useState<{
    mode: "full" | "lite";
    reason: string;
  } | null>(null);
  const onEffectiveQualityChange = useCallback(
    (mode: "full" | "lite", reason: string) =>
      setEffectiveQuality((current) =>
        current?.mode === mode && current.reason === reason
          ? current
          : { mode, reason },
      ),
    [],
  );
  /*
   * O ESTADO DA CONEXAO EM TEMPO REAL, para a doca dizer quando os dados
   * podem estar velhos. `useContext` direto, e nao `useRealtimeConnection`,
   * porque o hook lanca sem provedor e esta tela tambem monta em harness sem
   * ele: sem provedor, a conexao e "desconhecida" e so a idade do snapshot
   * fala.
   */
  const realtime = useContext(RealtimeConnectionContext);
  const panelRef = useRef<HTMLElement | null>(null);
  const mapOptionsRef = useRef<HTMLDetailsElement | null>(null);
  const revealPending = useRef<string | null>(null);
  const [revealRequest, setRevealRequest] = useState(0);
  /*
   * NO CELULAR O DOCK E UMA FOLHA INFERIOR com alca: fechada mostra as abas e
   * a contagem; aberta (~70 % da altura) mostra a fila inteira. No largo o
   * atributo nao muda nada — a folha e o dock de 380px de sempre.
   */
  const [dockOpen, setDockOpen] = useState(false);
  /*
   * ATALHO "/" foca a busca (o `kbd` da pilula diz isso). So fora de campos
   * de texto e so sem dialogo aberto — o ciclo de vida dos dialogos marca a
   * raiz com `data-overlay-open` enquanto uma camada esta por cima.
   */
  const searchRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    let quadroDoFoco: number | null = null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
        return;
      if (document.documentElement.dataset.overlayOpen !== undefined) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      event.preventDefault();
      /*
       * O FOCO SAI DE DENTRO DO EVENTO (18/09/2026).
       *
       * Focar o campo DURANTE o `keydown` faz a insercao do caractere ser
       * avaliada contra o elemento recem-focado, e o `preventDefault()` acima
       * — registrado quando o alvo ainda era outro — nao a impede em todos os
       * motores. Era metade da foto do dono: a barra virava texto DENTRO da
       * busca, a consulta virava "/", nada casava, e a fila de sete entregas
       * sumia atras de "Nenhuma entrega com esse filtro".
       *
       * No quadro seguinte o evento ja acabou e nao ha caractere nenhum para
       * pousar. O atraso e imperceptivel para um foco, e e o mesmo
       * `requestAnimationFrame` que a casca ja usa para focar o main na troca
       * de secao.
       */
      quadroDoFoco = window.requestAnimationFrame(() => {
        searchRef.current?.focus();
      });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // Desmontar com um quadro pendente focaria um campo que ja saiu da
      // arvore — e roubaria o foco de quem herdou a tela.
      if (quadroDoFoco !== null) window.cancelAnimationFrame(quadroDoFoco);
    };
  }, []);
  /*
   * A troca de aba REMONTA as faixas (key por filtro em DeliveryLists) e os
   * cartoes chegam em cascata, 40 ms entre vizinhos — o movimento do mockup.
   * A transicao de vista (`withQueueTransition`) fica para o filtro por
   * entregador, em que os cartoes que permanecem deslizam para o lugar.
   */
  // A troca de aba e uma TRANSICAO (04/10/2026): remontar as faixas da doca
  // segurava o toque 100-200 ms no Mac Intel emulado (CPU 4x) antes do
  // proximo quadro. A brasa da aba acende na hora; a lista vem em seguida.
  const toggleStatusFilter = (status: DeliveryStatusFilter) => {
    const next = statusFilter === status ? "PENDING" : status;
    startTransition(() => {
      if (next === "DELIVERED") setShowDelivered(true);
      setStatusFilter(next);
      // Na folha fechada (estreito, V3-UX10) a etapa tocada abre a lista
      // dela; no largo `dockOpen` nao muda nada.
      setDockOpen(true);
    });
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
  /*
   * NENHUM MOTOR NA TELA (Entregas V3, incremento 7 — V3-PER08): o Mapbox
   * desistiu E o Leaflet nao carregou. O lugar do mapa ja diz "indisponivel";
   * o selo "Mapa simplificado" afirmaria um mapa que nao existe.
   */
  const [mapDown, setMapDown] = useState(false);
  // Tipo de mapa funcional (operacional/foco/satelite), lembrado por operador.
  const [mapKind, setMapKind] = useState<MapKind>(() => {
    try {
      const stored = window.localStorage.getItem("rd-map-kind");
      return stored === "focus" ||
        stored === "satellite" ||
        stored === "operational"
        ? stored
        : "focus";
    } catch {
      return "focus";
    }
  });
  const changeMapKind = (kind: MapKind) => {
    setMapKind(kind);
    try {
      window.localStorage.setItem("rd-map-kind", kind);
    } catch {
      // storage cheio/bloqueado: preferencia so nao persiste.
    }
  };
  const [perspective, setPerspective] = useState<"flat" | "tilted">(() => {
    try {
      return window.localStorage.getItem("rd-map-perspective") === "tilted"
        ? "tilted"
        : "flat";
    } catch {
      return "flat";
    }
  });
  const changePerspective = (value: "flat" | "tilted") => {
    setPerspective(value);
    try {
      window.localStorage.setItem("rd-map-perspective", value);
    } catch {
      // A preferencia continua disponivel nesta sessao.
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
  /*
   * LIBERAR A ENTREGA SEM O CODIGO DA PORTA tem permissao PROPRIA, e nao herda
   * de `delivery.cancel`: o controlador escreve a razao — "cancelar MATA a
   * entrega e perde a venda; liberar deixa ela SEGUIR sem a prova de que o
   * motoboy chegou". Sao decisoes de sinais opostos. Sem a chave, a acao NAO
   * nasce: um botao que volta 403 e pior do que nenhum, porque o operador do
   * outro lado esta com o motoboy na linha, parado na porta.
   */
  const canWaiveCode = permissions.includes("delivery.code.waive");
  const canConfirmReturn = permissions.includes("delivery.return");
  /*
   * RECOLHER A CORRIDA exige as DUAS permissoes que o comando substitui: a da
   * baixa (dinheiro) e a do retorno (presenca). O servidor cobra as duas; sem
   * uma delas o botao nao nasce — nada de 403 previsivel.
   */
  const canCollect = canDeliver && canConfirmReturn;
  const canManageCouriers = permissions.includes("delivery.courier.manage");
  // Sob Demanda escreve no parceiro (cotar, chamar e cancelar entregador) — o
  // backend cobra 'delivery.manage' nas quatro rotas de /channel-shipping.
  // Oferecer o botao sem ela seria vender um clique que volta 403.
  const canCallIfoodDriver = permissions.includes("delivery.manage");
  /*
   * O ENSAIO DE ROTA gasta geocodificador E roteirizador, os dois cobrados por
   * chamada. A mesma permissao que deixa criar entrega, porque e a mesma
   * conta: `POST /delivery/quote` ja exige `delivery.create` no servidor, e
   * oferecer o botao sem ela venderia um clique que volta 403.
   */
  const canQuote = permissions.includes("delivery.create");
  /**
   * O TEXTO DA BUSCA, ATRASADO — e a unica coisa que vai para a rede.
   *
   * `query` muda a cada tecla e filtra a fila de graca. Este espelho corre
   * 320 ms atras dele e e o que a busca de endereco consome: sem ele,
   * "rua sao bento 400" seriam DEZENOVE chamadas pagas, cada uma com duas
   * leituras de banco antes do cache. Com ele, quatro ou cinco.
   */
  const [queryAtrasada, setQueryAtrasada] = useState("");
  /**
   * A ILHA ESTA COM O FOCO DENTRO?
   *
   * Estado e nao `:focus-within` no CSS: a regra que abre a Ilha so muda
   * LARGURA, e o contrato `o-foco-e-um-anel-so` cobra que toda regra que
   * menciona foco MARQUE o foco com `outline`. Ele esta certo — e a saida
   * barata e o React, que ja sabe do foco de graca.
   */
  const [ilhaComFoco, setIlhaComFoco] = useState(false);
  /** Qual candidato da lista ele escolheu — so entao a rota e cotada. */
  const [simPick, setSimPick] = useState<AddressCandidate | null>(null);
  useEffect(() => {
    if (!canDispatch) setRoutePlanningId(null);
    if (!canDeliver) setSettlementId(null);
    if (!canCallIfoodDriver) setIfoodDriverId(null);
    if (!canManageCouriers && courierModal === "team") setCourierModal(null);
    // Perdeu a permissao com o ensaio aberto: ele fecha junto, e a consulta
    // seguinte nao sai porque `enabled` le a mesma variavel.
    if (!canQuote) setSimPick(null);
  }, [
    canCallIfoodDriver,
    canDeliver,
    canDispatch,
    canManageCouriers,
    canQuote,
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
  /*
   * A CALHA DA BARRA DE ROLAGEM SAI POR ATRIBUTO NO ELEMENTO html (27/09/2026).
   *
   * Era `html:has([data-ui-version="2"] .rd-page)` na folha. Um `:has()` no
   * elemento raiz com argumento de descendente faz o Chromium reavalia-lo a
   * cada no inserido na pagina — e o recalculo cai no DOCUMENTO INTEIRO: no
   * perfil pico, abrir o planejador de rota custava dois recalculos de
   * ~5.900 elementos (264 e 160 ms), medidos por trace em
   * `bench-delivery-scenarios.mjs`. O atributo vale o mesmo (so esta rota,
   * so montada, so na UI 2) e nao observa a arvore.
   */
  const pageRef = useRef<HTMLDivElement>(null);
  const hasToken = Boolean(token);
  // A calha e medida ANTES de sair (o efeito de baixo a tira): a barra do topo
  // soma essa largura a direita e os botoes nao pulam ao entrar aqui.
  useLayoutEffect(() => {
    if (!hasToken) return;
    if (!pageRef.current?.closest('[data-ui-version="2"]')) return;
    return publishGutterCompensation(document.documentElement);
  }, [hasToken]);
  useLayoutEffect(() => {
    if (!hasToken) return;
    if (!pageRef.current?.closest('[data-ui-version="2"]')) return;
    const root = document.documentElement;
    root.dataset.rdPage = "";
    return () => {
      delete root.dataset.rdPage;
    };
  }, [hasToken]);
  // A calha altera a largura util da pagina. Este efeito precisa vir antes
  // de useMapFrame: na montagem e no retorno de Activity/Suspense, suas
  // leituras de layout ja devem encontrar a politica de rolagem desta tela.
  useShellTopbarHeight(pageRef, hasToken);
  const mapFrame = useMapFrame(
    panelRef,
    dockOpen,
    Boolean(token),
    inspector !== null,
  );
  /*
   * O ESPELHO ATRASADO DO CAMPO. A fila filtra na tecla; a rede espera.
   * `trim()` aqui e nao no consumidor: o espaco no fim de "rua sao bento "
   * seria uma chave de cache diferente da mesma busca sem ele.
   */
  useEffect(() => {
    const relogio = window.setTimeout(
      () => setQueryAtrasada(query.trim()),
      SIM_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(relogio);
  }, [query]);

  const overviewQuery = useQuery({
    queryKey: ["delivery", "map-snapshot", showDelivered],
    // P18 (27/09/2026): a resposta e fundida com o cache NA CHEGADA — um poll
    // que saiu antes de um 409/recolhimento nao desfaz a corrida mais nova
    // (`snapshot-monotonic.ts`); sem nada a manter, e o proprio objeto. O
    // cache e lido DEPOIS do await: o que vale e o que ele tem na chegada.
    queryFn: async ({ signal, queryKey }) => {
      if (!readMapSnapshot) throw new Error("Map session unavailable");
      const arrived = await readMapSnapshot(
        (geometry) =>
          api.deliveryMapSnapshot(token as string, {
            includeReturned: showDelivered,
            geometry,
            signal,
          }),
        (refs) => api.deliveryMapGeometry(token as string, refs, signal),
        signal,
      );
      // A perna igual chega com a referencia do cache: o structural sharing
      // nao desce nos vertices (V2-P11, `shareRouteGeometry`). No modo por
      // referencia (V2-P23) a hidratacao ja devolve o mesmo array; no modo
      // inteiro (API antiga, ou referencia perdida) a comparacao e numero a
      // numero.
      const cached = queryClient.getQueryData<DeliveryOverview>(queryKey);
      return monotonicSnapshot(cached, shareRouteGeometry(cached, arrived));
    },
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 20_000,
    refetchIntervalInBackground: false,
    // Toggling returned history must not temporarily remove origin/data and
    // unmount the map while its new snapshot is loading.
    placeholderData: keepPreviousData,
  });
  const data = overviewQuery.data ?? null;
  // The REST snapshot certifies data independently of event connectivity.
  // Reuse its existing polling; reporting must not add a timer to the map.
  const remoteState = deriveRemoteDataState({
    signals: [overviewQuery],
    hasData: data !== null,
    isEmpty: Boolean(
      data && !data.deliveries.length && !data.runs?.length && !data.couriers.length,
    ),
    online,
    staleAfterMs: 2 * 60_000,
  });
  const snapshotUpdatedAt = overviewQuery.dataUpdatedAt;
  useEffect(() => {
    onRemoteStateChange?.(remoteState, snapshotUpdatedAt);
  }, [onRemoteStateChange, remoteState, snapshotUpdatedAt]);
  useEffect(
    () => () => onRemoteStateChange?.(null, 0),
    [onRemoteStateChange],
  );
  /*
   * A PREVIA E DE UM ENDERECO, NAO DE UM ID (C04, 27/09/2026). O endereco da
   * entrega pode mudar com o planejador aberto (cliente corrigiu, loja
   * regeocodificou). Com so o id na chave, a previa velha continuava na tela
   * e "Despachar" mandava o indice escolhido nela — o servidor recalcula a
   * rota e aplicava aquele indice ao caminho NOVO, que o operador nao viu.
   * Com lat/lng na chave, coordenada nova e consulta nova: a previa velha
   * sai (nao ha `placeholderData`), o botao espera as opcoes novas e a
   * escolha volta a primeira.
   */
  const planningPoint = routePlanningId
    ? data?.deliveries.find((delivery) => delivery.id === routePlanningId)
    : undefined;
  const planningLat = planningPoint?.lat ?? null;
  const planningLng = planningPoint?.lng ?? null;
  useEffect(() => setSelectedRouteIndex(0), [planningLat, planningLng]);
  const routeOptionsQuery = useQuery({
    queryKey: [
      "delivery",
      "route-options",
      routePlanningId,
      planningLat,
      planningLng,
    ],
    queryFn: ({ signal }) =>
      api.deliveryRouteOptions(token as string, routePlanningId as string, {
        signal,
      }),
    enabled: Boolean(token && routePlanningId && canDispatch),
    staleTime: 2 * 60_000,
  });

  /*
   * O ENSAIO EM DUAS ETAPAS — e a primeira nao gasta roteirizador.
   *
   * 1) A busca devolve ate cinco enderecos possiveis, ja cercados na regiao da
   *    filial. Quem escolhe e o dono: "Vila Haro" existe em mais de um lugar, e
   *    numa simulacao ele precisa ver QUAL foi cotada.
   * 2) So o candidato escolhido vira cotacao por rua. Cotar os cinco
   *    multiplicaria por cinco uma chamada paga para quatro respostas que
   *    ninguem pediu.
   *
   * AS CHAVES FICAM FORA DA FAMILIA OPERACIONAL de proposito. `["delivery",
   * "map-snapshot"]` e `["delivery", "route-options"]` sao invalidadas a cada
   * despacho que acontece na loja; se o ensaio usasse esse prefixo, cada saida
   * de motoboy recompraria a rota que o dono esta olhando parado na tela.
   */
  /*
   * ENQUANTO SE DIGITA, e nao depois de um clique (19/09/2026).
   *
   * Antes desta frente `enabled` dependia de um estado que so mudava no clique
   * do botao "Simular rota ate aqui" — o clique que o dono recusou. Agora ele
   * depende do texto ATRASADO, e o botao deixou de existir.
   *
   * O servidor foi escrito para isto: cache de 6 h, teto LRU de 2000 chaves,
   * deduplicacao em voo (a tecla seguinte chega antes de a anterior voltar) e
   * tempo limite de 4 s. O que ele NAO tem e cota, e por isso a guarda mora
   * aqui: `pareceEndereco` recusa o codigo do pedido, e o atraso de 320 ms
   * recusa as teclas do meio da palavra.
   */
  const simSearchQuery = useQuery({
    queryKey: ["delivery", "simulation", "candidates", queryAtrasada],
    queryFn: ({ signal }) =>
      api.deliveryAddressSearch(token as string, queryAtrasada, {
        signal,
      }),
    enabled: Boolean(token && canQuote && pareceEndereco(queryAtrasada)),
    staleTime: 5 * 60_000,
  });
  const simQuoteQuery = useQuery({
    queryKey: [
      "delivery",
      "simulation",
      "quote",
      simPick?.id ?? null,
      courierFilter,
    ],
    queryFn: ({ signal }) =>
      api.deliveryQuotePoint(
        token as string,
        // O rotulo COMPLETO do candidato, nao o texto digitado: com lat/lng
        // presentes o servidor nao re-geocodifica e devolve de volta o que
        // recebeu, entao mandar o texto cru faria a tela exibir "rua das
        // flores" onde deveria ler o endereco inteiro que ele escolheu.
        (simPick as AddressCandidate).fullLabel,
        {
          lat: (simPick as AddressCandidate).lat,
          lng: (simPick as AddressCandidate).lng,
        },
        { courierId: courierFilter || undefined, signal },
      ),
    enabled: Boolean(token && simPick && canQuote),
    // Alinhado a validade da rota no servidor: reabrir o mesmo ensaio dentro
    // da janela nao paga de novo.
    staleTime: 3 * 60_000,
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
  // Ver `warmMapboxEngine`: na volta a tela, aquece antes dos dados; na
  // primeira vez, assim que o token chega.
  useEffect(() => {
    if (mapboxHint()) warmMapboxEngine();
  }, []);
  useEffect(() => {
    if (usingMapbox) warmMapboxEngine();
  }, [usingMapbox]);
  const serverUsesMapbox = data ? Boolean(serverMapboxToken) : undefined;
  useEffect(() => {
    if (serverUsesMapbox !== undefined) mapboxHint(serverUsesMapbox);
  }, [serverUsesMapbox]);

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

  /*
   * A FOLHA ABERTA NA RAIZ (V3-UX10): no estreito o launcher da Sinapse
   * flutuava sobre a fila aberta. Mesmo motivo do atributo acima para nao ser
   * `:has()`; a regra que o usa mora no bloco estreito de
   * delivery-workspace.css.
   */
  useLayoutEffect(() => {
    if (!hasToken || !dockOpen) return;
    const root = document.documentElement;
    root.dataset.rdDock = "open";
    return () => {
      delete root.dataset.rdDock;
    };
  }, [hasToken, dockOpen]);
  /*
   * A ROLAGEM DA FILA SOBREVIVE AO PLANEJADOR. Com ele aberto os blocos da
   * fila pulam o conteudo (`content-visibility`, delivery-flow.css) e so o
   * tamanho lembrado segura a altura; onde o navegador nao lembrar, a lista
   * encolheria e a rolagem voltaria ao topo. Guardada ao abrir, devolvida ao
   * fechar.
   */
  const planning = routePlanningId !== null;
  useLayoutEffect(() => {
    if (!planning) return;
    const scroll =
      panelRef.current?.querySelector<HTMLElement>(".rd-dock-scroll") ?? null;
    if (!scroll) return;
    const top = scroll.scrollTop;
    return () => {
      if (scroll.isConnected && scroll.scrollTop !== top)
        scroll.scrollTop = top;
    };
  }, [planning]);
  // Estavel (27/09/2026): recriada a cada render, ela mudava a identidade de
  // `confirmRunAfterUncertainty` -> `confirmAgain` -> `onConfirmAgain`, e
  // TODO `RunCard` (memo) renderizava de novo a cada render da Central — o
  // aviso `react-hooks/exhaustive-deps` desta linha. No perfil pico, um toque
  // em Recolher custava ~180-290 ms ate o quadro seguinte por causa disso.
  const invalidate = useCallback(
    () => invalidateDeliveryQueries(queryClient),
    [queryClient],
  );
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
  /*
   * LIBERAR A PARADA QUE ESPERA CODIGO — a unica saida da entrega presa na rua.
   *
   * O codigo da porta so tem dois desfechos: o motoboy acerta o numero que o
   * cliente le no rastreio, ou a loja libera. Quando o cliente nao chega ao
   * numero (celular sem bateria, pedido feito por outra pessoa) ou quando as
   * tentativas acabam, esta e a unica porta — e ela e um ATO REGISTRADO, com
   * dono, hora e motivo, nao um codigo que cede sozinho.
   *
   * A VERSAO NAO VAI MAIS JUNTO (19/09/2026). Ela existia so para amarrar uma
   * chave de idempotencia estavel, e essa chave machucava mais do que curava:
   * o kernel fecha a impressao digital sobre o CORPO, e o corpo daqui e um
   * motivo escrito a mao. Quem liberava com "Cliente sem bateria", perdia a
   * resposta num timeout e voltava escrevendo "sem bateria" mandava a mesma
   * chave com corpo diferente e recebia um conflito mudo, com a entrega ainda
   * travada na rua. `api.deliveryCodeWaive` conta a historia inteira.
   *
   * O CODIGO NAO PASSA POR AQUI. Quem libera nao digita o numero, nao o le e
   * nao precisa dele: declara que a conferencia nao vai acontecer, e assina.
   */
  const waiveCodeMut = useMutation({
    mutationFn: (v: { id: string; reason: string }) => {
      requireCurrentPermission("delivery.code.waive");
      return api.deliveryCodeWaive(token as string, v.id, v.reason);
    },
    onSuccess: invalidate,
    /*
     * A RECUSA TAMBEM VAI BUSCAR A VERDADE. O 409 mais provavel agora e
     * `DELIVERY_CODE_NOT_PENDING` — alguem ja liberou, ou o motoboy acertou o
     * numero enquanto o modal estava aberto. Avisar e so metade: sem
     * invalidar, a linha continuaria mostrando "espera codigo" e o botao de
     * liberar continuaria aceso sobre uma entrega que nao espera mais nada.
     */
    onError: (error: unknown) => {
      failed("delivery.routes.codeWaiveError")(error);
      void invalidate();
    },
  });
  const dispatchMut = useMutation({
    mutationFn: (value: DispatchIntent) => {
      requireCurrentPermission("delivery.dispatch");
      // Presenca so no gesto de confirmar: o despacho de sempre manda o corpo
      // de sempre, e cada chamada sorteia a propria chave (`apiFetch`). A
      // composicao conferida (V2-U05) viaja nos dois.
      setCompositionNotice(null);
      return value.courierPresent || value.expectedStopIds
        ? api.deliveryDispatch(token as string, value.id, value.routeIndex, {
            courierPresent: value.courierPresent,
            expectedStopIds: value.expectedStopIds,
          })
        : api.deliveryDispatch(token as string, value.id, value.routeIndex);
    },
    onSuccess: (_result, value) => {
      setRoutePlanningId(null);
      /*
       * O LINK DO ENTREGADOR NASCE AQUI (18/09/2026), e nao no cadastro.
       *
       * Quem despacha e quem poe a pessoa na rua; e neste segundo que o
       * portal dela precisa estar no celular. O id sai do snapshot que
       * ACABOU de ser despachado — antes da invalidacao, que e quando a
       * entrega ainda carrega o entregador que a tela mostrou.
       */
      const dispatched = data?.deliveries.find(
        (delivery) => delivery.id === value.id,
      );
      setDispatchedCourierId(dispatched?.courierId ?? null);
      void invalidate();
    },
    onError: (error, value) => {
      const fail = () => failed("delivery.routes.dispatchError")(error);
      /*
       * A SAIDA MUDOU DESDE A CONFERENCIA (5.6, V2-U05): nada foi escrito. O
       * planejador rele a composicao e mostra a frase do servidor; despachar
       * de novo e outro gesto, sobre a lista nova.
       */
      if (serverErrorCode(error) === "DELIVERY_DISPATCH_COMPOSITION_CHANGED") {
        setCompositionNotice({
          id: value.id,
          text: operatorErrorMessage(
            error,
            t,
            t("delivery.routes.dispatchError"),
          ),
        });
        void routeOptionsQuery.refetch();
        return;
      }
      if (!DISPATCH_REFUSAL.test(serverErrorCode(error) ?? "")) return fail();
      loadDispatchPresence().then(
        ({ DispatchPresenceConfirm: View }) =>
          setDispatchRefusal({ value, error, View }),
        fail,
      );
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
  /*
   * A CORRIDA DEVOLVIDA NUM CONFLITO ENTRA NO MESMO CARTAO (26/09/2026).
   *
   * O servidor recusa com 409 e manda `current` — a corrida como ela ESTA.
   * Escrever isso no cache do instantaneo e o que faz o cartao redesenhar na
   * hora com o valor novo, em vez de esperar o refetch (que tambem e pedido)
   * mostrando um numero que o servidor acabou de dizer que nao vale mais.
   */
  const applyRunCurrent = useCallback(
    (current: DeliveryRunDto) => {
      // Mesma regra do poll: uma releitura atrasada nao desfaz versao maior.
      queryClient.setQueriesData<DeliveryOverview>(
        { queryKey: ["delivery", "map-snapshot"] },
        (old) => applyRunToSnapshot(old, current),
      );
    },
    [queryClient],
  );
  /*
   * RECOLHER EM UMA ACAO (26/09/2026): o comando que substitui "Entregar" e
   * "Confirmar retorno" por parada no caminho normal.
   *
   * A CHAVE E DO GESTO (`createRunCollectAttempts`): duplo clique e
   * retentativa depois de timeout carregam a mesma, e so o fechamento do
   * gesto — sucesso ou recusa NOMEADA — a troca. `If-Match` leva a versao
   * que o cartao mostrou; `summaryVersion` no corpo, o resumo que ele mostrou.
   *
   * CADA RECUSA TEM UM CAMINHO NO CARTAO, nenhuma vira modal generico:
   * conflito de versao/resumo redesenha o cartao com `current` e pede outro
   * gesto; paradas pendentes sao listadas; metodo desconhecido pede a
   * resolucao inline; ja recolhida refaz a leitura. Rede/timeout e
   * INCERTEZA: o cartao diz "Confirmando..." e a corrida e relida antes de
   * qualquer novo gesto — a chave continua a mesma para a retentativa.
   *
   * CAIXA FECHADO NAO E ERRO: 200 com `settlement: "PENDING"`. O cartao fica
   * em "Retorno registrado · acerto pendente" com "Acertar agora"; nunca
   * marca como recolhido.
   */
  const collectAttempts = useRef(createRunCollectAttempts()).current;
  /*
   * A BASE QUE CADA GESTO MOSTROU (versao da corrida e `summaryVersion`),
   * guardada no toque e lida na releitura pos-incerteza: a mesma chave so
   * volta a viajar se a base for a mesma (`collectBaseChanged`).
   */
  const collectBases = useRef(new Map<string, CollectShownBase>()).current;
  const collectMut = useMutation({
    mutationFn: (value: { dock: DockRun; body: DeliveryRunCollectBody }) => {
      requireCurrentPermission("delivery.deliver");
      requireCurrentPermission("delivery.return");
      return api.deliveryRunCollect(
        token as string,
        value.dock.id,
        value.body,
        {
          version: value.dock.version,
          idempotencyKey: collectAttempts.key(value.dock.id),
        },
      );
    },
    onSuccess: (result, value) => {
      collectAttempts.settle(value.dock.id);
      if (result.settlement === "PENDING") {
        setCollectState(value.dock.id, {
          status: "pending",
          reason: result.settlementPendingReason,
          receiptId: result.receiptId,
        });
      } else {
        setCollectState(value.dock.id, {
          status: "done",
          receiptId: result.receiptId,
        });
        toast.success(
          t("delivery.collect.doneToast", {
            courier: value.dock.courierName ?? t("delivery.routes.noCourier"),
            code: result.receiptId.slice(-6).toUpperCase(),
          }),
        );
      }
      void invalidate();
    },
    onError: (error: unknown, value) => {
      const failure = collectFailure(error);
      const runId = value.dock.id;
      switch (failure.kind) {
        case "uncertain":
          setCollectState(runId, { status: "confirming" });
          void confirmRunAfterUncertainty(runId);
          return;
        case "versionConflict":
        case "summaryChanged":
          collectAttempts.settle(runId);
          if (failure.current) applyRunCurrent(failure.current);
          setCollectState(runId, { status: "conflict", kind: failure.kind });
          break;
        case "stopsPending":
          collectAttempts.settle(runId);
          setCollectState(runId, {
            status: "stopsPending",
            deliveryIds: failure.deliveryIds,
          });
          break;
        case "paymentUnknown":
          collectAttempts.settle(runId);
          setCollectState(runId, {
            status: "paymentUnknown",
            deliveryIds: failure.deliveryIds,
          });
          break;
        case "alreadyCollected":
          collectAttempts.settle(runId);
          setCollectState(runId, { status: "alreadyCollected" });
          break;
        case "differenceUnresolved":
          collectAttempts.settle(runId);
          setCollectState(runId, { status: "differenceUnresolved" });
          break;
        default:
          collectAttempts.settle(runId);
          setCollectState(runId, {
            status: "failed",
            message: operatorErrorMessage(
              error,
              t,
              t("delivery.collect.error"),
            ),
          });
          failed("delivery.collect.error")(error);
      }
      void invalidate();
    },
  });
  /*
   * DEPOIS DE UM RESULTADO INCERTO A VERDADE E RELIDA DO SERVIDOR. Se a
   * corrida ja tem `collectedAt`, o comando entrou (a resposta e que se
   * perdeu) e o cartao segue para "recolhida" ou "acerto pendente" conforme o
   * servidor gravou — com o recibo que ele gravou, ou sem recibo (`null`),
   * nunca com um id vazio. Se nao tem, o cartao volta a oferecer o botao — com
   * a MESMA chave, porque e o mesmo gesto — SALVO se a base mudou (outra
   * versao ou outro resumo): ai a chave fecha e o cartao pede outro toque,
   * porque repetir a mesma chave sobre outra base e exatamente o que o kernel
   * recusa como fingerprint. Se nem a releitura chega, o cartao diz isso e
   * oferece conferir de novo; nada e afirmado.
   */
  const confirmRunAfterUncertainty = useCallback(
    async (runId: string) => {
      try {
        const run = await api.deliveryRun(token as string, runId);
        applyRunCurrent(run);
        if (run.collectedAt) {
          collectAttempts.settle(runId);
          collectBases.delete(runId);
          if (run.settlementPendingReason) {
            setCollectState(runId, {
              status: "pending",
              reason: run.settlementPendingReason,
              receiptId: run.collectionReceiptId,
            });
          } else {
            /*
             * P18 (27/09/2026): recolhida e acertada, a corrida FECHA e sai
             * de "Recolher" — nenhum instantaneo atrasado a traz de volta.
             * O caminho ate o recibo gravado e o historico de corridas.
             */
            setCollectState(runId, {
              status: "done",
              receiptId: run.collectionReceiptId,
            });
          }
        } else {
          const changed = collectBaseChanged(collectBases.get(runId), run);
          if (changed) {
            collectAttempts.settle(runId);
            collectBases.delete(runId);
            setCollectState(runId, { status: "conflict", kind: changed });
          } else {
            setCollectState(runId, IDLE_COLLECT_STATE);
          }
        }
        void invalidate();
      } catch {
        setCollectState(runId, { status: "uncertain" });
      }
    },
    [
      applyRunCurrent,
      collectAttempts,
      collectBases,
      invalidate,
      setCollectState,
      token,
    ],
  );
  const optimizeMut = useMutation({
    mutationFn: (courierId: string) => {
      requireCurrentPermission("delivery.dispatch");
      return api.deliveryOptimize(token as string, courierId);
    },
    onSuccess: invalidate,
    onError: failed("delivery.routes.optimizeError"),
  });
  /*
   * O PORTAL DO ENTREGADOR e uma decisao do dono, nao uma parede: a capacidade
   * `COURIER_LINK` nasce desligada e as tres rotas do link respondem 404 com
   * ela assim. Oferecer o botao nesse estado seria vender um clique que volta
   * 404 — e `unavailable` aqui e o servidor DIZENDO que esta off, nunca uma
   * resposta antiga nem uma falha do mapa de capacidades.
   */
  const courierLinkPolicy = releaseCapabilityQueryPolicy(
    useEffectiveFeatureFlags(),
    "COURIER_LINK",
  );
  const courierLinkOn = courierLinkPolicy === "mount";
  const courierLink = useCourierLinkSender({
    token: token as string,
    onError: failed("delivery.courierLink.issueError"),
  });
  /*
   * SAIDA 3 DA FAIXA: O LINK FOI MANDADO.
   *
   * `courierLink.issued[id]` so existe depois de o servidor emitir o link
   * daquele entregador — e a prova de que a faixa cumpriu o que veio fazer.
   *
   * `blockedId` SEGURA O FECHAMENTO, e essa guarda e o caso inteiro: quando o
   * navegador bloqueia a janela do WhatsApp, o link existe (foi emitido) mas
   * NAO foi entregue, e o que resta na tela e o `<a>` de resgate dentro da
   * propria faixa. Fechar ali levaria embora a unica forma de abrir a conversa
   * — o link estaria emitido, o entregador sem ele, e ninguem saberia.
   */
  useEffect(() => {
    if (!dispatchedCourierId) return;
    if (courierLink.blockedId === dispatchedCourierId) return;
    if (courierLink.issued[dispatchedCourierId]) setDispatchedCourierId(null);
  }, [courierLink.blockedId, courierLink.issued, dispatchedCourierId]);
  /* Cada saida recomeca o relogio do zero, e sem pausa herdada da anterior. */
  useEffect(() => {
    linkPromptLeftMs.current = LINK_PROMPT_MS;
    setLinkPromptPaused(false);
  }, [dispatchedCourierId]);
  /*
   * SAIDA 4: OS 30 SEGUNDOS — e a condicao que impede que eles tirem uma acao
   * de alguem.
   *
   * `canManageCouriers` NAO esta aqui por permissao de ver a faixa (quem
   * despacha ja a ve). Esta porque o botao "Mandar pelo WhatsApp" so tem UM
   * outro endereco na tela inteira: o cartao do entregador dentro do painel
   * de Entregadores, que exige `delivery.courier.manage`. Para quem tem essa
   * permissao, a faixa e conveniencia e pode evaporar. Para quem NAO tem, ela
   * e o unico caminho ate o link — e um aviso que leva embora a unica forma
   * de fazer uma coisa nao e um aviso, e uma perda. Esse operador fecha no X,
   * quando quiser.
   *
   * O relogio PARA debaixo do mouse e sob foco de teclado, e retoma de onde
   * ficou: `linkPromptLeftMs` guarda o que sobrou, e a limpeza desconta o que
   * ja correu. Sem isso, passar o mouse para ler daria mais 30 segundos
   * inteiros a cada saida do ponteiro.
   */
  useEffect(() => {
    if (!dispatchedCourierId || !canManageCouriers || linkPromptPaused) return;
    const comecou = Date.now();
    const relogio = window.setTimeout(() => {
      setDispatchedCourierId(null);
    }, linkPromptLeftMs.current);
    return () => {
      window.clearTimeout(relogio);
      linkPromptLeftMs.current = Math.max(
        0,
        linkPromptLeftMs.current - (Date.now() - comecou),
      );
    };
  }, [canManageCouriers, dispatchedCourierId, linkPromptPaused]);
  const busy =
    assignMut.isPending ||
    reassignMut.isPending ||
    unassignMut.isPending ||
    dispatchMut.isPending ||
    deliverMut.isPending ||
    returnMut.isPending ||
    optimizeMut.isPending;

  /*
   * Cores dependem da ordem dos entregadores e do tema. Uma batida de GPS
   * troca `couriers`, mas conserva o mesmo Map de cores: recria-lo reiniciava
   * o laco de simulacao do Leaflet. Tema e alteracoes na lista continuam
   * recalculando a paleta; nome, veiculo e posicao chegam pelos dados da frota.
   */
  const themeName = useThemeName();
  const courierColor = useCourierColors(
    data?.couriers ?? EMPTY_COURIERS,
    themeName,
  );

  useEffect(() => clock.setOffset(clockOffsetMs), [clock, clockOffsetMs]);

  const stats = data?.stats;
  const allDeliveries = data?.deliveries ?? EMPTY_DELIVERIES;
  const couriers = useFreshCourierPositions(
    data?.couriers ?? EMPTY_COURIERS,
    clockOffsetMs,
  );
  /*
   * AS CORRIDAS DA DOCA, UMA PROJECAO SO (26/09/2026). `runs[]` do servidor
   * manda; um servidor anterior a esta frente nao o manda (`?? EMPTY_RUNS`) e
   * cada parada na rua vira um solo sem resumo — nunca com zero, nunca
   * reagrupada (D10). Contadores,
   * cartoes e a selecao do mapa leem DAQUI; nao ha segunda definicao de
   * corrida nesta tela.
   */
  const serverRuns = data?.runs ?? EMPTY_RUNS;
  const incidents = data?.incidents;
  const dockRuns = useMemo(
    () => projectDockRuns(allDeliveries, serverRuns, incidents),
    [allDeliveries, serverRuns, incidents],
  );
  const runByStop = useMemo(() => runOfStopIndex(dockRuns), [dockRuns]);
  const couriersById = useMemo(() => courierIndex(couriers), [couriers]);
  /*
   * O POSTO DE CADA PARADA NA CORRIDA (`indexRunStops`, das corridas DO
   * SERVIDOR e da MESMA parada da vez que o mapa desenha), para a linha de
   * parada do inspetor e do historico dizer "2/3" com o entregador. Uma
   * parada sozinha na corrida nao ganha pilula: "1/1" nao responde nada.
   */
  const runStopSlots = useMemo(() => {
    const posts = indexRunStops(serverRuns, allDeliveries);
    const slots = new Map<string, RunStopSlot>();
    for (const delivery of allDeliveries) {
      const post = posts.get(delivery.id);
      if (!post || post.total < 2) continue;
      slots.set(delivery.id, {
        index: post.index,
        total: post.total,
        lead: post.lead,
        courierName: delivery.courierName ?? "",
      });
    }
    return slots;
  }, [allDeliveries, serverRuns]);
  /*
   * A API ESTA FORA DO AR COM DADO VELHO NA TELA: a ultima consulta falhou.
   * A doca continua mostrando o que tem (com a idade dita), mas o cartao nao
   * oferece o recolhimento: um comando que vai falhar antes de sair nao e um
   * comando, e uma resposta que nao vem e pior que uma recusa.
   */
  const apiUnavailable = overviewQuery.isError && data !== null;
  /*
   * A LISTA NAO REORDENA DEBAIXO DA MAO: com um cartao selecionado, o
   * inspetor aberto ou o ponteiro apertado, a ordem congela e o que chegar
   * depois entra no fim, contado ("N novas"), ate o operador soltar.
   * O ref tambem cobre o primeiro render sem selecao: o efeito de layout
   * ainda vai ligar pointerActive, mas a doca nao pode perder a base
   * congelada nesse intervalo e aplicar uma ordem que estava aguardando.
   */
  const anchorFrozen =
    pointerActive ||
    pointerHeld.current !== null ||
    selectedId !== null ||
    inspector !== null;
  const assignableCouriers = useMemo(
    () => couriers.filter((courier) => courier.status !== "OFFLINE"),
    [couriers],
  );
  /*
   * "N na rua · M disponivel": contagem da LISTA INTEIRA de entregadores da
   * filial, que o snapshot traz sem pagina (delivery.service.ts) — nao e
   * contagem de pagina. A ficha pressionada filtra a fila por entregador; o
   * "Otimizar" so aparece para quem esta na rua com entregas ativas.
   */
  const couriersOnStreet = useMemo(
    () => couriers.filter((courier) => courier.status === "ON_ROUTE").length,
    [couriers],
  );
  const couriersAvailable = useMemo(
    () => couriers.filter((courier) => courier.status === "AVAILABLE").length,
    [couriers],
  );
  const filteredCourier =
    couriers.find((courier) => courier.id === courierFilter) ?? null;

  /*
   * O QUE O MAPA DESENHA DO ENSAIO. Memo porque um objeto novo a cada render
   * faria o effect dos dois motores reescrever a fonte GL sem nada ter
   * mudado — e este e o mapa que o dono ja viu travar uma vez.
   *
   * Nasce apenas quando HA candidato escolhido: enquanto ele so digitou, nao
   * existe destino nenhum para marcar. `geometry` viaja como veio do
   * servidor: `null` no caminho degradado, e o mapa desenha so o pino.
   */
  const simQuote = simQuoteQuery.data ?? null;
  const simRoute = useMemo(
    () =>
      simPick && simQuote
        ? {
            lat: simQuote.lat,
            lng: simQuote.lng,
            geometry: simQuote.geometry,
          }
        : null,
    [simPick, simQuote],
  );
  /* Quem acabou de sair, enquanto a faixa de "mandar o link" estiver aberta. */
  const dispatchedCourier =
    couriers.find((courier) => courier.id === dispatchedCourierId) ?? null;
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
            // A corrida e a referencia operacional sao do servidor (5.4).
            runs: serverRuns,
          }
        : null,
    [origin, deliveryConfig, allDeliveries, couriers, serverRuns],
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
  const focusDelivery = useCallback(
    (id: string) => {
      const delivery = allDeliveries.find((item) => item.id === id);
      if (!delivery) return;
      setQuery("");
      setCourierFilter("");
      /*
       * A VISTA CERTA PARA ESTA PARADA (26/09/2026): se ela pertence a uma
       * corrida na rua, a doca abre "Na rua" ou "Recolher" — a MESMA
       * projecao que desenha os cartoes decide, para o pino do mapa nunca
       * apontar para uma vista onde a parada nao esta.
       */
      const run = runByStop.get(id);
      const returned = delivery.status === "DELIVERED" && delivery.returnedAt;
      if (run && run.view !== "closed") {
        setStatusFilter(run.view === "collect" ? "COLLECT" : "DISPATCHED");
      } else {
        setStatusFilter(returned ? "DELIVERED" : "PENDING");
      }
      if (returned) setShowDelivered(true);
      if (window.matchMedia("(max-width: 760px)").matches) setDockOpen(true);
      revealPending.current = id;
      setSelectedId(id);
      setRevealRequest((value) => value + 1);
    },
    [allDeliveries, runByStop],
  );
  const consumedHandoffFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!focusedDeliveryId) {
      consumedHandoffFocus.current = null;
      return;
    }
    if (
      consumedHandoffFocus.current === focusedDeliveryId ||
      !permissionsRef.current.includes("delivery.view") ||
      !allDeliveries.some((item) => item.id === focusedDeliveryId)
    )
      return;
    consumedHandoffFocus.current = focusedDeliveryId;
    focusDelivery(focusedDeliveryId);
  }, [focusedDeliveryId, allDeliveries, focusDelivery]);

  useEffect(() => {
    if (!revealRequest || !selectedId || revealPending.current !== selectedId)
      return;
    if (!allDeliveries.some((delivery) => delivery.id === selectedId)) {
      revealPending.current = null;
      return;
    }
    let observer: MutationObserver | null = null;
    let cancelled = false;
    const cancelEvents = ["pointerdown", "keydown", "click", "input", "change"];
    const dispose = () => {
      cancelled = true;
      observer?.disconnect();
      for (const type of cancelEvents)
        document.removeEventListener(type, cancel, true);
    };
    const cancel = () => {
      if (revealPending.current === selectedId) revealPending.current = null;
      dispose();
    };
    const reveal = () => {
      if (cancelled || revealPending.current !== selectedId) {
        dispose();
        return false;
      }
      const panel = panelRef.current;
      /*
       * A parada pode ser uma LINHA (fila, historico) ou um NO da linha de
       * uma corrida (`data-stop-id`, RunLine): no segundo caso quem rola e
       * recebe o foco e o CARTAO da corrida, que e a unidade da vista.
       */
      const row =
        panel?.querySelector<HTMLElement>(
          `[data-delivery-id="${CSS.escape(selectedId)}"]`,
        ) ??
        panel
          ?.querySelector<HTMLElement>(
            `[data-stop-id="${CSS.escape(selectedId)}"]`,
          )
          ?.closest<HTMLElement>(".rd-run-card") ??
        null;
      const scroll = panel?.querySelector<HTMLElement>(".rd-dock-scroll");
      if (!row || row.hidden || !scroll) return false;
      revealPending.current = null;
      const rowRect = row.getBoundingClientRect();
      const scrollRect = scroll.getBoundingClientRect();
      if (rowRect.top < scrollRect.top || rowRect.bottom > scrollRect.bottom) {
        scroll.scrollTo({
          top: scroll.scrollTop + rowRect.top - scrollRect.top - 8,
          behavior: reduceMotion ? "auto" : "smooth",
        });
      }
      row.focus({ preventScroll: true });
      dispose();
      return true;
    };
    const frame = window.requestAnimationFrame(() => {
      if (reveal()) return;
      // A pagina correta pode esperar o primeiro chunk dos cartoes. O foco
      // chega quando ele montar, sem um timer repetido nem perder o pedido.
      if (cancelled || !panelRef.current) return;
      observer = new MutationObserver(reveal);
      observer.observe(panelRef.current, { childList: true, subtree: true });
    });
    for (const type of cancelEvents)
      document.addEventListener(type, cancel, true);
    return () => {
      window.cancelAnimationFrame(frame);
      dispose();
    };
  }, [revealRequest, selectedId, reduceMotion, allDeliveries]);

  const clearMapSelection = useCallback(() => {
    revealPending.current = null;
    setSelectedId(null);
  }, []);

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
      // A tentativa encerrada (Entregas V3 4.8): a comida volta para a loja,
      // e o cliente nao recebe "saiu para entrega" nem previsao.
      if (delivery.attemptEndedAt) return null;
      const dispatched = delivery.status === "DISPATCHED";
      const remaining =
        dispatched && delivery.etaMinutes != null && delivery.minutesOut != null
          ? delivery.etaMinutes - delivery.minutesOut
          : null;
      const eta =
        remaining != null && remaining > 0
          ? t("delivery.routes.noticeEta", { count: remaining })
          : null;
      const body = dispatched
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
  /*
   * `mutate`, NUNCA o objeto do `useMutation` (27/09/2026). No TanStack Query
   * v5 o objeto devolvido e novo a cada render; depender dele recriava
   * `giveUp`/`waiveCode` sempre, e com eles `onCancel`/`onWaiveCode` de TODA
   * linha da fila (memo): 76 `DeliveryRow` + 40 `ActiveRow` renderizavam de
   * novo a cada toque no perfil pico (medido com um comparador temporario de
   * memo). As outras acoes ja usavam `mutate` desestruturado.
   */
  const { mutate: cancelDelivery } = cancelMut;
  const { mutate: waiveDeliveryCode } = waiveCodeMut;
  const giveUp = useCallback(
    (id: string, reason: string) => {
      cancelDelivery({ id, reason });
    },
    [cancelDelivery],
  );
  /*
   * Liberar fica ao lado de desistir de proposito: sao as duas decisoes desta
   * tela que o operador assina com o nome, e as duas pedem motivo escrito.
   */
  const waiveCode = useCallback(
    (id: string, reason: string) => {
      waiveDeliveryCode({ id, reason });
    },
    [waiveDeliveryCode],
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
  const planDispatch = useCallback((id: string, trigger?: HTMLElement) => {
    // Capture before hiding the dock: browsers blur a visibility:hidden trigger.
    // A linha manda o proprio botao: o painel abre numa tarefa depois do toque
    // (`ActiveRow`), e ate la o foco pode ja ter saido dele.
    plannerTriggerRef.current =
      trigger ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    const options = panelRef.current
      ?.closest(".rd-page")
      ?.querySelector<HTMLDetailsElement>(".rd-map-options");
    if (options) options.open = false;
    // Um painel de cada vez: o planejador e o inspetor disputariam o mesmo
    // canto do mapa.
    setInspector(null);
    setSelectedId(id);
    setSelectedRouteIndex(0);
    setDockOpen(true);
    setDispatchRefusal(null);
    setCompositionNotice(null);
    setRoutePlanningId(id);
  }, []);
  const confirmReturn = useCallback(
    (id: string) => returnDelivery(id),
    [returnDelivery],
  );
  /*
   * SELECIONAR UMA PARADA PELA LINHA DA CORRIDA: acende o pino no mapa e a
   * parada no inspetor, sem trocar de vista nem mexer nos filtros — o
   * operador ja esta olhando para a corrida certa.
   */
  const selectStop = useCallback((id: string) => {
    revealPending.current = null;
    setSelectedId(id);
  }, []);
  const openInspector = useCallback(
    (next: (current: InspectorView | null) => InspectorView | null) => {
      inspectorTriggerRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setRoutePlanningId(null);
      setInspector(next);
    },
    [],
  );
  const toggleInspector = useCallback(
    (runId: string) =>
      openInspector((current) =>
        current?.mode === "run" && current.runId === runId
          ? null
          : { mode: "run", runId },
      ),
    [openInspector],
  );
  const closeInspector = useCallback(() => {
    setInspector(null);
    if (inspectorTriggerRef.current?.isConnected) return;
    const stop = dockRuns.find((run) => run.id === inspector?.runId)?.stops[0];
    if (stop) focusDelivery(stop.id);
  }, [dockRuns, inspector?.runId, focusDelivery]);
  // O "Revisar a corrida" do cartao abre a previa no inspetor (5.6).
  const openReplan = useCallback(
    (runId: string) => openInspector(() => ({ mode: "replan", runId })),
    [openInspector],
  );
  // Estavel: uma seta por ficha no render renderizava TODAS as fichas
  // (memo) a cada render da Central (60 no perfil pico).
  const toggleCourierFilter = useCallback((courierId: string) => {
    withQueueTransition(panelRef.current, () =>
      setCourierFilter((value) => (value === courierId ? "" : courierId)),
    );
  }, []);
  const openReceipt = useCallback(
    (runId: string, receiptId: string) =>
      openInspector(() => ({ mode: "receipt", runId, receiptId })),
    [openInspector],
  );
  // O historico de corridas (Entregas V3 6.3): o mesmo botao abre e fecha.
  // Escolher uma corrida troca o painel para o recibo dela, com volta
  // (`onNavigate`, dentro do inspetor sob demanda).
  const openHistory = useCallback(
    () =>
      openInspector((current) =>
        current?.mode === "history" ? null : { mode: "history" },
      ),
    [openInspector],
  );
  // As ocorrencias (Entregas V3 4.8): a pilula abre a lista; o chip do
  // cartao, o alerta e o endereco `?incident=` abrem a ocorrencia. O
  // inspetor nunca abre sozinho na montagem sem um desses pedidos.
  const openIncidents = useCallback(
    (runId?: string, incidentId?: string) =>
      openInspector(() => ({ mode: "incidents", runId, incidentId })),
    [openInspector],
  );
  useEffect(() => {
    const id =
      focusedIncident ??
      new URLSearchParams(window.location.search).get("incident");
    if (id) openIncidents(undefined, id);
  }, [focusedIncident, openIncidents]);
  const runInDock = useCallback(
    (runId: string) => dockRuns.some((run) => run.id === runId),
    [dockRuns],
  );

  /*
   * `collectRun` TEM IDENTIDADE ESTAVEL (27/09/2026). Ele depende de
   * `collectStates` so para a guarda de duplo envio, e ate aqui isso entrava
   * nas dependencias: cada mudanca de estado de UM recolhimento criava uma
   * funcao nova, `onCollect` mudava para TODOS os `RunCard` (memo) e a aba
   * Recolher inteira renderizava de novo a cada toque — ~460 ms de React no
   * perfil pico (29 cartoes), medido por `bench-delivery-scenarios.mjs`. A
   * guarda le o estado corrente por ref; `mutate` do TanStack Query ja e
   * estavel. So o cartao cujo `collectState` mudou renderiza.
   */
  const collectStatesRef = useRef(collectStates);
  collectStatesRef.current = collectStates;
  const collectMutate = collectMut.mutate;
  const collectRun = useCallback(
    (dock: DockRun, body: DeliveryRunCollectBody) => {
      // Duplo envio (mouse ou teclado) morre aqui: a corrida ja em voo nao
      // recebe um segundo comando. O botao tambem esta desabilitado; a guarda
      // e a segunda tranca.
      const current = collectStatesRef.current[dock.id]?.status;
      if (current === "collecting" || current === "confirming") return;
      // A base deste gesto: o que o cartao mostrou e o que viaja no POST.
      collectBases.set(dock.id, {
        version: dock.version,
        summaryVersion: body.summaryVersion,
      });
      setCollectState(dock.id, { status: "collecting" });
      collectMutate({ dock, body });
    },
    [collectBases, collectMutate, setCollectState],
  );
  const confirmAgain = useCallback(
    (runId: string) => {
      setCollectState(runId, { status: "confirming" });
      void confirmRunAfterUncertainty(runId);
    },
    [confirmRunAfterUncertainty, setCollectState],
  );
  const inspectorDock = inspector
    ? (dockRuns.find((run) => run.id === inspector.runId) ?? null)
    : null;
  const inspectorCourier = inspectorDock
    ? (couriersById.get(inspectorDock.courierId) ?? null)
    : null;
  /*
   * O inspetor fecha sozinho quando a corrida que ele mostrava saiu do
   * instantaneo sem deixar recibo (foi recolhida noutro aparelho, ou
   * cancelada): um painel aberto sobre nada e o operador olhando para o
   * vazio sem saber por que.
   */
  useEffect(() => {
    if (
      (inspector?.mode === "run" || inspector?.mode === "replan") &&
      !inspectorDock
    )
      setInspector(null);
  }, [inspector, inspectorDock]);
  // Plano novo publicado (5.6): o instantaneo e relido; o aviso do servidor
  // (`delivery.run.updated`) chega tambem, e a releitura e idempotente.
  const replanned = useCallback(
    (result: ReplanApplied) => {
      toast.success(
        t("deliveryRun.panel.applied", { time: formatTime(result.appliedAt) }),
      );
      void invalidate();
    },
    [invalidate, t, toast],
  );
  /*
   * A LINHA DE CADA PARADA DENTRO DO INSPETOR e a `ActiveRow` de sempre, com
   * os mesmos handlers: "Acertar so esta parada" e "Registrar retorno desta
   * parada" moram atras do "Mais" dela — excecao, nunca acao primaria.
   */
  const renderInspectorStop = (d: DeliveryDto) => (
    <ActiveRow
      key={d.id}
      d={d}
      runStop={runStopSlots.get(d.id) ?? null}
      selected={d.id === selectedId}
      couriers={assignableCouriers}
      busy={busy}
      clock={clock}
      simSpeed={simSpeed}
      canAssign={canAssign}
      canDispatch={canDispatch}
      canDeliver={canDeliver}
      canConfirmReturn={canConfirmReturn}
      canWaiveCode={canWaiveCode}
      noticeHref={noticeHrefFor(d)}
      onSelect={selectStop}
      onWaiveCode={waiveCode}
      onReassign={reassign}
      onUnassign={unassign}
      onDispatch={planDispatch}
      onDeliver={openSettlement}
      onReturn={confirmReturn}
    />
  );
  const reportTextFor = useCallback(
    (d: DeliveryDto) => {
      const report = courierReportState(d);
      return report ? courierReportText(report, t) : null;
    },
    [t],
  );

  /*
   * A QUALIDADE DO MAPA VIAJA COMO OBJETO ESPALHADO (26/09/2026). Os dois
   * motores ganham `qualityMode` e `onEffectiveQualityChange` numa frente
   * paralela; enquanto a prop nao existir la, um atributo explicito reprovaria
   * o typecheck da tela inteira por uma prop OPCIONAL que o motor ignora em
   * runtime. O espalhamento mantem a passagem sem prender a doca ao ritmo do
   * motor. Quando os dois declararem a prop, isto pode voltar a ser atributo.
   */
  const mapQualityProps: MapQualityProps = {
    qualityMode: mapQuality,
    onEffectiveQualityChange,
  };
  /*
   * OS CONTADORES DA DOCA DIZEM A UNIDADE, e leem a MESMA projecao que a
   * lista desenha: quantas corridas e quantas paradas, nunca "3 na rua" solto.
   * Sem instantaneo nao ha numero — o cabecalho fica sem contagem.
   */
  const onRoadCounts = countRuns(
    dockRuns.filter((run) => run.view === "onRoad"),
  );
  const collectCounts = countRuns(
    dockRuns.filter((run) => run.view === "collect"),
  );
  const runsUnit = (counts: { runs: number; stops: number }) =>
    `${t("delivery.dock.runsCount", { count: counts.runs })} · ${t(
      "delivery.dock.stopsCount",
      { count: counts.stops },
    )}`;
  /*
   * O ATRASO APARECE NA ETAPA DONDE ELE E (27/09/2026): o selo vermelho da
   * aba conta o que o SERVIDOR ja decidiu — entregas na rua passadas do
   * previsto (`intel.late`) e retornos vencidos (`awaitingReturnLate`) — e
   * vale de qualquer vista. A tela nao subtrai data nenhuma para acender.
   */
  const lateOnRoad = data?.intel.late.length ?? 0;
  const lateReturn = stats?.awaitingReturnLate ?? 0;
  const lateUnit = (count: number) =>
    count > 0 ? ` · ${t("delivery.routes.bandReturnLate", { count })}` : "";
  /*
   * A LINHA DE CONTEXTO so mostra o que age sobre a vista aberta: o dinheiro
   * parado e da fila de saida, e so quando existe; ordenar e da fila de saida
   * e so com dois itens para trocar de lugar. No historico "maior urgencia"
   * mediria ha quanto tempo o prazo de uma entrega FEITA passou
   * (`delayScoreMinutes`) — um numero sem decisao nenhuma atras; as corridas
   * seguem a ordem da rua.
   */
  const departures = stats ? stats.pending + stats.assigned : 0;
  const showMoney =
    statusFilter === "PENDING" && Boolean(stats?.pendingValueCents);
  const showSort = statusFilter === "PENDING" && departures > 1;

  if (!token) return null;

  return (
    <>
      <div
        ref={pageRef}
        className="rd-page"
        data-dock={dockOpen ? "open" : "closed"}
        data-perspective={usingMapbox ? perspective : "flat"}
        data-planning={routePlanningId ? "true" : undefined}
        data-inspector={inspector ? "true" : undefined}
      >
        {/* O MAPA E A TELA: ocupa a pagina inteira sob a barra do app. Tudo o
          mais flutua sobre ele em vidro. */}
        <div className="rd-map-wrap">
          {!data?.origin && !overviewQuery.isLoading && (
            <div className="rd-map-empty">{t("delivery.routes.noOrigin")}</div>
          )}
          <DeliveryChunkBoundary
            surface="delivery-map"
            reload={reloadMapEngines}
            onDown={setMapDown}
            renderFailure={(retry, failures) => (
              <div className="rd-map" data-map-unavailable="true">
                <div className="rd-map-empty" role="alert">
                  <strong>{t("delivery.map.unavailable")}</strong>
                  <p>{t("delivery.map.unavailableHint")}</p>
                  {failures > 1 && <p>{t("delivery.map.unavailableStill")}</p>}
                  <button
                    type="button"
                    className="rd-map-retry"
                    onPointerDown={emberPointerDown}
                    onClick={
                      failures > 1 ? () => window.location.reload() : retry
                    }
                  >
                    {failures > 1
                      ? t("delivery.map.unavailableReload")
                      : t("delivery.map.unavailableRetry")}
                  </button>
                </div>
              </div>
            )}
          >
            {usingMapbox && mapboxToken && data?.origin ? (
              <Suspense fallback={<div className="rd-map" aria-busy="true" />}>
                <MapboxDeliveryMap
                  ref={mapboxMapRef}
                  token={mapboxToken}
                  origin={data.origin}
                  zones={data.deliveryConfig?.zones ?? EMPTY_ZONES}
                  maxKm={data.deliveryConfig?.maxKm ?? null}
                  deliveries={data.deliveries}
                  runs={serverRuns}
                  couriers={couriers}
                  courierColor={courierColor}
                  selectedId={selectedId}
                  onSelect={focusDelivery}
                  onClearSelection={clearMapSelection}
                  showDelivered={showDelivered}
                  showZones={showZones}
                  previewGeometry={previewGeometry}
                  simRoute={simRoute}
                  planningActive={Boolean(routePlanningId)}
                  mapKind={mapKind}
                  perspective={perspective}
                  clockOffsetMs={clockOffsetMs}
                  simSpeed={simSpeed}
                  reduceMotion={reduceMotion}
                  frame={mapFrame}
                  onFail={onMapboxFail}
                  reachability={reachabilityFeatures}
                  {...mapQualityProps}
                />
              </Suspense>
            ) : leafletData?.origin ? (
              <Suspense fallback={<div className="rd-map" aria-busy="true" />}>
                <LeafletDeliveryMap
                  ref={leafletMapRef}
                  data={leafletData}
                  courierColor={courierColor}
                  selectedId={selectedId}
                  onSelect={focusDelivery}
                  onClearSelection={clearMapSelection}
                  showDelivered={showDelivered}
                  showZones={showZones}
                  routeOptions={routeOptionsQuery.data?.options}
                  simRoute={simRoute}
                  routePlanningId={routePlanningId}
                  selectedRouteIndex={selectedRouteIndex}
                  clockOffsetMs={clockOffsetMs}
                  simSpeed={simSpeed}
                  frame={mapFrame}
                  {...mapQualityProps}
                />
              </Suspense>
            ) : (
              <div className="rd-map" />
            )}
          </DeliveryChunkBoundary>
          {/* O DEGRAU DE CIMA DO MAPA (18/09/2026).
            No largo estes dois avisos moram em cantos opostos e este involucro
            some (`display: contents`). No estreito nao ha cantos: os dois
            disputam a MESMA faixa debaixo dos contadores, e aqui eles viram
            uma pilha de verdade — um embaixo do outro, sem numero magico de
            altura, porque quem empilha e o fluxo, nao um `calc`. */}
          <div className="rd-map-top">
            {/* F13(a): degradado com SELO, nunca em silencio. O operador precisa
              saber que esta vendo o mapa simples antes de decidir por ele — e a
              volta ao motor completo e este botao, nunca um refetch por baixo. */}
            {mapboxFailed && !mapDown && (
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
            {/* F13(b): a camada foi pedida e nao esta desenhando — a tela DIZ o
              motivo. Selo silencioso vira "a cobertura mudou" na cabeca de quem
              recusa o pedido de borda. */}
            {reachNotice && (
              <p className="rd-map-notice" role="status">
                {reachNotice}
              </p>
            )}
            {/* SAIU: o link do portal dele, agora.

              AS QUATRO SAIDAS, e ate 19/09/2026 duas delas eram so promessa
              deste comentario: o X, o atalho para o cadastro, o link MANDADO
              (efeito sobre `courierLink.issued`) e os 30 segundos do dono —
              estes ultimos so para quem tem o botao noutro lugar. O relogio
              para debaixo do mouse e sob foco. */}
            {courierLinkOn && canDispatch && dispatchedCourier && (
              <div
                className="rd-link-prompt rd-glass"
                role="status"
                /* O relogio dos 30s para enquanto alguem esta lendo: ponteiro
                 em cima, ou foco de teclado dentro. `onFocus`/`onBlur` em
                 React ja sao delegados (capturam o foco dos filhos), entao o
                 X e o botao do WhatsApp seguram a faixa enquanto tabulados. */
                onPointerEnter={() => setLinkPromptPaused(true)}
                onPointerLeave={() => setLinkPromptPaused(false)}
                onFocus={() => setLinkPromptPaused(true)}
                onBlur={() => setLinkPromptPaused(false)}
              >
                <span className="rd-link-prompt-who">
                  {t("delivery.courierLink.dispatchedTo", {
                    name: dispatchedCourier.name,
                  })}
                </span>
                <Suspense
                  fallback={
                    <CourierLinkSendPlaceholder
                      phone={dispatchedCourier.phone}
                    />
                  }
                >
                  <CourierLinkSendButton
                    courier={dispatchedCourier}
                    sender={courierLink}
                    onRegister={() => {
                      setCourierModalFocusId(dispatchedCourier.id);
                      setCourierModal("team");
                      setDispatchedCourierId(null);
                    }}
                    canRegister={canManageCouriers}
                  />
                </Suspense>
                <button
                  type="button"
                  className="rd-link-prompt-close"
                  aria-label={t("common.dismiss")}
                  onPointerDown={emberPointerDown}
                  onClick={() => setDispatchedCourierId(null)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          {/* O PAINEL DO ENSAIO SO ABRE COM UM ENDERECO ESCOLHIDO.

            Ate 19/09/2026 ele abria com o TEXTO e listava os candidatos
            dentro de si — era o segundo passo do clique em "Simular". Agora a
            lista vive na Ilha, ao vivo, e o painel cuida so do que sempre foi
            o trabalho dele: a rota ate o endereco escolhido, com o selo de
            medicao e o repasse do entregador. */}
          {simPick && canQuote && (
            <Suspense
              fallback={
                <DeliveryPanelLoading
                  panelClass="rd-sim-panel"
                  intent={simPick}
                  onClose={() => setSimPick(null)}
                />
              }
            >
              <RouteSimulationPanel
                query={simPick.label}
                originConfigured={simSearchQuery.data?.originConfigured ?? null}
                picked={simPick}
                quote={simQuote}
                quoting={simQuoteQuery.isLoading}
                quoteFailed={simQuoteQuery.isError}
                onRetry={() => void simQuoteQuery.refetch()}
                payLine={
                  <RouteSimulationPay
                    pay={simQuote?.courierPay ?? null}
                    courier={filteredCourier}
                  />
                }
                onClose={() => setSimPick(null)}
              />
            </Suspense>
          )}
          {routePlanningId && canDispatch && (
            <DeliveryChunkBoundary
              surface="delivery-planner"
              reload={retryRejectedLazy}
              key={routePlanningId}
              renderFailure={(retry, failures) => (
                <DeliveryPanelLoading
                  panelClass="rd-route-planner"
                  intent={routePlanningId}
                  returnFocusRef={plannerTriggerRef}
                  onClose={() => {
                    if (!dispatchMut.isPending) setRoutePlanningId(null);
                  }}
                  failed
                  retry={failures > 1 ? () => window.location.reload() : retry}
                  reload={failures > 1}
                />
              )}
            >
              <Suspense
                fallback={
                  <DeliveryPanelLoading
                    panelClass="rd-route-planner"
                    intent={routePlanningId}
                    returnFocusRef={plannerTriggerRef}
                    onClose={() => {
                      if (!dispatchMut.isPending) setRoutePlanningId(null);
                    }}
                  />
                }
              >
                <RoutePlannerPanel
                  returnFocusRef={plannerTriggerRef}
                  delivery={planningDelivery}
                  options={routeOptionsQuery.data?.options ?? []}
                  loading={routeOptionsQuery.isLoading}
                  error={routeOptionsQuery.isError}
                  selectedIndex={selectedRouteIndex}
                  busy={dispatchMut.isPending}
                  composition={routeOptionsQuery.data?.composition ?? null}
                  refreshing={routeOptionsQuery.isFetching}
                  notice={
                    compositionNotice?.id === routePlanningId
                      ? compositionNotice.text
                      : null
                  }
                  onSelect={setSelectedRouteIndex}
                  onConfirm={(settled) =>
                    dispatchMut.mutate(
                      {
                        id: routePlanningId,
                        routeIndex: selectedRouteIndex,
                        expectedStopIds:
                          routeOptionsQuery.data?.composition?.stops.map(
                            (stop) => stop.id,
                          ),
                      },
                      { onSettled: settled },
                    )
                  }
                  onClose={() => {
                    if (!dispatchMut.isPending) setRoutePlanningId(null);
                  }}
                  refusal={
                    dispatchRefusal?.value.id === routePlanningId &&
                    dispatchRefusal.value.routeIndex === selectedRouteIndex && (
                      <dispatchRefusal.View
                        {...dispatchRefusal}
                        courierName={planningDelivery?.courierName}
                        busy={dispatchMut.isPending}
                        dispatch={dispatchMut.mutate}
                        onDismiss={setDispatchRefusal}
                      />
                    )
                  }
                />
              </Suspense>
            </DeliveryChunkBoundary>
          )}
          {/* O INSPETOR DA CORRIDA: um painel so, no contexto do cartao, nunca
            sobre o planejador (os dois disputariam o mesmo canto). */}
          {inspector && !routePlanningId && (
            <Suspense
              fallback={
                <DeliveryPanelLoading
                  panelClass="rd-inspector"
                  intent={inspector}
                  returnFocusRef={inspectorTriggerRef}
                  onClose={closeInspector}
                />
              }
            >
              <RunInspector
                view={inspector}
                dock={inspectorDock}
                courier={inspectorCourier}
                couriers={couriers}
                token={token}
                selectedStopId={selectedId}
                reportTextFor={reportTextFor}
                renderStop={renderInspectorStop}
                canReplan={canDispatch}
                incidents={incidents}
                canView={permissions.includes("delivery.view")}
                canSearchAddress={canQuote}
                deliveries={allDeliveries}
                runInDock={runInDock}
                onReplanned={replanned}
                onRunChanged={invalidate}
                onClose={closeInspector}
                onNavigate={setInspector}
                returnFocusRef={inspectorTriggerRef}
              />
            </Suspense>
          )}
        </div>

        {/*
        OS CONTADORES DO TOPO SAIRAM — 20/09/2026, a pedido do dono.

        Eles nao eram um resumo ao lado de um filtro: eram O MESMO FILTRO, duas
        vezes. Cada `StatFilter` lia `statusFilter`, mostrava a contagem que a
        aba correspondente da doca ja mostrava, e chamava o MESMO
        `toggleStatusFilter`. Os dois acendiam juntos, a cem pixels um do
        outro, e o operador tinha dois botoes para uma coisa so — com a faixa
        de vidro cobrindo o mapa de ponta a ponta para dizer o que a doca ja
        dizia.

        As abas ficaram, e nao os contadores, porque a aba mora COLADA na
        lista que ela recorta: o numero e o conteudo dele estao no mesmo
        vidro, e o seletor de ordem ja vivia ali ao lado.

        O DINHEIRO NAO ERA DUPLICADO e por isso nao morreu junto — desceu.
        `pendingValueCents` e o que o servidor soma sobre PENDING, e a fila de
        pendentes e exatamente o que a primeira aba abre: ele passou a morar
        encostado nela, onde a pergunta "quanto esta parado?" nasce.
      */}
        {/*
        A ILHA — a lupa saiu da doca e subiu para o meio do mapa (19/09/2026).

        O DONO, com as palavras dele: "eu gostaria de tirar a lupa desse
        bloco, colocar em cima do mapa no meio ... interativo, passar o mouse
        ele abrir igual o dynamic island do iphone".

        ELA E IRMA DOS CONTADORES E DO TRILHO, nao filha do mapa: os tres sao
        filhos diretos de `.rd-page` (o unico `position: relative` por aqui) e
        nascem no MESMO `inset-block-start: 1rem`. Por isso a Ilha nao e
        recortada pelo `overflow: hidden` do involucro do mapa, e a ordem de
        tabulacao le da esquerda (contadores) para o meio (Ilha) para a
        direita (trilho), que e a ordem em que o olho ja lia.

        UM CAMPO, DOIS CONSUMIDORES, e continua sendo assim: ele filtra a fila
        de entregas (de graca, na memoria) e alimenta a busca de endereco
        (paga). O que mudou e que a segunda deixou de esperar um clique.

        ABRE NO HOVER, NO FOCO E COM TEXTO — as tres pernas, e nao so a
        primeira. Um controle que so abre no hover nao existe para teclado nem
        para toque, e o `:focus-within` e o que faz a tecla `/` continuar
        valendo. A terceira (`is-open`, quando ha texto) e a que mantem os
        resultados legiveis depois que o ponteiro sai.
      */}
        <div
          className={`rd-island${query.trim() || ilhaComFoco ? " is-open" : ""}`}
          onFocus={() => setIlhaComFoco(true)}
          onBlur={() => setIlhaComFoco(false)}
        >
          <label className="rd-triage-search">
            <Search size={16} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("delivery.routes.searchPlaceholder")}
              aria-label={t("delivery.routes.searchAria")}
            />
            <kbd aria-hidden="true">/</kbd>
          </label>
          {/*
          OS RESULTADOS FICAM FORA DA PILULA, e isso e deliberado: dentro
          dela, focar um resultado acenderia o anel do `:focus-within` da
          pilula E o anel do proprio botao. Sao as "duas bordas! uma fora e
          outra dentro. muito ruim!!!" que o dono ja fotografou uma vez.
        */}
          {canQuote && pareceEndereco(queryAtrasada) && (
            <div className="rd-island-found">
              {simSearchQuery.isLoading && (
                <p className="rd-island-hint" role="status">
                  {t("delivery.simulation.measuring")}
                </p>
              )}
              {!simSearchQuery.isLoading && simSearchQuery.isError && (
                <p className="rd-island-hint" role="status">
                  {t("delivery.simulation.error")}
                </p>
              )}
              {!simSearchQuery.isLoading &&
                !simSearchQuery.isError &&
                (simSearchQuery.data?.candidates.length ?? 0) === 0 && (
                  <p className="rd-island-hint" role="status">
                    {t("delivery.address.noResults")}
                  </p>
                )}
              {(simSearchQuery.data?.candidates.length ?? 0) > 0 && (
                <ul>
                  {(simSearchQuery.data?.candidates ?? EMPTY_CANDIDATES).map(
                    (candidate) => (
                      <li key={candidate.id}>
                        <button
                          type="button"
                          className="rd-island-opt"
                          onPointerDown={emberPointerDown}
                          onClick={() => {
                            // Um painel por vez: o planejador de saida fecha,
                            // senao os dois disputam o mesmo canto do mapa.
                            setRoutePlanningId(null);
                            setSimPick(candidate);
                          }}
                        >
                          <strong>{candidate.label}</strong>
                          <small>{candidate.fullLabel}</small>
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* O DOCK DE DESPACHO: vidro a esquerda, com busca, abas, a fila em
          cartoes e as fichas dos entregadores na base. No celular vira folha
          inferior com alca. */}
        <section
          className="rd-panel rd-glass"
          ref={panelRef}
          aria-label={t("delivery.routes.dockAria")}
        >
          <button
            type="button"
            className="rd-dock-handle"
            aria-expanded={dockOpen}
            aria-label={
              dockOpen
                ? t("delivery.routes.dockCollapse")
                : t("delivery.routes.dockExpand")
            }
            onClick={() => setDockOpen((value) => !value)}
          >
            <i aria-hidden="true" />
          </button>
          {/*
          A DOCA EM TRES ANDARES FIXOS (27/09/2026, pedido do dono: "muita
          coisa junta, Entregues embaixo"): o titulo com o HISTORICO a direita,
          as TRES ETAPAS DE TRABALHO numa fileira so, e uma linha de contexto
          que so aparece quando tem o que dizer. "Entregues" nao e etapa — uma
          entrega entregue ainda pode estar numa corrida na rua —, e o livro do
          dia: mora no cabecalho, como alternancia (pressionar de novo volta
          para Saidas). O subtitulo e a pilula de contagem sairam: repetiam a
          aba pressionada.
        */}
          <header className="rd-dock-header">
            <h2>{t("delivery.routes.dockTitle")}</h2>
            {/*
            A PILULA DAS OCORRENCIAS (Entregas V3 4.8): o numero e do servidor
            (`stats.openIncidents`), e ela so existe com ocorrencia ativa. O
            toque abre a lista no inspetor — o painel chega nessa hora, nunca
            na montagem.
          */}
            {!!stats?.openIncidents && (
              <button
                type="button"
                className="rd-btn rd-dock-incidents"
                data-unseen={
                  incidents?.some((incident) => !incident.seenAt)
                    ? ""
                    : undefined
                }
                aria-label={t("delivery.incidents.pill", {
                  count: stats.openIncidents,
                })}
                aria-expanded={inspector?.mode === "incidents"}
                aria-controls="rd-inspector"
                onPointerDown={emberPointerDown}
                onClick={() => openIncidents()}
              >
                <TriangleAlert size={14} aria-hidden="true" />
                {/* Um item so (numero + palavra): o `gap` do botao nao entra
                  entre os dois. Na doca estreita a palavra some. */}
                <span>
                  {stats.openIncidents}
                  <span className="rd-dock-incidents-word">
                    {" "}
                    {t("delivery.incidents.word", {
                      count: stats.openIncidents,
                    })}
                  </span>
                </span>
              </button>
            )}
            <QueueTab
              tone="delivered"
              icon={<CheckCircle2 size={14} aria-hidden="true" />}
              label={t("delivery.routes.tabDelivered")}
              count={stats?.deliveredToday}
              unit={
                stats
                  ? t("delivery.dock.countDelivered", {
                      count: stats.deliveredToday,
                    })
                  : undefined
              }
              active={statusFilter === "DELIVERED"}
              onClick={() => toggleStatusFilter("DELIVERED")}
            />
          </header>
          {/*
          AS TRES ETAPAS, na ordem da rua: Saidas -> Na rua -> Recolher. A
          contagem de cada aba e da MESMA projecao que a lista abaixo desenha;
          as duas de corrida dizem a unidade no nome acessivel ("3 corridas ·
          7 paradas") e o numero visivel e o de corridas — a unidade que o
          operador conta quando olha para a porta.
        */}
          <div
            className="rd-tabs"
            role="group"
            aria-label={t("delivery.routes.tabsAria")}
          >
            <QueueTab
              tone="pending"
              buttonRef={pendingTabRef}
              label={t("delivery.routes.pendingSection")}
              count={stats ? stats.pending + stats.assigned : undefined}
              unit={
                stats
                  ? t("delivery.dock.countDepartures", { count: departures })
                  : undefined
              }
              active={statusFilter === "PENDING"}
              onClick={() => toggleStatusFilter("PENDING")}
            />
            <QueueTab
              tone="dispatched"
              label={t("delivery.routes.tabDispatched")}
              count={data ? onRoadCounts.runs : undefined}
              unit={
                data ? runsUnit(onRoadCounts) + lateUnit(lateOnRoad) : undefined
              }
              late={lateOnRoad > 0}
              active={statusFilter === "DISPATCHED"}
              onClick={() => toggleStatusFilter("DISPATCHED")}
            />
            <QueueTab
              tone="collect"
              label={t("delivery.routes.tabCollect")}
              count={data ? collectCounts.runs : undefined}
              unit={
                data
                  ? runsUnit(collectCounts) + lateUnit(lateReturn)
                  : undefined
              }
              late={lateReturn > 0}
              active={statusFilter === "COLLECT"}
              onClick={() => toggleStatusFilter("COLLECT")}
            />
          </div>
          {/*
          O DINHEIRO PARADO, encostado na fila que ele conta — e so nela.

          `pendingValueCents` e somado pelo servidor SO sobre PENDING — sem
          entregador. Em "Na rua" ou "Recolher" ele falava de outra lista, e
          "R$ 0,00" sobre a fila limpa pedia atencao para o nada: agora so
          aparece em Saidas e com valor.

          Continua sendo LEITURA, nao filtro: por isso e um `div`, sem
          `aria-pressed` e sem alvo de toque. O rotulo diz o que o servidor
          soma ("aguardando atribuicao") — "Saidas" na aba conta tambem as
          atribuidas, e um "aguardando saida" aqui afirmaria a soma das duas.
        */}
          {(showMoney || showSort) && (
            <div className="rd-dock-overview">
              {showMoney && stats && (
                <div className="rd-dock-money">
                  <strong>
                    <RollingNumber value={brl(stats.pendingValueCents)} />
                  </strong>
                  <span>{t("delivery.routes.statOnTheWay")}</span>
                </div>
              )}
              {showSort && (
                <label className="rd-dock-sort">
                  {/* "Ordenar" fica no nome acessivel; a vista le a escolha
                    ("Ordem da operacao", "Maior urgencia") e cabe ao lado do
                    dinheiro numa linha so. */}
                  <span className="ros-sr-only">
                    {t("delivery.routes.sortLabel")}
                  </span>
                  <select
                    value={sort}
                    onChange={(event) =>
                      setSort(event.target.value as DeliverySort)
                    }
                  >
                    <option value="backend">
                      {t("delivery.routes.sortBackend")}
                    </option>
                    <option value="urgency">
                      {t("delivery.routes.sortUrgencyOption")}
                    </option>
                  </select>
                </label>
              )}
            </div>
          )}
          {filteredCourier && (
            <button
              type="button"
              className="rd-active-filter"
              aria-label={`${t("delivery.routes.clearCourierFilter")}: ${filteredCourier.name}`}
              onClick={() => setCourierFilter("")}
            >
              <span>{filteredCourier.name}</span>
              <X size={14} aria-hidden="true" />
            </button>
          )}

          <div
            className="rd-dock-scroll"
            /* A ancoragem comeca no primeiro toque na lista: enquanto o dedo
             estiver apertado, nada reordena debaixo dele. */
            onPointerDown={holdPointer}
          >
            {/*
            OS ESTADOS HONESTOS DA DOCA (26/09/2026). Sem instantaneo e
            carregando: esqueleto localizado, sem zero em lugar nenhum. Sem
            instantaneo e com falha: o erro e a saida (tentar de novo). Com
            instantaneo, a lista — e, quando os dados envelhecem ou a conexao
            cai, a idade e a recuperacao, por cima e sem esconder o conteudo.
          */}
            {!data && overviewQuery.isLoading && <DockSkeleton />}
            {!data && overviewQuery.isError && (
              <DockLoadError
                fetching={overviewQuery.isFetching}
                onRetry={() => void overviewQuery.refetch()}
              />
            )}
            {data && (
              <DockFreshness
                clock={clock}
                updatedAt={overviewQuery.dataUpdatedAt}
                serverNow={data.serverNow}
                failed={overviewQuery.isError}
                fetching={overviewQuery.isFetching}
                realtimeStatus={realtime?.status ?? null}
                onRefresh={() => void overviewQuery.refetch()}
                onReconnect={realtime?.reconnect ?? null}
              />
            )}
            {/*
            CADA AVISO NA ETAPA DELE (27/09/2026). O atraso e de entrega NA RUA
            (o servidor so o calcula sobre DISPATCHED) e mora em "Na rua" — de
            qualquer outra vista, o selo vermelho da aba avisa. O lote e uma
            sugestao de ATRIBUICAO e mora em "Saidas", ao lado da fila que ele
            agrupa. Antes os dois apareciam em todas as vistas, e "Agrupar 2
            entregas" empurrava para baixo as corridas de Recolher.
          */}
            {data && statusFilter === "DISPATCHED" && lateOnRoad > 0 && (
              <section className="rd-intel">
                {/* F6 — o card mais urgente da tela era o unico sem acao:
                  texto puro, enquanto o card de lote (menos urgente) tinha
                  botao. Agora ele leva ao pedido em vez de so anunciar o
                  problema. */}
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
                      </div>
                    </div>
                  );
                })}
              </section>
            )}

            {data &&
              statusFilter === "PENDING" &&
              (data.intel.batches.length > 0 || batchSummary) && (
                <section className="rd-intel">
                  <span className="rd-intel-title">
                    <Sparkles size={13} aria-hidden="true" />{" "}
                    {t("delivery.routes.intelTitle")}
                  </span>
                  {data.intel.batches.map((b, i) => (
                    <div key={i} className="rd-intel-card">
                      <div className="rd-intel-body">
                        <strong>
                          {t("delivery.routes.batchTitle", { count: b.count })}
                        </strong>
                        <span>
                          {b.label} · {km(b.totalMeters, i18n.language)} km / ~
                          {b.totalMinutes} min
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
                  {/* F6 — o resultado do lote, item a item. `role="status"`
                    porque o operador dispara e ja olha para a lista; se o
                    resumo nao for anunciado, o lote parcial passa
                    despercebido. */}
                  {batchSummary && (
                    <p className="rd-batch-summary" role="status">
                      {batchSummary}
                    </p>
                  )}
                </section>
              )}

            {/* A SUGESTAO DE SAIDA DA SINAPSE, so na vista "Saidas" e so com
              instantaneo: nomes e codigos do cartao vem dele. "Ver na fila"
              NAO grava nada — leva o foco ao primeiro cartao sugerido
              (`focusDelivery`). Despachar a corrida sugerida e so o gesto
              "Despachar esta corrida" do proprio cartao (8.7). */}
            {data &&
              statusFilter === "PENDING" &&
              data.sinapse?.mode === "ASSIST" && (
                <Suspense fallback={null}>
                  <SinapseDepartureCard
                    token={token as string}
                    snapshot={data}
                    snapshotUpdatedAt={overviewQuery.dataUpdatedAt}
                    returnFocusTo={pendingTabRef}
                    onPrepare={(_courierId, stopIds) => {
                      if (stopIds[0]) focusDelivery(stopIds[0]);
                    }}
                  />
                </Suspense>
              )}
            {data && (
              <DeliveryLists
                draftScope={token}
                deliveries={allDeliveries}
                counts={stats}
                dockRuns={dockRuns}
                runStopSlots={runStopSlots}
                couriersById={couriersById}
                collectStates={collectStates}
                inspectorRunId={inspector?.runId ?? null}
                anchorFrozen={anchorFrozen}
                apiUnavailable={apiUnavailable}
                assignableCouriers={assignableCouriers}
                query={query}
                courierFilter={courierFilter}
                statusFilter={statusFilter}
                sort={sort}
                selectedId={selectedId}
                revealRequest={revealRequest}
                busy={busy}
                clock={clock}
                simSpeed={simSpeed}
                canAssign={canAssign}
                canCancel={canCancel}
                canCallIfoodDriver={canCallIfoodDriver}
                canCollect={canCollect}
                canDispatch={canDispatch}
                canDeliver={canDeliver}
                canConfirmReturn={canConfirmReturn}
                canWaiveCode={canWaiveCode}
                ifoodDriverStatus={ifoodDriverStatus}
                noticeHrefFor={noticeHrefFor}
                onSelect={setSelectedId}
                onSelectStop={selectStop}
                onToggleInspector={toggleInspector}
                onCloseInspector={closeInspector}
                onCollect={collectRun}
                onConfirmAgain={confirmAgain}
                onOpenReceipt={openReceipt}
                onOpenHistory={openHistory}
                onReplan={openReplan}
                incidents={incidents}
                onOpenIncident={openIncidents}
                onAssign={assign}
                onCancel={giveUp}
                onWaiveCode={waiveCode}
                onReassign={reassign}
                onUnassign={unassign}
                onCallIfoodDriver={openIfoodDriver}
                onDispatch={planDispatch}
                onDeliver={openSettlement}
                onReturn={confirmReturn}
              />
            )}
          </div>

          {/* ENTREGADORES como fichas de 44px na base do dock: anel no tom do
            estado, ponto no canto, iniciais dentro. Cada ficha e um FILTRO
            (aria-pressed) — pressionada, a fila mostra so as entregas daquele
            entregador; "Otimizar" so aparece para quem esta na rua. As
            contagens do resumo sao do proprio snapshot (lista inteira da
            filial, sem pagina). */}
          <details
            className="rd-couriers rd-team ros-cascade"
            onKeyDown={closeDisclosureOnEscape}
          >
            <summary className="rd-team-toggle">
              <span className="rd-team-summary">
                <strong>{t("delivery.routes.couriersTitle")}</strong>
                <span>
                  {t("delivery.routes.couriersAvailable", {
                    count: couriersAvailable,
                  })}
                  {" · "}
                  {t("delivery.routes.couriersOnStreet", {
                    count: couriersOnStreet,
                  })}
                </span>
              </span>
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <div className="rd-team-content">
              {/* A BARRA DA EQUIPE (27/09/2026): "Resumo" e "Cadastrar" eram
                fichas tracejadas no fim da lista, do tamanho de uma pessoa —
                pareciam mais dois entregadores. Agora sao acoes, no topo, e
                a grade abaixo e so gente. O eyebrow que repetia o resumo do
                `summary` saiu. */}
              <div className="rd-couriers-head">
                {canDispatch &&
                  filteredCourier &&
                  filteredCourier.activeCount > 0 && (
                    <button
                      type="button"
                      className="rd-btn"
                      onPointerDown={emberPointerDown}
                      disabled={busy}
                      onClick={() => optimizeMut.mutate(filteredCourier.id)}
                      title={t("delivery.routes.optimizeTitle")}
                    >
                      <RouteIcon size={13} aria-hidden="true" />{" "}
                      {t("delivery.routes.optimize")}
                    </button>
                  )}
                {/* O resumo dos entregadores mora no mesmo dialogo, na aba
                  "Resumo". */}
                <button
                  type="button"
                  className="rd-btn rd-team-action"
                  onPointerDown={emberPointerDown}
                  onClick={() => setCourierModal("summary")}
                >
                  <BarChart3 size={14} aria-hidden="true" />{" "}
                  {t("delivery.routes.summary")}
                </button>
                {canManageCouriers && (
                  <button
                    type="button"
                    className="rd-btn rd-team-action rd-team-register"
                    onPointerDown={emberPointerDown}
                    onClick={() => setCourierModal("team")}
                  >
                    <UserPlus size={14} aria-hidden="true" />{" "}
                    {t("delivery.routes.register")}
                  </button>
                )}
              </div>
              <div className="rd-fiches">
                {couriers.map((c) => (
                  <CourierFiche
                    key={c.id}
                    courier={c}
                    deliveries={allDeliveries}
                    clock={clock}
                    pressed={courierFilter === c.id}
                    optimizable={
                      canDispatch &&
                      c.status === "ON_ROUTE" &&
                      c.activeCount > 0
                    }
                    onToggle={toggleCourierFilter}
                  />
                ))}
              </div>
            </div>
          </details>
        </section>

        <nav
          className="rd-map-controls"
          aria-label={t("delivery.routes.mapLayersAria")}
        >
          <button
            type="button"
            className="rd-map-control rd-btn"
            onPointerDown={emberPointerDown}
            onClick={recenterMap}
            title={t("delivery.routes.recenterTitle")}
          >
            <LocateFixed size={16} aria-hidden="true" />
            <span>{t("delivery.routes.recenter")}</span>
          </button>
          <details
            ref={mapOptionsRef}
            className="rd-map-options"
            onKeyDown={closeDisclosureOnEscape}
          >
            <summary className="rd-map-control">
              <SlidersHorizontal size={18} aria-hidden="true" />
              <span>{t("delivery.routes.mapOptions")}</span>
            </summary>
            <div className="rd-options-panel rd-glass">
              <header className="rd-options-head">
                <h3>{t("delivery.routes.mapOptions")}</h3>
                <button
                  type="button"
                  aria-label={t("delivery.routes.closeMapOptions")}
                  onClick={() => closeDisclosure(mapOptionsRef.current)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </header>
              <section className="rd-options-section">
                <h4 className="rd-options-label">
                  {t("delivery.routes.mapLayers")}
                </h4>
                <div
                  className="rd-map-tools rd-glass"
                  role="group"
                  aria-label={t("delivery.routes.mapLayersAria")}
                >
                  <button
                    type="button"
                    className="rd-tool"
                    aria-pressed={showDelivered}
                    onPointerDown={emberPointerDown}
                    onClick={() => setShowDelivered((value) => !value)}
                    title={t("delivery.routes.toggleDeliveredTitle")}
                  >
                    {showDelivered ? (
                      <Eye size={16} aria-hidden="true" />
                    ) : (
                      <EyeOff size={16} aria-hidden="true" />
                    )}
                    <span>{t("delivery.routes.deliveredToggle")}</span>
                  </button>
                  <button
                    type="button"
                    className="rd-tool"
                    aria-pressed={showZones}
                    onPointerDown={emberPointerDown}
                    onClick={() => setShowZones((value) => !value)}
                    title={t("delivery.routes.toggleZonesTitle")}
                  >
                    <Layers3 size={16} aria-hidden="true" />
                    <span>{t("delivery.routes.zonesToggle")}</span>
                  </button>
                  {/* F13(b): alcance REAL pela rua, nao circulo de raio fixo. So
            aparece sob o motor que sabe desenhar poligono vetorial. */}
                  {usingMapbox && (
                    <button
                      type="button"
                      className="rd-tool"
                      aria-pressed={showReach}
                      onPointerDown={emberPointerDown}
                      onClick={() => setShowReach((value) => !value)}
                      title={t("delivery.routes.reachToggleTitle")}
                    >
                      <Timer size={16} aria-hidden="true" />
                      <span>{t("delivery.routes.reachToggle")}</span>
                    </button>
                  )}
                </div>
              </section>
              {usingMapbox && (
                <section className="rd-options-section">
                  <h4 className="rd-options-label">
                    {t("delivery.routes.mapAppearance")}
                  </h4>
                  <div
                    className="rd-map-kind rd-glass"
                    role="group"
                    aria-label={t("delivery.map.kindAria")}
                  >
                    {(["operational", "focus", "satellite"] as const).map(
                      (kind) => (
                        <button
                          key={kind}
                          type="button"
                          aria-pressed={mapKind === kind}
                          onClick={() => changeMapKind(kind)}
                          title={t(`delivery.map.kind.${kind}Title`)}
                        >
                          {t(`delivery.map.kind.${kind}`)}
                        </button>
                      ),
                    )}
                  </div>
                  <div
                    className="rd-map-perspective"
                    role="group"
                    aria-label={t("delivery.routes.mapPerspective")}
                  >
                    {(["flat", "tilted"] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={perspective === value}
                        onClick={() => changePerspective(value)}
                      >
                        {t(
                          `delivery.routes.mapPerspective${value === "flat" ? "Flat" : "Tilted"}`,
                        )}
                      </button>
                    ))}
                  </div>
                  <p className="rd-options-hint">
                    {t("delivery.routes.mapPerspectiveHint")}
                  </p>
                </section>
              )}
              {/* QUALIDADE POR APARELHO (26/09/2026): preferencia local, ao
                lado do estilo e da velocidade. O modo efetivo so e dito
                quando o automatico caiu para "leve" — o operador precisa
                saber por que o mapa esta mais simples. */}
              <section className="rd-options-section">
                <h4 className="rd-options-label">
                  {t("delivery.routes.mapQuality")}
                </h4>
                <div
                  className="rd-map-quality rd-glass"
                  role="group"
                  aria-label={t("delivery.routes.mapQuality")}
                >
                  {MAP_QUALITY_MODES.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={mapQuality === mode}
                      onClick={() => changeMapQuality(mode)}
                    >
                      {t(MAP_QUALITY_LABEL_KEY[mode])}
                    </button>
                  ))}
                </div>
                <p className="rd-options-hint">
                  {t("delivery.routes.mapQualityHint")}
                </p>
                {mapQuality === "auto" && effectiveQuality?.mode === "lite" && (
                  <p
                    className="rd-options-hint rd-map-quality-effective"
                    role="status"
                    title={effectiveQuality.reason}
                  >
                    {t("delivery.routes.mapQualityLiteActive")}
                  </p>
                )}
              </section>
              {stats && stats.dispatched > 0 && (
                <section className="rd-options-section">
                  <h4 className="rd-options-label">
                    {t("delivery.routes.mapMotion")}
                  </h4>
                  <div
                    className="rd-sim rd-glass"
                    role="group"
                    aria-label={t("delivery.routes.simulation")}
                  >
                    {[1, 10, 60].map((s) => (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={simSpeed === s}
                        onClick={() => setSimSpeed(s)}
                        title={t("delivery.routes.simulation")}
                      >
                        {s}×
                      </button>
                    ))}
                  </div>

                  <p className="rd-options-hint">
                    {t("delivery.routes.mapMotionHint")}
                  </p>
                </section>
              )}
              <section className="rd-options-section">
                <h4 className="rd-options-label">
                  {t("delivery.routes.mapLegend")}
                </h4>
                <div className="rd-legend rd-glass">
                  {(["PENDING", "ASSIGNED", "DISPATCHED", "DELIVERED"] as const)
                    .filter((s) => {
                      if (!stats) return true;
                      if (s === "PENDING") return stats.pending > 0;
                      if (s === "ASSIGNED") return stats.assigned > 0;
                      if (s === "DISPATCHED") return stats.dispatched > 0;
                      return showDelivered && stats.deliveredToday > 0;
                    })
                    .map((s) => (
                      <span key={s}>
                        <i
                          style={{ background: STATUS_META[s].color }}
                          aria-hidden="true"
                        />
                        {t(STATUS_META[s].labelKey)}
                      </span>
                    ))}
                  <span>
                    <i className="rd-legend-wait" aria-hidden="true" />
                    {t("delivery.routes.legendLongWait")}
                  </span>
                  <span className="rd-legend-live">
                    <svg
                      className="rd-legend-line"
                      viewBox="0 0 18 4"
                      aria-hidden="true"
                    >
                      <line x1="1" y1="2" x2="17" y2="2" />
                    </svg>
                    {t("delivery.routes.liveRoute")}
                  </span>
                  {reachabilityFeatures && (
                    <span>
                      <i className="rd-legend-reach" aria-hidden="true" />
                      {t("delivery.routes.reachLegend")}
                    </span>
                  )}
                  {data && (
                    <span
                      className={`rd-traffic${data.liveTraffic ? " is-live" : ""}`}
                    >
                      {data.liveTraffic
                        ? t("delivery.routes.liveTraffic")
                        : t("delivery.routes.etaEstimated")}
                    </span>
                  )}
                </div>
              </section>
              <button
                type="button"
                className="rd-options-refresh rd-btn"
                onPointerDown={emberPointerDown}
                onClick={() => overviewQuery.refetch()}
                disabled={overviewQuery.isFetching}
                title={t("delivery.routes.refresh")}
              >
                <RefreshCw size={16} aria-hidden="true" />
                <span>{t("delivery.routes.mapRefresh")}</span>
              </button>
            </div>
          </details>
        </nav>

        <DialogPresence>
          {courierModal &&
            (courierModal === "summary" || canManageCouriers) && (
              <Suspense
                fallback={
                  <DeliveryDialogLoading
                    onClose={() => {
                      setCourierModal(null);
                      setCourierModalFocusId(null);
                    }}
                  />
                }
              >
                <CourierOperationsModal
                  token={token as string}
                  initialTab={courierModal}
                  initialCourierId={courierModalFocusId}
                  canManage={canManageCouriers}
                  canIssueCourierLink={canDispatch && courierLinkOn}
                  canViewCashRegisters={permissions.includes(
                    "cash_register.view",
                  )}
                  onClose={() => {
                    setCourierModal(null);
                    setCourierModalFocusId(null);
                  }}
                />
              </Suspense>
            )}
        </DialogPresence>
        <DialogPresence>
          {canCallIfoodDriver && ifoodDriverDelivery && (
            <Suspense
              fallback={
                <DeliveryDialogLoading onClose={() => setIfoodDriverId(null)} />
              }
            >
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
            </Suspense>
          )}
        </DialogPresence>
      </div>
      <DialogPresence>
        {canDeliver && settlementDelivery && (
          <Suspense
            fallback={<DeliveryDialogLoading onClose={closeSettlement} />}
          >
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
          </Suspense>
        )}
      </DialogPresence>
    </>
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

/*
 * O LUGAR DO BOTAO "MANDAR PELO WHATSAPP" ENQUANTO O CHUNK CHEGA: mesma
 * classe, mesmo icone e o mesmo rotulo que o botao real escolheria para
 * este telefone — so desativado e fora da arvore de acessibilidade, para que
 * a faixa nao cresca nem encolha quando o botao de verdade assume o lugar.
 */
function CourierLinkSendPlaceholder({ phone }: { phone: string | null }) {
  const { t } = useTranslation();
  const reachable = normalizeWhatsAppPhone(phone) !== null;
  return (
    <button
      type="button"
      className="rd-btn rd-btn-notice"
      disabled
      aria-hidden="true"
      tabIndex={-1}
    >
      {reachable ? (
        <MessageCircle size={13} aria-hidden="true" />
      ) : (
        <UserPlus size={13} aria-hidden="true" />
      )}{" "}
      {reachable
        ? t("delivery.courierLink.send")
        : t("delivery.courierLink.noPhone")}
    </button>
  );
}

function DeliveryPanelLoading({
  panelClass,
  intent,
  returnFocusRef,
  onClose,
  failed = false,
  retry,
  reload = false,
}: {
  panelClass: string;
  intent: unknown;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  failed?: boolean;
  retry?: () => void;
  reload?: boolean;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const trigger = returnFocusRef?.current ?? document.activeElement;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      window.requestAnimationFrame(() => {
        if (returnFocusRef && returnFocusRef.current !== trigger) return;
        const next = document.querySelector<HTMLElement>(`.${panelClass}`);
        if (!next && returnFocusRef?.current === trigger)
          returnFocusRef.current = null;
        // A resolved chunk or a newer gesture owns focus. Only a focus lost
        // with the removed placeholder is handed back to the live surface.
        if (document.activeElement === document.body)
          (next ?? (trigger instanceof HTMLElement ? trigger : null))?.focus({
            preventScroll: true,
          });
      });
    };
  }, [panelClass, intent, returnFocusRef]);
  return (
    <aside
      id={panelClass}
      ref={panelRef}
      className={`${panelClass} rd-glass`}
      data-loading={failed ? undefined : "true"}
      aria-label={t(failed ? "delivery.dock.loadError" : "common.loading")}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      {failed ? (
        <header className="rd-inspector-head">
          <p role="alert">{t("delivery.dock.loadError")}</p>
          <button type="button" className="rd-btn" onClick={retry}>
            {t(
              reload ? "delivery.map.unavailableReload" : "delivery.dock.retry",
            )}
          </button>
          <button
            type="button"
            className="rd-btn rd-inspector-close"
            onClick={onClose}
            aria-label={t("common.close")}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
      ) : (
        <DeliveryLoadingHeader panel onClose={onClose} />
      )}
    </aside>
  );
}

function DeliveryLoadingHeader({
  panel = false,
  onClose,
}: {
  panel?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <header className={panel ? "rd-inspector-head" : "rd-modal-head"}>
      <p className={panel ? "rd-inspector-loading" : undefined} role="status">
        {t("common.loading")}
      </p>
      <button
        type="button"
        className={panel ? "rd-btn rd-inspector-close" : undefined}
        onClick={onClose}
        aria-label={t("common.close")}
      >
        <X size={18} aria-hidden="true" />
      </button>
    </header>
  );
}

function DeliveryDialogLoading({ onClose }: { onClose: () => void }) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLElement>(null);
  useDialogLifecycle(dialogRef, onClose);
  if (!portalTarget) return null;
  return createPortal(
    <div
      className="rd-modal-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      role="presentation"
      onMouseDown={onClose}
    >
      <section
        ref={dialogRef}
        className="rd-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("common.loading")}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <DeliveryLoadingHeader onClose={onClose} />
      </section>
    </div>,
    portalTarget,
  );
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
/* Um servidor anterior a esta frente nao manda `runs`: a referencia estavel
   evita que a projecao das corridas seja refeita a cada render por um `[]`
   novo. */
const EMPTY_RUNS: DeliveryRunDto[] = [];
const EMPTY_ZONES: NonNullable<LeafletMapData["deliveryConfig"]>["zones"] = [];
/* Referencia estavel: um `[]` novo por render remontaria a lista do ensaio. */
const EMPTY_CANDIDATES: AddressCandidate[] = [];
const subscribeNever = () => () => {};
const getInactiveClockSnapshot = () => 0;

/**
 * A VISTA DA DOCA (26/09/2026): "Saidas" (PENDING: pendentes e atribuidas),
 * "Na rua" (DISPATCHED: corridas em andamento), "Recolher" (COLLECT: corridas
 * na loja, elegiveis, relatadas ou com acerto pendente) e o historico de
 * "Entregues" (DELIVERED). Os nomes das tres primeiras sao herdados das abas
 * que existiam; o significado e o da projecao em `delivery-dock-views.ts`.
 */
type DeliveryStatusFilter = "PENDING" | "DISPATCHED" | "COLLECT" | "DELIVERED";

/** A preferencia de qualidade do mapa, por aparelho (localStorage). */
type MapQualityMode = "auto" | "full" | "lite";
const MAP_QUALITY_MODES: readonly MapQualityMode[] = ["auto", "full", "lite"];
const MAP_QUALITY_LABEL_KEY: Record<MapQualityMode, string> = {
  auto: "delivery.routes.mapQualityAuto",
  full: "delivery.routes.mapQualityFull",
  lite: "delivery.routes.mapQualityLite",
};
/**
 * O que a doca passa aos dois motores sobre qualidade. Declarado como tipo
 * proprio porque os motores recebem estas props numa frente paralela; o
 * contrato combinado e este: `qualityMode?: 'auto'|'full'|'lite'` e
 * `onEffectiveQualityChange?(mode: 'full'|'lite', reason: string)`.
 */
type MapQualityProps = {
  qualityMode: MapQualityMode;
  onEffectiveQualityChange: (mode: "full" | "lite", reason: string) => void;
};
/*
 * A LARGURA QUE O INSPETOR RESERVA A DIREITA do mapa no largo (24rem + a
 * calha), para o enquadramento nao pousar pino atras dele. No estreito ele e
 * folha inferior e a doca ja reserva a banda de baixo.
 */
const INSPECTOR_RESERVE_PX = 24 * 16 + 24;

/*
 * TROCAR O ENTREGADOR TROCA A LISTA INTEIRA — com transicao de vista.
 *
 * Mesma mecanica de `TablesSection.tsx` (withQueueTransition): o navegador
 * fotografa o quadro atual, o React troca a lista dentro de `flushSync` e o
 * compositor interpola — linha que sai desvanece, linha que fica desliza.
 * Nada permanece no DOM depois; quem segura o quadro antigo e o navegador.
 * A troca de ABA nao passa por aqui: ela remonta as faixas e os cartoes
 * chegam em cascata (o movimento do mockup) — dois movimentos ao mesmo tempo
 * seria pior que um.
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

/*
 * A TRANSICAO EM CURSO DE CADA PAINEL (V2-M03, incremento 7). Uma transicao
 * nova PULA a anterior, e o `finished` da pulada resolve depois de a nova ja
 * ter marcado o painel: limpar sem conferir apagava `data-vt` da transicao
 * em curso, e o navegador fotografava a lista sem os nomes (corte seco).
 */
const panelTransitions = new WeakMap<HTMLElement, object>();

function withQueueTransition(panel: HTMLElement | null, update: () => void) {
  const doc = globalThis.document as ViewTransitionDocument | undefined;
  const reduced = globalThis.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  )?.matches;
  if (!doc?.startViewTransition || reduced || !panel || isLowPowerMode()) {
    update();
    return;
  }
  panel.setAttribute("data-vt", "on");
  const mine = {};
  panelTransitions.set(panel, mine);
  const clear = () => {
    if (panelTransitions.get(panel) === mine) panel.removeAttribute("data-vt");
  };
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

// Reservas iniciais antes da montagem. ResizeObserver substitui a reserva
// da doca pela medida real; os motores usam a area livre para enquadramento
// e selecao, sem consultar layout no render ou a cada quadro do mapa.
const MAP_FRAME_WIDE: MapFrame = { top: 92, right: 84, bottom: 76, left: 420 };
const MAP_FRAME_TABLET: MapFrame = {
  top: 92,
  right: 118,
  bottom: 176,
  left: 380,
};
const MAP_FRAME_NARROW: MapFrame = {
  top: 80,
  right: 16,
  bottom: 256,
  left: 16,
};
const MAP_FRAME_QUERIES = ["(max-width: 760px)", "(max-width: 1024px)"];

/**
 * OS 30 SEGUNDOS DA FAIXA "SAIU: MANDE O LINK", pedidos pelo dono em
 * 19/09/2026: "esses aviso serem temporarios e curtos, no maximo 30 segundos".
 *
 * Trinta, e nao dez: o operador acabou de clicar em despachar e esta olhando
 * a fila, nao a faixa. Menos que isso e uma faixa que ninguem chega a ler.
 */
const LINK_PROMPT_MS = 30_000;

/**
 * A ILHA: a busca de endereco acontece ENQUANTO SE DIGITA (19/09/2026).
 *
 * O dono, com as palavras dele: "eu nao gosto de colocar o nome da rua ou
 * comecar a colocar e ter que CLICAR em simular".
 *
 * Os dois numeros vem da busca de endereco do pedido (o antigo `AddressPicker`,
 * hoje o passo de entrega do "Novo pedido"), que faz exatamente isto no MESMO
 * endpoint desde antes desta frente. Repeti-los aqui nao abre discussao nova:
 * 320 ms e o intervalo em que uma pessoa termina de escrever uma palavra, e
 * tres caracteres e o piso que o proprio servidor cobra.
 */
const SIM_DEBOUNCE_MS = 320;
const SIM_MIN_CHARS = 3;

/**
 * VALE A PENA GASTAR UMA CHAMADA DE GEOCODER COM ESTE TEXTO?
 *
 * O campo tem DOIS consumidores: ele filtra a fila de entregas (de graca, na
 * memoria) e alimenta a busca de endereco (paga, e com duas leituras de banco
 * por chamada antes do cache). O placeholder convida os tres: "pedido,
 * cliente ou bairro".
 *
 * "Pedido" e a unica das tres que NUNCA e endereco. Recusar esse caso custa
 * uma linha e economiza a chamada inteira toda vez que o operador procura um
 * pedido — que e o uso mais comum da busca. O codigo da entrega NAO e so
 * digitos: e `#D-1042` (`delivery.dto.ts`), com uma letra. Ate o incremento
 * 7 da V3 ele passava por endereco e ia ao geocodificador pago 320 ms depois
 * de digitado (V2-U23, `digitar-na-busca-nao-mexe-no-mapa.behavior`). Agora
 * o que comeca com `#` e o que e uma ou duas letras mais numero (`D-1042`)
 * ficam na fila: endereco nenhum comeca assim.
 *
 * Nome de cliente ainda passa, e passa de proposito: nao ha como distinguir
 * "Maria Silva" de "Vila Silva" sem adivinhar, e adivinhar errado esconderia
 * o endereco que o dono quer ver. O custo de errar para este lado e uma
 * consulta em cache; para o outro lado, e a tela nao responder.
 */
function pareceEndereco(texto: string): boolean {
  return (
    texto.length >= SIM_MIN_CHARS &&
    /\p{L}/u.test(texto) &&
    !/^#|^\p{L}{0,2}\s*-?\s*\d+$/u.test(texto)
  );
}

function readMapFrame(): MapFrame {
  if (typeof window === "undefined") return MAP_FRAME_WIDE;
  if (window.matchMedia(MAP_FRAME_QUERIES[0]).matches) return MAP_FRAME_NARROW;
  if (window.matchMedia(MAP_FRAME_QUERIES[1]).matches) return MAP_FRAME_TABLET;
  return MAP_FRAME_WIDE;
}

function closeDisclosure(disclosure: HTMLDetailsElement | null) {
  if (!disclosure?.open) return;
  disclosure.open = false;
  disclosure.querySelector<HTMLElement>(":scope > summary")?.focus();
}

function closeDisclosureOnEscape(
  event: ReactKeyboardEvent<HTMLDetailsElement>,
) {
  if (event.key !== "Escape" || !event.currentTarget.open) return;
  event.preventDefault();
  event.stopPropagation();
  closeDisclosure(event.currentTarget);
}

function useMapFrame(
  panelRef: RefObject<HTMLElement | null>,
  dockOpen: boolean,
  enabled: boolean,
  inspectorOpen = false,
): MapFrame {
  const [frame, setFrame] = useState(readMapFrame);
  useLayoutEffect(() => {
    if (!enabled) return;
    const panel = panelRef.current;
    const page = panel?.closest<HTMLElement>(".rd-page");
    const queries = MAP_FRAME_QUERIES.map((query) => window.matchMedia(query));
    const sync = () => {
      const next = { ...readMapFrame() };
      if (panel && page) {
        const panelBounds = panel.getBoundingClientRect();
        const pageBounds = page.getBoundingClientRect();
        if (queries[0].matches) {
          next.bottom = Math.max(
            16,
            Math.ceil(pageBounds.bottom - panelBounds.top) + 16,
          );
        } else {
          next.left = Math.max(
            16,
            Math.ceil(panelBounds.right - pageBounds.left) + 16,
          );
          next.bottom = 24;
          // O inspetor aberto cobre a direita do mapa: o enquadramento
          // desvia dele como desvia da doca.
          if (inspectorOpen)
            next.right = Math.max(next.right, INSPECTOR_RESERVE_PX);
        }
      }
      setFrame((previous) =>
        previous.top === next.top &&
        previous.right === next.right &&
        previous.bottom === next.bottom &&
        previous.left === next.left
          ? previous
          : next,
      );
    };
    sync();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    if (panel) observer?.observe(panel);
    if (page) observer?.observe(page);
    window.addEventListener("resize", sync);
    for (const query of queries) query.addEventListener("change", sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
      for (const query of queries) query.removeEventListener("change", sync);
    };
  }, [panelRef, dockOpen, enabled, inspectorOpen]);
  return frame;
}

/**
 * Uma aba do dock: o filtro de status, com a contagem do servidor ao lado e o
 * tom do estado. Pressionada, inverte (fundo no tom, tinta invertida); com
 * contagem zero fica neutra (`data-zero`) — "0 pendentes" nao e alerta.
 *
 * ELA E O UNICO DONO DESTE FILTRO desde 20/09/2026. Ate ali existia um
 * `StatFilter` gemeo na faixa de contadores do topo, lendo o mesmo
 * `statusFilter` e chamando o mesmo `toggleStatusFilter`; os dois acendiam
 * juntos. A faixa saiu e a aba ficou, porque a aba mora colada na lista que
 * ela recorta.
 */
function QueueTab({
  tone,
  icon,
  label,
  count,
  unit,
  late,
  active,
  onClick,
  buttonRef,
}: {
  tone: "pending" | "dispatched" | "collect" | "delivered";
  /** So o historico ("Entregues", no cabecalho) leva icone. */
  icon?: ReactNode;
  label: string;
  count: number | undefined;
  /**
   * Ha atraso decidido pelo servidor nesta etapa: o selo vermelho no canto.
   * A contagem dele entra em `unit` (nome acessivel e `title`), nunca so cor.
   */
  late?: boolean;
  /**
   * A CONTAGEM COM UNIDADE ("3 corridas · 7 paradas"), para o nome acessivel
   * e o `title`: o numero visivel sozinho nao diz o que conta, e a aba nao
   * pode dizer "3 na rua" solto (26/09/2026).
   */
  unit?: string;
  active: boolean;
  onClick: () => void;
  /** A aba como alvo estavel de foco (a Sinapse devolve o foco a ela). */
  buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="rd-tab"
      data-tone={tone}
      data-zero={count === 0 ? "" : undefined}
      data-late={late ? "" : undefined}
      aria-pressed={active}
      aria-label={unit ? `${label} · ${unit}` : undefined}
      title={unit}
      onPointerDown={emberPointerDown}
      onClick={onClick}
    >
      {icon}
      {label}
      {count != null && <b>{count}</b>}
    </button>
  );
}

/**
 * O ESQUELETO DO PRIMEIRO CARREGAMENTO (26/09/2026): a doca ainda nao tem
 * instantaneo, e diz isso em palavras — "Carregando operacao", nunca "fila
 * limpa", nunca zero. As tres barras sao forma, nao dado; sob movimento
 * reduzido elas ficam paradas.
 */
function DockSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="rd-dock-skeleton" role="status" aria-busy="true">
      <p>{t("delivery.dock.loading")}</p>
      <small>{t("delivery.dock.loadingHint")}</small>
      <div className="rd-skeleton-card" aria-hidden="true" />
      <div className="rd-skeleton-card" aria-hidden="true" />
      <div className="rd-skeleton-card" aria-hidden="true" />
    </div>
  );
}

/**
 * O CHUNK DO CARTAO DE CORRIDA AINDA NAO CHEGOU (primeira troca para "Na
 * rua"/"Recolher"): barras de forma no lugar dos cartoes, com o instantaneo
 * ja em maos — por isso sem a frase "Carregando operacao", que seria mentira.
 * Nunca a lista vazia: "nenhuma corrida" e um fato do instantaneo, nao um
 * estado de rede.
 */
function RunListLoading() {
  const { t } = useTranslation();
  return (
    <div
      className="rd-dock-skeleton"
      role="status"
      aria-busy="true"
      aria-label={t("delivery.dock.loading")}
    >
      <div className="rd-skeleton-card" aria-hidden="true" />
      <div className="rd-skeleton-card" aria-hidden="true" />
    </div>
  );
}

/** Sem instantaneo E com falha: o erro e a unica coisa honesta a mostrar. */
function DockLoadError({
  fetching,
  onRetry,
}: {
  fetching: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="rd-dock-error" role="alert">
      <TriangleAlert size={16} aria-hidden="true" />
      <p>{t("delivery.dock.loadError")}</p>
      <button
        type="button"
        className="rd-btn"
        onPointerDown={emberPointerDown}
        disabled={fetching}
        onClick={onRetry}
      >
        {t("delivery.dock.retry")}
      </button>
    </div>
  );
}

/**
 * A IDADE DOS DADOS E A RECUPERACAO (26/09/2026), por cima da lista e sem
 * esconde-la. So aparece quando ha o que dizer: a ultima consulta falhou, a
 * conexao em tempo real caiu, ou o instantaneo passou de dois minutos sem
 * renovar. E FOLHA do relogio de proposito: a idade envelhece aqui, e so
 * este aviso repinta no tique.
 *
 * `serverNow` e a hora que o SERVIDOR carimbou no instantaneo — e a que a
 * frase mostra, porque e o unico relogio que a tela confia; a idade e a
 * diferenca entre o relogio sincronizado e o momento em que a resposta
 * chegou.
 */
function DockFreshness({
  clock,
  updatedAt,
  serverNow,
  failed,
  fetching,
  realtimeStatus,
  onRefresh,
  onReconnect,
}: {
  clock: LiveClock;
  updatedAt: number;
  serverNow: string;
  failed: boolean;
  fetching: boolean;
  realtimeStatus: string | null;
  onRefresh: () => void;
  onReconnect: (() => void) | null;
}) {
  const { t } = useTranslation();
  const nowMs = useDeliveryClock(clock, true);
  const ageMinutes = Math.max(0, Math.floor((nowMs - updatedAt) / 60_000));
  const disconnected =
    realtimeStatus === "disconnected" || realtimeStatus === "error";
  const stale = ageMinutes >= 2;
  if (!failed && !disconnected && !stale) return null;
  /*
   * SO O ESTADO E REGIAO VIVA (V2-U14, incremento 7). A faixa inteira era
   * `role="status"` com o "sem atualizar ha N min" dentro: o relogio de 1 s a
   * reescrevia a cada minuto e o leitor de tela anunciava a idade de novo. A
   * hora dos dados e a queda do tempo real sao ditas; a idade fica na tela.
   */
  return (
    <p className="rd-dock-stale" data-failed={failed ? "" : undefined}>
      <TriangleAlert size={14} aria-hidden="true" />
      <span>
        <span role="status">
          {t("delivery.dock.staleSince", { time: formatTime(serverNow) })}
          {disconnected ? ` · ${t("delivery.dock.offline")}` : null}
        </span>
        {ageMinutes >= 1
          ? ` · ${t("delivery.dock.staleAge", { count: ageMinutes })}`
          : null}
      </span>
      {disconnected && onReconnect && (
        <button
          type="button"
          className="rd-btn"
          onPointerDown={emberPointerDown}
          onClick={onReconnect}
        >
          {t("delivery.dock.reconnect")}
        </button>
      )}
      <button
        type="button"
        className="rd-btn"
        onPointerDown={emberPointerDown}
        disabled={fetching}
        onClick={onRefresh}
      >
        {t("delivery.dock.refresh")}
      </button>
    </p>
  );
}

/**
 * A FICHA DO ENTREGADOR na base do dock — filtro, relato e posicao.
 *
 * E FOLHA de proposito: so ela assina o relogio, e so quando ha
 * `lastPositionAt` sem posicao fresca (o unico texto daqui que envelhece).
 * Assinar no pai faria a pagina inteira, mapa incluso, repintar a cada tique.
 *
 * Tres coisas novas, todas do servidor: o anel "ao vivo" quando `position`
 * chegou fresca; "ultima posicao ha N min" quando so ha `lastPositionAt` (em
 * vez de fingir um ponto vivo); e o relato mais urgente das entregas daquela
 * pessoa, que e o mesmo rotulo dos cartoes.
 */
const CourierFiche = memo(function CourierFiche({
  courier,
  deliveries,
  clock,
  pressed,
  optimizable,
  onToggle,
}: {
  courier: DeliveryCourier;
  deliveries: DeliveryDto[];
  clock: LiveClock;
  pressed: boolean;
  optimizable: boolean;
  onToggle: (courierId: string) => void;
}) {
  const { t } = useTranslation();
  const live = Boolean(courier.position);
  const aging = !live && Boolean(courier.lastPositionAt);
  const nowMs = useDeliveryClock(clock, aging);
  // `courier` vem de useFreshCourierPositions: o pai valida coordenadas,
  // carimbo e offset do servidor, expira no TTL e revalida na volta da aba.
  // Com GPS fresco, a ficha usa essa mesma projecao do mapa sem assinar 1 Hz.
  // O relogio inativo retorna zero; ele nunca pode revalidar um GPS atual.
  const position = live
    ? { live: true, minutes: null }
    : courierPositionState(courier, nowMs);
  const report = courierReportRollup(deliveries, courier.id);
  const reportText = report ? courierReportText(report, t) : null;
  const positionText =
    position && !position.live && position.minutes != null
      ? lastPositionText(position.minutes, t)
      : null;
  const filterTitle = optimizable
    ? t("delivery.routes.courierFilterOptimizeTitle", { name: courier.name })
    : t("delivery.routes.courierFilterTitle", { name: courier.name });
  return (
    <button
      type="button"
      className="rd-courier"
      data-status={courier.status}
      // Posicao REAL e fresca: o anel "ao vivo" e o mesmo fato que tira o
      // veiculo simulado do mapa. Sem `position`, nada acende.
      data-live={position?.live ? "" : undefined}
      data-report={report?.kind}
      // A ficha so cresce quando ha o que dizer: sem relato e sem posicao ela
      // continua sendo o chip de 44px do mockup.
      data-note={position || reportText ? "" : undefined}
      aria-pressed={pressed}
      // Quem esta na rua com entregas ativas ganha "Otimizar" ao ser
      // pressionado: o titulo diz isso antes do toque. O que o servidor
      // contou sobre esta pessoa entra no mesmo titulo, sem inventar frase.
      title={[
        filterTitle,
        position?.live
          ? t("delivery.routes.courierLiveTitle", { name: courier.name })
          : positionText,
        reportText,
      ]
        .filter(Boolean)
        .join(" · ")}
      onPointerDown={emberPointerDown}
      onClick={() => onToggle(courier.id)}
    >
      <span className="rd-courier-av">
        {/*
          A FOTO POR CIMA, AS INICIAIS POR BAIXO (19/09/2026).

          As iniciais continuam no DOM sempre, e a foto se sobrepoe a elas.
          Nao e enfeite: se o link quebrar — o host caiu, a imagem foi
          apagada, o dono colou um endereco de pagina em vez de um de imagem —
          o navegador nao desenha nada, e o que aparece e a ficha de sempre,
          com as duas letras. Trocar um pelo outro no JSX deixaria um buraco
          cinza no lugar da pessoa.

          `referrerPolicy` fecha o vazamento: sem ele, o host do link recebe o
          endereco do painel do dono a cada carregamento de ficha.
        */}
        <b>{initialsOf(courier.name)}</b>
        {courier.photoUrl && (
          <img
            className="rd-courier-photo"
            src={courier.photoUrl}
            alt=""
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
          />
        )}
        <i aria-hidden="true" />
      </span>
      <span className="rd-courier-body">
        <span className="rd-courier-nm">{courier.name}</span>
        {position?.live && (
          <span className="rd-courier-live">
            {t("delivery.routes.courierLive")}
          </span>
        )}
        {positionText && (
          <span className="rd-courier-stale">{positionText}</span>
        )}
        {reportText && (
          <span className="rd-courier-report" data-tone={report?.tone}>
            {reportText}
          </span>
        )}
      </span>
    </button>
  );
});

/**
 * O TEXTO DO RELATO DO MOTOBOY — um rotulo por campo do servidor.
 *
 * Nenhum ramo aqui olha o relogio: `returnLate` ja chegou decidido pelo
 * servidor e `returnDueAt` vira hora prevista, nunca "atrasado". A acao que
 * cada rotulo pede continua sendo a de sempre — a baixa com dinheiro
 * (`deliveryDeliver`) e a confirmacao do retorno (`deliveryConfirmReturn`).
 */
function courierReportText(
  report: CourierReportState,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (report.kind === "reportedDelivered")
    return t("delivery.routes.courierReportedDelivered");
  if (report.kind === "reportedArrived")
    return t("delivery.routes.courierReportedArrived", {
      time: formatTime(report.at),
    });
  if (report.kind === "returnLate") return t("delivery.routes.returnLate");
  if (report.kind === "reportedReturn")
    return t("delivery.routes.courierReportedReturn");
  return t("delivery.routes.returningDue", { time: formatTime(report.at) });
}

/** Iniciais do entregador (as mesmas do marcador do mapa, geo-sim.ts). */
function initialsOf(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();
  return letters || "—";
}

/**
 * A silhueta da moto em baixo-relevo do vazio da fila: traco em
 * `--ros-border-strong` (delivery-v2.css, `.rd-empty-moto`), sem imagem nova.
 */
function MotoSilhouette() {
  return (
    <svg className="rd-empty-moto" viewBox="0 0 120 64" aria-hidden="true">
      <circle cx="24" cy="46" r="13" />
      <circle cx="96" cy="46" r="13" />
      <circle cx="24" cy="46" r="4" />
      <circle cx="96" cy="46" r="4" />
      <path d="M24 46 42 22h28l16 24" />
      <path d="M38 22c6-8 18-10 30-6" />
      <path d="M68 16l8-8h10" />
      <path d="M96 46 80 16" />
      <path d="M46 22h20" />
    </svg>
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
// fleet; only the map and the dock chrome stay out of the tick. Pending rows
// DO subscribe (DeliveryRow): they measure the age of `placedAt` to say
// "ha N min" and to raise `data-waiting="long"`, through a minute projection
// (`projectLiveClock`) that renders them only when that age changes.
/**
 * A CORRIDA NA DOCA E UM CARTAO (26/09/2026).
 *
 * Ate aqui a corrida era uma PILHA: um cabecalho-irmao (`RunHead`) seguido de
 * uma `ActiveRow` por parada, cada uma com "Entregar" e "Confirmar retorno".
 * Era honesto sobre a estrutura e errado sobre o TRABALHO: o operador da
 * central nao confirma cada entrega no cliente nem da baixa por parada — ele
 * despacha a corrida e RECOLHE o entregador quando ele volta. A pilha
 * multiplicava botoes por parada para uma acao que e da corrida inteira.
 *
 * Agora as vistas "Na rua" e "Recolher" desenham UM `RunCard` por corrida
 * (`delivery-dock-views.ts` decide qual corrida cai onde; `runs[]` do servidor
 * e a identidade), com a linha da corrida, o resumo do recolhimento e um
 * botao. A linha de parada continua existindo — no INSPETOR da corrida e no
 * historico de "Entregues" — e e la que "acertar so esta parada" e "registrar
 * o retorno desta parada" vivem, atras de "Mais", como excecao.
 *
 * `clusterRuns`/`RunHead` sairam com a pilha. A definicao de corrida e UMA e
 * e do servidor (`runs[]`); o agrupamento por entregador no cliente foi
 * apagado no 5.4 (Entregas V3).
 */

/**
 * O POSTO DA LINHA DENTRO DA CORRIDA. `null` = entrega solta, e ai o cartao
 * de parada e byte a byte o de hoje (regra da casa: a esmagadora maioria das
 * entregas e solo, e encher a tela de moldura para elas seria piorar o comum
 * para melhorar o raro). Lido pela `ActiveRow` do inspetor e do historico.
 */
interface RunStopSlot {
  /** Posicao na CADEIA — `routeSeq` asc, contra o total da corrida inteira. */
  index: number;
  total: number;
  /** A parada que a moto faz AGORA: `leadStopId`, a mesma regra do mapa. */
  lead: boolean;
  courierName: string;
}

function useDeliveryClock(clock: LiveClock, enabled: boolean) {
  return useSyncExternalStore(
    enabled ? clock.subscribe : subscribeNever,
    enabled ? clock.getSnapshot : getInactiveClockSnapshot,
    enabled ? clock.getSnapshot : getInactiveClockSnapshot,
  );
}

/** As chaves de dominio das duas listas — nunca indice de array. */
const deliveryKeyOf = (delivery: DeliveryDto) => delivery.id;
const dockRunKeyOf = (run: DockRun) => run.id;

/**
 * A ORDEM CONGELADA ENQUANTO O OPERADOR TRABALHA (26/09/2026).
 *
 * `frozen` liga com selecao, inspetor aberto ou ponteiro apertado. A base e a
 * ordem do instante em que congelou; enquanto congelada, o que chegou depois
 * entra no FIM e e contado ("N novas") — a lista so volta a ordem natural
 * quando o operador solta ou pede (`release`). Sem isto um refetch no meio do
 * toque trocava o cartao debaixo do dedo, e o operador recolhia a corrida
 * errada.
 */
function useAnchoredOrder<T>(
  items: T[],
  keyOf: (item: T) => string,
  frozen: boolean,
  /**
   * O RECORTE DA LISTA (busca, entregador, ordem). Um recorte novo e uma
   * lista nova pedida pelo operador, nao algo que "chegou": a base congelada
   * do recorte anterior nao vale para ele — sem isto, digitar na busca com um
   * pino selecionado empurrava para o fim tudo que casava com o filtro novo,
   * com o chip "N novas" dizendo que alguma coisa tinha chegado.
   */
  resetKey: string,
  visible?: ReadonlySet<string>,
): { items: T[]; newCount: number; release: () => void } {
  const [base, setBase] = useState<{ key: string; keys: string[] } | null>(
    null,
  );
  const naturalKeys = useMemo(() => items.map(keyOf), [items, keyOf]);
  useEffect(() => {
    if (!frozen) {
      setBase(null);
      return;
    }
    setBase((current) =>
      current && current.key === resetKey
        ? current
        : { key: resetKey, keys: naturalKeys },
    );
  }, [frozen, naturalKeys, resetKey]);
  // Uma base de outro recorte e ignorada JA NESTE quadro: nenhum render
  // intermediario com "N novas" entre a troca do filtro e o efeito acima.
  const anchored = useMemo(
    () =>
      frozen && base && base.key === resetKey
        ? anchorOrder(base.keys, items, keyOf)
        : { items, newKeys: [] as string[] },
    [base, frozen, items, keyOf, resetKey],
  );
  const release = useCallback(
    () => setBase({ key: resetKey, keys: naturalKeys }),
    [naturalKeys, resetKey],
  );
  return {
    items: anchored.items,
    newCount: visible
      ? anchored.newKeys.filter((id) => visible.has(id)).length
      : anchored.newKeys.length,
    release,
  };
}

/**
 * SETAS, HOME E END ANDAM PELA LISTA (26/09/2026). So quando o foco esta no
 * PROPRIO cartao (linha de parada ou cartao de corrida), nunca num controle
 * dentro dele — um campo de valor precisa das setas para si. Nenhuma tecla
 * aqui recolhe, cancela ou despacha: mover o foco e tudo o que ela faz.
 */
function moveFocusInList(
  event: ReactKeyboardEvent<HTMLElement>,
  turnPage?: (direction: "previous" | "next" | "first" | "last") => boolean,
) {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.classList.contains("rd-row"))
    return;
  const cards = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      ":scope > .rd-row:not([hidden])",
    ),
  ];
  const index = cards.indexOf(target);
  if (index < 0) return;
  const boundary =
    event.key === "Home"
      ? "first"
      : event.key === "End"
        ? "last"
        : event.key === "ArrowDown" && index === cards.length - 1
          ? "next"
          : event.key === "ArrowUp" && index === 0
            ? "previous"
            : null;
  if (boundary && turnPage?.(boundary)) {
    event.preventDefault();
    return;
  }
  let next: number | null = null;
  if (event.key === "ArrowDown") next = Math.min(cards.length - 1, index + 1);
  else if (event.key === "ArrowUp") next = Math.max(0, index - 1);
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = cards.length - 1;
  if (next === null || next === index) {
    if (next !== null) event.preventDefault();
    return;
  }
  event.preventDefault();
  cards[next]?.focus();
}

interface DeliveryListsProps {
  draftScope: string | null;
  deliveries: DeliveryDto[];
  /** `stats` do overview: as contagens do historico vem daqui, nunca da pagina. */
  counts: DeliveryOverview["stats"] | undefined;
  /** As corridas projetadas (`projectDockRuns`): a unidade de "Na rua" e "Recolher". */
  dockRuns: DockRun[];
  runStopSlots: ReadonlyMap<string, RunStopSlot>;
  couriersById: ReadonlyMap<string, DeliveryCourier>;
  collectStates: Record<string, RunCollectUiState>;
  inspectorRunId: string | null;
  anchorFrozen: boolean;
  apiUnavailable: boolean;
  assignableCouriers: DeliveryCourier[];
  query: string;
  courierFilter: string;
  statusFilter: DeliveryStatusFilter;
  sort: DeliverySort;
  selectedId: string | null;
  /** Pedido explicito do mapa: revelar tambem itens fora da pagina montada. */
  revealRequest: number;
  busy: boolean;
  clock: LiveClock;
  simSpeed: number;
  canAssign: boolean;
  canCancel: boolean;
  canCallIfoodDriver: boolean;
  /** `delivery.deliver` E `delivery.return`: o botao de recolher so nasce com as duas. */
  canCollect: boolean;
  canDispatch: boolean;
  canDeliver: boolean;
  canConfirmReturn: boolean;
  /** `delivery.code.waive`: sem ela a acao de liberar nem nasce no cartao. */
  canWaiveCode: boolean;
  ifoodDriverStatus: Record<string, ChannelDriverRequestStatus | null>;
  noticeHrefFor: (delivery: DeliveryDto) => string | null;
  onSelect: (id: string) => void;
  onSelectStop: (id: string) => void;
  onToggleInspector: (runId: string) => void;
  onCloseInspector: () => void;
  onCollect: (dock: DockRun, body: DeliveryRunCollectBody) => void;
  onConfirmAgain: (runId: string) => void;
  onOpenReceipt: (runId: string, receiptId: string) => void;
  /** Abre (ou fecha) o historico de corridas no inspetor. */
  onOpenHistory: () => void;
  onReplan: (runId: string) => void;
  /** As ocorrencias ativas do instantaneo (Entregas V3 4.8). */
  incidents: DeliveryOverview["incidents"];
  onOpenIncident: (runId: string, incidentId: string) => void;
  onAssign: (id: string, courierId: string) => void;
  onCancel: (id: string, reason: string) => void;
  onWaiveCode: (id: string, reason: string) => void;
  onReassign: (
    id: string,
    courierId: string,
    reason: string,
    version: number,
  ) => void;
  onUnassign: (id: string) => void;
  onCallIfoodDriver: (id: string) => void;
  onDispatch: (id: string, trigger?: HTMLElement) => void;
  onDeliver: (id: string) => void;
  onReturn: (id: string) => void;
}

const DeliveryLists = memo(function DeliveryLists({
  draftScope,
  deliveries,
  counts,
  dockRuns,
  runStopSlots,
  couriersById,
  collectStates,
  inspectorRunId,
  anchorFrozen,
  apiUnavailable,
  assignableCouriers,
  query,
  courierFilter,
  statusFilter,
  sort,
  selectedId,
  revealRequest,
  busy,
  clock,
  simSpeed,
  canAssign,
  canCancel,
  canCallIfoodDriver,
  canCollect,
  canDispatch,
  canDeliver,
  canConfirmReturn,
  canWaiveCode,
  ifoodDriverStatus,
  noticeHrefFor,
  onSelect,
  onSelectStop,
  onToggleInspector,
  onCloseInspector,
  onCollect,
  onConfirmAgain,
  onOpenReceipt,
  onOpenHistory,
  onReplan,
  incidents,
  onOpenIncident,
  onAssign,
  onCancel,
  onWaiveCode,
  onReassign,
  onUnassign,
  onCallIfoodDriver,
  onDispatch,
  onDeliver,
  onReturn,
}: DeliveryListsProps) {
  const { t } = useTranslation();
  const drafts = useMemo(() => createDockDraftStore(), [draftScope]);
  useLayoutEffect(() => {
    drafts.retain([
      ...deliveries.flatMap((delivery) => [
        dockDraftKey("delivery", delivery.id, delivery.version),
        dockDraftKey("delivery-gesture", delivery.id, null),
      ]),
      ...dockRuns.flatMap((run) => [
        collectDraftKey(run),
        collectGestureKey(run.id),
      ]),
    ]);
  }, [drafts, deliveries, dockRuns]);
  useLayoutEffect(() => () => drafts.clear(), [drafts]);
  const nowMs = useDeliveryClock(clock, sort === "urgency");
  // O HISTORICO DE CORRIDAS (Entregas V3 6.3): um botao ao lado do fio de
  // Recolher e de Entregues — fora do titulo, que continua so texto. Nada e
  // lido ate o toque (V2-P30).
  const historyButton = (
    <button
      type="button"
      className="rd-btn rd-band-history"
      onPointerDown={emberPointerDown}
      onClick={onOpenHistory}
    >
      <Clock3 size={12} aria-hidden="true" />
      {t("delivery.run.history")}
    </button>
  );
  /*
   * A COMPOSICAO (26/09/2026): quatro vistas, uma por vez. "Saidas" e a vista
   * de casa — a FILA DE SAIDA (pendentes E atribuidas — a atribuida ainda nao
   * saiu), sem cabecalho. "Na rua" e "Recolher" desenham cartoes de CORRIDA;
   * "Entregues" e o historico do dia, em linhas de parada. As tres ultimas
   * RECORTAM (`cutting`): so aquela faixa, com o vazio dito em palavras.
   */
  const home = statusFilter === "PENDING";
  const cutting =
    statusFilter === "COLLECT" ||
    statusFilter === "DISPATCHED" ||
    statusFilter === "DELIVERED";
  const queueAll = useMemo(
    () =>
      deliveries.filter(
        (delivery) =>
          delivery.status === "PENDING" || delivery.status === "ASSIGNED",
      ),
    [deliveries],
  );
  /*
   * "ENTREGUES HOJE" conta o MESMO que o numero do servidor: `deliveredAt` no
   * dia civil de hoje (quem ja voltou inclusive). A antiga faixa "Voltando"
   * — entregues sem retorno — deixou de ser uma lista de paradas: quem volta e
   * a CORRIDA, e ela mora em "Recolher" como cartao (`projectDockRuns`).
   */
  const doneAll = useMemo(
    () =>
      statusFilter === "DELIVERED"
        ? deliveries.filter(
            (delivery) =>
              delivery.status === "DELIVERED" &&
              delivery.deliveredAt !== null &&
              Date.parse(delivery.deliveredAt) >= localDayStartMs(),
          )
        : EMPTY_DELIVERIES,
    [deliveries, statusFilter],
  );
  // Search normalization and courier filtering do not depend on time. Urgency
  // alone is refreshed by the clock, including deadline/minutesOut crossings.
  // O filtro de estado e uma dimensao a MAIS sobre busca e entregador, nunca
  // no lugar deles: "na rua do Joao que casa com 98765" continua valida.
  const queueFiltered = useMemo(
    () =>
      triageDeliveries({
        deliveries: queueAll,
        query,
        courierId: courierFilter,
      }),
    [queueAll, query, courierFilter],
  );
  const doneFiltered = useMemo(
    () =>
      triageDeliveries({
        deliveries: doneAll,
        query,
        courierId: courierFilter,
      }),
    [doneAll, query, courierFilter],
  );
  const queue = useMemo(() => {
    const sorted =
      sort === "urgency"
        ? triageDeliveries({ deliveries: queueFiltered, sort, nowMs })
        : queueFiltered;
    // Pendentes primeiro, atribuidas depois: a ordem da fila do mockup.
    return [
      ...sorted.filter((delivery) => delivery.status === "PENDING"),
      ...sorted.filter((delivery) => delivery.status === "ASSIGNED"),
    ];
  }, [queueFiltered, sort, nowMs]);
  /* O historico fica na ordem da operacao: "ordenar" mora so em Saidas
     (27/09/2026), e uma escolha feita la nao reordena o livro do dia sem
     controle visivel para desfazer. */
  const done = doneFiltered;
  /*
   * AS CORRIDAS DE CADA VISTA, da MESMA projecao que os contadores do topo
   * leem. A busca e o entregador valem para a corrida inteira
   * (`dockRunMatches`): sem geocodificar, sobre texto que ja esta na memoria.
   */
  const onRoadAll = useMemo(
    () => dockRuns.filter((run) => run.view === "onRoad"),
    [dockRuns],
  );
  const collectAll = useMemo(
    () => dockRuns.filter((run) => run.view === "collect"),
    [dockRuns],
  );
  const onRoadFiltered = useMemo(
    () => onRoadAll.filter((run) => dockRunMatches(run, query, courierFilter)),
    [onRoadAll, query, courierFilter],
  );
  const collectFiltered = useMemo(
    () => collectAll.filter((run) => dockRunMatches(run, query, courierFilter)),
    [collectAll, query, courierFilter],
  );
  const filtering = query.trim().length > 0 || courierFilter !== "";
  const notices = useMemo(
    () =>
      new Map(
        deliveries.map((delivery) => [delivery.id, noticeHrefFor(delivery)]),
      ),
    [deliveries, noticeHrefFor],
  );
  /* O recorte que reinicia a ancoragem: busca, entregador e ordem escolhida. */
  const anchorResetKey = `${query}\u0000${courierFilter}\u0000${sort}`;
  const onRoadVisible = new Set(onRoadFiltered.map((run) => run.id));
  const collectVisible = new Set(collectFiltered.map((run) => run.id));
  const queueAnchored = useAnchoredOrder(
    queue,
    deliveryKeyOf,
    anchorFrozen,
    anchorResetKey,
  );
  const onRoadAnchored = useAnchoredOrder(
    onRoadAll,
    dockRunKeyOf,
    anchorFrozen,
    anchorResetKey,
    onRoadVisible,
  );
  const collectAnchored = useAnchoredOrder(
    collectAll,
    dockRunKeyOf,
    anchorFrozen,
    anchorResetKey,
    collectVisible,
  );
  // Busca, ordem e totais continuam sobre TODO o instantaneo. So o DOM e
  // paginado: montar centenas de formularios fazia ate o keydown anterior
  // ao React atravessar a arvore inteira nos navegadores instrumentados.
  const pageItems: readonly (DeliveryDto | DockRun)[] = home
    ? queueAnchored.items
    : statusFilter === "DISPATCHED"
      ? onRoadAnchored.items.filter((run) => onRoadVisible.has(run.id))
      : statusFilter === "COLLECT"
        ? collectAnchored.items.filter((run) => collectVisible.has(run.id))
        : done;
  const pageSize = 25;
  const pageKey = `${statusFilter}\u0000${anchorResetKey}`;
  const [paging, setPaging] = useState({ key: pageKey, index: 0, reveal: 0 });
  const pageCount = Math.max(1, Math.ceil(pageItems.length / pageSize));
  const pageAnchor = useRef<{
    key: string;
    index: number;
    first: string | undefined;
  } | null>(null);
  let pageIndex =
    paging.key === pageKey ? Math.min(paging.index, pageCount - 1) : 0;
  if (revealRequest !== paging.reveal && selectedId) {
    pageAnchor.current = null;
    const index = pageItems.findIndex((item) =>
      "stops" in item
        ? item.stops.some((stop) => stop.id === selectedId)
        : item.id === selectedId,
    );
    if (index >= 0) pageIndex = Math.floor(index / pageSize);
  }
  if (
    paging.key !== pageKey ||
    paging.index !== pageIndex ||
    paging.reveal !== revealRequest
  ) {
    setPaging({ key: pageKey, index: pageIndex, reveal: revealRequest });
  }
  const anchoredStart =
    anchorFrozen &&
    pageAnchor.current?.key === pageKey &&
    pageAnchor.current.index === pageIndex
      ? pageItems.findIndex((item) => item.id === pageAnchor.current?.first)
      : -1;
  // Remocao em uma pagina anterior nao desloca a janela sob o ponteiro.
  const pageStart = anchoredStart >= 0 ? anchoredStart : pageIndex * pageSize;
  const pageIds = new Set(
    pageItems.slice(pageStart, pageStart + pageSize).map((item) => item.id),
  );
  // Filtrar nao desmonta os formularios da pagina a cada tecla. A base e
  // fixa durante a busca, limitada a uma pagina; resultados fora dela
  // acrescentam no maximo outra pagina. Consultas sucessivas nao acumulam.
  const runPagePool = useRef<{
    scope: string;
    keys: Map<string, string>;
  } | null>(null);
  const poolScope = `${statusFilter}\u0000${courierFilter}\u0000${sort}\u0000${revealRequest}`;
  if (!query.trim() || runPagePool.current?.scope !== poolScope) {
    runPagePool.current = {
      scope: poolScope,
      keys: new Map(
        pageItems
          .slice(pageStart, pageStart + pageSize)
          .filter((item): item is DockRun => "stops" in item)
          .map((run) => [run.id, collectDraftKey(run)]),
      ),
    };
  }
  const mountedRunIds = new Set(pageIds);
  const currentRunKeys = new Map(
    (statusFilter === "DISPATCHED" ? onRoadAll : collectAll).map((run) => [
      run.id,
      collectDraftKey(run),
    ]),
  );
  for (const [id, key] of runPagePool.current.keys) {
    if (currentRunKeys.get(id) === key) mountedRunIds.add(id);
    else runPagePool.current.keys.delete(id);
  }
  useLayoutEffect(() => {
    pageAnchor.current = {
      key: pageKey,
      index: pageIndex,
      first: pageItems[pageStart]?.id,
    };
  });
  const listRef = useRef<HTMLElement | null>(null);
  const pageFocus = useRef<"first" | "last" | null>(null);
  useLayoutEffect(() => {
    const edge = pageFocus.current;
    if (!edge) return;
    pageFocus.current = null;
    const rows = listRef.current?.querySelectorAll<HTMLElement>(
      ":scope > .rd-row:not([hidden])",
    );
    const row = edge === "last" ? rows?.[rows.length - 1] : rows?.[0];
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  }, [pageIndex, pageKey, pageStart]);
  const turnPage = (direction: "previous" | "next" | "first" | "last") => {
    const next =
      direction === "first"
        ? 0
        : direction === "last"
          ? pageCount - 1
          : direction === "next"
            ? Math.floor((pageStart + pageSize) / pageSize)
            : Math.floor((pageStart - 1) / pageSize);
    if (next < 0 || next >= pageCount || next * pageSize === pageStart)
      return false;
    // O gesto libera a ancora e reconcilia a janela, inclusive quando uma
    // remocao anterior mudou o intervalo sem mudar o indice da pagina.
    pageAnchor.current = null;
    runPagePool.current = null;
    pageFocus.current =
      direction === "previous" || direction === "last" ? "last" : "first";
    setPaging({ key: pageKey, index: next, reveal: revealRequest });
    return true;
  };
  const listKeys = (event: ReactKeyboardEvent<HTMLElement>) =>
    moveFocusInList(event, turnPage);
  const pager = (pageStart > 0 || pageItems.length > pageSize) && (
    <nav className="rd-dock-pages" aria-label={t("delivery.dock.pages")}>
      <button
        type="button"
        className="rd-btn"
        disabled={pageStart === 0}
        onClick={() => turnPage("previous")}
      >
        {t("delivery.dock.previousPage")}
      </button>
      <span role="status" aria-live="polite" aria-atomic="true">
        {t("delivery.dock.pageRange", {
          start: pageStart + 1,
          end: Math.min(pageStart + pageSize, pageItems.length),
          total: pageItems.length,
        })}
      </span>
      <button
        type="button"
        className="rd-btn"
        disabled={pageStart + pageSize >= pageItems.length}
        onClick={() => turnPage("next")}
      >
        {t("delivery.dock.nextPage")}
      </button>
    </nav>
  );
  /*
   * O FIO DO HISTORICO: eyebrow + linha de 1px + contagem DO SERVIDOR
   * (`stats.deliveredToday`) — nunca a contagem da pagina. Com busca ou
   * entregador pressionado, "N de M": N e o que a pagina mostra desse
   * recorte; M continua sendo o do servidor. Desde 27/09/2026 o rotulo da
   * faixa e so para leitor de tela (a aba pressionada ja o diz), e o numero
   * leva a unidade para nao ficar solto: "37 entregues hoje".
   */
  const bandCount = (shown: number, total: number) => {
    const all = t("delivery.dock.countDelivered", { count: total });
    return filtering
      ? t("delivery.routes.bandCountFiltered", { shown, total: all })
      : all;
  };
  /*
   * O FIO DAS CORRIDAS DIZ A UNIDADE: "3 corridas · 7 paradas". As duas
   * contagens sao da projecao (o instantaneo do mapa traz TODAS as entregas
   * vivas da filial numa consulta so, e e por isso que contar a projecao e
   * contar o servidor). Com filtro, "2 de 3 corridas · 5 paradas".
   */
  const runsHead = (shown: readonly DockRun[], all: readonly DockRun[]) => {
    const shownCounts = countRuns(shown);
    const allCounts = countRuns(all);
    const runsText = filtering
      ? t("delivery.routes.bandCountFiltered", {
          shown: shownCounts.runs,
          total: t("delivery.dock.runsCount", { count: allCounts.runs }),
        })
      : t("delivery.dock.runsCount", { count: allCounts.runs });
    const stops = filtering ? shownCounts.stops : allCounts.stops;
    return `${runsText} · ${t("delivery.dock.stopsCount", { count: stops })}`;
  };
  /* "N novas · Reordenar": o que chegou enquanto a ordem estava congelada. */
  const newChip = (anchored: { newCount: number; release: () => void }) =>
    anchored.newCount > 0 ? (
      <button
        type="button"
        className="rd-btn rd-band-new"
        title={t("delivery.dock.newEntriesTitle")}
        onPointerDown={emberPointerDown}
        onClick={() => {
          // Reordenar e uma navegacao explicita: a ancora antiga nao pode
          // recortar o item novo que passou a vir antes da primeira linha.
          pageAnchor.current = null;
          runPagePool.current = null;
          setPaging({ key: pageKey, index: 0, reveal: revealRequest });
          anchored.release();
        }}
      >
        {t("delivery.dock.newEntries", { count: anchored.newCount })}
        {" · "}
        {t("delivery.dock.newEntriesAction")}
      </button>
    ) : null;
  const activeRow = (d: DeliveryDto) => (
    <ActiveRow
      drafts={drafts}
      key={d.id}
      d={d}
      runStop={runStopSlots.get(d.id) ?? null}
      selected={d.id === selectedId}
      couriers={assignableCouriers}
      busy={busy}
      clock={clock}
      simSpeed={simSpeed}
      canAssign={canAssign}
      canDispatch={canDispatch}
      canDeliver={canDeliver}
      canConfirmReturn={canConfirmReturn}
      canWaiveCode={canWaiveCode}
      noticeHref={notices.get(d.id) ?? null}
      onSelect={onSelect}
      onWaiveCode={onWaiveCode}
      onReassign={onReassign}
      onUnassign={onUnassign}
      onDispatch={onDispatch}
      onDeliver={onDeliver}
      onReturn={onReturn}
    />
  );
  // So o cartao que TEM a parada selecionada recebe o id: com o id global,
  // cada selecao renderizava todos os cartoes (memo) da vista.
  // O rascunho vive no escopo da lista; sair da pagina desmonta o cartao.
  const runCard = (dock: DockRun, view: "onRoad" | "collect") => (
    <RunCard
      drafts={drafts}
      hidden={!pageIds.has(dock.id)}
      key={dock.id}
      dock={dock}
      courier={couriersById.get(dock.courierId) ?? null}
      view={view}
      selectedStopId={
        selectedId !== null && dock.stops.some((stop) => stop.id === selectedId)
          ? selectedId
          : null
      }
      inspectorOpen={inspectorRunId === dock.id}
      canCollect={canCollect}
      canReplan={canDispatch}
      apiUnavailable={apiUnavailable}
      collectState={collectStates[dock.id] ?? IDLE_COLLECT_STATE}
      clock={clock}
      onSelectStop={onSelectStop}
      onToggleInspector={onToggleInspector}
      onCloseInspector={onCloseInspector}
      onCollect={onCollect}
      onConfirmAgain={onConfirmAgain}
      onOpenReceipt={onOpenReceipt}
      onReplan={onReplan}
      incidents={incidents}
      onOpenIncident={onOpenIncident}
    />
  );
  /* As faixas levam `key` por filtro: trocar de aba REMONTA a faixa e os
     cartoes chegam em cascata (`ros-cascade`), como no mockup; um refetch
     dentro da mesma vista NAO remonta nada (as chaves sao de dominio). */
  return (
    <>
      {home && (
        <section
          key="queue"
          className="rd-list ros-cascade"
          data-band="queue"
          ref={listRef}
          onKeyDown={listKeys}
        >
          {newChip(queueAnchored)}
          {pager}
          {queueAnchored.items
            .filter((d) => pageIds.has(d.id))
            .map((d) =>
              d.status === "PENDING" ? (
                <DeliveryRow
                  drafts={drafts}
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
              ) : (
                activeRow(d)
              ),
            )}
          {/* FILA LIMPA nao e frase numa caixa: e a moto em baixo-relevo e
              uma frase curta — e o mapa segue protagonista. Com filtro, so a
              frase (a moto diria "nada esperando" sobre um recorte). So com
              instantaneo valido: sem ele esta lista nem monta. */}
          {queue.length === 0 && (
            <div
              className="rd-empty"
              data-empty={filtering ? "filtered" : "queue"}
            >
              {!filtering && <MotoSilhouette />}
              <p>
                {filtering
                  ? t("delivery.routes.emptyFiltered")
                  : t("delivery.routes.emptyPending")}
              </p>
            </div>
          )}
        </section>
      )}

      {cutting && statusFilter === "DISPATCHED" && (
        <section
          key={`dispatched-${statusFilter}`}
          className="rd-list rd-list-runs ros-cascade"
          data-band="dispatched"
          ref={listRef}
          onKeyDown={listKeys}
        >
          <h3 className="rd-band-head">
            <span className="ros-sr-only">
              {t("delivery.routes.tabDispatched")}
            </span>
            <b>{runsHead(onRoadFiltered, onRoadAll)}</b>
            <i aria-hidden="true" />
          </h3>
          {newChip(onRoadAnchored)}
          {pager}
          <Suspense fallback={<RunListLoading />}>
            {onRoadAnchored.items
              .filter((dock) => mountedRunIds.has(dock.id))
              .map((dock) => runCard(dock, "onRoad"))}
          </Suspense>
          {onRoadFiltered.length === 0 && (
            <div className="rd-empty" data-empty="dispatched">
              <p>
                {filtering
                  ? t("delivery.routes.emptyFiltered")
                  : t("delivery.routes.emptyActive")}
              </p>
            </div>
          )}
        </section>
      )}

      {statusFilter === "COLLECT" && (
        <section
          key="collect"
          className="rd-list rd-list-runs ros-cascade"
          data-band="collect"
          ref={listRef}
          onKeyDown={listKeys}
        >
          <div className="rd-band-bar">
            <h3 className="rd-band-head">
              <span className="ros-sr-only">
                {t("delivery.routes.tabCollect")}
              </span>
              <b>{runsHead(collectFiltered, collectAll)}</b>
              {/* O SERVIDOR CONTA O ATRASO, a faixa so repete.
                  `awaitingReturnLate` e quantos passaram do previsto + 10 min
                  sem confirmacao, medido no relogio dele; a tela nunca subtrai
                  datas para chegar a esse numero. */}
              {counts && counts.awaitingReturnLate > 0 && (
                <em className="rd-band-late">
                  {t("delivery.routes.bandReturnLate", {
                    count: counts.awaitingReturnLate,
                  })}
                </em>
              )}
              <i aria-hidden="true" />
            </h3>
            {historyButton}
          </div>
          {newChip(collectAnchored)}
          {pager}
          <Suspense fallback={<RunListLoading />}>
            {collectAnchored.items
              .filter((dock) => mountedRunIds.has(dock.id))
              .map((dock) => runCard(dock, "collect"))}
          </Suspense>
          {collectFiltered.length === 0 && (
            <div className="rd-empty" data-empty="collect">
              <p>
                {filtering
                  ? t("delivery.routes.emptyFiltered")
                  : t("delivery.routes.emptyCollect")}
              </p>
            </div>
          )}
        </section>
      )}

      {statusFilter === "DELIVERED" && (
        <section
          key="delivered"
          className="rd-list ros-cascade"
          data-band="delivered"
          ref={listRef}
          onKeyDown={listKeys}
        >
          <div className="rd-band-bar">
            <h3 className="rd-band-head">
              <span className="ros-sr-only">
                {t("delivery.routes.tabDelivered")}
              </span>
              {counts && <b>{bandCount(done.length, counts.deliveredToday)}</b>}
              <i aria-hidden="true" />
            </h3>
            {historyButton}
          </div>
          {pager}
          {done.filter((d) => pageIds.has(d.id)).map((d) => activeRow(d))}
          {done.length === 0 && (
            <div className="rd-empty" data-empty="delivered">
              <p>
                {filtering
                  ? t("delivery.routes.emptyFiltered")
                  : t("delivery.routes.emptyDelivered")}
              </p>
            </div>
          )}
        </section>
      )}
    </>
  );
});

/**
 * F6 — o seletor de entregador das duas linhas, agora em AVATARES por cima
 * do cartao (nota 7 do artefato aprovado), com quem esta NA RUA visivel.
 *
 * Antes so `AVAILABLE` era listado, e empilhar uma segunda parada em quem ja
 * saiu — o ganho que o proprio otimizador da tela promete — era impossivel
 * por aqui. Disponiveis vem primeiro, depois quem ja esta em rota, e a carga
 * (`activeCount`) aparece ao lado do nome: empilhar vira uma decisao
 * informada, nao um acidente. Um toque escolhe (`onPick`); o pai decide se
 * a escolha atribui na hora ou espera um motivo (troca).
 */
const CourierChooser = memo(function CourierChooser({
  couriers,
  value,
  disabled,
  ariaLabel,
  onPick,
}: {
  couriers: DeliveryCourier[];
  value: string;
  disabled?: boolean;
  ariaLabel: string;
  onPick: (courierId: string) => void;
}) {
  const { t } = useTranslation();
  const available = couriers.filter((c) => c.status === "AVAILABLE");
  const onRoute = couriers.filter((c) => c.status === "ON_ROUTE");
  const option = (c: DeliveryCourier) => (
    <button
      key={c.id}
      type="button"
      className="rd-chooser-opt"
      data-status={c.status}
      aria-pressed={value === c.id}
      disabled={disabled}
      onPointerDown={emberPointerDown}
      onClick={() => onPick(c.id)}
      title={
        c.status === "ON_ROUTE"
          ? t("delivery.routes.groupOnRoute")
          : t("delivery.couriers.team.available")
      }
    >
      <span className="rd-courier-av is-sm">{initialsOf(c.name)}</span>
      <span className="rd-chooser-identity">
        <strong className="rd-chooser-name" title={c.name}>
          {c.name}
        </strong>
        {/*
        DESPACHAR SEM SABER QUANTO PAGAR. O overview manda `payConfigured` (e
        so ele: nenhum valor de dinheiro viaja para esta tela), entao a marca
        aparece ANTES de a pessoa sair — ate aqui o sistema so descobria a
        falta no acerto, depois de ela ja ter rodado o dia inteiro.

        Ela NAO desabilita o botao: despachar quem ainda nao tem regua e
        decisao legitima de quem esta no balcao com o pedido pronto.
      */}
        {courierPayReady(c) === false && (
          <em className="rd-pay-chip">{t("delivery.couriers.pay.missing")}</em>
        )}
      </span>
      <small className="rd-chooser-state">
        {c.activeCount > 0
          ? t("delivery.routes.activeCount", { count: c.activeCount })
          : t(
              c.status === "ON_ROUTE"
                ? "delivery.routes.groupOnRoute"
                : "delivery.couriers.team.available",
            )}
      </small>
    </button>
  );
  return (
    <div className="rd-chooser" role="group" aria-label={ariaLabel}>
      {available.map(option)}
      {onRoute.map(option)}
      {available.length === 0 && onRoute.length === 0 && (
        <small className="rd-row-ago">
          {t("delivery.routes.courierPlaceholder")}
        </small>
      )}
    </div>
  );
});

/**
 * O CLIQUE SO PARA NO QUE E BOTAO.
 *
 * FOTO DO DONO, 18/09/2026: "eu fico clicando no card e nada muda, ele tem q
 * esperar ou clicar varias vezes". Nao era espera nem transicao — nao ha
 * `await` nem view transition nesse caminho. Era o evento sendo ENGOLIDO.
 *
 * `.rd-row-actions` tinha `stopPropagation` no CONTEINER, e o conteiner tem
 * `display: contents` (delivery-v2.css): ele nao desenha caixa nenhuma, mas
 * continua no caminho do evento. Dentro dele mora texto PURO — "saiu ha 17
 * min · R$ 48,00", o avatar do entregador, o cronometro — ou seja, o canto
 * direito do cartao, exatamente onde o olho pousa. Clicar ali nao selecionava
 * nada, e quem clica tres vezes sem resposta conclui, com razao, que a tela
 * esta lenta.
 *
 * A INTENCAO ORIGINAL CONTINUA VALENDO: apertar "Atribuir" nao pode acender a
 * brasa do botao E a da linha. Por isso a parada nao sumiu, ficou CONDICIONAL:
 * o evento para quando nasce de algo interativo, e passa quando nasce de
 * texto. `closest` sobe a arvore, entao o icone dentro do botao tambem conta
 * como botao.
 *
 * SO CONTA O QUE MORA DENTRO DO CONTEINER (11/10/2026). O proprio cartao tem
 * papel de botao (o atributo `role` das duas familias de linha) — e o
 * `closest` que sobe do texto do valor chegava nele.
 * A parada voltava a ser incondicional na pratica: clicar no valor, no
 * cronometro ou no avatar continuava sem selecionar nada, exatamente o
 * relato de 18/09. A Central montada em `o-cartao-e-a-ficha.behavior` clica
 * no valor e cobra a selecao.
 */
function paraSoNoBotao(event: {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  stopPropagation: () => void;
}) {
  const alvo = event.target;
  const conteiner = event.currentTarget;
  const interativo =
    alvo instanceof Element
      ? alvo.closest('button, a, input, select, textarea, [role="button"]')
      : null;
  if (
    interativo &&
    conteiner instanceof Element &&
    conteiner.contains(interativo)
  ) {
    event.stopPropagation();
  }
}

/*
 * U10 (27/09/2026): o nome e o endereco quebram em ate duas linhas com
 * reticencia (`delivery-v2.css`, secao 27); o texto INTEIRO fica no `title`
 * — e o endereco completo tambem no inspetor. Com bairro na linha, o titulo
 * leva o endereco junto: o bairro sozinho nao acha a casa.
 */
function whereTitle(d: DeliveryDto) {
  return d.neighborhood
    ? `${d.neighborhood} · ${d.addressLine}`
    : d.addressLine;
}

/*
 * U04 (27/09/2026): o motivo curto da fila de saidas, lido do servidor
 * (`queue-readiness.ts`). Sem fato, nada — nunca "pronto" por ausencia; e
 * nada aqui fala da presenca do motoboy.
 */
function QueueReasonLine({ d, nowMs }: { d: DeliveryDto; nowMs: number }) {
  const { t } = useTranslation();
  const reasons = queueReasons(d, nowMs);
  if (reasons.length === 0) return null;
  return (
    <span className="rd-row-kitchen" data-kitchen={reasons[0].kind}>
      {reasons
        .map((reason) =>
          reason.kind === "scheduled"
            ? t("delivery.queue.scheduled", { time: formatTime(reason.at) })
            : reason.kind === "inKitchen"
              ? t("delivery.queue.kitchen.inKitchen")
              : reason.at
                ? t("delivery.queue.kitchen.readyAt", {
                    time: formatTime(reason.at),
                  })
                : t("delivery.queue.kitchen.ready"),
        )
        .join(" · ")}
    </span>
  );
}

function useDeliveryDrafts(
  shared: DockDraftStore | undefined,
  delivery: DeliveryDto,
) {
  const drafts = useMemo(() => shared ?? createDockDraftStore(), [shared]);
  const key = dockDraftKey("delivery", delivery.id, delivery.version);
  const gestureKey = dockDraftKey("delivery-gesture", delivery.id, null);
  useLayoutEffect(() => {
    if (!shared) drafts.retain([key, gestureKey]);
  }, [drafts, shared, key, gestureKey]);
  useLayoutEffect(
    () => (shared ? undefined : () => drafts.clear()),
    [drafts, shared],
  );
  return { drafts, key, gestureKey };
}

const DeliveryRow = memo(function DeliveryRow({
  drafts: sharedDrafts,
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
  drafts?: DockDraftStore;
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
  const { t, i18n } = useTranslation();
  /*
   * A ESPERA LONGA E MEDIDA DE `placedAt`, DADO REAL DO SERVIDOR.
   *
   * A linha pendente assina o relogio (o mesmo tique por tela de
   * `live-clock.js`) so por isto: "ha 17 min" e o unico tempo honesto que uma
   * entrega parada tem. O tom "late" do cronometro da linha ativa NAO serve
   * aqui nem la — ele deriva de `simulationArrived`, que roda no MESMO relogio
   * simulado do ETA e por isso nunca atrasa.
   */
  const rowTime = useMemo(() => {
    const placedAtMs = Date.parse(d.placedAt);
    const scheduledForMs =
      typeof d.scheduledFor === "string" ? Date.parse(d.scheduledFor) : NaN;
    return {
      placedAtMs,
      projection: projectLiveClock(clock, (nowMs) => {
        const minutes = Math.max(0, Math.floor((nowMs - placedAtMs) / 60_000));
        const scheduled =
          Number.isFinite(scheduledForMs) && scheduledForMs > nowMs;
        // String keeps an unreadable placedAt (NaN) stable between ticks too.
        return `${minutes}:${scheduled}`;
      }),
    };
  }, [clock, d.placedAt, d.scheduledFor]);
  const nowMs = useSyncExternalStore(
    clock.subscribe,
    rowTime.projection.getSnapshot,
    rowTime.projection.getSnapshot,
  );
  const waitedMinutes = Math.max(
    0,
    Math.floor((nowMs - rowTime.placedAtMs) / 60_000),
  );
  const waitingLong =
    Number.isFinite(waitedMinutes) &&
    waitedMinutes >= PENDING_LONG_WAIT_MINUTES;
  /*
   * ATRIBUIR abre o seletor de entregadores por cima do cartao; a escolha
   * atribui na hora (`onAssign`). DESISTIR pede o motivo ali mesmo.
   */
  const { drafts, key: draftKey } = useDeliveryDrafts(sharedDrafts, d);
  const [choosing, setChoosing] = useDockDraft(
    drafts,
    draftKey,
    "choosing",
    false,
  );
  const [giving, setGiving] = useDockDraft(drafts, draftKey, "giving", false);
  const [giveReason, setGiveReason] = useDockDraft(
    drafts,
    draftKey,
    "giveReason",
    "",
  );
  // Mesmo minimo do servidor (3 a 200). Pedir menos aqui so empurraria a
  // recusa para depois do toque.
  const giveReady = giveReason.trim().length >= 3;
  const closeGive = () => {
    setGiving(false);
    setGiveReason("");
  };
  const secondary = canCancel || canCallIfoodDriver || Boolean(noticeHref);
  /*
   * O cartao selecionado continua nos 84px do mockup (anel, superficie
   * elevada, botao da marca). As acoes secundarias (iFood, Avisar, Desistir)
   * so abrem a segunda linha quando o operador pede, pelo botao "mais"
   * (44px) a direita do principal — como o seletor de entregadores, que
   * tambem abre por cima do cartao. Sair da selecao fecha a linha.
   */
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (!selected) setMoreOpen(false);
  }, [selected]);
  const showMore = choosing || giving || (selected && moreOpen);
  return (
    <article
      className={`rd-row${selected ? " is-sel" : ""}`}
      // O ESTADO VAI PARA O CSS, nao a cor. `delivery-v2.css` escolhe
      // `--rd-tone` a partir daqui e o propaga para coluna, codigo, valor e
      // botao, do mesmo jeito que `data-reason` faz em Mesas. A cor continua
      // nascendo uma vez so, em `geo-sim.ts`, entao a legenda do mapa e a
      // lista nao tem como divergir.
      data-status={d.status}
      data-delivery-id={d.id}
      // Passou do limite de espera: a folha troca o tom para perigo e a
      // coluna respira. O pino do mapa recebe o MESMO atributo (geo-sim.ts,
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
      <div className="rd-row-main">
        <span className="rd-row-code">
          {d.code}
          {d.routeSeq != null ? ` · ${d.routeSeq}` : ""}
        </span>
        <strong className="rd-row-who" title={d.customerName}>
          {d.customerName}
        </strong>
        {d.brandName ? <span className="rd-row-brand">{d.brandName}</span> : null}
        <span className="rd-row-where" title={whereTitle(d)}>
          {d.neighborhood ?? d.addressLine}
          {d.distanceMeters != null && (
            <>
              {" · "}
              <b>{km(d.distanceMeters, i18n.language)} km</b>
            </>
          )}
        </span>
        {/*
          A FRASE FICA DO LADO DA FRASE, E O NUMERO DO LADO DO NUMERO
          (19/09/2026).

          O carimbo era "saiu ha 17 min · R$ 12,60" — uma FRASE — dentro da
          coluna direita, que mede o botao (84px). Toda frase de 150px numa
          coluna de 84 quebra, e a captura do dono mostrou o pior caso:
          "teste Canalle" partido, "R$ 20,00" grudado nele e o separador "·"
          sozinho numa terceira linha.

          Encolher a fonte so adiaria. O que estava errado era o LUGAR: a
          coluna direita e a coluna dos alinhados (avatar, selo, botao), e a
          coluna esquerda e a das frases, onde ha ~200px. O tempo foi para a
          esquerda, embaixo do endereco; o dinheiro ficou a direita, sozinho,
          onde o olho do operador ja o procura.
        */}
        <span
          className="rd-row-ago"
          title={t("delivery.routes.pendingFor", { count: waitedMinutes })}
        >
          {waitedMinutes >= 1
            ? t("delivery.routes.waitedFor", { count: waitedMinutes })
            : t("delivery.routes.justNow")}
        </span>
        <QueueReasonLine d={d} nowMs={nowMs} />
        {/* Pilula do Sob Demanda: REQUESTED e "procurando", nunca "resolvido".
            So aparece quando ha estado conhecido — ausencia de dado nao vira
            pilula fantasma. */}
        {ifoodStatus !== null && (
          <span className={`rd-ifood-pill is-${ifoodStatus.toLowerCase()}`}>
            {t(`delivery.ifoodDriver.pill.${ifoodStatus}`)}
          </span>
        )}
      </div>
      <div
        className="rd-row-actions"
        // Para SO no que e botao: apertar "Atribuir" nao pode acender a brasa
        // do botao E a da linha, mas clicar no relogio ou no valor — texto
        // puro, no canto onde o olho pousa — tem de selecionar o cartao.
        onClick={paraSoNoBotao}
        onPointerDown={paraSoNoBotao}
      >
        <span className="rd-row-side">
          <span className="rd-row-money">
            <b>{brl(d.totalCents)}</b>
          </span>
          {canAssign && (
            <button
              type="button"
              className="rd-btn rd-btn-act"
              onPointerDown={emberPointerDown}
              disabled={busy}
              aria-expanded={choosing}
              onClick={() => {
                setChoosing((value) => !value);
                closeGive();
              }}
            >
              <span className="rd-btn-av">
                <UserPlus size={16} aria-hidden="true" />
              </span>
              {t("delivery.routes.assign")}
            </button>
          )}
        </span>
        {/* O "..." NAO ESPERA SELECAO. Ate aqui ele so nascia depois de o
            operador acertar a metade ESQUERDA do cartao — a metade que nao
            era engolida —, entao o caminho obrigatorio ate qualquer acao era
            clique, o botao NASCE, clique de novo. Quem mirava o lado direito
            clicava tres vezes e nao via nada aparecer. Agora ele existe
            sempre que ha o que mostrar, e abri-lo SELECIONA o cartao: abrir o
            menu de um pedido e trabalhar naquele pedido. */}
        {secondary && (
          <button
            type="button"
            className="rd-btn rd-btn-more"
            onPointerDown={emberPointerDown}
            aria-expanded={moreOpen}
            aria-label={t("delivery.routes.moreActions")}
            title={t("delivery.routes.moreActions")}
            onClick={() => {
              onSelect(d.id);
              setMoreOpen((value) => !value);
              setChoosing(false);
              closeGive();
            }}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        )}
        {showMore && (
          <div className="rd-row-more">
            {canAssign && choosing && (
              <>
                <CourierChooser
                  couriers={couriers}
                  value=""
                  disabled={busy}
                  ariaLabel={t("delivery.routes.assignAria", { code: d.code })}
                  onPick={(courierId) => {
                    onAssign(d.id, courierId);
                    setChoosing(false);
                  }}
                />
                <button
                  className="rd-btn"
                  type="button"
                  onPointerDown={emberPointerDown}
                  onClick={() => setChoosing(false)}
                >
                  {t("delivery.routes.cancelBack")}
                </button>
              </>
            )}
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
            {!choosing && !giving && (
              <>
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
                {/* B4 camada 1: abre o WhatsApp DO OPERADOR com o texto pronto.
                    E um link e nao um botao de proposito — o alvo e outro
                    aplicativo, e o operador precisa poder abrir em outra aba. */}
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
                {/* Desistir fica por ULTIMO na fileira: a acao comum e
                    atribuir, e desistir e a saida — nao pode competir pelo
                    mesmo canto da tela que o botao usado o tempo todo. */}
                {canCancel && (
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
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
});

/**
 * OS MOTIVOS DO CODIGO QUE A DOCA SABE DIZER — e o silencio quando nao sabe.
 *
 * O servidor decide entre dois (`delivery-door-code.ts`): `VALOR_ALTO`, quando
 * o motoboy vai receber mais que o limite na porta, e `VALOR_DESCONHECIDO`,
 * quando nao ha conta nem ticket sustentando o numero — e ai a exigencia nasce
 * de uma IGNORANCIA, nao de um valor.
 *
 * O MAPA E ABERTO DE PROPOSITO, e a ausencia cai no `null`. `codeReason` e uma
 * coluna: pode chegar vazia, e pode chegar com um motivo que esta versao da
 * tela ainda nao conhece. Nos dois casos o selo diz so que a parada espera
 * codigo — escolher `VALOR_ALTO` no chute poria um numero alto na cabeca do
 * operador numa entrega em que o sistema so admitiu nao saber.
 */
const CODE_REASON_KEYS: Record<string, string> = {
  VALOR_ALTO: "delivery.routes.codeReasonHighValue",
  VALOR_DESCONHECIDO: "delivery.routes.codeReasonUnknownValue",
};

const ActiveRow = memo(function ActiveRow({
  drafts: sharedDrafts,
  d,
  runStop,
  selected,
  couriers,
  busy,
  clock,
  simSpeed,
  canAssign,
  canDispatch,
  canDeliver,
  canConfirmReturn,
  canWaiveCode,
  noticeHref,
  onSelect,
  onWaiveCode,
  onReassign,
  onUnassign,
  onDispatch,
  onDeliver,
  onReturn,
}: {
  drafts?: DockDraftStore;
  d: DeliveryDto;
  /**
   * O posto desta parada na pilha da corrida — `null` na entrega solta, e ai
   * o cartao e exatamente o de hoje. Ele chega pronto de `runBands.slots`
   * (identidade estavel: o `memo` desta linha depende disso).
   */
  runStop: RunStopSlot | null;
  selected: boolean;
  couriers: DeliveryCourier[];
  busy: boolean;
  clock: LiveClock;
  simSpeed: number;
  canAssign: boolean;
  canDispatch: boolean;
  canDeliver: boolean;
  canConfirmReturn: boolean;
  /** `delivery.code.waive`: sem ela a acao de liberar nem nasce no cartao. */
  canWaiveCode: boolean;
  /** B4: `null` quando o telefone nao permite montar o `wa.me` com certeza. */
  noticeHref: string | null;
  onSelect: (id: string) => void;
  onWaiveCode: (id: string, reason: string) => void;
  onReassign: (
    id: string,
    courierId: string,
    reason: string,
    version: number,
  ) => void;
  onUnassign: (id: string) => void;
  onDispatch: (id: string, trigger?: HTMLElement) => void;
  onDeliver: (id: string) => void;
  onReturn: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  /*
   * ABRIR O PLANEJADOR: O TOQUE ACENDE AQUI, O PAINEL VEM NA TAREFA SEGUINTE.
   * Abrir re-renderiza a Central inteira (painel, doca escondida, mapa), e
   * no mesmo render do clique isso segurava o primeiro quadro (p95 158 ms no
   * pico). O botao fica ocupado so nesta linha; `onDispatch` e o fim do
   * ocupado saem juntos, num render so, em `afterPaint`.
   *
   * Ocupado e `aria-busy` (o CSS apaga o botao), nao `disabled`: desabilitar
   * o botao que tem o foco faz o Chromium tirar o foco e recalcular estilo e
   * layout da pagina DENTRO do toque (medido por trace: ~30 ms de layout no
   * perfil pico, sob carga). O toque duplo morre no `if (opening)`.
   */
  const {
    drafts,
    key: draftKey,
    gestureKey,
  } = useDeliveryDrafts(sharedDrafts, d);
  const [opening, setOpening] = useDockDraft(
    drafts,
    gestureKey,
    "opening",
    false,
  );
  // Atribuida assina o relogio tambem: "ha N min" e a idade de `placedAt`,
  // o mesmo tempo honesto da pendente (a atribuida ainda nao saiu).
  const nowMs = useDeliveryClock(
    clock,
    d.status === "ASSIGNED" ||
      d.status === "DISPATCHED" ||
      (d.status === "DELIVERED" && !d.returnedAt),
  );
  /*
   * O SELO DE CHEGADA E O CARIMBO DO SERVIDOR, NAO O CRONOMETRO.
   *
   * `arrivedAt` so existe quando o motoboy tocou "Cheguei" no portal — o
   * servidor grava a hora dele com `arrivedLatitude`/`arrivedLongitude`. Era
   * `simulationArrived` quem acendia este selo, e o entregador simulado chega
   * SEMPRE na hora: bastava o ETA vencer para o cartao ficar verde e escrever
   * "chegou ao destino" com o motoboy ainda no transito, ou sem ele ter nem
   * aberto o link. Era esse verde que fazia o "Cheguei" de verdade parecer
   * ter funcionado quando nada dele tinha chegado a tela.
   */
  const arrived = Boolean(d.arrivedAt);
  /*
   * `simulationArrived` continua andando o veiculo no mapa e TINGINDO o
   * cronometro — e uma leitura do tempo PROMETIDO, nada mais. Sem carimbo ele
   * so diz que passou do horario previsto; a palavra "chegou" nao e dele.
   */
  const etaSpent = simulationArrived(d, nowMs, simSpeed);
  /*
   * O QUE O MOTOBOY JA DISSE, pelo link — e so o que o SERVIDOR mandou.
   *
   * A simulacao nunca decide PALAVRA: era ela quem escolhia entre "Confirmar
   * chegada" e "Entregar", entre "Confirmar retorno" e "Voltando a loja", e
   * era ela quem escrevia "chegou ao destino" — e o motoboy simulado chega
   * sempre na hora, entao a tela afirmava chegada que ninguem tinha visto.
   * Agora quem fala e o carimbo do servidor, ou ninguem fala.
   */
  const report = courierReportState(d);
  const reportText = report ? courierReportText(report, t) : null;
  const waitedMinutes =
    d.status === "ASSIGNED"
      ? Math.max(0, Math.floor((nowMs - Date.parse(d.placedAt)) / 60_000))
      : null;
  /**
   * F6 — reatribuir na linha ATIVA, que era a linha sem clique.
   *
   * Trocar so e oferecido antes do despacho: com a moto na rua, a troca
   * precisa passar por cancelar/desatribuir, que sabe o que fazer com a
   * rota, o prazo e o dinheiro ja em campo. A troca chama `/reassign`, que
   * pede MOTIVO (o servidor exige de 3 a 200 caracteres, e ele vai para a
   * trilha de auditoria) e a versao da linha (`If-Match`).
   */
  const [swapping, setSwapping] = useDockDraft(
    drafts,
    draftKey,
    "swapping",
    false,
  );
  const [swapCourierId, setSwapCourierId] = useDockDraft(
    drafts,
    draftKey,
    "swapCourierId",
    "",
  );
  const [swapReason, setSwapReason] = useDockDraft(
    drafts,
    draftKey,
    "swapReason",
    "",
  );
  const closeSwap = () => {
    setSwapping(false);
    setSwapCourierId("");
    setSwapReason("");
  };
  const swapReady = Boolean(swapCourierId) && swapReason.trim().length >= 3;
  const canReassign = canAssign && d.status === "ASSIGNED";
  /**
   * A PARADA QUE ESPERA CODIGO — e por que ela espera.
   *
   * Sem isto o operador atendia o telefone do motoboy travado na porta sem
   * entender por que o "Entreguei" dele nao passava: a exigencia nasce no
   * despacho, o cliente le o numero no rastreio publico, e a doca nao dizia
   * nada. O selo responde a pergunta do operador antes de ele precisar
   * perguntar — e diz o MOTIVO, quando o servidor manda um que a tela conhece.
   *
   * O VALOR DO CODIGO NAO CHEGA ATE AQUI, e nao e falta: `requiresCode`,
   * `codeReason` e `codeAttemptsLeft` sao tudo o que o servidor projeta. Quem
   * le o numero e o cliente, na porta; um codigo no painel viraria um codigo
   * ditado por telefone, e ai ele nao prova mais que alguem chegou.
   */
  const awaitsCode = Boolean(d.requiresCode);
  const codeAttemptsLeft = d.codeAttemptsLeft;
  /*
   * ZERO E ZERO; `null` E "NAO HA CODIGO PENDENTE", nao "cinco tentativas".
   * A comparacao e estrita de proposito: `!codeAttemptsLeft` diria "travada"
   * para a entrega que nunca exigiu codigo.
   */
  const codeLocked = awaitsCode && codeAttemptsLeft === 0;
  const codeReasonKey = d.codeReason ? CODE_REASON_KEYS[d.codeReason] : null;
  /*
   * A CONTAGEM SO APARECE QUANDO O SERVIDOR A MANDA. Um numero suposto aqui
   * viraria "restam 5 tentativas" numa entrega que ja tinha gasto quatro.
   */
  const codeAttemptsText =
    !codeLocked && typeof codeAttemptsLeft === "number" && codeAttemptsLeft > 0
      ? t("delivery.routes.codeAttempts", { count: codeAttemptsLeft })
      : null;
  /**
   * LIBERAR: o motivo e escrito no MESMO campo que a troca e a desistencia ja
   * usam (`.rd-swap-reason`), aberto na segunda linha do cartao. Um dialogo
   * proprio so para este motivo seria uma segunda maneira de pedir a mesma
   * coisa, e o operador teria de aprender as duas.
   */
  const [waiving, setWaiving] = useDockDraft(
    drafts,
    draftKey,
    "waiving",
    false,
  );
  const [waiveReason, setWaiveReason] = useDockDraft(
    drafts,
    draftKey,
    "waiveReason",
    "",
  );
  const closeWaive = () => {
    setWaiving(false);
    setWaiveReason("");
  };
  // Mesmo minimo do servidor (3 a 200). Pedir menos aqui so empurraria a
  // recusa para depois do toque.
  const waiveReady = waiveReason.trim().length >= 3;
  const canWaive = canWaiveCode && awaitsCode;
  // Contagem regressiva do prazo — no MESMO relogio simulado do marcador, para
  // marcador e cronometro contarem a mesma historia (ETA real acelerado a vista).
  let timer: { text: string; tone: "ok" | "warn" | "late" | "arrived" } | null =
    null;
  /**
   * A LINHA DE PROGRESSO (2px) so existe com dado real: `dispatchedAt` e
   * `routeDurationSec` vem do servidor (OSRM, congelado no despacho) e o
   * tempo decorrido e o do relogio da tela (`nowMs`) — nunca GPS, nunca o
   * acelerador. Com a simulacao acelerada (10x/60x) a barra SAI: o relogio
   * simulado nao vira dado, e uma barra no tempo real ao lado de um
   * cronometro acelerado contaria duas historias no mesmo cartao.
   */
  let progress: number | null = null;
  let outMinutes: number | null = null;
  /*
   * NA PARADA ENCADEADA O CRONOMETRO CONTA CONTRA A PROMESSA, NAO CONTRA A
   * PERNA — e este era um relogio que mentia sozinho.
   *
   * `routeDurationSec` e a medicao da PROPRIA perna (parada anterior -> esta);
   * `dispatchedAt` e a saida da LOJA, e e o mesmo carimbo nas tres paradas da
   * ida. Na parada 2 de uma corrida, portanto, a conta comparava oito minutos
   * de percurso com vinte minutos de relogio: o cartao escrevia "no horario
   * previsto" com a moto ainda na primeira casa. `simulationArrived` — que
   * TINGE este mesmo cronometro — ja media contra `etaMinutes`, cumulativo
   * desde a loja; as duas leituras do mesmo cartao se contradiziam.
   *
   * A primeira parada e a entrega solta ficam INTOCADAS: ali a perna E o
   * percurso desde a loja, e `countdownSec` e literalmente `routeDurationSec`.
   */
  const countdownSec =
    (runStop && runStop.index > 1 ? promisedFromStoreSec(d) : null) ??
    d.routeDurationSec;
  // A tentativa encerrada (4.8) nao conta ate o cliente: ninguem vai la.
  if (
    d.status === "DISPATCHED" &&
    !d.attemptEndedAt &&
    d.dispatchedAt &&
    countdownSec
  ) {
    const realElapsedSec = (nowMs - Date.parse(d.dispatchedAt)) / 1000;
    const elapsedSec = realElapsedSec * simSpeed;
    const remMin = (countdownSec - elapsedSec) / 60;
    if (simSpeed === 1)
      progress = Math.min(1, Math.max(0, realElapsedSec / countdownSec));
    if (arrived)
      timer = { text: t("delivery.routes.timerArrived"), tone: "arrived" };
    else if (etaSpent || remMin <= 0.2)
      timer = { text: t("delivery.routes.timerEtaSpent"), tone: "warn" };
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
    /*
     * A VOLTA E CONTADA DA CONCLUSAO DA ULTIMA PARADA, NAO DO DINHEIRO
     * (26/09/2026). `deliveredAt` e o relogio da porta — o toque do motoboy o
     * grava e a baixa o preserva — e e dele que a moto sai rumo a loja. Ate
     * aqui este ramo exigia `settledAt`, e o cartao ficava sem previsao de
     * volta enquanto o operador nao recebia o dinheiro: a mesma moto que o
     * mapa ja desenhava voltando. Dinheiro pendente continua visivel pelo
     * relato (`report`), nao pelo silencio do cronometro.
     */
    !d.returnedAt &&
    d.deliveredAt &&
    d.returnRouteDurationSec &&
    /*
     * O CRONOMETRO DA VOLTA CALA QUANDO O SERVIDOR FALA.
     *
     * Ele conta `returnRouteDurationSec` desde a conclusao e, passado o
     * tempo, so pode dizer que a previsao venceu — no MESMO cartao em que o
     * servidor pode estar dizendo "Retorno atrasado, confirmar". O relato do
     * servidor vence o relogio da tela.
     */
    !report
  ) {
    const elapsedSec = ((nowMs - Date.parse(d.deliveredAt)) / 1000) * simSpeed;
    const remMin = (d.returnRouteDurationSec - elapsedSec) / 60;
    /*
     * ETA VENCIDO NAO E RETORNO. Ate 26/09/2026 este ramo escrevia "voltou"
     * quando o tempo medido acabava — uma afirmacao de presenca fisica que
     * nenhum fato sustentava (o carimbo da volta e `returnedAt`, e este ramo
     * so existe sem ele). Agora ele diz o unico que sabe: a previsao passou.
     */
    if (etaSpent || remMin <= 0.2)
      timer = { text: t("delivery.routes.timerReturnSpent"), tone: "warn" };
    else
      timer = {
        text: t("delivery.routes.timerReturnEta", {
          count: Math.max(1, Math.round(remMin)),
        }),
        tone: remMin < 3 ? "warn" : "ok",
      };
  }
  // "saiu ha N min": diferenca entre o relogio que a linha ja assina e o
  // carimbo `dispatchedAt` do servidor — nunca um relogio proprio.
  if (d.status === "DISPATCHED" && d.dispatchedAt) {
    outMinutes = Math.max(
      0,
      Math.floor((nowMs - Date.parse(d.dispatchedAt)) / 60_000),
    );
  }
  /*
   * O SLOT DA FRASE TROCA DE DONO NA PARADA ENCADEADA.
   *
   * "saiu ha 17 min" e verdade sobre a MOTO: `dispatchedAt` e o mesmo carimbo
   * nas tres paradas, entao a frase aparecia TRIPLICADA numa ida de tres, e
   * na ultima linha ela era pior que repeticao — a moto nem comecou a andar
   * em direcao aquela casa. Ela subiu para o cabecalho da pilha, que e quem
   * fala pela moto.
   *
   * O que desce para ca e o CRONOMETRO DESTA parada, com o tom dele: ele
   * morava na coluna direita, que mede o botao (84px), e aqui tem ~200px. E a
   * mudanca de 19/09/2026 ("o tempo e uma frase, e frase mora na coluna das
   * frases") levada as ultimas consequencias. Sem cronometro nao ha frase: um
   * slot vazio e melhor que repetir o cabecalho.
   */
  const agoText: string | null = runStop
    ? (timer?.text ?? null)
    : outMinutes != null
      ? t("delivery.routes.dispatchedAgo", { count: outMinutes })
      : waitedMinutes != null
        ? waitedMinutes >= 1
          ? t("delivery.routes.waitedFor", { count: waitedMinutes })
          : t("delivery.routes.justNow")
        : timer
          ? timer.text
          : (d.courierName ?? t("delivery.routes.noCourier"));
  const initials = d.courierName ? initialsOf(d.courierName) : null;
  /*
   * O cartao mede 84px tambem selecionado (mockup): em rota mostra avatar,
   * ETA e "saiu ha N min"; ENTREGAR e RETORNOU vivem na segunda linha, que o
   * botao "mais" (44px) do cartao selecionado abre a pedido, junto de
   * Trocar/Tirar/Avisar — os mesmos handlers. Sair da selecao fecha a linha.
   */
  /*
   * OS DOIS BOTOES TROCARAM DE PERGUNTA, e e por isso que os dois mudaram.
   *
   * A baixa vale enquanto o dinheiro nao entrou — inclusive, e principalmente,
   * na entrega que o motoboy ja marcou. O retorno so vale DEPOIS da baixa,
   * porque o servidor recusa antes disso (`confirmReturn` exige
   * `status DELIVERED && settledAt`): oferecer o clique antes era vender uma
   * acao que volta erro, e com a baixa sumida ele seria o unico botao do
   * cartao — o que o operador ia apertar.
   */
  // A tentativa encerrada nao se baixa (409 DELIVERY_ATTEMPT_ENDED, 4.5):
  // o Recolher recebe a mercadoria de volta.
  const podeBaixar =
    canDeliver &&
    (d.status === "DISPATCHED" || d.status === "DELIVERED") &&
    !d.attemptEndedAt &&
    !d.settledAt;
  const primary =
    podeBaixar ||
    (canConfirmReturn &&
      d.status === "DELIVERED" &&
      Boolean(d.settledAt) &&
      !d.returnedAt);
  const secondary =
    canReassign ||
    canWaive ||
    Boolean(noticeHref) ||
    (canAssign && d.status === "ASSIGNED") ||
    primary;
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (!selected) setMoreOpen(false);
  }, [selected]);
  const showMore = swapping || waiving || (selected && moreOpen);
  return (
    <article
      className={`rd-row${selected ? " is-sel" : ""}${arrived ? " is-arrived" : ""}`}
      // Mesmo contrato da fila de pendentes: o estado desce como dado e o
      // tom e decidido na folha.
      data-status={d.status}
      data-delivery-id={d.id}
      // O relato do motoboy desce como dado ao lado do estado: a folha decide
      // o tom (o retorno vencido pinta a coluna esquerda de perigo).
      data-report={report?.kind}
      /* A espera pelo codigo tambem e ESTADO, entao ela desce como dado e a
         folha a leva para a BORDA ESQUERDA — nunca para o vermelho da marca,
         que diz "e este cartao" e nao "este cartao esta preso". `locked` e a
         entrega que so a loja destrava. */
      data-code={codeLocked ? "locked" : awaitsCode ? "waiting" : undefined}
      /* A parada de uma corrida nao e mais empilhada com as irmas: a corrida
         virou cartao (`RunCard`), e esta linha so aparece no inspetor e no
         historico. A cadeia continua dita pela pilula "2/3" abaixo. */
      style={{ "--rd-vt": `rd-${d.id}` } as CSSProperties}
      role="button"
      tabIndex={0}
      onPointerDown={emberPointerDown}
      aria-pressed={selected}
      /* Na pilha, o rotulo carrega o posto e o entregador: quem navega por
         leitor de tela nao ve a proximidade nem o fio, e sem isso "entrega
         D-E23FB5 de Maria" nao diz que ela e a segunda das tres do Joao. */
      aria-label={
        runStop
          ? t("delivery.routes.selectRunStopAria", {
              code: d.code,
              customer: d.customerName,
              index: runStop.index,
              total: runStop.total,
              courier: runStop.courierName,
            })
          : t("delivery.routes.selectDeliveryAria", {
              code: d.code,
              customer: d.customerName,
            })
      }
      onClick={() => onSelect(d.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(d.id);
        }
      }}
    >
      <div className="rd-row-main">
        {/*
          DOIS IRMAOS, E NAO UMA STRING SO — a ordem de corte estava invertida
          (19/09/2026).

          Os tres campos eram concatenados num unico `<span>` com o NOME por
          ultimo, e `.rd-row-code` trunca com reticencia. Como o elemento era
          um so, a reticencia caia sempre no fim: o codigo ("D-E23FB5", que o
          operador nunca digita) e a sequencia da rota ("1") ficavam intactos,
          e o NOME da pessoa — o unico campo legivel por gente — virava
          "teste …". Cortava-se o que importa para preservar o que nao importa.

          Separados, a reticencia continua existindo e passa a comer o campo
          certo, e so quando o nome de fato nao couber.
        */}
        <span className="rd-row-ident">
          <span className="rd-row-code">
            {d.code}
            {/* NA PILHA O SUFIXO SAI: a pilula ao lado passou a ser dona da
                ordem, e "D-E23FB5 · 2" seguido de "2/3" diria a mesma coisa
                duas vezes — com o numero solto significando menos. Fora da
                pilha ele fica: e a unica pista de sequencia que aquela linha
                tem. */}
            {runStop == null && d.routeSeq != null ? ` · ${d.routeSeq}` : ""}
          </span>
          {/*
            A PILULA DA CADEIA — "2/3", e nao "2".
            O denominador e o que transforma um numero de rota (que o operador
            nunca soube ler) numa resposta a "o que falta": ele diz o tamanho
            da IDA INTEIRA, mesmo quando a faixa so desenha duas linhas.
            `data-lead` marca a parada que a moto faz AGORA — a MESMA
            `leadStopId` que poe a moto no mapa, para o cartao marcado e o
            veiculo desenhado nunca apontarem casas diferentes. O sinal dela e
            o PREENCHIMENTO, nao a cor: cor sozinha nao e sinal.
            O "2/3" e `aria-hidden` e a frase inteira vem ao lado, porque
            "dois barra tres" nao e o que um leitor de tela deve dizer.
          */}
          {runStop && (
            <b
              className="rd-run-step"
              data-lead={runStop.lead ? "" : undefined}
              title={t("delivery.routes.runStepTitle", {
                index: runStop.index,
                total: runStop.total,
                courier: runStop.courierName,
              })}
            >
              <span aria-hidden="true">
                {runStop.index}
                <i>/</i>
                {runStop.total}
              </span>
              <span className="ros-sr-only">
                {t(
                  runStop.lead
                    ? "delivery.routes.runStepLeadAria"
                    : "delivery.routes.runStepAria",
                  { index: runStop.index, total: runStop.total },
                )}
              </span>
            </b>
          )}
          {d.status === "ASSIGNED" && d.courierName && (
            <span className="rd-row-courier-name">{d.courierName}</span>
          )}
        </span>
        <strong className="rd-row-who" title={d.customerName}>
          {d.customerName}
        </strong>
        {d.brandName ? <span className="rd-row-brand">{d.brandName}</span> : null}
        <span className="rd-row-where" title={whereTitle(d)}>
          {d.neighborhood ?? d.addressLine}
          {d.distanceMeters != null && (
            <>
              {" · "}
              <b>{km(d.distanceMeters, i18n.language)} km</b>
            </>
          )}
        </span>
        {/*
          O TEMPO E UMA FRASE, e frase mora na coluna das frases.

          Ele vinha grudado no dinheiro na coluna direita ("teste Canalle ·
          R$ 20,00"), que mede 84px — a largura do botao. A captura do dono
          mostrou as tres linhas em que isso quebrava. Aqui ele tem ~200px e
          cabe inteiro; o dinheiro ficou sozinho a direita, onde o olho do
          operador ja o procura.
        */}
        {agoText !== null && (
          <span
            className="rd-row-ago"
            /* O tom do cronometro viaja junto com ele: na pilha esta frase E
               o cronometro, e um "no horario previsto" cinza ao lado de um
               "em 2 min" cinza esconderia justamente a linha que urge. */
            data-eta={runStop && timer ? timer.tone : undefined}
            title={
              waitedMinutes != null
                ? t("delivery.routes.pendingFor", { count: waitedMinutes })
                : undefined
            }
          >
            {agoText}
          </span>
        )}
        {/* U04: so na fila de saidas (ainda nao saiu) — nunca na rua. */}
        {d.status === "ASSIGNED" && <QueueReasonLine d={d} nowMs={nowMs} />}
        {/* O relato vira uma frase no cartao, nao um enfeite: ele diz o que
            AINDA FALTA (a baixa, a confirmacao do retorno) e a acao dele
            continua na segunda linha, sem mudar de dono.

            E ELE APARECE AQUI UMA VEZ SO. A frase ja foi tambem rotulo do
            botao logo abaixo: o cartao dizia "Entregue pelo motoboy ·
            confirmar" duas vezes, e no ramo da volta o botao que CONFIRMA O
            RETORNO passava a se chamar "Voltando · previsto 14:32" — um
            estado, nao uma acao, ao lado de uma operacao que registra
            dinheiro. Botao tem VERBO, e o verbo nao muda com o relato. */}
        {reportText && (
          <span className="rd-row-report" data-tone={report?.tone}>
            {reportText}
          </span>
        )}
        {/*
          O SELO DO CODIGO DA PORTA — a frase que faltava ao operador.

          Ele diz POR QUE a parada espera, lendo `codeReason`, e quando o
          servidor nao manda motivo (coluna vazia, ou motivo que esta versao
          nao conhece) ele NAO inventa um: diz so que a parada espera codigo.
          Onde o sistema nao sabe, ele diz que nao sabe.

          Esgotadas as tentativas, a frase muda inteira e e a unica que o
          cartao mostra: o motoboy nao consegue mais tentar, e so a loja
          destrava. Este e o momento em que o operador PRECISA da informacao —
          e uma contagem "restam 0" ao lado seria a mesma frase dita duas
          vezes, uma delas convidando a tentar de novo.
        */}
        {awaitsCode && (
          <span
            className="rd-code-seal"
            data-code={codeLocked ? "locked" : "waiting"}
          >
            {codeLocked ? (
              <Lock size={12} aria-hidden="true" />
            ) : (
              <KeyRound size={12} aria-hidden="true" />
            )}
            <span>
              {codeLocked
                ? t("delivery.routes.codeLocked")
                : codeReasonKey
                  ? t(codeReasonKey)
                  : t("delivery.routes.codeWaiting")}
            </span>
            {codeAttemptsText && <b>{codeAttemptsText}</b>}
          </span>
        )}
      </div>
      <div
        className="rd-row-actions"
        // Para SO no que e botao: apertar "Atribuir" nao pode acender a brasa
        // do botao E a da linha, mas clicar no relogio ou no valor — texto
        // puro, no canto onde o olho pousa — tem de selecionar o cartao.
        onClick={paraSoNoBotao}
        onPointerDown={paraSoNoBotao}
      >
        <span className="rd-row-side">
          {/* NA PILHA O AVATAR NAO NASCE: quem esta na rua e dito UMA vez, no
              cabecalho, e o cronometro foi para a coluna das frases. A coluna
              mantem `inline-size: var(--rd-action-w)` — nada se mexe de
              lugar; o que ela devolve sao ~36px de texto por linha. */}
          {runStop == null &&
            (d.status === "DISPATCHED" ||
              (d.status === "DELIVERED" && !d.settledAt)) &&
            initials && (
              <span
                className="rd-row-courier"
                title={d.courierName ?? undefined}
              >
                <span className="rd-courier-av is-sm" aria-hidden="true">
                  {initials}
                </span>
              </span>
            )}
          {/* O CRONOMETRO SAIU DE DENTRO DO AVATAR (19/09/2026).
              Ao lado do avatar sobravam ~60px e "em 6 min" precisa de 62:
              a frase quebrava em duas linhas ou era decepada. Como IRMAO
              ele recebe a coluna inteira (`--rd-action-w`), e o `title` do
              `.rd-row-courier` volta a dizer SO o nome de quem esta na rua
              — antes ele cobria o cronometro junto, e passar o mouse no
              tempo mostrava o nome. */}
          {runStop == null &&
            (d.status === "DISPATCHED" ||
              (d.status === "DELIVERED" && !d.settledAt)) &&
            timer && (
              <b className="rd-row-eta" data-eta={timer.tone}>
                {timer.text}
              </b>
            )}
          <span className="rd-row-money">
            <b>{brl(d.totalCents)}</b>
          </span>
          {canDispatch && d.status === "ASSIGNED" && (
            <button
              type="button"
              className="rd-btn rd-btn-act"
              onPointerDown={emberPointerDown}
              disabled={busy}
              aria-busy={opening || undefined}
              onClick={(event) => {
                if (opening || drafts.read(gestureKey, "opening", false))
                  return;
                const trigger = event.currentTarget;
                setOpening(true);
                afterPaint(() => {
                  try {
                    if (!drafts.isRetained(draftKey)) return;
                    onDispatch(d.id, trigger);
                  } finally {
                    setOpening(false);
                  }
                });
              }}
              title={t("delivery.routes.chooseRoute")}
            >
              <span className="rd-btn-av is-solid">{initials ?? "—"}</span>
              {t("delivery.routes.dispatchCta")}
            </button>
          )}
        </span>
        {/* O "..." NAO ESPERA SELECAO. Ate aqui ele so nascia depois de o
            operador acertar a metade ESQUERDA do cartao — a metade que nao
            era engolida —, entao o caminho obrigatorio ate qualquer acao era
            clique, o botao NASCE, clique de novo. Quem mirava o lado direito
            clicava tres vezes e nao via nada aparecer. Agora ele existe
            sempre que ha o que mostrar, e abri-lo SELECIONA o cartao: abrir o
            menu de um pedido e trabalhar naquele pedido. */}
        {secondary && (
          <button
            type="button"
            className="rd-btn rd-btn-more"
            onPointerDown={emberPointerDown}
            aria-expanded={moreOpen}
            aria-label={t("delivery.routes.moreActions")}
            title={t("delivery.routes.moreActions")}
            onClick={() => {
              onSelect(d.id);
              setMoreOpen((value) => !value);
              closeSwap();
              closeWaive();
            }}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        )}
        {showMore && (
          <div className="rd-row-more">
            {canReassign && swapping && (
              <>
                <CourierChooser
                  couriers={couriers}
                  value={swapCourierId}
                  disabled={busy}
                  ariaLabel={t("delivery.routes.reassignAria", {
                    code: d.code,
                  })}
                  onPick={setSwapCourierId}
                />
                {/*
                  O MOTIVO NAO E BUROCRACIA: e o que o servidor grava na trilha
                  de auditoria da troca, e e o que responde "por que este
                  pedido trocou de entregador" no fim do turno. Minimo de 3
                  caracteres porque e o minimo que o servidor aceita — pedir
                  menos aqui so empurraria a recusa para depois do toque.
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
                    onReassign(
                      d.id,
                      swapCourierId,
                      swapReason.trim(),
                      d.version,
                    );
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
            )}
            {/*
              LIBERAR SEM O CODIGO — o motivo no MESMO campo do cancelamento e
              da troca, e nao num dialogo proprio: pedir a mesma coisa de duas
              maneiras obrigaria o operador a aprender as duas, e esta e a que
              ele ja usa.

              O motivo e obrigatorio porque e ele que responde, em dezembro, por
              que aquela entrega passou sem a prova de que o motoboy chegou. O
              CODIGO NAO E DIGITADO AQUI: quem libera nem sabe qual e.
            */}
            {canWaive && waiving && (
              <>
                <input
                  className="rd-swap-reason"
                  value={waiveReason}
                  disabled={busy}
                  maxLength={200}
                  placeholder={t("delivery.routes.codeWaiveReason")}
                  aria-label={t("delivery.routes.codeWaiveReasonAria", {
                    code: d.code,
                  })}
                  onChange={(event) => setWaiveReason(event.target.value)}
                />
                <button
                  className="rd-btn rd-btn-danger"
                  onPointerDown={emberPointerDown}
                  type="button"
                  disabled={busy || !waiveReady}
                  onClick={() => {
                    if (!waiveReady) return;
                    onWaiveCode(d.id, waiveReason.trim());
                    closeWaive();
                  }}
                >
                  {t("delivery.routes.codeWaiveConfirm")}
                </button>
                <button
                  className="rd-btn"
                  type="button"
                  onPointerDown={emberPointerDown}
                  onClick={closeWaive}
                >
                  {t("delivery.routes.cancelBack")}
                </button>
              </>
            )}
            {!swapping && !waiving && (
              <>
                {podeBaixar && (
                  <button
                    type="button"
                    className="rd-btn rd-btn-act"
                    onPointerDown={emberPointerDown}
                    disabled={busy}
                    onClick={() => onDeliver(d.id)}
                  >
                    <span className="rd-btn-av is-solid">
                      <PackageCheck size={16} aria-hidden="true" />
                    </span>
                    {t("delivery.routes.deliver")}
                  </button>
                )}
                {canConfirmReturn &&
                  d.status === "DELIVERED" &&
                  d.settledAt &&
                  !d.returnedAt && (
                    <button
                      type="button"
                      className="rd-btn rd-btn-act"
                      onPointerDown={emberPointerDown}
                      disabled={busy}
                      onClick={() => onReturn(d.id)}
                    >
                      <span className="rd-btn-av is-solid">
                        <RotateCcw size={16} aria-hidden="true" />
                      </span>
                      {t("delivery.routes.confirmReturn")}
                    </button>
                  )}
                {canReassign && (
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
                      Tirar o entregador devolve a entrega para a fila de
                      pendentes. A rota existia no servidor e nenhuma tela a
                      chamava: quem atribuia errado tinha de resolver por
                      fora do sistema.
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
                )}
                {/*
                  A saida da entrega presa na rua so existe para quem tem
                  `delivery.code.waive`. Sem a permissao nao ha botao cinza nem
                  clique que volta 403: nao ha nada — quem nao pode liberar nao
                  precisa saber que a liberacao existe, e o operador que pode
                  esta com o motoboy na linha.
                */}
                {canWaive && (
                  <button
                    className="rd-btn rd-btn-waive"
                    onPointerDown={emberPointerDown}
                    type="button"
                    disabled={busy}
                    onClick={() => setWaiving(true)}
                    title={t("delivery.routes.codeWaiveTitle")}
                  >
                    <KeyRound size={13} aria-hidden="true" />{" "}
                    {t("delivery.routes.codeWaive")}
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
              </>
            )}
          </div>
        )}
      </div>
      {progress !== null && (
        <span className="rd-row-prog" aria-hidden="true">
          <i style={{ inlineSize: `${Math.round(progress * 100)}%` }} />
        </span>
      )}
    </article>
  );
});
