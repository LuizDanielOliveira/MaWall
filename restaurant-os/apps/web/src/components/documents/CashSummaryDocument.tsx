import { useTranslation } from "react-i18next";
import type {
  DocumentEnvelope,
  CashSummaryDocumentData,
} from "../../lib/api";
import { formatDateTime, formatMoney, paymentMethodLabel } from "./documents.utils";

/** Resumo de caixa — gaveta, pagamentos e diferenca. */
export function CashSummaryDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<CashSummaryDocumentData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;
  const drawer = d.drawer;

  return (
    <div className="doc-body doc-cash">
      <dl className="doc-meta doc-meta-grid">
        <div>
          <dt>{t("documents.cash.register")}</dt>
          <dd>
            {d.name} · {d.registerCode}
          </dd>
        </div>
        <div>
          <dt>{t("documents.cash.openedBy")}</dt>
          <dd>{d.openedBy ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.openedAt")}</dt>
          <dd>{formatDateTime(d.openedAt, tz)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.closedBy")}</dt>
          <dd>{d.closedBy ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.closedAt")}</dt>
          <dd>{formatDateTime(d.closedAt, tz)}</dd>
        </div>
      </dl>

      {d.partial && (
        <p className="doc-badge-warn">
          {t("documents.cash.partial")}
        </p>
      )}

      <p className="doc-section-title">{t("documents.cash.drawer")}</p>
      <dl className="doc-totals">
        <div>
          <dt>{t("documents.cash.opening")}</dt>
          <dd>{formatMoney(drawer.opening, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.cashReceived")}</dt>
          <dd>{formatMoney(drawer.cashReceived, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.cashIn")}</dt>
          <dd>{formatMoney(drawer.entradas, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.cashOut")}</dt>
          <dd>{formatMoney(drawer.saidas, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.withdrawals")}</dt>
          <dd>{formatMoney(drawer.sangrias, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.adjustments")}</dt>
          <dd>{formatMoney(drawer.ajustes, currency)}</dd>
        </div>
        <div className="doc-totals-grand">
          <dt>{t("documents.cash.expected")}</dt>
          <dd>{formatMoney(drawer.expected, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.counted")}</dt>
          <dd>
            {drawer.counted === null
              ? "—"
              : formatMoney(drawer.counted, currency)}
          </dd>
        </div>
        <div>
          <dt>{t("documents.cash.difference")}</dt>
          <dd>
            {drawer.difference === null
              ? "—"
              : formatMoney(drawer.difference, currency)}
          </dd>
        </div>
      </dl>

      {d.payments.length > 0 && (
        <>
          <p className="doc-section-title">{t("documents.cash.paymentsByMethod")}</p>
          <dl className="doc-totals">
            {d.payments.map((payment, index) => (
              <div key={index}>
                <dt>{paymentMethodLabel(payment.method)}</dt>
                <dd>{formatMoney(payment.amountCents, currency)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {d.note && (
        <p className="doc-note">{t("documents.cash.note", { note: d.note })}</p>
      )}
    </div>
  );
}
