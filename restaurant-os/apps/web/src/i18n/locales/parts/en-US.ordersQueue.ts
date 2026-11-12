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
    },
    detailAction: {
      replyIn: "Reply within",
    },
    ticketSheet: {
      waiting: "Waiting for",
      scheduledFor: "Scheduled for",
      stampPaid: "PAID VIA LINK",
      stampCollect: "COLLECT {{amount}}",
      rejectTitle: "Reject {{name}}'s order?",
      rejectNote:
        "The customer sees the rejection on the order tracking page. The reason is recorded.",
    },
  },
} as const;

export default enUSOrdersQueue;
