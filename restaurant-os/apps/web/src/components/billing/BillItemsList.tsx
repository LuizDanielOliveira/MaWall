import { useTranslation } from "react-i18next";
import type { BillItem } from "../../lib/api";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import { formatMoney } from "./billing.utils";

/*
 * OS ITENS COMO RECIBO (17/09/2026): quantidade em mono, nome com os
 * modificadores em 11,5 px embaixo, valor em mono a direita, fio tracejado
 * entre linhas. O item cancelado (`orderItem.status === "CANCELLED"`) fica
 * apagado. "Cortesia" por item nao existe no DTO (`BillItem`): a cortesia e
 * da conta inteira (`discountCents`), e aparece no resumo.
 */
export function BillItemsList({ items }: { items: BillItem[] }) {
  const { t } = useTranslation();

  if (items.length === 0) {
    return <p className="bil-inline-empty">{t("billing.items.empty")}</p>;
  }

  return (
    <ul className="bil-items">
      {items.map((item) => {
        const voided = item.orderItem?.status === "CANCELLED";
        const modifiers = item.orderItem?.modifiers ?? [];
        const manual = !item.orderItem;
        return (
          <li
            key={item.id}
            className="bil-it"
            data-void={voided ? "true" : undefined}
          >
            <span className="bil-it-q">{item.quantity}&times;</span>
            <span className="bil-it-n">
              {item.orderItem?.product?.name ||
                item.nameSnapshot ||
                item.description}
              {(modifiers.length > 0 || manual) && (
                <small>
                  {manual ? t("billing.items.manual") : null}
                  <ModifierSummary modifiers={modifiers} />
                </small>
              )}
            </span>
            <span className="bil-it-v">{formatMoney(item.totalCents)}</span>
          </li>
        );
      })}
    </ul>
  );
}
