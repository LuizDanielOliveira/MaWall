/*
 * Part "tudoReady" of the en-US catalog: ready by the clock on the Everything
 * screen, only what shows AFTER a tap (2026-11-15). Same shape as
 * `pt-BR.tudoReady.ts`; it arrives by `import()` in
 * `features/tudo/tudo-ready-locale.ts`, never in the section chunk.
 */
const enUSTudoReady = {
  tudoReady: {
    sheet: {
      seqDue: "Should be ready · {{index}} of {{total}}",
      seqOverdue: "Past the deadline · {{index}} of {{total}}",
      prev: "Previous order",
      next: "Next order",
      stateReady: "ready",
      time: "Time",
      timeFact: "Entered the kitchen {{start}} · should be ready {{due}} · store deadline {{deadline}}",
      byTime: "Confirmed by {{name}} at {{time}}, by the clock",
      byTimeNoName: "Confirmed at {{time}}, by the clock",
      byKitchen: "Marked by the kitchen at {{time}}",
      early: "Marked by {{name}} at {{time}}, ahead of time",
      earlyNoName: "Marked at {{time}}, ahead of time",
      markAll: "Mark all ready",
      markAllAria: "Mark all ready: {{name}}",
      stationOnly: "Only this ticket",
      stationAdded: "{{station}} (added)",
      stationLine: "{{station}} · {{state}}",
      stationDue: "should be ready",
      stationOverdue: "past the deadline",
      stationIn: "ready in {{minutes}} min",
      stationBarTime: "ready on the product's time",
    },
    after: {
      ifoodTakeaway: "On confirm: iFood calls the customer to pick up. This notice cannot be undone.",
      ninetyNineTakeaway: "On confirm: 99Food calls the customer to pick up. This notice cannot be undone.",
      linkTakeaway: "On confirm: the customer sees 'Ready for pickup'. This notice cannot be undone.",
      houseTakeaway: "On confirm: goes to Ready. Nobody is notified automatically.",
      counter: "On confirm: goes to Ready. Nobody is notified automatically.",
      ifoodCourier: "On confirm: iFood calls the courier. This notice cannot be undone.",
      ninetyNineCourier: "On confirm: goes to Ready. Then you notify 99Food.",
      linkDelivery: "On confirm: the customer sees 'Ready' on the link and it enters Dispatch.",
      houseDelivery: "On confirm: it enters Dispatch. Nobody leaves before you pick who takes it.",
      ifoodOwn: "On confirm: it enters Dispatch. Nobody leaves before you pick who takes it.",
      ninetyNineOwn: "On confirm: it enters Dispatch. Nobody leaves before you pick who takes it.",
    },
    list: {
      due: "Should be ready ({{count}})",
      overdue: "Past the deadline ({{count}})",
      fire: "Cooking ({{count}})",
    },
    outcome: {
      ALREADY_READY: "It was already ready: nothing changed.",
      ALREADY_SNOOZED: "Already delayed on another device: asks again at {{time}}.",
    },
    refuse: {
      ORDER_NOT_FOUND: "Order not found.",
      ORDER_READY_CANCELLED: "This order was cancelled. Nothing was confirmed.",
      ORDER_READY_ALREADY_READY: "It was already ready: nothing changed.",
      ORDER_READY_TICKETS_CHANGED: "This order changed on another device. Check again.",
      ORDER_READY_CONCURRENT: "This order changed on another device. Check again.",
      ORDER_READY_OFF_CLOCK: "This order does not use the prep time. Mark ready by station.",
      ORDER_READY_STATION_FORBIDDEN: {
        kitchen: "Whoever runs the kitchen confirms.",
        bar: "Whoever runs the bar confirms the drinks.",
      },
      ORDER_READY_SNOOZE_UNDO_STALE: "This order changed on another device. Check again.",
      ORDER_READY_SNOOZE_UNDO_EXPIRED: "The time to undo is over.",
      CHANNEL_READY_CANCEL_PENDING: "There is a cancellation request: answer it before notifying.",
      CHANNEL_CANCELLATION_CODE_REQUIRED: {
        IFOOD: "Pick an iFood reason to continue.",
        NINETYNINE_FOOD: "Pick a 99Food reason to continue.",
      },
    },
    batch: {
      confirmed_one: "{{count}} confirmed",
      confirmed_other: "{{count}} confirmed",
      failed_one: "{{count}} failed",
      failed_other: "{{count}} failed",
      mixed: "{{confirmed}}, {{failed}}",
    },
    dispatch: {
      waiting: "Ready still to confirm ({{count}})",
      row: "{{name}} · {{origin}} · {{state}}",
      rowHint: "Confirm it in Preparing: it does not leave from here.",
      nothing_one: "No delivery ready. {{count}} waits for the ready confirmation.",
      nothing_other: "No delivery ready. {{count}} wait for the ready confirmation.",
    },
    cancel: {
      reasons: { IFOOD: "iFood reason", NINETYNINE_FOOD: "99Food reason" },
      loading: {
        IFOOD: "Fetching iFood reasons…",
        NINETYNINE_FOOD: "Fetching 99Food reasons…",
      },
      failed: {
        IFOOD: "Could not fetch the iFood reasons.",
        NINETYNINE_FOOD: "Could not fetch the 99Food reasons.",
      },
      what: {
        partnerReject: {
          IFOOD: "iFood notifies the customer and charges nothing.",
          NINETYNINE_FOOD: "99Food notifies the customer. The order does not reach the kitchen.",
        },
        partnerCancel: {
          IFOOD: "It leaves the kitchen now; iFood confirms the cancellation later.",
          NINETYNINE_FOOD: "It leaves the kitchen now; 99Food confirms the cancellation later.",
        },
        requested: {
          IFOOD: "Cancellation already requested from iFood. Wait for the answer.",
          NINETYNINE_FOOD: "Cancellation already requested from 99Food. Wait for the answer.",
        },
      },
    },
  },
} as const;

export default enUSTudoReady;
