import { CheckCircle2 } from "lucide-react";
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useBranchSettingsContext } from "../../app/settings-context";
import { playAlertSound, primeAlertSound } from "../../lib/alert-sound";
import { api, type KitchenTicket } from "../../lib/api";
import { ProductionColumn } from "./ProductionColumn";
import { ProductionEmptyState } from "./ProductionEmptyState";
import { ProductionMetrics } from "./ProductionMetrics";
import { ProductionTicketPanel } from "./ProductionTicketPanel";
import { ProductionToolbar } from "./ProductionToolbar";
import type {
  ProductionKind,
  ProductionPermissions,
  ProductionSortMode,
  ProductionStatusFilter,
  ProductionTicketAction,
  ProductionViewMode,
} from "./production.types";
import {
  filterProductionTickets,
  getActiveTickets,
  getProductionErrorMessage,
  getProductionGroups,
  getProductionMetrics,
  getProductionStations,
  getTableLabel,
  getTicketElapsedSeconds,
  getTicketPrepMinutes,
  sortProductionTickets,
} from "./production.utils";

type ProductionBoardProps = {
  token: string | null;
  kind: ProductionKind;
  title: string;
  tickets: KitchenTicket[];
  permissions: ProductionPermissions;
  realtimeActive: boolean;
  onRefresh: () => Promise<void> | void;
  focusedTicketId?: string | null;
};

type LiveProductionTicketPanelProps = Omit<
  ComponentProps<typeof ProductionTicketPanel>,
  "now"
>;

