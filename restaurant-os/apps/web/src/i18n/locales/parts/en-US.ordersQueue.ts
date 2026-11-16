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
      },
      channelDispatch: {
        sending: "Notifying 99Food…",
        done: "99Food notified — out for delivery.",
        hint: "Own delivery: tells 99Food the order left. The Routes Center already does this.",
        error: "Could not notify 99Food right now. Try again.",
        alreadyConcluded: "99Food has already closed this order. There is no dispatch left to report.",
      },
    },
  },
} as const;

export default enUSOrdersQueue;
