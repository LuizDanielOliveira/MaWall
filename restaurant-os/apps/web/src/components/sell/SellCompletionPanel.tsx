import "./sell-locale";
import { Suspense, useEffect, useRef, useState } from "react";
import { Check, FileText, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { api, type Bill } from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import { operatorErrorMessage } from "../../lib/operator-error";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { Button } from "../../ui/components/Button";
import { formatCurrency } from "../../ui/formatters";
import { PrintButton } from "../documents/PrintButton";

const FiscalBillStrip = retryableLazyComponent(() =>
  import("../settings/fiscal/fiscal-bill-entry").then((module) =>
    module.loadFiscalBillStrip(),
  ),
);

type Props = {
  token: string;
  bill: Bill;
  onBillChange: (bill: Bill) => void;
  onBusyChange: (busy: boolean) => void;
};

/** Payment and financial closing are separate, authoritative operations. */
export default function SellCompletionPanel({
  token,
  bill,
  onBillChange,
  onBusyChange,
}: Props) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { settings, isLoading: settingsLoading } = useBranchSettingsContext();
  const client = useQueryClient();
  const canClose = can("bill.close");
  const canPrint = can("document.print_bill");
  const printCustomerBill = settings?.printCustomerBill === true;
  const printEnabled = canPrint && printCustomerBill;
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [autoReceipt, setAutoReceipt] = useState(false);
  const [receiptOutcome, setReceiptOutcome] = useState<boolean | null>(null);
  const [recipientDraft, setRecipientDraft] = useState(false);
  const requestBusy = useRef(false);
  const alive = useRef(true);
  const closed = bill.status === "CLOSED";
  const paid = bill.status === "PAID" && bill.paidCents >= bill.totalCents;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      onBusyChange(false);
    };
  }, [onBusyChange]);
  useEffect(() => {
    onBusyChange(closing || (autoReceipt && printEnabled));
  }, [closing, autoReceipt, printEnabled, onBusyChange]);

  function accept(current: Bill, automatic: boolean, recovered = false) {
    if (!alive.current || current.id !== bill.id) return;
    onBillChange(current);
    client.setQueryData(["bills", "detail", current.id], current);
    void client.invalidateQueries({ queryKey: ["bills"] });
    void client.invalidateQueries({ queryKey: ["orders"] });
    setUnknown(false);
    if (current.status === "CLOSED") {
      setError(null);
      setAutoReceipt(automatic);
      // Reconciliation can discover a successful close whose response was
      // lost. The device watcher must also keep that confirmed bill alive.
      if (recovered)
        window.dispatchEvent(
          new window.CustomEvent("mawall:bill-closed", {
            detail: { billId: current.id },
          }),
        );
    }
  }

  async function finish() {
    if (
      requestBusy.current ||
      !canClose ||
      !paid ||
      closed ||
      unknown ||
      recipientDraft
    )
      return;
    requestBusy.current = true;
    setClosing(true);
    setError(null);
    try {
      const current = await api.closeBill(token, bill.id);
      accept(current, true);
    } catch (cause) {
      // A lost response can hide a successful close. Read it back; never
      // repeat the payment command to repair a closing or printing failure.
      try {
        const current = await api.bill(token, bill.id);
        accept(current, true, true);
        if (alive.current && current.status !== "CLOSED") {
          setError(operatorErrorMessage(cause, t, t("sell.finish.failed")));
        }
      } catch {
        if (alive.current) {
          setUnknown(true);
          setError(t("sell.finish.unknown"));
        }
      }
    } finally {
      requestBusy.current = false;
      if (alive.current) setClosing(false);
    }
  }

  async function refresh() {
    if (requestBusy.current) return;
    requestBusy.current = true;
    setClosing(true);
    try {
      const current = await api.bill(token, bill.id);
      if (alive.current) setError(null);
      accept(current, true, true);
    } catch (cause) {
      if (alive.current) {
        setError(operatorErrorMessage(cause, t, t("sell.finish.unknown")));
      }
    } finally {
      requestBusy.current = false;
      if (alive.current) setClosing(false);
    }
  }

  if (bill.status === "CANCELLED") return null;

  return (
    <section className="sell-completion" aria-label={t("sell.finish.aria")}>
      <Suspense
        fallback={<p role="status">{t("sell.finish.loadingFiscal")}</p>}
      >
        <FiscalBillStrip
          billId={bill.id}
          billStatus={bill.status}
          onRecipientDraftChange={setRecipientDraft}
          recipientDisabled={closing}
        />
      </Suspense>

      {paid || closed || unknown ? (
        <div className="sell-completion-state" aria-busy={closing}>
          <strong>
            {closed ? <Check size={17} aria-hidden="true" /> : null}
            {t(closed ? "sell.finish.closed" : "sell.finish.pending")}
          </strong>
          <p>{t(closed ? "sell.finish.closedHint" : "sell.finish.hint")}</p>
          {!closed && canClose ? (
            <Button
              className="sell-finish-action"
              variant="primary"
              disabled={closing || recipientDraft || (!paid && !unknown)}
              onClick={() => void (unknown ? refresh() : finish())}
            >
              {t(
                closing
                  ? "sell.finish.finishing"
                  : unknown
                    ? "sell.finish.checkStatus"
                    : error
                      ? "sell.finish.retry"
                      : "sell.finish.action",
              )}
            </Button>
          ) : !closed ? (
            <>
              <p className="sell-receive-blocked">
                {t("sell.finish.noPermission")}
              </p>
              <Button
                variant="ghost"
                disabled={closing}
                onClick={() => void refresh()}
              >
                {t("sell.finish.checkStatus")}
              </Button>
            </>
          ) : null}
          {recipientDraft ? (
            <p role="status">{t("sell.finish.saveRecipient")}</p>
          ) : null}
          {error ? (
            <p className="sell-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}

      {closed && printEnabled ? (
        <div className="sell-completion-documents">
          <PrintButton
            load={(printToken) => api.documents.finalBill(printToken, bill.id)}
            escposPath={`bills/${bill.id}/final-bill`}
            reference={{ type: "bill", id: bill.id }}
            permission="document.print_bill"
            enabled={printCustomerBill}
            autoOpen={autoReceipt}
            onClosed={({ impresso }) => {
              setAutoReceipt(false);
              setReceiptOutcome(impresso);
            }}
            label={t(
              receiptOutcome === true
                ? "sell.finish.reprint"
                : "sell.finish.print",
            )}
            icon={<FileText size={16} aria-hidden="true" />}
          />
          <p className="sell-completion-hint">{t("sell.finish.receiptHint")}</p>
          {receiptOutcome === false ? (
            <p role="status">{t("sell.finish.paperPending")}</p>
          ) : null}
        </div>
      ) : null}
      {closed && !settings ? (
        <p className="sell-completion-hint" role="status">
          {t(
            settingsLoading
              ? "sell.finish.loadingPrintSettings"
              : "sell.finish.printSettingsUnavailable",
          )}
        </p>
      ) : closed && !printCustomerBill ? (
        <p className="sell-completion-hint">{t("sell.finish.printDisabled")}</p>
      ) : closed && !canPrint ? (
        <p className="sell-completion-hint">
          {t("sell.finish.printPermission")}
        </p>
      ) : null}

      {printEnabled && bill.payments && bill.payments.length > 0 ? (
        <details className="sell-completion-payments">
          <summary>{t("sell.finish.paymentReceipts")}</summary>
          <p>{t("sell.finish.paymentHint")}</p>
          {bill.payments.map((payment) => (
            <PrintButton
              key={payment.id}
              load={(printToken) =>
                api.documents.paymentReceipt(printToken, payment.id)
              }
              escposPath={`payments/${payment.id}/receipt`}
              reference={{ type: "payment", id: payment.id }}
              permission="document.print_bill"
              enabled={printCustomerBill}
              label={t("sell.finish.paymentReceipt", {
                amount: formatCurrency(payment.amountCents),
              })}
              icon={<Printer size={15} aria-hidden="true" />}
            />
          ))}
        </details>
      ) : null}
    </section>
  );
}
