import { DialogPresence } from "../../ui/dialog-presence";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  ListPlus,
  MessageSquare,
  Phone,
  Plus,
  RefreshCcw,
  Search,
  Table2,
  Users,
  UserX,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../../i18n";
import { i18nTranslate, operatorErrorMessage } from "../../lib/operator-error";
import {
  addCalendarDays,
  branchDateInputValue,
  branchLocalDateTimeToInstant,
  branchTimeInputValue,
  currentBranchDateKey,
  formatDateTime as fmtDateTime,
  formatTime as fmtTime,
} from "../../ui/formatters";
import { Modal } from "../../ui/components";
import { Skeleton } from "../../ui/components/Skeleton";
import {
  api,
  type OperationalAlertTarget,
  type Reservation,
  type ReservationStatus,
  type RestaurantTable,
  type TableSuggestion,
  type WaitlistEntry,
  type WaitlistStatus,
} from "../../lib/api";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";
import {
  canSubmitSeat,
  dialogBelongsToTab,
  seatBlockReason,
  selectionBelongsToTab,
} from "../../lib/reservations-flow";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { RemoteDataGroup } from "../remote-data/RemoteDataGroup";
import "../../customers.css";

type Props = {
  token: string | null;
  canManageReservations: boolean;
  canManageWaitlist: boolean;
  canViewTables: boolean;
  realtimeActive?: boolean;
  focusedEntity?: OperationalAlertTarget | null;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
};

type Tab = "reservations" | "waitlist";
type ReservationFilter = "ALL" | ReservationStatus;
type WaitlistFilter = "ACTIVE" | "ALL" | WaitlistStatus;
type Selection =
  { kind: "reservation"; id: string } | { kind: "waitlist"; id: string };
type Dialog =
  | { kind: "new-reservation" }
  | { kind: "edit-reservation"; reservation: Reservation }
  | { kind: "new-waitlist" }
  | { kind: "edit-waitlist"; entry: WaitlistEntry }
  | { kind: "seat-reservation"; reservation: Reservation }
  | { kind: "seat-waitlist"; entry: WaitlistEntry }
  | null;
type Priority = "high" | "medium" | "low";
type ReservationActionKind = "confirm" | "cancel" | "no-show";
type WaitlistActionKind = "call" | "cancel" | "no-show";

const reservationStatus: Record<
  ReservationStatus,
  { label: string; tone: string }
> = {
  PENDING: { label: "Pendente", tone: "amber" },
  CONFIRMED: { label: "Confirmada", tone: "info" },
  SEATED: { label: "Sentada", tone: "success" },
  CANCELLED: { label: "Cancelada", tone: "muted" },
  NO_SHOW: { label: "No-show", tone: "danger" },
};

const waitlistStatus: Record<WaitlistStatus, { label: string; tone: string }> =
  {
    WAITING: { label: "Aguardando", tone: "amber" },
    CALLED: { label: "Chamado", tone: "info" },
    SEATED: { label: "Sentado", tone: "success" },
    CANCELLED: { label: "Cancelado", tone: "muted" },
    EXPIRED: { label: "No-show", tone: "danger" },
  };

const RESERVATION_ACTIVE_STATUSES: ReservationStatus[] = [
  "PENDING",
  "CONFIRMED",
];
const WAITLIST_ACTIVE_STATUSES: WaitlistStatus[] = ["WAITING", "CALLED"];

