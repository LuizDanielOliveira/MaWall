/*
 * O RESUMO DO TURNO (27/11/2026): pedidos por canal e vendas, no painel que o
 * chip do turno abre. So aparece depois de um toque, entao chega com o proprio
 * painel (`components/layout/live-shift-locale.ts`), nunca no catalogo que
 * toda rota baixa.
 */
const shiftSummary = {
  shiftSummary: {
    sectionOrders: "Pedidos do turno",
    ordersLine: "{{orders}} · {{cancelled}}",
    ordersCount_one: "{{count}} pedido",
    ordersCount_other: "{{count}} pedidos",
    cancelledCount_one: "{{count}} cancelado",
    cancelledCount_other: "{{count}} cancelados",
    channelIfood: "iFood",
    channelPublicLink: "Loja online",
    channelInternal: "Balcão e mesa",
    channelNinetynine: "99Food",
    salesLabel: "Vendas do turno",
    valuesHidden: "••••",
    valuesHiddenAria: "Valor escondido",
    showValues: "Mostrar valores",
    hideValues: "Esconder",
    averageTicket: "Ticket médio",
    paymentPix: "Pix",
    paymentCredit: "Crédito",
    paymentDebit: "Débito",
    paymentCash: "Dinheiro",
  },
};

export default shiftSummary;
