import { CreditCard } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ExternalPaymentRecord } from "../../lib/api";
import {
  formatBillDateTime,
  formatMoney,
  paymentMethodLabel,
  shortBillId,
} from "./billing.utils";

export function BillPaymentsList({
  payments,
}: {
  payments: ExternalPaymentRecord[];
}) {
  const { t } = useTranslation();

  if (payments.length === 0) {
    return (
      <div className="billing-inline-empty">
        <CreditCard size={18} />
        {t("billing.payments.empty")}
      </div>
    );
  }

  return (
    <div className="bill-payments-list">
      {payments.map((payment) => {
        const reversedCents = (payment.reversals ?? []).reduce(
          (total, reversal) => total + reversal.amountCents,
          0,
        );
        return (
          <article key={payment.id}>
            <div>
              <strong>{paymentMethodLabel(t, payment.method)}</strong>
              <span>
                {formatBillDateTime(payment.createdAt)} ·{" "}
                {t("billing.payments.user", {
                  id: shortBillId(payment.createdBy),
                })}
              </span>
              {payment.note && <p>{payment.note}</p>}
              {(payment.changeCents ?? 0) > 0 && (
                <p>
                  {t("billing.payments.received", {
                    amount: formatMoney(
                      payment.tenderedCents ?? payment.amountCents,
                    ),
                    change: formatMoney(payment.changeCents ?? 0),
                  })}
                </p>
              )}
              {reversedCents > 0 && (
                <p>
                  {t("billing.payments.reversed", {
                    amount: formatMoney(reversedCents),
                  })}
                </p>
              )}
            </div>
            <strong>{formatMoney(payment.amountCents - reversedCents)}</strong>
          </article>
        );
      })}
    </div>
  );
}
