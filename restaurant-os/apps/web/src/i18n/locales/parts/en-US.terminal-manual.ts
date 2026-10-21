export const terminalManual = {
  title: "Charge on Smart or Pro",
  loading: "Checking this bill's charges…",
  loadingDevices: "Loading terminals…",
  availableFailed:
    "Could not load terminals. Select another payment method and return to try again.",
  recoveryFailed:
    "Could not confirm the charge. Refresh before collecting another payment.",
  device: "Terminal",
  choose: "Choose a terminal",
  installments: "Credit installments",
  installmentCount_one: "Single payment",
  installmentCount_other: "{{count}} installments",
  notReleased:
    "Integrated terminal payments are not released for this branch yet.",
  send: {
    debit: "Send {{amount}} as debit",
    credit: "Send {{amount}} as credit",
  },
  sendHint:
    "The amount will be sent to the device. The bill is credited only after the provider confirms payment.",
  keepOpenHint: "Leaving this screen does not cancel the charge.",
  failed: "Could not send the charge. Check the terminal and try again.",
  unknown:
    "No response arrived. Do not charge again. Check the charge or resume the same attempt.",
  unknownCancel:
    "Cancellation was not confirmed. Refresh the result before charging again.",
  unknownState: "Checking the charge result. Do not collect another payment.",
  stale:
    "Connection is slow. The charge is still being monitored; do not collect another payment.",
  recovery: "Review this charge in financial reports",
  refresh: "Refresh charge",
  retrySame: "Resume the same attempt",
  cancel: "Cancel charge",
  cancelConfirm:
    "Request cancellation? If the customer already paid, the result will be checked before releasing the bill.",
  confirmCancel: "Request cancellation",
  cancelOnDevice: "Cancel on the terminal, then refresh the charge here.",
  back: "Back",
  cancelVerdict: {
    CANCELED: "Cancellation confirmed.",
    CANCEL_REQUESTED: "Cancellation requested. Waiting for confirmation.",
    CANCEL_ON_DEVICE: "Cancellation must be completed on the terminal.",
    ALREADY_PAID: "The provider reported payment. Checking the bill entry.",
    UNKNOWN:
      "Cancellation is still unconfirmed. Do not collect another payment.",
  },
  readiness: {
    BUSY: "Busy",
    NEEDS_RESTART: "Restart required",
    NOT_PDV: "Out of service",
  },
  phase: {
    RESERVED: "Preparing the charge.",
    DISPATCHING: "Sending to the terminal.",
    QUEUED: "Waiting for the terminal to receive it.",
    ON_DEVICE: "Waiting for the customer to pay on the terminal.",
    CANCEL_REQUESTED: "Waiting for cancellation confirmation.",
    REVIEW:
      "Review the terminal result in financial reports before collecting another payment.",
    REVIEW_SEARCHING: "Searching for payment confirmation.",
    PROVIDER_SILENT:
      "The provider has not confirmed the result. Do not collect another payment.",
    AMOUNT_HELD: "The amount needs review in financial reports.",
    PAID: "Payment approved. Waiting for the bill entry.",
    POST_BLOCKED:
      "Payment received, but the bill entry is pending. Review in financial reports.",
    SETTLED: "Payment confirmed and recorded on the bill.",
    DECLINED: "Payment declined. You can choose another payment method.",
    CANCELLED: "Charge cancelled.",
    NOT_SENT: "The charge was not sent to the terminal.",
    EXPIRED: "The provider confirmed that the charge expired.",
    RELEASED: "Charge released after review.",
    LATE_PAYMENT:
      "A payment arrived after release. Review in financial reports before collecting another payment.",
    REFUNDED: "Payment refunded by the provider.",
    DISPUTED: "Payment disputed. Review in financial reports.",
    CHARGED_BACK: "Payment charged back. Review in financial reports.",
  },
};
export default { terminalManual };
