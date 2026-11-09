/*
 * Parte "ordersEdit" do catalogo en-US: o modal de EDITAR o pedido ja feito e
 * a forma de pagamento mostrada no detalhe do pedido (06/11/2026). Fora do nucleo
 * e fora de `LOCALE_PARTS`, como a nota fiscal: o texto chega com o proprio
 * chunk sob demanda (`components/orders/order-edit-locale.ts`). No nucleo fica
 * so o rotulo do botao "Editar pedido".
 */
const enUSOrdersEdit = {
  orders: {
    edit: {
      closeAria: "Close order editing",
      menuSearchAria: "Search the menu",
      loadingMenu: "Loading menu…",
      removeProduct: "Remove {{name}}",
      addProduct: "Add {{name}}",
      choose: "Choose",
      dropLine: "Remove the {{name}} line",
      kicker: "Placed order",
      title: "Edit {{code}}",
      reviewTitle: "Review {{code}}",
      dialogDescription:
        "Change the order items. Before confirming you see the ticket each station gets.",
      cartTitle: "Order items",
      emptyCart: "No items. To drop the order, use Cancel order.",
      emptyHint: "Order without items: use Cancel order in the details.",
      menuSearchPlaceholder: "Search the menu to add",
      add: "Add",
      review: "Review change",
      backToCart: "Back to items",
      totalBefore: "Order total",
      papersAria: "Tickets printed for kitchen and bar",
      papersTitle: "What prints",
      noPapers: "No kitchen ticket changes",
      counterTitle: "Counter (no station)",
      reason: "Reason (optional)",
      reasonPlaceholder: "E.g. customer changed the flavor",
      confirm: "Confirm change",
      confirming: "Changing…",
      previewError: "Could not review the change.",
      confirmError: "Could not change the order.",
      paper: {
        ADDITION: "Addition",
        REPLACEMENT: "Order changed",
        REMOVAL: "Remove",
        CANCELLATION: "Cancelled",
      },
      paperHint: {
        ADDITION:
          "Only what was added prints. The rest stays on the previous ticket.",
        REPLACEMENT:
          "Nothing was ready: a new ticket replaces the previous one.",
        REMOVAL:
          "Something is already made: a notice says NOT to make these items.",
        CANCELLATION:
          "The station has no items left: a cancelled-ticket notice prints.",
      },
    },
    payment: {
      title: "Payment",
      agreed: "Agreed at creation",
      receivedLine: "Received: {{list}}",
      receivedPart: "{{method}} {{amount}}",
      received: {
        CASH: "Cash",
        CREDIT_MACHINE: "Credit",
        DEBIT_MACHINE: "Debit",
        PIX_EXTERNAL: "Pix",
        PIX_ONLINE: "Online Pix",
        CARD_ONLINE: "Online card",
        CARD_TERMINAL_CREDIT: "Credit",
        CARD_TERMINAL_DEBIT: "Debit",
        CHANNEL_PREPAID: "Paid on the channel",
        VOUCHER: "Voucher",
        COURTESY: "Courtesy",
        PENDING: "To confirm",
      },
      method: {
        CASH_ON_DELIVERY: "Cash",
        CARD_ON_DELIVERY: "Card",
        PIX_ON_DELIVERY: "Pix",
        VOUCHER_ON_DELIVERY: "Meal voucher",
      },
      summary: "{{method}}",
      summaryChange: "{{method}} · change for {{tendered}}",
      summaryExact: "{{method}} · no change",
    },
  },
} as const;

export default enUSOrdersEdit;
