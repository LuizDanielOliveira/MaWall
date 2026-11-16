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
      /** O pedido do link agendado: quando ele entra na fila de agora. */
      opensAt: "abre às {{time}}",
      /** O mesmo, quando ele abre em OUTRO dia ("abre amanhã às 19:50"). */
      opensAtWhen: "abre {{when}}",
      /** A hora combinada com o cliente, na faixa de baixo ("para amanhã às 20:30"). */
      scheduledFor: "para {{when}}",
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
    /**
     * A coluna da ação do PEDIDO DO LINK que ainda espera aceite (o modo
     * ticket, Onda 2). Textos do protótipo aprovado (`lj-novo`,
     * `loja-dinheiro`, `loja-agendado`, `loja-recusar`).
     */
    ticketSheet: {
      /** O rótulo pequeno sobre a espera do cliente ("3min"). */
      waiting: "Esperando há",
      /** O rótulo pequeno sobre a hora combinada do agendado. */
      scheduledFor: "Agendado para",
      /** O carimbo do papel: o dinheiro já entrou pelo link. */
      stampPaid: "PAGO NO LINK",
      /** O carimbo do papel: cobrar na porta. */
      stampCollect: "COBRAR {{amount}}",
      /** O carimbo do papel: a forma é online e o dinheiro ainda não caiu. */
      stampPending: "PAGAMENTO PENDENTE",
      /** PROVISÓRIO (o dono ainda aprova): a nota do pendente ("Pix no link: …"). */
      pendingNote: "{{method}} no link: o pagamento ainda não caiu.",
      /** O ticket não tem código antes do aceite: o nome diz de quem é. */
      rejectTitle: "Recusar o pedido de {{name}}?",
      rejectNote:
        "O cliente vê a recusa no acompanhamento do pedido. O motivo fica registrado.",
      /** Falha do aceite ou da recusa sem frase melhor do servidor. */
      acceptFailed: "Não foi possível aceitar o pedido. Tente de novo.",
      rejectFailed: "Não foi possível recusar o pedido. Tente de novo.",
    },
    /**
     * Como o pedido da loja online já aceito foi pago, na comanda (PR S2;
     * `components/orders/link-payment.ts`). Textos do protótipo aprovado
     * (`loja-dinheiro` e a entrega paga no link). Os carimbos são os de
     * `ticketSheet`.
     */
    linkPay: {
      method: {
        cash: "Dinheiro",
        card: "Cartão",
        pix: "Pix",
        voucher: "Vale",
      },
      where: {
        delivery: "na entrega",
        pickup: "na retirada",
      },
      /** "Pix — já pago no link": sem ponto, igual à linha do ticket. */
      paidNote: "{{method}} — já pago no link",
      /** PROVISÓRIO (o dono ainda aprova): pago no provedor, a conta com saldo. */
      paidUnsettledNote: "Já pago no link. Não cobre de novo.",
      /** PROVISÓRIO (o dono ainda aprova): a forma online sem o dinheiro confirmado. */
      pendingNote: "{{method}} no link: o pagamento ainda não caiu.",
      /** "Cartão na entrega." */
      collectNote: "{{method}} {{where}}.",
      /** "Dinheiro na entrega. Troco para R$ 100,00 — levar R$ 35,10." */
      collectNoteChange: "{{method}} {{where}}. Troco para {{tendered}} — levar {{change}}.",
    },
    /**
     * O aviso à 99Food no detalhe do pedido, com o artigo dela (15/11/2026):
     * "a 99Food", "99Food avisada". O tradutor de parceiro só trocava o nome e
     * errava o artigo. Mesmo caminho da chave do núcleo, debaixo
     * de `ninetyNineFood` (`orders.channelReady.done` →
     * `orders.ninetyNineFood.channelReady.done`). Quem troca a chave pela
     * origem do pedido é `partnerNoticeTranslator`
     * (`components/orders/orders-queue-locale.ts`); o iFood segue lendo as
     * frases do núcleo, palavra por palavra.
     */
    ninetyNineFood: {
      channelReady: {
        sending: "Avisando a 99Food…",
        done: "99Food avisada — pedido pronto.",
        error: "Não consegui avisar a 99Food agora. Tente de novo.",
      },
      channelCard: {
        /** Quem o aviso chama: o entregador da 99Food na entrega dela. */
        readyHintCourier: "Avisa a 99Food que o pedido já pode ser coletado pelo entregador.",
        /** ...e o cliente na retirada e no consumo no local. */
        readyHintCustomer: "Avisa o cliente, pela 99Food, que o pedido está pronto.",
      },
      channelDispatch: {
        sending: "Avisando a 99Food…",
        done: "99Food avisada — saiu para entrega.",
        hint: "Entrega própria: avisa a 99Food que o pedido saiu. A Central de Rotas já avisa.",
        error: "Não consegui avisar a 99Food agora. Tente de novo.",
        alreadyConcluded: "A 99Food já encerrou este pedido. Não há mais saída para avisar.",
      },
    },
  },
} as const;

export default ptBROrdersQueue;
