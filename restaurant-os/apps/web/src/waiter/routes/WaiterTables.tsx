import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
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

const FILTERS: { id: Filter; labelKey: string }[] = [
  { id: "mine", labelKey: "waiter.tables.filters.mine" },
  { id: "attention", labelKey: "waiter.tables.filters.attention" },
  { id: "all", labelKey: "waiter.tables.filters.all" },
  { id: "free", labelKey: "waiter.tables.filters.free" },
  { id: "busy", labelKey: "waiter.tables.filters.busy" },
  { id: "production", labelKey: "waiter.tables.filters.production" },
  { id: "bill", labelKey: "waiter.tables.filters.bill" },
  { id: "cleaning", labelKey: "waiter.tables.filters.cleaning" },
  { id: "blocked", labelKey: "waiter.tables.filters.blocked" },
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

function primaryActionKey(status: TableStatus): string {
  if (status === "AVAILABLE") return "waiter.tables.action.open";
  if (status === "WAITING_PAYMENT") return "waiter.tables.action.receive";
  if (status === "DIRTY") return "waiter.tables.action.clean";
  if (status === "BLOCKED") return "waiter.tables.action.unblock";
  if (status === "ORDER_IN_PROGRESS") return "waiter.tables.action.follow";
  return "waiter.tables.action.serve";
}

function formatTime(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return fmtTime(iso);
}

function TableCard({ table, owned, priorities }: { table: RestaurantTable; owned: boolean; priorities: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const info = tableStatusInfo(table.status);
  const session = openSessionOf(table);
  const total = tableTotalCents(table);

  const statusLine = (() => {
    if (session) {
      const arrivedAt = formatTime(session.openedAt);
      return arrivedAt
        ? t("waiter.tables.statusLine.arrived", { time: arrivedAt })
        : t("waiter.tables.statusLine.open");
    }
    if (table.status === "DIRTY") return t("waiter.tables.statusLine.awaitingCleaning");
    if (table.status === "BLOCKED") return t("waiter.tables.statusLine.outOfUse");
    return t("waiter.tables.statusLine.free");
  })();

  return (
    <button
      type="button"
      className={`wt-card wt-card-${info.tone}`}
      onClick={() => navigate(`/tables/${table.id}`)}
    >
      <div className="wt-card-top">
        <strong className="wt-card-code">{t("waiter.common.table", { code: table.code })}</strong>
        <div className="wt-card-badges">{owned && <span className="wt-owner-badge">{t("waiter.tables.ownerBadge")}</span>}<span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span></div>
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
            <Users size={14} /> {t("waiter.common.seats", { count: table.capacity })}
          </span>
        )}
      </div>

      <span className="wt-card-statusline">{statusLine}</span>
      {priorities > 0 && <span className="wt-card-priority"><Zap size={12} /> {t("waiter.tables.pendingActions", { count: priorities })}</span>}

      <div className="wt-card-bottom">
        <span className="wt-card-total">
          {total > 0 ? money(total) : "—"}
        </span>
        <span className="wt-card-action">{t(primaryActionKey(table.status))}</span>
      </div>
    </button>
  );
}

export function WaiterTables() {
  const { t } = useTranslation();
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
        <div><span>{t("waiter.tables.headerKicker")}</span><h1>{t("waiter.tables.headerTitle")}</h1><small>{priorities.length ? t("waiter.tables.headerPending", { count: priorities.length }) : t("waiter.tables.headerCalm")}</small></div>
        <div className="wt-shift-orbit" aria-hidden="true"><Sparkles size={22} /><i /><i /><i /></div>
      </section>

      <div className="wt-metrics wt-metrics-command">
        <div><Users size={16} /><span>{t("waiter.tables.metricMine")}</span><strong>{pulse.mine}</strong><small>{t("waiter.tables.metricMineDetail", { count: pulse.open })}</small></div>
        <div className={pulse.calls ? "is-alert" : ""}><AlertCircle size={16} /><span>{t("waiter.tables.metricCalls")}</span><strong>{pulse.calls}</strong><small>{t("waiter.tables.metricCallsDetail")}</small></div>
        <div className={pulse.ready ? "is-ready" : ""}><ChefHat size={16} /><span>{t("waiter.tables.metricReady")}</span><strong>{pulse.ready}</strong><small>{t("waiter.tables.metricReadyDetail")}</small></div>
        <div className={pulse.payment ? "is-payment" : ""}><CircleDollarSign size={16} /><span>{t("waiter.tables.metricBills")}</span><strong>{pulse.payment}</strong><small>{t("waiter.tables.metricBillsDetail")}</small></div>
        <div><Sparkles size={16} /><span>{t("waiter.tables.metricCleaning")}</span><strong>{pulse.dirty}</strong><small>{t("waiter.tables.metricCleaningDetail")}</small></div>
      </div>

      {priorities.length > 0 && <section className="wt-priority-rail"><header><div><Zap size={15} /><span>{t("waiter.tables.railTitle")}</span></div><small>{t("waiter.tables.railSubtitle")}</small></header><div>{priorities.slice(0, 4).map((priority) => <button key={`${priority.kind}-${priority.tableId}`} onClick={() => navigate(`/tables/${priority.tableId}`)}><i className={`tone-${priority.kind}`} /><span><strong>{priority.title}</strong><small>{priority.detail}</small></span><b>{t("waiter.tables.act")}</b></button>)}</div></section>}

      <div className="wt-search">
        <Search size={18} />
        <input
          inputMode="search"
          aria-label={t("waiter.tables.searchAria")}
          placeholder={t("waiter.tables.searchPlaceholder")}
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
            {t(f.labelKey)}
          </button>
        ))}
      </div>

      {isLoading && <div className="wt-empty">{t("waiter.tables.loading")}</div>}
      {isError && <div className="wt-empty">{t("waiter.tables.loadError")}</div>}
      {!isLoading && !isError && visible.length === 0 && (
        <div className="wt-empty">{t("waiter.tables.emptyFilter")}</div>
      )}

      <div className="wt-cards">
        {visible.map((table) => (
          <TableCard key={table.id} table={table} owned={tableBelongsToWaiter(table, user?.id)} priorities={prioritiesByTable.get(table.id) ?? 0} />
        ))}
      </div>
    </div>
  );
}
