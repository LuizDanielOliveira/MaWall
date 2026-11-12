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
      path: {
        cancelledHere: "Cancelled here only",
        cancelledByPartner: "Cancelled on iFood",
      },
    },
  },
} as const;

export default enUSOrdersQueue;