function LiveProductionTicketPanel(props: LiveProductionTicketPanelProps) {
  const [panelNow, setPanelNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setPanelNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  return <ProductionTicketPanel {...props} now={panelNow} />;
}

export function ProductionBoard({
  token,
  kind,
  title,
  tickets,
  permissions,
  realtimeActive,
  onRefresh,
  focusedTicketId,
}: ProductionBoardProps) {
  const { t } = useTranslation();
  const boardRef = useRef<HTMLElement | null>(null);
  const knownTicketIds = useRef<Set<string> | null>(null);
  const knownTicketStatuses = useRef<Map<string, string> | null>(null);
  const recentTimer = useRef<number | null>(null);
  const transitionTimer = useRef<number | null>(null);
  const deliveryTimer = useRef<number | null>(null);
  const [selectedStatus, setSelectedStatus] =
    useState<ProductionStatusFilter>("ALL");
  const [selectedStationId, setSelectedStationId] = useState("ALL");
  const [viewMode, setViewMode] = useState<ProductionViewMode>("status");
  const [sortMode, setSortMode] = useState<ProductionSortMode>("priority");
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [recentTicketIds, setRecentTicketIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [transitioningTicketIds, setTransitioningTicketIds] = useState<
    Set<string>
  >(() => new Set());
  const [deliveryNotice, setDeliveryNotice] = useState<string | null>(null);
  const [density, setDensity] = useState<"comfortable" | "compact">(() => {
    if (typeof localStorage !== "undefined") {
      const v = localStorage.getItem("kds-density");
      if (v === "compact" || v === "comfortable") return v;
    }
    return "comfortable";
  });
  const alertedLateRef = useRef<Set<string>>(new Set());
  const autoReadyRef = useRef<Set<string>>(new Set());
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);

  const { settings } = useBranchSettingsContext();
  const showDelivered = Boolean(settings?.showDeliveredTicketsInKds);

  useEffect(() => {
    try {
      localStorage.setItem("kds-density", density);
    } catch {
      /* localStorage indisponivel */
    }
  }, [density]);

  // Libera o audio no primeiro gesto (autoplay policy).
  useEffect(() => {
    const prime = () => primeAlertSound();
    window.addEventListener("pointerdown", prime, { once: true });
    window.addEventListener("keydown", prime, { once: true });
    return () => {
      window.removeEventListener("pointerdown", prime);
      window.removeEventListener("keydown", prime);
    };
  }, []);
  const activeTickets = useMemo(
    () => getActiveTickets(tickets, showDelivered),
    [tickets, showDelivered],
  );
  const stations = useMemo(
    () => getProductionStations(t, activeTickets),
    [activeTickets, t],
  );
  const stationTickets = useMemo(
    () =>
      selectedStationId === "ALL"
        ? activeTickets
        : activeTickets.filter(
            (ticket) => ticket.kitchenStationId === selectedStationId,
          ),
    [activeTickets, selectedStationId],
  );
  const metrics = useMemo(
    () =>
      getProductionMetrics(
        stationTickets,
        now,
        settings?.lateOrderThresholdMinutes,
        showDelivered,
      ),
    [stationTickets, now, settings?.lateOrderThresholdMinutes, showDelivered],
  );
  const operationalBrief = useMemo(() => {
    if (metrics.late > 0) {
      return {
        tone: "attention",
        headline: t("kds.pulse.lateHeadline", { count: metrics.late }),
        detail: t("kds.pulse.lateDetail"),
      } as const;
    }
    if (metrics.ready > 0) {
      return {
        tone: "ready",
        headline: t("kds.pulse.readyHeadline", { count: metrics.ready }),
        detail: t("kds.pulse.readyDetail"),
      } as const;
    }
    if (metrics.active > 0) {
      return {
        tone: "steady",
        headline: t("kds.pulse.steadyHeadline"),
        detail: t("kds.pulse.steadyDetail", {
          preparing: metrics.preparing,
          average: metrics.averageMinutes,
        }),
      } as const;
    }
    return {
      tone: "calm",
      headline: t("kds.pulse.calmHeadline"),
      detail: t("kds.pulse.calmDetail"),
    } as const;
  }, [metrics, t]);

  // Som quando um ticket ESTOURA o tempo de preparo do cardapio (uma vez por
  // ticket), respeitando "Ativar som nos alertas" das Configuracoes.
  const soundOnLate =
    Boolean(settings?.enableSoundAlerts) &&
    (settings?.enableOperationalAlerts ?? true);
  const fallbackLate = settings?.lateOrderThresholdMinutes ?? 20;
  useEffect(() => {
    if (activeTickets.length === 0 || (!soundOnLate && !token)) return;

    // O relogio operacional continua preciso em segundos, mas nao atualiza
    // estado React. Alertas e auto-pronto permanecem pontuais sem reconciliar
    // a arvore inteira de Cozinha/Bar a cada tick.
    const runTimedOperations = () => {
      const currentNow = Date.now();
      let fired = false;

      for (const ticket of activeTickets) {
        const prepSeconds = getTicketPrepMinutes(ticket, fallbackLate) * 60;
        const elapsed = getTicketElapsedSeconds(ticket, currentNow);
        if (elapsed < prepSeconds) continue;

        if (soundOnLate && !alertedLateRef.current.has(ticket.id)) {
          alertedLateRef.current.add(ticket.id);
          fired = true;
        }

        if (
          token &&
          ticket.status === "IN_PREPARATION" &&
          !autoReadyRef.current.has(ticket.id)
        ) {
          autoReadyRef.current.add(ticket.id);
          const call =
            kind === "kitchen"
              ? api.markKitchenTicketReady
              : api.markBarTicketReady;
          void call(token, ticket.id)
            .then(() => onRefresh())
            .catch(() => autoReadyRef.current.delete(ticket.id));
        }
      }

      if (fired) playAlertSound(true);
    };

    runTimedOperations();
    const timer = window.setInterval(runTimedOperations, 1_000);
    return () => window.clearInterval(timer);
  }, [activeTickets, fallbackLate, kind, onRefresh, soundOnLate, token]);

  const filteredTickets = useMemo(
    () =>
      sortProductionTickets(
        filterProductionTickets(
          activeTickets,
          selectedStatus,
          selectedStationId,
          now,
          fallbackLate,
          showDelivered,
        ),
        sortMode,
      ),
    [
      activeTickets,
      selectedStatus,
      selectedStationId,
      sortMode,
      now,
      fallbackLate,
      showDelivered,
    ],
  );
  const groups = useMemo(
    () => getProductionGroups(t, filteredTickets, viewMode, selectedStatus),
    [filteredTickets, viewMode, selectedStatus, t],
  );
  const selectedTicket = useMemo(
    () =>
      selectedTicketId
        ? (activeTickets.find((t) => t.id === selectedTicketId) ?? null)
        : null,
    [selectedTicketId, activeTickets],
  );

  useEffect(() => {
    if (activeTickets.length === 0) return;

    // Metricas agregadas mudam em granularidade de minuto. Este timeout
    // tambem acorda no proximo prazo de preparo para manter briefing e filtro
    // de atrasados pontuais, sem repaint continuo do quadro.
    const currentNow = Date.now();
    const nextMinute = 60_000 - (currentNow % 60_000) + 32;
    const nextDeadline = activeTickets.reduce((closest, ticket) => {
      if (ticket.status !== "OPEN" && ticket.status !== "IN_PREPARATION") {
        return closest;
      }
      const startedAt = new Date(ticket.startedAt ?? ticket.createdAt).getTime();
      const deadline =
        startedAt + getTicketPrepMinutes(ticket, fallbackLate) * 60_000;
      const remaining = deadline - currentNow;
      return remaining > 0 ? Math.min(closest, remaining + 32) : closest;
    }, Number.POSITIVE_INFINITY);
    const delay = Math.max(250, Math.min(nextMinute, nextDeadline));
    const timer = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [activeTickets, fallbackLate, now]);

  useEffect(() => {
    if (!focusedTicketId) return;
    setSelectedStatus("ALL");
    setSelectedStationId("ALL");
    const timer = window.setTimeout(() => {
      boardRef.current
        ?.querySelector<HTMLElement>(
          `[data-production-ticket-id="${focusedTicketId}"]`,
        )
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [focusedTicketId, activeTickets]);

  useEffect(() => {
    const activeIds = new Set(activeTickets.map((ticket) => ticket.id));

    if (knownTicketIds.current === null) {
      knownTicketIds.current = activeIds;
      return;
    }

    const newIds = [...activeIds].filter(
      (ticketId) => !knownTicketIds.current?.has(ticketId),
    );
    knownTicketIds.current = activeIds;

    if (newIds.length === 0) return;

    setRecentTicketIds(new Set(newIds));

    if (recentTimer.current) {
      window.clearTimeout(recentTimer.current);
    }

    recentTimer.current = window.setTimeout(() => {
      setRecentTicketIds(new Set());
    }, 5_000);
  }, [activeTickets]);

  useEffect(() => {
    const statuses = new Map(
      activeTickets.map((ticket) => [ticket.id, ticket.status]),
    );

    if (knownTicketStatuses.current === null) {
      knownTicketStatuses.current = statuses;
      return;
    }

    const changedIds = activeTickets
      .filter((ticket) => {
        const previousStatus = knownTicketStatuses.current?.get(ticket.id);
        return previousStatus && previousStatus !== ticket.status;
      })
      .map((ticket) => ticket.id);

    knownTicketStatuses.current = statuses;
    if (changedIds.length === 0) return;

    setTransitioningTicketIds(new Set(changedIds));
    if (transitionTimer.current) {
      window.clearTimeout(transitionTimer.current);
    }

    transitionTimer.current = window.setTimeout(() => {
      setTransitioningTicketIds(new Set());
    }, 1_600);
  }, [activeTickets]);

  useEffect(() => {
    function handleFullscreenChange() {
      setFullscreen(document.fullscreenElement === boardRef.current);
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      if (recentTimer.current) window.clearTimeout(recentTimer.current);
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
      if (deliveryTimer.current) window.clearTimeout(deliveryTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!message) return;

    const timer = window.setTimeout(() => setMessage(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function refreshQueue() {
    setRefreshing(true);
    setMessage(null);

    try {
      await onRefresh();
    } catch (error) {
      setMessage(getProductionErrorMessage(t, error));
    } finally {
      setRefreshing(false);
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === boardRef.current) {
        await document.exitFullscreen();
        return;
      }

      if (boardRef.current?.requestFullscreen) {
        await boardRef.current.requestFullscreen();
        return;
      }

      setFullscreen((current) => !current);
    } catch {
      setFullscreen((current) => !current);
    }
  }

  const runTicketAction = useCallback(
    async (ticket: KitchenTicket, action: ProductionTicketAction) => {
      if (!token) {
        setMessage(t("kds.board.sessionExpired"));
        return;
      }

      setBusyTicketId(ticket.id);
      setMessage(null);

      try {
        if (kind === "kitchen") {
          if (action === "start") {
            await api.startKitchenTicket(token, ticket.id);
          }
          if (action === "ready") {
            await api.markKitchenTicketReady(token, ticket.id);
          }
          if (action === "deliver") {
            await api.deliverKitchenTicket(token, ticket.id);
          }
        } else {
          if (action === "start") await api.startBarTicket(token, ticket.id);
          if (action === "ready") await api.markBarTicketReady(token, ticket.id);
          if (action === "deliver") await api.deliverBarTicket(token, ticket.id);
        }

        if (action === "deliver") {
          setDeliveryNotice(t("kds.board.delivered", { table: getTableLabel(ticket) }));
          if (deliveryTimer.current) window.clearTimeout(deliveryTimer.current);
          deliveryTimer.current = window.setTimeout(() => {
            setDeliveryNotice(null);
          }, 2_200);
        }

        await onRefresh();
      } catch (error) {
        setMessage(getProductionErrorMessage(t, error));
      } finally {
        setBusyTicketId(null);
      }
    },
    [kind, onRefresh, t, token],
  );

  const runItemReady = useCallback(
    async (ticket: KitchenTicket, orderItemId: string) => {
      if (!token) {
        setMessage(t("kds.board.sessionExpired"));
        return;
      }
      setBusyTicketId(ticket.id);
      setMessage(null);
      try {
        if (kind === "kitchen") {
          await api.markKitchenItemReady(token, ticket.id, orderItemId);
        } else {
          await api.markBarItemReady(token, ticket.id, orderItemId);
        }
        await onRefresh();
      } catch (error) {
        setMessage(getProductionErrorMessage(t, error));
      } finally {
        setBusyTicketId(null);
      }
    },
    [kind, onRefresh, t, token],
  );

  if (!permissions.canView) {
    return (
      <section className="production-board production-board-kds">
        <ProductionEmptyState kind={kind} forbidden />
      </section>
    );
  }

  return (
    <section
      ref={boardRef}
      className={`production-board production-board-kds density-${density} ${fullscreen ? "is-fullscreen" : ""}`}
      data-production-kind={kind}
      aria-label={title}
    >
      <ProductionToolbar
        kind={kind}
        title={title}
        activeCount={activeTickets.length}
        realtimeActive={realtimeActive}
        selectedStatus={selectedStatus}
        selectedStationId={selectedStationId}
        viewMode={viewMode}
        sortMode={sortMode}
        density={density}
        onDensityChange={setDensity}
        stations={stations}
        statusCounts={{
          OPEN: activeTickets.filter((ticket) => ticket.status === "OPEN")
            .length,
          IN_PREPARATION: activeTickets.filter(
            (ticket) => ticket.status === "IN_PREPARATION",
          ).length,
          READY: activeTickets.filter((ticket) => ticket.status === "READY")
            .length,
        }}
        fullscreen={fullscreen}
        refreshing={refreshing}
        onStatusChange={setSelectedStatus}
        onStationChange={setSelectedStationId}
        onViewModeChange={setViewMode}
        onSortModeChange={setSortMode}
        onRefresh={() => void refreshQueue()}
        onToggleFullscreen={() => void toggleFullscreen()}
      />

      <div
        className={`production-command-brief tone-${operationalBrief.tone}`}
        role="status"
      >
        <div className="production-command-copy">
          <span>{kind === "kitchen" ? t("kds.pulse.kitchen") : t("kds.pulse.bar")}</span>
          <strong>{operationalBrief.headline}</strong>
          <small>{operationalBrief.detail}</small>
        </div>
        <ol className="production-flow-line" aria-label={t("kds.flow.aria")}>
          <li className="is-open">
            <span>{t("kds.flow.open")}</span>
            <strong>{metrics.open}</strong>
          </li>
          <li className="is-preparing">
            <span>{t("kds.flow.preparing")}</span>
            <strong>{metrics.preparing}</strong>
          </li>
          <li className="is-ready">
            <span>{t("kds.flow.ready")}</span>
            <strong>{metrics.ready}</strong>
          </li>
        </ol>
      </div>

      <ProductionMetrics
        metrics={metrics}
        activeStatus={selectedStatus}
        onSelect={setSelectedStatus}
      />

      {activeTickets.length === 0 ? (
        <ProductionEmptyState
          kind={kind}
          realtimeActive={realtimeActive}
          soundOn={Boolean(settings?.enableSoundAlerts)}
        />
      ) : filteredTickets.length === 0 ? (
        <ProductionEmptyState kind={kind} filtered />
      ) : (
        <div className="production-stage">
          <div
            className={`production-columns view-${viewMode} columns-${groups.length}`}
          >
            {groups.map((group) => (
              <ProductionColumn
                key={group.id}
                title={group.title}
                status={group.status}
                tickets={group.tickets}
                now={now}
                busyTicketId={busyTicketId}
                recentTicketIds={recentTicketIds}
                transitioningTicketIds={transitioningTicketIds}
                focusedTicketId={focusedTicketId}
                selectedTicketId={selectedTicketId}
                permissions={permissions}
                onAction={runTicketAction}
                onItemReady={runItemReady}
                onSelect={setSelectedTicketId}
              />
            ))}
          </div>
          {selectedTicket && (
            <LiveProductionTicketPanel
              ticket={selectedTicket}
              kind={kind}
              busy={busyTicketId === selectedTicket.id}
              permissions={permissions}
              onClose={() => setSelectedTicketId(null)}
              onAction={runTicketAction}
              onItemReady={runItemReady}
            />
          )}
        </div>
      )}

      {message && (
        <div className="production-message" role="status">
          {message}
          <button onClick={() => setMessage(null)} aria-label={t("kds.board.closeMessage")}>
            ×
          </button>
        </div>
      )}

      {deliveryNotice && (
        <div className="production-delivery-notice" role="status">
          <CheckCircle2 size={22} />
          <span>
            <strong>{t("kds.board.deliveryConfirmed")}</strong>
            {deliveryNotice}
          </span>
        </div>
      )}
    </section>
  );
}
