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
      pendingNote: "The customer chose to pay via link and the payment has not come in yet.",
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
      paidNote: "{{method}} — already paid via link.",
      paidUnsettledNote:
        "Paid via link. The bill has not recorded it yet: check at the register before collecting.",
      pendingNote: "{{method}} via link not confirmed yet.",
      collectNote: "{{method}} {{where}}.",
      collectNoteChange: "{{method}} {{where}}. Change for {{tendered}} — bring {{change}}.",
    },
  },
} as const;

export default enUSOrdersQueue;
