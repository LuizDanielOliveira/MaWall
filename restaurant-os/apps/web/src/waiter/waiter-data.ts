import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth/auth-context";
import {
  api,
  type AuthUser,
  type Bill,
  type RestaurantTable,
  type TableStatus,
} from "../lib/api";
import { formatCurrency, minutesSince } from "../ui/formatters";
import i18n from "../i18n";

/** Garcom "puro": tem o papel de garcom e nao e dono/gerente. */
export function isWaiterOnly(user: AuthUser | null): boolean {
  if (!user) return false;
  const roles = user.roles ?? [];
  const waiterRoles = ["waiter", "garcom"];
  const managerial = ["owner", "manager", "admin"];
  return (
    roles.some((role) => waiterRoles.includes(role)) &&
    !roles.some((role) => managerial.includes(role))
  );
}

/** Permissao minima para operar o salao pelo app. */
export function canUseWaiterApp(user: AuthUser | null): boolean {
  const perms = user?.permissions ?? [];
  return perms.includes("table.view");
}

export type WaiterTone =
  | "available"
  | "occupied"
  | "production"
  | "payment"
  | "attention"
  | "dirty"
  | "blocked";

export function tableStatusInfo(status: TableStatus): {
  label: string;
  tone: WaiterTone;
} {
  switch (status) {
    case "AVAILABLE":
      return { label: i18n.t("waiter.status.available"), tone: "available" };
    case "OCCUPIED":
      return { label: i18n.t("waiter.status.occupied"), tone: "occupied" };
    case "ORDER_IN_PROGRESS":
      return { label: i18n.t("waiter.status.production"), tone: "production" };
    case "WAITING_SERVICE":
      return { label: i18n.t("waiter.status.calling"), tone: "attention" };
    case "WAITING_PAYMENT":
      return { label: i18n.t("waiter.status.payment"), tone: "payment" };
    case "DIRTY":
      return { label: i18n.t("waiter.status.dirty"), tone: "dirty" };
    case "BLOCKED":
      return { label: i18n.t("waiter.status.blocked"), tone: "blocked" };
    default:
      return { label: status, tone: "occupied" };
  }
}

export function openSessionOf(table: RestaurantTable) {
  return table.sessions?.find((s) => s.status === "OPEN") ?? null;
}

export function tableTotalCents(table: RestaurantTable): number {
  return openSessionOf(table)?.bill?.totalCents ?? 0;
}

export function billRemainingCents(bill: Pick<Bill, "totalCents" | "paidCents"> | null | undefined) {
  if (!bill) return 0;
  return Math.max(0, bill.totalCents - bill.paidCents);
}

/** Ha itens em producao (ticket aberto/preparando) na mesa? */
export function tableHasPendingProduction(table: RestaurantTable): boolean {
  const session = openSessionOf(table);
  if (!session?.orders) return false;
  return session.orders.some((order) =>
    (order.kitchenTickets ?? []).some(
      (t) => t.status === "OPEN" || t.status === "IN_PREPARATION",
    ),
  );
}

export function tableBelongsToWaiter(table: RestaurantTable, waiterId?: string | null): boolean {
  if (!waiterId) return false;
  return openSessionOf(table)?.waiterId === waiterId;
}

export type WaiterPriorityKind = "call" | "ready" | "payment" | "draft" | "overdue";
export type WaiterPriority = {
  kind: WaiterPriorityKind;
  tableId: string;
  tableCode: string;
  title: string;
  detail: string;
  severity: 1 | 2 | 3;
};

export function prioritiesFromTables(tables: RestaurantTable[], waiterId?: string | null, ownOnly = false): WaiterPriority[] {
  const rows: WaiterPriority[] = [];
  for (const table of tables) {
    const session = openSessionOf(table);
    if (ownOnly && session?.waiterId !== waiterId) continue;
    if (table.status === "WAITING_SERVICE") {
      rows.push({ kind: "call", tableId: table.id, tableCode: table.code, title: i18n.t("waiter.priorities.callTitle", { code: table.code }), detail: i18n.t("waiter.priorities.callDetail"), severity: 3 });
    }
    if (table.status === "WAITING_PAYMENT") {
      rows.push({ kind: "payment", tableId: table.id, tableCode: table.code, title: i18n.t("waiter.priorities.paymentTitle", { code: table.code }), detail: i18n.t("waiter.priorities.paymentDetail", { amount: money(tableTotalCents(table)) }), severity: 3 });
    }
    for (const order of session?.orders ?? []) {
      if (order.status === "READY" || order.status === "PARTIALLY_READY") {
        const quantity = (order.items ?? []).filter((item) => item.status === "READY").reduce((sum, item) => sum + item.quantity, 0);
        rows.push({ kind: "ready", tableId: table.id, tableCode: table.code, title: i18n.t("waiter.priorities.readyTitle", { code: table.code }), detail: quantity > 0 ? i18n.t("waiter.detail.readyBanner", { count: quantity }) : i18n.t("waiter.priorities.readyDetail"), severity: 3 });
      }
      if (order.status === "DRAFT") {
        rows.push({ kind: "draft", tableId: table.id, tableCode: table.code, title: i18n.t("waiter.priorities.draftTitle", { code: table.code }), detail: i18n.t("waiter.priorities.draftDetail"), severity: 2 });
      }
    }
    if (session && minutesSince(session.openedAt) >= 120) {
      rows.push({ kind: "overdue", tableId: table.id, tableCode: table.code, title: i18n.t("waiter.priorities.overdueTitle", { code: table.code }), detail: i18n.t("waiter.priorities.overdueDetail", { elapsed: elapsedLabel(session.openedAt) }), severity: 1 });
    }
  }
  return rows.sort((a, b) => b.severity - a.severity || a.tableCode.localeCompare(b.tableCode, i18n.language || "pt-BR", { numeric: true }));
}

export const money = formatCurrency;

export function elapsedLabel(iso?: string | null): string {
  if (!iso) return "—";
  const min = minutesSince(iso);
  if (min < 1) return i18n.t("ui.time.now");
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/** Lista de mesas — mesma query key do dashboard, entao o realtime atualiza. */
export function useWaiterTables() {
  const { token } = useAuth();
  return useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token ?? ""),
    enabled: Boolean(token),
  });
}

/** Detalhe da sessao (inclui pedidos + conta). Key compartilhada com o dashboard. */
export function useSessionDetail(sessionId: string | null | undefined) {
  const { token } = useAuth();
  return useQuery({
    queryKey: ["table-session-detail", sessionId],
    queryFn: () => api.tableSession(token ?? "", sessionId as string),
    enabled: Boolean(token && sessionId),
  });
}

/** Conta por sessao. Usa a rota canonica /bills/session/:id. */
export function useBillBySession(sessionId: string | null | undefined) {
  const { token } = useAuth();
  return useQuery({
    queryKey: ["bill", "session", sessionId],
    queryFn: () => api.billBySession(token ?? "", sessionId as string),
    enabled: Boolean(token && sessionId),
  });
}
