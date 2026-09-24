import { useTranslation } from "react-i18next";
import type { DocumentEnvelope, DailyReportDocumentData } from "../../lib/api";
import { formatDate, formatMoney, paymentMethodLabel } from "./documents.utils";

/** Relatorio diario imprimivel — resumo gerencial. */
export function DailyReportDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<DailyReportDocumentData>;
}) {
  const { t } = useTranslation();
  const { overview, payments, topProducts } = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;
  const sales = overview.sales;
  const methods = payments.methods.filter(
    (method) => method.method !== "PENDING",
  );

  return (
    <div className="doc-body doc-report">
      <p className="doc-report-period">
        {t("documents.report.period", {
          from: formatDate(overview.period.from, tz),
          to: formatDate(overview.period.to, tz),
        })}
      </p>

      <p className="doc-section-title">{t("documents.report.sales")}</p>
      <dl className="doc-totals">
        <div>
          <dt>{t("documents.report.grossSales")}</dt>
          <dd>{formatMoney(sales.grossSalesCents, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.report.serviceFee")}</dt>
          <dd>{formatMoney(sales.serviceFeeCents, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.report.discounts")}</dt>
          <dd>- {formatMoney(sales.discountCents, currency)}</dd>
        </div>
        <div className="doc-totals-grand">
          <dt>{t("documents.report.netSales")}</dt>
          <dd>{formatMoney(sales.netSalesCents, currency)}</dd>
        </div>
        <div>
          <dt>{t("documents.report.billsClosed")}</dt>
          <dd>{sales.billsClosed}</dd>
        </div>
        <div>
          <dt>{t("documents.report.itemsSold")}</dt>
          <dd>{sales.itemsSold}</dd>
        </div>
        <div>
          <dt>{t("documents.report.averageTicket")}</dt>
          <dd>{formatMoney(sales.averageTicketCents, currency)}</dd>
        </div>
      </dl>

      <p className="doc-section-title">{t("documents.report.payments")}</p>
      <p className="doc-note">{t("documents.report.paymentBasis")}</p>
      <dl className="doc-totals">
        <div>
          <dt>{t("documents.report.grossReceived")}</dt>
          <dd>
            {payments.grossCents == null
              ? "—"
              : formatMoney(payments.grossCents, currency)}
          </dd>
        </div>
        <div>
          <dt>
            {t("documents.report.confirmedReversals", {
              count: payments.reversedCount,
            })}
          </dt>
          <dd>{formatMoney(payments.reversedCents, currency)}</dd>
        </div>
        <div className="doc-totals-grand">
          <dt>{t("documents.report.netReceived")}</dt>
          <dd>{formatMoney(payments.totalCents, currency)}</dd>
        </div>
      </dl>
      {methods.length > 0 && (
        <>
          <p className="doc-section-title">
            {t("documents.cash.paymentsByMethod")}
          </p>
          <dl className="doc-totals">
            {methods.map((method) => (
              <div key={method.method}>
                <dt>
                  {paymentMethodLabel(method.method)}
                  <br />
                  <small>
                    {t("documents.cash.methodBreakdown", {
                      gross:
                        method.grossCents == null
                          ? "—"
                          : formatMoney(method.grossCents, currency),
                      refunded: formatMoney(method.reversedCents, currency),
                    })}
                  </small>
                </dt>
                <dd>{formatMoney(method.amountCents, currency)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {topProducts.length > 0 && (
        <>
          <p className="doc-section-title">
            {t("documents.report.topProducts")}
          </p>
          <table className="doc-table">
            <thead>
              <tr>
                <th>{t("documents.report.product")}</th>
                <th className="doc-num">{t("documents.report.quantity")}</th>
                <th className="doc-num">{t("documents.report.revenue")}</th>
              </tr>
            </thead>
            <tbody>
              {topProducts.map((product) => (
                <tr key={product.productId}>
                  <td>{product.name}</td>
                  <td className="doc-num">{product.quantitySold}</td>
                  <td className="doc-num">
                    {formatMoney(product.revenueCents, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <p className="doc-section-title">{t("documents.report.operations")}</p>
      <dl className="doc-totals">
        <div>
          <dt>{t("documents.report.sessions")}</dt>
          <dd>{overview.operations.sessionsCount}</dd>
        </div>
        <div>
          <dt>{t("documents.report.averageTableTime")}</dt>
          <dd>{overview.operations.averageSessionMinutes} min</dd>
        </div>
        <div>
          <dt>{t("documents.report.ticketsDelivered")}</dt>
          <dd>{overview.operations.ticketsDelivered}</dd>
        </div>
        <div>
          <dt>{t("documents.report.reservations")}</dt>
          <dd>{overview.operations.reservationsCount}</dd>
        </div>
        <div>
          <dt>{t("documents.report.cmv")}</dt>
          <dd>
            {formatMoney(overview.inventory.cmvCents, currency)} (
            {overview.inventory.cmvPercent}%)
          </dd>
        </div>
        <div>
          <dt>{t("documents.report.waste")}</dt>
          <dd>{formatMoney(overview.inventory.wasteCostCents, currency)}</dd>
        </div>
      </dl>
    </div>
  );
}
