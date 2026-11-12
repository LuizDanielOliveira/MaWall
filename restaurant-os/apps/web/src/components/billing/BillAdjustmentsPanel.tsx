import { RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  Bill,
  ExternalPaymentRecord,
  PaymentMethod,
} from "../../lib/api";
import {
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { formatMoney } from "./billing.utils";
import {
  BillDiscountForm,
  type ApprovalCalls,
  type BillDiscountInput,
  type BillDiscountResult,
} from "./BillDiscountForm";
import type { DiscountRules } from "./bill-discount";

// ESPELHO do `externallyCaptured` do servidor (`bills.service.ts`): dinheiro
// capturado fora daqui so estorna com o comprovante do provedor. Fora de
// sincronia, esta tela vira um beco sem saida — ela nao mostra o campo do NSU,
// nao bloqueia o envio, e o servidor devolve 400 pedindo um dado que o operador
// nao tem onde digitar.
const EXTERNAL_METHODS = new Set<PaymentMethod>([
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "PIX_ONLINE",
  // No cartao o estorno so chega ao cliente pela fatura do emissor: baixar no
  // razao sem o comprovante do provedor fecha a conta aqui e deixa a cobranca
  // de pe la, o que termina em chargeback.
  "CARD_ONLINE",
  "VOUCHER",
  // A maquininha tambem: o servidor (`bills.service` reversePayment) recusa o
  // estorno manual dela sem o NSU, e sem este campo a tela mandava o pedido
  // que so podia voltar 400. Achado pela auditoria de testes (10/10/2026), que
  // passou a cruzar esta lista com a do servidor.
  "CARD_TERMINAL_CREDIT",
  "CARD_TERMINAL_DEBIT",
]);

export function BillAdjustmentsPanel(props: Parameters<typeof AdjustmentDraft>[0]) {
  return <AdjustmentDraft key={props.bill.id} {...props} />;
}

function AdjustmentDraft({
  bill,
  canDiscount,
  canDiscountHigh,
  canReverse,
  busy,
  discountRules,
  approvalCalls,
  onDiscount,
  onReverse,
}: {
  bill: Bill;
  canDiscount: boolean;
  canDiscountHigh?: boolean;
  canReverse: boolean;
  busy: boolean;
  discountRules?: DiscountRules;
  approvalCalls?: ApprovalCalls;
  onDiscount: (
    input: BillDiscountInput,
    idempotencyKey: string,
  ) => Promise<BillDiscountResult>;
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
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(
    null,
  );
  const [reversalAmount, setReversalAmount] = useState("");
  const [reversalReason, setReversalReason] = useState("");
  const [reversalError, setReversalError] = useState<string | null>(null);
  const [providerReference, setProviderReference] = useState("");
  const selectedPayment = useMemo(
    () => bill.payments?.find((payment) => payment.id === selectedPaymentId),
    [bill.payments, selectedPaymentId],
  );
  const reversibleCents = selectedPayment
    ? netPaymentCents(selectedPayment)
    : 0;

  async function reverse() {
    if (!selectedPayment) return;
    const parsed = parseMoneyInput(reversalAmount, {
      minCents: 1,
      maxCents: reversibleCents,
    });
    if (!parsed.ok) {
      setReversalError(t(moneyInputErrorKey(parsed.code)));
      return;
    }
    if (!reversalReason.trim()) {
      return;
    }
    setReversalError(null);
    const external = EXTERNAL_METHODS.has(selectedPayment.method);
    if (external && !providerReference.trim()) return;
    const success = await onReverse(selectedPayment.id, {
      kind: bill.status === "CLOSED" ? "REFUND" : "VOID",
      amountCents: parsed.cents,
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

      <BillDiscountForm
        bill={bill}
        canDiscount={canDiscount}
        canDiscountHigh={canDiscountHigh}
        busy={busy}
        rules={discountRules}
        approvalCalls={approvalCalls}
        onDiscount={onDiscount}
      />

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
            aria-label={t("billing.adjustments.reversalPaymentAria")}
            onChange={(event) => {
              const payment = bill.payments?.find(
                (candidate) => candidate.id === event.target.value,
              );
              setSelectedPaymentId(event.target.value || null);
              setReversalAmount(payment ? formatMoney(netPaymentCents(payment)) : "");
              setReversalError(null);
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
            aria-label={t("billing.adjustments.reversalAmountAria")}
            aria-invalid={Boolean(reversalError)}
            onChange={(event) => {
              setReversalAmount(event.target.value);
              setReversalError(null);
            }}
          />
          <input
            value={reversalReason}
            disabled={!selectedPayment || !canReverse || busy}
            placeholder={t("billing.adjustments.reason")}
            aria-label={t("billing.adjustments.reversalReasonAria")}
            onChange={(event) => setReversalReason(event.target.value)}
          />
          {selectedPayment && EXTERNAL_METHODS.has(selectedPayment.method) && (
            <input
              value={providerReference}
              disabled={!canReverse || busy}
              placeholder={t("billing.adjustments.providerReference")}
              aria-label={t("billing.adjustments.providerReferenceAria")}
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
          {reversalError && <small role="alert">{reversalError}</small>}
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
