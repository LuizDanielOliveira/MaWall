export default {
  open: "Review terminal payment",
  title: "Verify the terminal payment",
  amount: "Charge amount: {{amount}}",
  providerAuthority:
    "Check the device and receipt. The system queries the provider before recording money; your answer does not replace that confirmation.",
  changed:
    "The charge changed or no longer allows this action. Refresh it before continuing.",
  failed: "Could not complete verification. Refresh the charge and try again.",
  reviewSaved:
    "Verification recorded. The panel will update with the provider-confirmed result.",
  refundQueued:
    "Refund requested. Wait for provider confirmation; the money is not yet reported as refunded.",
  reason: "Refund reason",
  orderReference: "Mercado Pago order ID",
  orderReferenceHint:
    "The order reference could not be recovered automatically. Enter the ID provided by Mercado Pago or integration support. The system will verify the order, device, payment and amount before continuing.",
  confirmAction: "Confirm verification",
  actions: {
    approved_on_device: "The device showed approved",
    not_approved_on_device: "The device did not approve",
    adopt: "Record against the original bill",
    refund: "Request a refund",
  },
  confirm: {
    approved_on_device:
      "The provider will be queried. If confirmation is not yet available, the charge will remain pending.",
    not_approved_on_device:
      "Confirm only after checking the device. Release depends on the provider query and the system will continue watching for late payments.",
    adopt:
      "The late payment will be verified and recorded against the original bill if it still has an outstanding balance. The customer will not be charged again.",
    refund:
      "A full refund will be requested from the provider. Enter a reason and confirm your identity when prompted.",
  },
};
