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

/**
 * `showStatus`: a situacao por item so quando os itens divergem (com todos na
 * mesma, o selo repetiria o caminho do pedido em cada linha).
 * `showStation`: a praca por item so quando o pedido passa por MAIS DE UMA
 * (decisao D4 da Onda 2): com uma praca so, a producao da coluna da acao ja
 * diz tudo; com duas, a cozinha precisa saber qual item vai para o bar.
 */
export function OrderItemsList({
  items,
  showStatus = true,
  showStation = true,
}: {
  items: OrderItem[];
  showStatus?: boolean;
  showStation?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="order-detail-items">
      {items.map((item) => {
        // A praca vem da comanda que o detalhe do pedido traz. Ate 19/10/2026
        // isto lia `kitchenTicketItems[0].orderItem.product.kitchenStation`, um
        // caminho que o servidor nunca devolveu: a praca nao aparecia nunca.
        const station = showStation
          ? (item.kitchenTicketItems?.[0]?.kitchenTicket?.kitchenStation?.name ??
            item.product?.kitchenStation?.name)
          : undefined;
        const situation = [showStatus ? t(itemStatusKey[item.status]) : null, station]
          .filter(Boolean)
          .join(" · ");

        return (
          <article key={item.id} className="order-detail-item">
            <div className="order-detail-item-main">
              <strong>{item.quantity}x</strong>
              <div>
                <b>
                  {item.product?.name ??
                    t("orders.itemsList.itemFallback", { id: item.productId })}
                </b>
                {situation ? <span>{situation}</span> : null}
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
