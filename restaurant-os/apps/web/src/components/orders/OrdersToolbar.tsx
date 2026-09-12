import { useState } from "react";
import { RefreshCcw, Search, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OrderOrigin, OrderStatus, RestaurantTable } from "../../lib/api";
import type {
  OrdersFilters,
  OrdersPeriod,
  OrdersSortMode,
} from "./orders.types";
import { orderStatusLabel } from "./orders.utils";

/**
 * BUSCA UNICA, ORIGEM SEGMENTADA, E O RESTO NUM POPOVER.
 *
 * Eram nove controles de mesmo peso numa grade: busca, status, origem, mesa,
 * periodo, "so atrasados", ordenacao e atualizar. Nenhum deles dizia quantos
 * pedidos havia de cada lado, e a origem — que e a pergunta que o operador
 * realmente faz no pico ("quanto do iFood esta aberto?") — era um <select>
 * como qualquer outro.
 *
 * Agora a origem e um segmentado COM CONTAGEM, e status, periodo e ordenacao
 * moram atras de "Filtros". O filtro de MESA so aparece quando a origem e Casa:
 * procurar mesa num pedido do iFood nao e uma pergunta que exista.
 */

const ORIGINS: Array<{ value: "ALL" | OrderOrigin; key: string }> = [
  { value: "ALL", key: "orders.toolbar.originAll" },
  { value: "IFOOD", key: "orders.origin.ifood" },
  { value: "PUBLIC_LINK", key: "orders.origin.storefront" },
  { value: "INTERNAL", key: "orders.origin.house" },
];

/** Quantos pedidos ATIVOS ha por origem. `null` = ainda nao medido. */
export type OrdersOriginCounts = Partial<
  Record<"ALL" | OrderOrigin, number>
> | null;

export function OrdersToolbar({
  filters,
  tables,
  refreshing,
  originCounts,
  onChange,
  onRefresh,
}: {
  filters: OrdersFilters;
  tables: RestaurantTable[];
  refreshing: boolean;
  originCounts?: OrdersOriginCounts;
  onChange: (next: Partial<OrdersFilters>) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const [filtersOpen, setFiltersOpen] = useState(false);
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

      <div
        className="orders-origin-seg"
        role="group"
        aria-label={t("orders.toolbar.filterOrigin")}
      >
        {ORIGINS.map((origin) => {
          const count = originCounts?.[origin.value];
          return (
            <button
              key={origin.value}
              type="button"
              className="orders-origin-option"
              aria-pressed={filters.origin === origin.value}
              onClick={() =>
                onChange({ origin: origin.value as OrdersFilters["origin"] })
              }
            >
              {t(origin.key)}
              {/* Sem numero medido, nenhum numero: zero seria uma afirmacao. */}
              {typeof count === "number" && (
                <span className="orders-origin-count">{count}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="orders-filters">
        <button
          type="button"
          className="orders-filters-button"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal size={15} />
          {t("orders.toolbar.filters")}
        </button>

        {filtersOpen && (
          <div className="orders-filters-popover">
            <select
              value={filters.status}
              onChange={(event) =>
                onChange({
                  status: event.target.value as OrdersFilters["status"],
                })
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

            {/* Mesa so faz pergunta quando a origem e a casa. */}
            {filters.origin === "INTERNAL" && (
              <select
                value={filters.tableId}
                onChange={(event) => onChange({ tableId: event.target.value })}
                aria-label={t("orders.toolbar.filterTable")}
              >
                <option value="ALL">{t("orders.toolbar.allTables")}</option>
                {tables.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.name ??
                      t("orders.common.table", { code: table.code })}
                  </option>
                ))}
              </select>
            )}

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

            <label className="orders-late-toggle">
              <input
                type="checkbox"
                checked={filters.lateOnly}
                onChange={(event) =>
                  onChange({ lateOnly: event.target.checked })
                }
              />
              {t("orders.toolbar.lateOnly")}
            </label>
          </div>
        )}
      </div>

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
