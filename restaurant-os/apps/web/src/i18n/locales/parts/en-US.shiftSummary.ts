/*
 * O RESUMO DO TURNO (27/11/2026): pedidos por canal e vendas, no painel que o
 * chip do turno abre. So aparece depois de um toque, entao chega com o proprio
 * painel (`components/layout/live-shift-locale.ts`), nunca no catalogo que
 * toda rota baixa.
 */
const shiftSummary = {
  shiftSummary: {
    sectionOrders: "Shift orders",
    ordersLine: "{{orders}} · {{cancelled}}",
    ordersCount_one: "{{count}} order",
    ordersCount_other: "{{count}} orders",
    cancelledCount_one: "{{count}} cancelled",
    cancelledCount_other: "{{count}} cancelled",
    channelIfood: "iFood",
    channelPublicLink: "Online store",
    channelInternal: "Counter & tables",
    channelNinetynine: "99Food",
    salesLabel: "Shift sales",
    valuesHidden: "••••",
    valuesHiddenAria: "Value hidden",
    showValues: "Show values",
    hideValues: "Hide",
    averageTicket: "Average ticket",
    paymentPix: "Pix",
    paymentCredit: "Credit",
    paymentDebit: "Debit",
    paymentCash: "Cash",
  },
};

export default shiftSummary;
