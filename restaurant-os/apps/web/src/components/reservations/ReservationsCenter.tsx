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
import { formatTime as fmtTime } from "../../ui/formatters";
import { Modal } from "../../ui/components";
import { Skeleton } from "../../ui/components/Skeleton";
import {
  ApiError,
  api,
  type OperationalAlertTarget,
  type Reservation,
  type ReservationStatus,
  type RestaurantTable,
  type TableSuggestion,
  type WaitlistEntry,
  type WaitlistStatus,
} from "../../lib/api";
import "../../customers.css";

type Props = {
  token: string | null;
  canManage: boolean;
  realtimeActive?: boolean;
  focusedEntity?: OperationalAlertTarget | null;
};

type Tab = "reservations" | "waitlist";
type ReservationFilter = "ALL" | ReservationStatus;
type WaitlistFilter = "ACTIVE" | "ALL" | WaitlistStatus;
type Selection =
  | { kind: "reservation"; id: string }
  | { kind: "waitlist"; id: string };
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

const waitlistStatus: Record<WaitlistStatus, { label: string; tone: string }> = {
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
  canManage,
  realtimeActive = false,
  focusedEntity,
}: Props) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("reservations");
  const [date, setDate] = useState(todayLocal);
  const [search, setSearch] = useState("");
  const [reservationFilter, setReservationFilter] =
    useState<ReservationFilter>("ALL");
  const [waitlistFilter, setWaitlistFilter] =
    useState<WaitlistFilter>("ACTIVE");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const reservationsQuery = useQuery({
    queryKey: ["reservations", date],
    queryFn: () => api.reservations(token as string, { date }),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const waitlistQuery = useQuery({
    queryKey: ["waitlist", date],
    queryFn: () => api.waitlist(token as string, { date }),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? false : 8_000,
  });

  const reservationAction = useMutation({
    mutationFn: ({
      id,
      kind,
    }: {
      id: string;
      kind: ReservationActionKind;
    }) => {
      if (!token) throw new Error("Sessao expirada.");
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

  const reservations = reservationsQuery.data ?? [];
  const waitlist = waitlistQuery.data ?? [];
  const tables = tablesQuery.data ?? [];

  useEffect(() => {
    if (!focusedEntity?.entityId) return;
    const isWaitlist = focusedEntity.entity === "WaitlistEntry";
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
  }, [focusedEntity, reservations, waitlist]);

  const tableMetrics = useMemo(() => getTableMetrics(tables), [tables]);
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
      ? reservations.find((reservation) => reservation.id === selection.id) ?? null
      : null;
  const selectedWaitlist =
    selection?.kind === "waitlist"
      ? waitlist.find((entry) => entry.id === selection.id) ?? null
      : null;

  const operationalActions = useMemo(
    () => buildOperationalActions(reservations, waitlist, tableMetrics.free),
    [reservations, waitlist, tableMetrics.free],
  );

  const isLoading =
    reservationsQuery.isLoading || waitlistQuery.isLoading || tablesQuery.isLoading;

  return (
    <div className="rsv-page rsv-page-pro">
      <header className="rsv-head rsv-head-pro">
        <div>
          <span className="cc-kicker">
            <CalendarClock size={13} />
            Pessoas
          </span>
          <h2>Reservas e fila</h2>
          <p>Agenda, espera, chegada e mesa conectadas ao salao em tempo real.</p>
        </div>
        {canManage && (
          <div className="rsv-head-actions">
            <button
              className="cust-ghost"
              onClick={() => setDialog({ kind: "new-waitlist" })}
            >
              <ListPlus size={16} /> Adicionar a fila
            </button>
            <button
              className="cust-primary"
              onClick={() => setDialog({ kind: "new-reservation" })}
            >
              <Plus size={16} /> Nova reserva
            </button>
          </div>
        )}
      </header>

      <div className="rsv-tabs">
        <button
          className={tab === "reservations" ? "is-active" : ""}
          onClick={() => setTab("reservations")}
        >
          <CalendarDays size={15} />
          Reservas
          <span className="rsv-tab-count">{resMetrics.active}</span>
        </button>
        <button
          className={tab === "waitlist" ? "is-active" : ""}
          onClick={() => setTab("waitlist")}
        >
          <Clock size={15} />
          Fila de espera
          <span className="rsv-tab-count">{waitMetrics.active}</span>
        </button>
      </div>

      {banner && <div className="rsv-banner">{banner}</div>}

      <section className="rsv-command">
        <label className="rsv-search">
          <Search size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por nome, telefone, mesa ou observacao"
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
          <button className="rsv-icon-btn" onClick={refresh} aria-label="Atualizar">
            <RefreshCcw size={16} />
          </button>
        </div>
      </section>

      <section className="rsv-kpi-grid">
        <Stat
          label="Reservas no dia"
          value={resMetrics.total}
          hint={`${resMetrics.active} ativas`}
        />
        <Stat
          label="Chegando agora"
          value={resMetrics.now}
          hint="Janela operacional"
          tone={resMetrics.now > 0 ? "amber" : undefined}
        />
        <Stat
          label="Fila ativa"
          value={waitMetrics.active}
          hint={
            waitMetrics.oldest > 0
              ? `Maior espera ${waitMetrics.oldest} min`
              : "Sem espera"
          }
          tone={waitMetrics.active > 0 ? "info" : undefined}
        />
        <Stat
          label="Mesas livres"
          value={tableMetrics.free}
          hint={`${tableMetrics.total} mesas cadastradas`}
          tone={tableMetrics.free > 0 ? "success" : "danger"}
        />
      </section>

      <div className="rsv-shell">
        <section className="rsv-main-panel" aria-label="Agenda e fila de reservas">
          <section className="rsv-list-panel">
            <div className="rsv-section-title">
              <div>
                <strong>
                  {tab === "reservations" ? "Agenda do dia" : "Fila operacional"}
                </strong>
                <span>
                  {tab === "reservations"
                    ? `${filteredReservations.length} reserva(s) exibida(s)`
                    : `${filteredWaitlist.length} entrada(s) exibida(s)`}
                </span>
              </div>
              {tab === "reservations" ? (
                <select
                  aria-label="Filtrar reservas por status"
                  value={reservationFilter}
                  onChange={(event) =>
                    setReservationFilter(event.target.value as ReservationFilter)
                  }
                >
                  <option value="ALL">Todos os status</option>
                  <option value="PENDING">Pendentes</option>
                  <option value="CONFIRMED">Confirmadas</option>
                  <option value="SEATED">Sentadas</option>
                  <option value="CANCELLED">Canceladas</option>
                  <option value="NO_SHOW">No-show</option>
                </select>
              ) : (
                <select
                  aria-label="Filtrar fila por status"
                  value={waitlistFilter}
                  onChange={(event) =>
                    setWaitlistFilter(event.target.value as WaitlistFilter)
                  }
                >
                  <option value="ACTIVE">Ativos</option>
                  <option value="ALL">Todos os status</option>
                  <option value="WAITING">Aguardando</option>
                  <option value="CALLED">Chamados</option>
                  <option value="SEATED">Sentados</option>
                  <option value="CANCELLED">Cancelados</option>
                  <option value="EXPIRED">No-show</option>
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
                      canManage={canManage}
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
                      canManage={canManage}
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
                <span>Agora</span>
                <strong>Prioridades reais</strong>
              </div>
              <span className="rsv-live-dot">ao vivo</span>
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
            canManage={canManage}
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
            onEditWaitlist={(entry) => setDialog({ kind: "edit-waitlist", entry })}
            onSeatReservation={(reservation) =>
              setDialog({ kind: "seat-reservation", reservation })
            }
            onSeatWaitlist={(entry) => setDialog({ kind: "seat-waitlist", entry })}
          />

          <section className="rsv-capacity-panel">
            <div className="rsv-panel-head">
              <div>
                <span>Salao</span>
                <strong>Capacidade agora</strong>
              </div>
              <Table2 size={18} />
            </div>
            <div className="rsv-capacity-grid">
              <Metric label="Livres" value={tableMetrics.free} />
              <Metric label="Ocupadas" value={tableMetrics.occupied} />
              <Metric label="Bloqueadas" value={tableMetrics.blocked} />
              <Metric label="Maiores livres" value={tableMetrics.bestFreeSeats} />
            </div>
          </section>
        </aside>
      </div>

      {dialog?.kind === "new-reservation" && (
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
      )}

      {dialog?.kind === "edit-reservation" && (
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
      )}

      {dialog?.kind === "new-waitlist" && (
        <WaitlistFormDialog
          token={token as string}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            notify("Entrada adicionada a fila.");
          }}
        />
      )}

      {dialog?.kind === "edit-waitlist" && (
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
      )}

      {dialog?.kind === "seat-reservation" && (
        <SeatDialog
          token={token as string}
          partySize={dialog.reservation.partySize}
          startsAt={dialog.reservation.startsAt}
          preselectTableId={dialog.reservation.tableId ?? null}
          title={`Sentar ${dialog.reservation.name}`}
          onClose={() => setDialog(null)}
          onSeat={async (tableId) => {
            await api.seatReservation(token as string, dialog.reservation.id, tableId);
            setDialog(null);
            refresh();
            notify("Cliente sentado e mesa aberta.");
          }}
        />
      )}

      {dialog?.kind === "seat-waitlist" && (
        <SeatDialog
          token={token as string}
          partySize={dialog.entry.partySize}
          title={`Sentar ${dialog.entry.name}`}
          requireTable
          onClose={() => setDialog(null)}
          onSeat={async (tableId) => {
            if (!tableId) return;
            await api.seatWaitlist(token as string, dialog.entry.id, tableId);
            setDialog(null);
            refresh();
            notify("Cliente da fila sentado e mesa aberta.");
          }}
        />
      )}
    </div>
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
        <div className="rsv-actions" onClick={(event) => event.stopPropagation()}>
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
  actionPending: boolean;
  freeTables: number;
  onSelect: () => void;
  onEdit: () => void;
  onSeat: () => void;
  onAction: (kind: WaitlistActionKind) => void;
}) {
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
            <span className="rsv-alert-chip is-soft">Mesa possivel</span>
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
        <div className="rsv-actions" onClick={(event) => event.stopPropagation()}>
          {entry.status === "WAITING" && (
            <button onClick={() => onAction("call")} disabled={actionPending}>
              <BellRing size={14} /> Chamar
            </button>
          )}
          <button
            className="is-primary"
            onClick={onSeat}
            disabled={actionPending}
          >
            <Users size={14} /> Sentar
          </button>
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
  canManage,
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
  canManage: boolean;
  tableMetrics: ReturnType<typeof getTableMetrics>;
  onReservationAction: (kind: ReservationActionKind, reservation: Reservation) => void;
  onWaitlistAction: (kind: WaitlistActionKind, entry: WaitlistEntry) => void;
  onEditReservation: (reservation: Reservation) => void;
  onEditWaitlist: (entry: WaitlistEntry) => void;
  onSeatReservation: (reservation: Reservation) => void;
  onSeatWaitlist: (entry: WaitlistEntry) => void;
}) {
  if (!reservation && !waitlistEntry) {
    return (
      <section className="rsv-detail-panel">
        <div className="rsv-empty-mini">
          <CheckCircle2 size={22} />
          <strong>Selecione uma pessoa</strong>
          <span>Ao clicar em uma reserva ou fila, as acoes reais aparecem aqui.</span>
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
            <span>Reserva selecionada</span>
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
            <dd>{reservation.table?.name ?? reservation.table?.code ?? "A definir"}</dd>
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
        {canManage && (
          <div className="rsv-detail-actions">
            {reservation.status === "PENDING" && (
              <button onClick={() => onReservationAction("confirm", reservation)}>
                <Check size={15} /> Confirmar
              </button>
            )}
            {active && (
              <button
                className="is-primary"
                onClick={() => onSeatReservation(reservation)}
              >
                <Users size={15} /> Sentar e abrir mesa
              </button>
            )}
            {reservation.status !== "SEATED" && (
              <button onClick={() => onEditReservation(reservation)}>
                <Edit3 size={15} /> Editar
              </button>
            )}
            {active && (
              <>
                <button onClick={() => onReservationAction("no-show", reservation)}>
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
                <Check size={15} /> Reativar como confirmada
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
          <span>Fila selecionada</span>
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
          <dt>Previsao</dt>
          <dd>{entry.quotedWaitMinutes ?? "-"} min</dd>
        </div>
        <div>
          <dt>Mesas livres</dt>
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
      {canManage && active && (
        <div className="rsv-detail-actions">
          {entry.status === "WAITING" && (
            <button onClick={() => onWaitlistAction("call", entry)}>
              <BellRing size={15} /> Chamar cliente
            </button>
          )}
          <button className="is-primary" onClick={() => onSeatWaitlist(entry)}>
            <Users size={15} /> Sentar e abrir mesa
          </button>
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
  requireTable,
  onClose,
  onSeat,
}: {
  token: string;
  partySize: number;
  startsAt?: string;
  preselectTableId?: string | null;
  title: string;
  requireTable?: boolean;
  onClose: () => void;
  onSeat: (tableId?: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string | null>(
    preselectTableId ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const suggestionsQuery = useQuery({
    queryKey: ["table-suggestions", partySize, startsAt],
    queryFn: () =>
      api.reservationTableSuggestions(token, { partySize, startsAt }),
  });

  const suggestions = suggestionsQuery.data ?? [];

  async function confirm() {
    if (requireTable && !selected) {
      setError("Escolha uma mesa.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSeat(selected ?? undefined);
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
            disabled={saving || (requireTable && !selected)}
          >
            {saving ? "Sentando..." : "Sentar e abrir mesa"}
          </button>
        </>
      }
    >
      <div className="rsv-seat-body">
          <p className="cust-muted" style={{ padding: 0, textAlign: "left" }}>
            Mesas livres e sem conflito para {partySize} pessoa(s).
          </p>
          {suggestionsQuery.isLoading ? (
            <div className="cust-muted">Buscando mesas...</div>
          ) : suggestions.length === 0 ? (
            <div className="cust-muted">
              Nenhuma mesa livre compativel agora.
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
        {error && <div className="cust-form-error" role="alert">{error}</div>}
      </div>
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
  const formId = useId();
  const [name, setName] = useState(reservation?.name ?? "");
  const [phone, setPhone] = useState(reservation?.phone ?? "");
  const [partySize, setPartySize] = useState(reservation?.partySize ?? 2);
  const [date, setDate] = useState(
    reservation?.startsAt ? toDateInputValue(reservation.startsAt) : defaultDate,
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
  const startsAt = useMemo(() => createLocalIso(date, time), [date, time]);

  const suggestionsQuery = useQuery({
    queryKey: ["table-suggestions", "form", partySize, startsAt, duration],
    queryFn: () =>
      api.reservationTableSuggestions(token, {
        partySize,
        startsAt,
        durationMinutes: duration,
      }),
    enabled: Boolean(token && date && time && partySize > 0),
  });

  const tableOptions = useMemo(
    () => getFormTableOptions(reservation, suggestionsQuery.data ?? []),
    [reservation, suggestionsQuery.data],
  );

  const save = useMutation({
    mutationFn: () => {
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
            disabled={save.isPending}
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
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label>
              Hora
              <input
                type="time"
                value={time}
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
              <select value={tableId} onChange={(event) => setTableId(event.target.value)}>
                <option value="">A definir no atendimento</option>
                {tableOptions.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.label}
                  </option>
                ))}
              </select>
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
            <span className="rsv-form-hint">Atualizando mesas sugeridas...</span>
          )}
        {error && <div className="cust-form-error" role="alert">{error}</div>}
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
            Previsao de espera (min)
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
        {error && <div className="cust-form-error" role="alert">{error}</div>}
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
      title: `${overdue.length} reserva(s) atrasada(s)`,
      description: "Confirme chegada, sente a mesa ou marque no-show.",
      target: { kind: "reservation", id: overdue[0].id },
    });
  }
  if (freeTables > 0 && activeWaitlist.length > 0) {
    actions.push({
      key: "waitlist-can-seat",
      priority: "high",
      title: `${activeWaitlist.length} grupo(s) na fila com mesa livre`,
      description: "Use Sentar para abrir a mesa e limpar a fila.",
      target: { kind: "waitlist", id: activeWaitlist[0].id },
    });
  }
  if (arriving.length > 0) {
    actions.push({
      key: "arriving-now",
      priority: "medium",
      title: `${arriving.length} chegada(s) no radar`,
      description: "Prepare a recepcao e confira mesa sugerida.",
      target: { kind: "reservation", id: arriving[0].id },
    });
  }
  if (waitingTooLong.length > 0) {
    actions.push({
      key: "waitlist-late",
      priority: "medium",
      title: `${waitingTooLong.length} espera(s) acima do previsto`,
      description: "Chame, atualize previsao ou marque no-show.",
      target: { kind: "waitlist", id: waitingTooLong[0].id },
    });
  }
  if (pending.length > 0) {
    actions.push({
      key: "pending-confirm",
      priority: "low",
      title: `${pending.length} reserva(s) pendente(s)`,
      description: "Confirme para estabilizar a agenda do salao.",
      target: { kind: "reservation", id: pending[0].id },
    });
  }

  if (actions.length === 0) {
    actions.push({
      key: "all-clear",
      priority: "low",
      title: "Operacao sob controle",
      description: "Sem atrasos, fila critica ou conflito aparente agora.",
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
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 90;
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
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function addDaysLocal(value: string, days: number) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function minutesSince(value: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000));
}

function minutesUntil(value: string) {
  return Math.round((new Date(value).getTime() - Date.now()) / 60_000);
}

function formatTime(value: string) {
  return fmtTime(value);
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function toDateInputValue(value: string) {
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function toTimeInputValue(value: string) {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes(),
  ).padStart(2, "0")}`;
}

function createLocalIso(date: string, time: string) {
  return new Date(`${date}T${time || "00:00"}`).toISOString();
}

function normalize(value?: string | null) {
  return (value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const payload = error.payload as { message?: string } | undefined;
    return payload?.message ?? error.message;
  }
  return error instanceof Error ? error.message : "Erro inesperado.";
}
