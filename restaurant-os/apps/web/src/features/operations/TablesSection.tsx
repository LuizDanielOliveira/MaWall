import {
  ChefHat,
  CircleDollarSign,
  Clock,
  PackageCheck,
  ReceiptText,
  Search,
  Users,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { RestaurantTable, TableStatus } from "../../lib/api";
import {
  formatMoney,
  tableStatusDescription,
  tableStatusLabel,
} from "../../pages/operational-shared";

export function TablesSection({
  tables,
  permissions,
  selectedTableId,
  onSelectTable,
  onChangeStatus,
}: {
  tables: RestaurantTable[];
  permissions: string[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<
    TableStatus | "ALL" | "ATTENTION"
  >("ALL");
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleTables = tables.filter((table) => {
    if (
      filter === "ATTENTION" &&
      !["WAITING_SERVICE", "WAITING_PAYMENT", "DIRTY"].includes(table.status)
    ) {
      return false;
    }
    if (
      filter !== "ALL" &&
      filter !== "ATTENTION" &&
      table.status !== filter
    ) {
      return false;
    }
    if (!normalizedSearch) return true;

    return (
      table.code.toLocaleLowerCase().includes(normalizedSearch) ||
      table.name?.toLocaleLowerCase().includes(normalizedSearch) ||
      table.floorArea?.name?.toLocaleLowerCase().includes(normalizedSearch)
    );
  });
  const tableGroups = [...groupTablesByArea(visibleTables, t).entries()];
  const occupiedCount = tables.filter((table) =>
    ["OCCUPIED", "WAITING_SERVICE", "ORDER_IN_PROGRESS"].includes(table.status),
  ).length;
  const actionCount = tables.filter((table) =>
    ["WAITING_SERVICE", "WAITING_PAYMENT", "DIRTY"].includes(table.status),
  ).length;
  const readyCount = tables.reduce(
    (total, table) => total + getTableDirectoryMeta(table, t).readyCount,
    0,
  );
  const availableCount = tables.filter(
    (table) => table.status === "AVAILABLE",
  ).length;

  return (
    <div className="page-stack table-directory-page">
      <section className="panel table-directory-panel">
        <div className="table-directory-toolbar">
          <label className="table-directory-search">
            <Search size={17} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("overview.tables.searchPlaceholder")}
            />
          </label>

          <div
            className="table-directory-filters"
            role="group"
            aria-label={t("overview.tables.filterAria")}
          >
            {[
              ["ALL", t("overview.tables.filters.all")],
              ["AVAILABLE", t("overview.tables.filters.available")],
              ["OCCUPIED", t("overview.tables.filters.occupied")],
              ["ORDER_IN_PROGRESS", t("overview.tables.filters.production")],
              ["WAITING_PAYMENT", t("overview.tables.filters.payment")],
              ["ATTENTION", t("overview.tables.filters.attention")],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={filter === value ? "is-active" : ""}
                onClick={() =>
                  setFilter(value as TableStatus | "ALL" | "ATTENTION")
                }
              >
                {label}
              </button>
            ))}
          </div>

          <span className="table-directory-count">
            {t("overview.tables.count", { count: visibleTables.length })}
          </span>
        </div>

        <div
          className="table-directory-mobile-summary"
          aria-label={t("overview.tables.summaryAria")}
        >
          <strong>{t("overview.tables.count", { count: tables.length })}</strong>
          <span>{t("overview.tables.occupiedCount", { count: occupiedCount })}</span>
          <span>{t("overview.tables.freeCount", { count: availableCount })}</span>
          <span className={actionCount > 0 ? "needs-action" : ""}>
            {t("overview.tables.attentionCount", { count: actionCount })}
          </span>
        </div>

        <div className="table-directory-overview">
          <div>
            <span>{t("overview.tables.inService")}</span>
            <strong>{occupiedCount}</strong>
            <small>{t("overview.tables.inServiceDetail")}</small>
          </div>
          <div>
            <span>{t("overview.tables.readyItems")}</span>
            <strong>{readyCount}</strong>
            <small>{t("overview.tables.readyItemsDetail")}</small>
          </div>
          <div className={actionCount > 0 ? "needs-action" : ""}>
            <span>{t("overview.tables.needAction")}</span>
            <strong>{actionCount}</strong>
            <small>{t("overview.tables.needActionDetail")}</small>
          </div>
          <div>
            <span>{t("overview.tables.availability")}</span>
            <strong>
              {availableCount}
            </strong>
            <small>{t("overview.tables.availabilityDetail")}</small>
          </div>
        </div>

        <div className="table-area-groups">
          {tableGroups.map(([area, areaTables]) => (
            <section key={area} className="table-area-group">
              <header>
                <div>
                  <span>{t("overview.tables.areaKicker")}</span>
                  <h3>{area}</h3>
                </div>
                <strong>{t("overview.tables.count", { count: areaTables.length })}</strong>
              </header>

              <div className="table-visual-grid">
                {areaTables.map((table) => {
                  const hasOpenSession = Boolean(table.currentSessionId);
                  const statusClass = getTableStatusClass(table.status);
                  const meta = getTableDirectoryMeta(table, t);

                  return (
                    <article
                      key={table.id}
                      className={
                        table.id === selectedTableId
                          ? `table-visual-card ${statusClass} is-selected`
                          : `table-visual-card ${statusClass}`
                      }
                    >
                      <header>
                        <div className="table-visual-number">
                          <span>{table.code}</span>
                        </div>
                        <div>
                          <small>{area}</small>
                          <h4>{table.name ?? t("overview.common.tableFallback", { code: table.code })}</h4>
                        </div>
                        <b>{tableStatusLabel(t, table.status)}</b>
                      </header>

                      <div className="table-visual-main">
                        <div>
                          <Users size={16} />
                          <span>{t("overview.tables.people")}</span>
                          <strong>{meta.partyValue}</strong>
                        </div>
                        <div>
                          <Clock size={16} />
                          <span>{t("overview.tables.time")}</span>
                          <strong>{meta.elapsed}</strong>
                        </div>
                        <div>
                          <ReceiptText size={16} />
                          <span>{t("overview.tables.orders")}</span>
                          <strong>{meta.orderCount}</strong>
                        </div>
                        <div>
                          <CircleDollarSign size={16} />
                          <span>{t("overview.tables.bill")}</span>
                          <strong>{meta.billLabel}</strong>
                        </div>
                      </div>

                      <div className="table-mobile-card-summary">
                        <span>
                          {meta.partyLabel} · {meta.orderLabel} · {meta.elapsed}
                        </span>
                        <strong>{meta.billLabel}</strong>
                      </div>

                      {(meta.preparingCount > 0 || meta.readyCount > 0) && (
                        <div className="table-production-flow">
                          <span>
                            <ChefHat size={14} />
                            {t("overview.tables.inPrep", { count: meta.preparingCount })}
                          </span>
                          <span
                            className={meta.readyCount > 0 ? "is-ready" : ""}
                          >
                            <PackageCheck size={14} />
                            {t("overview.tables.ready", { count: meta.readyCount })}
                          </span>
                        </div>
                      )}

                      <footer>
                        <span>
                          {tableStatusDescription(t, table.status)}
                        </span>
                        <div>
                          {table.status === "BLOCKED" && (
                            <button
                              className="is-secondary"
                              onClick={() =>
                                void onChangeStatus(table, "AVAILABLE")
                              }
                            >
                              {t("overview.tables.release")}
                            </button>
                          )}
                          {table.status === "DIRTY" && (
                            <button
                              className="is-secondary"
                              onClick={() =>
                                void onChangeStatus(table, "AVAILABLE")
                              }
                            >
                              {t("overview.tables.markClean")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => onSelectTable(table.id)}
                          >
                            {getTablePrimaryActionLabel(
                              t,
                              table,
                              meta,
                              hasOpenSession,
                              canDeliverReadyItems(table, permissions),
                            )}
                          </button>
                        </div>
                      </footer>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        {visibleTables.length === 0 && (
          <div className="table-directory-empty">
            {t("overview.tables.emptyFilter")}
          </div>
        )}
      </section>
    </div>
  );
}

function getTableStatusClass(status: string) {
  const normalized = status.toLowerCase().replaceAll("_", "-");
  return `table-status-${normalized}`;
}

function getTableDirectoryMeta(table: RestaurantTable, t: TFunction) {
  const session = table.sessions?.[0];
  const orders = session?.orders ?? [];
  const activeOrders = orders.filter(
    (order) => !["DRAFT", "DELIVERED", "CANCELLED"].includes(order.status),
  );
  const readyTickets = orders
    .flatMap((order) => order.kitchenTickets ?? [])
    .filter((ticket) => ticket.status === "READY").length;
  const preparingTickets = orders
    .flatMap((order) => order.kitchenTickets ?? [])
    .filter((ticket) =>
      ["OPEN", "IN_PREPARATION"].includes(ticket.status),
    ).length;

  if (!session) {
    return {
      partyLabel: t("overview.tables.meta.seats", { count: table.capacity }),
      partyValue: `0/${table.capacity}`,
      elapsed: t("overview.tables.meta.free"),
      orderLabel: t("overview.tables.meta.noOrders"),
      orderCount: 0,
      billLabel: formatMoney(0),
      preparingCount: 0,
      readyCount: 0,
    };
  }

  const orderLabel =
    readyTickets > 0
      ? t("overview.tables.meta.ready", { count: readyTickets })
      : activeOrders.length > 0
        ? t("overview.tables.meta.inProduction", { count: activeOrders.length })
        : orders.length > 0
          ? t("overview.tables.meta.orders", { count: orders.length })
          : t("overview.tables.meta.noOrders");

  return {
    partyLabel: t("overview.tables.meta.people", {
      count: session.partySize ?? table.capacity,
    }),
    partyValue: `${session.partySize ?? table.capacity}/${table.capacity}`,
    elapsed: formatElapsed(session.openedAt),
    orderLabel,
    orderCount: orders.filter((order) => order.status !== "DRAFT").length,
    billLabel: formatMoney(session.bill?.totalCents ?? 0),
    preparingCount: preparingTickets,
    readyCount: readyTickets,
  };
}

function getTablePrimaryActionLabel(
  t: TFunction,
  table: RestaurantTable,
  meta: ReturnType<typeof getTableDirectoryMeta>,
  hasOpenSession: boolean,
  canDeliverReady: boolean,
) {
  if (meta.readyCount > 0 && canDeliverReady) {
    return t("overview.tables.action.deliverItems");
  }
  if (table.status === "WAITING_PAYMENT") {
    return t("overview.tables.action.receive");
  }
  if (table.status === "BLOCKED") return t("overview.tables.action.viewBlock");
  if (table.status === "DIRTY") return t("overview.tables.action.viewCleaning");
  return hasOpenSession
    ? t("overview.tables.action.serve")
    : t("overview.tables.action.openTable");
}

function canDeliverReadyItems(
  table: RestaurantTable,
  permissions: string[],
) {
  const readyTickets = (table.sessions?.[0]?.orders ?? [])
    .flatMap((order) => order.kitchenTickets ?? [])
    .filter((ticket) => ticket.status === "READY");

  return (
    readyTickets.length > 0 &&
    readyTickets.every((ticket) =>
      ticket.kitchenStation?.type === "BAR"
        ? permissions.includes("bar.item.ready")
        : permissions.includes("kitchen.item.ready"),
    )
  );
}

function groupTablesByArea(tables: RestaurantTable[], t: TFunction) {
  const groups = new globalThis.Map<string, RestaurantTable[]>();

  for (const table of tables) {
    const area = table.floorArea?.name ?? t("overview.tables.mainArea");
    groups.set(area, [...(groups.get(area) ?? []), table]);
  }

  return groups;
}

function formatElapsed(value: string) {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60_000),
  );
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}min`;
}
