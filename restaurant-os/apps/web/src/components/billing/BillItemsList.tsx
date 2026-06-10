import type { BillItem } from "../../lib/api";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import { formatMoney, shortBillId } from "./billing.utils";

export function BillItemsList({ items }: { items: BillItem[] }) {
  if (items.length === 0) {
    return <div className="billing-inline-empty">Nenhum item lançado.</div>;
  }

  return (
    <div className="bill-items-list">
      {items.map((item) => (
        <article key={item.id}>
          <strong>{item.quantity}x</strong>
          <div>
            <b>
              {item.orderItem?.product?.name ||
                item.nameSnapshot ||
                item.description}
            </b>
            <span>
              {formatMoney(item.unitPriceCents)} un.
              {item.orderItem?.order?.id
                ? ` · Pedido ${shortBillId(item.orderItem.order.id)}`
                : " · Item manual"}
            </span>
            <ModifierSummary
              modifiers={item.orderItem?.modifiers ?? []}
              showPrices
            />
          </div>
          <strong>{formatMoney(item.totalCents)}</strong>
        </article>
      ))}
    </div>
  );
}
