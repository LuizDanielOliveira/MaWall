import { AlertTriangle, CheckCircle2, ChefHat, ChevronRight, Clock3, Sparkles, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import type { OrderStatus } from "../../lib/api";
import { elapsedLabel, isWaiterOnly, openSessionOf, prioritiesFromTables, useWaiterTables } from "../waiter-data";

const PLACED: OrderStatus[] = ["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY", "DELIVERED"];
const ORDER_STATUS_KEY: Partial<Record<OrderStatus, string>> = {
  SENT: "waiter.orders.status.sent",
  IN_PREPARATION: "waiter.orders.status.preparing",
  PARTIALLY_READY: "waiter.orders.status.partiallyReady",
  READY: "waiter.orders.status.ready",
  DELIVERED: "waiter.orders.status.delivered",
};
const PRIORITY: Record<string, number> = { READY: 0, PARTIALLY_READY: 1, IN_PREPARATION: 2, SENT: 3, DELIVERED: 4 };

function badgeTone(status: OrderStatus): string {
  if (status === "READY") return "wt-st-available";
  if (status === "DELIVERED") return "wt-st-occupied";
  return "wt-st-production";
}

export function WaiterOrders() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: tables, isLoading } = useWaiterTables();
  const [view, setView] = useState<"ACTION" | "ALL">("ACTION");
  const ownOnly = isWaiterOnly(user);

  const rows = useMemo(() => {
    const out: Array<{ tableId: string; code: string; orderId: string; status: OrderStatus; items: number; createdAt: string; owned: boolean }> = [];
    for (const table of tables ?? []) {
      const session = openSessionOf(table);
      if (ownOnly && session?.waiterId !== user?.id) continue;
      for (const order of session?.orders ?? []) {
        if (!PLACED.includes(order.status)) continue;
        out.push({ tableId: table.id, code: table.code, orderId: order.id, status: order.status, items: (order.items ?? []).reduce((sum, item) => sum + item.quantity, 0), createdAt: order.createdAt, owned: session?.waiterId === user?.id });
      }
    }
    return out.sort((a, b) => (PRIORITY[a.status] ?? 9) - (PRIORITY[b.status] ?? 9) || Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }, [tables, ownOnly, user?.id]);

  const priorities = useMemo(() => prioritiesFromTables(tables ?? [], user?.id, ownOnly), [tables, user?.id, ownOnly]);
  const ready = rows.filter((row) => row.status === "READY" || row.status === "PARTIALLY_READY");
  const preparing = rows.filter((row) => row.status === "IN_PREPARATION" || row.status === "SENT");
  const visible = view === "ACTION" ? rows.filter((row) => row.status !== "DELIVERED") : rows;
  const operationalPriorities = priorities.filter((priority) => priority.kind !== "ready");

  return (
    <div className="wt-page wt-priorities-page">
      <section className="wt-priority-hero"><div><span>{t("waiter.orders.kicker")}</span><h1>{t("waiter.orders.title")}</h1><p>{t("waiter.orders.subtitle")}</p></div><div className="wt-priority-score"><Sparkles size={18} /><strong>{priorities.filter((priority) => priority.severity === 3).length}</strong><span>{t("waiter.orders.criticalActions")}</span></div></section>

      <div className="wt-priority-metrics"><div className={ready.length ? "is-ready" : ""}><CheckCircle2 size={17} /><span>{t("waiter.orders.ready")}</span><strong>{ready.length}</strong></div><div><ChefHat size={17} /><span>{t("waiter.orders.production")}</span><strong>{preparing.length}</strong></div><div className={priorities.some((priority) => priority.kind === "call") ? "is-alert" : ""}><AlertTriangle size={17} /><span>{t("waiter.orders.calls")}</span><strong>{priorities.filter((priority) => priority.kind === "call").length}</strong></div></div>

      <div className="wt-segmented"><button className={view === "ACTION" ? "is-on" : ""} onClick={() => setView("ACTION")}><Zap size={14} /> {t("waiter.orders.actionNow")}</button><button className={view === "ALL" ? "is-on" : ""} onClick={() => setView("ALL")}><Clock3 size={14} /> {t("waiter.orders.all")}</button></div>

      {isLoading && <div className="wt-empty">{t("waiter.orders.loading")}</div>}
      {!isLoading && visible.length === 0 && operationalPriorities.length === 0 && <div className="wt-calm-state"><CheckCircle2 size={25} /><strong>{t("waiter.orders.calmTitle")}</strong><span>{t("waiter.orders.calmBody")}</span></div>}

      {operationalPriorities.length > 0 && <section className="wt-secondary-priorities"><header><span>{t("waiter.orders.otherTitle")}</span><small>{t("waiter.orders.otherSubtitle")}</small></header><div>{operationalPriorities.map((priority) => <button key={`${priority.kind}-${priority.tableId}`} onClick={() => navigate(`/tables/${priority.tableId}`)}><span className={`wt-task-icon tone-${priority.kind}`}>{priority.kind === "overdue" ? <Clock3 size={17} /> : <AlertTriangle size={17} />}</span><div><strong>{priority.title}</strong><small>{priority.detail}</small></div><b>{t("waiter.orders.review")}</b></button>)}</div></section>}

      <div className="wt-order-board">
        {visible.map((row) => (
          <button key={row.orderId} type="button" className={`wt-order-task task-${row.status.toLowerCase()}`} onClick={() => navigate(`/tables/${row.tableId}`)}>
            <span className="wt-task-icon">{row.status === "READY" ? <CheckCircle2 size={19} /> : row.status === "PARTIALLY_READY" ? <Zap size={19} /> : <ChefHat size={19} />}</span>
            <div className="wt-listrow-main"><span>{row.owned ? t("waiter.orders.mine") : t("waiter.orders.floor")} · {t("waiter.orders.ago", { elapsed: elapsedLabel(row.createdAt) })}</span><strong>{t("waiter.common.table", { code: row.code })}</strong><small>{t("waiter.common.items", { count: row.items })}</small></div>
            <span className={`wt-badge ${badgeTone(row.status)}`}>{ORDER_STATUS_KEY[row.status] ? t(ORDER_STATUS_KEY[row.status] as string) : row.status}</span>
            <ChevronRight size={18} className="wt-listrow-chev" />
          </button>
        ))}
      </div>
    </div>
  );
}
