import { DialogPresence } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  formatCurrency,
  formatDate as fmtDate,
  formatDateTime as fmtDateTime,
} from "../../ui/formatters";
import {
  CalendarDays,
  Clock,
  Mail,
  Phone,
  Pencil,
  Plus,
  ReceiptText,
  Search,
  Star,
  StickyNote,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type Customer,
  type CustomerHistory,
} from "../../lib/api";
import { realBrandId, useBrandLens } from "../../lib/brand-lens";
import { Modal } from "../../ui/components";
import { Skeleton } from "../../ui/components/Skeleton";
import {
  deriveRemoteDataState,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { RemoteDataGroup } from "../remote-data/RemoteDataGroup";
import { CustomerPrivacyActions } from "./CustomerPrivacyActions";

type CustomersCenterProps = {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  realtimeActive?: boolean;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
};

type FormState = {
  id: string | null;
  name: string;
  phone: string;
  email: string;
  birthDate: string;
  note: string;
};

const emptyForm: FormState = {
  id: null,
  name: "",
  phone: "",
  email: "",
  birthDate: "",
  note: "",
};

export function CustomersCenter({
  token,
  canView,
  canManage,
  onRemoteStateChange,
}: CustomersCenterProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateAck, setDuplicateAck] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(search.trim()), 250);
    return () => window.clearTimeout(id);
  }, [search]);

  // Dentro de uma MARCA, so quem ja pediu nela (o servidor casa pelo telefone).
  // A loja principal e o cadastro da filial inteiro, como sempre foi: recortar
  // por pedido ali esconderia quem veio de reserva, mesa ou cadastro a mao.
  const lens = useBrandLens();
  const activeBrandId = realBrandId(lens.activeBrandId);
  const listQuery = useQuery({
    queryKey: ["customers", debounced, activeBrandId ?? ""],
    queryFn: () =>
      api.customers(token as string, {
        ...(debounced ? { search: debounced } : {}),
        // Buscar procura no cadastro inteiro: ele e da filial, e quem ainda nao
        // pediu nesta marca precisa ser achado antes de virar cadastro repetido.
        ...(activeBrandId && !debounced ? { brandId: activeBrandId } : {}),
      }),
    enabled: Boolean(token && canView),
    // Cadencia garantida < staleAfterMs (5min): sem invalidacao realtime para
    // clientes, W/2 impede o stale-refetch permanente na tela parada.
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  const customers = listQuery.data ?? [];
  const listState = deriveRemoteDataState({
    signals: [listQuery],
    hasData: listQuery.data !== undefined,
    isEmpty: listQuery.data !== undefined && listQuery.data.length === 0,
    online,
    unavailable: !canView,
    staleAfterMs: 5 * 60_000,
  });

  useEffect(() => {
    if (customers.length === 0) return;
    if (!selectedId || !customers.some((c) => c.id === selectedId)) {
      setSelectedId(customers[0].id);
    }
  }, [customers, selectedId]);

  const detailQuery = useQuery({
    queryKey: ["customer-detail", selectedId],
    queryFn: () => api.customer(token as string, selectedId as string),
    enabled: Boolean(token && selectedId),
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  const historyQuery = useQuery({
    queryKey: ["customer-history", selectedId],
    queryFn: () => api.customerHistory(token as string, selectedId as string),
    enabled: Boolean(token && selectedId),
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const detailState = selectedId
    ? deriveRemoteDataState({
        signals: [detailQuery],
        hasData: detailQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 5 * 60_000,
      })
    : "ready-empty";
  const historyState = selectedId
    ? deriveRemoteDataState({
        signals: [historyQuery],
        hasData: historyQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 5 * 60_000,
      })
    : "ready-empty";
  const customerSignals = [
    listQuery,
    ...(selectedId ? [detailQuery, historyQuery] : []),
  ];
  const customersHasData =
    listQuery.data !== undefined &&
    (!selectedId ||
      (detailQuery.data !== undefined && historyQuery.data !== undefined));
  const customersState = deriveRemoteDataState({
    signals: customerSignals,
    hasData: customersHasData,
    isEmpty: customersHasData && customers.length === 0,
    online,
    unavailable: !canView,
    staleAfterMs: 5 * 60_000,
  });
  const customersUpdatedAt = oldestRemoteUpdate(customerSignals);

  useEffect(() => {
    onRemoteStateChange?.(customersState, customersUpdatedAt);
  }, [customersState, customersUpdatedAt, onRemoteStateChange]);

  function refreshCustomer(id?: string | null) {
    void queryClient.invalidateQueries({ queryKey: ["customers"] });
    if (id) {
      void queryClient.invalidateQueries({ queryKey: ["customer-detail", id] });
      void queryClient.invalidateQueries({ queryKey: ["customer-history", id] });
    }
  }

  const saveMutation = useMutation({
    mutationFn: async (state: FormState) => {
      const payload = {
        name: state.name.trim(),
        phone: state.phone.trim() || null,
        email: state.email.trim() || null,
        birthDate: state.birthDate || null,
      };
      if (state.id) {
        return api.updateCustomer(token as string, state.id, payload);
      }
      return api.createCustomer(token as string, {
        ...payload,
        note: state.note.trim() || null,
        allowDuplicate: duplicateAck,
      });
    },
    onSuccess: (customer) => {
      refreshCustomer(customer.id);
      setSelectedId(customer.id);
      // Dentro da marca, quem acabou de ser cadastrado ainda nao pediu nela:
      // sem a busca pelo nome, ele sumiria da lista na hora de ser criado.
      if (activeBrandId) setSearch(customer.name);
      setForm(null);
      setFormError(null);
      setDuplicateAck(false);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        const payload = error.payload as { message?: string } | undefined;
        setFormError(payload?.message ?? t("customers.errors.duplicate"));
        setDuplicateAck(true);
        return;
      }
      setFormError(
        operatorErrorMessage(error, t, t("customers.errors.save")),
      );
    },
  });

  const metrics = useMemo(() => {
    const now = Date.now();
    const recent = customers.filter(
      (c) =>
        c.lastVisitAt &&
        now - new Date(c.lastVisitAt).getTime() < 30 * 24 * 3600 * 1000,
    ).length;
    const closed = customers.filter(
      (c) => (c.averageTicketCents ?? 0) > 0,
    );
    const avg =
      closed.length > 0
        ? Math.round(
            closed.reduce((t, c) => t + (c.averageTicketCents ?? 0), 0) /
              closed.length,
          )
        : 0;
    return { total: customers.length, recent, avg };
  }, [customers]);

  if (!canView) {
    return (
      <div className="cc-empty-card">
        <Users size={26} />
        <strong>{t("customers.noAccessTitle")}</strong>
        <span>{t("customers.noAccessText")}</span>
      </div>
    );
  }

  function openCreate() {
    setForm({ ...emptyForm });
    setFormError(null);
    setDuplicateAck(false);
  }

  function openEdit(customer: Customer) {
    setForm({
      id: customer.id,
      name: customer.name,
      phone: customer.phone ?? "",
      email: customer.email ?? "",
      birthDate: customer.birthDate ? customer.birthDate.slice(0, 10) : "",
      note: "",
    });
    setFormError(null);
    setDuplicateAck(false);
  }

  return (
    <RemoteDataBoundary
      state={listState}
      updatedAt={listQuery.dataUpdatedAt}
      surface="customers-list"
      onRetry={() => listQuery.refetch()}
      blockInteractionWhenStale
    >
      <div className="cust-page">
      <header className="cust-head">
        <div>
          <span className="cc-kicker">
            <Users size={13} />
            {t("customers.kicker")}
          </span>
          <h2>{t("customers.title")}</h2>
          <p>
            {activeBrandId && lens.activeBrand
              ? t("customers.brandScope", { name: lens.activeBrand.name })
              : t("customers.subtitle")}
          </p>
        </div>
        {canManage && (
          <button className="cust-primary" onClick={openCreate}>
            <UserPlus size={16} />
            {t("customers.newCustomer")}
          </button>
        )}
      </header>

      <div className="cust-metrics">
        <Metric label={t("customers.metricRegistered")} value={String(metrics.total)} />
        <Metric label={t("customers.metricRecentVisit")} value={String(metrics.recent)} />
        <Metric
          label={t("customers.metricAvgTicket")}
          value={metrics.avg > 0 ? formatMoney(metrics.avg) : "—"}
        />
      </div>

      <div className="cust-body">
        <section className="cust-list-panel">
          <label className="cust-search">
            <Search size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("customers.searchPlaceholder")}
            />
          </label>

          <div className="cust-list">
            {listQuery.isLoading ? (
              <div role="status">
                <span className="ros-sr-only">{t("customers.loading")}</span>
                <div
                  aria-hidden="true"
                  style={{ display: "grid", gap: 14, padding: 10 }}
                >
                  {[64, 46, 72, 54, 66].map((width, index) => (
                    <div
                      key={index}
                      style={{ display: "flex", alignItems: "center", gap: 11 }}
                    >
                      <Skeleton width={34} height={34} radius="50%" />
                      <span style={{ flex: 1, display: "grid", gap: 6 }}>
                        <Skeleton width={`${width}%`} height={12} />
                        <Skeleton width={`${Math.max(28, width - 26)}%`} height={9} />
                      </span>
                      <Skeleton width={52} height={10} />
                    </div>
                  ))}
                </div>
              </div>
            ) : customers.length === 0 ? (
              <div className="cust-empty">
                <Users size={24} />
                <strong>{t("customers.emptyTitle")}</strong>
                <span>
                  {debounced
                    ? t("customers.emptySearchHint")
                    : t("customers.emptyCreateHint")}
                </span>
              </div>
            ) : (
              customers.map((customer) => (
                <button
                  key={customer.id}
                  className={
                    selectedId === customer.id
                      ? "cust-row is-active"
                      : "cust-row"
                  }
                  onClick={() => setSelectedId(customer.id)}
                >
                  <span className="cust-avatar">
                    {customer.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="cust-row-main">
                    <strong>{customer.name}</strong>
                    <small>
                      {customer.phone || customer.email || t("customers.noContact")}
                    </small>
                  </span>
                  <span className="cust-row-meta">
                    {customer.lastVisitAt ? (
                      <em>{formatDate(customer.lastVisitAt)}</em>
                    ) : (
                      <em className="is-faded">{t("customers.noVisit")}</em>
                    )}
                    {(customer.totalSpentCents ?? 0) > 0 && (
                      <b>{formatMoney(customer.totalSpentCents ?? 0)}</b>
                    )}
                  </span>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="cust-detail-panel">
          <RemoteDataGroup
            sources={[
              {
                state: detailState,
                updatedAt: detailQuery.dataUpdatedAt,
                surface: "customer-detail",
                onRetry: selectedId ? () => detailQuery.refetch() : undefined,
                blockInteractionWhenStale: true,
                enabled: Boolean(selectedId),
              },
              {
                state: historyState,
                updatedAt: historyQuery.dataUpdatedAt,
                surface: "customer-history",
                onRetry: selectedId ? () => historyQuery.refetch() : undefined,
                blockInteractionWhenStale: true,
                enabled: Boolean(selectedId),
              },
            ]}
          >
            {detailQuery.data ? (
              <CustomerDetail
                customer={detailQuery.data}
                history={historyQuery.data}
                canManage={canManage}
                token={token as string}
                onEdit={() => openEdit(detailQuery.data as Customer)}
                onErased={() => {
                  // A ficha aberta deixou de existir: solta a selecao antes de
                  // recarregar, senao a lista volta e a tela pede um detalhe
                  // que agora responde 404.
                  setSelectedId(null);
                  refreshCustomer(null);
                }}
                onAddNote={async (note, important) => {
                  await api.addCustomerNote(
                    token as string,
                    detailQuery.data!.id,
                    {
                      note,
                      isImportant: important,
                    },
                  );
                  refreshCustomer(detailQuery.data!.id);
                }}
              />
            ) : (
              <div className="cust-empty">
                <Users size={26} />
                <strong>{t("customers.selectTitle")}</strong>
                <span>{t("customers.selectHint")}</span>
              </div>
            )}
          </RemoteDataGroup>
        </section>
      </div>

      <DialogPresence>{form && (
        <CustomerFormDialog
          form={form}
          error={formError}
          duplicateAck={duplicateAck}
          saving={saveMutation.isPending}
          onChange={setForm}
          onClose={() => {
            setForm(null);
            setFormError(null);
            setDuplicateAck(false);
          }}
          onSubmit={() => saveMutation.mutate(form)}
        />
      )}</DialogPresence>
      </div>
    </RemoteDataBoundary>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="cust-metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function CustomerDetail({
  customer,
  history,
  canManage,
  token,
  onEdit,
  onErased,
  onAddNote,
}: {
  customer: Customer;
  history?: CustomerHistory;
  canManage: boolean;
  token: string;
  onEdit: () => void;
  onErased: () => void;
  onAddNote: (note: string, important: boolean) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [noteDraft, setNoteDraft] = useState("");
  const [important, setImportant] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  useEffect(() => {
    setNoteDraft("");
    setImportant(false);
    setNoteError(null);
  }, [customer.id]);

  async function submitNote(event: FormEvent) {
    event.preventDefault();
    if (!noteDraft.trim()) return;
    setSavingNote(true);
    setNoteError(null);
    try {
      await onAddNote(noteDraft.trim(), important);
      setNoteDraft("");
      setImportant(false);
    } catch (error) {
      // Sem este catch a falha virava unhandled rejection: o botao reabilitava,
      // o campo esvaziava e o operador ia embora achando que a nota estava
      // salva. Agora o motivo aparece e o rascunho FICA no campo para reenvio.
      setNoteError(
        operatorErrorMessage(error, t, t("customers.notes.saveError")),
      );
    } finally {
      setSavingNote(false);
    }
  }

  return (
    <>
      <div className="cust-detail-head">
        <span className="cust-avatar is-lg">
          {customer.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="cust-detail-id">
          <h2>{customer.name}</h2>
          <div className="cust-contacts">
            {customer.phone && (
              <span>
                <Phone size={13} />
                {customer.phone}
              </span>
            )}
            {customer.email && (
              <span>
                <Mail size={13} />
                {customer.email}
              </span>
            )}
            {customer.birthDate && (
              <span>
                <CalendarDays size={13} />
                {formatDate(customer.birthDate)}
              </span>
            )}
          </div>
        </div>
        {canManage && (
          <div
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
              flexWrap: "wrap",
              justifyContent: "flex-end",
            }}
          >
            <button className="cust-ghost" onClick={onEdit}>
              <Pencil size={14} />
              {t("customers.detail.edit")}
            </button>
            {/*
              Direitos do titular (LGPD art. 18), 29/08/2026. Ficam ao lado de
              "editar" porque sao a mesma familia de acao sobre a mesma pessoa —
              corrigir, exportar, eliminar — e porque um menu escondido
              transformaria um direito em pergunta de suporte.
            */}
            <CustomerPrivacyActions
              token={token}
              customerId={customer.id}
              customerName={customer.name}
              onErased={onErased}
            />
          </div>
        )}
      </div>

      <div className="cust-stats">
        <Stat label={t("customers.detail.visits")} value={String(history?.visitsCount ?? 0)} />
        <Stat
          label={t("customers.detail.totalSpent")}
          value={formatMoney(history?.totalSpentCents ?? 0)}
        />
        <Stat
          label={t("customers.metricAvgTicket")}
          value={
            history?.averageTicketCents
              ? formatMoney(history.averageTicketCents)
              : "—"
          }
        />
        <Stat
          label={t("customers.detail.lastVisit")}
          value={
            history?.lastVisitAt ? formatDate(history.lastVisitAt) : t("customers.detail.never")
          }
        />
        <Stat label={t("customers.detail.reservations")} value={String(history?.reservationsCount ?? 0)} />
        <Stat
          label={t("customers.detail.favoriteTable")}
          value={history?.favoriteTable ?? "—"}
        />
      </div>

      <div className="cust-detail-grid">
        <div className="cust-section">
          <span className="cc-kicker">
            <StickyNote size={13} />
            {t("customers.notes.kicker")}
          </span>

          {canManage && (
            <form className="cust-note-form" onSubmit={submitNote}>
              <input
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder={t("customers.notes.placeholder")}
              />
              <button
                type="button"
                className={important ? "cust-imp is-on" : "cust-imp"}
                onClick={() => setImportant((v) => !v)}
                title={t("customers.notes.markImportant")}
              >
                <Star size={15} />
              </button>
              <button type="submit" disabled={savingNote || !noteDraft.trim()}>
                <Plus size={15} />
              </button>
            </form>
          )}

          {noteError && (
            <div className="cust-form-error" role="alert">
              {noteError}
            </div>
          )}

          <div className="cust-notes">
            {(customer.notes ?? []).length === 0 ? (
              <div className="cust-muted">{t("customers.notes.empty")}</div>
            ) : (
              (customer.notes ?? []).map((note) => (
                <div
                  key={note.id}
                  className={note.isImportant ? "cust-note is-imp" : "cust-note"}
                >
                  {note.isImportant && <Star size={13} />}
                  <p>{note.note}</p>
                  <small>{formatDate(note.createdAt)}</small>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="cust-section">
          <span className="cc-kicker">
            <Clock size={13} />
            {t("customers.visits.kicker")}
          </span>
          <div className="cust-history">
            {!history || history.recentSessions.length === 0 ? (
              <div className="cust-muted">{t("customers.visits.empty")}</div>
            ) : (
              history.recentSessions.map((session) => (
                <div key={session.id} className="cust-visit">
                  <div className="cust-visit-main">
                    <strong>
                      {session.table
                        ? (session.table.name ?? t("customers.visits.table", { code: session.table.code }))
                        : t("customers.visits.session")}
                    </strong>
                    <small>
                      {formatDateTime(session.openedAt)} ·{" "}
                      {session.partySize ?? "—"} {t("customers.visits.peopleUnit")} ·{" "}
                      {t("customers.visits.orders", { count: session.ordersCount })}
                    </small>
                  </div>
                  <span className="cust-visit-value">
                    <ReceiptText size={13} />
                    {formatMoney(session.paidCents || session.totalCents)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="cust-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function CustomerFormDialog({
  form,
  error,
  duplicateAck,
  saving,
  onChange,
  onClose,
  onSubmit,
}: {
  form: FormState;
  error: string | null;
  duplicateAck: boolean;
  saving: boolean;
  onChange: (form: FormState) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();

  function field<K extends keyof FormState>(key: K, value: FormState[K]) {
    onChange({ ...form, [key]: value });
  }

  return (
    <Modal
      title={form.id ? t("customers.dialog.editTitle") : t("customers.newCustomer")}
      subtitle={t("customers.dialog.subtitle")}
      size="md"
      onClose={onClose}
      className="cust-modal cust-modal-v2"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            {t("customers.dialog.cancel")}
          </button>
          <button
            type="submit"
            form={formId}
            className="cust-primary"
            disabled={saving}
          >
            {saving
              ? t("common.saving")
              : duplicateAck
                ? t("customers.dialog.createAnyway")
                : form.id
                  ? t("customers.dialog.save")
                  : t("customers.dialog.create")}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="cust-modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
          <label>
            {t("customers.dialog.name")}
            <input
              autoFocus
              value={form.name}
              onChange={(e) => field("name", e.target.value)}
              placeholder={t("customers.dialog.namePlaceholder")}
              required
            />
          </label>

          <div className="cust-form-row">
            <label>
              {t("customers.dialog.phone")}
              <input
                value={form.phone}
                onChange={(e) => field("phone", e.target.value)}
                placeholder="(00) 00000-0000"
              />
            </label>
            <label>
              {t("customers.dialog.email")}
              <input
                type="email"
                value={form.email}
                onChange={(e) => field("email", e.target.value)}
                placeholder="cliente@email.com"
              />
            </label>
          </div>

          <label>
            {t("customers.dialog.birthDate")}
            <input
              type="date"
              value={form.birthDate}
              onChange={(e) => field("birthDate", e.target.value)}
            />
          </label>

          {!form.id && (
            <label>
              {t("customers.dialog.initialNote")}
              <input
                value={form.note}
                onChange={(e) => field("note", e.target.value)}
                placeholder={t("customers.dialog.initialNotePlaceholder")}
              />
            </label>
          )}

          {error && (
            <div className="cust-form-error" role="alert">
              {error}
              {duplicateAck && (
                <span>{t("customers.dialog.duplicateHint")}</span>
              )}
            </div>
          )}

      </form>
    </Modal>
  );
}

function formatMoney(cents: number) {
  return formatCurrency(cents);
}

function formatDate(value: string) {
  return fmtDate(value);
}

function formatDateTime(value: string) {
  return fmtDateTime(value);
}
import "../../customers.css";
