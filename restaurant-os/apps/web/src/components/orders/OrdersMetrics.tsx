import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { activeOrderStatuses, isOrderLate } from "./orders.utils";

export function OrdersMetrics({
  orders,
  now,
}: {
  orders: Order[];
  now: number;
}) {
  const { t } = useTranslation();
  const metrics = [
    {
      id: "active",
      label: t("orders.metrics.active"),
      value: orders.filter((order) => activeOrderStatuses.has(order.status))
        .length,
    },
    {
      id: "preparing",
      label: t("orders.metrics.preparing"),
      value: orders.filter((order) =>
        ["SENT", "IN_PREPARATION", "PARTIALLY_READY"].includes(order.status),
      ).length,
    },
    {
      id: "ready",
      label: t("orders.metrics.ready"),
      value: orders.filter((order) => order.status === "READY").length,
    },
    {
      id: "delivered",
      label: t("orders.metrics.delivered"),
      value: orders.filter((order) => order.status === "DELIVERED").length,
    },
    {
      id: "cancelled",
      label: t("orders.metrics.cancelled"),
      value: orders.filter((order) => order.status === "CANCELLED").length,
    },
    {
      id: "late",
      label: t("orders.metrics.late"),
      value: orders.filter((order) => isOrderLate(order, now)).length,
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
