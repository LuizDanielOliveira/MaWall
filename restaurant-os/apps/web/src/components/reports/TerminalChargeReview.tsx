import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { newIdempotencyKey, type ChargeNeedingAttention } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import {
  operatorErrorMessage,
  serverErrorCode,
} from "../../lib/operator-error";
import {
  terminalReviewApi,
  type TerminalReviewView,
  type TerminalReviewVerdict,
} from "../../lib/terminal-review-api";
import { formatCurrency } from "../../ui/formatters";

type Action = TerminalReviewVerdict | "adopt" | "refund";
type Props = {
  token: string | null;
  scopeKey: string;
  charge: ChargeNeedingAttention;
  canReview: () => boolean;
  canRefund: () => boolean;
  onClose: () => void;
};
function permits(view: TerminalReviewView, action: Action) {
  return (
    view.protocol === "orders" &&
    !view.settled &&
    (action === "adopt" || action === "refund"
      ? view.phase === "LATE_PAYMENT"
      : view.phase === "REVIEW" || view.phase === "REVIEW_SEARCHING")
  );
}

export function TerminalChargeReview(props: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const id = useId();
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [orderId, setOrderId] = useState("");
  const [referenceRequired, setReferenceRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const mounted = useRef(true);
  const sending = useRef(false);
  const request = useRef<AbortController | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const gestures = useRef(new Map<string, string>());
  const query = useQuery({
    queryKey: ["terminal-review", props.scopeKey, props.charge.id],
    queryFn: ({ signal }) =>
      terminalReviewApi.read(props.token as string, props.charge.id, signal),
    enabled: Boolean(props.token),
    staleTime: 0,
  });
  useEffect(() => {
    mounted.current = true;
    panelRef.current?.focus();
    return () => {
      mounted.current = false;
      request.current?.abort();
    };
  }, []);
  useEffect(
    () => () => request.current?.abort(),
    [props.scopeKey, props.token],
  );
  const authority = props.canReview();
  const refundAuthority = props.canRefund();
  useEffect(() => {
    if (!authority || (action === "refund" && !refundAuthority))
      request.current?.abort();
  }, [authority, refundAuthority, action]);

  async function confirm() {
    const chosen = action;
    const why = reason.trim();
    const needsOrder =
      referenceRequired && (chosen === "refund" || chosen === "adopt");
    const start = latest.current;
    if (
      sending.current ||
      !chosen ||
      !start.token ||
      !start.canReview() ||
      (needsOrder && !orderId.trim()) ||
      (chosen === "refund" &&
        (!start.canRefund() ||
          why.length < 3 ||
          why.length > 280 ||
          (referenceRequired && !orderId.trim())))
    )
      return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    request.current = controller;
    const sameScope = () =>
      mounted.current &&
      !controller.signal.aborted &&
      latest.current.scopeKey === start.scopeKey &&
      latest.current.token === start.token &&
      latest.current.charge.id === start.charge.id;
    const signature = JSON.stringify([
      start.charge.id,
      chosen,
      chosen === "refund" ? why : null,
      needsOrder ? orderId.trim() : null,
    ]);
    const key = gestures.current.get(signature) ?? newIdempotencyKey();
    gestures.current.set(signature, key);
    try {
      const fresh = await terminalReviewApi.read(
        start.token,
        start.charge.id,
        controller.signal,
      );
      if (!sameScope()) return;
      queryClient.setQueryData(
        ["terminal-review", start.scopeKey, start.charge.id],
        fresh,
      );
      if (
        !latest.current.canReview() ||
        (chosen === "refund" && !latest.current.canRefund()) ||
        fresh.chargeId !== start.charge.id ||
        fresh.amountCents !== start.charge.amountCents ||
        fresh.billId !== start.charge.billId ||
        fresh.billSplitId !== start.charge.billSplitId ||
        !permits(fresh, chosen)
      ) {
        setError(t("reports.terminalReview.changed"));
        return;
      }
      const response =
        chosen === "refund"
          ? await terminalReviewApi.refund(
              start.token,
              start.charge.id,
              why,
              key,
              controller.signal,
              referenceRequired ? orderId.trim() : undefined,
            )
          : chosen === "adopt"
            ? await terminalReviewApi.adopt(
                start.token,
                start.charge.id,
                key,
                controller.signal,
                needsOrder ? orderId.trim() : undefined,
              )
            : await terminalReviewApi.review(
                start.token,
                start.charge.id,
                chosen,
                key,
                controller.signal,
              );
      if (!sameScope()) return;
      if (
        response.chargeId !== start.charge.id ||
        (chosen === "refund" &&
          (!("queued" in response) || response.queued !== true))
      ) {
        setError(t("reports.terminalReview.changed"));
        return;
      }
      gestures.current.delete(signature);
      for (const name of [
        "payment-charges-attention",
        "terminal-review",
        "operational-alerts",
        "bills",
        "billing",
        "reports",
      ]) {
        void queryClient.invalidateQueries({ queryKey: [name] });
      }
      setResult(
        t(
          chosen === "refund"
            ? "reports.terminalReview.refundQueued"
            : "reports.terminalReview.reviewSaved",
        ),
      );
      setAction(null);
    } catch (failure) {
      if (sameScope()) {
        const needsReference =
          (chosen === "refund" || chosen === "adopt") &&
          serverErrorCode(failure) === "TERMINAL_ORDER_REFERENCE_REQUIRED";
        if (needsReference) setReferenceRequired(true);
        setError(
          needsReference
            ? t("reports.terminalReview.orderReferenceHint")
            : operatorErrorMessage(
                failure,
                t,
                t("reports.terminalReview.failed"),
              ),
        );
        if (
          failure instanceof ApiError &&
          failure.status >= 400 &&
          failure.status < 500 &&
          failure.status !== 408
        )
          gestures.current.delete(signature);
      }
    } finally {
      sending.current = false;
      if (request.current === controller) request.current = null;
      if (mounted.current) setBusy(false);
    }
  }
  const view = query.data;
  const disabled =
    busy ||
    !authority ||
    !query.isSuccess ||
    query.isFetching ||
    Boolean(result);
  const actions: Action[] = [
    "approved_on_device",
    "not_approved_on_device",
    "adopt",
    "refund",
  ];
  return (
    <div
      className="rep-refund-review"
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
    >
      <header>
        <strong id={`${id}-title`}>{t("reports.terminalReview.title")}</strong>
        <button
          className="ds-btn ds-btn-secondary ds-btn-sm"
          type="button"
          disabled={busy}
          onClick={props.onClose}
        >
          {t("common.close")}
        </button>
      </header>
      <p>
        {t("reports.terminalReview.amount", {
          amount: formatCurrency(props.charge.amountCents),
        })}
      </p>
      {view?.device && <p>{view.device.label}</p>}
      <p>{t("reports.terminalReview.providerAuthority")}</p>
      {query.isPending && <p role="status">{t("reports.stuck.loading")}</p>}
      {query.isError && (
        <p role="alert">
          {t("reports.stuck.error")}{" "}
          <button
            type="button"
            className="ds-btn ds-btn-secondary ds-btn-sm"
            onClick={() => void query.refetch()}
          >
            {t("common.retry")}
          </button>
        </p>
      )}
      {!authority && (
        <p>{t("billing.providerRefund.review.refreshRequired")}</p>
      )}
      {view && !result && (
        <div className="rep-refund-review__actions">
          {actions
            .filter(
              (entry) =>
                permits(view, entry) && (entry !== "refund" || refundAuthority),
            )
            .map((entry) => (
              <button
                key={entry}
                type="button"
                className="ds-btn ds-btn-secondary ds-btn-sm"
                disabled={disabled}
                aria-pressed={action === entry}
                onClick={() => {
                  setAction(entry);
                  setError(null);
                }}
              >
                {t(`reports.terminalReview.actions.${entry}`)}
              </button>
            ))}
          {!actions.some((entry) => permits(view, entry)) && (
            <p>{t("reports.terminalReview.changed")}</p>
          )}
        </div>
      )}
      {action && (
        <section>
          <p>{t(`reports.terminalReview.confirm.${action}`)}</p>
          {action === "refund" && (
            <label htmlFor={`${id}-reason`}>
              {t("reports.terminalReview.reason")}
              <textarea
                id={`${id}-reason`}
                value={reason}
                minLength={3}
                maxLength={280}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          )}
          {(action === "refund" || action === "adopt") && referenceRequired && (
            <label htmlFor={`${id}-order-reference`}>
              {t("reports.terminalReview.orderReference")}
              <input
                id={`${id}-order-reference`}
                type="text"
                autoComplete="off"
                value={orderId}
                maxLength={64}
                disabled={busy}
                aria-describedby={`${id}-order-reference-hint`}
                onChange={(event) => setOrderId(event.target.value)}
              />
              <span id={`${id}-order-reference-hint`}>
                {t("reports.terminalReview.orderReferenceHint")}
              </span>
            </label>
          )}
          <button
            type="button"
            className="ds-btn ds-btn-primary ds-btn-sm"
            disabled={
              disabled ||
              (referenceRequired &&
                (action === "refund" || action === "adopt") &&
                !orderId.trim()) ||
              (action === "refund" &&
                (reason.trim().length < 3 ||
                  (referenceRequired && !orderId.trim())))
            }
            aria-busy={busy}
            onClick={() => void confirm()}
          >
            {t("reports.terminalReview.confirmAction")}
          </button>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {result && <p role="status">{result}</p>}
    </div>
  );
}
