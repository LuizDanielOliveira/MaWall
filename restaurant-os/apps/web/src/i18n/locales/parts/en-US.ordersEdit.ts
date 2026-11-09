/*
 * Parte "ordersEdit" do catalogo en-US: o modal de EDITAR o pedido ja feito e
 * a sugestao de cliente salvo dos modais de pedido (06/11/2026). Fora do nucleo
 * e fora de `LOCALE_PARTS`, como a nota fiscal: o texto chega com o proprio
 * chunk sob demanda (`components/orders/order-edit-locale.ts`). No nucleo fica
 * so o rotulo do botao "Editar pedido".
 */
const enUSOrdersEdit = {
  orders: {
    edit: {
      closeAria: "Close new order",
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
    customerSuggest: {
      aria: "Saved customers",
    },
    payment: {
      title: "Payment",
      required: "required",
      optional: "optional",
      question: "How will the customer pay?",
      method: {
        CASH_ON_DELIVERY: "Cash",
        CARD_ON_DELIVERY: "Card",
        PIX_ON_DELIVERY: "Pix",
        VOUCHER_ON_DELIVERY: "Meal voucher",
      },
      methodHint: {
        CASH_ON_DELIVERY: "notes and coins",
        CARD_ON_DELIVERY: "on the card machine",
        PIX_ON_DELIVERY: "store key",
        VOUCHER_ON_DELIVERY: "meal card",
      },
      changeFor: "Change for",
      noChange: "No change",
      otherAmount: "Other amount",
      otherAmountAria: "Cash note amount",
      changeDelivery: "Bring {{change}} in change",
      changeCounter: "Change of {{change}}",
      exact: "Customer pays the exact amount.",
      counterChangeOff:
        "This store's register does not record change: it is counted on the spot.",
      belowTotal: "Less than the {{total}} total.",
      aboveMax: "Change above this store's {{max}} limit.",
      pickOne: "Choose how the customer will pay.",
      summary: "{{method}}",
      summaryChange: "{{method}} · change for {{tendered}}",
      summaryExact: "{{method}} · no change",
    },
  },
} as const;

export default enUSOrdersEdit;
