import type { OrderItem } from "../../lib/api";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import { formatOrderMoney, getOrderItemTotalCents } from "./orders.utils";

const itemStatusLabel: Record<OrderItem["status"], string> = {
  DRAFT: "Rascunho",
  QUEUED: "Na fila",
  SENT: "Enviado",
  IN_PREPARATION: "Em preparo",
  READY: "Pronto",
  DELIVERED: "Entregue",
  CANCELLED: "Cancelado",
};

export function OrderItemsList({ items }: { items: OrderItem[] }) {
  return (
    <div className="order-detail-items">
      {items.map((item) => {
        const station =
          item.kitchenTicketItems?.[0]?.orderItem?.product?.kitchenStation
            ?.name ?? item.product?.kitchenStation?.name;

        return (
          <article key={item.id} className="order-detail-item">
            <div className="order-detail-item-main">
              <strong>{item.quantity}x</strong>
              <div>
                <b>{item.product?.name ?? `Item ${item.productId}`}</b>
                <span>
                  {itemStatusLabel[item.status]}
                  {station ? ` · ${station}` : ""}
                </span>
              </div>
              <strong>{formatOrderMoney(getOrderItemTotalCents(item))}</strong>
            </div>

            <ModifierSummary modifiers={item.modifiers ?? []} showPrices />
            {item.notes && <p className="order-item-note">Obs: {item.notes}</p>}
          </article>
        );
      })}
    </div>
  );
}
