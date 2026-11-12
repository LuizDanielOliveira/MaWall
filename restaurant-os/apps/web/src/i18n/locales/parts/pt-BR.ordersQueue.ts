/*
 * Parte "ordersQueue" do catálogo pt-BR: a situação que a LINHA da fila de
 * Pedidos diz à direita (Onda 2, 11/11/2026). Os textos são os do protótipo
 * aprovado pelo dono ("iFood negou", "Sem resposta", "Negociação · 12:30").
 *
 * Fora do núcleo e fora de `LOCALE_PARTS`, no molde da Tela de Tudo: o texto
 * viaja dentro do chunk da rota de Pedidos (`components/orders/
 * orders-queue-locale.ts`), sem custar um byte na entrada. O ramo
 * `orders.queueRow` é só desta parte; o resto de `orders` mora no núcleo.
 */
const ptBROrdersQueue = {
  orders: {
    queueRow: {
      /** O iFood recusou o cancelamento: o pedido está vivo lá. */
      cancelRefused: "iFood negou",
      /** O pedido de cancelamento não teve resposta do iFood. */
      cancelUnconfirmed: "Sem resposta",
      /** A conexão não envia cancelamento: o iFood não sabe. */
      cancelNotDelivered: "iFood não avisado",
      /** Cancelado aqui; o iFood ainda não respondeu. */
      cancelPending: "Aguardando o iFood",
      /** Entrega da loja online aceita sem corrida (ou com a corrida cancelada). */
      noRun: "Sem corrida",
      /** Entrega da loja online pronta, com corrida, ainda sem despacho. */
      awaitDispatch: "Falta despachar",
      /** A disputa da Plataforma de Negociação do iFood. */
      negotiation: "Negociação",
      /** "Negociação · 12:30": a situação e o prazo dela, juntos. */
      situationClock: "{{situation}} · {{clock}}",
    },
    /**
     * A coluna da ação do detalhe (Onda 2). Mesma parte da fila: viaja no
     * chunk de Pedidos, nunca no núcleo.
     */
    detailAction: {
      /** O rótulo pequeno sobre o prazo grande da disputa e do cliente. */
      replyIn: "Responda em",
      /** Passos do caminho do pedido que só esta rota diz (A3, Onda 3). */
      path: {
        /** Cancelado aqui; a conexão não envia cancelamento: o iFood não sabe. */
        cancelledHere: "Cancelado só aqui",
        /** Cancelado no iFood: o iFood cancelou, ou a casa pediu e ele confirmou. */
        cancelledByPartner: "Cancelado no iFood",
      },
    },
  },
} as const;

export default ptBROrdersQueue;
