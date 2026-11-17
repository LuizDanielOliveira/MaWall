import { DialogPresence, DialogSurface } from "../ui/dialog-presence";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BellOff,
  Expand,
  HelpCircle,
  History,
  ListFilter,
  Minimize2,
  RefreshCw,
  Sparkles,
  Utensils,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import {
  startTransition,
  useCallback,
  useContext,
  useId,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useBranchSettingsContext } from "../app/use-branch-settings-context";
import { EffectiveFeatureFlagsContext } from "../app/use-effective-feature-flags";
import { useAuth } from "../auth/use-auth";
import { getProductionErrorMessage } from "../components/production/production.utils";
import { api, type KitchenTicket } from "../lib/api";
import { releaseCapabilityQueryPolicy } from "../lib/effective-feature-flags";
import { useRealtimeConnection } from "../realtime/use-realtime";
import { formatTime } from "../ui/formatters";
import { ExitPresence } from "../ui/exit-presence";
import { kdsExitPresenceEntities, KDS_PRESENCE_ATTRIBUTES } from "./kds-exit-presence";
import {
  KDS_DEPARTURE_HINTS_KEY,
  kdsDepartureHints,
  kdsPassMutation,
  kdsQueueApi,
  kdsQueueKey,
  kdsReadyClock,
  type KdsPassAction,
} from "./kds-api";
import {
  KDS_READY_CLOCK_KEY,
  KdsReadyClockContext,
  kdsChannelReadyRefusal,
  kdsReadyModeOf,
  readyClockRefetchMs,
} from "./kds-ready-clock-context";
import {
  departureHintsExpired,
  indexDepartureHints,
} from "./kds-departure-hints";
import {
  EMPTY_DEPARTURE_HINTS,
  KdsDepartureHintsContext,
} from "./kds-departure-hints-context";
import {
  clearKdsDroppedCount,
  executeKdsMutation,
  flushKdsQueue,
  kdsOfflineScopeFor,
  registerKdsFlushToken,
  useKdsOfflineQueue,
  type KdsOfflineResult,
} from "./offline-queue";
import { setKdsServerTime, useKdsServerOffset, useKdsWallClock } from "./kds-clock";
import { useCoarseNow } from "./use-coarse-now";
import { buildDemoRanking, buildDemoTickets } from "./kds-demo";
import { nextShownId } from "./kds-fit";
import { ticketOnScreen } from "./kds-shown";
import { acceptsKdsShortcut } from "./kds-keyboard";
import {
  buildSnapshot,
  buildSuggestions,
  countExtraFilters,
  countsForTickets,
  EMPTY_EXTRA_FILTERS,
  filterTicketVMs,
  filterPassOrders,
  isTicketLateVM,
  isTicketNearLateVM,
  sortTicketVMs,
  ticketReadyClock,
  type KdsExtraFilters,
  type KdsKind,
  type KdsMode,
  type KdsSnapshot,
  type KdsStatusFilter,
  type KdsTicketVM,
  type KdsView,
} from "./kds-model";
import { EMPTY_KDS_SNAPSHOT, resolvePinnedStation } from "./kds-station-pin";
import { loadKdsPrefs, saveKdsPrefs } from "./kds-prefs";
import {
  getKdsSoundSettings,
  isKdsAudioBlocked,
  isKdsSilenced,
  muteKdsFor,
  playKdsCue,
  playKdsTest,
  primeKdsAudio,
  setKdsMuted,
  setKdsVolume,
  subscribeKdsSound,
} from "./kds-sounds";
import { KdsEmptyIntegrated, KdsEmptyKiosk } from "./KdsEmpty";
import { KdsFlowView } from "./KdsFlowView";
import { KdsFocusView } from "./KdsFocusView";
import { KdsHistoryDrawer } from "./KdsHistory";
import { KdsPassView } from "./KdsPassView";
import { resolveKdsMutationPolicy } from "./kds-remote-policy";
import { RemoteDataBoundary } from "../components/remote-data/RemoteDataBoundary";
import {
  isRemoteDataRenderable,
  type RemoteDataState,
} from "../lib/remote-data-state";
import { type KdsTicketPermissions } from "./KdsTicketCard";
import { KdsColumns } from "./KdsColumns";
import { KdsTicketDetails } from "./KdsTicketDetails";
import { useKdsTicketDetails } from "./use-kds-ticket-details";
import {
  UNDO_WINDOW_MS,
  loadPendingActions,
  planPendingRestore,
  resolveArrivals,
  savePendingActions,
  type ArrivalBaseline,
  type KdsPendingAction,
  type KdsPendingCommand,
} from "./kds-pending";
import { passReleaseConcludes, ticketPassRelease } from "./kds-pass-release";
import { applyKdsTicketReceipt } from "./kds-ticket-cache";
import { KdsViewTabs } from "./KdsViewTabs";
import { KdsPopover } from "./KdsPopover";
import { KdsStationSelect } from "./KdsStationSelect";
import "../ui/operation-workspace.css";
import "./kds.css";
import "../components/brain/sinapse-mark.css";
import "./kds-workspace.css";

/**
 * Quadro do KDS da cozinha — o mesmo motor serve os dois contextos:
 *
 *  - mode="integrated": dentro do sistema (sidebar/header globais), denso,
 *    com filtros, historico e acoes administrativas.
 *  - mode="kiosk": tela cheia continua em monitor/touch, tipografia maior,
 *    barra propria de 64px e somente controles operacionais.
 */

export type KdsBoardPermissions = KdsTicketPermissions & {
  canView: boolean;
  /**
   * `order.notify_ready` — dispara o readyToPickup do canal pelo passe.
   *
   * Fora de `KdsTicketPermissions` de proposito: não é uma transição da
   * comanda, é um aviso ao parceiro sobre o PEDIDO inteiro.
   */
  canSignalReady: boolean;
};

type KdsBoardProps = {
  token: string | null;
  /** Fila desta instância — Cozinha e Bar são gêmeas no mesmo motor. */
  kind: KdsKind;
  tickets: KitchenTicket[];
  dataUpdatedAt: number;
  remoteState: RemoteDataState;
  permissions: KdsBoardPermissions;
  mode: KdsMode;
  demo: boolean;
  onDemoChange?: (demo: boolean) => void;
  demoToggleVisible?: boolean;
  onRefresh: () => Promise<void> | void;
  onEnterKiosk?: () => void;
  onExitKiosk?: () => void;
  /** Praça fixa vinda da URL (?station=) — trava o monitor na estação. */
  pinnedStation?: string | null;
  /** Visão inicial imposta pela URL (ex.: ?station=pass). */
  forcedView?: KdsView | null;
  focusedTicketId?: string | null;
  onPendingCountChange?: (count: number) => void;
  /** Kiosk page controls kept inside the board's bar, never floating over it. */
  kioskAside?: ReactNode;
};

const STALE_AFTER_MS = 2 * 60_000;

function kdsScrollBehavior(): ScrollBehavior {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ? "auto"
    : "smooth";
}

function useSoundSettings() {
  return useSyncExternalStore(
    subscribeKdsSound,
    getKdsSoundSettings,
    getKdsSoundSettings,
  );
}

