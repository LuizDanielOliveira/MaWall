import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  CalendarClock,
  CalendarDays,
  Check,
  Clock,
  ListPlus,
  Phone,
  Plus,
  Users,
  UserX,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  api,
  type OperationalAlertTarget,
  type Reservation,
  type ReservationStatus,
  type TableSuggestion,
  type WaitlistEntry,
  type WaitlistStatus,
} from "../../lib/api";

type Props = {
  token: string | null;
  canManage: boolean;
  realtimeActive?: boolean;
  focusedEntity?: OperationalAlertTarget | null;
};

type Tab = "reservations" | "waitlist";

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

export function ReservationsCenter({
  token,
  canManage,
  realtimeActive = false,
  focusedEntity,
}: Props) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("reservations");
  const [date, setDate] = useState(todayLocal);
  const [dialog, setDialog] = useState<
    | { kind: "new-reservation" }
    | { kind: "new-waitlist" }
    | { kind: "seat-reservation"; reservation: Reservation }
    | { kind: "seat-waitlist"; entry: WaitlistEntry }
    | null
  >(null);
  const [banner, setBanner] = useState<string | null>(null);

  const reservationsQuery = useQuery({
    queryKey: ["reservations", date],
    queryFn: () => api.reservations(token as string, { date }),
    enabled: Boolean(token && tab === "reservations"),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const waitlistQuery = useQuery({
    queryKey: ["waitlist"],
    queryFn: () => api.waitlist(token as string),
    enabled: Boolean(token && tab === "waitlist"),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["reservations"] });
    void queryClient.invalidateQueries({ queryKey: ["waitlist"] });
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({ queryKey: ["table-sessions"] });
  }

  function notify(message: string) {
    setBanner(message);
    window.setTimeout(() => setBanner(null), 4000);
  }

  const reservations = reservationsQuery.data ?? [];
  const waitlist = waitlistQuery.data ?? [];

  useEffect(() => {
    if (!focusedEntity?.entityId) return;
    const isWaitlist = focusedEntity.entity === "WaitlistEntry";
    setTab(isWaitlist ? "waitlist" : "reservations");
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

  const resMetrics = useMemo(() => {
    const count = (s: ReservationStatus) =>
      reservations.filter((r) => r.status === s).length;
    return {
      total: reservations.length,
      confirmed: count("CONFIRMED"),
      seated: count("SEATED"),
      noShow: count("NO_SHOW"),
    };
  }, [reservations]);

  const waitMetrics = useMemo(() => {
    const active = waitlist.filter(
      (w) => w.status === "WAITING" || w.status === "CALLED",
    );
    const waits = active
      .map((w) => minutesSince(w.createdAt))
      .filter((n) => Number.isFinite(n));
    const avg = waits.length
      ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length)
      : 0;
    return { waiting: active.length, avg };
  }, [waitlist]);

  return (
    <div className="rsv-page">
      <header className="rsv-head">
        <div>
          <span className="cc-kicker">
            <CalendarClock size={13} />
            Pessoas
          </span>
          <h1>Reservas e fila</h1>
          <p>Quem vai chegar, quem está esperando e onde vai sentar.</p>
        </div>
        {canManage && (
          <button
            className="cust-primary"
            onClick={() =>
              setDialog(
                tab === "reservations"
                  ? { kind: "new-reservation" }
                  : { kind: "new-waitlist" },
              )
            }
          >
            {tab === "reservations" ? (
              <>
                <Plus size={16} /> Nova reserva
              </>
            ) : (
              <>
                <ListPlus size={16} /> Nova entrada
              </>
            )}
          </button>
        )}
      </header>

      <div className="rsv-tabs">
        <button
          className={tab === "reservations" ? "is-active" : ""}
          onClick={() => setTab("reservations")}
        >
          <CalendarDays size={15} />
          Reservas
        </button>
        <button
          className={tab === "waitlist" ? "is-active" : ""}
          onClick={() => setTab("waitlist")}
        >
          <Clock size={15} />
          Fila de espera
        </button>
      </div>

      {banner && <div className="rsv-banner">{banner}</div>}

      {tab === "reservations" ? (
        <>
          <div className="rsv-bar">
            <label className="rsv-date">
              <CalendarDays size={15} />
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <div className="rsv-stats">
              <Stat label="No dia" value={resMetrics.total} />
              <Stat label="Confirmadas" value={resMetrics.confirmed} tone="info" />
              <Stat label="Sentadas" value={resMetrics.seated} tone="success" />
              <Stat label="No-show" value={resMetrics.noShow} tone="danger" />
            </div>
          </div>

          <div className="rsv-list">
            {reservationsQuery.isLoading ? (
              <div className="cust-muted">Carregando reservas…</div>
            ) : reservations.length === 0 ? (
              <Empty
                icon={<CalendarDays size={26} />}
                title="Nenhuma reserva para esta data"
                text="As reservas criadas aparecerão aqui."
              />
            ) : (
              reservations.map((reservation) => (
                <ReservationRow
                  key={reservation.id}
                  reservation={reservation}
                  focused={focusedEntity?.entityId === reservation.id}
                  canManage={canManage}
                  token={token as string}
                  onChanged={refresh}
                  onSeat={() =>
                    setDialog({ kind: "seat-reservation", reservation })
                  }
                  onNotify={notify}
                />
              ))
            )}
          </div>
        </>
      ) : (
        <>
          <div className="rsv-bar">
            <div className="rsv-stats">
              <Stat label="Aguardando" value={waitMetrics.waiting} tone="amber" />
              <Stat
                label="Tempo médio"
                value={waitMetrics.avg > 0 ? `${waitMetrics.avg} min` : "—"}
              />
            </div>
          </div>

          <div className="rsv-list">
            {waitlistQuery.isLoading ? (
              <div className="cust-muted">Carregando fila…</div>
            ) : waitlist.length === 0 ? (
              <Empty
                icon={<Clock size={26} />}
                title="Fila vazia"
                text="Clientes sem mesa disponível aparecerão aqui."
              />
            ) : (
              waitlist.map((entry) => (
                <WaitlistRow
                  key={entry.id}
                  entry={entry}
                  focused={focusedEntity?.entityId === entry.id}
                  canManage={canManage}
                  token={token as string}
                  onChanged={refresh}
                  onSeat={() => setDialog({ kind: "seat-waitlist", entry })}
                  onNotify={notify}
                />
              ))
            )}
          </div>
        </>
      )}

      {dialog?.kind === "new-reservation" && (
        <ReservationFormDialog
          token={token as string}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            notify("Reserva criada.");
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
            notify("Entrada adicionada à fila.");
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
            notify("Cliente sentado e sessão aberta.");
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
            notify("Cliente sentado e sessão aberta.");
          }}
        />
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | string;
  tone?: string;
}) {
  return (
    <div className={tone ? `rsv-stat tone-${tone}` : "rsv-stat"}>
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
  icon: React.ReactNode;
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

function ReservationRow({
  reservation,
  focused,
  canManage,
  token,
  onChanged,
  onSeat,
  onNotify,
}: {
  reservation: Reservation;
  focused: boolean;
  canManage: boolean;
  token: string;
  onChanged: () => void;
  onSeat: () => void;
  onNotify: (msg: string) => void;
}) {
  const status = reservationStatus[reservation.status];
  const action = useMutation({
    mutationFn: (kind: "confirm" | "cancel" | "no-show") =>
      kind === "confirm"
        ? api.confirmReservation(token, reservation.id)
        : kind === "cancel"
          ? api.cancelReservation(token, reservation.id)
          : api.noShowReservation(token, reservation.id),
    onSuccess: onChanged,
    onError: (e) => onNotify(errorMessage(e)),
  });

  const active =
    reservation.status === "PENDING" || reservation.status === "CONFIRMED";

  return (
    <div
      data-reservation-entity-id={reservation.id}
      className={`rsv-card${focused ? " is-operation-focus" : ""}`}
    >
      <div className="rsv-time">
        <strong>{formatTime(reservation.startsAt)}</strong>
        <small>{reservation.partySize}p</small>
      </div>
      <div className="rsv-card-main">
        <div className="rsv-card-line">
          <strong>{reservation.name}</strong>
          <span className={`rsv-pill tone-${status.tone}`}>{status.label}</span>
        </div>
        <div className="rsv-card-meta">
          {reservation.table && (
            <span>
              <Users size={12} />
              {reservation.table.name ?? `Mesa ${reservation.table.code}`}
            </span>
          )}
          {reservation.phone && (
            <span>
              <Phone size={12} />
              {reservation.phone}
            </span>
          )}
          {reservation.notes && <span className="rsv-note">{reservation.notes}</span>}
        </div>
      </div>
      {canManage && active && (
        <div className="rsv-actions">
          {reservation.status === "PENDING" && (
            <button onClick={() => action.mutate("confirm")}>
              <Check size={14} /> Confirmar
            </button>
          )}
          <button className="is-primary" onClick={onSeat}>
            <Users size={14} /> Sentar
          </button>
          <button onClick={() => action.mutate("no-show")} title="No-show">
            <UserX size={14} />
          </button>
          <button onClick={() => action.mutate("cancel")} title="Cancelar">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function WaitlistRow({
  entry,
  focused,
  canManage,
  token,
  onChanged,
  onSeat,
  onNotify,
}: {
  entry: WaitlistEntry;
  focused: boolean;
  canManage: boolean;
  token: string;
  onChanged: () => void;
  onSeat: () => void;
  onNotify: (msg: string) => void;
}) {
  const status = waitlistStatus[entry.status];
  const waited = minutesSince(entry.createdAt);
  const action = useMutation({
    mutationFn: (kind: "call" | "cancel" | "no-show") =>
      kind === "call"
        ? api.callWaitlist(token, entry.id)
        : kind === "cancel"
          ? api.cancelWaitlist(token, entry.id)
          : api.noShowWaitlist(token, entry.id),
    onSuccess: onChanged,
    onError: (e) => onNotify(errorMessage(e)),
  });

  const active = entry.status === "WAITING" || entry.status === "CALLED";

  return (
    <div
      data-reservation-entity-id={entry.id}
      className={`rsv-card${focused ? " is-operation-focus" : ""}`}
    >
      <div className="rsv-time is-wait">
        <strong>{waited}</strong>
        <small>min</small>
      </div>
      <div className="rsv-card-main">
        <div className="rsv-card-line">
          <strong>{entry.name}</strong>
          <span className={`rsv-pill tone-${status.tone}`}>{status.label}</span>
        </div>
        <div className="rsv-card-meta">
          <span>
            <Users size={12} />
            {entry.partySize} pessoa(s)
          </span>
          {entry.quotedWaitMinutes != null && (
            <span>
              <Clock size={12} />
              Previsão {entry.quotedWaitMinutes} min
            </span>
          )}
          {entry.phone && (
            <span>
              <Phone size={12} />
              {entry.phone}
            </span>
          )}
        </div>
      </div>
      {canManage && active && (
        <div className="rsv-actions">
          {entry.status === "WAITING" && (
            <button onClick={() => action.mutate("call")}>
              <BellRing size={14} /> Chamar
            </button>
          )}
          <button className="is-primary" onClick={onSeat}>
            <Users size={14} /> Sentar
          </button>
          <button onClick={() => action.mutate("no-show")} title="No-show">
            <UserX size={14} />
          </button>
          <button onClick={() => action.mutate("cancel")} title="Cancelar">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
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
    <div className="cust-modal-backdrop" onMouseDown={onClose}>
      <div className="cust-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <strong>{title}</strong>
          <button onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </header>
        <div className="rsv-seat-body">
          <p className="cust-muted" style={{ padding: 0, textAlign: "left" }}>
            Mesas compatíveis para {partySize} pessoa(s):
          </p>
          {suggestionsQuery.isLoading ? (
            <div className="cust-muted">Buscando mesas…</div>
          ) : suggestions.length === 0 ? (
            <div className="cust-muted">
              Nenhuma mesa livre compatível agora.
            </div>
          ) : (
            <div className="rsv-table-grid">
              {suggestions.map((table) => (
                <button
                  key={table.id}
                  className={
                    selected === table.id
                      ? "rsv-table-opt is-on"
                      : "rsv-table-opt"
                  }
                  onClick={() => setSelected(table.id)}
                  disabled={!table.free}
                >
                  <strong>{table.name ?? `Mesa ${table.code}`}</strong>
                  <small>{table.capacity} lugares</small>
                  <em className={table.free ? "is-free" : "is-busy"}>
                    {table.free ? "Livre" : "Ocupada"}
                  </em>
                </button>
              ))}
            </div>
          )}
          {error && <div className="cust-form-error">{error}</div>}
          <div className="cust-modal-actions">
            <button className="cust-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button
              className="cust-primary"
              onClick={confirm}
              disabled={saving}
            >
              {saving ? "Sentando…" : "Sentar e abrir mesa"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReservationFormDialog({
  token,
  onClose,
  onSaved,
}: {
  token: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [partySize, setPartySize] = useState(2);
  const [date, setDate] = useState(todayLocal);
  const [time, setTime] = useState("20:00");
  const [duration, setDuration] = useState(90);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api.createReservation(token, {
        name: name.trim(),
        phone: phone.trim() || null,
        partySize,
        startsAt: new Date(`${date}T${time}`).toISOString(),
        durationMinutes: duration,
        notes: notes.trim() || null,
      }),
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <div className="cust-modal-backdrop" onMouseDown={onClose}>
      <div className="cust-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <strong>Nova reserva</strong>
          <button onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label>
            Cliente / nome*
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome de quem reservou"
              required
            />
          </label>
          <div className="cust-form-row">
            <label>
              Telefone
              <input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
            <label>
              Pessoas
              <input
                type="number"
                min={1}
                value={partySize}
                onChange={(e) => setPartySize(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="cust-form-row">
            <label>
              Data
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              Hora
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </label>
          </div>
          <label>
            Duração (min)
            <input
              type="number"
              min={15}
              step={15}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
            />
          </label>
          <label>
            Observação
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Opcional"
            />
          </label>
          {error && <div className="cust-form-error">{error}</div>}
          <div className="cust-modal-actions">
            <button type="button" className="cust-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="submit"
              className="cust-primary"
              disabled={save.isPending}
            >
              {save.isPending ? "Salvando…" : "Criar reserva"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function WaitlistFormDialog({
  token,
  onClose,
  onSaved,
}: {
  token: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [partySize, setPartySize] = useState(2);
  const [quoted, setQuoted] = useState(20);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api.createWaitlistEntry(token, {
        name: name.trim(),
        phone: phone.trim() || null,
        partySize,
        quotedWaitMinutes: quoted,
      }),
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <div className="cust-modal-backdrop" onMouseDown={onClose}>
      <div className="cust-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <strong>Nova entrada na fila</strong>
          <button onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label>
            Cliente / nome*
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
          <div className="cust-form-row">
            <label>
              Telefone
              <input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
            <label>
              Pessoas
              <input
                type="number"
                min={1}
                value={partySize}
                onChange={(e) => setPartySize(Number(e.target.value))}
              />
            </label>
          </div>
          <label>
            Previsão de espera (min)
            <input
              type="number"
              min={0}
              step={5}
              value={quoted}
              onChange={(e) => setQuoted(Number(e.target.value))}
            />
          </label>
          {error && <div className="cust-form-error">{error}</div>}
          <div className="cust-modal-actions">
            <button type="button" className="cust-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="submit"
              className="cust-primary"
              disabled={save.isPending}
            >
              {save.isPending ? "Salvando…" : "Adicionar à fila"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function todayLocal() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function minutesSince(value: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const payload = error.payload as { message?: string } | undefined;
    return payload?.message ?? error.message;
  }
  return error instanceof Error ? error.message : "Erro inesperado.";
}
