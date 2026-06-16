import { useMemo, useState } from "react";
import { Search, Users, Clock } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { RestaurantTable, TableStatus } from "../../lib/api";
import {
  elapsedLabel,
  money,
  openSessionOf,
  tableStatusInfo,
  tableTotalCents,
  useWaiterTables,
} from "../waiter-data";

type Filter =
  | "all"
  | "free"
  | "busy"
  | "production"
  | "bill"
  | "cleaning"
  | "blocked";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Todas" },
  { id: "free", label: "Livres" },
  { id: "busy", label: "Ocupadas" },
  { id: "production", label: "Produção" },
  { id: "bill", label: "Conta" },
  { id: "cleaning", label: "Limpeza" },
  { id: "blocked", label: "Bloqueadas" },
];

function matchesFilter(status: TableStatus, filter: Filter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "free":
      return status === "AVAILABLE";
    case "busy":
      return status === "OCCUPIED";
    case "production":
      return status === "ORDER_IN_PROGRESS";
    case "bill":
      return status === "WAITING_PAYMENT";
    case "cleaning":
      return status === "DIRTY";
    case "blocked":
      return status === "BLOCKED";
  }
}

function primaryActionLabel(status: TableStatus): string {
  if (status === "AVAILABLE") return "Abrir mesa";
  if (status === "WAITING_PAYMENT") return "Receber";
  if (status === "DIRTY") return "Mesa limpa";
  if (status === "BLOCKED") return "Desbloquear";
  if (status === "ORDER_IN_PROGRESS") return "Acompanhar";
  return "Atender";
}

function formatTime(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusLine(table: RestaurantTable): string {
  const session = openSessionOf(table);
  if (session) {
    const arrivedAt = formatTime(session.openedAt);
    return arrivedAt ? `Chegou ${arrivedAt}` : "Atendimento aberto";
  }

  if (table.status === "DIRTY") return "Aguardando limpeza";
  if (table.status === "BLOCKED") return "Fora de uso";
  return "Livre para atendimento";
}

function TableCard({ table }: { table: RestaurantTable }) {
  const navigate = useNavigate();
  const info = tableStatusInfo(table.status);
  const session = openSessionOf(table);
  const total = tableTotalCents(table);

  return (
    <button
      type="button"
      className={`wt-card wt-card-${info.tone}`}
      onClick={() => navigate(`/tables/${table.id}`)}
    >
      <div className="wt-card-top">
        <strong className="wt-card-code">Mesa {table.code}</strong>
        <span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span>
      </div>

      <div className="wt-card-meta">
        {session ? (
          <>
            <span>
              <Users size={14} /> {session.partySize ?? "—"}
            </span>
            <span>
              <Clock size={14} /> {elapsedLabel(session.openedAt)}
            </span>
          </>
        ) : (
          <span>
            <Users size={14} /> {table.capacity} lugares
          </span>
        )}
      </div>

      <span className="wt-card-statusline">{statusLine(table)}</span>

      <div className="wt-card-bottom">
        <span className="wt-card-total">
          {total > 0 ? money(total) : "—"}
        </span>
        <span className="wt-card-action">{primaryActionLabel(table.status)}</span>
      </div>
    </button>
  );
}

export function WaiterTables() {
  const { data: tables, isLoading, isError } = useWaiterTables();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  const pulse = useMemo(() => {
    const list = tables ?? [];
    return {
      open: list.filter((table) => Boolean(openSessionOf(table))).length,
      payment: list.filter((table) => table.status === "WAITING_PAYMENT").length,
      dirty: list.filter((table) => table.status === "DIRTY").length,
    };
  }, [tables]);

  const visible = useMemo(() => {
    const list = tables ?? [];
    const term = search.trim().toLowerCase();
    return [...list]
      .filter((t) => matchesFilter(t.status, filter))
      .filter(
        (t) =>
          !term ||
          t.code.toLowerCase().includes(term) ||
          (t.name ?? "").toLowerCase().includes(term),
      )
      .sort((a, b) =>
        a.code.localeCompare(b.code, "pt-BR", { numeric: true }),
      );
  }, [tables, filter, search]);

  return (
    <div className="wt-page">
      <section className="wt-shift-card">
        <span>Salão mobile</span>
        <strong>{pulse.open} mesa(s) em atendimento</strong>
        <small>Toque em uma mesa para agir sem sair do fluxo.</small>
      </section>

      <div className="wt-metrics">
        <div>
          <span>Conta</span>
          <strong>{pulse.payment}</strong>
        </div>
        <div>
          <span>Limpeza</span>
          <strong>{pulse.dirty}</strong>
        </div>
        <div>
          <span>Total</span>
          <strong>{tables?.length ?? 0}</strong>
        </div>
      </div>

      <div className="wt-search">
        <Search size={18} />
        <input
          inputMode="search"
          placeholder="Buscar mesa..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="wt-chips">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`wt-chip ${filter === f.id ? "is-active" : ""}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {isLoading && <div className="wt-empty">Carregando mesas...</div>}
      {isError && <div className="wt-empty">Não foi possível carregar.</div>}
      {!isLoading && !isError && visible.length === 0 && (
        <div className="wt-empty">Nenhuma mesa neste filtro.</div>
      )}

      <div className="wt-cards">
        {visible.map((table) => (
          <TableCard key={table.id} table={table} />
        ))}
      </div>
    </div>
  );
}
