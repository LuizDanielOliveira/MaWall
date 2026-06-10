import { RefreshCcw, Search } from "lucide-react";
import type { OrderStatus, RestaurantTable } from "../../lib/api";
import type {
  OrdersFilters,
  OrdersPeriod,
  OrdersSortMode,
} from "./orders.types";
import { orderStatusLabel } from "./orders.utils";

export function OrdersToolbar({
  filters,
  tables,
  refreshing,
  onChange,
  onRefresh,
}: {
  filters: OrdersFilters;
  tables: RestaurantTable[];
  refreshing: boolean;
  onChange: (next: Partial<OrdersFilters>) => void;
  onRefresh: () => void;
}) {
  const statuses: Array<"ALL" | OrderStatus> = [
    "ALL",
    "DRAFT",
    "SENT",
    "IN_PREPARATION",
    "PARTIALLY_READY",
    "READY",
    "DELIVERED",
    "CANCELLED",
  ];

  return (
    <div className="orders-toolbar">
      <label className="orders-search">
        <Search size={17} />
        <input
          value={filters.search}
          onChange={(event) => onChange({ search: event.target.value })}
          placeholder="Buscar mesa, produto ou código"
        />
      </label>

      <select
        value={filters.status}
        onChange={(event) =>
          onChange({ status: event.target.value as OrdersFilters["status"] })
        }
        aria-label="Filtrar por status"
      >
        {statuses.map((status) => (
          <option key={status} value={status}>
            {status === "ALL" ? "Todos os status" : orderStatusLabel[status]}
          </option>
        ))}
      </select>

      <select
        value={filters.tableId}
        onChange={(event) => onChange({ tableId: event.target.value })}
        aria-label="Filtrar por mesa"
      >
        <option value="ALL">Todas as mesas</option>
        {tables.map((table) => (
          <option key={table.id} value={table.id}>
            {table.name ?? `Mesa ${table.code}`}
          </option>
        ))}
      </select>

      <select
        value={filters.period}
        onChange={(event) =>
          onChange({ period: event.target.value as OrdersPeriod })
        }
        aria-label="Filtrar por período"
      >
        <option value="today">Hoje</option>
        <option value="24h">Últimas 24h</option>
        <option value="7d">Últimos 7 dias</option>
      </select>

      <label className="orders-late-toggle">
        <input
          type="checkbox"
          checked={filters.lateOnly}
          onChange={(event) => onChange({ lateOnly: event.target.checked })}
        />
        Só atrasados
      </label>

      <select
        value={filters.sort}
        onChange={(event) =>
          onChange({ sort: event.target.value as OrdersSortMode })
        }
        aria-label="Ordenar pedidos"
      >
        <option value="recent">Mais recentes</option>
        <option value="oldest">Mais antigos</option>
        <option value="late">Mais atrasados</option>
        <option value="table">Por mesa</option>
        <option value="status">Por status</option>
      </select>

      <button
        className="orders-refresh-button"
        onClick={onRefresh}
        disabled={refreshing}
        title="Atualizar pedidos"
        aria-label="Atualizar pedidos"
      >
        <RefreshCcw size={17} className={refreshing ? "is-spinning" : ""} />
      </button>
    </div>
  );
}
