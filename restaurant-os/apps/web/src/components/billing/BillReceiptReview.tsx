import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import type { Bill } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import { operatorErrorMessage } from "../../lib/operator-error";
import { formatDateTime } from "../../ui/formatters";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { formatMoney, paymentMethodLabel } from "./billing.utils";
import "./bill-receipt-review.css";

// Commands live in the lazy receipt module, never in the application entry.
import {
  confirmBillReceipt,
  rejectBillReceipt,
  clearConfirmBillReceiptIntent,
  clearRejectBillReceiptIntent,
  type BillReceiptDeclaration,
} from "../../lib/bill-receipt-api";

type Props = {
  bill: Bill;
  canReview: boolean;
  busy: boolean;
  onRefresh: () => Promise<void>;
};
type Decision = {
  id: string;
  fingerprint: string;
  kind: "confirm" | "reject";
  checked: boolean;
  reason: string;
};

/** The server remains the only source of paidCents and recorded payments. */
export default function BillReceiptReview(props: Props) {
  const auth = useAuth();
  const user = auth.user;
  const scope = user ? `${user.tenantId}:${user.branchId}:${user.id}` : "";
  return (
    <ReceiptReview
      key={`${scope}:${auth.sessionVersion}:${auth.authorizationIdentity}:${props.bill.id}`}
      {...props}
      token={auth.token}
      scope={scope}
    />
  );
}

