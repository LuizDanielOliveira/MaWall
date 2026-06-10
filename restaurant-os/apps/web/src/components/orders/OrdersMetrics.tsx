import type { Order } from "../../lib/api";
import { activeOrderStatuses, isOrderLate } from "./orders.utils";

export function OrdersMetrics({
  orders,
  now,
}: {
  orders: Order[];
  now: number;
}) {
  const metrics = [
    {
      id: "active",
      label: "Ativos",
      value: orders.filter((order) => activeOrderStatuses.has(order.status))
        .length,
    },
    {
      id: "preparing",
      label: "Em preparo",
      value: orders.filter((order) =>
        ["SENT", "IN_PREPARATION", "PARTIALLY_READY"].includes(order.status),
      ).length,
    },
    {
      id: "ready",
      label: "Prontos",
      value: orders.filter((order) => order.status === "READY").length,
    },
    {
      id: "delivered",
      label: "Entregues",
      value: orders.filter((order) => order.status === "DELIVERED").length,
    },
    {
      id: "cancelled",
      label: "Cancelados",
      value: orders.filter((order) => order.status === "CANCELLED").length,
    },
    {
      id: "late",
      label: "Atrasados",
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