export function ReservationsCenter({
  token,
  canManageReservations,
  canManageWaitlist,
  canViewTables,
  realtimeActive = false,
  focusedEntity,
  onRemoteStateChange,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [tab, setTab] = useState<Tab>(() =>
    canManageReservations ? "reservations" : "waitlist",
  );
  const [date, setDate] = useState(todayLocal);
  const [search, setSearch] = useState("");
  const [reservationFilter, setReservationFilter] =
    useState<ReservationFilter>("ALL");
  const [waitlistFilter, setWaitlistFilter] =
    useState<WaitlistFilter>("ACTIVE");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Cadencia garantida < staleAfterMs (60s no estado agregado): retaguarda
  // W/2 mesmo com realtime — silencio de eventos nao pode virar bloqueio.
  const reservationsQuery = useQuery({
    queryKey: ["reservations", date],
    queryFn: () => api.reservations(token as string, { date }),
    enabled: Boolean(token && canManageReservations),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
  });

  const waitlistQuery = useQuery({
    queryKey: ["waitlist", date],
    queryFn: () => api.waitlist(token as string, { date }),
    enabled: Boolean(token && canManageWaitlist),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
  });

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token && canViewTables),
    refetchInterval: realtimeActive ? 30_000 : 8_000,
    refetchIntervalInBackground: false,
  });

  const reservationAction = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: ReservationActionKind }) => {
      if (!token) throw new Error("Sessao expirada.");
      if (!canManageReservations) throw new Error("Acesso restrito.");
      if (kind === "confirm") return api.confirmReservation(token, id);
      if (kind === "cancel") return api.cancelReservation(token, id);
      return api.noShowReservation(token, id);
    },
    onSuccess: (_data, variables) => {
      refresh();
      notify(reservationActionMessage(variables.kind));
    },
    onError: (e) => notify(errorMessage(e)),
  });

  const waitlistAction = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: WaitlistActionKind }) => {
      if (!token) throw new Error("Sessao expirada.");
      if (!canManageWaitlist) throw new Error("Acesso restrito.");
      if (kind === "call") return api.callWaitlist(token, id);
      if (kind === "cancel") return api.cancelWaitlist(token, id);
      return api.noShowWaitlist(token, id);
    },
    onSuccess: (_data, variables) => {
      refresh();
      notify(waitlistActionMessage(variables.kind));
    },
    onError: (e) => notify(errorMessage(e)),
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["reservations"] });
    void queryClient.invalidateQueries({ queryKey: ["waitlist"] });
    void queryClient.invalidateQueries({ queryKey: ["floor-reservations"] });
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({ queryKey: ["table-sessions"] });
    void queryClient.invalidateQueries({ queryKey: ["operational-alerts"] });
    void queryClient.invalidateQueries({
      queryKey: ["operational-alerts-summary"],
    });
    void queryClient.invalidateQueries({ queryKey: ["reports"] });
  }

  function notify(message: string) {
    setBanner(message);
    window.setTimeout(() => setBanner(null), 4_000);
  }

  // Desligar uma query interrompe rede, mas nao apaga o cache. Mascare tambem
  // os dados para uma revogacao em sessao nao deixar KPIs/detalhes antigos.
  const reservations = canManageReservations
    ? (reservationsQuery.data ?? [])
    : [];
  const waitlist = canManageWaitlist ? (waitlistQuery.data ?? []) : [];
  const tables = canViewTables ? (tablesQuery.data ?? []) : [];
  const reservationsState = canManageReservations
    ? deriveRemoteDataState({
        signals: [reservationsQuery],
        hasData: reservationsQuery.data !== undefined,
        isEmpty:
          reservationsQuery.data !== undefined &&
          reservationsQuery.data.length === 0,
        online,
        staleAfterMs: 2 * 60_000,
      })
    : "ready";
  const waitlistState = canManageWaitlist
    ? deriveRemoteDataState({
        signals: [waitlistQuery],
        hasData: waitlistQuery.data !== undefined,
        isEmpty:
          waitlistQuery.data !== undefined && waitlistQuery.data.length === 0,
        online,
        staleAfterMs: 60_000,
      })
    : "ready";
  const tablesState = canViewTables
    ? deriveRemoteDataState({
        signals: [tablesQuery],
        hasData: tablesQuery.data !== undefined,
        isEmpty: tablesQuery.data !== undefined && tablesQuery.data.length === 0,
        online,
        staleAfterMs: 60_000,
      })
    : "ready";
  const reservationRemoteSignals = [
    ...(canManageReservations ? [reservationsQuery] : []),
    ...(canManageWaitlist ? [waitlistQuery] : []),
    ...(canViewTables ? [tablesQuery] : []),
  ];
  const reservationsHasData =
    (!canManageReservations || reservationsQuery.data !== undefined) &&
    (!canManageWaitlist || waitlistQuery.data !== undefined) &&
    (!canViewTables || tablesQuery.data !== undefined);
  const reservationsRemoteState = deriveRemoteDataState({
    signals: reservationRemoteSignals,
    hasData: reservationsHasData,
    isEmpty:
      reservationsHasData && reservations.length === 0 && waitlist.length === 0,
    online,
    unavailable: reservationRemoteSignals.length === 0,
    staleAfterMs: 60_000,
  });
  const reservationsUpdatedAt = oldestRemoteUpdate(reservationRemoteSignals);

  useEffect(() => {
    onRemoteStateChange?.(reservationsRemoteState, reservationsUpdatedAt);
  }, [
    onRemoteStateChange,
    reservationsRemoteState,
    reservationsUpdatedAt,
  ]);

  // Perda de permissao empurra a aba de volta para a que o operador ainda pode
  // ver. Este efeito NAO mexe mais em selecao/dialogo: fazer isso aqui apagava
  // a selecao que a propria acao acabara de definir.
  useEffect(() => {
    if (tab === "reservations" && !canManageReservations && canManageWaitlist) {
      setTab("waitlist");
    } else if (
      tab === "waitlist" &&
      !canManageWaitlist &&
      canManageReservations
    ) {
      setTab("reservations");
    }
  }, [canManageReservations, canManageWaitlist, tab]);

  // Trocar de aba nao pode ser um setSelection(null) cego: o card de
  // Prioridades reais e o deep-link de alerta escrevem selecao e aba no MESMO
  // commit, e o efeito antigo anulava justamente o que o clique tinha feito
  // (painel voltava para "Selecione uma pessoa", sem erro nenhum). Sai de cena
  // apenas o que deixou de pertencer a aba ativa.
  useEffect(() => {
    setSelection((current) =>
      current && !selectionBelongsToTab(current.kind, tab) ? null : current,
    );
    setDialog((current) =>
      current && !dialogBelongsToTab(current.kind, tab) ? null : current,
    );
  }, [tab]);

  useEffect(() => {
    if (!focusedEntity?.entityId) return;
    const isWaitlist = focusedEntity.entity === "WaitlistEntry";
    if (
      (isWaitlist && !canManageWaitlist) ||
      (!isWaitlist && !canManageReservations)
    ) {
      return;
    }
    setTab(isWaitlist ? "waitlist" : "reservations");
    setSelection({
      kind: isWaitlist ? "waitlist" : "reservation",
      id: focusedEntity.entityId,
    });
    if (!isWaitlist && focusedEntity.date) setDate(focusedEntity.date);
    const timer = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>(
          `[data-reservation-entity-id="${focusedEntity.entityId}"]`,
        )
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    canManageReservations,
    canManageWaitlist,
    focusedEntity,
    reservations,
    waitlist,
  ]);

  const tableMetrics = useMemo(() => getTableMetrics(tables), [tables]);
  // "Esta filial nao tem mesa cadastrada" so pode ser afirmado quando a lista
  // de mesas e autoritativa. Sem permissao de ver mesas, ou com a carga
  // falhando, nao sabemos — e chutar seria trocar uma tela vazia por uma frase
  // errada.
  const tablesKnownEmpty =
    canViewTables && isRemoteAuthorityKnown(tablesState) && tables.length === 0;
  const resMetrics = useMemo(
    () => getReservationMetrics(reservations),
    [reservations],
  );
  const waitMetrics = useMemo(() => getWaitlistMetrics(waitlist), [waitlist]);

  const filteredReservations = useMemo(() => {
    return reservations
      .filter((reservation) =>
        reservationFilter === "ALL"
          ? true
          : reservation.status === reservationFilter,
      )
      .filter((reservation) => matchesReservation(reservation, search))
      .sort(sortReservations);
  }, [reservations, reservationFilter, search]);

  const filteredWaitlist = useMemo(() => {
    return waitlist
      .filter((entry) => {
        if (waitlistFilter === "ALL") return true;
        if (waitlistFilter === "ACTIVE") {
          return WAITLIST_ACTIVE_STATUSES.includes(entry.status);
        }
        return entry.status === waitlistFilter;
      })
      .filter((entry) => matchesWaitlist(entry, search))
      .sort(sortWaitlist);
  }, [waitlist, waitlistFilter, search]);

  const selectedReservation =
    selection?.kind === "reservation"
      ? (reservations.find((reservation) => reservation.id === selection.id) ??
        null)
      : null;
  const selectedWaitlist =
    selection?.kind === "waitlist"
      ? (waitlist.find((entry) => entry.id === selection.id) ?? null)
      : null;

  const operationalActions = useMemo(
    () =>
      buildOperationalActions(reservations, waitlist, tableMetrics.free, t),
    [reservations, waitlist, tableMetrics.free, t],
  );

  const isLoading =
    reservationsQuery.isLoading ||
    waitlistQuery.isLoading ||
    tablesQuery.isLoading;

  return (
    <RemoteDataGroup
      sources={[
        {
          state: reservationsState,
          updatedAt: reservationsQuery.dataUpdatedAt,
          surface: "reservations-agenda",
          onRetry: () => reservationsQuery.refetch(),
          blockInteractionWhenStale: true,
          enabled: canManageReservations,
        },
        {
          state: waitlistState,
          updatedAt: waitlistQuery.dataUpdatedAt,
          surface: "reservations-waitlist",
          onRetry: () => waitlistQuery.refetch(),
          blockInteractionWhenStale: true,
          enabled: canManageWaitlist,
        },
        {
          state: tablesState,
          updatedAt: tablesQuery.dataUpdatedAt,
          surface: "reservations-tables",
          onRetry: () => tablesQuery.refetch(),
          blockInteractionWhenStale: true,
          enabled: canViewTables,
        },
      ]}
    >
      <div className="rsv-page rsv-page-pro">
      <header className="rsv-head rsv-head-pro">
        <div>
          <span className="cc-kicker">
            <CalendarClock size={13} />
            {t("reservations.center.kicker")}
          </span>
          <h2>{t("reservations.center.title")}</h2>
          <p>{t("reservations.center.subtitle")}</p>
        </div>
        {(canManageReservations || canManageWaitlist) && (
          <div className="rsv-head-actions">
            {canManageWaitlist && (
              <button
                className="cust-ghost"
                onClick={() => setDialog({ kind: "new-waitlist" })}
              >
                <ListPlus size={16} /> Adicionar a fila
              </button>
            )}
            {canManageReservations && (
              <button
                className="cust-primary"
                onClick={() => setDialog({ kind: "new-reservation" })}
              >
                <Plus size={16} /> {t("reservations.center.newReservation")}
              </button>
            )}
          </div>
        )}
      </header>

      <div className="rsv-tabs">
        {canManageReservations && (
          <button
            className={tab === "reservations" ? "is-active" : ""}
            onClick={() => setTab("reservations")}
          >
            <CalendarDays size={15} />
            Reservas
            <span className="rsv-tab-count">{resMetrics.active}</span>
          </button>
        )}
        {canManageWaitlist && (
          <button
            className={tab === "waitlist" ? "is-active" : ""}
            onClick={() => setTab("waitlist")}
          >
            <Clock size={15} />
            {t("reservations.center.waitlistTab")}
            <span className="rsv-tab-count">{waitMetrics.active}</span>
          </button>
        )}
      </div>

      {banner && <div className="rsv-banner">{banner}</div>}

      <section className="rsv-command">
        <label className="rsv-search">
          <Search size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("reservations.center.searchPlaceholder")}
          />
        </label>
        <div className="rsv-date-cluster">
          <button
            className="rsv-icon-btn"
            onClick={() => setDate(addDaysLocal(date, -1))}
            aria-label="Dia anterior"
          >
            <ChevronLeft size={17} />
          </button>
          <label className="rsv-date">
            <CalendarDays size={15} />
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <button
            className="rsv-icon-btn"
            onClick={() => setDate(addDaysLocal(date, 1))}
            aria-label="Proximo dia"
          >
            <ChevronRight size={17} />
          </button>
          <button className="rsv-today" onClick={() => setDate(todayLocal())}>
            Hoje
          </button>
          <button
            className="rsv-icon-btn"
            onClick={refresh}
            aria-label="Atualizar"
          >
            <RefreshCcw size={16} />
          </button>
        </div>
      </section>

      <section className="rsv-kpi-grid">
        <Stat
          label={t("reservations.stats.reservationsToday")}
          value={resMetrics.total}
          hint={t("reservations.stats.activeCount", { count: resMetrics.active })}
        />
        <Stat
          label={t("reservations.stats.arrivingNow")}
          value={resMetrics.now}
          hint={t("reservations.stats.operationalWindow")}
          tone={resMetrics.now > 0 ? "amber" : undefined}
        />
        <Stat
          label={t("reservations.stats.activeQueue")}
          value={waitMetrics.active}
          hint={
            waitMetrics.oldest > 0
              ? t("reservations.stats.longestWait", { minutes: waitMetrics.oldest })
              : t("reservations.stats.noWait")
          }
          tone={waitMetrics.active > 0 ? "info" : undefined}
        />
        <Stat
          label={t("reservations.stats.freeTables")}
          value={canViewTables ? tableMetrics.free : "-"}
          hint={
            canViewTables
              ? t("reservations.stats.registeredTables", { count: tableMetrics.total })
              : t("reservations.stats.noTableAccess")
          }
          tone={
            canViewTables
              ? tableMetrics.free > 0
                ? "success"
                : "danger"
              : undefined
          }
        />
      </section>

      <div className="rsv-shell">
        <section
          className="rsv-main-panel"
          aria-label="Agenda e fila de reservas"
        >
          <section className="rsv-list-panel">
            <div className="rsv-section-title">
              <div>
                <strong>
                  {tab === "reservations"
                    ? "Agenda do dia"
                    : "Fila operacional"}
                </strong>
                <span>
                  {tab === "reservations"
                    ? t("reservations.center.shownReservations", {
                        count: filteredReservations.length,
                      })
                    : t("reservations.center.shownWaitlist", {
                        count: filteredWaitlist.length,
                      })}
                </span>
              </div>
              {tab === "reservations" ? (
                <select
                  aria-label={t("reservations.center.filters.reservationsAria")}
                  value={reservationFilter}
                  onChange={(event) =>
                    setReservationFilter(
                      event.target.value as ReservationFilter,
                    )
                  }
                >
                  <option value="ALL">{t("reservations.center.filters.all")}</option>
                  <option value="PENDING">{t("reservations.center.filters.pending")}</option>
                  <option value="CONFIRMED">{t("reservations.center.filters.confirmed")}</option>
                  <option value="SEATED">{t("reservations.center.filters.seated")}</option>
                  <option value="CANCELLED">{t("reservations.center.filters.cancelled")}</option>
                  <option value="NO_SHOW">{t("reservations.center.filters.noShow")}</option>
                </select>
              ) : (
                <select
                  aria-label={t("reservations.center.filters.waitlistAria")}
                  value={waitlistFilter}
                  onChange={(event) =>
                    setWaitlistFilter(event.target.value as WaitlistFilter)
                  }
                >
                  <option value="ACTIVE">{t("reservations.center.filters.active")}</option>
                  <option value="ALL">{t("reservations.center.filters.all")}</option>
                  <option value="WAITING">{t("reservations.center.filters.waiting")}</option>
                  <option value="CALLED">{t("reservations.center.filters.called")}</option>
                  <option value="SEATED">{t("reservations.center.filters.seatedWaitlist")}</option>
                  <option value="CANCELLED">{t("reservations.center.filters.cancelledWaitlist")}</option>
                  <option value="EXPIRED">{t("reservations.center.filters.noShow")}</option>
                </select>
              )}
            </div>

            {tab === "reservations" ? (
              <div className="rsv-list rsv-list-pro">
                {isLoading ? (
                  <ListSkeleton label="Carregando agenda..." />
                ) : filteredReservations.length === 0 ? (
                  <Empty
                    icon={<CalendarDays size={26} />}
                    title="Nenhuma reserva para esta data"
                    text="Crie uma reserva ou ajuste os filtros."
                  />
                ) : (
                  filteredReservations.map((reservation) => (
                    <ReservationRow
                      key={reservation.id}
                      reservation={reservation}
                      focused={focusedEntity?.entityId === reservation.id}
                      selected={selection?.id === reservation.id}
                      canManage={canManageReservations}
                      actionPending={reservationAction.isPending}
                      onSelect={() =>
                        setSelection({
                          kind: "reservation",
                          id: reservation.id,
                        })
                      }
                      onEdit={() =>
                        setDialog({ kind: "edit-reservation", reservation })
                      }
                      onSeat={() =>
                        setDialog({ kind: "seat-reservation", reservation })
                      }
                      onAction={(kind) =>
                        reservationAction.mutate({ id: reservation.id, kind })
                      }
                    />
                  ))
                )}
              </div>
            ) : (
              <div className="rsv-list rsv-list-pro">
                {isLoading ? (
                  <ListSkeleton label="Carregando fila..." />
                ) : filteredWaitlist.length === 0 ? (
                  <Empty
                    icon={<Clock size={26} />}
                    title="Fila vazia"
                    text="Clientes aguardando mesa aparecerao aqui."
                  />
                ) : (
                  filteredWaitlist.map((entry) => (
                    <WaitlistRow
                      key={entry.id}
                      entry={entry}
                      focused={focusedEntity?.entityId === entry.id}
                      selected={selection?.id === entry.id}
                      canManage={canManageWaitlist}
                      canSeat={canManageWaitlist && canViewTables}
                      actionPending={waitlistAction.isPending}
                      freeTables={tableMetrics.free}
                      onSelect={() =>
                        setSelection({ kind: "waitlist", id: entry.id })
                      }
                      onEdit={() => setDialog({ kind: "edit-waitlist", entry })}
                      onSeat={() => setDialog({ kind: "seat-waitlist", entry })}
                      onAction={(kind) =>
                        waitlistAction.mutate({ id: entry.id, kind })
                      }
                    />
                  ))
                )}
              </div>
            )}
          </section>
        </section>

        <aside className="rsv-side-panel">
          <section className="rsv-live-panel">
            <div className="rsv-panel-head">
              <div>
                <span>{t("reservations.center.nowKicker")}</span>
                <strong>{t("reservations.center.livePriorities")}</strong>
              </div>
              <span className="rsv-live-dot">{t("reservations.center.live")}</span>
            </div>
            <div className="rsv-action-list">
              {operationalActions.map((action) => (
                <button
                  key={action.key}
                  className={`rsv-op-action priority-${action.priority}`}
                  onClick={() => {
                    if (!action.target) return;
                    setSelection(action.target);
                    setTab(
                      action.target.kind === "reservation"
                        ? "reservations"
                        : "waitlist",
                    );
                  }}
                >
                  <span>{priorityLabel(action.priority)}</span>
                  <strong>{action.title}</strong>
                  <small>{action.description}</small>
                </button>
              ))}
            </div>
          </section>

          <DetailPanel
            reservation={selectedReservation}
            waitlistEntry={selectedWaitlist}
            canManageReservations={canManageReservations}
            canManageWaitlist={canManageWaitlist}
            canSeatWaitlist={canManageWaitlist && canViewTables}
            tableMetrics={tableMetrics}
            onReservationAction={(kind, reservation) =>
              reservationAction.mutate({ id: reservation.id, kind })
            }
            onWaitlistAction={(kind, entry) =>
              waitlistAction.mutate({ id: entry.id, kind })
            }
            onEditReservation={(reservation) =>
              setDialog({ kind: "edit-reservation", reservation })
            }
            onEditWaitlist={(entry) =>
              setDialog({ kind: "edit-waitlist", entry })
            }
            onSeatReservation={(reservation) =>
              setDialog({ kind: "seat-reservation", reservation })
            }
            onSeatWaitlist={(entry) =>
              setDialog({ kind: "seat-waitlist", entry })
            }
          />

          {canViewTables && (
            <section className="rsv-capacity-panel">
              <div className="rsv-panel-head">
                <div>
                  <span>{t("reservations.center.salonKicker")}</span>
                  <strong>{t("reservations.center.capacityNow")}</strong>
                </div>
                <Table2 size={18} />
              </div>
              <div className="rsv-capacity-grid">
                <Metric label="Livres" value={tableMetrics.free} />
                <Metric label="Ocupadas" value={tableMetrics.occupied} />
                <Metric label="Bloqueadas" value={tableMetrics.blocked} />
                <Metric
                  label="Maiores livres"
                  value={tableMetrics.bestFreeSeats}
                />
              </div>
            </section>
          )}
        </aside>
      </div>

      <DialogPresence>{canManageReservations && dialog?.kind === "new-reservation" && (
        <ReservationFormDialog
          token={token as string}
          defaultDate={date}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            notify("Reserva criada e sincronizada.");
          }}
        />
      )}</DialogPresence>

      <DialogPresence>{canManageReservations && dialog?.kind === "edit-reservation" && (
        <ReservationFormDialog
          token={token as string}
          reservation={dialog.reservation}
          defaultDate={date}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            notify("Reserva atualizada.");
          }}
        />
      )}</DialogPresence>

      <DialogPresence>{canManageWaitlist && dialog?.kind === "new-waitlist" && (
        <WaitlistFormDialog
          token={token as string}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            notify("Entrada adicionada a fila.");
          }}
        />
      )}</DialogPresence>

      <DialogPresence>{canManageWaitlist && dialog?.kind === "edit-waitlist" && (
        <WaitlistFormDialog
          token={token as string}
          entry={dialog.entry}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            notify("Fila atualizada.");
          }}
        />
      )}</DialogPresence>

      <DialogPresence>{canManageReservations && dialog?.kind === "seat-reservation" && (
        <SeatDialog
          token={token as string}
          partySize={dialog.reservation.partySize}
          startsAt={dialog.reservation.startsAt}
          preselectTableId={dialog.reservation.tableId ?? null}
          title={`Sentar ${dialog.reservation.name}`}
          tablesKnownEmpty={tablesKnownEmpty}
          onClose={() => setDialog(null)}
          onSeat={async (tableId) => {
            await api.seatReservation(
              token as string,
              dialog.reservation.id,
              tableId,
            );
            setDialog(null);
            refresh();
            notify("Cliente sentado e mesa aberta.");
          }}
        />
      )}</DialogPresence>

      <DialogPresence>{canManageWaitlist &&
        canViewTables &&
        dialog?.kind === "seat-waitlist" && (
          <SeatDialog
            token={token as string}
            partySize={dialog.entry.partySize}
            title={`Sentar ${dialog.entry.name}`}
            tablesKnownEmpty={tablesKnownEmpty}
            suggestionsOverride={tables
              .filter((table) => table.capacity >= dialog.entry.partySize)
              .map((table) => ({
                id: table.id,
                code: table.code,
                name: table.name,
                capacity: table.capacity,
                status: table.status,
                area: table.floorArea?.name ?? null,
                free: table.status === "AVAILABLE",
                hasConflict: table.status !== "AVAILABLE",
                fitScore: Math.max(0, table.capacity - dialog.entry.partySize),
              }))}
            onClose={() => setDialog(null)}
            onSeat={async (tableId) => {
              await api.seatWaitlist(token as string, dialog.entry.id, tableId);
              setDialog(null);
              refresh();
              notify("Cliente da fila sentado e mesa aberta.");
            }}
          />
        )}</DialogPresence>
      </div>
    </RemoteDataGroup>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number | string;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className={tone ? `rsv-stat tone-${tone}` : "rsv-stat"}>
      <strong>{value}</strong>
      <span>{label}</span>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function Empty({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="cust-empty">
      {icon}
      <strong>{title}</strong>
      <span>{text}</span>
    </div>
  );
}

