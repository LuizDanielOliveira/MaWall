import { useTranslation } from "react-i18next";
import type { DocumentEnvelope, FinalBillDocumentData } from "../../lib/api";
import {
  billStatusLabel,
  formatDateTime,
  formatMoney,
  paymentMethodLabel,
} from "./documents.utils";

/** Conta final — consumo fechado + pagamentos registrados. */
export function FinalBillDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<FinalBillDocumentData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;

  return (
    <div className="doc-body doc-bill">
      <dl className="doc-meta">
        <div>
          <dt>{t("documents.bill.table")}</dt>
          <dd>{d.table}</dd>
        </div>
        <div>
          <dt>{t("documents.bill.bill")}</dt>
          <dd>{d.billCode}</dd>
        </div>
        <div>
          {d.closedAt ? (
            <>
              <dt>{t("documents.bill.closedAt")}</dt>
              <dd>{formatDateTime(d.closedAt, tz)}</dd>
            </>
          ) : (
            <>
              <dt>{t("documents.bill.status")}</dt>
              <dd>{t("documents.bill.stillOpen", "Atendimento ainda aberto")}</dd>
            </>
          )}
        </div>
      </dl>

      <hr className="doc-rule" />

      <table className="doc-items">
        <tbody>
          {d.items.map((item, index) => (
            <tr key={index}>
              <td className="doc-items-qty">{item.quantity}x</td>
              <td className="doc-items-name">{item.name}</td>
              <td className="doc-items-value">
                {formatMoney(item.totalCents, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <hr className="doc-rule" />

      <dl className="doc-totals">
        <div>
          <dt>{t("documents.bill.subtotal")}</dt>
          <dd>{formatMoney(d.subtotalCents, currency)}</dd>
        </div>
        {d.discountCents > 0 && (
          <div>
            <dt>{t("documents.bill.discount")}</dt>
            <dd>- {formatMoney(d.discountCents, currency)}</dd>
          </div>
        )}
        <div>
          <dt>{t("documents.bill.serviceFee")}</dt>
          <dd>{formatMoney(d.serviceFeeCents, currency)}</dd>
        </div>
        <div className="doc-totals-grand">
          <dt>{t("documents.bill.total")}</dt>
          <dd>{formatMoney(d.totalCents, currency)}</dd>
        </div>
      </dl>

      {d.payments.length > 0 && (
        <>
          <hr className="doc-rule" />
          <p className="doc-section-title">{t("documents.bill.payments")}</p>
          <dl className="doc-totals">
            {d.payments.map((payment, index) => (
              <div key={index}>
                <dt>{paymentMethodLabel(payment.method)}</dt>
                <dd>{formatMoney(payment.amountCents, currency)}</dd>
              </div>
            ))}
            <div>
              <dt>{t("documents.bill.totalPaid")}</dt>
              <dd>{formatMoney(d.paidCents, currency)}</dd>
            </div>
            <div className="doc-totals-grand">
              <dt>{t("documents.bill.status")}</dt>
              <dd>{billStatusLabel(t, d.status)}</dd>
            </div>
          </dl>
        </>
      )}
    </div>
  );
}
