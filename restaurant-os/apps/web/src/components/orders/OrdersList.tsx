import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { OrderCard } from "./OrderCard";

export function OrdersList({
  orders,
  selectedOrderId,
  now,
  loading,
  onSelect,
}: {
  orders: Order[];
  selectedOrderId: string | null;
  now: number;
  loading: boolean;
  onSelect: (orderId: string) => void;
}) {
  const { t } = useTranslation();

  if (loading) {
    return <div className="orders-list-state">{t("orders.list.loading")}</div>;
  }

  if (orders.length === 0) {
    return (
      <div className="orders-list-state">
        <strong>{t("orders.list.emptyTitle")}</strong>
        <span>{t("orders.list.emptyBody")}</span>
      </div>
    );
  }

  return (
    <div className="orders-list">
      {orders.map((order) => (
        <OrderCard
          key={order.id}
          order={order}
          selected={selectedOrderId === order.id}
          now={now}
          onSelect={() => onSelect(order.id)}
        />
      ))}
    </div>
  );
}
