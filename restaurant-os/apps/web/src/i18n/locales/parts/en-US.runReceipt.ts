/*
 * "runReceipt" part of the en-US catalog: the CANONICAL RUN RECEIPT (Entregas
 * V3 6.3/6.4) and the run history.
 *
 * It is a part of its own, not `delivery`, for two measured reasons:
 * - The CASH route draws the same receipt and does not load the `delivery`
 *   part. States, reasons and payment methods need labels HERE, otherwise the
 *   cash screen would paint raw keys.
 * - The DELIVERY route sits at the 400 KiB script ceiling
 *   (check-web-bundle-budget.mjs). The receipt, the history and this text
 *   arrive with the inspector chunk (`withLocalePart("runReceipt")`), after a
 *   tap — never when the route opens.
 *
 * Text rules (increment 6 design, section 7): no label forms "Counted $0.00"
 * (FIN04); a pending run is never settled, closed or paid (FIN05); courier
 * earnings are "calculated · not deducted from the store's cash" and never
 * "paid" (FIN07).
 */
const enUSRunReceipt = {
  runReceipt: {
    title: "Run receipt",
    short: "Receipt {{code}}",
    loading: "Loading receipt…",
    error: "Could not load the receipt.",
    retry: "Try again",
    runCode: "Run {{code}}",
    revisionOf: "Revision {{index}} of {{total}}",
    legacy: "receipt from before the history",
    state: {
      NOT_COLLECTED: "Not collected yet",
      PENDING_REGISTER_CLOSED: "Collected · settlement pending (register closed)",
      PENDING_NOT_RECEIVED:
        "Collected · settlement pending (stop not received)",
      PENDING_OTHER: "Collected · settlement pending",
      SETTLED: "Cash settled",
      SETTLED_NOTHING_TO_RECEIVE: "Nothing to receive at the door",
      CLOSED_BY_STOP_SETTLEMENT:
        "Closed by individual stop settlements · no run count",
    },
    reason: {
      CASH_REGISTER_CLOSED: "register closed at collection",
      STOP_NOT_RECEIVED: "stop declared not received",
      other: "reason {{code}}",
    },
    method: {
      CASH: "Cash",
      CREDIT_MACHINE: "Credit (card machine)",
      DEBIT_MACHINE: "Debit (card machine)",
      PIX_EXTERNAL: "Pix",
      PIX_ONLINE: "Online Pix",
      CARD_ONLINE: "Card by link",
      CARD_TERMINAL_CREDIT: "Credit on integrated terminal",
      CARD_TERMINAL_DEBIT: "Debit on integrated terminal",
      CHANNEL_PREPAID: "Prepaid on the channel",
      VOUCHER: "Voucher",
      COURTESY: "Courtesy",
      other: "{{method}}",
    },
    actor: {
      by: "by {{name}}",
      byUnnamed: "by an operator with no recorded name",
      byCourier: "by the courier",
      bySystem: "by the system",
      collectedBy: "Received by {{name}}",
      collectedByUnnamed: "Received by an operator with no recorded name",
      collectedByCourier: "Recorded by the courier",
      collectedBySystem: "Recorded by the system",
    },
    times: {
      title: "Times",
      presence: "Back at the store",
      gesture: "Received at the counter",
      settlement: "Cash settlement",
      closure: "Run closure",
      notYet: "not yet",
      noGesture: "no run collection",
      settlementPending: "pending",
      open: "open",
      courierReported: "the courier reported the return at {{time}}",
    },
    custody: {
      title: "Cash",
      expected: "Expected",
      expectedUnknown: "no expected amount recorded",
      composition: "{{sales}} in sales + {{fund}} change fund",
      compositionSalesOnly: "{{sales}} in sales",
      fund: "Change fund",
      outsideRegister: "custody, outside the register",
      count: "Count",
      nothingInCash: "no cash to count",
      noRunCount: "no run count",
      counted: "Counted",
      countedNone: "no cash at all",
      difference: "Difference",
      noDifference: "no difference",
      reason: "Reason",
      fundReturned: "Change fund returned",
    },
    countKind: {
      CONFIRMED_EXPECTED: "confirmed as expected",
      COUNTED: "counted at the counter",
      NOT_APPLICABLE: "no cash",
      CARRIED: "kept from count R{{seq}}",
      CARRIED_LEGACY: "kept from the previous count",
      CORRECTED: "corrected",
      NONE: "no count",
    },
    electronic: {
      title: "Electronic",
      line: "Stop {{code}}",
      note: "{{method}} · {{source}}",
      source: {
        COURIER_DECLARED: "declared by the courier",
        OPERATOR_RESOLVED: "resolved by the operator",
        ORDER_INTENT: "method chosen on the order",
        ORDER_METHOD: "method recorded on the order",
      },
    },
    prepaid: {
      title: "Prepaid",
      unknownAmount: "amount not recorded",
      proof: {
        BILL_ZERO_BALANCE: "bill settled before departure",
        PARTNER_APP: "in the partner's app",
        PAYMENT_STATUS: "marked prepaid on the order",
      },
    },
    pending: {
      title: "Pending",
      settlement: "Cash settlement",
      waiting: "waiting for the register",
      notReceived: "Stop {{code}} not received",
      unknown: "Stop {{code}} without a payment method",
    },
    stops: {
      title: "Stops",
      code: "Stop {{code}}",
      kind: {
        SETTLED: "settled before",
        CANCELLED: "cancelled",
        PREPAID: "prepaid",
        CASH: "cash",
        ELECTRONIC: "electronic",
        UNKNOWN: "no payment method",
        NOT_RECEIVED: "not received",
      },
      settled: "settled",
      open: "open",
      openAmount: "open · {{amount}}",
    },
    ledger: {
      title: "Ledger entries",
      payment: "Payment",
      register: "Register",
      payments: "Payments",
      none: "no payment recorded",
      nothingToReceive: "nothing to receive at the door",
    },
    revisions: {
      title: "Revisions",
      badge: "R{{seq}}",
      legacyBadge: "Earlier receipt",
      current: "current",
      kind: {
        COLLECT: "Collection",
        SETTLEMENT: "Pending settled",
        STOP_SETTLEMENT: "Settled by stop",
        STOP_CLOSURE: "Closed by stop settlements",
        COUNT_CORRECTION: "Count correction",
      },
      stopsChanged: "Stops settled",
      composition: "Composition",
      partial: "partial — the old receipt only kept the header",
      pending: "settlement pending",
      pendingBecause: "settlement pending · {{reason}}",
      settled: "cash settled",
    },
    remuneration: {
      title: "Courier earnings",
      tag: "calculated · not deducted from the store's cash",
      stateLabel: "Status",
      state: {
        ESTIMATED: "estimated — the return is not recorded yet",
        CALCULATED: "calculated",
        PARTIAL: "partial — some stops have no amount",
        UNAVAILABLE: "unavailable",
        NOT_APPLICABLE: "no deliveries in this run",
      },
      total: "Total",
      partialLabel: "Calculated so far",
      partialNote: "only stops with an amount; not the total",
      noValue: "no amount",
      reasonCode: {
        PAY_MODEL_UNSET: "pay rule not configured",
        MISSING_FIXED_AMOUNT: "fixed amount missing",
        MISSING_PER_KM_AMOUNT: "per-km amount missing",
        MISSING_ZONE_AMOUNTS: "zone amounts missing",
        MISSING_PERCENT: "percentage missing",
        DISTANCE_NOT_MEASURED: "distance not measured",
        BRANCH_ZONES_MISSING: "the store has no delivery zones",
        ZONE_WITHOUT_AMOUNT: "zone without an amount",
        DELIVERY_WITHOUT_FEE: "delivery without a fee",
        NOT_DELIVERED: "not delivered",
        other: "no amount ({{code}})",
      },
      transferLabel: "Transfer",
      notTracked: "not recorded in the system",
    },
    history: {
      title: "Run history",
      filterAria: "Filter runs by settlement",
      filter: {
        PENDING: "Pending",
        CLOSED: "Closed",
        ALL: "All",
      },
      courier: "Courier",
      allCouriers: "All couriers",
      search: "Search run",
      searchPlaceholder: "Run, receipt or stop code",
      period: "Period",
      periodToday: "Today",
      periodWeek: "7 days",
      periodAll: "All",
      loading: "Loading runs…",
      error: "Could not load the history.",
      empty: "No runs in this filter.",
      more: "Load more",
      loadingMore: "Loading more…",
      stopsLabel: "Stops",
      stops_one: "{{count}} stop",
      stops_other: "{{count}} stops",
      revised: "{{count}} revisions",
      back: "Back to history",
      listAria: "Collected or closed runs",
      dispatched: "Left {{time}}",
    },
    correction: {
      title: "Correct count",
      open: "Correct count",
      intro:
        "The recorded count stays in the timeline exactly as it was saved; the correction becomes a new revision. No money moves: drawer adjustments stay in the cash register.",
      current: "Counted now",
      counted: "Corrected counted amount",
      reason: "Reason for the correction",
      reasonPlaceholder: "E.g. a $10 bill found in the courier bag",
      reasonHint: "Required, at least 3 characters.",
      serverDifference:
        "The difference is computed by the system against this revision's expected amount.",
      submit: "Record correction",
      sending: "Recording…",
      cancel: "Cancel",
      check: "Check submission",
      done: "Correction recorded as R{{seq}}.",
      uncertain:
        "No confirmation from the server: the correction may have been saved. The receipt was reloaded; check it and tap “Check submission” to repeat the same request.",
      failure: {
        stale:
          "The receipt changed since it was opened. Check the updated amounts and correct again.",
        noChange: "The amount is the same as the current count.",
        notCollected: "This run has no recorded count to correct.",
        forbidden:
          "You are not allowed to correct the count (it takes register adjustment and delivery settlement).",
        invalid: "Check the amount and the reason (at least 3 characters).",
        refused: "The correction was not recorded.",
      },
    },
    cashPanel: {
      title: "Runs with pending settlement",
      desc: "The courier was already received at the store; the run's cash is waiting for the register.",
      view: "View receipt",
      settleLink: "Settle in the Delivery Center (Collect tab)",
      registerTitle: "Collections in this register",
      registerEmpty: "No run had cash recorded in this register.",
      close: "Close receipt",
      more: "Load more",
    },
  },
} as const;

export default enUSRunReceipt;
export type EnUSRunReceiptResource = typeof enUSRunReceipt;
