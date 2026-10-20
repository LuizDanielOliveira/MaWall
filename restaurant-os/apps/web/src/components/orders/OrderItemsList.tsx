import { useTranslation } from "react-i18next";
import type { OrderItem } from "../../lib/api";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import { formatOrderMoney, getOrderItemTotalCents } from "./orders.utils";

const itemStatusKey: Record<OrderItem["status"], string> = {
  DRAFT: "orders.itemStatus.draft",
  QUEUED: "orders.itemStatus.queued",
  SENT: "orders.itemStatus.sent",
  IN_PREPARATION: "orders.itemStatus.inPreparation",
  READY: "orders.itemStatus.ready",
  DELIVERED: "orders.itemStatus.delivered",
  CANCELLED: "orders.itemStatus.cancelled",
};

export function OrderItemsList({ items }: { items: OrderItem[] }) {
  const { t } = useTranslation();

  return (
    <div className="order-detail-items">
      {items.map((item) => {
        // A praca vem da comanda que o detalhe do pedido traz. Ate 19/10/2026
        // isto lia `kitchenTicketItems[0].orderItem.product.kitchenStation`, um
        // caminho que o servidor nunca devolveu: a praca nao aparecia nunca.
        const station =
          item.kitchenTicketItems?.[0]?.kitchenTicket?.kitchenStation?.name ??
          item.product?.kitchenStation?.name;

        return (
          <article key={item.id} className="order-detail-item">
            <div className="order-detail-item-main">
              <strong>{item.quantity}x</strong>
              <div>
                <b>
                  {item.product?.name ??
                    t("orders.itemsList.itemFallback", { id: item.productId })}
                </b>
                <span>
                  {t(itemStatusKey[item.status])}
                  {station ? ` · ${station}` : ""}
                </span>
              </div>
              <strong>{formatOrderMoney(getOrderItemTotalCents(item))}</strong>
            </div>

            <ModifierSummary modifiers={item.modifiers ?? []} showPrices />
            {item.notes && (
              <p className="order-item-note">
                {t("orders.itemsList.notes", { notes: item.notes })}
              </p>
            )}
          </article>
        );
      })}
    </div>
  );
}
