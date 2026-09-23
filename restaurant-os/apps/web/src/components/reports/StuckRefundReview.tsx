import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { api, type ChargeNeedingAttention } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

type Props = {
  token: string | null;
  scopeKey: string;
  charge: ChargeNeedingAttention;
  canReview: () => boolean;
  reloadCharge: () => Promise<ChargeNeedingAttention | undefined>;
  onClose: () => void;
};

function canCloseWithoutCapture(charge: ChargeNeedingAttention) {
  return (
    charge.refundIntent?.amountCents === charge.amountCents &&
    ["EXPIRED", "FAILED", "CANCELLED"].includes(charge.status) &&
    !charge.paidAt &&
    !charge.settledAt &&
    !(Number(charge.refundIntent?.providerRefundedCents) > 0)
  );
}

/** Review the persisted refund, independently of an operational alert's status. */
export function StuckRefundReview(props: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const latest = useRef(props);
  latest.current = props;
  const mounted = useRef(true);
  const sending = useRef(false);
  const request = useRef<AbortController | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [action, setAction] = useState<"redrive" | "close" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    panel.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(
    () => () => request.current?.abort(),
    [props.scopeKey, props.token],
  );

  const intent = props.charge.refundIntent;
  const authority = props.canReview();
  useEffect(() => {
    if (!authority) request.current?.abort();
  }, [authority]);
  const active = intent?.status === "DEAD_LETTER" && Boolean(intent.id);
  const allowed = active && authority && !busy && !result;
  const closeAllowed = canCloseWithoutCapture(props.charge);

  async function confirm() {
    const chosen = action;
    const why = reason.trim();
    const start = latest.current;
    const intentId = start.charge.refundIntent?.id;
    if (
      sending.current ||
      !chosen ||
      !start.token ||
      !intentId ||
      why.length < 8 ||
      why.length > 200 ||
      !start.canReview() ||
      start.charge.refundIntent?.status !== "DEAD_LETTER"
    )
      return;
    sending.current = true;
    request.current = new AbortController();
    setBusy(true);
    setError(null);
    try {
      // A fresh read must still name the same intent; no mutation is used to discover it.
      const current = await start.reloadCharge();
      const now = latest.current;
      if (
        !mounted.current ||
        now.token !== start.token ||
        now.scopeKey !== start.scopeKey
      )
        return;
      if (
        !now.canReview() ||
        current?.id !== start.charge.id ||
        current.refundIntent?.id !== intentId ||
        current.refundIntent.status !== "DEAD_LETTER" ||
        (chosen === "close" && !canCloseWithoutCapture(current))
      ) {
        setError(t("billing.providerRefund.review.changed"));
        return;
      }
      // apiFetch coordinates the existing step-up MFA and canonical confirmation.
      const response =
        chosen === "redrive"
          ? await api.payments.redriveRefundDeadLetter(start.token, intentId, {
              reason: why,
              signal: request.current.signal,
            })
          : await api.payments.closeRefundDeadLetter(start.token, intentId, {
              reason: why,
              signal: request.current.signal,
            });
      for (const key of [
        "payment-charges-attention",
        "operational-alerts",
        "bills",
        "billing",
        "reports",
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      if (
        !mounted.current ||
        latest.current.scopeKey !== start.scopeKey ||
        latest.current.token !== start.token
      )
        return;
      const confirmedClose =
        response.status === "SUCCEEDED" && response.outcome === "NOT_CAPTURED";
      const confirmedQueue =
        response.status === "PENDING" ||
        response.status === "RETRYING" ||
        response.status === "PROCESSING";
      if (
        response.refundIntentId !== intentId ||
        !(chosen === "close" ? confirmedClose : confirmedQueue)
      ) {
        setError(t("billing.providerRefund.review.changed"));
        return;
      }
      setResult(
        t(
          confirmedClose
            ? "billing.providerRefund.notCaptured"
            : "alerts.toasts.refundRedriven",
        ),
      );
      setAction(null);
      setReason("");
    } catch (failure) {
      if (
        mounted.current &&
        latest.current.scopeKey === start.scopeKey &&
        latest.current.token === start.token
      ) {
        setError(
          failure instanceof Error
            ? failure.message
            : t("billing.providerRefund.unknownError"),
        );
      }
    } finally {
      sending.current = false;
      request.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <div
      className="rep-refund-review"
      ref={panel}
      tabIndex={-1}
      aria-label={t("billing.providerRefund.review.title")}
    >
      <header>
        <strong>{t("billing.providerRefund.review.title")}</strong>
        <button
          className="ds-btn ds-btn-secondary ds-btn-sm"
          type="button"
          disabled={busy}
          onClick={props.onClose}
        >
          {t("alerts.refundDeadLetter.cancel")}
        </button>
      </header>
      <p>
        {props.charge.provider} ·{" "}
        <span title={props.charge.id}>
          #{props.charge.id.slice(-8).toUpperCase()}
        </span>{" "}
        ·{" "}
        {t("billing.providerRefund.review.chargeAmount", {
          amount: formatCurrency(props.charge.amountCents),
        })}
      </p>
      {intent && (
        <p>
          {t("alerts.refundDeadLetter.amount", {
            amount: formatCurrency(intent.amountCents),
          })}
        </p>
      )}
      <p>{t("billing.providerRefund.review.explanation")}</p>
      {result && <p role="status">{result}</p>}
      {!result && !allowed && !busy && (
        <p role="status">
          {t(
            active
              ? "billing.providerRefund.review.refreshRequired"
              : "billing.providerRefund.review.changed",
          )}
        </p>
      )}
      {!result && active && (
        <>
          <div className="rep-refund-review-actions">
            <button
              type="button"
              className="ds-btn ds-btn-secondary"
              disabled={!allowed}
              aria-expanded={action === "redrive"}
              onClick={() => {
                setAction("redrive");
                setReason("");
                setError(null);
              }}
            >
              {t("alerts.refundDeadLetter.redrive")}
            </button>
            <button
              type="button"
              className="ds-btn ds-btn-danger-outline"
              disabled={!allowed || !closeAllowed}
              aria-expanded={action === "close"}
              onClick={() => {
                setAction("close");
                setReason("");
                setError(null);
              }}
            >
              {t("alerts.refundDeadLetter.close")}
            </button>
          </div>
          {!closeAllowed && (
            <p>{t("billing.providerRefund.review.capturePresent")}</p>
          )}
          {action && (
            <div className="rep-refund-review-form">
              <p>
                {t(
                  action === "redrive"
                    ? "alerts.refundDeadLetter.redriveHelp"
                    : "alerts.refundDeadLetter.closeHelp",
                )}
              </p>
              {action === "close" && (
                <p role="alert">
                  {t("billing.providerRefund.review.providerCheck")}{" "}
                  {t("alerts.refundDeadLetter.closeWarning")}
                </p>
              )}
              <label>
                {t("alerts.refundDeadLetter.reasonLabel")}
                <textarea
                  className="ds-input"
                  rows={3}
                  maxLength={200}
                  disabled={!allowed}
                  value={reason}
                  placeholder={t("alerts.refundDeadLetter.reasonPlaceholder")}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button
                type="button"
                className={`ds-btn ${action === "close" ? "ds-btn-danger" : "ds-btn-primary"}`}
                disabled={
                  !allowed ||
                  reason.trim().length < 8 ||
                  (action === "close" && !closeAllowed)
                }
                onClick={() => void confirm()}
              >
                {busy
                  ? t("billing.providerRefund.sending")
                  : t(
                      action === "redrive"
                        ? "alerts.refundDeadLetter.redriveConfirm"
                        : "alerts.refundDeadLetter.closeConfirm",
                    )}
              </button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
