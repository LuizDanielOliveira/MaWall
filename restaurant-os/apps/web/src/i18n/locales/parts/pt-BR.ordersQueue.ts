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
     *
     * 16/11/2026: o resto dos textos de canal do detalhe, dos selos e da linha
     * da fila que citam o iFood ("Concluído pelo iFood", "Taxas do iFood", "O
     * iFood negou o cancelamento") ganhou a frase da 99Food, sempre com "a
     * 99Food". Até 80 caracteres: onde a frase do iFood era maior, a da 99Food
     * diz o essencial.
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
        /** A entrega é do entregador da 99Food. */
        modeIfood: "Entregador da 99Food",
        events_one: "{{count}} evento da 99Food",
        events_other: "{{count}} eventos da 99Food",
      },
      channelDispatch: {
        sending: "Avisando a 99Food…",
        done: "99Food avisada — saiu para entrega.",
        hint: "Entrega própria: avisa a 99Food que o pedido saiu. A Central de Rotas já avisa.",
        error: "Não consegui avisar a 99Food agora. Tente de novo.",
        alreadyConcluded: "A 99Food já encerrou este pedido. Não há mais saída para avisar.",
      },
      /** Recusa e cancelamento na 99Food: a lista de motivos e a cota. */
      review: {
        reasonsLoading: "Buscando os motivos aceitos pela 99Food…",
        reasonsError: "Não consegui carregar os motivos da 99Food. A recusa exige um — tente de novo.",
        reasonsEmpty: "A 99Food não devolveu motivos para este pedido. Tente de novo em instantes.",
        reasonPick: "Motivo da recusa (lista da 99Food)",
        quotaWarning: "última tentativa deste motivo nas próximas 12 h — depois dela a 99Food ignora",
        quotaExhausted: "esgotado: a 99Food ignora novas tentativas com este motivo até {{at}}",
        quotaExhaustedNoDate: "esgotado: a 99Food ignora novas tentativas com este motivo por ora",
        quotaAlert: "Atenção: {{count}} motivo(s) no limite da 99Food. Motivo esgotado não chega lá.",
        cancelOnPartner: "Cancelar na 99Food",
        cancelOnPartnerTitle: "Cancelar este pedido na 99Food",
        cancelOnPartnerSubtitle: "Já aceito: pede à 99Food com motivo da lista dela. Cozinha e entrega param já.",
      },
      /** O rótulo do próximo passo, na linha da fila. */
      nextAction: {
        notifyPartner: "Avisar a 99Food",
        cancelledByPartner: "Cancelado na 99Food",
      },
      channelLogistics: {
        courierFallback: "Entregador da 99Food",
        events: {
          assignDriver: "Entregador alocado pela 99Food",
          cancellationRequestFailed: "A 99Food negou o cancelamento",
          cancellationRequested: "Cancelamento solicitado à 99Food",
          deliveryCancellationRequested: "Entrega da 99Food pediu o cancelamento",
          cancelled: "Pedido cancelado na 99Food",
        },
        sourcePartner: "Confirmado pela 99Food.",
        dropValid: "Entrega confirmada — a 99Food conclui o pedido automaticamente.",
        dropUnavailable: "A 99Food não respondeu agora. A entrega NÃO foi confirmada — tente de novo.",
      },
      channelSchedule: {
        dontStartBefore: "Não inicie antes da hora: o cliente a escolheu e o prazo da 99Food conta dela.",
      },
      /** A negociação da 99Food (pedido de reembolso do cliente). */
      channelDispute: {
        title: "Negociação da 99Food",
        scenario: {
          preparationTime: "A 99Food pediu revisão do tempo de preparo.",
          unknown: "A 99Food abriu uma negociação para este pedido.",
        },
        expired: "Prazo esgotado — a partir daqui a 99Food decide sozinha.",
        acceptReasonLabel: "Motivo do aceite (escolha um dos que a 99Food ofereceu)",
        timeoutAccept: "Sem resposta no prazo, a 99Food ACEITA o cancelamento e reembolsa o cliente.",
        timeoutReject: "Se ninguém responder até o prazo, a 99Food REJEITA o cancelamento.",
        timeoutUnknown: "Se ninguém responder até o prazo, a 99Food decide sozinha ({{action}}).",
        rejectReasonLabel: "Motivo da rejeição (enviado à 99Food)",
        responded: "Resposta enviada à 99Food.",
        respondError: "A 99Food não registrou a resposta agora. Tente de novo antes do prazo.",
        refundMax: "A 99Food aceita reembolso de até {{amount}}.",
        refundAllowed: "Valores aceitos pela 99Food:",
        minutesAllowed: "Tempos aceitos pela 99Food:",
        unsupportedAlternatives: "A 99Food também ofereceu: {{types}} — responda essa opção no portal dela.",
      },
      /** O pedido de cancelamento do cliente. */
      consumerCancel: {
        sending: "Enviando à 99Food…",
        decisionSent: "Decisão enviada à 99Food: {{decision}}. O desfecho chega como evento.",
        decisionRefused: "A 99Food não registrou a decisão ({{decision}}): já havia decidido ou recusou.",
        accepted: "Cancelamento aceito: a 99Food cancelou o pedido.",
        expired: "Prazo esgotado — a 99Food decidiu sozinha.",
      },
      channelConclusion: {
        chip: {
          concluded: "Concluído pela 99Food",
        },
      },
      channelCancel: {
        /** O selo do cancelamento, no detalhe. */
        chip: {
          requested: "Cancelamento solicitado à 99Food",
          cancelledByPartner: "Cancelado pela 99Food",
          refused: "A 99Food recusou o cancelamento",
          unconfirmed: "A 99Food não confirmou o cancelamento",
          notDelivered: "A 99Food não foi avisada",
        },
        refusedTitle: "A 99Food negou o cancelamento",
        refusedBody: "A recusa vale aqui, mas o pedido segue ativo na 99Food — trate-o lá.",
        requestedBody: "O pedido parou aqui; só vira cancelado de verdade quando a 99Food confirmar.",
        cancelledByPartnerBody: "A 99Food confirmou o cancelamento. Conta e estoque acertados quando possível.",
        notDeliveredBody: "Esta conexão não avisa a 99Food: cancelado só aqui. Trate-o no portal dela.",
        partnerReason: "Resposta da 99Food: {{reason}}",
        reopenHint: "O pedido segue ativo na 99Food: reabra para a cozinha produzir, ou cancele lá.",
      },
      channelPayment: {
        partnerFees: "Taxas da 99Food",
        divergence: "Diferença de {{amount}} entre o total da 99Food e a soma dos itens",
      },
    },
    /**
     * A 99Food nas frases que moram SÓ nesta parte (a linha da fila e o
     * caminho do pedido), no mesmo caminho debaixo de `ninetyNineFoodQueue`
     * (`orders.queueRow.cancelRefused` →
     * `orders.ninetyNineFoodQueue.queueRow.cancelRefused`). O ramo
     * `ninetyNineFood` acima espelha só chaves do núcleo.
     */
    ninetyNineFoodQueue: {
      queueRow: {
        cancelRefused: "A 99Food negou",
        cancelNotDelivered: "99Food não avisada",
        cancelPending: "Aguardando a 99Food",
      },
      detailAction: {
        path: {
          cancelledByPartner: "Cancelado na 99Food",
        },
      },
    },
  },
} as const;

export default ptBROrdersQueue;
