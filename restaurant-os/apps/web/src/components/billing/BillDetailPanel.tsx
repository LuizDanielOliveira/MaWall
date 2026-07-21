import {
  ArrowRight,
  CircleDollarSign,
  FileText,
  MapPin,
  ReceiptText,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type Bill, type PaymentMethod } from "../../lib/api";
import { Skeleton, SkeletonText } from "../../ui/components";
import { useBranchSettingsContext } from "../../app/settings-context";
import { PrintButton } from "../documents/PrintButton";
import { paymentMethodLabel } from "../documents/documents.utils";
import { BillItemsList } from "./BillItemsList";
import { BillAdjustmentsPanel } from "./BillAdjustmentsPanel";
import { BillPaymentsList } from "./BillPaymentsList";
import { BillStatusPill } from "./BillStatusPill";
import { BillSplitPanel, type BillSplitRequest } from "./BillSplitPanel";
import { BillTimeline } from "./BillTimeline";
import { PixChargeButton } from "./PixChargeButton";
import { RegisterPaymentForm } from "./RegisterPaymentForm";
import {
  formatBillDateTime,
  formatMoney,
  getBillTableLabel,
  getBillWorkflowState,
  getPaymentRequestedAt,
  getRemainingCents,
  shortBillId,
  shortSessionId,
} from "./billing.utils";

type Confirmation = "close-bill" | "close-session" | null;