export function KdsBoard({
  token,
  kind,
  tickets,
  dataUpdatedAt,
  remoteState,
  permissions,
  mode,
  demo,
  onDemoChange,
  demoToggleVisible,
  onRefresh,
  onEnterKiosk,
  onExitKiosk,
  pinnedStation,
  forcedView,
  focusedTicketId,
  onPendingCountChange,
  kioskAside,
}: KdsBoardProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const panelId = useId();
  const realtime = useRealtimeConnection();
  const { settings, regionalization } = useBranchSettingsContext();
  // Sessao sem filial ativa (branchId null: super-admin de plataforma, troca de
  // filial) nao tem regionalizacao. Ler getActiveFormatting() aqui LANCAVA
  // FormattingNotConfiguredError no corpo do render e derrubava /kds inteiro no
  // SafeErrorBoundary generico. O locale agora e opcional e a falta dele vira
  // um estado honesto no early-return abaixo.
  const locale = regionalization?.locale ?? null;
  const { user } = useAuth();
  const boardRef = useRef<HTMLElement | null>(null);
  const prefs = useRef(loadKdsPrefs(kind));
  const queue = useMemo(() => kdsQueueApi(kind), [kind]);

  // ---- Fila offline do passe ------------------------------------------------
  // A cozinha e o pior lugar de rede do sistema e o gesto e POR PRATO. O escopo
  // amarra a fila a tenant+filial+usuario: um cozinheiro nunca reenvia o toque
  // de outro, nem depois da troca de turno no mesmo aparelho.
  const offlineScope = useMemo(() => kdsOfflineScopeFor(user), [user]);
  const offline = useKdsOfflineQueue(offlineScope);
  const filaPendente = offline.pending.length;
  const mutationPolicy = resolveKdsMutationPolicy({
    remoteState,
    offlineScopeAvailable: offlineScope !== null,
    demo,
  });
  const ticketCommandsAllowed = mutationPolicy !== "blocked";
  const directCommandsAllowed = mutationPolicy === "authoritative";
  const { canView, canStart, canReady, canDeliver, canSignalReady } = permissions;
  // Keep this board's live decisions and clocks running. Equal permission
  // values only preserve the props consumed by the existing ticket-card memo.
  const commandPermissions = useMemo<KdsBoardPermissions>(
    () => ({
      canView,
      canStart: canStart && ticketCommandsAllowed,
      canReady: canReady && ticketCommandsAllowed,
      canDeliver: canDeliver && ticketCommandsAllowed,
      canSignalReady: canSignalReady && directCommandsAllowed,
    }),
    [
      canView,
      canStart,
      canReady,
      canDeliver,
      canSignalReady,
      ticketCommandsAllowed,
      directCommandsAllowed,
    ],
  );

  const [view, setViewState] = useState<KdsView>(
    () =>
      forcedView ??
      (mode === "kiosk" ? prefs.current.kioskView : prefs.current.view),
  );
  const [status, setStatus] = useState<KdsStatusFilter>("ALL");
  const [stationId, setStationIdState] = useState<string>(
    () => pinnedStation ?? prefs.current.stationId ?? "ALL",
  );
  // Operador soltou a praca pinada pela URL depois do aviso de "nao encontrada".
  const [pinReleased, setPinReleased] = useState(false);
  const [extra, setExtra] = useState<KdsExtraFilters>(EMPTY_EXTRA_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pressureOpen, setPressureOpen] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // O historico e uma gaveta desde 07/09/2026: nunca abre sozinha ao carregar
  // (a preferencia `historyOpen` gravada antes disso deixa de ter efeito).
  const [historyOpen, setHistoryOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const inFlightTicketIds = useRef(new Set<string>());
  const [busyTicketIds, setBusyTicketIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const busyTicketId = busyTicketIds.values().next().value ?? null;
  // The HTTP transport has its own timeout. Releasing only the button after
  // 20s used to allow a second command while the first one was still running.
  const markTicketBusy = useCallback((id: string, busy: boolean) => {
    if (busy) inFlightTicketIds.current.add(id);
    else inFlightTicketIds.current.delete(id);
    setBusyTicketIds(new Set(inFlightTicketIds.current));
  }, []);
  // readyToPickup ja disparado nesta sessao: avisar duas vezes chama o cliente
  // duas vezes, e o 202 nao volta como estado no ticket.
  const [signalledOrderIds, setSignalledOrderIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [signallingOrderId, setSignallingOrderId] = useState<string | null>(
    null,
  );
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [recentIds, setRecentIds] = useState<Set<string>>(() => new Set());
  const [pending, setPending] = useState<Map<string, KdsPendingAction>>(
    () => new Map(),
  );
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Set<string>>(
    () => new Set(),
  );

  const pendingTimers = useRef(new Map<string, number>());
  // Baseline de chegada: `null` ate a primeira fila AUTORITATIVA (ver
  // `resolveArrivals`). Ancorar na primeira renderizacao, com a consulta ainda
  // em voo, fazia a fila inteira "chegar" de uma vez a cada carregamento —
  // som, realce e auto-impressao de todos os tickets, com todas as previas
  // abertas ao mesmo tempo.
  const knownIds = useRef<ArrivalBaseline>(null);
  // Escopo da persistencia do pendente: por filial (o monitor e da cozinha,
  // nao de um cozinheiro) e por fila (`kind` entra na chave).
  const pendingScopeId = user
    ? `${user.tenantId}:${user.branchId ?? "none"}`
    : null;
  // So grava depois de restaurar: o primeiro render tem `pending` vazio, e
  // gravar esse vazio antes da leitura apagaria o que sobreviveu ao F5.
  const pendingRestored = useRef(false);
  const nearLateAlerted = useRef(new Set<string>());
  const completeAlerted = useRef(new Set<string>());
  const recentTimer = useRef<number | null>(null);

  const soundSettings = useSoundSettings();
  const soundEnabled = Boolean(settings?.enableSoundAlerts ?? true);
  const silenced = !soundEnabled || isKdsSilenced();

  const [demoTickets, setDemoTickets] = useState<KitchenTicket[] | null>(null);
  useEffect(() => {
    setDemoTickets(demo ? buildDemoTickets(kind, Date.now()) : null);
  }, [demo, kind]);

  /*
   * NADA ABRE A GAVETA SOZINHO (08/09/2026). Enquanto o historico era uma
   * secao recolhivel no rodape do quadro, a flag "Mostrar entregues no KDS"
   * das Configuracoes expandia essa secao ao entrar: um bloco a mais na
   * pagina, inofensivo. Com o Foco o historico virou GAVETA MODAL, e a mesma
   * flag passou a jogar um dialogo por cima da fila toda vez que a Cozinha ou
   * o Bar abria — a primeira coisa que o cozinheiro via era o historico, e ele
   * tinha de fechar antes de trabalhar. A flag continua valendo onde sempre
   * valeu (ProductionBoard, que mostra os entregues na propria lista); aqui a
   * gaveta so abre por acao de quem esta na tela.
   */

  const sourceTickets = useMemo(
    () => (demo ? (demoTickets ?? []) : tickets),
    [demo, demoTickets, tickets],
  );

  const fallbackPrep = settings?.lateOrderThresholdMinutes ?? 20;

  // ---- Snapshot (agregados em granularidade grossa) ------------------------
  // A comanda no relogio (pronto pelo tempo, 15/11/2026) entra com os dois
  // instantes em que o anel muda de tom: o "deve estar pronto" e o prazo. O
  // relogio grosso acorda neles, e a ordem, os contadores e o som de atencao
  // mudam no instante certo, nao ate 10 s depois.
  const deadlines = useMemo(
    () =>
      sourceTickets
        .filter(
          (ticket) =>
            ticket.status === "OPEN" || ticket.status === "IN_PREPARATION",
        )
        .flatMap((ticket) => {
          const started = new Date(
            ticket.startedAt ?? ticket.createdAt,
          ).getTime();
          const clock = ticketReadyClock(ticket);
          const product = started + fallbackPrep * 60_000;
          return clock ? [product, clock.dueMs, clock.deadlineMs] : [product];
        }),
    [sourceTickets, fallbackPrep],
  );
  // A hora do servidor (H3a-1): a ordem, os contadores e o som de atencao
  // contam pela mesma diferenca do anel e da faixa (`setKdsServerTime`, abaixo).
  const serverOffsetMs = useKdsServerOffset();
  const coarseNow = useCoarseNow(deadlines, {
    // Deadline cues use this clock even in another tab. Temporary silence must
    // keep ticking so its expiry restores alerts without waiting for visibility.
    runWhenHidden: soundEnabled && !soundSettings.muted,
    offsetMs: serverOffsetMs,
  });

  const snapshot: KdsSnapshot = useMemo(
    () =>
      locale === null
        ? EMPTY_KDS_SNAPSHOT
        : buildSnapshot(sourceTickets, coarseNow, fallbackPrep, locale),
    [sourceTickets, coarseNow, fallbackPrep, locale],
  );
  const {
    ticket: detailTicket,
    open: selectDetailTicket,
    close: closeDetails,
  } = useKdsTicketDetails(
    snapshot.tickets,
    `${pendingScopeId}:${kind}:${demo ? "demo" : "live"}`,
    boardRef,
  );
  // Abrir o detalhe e uma TRANSICAO (04/10/2026): o toque pinta na hora e o
  // quadro + a gaveta vem logo depois, sem segurar o clique. No Mac Intel
  // emulado (CPU 4x) o primeiro detalhe da sessao travava 170-330 ms o toque.
  const openDetails = useCallback(
    (id: string) => {
      startTransition(() => {
        setSelectedTicketId(id);
        selectDetailTicket(id);
      });
    },
    [selectDetailTicket],
  );

  const setView = useCallback(
    (next: KdsView) => {
      setViewState(next);
      saveKdsPrefs(
        kind,
        mode === "kiosk" ? { kioskView: next } : { view: next },
      );
    },
    [kind, mode],
  );

  const setStationId = useCallback(
    (next: string) => {
      setStationIdState(next);
      saveKdsPrefs(kind, { stationId: next });
    },
    [kind],
  );

  // Praça pinada via URL vence a preferência local. Aceita id OU nome
  // ("grelha") e resolve contra o dataset exibido (real ou demo).
  const pinResolution = useMemo(
    () =>
      resolvePinnedStation(
        pinReleased ? null : pinnedStation,
        snapshot.stations,
      ),
    [pinReleased, pinnedStation, snapshot.stations],
  );
  const resolvedPinnedStation = pinResolution.stationId;
  /** A URL esta travando a praca — controles de praca ficam fora do alcance. */
  const pinnedStationLocked = resolvedPinnedStation !== null;

  /**
   * A praca da URL nao existe entre as comandas da fila.
   *
   * So acusa quando HA comanda ativa: com a fila vazia nenhuma praca aparece no
   * snapshot e o aviso seria falso. Antes disso o monitor mentia por omissao —
   * fila vazia, som calado (cueMatchesStation nunca casa) e "Limpar filtros"
   * que nao limpava a praca travada.
   */
  const pinnedStationUnknown =
    pinnedStationLocked && !pinResolution.known && snapshot.tickets.length > 0;

  useEffect(() => {
    if (resolvedPinnedStation) setStationIdState(resolvedPinnedStation);
  }, [resolvedPinnedStation]);

  /** Saida explicita do monitor preso numa praca que nao existe mais. */
  const releasePinnedStation = useCallback(() => {
    setPinReleased(true);
    setStationId("ALL");
  }, [setStationId]);

  // Fonte única da praça em vigor: resolvida SINCRONAMENTE no mesmo render
  // (o state pode atrasar um commit — o primeiro ticket da praça perderia o som).
  const effectiveStationId = resolvedPinnedStation ?? stationId;

  // ---- Filtros aplicados ---------------------------------------------------
  const filtered = useMemo(
    () =>
      sortTicketVMs(
        filterTicketVMs(
          snapshot.tickets,
          status,
          effectiveStationId,
          extra,
          coarseNow,
        ),
        coarseNow,
      ),
    [snapshot.tickets, status, effectiveStationId, extra, coarseNow],
  );

  // Contadores respeitam a praça em vigor: um monitor pinado na Grelha não
  // pode acusar "Atrasados 3" de tickets da Fritadeira.
  const scopedCounts = useMemo(() => {
    const scoped =
      effectiveStationId === "ALL"
        ? snapshot.tickets
        : snapshot.tickets.filter((vm) => vm.stationId === effectiveStationId);
    return countsForTickets(scoped, coarseNow);
  }, [snapshot.tickets, effectiveStationId, coarseNow]);

  const extraCount = countExtraFilters(extra);

  // ---- Sons + realces de chegada/atraso/completo ---------------------------
  useEffect(() => {
    const prime = () => primeKdsAudio();
    window.addEventListener("pointerdown", prime, { once: true });
    window.addEventListener("keydown", prime, { once: true });
    return () => {
      window.removeEventListener("pointerdown", prime);
      window.removeEventListener("keydown", prime);
    };
  }, []);

  const cueMatchesStation = useCallback(
    (vm: KdsTicketVM) =>
      effectiveStationId === "ALL" || vm.stationId === effectiveStationId,
    [effectiveStationId],
  );

  // Sair/entrar da demonstração re-ancora o baseline: os tickets reais não
  // podem "chegar de novo" (tempestade de sons e auto-impressão).
  useEffect(() => {
    knownIds.current = null;
    nearLateAlerted.current.clear();
    completeAlerted.current.clear();
    setRecentIds(new Set());
  }, [demo]);

  useEffect(() => {
    // A demonstracao e autoritativa por definicao (fila sintetica local); a
    // fila real so ancora o baseline quando o servidor a confirmou.
    const authoritative = demo || isRemoteDataRenderable(remoteState);
    const step = resolveArrivals(
      knownIds.current,
      snapshot.tickets.map((vm) => vm.id),
      authoritative,
    );
    knownIds.current = step.baseline;
    if (step.fresh.length === 0) return;

    const freshIds = new Set(step.fresh);
    setRecentIds(freshIds);
    if (recentTimer.current) window.clearTimeout(recentTimer.current);
    recentTimer.current = window.setTimeout(
      () => setRecentIds(new Set()),
      5_000,
    );

    if (!silenced) {
      const relevant = snapshot.tickets.filter(
        (vm) => freshIds.has(vm.id) && cueMatchesStation(vm),
      );
      if (relevant.some((vm) => vm.priority)) playKdsCue("priority");
      else if (relevant.length > 0) playKdsCue("newTicket");
    }
  }, [snapshot.tickets, remoteState, demo, silenced, cueMatchesStation]);

  useEffect(() => {
    if (silenced) return;
    for (const vm of snapshot.tickets) {
      if (!cueMatchesStation(vm)) continue;
      if (
        isTicketNearLateVM(vm, coarseNow) &&
        !nearLateAlerted.current.has(vm.id)
      ) {
        nearLateAlerted.current.add(vm.id);
        playKdsCue("nearLate");
      }
      // Um único sinal quando ESTOURA o prazo (o registro visual fica no card).
      if (
        isTicketLateVM(vm, coarseNow) &&
        !nearLateAlerted.current.has(`${vm.id}:late`)
      ) {
        nearLateAlerted.current.add(`${vm.id}:late`);
        playKdsCue("nearLate");
      }
    }
  }, [snapshot.tickets, coarseNow, silenced, cueMatchesStation]);

  useEffect(() => {
    if (silenced) return;
    for (const order of snapshot.passOrders) {
      if (order.complete && !completeAlerted.current.has(order.orderId)) {
        completeAlerted.current.add(order.orderId);
        playKdsCue("complete");
      }
    }
  }, [snapshot.passOrders, silenced]);

  // ---- Sinapse -------------------------------------------------------------
  // O ranking explicável do spine só existe para a cozinha; no bar as
  // sugestões vêm das heurísticas locais (sobrecarga/reordenação/praça livre).
  const rankingQuery = useQuery({
    queryKey: ["kitchen", "ranking", "kds"],
    queryFn: () => api.kitchenRanking(token as string),
    enabled: Boolean(token) && !demo && kind === "kitchen",
    refetchInterval: realtime.connected ? false : 15_000,
  });
  const ranking = demo
    ? buildDemoRanking(kind)
    : kind === "kitchen"
      ? rankingQuery.data
      : undefined;

  // ---- Dica de saida da Sinapse (26/09/2026) --------------------------------
  // Sob o prefixo da fila: o refresh e a invalidacao realtime que refazem os
  // tickets refazem a dica junto. Falha da rota = sem selo, sem erro barulhento
  // (`retry: false`, nenhum toast). O bar nao chama rede (`kdsDepartureHints`).
  //
  // A rota vive no controller de chegada, atras de `DELIVERY_ENABLED`: casa sem
  // entrega recebe 404 de proposito (UI-01). Ate 19/10/2026 o KDS consultava
  // assim mesmo, a cada 30 s e a cada evento da fila: um 404 por ciclo no
  // console e no teto de requisicoes da loja, para um selo que nunca aparece.
  const featureFlags = useContext(EffectiveFeatureFlagsContext);
  const departureHintsMounted =
    featureFlags === null ||
    releaseCapabilityQueryPolicy(featureFlags, "DELIVERY_ENABLED") === "mount";
  const departureHintsQuery = useQuery({
    queryKey: [kdsQueueKey(kind), KDS_DEPARTURE_HINTS_KEY],
    queryFn: ({ signal }) =>
      kdsDepartureHints(kind, token as string, { signal }),
    enabled:
      Boolean(token) && !demo && kind === "kitchen" && departureHintsMounted,
    refetchInterval: realtime.connected ? 30_000 : 15_000,
    retry: false,
  });
  // O relogio grosso do board decide quando o plano venceu: dica vencida some.
  // O MAPA SO E REFEITO quando a resposta muda ou quando o plano VENCE — nao a
  // cada tique do relogio: o mapa e o valor do contexto, e um mapa novo por
  // tique (<= 10 s) redesenhava TODOS os cartoes da fila sem nada ter mudado.
  const departureHintsData = departureHintsQuery.data ?? null;
  const departureHintsGone = departureHintsExpired(departureHintsData, coarseNow);
  const departureHints = useMemo(
    () =>
      departureHintsGone || !departureHintsData
        ? EMPTY_DEPARTURE_HINTS
        : indexDepartureHints(departureHintsData.hints),
    [departureHintsData, departureHintsGone],
  );

  // ---- Pronto pelo tempo (15/11/2026) ----------------------------------------
  // O modo da filial decide so a faixa "Ja deu o tempo · confirme se saiu"; o
  // anel le o prazo da comanda nos dois modos. A chave e a raiz da Tela de
  // Tudo: o `kitchen.ready_clock.updated` invalida as duas telas juntas, sem
  // F5. Sem token, na demonstracao, carregando ou com erro: o KDS de hoje.
  // O modo e uma string, entao o contexto nao fura o memo dos cartoes.
  const readyClockQuery = useQuery({
    queryKey: KDS_READY_CLOCK_KEY,
    queryFn: ({ signal }) => kdsReadyClock(token as string, { signal }),
    enabled: Boolean(token) && !demo,
    staleTime: 5 * 60_000,
    // Sem tempo real o evento nao chega: o monitor pendurado na cozinha
    // confere o modo de tempos em tempos, no mesmo passo do `staleTime`.
    // Falha passageira (API reiniciando) tenta de novo em 15 s, tambem com o
    // tempo real ligado (H5b-1): o erro so cobre o intervalo da falha.
    refetchInterval: (query) =>
      readyClockRefetchMs(query.state, realtime.connected, 5 * 60_000),
  });
  // A diferenca servidor - aparelho para o relogio do KDS (H3a-1). A releitura
  // que falha guarda a ultima resposta boa em `data`, com a chegada dela.
  useEffect(() => {
    setKdsServerTime(readyClockQuery.data?.serverNow, readyClockQuery.dataUpdatedAt);
  }, [readyClockQuery.data, readyClockQuery.dataUpdatedAt]);
  const readyMode = kdsReadyModeOf(readyClockQuery.data);

  const suggestions = useMemo(
    () =>
      buildSuggestions(snapshot, ranking, coarseNow, t).filter(
        (suggestion) => !dismissedSuggestions.has(suggestion.id),
      ),
    [snapshot, ranking, coarseNow, t, dismissedSuggestions],
  );

  // ---- Ações ---------------------------------------------------------------
  /**
   * Envia a transicao do passe PELA FILA OFFLINE.
   *
   * `queued: true` significa que nao houve resposta do servidor e o toque ficou
   * guardado com a chave de idempotencia da tentativa original — nao e erro, e
   * por isso nao toca o som de erro nem escreve mensagem de falha. Recusa do
   * dominio (4xx) continua subindo como excecao, que e o comportamento correto:
   * "apenas tickets OPEN podem iniciar preparo" nao melhora esperando.
   *
   * Sem identidade resolvida (janela de renovacao de token) cai na chamada
   * direta de sempre — a fila precisa saber DE QUEM e o toque para nao reenviar
   * o trabalho de um cozinheiro com o cracha de outro.
   */
  const enviarPasse = useCallback(
    async (
      autorizacao: string,
      action: KdsPassAction,
      ticketId: string,
      orderItemId?: string,
    ): Promise<KdsOfflineResult<KitchenTicket>> => {
      if (!offlineScope) {
        const value = action === "itemReady"
          ? await queue.itemReady(autorizacao, ticketId, orderItemId as string)
          : await queue[action](autorizacao, ticketId);
        return { queued: false, value };
      }
      const { labelKey, spec } = kdsPassMutation(
        kind,
        action,
        ticketId,
        orderItemId,
      );
      const resultado = await executeKdsMutation<KitchenTicket>(
        autorizacao,
        offlineScope,
        labelKey,
        spec,
      );
      return resultado;
    },
    [offlineScope, queue, kind],
  );

  const acceptReceipt = useCallback(async (ticket: KitchenTicket) => {
    await applyKdsTicketReceipt(queryClient, kind, ticket);
    // The confirmed status is already visible. Related reads happen in the
    // background; a slow GET must not keep the production button locked.
    void Promise.resolve().then(onRefresh).catch(() => undefined);
  }, [queryClient, kind, onRefresh]);

  const commitAction = useCallback(
    async (vm: KdsTicketVM, action: "start" | "ready" | "deliver", accepted = false) => {
      if (demo || inFlightTicketIds.current.has(vm.id)) return;
      if (!token) {
        setMessage(t("kds.board.sessionExpired"));
        return;
      }
      const allowed = action === "start" ? canStart : action === "ready" ? canReady : canDeliver;
      // A command accepted before its undo window must still be sent if a
      // background read becomes stale in those five seconds. The server
      // validates the transition; revoked permissions/auth still block it.
      if (!canView || !allowed || (!ticketCommandsAllowed && !(accepted && remoteState === "stale-refetch"))) {
        setMessage(t("kds.board.authorityQueue"));
        return;
      }
      // Pendente de ANTES da regra (F5 restaurado, janela que venceu): a entrega
      // de pedido de canal nao vai ao servidor, que a recusaria com 409. A tela
      // diz o motivo em vez de mandar um toque que volta como carta morta.
      if (
        action === "deliver" &&
        !passReleaseConcludes(ticketPassRelease(vm.ticket))
      ) {
        setMessage(t("kds.errors.channelOrder"));
        return;
      }
      markTicketBusy(vm.id, true);
      try {
        const result = await enviarPasse(token, action, vm.id);
        if (result.queued) {
          setMessage(t("kds.offline.held"));
          return;
        }
        await acceptReceipt(result.value);
      } catch (error) {
        setMessage(getProductionErrorMessage(t, error));
        playKdsCue("error");
      } finally {
        markTicketBusy(vm.id, false);
      }
    },
    [demo, token, ticketCommandsAllowed, remoteState, canView, canStart, canReady, canDeliver, enviarPasse, acceptReceipt, markTicketBusy, t],
  );

  // Espelho das ações pendentes: se o board desmontar no meio da janela de
  // desfazer (trocar de seção, entrar/sair do kiosk), o cleanup COMMITA em vez
  // de descartar — uma ação confirmada na tela nunca se perde em silêncio.
  const pendingCommits = useRef(
    new Map<string, { vm: KdsTicketVM; action: "ready" | "deliver" }>(),
  );
  const commitRef = useRef(commitAction);
  commitRef.current = commitAction;

  /**
   * Abre (ou reabre, depois de um F5) a janela de desfazer de um ticket. O
   * `commitAt` e absoluto: um pendente restaurado volta a contar o tempo que
   * FALTAVA, nao cinco segundos novos.
   */
  const schedulePending = useCallback(
    (vm: KdsTicketVM, action: KdsPendingCommand, commitAt: number) => {
      const previous = pendingTimers.current.get(vm.id);
      if (previous) window.clearTimeout(previous);
      setPending((current) => {
        const next = new Map(current);
        next.set(vm.id, { action, commitAt });
        return next;
      });
      pendingCommits.current.set(vm.id, { vm, action });
      const timer = window.setTimeout(
        () => {
          pendingTimers.current.delete(vm.id);
          // Keep the persisted intent until the server or offline queue has
          // accepted it. A refresh during the request used to lose this work.
          void commitRef.current(vm, action, true).finally(() => {
            pendingCommits.current.delete(vm.id);
            setPending((current) => {
              const next = new Map(current);
              next.delete(vm.id);
              return next;
            });
          });
        },
        Math.max(0, commitAt - Date.now()),
      );
      pendingTimers.current.set(vm.id, timer);
    },
    [],
  );

  const runAction = useCallback(
    (vm: KdsTicketVM, action: "start" | "ready" | "deliver") => {
      if (demo || inFlightTicketIds.current.has(vm.id) || pendingTimers.current.has(vm.id)) return;
      if (!ticketCommandsAllowed) {
        setMessage(t("kds.board.authorityQueue"));
        return;
      }
      // O PASSE NAO CONCLUI PEDIDO DE CANAL (homologacao do iFood, 11/09/2026).
      // O atalho Espaco num cartao PRONTO do iFood chega aqui: explica em vez
      // de abrir uma janela de desfazer para um envio que o servidor recusa.
      if (
        action === "deliver" &&
        !passReleaseConcludes(ticketPassRelease(vm.ticket))
      ) {
        setMessage(t("kds.errors.channelOrder"));
        return;
      }
      if (action === "start") {
        void commitAction(vm, action);
        return;
      }
      // Conclusões têm janela de desfazer: o servidor só é chamado depois.
      schedulePending(vm, action, Date.now() + UNDO_WINDOW_MS);
    },
    [commitAction, demo, ticketCommandsAllowed, schedulePending, t],
  );

  // PENDENTE SOBREVIVE AO F5. Restaura UMA vez, na primeira fila autoritativa
  // (antes disso nao ha como saber em que status cada ticket esta), e decide
  // por `planPendingRestore`: janela ainda aberta volta a contar; janela que
  // venceu durante o recarregamento (dentro da carencia) e enviada agora — a
  // conclusao foi confirmada na tela e nao pode se perder em silencio; passou
  // da carencia, descarta e AVISA, porque a bancada ja nao e a mesma.
  useEffect(() => {
    if (pendingRestored.current || demo || !pendingScopeId) return;
    if (!isRemoteDataRenderable(remoteState)) return;
    pendingRestored.current = true;
    const entries = loadPendingActions(kind, pendingScopeId);
    if (entries.length === 0) return;
    const plan = planPendingRestore(entries, snapshot.tickets, Date.now());
    const byId = new Map(snapshot.tickets.map((vm) => [vm.id, vm]));
    for (const entry of plan.rearm) {
      const vm = byId.get(entry.ticketId);
      if (vm) schedulePending(vm, entry.action, entry.commitAt);
    }
    for (const entry of plan.commitNow) {
      const vm = byId.get(entry.ticketId);
      if (vm) schedulePending(vm, entry.action, entry.commitAt);
    }
    if (plan.expired.length > 0) {
      setMessage(t("kds.board.pendingExpired", { count: plan.expired.length }));
    } else if (plan.commitNow.length > 0) {
      setMessage(
        t("kds.board.pendingRestored", { count: plan.commitNow.length }),
      );
    }
    if (plan.rearm.length === 0 && plan.commitNow.length === 0) {
      savePendingActions(kind, pendingScopeId, new Map());
    }
  }, [
    remoteState,
    snapshot.tickets,
    demo,
    pendingScopeId,
    kind,
    schedulePending,
    t,
  ]);

  // Espelho persistente do pendente: cada mudanca (abrir, desfazer, vencer)
  // vai ao storage, entao o que esta na tela e o que um F5 vai reencontrar.
  useEffect(() => {
    if (!pendingRestored.current || demo || !pendingScopeId) return;
    savePendingActions(kind, pendingScopeId, pending);
  }, [pending, kind, demo, pendingScopeId]);

  const undoAction = useCallback((vm: KdsTicketVM) => {
    if (inFlightTicketIds.current.has(vm.id)) return;
    const timer = pendingTimers.current.get(vm.id);
    if (timer) window.clearTimeout(timer);
    pendingTimers.current.delete(vm.id);
    pendingCommits.current.delete(vm.id);
    setPending((current) => {
      const next = new Map(current);
      next.delete(vm.id);
      return next;
    });
  }, []);

  const releaseOrder = useCallback(
    (order: { stations: { vm: KdsTicketVM }[] }) => {
      for (const stationEntry of order.stations) {
        // Pedido de canal nao sai pelo passe: a tela nem oferece o botao e o
        // servidor recusa com 409. Esta e a trava do meio.
        if (
          stationEntry.vm.status === "READY" &&
          passReleaseConcludes(ticketPassRelease(stationEntry.vm.ticket))
        ) {
          runAction(stationEntry.vm, "deliver");
        }
      }
    },
    [runAction],
  );

  /**
   * readyToPickup do canal, disparado pelo PASSE.
   *
   * Trava por pedido depois do sucesso: avisar duas vezes chama o cliente (ou
   * o entregador) duas vezes. O 202 prova enfileiramento, não publicação — o
   * resultado real chega como evento do parceiro, e por isso a tela não
   * inventa nenhum estado além de "avisado daqui".
   */
  const signalChannelReady = useCallback(
    async (order: { orderId: string }) => {
      if (demo || !token) return;
      if (!directCommandsAllowed) {
        setMessage(t("kds.board.authorityChannel"));
        return;
      }
      if (signalledOrderIds.has(order.orderId)) return;
      setSignallingOrderId(order.orderId);
      try {
        await api.notifyChannelOrderReady(token, order.orderId);
        setSignalledOrderIds((current) => {
          const next = new Set(current);
          next.add(order.orderId);
          return next;
        });
      } catch (error) {
        // O "pedido completo" do passe so conta as pracas DESTA tela. Com o
        // Bar vivo em outra tela o servidor recusa (409, 15/11/2026) e diz a
        // praca que falta; o generico "o ticket ja mudou" mentia.
        setMessage(
          kdsChannelReadyRefusal(error) ?? getProductionErrorMessage(t, error),
        );
      } finally {
        setSignallingOrderId(null);
      }
    },
    [demo, token, directCommandsAllowed, signalledOrderIds, t],
  );

  const runItemReady = useCallback(
    async (vm: KdsTicketVM, orderItemId: string) => {
      if (demo || !token || inFlightTicketIds.current.has(vm.id) || pendingTimers.current.has(vm.id)) return;
      if (!canView || !canReady || !ticketCommandsAllowed) {
        setMessage(t("kds.board.authorityQueue"));
        return;
      }
      markTicketBusy(vm.id, true);
      try {
        const result = await enviarPasse(
          token,
          "itemReady",
          vm.id,
          orderItemId,
        );
        if (result.queued) {
          setMessage(t("kds.offline.held"));
          return;
        }
        await acceptReceipt(result.value);
      } catch (error) {
        setMessage(getProductionErrorMessage(t, error));
      } finally {
        markTicketBusy(vm.id, false);
      }
    },
    [demo, token, canView, canReady, ticketCommandsAllowed, enviarPasse, acceptReceipt, markTicketBusy, t],
  );

  const handleItemReady = useCallback(
    (vm: KdsTicketVM, orderItemId: string) => {
      void runItemReady(vm, orderItemId);
    },
    [runItemReady],
  );

  useEffect(() => {
    onPendingCountChange?.(new Set([...pending.keys(), ...busyTicketIds]).size);
  }, [pending, busyTicketIds, onPendingCountChange]);

  useEffect(() => {
    const timers = pendingTimers.current;
    const commits = pendingCommits.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
      // Flush: ações confirmadas na tela são enviadas ao servidor mesmo que o
      // board desmonte antes do fim da janela de desfazer.
      commits.forEach(({ vm, action }) => {
        void commitRef.current(vm, action, true);
      });
      commits.clear();
      if (recentTimer.current) window.clearTimeout(recentTimer.current);
    };
  }, []);

  const refreshQueue = useCallback(async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } catch (error) {
      setMessage(getProductionErrorMessage(t, error));
      playKdsCue("error");
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh, t]);

  // ---- Foco vindo de alertas ----------------------------------------------
  // The selected ticket is protected from every cut (Foco and Fluxo keep it
  // inside the visible slice), so it is on screen after the next render. The
  // scroll only helps the views that still scroll (Estacoes, Grade, Passe):
  // "nearest" never moves a board that already shows it, and it jumps
  // instead of gliding when the operator asked for less motion.
  useEffect(() => {
    if (!focusedTicketId) return;
    setStatus("ALL");
    setSelectedTicketId(focusedTicketId);
    const timer = window.setTimeout(() => {
      boardRef.current
        ?.querySelector<HTMLElement>(
          `[data-kds-ticket-id="${focusedTicketId}"]`,
        )
        ?.scrollIntoView({ behavior: kdsScrollBehavior(), block: "nearest" });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focusedTicketId]);

  const focusTicket = useCallback((ticketId: string) => {
    setSelectedTicketId(ticketId);
    boardRef.current
      ?.querySelector<HTMLElement>(`[data-kds-ticket-id="${ticketId}"]`)
      ?.scrollIntoView({ behavior: kdsScrollBehavior(), block: "nearest" });
  }, []);

  // ---- A selecao aponta o que a tela mostra ----------------------------------
  // Verificacao 3 (13/09/2026): no Fluxo a 1280x640 o cartao na janela de
  // desfazer ocupa a coluna, o 'n' escolhia o ticket seguinte atras da porta
  // (sem marca de selecao) e o Espaco o marcava pronto sem ninguem ver. Depois
  // que o encaixe assenta, a selecao que nao ficou inteira na tela anda para o
  // proximo ticket que esta na tela quando veio do 'n' (pular o que nao cabe),
  // e sai nos outros casos: o Espaco nunca age sobre o que a tela nao aponta.
  const selectionSkip = useRef<{ id: string; steps: number } | null>(null);
  const reconcileSelection = useCallback(() => {
    const board = boardRef.current;
    if (!board || !selectedTicketId) return;
    if (ticketOnScreen(board, selectedTicketId)) {
      selectionSkip.current = null;
      return;
    }
    const skip = selectionSkip.current;
    selectionSkip.current = null;
    if (skip?.id === selectedTicketId && skip.steps < filtered.length) {
      const next = nextShownId(
        filtered.map((vm) => vm.id),
        selectedTicketId,
        (id) => ticketOnScreen(board, id),
      );
      if (next) {
        selectionSkip.current = { id: next, steps: skip.steps + 1 };
        setSelectedTicketId(next);
        return;
      }
    }
    setSelectedTicketId(null);
  }, [filtered, selectedTicketId]);

  // ---- Atalhos de teclado --------------------------------------------------
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!acceptsKdsShortcut(event, boardRef.current)) return;

      const stationsCycle = ["ALL", ...snapshot.stations.map((s) => s.id)];
      if (event.key >= "1" && event.key <= "5") {
        const index = Number(event.key) - 1;
        if (index < stationsCycle.length && !pinnedStationLocked) {
          setStationId(stationsCycle[index]);
        }
        return;
      }

      switch (event.key.toLowerCase()) {
        case "n": {
          if (filtered.length === 0) return;
          const currentIndex = filtered.findIndex(
            (vm) => vm.id === selectedTicketId,
          );
          const next = filtered[(currentIndex + 1) % filtered.length];
          selectionSkip.current = { id: next.id, steps: 0 };
          focusTicket(next.id);
          break;
        }
        case " ": {
          // Nunca dispara ação crítica sem ticket selecionado.
          if (!selectedTicketId) return;
          const vm = filtered.find((entry) => entry.id === selectedTicketId);
          if (!vm) return;
          event.preventDefault();
          if (inFlightTicketIds.current.has(vm.id)) return;
          // Nem sobre o que nao esta inteiro na tela: primeiro ele vem para a
          // vista (as vistas que rolam), e o proximo Espaco age.
          const board = boardRef.current;
          if (board && !ticketOnScreen(board, vm.id)) {
            focusTicket(vm.id);
            return;
          }
          // O atalho respeita as mesmas permissões dos botões.
          if (pending.has(vm.id)) {
            undoAction(vm);
          } else if (vm.status === "OPEN" && commandPermissions.canStart) {
            runAction(vm, "start");
          } else if (
            vm.status === "IN_PREPARATION" &&
            commandPermissions.canReady
          ) {
            runAction(vm, "ready");
          } else if (vm.status === "READY" && commandPermissions.canDeliver) {
            runAction(vm, "deliver");
          }
          break;
        }
        case "f":
          if (mode === "integrated") onEnterKiosk?.();
          else onExitKiosk?.();
          break;
        case "s":
          setKdsMuted(!getKdsSoundSettings().muted);
          break;
        case "r":
          void refreshQueue();
          break;
        case "?":
          setHelpOpen((current) => !current);
          break;
        case "escape":
          setHelpOpen(false);
          setFiltersOpen(false);
          setPressureOpen(false);
          setSoundOpen(false);
          break;
        default:
          break;
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    filtered,
    selectedTicketId,
    snapshot.stations,
    pinnedStationLocked,
    mode,
    pending,
    busyTicketId,
    runAction,
    undoAction,
    onEnterKiosk,
    onExitKiosk,
    setStationId,
    focusTicket,
    refreshQueue,
    commandPermissions,
  ]);

  // ---- Reenvio da fila -----------------------------------------------------
  // O kernel dispara o flush sozinho no evento `online` do navegador; aqui
  // cobrimos os dois casos que esse evento NAO cobre: a tela que abre ja com
  // fila guardada do turno anterior, e o realtime que volta sem que o navegador
  // tenha considerado a maquina offline (wifi que responde mas nao entrega).
  useEffect(() => {
    registerKdsFlushToken(token ?? null, offlineScope);
    return () => registerKdsFlushToken(null, null);
  }, [token, offlineScope]);

  useEffect(() => {
    if (demo || !token || !offlineScope || filaPendente === 0) return;

    // Tenta na hora quando o realtime volta, e SEGUE tentando enquanto houver
    // fila. O periodico nao e redundancia: o evento `online` do navegador so
    // dispara quando ele mesmo se considerou offline, e o caso mais comum na
    // cozinha nao e esse — e o wifi que responde ao roteador e nao alcanca o
    // servidor. Sem este intervalo, um monitor que nunca "caiu" para o
    // navegador ficaria com o trabalho preso ate alguem tocar na tela.
    if (realtime.connected) void flushKdsQueue(token, offlineScope);
    const timer = window.setInterval(() => {
      void flushKdsQueue(token, offlineScope);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [demo, token, offlineScope, filaPendente, realtime.connected]);

  // Quando a fila esvazia, o quadro precisa RELER: os cartoes que mudaram de
  // estado pelo reenvio ainda estao na tela com o estado antigo.
  const filaAnterior = useRef(filaPendente);
  useEffect(() => {
    if (filaAnterior.current > 0 && filaPendente === 0) {
      void onRefresh();
    }
    filaAnterior.current = filaPendente;
  }, [filaPendente, onRefresh]);

  // ---- Estado de conexão ---------------------------------------------------
  // A fila guardada VENCE o rotulo de conexao, inclusive quando o realtime ja
  // voltou: enquanto houver toque preso, o que o cozinheiro precisa saber nao e
  // se ha sinal, e se o trabalho dele ja saiu daqui.
  const connection = useMemo(() => {
    // `dataUpdatedAt` e hora do APARELHO; o relogio grosso, a do servidor.
    const deviceNow = coarseNow - serverOffsetMs;
    if (demo) return { tone: "ok" as const, label: t("kds.conn.demo") };
    if (filaPendente > 0) {
      return {
        tone: "warn" as const,
        label: t("kds.offline.pending", { count: filaPendente }),
      };
    }
    if (remoteState === "offline-stale" || remoteState === "unavailable") {
      return { tone: "bad" as const, label: t("kds.conn.offline") };
    }
    if (
      remoteState === "stale-refetch" ||
      remoteState === "failed" ||
      remoteState === "forbidden"
    ) {
      const staleMinutes = Math.floor((deviceNow - dataUpdatedAt) / 60_000);
      return {
        tone: "bad" as const,
        label: t("kds.conn.stale", { minutes: Math.max(1, staleMinutes) }),
      };
    }
    if (realtime.connected) {
      return { tone: "ok" as const, label: t("kds.conn.live") };
    }
    if (realtime.connecting) {
      return { tone: "warn" as const, label: t("kds.conn.reconnecting") };
    }
    const staleMinutes = Math.floor((deviceNow - dataUpdatedAt) / 60_000);
    if (dataUpdatedAt > 0 && deviceNow - dataUpdatedAt > STALE_AFTER_MS) {
      return {
        tone: "bad" as const,
        label: t("kds.conn.stale", { minutes: Math.max(1, staleMinutes) }),
      };
    }
    return { tone: "bad" as const, label: t("kds.conn.offline") };
  }, [
    demo,
    filaPendente,
    realtime.connected,
    realtime.connecting,
    coarseNow,
    serverOffsetMs,
    dataUpdatedAt,
    remoteState,
    t,
  ]);

  const audioBlocked =
    soundEnabled && !soundSettings.muted && isKdsAudioBlocked();

  // Sem filial ativa nao existe relogio, locale nem fila desta filial: a tela
  // diz isso. Vem ANTES de qualquer render que toque formatters (KdsColumns,
  // KdsTicketCard e KdsHistory leem a regionalizacao da filial sem fallback).
  if (!regionalization) {
    return (
      <section className={`kds-board mode-${mode}`} data-kds-empty="no-branch">
        <div className="kds-forbidden">
          <strong>{t("kds.empty.noBranchTitle")}</strong>
          <p>{t("kds.empty.noBranchBody")}</p>
        </div>
      </section>
    );
  }

  if (!permissions.canView) {
    return (
      <section className={`kds-board mode-${mode}`} data-kds-empty="forbidden">
        <div className="kds-forbidden">
          <strong>{t("kds.empty.forbiddenTitle")}</strong>
          <p>{t("kds.empty.forbiddenBody")}</p>
        </div>
      </section>
    );
  }

  const activeCount = snapshot.tickets.length;
  const isEmpty = activeCount === 0;
  const isFilteredEmpty = !isEmpty && filtered.length === 0;

  const scopedTotal =
    scopedCounts.open + scopedCounts.preparing + scopedCounts.ready;
  const statusChips: { id: KdsStatusFilter; label: string; count: number }[] = [
    { id: "ALL", label: t("kds.filterbar.all"), count: scopedTotal },
    { id: "OPEN", label: t("kds.filterbar.new"), count: scopedCounts.open },
    {
      id: "IN_PREPARATION",
      label: t("kds.filterbar.preparing"),
      count: scopedCounts.preparing,
    },
    { id: "READY", label: t("kds.filterbar.ready"), count: scopedCounts.ready },
    { id: "LATE", label: t("kds.filterbar.late"), count: scopedCounts.late },
  ];

  const viewButtons: { id: KdsView; label: string }[] = [
    { id: "focus", label: t("kds.views.focus") },
    { id: "flow", label: t("kds.views.flow") },
    { id: "stations", label: t("kds.views.stations") },
    { id: "grid", label: t("kds.views.grid") },
    { id: "pass", label: t("kds.views.pass") },
  ];

  // What the operator chose to look at. A change re-measures the fit of Foco
  // and Fluxo and never animates (the FLIP only plays on real events).
  const viewLayoutKey = [
    view,
    mode,
    kind,
    status,
    effectiveStationId,
    extra.origins.join(","),
    extra.flags.join(","),
    demo ? "demo" : "live",
  ].join("|");

  const pinnedStationName = resolvedPinnedStation
    ? (snapshot.stations.find((station) => station.id === resolvedPinnedStation)
        ?.name ?? pinnedStation)
    : null;

  const boundaryState = demo ? "ready" : remoteState;

  return (
    <>
      {/*
      The kiosk page keeps its help and fullscreen hint in the board bar. When
      the boundary shows a loading, forbidden or failed panel instead of the
      board, that bar does not exist: the same controls sit above the panel,
      in the page flow (never floating), so a broken screen still has help.
    */}
      {kioskAside && !isRemoteDataRenderable(boundaryState) && (
        <div className="kds-kiosk-aside is-standalone">{kioskAside}</div>
      )}
      <RemoteDataBoundary
        state={boundaryState}
        updatedAt={dataUpdatedAt}
        surface={`kds-${kind}`}
        onRetry={onRefresh}
        blockInteractionWhenStale={!demo && remoteState === "stale-refetch"}
      >
        <ExitPresence
          rootRef={boardRef}
          attributes={KDS_PRESENCE_ATTRIBUTES}
          entities={kdsExitPresenceEntities(snapshot.tickets, pending)}
          layoutKey={`${pendingScopeId}|${viewLayoutKey}`}
          settled={isRemoteDataRenderable(boundaryState)}
        >
        <KdsDepartureHintsContext.Provider value={departureHints}>
        <KdsReadyClockContext.Provider value={readyMode}>
        <section
          ref={boardRef}
          tabIndex={-1}
          className={`kds-board mode-${mode} kind-${kind} pressure-${snapshot.pressure.level} operation-workspace`}
          data-kds-view={view}
          aria-label={t(
            kind === "bar" ? "kds.board.ariaBar" : "kds.board.aria",
          )}
        >
          <div
            className="kds-controlbar"
            aria-label={t("kds.board.controlsAria")}
          >
            <div className="kds-workspace-heading">
              <strong className="kds-workspace-title">
                <Utensils size={17} aria-hidden="true" />
                {t(
                  kind === "bar"
                    ? "kds.kiosk.queueBar"
                    : "kds.kiosk.queueKitchen",
                )}
              </strong>
              <KdsViewTabs
                entries={viewButtons}
                value={view}
                panelId={panelId}
                label={t("kds.views.aria")}
                onChange={setView}
              />
              <div
                className="kds-workspace-instruments"
                role="group"
                aria-label={t("kds.board.controlsAria")}
              >
                <div className="kds-popover-anchor">
                  <button
                    type="button"
                    className={`kds-pressure-chip level-${snapshot.pressure.level}`}
                    aria-expanded={pressureOpen}
                    title={t("kds.press.expand")}
                    onClick={() => setPressureOpen((current) => !current)}
                  >
                    <i aria-hidden="true" />
                    {t(`kds.press.${snapshot.pressure.level}`)}
                  </button>
                  <DialogPresence>{pressureOpen && (
                    <PressurePopover
                      snapshot={snapshot}
                      onClose={() => setPressureOpen(false)}
                    />
                  )}</DialogPresence>
                </div>
                <span
                  className={`kds-conn tone-${connection.tone}`}
                  role="status"
                  title={connection.label}
                >
                  {connection.tone === "ok" ? (
                    <Wifi size={14} aria-hidden="true" />
                  ) : (
                    <WifiOff size={14} aria-hidden="true" />
                  )}
                  <span>{connection.label}</span>
                </span>
                <div className="kds-popover-anchor">
                  <button
                    type="button"
                    className="kds-tool is-icon"
                    aria-label={t("kds.snd.title")}
                    title={t("kds.snd.title")}
                    aria-expanded={soundOpen}
                    onClick={() => setSoundOpen((current) => !current)}
                  >
                    {silenced ? <BellOff size={16} /> : <Bell size={16} />}
                  </button>
                  <DialogPresence>{soundOpen && (
                    <SoundPopover
                      onClose={() => setSoundOpen(false)}
                      silencedBySettings={!soundEnabled}
                    />
                  )}</DialogPresence>
                </div>
                <button
                  type="button"
                  className="kds-tool is-icon"
                  aria-label={t("kds.hist.open")}
                  title={t("kds.hist.open")}
                  aria-expanded={historyOpen}
                  onClick={() => setHistoryOpen(true)}
                >
                  <History size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="kds-tool is-icon"
                  aria-label={t("kds.toolbar.refresh")}
                  title={t("kds.toolbar.refresh")}
                  disabled={refreshing}
                  onClick={() => void refreshQueue()}
                >
                  <RefreshCw
                    size={16}
                    className={refreshing ? "kds-spin" : undefined}
                  />
                </button>
                <button
                  type="button"
                  className="kds-kiosk-cta"
                  title={t(
                    mode === "kiosk" ? "kds.kiosk.exit" : "kds.mode.open",
                  )}
                  aria-label={t(
                    mode === "kiosk" ? "kds.kiosk.exit" : "kds.mode.open",
                  )}
                  onClick={() =>
                    mode === "kiosk" ? onExitKiosk?.() : onEnterKiosk?.()
                  }
                >
                  {mode === "kiosk" ? (
                    <Minimize2 size={17} aria-hidden="true" />
                  ) : (
                    <Expand size={17} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
            <div className="kds-workspace-context">
              <div
                className="kds-status-chips"
                role="group"
                aria-label={t("kds.board.controlsAria")}
              >
                {statusChips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={status === chip.id}
                    className={`kds-chip${status === chip.id ? " is-active" : ""}${chip.id === "LATE" && chip.count > 0 ? " is-late" : ""}`}
                    onClick={() => setStatus(chip.id)}
                  >
                    {chip.label}
                    <b>{chip.count}</b>
                  </button>
                ))}
              </div>
              <div className="kds-workspace-scope">
                <KdsStationSelect
                  value={effectiveStationId}
                  stations={snapshot.stations}
                  locked={pinnedStationLocked}
                  missingLabel={pinnedStationName}
                  onChange={setStationId}
                />
                <div className="kds-popover-anchor">
                  <button
                    type="button"
                    className={`kds-tool${extraCount > 0 ? " has-badge" : ""}`}
                    aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen((current) => !current)}
                  >
                    <ListFilter size={15} aria-hidden="true" />
                    {extraCount > 0
                      ? t("kds.filterbar.filtersCount", { count: extraCount })
                      : t("kds.filterbar.filters")}
                  </button>
                  <DialogPresence>{filtersOpen && (
                    <ExtraFiltersPopover
                      extra={extra}
                      onChange={setExtra}
                      onClose={() => setFiltersOpen(false)}
                    />
                  )}</DialogPresence>
                </div>
                {demoToggleVisible && (
                  <button
                    type="button"
                    className={`kds-tool kds-demo-toggle${demo ? " is-active" : ""}`}
                    aria-pressed={demo}
                    onClick={() => onDemoChange?.(!demo)}
                  >
                    {t("kds.board.demo")}
                  </button>
                )}
                {mode === "kiosk" && <KdsWorkspaceClock />}
                {kioskAside && (
                  <div className="kds-kiosk-aside">{kioskAside}</div>
                )}
              </div>
            </div>
          </div>

          {/*
          NO FLOATING CARD ON AN OPERATION SCREEN (12/09/2026). Both messages
          were fixed cards at the same spot over the pass rail, one covering
          the other. They are one band in the board's flow now, right under
          the controls; the fit of Foco and Fluxo measures again when it
          takes height.
        */}
          {(message || offline.droppedCount > 0) && (
            <div className="kds-messages" role="alert">
              {message && (
                <p className="kds-message">
                  <span>{message}</span>
                  <button
                    type="button"
                    aria-label={t("kds.board.closeMessage")}
                    onClick={() => setMessage(null)}
                  >
                    <X size={14} />
                  </button>
                </p>
              )}
              {/*
              Toque DESCARTADO - o servidor recusou o reenvio, ou a fila
              estourou. Este aviso exige um clique de proposito: e trabalho que
              nunca vai sair daqui, e o cozinheiro precisa refazer o gesto na
              tela em vez de descobrir na expedicao que o prato nunca foi
              marcado.
            */}
              {offline.droppedCount > 0 && (
                <p className="kds-message">
                  <span>
                    {t("kds.offline.dropped", { count: offline.droppedCount })}
                  </span>
                  <button
                    type="button"
                    aria-label={t("kds.board.closeMessage")}
                    onClick={() =>
                      offlineScope && clearKdsDroppedCount(offlineScope)
                    }
                  >
                    <X size={14} />
                  </button>
                </p>
              )}
            </div>
          )}

          {demo && (
            <p className="kds-demo-banner" role="status">
              <Sparkles size={14} aria-hidden="true" />
              {t("kds.board.demoBanner")}
              <button type="button" onClick={() => onDemoChange?.(false)}>
                {t("kds.board.demoExit")}
              </button>
            </p>
          )}

          {/*
          Monitor pinado numa praca que nao existe na fila: sem este aviso a
          tela ficava vazia e muda enquanto os pedidos corriam nas outras
          pracas. O botao devolve a fila inteira ao operador.
        */}
          {pinnedStationUnknown && (
            <div className="kds-station-warning" role="alert">
              <span>
                {t("kds.board.pinnedStationMissing", {
                  station: pinnedStation ?? "",
                })}
              </span>
              <button type="button" onClick={releasePinnedStation}>
                {t("kds.board.pinnedStationRelease")}
              </button>
            </div>
          )}

          {audioBlocked && (
            <button
              type="button"
              className="kds-audio-warning"
              onClick={() => {
                primeKdsAudio();
                playKdsTest();
              }}
            >
              <Volume2 size={14} aria-hidden="true" />
              {t("kds.snd.blocked")}
            </button>
          )}

          {suggestions.length > 0 && (
            <div
              className="kds-sinapse"
              role="status"
              aria-label={t("kds.sinapse.aria")}
            >
              <span className="ros-sinapse-mark" aria-hidden="true" />
              <div className="kds-sinapse-items">
                {suggestions.map((suggestion) => (
                  <span key={suggestion.id} className="kds-sinapse-item">
                    {suggestion.ticketId ? (
                      <button
                        type="button"
                        onClick={() => focusTicket(suggestion.ticketId!)}
                      >
                        {suggestion.text}
                      </button>
                    ) : (
                      suggestion.text
                    )}
                    <button
                      type="button"
                      className="kds-sinapse-dismiss"
                      aria-label={t("kds.sinapse.dismiss")}
                      onClick={() =>
                        setDismissedSuggestions((current) =>
                          new Set(current).add(suggestion.id),
                        )
                      }
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div
            className="kds-workspace-panel"
            id={panelId}
            role="tabpanel"
            aria-labelledby={`${panelId}-${view}`}
            tabIndex={0}
          >
            {isEmpty ? (
              mode === "kiosk" ? (
                <KdsEmptyKiosk
                  connectionLabel={connection.label}
                  silenced={silenced}
                />
              ) : (
                <KdsEmptyIntegrated
                  token={token}
                  kind={kind}
                  silenced={silenced}
                  onOpenHistory={() => setHistoryOpen(true)}
                />
              )
            ) : isFilteredEmpty ? (
              <div className="kds-filtered-empty">
                <strong>{t("kds.empty.filteredTitle")}</strong>
                <p>{t("kds.empty.filteredBody")}</p>
                <button
                  type="button"
                  onClick={() => {
                    setStatus("ALL");
                    if (!pinnedStationLocked) setStationId("ALL");
                    setExtra(EMPTY_EXTRA_FILTERS);
                  }}
                >
                  {t("kds.filterbar.clear")}
                </button>
                {/*
              Com a praca travada pela URL o botao acima NAO mexe na praca:
              dizer isso evita o clique que nao muda nada. A saida real fica no
              aviso de praca nao encontrada, acima da fila.
            */}
                {pinnedStationLocked && (
                  <p>{t("kds.board.pinnedStationLocked")}</p>
                )}
              </div>
            ) : view === "focus" ? (
              <KdsFocusView
                filtered={filtered}
                passOrders={snapshot.passOrders}
                kind={kind}
                mode={mode}
                demo={demo}
                busyTicketId={busyTicketId}
                busyTicketIds={busyTicketIds}
                recentIds={recentIds}
                selectedTicketId={selectedTicketId}
                pending={pending}
                permissions={commandPermissions}
                canSignalReady={commandPermissions.canSignalReady}
                signalledOrderIds={signalledOrderIds}
                signallingOrderId={signallingOrderId}
                onAction={runAction}
                onUndo={undoAction}
                onItemReady={handleItemReady}
                onSelect={setSelectedTicketId}
                onOpenDetails={openDetails}
                onRelease={releaseOrder}
                onSignalReady={signalChannelReady}
                onFocusTicket={focusTicket}
                layoutKey={viewLayoutKey}
                onOpenView={setView}
                onSettled={reconcileSelection}
              />
            ) : view === "flow" ? (
              <KdsFlowView
                kind={kind}
                mode={mode}
                filtered={filtered}
                coarseNow={coarseNow}
                busyTicketId={busyTicketId}
                busyTicketIds={busyTicketIds}
                recentIds={recentIds}
                selectedTicketId={selectedTicketId}
                demo={demo}
                pending={pending}
                permissions={commandPermissions}
                onAction={runAction}
                onUndo={undoAction}
                onItemReady={handleItemReady}
                onSelect={setSelectedTicketId}
                onOpenDetails={openDetails}
                layoutKey={viewLayoutKey}
                onSettled={reconcileSelection}
              />
            ) : view === "pass" ? (
              <KdsPassView
                orders={filterPassOrders(snapshot.passOrders, filtered)}
                mode={mode}
                demo={demo}
                pending={pending}
                canDeliver={commandPermissions.canDeliver}
                canSignalReady={commandPermissions.canSignalReady}
                signalledOrderIds={signalledOrderIds}
                signallingOrderId={signallingOrderId}
                onSignalReady={signalChannelReady}
                onRelease={releaseOrder}
                onUndo={undoAction}
                onFocusTicket={openDetails}
                busyTicketId={busyTicketId}
                busyTicketIds={busyTicketIds}
                layoutKey={viewLayoutKey}
              />
            ) : (
              <KdsColumns
                view={view}
                kind={kind}
                mode={mode}
                filtered={filtered}
                coarseNow={coarseNow}
                busyTicketId={busyTicketId}
                busyTicketIds={busyTicketIds}
                recentIds={recentIds}
                selectedTicketId={selectedTicketId}
                demo={demo}
                pending={pending}
                permissions={commandPermissions}
                onAction={runAction}
                onUndo={undoAction}
                onItemReady={handleItemReady}
                onSelect={setSelectedTicketId}
                onOpenDetails={openDetails}
                layoutKey={viewLayoutKey}
              />
            )}
          </div>

          <DialogPresence>{detailTicket && (
            <KdsTicketDetails
              vm={detailTicket}
              mode={mode}
              busy={busyTicketIds.has(detailTicket.id)}
              canReady={commandPermissions.canReady}
              demo={demo}
              onClose={closeDetails}
              onItemReady={handleItemReady}
            />
          )}</DialogPresence>

          <KdsHistoryDrawer
            token={token}
            kind={kind}
            open={historyOpen}
            onClose={() => setHistoryOpen(false)}
          />

          <DialogPresence>{helpOpen && <ShortcutsOverlay onClose={() => setHelpOpen(false)} />}</DialogPresence>
        </section>
        </KdsReadyClockContext.Provider>
        </KdsDepartureHintsContext.Provider>
        </ExitPresence>
      </RemoteDataBoundary>
    </>
  );
}

function KdsWorkspaceClock() {
  const clock = useKdsWallClock();
  return <span className="kds-kiosk-clock">{clock}</span>;
}

// ---- Popovers ---------------------------------------------------------------

function ExtraFiltersPopover({
  extra,
  onChange,
  onClose,
}: {
  extra: KdsExtraFilters;
  onChange: (extra: KdsExtraFilters) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const origins = [
    { id: "hall", label: t("kds.card.origin.hall") },
    { id: "counter", label: t("kds.card.origin.counter") },
    { id: "delivery", label: t("kds.card.origin.delivery") },
    { id: "takeaway", label: t("kds.card.origin.takeaway") },
  ] as const;
  const flags = [
    { id: "priority", label: t("kds.filterbar.flagPriority") },
    { id: "allergy", label: t("kds.filterbar.flagAllergy") },
    { id: "late", label: t("kds.filterbar.flagLate") },
    { id: "changed", label: t("kds.filterbar.flagChanged") },
  ] as const;

  return (
    <KdsPopover
      label={t("kds.filterbar.filters")}
      className=""
      onClose={onClose}
    >
      <strong>{t("kds.filterbar.originTitle")}</strong>
      <div className="kds-popover-grid">
        {origins.map((origin) => (
          <label key={origin.id}>
            <input
              type="checkbox"
              checked={extra.origins.includes(origin.id)}
              onChange={(event) =>
                onChange({
                  ...extra,
                  origins: event.target.checked
                    ? [...extra.origins, origin.id]
                    : extra.origins.filter((entry) => entry !== origin.id),
                })
              }
            />
            {origin.label}
          </label>
        ))}
      </div>
      <strong>{t("kds.filterbar.flagsTitle")}</strong>
      <div className="kds-popover-grid">
        {flags.map((flag) => (
          <label key={flag.id}>
            <input
              type="checkbox"
              checked={extra.flags.includes(flag.id)}
              onChange={(event) =>
                onChange({
                  ...extra,
                  flags: event.target.checked
                    ? [...extra.flags, flag.id]
                    : extra.flags.filter((entry) => entry !== flag.id),
                })
              }
            />
            {flag.label}
          </label>
        ))}
      </div>
      <div className="kds-popover-actions">
        <button type="button" onClick={() => onChange(EMPTY_EXTRA_FILTERS)}>
          {t("kds.filterbar.clear")}
        </button>
        <button type="button" className="is-primary" onClick={onClose}>
          {t("kds.filterbar.done")}
        </button>
      </div>
    </KdsPopover>
  );
}

function PressurePopover({
  snapshot,
  onClose,
}: {
  snapshot: KdsSnapshot;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <KdsPopover
      label={t("kds.press.title")}
      className="is-pressure"
      onClose={onClose}
    >
      <header>
        <strong>{t("kds.press.title")}</strong>
        <button
          type="button"
          aria-label={t("kds.board.closeMessage")}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <p className="kds-press-summary">
        {t("kds.press.summary", {
          items: snapshot.counts.activeItems,
          late: snapshot.counts.late,
          near: snapshot.counts.nearLate,
        })}
      </p>
      <ul className="kds-press-stations">
        {snapshot.pressure.stations.length === 0 && (
          <li className="is-empty">{t("kds.press.noStations")}</li>
        )}
        {snapshot.pressure.stations.map((station) => (
          <li key={station.stationId}>
            <span>{station.stationName}</span>
            <div
              className="kds-press-bar"
              role="img"
              aria-label={`${station.stationName} ${Math.round(station.load * 100)}%`}
            >
              <i
                style={{
                  width: `${Math.min(100, Math.round(station.load * 100))}%`,
                }}
                className={
                  station.load >= 1
                    ? "is-over"
                    : station.load >= 0.75
                      ? "is-high"
                      : ""
                }
              />
            </div>
            <b>{Math.round(station.load * 100)}%</b>
            <small>
              {t("kds.press.stationDetail", {
                items: station.activeItems,
                late: station.late,
              })}
            </small>
          </li>
        ))}
      </ul>
    </KdsPopover>
  );
}

function SoundPopover({
  onClose,
  silencedBySettings,
}: {
  onClose: () => void;
  silencedBySettings: boolean;
}) {
  const { t } = useTranslation();
  const settings = useSoundSettings();

  return (
    <KdsPopover
      label={t("kds.snd.title")}
      className="is-sound"
      onClose={onClose}
    >
      <header>
        <strong>{t("kds.snd.title")}</strong>
        <button
          type="button"
          aria-label={t("kds.board.closeMessage")}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      {silencedBySettings && (
        <p className="kds-snd-note">{t("kds.snd.disabledBySettings")}</p>
      )}
      <label className="kds-snd-row">
        <input
          type="checkbox"
          checked={!settings.muted}
          onChange={(event) => setKdsMuted(!event.target.checked)}
        />
        {t("kds.snd.enabled")}
      </label>
      <label className="kds-snd-row is-volume">
        {t("kds.snd.volume")}
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(settings.volume * 100)}
          onChange={(event) => setKdsVolume(Number(event.target.value) / 100)}
        />
      </label>
      <div className="kds-popover-actions">
        <button type="button" onClick={() => muteKdsFor(10)}>
          {t("kds.snd.mute10")}
        </button>
        <button
          type="button"
          className="is-primary"
          onClick={() => {
            primeKdsAudio();
            playKdsTest();
          }}
        >
          {t("kds.snd.test")}
        </button>
      </div>
      {settings.mutedUntil && Date.now() < settings.mutedUntil && (
        <p className="kds-snd-note">
          {t("kds.snd.mutedUntil", {
            time: formatTime(settings.mutedUntil),
          })}
        </p>
      )}
    </KdsPopover>
  );
}

function ShortcutsOverlay({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const rows: [string, string][] = [
    ["1–5", t("kds.keys.station")],
    ["N", t("kds.keys.next")],
    [t("kds.keys.spaceKey"), t("kds.keys.action")],
    ["F", t("kds.keys.fullscreen")],
    ["S", t("kds.keys.sound")],
    ["R", t("kds.keys.refresh")],
    ["?", t("kds.keys.help")],
  ];

  return (
    <DialogSurface as="div"
      className="kds-help-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("kds.keys.title")}
      onClick={onClose}
    >
      <div
        className="kds-help-card"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <HelpCircle size={16} aria-hidden="true" />
          <strong>{t("kds.keys.title")}</strong>
          <button
            type="button"
            aria-label={t("kds.board.closeMessage")}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </header>
        <ul>
          {rows.map(([key, label]) => (
            <li key={key}>
              <kbd>{key}</kbd>
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </div>
    </DialogSurface>
  );
}
