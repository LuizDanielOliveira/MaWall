import { useTranslation } from "react-i18next";
import type { OrderStatus } from "../../lib/api";
import { orderStatusLabel } from "./orders.utils";

export function OrderStatusPill({ status }: { status: OrderStatus }) {
  const { t } = useTranslation();

  return (
    <span className={`order-status-pill status-${status.toLowerCase()}`}>
      {orderStatusLabel(t, status)}
    </span>
  );
}
