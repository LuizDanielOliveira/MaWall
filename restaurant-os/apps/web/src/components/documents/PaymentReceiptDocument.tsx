import { useTranslation } from "react-i18next";
import type {
  DocumentEnvelope,
  PaymentReceiptDocumentData,
} from "../../lib/api";
import { formatDateTime, formatMoney, paymentMethodLabel } from "./documents.utils";

/** Recibo interno de pagamento — registro, nao comprovante fiscal. */
export function PaymentReceiptDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<PaymentReceiptDocumentData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;

  return (
    <div className="doc-body doc-receipt">
      <dl className="doc-meta">
        <div>
          <dt>{t("documents.receipt.table")}</dt>
          <dd>{d.table}</dd>
        </div>
        <div>
          <dt>{t("documents.receipt.bill")}</dt>
          <dd>{d.billCode}</dd>
        </div>
        <div>
          <dt>{t("documents.receipt.method")}</dt>
          <dd>{paymentMethodLabel(d.method)}</dd>
        </div>
        <div className="doc-receipt-amount">
          <dt>{t("documents.receipt.amount")}</dt>
          <dd>{formatMoney(d.amountCents, currency)}</dd>
        </div>
        {d.changeCents > 0 && (
          <>
            <div>
              <dt>{t("documents.receipt.tendered")}</dt>
              <dd>{formatMoney(d.tenderedCents, currency)}</dd>
            </div>
            <div>
              <dt>{t("documents.receipt.change")}</dt>
              <dd>{formatMoney(d.changeCents, currency)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>{t("documents.receipt.registeredAt")}</dt>
          <dd>{formatDateTime(d.createdAt, tz)}</dd>
        </div>
        {d.registeredBy && (
          <div>
            <dt>{t("documents.receipt.registeredBy")}</dt>
            <dd>{d.registeredBy}</dd>
          </div>
        )}
        {d.cashRegister && (
          <div>
            <dt>{t("documents.receipt.cashRegister")}</dt>
            <dd>{d.cashRegister}</dd>
          </div>
        )}
        {d.note && (
          <div className="doc-meta-note">
            <dt>{t("documents.receipt.note")}</dt>
            <dd>{d.note}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}
