/*
 * "deliveryRun" part of the en-US catalog: the run REPLAN copy of the Delivery
 * Center (Entregas V3, 5.6). Same keys as pt-BR; see the note there.
 */
const enUSDeliveryRun = {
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
