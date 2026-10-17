import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ReceiptText } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/use-auth";
import { api, ApiError, type Bill } from "../../lib/api";
import { haptic } from "../../lib/haptics";
import {
  applyWaiterHandoffReceipt,
  captureWaiterHandoffTarget,
} from "../../lib/waiter-bill-handoff-cache";
import { formatDateTime } from "../../ui/formatters";
import { paymentMethodLabel } from "../../ui/status";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import {
  billRemainingCents,
  hasWaiterConsumption,
  money,
  openSessionOf,
  tableHasPendingProduction,
  useBillBySession,
  useSessionDetail,
  useWaiterTables,
} from "../waiter-data";
import { useWaiterDemo } from "../waiter-demo-data";
import { WaiterReceiptDeclaration } from "../WaiterReceiptDeclaration";

/** Waiters report external receipts; only cashier review creates payment. */
export function WaiterCheckout() {
  const { t } = useTranslation();
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const { demoMode } = useWaiterDemo();
  const client = useQueryClient();
  const { blockBillRequestWithPendingProduction, allowPartialPayments } =
    useOperationalFlags(token);
  const { data: tables, isLoading: tablesLoading } = useWaiterTables();
  const table = tables?.find((candidate) => candidate.id === tableId);
  const tableSession = table ? openSessionOf(table) : null;
  const { data: detail, isLoading: detailLoading } = useSessionDetail(
    tableSession?.id,
  );
  const {
    data: sessionBill,
    isLoading: billLoading,
    isError: billError,
    error: billErrorDetail,
    refetch: refetchBill,
  } = useBillBySession(tableSession?.id);
  const session = detail ?? tableSession;
  const bill = (sessionBill ??
    detail?.bill ??
    tableSession?.bill ??
    null) as Bill | null;
  const [note, setNote] = useState<{ billId: string; value: string } | null>(
    null,
  );
  const noteText = note && note.billId === bill?.id ? note.value : "";
  const [error, setError] = useState<{
    billId: string;
    message: string;
  } | null>(null);
  const inFlight = useRef(new Set<string>());
  const canViewBill = Boolean(user?.permissions.includes("bill.view"));
  const canRequest = Boolean(
    user?.permissions.includes("bill.request_payment"),
  );
  const scope = `${token ?? ""}:${user?.tenantId ?? ""}:${user?.branchId ?? ""}:${canViewBill}:${canRequest}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const remaining = billRemainingCents(bill);
  const draft =
    session?.orders?.some((order) => order.status === "DRAFT") ?? false;
  const pendingProduction = Boolean(
    table &&
    tableHasPendingProduction({
      ...table,
      sessions: session
        ? [{ ...session, waiterId: session.waiterId ?? null }]
        : table.sessions,
    }),
  );
  const blocked = demoMode
    ? t("waiter.demo.readOnly")
    : !canViewBill
      ? t("waiter.intelligence.billHidden")
      : !canRequest
        ? t("waiter.permissions.billRequest")
        : draft
          ? t("waiter.detail.hintDraft")
          : blockBillRequestWithPendingProduction && pendingProduction
            ? t("waiter.detail.closeBillBlocked")
            : null;

  const requestBill = useMutation({
    mutationFn: async (intent: {
      billId: string;
      sessionId: string;
      note: string;
      scope: string;
      target: ReturnType<typeof captureWaiterHandoffTarget>;
    }) => {
      if (
        !token ||
        !canRequest ||
        !canViewBill ||
        blocked ||
        bill?.id !== intent.billId ||
        bill.status !== "OPEN"
      ) {
        throw new Error(blocked ?? t("waiter.detail.errors.requestBill"));
      }
      return api.requestBill(
        token,
        intent.billId,
        intent.note ? { note: intent.note } : {},
      );
    },
    onSuccess: (updated, intent) => {
      if (scopeRef.current !== intent.scope) return;
      if (!applyWaiterHandoffReceipt(client, intent.target, updated)) return;
      haptic("success");
      setError(null);
      // A fresh read follows the canceled one so a concurrent cashier update
      // is observed even when its realtime event arrived during the request.
      for (const queryKey of [
        ["bill", "session", intent.sessionId],
        ["tables"],
        ["table-session-detail", intent.sessionId],
        ["bills"],
      ]) {
        void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
      }
    },
    onError: (failure, intent) => {
      if (scopeRef.current !== intent.scope) return;
      haptic("error");
      setError({
        billId: intent.billId,
        message:
          failure instanceof ApiError || failure instanceof Error
            ? failure.message
            : t("waiter.detail.errors.requestBill"),
      });
    },
    onSettled: (_result, _error, intent) => {
      inFlight.current.delete(intent.billId);
    },
  });

  const goBack = () => navigate(`/tables/${tableId}`);
  const backbar = (
    <div className="wt-backbar">
      <button
        type="button"
        className="wt-iconbtn"
        aria-label={t("waiter.detail.backAria")}
        onClick={goBack}
      >
        <ArrowLeft size={20} />
      </button>
      <h1>{t("waiter.checkout.header", { code: table?.code ?? "" })}</h1>
    </div>
  );

  if (!canViewBill) {
    return (
      <div className="wt-page wt-checkout-page">
        {backbar}
        <div className="wt-empty" role="status">
          {t("waiter.intelligence.billHidden")}
        </div>
      </div>
    );
  }

  if (!table || !tableSession || !bill) {
    const loading =
      tablesLoading ||
      (Boolean(tableSession) && (detailLoading || billLoading));
    const failed =
      billError &&
      (!(billErrorDetail instanceof ApiError) ||
        billErrorDetail.status !== 404);
    const title = loading
      ? t("waiter.tables.loading")
      : !table
        ? t("waiter.detail.notFound")
        : !tableSession
          ? t("waiter.detail.errors.noSession")
          : failed
            ? t("waiter.checkout.errors.billUnavailable")
            : t("waiter.checkout.errors.sessionWithoutBill");
    return (
      <div className="wt-page wt-checkout-page">
        {backbar}
        <div
          className={`wt-empty ${failed ? "wt-empty-error" : ""}`}
          role={failed ? "alert" : "status"}
        >
          <span>{title}</span>
          {!loading && tableSession && (
            <>
              <small>
                {failed && billErrorDetail instanceof Error
                  ? billErrorDetail.message
                  : t("waiter.checkout.errors.sessionWithoutBillHint")}
              </small>
              <button
                type="button"
                className="wt-btn"
                onClick={() => void refetchBill()}
              >
                {t("waiter.shell.retry")}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const statusKey =
    bill.status === "CLOSED"
      ? "closed"
      : bill.status === "PAID"
        ? bill.totalCents === 0
          ? "noBalance"
          : "paid"
        : bill.status === "CANCELLED"
          ? "cancelled"
          : bill.status === "OPEN"
            ? "open"
            : "waiting";
  const awaitingRequest =
    bill.status === "OPEN" &&
    (bill.totalCents > 0 || hasWaiterConsumption(bill, session?.orders));
  const sending =
    requestBill.isPending && requestBill.variables?.billId === bill.id;
  const submit = () => {
    if (
      !session ||
      sending ||
      blocked ||
      !awaitingRequest ||
      inFlight.current.has(bill.id)
    )
      return;
    inFlight.current.add(bill.id);
    setError(null);
    requestBill.mutate({
      billId: bill.id,
      sessionId: session.id,
      note: noteText.trim(),
      scope,
      target: captureWaiterHandoffTarget(client, bill, session.id),
    });
  };

  return (
    <div className="wt-page wt-checkout-page">
      {backbar}
      <section
        className="wt-panel wt-cashier-handoff"
        aria-labelledby="waiter-cashier-title"
      >
        <ReceiptText size={24} aria-hidden="true" />
        <h2 id="waiter-cashier-title">
          {t(`waiter.checkout.handoff.${statusKey}Title`)}
        </h2>
        <p role="status">{t(`waiter.checkout.handoff.${statusKey}Body`)}</p>
        <div className="wt-payment-balance">
          <span>{t("waiter.checkout.receipt.remaining")}</span>
          <strong>{money(remaining)}</strong>
        </div>
        <p>
          {t("waiter.checkout.heroDetail", {
            total: money(bill.totalCents),
            paid: money(bill.paidCents),
          })}
        </p>
        <p>{t("waiter.checkout.handoff.cashierOnly")}</p>
      </section>
      {billError && (
        <div className="wt-toast-error" role="alert">
          {t("waiter.checkout.errors.staleBill")}
        </div>
      )}
      <WaiterReceiptDeclaration
        key={bill.id}
        bill={bill}
        sessionId={session?.id ?? tableSession.id}
        blocked={blocked}
        readReady={Boolean(sessionBill) && !billError}
        allowPartialPayments={allowPartialPayments}
      />
      <section className="wt-panel" aria-label={t("waiter.detail.billSummary")}>
        <h2>{t("waiter.detail.billSummary")}</h2>
        <ul className="wt-cashier-handoff-items">
          {(bill.items ?? []).map((item) => (
            <li key={item.id}>
              <span>
                {item.quantity} × {item.nameSnapshot}
              </span>
              <strong>{money(item.totalCents)}</strong>
            </li>
          ))}
        </ul>
        <dl className="wt-cashier-handoff-totals">
          <div>
            <dt>{t("waiter.detail.lineSubtotal")}</dt>
            <dd>{money(bill.subtotalCents)}</dd>
          </div>
          <div>
            <dt>{t("waiter.detail.lineService")}</dt>
            <dd>{money(bill.serviceFeeCents)}</dd>
          </div>
          <div>
            <dt>{t("waiter.detail.lineDiscount")}</dt>
            <dd>{money(bill.discountCents)}</dd>
          </div>
          <div>
            <dt>{t("waiter.detail.lineTotal")}</dt>
            <dd>{money(bill.totalCents)}</dd>
          </div>
        </dl>
      </section>
      {(bill.splits?.length ?? 0) > 0 && (
        <section
          className="wt-panel"
          aria-label={t("waiter.checkout.splitTitle")}
        >
          <h2>{t("waiter.checkout.splitTitle")}</h2>
          <ul className="wt-cashier-handoff-items">
            {bill.splits!.map((split, index) => {
              const paid = (split.payments ?? []).reduce(
                (sum, payment) =>
                  sum +
                  payment.amountCents -
                  (payment.reversals ?? []).reduce(
                    (total, reversal) => total + reversal.amountCents,
                    0,
                  ),
                0,
              );
              return (
                <li key={split.id}>
                  <span>
                    {split.name ??
                      t("waiter.checkout.splitFallback", { count: index + 1 })}
                  </span>
                  <span>
                    {t("waiter.checkout.handoff.splitBalance", {
                      total: money(split.totalCents),
                      remaining: money(Math.max(0, split.totalCents - paid)),
                    })}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {(bill.payments?.length ?? 0) > 0 && (
        <section
          className="wt-panel wt-payments-panel"
          aria-label={t("waiter.detail.paymentsTitle")}
        >
          <h2>{t("waiter.detail.paymentsTitle")}</h2>
          <div className="wt-payment-list">
            {bill.payments!.map((payment) => {
              const reversed = (payment.reversals ?? []).reduce(
                (sum, reversal) => sum + reversal.amountCents,
                0,
              );
              return (
                <div key={payment.id} className="wt-payment-row">
                  <div>
                    <strong>{paymentMethodLabel[payment.method]}</strong>
                    <span>
                      {payment.createdAt
                        ? formatDateTime(payment.createdAt)
                        : "—"}
                      {payment.note ? ` · ${payment.note}` : ""}
                    </span>
                    {reversed > 0 && (
                      <small>
                        {t("waiter.checkout.handoff.reversed", {
                          amount: money(reversed),
                        })}
                      </small>
                    )}
                  </div>
                  <strong>{money(payment.amountCents - reversed)}</strong>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {awaitingRequest && (
        <section className="wt-panel">
          <label className="wt-note-field">
            <span>{t("waiter.checkout.handoff.noteLabel")}</span>
            <textarea
              value={noteText}
              maxLength={500}
              disabled={sending}
              onChange={(event) =>
                setNote({ billId: bill.id, value: event.target.value })
              }
            />
          </label>
          {blocked && <p className="wt-blocked-reason">{blocked}</p>}
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={sending || Boolean(blocked)}
            onClick={submit}
          >
            {sending
              ? t("waiter.detail.closing")
              : t("waiter.detail.closeBill")}
          </button>
        </section>
      )}
      {error?.billId === bill.id && (
        <div className="wt-toast-error" role="alert">
          {error.message}
        </div>
      )}
      <button type="button" className="wt-btn" onClick={goBack}>
        {t("waiter.checkout.handoff.backToTable")}
      </button>
    </div>
  );
}
