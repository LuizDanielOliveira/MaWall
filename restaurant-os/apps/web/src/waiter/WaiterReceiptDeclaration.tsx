import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/use-auth";
import type { Bill } from "../lib/api";
import {
  clearBillReceiptDeclarationIntent,
  createBillReceiptDeclaration,
  isUncertainBillReceiptFailure,
} from "../lib/bill-receipt-api";
import { haptic } from "../lib/haptics";
import {
  applyWaiterDeclarationReceipt,
  captureWaiterHandoffTarget,
  isWaiterHandoffTargetActive,
} from "../lib/waiter-bill-handoff-cache";
import {
  formatDateTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../ui/formatters";
import { paymentMethodLabel } from "../ui/status";
import { money } from "./waiter-data";
import { waiterReceiptBalance, waiterReceiptTargets } from "./waiter-receipts";

const METHODS = [
  "CASH",
  "PIX_EXTERNAL",
  "DEBIT_MACHINE",
  "CREDIT_MACHINE",
  "VOUCHER",
] as const;
type ReceiptMethod = (typeof METHODS)[number];
type ReceiptBody = Parameters<typeof createBillReceiptDeclaration>[2];

export function WaiterReceiptDeclaration({
  bill,
  sessionId,
  blocked,
  readReady,
  allowPartialPayments,
}: {
  bill: Bill;
  sessionId: string;
  blocked: string | null;
  readReady: boolean;
  allowPartialPayments: boolean;
}) {
  const { t } = useTranslation();
  const { token, user } = useAuth();
  const client = useQueryClient();
  const [method, setMethod] = useState<ReceiptMethod>("CASH");
  const [amount, setAmount] = useState("");
  const [splitId, setSplitId] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState<ReceiptBody | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const canDeclare = Boolean(
    user?.permissions.includes("bill.view") &&
    user.permissions.includes("bill.request_payment"),
  );
  const identity = {
    tenantId: user?.tenantId ?? "",
    branchId: user?.branchId ?? "",
    userId: user?.id ?? "",
  };
  const scope = JSON.stringify([
    token,
    identity.tenantId,
    identity.branchId,
    identity.userId,
    canDeclare,
    bill.id,
    sessionId,
  ]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const balance = waiterReceiptBalance(bill);
  const targets = waiterReceiptTargets(bill);
  const selected =
    targets.find((target) => (target.billSplitId ?? "") === splitId) ??
    (splitId === null ? targets[0] : undefined);
  const remaining = Math.max(0, bill.totalCents - bill.paidCents);
  const limit = Math.min(balance.available, selected?.amountCents ?? 0);
  const parsed = parseMoneyInput(amount, {
    minCents: 1,
    maxCents: Math.max(1, limit),
  });
  const validAmount =
    parsed.ok &&
    parsed.cents <= limit &&
    (allowPartialPayments || parsed.cents === limit);
  const activeBill = ["PAYMENT_REQUESTED", "PARTIALLY_PAID"].includes(
    bill.status,
  );
  const disabledReason = blocked
    ? blocked
    : !canDeclare
      ? t("waiter.checkout.receipt.noPermission")
      : !readReady || !balance.known
        ? t("waiter.checkout.receipt.unavailable")
        : bill.status === "OPEN"
          ? t("waiter.checkout.receipt.requestFirst")
          : null;
  const canSendRef = useRef(false);
  canSendRef.current = canDeclare && !disabledReason && activeBill;

  const refresh = () => {
    for (const queryKey of [
      ["bill", "session", sessionId],
      ["bill", bill.id],
      ["bills"],
      ["tables"],
      ["table-session-detail", sessionId],
    ])
      void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
  };
  const declaration = useMutation({
    mutationFn: async (intent: {
      body: ReceiptBody;
      scope: string;
      identity: typeof identity;
      target: ReturnType<typeof captureWaiterHandoffTarget>;
    }) => {
      if (
        !token ||
        !canDeclare ||
        disabledReason ||
        !activeBill ||
        scopeRef.current !== intent.scope
      )
        throw new Error(disabledReason ?? t("waiter.checkout.receipt.failure"));
      return createBillReceiptDeclaration(
        token,
        bill.id,
        intent.body,
        intent.identity,
        {
          beforeSend: () =>
            mounted.current &&
            canSendRef.current &&
            scopeRef.current === intent.scope &&
            isWaiterHandoffTargetActive(client, intent.target),
        },
      );
    },
    onSuccess: (result, intent) => {
      if (!mounted.current || scopeRef.current !== intent.scope) return;
      if (!applyWaiterDeclarationReceipt(client, intent.target, result.bill))
        return;
      void clearBillReceiptDeclarationIntent(
        intent.identity,
        bill.id,
        intent.body,
        result.idempotencyKey,
      );
      setUncertain(null);
      setError(null);
      setAmount("");
      setReference("");
      setNote("");
      setSplitId(null);
      haptic("success");
      refresh();
    },
    onError: (failure, intent) => {
      if (!mounted.current || scopeRef.current !== intent.scope) return;
      const definite = !isUncertainBillReceiptFailure(failure);
      setUncertain(definite ? null : intent.body);
      setError(
        definite && failure instanceof Error
          ? failure.message
          : t("waiter.checkout.receipt.uncertain"),
      );
      haptic("error");
      if (definite) refresh();
    },
    onSettled: () => {
      busy.current = false;
    },
  });
  const submit = () => {
    if (
      busy.current ||
      declaration.isPending ||
      disabledReason ||
      !activeBill ||
      (!uncertain && (!validAmount || !parsed.ok))
    )
      return;
    const body = uncertain ?? {
      method,
      amountCents: parsed.ok ? parsed.cents : 0,
      expectedRemainingCents: remaining,
      ...(selected?.billSplitId ? { billSplitId: selected.billSplitId } : {}),
      ...(reference.trim() ? { proofReference: reference.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    busy.current = true;
    setError(null);
    declaration.mutate({
      body,
      scope,
      identity,
      target: captureWaiterHandoffTarget(client, bill, sessionId),
    });
  };
  const locked = declaration.isPending || Boolean(uncertain);

  return (
    <section
      className="wt-panel wt-receipt-declarations"
      aria-labelledby="waiter-receipts-title"
    >
      <h2 id="waiter-receipts-title">{t("waiter.checkout.receipt.title")}</h2>
      <p>{t("waiter.checkout.receipt.description")}</p>
      <dl className="wt-cashier-handoff-totals">
        <div>
          <dt>{t("waiter.checkout.receipt.confirmed")}</dt>
          <dd>{money(bill.paidCents)}</dd>
        </div>
        <div>
          <dt>{t("waiter.checkout.receipt.pending")}</dt>
          <dd>{balance.known ? money(balance.pending) : "—"}</dd>
        </div>
        <div>
          <dt>{t("waiter.checkout.receipt.available")}</dt>
          <dd>{balance.known ? money(balance.available) : "—"}</dd>
        </div>
      </dl>
      {balance.known && balance.pending > 0 && balance.available === 0 && (
        <p role="status">{t("waiter.checkout.receipt.allDeclared")}</p>
      )}
      <ul className="wt-receipt-history">
        {(bill.receiptDeclarations ?? []).map((receipt) => (
          <li
            key={receipt.id}
            data-receipt-id={receipt.id}
            data-receipt-status={receipt.status}
          >
            <div className="wt-receipt-row">
              <strong>{paymentMethodLabel[receipt.method]}</strong>
              <strong>{money(receipt.amountCents)}</strong>
            </div>
            <p>{t(`waiter.checkout.receipt.status.${receipt.status}`)}</p>
            {receipt.declaredByName && (
              <small>
                {t("waiter.checkout.receipt.declaredBy", {
                  name: receipt.declaredByName,
                })}{" "}
                · {formatDateTime(receipt.declaredAt)}
              </small>
            )}
            {receipt.billSplitId && (
              <small>
                {bill.splits?.find((split) => split.id === receipt.billSplitId)
                  ?.name ?? t("waiter.checkout.receipt.split")}
              </small>
            )}
            {receipt.proofReference && <small>{receipt.proofReference}</small>}
            {receipt.note && <small>{receipt.note}</small>}
            {receipt.reviewNote && (
              <small>
                {t("waiter.checkout.receipt.rejectedReason", {
                  reason: receipt.reviewNote,
                })}
              </small>
            )}
          </li>
        ))}
      </ul>
      {balance.known && bill.receiptDeclarations?.length === 0 && (
        <p>{t("waiter.checkout.receipt.empty")}</p>
      )}
      {disabledReason && <p className="wt-blocked-reason">{disabledReason}</p>}
      {activeBill && canDeclare && (balance.available > 0 || uncertain) && (
        <form
          className="wt-receipt-declaration-form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <fieldset disabled={locked || Boolean(disabledReason)}>
            {(bill.splits?.length ?? 0) > 0 && (
              <label className="wt-field">
                <span>{t("waiter.checkout.receipt.split")}</span>
                <select
                  name="receiptSplit"
                  value={selected?.billSplitId ?? ""}
                  onChange={(event) => {
                    setSplitId(event.target.value);
                    setAmount("");
                  }}
                >
                  {targets.map((target, index) => (
                    <option
                      key={target.billSplitId ?? "whole"}
                      value={target.billSplitId ?? ""}
                    >
                      {target.billSplitId
                        ? (target.name ??
                          t("waiter.checkout.splitFallback", {
                            count: index + 1,
                          }))
                        : t("waiter.checkout.receipt.wholeBill")}{" "}
                      · {money(target.amountCents)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="wt-field">
              <span>{t("waiter.checkout.receipt.method")}</span>
              <select
                name="receiptMethod"
                value={method}
                onChange={(event) =>
                  setMethod(event.target.value as ReceiptMethod)
                }
              >
                {METHODS.map((value) => (
                  <option value={value} key={value}>
                    {paymentMethodLabel[value]}
                  </option>
                ))}
              </select>
            </label>
            <label className="wt-field">
              <span>{t("waiter.checkout.receipt.amount")}</span>
              <input
                name="receiptAmount"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                maxLength={128}
                placeholder={money(limit)}
                aria-describedby="waiter-receipt-amount-hint"
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <small id="waiter-receipt-amount-hint">
              {t("waiter.checkout.receipt.amountHint")}
            </small>
            {amount && !parsed.ok && (
              <p role="alert">{t(moneyInputErrorKey(parsed.code))}</p>
            )}
            {amount && parsed.ok && !validAmount && (
              <p role="alert">
                {t("waiter.checkout.receipt.fullAmountRequired")}
              </p>
            )}
            <label className="wt-field">
              <span>{t("waiter.checkout.receipt.reference")}</span>
              <input
                name="receiptReference"
                value={reference}
                maxLength={160}
                autoComplete="off"
                onChange={(event) => setReference(event.target.value)}
              />
            </label>
            <small>{t("waiter.checkout.receipt.referenceHint")}</small>
            <label className="wt-note-field">
              <span>{t("waiter.checkout.receipt.note")}</span>
              <textarea
                name="receiptNote"
                value={note}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </fieldset>
          <button
            type="submit"
            className="wt-btn wt-btn-primary"
            disabled={
              declaration.isPending ||
              Boolean(disabledReason) ||
              (!uncertain && !validAmount)
            }
          >
            {t(
              `waiter.checkout.receipt.${declaration.isPending ? "sending" : uncertain ? "retry" : "submit"}`,
            )}
          </button>
        </form>
      )}
      {error && (
        <p className="wt-toast-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