function ListSkeleton({ label }: { label: string }) {
  return (
    <div role="status">
      <span className="ros-sr-only">{label}</span>
      <div aria-hidden="true" style={{ display: "grid", gap: 9 }}>
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} height={68} radius={12} />
        ))}
      </div>
    </div>
  );
}

function ReservationRow({
  reservation,
  focused,
  selected,
  canManage,
  actionPending,
  onSelect,
  onEdit,
  onSeat,
  onAction,
}: {
  reservation: Reservation;
  focused: boolean;
  selected: boolean;
  canManage: boolean;
  actionPending: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onSeat: () => void;
  onAction: (kind: ReservationActionKind) => void;
}) {
  const status = reservationStatus[reservation.status];
  const timing = reservationTiming(reservation);
  const active = RESERVATION_ACTIVE_STATUSES.includes(reservation.status);

  return (
    <article
      data-reservation-entity-id={reservation.id}
      className={`rsv-card rsv-row-card priority-${timing.priority}${
        focused ? " is-operation-focus" : ""
      }${selected ? " is-selected" : ""}`}
      onClick={onSelect}
    >
      <div className="rsv-time">
        <strong>{formatTime(reservation.startsAt)}</strong>
        <small>{timing.short}</small>
      </div>
      <div className="rsv-card-main">
        <div className="rsv-card-line">
          <button
            type="button"
            className="rsv-card-select"
            aria-label={`Abrir detalhes da reserva de ${reservation.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onSelect();
            }}
          >
            {reservation.name}
          </button>
          <span className={`rsv-pill tone-${status.tone}`}>{status.label}</span>
          {timing.priority === "high" && (
            <span className="rsv-alert-chip">
              <AlertTriangle size={12} /> Prioridade
            </span>
          )}
        </div>
        <div className="rsv-card-meta">
          <span>
            <Users size={12} />
            {reservation.partySize} pessoa(s)
          </span>
          {reservation.table && (
            <span>
              <Table2 size={12} />
              {reservation.table.name ?? `Mesa ${reservation.table.code}`}
            </span>
          )}
          {reservation.phone && (
            <span>
              <Phone size={12} />
              {reservation.phone}
            </span>
          )}
          {reservation.notes && (
            <span className="rsv-note">
              <MessageSquare size={12} />
              {reservation.notes}
            </span>
          )}
        </div>
      </div>
      {canManage && (
        <div
          className="rsv-actions"
          onClick={(event) => event.stopPropagation()}
        >
          {reservation.status === "PENDING" && (
            <button
              onClick={() => onAction("confirm")}
              disabled={actionPending}
              title="Confirmar reserva"
            >
              <Check size={14} /> Confirmar
            </button>
          )}
          {active && (
            <button
              className="is-primary"
              onClick={onSeat}
              disabled={actionPending}
            >
              <Users size={14} /> Sentar
            </button>
          )}
          {reservation.status !== "SEATED" && (
            <button onClick={onEdit} disabled={actionPending} title="Editar">
              <Edit3 size={14} />
            </button>
          )}
          {(reservation.status === "CANCELLED" ||
            reservation.status === "NO_SHOW") && (
            <button
              onClick={() => onAction("confirm")}
              disabled={actionPending}
              title="Reativar reserva"
            >
              <Check size={14} />
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function WaitlistRow({
  entry,
  focused,
  selected,
  canManage,
  canSeat,
  actionPending,
  freeTables,
  onSelect,
  onEdit,
  onSeat,
  onAction,
}: {
  entry: WaitlistEntry;
  focused: boolean;
  selected: boolean;
  canManage: boolean;
  canSeat: boolean;
  actionPending: boolean;
  freeTables: number;
  onSelect: () => void;
  onEdit: () => void;
  onSeat: () => void;
  onAction: (kind: WaitlistActionKind) => void;
}) {
  const { t } = useTranslation();
  const status = waitlistStatus[entry.status];
  const waited = minutesSince(entry.createdAt);
  const priority = waitlistPriority(entry);
  const active = WAITLIST_ACTIVE_STATUSES.includes(entry.status);

  return (
    <article
      data-reservation-entity-id={entry.id}
      className={`rsv-card rsv-row-card priority-${priority}${
        focused ? " is-operation-focus" : ""
      }${selected ? " is-selected" : ""}`}
      onClick={onSelect}
    >
      <div className="rsv-time is-wait">
        <strong>{waited}</strong>
        <small>min</small>
      </div>
      <div className="rsv-card-main">
        <div className="rsv-card-line">
          <button
            type="button"
            className="rsv-card-select"
            aria-label={`Abrir detalhes da espera de ${entry.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onSelect();
            }}
          >
            {entry.name}
          </button>
          <span className={`rsv-pill tone-${status.tone}`}>{status.label}</span>
          {freeTables > 0 && active && (
            <span className="rsv-alert-chip is-soft">{t("reservations.center.tablePossible")}</span>
          )}
        </div>
        <div className="rsv-card-meta">
          <span>
            <Users size={12} />
            {entry.partySize} pessoa(s)
          </span>
          {entry.quotedWaitMinutes != null && (
            <span>
              <Clock size={12} />
              Previsto {entry.quotedWaitMinutes} min
            </span>
          )}
          {entry.phone && (
            <span>
              <Phone size={12} />
              {entry.phone}
            </span>
          )}
          {entry.notes && (
            <span className="rsv-note">
              <MessageSquare size={12} />
              {entry.notes}
            </span>
          )}
        </div>
      </div>
      {canManage && active && (
        <div
          className="rsv-actions"
          onClick={(event) => event.stopPropagation()}
        >
          {entry.status === "WAITING" && (
            <button onClick={() => onAction("call")} disabled={actionPending}>
              <BellRing size={14} /> Chamar
            </button>
          )}
          {canSeat && (
            <button
              className="is-primary"
              onClick={onSeat}
              disabled={actionPending}
            >
              <Users size={14} /> Sentar
            </button>
          )}
          <button onClick={onEdit} disabled={actionPending} title="Editar">
            <Edit3 size={14} />
          </button>
        </div>
      )}
    </article>
  );
}

