import { useTranslation } from "react-i18next";
import type { DocumentEnvelope, CashSummaryDocumentData } from "../../lib/api";
import {
  formatDateTime,
  formatMoney,
  paymentMethodLabel,
} from "./documents.utils";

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
  const payments = d.payments.filter((payment) => payment.method !== "PENDING");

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
        <p className="doc-badge-warn">{t("documents.cash.partial")}</p>
      )}

      <p className="doc-section-title">{t("documents.cash.drawer")}</p>
      {!d.partial && (
        <p className="doc-note">{t("documents.cash.closedDrawerBasis")}</p>
      )}
      <dl className="doc-totals">
        <div>
          <dt>{t("documents.cash.opening")}</dt>
          <dd>{formatMoney(drawer.opening, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.cash.cashReceivedNet")}</dt>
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

      <p className="doc-section-title">{t("documents.cash.receipts")}</p>
      <p className="doc-note">{t("documents.cash.linkedBasis")}</p>
      <dl className="doc-totals">
        <div>
          <dt>{t("documents.cash.grossReceived")}</dt>
          <dd>
            {d.totals
              ? formatMoney(d.totals.receivedPaymentsCents, currency)
              : "—"}
          </dd>
        </div>
        <div>
          <dt>{t("documents.cash.confirmedReversals")}</dt>
          <dd>
            {d.totals
              ? formatMoney(d.totals.reversedPaymentsCents, currency)
              : "—"}
          </dd>
        </div>
        <div className="doc-totals-grand">
          <dt>{t("documents.cash.netReceived")}</dt>
          <dd>
            {d.totals ? formatMoney(d.totals.netPaymentsCents, currency) : "—"}
          </dd>
        </div>
      </dl>
      {!d.totals && (
        <p className="doc-note">{t("documents.cash.breakdownUnavailable")}</p>
      )}

      {payments.length > 0 && (
        <>
          <p className="doc-section-title">
            {t("documents.cash.paymentsByMethod")}
          </p>
          <dl className="doc-totals">
            {payments.map((payment) => (
              <div key={payment.method}>
                <dt>
                  {paymentMethodLabel(payment.method)}
                  <br />
                  <small>
                    {t("documents.cash.methodBreakdown", {
                      gross:
                        payment.grossCents == null
                          ? "—"
                          : formatMoney(payment.grossCents, currency),
                      refunded:
                        payment.reversedCents == null
                          ? "—"
                          : formatMoney(payment.reversedCents, currency),
                    })}
                  </small>
                </dt>
                <dd>{formatMoney(payment.amountCents, currency)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      <p className="doc-note">{t("documents.cash.drawerHint")}</p>
      {d.refunds && (
        <>
          <p className="doc-section-title">
            {t("documents.cash.periodReversals")}
          </p>
          <p className="doc-note">{t("documents.cash.periodBasis")}</p>
          <dl className="doc-totals">
            <div>
              <dt>
                {t("documents.cash.reversalsCount", { count: d.refunds.count })}
              </dt>
              <dd>{formatMoney(d.refunds.totalCents, currency)}</dd>
            </div>
            <div>
              <dt>{t("documents.cash.electronicReversals")}</dt>
              <dd>{formatMoney(d.refunds.electronicCents, currency)}</dd>
            </div>
            <div>
              <dt>{t("documents.cash.cashReversals")}</dt>
              <dd>{formatMoney(d.refunds.cashCents, currency)}</dd>
            </div>
          </dl>
          {d.refunds.cashFromOtherRegistersCents > 0 && (
            <p className="doc-note">
              {t("documents.cash.otherDrawer", {
                amount: formatMoney(
                  d.refunds.cashFromOtherRegistersCents,
                  currency,
                ),
              })}
            </p>
          )}
        </>
      )}

      {d.note && (
        <p className="doc-note">{t("documents.cash.note", { note: d.note })}</p>
      )}
    </div>
  );
}
