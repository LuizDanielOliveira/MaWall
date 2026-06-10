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
  if (loading) {
    return <div className="orders-list-state">Carregando pedidos...</div>;
  }

  if (orders.length === 0) {
    return (
      <div className="orders-list-state">
        <strong>Nenhum pedido encontrado</strong>
        <span>Ajuste os filtros ou aguarde um novo pedido.</span>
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
