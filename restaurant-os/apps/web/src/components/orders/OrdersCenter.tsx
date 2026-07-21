import { useQuery, useQueryClient } from "@tanstack/react-query";
import "../../features/commerce/commerce-v2.css";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Order,
  type OrdersQuery,
  type RestaurantTable,
} from "../../lib/api";
import { Plus } from "lucide-react";
import { NewDeliveryModal } from "../delivery/NewDeliveryModal";
import { NewOrderIntakeModal } from "./NewOrderIntakeModal";
import { OrderDetailPanel } from "./OrderDetailPanel";
import { OrdersList } from "./OrdersList";
import { OrdersMetrics } from "./OrdersMetrics";
import { OrdersToolbar } from "./OrdersToolbar";
import type { OrdersFilters } from "./orders.types";
import { getOrderErrorMessage, getOrderPeriodRange } from "./orders.utils";

const initialFilters: OrdersFilters = {
  status: "ALL",
  tableId: "ALL",
  period: "today",
  lateOnly: false,
  search: "",
  sort: "recent",
};

export function OrdersCenter({
  token,
  tables,
  canView,
  canCreate,
  canCreateDelivery,
  canCancel,
  realtimeActive,
  onOpenTable,
  onGoToFloor,
  onGoToKitchen,
  onGoToBar,
  onGoToBilling,
  onRefreshOperation,
}: {
  token: string | null;
  tables: RestaurantTable[];
  canView: boolean;
  canCreate: boolean;
  canCreateDelivery: boolean;
  canCancel: boolean;
  realtimeActive: boolean;
  onOpenTable: (tableId: string) => void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  onGoToBar: () => void;
  onGoToBilling: () => void;
  onRefreshOperation: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [newOrderStep, setNewOrderStep] = useState<
    "intake" | "delivery" | null
  >(null);
  const deferredSearch = useDeferredValue(filters.search.trim());
  const periodRange = useMemo(
    () => getOrderPeriodRange(filters.period),
    [filters.period],
  );

  const listQueryParams = useMemo<OrdersQuery>(
    () => ({
      ...periodRange,
      status: filters.status === "ALL" ? undefined : filters.status,
      tableId: filters.tableId === "ALL" ? undefined : filters.tableId,
      search: deferredSearch || undefined,
      lateOnly: filters.lateOnly || undefined,
      sort: filters.sort,
      page,
      limit: 30,
    }),
    [deferredSearch, filters, page, periodRange],
  );

  const listQuery = useQuery({
    queryKey: ["orders", "center", listQueryParams],
    queryFn: () => api.orders(token as string, listQueryParams),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const metricsQuery = useQuery({
    queryKey: ["orders", "metrics", periodRange],
    queryFn: () =>
      api.orders(token as string, {
        ...periodRange,
        page: 1,
        limit: 200,
        sort: "recent",
      }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const detailQuery = useQuery({
    queryKey: ["orders", "detail", selectedOrderId],
    queryFn: () => api.order(token as string, selectedOrderId as string),
    enabled: Boolean(token && canView && selectedOrderId),
  });

  const orders = listQuery.data?.data ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 30));

  useEffect(() => {
    if (!selectedOrderId && !detailClosed && orders[0]) {
      setSelectedOrderId(orders[0].id);
      return;
    }

    if (
      selectedOrderId &&
      orders.length > 0 &&
      !orders.some((order) => order.id === selectedOrderId)
    ) {
      setSelectedOrderId(orders[0].id);
    }
  }, [detailClosed, orders, selectedOrderId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setPage(1);
    setDetailClosed(false);
  }, [
    filters.status,
    filters.tableId,
    filters.period,
    filters.lateOnly,
    filters.sort,
    deferredSearch,
  ]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      onRefreshOperation(),
    ]);
  }

  async function cancelOrder(reason: string) {
    if (!token || !selectedOrderId) return false;

    setCancelling(true);
    setMessage(null);

    try {
      await api.cancelOrder(token, selectedOrderId, { reason });
      await refresh();
      setMessage(t("orders.center.cancelSuccess"));
      return true;
    } catch (error) {
      setMessage(getOrderErrorMessage(t, error));
      return false;
    } finally {
      setCancelling(false);
    }
  }

  if (!canView) {
    return (
      <section className="commerce-v2 commerce-v2--orders orders-access-state">
        <strong>{t("orders.center.restricted")}</strong>
        <span>{t("orders.center.restrictedBody")}</span>
      </section>
    );
  }

  return (
    <section className="commerce-v2 commerce-v2--orders orders-center">
      <header className="orders-center-header">
        <div>
          <span>{t("orders.center.kicker")}</span>
          <h2>{t("orders.center.title")}</h2>
        </div>
        <div className="orders-head-actions">
          {canCreate && (
            <button
              className="orders-new-delivery"
              onClick={() => setNewOrderStep("intake")}
            >
              <Plus size={16} /> {t("orders.center.newOrder")}
            </button>
          )}
          <span
            className={realtimeActive ? "orders-live is-active" : "orders-live"}
          >
            <i />
            {realtimeActive
              ? t("orders.center.liveOn")
              : t("orders.center.liveOff")}
          </span>
        </div>
      </header>

      {newOrderStep === "intake" && token && (
        <NewOrderIntakeModal
          token={token}
          onClose={(created) => {
            setNewOrderStep(null);
            if (created) setMessage(t("orders.center.createSuccess"));
          }}
          onOpenFloor={() => {
            setNewOrderStep(null);
            onGoToFloor();
          }}
          canOpenDelivery={canCreateDelivery}
          onOpenDelivery={() => setNewOrderStep("delivery")}
        />
      )}

      {newOrderStep === "delivery" && token && (
        <NewDeliveryModal
          token={token}
          onClose={(created) => {
            setNewOrderStep(null);
            if (created) {
              setMessage(t("orders.center.deliveryCreated"));
            }
          }}
        />
      )}

      <OrdersToolbar
        filters={filters}
        tables={tables}
        refreshing={listQuery.isFetching}
        onChange={(next) => setFilters((current) => ({ ...current, ...next }))}
        onRefresh={() => void refresh()}
      />

      <OrdersMetrics orders={metricsQuery.data?.data ?? []} now={now} />

      <div className="orders-workspace">
        <div className="orders-list-panel">
          <div className="orders-list-heading">
            <strong>{t("orders.center.ordersCount", { count: total })}</strong>
            <span>
              {t("orders.center.pageOf", { page, total: totalPages })}
            </span>
          </div>

          <OrdersList
            orders={orders}
            selectedOrderId={selectedOrderId}
            now={now}
            loading={listQuery.isLoading}
            onSelect={(orderId) => {
              setSelectedOrderId(orderId);
              setDetailClosed(false);
            }}
          />

          {totalPages > 1 && (
            <div className="orders-pagination">
              <button
                disabled={page <= 1}
                onClick={() => setPage((current) => current - 1)}
              >
                {t("orders.center.previous")}
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((current) => current + 1)}
              >
                {t("orders.center.next")}
              </button>
            </div>
          )}
        </div>

        <OrderDetailPanel
          order={(detailQuery.data as Order | undefined) ?? null}
          loading={detailQuery.isLoading}
          canCancel={canCancel}
          cancelling={cancelling}
          onCancel={cancelOrder}
          onOpenTable={onOpenTable}
          onGoToKitchen={onGoToKitchen}
          onGoToBar={onGoToBar}
          onGoToBilling={onGoToBilling}
          onClose={() => {
            setSelectedOrderId(null);
            setDetailClosed(true);
          }}
        />
      </div>

      {message && (
        <div className="orders-message" role="status">
          {message}
          <button onClick={() => setMessage(null)}>×</button>
        </div>
      )}
    </section>
  );
}
