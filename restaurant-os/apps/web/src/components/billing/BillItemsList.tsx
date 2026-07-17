import { useTranslation } from "react-i18next";
import type { BillItem } from "../../lib/api";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import { formatMoney, shortBillId } from "./billing.utils";

export function BillItemsList({ items }: { items: BillItem[] }) {
  const { t } = useTranslation();

  if (items.length === 0) {
    return <div className="billing-inline-empty">{t("billing.items.empty")}</div>;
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
              {t("billing.items.unit", {
                amount: formatMoney(item.unitPriceCents),
              })}
              {item.orderItem?.order?.id
                ? ` · ${t("billing.items.orderRef", {
                    id: shortBillId(item.orderItem.order.id),
                  })}`
                : ` · ${t("billing.items.manual")}`}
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
