import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import type { CashRegisterSummary } from "../../lib/api";
import {
  formatCashDate,
  formatCashMoney,
  paymentMethodLabel,
} from "./cash.utils";
import { cashPaymentOrder, hasReceiptBreakdown } from "./cash-receipts";
import "./cash-receipts.css";

/** Server totals retain two different bases: linked payments and reversal date. */
export function CashReceiptsSummary({
  summary,
  embedded = false,
}: {
  summary: CashRegisterSummary;
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const totals = summary.totals;
  const complete = hasReceiptBreakdown(totals);
  const refunds = summary.refunds;
  const methods = cashPaymentOrder.filter((method) => {
    if (method === "PENDING") return false;
    const item = summary.payments[method];
    return (
      item &&
      (item.count > 0 ||
        item.amountCents !== 0 ||
        (item.reversedCents ?? 0) > 0)
    );
  });

  return (
    <section className={`cash-receipts-panel${embedded ? " is-embedded" : ""}`}>
      <header className="cash-receipts-heading">
        <div>
          <h3>{t("cash.receipts.title")}</h3>
          <p>{t("cash.receipts.linkedBasis")}</p>
        </div>
      </header>
      <dl className="cash-receipts-totals">
        <div>
          <dt>{t("cash.receipts.gross")}</dt>
          <dd>
            {complete ? formatCashMoney(totals.receivedPaymentsCents!) : "—"}
          </dd>
        </div>
        <div>
          <dt>{t("cash.receipts.refunded")}</dt>
          <dd>
            {complete ? formatCashMoney(totals.reversedPaymentsCents!) : "—"}
          </dd>
        </div>
        <div className="cash-receipts-net">
          <dt>{t("cash.receipts.net")}</dt>
          <dd>
            {formatCashMoney(
              totals.netPaymentsCents ?? totals.grossPaymentsCents,
            )}
          </dd>
        </div>
      </dl>
      {!complete && (
        <p className="cash-receipts-note">
          {t("cash.receipts.breakdownUnavailable")}
        </p>
      )}

      {methods.length > 0 ? (
        <div className="cash-receipts-methods">
          {methods.map((method) => {
            const item = summary.payments[method];
            return (
              <div className="cash-receipts-method" key={method}>
                <div>
                  <strong>{paymentMethodLabel(t, method)}</strong>
                  <span>
                    {t("cash.payments.records", { count: item.count })}
                  </span>
                </div>
                <dl>
                  <div>
                    <dt>{t("cash.receipts.gross")}</dt>
                    <dd>
                      {item.grossCents == null
                        ? "—"
                        : formatCashMoney(item.grossCents)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("cash.receipts.refunded")}</dt>
                    <dd>
                      {item.reversedCents == null
                        ? "—"
                        : formatCashMoney(item.reversedCents)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("cash.receipts.netShort")}</dt>
                    <dd>{formatCashMoney(item.amountCents)}</dd>
                  </div>
                </dl>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="cash-receipts-note">{t("cash.receipts.noPayments")}</p>
      )}
      <p className="cash-receipts-note">{t("cash.receipts.drawerHint")}</p>

      <section className="cash-refunds-period">
        <header>
          <RotateCcw size={18} aria-hidden="true" />
          <div>
            <h4>{t("cash.receipts.periodTitle")}</h4>
            <p>{t("cash.receipts.periodBasis")}</p>
          </div>
        </header>
        {refunds ? (
          <>
            <dl className="cash-refunds-totals">
              <div>
                <dt>
                  {t("cash.receipts.periodTotal", { count: refunds.count })}
                </dt>
                <dd>{formatCashMoney(refunds.totalCents)}</dd>
              </div>
              <div>
                <dt>{t("cash.receipts.electronicRefunds")}</dt>
                <dd>{formatCashMoney(refunds.electronicCents)}</dd>
              </div>
              <div>
                <dt>{t("cash.receipts.cashRefunds")}</dt>
                <dd>{formatCashMoney(refunds.cashCents)}</dd>
              </div>
            </dl>
            {refunds.cashFromOtherRegistersCents > 0 && (
              <p className="cash-refunds-origin-note">
                {t("cash.receipts.otherDrawer", {
                  amount: formatCashMoney(refunds.cashFromOtherRegistersCents),
                })}
              </p>
            )}
            {refunds.items.length > 0 && (
              <details className="cash-refunds-detail">
                <summary>
                  {t("cash.receipts.seeRefunds", {
                    count: refunds.items.length,
                  })}
                </summary>
                <ol>
                  {refunds.items.map((refund) => (
                    <li key={refund.id}>
                      <div>
                        <strong>
                          {paymentMethodLabel(t, refund.method)} ·{" "}
                          {t(
                            refund.kind === "VOID"
                              ? "cash.receipts.void"
                              : "cash.receipts.refund",
                          )}
                        </strong>
                        <span>{formatCashDate(t, refund.createdAt)}</span>
                        <span>{refund.reason}</span>
                        {refund.originalCashRegisterId !==
                          summary.cashRegister.id && (
                          <small>{t("cash.receipts.otherRegister")}</small>
                        )}
                      </div>
                      <strong>{formatCashMoney(refund.amountCents)}</strong>
                    </li>
                  ))}
                </ol>
                {refunds.truncated && (
                  <p className="cash-receipts-note">
                    {t("cash.receipts.truncated", {
                      count: refunds.items.length,
                    })}
                  </p>
                )}
              </details>
            )}
            {refunds.count === 0 && (
              <p className="cash-receipts-note">
                {t("cash.receipts.noRefunds")}
              </p>
            )}
          </>
        ) : (
          <p className="cash-receipts-note">
            {t("cash.receipts.breakdownUnavailable")}
          </p>
        )}
      </section>
    </section>
  );
}
