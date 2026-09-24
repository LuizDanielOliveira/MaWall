import type { CashRegisterSummary, PaymentMethod } from "../../lib/api";
import {
  formatCashDate,
  formatCashMoney,
  paymentMethodLabel,
  type Translator,
} from "./cash.utils";

export const cashPaymentOrder: PaymentMethod[] = [
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "CARD_TERMINAL_CREDIT",
  "CARD_TERMINAL_DEBIT",
  "CARD_ONLINE",
  "PIX_EXTERNAL",
  "PIX_ONLINE",
  "CHANNEL_PREPAID",
  "VOUCHER",
  "COURTESY",
  "PENDING",
];

/** All card channels, using the server's already-net amount for each method. */
export function cardReceiptsCents(payments: CashRegisterSummary["payments"]) {
  const cardMethods: PaymentMethod[] = [
    "CREDIT_MACHINE",
    "DEBIT_MACHINE",
    "CARD_TERMINAL_CREDIT",
    "CARD_TERMINAL_DEBIT",
    "CARD_ONLINE",
  ];
  return cardMethods.reduce(
    (total, method) => total + (payments[method]?.amountCents ?? 0),
    0,
  );
}

export function hasReceiptBreakdown(totals: CashRegisterSummary["totals"]) {
  return (
    Number.isSafeInteger(totals.receivedPaymentsCents) &&
    Number.isSafeInteger(totals.reversedPaymentsCents) &&
    Number.isSafeInteger(totals.netPaymentsCents)
  );
}

export function cashSummaryText(t: Translator, summary: CashRegisterSummary) {
  const complete = hasReceiptBreakdown(summary.totals);
  const lines = [
    t("cash.copy.register", {
      date: formatCashDate(t, summary.period.openedAt),
    }),
    `${t("cash.receipts.gross")}: ${complete ? formatCashMoney(summary.totals.receivedPaymentsCents!) : "—"}`,
    `${t("cash.receipts.refunded")}: ${complete ? formatCashMoney(summary.totals.reversedPaymentsCents!) : "—"}`,
    `${t("cash.receipts.net")}: ${formatCashMoney(summary.totals.netPaymentsCents ?? summary.totals.grossPaymentsCents)}`,
    t("cash.receipts.linkedBasis"),
    t("cash.copy.expected", {
      amount: formatCashMoney(summary.cash.expectedCashCents),
    }),
    t("cash.copy.counted", {
      amount:
        summary.cash.countedCashCents == null
          ? "—"
          : formatCashMoney(summary.cash.countedCashCents),
    }),
    t("cash.copy.difference", {
      amount:
        summary.cash.differenceCents == null
          ? "—"
          : formatCashMoney(summary.cash.differenceCents),
    }),
    ...cashPaymentOrder.flatMap((method) => {
      if (method === "PENDING") return [];
      const item = summary.payments[method];
      if (
        !item ||
        (item.count === 0 && item.amountCents === 0 && !item.reversedCents)
      )
        return [];
      return [
        t("cash.receipts.methodCopy", {
          method: paymentMethodLabel(t, method),
          gross:
            item.grossCents == null ? "—" : formatCashMoney(item.grossCents),
          refunded:
            item.reversedCents == null
              ? "—"
              : formatCashMoney(item.reversedCents),
          net: formatCashMoney(item.amountCents),
        }),
      ];
    }),
  ];
  if (summary.refunds) {
    lines.push(
      `${t("cash.receipts.periodTitle")}: ${formatCashMoney(summary.refunds.totalCents)}`,
      t("cash.receipts.periodBasis"),
      `${t("cash.receipts.electronicRefunds")}: ${formatCashMoney(summary.refunds.electronicCents)}`,
      `${t("cash.receipts.cashRefunds")}: ${formatCashMoney(summary.refunds.cashCents)}`,
    );
    if (summary.refunds.cashFromOtherRegistersCents > 0)
      lines.push(
        t("cash.receipts.otherDrawer", {
          amount: formatCashMoney(summary.refunds.cashFromOtherRegistersCents),
        }),
      );
  }
  return lines.join("\n");
}
