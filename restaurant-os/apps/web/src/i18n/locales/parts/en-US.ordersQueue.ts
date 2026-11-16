/*
 * Part "ordersQueue" of the en-US catalog: what the Orders queue ROW says on
 * the right (Wave 2, 2026-11-11). Same shape as `pt-BR.ordersQueue.ts`; it
 * travels inside the Orders route chunk (`components/orders/
 * orders-queue-locale.ts`).
 */
const enUSOrdersQueue = {
  orders: {
    queueRow: {
      cancelRefused: "iFood refused",
      cancelUnconfirmed: "No answer",
      cancelNotDelivered: "iFood not notified",
      cancelPending: "Waiting for iFood",
      noRun: "No delivery run",
      awaitDispatch: "Needs dispatch",
      negotiation: "Negotiation",
      situationClock: "{{situation}} · {{clock}}",
      opensAt: "opens at {{time}}",
      opensAtWhen: "opens {{when}}",
      scheduledFor: "for {{when}}",
    },
    detailAction: {
      replyIn: "Reply within",
      path: {
        cancelledHere: "Cancelled here only",
        cancelledByPartner: "Cancelled on iFood",
      },
    },
    ticketSheet: {
      waiting: "Waiting for",
      scheduledFor: "Scheduled for",
      stampPaid: "PAID VIA LINK",
      stampCollect: "COLLECT {{amount}}",
      stampPending: "PAYMENT PENDING",
      pendingNote: "{{method}} via link: the payment has not come in yet.",
      rejectTitle: "Reject {{name}}'s order?",
      rejectNote:
        "The customer sees the rejection on the order tracking page. The reason is recorded.",
      acceptFailed: "Could not accept the order. Try again.",
      rejectFailed: "Could not reject the order. Try again.",
    },
    linkPay: {
      method: {
        cash: "Cash",
        card: "Card",
        pix: "Pix",
        voucher: "Voucher",
      },
      where: {
        delivery: "on delivery",
        pickup: "at pickup",
      },
      paidNote: "{{method}} — already paid via link",
      paidUnsettledNote: "Already paid via link. Do not charge again.",
      pendingNote: "{{method}} via link: the payment has not come in yet.",
      collectNote: "{{method}} {{where}}.",
      collectNoteChange: "{{method}} {{where}}. Change for {{tendered}} — bring {{change}}.",
    },
    /*
     * The 99Food notice in the order detail (2026-11-15). Same path as the
     * core key under `ninetyNineFood`; `partnerNoticeTranslator` swaps the key
     * by the order origin, and iFood keeps reading the core phrases.
     *
     * 2026-11-16: the rest of the channel copy in the detail, the badges and
     * the queue row that names iFood got its 99Food phrase too. Up to 80
     * characters: where the iFood phrase was longer, the 99Food one keeps the
     * essentials.
     */
    ninetyNineFood: {
      channelReady: {
        sending: "Notifying 99Food…",
        done: "99Food notified — order ready.",
        error: "Could not notify 99Food right now. Try again.",
      },
      channelCard: {
        readyHintCourier: "Tells 99Food the order is ready for the courier to collect.",
        readyHintCustomer: "Tells the customer, through 99Food, that the order is ready.",
        modeIfood: "99Food courier",
        events_one: "{{count}} 99Food event",
        events_other: "{{count}} 99Food events",
      },
      channelDispatch: {
        sending: "Notifying 99Food…",
        done: "99Food notified — out for delivery.",
        hint: "Own delivery: tells 99Food the order left. The Routes Center already does this.",
        error: "Could not notify 99Food right now. Try again.",
        alreadyConcluded: "99Food has already closed this order. There is no dispatch left to report.",
      },
      review: {
        reasonsLoading: "Fetching the reasons 99Food accepts…",
        reasonsError: "Could not load the 99Food reasons. Rejecting needs one — try again.",
        reasonsEmpty: "99Food returned no reasons for this order right now. Try again shortly.",
        reasonPick: "Rejection reason (99Food list)",
        quotaWarning: "last attempt with this reason for the next 12 h — after it 99Food ignores them",
        quotaExhausted: "used up: 99Food ignores new attempts with this reason until {{at}}",
        quotaExhaustedNoDate: "used up: 99Food ignores new attempts with this reason for now",
        quotaAlert: "Heads up: {{count}} reason(s) hit the 99Food limit. A used-up one never arrives.",
        cancelOnPartner: "Cancel on 99Food",
        cancelOnPartnerTitle: "Cancel this order on 99Food",
        cancelOnPartnerSubtitle: "Already accepted: asks 99Food with a reason from its list. Kitchen stops now.",
      },
      nextAction: {
        notifyPartner: "Notify 99Food",
        cancelledByPartner: "Cancelled on 99Food",
      },
      channelLogistics: {
        courierFallback: "99Food courier",
        events: {
          assignDriver: "Courier assigned by 99Food",
          cancellationRequestFailed: "99Food denied the cancellation",
          cancellationRequested: "Cancellation requested to 99Food",
          deliveryCancellationRequested: "99Food delivery requested the cancellation",
          cancelled: "Order cancelled on 99Food",
        },
        sourcePartner: "Confirmed by 99Food.",
        dropValid: "Delivery confirmed — 99Food completes the order on its own.",
        dropUnavailable: "99Food did not answer right now. The delivery was NOT confirmed — try again.",
      },
      channelSchedule: {
        dontStartBefore: "Do not start early: the customer chose this time and 99Food counts from it.",
      },
      channelDispute: {
        title: "99Food negotiation",
        scenario: {
          preparationTime: "99Food asked to review the preparation time.",
          unknown: "99Food opened a negotiation for this order.",
        },
        expired: "Deadline over — from here 99Food decides on its own.",
        acceptReasonLabel: "Reason for accepting (pick one 99Food offered)",
        timeoutAccept: "No reply in time: 99Food ACCEPTS the cancellation and refunds the customer.",
        timeoutReject: "If nobody replies before the deadline, 99Food REJECTS the cancellation.",
        timeoutUnknown: "If nobody replies before the deadline, 99Food decides on its own ({{action}}).",
        rejectReasonLabel: "Rejection reason (sent to 99Food)",
        responded: "Reply sent to 99Food.",
        respondError: "99Food did not register the reply right now. Try again before the deadline.",
        refundMax: "99Food accepts a refund of up to {{amount}}.",
        refundAllowed: "Amounts 99Food accepts:",
        minutesAllowed: "Times 99Food accepts:",
        unsupportedAlternatives: "99Food also offered: {{types}} — answer that option in its portal.",
      },
      consumerCancel: {
        sending: "Sending to 99Food…",
        decisionSent: "Decision sent to 99Food: {{decision}}. The outcome arrives as an event.",
        decisionRefused: "99Food did not register the decision ({{decision}}): already decided or refused.",
        accepted: "Cancellation accepted: 99Food cancelled the order.",
        expired: "Deadline over — 99Food decided on its own.",
      },
      channelConclusion: {
        chip: {
          concluded: "Concluded by 99Food",
        },
      },
      channelCancel: {
        chip: {
          requested: "Cancellation requested to 99Food",
          cancelledByPartner: "Cancelled by 99Food",
          refused: "99Food refused the cancellation",
          unconfirmed: "99Food did not confirm the cancellation",
          notDelivered: "99Food was not notified",
        },
        refusedTitle: "99Food denied the cancellation",
        refusedBody: "The local rejection stands, but the order is still active on 99Food.",
        requestedBody: "The order stopped here; it is only truly cancelled once 99Food confirms.",
        cancelledByPartnerBody: "99Food confirmed the cancellation. Bill and stock settled where possible.",
        notDeliveredBody: "This connection does not notify 99Food: cancelled here only. Use its portal.",
        partnerReason: "99Food response: {{reason}}",
        reopenHint: "Still active on 99Food. Reopen it for the kitchen, or cancel it there.",
      },
      channelPayment: {
        partnerFees: "99Food fees",
        divergence: "{{amount}} difference between the 99Food total and the item sum",
      },
    },
    /*
     * 99Food in the phrases that live ONLY in this part (the queue row and the
     * order path), same path under `ninetyNineFoodQueue`. The `ninetyNineFood`
     * branch above mirrors core keys only.
     */
    ninetyNineFoodQueue: {
      queueRow: {
        cancelRefused: "99Food refused",
        cancelNotDelivered: "99Food not notified",
        cancelPending: "Waiting for 99Food",
      },
      detailAction: {
        path: {
          cancelledByPartner: "Cancelled on 99Food",
        },
      },
    },
  },
} as const;

export default enUSOrdersQueue;