function ReceiptReview({
  bill,
  canReview,
  busy,
  onRefresh,
  token,
  scope,
}: Props & {
  token: string | null;
  scope: string;
}) {
  const { t } = useTranslation();
  const online = useOnlineStatus();
  const declarations = bill.receiptDeclarations ?? [];
  const [decision, setDecision] = useState<Decision | null>(null);
  const [working, setWorking] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [recorded, setRecorded] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const locked = useRef(false);
  const alive = useRef(false);
  const fingerprint = JSON.stringify([
    bill.id,
    bill.updatedAt,
    bill.totalCents,
    bill.paidCents,
    bill.status,
    declarations,
  ]);
  const authorized = Boolean(
    token &&
    scope &&
    canReview &&
    online &&
    !busy &&
    Array.isArray(bill.receiptDeclarations),
  );
  const current = useRef({ authorized, fingerprint, token, onRefresh });
  useLayoutEffect(() => {
    current.current = { authorized, fingerprint, token, onRefresh };
  });
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const stale = Boolean(decision && decision.fingerprint !== fingerprint);
  const awaitingRecordedSnapshot = Boolean(
    recorded &&
    declarations.some(
      (item) =>
        item.id === recorded.id &&
        item.version <= recorded.version &&
        item.status === "PENDING_REVIEW",
    ),
  );
  const disabled =
    !authorized || working || needsRefresh || awaitingRecordedSnapshot;

  function open(item: BillReceiptDeclaration, kind: Decision["kind"]) {
    if (
      locked.current ||
      !current.current.authorized ||
      needsRefresh ||
      awaitingRecordedSnapshot
    )
      return;
    setFeedback(null);
    setDecision({ id: item.id, fingerprint, kind, checked: false, reason: "" });
  }

  async function refresh() {
    if (locked.current || !alive.current || !token || !online) return;
    locked.current = true;
    setWorking(true);
    setDecision(null);
    try {
      await current.current.onRefresh();
      if (alive.current) {
        setNeedsRefresh(false);
        setFeedback(null);
      }
    } catch {
      if (alive.current)
        setFeedback({
          text: t("billing.receiptReview.refreshRequired"),
          error: true,
        });
    } finally {
      locked.current = false;
      if (alive.current) setWorking(false);
    }
  }

  async function submit(item: BillReceiptDeclaration) {
    if (
      locked.current ||
      !decision ||
      !current.current.authorized ||
      needsRefresh ||
      awaitingRecordedSnapshot ||
      decision.id !== item.id ||
      decision.fingerprint !== current.current.fingerprint ||
      item.status !== "PENDING_REVIEW" ||
      (decision.kind === "confirm"
        ? !decision.checked
        : decision.reason.trim().length < 3)
    )
      return;
    locked.current = true;
    setWorking(true);
    setFeedback(null);
    const intent = decision;
    const beforeSend = () =>
      alive.current &&
      current.current.authorized &&
      intent.fingerprint === current.current.fingerprint;
    const confirmInput = {
      receiptDeclarationId: item.id,
      expectedDeclarationVersion: item.version,
      expectedRemainingCents: Math.max(0, bill.totalCents - bill.paidCents),
      method: item.method,
      amountCents: item.amountCents,
      ...(item.billSplitId ? { billSplitId: item.billSplitId } : {}),
    };
    const rejectInput = {
      expectedVersion: item.version,
      reason: intent.reason.trim(),
    };
    try {
      const result =
        intent.kind === "confirm"
          ? await confirmBillReceipt(token as string, bill.id, confirmInput, {
              scope,
              beforeSend,
            })
          : await rejectBillReceipt(
              token as string,
              bill.id,
              item.id,
              rejectInput,
              { scope, beforeSend },
            );
      if (!alive.current || !current.current.authorized) return;
      const updated = result.bill;
      const receipt = updated.receiptDeclarations?.find(
        (entry) => entry.id === item.id,
      );
      const payment = updated.payments?.find(
        (entry) => entry.id === receipt?.paymentId,
      );
      const valid =
        updated.id === bill.id &&
        updated.tenantId === bill.tenantId &&
        updated.branchId === bill.branchId &&
        receipt &&
        receipt.version > item.version &&
        receipt.method === item.method &&
        receipt.amountCents === item.amountCents &&
        receipt.billSplitId === item.billSplitId &&
        (intent.kind === "confirm"
          ? receipt.status === "CONFIRMED" &&
            payment?.billId === bill.id &&
            payment.method === item.method &&
            payment.amountCents === item.amountCents &&
            (payment.billSplitId ?? null) === item.billSplitId
          : receipt.status === "REJECTED" &&
            !receipt.paymentId &&
            receipt.reviewNote === rejectInput.reason);
      if (!valid) throw new Error("Invalid receipt review response");
      // Only a verified canonical receipt can release this command's durable
      // idempotency key. Never write this possibly old Bill into query caches.
      try {
        if (intent.kind === "confirm")
          await clearConfirmBillReceiptIntent(
            scope,
            bill.id,
            confirmInput,
            result.idempotencyKey,
          );
        else
          await clearRejectBillReceiptIntent(
            scope,
            bill.id,
            item.id,
            rejectInput,
            result.idempotencyKey,
          );
      } catch {
        // Keeping the key after local storage failure is safe; payment succeeded.
      }
      if (!alive.current || !current.current.authorized) return;
      setRecorded({ id: item.id, version: item.version });
      setDecision(null);
      setNeedsRefresh(true);
      setFeedback({
        text: t(
          `billing.receiptReview.${intent.kind === "confirm" ? "success" : "rejectedSuccess"}`,
        ),
        error: false,
      });
      try {
        await current.current.onRefresh();
        if (alive.current) setNeedsRefresh(false);
      } catch {
        if (alive.current)
          setFeedback({
            text: t("billing.receiptReview.refreshFailed"),
            error: true,
          });
      }
    } catch (error) {
      if (!alive.current || !current.current.authorized) return;
      // A timeout is not proof that the server rejected the decision. Re-read
      // before any further command; the SDK retains its idempotency receipt.
      setNeedsRefresh(true);
      setDecision(null);
      setFeedback({
        text: `${operatorErrorMessage(error, t, t("billing.receiptReview.failed"))} ${t(
          error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500 &&
            ![408, 425, 429].includes(error.status)
            ? "billing.receiptReview.refreshRequired"
            : "billing.receiptReview.unknownResult",
        )}`,
        error: true,
      });
    } finally {
      locked.current = false;
      if (alive.current) setWorking(false);
    }
  }

  function renderItem(item: BillReceiptDeclaration) {
    const active = decision?.id === item.id ? decision : null;
    const isPending = item.status === "PENDING_REVIEW";
    return (
      <li
        className="bil-receipt"
        key={item.id}
        data-receipt-declaration-id={item.id}
      >
        <div className="bil-receipt-head">
          <span>{paymentMethodLabel(t, item.method)}</span>
          <strong>{formatMoney(item.amountCents)}</strong>
        </div>
        <span className="bil-receipt-status">
          {t(
            `billing.receiptReview.${item.status === "PENDING_REVIEW" ? "pending" : item.status.toLowerCase()}`,
          )}
        </span>
        <div className="bil-receipt-meta">
          <span>
            {t("billing.receiptReview.declaredBy", {
              name:
                item.declaredByName ?? t("billing.receiptReview.unknownActor"),
            })}
          </span>
          <time dateTime={item.declaredAt}>
            {formatDateTime(item.declaredAt)}
          </time>
          {item.billSplitId && (
            <span>
              {t("billing.receiptReview.split", {
                name:
                  bill.splits?.find((split) => split.id === item.billSplitId)
                    ?.name ?? item.billSplitId,
              })}
            </span>
          )}
        </div>
        <dl>
          {item.proofReference && (
            <>
              <dt>{t("billing.receiptReview.proof")}</dt>
              <dd>{item.proofReference}</dd>
            </>
          )}
          {item.note && (
            <>
              <dt>{t("billing.receiptReview.note")}</dt>
              <dd>{item.note}</dd>
            </>
          )}
          {item.reviewNote && (
            <>
              <dt>{t("billing.receiptReview.reason")}</dt>
              <dd>{item.reviewNote}</dd>
            </>
          )}
        </dl>
        {item.reviewedAt && (
          <p className="bil-receipt-meta">
            <span>
              {t("billing.receiptReview.reviewedBy", {
                name:
                  item.reviewedByName ??
                  t("billing.receiptReview.unknownActor"),
              })}
            </span>
            <time dateTime={item.reviewedAt}>
              {formatDateTime(item.reviewedAt)}
            </time>
          </p>
        )}
        {isPending && !active && (
          <div className="bil-receipt-actions">
            <button
              className="bil-btn"
              type="button"
              disabled={disabled}
              onClick={() => open(item, "confirm")}
            >
              {t("billing.receiptReview.review")}
            </button>
            <button
              className="bil-btn"
              type="button"
              disabled={disabled}
              onClick={() => open(item, "reject")}
            >
              {t("billing.receiptReview.reject")}
            </button>
          </div>
        )}
        {active && (
          <div className="bil-receipt-decision">
            <p className="bil-receipt-help">
              {t(
                `billing.receiptReview.${active.kind === "confirm" ? "confirmHelp" : "rejectHelp"}`,
              )}
            </p>
            {stale ? (
              <p role="alert">{t("billing.receiptReview.stale")}</p>
            ) : active.kind === "confirm" ? (
              <label>
                <input
                  type="checkbox"
                  checked={active.checked}
                  disabled={disabled}
                  onChange={(event) =>
                    setDecision({ ...active, checked: event.target.checked })
                  }
                />
                {t("billing.receiptReview.check")}
              </label>
            ) : (
              <label className="bil-receipt-reason">
                <span>{t("billing.receiptReview.reason")}</span>
                <textarea
                  value={active.reason}
                  maxLength={500}
                  disabled={disabled}
                  placeholder={t("billing.receiptReview.reasonHint")}
                  onChange={(event) =>
                    setDecision({ ...active, reason: event.target.value })
                  }
                />
              </label>
            )}
            <div className="bil-receipt-actions">
              <button
                className="bil-btn"
                type="button"
                disabled={working}
                onClick={() => setDecision(null)}
              >
                {t("billing.receiptReview.cancel")}
              </button>
              <button
                className="bil-btn is-primary"
                type="button"
                disabled={
                  disabled ||
                  stale ||
                  (active.kind === "confirm"
                    ? !active.checked
                    : active.reason.trim().length < 3)
                }
                onClick={() => void submit(item)}
              >
                {t(
                  `billing.receiptReview.${working ? "working" : active.kind === "confirm" ? "confirm" : "rejectConfirm"}`,
                )}
              </button>
            </div>
          </div>
        )}
      </li>
    );
  }
  const pending = declarations.filter(
    (item) => item.status === "PENDING_REVIEW",
  );
  const history = declarations.filter(
    (item) => item.status !== "PENDING_REVIEW",
  );
  return (
    <section
      className="bil-receipts"
      data-testid="bill-receipt-review"
      tabIndex={-1}
      aria-busy={working}
    >
      <header className="bil-rc-h">
        <span className="bil-eyebrow">{t("billing.receiptReview.title")}</span>
        <span className="bil-mono">{pending.length}</span>
      </header>
      <p>{t("billing.receiptReview.description")}</p>
      {!authorized && <p>{t("billing.receiptReview.noAuthority")}</p>}
      {feedback && (
        <p
          className="bil-receipt-feedback"
          role={feedback.error ? "alert" : "status"}
        >
          {feedback.text}
        </p>
      )}
      {(needsRefresh || stale || awaitingRecordedSnapshot) && (
        <button
          className="bil-btn"
          type="button"
          disabled={working || !online || !token}
          onClick={() => void refresh()}
        >
          {t(`billing.receiptReview.${working ? "loadingRefresh" : "refresh"}`)}
        </button>
      )}
      {pending.length > 0 && (
        <ul className="bil-receipts-list">{pending.map(renderItem)}</ul>
      )}
      {history.length > 0 && (
        <details>
          <summary>
            {t("billing.receiptReview.history")} · {history.length}
          </summary>
          <ul className="bil-receipts-list">{history.map(renderItem)}</ul>
        </details>
      )}
    </section>
  );
}