export function BillDetailPanel({
  bill,
  loading,
  busyAction,
  permissions,
  allowCourtesy = true,
  onRequestPayment,
  onRegisterPayment,
  onCreateSplit,
  onApplyDiscount,
  onReversePayment,
  onCloseBill,
  onCloseSession,
  onOpenTable,
  onClose,
}: {
  bill: Bill | null;
  loading: boolean;
  busyAction: string | null;
  permissions: {
    canRequestPayment: boolean;
    canRegisterPayment: boolean;
    canSplit: boolean;
    canApplyDiscount: boolean;
    canReversePayment: boolean;
    canCloseBill: boolean;
    canCloseSession: boolean;
  };
  allowCourtesy?: boolean;
  onRequestPayment: () => Promise<boolean>;
  onRegisterPayment: (payment: {
    method: PaymentMethod;
    amountCents: number;
    note?: string;
    billSplitId?: string;
  }) => Promise<boolean>;
  onCreateSplit: (input: BillSplitRequest) => Promise<boolean>;
  onApplyDiscount: (input: {
    discountCents: number;
    note: string;
  }) => Promise<boolean>;
  onReversePayment: (
    paymentId: string,
    input: {
      kind: "VOID" | "REFUND";
      amountCents: number;
      reason: string;
      providerReference?: string;
    },
  ) => Promise<boolean>;
  onCloseBill: () => Promise<boolean>;
  onCloseSession: () => Promise<boolean>;
  onOpenTable: (tableId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { settings } = useBranchSettingsContext();
  const canPrintBill = settings?.printCustomerBill ?? true;
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [selectedSplitId, setSelectedSplitId] = useState<string | null>(null);
  const workflow = useMemo(
    () => (bill ? getBillWorkflowState(t, bill, bill.session) : null),
    [bill, t],
  );

  useEffect(() => {
    setConfirmation(null);
    setSelectedSplitId(null);
  }, [bill?.id]);

  if (loading) {
    return (
      <aside className="bill-detail-panel" role="status" aria-busy="true">
        <span className="ros-sr-only">{t("billing.detail.loading")}</span>
        <Skeleton width="42%" height={11} />
        <Skeleton width="64%" height={20} />
        <Skeleton height={56} radius={10} />
        <Skeleton height={120} radius={10} />
        <SkeletonText lines={3} />
        <Skeleton height={38} radius={9} />
      </aside>
    );
  }

  if (!bill || !workflow) {
    return (
      <aside className="bill-detail-panel is-empty">
        <CircleDollarSign size={26} />
        <strong>{t("billing.detail.emptyTitle")}</strong>
        <span>{t("billing.detail.emptyBody")}</span>
      </aside>
    );
  }

  const remaining = getRemainingCents(bill);
  const selectedSplit = bill.splits?.find(
    (split) => split.id === selectedSplitId,
  );
  const selectedSplitPaid = (selectedSplit?.payments ?? []).reduce(
    (total, payment) =>
      total +
      payment.amountCents -
      (payment.reversals ?? []).reduce(
        (reversed, reversal) => reversed + reversal.amountCents,
        0,
      ),
    0,
  );
  const needsSplitSelection = (bill.splits?.length ?? 0) > 0 && !selectedSplit;
  const paymentRemaining = selectedSplit
    ? Math.max(0, selectedSplit.totalCents - selectedSplitPaid)
    : needsSplitSelection
      ? 0
      : remaining;
  const requestedAt = getPaymentRequestedAt(bill);
  const tableId = bill.session?.table?.id ?? bill.session?.tableId;
  const actionPermission =
    workflow.primaryAction === "request-payment"
      ? permissions.canRequestPayment
      : workflow.primaryAction === "register-payment"
        ? permissions.canRegisterPayment
        : workflow.primaryAction === "close-bill"
          ? permissions.canCloseBill
          : workflow.primaryAction === "close-session"
            ? permissions.canCloseSession
            : true;
  const blockedReason = !actionPermission
    ? t("billing.detail.noPermission")
    : workflow.blockedReasons[0];

  async function confirmAction() {
    const success =
      confirmation === "close-bill"
        ? await onCloseBill()
        : await onCloseSession();
    if (success) setConfirmation(null);
  }

  return (
    <aside className="bill-detail-panel">
      <header className="bill-detail-header">
        <div>
          <span>
            {t("billing.common.billNumber", { id: shortBillId(bill.id) })}
          </span>
          <h3>{getBillTableLabel(t, bill)}</h3>
        </div>
        <button title={t("billing.detail.closeDetail")} onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      <div className="bill-detail-status">
        <BillStatusPill status={bill.status} />
        {bill.tableSessionId ? (
          <span>
            {t("billing.detail.session", {
              id: shortSessionId(bill.tableSessionId),
            })}
          </span>
        ) : (
          <span>
            {bill.channel === "DELIVERY"
              ? t("billing.detail.deliveryOrder")
              : bill.channel === "TAKEAWAY"
                ? t("billing.detail.takeawayOrder")
                : t("billing.detail.counterSale")}
          </span>
        )}
        <span>
          {t("billing.detail.openedAt", {
            time: formatBillDateTime(bill.createdAt),
          })}
        </span>
        {requestedAt && (
          <span>
            {t("billing.detail.requestedAt", {
              time: formatBillDateTime(requestedAt),
            })}
          </span>
        )}
      </div>

      <div className="bill-financial-summary">
        <div>
          <span>{t("billing.detail.subtotal")}</span>
          <strong>{formatMoney(bill.subtotalCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.service")}</span>
          <strong>{formatMoney(bill.serviceFeeCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.discount")}</span>
          <strong>{formatMoney(bill.discountCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.total")}</span>
          <strong>{formatMoney(bill.totalCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.paid")}</span>
          <strong>{formatMoney(bill.paidCents)}</strong>
        </div>
        <div className={remaining > 0 ? "is-pending" : "is-settled"}>
          <span>{t("billing.detail.remaining")}</span>
          <strong>{formatMoney(remaining)}</strong>
        </div>
      </div>

      <section className="bill-workflow-action">
        <div>
          <span>{t("billing.detail.nextAction")}</span>
          <strong>{workflow.title}</strong>
          <p>{blockedReason || workflow.description}</p>
        </div>

        {workflow.primaryAction === "request-payment" && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => void onRequestPayment()}
          >
            <ReceiptText size={16} />
            {busyAction === "request-payment"
              ? t("billing.detail.requesting")
              : t("billing.detail.requestBill")}
          </button>
        )}

        {workflow.primaryAction === "close-bill" && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => setConfirmation("close-bill")}
          >
            {t("billing.detail.closeBill")} <ArrowRight size={16} />
          </button>
        )}

        {workflow.primaryAction === "close-session" && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => setConfirmation("close-session")}
          >
            {t("billing.detail.closeSession")} <ArrowRight size={16} />
          </button>
        )}
      </section>

      {workflow.primaryAction === "register-payment" && (
        <>
          <BillSplitPanel
            items={bill.items ?? []}
            splits={bill.splits ?? []}
            disabled={!permissions.canSplit}
            busy={busyAction === "split-bill"}
            selectedId={selectedSplitId}
            onSelect={setSelectedSplitId}
            onCreate={onCreateSplit}
          />
          <RegisterPaymentForm
            remainingCents={paymentRemaining}
            disabled={!permissions.canRegisterPayment || needsSplitSelection}
            busy={busyAction === "register-payment"}
            allowCourtesy={allowCourtesy}
            allowOverpayment={settings?.allowOverpayment ?? false}
            onSubmit={(payment) =>
              onRegisterPayment({
                ...payment,
                ...(selectedSplit ? { billSplitId: selectedSplit.id } : {}),
              })
            }
          />
          <div className="billing-pix-integrated">
            <PixChargeButton
              billId={bill.id}
              remainingCents={paymentRemaining}
              billSplitId={selectedSplit?.id}
              disabled={!permissions.canRegisterPayment || needsSplitSelection}
            />
          </div>
        </>
      )}

      {confirmation && (
        <div className="billing-confirmation">
          <strong>
            {confirmation === "close-bill"
              ? t("billing.detail.confirmCloseBill")
              : t("billing.detail.confirmCloseSession", {
                  table: getBillTableLabel(t, bill),
                })}
          </strong>
          <span>
            {confirmation === "close-bill"
              ? t("billing.detail.confirmCloseBillBody")
              : t("billing.detail.confirmCloseSessionBody")}
          </span>
          <div>
            <button onClick={() => setConfirmation(null)}>
              {t("billing.detail.cancel")}
            </button>
            <button
              className="is-primary"
              disabled={Boolean(busyAction)}
              onClick={() => void confirmAction()}
            >
              {t("billing.detail.confirm")}
            </button>
          </div>
        </div>
      )}

      <section className="bill-detail-section">
        <header>
          <strong>{t("billing.detail.billItems")}</strong>
          <span>
            {t("billing.detail.entries", { count: bill.items?.length ?? 0 })}
          </span>
        </header>
        <BillItemsList items={bill.items ?? []} />
      </section>

      <section className="bill-detail-section">
        <header>
          <strong>{t("billing.detail.payments")}</strong>
          <span>
            {t("billing.detail.records", { count: bill.payments?.length ?? 0 })}
          </span>
        </header>
        <BillPaymentsList payments={bill.payments ?? []} />
      </section>

      <BillAdjustmentsPanel
        bill={bill}
        canDiscount={permissions.canApplyDiscount}
        canReverse={permissions.canReversePayment}
        busy={Boolean(busyAction)}
        onDiscount={onApplyDiscount}
        onReverse={onReversePayment}
      />

      <section className="bill-detail-section bill-documents">
        <header>
          <strong>{t("billing.detail.documents")}</strong>
          <span>{t("billing.detail.documentsHint")}</span>
        </header>
        <div className="bill-doc-actions">
          {bill.status !== "CANCELLED" && (
            <PrintButton
              load={(token) => api.documents.preBill(token, bill.id)}
              escposPath={`bills/${bill.id}/pre-bill`}
              reference={{ type: "bill", id: bill.id }}
              permission="document.print_bill"
              enabled={canPrintBill}
              label={t("billing.detail.preBill")}
              icon={<ReceiptText size={15} />}
            />
          )}
          {(bill.status === "PAID" || bill.status === "CLOSED") && (
            <PrintButton
              load={(token) => api.documents.finalBill(token, bill.id)}
              escposPath={`bills/${bill.id}/final-bill`}
              reference={{ type: "bill", id: bill.id }}
              permission="document.print_bill"
              enabled={canPrintBill}
              label={t("billing.detail.finalBill")}
              variant="primary"
              icon={<FileText size={15} />}
            />
          )}
        </div>
        {(bill.payments?.length ?? 0) > 0 && (
          <ul className="bill-doc-receipts">
            {bill.payments!.map((payment) => (
              <li key={payment.id}>
                <span>
                  {paymentMethodLabel(payment.method)} ·{" "}
                  {formatMoney(payment.amountCents)}
                </span>
                <PrintButton
                  load={(token) =>
                    api.documents.paymentReceipt(token, payment.id)
                  }
                  escposPath={`payments/${payment.id}/receipt`}
                  reference={{ type: "payment", id: payment.id }}
                  permission="document.print_bill"
                  enabled={canPrintBill}
                  label={t("billing.detail.receipt")}
                  variant="chip"
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <BillTimeline bill={bill} />

      {tableId && (
        <button
          className="bill-open-table"
          onClick={() => onOpenTable(tableId)}
        >
          <MapPin size={15} /> {t("billing.detail.openRelatedTable")}
        </button>
      )}
    </aside>
  );
}
