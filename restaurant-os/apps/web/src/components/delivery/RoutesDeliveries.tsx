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
  Crosshair,
  Eye,
  EyeOff,
  KeyRound,
  Layers3,
  LocateFixed,
  LockKeyhole,
  MessageCircle,
  MoreHorizontal,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Route as RouteIcon,
  Search,
  Sparkles,
  Timer,
  TriangleAlert,
  Truck,
  UserMinus,
  UserPlus,
  WalletCards,
  X,
  XCircle,
} from "lucide-react";
import { ApiError } from "../../lib/api-error";
import {
  api,
  type AddressCandidate,
  type ChannelDriverRequestStatus,
  type CourierPayTotal,
  type DeliveryCourier,
  type DeliveryQuote,
  type DeliveryDto,
  type DeliveryOverview,
  type DeliveryRouteOption,
  type PaymentMethod,
} from "../../lib/api";
import { useToast } from "../../ui/components";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { emberPointerDown } from "../../ui/press-ember";
import { applyPressOrigin } from "../../ui/press-origin";
import { RollingNumber } from "../../ui/components/RollingNumber";
import {
  MAX_MONEY_INPUT_CENTS,
  formatTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { CourierOperationsModal } from "./CourierOperationsModal";
import { CourierVehicleGlyph } from "./CourierVehicleGlyph";
import { IfoodDriverModal } from "./IfoodDriverModal";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
import { joinNoticeLines, whatsAppNoticeHref } from "./customer-notice.js";
import { useCourierLinkSender } from "./courier-link";
import { CourierLinkSendButton } from "./CourierLinkActions";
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
  foldText,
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
  type MapFrame,
  type RunStopIndex,
  brl,
  compareRunStops,
  deliveryPalette,
  indexRunStops,
  km,
  promisedFromStoreSec,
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
import {
  courierPayReady,
  courierPayReasonKey,
  courierPayView,
} from "./courier-pay-view.js";

/**
 * ROTAS & ENTREGAS — "O MAPA E A TELA" (17/09/2026).
 *
 * O mapa vivo ocupa a pagina inteira sob a barra do app; tudo o mais flutua
 * sobre ele em vidro (`--ros-glass`): os contadores como controle segmentado
 * (e sao os filtros), o dock de despacho a esquerda com a fila em cartoes de
 * estado, as fichas dos entregadores na base, o trilho de ferramentas do
 * mapa, o seletor de estilo e a legenda. A composicao mudou por completo; a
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
 * DOIS MOTORES, uma so tela: Mapbox GL v3 e preferido; Leaflet + CartoDB e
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
}: {
  token: string | null;
  realtimeActive?: boolean;
  permissions: readonly string[];
}) {
  const { t, i18n } = useTranslation();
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
   *
   * "PENDENTES" E A VISTA DE CASA (o estado aprovado no mockup): pressionada
   * ao carregar, mostra a fila de saida (pendentes e atribuidas) E o fio
   * "Em rota" abaixo. "Em rota" e "Entregues" recortam. Sempre ha uma aba
   * pressionada, como num tablist: pressionar de novo a que ja esta volta
   * para casa.
   */
  const [statusFilter, setStatusFilter] =
    useState<DeliveryStatusFilter>("PENDING");
  const panelRef = useRef<HTMLElement | null>(null);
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
  const toggleStatusFilter = (status: DeliveryStatusFilter) => {
    const next = statusFilter === status ? "PENDING" : status;
    if (next === "DELIVERED") setShowDelivered(true);
    setStatusFilter(next);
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
  const mapFrame = useMapFrame();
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
    mutationFn: (value: { id: string; routeIndex: number }) => {
      requireCurrentPermission("delivery.dispatch");
      return api.deliveryDispatch(token as string, value.id, value.routeIndex);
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
  /*
   * Liberar fica ao lado de desistir de proposito: sao as duas decisoes desta
   * tela que o operador assina com o nome, e as duas pedem motivo escrito.
   */
  const waiveCode = useCallback(
    (id: string, reason: string) => {
      waiveCodeMut.mutate({ id, reason });
    },
    [waiveCodeMut],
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
  /*
   * FECHAR O PALCO DO DESPACHO APAGA A PREVIA DO MAPA junto: `routePlanningId`
   * e o mesmo fato que faz o mapa desenhar as rotas candidatas. Duas saidas
   * (voltar, Esc) e uma so limpeza.
   */
  const closeDispatch = useCallback(() => setRoutePlanningId(null), []);
  const confirmDispatch = useCallback(() => {
    if (!routePlanningId) return;
    dispatchMut.mutate({
      id: routePlanningId,
      routeIndex: selectedRouteIndex,
    });
  }, [dispatchMut, routePlanningId, selectedRouteIndex]);
  const confirmReturn = useCallback(
    (id: string) => returnDelivery(id),
    [returnDelivery],
  );

  if (!token) return null;

  return (
    <div className="rd-page" data-dock={dockOpen ? "open" : "closed"}>
      {/* O MAPA E A TELA: ocupa a pagina inteira sob a barra do app. Tudo o
          mais flutua sobre ele em vidro. */}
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
            simRoute={simRoute}
            planningActive={Boolean(routePlanningId)}
            mapKind={mapKind}
            clockOffsetMs={clockOffsetMs}
            simSpeed={simSpeed}
            reduceMotion={reduceMotion}
            frame={mapFrame}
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
              simRoute={simRoute}
              routePlanningId={routePlanningId}
              selectedRouteIndex={selectedRouteIndex}
              clockOffsetMs={clockOffsetMs}
              simSpeed={simSpeed}
              frame={mapFrame}
            />
          </Suspense>
        ) : (
          <div className="rd-map" />
        )}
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
          {/* F13(b): a camada foi pedida e nao esta desenhando — a tela DIZ o
              motivo. Selo silencioso vira "a cobertura mudou" na cabeca de quem
              recusa o pedido de borda. */}
          {reachNotice && (
            <p className="rd-map-notice" role="status">
              {reachNotice}
            </p>
          )}
        </div>
        {/* O PAINEL DO ENSAIO SO ABRE COM UM ENDERECO ESCOLHIDO.

            Ate 19/09/2026 ele abria com o TEXTO e listava os candidatos
            dentro de si — era o segundo passo do clique em "Simular". Agora a
            lista vive na Ilha, ao vivo, e o painel cuida so do que sempre foi
            o trabalho dele: a rota ate o endereco escolhido, com o selo de
            medicao e o repasse do entregador. */}
        {simPick && canQuote && (
          <RouteSimulationPanel
            query={simPick.label}
            originConfigured={simSearchQuery.data?.originConfigured ?? null}
            picked={simPick}
            quote={simQuote}
            quoting={simQuoteQuery.isLoading}
            quoteFailed={simQuoteQuery.isError}
            onRetry={() => void simQuoteQuery.refetch()}
            courier={filteredCourier}
            onClose={() => setSimPick(null)}
          />
        )}
        {/*
          O PLANEJADOR DE SAIDA DESCEU PARA A DOCA — 20/09/2026.

          Ele era o QUARTO vidro a flutuar sobre o mapa, num canto que ja
          tinha dono, e era o unico passo do fluxo de despacho que acontecia
          fora da doca: o operador escolhia a pessoa DENTRO dela e o caminho
          FORA. Escolher rota e o mesmo ato de escolher entregador — olhar
          algumas opcoes, comparar dois numeros e tocar numa —, entao virou
          uma apresentacao do palco, com o mesmo recibo por cima e a mesma
          linha. Ver `DockStage` e `RouteChooser`.

          O MAPA NAO PERDEU NADA: `routePlanningId` continua sendo o mesmo
          fato que desenha as rotas candidatas sobre a rua, e o indice
          escolhido continua acendendo a que o operador tocou.
        */}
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
        <div
          className="rd-tabs"
          role="group"
          aria-label={t("delivery.routes.tabsAria")}
        >
          <QueueTab
            tone="pending"
            label={t("delivery.routes.pendingSection")}
            count={stats ? stats.pending + stats.assigned : undefined}
            active={statusFilter === "PENDING"}
            onClick={() => toggleStatusFilter("PENDING")}
          />
          <QueueTab
            tone="dispatched"
            label={t("delivery.routes.tabDispatched")}
            count={stats?.dispatched}
            active={statusFilter === "DISPATCHED"}
            onClick={() => toggleStatusFilter("DISPATCHED")}
          />
          <QueueTab
            tone="delivered"
            label={t("delivery.routes.tabDelivered")}
            count={stats?.deliveredToday}
            active={statusFilter === "DELIVERED"}
            onClick={() => toggleStatusFilter("DELIVERED")}
          />
          <button
            type="button"
            className="rd-tab rd-tab-sort"
            aria-pressed={sort === "urgency"}
            aria-label={t("delivery.routes.sortUrgency")}
            title={t("delivery.routes.sortUrgencyTitle")}
            onPointerDown={emberPointerDown}
            onClick={() =>
              setSort((value) => (value === "urgency" ? "backend" : "urgency"))
            }
          >
            <Clock3 size={16} aria-hidden="true" />
          </button>
        </div>
        {/*
          O DINHEIRO PARADO, agora encostado na fila que ele conta.

          `pendingValueCents` e somado pelo servidor SO sobre PENDING — sem
          entregador. Ele morava na faixa de contadores do topo, a uma tela de
          distancia da lista que explica o numero; desceu junto com a faixa.

          Continua sendo LEITURA, nao filtro: por isso e um `div`, sem
          `aria-pressed` e sem alvo de toque. O rotulo diz o que o servidor
          soma ("aguardando atribuicao") — "Pendentes" na aba ao lado conta
          tambem as atribuidas, e um "aguardando saida" aqui afirmaria a soma
          das duas.

          Zero nao e alerta (`data-zero`): bancada vazia e boa noticia.
        */}
        {/*
          A CAPSULA VIVA DA DOCA — o repouso e o evento no MESMO lugar.

          Ela tem duas apresentacoes, e nunca as duas ao mesmo tempo:

            REPOUSO   o dinheiro parado, que so aparece quando HA dinheiro
                      parado. "R$ 0,00 aguardando atribuicao" sobre uma fila
                      vazia era uma linha inteira para dizer o que a propria
                      fila ja diz com a moto em baixo-relevo ("fila limpa —
                      nada esperando saida"). Bancada vazia nao precisa de
                      manchete; precisa de silencio.

            EVENTO    alguem ACABOU de sair, e o portal dessa pessoa precisa
                      estar no celular dela neste minuto. O evento toma a
                      capsula pelos 30 segundos dele e devolve o repouso
                      depois — que e exatamente a gramatica do dynamic
                      island: uma atividade ao vivo ocupa a superficie e sai.

          ELA MUDOU DE ENDERECO, e esse e o ponto (20/09/2026). O aviso da
          saida flutuava SOBRE O MAPA, num vidro proprio no alto a esquerda,
          e era o terceiro vidro a disputar aquele canto com a Ilha e os
          selos. Saida de entregador e assunto da DOCA — ela e quem despacha,
          e e nela que a pessoa ja esta olhando quando aperta "Sair".
        */}
        {dispatchedCourier && courierLinkOn && canDispatch ? (
          <div
            /*
             * `key` POR APRESENTACAO, e nao so `data-mode`.
             *
             * Sem ela o React reconcilia repouso e evento como o MESMO no
             * (mesma tag, mesma posicao) e apenas troca os atributos. Duas
             * coisas se perdem nisso: a mola de entrada nao toca de novo —
             * uma animacao de CSS so recomeca quando o elemento nasce, e a
             * doca passaria de "R$ 12,00" para "Fulano saiu" num corte seco
             * — e o `role="status"` apareceria num no que o leitor de tela ja
             * conhecia, sem insercao para anunciar.
             */
            key="event"
            className="rd-dock-live"
            data-mode="event"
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
            <div className="rd-link-prompt">
              <span className="rd-link-prompt-who">
                {t("delivery.courierLink.dispatchedTo", {
                  name: dispatchedCourier.name,
                })}
              </span>
              <button
                type="button"
                className="rd-link-prompt-close"
                aria-label={t("common.dismiss")}
                onPointerDown={emberPointerDown}
                onClick={() => setDispatchedCourierId(null)}
              >
                <X size={14} aria-hidden="true" />
              </button>
              {/*
                A ACAO OCUPA A LINHA DE BAIXO, INTEIRA — e e a largura da doca
                que manda isso.

                Sobre o mapa a faixa tinha ~520px e os tres cabiam lado a
                lado. Na doca sobram ~348px, e "Mandar pelo WhatsApp" come
                150px deles: numa linha so, a frase que diz QUEM saiu ficava
                em "Lucas saiu com…". O aviso perdia justamente o nome.

                `compact` e o mesmo interruptor que o cartao do entregador ja
                usa para caber: ele evita o rotulo longo do reenvio ("Mandar
                de novo pelo WhatsApp") quando o link ja foi emitido. O
                involucro existe porque este filho pode ser DOIS botoes — o
                de mandar e, com a janela bloqueada pelo navegador, o de
                resgate; os dois dividem a linha em vez de empurrar um ao
                outro para fora.
              */}
              <div className="rd-link-prompt-do">
                <CourierLinkSendButton
                  courier={dispatchedCourier}
                  sender={courierLink}
                  compact
                  onRegister={() => {
                    setCourierModalFocusId(dispatchedCourier.id);
                    setCourierModal("team");
                    setDispatchedCourierId(null);
                  }}
                  canRegister={canManageCouriers}
                />
              </div>
            </div>
          </div>
        ) : stats && stats.pendingValueCents > 0 ? (
          <div key="rest" className="rd-dock-live" data-mode="rest">
            <div className="rd-dock-money">
              <strong>
                <RollingNumber value={brl(stats.pendingValueCents)} />
              </strong>
              <span>{t("delivery.routes.statOnTheWay")}</span>
            </div>
          </div>
        ) : null}

        <div className="rd-dock-scroll">
          {data &&
            (data.intel.batches.length > 0 || data.intel.late.length > 0) && (
              <section className="rd-intel">
                <span className="rd-intel-title">
                  <Sparkles size={13} aria-hidden="true" />{" "}
                  {t("delivery.routes.intelTitle")}
                </span>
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

          <DeliveryLists
            deliveries={allDeliveries}
            counts={stats}
            liveTraffic={data?.liveTraffic ?? null}
            assignableCouriers={assignableCouriers}
            courierColor={courierColor}
            dispatchingId={canDispatch ? routePlanningId : null}
            routeOptions={routeOptionsQuery.data?.options ?? EMPTY_ROUTES}
            routeLoading={routeOptionsQuery.isLoading}
            routeError={routeOptionsQuery.isError}
            routeIndex={selectedRouteIndex}
            routeBusy={dispatchMut.isPending}
            onSelectRoute={setSelectedRouteIndex}
            onConfirmDispatch={confirmDispatch}
            onCloseDispatch={closeDispatch}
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
            canWaiveCode={canWaiveCode}
            ifoodDriverStatus={ifoodDriverStatus}
            noticeHrefFor={noticeHrefFor}
            onSelect={setSelectedId}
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
        </div>

        {/* ENTREGADORES como fichas de 44px na base do dock: anel no tom do
            estado, ponto no canto, iniciais dentro. Cada ficha e um FILTRO
            (aria-pressed) — pressionada, a fila mostra so as entregas daquele
            entregador; "Otimizar" so aparece para quem esta na rua. As
            contagens do eyebrow sao do proprio snapshot (lista inteira da
            filial, sem pagina). */}
        <section className="rd-couriers ros-cascade">
          <div className="rd-couriers-head">
            <span className="rd-eyebrow">
              {t("delivery.routes.couriersTitle")} ·{" "}
              {t("delivery.routes.couriersOnStreet", {
                count: couriersOnStreet,
              })}{" "}
              ·{" "}
              {t("delivery.routes.couriersAvailable", {
                count: couriersAvailable,
              })}
            </span>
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
                  canDispatch && c.status === "ON_ROUTE" && c.activeCount > 0
                }
                onToggle={() =>
                  withQueueTransition(panelRef.current, () =>
                    setCourierFilter((value) => (value === c.id ? "" : c.id)),
                  )
                }
              />
            ))}
            {canManageCouriers && (
              <button
                type="button"
                className="rd-courier is-new"
                onPointerDown={emberPointerDown}
                onClick={() => setCourierModal("team")}
              >
                <span className="rd-courier-av">
                  <UserPlus size={18} aria-hidden="true" />
                </span>
                <span className="rd-courier-nm">
                  {t("delivery.routes.register")}
                </span>
              </button>
            )}
            {/* O resumo dos entregadores mora no mesmo dialogo, na aba
                "Resumo": entra pela fileira como ficha, nao pelo cabecalho
                (o cabecalho do mockup e so o rotulo). */}
            <button
              type="button"
              className="rd-courier is-new"
              onPointerDown={emberPointerDown}
              onClick={() => setCourierModal("summary")}
            >
              <span className="rd-courier-av">
                <BarChart3 size={18} aria-hidden="true" />
              </span>
              <span className="rd-courier-nm">
                {t("delivery.routes.summary")}
              </span>
            </button>
          </div>
        </section>
      </section>

      {/* FERRAMENTAS DO MAPA: trilho de vidro no canto superior direito com o
          que o mapa JA faz — entregues, zonas, alcance (so no motor Mapbox),
          centralizar e atualizar.

          ICONE DE 16, e nao de 18, desde 19/09/2026. O botao caiu de 56px
          para 44px (`--rd-tool-h`) e 18px de icone dentro de 44px era o que
          travava o encolhimento: 16 + 4 de vao + ~11 do rotulo = 31px, e
          sobram ~6px em cima e embaixo. O `padding` continua zero — o alvo
          de toque nasce do `min-block-size`, entao nada precisou crescer
          para o botao seguir acima dos 44px que o portao cobra. */}
      <nav
        className="rd-map-tools rd-glass"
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
        <button
          type="button"
          className="rd-tool"
          onPointerDown={emberPointerDown}
          onClick={recenterMap}
          title={t("delivery.routes.recenterTitle")}
        >
          <LocateFixed size={16} aria-hidden="true" />
          <span>{t("delivery.routes.recenter")}</span>
        </button>
        <button
          type="button"
          className="rd-tool"
          onPointerDown={emberPointerDown}
          onClick={() => overviewQuery.refetch()}
          disabled={overviewQuery.isFetching}
          title={t("delivery.routes.refresh")}
        >
          <RefreshCw size={16} aria-hidden="true" />
          <span>{t("delivery.routes.refresh")}</span>
        </button>
      </nav>

      {/* Estilo do mapa: so os que existem hoje, e so no motor Mapbox. */}
      {usingMapbox && (
        <div
          className="rd-map-kind rd-glass"
          role="group"
          aria-label={t("delivery.map.kindAria")}
        >
          {(["operational", "focus", "satellite"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={mapKind === kind}
              onClick={() => changeMapKind(kind)}
              title={t(`delivery.map.kind.${kind}Title`)}
            >
              {t(`delivery.map.kind.${kind}`)}
            </button>
          ))}
        </div>
      )}

      {/* Velocidade da SIMULACAO do trajeto (o ETA e real; aqui so se acelera
          a visualizacao da moto na rua). So com alguem em rota. */}
      {stats && stats.dispatched > 0 && (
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
      )}

      {/*
        A LEGENDA FLUTUANTE SAIU DO MAPA — 20/09/2026, a pedido do dono ("esse
        mapa ta muito poluido ... remover esses 3: esperando muito, rota ao
        vivo e transito ao vivo").

        Ela era a terceira faixa de vidro do rodape, ao lado do seletor de
        estilo e da velocidade, e ensinava coisas que a propria tela ja diz
        mais perto de onde importam:

          · os QUATRO ESTADOS ja sao a coluna de cor de cada cartao da fila e
            o tom das tres abas da doca — a mesma cor, nascida do mesmo
            `geo-sim.ts`, a um palmo do nome do cliente;
          · "esperando ha muito" ja e o cartao inteiro virando perigo, com o
            tempo escrito por extenso ("ha 387 min") na linha do endereco;
          · "rota ao vivo" e um traco tracejado que anda: nomear o movimento
            nao acrescenta nada a quem esta vendo ele andar.

        O QUE NAO ERA LEGENDA CONTINUA NA TELA. O selo de transito nao ensina
        cor nenhuma: ele DECLARA de onde vem o ETA (`liveTraffic` do
        servidor), e apagar isso seria deixar a tela afirmar um horario sem
        dizer se ele leu a rua agora ou uma media. Ele desceu para o fio da
        faixa "Em rota", que e onde o ETA e lido — ver `DeliveryLists`.
      */}

      {courierModal && (courierModal === "summary" || canManageCouriers) && (
        <CourierOperationsModal
          token={token as string}
          initialTab={courierModal}
          initialCourierId={courierModalFocusId}
          canManage={canManageCouriers}
          canIssueCourierLink={canDispatch && courierLinkOn}
          canViewCashRegisters={permissions.includes("cash_register.view")}
          onClose={() => {
            setCourierModal(null);
            setCourierModalFocusId(null);
          }}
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
/* Identidade estavel para a lista vazia de rotas: um `[]` novo a cada render
   invalidaria o `memo` da doca em toda batida do relogio. */
const EMPTY_ROUTES: DeliveryRouteOption[] = [];
const EMPTY_ZONES: NonNullable<LeafletMapData["deliveryConfig"]>["zones"] = [];
/* Referencia estavel: um `[]` novo por render remontaria a lista do ensaio. */
const EMPTY_CANDIDATES: AddressCandidate[] = [];
const subscribeNever = () => () => {};
const getInactiveClockSnapshot = () => 0;

/** Filtro de estado dos contadores do topo; `""` mostra as duas faixas. */
type DeliveryStatusFilter = "PENDING" | "DISPATCHED" | "DELIVERED";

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

/*
 * A MOLDURA DO MAPA: o que os vidros cobrem em cada largura — dock a esquerda
 * (gutter + dock), contadores no topo, trilho a direita, legenda e pilulas no
 * rodape —, em px CSS, espelhando `delivery-v2.css` (secoes 3, 4, 10, 11 e
 * 18). Os motores usam-na SO como `padding` das chamadas de `fitBounds` que
 * ja existiam, para o enquadramento nao pousar pino, rota ou balao debaixo do
 * vidro. Leitura estatica por media query: nenhum rAF, nenhuma escrita por
 * quadro, nenhum layout lido no render.
 */
/* `right` caiu de 118 para 84 em 20/09/2026: o trilho perdeu os rotulos e
   encolheu de 78px para 44px, e o quadro precisa acompanhar — se ele nao
   acompanhasse, o `fitBounds` continuaria reservando uma faixa de 34px que
   nao cobre mais nada, e o mapa enquadraria mais apertado do que precisa. */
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
 * Os dois numeros vem do `AddressPicker`, que ja faz exatamente isto no MESMO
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
 * "Pedido" e a unica das tres que NUNCA e endereco: um codigo e so digitos.
 * Recusar esse caso custa uma linha e economiza a chamada inteira toda vez
 * que o operador procura o pedido 98765 — que e o uso mais comum da busca.
 *
 * Nome de cliente ainda passa, e passa de proposito: nao ha como distinguir
 * "Maria Silva" de "Vila Silva" sem adivinhar, e adivinhar errado esconderia
 * o endereco que o dono quer ver. O custo de errar para este lado e uma
 * consulta em cache; para o outro lado, e a tela nao responder.
 */
function pareceEndereco(texto: string): boolean {
  return texto.length >= SIM_MIN_CHARS && /\p{L}/u.test(texto);
}

function readMapFrame(): MapFrame {
  if (typeof window === "undefined") return MAP_FRAME_WIDE;
  if (window.matchMedia(MAP_FRAME_QUERIES[0]).matches) return MAP_FRAME_NARROW;
  if (window.matchMedia(MAP_FRAME_QUERIES[1]).matches) return MAP_FRAME_TABLET;
  return MAP_FRAME_WIDE;
}

function useMapFrame(): MapFrame {
  const [frame, setFrame] = useState(readMapFrame);
  useEffect(() => {
    const queries = MAP_FRAME_QUERIES.map((query) => window.matchMedia(query));
    const sync = () => setFrame(readMapFrame());
    sync();
    for (const query of queries) query.addEventListener("change", sync);
    return () => {
      for (const query of queries) query.removeEventListener("change", sync);
    };
  }, []);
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
  label,
  count,
  active,
  onClick,
}: {
  tone: "pending" | "dispatched" | "delivered";
  label: string;
  count: number | undefined;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="rd-tab"
      data-tone={tone}
      data-zero={count === 0 ? "" : undefined}
      aria-pressed={active}
      onPointerDown={emberPointerDown}
      onClick={onClick}
    >
      {label}
      {count != null && <b>{count}</b>}
    </button>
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
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const live = Boolean(courier.position);
  const aging = !live && Boolean(courier.lastPositionAt);
  const nowMs = useDeliveryClock(clock, aging);
  const position = courierPositionState(courier, nowMs);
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
      onClick={onToggle}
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
// "ha N min" and to raise `data-waiting="long"`.
/**
 * A CORRIDA NA DOCA — ela sempre esteve ali, so estava DESMONTADA.
 *
 * O servidor despacha por corrida desde a1846d8d: tres entregas do mesmo
 * entregador saem numa ida so, com pernas encadeadas e o MESMO `dispatchedAt`
 * nas tres. Os dois mapas ja desenhavam uma moto e uma linha. A doca nao: ela
 * fazia `dispatched.map(activeRow)` e o operador via tres motoboys onde havia
 * um, sem saber qual casa vinha primeiro.
 *
 * POR QUE ESTA FORMA, e nao um contentor.
 *
 * A mudanca de estrutura que faz a ida existir na tela NAO E UM ELEMENTO
 * NOVO, E O VAO. `.rd-list` separa os cartoes com `gap: .5rem` e cada
 * `.rd-row` pinta, na aresta esquerda, 4px que dizem o ESTADO daquela entrega
 * (`.rd-row::before`). Encostados, esses 4px EMENDAM sozinhos: o fio da
 * viagem passa a existir sem uma gota de tinta nova, e continua segmentado
 * por estado — porque cada parada tem o seu. A borda esquerda segue sendo
 * ESTADO (uma parada travada no codigo da porta dentro de uma ida saudavel
 * precisa continuar gritando sozinha) e a de cima segue sendo CATEGORIA (a
 * faixa). O agrupamento e dito por PROXIMIDADE, canal que a casa ainda nao
 * tinha gasto.
 *
 * Um `<div>` de corrida por fora custaria tres regressoes de uma vez:
 * `.ros-cascade > *` passaria a escalonar blocos em vez de cartoes,
 * `.rd-list > .rd-row { content-visibility: auto }` (a economia que segura a
 * doca longa) pararia de casar, e a transicao de vista das linhas perderia o
 * seletor. O cabecalho e IRMAO das linhas, nunca pai.
 *
 * E ELE PAGA O PROPRIO ESPACO. Tres fatos eram identicos nas tres linhas: o
 * avatar, o nome do entregador e "saiu ha 17 min". Os dois primeiros eram
 * redundancia; o terceiro era pior — "saiu ha 17 min" e verdade sobre a MOTO,
 * nao sobre a terceira casa, para a qual ela nem comecou a andar. Os tres
 * sobem. A linha ganha em troca a unica coisa que nao sabia dizer: a posicao
 * na cadeia.
 *
 * O NOME: o cabecalho NAO nomeia a coisa. "Corrida"/"run" ja tem dono neste
 * catalogo (`alerts.*.noRunTitle`, "Pedido aceito SEM corrida de entrega",
 * fala do REGISTRO de entrega) e "ida" tambem (`kpiKmOut: "KM de ida"`). Um
 * segundo sentido para a mesma palavra seria a patologia desta tarefa por via
 * do vocabulario. O cabecalho diz QUEM e QUANTAS PARADAS; o resto e desenho —
 * que e o que a faixa ja faz ("Em rota", nunca "faixa das entregas em rota").
 */
interface RunCluster {
  /** `runKeyOf`: `courierId@dispatchedAt`. */
  key: string;
  /**
   * O tamanho da corrida INTEIRA, nao o pedaco que caiu nesta faixa.
   *
   * A CORRIDA SE RASGA ENTRE FAIXAS e este numero e o que torna o rasgo
   * legivel em vez de escondido. Baixada a parada 1 de uma ida de tres, ela
   * vai para "Voltando" enquanto a moto segue para a parada 2. Mover a ida
   * inteira de faixa foi considerado e RECUSADO: o fio "Voltando · N" conta
   * o numero do SERVIDOR, e a faixa passaria a dizer 3 mostrando 2; e sob o
   * recorte "Entregues" a linha movida sumiria da tela. Dizer a verdade custa
   * menos: o cabecalho diz "3 paradas", as linhas dizem 2/3 e 3/3, e o
   * operador le sozinho que uma das tres ja desceu.
   */
  total: number;
  /** As paradas DESTA faixa, na ordem da rua (`compareRunStops`). */
  stops: DeliveryDto[];
}

/**
 * O POSTO DA LINHA DENTRO DA PILHA. `null` = entrega solta, e ai o cartao e
 * byte a byte o de hoje (regra da casa: a esmagadora maioria das entregas e
 * solo, e encher a tela de moldura para elas seria piorar o comum para
 * melhorar o raro).
 */
interface RunStopSlot {
  /** Posicao na CADEIA — `routeSeq` asc, contra o total da corrida inteira. */
  index: number;
  total: number;
  /** A parada que a moto faz AGORA: `leadIndexOf`, a mesma regra do mapa. */
  lead: boolean;
  /**
   * Onde a linha cai na PILHA DESTA FAIXA: cantos e emenda, nunca a cadeia.
   * Os dois nao sao a mesma coisa — com a parada 1 ja baixada, a pilha de
   * "Em rota" COMECA na linha que diz 2/3.
   */
  place: "start" | "mid" | "end";
  courierName: string;
}

/**
 * A FAIXA JA ORDENADA VIRA UMA FILA DE CORRIDAS.
 *
 * Para a ida existir, as paradas dela precisam ser VIZINHAS. A regra: a
 * corrida herda o POSTO da parada mais urgente dela (a primeira aparicao na
 * lista que `triageDeliveries` ja ordenou); dentro dela manda a rua. A
 * ordenacao existente continua no comando — ela so passa a ordenar IDAS em
 * vez de linhas soltas.
 *
 * Parada sem posto (fora da rua, ou entrega sem entregador) e um aglomerado
 * de uma so: a lista degrada para exatamente o que ela e hoje.
 */
function clusterRuns(
  list: readonly DeliveryDto[],
  posts: ReadonlyMap<string, RunStopIndex>,
): RunCluster[] {
  const clusters: RunCluster[] = [];
  const byKey = new Map<string, RunCluster>();
  for (const delivery of list) {
    const post = posts.get(delivery.id);
    if (!post) {
      clusters.push({ key: `row:${delivery.id}`, total: 1, stops: [delivery] });
      continue;
    }
    const open = byKey.get(post.runKey);
    if (open) {
      open.stops.push(delivery);
      continue;
    }
    const cluster: RunCluster = {
      key: post.runKey,
      total: post.total,
      stops: [delivery],
    };
    byKey.set(post.runKey, cluster);
    clusters.push(cluster);
  }
  for (const cluster of clusters)
    if (cluster.stops.length > 1) cluster.stops.sort(compareRunStops);
  return clusters;
}

/**
 * O FIO DA PILHA: o MESMO idioma de `.rd-band-head` (rotulo + numero mono +
 * linha de 1px), uma altura abaixo e sem caixa-alta, porque ele carrega um
 * nome de gente. Quem ja le "Em rota · 3" le "JC Joao Carlos · 3 paradas ——
 * saiu ha 17 min" sem instrucao.
 *
 * Ele tem RELOGIO PROPRIO de proposito: o da lista so bate com ordenacao por
 * urgencia, e "saiu ha N min" congelado no cabecalho seria a repeticao, com
 * outra roupa, da mentira que ele veio tirar das linhas.
 */
const RunHead = memo(function RunHead({
  cluster,
  clock,
}: {
  cluster: RunCluster;
  clock: LiveClock;
}) {
  const { t } = useTranslation();
  const nowMs = useDeliveryClock(clock, true);
  const head = cluster.stops[0];
  const departedAt = head.dispatchedAt;
  const outMinutes = departedAt
    ? Math.max(0, Math.floor((nowMs - Date.parse(departedAt)) / 60_000))
    : null;
  return (
    <h4 className="rd-run-head">
      <span className="rd-courier-av is-sm" aria-hidden="true">
        {head.courierName ? initialsOf(head.courierName) : "—"}
      </span>
      <span className="rd-run-who">
        {head.courierName ?? t("delivery.routes.noCourier")}
      </span>
      <b className="rd-run-count">
        {t("delivery.routes.runStops", { count: cluster.total })}
      </b>
      <i aria-hidden="true" />
      {outMinutes != null && (
        <span className="rd-run-ago">
          {t("delivery.routes.dispatchedAgo", { count: outMinutes })}
        </span>
      )}
    </h4>
  );
});

function useDeliveryClock(clock: LiveClock, enabled: boolean) {
  return useSyncExternalStore(
    enabled ? clock.subscribe : subscribeNever,
    enabled ? clock.getSnapshot : getInactiveClockSnapshot,
    enabled ? clock.getSnapshot : getInactiveClockSnapshot,
  );
}

interface DeliveryListsProps {
  deliveries: DeliveryDto[];
  /** `stats` do overview: as contagens dos fios vem daqui, nunca da pagina. */
  counts: DeliveryOverview["stats"] | undefined;
  /**
   * DE ONDE VEM O ETA — `liveTraffic` do servidor, cru: `true` = a rua foi
   * lida agora, `false` = media historica, `null` = ainda nao sabemos (e ai
   * nada e afirmado). Morava na legenda flutuante do mapa; desceu para o fio
   * da faixa "Em rota", que e onde o horario e lido.
   */
  liveTraffic: boolean | null;
  assignableCouriers: DeliveryCourier[];
  /**
   * A COR DE CADA ENTREGADOR NO MAPA, a mesma tabela que pinta a moto na rua
   * (`deliveryPalette().couriers`). Ela desce ate a linha da escolha para que
   * "o roxo" da doca seja "o roxo" que sai da loja — sem legenda, e sem uma
   * segunda tabela de cores que divergiria na primeira troca de tema.
   */
  courierColor: Map<string, string>;
  /*
   * O DESPACHO VEM DE CIMA, e nao nasce aqui, porque ele ja morava la: a
   * consulta de rotas, o indice escolhido e a mutacao que poe a pessoa na rua
   * sao os mesmos objetos que alimentam a previa no MAPA. `dispatchingId` e,
   * ao mesmo tempo, "qual entrega" e "o palco do despacho esta aberto" — uma
   * verdade so, no lugar onde ela ja existia.
   */
  dispatchingId: string | null;
  routeOptions: DeliveryRouteOption[];
  routeLoading: boolean;
  routeError: boolean;
  routeIndex: number;
  routeBusy: boolean;
  onSelectRoute: (index: number) => void;
  onConfirmDispatch: () => void;
  onCloseDispatch: () => void;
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
  /** `delivery.code.waive`: sem ela a acao de liberar nem nasce no cartao. */
  canWaiveCode: boolean;
  ifoodDriverStatus: Record<string, ChannelDriverRequestStatus | null>;
  noticeHrefFor: (delivery: DeliveryDto) => string | null;
  onSelect: (id: string) => void;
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
  onDispatch: (id: string) => void;
  onDeliver: (id: string) => void;
  onReturn: (id: string) => void;
}

const DeliveryLists = memo(function DeliveryLists({
  deliveries,
  counts,
  liveTraffic,
  assignableCouriers,
  courierColor,
  dispatchingId,
  routeOptions,
  routeLoading,
  routeError,
  routeIndex,
  routeBusy,
  onSelectRoute,
  onConfirmDispatch,
  onCloseDispatch,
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
  canWaiveCode,
  ifoodDriverStatus,
  noticeHrefFor,
  onSelect,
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
  const nowMs = useDeliveryClock(clock, sort === "urgency");
  /*
   * O PALCO MORA NA LISTA, e nao na pagina, porque e a LISTA que ele
   * substitui. Aqui ja estao a equipe, o `busy` das mutacoes e as proprias
   * mutacoes: subir o estado mais um andar so acrescentaria fiacao para
   * atravessar de volta.
   */
  const [localStage, setLocalStage] = useState<{
    kind: DockStageKind;
    id: string;
  } | null>(null);
  /*
   * O DESPACHO TEM DONO LA EM CIMA. Guardar um segundo "estou despachando"
   * aqui criaria duas verdades para o mesmo fato — e a de cima e a que o MAPA
   * le para desenhar a previa da rota. Entao o palco do despacho e derivado
   * dela, e fechar o palco e apagar a de cima.
   */
  const stage: { kind: DockStageKind; id: string } | null = dispatchingId
    ? { kind: "dispatch", id: dispatchingId }
    : localStage;
  const openStage = useCallback(
    (kind: DockStageKind, id: string) => setLocalStage({ kind, id }),
    [],
  );
  const closeStage = useCallback(() => {
    setLocalStage(null);
    onCloseDispatch();
  }, [onCloseDispatch]);
  /*
   * TROCAR DE ABA FECHA O PALCO. As abas ficam ACIMA dele e continuam vivas
   * de proposito (a doca nao vira modal), entao sem isto o operador clicava
   * "Entregues" e continuava olhando "Para quem vai?" sobre um pedido
   * pendente — a aba acendia, e a lista que ela recorta estava coberta.
   *
   * Sai a acao, nao o dado: nenhuma mutacao foi disparada, entao fechar aqui
   * nao desfaz nada. E os filtros de busca e de entregador NAO entram nesta
   * lista: eles recortam a fila sem mudar de assunto.
   */
  useEffect(() => {
    setLocalStage(null);
  }, [statusFilter]);
  /*
   * A COMPOSICAO DO MOCKUP. "Pendentes" e a vista de casa: a FILA DE SAIDA
   * (pendentes E atribuidas — a atribuida ainda nao saiu) vem logo abaixo
   * das abas, sem cabecalho; depois um fio "Em rota · N" com quem esta na
   * rua e, se houver, "Voltando · N" com quem ja entregou e ainda nao
   * retornou ("Retornou" continua sendo uma acao). "Em rota" e "Entregues"
   * RECORTAM: so aquela faixa, com o vazio dito em palavras.
   */
  const home = statusFilter === "PENDING";
  const cutting = statusFilter === "DISPATCHED" || statusFilter === "DELIVERED";
  const queueAll = useMemo(
    () =>
      deliveries.filter(
        (delivery) =>
          delivery.status === "PENDING" || delivery.status === "ASSIGNED",
      ),
    [deliveries],
  );
  /*
   * "EM ROTA" PASSOU A SER UMA PERGUNTA DE DINHEIRO (19/09/2026).
   *
   * Desde que o toque do motoboy marca a entrega, amarrar esta faixa a
   * `DISPATCHED` tiraria dela, no segundo do toque, justamente a entrega cujo
   * dinheiro esta na rua: quem filtrasse "Em rota" para varrer o que esta na
   * rua nao acharia mais a unica linha que precisa de acao. Enquanto o
   * operador nao recebeu, a entrega esta em rota — e e nesta faixa que mora o
   * botao da baixa.
   */
  const dispatchedAll = useMemo(
    () =>
      deliveries.filter(
        (delivery) =>
          delivery.status === "DISPATCHED" ||
          (delivery.status === "DELIVERED" && !delivery.settledAt),
      ),
    [deliveries],
  );
  const doneAll = useMemo(
    () =>
      deliveries.filter(
        (delivery) =>
          delivery.status === "DELIVERED" &&
          // Sob o filtro "entregues hoje" a lista conta o MESMO que o numero
          // do topo: `deliveredAt` no dia civil de hoje (quem ja voltou
          // inclusive). Fora do filtro, so quem ainda nao voltou — de
          // qualquer dia, porque "Retornou" continua sendo uma acao.
          (statusFilter === "DELIVERED"
            ? delivery.deliveredAt !== null &&
              Date.parse(delivery.deliveredAt) >= localDayStartMs()
            : // "VOLTANDO" E DEPOIS DA GAVETA. Sem `settledAt` a entrega que o
              // motoboy acabou de tocar cairia aqui, e o painel afirmaria que
              // ele esta voltando de uma entrega cujo dinheiro ele ainda tem
              // no bolso — na faixa onde o operador procura quem ja acertou.
              // Ela fica em "Em rota" ate a baixa, com o botao dela.
              !delivery.returnedAt && delivery.settledAt !== null),
      ),
    [deliveries, statusFilter],
  );
  // Search normalization and courier filtering do not depend on time. Urgency
  // alone is refreshed by the clock, including deadline/minutesOut crossings.
  // O filtro de estado e uma dimensao a MAIS sobre busca e entregador, nunca
  // no lugar deles: "em rota do Joao que casa com 98765" continua valida.
  const queueFiltered = useMemo(
    () =>
      triageDeliveries({
        deliveries: queueAll,
        query,
        courierId: courierFilter,
      }),
    [queueAll, query, courierFilter],
  );
  const dispatchedFiltered = useMemo(
    () =>
      triageDeliveries({
        deliveries: dispatchedAll,
        query,
        courierId: courierFilter,
      }),
    [dispatchedAll, query, courierFilter],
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
  const dispatched = useMemo(
    () =>
      sort === "urgency"
        ? triageDeliveries({ deliveries: dispatchedFiltered, sort, nowMs })
        : dispatchedFiltered,
    [dispatchedFiltered, sort, nowMs],
  );
  const done = useMemo(
    () =>
      sort === "urgency"
        ? triageDeliveries({ deliveries: doneFiltered, sort, nowMs })
        : doneFiltered,
    [doneFiltered, sort, nowMs],
  );
  const filtering = query.trim().length > 0 || courierFilter !== "";
  const notices = useMemo(
    () =>
      new Map(
        deliveries.map((delivery) => [delivery.id, noticeHrefFor(delivery)]),
      ),
    [deliveries, noticeHrefFor],
  );
  /*
   * O POSTO DE CADA PARADA vem do INSTANTANEO INTEIRO, nunca da faixa: e por
   * isso que "3 paradas" e o tamanho da ida, e nao o pedaco dela que coube
   * aqui. Mesma chave, mesma ordem e mesma parada da vez que os dois mapas
   * usam — `indexRunStops` e `planRuns` leem a mesma `groupRuns`.
   */
  const runStops = useMemo(() => indexRunStops(deliveries), [deliveries]);
  /*
   * As duas faixas viram filas de corridas numa passada so, e os POSTOS de
   * pilha nascem aqui — nao no JSX. Montar o objeto na hora de renderizar
   * daria a `ActiveRow` (que e `memo`) uma identidade nova a cada quadro do
   * relogio, e o `memo` de todas as linhas da doca pararia de valer.
   */
  const runBands = useMemo(() => {
    const onRoute = clusterRuns(dispatched, runStops);
    const back = clusterRuns(done, runStops);
    const slots = new Map<string, RunStopSlot>();
    for (const cluster of [...onRoute, ...back]) {
      // UMA PARADA NA FAIXA NAO E UMA PILHA. Sem cabecalho em cima, "2/3"
      // seria uma charada: nao ha nada na tela dizendo o que e o 3.
      if (cluster.stops.length < 2) continue;
      const last = cluster.stops.length - 1;
      const courierName = cluster.stops[0].courierName ?? "";
      cluster.stops.forEach((delivery, i) => {
        const post = runStops.get(delivery.id);
        slots.set(delivery.id, {
          index: post?.index ?? i + 1,
          total: cluster.total,
          lead: post?.lead ?? false,
          place: i === 0 ? "start" : i === last ? "end" : "mid",
          courierName,
        });
      });
    }
    return { onRoute, back, slots };
  }, [dispatched, done, runStops]);
  /*
   * O FIO DE FAIXA: eyebrow + linha de 1px + contagem DO SERVIDOR (`stats`
   * do overview, o mesmo numero do contador do topo) — nunca a contagem da
   * pagina. Com busca ou entregador pressionado, "N de M": N e o que a
   * pagina mostra desse recorte; M continua sendo o do servidor.
   */
  const bandCount = (shown: number, total: number) =>
    filtering
      ? t("delivery.routes.bandCountFiltered", { shown, total })
      : String(total);
  // Em casa, uma faixa sem cartao nao aparece (a ausencia ja e a resposta);
  // recortada, a faixa fica e diz o vazio em palavras.
  const showDispatched = cutting
    ? statusFilter === "DISPATCHED"
    : dispatched.length > 0;
  const showDone = cutting ? statusFilter === "DELIVERED" : done.length > 0;
  // Com filtro, a fila vazia so avisa se nenhuma faixa abaixo casou.
  const queueEmpty =
    queue.length === 0 &&
    (!filtering || (dispatched.length === 0 && done.length === 0));
  const activeRow = (d: DeliveryDto) => (
    <ActiveRow
      key={d.id}
      d={d}
      runStop={runBands.slots.get(d.id) ?? null}
      selected={d.id === selectedId}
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
      onStage={openStage}
      onUnassign={onUnassign}
      onDispatch={onDispatch}
      onDeliver={onDeliver}
      onReturn={onReturn}
    />
  );
  /*
   * A FAIXA DESENHA CORRIDAS, e cada corrida de uma parada so desenha o que
   * ela sempre desenhou. O cabecalho entra como IRMAO das linhas (nada de
   * `<div>` por fora: `.rd-list > .rd-row` e `.ros-cascade > *` continuam
   * casando), e a pilha e fechada pela folha, que come o vao entre irmaos da
   * mesma moto.
   */
  const runBand = (clusters: RunCluster[]) =>
    clusters.flatMap((cluster) =>
      cluster.stops.length < 2
        ? [activeRow(cluster.stops[0])]
        : [
            <RunHead
              key={`run:${cluster.key}`}
              cluster={cluster}
              clock={clock}
            />,
            ...cluster.stops.map((d) => activeRow(d)),
          ],
    );
  /*
   * O SEGUNDO NUMERO DO FIO: quantas MOTOS a faixa desenhou. O primeiro
   * continua sendo a contagem do SERVIDOR (entregas), intocada — sao coisas
   * diferentes, e por isso uma leva unidade e a outra nao.
   *
   * Ele so nasce quando DIZ algo novo: com sete entregas em sete motos,
   * "Em rota · 7 · 7 motos" seria ruido no caso comum. Aparece exatamente
   * quando houve encadeamento.
   */
  const bandRuns = (clusters: RunCluster[], rows: number) =>
    clusters.length > 0 && clusters.length < rows ? (
      <em className="rd-band-runs" title={t("delivery.routes.bandRunsTitle")}>
        {t("delivery.routes.bandRuns", { count: clusters.length })}
      </em>
    ) : null;
  /*
   * O PALCO SO EXISTE ENQUANTO A ENTREGA EXISTE.
   *
   * Entre abrir o palco e escolher alguem, a entrega pode sair da lista por
   * baixo: outro operador atribui, o cliente desiste, o turno vira. Sem esta
   * busca o palco ficaria perguntando "para quem vai?" sobre um pedido que
   * nao esta mais ali — e a escolha subiria para o servidor, que responderia
   * 409 depois do toque. Sumindo a entrega, a fila volta sozinha.
   */
  const stageDelivery = stage
    ? (deliveries.find((delivery) => delivery.id === stage.id) ?? null)
    : null;
  if (stage && stageDelivery) {
    return (
      <DockStage
        kind={stage.kind}
        d={stageDelivery}
        couriers={assignableCouriers}
        courierColor={courierColor}
        deliveries={deliveries}
        clock={clock}
        busy={stage.kind === "dispatch" ? routeBusy : busy}
        routeOptions={routeOptions}
        routeLoading={routeLoading}
        routeError={routeError}
        routeIndex={routeIndex}
        onSelectRoute={onSelectRoute}
        onConfirmDispatch={onConfirmDispatch}
        onAssign={onAssign}
        onReassign={onReassign}
        onCancel={onCancel}
        onWaiveCode={onWaiveCode}
        onClose={closeStage}
      />
    );
  }
  /* As faixas levam `key` por filtro: trocar de aba REMONTA a faixa e os
     cartoes chegam em cascata (`ros-cascade`), como no mockup. */
  return (
    <>
      {home && (
        <section key="queue" className="rd-list ros-cascade" data-band="queue">
          {queue.map((d) =>
            d.status === "PENDING" ? (
              <DeliveryRow
                key={d.id}
                d={d}
                selected={d.id === selectedId}
                busy={busy}
                clock={clock}
                canAssign={canAssign}
                canCancel={canCancel}
                canCallIfoodDriver={canCallIfoodDriver}
                ifoodStatus={ifoodDriverStatus[d.id] ?? null}
                noticeHref={notices.get(d.id) ?? null}
                onSelect={onSelect}
                onStage={openStage}
                onCallIfoodDriver={onCallIfoodDriver}
              />
            ) : (
              activeRow(d)
            ),
          )}
          {/* FILA LIMPA nao e frase numa caixa: e a moto em baixo-relevo e
              uma frase curta — e o mapa segue protagonista. Com filtro, so a
              frase (a moto diria "nada esperando" sobre um recorte). */}
          {queueEmpty && (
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

      {showDispatched && (
        <section
          key={`dispatched-${statusFilter}`}
          className="rd-list ros-cascade"
          data-band="dispatched"
        >
          <h3 className="rd-band-head">
            <span>{t("delivery.routes.tabDispatched")}</span>
            {counts && <b>{bandCount(dispatched.length, counts.dispatched)}</b>}
            {bandRuns(runBands.onRoute, dispatched.length)}
            {/*
              O SELO DO ETA, encostado nos ETA que ele qualifica.

              Ele nao e legenda — nao ensina cor nenhuma. Ele declara se o
              horario que cada cartao desta faixa mostra leu a rua AGORA ou
              uma media historica. Na legenda flutuante do mapa ele ficava a
              uma tela dos numeros que qualificava; aqui ele encosta neles.

              `null` (primeira carga) nao vira selo: nao saber ainda nao e
              motivo para afirmar "estimado".
            */}
            {liveTraffic !== null && (
              <em
                className={`rd-band-eta${liveTraffic ? " is-live" : ""}`}
                title={t("delivery.routes.etaSourceTitle")}
              >
                {liveTraffic
                  ? t("delivery.routes.liveTraffic")
                  : t("delivery.routes.etaEstimated")}
              </em>
            )}
            <i aria-hidden="true" />
          </h3>
          {runBand(runBands.onRoute)}
          {dispatched.length === 0 && (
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

      {showDone && (
        <section
          key={`done-${statusFilter}`}
          className="rd-list ros-cascade"
          data-band={home ? "returning" : "delivered"}
        >
          <h3 className="rd-band-head">
            <span>
              {home
                ? t("delivery.routes.returningSection")
                : t("delivery.routes.tabDelivered")}
            </span>
            {counts && (
              <b>
                {bandCount(
                  done.length,
                  home ? counts.awaitingReturn : counts.deliveredToday,
                )}
              </b>
            )}
            {/* O SERVIDOR CONTA O ATRASO, a faixa so repete.
                `awaitingReturnLate` e quantos passaram do previsto + 10 min
                sem confirmacao, medido no relogio dele; a tela nunca subtrai
                datas para chegar a esse numero. */}
            {home && counts && counts.awaitingReturnLate > 0 && (
              <em className="rd-band-late">
                {t("delivery.routes.bandReturnLate", {
                  count: counts.awaitingReturnLate,
                })}
              </em>
            )}
            {bandRuns(runBands.back, done.length)}
            <i aria-hidden="true" />
          </h3>
          {runBand(runBands.back)}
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
 * O ENSAIO DE ROTA: "daqui ate onde?" — e nada mais.
 *
 * PEDIDO DO DONO, com as palavras dele: "quero saber como ficaria rotas, para
 * meu restaurante ate algum lugar eu faco essa pesquisa". Ele nao pediu um
 * filtro da lista nem a rota de um pedido que ja existe: pediu uma pergunta
 * hipotetica.
 *
 * ESTE PAINEL NAO ESCREVE NADA. Nao ha `useMutation` aqui dentro, nao ha botao
 * que despache, nao ha entrega criada, nao ha linha gravada em lugar nenhum. O
 * rodape diz isso em portugues, porque uma tela que parece a de despacho
 * precisa desmentir a propria aparencia antes que alguem clique achando que
 * confirmou uma saida.
 *
 * E ELE NAO INVENTA NUMERO. Toda vez que o servidor se recusa a responder —
 * sem ponto da loja, roteirizador degradado, entregador sem regua de pagamento
 * — a tela diz o motivo no lugar do numero. `courierPayView` e a unica porta
 * por onde dinheiro de entregador passa: ela devolve `cents: null` quando nao
 * ha numero, e daqui para baixo nao existe caminho ate o formatador de moeda
 * que nao passe por essa guarda.
 */
function RouteSimulationPanel({
  query,
  originConfigured,
  picked,
  quote,
  quoting,
  quoteFailed,
  onRetry,
  courier,
  onClose,
}: {
  query: string;
  originConfigured: boolean | null;
  picked: AddressCandidate;
  quote: DeliveryQuote | null;
  quoting: boolean;
  quoteFailed: boolean;
  onRetry: () => void;
  courier: DeliveryCourier | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  /*
   * O SELO DE MEDICAO TEM TRES ESTADOS, nao dois. "Nao medido" (sem ponto da
   * loja) e diferente de "medido em linha reta" (roteirizador fora do ar), e
   * os dois sao diferentes de "medido pelas ruas". Espremer os tres em
   * "estimado / exato" apagaria justamente a distincao que decide se o dono
   * pode prometer um horario ao cliente.
   */
  const medicao = !quote
    ? null
    : !quote.originConfigured
      ? t("delivery.simulation.notMeasured")
      : quote.estimated
        ? t("delivery.simulation.measuredStraight")
        : t("delivery.simulation.measuredByStreet");
  const pay = quote?.courierPay ?? null;
  const view = courierPayView(pay as CourierPayTotal | null);

  return (
    <aside
      className="rd-sim-panel rd-glass"
      aria-label={t("delivery.simulation.title")}
    >
      <header>
        <div>
          <span className="rd-sim-badge">
            <RouteIcon size={13} aria-hidden="true" />{" "}
            {t("delivery.simulation.badge")}
          </span>
          <strong>{t("delivery.simulation.title")}</strong>
          <small>{query}</small>
        </div>
        <button
          type="button"
          className="rd-sim-close"
          aria-label={t("delivery.simulation.closeAria")}
          onPointerDown={emberPointerDown}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      {originConfigured === false && (
        <p className="rd-sim-warn" role="status">
          {t("delivery.address.noOrigin")}
        </p>
      )}

      {
        <div className="rd-sim-body">
          {/*
            A ORIGEM E SEMPRE A LOJA, e a tela diz isso em vez de fingir que
            ela e escolhivel: a cotacao le o ponto da filial do proprio token e
            nao existe campo de origem em lugar nenhum do contrato.
          */}
          <p className="rd-sim-route">
            <span>{t("delivery.simulation.from")}</span>
            <b aria-hidden="true">{"\u2192"}</b>
            <span className="rd-sim-to">
              <em>{t("delivery.simulation.to")}</em> {picked.fullLabel}
            </span>
          </p>

          {quoting && (
            <p className="rd-sim-hint" role="status">
              {t("delivery.simulation.measuring")}
            </p>
          )}
          {!quoting && quoteFailed && (
            <p className="rd-sim-warn" role="alert">
              {t("delivery.simulation.error")}{" "}
              <button
                type="button"
                className="rd-sim-retry"
                onPointerDown={emberPointerDown}
                onClick={onRetry}
              >
                {t("delivery.simulation.again")}
              </button>
            </p>
          )}

          {quote && (
            <>
              <div className="rd-sim-facts">
                <div>
                  <span>{t("delivery.planner.distance")}</span>
                  <strong>
                    {quote.distanceKm == null
                      ? "\u2014"
                      : t("delivery.address.km", {
                          value: km(quote.distanceKm * 1000, i18n.language),
                        })}
                  </strong>
                  <small>{medicao}</small>
                </div>
                <div>
                  <span>{t("delivery.simulation.eta")}</span>
                  <strong>
                    {quote.etaMinutes == null
                      ? "\u2014"
                      : t("delivery.simulation.minutes", {
                          count: quote.etaMinutes,
                        })}
                  </strong>
                  {quote.etaMinutes == null && (
                    <small>{t("delivery.simulation.noEta")}</small>
                  )}
                </div>
                <div>
                  <span>{t("delivery.simulation.fee")}</span>
                  <strong>
                    {quote.feeCents == null ? "\u2014" : brl(quote.feeCents)}
                  </strong>
                  <small>
                    {quote.feeCents == null
                      ? t("delivery.simulation.noFee")
                      : quote.outOfRange
                        ? t("delivery.address.outBadge")
                        : t("delivery.simulation.radius", {
                            max: quote.maxKm,
                          })}
                  </small>
                </div>
              </div>

              {/*
                O REPASSE DO ENTREGADOR, quando ha um escolhido no filtro da
                doca. Sem escolha a tela CONVIDA a escolher em vez de mostrar
                um traco mudo — e nunca mostra R$ 0,00, que seria lido como
                "este entregador trabalha de graca".
              */}
              <div className="rd-sim-pay">
                <span>{t("delivery.simulation.courierPay")}</span>
                {!courier ? (
                  <small>{t("delivery.simulation.courierPick")}</small>
                ) : view == null ? (
                  <small>
                    {t("delivery.couriers.pay.reasons.DISTANCE_NOT_MEASURED")}
                  </small>
                ) : view.cents == null ? (
                  <small className="rd-pay-unknown">
                    {view.motivos
                      .map((motivo) => {
                        /*
                          A frase sai do CATALOGO pelo codigo, e traduz junto
                          com o resto da tela. `motivo.motivo` e o ultimo
                          recurso: um codigo que o servidor ganhou e o catalogo
                          ainda nao — melhor a frase em portugues do que a
                          chave crua no lugar do valor a pagar.
                        */
                        const chave = courierPayReasonKey(motivo.codigo);
                        return chave
                          ? t(chave, { faixa: motivo.faixa })
                          : motivo.motivo;
                      })
                      .join(" \u00b7 ")}
                  </small>
                ) : (
                  <strong className="rd-pay-amount">
                    {brl(view.cents)}
                    <b className="rd-sim-who">{courier.name}</b>
                  </strong>
                )}
              </div>

              {quote.geometry == null && (
                <p className="rd-sim-hint">
                  {t("delivery.simulation.noTrace")}
                </p>
              )}
            </>
          )}
        </div>
      }

      <footer className="rd-sim-foot">
        <small>{t("delivery.simulation.createsNothing")}</small>
      </footer>
    </aside>
  );
}

/**
 * AS ROTAS, NA MESMA LINHA DA EQUIPE.
 *
 * Escolher caminho e escolher pessoa sao o MESMO ato para quem opera: olhar
 * algumas opcoes, comparar dois numeros e tocar numa. Por isso a rota nao
 * ganhou desenho proprio — ela usa a linha da garagem (`.rd-chooser-opt`),
 * com o selo de cor no lugar do rosto e o tempo no lugar da carga. Um sexto
 * padrao aqui seria exatamente o que o documento da casa manda nao fazer.
 *
 * A COR DA OPCAO E A COR DELA NO MAPA: `--ros-info` para a escolhida e o tom
 * apagado para as alternativas, os mesmos `routeSelected` / `routeAlternative`
 * de `deliveryPalette()` que desenham as linhas sobre a rua. Tocar na segunda
 * opcao aqui acende a segunda linha la — sem legenda.
 *
 * NENHUM NUMERO E INVENTADO: rotulo, congestionamento, duracao, distancia e a
 * diferenca para a recomendada vem todos do `DeliveryRouteOption` que o
 * servidor mandou. Quando ele nao manda nada, a lista diz isso em palavras em
 * vez de desenhar uma opcao vazia.
 */
const RouteChooser = memo(function RouteChooser({
  options,
  loading,
  error,
  selectedIndex,
  ariaLabel,
  onSelect,
}: {
  options: DeliveryRouteOption[];
  loading: boolean;
  error: boolean;
  selectedIndex: number;
  ariaLabel: string;
  onSelect: (index: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const congestion: Record<DeliveryRouteOption["congestion"], string> = {
    LOW: "delivery.planner.congestionLow",
    MODERATE: "delivery.planner.congestionModerate",
    HEAVY: "delivery.planner.congestionHeavy",
    UNKNOWN: "delivery.planner.congestionUnknown",
  };
  return (
    <div className="rd-chooser">
      <div
        className="rd-chooser-list ros-cascade"
        role="radiogroup"
        aria-label={ariaLabel}
      >
        {/* O GIRO NA MARCA e o AVISO EM PERIGO vieram junto com o passo: eles
            dizem que o servidor esta calculando e que ele nao respondeu, que
            e a diferenca entre "espere" e "nao vai vir". Uma frase parada no
            lugar do giro faria a espera parecer resposta. */}
        {loading && (
          <div className="rd-route-loading" role="status">
            <i />
            <span>{t("delivery.planner.calculating")}</span>
          </div>
        )}
        {!loading && error && (
          <div className="rd-route-error" role="status">
            <TriangleAlert size={16} aria-hidden="true" />{" "}
            {t("delivery.planner.error")}
          </div>
        )}
        {!loading &&
          !error &&
          options.map((option) => (
            <button
              key={option.index}
              type="button"
              role="radio"
              aria-checked={option.index === selectedIndex}
              className="rd-chooser-opt is-route"
              /* A recomendada do servidor e a `0`; as outras sao alternativa.
                 O atributo desce como DADO e a folha escolhe o tom, do mesmo
                 jeito que o estado do entregador faz na linha de cima. */
              data-route={option.index === 0 ? "best" : "alt"}
              onPointerDown={emberPointerDown}
              onClick={() => onSelect(option.index)}
            >
              <span className="rd-route-swatch" aria-hidden="true" />
              <span className="rd-chooser-id">
                <strong>{option.label}</strong>
                <small className="rd-chooser-sign">
                  {t(congestion[option.congestion])}
                  {" · "}
                  {km(option.distanceMeters, i18n.language)} km
                  {option.deltaMinutes ? ` · +${option.deltaMinutes} min` : ""}
                </small>
              </span>
              {/* O TEMPO E O NUMERO DA DECISAO, e por isso ele fica na coluna
                  dos numeros, em mono, como o dinheiro do recibo. */}
              <b className="rd-route-eta">
                {Math.max(1, Math.round(option.durationSec / 60))} min
              </b>
            </button>
          ))}
        {!loading && !error && options.length === 0 && (
          <p className="rd-chooser-empty">{t("delivery.planner.error")}</p>
        )}
      </div>
    </div>
  );
});

/**
 * A EQUIPE GRANDE COMECA NO SETIMO NOME.
 *
 * MEDIDO, e nao escolhido: com o recibo do pedido grudado no topo (~200px) e
 * as fichas ancoradas no pe, a area da lista fica em ~300px num monitor de
 * 900px de altura — cinco linhas de 56px com os vaos. Ate seis pessoas, quem
 * esta escondido esta a uma rolagem de distancia e uma busca seria um campo a
 * mais para quatro nomes. Do setimo em diante ha SEMPRE alguem abaixo da
 * dobra, e a pergunta deixa de ser "quem eu escolho" e vira "cade o Fulano".
 *
 * O dono: "e para pensar em um ambiente com mais de 10 motoboys".
 */
const EQUIPE_GRANDE = 7;

const CourierChooser = memo(function CourierChooser({
  couriers,
  courierColor,
  deliveries,
  clock,
  value,
  disabled,
  ariaLabel,
  onPick,
}: {
  couriers: DeliveryCourier[];
  /** A cor de cada entregador no MAPA — a mesma, nunca uma segunda tabela. */
  courierColor: Map<string, string>;
  deliveries: DeliveryDto[];
  clock: LiveClock;
  value: string;
  disabled?: boolean;
  ariaLabel: string;
  onPick: (courierId: string) => void;
}) {
  const { t } = useTranslation();
  /*
   * A BUSCA SO NASCE COM EQUIPE GRANDE. Ela filtra por NOME e por PLACA —
   * duas coisas que o operador tem na cabeca ou na mao quando procura alguem
   * especifico — usando o mesmo `foldText` da fila, que e o que faz o "joao"
   * digitado achar o nome acentuado. Ela nao ordena e nao esconde grupo: so
   * recorta.
   */
  const [busca, setBusca] = useState("");
  const equipeGrande = couriers.length >= EQUIPE_GRANDE;
  const termo = foldText(equipeGrande ? busca : "");
  const casa = (c: DeliveryCourier) =>
    termo.length === 0 ||
    foldText(c.name).includes(termo) ||
    foldText(c.plate).includes(termo);
  const disponiveis = couriers.filter((c) => c.status === "AVAILABLE");
  const naRua = couriers.filter((c) => c.status === "ON_ROUTE");
  const available = disponiveis.filter(casa);
  const onRoute = naRua.filter(casa);
  const filtrando = termo.length > 0;
  /*
   * O FIO DA FAIXA, com a MESMA gramatica de contagem da fila logo acima:
   * sem filtro, o numero; com filtro, "N de M" — N e o que esta na tela, M
   * continua sendo quantos aquele grupo tem. Some o numero e o operador
   * passa a achar que a equipe encolheu.
   */
  const banda = (rotulo: string, mostrados: number, total: number) => (
    <p className="rd-chooser-band">
      <span>{rotulo}</span>
      <b>
        {filtrando
          ? t("delivery.routes.bandCountFiltered", {
              shown: mostrados,
              total,
            })
          : total}
      </b>
      <i aria-hidden="true" />
    </p>
  );
  const linha = (c: DeliveryCourier) => (
    <CourierOption
      key={c.id}
      courier={c}
      color={courierColor.get(c.id) ?? null}
      deliveries={deliveries}
      clock={clock}
      picked={value === c.id}
      disabled={disabled}
      onPick={onPick}
    />
  );
  return (
    <div className="rd-chooser" role="group" aria-label={ariaLabel}>
      {equipeGrande && (
        <label className="rd-chooser-find">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={busca}
            disabled={disabled}
            onChange={(event) => setBusca(event.target.value)}
            placeholder={t("delivery.routes.courierFind")}
            aria-label={t("delivery.routes.courierFindAria")}
          />
        </label>
      )}
      {/* A CASCATA ENVOLVE SO AS LINHAS. Com ela no conteiner, a busca — que
          fica parada no topo — entrava escalonada junto e o campo pulava sob
          o dedo de quem ja estava digitando. */}
      <div className="rd-chooser-list ros-cascade">
        {disponiveis.length > 0 &&
          banda(
            t("delivery.routes.groupAvailable"),
            available.length,
            disponiveis.length,
          )}
        {available.map(linha)}
        {naRua.length > 0 &&
          banda(t("delivery.routes.groupOnRoute"), onRoute.length, naRua.length)}
        {onRoute.map(linha)}
        {couriers.length === 0 && (
          <p className="rd-chooser-empty">
            {t("delivery.routes.courierPlaceholder")}
          </p>
        )}
        {/* Equipe existe, mas o termo nao achou ninguem: dizer isso e melhor
            que devolver duas faixas com zero e nenhuma explicacao. */}
        {couriers.length > 0 && filtrando && available.length === 0 && onRoute.length === 0 && (
          <p className="rd-chooser-empty">
            {t("delivery.routes.courierFindEmpty", { term: busca.trim() })}
          </p>
        )}
      </div>
    </div>
  );
});

/**
 * UMA PESSOA DA GARAGEM.
 *
 * Componente proprio, e nao um `map` gordo la em cima, por um motivo de
 * relogio: a idade da ultima posicao ENVELHECE, entao a linha precisa assinar
 * o tique de `useDeliveryClock` — e so quem tem `lastPositionAt` sem posicao
 * fresca precisa disso. Assinando aqui, uma equipe de doze pessoas com uma
 * posicao velha faz UMA linha reavaliar por segundo, e nao doze.
 */
const CourierOption = memo(function CourierOption({
  courier,
  color,
  deliveries,
  clock,
  picked,
  disabled,
  onPick,
}: {
  courier: DeliveryCourier;
  color: string | null;
  deliveries: DeliveryDto[];
  clock: LiveClock;
  picked: boolean;
  disabled?: boolean;
  onPick: (courierId: string) => void;
}) {
  const { t } = useTranslation();
  const live = Boolean(courier.position);
  const aging = !live && Boolean(courier.lastPositionAt);
  const nowMs = useDeliveryClock(clock, aging);
  const position = courierPositionState(courier, nowMs);
  const report = courierReportRollup(deliveries, courier.id);
  const reportText = report ? courierReportText(report, t) : null;
  const seenText =
    position && !position.live && position.minutes != null
      ? lastPositionText(position.minutes, t)
      : null;
  /*
   * UMA LINHA SO DEBAIXO DO NOME, e ela diz a coisa mais importante que ha
   * para dizer sobre aquela pessoa AGORA.
   *
   * FOTO DO DONO, 20/09/2026: "veja que os espacamento entre cada card de
   * motoboy ali esta um diferente do outro". Medido na bancada, o vao entre
   * as linhas era o MESMO em todas (4px); o que variava era a ALTURA delas —
   * 56px no caso comum, 77px em quem nao tem regua de pagamento (a etiqueta
   * abria uma terceira linha) e 68px em quem tem nome comprido (ele quebrava
   * em duas). Numa lista de COMPARACAO, altura desigual le como espacamento
   * desigual: o olho varre a banda inteira, nao a caixa.
   *
   * Entao a linha passou a ter regua: o rosto (40px) e quem manda na altura,
   * e o texto cabe dentro dele — nome numa linha so, e UMA segunda linha, com
   * o que vence:
   *
   *   1. SEM REGUA DE PAGAMENTO. Na hora de escolher, "nao sei quanto pagar
   *      esta pessoa" vale mais que "vi ela ha 11 h": o primeiro e uma
   *      decisao que ainda da para tomar, o segundo e so contexto.
   *   2. a idade do ultimo sinal ("visto ha 11 h");
   *   3. a placa, que nao promete nada e so identifica.
   *
   * O "ao vivo" saiu DESTA linha e virou um ponto no proprio rosto — que e
   * onde presenca mora em qualquer tela que ja teve de mostrar isso. O fato
   * nao mudou: e a mesma posicao fresca que tira o veiculo simulado do mapa.
   *
   * O que sai da tela continua inteiro no `title` da linha.
   */
  const semRegua = courierPayReady(courier) === false;
  const sinal = semRegua ? null : (seenText ?? courier.plate ?? null);
  const carga = Math.min(courier.activeCount, 4);
  /*
   * O AVISO VENCE A IDENTIDADE, e por isso a cor da pessoa NAO e estampada
   * quando ha retorno vencido.
   *
   * O estilo em linha ganha de qualquer regra da folha — e a folha e quem
   * sabe pintar `data-report="returnLate"` de perigo. Com a cor da pessoa
   * cravada aqui, a linha de quem esta com o retorno atrasado saia no tom
   * dela (medido na bancada: amarelo sereno onde devia haver vermelho), e o
   * unico relato que muda a decisao de empilhar mais uma entrega em alguem
   * passava despercebido.
   *
   * Quando nao ha o que avisar, a cor volta a ser a da pessoa no mapa.
   */
  const tomDaPessoa = report?.kind === "returnLate" ? null : color;
  return (
    <button
      type="button"
      className="rd-chooser-opt"
      data-status={courier.status}
      /* O relato mais urgente desce como DADO; a folha decide o tom. O
         retorno vencido e o unico que muda a decisao de empilhar mais uma
         entrega em alguem, e por isso ele pinta a linha. */
      data-report={report?.kind}
      data-live={position?.live ? "" : undefined}
      aria-pressed={picked}
      disabled={disabled}
      /* A COR DA PESSOA NO MAPA vira o tom da linha inteira: anel, veiculo,
         tracos da carga e a brasa do toque. Sem cor conhecida (entregador
         fora do snapshot do mapa) — ou com um aviso que precisa vencer a
         identidade —, a linha cai no tom que a FOLHA escolher. */
      style={
        tomDaPessoa ? ({ "--rd-tone": tomDaPessoa } as CSSProperties) : undefined
      }
      onPointerDown={emberPointerDown}
      onClick={() => onPick(courier.id)}
      title={[
        courier.name,
        position?.live
          ? t("delivery.routes.courierLiveTitle", { name: courier.name })
          : seenText,
        courier.activeCount > 0
          ? t("delivery.routes.activeCount", { count: courier.activeCount })
          : null,
        reportText,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <span className="rd-chooser-face">
        {/* A FOTO POR CIMA, AS INICIAIS POR BAIXO — o mesmo arranjo da ficha
            da base do dock, e pelo mesmo motivo: link quebrado devolve a
            pessoa em duas letras, nunca um buraco cinza. `referrerPolicy`
            fecha o vazamento do endereco do painel para o host da imagem. */}
        <b>{initialsOf(courier.name)}</b>
        {courier.photoUrl && (
          <img
            className="rd-courier-photo"
            src={courier.photoUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
          />
        )}
        <i className="rd-chooser-veh" aria-hidden="true">
          <CourierVehicleGlyph vehicle={courier.vehicle} />
        </i>
        {/* PRESENCA MORA NO ROSTO, e nao numa palavra debaixo do nome: e onde
            qualquer tela que ja precisou mostrar isso a coloca, e e o que
            libera a segunda linha para dizer outra coisa. O ponto so existe
            com posicao FRESCA do servidor — nunca como enfeite de "online". */}
        {position?.live && <i className="rd-chooser-live" aria-hidden="true" />}
      </span>
      <span className="rd-chooser-id">
        <strong>{courier.name}</strong>
        {/*
          DESPACHAR SEM SABER QUANTO PAGAR. O overview manda `payConfigured` (e
          so ele: nenhum valor de dinheiro viaja para esta tela), entao a marca
          aparece ANTES de a pessoa sair — ate aqui o sistema so descobria a
          falta no acerto, depois de ela ja ter rodado o dia inteiro.

          Ela NAO desabilita a linha: despachar quem ainda nao tem regua e
          decisao legitima de quem esta no balcao com o pedido pronto.

          Ela OCUPA a segunda linha em vez de abrir uma terceira: ver a regua
          da linha, acima. Mesma classe, mesmas palavras, mesmo token — o que
          a folha ajusta aqui e so o respiro, que numa linha de 56px nao cabe.
        */}
        {semRegua ? (
          <em className="rd-pay-chip">{t("delivery.couriers.pay.missing")}</em>
        ) : (
          sinal && <small className="rd-chooser-sign">{sinal}</small>
        )}
      </span>
      {/* A CARGA, EM TRACOS. Zero nao desenha nada: a ausencia e a resposta, e
          e ela que faz "quem esta livre" saltar na varredura da coluna. */}
      {courier.activeCount > 0 && (
        <span
          className="rd-chooser-load"
          aria-hidden="true"
          data-over={courier.activeCount > 4 ? "" : undefined}
        >
          {Array.from({ length: carga }, (_, i) => (
            <i key={i} style={{ "--rd-pip": String(i) } as CSSProperties} />
          ))}
          {courier.activeCount > 4 && <b>+{courier.activeCount - 4}</b>}
        </span>
      )}
    </button>
  );
});

/**
 * O PALCO DA DOCA — a doca muda de apresentacao, e nao abre uma caixa.
 *
 * O DONO, com as palavras dele (20/09/2026): "trabalhar MUUUITO nessa doca,
 * ela precisa ser dinamica, igual o dynamic island da apple ... selecionando
 * motoboy, com ele ja partindo, com ele voltando, tem muita coisa agrupada,
 * em cima do outro".
 *
 * ATE AQUI, ESCOLHER ERA CRESCER O CARTAO. "Atribuir" abria uma segunda linha
 * DENTRO do cartao de 84px e despejava ali as quatro pessoas, cada uma como
 * uma pilula que envolvia, dentro de uma doca de 340px. O cartao pulava de
 * altura, a fila abaixo dele descia junto, e a etiqueta de pendencia de
 * cadastro atravessava a pilula. Era um formulario morando num item de lista.
 *
 * A LINGUA DO DYNAMIC ISLAND E OUTRA: a superficie e UMA so, com identidade
 * fixa, e ela troca de APRESENTACAO. A doca nao ganha uma caixa por cima nem
 * um dialogo por baixo — ela vira, por um instante, a pergunta que esta sendo
 * feita, com o pedido nomeado no alto para ninguem escolher no escuro. Voltar
 * devolve a fila exatamente onde ela estava.
 *
 * NADA DE MODAL, e isso e decisao: um dialogo apagaria o mapa atras — e o
 * mapa e justamente onde o operador confere de onde a moto vai sair. O palco
 * ocupa a area da FILA, entre as abas e as fichas, e as duas continuam vivas.
 */
/*
 * OS CINCO ATOS QUE A DOCA FAZ POR APRESENTACAO.
 *
 * "assign" e "swap" escolhem PESSOA; "dispatch" escolhe CAMINHO; "cancel" e
 * "waive" nao escolhem nada — pedem uma FRASE e cobram uma consequencia. Os
 * cinco sao a mesma coisa do ponto de vista de quem opera: uma pergunta feita
 * sobre um pedido nomeado, e por isso moram no mesmo palco, com o mesmo
 * recibo e o mesmo caminho de volta. O despacho vinha de um vidro flutuando
 * no canto do mapa; desistir e liberar vinham de uma segunda linha que
 * crescia dentro de um cartao de 84px. Eram tres jeitos diferentes de pedir a
 * mesma coisa na mesma tela.
 */
type DockStageKind = "assign" | "swap" | "dispatch" | "cancel" | "waive";

/** A pergunta que cada ato faz, no alto do recibo. */
const STAGE_ASK: Record<DockStageKind, string> = {
  assign: "delivery.routes.stageAssign",
  swap: "delivery.routes.stageSwap",
  dispatch: "delivery.routes.stageDispatch",
  cancel: "delivery.routes.stageCancel",
  waive: "delivery.routes.stageWaive",
};

/*
 * A CONSEQUENCIA DE CADA ATO QUE NAO ESCOLHE, DITA EM VOZ ALTA.
 *
 * Estas duas frases ja existiam — moravam no `title` dos botoes "Desistir" e
 * "Liberar sem codigo", ou seja, num balao que so aparece para quem tem mouse
 * e espera um segundo parado. Num tablet de balcao, que e onde esta tela
 * trabalha, elas simplesmente nao existiam: o operador apertava e torcia.
 *
 * No palco elas sao o CORPO. Onde os outros atos mostram a lista de opcoes,
 * estes mostram o que vai acontecer — e e isso que o dono pediu quando disse
 * "as informacoes importantes faceis de ver".
 */
const STAGE_NOTE: Partial<Record<DockStageKind, string>> = {
  cancel: "delivery.routes.cancelTitle",
  waive: "delivery.routes.codeWaiveTitle",
};

const DockStage = memo(function DockStage({
  kind,
  d,
  couriers,
  courierColor,
  deliveries,
  clock,
  busy,
  routeOptions,
  routeLoading,
  routeError,
  routeIndex,
  onSelectRoute,
  onConfirmDispatch,
  onAssign,
  onReassign,
  onCancel,
  onWaiveCode,
  onClose,
}: {
  kind: DockStageKind;
  d: DeliveryDto;
  couriers: DeliveryCourier[];
  /** A cor de cada entregador no MAPA; a lista pinta com ela. */
  courierColor: Map<string, string>;
  /** A fila inteira: e dela que sai o relato de cada entregador. */
  deliveries: DeliveryDto[];
  clock: LiveClock;
  busy: boolean;
  /** As rotas que o servidor calculou para o despacho, e o estado da busca. */
  routeOptions: DeliveryRouteOption[];
  routeLoading: boolean;
  routeError: boolean;
  routeIndex: number;
  onSelectRoute: (index: number) => void;
  onConfirmDispatch: () => void;
  onAssign: (id: string, courierId: string) => void;
  onReassign: (
    id: string,
    courierId: string,
    reason: string,
    version: number,
  ) => void;
  onCancel: (id: string, reason: string) => void;
  onWaiveCode: (id: string, reason: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  /*
   * O PALCO CHAMA O FOCO PARA SI, e isso nao e enfeite: ele TROCA o conteudo
   * da doca sem navegar. Quem opera por teclado ou leitor de tela apertou
   * "Atribuir" e, sem isto, continuaria com o foco num botao que acabou de
   * deixar de existir — o proximo `Tab` cairia no comeco do documento, longe
   * da pergunta que a tela passou a fazer.
   *
   * O alvo e o PROPRIO palco (`tabIndex={-1}`), e nao o primeiro entregador:
   * focar uma pessoa da lista faria o leitor anunciar um nome solto, sem a
   * pergunta e sem o pedido. Focando o grupo, o `aria-label` dele e lido
   * primeiro, e a lista vem logo depois, na ordem em que esta desenhada.
   */
  const palco = useRef<HTMLElement | null>(null);
  useEffect(() => {
    palco.current?.focus({ preventScroll: true });
  }, []);
  /*
   * O PALCO NASCE DE ONDE A MAO ESTAVA — Movimento Brasa, o mesmo gesto do
   * recibo da Conta (`BillDetailPanel`, que escala a partir do tiquete
   * tocado).
   *
   * `applyPressOrigin` le o ultimo `pointerdown` do documento (ele tem 800ms
   * de validade) e escreve `--ros-origin-x/y` em porcentagem do proprio
   * retangulo; a folha usa isso como `transform-origin` da mola de entrada.
   * O palco abre no mesmo quadro do clique em "Atribuir", entao o toque
   * ainda esta fresco e nao ha o que guardar de antemao.
   *
   * `useLayoutEffect`, e nao `useEffect`: a origem precisa estar escrita
   * ANTES do primeiro quadro pintado, senao a mola comeca do centro e salta
   * para a origem no quadro seguinte.
   *
   * Abertura sem toque — teclado, atalho — nao escreve nada, e a folha cai no
   * centro, que e o certo: nao houve ponto nenhum.
   */
  useLayoutEffect(() => {
    if (palco.current) applyPressOrigin(palco.current);
  }, []);
  /*
   * ATRIBUIR resolve no toque: escolher E a acao, e nao ha o que confirmar.
   * TROCAR pede MOTIVO — o servidor exige de 3 a 200 caracteres e ele viaja
   * para a trilha de auditoria —, entao a escolha fica pendurada ate o motivo
   * existir. Sao dois estados do MESMO palco, e nao dois palcos.
   */
  const [swapCourierId, setSwapCourierId] = useState("");
  const [swapReason, setSwapReason] = useState("");
  const swapReady = Boolean(swapCourierId) && swapReason.trim().length >= 3;
  /*
   * DESISTIR e LIBERAR sao os outros dois motivos que o servidor guarda, e o
   * minimo e o mesmo dele: de 3 a 200 caracteres. Pedir menos aqui so
   * empurraria a recusa para depois do toque.
   *
   * Cada ato tem o seu campo em vez de um campo unico do palco porque a
   * pergunta e outra em cada um — "por que esta entrega nao vai?" e "por que
   * esta entrega segue sem o codigo?" nao sao a mesma frase, e um texto
   * escrito para uma delas nunca deve reaparecer dentro da outra.
   */
  const [giveReason, setGiveReason] = useState("");
  const giveReady = giveReason.trim().length >= 3;
  const [waiveReason, setWaiveReason] = useState("");
  const waiveReady = waiveReason.trim().length >= 3;
  /*
   * A ESPERA, do MESMO dado e pelo MESMO limite do cartao da fila: `placedAt`
   * contra `PENDING_LONG_WAIT_MINUTES`. Duas contas diferentes para a mesma
   * espera dariam um cartao em perigo com um palco sereno por cima dele.
   *
   * O relogio da casa assina aqui (`useDeliveryClock`) porque a barra ANDA
   * enquanto o palco esta aberto — escolher entregador com o pedido parado ha
   * 14 minutos e ver a barra virar perigo aos 15 e a propria pressao da
   * operacao aparecendo na tela.
   */
  /* A rota que o pe confirma: a escolhida, ou a primeira quando o operador
     ainda nao tocou em nenhuma (o servidor manda a recomendada em `0`). */
  const rotaEscolhida =
    routeOptions.find((option) => option.index === routeIndex) ??
    routeOptions[0];
  /* A consequencia deste ato, quando ele tem uma — ver `STAGE_NOTE`. Ela
     decide o corpo do palco: aviso no lugar de lista. */
  const aviso = STAGE_NOTE[kind] ?? null;
  const agoraMs = useDeliveryClock(clock, true);
  const esperandoMin = Math.max(
    0,
    Math.floor((agoraMs - Date.parse(d.placedAt)) / 60_000),
  );
  /*
   * A REGUA DA FILA SO VALE PARA QUEM ESTA NA FILA (20/09/2026).
   *
   * A barra mede `placedAt` contra `PENDING_LONG_WAIT_MINUTES` — o limite em
   * que ESTA TELA passa a alertar sobre um pedido parado sem entregador. Ela
   * nasceu no palco de "Atribuir", onde a entrega esta, por definicao, parada
   * na fila.
   *
   * Nos palcos que abrem sobre uma entrega JA NA RUA (trocar, liberar sem
   * codigo, despachar) ela mentia por construcao: qualquer entrega com mais
   * de 15 minutos de idade — ou seja, praticamente toda entrega que ja saiu —
   * aparecia com a barra cheia e o recibo inteiro em vermelho, dizendo
   * "esperando ha muito" sobre um pedido que esta chegando ao cliente. Uma
   * barra que esta sempre cheia nao informa nada, e o vermelho que aparece
   * sempre deixa de querer dizer perigo.
   *
   * O cartao da fila (`DeliveryRow`) so existe para PENDING, e e so ali que
   * ele pinta `data-waiting="long"`. O palco passa a ler a MESMA fronteira.
   */
  const naFila = d.status === "PENDING";
  const esperaLonga =
    naFila &&
    Number.isFinite(esperandoMin) &&
    esperandoMin >= PENDING_LONG_WAIT_MINUTES;
  const esperaFracao = Math.min(
    1,
    Number.isFinite(esperandoMin)
      ? esperandoMin / PENDING_LONG_WAIT_MINUTES
      : 0,
  );
  return (
    <section
      className="rd-stage"
      ref={palco}
      tabIndex={-1}
      /* ESC VOLTA, como em toda superficie que se abre nesta casa. O ouvinte
         mora no palco e nao no documento: a doca nao e modal, e um ouvinte
         global aqui roubaria o Esc de quem esta com um dialogo aberto por
         cima (acerto da entrega, entregadores, iFood). */
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
      data-kind={kind}
      /* O ESTADO DESCE COMO DADO, e a folha escolhe o tom — a mesma regra do
         cartao, no mesmo bloco de CSS. A coluna de inicio do palco e a mesma
         cor da coluna do cartao que ele cobriu. */
      data-status={d.status}
      aria-label={t(STAGE_ASK[kind])}
    >
      {/*
        O RECIBO — o cartao do pedido na lingua da tela de Conta (20/09/2026).

        O DONO: "esse card precisa ser mais trabalhado, precisa ser mais
        organizado, as informacoes importantes faceis de ver! ... a tela de
        contas, eu acertei em cheio o design, e as animacoes dela ... eu quero
        naquele estilo".

        Entao o estilo saiu DE LA, e nao de mim. O recibo da Conta
        (`billing-v2.css`, `.bil-rc`) resolve exatamente este problema — um
        objeto que o operador toca numa fila e que precisa se apresentar
        inteiro — e resolve com quatro decisoes que este cartao copia:

          1. NASCE DE ONDE A MAO ESTAVA. `applyPressOrigin` escreve
             `--ros-origin-x/y` e a mola escala dali. O recibo da Conta nasce
             do tiquete tocado; este nasce do botao "Atribuir".
          2. UM SALTO DE HIERARQUIA, NAO CINCO PESOS. Um titulo em fonte de
             display, e todo o resto num degrau so abaixo dele. Na Conta o
             titulo e o nome da mesa; aqui e o nome de quem vai receber.
          3. OS FATOS NUMA LINHA DE PONTOS MEDIOS (`.bil-rc-meta`), cada um
             existindo so quando existe — nunca um rotulo com traco no lugar
             de um dado que nao veio.
          4. UMA BARRA DE DADO REAL QUE ANDA. Na Conta e "ja entrou / falta"
             sobre o total. Aqui e a ESPERA contra o limite em que esta
             propria tela passa a alertar (`PENDING_LONG_WAIT_MINUTES`) — o
             mesmo limite que pinta o cartao de perigo na fila. Nao e promessa
             de entrega: e a regra da casa, desenhada.

        A ESCALA E QUE NAO COPIA. O recibo tem uma coluna inteira e usa 2rem
        no titulo; a doca tem 348px uteis, e 2rem faria "Maria Aparecida de
        Souza" ocupar tres renques. O DEGRAU de hierarquia e o mesmo; o
        tamanho e o que cabe.
      */}
      <header
        className="rd-stage-rc"
        /*
         * A ESPERA LONGA TINGE O RECIBO INTEIRO, e nao so a barra.
         *
         * Na fila, `data-waiting="long"` troca o `--rd-tone` do cartao todo —
         * coluna, codigo, tempo. Sem o mesmo aqui, a MESMA entrega aparecia
         * com a coluna vermelha na lista e com a coluna ambar no palco, a um
         * palmo de distancia. Uma atributo so, no recibo, e a cascata leva o
         * tom para o selo, a barra e a legenda.
         */
        data-wait={esperaLonga ? "long" : undefined}
      >
        <div className="rd-stage-head">
          <div className="rd-stage-title">
            <span className="rd-stage-ask">{t(STAGE_ASK[kind])}</span>
            {/* O PEDIDO NOMEADO. Sem ele o palco pergunta "para quem vai?"
                sobre coisa nenhuma — e a fila, que respondia essa pergunta, e
                justamente o que o palco cobriu. */}
            <strong className="rd-stage-who">{d.customerName}</strong>
            <p className="rd-stage-meta">
              <span className="rd-stage-num">{d.code}</span>
              <span>{d.neighborhood ?? d.addressLine}</span>
              {d.distanceMeters != null && (
                <span>{km(d.distanceMeters, i18n.language)} km</span>
              )}
            </p>
          </div>
          {/* VOLTAR fica no canto, e e o primeiro na ordem de TABULACAO (o
              TSX o desenha depois, a folha o coloca na coluna 2): quem abriu
              o palco sem querer nao varre a lista inteira para achar a saida,
              e quem le a tela recebe o pedido antes do botao de fechar. */}
          <button
            type="button"
            className="rd-stage-back"
            onPointerDown={emberPointerDown}
            onClick={onClose}
            aria-label={t("delivery.routes.cancelBack")}
            title={t("delivery.routes.cancelBack")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {/* O DINHEIRO E O NUMERO DA CASA: mono, tabular, e rolando como o
            "falta entrar" da Conta. E o valor que a pessoa escolhida vai
            carregar — a unica cifra desta decisao. */}
        <div className="rd-stage-money">
          <strong>
            <RollingNumber value={brl(d.totalCents)} />
          </strong>
          <span className="rd-stage-pill">
            <i aria-hidden="true" />
            {esperandoMin >= 1
              ? t("delivery.routes.waitedFor", { count: esperandoMin })
              : t("delivery.routes.justNow")}
          </span>
        </div>
        {/*
          A BARRA DA ESPERA. `placedAt` contra `PENDING_LONG_WAIT_MINUTES` —
          o MESMO limite que vira tom de perigo no cartao da fila e anel no
          pino do mapa. Passado o limite ela enche e assume o perigo; a
          legenda da direita para de contar e diz o que esta acontecendo.

          Ela NAO promete entrega. O que ela desenha e a regra desta tela.
        */}
        {naFila && (
          <div className="rd-stage-wait">
            <div className="rd-stage-track">
              <i style={{ inlineSize: `${Math.round(esperaFracao * 100)}%` }} />
            </div>
            <p className="rd-stage-legend">
              <span>{t("delivery.routes.stageWaiting")}</span>
              <b>
                {esperaLonga
                  ? t("delivery.routes.legendLongWait")
                  : t("delivery.routes.stageWaitLimit", {
                      count: PENDING_LONG_WAIT_MINUTES,
                    })}
              </b>
            </p>
          </div>
        )}
      </header>
      <div className="rd-stage-body">
        {aviso ? (
          /*
            O AVISO OCUPA O LUGAR DA LISTA porque e ele o conteudo do ato: nao
            ha o que escolher em desistir nem em liberar, ha o que entender.
            Uma lista vazia com um campo embaixo faria o palco parecer quebrado.

            E ELE E SO O TEXTO. Ele ja teve um selo de icone e uma caixa
            tingida em volta — quatro enfeites para carregar doze palavras, que
            e o desenho de painel gerado. A explicacao mora solta, em cinza,
            embaixo do que ela explica; a cor foi toda para o botao do pe, que
            e onde ela decide alguma coisa.
          */
          <p className="rd-stage-note">{t(aviso)}</p>
        ) : kind === "dispatch" ? (
          <RouteChooser
            options={routeOptions}
            loading={routeLoading}
            error={routeError}
            selectedIndex={routeIndex}
            ariaLabel={t("delivery.planner.optionsAria")}
            onSelect={onSelectRoute}
          />
        ) : (
          <CourierChooser
            couriers={couriers}
            courierColor={courierColor}
            deliveries={deliveries}
            clock={clock}
            value={kind === "swap" ? swapCourierId : ""}
            disabled={busy}
            ariaLabel={t(
              kind === "assign"
                ? "delivery.routes.assignAria"
                : "delivery.routes.reassignAria",
              { code: d.code },
            )}
            onPick={(courierId) => {
              if (kind === "assign") {
                onAssign(d.id, courierId);
                onClose();
                return;
              }
              setSwapCourierId(courierId);
            }}
          />
        )}
      </div>
      {/*
        O MOTIVO NAO E BUROCRACIA: e o que o servidor grava na trilha de
        auditoria da troca, e e o que responde "por que este pedido trocou de
        entregador" no fim do turno. Minimo de 3 caracteres porque e o minimo
        que o servidor aceita — pedir menos aqui so empurraria a recusa para
        depois do toque.

        Ele so nasce DEPOIS da escolha: um campo de motivo aberto antes de
        haver troca nenhuma e um formulario pedindo justificativa de nada.
      */}
      {/*
        O PE DO DESPACHO: a procedencia do numero e o botao que poe a pessoa
        na rua. A frase de procedencia nao e enfeite — ela diz se o ETA leu a
        rua agora, se veio do roteirizador ou se e a conta reta de fallback, e
        e a unica coisa nesta tela que qualifica o horario que o cliente vai
        receber.
      */}
      {kind === "dispatch" && (
        <footer className="rd-stage-foot">
          {rotaEscolhida && (
            <p className="rd-stage-source">
              {rotaEscolhida.liveTraffic
                ? t("delivery.planner.liveTrafficNote")
                : rotaEscolhida.source === "osrm"
                  ? t("delivery.planner.osrmNote")
                  : t("delivery.planner.fallbackNote")}
            </p>
          )}
          <button
            className="rd-btn rd-btn-primary"
            onPointerDown={emberPointerDown}
            type="button"
            disabled={!rotaEscolhida || busy}
            onClick={onConfirmDispatch}
          >
            <Truck size={15} aria-hidden="true" />{" "}
            {busy
              ? t("delivery.planner.dispatching")
              : t("delivery.planner.confirm")}
          </button>
        </footer>
      )}
      {kind === "swap" && swapCourierId && (
        <footer className="rd-stage-foot">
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
              onClose();
            }}
          >
            {t("delivery.routes.reassignConfirm")}
          </button>
        </footer>
      )}
      {/*
        O PE DE DESISTIR. O motivo e obrigatorio porque e ele que responde
        "por que este pedido nao foi" no fim do turno, e e ele que viaja para
        o estorno quando a conta ja tinha dinheiro.

        O botao veste o TOM DO ATO e NAO e o `rd-btn-primary` dos outros pes:
        o pe do palco e sempre o mesmo lugar da tela, entao a unica coisa que
        separa "poe a moto na rua" de "tira o pedido da fila" e a cor. Aqui
        ela e o vermelho, porque desistir e a unica acao desta tela que tira o
        pedido do cliente e pode obrigar o dinheiro a voltar.
      */}
      {kind === "cancel" && (
        <footer className="rd-stage-foot">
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
            className="rd-btn rd-btn-confirm"
            onPointerDown={emberPointerDown}
            type="button"
            disabled={busy || !giveReady}
            onClick={() => {
              if (!giveReady) return;
              onCancel(d.id, giveReason.trim());
              onClose();
            }}
          >
            {t("delivery.routes.cancelConfirm")}
          </button>
        </footer>
      )}
      {/*
        O PE DE LIBERAR. O motivo e obrigatorio porque e ele que responde, em
        dezembro, por que aquela entrega passou sem a prova de que o motoboy
        chegou. O CODIGO NAO E DIGITADO AQUI: quem libera nem sabe qual e.

        O BOTAO E O MESMO DE DESISTIR, E A COR NAO. Liberar nao destroi nada —
        a entrega segue, e o que muda e que ela passa sem a conferencia, com o
        nome de quem liberou no registro. E excecao autorizada, nao perda, e o
        ambar diz isso; o vermelho fica guardado para o que nao tem volta.
      */}
      {kind === "waive" && (
        <footer className="rd-stage-foot">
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
            className="rd-btn rd-btn-confirm"
            onPointerDown={emberPointerDown}
            type="button"
            disabled={busy || !waiveReady}
            onClick={() => {
              if (!waiveReady) return;
              onWaiveCode(d.id, waiveReason.trim());
              onClose();
            }}
          >
            {t("delivery.routes.codeWaiveConfirm")}
          </button>
        </footer>
      )}
    </section>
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
 */
function paraSoNoBotao(event: {
  target: EventTarget | null;
  stopPropagation: () => void;
}) {
  const alvo = event.target;
  if (
    alvo instanceof Element &&
    alvo.closest('button, a, input, select, textarea, [role="button"]')
  ) {
    event.stopPropagation();
  }
}

const DeliveryRow = memo(function DeliveryRow({
  d,
  selected,
  busy,
  clock,
  canAssign,
  canCancel,
  canCallIfoodDriver,
  ifoodStatus,
  noticeHref,
  onSelect,
  onStage,
  onCallIfoodDriver,
}: {
  d: DeliveryDto;
  selected: boolean;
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
  /** Escolher entregador virou APRESENTACAO da doca; ver `DockStage`. */
  /** Atribuir e desistir viraram APRESENTACAO da doca; ver `DockStage`. */
  onStage: (kind: DockStageKind, id: string) => void;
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
  const nowMs = useDeliveryClock(clock, true);
  const waitedMinutes = Math.max(
    0,
    Math.floor((nowMs - Date.parse(d.placedAt)) / 60_000),
  );
  const waitingLong =
    Number.isFinite(waitedMinutes) &&
    waitedMinutes >= PENDING_LONG_WAIT_MINUTES;
  /*
   * ATRIBUIR E DESISTIR ABREM O PALCO DA DOCA (20/09/2026), e nao mais uma
   * segunda linha dentro deste cartao de 84px.
   *
   * ATRIBUIR despejava ali as quatro pessoas, cada uma como uma pilula que
   * envolvia dentro de uma doca de 340px — o amontoado que o dono fotografou.
   * DESISTIR ficou mais um dia, porque "e so um campo e um botao": mas um
   * campo de texto de 200 caracteres, o botao de perigo e o "Voltar" na
   * MESMA fileira de 44px de altura espremiam o campo em ~90px, e a pergunta
   * que justifica o campo ("por que esta entrega nao vai?") nao cabia nem
   * como dica. No palco ela e o proprio placeholder, e a consequencia — que
   * antes so existia no `title` do botao, invisivel em tablet — e o corpo.
   */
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
  const showMore = selected && moreOpen;
  return (
    <article
      className={`rd-row${selected ? " is-sel" : ""}`}
      // O ESTADO VAI PARA O CSS, nao a cor. `delivery-v2.css` escolhe
      // `--rd-tone` a partir daqui e o propaga para coluna, codigo, valor e
      // botao, do mesmo jeito que `data-reason` faz em Mesas. A cor continua
      // nascendo uma vez so, em `geo-sim.ts`, entao a legenda do mapa e a
      // lista nao tem como divergir.
      data-status={d.status}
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
        <strong className="rd-row-who">{d.customerName}</strong>
        <span className="rd-row-where">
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
        {/*
          A ESPERA LONGA GANHOU NOME, e nao so tom (20/09/2026).

          `data-waiting="long"` pinta o cartao de perigo e faz a coluna
          respirar — sinal de COR, que nao existe para quem le por leitor de
          tela nem para quem nao distingue o vermelho. O nome do estado
          ("esperando ha muito") morava so na legenda flutuante do mapa, que
          saiu; ele desceu para ca, onde e o proprio cartao que espera.
        */}
        <span
          className="rd-row-ago"
          title={
            waitingLong
              ? `${t("delivery.routes.legendLongWait")} · ${t("delivery.routes.pendingFor", { count: waitedMinutes })}`
              : t("delivery.routes.pendingFor", { count: waitedMinutes })
          }
          aria-label={
            waitingLong
              ? `${t("delivery.routes.legendLongWait")} · ${t("delivery.routes.pendingFor", { count: waitedMinutes })}`
              : undefined
          }
        >
          {waitedMinutes >= 1
            ? t("delivery.routes.waitedFor", { count: waitedMinutes })
            : t("delivery.routes.justNow")}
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
              onClick={() => {
                onSelect(d.id);
                onStage("assign", d.id);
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
            }}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        )}
        {showMore && (
          <div className="rd-row-more">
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
            {/* Desistir fica por ULTIMO na fileira: a acao comum e atribuir, e
                desistir e a saida — nao pode competir pelo mesmo canto da tela
                que o botao usado o tempo todo. Ele ABRE O PALCO, como
                "Atribuir": a pergunta e a consequencia nao cabem aqui. */}
            {canCancel && (
              <button
                className="rd-btn"
                onPointerDown={emberPointerDown}
                type="button"
                disabled={busy}
                onClick={() => {
                  onSelect(d.id);
                  onStage("cancel", d.id);
                }}
                title={t("delivery.routes.cancelTitle")}
              >
                <XCircle size={13} aria-hidden="true" />{" "}
                {t("delivery.routes.cancel")}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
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
  d,
  runStop,
  selected,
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
  onStage,
  onUnassign,
  onDispatch,
  onDeliver,
  onReturn,
}: {
  d: DeliveryDto;
  /**
   * O posto desta parada na pilha da corrida — `null` na entrega solta, e ai
   * o cartao e exatamente o de hoje. Ele chega pronto de `runBands.slots`
   * (identidade estavel: o `memo` desta linha depende disso).
   */
  runStop: RunStopSlot | null;
  selected: boolean;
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
  /** Trocar e liberar viraram APRESENTACAO da doca; ver `DockStage`. */
  onStage: (kind: DockStageKind, id: string) => void;
  onUnassign: (id: string) => void;
  onDispatch: (id: string) => void;
  onDeliver: (id: string) => void;
  onReturn: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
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
   * LIBERAR ABRE O PALCO DA DOCA (20/09/2026), como trocar entregador — e o
   * motivo continua sendo escrito no MESMO campo que a troca e a desistencia
   * usam (`.rd-swap-reason`). Um dialogo proprio so para este motivo seria
   * uma segunda maneira de pedir a mesma coisa, e o operador teria de
   * aprender as duas.
   *
   * O campo morava na segunda linha deste cartao, dividindo 340px com o botao
   * de perigo e o "Voltar". Sobrava largura para umas quinze letras de um
   * motivo que o servidor aceita ate 200 — e a frase que EXPLICA a
   * consequencia ("o motivo fica registrado com seu nome") so existia no
   * balao do botao, que um tablet nunca mostra.
   */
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
  if (d.status === "DISPATCHED" && d.dispatchedAt && countdownSec) {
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
    // A VOLTA SO E CONTADA DEPOIS QUE O DINHEIRO ENTROU. `deliveredAt` agora e
    // o relogio da porta: sem esta condicao o cronometro nasceria no toque do
    // motoboy e, passado o tempo medido, o cartao escreveria "retornou a loja"
    // sobre uma entrega que o operador nem recebeu.
    d.settledAt &&
    !d.returnedAt &&
    d.deliveredAt &&
    d.returnRouteDurationSec &&
    /*
     * O CRONOMETRO DA VOLTA CALA QUANDO O SERVIDOR FALA.
     *
     * Ele conta `returnRouteDurationSec` desde a baixa e, passado o tempo,
     * escreve "retornou a loja" — no MESMO cartao em que o servidor acabava
     * de dizer "Retorno atrasado, confirmar". Duas frases opostas sobre a
     * mesma moto, e a errada era a que o relogio da tela inventava.
     */
    !report
  ) {
    const elapsedSec = ((nowMs - Date.parse(d.deliveredAt)) / 1000) * simSpeed;
    const remMin = (d.returnRouteDurationSec - elapsedSec) / 60;
    // O carimbo da VOLTA e `returnedAt`, e este ramo so existe sem ele: aqui
    // quem conta continua sendo o relogio simulado, nao `arrivedAt` (que e a
    // chegada AO CLIENTE e sobrevive a baixa — le-lo aqui diria "retornou a
    // loja" no instante em que a moto saiu da porta do cliente).
    if (etaSpent || remMin <= 0.2)
      timer = { text: t("delivery.routes.timerReturned"), tone: "arrived" };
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
  const podeBaixar =
    canDeliver &&
    (d.status === "DISPATCHED" || d.status === "DELIVERED") &&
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
  const showMore = selected && moreOpen;
  return (
    <article
      className={`rd-row${selected ? " is-sel" : ""}${arrived ? " is-arrived" : ""}`}
      // Mesmo contrato da fila de pendentes: o estado desce como dado e o
      // tom e decidido na folha.
      data-status={d.status}
      // O relato do motoboy desce como dado ao lado do estado: a folha decide
      // o tom (o retorno vencido pinta a coluna esquerda de perigo).
      data-report={report?.kind}
      /* A espera pelo codigo tambem e ESTADO, entao ela desce como dado e a
         folha a leva para a BORDA ESQUERDA — nunca para o vermelho da marca,
         que diz "e este cartao" e nao "este cartao esta preso". `locked` e a
         entrega que so a loja destrava. */
      data-code={codeLocked ? "locked" : awaitsCode ? "waiting" : undefined}
      /* Onde a linha cai na PILHA: a folha come o vao acima, tira os cantos
         da emenda e deixa as colunas de 4px emendarem num fio so. Nao diz
         nada sobre a cadeia — quem diz e a pilula. */
      data-run={runStop?.place}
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
            `leadIndexOf` que poe a moto no mapa, para o cartao marcado e o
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
        <strong className="rd-row-who">{d.customerName}</strong>
        <span className="rd-row-where">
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
              <LockKeyhole size={12} aria-hidden="true" />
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
              onClick={() => onDispatch(d.id)}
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
            }}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        )}
        {showMore && (
          <div className="rd-row-more">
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
                  onClick={() => onStage("swap", d.id)}
                  title={t("delivery.routes.reassignTitle")}
                >
                  <UserPlus size={13} aria-hidden="true" />{" "}
                  {t("delivery.routes.reassign")}
                </button>
                {/*
                  Tirar o entregador devolve a entrega para a fila de
                  pendentes. A rota existia no servidor e nenhuma tela a
                  chamava: quem atribuia errado tinha de resolver por fora do
                  sistema.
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
              precisa saber que a liberacao existe, e o operador que pode esta
              com o motoboy na linha.

              Ele ABRE O PALCO, como "Trocar": a consequencia que este botao
              carrega no `title` merece ser lida antes do toque, e num tablet
              nenhum `title` e lido.
            */}
            {canWaive && (
              <button
                className="rd-btn rd-btn-waive"
                onPointerDown={emberPointerDown}
                type="button"
                disabled={busy}
                onClick={() => {
                  onSelect(d.id);
                  onStage("waive", d.id);
                }}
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
