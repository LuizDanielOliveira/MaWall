import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  api,
  type Customer,
  type CustomerHistory,
} from "../../lib/api";

type CustomersCenterProps = {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  realtimeActive?: boolean;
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
}: CustomersCenterProps) {
  const queryClient = useQueryClient();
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

  const listQuery = useQuery({
    queryKey: ["customers", debounced],
    queryFn: () =>
      api.customers(token as string, debounced ? { search: debounced } : {}),
    enabled: Boolean(token && canView),
  });

  const customers = listQuery.data ?? [];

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
  });

  const historyQuery = useQuery({
    queryKey: ["customer-history", selectedId],
    queryFn: () => api.customerHistory(token as string, selectedId as string),
    enabled: Boolean(token && selectedId),
  });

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
      setForm(null);
      setFormError(null);
      setDuplicateAck(false);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        const payload = error.payload as { message?: string } | undefined;
        setFormError(payload?.message ?? "Possível cliente duplicado.");
        setDuplicateAck(true);
        return;
      }
      setFormError(
        error instanceof Error ? error.message : "Erro ao salvar cliente.",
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
        <strong>Sem acesso aos clientes</strong>
        <span>Você não tem permissão para visualizar a base de clientes.</span>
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
    <div className="cust-page">
      <header className="cust-head">
        <div>
          <span className="cc-kicker">
            <Users size={13} />
            Pessoas
          </span>
          <h1>Clientes</h1>
          <p>Quem é o cliente, quando veio e o que prefere — tudo em um lugar.</p>
        </div>
        {canManage && (
          <button className="cust-primary" onClick={openCreate}>
            <UserPlus size={16} />
            Novo cliente
          </button>
        )}
      </header>

      <div className="cust-metrics">
        <Metric label="Cadastrados" value={String(metrics.total)} />
        <Metric label="Visita recente (30d)" value={String(metrics.recent)} />
        <Metric
          label="Ticket médio"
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
              placeholder="Buscar por nome, telefone ou email"
            />
          </label>

          <div className="cust-list">
            {listQuery.isLoading ? (
              <div className="cust-muted">Carregando clientes…</div>
            ) : customers.length === 0 ? (
              <div className="cust-empty">
                <Users size={24} />
                <strong>Nenhum cliente encontrado</strong>
                <span>
                  {debounced
                    ? "Tente outro termo de busca."
                    : "Crie clientes para acompanhar histórico, reservas e preferências."}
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
                      {customer.phone || customer.email || "Sem contato"}
                    </small>
                  </span>
                  <span className="cust-row-meta">
                    {customer.lastVisitAt ? (
                      <em>{formatDate(customer.lastVisitAt)}</em>
                    ) : (
                      <em className="is-faded">Sem visita</em>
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
          {detailQuery.data ? (
            <CustomerDetail
              customer={detailQuery.data}
              history={historyQuery.data}
              canManage={canManage}
              onEdit={() => openEdit(detailQuery.data as Customer)}
              onAddNote={async (note, important) => {
                await api.addCustomerNote(token as string, detailQuery.data!.id, {
                  note,
                  isImportant: important,
                });
                refreshCustomer(detailQuery.data!.id);
              }}
            />
          ) : (
            <div className="cust-empty">
              <Users size={26} />
              <strong>Selecione um cliente</strong>
              <span>Escolha um cliente na lista para ver o histórico.</span>
            </div>
          )}
        </section>
      </div>

      {form && (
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
      )}
    </div>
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
  onEdit,
  onAddNote,
}: {
  customer: Customer;
  history?: CustomerHistory;
  canManage: boolean;
  onEdit: () => void;
  onAddNote: (note: string, important: boolean) => Promise<void>;
}) {
  const [noteDraft, setNoteDraft] = useState("");
  const [important, setImportant] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    setNoteDraft("");
    setImportant(false);
  }, [customer.id]);

  async function submitNote(event: FormEvent) {
    event.preventDefault();
    if (!noteDraft.trim()) return;
    setSavingNote(true);
    try {
      await onAddNote(noteDraft.trim(), important);
      setNoteDraft("");
      setImportant(false);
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
          <button className="cust-ghost" onClick={onEdit}>
            <Pencil size={14} />
            Editar
          </button>
        )}
      </div>

      <div className="cust-stats">
        <Stat label="Visitas" value={String(history?.visitsCount ?? 0)} />
        <Stat
          label="Total gasto"
          value={formatMoney(history?.totalSpentCents ?? 0)}
        />
        <Stat
          label="Ticket médio"
          value={
            history?.averageTicketCents
              ? formatMoney(history.averageTicketCents)
              : "—"
          }
        />
        <Stat
          label="Última visita"
          value={
            history?.lastVisitAt ? formatDate(history.lastVisitAt) : "Nunca"
          }
        />
        <Stat label="Reservas" value={String(history?.reservationsCount ?? 0)} />
        <Stat
          label="Mesa preferida"
          value={history?.favoriteTable ?? "—"}
        />
      </div>

      <div className="cust-detail-grid">
        <div className="cust-section">
          <span className="cc-kicker">
            <StickyNote size={13} />
            Notas e preferências
          </span>

          {canManage && (
            <form className="cust-note-form" onSubmit={submitNote}>
              <input
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Ex: prefere mesa na janela, alergia a camarão…"
              />
              <button
                type="button"
                className={important ? "cust-imp is-on" : "cust-imp"}
                onClick={() => setImportant((v) => !v)}
                title="Marcar como importante"
              >
                <Star size={15} />
              </button>
              <button type="submit" disabled={savingNote || !noteDraft.trim()}>
                <Plus size={15} />
              </button>
            </form>
          )}

          <div className="cust-notes">
            {(customer.notes ?? []).length === 0 ? (
              <div className="cust-muted">Sem notas ainda.</div>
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
            Visitas recentes
          </span>
          <div className="cust-history">
            {!history || history.recentSessions.length === 0 ? (
              <div className="cust-muted">Nenhuma visita registrada.</div>
            ) : (
              history.recentSessions.map((session) => (
                <div key={session.id} className="cust-visit">
                  <div className="cust-visit-main">
                    <strong>
                      {session.table
                        ? (session.table.name ?? `Mesa ${session.table.code}`)
                        : "Sessão"}
                    </strong>
                    <small>
                      {formatDateTime(session.openedAt)} ·{" "}
                      {session.partySize ?? "—"} pessoa(s) ·{" "}
                      {session.ordersCount} pedido(s)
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
  function field<K extends keyof FormState>(key: K, value: FormState[K]) {
    onChange({ ...form, [key]: value });
  }

  return (
    <div className="cust-modal-backdrop" onMouseDown={onClose}>
      <div className="cust-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <strong>{form.id ? "Editar cliente" : "Novo cliente"}</strong>
          <button onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </header>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <label>
            Nome*
            <input
              autoFocus
              value={form.name}
              onChange={(e) => field("name", e.target.value)}
              placeholder="Nome do cliente"
              required
            />
          </label>

          <div className="cust-form-row">
            <label>
              Telefone
              <input
                value={form.phone}
                onChange={(e) => field("phone", e.target.value)}
                placeholder="(00) 00000-0000"
              />
            </label>
            <label>
              Email
              <input
                type="email"
                value={form.email}
                onChange={(e) => field("email", e.target.value)}
                placeholder="cliente@email.com"
              />
            </label>
          </div>

          <label>
            Nascimento
            <input
              type="date"
              value={form.birthDate}
              onChange={(e) => field("birthDate", e.target.value)}
            />
          </label>

          {!form.id && (
            <label>
              Nota inicial
              <input
                value={form.note}
                onChange={(e) => field("note", e.target.value)}
                placeholder="Preferência, observação… (opcional)"
              />
            </label>
          )}

          {error && (
            <div className="cust-form-error">
              {error}
              {duplicateAck && (
                <span>Clique em salvar novamente para criar mesmo assim.</span>
              )}
            </div>
          )}

          <div className="cust-modal-actions">
            <button type="button" className="cust-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="cust-primary" disabled={saving}>
              {saving
                ? "Salvando…"
                : duplicateAck
                  ? "Criar mesmo assim"
                  : form.id
                    ? "Salvar"
                    : "Criar cliente"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
