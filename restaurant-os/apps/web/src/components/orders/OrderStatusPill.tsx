import type { OrderStatus } from "../../lib/api";
import { orderStatusLabel } from "./orders.utils";

export function OrderStatusPill({ status }: { status: OrderStatus }) {
  return (
    <span className={`order-status-pill status-${status.toLowerCase()}`}>
      {orderStatusLabel[status]}
    </span>
  );
}