function DetailPanel({
  reservation,
  waitlistEntry,
  canManageReservations,
  canManageWaitlist,
  canSeatWaitlist,
  tableMetrics,
  onReservationAction,
  onWaitlistAction,
  onEditReservation,
  onEditWaitlist,
  onSeatReservation,
  onSeatWaitlist,
}: {
  reservation: Reservation | null;
  waitlistEntry: WaitlistEntry | null;
  canManageReservations: boolean;
  canManageWaitlist: boolean;
  canSeatWaitlist: boolean;
  tableMetrics: ReturnType<typeof getTableMetrics>;
  onReservationAction: (
    kind: ReservationActionKind,
    reservation: Reservation,
  ) => void;
  onWaitlistAction: (kind: WaitlistActionKind, entry: WaitlistEntry) => void;
  onEditReservation: (reservation: Reservation) => void;
  onEditWaitlist: (entry: WaitlistEntry) => void;
  onSeatReservation: (reservation: Reservation) => void;
  onSeatWaitlist: (entry: WaitlistEntry) => void;
}) {
  const { t } = useTranslation();
  if (!reservation && !waitlistEntry) {
    return (
      <section className="rsv-detail-panel">
        <div className="rsv-empty-mini">
          <CheckCircle2 size={22} />
          <strong>{t("reservations.center.pickSomeone")}</strong>
          <span>{t("reservations.center.pickSomeoneHint")}</span>
        </div>
      </section>
    );
  }

  if (reservation) {
    const status = reservationStatus[reservation.status];
    const timing = reservationTiming(reservation);
    const active = RESERVATION_ACTIVE_STATUSES.includes(reservation.status);
    return (
      <section className="rsv-detail-panel">
        <div className="rsv-panel-head">
          <div>
            <span>{t("reservations.center.reservationSelected")}</span>
            <strong>{reservation.name}</strong>
          </div>
          <span className={`rsv-pill tone-${status.tone}`}>{status.label}</span>
        </div>
        <dl className="rsv-detail-grid">
          <div>
            <dt>Chegada</dt>
            <dd>{formatDateTime(reservation.startsAt)}</dd>
          </div>
          <div>
            <dt>Pessoas</dt>
            <dd>{reservation.partySize}</dd>
          </div>
          <div>
            <dt>Mesa</dt>
            <dd>
              {reservation.table?.name ??
                reservation.table?.code ??
                "A definir"}
            </dd>
          </div>
          <div>
            <dt>Tempo</dt>
            <dd>{timing.label}</dd>
          </div>
        </dl>
        {reservation.phone && (
          <a className="rsv-phone-link" href={`tel:${reservation.phone}`}>
            <Phone size={15} />
            Ligar para {reservation.phone}
          </a>
        )}
        {reservation.notes && (
          <p className="rsv-detail-note">{reservation.notes}</p>
        )}
        {canManageReservations && (
          <div className="rsv-detail-actions">
            {reservation.status === "PENDING" && (
              <button
                onClick={() => onReservationAction("confirm", reservation)}
              >
                <Check size={15} /> Confirmar
              </button>
            )}
            {active && (
              <button
                className="is-primary"
                onClick={() => onSeatReservation(reservation)}
              >
                <Users size={15} /> {t("reservations.center.seatAndOpen")}
              </button>
            )}
            {reservation.status !== "SEATED" && (
              <button onClick={() => onEditReservation(reservation)}>
                <Edit3 size={15} /> Editar
              </button>
            )}
            {active && (
              <>
                <button
                  onClick={() => onReservationAction("no-show", reservation)}
                >
                  <UserX size={15} /> No-show
                </button>
                <button
                  className="is-danger"
                  onClick={() => onReservationAction("cancel", reservation)}
                >
                  <X size={15} /> Cancelar
                </button>
              </>
            )}
            {(reservation.status === "CANCELLED" ||
              reservation.status === "NO_SHOW") && (
              <button
                className="is-primary"
                onClick={() => onReservationAction("confirm", reservation)}
              >
                <Check size={15} /> {t("reservations.center.reactivateConfirmed")}
              </button>
            )}
          </div>
        )}
      </section>
    );
  }

  const entry = waitlistEntry as WaitlistEntry;
  const status = waitlistStatus[entry.status];
  const active = WAITLIST_ACTIVE_STATUSES.includes(entry.status);
  return (
    <section className="rsv-detail-panel">
      <div className="rsv-panel-head">
        <div>
          <span>{t("reservations.center.waitlistSelected")}</span>
          <strong>{entry.name}</strong>
        </div>
        <span className={`rsv-pill tone-${status.tone}`}>{status.label}</span>
      </div>
      <dl className="rsv-detail-grid">
        <div>
          <dt>Espera</dt>
          <dd>{minutesSince(entry.createdAt)} min</dd>
        </div>
        <div>
          <dt>Pessoas</dt>
          <dd>{entry.partySize}</dd>
        </div>
        <div>
          <dt>{t("reservations.stats.forecast")}</dt>
          <dd>{entry.quotedWaitMinutes ?? "-"} min</dd>
        </div>
        <div>
          <dt>{t("reservations.center.freeTables")}</dt>
          <dd>{tableMetrics.free}</dd>
        </div>
      </dl>
      {entry.phone && (
        <a className="rsv-phone-link" href={`tel:${entry.phone}`}>
          <Phone size={15} />
          Ligar para {entry.phone}
        </a>
      )}
      {entry.notes && <p className="rsv-detail-note">{entry.notes}</p>}
      {canManageWaitlist && active && (
        <div className="rsv-detail-actions">
          {entry.status === "WAITING" && (
            <button onClick={() => onWaitlistAction("call", entry)}>
              <BellRing size={15} /> {t("reservations.center.callCustomer")}
            </button>
          )}
          {canSeatWaitlist && (
            <button
              className="is-primary"
              onClick={() => onSeatWaitlist(entry)}
            >
              <Users size={15} /> {t("reservations.center.seatAndOpen")}
            </button>
          )}
          <button onClick={() => onEditWaitlist(entry)}>
            <Edit3 size={15} /> Editar
          </button>
          <button onClick={() => onWaitlistAction("no-show", entry)}>
            <UserX size={15} /> No-show
          </button>
          <button
            className="is-danger"
            onClick={() => onWaitlistAction("cancel", entry)}
          >
            <X size={15} /> Cancelar
          </button>
        </div>
      )}
    </section>
  );
}

