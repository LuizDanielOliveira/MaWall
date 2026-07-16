import { useMemo, useState } from "react";
import { formatTime as fmtTime } from "../../ui/formatters";
import { AlertCircle, ChefHat, CircleDollarSign, Clock, Search, Sparkles, Users, Zap } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { RestaurantTable, TableStatus } from "../../lib/api";
import { useAuth } from "../../auth/auth-context";
import {
  elapsedLabel,
  money,
  openSessionOf,
  tableStatusInfo,
  tableTotalCents,
  useWaiterTables,
  isWaiterOnly,
  prioritiesFromTables,
  tableBelongsToWaiter,
} from "../waiter-data";

type Filter =
  | "all"
  | "mine"
  | "attention"
  | "free"
  | "busy"
  | "production"
  | "bill"
  | "cleaning"
  | "blocked";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "mine", label: "Minhas mesas" },
  { id: "attention", label: "Ação agora" },
  { id: "all", label: "Todas" },
  { id: "free", label: "Livres" },
  { id: "busy", label: "Ocupadas" },
  { id: "production", label: "Produção" },
  { id: "bill", label: "Conta" },
  { id: "cleaning", label: "Limpeza" },
  { id: "blocked", label: "Bloqueadas" },
];

function matchesFilter(table: RestaurantTable, filter: Filter, waiterId?: string | null): boolean {
  const status = table.status;
  switch (filter) {
    case "mine":
      return tableBelongsToWaiter(table, waiterId);
    case "attention":
      return status === "WAITING_SERVICE" || status === "WAITING_PAYMENT" || (openSessionOf(table)?.orders ?? []).some((order) => order.status === "READY" || order.status === "PARTIALLY_READY" || order.status === "DRAFT");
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
  return fmtTime(iso);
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

function TableCard({ table, owned, priorities }: { table: RestaurantTable; owned: boolean; priorities: number }) {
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
        <div className="wt-card-badges">{owned && <span className="wt-owner-badge">Sua mesa</span>}<span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span></div>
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
      {priorities > 0 && <span className="wt-card-priority"><Zap size={12} /> {priorities} ação(ões) pendente(s)</span>}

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
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: tables, isLoading, isError } = useWaiterTables();
  const [filter, setFilter] = useState<Filter>(() => isWaiterOnly(user) ? "mine" : "all");
  const [search, setSearch] = useState("");

  const pulse = useMemo(() => {
    const list = tables ?? [];
    return {
      open: list.filter((table) => Boolean(openSessionOf(table))).length,
      payment: list.filter((table) => table.status === "WAITING_PAYMENT").length,
      dirty: list.filter((table) => table.status === "DIRTY").length,
      calls: list.filter((table) => table.status === "WAITING_SERVICE").length,
      mine: list.filter((table) => tableBelongsToWaiter(table, user?.id)).length,
      ready: list.filter((table) => (openSessionOf(table)?.orders ?? []).some((order) => order.status === "READY" || order.status === "PARTIALLY_READY")).length,
    };
  }, [tables, user?.id]);

  const priorities = useMemo(() => prioritiesFromTables(tables ?? [], user?.id, isWaiterOnly(user)), [tables, user]);
  const prioritiesByTable = useMemo(() => priorities.reduce((map, priority) => map.set(priority.tableId, (map.get(priority.tableId) ?? 0) + 1), new Map<string, number>()), [priorities]);

  const visible = useMemo(() => {
    const list = tables ?? [];
    const term = search.trim().toLowerCase();
    return [...list]
      .filter((t) => matchesFilter(t, filter, user?.id))
      .filter(
        (t) =>
          !term ||
          t.code.toLowerCase().includes(term) ||
          (t.name ?? "").toLowerCase().includes(term),
      )
      .sort((a, b) =>
        a.code.localeCompare(b.code, "pt-BR", { numeric: true }),
      );
  }, [tables, filter, search, user?.id]);

  return (
    <div className="wt-page">
      <section className="wt-shift-card wt-shift-command">
        <div><span>Comando do salão</span><h1>Seu turno, sem perder nenhuma mesa.</h1><small>{priorities.length ? `${priorities.length} ponto(s) precisam de acompanhamento.` : "Nenhuma pendência crítica agora."}</small></div>
        <div className="wt-shift-orbit" aria-hidden="true"><Sparkles size={22} /><i /><i /><i /></div>
      </section>

      <div className="wt-metrics wt-metrics-command">
        <div><Users size={16} /><span>Minhas mesas</span><strong>{pulse.mine}</strong><small>{pulse.open} abertas no salão</small></div>
        <div className={pulse.calls ? "is-alert" : ""}><AlertCircle size={16} /><span>Chamados</span><strong>{pulse.calls}</strong><small>responder agora</small></div>
        <div className={pulse.ready ? "is-ready" : ""}><ChefHat size={16} /><span>Prontos</span><strong>{pulse.ready}</strong><small>levar para a mesa</small></div>
        <div className={pulse.payment ? "is-payment" : ""}><CircleDollarSign size={16} /><span>Contas</span><strong>{pulse.payment}</strong><small>aguardando receber</small></div>
        <div><Sparkles size={16} /><span>Limpeza</span><strong>{pulse.dirty}</strong><small>giro bloqueado</small></div>
      </div>

      {priorities.length > 0 && <section className="wt-priority-rail"><header><div><Zap size={15} /><span>Sinapse · ordem sugerida</span></div><small>evidência operacional em tempo real</small></header><div>{priorities.slice(0, 4).map((priority) => <button key={`${priority.kind}-${priority.tableId}`} onClick={() => navigate(`/tables/${priority.tableId}`)}><i className={`tone-${priority.kind}`} /><span><strong>{priority.title}</strong><small>{priority.detail}</small></span><b>Agir</b></button>)}</div></section>}

      <div className="wt-search">
        <Search size={18} />
        <input
          inputMode="search"
          aria-label="Buscar mesa"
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
          <TableCard key={table.id} table={table} owned={tableBelongsToWaiter(table, user?.id)} priorities={prioritiesByTable.get(table.id) ?? 0} />
        ))}
      </div>
    </div>
  );
}
