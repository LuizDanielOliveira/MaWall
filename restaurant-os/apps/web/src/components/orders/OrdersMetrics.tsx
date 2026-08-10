import { useTranslation } from "react-i18next";
import type { Order, OrderStatus } from "../../lib/api";
import { activeOrderStatuses, isOrderLate } from "./orders.utils";

export type OrdersMetricSummary = {
  byStatus: Partial<Record<OrderStatus, number>>;
  lateCount: number;
};

export function OrdersMetrics({
  orders = [],
  summary,
  now,
}: {
  /** Legacy/local fallback kept for isolated stories and callers. */
  orders?: Order[];
  /** Server-authoritative aggregate; avoids downloading orders for counters. */
  summary?: OrdersMetricSummary;
  now: number;
}) {
  const { t } = useTranslation();
  const countStatuses = (statuses: ReadonlySet<OrderStatus>) =>
    summary
      ? [...statuses].reduce(
          (total, status) => total + (summary.byStatus[status] ?? 0),
          0,
        )
      : orders.filter((order) => statuses.has(order.status)).length;
  const preparingStatuses = new Set<OrderStatus>([
    "SENT",
    "IN_PREPARATION",
    "PARTIALLY_READY",
  ]);
  const metrics = [
    {
      id: "active",
      label: t("orders.metrics.active"),
      value: countStatuses(activeOrderStatuses),
    },
    {
      id: "preparing",
      label: t("orders.metrics.preparing"),
      value: countStatuses(preparingStatuses),
    },
    {
      id: "ready",
      label: t("orders.metrics.ready"),
      value: countStatuses(new Set<OrderStatus>(["READY"])),
    },
    {
      id: "delivered",
      label: t("orders.metrics.delivered"),
      value: countStatuses(new Set<OrderStatus>(["DELIVERED"])),
    },
    {
      id: "cancelled",
      label: t("orders.metrics.cancelled"),
      value: countStatuses(new Set<OrderStatus>(["CANCELLED"])),
    },
    {
      id: "late",
      label: t("orders.metrics.late"),
      value:
        summary?.lateCount ??
        orders.filter((order) => isOrderLate(order, now)).length,
      alert: true,
    },
  ];

  return (
    <div className="orders-metrics">
      {metrics.map((metric) => (
        <div
          key={metric.id}
          className={
            metric.alert && metric.value > 0
              ? "orders-metric is-alert"
              : "orders-metric"
          }
        >
          <span>{metric.label}</span>
          <strong>{metric.value}</strong>
        </div>
      ))}
    </div>
  );
}
