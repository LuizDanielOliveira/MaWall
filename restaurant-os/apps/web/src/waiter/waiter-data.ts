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

/** Garçom "puro": tem o papel de garçom e não é dono/gerente. */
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

/** Permissão mínima para operar o salão pelo app. */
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
      return { label: "Disponível", tone: "available" };
    case "OCCUPIED":
      return { label: "Ocupada", tone: "occupied" };
    case "ORDER_IN_PROGRESS":
      return { label: "Em produção", tone: "production" };
    case "WAITING_SERVICE":
      return { label: "Chamando", tone: "attention" };
    case "WAITING_PAYMENT":
      return { label: "Aguardando pagamento", tone: "payment" };
    case "DIRTY":
      return { label: "Suja", tone: "dirty" };
    case "BLOCKED":
      return { label: "Bloqueada", tone: "blocked" };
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

/** Há itens em produção (ticket aberto/preparando) na mesa? */
export function tableHasPendingProduction(table: RestaurantTable): boolean {
  const session = openSessionOf(table);
  if (!session?.orders) return false;
  return session.orders.some((order) =>
    (order.kitchenTickets ?? []).some(
      (t) => t.status === "OPEN" || t.status === "IN_PREPARATION",
    ),
  );
}

export const money = formatCurrency;

export function elapsedLabel(iso?: string | null): string {
  if (!iso) return "—";
  const min = minutesSince(iso);
  if (min < 1) return "agora";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/** Lista de mesas — mesma query key do dashboard, então o realtime atualiza. */
export function useWaiterTables() {
  const { token } = useAuth();
  return useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token ?? ""),
    enabled: Boolean(token),
  });
}

/** Detalhe da sessão (inclui pedidos + conta). Key compartilhada com o dashboard. */
export function useSessionDetail(sessionId: string | null | undefined) {
  const { token } = useAuth();
  return useQuery({
    queryKey: ["table-session-detail", sessionId],
    queryFn: () => api.tableSession(token ?? "", sessionId as string),
    enabled: Boolean(token && sessionId),
  });
}

/** Conta por sessão. Usa a rota canônica /bills/session/:id. */
export function useBillBySession(sessionId: string | null | undefined) {
  const { token } = useAuth();
  return useQuery({
    queryKey: ["bill", "session", sessionId],
    queryFn: () => api.billBySession(token ?? "", sessionId as string),
    enabled: Boolean(token && sessionId),
  });
}
