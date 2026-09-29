/*
 * "deliveryRun" part of the en-US catalog: the run REPLAN copy of the Delivery
 * Center (Entregas V3, 5.6). Same keys as pt-BR; see the note there.
 */
const enUSDeliveryRun = {
  // Loaded together with RunCard; the first route view does not use these labels.
  delivery: {
    run: {
      cardAria_one:
        "{{courier}}'s run · {{done}} of {{total}} stop · {{phase}}",
      cardAria_other:
        "{{courier}}'s run · {{done}} of {{total}} stops · {{phase}}",
      code: "Run {{code}}",
      legacyCode: "legacy",
      legacyTitle:
        "Run from before run records existed: no code and no server summary.",
      stopsProgress_one: "{{done}}/{{total}} stop",
      stopsProgress_other: "{{done}}/{{total}} stops",
      stopsProgressAria_one: "{{done}} of {{total}} stop completed",
      stopsProgressAria_other: "{{done}} of {{total}} stops completed",
      phase: {
        onRoute: "On the road",
        returning: "Returning",
        atStore: "At the store",
        pendingSettlement: "Settlement pending",
        closed: "Closed",
      },
      pendingSettlement: "Settlement pending · {{reason}}",
      pendingReason: {
        CASH_REGISTER_CLOSED: "cash register closed",
      },
      nextStop: "Next stop: {{code}} · {{customer}}",
      returnDue: "Estimated return {{time}}",
      returnReported: "Courier says they are back",
      allDelivered: "Every stop delivered by the courier",
      openInspector: "Run details",
      closeInspector: "Close details",
      inspectorAria: "Details of {{courier}}'s run",
      summaryUnavailable:
        "Collection summary unavailable on this server version.",
      line: {
        aria_one: "Run path: store and {{count}} stop",
        aria_other: "Run path: store and {{count}} stops",
        store: "Store",
        stop: "Stop {{index}} of {{total}} · {{code}} · {{customer}}",
        stopDone: "delivered",
        stopLead: "next stop",
        stopNext: "upcoming",
        returnLeg: "back to the store",
      },
      facts: {
        items: "Items",
        noItems: "No items listed",
        payment: "Payment",
        paymentPending: "To collect on delivery",
        paymentPaidAtDoor: "Received at the door",
        paymentPrepaid: "Prepaid",
        declared: "Courier declared: {{method}}",
        declaredTendered:
          "Courier declared: {{method}} · customer handed {{amount}}",
        report: "Courier's report",
        code: "Door code",
        address: "Address",
      },
    },

    collect: {
      cta: "Collect {{amount}}",
      ctaNoCash: "Collect · no cash",
      ctaResolve: "Resolve payment and collect",
      ctaBlocked: "Collect",
      ctaSettleNow: "Settle now",
      collecting: "Collecting…",
      confirming: "Confirming…",
      confirmingHint:
        "The reply did not arrive. Checking with the server before repeating.",
      confirmAgain: "Check again",
      expectedCash: "Expected cash",
      composition: "{{sales}} in sales + {{fund}} change fund",
      electronic: "Electronic",
      declaredTag: "declared by the courier",
      prepaid: "Prepaid",
      alreadySettled: "Already settled per stop",
      pendingTitle: "Pending",
      blocker: {
        STOP_PENDING: "{{code}} still on the road",
        CODE_PENDING: "{{code}} awaits the door code",
        ALREADY_COLLECTED: "Run already collected",
        PAYMENT_UNKNOWN: "{{code}} without payment method",
      },
      unknownTitle: "How did the customer pay at {{code}}? {{amount}} due",
      resolveHint:
        "Choose the method for each stop; the amount enters the summary before collecting.",
      methodCash: "Cash",
      methodCredit: "Credit",
      methodDebit: "Debit",
      methodPix: "Pix",
      methodVoucher: "Voucher",
      tendered: "Cash handed over by the customer",
      tenderedAria: "Cash handed over by the customer at stop {{code}}",
      differenceToggle: "Record a difference",
      differenceReceived: "Cash counted",
      differenceReason: "Reason for the difference",
      differenceReasonAria: "Reason for the collection difference",
      differenceHint:
        "Records what actually went into the drawer. Never adjusts revenue.",
      differenceCancel: "No difference",
      summaryChanged: "The summary changed: check the new amount.",
      versionConflict:
        "The run changed on another device: check the new amount.",
      stopsPending: "Still on the road: {{codes}}",
      paymentUnknown: "Payment method missing at: {{codes}}",
      alreadyCollected: "This run was already collected.",
      differenceUnresolved:
        "Record the counted amount and the reason before collecting.",
      done: "Run collected",
      pendingSettlement: "Return recorded · settlement pending: {{reason}}",
      pendingReasonUnknown: "{{reason}}",
      apiUnavailable:
        "No connection to the server: collect when the connection returns.",
    },
  },
  deliveryRun: {
    review: {
      chip: "Route to review",
      cta: "Review the run",
      divergence: {
        STOP_REMOVED: "A stop left the run",
        ORDER_DIFFERS: "The street order changed",
        ADDRESS_CHANGED: "An address changed after departure",
        LEG_ORIGIN_UNKNOWN: "A leg lost its origin",
        RETURN_ORIGIN_CHANGED: "The way back starts somewhere else",
      },
    },
    plan: {
      published: "Route published {{time}}",
      received: "received on the phone {{time}}",
      notReceived: "not received on the phone yet",
      acknowledged: "acknowledged {{time}}",
      ackPending: "acknowledgement pending",
      mapsNote: "The courier's Maps/Waze is not updated automatically.",
    },
    panel: {
      title: "Review the run",
      aria: "Run review for {{courier}}",
      loading: "Building the preview…",
      error: "The preview could not be built.",
      retry: "Try again",
      reason: {
        STOP_CANCELLED: "Stop cancelled",
        ADDRESS_CORRECTED: "Address corrected",
        FAILED_ATTEMPT: "Failed attempt",
        GOODS_RETURN: "Goods coming back",
        ORDER_DIFFERS: "Street order differs",
        OPERATOR: "Review requested by the store",
      },
      startStore: "Starts at the store · {{time}}",
      startStop: "Starts at {{code}} · {{time}}",
      startPoint: "Starts at the courier's GPS · {{time}}",
      uncertain:
        "Position uncertain: the bike does not move on the map until the next fact.",
      sequenceTitle: "Next stops",
      eta: "arrives ~{{time}}",
      etaUnknown: "no estimate",
      late_one: "{{count}} min late",
      late_other: "{{count}} min late",
      removedTitle: "Leaving the route",
      removedCancelled: "{{code}} was cancelled — do not go there.",
      removedUnassigned: "{{code}} left this run.",
      returnGoods: "Bring the order back.",
      noStops: "No stop remains: only the way back to the store.",
      returnEta: "Back at the store ~{{time}}",
      returnUnknown: "Back at the store, no estimate",
      money: "Price and courier pay do not change.",
      limitation: {
        ROUTER_UNAVAILABLE:
          "No router right now: the review applies the order only; the map draws no street; deliveries can still be recorded.",
        STRAIGHT_LINE_ESTIMATE: "Times estimated in a straight line.",
        GPS_UNAVAILABLE: "No recent GPS: the route starts at the last fact.",
        STORE_LOCATION_MISSING:
          "The store has no location: the way back has no estimate.",
      },
      validUntil: "Preview valid until {{time}}",
      apply: "Publish the route",
      applying: "Publishing…",
      cancel: "Cancel",
      stale: "The run changed since the preview:",
      staleAgain: "We built a new preview. Check it and publish again.",
      conflict:
        "Another plan was published for this run. We built a preview from it.",
      expired: "The preview expired. We built another one.",
      notActive: "This run is no longer on the road: nothing to review.",
      legacy: "Old run: it cannot be reviewed from here.",
      uncertainApply:
        "We could not confirm whether the route was published. Confirm again: it is never published twice.",
      confirmAgain: "Confirm publication",
      refused: "The route could not be published.",
      applied: "Route published at {{time}}.",
    },
  },
} as const;

export default enUSDeliveryRun;
export type EnUSDeliveryRunResource = typeof enUSDeliveryRun;
