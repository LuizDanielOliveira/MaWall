export default {
  sell: {
    finish: {
      saveRecipient:
        "Save the tax ID above or clear the field before finishing.",
      loadingPrintSettings: "Checking branch printing settings…",
      printSettingsUnavailable:
        "Printing settings could not be confirmed. Check Settings → Printing; documents remain available in Bills.",
      aria: "Finish sale and deliver receipts",
      loadingFiscal: "Preparing sale documents…",
      pending: "Payment received · finish sale",
      closed: "Sale completed",
      hint: "When service is complete, check the invoice tax ID and finish the sale. This closes the bill and requests the NFC-e if fiscal issuance is enabled. It does not charge the customer again.",
      closedHint:
        "Bill closed. Give the customer their receipts before the next sale.",
      action: "Finish sale",
      finishing: "Checking completion…",
      retry: "Retry finishing sale",
      checkStatus: "Check bill status",
      failed:
        "Payment is recorded, but the bill could not be closed. Retry finishing the sale without recording another payment.",
      unknown:
        "Closing could not be confirmed. Check the bill status before continuing; do not record the payment again.",
      noPermission:
        "Payment is recorded. Ask someone with bill-closing permission to finish this sale in Bills.",
      print: "Print itemized receipt",
      reprint: "Reprint itemized receipt",
      receiptHint:
        "Sale items, amounts and payments. This is not a tax document. The NFC-e appears above when authorized. Print again for a restaurant copy.",
      paperPending:
        "Paper output was not confirmed. Use Print itemized receipt to try again.",
      printDisabled:
        "The regular receipt is disabled in Settings → Printing → Customer bill. The NFC-e remains available in the fiscal panel.",
      printPermission:
        "The bill is closed. Ask someone with bill-printing permission to deliver the receipts.",
      paymentReceipts: "Individual payment receipts",
      paymentHint:
        "Internal payment records. They do not replace the card terminal receipt or the tax invoice.",
      paymentReceipt: "Receipt for {{amount}}",
      beforeNextSale:
        "Finish the previous sale above before registering this new cart.",
    },
  },
};
