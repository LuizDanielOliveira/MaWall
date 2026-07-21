import { RotateCcw, Tags } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Bill, ExternalPaymentRecord } from "../../lib/api";
import { formatMoney } from "./billing.utils";

const EXTERNAL_METHODS = new Set([
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
]);

export function BillAdjustmentsPanel({
  bill,
  canDiscount,
  canReverse,
  busy,
  onDiscount,
  onReverse,
}: {
  bill: Bill;
  canDiscount: boolean;
  canReverse: boolean;
  busy: boolean;
  onDiscount: (input: {
    discountCents: number;
    note: string;
  }) => Promise<boolean>;
  onReverse: (
    paymentId: string,
    input: {
      kind: "VOID" | "REFUND";
      amountCents: number;
      reason: string;
      providerReference?: string;
    },
  ) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [discount, setDiscount] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(
    null,
  );
  const [reversalAmount, setReversalAmount] = useState("");
  const [reversalReason, setReversalReason] = useState("");
  const [providerReference, setProviderReference] = useState("");
  const selectedPayment = useMemo(
    () => bill.payments?.find((payment) => payment.id === selectedPaymentId),
    [bill.payments, selectedPaymentId],
  );
  const reversibleCents = selectedPayment
    ? netPaymentCents(selectedPayment)
    : 0;

  useEffect(() => {
    setSelectedPaymentId(null);
    setReversalAmount("");
    setReversalReason("");
    setProviderReference("");
  }, [bill.id]);

  async function applyDiscount() {
    const cents = Math.round(Number(discount.replace(",", ".")) * 100);
    if (!Number.isSafeInteger(cents) || cents < 0 || !discountReason.trim()) {
      return;
    }
    if (
      await onDiscount({ discountCents: cents, note: discountReason.trim() })
    ) {
      setDiscount("");
      setDiscountReason("");
    }
  }

  async function reverse() {
    if (!selectedPayment) return;
    const cents = Math.round(Number(reversalAmount.replace(",", ".")) * 100);
    if (
      !Number.isSafeInteger(cents) ||
      cents <= 0 ||
      cents > reversibleCents ||
      !reversalReason.trim()
    ) {
      return;
    }
    const external = EXTERNAL_METHODS.has(selectedPayment.method);
    if (external && !providerReference.trim()) return;
    const success = await onReverse(selectedPayment.id, {
      kind: bill.status === "CLOSED" ? "REFUND" : "VOID",
      amountCents: cents,
      reason: reversalReason.trim(),
      ...(providerReference.trim()
        ? { providerReference: providerReference.trim() }
        : {}),
    });
    if (success) {
      setSelectedPaymentId(null);
      setReversalAmount("");
      setReversalReason("");
      setProviderReference("");
    }
  }

  return (
    <section className="bill-adjustments-panel">
      <header>
        <strong>{t("billing.adjustments.title")}</strong>
        <span>{t("billing.adjustments.auditHint")}</span>
      </header>

      {bill.status !== "CLOSED" && bill.status !== "CANCELLED" && (
        <div className="bill-adjustment-form">
          <Tags size={15} />
          <strong>{t("billing.adjustments.discount")}</strong>
          <input
            inputMode="decimal"
            value={discount}
            disabled={!canDiscount || busy}
            placeholder={t("billing.adjustments.amount")}
            onChange={(event) => setDiscount(event.target.value)}
          />
          <input
            value={discountReason}
            disabled={!canDiscount || busy}
            placeholder={t("billing.adjustments.reason")}
            onChange={(event) => setDiscountReason(event.target.value)}
          />
          <button
            type="button"
            disabled={!canDiscount || busy || !discountReason.trim()}
            onClick={() => void applyDiscount()}
          >
            {t("billing.adjustments.apply")}
          </button>
        </div>
      )}

      {(bill.payments ?? []).some(
        (payment) => netPaymentCents(payment) > 0,
      ) && (
        <div className="bill-adjustment-form is-reversal">
          <RotateCcw size={15} />
          <strong>
            {bill.status === "CLOSED"
              ? t("billing.adjustments.refund")
              : t("billing.adjustments.void")}
          </strong>
          <select
            value={selectedPaymentId ?? ""}
            disabled={!canReverse || busy}
            onChange={(event) => {
              const payment = bill.payments?.find(
                (candidate) => candidate.id === event.target.value,
              );
              setSelectedPaymentId(event.target.value || null);
              setReversalAmount(
                payment ? (netPaymentCents(payment) / 100).toFixed(2) : "",
              );
            }}
          >
            <option value="">{t("billing.adjustments.selectPayment")}</option>
            {(bill.payments ?? [])
              .filter((payment) => netPaymentCents(payment) > 0)
              .map((payment) => (
                <option key={payment.id} value={payment.id}>
                  {payment.method} · {formatMoney(netPaymentCents(payment))}
                </option>
              ))}
          </select>
          <input
            inputMode="decimal"
            value={reversalAmount}
            disabled={!selectedPayment || !canReverse || busy}
            placeholder={t("billing.adjustments.amount")}
            onChange={(event) => setReversalAmount(event.target.value)}
          />
          <input
            value={reversalReason}
            disabled={!selectedPayment || !canReverse || busy}
            placeholder={t("billing.adjustments.reason")}
            onChange={(event) => setReversalReason(event.target.value)}
          />
          {selectedPayment && EXTERNAL_METHODS.has(selectedPayment.method) && (
            <input
              value={providerReference}
              disabled={!canReverse || busy}
              placeholder={t("billing.adjustments.providerReference")}
              onChange={(event) => setProviderReference(event.target.value)}
            />
          )}
          <button
            type="button"
            disabled={!selectedPayment || !canReverse || busy}
            onClick={() => void reverse()}
          >
            {t("billing.adjustments.confirm")}
          </button>
        </div>
      )}
    </section>
  );
}

function netPaymentCents(payment: ExternalPaymentRecord) {
  return Math.max(
    0,
    payment.amountCents -
      (payment.reversals ?? []).reduce(
        (total, reversal) => total + reversal.amountCents,
        0,
      ),
  );
}