function SeatDialog({
  token,
  partySize,
  startsAt,
  preselectTableId,
  title,
  tablesKnownEmpty,
  suggestionsOverride,
  onClose,
  onSeat,
}: {
  token: string;
  partySize: number;
  startsAt?: string;
  preselectTableId?: string | null;
  title: string;
  /** Autoritativo: a filial nao tem NENHUMA mesa cadastrada. */
  tablesKnownEmpty?: boolean;
  suggestionsOverride?: TableSuggestion[];
  onClose: () => void;
  onSeat: (tableId: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const online = useOnlineStatus();
  const [selected, setSelected] = useState<string | null>(
    preselectTableId ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const suggestionsQuery = useQuery({
    queryKey: ["table-suggestions", partySize, startsAt],
    queryFn: () =>
      api.reservationTableSuggestions(token, { partySize, startsAt }),
    enabled: suggestionsOverride === undefined,
    // Cadencia garantida < staleAfterMs (60s): o dialogo pode ficar aberto.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const suggestions = suggestionsOverride ?? suggestionsQuery.data ?? [];
  const suggestionsState =
    suggestionsOverride !== undefined
      ? "ready"
      : deriveRemoteDataState({
          signals: [suggestionsQuery],
          hasData: suggestionsQuery.data !== undefined,
          isEmpty:
            suggestionsQuery.data !== undefined &&
            suggestionsQuery.data.length === 0,
          online,
          staleAfterMs: 60_000,
        });

  // Sentar SEM mesa e um 400 garantido no servidor
  // (reservations.service.ts: "Informe a mesa para sentar o cliente."), entao a
  // mesa e pre-condicao dos dois fluxos — reserva e fila. Reserva que ja veio
  // com mesa chega aqui com `selected` preenchido pelo preselect.
  const blockReason = seatBlockReason({
    authorityKnown:
      suggestionsOverride !== undefined ||
      isRemoteAuthorityKnown(suggestionsState),
    selectedTableId: selected,
  });

  async function confirm() {
    if (blockReason === "authority") {
      setError(t("reservations.seatDialog.authorityRequired"));
      return;
    }
    if (blockReason === "table" || !selected) {
      setError(t("reservations.seatDialog.pickTable"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSeat(selected);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={title}
      subtitle={t("reservations.seatDialog.subtitle", { count: partySize })}
      size="lg"
      onClose={onClose}
      className="cust-modal cust-modal-v2 rsv-modal"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="cust-primary"
            onClick={() => void confirm()}
            disabled={!canSubmitSeat({ selectedTableId: selected, saving })}
          >
            {saving ? "Sentando..." : "Sentar e abrir mesa"}
          </button>
        </>
      }
    >
      <RemoteDataBoundary
        state={suggestionsState}
        updatedAt={suggestionsQuery.dataUpdatedAt}
        surface="reservation-seat-suggestions"
        onRetry={
          suggestionsOverride === undefined
            ? () => suggestionsQuery.refetch()
            : undefined
        }
        blockInteractionWhenStale
      >
        <div className="rsv-seat-body">
        <p className="cust-muted" style={{ padding: 0, textAlign: "left" }}>
          {t("reservations.seatDialog.freeTablesFor", { count: partySize })}
        </p>
        {suggestionsOverride === undefined && suggestionsQuery.isLoading ? (
          <div className="cust-muted">
            {t("reservations.seatDialog.searching")}
          </div>
        ) : suggestions.length === 0 ? (
          <div className="cust-muted">
            {tablesKnownEmpty
              ? t("reservations.seatDialog.noTablesRegistered")
              : t("reservations.seatDialog.noCompatibleTable")}
          </div>
        ) : (
          <div className="rsv-table-grid">
            {suggestions.map((table) => (
              <TableOption
                key={table.id}
                table={table}
                selected={selected === table.id}
                onClick={() => setSelected(table.id)}
              />
            ))}
          </div>
        )}
        {/* Botao desabilitado sem explicacao e outro beco sem saida: a razao do
            bloqueio fica ao lado da lista, e nao so depois do clique. Espelha
            exatamente a condicao de `canSubmitSeat`. */}
        {!selected && (
          <div className="cust-muted" role="status">
            {suggestions.length === 0
              ? t("reservations.seatDialog.pickTableBlocked")
              : t("reservations.seatDialog.pickTableHint")}
          </div>
        )}
        {error && (
          <div className="cust-form-error" role="alert">
            {error}
          </div>
        )}
        </div>
      </RemoteDataBoundary>
    </Modal>
  );
}

function TableOption({
  table,
  selected,
  onClick,
}: {
  table: TableSuggestion;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={selected ? "rsv-table-opt is-on" : "rsv-table-opt"}
      onClick={onClick}
      disabled={!table.free}
    >
      <strong>{table.name ?? `Mesa ${table.code}`}</strong>
      <small>
        {table.capacity} lugares
        {table.area ? ` · ${table.area}` : ""}
      </small>
      <em className={table.free ? "is-free" : "is-busy"}>
        {table.free ? "Livre" : "Ocupada"}
      </em>
    </button>
  );
}

function ReservationFormDialog({
  token,
  reservation,
  defaultDate,
  onClose,
  onSaved,
}: {
  token: string;
  reservation?: Reservation;
  defaultDate: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const online = useOnlineStatus();
  const formId = useId();
  const [name, setName] = useState(reservation?.name ?? "");
  const [phone, setPhone] = useState(reservation?.phone ?? "");
  const [partySize, setPartySize] = useState(reservation?.partySize ?? 2);
  const [date, setDate] = useState(
    reservation?.startsAt
      ? toDateInputValue(reservation.startsAt)
      : defaultDate,
  );
  const [time, setTime] = useState(
    reservation?.startsAt ? toTimeInputValue(reservation.startsAt) : "20:00",
  );
  const [duration, setDuration] = useState(
    reservation ? reservationDuration(reservation) : 90,
  );
  const [tableId, setTableId] = useState(reservation?.tableId ?? "");
  const [notes, setNotes] = useState(reservation?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const startsAtResult = useMemo(() => {
    try {
      return { ok: true as const, value: createLocalIso(date, time) };
    } catch {
      return { ok: false as const };
    }
  }, [date, time]);
  const startsAt = startsAtResult.ok ? startsAtResult.value : null;

  const suggestionsQuery = useQuery({
    queryKey: ["table-suggestions", "form", partySize, startsAt, duration],
    queryFn: () => {
      if (!startsAt) throw new Error(t("reservations.form.invalidTime"));
      return api.reservationTableSuggestions(token, {
        partySize,
        startsAt,
        durationMinutes: duration,
      });
    },
    enabled: Boolean(token && startsAt && partySize > 0),
    // Cadencia garantida < staleAfterMs (60s): o formulario pode ficar aberto.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const tableOptions = useMemo(
    () => getFormTableOptions(reservation, suggestionsQuery.data ?? []),
    [reservation, suggestionsQuery.data],
  );
  const suggestionsState = startsAt
    ? deriveRemoteDataState({
        signals: [suggestionsQuery],
        hasData: suggestionsQuery.data !== undefined,
        isEmpty:
          suggestionsQuery.data !== undefined &&
          suggestionsQuery.data.length === 0,
        online,
        staleAfterMs: 60_000,
      })
    : "ready-empty";
  const suggestionsAuthorityKnown =
    !startsAt || isRemoteAuthorityKnown(suggestionsState);

  const save = useMutation({
    mutationFn: () => {
      if (!startsAt) throw new Error(t("reservations.form.invalidTime"));
      const body = {
        name: name.trim(),
        phone: phone.trim() || null,
        tableId: tableId || null,
        partySize,
        startsAt,
        durationMinutes: duration,
        notes: notes.trim() || null,
      };
      return reservation
        ? api.updateReservation(token, reservation.id, body)
        : api.createReservation(token, body);
    },
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Modal
      title={reservation ? "Editar reserva" : "Nova reserva"}
      subtitle={t("reservations.form.subtitle")}
      size="lg"
      onClose={onClose}
      className="cust-modal cust-modal-v2 rsv-modal"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            form={formId}
            className="cust-primary"
            disabled={save.isPending || !startsAt || !suggestionsAuthorityKnown}
          >
            {save.isPending
              ? "Salvando..."
              : reservation
                ? "Salvar reserva"
                : "Criar reserva"}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="cust-modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <label>
          Cliente / nome*
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nome de quem reservou"
            required
          />
        </label>
        <div className="cust-form-row">
          <label>
            Telefone
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="(00) 00000-0000"
            />
          </label>
          <label>
            Pessoas
            <input
              type="number"
              min={1}
              value={partySize}
              onChange={(event) =>
                setPartySize(Math.max(1, Number(event.target.value) || 1))
              }
            />
          </label>
        </div>
        <div className="cust-form-row">
          <label>
            Data
            <input
              type="date"
              value={date}
              aria-invalid={!startsAtResult.ok}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label>
            Hora
            <input
              type="time"
              value={time}
              aria-invalid={!startsAtResult.ok}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
        </div>
        <div className="cust-form-row">
          <label>
            Duracao (min)
            <input
              type="number"
              min={15}
              step={15}
              value={duration}
              onChange={(event) =>
                setDuration(Math.max(15, Number(event.target.value) || 90))
              }
            />
          </label>
          <label>
            Mesa
            <RemoteDataBoundary
              state={suggestionsState}
              updatedAt={suggestionsQuery.dataUpdatedAt}
              surface="reservation-form-suggestions"
              onRetry={startsAt ? () => suggestionsQuery.refetch() : undefined}
              blockInteractionWhenStale
            >
              <select
                value={tableId}
                onChange={(event) => setTableId(event.target.value)}
              >
                <option value="">{t("reservations.center.tableToDefine")}</option>
                {tableOptions.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.label}
                  </option>
                ))}
              </select>
            </RemoteDataBoundary>
          </label>
        </div>
        <label>
          Observacao
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Preferencia de mesa, ocasiao, restricoes..."
          />
        </label>
        {suggestionsQuery.isFetching && (
          <span className="rsv-form-hint">{t("reservations.center.updatingSuggestions")}</span>
        )}
        {!startsAtResult.ok && (
          <div className="cust-form-error" role="alert">
            {t("reservations.form.invalidTime")}
          </div>
        )}
        {error && (
          <div className="cust-form-error" role="alert">
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}

function WaitlistFormDialog({
  token,
  entry,
  onClose,
  onSaved,
}: {
  token: string;
  entry?: WaitlistEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const [name, setName] = useState(entry?.name ?? "");
  const [phone, setPhone] = useState(entry?.phone ?? "");
  const [partySize, setPartySize] = useState(entry?.partySize ?? 2);
  const [quoted, setQuoted] = useState(entry?.quotedWaitMinutes ?? 20);
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        phone: phone.trim() || null,
        partySize,
        quotedWaitMinutes: quoted,
        notes: notes.trim() || null,
      };
      return entry
        ? api.updateWaitlistEntry(token, entry.id, body)
        : api.createWaitlistEntry(token, body);
    },
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Modal
      title={entry ? "Editar fila" : "Nova entrada na fila"}
      subtitle={t("reservations.waitlistForm.subtitle")}
      size="lg"
      onClose={onClose}
      className="cust-modal cust-modal-v2 rsv-modal"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            form={formId}
            className="cust-primary"
            disabled={save.isPending}
          >
            {save.isPending
              ? "Salvando..."
              : entry
                ? "Salvar fila"
                : "Adicionar a fila"}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="cust-modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <label>
          Cliente / nome*
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </label>
        <div className="cust-form-row">
          <label>
            Telefone
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <label>
            Pessoas
            <input
              type="number"
              min={1}
              value={partySize}
              onChange={(event) =>
                setPartySize(Math.max(1, Number(event.target.value) || 1))
              }
            />
          </label>
        </div>
        <label>
          {t("reservations.center.waitForecast")}
          <input
            type="number"
            min={0}
            step={5}
            value={quoted}
            onChange={(event) =>
              setQuoted(Math.max(0, Number(event.target.value) || 0))
            }
          />
        </label>
        <label>
          Observacao
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Preferencia, restricao ou contexto do cliente"
          />
        </label>
        {error && (
          <div className="cust-form-error" role="alert">
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}

function getReservationMetrics(reservations: Reservation[]) {
  const active = reservations.filter((reservation) =>
    RESERVATION_ACTIVE_STATUSES.includes(reservation.status),
  );
  const count = (status: ReservationStatus) =>
    reservations.filter((reservation) => reservation.status === status).length;
  return {
    total: reservations.length,
    active: active.length,
    pending: count("PENDING"),
    confirmed: count("CONFIRMED"),
    seated: count("SEATED"),
    noShow: count("NO_SHOW"),
    now: active.filter((reservation) => {
      const diff = minutesUntil(reservation.startsAt);
      return diff <= 15 && diff >= -20;
    }).length,
  };
}

function getWaitlistMetrics(waitlist: WaitlistEntry[]) {
  const active = waitlist.filter((entry) =>
    WAITLIST_ACTIVE_STATUSES.includes(entry.status),
  );
  const waits = active.map((entry) => minutesSince(entry.createdAt));
  return {
    active: active.length,
    called: active.filter((entry) => entry.status === "CALLED").length,
    oldest: waits.length ? Math.max(...waits) : 0,
    avg: waits.length
      ? Math.round(waits.reduce((sum, value) => sum + value, 0) / waits.length)
      : 0,
  };
}

function getTableMetrics(tables: RestaurantTable[]) {
  const freeTables = tables.filter((table) => table.status === "AVAILABLE");
  return {
    total: tables.length,
    free: freeTables.length,
    occupied: tables.filter((table) => table.status === "OCCUPIED").length,
    blocked: tables.filter((table) => table.status === "BLOCKED").length,
    dirty: tables.filter((table) => table.status === "DIRTY").length,
    bestFreeSeats: freeTables.length
      ? Math.max(...freeTables.map((table) => table.capacity))
      : 0,
  };
}

function buildOperationalActions(
  reservations: Reservation[],
  waitlist: WaitlistEntry[],
  freeTables: number,
  t: (key: string, values?: Record<string, unknown>) => string,
) {
  const actions: Array<{
    key: string;
    priority: Priority;
    title: string;
    description: string;
    target?: Selection;
  }> = [];
  const activeReservations = reservations.filter((reservation) =>
    RESERVATION_ACTIVE_STATUSES.includes(reservation.status),
  );
  const overdue = activeReservations.filter(
    (reservation) => minutesUntil(reservation.startsAt) < -20,
  );
  const arriving = activeReservations.filter((reservation) => {
    const diff = minutesUntil(reservation.startsAt);
    return diff <= 15 && diff >= -20;
  });
  const pending = reservations.filter(
    (reservation) => reservation.status === "PENDING",
  );
  const activeWaitlist = waitlist.filter((entry) =>
    WAITLIST_ACTIVE_STATUSES.includes(entry.status),
  );
  const waitingTooLong = activeWaitlist.filter((entry) => {
    const waited = minutesSince(entry.createdAt);
    return entry.quotedWaitMinutes != null
      ? waited > entry.quotedWaitMinutes
      : waited >= 25;
  });

  if (overdue.length > 0) {
    actions.push({
      key: "overdue-reservations",
      priority: "high",
      title: t("reservations.actions.overdueTitle", { count: overdue.length }),
      description: t("reservations.actions.overdueDescription"),
      target: { kind: "reservation", id: overdue[0].id },
    });
  }
  if (freeTables > 0 && activeWaitlist.length > 0) {
    actions.push({
      key: "waitlist-can-seat",
      priority: "high",
      title: t("reservations.actions.waitlistFreeTitle", {
        count: activeWaitlist.length,
      }),
      description: t("reservations.actions.waitlistFreeDescription"),
      target: { kind: "waitlist", id: activeWaitlist[0].id },
    });
  }
  if (arriving.length > 0) {
    actions.push({
      key: "arriving-now",
      priority: "medium",
      title: t("reservations.actions.arrivingTitle", { count: arriving.length }),
      description: t("reservations.actions.arrivingDescription"),
      target: { kind: "reservation", id: arriving[0].id },
    });
  }
  if (waitingTooLong.length > 0) {
    actions.push({
      key: "waitlist-late",
      priority: "medium",
      title: t("reservations.actions.waitingTooLongTitle", {
        count: waitingTooLong.length,
      }),
      description: t("reservations.actions.waitingTooLongDescription"),
      target: { kind: "waitlist", id: waitingTooLong[0].id },
    });
  }
  if (pending.length > 0) {
    actions.push({
      key: "pending-confirm",
      priority: "low",
      title: t("reservations.actions.pendingTitle", { count: pending.length }),
      description: t("reservations.actions.pendingDescription"),
      target: { kind: "reservation", id: pending[0].id },
    });
  }

  if (actions.length === 0) {
    actions.push({
      key: "all-clear",
      priority: "low",
      title: t("reservations.actions.allClearTitle"),
      description: t("reservations.actions.allClearDescription"),
    });
  }

  return actions.slice(0, 5);
}

function matchesReservation(reservation: Reservation, search: string) {
  const term = normalize(search);
  if (!term) return true;
  return [
    reservation.name,
    reservation.phone,
    reservation.notes,
    reservation.table?.code,
    reservation.table?.name,
  ].some((value) => normalize(value).includes(term));
}

function matchesWaitlist(entry: WaitlistEntry, search: string) {
  const term = normalize(search);
  if (!term) return true;
  return [entry.name, entry.phone, entry.notes].some((value) =>
    normalize(value).includes(term),
  );
}

function sortReservations(a: Reservation, b: Reservation) {
  return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
}

function sortWaitlist(a: WaitlistEntry, b: WaitlistEntry) {
  const activeA = WAITLIST_ACTIVE_STATUSES.includes(a.status) ? 0 : 1;
  const activeB = WAITLIST_ACTIVE_STATUSES.includes(b.status) ? 0 : 1;
  if (activeA !== activeB) return activeA - activeB;
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

function reservationTiming(reservation: Reservation) {
  if (reservation.status === "SEATED") {
    return {
      label: "Cliente sentado",
      short: "sentada",
      priority: "low" as Priority,
    };
  }
  if (reservation.status === "CANCELLED") {
    return {
      label: "Reserva cancelada",
      short: "cancelada",
      priority: "low" as Priority,
    };
  }
  if (reservation.status === "NO_SHOW") {
    return {
      label: "Marcada como no-show",
      short: "no-show",
      priority: "low" as Priority,
    };
  }

  const diff = minutesUntil(reservation.startsAt);
  if (diff < -20) {
    return {
      label: `${Math.abs(diff)} min atrasada`,
      short: "atraso",
      priority: "high" as Priority,
    };
  }
  if (diff < 0) {
    return {
      label: "Chegada agora",
      short: "agora",
      priority: "medium" as Priority,
    };
  }
  if (diff <= 15) {
    return {
      label: `Chega em ${diff} min`,
      short: `${diff} min`,
      priority: "medium" as Priority,
    };
  }
  if (diff <= 60) {
    return {
      label: `Chega em ${diff} min`,
      short: `${diff} min`,
      priority: "low" as Priority,
    };
  }
  return {
    label: formatDateTime(reservation.startsAt),
    short: "agenda",
    priority: "low" as Priority,
  };
}

function waitlistPriority(entry: WaitlistEntry): Priority {
  if (!WAITLIST_ACTIVE_STATUSES.includes(entry.status)) return "low";
  const waited = minutesSince(entry.createdAt);
  if (entry.quotedWaitMinutes != null && waited > entry.quotedWaitMinutes) {
    return "high";
  }
  if (waited >= 25) return "high";
  if (waited >= 12 || entry.status === "CALLED") return "medium";
  return "low";
}

function getFormTableOptions(
  reservation: Reservation | undefined,
  suggestions: TableSuggestion[],
) {
  const options = suggestions.map((table) => ({
    id: table.id,
    label: `${table.name ?? `Mesa ${table.code}`} · ${table.capacity} lugares${
      table.area ? ` · ${table.area}` : ""
    }`,
  }));
  if (
    reservation?.table &&
    !options.some((table) => table.id === reservation.table?.id)
  ) {
    options.unshift({
      id: reservation.table.id,
      label: `${reservation.table.name ?? `Mesa ${reservation.table.code}`} · ${
        reservation.table.capacity
      } lugares · atual`,
    });
  }
  return options;
}

function reservationDuration(reservation: Reservation) {
  if (!reservation.endsAt) return 90;
  const start = new Date(reservation.startsAt).getTime();
  const end = new Date(reservation.endsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    return 90;
  return Math.max(15, Math.round((end - start) / 60_000));
}

function reservationActionMessage(kind: ReservationActionKind) {
  if (kind === "confirm") return "Reserva confirmada.";
  if (kind === "cancel") return "Reserva cancelada.";
  return "Reserva marcada como no-show.";
}

function waitlistActionMessage(kind: WaitlistActionKind) {
  if (kind === "call") return "Cliente chamado.";
  if (kind === "cancel") return "Entrada removida da fila.";
  return "Entrada marcada como no-show.";
}

function priorityLabel(priority: Priority) {
  if (priority === "high") return "Alta";
  if (priority === "medium") return "Media";
  return "Baixa";
}

function todayLocal() {
  return currentBranchDateKey();
}

function addDaysLocal(value: string, days: number) {
  return addCalendarDays(value, days);
}

function minutesSince(value: string) {
  return Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60_000),
  );
}

function minutesUntil(value: string) {
  return Math.round((new Date(value).getTime() - Date.now()) / 60_000);
}

function formatTime(value: string) {
  return fmtTime(value);
}

function formatDateTime(value: string) {
  return fmtDateTime(value);
}

function toDateInputValue(value: string) {
  return branchDateInputValue(value);
}

function toTimeInputValue(value: string) {
  return branchTimeInputValue(value);
}

function createLocalIso(date: string, time: string) {
  return branchLocalDateTimeToInstant(date, time || "00:00").toISOString();
}

function normalize(value?: string | null) {
  return (value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function errorMessage(error: unknown) {
  return operatorErrorMessage(
    error,
    i18nTranslate(i18n),
    i18n.t("reservations.errors.unexpected"),
  );
}
