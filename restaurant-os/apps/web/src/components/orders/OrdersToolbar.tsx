import { RefreshCcw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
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
          placeholder={t("orders.toolbar.searchPlaceholder")}
        />
      </label>

      <select
        value={filters.status}
        onChange={(event) =>
          onChange({ status: event.target.value as OrdersFilters["status"] })
        }
        aria-label={t("orders.toolbar.filterStatus")}
      >
        {statuses.map((status) => (
          <option key={status} value={status}>
            {status === "ALL"
              ? t("orders.toolbar.allStatuses")
              : orderStatusLabel(t, status)}
          </option>
        ))}
      </select>

      <select
        value={filters.origin}
        onChange={(event) =>
          onChange({ origin: event.target.value as OrdersFilters["origin"] })
        }
        aria-label={t("orders.toolbar.filterOrigin")}
      >
        <option value="ALL">{t("orders.toolbar.allOrigins")}</option>
        <option value="INTERNAL">{t("orders.origin.internal")}</option>
        <option value="PUBLIC_LINK">{t("orders.origin.publicLink")}</option>
        <option value="IFOOD">{t("orders.origin.ifood")}</option>
      </select>

      <select
        value={filters.tableId}
        onChange={(event) => onChange({ tableId: event.target.value })}
        aria-label={t("orders.toolbar.filterTable")}
      >
        <option value="ALL">{t("orders.toolbar.allTables")}</option>
        {tables.map((table) => (
          <option key={table.id} value={table.id}>
            {table.name ?? t("orders.common.table", { code: table.code })}
          </option>
        ))}
      </select>

      <select
        value={filters.period}
        onChange={(event) =>
          onChange({ period: event.target.value as OrdersPeriod })
        }
        aria-label={t("orders.toolbar.filterPeriod")}
      >
        <option value="today">{t("orders.toolbar.periodToday")}</option>
        <option value="24h">{t("orders.toolbar.period24h")}</option>
        <option value="7d">{t("orders.toolbar.period7d")}</option>
      </select>

      <label className="orders-late-toggle">
        <input
          type="checkbox"
          checked={filters.lateOnly}
          onChange={(event) => onChange({ lateOnly: event.target.checked })}
        />
        {t("orders.toolbar.lateOnly")}
      </label>

      <select
        value={filters.sort}
        onChange={(event) =>
          onChange({ sort: event.target.value as OrdersSortMode })
        }
        aria-label={t("orders.toolbar.sortOrders")}
      >
        <option value="recent">{t("orders.toolbar.sortRecent")}</option>
        <option value="oldest">{t("orders.toolbar.sortOldest")}</option>
        <option value="late">{t("orders.toolbar.sortLate")}</option>
        <option value="table">{t("orders.toolbar.sortTable")}</option>
        <option value="status">{t("orders.toolbar.sortStatus")}</option>
      </select>

      <button
        className="orders-refresh-button"
        onClick={onRefresh}
        disabled={refreshing}
        title={t("orders.toolbar.refresh")}
        aria-label={t("orders.toolbar.refresh")}
      >
        <RefreshCcw size={17} className={refreshing ? "is-spinning" : ""} />
      </button>
    </div>
  );
}
